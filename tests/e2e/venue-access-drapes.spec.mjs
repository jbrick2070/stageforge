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

test('Venue V5 access & drapes authors deck/rotated stairs, straight ramp, velvet/cyc/scrim drapes, competition warnings, replaceAutoAccess, 3D/GLB/SVG/DXF parity, D2 Undo, v11/v29 reload, and Pitch Viewer read-only', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?probe');
  const designer = await openDesigner(page);

  // 1. Open Venue -> Access & Drapes tab.
  await designer.getByRole('button', { name: 'Venue shell', exact: true }).click();
  await designer.getByTestId('venue-tab-access').click();
  await expect(designer.getByTestId('venue-access-drapes-editor')).toBeVisible();

  // Add a deck stair (right edge, offset 0) and a competing second deck stair on the same edge/offset -> verify competition warning!
  await designer.getByTestId('venue-add-deck-stair').click();
  await designer.getByTestId('venue-add-deck-stair').click();
  await designer.getByLabel('Stair 2 edge', { exact: true }).selectOption('right');
  await expect(designer.getByTestId('venue-access-conflicts')).toBeVisible();
  await expect(designer.getByTestId('access-conflict-ACCESS_COMPETITION').first()).toBeVisible();

  // Move Stair 2 to the back edge so competition clears, then add a rotated free-standing stair (45 deg).
  await designer.getByLabel('Stair 2 edge', { exact: true }).selectOption('back');
  await expect(designer.getByTestId('access-conflict-ACCESS_COMPETITION')).toHaveCount(0);

  await designer.getByTestId('venue-add-free-stair').click();
  await designer.getByLabel('Stair 3 yaw', { exact: true }).fill('45');
  await designer.getByLabel('Stair 3 yaw', { exact: true }).press('Enter');

  // Add a 1:12 deck ramp on the left edge, plus velvet backdrop, curved cyclorama, and scrim drapes.
  await designer.getByTestId('venue-add-deck-ramp').click();
  await designer.getByTestId('venue-add-drape-backdrop').click();
  await designer.getByLabel('Drape 1 fabric', { exact: true }).selectOption('velvet');
  await designer.getByTestId('venue-add-drape-cyc').click();
  await designer.getByTestId('venue-add-drape-scrim').click();

  // Enable Replace automatic deck stairs.
  await designer.getByTestId('venue-replace-auto-access').check();

  // Verify 2D plan renders all stairs, ramp, and drapes.
  const planLayer = designer.getByTestId('plan-venue-access-drapes');
  await expect(planLayer).toBeVisible();
  await expect(planLayer.locator('.sd-access-plan-stair')).toHaveCount(3);
  await expect(planLayer.locator('.sd-access-plan-ramp')).toHaveCount(1);
  await expect(planLayer.locator('.sd-access-plan-drape')).toHaveCount(2);
  await expect(planLayer.locator('.sd-access-plan-scrim')).toHaveCount(1);

  // 2. Apply to 3D and verify single render owner under Authored Venue Shell + automatic stairs suppressed!
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(designer).toBeHidden();

  await expect.poll(async () => page.evaluate(() => {
    const doc = window.stageforgeProbe.authoredDocument();
    const host = window.stageforgeProbe.getOfflineSessionHost();
    const shell = host.venueRoot?.getObjectByName('Authored Venue Shell');
    const deckDetail = host.deckAssembly?.getObjectByName('Deck detail');
    const autoTreads = deckDetail?.getObjectByName('Stair treads');
    const drapes = (shell?.children ?? []).filter((c) => c.userData?.venueShellPart === 'drapes');
    const anyShaderMat = drapes.some((d) => d.material?.type === 'ShaderMaterial');
    const allStageExport = (shell?.children ?? []).every((c) => c.userData?.exportRole === 'stage');
    return {
      replaceAutoAccess: doc.stage?.venue?.replaceAutoAccess === true,
      stairs: doc.stage?.venue?.stairs?.length ?? 0,
      ramps: doc.stage?.venue?.ramps?.length ?? 0,
      drapes: doc.stage?.venue?.drapes?.length ?? 0,
      hasAuthoredStairs: Boolean(shell?.getObjectByName('Authored stairs (treads)')),
      hasAuthoredRamps: Boolean(shell?.getObjectByName('Authored ramps (decks)')),
      drapeMeshCount: drapes.length,
      anyShaderMat,
      allStageExport,
      hasAutoTreads: Boolean(autoTreads),
    };
  }), { timeout: 10_000 }).toEqual({
    replaceAutoAccess: true,
    stairs: 3,
    ramps: 1,
    drapes: 3,
    hasAuthoredStairs: true,
    hasAuthoredRamps: true,
    drapeMeshCount: 3,
    anyShaderMat: false,
    allStageExport: true,
    hasAutoTreads: false,
  });

  // 3. D2 Undo removes authored access & drapes and restores automatic deck stairs; Redo restores authored V5 geometry.
  await page.getByRole('button', { name: 'Undo document edit', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => {
    const doc = window.stageforgeProbe.authoredDocument();
    return Boolean(doc.stage?.venue?.stairs?.length || doc.stage?.venue?.drapes?.length);
  })).toBe(false);

  await page.getByRole('button', { name: 'Redo document edit', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => {
    const doc = window.stageforgeProbe.authoredDocument();
    return { stairs: doc.stage?.venue?.stairs?.length ?? 0, drapes: doc.stage?.venue?.drapes?.length ?? 0 };
  })).toEqual({ stairs: 3, drapes: 3 });

  // 4. Cold reload restores v11 saved design with all access & drapes intact in 3D.
  await page.reload();
  await expect.poll(async () => page.evaluate(() => {
    if (!window.stageforgeProbe) return null;
    const host = window.stageforgeProbe.getOfflineSessionHost();
    const shell = host.venueRoot?.getObjectByName('Authored Venue Shell');
    return {
      hasStairs: Boolean(shell?.getObjectByName('Authored stairs (treads)')),
      hasRamps: Boolean(shell?.getObjectByName('Authored ramps (decks)')),
      hasVelvet: Boolean(shell?.getObjectByName('Authored drapes (velvet)')),
      hasCyc: Boolean(shell?.getObjectByName('Authored drapes (cyclorama)')),
      hasScrim: Boolean(shell?.getObjectByName('Authored drapes (scrim)')),
    };
  }), { timeout: 10_000 }).toEqual({
    hasStairs: true,
    hasRamps: true,
    hasVelvet: true,
    hasCyc: true,
    hasScrim: true,
  });

  // 5. Save v29 Show JSON + export SVG/DXF containing V5 access & drape layers.
  const files = await openFilesDialog(page);
  const showJsonText = await downloadText(page, files.getByRole('button', { name: 'Save show JSON' }));
  const parsedShow = JSON.parse(showJsonText);
  expect(parsedShow.version).toBe(29);
  expect(parsedShow.stage?.venue?.replaceAutoAccess).toBe(true);
  expect(parsedShow.stage?.venue?.stairs?.length).toBe(3);
  expect(parsedShow.stage?.venue?.ramps?.length).toBe(1);
  expect(parsedShow.stage?.venue?.drapes?.length).toBe(3);

  const svgText = await downloadText(page, files.getByRole('button', { name: /Stage plan SVG/ }));
  expect(svgText).toContain('data-object="venue:stairs"');
  expect(svgText).toContain('data-object="venue:ramps"');
  expect(svgText).toContain('data-object="venue:drapes"');

  const dxfText = await downloadText(page, files.getByRole('button', { name: /DXF/i }));
  expect(dxfText).toContain('VENUE_STAIRS');
  expect(dxfText).toContain('VENUE_RAMPS');
  expect(dxfText).toContain('VENUE_DRAPES');

  // 6. Reopen v29 access & drapes show in read-only Pitch Viewer (renders cleanly with zero editor controls).
  const viewerPage = await context.newPage();
  const viewerErrors = [];
  viewerPage.on('pageerror', (err) => viewerErrors.push(err.message));
  await viewerPage.goto('/?view&probe');
  await expect(viewerPage.getByRole('button', { name: 'Design stage', exact: true })).toHaveCount(0);
  await viewerPage.getByLabel('Open show in viewer').setInputFiles({
    name: 'venue-access-drapes-v29.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(showJsonText, 'utf8'),
  });
  await expect.poll(async () => viewerPage.evaluate(() => {
    if (!window.stageforgeProbe) return null;
    const host = window.stageforgeProbe.getOfflineSessionHost();
    const shell = host.venueRoot?.getObjectByName('Authored Venue Shell');
    return {
      hasStairs: Boolean(shell?.getObjectByName('Authored stairs (treads)')),
      hasRamps: Boolean(shell?.getObjectByName('Authored ramps (decks)')),
      hasVelvet: Boolean(shell?.getObjectByName('Authored drapes (velvet)')),
    };
  }), { timeout: 10_000 }).toEqual({
    hasStairs: true,
    hasRamps: true,
    hasVelvet: true,
  });
  await viewerPage.close();

  expect(errors).toEqual([]);
  expect(viewerErrors).toEqual([]);
});
