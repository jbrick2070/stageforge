import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

/** Build a valid minimal PCM WAV file (non-zero gentle sine wave so FFT analyser gets signal). */
function makeWavBuffer(durationSec = 8, freqHz = 220) {
  const rate = 8000;
  const samples = rate * durationSec;
  const dataBytes = samples * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * freqHz * i) / rate) * 12000);
    buffer.writeInt16LE(sample, 44 + i * 2);
  }
  return buffer;
}

test('Studio recorded take + custom audio hands off via Shows picker Play in VR, plays in Cinema & stereo WebXR, and supports look switching + Spatial PA', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw');

  // 1. Upload an authored WAV track in Studio and start playback
  const wav = { name: 'tour-intro.wav', mimeType: 'audio/wav', buffer: makeWavBuffer(12, 180) };
  await page.getByLabel('Load audio file').setInputFiles(wav);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });

  // 2. Open Cues drawer -> record a 1.5s lighting take while toggling a cue, then stop
  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await page.getByRole('button', { name: 'Record take', exact: true }).click();
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: /Cue 2/i }).first().click();
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Replay take', exact: true })).toBeEnabled({ timeout: 10_000 });

  // 3. Open Shows Picker -> click "Play in VR →" under "This show · Recorded take"
  await page.getByTestId('shows-picker-toggle').click();
  const playInVrBtn = page.getByRole('button', { name: /Play in VR/i });
  await expect(playInVrBtn).toBeVisible({ timeout: 10_000 });
  await expect(playInVrBtn).toBeEnabled();
  await playInVrBtn.click();

  await expect(page).toHaveURL(/\/xr-show\.html\?walk=[a-zA-Z0-9_-]+$/, { timeout: 15_000 });
  await expect(page.getByText('STAGEFORGE 3D · RECORDED TAKE VR')).toBeVisible({ timeout: 15_000 });

  // 4. Enter Cinema with &probe to verify look deck [0: Recorded take], authored audio, Spatial PA, and render budget
  const walkUrl = page.url();
  await page.goto(`${walkUrl}&probe&no-sw`);
  const enterBtn = page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true });
  await expect(enterBtn).toBeEnabled({ timeout: 15_000 });
  await enterBtn.click();

  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe?.read()), { timeout: 15_000 }).toMatchObject({
    mode: 'cinema',
    phase: 'running',
    isCustom: true,
    hasTake: true,
    lookIndex: 0,
    lookLabel: 'Recorded take',
    lookMode: 'take',
    audioSource: 'authored-file',
    safetyLimiterLocked: true,
    physicalOutputInterlocked: true,
  });

  // Verify authored audio bytes loaded and take advances
  const initialSnap = await page.evaluate(() => window.stageforgeXrShowProbe.read());
  expect(initialSnap.trackBytes).toBeGreaterThan(1000);
  expect(initialSnap.take.audioMode).toBe('authored-file');
  expect(initialSnap.renderStats.calls).toBeLessThanOrEqual(165);
  expect(initialSnap.renderStats.triangles).toBeLessThanOrEqual(420_000);

  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().take?.timeMs ?? 0), { timeout: 10_000 })
    .toBeGreaterThan(150);

  // Spatial PA graph attaches cleanly onto authored-file audio
  const spatialOn = await page.evaluate(() => window.stageforgeXrShowProbe.setSpatialAudio(true));
  expect(spatialOn).toBe(true);
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().audioExtensionActive)).toBe(true);

  // Switching look away from 0 pauses take; returning resumes; Restart seeks back to 0
  const hud = page.getByRole('region', { name: 'Show controls' });
  await hud.getByRole('button', { name: 'NEXT LOOK', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read())).toMatchObject({
    lookIndex: 1,
    lookLabel: 'Auto Show',
    lookMode: 'auto',
  });
  expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().take.playing)).toBe(false);

  await hud.getByRole('button', { name: 'PREV LOOK', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read())).toMatchObject({
    lookIndex: 0,
    lookLabel: 'Recorded take',
    lookMode: 'take',
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().take.playing)).toBe(true);

  await hud.getByRole('button', { name: 'RESTART', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().take.playing)).toBe(true);

  // 5. Verify the same recorded take inside stereo WebXR stays strictly <= 165 calls / <= 420k triangles per eye
  await installFakeWebXr(page);
  await page.goto(`${walkUrl}&probe&no-sw`);
  await page.waitForFunction(() => window.stageforgeXrShowProbe?.read().ready);
  const admission = await page.evaluate(() => window.stageforgeXrShowProbe.read().xrAdmission);
  expect(admission, JSON.stringify(admission)).toMatchObject({ entryAllowed: true, admittedCount: 0 });
  const enterXrBtn = page.getByRole('button', { name: 'Enter XR Show', exact: true });
  await expect(enterXrBtn).toBeEnabled({ timeout: 15_000 });
  await enterXrBtn.click();
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe?.read()), { timeout: 15_000 }).toMatchObject({
    mode: 'xr',
    phase: 'running',
    hasTake: true,
    lookMode: 'take',
    audioSource: 'authored-file',
  });
  const xrDiag = await page.evaluate(() => window.stageforgeXrShowProbe.read().xr);
  expect(xrDiag.maxEyeCalls).toBeLessThanOrEqual(165);
  expect(xrDiag.maxEyeTriangles).toBeLessThanOrEqual(420_000);
  expect(errors).toEqual([]);
});

test('standalone .stageforge.zip upload on xr-show.html landing card plays authored take + audio without Studio, and invalid ZIP preserves active show @serial-perf', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
  await page.setViewportSize({ width: 1280, height: 800 });

  // 1. Export a real .stageforge.zip bundle from Studio with a recorded take + WAV track
  await page.goto('/?probe&no-sw');
  const wav = { name: 'standalone-anthem.wav', mimeType: 'audio/wav', buffer: makeWavBuffer(10, 260) };
  await page.getByLabel('Load audio file').setInputFiles(wav);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });

  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await page.getByRole('button', { name: 'Record take', exact: true }).click();
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Replay take', exact: true })).toBeEnabled({ timeout: 10_000 });

  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show files' });
  const downloadPromise = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save show bundle', exact: true }).click();
  const download = await downloadPromise;
  const bundlePath = await download.path();
  expect(bundlePath).toBeTruthy();

  // 2. Wipe all origin IndexedDB stores to prove standalone upload works with ZERO prior Studio handoff
  await page.goto('/xr-show.html?probe&no-sw&show=signal-tower');
  await page.evaluate(async () => {
    for (const name of ['stageforge-asset-cache', 'stageforge-media-cache', 'stageforge-take-recovery']) {
      await new Promise((resolve) => {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      });
    }
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true })).toBeEnabled({ timeout: 15_000 });

  // 3. Invalid ZIP fails cleanly with readable error and preserves active Signal Tower show
  const bundleInput = page.getByTestId('xr-open-bundle-input');
  await bundleInput.setInputFiles({
    name: 'corrupt.stageforge.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('not a valid zip file'),
  });
  await expect(page.locator('.xr-notice')).toContainText(/Cannot read|bundle|valid/i, { timeout: 10_000 });
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe?.read())).toMatchObject({
    title: 'Signal Tower',
    phase: 'ready',
    isCustom: false,
  });

  // 4. Upload the real .stageforge.zip bundle -> switches atomically to ?walk=<id>, plays authored take + audio!
  await bundleInput.setInputFiles(bundlePath);
  await expect(page).toHaveURL(/\/xr-show\.html\?walk=[a-zA-Z0-9_-]+/, { timeout: 15_000 });
  await expect(page.getByText('STAGEFORGE 3D · RECORDED TAKE VR')).toBeVisible({ timeout: 15_000 });
  const enterBtn = page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true });
  await expect(enterBtn).toBeEnabled({ timeout: 15_000 });
  await enterBtn.click();

  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe?.read()), { timeout: 15_000 }).toMatchObject({
    mode: 'cinema',
    phase: 'running',
    isCustom: true,
    hasTake: true,
    lookLabel: 'Recorded take',
    audioSource: 'authored-file',
  });
  expect(errors).toEqual([]);
});

test('missing authored audio plays the recorded lighting take silently with disclosure notice and never falls back to Signal Tower', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
  await page.setViewportSize({ width: 1280, height: 800 });

  // 1. Create a recorded take referencing a custom audio file via Studio handoff
  await page.goto('/?probe&no-sw');
  const wav = { name: 'unlinked-show.wav', mimeType: 'audio/wav', buffer: makeWavBuffer(8, 220) };
  await page.getByLabel('Load audio file').setInputFiles(wav);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 10_000 });

  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await page.getByRole('button', { name: 'Record take', exact: true }).click();
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();

  await page.getByTestId('shows-picker-toggle').click();
  await page.getByRole('button', { name: /Play in VR/i }).click();
  await expect(page).toHaveURL(/\/xr-show\.html\?walk=[a-zA-Z0-9_-]+$/, { timeout: 15_000 });
  const walkUrl = page.url();

  // 2. Delete stageforge-media-cache to simulate missing/evicted/quota-rejected audio
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      const req = indexedDB.deleteDatabase('stageforge-media-cache');
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  });

  // 3. Reload the walk URL -> must disclose silent playback and NEVER substitute Signal Tower music
  await page.goto(`${walkUrl}&probe&no-sw`);
  await expect(page.locator('.xr-notice')).toContainText('Recorded audio unavailable; playing the lighting take silently.', { timeout: 15_000 });

  const enterBtn = page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true });
  await expect(enterBtn).toBeEnabled({ timeout: 15_000 });
  await enterBtn.click();

  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe?.read()), { timeout: 15_000 }).toMatchObject({
    mode: 'cinema',
    phase: 'running',
    hasTake: true,
    lookLabel: 'Recorded take',
    audioSource: 'silent',
    trackBytes: 0,
    audioRetryNeeded: false,
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().take?.timeMs ?? 0), { timeout: 10_000 })
    .toBeGreaterThan(150);
  expect(errors).toEqual([]);
});
