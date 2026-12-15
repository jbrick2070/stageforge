import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const REPO_ROOT = resolve('.');

let server;
let showFile;
let showSeed;
let presets;
let cameraShotTypes;
let cameraTrack;
let cameraDirector;
let savedShots;
let takeEdit;
let xrHandoffVerify;
let bundleAssets;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  showFile = await server.ssrLoadModule('/src/data/showFile.ts');
  showSeed = await server.ssrLoadModule('/src/data/showSeed.ts');
  presets = await server.ssrLoadModule('/src/data/presets.ts');
  cameraShotTypes = await server.ssrLoadModule('/src/data/cameraShotTypes.ts');
  cameraTrack = await server.ssrLoadModule('/src/data/cameraTrack.ts');
  cameraDirector = await server.ssrLoadModule('/src/engine/cameraDirector.ts');
  savedShots = await server.ssrLoadModule('/src/data/savedShots.ts');
  takeEdit = await server.ssrLoadModule('/src/data/takeEdit.ts');
  xrHandoffVerify = await server.ssrLoadModule('/src/xr/xrHandoffVerify.ts');
  bundleAssets = await server.ssrLoadModule('/src/data/bundleAssets.ts');
});

after(async () => {
  if (server) await server.close();
});

function makeBaseRigAndCues() {
  const rig = structuredClone(presets.RIG_TEMPLATES.signal_tower);
  const cues = structuredClone(showSeed.SHOW_CUES);
  const look = structuredClone(showSeed.INITIAL_SHOW_STATE);
  return { rig, cues, look };
}

function makeSampleShot(id, name, pos, target, fov = 52) {
  return { id, name, position: pos, target, fov };
}

function makeSampleTimeline(look, events = [], durationMs = 6000) {
  return {
    durationMs,
    events: [
      {
        atMs: 0,
        look,
        cueId: null,
        camera: 'foh',
        volume: 0.72,
        bump: { blinder: false, strobe: false, co2: false, smoke: false, laser: false, motorDrop: false },
        music: { kind: 'none', name: '', playing: false, offsetSeconds: 0 },
        screen: { target: 'main-led', kind: 'none', name: '', playing: false, offsetSeconds: 0 },
      },
      ...events,
    ],
  };
}

function createMockDirectorBindings() {
  let viewMode = 'perspective';
  let locked = false;
  let projUpdates = 0;
  let setPoseCalls = 0;
  let onSetPoseHook = null;
  const bindings = {
    perspectiveCamera: {
      position: { x: 0, y: 4, z: 24 },
      fov: 52,
      zoom: 1,
      updateProjectionMatrix() { projUpdates++; },
    },
    perspectiveControls: {
      target: { x: 0, y: 2, z: 0 },
      enableDamping: true,
    },
    getViewMode: () => viewMode,
    setViewMode: (m) => { viewMode = m; },
    setPose: (pos, target) => {
      setPoseCalls++;
      // Damping MUST be disabled during setPose to avoid trailing orbit lag.
      assert.equal(bindings.perspectiveControls.enableDamping, false);
      bindings.perspectiveCamera.position.x = pos[0];
      bindings.perspectiveCamera.position.y = pos[1];
      bindings.perspectiveCamera.position.z = pos[2];
      bindings.perspectiveControls.target.x = target[0];
      bindings.perspectiveControls.target.y = target[1];
      bindings.perspectiveControls.target.z = target[2];
      onSetPoseHook?.();
    },
    isLocked: () => locked,
    setLocked(next) { locked = next; },
    setOnSetPoseHook(fn) { onSetPoseHook = fn; },
    getStats: () => ({ viewMode, projUpdates, setPoseCalls }),
  };
  return bindings;
}

describe('Sprint E3: Show v23 schema & strict write-lowest', () => {
  it('writes byte-identical v1..v22 when cameraShots and shot bindings are absent', () => {
    const { rig, cues, look } = makeBaseRigAndCues();
    const withoutShots = showFile.makeShowFile(rig, cues, look, null, { camera: 'foh', volume: 0.72 });
    const withEmptyShots = showFile.makeShowFile(
      rig, cues, look, null, { camera: 'foh', volume: 0.72 },
      undefined, undefined, undefined, undefined, undefined, [],
    );
    assert.ok(withoutShots.version <= 22, `expected <= 22, got ${withoutShots.version}`);
    assert.equal(withoutShots.cameraShots, undefined);
    assert.equal(JSON.stringify(withEmptyShots), JSON.stringify(withoutShots));

    // v22 show with concertOptics stays v22 when no cameraShots exist.
    const v22Look = structuredClone(look);
    v22Look.concertOptics = { gobo: { enabled: true, slot: 2 } };
    const v22Show = showFile.makeShowFile(rig, cues, v22Look, null);
    assert.equal(v22Show.version, 22);
    assert.equal(v22Show.cameraShots, undefined);
  });

  it('upgrades to v23 when cameraShots exist, round-trips shots/cue.shot/event.shot, and drops back when removed', () => {
    const { rig, cues, look } = makeBaseRigAndCues();
    const shotA = makeSampleShot('shot-foh', 'FOH Wide', [0, 5, 24], [0, 2, 0], 54);
    const shotB = makeSampleShot('shot-hero', 'Hero Close', [2, 3.5, 9], [0, 2.5, -3], 38);
    const boundCues = cameraTrack.bindCueCameraShot(cues, cues[0].id, { id: shotA.id, moveMs: 0, ease: 'cut' });
    const tl = makeSampleTimeline(look, [
      { atMs: 1500, shot: { id: shotB.id, moveMs: 1200, ease: 'smooth' } },
    ], 5000);
    tl.events[0].shot = { id: shotA.id, moveMs: 0, ease: 'cut' };

    const show = showFile.makeShowFile(
      rig, boundCues, look, boundCues[0].id, { camera: 'foh', volume: 0.72 },
      tl, undefined, undefined, undefined, undefined, [shotA, shotB],
    );
    assert.equal(show.version, 23);
    assert.equal(show.cameraShots?.length, 2);

    const parsed = showFile.parseShowFile(JSON.stringify(show));
    assert.equal(parsed.version, 23);
    assert.deepEqual(parsed.cameraShots, [shotA, shotB]);
    assert.deepEqual(parsed.cues[0].shot, { id: shotA.id, moveMs: 0, ease: 'cut' });
    assert.deepEqual(parsed.timeline?.events[0].shot, { id: shotA.id, moveMs: 0, ease: 'cut' });
    assert.deepEqual(parsed.timeline?.events[1].shot, { id: shotB.id, moveMs: 1200, ease: 'smooth' });

    // Remove both shots via removeShowCameraShot -> prunes cue & timeline refs and drops version back <= 22.
    const step1 = cameraTrack.removeShowCameraShot(parsed.cameraShots, parsed.cues, parsed.timeline, shotA.id);
    const step2 = cameraTrack.removeShowCameraShot(step1.shots, step1.cues, step1.timeline, shotB.id);
    assert.equal(step2.shots.length, 0);
    assert.equal(step2.cues[0].shot, undefined);
    // Shot-only delta event at 1500ms must be removed so minProperties >= 2 holds!
    assert.equal(step2.timeline.events.length, 1);
    assert.equal(step2.timeline.events[0].shot, undefined);

    const downgraded = showFile.makeShowFile(
      rig, step2.cues, look, step2.cues[0].id, { camera: 'foh', volume: 0.72 },
      step2.timeline, undefined, undefined, undefined, undefined, step2.shots,
    );
    assert.ok(downgraded.version <= 22, `expected <= 22 after removing shots, got ${downgraded.version}`);
    assert.equal(downgraded.cameraShots, undefined);
    showFile.parseShowFile(JSON.stringify(downgraded));
  });

  it('rejects >32 shots, duplicate IDs, zero look vectors, dangling shot refs, and invalid bounds', () => {
    const { rig, cues, look } = makeBaseRigAndCues();
    const shotA = makeSampleShot('shot-1', 'One', [0, 4, 20], [0, 2, 0], 50);

    // > 32 shots
    const thirtyThree = Array.from({ length: 33 }, (_, i) =>
      makeSampleShot(`shot-${i}`, `Shot ${i}`, [i, 4, 20], [0, 2, 0], 50),
    );
    const baseV23 = showFile.makeShowFile(rig, cues, look, null, undefined, undefined, undefined, undefined, undefined, undefined, [shotA]);
    assert.throws(() => showFile.parseShowFile(JSON.stringify({ ...baseV23, cameraShots: thirtyThree })), /number of entries|32/i);

    // Duplicate IDs
    assert.throws(
      () => showFile.parseShowFile(JSON.stringify({ ...baseV23, cameraShots: [shotA, { ...shotA, name: 'Dup' }] })),
      /duplicate/i,
    );

    // Zero look vector (position === target)
    assert.throws(
      () => showFile.parseShowFile(JSON.stringify({ ...baseV23, cameraShots: [makeSampleShot('bad', 'Zero', [1, 2, 3], [1, 2, 3], 50)] })),
      /distinct position and target/i,
    );

    // Dangling cue.shot.id
    const danglingCues = structuredClone(cues);
    danglingCues[0].shot = { id: 'does-not-exist', moveMs: 500, ease: 'smooth' };
    assert.throws(
      () => showFile.parseShowFile(JSON.stringify({ ...baseV23, cues: danglingCues })),
      /camera shot/i,
    );

    // Dangling timeline event.shot.id
    const danglingTl = makeSampleTimeline(baseV23.look, [{ atMs: 1000, shot: { id: 'missing-shot', moveMs: 400, ease: 'linear' } }]);
    assert.throws(
      () => showFile.parseShowFile(JSON.stringify({ ...baseV23, timeline: danglingTl })),
      /camera shot/i,
    );

    // Invalid ease, moveMs > 20000, fov < 15 / > 110, extra unknown property
    const badEaseCues = structuredClone(cues);
    badEaseCues[0].shot = { id: shotA.id, moveMs: 500, ease: 'bounce' };
    assert.throws(() => showFile.parseShowFile(JSON.stringify({ ...baseV23, cues: badEaseCues })));

    const badMoveCues = structuredClone(cues);
    badMoveCues[0].shot = { id: shotA.id, moveMs: 25000, ease: 'linear' };
    assert.throws(() => showFile.parseShowFile(JSON.stringify({ ...baseV23, cues: badMoveCues })));

    assert.throws(() => showFile.parseShowFile(JSON.stringify({
      ...baseV23,
      cameraShots: [{ ...shotA, fov: 12 }],
    })));
    assert.throws(() => showFile.parseShowFile(JSON.stringify({
      ...baseV23,
      cameraShots: [{ ...shotA, fov: 120 }],
    })));
    assert.throws(() => showFile.parseShowFile(JSON.stringify({
      ...baseV23,
      cameraShots: [{ ...shotA, extraKey: true }],
    })));

    // AI bridge validators also reject dangling shot refs unless cameraShots contains the ID.
    assert.throws(() => showFile.validateCueListForRig(danglingCues, rig, 'cues', [shotA]), /unknown camera shot/i);
    assert.throws(() => showFile.validateTimelineForRig(danglingTl, rig, undefined, 'timeline', [shotA]), /unknown camera shot/i);

    const validCues = cameraTrack.bindCueCameraShot(cues, cues[0].id, { id: shotA.id, moveMs: 300, ease: 'smooth' });
    assert.equal(showFile.validateCueListForRig(validCues, rig, 'cues', [shotA])[0].shot.id, shotA.id);
  });

  it('parseDesignContent accepts schemaVersion 23', () => {
    const { rig } = makeBaseRigAndCues();
    const parsed = showFile.parseDesignContent({ rig }, { schemaVersion: 23, path: 'savedDesign' });
    assert.equal(parsed.rig.name, rig.name);
  });
});

describe('Sprint E3: Pure resolveCameraPose solver, trimTake & marker helpers', () => {
  it('solves cut, linear, smooth easing, overlapping moves, cue bindings, and scrubbing with reusable output', () => {
    const { cues, look } = makeBaseRigAndCues();
    const shotA = makeSampleShot('sA', 'A', [0, 4, 20], [0, 2, 0], 50);
    const shotB = makeSampleShot('sB', 'B', [10, 6, 10], [0, 3, -2], 40);
    const shotC = makeSampleShot('sC', 'C', [-10, 8, 12], [2, 1, -4], 60);

    const boundCues = cameraTrack.bindCueCameraShot(cues, cues[0].id, { id: shotB.id, moveMs: 1000, ease: 'linear' });
    const timeline = makeSampleTimeline(look, [
      // At 1000ms: cue 0 triggers linear 1000ms move A -> B (completes at 2000ms).
      { atMs: 1000, cueId: boundCues[0].id },
      // At 1500ms (halfway through A->B, at [5, 5, 15]): direct event.shot interrupts with smooth 1000ms move to C.
      { atMs: 1500, shot: { id: shotC.id, moveMs: 1000, ease: 'smooth' } },
      // At 3000ms: cut directly back to A (direct event.shot overrides cue.shot on same event).
      { atMs: 3000, cueId: boundCues[0].id, shot: { id: shotA.id, moveMs: 0, ease: 'cut' } },
    ], 5000);
    timeline.events[0].shot = { id: shotA.id, moveMs: 0, ease: 'cut' };

    const show = { cameraShots: [shotA, shotB, shotC], timeline, cues: boundCues };
    const out = cameraShotTypes.createCameraPoseScratch();
    const posRef = out.position;
    const tgtRef = out.target;

    // t = 500ms -> settled at A
    let res = cameraTrack.resolveCameraPose(500, show, out);
    assert.strictEqual(res, out);
    assert.strictEqual(res.position, posRef);
    assert.strictEqual(res.target, tgtRef);
    assert.equal(res.hasPose, true);
    assert.equal(res.activeShotId, 'sA');
    assert.deepEqual(res.position, [0, 4, 20]);
    assert.equal(res.fov, 50);

    // t = 1250ms -> linear 25% of A -> B
    res = cameraTrack.resolveCameraPose(1250, show, out);
    assert.equal(res.activeShotId, 'sB');
    assert.ok(Math.abs(res.position[0] - 2.5) < 1e-6);
    assert.ok(Math.abs(res.position[1] - 4.5) < 1e-6);
    assert.ok(Math.abs(res.position[2] - 17.5) < 1e-6);
    assert.ok(Math.abs(res.fov - 47.5) < 1e-6);

    // t = 2000ms -> smooth 50% (Hermite(0.5) === 0.5) from mid-pose [5, 5, 15] fov 45 to C [-10, 8, 12] fov 60
    res = cameraTrack.resolveCameraPose(2000, show, out);
    assert.equal(res.activeShotId, 'sC');
    assert.ok(Math.abs(res.position[0] - (-2.5)) < 1e-6);
    assert.ok(Math.abs(res.position[1] - 6.5) < 1e-6);
    assert.ok(Math.abs(res.position[2] - 13.5) < 1e-6);
    assert.ok(Math.abs(res.fov - 52.5) < 1e-6);

    // t = 1750ms -> smooth 25% (Hermite(0.25) = 3*0.0625 - 2*0.015625 = 0.15625)
    const k25 = 0.15625;
    res = cameraTrack.resolveCameraPose(1750, show, out);
    const snapForward = [...res.position, ...res.target, res.fov];
    assert.ok(Math.abs(res.position[0] - (5 + (-10 - 5) * k25)) < 1e-6);

    // t = 3000ms -> direct event.shot overrides cue.shot and cuts to A
    res = cameraTrack.resolveCameraPose(3000, show, out);
    assert.equal(res.activeShotId, 'sA');
    assert.deepEqual(res.position, [0, 4, 20]);

    // Scrub backward to 1750ms -> bit-identical to forward pass, using the same output.
    res = cameraTrack.resolveCameraPose(1750, show, out);
    assert.strictEqual(res, out);
    assert.strictEqual(res.position, posRef);
    assert.strictEqual(res.target, tgtRef);
    assert.deepEqual([...res.position, ...res.target, res.fov], snapForward);

    // Offline frames can start mid-move and revisit timestamps after a backward clock jump.
    const fallback = { position: [1, 2, 3], target: [0, 1, 0], fov: 45 };
    const simultaneous = { ...show, timeline: { ...timeline, events: [
      ...timeline.events.slice(1, 3),
      { atMs: 1500, shot: { id: shotA.id, moveMs: 500, ease: 'linear' } },
      timeline.events[3],
    ] } };
    const readPose = cameraTrack.createCameraPoseCursor(simultaneous, fallback);
    const scratch = readPose(1250);
    for (const ms of [1250, 1500, 1750, 2000, 3000, 1750, 500, 999, 1000, NaN, 3000]) {
      const actual = readPose(ms);
      const expected = cameraTrack.resolveCameraPose(ms, simultaneous, out, fallback);
      assert.strictEqual(actual, scratch);
      assert.deepEqual({ hasPose: actual.hasPose, activeShotId: actual.activeShotId, fromShotId: actual.fromShotId, transitionT: actual.transitionT },
        { hasPose: expected.hasPose, activeShotId: expected.activeShotId, fromShotId: expected.fromShotId, transitionT: expected.transitionT });
      if (expected.hasPose) assert.deepEqual(actual, expected);
    }
    const movedFallback = { ...fallback, position: [9, 4, 3] };
    assert.deepEqual(cameraTrack.resolveCameraPose(1000, simultaneous, out, movedFallback).position, movedFallback.position);
    assert.equal(cameraTrack.resolveCameraPose(3000, { ...show, timeline: undefined }, out).hasPose, false);
    assert.deepEqual(cameraTrack.resolveCameraPose(1000, simultaneous, out, fallback).position, fallback.position);
  });

  it('trimTake resolves cue-bound shots with resolveCameraPose precedence (M1/L3) and shifts subsequent markers', () => {
    const { rig, cues, look } = makeBaseRigAndCues();
    const shotA = makeSampleShot('sA', 'A', [0, 4, 20], [0, 2, 0], 50);
    const shotB = makeSampleShot('sB', 'B', [8, 5, 14], [0, 2, 0], 44);
    const shotC = makeSampleShot('sC', 'C', [-6, 6, 16], [0, 2, 0], 48);
    const boundCues = cameraTrack.bindCueCameraShot(cues, cues[1].id, { id: shotB.id, moveMs: 800, ease: 'smooth' });
    const tl = makeSampleTimeline(look, [
      { atMs: 1000, shot: { id: shotA.id, moveMs: 400, ease: 'smooth' } },
      { atMs: 2000, cueId: boundCues[1].id },
      { atMs: 4000, shot: { id: shotC.id, moveMs: 600, ease: 'linear' } },
    ], 6000);
    const base = {
      look, cueId: null, camera: 'foh', volume: 0.72,
      bump: { blinder: false, strobe: false, co2: false, smoke: false, laser: false, motorDrop: false },
      music: { kind: 'none', name: '', playing: false, offsetSeconds: 0 },
      screen: { target: 'main-led', kind: 'none', name: '', playing: false, offsetSeconds: 0 },
    };

    // Trim at 3000ms (after direct shot A at 1s and cue-bound shot B at 2s) -> opens on B as cut!
    const trimmedAfter = takeEdit.trimTake(tl, 3000, 5500, base, boundCues);
    assert.equal(trimmedAfter.timeline.durationMs, 2500);
    assert.deepEqual(trimmedAfter.timeline.events[0].shot, { id: shotB.id, moveMs: 0, ease: 'cut' });
    assert.equal(trimmedAfter.timeline.events[1].atMs, 1000);
    assert.deepEqual(trimmedAfter.timeline.events[1].shot, { id: shotC.id, moveMs: 600, ease: 'linear' });

    // Trim at exact cue start 2000ms -> preserves cue B's authored moveMs & ease (L3)!
    const trimmedExact = takeEdit.trimTake(tl, 2000, 5500, base, boundCues);
    assert.deepEqual(trimmedExact.timeline.events[0].shot, { id: shotB.id, moveMs: 800, ease: 'smooth' });

    const candidate = showFile.makeShowFile(
      rig, boundCues, look, null, undefined, trimmedAfter.timeline,
      undefined, undefined, undefined, undefined, [shotA, shotB, shotC],
    );
    assert.equal(candidate.version, 23);
    showFile.parseShowFile(JSON.stringify(candidate));
  });

  it('setTimelineCameraShotAt handles simultaneous events at the same timestamp (M4), ordering, and empty timelines', () => {
    const { look } = makeBaseRigAndCues();
    const emptyTl = { durationMs: 4000, events: [] };
    assert.strictEqual(
      cameraTrack.setTimelineCameraShotAt(emptyTl, 1000, { id: 'sA', moveMs: 400, ease: 'smooth' }),
      emptyTl,
    );

    const tl = makeSampleTimeline(look, [
      { atMs: 1500, volume: 0.6 },
      { atMs: 1500, camera: 'stage', shot: { id: 'sB', moveMs: 500, ease: 'linear' } },
      { atMs: 3000, volume: 0.5 },
    ], 5000);

    // Replacing at 1500ms must clear sB on the later simultaneous event and attach sA cleanly without shadowing!
    const replaced = cameraTrack.setTimelineCameraShotAt(tl, 1500, { id: 'sA', moveMs: 300, ease: 'smooth' });
    const markersAt1500 = cameraTrack.listTimelineCameraShots(replaced).filter((m) => m.atMs === 1500);
    assert.equal(markersAt1500.length, 1);
    assert.equal(markersAt1500[0].shot.id, 'sA');

    // Removing at 1500ms must clear EVERY shot marker at 1500ms even if it lived on a later simultaneous event.
    const cleared = cameraTrack.setTimelineCameraShotAt(tl, 1500, null);
    assert.equal(cameraTrack.listTimelineCameraShots(cleared).length, 0);
    assert.equal(cleared.events.length, 4); // camera:'stage' kept because it still has 2 keys

    // Attaching at t = 0 merges onto initialEvent; inserting mid-gap keeps chronological order.
    const baseTl = makeSampleTimeline(look, [{ atMs: 3000, volume: 0.5 }], 5000);
    const with0 = cameraTrack.setTimelineCameraShotAt(baseTl, 0, { id: 'sA', moveMs: 0, ease: 'cut' });
    assert.equal(with0.events.length, 2);
    assert.equal(with0.events[0].shot.id, 'sA');

    const withMid = cameraTrack.setTimelineCameraShotAt(with0, 1500, { id: 'sB', moveMs: 600, ease: 'linear' });
    assert.deepEqual(withMid.events.map((e) => e.atMs), [0, 1500, 3000]);
    assert.equal(withMid.events[1].shot.id, 'sB');

    const removed = cameraTrack.setTimelineCameraShotAt(withMid, 1500, null);
    assert.deepEqual(removed.events.map((e) => e.atMs), [0, 3000]);
  });
});

describe('Sprint E3: D4 shot promote, marker hygiene, CameraDirector & XR v23 handoff', () => {
  it('promotes perspective D4 shots, rejects ortho shots, enforces 32-shot cap, and never leaks savedShots marker', () => {
    const localPersp = {
      id: 'local-1',
      name: 'FOH Angle',
      position: [1, 4, 22],
      target: [0, 2, 0],
      fov: 50,
      projection: 'perspective',
      viewMode: 'perspective',
      zoom: 1,
    };
    const localOrtho = {
      ...localPersp,
      id: 'local-2',
      name: 'Top Plan',
      projection: 'orthographic',
      viewMode: 'ortho-top',
      zoom: 1.5,
    };

    const ok = savedShots.promoteSavedShotToShow([], localPersp);
    assert.equal(ok.ok, true);
    assert.equal(ok.shots.length, 1);
    assert.equal(ok.added.name, 'FOH Angle');

    // L6 & L7: zoom folds into effective FOV and coordinates clamp to schema ±10000 bounds.
    const zoomedAndFar = savedShots.promoteSavedShotToShow([], {
      ...localPersp,
      position: [25000, 4, 22],
      fov: 60,
      zoom: 2,
    });
    assert.equal(zoomedAndFar.ok, true);
    assert.equal(zoomedAndFar.added.position[0], 10_000);
    assert.ok(zoomedAndFar.added.fov < 35 && zoomedAndFar.added.fov > 28, `expected zoomed FOV ~32°, got ${zoomedAndFar.added.fov}`);

    // L2: hasAuthoredCameraTrack distinguishes unbound cameraShots from active tracks.
    const { look, cues } = makeBaseRigAndCues();
    const unboundTl = makeSampleTimeline(look, [], 3000);
    assert.equal(cameraTrack.hasAuthoredCameraTrack({ cameraShots: [ok.added], timeline: unboundTl, cues }), false);
    const boundTl = cameraTrack.setTimelineCameraShotAt(unboundTl, 0, { id: ok.added.id, moveMs: 0, ease: 'cut' });
    assert.equal(cameraTrack.hasAuthoredCameraTrack({ cameraShots: [ok.added], timeline: boundTl, cues }), true);

    const orthoRes = savedShots.promoteSavedShotToShow(ok.shots, localOrtho);
    assert.equal(orthoRes.ok, false);
    assert.match(orthoRes.error, /perspective/i);

    let full = [];
    for (let i = 0; i < 32; i++) {
      const r = cameraTrack.addShowCameraShot(full, {
        name: `Shot ${i + 1}`,
        position: [i, 4, 20],
        target: [0, 2, 0],
        fov: 50,
      });
      assert.equal(r.ok, true);
      full = r.shots;
    }
    const overCap = savedShots.promoteSavedShotToShow(full, localPersp);
    assert.equal(overCap.ok, false);
    assert.match(overCap.error, /32/);

    // Marker isolation: none of the v23 / Director modules may reference 'stageforge.shots.v1'.
    for (const rel of [
      'src/data/cameraShotTypes.ts',
      'src/data/cameraTrack.ts',
      'src/data/showFile.ts',
      'src/engine/cameraDirector.ts',
      'src/components/CameraTrackPanel.tsx',
    ]) {
      const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
      assert.equal(src.includes('stageforge.shots.v1'), false, `${rel} must not reference stageforge.shots.v1`);
    }
  });

  it('CameraDirector handles live cue moves, re-entrant orbit guard, manual orbit exit, resume, and XR lock', () => {
    const statuses = [];
    const director = new cameraDirector.CameraDirector((s) => statuses.push(s));
    const bindings = createMockDirectorBindings();
    const shotA = makeSampleShot('sA', 'A', [0, 5, 22], [0, 2, 0], 54);
    const shotB = makeSampleShot('sB', 'B', [8, 6, 12], [0, 3, -2], 36);

    // Simulate OrbitControls emitting an orbit callback synchronously inside setPose!
    bindings.setOnSetPoseHook(() => director.onManualOrbit());

    bindings.setViewMode('ortho-top');
    director.setEnabled(true, bindings);
    assert.equal(director.getStatus().enabled, true);
    assert.equal(director.getStatus().pausedByOrbit, false);

    // Trigger smooth 1000ms cue move to shotB; re-entrant onManualOrbit MUST be ignored!
    assert.equal(
      director.triggerCueShot(bindings, { id: shotB.id, moveMs: 1000, ease: 'linear' }, [shotA, shotB], 100),
      true,
    );
    assert.equal(director.getStatus().enabled, true);
    assert.equal(director.isAnimating(), true);
    assert.equal(bindings.getViewMode(), 'perspective');
    assert.equal(bindings.perspectiveControls.enableDamping, true);

    // Advance halfway (t = 600ms => 50% from [0,4,24] to [8,6,12]).
    director.tick(bindings, { cameraShots: [shotA, shotB] }, { useTimeline: false, timelineMs: 0, nowMs: 600 });
    assert.ok(Math.abs(bindings.perspectiveCamera.position.x - 4) < 1e-6);
    assert.ok(Math.abs(bindings.perspectiveCamera.fov - 44) < 1e-6);

    // Real manual user orbit exits Director View immediately with pausedByOrbit = true.
    director.onManualOrbit();
    assert.deepEqual(director.getStatus(), { enabled: false, pausedByOrbit: true, activeShotId: 'sB' });
    assert.equal(director.isAnimating(), false);

    // setEnabled(false) while pausedByOrbit must clear pausedByOrbit and emit status!
    const countBefore = statuses.length;
    director.setEnabled(false, bindings);
    assert.equal(director.getStatus().pausedByOrbit, false);
    assert.equal(statuses.length, countBefore + 1);

    // Re-enable, orbit again, then one-click resume().
    director.setEnabled(true, bindings);
    assert.equal(director.isEnabled(), true);
    director.onManualOrbit();
    assert.equal(director.getStatus().pausedByOrbit, true);
    director.resume(bindings);
    assert.equal(director.isEnabled(), true);
    assert.equal(director.getStatus().pausedByOrbit, false);

    // M2: Dirty-tracking skips redundant setPose calls on settled timeline frames.
    const { look } = makeBaseRigAndCues();
    const settledTl = makeSampleTimeline(look, [], 4000);
    settledTl.events[0].shot = { id: shotA.id, moveMs: 0, ease: 'cut' };
    const settledShow = { cameraShots: [shotA, shotB], timeline: settledTl, cues: [] };
    director.tick(bindings, settledShow, { useTimeline: true, timelineMs: 500, nowMs: 500 });
    const afterFirstSettled = bindings.getStats().setPoseCalls;
    director.tick(bindings, settledShow, { useTimeline: true, timelineMs: 750, nowMs: 750 });
    director.tick(bindings, settledShow, { useTimeline: true, timelineMs: 1000, nowMs: 1000 });
    assert.equal(bindings.getStats().setPoseCalls, afterFirstSettled, 'settled frames must not re-invoke setPose');

    // Locked (WebXR active) must strictly no-op.
    bindings.setLocked(true);
    const beforeCalls = bindings.getStats().setPoseCalls;
    assert.equal(
      director.triggerCueShot(bindings, { id: shotA.id, moveMs: 0, ease: 'cut' }, [shotA, shotB], 1000),
      false,
    );
    assert.equal(bindings.getStats().setPoseCalls, beforeCalls);
  });

  it('xrHandoffVerify parses a valid v23 show with cameraShots cleanly (XR ignores camera shots)', async () => {
    const { rig, cues, look } = makeBaseRigAndCues();
    const shotA = makeSampleShot('sA', 'FOH', [0, 5, 22], [0, 2, 0], 52);
    const boundCues = cameraTrack.bindCueCameraShot(cues, cues[0].id, { id: shotA.id, moveMs: 0, ease: 'cut' });
    const tl = makeSampleTimeline(look, [{ atMs: 1200, shot: { id: shotA.id, moveMs: 600, ease: 'smooth' } }], 3000);
    const show = showFile.makeShowFile(
      rig, boundCues, look, boundCues[0].id, { camera: 'foh', volume: 0.72 },
      tl, undefined, undefined, undefined, undefined, [shotA],
    );
    assert.equal(show.version, 23);

    const showJson = JSON.stringify(show);
    const digest = await bundleAssets.sha256(new TextEncoder().encode(showJson));
    const now = Date.now();
    const res = await xrHandoffVerify.verifyXrHandoffRecord({
      id: 'walk-v23-test',
      createdAt: now,
      expiresAt: now + 60_000,
      showJson,
      showSha256: digest,
      assetDigests: [],
      audioAssets: [],
    }, now);
    assert.equal(res.ok, true);
    assert.equal(res.parsed.version, 23);
    assert.equal(res.parsed.cameraShots?.length, 1);
  });
});
