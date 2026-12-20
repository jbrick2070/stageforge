import { expect } from '@playwright/test';
import { withProSize } from './pro-size.mjs';

export async function openLegacyArena(page) {
  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  const rigBuilder = page.getByRole('button', { name: 'Rig builder', exact: true });
  await expect(showDesk.or(rigBuilder)).toBeVisible({ timeout: 30_000 });
  if (await showDesk.isVisible()) await showDesk.click();
  await withProSize(page, () => rigBuilder.click());
  await page.getByRole('button', { name: /Arena World Tour Rig/ }).click();
  await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Arena World Tour Rig');
}
