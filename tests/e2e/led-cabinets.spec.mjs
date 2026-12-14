import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('first-time Signal Tower FOH shows the title and sends the subtitle to the cabinet wings', async ({ page }) => {
  await page.goto('/?probe&no-sw');
  await page.waitForFunction(() => window.stageforgeProbe?.getOfflineSessionHost);
  await expect(page.getByRole('combobox', { name: 'Camera view' })).toHaveValue('foh');
  const wall = await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    const { position, target } = probe.cameraPose(true);
    probe.setCameraPose(position, target);
    probe.stepAndReadLuminance(50);
    const [main, wing] = probe.getOfflineSessionHost().ledWallMats.map(material => material.uniforms);
    const canvas = main.uTextTex.value.image;
    const ctx = canvas.getContext('2d');
    const initial = canvas.toDataURL();
    probe.patchShowState({ led: { tourText: 'Replacement title // LIVE FEED' } });
    probe.stepAndReadLuminance(50);
    const middle = canvas.height / 2;
    const beforeReplacementWing = ctx.getImageData(0, 0, canvas.width, middle).data;
    probe.patchShowState({ led: { tourText: 'Replacement title // Another line' } });
    probe.stepAndReadLuminance(50);
    const afterReplacementWing = ctx.getImageData(0, 0, canvas.width, middle).data;
    const titleChanged = initial !== canvas.toDataURL();
    const subtitleChanged = beforeReplacementWing.some((value, i) => value !== afterReplacementWing[i]);
    probe.patchShowState({ led: { tourText: 'TOUR 2026' } });
    probe.stepAndReadLuminance(50);
    return {
      mode: main.uMode.value,
      singleLineWingMode: wing.uMode.value,
      sameTexture: main.uTextTex.value === wing.uTextTex.value,
      distinctRegions: main.uTextRegion.value !== wing.uTextRegion.value,
      transparentEdge: ctx.getImageData(36, middle + 44, 1, 1).data[3] === 0,
      titleChanged,
      subtitleChanged,
    };
  });
  expect(wall).toEqual({
    mode: 6, singleLineWingMode: 0, sameTexture: true, distinctRegions: true, transparentEdge: true, titleChanged: true,
    subtitleChanged: true,
  });
});

test('an authored cabinet wall keeps its requested grid and exports each installed pixel canvas', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  await page.getByRole('button', { name: /Club Stage \(300 Cap\)/ }).click();
  await page.getByRole('button', { name: 'Build from LED cabinets' }).click();
  const edit = async (label, value) => {
    const field = page.getByRole('spinbutton', { name: label, exact: true });
    await field.fill(String(value));
    await field.press('Enter');
  };
  await edit('Requested columns', 8);
  await edit('Requested rows', 20);
  await edit('Cabinet width (px)', 16);
  await edit('Cabinet height (px)', 8);
  await page.getByRole('button', { name: 'IMAG Side Wings' }).click();
  await expect(page.getByLabel('Installed LED wall')).toHaveText('Main wall · 8 × 7 cabinets · 128 × 56 px');
  await expect(page.getByText('Each wing · 6 × 6 cabinets · 96 × 48 px')).toBeVisible();
  await page.getByRole('button', { name: 'Close Rig Builder' }).click();
  await page.getByRole('button', { name: 'Cost and crew' }).click();
  await page.getByRole('tab', { name: 'Cost & crew' }).click();
  await expect(page.getByText('128 cabinets · 32 m²')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Show files' }).click();
  const dialog = page.getByRole('dialog', { name: 'Show files' });
  async function download(label) {
    const pending = page.waitForEvent('download');
    await dialog.getByRole('button', { name: label }).click();
    return readFile(await (await pending).path());
  }
  const file = JSON.parse((await download('Save show JSON')).toString('utf8'));
  expect(file.version).toBe(2);
  expect(file.rig.ledWall.cabinets).toMatchObject({ columns: 8, rows: 20, pixelsWide: 16, pixelsHigh: 8 });
  const glb = await download('3D scene GLB');
  const { nodes } = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
  expect(nodes.find(n => n.name === 'LED wall').extras).toMatchObject({ cabinetGrid: [8, 7], canvasPixels: [128, 56] });
  expect(nodes.find(n => n.name.startsWith('LED wing')).extras).toMatchObject({ cabinetGrid: [6, 6], canvasPixels: [96, 48] });
  if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await dialog.getByLabel('Open show file').setInputFiles({ name: 'Cabinets.stageforge.show.json',
    mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Requested rows', exact: true })).toHaveValue('20');
});
