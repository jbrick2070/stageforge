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

const { createFileCommitQueue } = await vite.ssrLoadModule('/src/data/fileCommitQueue.ts');
const { createSessionRecoveryStore, createMemorySessionBackend, acquireRecoveryTabLease } =
  await vite.ssrLoadModule('/src/data/sessionRecovery.ts');

function gate() {
  let release;
  const promise = new Promise(done => { release = done; });
  return { promise, release };
}

/** Memory-backed handle whose open/write/close can each be delayed; disk only changes on close. */
function makeHandle(delays = {}) {
  const log = { disk: null, commits: [], aborts: 0, opens: 0 };
  const handle = {
    name: 'same.show.json',
    log,
    async isSameEntry(other) { return other.entryId === handle.entryId; },
    entryId: 'entry-1',
    async createWritable() {
      const seq = ++log.opens;
      await delays.open?.(seq);
      let body;
      return {
        async write(data) { await delays.write?.(seq); body = data; },
        async close() { await delays.close?.(seq); log.disk = body; log.commits.push({ seq, body }); },
        async abort() { log.aborts += 1; },
      };
    },
  };
  return handle;
}

for (const phase of ['open', 'write', 'close']) {
  test(`D1 queue: an older save delayed at ${phase} cannot overwrite the newer save`, async () => {
    const hold = gate();
    const handle = makeHandle({ [phase]: seq => (seq === 1 ? hold.promise : undefined) });
    const queue = createFileCommitQueue();
    let current = 1;
    const older = queue.commit(handle, 'nine', () => current !== 1);
    await new Promise(r => setTimeout(r, 5));
    current = 2; // a tenth cue was stored; the older request is now stale
    const newer = queue.commit(handle, 'ten', () => current !== 2);
    await new Promise(r => setTimeout(r, 5));
    hold.release();
    const [olderOutcome, newerOutcome] = await Promise.all([older, newer]);
    assert.equal(newerOutcome, 'committed');
    assert.equal(handle.log.disk, 'ten');
    if (phase === 'close') {
      // The stale close was already in flight: it finishes first, then the newer commit lands after it.
      assert.equal(olderOutcome, 'committed');
      assert.deepEqual(handle.log.commits.map(c => c.body), ['nine', 'ten']);
    } else {
      assert.equal(olderOutcome, 'aborted');
      assert.equal(handle.log.aborts, 1);
      assert.deepEqual(handle.log.commits.map(c => c.body), ['ten']);
    }
    assert.equal(queue.pending, 0);
  });
}

test('D1 queue: a canceled newer request leaves nothing committed for a stale older write', async () => {
  const handle = makeHandle();
  const queue = createFileCommitQueue();
  // The older request is stale (a newer edit exists) and the newer save was canceled before commit() was called.
  const outcome = await queue.commit(handle, 'nine', () => true);
  assert.equal(outcome, 'aborted');
  assert.equal(handle.log.disk, null);
  assert.equal(handle.log.opens, 0);
});

test('D1 queue: distinct handle objects for one file share a lane via isSameEntry', async () => {
  const hold = gate();
  const first = makeHandle({ close: seq => (seq === 1 ? hold.promise : undefined) });
  const second = makeHandle();
  second.log = first.log;
  second.createWritable = first.createWritable;
  const queue = createFileCommitQueue();
  const a = queue.commit(first, 'a', () => false);
  await new Promise(r => setTimeout(r, 5));
  const b = queue.commit(second, 'b', () => false);
  await new Promise(r => setTimeout(r, 5));
  assert.equal(first.log.commits.length, 0);
  hold.release();
  await Promise.all([a, b]);
  assert.deepEqual(first.log.commits.map(c => c.body), ['a', 'b']);
});

test('D1 queue: a lane matched through async isSameEntry that drained meanwhile is not joined', async () => {
  const closeGate = gate();
  const matchGate = gate();
  const holdC = gate();
  let active = 0;
  let maxActive = 0;
  const order = [];
  const make = (name, { isSame, open, close } = {}) => ({
    name,
    entryId: 'entry-1',
    async isSameEntry(other) { await isSame?.(); return other.entryId === 'entry-1'; },
    async createWritable() {
      active += 1;
      maxActive = Math.max(maxActive, active);
      order.push('open:' + name);
      await open?.();
      return {
        async write() {},
        async close() { await close?.(); active -= 1; order.push('close:' + name); },
        async abort() { active -= 1; },
      };
    },
  });
  const queue = createFileCommitQueue();
  const x = queue.commit(make('X', { close: () => closeGate.promise }), 'x', () => false);
  await new Promise(r => setTimeout(r, 5));
  // B resolves its lane through a pending isSameEntry call against X's lane.
  const b = queue.commit(make('B', { isSame: () => matchGate.promise }), 'b', () => false);
  await new Promise(r => setTimeout(r, 5));
  closeGate.release();
  await x; // X's lane drains and is removed while B still awaits isSameEntry
  assert.equal(queue.pending, 1);
  const c = queue.commit(make('C', { open: () => holdC.promise }), 'c', () => false);
  await new Promise(r => setTimeout(r, 5));
  matchGate.release();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(order.includes('open:B'), false, 'B must wait behind C on the live lane');
  holdC.release();
  await Promise.all([b, c]);
  assert.equal(maxActive, 1);
  assert.deepEqual(order.filter(e => e !== 'open:X' && e !== 'close:X'), ['open:C', 'close:C', 'open:B', 'close:B']);
  assert.equal(queue.pending, 0);
});

test('D1 queue: a failed write aborts the writer and does not block later commits', async () => {
  const handle = makeHandle({ write: seq => { if (seq === 1) throw new Error('disk full'); } });
  const queue = createFileCommitQueue();
  const failed = queue.commit(handle, 'x', () => false);
  const ok = queue.commit(handle, 'y', () => false);
  await assert.rejects(failed, /disk full/);
  assert.equal(await ok, 'committed');
  assert.equal(handle.log.aborts, 1);
  assert.equal(handle.log.disk, 'y');
});

test('D1 queue: different files do not block each other', async () => {
  const hold = gate();
  const slow = makeHandle({ open: () => hold.promise });
  const fast = makeHandle();
  fast.entryId = 'entry-2';
  const queue = createFileCommitQueue();
  const slowRun = queue.commit(slow, 's', () => false);
  assert.equal(await queue.commit(fast, 'f', () => false), 'committed');
  hold.release();
  await slowRun;
});

test('D2 store: closing owners keep distinct offers while a third document clears only its own checkpoint', async () => {
  const backend = createMemorySessionBackend();
  const releaseOwners = [acquireRecoveryTabLease('tab-closed-1'), acquireRecoveryTabLease('tab-closed-2'), acquireRecoveryTabLease('tab-new')];
  try {
    const first = createSessionRecoveryStore(backend);
    const saved1 = await first.save({ documentId: 'doc-1', ownerTabId: 'tab-closed-1', expectedRevision: 0, nextRevision: 1, rigName: 'One', cueCount: 1, showJson: '{"n":1}' });
    const saved2 = await first.save({ documentId: 'doc-2', ownerTabId: 'tab-closed-2', expectedRevision: 0, nextRevision: 1, rigName: 'Two', cueCount: 1, showJson: '{"n":2}', forceOverwrite: true });
    assert.equal(saved1.ok && saved2.ok, true);
    releaseOwners[0]?.(); releaseOwners[1]?.();
    // A third document in a fresh tab replaces its outgoing show: only its own (absent) checkpoint is cleared.
    const reloaded = createSessionRecoveryStore(backend);
    const cleared = await reloaded.clearOwned({ ownerTabId: 'tab-new', documentId: 'doc-3', maxRevision: Number.MAX_SAFE_INTEGER });
    assert.equal(cleared.cleared, false);
    const pair = await reloaded.load();
    const names = [pair.current?.rigName, pair.previous?.rigName].sort();
    assert.deepEqual(names, ['One', 'Two']);
    assert.ok(pair.current?.showSha256 || pair.current?.showJson);
  } finally {
    releaseOwners[2]?.();
  }
});

test('D2 store: a new document checkpoints beside a retained offer and repeated saves never evict it', async () => {
  const backend = createMemorySessionBackend();
  const store = createSessionRecoveryStore(backend);
  const release = [acquireRecoveryTabLease('tab-new')];
  try {
    const closed = await store.save({ documentId: 'doc-old', ownerTabId: 'tab-closed', expectedRevision: 0, nextRevision: 1, rigName: 'Old', cueCount: 1, showJson: '{"n":0}' });
    assert.equal(closed.ok, true);
    const owned = new Set(['doc-new']);
    const base = { documentId: 'doc-new', ownerTabId: 'tab-new', ownedDocumentIds: owned, rigName: 'New', cueCount: 1 };
    // Without the retain flag the conflict guard still protects an undecided offer.
    const blocked = await store.save({ ...base, expectedRevision: 0, nextRevision: 1, showJson: '{"n":1}' });
    assert.equal(blocked.ok, false);
    const first = await store.save({ ...base, expectedRevision: 0, nextRevision: 1, showJson: '{"n":1}', retainForeignOffer: true });
    assert.equal(first.ok, true);
    for (let rev = 2; rev <= 4; rev++) {
      const next = await store.save({ ...base, expectedRevision: rev - 1, nextRevision: rev, showJson: `{"n":${rev}}`, retainForeignOffer: true });
      assert.equal(next.ok, true);
    }
    const pair = await store.load();
    assert.equal(pair.current?.documentId, 'doc-new');
    assert.equal(pair.current?.revision, 4);
    assert.equal(pair.previous?.documentId, 'doc-old');
    assert.equal(pair.previous?.showJson, '{"n":0}');
    // Dismissing the retained offer removes exactly that slot and keeps the new document's checkpoint.
    const cleared = await store.clearPresented({ requesterTabId: 'tab-new', envelope: closed.envelope });
    assert.equal(cleared.cleared, true);
    const after = await store.load();
    assert.equal(after.current?.documentId, 'doc-new');
    assert.equal(after.previous, null);
  } finally {
    release[0]?.();
  }
});
