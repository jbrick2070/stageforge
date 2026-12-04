import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => compiler.close());
const load = name => compiler.ssrLoadModule('/src/' + name + '.ts');

const { editFixtureUnit, placeFixtures } = await load('data/fixturePlacement');
const { makeShowFile, parseShowFile, referencedFiles, V19_SCHEMA_URL } = await load('data/showFile');
const { createShowBundle, openShowBundle } = await load('data/showBundle');
const { readSavedDesign, writeSavedDesign } = await load('data/savedDesign');
const { identifyStageLayout, withIdentifiedStageLayout } = await load('data/studioGeometry');
const { convertLayoutTruss, removeStageItem } = await load('data/stagePlan');
const { organizationObjects, organizationView, changeLayerView, readLayerView, exchangeOrganizationName, pruneOrganization, protectedOrganizationObjectChanged } =
  await load('data/stageOrganization');
const { exportStageDxf } = await load('data/stageDxf');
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
  const plainMvr = readArchive(exportMvrDocument(rig, stage).bytes);
  assert.equal(JSON.parse(utf8.decode(plainMvr.get(PAYLOAD_FILE.toLowerCase()).data)).version, 5);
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

test('D4 pruning the last fields-only membership restores minimum writer versions', () => {
  const { rig, stage, look } = fixture;
  const withoutWall = { ...stage, screenEvents: [], walls: stage.walls.filter(wall => wall.id !== 'side-led') };
  const withOrphan = { ...withoutWall, organization: {
    layers: [], classes: [], members: [{ object: 'wall:side-led', fields: { crew: 'Video' } }],
  } };
  const pruned = pruneOrganization(rig, withOrphan);
  assert.equal(pruned.organization, undefined);
  const show = makeShowFile(rig, [], look, null, undefined, undefined, undefined, pruned);
  assert.equal(show.version, 3);
  const mvr = readArchive(exportMvrDocument(rig, pruned).bytes);
  assert.equal(JSON.parse(utf8.decode(mvr.get(PAYLOAD_FILE.toLowerCase()).data)).version, 1);
  let saved;
  writeSavedDesign({ current: { rig, stage: pruned } }, { setItem: (_, value) => { saved = value; } });
  assert.equal(JSON.parse(saved).version, 1);
});

test('D4 treats layout truss renumbering as a label change and still detects protected geometry edits', () => {
  const { rig } = fixture;
  const stage = structuredClone(fixture.stage);
  const [first] = stage.layout.trusses;
  const protectedSpan = { ...first, height: 5.12345 };
  stage.layout.trusses = [first, protectedSpan];
  stage.organization = {
    layers: [{ id: id(2), name: 'Protected' }], classes: [],
    members: [{ object: 'truss:layout-truss-2', layerId: id(2), fields: { crew: 'Rigging' } }],
  };
  const identified = identifyStageLayout(stage, rig, undefined, { kind: 'trusses', index: 1 });
  const deleted = removeStageItem(rig, identified, { kind: 'span', id: '0' });
  const converted = convertLayoutTruss(rig, identified, 0);
  for (const next of [{ rig, stage: deleted }, converted]) {
    assert.deepEqual(next.stage.layout.trusses, [identified.layout.trusses[1]]);
    assert.deepEqual(next.stage.organization, identified.organization);
    for (const flag of ['hidden', 'locked']) {
      const view = { [id(2)]: { [flag]: true } };
      assert.equal(protectedOrganizationObjectChanged(rig, identified, next.rig, next.stage, view), false);
      const moved = structuredClone(next.stage);
      moved.layout.trusses[0].height += 1;
      assert.equal(protectedOrganizationObjectChanged(rig, identified, next.rig, moved, view), true);
    }
  }
});

test('D4 duplicate overlay labels use definition positions even with unused definitions and reversed UUID order', async () => {
  const { buildStageOverlay } = await load('data/stageOverlay');
  const decks = organizationObjects(fixture.rig, fixture.stage).filter(object => object.key.startsWith('deck:'));
  const objects = [decks[0].key, 'wall:side-led'];
  const definitions = [4, 3, 2, 1].map((n, index) => ({ id: id(n), name: index === 2 ? 'Spare' : 'Tour' }));
  for (const mode of ['layer', 'class']) {
    const stage = { ...fixture.stage, organization: {
      layers: mode === 'layer' ? definitions : [],
      classes: mode === 'class' ? definitions : [],
      members: objects.map((object, index) => {
        const definition = definitions[index === 0 ? 1 : 3].id;
        return mode === 'layer' ? { object, layerId: definition } : { object, classIds: [definition] };
      }),
    } };
    const { legend, markers } = buildStageOverlay(fixture.rig, stage, {}, { mode });
    for (const [object, label] of [[objects[0], 'Tour (2)'], [objects[1], 'Tour (4)']]) {
      const { color } = markers.find(marker => marker.object === object);
      assert.equal(legend.find(entry => entry.color === color)?.label, label);
    }
  }
});

test('D4 protects descendants when an ancestor is removed or the child layer is reparented', () => {
  const { rig, show, organization } = setup();
  const child = organization.layers[1];
  const members = [organization.members[0]];
  const stage = { ...show.stage, organization: { ...organization, members } };
  const withLayers = layers => ({ ...stage, organization: { ...stage.organization, layers } });
  const detached = { ...child, parentId: undefined };
  for (const flag of ['hidden', 'locked']) {
    const view = { [id(2)]: { [flag]: true } };
    assert.equal(protectedOrganizationObjectChanged(rig, stage, rig, withLayers([detached]), view), true);
    assert.equal(protectedOrganizationObjectChanged(rig, stage, rig, withLayers([organization.layers[0], detached]), view), true);
    assert.equal(protectedOrganizationObjectChanged(rig, stage, rig,
      withLayers([{ ...organization.layers[0], name: 'Renamed' }, child]), view), false);
  }
  assert.equal(protectedOrganizationObjectChanged(rig, stage, rig, withLayers([detached]), {}), false);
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

test('D4 keeps membership when an identified layout span becomes a rig truss', async () => {
  const { convertLayoutTruss } = await load('data/stagePlan');
  const { rig, show } = setup();
  const span = show.stage.layout.trusses[0];
  show.stage.organization.members.push({ object: 'span:' + span.id, layerId: id(2) });
  const converted = convertLayoutTruss(rig, show.stage, 0);
  assert.equal(converted.rig.trussPods.at(-1).id, span.id);
  assert.equal(converted.stage.organization.members.at(-1).object, 'truss:' + span.id);
  assert.deepEqual(makeShowFile(converted.rig, [], fixture.look, null, undefined, fixture.timeline,
    undefined, converted.stage).stage.organization, converted.stage.organization);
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

test('D4 validates authored custom fields and exports spreadsheet and XML text safely', async () => {
  const { checkCustomFields, stageExportScope } = await load('data/stageOrganization');
  const { exportStageFieldsCsv, exportStageSvg } = await load('data/stageDrawing');
  const { rig, show } = setup();
  const fields = { note: '  =1+2,"<script>&\'x\'</script>"', negative: -42, enabled: false, blank: '' };
  const member = show.stage.organization.members[0];
  member.fields = fields;
  assert.doesNotThrow(() => checkCustomFields(fields));
  for (const invalid of [[], null, { prototype: 1 }, { key: {} }, { key: Infinity }, { key: NaN },
    { key: '\ud800' }, { key: '\u0000' }, { key: '😀'.repeat(257) },
    Object.fromEntries(Array.from({ length: 17 }, (_, i) => ['key' + i, i]))]) {
    assert.throws(() => checkCustomFields(invalid), /custom field|Custom field/);
  }

  const csv = exportStageFieldsCsv(rig, show.stage);
  assert.match(csv, /,enabled,boolean,false\r\n/);
  assert.match(csv, /,negative,number,-42\r\n/);
  assert.match(csv, /,note,string,"'  =1\+2,""/);
  assert.equal(exportStageFieldsCsv(rig, { ...show.stage, organization: { ...show.stage.organization,
    members: [{ ...member, fields: Object.fromEntries(Object.entries(fields).reverse()) }],
  } }), csv);

  const svg = exportStageSvg(rig, show.stage);
  assert.ok(svg.includes('&lt;script&gt;&amp;&apos;x&apos;&lt;/script&gt;'));
  assert.ok(!svg.includes('<script>'));
  const scope = stageExportScope(show.stage.organization, { [id(3)]: { hidden: true } });
  const header = 'Scope,Object ID,Object,Layer ID,Layer,Field,Type,Value\r\n';
  assert.equal(exportStageFieldsCsv(rig, show.stage, scope),
    header + '"Visible objects only (local layer and class visibility, 1 hidden object omitted)",,,,,,,\r\n');
  assert.equal(exportStageFieldsCsv(fixture.rig, fixture.stage), header + 'Full show,,,,,,,\r\n');
  assert.ok(!exportStageSvg(rig, show.stage, scope).includes(member.object));
  assert.ok(exportStageSvg(rig, show.stage, scope).includes('wall:side-led'));
  const legacy = exportStageSvg(fixture.rig, fixture.stage);
  assert.match(legacy, /data-object="legacy-hang:0"/);
  assert.match(legacy, /data-object="legacy-prop:0"/);

  const bad = structuredClone(show);
  bad.stage.organization.members[0].fields.note = '\ud800';
  assert.throws(() => parse(bad), /Custom field values/);
  const full = readArchive(exportMvrDocument(rig, show.stage).bytes);
  const payload = JSON.parse(utf8.decode(full.get(PAYLOAD_FILE.toLowerCase()).data));
  payload.stage.organization.members[0].fields = { bad: [1] };
  assert.throws(() => importMvr(writeArchive([...full.values()].map(entry => entry.name === PAYLOAD_FILE
    ? { ...entry, data: utf8.encode(JSON.stringify(payload)) } : entry))), /fields\.bad/);
});

test('D4 filtered DXF and MVR omit inherited hidden geometry and keep visible layer identities, positions and patch', async () => {
  const { stageExportScope } = await load('data/stageOrganization');
  const { rig, show, organization } = setup();
  // Hide a fixture through its parent layer. The screen is visible and locally locked.
  organization.members[1].layerId = undefined;
  show.stage.organization = organization;
  const viewport = { [id(2)]: { hidden: true }, [id(5)]: { locked: true } };
  const scope = stageExportScope(organization, viewport);
  const allDxf = exportStageDxf(rig, show.stage);
  const filteredDxf = exportStageDxf(rig, show.stage, scope);
  const hiddenUnit = placeFixtures(rig)[0];
  const patch = `U${hiddenUnit.universe}.${String(hiddenUnit.address).padStart(3, '0')}`;
  assert.ok(allDxf.includes(patch));
  assert.ok(!filteredDxf.includes(patch));
  assert.ok(filteredDxf.includes('1 hidden object omitted'));
  assert.ok(filteredDxf.includes('DXF layers are flat'));
  const stageXml = scope => {
    const files = readArchive(exportMvrDocument(rig, show.stage, '1', undefined, undefined, scope).bytes);
    return { files, xml: utf8.decode(files.get('generalscenedescription.xml').data) };
  };
  const full = stageXml();
  const filtered = stageXml(scope);
  assert.ok(full.xml.includes(`uuid="${id(1)}"`));
  assert.ok(!filtered.xml.includes(`uuid="${id(1)}"`));
  assert.match(filtered.xml, /<!-- Visible objects only \(local layer and class visibility, 1 hidden object omitted\) -->/);
  assert.ok(!filtered.files.has(PAYLOAD_FILE.toLowerCase()));
  assert.equal(child(child(parseXml(filtered.xml), 'GeneralSceneDescription'), 'UserData'), undefined);
  const layersOf = xml => list(child(child(child(parseXml(xml), 'GeneralSceneDescription'), 'Scene'), 'Layers'), 'Layer');
  const fullLayers = layersOf(full.xml);
  const visibleLayers = layersOf(filtered.xml);
  assert.deepEqual(visibleLayers.map(layer => attr(layer, 'uuid')), fullLayers.map(layer => attr(layer, 'uuid')));
  assert.deepEqual(
    list(child(visibleLayers[0], 'ChildList'), 'VideoScreen'), list(child(fullLayers[0], 'ChildList'), 'VideoScreen'),
  );
  assert.deepEqual(
    list(child(visibleLayers[0], 'ChildList'), 'Fixture'), list(child(fullLayers[0], 'ChildList'), 'Fixture'),
  );
  assert.ok(!placeFixtures(importMvr(exportMvrDocument(rig, show.stage, '1', undefined, undefined, scope).bytes).rig)
    .some(unit => unit.universe === hiddenUnit.universe && unit.address === hiddenUnit.address));
});

test('D4 overlay palettes preserve object colors across visibility changes and leave scene materials and DMX buffers intact', async () => {
  const { buildStageOverlay } = await load('data/stageOverlay');
  const { StageEngine } = await load('engine/StageEngine');
  const { exportRoleOf, withExportRole } = await load('engine/exportRole');
  const { Scene, Mesh, MeshBasicMaterial } = await import('three');
  const { rig, show, organization } = setup();
  const key = organization.members[0].object;
  for (const mode of ['layer', 'class', 'universe', 'field', 'model', 'phase', 'weight', 'patch']) {
    const overlay = { mode, field: 'spare' };
    const result = buildStageOverlay(rig, show.stage, {}, overlay);
    assert.ok(result.legend.some(entry => entry.label === 'Unknown / unassigned'));
    assert.ok(result.markers.some(marker => marker.object === key));
    const hidden = buildStageOverlay(rig, show.stage, { [id(3)]: { hidden: true } }, overlay);
    assert.ok(!hidden.markers.some(marker => marker.object === key));
    assert.deepEqual(hidden.legend, result.legend);
  }
  assert.ok(buildStageOverlay(rig, show.stage, {}, { mode: 'field', field: 'spare' }).legend.some(entry => entry.label === 'false'));

  const scene = new Scene();
  const mesh = withExportRole(new Mesh(undefined, new MeshBasicMaterial({ color: '#aa2288' })), 'stage');
  scene.add(mesh);
  const engine = Object.assign(Object.create(StageEngine.prototype), {
    scene, lastRebuildSource: rig, lastRebuildStage: show.stage, layerView: {},
    dmxUniverse1: new Uint8Array([98, 32, 128]), physicalDmxU1: new Uint8Array([2, 35, 182]),
    serialPhysicalDmxU1: new Uint8Array([56, 72, 19]),
  });
  const keys = ['dmxUniverse1', 'physicalDmxU1', 'serialPhysicalDmxU1'];
  const bytes = () => keys.map(key => Array.from(engine[key]));
  const before = bytes();
  engine.setDisplayOverlay({ mode: 'field', field: 'spare' });
  assert.ok(engine.displayColorsForTest()[key]);
  assert.equal(scene.children[1].isPoints, true);
  assert.equal(exportRoleOf(scene.children[1]), 'preview');
  assert.deepEqual(engine.missingExportRolesForTest(), []);
  assert.ok(scene.children[1].geometry.getAttribute('color').count > 0);
  assert.equal(mesh.material.color.getHexString(), 'aa2288');
  assert.deepEqual(bytes(), before);
  let disposed = 0;
  scene.children[1].geometry.addEventListener('dispose', () => disposed++);
  scene.children[1].material.addEventListener('dispose', () => disposed++);
  engine.setDisplayOverlay({ mode: 'off' });
  assert.equal(disposed, 2);
  assert.deepEqual(scene.children, [mesh]);
  assert.deepEqual(engine.displayColorsForTest(), {});
  assert.deepEqual(bytes(), before);
});


test('D4 keeps fields and visibility when MVR export promotes a legacy layout span to a durable ID', async () => {
  const { stageExportScope } = await load('data/stageOrganization');
  const stage = structuredClone(fixture.stage);
  const legacy = organizationObjects(fixture.rig, stage).find(object => object.key.startsWith('truss:layout-truss-'));
  assert.ok(legacy);
  stage.organization = {
    layers: [{ id: id(2), name: 'Spans' }], classes: [],
    members: [{ object: legacy.key, layerId: id(2), fields: { crew: 'Rigging' } }],
  };
  const propOnly = identifyStageLayout(stage, fixture.rig, undefined, { kind: 'props', index: 0 });
  assert.match(propOnly.layout.props[0].id, /^[0-9A-F-]{36}$/);
  assert.equal(propOnly.layout.trusses[0].id, undefined);
  assert.deepEqual(propOnly.organization, stage.organization);
  const identified = identifyStageLayout(stage, fixture.rig);
  const span = 'span:' + identified.layout.trusses[0].id;
  assert.equal(identified.organization.members[0].object, span);
  const afterExport = { ...stage, organization: { ...stage.organization,
    members: [{ ...stage.organization.members[0], fields: { crew: 'Lighting' } }],
  } };
  assert.deepEqual(withIdentifiedStageLayout(afterExport, fixture.rig, identified.layout).organization.members,
    [{ object: span, layerId: id(2), fields: { crew: 'Lighting' } }]);
  const full = importMvr(exportMvrDocument(fixture.rig, identified).bytes);
  assert.deepEqual(full.stage.organization, identified.organization);
  const scope = stageExportScope(identified.organization, { [id(2)]: { hidden: true } });
  const filtered = readArchive(exportMvrDocument(fixture.rig, identified, '1', undefined, undefined, scope).bytes);
  assert.ok(!utf8.decode(filtered.get('generalscenedescription.xml').data).includes(identified.layout.trusses[0].id));
});
