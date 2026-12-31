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

test('Start panel Use my song switches straight to playing club stage in Watch view and Change stage keeps song playing', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');

  const panel = page.getByTestId('start-panel');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await page.waitForLoadState('networkidle');

  const songBuffer = makeBeatGridWav(128, (bar) =>
    (bar >= 16 && bar <= 31) || (bar >= 48 && bar <= 63) ? 30000 : 6000,
  );
  await panel.getByTestId('start-use-song-input').setInputFiles({
    name: 'club-night.wav',
    mimeType: 'audio/wav',
    buffer: songBuffer,
  });

  await expect(panel).toHaveCount(0);
  await expect(page.locator('.cinema-tools')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('easy-build-panel')).toHaveCount(0);
  const changeBtn = page.getByTestId('cinema-build');
  await expect(changeBtn).toHaveAttribute('aria-label', 'Change stage');
  await expect(changeBtn).toContainText('Change stage');
  await expect(page.locator('[data-help-play="true"]')).toContainText('Pause', { timeout: 10_000 });
  await expect(page.getByText(/Lights follow your song: \d+ parts found/)).toBeVisible({ timeout: 30_000 });

  await page.waitForTimeout(5_000);
  await page.screenshot({ path: test.info().outputPath('sprint166-club-5s-1280.png') });

  // Wait into the first drop (bar 16 at 120 BPM = 32 s)
  await page.waitForTimeout(29_000);
  await page.screenshot({ path: test.info().outputPath('sprint166-club-drop-1280.png') });

  // Wake Watch view controls after idle wait, then open Change stage picker
  await page.mouse.move(120, 120);
  await expect(changeBtn).toBeVisible();
  await changeBtn.click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await expect(page.getByTestId('easy-kit-club')).toBeVisible();
  await expect(page.getByTestId('easy-kit-festival')).toBeVisible();
  await page.getByTestId('easy-kit-festival').click();
  await expect(page.locator('[data-help-play="true"]')).toContainText('Pause');
});

test('Start panel Use my song with a 5-second clip stays on club stage in Watch view and toasts not-found', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const panel = page.getByTestId('start-panel');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await page.waitForLoadState('networkidle');

  await panel.getByTestId('start-use-song-input').setInputFiles({
    name: 'short.wav',
    mimeType: 'audio/wav',
    buffer: makeBeatGridWav(5),
  });

  await expect(panel).toHaveCount(0);
  await expect(page.locator('.cinema-tools')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('easy-build-panel')).toHaveCount(0);
  await expect(page.getByTestId('cinema-build')).toHaveAttribute('aria-label', 'Change stage');
  await expect(page.getByText(/^Your song is playing\./)).toBeVisible({ timeout: 30_000 });
});

test('Start panel Use my song with a non-audio file opens Easy Build and shows error', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const panel = page.getByTestId('start-panel');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await page.waitForLoadState('networkidle');

  await panel.getByTestId('start-use-song-input').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('not an audio file'),
  });

  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId('easy-build-panel')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Could not play audio file')).toBeVisible({ timeout: 10_000 });
});

test('Start panel Use my song falls back to Easy Build picker when easyBuild chunk is still loading', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  let releaseRoute;
  let markRouteSeen;
  const routeHeld = new Promise((resolve) => { releaseRoute = resolve; });
  const routeSeen = new Promise((resolve) => { markRouteSeen = resolve; });
  await page.route('**/assets/easyBuild-*.js', async (route) => {
    markRouteSeen();
    await routeHeld;
    await route.continue();
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const panel = page.getByTestId('start-panel');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await routeSeen;

  await panel.getByTestId('start-use-song-input').setInputFiles({
    name: 'short.wav',
    mimeType: 'audio/wav',
    buffer: makeBeatGridWav(5),
  });
  releaseRoute();

  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId('easy-build-panel')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('easy-kit-club')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('easy-song-status')).toBeVisible({ timeout: 15_000 });
});

test.describe('phone Use my song button', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('Start panel Use my song on phone enters Watch view with no horizontal overflow', async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => false });
    });
    await page.goto('/');

    const panel = page.getByTestId('start-panel');
    await expect(panel).toBeVisible({ timeout: 15_000 });
    await page.waitForLoadState('networkidle');

    const songBuffer = makeBeatGridWav(128, (bar) =>
      (bar >= 16 && bar <= 31) || (bar >= 48 && bar <= 63) ? 30000 : 6000,
    );
    await panel.getByTestId('start-use-song-input').setInputFiles({
      name: 'club-phone.wav',
      mimeType: 'audio/wav',
      buffer: songBuffer,
    });

    await expect(panel).toHaveCount(0);
    await expect(page.locator('.cinema-tools')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('easy-build-panel')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(page.getByText(/Lights follow your song: \d+ parts found/)).toBeVisible({ timeout: 30_000 });

    await page.waitForTimeout(5_000);
    await page.screenshot({ path: test.info().outputPath('sprint166-club-5s-390.png') });
    await page.waitForTimeout(29_000);
    await page.screenshot({ path: test.info().outputPath('sprint166-club-drop-390.png') });
  });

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

test('Sprint 167: camera follows song on Easy Club stage, respects Easy Build open, manual orbit, and reduced motion', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?probe&no-sw&ui=focused');

  const songBuffer = makeBeatGridWav(128, (bar) =>
    (bar >= 16 && bar <= 31) || (bar >= 48 && bar <= 63) ? 30000 : 6000,
  );

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();
  await page.getByTestId('easy-use-song-input').setInputFiles({
    name: 'cam-song.wav',
    mimeType: 'audio/wav',
    buffer: songBuffer,
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.songMap() !== null), { timeout: 30_000 }).toBe(true);

  // While Easy Build is open, seeking into the drop must NOT move the camera
  await page.evaluate(() => window.stageforgeProbe.seekTrack(36));
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.stageforgeProbe.camera())).toBe('foh');

  await page.getByTestId('easy-view-audience').click();
  await expect(page.getByTestId('easy-audience-hint')).toHaveText('Stage front.');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.cameraPose().position[1])).toBeCloseTo(1.6, 3);

  // Close Easy Build with Play it and seek to start (intro -> foh) then drop (wide_arena)
  await page.getByRole('button', { name: 'Play it', exact: true }).click();
  await page.evaluate(() => window.stageforgeProbe.seekTrack(3));
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.camera()), { timeout: 10_000 }).toBe('foh');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.cameraPose().position[1])).toBeGreaterThan(2);
  await page.waitForTimeout(1_200);
  await page.screenshot({ path: test.info().outputPath('sprint167-club-intro-1280.png') });

  await page.evaluate(() => window.stageforgeProbe.seekTrack(36));
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.camera()), { timeout: 10_000 }).toBe('wide_arena');
  await page.waitForTimeout(1_200);
  await page.screenshot({ path: test.info().outputPath('sprint167-club-drop-1280.png') });

  // Capture Arena and Festival drop views for visual check (nothing blocking the stage)
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-room-arena').click();
  await page.getByRole('button', { name: 'Play it', exact: true }).click();
  await page.evaluate(() => window.stageforgeProbe.seekTrack(36));
  await page.waitForTimeout(1_400);
  await page.screenshot({ path: test.info().outputPath('sprint167-arena-drop-1280.png') });

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-room-festival').click();
  await page.getByRole('button', { name: 'Play it', exact: true }).click();
  await page.evaluate(() => window.stageforgeProbe.seekTrack(36));
  await page.waitForTimeout(1_400);
  await page.screenshot({ path: test.info().outputPath('sprint167-festival-drop-1280.png') });

  // Manual orbit drag stops automatic camera changes on subsequent seeks
  const canvas = page.locator('canvas').first();
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.45, { steps: 6 });
  await page.mouse.up();
  const camAfterOrbit = await page.evaluate(() => window.stageforgeProbe.camera());
  await page.evaluate(() => window.stageforgeProbe.seekTrack(3));
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.stageforgeProbe.camera())).toBe(camAfterOrbit);
});

test('Sprint 167: reducedMotion keeps own-song camera steady at foh', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });
  try {
    const page = await ctx.newPage();
    await page.goto('/?probe&no-sw&ui=focused');
    const songBuffer = makeBeatGridWav(128, (bar) =>
      (bar >= 16 && bar <= 31) || (bar >= 48 && bar <= 63) ? 30000 : 6000,
    );
    await page.getByTestId('mode-rail-build').click();
    await page.getByTestId('easy-kit-club').click();
    await page.getByTestId('easy-use-song-input').setInputFiles({
      name: 'reduced-cam.wav',
      mimeType: 'audio/wav',
      buffer: songBuffer,
    });
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.songMap() !== null), { timeout: 30_000 }).toBe(true);
    await page.getByRole('button', { name: 'Play it', exact: true }).click();
    await page.evaluate(() => window.stageforgeProbe.seekTrack(36));
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => window.stageforgeProbe.camera())).toBe('foh');
  } finally {
    await ctx.close();
  }
});
