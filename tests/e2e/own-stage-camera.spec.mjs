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

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const DROP_SONG = makeBeatGridWav(128, (bar) =>
  (bar >= 16 && bar <= 31) || (bar >= 48 && bar <= 63) ? 30000 : 6000,
);

async function waitFrames(page, count = 4) {
  await page.evaluate(
    (n) => new Promise((resolve) => {
      let i = 0;
      const step = () => (++i >= n ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    }),
    count,
  );
}

function trackWebGlErrors(page) {
  const bad = [];
  page.on('console', (msg) => {
    const text = msg.text();
    if (/INVALID_OPERATION|feedback loop/i.test(text)) {
      bad.push(`${msg.type()}: ${text}`);
    }
  });
  return bad;
}

async function openFestivalWithSong(page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe === 'function')).toBe(true);
  await page.getByTestId('mode-rail-watch').click();
  await page.getByTestId('cinema-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await page.getByTestId('easy-kit-festival').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0]?.id)).toBe('easy-row-0');
  await page.getByTestId('easy-use-song-input').setInputFiles({
    name: 'drop-test.wav',
    mimeType: 'audio/wav',
    buffer: DROP_SONG,
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.songMap() !== null), { timeout: 30_000 }).toBe(true);
  // Ensure audio is playing.
  const playBtn = page.getByRole('button', { name: /^Play( demo)?$/ }).first();
  if (await playBtn.isVisible().catch(() => false)) {
    await playBtn.click();
  }
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe.demoPosition())), { timeout: 10_000 }).toBe(true);
}

async function findDropBurstSeconds(page) {
  const found = await page.evaluate(async () => {
    for (let s = 26; s <= 75; s += 1) {
      window.stageforgeProbe.seekTrack(s);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const d = window.stageforgeProbe.demoPosition();
      if (d && (d.sectionId === 'drop' || d.sectionId === 'finale') && d.sectionBars >= 8) {
        const bar = d.barInSection % 16;
        if (bar >= 4 && bar < 8 && d.barInSection - bar + 8 <= d.sectionBars) {
          return { burstSec: s, quietSec: Math.max(2, s - 12), sectionBars: d.sectionBars };
        }
      }
    }
    return null;
  });
  return found;
}

const sideCamera = (page) => page.evaluate(() => window.stageforgeProbe.graphicsProbe().ledWalls.sideCamera);

async function seekIntoBurst(page, burstSec) {
  for (let attempt = 0; attempt < 8; attempt++) {
    await page.evaluate((s) => window.stageforgeProbe.seekTrack(s), burstSec);
    try {
      await expect.poll(async () => (await sideCamera(page))?.active, { timeout: 6_000 }).toBe(true);
      return await sideCamera(page);
    } catch {
      // Slow-frame backoff can temporarily pause the camera; retry.
    }
  }
  throw new Error(`sideCamera never became active at ${burstSec}s`);
}

test('Sprint 181: main screen DJ camera runs in drop burst (>320px) and restores graphics after', async ({ page }) => {
  test.setTimeout(90_000);
  const bad = trackWebGlErrors(page);
  await openFestivalWithSong(page);

  // Switch sides off so main screen takes over.
  const sidesBtn = page.getByTestId('easy-sides');
  if ((await sidesBtn.getAttribute('aria-pressed')) === 'true') {
    await sidesBtn.click();
  }
  const timing = await findDropBurstSeconds(page);
  expect(timing, 'expected an 8+ bar drop burst in test song').toBeTruthy();

  const diag = await seekIntoBurst(page, timing.burstSec);
  expect(diag.active).toBe(true);
  expect(diag.width).toBeGreaterThan(320);

  await page.evaluate((s) => window.stageforgeProbe.seekTrack(s), timing.quietSec);
  await expect.poll(async () => (await sideCamera(page))?.active, { timeout: 15_000 }).toBe(false);
  const mainUniforms = await page.evaluate(() => {
    const u = window.stageforgeProbe.getOfflineSessionHost().ledWallMats[0]?.uniforms;
    return { mode: u?.uMode?.value, hasCustom: u?.uHasCustom?.value };
  });
  expect(mainUniforms.mode).not.toBe(7);
  expect(mainUniforms.hasCustom).toBe(0);
  expect(bad).toEqual([]);
});

test('Sprint 181: side screens stay <=320px and switching sides off mid-burst transitions cleanly', async ({ page }) => {
  test.setTimeout(90_000);
  const bad = trackWebGlErrors(page);
  await openFestivalWithSong(page);

  const sidesBtn = page.getByTestId('easy-sides');
  if ((await sidesBtn.getAttribute('aria-pressed')) !== 'true') {
    await sidesBtn.click();
  }
  const timing = await findDropBurstSeconds(page);
  expect(timing).toBeTruthy();

  const diag = await seekIntoBurst(page, timing.burstSec);
  expect(diag.active).toBe(true);
  expect(diag.width).toBeLessThanOrEqual(320);
  expect(diag.height).toBeLessThanOrEqual(320);

  await sidesBtn.click();
  await waitFrames(page, 6);
  // After switching sides off, camera recovers on main screen or shows graphics without error.
  await expect.poll(async () => {
    const d = await sideCamera(page);
    return (d?.active && d.width > 320) || !d?.active;
  }, { timeout: 10_000 }).toBe(true);
  expect(bad).toEqual([]);
});

test('Sprint 181: camera still runs with Auto-LD off and stops on pause', async ({ page }) => {
  test.setTimeout(90_000);
  const bad = trackWebGlErrors(page);
  await openFestivalWithSong(page);

  // Turn automatic lights off by picking a Look.
  await page.getByTestId('easy-looks').click();
  await page.getByTestId('easy-look-jade-tunnel').click();
  await expect(page.getByTestId('easy-lights-driver')).toHaveAttribute('data-auto', 'false');

  const timing = await findDropBurstSeconds(page);
  expect(timing).toBeTruthy();

  const diag = await seekIntoBurst(page, timing.burstSec);
  expect(diag.active).toBe(true);

  await page.getByRole('button', { name: /Pause/i }).first().click();
  await expect.poll(async () => (await sideCamera(page))?.active, { timeout: 10_000 }).toBe(false);
  expect(bad).toEqual([]);
});

test('Sprint 181: blackout makes stage canvas black during burst and returns afterward', async ({ page }) => {
  test.setTimeout(90_000);
  const bad = trackWebGlErrors(page);
  await openFestivalWithSong(page);

  const timing = await findDropBurstSeconds(page);
  expect(timing).toBeTruthy();
  await seekIntoBurst(page, timing.burstSec);

  const readStageCanvasMax = async () => {
    const box = await page.locator('canvas').first().boundingBox();
    expect(box).toBeTruthy();
    // Sample upper-left patch of the stage canvas (inside Easy Build viewport, clear of sidebars and center blackout badge).
    const dataUrl = await page.evaluate(async ({ x, y, w, h }) => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      return { x, y, w, h };
    }, { x: box.x + 260, y: box.y + 120, w: 120, h: 60 });
    const png = await page.screenshot({ clip: { x: dataUrl.x, y: dataUrl.y, width: dataUrl.w, height: dataUrl.h } });
    return page.evaluate((b64) => new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width; c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const px = ctx.getImageData(0, 0, c.width, c.height).data;
        let maxC = 0;
        for (let i = 0; i < px.length; i += 4) {
          maxC = Math.max(maxC, px[i], px[i + 1], px[i + 2]);
        }
        resolve(maxC);
      };
      img.src = `data:image/png;base64,${b64}`;
    }), png.toString('base64'));
  };

  await page.keyboard.press('k');
  await expect.poll(readStageCanvasMax, { timeout: 10_000 }).toBeLessThanOrEqual(5);
  await page.keyboard.press('k');
  await expect.poll(readStageCanvasMax, { timeout: 10_000 }).toBeGreaterThan(20);
  expect(bad).toEqual([]);
});

test('Sprint 181: custom image on LED wall keeps DJ camera off for the whole drop', async ({ page }) => {
  test.setTimeout(90_000);
  const bad = trackWebGlErrors(page);
  await openFestivalWithSong(page);

  // Set custom image via engine through Show desk media input.
  await page.getByTestId('easy-build-close').click();
  await page.getByRole('button', { name: 'Lights', exact: true }).click();
  await page.getByRole('button', { name: 'Motors & FX', exact: true }).click();
  const fileInput = page.locator('input[type="file"][accept*="image"]').first();
  await fileInput.setInputFiles({
    name: 'wall.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  });
  await waitFrames(page, 6);

  const timing = await findDropBurstSeconds(page);
  expect(timing).toBeTruthy();
  for (let offset = 0; offset < 6; offset += 2) {
    await page.evaluate((s) => window.stageforgeProbe.seekTrack(s), timing.burstSec + offset);
    await waitFrames(page, 8);
    const d = await sideCamera(page);
    expect(d?.active ?? false).toBe(false);
  }
  expect(bad).toEqual([]);
});
