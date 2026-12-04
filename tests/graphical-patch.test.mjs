import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const { buildDmxPatch, fixtureInterchangeKey } = await compiler.ssrLoadModule('/src/data/dmxPatch.ts');
const { commitPatchDraft, firstFitPatch, patchDraftIssues, patchUnitKey, proposePatchAddress, validatePatchDraft } =
  await compiler.ssrLoadModule('/src/data/graphicalPatch.ts');

const group = (id, dmxUniverse, dmxStartChannel, dmxChannels, count = 1) => ({
  id, modelName: id, type: 'wash', count, dmxUniverse, dmxStartChannel, dmxChannels,
});
const rigWith = (fixtures, floorFx = []) => ({ trussPods: [{ id: 'floor', name: 'Truss', fixtures }], floorFx });
const ids = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000003'];
const read = patch => patch.units.map(({ universe, start, unitId }) => [universe, start, unitId]);

test('only the addressed unit gains an independent patch, preserving authored and legacy identities', () => {
  const hung = { ...group('same', 1, 17, 3, 3), unitOverrides: [
    { index: 0, unitId: ids[0] }, { index: 2, unitId: ids[2] },
  ] };
  const floor = { ...group('same', 2, 512, 1), type: 'hazer' };
  const rig = rigWith([hung], [floor]);
  const patch = buildDmxPatch(rig);
  const middle = patch.units[1];
  const legacy = { [fixtureInterchangeKey(middle.scope, middle.groupId, middle.ordinal)]: ids[1] };
  const before = structuredClone(rig);
  const { draft: proposal } = proposePatchAddress(patch, new Map(), middle, { universe: 16, start: 510 });
  const after = buildDmxPatch(commitPatchDraft(patch, proposal, legacy));
  assert.deepEqual(read(after), [
    [1, 17, ids[0]], [16, 510, ids[1]], [1, 23, ids[2]], [2, 512, patch.units[3].unitId],
  ]);
  assert.strictEqual(after.rig.floorFx[0], floor);
  assert.deepEqual(rig, before);
  assert.equal(after.units[1].end, 512);
  const { draft: floorMove } = proposePatchAddress(after, new Map(), after.units[3], { universe: 2, start: 511 });
  assert.strictEqual(commitPatchDraft(after, floorMove).trussPods[0], after.rig.trussPods[0]);
});

test('a failed multi-unit proposal leaves every address intact and imported issues can be repaired in stages', () => {
  const rig = rigWith([group('import-a', 1, 15, 3), group('import-b', 1, 16, 3), group('overflow', 1, 511, 3)]);
  const patch = buildDmxPatch(rig);
  const [a, b, overflow] = patch.units;
  const { draft: repair } = proposePatchAddress(patch, new Map(), a, { universe: 1, start: 1 });
  const address = { universe: 1, start: 3 };
  assert.match(proposePatchAddress(patch, repair, b, address).reason, /U1\.003 is occupied/);
  assert.throws(() => commitPatchDraft(patch, new Map([...repair, [patchUnitKey(b), address]])), /occupied/);
  assert.match(proposePatchAddress(patch, repair, b, { universe: 1, start: 511 }).reason, /within 001–512/);
  assert.deepEqual(patch.units.map(unit => unit.effectiveStart), [0, 0, 0]);
  const issues = patchDraftIssues(patch, repair);
  assert.equal(issues.get(patchUnitKey(b)).conflict, false);
  assert.equal(issues.get(patchUnitKey(overflow)).overflow, true);
  const partial = buildDmxPatch(commitPatchDraft(patch, repair));
  assert.deepEqual(partial.units.map(unit => unit.effectiveStart), [1, 16, 0]);
  const { draft: fixed } = proposePatchAddress(partial, new Map(), partial.units[2], { universe: 2, start: 510 });
  assert.deepEqual(buildDmxPatch(commitPatchDraft(partial, fixed)).units.map(unit => unit.effectiveStart), [1, 16, 510]);
});

test('returning to an original address validates it against the staged layout before removing the move', () => {
  const patch = buildDmxPatch(rigWith([
    group('overlap-a', 1, 15, 3), group('overlap-b', 1, 16, 3), group('overflow', 1, 511, 3),
  ]));
  const [a, b, overflow] = patch.units;
  const { draft: repair } = proposePatchAddress(patch, new Map(), a, { universe: 2, start: 1 });
  const { draft: repairs } = proposePatchAddress(patch, repair, overflow, { universe: 2, start: 4 });
  assert.match(proposePatchAddress(patch, repairs, a, a).reason, /U1\.016 is occupied/);
  assert.match(proposePatchAddress(patch, repairs, overflow, overflow).reason, /within 001–512/);
  assert.equal(repairs.size, 2);
  const { draft: clearOverlap } = proposePatchAddress(patch, repairs, b, { universe: 2, start: 7 });
  const { draft: restored } = proposePatchAddress(patch, clearOverlap, a, a);
  assert.equal(restored.has(patchUnitKey(a)), false);
  assert.equal(validatePatchDraft(patch, restored), undefined);
});

test('first-fit uses rig order, lowest selected universe, and contiguous mixed footprints atomically', () => {
  const patch = buildDmxPatch(rigWith([
    group('full', 1, 1, 512), group('occupied', 2, 2, 509),
    group('wide', 4, 100, 2), group('narrow', 4, 102, 1), group('another-wide', 4, 200, 2),
  ]));
  const [wide, narrow, another] = patch.units.slice(2).map(patchUnitKey);
  const empty = new Map();
  assert.match(firstFitPatch(patch, empty, new Set([another, wide, narrow]), [1, 2]).reason, /No 2 consecutive free slots/);
  assert.equal(empty.size, 0);
  const result = firstFitPatch(patch, empty, new Set([another, narrow, wide]), [3, 2, 1]);
  assert.deepEqual([...result.draft], [
    [wide, { universe: 2, start: 511 }], [narrow, { universe: 2, start: 1 }], [another, { universe: 3, start: 1 }],
  ]);
  assert.equal(validatePatchDraft(patch, result.draft), undefined);
  const retained = firstFitPatch(patch, result.draft, new Set([another]), [2]);
  assert.match(retained.reason, /No 2 consecutive free slots/);
  assert.equal(result.draft.size, 3);
});

test('D3 writes existing show versions and pre-flight follows the restored physical patch', async () => {
  const { p2Rehearsal } = await import('./support/p2-rehearsal.mjs');
  const { makeShowFile, parseShowFile } = await compiler.ssrLoadModule('/src/data/showFile.ts');
  const { evaluatePreflight, EMPTY_PREFLIGHT_ACKS } = await compiler.ssrLoadModule('/src/data/preflight.ts');
  const show = p2Rehearsal();
  show.rig.floorFx = [];
  const pod = show.rig.trussPods[0];
  pod.fixtures = [{ ...pod.fixtures[0], count: 3 }];
  const save = rig => makeShowFile(rig, show.cues, show.look, show.activeCueId);
  const read = rig => parseShowFile(JSON.stringify(save(rig)));
  const check = rig => {
    const input = { rig, cues: show.cues, showState: show.look, dmxSettings: { mode: 'serial' } };
    const report = evaluatePreflight(input);
    const acknowledgedRows = Object.fromEntries(report.rows.map(row => [row.id, row.rowFingerprint]));
    return evaluatePreflight({
      ...input, acks: { ...EMPTY_PREFLIGHT_ACKS, checked: true, checkedRevision: report.configRevision, acknowledgedRows },
    });
  };
  const before = read(show.rig);
  assert.ok(before.version < 18);
  assert.equal(check(before.rig).canArm, true);
  const patch = buildDmxPatch(before.rig);
  const { draft: proposal } = proposePatchAddress(patch, new Map(), patch.units[1], { universe: 3, start: 76 });
  const after = read(commitPatchDraft(patch, proposal));
  assert.equal(after.version, 18);
  assert.deepEqual(buildDmxPatch(after.rig).units.map(({ universe, start }) => [universe, start]), [[1, 1], [3, 76], [1, 7]]);
  const blocked = check(after.rig);
  assert.equal(blocked.canArm, false);
  assert.ok(blocked.rows.some(row => row.hardBlock && row.findings.some(finding => finding.code === 'dmx_universe_unsupported')));
  assert.equal(check(before.rig).canArm, true);
});
