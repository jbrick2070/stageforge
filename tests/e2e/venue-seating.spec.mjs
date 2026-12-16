import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function openDesigner(page) {
  await page.getByRole('button', { name: 'Design stage', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Stage designer' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openFilesDialog(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show files' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function downloadText(page, locator) {
  const pending = page.waitForEvent('download');
  await locator.click();
  return readFile(await (await pending).path(), 'utf8');
}

test('Venue V4 seating authors rows, rake, aisles, wheelchair spots and removed seats with hand-counted inventory, Sprint 88 materials, CSV/SVG/DXF export, D2 Undo, v10 reload, and Pitch Viewer read-only', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?probe');
  const designer = await openDesigner(page);

  // Switch to Venue tool -> Seating tab and add a default seating block (6x12 = 72 cells, 1 ADA spanning 2 -> 70 regular, 1 ADA, 71 total).
  await designer.getByRole('button', { name: 'Venue shell', exact: true }).click();
  await designer.getByTestId('venue-tab-seating').click();
  await expect(designer.getByTestId('venue-seating-editor')).toBeVisible();
  await designer.getByTestId('venue-add-seating-block').click();

  await expect(designer.getByTestId('plan-venue-seating')).toBeVisible();
  await expect(designer.getByTestId('plan-seating-block-0')).toBeVisible();
  await expect(designer.getByTestId('inv-regular-seats')).toHaveText('70');
  await expect(designer.getByTestId('inv-wheelchair-spots')).toHaveText('1');
  await expect(designer.getByTestId('inv-removed-seats')).toHaveText('0');
  await expect(designer.getByTestId('inv-total-capacity')).toHaveText('71');

  // Add a cross aisle, add a 2nd wheelchair spot (spans 2 cells -> regular drops by 2 to 68, ADA becomes 2, total 70),
  // and remove seat R2S5 (regular drops to 67, removed becomes 1, total 69).
  await designer.getByTestId('venue-add-cross-aisle').click();
  await designer.getByTestId('venue-add-wheelchair').click();
  await expect(designer.getByTestId('inv-regular-seats')).toHaveText('68');
  await expect(designer.getByTestId('inv-wheelchair-spots')).toHaveText('2');

  await designer.getByLabel('Remove row', { exact: true }).fill('2');
  await designer.getByLabel('Remove seat', { exact: true }).fill('5');
  await designer.getByTestId('venue-remove-seat-btn').click();
  await expect(designer.getByTestId('inv-regular-seats')).toHaveText('67');
  await expect(designer.getByTestId('inv-wheelchair-spots')).toHaveText('2');
  await expect(designer.getByTestId('inv-removed-seats')).toHaveText('1');
  await expect(designer.getByTestId('inv-total-capacity')).toHaveText('69');

  // Raise rake to 0.45 m/row and verify seating CSV export reproduces the exact hand-counted totals.
  await designer.getByLabel('Rise per row (rake)', { exact: true }).fill('0.45');
  const csvText = await downloadText(page, designer.getByTestId('venue-export-seating-csv'));
  expect(csvText).toContain('TOTAL,All authored blocks,,,,,,72,67,2,4,1,69,');

  // Apply to 3D and verify Sprint 88 seating materials + risers + wheelchair bays render in 3D!
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(designer).toBeHidden();

  await expect.poll(async () => page.evaluate(() => {
    const doc = window.stageforgeProbe.authoredDocument();
    const host = window.stageforgeProbe.getOfflineSessionHost();
    const shell = host.venueRoot?.getObjectByName('Authored Venue Shell');
    const seats = shell?.getObjectByName('Authored seats (arena)');
    const wc = shell?.getObjectByName('Authored wheelchair spots');
    const risers = shell?.getObjectByName('Authored seating risers (arena)');
    return {
      blocks: doc.stage?.venue?.seating?.blocks?.length ?? 0,
      hasSeats: Boolean(seats),
      vertexColors: Boolean(seats?.material?.vertexColors),
      staticVenueColors: Boolean(seats?.material?.userData?.staticVenueColors),
      hasWc: Boolean(wc),
      hasRisers: Boolean(risers),
    };
  }), { timeout: 10_000 }).toEqual({
    blocks: 1,
    hasSeats: true,
    vertexColors: true,
    staticVenueColors: true,
    hasWc: true,
    hasRisers: true,
  });

  // D2 Undo removes authored seating & 3D mesh; Redo restores both.
  await page.getByRole('button', { name: 'Undo document edit', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => {
    const doc = window.stageforgeProbe.authoredDocument();
    const host = window.stageforgeProbe.getOfflineSessionHost();
    return {
      hasSeating: Boolean(doc.stage?.venue?.seating),
      hasMesh: Boolean(host.venueRoot?.getObjectByName('Authored Venue Shell')),
    };
  })).toEqual({ hasSeating: false, hasMesh: false });

  await page.getByRole('button', { name: 'Redo document edit', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => {
    const doc = window.stageforgeProbe.authoredDocument();
    const host = window.stageforgeProbe.getOfflineSessionHost();
    return {
      blocks: doc.stage?.venue?.seating?.blocks?.length ?? 0,
      hasMesh: Boolean(host.venueRoot?.getObjectByName('Authored Venue Shell')),
    };
  })).toEqual({ blocks: 1, hasMesh: true });

  // Cold reload restores v10 saved design with seating intact.
  await page.reload();
  await expect.poll(async () => page.evaluate(() => {
    if (!window.stageforgeProbe) return null;
    const doc = window.stageforgeProbe.authoredDocument();
    const host = window.stageforgeProbe.getOfflineSessionHost();
    return {
      blocks: doc.stage?.venue?.seating?.blocks?.length ?? 0,
      hasSeats: Boolean(host.venueRoot?.getObjectByName('Authored Venue Shell')?.getObjectByName('Authored seats (arena)')),
    };
  }), { timeout: 10_000 }).toEqual({ blocks: 1, hasSeats: true });

  // Save v28 Show JSON + export SVG/DXF plans.
  const files = await openFilesDialog(page);
  const showJsonText = await downloadText(page, files.getByRole('button', { name: 'Save show JSON' }));
  const parsedShow = JSON.parse(showJsonText);
  expect(parsedShow.version).toBe(28);
  expect(parsedShow.stage?.venue?.seating?.blocks?.length).toBe(1);

  const svgText = await downloadText(page, files.getByRole('button', { name: /Stage plan SVG/ }));
  expect(svgText).toContain('data-object="venue:seating"');

  const dxfText = await downloadText(page, files.getByRole('button', { name: /DXF/i }));
  expect(dxfText).toContain('VENUE_SEATING');

  // Reopen v28 seating show in read-only Pitch Viewer.
  const viewerPage = await context.newPage();
  const viewerErrors = [];
  viewerPage.on('pageerror', (err) => viewerErrors.push(err.message));
  await viewerPage.goto('/?view&probe');
  await expect(viewerPage.getByRole('button', { name: 'Design stage', exact: true })).toHaveCount(0);
  await viewerPage.getByLabel('Open show in viewer').setInputFiles({
    name: 'venue-seating-v28.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(showJsonText, 'utf8'),
  });
  await expect.poll(async () => viewerPage.evaluate(() => {
    if (!window.stageforgeProbe) return false;
    const host = window.stageforgeProbe.getOfflineSessionHost();
    return Boolean(host.venueRoot?.getObjectByName('Authored Venue Shell')?.getObjectByName('Authored seats (arena)'));
  }), { timeout: 10_000 }).toBe(true);
  await viewerPage.close();

  expect(errors).toEqual([]);
  expect(viewerErrors).toEqual([]);
});
