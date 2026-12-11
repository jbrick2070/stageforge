import { expect, test } from '@playwright/test';

test('B2: Concert optics & Pixel FX UI persists on ShowState, supports Ctrl+Z/Ctrl+Y undo/redo, keeps glare session-only, and survives local-design v7 recovery', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error' || /THREE\.WebGLProgram/i.test(text)) errors.push(text);
  });

  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.concertOptics)).toBe('function');

  // Open Display Settings popover and expand Concert optics & pixel FX section.
  await page.getByTestId('display-settings-toggle').click();
  await page.getByTestId('concert-optics-details').locator('summary').click();

  // Enable Gobo pattern 3, Mirror ball, and Pixel FX Chase.
  await page.getByTestId('optics-gobo-select').selectOption('3');
  await page.getByTestId('optics-mirror-ball-checkbox').check();
  await page.getByTestId('optics-pixelfx-effect-select').selectOption('chase');
  await page.getByTestId('optics-pixelfx-direction-select').selectOption('bounce');
  await page.getByTestId('optics-confetti-checkbox').check();

  // Verify ShowState.concertOptics updated cleanly (no glare key).
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.concertOptics())).toMatchObject({
    gobo: { slot: 3 },
    mirrorBall: { enabled: true },
    pixelFx: { effect: 'chase', direction: 'bounce' },
    confetti: { enabled: true },
  });
  const hasGlareKey = await page.evaluate(() => 'glare' in (window.stageforgeProbe.concertOptics() ?? {}));
  expect(hasGlareKey).toBe(false);

  // Toggling session-only glare must NOT mutate ShowState.concertOptics.
  const beforeGlare = await page.evaluate(() => window.stageforgeProbe.concertOptics());
  await page.getByTestId('optics-glare-checkbox').uncheck();
  const afterGlare = await page.evaluate(() => window.stageforgeProbe.concertOptics());
  expect(afterGlare).toEqual(beforeGlare);

  // Close popover & verify Ctrl+Z undoes confetti, and Ctrl+Y redoes it!
  await page.getByTestId('display-settings-toggle').click();
  await page.evaluate(() => {
    const el = document.activeElement;
    if (el instanceof HTMLElement) el.blur();
  });
  await page.keyboard.press('Control+z');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.concertOptics()?.confetti?.enabled ?? false)).toBe(false);
  await page.keyboard.press('Control+y');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.concertOptics()?.confetti?.enabled ?? false)).toBe(true);

  // Verify local design v7 wrote look.concertOptics to localStorage and survives a full page reload!
  await expect.poll(() => page.evaluate(() => {
    const raw = localStorage.getItem('stageforge.design.v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return { version: parsed.version, effect: parsed.current?.look?.concertOptics?.pixelFx?.effect ?? null };
  })).toEqual({ version: 7, effect: 'chase' });

  // Verify live engine diagnostics reflect active gobo, mirror ball, and pixel FX.
  await expect.poll(() => page.evaluate(() => {
    const g = window.stageforgeProbe.graphicsProbe();
    return { goboSlot: g.gobos.slot, mirrorActive: g.mirrorBall.active, pxEffect: g.pixelFx.effect };
  })).toEqual({ goboSlot: 3, mirrorActive: true, pxEffect: 'chase' });

  // Reload page and confirm local-design v7 restores saved concertOptics cleanly.
  await page.reload();
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.concertOptics)).toBe('function');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.concertOptics())).toMatchObject({
    gobo: { slot: 3 },
    mirrorBall: { enabled: true },
    pixelFx: { effect: 'chase', direction: 'bounce' },
    confetti: { enabled: true },
  });

  expect(errors).toEqual([]);
});
