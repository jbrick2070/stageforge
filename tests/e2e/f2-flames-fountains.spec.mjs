import { expect, test } from '@playwright/test';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';

/**
 * Sprint F2 — stage flames, dancing fountains + underwater RGBW lights (VIRTUAL PREVIEW — NOT A FIRING SYSTEM):
 *  - real WebGL: flame plume + fountain jets render non-black when test-fired; readPixels exactly 0 on blackout
 *  - FL12: zero new THREE.Lights and a stable renderer.info.programs count across blackout / master / re-prepare churn
 *  - depth FX: the emitter hook attaches under Cinematic (`sf-dfx-emitter` program cache key); Balanced falls back
 *  - occlusion: an opaque stub-emitter plane in front hides the plume completely
 *  - Spectacle tab: lazy F2 editor, Test Flame Burst, bursts with Undo, Preview Fountain Dance, RX bindings (zero TX)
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

/** Installs `window.__f2` helpers: a show doc in front of the camera, deterministic preview-clock driving, readPixels. */
async function installHelpers(page) {
  await page.evaluate(async () => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    const renderer = engine.renderer;
    const gl = renderer.getContext();
    const cam = engine.camera;
    const dir = cam.getWorldDirection(cam.position.clone());
    const at = cam.position.clone().addScaledVector(dir, 10);
    const near = cam.position.clone().addScaledVector(dir, 4);
    const doc = {
      mode: 'preview-only', version: 1, seed: 5,
      flames: [{
        id: 'flame-bar-1', kind: 'bar', positionM: [at.x, at.y - 2.5, at.z], yawDeg: 0, pitchDeg: 0,
        nozzleCount: 6, lengthM: 3, maxHeightM: 5, radiusM: 0.12, palette: 'natural', kelvin: 1800,
      }],
      waterLights: [{
        id: 'water-light-1', positionM: [at.x + 1, at.y - 3, at.z], yawDeg: 0, pitchDeg: 90, coneHalfAngleDeg: 20,
        rgbw: [0, 0.4, 1, 0.2], intensity: 1,
      }],
      fountains: [
        { id: 'fountain-fan-1', kind: 'fan', positionM: [at.x + 1, at.y - 3, at.z], yawDeg: 0, pitchDeg: 70, maxHeightM: 5, fanCount: 5, waterLightIds: ['water-light-1'] },
        { id: 'fountain-mist-1', kind: 'mist', positionM: [at.x - 2, at.y - 3, at.z], yawDeg: 0, pitchDeg: 90, maxHeightM: 3 },
      ],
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
    /** Synchronous (no await → no engine frame interleaves): fire both previews, then step `ms` on the preview clock. */
    const fire = (ms = 400, dark = false) => {
      const runtime = engine.spectacle;
      clock += 5000;
      setClock(clock);
      runtime.triggerPreviewPulse('flame');
      runtime.triggerPreviewPulse('fountain', undefined, 'all-high');
      for (let t = 0; t <= ms; t += 16) { setClock(clock + t); runtime.evaluate(0, 1 / 60, dark); }
      clock += ms;
    };
    window.__f2 = { engine, doc, read, fire, countLights, near, cam };
  });
}

test('F2 render: flames + fountains non-black when fired, readPixels 0 on blackout, zero new lights, stable programs, occlusion @safety', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openStudio(page);
  // Complete optional housing uploads before measuring spectacle shader stability.
  await expect.poll(() => page.evaluate(() => {
    const probe = window.stageforgeProbe;
    return probe.graphicsProbe().tier === 'low' || probe.renderStats().gearMeshes > 0;
  }), POLL).toBe(true);
  await installHelpers(page);

  const r = await page.evaluate(async () => {
    const { engine, doc, read, fire, countLights, near, cam } = window.__f2;
    const out = {};
    out.lightsBefore = countLights();
    await engine.setSpectacleDocument(doc);
    const runtime = engine.spectacle;
    const flames = runtime.getSubsystem('flames');
    const fountains = runtime.getSubsystem('fountains');
    out.loaded = [Boolean(flames), Boolean(fountains)];
    out.lightsAfterLoad = countLights();

    fire(400);
    out.flamesActive = flames.getInfo().active;
    out.fountainsActive = fountains.getInfo().active;
    out.flameLit = read(flames.group);
    out.fountainLit = read(fountains.group);
    out.drawCost = runtime.getStats();
    out.spill = runtime.getCrowdSpill()?.flat().length ?? 0;

    // Blackout gate (FL4): the whole spectacle layer reads back exactly 0, spill cut on the same frame.
    runtime.evaluate(0, 1 / 60, true);
    out.blackout = read(runtime.getGroup());
    out.spillBlackout = runtime.getCrowdSpill();
    engine.spectacleMaster = 0;
    runtime.evaluate(0, 1 / 60, false);
    out.masterZero = read(runtime.getGroup());
    engine.spectacleMaster = 1;

    // Occlusion: an opaque (black, depth-writing) stub-emitter plane between camera and plume hides it completely.
    fire(300);
    const stub = runtime.registerTestStubEmitter({ rgb: [0, 0, 0], intensity: 0, positionM: [near.x, near.y, near.z], sizeM: 80 });
    stub.mesh.lookAt(cam.position);
    runtime.evaluate(0, 1 / 60, false);
    out.occluded = read(runtime.getGroup());
    stub.dispose();
    fire(300);
    out.unoccluded = read(runtime.getGroup());

    // FL12: programs stable across blackout / master / re-prepare / re-fire churn; still zero new lights.
    for (let i = 0; i < 4; i++) { fire(100); read(engine.scene); }
    out.programsBefore = engine.renderer.info.programs?.length ?? -1;
    for (let i = 0; i < 24; i++) {
      engine.spectacleMaster = i % 3 === 0 ? 0 : 1;
      fire(64, i % 2 === 0);
      if (i % 8 === 0) await engine.setSpectacleDocument(structuredClone(doc));
      read(engine.scene);
    }
    engine.spectacleMaster = 1;
    out.programsAfter = engine.renderer.info.programs?.length ?? -1;
    out.lightsAfterChurn = countLights();
    return out;
  });

  expect(r.loaded).toEqual([true, true]);
  expect(r.lightsAfterLoad).toBe(r.lightsBefore);
  expect(r.flamesActive).toBe(true);
  expect(r.fountainsActive).toBe(true);
  expect(r.flameLit).toBeGreaterThan(0);
  expect(r.fountainLit).toBeGreaterThan(0);
  expect(r.drawCost.drawCalls).toBeLessThanOrEqual(2 + 4);
  expect(r.drawCost.triangles).toBeLessThanOrEqual(1664 + 13824);
  expect(r.spill).toBe(12);
  expect(r.blackout).toBe(0);
  expect(r.spillBlackout).toBeNull();
  expect(r.masterZero).toBe(0);
  expect(r.occluded).toBe(0);
  expect(r.unoccluded).toBeGreaterThan(0);
  expect(r.programsBefore).toBeGreaterThan(0);
  expect(r.programsAfter).toBe(r.programsBefore);
  expect(r.lightsAfterChurn).toBe(r.lightsBefore);
  expect(errors).toEqual([]);
});

test('F2 depth FX: emitter hook attaches under Cinematic; Balanced falls back to the un-faded emitter', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openStudio(page);
  await openLegacyArena(page);
  await page.getByRole('button', { name: /Arena Rock/ }).first().click();
  await installHelpers(page);

  const balanced = await page.evaluate(async () => {
    const { engine, doc, read, fire } = window.__f2;
    window.stageforgeProbe.setQualityPreset('balanced');
    await engine.setSpectacleDocument(doc);
    const flames = engine.spectacle.getSubsystem('flames');
    fire(400);
    return {
      kind: flames.plumeMaterial.userData.sfDepthFxKind,
      depthFxOn: flames.plumeMaterial.uniforms.uSfDepthFxOn?.value ?? null,
      lit: read(flames.group),
    };
  });
  expect(balanced.kind).toBe('emitter');
  expect(balanced.depthFxOn).toBe(0);
  expect(balanced.lit).toBeGreaterThan(0);

  await page.evaluate(() => window.stageforgeProbe.setQualityPreset('cinematic'));
  const cacheKeys = () => page.evaluate(() => {
    const runtime = window.__f2.engine.spectacle;
    const key = (m) => (typeof m.customProgramCacheKey === 'function' ? m.customProgramCacheKey() : '');
    return {
      plume: key(runtime.getSubsystem('flames').plumeMaterial),
      mist: key(runtime.getSubsystem('fountains').mistMaterial),
      depthFxActive: Boolean(window.stageforgeProbe.graphicsProbe().cinematic?.depthFxActive),
    };
  });
  await expect.poll(async () => (await cacheKeys()).plume, POLL).toContain('sf-dfx-emitter');
  const keys = await cacheKeys();
  expect(keys.mist).toContain('sf-dfx-emitter');
  expect(keys.depthFxActive).toBe(true);
  const cinematicLit = await page.evaluate(() => {
    const { engine, read, fire } = window.__f2;
    fire(400);
    return read(engine.spectacle.getSubsystem('flames').group);
  });
  expect(cinematicLit).toBeGreaterThan(0);
  await page.evaluate(() => window.stageforgeProbe.setQualityPreset('balanced'));
  expect(errors).toEqual([]);
});

/** Evaluate 300 ms after the queued Studio pulse on the preview clock (pulses persist; the engine may be in standby). */
function pulseBurns(kind) {
  const engine = window.stageforgeProbe.getOfflineSessionHost();
  const runtime = engine.spectacle;
  const pulse = runtime?.preview?.pulses.find((p) => p.kind === kind);
  if (!pulse) return false;
  const flash = engine.previewFlashState;
  flash.clockMs = flash.budgetClock.clockMs = pulse.startClockMs + 300;
  runtime.evaluate(0, 1 / 60, false);
  return runtime.getSubsystem(kind === 'flame' ? 'flames' : 'fountains').getInfo().active;
}

test('F2 Spectacle tab: lazy editor, Test Flame Burst, bursts + Undo, Preview Fountain Dance, RX bindings (zero TX)', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openStudio(page);

  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
  await expect(page.getByTestId('spectacle-panel')).toBeVisible(POLL);
  await expect(page.getByTestId('f2-editor')).toBeVisible(POLL);
  await expect(page.getByTestId('f2-rx-badge')).toHaveText('RX Preview Only — Zero TX');

  // Flame: place → editor; edit a field; test burst; author a burst on a program; Undo removes it.
  await page.getByTestId('spectacle-add-flame').click();
  await expect(page.getByTestId('f2-flame-editor')).toBeVisible(POLL);
  await page.getByTestId('f2-flame-kind').selectOption('bar');
  await expect(page.getByTestId('f2-flame-kind')).toHaveValue('bar', POLL);
  const nozzles = page.getByTestId('f2-flame-nozzles');
  await nozzles.fill('4');
  await nozzles.press('Enter');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().spectacle?.getSubsystem('flames')?.getInfo().nozzles ?? 0), POLL).toBe(4);
  const height = page.getByTestId('f2-flame-height');
  await height.fill('7');
  await height.press('Enter');
  await expect(page.getByTestId('f2-flame-height')).toHaveValue('7', POLL);
  await page.getByTestId('f2-test-flame').click();
  await expect.poll(() => page.evaluate(pulseBurns, 'flame'), POLL).toBe(true);

  await page.getByTestId('spectacle-add-program').click();
  await page.getByTestId('f2-burst-at').fill('1.5');
  await page.getByTestId('f2-add-burst').click();
  await expect(page.getByTestId('f2-burst-1500')).toBeVisible(POLL);
  await page.getByRole('button', { name: 'Undo document edit', exact: true }).click();
  await expect(page.getByTestId('f2-burst-1500')).toHaveCount(0, POLL);
  await page.getByRole('button', { name: 'Redo document edit', exact: true }).click();
  await expect(page.getByTestId('f2-burst-1500')).toBeVisible(POLL);
  await expect(page.getByTestId('f2-preview-program')).toBeEnabled();
  await page.getByTestId('f2-preview-program').click();
  await page.getByTestId('f2-preview-stop').click();

  // RX bindings: flameFire requires a distinct ARM slot; add one; toggle the read-only RX preview.
  await page.getByTestId('f2-rx-arm').fill('1');
  await expect(page.getByTestId('f2-rx-arm-error')).toBeVisible();
  await expect(page.getByTestId('f2-rx-add')).toBeDisabled();
  await page.getByTestId('f2-rx-arm').fill('2');
  await page.getByTestId('f2-rx-add').click();
  await expect(page.getByTestId('f2-rx-list').locator('[data-testid^="f2-rx-rx"]')).toHaveCount(1, POLL);
  await page.getByTestId('f2-rx-enable').check();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().spectacle.isRxPreviewEnabled()), POLL).toBe(true);
  await page.getByTestId('f2-rx-enable').uncheck();

  // Fountain + linked underwater light: dance preview with a preview-only style; a persisted schema pattern.
  await page.getByTestId('spectacle-add-water-light').click();
  await expect(page.getByTestId('f2-light-editor')).toBeVisible(POLL);
  await page.getByTestId('f2-add-light-key').click();
  await expect(page.getByTestId('f2-light-key-list').locator('[data-testid^="f2-light-key-"]')).toHaveCount(1, POLL);
  await page.getByTestId('spectacle-add-fountain').click();
  await expect(page.getByTestId('f2-fountain-editor')).toBeVisible(POLL);
  await page.getByTestId('f2-fountain-light-water-light-1').click();
  await expect(page.getByTestId('f2-fountain-light-water-light-1')).toHaveClass(/border-amber-400/, POLL);
  await page.getByTestId('f2-dance-style').selectOption('fan-sweep');
  await page.getByTestId('f2-preview-fountain').click();
  await expect.poll(() => page.evaluate(pulseBurns, 'fountain'), POLL).toBe(true);
  await expect(page.getByTestId('f2-pattern-kind').locator('option')).toHaveCount(4);
  await page.getByTestId('f2-pattern-kind').selectOption('chase');
  await page.getByTestId('f2-pattern-bpm').fill('128');
  await page.getByTestId('f2-add-pattern').click();
  await expect(page.getByTestId('f2-pattern-list')).toContainText('128 BPM', POLL);

  expect(errors).toEqual([]);
});
