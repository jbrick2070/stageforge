import { expect, test } from '@playwright/test';

const helpButton = page => page.getByRole('button', { name: 'Help and tutorial', exact: true });

test('Help icon opens the 8-chapter illustrated tutorial with animated overview, focus trap, and Cinema access on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.rig)).toBe('function');

  // Desktop opens on the full desk with the Help icon at the end of the Top Bar.
  await expect(page.locator('main')).toHaveAttribute('data-cinema', 'false');
  await expect(helpButton(page)).toBeVisible();
  await helpButton(page).click();

  const dialog = page.getByRole('dialog', { name: 'StageForge 3D · Illustrated Guide' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { level: 3, name: 'Full Capabilities & Signal Flow Overview' })).toBeVisible();

  // Focus trap: Shift+Tab from Close wraps to the last button inside the dialog rather than leaking to the desk.
  await expect(dialog.getByRole('button', { name: 'Close help', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Next', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Close help', exact: true })).toBeFocused();

  // Pause/play animation toggle works cleanly.
  const pauseAnim = dialog.getByRole('button', { name: 'Pause animation', exact: true });
  await expect(pauseAnim).toBeVisible();
  await pauseAnim.click();
  await expect(dialog.getByRole('button', { name: 'Play animation', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Play animation', exact: true }).click();

  // Clicking or keyboard-activating an interactive overview card jumps to its chapter and moves focus to the heading.
  const midiCard = dialog.getByRole('button', { name: /APC40 · MIDI · Gamepad/ });
  await midiCard.focus();
  await page.keyboard.press('Enter');
  const ch5Heading = dialog.getByRole('heading', { level: 3, name: 'APC40 mkII, Web MIDI, Resolume & Gamepads' });
  await expect(ch5Heading).toBeVisible();
  await expect(ch5Heading).toBeFocused();

  // Return to Chapter 1 and step through all 8 illustrated chapters.
  await dialog.getByRole('button', { name: '1. Full Overview', exact: true }).click();
  for (let i = 1; i <= 8; i++) {
    await expect(dialog.getByText(`Chapter ${i} of 8`, { exact: true })).toBeVisible();
    const figBox = await dialog.locator('figure.help-figure').boundingBox();
    expect(figBox).not.toBeNull();
    expect(figBox.width).toBeGreaterThan(240);
    expect(figBox.height).toBeGreaterThan(120);
    if (i < 8) {
      await dialog.getByRole('button', { name: 'Next', exact: true }).click();
    }
  }

  // Primary Done button has high contrast and closes cleanly.
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(helpButton(page)).toBeFocused();

  // Enter Cinema mode and verify Help is available directly next to Show desk, closing on Escape.
  await page.getByRole('button', { name: 'Cinema mode', exact: true }).click();
  await expect(page.locator('main')).toHaveAttribute('data-cinema', 'true');
  await expect(helpButton(page)).toBeVisible();
  await helpButton(page).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(helpButton(page)).toBeFocused();
});

for (const viewport of [{ width: 375, height: 667 }, { width: 390, height: 844 }]) {
  test.describe(`Phone touch layout (${viewport.width}x${viewport.height})`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });

    test('Help icon on launch and stacked overview cards hit 44px touch targets with zero overflow', async ({ page }) => {
      await page.goto('/?probe');
      await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.rig)).toBe('function');

      // Phones open in Cinema mode with the ? Help icon immediately reachable.
      await expect(page.locator('main')).toHaveAttribute('data-cinema', 'true');
      const trigger = helpButton(page);
      await expect(trigger).toBeVisible();
      const triggerBox = await trigger.boundingBox();
      expect(triggerBox.height).toBeGreaterThanOrEqual(43.5);
      expect(triggerBox.x + triggerBox.width).toBeLessThanOrEqual(viewport.width + 0.5);

      await trigger.tap();
      const dialog = page.getByRole('dialog', { name: 'StageForge 3D · Illustrated Guide' });
      await expect(dialog).toBeVisible();

      // Header stays compact and Close button meets 44px touch target.
      const closeBox = await dialog.getByRole('button', { name: 'Close help', exact: true }).boundingBox();
      expect(closeBox.height).toBeGreaterThanOrEqual(43.5);
      expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(viewport.width + 0.5);

      // Interactive overview cards stack full-width at >= 44px height with zero horizontal overflow.
      const cardBox = await dialog.getByRole('button', { name: /Audio & Beat Grid/ }).boundingBox();
      expect(cardBox.height).toBeGreaterThanOrEqual(44);
      expect(cardBox.width).toBeGreaterThan(240);

      const overflow = await dialog.evaluate(el => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);

      // Jump straight to DMX chapter by tapping an overview card, then close.
      await dialog.getByRole('button', { name: /Art-Net & sACN RX/ }).tap();
      await expect(dialog.getByRole('heading', { level: 3, name: 'DMX Patch, Art-Net & sACN Console Preview' })).toBeVisible();
      await dialog.getByRole('button', { name: 'Close help', exact: true }).tap();
      await expect(dialog).toBeHidden();
    });
  });
}
