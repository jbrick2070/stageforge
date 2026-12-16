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

test('Sprint 61 A1 pitched & floor LED surfaces: Stage Designer, 3D YXZ mounts, rigging support classification, D2 Undo, v12 cold reload, v30 save/SVG/DXF, and Pitch Viewer read-only', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?probe');
  const designer = await openDesigner(page);

  // Grab the IDs of two secondary LED walls on the default show.
  const floorWallEl = designer.locator('g[data-item="wall"]', { hasText: 'SR Deck Monitor Stack' });
  const rakedWallEl = designer.locator('g[data-item="wall"]', { hasText: 'SL Deck Monitor Stack' });
  const floorWallId = await floorWallEl.getAttribute('data-id');
  const rakedWallId = await rakedWallEl.getAttribute('data-id');
  expect(floorWallId).toBeTruthy();
  expect(rakedWallId).toBeTruthy();

  // 1. Select the first secondary LED wall via Plan objects and apply the Floor LED (-90°) preset.
  await designer.getByRole('combobox', { name: 'Plan objects' }).selectOption(`w:${floorWallId}`);
  await designer.getByRole('button', { name: 'Floor LED (-90°)', exact: true }).click();
  await expect(designer.getByRole('spinbutton', { name: 'Pitch', exact: true })).toHaveValue('-90');
  await expect(designer.getByLabel('Screen support', { exact: true })).toHaveValue('floor-supported');
  await expect(designer.locator(`g.sd-wall[data-id="${floorWallId}"]`)).toContainText('Floor');

  // 2. Select the second secondary LED wall, setting Pitch 25°, Roll 15° with Support left Auto.
  await designer.getByRole('combobox', { name: 'Plan objects' }).selectOption(`w:${rakedWallId}`);
  const pitchInput = designer.getByRole('spinbutton', { name: 'Pitch', exact: true });
  await pitchInput.fill('25');
  await pitchInput.press('Enter');
  const rollInput = designer.getByRole('spinbutton', { name: 'Roll', exact: true });
  await rollInput.fill('15');
  await rollInput.press('Enter');

  // 3. Apply design and verify 3D YXZ mounts in StageEngine.
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(designer).toBeHidden();

  await expect.poll(async () => page.evaluate(({ floorId, rakedId }) => {
    const host = window.stageforgeProbe.getOfflineSessionHost();
    const mounts = (host.rigGroup?.children ?? []).filter((c) => c.userData?.kind === 'screen');
    const floor = mounts.find((m) => m.userData?.screenId === floorId);
    const raked = mounts.find((m) => m.userData?.screenId === rakedId);
    return {
      floorPitch: floor?.userData?.pitch ?? null,
      floorOrder: floor?.rotation?.order ?? null,
      floorRotXDeg: floor ? Math.round((floor.rotation.x * 180) / Math.PI) : null,
      rakedPitch: raked?.userData?.pitch ?? null,
      rakedRoll: raked?.userData?.roll ?? null,
      rakedOrder: raked?.rotation?.order ?? null,
    };
  }, { floorId: floorWallId, rakedId: rakedWallId }), { timeout: 10_000 }).toEqual({
    floorPitch: -90,
    floorOrder: 'YXZ',
    floorRotXDeg: -90,
    rakedPitch: 25,
    rakedRoll: 15,
    rakedOrder: 'YXZ',
  });

  // 4. Open Gear & Production -> Rigging & power tab and verify ground-supported exclusion + unknown warning badge.
  await page.getByRole('button', { name: 'Gear, cost and crew', exact: true }).click();
  const gearDialog = page.getByRole('dialog', { name: /Gear|Production/i });
  await expect(gearDialog).toBeVisible();
  await gearDialog.getByRole('tab', { name: /Rigging & power/ }).click();
  const riggingPanel = gearDialog.getByRole('tabpanel', { name: /Rigging & power/ });
  await expect(riggingPanel.getByRole('heading', { name: /Ground-Supported LED Surfaces/i })).toBeVisible();
  await expect(riggingPanel).toContainText('SR Deck Monitor Stack');
  await expect(riggingPanel).toContainText('Floor-supported');
  await expect(riggingPanel).toContainText('support unverified (counted flown)');
  await gearDialog.getByRole('button', { name: /Close/i }).first().click();
  await expect(gearDialog).toBeHidden();

  // 5. D2 Undo reverts authored pitched walls; Redo restores them cleanly.
  await page.getByRole('button', { name: 'Undo document edit', exact: true }).click();
  await expect.poll(async () => page.evaluate((floorId) =>
    (window.stageforgeProbe.authoredDocument().stage?.walls ?? []).find((w) => w.id === floorId)?.pitch ?? null,
  floorWallId), { timeout: 10_000 }).toBe(null);

  await page.getByRole('button', { name: 'Redo document edit', exact: true }).click();
  await expect.poll(async () => page.evaluate((floorId) =>
    (window.stageforgeProbe.authoredDocument().stage?.walls ?? []).find((w) => w.id === floorId)?.pitch ?? null,
  floorWallId), { timeout: 10_000 }).toBe(-90);

  // 6. Cold reload recovers local saved design v12 cleanly.
  await page.reload();
  await expect.poll(async () => page.evaluate(({ floorId, rakedId }) => {
    const walls = window.stageforgeProbe?.authoredDocument()?.stage?.walls ?? [];
    return {
      floorPitch: walls.find((w) => w.id === floorId)?.pitch ?? null,
      floorSupport: walls.find((w) => w.id === floorId)?.support ?? null,
      rakedPitch: walls.find((w) => w.id === rakedId)?.pitch ?? null,
      rakedRoll: walls.find((w) => w.id === rakedId)?.roll ?? null,
    };
  }, { floorId: floorWallId, rakedId: rakedWallId }), { timeout: 10_000 }).toEqual({
    floorPitch: -90,
    floorSupport: 'floor-supported',
    rakedPitch: 25,
    rakedRoll: 15,
  });

  // 7. Save v30 Show JSON + export SVG (4-corner polygon) + DXF.
  const files = await openFilesDialog(page);
  const showJsonText = await downloadText(page, files.getByRole('button', { name: 'Save show JSON' }));
  const parsedShow = JSON.parse(showJsonText);
  expect(parsedShow.version).toBe(30);
  expect(parsedShow.stage?.walls?.find((w) => w.id === floorWallId)?.pitch).toBe(-90);
  expect(parsedShow.stage?.walls?.find((w) => w.id === floorWallId)?.support).toBe('floor-supported');
  expect(parsedShow.stage?.walls?.find((w) => w.id === rakedWallId)?.roll).toBe(15);

  const svgText = await downloadText(page, files.getByRole('button', { name: /Stage plan SVG/ }));
  expect(svgText).toMatch(new RegExp(`data-object="wall:${floorWallId}"[^>]*><title>[^<]+<\\/title><polygon points="`));

  const dxfText = await downloadText(page, files.getByRole('button', { name: /DXF/i }));
  expect(dxfText).toContain('VIDEO_WALLS');

  // 8. Reopen v30 show in read-only Pitch Viewer (renders pitched mounts with zero editor controls).
  const viewerPage = await context.newPage();
  const viewerErrors = [];
  viewerPage.on('pageerror', (err) => viewerErrors.push(err.message));
  await viewerPage.goto('/?view&probe');
  await expect(viewerPage.getByRole('button', { name: 'Design stage', exact: true })).toHaveCount(0);
  await viewerPage.getByLabel('Open show in viewer').setInputFiles({
    name: 'pitched-led-v30.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(showJsonText, 'utf8'),
  });
  await expect.poll(async () => viewerPage.evaluate(({ floorId, rakedId }) => {
    const host = window.stageforgeProbe?.getOfflineSessionHost();
    const mounts = (host?.rigGroup?.children ?? []).filter((c) => c.userData?.kind === 'screen');
    const floor = mounts.find((m) => m.userData?.screenId === floorId);
    const raked = mounts.find((m) => m.userData?.screenId === rakedId);
    return {
      floorPitch: floor?.userData?.pitch ?? null,
      rakedPitch: raked?.userData?.pitch ?? null,
      rakedRoll: raked?.userData?.roll ?? null,
    };
  }, { floorId: floorWallId, rakedId: rakedWallId }), { timeout: 10_000 }).toEqual({
    floorPitch: -90,
    rakedPitch: 25,
    rakedRoll: 15,
  });
  await viewerPage.close();

  expect(errors).toEqual([]);
  expect(viewerErrors).toEqual([]);
});
