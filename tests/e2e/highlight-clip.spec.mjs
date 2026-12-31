import { expect, test } from '@playwright/test';

function makeBeatGridWav(durationSec, amplitudeForBar = () => 30000) {
  const sampleRate = 22050;
  const samples = durationSec * sampleRate;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    const sec = i / sampleRate;
    const phase = sec % 0.5;
    if (phase < 0.08) {
      const bar = Math.floor(sec / 2);
      const amp = amplitudeForBar(bar);
      const kick = Math.sin(2 * Math.PI * 90 * phase) * (1 - phase / 0.08);
      wav.writeInt16LE(Math.round(amp * kick), 44 + i * 2);
    }
  }
  return wav;
}

for (const failure of ['preflight request failed', 'browser lacks WebCodecs']) {
  test(`Easy Clip warning distinguishes ${failure}`, async ({ page }) => {
    let blockedRequests = 0;
    if (failure === 'preflight request failed') {
      await page.route(/\/(?:assets\/offlineExport-[^/?]+[.]js|src\/capture\/offlineExport[.]ts)(?:[?]|$)/, async (route) => {
        blockedRequests++;
        await route.abort('failed');
      });
    } else {
      await page.addInitScript(() => {
        Object.defineProperty(window, 'VideoEncoder', { configurable: true, value: undefined });
      });
    }

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?probe&no-sw&ui=focused');
    await page.getByTestId('mode-rail-build').click();
    await page.getByTestId('easy-kit-club').click();
    await page.getByTestId('easy-make-clip').click();
    const clip = page.getByTestId('easy-clip-panel');
    await expect(clip).toBeVisible();
    const unsupported = clip.getByText("This browser can't make a clip. Try Chrome or Edge.", { exact: true });
    const error = page.getByTestId('offline-export-error');
    if (failure === 'preflight request failed') {
      await expect(error).toContainText(/failed.*(?:fetch|load|module)|importing a module script failed/i);
      expect(blockedRequests).toBeGreaterThan(0);
      await expect(unsupported).toHaveCount(0);
    } else {
      await expect(unsupported).toBeVisible();
      await expect(error).toHaveCount(0);
    }
    await expect(page.getByTestId('easy-clip-export')).toBeDisabled();
    await expect(page.getByTestId('offline-export-result')).toHaveCount(0);
  });
}

test('Easy Build Make a phone clip opens highlight clip box and exports 10s 9:16 clip from drop', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.evaluate(() => {
    window.showSaveFilePicker = async (opts) => ({
      name: opts?.suggestedName || 'clip.mp4',
      createWritable: async () => ({
        write: async () => {},
        seek: async () => {},
        close: async () => {},
        abort: async () => {},
      }),
    });
  });

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();

  const wav = makeBeatGridWav(128, (bar) => (bar >= 16 && bar <= 31 ? 30000 : 6000));
  await page.getByTestId('easy-use-song-input').setInputFiles({
    name: 'drop-song.wav',
    mimeType: 'audio/wav',
    buffer: wav,
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()), { timeout: 30_000 }).not.toBeNull();

  await page.getByTestId('easy-make-clip').click();
  await expect(page.getByTestId('easy-clip-panel')).toBeVisible();
  await expect(page.getByRole('dialog')).not.toContainText(/WebCodecs/i);
  await expect(page.getByTestId('easy-clip-len-15')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('easy-clip-start-drop')).toBeVisible();
  const slider = page.getByTestId('easy-clip-start-slider');
  await expect(slider).toBeVisible();
  const dropVal = Number(await slider.inputValue());
  expect(dropVal).toBeGreaterThan(0);
  await expect(page.getByTestId('easy-clip-panel')).toContainText(/\d+:\d{2} to \d+:\d{2}/);
  await page.screenshot({ path: test.info().outputPath('sprint176-clip-panel-1280.png') });

  // Move slider near the end of the 128s song and switch to 30s -> slider clamps back to 98s (1:38 to 2:08)
  const max15 = Number(await slider.getAttribute('max'));
  await slider.fill(String(max15));
  await page.getByTestId('easy-clip-len-30').click();
  await expect(slider).toHaveAttribute('max', String(Math.round(Number(await slider.getAttribute('max')))));
  const clamped30 = Number(await slider.inputValue());
  expect(clamped30).toBeLessThan(max15);
  await expect(page.getByTestId('easy-clip-panel')).toContainText(/1:3\d to 2:0\d/);

  // Export 10s clip from the drop
  await page.getByTestId('easy-clip-start-drop').click();
  await page.getByTestId('easy-clip-len-10').click();
  await expect(page.getByTestId('easy-clip-export')).toBeEnabled({ timeout: 25_000 });
  await page.getByTestId('easy-clip-export').click();
  await expect(page.getByTestId('offline-export-result')).toContainText(/1080×1920 · (240|300) frames/, { timeout: 120_000 });
  await page.screenshot({ path: test.info().outputPath('sprint176-clip-after-1280.png') });

  // Clicking More settings must show the full panel without overwriting its duration field
  await page.getByTestId('easy-clip-more').click();
  await expect(page.getByTestId('offline-duration-input')).toBeVisible();
  await expect(page.getByTestId('offline-duration-input')).not.toHaveValue('10');
  const capability = page.getByTestId('offline-codec-capability');
  await expect(capability).toContainText(/MP4|WebM/i);
  if ((await capability.textContent()).includes('+ AAC')) {
    await expect(page.getByTestId('offline-aac-timing-notice')).toContainText('separate WAV');
  }
});

test('Sprint 176: Listen plays and auto-stops near song end and on short song; Share clip appears without file picker', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.evaluate(() => {
    delete window.showSaveFilePicker;
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: (data) => Boolean(data?.files?.length),
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async ({ files }) => {
        window.__sharedEasyClipTypes = files.map(file => file.type);
      },
    });
  });

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();

  // Song shorter than the default 15s clip (6s) -> no slider, Listen auto-stops before song ends
  const shortWav = makeBeatGridWav(6, () => 24000);
  await page.getByTestId('easy-use-song-input').setInputFiles({
    name: 'short-song.wav',
    mimeType: 'audio/wav',
    buffer: shortWav,
  });
  await page.waitForTimeout(500);
  await page.getByTestId('easy-make-clip').click();
  await expect(page.getByTestId('easy-clip-panel')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('easy-clip-start-slider')).toHaveCount(0);
  const listenBtn = page.getByTestId('easy-clip-listen');
  await expect(listenBtn).toBeVisible();
  await listenBtn.click();
  await expect(listenBtn).toHaveText('Stop');
  await expect(listenBtn).toHaveText('Listen', { timeout: 10_000 });
  await page.getByTestId('capture-close').click();

  // Longer song (20s): move slider to end (10s for 10s clip), Listen plays from 10s and auto-stops by end
  await page.getByTestId('mode-rail-build').click();
  const wav20 = makeBeatGridWav(20, (bar) => (bar >= 4 ? 30000 : 8000));
  await page.getByTestId('easy-use-song-input').setInputFiles({
    name: 'twenty-song.wav',
    mimeType: 'audio/wav',
    buffer: wav20,
  });
  await page.waitForTimeout(500);
  await page.getByTestId('easy-make-clip').click();
  await page.getByTestId('easy-clip-len-10').click();
  const slider = page.getByTestId('easy-clip-start-slider');
  await expect(slider).toBeVisible();
  const maxVal = await slider.getAttribute('max');
  await slider.fill(maxVal);
  await expect(listenBtn).toBeVisible();
  await listenBtn.click();
  await expect(listenBtn).toHaveText('Stop');
  await expect(listenBtn).toHaveText('Listen', { timeout: 14_000 });

  // Export without showSaveFilePicker -> returns blob -> Share clip button appears
  const exportButton = page.getByTestId('easy-clip-export');
  await expect(exportButton).toBeEnabled({ timeout: 25_000 });
  const aacAdvertised = await page.getByTestId('offline-aac-timing-notice').isVisible();
  if (aacAdvertised) {
    await expect(page.getByTestId('offline-aac-timing-notice')).toContainText('separate WAV');
  }
  await page.evaluate(() => {
    const video = VideoEncoder.isConfigSupported;
    const proto = OfflineAudioContext.prototype;
    const decode = Object.getOwnPropertyDescriptor(proto, 'decodeAudioData');
    const originalDecode = proto.decodeAudioData;
    const counts = { probes: 0, disabledChanges: 0, calibrationDecodes: 0 };
    VideoEncoder.isConfigSupported = function (...args) {
      counts.probes++;
      return Reflect.apply(video, this, args);
    };
    Object.defineProperty(proto, 'decodeAudioData', {
      configurable: true,
      value: function (bytes, ...args) {
        const type = bytes.byteLength >= 8 ? new DataView(bytes).getUint32(4) : 0;
        if (type === 0x66747970) { // Calibration's synthetic audio-only MP4, never the source WAV.
          counts.calibrationDecodes++;
          return Promise.reject(new DOMException('Test AAC timing fallback', 'EncodingError'));
        }
        return Reflect.apply(originalDecode, this, [bytes, ...args]);
      },
    });
    const observer = new MutationObserver((records) => { counts.disabledChanges += records.length; });
    observer.observe(document.querySelector('[data-testid="easy-clip-export"]'), {
      attributes: true, attributeFilter: ['disabled'],
    });
    window.__easyClipProbe = {
      counts,
      finishSlider: () => { observer.disconnect(); VideoEncoder.isConfigSupported = video; },
      restoreDecode: () => {
        if (decode) Object.defineProperty(proto, 'decodeAudioData', decode);
        else delete proto.decodeAudioData;
      },
    };
  });
  await slider.press('Home');
  await expect(slider).toHaveValue('0');
  await slider.press('ArrowRight');
  await expect(slider).not.toHaveValue('0');
  await slider.fill(maxVal);
  const activity = await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const probe = window.__easyClipProbe;
    probe.finishSlider();
    return probe.counts;
  });
  expect(activity).toEqual({ probes: 0, disabledChanges: 0, calibrationDecodes: 0 });
  await expect(exportButton).toBeEnabled();
  await exportButton.click();
  await expect(page.getByTestId('offline-export-result')).toContainText(/1080×1920/, { timeout: 120_000 });
  const calibrationDecodes = await page.evaluate(() => {
    const probe = window.__easyClipProbe;
    probe.restoreDecode();
    return probe.counts.calibrationDecodes;
  });
  const sharing = page.getByTestId('easy-clip-share');
  await expect(sharing).toBeVisible();
  const sidecarSaved = (await page.getByTestId('offline-export-result').textContent()).includes('audio in separate WAV');
  if (aacAdvertised) {
    expect(calibrationDecodes).toBe(1);
    expect(sidecarSaved).toBe(true);
    await expect(page.getByTestId('offline-export-notices')).toContainText('MP4 audio timing could not be verified');
  }
  if (sidecarSaved) {
    for (const [name, extension] of [['Save video', /\.(mp4|webm)$/], ['Save WAV audio', /\.wav$/]]) {
      const save = page.getByRole('button', { name, exact: true });
      const [download] = await Promise.all([page.waitForEvent('download', event => extension.test(event.suggestedFilename())), save.click()]);
      expect(download.suggestedFilename()).toMatch(extension);
    }
  }
  await sharing.click();
  const types = await page.evaluate(() => window.__sharedEasyClipTypes);
  expect(types[0]).toMatch(/^video\/(mp4|webm)$/);
  expect(types.slice(1)).toEqual(sidecarSaved ? ['audio/wav'] : []);
});

test('Sprint 176: outputsLive warns before exporting and hides Listen', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    let status = {
      enabled: false, state: 'idle', protocol: 'sacn', iface: '127.0.0.1', rateHz: 40,
      measuredHz: 40, packetsSent: 0, degraded: false, lastError: null, universes: [1, 2], nodes: [],
    };
    window.stageforgeDesktop = {
      onRigCommand: () => () => {},
      onDmxStatus: () => () => {},
      dmxControl: async ({ type, authority }) => {
        if (type === 'listInterfaces') {
          return [{ name: 'Loopback', address: '127.0.0.1', netmask: '255.0.0.0', broadcast: null, internal: true }];
        }
        if (type === 'enable') status = { ...status, authority, enabled: true, state: 'running' };
        if (type === 'disable') status = { ...status, enabled: false, state: 'idle' };
        return status;
      },
      outputClaim: async () => ({ ok: true, reason: null }),
      sendDmxFrame: () => true,
      sendDmxHeartbeat: () => true,
    };
  });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();

  const wav = makeBeatGridWav(24, () => 24000);
  await page.getByTestId('easy-use-song-input').setInputFiles({
    name: 'live-guard-song.wav',
    mimeType: 'audio/wav',
    buffer: wav,
  });
  await page.waitForTimeout(400);

  // Arm mock live DMX output
  await page.getByTestId('easy-build-close').click();
  const pro = page.getByTestId('mode-rail-pro');
  if (await pro.isVisible().catch(() => false)) await pro.click();
  await page.getByRole('button', { name: 'DMX monitor', exact: true }).click();
  if ((await page.getByTestId('dmx-advanced-details').getAttribute('open')) === null) {
    await page.getByTestId('dmx-advanced-summary').click();
  }
  await page.getByTestId('dmx-open-preflight').click();
  const preflight = page.getByTestId('preflight-panel');
  await preflight.getByTestId('preflight-run-check').click();
  for (const checkbox of await preflight.locator('input[data-testid^="preflight-ack-"], input[data-testid^="preflight-laser-inhibit-"]').all()) {
    await checkbox.check();
  }
  await expect(preflight.getByTestId('preflight-eligibility')).toContainText('Eligible to arm');
  await preflight.getByRole('button', { name: 'Done', exact: true }).click();
  const arm = page.getByTestId('dmx-output-arm');
  await expect(arm).toBeEnabled();
  await arm.click();
  await page.getByTestId('dmx-output-go-live').click();
  await expect(page.getByTestId('live-dmx-badge')).toBeVisible();
  await page.getByRole('button', { name: 'Close DMX monitor', exact: true }).click();

  await page.getByRole('button', { name: 'Easy', exact: true }).click();
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-make-clip').click();
  await expect(page.getByTestId('easy-clip-panel')).toBeVisible();
  await expect(page.getByTestId('easy-clip-panel')).toContainText(
    'Exporting turns off live output to your lights and timecode. It stays off until you turn it back on.',
  );
  await expect(page.getByTestId('easy-clip-listen')).toHaveCount(0);

  // Moving the slider and closing while outputsLive is true must never jump the song position
  const songBefore = await page.evaluate(() => window.stageforgeProbe.audioPlaybackTime());
  const slider = page.getByTestId('easy-clip-start-slider');
  if (await slider.isVisible().catch(() => false)) {
    const maxAttr = Number(await slider.getAttribute('max'));
    await slider.fill(String(maxAttr));
    await page.waitForTimeout(400);
  }
  await page.getByTestId('capture-close').click();
  const songAfter = await page.evaluate(() => window.stageforgeProbe.audioPlaybackTime());
  // Song may advance naturally while playing, so ensure it did not jump near max (e.g. > 2s ahead) or backward
  expect(songAfter).toBeGreaterThanOrEqual(songBefore - 0.1);
  expect(songAfter - songBefore).toBeLessThan(2.5);
});

test('Sprint 177: upright preview renders non-flat image, restores canvas size and song on close', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();

  const wav = makeBeatGridWav(64, (bar) => (bar >= 16 ? 30000 : 4000));
  await page.getByTestId('easy-use-song-input').setInputFiles({
    name: 'preview-song.wav',
    mimeType: 'audio/wav',
    buffer: wav,
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()), { timeout: 30_000 }).not.toBeNull();

  await page.evaluate(() => window.stageforgeProbe.seekTrack(3));
  const songBefore = await page.evaluate(() => window.stageforgeProbe.audioPlaybackTime());
  expect(songBefore).toBeGreaterThan(2.5);

  await page.getByTestId('easy-make-clip').click();
  const preview = page.getByTestId('easy-clip-preview');
  await expect(preview).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('easy-clip-panel')).toContainText('This is how your clip begins');

  const stats = () => preview.evaluate((c) => {
    const ctx = c.getContext('2d');
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let min = 255;
    let max = 0;
    let sum = 0;
    for (let i = 0; i < data.length; i += 16) {
      const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      if (lum < min) min = lum;
      if (lum > max) max = lum;
      sum += lum;
    }
    return { min, max, spread: max - min, avg: sum / (data.length / 16) };
  });

  await expect.poll(async () => (await stats()).spread, { timeout: 10_000 }).toBeGreaterThan(10);
  await page.screenshot({ path: test.info().outputPath('sprint177-preview-club-1280.png') });

  // Move to quiet start (0) and verify preview actually sought and redrew
  const beforeDataUrl = await preview.evaluate((c) => c.toDataURL());
  await page.getByTestId('easy-clip-start-0').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.audioPlaybackTime()), { timeout: 5_000 }).toBeLessThan(1.0);
  await page.waitForTimeout(700);
  await expect.poll(async () => (await stats()).spread, { timeout: 10_000 }).toBeGreaterThan(10);
  const afterDataUrl = await preview.evaluate((c) => c.toDataURL());
  expect(beforeDataUrl.length).toBeGreaterThan(500);
  expect(afterDataUrl.length).toBeGreaterThan(500);

  // Live canvas size restored to its viewport dimensions (not stuck at 270x480)
  const liveCanvasDims = await page.locator('canvas').first().evaluate((c) => ({
    w: c.width,
    h: c.height,
    cw: Math.round(c.getBoundingClientRect().width),
    ch: Math.round(c.getBoundingClientRect().height),
  }));
  expect(liveCanvasDims.w).toBeGreaterThanOrEqual(liveCanvasDims.cw - 2);
  expect(liveCanvasDims.h).toBeGreaterThanOrEqual(liveCanvasDims.ch - 2);
  expect(liveCanvasDims.w).not.toBe(270);
  expect(liveCanvasDims.h).not.toBe(480);

  // Closing without export restores the song position (within tolerance)
  await page.getByTestId('capture-close').click();
  const songAfter = await page.evaluate(() => window.stageforgeProbe.audioPlaybackTime());
  expect(Math.abs(songAfter - songBefore)).toBeLessThan(0.8);

  // Also capture Arena & Festival previews for visual inspection
  for (const room of ['arena', 'festival']) {
    await page.getByTestId('mode-rail-build').click();
    await page.getByTestId(`easy-room-${room}`).click();
    await page.getByTestId('easy-make-clip').click();
    await expect(preview).toBeVisible({ timeout: 10_000 });
    await expect.poll(async () => (await stats()).spread, { timeout: 10_000 }).toBeGreaterThan(10);
    await page.screenshot({ path: test.info().outputPath(`sprint177-preview-${room}-1280.png`) });
    await page.getByTestId('capture-close').click();
  }
});

test.describe('Sprint 176 phone clip window', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('390x844 phone hides More settings, keeps buttons >=44px, and has no overflow', async ({ page }) => {
    await page.goto('/?probe&no-sw&ui=focused');
    await page.getByTestId('cinema-build').tap();
    await page.getByTestId('easy-kit-club').tap();
    await page.getByTestId('easy-make-clip').tap();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('easy-clip-panel')).toBeVisible();
    await expect(dialog).not.toContainText(/WebCodecs/i);
    await expect(page.getByTestId('easy-clip-more')).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath('sprint176-clip-panel-390.png') });

    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(390);
    const modalScroll = await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    expect(modalScroll).toBe(true);

    const buttonHeights = await dialog.locator('button:visible').evaluateAll((btns) =>
      btns.map((b) => ({ text: b.textContent?.trim() || '', h: Math.round(b.getBoundingClientRect().height) })),
    );
    expect(buttonHeights.length).toBeGreaterThan(0);
    for (const btn of buttonHeights) {
      expect(btn.h, `Button "${btn.text}" height`).toBeGreaterThanOrEqual(44);
    }
  });
});

test('Sprint 167: own-song offline export switches camera presets and restores original camera; silent clip restores only', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();

  const wav = makeBeatGridWav(128, (bar) => (bar >= 16 && bar <= 31 ? 30000 : 6000));
  await page.getByTestId('easy-use-song-input').setInputFiles({
    name: 'export-cam-song.wav',
    mimeType: 'audio/wav',
    buffer: wav,
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()), { timeout: 30_000 }).not.toBeNull();
  await page.getByRole('button', { name: 'Play it', exact: true }).click();
  await page.evaluate(async () => {
    window.stageforgeProbe.seekTrack(2);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });

  const beforePose = await page.evaluate(() => window.stageforgeProbe.cameraPose());

  // Spy run across the intro->drop boundary (27 s .. 37 s)
  const callsWithSong = await page.evaluate(async () => {
    const probe = window.stageforgeProbe;
    const calls = [];
    const engine = probe.getOfflineSessionHost();
    await probe.runOfflineExportForTest({
      resolution: '720p',
      fpsPreset: '24',
      startMs: 27_000,
      durationMs: 10_000,
      includeAudio: true,
      destination: 'memory-blob',
      skipAutoDownload: true,
    }, {
      getOwnShow: () => ({
        rig: probe.rig(),
        reducedMotion: false,
        camera: 'foh',
        setCameraPreset: (p) => {
          calls.push(p);
          engine.setCameraPreset?.(p);
        },
      }),
    });
    return calls;
  });
  expect(new Set(callsWithSong).size).toBeGreaterThanOrEqual(2);
  expect(callsWithSong.at(-1)).toBe('foh');

  const afterPose = await page.evaluate(() => window.stageforgeProbe.cameraPose());
  for (let i = 0; i < 3; i++) {
    expect(Math.abs(afterPose.position[i] - beforePose.position[i])).toBeLessThan(0.5);
  }

  // Silent clip calls setCameraPreset only once for the restore
  const callsSilent = await page.evaluate(async () => {
    const probe = window.stageforgeProbe;
    const calls = [];
    await probe.runOfflineExportForTest({
      resolution: '720p',
      fpsPreset: '24',
      startMs: 0,
      durationMs: 500,
      includeAudio: false,
      destination: 'memory-blob',
      skipAutoDownload: true,
    }, {
      getAudioSourceSpec: () => ({ kind: 'none' }),
      getOwnShow: () => ({
        rig: probe.rig(),
        reducedMotion: false,
        camera: 'foh',
        setCameraPreset: (p) => { calls.push(p); },
      }),
    });
    return calls;
  });
  expect(callsSilent).toEqual(['foh']);
});
