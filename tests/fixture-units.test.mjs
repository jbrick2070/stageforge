import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const load = path => server.ssrLoadModule('/src/' + path + '.ts');
const { createBlankDesign, withPlatforms } = await load('data/stageDesign');
const { INITIAL_SHOW_STATE } = await load('data/showSeed');
const { buildDmxPatch, fixtureScope, repatchGroupUniverse, repatchGroup } = await load('data/dmxPatch');
const { placeFixtures, editFixtureUnit, localFixturePose, removeLastFixtureUnit } = await load('data/fixturePlacement');
const { makeShowFile, parseShowFile, pruneRemovedFixtureInterchange, retireSupersededFixtureFocus } = await load('data/showFile');
const { makeDesignRecoveryShow, readSavedDesign, writeSavedDesign } = await load('data/savedDesign');
const { buildShowPaperwork, patchSheetCsv } = await load('data/showPaperwork');
const { patchCsv } = await load('data/patchCsv');
const { exportStageDxf } = await load('data/stageDxf');
const { computeReachMap, evaluateStaticHeadMeasures, checkRigAimReachability } = await load('data/measure');
const { evaluateRigLoads } = await load('data/rigLoads');
const { evaluatePreflight, computePreflightRevision } = await load('data/preflight');
const { cueLook } = await load('data/cueLook');
const { fixtureUsesExtendedDmx } = await load('data/dmxUniverses');
const { focusMarks } = await load('engine/focusAim');
const { exportMvr, stageforgeUuid, PAYLOAD_FILE } = await load('interchange/mvr/exportMvr');
const { importMvr } = await load('interchange/mvr/importMvr');
const { readArchive, writeArchive, utf8 } = await load('interchange/mvr/archive');
const { attr, child, list, parseXml, text } = await load('interchange/mvr/xml');

const HUNG = 'ABCD0000-0000-4000-8000-000000000001';
const FLOOR = 'ABCD0000-0000-4000-8000-000000000002';

function reference() {
  const rig = withPlatforms(createBlankDesign(), [{ id: 'deck', name: 'Deck', width: 8, depth: 8, x: 0, z: 0, height: 1.25 }]);
  rig.trussPods = [{
    id: 'front', name: 'Front truss', shape: 'box', rotationY: 0.3, x: 0.8, z: 0.25,
    width: 6, baseY: 6, motorized: false, motorMinY: 6, motorMaxY: 6,
    fixtures: [{ id: 'pair', modelName: 'Hung Spot', count: 2, type: 'beam', dmxUniverse: 1, dmxStartChannel: 1,
      unitOverrides: [{ index: 1, fixtureId: 'Console-28' }] }],
  }];
  rig.floorFx = [{ id: 'floor-pair', modelName: 'Floor Spot', count: 2, type: 'floor_beam',
    dmxUniverse: 2, dmxStartChannel: 101, x: 1, z: 1, spread: 2 }];
  return rig;
}

const save = rig => makeShowFile(rig, [], INITIAL_SHOW_STATE, null);
const inspectArchive = bytes => {
  const files = readArchive(bytes);
  const root = child(parseXml(utf8.decode(files.get('generalscenedescription.xml').data)), 'GeneralSceneDescription');
  const layer = list(child(child(root, 'Scene'), 'Layers'), 'Layer')[0];
  return { files, nodes: child(layer, 'ChildList') };
};
const within = (actual, expected, epsilon = 1e-8) => assert.ok(Math.abs(actual - expected) < epsilon, `${actual} vs ${expected}`);

test('scoped unit edits preserve both identities and sibling placement through show, MVR, paperwork and DXF', () => {
  const rig = reference();
  const [sibling, hung, floor, floorSibling] = placeFixtures(rig);
  const legacy = save(rig);
  assert.equal(legacy.version, 17);

  const world = { x: -1.1234, y: 5.43, z: 0.789, yaw: -0.61 };
  const edited = editFixtureUnit(rig, hung, { pose: localFixturePose(rig, hung, world), label: 'Downstage spot',
    dmxUniverse: 2, dmxStartChannel: 201, focusMarkId: 'platform:deck' }, HUNG);
  const nextFloor = placeFixtures(edited)[2];
  const worldFloor = { x: 1.752, y: 0.45, z: -0.123, yaw: 0.83 };
  const both = editFixtureUnit(edited, nextFloor, { pose: localFixturePose(edited, nextFloor, worldFloor),
    label: 'Floor accent', dmxStartChannel: 260, focusMarkId: 'audience' }, FLOOR);
  const show = save(both);
  assert.equal(show.version, 18);
  const reopened = parseShowFile(JSON.stringify(show));
  const units = placeFixtures(reopened.rig);
  assert.deepEqual([units[0].position, units[3].position], [sibling.position, floorSibling.position]);
  for (const [unit, target] of [[units[1], world], [units[2], worldFloor]]) {
    for (const axis of ['x', 'y', 'z']) within(unit.position[axis], target[axis]);
    within(unit.yaw, target.yaw);
  }
  assert.deepEqual(units.map(unit => [unit.universe, unit.address]), [[1, 1], [2, 201], [2, 260], [2, floorSibling.address]]);
  const patch = buildDmxPatch(reopened.rig);
  assert.equal(patch.claimed[1][hung.address], 0);
  assert.equal(patch.claimed[2][floor.address], 0);
  assert.equal(patch.claimed[2][201], 1);
  assert.equal(patch.claimed[2][260], 1);
  assert.deepEqual([units[1].unitId, units[1].fixtureId, units[1].label], [HUNG, 'Console-28', 'Downstage spot']);
  assert.equal(units[2].unitId, FLOOR);
  assert.equal(buildShowPaperwork(reopened.rig, undefined, []).units[1].label, 'Downstage spot');
  assert.equal(computeReachMap(reopened.rig).areas[1].label, 'Downstage spot');
  assert.match(patchSheetCsv(buildShowPaperwork(reopened.rig, undefined, [])), /Downstage spot,Console-28/);
  assert.match(patchCsv(reopened.rig), /"Downstage spot","Console-28"/);
  assert.match(exportStageDxf(reopened.rig), /U2\.201[\s\S]*FixtureID: Console-28[\s\S]*Downstage spot/);

  const bytes = exportMvr(reopened.rig);
  const { nodes, files } = inspectArchive(bytes);
  const marks = list(nodes, 'FocusPoint');
  const fixtureNodes = list(nodes, 'Fixture');
  const exported = fixtureNodes.find(fixture => attr(fixture, 'uuid') === HUNG);
  const standing = fixtureNodes.find(fixture => attr(fixture, 'uuid') === FLOOR);
  assert.equal(attr(exported, 'name'), 'Downstage spot');
  assert.equal(text(exported, 'FixtureID'), 'Console-28');
  assert.equal(text(list(child(exported, 'Addresses'), 'Address')[0], '#text'), '713');
  assert.equal(text(standing, 'Focus'), attr(marks.find(mark => attr(mark, 'name') === 'Audience'), 'uuid'));
  assert.equal(text(exported, 'Focus'), attr(marks.find(mark => attr(mark, 'name') === 'Deck'), 'uuid'));
  assert.equal(JSON.parse(utf8.decode(files.get(PAYLOAD_FILE.toLowerCase()).data)).version, 4);
  assert.deepEqual(importMvr(bytes).rig, reopened.rig);

  const renamed = editFixtureUnit(reopened.rig, units[1], { label: 'Revised' });
  const renamedUnit = placeFixtures(renamed)[1];
  assert.deepEqual([renamedUnit.unitId, renamedUnit.fixtureId, renamedUnit.label], [HUNG, 'Console-28', 'Revised']);
  const group = renamed.trussPods[0].fixtures[0];
  const removed = { ...renamed, trussPods: [{ ...renamed.trussPods[0], fixtures: [removeLastFixtureUnit(group)] }] };
  const metadata = { mvr: { uuids: { 'fixture:["pod","front","pair",1]': HUNG, 'truss:front': FLOOR } } };
  assert.deepEqual(pruneRemovedFixtureInterchange(metadata, removed).mvr.uuids, { 'truss:front': FLOOR });
  removed.trussPods[0].fixtures[0].count++;
  assert.notEqual(placeFixtures(removed)[1].unitId, HUNG);
});

test('independent patch participates in occupancy, group repatching and the fail-closed transport gate', () => {
  const rig = reference();
  const hung = placeFixtures(rig)[1];
  assert.throws(() => editFixtureUnit(rig, hung, { dmxUniverse: 2, dmxStartChannel: 101 }, HUNG), /overlaps/);
  assert.throws(() => editFixtureUnit(rig, hung, { dmxUniverse: 2, dmxStartChannel: 510 }, HUNG), /exceeds/);
  const next = editFixtureUnit(rig, hung, { dmxUniverse: 3, dmxStartChannel: 13 }, HUNG);
  const group = next.trussPods[0].fixtures[0];
  const scope = fixtureScope('front');
  const moved = repatchGroupUniverse(next, group, scope, 2);
  assert.equal(moved.ok, true);
  assert.equal(moved.group.unitOverrides[0].dmxUniverse, 3);
  assert.equal(moved.group.unitOverrides[0].dmxStartChannel, 13);
  assert.equal(fixtureUsesExtendedDmx(moved.group), true);
  assert.equal(fixtureUsesExtendedDmx({ ...group, dmxUniverse: 3, unitOverrides: [
    { index: 0, dmxUniverse: 1 }, { index: 1, dmxUniverse: 2 },
  ] }), false);
  const change = repatchGroup(next, group, { modelName: 'Wide', dmxChannels: 32 }, scope);
  assert.equal(change.ok, true);
  assert.equal(change.group.unitOverrides[0].dmxStartChannel, 13);
  const preflight = rig => evaluatePreflight({ rig, cues: [], showState: INITIAL_SHOW_STATE });
  assert.ok(preflight(next).rows.some(row => row.hardBlock && row.findings.some(finding => finding.code === 'dmx_universe_unsupported')));
  assert.notEqual(computePreflightRevision({ rig, cues: [] }), computePreflightRevision({ rig: next, cues: [] }));
  next.floorFx[0].unitOverrides = [{ index: 0, dmxUniverse: 3, dmxStartChannel: 13 }];
  const overlap = buildDmxPatch(next);
  assert.equal(overlap.claimed[3][13], 2);
  assert.deepEqual(overlap.units.filter(unit => unit.conflict).map(unit => unit.effectiveStart), [0, 0]);
  assert.ok(preflight(next).rows.some(row => row.hardBlock && row.findings.some(finding => finding.code === 'dmx_conflict')));
});

test('explicit cue aim wins, then fixture focus, then desk movement when missing or cleared', () => {
  const rig = reference();
  rig.trussPods[0].fixtures[0].unitOverrides = [{ index: 0, focusMarkId: 'platform:deck' }];
  rig.floorFx[0].unitOverrides = [{ index: 0, focusMarkId: 'audience' }];
  const [deck, audience] = focusMarks(rig);
  const desk = { ...INITIAL_SHOW_STATE, movementMode: 'manual', focusMarkId: null, manualPan: 0.1, manualTilt: 0.25 };
  const aims = (config, state) => evaluateStaticHeadMeasures(config, state);
  const targetDot = ({ lensOrigin, direction }, target) => {
    const offset = ['x', 'y', 'z'].map(axis => target[axis] - lensOrigin[axis]);
    return ['x', 'y', 'z'].reduce((sum, axis, i) => sum + offset[i] * direction[axis], 0) / Math.hypot(...offset);
  };
  const defaults = aims(rig, desk);
  assert.ok(targetDot(defaults[0], deck) > 0.999);
  assert.ok(targetDot(defaults[2], audience) > 0.999);

  const cue = { state: { focusMarkId: 'audience', manualPan: 0, manualTilt: 0 } };
  const explicit = cueLook({ ...desk, movementMode: 'fan', movingGroups: { beam: { movementMode: 'fan' } } }, cue);
  assert.equal(explicit.movementMode, 'manual');
  const onCue = aims(rig, explicit);
  assert.ok(targetDot(onCue[0], audience) > 0.999);
  assert.ok(targetDot(onCue[1], audience) > 0.999);
  assert.notDeepEqual(onCue[0].direction, defaults[0].direction);

  assert.deepEqual(aims(rig, { ...desk, focusMarkId: 'missing' })[0].direction, defaults[0].direction);
  const missing = structuredClone(rig);
  missing.trussPods[0].fixtures[0].unitOverrides[0].focusMarkId = 'platform:removed-deck';
  missing.floorFx[0].unitOverrides = undefined;
  const cleared = structuredClone(missing);
  cleared.trussPods[0].fixtures[0].unitOverrides = undefined;
  assert.deepEqual(aims(missing, desk).map(unit => unit.direction), aims(cleared, desk).map(unit => unit.direction));
  assert.match(JSON.stringify([...checkRigAimReachability(missing, desk).values()]), /removed-deck/);
  assert.deepEqual(aims(parseShowFile(JSON.stringify(save(rig))).rig, desk).map(unit => unit.direction), defaults.map(unit => unit.direction));
});

test('v18, local recovery v3 and native MVR v4 reject malformed or downgraded unit overrides', () => {
  const rig = reference();
  rig.trussPods[0].fixtures[0].unitOverrides[0].unitId = HUNG;
  rig.floorFx[0].unitOverrides = [{ index: 0, unitId: FLOOR, dmxUniverse: 4, label: 'Floor accent' }];
  const show = save(rig);
  const { files } = inspectArchive(exportMvr(rig));
  const embedded = files.get(PAYLOAD_FILE.toLowerCase());
  const payload = JSON.parse(utf8.decode(embedded.data));
  let local;
  writeSavedDesign({ current: { rig }, previous: { rig: reference() } }, { setItem: (_key, value) => { local = value; } });
  assert.equal(JSON.parse(local).version, 3);
  assert.equal(makeDesignRecoveryShow(readSavedDesign({ getItem: () => local }).record.current).version, 18);

  const rewriteMvr = value => writeArchive([...files.values()].map(entry => entry === embedded
    ? { ...entry, data: utf8.encode(JSON.stringify(value)) } : entry));
  const downgrade = { ...show, version: 17, $schema: show.$schema.replace('v18', 'v17') };
  assert.throws(() => parseShowFile(JSON.stringify(downgrade)), /unitOverrides/);
  assert.throws(() => importMvr(rewriteMvr({ ...payload, version: 3 })), /unitOverrides/);
  assert.equal(readSavedDesign({ getItem: () => JSON.stringify({ ...JSON.parse(local), version: 2 }) }).status, 'corrupt');
  assert.throws(() => importMvr(rewriteMvr({ ...payload, stage: { walls: [] } })), /design.stage/);
  for (const bad of [
    { unitId: HUNG.toLowerCase() }, { unitId: 'invalid' }, { dmxUniverse: 17 }, { dmxStartChannel: 0 },
    { label: '\u0000' }, { focusMarkId: '' }, { focusMarkId: 'x'.repeat(266) }, { label: [] }, { unknown: true },
  ]) {
    const damaged = structuredClone(show);
    Object.assign(damaged.rig.floorFx[0].unitOverrides[0], bad);
    assert.throws(() => parseShowFile(JSON.stringify(damaged)), /unitOverrides/);
    assert.throws(() => importMvr(rewriteMvr({ ...payload, rig: damaged.rig })), /unitOverrides/);
    assert.equal(readSavedDesign({
      getItem: () => JSON.stringify({ ...JSON.parse(local), current: { rig: damaged.rig } }),
    }).status, 'corrupt');
  }
});

test('foreign focus-point nodes and fixture references survive Show JSON and MVR re-export', () => {
  const foreignMark = stageforgeUuid('focus:audience');
  const matrix = '{1,0,0}{0,1,0}{0,0,1}{0,0,11000000}';
  const xml = `<GeneralSceneDescription verMajor="1" verMinor="6" provider="Reference console">
    <Scene><Layers><Layer uuid="ABCD0000-0000-4000-8000-000000000010" name="Focused rig"><ChildList>
      <Fixture uuid="${HUNG}" name="Fixture label from console">
        <Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,4000}</Matrix>
        <GDTFSpec>spot.gdtf</GDTFSpec><GDTFMode>Standard</GDTFMode>
        <Focus>${foreignMark}</Focus><FixtureID>Console-42</FixtureID>
        <Addresses><Address break="0">101</Address></Addresses>
      </Fixture>
      <FocusPoint uuid="${foreignMark}" name="Foreign focus"><Matrix>${matrix}</Matrix></FocusPoint>
    </ChildList></Layer></Layers></Scene>
  </GeneralSceneDescription>`;
  const imported = importMvr(writeArchive([{ name: 'GeneralSceneDescription.xml', data: utf8.encode(xml) }]));
  assert.ok(imported.report.findings.some(finding => finding.code === 'object-skipped' && /focus point.*retained/.test(finding.message)));
  const [unit] = placeFixtures(imported.rig);
  assert.equal(unit.unitId, HUNG);
  assert.equal(unit.fixtureId, 'Console-42');
  assert.equal(unit.focusMarkId, undefined);

  const renamed = editFixtureUnit(imported.rig, unit, { label: 'Edited console label' });
  const show = makeShowFile(renamed, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, imported.stage, imported.interchange);
  const reopened = parseShowFile(JSON.stringify(show));
  const { nodes } = inspectArchive(exportMvr(reopened.rig, reopened.stage, '1', reopened.interchange));
  const focus = list(nodes, 'FocusPoint').find(mark => attr(mark, 'uuid') === foreignMark);
  const fixture = list(nodes, 'Fixture').find(fixture => attr(fixture, 'uuid') === HUNG);
  assert.equal(attr(focus, 'name'), 'Foreign focus');
  assert.notEqual(attr(list(nodes, 'FocusPoint').find(mark => attr(mark, 'name') === 'Audience'), 'uuid'), foreignMark);
  assert.equal(text(focus, 'Matrix'), matrix);
  assert.equal(text(fixture, 'Focus'), foreignMark);
  assert.equal(text(fixture, 'FixtureID'), 'Console-42');
  assert.equal(attr(fixture, 'name'), 'Edited console label');
});

test('pre-flight checks an automated cue that exposes an audience-pointing unit default', () => {
  const rig = reference();
  rig.floorFx = [];
  rig.trussPods[0].fixtures[0].unitOverrides = [{ index: 0, focusMarkId: 'audience' }];
  const showState = { ...INITIAL_SHOW_STATE, movingGroups: undefined, movementMode: 'manual',
    focusMarkId: 'platform:deck', beamIntensity: 1, masterDimmer: 1, blackout: false };
  const findings = cues => evaluatePreflight({ rig, showState, cues }).rows
    .find(row => row.groupId === 'pair').findings;
  const entersAudience = finding => finding.code === 'beam_audience_clearance';
  assert.ok(!findings([]).some(entersAudience));
  assert.ok(findings([{ id: 'sweep', state: { movementMode: 'sweep' } }]).some(entersAudience));
});

test('pre-flight reports partial physical coverage for either unit order', () => {
  const rig = reference();
  const group = rig.trussPods[0].fixtures[0];
  Object.assign(group, { type: 'wash', catalogId: 'etc-colorsource-par',
    dmxMode: '5-Ch (Default)', dmxChannels: 5 });
  for (const index of [0, 1]) {
    group.unitOverrides = [{ index, dmxUniverse: 3, dmxStartChannel: 201 }];
    const report = evaluatePreflight({ rig, showState: INITIAL_SHOW_STATE, cues: [] });
    const rows = report.rows.filter(row => row.groupId === group.id);
    const coverage = rows.find(row => !row.hardBlock).findings.find(finding => finding.code === 'physical_sim_only');
    assert.match(coverage?.message ?? '', /1 of 2 units at U3\.201–205/);
    assert.ok(rows.some(row => row.hardBlock && row.findings.some(finding => finding.code === 'dmx_universe_unsupported')));
  }
});

test('missing target diagnostics survive focus fallback in either direction', () => {
  const rig = reference();
  const group = rig.trussPods[0].fixtures[0];
  const look = { ...INITIAL_SHOW_STATE, movingGroups: undefined, movementMode: 'manual', focusMarkId: 'platform:missing-look' };
  group.unitOverrides = [{ index: 0, focusMarkId: 'platform:deck' }];
  const reach = showState => [...checkRigAimReachability(rig, showState).values()].find(row => row.groupId === group.id);
  assert.match(reach(look)?.reasons.join(' ') ?? '', /missing-look/);

  group.unitOverrides = [{ index: 0, focusMarkId: 'platform:missing-unit' }];
  const withLook = reach({ ...look, focusMarkId: 'platform:deck' });
  assert.equal(withLook?.unreachableCount, 1);
  assert.match(withLook.reasons.join(' '), /missing-unit/);
  const bothMissing = reach(look);
  assert.equal(bothMissing.unreachableCount, 2);
  assert.match(bothMissing.reasons.join(' '), /missing-look.*missing-unit/);
});

test('an asymmetric unit move changes the flown center of gravity and hoist loads', () => {
  const rig = reference();
  const base = evaluateRigLoads(rig).pods[0];
  const [unit] = placeFixtures(rig);
  const pose = localFixturePose(rig, unit, { ...unit.position, yaw: unit.yaw });
  const shiftM = 1.25;
  const edited = editFixtureUnit(rig, unit, { pose: { ...pose, x: pose.x + shiftM } });
  const moved = evaluateRigLoads(edited).pods[0];
  const centerOfGravity = ({ points, totalSuspendedKg }) => points
    .reduce((moment, point) => moment + point.localX * point.hoistLoadKg, 0) / totalSuspendedKg;
  const unitPayload = (base.fixtureWeightKg + base.clampAllowanceKg + base.cableAllowanceKg) / base.fixtureCount;
  assert.equal(moved.totalSuspendedKg, base.totalSuspendedKg);
  assert.ok(moved.points.at(-1).hoistLoadKg > base.points.at(-1).hoistLoadKg);
  within(centerOfGravity(moved) - centerOfGravity(base), shiftM * unitPayload / base.totalSuspendedKg);
});

const identityMatrix = '{1,0,0}{0,1,0}{0,0,1}{0,0,4000}';
const foreignMvr = nodes => importMvr(writeArchive([{ name: 'GeneralSceneDescription.xml', data: utf8.encode(
  `<GeneralSceneDescription verMajor="1" verMinor="6"><Scene><Layers><Layer name="Focused rig">
    <ChildList>${nodes}</ChildList>
  </Layer></Layers></Scene></GeneralSceneDescription>`,
) }]));
const foreignFixture = (uuid, dmx, focus = '') => `<Fixture uuid="${uuid}" name="Beam spot">
  <Matrix>${identityMatrix}</Matrix><GDTFSpec>spot.gdtf</GDTFSpec><GDTFMode>Standard</GDTFMode>
  ${focus ? `<Focus>${focus}</Focus>` : ''}<FixtureID>Fixture-${dmx}</FixtureID>
  <Addresses><Address break="0">${dmx}</Address></Addresses>
</Fixture>`;

test('authored focus retires the foreign fixture reference before clear or deck deletion', () => {
  const imported = foreignMvr(foreignFixture(HUNG, 101, FLOOR) +
    `<FocusPoint uuid="${FLOOR}"><Matrix>${identityMatrix}</Matrix></FocusPoint>`);
  const rig = withPlatforms(imported.rig, reference().platforms);
  const [unit] = placeFixtures(rig);
  const authored = editFixtureUnit(rig, unit, { focusMarkId: 'platform:deck' });
  const from = (config, interchange) => inspectArchive(exportMvr(config, imported.stage, '1', interchange));
  const rigFixture = nodes => list(nodes, 'Fixture').find(fixture => attr(fixture, 'uuid') === HUNG);
  const emitted = from(authored, imported.interchange);
  const authoredMark = list(emitted.nodes, 'FocusPoint').find(mark => attr(mark, 'name') === 'Deck');
  assert.equal(text(rigFixture(emitted.nodes), 'Focus'), attr(authoredMark, 'uuid'));
  const payload = JSON.parse(utf8.decode(emitted.files.get(PAYLOAD_FILE.toLowerCase()).data));
  assert.ok(!JSON.stringify(payload.interchange.mvr.passthrough.objectExtras ?? {}).includes('<Focus>'));

  const cleared = editFixtureUnit(authored, placeFixtures(authored)[0], { focusMarkId: undefined });
  const retired = retireSupersededFixtureFocus(imported.interchange, rig, authored);
  const clearedAfterReopen = retireSupersededFixtureFocus(imported.interchange, authored, cleared);
  for (const [config, interchange] of [
    [cleared, retired], [cleared, clearedAfterReopen], [withPlatforms(authored, []), imported.interchange],
  ]) {
    const { nodes } = from(config, interchange);
    assert.equal(text(rigFixture(nodes), 'Focus'), undefined);
    assert.ok(list(nodes, 'FocusPoint').some(mark => attr(mark, 'uuid') === FLOOR));
  }
});

test('a foreign scene object reserves its UUID before a colliding fixture claims it', () => {
  for (const kind of ['FocusPoint', 'VideoScreen', 'SceneObject', 'Support', 'Projector']) {
    const imported = foreignMvr(foreignFixture(HUNG, 101, FLOOR) + foreignFixture(FLOOR, 201) +
      `<${kind} uuid="${FLOOR}" name="Original node"><Matrix>${identityMatrix}</Matrix></${kind}>`);
    const units = placeFixtures(imported.rig);
    assert.equal(units.length, 2);
    assert.equal(units[0].unitId, HUNG);
    assert.notEqual(units[1].unitId, FLOOR, kind);
    assert.ok(imported.report.findings.some(finding => finding.code === 'uuid-changed'));
    if (kind === 'FocusPoint') {
      const { nodes } = inspectArchive(exportMvr(imported.rig, imported.stage, '1', imported.interchange));
      assert.equal(text(list(nodes, 'Fixture').find(fixture => attr(fixture, 'uuid') === HUNG), 'Focus'), FLOOR);
      assert.ok(list(nodes, 'FocusPoint').some(mark => attr(mark, 'uuid') === FLOOR));
    }
  }
});

test('retained focus diagnostics count only XML saved under the passthrough caps', () => {
  const oversized = 'x'.repeat(262_144);
  for (const focusXml of [
    `<GroupObject><Matrix>${identityMatrix}</Matrix><ChildList>
      <FocusPoint uuid="${FLOOR}"><Matrix>${identityMatrix}</Matrix><Extension>${oversized}</Extension></FocusPoint>
    </ChildList></GroupObject>`,
    `<FocusPoint uuid="${FLOOR}"><Matrix>invalid</Matrix><Extension>${oversized}</Extension></FocusPoint>`,
  ]) {
    const imported = foreignMvr(foreignFixture(HUNG, 101) + focusXml);
    assert.ok(imported.report.findings.some(finding => finding.code === 'passthrough-truncated'));
    assert.ok(!imported.report.findings.some(finding => /focus point.*retained/.test(finding.message)));
    assert.ok(!imported.interchange.mvr.passthrough?.sceneNodes?.length);
  }
});

test('legacy unsupported unit focus stays readable and can be removed without emitting authored MVR Focus', () => {
  const rig = reference();
  const group = rig.trussPods[0].fixtures[0];
  group.type = 'blinder';
  group.unitOverrides = [{ index: 0, focusMarkId: 'audience' }];
  const reopened = parseShowFile(JSON.stringify(save(rig))).rig;
  const [unit] = placeFixtures(reopened);
  assert.equal(unit.focusMarkId, 'audience');
  assert.equal(text(list(inspectArchive(exportMvr(reopened)).nodes, 'Fixture')[0], 'Focus'), undefined);
  assert.throws(() => editFixtureUnit(reopened, unit, { focusMarkId: 'platform:deck' }), /does not support/);
  const cleared = editFixtureUnit(reopened, unit, { focusMarkId: undefined });
  assert.equal(placeFixtures(cleared)[0].focusMarkId, undefined);
});
