import { expect, test } from '@playwright/test';

const pollOptions = { timeout: 30_000 };

test('the big green start button opens Detroit Act 1 and plays', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const startPanel = page.getByTestId('start-panel');
  await expect(startPanel).toBeVisible({ timeout: 15_000 });
  const door = startPanel.getByTestId('start-main-door');
  await expect(door).toBeEnabled();
  await expect(door).toContainText('Start the show');
  await door.click();

  await expect(startPanel).toBeHidden(pollOptions);
  const concertBar = page.getByTestId('studio-concert-bar');
  await expect(concertBar).toBeVisible(pollOptions);
  await expect(concertBar).toContainText('Act 1/7');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible(pollOptions);
});
