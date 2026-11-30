import { expect, test } from '@playwright/test';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function open(page) {
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.rig)).toBe('function');
  // Phones open on a bare stage with Play demo and Show desk; the controllers live on the desk.
  const showDesk = button(page, 'Show desk');
  if (await showDesk.isVisible()) await showDesk.click();
}

/** Whether an element takes no visible space (hidden, or clipped down to a screen-reader-only box). */
const visuallyGone = locator => locator.evaluate(element => {
  const rect = element.getBoundingClientRect();
  return getComputedStyle(element).display === 'none' || rect.width <= 1 || rect.height <= 1;
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('controller chips stay small until a controller connects, and the desk still offers Connect now', async ({ page }) => {
    await open(page);
    const toggle = button(page, 'APC40 performance');
    await expect(toggle).toBeVisible();
    // On screen the button is a small pads icon; its full name stays for screen readers.
    expect(await visuallyGone(toggle.locator('.apc-toggle-label'))).toBe(true);
    await expect(page.getByRole('status', { name: 'Controller connection' })).toBeHidden();
    await expect(button(page, 'Connect now')).toBeHidden();

    // The Xbox controller guide keeps its icon and drops its label while nothing is connected.
    const guide = page.getByLabel('Xbox controller guide', { exact: true });
    await expect(guide).toBeVisible();
    expect(await visuallyGone(guide.locator('span'))).toBe(true);

    // While the demo plays, its progress card sits between the two icons without covering either.
    await button(page, 'Play demo').click();
    const progress = page.locator('.demo-progress');
    await expect(progress).toBeVisible({ timeout: 20_000 });
    const overlaps = async (a, b) => {
      const [p, q] = [await a.boundingBox(), await b.boundingBox()];
      return p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;
    };
    expect(await overlaps(progress, toggle)).toBe(false);
    expect(await overlaps(progress, guide)).toBe(false);
    await button(page, 'Pause').click();

    await toggle.click();
    const desk = page.locator('.apc-desk');
    await expect(desk.getByRole('status', { name: 'Controller connection' })).toHaveText('No controller connected');
    await expect(button(desk, 'Connect now')).toBeVisible();
  });
});

test('a browser without Web MIDI says so instead of offering a Connect now that cannot work', async ({ page }) => {
  await page.addInitScript(() => { delete Navigator.prototype.requestMIDIAccess; });
  await open(page);
  // Closed, the desk shows only its button: there is nothing to connect.
  await expect(button(page, 'APC40 performance')).toBeVisible();
  await expect(page.getByRole('status', { name: 'Controller connection' })).toBeHidden();

  await button(page, 'APC40 performance').click();
  const desk = page.locator('.apc-desk');
  await expect(desk.getByRole('status', { name: 'Controller connection' })).toHaveText('No MIDI in this browser');
  await expect(button(desk, 'Connect now')).toHaveCount(0);
  await desk.getByText('MIDI controller connection', { exact: true }).click();
  await expect(desk.getByText(/This browser has no Web MIDI/)).toBeVisible();
  await expect(button(desk, 'Enable MIDI access')).toBeDisabled();
});

test('a desktop browser with Web MIDI keeps the connection chip in view', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('status', { name: 'Controller connection' })).toHaveText('No controller connected');
  await expect(button(page, 'Connect now')).toBeVisible();
  expect(await visuallyGone(button(page, 'APC40 performance').locator('.apc-toggle-label'))).toBe(false);
});
