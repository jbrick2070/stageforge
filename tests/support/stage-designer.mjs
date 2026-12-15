import { expect } from '@playwright/test';

export async function openDesk(page, url = '/?probe&no-sw') {
  await page.goto(url);
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.linkedViewDiagnostics)).toBe('function');
  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  const stageBtn = page.getByRole('button', { name: 'Design stage', exact: true });
  await expect(showDesk.or(stageBtn).filter({ visible: true }).first()).toBeVisible();
  if (!(await stageBtn.isVisible())) await showDesk.click();
  expect(await page.evaluate(() => ({
    live: window.stageforgeProbe.dmxLive(),
    armed: window.stageforgeProbe.dmxArmed(),
  }))).toEqual({ live: false, armed: false });
}

export async function openDesigner(page) {
  await page.getByRole('button', { name: 'Design stage', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Stage designer' });
  await expect(dialog).toBeVisible();
  return dialog;
}
