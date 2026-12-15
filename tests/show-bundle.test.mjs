import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { showWithSizedTake } from './support/large-show.mjs';

const compiler = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom', optimizeDeps: { noDiscovery: true } });
after(() => compiler.close());
const { createShowBundle, openShowBundle, parseImportedShowJson, parseLooseShow, relinkBundleAssets, serializeLooseShow, serializeShowJson, serializeShowSave } =
  await compiler.ssrLoadModule('/src/data/showBundle.ts');
const { makeShowFile, MAX_SHOW_JSON_BYTES, parseShowFile, referencedFiles } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { createBundleAsset, verifyBundleAssetInputs } = await compiler.ssrLoadModule('/src/data/bundleAssets.ts');
const { buildSfTrajectory, encodeSfTrajectory } = await compiler.ssrLoadModule('/src/spectacle/drones/sfTrajectory.ts');
const show = parseShowFile(await readFile(new URL('./fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
const refs = [...referencedFiles(show.media, show.cues, show.timeline, show.stage)];
const media = new Map(refs.map(key => [key, { file: new File([key], key.slice(6), { type: 'video/mp4' }) }]));
const bytes = async blob => new Uint8Array(await blob.arrayBuffer());

test('file-open dispatch reads BOM-prefixed shows and rigs, and the save dispatcher preserves each format', async () => {
  assert.deepEqual(parseImportedShowJson('\uFEFF' + JSON.stringify(show)), { kind: 'show', show });
  const rig = parseImportedShowJson('\uFEFF' + JSON.stringify(show.rig));
  assert.equal(rig.kind, 'rig');
  assert.equal(rig.rig.name, show.rig.name);
  assert.throws(() => parseImportedShowJson('{'), /Choose a valid StageForge JSON file/);

  assert.deepEqual(await serializeShowSave('show', show, media, []), { text: serializeShowJson(show) });
  assert.deepEqual(await serializeShowSave('loose-show', show, media, []), { text: serializeLooseShow(show, []) });
  for (const format of ['sfshow', 'bundle']) {
    const result = await serializeShowSave(format, show, media, []);
    assert.deepEqual(Object.keys(result), ['blob']);
    assert.deepEqual((await openShowBundle(await bytes(result.blob))).show, show);
  }
});

test('portable saves require referenced trajectories and retain unused inventory metadata', async () => {
  const metadata = {
    id: 'encore', role: 'drone-trajectory', name: 'encore.sf-trajectory', mime: 'application/octet-stream', required: false,
    provenance: { source: 'test', importedAt: '2026-01-01T00:00:00.000Z', originalName: 'encore.sf-trajectory' },
  };
  const payload = encodeSfTrajectory(buildSfTrajectory([{
    id: 1, originM: [0, 0, 0], segments: [{ t0Ms: 0, durMs: 1000, degree: 0, points: [0, 0, 0] }],
  }], 1000));
  const exact = await createBundleAsset(metadata, payload);
  const alias = await createBundleAsset({ ...metadata, id: 'other' }, payload);
  const wrongDigest = await createBundleAsset(metadata, new Uint8Array(payload.byteLength));
  const droneShow = makeShowFile(show.rig, show.cues, show.look, show.activeCueId, show.controls,
    show.timeline, show.media, show.stage, show.interchange, show.crowd, show.cameraShots, {
    spectacle: {
      version: 1, mode: 'preview-only', seed: 1,
      assets: [{
        id: metadata.id, role: metadata.role, sha256: exact.entry.sha256, bytes: exact.entry.bytes,
        format: 'sf-trajectory', version: 1, droneCount: 1, durationMs: 1000,
      }],
      droneGroups: [{
        id: 'swarm-1', count: 1, source: 'asset', assetId: metadata.id, originM: [0, 0, 0],
        yawDeg: 0, scale: 1, minClearanceM: 1, startMs: 0,
      }],
    },
  });
  const missing = /Missing required drone trajectory asset "encore"/;
  const [placeholder] = await verifyBundleAssetInputs([exact.entry], () => undefined);
  for (const assets of [[], [alias], [wrongDigest], [placeholder]]) {
    await assert.rejects(createShowBundle(droneShow, media, assets), missing);
  }
  assert.throws(() => serializeLooseShow(droneShow, [alias.entry]), missing);
  assert.throws(() => serializeLooseShow(droneShow, [{ ...exact.entry, bytes: payload.byteLength + 1 }]), missing);
  const plain = await serializeShowSave('show', droneShow, media, []);
  assert.deepEqual(parseShowFile(plain.text).spectacle.assets, droneShow.spectacle.assets);
  const opened = await openShowBundle(await bytes(await createShowBundle(droneShow, media, [exact])));
  assert.deepEqual(opened.show.spectacle.assets, droneShow.spectacle.assets);
  assert.deepEqual(opened.assets[0].data, payload);
  const inventoryOnly = parseShowFile(JSON.stringify({
    ...droneShow,
    spectacle: { ...droneShow.spectacle, droneGroups: [] },
  }));
  const inventoryBundle = await openShowBundle(await bytes(await createShowBundle(inventoryOnly, media, [])));
  assert.deepEqual(inventoryBundle.show.spectacle.assets, droneShow.spectacle.assets);
  assert.equal(inventoryBundle.assets.length, 0);
  assert.deepEqual(parseShowFile(serializeLooseShow(inventoryOnly, [])).spectacle.assets, droneShow.spectacle.assets);
  const optionalBundle = await openShowBundle(await bytes(await createShowBundle(inventoryOnly, media, [placeholder])));
  assert.deepEqual(optionalBundle.show.spectacle.assets, droneShow.spectacle.assets);
  assert.equal(optionalBundle.assets[0].data, undefined);
  await assert.rejects(createShowBundle(inventoryOnly, media, [wrongDigest]), missing);
});

test('plain show JSON and bundle show.json compact to the inclusive UTF-8 reader limit', async () => {
  const boundary = showWithSizedTake(show, MAX_SHOW_JSON_BYTES);
  const serialized = serializeShowJson(boundary);
  assert.equal(Buffer.byteLength(serialized), MAX_SHOW_JSON_BYTES);
  assert.equal(serialized.includes('\n'), false);
  assert.equal(parseShowFile(serialized).timeline.events.length, boundary.timeline.events.length);
  const restored = await openShowBundle(await bytes(await createShowBundle(boundary, media)));
  assert.equal(restored.show.timeline.events.length, boundary.timeline.events.length);
  const oversized = showWithSizedTake(show, MAX_SHOW_JSON_BYTES + 1);
  assert.throws(() => serializeShowJson(oversized), /32 MiB JSON limit/);
  await assert.rejects(createShowBundle(oversized, media), /show\.json exceeds the 32 MiB JSON limit/);
});

test('loose-show JSON applies the UTF-8 limit to the entire envelope', () => {
  const sha256 = 'a'.repeat(64);
  const entry = {
    id: 'optional', role: 'reference-dxf', path: `assets/${sha256}`, name: 'plan.dxf', mime: '',
    sha256, bytes: 1, required: false,
    provenance: { source: 'file', importedAt: '2026-01-01T00:00:00Z', originalName: 'plan.dxf' },
  };
  const envelopeOverhead = Buffer.byteLength(JSON.stringify({
    format: 'stageforge-loose-bundle', version: 2, show, assets: [entry],
  })) - Buffer.byteLength(JSON.stringify(show));
  const boundary = showWithSizedTake(show, MAX_SHOW_JSON_BYTES - envelopeOverhead);
  const serialized = serializeLooseShow(boundary, [entry]);
  assert.equal(Buffer.byteLength(serialized), MAX_SHOW_JSON_BYTES);
  assert.deepEqual(parseLooseShow(serialized).entries, [entry]);
  const oversized = showWithSizedTake(show, MAX_SHOW_JSON_BYTES - envelopeOverhead + 1);
  assert.throws(() => serializeLooseShow(oversized, [entry]), /32 MiB JSON limit/);
});

test('bundle manifest sizing and final encoded metadata use the same compact representation', async () => {
  const sha256 = 'b'.repeat(64);
  const entry = {
    id: '0000', role: 'reference-dxf', path: `assets/${sha256}`, name: '幕'.repeat(255), mime: '',
    sha256, bytes: 1, required: false,
    provenance: {
      source: '幕'.repeat(128), importedAt: '2026-01-01T00:00:00Z',
      originalName: '幕'.repeat(512), originNote: '幕'.repeat(1024),
    },
  };
  const rowSize = Buffer.byteLength(JSON.stringify(entry)) + 1;
  const count = Math.floor((MAX_SHOW_JSON_BYTES - 4096) / rowSize);
  const entries = Array.from({ length: count + 2 }, (_, i) => ({ ...entry, id: String(i).padStart(4, '0') }));
  const { assets } = await relinkBundleAssets(entries, []);
  const archive = await bytes(await createShowBundle(show, media, assets.slice(0, count)));
  const manifest = unzipSync(archive)['manifest.json'];
  assert.ok(manifest.length <= MAX_SHOW_JSON_BYTES);
  assert.equal(strFromU8(manifest).includes('\n'), false);
  assert.equal((await openShowBundle(archive)).assets.length, count);
  await assert.rejects(createShowBundle(show, media, assets), /manifest\.json exceeds the 32 MiB JSON limit/);
});

test('portable bundle indexes secondary-only media and preserves original bytes and wall controls', async () => {
  assert.deepEqual(refs.sort(), ['video:amber-clouds.mp4','video:blue-raster.mp4','video:guest-surface.mp4']);
  const archive = await bytes(await createShowBundle(show, media));
  const unpacked = unzipSync(archive);
  const manifest = JSON.parse(strFromU8(unpacked['manifest.json']));
  assert.equal(manifest.media.length, 3);
  assert.ok(manifest.media.every(x => x.sha256.length === 64 && x.bytes > 0 && x.durationSec === null));
  const reopened = await openShowBundle(archive);
  assert.deepEqual(reopened.show, show);
  for (const {file,kind} of reopened.files) assert.equal(await file.text(), kind + ':' + file.name);
  const missing = new Map(media);
  missing.delete('video:guest-surface.mp4');
  await assert.rejects(createShowBundle(show, missing), /Relink.*guest-surface/);
});

test('incomplete, unexpected and damaged media bundles fail before exposing any media', async () => {
  const contents = unzipSync(await bytes(await createShowBundle(show, media)));
  const file = 'media/video/guest-surface.mp4';
  const changed = new Uint8Array(contents[file]);
  changed[0] ^= 1;
  await assert.rejects(openShowBundle(zipSync({...contents, [file]: changed})), /integrity.*guest-surface/);
  const missing = {...contents};
  delete missing[file];
  await assert.rejects(openShowBundle(zipSync(missing)), /integrity.*guest-surface/);
  await assert.rejects(openShowBundle(zipSync({...contents, 'nested/extra.txt': strToU8('extra')})), /Unexpected path/);
  const manifest = JSON.parse(strFromU8(contents['manifest.json']));
  manifest.media.push(manifest.media[0]);
  await assert.rejects(openShowBundle(zipSync({...contents,'manifest.json': strToU8(JSON.stringify(manifest))})), /repeated media/);
});

test('bundles reopen after re-zipping with folder entries, are byte-reproducible and reject a tampered show.json', async () => {
  const first = await bytes(await createShowBundle(show, media));
  const second = await bytes(await createShowBundle(show, media));
  assert.deepEqual(first, second, 'identical shows produce identical bundles');
  const contents = unzipSync(first);
  const empty = new Uint8Array(0);
  const rezipped = zipSync({ 'media/': empty, 'media/video/': empty, ...contents });
  assert.equal((await openShowBundle(rezipped)).files.length, 3);
  const json = new Uint8Array(contents['show.json']);
  json[json.length - 2] ^= 1;
  await assert.rejects(openShowBundle(zipSync({ ...contents, 'show.json': json })), /integrity.*show\.json/);
  await assert.rejects(openShowBundle(zipSync({ ...contents, 'manifest.json': strToU8('{') })), /manifest is not valid JSON/);
});

test('manifest MIME types that do not match the media kind are dropped', async () => {
  const contents = unzipSync(await bytes(await createShowBundle(show, media)));
  const manifest = JSON.parse(strFromU8(contents['manifest.json']));
  manifest.media[0].mime = 'text/html';
  const reopened = await openShowBundle(zipSync({ ...contents, 'manifest.json': strToU8(JSON.stringify(manifest)) }));
  assert.deepEqual(reopened.files.map(f => f.file.type).sort(), ['', 'video/mp4', 'video/mp4']);
});

test('media names that cannot be packaged fail with the offending name', async () => {
  const named = structuredClone(show);
  named.media.screen = { ...named.media.screen, kind: 'video', name: 'Act 1: open.mp4' };
  const assets = new Map(media);
  assets.set('video:Act 1: open.mp4', { file: new File(['x'], 'Act 1: open.mp4', { type: 'video/mp4' }) });
  await assert.rejects(createShowBundle(named, assets), /"Act 1: open\.mp4" cannot be stored in a bundle/);
});

test('hostile and truncated bundles fail with readable Errors (size caps, STORE mismatch, bad manifest)', async () => {
  const isReadable = (e) => e instanceof Error && !(e instanceof TypeError) && !(e instanceof RangeError);
  const valid = await bytes(await createShowBundle(show, media));
  // Truncated archive must throw a readable Error, never RangeError.
  await assert.rejects(openShowBundle(valid.subarray(0, Math.floor(valid.length / 2))), isReadable);

  // Patch central directory uncompressed size of first entry to > 512 MiB (zip bomb cap).
  const inflatedBomb = new Uint8Array(valid);
  const cdSig = [0x50, 0x4b, 0x01, 0x02];
  let cdOff = -1;
  for (let i = 0; i <= inflatedBomb.length - 46; i++) {
    if (cdSig.every((b, k) => inflatedBomb[i + k] === b)) { cdOff = i; break; }
  }
  assert.ok(cdOff > 0);
  const dv = new DataView(inflatedBomb.buffer);
  dv.setUint32(cdOff + 24, 600 * 1024 * 1024, true); // originalSize > 512 MiB (mismatched STORE size too)
  await assert.rejects(openShowBundle(inflatedBomb), isReadable);

  // Malformed manifest shapes (null media, numeric name, negative duration, unknown kind).
  const contents = unzipSync(valid);
  for (const mutate of [
    (m) => { m.media = null; },
    (m) => { m.media[0].name = 123; },
    (m) => { m.media[0].durationSec = -1; },
    (m) => { m.media[0].kind = 'audio'; },
  ]) {
    const manifest = JSON.parse(strFromU8(contents['manifest.json']));
    mutate(manifest);
    await assert.rejects(openShowBundle(zipSync({ ...contents, 'manifest.json': strToU8(JSON.stringify(manifest)) })), isReadable);
  }
});
