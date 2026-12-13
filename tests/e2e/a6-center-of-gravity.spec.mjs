import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const template = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));

function rehearsal() {
  const show = structuredClone(template);
  show.version = 18;
  show.$schema = show.$schema.replace('v3', 'v18');
  delete show.timeline;
  delete show.media;
  delete show.interchange;
  delete show.look.movingGroups;
  show.cues = [];
  show.activeCueId = null;
  Object.assign(show.look, { autoDirector: false, audioReactive: false, movementMode: 'manual', focusMarkId: null, blackout: false, masterDimmer: 0.8 });
  Object.assign(show.look.laser, { enabled: false, audienceScan: false });
  show.rig.name = 'A6 asymmetric rehearsal';
  show.rig.venue = 'arena';
  show.rig.platforms = [{ id: 'deck', name: 'Deck', x: 0, z: 0, width: 16, depth: 10, height: 1.25 }];
  show.rig.props = [];
  show.rig.floorFx = [];
  Object.assign(show.rig.audioRig, { lineArrays: false, subWall: false, djBooth: false, monitorCount: 0, crowdDensity: 0 });
  const truss = {
    shape: 'box', motorized: false, trussProfileId: 'prolyte-h30v', hoistCount: 2,
  };
  show.rig.trussPods = [
    { ...truss, id: 'front', name: 'Front truss', width: 10, x: 4, z: -3, baseY: 9, rotationY: Math.PI / 2,
      motorMinY: 9, motorMaxY: 9, hoistId: 'chainmaster-d8plus-500', fixtures: [
        { id: 'ultra', type: 'beam', modelName: 'MAC Ultra', catalogId: 'martin-mac-ultra-performance',
          dmxMode: 'Standard', dmxChannels: 48, count: 1, dmxUniverse: 1, dmxStartChannel: 1,
          unitOverrides: [{ index: 0, pose: { x: -1, y: -1, z: 1.25, yaw: 0 } }] },
        { id: 'bmfl', type: 'beam', modelName: 'BMFL', catalogId: 'robe-bmfl-spot',
          dmxMode: 'Mode 1 (Standard)', dmxChannels: 41, count: 1, dmxUniverse: 1, dmxStartChannel: 49,
          unitOverrides: [{ index: 0, pose: { x: 3, y: -0.3, z: -0.5, yaw: 0 } }] },
      ] },
    { ...truss, id: 'rear', name: 'Rear truss', width: 6, x: -3, z: -2, baseY: 6, rotationY: 0,
      motorMinY: 6, motorMaxY: 6, hoistId: 'unlisted-hoist', fixtures: [] },
  ];
  show.rig.ledWall.enabled = true;
  show.rig.ledWall.sideWings = false;
  delete show.rig.ledWall.cabinets;
  show.stage = { format: 'stageforge-native-stage', version: 1, walls: [
    { id: 'main-led', x: 5, y: 5, z: -1, width: 4, height: 2 },
  ], screenEvents: [] };
  return show;
}

const readCoG = page => page.evaluate(() => window.stageforgeProbe?.centerOfGravity());
const frameStats = page => page.evaluate(() => new Promise(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const { calls, objects, geometries } = window.stageforgeProbe.renderStats();
    resolve({ calls, objects, geometries });
  }));
}));

function expectCoordinates(actual, expected, axes = ['x', 'y', 'z']) {
  for (const axis of axes) expect(Math.abs(actual[axis] - expected[axis]), axis).toBeLessThanOrEqual(0.01);
}

const selectorFor = marker => marker.scope === 'rig' ? '[data-cog-scope="rig"]' :
  `[data-cog-scope="pod"][data-cog-pod-id="${marker.podId}"]`;

async function expectMarker(element, marker, axes) {
  await expect(element).toHaveCount(1);
  await expect(element).toHaveAttribute('data-cog-coverage', marker.coverage);
  const coordinates = {};
  for (const axis of axes) {
    const value = await element.getAttribute(`data-cog-${axis}`);
    expect(value).toMatch(/^-?\d/);
    coordinates[axis] = Number(value);
  }
  expectCoordinates(coordinates, marker, axes);
}

function formattedCoordinates(marker) {
  return ['x', 'y', 'z'].map(axis => marker[axis].toFixed(2)).join(', ');
}

// Read RFC 4180 fields so commas in solver descriptions cannot shift the coordinate columns.
function readCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { field += '"'; index++; }
      else quoted = !quoted;
    } else if (!quoted && char === ',') {
      row.push(field);
      field = '';
    } else if (!quoted && char === '\n') {
      rows.push([...row, field.replace(/\r$/, '')]);
      row = [];
      field = '';
    } else field += char;
  }
  return rows;
}

async function downloadSupportReactions(page, panel) {
  const pending = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export point loads CSV', exact: true }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/\.point-loads\.csv$/);
  return readFile(await download.path(), 'utf8');
}

test('A6 markers, rigging paperwork, print and Support Reactions CSV agree with the authored show @safety', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => { window.print = () => {}; });
  await page.goto('/?probe=1');
  // Standby safety: before waking the rig, toggling Center of gravity (3D) must never wake standby or start DMX.
  const measure = page.getByTestId('topbar-measure-toggle');
  await measure.click();
  const toggle = page.getByRole('checkbox', { name: 'Center of gravity (3D)', exact: true });
  await expect(toggle).toBeVisible();
  await expect(toggle).not.toBeChecked();
  const standbyBefore = await frameStats(page);
  expect(standbyBefore.calls).toBe(0);
  await toggle.check();
  await expect.poll(async () => (await readCoG(page)).markers.length).toBeGreaterThan(0);
  expect((await frameStats(page)).calls).toBe(0);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  await toggle.uncheck();
  await page.getByRole('button', { name: 'Close measure overlay', exact: true }).click();
  await expect(page.getByTestId('measure-overlay-hud')).toHaveCount(0);

  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  await files.getByLabel('Open show file').setInputFiles({
    name: 'a6.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(rehearsal())),
  });
  await expect(files).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig().name)).toBe('A6 asymmetric rehearsal');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.trussPositions().map(pod => pod.id))).toEqual(['front', 'rear']);

  await expect(page.getByTestId('measure-overlay-hud')).toHaveCount(0);
  expect(await readCoG(page)).toMatchObject({ enabled: false, markers: [] });
  await expect.poll(async () => (await frameStats(page)).calls).toBeGreaterThan(0);
  const defaultStats = await frameStats(page);
  await measure.click();
  await expect(toggle).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await page.getByTestId('measure-toggle-rays').uncheck();
  const before = await frameStats(page);
  await toggle.check();
  await expect.poll(async () => (await readCoG(page)).markers.length).toBe(3);
  const snapshot = await readCoG(page);
  expect(snapshot).toMatchObject({ enabled: true, coverage: 'incomplete' });
  expect(snapshot.unknownReasons.join('\n')).toContain('unlisted-hoist');
  await expect(page.getByTestId('measure-cog-readout')).toBeVisible();
  await expect(page.getByTestId('measure-cog-warning')).toContainText(/incomplete/i);
  await expect.poll(async () => (await frameStats(page)).calls).toBeGreaterThan(before.calls);

  const front = snapshot.markers.find(marker => marker.podId === 'front');
  const rear = snapshot.markers.find(marker => marker.podId === 'rear');
  const overall = snapshot.markers.find(marker => marker.scope === 'rig');
  expect(front.coverage).toBe('estimated');
  expect(rear.coverage).toBe('incomplete');
  expectCoordinates(front, { x: 4 + 41.45 / 160, y: 9 - 61.58 / 160, z: -3 - 72.4 / 160 });
  expectCoordinates(rear, { x: -3, y: 6, z: -2 });
  const wallMass = 4 * 2 * 62 / 2.20462;
  const wall = { x: 5, y: 5, z: -1 };
  const modeled = axis => (front[axis] * 160 + rear[axis] * 42 + wall[axis] * wallMass) / (202 + wallMass);
  expectCoordinates(overall, { x: modeled('x'), y: modeled('y'), z: modeled('z') });
  expect(front.deckY).toBe(1.25);
  expect(overall.coverage).toBe('incomplete');
  await expect(page.getByTestId('measure-cog-readout')).toContainText(
    `X ${overall.x.toFixed(2)} · Y ${overall.y.toFixed(2)} · Z ${overall.z.toFixed(2)} m`,
  );

  await toggle.uncheck();
  await expect.poll(() => readCoG(page)).toMatchObject({ enabled: false, markers: [] });
  await expect.poll(() => frameStats(page)).toEqual(before);
  await page.getByRole('button', { name: 'Close measure overlay', exact: true }).click();
  await expect(page.getByTestId('measure-overlay-hud')).toHaveCount(0);
  await expect.poll(() => frameStats(page)).toEqual(defaultStats);

  await page.getByRole('button', { name: 'Gear, cost and crew', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Gear & production' });
  await dialog.getByRole('tab', { name: /Rigging & power/ }).click();
  const rigging = dialog.getByRole('tabpanel', { name: /Rigging & power/ });
  await expect(rigging.getByTestId('center-of-gravity-warning')).toContainText(/incomplete/i);
  for (const marker of snapshot.markers) {
    const row = rigging.locator(selectorFor(marker));
    await expectMarker(row, marker, ['x', 'y', 'z']);
    await expect(row).toContainText(formattedCoordinates(marker));
  }
  const csv = await downloadSupportReactions(page, rigging);
  expect(csv.startsWith('\uFEFF')).toBe(false);

  await dialog.getByRole('tab', { name: 'Paperwork', exact: true }).click();
  const paperwork = dialog.getByRole('tabpanel', { name: /Paperwork/ });
  await paperwork.getByRole('radio', { name: /Plot plan/ }).click({ force: true });
  const plot = paperwork.getByTestId('plot-plan-svg');
  for (const marker of snapshot.markers) {
    const target = plot.locator(selectorFor(marker));
    await expectMarker(target, marker, ['x', 'z']);
    await expect(target.locator('circle').last()).toBeVisible();
  }
  await expect(plot.locator(selectorFor(overall))).toContainText(/incomplete/i);

  await paperwork.getByRole('radio', { name: /Power & load/ }).click({ force: true });
  await expect(paperwork.getByTestId('center-of-gravity-warning')).toContainText(/incomplete/i);
  for (const marker of snapshot.markers) await expectMarker(paperwork.locator(selectorFor(marker)), marker, ['x', 'y', 'z']);
  expect(await downloadSupportReactions(page, paperwork)).toBe(csv);

  await paperwork.getByRole('button', { name: 'Print sheet', exact: true }).click();
  await page.emulateMedia({ media: 'print' });
  const print = page.locator('.print-sheet [data-paperwork-section="power"]');
  await expect(print.getByTestId('center-of-gravity-warning')).toContainText(/incomplete/i);
  for (const marker of snapshot.markers) {
    const row = print.locator(selectorFor(marker));
    await expectMarker(row, marker, ['x', 'y', 'z']);
    await expect(row).toContainText(formattedCoordinates(marker));
  }
  await page.emulateMedia({ media: 'screen' });

  const rows = readCsv(csv);
  const headerIndex = rows.findIndex(row => row.includes('Suspended CoG X (m)'));
  expect(headerIndex).toBeGreaterThan(0);
  const header = rows[headerIndex];
  for (const marker of snapshot.markers) {
    const row = rows.slice(headerIndex + 1).find(row => marker.scope === 'rig' ? row[0] === 'Rig' : row[0] === 'Pod' && row.includes(marker.podId));
    expect(row).toBeDefined();
    expect(row).toContain(marker.coverage);
    const values = Object.fromEntries(['x', 'y', 'z'].map(axis => [axis, Number(row[header.indexOf(`Suspended CoG ${axis.toUpperCase()} (m)`)])]));
    expectCoordinates(values, marker);
  }
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  expect(errors).toEqual([]);
});
