import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = name => server.ssrLoadModule('/src/' + name + '.ts');
const { createBlankDesign } = await load('data/stageDesign');
const { INITIAL_SHOW_STATE } = await load('data/showSeed');
const { identifyStageLayout, layoutObjects, setAuthoredHangs } = await load('data/studioGeometry');
const { setHangs, setLayoutProps, setLayoutTrusses } = await load('data/stagePlan');
const { makeShowFile, parseShowFile, pruneRemovedLayoutInterchange, V18_SCHEMA_URL } = await load('data/showFile');
const { createShowBundle, openShowBundle } = await load('data/showBundle');
const { readSavedDesign, writeSavedDesign } = await load('data/savedDesign');
const { exportMvr, exportMvrDocument, PAYLOAD_FILE } = await load('interchange/mvr/exportMvr');
const { importMvr } = await load('interchange/mvr/importMvr');
const { readArchive, writeArchive, utf8 } = await load('interchange/mvr/archive');
const { laserProjectors, laserReferenceTransition, projectorValue, remapLaserReferences } = await load('data/laserProjectors');
const { createAudioModulationFrame, createAudioModulationState, evaluateAudioModulation } = await load('engine/audioModulation');
const { EMPTY_BUMP_STATE } = await load('input/bumpLedger');
const { evaluateLaserSafety } = await load('data/laserSafety');
const { editFixtureUnit, placeFixtures, removeLastFixtureUnit } = await load('data/fixturePlacement');

const fixtureId = 'ABCD0000-0000-4000-8000-000000000001';
const obsoleteId = 'ABCD0000-0000-4000-8000-000000000002';
const uuid = /^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/;
const stageWith = layout => ({ format: 'stageforge-native-stage', version: 1, walls: [], screenEvents: [], layout });
const truss = { x: -2, z: 2, endX: 2, endZ: 2, height: 4 };
const hang = { x: 3, y: 5, z: 1, yaw: 0, count: 4, tilt: 0, splay: 4 };
const prop = { x: 1, z: 2, height: 2, type: 'scenic' };
const write = (rig, stage, look = INITIAL_SHOW_STATE, cues = [], timeline) =>
  makeShowFile(rig, cues, look, null, undefined, timeline, undefined, stage);
const parse = file => parseShowFile(JSON.stringify(file));
const payload = files => JSON.parse(utf8.decode(files.get(PAYLOAD_FILE.toLowerCase()).data));

test('all native layout objects keep their identities through edits, Show JSON, bundle, recovery, and MVR', async () => {
  const rig = createBlankDesign();
  const legacy = stageWith({ trusses: [truss], hangs: [hang], props: [prop, { ...prop, x: -2 }] });
  assert.equal(write(rig, legacy).version, 3);
  assert.equal(payload(readArchive(exportMvr(rig, legacy))).version, 1);
  const prior = exportMvrDocument(rig, legacy).interchange.mvr.uuids;
  const migrated = identifyStageLayout(legacy, rig, prior);
  assert.deepEqual(layoutObjects(migrated.layout).map(item => item.id),
    [prior['truss:layout-truss-1'], prior['hang:0'], prior['prop:0'], prior['prop:1']]);
  const identified = identifyStageLayout(legacy, rig);
  assert.equal(identifyStageLayout(identified, rig), identified);
  assert.ok(layoutObjects(legacy.layout).every(item => item.id === undefined));
  const ids = layoutObjects(identified.layout).map(item => item.id);
  assert.equal(new Set(ids).size, 4);
  ids.forEach(id => assert.match(id, uuid));

  let changed = setLayoutTrusses(rig, identified, [{ ...identified.layout.trusses[0], endX: 4 }]);
  changed = setHangs(rig, changed, [{ ...changed.layout.hangs[0], count: 3 }]);
  changed = setLayoutProps(rig, changed, [changed.layout.props[1]]);
  assert.deepEqual(layoutObjects(changed.layout).map(item => item.id), [ids[0], ids[1], ids[3]]);
  changed = setLayoutTrusses(rig, changed, []);
  changed = setHangs(rig, changed, []);
  changed = setLayoutProps(rig, changed, [prop, ...changed.layout.props]);
  changed = setLayoutTrusses(rig, changed, [truss]);
  changed = setHangs(rig, changed, [hang]);
  const regrown = layoutObjects(changed.layout).map(item => item.id);
  assert.equal(regrown[3], ids[3]);
  assert.ok(regrown.slice(0, 3).every(id => uuid.test(id) && !ids.includes(id)));

  const { interchange } = exportMvrDocument(rig, identified);
  const file = makeShowFile(rig, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, changed, interchange);
  for (const deleted of ids.slice(0, 3)) assert.ok(!Object.values(file.interchange.mvr.uuids).includes(deleted));
  assert.ok(Object.values(file.interchange.mvr.uuids).includes(ids[3]));
  assert.equal(file.version, 19);
  assert.deepEqual(parse(file).stage, changed);
  const blob = await createShowBundle(file, new Map());
  const opened = await openShowBundle(new Uint8Array(await blob.arrayBuffer()));
  assert.deepEqual(opened.show.stage, changed);
  let saved;
  const storage = { setItem: (_, value) => { saved = value; }, getItem: () => saved };
  writeSavedDesign({ current: { rig, stage: legacy } }, storage);
  assert.equal(JSON.parse(saved).version, 1);
  writeSavedDesign({ current: { rig, stage: legacy }, previous: { rig, stage: changed } }, storage);
  assert.equal(JSON.parse(saved).version, 4);
  assert.deepEqual(readSavedDesign(storage).record.previous.stage, changed);
  saved = JSON.stringify({ ...JSON.parse(saved), version: 3 });
  assert.equal(readSavedDesign(storage).status, 'corrupt');

  const bytes = exportMvr(rig, changed);
  const files = readArchive(bytes);
  assert.equal(payload(files).version, 5);
  const xml = utf8.decode(files.get('generalscenedescription.xml').data);
  for (const id of regrown) assert.ok(xml.includes('uuid="' + id + '"'));
  for (const id of ids.slice(0, 3)) assert.ok(!xml.includes(id));
  assert.deepEqual(importMvr(bytes).stage, changed);
  const reordered = setLayoutProps(rig, changed, [...changed.layout.props].reverse());
  const xmlReordered = utf8.decode(readArchive(exportMvr(rig, reordered)).get('generalscenedescription.xml').data);
  assert.match(xmlReordered, new RegExp('uuid="' + regrown[3] + '"[^>]+name="Scenic prop 1"'));
});

test('readers reject malformed, duplicate, colliding and downgraded layout UUIDs', () => {
  const rig = createBlankDesign();
  rig.floorFx = [laserGroup('laser', 1, 1, fixtureId)];
  const file = write(rig, identifyStageLayout(stageWith({ trusses: [truss], props: [prop] }), rig));
  let damaged = structuredClone(file);
  damaged.stage.layout.props[0].id = '../invalid';
  assert.throws(() => parse(damaged), /stage.layout.props\[0\].id/);
  damaged.stage.layout.props[0].id = damaged.stage.layout.trusses[0].id;
  assert.throws(() => parse(damaged), /duplicate object ID/);
  damaged.stage.layout.props[0].id = fixtureId;
  assert.throws(() => parse(damaged), /duplicate object ID/);
  assert.throws(() => parse({ ...file, version: 18, $schema: V18_SCHEMA_URL }), /layout.*id/);

  const files = readArchive(exportMvr(rig, file.stage));
  const native = payload(files);
  const withPayload = value => writeArchive([...files.values()].map(entry =>
    entry.name === PAYLOAD_FILE ? { ...entry, data: utf8.encode(JSON.stringify(value)) } : entry));
  assert.throws(() => importMvr(withPayload({ ...native, stage: damaged.stage })), /duplicate object ID/);
  for (const version of [1, 2, 3, 4]) {
    const oldRig = createBlankDesign();
    assert.throws(() => importMvr(withPayload({ ...native, rig: oldRig, version })), /layout IDs require/);
  }
});

test('legacy layout UUIDs survive a save, then retire on promotion or removal before MVR export', () => {
  const rig = createBlankDesign();
  rig.audioRig.lineArrays = true;
  const legacy = stageWith({ trusses: [truss], hangs: [hang, { ...hang, x: -3 }], props: [prop] });
  const { interchange } = exportMvrDocument(rig, legacy);
  const oldIds = interchange.mvr.uuids;
  const unrelated = { 'layer:stageforge': oldIds['layer:stageforge'], 'focus:audience': oldIds['focus:audience'] };
  const save = (stage, metadata = interchange) =>
    makeShowFile(rig, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, stage, metadata);

  const reopened = parse(save(legacy));
  assert.equal(reopened.version, 4);
  assert.deepEqual(reopened.interchange, interchange);
  const promoted = identifyStageLayout(reopened.stage, rig, oldIds);
  assert.deepEqual(save(promoted).interchange.mvr.uuids, unrelated);
  const promotedExport = exportMvrDocument(rig, promoted, '1', save(promoted).interchange).interchange.mvr.uuids;
  for (const key of ['hang:0', 'hang:1', 'prop:0', 'truss:layout-truss-1']) {
    assert.ok(Object.values(promotedExport).includes(oldIds[key]));
    assert.equal(promotedExport[key], undefined);
  }

  const withoutLayout = stageWith({ hangs: [] });
  assert.deepEqual(save(withoutLayout).interchange.mvr.uuids, unrelated);
  const reset = pruneRemovedLayoutInterchange(reopened.interchange, rig, undefined, reopened.stage);
  const stock = exportMvrDocument(rig, undefined, '1', parse(save(undefined, reset)).interchange).interchange;
  for (const key of ['hang:0', 'hang:1']) {
    assert.match(stock.mvr.uuids[key], uuid);
    assert.notEqual(stock.mvr.uuids[key], oldIds[key]);
  }
  // Older files with stock arrays still keep their saved UUIDs.
  const oldStock = { mvr: { uuids: { 'hang:0': fixtureId, 'hang:1': obsoleteId } } };
  assert.deepEqual(parse(save(undefined, oldStock)).interchange, oldStock);
  assert.equal(exportMvrDocument(rig, undefined, '1', oldStock).interchange.mvr.uuids['hang:0'], fixtureId);
});

test('new speaker hangs skip fixture, layout and retained MVR UUIDs when minting an ID', t => {
  const rig = createBlankDesign();
  rig.floorFx = [laserGroup('laser', 1, 1, fixtureId)];
  const stage = stageWith({ props: [{ ...prop, id: obsoleteId }] });
  const legacyId = 'ABCD0000-0000-4000-8000-000000000003';
  const fresh = 'ABCD0000-0000-4000-8000-000000000004';
  const candidates = [fixtureId, obsoleteId, legacyId, fresh].values();
  const random = t.mock.method(crypto, 'randomUUID', () => candidates.next().value);
  const next = setAuthoredHangs(rig, stage, [hang], { 'hang:0': legacyId });
  assert.equal(next.layout.hangs[0].id, fresh);
  assert.equal(random.mock.callCount(), 4);
});

function laserGroup(id, count, dmxStartChannel, unitId) {
  return { id, count, dmxStartChannel, dmxUniverse: 1, type: 'floor_laser', modelName: 'Floor laser',
    x: 0, z: 0, spread: 1, ...(unitId ? { unitOverrides: [{ index: count - 1, unitId }] } : {}) };
}

test('legacy laser ordinals resolve, promote on save, and retire from desk, cue and take references', () => {
  const rig = createBlankDesign();
  rig.floorFx = [laserGroup('paired', 2, 1, obsoleteId), laserGroup('sibling', 1, 64, fixtureId)];
  const [first, removed, sibling] = laserProjectors(rig);
  const mapping = { id: 'laser-audio', name: 'Laser speed', enabled: true, source: 'bass', amount: 0.5,
    target: { group: 'laser', param: 'speed', projectorKey: removed.ordinalKey },
    attackMs: 100, releaseMs: 200, threshold: 0, curve: 'linear' };
  const look = { ...INITIAL_SHOW_STATE, laser: { ...INITIAL_SHOW_STATE.laser, enabled: false,
    projectors: { [first.key]: { beamCount: 4 }, [removed.ordinalKey]: { beamCount: 7 }, [sibling.key]: { beamCount: 13 } } },
    audioMap: { mappings: [mapping] } };
  const partial = { laser: look.laser, audioMap: look.audioMap };
  const cues = [{ id: 'projectors', name: 'Projectors', accent: '#ffffff', tag: 'SHOW', state: partial }];
  const timeline = { durationMs: 10, events: [{ atMs: 0, look, cueId: null, camera: 'foh', volume: 0.5,
    bump: EMPTY_BUMP_STATE,
    music: { kind: 'none', name: '', playing: false }, screen: { kind: 'none', name: '', playing: false, target: 'main-led' } }] };
  const v19 = write(rig, undefined, look, cues, timeline);
  assert.equal(v19.version, 19);
  for (const state of [v19.look, v19.cues[0].state, v19.timeline.events[0].look]) {
    assert.equal(state.laser.projectors[removed.ordinalKey], undefined);
    assert.equal(state.laser.projectors[removed.key].beamCount, 7);
    assert.equal(state.audioMap.mappings[0].target.projectorKey, removed.key);
  }
  const old = write(rig, undefined);
  assert.equal(old.version, 18);
  const legacy = parse({ ...old, look: { ...old.look, audioMap: look.audioMap, laser: { ...look.laser, projectors: { [removed.ordinalKey]: { beamCount: 7 } } } } });
  assert.equal(projectorValue(legacy.look.laser.projectors, removed).beamCount, 7);
  assert.equal(evaluateLaserSafety(rig, legacy.look.laser).projectors[1].projectorKey, removed.key);
  const unknown = structuredClone(v19);
  unknown.look.laser.projectors['unit:ABCD0000-0000-4000-8000-000000000009'] = { beamCount: 9 };
  assert.throws(() => parse(unknown), /unknown laser projector/);

  const shrunk = { ...rig, floorFx: [removeLastFixtureUnit(rig.floorFx[0]), rig.floorFx[1]] };
  const regrown = { ...shrunk, floorFx: [{ ...shrunk.floorFx[0], count: 2 }, shrunk.floorFx[1]] };
  const authored = editFixtureUnit(regrown, placeFixtures(regrown)[1], { label: 'Replacement' });
  const replacement = laserProjectors(authored)[1];
  assert.notEqual(replacement.key, removed.key);
  for (const oldLook of [look, legacy.look, v19.look, v19.cues[0].state, v19.timeline.events[0].look]) {
    const retired = remapLaserReferences(oldLook, laserReferenceTransition(rig, shrunk));
    const after = remapLaserReferences(retired, laserReferenceTransition(shrunk, authored));
    assert.equal(projectorValue(after.laser.projectors, replacement), undefined);
    assert.equal(after.audioMap.mappings.length, 0);
  }
  const preserved = remapLaserReferences(look, laserReferenceTransition(rig, authored));
  assert.equal(projectorValue(preserved.laser.projectors, sibling).beamCount, 13);
  assert.equal(projectorValue(preserved.laser.projectors, first).beamCount, 4);
  assert.equal(projectorValue(preserved.laser.projectors, replacement), undefined);
  const rotated = { ...rig, floorFx: [
    { ...rig.floorFx[0], unitOverrides: [{ index: 0, unitId: obsoleteId }] }, rig.floorFx[1],
  ] };
  const [moved, vacant] = laserProjectors(rotated);
  const movedLook = remapLaserReferences(look, laserReferenceTransition(rig, rotated));
  assert.equal(projectorValue(movedLook.laser.projectors, moved).beamCount, 7);
  assert.equal(projectorValue(movedLook.laser.projectors, vacant), undefined);

  const oldRig = { ...rig, floorFx: [laserGroup('paired', 2, 1)] };
  const oldLook = { ...INITIAL_SHOW_STATE, laser: legacy.look.laser };
  assert.equal(write(oldRig, undefined, oldLook).version, 2);
  const fewer = { ...oldRig, floorFx: [removeLastFixtureUnit(oldRig.floorFx[0])] };
  const afterDeletion = remapLaserReferences(oldLook, laserReferenceTransition(oldRig, fewer));
  assert.equal(projectorValue(afterDeletion.laser.projectors, laserProjectors(oldRig)[1]), undefined);
});


test('audio mappings using the ordinal and UUID reach the same projector', () => {
  const rig = createBlankDesign();
  rig.floorFx = [laserGroup('paired', 2, 1, fixtureId)];
  const [, projector] = laserProjectors(rig);
  const base = { name: 'Projector modulation', enabled: true, source: 'bass', amount: 0.5,
    attackMs: 100, releaseMs: 200, threshold: 0, curve: 'linear' };
  const look = { ...INITIAL_SHOW_STATE, audioReactive: true, audioMap: { mappings: [
    { ...base, id: 'legacy', target: { group: 'laser', param: 'speed', projectorKey: projector.ordinalKey } },
    { ...base, id: 'durable', target: { group: 'laser', param: 'intensity', projectorKey: projector.key } },
  ] } };
  const metrics = { playing: true, energy: 1, bass: 1, mid: 0, high: 0, beat: false, drop: false, spectrum: new Float32Array(32) };
  const frame = evaluateAudioModulation(look, metrics, createAudioModulationState(), 1 / 60,
    createAudioModulationFrame(), new Map([[projector.ordinalKey, projector.key]]));
  assert.deepEqual(Object.keys(frame.laser.projectors), [projector.key]);
  assert.equal(frame.laser.projectors[projector.key].speedMapped, true);
  assert.equal(frame.laser.projectors[projector.key].intensityMapped, true);
});
