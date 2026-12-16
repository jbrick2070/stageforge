import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { Points, Scene } from 'three';
import { createServer } from 'vite';

const compiler = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => compiler.close());
const load = name => compiler.ssrLoadModule('/src/' + name + '.ts');

const { editFixtureUnit, placeFixtures } = await load('data/fixturePlacement');
const { makeShowFile, parseShowFile, referencedFiles, V19_SCHEMA_URL } = await load('data/showFile');
const { createShowBundle, openShowBundle } = await load('data/showBundle');
const { readSavedDesign, writeSavedDesign } = await load('data/savedDesign');
const { identifyStageLayout } = await load('data/studioGeometry');
const { organizationObjects, organizationView, changeLayerView, readLayerView, exchangeOrganizationName, pruneOrganization, protectedOrganizationObjectChanged } =
  await load('data/stageOrganization');
const { exportStageDxf } = await load('data/stageDxf');
const { exportStageFieldsCsv, exportStageSvg } = await load('data/stageDrawing');
const { convertLayoutTruss, removeStageItem } = await load('data/stagePlan');
const { exportMvrDocument, PAYLOAD_FILE } = await load('interchange/mvr/exportMvr');
const { importMvr } = await load('interchange/mvr/importMvr');
const { readArchive, writeArchive, utf8 } = await load('interchange/mvr/archive');
const { parseXml, attr, child, list } = await load('interchange/mvr/xml');
const { parseViewerJson } = await load('viewer/parseViewer');
const { evaluateRigLoads } = await load('data/rigLoads');
const { riggingPowerCsv, computePowerReport } = await load('data/powerReport');
const { evaluatePreflight } = await load('data/preflight');

const fixture = JSON.parse(await readFile(new URL('./fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const parse = doc => parseShowFile(JSON.stringify(doc));

function setup() {
  const rig = editFixtureUnit(fixture.rig, placeFixtures(fixture.rig)[0], {}, id(1));
  const stage = identifyStageLayout(fixture.stage, rig);
  const organization = {
    layers: [{ id: id(2), name: 'Tour / rig' }, { id: id(3), name: 'Tour / rig', parentId: id(2) }],
    classes: [{ id: id(4), name: 'Front' }, { id: id(5), name: 'Front' }],
    members: [
      { object: 'fixture:' + id(1), layerId: id(3), classIds: [id(4), id(5)], fields: { note: '=2+2', weight: 20, spare: false } },
      { object: 'wall:side-led', layerId: id(2), classIds: [id(5)] },
    ],
  };
  const write = stage => makeShowFile(rig, fixture.cues, fixture.look, null, undefined, fixture.timeline, undefined, stage);
  return { rig, stage, organization, write, show: write({ ...stage, organization }) };
}

test('D4 chooses the minimum writer and preserves organization across native readers and device recovery', async () => {
  const { rig, stage, organization, write, show } = setup();
  assert.equal(write(stage).version, 19);
  assert.equal(show.version, 20);
  assert.deepEqual(parse(show).stage.organization, organization);
  assert.deepEqual(parseViewerJson(JSON.stringify(show)).file.stage.organization, organization);
  const assets = new Map([...referencedFiles(show.media, show.cues, show.timeline, show.stage)].map(key =>
    [key, { file: new File(['test media'], key.slice(key.indexOf(':') + 1), { type: 'video/mp4' }) }]));
  const bundle = await createShowBundle(show, assets);
  assert.deepEqual((await openShowBundle(new Uint8Array(await bundle.arrayBuffer()))).show.stage.organization, organization);
  let saved;
  const storage = { setItem: (_, text) => { saved = text; }, getItem: () => saved };
  writeSavedDesign({ current: { rig, stage }, previous: { rig, stage: show.stage } }, storage);
  assert.equal(JSON.parse(saved).version, 5);
  assert.deepEqual(readSavedDesign(storage).record.previous.stage.organization, organization);
  saved = JSON.stringify({ ...JSON.parse(saved), version: 4 });
  assert.equal(readSavedDesign(storage).status, 'corrupt');
});

test('D4 rejects invalid organization references, local flags and over-limit fields before loading', () => {
  const { show } = setup();
  const corrupt = (edit, message) => {
    const copy = structuredClone(show);
    edit(copy.stage.organization);
    assert.throws(() => parse(copy), message);
    assert.throws(() => parseViewerJson(JSON.stringify(copy)), message);
  };
  corrupt(o => { o.layers[0].parentId = id(3); }, /layer parent/);
  corrupt(o => { o.layers[0].parentId = id(9); }, /layer parent/);
  corrupt(o => { o.classes[0].id = id(2); }, /duplicate/);
  corrupt(o => { o.layers[0].name = '   '; }, /blank/);
  corrupt(o => { o.layers[0].name += '\n'; }, /invalid text/);
  corrupt(o => { o.layers[0].id += '\n'; }, /invalid text/);
  corrupt(o => { o.members[0].fields.note += '\n'; }, /invalid text/);
  corrupt(o => { o.members[0].layerId = id(9); }, /reference/);
  corrupt(o => { o.members[0].classIds = [id(4), id(4)]; }, /reference/);
  corrupt(o => { o.members[0].object = 'fixture:' + id(9); }, /object/);
  corrupt(o => { o.members.push(o.members[0]); }, /object/);
  corrupt(o => { o.layers[0].hidden = true; }, /not a show field/);
  corrupt(o => { o.classes[0].locked = true; }, /not a show field/);
  corrupt(o => { o.members[0].fields.bad = 'x'.repeat(257); }, /invalid length/);
  corrupt(o => { o.members[0].fields.bad = 1e10; }, /out of range/);
  corrupt(o => { o.members[0].fields['bad key'] = 'value'; }, /invalid text/);
  for (const key of ['constructor', 'prototype', '__proto__']) {
    corrupt(o => { o.members[0].fields = { [key]: 'value' }; }, /invalid text/);
  }
  const old = { ...show, version: 19, $schema: V19_SCHEMA_URL };
  assert.throws(() => parse(old), /organization/);
});

test('D4 saves and reopens every supported 256-character rig object ID with its prefix', () => {
  const { rig, show, organization } = setup();
  const longId = 'x'.repeat(256);
  rig.platforms[0].id = longId;
  rig.trussPods[0].id = longId;
  rig.props = [{ id: longId, kind: 'arch', x: 0, z: 0, scale: 1, rotation: 0, color: '#ffffff' }];
  const stage = { ...show.stage, screenEvents: [], walls: show.stage.walls.map(wall =>
    wall.id === 'side-led' ? { ...wall, id: longId } : wall) };
  const objects = ['deck:', 'truss:', 'scenery:', 'wall:'].map(prefix => prefix + longId);
  for (const key of objects) assert.ok(organizationObjects(rig, stage).some(object => object.key === key), key);
  stage.organization = { ...organization, members: objects.map(object => ({ object, layerId: id(2) })) };
  const saved = makeShowFile(rig, [], fixture.look, null, undefined, undefined, undefined, stage);
  assert.equal(saved.version, 20);
  assert.deepEqual(parse(saved).stage.organization, stage.organization);
});

test('D4 protects the main wall rig settings for a hidden or locked stock or custom wall', () => {
  const { rig, show, organization } = setup();
  const mainMember = { object: 'wall:main-led', layerId: id(2) };
  const stock = { ...show.stage, walls: show.stage.walls.filter(wall => wall.id !== 'main-led'),
    organization: { ...organization, members: [mainMember] } };
  const custom = { ...stock, walls: [...stock.walls, { id: 'main-led', width: 5, height: 3 }] };
  const ledWall = rig.ledWall;
  const changes = [
    { curved: !ledWall.curved },
    { sideWings: !ledWall.sideWings },
    { cabinets: { ...ledWall.cabinets, pixelsWide: ledWall.cabinets.pixelsWide + 1 } },
  ];
  for (const stage of [stock, custom]) {
    for (const change of changes) {
      const next = { ...rig, ledWall: { ...ledWall, ...change } };
      for (const flag of ['hidden', 'locked']) {
        assert.equal(protectedOrganizationObjectChanged(rig, stage, next, stage, { [id(2)]: { [flag]: true } }), true);
      }
      assert.equal(protectedOrganizationObjectChanged(rig, stage, next, stage, {}), false);
    }
  }
});

test('D4 protects hidden and locked geometry while leaving authored reports and membership intact', () => {
  const { rig, show, organization } = setup();
  const view = changeLayerView(changeLayerView({}, id(2), 'hidden', true), id(4), 'locked', true);
  const access = organizationView(organization, view);
  assert.deepEqual([...access.hidden], ['fixture:' + id(1), 'wall:side-led']);
  assert.deepEqual([...access.locked], ['fixture:' + id(1)]);
  assert.deepEqual(readLayerView({ getItem: () => JSON.stringify(view) }), {
    [id(2)]: { hidden: true, locked: false }, [id(4)]: { hidden: false, locked: true },
  });
  const moved = { ...rig, trussPods: rig.trussPods.map(pod => ({ ...pod, x: pod.x + 1 })) };
  assert.equal(protectedOrganizationObjectChanged(rig, show.stage, moved, show.stage, view), true);
  assert.equal(protectedOrganizationObjectChanged(rig, show.stage, moved, show.stage, {}), false);
  const removed = { ...show.stage, walls: show.stage.walls.filter(wall => wall.id !== 'side-led') };
  assert.deepEqual(pruneOrganization(rig, removed).organization.members, [organization.members[0]]);
  assert.deepEqual(parse(show).stage.organization, organization);
  const loadBefore = evaluateRigLoads(rig, show.stage);
  const powerBefore = computePowerReport(rig, show.stage);
  const report = evaluatePreflight({ rig, stage: show.stage, cues: show.cues, showState: show.look });
  assert.ok(loadBefore.pods[0].fixtureWeightKg > 0);
  assert.ok(powerBefore.totals.totalW > 0);
  assert.ok(report.rows.some(row => row.kind === 'rigging' || row.id.includes('cl-front')));
  const { organization: _organization, ...plain } = show.stage;
  assert.equal(riggingPowerCsv(rig, show.stage), riggingPowerCsv(rig, plain));
  assert.deepEqual(report.rows, evaluatePreflight({ rig, stage: plain, cues: show.cues, showState: show.look }).rows);
});

test('D4 exports coincident display names as distinct DXF layers/classes and MVR UUIDs', () => {
  const { rig, show, organization } = setup();
  const dxf = exportStageDxf(rig, show.stage);
  const names = organization.layers.map(layer => exchangeOrganizationName('SF_LAYER', layer));
  for (const name of names) assert.ok(dxf.includes(name));
  assert.notEqual(names[0], names[1]);
  for (const entry of organization.classes) assert.ok(dxf.includes(exchangeOrganizationName('SF_CLASS', entry)));
  assert.ok(dxf.includes('PATCH_TAGS'));
  const exported = exportMvrDocument(rig, show.stage);
  const entries = readArchive(exported.bytes);
  const xml = parseXml(utf8.decode(entries.get('generalscenedescription.xml').data));
  const scene = child(child(xml, 'GeneralSceneDescription'), 'Scene');
  const layers = list(child(scene, 'Layers'), 'Layer').filter(layer => attr(layer, 'name').startsWith('SF_LAYER_'));
  assert.deepEqual(layers.map(layer => attr(layer, 'name')), names);
  assert.equal(new Set(layers.map(layer => attr(layer, 'uuid'))).size, 2);
  const classes = list(child(scene, 'AUXData'), 'Class').filter(entry => attr(entry, 'name').startsWith('SF_CLASS_'));
  assert.equal(new Set(classes.map(entry => attr(entry, 'uuid'))).size, 2);
  assert.equal(new Set(classes.map(entry => attr(entry, 'name'))).size, 2);
  assert.ok(list(child(layers[0], 'ChildList'), 'VideoScreen').some(wall => attr(wall, 'name') === show.stage.walls.find(wall => wall.id === 'side-led').label));
  assert.equal(attr(list(child(layers[1], 'ChildList'), 'Fixture')[0], 'uuid'), id(1));
  assert.deepEqual(importMvr(exported.bytes).stage.organization, organization);
  assert.deepEqual(exportMvrDocument(rig, show.stage, '1', exported.interchange).interchange.mvr.uuids, exported.interchange.mvr.uuids);
  assert.ok(exported.notes.some(note => note.includes('layers are flat')));
  const payload = JSON.parse(utf8.decode(entries.get(PAYLOAD_FILE.toLowerCase()).data));
  assert.equal(payload.version, 6);
  payload.version = 5;
  const downgraded = writeArchive([...entries.values()].map(entry => entry.name === PAYLOAD_FILE
    ? { name: entry.name, data: utf8.encode(JSON.stringify(payload)) } : entry));
  assert.throws(() => importMvr(downgraded), /organization requires/);
  assert.throws(() => importMvr(writeArchive([...entries.values()].filter(entry => entry.name !== PAYLOAD_FILE))),
    /payload is missing/);
});

test('D4 keeps membership when an identified layout span becomes a rig truss', () => {
  const { rig, show } = setup();
  const span = show.stage.layout.trusses[0];
  show.stage.organization.members.push({ object: 'span:' + span.id, layerId: id(2) });
  const converted = convertLayoutTruss(rig, show.stage, 0);
  assert.equal(converted.rig.trussPods.at(-1).id, span.id);
  assert.equal(converted.stage.organization.members.at(-1).object, 'truss:' + span.id);
  assert.deepEqual(makeShowFile(converted.rig, [], fixture.look, null, undefined, fixture.timeline,
    undefined, converted.stage).stage.organization, converted.stage.organization);
});

test('D4 preserves protected span geometry when deleting or converting an earlier span', () => {
  const { rig, show } = setup();
  const legacy = { x: 20.12345, z: 3, endX: 25, endZ: 3, height: 5 };
  const protectedSpan = { ...legacy, id: id(88), z: 8, endZ: 8 };
  show.stage.layout.trusses = [show.stage.layout.trusses[0], legacy, protectedSpan];
  show.stage.organization.members.push({ object: 'span:' + protectedSpan.id, layerId: id(3) });
  const removed = removeStageItem(rig, show.stage, { kind: 'span', id: '0' });
  const converted = convertLayoutTruss(rig, show.stage, 0);
  for (const [afterRig, stage] of [[rig, removed], [converted.rig, converted.stage]]) {
    assert.deepEqual(stage.layout.trusses, [legacy, protectedSpan]);
    for (const flag of ['hidden', 'locked']) {
      const view = { [id(2)]: { [flag]: true } };
      assert.equal(protectedOrganizationObjectChanged(rig, show.stage, afterRig, stage, view), false);
      const moved = { ...stage, layout: { ...stage.layout, trusses: [legacy, { ...protectedSpan, height: 6 }] } };
      assert.equal(protectedOrganizationObjectChanged(rig, show.stage, afterRig, moved, view), true);
    }
  }
});

test('D4 drops field-only organization and lowers the writer version when its last object is removed', () => {
  const { rig, show, write } = setup();
  const stage = { ...show.stage, organization: {
    layers: [], classes: [], members: [{ object: 'wall:side-led', fields: { cue: true } }],
  } };
  assert.equal(write(stage).version, 20);
  const removed = removeStageItem(rig, stage, { kind: 'wall', id: 'side-led' });
  const pruned = pruneOrganization(rig, removed);
  assert.equal(pruned.organization, undefined);
  assert.equal(write(pruned).version, 19);
});

test('D4 filtered drawing files preserve visible world geometry and omit hidden models and MVR passthrough', () => {
  const { rig: initialRig, show } = setup();
  const stage = show.stage;
  const hiddenFixture = placeFixtures(initialRig).find(unit => unit.unitId === id(1));
  assert.ok(hiddenFixture);
  const rig = editFixtureUnit(initialRig, hiddenFixture, { focusMarkId: 'audience' });
  const model = {
    id: id(70), name: 'Ghost <mesh>', assetSha256: 'a'.repeat(64), x: 4, y: 0, z: 2, yaw: 45, pitch: 0, roll: 0, scale: 1,
    sourceUnit: 'm', autoGround: true,
    bounds: { min: [-1, 0, -2], max: [1, 3, 2] },
  };
  stage.layout.models = [model];
  stage.layout.trusses.push({ x: 10, z: 3, endX: 13, endZ: 3, height: 4 });
  stage.organization.members.push({ object: 'model:' + model.id, layerId: id(3), fields: { hideMe: true } });
  const deck = organizationObjects(rig, stage).find(object => object.key.startsWith('deck:'));
  stage.organization.members.push({ object: deck.key, layerId: id(2), fields: { zeta: false, alpha: ' \u200b=1<&', mass: -3 } });
  // Hide the child layer (fixture and model). Lock the parent layer to keep its deck and wall visible.
  const view = { [id(2)]: { locked: true }, [id(3)]: { hidden: true } };
  const scope = { hidden: organizationView(stage.organization, view).hidden };
  const csv = exportStageFieldsCsv(rig, stage, scope);
  assert.match(csv, /Export scope: Visible only/);
  assert.match(csv, /,alpha,string,"' \u200b=1<&"/);
  assert.match(csv, /,mass,number,-3/);
  assert.match(csv, /,zeta,boolean,false/);
  assert.ok(csv.indexOf(',alpha,') < csv.indexOf(',mass,') && csv.indexOf(',mass,') < csv.indexOf(',zeta,'));
  assert.ok(!csv.includes('hideMe') && !csv.includes(id(1)));
  assert.match(exportStageFieldsCsv(rig, stage), /,hideMe,boolean,true/);
  const svg = exportStageSvg(rig, stage, scope);
  assert.match(svg, /Visible only/);
  assert.ok(svg.includes(`data-layer-id="${id(2)}"`) && svg.includes('=1&lt;&amp;'));
  assert.ok(!svg.includes(model.id) && !svg.includes(id(1)));
  assert.match(exportStageSvg(rig, stage), /Ghost &lt;mesh&gt;/);
  const dxf = exportStageDxf(rig, stage, scope);
  assert.match(dxf, /Visible only/);
  const hiddenLayer = exchangeOrganizationName('SF_LAYER', stage.organization.layers[1]);
  assert.ok(!dxf.includes(hiddenLayer) && exportStageDxf(rig, stage).includes(hiddenLayer));
  assert.match(exportStageDxf(rig, stage), /World positions are preserved/);
  assert.ok(!dxf.includes('Ghost <mesh>') && exportStageDxf(rig, stage).includes('Ghost <mesh>'));

  const interchange = { mvr: { uuids: {}, passthrough: { userData: ['<Data provider="Private"/>'] } } };
  const full = exportMvrDocument(rig, stage, '1', interchange);
  const filtered = exportMvrDocument(rig, stage, '1', interchange, undefined, scope);
  const again = exportMvrDocument(rig, stage, '1', interchange, undefined, scope);
  const scene = bytes => utf8.decode(readArchive(bytes).get('generalscenedescription.xml').data);
  const extract = (xml, name) => {
    const layers = list(child(child(child(parseXml(xml), 'GeneralSceneDescription'), 'Scene'), 'Layers'), 'Layer');
    return layers.flatMap(layer => ['Truss', 'SceneObject'].flatMap(type => list(child(layer, 'ChildList'), type)))
      .find(object => attr(object, 'name') === name);
  };
  const fullXml = scene(full.bytes), filteredXml = scene(filtered.bytes);
  assert.match(filteredXml, /<!-- Export scope: Visible only -->/);
  assert.match(fullXml, /provider="Private"/);
  assert.match(fullXml, /Ghost &lt;mesh&gt;/);
  assert.match(fullXml, /<FocusPoint [^>]*name="Audience"/);
  assert.doesNotMatch(filteredXml, /Ghost|Private|<UserData>|<FocusPoint [^>]*name="Audience"/);
  assert.ok(!filteredXml.includes(hiddenLayer) && fullXml.includes(hiddenLayer));
  assert.ok(!filteredXml.includes(id(1)));
  assert.ok(!readArchive(filtered.bytes).has(PAYLOAD_FILE.toLowerCase()));
  assert.ok(readArchive(full.bytes).has(PAYLOAD_FILE.toLowerCase()));
  assert.equal(filteredXml, scene(again.bytes));
  assert.deepEqual(extract(filteredXml, 'Authored truss 2'), extract(fullXml, 'Authored truss 2'));
  assert.ok(importMvr(filtered.bytes).rig);
});

test('D4 filtered DXF omits unused blocks and layers while preserving shared symbols and hang numbers', () => {
  const { rig, show: { stage } } = setup();
  const [firstHang, secondHang] = stage.layout.hangs;
  const hidden = new Set(['fixture:' + id(1), 'hang:' + firstHang.id, 'wall:main-led']);
  for (const unit of placeFixtures(rig).filter(unit => unit.group.id === 'washes')) {
    hidden.add('fixture:' + unit.unitId);
  }

  function recordNames(dxf, type) {
    const lines = dxf.trimEnd().split('\r\n');
    const names = [];
    let recordType;
    for (let i = 0; i < lines.length; i += 2) {
      const code = lines[i], value = lines[i + 1];
      if (code === '0') recordType = value;
      if (code === '2' && recordType === type) names.push(value);
    }
    return names;
  }

  const partial = exportStageDxf(rig, stage, { hidden });
  const filtered = exportStageDxf(rig, stage, {
    hidden: new Set([...hidden, 'hang:' + secondHang.id, 'wall:side-led']),
  });
  const full = exportStageDxf(rig, stage);
  for (const dxf of [partial, filtered, full]) {
    assert.equal(recordNames(dxf, 'BLOCK').filter(name => name === 'SF_BEAM').length, 1);
  }
  assert.equal(recordNames(partial, 'INSERT').filter(name => name === 'SF_BEAM').length, 1);
  assert.equal(recordNames(full, 'INSERT').filter(name => name === 'SF_BEAM').length, 2);
  assert.ok(!recordNames(filtered, 'BLOCK').includes('SF_WASH'));
  assert.ok(recordNames(full, 'BLOCK').includes('SF_WASH'));

  assert.ok(!recordNames(filtered, 'BLOCK').includes('SF_PA_HANG'));
  assert.ok(!recordNames(filtered, 'LAYER').includes('PA'));
  assert.ok(!recordNames(filtered, 'LAYER').includes('VIDEO_WALLS'));
  for (const dxf of [partial, full]) {
    assert.ok(recordNames(dxf, 'BLOCK').includes('SF_PA_HANG'));
    assert.ok(recordNames(dxf, 'LAYER').includes('PA'));
    assert.ok(recordNames(dxf, 'LAYER').includes('VIDEO_WALLS'));
    assert.match(dxf, /PA Hang 2/);
    assert.match(dxf, /PA 2 \(7x\)/);
  }
  assert.doesNotMatch(partial, /PA Hang 1|PA 1 \(4x\)/);
  assert.match(full, /PA Hang 1/);
  assert.match(full, /PA 1 \(4x\)/);
});

test('D4 bounds the total custom field payload independently of individual field limits', () => {
  const { show } = setup();
  const entries = Array.from({ length: 40 }, (_, index) => ({
    id: id(index + 100), x: index, z: 0, type: 'scenic', height: 2,
  }));
  const fields = Object.fromEntries(Array.from({ length: 16 }, (_, index) => ['key' + index, '😀'.repeat(256)]));
  show.stage.layout.props = entries;
  show.stage.organization.members = entries.map(prop => ({ object: 'prop:' + prop.id, fields }));
  assert.throws(() => parse(show), /512 KiB limit/);
});

test('D4 3D view hides only assigned preview roots and removes locked fixtures from preview picking', async () => {
  const { StageEngine } = await load('engine/StageEngine');
  const { rig, show } = setup();
  const fixture = { visible: true }, wall = { visible: true }, unassigned = { visible: true };
  const matching = { root: fixture, unitId: id(1), label: 'Assigned spot', type: 'beam',
    motion: 'pan-tilt', dmxUniverse: 3, dmxStart: 1 };
  const engine = Object.assign(Object.create(StageEngine.prototype), {
    currentRig: rig, lastRebuildStage: show.stage, layerAccess: organizationView(),
    organizationRoots: new Map([[fixture, 'fixture:' + id(1)], [wall, 'wall:side-led'], [unassigned, 'wall:main-led']]),
    scenicPieces: new Map(), particleEmitters: [], movingFixtures: [matching], strobes: [], blinders: [],
    neonFrame: { setLayout() {} },
  });
  assert.equal(engine.previewSpotlightFixtures().length, 1);
  engine.setLayerView({ [id(4)]: { locked: true } });
  assert.equal(fixture.visible, true);
  assert.equal(engine.previewSpotlightFixtures().length, 0);
  engine.setLayerView({ [id(2)]: { hidden: true } });
  assert.equal(fixture.visible, false);
  assert.equal(wall.visible, false);
  assert.equal(unassigned.visible, true);
  engine.setLayerView({});
  assert.equal(fixture.visible, true);
  assert.equal(wall.visible, true);
  assert.equal(engine.previewSpotlightFixtures().length, 1);
});

test('D4 marker batches draw only in the interactive viewport and release on replacement', async () => {
  const { StageEngine } = await load('engine/StageEngine');
  const { DEMO_BLACKOUT_STEPS } = await load('data/demoLighting');
  const scene = new Scene();
  const engine = Object.assign(Object.create(StageEngine.prototype), {
    scene,
    renderer: { xr: { isPresenting: false }, info: { reset() {} } },
    currentState: { blackout: false },
    standby: false,
    lastCrowdFrameInputs: { master: 1 },
    stageDetail: null,
    elapsed: 0, fpsAccum: 0, frameCounter: 0, deferredSceneTime: 0, controlLoopSeq: 0, telemetryAccum: 0,
    audioGetter: () => ({ beat: false }),
    updateScene: () => false,
    refreshLinkedHighlight() {},
  });
  const track = () => {
    const points = new Points();
    const disposed = [];
    points.geometry.addEventListener('dispose', () => disposed.push('geometry'));
    points.material.addEventListener('dispose', () => disposed.push('material'));
    return { points, disposed };
  };
  const first = track();
  const unmountFirst = engine.mountStageOverlay(first.points);
  const second = track();
  const unmountSecond = engine.mountStageOverlay(second.points);
  unmountFirst();
  assert.deepEqual(first.disposed, ['geometry', 'material']);
  assert.deepEqual(scene.children, [second.points]);

  const draw = visible => {
    engine.renderer.render = () => assert.equal(second.points.visible, visible);
    engine.renderViewport();
    assert.equal(second.points.visible, false);
  };
  draw(true);
  for (const key of ['operatorBlackout', 'offlineAudio', 'captureFrameObserver', 'webXrLease']) {
    engine[key] = true;
    draw(false);
    engine[key] = undefined;
  }
  engine.currentState.blackout = true;
  draw(false);
  engine.currentState.blackout = false;
  engine.currentState.autoDirector = true;
  engine.directedStep = DEMO_BLACKOUT_STEPS;
  draw(false);

  const frames = [];
  engine.renderer.render = () => frames.push(second.points.visible ? 'markers' : 'scene');
  engine.clearStage = () => frames.push('clear');
  engine.runControlTick(16, 'draw');
  engine.directedStep = DEMO_BLACKOUT_STEPS + 1;
  engine.runControlTick(32, 'draw');
  engine.currentState.autoDirector = false;
  engine.currentState.blackout = true;
  engine.runControlTick(48, 'draw');
  engine.currentState.blackout = false;
  engine.directedStep = DEMO_BLACKOUT_STEPS;
  engine.runControlTick(64, 'draw');
  assert.deepEqual(frames, ['clear', 'markers', 'clear', 'markers']);
  assert.equal(second.points.visible, false);

  frames.length = 0;
  engine.standby = true;
  const seqBeforeStandby = engine.controlLoopSeq;
  engine.runControlTick(80, 'draw');
  assert.deepEqual(frames, ['clear']);
  assert.equal(engine.controlLoopSeq, seqBeforeStandby);

  engine.linkedViewportActive = true;
  engine.runControlTick(96, 'draw');
  assert.equal(engine.controlLoopSeq, seqBeforeStandby);
  engine.linkedViewportActive = false;
  engine.previewRig();
  engine.runControlTick(112, 'draw');
  assert.deepEqual(frames, ['clear', 'markers', 'markers']);
  assert.equal(engine.controlLoopSeq, seqBeforeStandby + 1);
  assert.equal(second.points.visible, false);

  engine.renderer.xr.isPresenting = true;
  draw(false);
  unmountSecond();
  unmountSecond();
  assert.deepEqual(second.disposed, ['geometry', 'material']);
  assert.deepEqual(scene.children, []);

  for (const key of ['disposed', 'xrShowLighting']) {
    const rejected = track();
    engine[key] = true;
    engine.mountStageOverlay(rejected.points)();
    assert.deepEqual(scene.children, []);
    assert.deepEqual(rejected.disposed, ['geometry', 'material']);
    engine[key] = undefined;
  }
});

test('D4 stage-only rebuilds preserve the filtered neon layout', async () => {
  const { StageEngine } = await load('engine/StageEngine');
  const { resolveStudioGeometry } = await load('data/studioGeometry');
  const { rig, show } = setup();
  const stage = show.stage;
  stage.organization.members.push({ object: 'deck:main-deck', layerId: id(2) });
  const geometry = resolveStudioGeometry(rig, stage.layout);
  const filtered = () => ({
    decks: drawnRig.platforms.map(platform => platform.id),
    walls: drawnWalls.map(wall => wall.id),
  });
  let drawnRig, drawnWalls;
  const engine = Object.assign(Object.create(StageEngine.prototype), {
    currentRig: geometry.rig, lastRebuildStage: stage, screenLayout: stage.walls,
    geometrySource: rig, geometryCache: geometry, geometryKey: JSON.stringify([stage.layout, stage.walls]),
    layerAccess: organizationView(), secondaryPlayers: new Map([['side-led', {}]]),
    organizationRoots: new Map(), scenicPieces: new Map(), particleEmitters: [],
    movingFixtures: [], strobes: [], blinders: [],
    syncScreenPlayback() {}, syncScenery() {},
    neonFrame: { setLayout(rig, walls) { drawnRig = rig; drawnWalls = walls; } },
  });
  engine.setLayerView({ [id(2)]: { hidden: true } });
  const before = filtered();
  assert.ok(!before.decks.includes('main-deck') && !before.walls.includes('side-led'));
  engine.rebuildRig(rig, structuredClone(stage));
  assert.deepEqual(filtered(), before);
});

test('stage model sync omits performers from both XR engines and restores Studio placement', async () => {
  const { StageEngine } = await load('engine/StageEngine');
  const prop = { id: 'ordinary-prop' };
  const performer = { id: 'performer', role: 'performer' };
  let visibleModels;
  const engine = Object.assign(Object.create(StageEngine.prototype), {
    currentRig: fixture.rig,
    lastRebuildStage: { layout: { models: [prop, performer] } },
    userModels: { sync(_rig, models) { visibleModels = models; } },
  });
  engine.syncStageModels();
  assert.deepEqual(visibleModels, [prop, performer]);
  engine.xrShowLighting = () => {};
  engine.syncStageModels();
  assert.deepEqual(visibleModels, [prop]);
  engine.xrShowLighting = undefined;
  engine.webXrLease = {};
  engine.syncStageModels();
  assert.deepEqual(visibleModels, [prop]);
  engine.webXrLease = null;
  engine.syncStageModels();
  assert.deepEqual(visibleModels, [prop, performer]);
});
