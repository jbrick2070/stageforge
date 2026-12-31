import fs from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const POLL = { timeout: 25_000 };

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

async function waitStudioReady(page) {
  await expect.poll(
    () => page.evaluate(() => Boolean(window.stageforgeProbe?.getCameraShotPose)),
    POLL,
  ).toBe(true);
}

test('D4 Saved Camera Shots: save, perspective & ortho viewMode/zoom jump, rename, delete, reload persistence, focus return, and 12-shot cap', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);

  // Capture button is visible and clickable in the top bar without clipping.
  const captureBtn = page.getByTestId('topbar-capture-toggle');
  await expect(captureBtn).toBeVisible(POLL);
  const btnBox = await captureBtn.boundingBox();
  expect(btnBox).not.toBeNull();
  expect(btnBox.x + btnBox.width).toBeLessThanOrEqual(1281);

  // Position perspective camera deterministically and save first shot.
  await page.evaluate(() => {
    window.stageforgeProbe.setCameraPose([6.5, 4.2, 19.5], [0, 2.0, 0]);
  });
  await captureBtn.click();
  await expect(page.getByTestId('capture-export-modal')).toBeVisible(POLL);

  // M6: Opening modal moves focus inside the dialog; Escape closes and returns focus to trigger.
  await expect.poll(
    () => page.evaluate(() => Boolean(document.querySelector('[data-testid="capture-export-modal"]')?.contains(document.activeElement))),
    POLL,
  ).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('capture-export-modal')).toHaveCount(0);
  await expect(captureBtn).toBeFocused();

  // Re-open and save perspective shot "FOH Wide".
  await captureBtn.click();
  await expect(page.getByTestId('capture-export-modal')).toBeVisible(POLL);
  await page.getByTestId('capture-shot-name-input').fill('FOH Wide');
  await page.getByTestId('capture-save-shot').click();
  await expect(page.getByTestId('capture-shot-count')).toHaveText('1 / 12');

  // Switch to ortho-front with custom zoom 1.75 and save "Front Elevation" (M3).
  await page.evaluate(() => {
    window.stageforgeProbe.setCaptureViewMode('ortho-front');
    window.stageforgeProbe.setOrthoZoomForTest(1.75);
  });
  await page.getByTestId('capture-shot-name-input').fill('Front Elevation');
  await page.getByTestId('capture-save-shot').click();
  await expect(page.getByTestId('capture-shot-count')).toHaveText('2 / 12');

  // Jump back to perspective "FOH Wide" and confirm perspective viewMode + coordinates restored.
  await page.getByTestId('capture-shot-item').nth(0).getByTestId('capture-shot-jump').click();
  await expect.poll(async () => {
    const pose = await page.evaluate(() => window.stageforgeProbe.getCameraShotPose());
    return {
      viewMode: pose.viewMode,
      dist: Math.hypot(pose.position[0] - 6.5, pose.position[1] - 4.2, pose.position[2] - 19.5),
    };
  }, POLL).toMatchObject({ viewMode: 'perspective' });
  const perspPose = await page.evaluate(() => window.stageforgeProbe.getCameraShotPose());
  expect(Math.hypot(perspPose.position[0] - 6.5, perspPose.position[1] - 4.2, perspPose.position[2] - 19.5)).toBeLessThan(0.15);

  // Jump to ortho "Front Elevation" and confirm exact ortho-front viewMode & zoom 1.75 restored (M3).
  await page.getByTestId('capture-shot-item').nth(1).getByTestId('capture-shot-jump').click();
  await expect.poll(async () => {
    const pose = await page.evaluate(() => window.stageforgeProbe.getCameraShotPose());
    return { viewMode: pose.viewMode, zoom: Number(pose.zoom.toFixed(2)) };
  }, POLL).toEqual({ viewMode: 'ortho-front', zoom: 1.75 });

  // Switch back to perspective, rename second shot, and delete first shot.
  await page.evaluate(() => { window.stageforgeProbe.setCaptureViewMode('perspective'); });
  const frontShot = page.getByTestId('capture-shot-item').nth(1);
  const renameInput = page.getByTestId('capture-shot-rename-input');
  await frontShot.getByTestId('capture-shot-rename').click();
  await renameInput.fill('Discarded rename');
  await expect(renameInput).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(renameInput).toHaveCount(0);
  await expect(page.getByTestId('capture-export-modal')).toBeVisible();
  await expect(frontShot).toContainText('Front Elevation');

  await frontShot.getByTestId('capture-shot-rename').click();
  await renameInput.fill('Front Ortho');
  await page.getByTestId('capture-shot-rename-confirm').click();
  await expect(page.getByTestId('capture-shot-item').nth(1)).toContainText('Front Ortho');

  await page.getByTestId('capture-shot-item').nth(0).getByTestId('capture-shot-delete').click();
  await expect(page.getByTestId('capture-shot-count')).toHaveText('1 / 12');

  // Reload page and confirm Saved Shots persist under the same active document ID (M4).
  await page.reload();
  await waitStudioReady(page);
  await page.getByTestId('topbar-capture-toggle').click();
  await expect(page.getByTestId('capture-export-modal')).toBeVisible(POLL);
  await expect(page.getByTestId('capture-shot-count')).toHaveText('1 / 12');
  await expect(page.getByTestId('capture-shot-item').nth(0)).toContainText('Front Ortho');

  // Fill up to 12 shots and confirm cap disables saving more.
  for (let i = 2; i <= 12; i++) {
    await page.getByTestId('capture-shot-name-input').fill(`Shot ${i}`);
    await page.getByTestId('capture-save-shot').click();
  }
  await expect(page.getByTestId('capture-shot-count')).toHaveText('12 / 12');
  await expect(page.getByTestId('capture-save-shot')).toBeDisabled();

  expect(errors).toEqual([]);
});

test('D4 Single-Frame PNG Still Export: exports valid 1920x1080 PNG, restores viewport/camera, and preserves blackout black @safety', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);

  await page.evaluate(() => {
    window.stageforgeProbe.setCameraPose([0, 4.5, 22], [0, 2, 0]);
  });
  const before = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    return {
      canvasW: canvas?.width ?? 0,
      canvasH: canvas?.height ?? 0,
      pose: window.stageforgeProbe.getCameraShotPose(),
    };
  });

  await page.getByTestId('topbar-capture-toggle').click();
  await expect(page.getByTestId('capture-export-modal')).toBeVisible(POLL);
  await page.getByTestId('capture-still-preset-1080p').click();

  const downloadPromise = page.waitForEvent('download', POLL);
  await page.getByTestId('capture-export-still').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/-1920x1080\.png$/);

  const filePath = await download.path();
  expect(filePath).toBeTruthy();
  const buf = await fs.readFile(filePath);
  expect(buf.length).toBeGreaterThan(2048);
  // PNG signature + IHDR width & height bytes (big-endian at offsets 16..24).
  expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  expect(buf.readUInt32BE(16)).toBe(1920);
  expect(buf.readUInt32BE(20)).toBe(1080);

  await expect(page.getByTestId('capture-still-result')).toContainText('1920×1080 PNG');

  // Verify live renderer dimensions, camera pose, and interlock restored cleanly.
  const after = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    return {
      canvasW: canvas?.width ?? 0,
      canvasH: canvas?.height ?? 0,
      pose: window.stageforgeProbe.getCameraShotPose(),
      interlock: window.stageforgeProbe.captureInterlockActive(),
    };
  });
  expect(after.canvasW).toBe(before.canvasW);
  expect(after.canvasH).toBe(before.canvasH);
  expect(after.pose.fov).toBeCloseTo(before.pose.fov, 3);
  expect(after.interlock).toBe(false);

  // Blackout parity: activate operator blackout and confirm exported PNG is exact pure black (0, 0, 0).
  await page.getByTestId('capture-close').click();
  // Focus returned to Capture toggle (M6), so click canvas before Space triggers Editor blackout (DL18).
  await page.locator('canvas').first().click({ position: { x: 400, y: 200 } });
  await page.keyboard.press('Space');
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.showStateSummary().operatorBlackout),
    POLL,
  ).toBe(true);
  await page.waitForTimeout(120);
  await page.getByTestId('topbar-capture-toggle').click();
  await expect(page.getByTestId('capture-export-modal')).toBeVisible(POLL);
  await page.getByTestId('capture-still-preset-current').click();

  const blackoutDownloadPromise = page.waitForEvent('download', POLL);
  await page.getByTestId('capture-export-still').click();
  const blackoutDownload = await blackoutDownloadPromise;
  const blackoutPath = await blackoutDownload.path();
  const blackoutBuf = await fs.readFile(blackoutPath);
  const maxChannel = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
    });
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 36;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, 64, 36);
    const data = ctx.getImageData(0, 0, 64, 36).data;
    let peak = 0;
    for (let i = 0; i < data.length; i += 4) {
      peak = Math.max(peak, data[i], data[i + 1], data[i + 2]);
    }
    return peak;
  }, blackoutBuf.toString('base64'));
  expect(maxChannel).toBe(0);

  expect(errors).toEqual([]);
});

test('D4 Real-Time Recording: probes codec, disarms DMX & outbound timecode without auto-rearm, locks <= 3 Hz governor, saves decodable video, and cancels cleanly @safety', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);

  // Opt into full-rate preview strobe AND outbound MIDI MTC TX BEFORE recording to prove
  // recording disarms both, blocks re-enabling during recording, and NEVER auto-rearms afterward (H2 + DL13).
  await page.evaluate(() => {
    window.stageforgeProbe.setFullRateStrobePreview(true);
    window.stageforgeProbe.setMidiMtcTxEnabled(true);
  });
  expect(await page.evaluate(() => ({
    strobe: window.stageforgeProbe.getFullRateStrobePreview(),
    mtcTx: window.stageforgeProbe.showControlOutboundTx().midiMtcTxEnabled,
  }))).toEqual({ strobe: true, mtcTx: true });

  await page.getByTestId('topbar-capture-toggle').click();
  await expect(page.getByTestId('capture-export-modal')).toBeVisible(POLL);

  // Capability probe completes and finds a real recording codec in Chrome.
  await expect(page.getByTestId('capture-video-capability')).not.toContainText('Probing', POLL);
  const capLabel = await page.getByTestId('capture-video-capability').textContent();
  expect(capLabel).toMatch(/MP4|WebM|Browser default/i);

  // Synchronous rapid double-click on Start must not corrupt state or emit errors (M7).
  await page.getByTestId('capture-start-recording').evaluate((el) => {
    el.click();
    el.click();
  });
  await expect(page.getByTestId('capture-recording-status')).toBeVisible(POLL);

  // DL13 + H2 safety interlock assertions while recording is active:
  const duringRecording = await page.evaluate(async () => {
    const interlock = window.stageforgeProbe.captureInterlockActive();
    const strobeForcedOff = window.stageforgeProbe.getFullRateStrobePreview() === false;
    const mtcDisarmed = window.stageforgeProbe.showControlOutboundTx().midiMtcTxEnabled === false;
    // Attempting to re-enable full-rate strobe, MTC TX, or DMX while recording MUST be blocked.
    window.stageforgeProbe.setFullRateStrobePreview(true);
    window.stageforgeProbe.setMidiMtcTxEnabled(true);
    const strobeStillOff = window.stageforgeProbe.getFullRateStrobePreview() === false;
    const mtcStillOff = window.stageforgeProbe.showControlOutboundTx().midiMtcTxEnabled === false;
    const armResult = await window.stageforgeProbe.dmxArmAttempt();
    return {
      interlock,
      strobeForcedOff,
      mtcDisarmed,
      strobeStillOff,
      mtcStillOff,
      armResult,
      dmxArmed: window.stageforgeProbe.dmxArmed(),
      dmxLive: window.stageforgeProbe.dmxLive(),
    };
  });
  expect(duringRecording).toEqual({
    interlock: true,
    strobeForcedOff: true,
    mtcDisarmed: true,
    strobeStillOff: true,
    mtcStillOff: true,
    armResult: false,
    dmxArmed: false,
    dmxLive: false,
  });

  // Minimize to floating REC bar (M6: focus moves into REC bar), let frames encode, then Stop & Save.
  await page.getByTestId('capture-minimize-recording').click();
  await expect(page.getByTestId('capture-rec-pill')).toBeVisible(POLL);
  await expect(page.getByTestId('capture-pill-stop')).toBeFocused();
  await page.waitForTimeout(900);

  const videoDownloadPromise = page.waitForEvent('download', POLL);
  await page.getByTestId('capture-pill-stop').click();
  const videoDownload = await videoDownloadPromise;
  expect(videoDownload.suggestedFilename()).toMatch(/-realtime-\d+x\d+\.(mp4|webm|mkv)$/);

  const videoPath = await videoDownload.path();
  expect(videoPath).toBeTruthy();
  const videoBuf = await fs.readFile(videoPath);
  expect(videoBuf.length).toBeGreaterThan(1024);
  // Validate container magic bytes: EBML header for WebM/MKV (1A 45 DF A3) or ISO BMFF 'ftyp' box for MP4.
  const isEbml = videoBuf[0] === 0x1a && videoBuf[1] === 0x45 && videoBuf[2] === 0xdf && videoBuf[3] === 0xa3;
  const isIsoMp4 = videoBuf.subarray(4, 8).toString('ascii') === 'ftyp';
  expect(isEbml || isIsoMp4, `expected valid MP4/WebM container magic, got ${videoBuf.subarray(0, 12).toString('hex')}`).toBe(true);

  // Verify the recorded container decodes cleanly in a real HTML <video> element (non-zero videoWidth/videoHeight).
  const decodedDims = await page.evaluate(async ({ b64, mime }) => {
    const raw = atob(b64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    try {
      const video = document.createElement('video');
      video.muted = true;
      video.preload = 'metadata';
      video.src = url;
      await new Promise((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(new Error('video decode failed'));
        setTimeout(() => reject(new Error('video decode timed out')), 10_000);
      });
      return { width: video.videoWidth, height: video.videoHeight };
    } finally {
      URL.revokeObjectURL(url);
    }
  }, { b64: videoBuf.toString('base64'), mime: isIsoMp4 ? 'video/mp4' : 'video/webm' });
  expect(decodedDims.width).toBeGreaterThan(0);
  expect(decodedDims.height).toBeGreaterThan(0);
  expect(decodedDims.width).toBeLessThanOrEqual(1920);
  expect(decodedDims.height).toBeLessThanOrEqual(1080);

  // After recording finishes: interlock released, DMX, MTC TX & full-rate strobe NEVER auto-rearm (H2 + DL13).
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.captureInterlockActive()),
    POLL,
  ).toBe(false);
  const afterRecording = await page.evaluate(() => ({
    dmxArmed: window.stageforgeProbe.dmxArmed(),
    dmxLive: window.stageforgeProbe.dmxLive(),
    fullRateStrobe: window.stageforgeProbe.getFullRateStrobePreview(),
    mtcTx: window.stageforgeProbe.showControlOutboundTx().midiMtcTxEnabled,
  }));
  expect(afterRecording).toEqual({
    dmxArmed: false,
    dmxLive: false,
    fullRateStrobe: false,
    mtcTx: false,
  });

  // Cancel path: starts cleanly and cancels without triggering a download or leaking the interlock.
  let unexpectedDownload = false;
  page.on('download', () => { unexpectedDownload = true; });
  await page.getByTestId('topbar-capture-toggle').click();
  await expect(page.getByTestId('capture-export-modal')).toBeVisible(POLL);
  await page.getByTestId('capture-start-recording').click();
  await expect(page.getByTestId('capture-recording-status')).toBeVisible(POLL);
  await page.waitForTimeout(350);
  await page.getByTestId('capture-cancel-recording').click();
  await expect(page.getByTestId('capture-video-result')).toContainText('cancelled', POLL);
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.captureInterlockActive()),
    POLL,
  ).toBe(false);
  expect(unexpectedDownload).toBe(false);

  expect(errors).toEqual([]);
});
