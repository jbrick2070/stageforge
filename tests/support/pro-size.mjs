import { expect } from '@playwright/test';

export async function withProSize(page, run) {
  const main = page.locator('main');
  await expect(main).toHaveAttribute('data-phone', /^(true|false)$/);
  if ((await main.getAttribute('data-phone')) !== 'true') {
    return run();
  }
  const previous = page.viewportSize();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(main).toHaveAttribute('data-phone', 'false');
  try {
    return await run();
  } finally {
    if (previous) {
      await page.setViewportSize(previous);
      await expect(main).toHaveAttribute('data-phone', 'true');
    }
  }
}
