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

test('Venue V5 sightlines author targets/viewpoints with clear/grazing/obstructed rays, dangling-ref repair, 2D/3D parity, ft CSV/SVG/DXF export, D2 Undo, v11/v29 reload, and Pitch Viewer read-only', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?probe');
  const designer = await openDesigner(page);

  // 1. Add a seating block (6x12, rake 0.17 m/row) and a partition wall via Venue -> Shell & Seating.
  await designer.getByRole('button', { name: 'Venue shell', exact: true }).click();
  await designer.getByTestId('venue-add-wall').click();
  // Position the wall at z=11, height 4 m across x=-6..-1 so a viewpoint at x=-3, z=14 is strictly OBSTRUCTED!
  await designer.getByLabel('Wall X1', { exact: true }).fill('-6');
  await designer.getByLabel('Wall X1', { exact: true }).press('Enter');
  await designer.getByLabel('Wall Z1', { exact: true }).fill('11');
  await designer.getByLabel('Wall Z1', { exact: true }).press('Enter');
  await designer.getByLabel('Wall X2', { exact: true }).fill('-1');
  await designer.getByLabel('Wall X2', { exact: true }).press('Enter');
  await designer.getByLabel('Wall Z2', { exact: true }).fill('11');
  await designer.getByLabel('Wall Z2', { exact: true }).press('Enter');
  await designer.getByLabel('Wall height', { exact: true }).fill('4');
  await designer.getByLabel('Wall height', { exact: true }).press('Enter');

  await designer.getByTestId('venue-tab-seating').click();
  await designer.getByTestId('venue-add-seating-block').click();
  // Set rake to 0.12 m/row so back rows looking over front-row spectator heads produce GRAZING or OBSTRUCTED,
  // while front row / elevated viewpoints are CLEAR.
  await designer.getByLabel('Rise per row (rake)', { exact: true }).fill('0.12');
  await designer.getByLabel('Rise per row (rake)', { exact: true }).press('Enter');

  // 2. Switch to Venue -> Sightlines tab.
  await designer.getByTestId('venue-tab-sightlines').click();
  await expect(designer.getByTestId('venue-sightlines-editor')).toBeVisible();
  await expect(designer.getByTestId('plan-venue-sightlines')).toBeVisible();

  // Author one stage-lip target and three viewpoints:
  // - VP 1 (from seating, back row) -> grazing/obstructed over front rows
  // - VP 2 (floor point placed behind the x=-6..-1 wall at x=-3, z=14) -> obstructed by wall
  // - VP 3 (floor point elevated at x=4, y=2, z=14) -> clear!
  // - VP 4 (wheelchair spot) -> resolves cleanly!
  await designer.getByTestId('venue-sl-add-lip').click();
  await designer.getByTestId('venue-sl-add-seat-vp').click();
  await designer.getByTestId('venue-sl-add-floor-vp').click();
  await designer.getByLabel('Viewpoint 2 X', { exact: true }).fill('-3');
  await designer.getByLabel('Viewpoint 2 X', { exact: true }).press('Enter');
  await designer.getByLabel('Viewpoint 2 Z', { exact: true }).fill('14');
  await designer.getByLabel('Viewpoint 2 Z', { exact: true }).press('Enter');

  await designer.getByTestId('venue-sl-add-floor-vp').click();
  await designer.getByLabel('Viewpoint 3 X', { exact: true }).fill('4');
  await designer.getByLabel('Viewpoint 3 X', { exact: true }).press('Enter');
  await designer.getByLabel('Viewpoint 3 Y (floor)', { exact: true }).fill('2');
  await designer.getByLabel('Viewpoint 3 Y (floor)', { exact: true }).press('Enter');
  await designer.getByLabel('Viewpoint 3 Z', { exact: true }).fill('14');
  await designer.getByLabel('Viewpoint 3 Z', { exact: true }).press('Enter');

  await designer.getByTestId('venue-sl-add-wc-vp').click();

  // Raise grazing margin to 0.35 m so the seat viewpoint over front-row heads registers GRAZING or OBSTRUCTED,
  // and verify BOTH obstructed AND clear rays exist in 2D plan and summary!
  await designer.getByLabel('Grazing margin', { exact: true }).fill('0.35');
  await designer.getByLabel('Grazing margin', { exact: true }).press('Enter');

  await expect(designer.getByTestId('sl-ray-status-obstructed').first()).toBeVisible();
  await expect(designer.getByTestId('sl-ray-status-clear').first()).toBeVisible();

  // 3. Test non-fatal dangling reference detection + repair UI:
  // Point VP 1's seatRef row beyond the 6-row block (row = 9) -> unresolved card appears without throwing!
  await designer.getByLabel('Viewpoint 1 row', { exact: true }).fill('9');
  await designer.getByLabel('Viewpoint 1 row', { exact: true }).press('Enter');
  await expect(designer.getByTestId('venue-sightlines-unresolved')).toBeVisible();
  // Repair by clicking "Reattach" -> unresolved card disappears!
  await designer.getByTestId('venue-sightlines-unresolved').getByRole('button', { name: 'Reattach', exact: true }).click();
  await expect(designer.getByTestId('venue-sightlines-unresolved')).toHaveCount(0);

  // Switch display units to feet and export CSV from Sightlines editor.
  await designer.getByTestId('venue-sightline-units').selectOption('ft');
  const csvText = await downloadText(page, designer.getByTestId('venue-export-sightlines-csv'));
  expect(csvText.charCodeAt(0)).toBe(0xfeff);
  expect(csvText).toContain('Distance (ft),Clearance (ft)');
  expect(csvText).toContain('planning guidance for professional review');

  // Capture 2D plan ray count and obstructed hit markers before closing designer.
  const planRayCount = await designer.locator('[data-testid="plan-venue-sightlines"] > g').count();
  expect(planRayCount).toBe(4);
  const planHitCount = await designer.locator('[data-testid="plan-venue-sightlines"] .sd-sl-plan-hit').count();
  expect(planHitCount).toBeGreaterThanOrEqual(1);

  // 4. Apply to 3D, toggle 3D Sightlines in Measure HUD, and verify 3D probe parity!
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(designer).toBeHidden();

  await page.getByTestId('topbar-measure-toggle').click();
  await expect(page.getByTestId('measure-overlay-hud')).toBeVisible();
  await page.getByTestId('measure-toggle-sightlines').check();
  await expect(page.getByTestId('measure-sightlines-summary')).toBeVisible();

  await expect.poll(async () => page.evaluate(() => window.stageforgeProbe.sightlines()), { timeout: 10_000 }).toMatchObject({
    active: true,
    summary: {
      total: 4,
      unresolved: 0,
    },
  });
  const probeSightlines = await page.evaluate(() => window.stageforgeProbe.sightlines());
  expect(probeSightlines.rays.length).toBe(planRayCount);
  expect(probeSightlines.summary.obstructed).toBeGreaterThanOrEqual(1);
  expect(probeSightlines.summary.clear).toBeGreaterThanOrEqual(1);

  // Turning off Sightlines disposes 3D overlay cleanly.
  await page.getByTestId('measure-toggle-sightlines').uncheck();
  await expect.poll(async () => page.evaluate(() => window.stageforgeProbe.sightlines().active)).toBe(false);
  await page.getByRole('button', { name: 'Close measure overlay', exact: true }).click();

  // 5. D2 Undo removes authored sightlines; Redo restores them!
  await page.getByRole('button', { name: 'Undo document edit', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => Boolean(window.stageforgeProbe.authoredDocument().stage?.venue?.sightlines))).toBe(false);
  await page.getByRole('button', { name: 'Redo document edit', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => window.stageforgeProbe.authoredDocument().stage?.venue?.sightlines?.viewpoints?.length ?? 0)).toBe(4);

  // 6. Cold reload restores saved design v11 with sightlines intact.
  await page.reload();
  await expect.poll(async () => page.evaluate(() => {
    if (!window.stageforgeProbe) return null;
    const sl = window.stageforgeProbe.authoredDocument().stage?.venue?.sightlines;
    return { units: sl?.units, targets: sl?.targets?.length ?? 0, viewpoints: sl?.viewpoints?.length ?? 0 };
  }), { timeout: 10_000 }).toEqual({ units: 'ft', targets: 1, viewpoints: 4 });

  // 7. Save v29 Show JSON + export SVG/DXF containing sightline layers.
  const files = await openFilesDialog(page);
  const showJsonText = await downloadText(page, files.getByRole('button', { name: 'Save show JSON' }));
  const parsedShow = JSON.parse(showJsonText);
  expect(parsedShow.version).toBe(29);
  expect(parsedShow.stage?.venue?.sightlines?.units).toBe('ft');
  expect(parsedShow.stage?.venue?.sightlines?.viewpoints?.length).toBe(4);

  const svgText = await downloadText(page, files.getByRole('button', { name: /Stage plan SVG/ }));
  expect(svgText).toContain('data-object="venue:sightlines"');

  const dxfText = await downloadText(page, files.getByRole('button', { name: /DXF/i }));
  expect(dxfText).toContain('VENUE_SIGHTLINES');

  // 8. Reopen v29 sightlines show in read-only Pitch Viewer (zero errors, zero editor controls, venue intact).
  const viewerPage = await context.newPage();
  const viewerErrors = [];
  viewerPage.on('pageerror', (err) => viewerErrors.push(err.message));
  await viewerPage.goto('/?view&probe');
  await expect(viewerPage.getByRole('button', { name: 'Design stage', exact: true })).toHaveCount(0);
  await viewerPage.getByLabel('Open show in viewer').setInputFiles({
    name: 'venue-sightlines-v29.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(showJsonText, 'utf8'),
  });
  await expect.poll(async () => viewerPage.evaluate(() => {
    if (!window.stageforgeProbe) return null;
    const sl = window.stageforgeProbe.authoredDocument().stage?.venue?.sightlines;
    return { units: sl?.units, viewpoints: sl?.viewpoints?.length ?? 0 };
  }), { timeout: 10_000 }).toEqual({ units: 'ft', viewpoints: 4 });
  await viewerPage.close();

  expect(errors).toEqual([]);
  expect(viewerErrors).toEqual([]);
});
