import { expect } from '@playwright/test';

export async function openLegacyArena(page) {
  const showDesk = page.getByRole('button', { name: 'Show desk', exact: true });
  const rigBuilder = page.getByRole('button', { name: 'Rig builder', exact: true });
  await expect(showDesk.or(rigBuilder)).toBeVisible({ timeout: 30_000 });
  if (await showDesk.isVisible()) await showDesk.click();
  await rigBuilder.click();
  await page.getByRole('button', { name: /Arena World Tour Rig/ }).click();
  await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Arena World Tour Rig');
}
