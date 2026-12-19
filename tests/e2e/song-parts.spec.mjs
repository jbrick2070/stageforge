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

async function openAudioSettings(page) {
  const audioBtn = page.getByRole('button', { name: 'Audio settings', exact: true });
  if ((await audioBtn.getAttribute('aria-expanded')) !== 'true') {
    await audioBtn.click();
  }
  return page.getByRole('region', { name: 'Audio settings', exact: true });
}

test('uploaded song shows coloured parts strip, jumps to Drop, hides on tempo change', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw');

  const songBuffer = makeBeatGridWav(128, (bar) =>
    (bar >= 16 && bar <= 31) || (bar >= 48 && bar <= 63) ? 30000 : 6000,
  );
  const settings = await openAudioSettings(page);
  const chooser = page.waitForEvent('filechooser');
  await settings.getByRole('button', { name: 'Load track', exact: true }).click();
  await (await chooser).setFiles({
    name: 'timeline-song.wav',
    mimeType: 'audio/wav',
    buffer: songBuffer,
  });

  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()), { timeout: 30_000 }).not.toBeNull();
  const map = await page.evaluate(() => window.stageforgeProbe.songMap());

  const strip = page.getByTestId('song-parts-strip');
  await expect(strip).toBeVisible();
  await expect(strip.locator('button')).toHaveCount(map.roles.length);
  await expect(page.getByRole('button', { name: 'Next section' })).toHaveCount(0);

  const dropBtn = strip.locator('button').filter({ hasText: /^Drop/ }).first();
  await dropBtn.click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.demoPosition()?.sectionId), { timeout: 5_000 }).toBe('drop');
  await page.screenshot({ path: test.info().outputPath('sprint126-strip-1280.png') });

  await settings.getByRole('button', { name: 'Increase tempo' }).click();
  await expect(strip).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Next section' })).toHaveCount(0);
});

test('song parts strip popover fits 390x844 phone without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?probe&no-sw');

  const songBuffer = makeBeatGridWav(128, (bar) =>
    (bar >= 16 && bar <= 31) || (bar >= 48 && bar <= 63) ? 30000 : 6000,
  );
  const settings = await openAudioSettings(page);
  const chooser = page.waitForEvent('filechooser');
  await settings.getByRole('button', { name: 'Load track', exact: true }).click();
  await (await chooser).setFiles({
    name: 'timeline-phone.wav',
    mimeType: 'audio/wav',
    buffer: songBuffer,
  });

  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()), { timeout: 30_000 }).not.toBeNull();
  await expect(page.getByTestId('song-parts-strip')).toBeVisible();
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(390);
});
