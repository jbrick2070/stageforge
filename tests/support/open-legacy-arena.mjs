import { expect } from '@playwright/test';

export async function openLegacyArena(page) {
  const showDesk = page.getByRole('button', { name: 'Show desk', exact: true });
  if (await showDesk.isVisible()) await showDesk.click();
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  await page.getByRole('button', { name: /Arena World Tour Rig/ }).click();
  await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Arena World Tour Rig');
}
