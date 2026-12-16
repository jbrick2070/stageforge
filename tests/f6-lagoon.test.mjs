import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { after, test } from 'node:test';
import { zipSync, strToU8 } from 'fflate';
import { createServer } from 'vite';

const GOLDEN_LAGOON_NOCTURNE_SHA256 = '781201cd12b4d9a22815db2d4070fffbc6cd2951c51971956ab22c952da1ea15';
const GOLDEN_BLANK_LAGOON_SHA256 = '173457f65e2fa26e330a77a938ba532cfa78fa971a5af8ef7764a720b6c44896';
const FROZEN_WAVE_F_FILE_SHA256 = {
  'src/data/presets.ts': 'f9864de08427fb2715a75f0f03f5912107adb7a7d6ca0735a14143f208a9fbb2',
  'src/data/demoLooks.ts': 'bdfbf509b7f2be13926153e87d2f41d3e827f0a33222e22d3f26d489ea0b91b5',
  'src/engine/StageEngine.ts': 'a9174ef8093d81509f5c972c9a3eb2649c8436dfc1d2916660accccb5e63dd07',
  'src/schemas/show-v24.schema.json': '1afc3979e8abf8232c3c3226f6b6ec2c5251a11cc6f890342d0c41a33cbbb1e8',
};

function cpuBusy(a, b) {
  let busy = 0;
  let total = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const t0 = a[i].times;
    const t1 = b[i].times;
    const idle = Math.max(0, t1.idle - t0.idle);
    const active = Math.max(0, t1.user - t0.user) + Math.max(0, t1.nice - t0.nice) + Math.max(0, t1.sys - t0.sys) + Math.max(0, t1.irq - t0.irq);
    busy += active;
    total += active + idle;
  }
  return total > 0 ? busy / total : 0;
}

/**
 * Sprint F6: Outdoor Lagoon waterfront venue, Blank Lagoon Canvas sandbox, 360 s / 5-act Flagship Show
 * ("Lagoon Nocturne"), XR admission & blackout discipline, deterministic acoustic boom & 1,000-drone clearance
 * qualification, and frozen-file immutability guarantees.
 */
const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const THREE = await compiler.ssrLoadModule('three');
const showFileMod = await compiler.ssrLoadModule('/src/data/showFile.ts');
const sem = await compiler.ssrLoadModule('/src/data/spectacleSemantics.ts');
const edit = await compiler.ssrLoadModule('/src/data/spectacleEdit.ts');
const lagoonShow = await compiler.ssrLoadModule('/src/spectacle/shows/lagoonNocturne/lagoonShow.ts');
const lagoonVenueMod = await compiler.ssrLoadModule('/src/spectacle/venue/lagoonVenue.ts');
const runtimeMod = await compiler.ssrLoadModule('/src/spectacle/core/spectacleRuntime.ts');
const previewFlashMod = await compiler.ssrLoadModule('/src/engine/previewFlash.ts');
const planner = await compiler.ssrLoadModule('/src/spectacle/drones/formationPlanner.ts');
const clearance = await compiler.ssrLoadModule('/src/spectacle/drones/clearanceQa.ts');
const boomBank = await compiler.ssrLoadModule('/src/spectacle/audio/boomBank.ts');
const boomMix = await compiler.ssrLoadModule('/src/spectacle/audio/boomMix.ts');
const renderProbe = await compiler.ssrLoadModule('/src/engine/renderProbe.ts');
const sfTraj = await compiler.ssrLoadModule('/src/spectacle/drones/sfTrajectory.ts');
const xrHandoff = await compiler.ssrLoadModule('/src/xr/xrHandoff.ts');
const xrHandoffVerify = await compiler.ssrLoadModule('/src/xr/xrHandoffVerify.ts');
const atmosphereMod = await compiler.ssrLoadModule('/src/engine/atmosphereLook.ts');
const offlineSessionMod = await compiler.ssrLoadModule('/src/capture/offlineSession.ts');
const headMotionMod = await compiler.ssrLoadModule('/src/engine/headMotion.ts');
const audioMod = await compiler.ssrLoadModule('/src/engine/audioModulation.ts');
const fixtureOpticsMod = await compiler.ssrLoadModule('/src/engine/fixtureOpticsModel.ts');
const dmxPatchMod = await compiler.ssrLoadModule('/src/data/dmxPatch.ts');
const schedulerMod = await compiler.ssrLoadModule('/src/spectacle/core/programScheduler.ts');
const detailedHumansMod = await compiler.ssrLoadModule('/src/engine/detailedHumans.ts');
const showBundleMod = await compiler.ssrLoadModule('/src/data/showBundle.ts');
const bundleAssetsMod = await compiler.ssrLoadModule('/src/data/bundleAssets.ts');
const droneSwarmMod = await compiler.ssrLoadModule('/src/spectacle/drones/droneSwarm.ts');

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function makeRuntimeHost(scene, overrides = {}) {
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 220);
  return {
    scene,
    camera,
    previewFlashState: previewFlashMod.createPreviewFlashState(),
    renderTier: 'high',
    spectacleMaster: 1,
    offlineSession: false,
    webXrLease: null,
    xrPerEyeStats: null,
    timeline: null,
    cues: [],
    ...overrides,
  };
}

test('Blank Lagoon Canvas & Lagoon Nocturne serialize and pass strict v24 schema + semantic validation', () => {
  const blank = lagoonShow.buildBlankLagoonCanvas();
  const flagship = lagoonShow.buildLagoonNocturneShow();

  for (const [label, doc] of [['blank-lagoon', blank], ['lagoon-nocturne', flagship]]) {
    assert.equal(doc.format, 'stageforge-show', `${label}: format`);
    assert.equal(doc.version, 24, `${label}: version`);
    const json = JSON.stringify(doc);
    const parsed = showFileMod.parseShowFile(json);
    assert.equal(parsed.version, 24, `${label}: parsed version`);
    assert.ok(parsed.spectacle, `${label}: parsed spectacle`);
    assert.equal(parsed.spectacle.environment?.kind, 'lagoon-night', `${label}: lagoon-night env`);
    assert.equal(parsed.spectacle.environment?.farClipM, 690, `${label}: farClipM 690 m`);

    // Throws on any semantic violation; returns void when strictly valid.
    assert.doesNotThrow(() => sem.validateSpectacleSemantics(parsed.spectacle, {
      cues: parsed.cues,
      timeline: parsed.timeline,
    }), `${label}: zero semantic validation errors`);
  }

  // Blank Lagoon Canvas is a clean Planet Coaster authoring sandbox with zero pre-placed spectacle fixtures.
  assert.equal(blank.spectacle.flames?.length ?? 0, 0);
  assert.equal(blank.spectacle.fountains?.length ?? 0, 0);
  assert.equal(blank.spectacle.waterLights?.length ?? 0, 0);
  assert.equal(blank.spectacle.fireworkRacks?.length ?? 0, 0);
  assert.equal(blank.spectacle.droneGroups?.length ?? 0, 0);
  assert.equal(blank.spectacle.programs?.length ?? 0, 0);
  assert.ok((blank.cameraShots?.length ?? 0) >= 5, 'Blank Lagoon Canvas includes 5 camera shots');

  // File wrapper helper returns valid named .stageforge.show.json files.
  const f1 = lagoonShow.createLagoonShowFile('lagoon-nocturne');
  const f2 = lagoonShow.createLagoonShowFile('blank-lagoon');
  assert.equal(f1.name, 'lagoon-nocturne.stageforge.show.json');
  assert.equal(f2.name, 'blank-lagoon-canvas.stageforge.show.json');
});

test('Lagoon Nocturne & Blank Lagoon Canvas are bit-exact deterministic across repeated builds', () => {
  const a1 = JSON.stringify(lagoonShow.buildLagoonNocturneShow());
  const a2 = JSON.stringify(lagoonShow.buildLagoonNocturneShow());
  assert.equal(a1, a2, 'Lagoon Nocturne double build byte-identical');

  const b1 = JSON.stringify(lagoonShow.buildBlankLagoonCanvas());
  const b2 = JSON.stringify(lagoonShow.buildBlankLagoonCanvas());
  assert.equal(b1, b2, 'Blank Lagoon Canvas double build byte-identical');

  // Lock deterministic golden hashes so accidental edits cannot silently drift the flagship show.
  const flagshipHash = sha256(a1);
  const blankHash = sha256(b1);
  assert.equal(flagshipHash, GOLDEN_LAGOON_NOCTURNE_SHA256, 'Lagoon Nocturne golden SHA-256');
  assert.equal(blankHash, GOLDEN_BLANK_LAGOON_SHA256, 'Blank Lagoon Canvas golden SHA-256');
});

test('Lagoon Nocturne matches converged Â§6 counts: barge rig, 48 flames, 64 fountains, 32 lights, 600 shells (all 9 families), 1,000 drones, 5 acts, 360 s blackout', () => {
  const show = lagoonShow.buildLagoonNocturneShow();
  const { rig, spectacle, cues, timeline } = show;

  // Barge rig counts
  assert.equal(rig.venue, 'festival');
  const trussFixtures = rig.trussPods.flatMap((p) => p.fixtures);
  const movingHeadCount = trussFixtures
    .filter((f) => f.type === 'beam' || f.type === 'wash' || f.type === 'spot')
    .reduce((sum, f) => sum + f.count, 0)
    + (rig.floorFx ?? []).filter((f) => f.type === 'floor_beam').reduce((sum, f) => sum + f.count, 0);
  const laserCount = trussFixtures
    .filter((f) => f.type === 'laser')
    .reduce((sum, f) => sum + f.count, 0);
  assert.equal(movingHeadCount, 48, '48 moving heads (16 front beams + 16 mid washes + 8 upstage beams + 8 floor beams)');
  assert.equal(laserCount, 6, '6 overhead lasers');
  assert.equal(rig.ledWall.enabled, true, 'main LED wall enabled');
  assert.equal(rig.ledWall.sideWings, true, 'side LED wings enabled (2 procedural LED surfaces)');
  assert.ok((rig.audioRig.crowdDensity ?? 1) <= 0.5, 'lean crowd density <= 0.5');

  // Every look & cue keeps laser audienceScan strictly false
  assert.equal(show.look.laser.audienceScan, false);
  for (const cue of cues) {
    assert.equal(cue.state.laser.audienceScan, false, `${cue.id}: audienceScan === false`);
  }

  // Spectacle fixture counts (expanded counts match limits)
  const flameNozzles = (spectacle.flames ?? []).reduce((sum, f) => sum + (f.kind === 'bar' ? (f.nozzleCount ?? 1) : 1), 0);
  const fountainJets = (spectacle.fountains ?? []).reduce((sum, f) => sum + (f.kind === 'fan' ? (f.fanCount ?? 1) : 1), 0);
  const waterLights = spectacle.waterLights?.length ?? 0;
  const racks = spectacle.fireworkRacks?.length ?? 0;
  const drones = (spectacle.droneGroups ?? []).reduce((sum, g) => sum + g.count, 0);

  assert.equal(flameNozzles, 48, '48 flame nozzles (<= 64)');
  assert.equal(fountainJets, 64, '64 fountain jets (<= 96)');
  assert.equal(waterLights, 32, '32 underwater RGBW lights');
  assert.equal(racks, 5, '5 shore firework racks');
  assert.equal(drones, 1000, '1,000 procedural drones');

  // 5 reusable programs summing to 360 s (60 + 70 + 70 + 80 + 80)
  const programs = spectacle.programs ?? [];
  assert.equal(programs.length, 5, '5 act programs');
  assert.deepEqual(programs.map((p) => p.durationMs), [60_000, 70_000, 70_000, 80_000, 80_000]);

  // 600 shells across ALL 9 firework families
  const allShells = programs.flatMap((p) => p.fireworkEvents ?? []);
  assert.equal(allShells.length, 600, 'exact 600 firework shells');
  const seenFamilies = new Set(allShells.map((s) => s.family));
  for (const fam of sem.FIREWORK_FAMILY_IDS) {
    assert.ok(seenFamilies.has(fam), `Flagship show includes firework family "${fam}"`);
  }
  for (const s of allShells) {
    assert.ok(s.burstMs >= s.launchMs, `${s.id}: burstMs >= launchMs`);
  }

  // 1,000-drone formation morphs: grid -> heart -> star -> LAGOON -> arch
  const group = spectacle.droneGroups[0];
  assert.equal(group.source, 'procedural');
  assert.equal(group.count, 1000);
  assert.equal(group.minClearanceM, 1.5);
  assert.deepEqual(
    group.formation.keys.map((k) => (k.shape === 'text' ? `text:${k.text}` : k.shape)),
    ['grid', 'heart', 'star', 'text:LAGOON', 'arch'],
  );

  // Unified 360 s Show Timeline with exact blackout over 358-360 s
  assert.equal(timeline.durationMs, 360_000, '360 s unified timeline');
  const finalEv = timeline.events.at(-1);
  assert.equal(finalEv.atMs, 358_000, 'final blackout at 358 s');
  assert.equal(finalEv.look?.blackout, true);
  assert.equal(finalEv.look?.masterDimmer, 0);
  assert.equal(finalEv.spectacle?.stops?.length, 5, 'final blackout stops all 5 act programs');
  assert.equal(spectacle.acoustics?.enabled, true);
  assert.equal(spectacle.acoustics?.speedOfSoundMps, 343);
});

test('Lagoon Nocturne 1,000-drone formation compiles < 300 ms and passes continuous clearance QA (FL8)', async () => {
  const show = lagoonShow.buildLagoonNocturneShow();
  const group = show.spectacle.droneGroups[0];

  planner.clearFormationTransitionCache();
  planner.compileFormationGroup(group); // JIT warm-up (same methodology as tests/f4-drones.test.mjs)
  const attempts = [];
  const deadline = performance.now() + 10_000;
  // 1 everywhere except the release workflow, which sets STAGEFORGE_CPU_BUDGET_SCALE for GitHub's slower shared runners.
  const budgetMs = 300 * Math.max(1, Number(process.env.STAGEFORGE_CPU_BUDGET_SCALE) || 1);
  const quietBest = () => Math.min(Infinity, ...attempts.filter((a) => a.busy < 0.5).map((a) => a.ms));
  let compiled;
  while (attempts.length < 3 || (quietBest() >= budgetMs && performance.now() < deadline)) {
    if (attempts.length >= 3) await new Promise((r) => setTimeout(r, 350));
    planner.clearFormationTransitionCache();
    const c0 = os.cpus();
    const t0 = performance.now();
    compiled = planner.compileFormationGroup(group);
    attempts.push({ ms: performance.now() - t0, busy: cpuBusy(c0, os.cpus()) });
  }
  const best = Math.min(...attempts.map((a) => a.ms));
  const quiet = quietBest();
  assert.equal(compiled.trajectory.droneCount, 1000);
  if (Number.isFinite(quiet)) {
    assert.ok(quiet < budgetMs, `1,000-drone formation compile took ${quiet.toFixed(1)} ms on quiet machine (budget < ${budgetMs} ms)`);
  } else {
    assert.ok(best < budgetMs * 3, `1,000-drone formation compile took ${best.toFixed(1)} ms under full parallel contention`);
  }

  // Verify continuous clearance QA across the entire formation flight (minClearanceM = 1.5 m)
  const report = clearance.analyzeTrajectoryClearance(compiled.trajectory, {
    minClearanceM: group.minClearanceM,
  });
  assert.equal(report.passed, true, 'continuous clearance QA passed');
  assert.equal(report.violationCount, 0, `expected 0 clearance violations, got ${report.violationCount} (worst ${report.worstClearanceM.toFixed(3)} m)`);
  assert.ok(report.worstClearanceM >= 1.5 - 1e-3, `worst observed separation ${report.worstClearanceM.toFixed(3)} m >= 1.5 m`);
});

test('Lagoon Nocturne 360 s PCM + boom bank fits <= 256 MiB preflight and mixes 600 booms deterministically', () => {
  const show = lagoonShow.buildLagoonNocturneShow();

  // Arithmetic verification from converged plan Â§6 / Appendix:
  // 360 s * 48,000 Hz * 2 ch * 4 bytes (float32) = 138,240,000 B + 9,216,000 B boom bank = 147,456,000 B (140.6 MiB <= 256 MiB)
  const demoScorePcmBytes = 360 * 48_000 * 2 * 4;
  assert.equal(demoScorePcmBytes, 138_240_000);
  assert.equal(boomBank.BOOM_BANK_BYTES, 9_216_000);
  const totalBytes = boomMix.preflightBoomMix(demoScorePcmBytes);
  assert.equal(totalBytes, 147_456_000);
  assert.ok(totalBytes <= boomMix.BOOM_MIX_MAX_BYTES, 'total audio + boom bank <= 256 MiB');

  // Plan all booms across the full 360 s timeline and verify deterministic mix on a representative 12 s finale slice
  const planned = boomMix.planDocumentBooms(show.spectacle, show.timeline, show.cues);
  assert.equal(planned.length, 600, 'all 600 firework shells produce planned acoustic booms');
  for (const b of planned) {
    assert.ok(b.delayMs >= 150 && b.delayMs <= 4400, `realistic shore acoustic delay (${b.delayMs.toFixed(1)} ms)`);
    assert.ok(b.soundShowMs > b.burstShowMs, 'boom heard strictly after visual burst');
  }

  // Deterministic double-run hash check on an 8 s stereo buffer with booms shifted into [0, 8 s]
  const sampleRate = 48_000;
  const frames = sampleRate * 8;
  const sampleBooms = planned.slice(-60).map((b) => ({
    ...b,
    soundShowMs: Math.max(0, (b.soundShowMs - 340_000) % 6500),
  }));
  const runOnce = () => {
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    const pcm = {
      sampleRate,
      length: frames,
      byteLength: left.byteLength + right.byteLength,
      channels: [left, right],
    };
    const report = boomMix.mixBoomsIntoPcm(pcm, sampleBooms);
    const h = createHash('sha256')
      .update(Buffer.from(left.buffer))
      .update(Buffer.from(right.buffer))
      .digest('hex');
    return { report, hash: h, peak: left.reduce((m, v) => Math.max(m, Math.abs(v)), 0) };
  };
  const r1 = runOnce();
  const r2 = runOnce();
  assert.equal(r1.hash, r2.hash, 'offline acoustic boom mix is bit-exact deterministic');
  assert.equal(r1.report.mixed, sampleBooms.length);
  assert.ok(r1.peak > 0.05 && r1.peak <= 1.0, `bounded audible boom peak (${r1.peak.toFixed(3)})`);
});

test('Lagoon venue obeys FL12 (0 new lights), EL8 (0 RTs), Â§6 draw/tri budgets, castle 45 m height, and non-invasive festival mask/restore', async () => {
  const scene = new THREE.Scene();

  // Simulate StageEngine's legacy festival Venue group (flat ground PlaneGeometry at y=0, unseeded Points stars, plus a truss mesh to keep visible)
  const legacyVenue = new THREE.Group();
  legacyVenue.name = 'Venue';
  const legacyFloor = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), new THREE.MeshBasicMaterial());
  legacyFloor.rotation.x = -Math.PI / 2;
  legacyFloor.position.y = 0;
  const legacyStars = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial());
  const legacyBarrier = new THREE.Mesh(new THREE.BoxGeometry(10, 1, 1), new THREE.MeshBasicMaterial());
  legacyBarrier.position.set(0, 0.5, 8);
  legacyVenue.add(legacyFloor, legacyStars, legacyBarrier);
  scene.add(legacyVenue);

  const venue = lagoonVenueMod.createLagoonVenueSystem(scene);
  scene.add(venue.group);

  const doc = lagoonShow.buildLagoonNocturneShow().spectacle;
  venue.prepare(doc, null, { xr: false });

  // Legacy festival floor & unseeded stars hidden; unrelated venue geometry preserved.
  assert.equal(legacyFloor.visible, false, 'legacy flat festival floor hidden');
  assert.equal(legacyStars.visible, false, 'legacy unseeded festival stars hidden');
  assert.equal(legacyBarrier.visible, true, 'other Venue children stay visible');

  // Zero new THREE.Light instances inside Lagoon venue (FL12).
  let lightCount = 0;
  venue.group.traverse((obj) => {
    if (obj.isLight) lightCount++;
  });
  assert.equal(lightCount, 0, '0 new THREE.Lights in Lagoon venue');

  // Per-category draw & triangle budgets from converged plan Â§6.
  const bDesk = venue.getVenueBreakdown();
  assert.equal(bDesk.water.drawCalls, 2, 'water = 2 draws (surface + basin floor)');
  assert.ok(bDesk.water.triangles <= 8192, `desktop water tris ${bDesk.water.triangles} <= 8,192`);
  assert.ok(bDesk.structures.drawCalls <= 40, `structures draws ${bDesk.structures.drawCalls} <= 40`);
  assert.ok(bDesk.structures.triangles <= 180_000, `structures tris ${bDesk.structures.triangles} <= 180,000`);
  assert.ok(bDesk.skyline.drawCalls <= 6, `skyline draws ${bDesk.skyline.drawCalls} <= 6`);
  assert.ok(bDesk.skyline.triangles <= 60_000, `skyline tris ${bDesk.skyline.triangles} <= 60,000`);
  assert.equal(bDesk.sky.drawCalls, 1, 'seeded sky = 1 draw');
  assert.equal(bDesk.sky.triangles, 0, 'seeded sky = 0 tris');
  assert.ok(bDesk.sky.points <= 2000 && bDesk.sky.points === 1800, `seeded sky points = ${bDesk.sky.points} <= 2,000`);
  // L2: venue GPU buffer ledger must accurately count star attributes (43,200 B) + instance matrices (9,216 B) + geometries (~308 KiB).
  assert.ok(venue.geometryBytes >= 300_000 && venue.geometryBytes < 2 * 1024 * 1024, `Lagoon GPU buffer ledger ${venue.geometryBytes} B includes stars + instance matrices`);

  // L1: verify InstancedMesh.dispose() is called on both tree & skyline instanced meshes on rebuild and dispose.
  const trackedInstanced = [];
  venue.group.traverse((obj) => {
    if (obj.isInstancedMesh) {
      let calls = 0;
      const orig = obj.dispose.bind(obj);
      obj.dispose = () => { calls++; orig(); };
      trackedInstanced.push({ name: obj.name, getCalls: () => calls });
    }
  });
  assert.equal(trackedInstanced.length, 2, '2 InstancedMeshes (trees + horizon skyline)');

  // M5: verify WATER_FRAG uses strictly ascending smoothstep edges (never edge0 >= edge1).
  const venueSource = readFileSync('src/spectacle/venue/lagoonVenue.ts', 'utf8');
  for (const m of venueSource.matchAll(/smoothstep\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,/g)) {
    assert.ok(Number(m[1]) < Number(m[2]), `GLSL smoothstep(${m[1]}, ${m[2]}, ...) must have edge0 < edge1`);
  }

  // Castle spires reach ~45 m (44..46 m bounding box max Y).
  const spires = venue.group.getObjectByName('lagoon-castle-spires');
  assert.ok(spires, 'castle spires mesh exists');
  spires.geometry.computeBoundingBox();
  const maxSpireY = spires.geometry.boundingBox.max.y;
  assert.ok(maxSpireY >= 44.0 && maxSpireY <= 46.0, `castle spire peak ${maxSpireY.toFixed(2)} m â‰ˆ 45 m`);

  // Dynamic XR transition swaps water mesh geometry cleanly without recreating ShaderMaterial (FL12).
  const waterMesh = venue.group.getObjectByName('lagoon-water-surface');
  const matBefore = waterMesh.material;
  const req = { channel: 'waterLights', r: 0, g: 0, b: 0 };
  venue.evaluate({ showMs: 12_000, master: 1, xr: true }, req);
  assert.equal(waterMesh.material, matBefore, 'XR toggle reuses same ShaderMaterial (0 new shader compiles)');
  const bXr = venue.getVenueBreakdown();
  assert.equal(bXr.water.triangles, 2050, 'XR water = 32x32*2 + 2 = 2,050 tris');
  assert.ok(bXr.total.triangles < bDesk.total.triangles, 'XR total tris reduced vs desktop');

  // If StageEngine rebuilds `Venue` (e.g. on rig edit), evaluate re-applies the festival mask cleanly.
  scene.remove(legacyVenue);
  const rebuiltVenue = new THREE.Group();
  rebuiltVenue.name = 'Venue';
  const rebuiltFloor = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), new THREE.MeshBasicMaterial());
  rebuiltFloor.rotation.x = -Math.PI / 2;
  rebuiltVenue.add(rebuiltFloor);
  scene.add(rebuiltVenue);
  venue.evaluate({ showMs: 15_000, master: 1, xr: false }, req);
  assert.equal(rebuiltFloor.visible, false, 'rebuilt festival floor masked automatically');
  assert.equal(legacyFloor.visible, true, 'previous hidden floor restored cleanly');

  // Blackout zeroEmission zeroes water uniforms, castle accent windows, and stars.
  venue.zeroEmission();
  assert.equal(waterMesh.material.uniforms.uMaster.value, 0);
  assert.equal(waterMesh.material.uniforms.uGovernorGain.value, 0);
  const accents = venue.group.getObjectByName('lagoon-castle-accents');
  assert.deepEqual([accents.material.color.r, accents.material.color.g, accents.material.color.b], [0, 0, 0]);
  const sky = venue.group.getObjectByName('lagoon-seeded-sky');
  assert.equal(sky.material.opacity, 0);

  // L1: rebuilding with a new water level disposes previous InstancedMesh buffers cleanly.
  venue.prepare({ ...doc, environment: { ...doc.environment, waterLevelM: 0.25 } }, null, { xr: false });
  for (const item of trackedInstanced) {
    assert.equal(item.getCalls(), 1, `rebuild disposed InstancedMesh "${item.name}"`);
  }
  const secondInstanced = [];
  venue.group.traverse((obj) => {
    if (obj.isInstancedMesh) {
      let calls = 0;
      const orig = obj.dispose.bind(obj);
      obj.dispose = () => { calls++; orig(); };
      secondInstanced.push({ name: obj.name, getCalls: () => calls });
    }
  });
  assert.equal(secondInstanced.length, 2);

  // Disposing restores the legacy Venue cleanly and disposes active InstancedMesh buffers.
  venue.dispose();
  for (const item of secondInstanced) {
    assert.equal(item.getCalls(), 1, `dispose() disposed InstancedMesh "${item.name}"`);
  }
  assert.equal(rebuiltFloor.visible, true, 'dispose restores legacy festival floor visibility');
});

test('SpectacleRuntime integrates Lagoon venue: farClipM 690 m <-> 220 m restore, FL4 blackout, and FL3 XR admission', async () => {
  const scene = new THREE.Scene();
  const host = makeRuntimeHost(scene);
  const rt = runtimeMod.createSpectacleRuntime(host);
  const blank = lagoonShow.buildBlankLagoonCanvas().spectacle;

  assert.equal(host.camera.far, 220, 'initial engine far clip is 220 m');
  await rt.prepare(blank, null);
  assert.equal(host.camera.far, 690, 'Lagoon raises far clip to 690 m');
  assert.ok(rt.getStats().subsystems.includes('venue'), 'Lagoon venue loaded lazily');

  // Operator blackout (dark = true) hides Lagoon venue completely & zeroes emission (FL4).
  const venueSub = rt.getSubsystem('venue');
  assert.ok(venueSub);
  rt.evaluate(10_000, 1 / 60, true);
  assert.equal(venueSub.group.visible, false, 'dark=true hides Lagoon venue');
  assert.equal(rt.getStats().blackedOut, true);

  // H1 / FL4: Spectacle master = 0 with dark = false ALSO hides Lagoon venue completely & zeroes emission
  // (preventing nonblack MeshBasicMaterial basin/skyline or stage-lit structures from leaking on master = 0).
  host.spectacleMaster = 0;
  rt.evaluate(10_000, 1 / 60, false);
  assert.equal(venueSub.group.visible, false, 'master=0 hides Lagoon venue completely (FL4)');
  const waterMesh = venueSub.group.getObjectByName('lagoon-water-surface');
  assert.equal(waterMesh.material.uniforms.uMaster.value, 0, 'master=0 zeroes emissive water shader');

  const previewWater = waterMesh.geometry;
  const markers = rt.getGroup().getObjectByName('stageforge-spectacle-markers');
  markers.visible = true;
  const restore = rt.showXrBaseVenue();
  assert.equal(venueSub.group.visible, true, 'admission counts the venue even when the opening frame blacks it out');
  assert.equal(markers.visible, false, 'admission excludes desktop placement markers');
  assert.notEqual(waterMesh.geometry, previewWater, 'admission uses the XR water geometry');
  restore();
  assert.equal(venueSub.group.visible, false);
  assert.equal(markers.visible, true);
  assert.equal(waterMesh.geometry, previewWater);
  assert.equal(waterMesh.material.uniforms.uMaster.value, 0, 'admission preserves the blackout state');

  // Restore master = 1 and test XR frame-0 admission (FL3): venue stays visible on frame 0 while effects stay suppressed.
  host.spectacleMaster = 1;
  host.webXrLease = { active: true };
  host.xrPerEyeStats = null;
  rt.evaluate(10_000, 1 / 60, false);
  assert.equal(rt.getStats().xrLevel, 'suppressed', 'XR frame 0 stays suppressed until measured');
  assert.equal(venueSub.group.visible, true, 'Lagoon venue stays visible during XR frame-0 base measurement');

  // Once per-eye base measurement arrives within Lagoon ceiling (<= 155 calls / <= 400,000 tris), XR admits L0.
  host.xrPerEyeStats = { calls: 140, tris: 180_000 };
  rt.evaluate(10_016, 1 / 60, false);
  assert.equal(rt.getStats().xrLevel, 0, 'XR admits L0 when Lagoon base <= 155 / 400,000');

  // Clearing spectacle document removes Lagoon venue and restores exact 220 m far clip (FL11).
  host.webXrLease = null;
  await rt.prepare(null, null);
  assert.equal(host.camera.far, 220, 'clearing Lagoon restores exact 220 m far clip');
  assert.equal(rt.getSubsystem('venue'), undefined, 'Lagoon venue disposed and cleared');
  rt.dispose();
});

test('setSpectacleEnvironment authoring helper enables, edits, and disables Lagoon on any venue cleanly', () => {
  const empty = edit.createEmptySpectacle();
  const enabled = edit.setSpectacleEnvironment(empty, { kind: 'lagoon-night' });
  assert.equal(enabled.environment?.kind, 'lagoon-night');
  assert.equal(enabled.environment?.farClipM, 690);
  assert.equal(enabled.environment?.waterLevelM, -0.2);

  const tuned = edit.setSpectacleEnvironment(enabled, { waterLevelM: 0.4, farClipM: 900 });
  assert.equal(tuned.environment?.waterLevelM, 0.4);
  assert.equal(tuned.environment?.farClipM, 900);
  assert.equal(tuned.environment?.widthM, 180, 'unspecified fields preserved');

  const disabled = edit.setSpectacleEnvironment(tuned, null);
  assert.equal(disabled.environment, undefined);
});

test('Frozen Wave F surfaces remain untouched (exact SHA-256 on presets.ts, demoLooks.ts, StageEngine.ts, show-v24.schema.json)', () => {
  for (const [rel, expectedSha] of Object.entries(FROZEN_WAVE_F_FILE_SHA256)) {
    const norm = readFileSync(rel, 'utf8').replace(/\r\n/g, '\n');
    assert.equal(sha256(norm), expectedSha, `L1: frozen file ${rel} SHA-256 must match exact baseline digest`);
  }
  for (const rel of ['src/data/presets.ts', 'src/data/demoLooks.ts', 'src/engine/StageEngine.ts']) {
    const src = readFileSync(rel, 'utf8');
    assert.doesNotMatch(src, /lagoonNocturne|lagoonVenue|LAGOON_NOCTURNE|createLagoonVenueSystem/, `${rel} remains decoupled from Lagoon`);
  }
});

test('H1 & H2: canonical 8x8 analyzeRollingFlashRate catches localized single-cell 5 Hz flash and 7-reversal Math.ceil boundary', () => {
  const generalSamples = Array.from({ length: 9 }, (_, i) => {
    const v = i % 2 === 0 ? 0 : 1;
    const m = { y: v, r: v, g: v, b: v, redRatio: 0, redMetric: 0 };
    return { timeMs: i * 125, grid: { cols: 1, rows: 1, whole: m, cells: [m] } };
  });
  const gen = renderProbe.analyzeRollingFlashRate(generalSamples);
  assert.equal(gen.maxGeneralFlashesPerSec, 4, '7 general luminance reversals in 1 s = Math.ceil(7/2) = 4 flashes/s');

  const redSamples = Array.from({ length: 9 }, (_, i) => {
    const r = i % 2 === 0 ? 0 : 1;
    const m = { y: r * 0.2126, r, g: 0, b: 0, redRatio: r > 0 ? 1 : 0, redMetric: r * 320 };
    return { timeMs: i * 125, grid: { cols: 1, rows: 1, whole: m, cells: [m] } };
  });
  const red = renderProbe.analyzeRollingFlashRate(redSamples);
  assert.equal(red.maxRedFlashesPerSec, 4, '7 saturated-red reversals in 1 s = Math.ceil(7/2) = 4 flashes/s');

  // H1 regression: ACTUAL 640x360 RGBA pixels alternating ONE 80x45 cell between 5 and 365 white pixels
  // (exact Delta-Y = 360/3600 = 0.1000000000000000) at 5 Hz MUST measure 5 Hz with Float64 precision!
  const testW = 640;
  const testH = 360;
  const rgbaLow = new Uint8Array(testW * testH * 4);
  const rgbaHigh = new Uint8Array(testW * testH * 4);
  const fillWhite = (buf, n) => {
    let w = 0;
    for (let y = 0; y < 45 && w < n; y++) {
      for (let x = 0; x < 80 && w < n; x++) {
        const o = (y * testW + x) * 4;
        buf[o] = 255; buf[o + 1] = 255; buf[o + 2] = 255; buf[o + 3] = 255;
        w++;
      }
    }
  };
  fillWhite(rgbaLow, 5);
  fillWhite(rgbaHigh, 365);
  const rgbaSamples = Array.from({ length: 120 }, (_, f) => ({
    timeMs: (f * 1000) / 60,
    grid: renderProbe.computeFrameLuminanceGrid(Math.floor(f / 6) % 2 === 1 ? rgbaHigh : rgbaLow, testW, testH),
  }));
  const loc = renderProbe.analyzeRollingFlashRate(rgbaSamples);
  assert.equal(loc.maxGeneralFlashesPerSec, 5, `H1 exact-0.10-threshold 5 vs 365 px RGBA test expected 5 Hz, got ${loc.maxGeneralFlashesPerSec} Hz`);
});

test('M8 & M9: XR trajectory hydration validates count/duration, fetches once, omits oversized (>16 MiB / >64 MiB), and preserves walk', async () => {
  assert.equal(xrHandoff.MAX_XR_HANDOFF_TRAJECTORY_BYTES, 16 * 1024 * 1024);
  const compiled = planner.compileFormationGroup({
    id: 'vr-drones',
    label: 'VR Test Swarm',
    count: 4,
    source: 'procedural',
    originM: [0, 10, -20],
    yawDeg: 0,
    scale: 1,
    minClearanceM: 1.5,
    startMs: 0,
    formation: {
      algorithm: 'sf-formations-1',
      seed: 7,
      keys: [
        { atMs: 0, shape: 'grid', centerM: [0, 20, 0], sizeM: 12, yawDeg: 0, transitionMs: 1000, rgb: [1, 0.5, 0] },
        { atMs: 2000, shape: 'ring', centerM: [0, 24, 0], sizeM: 14, yawDeg: 0, transitionMs: 2000, rgb: [0.2, 0.8, 1] },
      ],
    },
  });
  const encoded = sfTraj.encodeSfTrajectory(compiled.trajectory);
  const encodedSha = await bundleAssetsMod.sha256(encoded);
  const baseShow = lagoonShow.buildBlankLagoonCanvas();
  const makeAssetShow = (trajOverrides = {}, groupOverrides = {}, extraAssets = []) => ({
    ...baseShow,
    spectacle: {
      ...baseShow.spectacle,
      droneGroups: [{
        id: 'vr-drones',
        label: 'VR Test Swarm',
        count: 4,
        source: 'asset',
        assetId: 'traj-1',
        originM: [0, 10, -20],
        yawDeg: 0,
        scale: 1,
        minClearanceM: 1.5,
        startMs: 0,
        ...groupOverrides,
      }],
      assets: [
        {
          id: 'traj-1',
          role: 'drone-trajectory',
          sha256: encodedSha,
          bytes: encoded.byteLength,
          format: 'sf-trajectory',
          version: 1,
          droneCount: 4,
          durationMs: compiled.trajectory.durationMs,
          ...trajOverrides,
        },
        ...extraAssets,
      ],
    },
  });

  // 1. Valid trajectory: hydrates cleanly, fetched ONCE (excluded from cachedModels), and DroneSwarmSystem reads actual count & duration!
  const validShow = makeAssetShow();
  const validJson = JSON.stringify(validShow);
  const fetchCounts = new Map();
  const fakeRead = async (digest) => {
    fetchCounts.set(digest, (fetchCounts.get(digest) ?? 0) + 1);
    return digest === encodedSha ? { bytes: encoded } : null;
  };
  const okWalk = await xrHandoffVerify.resolveVerifiedCustomWalk(
    'walk-traj-ok',
    { id: 'walk-traj-ok', showJson: validJson, showSha256: sha256(validJson), assetDigests: [encodedSha], createdAt: Date.now() },
    [encodedSha],
    [],
    undefined,
    fakeRead,
  );
  assert.equal(okWalk.isCustom, true);
  assert.equal(okWalk.cachedModels.has(encodedSha), false, 'M8: trajectory digest excluded from cachedModels');
  assert.equal(fetchCounts.get(encodedSha), 1, 'M8: trajectory digest fetched exactly once');
  assert.ok(okWalk.spectacleAssets, 'M9: trajectory hydrated into spectacleAssets');
  const swarmSys = droneSwarmMod.createDroneSwarmSystem();
  await swarmSys.prepare(okWalk.spectacle, okWalk.spectacleAssets);
  const info = swarmSys.getDroneGroupInfo('vr-drones');
  assert.equal(info?.count, 4, 'M9: hydrated DroneSwarmSystem count matches 4');
  assert.equal(info?.durationMs, compiled.trajectory.durationMs, 'M9: hydrated DroneSwarmSystem duration matches SFTJ');
  assert.equal(info?.ready, true, 'M9: hydrated DroneSwarmSystem is ready');
  swarmSys.dispose();
  okWalk.spectacleAssets.release();

  // 1b. M9 valid subset drone group (2 drones referencing a 4-drone SFTJ) MUST pass XR hydration!
  const subsetShow = makeAssetShow({}, { count: 2 });
  const subsetJson = JSON.stringify(subsetShow);
  const subsetWalk = await xrHandoffVerify.resolveVerifiedCustomWalk(
    'walk-traj-subset',
    { id: 'walk-traj-subset', showJson: subsetJson, showSha256: sha256(subsetJson), assetDigests: [encodedSha], createdAt: Date.now() },
    [encodedSha],
    [],
    undefined,
    fakeRead,
  );
  assert.equal(subsetWalk.isCustom, true);
  assert.ok(subsetWalk.spectacleAssets, 'M9: 2-drone subset referencing 4-drone SFTJ hydrates cleanly');
  const subsetSwarm = droneSwarmMod.createDroneSwarmSystem();
  await subsetSwarm.prepare(subsetWalk.spectacle, subsetWalk.spectacleAssets);
  assert.equal(subsetSwarm.getDroneGroupInfo('vr-drones')?.count, 2);
  assert.equal(subsetSwarm.getDroneGroupInfo('vr-drones')?.ready, true);
  subsetSwarm.dispose();
  subsetWalk.spectacleAssets.release();

  // 1c. M8 shared-digest alias: two asset IDs sharing ONE digest fetch cache ONCE and charge aggregate bytes ONCE!
  const aliasFetchCounts = new Map();
  const aliasShow = makeAssetShow({}, {}, [{
    id: 'traj-alias',
    role: 'drone-trajectory',
    sha256: encodedSha,
    bytes: encoded.byteLength,
    format: 'sf-trajectory',
    version: 1,
    droneCount: 4,
    durationMs: compiled.trajectory.durationMs,
  }]);
  const aliasJson = JSON.stringify(aliasShow);
  const aliasWalk = await xrHandoffVerify.resolveVerifiedCustomWalk(
    'walk-traj-alias',
    { id: 'walk-traj-alias', showJson: aliasJson, showSha256: sha256(aliasJson), assetDigests: [encodedSha], createdAt: Date.now() },
    [encodedSha],
    [],
    undefined,
    async (digest) => {
      aliasFetchCounts.set(digest, (aliasFetchCounts.get(digest) ?? 0) + 1);
      return digest === encodedSha ? { bytes: encoded } : null;
    },
  );
  assert.equal(aliasFetchCounts.get(encodedSha), 1, 'M8: two asset IDs sharing one digest trigger exactly ONE cache read');
  assert.ok(aliasWalk.spectacleAssets);
  aliasWalk.spectacleAssets.release();

  // 2. M9 mismatch rejection: 4-drone SFTJ declared as 8 drones in show metadata MUST be rejected!
  const badCountShow = makeAssetShow({ droneCount: 8 }, { count: 8 });
  const badCountJson = JSON.stringify(badCountShow);
  const badCountWalk = await xrHandoffVerify.resolveVerifiedCustomWalk(
    'walk-traj-bad-count',
    { id: 'walk-traj-bad-count', showJson: badCountJson, showSha256: sha256(badCountJson), assetDigests: [encodedSha], createdAt: Date.now() },
    [encodedSha],
    [],
    undefined,
    fakeRead,
  );
  assert.equal(badCountWalk.isCustom, true, 'custom walk preserved when trajectory rejected');
  assert.equal(badCountWalk.spectacleAssets, undefined, 'M9: mismatched droneCount trajectory rejected');
  assert.match(badCountWalk.fallbackNotice ?? '', /failed VR binary\/metadata verification/i);

  // 3. M9 duration mismatch rejection: mismatched durationMs MUST be rejected!
  const badDurShow = makeAssetShow({ durationMs: compiled.trajectory.durationMs + 5000 });
  const badDurJson = JSON.stringify(badDurShow);
  const badDurWalk = await xrHandoffVerify.resolveVerifiedCustomWalk(
    'walk-traj-bad-dur',
    { id: 'walk-traj-bad-dur', showJson: badDurJson, showSha256: sha256(badDurJson), assetDigests: [encodedSha], createdAt: Date.now() },
    [encodedSha],
    [],
    undefined,
    fakeRead,
  );
  assert.equal(badDurWalk.isCustom, true);
  assert.equal(badDurWalk.spectacleAssets, undefined, 'M9: mismatched durationMs trajectory rejected');

  // 4. M8 oversized (>16 MiB) trajectory omitted cleanly WITHOUT fetching bytes or aborting the custom walk!
  const overSha = 'a'.repeat(64);
  const overShow = makeAssetShow({ id: 'traj-big', sha256: overSha, bytes: 17 * 1024 * 1024 }, { assetId: 'traj-big' });
  const overJson = JSON.stringify(overShow);
  let overFetched = false;
  const overWalk = await xrHandoffVerify.resolveVerifiedCustomWalk(
    'walk-traj-over',
    { id: 'walk-traj-over', showJson: overJson, showSha256: sha256(overJson), assetDigests: [overSha], createdAt: Date.now() },
    [overSha],
    [],
    undefined,
    async () => { overFetched = true; return null; },
  );
  assert.equal(overWalk.isCustom, true, 'M8: custom walk preserved when >16 MiB trajectory omitted');
  assert.equal(overFetched, false, 'M8: oversized >16 MiB trajectory never fetched');
  assert.equal(overWalk.spectacleAssets, undefined);
  assert.match(overWalk.fallbackNotice ?? '', /16 MiB|limit/i);

  // 5. M8 openShowBundle with XR_BUNDLE_LIMITS skips extracting oversized drone-trajectory cleanly!
  assert.equal(showBundleMod.XR_BUNDLE_LIMITS.maxTrajectoryBytes, 16 * 1024 * 1024);
  const tinyStore = new bundleAssetsMod.BundleAssetStore(64 * 1024 * 1024);
  const assetIn = await bundleAssetsMod.createBundleAsset({
    id: 'traj-1',
    role: 'drone-trajectory',
    name: 'traj-1.sf-trajectory',
    mime: 'application/octet-stream',
    required: false,
    provenance: { source: 'test', importedAt: new Date().toISOString(), originalName: 'traj-1.sf-trajectory' },
  }, encoded);
  const retained = tinyStore.retain([assetIn]);
  try {
    const bundleBlob = await showBundleMod.createShowBundle(validShow, new Map(), retained);
    const bundleBytes = new Uint8Array(await bundleBlob.arrayBuffer());
    const opened = await showBundleMod.openShowBundle(bundleBytes, {
      limits: { ...showBundleMod.XR_BUNDLE_LIMITS, maxTrajectoryBytes: Math.max(1, encoded.byteLength - 1) },
    });
    assert.equal(opened.assets.length, 0, 'M8: openShowBundle skipped oversized trajectory before extraction');
    assert.ok(opened.warnings.some((w) => /exceeds.*limit.*skipped/i.test(w)), 'M8: warning emitted for skipped trajectory');
  } finally {
    retained.release();
  }
});

test('H3 determinism: OfflineRenderSession snapshots, resets, and restores AtmosphereLookController & fog color', () => {
  const atmo = new atmosphereMod.AtmosphereLookController(0.002, 0.004, 0.008);
  atmo.setPolicy({ requested: true, active: true, suppressedReason: null });
  const fogColor = { r: 0.002, g: 0.004, b: 0.008, setRGB(r, g, b) { this.r = r; this.g = g; this.b = b; } };

  // Warm up live fog tint so currentR/G/B diverge from baseR/G/B before offline export
  for (let i = 0; i < 60; i++) {
    atmo.beginFrame();
    atmo.addFixture(1.0, 0.3, 0.05, 1.4, 1.0);
    atmo.step(1 / 60, 0.9, 1.0, 1.0, false, false);
  }
  const liveApplied = [atmo.getAppliedR(), atmo.getAppliedG(), atmo.getAppliedB()];
  assert.ok(liveApplied[0] > 0.003, 'live warmup shifted fog tint away from base color');

  const host = {
    disposed: false,
    webXrLease: null,
    offlineSession: false,
    rafId: null,
    elapsed: 12.5,
    standby: false,
    lastFrameTime: 12500,
    deferredSceneTime: 12.5,
    lightingBeatPulse: 0.4,
    lightClockOffsetMs: 100,
    beamPhaseOffset: 1,
    washPhaseOffset: 1,
    motorPhaseOffset: 1,
    ledPhaseOffset: 1,
    pendingPreviewBeat: null,
    beamPhaseState: headMotionMod.createGroupPhaseState(),
    washPhaseState: headMotionMod.createGroupPhaseState(),
    laserSpeedPhaseOffsets: [0],
    laserRotPhaseOffsets: [0],
    previewFlashState: previewFlashMod.createPreviewFlashState(),
    audioModState: audioMod.createAudioModulationState(),
    blinderTungsten: fixtureOpticsMod.createTungstenFilamentState(),
    atmosphereLook: atmo,
    fog: { color: fogColor },
    isContextLost: () => false,
    setCaptureOutputInterlock: () => {},
    renderOfflineFrame: () => {
      atmo.beginFrame();
      atmo.addFixture(0.1, 0.6, 1.0, 1.2, 1.0);
      atmo.step(1 / 60, 0.8, 1.0, 1.0, false, false);
      fogColor.setRGB(atmo.getAppliedR(), atmo.getAppliedG(), atmo.getAppliedB());
      return true;
    },
    startLoop: () => {},
  };

  const runPass = () => {
    const sess = offlineSessionMod.beginOfflineRenderSession(host);
    assert.deepEqual(
      [atmo.getAppliedR(), atmo.getAppliedG(), atmo.getAppliedB()],
      [0.002, 0.004, 0.008],
      'session start resets fog controller cleanly to base color',
    );
    const out = [];
    for (let i = 0; i < 10; i++) {
      sess.renderFrame(i * (1000 / 60), { bass: 0, mid: 0, high: 0, rms: 0, beat: false, beatIntensity: 0, peak: 0 }, 1 / 60);
      out.push([fogColor.r, fogColor.g, fogColor.b]);
    }
    sess.end();
    return out;
  };

  const pass1 = runPass();
  // Live state must be faithfully restored after pass 1
  assert.deepEqual([atmo.getAppliedR(), atmo.getAppliedG(), atmo.getAppliedB()], liveApplied);
  assert.deepEqual([fogColor.r, fogColor.g, fogColor.b], liveApplied);

  const pass2 = runPass();
  assert.deepEqual(pass1, pass2, 'consecutive offline passes produce bit-exact fog color sequence');
  assert.deepEqual([atmo.getAppliedR(), atmo.getAppliedG(), atmo.getAppliedB()], liveApplied);
});

test('M3: Lagoon blackout during offline capture restores venue visibility, water emission gain, and blackedOut=false', async () => {
  const scene = new THREE.Scene();
  const host = makeRuntimeHost(scene);
  const runtime = runtimeMod.createSpectacleRuntime(host);
  const doc = lagoonShow.buildBlankLagoonCanvas().spectacle;
  await runtime.prepare(doc);

  runtime.evaluate(15_000, 1 / 60, false);
  const venue = runtime.getSubsystem('venue');
  assert.ok(venue, 'Lagoon venue mounted');
  assert.equal(venue.group.visible, true, 'venue visible before offline capture');
  assert.equal(venue.snapshot().governorGain, 1, 'water gain = 1 before offline capture');
  assert.equal(runtime.getStats().blackedOut, false, 'blackedOut = false before offline capture');

  const snap = runtime.snapshotSession();
  runtime.beginOfflineSession();
  runtime.evaluate(359_000, 1 / 60, true);
  assert.equal(venue.group.visible, false, 'venue hidden on blackout');
  assert.equal(venue.snapshot().governorGain, 0, 'water gain = 0 on blackout');
  assert.equal(runtime.getStats().blackedOut, true, 'blackedOut = true on blackout');

  runtime.restoreSession(snap);
  assert.equal(venue.group.visible, true, 'M3: venue visible restored after offline blackout');
  assert.equal(venue.snapshot().governorGain, 1, 'M3: water emission gain restored to 1');
  assert.equal(runtime.getStats().blackedOut, false, 'M3: runtime blackedOut gate restored to false');
  runtime.dispose();
});

test('M4: DetailedHumans offline suspend/resume preserves promotions, mesh counts, and near/far hysteresis', () => {
  let unbindSawPromoted = null;
  let rebindCalls = 0;
  const dh = new detailedHumansMod.DetailedHumans(
    () => {},
    () => { unbindSawPromoted = dh.hasPromotions(); },
    () => { rebindCalls++; },
  );
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshStandardMaterial();
  const mesh = new THREE.InstancedMesh(geo, mat, 4);
  mesh.count = 1;
  mesh.visible = true;
  const fakeAsset = { id: 'char-a-near', lod: 'near', aabb: { min: [0, 0, 0], max: [1, 1.8, 1] } };
  const promo = { asset: fakeAsset, scale: 1, yaw: 0, radius: 0.4 };
  dh.versions.set('char-a-near', { asset: fakeAsset, state: 'ready', mesh });
  dh.promotion.set('p-1', promo);

  assert.equal(dh.hasPromotions(), true);
  assert.equal(dh.isPromoted('p-1'), true);

  dh.beginOfflineSuspend();
  assert.equal(unbindSawPromoted, true, 'M4: unbindLighting ran while hasPromotions() was true so procedural crowd restored');
  assert.equal(dh.hasPromotions(), false, 'suspended hides promotions from StageEngine');
  assert.equal(dh.isPromoted('p-1'), false);
  assert.equal(mesh.visible, false, 'detailed human mesh hidden during offline export');
  assert.equal(mesh.count, 1, 'mesh.count preserved across offline export');
  assert.equal(dh.evaluate(100, new THREE.Vector3(0, 1, 20)), undefined, 'evaluate is a no-op during offline export');

  dh.endOfflineSuspend();
  assert.equal(rebindCalls, 1);
  assert.equal(mesh.visible, true, 'M4: detailed human mesh visibility restored');
  assert.equal(mesh.count, 1);
  assert.equal(dh.hasPromotions(), true);
  assert.equal(dh.isPromoted('p-1'), true);
  assert.strictEqual(dh.promotion.get('p-1'), promo, 'M4: exact near-LOD promotion object preserved (hysteresis intact)');
  const firstSync = dh.evaluate(200, new THREE.Vector3(0, 1, 20));
  assert.ok(firstSync instanceof Map && firstSync.size === 0, 'M4: first live evaluate returns empty previous map so StageEngine re-suppresses procedural crowd');
  geo.dispose();
  mat.dispose();
});

test('M5: removing Act 2 binding from Lagoon Nocturne sequencer stops prog-act2-water-ballet at 61 s', () => {
  const show = lagoonShow.buildLagoonNocturneShow();
  // Baseline: Act 2 running at 61 s
  const before = schedulerMod.resolveActivePrograms(61_000, show.timeline, show.cues, show.spectacle.programs);
  assert.ok(before.some((p) => p.programId === 'prog-act2-water-ballet'), 'Act 2 active at 61 s before edit');

  // Remove the 60 s timeline row's spectacle binding (mirrors SpectacleBuilderPanel sequencer delete)
  const editedEvents = show.timeline.events.map((ev) => (ev.atMs === 60_000 ? { ...ev, spectacle: undefined } : ev));
  const after = schedulerMod.resolveActivePrograms(
    61_000,
    { ...show.timeline, events: editedEvents },
    show.cues,
    show.spectacle.programs,
  );
  assert.equal(
    after.some((p) => p.programId === 'prog-act2-water-ballet'),
    false,
    'M5: removing Act 2 from sequencer stops prog-act2-water-ballet at 61 s (no hidden duplicate cue binding)',
  );
});

test('M7: Lagoon Nocturne & Blank Lagoon native barge rigs have zero DMX address conflicts and valid effectiveStart > 0 on every unit', () => {
  for (const [label, show] of [['Lagoon Nocturne', lagoonShow.buildLagoonNocturneShow()], ['Blank Lagoon', lagoonShow.buildBlankLagoonCanvas()]]) {
    const patch = dmxPatchMod.buildDmxPatch(show.rig);
    assert.ok(patch.units.length >= 48, `${label}: expected >= 48 patched barge units, got ${patch.units.length}`);
    const conflicts = patch.units.filter((u) => u.conflict || u.effectiveStart <= 0);
    assert.deepEqual(
      conflicts.map((u) => ({ label: u.label, universe: u.universe, start: u.effectiveStart, conflict: u.conflict })),
      [],
      `M7: zero DMX address conflicts allowed on ${label} rig`,
    );
  }
});

test('R4-M3 / R5-L1 / R5-L2: Lagoon Nocturne 284-287 s (48 kHz & 44.1 kHz non-aligned) matches literal full-show slice bit-for-bit and preserves report on re-export', async () => {
  const show = lagoonShow.buildLagoonNocturneShow();
  const bank = boomBank.synthesizeBoomBank();

  // 1. 48 kHz @ 284,000 ms AND 44.1 kHz @ 284,005 ms (non-integer-sample cut = 220.5 samples past 284 s!)
  for (const [sr, startMs] of [[48_000, 284_000], [44_100, 284_005]]) {
    const durMs = 3_000;
    const len = Math.round((durMs / 1000) * sr);
    const makeTrack = (n) => {
      const chL = new Float32Array(n);
      const chR = new Float32Array(n);
      return { sampleRate: sr, numberOfChannels: 2, length: n, durationMs: (n / sr) * 1000, channels: [chL, chR], mono: chL, byteLength: n * 8 };
    };

    // Literal full-show mix up to 290 s sliced at `Math.round((startMs / 1000) * sr)` (`R5-L1`)
    const fullLen = Math.round((290) * sr);
    const fullTrack = makeTrack(fullLen);
    boomMix.mixFireworkBoomsIntoPcm(fullTrack, show.spectacle, show.timeline, show.cues, { bank });
    const cutSample = Math.round((startMs / 1000) * sr);
    const literalL = fullTrack.channels[0].subarray(cutSample, cutSample + len);
    const literalR = fullTrack.channels[1].subarray(cutSample, cutSample + len);

    // Production runtime with range time-map hook `mediaMs => mediaMs + startMs`
    const runtimeTrack = makeTrack(len);
    const host = {
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 220),
      previewFlashState: previewFlashMod.createPreviewFlashState(),
      renderTier: 'high',
      timeline: show.timeline,
      cues: show.cues,
    };
    const runtime = runtimeMod.createSpectacleRuntime(host);
    await runtime.prepare(show.spectacle);
    runtime.setTimeMapHook((mediaMs) => mediaMs + startMs);
    await runtime.prepareAudio(runtimeTrack, { audioOffsetMs: 0 });
    const rtReport = runtime.getBoomMixReport();

    assert.ok(rtReport.mixed >= 28, `${sr} Hz: expected >= 28 overlapping booms, got ${rtReport.mixed}`);
    assert.ok(Math.abs(runtimeTrack.channels[0][0]) > 1e-4, `${sr} Hz: sample 0 must carry pre-cut boom tail`);
    assert.deepEqual(runtimeTrack.channels[0], literalL, `R5-L1 ${sr} Hz L channel must match literal full-show slice bit-for-bit`);
    assert.deepEqual(runtimeTrack.channels[1], literalR, `R5-L1 ${sr} Hz R channel must match literal full-show slice bit-for-bit`);

    // R5-L2: Re-exporting the same PCM buffer in a second audible session never stacks booms AND still publishes the report!
    runtime.beginOfflineSession();
    assert.equal(runtime.getBoomMixReport(), null);
    await runtime.prepareAudio(runtimeTrack, { audioOffsetMs: 0 });
    const secondReport = runtime.getBoomMixReport();
    assert.equal(secondReport?.mixed, rtReport.mixed, 'R5-L2: second audible export with same PCM preserves boomMixReport');
    assert.deepEqual(runtimeTrack.channels[0], literalL, 'L9: second export does not stack booms');
    runtime.dispose();
  }
});

test('R4-M6 / R5-M6 / R5-M7 / R5-L3: real IndexedDB XR handoff does 1 SHA per unique digest, shares decoded trajectory across aliases, warns on failed write, and stages 64 MiB alias with ok=true', async () => {
  const compiled = planner.compileFormationGroup({
    id: 'alias-drones',
    label: 'Alias Swarm',
    count: 4,
    source: 'procedural',
    originM: [0, 10, -20],
    yawDeg: 0,
    scale: 1,
    minClearanceM: 1.5,
    startMs: 0,
    formation: {
      algorithm: 'sf-formations-1',
      seed: 11,
      keys: [
        { atMs: 0, shape: 'grid', centerM: [0, 20, 0], sizeM: 12, yawDeg: 0, transitionMs: 1000, rgb: [1, 1, 1] },
        { atMs: 2000, shape: 'ring', centerM: [0, 24, 0], sizeM: 14, yawDeg: 0, transitionMs: 2000, rgb: [0.3, 0.8, 1] },
      ],
    },
  });
  const encoded = sfTraj.encodeSfTrajectory(compiled.trajectory);
  const encodedSha = await bundleAssetsMod.sha256(encoded);
  const baseShow = lagoonShow.buildBlankLagoonCanvas();
  const aliasIds = ['alias-a', 'alias-b', 'alias-c', 'alias-d'];
  const aliasShow = {
    ...baseShow,
    spectacle: {
      ...baseShow.spectacle,
      droneGroups: aliasIds.map((assetId, idx) => ({
        id: `grp-${idx}`,
        label: `Group ${idx}`,
        count: 4,
        source: 'asset',
        assetId,
        originM: [idx * 10, 10, -20],
        yawDeg: 0,
        scale: 1,
        minClearanceM: 1.5,
        startMs: 0,
      })),
      assets: aliasIds.map((id) => ({
        id,
        role: 'drone-trajectory',
        sha256: encodedSha,
        bytes: encoded.byteLength,
        format: 'sf-trajectory',
        version: 1,
        droneCount: 4,
        durationMs: compiled.trajectory.durationMs,
      })),
    },
  };

  // Minimal synchronous-microtask mock IndexedDB so real `assetCache.ts` (`putCachedAsset`, `getCachedAsset`, `putXrHandoff`) runs end-to-end!
  const stores = { assets: new Map(), xrHandoff: new Map(), recovery: new Map() };
  let failAssetPut = false;
  const makeReq = (fn) => {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      try { req.result = fn(); req.onsuccess?.({ target: req }); }
      catch (e) { req.error = e; req.onerror?.({ target: req }); }
    });
    return req;
  };
  const fakeIdb = {
    open() {
      const db = {
        objectStoreNames: { contains: (n) => Object.prototype.hasOwnProperty.call(stores, n) },
        createObjectStore: (n) => { stores[n] ??= new Map(); return {}; },
        close() {},
        transaction(storeName) {
          const tx = { oncomplete: null, onerror: null, onabort: null, error: null };
          const map = stores[storeName] ?? (stores[storeName] = new Map());
          let failed = false;
          let scheduled = false;
          const finish = () => {
            if (scheduled) return;
            scheduled = true;
            setTimeout(() => {
              if (failed) tx.onerror?.({ target: tx });
              else tx.oncomplete?.({ target: tx });
            }, 0);
          };
          tx.objectStore = () => ({
            get: (k) => { finish(); return makeReq(() => map.get(k)); },
            getAll: () => { finish(); return makeReq(() => [...map.values()]); },
            put: (v) => {
              if (storeName === 'assets' && failAssetPut) {
                failed = true;
                tx.error = new Error('QuotaExceededError');
                finish();
                return makeReq(() => { throw tx.error; });
              }
              const key = storeName === 'assets' ? v.sha256 : v.id;
              map.set(key, v);
              finish();
              return makeReq(() => key);
            },
            delete: (k) => { map.delete(k); finish(); return makeReq(() => undefined); },
          });
          return tx;
        },
      };
      const req = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => { req.onsuccess?.({ target: req }); });
      return req;
    },
  };

  const origIdb = globalThis.indexedDB;
  const origDigest = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle);
  globalThis.indexedDB = fakeIdb;
  try {
    // 1. R5-M7 / R6-M8: Forced putCachedAsset failure returns warning, persists it on record for XR HUD, and omits unstaged digest
    failAssetPut = true;
    const failedStage = await xrHandoff.saveCustomStageForXrWalk({
      showFile: aliasShow,
      resolveTrajectoryBytes: () => encoded,
    });
    assert.equal(failedStage.ok, true);
    assert.ok(failedStage.warnings?.some((w) => /could not be staged/i.test(w)), `R5-M7: failed putCachedAsset must emit warning (got ${JSON.stringify(failedStage.warnings)})`);
    assert.equal(stores.assets.size, 0);
    const failedRec = stores.xrHandoff.get(failedStage.id);
    assert.equal(failedRec.assetDigests.length, 0, 'R5-M7: unstaged digest must not enter assetDigests');
    assert.ok(failedRec.warnings?.some((w) => /could not be staged/i.test(w)), 'R6-M8: handoff warnings must persist on record');
    const failedWalk = await xrHandoffVerify.resolveVerifiedCustomWalk(failedStage.id, failedRec, failedRec.assetDigests, [], undefined);
    assert.ok(failedWalk.takeNotices.some((n) => /could not be staged/i.test(n)), 'R6-M8: XR verifier must surface persisted handoff warnings');

    // 1b. R6-M8: Resolver miss with empty cache emits warning and NEVER publishes missing digest into assetDigests
    failAssetPut = false;
    const missStage = await xrHandoff.saveCustomStageForXrWalk({ showFile: aliasShow });
    assert.equal(missStage.ok, true);
    assert.ok(missStage.warnings?.some((w) => /unavailable in local cache/i.test(w)), `R6-M8: resolver miss must emit warning (got ${JSON.stringify(missStage.warnings)})`);
    assert.equal(stores.xrHandoff.get(missStage.id).assetDigests.length, 0, 'R6-M8: missing digest must not be published as staged');

    // 2. R5-M6: Successful real IndexedDB handoff + real `getCachedAsset` (default reader!) performs 1 binary SHA-256
    //    across all 4 aliases AND `DroneSwarmSystem` shares ONE decoded `SfTrajectory` object across all 4 groups!
    const okStage = await xrHandoff.saveCustomStageForXrWalk({
      showFile: aliasShow,
      resolveTrajectoryBytes: () => encoded,
    });
    assert.equal(okStage.ok, true);
    assert.equal(okStage.warnings, undefined);
    const storedRecord = stores.xrHandoff.get(okStage.id);
    assert.ok(storedRecord);

    let shaCalls = 0;
    globalThis.crypto.subtle.digest = async (...args) => {
      shaCalls++;
      return origDigest(...args);
    };
    // Pass undefined for `readCachedAsset` so production `getCachedAsset` runs!
    const walk = await xrHandoffVerify.resolveVerifiedCustomWalk(
      okStage.id,
      storedRecord,
      storedRecord.assetDigests,
      [],
      undefined,
    );
    assert.equal(walk.isCustom, true);
    assert.equal(shaCalls, 1, `R5-M6: real getCachedAsset + verifyBundleAssetInputs must run 1 binary SHA across 4 aliases, got ${shaCalls}`);
    const swarm = droneSwarmMod.createDroneSwarmSystem();
    await swarm.prepare(walk.spectacle, walk.spectacleAssets, { xr: true });
    assert.equal(swarm.hydratedDroneCount, 16);
    const info0 = swarm.getDroneGroupInfo('grp-0');
    const info1 = swarm.getDroneGroupInfo('grp-1');
    const info2 = swarm.getDroneGroupInfo('grp-2');
    const info3 = swarm.getDroneGroupInfo('grp-3');
    assert.ok(info0?.trajectory && info1?.trajectory && info2?.trajectory && info3?.trajectory);
    assert.strictEqual(info0.trajectory, info1.trajectory, 'R5-M6: alias groups share one decoded SfTrajectory');
    assert.strictEqual(info0.trajectory, info2.trajectory);
    assert.strictEqual(info0.trajectory, info3.trajectory);

    // R6-L4: `drawnDroneCount` counts only visibly lit GPU instances (`alpha > 0`), NOT transparent 0-brightness submissions!
    const zeroBrightDoc = {
      ...walk.spectacle,
      programs: [{
        id: 'prog-dark',
        name: 'Dark',
        durationMs: 2000,
        droneTracks: walk.spectacle.droneGroups.map((g) => ({
          id: `trk-${g.id}`,
          droneGroupId: g.id,
          startIndex: 0,
          count: g.count,
          keys: [{ atMs: 0, brightness: 0 }],
        })),
      }],
    };
    await swarm.prepare(zeroBrightDoc, walk.spectacleAssets, { xr: true });
    swarm.evaluate(
      { showMs: 500, master: 1, blackedOut: false, xr: true, xrLevel: 0, offline: false, programs: [{ programId: 'prog-dark', programMs: 500 }] },
      { channel: 'drones', r: 0, g: 0, b: 0 },
    );
    assert.equal(swarm.drawnDroneCount, 0, 'R6-L4: 0-brightness drones must report drawnDroneCount === 0');

    swarm.dispose();
    walk.spectacleAssets?.release();
    globalThis.crypto.subtle.digest = origDigest;

    // 3. R5-L3 / R6-L3 / R7-L3 / R9-M7: 4 distinct structurally-VALID exact 16 MiB SFTJ trajectories (64 MiB total,
    //    distinct buffers + real SHA-256) + 5th alias -> succeeds with `ok: true`, 4 staged digests, ZERO 64 MiB cap warnings!
    const dig = (n) => n.toString(16).padStart(64, '0');
    const full16 = 16 * 1024 * 1024;
    const makeValid16MiBSftj = (variantByte) => {
      // Exact 16,777,216 B valid SFTJ v1: 16 drones, 16 hover segs, 16 ctrl pts, 2,097,040 light keys (131,065/drone @ 20 ms)
      const d = 16, s = 16, c = 16, keysPerDrone = 131_065, l = d * keysPerDrone, durMs = 3_000_000;
      const buf = new Uint8Array(full16);
      const dv = new DataView(buf.buffer);
      buf[0] = 0x53; buf[1] = 0x46; buf[2] = 0x54; buf[3] = 0x4a; // "SFTJ"
      dv.setUint16(4, 1, true); // version = 1
      dv.setUint16(6, 0, true); // flags = 0
      dv.setUint32(8, d, true);
      dv.setUint32(12, durMs, true);
      dv.setUint32(16, s, true);
      dv.setUint32(20, c, true);
      dv.setUint32(24, l, true);
      dv.setUint32(28, 0, true);
      let off = 32;
      for (let i = 0; i < d; i++) {
        dv.setUint32(off, i + 1, true);
        dv.setFloat32(off + 4, i * 2, true);
        dv.setFloat32(off + 8, 10, true);
        dv.setFloat32(off + 12, 0, true);
        dv.setUint32(off + 16, i, true);
        dv.setUint32(off + 20, 1, true);
        dv.setUint32(off + 24, i * keysPerDrone, true);
        dv.setUint32(off + 28, keysPerDrone, true);
        off += 32;
      }
      for (let i = 0; i < s; i++) {
        dv.setUint32(off, 0, true);
        dv.setUint32(off + 4, durMs, true);
        buf[off + 8] = 0; // degree 0 hover
        buf[off + 9] = 1; // ctrlCount 1
        dv.setUint16(off + 10, 0, true);
        dv.setUint32(off + 12, i, true);
        off += 16;
      }
      off += c * 6; // control points all [0, 0, 0]
      for (let i = 0; i < d; i++) {
        for (let k = 0; k < keysPerDrone; k++) {
          dv.setUint32(off, k * 20, true);
          buf[off + 4] = variantByte;
          buf[off + 5] = 128;
          buf[off + 6] = 255;
          buf[off + 7] = 0;
          off += 8;
        }
      }
      return buf;
    };
    const baseValid16 = makeValid16MiBSftj(1);
    const lightOff0 = 32 + 16 * 32 + 16 * 16 + 16 * 6;
    const realDigests = [];
    for (let k = 1; k <= 4; k++) {
      const buf = k === 1 ? baseValid16 : new Uint8Array(baseValid16);
      buf[lightOff0 + 4] = k;
      const realSha = await bundleAssetsMod.sha256(buf);
      realDigests.push(realSha);
      stores.assets.set(realSha, { sha256: realSha, bytes: buf, mime: 'application/octet-stream', name: `t${k - 1}.sf-trajectory`, storedAt: Date.now() });
    }
    const capShow = {
      ...baseShow,
      spectacle: {
        ...baseShow.spectacle,
        assets: [
          { id: 't0', role: 'drone-trajectory', sha256: realDigests[0], bytes: full16, format: 'sf-trajectory', version: 1, droneCount: 16, durationMs: 3_000_000 },
          { id: 't1', role: 'drone-trajectory', sha256: realDigests[1], bytes: full16, format: 'sf-trajectory', version: 1, droneCount: 16, durationMs: 3_000_000 },
          { id: 't2', role: 'drone-trajectory', sha256: realDigests[2], bytes: full16, format: 'sf-trajectory', version: 1, droneCount: 16, durationMs: 3_000_000 },
          { id: 't3', role: 'drone-trajectory', sha256: realDigests[3], bytes: full16, format: 'sf-trajectory', version: 1, droneCount: 16, durationMs: 3_000_000 },
          { id: 't0-alias', role: 'drone-trajectory', sha256: realDigests[0], bytes: full16, format: 'sf-trajectory', version: 1, droneCount: 16, durationMs: 3_000_000 },
        ],
      },
    };
    const saved = await xrHandoff.saveCustomStageForXrWalk({ showFile: capShow });
    assert.equal(saved.ok, true, 'R5-L3: storage-backed handoff must succeed (ok: true) with real distinct cached bytes');
    assert.equal(stores.xrHandoff.get(saved.id).assetDigests.length, 4, 'R6-L3/R7-L3: all 4 real distinct valid 16 MiB trajectories staged');
    assert.equal(saved.warnings?.filter((w) => /16\/64 MiB|64 MiB/i.test(w)).length ?? 0, 0, `R4-L5: cached alias at 64 MiB cap must not emit false warning (got ${JSON.stringify(saved.warnings)})`);

    // 3b. R9-M7: Four 16 MiB buffers with VALID SHA-256 digests but INVALID SFTJ magic MUST be rejected BEFORE
    //     charging Studio's 64 MiB staging budget, so a 5th valid live-only trajectory is resolved and staged!
    const invalidMagicDigests = [];
    for (let k = 1; k <= 4; k++) {
      const badMagic = new Uint8Array(full16);
      badMagic[0] = k; badMagic[1] = 0x53; badMagic[2] = 0x46; badMagic[3] = 0x54; // invalid SFTJ magic, valid SHA-256!
      const badSha = await bundleAssetsMod.sha256(badMagic);
      invalidMagicDigests.push(badSha);
      stores.assets.set(badSha, { sha256: badSha, bytes: badMagic, mime: 'application/octet-stream', name: `badmagic${k}.sf-trajectory`, storedAt: Date.now() });
    }
    let r9m7LiveResolverCalled = false;
    const r9m7Show = {
      ...baseShow,
      spectacle: {
        ...baseShow.spectacle,
        assets: [
          ...invalidMagicDigests.map((d, i) => ({ id: `bad-magic-${i}`, role: 'drone-trajectory', sha256: d, bytes: full16, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: 1000 })),
          { id: 'live-valid-after-bad-magic', role: 'drone-trajectory', sha256: encodedSha, bytes: encoded.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs },
        ],
      },
    };
    const r9m7Saved = await xrHandoff.saveCustomStageForXrWalk({
      showFile: r9m7Show,
      resolveTrajectoryBytes: (id) => {
        if (id === 'live-valid-after-bad-magic') { r9m7LiveResolverCalled = true; return encoded; }
        return null;
      },
    });
    assert.equal(r9m7Saved.ok, true);
    assert.equal(r9m7LiveResolverCalled, true, 'R9-M7: invalid-magic cached entries must NOT exhaust 64 MiB cap before valid live trajectory');
    assert.deepEqual(stores.xrHandoff.get(r9m7Saved.id).assetDigests, [encodedSha], 'R9-M7: ONLY valid live SFTJ trajectory staged');

    // 3c. R10-L3: Valid digest followed by a LATER alias with stale durationMs emits a Studio metadata verification warning!
    const r10L3Show = {
      ...baseShow,
      spectacle: {
        ...baseShow.spectacle,
        assets: [
          { id: 'good-first', role: 'drone-trajectory', sha256: encodedSha, bytes: encoded.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs },
          { id: 'stale-later-alias', role: 'drone-trajectory', sha256: encodedSha, bytes: encoded.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs + 500 },
        ],
      },
    };
    const r10L3Saved = await xrHandoff.saveCustomStageForXrWalk({
      showFile: r10L3Show,
      resolveTrajectoryBytes: (id) => (id === 'good-first' ? encoded : null),
    });
    assert.equal(r10L3Saved.ok, true);
    assert.ok(
      r10L3Saved.warnings?.some((w) => w.includes('stale-later-alias') && /failed VR binary\/metadata verification/i.test(w)),
      `R10-L3: Studio must warn on stale later alias sharing an already-staged digest (got ${JSON.stringify(r10L3Saved.warnings)})`,
    );

    // 4. R6-M9 / R7-M7 / R7-L2 / R8-L3: Structurally VALID SFTJ binaries with wrong SHA-256 NEVER consume budget
    //    or displace a valid later trajectory, AND >16 handoff warnings append an explicit omitted-warning count!
    const validSftjWrongSha = new Uint8Array(encoded);
    const badMetaShow = {
      ...baseShow,
      spectacle: {
        ...baseShow.spectacle,
        assets: [
          { id: 'corrupt-0', role: 'drone-trajectory', sha256: dig(10), bytes: validSftjWrongSha.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs },
          { id: 'corrupt-1', role: 'drone-trajectory', sha256: dig(11), bytes: validSftjWrongSha.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs },
          { id: 'corrupt-2', role: 'drone-trajectory', sha256: dig(12), bytes: validSftjWrongSha.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs },
          { id: 'corrupt-3', role: 'drone-trajectory', sha256: dig(13), bytes: validSftjWrongSha.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs },
          { id: 'good-0', role: 'drone-trajectory', sha256: encodedSha, bytes: encoded.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs },
        ],
        droneGroups: [
          { ...aliasShow.spectacle.droneGroups[0], id: 'g-bad', source: 'asset', assetId: 'corrupt-0', count: 4 },
          { ...aliasShow.spectacle.droneGroups[1], id: 'g-good', source: 'asset', assetId: 'good-0', count: 4 },
        ],
      },
    };
    const badJson = JSON.stringify(badMetaShow);
    const badShowSha = createHash('sha256').update(Buffer.from(badJson, 'utf8')).digest('hex');
    const manyWarnings = Array.from({ length: 18 }, (_, i) => `Warning #${i + 1}`);
    const badWalk = await xrHandoffVerify.resolveVerifiedCustomWalk(
      'bad-meta-walk',
      { id: 'bad-meta-walk', showJson: badJson, showSha256: badShowSha, assetDigests: [dig(10), dig(11), dig(12), dig(13), encodedSha], warnings: manyWarnings, createdAt: Date.now() },
      [dig(10), dig(11), dig(12), dig(13), encodedSha],
      [],
      undefined,
      async (d) => ({ sha256: d, bytes: d === encodedSha ? encoded : validSftjWrongSha, mime: 'application/octet-stream', name: 'x', storedAt: Date.now() }),
    );
    assert.ok(badWalk.fallbackNotice?.includes('failed VR binary/metadata verification'), `R7-M7: corrupt trajectories reported (got ${JSON.stringify(badWalk.fallbackNotice)})`);
    assert.ok(badWalk.spectacleAssets?.read('drone-trajectory', 'good-0'), 'R7-M7/R8-L3: valid trajectory after structurally-valid wrong-SHA entries MUST still be admitted');
    assert.equal(badWalk.spectacleAssets?.read('drone-trajectory', 'corrupt-0'), undefined, 'R7-M7/R8-L3: structurally-valid wrong-SHA trajectory never retained');
    assert.ok(badWalk.takeNotices.some((n) => /2 more handoff warnings omitted/i.test(n)), `R7-L2: >16 warnings must emit omitted count (got ${JSON.stringify(badWalk.takeNotices)})`);
    badWalk.spectacleAssets?.release();

    // 5. R8-M8: Studio `saveCustomStageForXrWalk` MUST verify cached assets on resolver miss so 4x16 MiB corrupt
    //    cache entries NEVER consume the 64 MiB staging budget or skip a later valid live asset!
    const corruptDigests = [dig(20), dig(21), dig(22), dig(23)];
    const corruptPayload = new Uint8Array(full16);
    corruptPayload[0] = 0xde; corruptPayload[1] = 0xad;
    for (const d of corruptDigests) {
      stores.assets.set(d, { sha256: d, bytes: corruptPayload, mime: 'application/octet-stream', name: 'corrupt.sf-trajectory', storedAt: Date.now() });
    }
    let liveResolverCalled = false;
    const r8m8Show = {
      ...baseShow,
      spectacle: {
        ...baseShow.spectacle,
        assets: [
          ...corruptDigests.map((d, i) => ({ id: `corrupt-cache-${i}`, role: 'drone-trajectory', sha256: d, bytes: full16, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs })),
          { id: 'live-valid', role: 'drone-trajectory', sha256: encodedSha, bytes: encoded.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs },
        ],
      },
    };
    const r8m8Saved = await xrHandoff.saveCustomStageForXrWalk({
      showFile: r8m8Show,
      resolveTrajectoryBytes: (id) => {
        if (id === 'live-valid') { liveResolverCalled = true; return encoded; }
        return null;
      },
    });
    assert.equal(r8m8Saved.ok, true);
    assert.equal(liveResolverCalled, true, 'R8-M8: Studio must ask resolver for valid asset after rejecting corrupt cache entries');
    assert.deepEqual(stores.xrHandoff.get(r8m8Saved.id).assetDigests, [encodedSha], 'R8-M8: only valid live asset digest staged (corrupt cache entries evicted)');

    // 6. R8-L1: Four aliases sharing ONE valid digest where alias 0 has stale durationMs -> EXACTLY 1 fetch and 1 SHA!
    let r8l1Fetches = 0;
    let r8l1Shas = 0;
    globalThis.crypto.subtle.digest = async (alg, data) => {
      if (String(alg).toUpperCase() === 'SHA-256' && data.byteLength === encoded.byteLength) r8l1Shas++;
      return origDigest(alg, data);
    };
    const r8l1Show = {
      ...baseShow,
      spectacle: {
        ...baseShow.spectacle,
        assets: [
          { id: 'alias-bad', role: 'drone-trajectory', sha256: encodedSha, bytes: encoded.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs + 5000 },
          { id: 'alias-ok-1', role: 'drone-trajectory', sha256: encodedSha, bytes: encoded.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs },
          { id: 'alias-ok-2', role: 'drone-trajectory', sha256: encodedSha, bytes: encoded.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs },
          { id: 'alias-ok-3', role: 'drone-trajectory', sha256: encodedSha, bytes: encoded.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs },
        ],
      },
    };
    const r8l1Json = JSON.stringify(r8l1Show);
    const r8l1ShowSha = createHash('sha256').update(Buffer.from(r8l1Json, 'utf8')).digest('hex');
    const r8l1Walk = await xrHandoffVerify.resolveVerifiedCustomWalk(
      'r8l1-walk',
      { id: 'r8l1-walk', showJson: r8l1Json, showSha256: r8l1ShowSha, assetDigests: [encodedSha], createdAt: Date.now() },
      [encodedSha],
      [],
      undefined,
      async (d) => { r8l1Fetches++; return { sha256: d, bytes: encoded, mime: 'application/octet-stream', name: 'ok', storedAt: Date.now() }; },
    );
    assert.equal(r8l1Fetches, 1, `R8-L1: stale first alias must NOT trigger a second fetch (got ${r8l1Fetches})`);
    assert.equal(r8l1Shas, 1, `R8-L1: stale first alias must NOT trigger a second SHA-256 (got ${r8l1Shas})`);
    assert.equal(r8l1Walk.spectacleAssets?.read('drone-trajectory', 'alias-bad'), undefined);
    assert.ok(r8l1Walk.spectacleAssets?.read('drone-trajectory', 'alias-ok-1'));
    assert.ok(r8l1Walk.spectacleAssets?.read('drone-trajectory', 'alias-ok-2'));
    assert.ok(r8l1Walk.spectacleAssets?.read('drone-trajectory', 'alias-ok-3'));
    r8l1Walk.spectacleAssets?.release();

    // R11-M8 / R12-L3 / R12-L4: Schema-valid unavailable model (`createStageModel`) sharing a SHA-256 digest with
    // valid trajectory aliases must NOT suppress trajectory staging, AND reloading the saved handoff must hydrate
    // both trajectory aliases while refusing to admit `SFTJ` bytes as a GLB model (counting the absent model cleanly!).
    const stageModelsMod = await compiler.ssrLoadModule('/src/data/stageModels.ts');
    const sharedModel = stageModelsMod.createStageModel({
      name: 'SharedDigestModel',
      assetSha256: encodedSha,
      bounds: { min: [-1, 0, -1], max: [1, 2, 1] },
    });
    let m8TrajResolveCalls = 0;
    const m8Show = {
      ...baseShow,
      stage: {
        format: 'stageforge-native-stage',
        version: 1,
        walls: [{ id: 'main-led' }],
        screenEvents: [],
        layout: { models: [sharedModel] },
      },
      spectacle: {
        ...baseShow.spectacle,
        assets: [
          { id: 'm8-traj-1', role: 'drone-trajectory', sha256: encodedSha, bytes: encoded.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs },
          { id: 'm8-traj-2', role: 'drone-trajectory', sha256: encodedSha, bytes: encoded.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: compiled.trajectory.durationMs },
        ],
      },
    };
    const m8Saved = await xrHandoff.saveCustomStageForXrWalk({
      showFile: m8Show,
      resolveModelBytes: () => undefined,
      resolveTrajectoryBytes: (_id, sha) => {
        if (sha === encodedSha) { m8TrajResolveCalls++; return encoded; }
        return undefined;
      },
    });
    assert.equal(m8Saved.ok, true);
    assert.equal(m8TrajResolveCalls, 1, `R11-M8: trajectory resolver must run even when an unavailable model shares the same digest (calls=${m8TrajResolveCalls})`);
    const m8Rec = stores.xrHandoff.get(m8Saved.id);
    assert.deepEqual(m8Rec.assetDigests, [encodedSha], 'R12-L3: exactly one deduplicated digest persisted');
    let m8ReadCount = 0;
    const m8Walk = await xrHandoffVerify.resolveVerifiedCustomWalk(
      m8Saved.id,
      m8Rec,
      m8Rec.assetDigests,
      m8Rec.audioAssets ?? [],
      undefined,
      async (d) => { m8ReadCount++; return stores.assets.get(d) ?? null; },
    );
    assert.equal(m8ReadCount, 1, `R13-L2: colliding digest must be read from cache at most ONCE across model & trajectory hydration (got ${m8ReadCount})`);
    assert.equal(m8Walk.isCustom, true, 'R12-L3: schema-valid handoff reloads cleanly as custom walk');
    assert.equal(m8Walk.cachedModels.has(encodedSha), false, 'R12-L4: SFTJ trajectory bytes must NEVER be admitted into cachedModels');
    assert.match(m8Walk.fallbackNotice ?? '', /1 custom 3D model was not in local cache/i, 'R12-L4: absent colliding model must emit placeholder notice');
    assert.deepEqual(m8Walk.spectacleAssets?.read('drone-trajectory', 'm8-traj-1'), encoded, 'R12-L3: alias 1 hydrated with exact bytes');
    assert.deepEqual(m8Walk.spectacleAssets?.read('drone-trajectory', 'm8-traj-2'), encoded, 'R12-L3: alias 2 hydrated with exact bytes');
    m8Walk.spectacleAssets?.release();

    // R14-L1: Real GLB sharing a digest with a trajectory alias is admitted as a model, rejects the trajectory alias,
    // and hashes those bytes AT MOST ONCE across model + trajectory verification (1 read, 1 SHA-256)!
    const glbBytes = new Uint8Array(64);
    glbBytes.set([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 64, 0, 0, 0], 0);
    const glbSha = createHash('sha256').update(glbBytes).digest('hex');
    stores.assets.set(glbSha, { sha256: glbSha, bytes: glbBytes, mime: 'model/gltf-binary', name: 'prop.glb', storedAt: Date.now() });
    const sharedGlbModel = stageModelsMod.createStageModel({
      name: 'RealSharedGlb',
      assetSha256: glbSha,
      bounds: { min: [-1, 0, -1], max: [1, 2, 1] },
    });
    const glbShow = {
      ...baseShow,
      stage: { format: 'stageforge-native-stage', version: 1, walls: [{ id: 'main-led' }], screenEvents: [], layout: { models: [sharedGlbModel] } },
      spectacle: {
        ...baseShow.spectacle,
        assets: [
          { id: 'glb-as-traj', role: 'drone-trajectory', sha256: glbSha, bytes: glbBytes.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: 1000 },
        ],
      },
    };
    const glbShowJson = JSON.stringify(glbShow);
    const glbShowSha = createHash('sha256').update(Buffer.from(glbShowJson, 'utf8')).digest('hex');
    let glbShaCount = 0;
    globalThis.crypto.subtle.digest = async (alg, data) => {
      if (String(alg).toUpperCase() === 'SHA-256' && data.byteLength === glbBytes.byteLength) glbShaCount++;
      return origDigest(alg, data);
    };
    const glbWalk = await xrHandoffVerify.resolveVerifiedCustomWalk(
      'r14l1-walk',
      { id: 'r14l1-walk', showJson: glbShowJson, showSha256: glbShowSha, assetDigests: [glbSha], createdAt: Date.now() },
      [glbSha],
    );
    assert.equal(glbWalk.cachedModels.has(glbSha), true, 'R14-L1: real GLB admitted to cachedModels');
    assert.equal(glbWalk.spectacleAssets?.read('drone-trajectory', 'glb-as-traj'), undefined, 'R14-L1: GLB rejected as trajectory');
    assert.equal(glbShaCount, 1, `R14-L1: shared GLB must be SHA-256 hashed at most ONCE across model & trajectory verification (got ${glbShaCount})`);
    glbWalk.spectacleAssets?.release();

    // Performer-only GLBs stay unstaged. Shared prop and trajectory bytes remain available to XR.
    const performerOnlyDigest = dig(96);
    const performer = (assetSha256) => stageModelsMod.createStageModel({
      name: 'Performer', role: 'performer', assetSha256, bounds: sharedGlbModel.bounds,
    });
    const performerShow = {
      ...m8Show, version: 26, $schema: baseShow.$schema.replace('v24', 'v26'),
      stage: { ...m8Show.stage, layout: { models: [
        performer(performerOnlyDigest), performer(glbSha), performer(encodedSha), sharedGlbModel,
      ] } },
    };
    const stagedModels = [];
    const performerSaved = await xrHandoff.saveCustomStageForXrWalk({
      showFile: performerShow,
      resolveModelBytes: (digest) => { stagedModels.push(digest); return glbBytes; },
      resolveTrajectoryBytes: () => encoded,
    });
    assert.equal(performerSaved.ok, true);
    assert.deepEqual(stagedModels, [glbSha]);
    const performerRecord = stores.xrHandoff.get(performerSaved.id);
    assert.deepEqual(performerRecord.assetDigests, [glbSha, encodedSha]);
    const performerReads = [];
    const performerWalk = await xrHandoffVerify.resolveVerifiedCustomWalk(
      performerSaved.id, performerRecord, [...performerRecord.assetDigests, performerOnlyDigest],
      [], undefined, async (digest) => { performerReads.push(digest); return stores.assets.get(digest) ?? null; },
    );
    assert.equal(performerWalk.isCustom, true);
    assert.deepEqual(performerReads, [glbSha, encodedSha]);
    assert.deepEqual([...performerWalk.cachedModels.keys()], [glbSha]);
    assert.deepEqual(performerWalk.spectacleAssets?.read('drone-trajectory', 'm8-traj-1'), encoded);
    performerWalk.spectacleAssets?.release();

    // R15-L1: Custom injected `readCachedAsset` MUST still verify SHA-256 on shared AND model-only GLBs!
    const badGlbSha = dig(99);
    const badSharedGlbModel = stageModelsMod.createStageModel({
      name: 'CorruptSharedGlb',
      assetSha256: badGlbSha,
      bounds: { min: [-1, 0, -1], max: [1, 2, 1] },
    });
    const badOnlyGlbSha = dig(98);
    const badOnlyGlbModel = stageModelsMod.createStageModel({
      name: 'CorruptOnlyGlb',
      assetSha256: badOnlyGlbSha,
      bounds: { min: [-1, 0, -1], max: [1, 2, 1] },
    });
    const badGlbShow = {
      ...baseShow,
      stage: {
        format: 'stageforge-native-stage', version: 1, walls: [{ id: 'main-led' }], screenEvents: [],
        layout: { models: [badSharedGlbModel, badOnlyGlbModel] },
      },
      spectacle: {
        ...baseShow.spectacle,
        assets: [
          { id: 'bad-glb-traj', role: 'drone-trajectory', sha256: badGlbSha, bytes: glbBytes.byteLength, format: 'sf-trajectory', version: 1, droneCount: 4, durationMs: 1000 },
        ],
      },
    };
    const badGlbJson = JSON.stringify(badGlbShow);
    const badGlbShowSha = createHash('sha256').update(Buffer.from(badGlbJson, 'utf8')).digest('hex');
    const badGlbWalk = await xrHandoffVerify.resolveVerifiedCustomWalk(
      'r15l1-corrupt',
      { id: 'r15l1-corrupt', showJson: badGlbJson, showSha256: badGlbShowSha, assetDigests: [badGlbSha, badOnlyGlbSha], createdAt: Date.now() },
      [badGlbSha, badOnlyGlbSha],
      [],
      undefined,
      async (d) => ({ sha256: d, bytes: glbBytes, mime: 'model/gltf-binary', name: 'corrupt.glb', storedAt: Date.now() }),
    );
    assert.equal(badGlbWalk.cachedModels.has(badGlbSha), false, 'R15-L1: injected reader must reject corrupt-SHA shared GLB');
    assert.equal(badGlbWalk.cachedModels.has(badOnlyGlbSha), false, 'R15-L1: injected reader must reject corrupt-SHA model-only GLB');
    assert.match(badGlbWalk.fallbackNotice ?? '', /2 custom 3D models were not in local cache/i, 'R15-L1: both corrupt GLBs reported as placeholders');
    badGlbWalk.spectacleAssets?.release();

    // R15-M5: Five shared-digest 16 MiB trajectory/model entries never pre-buffer 80 MiB before the 64 MiB trajectory loop:
    // the 5th digest is checked against the 64 MiB cap before reading its trajectory bytes (and resolved only for model GLB check).
    const fifth16 = new Uint8Array(baseValid16);
    fifth16[lightOff0 + 4] = 5;
    const fifthSha = await bundleAssetsMod.sha256(fifth16);
    const fiveDigests = [...realDigests, fifthSha];
    const fiveMap = new Map(realDigests.map((d) => [d, stores.assets.get(d)]));
    fiveMap.set(fifthSha, { sha256: fifthSha, bytes: fifth16, mime: 'application/octet-stream', name: 't4.sf-trajectory', storedAt: Date.now() });
    const fiveReadOrder = [];
    const fiveShow = {
      ...baseShow,
      stage: {
        format: 'stageforge-native-stage', version: 1, walls: [{ id: 'main-led' }], screenEvents: [],
        layout: {
          models: fiveDigests.map((d, i) => stageModelsMod.createStageModel({
            name: `SharedCapModel-${i}`, assetSha256: d, bounds: { min: [-1, 0, -1], max: [1, 2, 1] },
          })),
        },
      },
      spectacle: {
        ...baseShow.spectacle,
        assets: fiveDigests.map((d, i) => ({
          id: `shared-t-${i}`, role: 'drone-trajectory', sha256: d, bytes: full16, format: 'sf-trajectory', version: 1, droneCount: 16, durationMs: 3_000_000,
        })),
      },
    };
    const fiveJson = JSON.stringify(fiveShow);
    const fiveShowSha = createHash('sha256').update(Buffer.from(fiveJson, 'utf8')).digest('hex');
    const fiveWalk = await xrHandoffVerify.resolveVerifiedCustomWalk(
      'r15m5-cap',
      { id: 'r15m5-cap', showJson: fiveJson, showSha256: fiveShowSha, assetDigests: fiveDigests, createdAt: Date.now() },
      fiveDigests,
      [],
      undefined,
      async (d) => { fiveReadOrder.push(d); return fiveMap.get(d) ?? null; },
    );
    assert.equal(fiveReadOrder.length, 5, 'R15-M5: each shared digest is read at most once');
    assert.equal(fiveWalk.spectacleAssets?.read('drone-trajectory', 'shared-t-0') !== undefined, true);
    assert.equal(fiveWalk.spectacleAssets?.read('drone-trajectory', 'shared-t-3') !== undefined, true);
    assert.equal(fiveWalk.spectacleAssets?.read('drone-trajectory', 'shared-t-4'), undefined, 'R15-M5: 5th 16 MiB trajectory stays out of 64 MiB store');
    assert.equal(fiveWalk.cachedModels.size, 0, 'R15-M5: none of the SFTJ binaries admitted as GLB models');
    fiveWalk.spectacleAssets?.release();
  } finally {
    globalThis.crypto.subtle.digest = origDigest;
    globalThis.indexedDB = origIdb;
  }
});

test('R6-M10 & R6-M11: inline drone importer enforces hard timeout & Lagoon without farClipM uses >= 690 m bounds fallback', async () => {
  // R6-M10 / R7-M8 / R8-M9 / R8-L2 / R8-L3: Single shared timeout across worker + inline fallback, cooperative
  // yields across Skybrush CSV ZIP + single-drone conversion + normalization, and worker `yieldTurn` hygiene!
  const runnerMod = await compiler.ssrLoadModule('/src/importers/droneImportRunner.ts');
  const origWorker = globalThis.Worker;
  globalThis.Worker = undefined;
  try {
    const rows = ['time_ms,id,x,y,z,r,g,b'];
    for (let i = 0; i < 60_000; i++) rows.push(`${i * 20},${i % 8},${(i % 10)},5,0,255,128,0`);
    const csvBytes = new TextEncoder().encode(rows.join('\n'));
    await assert.rejects(
      () => runnerMod.runDroneImportAsync([{ name: 'big.csv', bytes: csvBytes }], { timeoutMs: 1 }),
      (err) => err?.name === 'DroneImportError' && err?.code === 'limit' && /timed out/i.test(err.message),
      'R6-M10: inline fallback must enforce FL9 timeout and throw DroneImportError(limit)',
    );
    // R8-M9 / R9-M6 / R9-L1: Phase-proven cooperative abort INSIDE every heavy importer phase using deterministic
    // stack-verified yield hooks (never passing early during tokenization or ZIP inflation!):
    const csvMod = await compiler.ssrLoadModule('/src/importers/droneCsv/droneCsvImport.ts');
    const skySpecMod = await compiler.ssrLoadModule('/src/importers/skybrush/skybrushSpec.ts');
    const skyImpMod = await compiler.ssrLoadModule('/src/importers/skybrush/skybrushImport.ts');
    const zipMod = await compiler.ssrLoadModule('/src/importers/skybrush/boundedZip.ts');
    const commonMod = await compiler.ssrLoadModule('/src/importers/droneImportCommon.ts');

    const abortInPhase = (phaseName, excludePhaseName) => {
      const ac = new AbortController();
      let phaseHits = 0;
      const yieldTurn = async () => {
        const stack = new Error().stack ?? '';
        if (stack.includes(phaseName) && (!excludePhaseName || !stack.includes(excludePhaseName))) {
          phaseHits++;
          ac.abort(new commonMod.DroneImportError(`aborted inside ${phaseName}`, 'aborted'));
        }
      };
      return { signal: ac.signal, yieldTurn, get hits() { return phaseHits; } };
    };

    // (a) CSV `mergeSortSamplesAsync` (single drone, >4096 unsorted rows) & `samplesToSegmentsAsync` (zigzag after sort):
    const unsortedCsvRows = ['time_ms,id,x,y,z,r,g,b'];
    for (let i = 0; i < 6_000; i++) {
      const tMs = (5_999 - i) * 20;
      unsortedCsvRows.push(`${tMs},1,${(i & 1) * 5},${Math.sin(i * 0.2) * 4},0,255,128,0`);
    }
    const unsortedCsvBytes = new TextEncoder().encode(unsortedCsvRows.join('\n'));
    for (const phase of ['mergeSortSamplesAsync', 'samplesToSegmentsAsync']) {
      const h = abortInPhase(phase);
      await assert.rejects(
        () => csvMod.importDroneCsv(unsortedCsvBytes, { signal: h.signal, yieldTurn: h.yieldTurn }),
        (err) => err?.name === 'DroneImportError' && err?.code === 'aborted',
        `R9-M6/R9-L1: must yield and abort INSIDE ${phase}`,
      );
      assert.equal(h.hits, 1, `R9-L1: proven abort inside ${phase} (hits=${h.hits})`);
    }

    // (b) Skybrush CSV ZIP `skybrushCsvSamplesAsync` conversion loop strictly AFTER `parseCsvRowsAsync` completes (`R10-L2`)!
    const sbRows = ['Time [msec],x [m],y [m],z [m],Red,Green,Blue'];
    for (let i = 0; i < 6_000; i++) sbRows.push(`${i * 20},${(i & 1) * 3},${i * 0.01},5,255,0,128`);
    const sbZipBytes = zipSync({ 'drone_1.csv': strToU8(sbRows.join('\n')) });
    const preOpenedSbZip = await zipMod.openBoundedZipAsync(sbZipBytes);
    const hSbCsv = abortInPhase('skybrushCsvSamplesAsync', 'parseCsvRowsAsync');
    await assert.rejects(
      () => csvMod.importSkybrushCsvZip(sbZipBytes, { signal: hSbCsv.signal, yieldTurn: hSbCsv.yieldTurn }, preOpenedSbZip),
      (err) => err?.name === 'DroneImportError' && err?.code === 'aborted',
      'R9-M6/R10-L2: Skybrush CSV ZIP must yield and abort directly INSIDE skybrushCsvSamplesAsync (post-tokenize)',
    );
    assert.equal(hSbCsv.hits, 1, `R10-L2: proven abort inside skybrushCsvSamplesAsync conversion loop (hits=${hSbCsv.hits})`);

    // (c) `.skyb` `parseTrajectoryBlockAsync` AND `compileLedctrlAsync` (both standalone `.skyb` and `.skyc` binary lights!):
    const buildLargeSkyb = (segCount, lightProgBytes) => {
      // Valid Skybrush .skyb v2 binary: magic(4) + ver(1) + flags(1) + crc32(4) = 10-byte header + blocks
      const exactTrajBodyLen = 1 + 6 + segCount * 9;
      const lightBodyLen = lightProgBytes.length;
      const totalLen = 10 + 3 + exactTrajBodyLen + (lightBodyLen > 0 ? 3 + lightBodyLen : 0);
      const out = new Uint8Array(totalLen);
      const dv = new DataView(out.buffer);
      out.set([0x73, 0x6b, 0x79, 0x62, 2, 0], 0); // "skyb", v2, flags=0
      let q = 10;
      out[q++] = 1; // block type 1 = trajectory
      dv.setUint16(q, exactTrajBodyLen, true); q += 2;
      out[q++] = 1; // scale = 1 mm
      dv.setInt16(q, 0, true); dv.setInt16(q + 2, 0, true); dv.setInt16(q + 4, 5000, true); q += 6;
      for (let i = 0; i < segCount; i++) {
        out[q++] = 0x15; // linear x,y,z (1 point = 6 bytes)
        dv.setUint16(q, 100, true); q += 2;
        dv.setInt16(q, (i & 1) * 1000, true); dv.setInt16(q + 2, 0, true); dv.setInt16(q + 4, 5000, true); q += 6;
      }
      if (lightBodyLen > 0) {
        out[q++] = 2; // block type 2 = light program
        dv.setUint16(q, lightBodyLen, true); q += 2;
        out.set(lightProgBytes, q);
      }
      dv.setUint32(6, skySpecMod.crc32(out, 10, out.length), true);
      return out;
    };
    // Loop program: nested 200 x 100 SET_BLACK(0) -> 20,000+ executed ledctrl instructions (t stays <= showEnd)!
    const heavyLedctrl = new Uint8Array([0x0c, 200, 0x0c, 100, 0x06, 0, 0x0d, 0x0d, 0x00]);
    const bigSkybTraj = buildLargeSkyb(5_000, new Uint8Array(0));
    const hSkybTraj = abortInPhase('parseTrajectoryBlockAsync');
    await assert.rejects(
      () => skyImpMod.importSkyb([{ name: 'drone1.skyb', bytes: bigSkybTraj }], { signal: hSkybTraj.signal, yieldTurn: hSkybTraj.yieldTurn }),
      (err) => err?.name === 'DroneImportError' && err?.code === 'aborted',
      'R9-M6: .skyb must yield and abort INSIDE parseTrajectoryBlockAsync',
    );
    assert.equal(hSkybTraj.hits, 1, `R9-M6: proven abort inside .skyb parseTrajectoryBlockAsync (hits=${hSkybTraj.hits})`);

    const bigSkybLight = buildLargeSkyb(10, heavyLedctrl);
    const hSkybLed = abortInPhase('compileLedctrlAsync');
    await assert.rejects(
      () => skyImpMod.importSkyb([{ name: 'drone1.skyb', bytes: bigSkybLight }], { signal: hSkybLed.signal, yieldTurn: hSkybLed.yieldTurn }),
      (err) => err?.name === 'DroneImportError' && err?.code === 'aborted',
      'R9-M6: .skyb must yield and abort INSIDE compileLedctrlAsync',
    );
    assert.equal(hSkybLed.hits, 1, `R9-M6: proven abort inside .skyb compileLedctrlAsync (hits=${hSkybLed.hits})`);

    // Also prove .skyc binary light program yields & aborts inside compileLedctrlAsync!
    const heavyLedctrlB64 = Buffer.from(heavyLedctrl).toString('base64');
    const skycShowJson = JSON.stringify({
      version: 1,
      swarm: {
        drones: [{
          type: 'generic',
          settings: {
            trajectory: { version: 1, points: [[0, [0, 0, 5], []], [600, [1, 0, 5], []]] },
            lights: { version: 1, data: heavyLedctrlB64 },
          },
        }],
      },
    });
    const skycZipBytes = zipSync({ 'show.json': strToU8(skycShowJson) });
    const preOpenedSkyc = await zipMod.openBoundedZipAsync(skycZipBytes);
    const hSkycLed = abortInPhase('compileLedctrlAsync');
    await assert.rejects(
      () => skyImpMod.importSkyc(skycZipBytes, { signal: hSkycLed.signal, yieldTurn: hSkycLed.yieldTurn }, preOpenedSkyc),
      (err) => err?.name === 'DroneImportError' && err?.code === 'aborted',
      'R9-M6: .skyc binary light program must yield and abort INSIDE compileLedctrlAsync',
    );
    assert.equal(hSkycLed.hits, 1, `R9-M6: proven abort inside .skyc compileLedctrlAsync (hits=${hSkycLed.hits})`);

    // (c2) R10-M8: Multi-block .skyb with 48 trajectory blocks x 3,500 segments (< 4096 each!) MUST share a monotonic
    //      yield counter across blocks and yield/abort cleanly inside parseTrajectoryBlockAsync (never 168,000 segs with 0 yields!).
    const buildMultiBlockSkyb = (blockCount, segsPerBlock) => {
      const blockBodyLen = 1 + 6 + segsPerBlock * 9;
      const totalLen = 10 + blockCount * (3 + blockBodyLen);
      const out = new Uint8Array(totalLen);
      const dv = new DataView(out.buffer);
      out.set([0x73, 0x6b, 0x79, 0x62, 2, 0], 0);
      let q = 10;
      for (let b = 0; b < blockCount; b++) {
        out[q++] = 1;
        dv.setUint16(q, blockBodyLen, true); q += 2;
        out[q++] = 1;
        dv.setInt16(q, 0, true); dv.setInt16(q + 2, 0, true); dv.setInt16(q + 4, 5000, true); q += 6;
        for (let i = 0; i < segsPerBlock; i++) {
          out[q++] = 0x15;
          dv.setUint16(q, 100, true); q += 2;
          dv.setInt16(q, (i & 1) * 1000, true); dv.setInt16(q + 2, 0, true); dv.setInt16(q + 4, 5000, true); q += 6;
        }
      }
      dv.setUint32(6, skySpecMod.crc32(out, 10, out.length), true);
      return out;
    };
    const multiBlockSkyb = buildMultiBlockSkyb(10, 3_500); // 10 blocks x 3,500 = 35,000 segs (each < 4096!)
    const hMultiSkyb = abortInPhase('parseTrajectoryBlockAsync');
    await assert.rejects(
      () => skyImpMod.importSkyb([{ name: 'multi.skyb', bytes: multiBlockSkyb }], { signal: hMultiSkyb.signal, yieldTurn: hMultiSkyb.yieldTurn }),
      (err) => err?.name === 'DroneImportError' && err?.code === 'aborted',
      'R10-M8: multi-block .skyb with <4096 segs/block must still yield and abort via shared monotonic op counter',
    );
    assert.equal(hMultiSkyb.hits, 1, `R10-M8: proven multi-block abort inside parseTrajectoryBlockAsync (hits=${hMultiSkyb.hits})`);

    // (d) `finishDroneImport` inner segment normalization loop (single drone with 5,000 pre-built segments, no di===0 pre-yield):
    const rawNormSegs = Array.from({ length: 5_000 }, (_, i) => ({
      t0Ms: i * 100, t1Ms: (i + 1) * 100, degree: 1, points: [0, 5, 0, 1, 5, 0],
    }));
    const hFinish = abortInPhase('finishDroneImport');
    await assert.rejects(
      () => commonMod.finishDroneImport(
        [{ id: 1, name: 'd1', startM: [0, 5, 0], segments: rawNormSegs, lights: [] }],
        { dialect: 'csv', droneCount: 0, durationMs: 0, approximations: [], discarded: [], warnings: [] },
        { signal: hFinish.signal, yieldTurn: hFinish.yieldTurn },
      ),
      (err) => err?.name === 'DroneImportError' && err?.code === 'aborted',
      'R9-L1: finishDroneImport normalization must yield and abort INSIDE finishDroneImport',
    );
    assert.equal(hFinish.hits, 1, `R9-L1: proven abort inside finishDroneImport (hits=${hFinish.hits})`);
    // R7-M8 / R8-L3: Worker that stalls 35 ms then fails pre-ready shares ONE single 50 ms budget with inline fallback
    // (must abort around ~50 ms, strictly < 75 ms, proving the 50 ms timer was NEVER restarted to 35+50=85 ms!).
    let activePosts = 0;
    globalThis.Worker = class SlowFailWorker {
      constructor() { this.onmessage = null; this.onerror = null; }
      postMessage() {
        activePosts++;
        setTimeout(() => { this.onerror?.({ preventDefault() {} }); }, 35);
      }
      terminate() {}
    };
    const t0 = performance.now();
    await assert.rejects(
      () => runnerMod.runDroneImportAsync([{ name: 'big.csv', bytes: csvBytes }], { timeoutMs: 50 }),
      (err) => err?.name === 'DroneImportError' && err?.code === 'limit' && /timed out/i.test(err.message),
      'R7-M8: worker pre-ready failure + inline fallback must share one single deadline',
    );
    const elapsedMs = performance.now() - t0;
    assert.ok(activePosts === 1 && elapsedMs < 75,
      `R7-M8/R8-L3: shared 50 ms timeout must abort before a restarted 85 ms budget (posts=${activePosts}, elapsed=${elapsedMs.toFixed(1)} ms)`);

    // R8-L2: Passing `yieldTurn` on worker path strips functions before `postMessage`, AND synchronous postMessage error terminates worker!
    let postedPayload = null;
    let terminatedCount = 0;
    globalThis.Worker = class StructuredCloneWorker {
      constructor() { this.onmessage = null; this.onerror = null; }
      postMessage(msg) {
        // Real structuredClone throws DataCloneError if any function (like yieldTurn) leaked into msg!
        postedPayload = structuredClone(msg);
        this.onmessage?.({ data: { type: 'ready' } });
        this.onmessage?.({ data: { ok: true, result: { okMock: true } } });
      }
      terminate() { terminatedCount++; }
    };
    const resWorker = await runnerMod.runDroneImportAsync(
      [{ name: 'tiny.csv', bytes: new Uint8Array([1, 2, 3]) }],
      { yieldTurn: async () => {} },
    );
    assert.equal(resWorker.okMock, true, 'R8-L2: worker path must strip yieldTurn so structuredClone succeeds');
    assert.equal('yieldTurn' in postedPayload.options, false);
    assert.equal(terminatedCount, 1);

    let syncThrowTerminated = 0;
    globalThis.Worker = class ThrowingPostWorker {
      constructor() { this.onmessage = null; this.onerror = null; }
      postMessage() { throw new Error('synthetic DataCloneError'); }
      terminate() { syncThrowTerminated++; }
    };
    await assert.rejects(
      () => runnerMod.runDroneImportAsync([{ name: 'tiny.csv', bytes: new Uint8Array([1]) }]),
      /synthetic DataCloneError/,
    );
    assert.equal(syncThrowTerminated, 1, 'R8-L2: synchronous postMessage throw must terminate worker via finish()');
  } finally {
    globalThis.Worker = origWorker;
  }

  // R6-M11: Valid Lagoon document omitting optional `farClipM` still raises camera far clip to >= 690 m (covering 520 m sky dome)!
  const docShow = lagoonShow.buildLagoonNocturneShow();
  const { farClipM: _omitted, ...envWithoutFar } = docShow.spectacle.environment;
  const docNoFar = { ...docShow.spectacle, environment: envWithoutFar };
  const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 220);
  const rt = runtimeMod.createSpectacleRuntime({
    scene: new THREE.Scene(),
    camera: cam,
    previewFlashState: previewFlashMod.createPreviewFlashState(),
    renderTier: 'high',
  });
  await rt.prepare(docNoFar);
  assert.ok(cam.far >= 690, `R6-M11: Lagoon omitting optional farClipM must derive >= 690 m far clip (got ${cam.far})`);
  await rt.prepare(null);
  assert.equal(cam.far, 220, 'R6-M11: disabling Lagoon restores prior 220 m far clip');
  rt.dispose();

  // R15-L3: Engine-owned far clip ALREADY at 690 m before Lagoon must stay 690 m after clearing Lagoon (NEVER overwritten to 220 m!)
  const cam690 = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 690);
  const rt690 = runtimeMod.createSpectacleRuntime({
    scene: new THREE.Scene(),
    camera: cam690,
    previewFlashState: previewFlashMod.createPreviewFlashState(),
    renderTier: 'high',
  });
  await rt690.prepare(docNoFar);
  assert.equal(cam690.far, 690, 'R15-L3: camera already at 690 m stays 690 m during Lagoon');
  await rt690.prepare(null);
  assert.equal(cam690.far, 690, 'R15-L3: clearing Lagoon must NOT overwrite untouched engine-owned 690 m far clip with 220 m');
  rt690.dispose();
});
