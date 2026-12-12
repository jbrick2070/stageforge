import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const washSpec = 'rehearsal-wash.gdtf';
const fallbackSpec = 'dependent-spot.gdtf';
const attachedSpec = 'attached-wash.gdtf';
const bundledSpec = 'StageForge@Moving_Wash_16bit.gdtf';
const mode = 'Extended Color';
const fallbackMode = 'Dependent Spot';
const rigName = 'P6 laboratory';
const washSlot = 17;
const fallbackSlot = 33;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const upload = (name, bytes) => ({ name, mimeType: 'application/zip', buffer: Buffer.from(bytes) });
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const files = page => page.getByRole('dialog', { name: 'Show files', exact: true });
const monitor = page => page.getByRole('complementary', { name: 'DMX monitor', exact: true });
const source = page => page.getByRole('combobox', { name: 'Level source', exact: true });
const diagnostics = page => page.evaluate(() => window.stageforgeProbe?.gdtfPersonalityDiagnostics());
const unit = async (page, spec) => (await diagnostics(page))?.units.find(entry => entry.spec === spec);
const zeroReadout = { dimmer: 0, panDeg: 0, tiltDeg: 0, r: 0, g: 0, b: 0 };

function channel(attribute, offsets, functions, geometry = 'Lens') {
  return `<DMXChannel DMXBreak="1" Offset="${offsets}" Geometry="${geometry}">
    <LogicalChannel Attribute="${attribute}">${functions.map(([name, from, start, end, dependency = '']) =>
      `<ChannelFunction Name="${name}" Attribute="${attribute}" DMXFrom="${from}" Default="${from}"
        PhysicalFrom="${start}" PhysicalTo="${end}" ${dependency}/>`).join('')}</LogicalChannel>
  </DMXChannel>`;
}

function archive(name, modes) {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <GDTF DataVersion="1.2">
      <FixtureType Name="${name}" Manufacturer="StageForge test fixtures">
        <AttributeDefinitions><Attributes>
          <Attribute Name="Pan" PhysicalUnit="Angle"/><Attribute Name="Tilt" PhysicalUnit="Angle"/>
        </Attributes></AttributeDefinitions>
        <Geometries><Geometry Name="Base"><Axis Name="Yoke"><Axis Name="Head">
          <Beam Name="Lens" BeamType="Wash" BeamAngle="24"/>
        </Axis></Axis></Geometry></Geometries>
        <DMXModes>${modes.map(([name, channels]) => `<DMXMode Name="${name}" Geometry="Base">
          <DMXChannels>${channels.join('')}</DMXChannels>
        </DMXMode>`).join('')}</DMXModes>
      </FixtureType>
    </GDTF>`;
  return zipSync({ 'description.xml': strToU8(xml) });
}

function washArchive(pan = 270) {
  return archive('Rehearsal Moving Wash', [
    ['Basic', [channel('Dimmer', '1', [['Dimmer', '0/1', 0, 1]])]],
    [mode, [
      channel('Dimmer', '1', [['Low', '0/1', 0, 0.4], ['High', '128/1', 0.6, 1]]),
      channel('Pan', '2,7', [['Pan', '0/2', pan, -pan]], 'Yoke'),
      channel('Tilt', '3,8', [['Tilt', '0/2', -30, 60]], 'Head'),
      channel('ColorAdd_R', '4', [['Red', '0/1', 0, 1]]),
      channel('ColorAdd_G', '5', [['Green', '0/1', 0, 1]]),
      channel('ColorAdd_B', '6', [['Blue', '0/1', 0, 1]]),
    ]],
  ]);
}

const washBytes = washArchive();
const fallbackBytes = archive('Dependent Moving Spot', [[fallbackMode, [
  channel('Dimmer', '1', [['Linked', '0/1', 0, 1, 'ModeMaster="Yoke_Pan.Pan.Pan" ModeFrom="1/1" ModeTo="255/1"']]),
  channel('Pan', '2', [['Pan', '0/1', -90, 90]], 'Yoke'),
  channel('Zoom', '3', [['Zoom', '0/1', 5, 45]]),
]]]);

const mvr = upload('p6-rehearsal.mvr', zipSync({
  'GeneralSceneDescription.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
    <GeneralSceneDescription verMajor="1" verMinor="6" provider="Rehearsal desk">
      <Scene><Layers><Layer uuid="12345678-1000-4000-8000-000000000001" name="${rigName}"><ChildList>
        <Truss uuid="12345678-1000-4000-8000-000000000002" name="Front truss">
          <Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,4500}</Matrix><Geometries/><ChildList>
            ${[[washSpec, mode, washSlot, 'Rehearsal Moving Wash', -1200],
                [fallbackSpec, fallbackMode, fallbackSlot, 'Dependent Moving Spot', 1200]].map(([spec, modeName, slot, name, x], index) =>
              `<Fixture uuid="12345678-1000-4000-8000-00000000001${index}" name="${name}">
                <Matrix>{1,0,0}{0,1,0}{0,0,1}{${x},0,-280}</Matrix>
                <GDTFSpec>${spec}</GDTFSpec><GDTFMode>${modeName}</GDTFMode>
                <FixtureID>${index + 1}</FixtureID><Addresses><Address break="0">${slot}</Address></Addresses>
              </Fixture>`).join('')}
          </ChildList>
        </Truss>
      </ChildList></Layer></Layers></Scene>
    </GeneralSceneDescription>`),
  [washSpec]: washBytes,
  [fallbackSpec]: fallbackBytes,
}));

async function mockArtNet(page) {
  await page.addInitScript(() => {
    let statusListener, batchListener, session;
    const status = phase => ({
      authority: session.authority, anchorMs: session.anchor, phase, error: null,
      port: phase === 'listening' ? 6454 : null,
    });
    window.stageforgeDesktop = {
      onRigCommand: () => () => {},
      onArtNetInputStatus: listener => { statusListener = listener; return () => { statusListener = undefined; }; },
      onArtNetInputBatch: listener => { batchListener = listener; return () => { batchListener = undefined; }; },
      ackArtNetInput: () => true,
      async artNetInput(command) {
        if (command.type === 'listInterfaces') return [];
        if (command.type === 'document' || command.type === 'stop') {
          if (session) {
            statusListener?.(status('stopping'));
            statusListener?.(status('off'));
            session = undefined;
          }
          return true;
        }
        const now = performance.now();
        session = { authority: command.authority, anchor: 50_000 + now, started: now,
          mapping: command.config.mappings.find(row => row.universe === 1), seq: 0 };
        statusListener?.(status('starting'));
        statusListener?.(status('listening'));
        return status('listening');
      },
    };
    window.p6Input = (values, washStart, fallbackStart) => {
      if (!session) throw new Error('Start the Art-Net input monitor before sending a frame.');
      const data = new Uint8Array(512);
      data.set(values, washStart - 1);
      data.set([255, 230, 255], fallbackStart - 1);
      const sentAtMs = session.anchor + performance.now() - session.started;
      const seq = ++session.seq;
      batchListener?.({
        authority: session.authority, batchId: seq, sentAtMs,
        rows: [{ ...session.mapping, state: 'active', data, sampleSeq: seq, received: seq,
          lost: 0, ageMs: 0, sampleAtMs: sentAtMs }],
        drops: { invalid: 0, unselected: 0, unmapped: 0, sequence: 0 },
      });
    };
  });
}

async function openFiles(page) {
  await button(page, 'Show files').press('Enter');
  await expect(files(page)).toBeVisible();
  return files(page);
}

async function importMvr(page) {
  const panel = await openFiles(page);
  if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await panel.getByLabel('Open show file', { exact: true }).setInputFiles(mvr);
  const preflight = page.getByRole('dialog', { name: 'MVR import preflight', exact: true });
  await button(preflight, 'Import').click();
  await expect(preflight).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe(rigName);
  await expect.poll(() => unit(page, washSpec)).toMatchObject({
    mode, digest: sha256(washBytes), physicalDmxEligible: false, status: 'supported',
  });
  await expect.poll(() => unit(page, fallbackSpec)).toMatchObject({
    mode: fallbackMode, digest: sha256(fallbackBytes), physicalDmxEligible: false, status: 'fallback',
    omittedFeatures: ['ModeMaster', 'Zoom'],
  });
}

async function saveBundle(page, panel) {
  const download = page.waitForEvent('download');
  await button(panel, 'Save show bundle').press('Enter');
  const file = await download;
  const bytes = await readFile(await file.path());
  expect(file.suggestedFilename()).toMatch(/\.stageforge\.zip$/);
  return upload(file.suggestedFilename(), bytes);
}

function bundleContents(payload) {
  const entries = unzipSync(payload.buffer);
  const manifest = JSON.parse(strFromU8(entries['manifest.json']));
  return { entries, manifest };
}

async function openBundle(page, payload) {
  const panel = await openFiles(page);
  if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await panel.getByLabel('Open show file', { exact: true }).setInputFiles(payload);
  await expect(panel).toBeHidden({ timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe(rigName);
}

async function installPausedClock(page) {
  const start = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({ time: start });
  // Pause before navigation so setup delays cannot overtake the pause timestamp.
  await page.clock.pauseAt(new Date(start.getTime() + 60_000));
}

async function startExternal(page) {
  await button(page, 'DMX monitor').press('Enter');
  await listen(page);
  await page.clock.runFor(25);
}

async function listen(page) {
  await button(monitor(page), 'Art-Net input').press('Enter');
  await button(monitor(page), 'Start listening').press('Enter');
  await source(page).selectOption('external');
}

async function drive(page, slots) {
  return page.evaluate(([values, washStart, fallbackStart]) => {
    window.p6Input(values, washStart, fallbackStart);
    const probe = window.stageforgeProbe;
    for (let i = 0; i < 6; i++) probe.stepAndReadLuminance(120);
    return {
      diagnostics: probe.gdtfPersonalityDiagnostics(),
      axes: probe.beamAxes(),
      beams: probe.beamLevels(),
    };
  }, [slots, washSlot, fallbackSlot]);
}

async function assertOutputOff(page) {
  const state = await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    return {
      armed: probe.dmxArmed(), live: probe.dmxLive(),
      wireBytes: Object.values(probe.physicalDmxSnapshot()).flat().filter(Boolean),
    };
  });
  expect(state).toEqual({ armed: false, live: false, wireBytes: [] });
}

function expectSample(frame, values) {
  const wash = frame.diagnostics.units.find(entry => entry.spec === washSpec);
  expect(wash.status).toBe('supported');
  expect(wash.physicalDmxEligible).toBe(false);
  for (const [key, value] of Object.entries(values)) expect(wash.readout[key], key).toBeCloseTo(value, 5);
  expect(wash.rendered.panRad).toBeCloseTo(values.panDeg * Math.PI / 180, 5);
  expect(wash.rendered.tiltRad).toBeCloseTo(values.tiltDeg * Math.PI / 180, 5);
  const fallback = frame.diagnostics.units.find(entry => entry.spec === fallbackSpec);
  expect(fallback.readout).toMatchObject(zeroReadout);
  expect(fallback.rendered.intensity).toBe(0);
  return { wash, beam: frame.beams.find(beam => beam.unitId === wash.unitId) };
}

const minSlots = [0, 0, 0, 0, 0, 0, 0, 0];
const midSlots = [128, 128, 128, 32, 128, 64, 9, 5];
const maxSlots = [255, 255, 255, 255, 64, 128, 255, 255];
const minRead = { dimmer: 0, panDeg: 270, tiltDeg: -30, r: 0, g: 0, b: 0 };
const midRead = { dimmer: 0.6, panDeg: 270 - 540 * 32777 / 65535, tiltDeg: -30 + 90 * 32773 / 65535,
  r: 32 / 255, g: 128 / 255, b: 64 / 255 };
const maxRead = { dimmer: 1, panDeg: -270, tiltDeg: 60, r: 1, g: 64 / 255, b: 128 / 255 };

test('P6 external playback decodes both bytes and survives an offline bundle reopen @safety', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await mockArtNet(page);
  await installPausedClock(page);
  await page.goto('/?probe');
  await importMvr(page);
  const initial = await diagnostics(page);
  expect(initial.parseCount).toBe(2);
  expect((await unit(page, washSpec)).supportedAttributes).toEqual(
    expect.arrayContaining(['Dimmer', 'Pan', 'Tilt', 'ColorAdd_R', 'ColorAdd_G', 'ColorAdd_B']),
  );

  await startExternal(page);
  const min = await drive(page, minSlots);
  const low = expectSample(await drive(page, [127, ...midSlots.slice(1)]), { ...midRead, dimmer: 0.4 });
  const mid = await drive(page, midSlots);
  const max = await drive(page, maxSlots);
  expect(expectSample(min, minRead).beam.aerial).toBe(0);
  const midSample = expectSample(mid, midRead);
  const maxSample = expectSample(max, maxRead);
  expect(midSample.beam.aerial).toBeGreaterThan(0);
  expect(maxSample.beam.aerial).toBeGreaterThan(low.beam.aerial);
  expect(maxSample.beam.visible).toBe(true);
  expect(max.axes.find(axis => axis.optics.emitted > 0).dir).not.toEqual(mid.axes.find(axis => axis.optics.emitted > 0).dir);
  expect(max.axes.find(axis => axis.optics.emitted > 0).rgb).not.toBe(mid.axes.find(axis => axis.optics.emitted > 0).rgb);
  await page.clock.runFor(1200);
  expect((await diagnostics(page)).parseCount).toBe(initial.parseCount);
  await assertOutputOff(page);

  await button(monitor(page), 'Close DMX monitor').press('Enter');
  const saved = await saveBundle(page, await openFiles(page));
  const { entries, manifest } = bundleContents(saved);
  expect(manifest).toMatchObject({ format: 'stageforge-bundle', version: 2 });
  for (const [name, bytes] of [[washSpec, washBytes], [fallbackSpec, fallbackBytes]]) {
    const asset = manifest.assets.find(asset => asset.name === name);
    expect(asset.sha256).toBe(sha256(bytes));
    expect(entries[asset.path]).toEqual(bytes);
  }
  const show = JSON.parse(strFromU8(entries['show.json']));
  expect(Object.values(show.interchange.mvr.fixtureSpecs)).toEqual(expect.arrayContaining([
    { spec: washSpec, mode }, { spec: fallbackSpec, mode: fallbackMode },
  ]));

  const baseURL = test.info().project.use.baseURL;
  const fresh = await browser.newContext({ baseURL });
  try {
    const appOrigin = new URL(baseURL).origin;
    await fresh.route(/^https?:\/\//, route => new URL(route.request().url()).origin === appOrigin ? route.continue() : route.abort());
    const reopened = await fresh.newPage();
    await mockArtNet(reopened);
    await installPausedClock(reopened);
    await reopened.goto('/?probe');
    await expect.poll(() => diagnostics(reopened)).toMatchObject({ units: [] });
    // Load the app controls before taking this clean profile fully offline.
    await button(reopened, 'DMX monitor').press('Enter');
    await button(monitor(reopened), 'Close DMX monitor').press('Enter');
    const panel = await openFiles(reopened);
    await fresh.setOffline(true);
    await panel.getByLabel('Open show file', { exact: true }).setInputFiles(saved);
    await expect(panel).toBeHidden();
    await expect.poll(() => unit(reopened, washSpec)).toMatchObject({ mode, digest: sha256(washBytes), status: 'supported' });
    await startExternal(reopened);
    const roundTrip = await drive(reopened, maxSlots);
    const rendered = expectSample(roundTrip, maxRead);
    expect(rendered.wash.rendered).toEqual(maxSample.wash.rendered);
    expect(roundTrip.axes.find(axis => axis.optics.emitted > 0).rgb).toBe(max.axes.find(axis => axis.optics.emitted > 0).rgb);
    await assertOutputOff(reopened);
  } finally {
    await fresh.close();
  }
});

test('P6 profile relink, attachment, Viewer and document history retain the selected digest @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await mockArtNet(page);
  await page.goto('/?probe');
  await importMvr(page);
  const good = await saveBundle(page, await openFiles(page));
  await button(files(page), 'Close Show files').click();
  const { entries, manifest } = bundleContents(good);
  const asset = manifest.assets.find(asset => asset.name === washSpec);
  const optional = { ...manifest, assets: manifest.assets.map(entry => entry === asset ? { ...entry, required: false } : entry) };
  const absent = { ...entries, 'manifest.json': strToU8(JSON.stringify(optional)) };
  delete absent[asset.path];
  const corrupt = entries[asset.path].slice();
  corrupt[corrupt.length - 1] ^= 1;
  const undo = button(page, 'Undo document edit');
  const redo = button(page, 'Redo document edit');

  for (const [status, broken] of [
    ['corrupt', { ...entries, [asset.path]: corrupt }],
    ['missing', absent],
  ]) {
    await openBundle(page, upload(`p6-${status}.stageforge.zip`, zipSync(broken)));
    await expect.poll(() => unit(page, washSpec)).toMatchObject({
      mode, status, readout: zeroReadout, physicalDmxEligible: false,
    });
    await button(page, 'DMX monitor').press('Enter');
    await listen(page);
    const frame = await drive(page, maxSlots);
    const dark = frame.diagnostics.units.find(entry => entry.spec === washSpec);
    expect(dark).toMatchObject({ status, readout: zeroReadout, rendered: { intensity: 0 } });
    expect(frame.beams.every(beam => beam.aerial === 0)).toBe(true);
    await monitor(page).getByText('GDTF personalities · 1 need relinking', { exact: true }).click();
    await expect(monitor(page).getByRole('list', { name: 'GDTF personality diagnostics' })).toContainText(`${washSpec} · ${mode} · ${status}`);
    await button(monitor(page), 'Relink profiles in Show files').click();
    const panel = files(page);
    await expect(button(panel, `Relink ${washSpec}…`)).toBeVisible();
    await button(panel, 'Close Show files').click();
  }

  let panel = await openFiles(page);
  const chooser = page.waitForEvent('filechooser');
  await button(panel, `Relink ${washSpec}…`).click();
  await (await chooser).setFiles(upload(washSpec, washBytes));
  await expect.poll(() => unit(page, washSpec)).toMatchObject({ mode, status: 'supported', digest: sha256(washBytes) });
  await button(panel, 'Close Show files').click();
  await undo.click();
  await expect.poll(() => unit(page, washSpec)).toMatchObject({ mode, status: 'missing' });
  await redo.click();
  await expect.poll(() => unit(page, washSpec)).toMatchObject({ mode, status: 'supported', digest: sha256(washBytes) });

  panel = await openFiles(page);
  const fixture = panel.getByLabel('GDTF fixture', { exact: true });
  const movingWash = await fixture.locator('option').filter({ hasText: 'Rehearsal Moving Wash' }).getAttribute('value');
  await fixture.selectOption(movingWash);
  const alternate = washArchive(180);
  await panel.getByLabel('Choose GDTF profile', { exact: true }).setInputFiles(upload(attachedSpec, alternate));
  await panel.getByLabel('GDTF mode', { exact: true }).selectOption({ label: mode });
  await button(panel, 'Apply GDTF personality').click();
  await expect.poll(() => unit(page, attachedSpec)).toMatchObject({ mode, status: 'supported', digest: sha256(alternate) });
  const attached = bundleContents(await saveBundle(page, panel));
  expect(attached.manifest.assets).toContainEqual(expect.objectContaining({
    name: attachedSpec, role: 'gdtf-profile', sha256: sha256(alternate),
  }));

  await panel.getByLabel('Open show in viewer', { exact: true }).setInputFiles(good);
  const exit = button(page, 'Exit viewer');
  await expect(exit).toBeVisible();
  await expect.poll(() => unit(page, washSpec)).toMatchObject({ mode, status: 'supported', digest: sha256(washBytes) });
  expect(await unit(page, attachedSpec)).toBeUndefined();
  await assertOutputOff(page);
  await exit.click();
  await expect.poll(() => unit(page, attachedSpec)).toMatchObject({ mode, status: 'supported', digest: sha256(alternate) });
  await undo.click();
  await expect.poll(() => unit(page, washSpec)).toMatchObject({ mode, status: 'supported', digest: sha256(washBytes) });
  await redo.click();
  await expect.poll(() => unit(page, attachedSpec)).toMatchObject({ mode, status: 'supported', digest: sha256(alternate) });
  await assertOutputOff(page);

  panel = await openFiles(page);
  const replace = page.waitForEvent('filechooser');
  const revised = washArchive(150);
  await button(panel, `Replace ${attachedSpec}…`).click();
  await (await replace).setFiles(upload(attachedSpec, revised));
  await expect.poll(() => unit(page, attachedSpec)).toMatchObject({ mode, status: 'supported', digest: sha256(revised) });
  await button(panel, 'Close Show files').click();
  await undo.click();
  await expect.poll(() => unit(page, attachedSpec)).toMatchObject({ mode, status: 'supported', digest: sha256(alternate) });
  await redo.click();
  await expect.poll(() => unit(page, attachedSpec)).toMatchObject({ mode, status: 'supported', digest: sha256(revised) });

  panel = await openFiles(page);
  await panel.getByLabel('GDTF fixture', { exact: true }).selectOption(movingWash);
  await panel.getByLabel('GDTF profile', { exact: true }).selectOption(bundledSpec);
  await panel.getByLabel('GDTF mode', { exact: true }).selectOption('StageForge');
  await button(panel, 'Apply GDTF personality').click();
  await button(panel, 'Close Show files').click();
  await expect.poll(() => unit(page, bundledSpec)).toMatchObject({ mode: 'StageForge', status: 'supported', physicalDmxEligible: false });
  await button(page, 'DMX monitor').press('Enter');
  await listen(page);
  const bundled = await drive(page, [255, 255, 255, 0, 255, 255, 255, 255]);
  const stageForgeWash = bundled.diagnostics.units.find(entry => entry.spec === bundledSpec);
  expect(stageForgeWash.readout).toMatchObject({ dimmer: 1, panDeg: 270, tiltDeg: 135, r: 0, g: 1, b: 1 });
  expect(bundled.beams.find(beam => beam.unitId === stageForgeWash.unitId).visible).toBe(true);
  await assertOutputOff(page);

  await page.goto('/?view&probe');
  await expect(page.getByText('VIEW ONLY', { exact: true })).toBeVisible();
  await page.getByLabel('Open show in viewer', { exact: true }).setInputFiles(good);
  await expect.poll(() => unit(page, washSpec)).toMatchObject({ mode, status: 'supported', digest: sha256(washBytes) });
  await expect(source(page)).toHaveCount(0);
  await assertOutputOff(page);
});
