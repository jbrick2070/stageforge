import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const desk = page => page.getByRole('complementary', { name: 'APC40 mkII Deep House performance' });
const controls = page => page.getByRole('group', { name: 'Spotlight controls', exact: true });
const chooser = page => controls(page).getByRole('combobox', { name: 'Moving spotlight', exact: true });
const slider = (page, name) => controls(page).getByRole('slider', { name, exact: true });
const files = page => page.getByRole('dialog', { name: 'Show files', exact: true });
const layer = page => page.getByTestId('spotlight-input-layer');

async function openSpotlight(page) {
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto('/?probe');
  await button(page, 'Show files').click();
  await button(files(page), 'Open Deep House rehearsal').click();
  await expect(files(page)).toBeHidden();
  await desk(page).getByText('Spotlight', { exact: true }).click();
  await expect.poll(() => chooser(page).locator('option').count()).toBeGreaterThan(2);
}

const sample = (page, count = 5, dt = 100) => page.evaluate(([count, dt]) => {
  const p = window.stageforgeProbe;
  for (let i = 0; i < count; i++) p.stepAndReadLuminance(dt);
  return {
    fixtures: p.measureSnapshot().units,
    cue: p.activeCueId(),
    buffers: { simulated: p.simulatedDmxSnapshot?.(), legacy: p.dmxSnapshot(),
      physical: p.physicalDmxSnapshot(), serial: p.serialDmxSnapshot?.() },
  };
}, [count, dt]);
const fixture = (snapshot, id) => snapshot.fixtures.find(unit => unit.unitId === id);
const distance = (first, second) => Math.hypot(first.x - second.x, first.y - second.y, first.z - second.z);
const pointsAt = (unit, [x, y, z]) => {
  const v = [x - unit.lensOrigin.x, y - unit.lensOrigin.y, z - unit.lensOrigin.z];
  return (unit.direction.x * v[0] + unit.direction.y * v[1] + unit.direction.z * v[2]) / Math.hypot(...v);
};
const encode = (degrees, limit) => Math.round(255 * Math.max(0, Math.min(1, (degrees + limit) / (2 * limit))));
const previewAxes = unit => [encode(unit.panDeg, 270), encode(unit.tiltDeg, 135)];
const measureDmx = unit => [unit.panDmx, unit.tiltDmx];
const simulatedAxes = (snapshot, start) => snapshot.buffers.simulated[3].slice(start - 1, start + 1);
const patchStart = (page, id) => page.evaluate(id =>
  window.stageforgeProbe.patchOccupancy('resolved').units.find(unit => unit.unitId === id).effectiveStart, id);
const deck = [[2.7, 0.82, 0.4], [4.4, 0.82, 1.5]];

test('Spotlight picks one mounted beam, drags across the stage, sweeps and releases to its moving cue @safety @dev-probe', async ({ page }, info) => {
  test.skip(process.env.PW_PRODUCTION === '1', 'Precise spotlight pick and projection coordinates require development probes.');
  test.setTimeout(120_000);
  await page.clock.install();
  await openSpotlight(page);
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([2, 6.8, 14], [-2, 3.9, -1]));
  // Margin covers contended workers: pauseAt rejects a target the fake clock has already passed.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 2_000);
  await button(controls(page), 'Pick in preview').press('Enter');
  await expect(layer(page)).toBeVisible();
  const pick = await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    const mounted = new Set(probe.patchOccupancy('resolved').units.filter(unit => unit.groupId === 'deep-house-beams').map(unit => unit.unitId));
    return probe.spotlightPickPoints().filter(point => mounted.has(point.unitId) &&
      document.elementFromPoint(point.x, point.y)?.getAttribute('data-testid') === 'spotlight-input-layer')
      .sort((a, b) => b.x - a.x)[0];
  });
  expect(pick, 'a resolved mounted lamp is reachable in the visible preview').toBeDefined();
  await page.mouse.click(pick.x, pick.y);
  await expect(chooser(page)).toHaveValue(pick.unitId);
  await expect(layer(page)).toHaveCount(0);
  const initial = await sample(page);
  const selected = fixture(initial, pick.unitId);
  const sibling = initial.fixtures.find(unit => unit.groupId === selected.groupId && unit.unitId !== selected.unitId);
  expect(selected.emittedVisible).toBe(true);
  expect(sibling).toBeDefined();

  await button(controls(page), 'Aim in preview').press('Enter');
  await expect(layer(page)).toBeVisible();
  const targets = await page.evaluate(points => points.map(point => window.stageforgeProbe.spotlightProjectPoint(...point)), deck);
  for (const target of targets) {
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute('data-testid'), target))
      .toBe('spotlight-input-layer');
  }
  await page.mouse.move(targets[0].x, targets[0].y);
  await page.mouse.down();
  await page.mouse.move(targets[1].x, targets[1].y, { steps: 5 });
  // Captured movement outside the stage must preserve the last valid deck point.
  await page.mouse.move(2, 2);
  await page.mouse.up();
  await expect(layer(page)).toHaveCount(0);
  const aimed = await sample(page, 8);
  expect(aimed.cue).toBe(initial.cue);
  expect(pointsAt(fixture(aimed, pick.unitId), deck[1])).toBeGreaterThan(0.995);
  expect(distance(fixture(aimed, pick.unitId).direction, selected.direction)).toBeGreaterThan(0.12);

  await button(desk(page).getByRole('group', { name: 'Scene buttons' }), 'Groove').press('Enter');
  const next = await sample(page, 10);
  expect(next.cue).toBe('deep-house-groove');
  const nextAim = fixture(next, pick.unitId);
  expect(nextAim.lensOrigin.y).toBeGreaterThan(fixture(aimed, pick.unitId).lensOrigin.y + 0.15);
  expect(pointsAt(nextAim, deck[1])).toBeGreaterThan(0.995);
  expect(distance(fixture(next, sibling.unitId).direction, sibling.direction)).toBeGreaterThan(0.07);
  const start = await patchStart(page, pick.unitId);
  expect(measureDmx(nextAim)).toEqual(simulatedAxes(next, start));
  expect(previewAxes(nextAim)).not.toEqual(simulatedAxes(next, start));
  const imagePath = info.outputPath('preview-spotlight.png');
  await page.screenshot({ path: imagePath });
  await info.attach('Preview Spotlight', { path: imagePath, contentType: 'image/png' });

  const sweep = button(controls(page), 'Sweep');
  await sweep.press('Enter');
  await slider(page, 'Sweep speed').press('End');
  await expect(slider(page, 'Sweep speed')).toHaveValue('100');
  const swept = await sample(page, 3, 62);
  expect(Math.abs(fixture(swept, pick.unitId).panDeg - nextAim.panDeg)).toBeGreaterThan(0.07 * 180 / Math.PI);
  await button(controls(page), 'Pick in preview').press('Enter');
  await expect(layer(page)).toBeVisible();
  const sameHead = await page.evaluate(id => window.stageforgeProbe.spotlightPickPoints().find(point => point.unitId === id), pick.unitId);
  await page.mouse.click(sameHead.x, sameHead.y);
  await expect(layer(page)).toHaveCount(0);
  await expect(sweep).toHaveAttribute('aria-pressed', 'true');
  await expect(chooser(page)).toHaveValue(pick.unitId);
  await button(controls(page), 'Return to cue').press('Enter');
  const released = await sample(page, 26, 1000 / 60);
  const current = fixture(released, pick.unitId);
  expect(previewAxes(current)).toEqual(simulatedAxes(released, start));
  await expect(button(controls(page), 'Return to cue')).toBeDisabled();
});

async function expectMonitorAxes(page, id, [pan, tilt]) {
  const start = await patchStart(page, id);
  const drawer = page.getByRole('complementary', { name: 'DMX monitor', exact: true });
  await button(page, 'DMX monitor').press('Enter');
  await drawer.getByLabel('Extended DMX universe').selectOption('3');
  await drawer.getByTestId('dmx-monitor-mode-sim').press('Enter');
  for (const [address, value] of [[start, pan], [start + 1, tilt]]) {
    const slot = String(address).padStart(3, '0');
    await button(drawer, ['1–128', '129–256', '257–384', '385–512'][Math.floor((address - 1) / 128)]).press('Enter');
    const channel = drawer.locator(`[aria-label^="U3.${slot} · "]`);
    await expect(channel).toHaveAttribute('aria-label', new RegExp(` · ${value}$`));
  }
  await button(drawer, 'Close DMX monitor').press('Enter');
}

test('Spotlight follows the moving cue, sweeps and releases through desk controls @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await page.clock.install();
  await openSpotlight(page);
  const id = await page.evaluate(() => window.stageforgeProbe.patchOccupancy('resolved').units
    .find(unit => unit.groupId === 'deep-house-beams').unitId);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await chooser(page).selectOption(id);
  await slider(page, 'Tilt').press('Home');
  await slider(page, 'Pan').press('Home');
  const aimed = fixture(await sample(page, 8), id);
  await button(desk(page).getByRole('group', { name: 'Scene buttons' }), 'Groove').press('Enter');
  const next = await sample(page, 10);
  const nextAim = fixture(next, id);
  expect(next.cue).toBe('deep-house-groove');
  expect(nextAim.lensOrigin.y).toBeGreaterThan(aimed.lensOrigin.y + 0.15);
  expect(previewAxes(nextAim)).toEqual(previewAxes(aimed));
  expect(previewAxes(nextAim)).not.toEqual(measureDmx(nextAim));

  const sweep = button(controls(page), 'Sweep');
  await sweep.press('Enter');
  await expect(sweep).toHaveAttribute('aria-pressed', 'true');
  await slider(page, 'Sweep speed').press('End');
  await expect(slider(page, 'Sweep speed')).toHaveValue('100');
  const swept = fixture(await sample(page, 3, 62), id);
  expect(Math.abs(swept.panDeg - nextAim.panDeg)).toBeGreaterThan(0.07 * 180 / Math.PI);
  await button(controls(page), 'Return to cue').press('Enter');
  const current = fixture(await sample(page, 26, 1000 / 60), id);
  expect(previewAxes(current)).toEqual(measureDmx(current));
  await expect(button(controls(page), 'Return to cue')).toBeDisabled();
});

async function aimSpotlightWhileRecording(page) {
  await openSpotlight(page);
  await page.evaluate(() => window.stageforgeProbe.patchShowState({ movementMode: 'manual', manualPan: 0.16, manualTilt: 0.51 }));
  const baseline = await sample(page, 12);
  const id = await chooser(page).locator('option').nth(1).getAttribute('value');
  const [pan, tilt] = measureDmx(fixture(baseline, id));
  await expectMonitorAxes(page, id, [pan, tilt]);
  await desk(page).getByText('Spotlight', { exact: true }).press('Tab');
  await expect(chooser(page)).toBeFocused();
  await chooser(page).selectOption(id);
  await expect(chooser(page)).toHaveValue(id);
  await button(page, 'Show cues').press('Enter');
  await button(page, 'Record take').press('Enter');
  await slider(page, 'Tilt').press('Home');
  await slider(page, 'Pan').press('End');
  const changed = await sample(page, 12);
  const selected = fixture(changed, id);
  expect(selected.panDeg).toBeCloseTo(270, 3);
  expect(selected.tiltDeg).toBeCloseTo(-135, 3);
  expect(distance(selected.direction, fixture(baseline, id).direction)).toBeGreaterThan(0.1);
  expect(changed.buffers).toEqual(baseline.buffers);
  expect(changed.cue).toBe(baseline.cue);
  await expectMonitorAxes(page, id, [pan, tilt]);
  expect(measureDmx(selected)).toEqual([pan, tilt]);
  expect([pan, tilt]).not.toEqual([255, 0]);
  return { baseline, changed, id, pan, tilt };
}

test('Spotlight keyboard aim leaves U3 SIM, wire and recorded show state unchanged @safety', async ({ page }) => {
  test.setTimeout(120_000);
  const { baseline, id, pan, tilt } = await aimSpotlightWhileRecording(page);
  await page.getByTestId('topbar-measure-toggle').press('Enter');
  await page.getByTestId('measure-fixture-select').selectOption(id);
  await expect(page.getByText('Preview pan / cue DMX', { exact: true })).toBeVisible();
  await expect(page.getByTestId('measure-pan')).toHaveText(`270.0° (DMX ${pan})`);
  await expect(page.getByTestId('measure-tilt')).toHaveText(`-135.0° (DMX ${tilt})`);
  await button(page, 'Close measure overlay').press('Enter');
  await button(page, 'Operator blackout hold').press('Enter');
  const dark = await sample(page);
  expect(fixture(dark, id).emittedVisible).toBe(false);
  await button(page, 'Operator blackout hold').press('Enter');
  await button(page, 'Stop recording').press('Enter');
  await button(page, 'Show files').press('Enter');
  const download = page.waitForEvent('download');
  await button(files(page), 'Save show JSON').press('Enter');
  const saved = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(saved.look).toMatchObject({ movementMode: 'manual', manualPan: 0.16, manualTilt: 0.51 });
  expect(saved.activeCueId).toBe(baseline.cue);
  expect(saved.timeline.events.length).toBeGreaterThan(0);
  expect(saved.timeline.events.every(event => !event.look || (event.look.manualPan === undefined ||
    (event.look.manualPan === 0.16 && event.look.manualTilt === 0.51)))).toBe(true);
  expect(JSON.stringify(saved)).not.toMatch(/previewSpotlight|spotlightPose|spotlightLease/);

  await button(files(page), 'Save as local design').press('Enter');
  await expect(button(files(page), 'Save as local design')).toHaveCount(0);
  await page.reload();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig().name)).toBe(saved.rig.name);
  await button(desk(page), 'Show desk').press('Enter');
  const renderTriangles = () => page.evaluate(() => window.stageforgeProbe.renderStats().triangles);
  expect(await renderTriangles()).toBe(0);

  await desk(page).getByText('Spotlight', { exact: true }).click();
  await expect.poll(renderTriangles).toBeGreaterThan(0);
  await chooser(page).selectOption(id);
  const readRestored = () => page.evaluate(id => {
    const p = window.stageforgeProbe;
    return { head: p.measureSnapshot().units.find(unit => unit.unitId === id), cue: p.activeCueId(),
      audioTime: p.audioPlaybackTime() };
  }, id);
  const restored = await readRestored();
  await slider(page, 'Pan').press('End');
  await expect.poll(async () => (await readRestored()).head.panDeg).toBeCloseTo(270, 3);
  const restoredAim = await readRestored();
  expect(distance(restoredAim.head.direction, restored.head.direction)).toBeGreaterThan(0.1);
  expect(restoredAim.cue).toBe(restored.cue);
  expect(restoredAim.audioTime).toBe(0);
  await expect(button(page, 'Play demo')).toBeVisible();
});

test('Spotlight keyboard aim leaves the full extended SIM and serial buffers unchanged @safety @dev-probe', async ({ page }) => {
  test.skip(process.env.PW_PRODUCTION === '1', 'Full extended SIM and serial snapshots require development probes.');
  test.setTimeout(120_000);
  const { baseline, changed, id } = await aimSpotlightWhileRecording(page);
  expect(changed.buffers.serial).toBeDefined();
  expect(changed.buffers.simulated[3].some(Boolean)).toBe(true);
  expect(changed.buffers.serial).toEqual(baseline.buffers.serial);
  expect(changed.buffers.simulated).toEqual(baseline.buffers.simulated);
  expect(measureDmx(fixture(changed, id))).toEqual(simulatedAxes(changed, await patchStart(page, id)));
});

test('Spotlight releases pointer capture and revokes selection during XR and Viewer replacement @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await installFakeWebXr(page);
  await openSpotlight(page);
  await chooser(page).selectOption({ index: 1 });
  await slider(page, 'Pan').press('End');
  await button(controls(page), 'Aim in preview').press('Enter');
  await expect(layer(page)).toBeVisible();
  const viewport = await layer(page).boundingBox();
  await page.mouse.move(viewport.x + viewport.width * 0.82, viewport.y + viewport.height * 0.7);
  await page.mouse.down();
  await page.keyboard.press('Escape');
  await expect(layer(page)).toHaveCount(0);
  await page.mouse.up();
  await button(controls(page), 'Aim in preview').press('Enter');
  await page.getByTestId('webxr-enter').press('Enter');
  await expect(layer(page)).toHaveCount(0);
  await expect(chooser(page)).toHaveValue('');
  const confirm = page.getByTestId('webxr-warning-confirm');
  await expect(confirm).toBeVisible();
  await confirm.press('Enter');
  await expect(page.getByTestId('webxr-exit')).toBeVisible();
  await page.getByTestId('webxr-exit').press('Enter');
  await expect(chooser(page)).toBeEnabled();
  await expect.poll(() => chooser(page).locator('option').count()).toBeGreaterThan(2);
  await chooser(page).selectOption({ index: 1 });
  await slider(page, 'Tilt').press('End');
  await button(page, 'Show files').press('Enter');
  await expect(chooser(page)).toHaveValue('');
  const bundled = await readFile(new URL('../../public/examples/deep-house.stageforge.show.json', import.meta.url));
  await files(page).getByLabel('Open show in viewer').setInputFiles({
    name: 'deep-house.stageforge.show.json', mimeType: 'application/json', buffer: bundled,
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.viewerMode())).toBe(true);
  await expect(controls(page)).toHaveCount(0);
  await expect(layer(page)).toHaveCount(0);
});

test('Spotlight aim leaves an admitted Art-Net External Levels blinder and its receiver unchanged @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    let batchListener, session;
    let sequence = 0;
    window.spotlightInput = {
      acknowledgements: [],
      emit(level) {
        const { authority, anchorMs, mappings, began } = session;
        const row = mappings.find(mapping => mapping.universe === 3);
        const data = new Uint8Array(512);
        data[344] = level;
        const sentAtMs = anchorMs + (performance.now() - began);
        const batchId = ++sequence;
        batchListener({ authority, batchId, sentAtMs, rows: [{
          ...row, data, state: 'active', sampleSeq: batchId, received: batchId, lost: 0, sampleAtMs: sentAtMs, ageMs: 0,
        }], drops: { invalid: 0, unselected: 0, unmapped: 0, sequence: 0 } });
      },
    };
    window.stageforgeDesktop = {
      onRigCommand: () => () => {},
      onArtNetInputStatus: () => () => {},
      onArtNetInputBatch: listener => { batchListener = listener; return () => { batchListener = undefined; }; },
      ackArtNetInput(payload) { window.spotlightInput.acknowledgements.push(payload.batchId); return true; },
      async artNetInput(command) {
        if (command.type === 'listInterfaces') return [];
        if (command.type !== 'start') return true;
        const { authority, config: { mappings } } = command;
        session = { authority, anchorMs: 50_000, mappings, began: performance.now() };
        return { authority, anchorMs: session.anchorMs, phase: 'listening', error: null, port: 6454 };
      },
    };
  });
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.clock.install();
  await page.goto('/?probe');
  const show = JSON.parse(await readFile(new URL('../../public/examples/deep-house.stageforge.show.json', import.meta.url), 'utf8'));
  show.rig.trussPods[1].fixtures.push({
    id: 'external-blinder', modelName: 'External Levels witness', type: 'blinder', count: 1,
    dmxUniverse: 3, dmxStartChannel: 345, dmxChannels: 1,
  });
  show.look.blinderLevel = 0;
  await button(page, 'Show files').press('Enter');
  await files(page).getByLabel('Open show file').setInputFiles({
    name: 'spotlight-external.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(files(page)).toBeHidden();
  await button(desk(page), 'Show desk').press('Enter');
  await desk(page).getByText('Spotlight', { exact: true }).click();
  await expect.poll(() => chooser(page).locator('option').count()).toBeGreaterThan(2);
  await chooser(page).selectOption({ index: 1 });

  await button(page, 'DMX monitor').press('Enter');
  const dmx = page.getByRole('complementary', { name: 'DMX monitor', exact: true });
  await button(dmx, 'Art-Net input').press('Enter');
  const rx = dmx.getByRole('region', { name: 'Art-Net input monitor', exact: true });
  await button(rx, 'Start listening').press('Enter');
  const source = page.getByRole('combobox', { name: 'Level source', exact: true });
  await expect(source.locator('option[value="external"]')).toBeEnabled();
  await source.selectOption('external');
  // Margin covers contended workers: pauseAt rejects a target the fake clock has already passed.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 2_000);
  await page.evaluate(() => window.spotlightInput.emit(255));
  await expect(rx.getByTestId('artnet-input-slot-345')).toHaveAttribute('aria-label', 'U3.345: 255');
  await button(dmx, 'Close DMX monitor').press('Enter');

  const id = await chooser(page).inputValue();
  const expectedLevel = show.look.masterDimmer;
  const inspect = () => page.evaluate(({ id, expectedLevel }) => {
    const p = window.stageforgeProbe;
    let blinder;
    for (let i = 0; i < 25; i++) {
      p.stepAndReadLuminance(80);
      blinder = p.blinderLensPixels().find(unit => unit.address?.start === 345);
      if (i >= 7 && blinder?.deliveredLevel === expectedLevel) break;
    }
    return { blinder: blinder?.deliveredLevel, direction: p.measureSnapshot().units.find(unit => unit.unitId === id).direction,
      acknowledgements: window.spotlightInput.acknowledgements };
  }, { id, expectedLevel });
  const before = await inspect();
  expect(expectedLevel).toBeGreaterThan(0);
  expect(before.blinder, 'full external byte at the active preview master').toBe(expectedLevel);
  expect(before.acknowledgements).toEqual([1]);
  await slider(page, 'Pan').press('End');
  await slider(page, 'Tilt').press('Home');
  const aimed = await inspect();
  expect(distance(aimed.direction, before.direction)).toBeGreaterThan(0.1);
  expect(aimed.blinder).toBe(before.blinder);
  expect(aimed.acknowledgements).toEqual(before.acknowledgements);
  await expect(page.getByTestId('level-source-status')).toContainText('receiving');
});
