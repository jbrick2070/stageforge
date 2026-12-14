import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { detailedHumanShow } from '../fixtures/detailed-human-show.mjs';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';

async function openStudio(page) {
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.missingExportRoles)).toBe('function');
  const desk = page.getByTitle('Show desk (H)', { exact: true });
  const files = page.getByRole('button', { name: 'Show files', exact: true });
  await expect(desk.or(files).first()).toBeVisible();
  if (!(await files.isVisible())) await desk.click();
}

async function openShow(page, file) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show files' });
  await dialog.getByLabel('Open show file').setInputFiles(file);
  await expect(dialog).toBeHidden({ timeout: 30_000 });
}

async function exportStage(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show files' });
  await expect(dialog.getByText(/Audience and lighting preview are excluded/)).toBeVisible();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '3D scene GLB' }).click();
  const bytes = await readFile(await (await download).path());
  await dialog.getByRole('button', { name: 'Close Show files' }).click();
  return bytes;
}

for (const [stage, rigName] of [
  ['Signal Tower', 'Signal Tower Broadcast Rig'],
  ['Festival Mainstage', 'Festival Mainstage Mega-Rig'],
  ['Arena Rock', 'Arena World Tour Rig'],
  ['1928 cast', null],
]) {
  test(`${stage} assigns an export role to every renderable @safety`, async ({ page }) => {
    await openStudio(page);
    if (stage === 'Arena Rock') await openLegacyArena(page);
    if (stage === 'Festival Mainstage') {
      await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
      await page.getByRole('button', { name: rigName }).click();
      await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();
    }
    if (stage === '1928 cast') {
      const path = 'public/examples/steamboat-willie.stageforge.show.json';
      const show = JSON.parse(await readFile(path, 'utf8'));
      await openShow(page, path);
      await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe(show.rig.name);
      const cast = show.crowd.placements.map(placement => `explicit:${placement.id}`);
      await expect.poll(() => page.evaluate(ids => {
        const crowd = window.stageforgeProbe.crowd();
        const active = new Set(crowd.batches.flatMap(batch => batch.placementIds));
        return ids.filter(id => active.has(id));
      }, cast)).toEqual(cast);
      expect(await page.evaluate(() => window.stageforgeProbe.crowd().count)).toBeGreaterThan(cast.length);
      expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
      const bytes = await exportStage(page);
      const { nodes, cameras, extensions } = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
      const names = nodes.map(node => node.name);
      for (const name of ['Venue', 'Stage and PA', 'Main stage deck', 'Truss structure',
        'Optical lens', 'Subwoofer 1', 'DJ booth', 'Inflatable tentacle', 'Stair treads']) {
        expect(names).toContain(name);
      }
      expect(names.filter(name => name === 'Deck access')).toHaveLength(1);
      expect(names.some(name => /^(Front deck trim|Stair audience|Pleated deck skirt|Aluminium deck frame)/.test(name))).toBe(false);
      expect(names.some(name => /^(Curved )?LED wall$/.test(name))).toBe(true);
      expect(names.filter(name => name === 'Truss structure')).toHaveLength(show.rig.trussPods.length);
      expect(names.filter(name => name === 'Inflatable tentacle')).toHaveLength(show.rig.props.length);
      const fixtureGroups = [...show.rig.trussPods.flatMap(pod => pod.fixtures), ...show.rig.floorFx];
      for (const group of fixtureGroups) {
        const fixtures = nodes.filter(node => node.extras?.groupId === group.id);
        expect(fixtures.map(node => node.name)).toEqual(
          Array.from({ length: group.count }, (_, index) => `${group.modelName} ${index + 1}`));
      }
      expect(names.filter(name => /^(Line array|Speaker hang)/.test(name))).toHaveLength(2);
      expect(names.some(name => /^(Crowd|Render batches|Volumetric beam|Neon architecture batch|ILDA laser projection)/i.test(name))).toBe(false);
      expect(cameras).toBeUndefined();
      expect(extensions?.KHR_lights_punctual).toBeUndefined();
    } else {
      await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe(rigName);
      if (stage === 'Signal Tower' || stage === 'Arena Rock') {
        await page.getByRole('button', { name: /Arena Rock/ }).first().click();
        await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().deckDetailActive)).toBe(true);
      }
    }
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.missingExportRoles())).toEqual([]);
    expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  });
}

test('stage GLB bytes are identical across crowd densities and authored layouts @safety', async ({ page }) => {
  await openStudio(page);
  const authored = await detailedHumanShow();
  // Use the same rig and rebuild pose for each crowd variant.
  const variants = [
    { ...authored, crowd: undefined, rig: { ...authored.rig, audioRig: { ...authored.rig.audioRig, crowdDensity: 0 } } },
    { ...authored, crowd: undefined, rig: { ...authored.rig, audioRig: { ...authored.rig.audioRig, crowdDensity: 0.6 } } },
    authored,
    { ...authored, crowd: { ...authored.crowd, placements: authored.crowd.placements.slice(0, 8) } },
  ];
  await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(true));
  const exports = [];
  for (const show of variants) {
    await openShow(page, {
      name: 'crowd-variant.stageforge.show.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(show)),
    });
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().audioRig.crowdDensity))
      .toBe(show.rig.audioRig.crowdDensity);
    if (show.crowd) {
      await expect.poll(() => page.evaluate(() => window.stageforgeProbe.crowd().count))
        .toBe(show.crowd.placements.length);
    }
    await page.evaluate(() => window.stageforgeProbe.rebuildRig());
    exports.push(await exportStage(page));
  }
  const [baseline, ...variantsGlb] = exports;
  const json = JSON.parse(baseline.toString('utf8', 20, 20 + baseline.readUInt32LE(12)));
  expect(json.nodes.some(node => node.name === 'Venue')).toBe(true);
  for (const bytes of variantsGlb) expect(bytes.equals(baseline)).toBe(true);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});
