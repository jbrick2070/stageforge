import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const { createExportStreamManager } = require('../desktop/export-stream.cjs');
const fsp = require('node:fs/promises');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const tick = () => new Promise((r) => setImmediate(r));
let dir;
let restoreOpen = null;
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-export-stream-')); });
afterEach(async () => {
  if (restoreOpen) { restoreOpen(); restoreOpen = null; }
  await fs.rm(dir, { recursive: true, force: true });
});

const leftovers = async () => (await fs.readdir(dir)).filter((n) => n.includes('.sfpart-'));

function makeManager(showSaveDialog) {
  return createExportStreamManager({ showSaveDialog, getWindowForWebContents: () => undefined });
}

/** Defer fsp.open; `release()` completes it with the real handle. */
function deferOpen() {
  const real = fsp.open;
  const gate = deferred();
  const opened = deferred();
  fsp.open = async (...args) => {
    opened.resolve();
    await gate.promise;
    return real.apply(fsp, args);
  };
  restoreOpen = () => { fsp.open = real; };
  return { release: () => gate.resolve(), opened: opened.promise };
}

describe('export stream window generations (R3)', () => {
  it('a save dialog resolving after abortWindow leaves no stream and no temp file', async () => {
    const dialogGate = deferred();
    const mgr = makeManager(() => dialogGate.promise);
    const open = mgr.handleCommand(1, { type: 'open', extension: 'mp4' });
    await tick();
    assert.equal(mgr.activeCount(), 1, 'pending open is counted');
    await mgr.abortWindow(1);
    dialogGate.resolve({ canceled: false, filePath: path.join(dir, 'late.mp4') });
    assert.deepEqual(await open, { canceled: true });
    assert.equal(mgr.activeCount(), 0);
    assert.deepEqual(await fs.readdir(dir), []);
  });

  it('a file open completing after abortWindow closes and unlinks the new temp file', async () => {
    const mgr = makeManager(async () => ({ canceled: false, filePath: path.join(dir, 'late.webm') }));
    const gate = deferOpen();
    const open = mgr.handleCommand(2, { type: 'open', extension: 'webm' });
    await gate.opened;
    await mgr.abortWindow(2);
    gate.release();
    assert.deepEqual(await open, { canceled: true });
    assert.equal(mgr.activeCount(), 0);
    assert.deepEqual(await leftovers(), []);
    assert.deepEqual(await fs.readdir(dir), []);
  });

  it('abortWindow prunes the generation entry once nothing is in flight, but keeps it for a pending open', async () => {
    const dialogGate = deferred();
    const mgr = makeManager(() => dialogGate.promise);
    const open = mgr.handleCommand(5, { type: 'open', extension: 'mp4' });
    await tick();
    await mgr.abortWindow(5);
    assert.equal(mgr.trackedGenerationCount(), 1, 'kept while the open is still in flight');
    dialogGate.resolve({ canceled: false, filePath: path.join(dir, 'late.mp4') });
    assert.deepEqual(await open, { canceled: true }, 'late open still cancelled');
    assert.equal(mgr.trackedGenerationCount(), 0, 'pruned after the open settles');
    for (let id = 100; id < 120; id++) await mgr.abortWindow(id);
    assert.equal(mgr.trackedGenerationCount(), 0);
  });

  it('abortWindow does not disturb other windows and a later open on the same window works', async () => {
    const mgr = makeManager(async (_w, opts) => ({ canceled: false, filePath: path.join(dir, opts.defaultPath) }));
    const other = await mgr.handleCommand(9, { type: 'open', extension: 'mp4', suggestedName: 'other' });
    await mgr.abortWindow(1);
    const next = await mgr.handleCommand(1, { type: 'open', extension: 'mp4', suggestedName: 'next' });
    assert.equal(next.canceled, false);
    await mgr.handleCommand(9, { type: 'writeAt', handleId: other.handleId, offset: 0, chunk: new Uint8Array([1, 2, 3]) });
    assert.equal((await mgr.handleCommand(9, { type: 'finalize', handleId: other.handleId })).ok, true);
    await mgr.abortAll();
    assert.deepEqual(await leftovers(), []);
  });

  it('a commit already in progress is awaited by quit, not unlinked', async () => {
    const mgr = makeManager(async (_w, opts) => ({ canceled: false, filePath: path.join(dir, opts.defaultPath) }));
    const real = fsp.open;
    const syncGate = deferred();
    const syncStarted = deferred();
    fsp.open = async (...args) => {
      const handle = await real.apply(fsp, args);
      const realSync = handle.sync.bind(handle);
      handle.sync = async () => { syncStarted.resolve(); await syncGate.promise; return realSync(); };
      return handle;
    };
    restoreOpen = () => { fsp.open = real; };
    const opened = await mgr.handleCommand(3, { type: 'open', extension: 'mp4', suggestedName: 'final' });
    await mgr.handleCommand(3, { type: 'writeAt', handleId: opened.handleId, offset: 0, chunk: new Uint8Array([7, 8, 9]) });
    const finalize = mgr.handleCommand(3, { type: 'finalize', handleId: opened.handleId });
    await syncStarted.promise;
    assert.equal(mgr.activeCount(), 1, 'commit in progress counts as active work');
    let drained = false;
    const drain = mgr.abortAll().then(() => { drained = true; });
    await tick();
    assert.equal(drained, false, 'quit waits for the commit');
    syncGate.resolve();
    assert.equal((await finalize).ok, true);
    await drain;
    assert.deepEqual([...(await fs.readFile(path.join(dir, 'final.mp4')))], [7, 8, 9]);
    assert.equal(mgr.activeCount(), 0);
    assert.deepEqual(await leftovers(), []);
  });
});

describe('export stream bounded slices for recordings', () => {
  it('writes webm slices in order, finalizes atomically, and abort removes the partial', async () => {
    const mgr = makeManager(async (_w, opts) => ({ canceled: false, filePath: path.join(dir, opts.defaultPath) }));
    const a = await mgr.handleCommand(4, { type: 'open', extension: 'webm', suggestedName: 'rec' });
    await mgr.handleCommand(4, { type: 'writeAt', handleId: a.handleId, offset: 0, chunk: new Uint8Array([1, 2]) });
    await mgr.handleCommand(4, { type: 'writeAt', handleId: a.handleId, offset: 2, chunk: new Uint8Array([3, 4]) });
    const done = await mgr.handleCommand(4, { type: 'finalize', handleId: a.handleId });
    assert.equal(done.totalBytes, 4);
    assert.deepEqual([...(await fs.readFile(path.join(dir, 'rec.webm')))], [1, 2, 3, 4]);

    const b = await mgr.handleCommand(4, { type: 'open', extension: 'mp4', suggestedName: 'gone' });
    await mgr.handleCommand(4, { type: 'writeAt', handleId: b.handleId, offset: 0, chunk: new Uint8Array([9]) });
    await mgr.handleCommand(4, { type: 'abort', handleId: b.handleId });
    assert.deepEqual((await fs.readdir(dir)).sort(), ['rec.webm']);
  });
});

describe('saveEditorFile', () => {
  const dialogTo = (name) => async () => ({ canceled: false, filePath: path.join(dir, name) });
  it('writes a png and a controller preset atomically with the enforced suffix', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const a = await makeManager(dialogTo('shot')).saveEditorFile(1, { kind: 'png', suggestedName: 'a/b:c.png', bytes: png });
    assert.deepEqual({ ...a }, { canceled: false, displayName: 'shot.png', totalBytes: 4 });
    const json = new TextEncoder().encode('{"x":1}');
    const b = await makeManager(dialogTo('p.stageforge-controller.json')).saveEditorFile(1, { kind: 'controller-preset', suggestedName: 'p.stageforge-controller.json', bytes: json });
    assert.equal(b.displayName, 'p.stageforge-controller.json');
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'p.stageforge-controller.json'), 'utf8')), { x: 1 });
    assert.deepEqual(await leftovers(), []);
  });
  it('sanitizes the suggested name and reports cancel, bad kinds, empty and oversize bytes', async () => {
    let seen;
    const mgr = makeManager(async (_w, o) => { seen = o; return { canceled: true }; });
    assert.deepEqual(await mgr.saveEditorFile(1, { kind: 'png', suggestedName: '../x:y?.png', bytes: new Uint8Array(1) }), { canceled: true });
    assert.equal(seen.defaultPath, '..-x-y-.png');
    assert.equal(seen.filters[0].extensions[0], 'png');
    for (const bad of [
      { kind: 'exe', suggestedName: 'a.exe', bytes: new Uint8Array(1) },
      { kind: 'png', suggestedName: 'a.png', bytes: new Uint8Array(0) },
      { kind: 'controller-preset', suggestedName: 'a.json', bytes: new Uint8Array(5 * 1024 * 1024) },
      null,
    ]) await assert.rejects(() => mgr.saveEditorFile(1, bad));
  });
  it('a dialog resolving after the window was invalidated writes nothing', async () => {
    const gate = deferred();
    const mgr = makeManager(() => gate.promise);
    const p = mgr.saveEditorFile(5, { kind: 'png', suggestedName: 'a.png', bytes: new Uint8Array(2) });
    await tick();
    await mgr.abortWindow(5);
    gate.resolve({ canceled: false, filePath: path.join(dir, 'late.png') });
    assert.deepEqual(await p, { canceled: true });
    assert.deepEqual(await fs.readdir(dir), []);
  });
});
