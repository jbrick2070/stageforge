import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
after(() => server.close());

const {
  MediaPool,
  createMemoryMediaPoolBackend,
  MAX_AUDIO_MEDIA_BYTES,
} = await server.ssrLoadModule('/src/data/mediaPool.ts');
const {
  TakeRecoveryStore,
  createMemoryTakeRecoveryBackend,
  MAX_RECOVERY_ENVELOPE_BYTES,
  TAKE_RECOVERY_TTL_MS,
} = await server.ssrLoadModule('/src/data/takeRecovery.ts');
const { INITIAL_SHOW_STATE } = await server.ssrLoadModule('/src/data/showSeed.ts');
const { EMPTY_BUMP_STATE } = await server.ssrLoadModule('/src/input/bumpLedger.ts');

test('MediaPool evicts unpinned entries oldest-first, protects pinned items, and enforces audio file cap', async () => {
  let now = 1000;
  const pool = new MediaPool(createMemoryMediaPoolBackend(), 1000, () => now);

  const a = await pool.put({ bytes: new Uint8Array(400).fill(1), name: 'a.mp3', mime: 'audio/mpeg', pin: 'recovery:current' });
  now += 10;
  const b = await pool.put({ bytes: new Uint8Array(400).fill(2), name: 'b.mp3', mime: 'audio/mpeg' });
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);

  // Adding 400 bytes must evict unpinned `b` while preserving pinned `a`.
  now += 10;
  const c = await pool.put({ bytes: new Uint8Array(400).fill(3), name: 'c.mp3', mime: 'audio/mpeg', pin: 'handoff:1' });
  assert.equal(c.ok, true);
  assert.ok(await pool.get(a.meta.sha256));
  assert.equal(await pool.get(b.meta.sha256), null);
  assert.ok(await pool.get(c.meta.sha256));

  // Adding another 400 bytes while BOTH `a` and `c` are pinned must fail cleanly with quota error.
  now += 10;
  const d = await pool.put({ bytes: new Uint8Array(400).fill(4), name: 'd.mp3', mime: 'audio/mpeg' });
  assert.equal(d.ok, false);
  assert.equal(d.reason, 'quota');

  // Unpinning `a` allows `d` to evict `a` and succeed.
  await pool.replacePins('recovery:current', new Set());
  now += 10;
  const d2 = await pool.put({ bytes: new Uint8Array(400).fill(4), name: 'd.mp3', mime: 'audio/mpeg' });
  assert.equal(d2.ok, true);
  assert.equal(await pool.get(a.meta.sha256), null);

  // Audio files exceeding 16 MiB cap are rejected even on a huge pool.
  const bigPool = new MediaPool(createMemoryMediaPoolBackend(), 64 * 1024 * 1024, () => now);
  const oversized = await bigPool.put({
    bytes: new Uint8Array(MAX_AUDIO_MEDIA_BYTES + 1),
    name: 'huge.wav',
    mime: 'audio/wav',
  });
  assert.equal(oversized.ok, false);
  assert.equal(oversized.reason, 'too-large');
});

test('TakeRecoveryStore preserves committed previous slot, strips blob URLs, verifies SHA-256, and expires after 14 days', async () => {
  let now = 10_000;
  const recoveryBackend = createMemoryTakeRecoveryBackend();
  const pool = new MediaPool(createMemoryMediaPoolBackend(), 10 * 1024 * 1024, () => now);
  const store = new TakeRecoveryStore(recoveryBackend, pool, () => now);

  const look = structuredClone(INITIAL_SHOW_STATE);
  look.led.customMediaUrl = 'blob:https://example.test/secret';
  const base = {
    look,
    cueId: null,
    camera: 'foh',
    volume: 0.72,
    bump: { ...EMPTY_BUMP_STATE },
    music: { kind: 'none', name: '', playing: false },
    screen: { target: 'main-led', kind: 'none', name: '', playing: false },
  };
  const audioFile = new File([new Uint8Array([1, 2, 3, 4, 5])], 'rehearsal.mp3', { type: 'audio/mpeg' });

  const committed = await store.save({
    showJson: JSON.stringify({ version: 22, tag: 'committed' }),
    base,
    isDraft: false,
    mediaFiles: [{ kind: 'file', file: audioFile }],
  });
  assert.equal(committed.ok, true);
  assert.equal(committed.envelope.base.look.led.customMediaUrl, null);
  assert.equal(committed.envelope.mediaRefs.length, 1);

  // Writing a recording draft moves committed take into `previous` and stores draft in `current`.
  now += 500;
  const draft = await store.save({
    showJson: JSON.stringify({ version: 22, tag: 'draft' }),
    base,
    isDraft: true,
  });
  assert.equal(draft.ok, true);
  const cur = await store.read('current');
  const prev = await store.read('previous');
  assert.equal(cur?.isDraft, true);
  assert.equal(prev?.isDraft, false);
  assert.match(prev.showJson, /committed/);

  // Oversized (> 4 MiB) write fails without corrupting existing `current` or `previous`.
  const huge = await store.save({ showJson: 'x'.repeat(MAX_RECOVERY_ENVELOPE_BYTES + 16), isDraft: false });
  assert.equal(huge.ok, false);
  assert.equal(huge.reason, 'too-large');
  assert.equal((await store.read('current'))?.isDraft, true);

  // Hydrate media files from `previous`.
  const hydrated = await store.hydrateMediaFiles(prev);
  assert.equal(hydrated.files.length, 1);
  assert.equal(hydrated.files[0].file.name, 'rehearsal.mp3');
  assert.equal(hydrated.missing.length, 0);

  // Tampering with stored JSON fails SHA-256 verification.
  await recoveryBackend.put({ ...cur, showJson: '{"tampered":true}' });
  assert.equal(await store.read('current'), null);
  // readLatest falls back to intact `previous`!
  const fallback = await store.readLatest();
  assert.equal(fallback?.slot, 'previous');

  // Advancing clock past 14-day TTL expires recovery cleanly.
  now += TAKE_RECOVERY_TTL_MS + 1000;
  assert.equal(await store.readLatest(), null);
});

test('take checkpoints skip permanently oversized files and retain their relink names', async () => {
  const pool = new MediaPool(createMemoryMediaPoolBackend(), 20 * 1024 * 1024);
  const store = new TakeRecoveryStore(createMemoryTakeRecoveryBackend(), pool);
  const oversized = (name, size, type) => {
    const file = new File([], name, { type });
    let sizeChecks = 0;
    let reads = 0;
    Object.defineProperty(file, 'size', { get: () => { sizeChecks++; return size; } });
    file.arrayBuffer = async () => { reads++; throw new Error('unexpected media read'); };
    return { file, counts: () => ({ sizeChecks, reads }) };
  };
  const audio = oversized('long.mp3', MAX_AUDIO_MEDIA_BYTES + 1, '');
  const video = oversized('wall.mp4', 20 * 1024 * 1024 + 1, 'video/mp4');
  const mediaFiles = [{ kind: 'file', file: audio.file }, { kind: 'video', file: video.file }];
  for (const revision of [1, 2, 3]) {
    const result = await store.save({ showJson: '{}', revision, isDraft: true, mediaFiles });
    assert.equal(result.ok, true);
    const envelope = await store.readLatest();
    assert.deepEqual(envelope.mediaRefs, []);
    assert.deepEqual(await store.hydrateMediaFiles(envelope), { files: [], missing: ['long.mp3', 'wall.mp4'] });
  }
  assert.deepEqual(audio.counts(), { sizeChecks: 1, reads: 0 });
  assert.deepEqual(video.counts(), { sizeChecks: 1, reads: 0 });

  const relinked = new File([Uint8Array.of(1, 2, 3)], 'long.mp3', { type: 'audio/mpeg' });
  assert.equal((await store.save({ showJson: '{}', mediaFiles: [{ kind: 'file', file: relinked }] })).ok, true);
  const hydrated = await store.hydrateMediaFiles(await store.readLatest());
  assert.deepEqual(hydrated.missing, []);
  assert.deepEqual(new Uint8Array(await hydrated.files[0].file.arrayBuffer()), Uint8Array.of(1, 2, 3));
});

test('TakeRecoveryStore.discardDraft restores committed prior take into current and skips re-hashing cached files', async () => {
  let now = 50_000;
  const recoveryBackend = createMemoryTakeRecoveryBackend();
  const pool = new MediaPool(createMemoryMediaPoolBackend(), 10 * 1024 * 1024, () => now);
  const store = new TakeRecoveryStore(recoveryBackend, pool, () => now);

  let reads = 0;
  const rawAudio = new Uint8Array([9, 8, 7, 6, 5, 4]);
  const trackedFile = new File([rawAudio], 'live.mp3', { type: 'audio/mpeg' });
  const origArrayBuffer = trackedFile.arrayBuffer.bind(trackedFile);
  trackedFile.arrayBuffer = async () => {
    reads += 1;
    return origArrayBuffer();
  };

  await store.save({
    showJson: JSON.stringify({ version: 22, tag: 'prior-committed' }),
    isDraft: false,
    mediaFiles: [{ kind: 'file', file: trackedFile }],
  });
  assert.equal(reads, 1);

  // Subsequent draft save with same pinned File reuses WeakMap digest without re-reading bytes!
  now += 1000;
  await store.save({
    showJson: JSON.stringify({ version: 22, tag: 'cancelled-draft' }),
    isDraft: true,
    mediaFiles: [{ kind: 'file', file: trackedFile }],
  });
  assert.equal(reads, 1);
  assert.match((await store.readLatest()).showJson, /cancelled-draft/);

  // Discarding the cancelled draft promotes prior committed take back into `current`!
  await store.discardDraft();
  const latest = await store.readLatest();
  assert.equal(latest?.slot, 'current');
  assert.equal(latest?.isDraft, false);
  assert.match(latest.showJson, /prior-committed/);

  // Discarding a draft when NO prior committed take existed leaves recovery empty.
  await store.clear();
  await store.save({ showJson: JSON.stringify({ version: 22, tag: 'solo-draft' }), isDraft: true });
  await store.discardDraft();
  assert.equal(await store.readLatest(), null);
});
