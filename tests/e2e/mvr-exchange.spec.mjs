// MVR exchange in the Studio: lossless StageForge round trip, foreign preflight, block Cancel purity, and accept-anyway.
import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const showFile = fileURLToPath(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url));

async function files(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show files' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('export the rig as MVR and reopen it in a fresh desk with no warnings and the same trusses, hangs and screens @safety', async ({ page, browser }, info) => {
  await page.goto('/?probe');
  let dialog = await files(page);
  await dialog.getByLabel('Open show file').setInputFiles(showFile);
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await page.evaluate(() => window.stageforgeProbe.hangs())).length).toBe(2);
  const hangs = await page.evaluate(() => window.stageforgeProbe.hangs());
  const trusses = await page.evaluate(() => window.stageforgeProbe.rig().trussPods);
  const heads = (await page.evaluate(() => window.stageforgeProbe.beamAxes())).length;
  expect(heads).toBeGreaterThan(0);

  dialog = await files(page);
  const transfer = page.waitForEvent('download');
  await dialog.getByRole('button', { name: /Rig for consoles and visualizers/ }).click();
  const download = await transfer;
  expect(download.suggestedFilename()).toMatch(/\.mvr$/);
  const path = info.outputPath(download.suggestedFilename());
  await download.saveAs(path);
  const archive = unzipSync(new Uint8Array(await readFile(path)));
  const xml = strFromU8(archive['GeneralSceneDescription.xml']);
  expect(xml).toMatch(/<GeneralSceneDescription verMajor="1" verMinor="6" provider="StageForge"/);
  const payload = JSON.parse(strFromU8(archive['StageForge_show.json']));
  expect(payload.version).toBe(5);
  for (const objects of [payload.stage.layout.trusses, payload.stage.layout.hangs, payload.stage.layout.props]) {
    for (const { id } of objects) {
      expect(id).toMatch(/^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/);
      expect(xml).toContain(`uuid="${id}"`);
    }
  }

  const fresh = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  try {
    const second = await fresh.newPage();
    await second.goto('/?probe');
    const opener = await files(second);
    await opener.getByLabel('Open show file').setInputFiles(path);
    // Wait for the asynchronous import and use the persistent report to verify the outcome.
    await expect(opener).toBeHidden({ timeout: 15_000 });
    // Clean StageForge round trip commits directly with no preflight warnings.
    await expect(second.getByRole('dialog', { name: 'MVR import preflight' })).toHaveCount(0);
    await expect.poll(() => second.evaluate(() => window.stageforgeProbe.rig().trussPods)).toEqual(trusses);
    await expect.poll(() => second.evaluate(() => window.stageforgeProbe.hangs())).toEqual(hangs);
    await expect.poll(async () => (await second.evaluate(() => window.stageforgeProbe.screens())).map(s => s.id).sort()).toEqual(['side-led']);
    await expect.poll(async () => (await second.evaluate(() => window.stageforgeProbe.beamAxes())).length).toBe(heads);

    // Last import report stays viewable from Show files and shows zero warnings.
    const checkDialog = await files(second);
    await checkDialog.getByRole('button', { name: /Last MVR import report.*\(clean\)/ }).click();
    const reportDialog = second.getByRole('dialog', { name: 'Last MVR import report' });
    await expect(reportDialog).toBeVisible();
    await expect(reportDialog).toContainText('No warnings or losses detected');
    await reportDialog.getByRole('button', { name: 'Done' }).click();
    await expect(reportDialog).toBeHidden();
  } finally {
    await fresh.close();
  }
});

test('foreign MVR preflight preserves asymmetric poses and console identity through editor and Viewer reopen @safety', async ({ page }, info) => {
  const scene = `<?xml version="1.0" encoding="UTF-8"?>
<GeneralSceneDescription verMajor="1" verMinor="6" provider="OtherTool" providerVersion="1">
 <Scene><Layers><Layer uuid="11111111-2222-4333-8444-555555555555" name="Club rig"><ChildList>
  <Truss uuid="AAAAAAAA-0000-4000-8000-000000000001" name="Front truss"><Matrix>{1,0,0}{0,1,0}{0,0,1}{0,-1000,4500}</Matrix>
   <Geometries/><FixtureID></FixtureID><FixtureIDNumeric>0</FixtureIDNumeric>
   <ChildList>
    ${[-1234, -333, 70, 910].map((x, i) => `<Fixture uuid="BBBBBBBB-0000-4000-8000-00000000000${i}" name="Spot ${i + 1}">
     <Matrix>{1,0,0}{0,1,0}{0,0,1}{${x},0,-280}</Matrix><GDTFSpec>missing.gdtf</GDTFSpec><GDTFMode>Std</GDTFMode>
     <Focus>CCCCCCCC-0000-4000-8000-000000000001</Focus>
     <FixtureID>Spot-${i + 11}</FixtureID><FixtureIDNumeric>${i + 1}</FixtureIDNumeric><UnitNumber>1</UnitNumber>
     <Addresses><Address break="0">${1 + i * 16}</Address></Addresses></Fixture>`).join('')}
   </ChildList></Truss>
  <FocusPoint uuid="CCCCCCCC-0000-4000-8000-000000000001" name="DSC"><Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,0}</Matrix><Geometries/></FocusPoint>
 </ChildList></Layer></Layers></Scene></GeneralSceneDescription>`;
  const path = info.outputPath('club.mvr');
  await writeFile(path, zipSync({ 'GeneralSceneDescription.xml': strToU8(scene) }));

  await page.goto('/?probe');
  const dialog = await files(page);
  await dialog.getByLabel('Open show file').setInputFiles(path);
  await expect(dialog).toBeHidden();

  const preflight = page.getByRole('dialog', { name: 'MVR import preflight' });
  await expect(preflight).toBeVisible();
  await expect(preflight).toContainText('gdtf-missing');
  await expect(preflight).toContainText('fixture types were guessed');
  await expect(preflight).toContainText('focus point');
  const importBtn = preflight.getByRole('button', { name: 'Import', exact: true });
  await expect(importBtn).toBeEnabled();
  await importBtn.click();
  await expect(preflight).toBeHidden();

  const toast = page.getByText(/Opened Club rig from MVR · 4 fixtures · 1 truss/);
  await expect(toast).toBeVisible();
  await expect(toast).toContainText('fixture types were guessed');
  await expect(page.locator('header').getByText(/^4 fixtures/).first()).toBeVisible();

  await page.getByRole('button', { name: 'Design stage', exact: true }).first().click();
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  await designer.getByLabel('Plan objects').selectOption('t:mvr-truss-1');
  const trussName = designer.getByLabel('Object name', { exact: true });
  await trussName.fill('Edited front truss');
  await trussName.press('Tab');
  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect(designer).toBeHidden();

  // Save and cold-reopen the show before re-exporting MVR.
  const saveDialog = await files(page);
  const jsonTransfer = page.waitForEvent('download');
  await saveDialog.getByRole('button', { name: 'Save show JSON' }).click();
  const jsonDownload = await jsonTransfer;
  const jsonPath = info.outputPath(jsonDownload.suggestedFilename());
  await jsonDownload.saveAs(jsonPath);
  const savedShow = JSON.parse(await readFile(jsonPath, 'utf8'));
  expect(savedShow.version).toBe(18);
  expect(savedShow.rig.trussPods[0].name).toBe('Edited front truss');
  expect(savedShow.interchange?.mvr?.uuids?.['truss:mvr-truss-1']).toBe('AAAAAAAA-0000-4000-8000-000000000001');
  expect(savedShow.interchange?.mvr?.passthrough?.sceneNodes?.some(s => s.includes('CCCCCCCC-0000-4000-8000-000000000001'))).toBe(true);

  await page.reload();
  const reopen = await files(page);
  await reopen.getByLabel('Open show file').setInputFiles(jsonPath);
  await expect(reopen).toBeHidden();
  const headXs = () => page.evaluate(() => window.stageforgeProbe.beamAxes().map(({ origin }) => origin[0]));
  await expect.poll(async () => (await headXs()).length).toBe(4);
  expect((await headXs())[0]).toBeCloseTo(-1.234, 2);
  expect((await headXs())[3]).toBeCloseTo(0.910, 2);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);

  const exportDialog = await files(page);
  const mvrTransfer = page.waitForEvent('download');
  await exportDialog.getByRole('button', { name: /Rig for consoles and visualizers/ }).click();
  const mvrDownload = await mvrTransfer;
  const mvrPath = info.outputPath('reexport-' + mvrDownload.suggestedFilename());
  await mvrDownload.saveAs(mvrPath);
  const reexported = unzipSync(new Uint8Array(await readFile(mvrPath)));
  const reexportedXml = strFromU8(reexported['GeneralSceneDescription.xml']);
  expect(reexportedXml).toContain('AAAAAAAA-0000-4000-8000-000000000001');
  expect(reexportedXml).toContain('BBBBBBBB-0000-4000-8000-000000000000');
  expect(reexportedXml).toContain('CCCCCCCC-0000-4000-8000-000000000001');
  expect(reexportedXml).toContain('<FixtureID>Spot-11</FixtureID>');
  expect(reexportedXml).toContain('<Focus>CCCCCCCC-0000-4000-8000-000000000001</Focus>');
  expect(reexportedXml).toContain('{-1234,-1000,4220}');

  const before = await page.evaluate(() => JSON.stringify({
    rig: window.stageforgeProbe.rig(),
    design: localStorage.getItem('stageforge.design.v1'),
  }));
  const hostile = structuredClone(savedShow);
  hostile.rig.name = 'Rejected rig';
  hostile.rig.trussPods[0].fixtures[0].unitOverrides[0].index = 1;
  await exportDialog.getByLabel('Open show file').setInputFiles({
    name: 'invalid-unit.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(hostile)),
  });
  await expect(exportDialog.getByText(/invalid .*unitOverrides.*index/i)).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify({
    rig: window.stageforgeProbe.rig(),
    design: localStorage.getItem('stageforge.design.v1'),
  }))).toBe(before);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);

  await page.goto('/?view&probe');
  await page.getByLabel('Open show in viewer').setInputFiles(jsonPath);
  await expect.poll(async () => (await headXs()).length).toBe(4);
  expect((await headXs())[0]).toBeCloseTo(-1.234, 2);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('Rig Builder extends and splits floor rows while keeping their authored fixtures in place @safety', async ({ page }) => {
  const show = JSON.parse(await readFile(showFile, 'utf8'));
  show.version = 17;
  show.$schema = show.$schema.replace('v3', 'v17');
  const row = (id, modelName, count, x, spread, start) => ({
    id, modelName, type: 'floor_beam', count, x, spread, z: -1,
    dmxUniverse: 2, dmxStartChannel: start, dmxChannels: 8,
  });
  const free = row('free', 'Open row', 1, 2.772, 0, 101);
  const blocked = row('blocked', 'Occupied row', 2, -2, 4, 201);
  const pose = { x: 0.00034, y: 0.35, z: 0.00091, yaw: 0.4 };
  free.unitOverrides = [{ index: 0, fixtureId: 'Floor-A', pose }];
  blocked.unitOverrides = [{ index: 1, fixtureId: 'Floor-B', pose }];
  show.rig.floorFx = [free, blocked, row('blocker', 'Adjacent fixture', 1, -5, 0, 217)];

  await page.goto('/?probe');
  const open = await files(page);
  await open.getByLabel('Open show file').setInputFiles({
    name: 'floor-rows.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(open).toBeHidden();
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  await page.getByRole('button', { name: 'Add one Open row', exact: true }).click();
  await page.getByRole('button', { name: 'Add one Occupied row', exact: true }).click();
  await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();

  const save = await files(page);
  const transfer = page.waitForEvent('download');
  await save.getByRole('button', { name: 'Save show JSON' }).click();
  const saved = JSON.parse(await readFile(await (await transfer).path(), 'utf8'));
  const rows = saved.rig.floorFx;
  expect(rows).toHaveLength(4);
  expect(rows.find(group => group.id === free.id).count).toBe(2);
  expect(rows.find(group => group.id === blocked.id).count).toBe(2);
  expect(rows.at(-1)).toMatchObject({ modelName: blocked.modelName, count: 1 });
  expect(rows.at(-1).unitOverrides).toBeUndefined();
  for (const original of [free, blocked]) {
    const group = rows.find(group => group.id === original.id);
    expect(group.unitOverrides).toHaveLength(1);
    const [override] = group.unitOverrides;
    expect(override).toMatchObject({
      index: original.unitOverrides[0].index, fixtureId: original.unitOverrides[0].fixtureId,
      pose: { y: pose.y, z: pose.z, yaw: pose.yaw },
    });
    expect(group.x + override.pose.x).toBeCloseTo(original.x + pose.x, 6);
  }
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('authored hung projector housings in the 3D scene follow their mount yaw @safety', async ({ page }) => {
  const show = JSON.parse(await readFile(showFile, 'utf8'));
  show.version = 17;
  show.$schema = show.$schema.replace('v3', 'v17');
  show.rig.trussPods[0].fixtures.push({
    id: 'yawed-projectors', modelName: 'Yawed projector', type: 'laser', count: 2, dmxUniverse: 2, dmxStartChannel: 401,
    unitOverrides: [
      { index: 0, pose: { x: 0.5, y: -0.35, z: 0.25, yaw: Math.PI / 2 } },
      { index: 1, pose: { x: -0.5, y: -0.35, z: 0.25, yaw: Math.PI } },
    ],
  });
  await page.goto('/?probe');
  const open = await files(page);
  await open.getByLabel('Open show file').setInputFiles({
    name: 'projector-poses.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(open).toBeHidden();
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  const exportDialog = await files(page);
  const transfer = page.waitForEvent('download');
  await exportDialog.getByRole('button', { name: '3D scene GLB' }).click();
  const bytes = await readFile(await (await transfer).path());
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  for (const [unit, expectedX, expectedZ] of [[1, 0.62, 0.25], [2, -0.5, 0.13]]) {
    const node = gltf.nodes.find(({ extras }) => extras?.groupId === 'yawed-projectors' && extras.unit === unit);
    expect(node).toBeDefined();
    const [x, , z] = node.translation ?? node.matrix.slice(12, 15);
    expect(x).toBeCloseTo(expectedX, 6);
    expect(z).toBeCloseTo(expectedZ, 6);
  }
});

test('a blocking MVR opens preflight, Cancel leaves rig and saved design byte-identical, and accept-anyway imports and keeps report viewable @safety', async ({ page }, info) => {
  await page.goto('/?probe');
  // Adopt a known v3 show so the desk and prior local recovery have real authored state.
  let dialog = await files(page);
  await dialog.getByLabel('Open show file').setInputFiles(showFile);
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await page.evaluate(() => window.stageforgeProbe.hangs())).length).toBe(2);
  dialog = await files(page);
  await dialog.getByRole('button', { name: 'Save as local design', exact: true }).click();
  await dialog.getByRole('button', { name: 'Close Show files', exact: true }).click();

  // Snapshot localStorage and live probe state before opening the blocking MVR.
  const beforeStorage = await page.evaluate(() => {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      out[k] = localStorage.getItem(k);
    }
    return JSON.stringify(out);
  });
  const beforeProbe = await page.evaluate(() => JSON.stringify({
    hangs: window.stageforgeProbe.hangs(),
    screens: window.stageforgeProbe.screens(),
    beamCount: window.stageforgeProbe.beamAxes().length,
  }));

  // Synthetic blocking MVR: feet-scaled unit-suspect (< 0.5 m) + universe 3 + multi-break + custom fixture numbers + missing GDTF.
  const blockScene = `<?xml version="1.0" encoding="UTF-8"?>
<GeneralSceneDescription verMajor="1" verMinor="6" provider="FeetCAD" providerVersion="1">
 <Scene><Layers><Layer uuid="11111111-2222-4333-8444-555555555555" name="Feet Block Rig"><ChildList>
  <Truss uuid="AAAAAAAA-9999-4000-8000-000000000001" name="LX1">
   <Matrix>{1,0,0}{0,1,0}{0,0,1}{0,6,20}</Matrix>
   <Geometries/><FixtureID></FixtureID><FixtureIDNumeric>0</FixtureIDNumeric>
   <ChildList>
    ${[-15, -5, 5, 15].map((ft, i) => `<Fixture uuid="BBBBBBBB-9999-4000-8000-00000000000${i + 1}" name="Block Spot ${i + 1}">
     <Matrix>{1,0,0}{0,1,0}{0,0,1}{${ft},0,-1}</Matrix><GDTFSpec>missing.gdtf</GDTFSpec><GDTFMode>Std</GDTFMode>
     <FixtureID>${101 + i}</FixtureID><FixtureIDNumeric>${101 + i}</FixtureIDNumeric><UnitNumber>1</UnitNumber>
     <Addresses><Address break="0">${1025 + i * 16}</Address><Address break="1">${1537 + i * 16}</Address></Addresses></Fixture>`).join('')}
   </ChildList>
  </Truss>
 </ChildList></Layer></Layers></Scene></GeneralSceneDescription>`;
  const blockPath = info.outputPath('feet-block.mvr');
  await writeFile(blockPath, zipSync({ 'GeneralSceneDescription.xml': strToU8(blockScene) }));

  // 1) Open the blocking MVR, inspect findings, and Cancel.
  dialog = await files(page);
  await dialog.getByLabel('Open show file').setInputFiles(blockPath);
  await expect(dialog).toBeHidden();

  const preflight = page.getByRole('dialog', { name: 'MVR import preflight' });
  await expect(preflight).toBeVisible();
  await expect(preflight).toContainText('Blocking issues');
  await expect(preflight).toContainText('unit-suspect');
  await expect(preflight).toContainText('gdtf-generic-reserve');
  await expect(preflight).not.toContainText('universe-repatched');
  await expect(preflight).toContainText('break-dropped');
  await expect(preflight).toContainText('fixture-number-lost');

  // Expand affected items to confirm fixture IDs are surfaced.
  const firstDetails = preflight.locator('details.mvr-finding-ids').first();
  await firstDetails.locator('summary').click();
  await expect(firstDetails).toContainText('Block Spot');

  const importBtn = preflight.getByRole('button', { name: 'Import', exact: true });
  await expect(importBtn).toBeDisabled();

  await preflight.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(preflight).toBeHidden();

  // Verify localStorage and live desk probe are byte-identical after Cancel.
  const afterCancelStorage = await page.evaluate(() => {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      out[k] = localStorage.getItem(k);
    }
    return JSON.stringify(out);
  });
  const afterCancelProbe = await page.evaluate(() => JSON.stringify({
    hangs: window.stageforgeProbe.hangs(),
    screens: window.stageforgeProbe.screens(),
    beamCount: window.stageforgeProbe.beamAxes().length,
  }));
  expect(afterCancelStorage).toBe(beforeStorage);
  expect(afterCancelProbe).toBe(beforeProbe);

  // 2) Reopen, tick checkbox, press Escape (= Cancel), verify byte-identical, then reopen and verify checkbox reset.
  dialog = await files(page);
  await dialog.getByLabel('Open show file').setInputFiles(blockPath);
  await expect(dialog).toBeHidden();
  await expect(preflight).toBeVisible();
  await expect(importBtn).toBeDisabled();

  await preflight.getByLabel('Import anyway — the layout will differ').check();
  await expect(importBtn).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(preflight).toBeHidden();

  const afterEscStorage = await page.evaluate(() => {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      out[k] = localStorage.getItem(k);
    }
    return JSON.stringify(out);
  });
  expect(afterEscStorage).toBe(beforeStorage);

  // 3) Reopen again: checkbox must be reset (unchecked, Import disabled), then tick and confirm Import.
  dialog = await files(page);
  await dialog.getByLabel('Open show file').setInputFiles(blockPath);
  await expect(dialog).toBeHidden();
  await expect(preflight).toBeVisible();
  await expect(importBtn).toBeDisabled();

  await preflight.getByLabel('Import anyway — the layout will differ').check();
  await expect(importBtn).toBeEnabled();
  await importBtn.click();
  await expect(preflight).toBeHidden();

  await expect(page.getByText(/Opened Feet Block Rig from MVR · 4 fixtures · 1 truss/)).toBeVisible();
  await expect.poll(async () => (await page.evaluate(() => window.stageforgeProbe.beamAxes())).length).toBe(4);
  const importedDesign = await page.evaluate(() => JSON.parse(localStorage.getItem('stageforge.design.v1') ?? '{}'));
  const priorDesign = JSON.parse(JSON.parse(beforeStorage)['stageforge.design.v1']).current;
  expect(importedDesign.current.rig.name).toBe('Feet Block Rig');
  expect(importedDesign.previous).toEqual(priorDesign);
  const patch = await page.evaluate(() => window.stageforgeProbe.patchOccupancy('resolved').units
    .map(unit => [unit.universe, unit.start, unit.effectiveStart]).sort((a, b) => a[1] - b[1]));
  expect(patch).toEqual([[3, 1, 1], [3, 17, 17], [3, 33, 33], [3, 49, 49]]);

  const filesAfter = await files(page);
  await filesAfter.getByRole('button', { name: /Last MVR import report.*feet-block\.mvr/ }).click();
  const reportDialog = page.getByRole('dialog', { name: 'Last MVR import report' });
  await expect(reportDialog).toBeVisible();
  await expect(reportDialog).toContainText('unit-suspect');
  await expect(reportDialog).toContainText('Blocking issues');
  await reportDialog.getByRole('button', { name: 'Done' }).click();
  await expect(reportDialog).toBeHidden();
});
