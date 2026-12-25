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

test('guided coach tracks steps 1 and 2 and dismisses on Skip', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused&coach=1');

  await page.getByTestId('mode-rail-build').click();
  const coach = page.getByTestId('easy-coach');
  await expect(coach).toBeVisible();
  await expect(page.getByTestId('easy-coach-step-1')).toHaveAttribute('data-done', 'false');

  await page.getByTestId('easy-kit-club').click();
  await expect(page.getByTestId('easy-coach-step-1')).toHaveAttribute('data-done', 'true');

  const wav = makeBeatGridWav(128, (bar) => (bar >= 16 && bar <= 31 ? 30000 : 6000));
  await page.getByTestId('easy-use-song-input').setInputFiles({
    name: 'coach-song.wav',
    mimeType: 'audio/wav',
    buffer: wav,
  });
  await expect(page.getByTestId('easy-coach-step-2')).toHaveAttribute('data-done', 'true', { timeout: 15_000 });
  await page.screenshot({ path: test.info().outputPath('sprint125-coach-1280.png') });

  await page.getByTestId('easy-coach-skip').click();
  await expect(coach).toHaveCount(0);
});

test('guided coach keeps step 4 false on cancel, ticks after finished easy clip export, and ignores Pro export', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused&coach=1');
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

  // Opening and closing the clip modal does NOT tick step 4.
  await page.getByTestId('easy-make-clip').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByTestId('mode-rail-build').click();
  await expect(page.getByTestId('easy-coach-step-4')).toHaveAttribute('data-done', 'false');

  // Exporting from the full Pro panel after clicking "More settings" does NOT tick step 4.
  await page.getByTestId('easy-make-clip').click();
  await page.getByTestId('easy-clip-more').click();
  await page.getByTestId('offline-duration-input').fill('1');
  await page.getByTestId('offline-export-start').click();
  await expect(page.getByTestId('offline-export-result')).toBeVisible({ timeout: 120_000 });
  await page.keyboard.press('Escape');
  await page.getByTestId('mode-rail-build').click();
  await expect(page.getByTestId('easy-coach-step-4')).toHaveAttribute('data-done', 'false');

  // A finished 10s export from the Easy clip box DOES tick step 4.
  await page.getByTestId('easy-make-clip').click();
  await page.getByTestId('easy-clip-len-10').click();
  await expect(page.getByTestId('easy-clip-export')).toBeEnabled({ timeout: 25_000 });
  await page.getByTestId('easy-clip-export').click();
  await expect(page.getByTestId('offline-export-result')).toContainText(/1080×1920 · (240|300) frames/, { timeout: 120_000 });
  await page.keyboard.press('Escape');
  await page.getByTestId('mode-rail-build').click();
  await expect(page.getByTestId('easy-coach-step-4')).toHaveAttribute('data-done', 'true');
});

test('guided coach remembers step 3 after playing and pausing', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused&coach=1');
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();
  await expect(page.getByTestId('easy-coach-step-3')).toHaveAttribute('data-done', 'false');

  await page.getByRole('button', { name: 'Play it', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.renderedPlaybackTime?.() ?? 0), { timeout: 25_000 }).toBeGreaterThan(0.1);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();

  await page.getByTestId('mode-rail-build').click();
  await expect(page.getByTestId('easy-coach-step-3')).toHaveAttribute('data-done', 'true');
});

test('guided coach Skip button clears Show desk button at 1280x800 on Signal Tower', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused&coach=1');
  await page.getByTestId('mode-rail-build').click();
  const skip = page.getByTestId('easy-coach-skip');
  const showDesk = page.locator('.apc-toggle').first();
  await expect(skip).toBeVisible();
  await expect(showDesk).toBeVisible();

  const skipHits = await skip.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit === el || el.contains(hit);
  });
  expect(skipHits).toBe(true);

  await showDesk.click();
  await expect(page.getByRole('button', { name: /Blackout/i }).first()).toBeVisible();
});

test.describe('phone guided coach', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('coach shows as one line above tabs on 390x844 phone', async ({ page }) => {
    await page.goto('/?probe&no-sw&ui=focused&coach=1');
    await page.getByTestId('cinema-build').click();
    await page.getByTestId('easy-kit-club').click();
    const coach = page.getByTestId('easy-coach');
    await expect(coach).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('sprint125-coach-390.png') });
    await page.getByTestId('easy-coach-skip').click();
    await expect(coach).toHaveCount(0);
  });
});
