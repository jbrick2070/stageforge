import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { showWithSizedTake } from './support/large-show.mjs';

const compiler = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom', optimizeDeps: { noDiscovery: true } });
after(() => compiler.close());
const { createShowBundle, openShowBundle, parseDocumentJsonAsync, parseImportedShowJson, parseLooseShow, parseLooseShowAsync, relinkBundleAssets, serializeLooseShow, serializeShowJson, serializeShowSave } =
  await compiler.ssrLoadModule('/src/data/showBundle.ts');
const { makeShowFile, makeShowFileAsync, MAX_SHOW_JSON_BYTES, parseShowFile, parseShowFileAsync, referencedFiles, resolveAvMappingMedia } = await compiler.ssrLoadModule('/src/data/showFile.ts');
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

// ---- QA B1: bundle assets are verified on read like on write -------------------------------------
const trajectoryAsset = x => createBundleAsset({
  id: 'encore', role: 'drone-trajectory', name: 'encore.sf-trajectory', mime: 'application/octet-stream', required: false,
  provenance: { source: 'test', importedAt: '2026-01-01T00:00:00.000Z', originalName: 'encore.sf-trajectory' },
}, encodeSfTrajectory(buildSfTrajectory([{ id: 1, originM: [x, 0, 0], segments: [{ t0Ms: 0, durMs: 1000, degree: 0, points: [x, 0, 0] }] }], 1000)));
const spectacleShow = (asset, referenced = true) => makeShowFile(show.rig, show.cues, show.look, show.activeCueId, show.controls,
  show.timeline, show.media, show.stage, show.interchange, show.crowd, show.cameraShots, { spectacle: {
    version: 1, mode: 'preview-only', seed: 1,
    assets: [{ id: 'encore', role: 'drone-trajectory', sha256: asset.entry.sha256, bytes: asset.entry.bytes,
      format: 'sf-trajectory', version: 1, droneCount: 1, durationMs: 1000 }],
    droneGroups: referenced ? [{ id: 'swarm-1', count: 1, source: 'asset', assetId: 'encore', originM: [0, 0, 0],
      yawDeg: 0, scale: 1, minClearanceM: 1, startMs: 0 }] : [],
  } });
const rewriteBundle = (archive, edit) => {
  const zip = unzipSync(archive);
  const manifest = JSON.parse(strFromU8(zip['manifest.json']));
  edit(zip, manifest);
  zip['manifest.json'] = strToU8(JSON.stringify(manifest));
  return zipSync(zip, { level: 0 });
};

test('B1: open verifies drone trajectory role, id, digest and length against the show', async () => {
  const a = await trajectoryAsset(0), b = await trajectoryAsset(8);
  assert.notEqual(a.entry.sha256, b.entry.sha256);
  const file = spectacleShow(a);
  const good = await bytes(await createShowBundle(file, media, [a]));
  const opened = await openShowBundle(good);
  assert.equal(opened.assets[0].entry.sha256, a.entry.sha256);

  // swapped: another valid trajectory with the same id and its own valid manifest entry
  const swapped = rewriteBundle(good, (zip, manifest) => {
    delete zip[a.entry.path]; zip[b.entry.path] = b.data; manifest.assets = [b.entry];
  });
  await assert.rejects(openShowBundle(swapped), /trajectory/i);
  // missing: manifest has no entry for a referenced asset
  await assert.rejects(openShowBundle(rewriteBundle(good, (zip, manifest) => { delete zip[a.entry.path]; manifest.assets = []; })), /trajectory/i);
  // wrong role under the same id
  await assert.rejects(openShowBundle(rewriteBundle(good, (_zip, manifest) => { manifest.assets = [{ ...manifest.assets[0], role: 'gdtf-profile' }]; })));
  // wrong recorded length
  await assert.rejects(openShowBundle(rewriteBundle(good, (_zip, manifest) => { manifest.assets = [{ ...manifest.assets[0], bytes: manifest.assets[0].bytes + 1 }]; })));
});

test('B1: unused inventory is kept, swapped unused inventory is refused, and a valid bundle survives open -> save -> open', async () => {
  const a = await trajectoryAsset(0), b = await trajectoryAsset(8);
  const unused = spectacleShow(a, false);
  const good = await bytes(await createShowBundle(unused, media, [a]));
  assert.equal((await openShowBundle(good)).assets.length, 1);
  await assert.rejects(openShowBundle(rewriteBundle(good, (zip, manifest) => {
    delete zip[a.entry.path]; zip[b.entry.path] = b.data; manifest.assets = [b.entry];
  })), /trajectory/i);

  const file = spectacleShow(a);
  const first = await openShowBundle(await bytes(await createShowBundle(file, media, [a])));
  const resaved = await createShowBundle(first.show, new Map(first.files.map(f => [f.kind + ':' + f.file.name, { file: f.file }])), first.assets);
  const second = await openShowBundle(await bytes(resaved));
  assert.deepEqual(second.show, first.show);
  assert.equal(second.assets[0].entry.sha256, a.entry.sha256);
});

// ---- QA B2: clips referenced only by AV video mappings -------------------------------------------
const mappingStage = (mediaName, sha256) => ({
  ...show.stage, walls: [], screenEvents: [],
  av: { videoMappings: [{ id: 'A2000000-0000-4000-8000-000000000310', label: 'Main Split', source: { mediaName, ...(sha256 ? { sha256 } : {}) },
    receivers: [{ id: 'A2000000-0000-4000-8000-000000000311', wallId: 'main-led' }] }] },
});
const mappingShow = (stage) => makeShowFileAsync(show.rig, [], show.look, null, undefined, undefined, undefined, stage);
const digestOf = async data => [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(v => v.toString(16).padStart(2, '0')).join('');

for (const [kind, name, mime] of [['video', 'intro-loop.mp4', 'video/mp4'], ['image', 'poster.png', 'image/png']]) {
  test(`B2: ${kind === 'image' ? 'an' : 'a'} ${kind} used only by an AV mapping is saved, reopened with identical bytes and no warning`, async () => {
    const file = await mappingShow(mappingStage(name));
    const map = new Map([[kind + ':' + name, { file: new File([`bytes-of-${name}`], name, { type: mime }) }]]);
    const opened = await openShowBundle(await bytes(await createShowBundle(file, map)));
    assert.equal(opened.files.length, 1);
    assert.equal(opened.files[0].kind, kind);
    assert.equal(await opened.files[0].file.text(), `bytes-of-${name}`);
    assert.deepEqual(opened.warnings, []);
  });
}

test('B2: shared references are bundled once, a missing mapping clip blocks the save, and old incomplete bundles open with a warning', async () => {
  const name = 'intro-loop.mp4';
  const stage = { ...mappingStage(name), screenEvents: [{ atMs: 1, target: 'A2000000-0000-4000-8000-000000000310', kind: 'video', name, playing: true, offsetSeconds: 0 }] };
  const file = await mappingShow(stage);
  const map = new Map([['video:' + name, { file: new File(['x'], name, { type: 'video/mp4' }) }]]);
  const opened = await openShowBundle(await bytes(await createShowBundle(file, map)));
  assert.equal(opened.files.length, 1);
  await assert.rejects(createShowBundle(file, new Map()), /Relink these files.*intro-loop\.mp4/);

  const complete = await bytes(await createShowBundle(await mappingShow(mappingStage(name)), map));
  const incomplete = rewriteBundle(complete, (zip, manifest) => { for (const m of manifest.media) delete zip[m.path]; manifest.media = []; });
  const oldStyle = await openShowBundle(incomplete);
  assert.equal(oldStyle.files.length, 0);
  assert.match(oldStyle.warnings.join('\n'), /intro-loop\.mp4.*not included/);
});

test('B2: a repeated identical manifest entry for a mapping-only clip is rejected', async () => {
  const name = 'intro-loop.mp4';
  const map = new Map([['video:' + name, { file: new File(['x'], name, { type: 'video/mp4' }) }]]);
  const complete = await bytes(await createShowBundle(await mappingShow(mappingStage(name)), map));
  const repeated = rewriteBundle(complete, (zip, manifest) => { manifest.media.push({ ...manifest.media[0] }); });
  await assert.rejects(openShowBundle(repeated), /repeated media reference: intro-loop\.mp4/);
});

test('B2: same-name video and image resolve to the video unless a recorded digest picks the image; digests are enforced', async () => {
  const name = 'loop';
  const video = new File(['video-bytes'], name, { type: 'video/mp4' }), image = new File(['image-bytes'], name, { type: 'image/png' });
  const both = new Map([['video:' + name, { file: video }], ['image:' + name, { file: image }]]);
  const state = resolveAvMappingMedia(mappingStage(name), key => both.has(key));
  assert.deepEqual({ resolved: [...state.resolved], missing: state.missing, ambiguous: state.ambiguous },
    { resolved: [[name, 'video:' + name]], missing: [], ambiguous: [name] });
  assert.ok(referencedFiles(undefined, [], undefined, mappingStage(name), () => false).has('video:' + name));

  const plain = await openShowBundle(await bytes(await createShowBundle(await mappingShow(mappingStage(name)), both)));
  assert.deepEqual(plain.files.map(f => f.kind), ['video']);
  const imageDigest = await digestOf(new TextEncoder().encode('image-bytes'));
  const pinned = await openShowBundle(await bytes(await createShowBundle(await mappingShow(mappingStage(name, imageDigest)), both)));
  assert.deepEqual(pinned.files.map(f => f.kind), ['image']);
  await assert.rejects(createShowBundle(await mappingShow(mappingStage(name, 'a'.repeat(64))), both), /does not match/);
});

// ---- QA B4: one JSON.parse per document open -------------------------------------------------------
function countParses(run) {
  const real = JSON.parse; let count = 0;
  JSON.parse = (text, ...rest) => { if (typeof text === 'string' && text.length > 4096) count++; return real(text, ...rest); };
  const finish = () => { JSON.parse = real; return count; };
  try { const result = run(); return result instanceof Promise ? result.then(finish, error => { finish(); throw error; }) : finish(); }
  catch (error) { finish(); throw error; }
}

test('B4: plain shows, loose shows and rigs are parsed once (rigs twice via the rig validator)', async () => {
  const plain = JSON.stringify(show);
  assert.equal(await countParses(async () => { assert.equal((await parseDocumentJsonAsync(plain)).kind, 'show'); }), 1);
  assert.equal(countParses(() => parseImportedShowJson(plain)), 1);
  assert.equal(countParses(() => parseShowFile(plain)), 1);
  assert.equal(await countParses(() => parseShowFileAsync(plain)), 1);
  const loose = JSON.stringify({ format: 'stageforge-loose-bundle', version: 2, show, assets: [] });
  assert.equal(await countParses(async () => { const r = await parseDocumentJsonAsync(loose); assert.equal(r.kind, 'loose'); }), 1);
  assert.equal(await countParses(() => parseLooseShowAsync(loose)), 1);
  const rig = JSON.stringify(show.rig);
  assert.ok(await countParses(async () => { assert.equal((await parseDocumentJsonAsync(rig)).kind, 'rig'); }) <= 2);
  await assert.rejects(parseDocumentJsonAsync('{'), /Choose a valid StageForge JSON file/);
  await assert.rejects(parseDocumentJsonAsync('\uFEFF{"format":"stageforge-show","version":999}'), /version/);
});

test('B4: the 32 MiB limit is enforced once on UTF-8 bytes, on both sides of the boundary', async () => {
  const atLimit = JSON.stringify(showWithSizedTake(show, MAX_SHOW_JSON_BYTES));
  assert.equal(new TextEncoder().encode(atLimit).length, MAX_SHOW_JSON_BYTES);
  assert.equal((await parseDocumentJsonAsync('\uFEFF' + atLimit)).kind, 'show');
  const over = JSON.stringify(showWithSizedTake(show, MAX_SHOW_JSON_BYTES + 1));
  await assert.rejects(parseDocumentJsonAsync(over), /32 MiB/);
  assert.throws(() => parseImportedShowJson(over), /32 MiB/);
  assert.throws(() => parseShowFile(over), /32 MiB/);
  await assert.rejects(parseLooseShowAsync(over), /32 MiB/);
});

test('B4: a 16 MiB show opens with one parse (timing printed for the record)', async () => {
  const text = JSON.stringify(showWithSizedTake(show, 16 * 1024 * 1024));
  await parseShowFileAsync(text); // warm schemas
  const time = run => { const t = performance.now(); run(); return performance.now() - t; };
  const once = time(() => parseShowFile(text));
  const parses = countParses(() => parseShowFile(text));
  console.log(`B4 16 MiB parseShowFile: ${once.toFixed(0)} ms, top-level parses: ${parses}`);
  assert.equal(parses, 1);
});

// ---- QA B3: designer-local overlay for AV clips picked in a draft ----------------------------------
test('B3: draft clip picks stay in the overlay; only mapping-referenced names reach the live bindings on Apply', async () => {
  const { AvDraftMedia } = await compiler.ssrLoadModule('/src/data/avDraftMedia.ts');
  const live = new Map([['video:main.mp4', { file: new File(['live-main'], 'main.mp4', { type: 'video/mp4' }) }]]);
  const liveOptions = [{ kind: 'video', name: 'main.mp4' }];
  const overlay = new AvDraftMedia();
  const pick = new File(['different-bytes'], 'main.mp4', { type: 'video/mp4' });
  overlay.register('video', pick);
  overlay.register('image', new File(['unused'], 'unused.png', { type: 'image/png' }));
  // picking never touches the live binding
  assert.equal(await live.get('video:main.mp4').file.text(), 'live-main');
  assert.deepEqual(overlay.options(liveOptions).map(o => o.kind + ':' + o.name).sort(), ['image:unused.png', 'video:main.mp4']);

  // two mappings sharing one file produce a single applied binding
  const stage = { ...show.stage, av: { videoMappings: ['one', 'two'].map((id, i) => ({
    id: `A2000000-0000-4000-8000-00000000032${i}`, label: id, source: { mediaName: 'main.mp4' }, receivers: [{ id: `A2000000-0000-4000-8000-00000000033${i}`, wallId: 'main-led' }] })) } };
  const applied = overlay.referenced(stage);
  assert.deepEqual(applied.map(entry => entry.file), [pick]);
  // Discard: nothing is registered and the overlay is dropped
  overlay.clear();
  assert.deepEqual(overlay.referenced(stage), []);
  assert.equal(await live.get('video:main.mp4').file.text(), 'live-main');
});
