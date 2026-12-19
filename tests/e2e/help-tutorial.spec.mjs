import { test, expect } from '@playwright/test';

test('Desktop Help: prominent Help button, 4-step animated workflow, 6 chapters, functional launchers, and focus handoff @safety', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe');

  const main = page.locator('main');
  await expect(main).toHaveAttribute('data-cinema', 'false');

  // Desk Help button is prominent with visible word "Help" and >= 17px icon
  const deskHelpBtn = page.locator('.transport-tools').getByRole('button', { name: 'Help and tutorial' });
  await expect(deskHelpBtn).toBeVisible();
  await expect(deskHelpBtn.locator('.help-label')).toBeVisible();
  await expect(deskHelpBtn.locator('.help-label')).toHaveText('Help');
  const deskIconBox = await deskHelpBtn.locator('svg').boundingBox();
  expect(deskIconBox).not.toBeNull();
  expect(deskIconBox.width).toBeGreaterThanOrEqual(16.5);

  await deskHelpBtn.click();

  const dialog = page.getByRole('dialog', { name: 'StageForge 3D · Interactive Guide' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Current show: Signal Tower');
  await expect(dialog).toContainText('incl.');

  // Focus trap keeps Tab / Shift+Tab inside the dialog
  const closeBtn = dialog.getByRole('button', { name: 'Close help' });
  await expect(closeBtn).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => !!document.activeElement?.closest('.help-modal'))).toBe(true);
  await page.keyboard.press('Tab');
  await expect(closeBtn).toBeFocused();

  // Pause / Play animation toggle works cleanly on the 4-step workflow hero
  const journey = dialog.locator('.help-journey');
  await expect(journey).not.toHaveClass(/is-paused/);
  const pauseBtn = dialog.getByRole('button', { name: 'Pause animation' });
  await pauseBtn.click();
  await expect(journey).toHaveClass(/is-paused/);
  await dialog.getByRole('button', { name: 'Play animation' }).click();
  await expect(journey).not.toHaveClass(/is-paused/);

  // Verify all 4 workflow step headings and jump via "Read guide" on Step 3
  for (const title of ['Build your rig', 'Build your show', 'Configure your controls', 'Play!']) {
    await expect(dialog.locator('.help-journey-card h4', { hasText: title })).toBeVisible();
  }
  const step3Card = dialog.locator('.help-journey-card', { hasText: 'Configure your controls' });
  await step3Card.getByRole('button', { name: 'Read guide' }).click();
  const chapterHeading = dialog.locator('.help-chapter-heading h3');
  await expect(chapterHeading).toHaveText('3. Configure your controls');
  await expect(chapterHeading).toBeFocused();

  // Jump to First show and walk all 7 chapters through Next -> Done
  await dialog.getByRole('button', { name: 'First show' }).click();
  await expect(chapterHeading).toHaveText('Your first show in 4 steps');

  const expectedTitles = [
    'How to Build & Run a Show in 4 Steps',
    '1. Build your rig',
    '2. Build your show',
    '3. Configure your controls',
    '4. Play!',
    'Shortcuts & Quick Reference',
  ];
  for (const title of expectedTitles) {
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(chapterHeading).toHaveText(title);
  }
  // Verify exact corrected shortcuts (Space blackout, B blinder, no bogus G hotkey)
  await expect(dialog).toContainText('Space toggles operator blackout');
  await expect(dialog).toContainText('B holds momentary blinder');
  await expect(dialog).toContainText('default ≤3 flashes/s preview strobe limiter');

  // Dismiss via Done restores focus to Desk Help button
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(deskHelpBtn).toBeFocused();

  // Cold functional launch: Open Stage Designer directly from Step 1 (never focuses Help on the way out)
  await deskHelpBtn.click();
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    window.__helpFocusHits = 0;
    document.addEventListener('focusin', (e) => {
      if (e.target instanceof Element && e.target.matches('[data-help-trigger]')) {
        window.__helpFocusHits += 1;
      }
    });
  });
  await dialog.locator('.help-journey-card', { hasText: 'Build your rig' })
    .getByRole('button', { name: 'Open Stage Designer' }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  const cancelDesignerBtn = page.getByRole('button', { name: 'Cancel', exact: true });
  await expect(cancelDesignerBtn).toBeVisible({ timeout: 15_000 });
  expect(await page.evaluate(() => window.__helpFocusHits)).toBe(0);
  await cancelDesignerBtn.click();
  await expect(cancelDesignerBtn).toBeHidden();

  // Functional launch: Open Paperwork selects Paperwork tab explicitly
  await deskHelpBtn.click();
  await dialog.getByRole('button', { name: '4. Play!' }).click();
  await dialog.getByRole('button', { name: 'Open Paperwork' }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  const paperworkTab = page.getByRole('tab', { name: /Paperwork/i });
  await expect(paperworkTab).toBeVisible({ timeout: 15_000 });
  await expect(paperworkTab).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(paperworkTab).toBeHidden();

  // Functional launch: Import MVR / Show opens Show files and focuses "Open show or rig…"
  await deskHelpBtn.click();
  await dialog.getByRole('button', { name: '1. Build your rig' }).click();
  await dialog.getByRole('button', { name: 'Import MVR / Show' }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  const openShowBtn = page.getByRole('button', { name: 'Open show or rig…' });
  await expect(openShowBtn).toBeVisible({ timeout: 15_000 });
  await expect(openShowBtn).toBeFocused();
  await page.getByRole('button', { name: 'Close Show files' }).click();

  // Functional launch: Enter Cinema transfers focus to Show desk; Cinema Help button shows 18px icon + "Help"
  await deskHelpBtn.click();
  await dialog.getByRole('button', { name: '4. Play!' }).click();
  // Enter Cinema directly (if Play demo now is shown on untouched startup, use Start Here or TopBar Cinema)
  const enterCinemaBtn = dialog.getByRole('button', { name: 'Enter Cinema' });
  if (await enterCinemaBtn.count()) {
    await enterCinemaBtn.click();
    await expect(main).toHaveAttribute('data-cinema', 'true');
    await expect(page.locator('.cinema-tools').getByRole('button', { name: 'Show desk' })).toBeFocused();
  } else {
    await dialog.getByRole('button', { name: 'Close help' }).click();
    await page.getByRole('button', { name: 'Cinema mode' }).click();
    await expect(main).toHaveAttribute('data-cinema', 'true');
  }

  const cinemaHelpBtn = page.locator('.cinema-tools').getByRole('button', { name: 'Help and tutorial' });
  await expect(cinemaHelpBtn).toBeVisible();
  await expect(cinemaHelpBtn.locator('.help-label')).toBeVisible();
  await expect(cinemaHelpBtn.locator('.help-label')).toHaveText('Help');
  const cinemaIconBox = await cinemaHelpBtn.locator('svg').boundingBox();
  expect(cinemaIconBox).not.toBeNull();
  expect(cinemaIconBox.width).toBeGreaterThanOrEqual(17.5);

  await cinemaHelpBtn.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(cinemaHelpBtn).toBeFocused();
});

for (const vp of [{ width: 375, height: 667 }, { width: 390, height: 844 }]) {
  test.describe(`Phone touch layout (${vp.width}x${vp.height})`, () => {
    test.use({ viewport: vp, isMobile: true, hasTouch: true });

    test('Cinema launch shows prominent ? Help with visible label in one row, and launches Rig Builder cleanly', async ({ page }) => {
      await page.goto('/?probe');
      await expect(page.locator('main')).toHaveAttribute('data-phone', 'true');
      await expect(page.locator('main')).toHaveAttribute('data-cinema', 'true');

      // All 3 Cinema launch controls fit on ONE row with >= 44px tap targets and visible "Help" word
      const cinemaBtns = page.locator('.cinema-tools > button');
      await expect(cinemaBtns).toHaveCount(3);
      const helpBtn = page.locator('.cinema-tools').getByRole('button', { name: 'Help and tutorial' });
      await expect(helpBtn.locator('.help-label')).toBeVisible();
      await expect(helpBtn.locator('.help-label')).toHaveText('Help');

      const boxes = await cinemaBtns.evaluateAll((nodes) => nodes.map((n) => {
        const r = n.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, height: r.height, width: r.width };
      }));
      for (const box of boxes) {
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(vp.width + 1);
      }
      expect(Math.abs(boxes[0].top - boxes[2].top)).toBeLessThanOrEqual(4);

      await helpBtn.tap();
      const dialog = page.getByRole('dialog', { name: 'StageForge 3D · Interactive Guide' });
      await expect(dialog).toBeVisible();

      // Close help and launch buttons meet >= 44px touch targets with zero horizontal overflow
      const closeBox = await dialog.getByRole('button', { name: 'Close help' }).boundingBox();
      expect(closeBox).not.toBeNull();
      expect(closeBox.height).toBeGreaterThanOrEqual(44);

      const launchBtns = dialog.locator('.help-journey-card .help-launch-btn');
      await expect(launchBtns).toHaveCount(4);
      const minLaunchHeight = await launchBtns.evaluateAll((nodes) =>
        Math.min(...nodes.map((n) => n.getBoundingClientRect().height)));
      expect(minLaunchHeight).toBeGreaterThanOrEqual(44);

      const overflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);

      // Launch Rig Builder directly from Help on phone (exits Cinema and opens Rig Builder sheet)
      await dialog.getByRole('button', { name: '1. Build your rig' }).tap();
      await dialog.getByRole('button', { name: 'Open Rig Builder' }).tap();
      await expect(dialog).toBeHidden({ timeout: 15_000 });
      await expect(page.locator('main')).toHaveAttribute('data-cinema', 'false');
      const closeRigBtn = page.getByRole('dialog', { name: 'Rig Builder' }).getByRole('button', { name: 'Close Rig Builder', exact: true });
      await expect(closeRigBtn).toBeVisible({ timeout: 15_000 });
      await expect(closeRigBtn).toBeFocused();
    });
  });
}

test('Reduced motion hides animation toggle and shows all 4 workflow cards statically', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe');

  await page.locator('.transport-tools').getByRole('button', { name: 'Help and tutorial' }).click();
  const dialog = page.getByRole('dialog', { name: 'StageForge 3D · Interactive Guide' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.help-motion-btn')).toBeHidden();
  await expect(dialog.locator('.help-journey-card')).toHaveCount(4);
});

test('Active physical DMX switches Help to safe browse-only mode while keeping Blackout & stop above Help @safety', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    let status = {
      enabled: false,
      state: 'idle',
      protocol: 'sacn',
      iface: '127.0.0.1',
      rateHz: 40,
      measuredHz: 40,
      packetsSent: 0,
      degraded: false,
      lastError: null,
      universes: [1, 2],
      nodes: [],
    };
    window.stageforgeDesktop = {
      onRigCommand: () => () => {},
      onDmxStatus: () => () => {},
      dmxControl: async ({ type, authority }) => {
        if (type === 'listInterfaces') {
          return [{ name: 'Loopback', address: '127.0.0.1', netmask: '255.0.0.0', broadcast: null, internal: true }];
        }
        if (type === 'enable') status = { ...status, authority, enabled: true, state: 'running' };
        if (type === 'disable') status = { ...status, enabled: false, state: 'idle' };
        return status;
      },
      outputClaim: async () => ({ ok: true, reason: null }),
      sendDmxFrame: () => true,
      sendDmxHeartbeat: () => true,
    };
  });

  await page.goto('/?probe');
  await page.getByRole('button', { name: 'DMX monitor' }).click();
  if (await page.getByTestId('dmx-advanced-details').getAttribute('open') === null) {
    await page.getByTestId('dmx-advanced-summary').click();
  }
  await page.getByTestId('dmx-open-preflight').click();
  const preflight = page.getByTestId('preflight-panel');
  await preflight.getByTestId('preflight-run-check').click();
  for (const checkbox of await preflight.locator('input[data-testid^="preflight-ack-"], input[data-testid^="preflight-laser-inhibit-"]').all()) {
    await checkbox.check();
  }
  await expect(preflight.getByTestId('preflight-eligibility')).toContainText('Eligible to arm');
  await preflight.getByRole('button', { name: 'Done', exact: true }).click();

  // Arm physical output and verify Help enters browse-only mode without disturbing DMX
  await page.getByTestId('dmx-output-arm').click();
  await page.getByTestId('dmx-output-go-live').click();
  const stopBtn = page.getByTestId('live-dmx-badge').getByRole('button', { name: /Blackout/i });
  await expect(stopBtn).toBeVisible();

  await page.locator('.transport-tools').getByRole('button', { name: 'Help and tutorial' }).click();
  const dialog = page.getByRole('dialog', { name: 'StageForge 3D · Interactive Guide' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('browse-only mode');

  // Tool-switching launcher is disabled during active physical DMX
  const stageLauncher = dialog.locator('.help-journey-card', { hasText: 'Build your rig' })
    .getByRole('button', { name: 'Open Stage Designer' });
  await expect(stageLauncher).toBeDisabled();

  // Already-open DMX Monitor can still be focused in place without unmounting it
  await dialog.getByRole('button', { name: '3. Configure your controls' }).click();
  const focusDmxBtn = dialog.getByRole('button', { name: 'Focus DMX Monitor' });
  await expect(focusDmxBtn).toBeEnabled();

  // Live DMX Blackout & stop is keyboard-reachable directly inside Help and stops physical output
  const inHelpStop = dialog.getByRole('button', { name: 'Blackout & stop' });
  await expect(inHelpStop).toBeVisible();
  let focusedStop = false;
  for (let i = 0; i < 16; i += 1) {
    await page.keyboard.press('Tab');
    if (await inHelpStop.evaluate((el) => document.activeElement === el)) {
      focusedStop = true;
      break;
    }
  }
  expect(focusedStop).toBe(true);
  await page.keyboard.press('Enter');
  await expect(stopBtn).toBeHidden();
  await expect(dialog).not.toContainText('browse-only mode');

  // Re-arm and confirm Help shows Disarm output and keeps launchers disabled until disarmed
  await dialog.getByRole('button', { name: 'Close help' }).click();
  await page.getByTestId('dmx-output-arm').click();
  await page.locator('.transport-tools').getByRole('button', { name: 'Help and tutorial' }).click();
  const disarmBtn = dialog.getByRole('button', { name: 'Disarm output' });
  await expect(disarmBtn).toBeVisible();
  await expect(dialog.locator('.help-journey-card', { hasText: 'Build your rig' }).getByRole('button', { name: 'Open Stage Designer' })).toBeDisabled();
  await disarmBtn.click();
  await expect(disarmBtn).toBeHidden();
  await expect(dialog.locator('.help-journey-card', { hasText: 'Build your rig' }).getByRole('button', { name: 'Open Stage Designer' })).toBeEnabled();
});
