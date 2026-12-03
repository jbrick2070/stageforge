import { expect, test } from '@playwright/test';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function open(page) {
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.rig)).toBe('function');
  // Phones open on a bare stage with Play demo and Show desk; the controllers live on the desk.
  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  if (await showDesk.isVisible()) await showDesk.click();
}

/** Whether an element takes no visible space (hidden, or clipped down to a screen-reader-only box). */
const visuallyGone = locator => locator.evaluate(element => {
  const rect = element.getBoundingClientRect();
  return getComputedStyle(element).display === 'none' || rect.width <= 1 || rect.height <= 1;
});

async function expectProgressClear(page, ...controls) {
  const progress = page.locator('.demo-progress');
  await expect(progress).toBeVisible({ timeout: 20_000 });
  const card = await progress.boundingBox();
  const stage = await page.locator('.stage-viewport').boundingBox();
  expect(Math.abs(card.x + card.width / 2 - (stage.x + stage.width / 2))).toBeLessThan(1);
  for (const control of controls) {
    await expect(control).toBeVisible();
    const chip = await control.boundingBox();
    expect(card.x < chip.x + chip.width && chip.x < card.x + card.width
      && card.y < chip.y + chip.height && chip.y < card.y + card.height).toBe(false);
  }
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true });

  test('controller chips stay small until a controller connects, and the desk still offers Connect now', async ({ page }) => {
    await open(page);
    const toggle = button(page, 'Show desk');
    await expect(toggle).toBeVisible();
    // On screen the button is a small pads icon; its full name stays for screen readers.
    expect(await visuallyGone(toggle.locator('.apc-toggle-label'))).toBe(true);
    await expect(page.getByRole('status', { name: 'Controller connection' })).toBeHidden();
    await expect(button(page, 'Connect now')).toBeHidden();

    // The game controller guide keeps its icon and drops its label while nothing is connected.
    const guide = page.getByLabel('Game controller guide', { exact: true });
    await expect(guide).toBeVisible();
    expect(await visuallyGone(guide.locator('span'))).toBe(true);

    // While the demo plays, its progress card stays centred and clear of the icons.
    await button(page, 'Play demo').click();
    await expectProgressClear(page, toggle, guide);
    await toggle.click();
    const desk = page.locator('.apc-desk');
    await expectProgressClear(page, button(desk, 'Hide desk'), guide);
    await button(page, 'Pause').click();
    await expect(desk.getByRole('status', { name: 'Controller connection' })).toHaveText('No controller connected');
    await expect(button(desk, 'Connect now')).toBeVisible();
  });

  test('connected controller chips stay clear of demo progress', async ({ page }) => {
    await page.addInitScript(() => {
      const input = Object.assign(new EventTarget(), {
        id: 'test-midi', name: 'Test MIDI Controller', state: 'connected',
        open: async () => {}, close: async () => {},
      });
      const access = Object.assign(new EventTarget(), {
        inputs: new Map([[input.id, input]]), outputs: new Map(), sysexEnabled: false,
      });
      navigator.requestMIDIAccess = async () => access;
      window.unplugTestController = () => {
        input.state = 'disconnected';
        access.dispatchEvent(new Event('statechange'));
      };
      navigator.getGamepads = () => [{
        id: 'Test Gamepad', index: 0, connected: true, mapping: 'standard', buttons: [], axes: [],
      }];
    });
    await open(page);
    const toggle = button(page, 'Show desk');
    await toggle.click();
    await button(page, 'Connect now').click();
    await expect(page.locator('.apc-desk .apc-link')).toHaveAttribute('data-link', 'controller');
    await button(page, 'Hide desk').click();
    const guide = page.getByLabel('Game controller guide', { exact: true });
    await expect(guide).toHaveAttribute('data-connected', 'true');
    await expect(guide.getByText('Controller', { exact: true })).toBeVisible();
    await button(page, 'Play demo').click();
    const midiChip = page.locator('.apc-bar .apc-link[data-link="controller"]');
    await expectProgressClear(page, toggle, midiChip, guide);
    const connectedChip = await midiChip.boundingBox();
    expect(connectedChip.x + connectedChip.width).toBeLessThanOrEqual((await guide.boundingBox()).x);
    await page.evaluate(() => window.unplugTestController());
    const status = page.getByRole('status', { name: 'Controller connection' });
    await expect(status).toBeVisible();
    await expect(status).toHaveText('Controller disconnected');
    await expect(page.getByText('Select Connect now to bind again.')).toBeVisible();
    const lostChip = page.locator('.apc-bar .apc-link[data-link="controller-lost"]');
    await expectProgressClear(page, toggle, lostChip, guide);
    const chip = await lostChip.boundingBox();
    const gamepad = await guide.boundingBox();
    expect(chip.x + chip.width).toBeLessThanOrEqual(gamepad.x);
    await button(page, 'Connect now').click();
    await expect(status).toBeHidden();
  });
});

test('a browser without Web MIDI says so instead of offering a Connect now that cannot work', async ({ page }) => {
  await page.addInitScript(() => { delete Navigator.prototype.requestMIDIAccess; });
  await open(page);
  // Closed, the desk shows only its button: there is nothing to connect.
  await expect(button(page, 'Show desk')).toBeVisible();
  await expect(page.getByRole('status', { name: 'Controller connection' })).toBeHidden();

  await button(page, 'Show desk').click();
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
  expect(await visuallyGone(button(page, 'Show desk').locator('.apc-toggle-label'))).toBe(false);
});

test.describe('on a landscape phone wider than 820px', () => {
  test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });

  test('controller chips stay compact and clear of demo progress', async ({ page }) => {
    await open(page);
    const toggle = button(page, 'Show desk');
    const guide = page.getByLabel('Game controller guide', { exact: true });
    expect(await visuallyGone(toggle.locator('.apc-toggle-label'))).toBe(true);
    expect(await visuallyGone(guide.locator('span'))).toBe(true);
    await expect(page.locator('.apc-bar .apc-link[data-link="off"]')).toBeHidden();
    // A later generic transport rule must not override the icon padding.
    await page.addStyleTag({ content: '.transport-btn { padding-inline: 10px; }' });
    await expect(toggle).toHaveCSS('padding-inline-start', '7px');
    await button(page, 'Play demo').click();
    await expectProgressClear(page, toggle, guide);
  });
});

test('the desktop MIDI connection chip stays clear of demo progress at split-screen widths', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await open(page);
  const midiChip = page.locator('.apc-bar .apc-link[data-link="off"]');
  await expect(button(midiChip, 'Connect now')).toBeVisible();
  await button(page, 'Play demo').click();
  await expectProgressClear(page, midiChip);
});

test('an insecure page explains the HTTPS requirement for Web MIDI', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'isSecureContext', { value: false });
    delete Navigator.prototype.requestMIDIAccess;
  });
  await open(page);
  await button(page, 'Show desk').click();
  const desk = page.locator('.apc-desk');
  await expect(desk.getByRole('status', { name: 'Controller connection' })).toHaveText('MIDI requires HTTPS');
  await expect(button(desk, 'Connect now')).toHaveCount(0);
  await desk.getByText('MIDI controller connection', { exact: true }).click();
  await expect(desk.getByText(/Web MIDI requires a secure connection/)).toBeVisible();
  await expect(button(desk, 'Enable MIDI access')).toBeDisabled();
});
