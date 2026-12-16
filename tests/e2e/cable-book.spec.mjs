import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test.describe.configure({ mode: 'parallel' });

async function openGearTab(page, tabName) {
  await page.getByRole('button', { name: 'Gear, cost and crew' }).click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('tab', { name: tabName }).click();
  return dialog;
}

async function closeGear(dialog) {
  await dialog.getByRole('button', { name: 'Close gear and production' }).click();
  await expect(dialog).toBeHidden();
}

async function downloadShowJson(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  const pending = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show JSON', exact: true }).click();
  const dl = await pending;
  const text = await readFile(await dl.path(), 'utf8');
  await files.getByRole('button', { name: 'Close Show files' }).click();
  return JSON.parse(text);
}

test('G1 cable book authors devices/ports/runs, disambiguates identical labels, warns on delete, reconnects on Undo, preserves powerReport watts, and stays read-only in Pitch Viewer', async ({ page }) => {
  await page.goto('/?probe');

  // 1. Capture baseline continuous power in Rigging & power before touching Cable Book.
  let dialog = await openGearTab(page, /Rigging & power/);
  const continuousLine = dialog.getByText(/Continuous:\s+[\d.]+\s+kW\s+\/\s+[\d.]+\s+kVA/);
  await expect(continuousLine).toBeVisible();
  const baselinePowerText = await continuousLine.textContent();

  // 2. Switch to Cable book tab and add two devices with IDENTICAL names + advisory loadWatts.
  await dialog.getByRole('tab', { name: /Cable book/ }).click();
  await expect(dialog.locator('[data-cable-book-sentinel="stageforge.cableBook.v1"]')).toBeVisible();
  await dialog.getByRole('button', { name: /Infrastructure & adapters/ }).click();

  await dialog.getByLabel('Device preset').selectOption('power_distro');
  await dialog.getByLabel('New device name').fill('Stage Distro');
  await dialog.getByRole('button', { name: 'Add device' }).click();

  await dialog.getByLabel('Device preset').selectOption('power_distro');
  await dialog.getByLabel('New device name').fill('Stage Distro');
  await dialog.getByRole('button', { name: 'Add device' }).click();

  const deviceCards = dialog.locator('[data-cable-device-id]');
  await expect(deviceCards).toHaveCount(2);
  const firstDeviceId = await deviceCards.nth(0).getAttribute('data-cable-device-id');
  const secondDeviceId = await deviceCards.nth(1).getAttribute('data-cable-device-id');
  expect(firstDeviceId).toBeTruthy();
  expect(secondDeviceId).toBeTruthy();
  expect(firstDeviceId).not.toBe(secondDeviceId);
  await expect(deviceCards.nth(0)).toContainText('Distinct as Stage Distro');
  await expect(deviceCards.nth(1)).toContainText('Distinct as Stage Distro');

  // Enter large advisory loadWatts on device 1 (must NEVER alter Rigging & power totals).
  const loadInput = deviceCards.nth(0).getByLabel('Stage Distro advisory load watts');
  await loadInput.fill('24000');
  await loadInput.blur();

  // Also add an adapter preset to verify explicit internal routing renders cleanly.
  await dialog.getByLabel('Device preset').selectOption('adapter_xlr5_xlr3');
  await dialog.getByRole('button', { name: 'Add device' }).click();
  await expect(deviceCards).toHaveCount(3);
  await expect(deviceCards.nth(2)).toContainText('in-5p → out-3p');

  // 3. Create a cable run from Device #1 to an installed rig fixture (auto-assigns durable fixture UUID).
  await dialog.getByRole('button', { name: /Cable runs/ }).click();
  await dialog.getByLabel('New run label').fill('Front Power Home Run');
  await dialog.getByLabel('From target').selectOption(`device:${firstDeviceId}`);
  await dialog.getByLabel('From port').selectOption('out-1');
  const toTargetSelect = dialog.getByLabel('To target');
  const firstFixtureOptionValue = await toTargetSelect.locator('option').evaluateAll((opts) => {
    const match = opts.find((o) => o.value.startsWith('fixture:'));
    return match ? match.value : '';
  });
  expect(firstFixtureOptionValue).toBeTruthy();
  await toTargetSelect.selectOption(firstFixtureOptionValue);
  await dialog.getByLabel('To port').selectOption('power-in');
  await dialog.getByRole('button', { name: 'Add cable run' }).click();

  const runCards = dialog.locator('[data-cable-run-id]');
  await expect(runCards).toHaveCount(1);
  await expect(dialog.getByText('0 dangling')).toBeVisible();

  // 4. Verify Rigging & power totals are completely unchanged (0 double-counting).
  await dialog.getByRole('tab', { name: /Rigging & power/ }).click();
  await expect(dialog.getByText(/Continuous:\s+[\d.]+\s+kW\s+\/\s+[\d.]+\s+kVA/)).toHaveText(baselinePowerText);

  // 5. Rename & move Device #1 -> verify cable run stays connected without breaking!
  await dialog.getByRole('tab', { name: /Cable book/ }).click();
  await dialog.getByRole('button', { name: /Infrastructure & adapters/ }).click();
  const card1 = dialog.locator(`[data-cable-device-id="${firstDeviceId}"]`);
  const nameInput = card1.getByLabel(`Device name ${firstDeviceId.slice(0, 8)}`);
  await nameInput.fill('SL Power Distro');
  await nameInput.blur();
  const posXInput = card1.getByLabel('SL Power Distro position x');
  await posXInput.fill('-9.5');
  await posXInput.blur();

  await dialog.getByRole('button', { name: /Cable runs/ }).click();
  await expect(dialog.getByText('0 dangling')).toBeVisible();
  await expect(runCards.first()).toContainText('SL Power Distro');
  await expect(runCards.first()).toContainText('(-9.50, 0.60, -3.00) m');

  // 6. Delete Device #1 -> observe visible DANGLING ENDPOINT warning!
  await dialog.getByRole('button', { name: /Infrastructure & adapters/ }).click();
  await dialog.locator(`[data-cable-device-id="${firstDeviceId}"]`).getByRole('button', { name: 'Delete device SL Power Distro' }).click();
  await dialog.getByRole('button', { name: /Cable runs/ }).click();
  await expect(dialog.locator('[data-cable-dangling-summary="1"]')).toBeVisible();
  await expect(dialog.locator('[data-cable-dangling="target"]')).toBeVisible();
  await expect(dialog.locator('[data-cable-dangling="target"]')).toContainText('SL Power Distro');

  // 7. Close Gear, press Ctrl+Z (D2 Undo), reopen Gear -> verify reconnection to exact original durable ID!
  await closeGear(dialog);
  await page.keyboard.press('Control+z');
  dialog = await openGearTab(page, /Cable book/);
  await expect(dialog.getByText('0 dangling')).toBeVisible();
  await expect(dialog.locator('[data-cable-dangling="target"]')).toHaveCount(0);
  await expect(dialog.locator('[data-cable-run-id]').first()).toContainText('SL Power Distro');
  await closeGear(dialog);

  // 8. Export v27 Show JSON, reopen it on a fresh desk to verify persistence, and open in Pitch Viewer.
  const exported = await downloadShowJson(page);
  expect(exported.version).toBe(27);
  expect(exported.cableBook.devices.some((d) => d.id === firstDeviceId)).toBe(true);
  expect(exported.cableBook.runs[0].from.target).toBe(`device:${firstDeviceId}`);
  expect(exported.cableBook.runs[0].to.target).toMatch(/^fixture:[0-9A-F-]{36}$/);

  await page.goto('/?probe');
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  let files = page.getByRole('dialog', { name: 'Show files' });
  await files.getByLabel('Open show file').setInputFiles({
    name: 'cable-book-v27.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  await expect(files).toBeHidden();

  dialog = await openGearTab(page, /Cable book/);
  await expect(dialog.locator('[data-cable-run-id]')).toHaveCount(1);
  await expect(dialog.getByText('0 dangling')).toBeVisible();
  await expect(dialog.locator('[data-cable-run-id]').first()).toContainText('SL Power Distro');
  await closeGear(dialog);

  // Open exported v27 show in Pitch Viewer and confirm read-only boundary (loads cleanly, Gear authoring hidden).
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  files = page.getByRole('dialog', { name: 'Show files' });
  await files.getByLabel('Open show in viewer').setInputFiles({
    name: 'cable-book-v27.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  await expect(files).toBeHidden();
  await expect(page.getByRole('button', { name: 'Exit viewer' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Gear, cost and crew' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
