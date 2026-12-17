import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const THREE = await compiler.ssrLoadModule('three');
const { detroitActCamera, signalTowerCamera } = await compiler.ssrLoadModule('/src/data/demoLighting.ts');
const { DETROIT_CONCERT_ACTS, buildConcertActTrackMap, resolveConcertActStage } = await compiler.ssrLoadModule('/src/data/concertSetlist.ts');
const { demoTrackMsForStep, getDemoTrackPosition } = await compiler.ssrLoadModule('/src/data/demoTrack.ts');
const { computeVenueBounds } = await compiler.ssrLoadModule('/src/data/venueBounds.ts');
const { StageEngine } = await compiler.ssrLoadModule('/src/engine/StageEngine.ts');

// The table from the Sprint 98 card: act -> view -> section labels. Every other section is 'foh'.
const TABLE = {
  'detroit-act-1': { wide_arena: ['Mirror Ball', 'Phone Stars', 'Second Wave'] },
  'detroit-act-2': {
    wide_arena: ['Laser Tunnel', 'Detroit Peak'],
    stage_side: ['Warehouse Drop', 'Concrete Drive'],
    front_row: ['Pressure Rise', 'Reset Pull', 'Final Climb'],
  },
  'detroit-act-3': {
    wide_arena: ['Neon Chorus', 'Crowd Climb', 'Last Call'],
    stage_side: ['Mall Floor', 'Guitar Break'],
    front_row: ['Bridge Lift'],
  },
  'detroit-act-5': {
    wide_arena: ['Mainstage Drive', 'Laser Sweep', 'Movement Peak', 'Overdrive', 'Mega Climax'],
    front_row: ['Skyline Breath', 'Dark Horizon', 'Final Lift'],
  },
  'detroit-act-6': {
    wide_arena: ['Hits the Floor', 'Midnight Blues', 'Deep Ride', 'Arena Finale'],
    front_row: ['Solo Beam'],
  },
};

const expectedView = (actId, label) => {
  for (const [view, labels] of Object.entries(TABLE[actId] ?? {})) if (labels.includes(label)) return view;
  return 'foh';
};

test('every label in the camera table exists in that act, and one second into each section gives the table view', () => {
  for (const [actId, views] of Object.entries(TABLE)) {
    const act = DETROIT_CONCERT_ACTS.find((a) => a.id === actId);
    assert.ok(act, actId);
    const labels = act.sections.map((s) => s.label);
    for (const list of Object.values(views)) {
      for (const label of list) assert.ok(labels.includes(label), `${actId} has no section "${label}"`);
    }
  }
  for (const act of DETROIT_CONCERT_ACTS) {
    const map = buildConcertActTrackMap(act);
    for (const section of map.timeline.sections) {
      // One second into the section is half a bar at these tempos; use a step well inside it.
      const position = getDemoTrackPosition(map, demoTrackMsForStep(map, section.startStep + 8), false);
      assert.equal(position.label, section.label);
      assert.equal(position.lightingProfileId, act.id);
      assert.equal(detroitActCamera(position), expectedView(act.id, section.label), `${act.id} / ${section.label}`);
    }
  }
});

test('every act opens on foh, and unknown labels, acts or missing profile ids give foh', () => {
  for (const act of DETROIT_CONCERT_ACTS) {
    const map = buildConcertActTrackMap(act);
    const first = getDemoTrackPosition(map, demoTrackMsForStep(map, 8), false);
    assert.equal(first.sectionIndex, 0);
    assert.equal(detroitActCamera(first), 'foh', `${act.id} opening`);
  }
  assert.equal(detroitActCamera({ lightingProfileId: 'detroit-act-2', label: 'No Such Section' }), 'foh');
  assert.equal(detroitActCamera({ lightingProfileId: 'detroit-act-9', label: 'Laser Tunnel' }), 'foh');
  assert.equal(detroitActCamera({ lightingProfileId: undefined, label: 'Laser Tunnel' }), 'foh');
  // Acts 4 and 7 keep their own camera path (Signal Tower) and are not in the Detroit table.
  assert.equal(detroitActCamera({ lightingProfileId: 'detroit-act-4', label: 'Laser Tunnel' }), 'foh');
  assert.equal(typeof signalTowerCamera, 'function');
  // Table entries are stable: the same section gives the same answer twice.
  assert.equal(detroitActCamera({ lightingProfileId: 'detroit-act-2', label: 'Laser Tunnel' }), 'wide_arena');
  assert.equal(detroitActCamera({ lightingProfileId: 'detroit-act-2', label: 'Laser Tunnel' }), 'wide_arena');
});

test('in the warehouse, wide_arena and stage_side put the camera inside the walls and facing the stage', () => {
  const act2 = DETROIT_CONCERT_ACTS.find((a) => a.id === 'detroit-act-2');
  const { rig } = resolveConcertActStage(act2);
  assert.equal(rig.venue, 'warehouse');
  const bounds = computeVenueBounds(rig);
  for (const preset of ['wide_arena', 'stage_side']) {
    const host = {
      room: undefined,
      signalTower: undefined,
      currentRig: rig,
      camera: new THREE.PerspectiveCamera(42, 16 / 9, 0.18, 220),
      cameraTargetPos: new THREE.Vector3(),
      cameraTargetLook: new THREE.Vector3(),
    };
    StageEngine.prototype.setCameraPreset.call(host, preset);
    const { x, y, z } = host.cameraTargetPos;
    assert.ok(Math.abs(x) <= bounds.halfWidth - 0.5, `${preset}: x ${x} inside the walls (half width ${bounds.halfWidth})`);
    assert.ok(Math.abs(x) <= 13.5, `${preset}: x ${x}`);
    assert.ok(z < 34 && z < bounds.rearZ, `${preset}: z ${z} in front of the back wall at ${bounds.rearZ}`);
    assert.ok(y > 0 && y < bounds.ceilingY, `${preset}: y ${y} under the roof`);
    // The look-at point is the stage: the camera is far enough from it to see the deck.
    assert.ok(host.cameraTargetPos.distanceTo(host.cameraTargetLook) > 8);
  }
  // Exact spots from the card.
  const wide = { camera: new THREE.PerspectiveCamera(42, 16 / 9, 0.18, 220), cameraTargetPos: new THREE.Vector3(), cameraTargetLook: new THREE.Vector3(), currentRig: rig };
  StageEngine.prototype.setCameraPreset.call(wide, 'wide_arena');
  assert.deepEqual(wide.cameraTargetPos.toArray(), [13, 7.5, 26]);
  assert.deepEqual(wide.cameraTargetLook.toArray(), [0, 4.5, 0]);
  const side = { camera: new THREE.PerspectiveCamera(42, 16 / 9, 0.18, 220), cameraTargetPos: new THREE.Vector3(), cameraTargetLook: new THREE.Vector3(), currentRig: rig };
  StageEngine.prototype.setCameraPreset.call(side, 'stage_side');
  assert.deepEqual(side.cameraTargetPos.toArray(), [-10, 4.6, 11]);
  assert.deepEqual(side.cameraTargetLook.toArray(), [2, 4, 0]);
});

test('non-warehouse venues keep their old wide_arena and stage_side spots', () => {
  const act1 = DETROIT_CONCERT_ACTS[0];
  const { rig } = resolveConcertActStage(act1);
  const mk = () => ({ camera: new THREE.PerspectiveCamera(42, 16 / 9, 0.18, 220), cameraTargetPos: new THREE.Vector3(), cameraTargetLook: new THREE.Vector3(), currentRig: { ...rig, venue: 'festival' } });
  const wide = mk();
  StageEngine.prototype.setCameraPreset.call(wide, 'wide_arena');
  assert.deepEqual(wide.cameraTargetPos.toArray(), [22, 12.8, 30.5]);
  const side = mk();
  StageEngine.prototype.setCameraPreset.call(side, 'stage_side');
  assert.deepEqual(side.cameraTargetPos.toArray(), [-14.5, 4.6, 5.5]);
});
