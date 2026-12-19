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

test('Use my song in Easy Build shows reading then found status and attaches song map', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  const songBuffer = makeBeatGridWav(128, (bar) =>
    (bar >= 16 && bar <= 31) || (bar >= 48 && bar <= 63) ? 30000 : 6000,
  );

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();
  await page.getByTestId('easy-use-song-input').setInputFiles({
    name: 'my-song.wav',
    mimeType: 'audio/wav',
    buffer: songBuffer,
  });

  const status = page.getByTestId('easy-song-status');
  await expect(status).toBeVisible({ timeout: 10_000 });
  await expect(status).toContainText(/Reading your song…|Lights follow your song: \d+ parts found/);
  await expect(status).toContainText(/Lights follow your song: \d+ parts found/, { timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.songMap() !== null), { timeout: 30_000 }).toBe(true);
  await page.screenshot({ path: test.info().outputPath('sprint121-song-found-1280.png') });

  // Regression (Round 2 M1): switching to Play synth demo clears the song status
  await page.getByRole('button', { name: 'Audio settings', exact: true }).click();
  const settings = page.getByRole('region', { name: 'Audio settings', exact: true });
  await settings.getByRole('button', { name: 'Play synth demo', exact: true }).click();
  await expect(page.getByTestId('easy-song-status')).toHaveCount(0);
});

test('Use my song with a 5-second clip shows plain not-found message', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  const shortBuffer = makeBeatGridWav(5);
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();
  await page.getByTestId('easy-use-song-input').setInputFiles({
    name: 'short.wav',
    mimeType: 'audio/wav',
    buffer: shortBuffer,
  });

  const status = page.getByTestId('easy-song-status');
  await expect(status).toContainText(/^Your song is playing\./, { timeout: 30_000 });
});

test('Start panel Use my song closes Start panel and opens Easy Build with status', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const panel = page.getByTestId('start-panel');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await panel.getByTestId('start-use-song-input').setInputFiles({
    name: 'short.wav',
    mimeType: 'audio/wav',
    buffer: makeBeatGridWav(5),
  });

  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await expect(page.getByTestId('easy-song-status')).toBeVisible({ timeout: 10_000 });
});

test.describe('phone Use my song button', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('Use my song button is >= 40 px tall and does not overflow 390 px', async ({ page }) => {
    await page.goto('/?probe&no-sw&ui=focused');
    await page.getByTestId('cinema-build').click();
    await page.getByTestId('easy-kit-club').click();

    const btn = page.getByTestId('easy-use-song');
    await expect(btn).toBeVisible();
    const box = await btn.boundingBox();
    expect(box).not.toBeNull();
    expect(box.height).toBeGreaterThanOrEqual(39.5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});
