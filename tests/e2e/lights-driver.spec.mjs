import { expect, test } from '@playwright/test';

test('lights driver chip shows Auto-LD vs manual, keeps Auto-LD on rename, and resumes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.getByTestId('mode-rail-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await page.getByTestId('easy-kit-club').click();

  const easyChip = page.getByTestId('easy-lights-driver');
  await expect(easyChip).toBeVisible();

  if ((await easyChip.getAttribute('data-auto')) === 'false') {
    await easyChip.click();
  }
  await expect(easyChip).toHaveAttribute('data-auto', 'true');
  await expect(easyChip).toContainText('Lights follow the music');

  // Naming the stage keeps Auto-LD running
  const nameInput = page.getByTestId('easy-name');
  await nameInput.fill('DJ ANNA');
  await nameInput.press('Enter');
  await expect(easyChip).toHaveAttribute('data-auto', 'true');
  await expect.poll(async () => page.evaluate(() => window.stageforgeProbe.showStateSummary().tourText)).toBe('DJ ANNA');

  // Capture desktop screenshot with the Easy Build lights-driver chip visible
  await page.screenshot({ path: test.info().outputPath('sprint122-chip-auto-1280.png') });

  // Changing mood or haze in Easy Build keeps Auto-LD running
  await page.getByTestId('easy-mood-1').click();
  await expect(easyChip).toHaveAttribute('data-auto', 'true');
  await expect.poll(async () => page.evaluate(() => window.stageforgeProbe.showStateSummary().primaryColor)).toBe('#38ecc1');

  const hazeSlider = page.getByTestId('easy-haze');
  await hazeSlider.fill('0.7');
  await page.waitForTimeout(1000);
  await expect(easyChip).toHaveAttribute('data-auto', 'true');
  await expect(hazeSlider).toHaveValue('0.7');

  // Taking over via Auto-LD in the Pro tools menu gives Manual lights · Resume
  await page.getByTestId('pro-tools-toggle').click();
  await page.getByRole('button', { name: 'Auto-LD', exact: true }).click();
  await expect(easyChip).toHaveAttribute('data-auto', 'false');
  await expect(easyChip).toContainText('Manual lights · Resume');

  // Clicking Resume hands lights back to the music
  await easyChip.click();
  await expect(easyChip).toHaveAttribute('data-auto', 'true');
});

test('phone Easy Build sheet fits lights driver chip with zero horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.getByTestId('mode-rail-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await page.getByTestId('easy-kit-club').click();

  await expect(page.getByTestId('easy-lights-driver')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
