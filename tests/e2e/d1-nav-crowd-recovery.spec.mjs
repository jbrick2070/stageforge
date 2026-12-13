import { expect, test } from '@playwright/test';

test.describe('Wave D1 — Planet Zoo Cinema Nav, Live Steamboat Crowd, Safe Hotkeys & Session Recovery', () => {
  test('Non-VR 360° Cinema Show mode supports WASD walk, wheel dolly, right-drag pan, R reset, and stays within XR budget with Steamboat Willie cast', async ({ page }) => {
    test.setTimeout(90_000);
    await page.clock.install();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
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

    await page.goto('/xr-show.html?concert=detroit&act=2&probe');
    const enterBtn = page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true });
    await expect(enterBtn).toBeVisible({ timeout: 25_000 });
    await expect(enterBtn).toBeEnabled({ timeout: 25_000 });
    await enterBtn.click();
    await expect.poll(
      () => page.evaluate(() => window.stageforgeXrShowProbe?.read()),
      { timeout: 25_000 },
    ).toMatchObject({ mode: 'cinema', phase: 'running', orientationFadeComplete: true });
    await expect.poll(
      () => page.evaluate(() => window.stageforgeXrShowProbe?.read()?.cinemaLook?.loaded),
      { timeout: 10_000 },
    ).toBe(true);

    const initial = await page.evaluate(() => window.stageforgeXrShowProbe.read());
    expect(initial.cinemaLook.walkOffset).toEqual({ x: 0, y: 0, z: 0 });
    expect(initial.renderStats.calls).toBeLessThanOrEqual(165);
    expect(initial.renderStats.triangles).toBeLessThanOrEqual(420_000);

    // 1. WASD forward walk moves walkOffset cleanly without holding mouse buttons
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    let afterWalk;
    try {
      await page.keyboard.down('KeyW');
      await page.clock.runFor(360);
      afterWalk = await page.evaluate(() => window.stageforgeXrShowProbe.read().cinemaLook.walkOffset);
    } finally {
      await page.keyboard.up('KeyW');
      await page.clock.resume();
    }
    expect(Math.hypot(afterWalk.x, afterWalk.y, afterWalk.z)).toBeGreaterThan(0.35);

    // 2. Mouse wheel scroll dollies smoothly (cursor over upper stage viewport, clear of bottom .xr-hud)
    const canvas = page.locator('canvas').first();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    const cx = box.x + box.width * 0.5;
    const cy = box.y + box.height * 0.22;
    await page.mouse.move(cx, cy);
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(160);
    const afterWheel = await page.evaluate(() => window.stageforgeXrShowProbe.read().cinemaLook.walkOffset);
    const wheelDelta = Math.hypot(afterWheel.x - afterWalk.x, afterWheel.y - afterWalk.y, afterWheel.z - afterWalk.z);
    expect(wheelDelta).toBeGreaterThan(0.15);

    // 3. Right-drag pans horizontally across the venue floor
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(cx + 90, cy - 30, { steps: 6 });
    await page.mouse.up({ button: 'right' });
    await page.waitForTimeout(160);
    const afterPan = await page.evaluate(() => window.stageforgeXrShowProbe.read().cinemaLook.walkOffset);
    const panDelta = Math.hypot(afterPan.x - afterWheel.x, afterPan.z - afterWheel.z);
    expect(panDelta).toBeGreaterThan(0.15);

    // 4. Press R resets walkOffset back to 0,0,0
    await page.keyboard.press('KeyR');
    await expect.poll(async () => page.evaluate(() => window.stageforgeXrShowProbe.read().cinemaLook.walkOffset)).toEqual({
      x: 0,
      y: 0,
      z: 0,
    });

    // Also verify Detroit Act 5 (heaviest concert venue) stays strictly <= 165 calls / <= 420k tris with Steamboat Willie cast!
    await page.evaluate(() => window.stageforgeXrShowProbe.jumpToAct(4));
    await expect.poll(
      () => page.evaluate(() => {
        const s = window.stageforgeXrShowProbe?.read();
        return Boolean(s && s.actIndex === 4 && !s.actLoading && !s.intermissionActive && s.renderStats?.calls > 0);
      }),
      { timeout: 25_000 },
    ).toBe(true);
    const act5 = await page.evaluate(() => window.stageforgeXrShowProbe.read());
    expect(act5.renderStats.calls).toBeLessThanOrEqual(165);
    expect(act5.renderStats.triangles).toBeLessThanOrEqual(420_000);

    expect(errors).toEqual([]);
  });

  test('Studio: ? shortcut overlay, Editor Enter GO, Shift+S safety + release order, Store + Next, Stage Designer discard prompt & IndexedDB session recovery @safety', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('/?probe');
    await page.waitForSelector('canvas');

    // 1. Studio nav hint chip is visible with Fit stage & ? Keys buttons; ? opens ShortcutOverlay
    await expect(page.getByTestId('studio-nav-hint')).toBeVisible();
    await page.getByTestId('studio-shortcuts-btn').click();
    const overlay = page.getByTestId('shortcut-overlay');
    await expect(overlay).toBeVisible();
    await expect(overlay).toContainText('Planet Zoo Style');
    await expect(overlay).toContainText('Shift + S');
    await page.keyboard.press('Escape');
    await expect(overlay).toHaveCount(0);

    // Keyboard `?` also toggles the overlay
    await page.keyboard.press('Shift+Slash');
    await expect(overlay).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(overlay).toHaveCount(0);

    // 2. Direct Planet Zoo Studio 3D movement (NO mouse button held): E straight up, Q straight down, W forward, A left
    await page.evaluate(() => document.activeElement?.blur?.());
    const pose0 = await page.evaluate(() => window.stageforgeProbe.cameraPose());
    await page.keyboard.down('KeyE');
    try {
      await expect.poll(
        async () => {
          const p = await page.evaluate(() => window.stageforgeProbe.cameraPose());
          return Math.min(p.position[1] - pose0.position[1], p.target[1] - pose0.target[1]);
        },
        { timeout: 5_000 },
      ).toBeGreaterThan(0.5);
    } finally {
      await page.keyboard.up('KeyE');
    }
    const poseUp = await page.evaluate(() => window.stageforgeProbe.cameraPose());

    await page.keyboard.down('KeyQ');
    try {
      await expect.poll(
        async () => {
          const p = await page.evaluate(() => window.stageforgeProbe.cameraPose());
          return Math.min(poseUp.position[1] - p.position[1], poseUp.target[1] - p.target[1]);
        },
        { timeout: 5_000 },
      ).toBeGreaterThan(0.5);
    } finally {
      await page.keyboard.up('KeyQ');
    }
    const poseDown = await page.evaluate(() => window.stageforgeProbe.cameraPose());

    await page.keyboard.down('KeyW');
    try {
      await expect.poll(
        async () => {
          const p = await page.evaluate(() => window.stageforgeProbe.cameraPose());
          return Math.hypot(p.position[0] - poseDown.position[0], p.position[2] - poseDown.position[2]);
        },
        { timeout: 5_000 },
      ).toBeGreaterThan(0.5);
    } finally {
      await page.keyboard.up('KeyW');
    }
    const poseFwd = await page.evaluate(() => window.stageforgeProbe.cameraPose());

    await page.keyboard.down('KeyA');
    try {
      await expect.poll(
        async () => {
          const p = await page.evaluate(() => window.stageforgeProbe.cameraPose());
          return Math.hypot(p.position[0] - poseFwd.position[0], p.position[2] - poseFwd.position[2]);
        },
        { timeout: 5_000 },
      ).toBeGreaterThan(0.5);
    } finally {
      await page.keyboard.up('KeyA');
    }

    // 2b. Safe hotkey policy: bare S/D do NOT trigger bumps; Shift+S does and releases even if Shift is released first
    await page.keyboard.down('KeyS');
    await expect(page.locator('.bump-btn[aria-pressed="true"]')).toHaveCount(0);
    await page.keyboard.up('KeyS');

    await page.keyboard.down('KeyD');
    await expect(page.locator('.bump-btn[aria-pressed="true"]')).toHaveCount(0);
    await page.keyboard.up('KeyD');

    await page.keyboard.down('Shift');
    await page.keyboard.down('KeyS');
    await expect(page.locator('.bump-btn[aria-pressed="true"]')).toHaveCount(1);
    await page.keyboard.up('Shift');
    await page.keyboard.up('KeyS');
    await expect(page.locator('.bump-btn[aria-pressed="true"]')).toHaveCount(0);

    // 3. Stage Designer dirty Escape shows Keep editing / Discard confirm with Keep editing focused
    await page.getByRole('button', { name: 'Design stage', exact: true }).first().click();
    const designer = page.getByRole('dialog', { name: 'Stage designer' });
    await expect(designer).toBeVisible();
    await designer.getByLabel('Replace rig layout').check();
    await page.keyboard.press('Escape');
    const discardPrompt = designer.getByTestId('stage-designer-discard-confirm');
    await expect(discardPrompt).toBeVisible();
    await expect(discardPrompt.getByRole('button', { name: 'Keep editing' })).toBeFocused();
    // Clicking Keep editing preserves Stage Designer
    await discardPrompt.getByRole('button', { name: 'Keep editing' }).click();
    await expect(discardPrompt).toHaveCount(0);
    await expect(designer).toBeVisible();
    // Pressing Escape again and clicking Discard closes Stage Designer without applying
    await page.keyboard.press('Escape');
    await expect(discardPrompt).toBeVisible();
    await discardPrompt.getByRole('button', { name: 'Discard' }).click();
    await expect(designer).toHaveCount(0);

    // 4. Store cue → + Store as next cue appends cue, names it in toast, marks dirty, and writes session recovery
    const initialCueCount = await page.locator('.cue-list-row').count();
    expect(initialCueCount).toBeGreaterThan(0);
    await page.getByRole('button', { name: /Store cue/i }).click();
    const storeNextBtn = page.getByTestId('store-next-cue-btn');
    await expect(storeNextBtn).toBeVisible();
    await storeNextBtn.click();

    await expect(page.locator('.cue-list-row')).toHaveCount(initialCueCount + 1);
    await expect(page.getByTestId('toast-queue')).toContainText(`Stored → Cue ${initialCueCount + 1}`);
    await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');

    // Wait for debounced 750ms transactional IndexedDB session checkpoint to complete
    await expect(page.locator('main')).toHaveAttribute('data-session-recovery', 'saved', { timeout: 5000 });

    // 5. Reload page — session is NOT auto-applied, recovery banner appears, Restore session recovers the added cue
    await page.reload();
    await page.waitForSelector('canvas');
    await expect(page.locator('.cue-list-row')).toHaveCount(initialCueCount);

    const sessionBanner = page.getByTestId('session-recovery-banner');
    await expect(sessionBanner).toBeVisible({ timeout: 5000 });
    await expect(sessionBanner).toContainText(`${initialCueCount + 1} cues`);
    await sessionBanner.getByRole('button', { name: 'Restore session' }).click();
    await expect(page.locator('.cue-list-row')).toHaveCount(initialCueCount + 1);
    await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');

    // 6. Editor Enter triggers GO cleanly when no button/input has focus
    await page.evaluate(() => document.activeElement?.blur?.());
    const activeBefore = await page.locator('.cue-list-row[aria-pressed="true"]').first().textContent();
    await page.keyboard.press('Enter');
    await expect.poll(async () => page.locator('.cue-list-row[aria-pressed="true"]').first().textContent()).not.toBe(activeBefore);

    // Clean up local session recovery after test
    await page.evaluate(async () => {
      await new Promise((resolve) => {
        const req = indexedDB.deleteDatabase('stageforge-session-recovery-v1');
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      });
    });

    expect(errors).toEqual([]);
  });
});
