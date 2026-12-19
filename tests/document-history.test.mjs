import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
after(() => server.close());
const { DocumentHistory, documentHistoryShortcut, HistoryAssets } = await server.ssrLoadModule('/src/data/documentHistory.ts');

test('one edit applies wall cues, durable references and dependent take data together', () => {
  const before = {
    stage: { walls: [{ id: 'side-led' }], screenEvents: [{ target: 'side-led', atMs: 500 }] },
    references: { layout: 'layout-id' },
    timeline: { durationMs: 500 },
  };
  const after = { stage: { walls: [], screenEvents: [] }, references: undefined, timeline: undefined };
  const history = new DocumentHistory();
  history.record(before, after);
  const apply = state => Object.assign(desk, state);
  const desk = { ...after, camera: 'overhead', armed: false };
  assert.equal(history.undoCount, 1);
  assert.equal(history.step('undo', apply), true);
  assert.deepEqual(desk, { ...before, camera: 'overhead', armed: false });
  assert.equal(history.step('redo', apply), true);
  assert.deepEqual(desk, { ...after, camera: 'overhead', armed: false });
});

test('empty edits preserve redo; a new edit after undo drops redo; a show switch clears both directions', () => {
  const history = new DocumentHistory();
  const state = (cue) => ({ cue });
  history.record(state('a'), state('b'));
  history.record(state('b'), state('c'));
  history.step('undo', () => {});
  history.record(state('b'), state('b'));
  assert.equal(history.redoCount, 1);
  history.record(state('b'), state('d'));
  assert.equal(history.undoCount, 2);
  assert.equal(history.step('redo', assert.fail), false);
  history.step('undo', () => {});
  history.clear();
  assert.equal(history.step('undo', assert.fail), false);
  assert.equal(history.step('redo', assert.fail), false);
});

test('entry count, metadata bytes and externally owned asset bytes are bounded', () => {
  const limits = { entries: 2, bytes: 16, assetBytes: 100 };
  const history = new DocumentHistory(limits);
  const state = (layout, asset) => ({ layout, asset });
  history.record(state('a'), state('b'));
  history.record(state('b'), state('c'));
  history.record(state('c'), state('d'));
  assert.equal(history.undoCount, 2);
  history.record(state('d'), state('😀😀'));
  assert.equal(history.undoCount, 1);
  history.record(state('😀😀'), state('😀😀😀😀'));
  assert.equal(history.undoCount, 0);
  const assetBytes = ({ asset }) => new Map(asset ? [[String(asset), 60]] : []);
  history.record(state('a'), state('a', 1), assetBytes);
  assert.equal(history.undoCount, 1);
  history.record(state('a', 1), state('a'), assetBytes);
  assert.equal(history.undoCount, 2);
  const ids = [];
  history.forEachState(({ asset }) => ids.push(asset));
  assert.deepEqual(ids, [undefined, 1, 1, undefined]);
});

test('a failed restore keeps the cursor and history copies independent of live edits', () => {
  const history = new DocumentHistory();
  const old = { cue: { name: 'First' } };
  history.record(old, { cue: { name: 'Second' } });
  old.cue.name = 'Changed outside history';
  assert.throws(() => history.step('undo', () => { throw Error('cannot apply'); }), /cannot apply/);
  assert.equal(history.undoCount, 1);
  history.step('undo', state => { assert.equal(state.cue.name, 'First'); state.cue.name = 'Edited'; });
  history.step('redo', state => assert.equal(state.cue.name, 'Second'));
  history.step('undo', state => assert.equal(state.cue.name, 'First'));
});

test('history shortcuts respect native text undo, modifiers and handled events', () => {
  const previous = globalThis.HTMLElement;
  class Element {
    isContentEditable = false;
    closest() { return null; }
  }
  globalThis.HTMLElement = Element;
  try {
    const event = { key: 'z', ctrlKey: true, target: new Element() };
    assert.equal(documentHistoryShortcut(event), 'undo');
    assert.equal(documentHistoryShortcut({ ...event, metaKey: true, ctrlKey: false, shiftKey: true }), 'redo');
    assert.equal(documentHistoryShortcut({ ...event, key: 'y' }), 'redo');
    assert.equal(documentHistoryShortcut({ ...event, defaultPrevented: true }), undefined);
    assert.equal(documentHistoryShortcut({ ...event, isComposing: true }), undefined);
    event.target.closest = () => event.target;
    assert.equal(documentHistoryShortcut(event), undefined);
  } finally {
    if (previous) globalThis.HTMLElement = previous;
    else delete globalThis.HTMLElement;
  }
});

test('asset bindings retain the original bytes across history and release evicted files', () => {
  const assets = new HistoryAssets(file => file.byteLength);
  const before = Uint8Array.of(1, 2);
  const after = Uint8Array.of(3, 4, 5);
  const oldId = assets.track(before);
  const newId = assets.track(after);
  const history = new DocumentHistory();
  history.record({ mediaId: oldId }, { mediaId: newId }, ({ mediaId }) => new Map([[String(mediaId), assets.bytes(mediaId)]]));
  assert.equal(assets.track(before), oldId);
  history.step('undo', ({ mediaId }) => assert.equal(assets.get(mediaId), before));
  history.step('redo', ({ mediaId }) => assert.equal(assets.get(mediaId), after));
  history.clear();
  assets.retain(new Set([newId]));
  assert.equal(assets.get(oldId), undefined);
  assert.equal(assets.get(newId), after);
});

test('an optional field can be introduced and removed even when absent from one input', () => {
  const history = new DocumentHistory();
  history.record({ rig: 'rig' }, { rig: 'rig', stage: { walls: [] } });
  assert.equal(history.undoCount, 1);
  history.step('undo', state => assert.deepEqual(state, { stage: undefined }));
  history.step('redo', state => assert.deepEqual(state, { stage: { walls: [] } }));
});

test('successive imports retain both edits when their unique bytes fit the budget', () => {
  const history = new DocumentHistory({ entries: 50, bytes: 1000, assetBytes: 256 });
  const assets = ({ mvr }) => new Map(mvr ? [[mvr, 100]] : []);
  history.record({}, { mvr: 'first' }, assets);
  history.record({ mvr: 'first' }, { mvr: 'second' }, assets);
  history.record({ mvr: 'second', cues: 1 }, { mvr: 'second', cues: 2 }, assets);
  assert.equal(history.undoCount, 3);
  history.step('undo', state => assert.deepEqual(state, { cues: 1 }));
  history.step('undo', state => assert.deepEqual(state, { mvr: 'first' }));
  history.step('undo', state => assert.deepEqual(state, { mvr: undefined }));

  const oversized = ({ mvr }) => new Map(mvr ? [[mvr, 140]] : []);
  history.record({}, { mvr: 'first' }, oversized);
  history.record({ mvr: 'first' }, { mvr: 'second' }, oversized);
  assert.equal(history.undoCount, 0);
});

test('one gesture keeps its initial values across more ticks than the entry cap', () => {
  const history = new DocumentHistory();
  const gesture = Symbol();
  history.record({ width: 1, color: 'white' }, { width: 1, color: 'blue' });
  for (let width = 1; width <= 60; width++) {
    history.record({ width, color: 'blue' }, { width: width + 1, color: 'blue' }, undefined, gesture);
  }
  assert.equal(history.undoCount, 2);
  history.step('undo', state => assert.deepEqual(state, { width: 1 }));
  history.step('redo', state => assert.deepEqual(state, { width: 61 }));
  history.step('undo', () => {});
  history.step('undo', state => assert.deepEqual(state, { color: 'white' }));
});

test('rig history restores retired mappings and keeps later changes to surviving mappings', async () => {
  const { remapLaserReferences, restoreLaserReferences } = await server.ssrLoadModule('/src/data/laserProjectors.ts');
  const mapping = (id, projectorKey, amount) => ({ id, target: { projectorKey }, amount });
  const before = { audioMap: { mappings: [
    mapping('survivor', 'old-survivor', 0.4), mapping('removed', 'removed-unit', 0.3),
  ] } };
  const after = remapLaserReferences(before, new Map([['old-survivor', 'durable-survivor']]));
  const live = { audioMap: { mappings: [
    mapping('survivor', 'durable-survivor', 0.8), mapping('added', undefined, 1),
  ] } };
  const undone = restoreLaserReferences(live, after, before);
  assert.deepEqual(new Map(undone.audioMap.mappings.map(item => [item.id, item])), new Map([
    ['survivor', mapping('survivor', 'old-survivor', 0.8)],
    ['added', mapping('added', undefined, 1)],
    ['removed', mapping('removed', 'removed-unit', 0.3)],
  ]));
  assert.deepEqual(restoreLaserReferences(undone, before, after), live);
});

test('QA S2: the saved camera-shot key follows the active rig so history restores the matching list', async () => {
  const { saveSavedShots, loadSavedShots, migrateSavedShotsDocumentKey } = await server.ssrLoadModule('/src/data/savedShots.ts');
  const { deriveShowShotDocumentId } = await server.ssrLoadModule('/src/data/shotDocumentId.ts');
  const { RIG_TEMPLATES } = await server.ssrLoadModule('/src/data/presets.ts');
  const club = { ...RIG_TEMPLATES.arena_mainstage, name: 'Venue A' };
  const festival = { ...club, venue: 'club' };
  const clubKey = deriveShowShotDocumentId(club);
  const festivalKey = deriveShowShotDocumentId(festival);
  assert.notEqual(clubKey, festivalKey);
  // Undo restores the same rig value, so the same key is derived without any stored state to restore.
  assert.equal(deriveShowShotDocumentId({ ...club }), clubKey);
  const memory = new Map();
  const storage = { getItem: key => memory.get(key) ?? null, setItem: (key, value) => { memory.set(key, value); } };
  const shot = name => ({ id: name, name, position: [1, 2, 3], target: [0, 0, 0], fov: 50, zoom: 1, projection: 'perspective', createdAt: 1 });
  saveSavedShots(clubKey, [shot('club-a')], storage);
  saveSavedShots(festivalKey, [shot('fest-a')], storage);
  // A deliberate edit never overwrites a populated target list, and leaves the source list in place.
  assert.equal(migrateSavedShotsDocumentKey(clubKey, festivalKey, storage), false);
  saveSavedShots(clubKey, [...loadSavedShots(clubKey, storage), shot('club-b')], storage);
  assert.deepEqual(loadSavedShots(clubKey, storage).map(s => s.name), ['club-a', 'club-b']);
  assert.deepEqual(loadSavedShots(festivalKey, storage).map(s => s.name), ['fest-a']);
});
