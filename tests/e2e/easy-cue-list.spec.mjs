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

const TEST_SONG = () => makeBeatGridWav(128, (bar) =>
  (bar >= 16 && bar <= 31) || (bar >= 48 && bar <= 63) ? 30000 : 6000,
);

test('Sprint 168: paste and file cue lists update song parts, Automatic restores one part, reset restores all, take blocks apply', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();
  await page.getByTestId('easy-use-song-input').setInputFiles({
    name: 'cuelist-song.wav',
    mimeType: 'audio/wav',
    buffer: TEST_SONG(),
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()), { timeout: 30_000 }).not.toBeNull();
  const originalRoles = await page.evaluate(() => window.stageforgeProbe.songMap().roles);

  await page.getByTestId('easy-cue-list').click();
  await expect(page.getByTestId('easy-cue-panel')).toBeVisible();
  await page.getByTestId('easy-cue-text').fill('0:00 intro\n0:32 build\n1:04 drop');
  await expect(page.getByTestId('easy-cue-apply')).toBeEnabled({ timeout: 10_000 });
  await expect(page.locator('.easy-cue-preview')).toContainText('drop');
  await page.screenshot({ path: test.info().outputPath('sprint168-cue-list-1280.png') });

  await page.getByTestId('easy-cue-apply').click();
  await expect(page.getByTestId('easy-cue-panel')).toHaveCount(0);
  await expect(page.getByTestId('easy-song-status')).toContainText('Lights follow your cue list: 3 parts');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.songMap().roles)).toEqual(['intro', 'build', 'drop']);

  // Audio settings shows the new parts strip and Automatic restores StageForge's original role at that step
  await page.getByRole('button', { name: 'Audio settings', exact: true }).click();
  await page.getByTestId('song-part-2').click();
  await page.getByTestId('song-mood-reset').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.songMap().roles[2])).not.toBe('drop');
  await page.getByRole('button', { name: 'Audio settings', exact: true }).click();

  // Reopen cue list and load from file
  await page.getByTestId('easy-cue-list').click();
  await page.getByTestId('easy-cue-file').setInputFiles({
    name: 'cues.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('0:00 breakdown\n0:40 finale\n1:20 outro\n'),
  });
  await expect(page.getByTestId('easy-cue-apply')).toBeEnabled({ timeout: 10_000 });
  await page.getByTestId('easy-cue-apply').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.songMap().roles)).toEqual(['breakdown', 'finale', 'outro']);

  // Reset brings back StageForge's own parts
  await page.getByTestId('easy-cue-list').click();
  await page.getByTestId('easy-cue-reset').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.songMap().roles)).toEqual(originalRoles);

  // While a take is playing, applying a cue list refuses with "Stop the take first."
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Record take', exact: true }).click();
  await page.waitForTimeout(2_000);
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  await page.getByRole('button', { name: 'Replay take', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.takeState().mode), { timeout: 10_000 }).toBe('playing');

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-cue-list').click();
  await page.getByTestId('easy-cue-text').fill('0:00 drop\n1:00 intro');
  await expect(page.getByTestId('easy-cue-apply')).toBeEnabled({ timeout: 10_000 });
  await page.getByTestId('easy-cue-apply').click();
  await expect(page.getByText('Stop the take first.')).toBeVisible({ timeout: 5_000 });
  expect(await page.evaluate(() => window.stageforgeProbe.songMap().roles)).toEqual(originalRoles);
});

test.describe('phone cue list', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('Sprint 168: cue list panel buttons are >= 39.5 px high and fit 390 px', async ({ page }) => {
    await page.goto('/?probe&no-sw&ui=focused');
    await page.getByTestId('cinema-build').click();
    await page.getByTestId('easy-kit-club').click();
    await page.getByTestId('easy-use-song-input').setInputFiles({
      name: 'phone-cue.wav',
      mimeType: 'audio/wav',
      buffer: TEST_SONG(),
    });
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()), { timeout: 30_000 }).not.toBeNull();

    await page.getByRole('tab', { name: /Mood|Look/i }).click();
    await page.getByTestId('easy-cue-list').click();
    await expect(page.getByTestId('easy-cue-panel')).toBeVisible();
    await page.getByTestId('easy-cue-text').fill('0:00 intro\n0:32 build\n1:04 drop');
    await expect(page.getByTestId('easy-cue-apply')).toBeEnabled({ timeout: 10_000 });

    const heights = await page.getByTestId('easy-cue-panel').locator('button').evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().height),
    );
    expect(heights.length).toBeGreaterThanOrEqual(2);
    for (const h of heights) {
      expect(h).toBeGreaterThanOrEqual(39.5);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: test.info().outputPath('sprint168-cue-list-390.png') });
  });
});
