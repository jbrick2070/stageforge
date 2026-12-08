import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createServer } from 'vite';

/**
 * Sprint F2: stage flames, dancing fountains + underwater RGBW lights. Pool arithmetic, seek-vs-linear determinism,
 * the exact valve-lag solver against the analytic first-order response (single step + travelling wave), RGBW parity
 * (track / RX / shader uniforms), the combined room-governor stress, the two-channel RX interlock (read-only, zero TX),
 * the crowd warm-spill wiring, Wave F GPU memory, and purity / no-TX coverage of every new module.
 */
const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom', optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const THREE = await compiler.ssrLoadModule('three');
const flameMod = await compiler.ssrLoadModule('/src/spectacle/flames/flameSystem.ts');
const flameShader = await compiler.ssrLoadModule('/src/spectacle/flames/flameShader.ts');
const rxMod = await compiler.ssrLoadModule('/src/spectacle/flames/flameRxPreview.ts');
const fountainMod = await compiler.ssrLoadModule('/src/spectacle/fountains/fountainSystem.ts');
const patterns = await compiler.ssrLoadModule('/src/spectacle/fountains/fountainPatterns.ts');
const water = await compiler.ssrLoadModule('/src/spectacle/fountains/waterShader.ts');
const emitter = await compiler.ssrLoadModule('/src/spectacle/core/emitterDepthHook.ts');
const runtimeMod = await compiler.ssrLoadModule('/src/spectacle/core/spectacleRuntime.ts');
const scheduler = await compiler.ssrLoadModule('/src/spectacle/core/programScheduler.ts');
const preview = await compiler.ssrLoadModule('/src/engine/previewFlash.ts');
const edit = await compiler.ssrLoadModule('/src/data/spectacleEdit.ts');
const semantics = await compiler.ssrLoadModule('/src/data/spectacleSemantics.ts');

const ROOT = new URL('..', import.meta.url);
const src = (rel) => readFileSync(new URL(rel, ROOT), 'utf8');
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 400);

/** A take timeline that starts `programId` at `atMs`. */
const startTimeline = (programId, atMs = 0, durationMs = 60000) => ({
  durationMs,
  events: [{ atMs, spectacle: { starts: [{ programId, offsetMs: 0 }] } }],
});

/** Build a subsystem frame exactly as the runtime does (offline by default: no preview, pure function of showMs). */
function frameAt(doc, timeline, showMs, opts = {}) {
  const programs = doc.programs ?? [];
  const schedule = timeline && programs.length ? { timeline, cues: [], programs } : null;
  const flash = opts.flash ?? preview.createPreviewFlashState();
  return {
    nowMs: showMs, showMs, blackedOut: false, master: opts.master ?? 1, flash, camera, tier: 'high',
    offline: opts.offline ?? true, xr: opts.xr ?? false, xrLevel: opts.xrLevel ?? 0,
    programs: schedule ? scheduler.resolveActivePrograms(showMs, timeline, [], programs) : [],
    schedule, preview: opts.preview ?? null, readDmx: opts.readDmx ?? null,
  };
}
const req = () => ({ channel: 'flames', r: 0, g: 0, b: 0 });

function showDoc() {
  let doc = edit.createEmptySpectacle(7);
  doc = edit.addFlameFixture(doc, 'bar', [-3, 0, 2], { nozzleCount: 6, maxHeightM: 5 }).doc;
  doc = edit.addFlameFixture(doc, 'projector', [3, 0, 2], { maxHeightM: 6, palette: 'warm' }).doc;
  doc = edit.addWaterLightFixture(doc, [0, -0.2, 6], [0.1, 0.4, 1, 0.2]).doc;
  const lightId = doc.waterLights[0].id;
  doc = edit.addFountainFixture(doc, 'fan', [0, 0, 6], { fanCount: 5, valveLagMs: 150, maxHeightM: 8, waterLightIds: [lightId] }).doc;
  doc = edit.addFountainFixture(doc, 'arc', [-4, 0, 7], { valveLagMs: 90 }).doc;
  doc = edit.addFountainFixture(doc, 'mist', [4, 0, 7]).doc;
  const [bar, proj] = doc.flames.map((f) => f.id);
  const [fan, arc, mist] = doc.fountains.map((f) => f.id);
  doc = edit.upsertSpectacleProgram(doc, { id: 'show', label: 'Show', durationMs: 10000 });
  doc = edit.addFlameBurst(doc, 'show', bar, 1200, 600);
  doc = edit.addFlameBurst(doc, 'show', proj, 2500, 900, 0.8);
  doc = edit.addFlameBurst(doc, 'show', bar, 6000, 400);
  doc = edit.upsertFountainPattern(doc, 'show', { id: 'p1', pattern: 'wave', fountainIds: [fan], startMs: 0, durationMs: 7000, periodMs: 500, level: 1 });
  doc = edit.upsertFountainPattern(doc, 'show', { id: 'p2', pattern: 'chase', fountainIds: [fan, arc], startMs: 4000, durationMs: 5000, periodMs: 400, level: 0.9 });
  doc = edit.upsertFountainPattern(doc, 'show', { id: 'p3', pattern: 'pulse', fountainIds: [mist], startMs: 1000, durationMs: 6000, periodMs: 600, level: 0.7 });
  doc = edit.addWaterLightKey(doc, 'show', lightId, { atMs: 0, rgbw: [1, 0, 0, 0], intensity: 1 });
  doc = edit.addWaterLightKey(doc, 'show', lightId, { atMs: 5000, rgbw: [0, 0.2, 1, 0.5], intensity: 0.6 });
  semantics.validateSpectacleSemantics({ spectacle: doc });
  return doc;
}

// ---------- pools (exact draw / triangle arithmetic) ----------

test('F2 pools: flames 2 draws / 1,664 tris desktop, 1 / 128 XR L0-L2, 64 L3-L4; fountains 4 / 13,824, 1 / 256 L0, 128 L1-L4', () => {
  assert.deepEqual(flameMod.flamePoolCost('desktop'), { drawCalls: 2, triangles: 1664 });
  for (const l of [0, 1, 2]) assert.deepEqual(flameMod.flamePoolCost(l), { drawCalls: 1, triangles: 128 });
  for (const l of [3, 4]) assert.deepEqual(flameMod.flamePoolCost(l), { drawCalls: 1, triangles: 64 });
  assert.deepEqual(flameMod.flamePoolCost('suppressed'), { drawCalls: 0, triangles: 0 });
  assert.deepEqual(flameMod.flamePoolCost('desktop', 0), { drawCalls: 0, triangles: 0 });
  assert.deepEqual(fountainMod.fountainPoolCost('desktop'), { drawCalls: 4, triangles: 13824 });
  assert.deepEqual(fountainMod.fountainPoolCost(0), { drawCalls: 1, triangles: 256 });
  for (const l of [1, 2, 3, 4]) assert.deepEqual(fountainMod.fountainPoolCost(l), { drawCalls: 1, triangles: 128 });
  assert.deepEqual(fountainMod.fountainPoolCost('suppressed'), { drawCalls: 0, triangles: 0 });
  // Geometry really is that size: slices × 2 tris per nozzle plume, one quad per decal, spans × 2 per jet.
  const plume = flameShader.createFlamePlumeGeometry(flameShader.FLAME_SLICES_DESKTOP, 64);
  assert.equal(plume.index.count / 3, flameShader.FLAME_SLICES_DESKTOP * 2);
  const jet = water.createJetGeometry(water.JET_SPANS_DESKTOP, 96);
  assert.equal((jet.index ? jet.index.count : jet.getAttribute('position').count) / 3, water.JET_SPANS_DESKTOP * 2);
});

test('F2 subsystems: zero THREE.Lights, getCost matches the pools, XR pools honour the level caps', () => {
  const doc = showDoc();
  const tl = startTimeline('show');
  const flames = flameMod.createFlameSystem();
  const fountains = fountainMod.createFountainSystem();
  flames.prepare(doc);
  fountains.prepare(doc);
  for (const sys of [flames, fountains]) {
    let lights = 0;
    sys.group.traverse((o) => { if (o.isLight) lights++; });
    assert.equal(lights, 0, `${sys.id}: FL12 zero THREE.Lights`);
  }
  assert.equal(flames.getInfo().nozzles, 7);
  assert.deepEqual(flames.getCost(0), flameMod.flamePoolCost('desktop', 7));
  const fi = fountains.getInfo();
  assert.equal(fi.jets, 6, 'fan (5) + arc ribbons (the mist head renders as mist puffs)');
  assert.ok(fi.mist > 0 && fi.droplets > 0 && fi.cones === 1);
  assert.deepEqual(fountains.getCost(0), fountainMod.fountainPoolCost('desktop', fi));

  for (const level of [0, 3]) {
    flames.setXrLevel(level);
    flames.evaluate(frameAt(doc, tl, 1500, { xr: true, xrLevel: level }), req());
    assert.equal(flames.plumeMesh.visible, false, 'desktop plume hidden in XR');
    assert.ok(flames.xrMesh.geometry.instanceCount <= flameMod.flameXrNozzleCap(level));
  }
  fountains.setXrLevel(1);
  fountains.evaluate(frameAt(doc, tl, 1500, { xr: true, xrLevel: 1 }), req());
  assert.ok(fountains.xrJetMesh.geometry.instanceCount <= fountainMod.FOUNTAIN_POOL.xrMaxJetsL1);
  assert.equal(fountains.jetMesh.visible || fountains.dropletMesh.visible || fountains.mistMesh.visible, false);
  flames.dispose();
  fountains.dispose();
});

test('F2 Wave F GPU memory: shared noise atlas + valve texture + every instance buffer <= 8 MiB, zero render targets', () => {
  const flames = flameMod.createFlameSystem();
  const fountains = fountainMod.createFountainSystem();
  const doc = showDoc();
  flames.prepare(doc);
  fountains.prepare(doc);
  let instanceBytes = 0;
  const geometries = new Set();
  for (const sys of [flames, fountains]) sys.group.traverse((o) => { if (o.geometry) geometries.add(o.geometry); });
  for (const g of geometries) for (const a of Object.values(g.attributes)) instanceBytes += a.array.byteLength;
  for (const g of geometries) if (g.index) instanceBytes += g.index.array.byteLength;
  assert.equal(emitter.NOISE_ATLAS_BYTES, 1048576);
  assert.equal(patterns.VALVE_TEX_BYTES, 786432);
  assert.equal(fountains.valveData.byteLength, patterns.VALVE_TEX_BYTES);
  const total = emitter.NOISE_ATLAS_BYTES + patterns.VALVE_TEX_BYTES + instanceBytes;
  console.log(`# F2 GPU memory: atlas ${emitter.NOISE_ATLAS_BYTES} + valve ${patterns.VALVE_TEX_BYTES} + buffers ${instanceBytes} = ${total} B (${(total / 1048576).toFixed(2)} MiB)`);
  assert.ok(total <= 8 * 1048576, `${total} B over the 8 MiB Wave F budget`);
  for (const sys of [flames, fountains]) sys.group.traverse((o) => assert.ok(!o.isWebGLRenderTarget));
  flames.dispose();
  fountains.dispose();
});

// ---------- determinism (FL6 / FL7): seek == linear, bit for bit ----------

function snapshot(flames, fountains, outF, outW) {
  return {
    state: Array.from(flames.plumeGeometry.getAttribute('iState').array),
    decal: Array.from(flames.decalGeometry.getAttribute('iDecal').array),
    valve: Buffer.from(fountains.valveData.buffer.slice(0)).toString('base64'),
    lights: fountains.shared.lights.uWaterLightColor.value.slice(0, 2).map((v) => v.toArray()),
    req: [outF.r, outF.g, outF.b, outW.r, outW.g, outW.b],
    visible: [flames.plumeMesh.visible, fountains.jetMesh.visible, fountains.mistMesh.visible, fountains.coneMesh.visible],
  };
}

test('F2 determinism: 50 show times evaluated by random seek are bit-identical to a linear 60 fps playthrough', () => {
  const doc = showDoc();
  const tl = startTimeline('show', 250);
  const step = 1000 / 60;
  const frames = 600; // 10 s
  const picks = new Set();
  for (let k = 0; picks.size < 50; k++) picks.add((k * 37 + 11) % frames);
  const linearF = flameMod.createFlameSystem();
  const linearW = fountainMod.createFountainSystem();
  linearF.prepare(doc);
  linearW.prepare(doc);
  const expected = new Map();
  for (let i = 0; i < frames; i++) {
    const f = frameAt(doc, tl, i * step);
    const outF = req();
    const outW = req();
    linearF.evaluate(f, outF);
    linearW.evaluate(f, outW);
    if (picks.has(i)) expected.set(i, snapshot(linearF, linearW, outF, outW));
  }
  const seekF = flameMod.createFlameSystem();
  const seekW = fountainMod.createFountainSystem();
  seekF.prepare(doc);
  seekW.prepare(doc);
  const order = [...picks].sort((a, b) => ((a * 7919) % 101) - ((b * 7919) % 101) || b - a);
  let lit = 0;
  for (const i of order) {
    const f = frameAt(doc, tl, i * step);
    const outF = req();
    const outW = req();
    seekF.evaluate(f, outF);
    seekW.evaluate(f, outW);
    const got = snapshot(seekF, seekW, outF, outW);
    assert.deepEqual(got, expected.get(i), `showMs ${(i * step).toFixed(3)}`);
    if (got.req.some((v) => v > 0)) lit++;
  }
  assert.ok(lit > 10, 'the sampled show actually emits');
  for (const s of [linearF, linearW, seekF, seekW]) s.dispose();
});

// ---------- valve lag: exact first-order response ----------

test('F2 valve lag solver equals the analytic first-order response (step and ramp)', () => {
  const tau = 120;
  const step = patterns.VALVE_STEP_MS;
  const n = 200;
  const cmd = new Float64Array(n).fill(1);
  cmd[0] = 0;
  const out = new Float64Array(n);
  patterns.applyValveLag(cmd, step, tau, out);
  for (let k = 1; k < n; k++) {
    const t = k * step;
    const analytic = 1 - (tau / step) * (Math.exp(step / tau) - 1) * Math.exp(-t / tau);
    assert.ok(Math.abs(out[k] - analytic) < 1e-12, `k=${k}`);
    assert.ok(Math.abs(out[k] - patterns.valveStepResponse(t - step / 2, tau)) < 0.01, 'tracks the ideal step response within the half-step offset');
  }
  // Zero lag is the identity; warm-up covers 17 tau.
  patterns.applyValveLag(cmd, step, 0, out);
  assert.deepEqual(Array.from(out), Array.from(cmd));
  assert.equal(patterns.valveWarmupSamples(tau), Math.ceil((17 * tau) / step));
  assert.ok(Math.exp(-17) < 1e-7);
});

test('F2 valve lag in the fountain texture: single-jet step matches analytic; a wave pattern travels across the fan', () => {
  const tau = 120;
  const step = patterns.VALVE_STEP_MS;
  let doc = edit.createEmptySpectacle(3);
  doc = edit.addFountainFixture(doc, 'arc', [0, 0, 6], { valveLagMs: tau, maxHeightM: 10 }).doc;
  doc = edit.addFountainFixture(doc, 'fan', [4, 0, 6], { fanCount: 5, valveLagMs: tau, maxHeightM: 8 }).doc;
  const [arc, fan] = doc.fountains.map((f) => f.id);
  doc = edit.upsertSpectacleProgram(doc, {
    id: 'v', durationMs: 9000,
    fountainTracks: [{ fountainId: arc, keys: [{ atMs: 0, level: 0 }, { atMs: 1008, level: 0 }, { atMs: 1020, level: 1 }, { atMs: 8990, level: 1 }] }],
    fountainPatterns: [{ id: 'w', pattern: 'wave', fountainIds: [fan], startMs: 0, durationMs: 8990, periodMs: 500, level: 1 }],
  });
  const tl = startTimeline('v', 0);
  const sys = fountainMod.createFountainSystem();
  sys.prepare(doc);
  const showMs = 4000;
  sys.evaluate(frameAt(doc, tl, showMs), req());
  const t0 = sys.shared.valveGrid.value.x;
  assert.ok(t0 % step === 0, `grid-aligned t0 ${t0}`);
  const W = patterns.VALVE_TEX_WIDTH;

  // (1) Arc (row 0): a one-grid ramp at 1008 → 1020 ms; exact closed form afterwards.
  let checked = 0;
  for (let c = 0; c < W; c++) {
    const t = t0 + c * step;
    const flow = sys.readValve(0, c).flow;
    if (t <= 1008) assert.ok(Math.abs(flow) < 1e-6, `t=${t}`);
    else if (t >= 1020) {
      const analytic = 1 - (tau / step) * (Math.exp(step / tau) - 1) * Math.exp(-(t - 1008) / tau);
      assert.ok(Math.abs(flow - analytic) < 2e-6, `t=${t}: ${flow} vs ${analytic}`);
      assert.ok(Math.abs(sys.readValve(0, c).heightM - 10 * flow) < 1e-4);
      checked++;
    }
  }
  assert.ok(checked > 200);

  // (2) Fan rows 1..5: identical to the solver over the pattern command (Float32 ring), and the crest travels.
  const warm = patterns.valveWarmupSamples(tau);
  const crest = [];
  for (let i = 0; i < 5; i++) {
    const cmd = new Float64Array(warm + W);
    for (let k = 0; k < cmd.length; k++) {
      const t = t0 + (k - warm) * step;
      cmd[k] = t < 0 || t >= 8990 ? 0 : Math.fround(patterns.fountainPatternLevel('wave', t / 1000, i, 5, 120));
    }
    const lag = new Float64Array(cmd.length);
    patterns.applyValveLag(cmd, step, tau, lag);
    let best = -1;
    let bestT = 0;
    for (let c = 0; c < W; c++) {
      const flow = sys.readValve(1 + i, c).flow;
      assert.ok(Math.abs(flow - Math.max(0, lag[warm + c])) < 2e-5, `jet ${i} col ${c}`);
      const t = t0 + c * step;
      if (t >= 2000 && t < 3000 && flow > best) { best = flow; bestT = t; }
    }
    crest.push(bestT);
  }
  for (let i = 1; i < 5; i++) {
    const d = (((crest[i] - crest[i - 1]) % 1000) + 1000) % 1000; // the 1 s wave wraps inside the window
    assert.ok(Math.abs(d - 200) <= 2 * step, `crest of jet ${i} trails jet ${i - 1} by one fifth of the 1 s wave (got ${d} ms)`);
  }
  sys.dispose();
});

// ---------- RGBW parity ----------

test('F2 RGBW parity: model, program track, RX input and the shader uniforms all agree', () => {
  assert.deepEqual(patterns.rgbwToLinearRgb([0.3, 0.6, 0.9, 0], 1), [0.3, 0.6, 0.9]);
  assert.deepEqual(patterns.rgbwToLinearRgb([0, 0, 0, 1], 1), [...patterns.RGBW_WHITE_LINEAR]);
  assert.deepEqual(patterns.rgbwToLinearRgb([1, 1, 1, 1], 0.5), [0.5, 0.5, 0.5]);
  assert.deepEqual(patterns.rgbwToLinearRgb([2, -1, Number.NaN, 0], 2), [1, 0, 0]);

  const key = [0.2, 0.5, 0.1, 0.4];
  let doc = edit.createEmptySpectacle(1);
  doc = edit.addWaterLightFixture(doc, [0, -0.2, 5]).doc;
  const id = doc.waterLights[0].id;
  doc = edit.upsertSpectacleProgram(doc, { id: 'c', durationMs: 4000 });
  doc = edit.addWaterLightKey(doc, 'c', id, { atMs: 0, rgbw: key, intensity: 0.7 });
  doc = edit.addWaterLightKey(doc, 'c', id, { atMs: 2000, rgbw: [0, 0, 1, 0], intensity: 0.7 });
  const tl = startTimeline('c', 0);
  const sys = fountainMod.createFountainSystem();
  sys.prepare(doc);
  const close = (a, b, msg) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${msg}: ${a} vs ${b}`));

  const out = req();
  sys.evaluate(frameAt(doc, tl, 0, { master: 0.5 }), out);
  const rgb = patterns.rgbwToLinearRgb(key, 0.7);
  close(sys.shared.lights.uWaterLightColor.value[0].toArray(), rgb.map((v) => v * 2.4), 'track → uniform');
  close([out.r, out.g, out.b], rgb.map((v) => v * fountainMod.WATER_LIGHT_ROOM * 0.5), 'track → room request');
  close(Array.from(sys.coneGeometry.getAttribute('iConeColor').array.slice(0, 3)), rgb, 'track → cone');

  // Linear interpolation between keys (in RGBW space, then converted).
  sys.evaluate(frameAt(doc, tl, 1000), req());
  const mid = key.map((v, i) => v + ([0, 0, 1, 0][i] - v) * 0.5);
  close(sys.shared.lights.uWaterLightColor.value[0].toArray(), patterns.rgbwToLinearRgb(mid, 0.7).map((v) => v * 2.4), 'linear keys');

  // RX: four consecutive slots R,G,B,W drive the same model at full intensity (read-only; zero TX).
  const bound = { ...doc, previewBindings: [{ id: 'rx1', parameter: 'waterLightRgbw', targetId: id, universe: 1, slot: 10, threshold: 0.5, hysteresis: 0.1 }] };
  sys.prepare(bound);
  const reads = [];
  const readDmx = (u, s) => { reads.push([u, s]); return s >= 10 && s < 14 ? key[s - 10] : 0; };
  sys.evaluate(frameAt(bound, undefined, 0, { readDmx }), req());
  close(sys.shared.lights.uWaterLightColor.value[0].toArray(), patterns.rgbwToLinearRgb(key, 1).map((v) => v * 2.4), 'RX → uniform');
  assert.ok(reads.every(([u, s]) => u === 1 && s >= 10 && s <= 13), 'RX reads only the bound slots');
  sys.dispose();
});

// ---------- combined governor stress ----------

/** Count flash pairs (rise >= 10% of peak after a matching fall) in a sampled series. */
function flashTimes(series, frac = 0.1) {
  const peak = Math.max(...series.map((s) => s.v));
  if (peak <= 0) return [];
  const thr = peak * frac;
  const out = [];
  let low = series[0].v;
  let high = -Infinity;
  let rising = true;
  for (const { t, v } of series) {
    if (rising) {
      low = Math.min(low, v);
      if (v - low >= thr) { out.push(t); rising = false; high = v; }
    } else {
      high = Math.max(high, v);
      if (high - v >= thr) { rising = true; low = v; }
    }
  }
  return out;
}
const maxPerSecond = (times) => Math.max(0, ...times.map((t) => times.filter((x) => x >= t && x < t + 1000).length));

test('F2 governor stress: 10 Hz flames + 10 Hz red/blue water lights + fountains stay <= 3 general and <= 3 red flashes per second', async () => {
  let doc = edit.addFlameRow(edit.createEmptySpectacle(2), 6, 10, 2, 0, 'bar').doc;
  doc = edit.addWaterLightFixture(doc, [-2, -0.2, 6]).doc;
  doc = edit.addWaterLightFixture(doc, [2, -0.2, 6]).doc;
  doc = edit.addFountainRow(doc, 4, 8, 6, 0, 'shooter').doc;
  const flameTracks = doc.flames.map((f) => ({ flameId: f.id, keys: Array.from({ length: 50 }, (_, k) => [{ atMs: k * 100, level: 1 }, { atMs: k * 100 + 50, level: 0 }]).flat() }));
  const waterLightTracks = doc.waterLights.map((l) => ({
    waterLightId: l.id,
    keys: Array.from({ length: 100 }, (_, k) => [
      { atMs: k * 50, rgbw: k % 2 ? [0, 0, 1, 0] : [1, 0, 0, 0], intensity: 1 },
      { atMs: k * 50 + 49, rgbw: k % 2 ? [0, 0, 1, 0] : [1, 0, 0, 0], intensity: 1 },
    ]).flat(),
  }));
  const fountainTracks = doc.fountains.map((f) => ({ fountainId: f.id, keys: Array.from({ length: 50 }, (_, k) => [{ atMs: k * 100, level: 1 }, { atMs: k * 100 + 50, level: 0 }]).flat() }));
  doc = { ...doc, programs: [{ id: 'stress', durationMs: 5000, flameTracks, waterLightTracks, fountainTracks }] };

  const host = { scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high', timeline: startTimeline('stress', 300), cues: [] };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  assert.ok(runtime.getSubsystem('flames'), 'flames auto-loaded');
  assert.ok(runtime.getSubsystem('fountains'), 'fountains auto-loaded');
  const gov = runtime.governor.result;
  const general = [];
  const red = [];
  let rawPeak = 0;
  for (let t = 0; t <= 5300; t += 1000 / 120) {
    host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = t;
    host.showPlayheadMs = t;
    runtime.evaluate(t, 1 / 120, false);
    general.push({ t, v: 0.2126 * gov.r + 0.7152 * gov.g + 0.0722 * gov.b });
    red.push({ t, v: Math.max(0, gov.r - Math.max(gov.g, gov.b)) });
    rawPeak = Math.max(rawPeak, gov.rawR);
  }
  assert.ok(rawPeak > 0.05, 'the stress show really requests room light');
  const g = flashTimes(general);
  const r = flashTimes(red);
  assert.ok(g.length >= 1, 'something is admitted');
  assert.ok(maxPerSecond(g) <= 3, `general flashes/s ${maxPerSecond(g)}`);
  assert.ok(maxPerSecond(r) <= 3, `red flashes/s ${maxPerSecond(r)}`);
  runtime.evaluate(5400, 1 / 120, true);
  assert.equal(gov.r + gov.g + gov.b, 0, 'blackout is instant');
  runtime.dispose();
});

// ---------- RX interlock (read-only, two-channel) ----------

test('F2 RX flame interlock: distinct ARM slot required, rising edge only, hysteresis, ARM-low cut, 3 s max hold', () => {
  const binding = { id: 'rx', parameter: 'flameFire', targetId: 'f', universe: 1, slot: 1, armSlot: 2, threshold: 0.5, hysteresis: 0.1 };
  assert.equal(rxMod.isValidFlameFireBinding(binding), true);
  assert.equal(rxMod.isValidFlameFireBinding({ ...binding, armSlot: undefined }), false);
  assert.equal(rxMod.isValidFlameFireBinding({ ...binding, armSlot: 1 }), false);
  assert.throws(() => edit.upsertPreviewBinding(edit.createEmptySpectacle(), { ...binding, armSlot: 1 }), /separate arm slot/);

  const io = { arm: 1, fire: 1 };
  const reads = new Set();
  const reader = (u, s) => { reads.add(`${u}/${s}`); return s === 2 ? io.arm : s === 1 ? io.fire : 0; };
  const st = rxMod.createFlameRxState();
  const step = (t) => rxMod.stepFlameRxInterlock(st, binding, reader, t);

  assert.equal(step(0).fired, false, 'FIRE already high at start: never fires without a fresh low reading');
  io.fire = 0;
  step(100);
  io.fire = 1;
  assert.equal(step(200).fired, true, 'rising edge with ARM high fires');
  assert.equal(step(300).fired, false, 'holding FIRE does not re-fire');
  io.fire = 0.45;
  assert.equal(step(400).fired, false);
  io.fire = 0.55;
  assert.equal(step(500).fired, false, 'bouncing inside the hysteresis band never re-fires');
  io.fire = 0.3;
  step(600);
  io.fire = 1;
  assert.equal(step(700).fired, true, 're-arms only after dropping below threshold − hysteresis');
  io.arm = 0;
  assert.equal(step(800).active, false, 'ARM low cuts the plume immediately');
  assert.equal(st.startMs, -1);
  assert.equal(step(900).fired, false, 'ARM low blocks fire');
  io.fire = 0;
  step(1000);
  io.arm = 1;
  io.fire = 1;
  assert.equal(step(1100).fired, true);
  const held = step(1100 + rxMod.FLAME_RX_MAX_HOLD_S * 1000 + 10);
  assert.equal(st.endMs, 1100 + rxMod.FLAME_RX_MAX_HOLD_S * 1000, 'max hold caps a stuck FIRE');
  assert.equal(held.fired, false);
  assert.equal(st.fires, 3);
  assert.deepEqual([...reads].sort(), ['1/1', '1/2'], 'reads ONLY the ARM and FIRE slots');
});

test('F2 RX through the runtime: off by default (zero reads), fires the flame when enabled, never in offline export', async () => {
  let doc = edit.addFlameFixture(edit.createEmptySpectacle(), 'projector', [0, 0, 2]).doc;
  const fid = doc.flames[0].id;
  doc = edit.upsertPreviewBinding(doc, { id: 'rx1', parameter: 'flameFire', targetId: fid, universe: 3, slot: 7, armSlot: 8, threshold: 0.5, hysteresis: 0.1 });
  const io = { arm: 0, fire: 0 };
  let reads = 0;
  const host = {
    scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high',
    readPreviewDmxSlot(u, s) { reads++; assert.equal(u, 3); return s === 8 ? io.arm : s === 7 ? io.fire : 0; },
  };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  const flames = runtime.getSubsystem('flames');
  const tick = (t) => { host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = t; runtime.evaluate(t, 1 / 60, false); };
  assert.equal(runtime.isRxPreviewEnabled(), false);
  for (let t = 0; t < 200; t += 16) tick(t);
  assert.equal(reads, 0, 'RX preview off: the input buffer is never read');
  runtime.setRxPreviewEnabled(true);
  tick(300);
  io.arm = 1;
  tick(316);
  io.fire = 1;
  tick(332);
  tick(348);
  assert.ok(reads > 0);
  assert.equal(flames.getInfo().rxFires, 1);
  assert.equal(flames.getInfo().active, true, 'the RX-fired plume burns');
  host.offlineSession = true;
  const before = reads;
  tick(400);
  assert.equal(reads, before, 'offline export never reads live input');
  runtime.dispose();
});

// ---------- preview triggers + crowd spill ----------

test('F2 Studio preview: Test Flame Burst and Preview Fountain Dance run on the preview clock and clear on blackout', async () => {
  let doc = edit.addFlameFixture(edit.createEmptySpectacle(), 'bar', [-2, 0, 2]).doc;
  doc = edit.addFountainFixture(doc, 'fan', [2, 0, 6], { valveLagMs: 60 }).doc;
  const host = { scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high' };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  const tick = (t, dark = false) => { host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = t; runtime.evaluate(0, 1 / 60, dark); };
  tick(1000);
  assert.equal(runtime.getSubsystem('flames').getInfo().active, false, 'idle without programs');
  runtime.triggerPreviewPulse('flame', doc.flames[0].id);
  runtime.triggerPreviewPulse('fountain', undefined, 'fan-sweep');
  for (let t = 1016; t < 1400; t += 16) tick(t);
  assert.equal(runtime.getSubsystem('flames').getInfo().active, true, 'test burst burns');
  assert.equal(runtime.getSubsystem('fountains').getInfo().active, true, 'dance preview runs');
  tick(1500, true);
  tick(1516);
  assert.equal(runtime.getSubsystem('flames').getInfo().active, false, 'blackout cleared the test burst');
  runtime.triggerPreviewProgram('missing');
  tick(1600);
  assert.equal(runtime.getSubsystem('flames').getInfo().active, false, 'unknown program ignored');
  runtime.dispose();
});

test('F2 crowd spill: governed warm left/right lobes while flames burn, null on blackout; engine + crowd wiring present', async () => {
  let doc = edit.addFlameFixture(edit.createEmptySpectacle(), 'bar', [-4, 0, 2], { maxHeightM: 4 }).doc;
  doc = edit.addFlameFixture(doc, 'bar', [4, 0, 2], { maxHeightM: 4 }).doc;
  const ids = doc.flames.map((f) => f.id);
  doc = edit.upsertSpectacleProgram(doc, { id: 'burn', durationMs: 5000 });
  for (const id of ids) doc = edit.addFlameBurst(doc, 'burn', id, 0, 4000);
  const host = { scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high', timeline: startTimeline('burn', 0), cues: [] };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  assert.equal(runtime.getCrowdSpill(), null);
  for (let t = 0; t <= 1500; t += 16) {
    host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = t;
    runtime.evaluate(t, 1 / 60, false);
  }
  const spill = runtime.getCrowdSpill();
  assert.ok(spill && spill.length === 2 && spill[0].length === 6 && spill[1].length === 6);
  assert.equal(runtime.getCrowdSpill(), spill, 'stable preallocated lobes (zero per-frame allocation)');
  const [L, R] = spill;
  assert.ok(L[0] < 0 && R[0] > 0, 'left lobe left, right lobe right');
  assert.ok(L[3] > L[4] && L[4] > L[5], 'warm (r > g > b)');
  assert.ok(R[3] > R[4] && R[4] > R[5]);
  runtime.evaluate(1600, 1 / 60, true);
  assert.equal(runtime.getCrowdSpill(), null, 'blackout kills spill on the same frame');
  runtime.dispose();

  const engine = src('src/engine/StageEngine.ts');
  assert.match(engine, /cf\.spectacleSpill = this\.spectacle\?\.getCrowdSpill\(\)/);
  const crowd = src('src/engine/crowdLighting.ts');
  assert.match(crowd, /spectacleSpill\?: readonly CrowdSpillLobe\[\] \| null/);
  assert.match(crowd, /frame\.spectacleSpill/);
});

// ---------- emitter depth hook ----------

test('F2 emitter depth hook: plume + mist carry the emitter kind and both anchors; shared noise atlas is deterministic + ref-counted', () => {
  emitter.ensureEmitterDepthFxRegistered();
  const flames = flameMod.createFlameSystem();
  const fountains = fountainMod.createFountainSystem();
  for (const mat of [flames.plumeMaterial, fountains.mistMaterial]) {
    assert.equal(mat.userData.sfDepthFxKind, 'emitter');
    assert.ok(mat.fragmentShader.includes(emitter.EMITTER_DEPTH_FADE_ANCHOR), 'fade anchor');
    assert.ok(mat.fragmentShader.includes('#include <clipping_planes_pars_fragment>'), 'decl anchor');
  }
  const a = emitter.fillSpectacleNoiseAtlas(42);
  const b = emitter.fillSpectacleNoiseAtlas(42);
  assert.equal(a.byteLength, emitter.NOISE_ATLAS_BYTES);
  assert.ok(Buffer.from(a).equals(Buffer.from(b)), 'atlas is a pure function of its seed');
  assert.ok(!Buffer.from(a).equals(Buffer.from(emitter.fillSpectacleNoiseAtlas(43))));
  const refs = emitter.sharedNoiseAtlasRefCount();
  const tex1 = emitter.acquireSharedNoiseAtlas();
  const tex2 = emitter.acquireSharedNoiseAtlas();
  assert.equal(tex1, tex2, 'one shared atlas');
  emitter.releaseSharedNoiseAtlas();
  emitter.releaseSharedNoiseAtlas();
  assert.equal(emitter.sharedNoiseAtlasRefCount(), refs);
  flames.dispose();
  fountains.dispose();
});

// ---------- authoring helpers + frozen schema mapping ----------

test('F2 authoring: bursts, patterns (BPM ↔ period), RGBW keys and RX bindings are undoable, validated document edits', () => {
  let doc = edit.addFlameFixture(edit.createEmptySpectacle(), 'projector', [0, 0, 2]).doc;
  doc = edit.addFountainFixture(doc, 'arc', [0, 0, 6]).doc;
  doc = edit.addWaterLightFixture(doc, [0, -0.2, 6]).doc;
  const [flame, fountain, light] = [doc.flames[0].id, doc.fountains[0].id, doc.waterLights[0].id];
  doc = edit.upsertSpectacleProgram(doc, { id: 'p', durationMs: 8000 });
  doc = edit.addFlameBurst(doc, 'p', flame, 1000);
  doc = edit.addFlameBurst(doc, 'p', flame, 3000, 250, 0.5);
  assert.deepEqual(edit.listFlameBursts(doc.programs[0], flame), [{ startMs: 1000, endMs: 1600, level: 1 }, { startMs: 3000, endMs: 3250, level: 0.5 }]);
  doc = edit.removeFlameBurst(doc, 'p', flame, 1000);
  assert.equal(edit.listFlameBursts(doc.programs[0], flame).length, 1);
  doc = edit.upsertFountainPattern(doc, 'p', { id: edit.nextFountainPatternId(doc.programs[0]), pattern: 'unison', fountainIds: [fountain], startMs: 0, durationMs: 4000, periodMs: patterns.bpmToPeriodMs(128), level: 1 });
  assert.equal(Math.round(patterns.periodMsToBpm(doc.programs[0].fountainPatterns[0].periodMs)), 128);
  assert.deepEqual(patterns.SCHEMA_FOUNTAIN_PATTERNS, ['unison', 'chase', 'wave', 'pulse'], 'frozen v24 pattern kinds');
  assert.equal(patterns.schemaPatternToStyle('unison'), 'all-high');
  assert.equal(patterns.FOUNTAIN_DANCE_STYLES.length, 7);
  doc = edit.addWaterLightKey(doc, 'p', light, { atMs: 500, rgbw: [1, 0.5, 0, 0.25], intensity: 0.9 });
  assert.equal(doc.programs[0].waterLightTracks[0].keys.length, 1);
  doc = edit.upsertPreviewBinding(doc, { id: edit.nextPreviewBindingId(doc), parameter: 'fountainHeight', targetId: fountain, universe: 1, slot: 20, threshold: 0.5, hysteresis: 0.1 });
  semantics.validateSpectacleSemantics({ spectacle: doc });
  doc = edit.deletePreviewBinding(doc, doc.previewBindings[0].id);
  assert.equal(doc.previewBindings, undefined);
  doc = edit.removeWaterLightKey(doc, 'p', light, 500);
  doc = edit.removeFountainPattern(doc, 'p', doc.programs[0].fountainPatterns[0].id);
  semantics.validateSpectacleSemantics({ spectacle: doc });
});

// ---------- purity (FL6 / FL7) + no TX (FL1) over every new F2 module ----------

const F2_FILES = [
  'src/spectacle/core/emitterDepthHook.ts',
  'src/spectacle/core/spectacleMath.ts',
  'src/spectacle/flames/flameShader.ts',
  'src/spectacle/flames/flameRxPreview.ts',
  'src/spectacle/flames/flameSystem.ts',
  'src/spectacle/fountains/fountainPatterns.ts',
  'src/spectacle/fountains/waterShader.ts',
  'src/spectacle/fountains/fountainSystem.ts',
  'src/components/spectacle/FlameFountainEditor.tsx',
  'src/components/spectacle/spectacleUi.ts',
  'src/components/spectacle/SpectacleBuilderPanel.tsx',
];
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');

test('F2 purity: no wall clocks, randomness or frame-delta integration in any new module', () => {
  const forbidden = [
    /\bMath\s*\.\s*random\b/, /\bperformance\s*\.\s*now\b/, /\bDate\s*\.\s*now\b/, /\bnew\s+Date\s*\(/,
    /[+-]=\s*(?:this\.)?dt(?:Sec|Ms)?\b/, /\bdtSec\b/, /[\w$)\]]\s*(?:\?\.|\.)\s*dt(?:Sec|Ms)?\b/,
    /[\w$)\]]\s*[+-]\s*(?:this\.)?dt(?:Sec|Ms)?\b/,
  ];
  for (const file of F2_FILES) {
    const code = strip(src(file));
    for (const re of forbidden) assert.doesNotMatch(code, re, `${file}: ${re}`);
  }
});

test('F2 no TX: no DMX / Art-Net / sACN / OSC / MTC output, network, device, IPC, workers or non-literal import()', () => {
  const forbidden = [
    /\bfetch\s*\(/, /\bXMLHttpRequest\b/, /\bWebSocket\b/, /\bRTCPeerConnection\b/, /\bsendBeacon\b/, /\bEventSource\b/,
    /\bnavigator\s*\.\s*(?:serial|usb|hid|bluetooth|requestMIDIAccess)\b/, /\bipcRenderer\b/, /\bstageforgeDesktop\b/,
    /\bnew\s+(?:Shared)?Worker\s*\(/, /new\s+URL\([^)]*import\.meta\.url/, /\bimport\(\s*[^'"\s)]/,
    /from\s+['"][^'"]*\/(?:dmx|showControl)\//, /\bsendArtNet|\bsendSacn|\bsendOsc|\bsendMtc|\bartNetSend/i,
  ];
  for (const file of F2_FILES) {
    const code = strip(src(file));
    for (const re of forbidden) assert.doesNotMatch(code, re, `${file}: ${re}`);
  }
  // RX bindings read through ONE narrow host getter that only reads the existing input buffer.
  const host = src('src/engine/spectacleHost.ts');
  assert.match(host, /readPreviewDmxSlot\(/);
  assert.doesNotMatch(strip(host), /\.send\(|\.write\(|transmit/i);
});

test('F2 lazy loading: subsystems auto-load via literal dynamic import and are declared XR lazy modules', async () => {
  const runtime = src('src/spectacle/core/spectacleRuntime.ts');
  assert.match(runtime, /await import\('\.\.\/flames\/flameSystem'\)/);
  assert.match(runtime, /await import\('\.\.\/fountains\/fountainSystem'\)/);
  const { XR_LAZY_PRECACHE_MODULES } = await import(new URL('scripts/xr-lazy-modules.mjs', ROOT).href);
  const ids = XR_LAZY_PRECACHE_MODULES.map((m) => m.id);
  assert.ok(ids.includes('flameSystem') && ids.includes('fountainSystem'));
  const panel = src('src/components/spectacle/SpectacleBuilderPanel.tsx');
  assert.match(panel, /React\.lazy\(\(\) => import\('\.\/FlameFountainEditor'\)\)/);
  assert.match(panel, /data-spectacle-slot=\{SPECTACLE_PANEL_SLOTS\[0\]\.id\}/);
  const editor = src('src/components/spectacle/FlameFountainEditor.tsx');
  assert.match(editor, /RX Preview Only — Zero TX/);
  assert.doesNotMatch(editor, /import \{[^}]*\} from '\.\/spectacleUi'/, 'value import would make the panel chunk re-export it');
  assert.equal(flameMod.FLAMES_SENTINEL, 'stageforge.spectacle.flames.v1');
  assert.equal(fountainMod.FOUNTAINS_SENTINEL, 'stageforge.spectacle.fountains.v1');
});

// ---------- QA Round 1 regressions (H1, H2, M1-M5, Lows) ----------

const RX_BINDING = { id: 'rx', parameter: 'flameFire', targetId: 'f', universe: 1, slot: 1, armSlot: 2, threshold: 0.5, hysteresis: 0.1 };

test('QA H1: FIRE held high while ARM low, then ARM rises -> MUST NOT fire; only fires after FIRE drops below release and rises again', () => {
  const io = { arm: 0, fire: 0 };
  const reader = (_u, s) => (s === 2 ? io.arm : s === 1 ? io.fire : 0);
  const st = rxMod.createFlameRxState();
  const step = (t) => rxMod.stepFlameRxInterlock(st, RX_BINDING, reader, t);
  step(0); // ARM low, FIRE low → trigger armed for a later edge
  io.fire = 1;
  assert.equal(step(100).fired, false, 'ARM low blocks fire');
  assert.equal(st.armed, false, 'FIRE high while disarmed clears the trigger');
  io.arm = 1;
  for (let t = 200; t <= 1000; t += 100) assert.equal(step(t).fired, false, `ARM rising with FIRE held must not fire (t=${t})`);
  assert.equal(st.fires, 0);
  io.fire = 0.45; // inside the hysteresis band: still not re-armed
  step(1100);
  io.fire = 1;
  assert.equal(step(1200).fired, false, 'a bounce inside the hysteresis band is not a fresh edge');
  io.fire = 0.3;
  step(1300);
  io.fire = 1;
  assert.equal(step(1400).fired, true, 'a fresh low → high edge with ARM high fires');
  assert.equal(st.fires, 1);
});

test('QA M1: dropping ARM low cuts the plume IMMEDIATELY (no 0.35 s release tail)', () => {
  const io = { arm: 1, fire: 0 };
  const reader = (_u, s) => (s === 2 ? io.arm : s === 1 ? io.fire : 0);
  const st = rxMod.createFlameRxState();
  const step = (t) => rxMod.stepFlameRxInterlock(st, RX_BINDING, reader, t, flameShader.FLAME_RELEASE_S);
  step(0);
  io.fire = 1;
  assert.equal(step(100).fired, true);
  assert.equal(step(600).active, true, 'burning');
  io.arm = 0;
  const cut = step(616);
  assert.equal(cut.active, false, 'inactive on the very step ARM drops');
  assert.equal(cut.tauSec, -1);
  assert.deepEqual([st.startMs, st.endMs, st.cut], [-1, -1, true]);
  for (let t = 632; t <= 1100; t += 16) assert.equal(step(t).active, false, `no tail at t=${t}`);
});

test('QA H2: a burst with no closing zero key renders at full level and sends a governor request', async () => {
  assert.equal(flameShader.flameBurstEnvelope(1, Infinity), 1, 'infinite duration holds full height');
  assert.equal(flameShader.flameBurstEnvelope(1, Number.NaN), 0);
  assert.equal(flameShader.flameBurstEnvelope(1, 0), 0);
  const runs = flameMod.compileFlameRuns([{ atMs: 0, level: 1 }]);
  assert.equal(runs[0].endMs, Infinity);
  assert.equal(flameMod.flameRunsLevel(runs, 1000), 1, 'full level > 0');
  assert.ok(flameMod.flameRunsLevel(runs, 50) > 0);

  let doc = edit.addFlameFixture(edit.createEmptySpectacle(3), 'projector', [0, 0, 2], { maxHeightM: 5 }).doc;
  const fid = doc.flames[0].id;
  doc = { ...doc, programs: [{ id: 'hold', durationMs: 5000, flameTracks: [{ flameId: fid, keys: [{ atMs: 0, level: 1 }] }] }] };
  semantics.validateSpectacleSemantics({ spectacle: doc });
  // Direct subsystem: the evaluate request carries room light.
  const flames = flameMod.createFlameSystem();
  flames.prepare(doc);
  const out = req();
  flames.evaluate(frameAt(doc, startTimeline('hold', 0), 1000), out);
  assert.ok(out.r > 0, 'raw governor request > 0');
  assert.equal(flames.getInfo().active, true);
  flames.dispose();
  // Through the runtime: the room governor sees it.
  const host = { scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high', timeline: startTimeline('hold', 0), cues: [] };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  for (let t = 0; t <= 1000; t += 16) {
    host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = t;
    host.showPlayheadMs = t;
    runtime.evaluate(t, 1 / 60, false);
  }
  assert.ok(runtime.governor.result.rawR > 0, 'governor request sent');
  runtime.dispose();
});

/** Runtime + one RX flame binding for the M2 / M3 tests. */
async function rxRuntime(seed = 1) {
  let doc = edit.addFlameFixture(edit.createEmptySpectacle(seed), 'projector', [0, 0, 2]).doc;
  const fid = doc.flames[0].id;
  doc = edit.upsertPreviewBinding(doc, { id: 'rx1', parameter: 'flameFire', targetId: fid, universe: 1, slot: 7, armSlot: 8, threshold: 0.5, hysteresis: 0.1 });
  const io = { arm: 1, fire: 0 };
  let reads = 0;
  const host = {
    scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high',
    readPreviewDmxSlot(_u, s) { reads++; return s === 8 ? io.arm : s === 7 ? io.fire : 0; },
  };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  const tick = (t, dark = false) => { host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = t; runtime.evaluate(t, 1 / 60, dark); };
  return { doc, io, host, runtime, tick, flames: runtime.getSubsystem('flames'), reads: () => reads };
}

test('QA M2: a held plume does NOT reappear after a short blackout without a fresh rising edge', async () => {
  const { io, runtime, tick, flames } = await rxRuntime();
  runtime.setRxPreviewEnabled(true);
  tick(0);
  io.fire = 1;
  tick(16);
  tick(32);
  assert.equal(flames.getInfo().rxFires, 1);
  assert.equal(flames.getInfo().active, true, 'held plume burns');
  tick(500, true); // 200 ms blackout (well under the 3 s max hold)
  tick(600, true);
  assert.equal(flames.group.visible, false, 'blacked out');
  for (let t = 700; t <= 1500; t += 16) tick(t);
  assert.equal(flames.getInfo().active, false, 'FIRE still held: the plume stays out after blackout');
  io.fire = 0;
  tick(1516);
  io.fire = 1;
  tick(1532);
  tick(1548);
  assert.equal(flames.getInfo().active, true, 'a fresh rising edge fires again');
  runtime.dispose();
});

test('QA M2: zeroEmission and a null reader clear the flame RX interlock state', async () => {
  const { io, runtime, tick, flames } = await rxRuntime();
  runtime.setRxPreviewEnabled(true);
  tick(0);
  io.fire = 1;
  tick(16);
  assert.equal(flames.getInfo().rxFires, 1);
  flames.zeroEmission();
  assert.equal(flames.getInfo().rxFires, 0, 'zeroEmission dropped the RX state');
  tick(32);
  io.fire = 0;
  tick(48);
  io.fire = 1;
  tick(64);
  assert.equal(flames.getInfo().rxFires, 1);
  runtime.setRxPreviewEnabled(false);
  assert.equal(flames.getInfo().rxFires, 0, 'toggling RX clears subsystem RX state');
  runtime.dispose();
});

test('QA M2: toggling RX off/on with FIRE high does NOT fire (no unobserved edges)', async () => {
  const { io, runtime, tick, flames, reads } = await rxRuntime();
  runtime.setRxPreviewEnabled(true);
  tick(0); // FIRE low observed → armed
  runtime.setRxPreviewEnabled(false);
  tick(16);
  io.fire = 1; // rises while RX is off: nobody observed the edge
  tick(32);
  const before = reads();
  tick(48);
  assert.equal(reads(), before, 'RX off reads nothing');
  runtime.setRxPreviewEnabled(true);
  for (let t = 64; t <= 600; t += 16) tick(t);
  assert.equal(flames.getInfo().rxFires, 0, 'enabling RX with FIRE already high never fires');
  assert.equal(flames.getInfo().active, false);
  // Same within one frame (off → on with no evaluate in between).
  io.fire = 0;
  tick(616);
  io.fire = 1;
  runtime.setRxPreviewEnabled(false);
  runtime.setRxPreviewEnabled(true);
  tick(632);
  assert.equal(flames.getInfo().rxFires, 0, 'an off/on toggle in one frame also needs a fresh observed edge');
  runtime.dispose();
});

test('QA M2/M3: prepare() with a new document clears RX state; a different show resets RX preview to off', async () => {
  const { doc, io, runtime, tick, flames } = await rxRuntime(11);
  runtime.setRxPreviewEnabled(true);
  tick(0);
  io.fire = 1;
  tick(16);
  assert.equal(flames.getInfo().rxFires, 1);
  const edited = edit.upsertSpectacleProgram(doc, { id: 'p', durationMs: 4000 });
  await runtime.prepare(edited);
  assert.equal(runtime.isRxPreviewEnabled(), true, 'an edit of the same show keeps RX preview on');
  assert.equal(flames.getInfo().rxFires, 0, 'but the new document drops interlock state');
  tick(32);
  tick(48);
  assert.equal(flames.getInfo().active, false, 'held FIRE does not re-fire after the document reload');
  await runtime.prepare({ ...edited, seed: 12 });
  assert.equal(runtime.isRxPreviewEnabled(), false, 'a different show switches RX preview off');
  runtime.setRxPreviewEnabled(true);
  await runtime.prepare(null);
  assert.equal(runtime.isRxPreviewEnabled(), false, 'no document switches RX preview off');
  runtime.dispose();
});

test('QA M3: panel facade exposes isRxPreviewEnabled; the editor mirrors it and switches RX off on unmount', async () => {
  const panelMod = await compiler.ssrLoadModule('/src/engine/spectaclePanelEngine.ts');
  const { runtime } = await rxRuntime();
  const panel = panelMod.createSpectaclePanelEngine({ current: { spectacle: runtime } });
  assert.equal(panel.isRxPreviewEnabled(), false);
  assert.equal(panel.setRxPreviewEnabled(true), true);
  assert.equal(panel.isRxPreviewEnabled(), true);
  assert.equal(runtime.isRxPreviewEnabled(), true);
  assert.equal(panel.setRxPreviewEnabled(false), false);
  assert.equal(panelMod.createSpectaclePanelEngine({ current: null }).isRxPreviewEnabled(), false);
  runtime.dispose();
  const editor = src('src/components/spectacle/FlameFountainEditor.tsx');
  assert.match(editor, /useState\(\(\) => engine\.isRxPreviewEnabled\(\)\)/, 'checkbox initialised from the runtime');
  assert.match(editor, /useEffect\(\(\) => \(\) => \{ engine\.setRxPreviewEnabled\(false\); \}, \[engine\]\)/, 'RX off on unmount');
  assert.match(editor, /changed \? engine\.setRxPreviewEnabled\(false\) : engine\.isRxPreviewEnabled\(\)/, 'show change resets RX');
});

/** One flame + one program for the burst-edit tests. */
function burstDoc(keys) {
  let doc = edit.addFlameFixture(edit.createEmptySpectacle(5), 'projector', [0, 0, 2]).doc;
  const fid = doc.flames[0].id;
  doc = edit.upsertSpectacleProgram(doc, { id: 'p', durationMs: 10000 });
  if (keys) doc = edit.upsertSpectacleProgram(doc, { ...doc.programs[0], flameTracks: [{ flameId: fid, keys }] });
  return { doc, fid };
}
const trackKeys = (doc, fid) => doc.programs[0].flameTracks.find((t) => t.flameId === fid).keys;

test('QA M4: a burst starting exactly where the previous one closes is kept (closing 0 key replaced)', () => {
  const { doc: d0, fid } = burstDoc();
  const d1 = edit.addFlameBurst(d0, 'p', fid, 0, 600);
  assert.deepEqual(trackKeys(d1, fid), [{ atMs: 0, level: 1 }, { atMs: 600, level: 0 }]);
  const d2 = edit.addFlameBurst(d1, 'p', fid, 600, 600, 0.8);
  assert.notDeepEqual(d2, d1, 'the edit is not silently dropped');
  assert.deepEqual(trackKeys(d2, fid), [{ atMs: 0, level: 1 }, { atMs: 600, level: 0.8 }, { atMs: 1200, level: 0 }]);
  const runs = flameMod.compileFlameRuns(trackKeys(d2, fid));
  assert.ok(Math.abs(flameMod.flameRunsLevel(runs, 900) - 0.8) < 1e-9, 'the second burst renders at its own level');
  // Reverse order: the earlier burst added after the later one.
  const r1 = edit.addFlameBurst(d0, 'p', fid, 600, 600, 0.8);
  const r2 = edit.addFlameBurst(r1, 'p', fid, 0, 600);
  assert.deepEqual(trackKeys(r2, fid), [{ atMs: 0, level: 1 }, { atMs: 600, level: 0.8 }, { atMs: 1200, level: 0 }]);
  semantics.validateSpectacleSemantics({ spectacle: d2 });
});

test('QA M5: adding / removing another burst preserves interior level changes (0.4 key at 200 ms)', () => {
  const original = [{ atMs: 0, level: 1 }, { atMs: 200, level: 0.4 }, { atMs: 600, level: 0 }];
  const { doc, fid } = burstDoc(original);
  const bursts = edit.listFlameBursts(doc.programs[0], fid);
  assert.equal(bursts.length, 1);
  assert.deepEqual(bursts[0].interior, [{ atMs: 200, level: 0.4 }]);
  const added = edit.addFlameBurst(doc, 'p', fid, 3000, 600);
  assert.deepEqual(trackKeys(added, fid), [...original, { atMs: 3000, level: 1 }, { atMs: 3600, level: 0 }]);
  assert.ok(trackKeys(added, fid).some((k) => k.atMs === 200 && k.level === 0.4), 'the 0.4 key at 200 ms survives');
  const removed = edit.removeFlameBurst(added, 'p', fid, 3000);
  assert.deepEqual(trackKeys(removed, fid), original, 'removing the other burst restores the original keys exactly');
  // A run with no closing key stays open (no synthetic closing key) through an unrelated edit.
  const open = burstDoc([{ atMs: 5000, level: 1 }, { atMs: 5500, level: 0.6 }]);
  const openAdded = edit.addFlameBurst(open.doc, 'p', open.fid, 1000, 500);
  assert.deepEqual(trackKeys(openAdded, open.fid), [{ atMs: 1000, level: 1 }, { atMs: 1500, level: 0 }, { atMs: 5000, level: 1 }, { atMs: 5500, level: 0.6 }]);

  // QA M5-R: adding an overlapping burst splits around [start, end) and preserves keys before start and after end.
  const openRun = burstDoc([{ atMs: 0, level: 1 }]);
  const openSpliced = edit.addFlameBurst(openRun.doc, 'p', openRun.fid, 3000, 600, 0.8);
  assert.deepEqual(
    trackKeys(openSpliced, openRun.fid),
    [{ atMs: 0, level: 1 }, { atMs: 3000, level: 0.8 }, { atMs: 3600, level: 1 }],
    'open run is split cleanly around [3000, 3600) and stays open afterwards',
  );
  semantics.validateSpectacleSemantics({ spectacle: openSpliced });

  const longRun = burstDoc([{ atMs: 0, level: 1 }, { atMs: 500, level: 0.7 }, { atMs: 4000, level: 0.5 }, { atMs: 5000, level: 0 }]);
  const longSpliced = edit.addFlameBurst(longRun.doc, 'p', longRun.fid, 2000, 600, 0.9);
  assert.deepEqual(
    trackKeys(longSpliced, longRun.fid),
    [
      { atMs: 0, level: 1 },
      { atMs: 500, level: 0.7 },
      { atMs: 2000, level: 0.9 },
      { atMs: 2600, level: 0.7 },
      { atMs: 4000, level: 0.5 },
      { atMs: 5000, level: 0 },
    ],
    'overlapping burst preserves earlier interior key (500ms -> 0.7), resumes at 0.7 after end, and keeps later 4000ms -> 0.5 and 5000ms -> 0',
  );
  semantics.validateSpectacleSemantics({ spectacle: longSpliced });
});

test('QA L1: offline governor prewarm never publishes the live RX reader', async () => {
  const { runtime, reads } = await rxRuntime();
  runtime.setRxPreviewEnabled(true);
  runtime.prewarmGovernor(0, 60);
  assert.equal(runtime.frame.offline, true);
  assert.equal(runtime.frame.readDmx, null, 'no live reader during prewarm');
  assert.equal(reads(), 0);
  runtime.dispose();
});

test('QA L2/L8: fountain ring key is an allocation-free primitive hash that includes the preview time offset', () => {
  const a = { program: { programId: 'show', startClockMs: 100 }, pulses: [{ kind: 'fountain', targetId: null, startClockMs: 50, style: 'wave' }] };
  const b = JSON.parse(JSON.stringify(a));
  assert.equal(fountainMod.previewKeyHash(1, a), fountainMod.previewKeyHash(1, b), 'same content → same key');
  assert.equal(typeof fountainMod.previewKeyHash(1, a), 'number');
  assert.notEqual(fountainMod.previewKeyHash(1, a), fountainMod.previewKeyHash(2, a), 'doc revision');
  assert.notEqual(fountainMod.previewKeyHash(1, a), fountainMod.previewKeyHash(1, { ...a, pulses: [{ ...a.pulses[0], style: 'chase' }] }), 'style');
  assert.notEqual(fountainMod.previewKeyHash(1, a), fountainMod.previewKeyHash(1, { ...a, program: { programId: 'show', startClockMs: 101 } }), 'start');
  assert.notEqual(fountainMod.previewKeyHash(1, a), fountainMod.previewKeyHash(1, null));
  const fsrc = src('src/spectacle/fountains/fountainSystem.ts');
  assert.doesNotMatch(fsrc, /JSON\.stringify\(/, 'no per-frame JSON.stringify');
  assert.match(fsrc, /offset !== this\.ringOffset/, 'rounded preview offset is part of the ring key');
});

test('QA L3: flame noise / flicker phase is continuous when a live preview starts and stops', () => {
  const doc = edit.addFlameFixture(edit.createEmptySpectacle(), 'projector', [0, 0, 2]).doc;
  const flames = flameMod.createFlameSystem();
  flames.prepare(doc);
  const flash = preview.createPreviewFlashState();
  flash.clockMs = 50000;
  const anim = () => flames.plumeMaterial.uniforms.uAnimSec.value;
  flames.evaluate(frameAt(doc, null, 1000, { offline: false, flash }), req());
  const idle = anim();
  const pv = { program: null, pulses: [{ kind: 'flame', targetId: null, startClockMs: 50000, style: 'wave' }] };
  flash.clockMs = 50016;
  flames.evaluate(frameAt(doc, null, 1000, { offline: false, flash, preview: pv }), req());
  assert.ok(Math.abs(anim() - idle) < 0.1, `no jump on preview start (${idle} → ${anim()})`);
  flames.evaluate(frameAt(doc, null, 1016, { offline: false, flash }), req());
  assert.ok(Math.abs(anim() - idle) < 0.1, 'no jump on preview stop');
  flames.evaluate(frameAt(doc, null, 2000), req());
  assert.equal(anim(), 2, 'offline stays the pure show time');
  flames.dispose();
});

test('QA L4-L7: editor defaults match the runtime, typed offline hooks, zero-alloc crowd spill, accessible + isolated editor', () => {
  assert.equal(edit.DEFAULT_FOUNTAIN_VALVE_LAG_MS, patterns.FOUNTAIN_DEFAULT_VALVE_LAG_MS);
  assert.equal(edit.DEFAULT_FOUNTAIN_VALVE_LAG_MS, 0);
  const editor = src('src/components/spectacle/FlameFountainEditor.tsx');
  assert.doesNotMatch(editor, /valveLagMs \?\? 120/);
  assert.match(editor, /fountain\.valveLagMs \?\? api\.DEFAULT_FOUNTAIN_VALVE_LAG_MS/);
  assert.match(editor, /\{fountain\.kind === 'fan' && \(\s*<Num label="Fan jets"/);
  const removes = editor.match(/<button[^\n]*>Remove<\/button>/g) ?? [];
  assert.equal(removes.length, 4);
  for (const b of removes) assert.match(b, /aria-label=\{`Remove [^`]+`\}/, 'every Remove button is labelled');
  assert.match(editor, /<FlameEditor key=\{flame\.id\}/);
  assert.match(editor, /<FountainEditor key=\{fountain\.id\}/);
  const panel = src('src/components/spectacle/SpectacleBuilderPanel.tsx');
  assert.match(panel, /class EditorBoundary extends React\.Component/);
  assert.match(panel, /<EditorBoundary[^>]*>\s*<Suspense/);
  const exporter = src('src/capture/offlineExport.ts');
  assert.doesNotMatch(exporter, /as \(OfflineSpectacleHooks/);
  assert.match(src('src/capture/offlineSession.ts'), /prewarmGovernor\?\(rangeStartMs: number, fps: number\): void;/);
  const crowd = src('src/engine/crowdLighting.ts');
  assert.doesNotMatch(crowd, /s\.slice\(/);
  assert.match(crowd, /addSource\(\.\.\.s\[i\], i\)/);
});
