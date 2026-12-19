import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
test.after(() => vite.close());

const {
  computeSessionContentHash,
  createMemorySessionBackend,
  createSessionRecoveryStore,
  MAX_SESSION_SNAPSHOT_BYTES,
  parseSessionRecoveryEnvelope,
  SESSION_RECOVERY_FORMAT,
} = await vite.ssrLoadModule('/src/data/sessionRecovery.ts');
const {
  createPhysicalBumpTracker,
  isInteractiveControlTarget,
  resolveStageForgeHotkey,
  resolveSpaceAction,
  SHORTCUT_SECTIONS,
} = await vite.ssrLoadModule('/src/input/hotkeyPolicy.ts');
const { EDITOR_CAPABILITIES, VIEWER_CAPABILITIES } = await vite.ssrLoadModule('/src/viewer/capabilities.ts');
const {
  CinemaLookInput,
  cinemaLocalToWorldDelta,
  CINEMA_WALK_SPRINT_MULTIPLIER,
} = await vite.ssrLoadModule('/src/xr/cinemaLookInput.ts');
const {
  CONCERT_MIXED_AUDIENCE_WEIGHTS,
  defaultAudienceCrowd,
  resolveCrowdLayout,
} = await vite.ssrLoadModule('/src/data/crowdPlacement.ts');
const { crowdResourceAdmission } = await vite.ssrLoadModule('/src/data/crowdModels.ts');
const { STEAMBOAT_MODEL_IDS } = await vite.ssrLoadModule('/src/data/crowdFilmCast.ts');
const { RIG_TEMPLATES } = await vite.ssrLoadModule('/src/data/presets.ts');

const require = createRequire(import.meta.url);
const { createQuitDrain } = require('../desktop/quit-drain.cjs');

// =========================================================================
// DL7–DL8: Transactional session recovery store
// =========================================================================

test('sessionRecovery saves current+previous atomically and falls back to previous if current is corrupt', async () => {
  const backend = createMemorySessionBackend();
  const store = createSessionRecoveryStore(backend);

  const s1 = await store.save({
    documentId: 'doc-1',
    expectedRevision: 0,
    nextRevision: 1,
    rigName: 'Signal Tower',
    cueCount: 6,
    showJson: '{"format":"stageforge-show","version":1,"cues":1}',
    savedAt: 1000,
  });
  assert.equal(s1.ok, true);

  const s2 = await store.save({
    documentId: 'doc-1',
    expectedRevision: 1,
    nextRevision: 2,
    rigName: 'Signal Tower',
    cueCount: 7,
    showJson: '{"format":"stageforge-show","version":1,"cues":2}',
    savedAt: 2000,
  });
  assert.equal(s2.ok, true);

  const loaded = await store.load();
  assert.equal(loaded.current?.revision, 2);
  assert.equal(loaded.previous?.revision, 1);

  // Tamper with current digest — store must reject corrupt current and fall back to valid previous
  const raw = backend.snapshot();
  const tampered = { ...raw.current, contentHash: '0000000000000000' };
  backend.injectRaw(tampered, raw.previous);

  const recovered = await store.load();
  assert.equal(recovered.current?.revision, 1);
  assert.equal(recovered.previous, null);
  assert.match(recovered.warning ?? '', /mismatched digest/i);
});

test('sessionRecovery enforces 4 MiB cap and write failures without clobbering prior checkpoint', async () => {
  const backend = createMemorySessionBackend();
  const store = createSessionRecoveryStore(backend);

  const good = await store.save({
    documentId: 'doc-cap',
    expectedRevision: 0,
    nextRevision: 1,
    rigName: 'Fox Theatre',
    cueCount: 5,
    showJson: '{"ok":true}',
  });
  assert.equal(good.ok, true);

  // Oversized payload (> 4 MiB) must be rejected and preserve revision 1
  const huge = 'x'.repeat(MAX_SESSION_SNAPSHOT_BYTES + 128);
  const oversized = await store.save({
    documentId: 'doc-cap',
    expectedRevision: 1,
    nextRevision: 2,
    rigName: 'Fox Theatre',
    cueCount: 6,
    showJson: huge,
  });
  assert.equal(oversized.ok, false);
  if (!oversized.ok) assert.equal(oversized.reason, 'too-large');

  // Simulated write failure preserves revision 1 intact
  backend.setFailWrites(true);
  const failed = await store.save({
    documentId: 'doc-cap',
    expectedRevision: 1,
    nextRevision: 2,
    rigName: 'Fox Theatre',
    cueCount: 6,
    showJson: '{"ok":2}',
  });
  assert.equal(failed.ok, false);
  if (!failed.ok) assert.equal(failed.reason, 'write-failed');

  backend.setFailWrites(false);
  const after = await store.load();
  assert.equal(after.current?.revision, 1);
  assert.equal(after.current?.showJson, '{"ok":true}');
});

test('sessionRecovery detects cross-tab conflict and allows explicit forceOverwrite', async () => {
  const backend = createMemorySessionBackend();
  const tabA = createSessionRecoveryStore(backend);
  const tabB = createSessionRecoveryStore(backend);

  const rA = await tabA.save({
    documentId: 'doc-A',
    expectedRevision: 0,
    nextRevision: 1,
    rigName: 'Show A',
    cueCount: 4,
    showJson: '{"tab":"A"}',
  });
  assert.equal(rA.ok, true);

  // Tab B has a different documentId -> must detect conflict instead of silently overwriting
  const conflict = await tabB.save({
    documentId: 'doc-B',
    expectedRevision: 0,
    nextRevision: 1,
    rigName: 'Show B',
    cueCount: 8,
    showJson: '{"tab":"B"}',
  });
  assert.equal(conflict.ok, false);
  if (!conflict.ok) {
    assert.equal(conflict.reason, 'conflict');
    if (conflict.reason === 'conflict') {
      assert.equal(conflict.remote.documentId, 'doc-A');
    }
  }

  // Same document with stale revision also conflicts
  const stale = await tabA.save({
    documentId: 'doc-A',
    expectedRevision: 0,
    nextRevision: 2,
    rigName: 'Show A',
    cueCount: 5,
    showJson: '{"tab":"A2"}',
  });
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.reason, 'conflict');

  // Explicit forceOverwrite commits and rotates previous
  const forced = await tabB.save({
    documentId: 'doc-B',
    expectedRevision: 0,
    nextRevision: 1,
    rigName: 'Show B',
    cueCount: 8,
    showJson: '{"tab":"B"}',
    forceOverwrite: true,
  });
  assert.equal(forced.ok, true);
  const finalPair = await tabB.load();
  assert.equal(finalPair.current?.documentId, 'doc-B');
  assert.equal(finalPair.previous?.documentId, 'doc-A');
});

test('parseSessionRecoveryEnvelope rejects unknown future format versions cleanly and save() refuses to silently overwrite them', async () => {
  const future = {
    format: 'stageforge.session.v99',
    documentId: 'doc-future',
    revision: 1,
    savedAt: Date.now(),
    contentHash: computeSessionContentHash('{}'),
    rigName: 'Future',
    cueCount: 1,
    showJson: '{}',
    mediaMeta: [],
  };
  const parsed = parseSessionRecoveryEnvelope(future);
  assert.equal(parsed.envelope, null);
  assert.match(parsed.warning ?? '', /incompatible session format/i);

  const valid = parseSessionRecoveryEnvelope({ ...future, format: SESSION_RECOVERY_FORMAT });
  assert.equal(valid.envelope?.documentId, 'doc-future');

  // QA L1: saving over a newer/incompatible format must abort with 'incompatible' unless forceOverwrite is set
  const backend = createMemorySessionBackend();
  backend.injectRaw(future, null);
  const store = createSessionRecoveryStore(backend);
  const blocked = await store.save({
    documentId: 'doc-local',
    ownerTabId: 'tab-1',
    expectedRevision: 0,
    nextRevision: 1,
    rigName: 'Local',
    cueCount: 2,
    showJson: '{"local":1}',
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.reason, 'incompatible');
  assert.equal(backend.snapshot().current.format, 'stageforge.session.v99');

  // QA H1: same-tab document switch (same ownerTabId / ownedDocumentIds) must NOT report false conflict!
  await store.clear();
  const owned = new Set(['doc-1']);
  const first = await store.save({
    documentId: 'doc-1',
    ownerTabId: 'tab-1',
    ownedDocumentIds: owned,
    expectedRevision: 0,
    nextRevision: 1,
    rigName: 'Show 1',
    cueCount: 3,
    showJson: '{"show":1}',
  });
  assert.equal(first.ok, true);
  owned.add('doc-2');
  const switched = await store.save({
    documentId: 'doc-2',
    ownerTabId: 'tab-1',
    ownedDocumentIds: owned,
    expectedRevision: 0,
    nextRevision: 1,
    rigName: 'Show 2',
    cueCount: 4,
    showJson: '{"show":2}',
  });
  assert.equal(switched.ok, true, 'Same-tab document switch must succeed without false cross-tab conflict');
  const pair = await store.load();
  assert.equal(pair.current?.documentId, 'doc-2');
  assert.equal(pair.previous?.documentId, 'doc-1');

  // Different tab (different ownerTabId & unowned doc) STILL triggers cross-tab conflict
  const foreignTab = await store.save({
    documentId: 'doc-other',
    ownerTabId: 'tab-2',
    ownedDocumentIds: new Set(['doc-other']),
    expectedRevision: 0,
    nextRevision: 1,
    rigName: 'Other Tab',
    cueCount: 1,
    showJson: '{"show":"other"}',
  });
  assert.equal(foreignTab.ok, false);
  if (!foreignTab.ok) assert.equal(foreignTab.reason, 'conflict');
});

// =========================================================================
// DL18: Hotkey safety policy + physical-code bump tracker
// =========================================================================

test('hotkeyPolicy enforces Shift+S / Shift+D, Editor GO/Back, ? overlay, Shift+F fitStage, and viewer safety', () => {
  // Bare S and D do NOT trigger bumps in Editor mode
  assert.equal(resolveStageForgeHotkey({ code: 'KeyS', key: 's', shiftKey: false }, EDITOR_CAPABILITIES), null);
  assert.equal(resolveStageForgeHotkey({ code: 'KeyD', key: 'd', shiftKey: false }, EDITOR_CAPABILITIES), null);

  // Shift+S and Shift+D trigger strobe and drop in Editor mode (blocked in Viewer)
  assert.deepEqual(
    resolveStageForgeHotkey({ code: 'KeyS', key: 'S', shiftKey: true }, EDITOR_CAPABILITIES),
    { type: 'bump', key: 'strobe' },
  );
  assert.deepEqual(
    resolveStageForgeHotkey({ code: 'KeyD', key: 'D', shiftKey: true }, EDITOR_CAPABILITIES),
    { type: 'bump', key: 'motorDrop' },
  );
  assert.equal(resolveStageForgeHotkey({ code: 'KeyS', key: 'S', shiftKey: true }, VIEWER_CAPABILITIES), null);
  assert.equal(resolveStageForgeHotkey({ code: 'KeyD', key: 'D', shiftKey: true }, VIEWER_CAPABILITIES), null);

  // B/C/F/L stay single-key bumps in Editor; Shift+F maps to fitStage
  assert.deepEqual(
    resolveStageForgeHotkey({ code: 'KeyB', key: 'b', shiftKey: false }, EDITOR_CAPABILITIES),
    { type: 'bump', key: 'blinder' },
  );
  assert.deepEqual(
    resolveStageForgeHotkey({ code: 'KeyF', key: 'f', shiftKey: false }, EDITOR_CAPABILITIES),
    { type: 'bump', key: 'smoke' },
  );
  assert.deepEqual(
    resolveStageForgeHotkey({ code: 'KeyF', key: 'F', shiftKey: true }, EDITOR_CAPABILITIES),
    { type: 'fitStage' },
  );
  assert.deepEqual(
    resolveStageForgeHotkey({ code: 'Slash', key: '?', shiftKey: true }, EDITOR_CAPABILITIES),
    { type: 'toggleShortcuts' },
  );
  assert.deepEqual(
    resolveStageForgeHotkey({ code: 'Slash', key: '?', shiftKey: true }, VIEWER_CAPABILITIES),
    { type: 'toggleShortcuts' },
  );

  // Editor & Viewer GO / Back
  for (const caps of [EDITOR_CAPABILITIES, VIEWER_CAPABILITIES]) {
    assert.deepEqual(resolveStageForgeHotkey({ code: 'Enter', key: 'Enter', shiftKey: false }, caps), { type: 'go' });
    assert.deepEqual(resolveStageForgeHotkey({ code: 'ArrowRight', key: 'ArrowRight', shiftKey: false }, caps), { type: 'go' });
    assert.deepEqual(resolveStageForgeHotkey({ code: 'PageDown', key: 'PageDown', shiftKey: false }, caps), { type: 'go' });
    assert.deepEqual(resolveStageForgeHotkey({ code: 'ArrowLeft', key: 'ArrowLeft', shiftKey: false }, caps), { type: 'back' });
    assert.deepEqual(resolveStageForgeHotkey({ code: 'PageUp', key: 'PageUp', shiftKey: false }, caps), { type: 'back' });
  }

  // Space stays Blackout in Editor (blocked with Shift) and Play/Pause in Viewer
  assert.deepEqual(resolveStageForgeHotkey({ code: 'Space', key: ' ', shiftKey: false }, EDITOR_CAPABILITIES), { type: 'blackout' });
  assert.equal(resolveStageForgeHotkey({ code: 'Space', key: ' ', shiftKey: true }, EDITOR_CAPABILITIES), null);
  assert.deepEqual(resolveStageForgeHotkey({ code: 'Space', key: ' ', shiftKey: false }, VIEWER_CAPABILITIES), { type: 'playPause' });

  // Shortcut catalog covers all 4 sections
  assert.deepEqual(SHORTCUT_SECTIONS.map((s) => s.id), ['nav3d', 'cinema3d', 'cues', 'fx']);
});

test('PhysicalBumpTracker releases Shift-gated bumps cleanly regardless of Shift release order', () => {
  const tracker = createPhysicalBumpTracker();
  tracker.press('KeyS', 'strobe');
  assert.equal(tracker.hasActive(), true);
  // Releasing Shift first does not release KeyS yet
  assert.equal(tracker.releaseCode('ShiftLeft'), null);
  assert.equal(tracker.hasActive(), true);
  // Releasing physical KeyS (even with shiftKey now false) releases strobe cleanly
  assert.equal(tracker.releaseCode('KeyS'), 'strobe');
  assert.equal(tracker.hasActive(), false);

  // releaseAll drains multiple active bumps for blur / visibilitychange / mode switch
  tracker.press('KeyB', 'blinder');
  tracker.press('KeyD', 'drop');
  assert.deepEqual(tracker.releaseAll().sort(), ['blinder', 'drop']);
  assert.equal(tracker.hasActive(), false);
});

test('isInteractiveControlTarget protects focused buttons/sliders/selects while letting buttons allow arrow cues', () => {
  const makeTarget = (matchesMap) => ({
    closest(selector) {
      for (const [k, v] of Object.entries(matchesMap)) {
        if (v && selector.includes(k)) {
          return {
            matches: (s) => Boolean(matchesMap[s]),
          };
        }
      }
      return null;
    },
  });

  const btn = makeTarget({ button: true });
  assert.equal(isInteractiveControlTarget(btn, 'Enter', 'go'), true);
  assert.equal(isInteractiveControlTarget(btn, 'Space', 'blackout'), true);
  assert.equal(isInteractiveControlTarget(btn, 'ArrowRight', 'go'), false);

  const slider = makeTarget({ 'input[type=range]': true });
  assert.equal(isInteractiveControlTarget(slider, 'ArrowRight', 'go'), true);

  const select = makeTarget({ select: true });
  assert.equal(isInteractiveControlTarget(select, 'KeyB', 'bump'), true);
});

test('Easy levels: Space plays, K blacks out, Pro unchanged', () => {
  assert.deepEqual(
    resolveStageForgeHotkey({ code: 'Space', key: ' ', shiftKey: false, spaceAction: 'playPause' }, EDITOR_CAPABILITIES),
    { type: 'playPause' },
  );
  assert.deepEqual(
    resolveStageForgeHotkey({ code: 'Space', key: ' ', shiftKey: false, spaceAction: 'blackout' }, EDITOR_CAPABILITIES),
    { type: 'blackout' },
  );
  assert.deepEqual(
    resolveStageForgeHotkey({ code: 'Space', key: ' ', shiftKey: false }, EDITOR_CAPABILITIES),
    { type: 'blackout' },
  );
  assert.deepEqual(
    resolveStageForgeHotkey({ code: 'KeyK', key: 'k', shiftKey: false }, EDITOR_CAPABILITIES),
    { type: 'blackout' },
  );
  assert.equal(
    resolveStageForgeHotkey({ code: 'KeyK', key: 'k', shiftKey: false }, VIEWER_CAPABILITIES),
    null,
  );
  assert.equal(
    resolveStageForgeHotkey({ code: 'KeyK', key: 'K', shiftKey: true }, EDITOR_CAPABILITIES),
    null,
  );
  // Safety: live output keeps Space as blackout even in Easy levels
  assert.equal(resolveSpaceAction('focused', false), 'playPause');
  assert.equal(resolveSpaceAction('focused', true), 'blackout');
  assert.equal(resolveSpaceAction('full', false), 'blackout');
  assert.equal(resolveSpaceAction('full', true), 'blackout');
  assert.deepEqual(
    resolveStageForgeHotkey({ code: 'Space', key: ' ', shiftKey: false, spaceAction: resolveSpaceAction('focused', true) }, EDITOR_CAPABILITIES),
    { type: 'blackout' },
  );
  // Shortcut catalog includes K blackout entry
  const cuesSection = SHORTCUT_SECTIONS.find((s) => s.id === 'cues');
  assert.ok(cuesSection?.entries.some((e) => e.keys === 'K' && /blackout/i.test(e.label)));
});

// =========================================================================
// DL0: Non-VR Cinema Planet Zoo 3D Movement
// =========================================================================

test('cinemaLocalToWorldDelta maps forward/right/up cleanly at any yaw angle', () => {
  // Yaw = 0 faces -Z, right is +X
  const d0 = cinemaLocalToWorldDelta(0, 1, 0, 0);
  assert.ok(Math.abs(d0.x) < 1e-6 && Math.abs(d0.z - (-1)) < 1e-6);
  const r0 = cinemaLocalToWorldDelta(0, 0, 1, 0);
  assert.ok(Math.abs(r0.x - 1) < 1e-6 && Math.abs(r0.z) < 1e-6);

  // Yaw = +PI/2 turns clockwise toward +X (forward -> +X, right -> +Z)
  const dRightTurn = cinemaLocalToWorldDelta(Math.PI / 2, 1, 0, 0.5);
  assert.ok(Math.abs(dRightTurn.x - 1) < 1e-6);
  assert.ok(Math.abs(dRightTurn.y - 0.5) < 1e-6);
  assert.ok(Math.abs(dRightTurn.z) < 1e-6);
});

test('CinemaLookInput supports WASD walk, Shift sprint, wheel dolly, right-drag floor pan, R reset, and XR disable', () => {
  const listeners = new Map();
  const winListeners = new Map();

  const makeTarget = (map) => ({
    addEventListener(type, fn) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      map.get(type)?.delete(fn);
    },
    dispatch(type, event) {
      for (const fn of map.get(type) ?? []) fn(event);
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    closest: () => null,
  });

  const el = makeTarget(listeners);
  const fakeWin = makeTarget(winListeners);
  const origWindow = globalThis.window;
  globalThis.window = fakeWin;

  let xrActive = false;
  const offsets = [];
  let resets = 0;

  try {
    const controller = new CinemaLookInput({
      target: el,
      isActive: () => true,
      isXrActive: () => xrActive,
      onLookChange: () => {},
      onMoveChange: (offset) => offsets.push({ ...offset }),
      onResetView: () => { resets += 1; },
    });

    // 1. Hold W -> moves forward (-Z at yaw 0)
    fakeWin.dispatch('keydown', { code: 'KeyW', key: 'w', shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, target: null, preventDefault() {} });
    const walked = controller.stepWalk(0.04);
    assert.equal(walked, true);
    const step1 = offsets[offsets.length - 1];
    assert.ok(step1 && step1.z < -0.2, `Expected forward walk -Z, got ${JSON.stringify(step1)}`);

    // 2. Hold Shift -> sprints ~2.2x faster
    const beforeSprintZ = controller.getMoveOffset().z;
    fakeWin.dispatch('keydown', { code: 'ShiftLeft', key: 'Shift', shiftKey: true, ctrlKey: false, metaKey: false, altKey: false, target: null, preventDefault() {} });
    controller.stepWalk(0.04);
    const sprintDelta = Math.abs(controller.getMoveOffset().z - beforeSprintZ);
    const ratio = sprintDelta / Math.abs(step1.z);
    assert.ok(Math.abs(ratio - CINEMA_WALK_SPRINT_MULTIPLIER) < 0.05, `Expected ~${CINEMA_WALK_SPRINT_MULTIPLIER}x sprint, got ${ratio}`);
    fakeWin.dispatch('keyup', { code: 'KeyW' });
    fakeWin.dispatch('keyup', { code: 'ShiftLeft' });

    // 3. Mouse wheel scroll -> forward dolly
    const zBeforeWheel = controller.getMoveOffset().z;
    el.dispatch('wheel', { deltaY: -120, deltaMode: 0, target: null, preventDefault() {} });
    assert.ok(controller.getMoveOffset().z < zBeforeWheel, 'Wheel up should dolly forward (-Z)');

    // 4. Right-drag -> horizontal floor pan
    const beforePan = controller.getMoveOffset();
    el.dispatch('pointerdown', { button: 2, buttons: 2, pointerId: 1, pointerType: 'mouse', clientX: 200, clientY: 200, shiftKey: false, target: null, preventDefault() {} });
    el.dispatch('pointermove', { button: 2, buttons: 2, pointerId: 1, pointerType: 'mouse', clientX: 260, clientY: 240, shiftKey: false, target: null, preventDefault() {} });
    el.dispatch('pointerup', { pointerId: 1 });
    const afterPan = controller.getMoveOffset();
    assert.ok(Math.abs(afterPan.x - beforePan.x) > 0.1 || Math.abs(afterPan.z - beforePan.z) > 0.1);

    // 5. KeyR -> triggers reset callback
    fakeWin.dispatch('keydown', { code: 'KeyR', key: 'r', repeat: false, ctrlKey: false, metaKey: false, altKey: false, target: null, preventDefault() {} });
    assert.equal(resets, 1);

    // 6. While XR active, movement is strictly ignored
    xrActive = true;
    const beforeXr = controller.getMoveOffset();
    fakeWin.dispatch('keydown', { code: 'KeyW', key: 'w', shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, target: null, preventDefault() {} });
    assert.equal(controller.stepWalk(0.04), false);
    el.dispatch('wheel', { deltaY: -120, deltaMode: 0, target: null, preventDefault() {} });
    assert.deepEqual(controller.getMoveOffset(), beforeXr);

    controller.dispose();
  } finally {
    globalThis.window = origWindow;
  }
});

// =========================================================================
// DL0c: Steamboat Willie & Original Characters Restored in Concert Mixed Cast
// =========================================================================

test('CONCERT_MIXED_AUDIENCE_WEIGHTS includes all 16 Steamboat Willie models plus Fox, Moth, and Ticket Taker', () => {
  const ids = new Set(CONCERT_MIXED_AUDIENCE_WEIGHTS.map((entry) => entry.modelId));
  assert.equal(ids.has('stageforge-human-v2'), true);
  assert.equal(ids.has('stageforge-fox-v1'), true);
  assert.equal(ids.has('stageforge-moth-v1'), true);
  assert.equal(ids.has('stageforge-ticket-taker-v1'), true);
  for (const sbId of STEAMBOAT_MODEL_IDS) {
    assert.equal(ids.has(sbId), true, `Missing Steamboat Willie model ${sbId} in concert mixed cast`);
  }

  // Concert mixed layout spawns both standing humans and Steamboat/original characters,
  // while 2-arg defaultAudienceCrowd(arena, 'concert') preserves pure humans-only contract.
  const arena = RIG_TEMPLATES.arena_mainstage;
  const mixedLayout = defaultAudienceCrowd(arena, 'concert', 'mixed');
  const pureLayout = defaultAudienceCrowd(arena, 'concert');
  const mixed = resolveCrowdLayout(arena, mixedLayout);
  const pure = resolveCrowdLayout(arena, pureLayout);
  const mixedIds = new Set(mixed.placements.map((p) => p.modelId));
  const pureIds = new Set(pure.placements.map((p) => p.modelId));

  assert.equal(pureIds.size, 1);
  assert.equal(pureIds.has('stageforge-human-v2'), true);
  assert.equal(mixedIds.has('stageforge-human-v2'), true);
  const nonHumans = mixed.placements.filter((p) => p.modelId !== 'stageforge-human-v2');
  const steamboats = mixed.placements.filter((p) => STEAMBOAT_MODEL_IDS.includes(p.modelId));
  assert.ok(nonHumans.length >= 20, `Expected >=20 characters in mixed concert crowd, got ${nonHumans.length}`);
  assert.ok(steamboats.length >= 10, `Expected >=10 Steamboat Willie cast in mixed concert crowd, got ${steamboats.length}`);
  // Must stay strictly admitted under XR resource budget (2 figure batches + 1 footprint batch)
  const mixedAdm = crowdResourceAdmission(mixed.placements, 'xr', 2, 'concert');
  assert.equal(mixedAdm.admitted, true);
  assert.equal(mixedAdm.figureBatches, 2);
});

// =========================================================================
// DL9: Quit drain respects canceled dirty close without stranding admissions
// =========================================================================

test('createQuitDrain does not close admissions or drain when canProceed returns false', () => {
  let admissionsClosed = 0;
  let drained = 0;
  let quitCalls = 0;
  let prevented = 0;
  let allowClose = false;

  const handler = createQuitDrain({
    canProceed: () => allowClose,
    closeAdmissions: () => { admissionsClosed += 1; },
    hasWork: () => true,
    drain: () => { drained += 1; },
    quit: () => { quitCalls += 1; },
  });

  handler({ preventDefault() { prevented += 1; } });
  assert.equal(prevented, 1);
  assert.equal(admissionsClosed, 0);
  assert.equal(drained, 0);
  assert.equal(quitCalls, 0);

  // Subsequent confirmed quit proceeds normally
  allowClose = true;
  handler({ preventDefault() { prevented += 1; } });
  assert.equal(admissionsClosed, 1);
});

test('isInteractiveControlTarget lets Space play/pause when cue GO button is focused in Easy levels', () => {
  const goBtn = {
    closest: (sel) => (sel.includes('button') ? goBtn : null),
    matches: (sel) => sel.includes('button.cue-go') || sel.includes('button[data-editor-blackout-space]'),
  };
  assert.equal(isInteractiveControlTarget(goBtn, 'Space', 'playPause'), false);
  assert.equal(isInteractiveControlTarget(goBtn, 'Space', 'blackout'), false);

  const plainBtn = {
    closest: (sel) => (sel.includes('button') ? plainBtn : null),
    matches: () => false,
  };
  assert.equal(isInteractiveControlTarget(plainBtn, 'Space', 'playPause'), true);
});
