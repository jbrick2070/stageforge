import { expect, test } from '@playwright/test';

async function waitFrames(page, count = 6) {
  await page.evaluate(
    (n) => new Promise((resolve) => {
      let i = 0;
      const step = () => (++i >= n ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    }),
    count,
  );
}

async function bootArenaTouringRig(page) {
  await page.goto('/?probe&no-sw');
  page.on('dialog', (dialog) => void dialog.accept());
  await page.waitForFunction(() => typeof window.stageforgeProbe?.graphicsProbe === 'function', undefined, { timeout: 30_000 });
  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  const rigBuilder = page.getByRole('button', { name: 'Rig builder', exact: true });
  await showDesk.or(rigBuilder).waitFor({ state: 'visible', timeout: 30_000 });
  if (await showDesk.isVisible()) await showDesk.click();
  await rigBuilder.click();
  await page.getByRole('button', { name: /Arena Touring Rig/i }).click();
  await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Arena Touring Rig');
}

async function playActAt(page, act, seconds, label) {
  await page.evaluate((i) => window.stageforgeProbe.startConcertAct(i), act - 1);
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId),
    { timeout: 60_000 },
  ).toBe(`detroit-act-${act}`);
  // A seek made before the track has loaded is lost, so seek again until the section is the one asked for.
  await expect(async () => {
    await page.evaluate((s) => window.stageforgeProbe.seekConcertTrack(s), seconds);
    await expect(page.locator('strong', { hasText: label }).first()).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 30_000 });
}

// Inside a drop whose table entry names the wristbands (Act 5's first drop keeps them back for Movement Peak).
const DROP_SECONDS = [110, 56, 50, 80, 161, 70, 56];

test('Sprint 101 crowd wristbands: lit across the whole crowd in a drop in every act, dark on blackout @serial-perf', async ({ page }) => {
  test.setTimeout(420_000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' || /THREE\.WebGLProgram|Shader Error|INVALID_OPERATION|GL_INVALID/i.test(msg.text())) {
      errors.push(`console: ${msg.text()}`);
    }
  });

  await bootArenaTouringRig(page);

  const blackoutBtn = page.getByRole('button', { name: /Blackout/i }).first();
  for (let act = 1; act <= 7; act++) {
    await page.evaluate((i) => window.stageforgeProbe.startConcertAct(i), act - 1);
    await expect.poll(
      () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId),
      { timeout: 60_000 },
    ).toBe(`detroit-act-${act}`);
    await page.evaluate((s) => window.stageforgeProbe.seekConcertTrack(s), DROP_SECONDS[act - 1]);
    const crowdSize = await page.evaluate(() => Math.min(680, window.stageforgeProbe.crowd().transforms.length));
    expect(crowdSize).toBeGreaterThan(0);
    await expect.poll(
      () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().wristbands.activeCount),
      { timeout: 15_000, message: `act ${act} wristbands in a drop` },
    ).toBe(crowdSize);
    await expect.poll(
      () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().wristbands.mix.wave),
      { timeout: 15_000, message: `act ${act} wave mix eases up` },
    ).toBeGreaterThan(0.7);
    expect(await page.evaluate(() => window.stageforgeProbe.graphicsProbe().wristbands.enabled)).toBe(true);

    await blackoutBtn.click();
    await expect.poll(
      () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().wristbands.activeCount),
      { timeout: 10_000, message: `act ${act} wristbands on blackout` },
    ).toBe(0);
    await blackoutBtn.click();
    await waitFrames(page, 3);
  }

  // Leaving the concert for a plain rig turns the wristbands off.
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  await page.getByRole('button', { name: /Arena Touring Rig/i }).click();
  await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId),
    { timeout: 15_000 },
  ).toBe(null);
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().wristbands.activeCount),
    { timeout: 10_000 },
  ).toBe(0);
  expect(errors).toEqual([]);
});

test('Sprint 102 signature moments: wristbands own Laser Sweep, and the mirror ball waits for Bridge Lift @serial-perf', async ({ page }) => {
  test.setTimeout(180_000);
  await bootArenaTouringRig(page);
  const probe = () => page.evaluate(() => window.stageforgeProbe.graphicsProbe());

  // Laser Sweep lasts seven seconds and the crowd may still be loading, so go back to its start until it shows.
  await expect(async () => {
    await playActAt(page, 5, 136, 'Laser Sweep');
    await expect.poll(async () => (await probe()).wristbands.mix.wave, { timeout: 4_000 }).toBeGreaterThan(0.7);
    // The probe shows the act's own pixel effect even while a section switches it off, so the unit test checks that part.
    expect((await probe()).wristbands.activeCount).toBeGreaterThan(0);
  }).toPass({ timeout: 90_000 });

  await expect(async () => {
    await playActAt(page, 3, 90, 'Bridge Lift');
    await expect.poll(async () => (await probe()).mirrorBall.activeBeamCount, { timeout: 4_000 }).toBe(1);
  }).toPass({ timeout: 90_000 });
  await playActAt(page, 3, 50, 'Neon Chorus');
  await expect.poll(async () => (await probe()).mirrorBall.activeBeamCount, { timeout: 15_000 }).toBe(0);
});
