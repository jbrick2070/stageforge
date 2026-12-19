import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());

const { parseNumericDraft, resolveNumericCommit, numericInputStep, numericInputStepAttr, stepNumericDraft, formatNumericDraft } =
  await vite.ssrLoadModule('/src/components/numericDraft.ts');
const { collectStageIds, ID_NAMESPACES } = await vite.ssrLoadModule('/src/data/collectIds.ts');
const { RIG_TEMPLATES } = await vite.ssrLoadModule('/src/data/presets.ts');

const spec = { min: 0.5, max: 40 };

test('QA U2: blank, minus and incomplete drafts restore the previous value instead of committing', () => {
  for (const raw of ['', '   ', '-', '+', '.', '-.', '1e', 'abc']) {
    assert.deepEqual(parseNumericDraft(raw, spec), { ok: false }, JSON.stringify(raw));
    assert.deepEqual(resolveNumericCommit(raw, 3.5, spec), { text: '3.5' }, JSON.stringify(raw));
  }
});

test('QA U2: explicit zero is a real value and clamps to the minimum only when out of range', () => {
  assert.deepEqual(parseNumericDraft('0', { min: 0, max: 10 }), { ok: true, value: 0 });
  assert.deepEqual(resolveNumericCommit('0', 4, { min: 0, max: 10 }), { text: '0', commit: 0 });
  assert.deepEqual(parseNumericDraft('0', spec), { ok: true, value: 0.5 });
  assert.deepEqual(parseNumericDraft('999', spec), { ok: true, value: 40 });
});

test('QA U2: integer fields round and step by 1; decimal fields honour the configured step', () => {
  assert.deepEqual(parseNumericDraft('3.6', { min: 1, max: 80, integer: true }), { ok: true, value: 4 });
  assert.equal(numericInputStep(0.25, true, 0.05), 1);
  assert.equal(numericInputStep(0.25, false, 0.05), 0.25);
  assert.equal(numericInputStep(undefined, false, 0.05), 0.05);
  assert.equal(formatNumericDraft(2.0004, false), '2');
  assert.equal(formatNumericDraft(2.6, true), '3');
});

test('QA U2: a committed value is reported once (Enter then blur does not add a second history entry)', () => {
  const first = resolveNumericCommit('12.5', 10, spec);
  assert.equal(first.commit, 12.5);
  // After the parent re-renders with the new value, the blur commit sees no change.
  assert.equal(resolveNumericCommit('12.5', 12.5, spec).commit, undefined);
});

test('QA Q3: the shared id collector covers every namespace for mixed layouts and honours explicit namespaces', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const stage = {
    venue: {
      shell: { walls: [{ id: 'aaaa0001', openings: [{ id: 'aaaa0002' }] }] },
      seating: { blocks: [{ id: 'bbbb0001', aisles: [{ id: 'bbbb0002' }], wheelchairSpots: [{ id: 'bbbb0003' }] }] },
      sightlines: { targets: [{ id: 'cccc0001' }], viewpoints: [{ id: 'cccc0002' }] },
      stairs: [{ id: 'dddd0001' }],
      ramps: [{ id: 'dddd0002' }],
      drapes: [{ id: 'eeee0001' }],
    },
    organization: { layers: [{ id: 'ffff0001' }], classes: [{ id: 'ffff0002' }] },
    av: {
      projectors: [{ id: 'abab0001' }],
      videoMappings: [{ id: 'abab0002', receivers: [{ id: 'abab0003' }] }],
      pixelMaps: [{ id: 'abab0004' }],
    },
  };
  const all = collectStageIds(rig, stage, ID_NAMESPACES);
  for (const id of ['AAAA0001', 'AAAA0002', 'BBBB0001', 'BBBB0002', 'BBBB0003', 'CCCC0001', 'CCCC0002', 'DDDD0001',
    'DDDD0002', 'EEEE0001', 'FFFF0001', 'FFFF0002', 'ABAB0001', 'ABAB0002', 'ABAB0003', 'ABAB0004']) {
    assert.ok(all.has(id), id);
  }
  const shellOnly = collectStageIds(rig, stage, ['shell']);
  assert.deepEqual([...shellOnly].sort(), ['AAAA0001', 'AAAA0002']);
  assert.equal(collectStageIds(rig, undefined, ID_NAMESPACES).size >= 0, true);
});

test('QA U2: blurring an untouched box does not commit its rounded display value', () => {
  assert.deepEqual(resolveNumericCommit('1.235', 1.23456, spec), { text: '1.235' });
  assert.deepEqual(resolveNumericCommit(' 1.235 ', 1.23456, spec), { text: '1.235' });
  assert.deepEqual(resolveNumericCommit('4', 3.6, { min: 1, max: 80, integer: true }), { text: '4' });
  // A real edit that lands on the displayed text of a different stored value still commits.
  assert.deepEqual(resolveNumericCommit('1.236', 1.23456, spec), { text: '1.236', commit: 1.236 });
});

test('regression: decimal draft inputs use step "any" so off-grid stored values are never natively :invalid (blocked Apply design)', () => {
  // Stair max riser: default 0.18 with min 0.1 is off the 0.05 grid anchored at min.
  assert.equal(numericInputStepAttr(false), 'any');
  assert.equal(numericInputStepAttr(true), 1);
});

test('regression: arrow keys step by the nominal step, clamped, and ignore unparseable drafts', () => {
  const s = { min: 0.1, max: 0.24 };
  assert.equal(stepNumericDraft('0.18', 1, 0.05, s), '0.23');
  assert.equal(stepNumericDraft('0.23', 1, 0.05, s), '0.24');
  assert.equal(stepNumericDraft('0.12', -1, 0.05, s), '0.1');
  assert.equal(stepNumericDraft('', 1, 0.05, s), undefined);
  assert.equal(stepNumericDraft('3.4', 1, 0.25, { min: 1, max: 9, integer: true }), '4');
});
