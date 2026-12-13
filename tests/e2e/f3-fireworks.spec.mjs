import { expect, test } from '@playwright/test';

/**
 * Sprint F3 — outdoor sky fireworks, Finale3D / StageForge CSV import, acoustic delay (VIRTUAL PREVIEW — NOT A FIRING
 * SYSTEM):
 *  - real WebGL: a Test Launch shell renders non-black burst pixels; readPixels exactly 0 on blackout
 *  - FL12: zero new THREE.Lights and a stable renderer.info.programs count across blackout / master / re-prepare churn
 *  - Spectacle tab: place a rack, author a shell, import a Finale Generic CSV (report + atomic commit), bind to the
 *    take timeline, Undo / Redo of the import as ONE document edit
 */
const POLL = { timeout: 25_000 };

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

async function openStudio(page) {
  await page.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe?.getOfflineSessionHost?.())), POLL).toBe(true);
}

test('F3 render: Test Launch burst is non-black, readPixels 0 on blackout, zero new lights, stable programs @safety', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openStudio(page);
  // Warm the optional Studio housings before measuring the fireworks program count.
  await expect.poll(() => page.evaluate(() => {
    const probe = window.stageforgeProbe;
    return probe.graphicsProbe().tier === 'low' || probe.renderStats().gearMeshes > 0;
  }), POLL).toBe(true);

  const r = await page.evaluate(async () => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    const renderer = engine.renderer;
    const gl = renderer.getContext();
    const cam = engine.camera;
    const dir = cam.getWorldDirection(cam.position.clone());
    const at = cam.position.clone().addScaledVector(dir, 70);
    const doc = {
      mode: 'preview-only', version: 1, seed: 9,
      fireworkRacks: [{ id: 'rack-1', label: 'Test Rack', positionM: [at.x, at.y - 30, at.z], quaternion: [0, 0, 0, 1] }],
    };
    const flash = engine.previewFlashState;
    let clock = flash.clockMs + 20000;
    const setClock = (t) => { flash.clockMs = t; flash.budgetClock.clockMs = t; };
    const read = (object) => {
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(null);
      renderer.setClearColor(0x000000, 0);
      renderer.render(object, cam);
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      renderer.setRenderTarget(prev);
      let s = 0;
      for (let i = 0; i < px.length; i += 4) s += px[i] + px[i + 1] + px[i + 2];
      return s;
    };
    const countLights = () => { let n = 0; engine.scene.traverse((o) => { if (o.isLight) n++; }); return n; };
    /** Synchronous: launch one test shell and step the preview clock to `ms` after launch (past the break). */
    const launch = (ms, dark = false, family = 'peony') => {
      const runtime = engine.spectacle;
      clock += 30000;
      setClock(clock);
      runtime.triggerPreviewFirework('rack-1', { family, rgb: [1, 0.5, 0.2], heightM: 30, caliberMm: 100 });
      for (let t = 0; t <= ms; t += 16) { setClock(clock + t); runtime.evaluate(0, 1 / 60, dark); }
      clock += ms;
    };

    const out = {};
    out.lightsBefore = countLights();
    await engine.setSpectacleDocument(doc);
    const runtime = engine.spectacle;
    const fw = runtime.getSubsystem('fireworks');
    out.loaded = Boolean(fw);
    out.lightsAfterLoad = countLights();
    const liftMs = 1000; // 30 m / 100 mm lift ≈ 0.6 s; peony stars live ≈ 2 s after the break
    launch(liftMs + 400);
    out.info = fw.getInfo();
    out.lit = read(fw.group);
    out.stats = runtime.getStats();

    runtime.evaluate(0, 1 / 60, true);
    out.blackout = read(runtime.getGroup());
    out.clearedOnBlackout = (runtime.preview?.fireworks?.length ?? 0) === 0;
    engine.spectacleMaster = 0;
    launch(liftMs + 400);
    out.masterZero = read(runtime.getGroup());
    engine.spectacleMaster = 1;

    for (let i = 0; i < 3; i++) { launch(liftMs + 200, false, i % 2 ? 'crossette' : 'willow'); read(engine.scene); }
    out.programsBefore = renderer.info.programs?.length ?? -1;
    for (let i = 0; i < 12; i++) {
      engine.spectacleMaster = i % 3 === 0 ? 0 : 1;
      launch(liftMs + 100, i % 2 === 0, ['brocade', 'palm', 'ring', 'comet', 'mine', 'chrysanthemum'][i % 6]);
      if (i % 4 === 0) await engine.setSpectacleDocument(structuredClone(doc));
      read(engine.scene);
    }
    engine.spectacleMaster = 1;
    out.programsAfter = renderer.info.programs?.length ?? -1;
    out.lightsAfterChurn = countLights();
    return out;
  });

  expect(r.loaded).toBe(true);
  expect(r.lightsAfterLoad).toBe(r.lightsBefore);
  expect(r.info.active).toBe(true);
  expect(r.info.liveStars).toBeGreaterThan(0);
  expect(r.lit).toBeGreaterThan(0);
  expect(r.stats.drawCalls).toBeLessThanOrEqual(3);
  expect(r.stats.triangles).toBeLessThanOrEqual(57600);
  expect(r.blackout).toBe(0);
  expect(r.clearedOnBlackout).toBe(true);
  expect(r.masterZero).toBe(0);
  expect(r.programsBefore).toBeGreaterThan(0);
  expect(r.programsAfter).toBe(r.programsBefore);
  expect(r.lightsAfterChurn).toBe(r.lightsBefore);
  expect(errors).toEqual([]);
});

test('F3 Spectacle tab: place rack, author shell, import Finale CSV with report, bind to timeline, Undo / Redo import', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openStudio(page);

  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
  await expect(page.getByTestId('spectacle-panel')).toBeVisible(POLL);
  await expect(page.getByTestId('f3-editor')).toBeVisible(POLL);

  // Rack: place → Rack Inspector; yaw round-trips through the stored quaternion; Test Launch.
  await page.getByTestId('spectacle-add-rack').click();
  await expect(page.getByTestId('f3-rack-inspector')).toBeVisible(POLL);
  const yaw = page.getByTestId('f3-rack-yaw');
  await yaw.fill('20');
  await yaw.press('Enter');
  await expect(page.getByTestId('f3-rack-yaw')).toHaveValue('20', POLL);
  await page.getByTestId('f3-test-family').selectOption('willow');
  await page.getByTestId('f3-test-launch').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().spectacle?.preview?.fireworks?.length ?? 0), POLL).toBeGreaterThan(0);

  // Manual shell + 5-shell fan volley (a program is created in the same undoable edit).
  await page.getByTestId('f3-shell-at').fill('4');
  await page.getByTestId('f3-shell-family').selectOption('crossette');
  await page.getByTestId('f3-add-shell').click();
  await expect(page.getByTestId('f3-shell-list').locator('[data-testid^="f3-shell-shell-"]')).toHaveCount(1, POLL);
  await page.getByTestId('f3-add-volley').click();
  await expect(page.getByTestId('f3-shell-list').locator('[data-testid^="f3-shell-shell-"]')).toHaveCount(6, POLL);
  await page.getByTestId('f3-remove-shell-1').click();
  await expect(page.getByTestId('f3-shell-list').locator('[data-testid^="f3-shell-shell-"]')).toHaveCount(5, POLL);

  // Finale Generic CSV import: paste → report → edit invalidates Commit (R12-H1/R12-M6) → Load sample → atomic commit.
  await page.getByTestId('f3-csv-sample').click();
  await expect(page.getByTestId('f3-csv-text')).toHaveValue(/RACK HEADER/, POLL);
  await page.getByTestId('f3-csv-analyze').click();
  await expect(page.getByTestId('f3-import-report')).toBeVisible(POLL);
  await expect(page.getByTestId('f3-csv-commit')).toBeEnabled();
  // Editing analyzed CSV text MUST clear the report and disable Commit immediately.
  await page.getByTestId('f3-csv-text').fill('edited-stale-csv');
  await expect(page.getByTestId('f3-csv-commit')).toBeDisabled(POLL);
  await expect(page.getByTestId('f3-import-report')).toHaveCount(0);
  // Load sample again and complete full analyze + commit flow.
  await page.getByTestId('f3-csv-sample').click();
  await expect(page.getByTestId('f3-csv-text')).toHaveValue(/RACK HEADER/, POLL);
  await page.getByTestId('f3-csv-analyze').click();
  await expect(page.getByTestId('f3-import-report')).toBeVisible(POLL);
  await expect(page.getByTestId('f3-report-dialect')).toHaveText('finale-generic');
  await expect(page.getByTestId('f3-report-counts')).toContainText('4 shells · 2 racks');
  await expect(page.getByTestId('f3-report-discarded')).toContainText('E-Match');
  await expect(page.getByTestId('f3-import-report')).toContainText('Mystery Shell');
  const shellsBefore = await page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().spectacle.getSubsystem('fireworks')?.getInfo().shells ?? 0);
  await page.getByTestId('f3-csv-commit').click();
  await expect(page.getByTestId('f3-shell-list').locator('[data-testid^="f3-shell-fw-"]')).toHaveCount(4, POLL);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().spectacle.getSubsystem('fireworks')?.getInfo().shells ?? 0), POLL).toBe(shellsBefore + 4);
  await expect(page.getByTestId('f3-rack-pick').locator('option')).toHaveCount(3);

  // Undo removes the whole import (racks + program) in one step; Redo restores it.
  await page.getByRole('button', { name: 'Undo document edit', exact: true }).click();
  await expect(page.getByTestId('f3-rack-pick').locator('option')).toHaveCount(1, POLL);
  await expect(page.getByTestId('f3-shell-list').locator('[data-testid^="f3-shell-fw-"]')).toHaveCount(0, POLL);
  await page.getByRole('button', { name: 'Redo document edit', exact: true }).click();
  await expect(page.getByTestId('f3-rack-pick').locator('option')).toHaveCount(3, POLL);
  await expect(page.getByTestId('f3-shell-list').locator('[data-testid^="f3-shell-fw-"]')).toHaveCount(4, POLL);

  // Bind the imported program to the take timeline at 5 s.
  await expect(page.getByTestId('spectacle-add-to-timeline')).toBeEnabled(POLL);
  await page.getByTestId('spectacle-at-seconds').fill('5');
  await page.getByTestId('spectacle-add-to-timeline').click();
  await expect(page.getByTestId('spectacle-seq-5000')).toContainText('Finale3D Import', POLL);

  // Acoustics toggle + speed (audio only).
  await page.getByTestId('f3-acoustics-enabled').check();
  await expect(page.getByTestId('f3-acoustics-speed')).toBeEnabled(POLL);
  await expect(page.getByTestId('f3-acoustics')).toContainText('343 m/s');

  // Rejected CSV: DMX export → actionable error, nothing committed.
  await page.getByTestId('f3-csv-text').fill('Universe,Channel,Value,Time\n1,1,255,0\n');
  await page.getByTestId('f3-csv-analyze').click();
  await expect(page.getByTestId('f3-csv-error')).toContainText('Generic CSV', POLL);
  await expect(page.getByTestId('f3-csv-commit')).toBeDisabled();

  expect(errors).toEqual([]);
});
