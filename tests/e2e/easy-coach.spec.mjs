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

const coachTouchViewports = [
  { width: 320, height: 568 },
  { width: 375, height: 667 },
  { width: 568, height: 320 },
  { width: 667, height: 375 },
  { width: 844, height: 390 },
  { width: 568, height: 320, withSong: true },
  { width: 568, height: 376, withSong: true },
];

for (const { withSong, ...viewport } of coachTouchViewports) {
  const suffix = withSong ? ' with a short song' : '';
  test.describe(`Coach phone Parts at ${viewport.width}x${viewport.height}${suffix}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test('a full Wash target stays reachable and adds lights with Coach open', async ({ page }) => {
      const ui = (id) => page.getByTestId(id);
      const coach = ui('easy-coach');
      const wash = ui('easy-part-w');
      const washCount = () => page.evaluate(() => {
        const rig = window.stageforgeProbe?.getOfflineSessionHost().currentRig;
        if (rig?.name !== 'Easy Build stage') return 0;
        return rig.trussPods.flatMap((pod) => pod.fixtures)
          .filter((fixture) => fixture.type === 'wash').reduce((count, fixture) => count + fixture.count, 0);
      });

      await page.goto('/?probe&no-sw&ui=focused&coach=1');
      await ui('cinema-build').tap();
      await expect(coach).toBeInViewport({ ratio: 1 });
      await ui('easy-kit-club').tap();
      if (withSong) {
        await ui('easy-tab-stage').tap();
        await ui('easy-use-song-input').setInputFiles({
          name: 'short-silence.wav',
          mimeType: 'audio/wav',
          buffer: makeBeatGridWav(5, () => 0),
        });
        const songStatus = ui('easy-song-status');
        await expect(songStatus).toContainText('Your song is playing.', { timeout: 30_000 });
        const fullStatus = page.locator('.easy-sheet-body .easy-song-status--full');
        await expect(fullStatus).toHaveText((await songStatus.textContent()) ?? '');
        await fullStatus.scrollIntoViewIfNeeded();
        await expect(fullStatus).toBeInViewport({ ratio: 1 });
        await expect(songStatus).toBeInViewport({ ratio: 1 });
        await expect(coach).toBeInViewport({ ratio: 1 });
      }
      const parts = ui('easy-tab-parts');
      await parts.scrollIntoViewIfNeeded();
      await expect(parts).toBeInViewport({ ratio: 1 });
      const centerHits = (locator) => locator.evaluate((node) => {
        const bounds = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
      });
      expect(await centerHits(parts)).toBe(true);
      await parts.tap();
      const lights = ui('easy-mode-lights');
      await lights.scrollIntoViewIfNeeded();
      await expect(lights).toBeInViewport({ ratio: 1 });
      expect(await centerHits(lights)).toBe(true);
      await expect.poll(washCount).toBeGreaterThan(0);
      const before = await washCount();
      if (withSong) expect(before).toBe(3);

      await wash.scrollIntoViewIfNeeded();
      await expect(wash).toBeInViewport({ ratio: 1 });
      await expect(coach).toBeInViewport({ ratio: 1 });
      await expect(ui('easy-phone-badge')).toBeInViewport({ ratio: 1 });
      await expect(ui('easy-build-close')).toBeInViewport({ ratio: 1 });
      const target = await wash.evaluate((node) => {
        const rect = node.getBoundingClientRect();
        const x = rect.x + rect.width / 2;
        const y = rect.y + rect.height / 2;
        return { x, y, height: rect.height, hit: node.contains(document.elementFromPoint(x, y)) };
      });
      expect(target.height).toBeGreaterThanOrEqual(40);
      expect(target.hit).toBe(true);
      await page.touchscreen.tap(target.x, target.y);
      await expect.poll(washCount).toBeGreaterThan(before);
      if (withSong) await expect.poll(washCount).toBe(5);
      await expect(coach).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);

      await ui('easy-mode-pieces').tap();
      await expect(ui('easy-mode-pieces')).toHaveAttribute('aria-pressed', 'true');
      await ui('easy-mode-lights').tap();
      await expect(ui('easy-mode-lights')).toHaveAttribute('aria-pressed', 'true');
      const skip = ui('easy-coach-skip');
      await expect(skip).toBeInViewport({ ratio: 1 });
      await skip.tap();
      await expect(coach).toHaveCount(0);
      await ui('easy-tab-parts').scrollIntoViewIfNeeded();
      await expect(ui('easy-tab-parts')).toBeInViewport({ ratio: 1 });
      await wash.scrollIntoViewIfNeeded();
      await expect(wash).toBeInViewport({ ratio: 1 });
    });
  });
}

test('guided coach closes a cold clip dialog on its first Escape', async ({ page, context }) => {
  const client = await context.newCDPSession(page);
  // Approximate a slow first load of the deferred capture panel on loopback.
  await page.route(/\/assets\/CaptureExportModal-[^/]+\.js$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused&coach=1');
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();
  const coachStep = page.getByTestId('easy-coach-step-4');
  await expect(coachStep).toHaveAttribute('data-done', 'false');

  // Escape can arrive as soon as the dialog is inserted, before it moves focus.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector('[role="dialog"]')) return;
      observer.disconnect();
      const event = new KeyboardEvent('keydown', {
        key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, composed: true,
      });
      (document.activeElement ?? document.body).dispatchEvent(event);
      window.coachColdEscapePrevented = event.defaultPrevented;
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await client.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  try {
    await page.getByTestId('easy-make-clip').click();
    await expect.poll(() => page.evaluate(() => window.coachColdEscapePrevented)).toBe(true);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  } finally {
    await client.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  }
  await page.getByTestId('mode-rail-build').click();
  await expect(coachStep).toHaveAttribute('data-done', 'false');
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
  await expect(page.getByRole('dialog')).toHaveCount(0);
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
