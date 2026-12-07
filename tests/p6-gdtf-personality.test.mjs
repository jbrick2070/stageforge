import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => server.close());
const load = path => server.ssrLoadModule(`/src/${path}.ts`);
const {
  BUNDLED_GDTF_PROFILES, bundledGdtfProfileArchive, compileBundledGdtfProfile,
  compileGdtfMode, createGdtfReadout, evaluateCompiledGdtfChannels,
} = await load('dmx/gdtfPersonality');
const { GdtfPlayback } = await load('dmx/gdtfPlayback');
const { BundleAssetStore, createBundleAsset, sha256 } = await load('data/bundleAssets');
const { createShowBundle, openShowBundle } = await load('data/showBundle');
const { makeShowFile } = await load('data/showFile');
const { createBlankDesign } = await load('data/stageDesign');
const { INITIAL_SHOW_STATE } = await load('data/showSeed');
const { fixtureInterchangeKey, fixtureScope } = await load('data/dmxPatch');
const { classifyPhysicalGroup, buildPhysicalUniverses, summarizePhysicalDrive, writePhysicalUnitBytes } = await load('dmx/physicalDmx');

const mode = 'Tour full';
const spec = 'tour-wash.gdtf';
const key = fixtureInterchangeKey(fixtureScope('test-truss'), 'test-wash', 0);
const bindings = { [key]: { spec, mode } };
const attributes = ['Dimmer', 'Pan', 'Tilt', 'ColorAdd_R', 'ColorAdd_G', 'ColorAdd_B'];
const readouts = ['dimmer', 'panDeg', 'tiltDeg', 'r', 'g', 'b'];

function channel(attribute, offsets, functions, { geometry = 'Lens', dmxBreak = 1, initial = '' } = {}) {
  return `<DMXChannel DMXBreak="${dmxBreak}" Offset="${offsets}" Geometry="${geometry}" ${initial}>
    <LogicalChannel Attribute="${attribute}">${functions.map(([name, fnAttribute, dmxFrom, physicalFrom, physicalTo, extra = '']) =>
      `<ChannelFunction Name="${name}" Attribute="${fnAttribute}" DMXFrom="${dmxFrom}" Default="${dmxFrom}"
        PhysicalFrom="${physicalFrom}" PhysicalTo="${physicalTo}" ${extra}/>`).join('')}</LogicalChannel>
  </DMXChannel>`;
}

const simple = (attribute, offsets, from, to, options) =>
  channel(attribute, offsets, [[attribute, attribute, offsets.includes(',') ? '0/2' : '0/1', from, to]], options);
function archive(channels, geometry = '<Geometry Name="Base"><Axis Name="Yoke"><Axis Name="Head"><Beam Name="Lens"/></Axis></Axis></Geometry>') {
  return zipSync({ 'description.xml': strToU8(`<GDTF DataVersion="1.2"><FixtureType Name="Tour moving head">
    <AttributeDefinitions><Attributes><Attribute Name="Pan" PhysicalUnit="Angle"/><Attribute Name="Tilt" PhysicalUnit="Radians"/></Attributes></AttributeDefinitions>
    <Geometries>${geometry}</Geometries>
    <DMXModes><DMXMode Name="${mode}" Geometry="Base"><DMXChannels>${channels.join('')}</DMXChannels></DMXMode></DMXModes>
  </FixtureType></GDTF>`) });
}

const standard = archive([
  channel('Dimmer', '1', [['Low', 'Dimmer', '0/1', 0, 0.4], ['High', 'Dimmer', '128/1', 0.6, 1]],
    { initial: 'Default="128/1" InitialFunction="Lens_Dimmer.Dimmer.High"' }),
  simple('Pan', '2,7', 270, -270, { geometry: 'Yoke' }),
  simple('Tilt', '3,8', -Math.PI / 2, Math.PI / 2, { geometry: 'Head' }),
  simple('ColorAdd_R', '9,4', 0, 1),
  simple('ColorAdd_G', '5', 0, 1),
  simple('ColorAdd_B', '6', 0, 1),
]);

function checkReadout(actual, expected) {
  for (const [index, field] of readouts.entries()) {
    assert.ok(Math.abs(actual[field] - expected[index]) < 1e-9, `${field}: ${actual[field]} vs ${expected[index]}`);
  }
}

test('GDTF playback preserves 16-bit byte order, reversed physical endpoints, units, defaults and range boundaries', () => {
  const compiled = compileGdtfMode(standard, mode);
  assert.equal(compiled.status, 'supported');
  assert.equal(compiled.footprint, 9);
  assert.deepEqual(compiled.supportedAttributes, attributes);
  const [dimmer, pan, tilt, red] = compiled.mode.channels;
  assert.equal(dimmer.dmxBreak, 1);
  assert.equal(dimmer.defaultValue, 128);
  assert.equal(dimmer.initialFunction, 'Lens_Dimmer.Dimmer.High');
  assert.deepEqual(dimmer.functions.map(fn => [fn.name, fn.dmxFrom, fn.dmxTo, fn.bytes, fn.default]), [
    ['Low', 0, 127, 1, 0], ['High', 128, 255, 1, 128],
  ]);
  assert.deepEqual(pan.offsets, [2, 7]);
  assert.deepEqual(tilt.offsets, [3, 8]);
  assert.deepEqual(red.offsets, [9, 4]);
  assert.equal(pan.geometry, 'Yoke');
  assert.equal(pan.functions[0].physicalFrom, 270);
  assert.equal(pan.functions[0].physicalTo, -270);
  assert.equal(tilt.functions[0].physicalUnit, 'Radians');

  const frame = new Uint8Array(512);
  const out = createGdtfReadout();
  const base = 100;
  for (const [bytes, expected] of [
    [[0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 270, -90, 0, 0, 0]],
    [[127, 127, 128, 8, 64, 192, 255, 2, 136], [0.4, 270 - 540 * 32767 / 65535, -90 + 180 * 32770 / 65535, 0x8808 / 65535, 64 / 255, 192 / 255]],
    [[128, 127, 128, 8, 64, 192, 255, 2, 136], [0.6, 270 - 540 * 32767 / 65535, -90 + 180 * 32770 / 65535, 0x8808 / 65535, 64 / 255, 192 / 255]],
    [[255, 255, 255, 255, 255, 255, 255, 255, 255], [1, -270, 90, 1, 1, 1]],
  ]) {
    frame.set(bytes, base);
    assert.equal(evaluateCompiledGdtfChannels(compiled, frame, base, out), out);
    checkReadout(out, expected);
  }
});

test('StageForge-owned bundled moving profiles decode known minimum, middle and maximum input offline', () => {
  for (const profile of BUNDLED_GDTF_PROFILES) {
    assert.ok(bundledGdtfProfileArchive(profile.spec)?.length);
    const compiled = compileBundledGdtfProfile(profile.spec, profile.mode);
    assert.equal(compiled.status, 'supported');
    assert.equal(compiled.xmlParseCount, 1);
    assert.equal(compiled.footprint, 8);
    const out = createGdtfReadout();
    for (const level of [0, 128, 255]) {
      const normalized = level / 255;
      const frame = new Uint8Array(8).fill(level);
      evaluateCompiledGdtfChannels(compiled, frame, 0, out);
      checkReadout(out, [normalized, -270 + 540 * normalized, -135 + 270 * normalized, normalized, normalized, normalized]);
    }
  }
});

test('16-bit dimmer decodes descending byte offsets and honors both GDTF boundary encodings', () => {
  const frame = new Uint8Array(7);
  const out = createGdtfReadout();
  for (const [start, rawBoundary] of [['128/1', 0x8080], ['128/1s', 0x8000]]) {
    const compiled = compileGdtfMode(archive([
      channel('Dimmer', '7,2', [['Low', 'Dimmer', '0/1', 0, 0.4], ['High', 'Dimmer', start, 0.6, 1]]),
    ]), mode);
    assert.equal(compiled.status, 'supported');
    assert.deepEqual(compiled.mode.channels[0].offsets, [7, 2]);
    assert.equal(compiled.mode.channels[0].functions[1].dmxFrom, rawBoundary);
    for (const [raw, expected] of [[rawBoundary - 1, 0.4], [rawBoundary, 0.6], [65535, 1]]) {
      frame[6] = raw >>> 8;
      frame[1] = raw & 255;
      evaluateCompiledGdtfChannels(compiled, frame, 0, out);
      assert.ok(Math.abs(out.dimmer - expected) < 1e-9);
    }
  }
});

test('Bundled profiles share one parsed mode across fixtures and resolve an offline digest', async () => {
  const playback = new GdtfPlayback();
  const { spec, mode } = BUNDLED_GDTF_PROFILES[0];
  const second = fixtureInterchangeKey(fixtureScope('test-truss'), 'test-wash', 1);
  const specs = { [key]: { spec, mode }, [second]: { spec: spec.toLowerCase(), mode } };
  const resolved = playback.reconcile(specs);
  assert.equal(resolved.get(key).status, 'supported');
  assert.equal(resolved.get(key).compiled, resolved.get(second).compiled);
  assert.equal(playback.reconcile(specs).get(key).compiled, resolved.get(key).compiled);
  assert.equal(playback.parseCount, 1);
  const expected = await sha256(bundledGdtfProfileArchive(spec));
  for (let retry = 0; retry < 10 && !playback.digest(spec); retry++) await delay(10);
  assert.equal(playback.digest(spec), expected);
});

test('Unsupported dependencies and multiple breaks report exact omissions and clear every readout', () => {
  const blocked = compileGdtfMode(archive([
    channel('Dimmer', '1', [['Linked', 'Dimmer', '0/1', 0, 1, 'ModeMaster="Yoke_Pan.Pan.Pan" ModeFrom="1/1" ModeTo="255/1"']]),
    simple('Pan', '2', -90, 90, { geometry: 'Yoke' }),
    simple('Zoom', '3', 3, 45), simple('Gobo1', '4', 0, 4), simple('Prism1', '1', 0, 1, { dmxBreak: 2 }),
    simple('ColorAdd_G', 'None', 0, 1),
  ]), mode);
  assert.equal(blocked.status, 'fallback');
  assert.deepEqual(blocked.omittedFeatures, ['Gobo1', 'ModeMaster', 'MultiBreak', 'Prism1', 'Virtual', 'Zoom']);
  assert.deepEqual(blocked.supportedAttributes, []);
  assert.match(blocked.reason, /ModeMaster.*MultiBreak/);

  const frame = new Uint8Array(512).fill(255);
  const out = createGdtfReadout();
  evaluateCompiledGdtfChannels(compileGdtfMode(standard, mode), frame, 0, out);
  assert.equal(out.dimmer, 1);
  evaluateCompiledGdtfChannels(blocked, frame, 0, out);
  checkReadout(out, [0, 0, 0, 0, 0, 0]);
  assert.equal(out.activeMask, 0);
});

test('An unsupported function range clears its channel without erasing independently supported attributes', () => {
  const compiled = compileGdtfMode(archive([
    channel('Dimmer', '1', [['Low', 'Dimmer', '0/1', 0, 1], ['Wheel', 'ColorMacro1', '128/1', 0, 1]]),
    simple('ColorAdd_G', '2', 0, 1),
  ]), mode);
  assert.equal(compiled.status, 'partial');
  assert.deepEqual(compiled.omittedFeatures, ['ColorMacro1']);
  const out = createGdtfReadout();
  evaluateCompiledGdtfChannels(compiled, Uint8Array.of(127, 255), 0, out);
  assert.equal(out.dimmer, 1);
  evaluateCompiledGdtfChannels(compiled, Uint8Array.of(128, 255), 0, out);
  assert.equal(out.status, 'partial');
  assert.equal(out.dimmer, 0);
  assert.equal(out.g, 1);
});

test('A selected V2 GDTF resolves from verified bytes and retains distinct missing and corrupt diagnostics', async () => {
  const digest = await sha256(standard);
  const show = makeShowFile(createBlankDesign(), [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, undefined,
    { mvr: { fixtureSpecs: bindings } });
  const profile = await createBundleAsset({
    role: 'gdtf-profile', id: 'tour-wash', name: spec, mime: 'application/zip', required: true,
    provenance: { source: 'fixture test', originalName: spec, importedAt: '2026-01-01T00:00:00.000Z' },
  }, standard);
  const blob = await createShowBundle(show, new Map(), [profile]);
  const packed = new Uint8Array(await blob.arrayBuffer());
  const contents = unzipSync(packed);
  const { path } = profile.entry;
  const corrupt = contents[path].slice();
  corrupt[0] ^= 1;
  const { [path]: removed, ...missing } = contents;
  assert.equal(removed.length, standard.length);
  const store = new BundleAssetStore();
  const playback = new GdtfPlayback();
  for (const [expected, bytes] of [['supported', packed], ['missing', zipSync(missing)], ['corrupt', zipSync({ ...contents, [path]: corrupt })]]) {
    const { assets } = await openShowBundle(bytes);
    const lease = store.retain(assets);
    try {
      const binding = playback.reconcile(bindings, lease).get(key);
      assert.equal(binding.status, expected);
      assert.equal(binding.digest, digest);
      assert.equal(lease.read(profile.entry.role, profile.entry.id) !== undefined, expected === 'supported');
      assert.equal(binding.compiled !== undefined, expected === 'supported');
      if (expected !== 'supported') assert.match(binding.reason, /relink/i);
    } finally {
      lease.release();
    }
  }
  assert.equal(playback.parseCount, 1);
  assert.equal(store.diagnostics().retainedBytes, 0);
});

test('One compile feeds 1,000 frames without parsing XML or allocating a new readout', () => {
  const budget = { remaining: 1024 * 1024, opsRemaining: 200_000, xmlParseCount: 0 };
  const compiled = compileGdtfMode(standard, mode, { budget });
  const frame = new Uint8Array(512).fill(255);
  const out = createGdtfReadout();
  for (let i = 0; i < 2_000; i++) evaluateCompiledGdtfChannels(compiled, frame, 16, out);
  const start = performance.now();
  for (let i = 0; i < 1_000; i++) {
    frame[16] = i & 255;
    evaluateCompiledGdtfChannels(compiled, frame, 16, out);
  }
  assert.ok((performance.now() - start) / 1_000 < 1, 'mean channel evaluation time should be below 1 ms');
  assert.equal(budget.xmlParseCount, 1);
  assert.equal(compiled.xmlParseCount, 1);
  assert.equal(out.panDeg, -270);
  assert.equal(compileGdtfMode(standard, mode, { budget: { remaining: 1 } }).status, 'corrupt');
});

test('An imported personality keeps a verified 1-Ch PAR entirely off every physical universe', () => {
  const clone = { id: 'test-wash', type: 'wash', modelName: 'ETC ColorSource PAR', count: 1,
    catalogId: 'etc-colorsource-par', dmxMode: '1-Ch', dmxChannels: 1, dmxUniverse: 1, dmxStartChannel: 19 };
  const rig = { ...createBlankDesign(), trussPods: [{ id: 'test-truss', name: 'Fixture test', fixtures: [clone] }] };
  const stock = classifyPhysicalGroup(clone);
  assert.equal(stock.status, 'implemented');
  const imported = classifyPhysicalGroup({ ...clone, importedPersonality: true });
  assert.equal(imported.status, 'simulation-only');
  const state = { blackout: false, dimmer: 1, r: 1, g: 1, b: 1 };
  const sim = new Uint8Array(512).fill(255);
  const checked = new Uint8Array(512).fill(255);
  writePhysicalUnitBytes(checked, sim, 19, 1, imported, state);
  assert.equal(checked[18], 0);
  assert.equal(buildPhysicalUniverses(rig, sim, sim, () => state).u1[18], 255);
  const summary = summarizePhysicalDrive(rig, bindings);
  assert.equal(summary.hasImplemented, false);
  assert.equal(summary.simulationOnly[0].classification.status, 'simulation-only');
  const { u1, u2 } = buildPhysicalUniverses(rig, sim, sim, () => state, undefined, undefined, bindings);
  assert.ok(u1.every(byte => byte === 0) && u2.every(byte => byte === 0));
});
