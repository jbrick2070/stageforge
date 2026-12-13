import { expect, test } from '@playwright/test';

const pollOptions = { timeout: 25_000 };

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

async function expectInViewportAndClickable(locator, viewport, label) {
  await expect(locator, `${label} should be uniquely visible`).toHaveCount(1, pollOptions);
  await expect(locator, `${label} should be visible`).toBeVisible(pollOptions);
  const box = await locator.boundingBox();
  expect(box, `${label} boundingBox`).not.toBeNull();
  expect(box.x, `${label} x >= 0`).toBeGreaterThanOrEqual(0);
  expect(box.y, `${label} y >= 0`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${label} right <= viewport`).toBeLessThanOrEqual(viewport.width + 1);
  expect(box.y + box.height, `${label} bottom <= viewport`).toBeLessThanOrEqual(viewport.height + 1);
  const hit = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const topEl = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return Boolean(topEl && el.contains(topEl));
  });
  expect(hit, `${label} should not be occluded`).toBe(true);
  return box;
}

async function stubXrShowLanding(page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true });
    HTMLElement.prototype.requestFullscreen = function () {
      Object.defineProperty(document, 'fullscreenElement', { value: this, configurable: true });
      return Promise.resolve();
    };
    document.exitFullscreen = function () {
      Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true });
      return Promise.resolve();
    };
  });
}

async function enter360Cinema(page) {
  const enterBtn = page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true });
  await expect(enterBtn).toBeVisible(pollOptions);
  await expect(enterBtn).toBeEnabled(pollOptions);
  await enterBtn.click();
  await expect.poll(
    () => page.evaluate(() => window.stageforgeXrShowProbe?.read()),
    pollOptions,
  ).toMatchObject({ mode: 'cinema', phase: 'running', orientationFadeComplete: true });
}

for (const vp of [
  { name: 'desktop', width: 1280, height: 900 },
  { name: 'phone-375', width: 375, height: 667 },
  { name: 'phone-390', width: 390, height: 844 },
  { name: 'landscape-667x375', width: 667, height: 375 },
]) {
  test(`360° Detroit HUD eye toggle & H key cleanly hide and restore HUD + spatial hint (${vp.name})`, async ({ page }) => {
    test.setTimeout(90_000);
    const errors = collectErrors(page);
    await stubXrShowLanding(page);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/xr-show.html?concert=detroit&probe');
    await enter360Cinema(page);

    const eyeToggle = page.locator('[data-hud-toggle="true"]');
    await expectInViewportAndClickable(eyeToggle, vp, `Detroit 360° Eye (${vp.name})`);
    await expect(eyeToggle).toHaveAttribute('data-hud-state', 'visible');
    await expect(eyeToggle).not.toHaveAttribute('aria-pressed', /.+/);
    await expect(page.getByTestId('xr-hud')).toBeVisible();
    const hadHint = (await page.getByTestId('xr-spatial-hint').count()) > 0;
    if (hadHint) await expect(page.getByTestId('xr-spatial-hint')).toBeVisible();

    // Clicking the pinned Eye button hides BOTH the main HUD AND the spatial audio banner.
    await eyeToggle.click();
    await expect(page.getByTestId('xr-hud')).toHaveCount(0);
    await expect(page.getByTestId('xr-spatial-hint')).toHaveCount(0);
    await expectInViewportAndClickable(eyeToggle, vp, `Detroit 360° collapsed Eye (${vp.name})`);
    await expect(eyeToggle).toHaveAttribute('data-hud-state', 'hidden');
    await expect(page.getByRole('button', { name: 'SHOW HUD', exact: true })).toBeVisible();

    // Clicking the Eye button again restores the full HUD.
    await eyeToggle.click();
    await expect(page.getByTestId('xr-hud')).toBeVisible();
    if (hadHint) await expect(page.getByTestId('xr-spatial-hint')).toBeVisible();
    await expect(eyeToggle).toHaveAttribute('data-hud-state', 'visible');

    // Keyboard shortcut H hides and restores HUD consistently; Ctrl+H does not toggle.
    await page.keyboard.press('Control+h');
    await expect(page.getByTestId('xr-hud')).toBeVisible();
    await page.keyboard.press('h');
    await expect(page.getByTestId('xr-hud')).toHaveCount(0);
    await expect(page.getByTestId('xr-spatial-hint')).toHaveCount(0);
    await page.keyboard.press('H');
    await expect(page.getByTestId('xr-hud')).toBeVisible();

    // Exit to landing and verify smart Back to Studio link preserves Detroit context.
    await page.keyboard.press('Escape');
    const backLink = page.getByRole('link', { name: /Back to StageForge Studio/i });
    await expect(backLink).toBeVisible(pollOptions);
    await expect(backLink).toHaveAttribute('href', /\?concert=detroit&act=1$/);

    expect(errors).toEqual([]);
  });
}

for (const vp of [
  { name: 'desktop', width: 1280, height: 900 },
  { name: 'phone-375', width: 375, height: 667 },
]) {
  test(`360° Signal Tower HUD eye toggle & H key cleanly hide and restore HUD (${vp.name})`, async ({ page }) => {
    test.setTimeout(90_000);
    const errors = collectErrors(page);
    await stubXrShowLanding(page);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/xr-show.html?probe');
    await enter360Cinema(page);

    const eyeToggle = page.locator('[data-hud-toggle="true"]');
    await expectInViewportAndClickable(eyeToggle, vp, `Signal Tower 360° Eye (${vp.name})`);
    await expect(page.getByTestId('xr-hud')).toBeVisible();

    // Dismissing spatial hint explicitly must not break Eye toggle hide/restore cycle.
    const dismissHint = page.getByTestId('xr-spatial-hint-dismiss');
    if (await dismissHint.isVisible()) await dismissHint.click();
    await expect(page.getByTestId('xr-spatial-hint')).toHaveCount(0);

    await eyeToggle.click();
    await expect(page.getByTestId('xr-hud')).toHaveCount(0);
    await expect(eyeToggle).toHaveAttribute('data-hud-state', 'hidden');

    await page.keyboard.press('h');
    await expect(page.getByTestId('xr-hud')).toBeVisible();
    await expect(eyeToggle).toHaveAttribute('data-hud-state', 'visible');

    expect(errors).toEqual([]);
  });
}

test('360° SBS dual-eye mode mirrors Eye toggle cleanly with accessible left eye and hidden right mirror', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await stubXrShowLanding(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/xr-show.html?concert=detroit&probe');
  await enter360Cinema(page);

  await page.getByTestId('xr-sbs-toggle').click();
  await expect(page.locator('#xr-hud-sbs-l')).toBeVisible();
  await expect(page.locator('#xr-hud-sbs-r')).toBeVisible();
  await expect(page.locator('[data-sbs-eye="right"]')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('#xr-hud-eye-sbs-r')).toHaveAttribute('tabindex', '-1');
  await expect(page.locator('#xr-hud-eye-sbs-l')).toHaveAttribute('id', 'xr-hud-eye-sbs-l');
  await expect(page.locator('#xr-hud-eye-sbs-r')).toHaveAttribute('id', 'xr-hud-eye-sbs-r');

  await page.locator('#xr-hud-eye-sbs-l').click();
  await expect(page.locator('#xr-hud-sbs-l')).toHaveCount(0);
  await expect(page.locator('#xr-hud-sbs-r')).toHaveCount(0);
  await expect(page.locator('#xr-spatial-hint-sbs-l')).toHaveCount(0);
  await expect(page.locator('#xr-show-tab-sbs-l')).toBeVisible();
  await expect(page.locator('#xr-show-tab-sbs-r')).toBeVisible();
  await expect(page.locator('#xr-show-tab-sbs-r')).toHaveAttribute('tabindex', '-1');

  await page.locator('#xr-show-tab-sbs-l').click();
  await expect(page.locator('#xr-hud-sbs-l')).toBeVisible();
  await expect(page.locator('#xr-hud-sbs-r')).toBeVisible();

  expect(errors).toEqual([]);
});

test('Studio desktop focused & full toolbars expose consistent Eye toggle, Shows picker, safety, and Studio↔VR Detroit round-trip @safety', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const vp = { width: 1280, height: 900 };
  await page.setViewportSize(vp);
  await page.goto('/?probe&ui=focused');

  const header = page.locator('header.stage-transport');
  await expect(header).toHaveAttribute('data-ui-density', 'focused');

  // 1. Consistent Eye toggle is directly visible on default focused TopBar (not buried in Pro menu).
  const eyeToggle = page.locator('[data-hud-toggle="true"]');
  await expectInViewportAndClickable(eyeToggle, vp, 'Studio focused TopBar Eye');
  await expect(eyeToggle).toHaveAttribute('data-hud-state', 'visible');

  // Toggle Cinema mode via Eye button and back via Eye button.
  await eyeToggle.click();
  await expect(page.locator('main')).toHaveAttribute('data-cinema', 'true');
  await expectInViewportAndClickable(eyeToggle, vp, 'Studio Cinema Eye');
  await expect(eyeToggle).toHaveAttribute('data-hud-state', 'hidden');
  await eyeToggle.click();
  await expect(page.locator('main')).toHaveAttribute('data-cinema', 'false');

  // 2. Popover mutual exclusion + Escape + focus restoration on Shows picker.
  const showsToggle = page.getByTestId('shows-picker-toggle');
  await expectInViewportAndClickable(showsToggle, vp, 'Studio Shows picker');
  await page.getByRole('button', { name: 'Audio settings', exact: true }).click();
  await expect(page.locator('#sound-settings')).toBeVisible();
  await showsToggle.click();
  await expect(page.locator('#sound-settings')).toHaveCount(0);
  const showsDialog = page.getByRole('dialog', { name: 'Shows and recorded demos', exact: true });
  await expect(showsDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(showsDialog).toHaveCount(0);
  await expect(showsToggle).toBeFocused();

  await showsToggle.click();
  await expect(showsDialog).toBeVisible();
  await page.getByTestId('pro-tools-toggle').click();
  await expect(showsDialog).toHaveCount(0);
  await expect(page.getByTestId('pro-tools-menu')).toBeVisible();
  await page.keyboard.press('Escape');

  // 3. Verify full toolbar mode ALSO exposes the consistent Eye toggle & Shows picker.
  await page.getByTestId('pro-tools-toggle').click();
  await page.getByTestId('switch-full-toolbar').click();
  await expect(header).toHaveAttribute('data-ui-density', 'full');
  await expectInViewportAndClickable(eyeToggle, vp, 'Studio full TopBar Eye');
  await expectInViewportAndClickable(showsToggle, vp, 'Studio full Shows picker');

  // 4. Launch Detroit from Shows picker, verify focus returns & DMX safety stays OFF.
  await showsToggle.click();
  await page.getByTestId('shows-start-detroit').click();
  await expect(showsToggle).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.concertState()), pollOptions).toMatchObject({
    active: true,
    actIndex: 0,
    rigVenue: 'theatre',
  });
  expect(await page.evaluate(() => ({
    live: window.stageforgeProbe.dmxLive(),
    armed: window.stageforgeProbe.dmxArmed(),
  }))).toEqual({ live: false, armed: false });
  await expect(page.getByTestId('studio-concert-bar')).toBeVisible(pollOptions);

  // Hiding HUD during Detroit non-VR hides the concert bar too, and H restores it.
  await page.keyboard.press('h');
  await expect(page.locator('main')).toHaveAttribute('data-cinema', 'true');
  await expect(page.getByTestId('studio-concert-bar')).toHaveCount(0);
  await page.keyboard.press('h');
  await expect(page.locator('main')).toHaveAttribute('data-cinema', 'false');
  await expect(page.getByTestId('studio-concert-bar')).toBeVisible();

  // Collapsed dock must NEVER expose an ambiguous bare "Exit" button on the stage.
  const concertBar = page.getByTestId('studio-concert-bar');
  await expect(concertBar.getByRole('button', { name: 'Exit', exact: true })).toHaveCount(0);

  // Expanding acts sheet and clicking "Hide acts" collapses the sheet while keeping Detroit playing.
  await concertBar.getByRole('button', { name: /Act 1\/7/ }).click();
  await expect(concertBar.getByRole('dialog', { name: 'Detroit 7-Act Concert acts' })).toBeVisible();
  await concertBar.getByRole('button', { name: 'Hide acts' }).click();
  await expect(concertBar.getByRole('dialog', { name: 'Detroit 7-Act Concert acts' })).toHaveCount(0);
  expect(await page.evaluate(() => window.stageforgeProbe?.concertState()?.active)).toBe(true);

  // Leaving Detroit takes deliberate open -> Leave concert... -> Confirm leave, returning cleanly to Signal Tower with DMX OFF.
  await concertBar.getByRole('button', { name: /Act 1\/7/ }).click();
  await concertBar.getByRole('button', { name: 'Leave Detroit concert' }).click();
  await expect(concertBar.getByRole('button', { name: 'Keep watching', exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.stageforgeProbe?.concertState()?.active)).toBe(true);
  await concertBar.getByRole('button', { name: 'Confirm leave Detroit concert' }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.concertState()), pollOptions).toMatchObject({
    active: false,
    rigVenue: 'arena',
    rigName: 'Signal Tower Broadcast Rig',
  });
  await expect(page.getByTestId('studio-concert-bar')).toHaveCount(0);

  // Switch back to Detroit via Shows picker, then jump cleanly to Signal Tower Synth Timeline from Shows picker.
  await showsToggle.click();
  await page.getByRole('group', { name: 'Choose Detroit concert act' }).getByRole('button', { name: '2', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.concertState()), pollOptions).toMatchObject({
    active: true,
    actIndex: 1,
    rigVenue: 'warehouse',
  });
  await showsToggle.click();
  await page.getByTestId('shows-start-synth-demo').click();
  await expect(showsToggle).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.concertState()), pollOptions).toMatchObject({
    active: false,
    rigVenue: 'arena',
    rigName: 'Signal Tower Broadcast Rig',
  });
  expect(await page.evaluate(() => ({
    live: window.stageforgeProbe.dmxLive(),
    armed: window.stageforgeProbe.dmxArmed(),
  }))).toEqual({ live: false, armed: false });

  // 5. Full Studio → 360° VR Detroit → Back to Studio Detroit URL round-trip + clean URL after boot.
  await stubXrShowLanding(page);
  await page.goto('/xr-show.html?concert=detroit&act=2&probe');
  const backLink = page.getByRole('link', { name: /Back to StageForge Studio/i });
  await expect(backLink).toBeVisible(pollOptions);
  await expect(backLink).toHaveAttribute('href', /\?concert=detroit&act=2$/);
  await page.goto('/?probe&ui=focused&concert=detroit&act=2');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.concertState()), pollOptions).toMatchObject({
    active: true,
    actIndex: 1,
    rigVenue: 'warehouse',
  });
  await expect(page.getByTestId('studio-concert-bar')).toContainText('Act 2/7', pollOptions);
  // URL query is cleaned of ?concert / ?act after commit so a reload doesn't repeatedly clobber user state.
  await expect.poll(() => page.evaluate(() => {
    const p = new URLSearchParams(window.location.search);
    return { concert: p.has('concert'), act: p.has('act') };
  })).toEqual({ concert: false, act: false });

  expect(errors).toEqual([]);
});

for (const vp of [{ width: 375, height: 667 }, { width: 390, height: 844 }]) {
  test(`Studio mobile touch viewport (${vp.width}x${vp.height}) exposes consistent Eye toggle & Shows picker with zero overflow`, async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({ viewport: vp, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const errors = collectErrors(page);

    await page.goto('/?probe&ui=focused');
    await expect(page.locator('main')).toHaveAttribute('data-phone', 'true');
    await expect(page.locator('main')).toHaveAttribute('data-cinema', 'true');

    // Opening mobile Cinema screen exposes both Eye toggle (Show desk) and Shows picker with zero overflow.
    const eyeToggle = page.locator('[data-hud-toggle="true"]');
    const showsToggle = page.getByTestId('shows-picker-toggle');
    await expectInViewportAndClickable(eyeToggle, vp, `Mobile Cinema Eye (${vp.width})`);
    await expectInViewportAndClickable(showsToggle, vp, `Mobile Cinema Shows (${vp.width})`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // Mobile user can launch Detroit 7-Act Concert right from Cinema mode via Shows picker.
    await showsToggle.tap();
    const showsMenu = page.getByTestId('shows-picker-menu');
    await expect(showsMenu).toBeVisible();
    await showsMenu.getByTestId('shows-start-detroit').tap();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.concertState()), pollOptions).toMatchObject({
      active: true,
      actIndex: 0,
    });

    // Tap Eye to open Desk, verify Eye toggle is visible on Desk top bar, then hide HUD again.
    await eyeToggle.tap();
    await expect(page.locator('main')).toHaveAttribute('data-cinema', 'false');
    await expectInViewportAndClickable(eyeToggle, vp, `Mobile Desk Eye (${vp.width})`);
    await expect(eyeToggle).toHaveAttribute('data-hud-state', 'visible');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    await eyeToggle.tap();
    await expect(page.locator('main')).toHaveAttribute('data-cinema', 'true');
    await expect(eyeToggle).toHaveAttribute('data-hud-state', 'hidden');

    expect(errors).toEqual([]);
    await context.close();
  });
}

test('Pitch Viewer exposes consistent Eye toggle & H shortcut on desktop and mobile', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);

  for (const vp of [{ width: 1280, height: 900 }, { width: 375, height: 667 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(vp);
    await page.goto('/?view&probe');
    await expect(page.locator('main')).toHaveAttribute('data-viewer', 'true');

    const eyeToggle = page.locator('[data-hud-toggle="true"]');
    await expectInViewportAndClickable(eyeToggle, vp, `Pitch Viewer Eye (${vp.width}x${vp.height})`);

    const initialState = await eyeToggle.getAttribute('data-hud-state');
    await eyeToggle.click();
    const toggledState = initialState === 'visible' ? 'hidden' : 'visible';
    await expect(eyeToggle).toHaveAttribute('data-hud-state', toggledState);
    await expectInViewportAndClickable(eyeToggle, vp, `Pitch Viewer toggled Eye (${vp.width}x${vp.height})`);

    await page.keyboard.press('h');
    await expect(eyeToggle).toHaveAttribute('data-hud-state', initialState);
  }

  expect(errors).toEqual([]);
});

test('3D viewport supports standard Planet Zoo world navigation (middle-drag orbit, right-drag floor pan, Shift lift, and middle+WASD/E flight)', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?probe&ui=focused');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.cameraPose), pollOptions).toBe('function');

  // Set deterministic starting camera pose looking straight at the stage.
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 7, 26], [0, 4, 0]));
  const canvas = page.locator('.stage-viewport canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  // 1. Middle-mouse drag orbits camera horizontally around pivot without changing target.
  const beforeOrbit = await page.evaluate(() => window.stageforgeProbe.cameraPose());
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(cx - 140, cy - 35, { steps: 8 });
  await page.mouse.up({ button: 'middle' });
  await expect.poll(async () => {
    const after = await page.evaluate(() => window.stageforgeProbe.cameraPose());
    return Math.abs(after.position[0] - beforeOrbit.position[0]);
  }, pollOptions).toBeGreaterThan(1.5);
  const afterOrbit = await page.evaluate(() => window.stageforgeProbe.cameraPose());
  expect(Math.abs(afterOrbit.target[0] - beforeOrbit.target[0])).toBeLessThan(0.25);

  // 2. Right-mouse drag pans horizontally across the venue floor (target X/Z shifts while target Y stays grounded).
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 7, 26], [0, 4, 0]));
  const beforePan = await page.evaluate(() => window.stageforgeProbe.cameraPose());
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(cx + 150, cy + 80, { steps: 8 });
  await page.mouse.up({ button: 'right' });
  await expect.poll(async () => {
    const after = await page.evaluate(() => window.stageforgeProbe.cameraPose());
    return Math.hypot(after.target[0] - beforePan.target[0], after.target[2] - beforePan.target[2]);
  }, pollOptions).toBeGreaterThan(1.0);
  const afterPan = await page.evaluate(() => window.stageforgeProbe.cameraPose());
  expect(Math.abs(afterPan.target[1] - beforePan.target[1])).toBeLessThan(0.25);

  // 2b. Shift + Right-mouse drag and Shift + Middle-mouse drag lift camera & pivot vertically in screen space.
  for (const btn of ['right', 'middle']) {
    await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 7, 26], [0, 4, 0]));
    const beforeLift = await page.evaluate(() => window.stageforgeProbe.cameraPose());
    await page.keyboard.down('Shift');
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: btn });
    await page.mouse.move(cx, cy + 120, { steps: 8 });
    await page.mouse.up({ button: btn });
    await page.keyboard.up('Shift');
    await expect.poll(async () => {
      const after = await page.evaluate(() => window.stageforgeProbe.cameraPose());
      return Math.abs(after.target[1] - beforeLift.target[1]);
    }, pollOptions).toBeGreaterThan(0.8);
  }

  const waitFramesAndMinMs = (minFrames, minMs) => page.evaluate(({ frames, ms }) => new Promise((resolve) => {
    const start = performance.now();
    let count = 0;
    const step = () => {
      count++;
      if (count >= frames && performance.now() - start >= ms) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), { frames: minFrames, ms: minMs });

  // 3. Holding Middle mouse button + W & E flies camera forward & up smoothly (Shift sprints faster),
  //    without firing lighting hotkeys (e.g. S strobe).
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 7, 26], [0, 4, 0]));
  const beforeWalk = await page.evaluate(() => window.stageforgeProbe.cameraPose());
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: 'middle' });
  await page.keyboard.down('KeyW');
  await waitFramesAndMinMs(6, 240);
  await page.keyboard.up('KeyW');
  await page.mouse.up({ button: 'middle' });
  const afterWalk = await page.evaluate(() => window.stageforgeProbe.cameraPose());
  const walkDist = beforeWalk.position[2] - afterWalk.position[2];
  expect(walkDist).toBeGreaterThan(1.0);

  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 7, 26], [0, 4, 0]));
  const beforeSprint = await page.evaluate(() => window.stageforgeProbe.cameraPose());
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: 'middle' });
  await page.keyboard.down('Shift');
  await page.keyboard.down('KeyW');
  await page.keyboard.down('KeyE');
  await waitFramesAndMinMs(6, 240);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('KeyE');
  await page.keyboard.up('Shift');
  await page.keyboard.down('KeyS');
  await waitFramesAndMinMs(3, 120);
  const bumpsWhileFlying = await page.locator('.bump-btn[aria-pressed="true"]').count();
  await page.keyboard.up('KeyS');
  await page.mouse.up({ button: 'middle' });
  const afterSprint = await page.evaluate(() => window.stageforgeProbe.cameraPose());
  const sprintDist = beforeSprint.position[2] - afterSprint.position[2];
  expect(sprintDist).toBeGreaterThan(walkDist * 1.4);
  expect(afterSprint.position[1]).toBeGreaterThan(beforeSprint.position[1] + 1.2);
  expect(bumpsWhileFlying).toBe(0);

  // 4. Focused text input blocks 3D flight keys while mouse navigation is held.
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 7, 26], [0, 4, 0]));
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.id = 'nav3d-guard-input';
    input.style.position = 'fixed';
    input.style.top = '0';
    input.style.left = '0';
    document.body.appendChild(input);
    input.focus();
  });
  const beforeInput = await page.evaluate(() => window.stageforgeProbe.cameraPose());
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: 'middle' });
  await page.keyboard.down('KeyW');
  await waitFramesAndMinMs(4, 200);
  await page.keyboard.up('KeyW');
  await page.mouse.up({ button: 'middle' });
  const afterInput = await page.evaluate(() => {
    document.getElementById('nav3d-guard-input')?.remove();
    return window.stageforgeProbe.cameraPose();
  });
  expect(Math.abs(afterInput.position[2] - beforeInput.position[2])).toBeLessThan(0.2);

  // Releasing the mouse button immediately restores normal lighting hotkeys:
  // under DL18, bare S does not fire strobe, while Shift+S triggers Strobe bump (and releases cleanly even if Shift lifts first).
  await page.keyboard.down('KeyS');
  await expect(page.locator('.bump-btn[aria-pressed="true"]')).toHaveCount(0);
  await page.keyboard.up('KeyS');
  await page.keyboard.down('Shift');
  await page.keyboard.down('KeyS');
  await expect(page.locator('.bump-btn[aria-pressed="true"]')).toHaveCount(1);
  await page.keyboard.up('Shift');
  await page.keyboard.up('KeyS');
  await expect(page.locator('.bump-btn[aria-pressed="true"]')).toHaveCount(0);

  expect(errors).toEqual([]);
});
