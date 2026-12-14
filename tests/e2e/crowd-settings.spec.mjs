import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { detailedHumanShow } from '../fixtures/detailed-human-show.mjs';

const crowd = page => page.evaluate(() => window.stageforgeProbe.crowd());

async function openShow(page, show) {
  const files = page.getByRole('dialog', { name: 'Show files' });
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await files.getByLabel('Open show file').setInputFiles({
    name: 'crowd-settings.stageforge.show.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(files).toBeHidden();
}

async function downloadFile(page, label) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show files' });
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: label }).click();
  const bytes = await readFile(await (await download).path());
  await dialog.getByRole('button', { name: 'Close Show files' }).click();
  return bytes;
}

async function changeField(dialog, label, value) {
  const field = dialog.getByLabel(label, { exact: true });
  await field.fill(String(value));
  await field.press('Tab');
  await expect(field).toHaveValue(String(value));
}

test('crowd controls save, reopen and restore the same crowd without changing the stage GLB @safety', async ({ page }) => {
  const show = await detailedHumanShow();
  delete show.crowd;
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.crowd)).toBe('function');
  await openShow(page, show);
  await expect.poll(async () => (await crowd(page)).count).toBe(0);
  await page.evaluate(() => {
    window.stageforgeProbe.setRenderSettings({ detailedHumans: false });
    window.stageforgeProbe.setPreviewFramesPaused(true);
    window.stageforgeProbe.rebuildRig();
  });
  const baseline = await downloadFile(page, '3D scene GLB');

  await page.getByRole('button', { name: 'Design stage', exact: true }).click();
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  await designer.getByRole('button', { name: 'Set crowd density and variety' }).click();
  const settings = designer.getByRole('region', { name: 'Saved crowd settings' });
  await changeField(settings, 'Total crowd count', 40);
  await changeField(settings, 'Phone holder share', 10);
  await changeField(settings, 'Mascot costume share', 20);
  await expect(settings.getByLabel('Seated share')).toHaveCount(0);
  await expect(settings.getByLabel('Phone holder share')).toHaveAttribute('max', '80');
  await settings.getByText('Detailed character weights', { exact: true }).click();
  const dastar = settings.getByLabel('Dastar, beard and padded jacket', { exact: true });
  await expect(dastar).toHaveValue('1');
  await dastar.scrollIntoViewIfNeeded();
  await expect.poll(() => dastar.locator('xpath=ancestor::div[contains(@class,"sd-crowd-character")]//img')
    .evaluate(img => [img.naturalWidth, img.naturalHeight])).toEqual([112, 144]);
  await changeField(settings, 'Dastar, beard and padded jacket', 15);
  await settings.getByRole('button', { name: 'Worldwide mix' }).click();
  await expect(dastar).toHaveValue('1');
  await dastar.fill('150');
  await dastar.press('Tab');
  await expect(dastar).toHaveAttribute('aria-invalid', 'true');
  await settings.getByRole('button', { name: 'Worldwide mix' }).click();
  await expect(dastar).toHaveValue('1');
  await expect(dastar).toHaveAttribute('aria-invalid', 'false');
  await changeField(settings, 'Dastar, beard and padded jacket', 100);
  const flamingoLabel = 'Flamingo head and white jumpsuit';
  await changeField(settings, flamingoLabel, 100);
  const flamingo = settings.getByLabel(flamingoLabel, { exact: true });
  await flamingo.scrollIntoViewIfNeeded();
  await expect.poll(() => flamingo.locator('xpath=ancestor::div[contains(@class,"sd-crowd-character")]//img')
    .evaluate(img => [img.naturalWidth, img.naturalHeight])).toEqual([112, 144]);
  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect(designer).toBeHidden();
  await expect.poll(async () => (await crowd(page)).count).toBe(40);
  const before = (await crowd(page)).transforms;
  expect(before.filter(person => person.phone)).toHaveLength(4);
  expect(before.filter(person => person.detailedVariant)).toHaveLength(28);
  const character = before.find(person => person.detailedVariant?.startsWith('dastar-'));
  expect(character).toBeDefined();
  expect(before.some(person => person.detailedVariant?.startsWith('f-bird-flamingo-'))).toBe(true);

  const saved = JSON.parse((await downloadFile(page, 'Save show JSON')).toString('utf8'));
  expect(saved.version).toBe(25);
  expect(saved.crowd.settings).toMatchObject({
    totalCount: 40, seatedPercent: 0, phonePercent: 10, costumePercent: 20,
    characterWeights: { dastar: 100, cargo: 1, 'f-bird-flamingo': 100 },
  });
  expect(saved.crowd.settings.detailedHumans).toBeUndefined();
  await openShow(page, show);
  await expect.poll(async () => (await crowd(page)).count).toBe(0);
  await openShow(page, saved);
  await expect.poll(async () => (await crowd(page)).transforms).toEqual(before);

  await page.evaluate(() => window.stageforgeProbe.rebuildRig());
  const procedural = await downloadFile(page, '3D scene GLB');
  expect(procedural.equals(baseline)).toBe(true);
  await page.evaluate(({ x, z }) => {
    const probe = window.stageforgeProbe;
    probe.allowDetailedHumansOnSoftware(true);
    probe.setCameraPose([x, 2.5, z - 4.6], [x, 1, z]);
    probe.setRenderSettings({ detailedHumans: true });
    probe.setPreviewFramesPaused(false);
  }, character);
  const rendersRebuilds = lod => expect.poll(async () => {
    const { promotions, warning } = (await crowd(page)).detailedHumans;
    return {
      dastar: promotions.some(person => person.lod === lod && person.variant.startsWith('dastar-')),
      costume: promotions.some(person => person.lod === lod && person.variant.startsWith('costume-')),
      warning,
    };
  }, { timeout: 20_000 }).toEqual({ dastar: true, costume: true, warning: false });
  await rendersRebuilds('near');
  await page.evaluate(({ x, z }) => window.stageforgeProbe.setCameraPose([x, 3, z + 35], [x, 1, z]), character);
  await rendersRebuilds('far');
  await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(true));
  const detailed = await downloadFile(page, '3D scene GLB');
  await page.evaluate(() => window.stageforgeProbe.setRenderSettings({ detailedHumans: false }));
  const sameFrameProcedural = await downloadFile(page, '3D scene GLB');
  expect(detailed.equals(sameFrameProcedural)).toBe(true);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('an arena show with an old seated share can edit shares and place characters @safety', async ({ page }) => {
  const show = await detailedHumanShow();
  show.version = 16;
  show.$schema = show.$schema.replace(/show-v\d+/, 'show-v16');
  const front = show.rig.stageDepth / 2;
  show.crowd.zones = [{
    id: 'floor', kind: 'standing', rect: { minX: -8, maxX: 8, minZ: front + 4, maxZ: front + 18 },
    modelWeights: [{ weight: 1, modelId: 'stageforge-human-v1' }], occupancy: 1,
  }];
  show.crowd.placements = [];
  show.crowd.settings = {
    totalCount: 40, seatedPercent: 50, phonePercent: 0, costumePercent: 0,
    characterWeights: Object.fromEntries([
      'button-up', 'cargo', 'cropped-jacket', 'dastar', 'denim', 'flannel', 'grey-bob', 'head-wrap',
      'hearing-aid', 'hijab', 'kippah', 'kurta', 'sweater', 'undercut', 'wide-leg', 'windbreaker',
    ].map(id => [id, 1])),
  };
  await page.goto('/?probe');
  await openShow(page, show);
  await expect.poll(async () => (await crowd(page)).count).toBe(40);
  await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(true));
  await page.getByRole('button', { name: 'Design stage', exact: true }).click();
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  const settings = designer.getByRole('region', { name: 'Saved crowd settings' });
  await expect(settings.getByLabel('Seated share')).toHaveCount(0);
  await settings.getByText('Detailed character weights', { exact: true }).click();
  const flamingoLabel = 'Flamingo head and white jumpsuit';
  await expect(settings.getByLabel(flamingoLabel, { exact: true })).toHaveValue('0');
  await changeField(settings, flamingoLabel, 1);
  await changeField(settings, flamingoLabel, 0);
  await changeField(settings, 'Phone holder share', 60);
  await designer.getByLabel('Crowd floor X').fill('0');
  await designer.getByLabel('Crowd floor Z').fill(String(front + 1));
  await designer.getByRole('button', { name: 'Place character', exact: true }).click();
  await expect(designer.getByText('40 of 40 requested people placed.', { exact: false })).toBeVisible();
  await designer.getByRole('button', { name: 'Apply design' }).click();
  await expect(designer).toBeHidden();
  const saved = JSON.parse((await downloadFile(page, 'Save show JSON')).toString('utf8'));
  expect(saved.crowd.settings).toMatchObject({ seatedPercent: 0, phonePercent: 60, totalCount: 40 });
  expect(saved.version).toBe(16);
  expect(saved.crowd.placements).toHaveLength(1);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});
