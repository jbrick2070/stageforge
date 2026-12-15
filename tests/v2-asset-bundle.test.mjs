import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const { cacheOpenedVenueProps, createShowBundle, openShowBundle, parseLooseShow, relinkBundleAssets, serializeLooseShow,
  MAX_BUNDLE_BYTES } = await compiler.ssrLoadModule('/src/data/showBundle.ts');
const { BundleAssetStore, bundleMvrResources, createBundleAsset, mvrBundleAssets, verifyBundleAssetInputs } =
  await compiler.ssrLoadModule('/src/data/bundleAssets.ts');
const { DocumentHistory, DOCUMENT_HISTORY_LIMITS } = await compiler.ssrLoadModule('/src/data/documentHistory.ts');
const { createAiRevertSnapshot } = await compiler.ssrLoadModule('/src/aiBridge/aiBridgeProtocol.ts');
const { makeShowFile, parseShowFile, referencedFiles } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { createBlankDesign } = await compiler.ssrLoadModule('/src/data/stageDesign.ts');
const { INITIAL_SHOW_STATE } = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const { importMvr } = await compiler.ssrLoadModule('/src/interchange/mvr/importMvr.ts');
const { exportMvrDocument } = await compiler.ssrLoadModule('/src/interchange/mvr/exportMvr.ts');
const { readArchive, writeArchive } = await compiler.ssrLoadModule('/src/interchange/mvr/archive.ts');
const { profileArchive, PROFILES } = await compiler.ssrLoadModule('/src/interchange/mvr/gdtf.ts');
const { boxGlb } = await compiler.ssrLoadModule('/src/interchange/mvr/glb.ts');

const importedAt = '2026-01-01T00:00:00.000Z';
const emptyMedia = new Map();
const blankShow = makeShowFile(createBlankDesign(), [], INITIAL_SHOW_STATE, null);
const fixture = await readFile(new URL('./fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8');
const mediaShow = parseShowFile(fixture);
const mediaRefs = [...referencedFiles(mediaShow.media, mediaShow.cues, mediaShow.timeline, mediaShow.stage)];
const mediaFiles = new Map(mediaRefs.map(key => [key, {
  file: new File([key], key.slice('video:'.length), { type: 'video/mp4' }),
}]));
const bytes = async blob => new Uint8Array(await blob.arrayBuffer());
const digest = data => createHash('sha256').update(data).digest('hex');
const manifestOf = contents => JSON.parse(strFromU8(contents['manifest.json']));
const manifestBytes = manifest => strToU8(JSON.stringify(manifest, null, 2) + '\n');

function asset(id, data, { name = 'scenic.glb', role = 'venue-prop-glb', required = true } = {}) {
  return createBundleAsset({
    id, role, name, mime: 'application/octet-stream', required,
    provenance: { source: 'file', importedAt, originalName: name, originNote: 'Test archive' },
  }, data);
}

function assertEmpty(store) {
  const { retainedBytes, digests, references } = store.diagnostics();
  assert.deepEqual({ retainedBytes, digests, references }, { retainedBytes: 0, digests: 0, references: 0 });
}

function assetHistory(store, limits) {
  return new DocumentHistory(limits, ({ bundleAssets }) => {
    if (!bundleAssets) return;
    const reference = store.retainEntries(bundleAssets.entries, bundleAssets.availableDigests);
    return () => reference.release();
  });
}

function assetState({ entries, availableDigests }) {
  return { bundleAssets: { entries, availableDigests } };
}

function assetSizes({ bundleAssets }) {
  const available = new Set(bundleAssets?.availableDigests);
  return new Map(bundleAssets?.entries.filter(entry => available.has(entry.sha256)).map(entry => [entry.sha256, entry.bytes]));
}

function mutateManifest(contents, mutate) {
  const manifest = manifestOf(contents);
  mutate(manifest);
  return zipSync({ ...contents, 'manifest.json': manifestBytes(manifest) });
}

test('legacy media-only shows preserve the v1 ZIP layout and bytes', async () => {
  const showBytes = manifestBytes(mediaShow);
  const entries = { 'show.json': showBytes };
  const media = mediaRefs.map(key => {
    const name = key.slice('video:'.length);
    const path = `media/video/${name}`;
    const data = strToU8(key);
    entries[path] = data;
    return { kind: 'video', name, path, mime: 'video/mp4', durationSec: null, bytes: data.length, sha256: digest(data) };
  });
  entries['manifest.json'] = manifestBytes({
    format: 'stageforge-bundle', version: 1, show: { bytes: showBytes.length, sha256: digest(showBytes) }, media,
  });
  const expected = zipSync(entries, { level: 0, mtime: '2000-01-01T00:00:00Z' });
  for (const typed of [undefined, []]) {
    const archive = await bytes(await createShowBundle(mediaShow, mediaFiles, typed));
    assert.deepEqual(archive, expected);
    const reopened = await openShowBundle(archive);
    assert.equal(reopened.manifestVersion, 1);
    assert.deepEqual(reopened.show, mediaShow);
    assert.deepEqual(reopened.assets, []);
    assert.deepEqual(reopened.warnings, []);
    assert.deepEqual(await Promise.all(reopened.files.map(({ file }) => file.text())), mediaRefs);
  }
});

test('a cold v2 round trip retains imported GDTF and GLB resources for MVR export', async () => {
  const profileName = 'Touring@Spot.gdtf';
  const spareProfileName = 'Touring@Spare.gdtf';
  const profile = profileArchive(PROFILES.beam);
  const meshName = 'Touring-Pick.glb';
  const mesh = boxGlb(2, 1, 1);
  const scene = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<GeneralSceneDescription verMajor="1" verMinor="6" provider="Touring Desk">
  <UserData/><Scene><Layers><Layer uuid="AAAAAAAA-0000-4000-8000-000000000001" name="Lighting"><ChildList>
    <Fixture uuid="BBBBBBBB-0000-4000-8000-000000000001" name="Touring Spot">
      <Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,0}</Matrix>
      <GDTFSpec>${profileName}</GDTFSpec><GDTFMode>StageForge</GDTFMode><Addresses><Address break="0">1</Address></Addresses>
    </Fixture>
    <Support uuid="CCCCCCCC-0000-4000-8000-000000000001" name="Touring Pick">
      <Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,5000}</Matrix><Geometries><Geometry3D fileName="${meshName}"/></Geometries>
    </Support>
  </ChildList></Layer></Layers><AUXData/></Scene>
</GeneralSceneDescription>`);
  const mvr = importMvr(writeArchive([
    { name: 'GeneralSceneDescription.xml', data: scene }, { name: profileName, data: profile },
    { name: spareProfileName, data: profile }, { name: meshName, data: mesh },
  ]));
  assert.deepEqual(mvr.resources.get(profileName), profile);
  assert.deepEqual(mvr.resources.get(meshName), mesh);
  const show = makeShowFile(mvr.rig, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, mvr.stage, mvr.interchange);
  const originalStore = new BundleAssetStore();
  const imported = originalStore.retain(await mvrBundleAssets(mvr.resources, 'Touring.mvr', importedAt));
  const archive = await bytes(await createShowBundle(show, emptyMedia, imported));
  imported.release();
  assertEmpty(originalStore);

  const coldStore = new BundleAssetStore();
  const reopened = await openShowBundle(archive, { checkAssetBudget: entries => coldStore.checkCapacity(entries) });
  assert.equal(reopened.manifestVersion, 2);
  assert.deepEqual(reopened.warnings, []);
  assert.deepEqual(reopened.show, show);
  assert.equal(reopened.assets.length, 3);
  for (const [name, data] of mvr.resources) {
    const { entry } = reopened.assets.find(item => item.entry.name === name);
    assert.equal(entry.provenance.originalName, name);
    assert.equal(entry.provenance.importedAt, importedAt);
    assert.equal(entry.path, `assets/${digest(data)}`);
    assert.equal(entry.bytes, data.length);
  }
  const cold = coldStore.retain(reopened.assets);
  const resources = bundleMvrResources(cold);
  assert.deepEqual(resources, mvr.resources);
  assert.equal(resources.get(profileName), resources.get(spareProfileName), 'MVR export reads a shared digest only once');
  const exported = exportMvrDocument(reopened.show.rig, reopened.show.stage, '1.3.0', reopened.show.interchange, resources);
  const reexported = readArchive(exported.bytes);
  assert.deepEqual(reexported.get(profileName.toLowerCase()).data, profile);
  assert.deepEqual(reexported.get(meshName.toLowerCase()).data, mesh);
  cold.release();
  assertEmpty(coldStore);
});

test('v2 deduplicates matching content and resolves identical basenames by role and ID', async () => {
  const common = Uint8Array.of(3, 5, 7);
  const distinct = Uint8Array.of(2, 4, 6);
  const inputs = await Promise.all([
    asset('front', common), asset('rear', distinct), asset('front', common, { role: 'equipment-pack' }),
  ]);
  const contents = unzipSync(await bytes(await createShowBundle(blankShow, emptyMedia, inputs)));
  const manifest = manifestOf(contents);
  assert.equal(manifest.format, 'stageforge-bundle');
  assert.equal(manifest.version, 2);
  assert.equal(manifest.show.sha256, digest(contents['show.json']));
  assert.equal(manifest.show.bytes, contents['show.json'].length);
  assert.deepEqual(manifest.media, []);
  assert.equal(manifest.assets.length, 3);
  assert.deepEqual(new Set(Object.keys(contents).filter(path => path.startsWith('assets/'))),
    new Set([`assets/${digest(common)}`, `assets/${digest(distinct)}`]));
  assert.ok(manifest.assets.every(entry => entry.name === 'scenic.glb' && entry.required));
  const reopened = await openShowBundle(zipSync(contents));
  const store = new BundleAssetStore();
  const reference = store.retain(reopened.assets);
  assert.deepEqual(reference.read('venue-prop-glb', 'front'), common);
  assert.deepEqual(reference.read('equipment-pack', 'front'), common);
  assert.deepEqual(reference.read('venue-prop-glb', 'rear'), distinct);
  assert.deepEqual(reference.readByDigest('venue-prop-glb', digest(common)), common);
  assert.equal(reference.readByDigest('mvr-resource', digest(common)), undefined);
  assert.equal(reference.read('mvr-resource', 'front'), undefined);
  assert.equal(store.diagnostics().retainedBytes, 6);
  assert.equal(store.diagnostics().digests, 2);
  reference.release();
  assertEmpty(store);
});

test('opened GLB aliases make one byte copy and one cache write per digest with bounded concurrency', async (t) => {
  const first = await asset('first', new Uint8Array(17).fill(1), { required: false });
  const alias = await asset('alias', new Uint8Array(17).fill(1));
  const second = await asset('second', new Uint8Array(23).fill(2));
  const third = await asset('third', new Uint8Array(29).fill(3));
  const [missing] = await verifyBundleAssetInputs([first.entry], () => undefined);
  const slice = Uint8Array.prototype.slice;
  const copies = [];
  t.mock.method(Uint8Array.prototype, 'slice', function (...args) {
    if ([17, 23, 29].includes(this.length)) copies.push(this.length);
    return slice.apply(this, args);
  });

  const writes = [];
  let active = 0;
  let peak = 0;
  const originalIdb = globalThis.indexedDB;
  globalThis.indexedDB = {
    open() {
      const request = { result: {
        close() {},
        transaction() {
          const tx = { objectStore: () => ({ put(record) {
            writes.push(record.sha256);
            peak = Math.max(peak, ++active);
            setImmediate(() => {
              active--;
              if (record.sha256 === second.entry.sha256) tx.onerror();
              else tx.oncomplete();
            });
          } }) };
          return tx;
        },
      } };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  t.after(() => {
    if (originalIdb === undefined) delete globalThis.indexedDB;
    else globalThis.indexedDB = originalIdb;
  });
  await Promise.all([
    cacheOpenedVenueProps([missing, alias, ...Array(10).fill(first), second]),
    cacheOpenedVenueProps([third]),
  ]);
  assert.deepEqual(copies, [17, 23, 29]);
  assert.deepEqual(writes, [alias, second, third].map(input => input.entry.sha256));
  assert.equal(peak, 1);
});

test('v2 rejects corrupt digests, traversal, duplicate paths and malformed typed records', async () => {
  const original = await asset('front', Uint8Array.of(11, 13, 17));
  const contents = unzipSync(await bytes(await createShowBundle(blankShow, emptyMedia, [original])));
  const path = original.entry.path;
  await assert.rejects(openShowBundle(zipSync({ ...contents, [path]: Uint8Array.of(11, 13, 19) })), /integrity|digest|hash/i);
  await assert.rejects(openShowBundle(zipSync({ ...contents, 'assets/../outside.glb': Uint8Array.of(1) })), /path|traversal/i);

  const otherPath = `assets/${'0'.repeat(64)}`;
  const duplicate = zipSync({ ...contents, [otherPath]: contents[path] }, { level: 0 });
  const needle = Buffer.from(otherPath);
  const match = Buffer.from(duplicate.buffer, duplicate.byteOffset, duplicate.byteLength);
  const local = match.indexOf(needle);
  const central = match.indexOf(needle, local + needle.length);
  assert.ok(local >= 0 && central > local);
  duplicate.set(strToU8(path), local);
  duplicate.set(strToU8(path), central);
  await assert.rejects(openShowBundle(duplicate), /duplicate/i);

  for (const mutate of [
    manifest => { manifest.assets = null; },
    manifest => { manifest.assets[0].role = 'other'; },
    manifest => { manifest.assets[0].id = false; },
    manifest => { manifest.assets[0].bytes = -1; },
    manifest => { manifest.assets[0].sha256 = 'g'.repeat(64); },
    manifest => { manifest.assets[0].path = '../outside.glb'; },
    manifest => { manifest.assets[0].required = 'true'; },
    manifest => { manifest.assets[0].provenance = null; },
    manifest => { manifest.assets.push(manifest.assets[0]); },
  ]) {
    await assert.rejects(openShowBundle(mutateManifest(contents, mutate)), error => error instanceof Error &&
      !(error instanceof TypeError) && !(error instanceof RangeError));
  }
});

test('missing required blobs fail and optional missing blobs round trip as placeholders', async () => {
  const [required, optional] = await Promise.all([
    asset('front', Uint8Array.of(23), { name: 'front.glb' }),
    asset('rear', Uint8Array.of(29), { name: 'rear.glb', required: false }),
  ]);
  const packed = await bytes(await createShowBundle(blankShow, emptyMedia, [required, optional]));
  const contents = unzipSync(packed);
  const missing = { ...contents };
  delete missing[required.entry.path];
  await assert.rejects(openShowBundle(zipSync(missing)), /front\.glb/i);
  delete contents[optional.entry.path];
  const reopened = await openShowBundle(zipSync(contents));
  assert.match(reopened.warnings.join(' '), /rear\.glb/i);
  assert.deepEqual(reopened.assets.find(({ entry }) => entry.id === 'rear')?.entry, optional.entry);
  const store = new BundleAssetStore();
  const reference = store.retain(reopened.assets);
  assert.equal(reference.read('venue-prop-glb', 'rear'), undefined);
  assert.equal(store.diagnostics().retainedBytes, 1);
  const saved = await openShowBundle(await bytes(await createShowBundle(reopened.show, emptyMedia, reference)));
  assert.equal(saved.manifestVersion, 2);
  assert.match(saved.warnings.join(' '), /rear\.glb/i);
  reference.release();
  assertEmpty(store);
});

test('loose-show relink matches by content and reports required, optional and corrupt assets', async () => {
  const one = Uint8Array.of(11, 12, 13);
  const two = Uint8Array.of(14, 15, 16);
  const [front, rear] = await Promise.all([asset('front', one), asset('rear', two, { required: false })]);
  assert.equal(parseLooseShow(JSON.stringify(blankShow.rig)), undefined);
  assert.equal(parseLooseShow(serializeLooseShow(blankShow, [])), undefined);
  const loose = parseLooseShow(serializeLooseShow(blankShow, [front.entry, rear.entry]));
  assert.deepEqual(loose.show, blankShow);
  assert.deepEqual(loose.entries, [front.entry, rear.entry]);
  const fileA = new File([one], front.entry.name);
  const fileB = new File([two], rear.entry.name);
  const result = await relinkBundleAssets(loose.entries, [fileB, fileA]);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.assets.map(item => item.data), [one, two]);
  await assert.rejects(relinkBundleAssets(loose.entries, []), /required|relink/i);
  await assert.rejects(relinkBundleAssets(loose.entries, [new File([Uint8Array.of(17, 18, 19)], fileA.name)]), /hash|digest|integrity|corrupt/i);
  const optionalMissing = await relinkBundleAssets(loose.entries, [fileA]);
  assert.equal(optionalMissing.assets.find(({ entry }) => entry.id === 'rear')?.data, undefined);
  assert.match(optionalMissing.warnings.join(' '), /scenic\.glb/i);
});

test('save rejects oversized files before reading and open rejects oversized ZIP declarations and counts', async () => {
  let fileReads = 0;
  const oversized = new Map(mediaFiles);
  oversized.set(mediaRefs[0], { file: { size: MAX_BUNDLE_BYTES + 1, arrayBuffer() { fileReads++; } } });
  await assert.rejects(createShowBundle(mediaShow, oversized), /512 MiB|limit/i);
  assert.equal(fileReads, 0);

  const input = await asset('retained', Uint8Array.of(1, 2, 3));
  const valid = await bytes(await createShowBundle(blankShow, emptyMedia, [input]));
  const contents = unzipSync(valid);
  const countViolation = { ...contents };
  for (let i = 0; i < 8192; i++) countViolation[`media/file/sample-${i}.wav`] = new Uint8Array();
  await assert.rejects(openShowBundle(zipSync(countViolation, { level: 0 })), /entr|limit/i);

  const declaredSize = new Uint8Array(valid);
  const centralSignature = Uint8Array.of(0x50, 0x4b, 0x01, 0x02);
  const directory = Buffer.from(declaredSize);
  const firstCentralOffset = directory.indexOf(centralSignature);
  assert.ok(firstCentralOffset >= 0);
  const centralOffset = directory.indexOf(input.entry.path, firstCentralOffset) - 46;
  assert.deepEqual(declaredSize.subarray(centralOffset, centralOffset + 4), centralSignature);
  new DataView(declaredSize.buffer).setUint32(centralOffset + 24, MAX_BUNDLE_BYTES + 1, true);
  await assert.rejects(openShowBundle(declaredSize), /size|512 MiB|limit/i);

  const tooSmall = new BundleAssetStore(2);
  await assert.rejects(openShowBundle(valid, { checkAssetBudget: entries => tooSmall.checkCapacity(entries) }), /budget|limit/i);
  assertEmpty(tooSmall);
  assert.equal(DOCUMENT_HISTORY_LIMITS.assetBytes, 256 * 1024 * 1024);
});

test('retained bytes are immutable and charged once per digest across references', async () => {
  const original = Uint8Array.of(41, 43, 47);
  const alias = await asset('alias', original);
  const base = await asset('base', original);
  const other = await asset('other', Uint8Array.of(53, 59, 61));
  const store = new BundleAssetStore(5);
  const first = store.retain([base]);
  const second = store.retain([alias]);
  const session = first.retain();
  const [borrowed] = first.readAll();
  assert.equal(store.diagnostics().retainedBytes, 3);
  assert.equal(store.diagnostics().digests, 1);
  assert.equal(store.diagnostics().references, 3);
  assert.doesNotThrow(() => store.checkPotentialCapacity(2));
  assert.doesNotThrow(() => store.checkPotentialCapacity(3), 'a matching length can deduplicate');
  assert.throws(() => store.checkPotentialCapacity(4), /budget|limit/i);
  assert.throws(() => store.checkPotentialCapacity(6), /budget|limit/i);
  assert.throws(() => store.retain([other]), /budget|limit/i);
  original[0] = 0;
  base.data[1] = 0;
  session.read('venue-prop-glb', 'base')[2] = 0;
  assert.deepEqual(borrowed.data, Uint8Array.of(41, 43, 47));
  borrowed.data[0] = 0;
  first.release();
  assert.throws(() => borrowed.data, /released/i);
  assert.throws(() => store.retain([borrowed]), /released/i);
  assert.deepEqual(second.read('venue-prop-glb', 'alias'), Uint8Array.of(41, 43, 47));
  second.release();
  assert.deepEqual(session.read('venue-prop-glb', 'base'), Uint8Array.of(41, 43, 47));
  session.release();
  session.release();
  assertEmpty(store);
  assert.doesNotThrow(() => store.checkPotentialCapacity(5));
});

test('history retains both revisions of a same-named asset until undo, redo and eviction', async () => {
  const dataA = Uint8Array.of(61, 67, 71);
  const dataB = Uint8Array.of(73, 79, 83);
  const [a, b] = await Promise.all([asset('replace', dataA), asset('replace', dataB)]);
  const store = new BundleAssetStore();
  let active = store.retain([a]);
  const replacement = store.retain([b]);
  const history = assetHistory(store);
  history.record(assetState(active), assetState(replacement), assetSizes);
  active.release();
  active = replacement;
  const suspended = active.retain();
  active.release();
  active = suspended.retain();
  suspended.release();
  assert.equal(store.diagnostics().retainedBytes, dataA.length + dataB.length);

  const apply = ({ bundleAssets }) => {
    const next = store.retainEntries(bundleAssets.entries, bundleAssets.availableDigests);
    active.release();
    active = next;
  };
  assert.equal(history.step('undo', apply), true);
  assert.deepEqual(active.read('venue-prop-glb', 'replace'), dataA);
  assert.equal(history.step('redo', apply), true);
  assert.deepEqual(active.read('venue-prop-glb', 'replace'), dataB);
  assert.equal(history.step('undo', apply), true);
  const contents = unzipSync(await bytes(await createShowBundle(blankShow, emptyMedia, active)));
  assert.deepEqual(contents[a.entry.path], dataA);
  assert.equal(contents[b.entry.path], undefined);
  history.clear();
  assert.equal(store.diagnostics().retainedBytes, dataA.length);
  active.release();
  assertEmpty(store);
});

test('history releases asset leases on gesture merge, redo truncation and entry eviction', async () => {
  const [a, b, c, d] = await Promise.all([1, 2, 3, 4].map(value => asset('replace', Uint8Array.of(value))));
  const store = new BundleAssetStore();
  const history = assetHistory(store, { ...DOCUMENT_HISTORY_LIMITS, entries: 1 });
  const gesture = Symbol();
  const first = store.retain([a]);
  const middle = store.retain([b]);
  const last = store.retain([c]);
  history.record(assetState(first), assetState(middle), assetSizes, gesture);
  const firstState = assetState(first);
  first.release();
  history.record(assetState(middle), assetState(last), assetSizes, gesture);
  middle.release();
  last.release();
  assert.equal(store.diagnostics().digests, 2);
  history.step('undo', state => assert.deepEqual(state, firstState));

  const replacement = store.retain([d]);
  const replacementState = assetState(replacement);
  history.record(firstState, replacementState, assetSizes);
  replacement.release();
  assert.equal(history.redoCount, 0);
  assert.equal(store.diagnostics().digests, 2);
  assert.throws(() => store.retainEntries([b.entry], [b.entry.sha256]), /no longer retained/);
  assert.throws(() => store.retainEntries([c.entry], [c.entry.sha256]), /no longer retained/);

  const next = store.retain([b]);
  history.record(replacementState, assetState(next), assetSizes);
  next.release();
  assert.equal(history.undoCount, 1);
  assert.equal(store.diagnostics().digests, 2);
  assert.throws(() => store.retainEntries([a.entry], [a.entry.sha256]), /no longer retained/);
  history.clear();
  assertEmpty(store);
});

test('an AI revert snapshot alone keeps asset bytes until restoration or discard', async () => {
  const input = await asset('before-ai', Uint8Array.of(89, 97));
  const store = new BundleAssetStore();
  const desk = store.retain([input]);
  const snapshot = createAiRevertSnapshot({
    rig: blankShow.rig, cues: [], look: INITIAL_SHOW_STATE, activeCueId: null,
    camera: 'front', volume: 1, clockMode: 'master',
    audioStatus: { playing: false, source: 'none', trackName: '', bpm: 120 },
    bundleAssets: desk,
  }, 1000);
  desk.release();
  assert.equal(store.diagnostics().retainedBytes, input.entry.bytes);
  assert.deepEqual(snapshot.bundleAssets.read('venue-prop-glb', 'before-ai'), input.data);

  const restored = snapshot.bundleAssets.retain();
  snapshot.bundleAssets.release();
  assert.deepEqual(restored.read('venue-prop-glb', 'before-ai'), input.data);
  restored.release();
  assertEmpty(store);
});

test('typed media-role assets write manifest v2 and round trip without dropping bytes', async () => {
  const payload = Uint8Array.of(101, 103, 107, 109);
  const typedMedia = await asset('hero-still', payload, {
    role: 'media',
    name: 'hero.png',
    mime: 'image/png',
  });
  const zipBytes = await bytes(await createShowBundle(blankShow, emptyMedia, [typedMedia]));
  const opened = await openShowBundle(zipBytes);
  assert.equal(opened.manifestVersion, 2);
  assert.equal(opened.assets.length, 1);
  assert.equal(opened.assets[0].entry.role, 'media');
  assert.equal(opened.assets[0].entry.id, 'hero-still');
  assert.deepEqual(opened.assets[0].data, payload);
});
