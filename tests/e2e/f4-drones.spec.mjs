import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

/**
 * Sprint F4 — drone swarm, procedural formations, continuous clearance QA, Skybrush / CSV import (VIRTUAL PREVIEW —
 * NOT A FLIGHT SYSTEM):
 *  - real WebGL: a placed swarm renders non-black pixels; readPixels exactly 0 on blackout; zero new THREE.Lights
 *  - Spectacle tab: + Drones ×100, a text "LAGOON" formation key, Run Clearance QA (disclaimer + verdict),
 *    import a synthetic .skyc and a drone CSV with report → commit, fixture count, Undo / Redo as ONE document edit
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

/** Synthetic Skybrush .skyc: `n` drones climbing 20 m (Skybrush Z-up), a red/black ledctrl loop, a pyro section. */
function syntheticSkyc(n = 12) {
  const lights = Buffer.from([0x0c, 3, 0x04, 255, 0, 0, 25, 0x06, 25, 0x0d, 0x00]).toString('base64');
  const show = {
    version: 1,
    swarm: {
      drones: Array.from({ length: n }, (_, i) => {
        const x = (i % 50) * 3;
        const y = Math.floor(i / 50) * 3;
        return {
          type: 'generic',
          settings: {
            name: `Drone ${i + 1}`,
            trajectory: { version: 1, takeoffTime: 0, points: [[0, [x, y, 0], []], [5, [x, y, 20], [[x, y, 6], [x, y, 14]]]] },
            lights: { version: 1, data: lights },
          },
        };
      }),
    },
    pyro: { events: [] },
  };
  return Buffer.from(zipSync({ 'show.json': strToU8(JSON.stringify(show)) }));
}

const fixtureButtons = (page) => page.getByTestId('spectacle-fixture-list').locator('[data-testid^="spectacle-fixture-"]');
const droneCount = desk => desk.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().spectacle?.getSubsystem('drones')?.hydratedDroneCount ?? 0);

async function showFiles(desk) {
  await desk.getByRole('button', { name: 'Show files', exact: true }).click();
  return desk.getByRole('dialog', { name: 'Show files', exact: true });
}

async function saveFromFiles(desk, files, name) {
  const saving = desk.waitForEvent('download', { timeout: 15_000 });
  await files.getByRole('button', { name, exact: true }).click();
  return readFile(await (await saving).path());
}

test('rig and reviewed MVR imports preserve drone bytes through a clean-profile bundle reopen', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true }));
  await openStudio(page);
  page.on('dialog', dialog => void dialog.accept());
  const attachments = () => page.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics().activeAssets);
  const rigName = () => page.evaluate(() => window.stageforgeProbe.rig().name);

  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
  await page.getByTestId('f4-import-file').setInputFiles({ name: 'sprint71.skyc', mimeType: 'application/zip', buffer: syntheticSkyc() });
  await page.getByTestId('f4-import-commit').click();
  await expect.poll(() => droneCount(page), POLL).toBe(12);
  const priorAssets = await attachments();
  expect(priorAssets).toEqual([expect.objectContaining({ role: 'drone-trajectory', required: true })]);
  const [trajectory] = priorAssets;
  const initialRig = await rigName();

  let files = await showFiles(page);
  const transfer = page.waitForEvent('download');
  await files.getByRole('button', { name: /Rig for consoles and visualizers/ }).click();
  const archive = unzipSync(await readFile(await (await transfer).path()));
  const scene = strFromU8(archive['GeneralSceneDescription.xml']);
  const matrix = '<Matrix>{1,0,0}{0,1,0}{0,0,1}{2000,0,5000}</Matrix>';
  const extra = `<Truss uuid="C3087A36-63D0-4C49-A37A-464CF64F99A1" name="Guest truss">${matrix}</Truss>` +
    `<VideoScreen uuid="C3087A36-63D0-4C49-A37A-464CF64F99A2" name="Guest screen">${matrix}</VideoScreen>`;
  archive['GeneralSceneDescription.xml'] = strToU8(scene.replace(/<ChildList>/, `$&${extra}`));
  const mvr = { name: 'edited.mvr', mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(archive)) };

  const replacement = JSON.parse(strFromU8(archive['StageForge_show.json'])).rig;
  replacement.name = 'Sprint 71 replacement rig';
  await files.getByLabel('Open show file').setInputFiles({ name: 'replacement.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(replacement)) });
  await expect(files).toBeHidden();
  await expect.poll(rigName).toBe(replacement.name);
  await expect.poll(() => droneCount(page), POLL).toBe(12);
  expect(await attachments()).toEqual(priorAssets);

  const report = page.getByRole('dialog', { name: 'MVR import preflight' });
  files = await showFiles(page);
  await files.getByLabel('Open show file').setInputFiles(mvr);
  await expect(report).toContainText('Guest truss');
  await expect(report).toContainText('Guest screen');
  await report.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await rigName()).toBe(replacement.name);
  expect(await attachments()).toEqual(priorAssets);

  files = await showFiles(page);
  await files.getByLabel('Open show file').setInputFiles(mvr);
  await report.getByRole('button', { name: 'Import', exact: true }).click();
  await expect.poll(rigName).toBe(initialRig);
  await expect.poll(() => droneCount(page), POLL).toBe(12);
  expect(await attachments()).toContainEqual(trajectory);
  await page.getByRole('button', { name: 'Undo document edit' }).click();
  await expect.poll(rigName).toBe(replacement.name);
  expect(await attachments()).toEqual(priorAssets);
  await page.getByRole('button', { name: 'Redo document edit' }).click();
  await expect.poll(rigName).toBe(initialRig);

  files = await showFiles(page);
  const bundle = await saveFromFiles(page, files, 'Save show (.sfshow)');
  const trajectoryBytes = unzipSync(bundle)[trajectory.path];
  expect(trajectoryBytes).toHaveLength(trajectory.bytes);
  const fresh = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  try {
    const reopened = await fresh.newPage();
    reopened.setDefaultTimeout(15_000);
    await reopened.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true }));
    reopened.on('dialog', dialog => void dialog.accept());
    await openStudio(reopened);
    const freshFiles = await showFiles(reopened);
    await freshFiles.getByLabel('Open show file').setInputFiles({ name: 'reopened.sfshow', mimeType: 'application/zip', buffer: bundle });
    await expect(freshFiles).toBeHidden();
    await expect.poll(() => droneCount(reopened), POLL).toBe(12);

    const jsonFiles = await showFiles(reopened);
    const plain = await saveFromFiles(reopened, jsonFiles, 'Save show JSON');
    await jsonFiles.getByLabel('Open show file').setInputFiles({ name: 'reopened.json', mimeType: 'application/json', buffer: plain });
    await expect(jsonFiles).toBeHidden();
    await expect.poll(() => droneCount(reopened)).toBe(0);
    await showFiles(reopened);
    await expect(jsonFiles.getByText(/Missing trajectory/)).toBeVisible();
    const copy = await saveFromFiles(reopened, jsonFiles, 'Save show JSON');
    expect(JSON.parse(copy).spectacle.assets).toEqual(JSON.parse(plain).spectacle.assets);
    const relink = jsonFiles.getByRole('button', { name: /^Relink .*sf-trajectory/ });
    await expect(relink).toBeVisible();
    const wrongBytes = Buffer.from(trajectoryBytes);
    wrongBytes[wrongBytes.length - 1] ^= 1;
    const choosingWrong = reopened.waitForEvent('filechooser');
    await relink.click();
    await (await choosingWrong).setFiles({ name: trajectory.name, mimeType: trajectory.mime, buffer: wrongBytes });
    await expect(jsonFiles.getByText(/SHA-256 mismatch/)).toBeVisible();
    expect(await droneCount(reopened)).toBe(0);
    await expect(jsonFiles.getByText(/Missing trajectory/)).toBeVisible();
    const choosing = reopened.waitForEvent('filechooser');
    await relink.click();
    await (await choosing).setFiles({ name: trajectory.name, mimeType: trajectory.mime, buffer: Buffer.from(trajectoryBytes) });
    await expect.poll(() => droneCount(reopened), POLL).toBe(12);
    await expect(jsonFiles.getByRole('button', { name: /^Replace .*sf-trajectory/ })).toHaveCount(0);

    await jsonFiles.getByLabel('Open show file').setInputFiles({ name: 'reimport.json', mimeType: 'application/json', buffer: plain });
    await expect(jsonFiles).toBeHidden();
    await reopened.getByRole('button', { name: 'Spectacle', exact: true }).click();
    const source = { name: 'sprint71.skyc', mimeType: 'application/zip', buffer: syntheticSkyc() };
    await reopened.getByTestId('f4-import-file').setInputFiles(source);
    const commit = reopened.getByTestId('f4-import-commit');
    await expect(commit).toHaveText('Restore missing trajectories');
    await commit.click();
    await expect.poll(() => droneCount(reopened), POLL).toBe(12);
    const repairedFiles = await showFiles(reopened);
    const repaired = unzipSync(await saveFromFiles(reopened, repairedFiles, 'Save show (.sfshow)'));
    expect(JSON.parse(strFromU8(repaired['show.json'])).spectacle).toEqual(JSON.parse(plain).spectacle);
    expect(repaired[trajectory.path]).toEqual(trajectoryBytes);
    await repairedFiles.getByRole('button', { name: 'Close Show files' }).click();

    // An ordinary second import still adds another swarm when the trajectory is already attached.
    await reopened.getByTestId('f4-import-file').setInputFiles({ ...source, name: 'second-swarm.skyc' });
    await expect(commit).toHaveText('✓ Commit to Show');
    await commit.click();
    await expect.poll(() => droneCount(reopened), POLL).toBe(24);

    // A show with only an unused declaration can save and re-import the swarm in one action.
    const inventory = JSON.parse(plain);
    delete inventory.spectacle.droneGroups;
    for (const program of inventory.spectacle.programs ?? []) delete program.droneTracks;
    const inventoryFiles = await showFiles(reopened);
    await inventoryFiles.getByLabel('Open show file').setInputFiles({
      name: 'unused-trajectory.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(inventory)),
    });
    await expect(inventoryFiles).toBeHidden();
    await expect.poll(() => droneCount(reopened)).toBe(0);
    const inventorySave = await showFiles(reopened);
    const inventoryZip = unzipSync(await saveFromFiles(reopened, inventorySave, 'Save show (.sfshow)'));
    expect(JSON.parse(strFromU8(inventoryZip['show.json'])).spectacle.assets).toEqual(inventory.spectacle.assets);
    await inventorySave.getByRole('button', { name: 'Close Show files' }).click();
    await reopened.getByTestId('f4-import-file').setInputFiles(source);
    await expect(commit).toHaveText('✓ Commit to Show');
    await commit.click();
    await expect.poll(() => droneCount(reopened), POLL).toBe(12);
  } finally {
    await fresh.close();
  }
});

test('restoring an original source uses no additional drone capacity', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true }));
  await openStudio(page);
  page.on('dialog', dialog => void dialog.accept());
  const source = { name: 'large-swarm.skyc', mimeType: 'application/zip', buffer: syntheticSkyc(1100) };
  const commit = page.getByTestId('f4-import-commit');
  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
  await page.getByTestId('f4-import-file').setInputFiles(source);
  await commit.click();
  await expect.poll(() => droneCount(page), POLL).toBe(1100);
  const files = await showFiles(page);
  const plain = await saveFromFiles(page, files, 'Save show JSON');
  await files.getByLabel('Open show file').setInputFiles({ name: 'large-swarm.json', mimeType: 'application/json', buffer: plain });
  await expect(files).toBeHidden();
  await expect.poll(() => droneCount(page), POLL).toBe(0);
  await page.getByTestId('f4-import-file').setInputFiles(source);
  await expect(commit).toHaveText('Restore missing trajectories');
  await commit.click();
  await expect.poll(() => droneCount(page), POLL).toBe(1100);
  await page.getByRole('button', { name: 'Undo document edit' }).click();
  await expect.poll(() => droneCount(page), POLL).toBe(0);
  await page.getByRole('button', { name: 'Redo document edit' }).click();
  await expect.poll(() => droneCount(page), POLL).toBe(1100);
});

test('session and take recovery restore drone trajectory bytes before portable save', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true }));
  await openStudio(page);
  page.on('dialog', dialog => void dialog.accept());
  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
  await page.getByTestId('f4-import-file').setInputFiles({ name: 'sprint71.skyc', mimeType: 'application/zip', buffer: syntheticSkyc() });
  await page.getByTestId('f4-import-commit').click();
  await expect.poll(() => droneCount(page), POLL).toBe(12);
  await expect(page.locator('main')).toHaveAttribute('data-session-recovery', 'saved', POLL);
  await page.reload();
  await page.getByTestId('session-recovery-banner').getByRole('button', { name: 'Restore session', exact: true }).click();
  await expect.poll(() => droneCount(page), POLL).toBe(12);
  let files = await showFiles(page);
  const before = unzipSync(await saveFromFiles(page, files, 'Save show (.sfshow)'));
  const trajectory = JSON.parse(strFromU8(before['show.json'])).spectacle.assets[0];
  await files.getByRole('button', { name: 'Close Show files' }).click();

  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await page.getByRole('button', { name: 'Record take', exact: true }).click();
  await page.getByLabel('Camera view').selectOption('overhead');
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  await expect.poll(() => page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('stageforge-take-recovery');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const read = db.transaction('recovery', 'readonly').objectStore('recovery').get('current');
        read.onsuccess = () => resolve(Boolean(read.result?.showJson.includes('drone-trajectory') && !read.result.isDraft));
        read.onerror = () => reject(read.error);
      });
    } finally { db.close(); }
  }), POLL).toBe(true);
  await page.reload();
  await page.getByTestId('take-recovery-banner').getByRole('button', { name: 'Restore take', exact: true }).click();
  await expect.poll(() => droneCount(page), POLL).toBe(12);
  files = await showFiles(page);
  const after = unzipSync(await saveFromFiles(page, files, 'Save show (.sfshow)'));
  expect(after[`assets/${trajectory.sha256}`]).toEqual(before[`assets/${trajectory.sha256}`]);
});

test('F4 render: a swarm is non-black, readPixels 0 on blackout, zero new lights @safety', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await openStudio(page);

  const r = await page.evaluate(async () => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    const renderer = engine.renderer;
    const gl = renderer.getContext();
    const cam = engine.camera;
    const dir = cam.getWorldDirection(cam.position.clone());
    const at = cam.position.clone().addScaledVector(dir, 60);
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
    const doc = {
      mode: 'preview-only', version: 1, seed: 4,
      droneGroups: [{
        id: 'drones-1', label: 'Swarm', count: 200, source: 'procedural', originM: [at.x, at.y - 20, at.z], yawDeg: 0, scale: 1, minClearanceM: 1.5, startMs: 0,
        formation: { algorithm: 'sf-formations-1', seed: 4, keys: [{ atMs: 0, shape: 'grid', centerM: [at.x, at.y, at.z], sizeM: 40, yawDeg: 0, transitionMs: 2000, rgb: [1, 0.6, 0.2] }] },
      }],
    };
    const out = { lightsBefore: countLights() };
    await engine.setSpectacleDocument(doc);
    const runtime = engine.spectacle;
    runtime.evaluate(0, 1 / 60, false);
    const sys = runtime.getSubsystem('drones');
    out.loaded = Boolean(sys);
    out.count = sys?.droneCount ?? 0;
    out.lit = read(sys.group);
    out.stats = runtime.getStats();
    runtime.evaluate(0, 1 / 60, true);
    out.blackout = read(runtime.getGroup());
    engine.spectacleMaster = 0;
    runtime.evaluate(0, 1 / 60, false);
    out.masterZero = read(runtime.getGroup());
    engine.spectacleMaster = 1;
    out.lightsAfter = countLights();
    return out;
  });

  expect(r.loaded).toBe(true);
  expect(r.count).toBe(200);
  expect(r.lit).toBeGreaterThan(0);
  expect(r.stats.drawCalls).toBeLessThanOrEqual(2);
  expect(r.stats.triangles).toBeLessThanOrEqual(20480);
  expect(r.blackout).toBe(0);
  expect(r.masterZero).toBe(0);
  expect(r.lightsAfter).toBe(r.lightsBefore);
  expect(errors).toEqual([]);
});

test('F4 Spectacle tab: + Drones ×100, "LAGOON" key, Clearance QA disclaimer, .skyc + CSV import commit, Undo / Redo', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = collectErrors(page);
  await openStudio(page);

  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
  await expect(page.getByTestId('spectacle-panel')).toBeVisible(POLL);
  await expect(page.getByTestId('f4-editor')).toBeVisible(POLL);
  const fixturesStart = await fixtureButtons(page).count();

  // Place a procedural swarm.
  await page.getByTestId('spectacle-add-drones').click();
  await expect(page.getByTestId('f4-group-inspector')).toBeVisible(POLL);
  await expect(page.getByTestId('f4-group-count')).toContainText('1 swarm(s) · 100 drones', POLL);
  await expect(fixtureButtons(page)).toHaveCount(fixturesStart + 1, POLL);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().spectacle?.getSubsystem('drones')?.droneCount ?? 0), POLL).toBe(100);

  // Text formation key "LAGOON".
  await page.getByTestId('f4-key-shape').selectOption('text');
  await page.getByTestId('f4-key-text').fill('LAGOON');
  await page.getByTestId('f4-add-key').click();
  await expect(page.getByTestId('f4-key-list').locator('[data-testid^="f4-key-"]')).toHaveCount(2, POLL);
  await expect(page.getByTestId('f4-key-list')).toContainText('text “LAGOON”');

  // Continuous clearance QA (worker or in-thread fallback) with the mandatory disclaimer.
  await page.getByTestId('f4-qa-run').click();
  await expect(page.getByTestId('f4-qa-disclaimer')).toHaveText('Preview QA only — not flight certification', POLL);
  await expect(page.getByTestId('f4-qa-verdict')).toHaveText('PASS');
  await expect(page.getByTestId('f4-qa-violations')).toHaveText('0 violation(s)');

  // Preview Swarm runs on the preview clock.
  await page.getByTestId('f4-preview').click();
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe.getOfflineSessionHost().spectacle?.preview?.drones)), POLL).toBe(true);

  // Import a synthetic .skyc → report → QA → commit (group + trajectory asset in ONE edit).
  await page.getByTestId('f4-import-file').setInputFiles({ name: 'lagoon.skyc', mimeType: 'application/zip', buffer: syntheticSkyc(12) });
  await expect(page.getByTestId('f4-import-report')).toBeVisible(POLL);
  await expect(page.getByTestId('f4-report-dialect')).toHaveText('skyc');
  await expect(page.getByTestId('f4-report-counts')).toContainText('12 drones · 5.0 s');
  await expect(page.getByTestId('f4-report-discarded')).toContainText('Pyro');
  await page.getByTestId('f4-import-qa').click();
  await expect(page.getByTestId('f4-import-qa-disclaimer')).toHaveText('Preview QA only — not flight certification', POLL);
  await page.getByTestId('f4-import-commit').click();
  await expect(fixtureButtons(page)).toHaveCount(fixturesStart + 2, POLL);
  await expect(page.getByTestId('f4-group-pick').locator('option')).toHaveCount(2, POLL);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().spectacle?.getSubsystem('drones')?.droneCount ?? 0), POLL).toBe(112);

  // Undo removes the whole import (group + asset) in one step; Redo restores it.
  await page.getByRole('button', { name: 'Undo document edit', exact: true }).click();
  await expect(fixtureButtons(page)).toHaveCount(fixturesStart + 1, POLL);
  await expect(page.getByTestId('f4-group-pick').locator('option')).toHaveCount(1, POLL);
  await page.getByRole('button', { name: 'Redo document edit', exact: true }).click();
  await expect(fixtureButtons(page)).toHaveCount(fixturesStart + 2, POLL);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().spectacle?.getSubsystem('drones')?.droneCount ?? 0), POLL).toBe(112);

  // Drone CSV import (StageForge axes) → commit.
  const csv = ['time_ms,id,x,y,z,r,g,b', '0,a,0,10,-40,255,0,0', '4000,a,0,30,-40,0,0,255', '0,b,4,10,-40,0,255,0', '4000,b,4,30,-40,255,255,255'].join('\n');
  await page.getByTestId('f4-import-file').setInputFiles({ name: 'swarm.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.getByTestId('f4-report-dialect')).toHaveText('csv', POLL);
  await expect(page.getByTestId('f4-report-counts')).toContainText('2 drones');
  await page.getByTestId('f4-import-commit').click();
  await expect(fixtureButtons(page)).toHaveCount(fixturesStart + 3, POLL);

  // Rejected file: actionable error, nothing to commit.
  await page.getByTestId('f4-import-file').setInputFiles({ name: 'bad.skyb', mimeType: 'application/octet-stream', buffer: Buffer.from('nope!') });
  await expect(page.getByTestId('f4-import-error')).toBeVisible(POLL);
  await expect(page.getByTestId('f4-import-commit')).toBeDisabled();
  await expect(fixtureButtons(page)).toHaveCount(fixturesStart + 3);

  expect(errors).toEqual([]);
});
