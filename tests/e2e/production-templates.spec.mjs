import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';

test.describe.configure({ mode: 'parallel' });

const source = JSON.parse(await readFile(
  new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8',
));
source.look = { ...source.look, blackout: false, beamIntensity: 0.65, masterDimmer: 0.8, audioReactive: false };
const shaHex = (buf) => createHash('sha256').update(buf).digest('hex');

async function filesDialog(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  return page.getByRole('dialog', { name: 'Show files' });
}

async function openUpload(page, name, mimeType, buffer, viewer = false) {
  const files = await filesDialog(page);
  await files.getByLabel(viewer ? 'Open show in viewer' : 'Open show file').setInputFiles({ name, mimeType, buffer });
  return files;
}

async function downloadShowJson(page) {
  const files = await filesDialog(page);
  const pending = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show JSON', exact: true }).click();
  const dl = await pending;
  const text = await readFile(await dl.path(), 'utf8');
  await files.getByRole('button', { name: 'Close Show files' }).click();
  return JSON.parse(text);
}

test('production template saves, instantiates twice with disjoint IDs and independent edits, and is rejected by Pitch Viewer & XR', async ({ page }) => {
  const show = structuredClone(source);
  show.version = 20;
  show.$schema = show.$schema.replace('v3', 'v20');
  show.rig.name = 'Template Arena Rehearsal';

  const sourceUnitId = '00000000-0000-4000-8000-000000000011';
  const sourceLayerId = '00000000-0000-4000-8000-000000000022';
  const sourceClassId = '00000000-0000-4000-8000-000000000033';
  const podId = show.rig.trussPods[0].id;
  const groupId = show.rig.trussPods[0].fixtures[0].id;
  const hungKey = `fixture:${JSON.stringify(['pod', podId, groupId, 0])}`;
  const platformFocusId = `platform:${show.rig.platforms?.[0]?.id ?? 'main'}`;

  show.rig.trussPods[0].fixtures[0].unitOverrides = [
    { index: 0, unitId: sourceUnitId, label: 'Hero Spot', focusMarkId: platformFocusId, pose: { x: -1.5, y: 0, z: 0, yaw: 0 } },
  ];
  show.look.movementMode = 'manual';
  show.look.focusMarkId = platformFocusId;
  show.stage.organization = {
    layers: [{ id: sourceLayerId, name: 'Front Lights' }],
    classes: [{ id: sourceClassId, name: 'Key' }],
    members: [
      { object: `fixture:${sourceUnitId}`, layerId: sourceLayerId, classIds: [sourceClassId], fields: { purpose: 'Front Key' } },
      { object: 'wall:side-led', layerId: sourceLayerId },
    ],
  };

  await page.goto('/?probe');
  await expect(await openUpload(
    page,
    'source.stageforge.show.json',
    'application/json',
    Buffer.from(JSON.stringify(show)),
  )).toBeHidden();

  // Save a production template and capture its downloaded bytes.
  const files = await filesDialog(page);
  const pendingDownload = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save production template', exact: true }).click();
  const download = await pendingDownload;
  expect(download.suggestedFilename().endsWith('.stageforge.template.zip')).toBe(true);
  const templateBytes = await readFile(await download.path());
  const templateHash = shaHex(templateBytes);

  const archive = unzipSync(new Uint8Array(templateBytes));
  const manifest = JSON.parse(strFromU8(archive['manifest.json']));
  expect(manifest.format).toBe('stageforge-template');
  expect(manifest.version).toBe(2);
  expect(manifest.media).toEqual([]);
  await files.getByRole('button', { name: 'Close Show files' }).click();

  // Instantiate Copy A from the saved template.
  await expect(await openUpload(
    page,
    'tour.stageforge.template.zip',
    'application/zip',
    templateBytes,
  )).toBeHidden();
  await expect(page.getByText(/New show from template/).first()).toBeVisible();

  const copyA = await downloadShowJson(page);
  const unitIdA = copyA.rig.trussPods[0].fixtures[0].unitOverrides[0].unitId;
  const layerIdA = copyA.stage.organization.layers[0].id;
  const classIdA = copyA.stage.organization.classes[0].id;
  expect(unitIdA).not.toBe(sourceUnitId);
  expect(layerIdA).not.toBe(sourceLayerId);
  expect(classIdA).not.toBe(sourceClassId);
  expect(copyA.stage.organization.members[0].object).toBe(`fixture:${unitIdA}`);
  expect(copyA.stage.organization.members[0].layerId).toBe(layerIdA);
  expect(copyA.stage.organization.members[0].classIds).toEqual([classIdA]);
  expect(copyA.rig.trussPods[0].fixtures[0].unitOverrides[0].focusMarkId).toBe(platformFocusId);

  // Move the fixture in Copy A through Rig Builder and confirm its saved coordinates moved.
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  const hung = page.locator('details:has(> summary:text-is("Edit fixture units"))')
    .filter({ has: page.locator(`option[value='${hungKey}']`) });
  await hung.getByText('Edit fixture units', { exact: true }).click();
  await hung.getByLabel('Fixture unit', { exact: true }).selectOption(hungKey);
  await hung.getByLabel('Fixture X (m)', { exact: true }).fill('2.25');
  await hung.getByRole('button', { name: 'Save fixture unit', exact: true }).click();
  await expect(hung.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close Rig Builder' }).click();

  const copyAMoved = await downloadShowJson(page);
  expect(copyAMoved.rig.trussPods[0].fixtures[0].unitOverrides[0].pose.x).toBe(2.25);
  expect(copyAMoved.rig.trussPods[0].fixtures[0].unitOverrides[0].unitId).toBe(unitIdA);

  // Instantiate Copy B from the exact same template bytes; dirty Copy A MUST prompt before discard.
  let discardPrompt = '';
  page.once('dialog', async (d) => {
    discardPrompt = d.message();
    await d.accept();
  });
  await expect(await openUpload(
    page,
    'tour.stageforge.template.zip',
    'application/zip',
    templateBytes,
  )).toBeHidden();
  expect(discardPrompt).toMatch(/discard unsaved changes/i);

  const copyB = await downloadShowJson(page);
  const unitIdB = copyB.rig.trussPods[0].fixtures[0].unitOverrides[0].unitId;
  const layerIdB = copyB.stage.organization.layers[0].id;
  const classIdB = copyB.stage.organization.classes[0].id;
  expect(unitIdB).not.toBe(sourceUnitId);
  expect(unitIdB).not.toBe(unitIdA);
  expect(layerIdB).not.toBe(layerIdA);
  expect(classIdB).not.toBe(classIdA);
  expect(copyB.rig.trussPods[0].fixtures[0].unitOverrides[0].pose.x).toBe(-1.5);
  expect(copyB.rig.trussPods[0].fixtures[0].unitOverrides[0].focusMarkId).toBe(platformFocusId);
  expect(copyB.stage.organization.members[0].object).toBe(`fixture:${unitIdB}`);
  expect(shaHex(templateBytes)).toBe(templateHash);

  // Pitch Viewer MUST reject both `.stageforge.template.zip` and a template renamed to `.stageforge.zip`.
  for (const name of ['tour.stageforge.template.zip', 'renamed.stageforge.zip']) {
    const viewerFiles = await openUpload(page, name, 'application/zip', templateBytes, true);
    await expect(viewerFiles).toBeVisible();
    await expect(viewerFiles.getByRole('status')).toContainText(/Production templates must be opened on the StageForge desk/);
    await viewerFiles.getByRole('button', { name: 'Close Show files' }).click();
  }

  // Standalone XR MUST reject a production template bundle (even renamed to `.stageforge.zip`).
  await page.goto('/xr-show.html?show=signal-tower');
  const xrInput = page.getByTestId('xr-open-bundle-input');
  await expect(xrInput).toBeAttached({ timeout: 15_000 });
  await xrInput.setInputFiles({
    name: 'renamed.stageforge.zip',
    mimeType: 'application/zip',
    buffer: templateBytes,
  });
  await expect(page.getByText(/Production templates must be opened on the StageForge desk/i).first()).toBeVisible();
});
