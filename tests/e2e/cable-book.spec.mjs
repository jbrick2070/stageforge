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

test('G2 route length distinguishes geometric, slack, and rental pull length and surfaces empty stock, exceeds stock, duplicate port, network ring, and power loop diagnostics', async ({ page }) => {
  await page.goto('/?probe');
  let dialog = await openGearTab(page, /Cable book/);
  await expect(dialog.locator('[data-cable-diagnostics-sentinel="stageforge.cableDiagnostics.v1"]')).toBeVisible();

  // Add an empty stock table and a short stock table (max 5 m) in Rules & diagnostics.
  await dialog.getByRole('button', { name: /Rules & diagnostics/ }).click();
  await dialog.getByLabel('New stock table name').fill('Empty Stock');
  await dialog.getByLabel('New stock table lengths').fill('');
  await dialog.getByRole('button', { name: 'Add stock table' }).click();

  await dialog.getByLabel('New stock table name').fill('Short Stock');
  await dialog.getByLabel('New stock table lengths').fill('2, 5');
  await dialog.getByRole('button', { name: 'Add stock table' }).click();

  // Add two Power Distros + two Network Switches for length, duplicate port, ring, and power loop checks.
  await dialog.getByRole('button', { name: /Infrastructure & adapters/ }).click();
  for (const [preset, name] of [
    ['power_distro', 'Distro A'],
    ['power_distro', 'Distro B'],
    ['network_switch', 'Switch 1'],
    ['network_switch', 'Switch 2'],
  ]) {
    await dialog.getByLabel('Device preset').selectOption(preset);
    await dialog.getByLabel('New device name').fill(name);
    await dialog.getByRole('button', { name: 'Add device' }).click();
  }
  const devices = dialog.locator('[data-cable-device-id]');
  await expect(devices).toHaveCount(4);
  const distroAId = await devices.nth(0).getAttribute('data-cable-device-id');
  const distroBId = await devices.nth(1).getAttribute('data-cable-device-id');
  const sw1Id = await devices.nth(2).getAttribute('data-cable-device-id');
  const sw2Id = await devices.nth(3).getAttribute('data-cable-device-id');

  // Position Distro A at (0, 1, 0) and Distro B at (10, 1, 0) -> 10.0 m exact geometric!
  const cardA = dialog.locator(`[data-cable-device-id="${distroAId}"]`);
  for (const [axis, val] of [['x', '0'], ['y', '1'], ['z', '0']]) {
    const inp = cardA.getByLabel(`Distro A position ${axis}`);
    await inp.fill(val);
    await inp.blur();
  }
  const cardB = dialog.locator(`[data-cable-device-id="${distroBId}"]`);
  for (const [axis, val] of [['x', '10'], ['y', '1'], ['z', '0']]) {
    const inp = cardB.getByLabel(`Distro B position ${axis}`);
    await inp.fill(val);
    await inp.blur();
  }

  // Add power loop (2 runs between Distro A and Distro B) + duplicate attachment on Distro A out-1!
  await dialog.getByRole('button', { name: /Cable runs/ }).click();
  await dialog.getByLabel('New run label').fill('Power Leg 1');
  await dialog.getByLabel('From target').selectOption(`device:${distroAId}`);
  await dialog.getByLabel('From port').selectOption('out-1');
  await dialog.getByLabel('To target').selectOption(`device:${distroBId}`);
  await dialog.getByLabel('To port').selectOption('out-1');
  await dialog.getByRole('button', { name: 'Add cable run' }).click();

  await dialog.getByLabel('New run label').fill('Power Leg 2');
  await dialog.getByLabel('From target').selectOption(`device:${distroAId}`);
  await dialog.getByLabel('From port').selectOption('out-1');
  await dialog.getByLabel('To target').selectOption(`device:${distroBId}`);
  await dialog.getByLabel('To port').selectOption('out-2');
  await dialog.getByRole('button', { name: 'Add cable run' }).click();

  // Inspect Power Leg 1 length strip: 10.00 m geometric + 1.50 m slack -> 11.50 m required -> 15.0 m rental pull!
  const leg1 = dialog.locator('[data-cable-run-id]').nth(0);
  await expect(leg1.locator('[data-cable-run-length]')).toContainText('Geometric: 10.00 m');
  await expect(leg1.locator('[data-cable-run-length]')).toContainText('Slack: +1.50 m');
  await expect(leg1.locator('[data-cable-run-length]')).toContainText('Rental pull: 15.0 m');

  // Switch Leg 1 to Empty Stock -> distinct EMPTY_STOCK_TABLE outcome.
  const leg1Id = await leg1.getAttribute('data-cable-run-id');
  await leg1.getByRole('button', { name: /Route & specs/ }).click();
  await leg1.getByLabel(`Stock table ${leg1Id.slice(0, 8)}`).selectOption('empty-stock');
  await expect(leg1.locator('[data-cable-stock-status="empty-stock-table"]')).toBeVisible();
  await expect(leg1.locator('[data-cable-diag-code="EMPTY_STOCK_TABLE"]')).toBeVisible();

  // Switch Leg 1 to Short Stock (max 5 m) -> distinct EXCEEDS_LONGEST_STOCK outcome.
  await leg1.getByLabel(`Stock table ${leg1Id.slice(0, 8)}`).selectOption('short-stock');
  await expect(leg1.locator('[data-cable-stock-status="exceeds-longest-stock"]')).toBeVisible();
  await expect(leg1.locator('[data-cable-diag-code="EXCEEDS_LONGEST_STOCK"]')).toBeVisible();

  // Add valid redundant network ring between Switch 1 and Switch 2.
  for (const [label, p1, p2] of [
    ['Ring A', 'eth-1', 'eth-1'],
    ['Ring B', 'eth-2', 'eth-2'],
  ]) {
    await dialog.getByLabel('New run label').fill(label);
    await dialog.getByLabel('From target').selectOption(`device:${sw1Id}`);
    await dialog.getByLabel('From port').selectOption(p1);
    await dialog.getByLabel('To target').selectOption(`device:${sw2Id}`);
    await dialog.getByLabel('To port').selectOption(p2);
    await dialog.getByRole('button', { name: 'Add cable run' }).click();
  }
  const ringRuns = dialog.locator('[data-cable-run-id]');
  await expect(ringRuns).toHaveCount(4);
  for (const idx of [2, 3]) {
    const card = ringRuns.nth(idx);
    const rid = await card.getAttribute('data-cable-run-id');
    await card.getByRole('button', { name: /Route & specs/ }).click();
    await card.getByLabel(`Redundancy ${rid.slice(0, 8)}`).selectOption('ring');
  }

  // Open Rules & diagnostics board and verify EVERY distinct diagnostic code appears cleanly!
  await dialog.getByRole('button', { name: /Rules & diagnostics/ }).click();
  await expect(dialog.locator('[data-cable-total-lengths]')).toContainText('(+1 unrounded)');
  const board = dialog.locator('[data-cable-diagnostics-board]');
  await expect(board.locator('[data-cable-board-diag="EXCEEDS_LONGEST_STOCK"]')).toBeVisible();
  await expect(board.locator('[data-cable-board-diag="DUPLICATE_PORT_ATTACHMENT"]')).toBeVisible();
  await expect(board.locator('[data-cable-board-diag="INVALID_POWER_LOOP"]')).toBeVisible();
  await expect(board.locator('[data-cable-board-diag="VALID_NETWORK_RING"]')).toBeVisible();

  // Create & delete a custom rule profile, then delete Short Stock to verify dangling stock-table diagnostic.
  await dialog.getByLabel('New profile name').fill('Touring Strict');
  await dialog.getByLabel('New profile max length').fill('8');
  await dialog.locator('section[aria-label="Custom rule profiles"]').getByRole('button', { name: 'Add' }).click();
  await expect(dialog.getByRole('button', { name: 'Delete rule profile Touring Strict' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete rule profile Touring Strict' }).click();
  await expect(dialog.getByRole('button', { name: 'Delete rule profile Touring Strict' })).toHaveCount(0);

  await dialog.getByRole('button', { name: 'Delete stock table Short Stock' }).click();
  await expect(board.locator('[data-cable-board-diag="MISSING_STOCK_TABLE"]')).toBeVisible();
  await closeGear(dialog);

  // Export v27 JSON without any schema bump and confirm G2 stock tables & redundancy persisted.
  const exported = await downloadShowJson(page);
  expect(exported.version).toBe(27);
  expect(exported.cableBook.stockTables.some((t) => t.id === 'empty-stock' && t.lengthsM.length === 0)).toBe(true);
  expect(exported.cableBook.runs.filter((r) => r.redundancy?.kind === 'ring').length).toBe(2);
});
