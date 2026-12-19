import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { after, test } from 'node:test';
import { zipSync, strToU8 } from 'fflate';
import { createServer } from 'vite';

/**
 * Sprint F4: drone swarm, procedural formations (`sf-formations-1`), continuous clearance QA and the Skybrush /
 * CSV importers. `.sf-trajectory` codec round trip + rejections, seek == linear playback, fast-crossing detection
 * between ticks, all 7 shapes within flight limits, unsafe morph repair, the 1,000-drone compile budget + golden
 * SHA-256, 2,048-drone evaluation / upload budgets, .skyc / .skyb (v1 + v2 CRC) / CSV importers with bounded ZIP
 * and fuzz coverage, runtime draw / light / blackout / governor budgets and the authoring API.
 */
const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom', optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const THREE = await compiler.ssrLoadModule('three');
const T = await compiler.ssrLoadModule('/src/spectacle/drones/sfTrajectory.ts');
const P = await compiler.ssrLoadModule('/src/spectacle/drones/formationPlanner.ts');
const Q = await compiler.ssrLoadModule('/src/spectacle/drones/clearanceQa.ts');
const runner = await compiler.ssrLoadModule('/src/spectacle/drones/clearanceRunner.ts');
const qaWorker = await compiler.ssrLoadModule('/src/spectacle/drones/clearanceWorker.ts');
const swarmMod = await compiler.ssrLoadModule('/src/spectacle/drones/droneSwarm.ts');
const common = await compiler.ssrLoadModule('/src/importers/droneImportCommon.ts');
const spec = await compiler.ssrLoadModule('/src/importers/skybrush/skybrushSpec.ts');
const zipMod = await compiler.ssrLoadModule('/src/importers/skybrush/boundedZip.ts');
const sky = await compiler.ssrLoadModule('/src/importers/skybrush/skybrushImport.ts');
const csv = await compiler.ssrLoadModule('/src/importers/droneCsv/droneCsvImport.ts');
const impRunner = await compiler.ssrLoadModule('/src/importers/droneImportRunner.ts');
const impWorker = await compiler.ssrLoadModule('/src/importers/droneImportWorker.ts');
const runtimeMod = await compiler.ssrLoadModule('/src/spectacle/core/spectacleRuntime.ts');
const scheduler = await compiler.ssrLoadModule('/src/spectacle/core/programScheduler.ts');
const preview = await compiler.ssrLoadModule('/src/engine/previewFlash.ts');
const edit = await compiler.ssrLoadModule('/src/data/spectacleEdit.ts');
const semantics = await compiler.ssrLoadModule('/src/data/spectacleSemantics.ts');

const ROOT = new URL('..', import.meta.url);
const src = (rel) => readFileSync(new URL(rel, ROOT), 'utf8');
const strip = (code) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
const sha = (buf) => createHash('sha256').update(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)).digest('hex');
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 4000);
camera.position.set(0, 2, 40);
camera.updateMatrixWorld();

/** Seeded LCG (tests only — the product code never draws randomness). */
function lcg(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

const key = (atMs, shape, extra = {}) => ({
  atMs, shape, centerM: [0, 80, -60], sizeM: 100, yawDeg: 0, transitionMs: 20000, rgb: [1, 1, 1], ...extra,
});
const procGroup = (count, keys, extra = {}) => ({
  id: 'g', count, source: 'procedural', originM: [0, 0, -60], yawDeg: 0, scale: 1, minClearanceM: 1.5, startMs: 0,
  formation: { algorithm: 'sf-formations-1', seed: 7, keys }, ...extra,
});
const FIVE = ['grid', 'ring', 'sphere', 'heart', 'star'].map((shape, i) => key(i * 30000, shape, { rgb: [i / 5, 0.5, 1 - i / 5] }));

function frame(showMs, opts = {}) {
  return {
    nowMs: showMs, showMs, blackedOut: opts.blackedOut ?? false, master: opts.master ?? 1, flash: opts.flash ?? preview.createPreviewFlashState(),
    camera, tier: 'high', offline: opts.offline ?? true, xr: opts.xr ?? false, xrLevel: opts.xrLevel ?? 0,
    programs: opts.programs ?? [], schedule: opts.schedule ?? null, preview: opts.preview ?? null, readDmx: null,
  };
}
const req = () => ({ channel: 'drones', r: 0, g: 0, b: 0 });
const assetRef = (map) => ({ read: (role, id) => (role === 'drone-trajectory' ? map.get(id) : undefined) });

/** Simple straight-line multi-drone trajectory (`segs` linear legs per drone on a 3 m lattice). */
function latticeTrajectory(n, segs = 4, legMs = 2500) {
  const drones = [];
  for (let i = 0; i < n; i++) {
    const x = (i % 64) * 3, z = Math.floor(i / 64) * 3;
    const segments = [];
    for (let s = 0; s < segs; s++) {
      const y0 = (s % 2) * 10, y1 = ((s + 1) % 2) * 10;
      segments.push({ t0Ms: s * legMs, durMs: legMs, degree: 3, points: [x, y0, z, x, y0 + (y1 - y0) / 3, z, x, y0 + (2 * (y1 - y0)) / 3, z, x, y1, z] });
    }
    drones.push({ id: i + 1, originM: [x, 5, z], segments, lights: [{ tMs: 0, rgb: [255, (i * 7) & 255, 40], mode: 0 }, { tMs: legMs, rgb: [0, 80, 255], mode: 1 }] });
  }
  return T.buildSfTrajectory(drones, segs * legMs);
}

// ---------- .sf-trajectory codec ----------

test('F4 SFTJ: build → encode → decode → encode is byte-identical, little-endian SFTJ v1 header', () => {
  const traj = latticeTrajectory(37, 3);
  const bytes = T.encodeSfTrajectory(traj);
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)), 'SFTJ');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint16(4, true), 1, 'version (LE)');
  assert.equal(bytes.byteLength, T.sfTrajectoryByteLength(37, 37 * 3, 37 * (1 + 3 * 3), 37 * 2));
  const back = T.decodeSfTrajectory(bytes);
  assert.equal(back.droneCount, 37);
  assert.equal(back.durationMs, traj.durationMs);
  assert.deepEqual([...back.ctrl], [...traj.ctrl]);
  assert.deepEqual([...back.lightRgb], [...traj.lightRgb]);
  assert.equal(sha(T.encodeSfTrajectory(back)), sha(bytes));
});

test('F4 SFTJ rejections: type, size cap, magic, version, truncation, bad degree, drone cap — all SfTrajectoryError', () => {
  const good = T.encodeSfTrajectory(latticeTrajectory(4, 2));
  const bad = (mut) => { const b = good.slice(); mut(b); return b; };
  const cases = [
    ['not bytes', () => T.decodeSfTrajectory('SFTJ')],
    ['xr cap', () => T.decodeSfTrajectory(good, { maxBytes: 16 })],
    ['magic', () => T.decodeSfTrajectory(bad((b) => { b[0] = 0x58; }))],
    ['version', () => T.decodeSfTrajectory(bad((b) => { b[4] = 9; }))],
    ['truncated', () => T.decodeSfTrajectory(good.subarray(0, good.length - 3))],
    ['trailing', () => T.decodeSfTrajectory(new Uint8Array([...good, 0]))],
    ['empty', () => T.decodeSfTrajectory(new Uint8Array(0))],
    ['drone cap', () => T.buildSfTrajectory(Array.from({ length: 2049 }, (_, i) => ({ id: i, originM: [0, 0, 0], segments: [{ t0Ms: 0, durMs: 10, degree: 0, points: [0, 0, 0] }] })), 10)],
    ['degree', () => T.buildSfTrajectory([{ id: 1, originM: [0, 0, 0], segments: [{ t0Ms: 0, durMs: 10, degree: 2, points: [0, 0, 0, 1, 1, 1, 2, 2, 2] }] }], 10)],
    ['range', () => T.buildSfTrajectory([{ id: 1, originM: [0, 0, 0], segments: [{ t0Ms: 0, durMs: 10, degree: 1, points: [0, 0, 0, 400, 0, 0] }] }], 10)],
    ['duration', () => T.buildSfTrajectory([{ id: 1, originM: [0, 0, 0], segments: [{ t0Ms: 0, durMs: 10, degree: 0, points: [0, 0, 0] }] }], 3_600_001)],
  ];
  for (const [label, fn] of cases) assert.throws(fn, (e) => e instanceof T.SfTrajectoryError, label);
  // Bounded decoding: a header claiming huge counts is rejected by arithmetic before any allocation.
  const huge = bad((b) => { new DataView(b.buffer).setUint32(12, 0xffffffff, true); });
  assert.throws(() => T.decodeSfTrajectory(huge), (e) => e instanceof T.SfTrajectoryError);
});

test('F4 FL7: 30 seeded random seeks are bit-identical to linear 60 fps playback (evaluator + swarm)', async () => {
  const group = procGroup(240, [key(0, 'grid', { sizeM: 60 }), key(14000, 'heart', { sizeM: 60, rgb: [1, 0, 0.2] }), key(28000, 'ring', { sizeM: 60, rgb: [0, 1, 1] })]);
  const doc = { ...edit.createEmptySpectacle(3), droneGroups: [group] };
  const step = 1000 / 60;
  const lastFrame = Math.floor(36000 / step);
  const rnd = lcg(4242);
  const picks = Array.from({ length: 30 }, () => Math.floor(rnd() * lastFrame));
  const want = new Set(picks);
  const linear = new Map();
  const a = swarmMod.createDroneSwarmSystem();
  await a.prepare(doc);
  for (let k = 0; k <= lastFrame; k++) {
    a.evaluate(frame(k * step), req());
    if (want.has(k)) linear.set(k, { pos: Float32Array.from(a.positions.array.subarray(0, 240 * 3)), rgb: Uint8Array.from(a.colors.array.subarray(0, 240 * 4)) });
  }
  const b = swarmMod.createDroneSwarmSystem();
  await b.prepare(doc);
  for (const k of picks) {
    b.evaluate(frame(k * step), req());
    assert.deepEqual(Float32Array.from(b.positions.array.subarray(0, 240 * 3)), linear.get(k).pos, `positions @ frame ${k}`);
    assert.deepEqual(Uint8Array.from(b.colors.array.subarray(0, 240 * 4)), linear.get(k).rgb, `colors @ frame ${k}`);
  }
  // Raw evaluator: shuffled cursor state never changes the result.
  const traj = b.getTrajectory('g');
  const pos1 = new Float32Array(240 * 3), rgb1 = new Uint8Array(240 * 4), pos2 = new Float32Array(240 * 3), rgb2 = new Uint8Array(240 * 4);
  const c1 = T.createTrajectoryCursors(traj), c2 = T.createTrajectoryCursors(traj);
  for (let i = 0; i < c2.seg.length; i++) { c2.seg[i] = (i * 7919) % traj.segT0.length; c2.light[i] = (i * 104729) % Math.max(1, traj.lightT.length); }
  for (const k of picks) {
    T.evaluateTrajectory(traj, k * step, pos1, rgb1, c1.seg, c1.light);
    T.evaluateTrajectory(traj, k * step, pos2, rgb2, c2.seg, c2.light);
    assert.deepEqual(pos2, pos1);
    assert.deepEqual(rgb2, rgb1);
  }
  a.dispose();
  b.dispose();
});

test('F4 FL8: a fast crossing > 2 m apart at every 100 ms tick but 0.15 m mid-tick is caught by continuous QA', () => {
  const traj = T.buildSfTrajectory([
    { id: 1, originM: [0, 10, 0], segments: [{ t0Ms: 0, durMs: 1000, degree: 1, points: [-10, 10, 0, 10, 10, 0] }] },
    { id: 2, originM: [0, 10, 0], segments: [{ t0Ms: 0, durMs: 1000, degree: 1, points: [10, 10, 0.15, -10, 10, 0.15] }] },
  ], 1000);
  const pos = new Float32Array(6), rgb = new Uint8Array(8), c = T.createTrajectoryCursors(traj);
  for (let t = 50; t <= 1000; t += 100) {
    T.evaluateTrajectory(traj, t, pos, rgb, c.seg, c.light);
    const d = Math.hypot(pos[0] - pos[3], pos[1] - pos[4], pos[2] - pos[5]);
    assert.ok(d > 2, `tick ${t} ms: ${d.toFixed(3)} m`);
  }
  const report = Q.analyzeTrajectoryClearance(traj, { minClearanceM: 1.5 });
  assert.equal(report.disclaimer, 'Preview QA only — not flight certification');
  assert.equal(report.passed, false);
  assert.equal(report.violationCount, 1);
  assert.ok(Math.abs(report.worstClearanceM - 0.15) < 0.011, `worst ${report.worstClearanceM}`);
  const [pair] = report.worstPairs;
  assert.deepEqual([pair.droneA, pair.droneB], [1, 2], 'pairs name drone ids');
  assert.ok(Math.abs(pair.atMs - 500) <= Q.CLEARANCE_LEAF_MS, `at ${pair.atMs} ms`);
  assert.deepEqual(Object.keys(report).sort(), ['checkedPairs', 'disclaimer', 'minClearanceM', 'passed', 'violationCount', 'worstClearanceM', 'worstPairs']);
  // Same pair 3 m apart passes.
  const safe = T.buildSfTrajectory([
    { id: 1, originM: [0, 10, 0], segments: [{ t0Ms: 0, durMs: 1000, degree: 1, points: [-10, 10, 0, 10, 10, 0] }] },
    { id: 2, originM: [0, 10, 0], segments: [{ t0Ms: 0, durMs: 1000, degree: 1, points: [10, 10, 3, -10, 10, 3] }] },
  ], 1000);
  const ok = Q.analyzeTrajectoryClearance(safe, { minClearanceM: 1.5 });
  assert.equal(ok.passed, true);
  assert.equal(ok.violationCount, 0);
  // Exact where measured, a hull lower bound (>= the clearance) where pruned, Infinity when the broad phase never pairs them.
  assert.ok(ok.worstClearanceM >= 1.5, `worst ${ok.worstClearanceM}`);
});

/** Max horizontal / vertical speed and acceleration of every drone by finite differences on the evaluated curve. */
function flightMaxima(traj, stepMs = 100) {
  const n = traj.droneCount;
  const c = T.createTrajectoryCursors(traj);
  const rgb = new Uint8Array(n * 4);
  const frames = [];
  for (let t = 0; t <= traj.durationMs; t += stepMs) {
    const pos = new Float32Array(n * 3);
    T.evaluateTrajectory(traj, t, pos, rgb, c.seg, c.light);
    frames.push(pos);
  }
  let h = 0, v = 0, acc = 0;
  const s = stepMs / 1000;
  for (let f = 1; f < frames.length; f++) {
    for (let i = 0; i < n; i++) {
      const dx = frames[f][i * 3] - frames[f - 1][i * 3], dy = frames[f][i * 3 + 1] - frames[f - 1][i * 3 + 1], dz = frames[f][i * 3 + 2] - frames[f - 1][i * 3 + 2];
      h = Math.max(h, Math.hypot(dx, dz) / s);
      v = Math.max(v, Math.abs(dy) / s);
      if (f >= 2) {
        const ax = frames[f][i * 3] - 2 * frames[f - 1][i * 3] + frames[f - 2][i * 3];
        const ay = frames[f][i * 3 + 1] - 2 * frames[f - 1][i * 3 + 1] + frames[f - 2][i * 3 + 1];
        const az = frames[f][i * 3 + 2] - 2 * frames[f - 1][i * 3 + 2] + frames[f - 2][i * 3 + 2];
        acc = Math.max(acc, Math.hypot(ax, ay, az) / (s * s));
      }
    }
  }
  return { h, v, acc };
}

test('F4 shapes: all 7 shapes (text "LAGOON") compile clean, slots >= clearance apart, within 8 / 4 m/s and 4 m/s²', () => {
  assert.equal(P.FORMATION_ALGORITHM, 'sf-formations-1');
  assert.deepEqual({ ...P.DRONE_FLIGHT_LIMITS }, { horizontalMps: 8, verticalMps: 4, accelMps2: 4 });
  for (const shape of ['grid', 'ring', 'sphere', 'heart', 'star', 'arch', 'text']) {
    const extra = shape === 'text' ? { text: 'LAGOON', sizeM: 120 } : {};
    const slots = P.formationSlots(key(0, shape, extra), 150, 7, 1.5, [0, 0, -60]);
    assert.equal(slots.points.length, 450, shape);
    assert.ok(P.minNeighbourDistance(slots.points, 150) >= 1.5 * 0.999, `${shape} slots ${P.minNeighbourDistance(slots.points, 150)}`);
    const again = P.formationSlots(key(0, shape, extra), 150, 7, 1.5, [0, 0, -60]);
    assert.deepEqual([...again.points], [...slots.points], `${shape} deterministic`);
    const c = P.compileFormationGroup(procGroup(150, [key(0, 'grid', { sizeM: 60, rgb: [0, 0, 1] }), key(25000, shape, extra)]));
    assert.equal(c.report.algorithm, 'sf-formations-1');
    assert.equal(c.report.remainingViolations, 0, `${shape}: ${c.report.repairs.join(' | ')}`);
    const m = flightMaxima(c.trajectory);
    assert.ok(m.h <= 8 * 1.03, `${shape} horizontal ${m.h.toFixed(2)} m/s`);
    assert.ok(m.v <= 4 * 1.03, `${shape} vertical ${m.v.toFixed(2)} m/s`);
    assert.ok(m.acc <= 4 * 1.1, `${shape} accel ${m.acc.toFixed(2)} m/s²`);
  }
});

test('F4 repair: an unsafe identity morph is reported unrepaired, then repaired (or reported) by the guard', () => {
  const group = procGroup(200, [key(0, 'grid', { sizeM: 60 }), key(25000, 'ring', { sizeM: 60, yawDeg: 90 })]);
  const raw = P.compileFormationGroup(group, { assignment: 'identity', repair: false });
  assert.ok(raw.report.remainingViolations > 0, 'the naive morph crosses drones');
  const fixed = P.compileFormationGroup(group, { assignment: 'identity' });
  assert.ok(fixed.report.repairs.length > 0, 'repairs are reported');
  assert.ok(fixed.report.remainingViolations < raw.report.remainingViolations);
  if (fixed.report.remainingViolations > 0) assert.ok(fixed.report.warnings.length > 0, 'any residue is reported');
  const qa = Q.analyzeTrajectoryClearance(fixed.trajectory, { minClearanceM: 1.5 });
  assert.equal(qa.violationCount, fixed.report.remainingViolations, 'the compile report agrees with independent QA');
});

const GOLDEN_1000 = '1656e041751d9e18d5b9153f312ea5e3ae9d594aa22bb1c8424492a78bdcef53';
let compiled1000;

/** Machine-wide CPU busy fraction (all cores) between two `os.cpus()` samples. */
function cpuBusy(a, b) {
  let idle = 0, total = 0;
  b.forEach((cpu, i) => {
    const t0 = a[i].times, t1 = cpu.times;
    const d = (k) => t1[k] - t0[k];
    idle += d('idle');
    total += d('user') + d('nice') + d('sys') + d('idle') + d('irq');
  });
  return total > 0 ? 1 - idle / total : 0;
}

test('F4 budget: 1,000 drones × 5 formations compile < 300 ms with 0 violations; golden SHA-256', async () => {
  const group = procGroup(1000, FIVE);
  P.compileFormationGroup(group); // warm-up (JIT)
  P.clearFormationTransitionCache();
  // The 300 ms budget is asserted on a QUIET machine (< 50 % of all cores busy during the attempt). Inside the full
  // parallel suite every core is saturated by other test files for minutes (measured 2.5-3× slowdown); then the
  // test keeps sampling for up to 10 s and, if the machine never quiets down, logs that and checks a 3× contention
  // bound instead of silently claiming the budget.
  const attempts = [];
  const deadline = performance.now() + 10000;
  // 1 everywhere except the release workflow, which sets STAGEFORGE_CPU_BUDGET_SCALE for GitHub's slower shared runners.
  const budgetMs = 300 * Math.max(1, Number(process.env.STAGEFORGE_CPU_BUDGET_SCALE) || 1);
  const quietBest = () => Math.min(Infinity, ...attempts.filter((a) => a.busy < 0.5).map((a) => a.ms));
  while (attempts.length < 3 || (quietBest() >= budgetMs && performance.now() < deadline)) {
    if (attempts.length >= 3) await new Promise((resolve) => setTimeout(resolve, 400));
    // Cold compile: the per-transition cache (M5) would otherwise make attempts 2+ near-free.
    P.clearFormationTransitionCache();
    const c0 = os.cpus();
    const t0 = performance.now();
    compiled1000 = P.compileFormationGroup(group);
    const ms = performance.now() - t0;
    attempts.push({ ms, busy: cpuBusy(c0, os.cpus()) });
  }
  const best = Math.min(...attempts.map((a) => a.ms));
  const quiet = quietBest();
  console.log(`# F4 1000-drone × 5-formation compile: best ${best.toFixed(1)} ms (quiet best ${Number.isFinite(quiet) ? `${quiet.toFixed(1)} ms` : 'n/a'}) over ${attempts.length} attempts; machine busy ${attempts.map((a) => `${Math.round(a.busy * 100)}%`).join(' / ')}`);
  if (Number.isFinite(quiet)) assert.ok(quiet < budgetMs, `compile ${quiet.toFixed(1)} ms on a quiet machine (budget < ${budgetMs} ms)`);
  else {
    console.log(`# F4 machine saturated by parallel suites: strict ${budgetMs} ms budget not measurable here (run this file alone); checking the 3× contention bound`);
    assert.ok(best < budgetMs * 3, `compile ${best.toFixed(1)} ms under full contention`);
  }
  assert.equal(compiled1000.report.remainingViolations, 0);
  assert.equal(compiled1000.trajectory.droneCount, 1000);
  const digest = sha(T.encodeSfTrajectory(compiled1000.trajectory));
  console.log(`# F4 golden ${digest}`);
  assert.equal(digest, GOLDEN_1000);
});

test('F4 budget: 2,048 drones evaluate <= 1 ms / frame; GPU upload <= 32 KiB; one shared position + RGB attribute', () => {
  const traj = latticeTrajectory(2048, 8, 1500);
  const bytes = T.encodeSfTrajectory(traj);
  const pos = new Float32Array(2048 * 3), rgb = new Uint8Array(2048 * 4), c = T.createTrajectoryCursors(traj);
  for (let k = 0; k < 120; k++) T.evaluateTrajectory(traj, k * 16.6, pos, rgb, c.seg, c.light);
  const samples = [];
  for (let k = 0; k < 300; k++) {
    const t0 = performance.now();
    T.evaluateTrajectory(traj, 2000 + k * 16.6667, pos, rgb, c.seg, c.light);
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  const median = samples[150];
  console.log(`# F4 2048-drone evaluate: median ${median.toFixed(3)} ms, p95 ${samples[285].toFixed(3)} ms`);
  assert.ok(median <= 1, `evaluate ${median.toFixed(3)} ms`);

  const doc = {
    ...edit.createEmptySpectacle(5),
    droneGroups: [{ id: 'imp', count: 2048, source: 'asset', assetId: 'traj-a', originM: [0, 0, -80], yawDeg: 0, scale: 1, minClearanceM: 1.5, startMs: 0 }],
    assets: [{ id: 'traj-a', role: 'drone-trajectory', sha256: sha(bytes), bytes: bytes.byteLength, format: 'sf-trajectory', version: 1, droneCount: 2048, durationMs: traj.durationMs }],
  };
  const sys = swarmMod.createDroneSwarmSystem();
  sys.prepare(doc, assetRef(new Map([['traj-a', bytes]])));
  assert.equal(sys.droneCount, 2048);
  const frameTimes = [];
  for (let k = 0; k < 120; k++) {
    const t0 = performance.now();
    sys.evaluate(frame(k * 16.6667), req());
    frameTimes.push(performance.now() - t0);
  }
  frameTimes.sort((a, b) => a - b);
  console.log(`# F4 2048-drone swarm CPU: median ${frameTimes[60].toFixed(3)} ms / frame`);
  assert.ok(sys.uploadBytes() <= 32768, `upload ${sys.uploadBytes()} B`);
  assert.equal(swarmMod.DRONE_GPU_BUFFER_BYTES, 32768);
  assert.equal(sys.positions.array.byteLength + sys.colors.array.byteLength, 32768);
  assert.equal(sys.coreGeometry.attributes.iPos, sys.haloGeometry.attributes.iPos, 'one shared position attribute');
  assert.equal(sys.coreGeometry.attributes.iRgb, sys.xrGeometry.attributes.iRgb, 'one shared RGB attribute');
  const gpuBytes = [sys.coreGeometry, sys.haloGeometry].reduce((n, g) => n + Object.values(g.attributes).filter((a) => !a.isInstancedBufferAttribute).reduce((m, a) => m + a.array.byteLength, 0) + (g.index ? g.index.array.byteLength : 0), 0) + 32768;
  console.log(`# F4 GPU memory: ${(gpuBytes / 1048576).toFixed(3)} MiB (${gpuBytes} B)`);
  sys.dispose();
});

// ---------- importers ----------

function skybFile(version, { index, startSb = [0, 0, 0], legs = [], light = null, extraBlocks = [], scaleMm = 10 }) {
  const body = [];
  const u16 = (v) => [v & 255, (v >> 8) & 255];
  const i16 = (v) => u16(v < 0 ? v + 65536 : v);
  const traj = [scaleMm, ...i16(startSb[0]), ...i16(startSb[1]), ...i16(startSb[2])];
  for (const leg of legs) {
    // leg: { dur, x: [..], y: [..], z: [..] } in scale units; format = number of points (0, 1, 3, 7 → 0..3).
    const fmt = (a) => [0, 1, 3, 7].indexOf(a.length);
    traj.push(fmt(leg.x) | (fmt(leg.y) << 2) | (fmt(leg.z) << 4), ...u16(leg.dur));
    for (const a of [leg.x, leg.y, leg.z]) for (const v of a) traj.push(...i16(v));
  }
  body.push(0x01, ...u16(traj.length), ...traj);
  if (light) body.push(0x02, ...u16(light.length), ...light);
  if (index !== undefined) body.push(0x07, ...u16(4), 0x01, 2, ...u16(index));
  for (const b of extraBlocks) body.push(...b);
  const payload = Uint8Array.from(body);
  if (version === 1) return Uint8Array.from([0x73, 0x6b, 0x79, 0x62, 1, ...payload]);
  const out = new Uint8Array(10 + payload.length);
  out.set([0x73, 0x6b, 0x79, 0x62, 2, 0], 0);
  out.set(payload, 10);
  new DataView(out.buffer).setUint32(6, spec.crc32(out, 10), true);
  return out;
}
/** 3 × (red 500 ms, black 500 ms). */
const LOOP_LIGHTS = [0x0c, 3, 0x04, 255, 0, 0, 25, 0x06, 25, 0x0d, 0x00];

test('F4 .skyb: v1 + v2 (CRC) parse, Z-up → Y-up, loops compile, events / yaw discarded, bad CRC rejected', async () => {
  const a = skybFile(1, { index: 0, startSb: [0, 0, 0], legs: [{ dur: 4000, x: [], y: [], z: [1000] }], light: LOOP_LIGHTS });
  const b = skybFile(2, {
    index: 1, startSb: [500, 0, 0], legs: [{ dur: 2000, x: [], y: [], z: [333, 666, 1000] }, { dur: 2000, x: [800], y: [200], z: [] }],
    light: [0x07, 50, 0x0b, 50, 0x00], extraBlocks: [[0x06, 1, 0, 0x55], [0x05, 0, 0], [0x7e, 0, 0]],
  });
  const res = await sky.importSkyb([{ name: 'b.skyb', bytes: b }, { name: 'a.skyb', bytes: a }]);
  assert.equal(res.report.dialect, 'skyb');
  assert.equal(res.report.droneCount, 2);
  assert.equal(res.trajectory.droneCount, 2);
  assert.deepEqual([...res.trajectory.ids], [1, 2], 'drone index metadata orders the swarm');
  assert.ok(res.report.approximations.some((s) => s.includes(spec.SKYBRUSH_AXIS_CONVENTION)));
  assert.ok(res.report.discarded.some((s) => /Event blocks/.test(s)));
  assert.ok(res.report.discarded.some((s) => /Yaw control/.test(s)));
  assert.ok(res.report.discarded.some((s) => /Unknown .skyb block type 0x7e/.test(s)));
  const pos = new Float32Array(6), rgb = new Uint8Array(8), c = T.createTrajectoryCursors(res.trajectory);
  T.evaluateTrajectory(res.trajectory, 4000, pos, rgb, c.seg, c.light);
  const o = res.trajectory.origins;
  assert.ok(Math.abs(pos[1] - 10) < 0.011, `drone a climbs to Y = 10 m (skybrush z), got ${pos[1]}`);
  assert.ok(Math.abs(pos[3] - 8) < 0.011 && Math.abs(pos[5] + 2) < 0.011, `drone b ends at x 8, z −2 (skybrush y 2 → −z): ${pos[3]}, ${pos[5]}`);
  assert.ok(o.length === 6);
  // Loop: red / black three times → 6 keys at 0, 500, …, 2500 ms.
  const keys = spec.compileLedctrl(Uint8Array.from(LOOP_LIGHTS), { durationMs: 10000 });
  assert.deepEqual(keys.map((k) => k.tMs), [0, 500, 1000, 1500, 2000, 2500]);
  assert.deepEqual(keys[0].rgb, [255, 0, 0]);
  assert.deepEqual(keys[1].rgb, [0, 0, 0]);
  // Infinite loop is bounded by the show duration; a time-stalled infinite loop terminates.
  const inf = spec.compileLedctrl(Uint8Array.from([0x0c, 0, 0x07, 50, 0x06, 50, 0x0d]), { durationMs: 10000 });
  assert.ok(inf.length >= 10 && inf.length <= 12, `bounded keys ${inf.length}`);
  assert.deepEqual(spec.compileLedctrl(Uint8Array.from([0x0c, 0, 0x01, 0x0d, 0x07, 1]), { durationMs: 10000 }).map((k) => k.tMs), [0]);
  assert.throws(() => spec.compileLedctrl(Uint8Array.from([0x0c, 1, 0x0c, 1, 0x0c, 1, 0x0c, 1, 0x0c, 1])), (e) => e.code === 'limit');
  assert.throws(() => spec.compileLedctrl(Uint8Array.from([0x99])), (e) => e.code === 'format');
  // Channel-driven light opcodes are skipped and reported.
  const log = new common.ReportLog([]);
  spec.compileLedctrl(Uint8Array.from([0x0f, 1, 2, 3, 10, 0x00]), { discarded: log });
  assert.ok(log.list ? log.list.length : true);
  // CRC tamper.
  const tampered = b.slice();
  tampered[tampered.length - 1] ^= 0xff;
  await assert.rejects(sky.importSkyb([{ name: 'x.skyb', bytes: tampered }]), (e) => e instanceof common.DroneImportError && e.code === 'crc');
  await assert.rejects(sky.importSkyb([{ name: 'x.skyb', bytes: Uint8Array.from([0x73, 0x6b, 0x79, 0x62, 9]) }]), (e) => e.code === 'format');
  // LEB128 > 5 bytes rejected.
  assert.throws(() => spec.readVarUint(Uint8Array.from([0x80, 0x80, 0x80, 0x80, 0x80, 0x01]), 0), (e) => e instanceof common.DroneImportError);
  assert.deepEqual(spec.readVarUint(Uint8Array.from([0xe5, 0x8e, 0x26]), 0), [624485, 3]);
});

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
function skycShow(drones = 3, extra = {}) {
  return {
    version: 1,
    swarm: {
      drones: Array.from({ length: drones }, (_, i) => ({
        type: 'generic',
        settings: {
          name: `D${i + 1}`,
          trajectory: { version: 1, takeoffTime: 1, points: [[0, [i * 3, 0, 0], []], [4, [i * 3, 0, 20], [[i * 3, 0, 5], [i * 3, 0, 15]]], [6, [i * 3, 4, 20], []]] },
          lights: { version: 1, data: b64(LOOP_LIGHTS) },
          yawControl: { version: 1 },
        },
      })),
    },
    pyro: { events: [] },
    ...extra,
  };
}

test('F4 .skyc: zipped + raw show.json, $ref resolution, loops, pyro / yaw discarded, CSV merge, worker handler', async () => {
  const show = skycShow(3);
  const zipped = zipSync({ 'show.json': strToU8(JSON.stringify(show)) });
  const res = await sky.importDroneFile('show.skyc', zipped, { originM: [0, 0, -50] });
  assert.equal(res.report.dialect, 'skyc');
  assert.equal(res.trajectory.droneCount, 3);
  assert.equal(res.report.durationMs, 7000);
  assert.ok(res.report.discarded.some((s) => /Pyro/.test(s)));
  assert.ok(res.report.discarded.some((s) => /yaw/i.test(s)));
  assert.equal(res.spectaclePatch.droneGroups.length, 1);
  const [grp] = res.spectaclePatch.droneGroups;
  assert.equal(grp.source, 'asset');
  assert.deepEqual(grp.originM, [0, 0, -50]);
  const [asset] = res.spectaclePatch.assets;
  assert.match(asset.id, /^traj-[0-9a-f]{12}$/);
  assert.equal(asset.sha256, sha(res.assetBytes.get(asset.id)));
  assert.equal(asset.droneCount, 3);
  assert.equal(grp.assetId, asset.id);
  const pos = new Float32Array(9), rgb = new Uint8Array(12), c = T.createTrajectoryCursors(res.trajectory);
  T.evaluateTrajectory(res.trajectory, 500, pos, rgb, c.seg, c.light);
  assert.ok(Math.abs(pos[1]) < 0.011, 'holds the start before takeoff');
  T.evaluateTrajectory(res.trajectory, 5000, pos, rgb, c.seg, c.light);
  assert.ok(Math.abs(pos[1] - 20) < 0.011, `skybrush z 20 → Y 20 (${pos[1]})`);
  T.evaluateTrajectory(res.trajectory, 7000, pos, rgb, c.seg, c.light);
  assert.ok(Math.abs(pos[2] + 4) < 0.011, `skybrush y 4 → Z −4 (${pos[2]})`);
  T.evaluateTrajectory(res.trajectory, 100, pos, rgb, c.seg, c.light);
  assert.deepEqual([...rgb.subarray(0, 3)], [255, 0, 0], 'ledctrl red at t=0');
  // Raw JSON + identical bytes → identical asset hash.
  const raw = await sky.importSkyc(strToU8(JSON.stringify(show)), { originM: [0, 0, -50] });
  assert.equal(raw.spectaclePatch.assets[0].sha256, asset.sha256);
  // $ref into the archive; traversal / missing / chained refs rejected.
  const refShow = skycShow(1);
  refShow.swarm.drones[0].settings.trajectory = { $ref: 'drones/1.json' };
  const refZip = zipSync({ 'show.json': strToU8(JSON.stringify(refShow)), 'drones/1.json': strToU8(JSON.stringify(show.swarm.drones[0].settings.trajectory)) });
  assert.equal((await sky.importSkyc(refZip)).trajectory.droneCount, 1);
  for (const ref of ['../escape.json', '/abs.json', 'missing.json']) {
    const s = skycShow(1);
    s.swarm.drones[0].settings.trajectory = { $ref: ref };
    await assert.rejects(sky.importSkyc(zipSync({ 'show.json': strToU8(JSON.stringify(s)) })), (e) => e instanceof common.DroneImportError, ref);
  }
  // Hostile JSON: deep nesting and prototype keys.
  await assert.rejects(sky.importSkyc(strToU8(`${'['.repeat(40)}${']'.repeat(40)}`)), (e) => e.code === 'limit');
  const proto = sky.parseSafeJson(strToU8('{"__proto__":{"polluted":1},"a":{"constructor":{"x":1}}}'), 't');
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(proto.a, 'constructor'), false);
  await assert.rejects(sky.importSkyc(strToU8(JSON.stringify({ ...show, version: 2 }))), (e) => e.code === 'format');
  // Worker request handler (same code path the module worker runs).
  const viaWorker = await impWorker.handleDroneImportRequest({ files: [{ name: 'show.skyc', bytes: zipped }], options: { originM: [0, 0, -50] } });
  assert.equal(viaWorker.ok, true);
  assert.equal(viaWorker.result.spectaclePatch.assets[0].sha256, asset.sha256);
  const failed = await impWorker.handleDroneImportRequest({ files: [{ name: 'x.skyc', bytes: strToU8('nope') }], options: {} });
  assert.equal(failed.ok, false);
  // Runner: no Worker in Node → in-thread fallback; pre-aborted signal rejects.
  const viaRunner = await impRunner.runDroneImportAsync([{ name: 'show.skyc', bytes: zipped }], { originM: [0, 0, -50] });
  assert.equal(viaRunner.spectaclePatch.assets[0].sha256, asset.sha256);
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(impRunner.runDroneImportAsync([{ name: 'show.skyc', bytes: zipped }], { signal: ac.signal }), (e) => e.code === 'aborted');
});

test('F4 CSV: StageForge CSV merges collinear samples within 1 cm, keeps colours, reports unused columns', async () => {
  const rows = ['time_ms,id,x,y,z,r,g,b,battery'];
  for (let k = 0; k <= 100; k++) {
    rows.push(`${k * 100},A,${(k * 0.1).toFixed(3)},10,0,255,0,0,99`);
    rows.push(`${k * 100},B,0,${(10 + Math.sin(k / 8) * 3).toFixed(4)},5,0,0,${k < 50 ? 255 : 0},99`);
  }
  const res = await csv.importDroneCsv(strToU8(rows.join('\n')));
  assert.equal(res.report.dialect, 'csv');
  assert.equal(res.trajectory.droneCount, 2);
  assert.equal(res.trajectory.segCount[0], 1, 'a straight line merges into one segment');
  assert.ok(res.trajectory.segCount[1] > 1 && res.trajectory.segCount[1] < 100, `curve keeps a few segments (${res.trajectory.segCount[1]})`);
  assert.ok(res.report.discarded.some((s) => /battery/.test(s)));
  const pos = new Float32Array(6), rgb = new Uint8Array(8), c = T.createTrajectoryCursors(res.trajectory);
  for (let t = 0; t <= 10000; t += 370) {
    T.evaluateTrajectory(res.trajectory, t, pos, rgb, c.seg, c.light);
    assert.ok(Math.abs(pos[0] - t / 1000) < 0.02, `A x @ ${t}`);
    const k = t / 100;
    const exact = 10 + Math.sin(k / 8) * 3;
    assert.ok(Math.abs(pos[4] - exact) < 0.03, `B y @ ${t}: ${pos[4]} vs ${exact}`);
  }
  T.evaluateTrajectory(res.trajectory, 6000, pos, rgb, c.seg, c.light);
  assert.deepEqual([...rgb.subarray(0, 3)], [255, 0, 0]);
  assert.deepEqual([...rgb.subarray(4, 7)], [0, 0, 0]);
  for (const bad of ['time_ms,id,x,y\n0,a,1,2', 'time_ms,id,x,y,z\n0,a,1,2,NaN', 'time_ms,id,x,y,z\n-5,a,1,2,3', 'nope']) {
    await assert.rejects(csv.importDroneCsv(strToU8(bad)), (e) => e instanceof common.DroneImportError, bad);
  }
});

test('F4 Skybrush CSV ZIP: 2,048 per-drone CSV entries import as one swarm (Z-up → Y-up)', async () => {
  const files = {};
  for (let i = 0; i < 2048; i++) {
    const x = (i % 64) * 2, y = Math.floor(i / 64) * 2;
    files[`Drone ${String(i + 1).padStart(4, '0')}.csv`] = strToU8(`Time [msec],x [m],y [m],z [m],Red,Green,Blue,Pyro\n0,${x},${y},0,255,255,255,0\n5000,${x},${y},30,0,0,255,0\n`);
  }
  const zipped = zipSync(files, { level: 1 });
  const res = await sky.importDroneFile('show.zip', zipped);
  assert.equal(res.report.dialect, 'skybrush-csv');
  assert.equal(res.trajectory.droneCount, 2048);
  assert.ok(res.report.discarded.some((s) => /Pyro/.test(s)));
  const pos = new Float32Array(2048 * 3), rgb = new Uint8Array(2048 * 4), c = T.createTrajectoryCursors(res.trajectory);
  T.evaluateTrajectory(res.trajectory, 5000, pos, rgb, c.seg, c.light);
  assert.ok(Math.abs(pos[2047 * 3 + 1] - 30) < 0.011, 'z [m] → Y');
  assert.ok(Math.abs(pos[2047 * 3 + 2] + 62) < 0.011, 'y [m] → −Z');
});

test('F4 bounded ZIP: > 4,096 entries, oversize / lying entries, traversal names, ZIP64 / encryption are rejected', async () => {
  const many = {};
  for (let i = 0; i < 4097; i++) many[`d${i}.csv`] = strToU8('x');
  assert.throws(() => zipMod.openBoundedZip(zipSync(many, { level: 0 })), (e) => e instanceof common.DroneImportError && /4097 entries \(limit 4096\)/.test(e.message));
  // Zip bomb: 17 MiB of zeros deflates to ~17 KiB but exceeds the 16 MiB entry cap.
  const bomb = zipSync({ 'show.json': new Uint8Array(17 * 1024 * 1024) }, { level: 9 });
  assert.ok(bomb.byteLength < 100_000);
  await assert.rejects(sky.importDroneFile('bomb.skyc', bomb), (e) => e instanceof common.DroneImportError && /declares \d+ bytes \(limit 16777216\)/.test(e.message));
  // Lying header: declared size small, real inflate larger → rejected by the size+1 output cap.
  const honest = zipSync({ 'show.json': new Uint8Array(4096).fill(32) }, { level: 9 });
  const liar = honest.slice();
  const dv = new DataView(liar.buffer);
  for (let o = 0; o + 4 <= liar.length; o++) {
    const sig = dv.getUint32(o, true);
    if (sig === 0x04034b50) dv.setUint32(o + 22, 16, true);
    if (sig === 0x02014b50) dv.setUint32(o + 24, 16, true);
  }
  assert.throws(() => zipMod.openBoundedZip(liar).read('show.json'), (e) => e instanceof common.DroneImportError);
  for (const name of ['../evil.csv', '/abs.csv', 'a/../../b.csv', 'C:/win.csv', 'back\\slash.csv', 'nul\u0000.csv']) {
    assert.ok(zipMod.zipNameProblem(name), name);
    assert.throws(() => zipMod.openBoundedZip(zipSync({ [name]: strToU8('x') })), (e) => e instanceof common.DroneImportError, name);
  }
  assert.equal(zipMod.zipNameProblem('drones/Drone 0001.csv'), null);
  // Encrypted flag set on the central directory entry.
  const enc = zipSync({ 'a.csv': strToU8('x') }).slice();
  const ev = new DataView(enc.buffer);
  for (let o = 0; o + 4 <= enc.length; o++) if (ev.getUint32(o, true) === 0x02014b50) ev.setUint16(o + 8, ev.getUint16(o + 8, true) | 1, true);
  assert.throws(() => zipMod.openBoundedZip(enc), (e) => e instanceof common.DroneImportError);
  assert.equal(zipMod.looksLikeZip(strToU8('time_ms,id')), false);
});

test('F4 importer fuzz: 400 seeded mutations of every format only ever throw DroneImportError', async () => {
  const seeds = [
    ['a.skyb', skybFile(2, { index: 0, legs: [{ dur: 1000, x: [10], y: [20], z: [300] }], light: LOOP_LIGHTS })],
    ['b.skyb', skybFile(1, { legs: [{ dur: 1000, x: [10, 20, 30], y: [], z: [300] }], light: LOOP_LIGHTS })],
    ['show.skyc', zipSync({ 'show.json': strToU8(JSON.stringify(skycShow(2))) })],
    ['show.json.skyc', strToU8(JSON.stringify(skycShow(2)))],
    ['d.csv', strToU8('time_ms,id,x,y,z,r,g,b\n0,a,0,0,0,1,2,3\n1000,a,1,2,3,4,5,6\n0,b,5,0,0,0,0,0\n')],
    ['z.zip', zipSync({ 'Drone 1.csv': strToU8('Time [msec],x [m],y [m],z [m]\n0,0,0,0\n1000,1,1,1\n') })],
  ];
  const rnd = lcg(0xf4);
  let ok = 0, rejected = 0;
  for (let i = 0; i < 400; i++) {
    const [name, base] = seeds[i % seeds.length];
    const bytes = base.slice();
    const flips = 1 + Math.floor(rnd() * 8);
    for (let f = 0; f < flips; f++) {
      const at = Math.floor(rnd() * bytes.length);
      const mode = rnd();
      if (mode < 0.6) bytes[at] = Math.floor(rnd() * 256);
      else if (mode < 0.8) bytes[at] ^= 0x80;
      else bytes[at] = [0, 255, 0x2c, 0x22, 0x7b, 0x5d][Math.floor(rnd() * 6)];
    }
    const cut = rnd() < 0.15 ? bytes.subarray(0, Math.floor(rnd() * bytes.length)) : bytes;
    try {
      const res = await sky.importDroneFiles([{ name, bytes: cut }]);
      assert.ok(res.trajectory.droneCount >= 1);
      ok++;
    } catch (error) {
      assert.ok(error instanceof common.DroneImportError, `${name} #${i}: ${error && error.constructor && error.constructor.name}: ${error && error.message}`);
      rejected++;
    }
  }
  assert.ok(ok > 0 && rejected > 0, `ok ${ok} / rejected ${rejected}`);
  await assert.rejects(sky.importDroneFiles([{ name: 'x.txt', bytes: strToU8('hello') }]), (e) => e instanceof common.DroneImportError);
  await assert.rejects(sky.importDroneFiles([]), (e) => e instanceof common.DroneImportError);
  assert.equal(csv.DRONE_CSV_IMPORT_SENTINEL, 'stageforge.import.droneCsv.v1');
  assert.equal(sky.SKYBRUSH_IMPORT_SENTINEL, 'stageforge.import.skybrush.v1');
});

// ---------- clearance runner ----------

test('F4 clearance runner: in-thread fallback (no Worker), worker handler parity, abort', async () => {
  const traj = compiled1000?.trajectory ?? P.compileFormationGroup(procGroup(300, FIVE.slice(0, 2))).trajectory;
  const bytes = T.encodeSfTrajectory(traj);
  const direct = Q.analyzeTrajectoryClearance(T.decodeSfTrajectory(bytes), { minClearanceM: 1.5 });
  const viaRunner = await runner.runClearanceQaAsync(bytes, { minClearanceM: 1.5 });
  assert.deepEqual(viaRunner, direct);
  assert.equal(viaRunner.disclaimer, Q.CLEARANCE_DISCLAIMER);
  assert.equal(viaRunner.passed, true);
  const res = qaWorker.handleClearanceRequest({ trajectoryBytes: bytes, minClearanceM: 1.5 });
  assert.equal(res.ok, true);
  assert.deepEqual(res.report, direct);
  assert.equal(qaWorker.handleClearanceRequest({ trajectoryBytes: new Uint8Array(3) }).ok, false);
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(runner.runClearanceQaAsync(bytes, { signal: ac.signal }), (e) => e.name === 'AbortError');
  assert.equal(runner.CLEARANCE_WORKER_TIMEOUT_MS, 10000);
  assert.equal(impRunner.DRONE_IMPORT_TIMEOUT_MS, 10000);
});

// ---------- runtime ----------

test('F4 runtime budgets: desktop 2 draws / <= 20,480 tris; XR-lite 1 draw, 256 / 128 / 0 quads; 0 lights', () => {
  assert.deepEqual(swarmMod.dronePoolCost('desktop', 2048), { drawCalls: 2, triangles: 20480 });
  assert.deepEqual(swarmMod.dronePoolCost(0, 2048), { drawCalls: 1, triangles: 512 });
  assert.deepEqual(swarmMod.dronePoolCost(4, 2048), { drawCalls: 1, triangles: 256 });
  assert.deepEqual(swarmMod.dronePoolCost('suppressed', 2048), { drawCalls: 0, triangles: 0 });
  assert.equal(swarmMod.droneXrQuadCap(0), 256);
  assert.equal(swarmMod.droneXrQuadCap(4), 128);
  const traj = latticeTrajectory(2048, 2, 1000);
  const bytes = T.encodeSfTrajectory(traj);
  const doc = {
    ...edit.createEmptySpectacle(2),
    droneGroups: [{ id: 'imp', count: 2048, source: 'asset', assetId: 'traj-b', originM: [0, 0, -80], yawDeg: 30, scale: 1, minClearanceM: 1.5, startMs: 0 }],
    assets: [{ id: 'traj-b', role: 'drone-trajectory', sha256: sha(bytes), bytes: bytes.byteLength, format: 'sf-trajectory', version: 1, droneCount: 2048, durationMs: traj.durationMs }],
  };
  const sys = swarmMod.createDroneSwarmSystem();
  sys.prepare(doc, assetRef(new Map([['traj-b', bytes]])));
  sys.evaluate(frame(500), req());
  assert.equal((sys.coreGeometry.index ? sys.coreGeometry.index.count : sys.coreGeometry.attributes.position.count) / 3, swarmMod.DRONE_CORE_TRIS);
  assert.equal((sys.haloGeometry.index ? sys.haloGeometry.index.count : sys.haloGeometry.attributes.position.count) / 3, swarmMod.DRONE_HALO_TRIS);
  assert.deepEqual(sys.getCost(0), { drawCalls: 2, triangles: 20480 });
  assert.equal(sys.coreMesh.visible && sys.haloMesh.visible, true);
  assert.equal(sys.xrMesh.visible, false);
  for (const [level, cap] of [[0, 256], [2, 256], [4, 128], ['suppressed', 0]]) {
    sys.setXrLevel(level);
    sys.evaluate(frame(500, { xr: true, xrLevel: level }), req());
    assert.equal(sys.xrGeometry.instanceCount, cap, `xr level ${level}`);
    assert.equal(sys.coreMesh.visible || sys.haloMesh.visible, false);
    assert.equal(sys.xrMesh.visible, cap > 0);
    assert.deepEqual(sys.getCost(level), swarmMod.dronePoolCost(level, 2048));
  }
  let lights = 0;
  sys.group.traverse((o) => { if (o.isLight) lights++; });
  assert.equal(lights, 0, 'FL12: zero lights');
  for (const mat of [sys.coreMaterial, sys.haloMaterial]) {
    assert.equal(mat.blending, THREE.AdditiveBlending);
    assert.equal(mat.depthWrite, false);
    assert.equal(mat.toneMapped, false);
  }
  sys.dispose();
});

const startTimeline = (programId, durationMs = 60000) => ({ durationMs, events: [{ atMs: 0, spectacle: { starts: [{ programId, offsetMs: 0 }] } }] });

function flashTimes(series, frac = 0.1) {
  const peak = Math.max(...series.map((s) => s.v));
  if (peak <= 0) return [];
  const thr = peak * frac;
  const out = [];
  let low = series[0].v, high = -Infinity, rising = true;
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
const maxPerSecond = (times) => {
  let best = 0;
  for (let i = 0; i < times.length; i++) {
    let j = i;
    while (j < times.length && times[j] - times[i] < 1000) j++;
    best = Math.max(best, j - i);
  }
  return best;
};

for (const [label, rgb] of [['white', [1, 1, 1]], ['red', [1, 0, 0]]]) {
  test(`F4 governor: a 10 Hz ${label} swarm strobe stays <= 3 flashes/s; blackout is exactly 0.00`, async () => {
    const strobeKeys = [];
    for (let k = 0; k <= 120; k++) strobeKeys.push({ atMs: k * 50, brightness: k % 2 ? 0 : 1 });
    const doc = {
      ...edit.createEmptySpectacle(9),
      droneGroups: [procGroup(1500, [key(0, 'grid', { sizeM: 120, rgb })], { id: 'sw' })],
      programs: [{ id: 'strobe', durationMs: 6000, droneTracks: [{ droneGroupId: 'sw', startIndex: 0, count: 1500, keys: strobeKeys }] }],
    };
    const host = { scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high', timeline: startTimeline('strobe'), cues: [] };
    const runtime = runtimeMod.createSpectacleRuntime(host);
    await runtime.prepare(doc);
    const gov = runtime.governor.result;
    const general = [], red = [];
    let rawPeak = 0;
    let sys = null;
    for (let t = 0; t <= 5000; t += 1000 / 120) {
      host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = t;
      host.showPlayheadMs = t;
      runtime.evaluate(t, 1 / 120, false);
      sys ??= runtime.getSubsystem('drones');
      general.push({ t, v: 0.2126 * gov.r + 0.7152 * gov.g + 0.0722 * gov.b });
      red.push({ t, v: Math.max(0, gov.r - Math.max(gov.g, gov.b)) });
      rawPeak = Math.max(rawPeak, gov.rawR);
    }
    assert.ok(sys, 'drones auto-loaded');
    assert.ok(rawPeak > 0.05, `the strobe requests room flash (${rawPeak})`);
    const g = flashTimes(general), r = flashTimes(red);
    assert.ok(maxPerSecond(g) <= 3, `general flashes/s ${maxPerSecond(g)}`);
    assert.ok(maxPerSecond(r) <= 3, `red flashes/s ${maxPerSecond(r)}`);
    runtime.evaluate(5100, 1 / 120, true);
    assert.equal(gov.r + gov.g + gov.b, 0, 'blackout room flash is exactly 0');
    assert.equal(sys.coreMaterial.uniforms.uGain.value, 0, 'blackout zeroes drone emission');
    assert.equal(sys.coreMesh.visible || sys.haloMesh.visible || sys.xrMesh.visible, false);
    runtime.dispose();
  });
}

test('F4 preview: Preview Swarm runs on the preview clock, refused on blackout / unknown group / offline', async () => {
  const doc = { ...edit.createEmptySpectacle(3), droneGroups: [procGroup(50, [key(0, 'grid', { sizeM: 30 }), key(8000, 'ring', { sizeM: 30 })], { id: 'pv' })] };
  const host = { scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high' };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  const tick = (t, dark = false) => { host.previewFlashState.clockMs = host.previewFlashState.budgetClock.clockMs = t; runtime.evaluate(0, 1 / 60, dark); };
  tick(1000);
  const sys = runtime.getSubsystem('drones');
  assert.ok(sys);
  const at0 = Float32Array.from(sys.positions.array.subarray(0, 150));
  assert.equal(runtime.triggerPreviewDroneSwarm('nope'), false);
  assert.equal(runtime.triggerPreviewDroneSwarm('pv'), true);
  tick(1000 + 12000);
  assert.notDeepEqual(Float32Array.from(sys.positions.array.subarray(0, 150)), at0, 'the preview clock moved the swarm');
  tick(13016, true);
  assert.equal(runtime.triggerPreviewDroneSwarm('pv'), false, 'refused during blackout');
  runtime.dispose();
});

// ---------- authoring API ----------

test('F4 spectacleEdit: drone groups, formation keys and atomic, de-duplicated drone imports', async () => {
  let doc = edit.addDroneGroup(edit.createEmptySpectacle(5), [0, 0, -60], 100).doc;
  const id = doc.droneGroups[0].id;
  doc = edit.updateDroneGroup(doc, id, { count: 99999, minClearanceM: 0.01, yawDeg: 400 });
  assert.equal(doc.droneGroups[0].count, 2048);
  assert.equal(doc.droneGroups[0].minClearanceM, 0.5);
  assert.equal(doc.droneGroups[0].yawDeg, 40);
  doc = edit.updateDroneGroup(doc, id, { count: 100 });
  let r = edit.addFormationKey(doc, id, { shape: 'text', text: 'lagoon!', atMs: 10000 });
  doc = r.doc;
  const k = doc.droneGroups[0].formation.keys[r.index];
  assert.equal(k.text, 'LAGOON');
  assert.equal(k.shape, 'text');
  r = edit.updateFormationKey(doc, id, r.index, { atMs: 0 });
  assert.equal(r.doc.droneGroups[0].formation.keys[r.index].atMs > 0, true, 'keys never collide (nudged)');
  doc = r.doc;
  doc = edit.removeFormationKey(doc, id, 0);
  assert.equal(doc.droneGroups[0].formation.keys.length, 1);
  assert.throws(() => edit.removeFormationKey(doc, id, 0), 'the last key cannot be removed');
  semantics.validateSpectacleSemantics({ spectacle: doc });

  const res = await csv.importDroneCsv(strToU8('time_ms,id,x,y,z\n0,a,0,0,0\n4000,a,0,20,0\n0,b,3,0,0\n4000,b,3,20,0\n'), { originM: [0, 0, -40] });
  assert.equal(edit.droneImportCapProblem(doc, 2), null);
  assert.ok(edit.droneImportCapProblem(doc, 2047), 'cap pre-check counts existing drones');
  const one = edit.applyDroneImport(doc, res.spectaclePatch);
  assert.equal(one.doc.droneGroups.length, 2);
  assert.equal(one.doc.assets.length, 1);
  assert.equal(one.groupIds.length, 1);
  const two = edit.applyDroneImport(one.doc, res.spectaclePatch);
  assert.equal(two.doc.assets.length, 1, 'identical id + sha reuses the asset');
  assert.equal(two.doc.droneGroups.length, 3);
  assert.notEqual(two.groupIds[0], one.groupIds[0], 'fresh group ids');
  semantics.validateSpectacleSemantics({ spectacle: two.doc });
  assert.notEqual(one.doc, doc, 'pure: returns a new document');
  assert.equal(doc.droneGroups.length, 1);
});

// ---------- purity, no TX, lazy loading ----------

const F4_FILES = [
  'src/spectacle/drones/sfTrajectory.ts', 'src/spectacle/drones/formationPlanner.ts', 'src/spectacle/drones/clearanceQa.ts',
  'src/spectacle/drones/clearanceWorker.ts', 'src/spectacle/drones/clearanceRunner.ts', 'src/spectacle/drones/droneSwarm.ts',
  'src/spectacle/drones/formationWorker.ts', 'src/spectacle/drones/formationRunner.ts',
  'src/importers/droneImportCommon.ts', 'src/importers/droneImportWorker.ts', 'src/importers/droneImportRunner.ts',
  'src/importers/skybrush/skybrushSpec.ts', 'src/importers/skybrush/boundedZip.ts', 'src/importers/skybrush/skybrushImport.ts',
  'src/importers/droneCsv/droneCsvImport.ts', 'src/components/spectacle/DroneEditor.tsx',
];

test('F4 purity + no TX: no clocks / randomness / dt, no network / device / IPC; only the literal module worker; fflate only in importers', () => {
  const forbidden = [
    /\bMath\s*\.\s*random\b/, /\bperformance\s*\.\s*now\b/, /\bDate\s*\.\s*now\b/, /\bnew\s+Date\s*\(/, /\bgetRandomValues\b|\brandomUUID\b/,
    /\b(?:dt|dtMs|dtSec)\b/, /\bfetch\s*\(/, /\bXMLHttpRequest\b/, /\bWebSocket\b/, /\bsendBeacon\b/, /\bSharedWorker\b/,
    /\bnavigator\s*\.\s*(?:serial|usb|hid|bluetooth|requestMIDIAccess)\b/, /\bipcRenderer\b/, /\bstageforgeDesktop\b/,
    /from\s+['"][^'"]*\/(?:dmx|showControl)\//, /\bURL\.createObjectURL\b/, /\bshowSaveFilePicker\b/, /\bexport(?:Flight|Firing)\w*/,
  ];
  const literal = /new Worker\(new URL\('\.\/[A-Za-z]+Worker\.ts', import\.meta\.url\), \{ type: 'module' \}\)/g;
  for (const file of F4_FILES) {
    const code = strip(src(file));
    // The runner may read `performance.now()` for its inline-fallback time slice only (scheduling; never output).
    for (const re of forbidden) {
      if (file === 'src/importers/droneImportRunner.ts' && String(re).includes('performance')) continue;
      assert.doesNotMatch(code, re, `${file}: ${re}`);
    }
    const rest = code.replace(literal, '');
    assert.doesNotMatch(rest, /\bnew\s+Worker\b|import\.meta\.url/, `${file}: only the literal worker form`);
    if (/from 'fflate'/.test(code)) assert.match(file, /^src\/importers\//, `${file}: fflate outside importers`);
  }
  assert.match(src('src/spectacle/drones/clearanceRunner.ts'), /new Worker\(new URL\('\.\/clearanceWorker\.ts', import\.meta\.url\), \{ type: 'module' \}\)/);
  assert.match(src('src/importers/droneImportRunner.ts'), /new Worker\(new URL\('\.\/droneImportWorker\.ts', import\.meta\.url\), \{ type: 'module' \}\)/);
  assert.match(src('src/spectacle/drones/formationRunner.ts'), /new Worker\(new URL\('\.\/formationWorker\.ts', import\.meta\.url\), \{ type: 'module' \}\)/);
  assert.equal(swarmMod.SPECTACLE_DRONES_SENTINEL, 'stageforge.spectacle.drones.v1');
});

test('F4 lazy loading: drones auto-load via literal import, XR lazy module, panel slot, bundle guards, App wiring', async () => {
  const runtime = src('src/spectacle/core/spectacleRuntime.ts');
  assert.match(runtime, /import\('\.\.\/drones\/droneSwarm'\)/);
  const { XR_LAZY_PRECACHE_MODULES } = await import(new URL('scripts/xr-lazy-modules.mjs', ROOT).href);
  const drones = XR_LAZY_PRECACHE_MODULES.find((m) => m.id === 'droneSwarm');
  assert.ok(drones && drones.chunkPattern.test('assets/droneSwarm-abc123.js'));
  for (const id of ['formationPlanner', 'clearanceQa', 'skybrushImport', 'DroneEditor']) assert.ok(!XR_LAZY_PRECACHE_MODULES.some((m) => m.id === id), `${id} is not an XR lazy module`);
  const panel = src('src/components/spectacle/SpectacleBuilderPanel.tsx');
  assert.match(panel, /React\.lazy\(\(\) => import\('\.\/DroneEditor'\)\)/);
  assert.match(panel, /data-spectacle-slot=\{SPECTACLE_PANEL_SLOTS\[2\]\.id\}/);
  const editor = src('src/components/spectacle/DroneEditor.tsx');
  assert.match(editor, /Preview QA only|CLEARANCE_DISCLAIMER|disclaimer/);
  assert.doesNotMatch(editor, /className="[^"]*\bf4-/, 'no new CSS classes');
  const bundle = src('scripts/check-bundle.mjs');
  for (const s of ['stageforge\\.spectacle\\.drones\\.v1', 'stageforge\\.import\\.skybrush\\.v1', 'stageforge\\.import\\.droneCsv\\.v1']) assert.ok(bundle.includes(s), s);
  assert.match(bundle, /droneSwarm\|sfTrajectory\|formationPlanner/);
  assert.match(bundle, /formationWorker\|formationRunner/);
  for (const id of ['formationRunner', 'formationWorker']) assert.ok(!XR_LAZY_PRECACHE_MODULES.some((m) => m.id === id), `${id} is not an XR startup module`);
  for (const f of ['App.tsx', 'engine/StageEngine.ts']) assert.doesNotMatch(src(`src/${f}`), /drones\/|skybrush|droneCsv/, `${f}: no static F4 import`);
  assert.match(src('src/App.tsx'), /addAssets: mergeBundleAssets/);
  // `M3`: installing bundle assets re-syncs the spectacle so drone trajectories bound to new assets appear.
  assert.match(src('src/App.tsx'), /const installBundleAssets = [\s\S]{0,600}?syncSpectacle\(\);\s*\};/);
});

// ---------- QA fix pass (H1 / M1–M6 / L1–L9) ----------

test('F4 H1: 2,048 drones $ref-ing ONE tiny infinite-loop ledctrl program reject with "limit" in < 1 s', async () => {
  // LOOP_BEGIN ∞ { SET_COLOR red 1 frame; SET_BLACK 1 frame } LOOP_END: 180,000 keys per drone over a 1 h show, under
  // the per-drone cap — only the show-wide budget stops 2,048 drones from materializing ~368 M keys.
  const prog = Uint8Array.from([0x0c, 0, 0x04, 255, 0, 0, 1, 0x06, 1, 0x0d, 0x00]);
  const lights = { version: 1, data: Buffer.from(prog).toString('base64') };
  const trajectory = { version: 1, takeoffTime: 0, points: [[0, [0, 0, 0], []], [3600, [0, 0, 10], []]] };
  const drones = Array.from({ length: 2048 }, () => ({ type: 'generic', settings: { trajectory: { $ref: 'traj.json' }, lights: { $ref: 'lights.json' } } }));
  const zipped = zipSync({
    'show.json': strToU8(JSON.stringify({ version: 1, swarm: { drones } })),
    'traj.json': strToU8(JSON.stringify(trajectory)),
    'lights.json': strToU8(JSON.stringify(lights)),
  });
  const t0 = performance.now();
  await assert.rejects(sky.importDroneFile('loop.skyc', zipped), (e) => e instanceof common.DroneImportError && e.code === 'limit' && /in total/.test(e.message));
  const ms = performance.now() - t0;
  console.log(`# F4 H1 shared-$ref amplification rejected in ${ms.toFixed(1)} ms`);
  assert.ok(ms < 1000, `rejected in ${ms.toFixed(1)} ms`);
  // The budget is ONE object per import: keys, segments, ledctrl steps, walked points and light blocks are capped show-wide.
  const budget = common.createDroneImportBudget();
  assert.deepEqual(budget, {
    keysLeft: 1_000_000,
    segmentsLeft: 4_000_000,
    ledctrlStepsLeft: 8_000_000,
    pointsLeft: 4_000_000,
    lightBlocksLeft: 16_384,
  });
  budget.segmentsLeft = 0;
  assert.throws(() => common.spendSegment(budget), (e) => e.code === 'limit');
  const tight = { keysLeft: 3, segmentsLeft: 10, ledctrlStepsLeft: 1000, pointsLeft: 1000, lightBlocksLeft: 10 };
  assert.throws(() => spec.compileLedctrl(prog, { durationMs: 10_000, budget: tight }), (e) => e.code === 'limit');
});

test('F4 L6: impossible compression ratios are refused up front; a lying ZIP bomb stops inflating at its declared size', async () => {
  const honest = zipSync({ 'show.json': new Uint8Array(4096).fill(32) }, { level: 9 });
  const patchSizes = (zip, size) => {
    const out = zip.slice();
    const dv = new DataView(out.buffer);
    for (let o = 0; o + 4 <= out.length; o++) {
      const sig = dv.getUint32(o, true);
      if (sig === 0x04034b50) dv.setUint32(o + 22, size, true);
      if (sig === 0x02014b50) dv.setUint32(o + 24, size, true);
    }
    return out;
  };
  assert.throws(() => zipMod.openBoundedZip(patchSizes(honest, 1_000_000)), (e) => e instanceof common.DroneImportError && /impossible compression ratio/.test(e.message));
  assert.equal(zipMod.ZIP_MAX_DEFLATE_RATIO, 1032);
  // 48 MiB of zeros (~47 KiB deflated) declared as 16 MiB: a plausible ratio, so only the streamed cap can stop it.
  const bomb = patchSizes(zipSync({ 'show.json': new Uint8Array(48 * 1024 * 1024) }, { level: 9 }), 16 * 1024 * 1024);
  const t0 = performance.now();
  await assert.rejects(zipMod.openBoundedZipAsync(bomb), (e) => e instanceof common.DroneImportError && /inflates past its declared/.test(e.message));
  await assert.rejects(sky.importDroneFile('bomb.skyc', bomb), (e) => e instanceof common.DroneImportError && /inflates past its declared/.test(e.message));
  const ms = performance.now() - t0;
  console.log(`# F4 L6 streamed bomb stop: ${ms.toFixed(1)} ms`);
  assert.ok(ms < 1000, `bomb stopped in ${ms.toFixed(1)} ms`);
  assert.equal(new TextDecoder().decode((await zipMod.openBoundedZipAsync(honest)).read('show.json')).trim(), '', 'honest entries still inflate (streamed)');
  assert.equal(new TextDecoder().decode(zipMod.openBoundedZip(honest).read('show.json')).trim(), '', 'honest entries still inflate (sync fallback)');
  // The streaming path is native: fflate's streaming class would land in the fflate chunk the editor loads at startup.
  assert.doesNotMatch(strip(src('src/importers/skybrush/boundedZip.ts')), /\bInflate\b/);
});

test('F4 M3: releasing the caller bundle reference mid-prepare never throws; asset drones still render', async () => {
  const bundle = await compiler.ssrLoadModule('/src/data/bundleAssets.ts');
  const traj = latticeTrajectory(16, 2, 1000);
  const bytes = T.encodeSfTrajectory(traj);
  const input = await bundle.createBundleAsset({
    id: 'traj-m3', role: 'drone-trajectory', name: 'traj-m3.sf-trajectory', mime: 'application/octet-stream', required: true,
    provenance: { source: 'skybrush-import:skyc', importedAt: '2000-01-01T00:00:00Z', originalName: 'm3.skyc' },
  }, bytes);
  const store = new bundle.BundleAssetStore();
  const ref = store.retain([input]);
  const doc = {
    ...edit.createEmptySpectacle(4),
    droneGroups: [{ id: 'm3', count: 16, source: 'asset', assetId: 'traj-m3', originM: [0, 0, -40], yawDeg: 0, scale: 1, minClearanceM: 1.5, startMs: 0 }],
    assets: [{ id: 'traj-m3', role: 'drone-trajectory', sha256: sha(bytes), bytes: bytes.byteLength, format: 'sf-trajectory', version: 1, droneCount: 16, durationMs: traj.durationMs }],
  };
  const host = { scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high' };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  const pending = runtime.prepare(doc, ref);
  // App's installBundleAssets releases its temporary reference while the lazy droneSwarm chunk is still loading.
  ref.release();
  await pending;
  const info = runtime.getDroneGroupInfo('m3');
  assert.equal(info.error, null, info.error ?? '');
  assert.equal(info.ready, true);
  assert.equal(store.diagnostics().references, 1, 'the runtime holds its own lease');
  runtime.evaluate(500, 1 / 60, false);
  const sys = runtime.getSubsystem('drones');
  assert.equal(sys.droneCount, 16);
  assert.ok(sys.coreMesh.visible, 'asset-backed drones render');
  assert.ok(Array.from(sys.positions.array.subarray(0, 48)).some((v) => v !== 0));
  // A new prepare swaps the lease; dispose releases the last one.
  await runtime.prepare(doc, null);
  assert.equal(store.diagnostics().references, 0, 'the previous lease is released by the next prepare');
  runtime.dispose();
  assert.equal(store.diagnostics().references, 0);
});

test('F4 M4: a > 16 MiB program-track override asset is never decoded or drawn in XR (desktop still flies it)', async () => {
  const small = latticeTrajectory(8, 2, 1000);
  const smallBytes = T.encodeSfTrajectory(small);
  // 64 drones × 4,600 degree-7 legs ≈ 17.1 MB: above the 16 MiB XR cap, below the 24 MiB desktop cap.
  const drones = [];
  for (let i = 0; i < 64; i++) {
    const x = 60 + (i % 8) * 3, z = Math.floor(i / 8) * 3;
    const segments = [];
    for (let k = 0; k < 4600; k++) {
      const y0 = 30 + (k % 2) * 7, y1 = 30 + ((k + 1) % 2) * 7;
      const points = [];
      for (let q = 0; q <= 7; q++) points.push(x, y0 + ((y1 - y0) * q) / 7, z);
      segments.push({ t0Ms: k * 10, durMs: 10, degree: 7, points });
    }
    drones.push({ id: i + 1, originM: [x, 33.5, z], segments, lights: [{ tMs: 0, rgb: [255, 255, 255], mode: 0 }] });
  }
  const bigBytes = T.encodeSfTrajectory(T.buildSfTrajectory(drones, 46000));
  assert.ok(bigBytes.byteLength > T.SFTJ_MAX_BYTES_XR && bigBytes.byteLength <= T.SFTJ_MAX_BYTES_DESKTOP, `${bigBytes.byteLength} B`);
  const doc = {
    ...edit.createEmptySpectacle(6),
    droneGroups: [{ id: 'xr', count: 8, source: 'asset', assetId: 'traj-small', originM: [0, 0, -40], yawDeg: 0, scale: 1, minClearanceM: 1.5, startMs: 0 }],
    programs: [{ id: 'ov', durationMs: 60000, droneTracks: [{ droneGroupId: 'xr', startIndex: 0, count: 8, trajectoryAssetId: 'traj-big' }] }],
  };
  const assets = assetRef(new Map([['traj-small', smallBytes], ['traj-big', bigBytes]]));
  const programs = [{ programId: 'ov', programMs: 500 }];
  const pos = (sys) => Float32Array.from(sys.positions.array.subarray(0, 24));
  const sys = swarmMod.createDroneSwarmSystem();
  await sys.prepare(doc, assets);
  sys.evaluate(frame(500), req());
  const own = pos(sys);
  sys.evaluate(frame(500, { programs }), req());
  const desk = pos(sys);
  assert.notDeepEqual(desk, own, 'desktop flies the override');
  sys.setXrLevel(0);
  sys.evaluate(frame(500, { xr: true, xrLevel: 0, programs }), req());
  assert.equal(sys.xrGeometry.instanceCount, 8);
  assert.deepEqual(pos(sys), own, 'entering XR re-enforces the cap: the > 16 MiB override is not drawn');
  // Prepared INSIDE an XR session: the oversize override is never decoded; it flies again once XR ends.
  const xrSys = swarmMod.createDroneSwarmSystem();
  await xrSys.prepare(doc, assets, { xr: true });
  xrSys.setXrLevel(0);
  xrSys.evaluate(frame(500, { xr: true, xrLevel: 0, programs }), req());
  assert.deepEqual(pos(xrSys), own, 'never decoded in XR');
  xrSys.evaluate(frame(500, { programs }), req());
  assert.deepEqual(pos(xrSys), desk, 'decoded on XR exit');
  sys.dispose();
  xrSys.dispose();
});

test('F4 M5: per-transition cache re-plans only changed transitions (bit-identical); formation worker + runner parity; superseded prepare', async () => {
  const fw = await compiler.ssrLoadModule('/src/spectacle/drones/formationWorker.ts');
  const fr = await compiler.ssrLoadModule('/src/spectacle/drones/formationRunner.ts');
  const enc = (c) => sha(T.encodeSfTrajectory(c.trajectory));
  P.clearFormationTransitionCache();
  P.compileFormationGroup(procGroup(200, FIVE.slice(0, 4)));
  assert.deepEqual([P.formationTransitionCacheStats().hits, P.formationTransitionCacheStats().misses], [0, 3], '3 transitions planned');
  const g5 = procGroup(200, FIVE);
  const appended = P.compileFormationGroup(g5);
  assert.deepEqual([P.formationTransitionCacheStats().hits, P.formationTransitionCacheStats().misses], [3, 4], 'appending a key plans only the new transition');
  const recolor = P.compileFormationGroup(procGroup(200, FIVE.map((k, i) => (i === 2 ? { ...k, rgb: [1, 0, 0] } : k))));
  assert.deepEqual([P.formationTransitionCacheStats().hits, P.formationTransitionCacheStats().misses], [7, 4], 'a colour edit re-plans nothing');
  P.clearFormationTransitionCache();
  const cold = P.compileFormationGroup(g5);
  assert.equal(enc(appended), enc(cold), 'cached compile is bit-identical to a cold one');
  assert.deepEqual(appended.report, cold.report);
  assert.notEqual(enc(recolor), enc(cold), 'the colour edit still reaches the light keys');
  const viaRunner = await fr.compileFormationAsync(g5);
  assert.equal(enc(viaRunner), enc(cold));
  const res = fw.handleFormationRequest({ id: 7, group: g5 });
  assert.equal(res.ok, true);
  assert.equal(res.id, 7);
  assert.equal(sha(T.encodeSfTrajectory(res.trajectory)), enc(cold));
  assert.equal(fw.handleFormationRequest({ id: 8, group: null }).ok, false);
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(fr.compileFormationAsync(g5, { signal: ac.signal }), (e) => e.name === 'AbortError');
  assert.equal(fr.FORMATION_WORKER_TIMEOUT_MS, 10000);
  // A newer prepare supersedes an older one still compiling.
  const sys = swarmMod.createDroneSwarmSystem();
  const docA = { ...edit.createEmptySpectacle(1), droneGroups: [procGroup(60, FIVE.slice(0, 2), { id: 'a' })] };
  const docB = { ...edit.createEmptySpectacle(1), droneGroups: [procGroup(40, FIVE.slice(0, 3), { id: 'b' })] };
  const first = sys.prepare(docA);
  const second = sys.prepare(docB);
  await Promise.all([first, second]);
  assert.equal(sys.getDroneGroupInfo('a'), null, 'the superseded prepare never applied');
  assert.equal(sys.getDroneGroupInfo('b').ready, true);
  assert.equal(sys.droneCount, 40);
  sys.dispose();
});

test('F4 M6: runtime → panel facade expose drone group warnings, compile errors, remaining violations and the compiled trajectory', async () => {
  const panelMod = await compiler.ssrLoadModule('/src/engine/spectaclePanelEngine.ts');
  const group = procGroup(80, [key(0, 'grid', { sizeM: 40 }), key(1000, 'ring', { sizeM: 40, transitionMs: 500 })], { id: 'diag' });
  const doc = {
    ...edit.createEmptySpectacle(2),
    droneGroups: [group, { id: 'gone', count: 4, source: 'asset', assetId: 'traj-missing', originM: [0, 0, 0], yawDeg: 0, scale: 1, minClearanceM: 1.5, startMs: 0 }],
  };
  const host = { scene: new THREE.Scene(), camera, previewFlashState: preview.createPreviewFlashState(), renderTier: 'high' };
  const runtime = runtimeMod.createSpectacleRuntime(host);
  await runtime.prepare(doc);
  const panel = panelMod.createSpectaclePanelEngine({ current: { spectacle: runtime, renderer: { domElement: {} }, gizmoDiagnostics: () => ({ targetKey: null }), setTransformGizmo: () => false } });
  const info = panel.getDroneGroupInfo('diag');
  assert.equal(info.ready, true);
  assert.equal(info.error, null);
  assert.equal(info.cacheKey, P.formationCacheKey(group));
  assert.equal(info.trajectory, runtime.getSubsystem('drones').getTrajectory('diag'), 'QA reuses the compiled trajectory object');
  assert.equal(typeof info.remainingViolations, 'number');
  assert.ok(info.warnings.some((w) => /transition extended|completes/.test(w)), 'planner warnings are surfaced');
  const gone = panel.getDroneGroupInfo('gone');
  assert.equal(gone.ready, false);
  assert.match(gone.error, /missing from the show bundle/);
  assert.equal(panel.getDroneGroupInfo('nope'), null);
  // Source wiring: the inspector shows warnings, the error and a FAIL badge for remaining violations.
  const editor = src('src/components/spectacle/DroneEditor.tsx');
  assert.match(editor, /remainingViolations > 0/);
  assert.match(editor, /data-testid="f4-group-error"/);
  assert.match(editor, /data-testid="f4-group-warning"/);
  runtime.dispose();
});

test('F4 M1 / M2 / L2: Clearance QA is keyed on the formation, importer QA has its own abort + staleness guard, commit is single-flight', () => {
  const editor = strip(src('src/components/spectacle/DroneEditor.tsx'));
  assert.match(editor, /<ClearancePanel key=\{qaKey\(group\)\}/, 'M1: the panel remounts when the formation / clearance / transform changes');
  for (const field of ['g.minClearanceM', 'g.originM', 'g.yawDeg', 'g.scale', 'g.formation']) assert.ok(editor.includes(field), `qaKey covers ${field}`);
  assert.match(editor, /qaAbort\.current\?\.abort\(\)/, 'M2: importer QA is abortable');
  assert.match(editor, /signal: controller\.signal,?\s*\}?\)/, 'M2: the QA signal is passed to runClearanceQaAsync');
  assert.match(editor, /resultRef\.current === target/, 'M2: stale results are ignored');
  assert.match(editor, /disabled=\{!result \|\| qaBusy\}/, 'M2: the QA button is disabled while running');
  assert.match(editor, /useAbortOnUnmount\(abort, qaAbort\)/, 'L2: unmount aborts every controller');
  assert.match(editor, /committingRef\.current\) return;/, 'L2: commit is single-flight');
  assert.doesNotMatch(editor, /compileFormationGroup\(/, 'M5: the editor never compiles formations on the UI thread');
});

test('F4 M-R2-1: Clearance QA and procedural planner respect group.scale (scale < 1 catches world collisions)', () => {
  // Two drones 1.6 m apart in trajectory space: safe at scale 1 (>= 1.5 m), colliding at scale 0.5 (0.8 m < 1.5 m).
  const traj = T.buildSfTrajectory([
    { id: 1, originM: [0, 10, 0], segments: [{ t0Ms: 0, durMs: 2000, degree: 0, points: [0, 10, 0] }] },
    { id: 2, originM: [1.6, 10, 0], segments: [{ t0Ms: 0, durMs: 2000, degree: 0, points: [1.6, 10, 0] }] },
  ], 2000);
  const at1 = Q.analyzeTrajectoryClearance(traj, { minClearanceM: 1.5, scale: 1 });
  assert.equal(at1.passed, true);
  assert.ok(at1.worstClearanceM >= 1.6, `scale 1 worst=${at1.worstClearanceM}`);
  const atHalf = Q.analyzeTrajectoryClearance(traj, { minClearanceM: 1.5, scale: 0.5 });
  assert.equal(atHalf.passed, false, 'scale 0.5 catches 0.8 m world separation < 1.5 m');
  assert.equal(atHalf.minClearanceM, 1.5);
  assert.ok(Math.abs(atHalf.worstClearanceM - 0.8) < 0.02, `scale 0.5 worst=${atHalf.worstClearanceM}`);
  assert.equal(atHalf.violationCount, 1);
  // Procedural planner with scale 0.5 plans wider trajectory spacing so world-scaled clearance passes >= 1.5 m.
  const halfGroup = procGroup(16, [key(0, 'grid', { sizeM: 6 }), key(6000, 'ring', { sizeM: 6 })], { scale: 0.5, minClearanceM: 1.5 });
  const compiled = P.compileFormationGroup(halfGroup);
  const qa = Q.analyzeTrajectoryClearance(compiled.trajectory, { minClearanceM: 1.5, scale: 0.5 });
  assert.equal(qa.passed, true, `scaled procedural compile passes world QA (worst=${qa.worstClearanceM})`);
  assert.ok(qa.worstClearanceM >= 1.49, `world clearance ${qa.worstClearanceM}`);
});

test('F4 M-R2-2: formationRunner queues one job at a time, drops aborted queued jobs, isolates active timeout, and droneSwarm does not cache transient errors', async () => {
  const fr = await compiler.ssrLoadModule('/src/spectacle/drones/formationRunner.ts');
  const saved = globalThis.Worker;
  const sentIds = [];
  let spawns = 0;
  let behavior = 'hang-first';
  globalThis.Worker = class QueueWorker {
    constructor() {
      spawns++;
      queueMicrotask(() => this.onmessage?.({ data: { type: 'ready' } }));
    }
    postMessage(msg) {
      sentIds.push(msg.id);
      if (behavior === 'hang-first' && spawns === 1) return; // first worker hangs until timeout/abort
      queueMicrotask(() => {
        const compiled = P.compileFormationGroup(msg.group);
        this.onmessage?.({ data: { id: msg.id, ok: true, trajectory: compiled.trajectory, report: compiled.report } });
      });
    }
    terminate() {}
  };
  try {
    const g1 = procGroup(12, FIVE.slice(0, 2), { id: 'q1' });
    const g2 = procGroup(12, FIVE.slice(0, 2), { id: 'q2', originM: [10, 0, -40] });
    const g3 = procGroup(12, FIVE.slice(0, 2), { id: 'q3', originM: [20, 0, -40] });
    const ac2 = new AbortController();
    const p1 = fr.compileFormationAsync(g1, { timeoutMs: 25 });
    const p2 = fr.compileFormationAsync(g2, { signal: ac2.signal });
    const p3 = fr.compileFormationAsync(g3, { timeoutMs: 2000 });
    // Abort queued g2 BEFORE g1 finishes: g2 must never be sent to the worker, and g3 must still succeed after g1 times out!
    ac2.abort();
    await assert.rejects(p2, (e) => e.name === 'AbortError' && fr.isTransientFormationError(e));
    await assert.rejects(p1, (e) => /timed out/.test(e.message) && fr.isTransientFormationError(e));
    const r3 = await p3;
    assert.equal(r3.trajectory.droneCount, 12, 'queued job g3 succeeded on respawned worker after g1 timed out');
    assert.equal(sentIds.length, 2, 'aborted queued job g2 was never dispatched to the worker');

    // Transient worker crash in droneSwarm.prepare must NOT be cached permanently: a later prepare retries and succeeds!
    fr.resetFormationWorkerForTests();
    let crashedOnce = false;
    globalThis.Worker = class CrashOnceWorker {
      constructor() {
        queueMicrotask(() => this.onmessage?.({ data: { type: 'ready' } }));
      }
      postMessage(msg) {
        if (!crashedOnce) {
          crashedOnce = true;
          queueMicrotask(() => this.onerror?.({ preventDefault() {} }));
          return;
        }
        queueMicrotask(() => {
          const compiled = P.compileFormationGroup(msg.group);
          this.onmessage?.({ data: { id: msg.id, ok: true, trajectory: compiled.trajectory, report: compiled.report } });
        });
      }
      terminate() {}
    };
    const sw = swarmMod.createDroneSwarmSystem();
    const doc = { ...edit.createEmptySpectacle(4), droneGroups: [procGroup(10, FIVE.slice(0, 2), { id: 'retry-g' })] };
    await sw.prepare(doc, null);
    assert.equal(sw.getDroneGroupInfo('retry-g').ready, false, 'first prepare saw transient worker crash');
    assert.match(sw.getDroneGroupInfo('retry-g').error, /crashed/);
    await sw.prepare(doc, null);
    assert.equal(sw.getDroneGroupInfo('retry-g').ready, true, 'second prepare retried and succeeded (transient error not cached)');
    assert.equal(sw.getDroneGroupInfo('retry-g').error, null);
    sw.dispose();
  } finally {
    fr.resetFormationWorkerForTests();
    if (saved === undefined) delete globalThis.Worker;
    else globalThis.Worker = saved;
  }
});

test('F4 M-R2-3: show-wide CPU step & walked-point budgets reject zero-key NOP loops and equal-timestamp $ref amplification in < 1 s', async () => {
  // 1) 2,048 drones $ref-ing a zero-key looping NOP ledctrl program (10 NOPs + LOOP_BEGIN 255 + LOOP_END, repeated).
  const nopLoop = Uint8Array.from([0x0c, 255, 0x0c, 255, 0x01, 0x01, 0x01, 0x01, 0x01, 0x0d, 0x0d, 0x00]);
  const lights = { version: 1, data: Buffer.from(nopLoop).toString('base64') };
  const traj = { version: 1, takeoffTime: 0, points: [[0, [0, 0, 0], []], [10, [0, 0, 5], []]] };
  const drones = Array.from({ length: 2048 }, () => ({ type: 'generic', settings: { trajectory: { $ref: 't.json' }, lights: { $ref: 'l.json' } } }));
  const nopZip = zipSync({
    'show.json': strToU8(JSON.stringify({ version: 1, swarm: { drones } })),
    't.json': strToU8(JSON.stringify(traj)),
    'l.json': strToU8(JSON.stringify(lights)),
  });
  let t0 = performance.now();
  await assert.rejects(sky.importDroneFile('nop.skyc', nopZip), (e) => e instanceof common.DroneImportError && e.code === 'limit' && /instruction budget/.test(e.message));
  let ms = performance.now() - t0;
  assert.ok(ms < 1000, `NOP loop rejected in ${ms.toFixed(1)} ms`);

  // 2) 2,048 drones $ref-ing a trajectory with 4,000 equal-timestamp points (8.19M walked points, 0 emitted segments).
  const eqPoints = Array.from({ length: 4000 }, () => [0, [0, 0, 0], []]);
  const eqZip = zipSync({
    'show.json': strToU8(JSON.stringify({ version: 1, swarm: { drones } })),
    't.json': strToU8(JSON.stringify({ version: 1, takeoffTime: 0, points: eqPoints })),
    'l.json': strToU8(JSON.stringify({ version: 1, keys: [] })),
  });
  t0 = performance.now();
  await assert.rejects(sky.importDroneFile('eq.skyc', eqZip), (e) => e instanceof common.DroneImportError && e.code === 'limit' && /trajectory points/.test(e.message));
  ms = performance.now() - t0;
  assert.ok(ms < 1000, `equal-timestamp amplification rejected in ${ms.toFixed(1)} ms`);
});

test('F4 L1: runners fall back in-thread only for a worker that never became ready; a crashed ready worker rejects', async () => {
  const fr = await compiler.ssrLoadModule('/src/spectacle/drones/formationRunner.ts');
  const traj = latticeTrajectory(12, 2);
  const direct = Q.analyzeTrajectoryClearance(traj, { minClearanceM: 1.5 });
  const saved = globalThis.Worker;
  let mode = 'crash';
  globalThis.Worker = class FakeWorker {
    constructor() {
      const m = mode;
      queueMicrotask(() => {
        if (m === 'fail-load') { this.onerror?.({ preventDefault() {} }); return; }
        this.onmessage?.({ data: { type: 'ready' } });
        setTimeout(() => this.onerror?.({ preventDefault() {} }), 0);
      });
    }
    postMessage() {}
    terminate() {}
  };
  try {
    await assert.rejects(runner.runClearanceQaAsync(traj, { minClearanceM: 1.5 }), /crashed/);
    await assert.rejects(impRunner.runDroneImportAsync([{ name: 'a.csv', bytes: strToU8('time_ms,id,x,y,z\n0,a,0,0,0\n') }]), (e) => e.code === 'format' && /crashed/.test(e.message));
    await assert.rejects(fr.compileFormationAsync(procGroup(20, FIVE.slice(0, 2))), /crashed/);
    mode = 'fail-load';
    assert.deepEqual(await runner.runClearanceQaAsync(traj, { minClearanceM: 1.5 }), direct, 'CSP-blocked worker → identical in-thread QA');
    const res = await impRunner.runDroneImportAsync([{ name: 'a.csv', bytes: strToU8('time_ms,id,x,y,z\n0,a,0,0,0\n4000,a,0,20,0\n') }]);
    assert.equal(res.report.droneCount, 1);
    const compiled = await fr.compileFormationAsync(procGroup(20, FIVE.slice(0, 2)));
    assert.equal(sha(T.encodeSfTrajectory(compiled.trajectory)), sha(T.encodeSfTrajectory(P.compileFormationGroup(procGroup(20, FIVE.slice(0, 2))).trajectory)));
  } finally {
    if (saved === undefined) delete globalThis.Worker;
    else globalThis.Worker = saved;
  }
  for (const f of ['src/spectacle/drones/clearanceWorker.ts', 'src/importers/droneImportWorker.ts', 'src/spectacle/drones/formationWorker.ts']) {
    assert.match(src(f), /postMessage!\(\{ type: 'ready' \}\)/, `${f} posts the ready handshake`);
  }
});

test('F4 L3: leaf distances are exact chord minima and worstClearanceM is always a measured separation', () => {
  // Two drones 4 m apart that never approach: the hull prune must still report a MEASURED 4 m, not a lower bound.
  const far = T.buildSfTrajectory([
    { id: 1, originM: [0, 10, 0], segments: [{ t0Ms: 0, durMs: 2000, degree: 3, points: [0, 10, 0, 1, 10, 0, 2, 10, 0, 3, 10, 0] }] },
    { id: 2, originM: [0, 10, 4], segments: [{ t0Ms: 0, durMs: 2000, degree: 3, points: [0, 10, 4, 1, 10, 4, 2, 10, 4, 3, 10, 4] }] },
  ], 2000);
  const r = Q.analyzeTrajectoryClearance(far, { minClearanceM: 5 });
  assert.ok(Math.abs(r.worstClearanceM - 4) < 0.011, `worst ${r.worstClearanceM}`);
  assert.equal(r.passed, false);
  const qa = src('src/spectacle/drones/clearanceQa.ts');
  assert.doesNotMatch(qa, /lowerBound/);
  assert.doesNotMatch(qa, /uniform grid/, 'the JSDoc describes the implemented sweep-and-prune, not a grid');
  assert.match(qa, /sweep-and-prune/);
});

test('F4 L8: formation keys pushed past the 1 h cap walk backward and stay strictly increasing', () => {
  let doc = edit.addDroneGroup(edit.createEmptySpectacle(5), [0, 0, -60], 20).doc;
  const id = doc.droneGroups[0].id;
  for (let i = 0; i < 4; i++) doc = edit.addFormationKey(doc, id, { atMs: 3_600_000 }).doc;
  const times = doc.droneGroups[0].formation.keys.map((k) => k.atMs);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] > times[i - 1], `strictly increasing: ${times}`);
  assert.equal(times[times.length - 1], 3_600_000);
  semantics.validateSpectacleSemantics({ spectacle: doc });
  assert.equal((src('src/data/spectacleEdit.ts').match(/Sort keys by time/g) ?? []).length, 1, 'no duplicate JSDoc');
});

test('F4 M-R3-1..5 + L-R3-1: wild 4ms cubic caught, opening formation QA, scaled motion limits, large .skyb lights no stack overflow, XR override room-light', async () => {
  // M-R3-1: 4 ms cubic [2, -10, 14, 2] vs stationary origin crosses 0 despite endpoints at 2 m.
  const wild = T.buildSfTrajectory([
    { id: 1, originM: [0, 0, 0], segments: [{ t0Ms: 0, durMs: 4, degree: 0, points: [0, 0, 0] }] },
    { id: 2, originM: [0, 0, 0], segments: [{ t0Ms: 0, durMs: 4, degree: 3, points: [2, 0, 0, -10, 0, 0, 14, 0, 0, 2, 0, 0] }] },
  ], 4);
  const wildQa = Q.analyzeTrajectoryClearance(wild, { minClearanceM: 1.5 });
  assert.equal(wildQa.passed, false, 'M-R3-1: 4 ms wild cubic crossing origin must FAIL');
  assert.ok(wildQa.worstClearanceM < 0.05, `M-R3-1 worst=${wildQa.worstClearanceM}`);

  // M-R3-2: single-key opening formation at scale 0.1 reports remainingViolations and scaled spacing warning.
  const denseOpen = procGroup(100, [key(0, 'grid', { sizeM: 1 })], { scale: 0.1, minClearanceM: 1.5 });
  const openRes = P.compileFormationGroup(denseOpen);
  assert.ok(openRes.report.remainingViolations > 0, `M-R3-2 opening violations=${openRes.report.remainingViolations}`);
  assert.ok(openRes.report.warnings.some((w) => /0\.0\d m apart/.test(w)), `M-R3-2 scaled spacing warning: ${openRes.report.warnings.join('; ')}`);

  // M-R3-3: 100 local metres at scale 10 (= 1000 world metres) honours 8 m/s world horizontal limit.
  const bigScale = procGroup(1, [key(0, 'grid', { sizeM: 2, centerM: [0, 10, 0] }), key(5000, 'grid', { sizeM: 2, centerM: [100, 10, 0], transitionMs: 2000 })], { scale: 10, minClearanceM: 1.5 });
  const scaledRes = P.compileFormationGroup(bigScale);
  const tr = scaledRes.report.transitions[0];
  assert.ok(tr.usedMs >= 180_000, `M-R3-3 scaled move duration=${tr.usedMs} ms (must keep world speed <= 8 m/s)`);

  // M-R3-4: 1-hour .skyb with repeating 20 ms white/black program produces > 150k keys without stack overflow.
  const loopProg = Uint8Array.from([0x0c, 0, 0x07, 1, 0x06, 1, 0x0d, 0x00]);
  const legs = Array.from({ length: 60 }, () => ({ dur: 60_000, x: [], y: [], z: [] }));
  const skybBytes = skybFile(2, { index: 0, startSb: [0, 0, 0], legs, light: loopProg });
  const skybRes = await sky.importSkyb([{ name: 'long.skyb', bytes: skybBytes }]);
  assert.ok(skybRes.trajectory.lightT.length > 150_000, `M-R3-4 expanded ${skybRes.trajectory.lightT.length} keys without RangeError`);

  // M-R3-5: DroneEditor commit guards unmount + doc revision.
  const editor = strip(src('src/components/spectacle/DroneEditor.tsx'));
  assert.match(editor, /mountedRef\.current = false/);
  assert.match(editor, /!mountedRef\.current \|\| resultRef\.current !== picked \|\| docRef\.current !== docAtStart/);

  // L-R3-1: oversized (> 16 MiB) XR-hidden group with a small white override emits 0 room-flash light in XR.
  const smallWhite = T.encodeSfTrajectory(T.buildSfTrajectory([
    { id: 1, originM: [0, 20, 0], segments: [{ t0Ms: 0, durMs: 2000, degree: 0, points: [0, 20, 0] }], lights: [{ tMs: 0, rgb: [255, 255, 255], mode: 0 }] },
  ], 2000));
  const bigDrones = [];
  for (let i = 0; i < 64; i++) {
    const x = 60 + (i % 8) * 3, z = Math.floor(i / 8) * 3;
    const segments = [];
    for (let k = 0; k < 4600; k++) {
      const y0 = 30 + (k % 2) * 7, y1 = 30 + ((k + 1) % 2) * 7;
      const points = [];
      for (let q = 0; q <= 7; q++) points.push(x, y0 + ((y1 - y0) * q) / 7, z);
      segments.push({ t0Ms: k * 10, durMs: 10, degree: 7, points });
    }
    bigDrones.push({ id: i + 1, originM: [x, 33.5, z], segments, lights: [{ tMs: 0, rgb: [255, 255, 255], mode: 0 }] });
  }
  const bigAsset = T.encodeSfTrajectory(T.buildSfTrajectory(bigDrones, 46000));
  const xrDoc = {
    ...edit.createEmptySpectacle(7),
    droneGroups: [{ id: 'big', count: 1, source: 'asset', assetId: 'traj-big', originM: [0, 0, -40], yawDeg: 0, scale: 1, minClearanceM: 1.5, startMs: 0 }],
    programs: [{ id: 'ov', durationMs: 2000, droneTracks: [{ droneGroupId: 'big', startIndex: 0, count: 1, trajectoryAssetId: 'traj-small' }] }],
  };
  const sw = swarmMod.createDroneSwarmSystem();
  await sw.prepare(xrDoc, assetRef(new Map([['traj-big', bigAsset], ['traj-small', smallWhite]])));
  sw.setXrLevel(0);
  const out = req();
  sw.evaluate(frame(500, { xr: true, xrLevel: 0, programs: [{ programId: 'ov', programMs: 500 }] }), out);
  assert.equal(out.r + out.g + out.b, 0, 'L-R3-1: XR-hidden oversized group emits zero room-flash light even with small override');
  sw.dispose();
});

test('F4 M-R4-1 + M-R4-2: StrictMode mountedRef effect replay keeps commit live; quantized scaled small moves obey <= 8/4 m/s and <= 4 m/s²', () => {
  // M-R4-1: verify mountedRef effect setup sets `true` AND cleanup sets `false` (StrictMode setup→cleanup→setup stays mounted).
  const editorSrc = src('src/components/spectacle/DroneEditor.tsx');
  assert.match(editorSrc, /useEffect\(\(\) => \{\s*mountedRef\.current = true;\s*return \(\) => \{ mountedRef\.current = false; \};\s*\}, \[\]\);/);
  const mountedRef = { current: true };
  const setup = () => { mountedRef.current = true; return () => { mountedRef.current = false; }; };
  const cleanup1 = setup();
  cleanup1();
  assert.equal(mountedRef.current, false, 'cleanup clears mountedRef');
  const cleanup2 = setup();
  assert.equal(mountedRef.current, true, 'StrictMode second setup restores mountedRef so commits succeed');
  cleanup2();
  assert.equal(mountedRef.current, false, 'real unmount clears mountedRef so post-unmount commits abort');

  // M-R4-2 / M-R5-1: exact analytical velocity, acceleration AND C¹ boundary continuity on the DECODED .sf-trajectory.
  const verifyMotionAndContinuity = (decoded, scale, label) => {
    const pts = new Float64Array(24);
    const nextPts = new Float64Array(24);
    let maxHv = 0, maxVv = 0, maxAcc = 0, maxJump = 0;
    const endVel = (p, deg, durSec, atEnd) => {
      if (deg === 0 || durSec <= 0) return [0, 0, 0];
      if (deg === 1) return [(p[3] - p[0]) / durSec * scale, (p[4] - p[1]) / durSec * scale, (p[5] - p[2]) / durSec * scale];
      const o = atEnd ? (deg - 1) * 3 : 0;
      const k = (deg / durSec) * scale;
      return [(p[o + 3] - p[o]) * k, (p[o + 4] - p[o + 1]) * k, (p[o + 5] - p[o + 2]) * k];
    };
    for (let d = 0; d < decoded.droneCount; d++) {
      const s0 = decoded.segStart[d], sc = decoded.segCount[d];
      for (let s = s0; s < s0 + sc; s++) {
        const deg = T.trajectorySegmentPoints(decoded, s, pts);
        const durSec = decoded.segDur[s] / 1000;
        if (deg === 3 && durSec > 0) {
          for (let k = 0; k <= 32; k++) {
            const u = k / 32;
            const b0 = (1 - u) * (1 - u), b1 = 2 * (1 - u) * u, b2 = u * u;
            const vx = (3 / durSec) * (b0 * (pts[3] - pts[0]) + b1 * (pts[6] - pts[3]) + b2 * (pts[9] - pts[6])) * scale;
            const vy = (3 / durSec) * (b0 * (pts[4] - pts[1]) + b1 * (pts[7] - pts[4]) + b2 * (pts[10] - pts[7])) * scale;
            const vz = (3 / durSec) * (b0 * (pts[5] - pts[2]) + b1 * (pts[8] - pts[5]) + b2 * (pts[11] - pts[8])) * scale;
            maxHv = Math.max(maxHv, Math.hypot(vx, vz));
            maxVv = Math.max(maxVv, Math.abs(vy));
          }
          for (const u of [0, 1]) {
            const ax = (6 / (durSec * durSec)) * ((1 - u) * (pts[6] - 2 * pts[3] + pts[0]) + u * (pts[9] - 2 * pts[6] + pts[3])) * scale;
            const ay = (6 / (durSec * durSec)) * ((1 - u) * (pts[7] - 2 * pts[4] + pts[1]) + u * (pts[10] - 2 * pts[7] + pts[4])) * scale;
            const az = (6 / (durSec * durSec)) * ((1 - u) * (pts[8] - 2 * pts[5] + pts[2]) + u * (pts[11] - 2 * pts[8] + pts[5])) * scale;
            maxAcc = Math.max(maxAcc, Math.hypot(ax, ay, az));
          }
        }
        if (s + 1 < s0 + sc) {
          const nextDeg = T.trajectorySegmentPoints(decoded, s + 1, nextPts);
          const nextDurSec = decoded.segDur[s + 1] / 1000;
          const vOut = endVel(pts, deg, durSec, true);
          const vIn = endVel(nextPts, nextDeg, nextDurSec, false);
          maxJump = Math.max(maxJump, Math.hypot(vIn[0] - vOut[0], vIn[1] - vOut[1], vIn[2] - vOut[2]));
        }
      }
    }
    assert.ok(maxHv <= 8.001, `${label}: world horiz ${maxHv.toFixed(3)} m/s <= 8`);
    assert.ok(maxVv <= 4.001, `${label}: world vert ${maxVv.toFixed(3)} m/s <= 4`);
    assert.ok(maxAcc <= 4.001, `${label}: world accel ${maxAcc.toFixed(3)} m/s² <= 4`);
    assert.ok(maxJump < 1e-6, `${label}: C¹ boundary velocity jump ${maxJump} m/s == 0`);
  };
  for (const target of [[0.015, 0, 0], [0, 0.015, 0]]) {
    const g = procGroup(1, [
      key(0, 'grid', { sizeM: 1, centerM: [0, 0, 0] }),
      key(500, 'grid', { sizeM: 1, centerM: target, transitionMs: 500 }),
    ], { scale: 10, minClearanceM: 1.5 });
    const compiled = P.compileFormationGroup(g);
    verifyMotionAndContinuity(T.decodeSfTrajectory(T.encodeSfTrajectory(compiled.trajectory)), 10, `M-R5-1 target=${target}`);
  }
  const multi = P.compileFormationGroup(procGroup(24, FIVE.slice(0, 3), { scale: 1.5, minClearanceM: 1.5 }));
  verifyMotionAndContinuity(T.decodeSfTrajectory(T.encodeSfTrajectory(multi.trajectory)), 1.5, 'M-R5-1 multi-shape scale 1.5');
});

test('F4 L5: .skyc time bases are documented (lights show-relative, trajectory takeoff-relative)', () => {
  const doc = src('src/importers/skybrush/skybrushSpec.ts');
  assert.match(doc, /SHOW-relative/);
  assert.match(doc, /TAKEOFF-relative/);
  assert.match(doc, /takeoffTime \+ t/);
});

test('F4 R15-L2: uploadBytes() and snapshotLive() cover ALL submitted GPU slots including dark slots and later lit drones', async () => {
  const doc = {
    ...edit.createEmptySpectacle(2),
    droneGroups: [procGroup(16, [key(0, 'grid', { sizeM: 20, rgb: [1, 0.5, 0.2] })], { id: 'mixed-g' })],
    programs: [
      {
        id: 'p-all-dark',
        durationMs: 2000,
        droneTracks: [{ droneGroupId: 'mixed-g', startIndex: 0, count: 16, keys: [{ atMs: 0, brightness: 0 }] }],
      },
      {
        id: 'p-second-half-lit',
        durationMs: 2000,
        droneTracks: [
          { droneGroupId: 'mixed-g', startIndex: 0, count: 8, keys: [{ atMs: 0, brightness: 0 }] },
          { droneGroupId: 'mixed-g', startIndex: 8, count: 8, keys: [{ atMs: 0, brightness: 1 }] },
        ],
      },
    ],
  };
  const sys = swarmMod.createDroneSwarmSystem();
  await sys.prepare(doc, null, { xr: true });
  sys.setXrLevel(0);

  // 1. All 16 slots dark in XR: drawnDroneCount === 0, yet 16 slots (256 B) were queued for GPU attribute upload!
  sys.evaluate(frame(500, { xr: true, xrLevel: 0, programs: [{ programId: 'p-all-dark', programMs: 500 }] }), req());
  assert.equal(sys.drawnDroneCount, 0, 'all-dark XR frame has drawnDroneCount === 0');
  assert.equal(sys.uploadBytes(), 16 * 16, `R15-L2: uploadBytes must report 256 B for 16 submitted dark slots (got ${sys.uploadBytes()})`);
  assert.equal(sys.snapshotLive().count, 16, 'R15-L2: snapshotLive covers all 16 submitted slots');

  // 2. First 8 slots dark, last 8 slots illuminated: snapshotLive() must include slots 8..15 (NOT truncate at litCount=8)!
  sys.evaluate(frame(500, { xr: true, xrLevel: 0, programs: [{ programId: 'p-second-half-lit', programMs: 500 }] }), req());
  assert.equal(sys.drawnDroneCount, 8, '8 illuminated drones');
  assert.equal(sys.uploadBytes(), 16 * 16, 'R15-L2: uploadBytes reports all 16 submitted slots (256 B)');
  const snap = sys.snapshotLive();
  assert.equal(snap.count, 16, 'R15-L2: snapshotLive count === 16 submitted slots');
  assert.equal(snap.colors.length, 16 * 4);
  assert.equal(snap.colors[0 * 4 + 3], 0, 'slot 0 alpha is 0');
  assert.ok(snap.colors[8 * 4 + 3] > 0.5, `R15-L2: slot 8 (past litCount=8) illuminated alpha preserved in snapshotLive (got ${snap.colors[8 * 4 + 3]})`);
  sys.dispose();
});
