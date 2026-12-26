import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createServer } from 'vite';

/**
 * Wave F1 foundation: room flash governor (FL5), blackout gate (FL4), XR-lite admission (FL3), depth-FX emitter kind
 * (FL15), CSV reader, the lazy authoring API (spectacleEdit), the `drone-trajectory` bundle role, the lazy runtime
 * against a stub host, and that stock presets / demo looks are never mutated by spectacle work.
 */
const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom', optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const THREE = await compiler.ssrLoadModule('three');
const governorMod = await compiler.ssrLoadModule('/src/spectacle/core/roomFlashGovernor.ts');
const gate = await compiler.ssrLoadModule('/src/spectacle/core/blackoutGate.ts');
const xr = await compiler.ssrLoadModule('/src/spectacle/core/xrAdmission.ts');
const runtimeMod = await compiler.ssrLoadModule('/src/spectacle/core/spectacleRuntime.ts');
const preview = await compiler.ssrLoadModule('/src/engine/previewFlash.ts');
const depthFx = await compiler.ssrLoadModule('/src/engine/depthAwareFx.ts');
const csv = await compiler.ssrLoadModule('/src/importers/csvReader.ts');
const edit = await compiler.ssrLoadModule('/src/data/spectacleEdit.ts');
const bundle = await compiler.ssrLoadModule('/src/data/bundleAssets.ts');
const presets = await compiler.ssrLoadModule('/src/data/presets.ts');
const demoLooks = await compiler.ssrLoadModule('/src/data/demoLooks.ts');
const semantics = await compiler.ssrLoadModule('/src/data/spectacleSemantics.ts');
const scheduler = await compiler.ssrLoadModule('/src/spectacle/core/programScheduler.ts');
const takeEdit = await compiler.ssrLoadModule('/src/data/takeEdit.ts');
const showSeed = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const bumpLedger = await compiler.ssrLoadModule('/src/input/bumpLedger.ts');
const verifyMod = await compiler.ssrLoadModule('/src/xr/xrHandoffVerify.ts');
const hostMod = await compiler.ssrLoadModule('/src/engine/spectacleHost.ts');
const panelMod = await compiler.ssrLoadModule('/src/engine/spectaclePanelEngine.ts');

const snapshotExports = (mod) => JSON.stringify(Object.fromEntries(
  Object.entries(mod).filter(([, v]) => typeof v !== 'function').map(([k, v]) => [k, v]),
));
const PRESETS_BEFORE = snapshotExports(presets);
const DEMO_LOOKS_BEFORE = snapshotExports(demoLooks);

// ---------- FL5 room flash governor ----------

test('room governor constants mirror the preview flash constants', () => {
  assert.equal(governorMod.SPECTACLE_EDGE_THRESHOLD, preview.PREVIEW_EDGE_THRESHOLD);
  assert.equal(governorMod.SPECTACLE_REFRACTORY_MS, preview.PREVIEW_REFRACTORY_MS);
  assert.equal(governorMod.SPECTACLE_LIMITED_HOLD_MS, preview.PREVIEW_FLASH_LIMITED_HOLD_MS);
  assert.deepEqual(Object.keys(governorMod.ROOM_FLASH_WEIGHTS).sort(), ['drones', 'fireworks', 'flames', 'waterLights']);
});

function runStrobe(hz, ms, blackoutAt = Infinity) {
  const flash = preview.createPreviewFlashState();
  const gov = new governorMod.RoomFlashGovernor();
  const channels = governorMod.createRoomFlashChannels();
  const rises = [];
  let last = 0;
  for (let t = 0; t <= ms; t += 1000 / 120) {
    flash.clockMs = t;
    flash.budgetClock.clockMs = t;
    governorMod.clearRoomFlashChannels(channels);
    // 300 ms dark lead-in so the governor's first-frame initialisation is not mistaken for an admitted edge.
    const on = t >= 300 && (hz > 0 ? ((t / 1000) * hz) % 1 < 0.5 : true);
    channels.fireworks.r = channels.fireworks.g = channels.fireworks.b = on ? 1 : 0;
    const res = gov.step(flash, channels, t >= blackoutAt);
    if (res.r > last + 0.2) rises.push(t);
    last = res.r;
  }
  return { rises, gov, flash };
}

test('room governor admits steady light, caps a 10 Hz strobe at <= 3 rises/s, and blackout is instant', () => {
  const steady = runStrobe(0, 800);
  assert.equal(steady.rises.length, 1);
  assert.ok(steady.gov.result.gain > 0.99);

  const strobe = runStrobe(10, 2300);
  for (let i = 0; i < strobe.rises.length; i++) {
    const inWindow = strobe.rises.filter((t) => t >= strobe.rises[i] && t < strobe.rises[i] + 1000);
    assert.ok(inWindow.length <= 3, `${inWindow.length} rises within 1 s`);
  }
  assert.ok(strobe.rises.length >= 2, 'a strobe still produces admitted flashes');

  const dark = runStrobe(0, 700, 500);
  assert.equal(dark.gov.result.gain, 0);
  assert.equal(dark.gov.result.r, 0);
});

test('room governor shares the preview budget clock: a fixture rise blocks a spectacle rise inside the refractory', () => {
  const flash = preview.createPreviewFlashState();
  const color = new THREE.Color(1, 1, 1);
  const out = new THREE.Color();
  // Fixture unit rises at t = 0 on the shared clock.
  flash.clockMs = flash.budgetClock.clockMs = 0;
  // Trailing `useSharedClock = true`: what StageEngine passes while a spectacle is active.
  preview.stepPreviewFixtureUnit(flash, 'sharedA', true, false, 0, color, out, true);
  flash.clockMs = flash.budgetClock.clockMs = 10;
  const delivered = preview.stepPreviewFixtureUnit(flash, 'sharedA', true, false, 1, color, out, true);
  assert.ok(delivered > 0, 'fixture rise admitted');
  const gov = new governorMod.RoomFlashGovernor();
  const channels = governorMod.createRoomFlashChannels();
  channels.flames.r = channels.flames.g = channels.flames.b = 1;
  flash.clockMs = flash.budgetClock.clockMs = 100; // inside the 380 ms refractory
  const res = gov.step(flash, channels, false);
  assert.ok(res.gain < 1, `spectacle rise held back on the shared clock (gain ${res.gain})`);
});

test('room governor prewarm is deterministic and snapshot/restore round-trips', () => {
  const a = new governorMod.RoomFlashGovernor();
  const b = new governorMod.RoomFlashGovernor();
  const sample = (t, ch) => { ch.drones.r = ((t / 1000) * 6) % 1 < 0.5 ? 1 : 0; };
  assert.equal(a.prewarm(120, 1000 / 60, sample), 120);
  b.prewarm(120, 1000 / 60, sample);
  assert.deepEqual(a.snapshot(), b.snapshot());
  const snap = a.snapshot();
  a.reset();
  a.restore(snap);
  assert.deepEqual(a.snapshot(), snap);
});

// ---------- FL4 blackout gate ----------

test('blackout gate closes on blackout, dark opening or a closed master and hides markers the same frame', () => {
  assert.equal(gate.isSpectacleBlackedOut(true, false, 1), true);
  assert.equal(gate.isSpectacleBlackedOut(false, true, 1), true);
  assert.equal(gate.isSpectacleBlackedOut(false, false, 0.0005), true);
  assert.equal(gate.isSpectacleBlackedOut(false, false, Number.NaN), true);
  assert.equal(gate.isSpectacleBlackedOut(false, false, 0.5), false);
  let zeroed = 0;
  const groups = [{ group: { visible: true }, zeroEmission: () => zeroed++ }, { group: { visible: true } }];
  const markers = { visible: true };
  assert.equal(gate.enforceSpectacleBlackout(true, groups, markers, true), true);
  assert.deepEqual(groups.map((g) => g.group.visible), [false, false]);
  assert.equal(markers.visible, false);
  assert.equal(zeroed, 1);
  gate.enforceSpectacleBlackout(false, groups, markers, false);
  assert.deepEqual(groups.map((g) => g.group.visible), [true, true]);
  assert.equal(markers.visible, false, 'markers stay hidden where not allowed (XR / offline)');
  gate.enforceSpectacleBlackout(false, groups, markers, true);
  assert.equal(markers.visible, true);
});

// ---------- FL3 XR-lite admission ----------

test('XR-lite admission matches the wave-f-xr-baseline headroom and steps down fast / up slowly', () => {
  const receipt = JSON.parse(readFileSync(new URL('../docs/receipts/wave-f-xr-baseline.json', import.meta.url), 'utf8'));
  assert.deepEqual(
    [xr.XR_SPECTACLE_BUDGET.drawCalls, xr.XR_SPECTACLE_BUDGET.triangles],
    [receipt.budget.maxCallsPerEye, receipt.budget.maxTrianglesPerEye],
  );
  assert.deepEqual(xr.xrLevelCost(0), { drawCalls: receipt.xrLite.L0.drawCalls, triangles: receipt.xrLite.L0.triangles });
  const tower = receipt.scenes.signalTower;
  const detroit = receipt.scenes.detroit;
  assert.equal(xr.admitXrLevel(tower.peakCallsPerEye, tower.peakTrianglesPerEye), 0);
  assert.equal(xr.admitXrLevel(detroit.peakCallsPerEye, detroit.peakTrianglesPerEye), 0);
  assert.equal(xr.admitXrLevel(receipt.scenes.lagoon.targetMaxCallsPerEye, receipt.scenes.lagoon.targetMaxTrianglesPerEye), 0);
  assert.equal(xr.admitXrLevel(162, 1000), 'suppressed');
  assert.equal(xr.admitXrLevel(100, 419000), 4);

  const guard = new xr.XrAdmissionGuard(0);
  for (let i = 0; i < xr.XR_STEP_DOWN_FRAMES - 1; i++) assert.equal(guard.update(170, 1000), 0);
  assert.equal(guard.update(170, 1000), 1, 'steps leaner after 3 over-budget frames');
  for (let i = 0; i < xr.XR_STEP_UP_FRAMES - 1; i++) assert.equal(guard.update(100, 1000), 1);
  assert.equal(guard.update(100, 1000), 0, 'steps richer only after 120 frames of headroom');

  const picks = xr.selectXrDroneIndices(2048, 300);
  assert.ok(picks.length <= 300 && picks.length > 0);
  assert.equal(picks[0], 0);
  assert.deepEqual([...xr.selectXrDroneIndices(2048, 300)], [...picks], 'deterministic subset');
  assert.equal(xr.selectXrDroneIndices(0, 300).length, 0);
});

// ---------- FL15 depth-FX emitter kind ----------

test('depth-FX emitter kind is opt-in, needs a registered descriptor and both anchors', () => {
  const fade = '/*sf-emitter-fade*/ float emitterFade = 1.0;';
  const frag = `${depthFx.DEPTH_FX_DECL_ANCHOR}\nvoid main() { ${fade} gl_FragColor = vec4(emitterFade); }`;
  const material = new THREE.ShaderMaterial({ fragmentShader: frag, vertexShader: 'void main() { gl_Position = vec4(0.0); }' });
  material.userData.sfDepthFxKind = 'emitter';
  depthFx.registerDepthFxEmitterKind(null);
  assert.equal(depthFx.classifyDepthFxMaterial(material), null, 'no descriptor → not a target');
  const hook = {
    id: 'sf.depthfx.emitter.test',
    cacheKey: 'sf-emitter-test-v1',
    order: 35,
    patch(shader) { shader.fragmentShader = shader.fragmentShader.replace(fade, `${fade} emitterFade *= 0.5;`); },
  };
  depthFx.registerDepthFxEmitterKind({ fadeAnchor: fade, softRangeM: 0.5, hook });
  try {
    assert.equal(depthFx.getDepthFxEmitterKind()?.fadeAnchor, fade);
    assert.equal(depthFx.classifyDepthFxMaterial(material), 'emitter');
    const patched = depthFx.testApplyDepthFxPatch('emitter', frag);
    assert.equal(patched.applied, true);
    assert.ok(patched.fragmentShader.includes('emitterFade *= 0.5'));
    const plain = new THREE.ShaderMaterial({ fragmentShader: frag });
    assert.notEqual(depthFx.classifyDepthFxMaterial(plain), 'emitter', 'emitter is opt-in via userData');
    const noAnchor = new THREE.ShaderMaterial({ fragmentShader: `${depthFx.DEPTH_FX_DECL_ANCHOR}\nvoid main() {}` });
    noAnchor.userData.sfDepthFxKind = 'emitter';
    assert.equal(depthFx.classifyDepthFxMaterial(noAnchor), null, 'fade anchor required');
  } finally {
    depthFx.registerDepthFxEmitterKind(null);
  }
});

// ---------- CSV reader ----------

test('CSV reader: RFC 4180 quoting, BOM streams, formula stripping, strict numbers and hostile input rejection', async () => {
  assert.equal(csv.CSV_READER_SENTINEL, 'stageforge.import.csv.v1');
  const table = csv.parseCsvText('id,x,label\r\n1,2.5,"a, ""quoted"" cell"\n2,-3e2,=SUM(A1)\n');
  assert.deepEqual(table.headers, ['id', 'x', 'label']);
  assert.equal(table.rows.length, 2);
  assert.equal(table.get(table.rows[0], 'label'), 'a, "quoted" cell');
  assert.equal(table.get(table.rows[1], 'label'), 'SUM(A1)');
  assert.equal(table.get(table.rows[0], 'missing'), undefined);
  assert.ok(table.index instanceof Map);
  assert.equal(csv.parseFiniteNumber('-3e2'), -300);
  for (const bad of ['0x10', 'Infinity', '', ' ', '1.2.3', '12abc', 'NaN']) assert.equal(csv.parseFiniteNumber(bad), null, bad);

  const enc = new TextEncoder();
  const bytes = enc.encode('﻿a;b\n1;2\n');
  const chunks = [bytes.slice(0, 2), bytes.slice(2, 5), bytes.slice(5)];
  const streamed = await csv.parseCsvStream(chunks, { delimiter: ';' });
  assert.deepEqual(streamed.headers, ['a', 'b']);
  assert.deepEqual(streamed.rows, [['1', '2']]);

  await assert.rejects(() => csv.parseCsvStream([new Uint8Array([0xfe, 0xff, 0, 0x61])]), csv.CsvFormatError);
  assert.throws(() => csv.parseCsvText('a,b\n1,\u00002\n'), csv.CsvFormatError);
  assert.throws(() => csv.parseCsvText('a\n"unterminated\n'), csv.CsvFormatError);
  assert.throws(() => csv.parseCsvText('a\n1\n2\n3\n', { maxRows: 2 }), csv.CsvFormatError);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => csv.parseCsvStream(['a\n1\n'], { signal: controller.signal }));
});

// ---------- spectacleEdit (lazy authoring API) ----------

test('spectacleEdit: deterministic placement, caps, duplicate, transform and delete that cleans every reference', () => {
  assert.equal(edit.SPECTACLE_EDIT_SENTINEL, 'stageforge.spectacle.edit.v1');
  assert.deepEqual(
    [edit.SPECTACLE_FIXTURE_CAPS.flames, edit.SPECTACLE_FIXTURE_CAPS.fountains, edit.SPECTACLE_FIXTURE_CAPS.waterLights,
      edit.SPECTACLE_FIXTURE_CAPS.racks, edit.SPECTACLE_FIXTURE_CAPS.drones],
    [64, 96, 32, 64, 2048],
  );
  const build = () => {
    let doc = edit.createEmptySpectacle(3);
    doc = edit.addFlameRow(doc, 3, 6, 2, 0).doc;
    doc = edit.addFountainFixture(doc, 'arc', [0, 0, 5]).doc;
    const light = edit.addWaterLightFixture(doc, [0, -0.2, 5]);
    doc = light.doc;
    doc = edit.updateSpectacleFixture(doc, { kind: 'fountain', id: doc.fountains[0].id }, { waterLightIds: [light.refs[0].id] });
    return { doc, lightRef: light.refs[0] };
  };
  const a = build();
  const b = build();
  assert.deepEqual(a.doc, b.doc, 'ids and labels are deterministic');
  assert.deepEqual(a.doc.flames.map((f) => f.id), ['flame-1', 'flame-2', 'flame-3']);

  const dup = edit.duplicateSpectacleFixture(a.doc, { kind: 'flame', id: 'flame-2' });
  assert.equal(dup.doc.flames.length, 4);
  assert.notEqual(dup.refs[0].id, 'flame-2');
  const moved = edit.transformSpectacleFixture(dup.doc, dup.refs[0], [5, 0, 1], 45);
  const movedFlame = moved.flames.find((f) => f.id === dup.refs[0].id);
  assert.deepEqual(movedFlame.positionM, [5, 0, 1]);
  assert.equal(movedFlame.yawDeg, 45);

  const withProgram = edit.upsertSpectacleProgram(moved, {
    id: 'program-1', durationMs: 5000,
    flameTracks: [{ flameId: 'flame-2', keys: [{ atMs: 0, level: 0 }, { atMs: 1000, level: 1 }] }],
  });
  const deleted = edit.deleteSpectacleFixture(withProgram, { kind: 'flame', id: 'flame-2' });
  assert.equal(deleted.flames.some((f) => f.id === 'flame-2'), false);
  assert.equal(deleted.programs[0].flameTracks, undefined, 'dangling flame track removed');
  const noLight = edit.deleteSpectacleFixture(a.doc, a.lightRef);
  assert.equal(noLight.fountains[0].waterLightIds, undefined, 'fountain light link removed');

  let capped = edit.createEmptySpectacle(1);
  capped = edit.addFlameRow(capped, 64, 60, 0, 0).doc;
  assert.throws(() => edit.addFlameFixture(capped, 'projector', [0, 0, 0]), /64|limit/i);
  assert.equal(edit.addDroneGroup(edit.createEmptySpectacle(1), [0, 40, 0], 5000).doc.droneGroups[0].count, 2048, 'count clamps to the cap');
  const full = edit.addDroneGroup(edit.createEmptySpectacle(1), [0, 40, 0], 2048).doc;
  assert.throws(() => edit.addDroneGroup(full, [10, 40, 0], 1), /2048|limit|drone/i, 'total drones across groups capped');
});

test('spectacleEdit: cue and take bindings insert, update and remove binding-only events', () => {
  let doc = edit.upsertSpectacleProgram(edit.createEmptySpectacle(1), { id: 'program-1', durationMs: 4000 });
  doc = edit.upsertSpectacleProgram(doc, { id: edit.nextSpectacleProgramId(doc), durationMs: 2000 });
  assert.deepEqual(doc.programs.map((p) => p.id), ['program-1', 'program-2']);
  const cues = [{ id: 'c1', name: 'One', state: {} }, { id: 'c2', name: 'Two', state: {} }];
  const bound = edit.bindProgramToCue(cues, 'c2', 'program-1', 'start', 100);
  assert.deepEqual(bound[1].spectacle, { starts: [{ programId: 'program-1', offsetMs: 100 }] });
  assert.equal(bound[0].spectacle, undefined);
  assert.equal(edit.bindProgramToCue(bound, 'c2', 'program-1', 'remove')[1].spectacle, undefined);

  const timeline = { durationMs: 10000, events: [{ atMs: 0, cueId: 'c1' }, { atMs: 5000, cueId: 'c2' }] };
  const inserted = edit.bindProgramToTimelineEvent(timeline, 2500, 'program-2', 'start');
  assert.deepEqual(inserted.events.map((e) => e.atMs), [0, 2500, 5000]);
  const removed = edit.bindProgramToTimelineEvent(inserted, 2500, 'program-2', 'remove');
  assert.deepEqual(removed.events.map((e) => e.atMs), [0, 5000], 'binding-only event removed when emptied');
  const onCueEvent = edit.bindProgramToTimelineEvent(timeline, 5000, 'program-1', 'stop');
  assert.deepEqual(onCueEvent.events[1], { atMs: 5000, cueId: 'c2', spectacle: { stops: ['program-1'] } });
  assert.deepEqual(edit.removeProgramFromTimeline(onCueEvent, 'program-1').events[1], { atMs: 5000, cueId: 'c2' });
  assert.equal(edit.removeProgramFromCues(bound, 'program-1')[1].spectacle, undefined);
});

// ---------- bundle role ----------

test('bundle manifests accept the drone-trajectory asset role', () => {
  const entry = {
    id: 'traj-1', name: 'finale.csv', role: 'drone-trajectory', path: `assets/${'a'.repeat(64)}`, mime: 'text/csv',
    bytes: 128, sha256: 'a'.repeat(64), required: true,
    provenance: { source: 'import', importedAt: '2026-12-07T00:00:00.000Z', originalName: 'finale.csv' },
  };
  const [parsed] = bundle.parseBundleAssetEntries([entry]);
  assert.equal(parsed.role, 'drone-trajectory');
  assert.equal(bundle.bundleAssetKey('drone-trajectory', 'traj-1'), 'drone-trajectory:traj-1');
  assert.throws(() => bundle.parseBundleAssetEntries([{ ...entry, role: 'firing-script' }]));
});

// ---------- lazy runtime against a stub host ----------

function stubHost() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 220);
  return { scene, camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high' };
}

test('spectacle runtime: empty load is inert, markers follow the document, far clip extends and restores', async () => {
  const host = stubHost();
  const runtime = runtimeMod.createSpectacleRuntime(host);
  assert.equal(runtimeMod.SPECTACLE_RUNTIME_SENTINEL, 'stageforge.spectacle.runtime.v1');
  await runtime.prepare(null);
  assert.equal(runtime.isActive(), false);
  runtime.evaluate(0, 1 / 60, false);
  assert.equal(host.camera.far, 220);

  let doc = edit.addFlameRow(edit.createEmptySpectacle(1), 2, 4, 2, 0).doc;
  doc = edit.addFireworkRack(doc, [0, 0, -10]).doc;
  doc = { ...doc, environment: { kind: 'lagoon-night', widthM: 200, depthM: 200, waterLevelM: 0, farClipM: 900 } };
  await runtime.prepare(doc);
  assert.equal(runtime.isActive(), true);
  assert.equal(runtime.getStats().fixtures, 3);
  assert.equal(runtime.getStats().markers, 3);
  assert.equal(host.camera.far, 900);
  host.camera.far = 220; // a camera preset lowers it …
  runtime.evaluate(16, 1 / 60, false);
  assert.equal(host.camera.far, 900, '… and the runtime raises it back');

  runtime.evaluate(32, 1 / 60, true);
  assert.equal(runtime.getStats().markersVisible, false, 'blackout hides markers on the same frame');
  host.spectacleMaster = 0;
  runtime.evaluate(48, 1 / 60, false);
  assert.equal(runtime.getStats().blackedOut, true, 'closed master blacks out');
  host.spectacleMaster = 1;
  runtime.evaluate(64, 1 / 60, false);
  assert.equal(runtime.getStats().markersVisible, true);

  const stub = runtime.registerTestStubEmitter({ rgb: [1, 1, 1], intensity: 1 });
  runtime.evaluate(80, 1 / 60, true);
  const visibleChain = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
  assert.equal(visibleChain(stub.mesh), false, 'stub emitter hidden in blackout');
  runtime.evaluate(96, 1 / 60, false);
  assert.equal(visibleChain(stub.mesh), true, 'stub emitter visible again when the gate opens');
  stub.dispose();

  runtime.dispose();
  assert.equal(host.camera.far, 220, 'dispose restores the venue far clip');
  assert.equal(host.scene.children.length, 0, 'dispose removes the spectacle root');
});

// ---------- QA round 1 fixes ----------


const semanticFail = (doc) => {
  try {
    semantics.validateSpectacleSemantics({ spectacle: doc });
    return null;
  } catch (error) {
    return error.message;
  }
};

test('L1: pattern overrun, empty/duplicate fountain targets, trajectory asset rules, armSlot misuse and slot collisions are rejected', () => {
  let doc = edit.createEmptySpectacle(5);
  doc = edit.addFountainRow(doc, 2, 4, 6, 0).doc;
  doc = edit.addWaterLightFixture(doc, [0, -0.2, 6]).doc;
  doc = edit.addFlameRow(doc, 2, 4, 2, 0).doc;
  const [f1, f2] = doc.fountains.map((f) => f.id);
  const pattern = { id: 'p1', pattern: 'chase', fountainIds: [f1, f2], startMs: 1000, durationMs: 2000, periodMs: 500, level: 1 };
  const withPattern = (p) => ({ ...doc, programs: [{ id: 'program-1', durationMs: 4000, fountainPatterns: [p] }] });
  assert.equal(semanticFail(withPattern(pattern)), null, 'valid pattern passes');
  assert.match(semanticFail(withPattern({ ...pattern, durationMs: 3500 })), /runs past the program duration/);
  assert.match(semanticFail(withPattern({ ...pattern, fountainIds: [] })), /at least one fountain/);
  assert.match(semanticFail(withPattern({ ...pattern, fountainIds: [f1, f1] })), /duplicates another target/);

  const asset = { id: 'traj-1', role: 'drone-trajectory', sha256: 'a'.repeat(64), bytes: 64, format: 'sf-trajectory', version: 1, droneCount: 20, durationMs: 4000 };
  const procedural = { ...edit.addDroneGroup(edit.createEmptySpectacle(5), [0, 40, 0], 20).doc.droneGroups[0], id: 'drones-1' };
  assert.equal(procedural.source, 'procedural');
  const group = (source) => (source === 'asset'
    ? { id: 'drones-1', count: 20, source, assetId: 'traj-1', originM: [0, 40, 0], yawDeg: 0, scale: 1, minClearanceM: 1.5, startMs: 0 }
    : procedural);
  const drones = (source, track, assets = [asset]) => ({
    ...edit.createEmptySpectacle(5), assets, droneGroups: [group(source)],
    programs: [{ id: 'program-1', durationMs: 4000, droneTracks: [{ droneGroupId: 'drones-1', startIndex: 0, count: 10, keys: [], ...track }] }],
  });
  assert.equal(semanticFail(drones('asset', { trajectoryAssetId: 'traj-1' })), null, 'asset-driven track within the asset drone count passes');
  assert.match(semanticFail(drones('asset', { trajectoryAssetId: 'missing' })), /does not identify a drone-trajectory asset/);
  assert.match(semanticFail(drones('procedural', { trajectoryAssetId: 'traj-1' })), /only allowed on asset-driven drone groups/);
  const small = { ...asset, id: 'traj-small', droneCount: 5 };
  assert.match(semanticFail(drones('asset', { trajectoryAssetId: 'traj-small' }, [asset, small])), /droneTracks\[0\]\.count exceeds the trajectory asset drone count/);

  const light = doc.waterLights[0].id;
  const flame = doc.flames[0].id;
  const binding = (over) => ({ id: 'b1', parameter: 'fountainHeight', targetId: f1, universe: 1, slot: 10, threshold: 0.5, hysteresis: 0.1, ...over });
  const withBindings = (...previewBindings) => ({ ...doc, previewBindings });
  assert.equal(semanticFail(withBindings(binding(), binding({ id: 'b2', parameter: 'flameFire', targetId: flame, slot: 1, armSlot: 2 }))), null);
  assert.match(semanticFail(withBindings(binding({ armSlot: 11 }))), /only allowed on flameFire/);
  assert.match(semanticFail(withBindings(binding(), binding({ id: 'b2', targetId: f2 }))), /collides with preview binding "b1"/, 'same universe/slot');
  assert.match(
    semanticFail(withBindings(binding({ parameter: 'waterLightRgbw', targetId: light, slot: 20 }), binding({ id: 'b2', targetId: f2, slot: 23 }))),
    /collides/, 'RGBW owns four consecutive slots',
  );
  assert.match(
    semanticFail(withBindings(binding({ id: 'b2', parameter: 'flameFire', targetId: flame, slot: 1, armSlot: 10 }), binding())),
    /collides/, 'armSlot is occupied too',
  );
  assert.equal(semanticFail(withBindings(binding(), binding({ id: 'b2', targetId: f2, universe: 2 }))), null, 'other universe is free');
});

test('M8: take trim carries still-running spectacle starts into the new Event 0 (stops and durations respected)', () => {
  const events = [
    { atMs: 0, spectacle: { starts: [{ programId: 'long', offsetMs: 0 }, { programId: 'short', offsetMs: 0 }] } },
    { atMs: 1000, spectacle: { starts: [{ programId: 'stopped', offsetMs: 500 }] } },
    { atMs: 2000, spectacle: { stops: ['stopped'] } },
    { atMs: 2500, spectacle: { starts: [{ programId: 'seeked', offsetMs: 1000 }] } },
    { atMs: 6000, spectacle: { starts: [{ programId: 'later', offsetMs: 0 }] } },
  ];
  const programs = [
    { id: 'long', durationMs: 10000 }, { id: 'short', durationMs: 2000 }, { id: 'stopped', durationMs: 10000 },
    { id: 'seeked', durationMs: 10000 }, { id: 'later', durationMs: 10000 },
  ];
  assert.deepEqual(semantics.carrySpectacleStartsAcrossTrim(events, 3000, programs), {
    starts: [{ programId: 'long', offsetMs: 3000 }, { programId: 'seeked', offsetMs: 1500 }],
  });
  assert.equal(semantics.carrySpectacleStartsAcrossTrim(events, 3000, []), undefined, 'deleted programs are not carried');

  const base = {
    look: structuredClone(showSeed.INITIAL_SHOW_STATE), cueId: null, camera: 'foh', volume: 0.72, bump: { ...bumpLedger.EMPTY_BUMP_STATE },
    music: { kind: 'none', name: '', playing: false }, screen: { target: 'main-led', kind: 'none', name: '', playing: false },
  };
  const timeline = { durationMs: 10000, events: [{ atMs: 0, look: structuredClone(showSeed.INITIAL_SHOW_STATE), ...events[0] }, ...events.slice(1)] };
  const trimmed = takeEdit.trimTake(timeline, 3000, 9000, base, [], programs);
  assert.deepEqual(trimmed.timeline.events[0].spectacle, {
    starts: [{ programId: 'long', offsetMs: 3000 }, { programId: 'seeked', offsetMs: 1500 }],
  });
  assert.deepEqual(trimmed.timeline.events.find((e) => e.atMs === 3000)?.spectacle, { starts: [{ programId: 'later', offsetMs: 0 }] });

  // N1 property test: cue-started programs (still running, stopped before cut, or already finished before cut)
  // must produce identical resolveActivePrograms schedules before and after trim across a full time sweep.
  const cueStartedCues = [
    {
      id: 'cue-open',
      name: 'Open',
      state: structuredClone(showSeed.INITIAL_SHOW_STATE),
      spectacle: {
        starts: [
          { programId: 'cue-long', offsetMs: 0 },
          { programId: 'cue-stopped', offsetMs: 0 },
          { programId: 'cue-short', offsetMs: 0 },
        ],
      },
    },
  ];
  const cuePrograms = [
    { id: 'cue-long', durationMs: 10000 },
    { id: 'cue-stopped', durationMs: 10000 },
    { id: 'cue-short', durationMs: 2000 },
    { id: 'ev-mid', durationMs: 8000 },
    { id: 'ev-later', durationMs: 4000 },
  ];
  const cueTimeline = {
    durationMs: 12000,
    events: [
      { atMs: 0, look: structuredClone(showSeed.INITIAL_SHOW_STATE), cueId: 'cue-open' },
      { atMs: 1500, spectacle: { stops: ['cue-stopped'], starts: [{ programId: 'ev-mid', offsetMs: 500 }] } },
      { atMs: 5500, spectacle: { starts: [{ programId: 'ev-later', offsetMs: 0 }] } },
      { atMs: 7000, spectacle: { stops: ['ev-mid'] } },
    ],
  };
  const cutMs = 3000;
  const trimmedCue = takeEdit.trimTake(cueTimeline, cutMs, 11000, base, cueStartedCues, cuePrograms);
  assert.equal(trimmedCue.timeline.events[0].cueId, 'cue-open');
  assert.deepEqual(trimmedCue.timeline.events[0].spectacle, {
    stops: ['cue-stopped', 'cue-short'],
    starts: [
      { programId: 'cue-long', offsetMs: 3000 },
      { programId: 'ev-mid', offsetMs: 2000 },
    ],
  });
  const normalizeActive = (list) => list.map(({ programId, programMs }) => ({ programId, programMs }));
  for (let x = 0; x <= 8000; x += 250) {
    assert.deepEqual(
      normalizeActive(scheduler.resolveActivePrograms(x, trimmedCue.timeline, cueStartedCues, cuePrograms)),
      normalizeActive(scheduler.resolveActivePrograms(cutMs + x, cueTimeline, cueStartedCues, cuePrograms)),
      `trimmed schedule matches original at offset x=${x}ms`,
    );
  }
});

test('H5 + L4: binding on a blank take creates a minimal valid timeline; the sequencer lists, unbinds and never leaves bare events', () => {
  const snapshot = {
    look: structuredClone(showSeed.INITIAL_SHOW_STATE), cueId: null, camera: 'foh', volume: 0.72,
    bump: { ...bumpLedger.EMPTY_BUMP_STATE }, music: { kind: 'none', name: '', playing: false },
    screen: { target: 'main-led', kind: 'none', name: '', playing: false }, cueModified: true,
  };
  assert.throws(() => edit.bindProgramToTimelineEvent(undefined, 5000, 'program-1', 'start'), /desk look/);
  const created = edit.bindProgramToTimelineEvent(undefined, 5000, 'program-1', 'start', snapshot, 90000);
  assert.equal(created.durationMs, 95000, 'max(atMs + program duration, 60 s)');
  assert.deepEqual(created.events.map((e) => e.atMs), [0, 5000]);
  assert.equal('cueModified' in created.events[0], false);
  assert.deepEqual(created.events[0].look, snapshot.look);
  assert.deepEqual(created.events[1], { atMs: 5000, spectacle: { starts: [{ programId: 'program-1', offsetMs: 0 }] } });
  const blank = edit.bindProgramToTimelineEvent({ durationMs: 0, events: [] }, 0, 'program-1', 'start', snapshot, 4000);
  assert.equal(blank.durationMs, edit.SPECTACLE_SEQUENCER_MIN_DURATION_MS);
  assert.deepEqual(blank.events.length, 1, 'binding at 0 lands on the seeded Event 0');
  assert.deepEqual(blank.events[0].spectacle, { starts: [{ programId: 'program-1', offsetMs: 0 }] });

  const extended = edit.bindProgramToTimelineEvent({ durationMs: 10000, events: created.events }, 8000, 'program-2', 'start', undefined, 7000);
  assert.equal(extended.durationMs, 15000, 'starting a program extends the take so it can finish');
  const withStop = edit.bindProgramToTimelineEvent(extended, 12000, 'program-1', 'stop');
  assert.deepEqual(edit.listTimelineSpectacleBindings(withStop), [
    { atMs: 5000, starts: [{ programId: 'program-1', offsetMs: 0 }], stops: [] },
    { atMs: 8000, starts: [{ programId: 'program-2', offsetMs: 0 }], stops: [] },
    { atMs: 12000, starts: [], stops: ['program-1'] },
  ]);
  const unbound = edit.unbindTimelineSpectacleAt(withStop, 8000);
  assert.deepEqual(unbound.events.map((e) => e.atMs), [0, 5000, 12000], 'binding-only event dropped');
  assert.ok(unbound.events.every((e) => Object.keys(e).length >= 2), 'no bare { atMs } events');
  const pruned = edit.removeProgramFromTimeline(withStop, 'program-1');
  assert.deepEqual(pruned.events.map((e) => e.atMs), [0, 8000]);
  assert.ok(pruned.events.every((e) => Object.keys(e).length >= 2));
  const onlyBound = edit.removeProgramFromTimeline({ durationMs: 1000, events: [{ atMs: 0, spectacle: { stops: ['x'] } }] }, 'x');
  assert.deepEqual(onlyBound.events, [], 'a sole bare Event 0 is dropped (valid empty recording)');
  const keptZero = edit.removeProgramFromTimeline({ durationMs: 1000, events: [{ atMs: 0, spectacle: { stops: ['x'] } }, { atMs: 500, camera: 'foh' }] }, 'x');
  assert.deepEqual(keptZero.events[0], { atMs: 0 }, 'Event 0 of a multi-event take is kept for the show-file initial snapshot');
  assert.deepEqual([edit.formatSequencerTime(0), edit.formatSequencerTime(65_000), edit.formatSequencerTime(5_250)], ['00:00', '01:05', '00:05.2']);
});

test('L7: resolveActivePrograms applies cue then event bindings, stops before starts, offsets and durations', () => {
  const cues = [{ id: 'c1', name: 'One', state: {}, spectacle: { starts: [{ programId: 'cueProg', offsetMs: 0 }] } }];
  const timeline = {
    durationMs: 20000,
    events: [
      { atMs: 0, cueId: 'c1' },
      { atMs: 1000, spectacle: { starts: [{ programId: 'a', offsetMs: 500 }] } },
      { atMs: 4000, spectacle: { stops: ['a'], starts: [{ programId: 'a', offsetMs: 0 }] } },
      { atMs: 6000, cueId: 'c1', spectacle: { stops: ['cueProg'] } },
    ],
  };
  const programs = [{ id: 'cueProg', durationMs: 5000 }, { id: 'a', durationMs: 10000 }];
  assert.deepEqual(scheduler.resolveActivePrograms(2000, timeline, cues, programs), [
    { programId: 'cueProg', startedAtMs: 0, programMs: 2000 },
    { programId: 'a', startedAtMs: 1000, programMs: 1500 },
  ]);
  assert.deepEqual(scheduler.resolveActivePrograms(5500, timeline, cues, programs), [
    { programId: 'a', startedAtMs: 4000, programMs: 1500 },
  ], 'cueProg ended after 5 s; the 4 s stop+start restarted a');
  assert.deepEqual(scheduler.resolveActivePrograms(6000, timeline, cues, programs).map((p) => p.programId), ['a'], 'event stop applies after the cue start at the same event');
  assert.deepEqual(scheduler.resolveActivePrograms(500, timeline, [], programs), [], 'no cue bindings → nothing yet');
  assert.deepEqual(scheduler.resolveActivePrograms(Number.NaN, timeline, cues, programs), []);
  assert.deepEqual(scheduler.resolveActivePrograms(2000, timeline, cues, [{ id: 'a', durationMs: 10000 }]).map((p) => p.programId), ['a'], 'unknown programs ignored');
  assert.deepEqual(scheduler.resolveActivePrograms(2000, timeline, cues), scheduler.resolveActivePrograms(2000, timeline, cues), 'deterministic');
});

test('L7: the XR hand-off notice is the XR-lite text and fires only for a meaningful spectacle', async () => {
  const verify = verifyMod;
  assert.equal(verify.XR_SPECTACLE_NOTICE, 'Spectacle effects use XR-lite preview caps in VR.');
  const src = readFileSync(new URL('../src/xr/xrHandoffVerify.ts', import.meta.url), 'utf8');
  assert.match(src, /if \(hasMeaningfulSpectacle\(parsed\.spectacle\)\) notices\.push\(XR_SPECTACLE_NOTICE\);/);
  assert.equal(semantics.hasMeaningfulSpectacle(edit.createEmptySpectacle(1)), false);
  assert.equal(semantics.hasMeaningfulSpectacle(edit.addFlameRow(edit.createEmptySpectacle(1), 1, 1, 0, 0).doc), true);
});

test('M6 + L2: CSV byte cap before decode, decode errors as CsvFormatError, physical line numbers, per-row abort, delimiter check, quoted empty line kept', async () => {
  assert.equal(csv.CSV_LIMITS.maxBytes, 8 * 1024 * 1024);
  assert.throws(() => csv.parseCsvText('a,b\n1,2\n', { maxBytes: 4 }), csv.CsvFormatError);
  assert.throws(() => csv.parseCsvText('é'.repeat(3), { maxBytes: 5 }), csv.CsvFormatError, 'UTF-8 bytes, not UTF-16 units');
  let pulled = 0;
  const source = { *[Symbol.iterator]() { for (let i = 0; i < 100; i++) { pulled++; yield new Uint8Array(8).fill(0x61); } } };
  await assert.rejects(() => csv.parseCsvStream(source, { maxBytes: 20 }), csv.CsvFormatError);
  assert.ok(pulled <= 3, `stream stops as soon as the cap is crossed (pulled ${pulled})`);
  await assert.rejects(() => csv.parseCsvStream([new Uint8Array([0x61, 0x0a, 0xc3, 0x28, 0x0a])]), (error) => error instanceof csv.CsvFormatError && !(error instanceof TypeError));
  assert.throws(() => csv.parseCsvText('a,b\n1,2\n', { delimiter: '|' }), RangeError);

  // Physical line numbers: the newline inside the quoted field counts, so record "2,ok,extra" is on line 4.
  assert.throws(() => csv.parseCsvText('id,note\n1,"two\nlines"\n2,ok,extra\n'), (error) => error instanceof csv.CsvFormatError && error.line === 4);
  assert.throws(() => csv.parseCsvText('id,note\r\n1,ok\r\n2,"x\r\ny\r\n'), (error) => error instanceof csv.CsvFormatError && error.line === 5, 'CRLF counts once (4 line breaks → EOF on physical line 5)');
  // A lone quoted "" line is a one-empty-field record; a truly blank line is skipped.
  assert.deepEqual(csv.parseCsvText('a\n""\n\n1\n').rows, [[''], ['1']]);
  // Abort is checked per row even inside one big chunk.
  let checks = 0;
  const signal = { get aborted() { return ++checks > 3; } };
  assert.throws(() => csv.parseCsvText('a\n1\n2\n3\n4\n5\n6\n', { signal }), (error) => error.name === 'AbortError');
});

test('M4: depth-FX never caches opt-in emitter materials and re-registration clears the non-target cache', () => {
  const fade = '/*sf-emitter-fade-m4*/ float emitterFade = 1.0;';
  const frag = `${depthFx.DEPTH_FX_DECL_ANCHOR}\nvoid main() { ${fade} gl_FragColor = vec4(emitterFade); }`;
  const material = new THREE.ShaderMaterial({ fragmentShader: frag, vertexShader: 'void main() { gl_Position = vec4(0.0); }' });
  material.userData.sfDepthFxKind = 'emitter';
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  depthFx.registerDepthFxEmitterKind(null);
  try {
    assert.equal(depthFx.syncDepthFxMaterials([mesh]).newlyHooked, 0, 'seen before its subsystem registered the kind');
    depthFx.registerDepthFxEmitterKind({
      fadeAnchor: fade, softRangeM: 0.5,
      hook: { id: 'sf.depthfx.emitter.m4', cacheKey: 'sf-emitter-m4-v1', order: 35, patch() {} },
    });
    const later = depthFx.syncDepthFxMaterials([mesh]);
    assert.equal(later.newlyHooked, 1, 'still hooked once the kind registers (never cached as a non-target)');
    assert.equal(depthFx.syncDepthFxMaterials([mesh]).newlyHooked, 0, 'idempotent');
    const src = readFileSync(new URL('../src/engine/depthAwareFx.ts', import.meta.url), 'utf8');
    assert.match(src, /let nonTargetMaterials = new WeakSet/);
    assert.match(src, /registerDepthFxEmitterKind[\s\S]*?nonTargetMaterials = new WeakSet<THREE\.Material>\(\);/);
  } finally {
    depthFx.registerDepthFxEmitterKind(null);
  }
});

test('M1 + H2: a fixture unit on the shared clock is blocked by a spectacle rise inside the refractory window', () => {
  const run = (useSharedClock) => {
    const state = preview.createPreviewFlashState();
    const out = new THREE.Color();
    const white = new THREE.Color(1, 1, 1);
    state.clockMs = state.budgetClock.clockMs = 0;
    preview.stepPreviewFixtureUnit(state, 'u1', true, false, 0, white, out, useSharedClock);
    // A spectacle (room) rise lands on the shared budget clock at t = 100 ms …
    const gov = new governorMod.RoomFlashGovernor();
    const channels = governorMod.createRoomFlashChannels();
    for (const t of [0, 100]) {
      state.clockMs = state.budgetClock.clockMs = t;
      governorMod.clearRoomFlashChannels(channels);
      channels.fireworks.r = channels.fireworks.g = channels.fireworks.b = t >= 100 ? 1 : 0;
      gov.step(state, channels, false);
    }
    // … then the fixture tries to rise 50 ms later.
    state.clockMs = state.budgetClock.clockMs = 150;
    return preview.stepPreviewFixtureUnit(state, 'u1', true, false, 1, white, out, useSharedClock);
  };
  assert.ok(run(true) < run(false), 'shared clock (spectacle emitting) holds the fixture back');
  const engineSrc = readFileSync(new URL('../src/engine/StageEngine.ts', import.meta.url), 'utf8');
  assert.match(engineSrc, /const roomLimited = previewLimited \|\| spectacleActive;/);
  assert.match(engineSrc, /const spectacleEmitting = spectacleActive && this\.spectacle!\.isEmitting\(\);/);
  assert.match(engineSrc, /stepPreviewFixtureUnit\(\s*this\.previewFlashState,\s*fx\.previewRgbGov,\s*roomLimited,[^;]*?spectacleEmitting,?\s*\)/);
  assert.match(engineSrc, /limited: roomLimited,/, 'evaluatePreviewFlash (blinder / LED / strobe preview) uses roomLimited');
  assert.match(engineSrc, /stepPreviewLaserUnit\(\s*this\.previewFlashState,\s*l\.previewLaserGov,\s*roomLimited,/);
  assert.match(engineSrc, /stepPreviewFixtureUnit\(state, unit\.rgbGovernor, true, dark,/, 'GDTF preview is always limited');
  assert.ok(!/stepPreviewLaserUnit\([^;]*\bpreviewLimited\b/.test(engineSrc) && !/evaluatePreviewFlash\([^;]*\bpreviewLimited\b/.test(engineSrc), 'no preview limiter call still passes previewLimited');
  assert.match(engineSrc, /return previewMaster > 0 \|\| \(spectacleActive && !\(blackoutActive \|\| darkOpening\) && \(this\.spectacleMaster \?\? 1\) > 0\.001\) \|\| Boolean\(this\.xrShowLighting && this\.webXrLease\?\.audience\) \|\| this\.isLinkedViewportDrawing\(\);/);
  assert.match(engineSrc, /this\.spectacle\?\.evaluate\(offline \? nowMs : this\.spectacleShowClock\?\.current\.playhead\(\) \?\? 0,/);
});

test('runtime: isEmitting tracks real emission, XR admission uses previous-frame per-eye stats, far clip restores the saved value, prepare after dispose is inert', async () => {
  const host = stubHost();
  host.camera.far = 300; // an authored venue FOH far clip above 220 m
  const runtime = runtimeMod.createSpectacleRuntime(host);
  let doc = edit.addFlameRow(edit.createEmptySpectacle(1), 1, 1, 0, 0).doc;
  doc = { ...doc, environment: { kind: 'lagoon-night', widthM: 200, depthM: 200, waterLevelM: 0, farClipM: 900 } };
  await runtime.prepare(doc);
  assert.equal(host.camera.far, 900);
  assert.equal(runtime.isEmitting(), false, 'no subsystem → not emitting');
  const stub = runtime.registerTestStubEmitter({ rgb: [1, 1, 1], intensity: 0 });
  runtime.evaluate(0, 1 / 60, false);
  assert.equal(runtime.isEmitting(), false, 'dark subsystem → not emitting');
  stub.setIntensity(1);
  for (let t = 400; t <= 800; t += 16) {
    host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = t;
    runtime.evaluate(t, 1 / 60, false);
  }
  assert.equal(runtime.isEmitting(), true, 'lit subsystem → emitting');
  runtime.evaluate(820, 1 / 60, true);
  assert.equal(runtime.isEmitting(), false, 'blackout → not emitting');

  // XR: suppressed until a real measurement exists, then admitted against the base scene, then guarded per eye.
  host.webXrLease = { audience: true };
  host.xrPerEyeStats = { calls: 0, tris: 0 };
  runtime.evaluate(900, 1 / 60, false);
  assert.equal(runtime.getStats().xrLevel, 'suppressed', 'no measurement yet');
  host.xrPerEyeStats = { calls: 100, tris: 1000 };
  runtime.evaluate(916, 1 / 60, false);
  assert.equal(runtime.getStats().xrLevel, 0, 'admitted with headroom');
  host.xrPerEyeStats = { calls: 170, tris: 1000 }; // previous frame per-eye max over the 165-call budget
  for (let i = 0; i < xr.XR_STEP_DOWN_FRAMES; i++) runtime.evaluate(932 + i * 16, 1 / 60, false);
  assert.equal(runtime.getStats().xrLevel, 1, 'per-eye stats drive the step-down');
  host.webXrLease = undefined;
  runtime.evaluate(1100, 1 / 60, false);
  assert.equal(runtime.getStats().xrLevel, 0, 'XR exit resets the guard');
  host.webXrLease = { audience: true };
  host.xrPerEyeStats = { calls: 200, tris: 1000 };
  runtime.evaluate(1116, 1 / 60, false);
  assert.equal(runtime.getStats().xrLevel, 'suppressed', 're-entry re-admits before drawing (over budget → suppressed)');
  host.webXrLease = undefined;
  stub.dispose();

  await runtime.prepare(null);
  assert.equal(host.camera.far, 300, 'the saved engine far clip (300 m), not a hardcoded 220, is restored');
  await runtime.prepare(doc);
  runtime.dispose();
  assert.equal(host.camera.far, 300);
  const prepared = runtime.getStats().prepared;
  await runtime.prepare(doc);
  assert.equal(runtime.getStats().prepared, prepared, 'prepare after dispose is a no-op');
  assert.equal(host.scene.children.length, 0, 'nothing re-added after dispose');
  assert.equal(host.camera.far, 300);
});

test('M5: the engine-side adapters hand the runtime / panel narrow frozen facades, never the engine', async () => {
  const scene = new THREE.Scene();
  const fakeEngine = {
    disposed: false, scene, camera: new THREE.PerspectiveCamera(), previewFlashState: preview.createPreviewFlashState(),
    renderTier: 'high', webXrMaxEyeCalls: 42, webXrMaxEyeTriangles: 9000, renderer: { secret: true },
    spectacleShowClock: { current: { playhead: () => 1234 } }, setOperatorBlackout() { throw new Error('reached engine'); },
  };
  const bridge = hostMod.createSpectacleHostBridge(fakeEngine);
  assert.ok(Object.isFrozen(bridge));
  // F2 adds read-only getters (timeline, cues, RX DMX slot reader); F6 adds xrShowMode so XR skips unused boomMix; Sprint 182 adds spectacleEasy.
  assert.deepEqual(Object.keys(bridge).sort(), ['camera', 'cues', 'offlineSession', 'previewFlashState', 'readPreviewDmxSlot', 'renderTier', 'scene', 'showPlayheadMs', 'spectacleEasy', 'spectacleMaster', 'timeline', 'webXrLease', 'xrPerEyeStats', 'xrShowMode']);
  assert.equal(bridge.renderer, undefined);
  assert.equal(bridge.setOperatorBlackout, undefined);
  assert.equal(bridge.webXrLease, false, 'L3: webXrLease exposes a strict boolean');
  fakeEngine.webXrLease = { session: { secret: true }, onEnded() {} };
  assert.equal(bridge.webXrLease, true, 'L3: raw XRSession / lease object is never leaked');
  fakeEngine.webXrLease = undefined;
  assert.deepEqual({ ...bridge.xrPerEyeStats }, { calls: 42, tris: 9000 });
  assert.equal(bridge.showPlayheadMs, 1234);
  fakeEngine.spectacleShowClock = { current: { playhead: () => Number.NaN } };
  assert.equal(bridge.showPlayheadMs, 0);
  fakeEngine.spectacleInput = [edit.addFlameRow(edit.createEmptySpectacle(1), 1, 1, 0, 0).doc, null];
  await hostMod.default(fakeEngine);
  assert.equal(fakeEngine.spectacle.getStats().markers, 1);
  fakeEngine.spectacle.dispose();

  let detachedCalls = 0;
  let activeKey = 'model:truss-1';
  let pendingKey = null;
  const mockPanelEngine = {
    spectacleMaster: 1,
    renderer: { domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }) } },
    gizmoDiagnostics: () => ({ targetKey: activeKey, pendingTargetKey: pendingKey }),
    setTransformGizmo: (mode) => { if (mode === null) detachedCalls++; return true; },
  };
  const panel = panelMod.createSpectaclePanelEngine({ current: mockPanelEngine });
  assert.ok(Object.isFrozen(panel));
  assert.deepEqual(Object.keys(panel).sort(), ['armLiveBoomAudio', 'detachTransformGizmoIfTarget', 'getDroneGroupInfo', 'getSpectacleMarkerAt', 'getSpectacleMaster', 'getSpectacleStats', 'isRxPreviewEnabled', 'setRxPreviewEnabled', 'setSpectacleMaster', 'setTransformGizmo', 'triggerPreviewDroneSwarm', 'triggerPreviewFirework', 'triggerPreviewProgram', 'triggerPreviewPulse']);
  panel.detachTransformGizmoIfTarget('spectacle:flame:flame-1');
  assert.equal(detachedCalls, 0, 'L1: does not detach an App gizmo targeting another object');
  activeKey = 'spectacle:flame:flame-1';
  panel.detachTransformGizmoIfTarget('spectacle:flame:flame-1');
  assert.equal(detachedCalls, 1, 'L1: detaches only when the spectacle target still owns the gizmo');
  // While the gizmo code loads there is no target yet, only a pending one.
  activeKey = null;
  panel.detachTransformGizmoIfTarget('spectacle:flame:flame-1');
  pendingKey = 'model:truss-1';
  panel.detachTransformGizmoIfTarget('spectacle:flame:flame-1');
  assert.equal(detachedCalls, 1, 'L1: does not cancel a load that another object is waiting for');
  pendingKey = 'spectacle:flame:flame-1';
  panel.detachTransformGizmoIfTarget('spectacle:flame:flame-1');
  assert.equal(detachedCalls, 2, 'cancels its own load while it is still waiting');
  assert.equal(panel.getSpectacleMarkerAt(10, 10), null);
});

// ---------- stock data is never mutated ----------

test('presets.ts and demoLooks.ts exports are not mutated by spectacle authoring or the runtime', () => {
  assert.equal(snapshotExports(presets), PRESETS_BEFORE);
  assert.equal(snapshotExports(demoLooks), DEMO_LOOKS_BEFORE);
  for (const rel of ['../src/data/presets.ts', '../src/data/demoLooks.ts']) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.ok(!/spectacle/i.test(src), `${rel} has no spectacle coupling`);
  }
});
