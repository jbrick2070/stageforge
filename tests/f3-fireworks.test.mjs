import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createServer } from 'vite';

/**
 * Sprint F3: outdoor sky fireworks, Finale3D / StageForge CSV importer and the speed-of-sound acoustic delay.
 * Pool arithmetic, golden family bursts, crossette seek-vs-linear determinism, the concurrency sweep under 120
 * shells/s, the room-flash governor, both importer dialects (+ fuzz), audio-only acoustic delay with a deterministic
 * SHA-256 mix and the 256 MiB preflight, plus purity / no-TX coverage of every new module.
 */
const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom', optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const THREE = await compiler.ssrLoadModule('three');
const lib = await compiler.ssrLoadModule('/src/spectacle/fireworks/effectLibrary.ts');
const comp = await compiler.ssrLoadModule('/src/spectacle/fireworks/shellCompiler.ts');
const shader = await compiler.ssrLoadModule('/src/spectacle/fireworks/fireworkShader.ts');
const fwMod = await compiler.ssrLoadModule('/src/spectacle/fireworks/fireworkSystem.ts');
const bank = await compiler.ssrLoadModule('/src/spectacle/audio/boomBank.ts');
const mix = await compiler.ssrLoadModule('/src/spectacle/audio/boomMix.ts');
const imp = await compiler.ssrLoadModule('/src/importers/finale3d/finale3dImport.ts');
const runtimeMod = await compiler.ssrLoadModule('/src/spectacle/core/spectacleRuntime.ts');
const scheduler = await compiler.ssrLoadModule('/src/spectacle/core/programScheduler.ts');
const preview = await compiler.ssrLoadModule('/src/engine/previewFlash.ts');
const edit = await compiler.ssrLoadModule('/src/data/spectacleEdit.ts');
const semantics = await compiler.ssrLoadModule('/src/data/spectacleSemantics.ts');
const panelMod = await compiler.ssrLoadModule('/src/engine/spectaclePanelEngine.ts');
const probe = await compiler.ssrLoadModule('/src/engine/renderProbe.ts');

const ROOT = new URL('..', import.meta.url);
const src = (rel) => readFileSync(new URL(rel, ROOT), 'utf8');
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);
camera.position.set(0, 2, 25);
camera.updateMatrixWorld();
const sha = (buf) => createHash('sha256').update(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)).digest('hex');

const startTimeline = (programId, atMs = 0, durationMs = 120000) => ({
  durationMs,
  events: [{ atMs, spectacle: { starts: [{ programId, offsetMs: 0 }] } }],
});

function frameAt(doc, timeline, showMs, opts = {}) {
  const programs = doc.programs ?? [];
  const schedule = timeline && programs.length ? { timeline, cues: [], programs } : null;
  return {
    nowMs: showMs, showMs, blackedOut: false, master: opts.master ?? 1, flash: preview.createPreviewFlashState(), camera,
    tier: opts.tier ?? 'high', offline: opts.offline ?? true, xr: opts.xr ?? false, xrLevel: opts.xrLevel ?? 0,
    programs: schedule ? scheduler.resolveActivePrograms(showMs, timeline, [], programs) : [],
    schedule, preview: opts.preview ?? null, readDmx: null,
  };
}
const req = () => ({ channel: 'fireworks', r: 0, g: 0, b: 0 });

/** One rack per family, each firing its family once (crossette included) — a compact all-families show. */
function familyShow() {
  let doc = edit.addFireworkRackRow(edit.createEmptySpectacle(11), 3, 40, -60, 0).doc;
  doc = edit.upsertSpectacleProgram(doc, { id: 'fw', label: 'Fireworks', durationMs: 20000 });
  lib.FIREWORK_FAMILIES.forEach((family, i) => {
    const rackId = doc.fireworkRacks[i % 3].id;
    const heightM = family === 'mine' ? 30 : 110;
    doc = edit.addFireworkShellEvent(doc, 'fw', {
      rackId, family, atMs: 3000 + i * 700, caliberMm: 100 + (i % 3) * 25, heightM, rgb: [1, 0.4 + i * 0.05, 0.2],
      liftMs: family === 'mine' ? 0 : lib.solveLiftTimeMs(heightM, 100 + (i % 3) * 25),
    }).doc;
  });
  semantics.validateSpectacleSemantics({ spectacle: doc });
  return doc;
}

// ---------- pools ----------

test('F3 pools: desktop 3 draws / 57,600 tris / 1,382,400 B; XR-lite 1 draw / 1,024 (L0-L1) / 512 (L2-L4) / 0 suppressed', () => {
  assert.equal(comp.FIREWORK_POOLS.heads, 128);
  assert.equal(comp.FIREWORK_POOLS.trails, 4096);
  assert.equal(comp.FIREWORK_POOLS.stars, 24576);
  assert.equal(fwMod.FIREWORK_DESKTOP_QUADS, 28800);
  assert.deepEqual(fwMod.fireworkPoolCost('desktop'), { drawCalls: 3, triangles: 57600 });
  for (const l of [0, 1]) assert.deepEqual(fwMod.fireworkPoolCost(l), { drawCalls: 1, triangles: 1024 });
  for (const l of [2, 3, 4]) assert.deepEqual(fwMod.fireworkPoolCost(l), { drawCalls: 1, triangles: 512 });
  assert.deepEqual(fwMod.fireworkPoolCost('suppressed'), { drawCalls: 0, triangles: 0 });
  assert.equal(shader.FIREWORK_INSTANCE_BYTES, 48);
  assert.equal(fwMod.FIREWORK_GPU_BUFFER_BYTES, 1382400);
  const sys = fwMod.createFireworkSystem();
  let instanceBytes = 0;
  for (const g of [sys.starGeometry, sys.trailGeometry, sys.headGeometry]) {
    for (const n of ['iA', 'iB', 'iC']) instanceBytes += g.getAttribute(n).array.byteLength;
  }
  assert.equal(instanceBytes, fwMod.FIREWORK_GPU_BUFFER_BYTES, 'desktop instance buffers are exactly the budget');
  assert.equal(sys.shellData.byteLength, fwMod.FIREWORK_SHELL_TABLE_BYTES);
  let lights = 0;
  let renderTargets = 0;
  sys.group.traverse((o) => { if (o.isLight) lights++; if (o.isWebGLRenderTarget) renderTargets++; });
  assert.equal(lights, 0, 'FL12: zero THREE.Lights');
  assert.equal(renderTargets, 0, 'FL15: zero render targets');
  for (const m of [sys.starMaterial, sys.trailMaterial, sys.headMaterial]) {
    assert.equal(m.blending, THREE.AdditiveBlending);
    assert.equal(m.depthWrite, false);
    assert.equal(m.transparent, true);
    assert.equal(m.side, THREE.DoubleSide);
    assert.equal(m.forceSinglePass, true);
  }
  for (const mesh of [sys.starMesh, sys.trailMesh, sys.headMesh, sys.xrMesh]) assert.equal(mesh.castShadow, false);
  const xrQuads = sys.xrGeometry.getAttribute('iA').count;
  assert.equal(xrQuads, comp.FIREWORK_POOLS.xrQuadsL0);
  const total = instanceBytes + sys.shellData.byteLength + xrQuads * 48;
  console.log(`# F3 GPU memory: instances ${instanceBytes} + shell table ${sys.shellData.byteLength} + XR ${xrQuads * 48} = ${total} B (${(total / 1048576).toFixed(2)} MiB)`);
  assert.ok(total + 1048576 + 786432 <= 8 * 1048576, 'F2 + F3 Wave F GPU memory stays <= 8 MiB');
  sys.dispose();
});

test('F3 star counts: 75 mm ≈ 80, 300 mm ≈ 600, tier caps 600 / 200, crossette multiples of 5, comet 0', () => {
  assert.equal(lib.starCountForCaliber(75), 80);
  assert.equal(lib.starCountForCaliber(300), 600);
  assert.ok(lib.starCountForCaliber(150) > 80 && lib.starCountForCaliber(150) < 600);
  assert.equal(lib.familyStarCount('peony', 300, lib.tierStarCap('low')), 200);
  assert.ok(lib.familyStarCount('peony', 300, lib.tierStarCap('high')) <= 600);
  assert.equal(lib.normalizeStarCount('crossette', 83) % 5, 0);
  assert.equal(lib.familyStarCount('comet', 150), 0);
});

test('F3 lift solver: deterministic fixed-iteration bisection hits the burst height', () => {
  for (const [h, c] of [[30, 75], [110, 100], [250, 200], [400, 300]]) {
    const ms = lib.solveLiftTimeMs(h, c);
    assert.equal(ms, lib.solveLiftTimeMs(h, c));
    assert.ok(ms > 0 && Number.isInteger(ms), `${h} m / ${c} mm → ${ms} ms`);
    const shell = comp.compileShell(
      { id: 's', rackId: 'r', family: 'peony', launchMs: 0, burstMs: ms, direction: [0, 1, 0], burstHeightM: h, sizeM: lib.sizeFromCaliberMm(c), rgb: [1, 1, 1] },
      { id: 'r', positionM: [0, 0, 0], quaternion: [0, 0, 0, 1] }, 'k',
    );
    assert.ok(Math.abs(shell.burstM[1] - h) < 0.05, `burst height ${shell.burstM[1]} vs ${h}`);
  }
  assert.ok(lib.solveLiftTimeMs(400, 300) > lib.solveLiftTimeMs(100, 300), 'higher breaks lift longer');
});

// ---------- golden bursts ----------

const GOLDEN = {
  peony: '2c8da1dfda37cb20', chrysanthemum: '6e3ed6b374dd3517', willow: '5b7df71f91ebad3a', brocade: 'd286de0232560aba',
  crossette: '7badb4a4ea667e54', mine: '79e33b981077a5e6', comet: 'e3b0c44298fc1c14', ring: 'a19ae7a95a640407', palm: '7d98d623158ecb86',
};

test('F3 golden: all 9 families build deterministic, family-shaped star records', () => {
  const got = {};
  for (const family of lib.FIREWORK_FAMILIES) {
    const stars = lib.normalizeStarCount(family, lib.familyStarCount(family, 125));
    const spec = { family, stars, radiusM: 40, axis: [0, 1, 0], seed: 1234, caliberMm: 125 };
    const a = lib.buildBurstStars(spec);
    const b = lib.buildBurstStars(spec);
    assert.equal(sha(a), sha(b), `${family}: deterministic`);
    assert.equal(a.length % lib.STAR_RECORD_FLOATS, 0);
    for (const v of a) assert.ok(Number.isFinite(v), `${family}: finite`);
    got[family] = sha(a).slice(0, 16);
    const n = a.length / lib.STAR_RECORD_FLOATS;
    const roles = new Set();
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      roles.add(a[i * 9]);
      const vy = a[i * 9 + 2] / Math.hypot(a[i * 9 + 1], a[i * 9 + 2], a[i * 9 + 3] || 1e-9);
      minY = Math.min(minY, vy);
      maxY = Math.max(maxY, vy);
    }
    if (family === 'comet') assert.equal(n, 0, 'comet: head + tail only');
    if (family === 'crossette') assert.ok(roles.has(lib.STAR_ROLE.parent) && roles.has(lib.STAR_ROLE.child), 'crossette: parents split into children');
    if (family === 'mine') assert.ok(minY > Math.cos((lib.MINE_CONE_HALF_DEG + 2) * Math.PI / 180), 'mine: upward cone');
    if (family === 'peony') assert.ok(minY < -0.9 && maxY > 0.9, 'peony: full sphere');
    if (family === 'ring') {
      let maxAbsY = 0;
      for (let i = 0; i < n; i++) maxAbsY = Math.max(maxAbsY, Math.abs(a[i * 9 + 2]) / Math.hypot(a[i * 9 + 1], a[i * 9 + 2], a[i * 9 + 3]));
      assert.ok(maxAbsY < 0.35, 'ring: a flat ring around the axis');
    }
  }
  console.log(`# F3 golden: ${JSON.stringify(got)}`);
  for (const family of lib.FIREWORK_FAMILIES) if (GOLDEN[family]) assert.equal(got[family], GOLDEN[family], `${family}: golden output`);
  // Willow hangs longer than peony; brocade glitters at 30 Hz; drag kinematics are closed form.
  assert.ok(lib.FIREWORK_FAMILY_PROFILES.willow.lifeS > lib.FIREWORK_FAMILY_PROFILES.peony.lifeS);
  assert.notEqual(lib.brocadeGlitter(0.3, 0.1), lib.brocadeGlitter(0.3, 0.1 + 1 / lib.BROCADE_GLITTER_HZ));
  const p = lib.dragPosition([0, 0, 0], [10, 20, 0], 1, 2);
  const v = lib.dragVelocity([10, 20, 0], 1, 2);
  const h = 1e-4;
  const p2 = lib.dragPosition([0, 0, 0], [10, 20, 0], 1, 2 + h);
  assert.ok(Math.abs((p2[1] - p[1]) / h - v[1]) < 1e-2, 'velocity is the derivative of position');
});

// ---------- determinism ----------

test('F3 determinism: crossette show — 60 random seeks are bit-identical to a linear 60 fps playthrough', () => {
  let doc = edit.addFireworkRack(edit.createEmptySpectacle(5), [0, 0, -50]).doc;
  const rackId = doc.fireworkRacks[0].id;
  doc = edit.upsertSpectacleProgram(doc, { id: 'x', durationMs: 12000 });
  for (let i = 0; i < 6; i++) {
    doc = edit.addFireworkVolley(doc, 'x', { rackId, family: i % 2 ? 'crossette' : 'brocade', atMs: 2500 + i * 600, caliberMm: 125, heightM: 100, rgb: [0.2, 0.6, 1], liftMs: lib.solveLiftTimeMs(100, 125) }).doc;
  }
  const tl = startTimeline('x', 300);
  const linear = fwMod.createFireworkSystem();
  linear.prepare(doc);
  const step = 1000 / 60;
  const seekTimes = new Set();
  for (let i = 0; i < 60; i++) seekTimes.add(Math.round(((i * 7919) % 600) * step * 10) / 10);
  const snaps = new Map();
  for (let f = 0; f * step <= 10000; f++) {
    const t = Math.round(f * step * 10) / 10;
    linear.evaluate(frameAt(doc, tl, t), req());
    if (seekTimes.has(t)) snaps.set(t, JSON.stringify(linear.snapshotLive()));
  }
  let crossetteChildren = 0;
  const seek = fwMod.createFireworkSystem();
  seek.prepare(doc);
  const order = [...snaps.keys()].sort((a, b) => ((a * 31) % 97) - ((b * 31) % 97));
  for (const t of order) {
    seek.reset();
    seek.evaluate(frameAt(doc, tl, t), req());
    assert.equal(JSON.stringify(seek.snapshotLive()), snaps.get(t), `seek ${t} ms == linear`);
    crossetteChildren += seek.getInfo().liveStars;
  }
  assert.ok(crossetteChildren > 0, 'the sampled times really contain live stars');
  linear.dispose();
  seek.dispose();
});

// ---------- concurrency sweep + governor ----------

test('F3 sweep: 120 shells/s for 10 s stays within 24,576 stars / 4,096 trails, times unchanged, warning emitted', () => {
  let doc = edit.addFireworkRackRow(edit.createEmptySpectacle(3), 12, 120, -80, 0).doc;
  const events = [];
  for (let i = 0; i < 1200; i++) {
    const burstMs = 2000 + Math.round(i * (1000 / 120));
    const lift = lib.solveLiftTimeMs(150, 300);
    events.push({ id: `e${i}`, rackId: doc.fireworkRacks[i % 12].id, family: lib.FIREWORK_FAMILIES[i % 9], launchMs: burstMs - lift, burstMs, direction: [0, 1, 0], burstHeightM: 150, sizeM: 180, rgb: [1, 1, 1] });
  }
  doc = { ...doc, programs: [{ id: 'dense', durationMs: 20000, fireworkEvents: events }] };
  semantics.validateSpectacleSemantics({ spectacle: doc });
  const racks = new Map(doc.fireworkRacks.map((r) => [r.id, r]));
  const prog = comp.compileFireworkProgram(doc.programs[0], racks, { tier: 'high' });
  assert.ok(prog.peakStarsRequested > comp.FIREWORK_POOLS.stars, 'the show over-subscribes the pool');
  assert.ok(prog.peakStars <= comp.FIREWORK_POOLS.stars);
  assert.ok(prog.peakTrails <= comp.FIREWORK_POOLS.trails);
  assert.ok(prog.warnings.length > 0, 'scaling is reported');
  const byId = new Map(events.map((e) => [e.id, e]));
  for (const s of prog.shells) {
    assert.equal(s.launchMs, byId.get(s.eventId).launchMs, 'launch time unchanged');
    assert.equal(s.burstMs, byId.get(s.eventId).burstMs, 'burst time unchanged');
  }
  // Every 100 ms bucket of the placed stars is within the pool (and no two live ranges overlap at any instant).
  for (let t = 0; t < 20000; t += 50) {
    const live = comp.liveShellsAt(prog, t).filter((s) => { const [a, b] = comp.starInterval(s); return t >= a && t < b; });
    const used = live.reduce((n, s) => n + (s.starOffset >= 0 ? s.stars : 0), 0);
    assert.ok(used <= comp.FIREWORK_POOLS.stars, `t=${t}: ${used} stars`);
    const ranges = live.filter((s) => s.stars > 0 && s.starOffset >= 0).map((s) => [s.starOffset, s.starOffset + s.stars]).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < ranges.length; i++) assert.ok(ranges[i][0] >= ranges[i - 1][1], `t=${t}: star ranges overlap`);
  }
  assert.deepEqual(JSON.stringify(comp.compileFireworkProgram(doc.programs[0], racks, { tier: 'high' })), JSON.stringify(prog), 'deterministic');
  const sweep = comp.sweepConcurrency([{ startMs: 0, endMs: 500, count: 300 }, { startMs: 100, endMs: 400, count: 300 }], 400);
  assert.equal(sweep.scaled, true);
  assert.ok(sweep.counts[0] + sweep.counts[1] <= 400);
});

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

test('F3 governor: 10 red/white breaks per second stay <= 3 general and <= 3 red flashes per second; stars stay visible', async () => {
  let doc = edit.addFireworkRackRow(edit.createEmptySpectacle(4), 5, 60, -70, 0).doc;
  const events = [];
  for (let i = 0; i < 50; i++) {
    const burstMs = 1000 + i * 100;
    events.push({ id: `g${i}`, rackId: doc.fireworkRacks[i % 5].id, family: i % 2 ? 'peony' : 'chrysanthemum', launchMs: burstMs - 1500, burstMs, direction: [0, 1, 0], burstHeightM: 80, sizeM: 90, rgb: i % 2 ? [1, 0, 0] : [1, 1, 1] });
  }
  doc = { ...doc, programs: [{ id: 'strobe', durationMs: 12000, fireworkEvents: events.map((e) => ({ ...e, launchMs: Math.max(0, e.launchMs) })) }] };
  const host = { scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high', timeline: startTimeline('strobe', 0), cues: [] };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  const fw = runtime.getSubsystem('fireworks');
  assert.ok(fw, 'fireworks auto-loaded');
  const gov = runtime.governor.result;
  const general = [];
  const red = [];
  let rawPeak = 0;
  let minStarGain = Infinity;
  for (let t = 0; t <= 7000; t += 1000 / 120) {
    host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = t;
    host.showPlayheadMs = t;
    runtime.evaluate(t, 1 / 120, false);
    general.push({ t, v: 0.2126 * gov.r + 0.7152 * gov.g + 0.0722 * gov.b });
    red.push({ t, v: Math.max(0, gov.r - Math.max(gov.g, gov.b)) });
    rawPeak = Math.max(rawPeak, gov.rawR);
    if (fw.getInfo().liveStars > 0) minStarGain = Math.min(minStarGain, fw.starMaterial.uniforms.uGain.value);
  }
  assert.ok(rawPeak > 0.05, 'breaks request sky flash');
  const g = flashTimes(general);
  const r = flashTimes(red);
  assert.ok(maxPerSecond(g) <= 3, `general flashes/s ${maxPerSecond(g)}`);
  assert.ok(maxPerSecond(r) <= 3, `red flashes/s ${maxPerSecond(r)}`);
  assert.ok(minStarGain >= 0.4 - 1e-9, `stars always visible (gain ${minStarGain})`);
  runtime.evaluate(7100, 1 / 120, true);
  assert.equal(gov.r + gov.g + gov.b, 0, 'blackout is instant');
  assert.equal(fw.starMaterial.uniforms.uGain.value, 0, 'blackout zeroes star emission');
  assert.equal(fw.starMesh.visible, false);
  runtime.dispose();
});

test('F3 XR-lite: one draw, quads capped per level, desktop meshes hidden', () => {
  const doc = familyShow();
  const tl = startTimeline('fw');
  const sys = fwMod.createFireworkSystem();
  sys.prepare(doc);
  for (const level of [0, 2]) {
    sys.setXrLevel(level);
    sys.evaluate(frameAt(doc, tl, 5200, { xr: true, xrLevel: level }), req());
    assert.ok(sys.xrGeometry.instanceCount <= fwMod.fireworkXrQuadCap(level));
    assert.equal(sys.starMesh.visible || sys.trailMesh.visible || sys.headMesh.visible, false);
    assert.deepEqual(sys.getCost(level), fwMod.fireworkPoolCost(level));
  }
  sys.evaluate(frameAt(doc, tl, 5200, { xr: true, xrLevel: 'suppressed' }), req());
  assert.equal(sys.xrMesh.visible, false);
  sys.evaluate(frameAt(doc, tl, 5200), req());
  assert.deepEqual(sys.getCost(0), fwMod.fireworkPoolCost('desktop'));
  assert.ok(sys.getInfo().liveStars > 0);
  sys.dispose();
});

test('F3 Test Launch: preview clock only, auto-cleared on blackout and refused offline', async () => {
  const doc = edit.addFireworkRack(edit.createEmptySpectacle(), [0, 0, -40]).doc;
  const host = { scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high' };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  const tick = (t, dark = false) => { host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = t; runtime.evaluate(0, 1 / 60, dark); };
  tick(1000);
  const fw = runtime.getSubsystem('fireworks');
  assert.equal(fw.getInfo().active, false);
  assert.equal(runtime.triggerPreviewFirework('nope'), false, 'unknown rack refused');
  assert.equal(runtime.triggerPreviewFirework(doc.fireworkRacks[0].id, { family: 'willow', rgb: [1, 0.7, 0.2] }), true);
  for (let t = 1016; t < 4500; t += 16) tick(t);
  assert.equal(fw.getInfo().active, true, 'test shell flies / breaks');
  tick(4600, true);
  tick(4616);
  assert.equal(fw.getInfo().active, false, 'blackout cleared the test shell');
  runtime.dispose();
});

// ---------- importer ----------

const SIMPLE = [
  'time_ms,time_is,x,y,z,family,r,g,b,height_m,caliber_mm,rack_id',
  '3000,burst,-20,0,-60,peony,1,0,0,100,100,L',
  '3500,launch,20,0,-60,willow,255,180,40,120,125,R',
  '4000,burst,-20,0,-60,sparkler,0,0,1,90,75,L',
].join('\n');

test('F3 import Simple CSV: burst / launch timing, unknown family → peony, racks by id', async () => {
  const res = await imp.importFireworkCsv(SIMPLE);
  assert.equal(res.report.dialect, 'stageforge-simple');
  assert.equal(res.events.length, 3);
  assert.equal(res.racks.length, 2);
  const [a, b, c] = res.events;
  assert.equal(a.burstMs, 3000);
  assert.equal(a.launchMs, 3000 - lib.solveLiftTimeMs(100, 100));
  assert.equal(b.launchMs, 3500);
  assert.equal(b.burstMs, 3500 + lib.solveLiftTimeMs(120, 125));
  assert.deepEqual(b.rgb, [1, 0.706, 0.157]);
  assert.equal(c.family, 'peony');
  assert.ok(res.report.approximations.some((s) => /sparkler.*peony/.test(s)));
  assert.equal(res.spectaclePatch.programs[0].fireworkEvents.length, 3);
});

test('F3 import Finale Generic CSV: ignition + delay + prefire, Y-up, rack quaternions, discarded firing fields, classifier', async () => {
  const res = await imp.importFireworkCsv(imp.FINALE_GENERIC_SAMPLE_CSV);
  assert.equal(res.report.dialect, 'finale-generic');
  assert.equal(res.report.timing, 'ignition');
  assert.equal(res.events.length, 4);
  assert.equal(res.racks.length, 2);
  const [e0, e1, e2, e3] = res.events;
  assert.equal(e0.launchMs, 1040, 'launch = ignition + device delay');
  assert.equal(e0.burstMs, 3640, 'burst = launch + prefire');
  assert.equal(e1.family, 'willow');
  assert.equal(e2.family, 'crossette');
  assert.equal(e3.family, 'peony', 'unknown product → peony');
  assert.ok(res.report.approximations.some((s) => /Mystery Shell.*peony/.test(s)));
  assert.deepEqual(res.racks[0].positionM, [-30, 0, -40], 'Finale Z-up (x, y, z) → StageForge Y-up (x, z, −y)');
  for (const r of res.racks) assert.ok(Math.abs(Math.hypot(...r.quaternion) - 1) < 1e-5, 'normalized rack quaternion');
  assert.notDeepEqual(res.racks[0].quaternion, [0, 0, 0, 1], 'rack angle applied');
  for (const f of ['Module', 'Pin', 'Rail', 'E-Match']) assert.ok(res.report.discarded.includes(f), `${f} discarded`);
  assert.ok(!JSON.stringify(res.events).includes('M01'), 'no firing data survives');
  assert.ok(!res.report.warnings.some((w) => /≠/.test(w)), 'the sample is self-consistent (ignition + delay + prefire = effect)');
});

test('F3 import Finale effect-time mode and > 1 ms discrepancy warning', async () => {
  const effectOnly = 'Effect Time,Position,Effect Description,Size,Prefire\n00:00:05.000,P1,Green Palm 150mm,150mm,3.2\n';
  const res = await imp.importFireworkCsv(effectOnly);
  assert.equal(res.report.timing, 'effect');
  assert.equal(res.events[0].burstMs, 5000);
  assert.equal(res.events[0].launchMs, 1800, 'launch = effect − lift');
  assert.equal(res.events[0].family, 'palm');
  const mismatch = 'Ignition Time,Device Delay,Prefire,Effect Time,Position,Effect Description\n1.000,0.000,2.000,3.002,P,Red Peony 75mm\n1.000,0.000,2.000,3.001,P,Red Peony 75mm\n';
  const r2 = await imp.importFireworkCsv(mismatch);
  assert.equal(r2.report.warnings.filter((w) => /≠/.test(w)).length, 1, 'only the 2 ms discrepancy warns (1 ms is within tolerance)');
});

test('F3 import rejects zero quaternions, DMX-CSV, unknown formats and > 4,000 events atomically', async () => {
  const zero = 'RACK HEADER,Position,X,Y,Z,qx,qy,qz,qw\nRACK,A,0,0,0,0,0,0,0\nHEADER,Effect Time,Position\nEVENT,1.0,A\n';
  await assert.rejects(imp.importFireworkCsv(zero), /quaternion .* zero/);
  await assert.rejects(imp.importFireworkCsv('Universe,Channel,Value,Time\n1,1,255,0\n'), (e) => e.code === 'dmx' && /Generic CSV/.test(e.message));
  await assert.rejects(imp.importFireworkCsv('foo,bar\n1,2\n'), (e) => e.code === 'unknown' && /Expected StageForge Simple CSV/.test(e.message));
  const rows = ['time_ms,time_is,x,y,z,family,r,g,b,height_m,caliber_mm'];
  for (let i = 0; i < 4001; i++) rows.push(`${1000 + i},burst,0,0,-50,peony,1,1,1,100,75`);
  await assert.rejects(imp.importFireworkCsv(rows.join('\n')), (e) => e.code === 'limit' && /4001 firework events/.test(e.message));
});

test('F3 import fuzz: oversize, malformed, NaN, NUL, formula prefixes, too many rows', async () => {
  const big = new Uint8Array(8 * 1024 * 1024 + 1).fill(0x41);
  await assert.rejects(imp.importFireworkCsv(big), (e) => e.code === 'limit');
  await assert.rejects(imp.importFireworkCsv('time_ms,time_is\n"unterminated'), /quote|format|missing/i);
  await assert.rejects(imp.importFireworkCsv(SIMPLE.replace('3000,burst', 'NaN,burst')), /finite number/);
  await assert.rejects(imp.importFireworkCsv(SIMPLE.replace('3000,burst', 'Infinity,burst')), /finite number/);
  await assert.rejects(imp.importFireworkCsv(SIMPLE.replace('peony', 'pe\u0000ony')), /NUL/);
  const formula = await imp.importFireworkCsv(SIMPLE.replace('peony', '=peony'));
  assert.equal(formula.events[0].family, 'peony', 'formula prefix stripped, never evaluated');
  const many = ['time_ms,time_is,x,y,z,family,r,g,b,height_m,caliber_mm'];
  for (let i = 0; i < 20001; i++) many.push('1,burst,0,0,0,peony,1,1,1,100,75');
  await assert.rejects(imp.importFireworkCsv(many.join('\n')), (e) => e.code === 'limit');
  for (let seed = 1; seed <= 40; seed++) {
    let s = seed;
    const rnd = () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 4294967296;
    const chars = SIMPLE.split('');
    for (let k = 0; k < 6; k++) chars[Math.floor(rnd() * chars.length)] = ',"\n;x9.-#'[Math.floor(rnd() * 10)];
    try {
      const res = await imp.importFireworkCsv(chars.join(''));
      const doc0 = edit.addFireworkRack(edit.createEmptySpectacle(), [0, 0, -20]).doc;
      edit.applyFinale3dImport(doc0, res);
    } catch (e) {
      assert.ok(e instanceof Error && e.message.length > 0, 'fuzzed input fails with a message, never a crash');
    }
  }
});

test('F3 applyFinale3dImport: atomic, validated, collision-free, undoable as one edit', async () => {
  const res = await imp.importFireworkCsv(imp.FINALE_GENERIC_SAMPLE_CSV);
  let doc = edit.addFireworkRack(edit.createEmptySpectacle(), [0, 0, -20]).doc;
  doc = edit.upsertSpectacleProgram(doc, { id: 'finale-import', durationMs: 1000 });
  const before = JSON.stringify(doc);
  const out = edit.applyFinale3dImport(doc, res);
  assert.equal(JSON.stringify(doc), before, 'input untouched');
  assert.notEqual(out.programId, 'finale-import', 'program id collision resolved');
  assert.equal(out.doc.fireworkRacks.length, 3);
  semantics.validateSpectacleSemantics({ spectacle: out.doc });
  const full = { ...doc, fireworkRacks: Array.from({ length: 63 }, (_, i) => ({ id: `r${i}`, positionM: [i, 0, -20], quaternion: [0, 0, 0, 1] })) };
  assert.throws(() => edit.applyFinale3dImport(full, res), /rack/);
  // Rack orientation + acoustics helpers.
  const rackId = out.doc.fireworkRacks[0].id;
  const o = edit.updateRackOrientation(out.doc, rackId, 30, 15);
  const deg = edit.rackOrientationDeg(o.fireworkRacks[0]);
  assert.ok(Math.abs(deg.yawDeg - 30) < 0.01 && Math.abs(deg.tiltDeg - 15) < 0.01);
  assert.ok(Math.abs(Math.hypot(...o.fireworkRacks[0].quaternion) - 1) < 1e-5);
  const a = edit.updateSpectacleAcoustics(o, { enabled: true, speedOfSoundMps: 400 });
  assert.deepEqual(a.acoustics, { enabled: true, speedOfSoundMps: 350 });
  // Shells, volleys and removal.
  const v = edit.addFireworkVolley(a, out.programId, { rackId, family: 'ring', atMs: 9000, caliberMm: 150, heightM: 140, rgb: [0, 1, 0] });
  assert.equal(v.eventIds.length, 5);
  const fan = v.doc.programs.find((p) => p.id === out.programId).fireworkEvents.filter((e) => v.eventIds.includes(e.id));
  assert.deepEqual(fan.map((e) => e.direction[0]), [-0.5, -0.259, 0, 0.259, 0.5]);
  const removed = edit.removeFireworkShellEvent(v.doc, out.programId, v.eventIds[2]);
  assert.equal(removed.programs.find((p) => p.id === out.programId).fireworkEvents.length, 8);
});

// ---------- acoustics ----------

test('F3 acoustics: delay = min(4400, d / c), gain 1 / max(1, d / 50), audio only, deterministic SHA-256 mix', async () => {
  assert.equal(bank.acousticDelayMs(343), 1000);
  assert.equal(bank.acousticDelayMs(10000), 4400);
  assert.equal(bank.acousticDelayMs(330, 300), 1000, 'c clamped to 330');
  assert.equal(bank.acousticGain(25), 1);
  assert.equal(bank.acousticGain(200), 0.25);
  assert.equal(bank.BOOM_BANK_BYTES, 9216000);
  const b1 = bank.synthesizeBoomBank();
  const b2 = bank.synthesizeBoomBank();
  assert.equal(b1.grains.length, 16);
  for (let i = 0; i < 16; i++) assert.equal(sha(b1.grains[i].left), sha(b2.grains[i].left), `grain ${i} deterministic`);

  let doc = familyShow();
  doc = edit.updateSpectacleAcoustics(doc, { enabled: true });
  const tl = startTimeline('fw', 500);
  const booms = mix.planDocumentBooms(doc, tl);
  assert.equal(booms.length, 9);
  const sys = fwMod.createFireworkSystem();
  sys.prepare(doc);
  const bursts = sys.getShowBursts({ timeline: tl, cues: [], programs: doc.programs });
  for (const boom of booms) {
    const burst = bursts.find((x) => x.key === boom.key);
    assert.equal(boom.burstShowMs, burst.showMs, 'visual break time unchanged');
    assert.ok(Math.abs(boom.soundShowMs - (burst.showMs + Math.min(4400, (boom.distanceM / 343) * 1000))) < 1e-6, 'audio shifted by d / c');
  }
  // The visual system at the break instant is the same with acoustics on or off.
  const off = edit.updateSpectacleAcoustics(doc, { enabled: false });
  const sysOff = fwMod.createFireworkSystem();
  sysOff.prepare(off);
  const t = booms[0].burstShowMs + 50;
  sys.evaluate(frameAt(doc, tl, t), req());
  sysOff.evaluate(frameAt(off, tl, t), req());
  assert.equal(JSON.stringify(sys.snapshotLive()), JSON.stringify(sysOff.snapshotLive()), 'acoustics never touch visuals');
  sys.dispose();
  sysOff.dispose();

  const makePcm = () => {
    const length = 48000 * 14;
    const channels = [new Float32Array(length), new Float32Array(length)];
    return { sampleRate: 48000, numberOfChannels: 2, length, durationMs: 14000, channels, mono: channels[0], byteLength: length * 8 };
  };
  const p1 = makePcm();
  const p2 = makePcm();
  const r1 = mix.mixFireworkBoomsIntoPcm(p1, doc, tl, [], { bank: b1 });
  mix.mixFireworkBoomsIntoPcm(p2, doc, tl, [], { bank: b2 });
  assert.equal(r1.mixed, 9);
  const h1 = sha(p1.channels[0]) + sha(p1.channels[1]);
  assert.equal(h1, sha(p2.channels[0]) + sha(p2.channels[1]), 'deterministic SHA-256');
  assert.equal(sha(p1.channels[0]), '3133784b5637a013c3ce7ba9c6151fe509dcb9cccb4e92a45936b9e83a4569a2', 'golden boom mix SHA-256');
  let peak = 0;
  for (const ch of p1.channels) for (const v of ch) peak = Math.max(peak, Math.abs(v));
  assert.ok(peak > 0.01 && peak < 1, `soft-clamped peak ${peak}`);
  const firstSample = Math.floor((booms[0].soundShowMs / 1000) * 48000);
  let early = 0;
  for (let i = 0; i < firstSample - 48; i++) early = Math.max(early, Math.abs(p1.channels[0][i]));
  assert.equal(early, 0, 'nothing is heard before the first delayed boom');
  const p3 = makePcm();
  assert.equal(mix.mixFireworkBoomsIntoPcm(p3, off, tl).enabled, false, 'disabled acoustics leave the audio untouched');
});

test('F3 acoustics: 256 MiB preflight rejects BEFORE allocation; runtime audio hook wires the offline export', async () => {
  assert.throws(() => mix.preflightBoomMix(256 * 1024 * 1024), mix.BoomMixBudgetError);
  assert.equal(mix.preflightBoomMix(1000), 1000 + bank.BOOM_BANK_BYTES);
  const huge = { sampleRate: 48000, numberOfChannels: 2, length: 1, durationMs: 1, channels: [new Float32Array(1), new Float32Array(1)], mono: new Float32Array(1), byteLength: 300 * 1024 * 1024 };
  const doc = edit.updateSpectacleAcoustics(familyShow(), { enabled: true });
  assert.throws(() => mix.mixFireworkBoomsIntoPcm(huge, doc, startTimeline('fw')), /256 MiB/);
  const host = { scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high', timeline: startTimeline('fw'), cues: [] };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  const length = 48000 * 12;
  const channels = [new Float32Array(length), new Float32Array(length)];
  await runtime.prepareAudio({ sampleRate: 48000, numberOfChannels: 2, length, durationMs: 12000, channels, mono: channels[0], byteLength: length * 8 });
  assert.ok(channels[0].some((v) => v !== 0), 'offline export audio contains the booms');
  runtime.dispose();
  const offlineExport = src('src/capture/offlineExport.ts');
  assert.match(offlineExport, /prepareAudio/);
});

test('F3 live booms: user-gesture AudioContext only, never on blackout / offline / XR', async () => {
  const runtime = src('src/spectacle/core/spectacleRuntime.ts');
  assert.match(runtime, /updateLiveBooms/);
  const panel = src('src/engine/spectaclePanelEngine.ts');
  assert.match(panel, /armLiveBoomAudio/);
  const facade = panelMod.createSpectaclePanelEngine({ current: null });
  assert.equal(typeof facade.armLiveBoomAudio, 'function');
  assert.equal(typeof facade.triggerPreviewFirework, 'function');
  assert.equal(facade.triggerPreviewFirework('r', 'peony', [1, 1, 1]), false, 'no engine → refused');
});

// ---------- purity / no-TX / lazy ----------

const F3_FILES = [
  'src/spectacle/fireworks/effectLibrary.ts',
  'src/spectacle/fireworks/shellCompiler.ts',
  'src/spectacle/fireworks/fireworkShader.ts',
  'src/spectacle/fireworks/fireworkSystem.ts',
  'src/spectacle/audio/boomBank.ts',
  'src/spectacle/audio/boomMix.ts',
  'src/importers/finale3d/finale3dImport.ts',
  'src/components/spectacle/FireworksEditor.tsx',
  'src/spectacle/core/spectacleRuntime.ts',
  'src/data/spectacleEdit.ts',
];
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');

test('F3 purity: no wall clocks, randomness or frame-delta integration in any new module', () => {
  const forbidden = [
    /\bMath\s*\.\s*random\b/, /\bperformance\s*\.\s*now\b/, /\bDate\s*\.\s*now\b/, /\bnew\s+Date\s*\(/,
    /[+-]=\s*(?:this\.)?dt(?:Sec|Ms)?\b/, /\bdtSec\b/, /[\w$)\]]\s*(?:\?\.|\.)\s*dt(?:Sec|Ms)?\b/,
    /[\w$)\]]\s*[+-]\s*(?:this\.)?dt(?:Sec|Ms)?\b/,
  ];
  for (const file of F3_FILES) {
    const code = strip(src(file));
    for (const re of forbidden) assert.doesNotMatch(code, re, `${file}: ${re}`);
  }
});

test('F3 no TX: no DMX / Art-Net / sACN / OSC / MTC output, firing export, network, device, IPC or workers', () => {
  const forbidden = [
    /\bfetch\s*\(/, /\bXMLHttpRequest\b/, /\bWebSocket\b/, /\bRTCPeerConnection\b/, /\bsendBeacon\b/, /\bEventSource\b/,
    /\bnavigator\s*\.\s*(?:serial|usb|hid|bluetooth|requestMIDIAccess)\b/, /\bipcRenderer\b/, /\bstageforgeDesktop\b/,
    /\bnew\s+(?:Shared)?Worker\s*\(/, /new\s+URL\([^)]*import\.meta\.url/, /\bimport\(\s*[^'"\s)]/,
    /from\s+['"][^'"]*\/(?:dmx|showControl)\//, /\bsendArtNet|\bsendSacn|\bsendOsc|\bsendMtc|\bartNetSend/i,
    /\bexportFiring|\bfiringExport|\bdownloadScript|\bshowDownload/i, /\bURL\.createObjectURL\b/, /\bshowSaveFilePicker\b/,
  ];
  for (const file of F3_FILES) {
    const code = strip(src(file));
    for (const re of forbidden) assert.doesNotMatch(code, re, `${file}: ${re}`);
  }
  assert.equal(imp.FINALE3D_IMPORT_SENTINEL, 'stageforge.import.finale3d.v1');
  assert.equal(lib.FIREWORKS_SENTINEL, 'stageforge.spectacle.fireworks.v1');
  assert.equal(bank.ACOUSTICS_SENTINEL, 'stageforge.spectacle.acoustics.v1');
});

test('F3 lazy loading: fireworks auto-load via literal dynamic import, XR lazy module, panel slot + bundle guards', async () => {
  const runtime = src('src/spectacle/core/spectacleRuntime.ts');
  assert.match(runtime, /import\('\.\.\/fireworks\/fireworkSystem'\)/);
  assert.match(runtime, /import\('\.\.\/audio\/boomMix'\)/);
  const { XR_LAZY_PRECACHE_MODULES } = await import(new URL('scripts/xr-lazy-modules.mjs', ROOT).href);
  const fw = XR_LAZY_PRECACHE_MODULES.find((m) => m.id === 'fireworkSystem');
  assert.ok(fw && fw.chunkPattern.test('assets/fireworkSystem-abc123.js'));
  const panel = src('src/components/spectacle/SpectacleBuilderPanel.tsx');
  assert.match(panel, /React\.lazy\(\(\) => import\('\.\/FireworksEditor'\)\)/);
  assert.match(panel, /data-spectacle-slot=\{SPECTACLE_PANEL_SLOTS\[1\]\.id\}/);
  const editor = src('src/components/spectacle/FireworksEditor.tsx');
  assert.doesNotMatch(editor, /import \{[^}]*\} from '\.\/spectacleUi'/, 'value import would make the panel chunk re-export it');
  assert.match(editor, /Speed-of-Sound Delay \(\{speed\} m\/s\)/, 'L11: the label shows the live configured speed');
  assert.match(editor, /Add 5-Shell Fan Volley/);
  assert.match(editor, /Commit to Show/);
  const bundle = src('scripts/check-bundle.mjs');
  for (const s of ['fireworks', 'finale3d', 'acoustics']) assert.ok(bundle.includes(`stageforge\\.${s === 'finale3d' ? 'import' : 'spectacle'}\\.${s}\\.v1`), s);
  for (const f of ['App.tsx', 'engine/StageEngine.ts']) assert.doesNotMatch(src(`src/${f}`), /fireworks\/|finale3d|audio\/boom/, `${f}: no static F3 import`);
});

// ======================= QA Round 1 regressions (H1, M1–M5, L1–L11) =======================

const makeTrack = (durationMs, numberOfChannels = 2, sampleRate = 48000) => {
  const length = Math.round((durationMs / 1000) * sampleRate);
  const channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  return { sampleRate, numberOfChannels, length, durationMs, channels, mono: channels[0], byteLength: length * 4 * numberOfChannels };
};
const trackSha = (t) => t.channels.map((c) => sha(c)).join('|');
const HOUR_MS = 3_600_000;

test('H1: 1-hour LTC / time-map offset — booms land at the exact media sample; out-of-range booms are counted', async () => {
  const doc = edit.updateSpectacleAcoustics(familyShow(), { enabled: true });
  // The take runs at show time 01:00:00.500; media time m maps to show time m + 1 h.
  const tlLtc = startTimeline('fw', HOUR_MS + 500, HOUR_MS + 120000);
  const tlRef = startTimeline('fw', 500);
  const host = { scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high', timeline: tlLtc, cues: [] };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  runtime.setTimeMapHook((mediaMs) => mediaMs + HOUR_MS);
  assert.ok(Math.abs(runtime.showToMediaMs(HOUR_MS + 5000, 12000) - 5000) < 1e-6, 'bisection inverts the time map');
  assert.ok(Number.isNaN(runtime.showToMediaMs(5000, 12000)), 'show time before the track maps outside');
  assert.ok(Number.isNaN(runtime.showToMediaMs(HOUR_MS + 12001, 12000)), 'show time after the track maps outside');

  // 6.5 s of media: the later booms fall past the end of the track.
  const DURATION = 6500;
  const plan = mix.planDocumentBooms(doc, tlLtc);
  assert.equal(plan.length, 9);
  const live = makeTrack(DURATION);
  await runtime.prepareAudio(live);
  const report = runtime.getBoomMixReport();
  const sr = 48000;
  const expectedDropped = plan.filter((b) => Math.round(((b.soundShowMs - HOUR_MS) / 1000) * sr) >= live.length).length;
  assert.ok(expectedDropped > 0 && expectedDropped < 9, `fixture really straddles the track end (${expectedDropped})`);
  assert.equal(report.droppedOutOfRange, expectedDropped, 'out-of-range booms are reported, not silently lost');
  assert.equal(report.mixed + report.droppedOutOfRange, report.booms);

  // Exact placement: identical to mixing the same take with show time == media time (no time map).
  const ref = makeTrack(DURATION);
  const refReport = mix.mixFireworkBoomsIntoPcm(ref, doc, tlRef);
  assert.equal(refReport.droppedOutOfRange, expectedDropped);
  assert.equal(trackSha(live), trackSha(ref), 'every boom lands on the exact media sample offset');
  const first = Math.round(((plan[0].soundShowMs - HOUR_MS) / 1000) * sr);
  const firstNonZero = live.channels[0].findIndex((v) => v !== 0);
  assert.ok(firstNonZero >= first && firstNonZero < first + 48, `first boom sample ${firstNonZero} vs ${first}`);

  // Exporting the same track again never stacks the booms (L9).
  await runtime.prepareAudio(live);
  assert.equal(trackSha(live), trackSha(ref), 'a second export of the same PCM track is a no-op');

  // The analyzer's audio offset (track = media + offset) shifts the mix by exactly that much.
  const shifted = makeTrack(DURATION);
  await runtime.prepareAudio(shifted, { audioOffsetMs: 250 });
  const refShifted = makeTrack(DURATION);
  mix.mixFireworkBoomsIntoPcm(refShifted, doc, tlRef, [], { pcmOffsetMs: -250 });
  assert.equal(trackSha(shifted), trackSha(refShifted), 'audio offset honoured');

  // Without a time map the mapper is the identity over half-open `[0, pcmDurationMs)` (`R11-L1`/`R12-H1`).
  runtime.setTimeMapHook(null);
  assert.equal(runtime.showToMediaMs(5, 10), 5);
  assert.ok(Number.isNaN(runtime.showToMediaMs(10, 10)), 'half-open upper bound excludes exact end');
  assert.ok(Number.isNaN(runtime.showToMediaMs(1234.5, 10)), 'values past durationMs return NaN');
  const none = mix.mixBoomsIntoPcm(makeTrack(1000), plan, { showToPcmMs: () => NaN });
  assert.deepEqual([none.mixed, none.droppedOutOfRange], [0, 9]);
  runtime.dispose();
});

test('L9: offline booms mix into front L/R only (never centre / LFE / surrounds); mono gets L+R', () => {
  const doc = edit.updateSpectacleAcoustics(familyShow(), { enabled: true });
  const tl = startTimeline('fw', 500);
  const surround = makeTrack(12000, 6);
  const r = mix.mixFireworkBoomsIntoPcm(surround, doc, tl);
  assert.ok(r.mixed > 0);
  assert.ok(surround.channels[0].some((v) => v !== 0) && surround.channels[1].some((v) => v !== 0), 'L / R carry the booms');
  for (let c = 2; c < 6; c++) assert.ok(surround.channels[c].every((v) => v === 0), `channel ${c} untouched`);
  const stereo = makeTrack(12000, 2);
  mix.mixFireworkBoomsIntoPcm(stereo, doc, tl);
  assert.equal(sha(surround.channels[0]), sha(stereo.channels[0]), 'front pair identical to a stereo mix');
  const mono = makeTrack(12000, 1);
  mix.mixFireworkBoomsIntoPcm(mono, doc, tl);
  assert.ok(mono.channels[0].some((v) => v !== 0));
});

function linearGrid(r, g, b) {
  const cr = Math.max(0, Math.min(1, r));
  const cg = Math.max(0, Math.min(1, g));
  const cb = Math.max(0, Math.min(1, b));
  const sum = cr + cg + cb;
  const cell = { y: 0.2126 * cr + 0.7152 * cg + 0.0722 * cb, r: cr, g: cg, b: cb, redRatio: sum > 1e-6 ? cr / sum : 0, redMetric: Math.max(0, (cr - cg - cb) * 320) };
  return { cols: 1, rows: 1, whole: cell, cells: [cell] };
}

test('M1: star ignitions feed the governor; ignition ramp follows g; 120 shells/s composite stays <= 3 general / <= 3 red flashes/s', async () => {
  const one = comp.compileShell({ id: 'i', rackId: 'r', family: 'peony', launchMs: 0, burstMs: 2000, direction: [0, 1, 0], burstHeightM: 100, sizeM: 90, rgb: [1, 0, 0] }, { id: 'r', positionM: [0, 0, -60], quaternion: [0, 0, 0, 1] }, 'i');
  const acc = () => ({ r: 0, g: 0, b: 0 });
  const a = acc();
  fwMod.FireworkSystem.ignition(one, 0.025, 300, a);
  assert.ok(a.r > 0 && Math.abs(a.r - 300 * shader.STAR_FRAME_LUMA * 0.5) < 1e-12, 'half-way up the ignition ramp');
  const b = acc();
  fwMod.FireworkSystem.ignition(one, 0.06, 300, b);
  assert.equal(b.r + b.g + b.b, 0, 'no ignition light after 50 ms');
  const sys = fwMod.createFireworkSystem();
  const doc0 = familyShow();
  sys.prepare(doc0);
  const tl0 = startTimeline('fw');
  sys.evaluate(frameAt(doc0, tl0, 5200), req());
  sys.applyGain(0);
  assert.equal(sys.starMaterial.uniforms.uIgnGain.value, 0, 'governor g = 0 → ignition fully suppressed');
  assert.equal(sys.starMaterial.uniforms.uGain.value, 0.4, 'post-ignition visibility floor');
  assert.equal(sys.trailMaterial.uniforms.uIgnGain.value, 0);
  sys.evaluate(frameAt(doc0, tl0, 5200, { master: 0.0005 }), req());
  sys.applyGain(1);
  assert.deepEqual([sys.starMaterial.uniforms.uGain.value, sys.starMaterial.uniforms.uIgnGain.value, sys.headMaterial.uniforms.uStarGain.value], [0, 0, 0], 'master <= 0.001 → 0');
  sys.evaluate({ ...frameAt(doc0, tl0, 5200), blackedOut: true }, req());
  sys.applyGain(1);
  assert.equal(sys.starMaterial.uniforms.uGain.value + sys.starMaterial.uniforms.uIgnGain.value, 0, 'blackout → 0');
  assert.match(shader.createStarMaterial(sys.shared).vertexShader, /sfGain\(age\)/, 'the star shader scales by the governed ignition gain');
  sys.dispose();

  // 120 shells/s barrage for 4 s, red / white alternating: governed room light + rendered star emission.
  let doc = edit.addFireworkRackRow(edit.createEmptySpectacle(9), 12, 120, -80, 0).doc;
  const events = [];
  for (let i = 0; i < 480; i++) {
    const burstMs = 1500 + Math.round(i * (1000 / 120));
    const lift = lib.solveLiftTimeMs(150, 300);
    events.push({ id: `b${i}`, rackId: doc.fireworkRacks[i % 12].id, family: lib.FIREWORK_FAMILIES[i % 9], launchMs: Math.max(0, burstMs - lift), burstMs, direction: [0, 1, 0], burstHeightM: 150, sizeM: 180, rgb: i % 2 ? [1, 0, 0] : [1, 1, 1] });
  }
  doc = { ...doc, programs: [{ id: 'barrage', durationMs: 14000, fireworkEvents: events }] };
  const host = { scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high', timeline: startTimeline('barrage', 0), cues: [] };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  const fw = runtime.getSubsystem('fireworks');
  const gov = runtime.governor.result;
  const stars = acc();
  const composite = [];
  let peakIgnition = 0;
  let peakStars = 0;
  for (let t = 0; t <= 8000; t += 1000 / 120) {
    host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = t;
    runtime.evaluate(t, 1 / 120, false);
    fw.sampleStarEmission(stars);
    peakStars = Math.max(peakStars, stars.r + stars.g + stars.b);
    const raw = acc();
    for (const l of fw.live) fwMod.FireworkSystem.ignition(l.shell, (l.t - l.shell.emitMs) / 1000, l.stars, raw);
    peakIgnition = Math.max(peakIgnition, raw.r);
    composite.push([t, gov.r + stars.r, gov.g + stars.g, gov.b + stars.b]);
  }
  console.log(`# M1 barrage: peak ignition ${peakIgnition.toFixed(4)}, peak star emission ${peakStars.toFixed(4)}`);
  assert.ok(peakIgnition > 0.01, `dense ignitions reach the 'fireworks' channel (${peakIgnition.toFixed(4)})`);
  assert.ok(peakStars > 0.05, `the composite really contains star emission (${peakStars.toFixed(3)})`);
  // Full-frame framing plus smaller view coverages (so frame saturation can never hide a flash).
  for (const scale of [1, 0.5, 0.25, 0.1]) {
    const rate = probe.analyzeRollingFlashRate(composite.map(([t, r, g, bl]) => ({ timeMs: t, grid: linearGrid(r * scale, g * scale, bl * scale) })));
    assert.ok(rate.maxGeneralFlashesPerSec <= 3, `x${scale}: composite general flashes/s ${rate.maxGeneralFlashesPerSec}`);
    assert.ok(rate.maxRedFlashesPerSec <= 3, `x${scale}: composite saturated-red flashes/s ${rate.maxRedFlashesPerSec}`);
  }
  runtime.dispose();
});

// ---------- M5 / M2 / M3 / L8 / L9: LiveBoomScheduler on a fake AudioContext ----------

function fakeAudio() {
  const log = { starts: [], stops: 0, srcDisconnects: 0, gainDisconnects: 0, sources: [], gains: [] };
  const ctx = {
    state: 'running', currentTime: 10, destination: { node: 'destination' },
    createBuffer: () => ({ copyToChannel() {} }),
    createBufferSource() {
      const src = {
        buffer: null, onended: null, stopped: false, disconnected: false,
        connect() {}, disconnect() { this.disconnected = true; log.srcDisconnects++; },
        start(when) { log.starts.push({ src: this, when }); },
        stop() { this.stopped = true; log.stops++; },
      };
      log.sources.push(src);
      return src;
    },
    createGain() {
      const g = { gain: { value: 1 }, connected: null, disconnected: false, connect(n) { this.connected = n; }, disconnect() { this.disconnected = true; log.gainDisconnects++; } };
      log.gains.push(g);
      return g;
    },
  };
  return { ctx, log };
}
const boomAt = (key, ms, gain = 1) => ({ key, eventId: key, burstShowMs: ms, soundShowMs: ms, delayMs: 0, distanceM: 50, gain, grain: 0 });
const PLAN = [boomAt('k1', 1000, 0.11), boomAt('k2', 1100, 0.12), boomAt('k3', 2000, 0.13), boomAt('k4', 3000, 0.14)];
const startedKeys = (log, plan, master = 1) => log.gains.map((g) => plan.find((b) => Math.abs(b.gain * mix.BOOM_MIX_LEVEL * master - g.gain.value) < 1e-9)?.key);
const runClock = (s, from, to, step = 10, extra = {}) => { for (let t = from; t <= to; t += step) s.update({ showMs: t, gated: false, ...extra }); };

test('M5: live booms — forward playback, seek forward / backward, pause, each boom started exactly once', () => {
  const { ctx, log } = fakeAudio();
  const s = new mix.LiveBoomScheduler(ctx);
  s.setPlan(PLAN);
  runClock(s, 0, 3500);
  assert.deepEqual(startedKeys(log, PLAN), ['k1', 'k2', 'k3', 'k4'], 'forward: every boom once, in order');
  assert.ok(Math.abs(log.starts[0].when - (ctx.currentTime + 0.2)) < 0.011, 'scheduled with the look-ahead delay on the context clock');
  for (let i = 0; i < 50; i++) s.update({ showMs: 3500, gated: false });
  assert.equal(log.starts.length, 4, 'pause starts nothing');

  const f = fakeAudio();
  const sf = new mix.LiveBoomScheduler(f.ctx);
  sf.setPlan(PLAN);
  runClock(sf, 0, 600);
  sf.update({ showMs: 2500, gated: false });
  runClock(sf, 2510, 3300);
  assert.deepEqual(startedKeys(f.log, PLAN), ['k4'], 'seek forward skips passed booms');
  sf.update({ showMs: 900, gated: false });
  assert.equal(f.log.sources[0].stopped, true, 'k4 voice stopped on the backward seek');
  assert.ok(f.log.sources[0].disconnected && f.log.gains[0].disconnected, 'and disconnected (M3)');
  runClock(sf, 910, 1200);
  assert.deepEqual(startedKeys(f.log, PLAN), ['k4', 'k1', 'k2'], 'seek backward re-arms the earlier booms once');
  s.dispose();
  sf.dispose();
});

test('L8: <= 30 ms backward clock jitter keeps playing booms; larger backward jumps are seeks', () => {
  const { ctx, log } = fakeAudio();
  const s = new mix.LiveBoomScheduler(ctx);
  s.setPlan(PLAN);
  runClock(s, 0, 1050);
  assert.equal(s.getVoiceCount(), 2);
  s.update({ showMs: 1030, gated: false });
  s.update({ showMs: 1022, gated: false });
  assert.equal(log.stops, 0, 'jitter never stops playing booms');
  assert.equal(s.getVoiceCount(), 2);
  runClock(s, 1040, 1080);
  assert.deepEqual(startedKeys(log, PLAN), ['k1', 'k2'], 'no duplicate starts after jitter');
  s.update({ showMs: 1030, gated: false });
  assert.equal(log.stops, 2, 'a 50 ms backward jump is a seek');
  s.dispose();
});

test('M2: mid-playback setPlan (document edit / render-tier switch) never double-plays an already-triggered boom', () => {
  const { ctx, log } = fakeAudio();
  const s = new mix.LiveBoomScheduler(ctx);
  s.setPlan(PLAN);
  runClock(s, 0, 1050);
  assert.deepEqual(startedKeys(log, PLAN), ['k1', 'k2']);
  const edited = [boomAt('k1', 1000, 0.11), boomAt('k2', 1102, 0.12), boomAt('k5', 2500, 0.15), boomAt('k4', 3000, 0.14)]; // sorted like planBooms
  s.setPlan(edited);
  runClock(s, 1060, 1300);
  s.setPlan(edited.map((b) => ({ ...b })));
  runClock(s, 1310, 3500);
  const keys = startedKeys(log, [...PLAN, ...edited]);
  for (const k of new Set(keys)) assert.equal(keys.filter((x) => x === k).length, 1, `${k} started once`);
  assert.deepEqual(keys, ['k1', 'k2', 'k5', 'k4'], 'zero duplicate starts; later booms still play');
  s.dispose();
});

test('M5: blackout / gating stops and disconnects every voice; dispose disconnects source AND gain (M3); onended releases', () => {
  const { ctx, log } = fakeAudio();
  const s = new mix.LiveBoomScheduler(ctx);
  s.setPlan(PLAN);
  runClock(s, 0, 1050);
  assert.equal(s.getVoiceCount(), 2);
  s.update({ showMs: 1060, gated: true });
  assert.equal(s.getVoiceCount(), 0, 'blackout: silent');
  assert.equal(log.stops, 2);
  assert.deepEqual([log.srcDisconnects, log.gainDisconnects], [2, 2], 'blackout disconnects both nodes');
  runClock(s, 1900, 2100);
  assert.equal(s.getVoiceCount(), 1);
  const v = log.sources.at(-1);
  v.onended();
  assert.equal(s.getVoiceCount(), 0);
  assert.ok(v.disconnected && log.gains.at(-1).disconnected, 'onended disconnects source + gain');
  runClock(s, 2800, 3050);
  const before = [log.srcDisconnects, log.gainDisconnects];
  s.dispose();
  assert.deepEqual([log.srcDisconnects, log.gainDisconnects], [before[0] + 1, before[1] + 1], 'dispose disconnects both nodes');
  const sus = fakeAudio();
  sus.ctx.state = 'suspended';
  const ss = new mix.LiveBoomScheduler(sus.ctx);
  ss.setPlan(PLAN);
  runClock(ss, 0, 3500);
  assert.equal(sus.log.starts.length, 0, 'a suspended context is silent');
  assert.equal(ss.schedulePreview(0, 1, 1), false);
});

test('L9 / M5: live boom gain follows the spectacle master; 32-voice cap drops are retried, never marked played (L8)', () => {
  const { ctx, log } = fakeAudio();
  const s = new mix.LiveBoomScheduler(ctx);
  s.setPlan([boomAt('m', 1000, 0.8)]);
  runClock(s, 700, 850, 10, { master: 0.5 });
  assert.ok(Math.abs(log.gains[0].gain.value - 0.8 * mix.BOOM_MIX_LEVEL * 0.5) < 1e-12, 'gain × master');
  s.update({ showMs: 860, gated: false, master: 0.25 });
  assert.ok(Math.abs(log.gains[0].gain.value - 0.8 * mix.BOOM_MIX_LEVEL * 0.25) < 1e-12, 'playing voice follows master changes');
  s.update({ showMs: 870, gated: false, master: 0 });
  assert.equal(s.getVoiceCount(), 0, 'master 0 silences');

  const cap = fakeAudio();
  const sc = new mix.LiveBoomScheduler(cap.ctx);
  const many = Array.from({ length: 40 }, (_, i) => boomAt(`c${i}`, 1000 + i, (i + 1) / 64));
  sc.setPlan(many);
  sc.update({ showMs: 700, gated: false });
  sc.update({ showMs: 850, gated: false });
  assert.equal(cap.log.starts.length, mix.LIVE_BOOM_MAX_VOICES, '32-voice cap');
  assert.equal(sc.getVoiceCount(), 32);
  for (const src of cap.log.sources.slice(0, 5)) src.onended();
  sc.update({ showMs: 860, gated: false });
  assert.equal(cap.log.starts.length, 37, 'capped booms were not marked played: they start once voices free up');
  const keys = startedKeys(cap.log, many);
  assert.equal(new Set(keys).size, keys.length, 'no duplicates');
  sc.dispose();
});

test('M5 runtime: live booms play once on the show clock, never in XR / offline / blackout; edits & tier switches never double-play; dispose detaches', async () => {
  const doc = edit.updateSpectacleAcoustics(familyShow(), { enabled: true });
  const mk = (extra = {}) => ({ scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high', timeline: startTimeline('fw', 0), cues: [], ...extra });
  const tick = (runtime, host, t, dark = false) => { host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = t; runtime.evaluate(t, 1 / 60, dark); };

  const host = mk();
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  const { ctx, log } = fakeAudio();
  runtime.setLiveAudioContext(ctx);
  const plan = mix.planDocumentBooms(doc, host.timeline);
  for (let t = 0; t < 5000; t += 16) tick(runtime, host, t);
  const prog = doc.programs[0];
  const edited = { ...doc, programs: [{ ...prog, fireworkEvents: prog.fireworkEvents.map((e, i) => (i === 0 ? { ...e, rgb: [0, 1, 0] } : e)) }] };
  await runtime.prepare(edited);
  for (let t = 5000; t < 7000; t += 16) tick(runtime, host, t);
  host.renderTier = 'low';
  for (let t = 7000; t < 12000; t += 16) tick(runtime, host, t);
  assert.equal(log.starts.length, plan.length, `every boom started exactly once (${log.starts.length} / ${plan.length})`);

  for (const [label, extra, dark] of [['XR', { webXrLease: true }, false], ['offline', { offlineSession: true }, false], ['blackout', {}, true]]) {
    const h = mk(extra);
    const r = runtimeMod.createSpectacleRuntime(h);
    await r.prepare(doc);
    const fa = fakeAudio();
    r.setLiveAudioContext(fa.ctx);
    for (let t = 0; t < 12000; t += 16) tick(r, h, t, dark);
    assert.equal(fa.log.starts.length, 0, `${label}: no live booms`);
    r.dispose();
  }

  const hm = mk({ spectacleMaster: 0.5 });
  const rm = runtimeMod.createSpectacleRuntime(hm);
  await rm.prepare(doc);
  const fm = fakeAudio();
  rm.setLiveAudioContext(fm.ctx);
  for (let t = 0; t < 12000; t += 16) tick(rm, hm, t);
  const expected = plan.map((b) => (b.gain * mix.BOOM_MIX_LEVEL * 0.5).toFixed(9)).sort();
  assert.deepEqual(fm.log.gains.map((g) => g.gain.value.toFixed(9)).sort(), expected, 'live voices scaled by the spectacle master');
  rm.dispose();

  const playing = log.sources.filter((s) => !s.disconnected).length;
  const before = log.gainDisconnects;
  runtime.dispose();
  assert.equal(log.gainDisconnects - before, playing, 'runtime dispose disconnects every voice gain');
  assert.ok(log.sources.every((s) => s.disconnected), 'and every voice source');
});

test('M3: one page-level AudioContext shared across panel facade remounts', () => {
  const Orig = globalThis.AudioContext;
  let made = 0;
  globalThis.AudioContext = class { constructor() { made++; this.state = 'running'; } resume() { return Promise.resolve(); } };
  try {
    const seen = [];
    const engine = { spectacle: { setLiveAudioContext(c) { seen.push(c); } } };
    for (let i = 0; i < 5; i++) assert.equal(panelMod.createSpectaclePanelEngine({ current: engine }).armLiveBoomAudio(), true);
    assert.equal(made, 1, 'remounting the panel never allocates another AudioContext');
    assert.ok(seen.every((c) => c === seen[0]));
    assert.equal(panelMod.getSharedLiveBoomAudioContextForTests(), seen[0]);
  } finally {
    globalThis.AudioContext = Orig;
  }
  const rt = src('src/spectacle/core/spectacleRuntime.ts');
  assert.match(rt.slice(rt.lastIndexOf('  dispose(): void {')), /setLiveAudioContext\(null\)/, 'runtime dispose detaches the context');
});

test('L7: Test Launch refused during blackout; preview boom uses the rack quaternion + the visual shell caliber rounding', async () => {
  let doc = edit.addFireworkRack(edit.createEmptySpectacle(2), [0, 0, -40]).doc;
  const rackId = doc.fireworkRacks[0].id;
  doc = edit.updateRackOrientation(doc, rackId, 0, 60);
  doc = edit.updateSpectacleAcoustics(doc, { enabled: true });
  const host = { scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high' };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  const { ctx, log } = fakeAudio();
  runtime.setLiveAudioContext(ctx);
  host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = 1000;
  runtime.evaluate(0, 1 / 60, true);
  assert.equal(runtime.triggerPreviewFirework(rackId, { family: 'peony' }), false, 'blackout: refused');
  assert.equal(log.starts.length, 0);
  host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = 1016;
  runtime.evaluate(0, 1 / 60, false);
  assert.equal(runtime.triggerPreviewFirework(rackId, { family: 'peony', caliberMm: 137, heightM: 120 }), true);
  assert.equal(log.starts.length, 1);
  const fw = runtime.getSubsystem('fireworks');
  const burst = fw.previewBurst({ rackId, family: 'peony', rgb: [1, 1, 1], heightM: 120, caliberMm: 137, startClockMs: 1016 });
  assert.ok(Math.abs(burst.burstM[2] - -40) > 5, `the 60° tilted rack throws the break sideways (z ${burst.burstM[2]})`);
  const listener = mix.listeningPosition(doc);
  const d = Math.hypot(...burst.burstM.map((v, i) => v - listener[i]));
  const wantSec = (burst.liftMs + bank.acousticDelayMs(d, 343)) / 1000;
  assert.ok(Math.abs(log.starts[0].when - (ctx.currentTime + wantSec)) < 1e-9, 'boom delay = visual lift + d / c from the visual burst point');
  runtime.dispose();
});

test('M4: Finale qx/qy/qz/qw are conjugated Z-up → Y-up (a Finale pan about Z becomes a StageForge yaw about Y)', async () => {
  const h = (40 * Math.PI) / 180;
  const q = imp.finaleQuaternionToYUp([0, 0, Math.sin(h), Math.cos(h)]);
  for (const [i, want] of [0, Math.sin(h), 0, Math.cos(h)].entries()) assert.ok(Math.abs(q[i] - want) < 1e-12, `component ${i}: ${q[i]} vs ${want}`);
  const toYUp = (v) => [v[0], v[2], -v[1]];
  for (const raw of [[0.3, -0.2, 0.5, 0.78], [0.1, 0.9, -0.2, 0.3], [-0.6, 0.1, 0.1, 0.7]]) {
    const qf = comp.normalizeQuaternion(raw);
    const qs = imp.finaleQuaternionToYUp(qf);
    for (const v of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.3, -0.7, 0.2]]) {
      const a = toYUp(comp.rotateByQuaternion(qf, v));
      const b = comp.rotateByQuaternion(qs, toYUp(v));
      for (let i = 0; i < 3; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-9, 'rotate-then-convert == convert-then-rotate');
    }
  }
  const s = Math.SQRT1_2;
  const csv = `RACK HEADER,Position,X,Y,Z,qx,qy,qz,qw\nRACK,P,0,40,0,0,0,${s},${s}\nHEADER,Effect Time,Position,Effect Description\nEVENT,3.0,P,Red Peony 100mm\n`;
  const res = await imp.importFireworkCsv(csv);
  const deg = edit.rackOrientationDeg(res.racks[0]);
  assert.ok(Math.abs(Math.abs(deg.yawDeg) - 90) < 0.01 && Math.abs(deg.tiltDeg) < 0.01, `yaw ${deg.yawDeg} tilt ${deg.tiltDeg}`);
});

test('L3 / L10: Finale ±2000 m rejected; row-type markers only from structure; mines break at launch', async () => {
  await assert.rejects(imp.importFireworkCsv('RACK HEADER,Position,X,Y,Z\nRACK,Far,2500,0,0\nHEADER,Effect Time,Position\nEVENT,3.0,Far\n'), (e) => e.code === 'value' && /±2000 m/.test(e.message));
  await assert.rejects(imp.importFireworkCsv('Effect Time,Position,X,Y,Z,Effect Description\n3.0,P,0,-2100,0,Peony\n'), /±2000 m/);
  const plain = await imp.importFireworkCsv('Position,Effect Time,Effect Description\nRack,3.0,Red Peony 100mm\nEvent,4.0,Blue Willow 125mm\n');
  assert.equal(plain.events.length, 2, 'a position named "Rack" / "Event" is data, not a marker');
  assert.deepEqual(plain.racks.map((r) => r.label), ['Rack', 'Event']);
  const typed = await imp.importFireworkCsv('Row Type,Position,X,Y,Z,Effect Time,Effect Description\nRack,Barge,10,40,0,,\nEvent,Barge,,,,3.0,Red Peony 100mm\n');
  assert.equal(typed.events.length, 1, 'a Row Type column enables typed rows');
  assert.deepEqual(typed.racks[0].positionM, [10, 0, -40]);
  const mine = await imp.importFireworkCsv('Ignition Time,Prefire,Position,Effect Description\n1.0,2.0,P,Gold Mine 75mm\n');
  assert.equal(mine.events[0].family, 'mine');
  assert.equal(mine.events[0].burstMs, mine.events[0].launchMs, 'mine breaks at launch');
  assert.ok(mine.report.warnings.some((w) => /mine/.test(w)), 'and the report says so');
});

test('L2 / L4 / L5: import cap pre-check, roll preserved across Yaw/Tilt edits, 7 s program tail covers willows', async () => {
  const base = edit.addFireworkRack(edit.createEmptySpectacle(), [0, 0, -40]).doc;
  const rackId = base.fireworkRacks[0].id;
  const full = { ...base, programs: [{ id: 'p', durationMs: 10000, fireworkEvents: Array.from({ length: 3998 }, (_, i) => ({ id: `e${i}`, rackId, family: 'peony', launchMs: 0, burstMs: 1000, direction: [0, 1, 0], burstHeightM: 100, sizeM: 60, rgb: [1, 1, 1] })) }] };
  const res = await imp.importFireworkCsv(imp.FINALE_GENERIC_SAMPLE_CSV);
  assert.match(edit.fireworkImportCapProblem(full, res.racks.length, res.events.length), /4002 firework events/);
  assert.equal(edit.fireworkImportCapProblem(base, res.racks.length, res.events.length), null);
  assert.throws(() => edit.applyFinale3dImport(full, res), /4002 firework events/);
  const roll = (25 * Math.PI) / 360;
  const withRoll = comp.multiplyQuaternions(edit.yawPitchToQuaternion(10, 20), [0, 0, Math.sin(roll), Math.cos(roll)]);
  const doc = { ...base, fireworkRacks: [{ ...base.fireworkRacks[0], quaternion: comp.normalizeQuaternion(withRoll) }] };
  const edited = edit.updateRackOrientation(doc, rackId, 45, 30);
  const q = edited.fireworkRacks[0].quaternion;
  const deg = edit.rackOrientationDeg(edited.fireworkRacks[0]);
  assert.ok(Math.abs(deg.yawDeg - 45) < 0.05 && Math.abs(deg.tiltDeg - 30) < 0.05, `yaw ${deg.yawDeg} tilt ${deg.tiltDeg}`);
  const yx = edit.yawPitchToQuaternion(45, 30);
  const residual = comp.multiplyQuaternions([-yx[0], -yx[1], -yx[2], yx[3]], q);
  assert.ok(Math.abs(Math.abs(residual[2]) - Math.sin(roll)) < 1e-4, `roll preserved (${residual})`);
  assert.equal(edit.F3_DEFAULT_SHELL_TAIL_MS, 7000);
  const w = edit.addFireworkShellEvent(edit.upsertSpectacleProgram(base, { id: 'w', durationMs: 1000 }), 'w', { rackId, family: 'willow', atMs: 5000, caliberMm: 150, heightM: 150, rgb: [1, 0.6, 0.2] }).doc;
  const prog = w.programs.find((p) => p.id === 'w');
  const compiled = comp.compileFireworkProgram(prog, new Map(w.fireworkRacks.map((r) => [r.id, r])), { tier: 'high' });
  const willow = compiled.shells[0];
  assert.ok(willow.endMs - willow.burstMs > 6000, `willow really lives > 6 s (${willow.endMs - willow.burstMs} ms)`);
  assert.ok(prog.durationMs >= willow.endMs, `program ${prog.durationMs} ms covers the willow end ${willow.endMs} ms`);
});

test('L1 / L2 / L6 / L11: editor size pre-check, stale report cleared, lift warning, aria-labelled remove, live speed label', () => {
  const editor = src('src/components/spectacle/FireworksEditor.tsx');
  const sizeAt = editor.indexOf('file.size > CSV_MAX_BYTES');
  assert.ok(sizeAt > 0 && sizeAt < editor.indexOf('file.arrayBuffer()'), 'L1: size checked before reading');
  assert.match(editor, /onChange=\{\(e\) => \{[\s\S]*?inputRevRef\.current \+= 1;[\s\S]*?analysisRevRef\.current \+= 1;[\s\S]*?setText\(e\.currentTarget\.value\);[\s\S]*?setBytes\(null\);[\s\S]*?setFileName\(null\);[\s\S]*?setResult\(null\);/, 'L2/R11-M9: editing invalidates revisions and clears stale report');
  assert.match(editor, /const loadSample = async \(\) => \{[\s\S]*?setLoadingSample\(true\);[\s\S]*?setText\(''\);[\s\S]*?setResult\(null\);[\s\S]*?await import\(/, 'R12-M6: Load sample clears prior CSV & result and locks controls before await');
  assert.match(editor, /disabled=\{busy \|\| loadingSample \|\| \(!bytes && !text\.trim\(\)\)\}/, 'R12-M6: Analyze disabled while sample is loading');
  assert.match(editor, /disabled=\{!result \|\| loadingSample\}/, 'R12-M6: Commit disabled while sample is loading');
  assert.match(editor, /api\.fireworkImportCapProblem\(doc, res\.racks\.length, res\.events\.length\)/, 'L2: Analyze pre-checks SPECTACLE_LIMITS');
  assert.match(editor, /data-testid="f3-lift-warning"/, 'L6: lift-shortened warning');
  assert.match(editor, /aria-label=\{`Remove \$\{s\.family\} shell/, 'L11: aria-label on ✕');
  assert.match(editor, /Speed-of-Sound Delay \(\{speed\} m\/s\)/, 'L11: live speed');
});
