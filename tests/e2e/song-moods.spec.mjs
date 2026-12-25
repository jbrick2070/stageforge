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

test('tapping a song part lets the user change its mood and reset to Automatic', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw');

  const songBuffer = makeBeatGridWav(128, (bar) =>
    (bar >= 16 && bar <= 31) || (bar >= 48 && bar <= 63) ? 30000 : 6000,
  );
  const audioBtn = page.getByRole('button', { name: 'Audio settings', exact: true });
  if ((await audioBtn.getAttribute('aria-expanded')) !== 'true') {
    await audioBtn.click();
  }
  const settings = page.getByRole('region', { name: 'Audio settings', exact: true });
  const chooser = page.waitForEvent('filechooser');
  await settings.getByRole('button', { name: 'Load track', exact: true }).click();
  await (await chooser).setFiles({
    name: 'moods-song.wav',
    mimeType: 'audio/wav',
    buffer: songBuffer,
  });

  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()), { timeout: 30_000 }).not.toBeNull();
  const initialRole0 = await page.evaluate(() => window.stageforgeProbe.songMap().roles[0]);
  const initialRole1 = await page.evaluate(() => window.stageforgeProbe.songMap().roles[1]);

  await page.getByTestId('song-part-0').click();
  await expect(page.getByTestId('song-part-moods')).toBeVisible();
  await page.getByTestId('song-mood-drop').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()?.roles[0])).toBe('drop');

  await page.getByTestId('song-part-1').click();
  await page.getByTestId('song-mood-breakdown').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()?.roles[1])).toBe('breakdown');

  await page.screenshot({ path: test.info().outputPath('sprint127-moods-1280.png') });

  // Automatic resets only the selected part (part 1); part 0 stays changed.
  await page.getByTestId('song-mood-reset').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()?.roles[1])).toBe(initialRole1);
  expect(await page.evaluate(() => window.stageforgeProbe?.songMap()?.roles[0])).toBe('drop');
  expect(initialRole0).not.toBe(undefined);
});
