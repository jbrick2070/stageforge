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
  await expect(page.getByTestId('easy-clip-len-15')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('easy-clip-start-drop')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('sprint128-clip-panel-1280.png') });

  await page.getByTestId('easy-clip-len-10').click();
  await expect(page.getByTestId('easy-clip-export')).toBeEnabled({ timeout: 25_000 });
  await page.getByTestId('easy-clip-export').click();
  await expect(page.getByTestId('offline-export-result')).toContainText(/1080×1920 · (240|300) frames/, { timeout: 120_000 });

  // Clicking More settings must show the full panel without overwriting its duration field
  await page.getByTestId('easy-clip-more').click();
  await expect(page.getByTestId('offline-duration-input')).toBeVisible();
  await expect(page.getByTestId('offline-duration-input')).not.toHaveValue('10');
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
