import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const {
  makeShowFileAsync,
  parseShowFileAsync,
  preloadAllShowSchemas,
} = await compiler.ssrLoadModule('/src/data/showFile.ts');
const {
  addCableDevice,
  addCableRun,
  CABLE_DEVICE_PRESETS,
  cableBookReferencedWallIds,
  cableBookSizeError,
  ensureCableEndpointTarget,
  mintCableUuid,
  removeCableDevice,
  resolveCableBook,
  updateCableDevice,
} = await compiler.ssrLoadModule('/src/data/cableBook.ts');
const { computePowerReport, groupUnitWattsAndPf } = await compiler.ssrLoadModule('/src/data/powerReport.ts');
const { editFixtureUnit, placeFixtures, removeLastFixtureUnit } = await compiler.ssrLoadModule('/src/data/fixturePlacement.ts');
const { createSecondaryWall } = await compiler.ssrLoadModule('/src/data/studioGeometry.ts');
const { createProductionTemplate, instantiateProductionTemplate } = await compiler.ssrLoadModule('/src/data/productionTemplate.ts');
const {
  computeAuthoredRevision,
  computeDeskRevision,
  createAiRevertSnapshot,
} = await compiler.ssrLoadModule('/src/aiBridge/aiBridgeProtocol.ts');
const { resolveMvrXchangeProposal, createMvrXchangeProposal } = await compiler.ssrLoadModule('/src/interchange/mvr/mvrXchangeReview.ts');
const { exportMvrDocument } = await compiler.ssrLoadModule('/src/interchange/mvr/exportMvr.ts');
const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { INITIAL_SHOW_STATE, SHOW_CUES } = await compiler.ssrLoadModule('/src/data/showSeed.ts');

await preloadAllShowSchemas();

const exampleV1 = JSON.parse(
  await readFile(new URL('../public/examples/amber-walk-on.stageforge.show.json', import.meta.url), 'utf8'),
);

test('G1 populated v27 cableBook round-trips every field and validates semantic constraints', async () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const stage = { format: 'stageforge-native-stage', version: 1, walls: [{ id: 'main-led' }], screenEvents: [] };
  const distro = CABLE_DEVICE_PRESETS.find((p) => p.id === 'power_distro').create('10000000-0000-4000-8000-000000000001');
  const fanout = CABLE_DEVICE_PRESETS.find((p) => p.id === 'fanout_socapex_6way').create('10000000-0000-4000-8000-000000000002');
  const adapter = CABLE_DEVICE_PRESETS.find((p) => p.id === 'adapter_xlr5_xlr3').create('10000000-0000-4000-8000-000000000003');

  const book = {
    devices: [distro, fanout, adapter],
    unitPorts: [
      {
        target: 'wall:main-led',
        ports: [
          { id: 'power-in', label: 'Wall Power', connector: 'schuko', signal: 'power_ac_1p', direction: 'in', electrical: { voltageV: 230, maxAmps: 16, phases: 1 } },
        ],
      },
    ],
    runs: [
      {
        id: '20000000-0000-4000-8000-000000000001',
        cableNumber: 'SOC-01',
        label: 'Main Soca Home Run',
        signal: 'power_ac_1p',
        from: { target: `device:${distro.id}`, portId: 'soca-1', labelSnapshot: distro.name },
        to: { target: `device:${fanout.id}`, portId: 'soca-in', labelSnapshot: fanout.name },
        media: '12AWG 19-pin Socapex',
        gaugeAwg: 12,
        crossSectionMm2: 3.31,
        conductorCount: 18,
        maxAmps: 20,
        maxLengthM: 45,
        voltageDropPerAmpM: 0.01,
        lengthOverrideM: 22.5,
        waypoints: [{ x: -6, y: 4, z: -2 }, { x: 0, y: 4, z: -2 }],
        dropFromM: 2,
        dropToM: 1,
        slackM: 3,
        stockTableId: 'soca-stock',
        profileId: 'us-branch',
        installation: 'truss_loom',
        redundancy: { id: 'pwr-main', kind: 'backup' },
        diagramGroup: 'Lighting Power',
        notes: 'Checked before load-in',
      },
      {
        // Unfinished run with open `to` endpoint + self-loop/duplicate attachments allowed at decode time.
        id: '20000000-0000-4000-8000-000000000002',
        label: 'Open DMX Lead',
        signal: 'dmx512',
        from: { target: `device:${adapter.id}`, portId: 'out-3p' },
      },
      {
        // Dangling target + missing port + self-loop MUST remain schema/decode valid.
        id: '20000000-0000-4000-8000-000000000003',
        label: 'Dangling Deleted Target',
        signal: 'dmx512',
        from: { target: 'device:99999999-9999-4999-8999-999999999999', portId: 'dmx-out', labelSnapshot: 'Removed Node' },
        to: { target: `device:${adapter.id}`, portId: 'nonexistent-port' },
      },
    ],
    stockTables: [
      { id: 'soca-stock', name: 'Soca Lengths', signal: 'power_ac_1p', lengthsM: [10, 15, 25, 30] },
      { id: 'empty-stock', name: 'Empty', lengthsM: [] },
    ],
    profiles: [
      {
        id: 'us-branch',
        name: 'US 20A Branch',
        signal: 'power_ac_1p',
        maxRunLengthM: 50,
        maxVoltageDropWarnPct: 3,
        maxVoltageDropFailPct: 5,
        maxLoadUtilization: 0.8,
        maxDmxFixturesPerRun: 32,
        maxBranchCurrentA: 20,
        allowNetworkRing: true,
        installationDerating: { free_air: 1, bundled: 0.8, conduit: 0.7, truss_loom: 0.85, floor_ramp: 0.75 },
      },
    ],
    settings: {
      defaultSlackM: 1.5,
      autoVerticalDrop: true,
      defaultStockTableId: 'soca-stock',
      defaultInstallation: 'free_air',
      defaultProfileId: 'us-branch',
      diagramDenseThreshold: 20,
    },
  };

  const show = await makeShowFileAsync(
    rig, SHOW_CUES, INITIAL_SHOW_STATE, SHOW_CUES[0].id, undefined, undefined, undefined, stage,
    undefined, undefined, undefined, undefined, book,
  );
  assert.equal(show.version, 27);
  const reopened = await parseShowFileAsync(JSON.stringify(show));
  assert.deepEqual(reopened.cableBook, book);

  // Semantic rejections: broken internals port ref, duplicate port ID, >64 waypoints, >512 KiB, warnPct > failPct.
  const brokenInternal = structuredClone(show);
  brokenInternal.cableBook.devices[1].internals[0].toPortId = 'missing-port';
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(brokenInternal)), /toPortId/);

  const badCircuit = structuredClone(show);
  badCircuit.cableBook.devices[1].internals[0].fromCircuit = 7;
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(badCircuit)), /fromCircuit/);

  const dupPort = structuredClone(show);
  dupPort.cableBook.devices[0].ports.push(structuredClone(dupPort.cableBook.devices[0].ports[0]));
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(dupPort)), /duplicates another port ID/);

  const tooManyWaypoints = structuredClone(show);
  tooManyWaypoints.cableBook.runs[0].waypoints = Array.from({ length: 65 }, (_, i) => ({ x: i, y: 1, z: 0 }));
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(tooManyWaypoints)), /invalid number of entries/);

  const badPct = structuredClone(show);
  badPct.cableBook.profiles[0].maxVoltageDropWarnPct = 6;
  badPct.cableBook.profiles[0].maxVoltageDropFailPct = 4;
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(badPct)), /maxVoltageDropWarnPct/);

  const oversized = structuredClone(show);
  oversized.cableBook.devices = Array.from({ length: 400 }, (_, i) => ({
    ...structuredClone(distro),
    id: `10000000-0000-4000-8000-${String(i + 100).padStart(12, '0')}`,
    notes: 'x'.repeat(490),
    ports: Array.from({ length: 4 }, (_, j) => ({
      id: `p-${j}`,
      label: `Port ${j}`,
      connector: 'xlr5_f',
      signal: 'dmx512',
      direction: 'out',
      notes: 'y'.repeat(490),
    })),
  }));
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(oversized)), /512 KiB/);
});

test('G1 fixture attachment assigns uppercase UUIDs, survives rename/move/reorder, warns on delete, reconnects on undo', () => {
  let rig = structuredClone(RIG_TEMPLATES.club_stage);
  const stage = { format: 'stageforge-native-stage', version: 1, walls: [{ id: 'main-led' }], screenEvents: [] };
  const initialResolved = resolveCableBook(rig, stage, undefined);
  const fixtures = initialResolved.targets.filter((t) => t.source === 'fixture');
  assert.ok(fixtures.length >= 2);
  // Pick two fixtures from the SAME fixture group to also verify same-group daisy-chaining in one edit!
  const firstUnit = fixtures[0];
  const secondUnit = fixtures.find(
    (f) => f !== firstUnit && f.fixture.podId === firstUnit.fixture.podId && f.fixture.group.id === firstUnit.fixture.group.id,
  );
  assert.ok(secondUnit, 'expected at least 2 units in the first fixture group');
  assert.equal(firstUnit.needsDurableId, true);
  assert.equal(firstUnit.watts, groupUnitWattsAndPf(firstUnit.fixture.group).watts);

  const e1 = ensureCableEndpointTarget(rig, stage, firstUnit);
  const e2 = ensureCableEndpointTarget(e1.rig, e1.stage, secondUnit);
  rig = e2.rig;
  assert.match(e1.target, /^fixture:[0-9A-F-]{36}$/);
  assert.match(e2.target, /^fixture:[0-9A-F-]{36}$/);
  assert.notEqual(e1.target, e2.target);

  // Also check wall/hang per-unit watts are unknown (never splitting aggregate circuits).
  const wallTarget = initialResolved.targets.find((t) => t.target === 'wall:main-led');
  assert.ok(wallTarget);
  assert.equal(wallTarget.watts, null);
  assert.equal(wallTarget.wattsSource, 'unknown');

  const book = addCableRun(undefined, {
    id: mintCableUuid(),
    label: 'DMX Daisy Chain',
    signal: 'dmx512',
    from: { target: e1.target, portId: 'dmx-thru', labelSnapshot: e1.labelSnapshot },
    to: { target: e2.target, portId: 'dmx-in', labelSnapshot: e2.labelSnapshot },
  });

  // Rename + move second fixture AND reorder truss pods & fixture groups -> cable stays connected with new coordinates.
  const placedBefore = placeFixtures(rig).find((u) => `fixture:${u.unitId}` === e2.target);
  assert.ok(placedBefore);
  let mutatedRig = editFixtureUnit(rig, placedBefore, {
    label: 'Renamed Spot B',
    pose: { x: 1.25, y: -0.25, z: 0.5, yaw: 0.2 },
  });
  mutatedRig = {
    ...mutatedRig,
    trussPods: [...mutatedRig.trussPods].reverse().map((pod) => ({
      ...pod,
      fixtures: [...pod.fixtures].reverse(),
    })),
  };

  const afterMove = resolveCableBook(mutatedRig, stage, book);
  assert.equal(afterMove.summary.danglingEndpointCount, 0);
  assert.equal(afterMove.runs[0].to.status, 'connected');
  assert.equal(afterMove.runs[0].to.target.label, 'Renamed Spot B');

  // Snapshot before delete (simulates D2 Undo state).
  const rigBeforeDelete = structuredClone(mutatedRig);
  // Delete only the last unit (`e2` when index === count - 1, or remove unit `e2` by trimming count to 1 while keeping unit 0 `e1`).
  const targetPodId = placedBefore.podId;
  const targetGroupId = placedBefore.group.id;
  const rigDeleted = {
    ...mutatedRig,
    trussPods: mutatedRig.trussPods.map((pod) =>
      pod.id !== targetPodId
        ? pod
        : {
            ...pod,
            fixtures: pod.fixtures.map((g) => (g.id === targetGroupId ? removeLastFixtureUnit({ ...g, count: 2 }) : g)),
          },
    ),
  };

  const whileDeleted = resolveCableBook(rigDeleted, stage, book);
  assert.equal(whileDeleted.summary.danglingEndpointCount, 1);
  assert.equal(whileDeleted.runs[0].from.status, 'connected');
  assert.equal(whileDeleted.runs[0].to.status, 'dangling-target');
  assert.equal(whileDeleted.runs[0].to.endpoint.target, e2.target);

  // Undo restores original rig with exact original durable UUID -> immediate reconnect!
  const afterUndo = resolveCableBook(rigBeforeDelete, stage, book);
  assert.equal(afterUndo.summary.danglingEndpointCount, 0);
  assert.equal(afterUndo.runs[0].from.status, 'connected');
  assert.equal(afterUndo.runs[0].to.status, 'connected');
  assert.equal(afterUndo.runs[0].to.target.target, e2.target);
});

test('G1 identical labels stay distinct, deleting device leaves dangling warning, and cables never double-count powerReport watts', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const stage = { format: 'stageforge-native-stage', version: 1, walls: [{ id: 'main-led' }], screenEvents: [] };
  const powerBefore = computePowerReport(rig, stage);

  const distroA = CABLE_DEVICE_PRESETS.find((p) => p.id === 'power_distro').create('AAAAAAAA-1111-4111-8111-111111111111');
  const distroB = CABLE_DEVICE_PRESETS.find((p) => p.id === 'power_distro').create('BBBBBBBB-2222-4222-8222-222222222222');
  distroA.name = 'Dimmer Distro';
  distroB.name = 'Dimmer Distro';
  distroA.electrical = { ...distroA.electrical, loadWatts: 48000 };
  distroB.electrical = { ...distroB.electrical, loadWatts: 48000 };

  let book = addCableDevice(undefined, distroA);
  book = addCableDevice(book, distroB);
  book = addCableRun(book, {
    id: mintCableUuid(),
    label: 'Tie Line',
    signal: 'power_ac_1p',
    from: { target: `device:${distroA.id}`, portId: 'out-1', labelSnapshot: distroA.name },
    to: { target: `device:${distroB.id}`, portId: 'out-2', labelSnapshot: distroB.name },
  });

  const resolved = resolveCableBook(rig, stage, book);
  const tA = resolved.targetByKey.get(`device:${distroA.id}`);
  const tB = resolved.targetByKey.get(`device:${distroB.id}`);
  assert.ok(tA && tB);
  assert.notEqual(tA.displayLabel, tB.displayLabel);
  assert.match(tA.displayLabel, /#AAAAAA/);
  assert.match(tB.displayLabel, /#BBBBBB/);

  // Rename and move device A without affecting device B or breaking the run.
  const renamedBook = updateCableDevice(book, distroA.id, (d) => ({
    ...d,
    name: 'SL Dimmer Distro',
    position: { x: -8, y: 1, z: -4 },
  }));
  const afterRename = resolveCableBook(rig, stage, renamedBook);
  assert.equal(afterRename.summary.danglingEndpointCount, 0);
  assert.equal(afterRename.runs[0].from.target.label, 'SL Dimmer Distro');
  assert.equal(afterRename.runs[0].to.target.label, 'Dimmer Distro');

  // Delete device A -> run stays with dangling warning, Undo restores book -> reconnects.
  const afterDeleteBook = removeCableDevice(renamedBook, distroA.id);
  const afterDelete = resolveCableBook(rig, stage, afterDeleteBook);
  assert.equal(afterDelete.summary.danglingEndpointCount, 1);
  assert.equal(afterDelete.runs[0].from.status, 'dangling-target');
  assert.equal(afterDelete.runs[0].to.status, 'connected');

  // Power report is completely unaffected by cable book devices/loads/runs.
  const powerAfter = computePowerReport(rig, stage);
  assert.deepEqual(powerAfter, powerBefore);
});

test('G1 deleted wall ID referenced by cableBook is never reused by createSecondaryWall', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const stageWithoutSide = { format: 'stageforge-native-stage', version: 1, walls: [{ id: 'main-led' }], screenEvents: [] };

  // Unreferenced default remains `side-led` (existing test contract).
  assert.equal(createSecondaryWall(rig, stageWithoutSide).id, 'side-led');

  // When a dangling cable references `wall:side-led`, adding a new secondary wall skips `side-led`.
  const book = addCableRun(undefined, {
    id: mintCableUuid(),
    signal: 'video_sdi',
    to: { target: 'wall:side-led', portId: 'video-in', labelSnapshot: 'Stage right' },
  });
  const reserved = cableBookReferencedWallIds(book);
  assert.equal(reserved.has('side-led'), true);
  const newWall = createSecondaryWall(rig, stageWithoutSide, reserved);
  assert.equal(newWall.id, 'wall-2');
});

test('G1 production templates remap connected AND dangling cableBook UUIDs while preserving wall/truss keys', async () => {
  const baseShow = structuredClone(exampleV1);
  let rig = baseShow.rig;
  const stage = { format: 'stageforge-native-stage', version: 1, walls: [{ id: 'main-led' }], screenEvents: [] };
  const firstFixture = resolveCableBook(rig, stage).targets.find((t) => t.source === 'fixture');
  const ensured = ensureCableEndpointTarget(rig, stage, firstFixture);
  rig = ensured.rig;

  const distro = CABLE_DEVICE_PRESETS.find((p) => p.id === 'power_distro').create('55555555-5555-4555-8555-555555555555');
  const danglingFixtureUuid = '99999999-9999-4999-8999-999999999999';
  const runConnectedId = '66666666-6666-4666-8666-666666666666';
  const runDanglingId = '77777777-7777-4777-8777-777777777777';
  const book = {
    devices: [distro],
    unitPorts: [
      { target: ensured.target, ports: [{ id: 'power-in', label: 'Power', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in' }] },
      { target: 'wall:main-led', ports: [{ id: 'video-in', label: 'SDI', connector: 'bnc_sdi', signal: 'video_sdi', direction: 'in' }] },
    ],
    runs: [
      {
        id: runConnectedId,
        label: 'Live Power',
        signal: 'power_ac_1p',
        from: { target: `device:${distro.id}`, portId: 'out-1' },
        to: { target: ensured.target, portId: 'power-in' },
      },
      {
        id: runDanglingId,
        label: 'Dangling + Wall',
        signal: 'video_sdi',
        from: { target: `fixture:${danglingFixtureUuid}`, portId: 'dmx-thru' },
        to: { target: 'wall:main-led', portId: 'video-in' },
      },
    ],
  };

  const artifact = await createProductionTemplate({
    rig,
    cues: baseShow.cues,
    look: baseShow.look,
    activeCueId: baseShow.activeCueId,
    stage,
    cableBook: book,
  });
  assert.equal(artifact.show.version, 27);

  const bytes = new Uint8Array(await artifact.blob.arrayBuffer());
  const instantiated = await instantiateProductionTemplate(bytes);
  const nextBook = instantiated.show.cableBook;
  assert.ok(nextBook);
  assert.notEqual(nextBook.devices[0].id, distro.id);
  assert.notEqual(nextBook.runs[0].id, runConnectedId);
  assert.notEqual(nextBook.runs[1].id, runDanglingId);
  // Connected run still resolves cleanly to remapped device & remapped fixture!
  assert.equal(nextBook.runs[0].from.target, `device:${nextBook.devices[0].id}`);
  assert.notEqual(nextBook.runs[0].to.target, ensured.target);
  // Dangling fixture UUID received a fresh UUID and STILL stays dangling!
  assert.notEqual(nextBook.runs[1].from.target, `fixture:${danglingFixtureUuid}`);
  assert.match(nextBook.runs[1].from.target, /^fixture:[0-9A-F-]{36}$/);
  // Non-UUID wall key preserved verbatim.
  assert.equal(nextBook.runs[1].to.target, 'wall:main-led');
  assert.equal(nextBook.unitPorts[1].target, 'wall:main-led');
  assert.equal(nextBook.unitPorts[0].target, nextBook.runs[0].to.target);

  const resolvedInst = resolveCableBook(instantiated.show.rig, instantiated.show.stage, nextBook);
  assert.equal(resolvedInst.runs[0].isComplete, true);
  assert.equal(resolvedInst.runs[1].from.status, 'dangling-target');
  assert.equal(resolvedInst.runs[1].to.status, 'connected');
});

test('G1 AI bridge revision hashes stay identical without cableBook and track cableBook changes', () => {
  const baseDesk = {
    rig: structuredClone(RIG_TEMPLATES.club_stage),
    stage: undefined,
    crowd: undefined,
    interchange: undefined,
    cues: structuredClone(SHOW_CUES),
    cameraShots: [],
    spectacle: undefined,
    look: structuredClone(INITIAL_SHOW_STATE),
    activeCueId: SHOW_CUES[0].id,
    timeline: undefined,
    camera: 'foh',
    volume: 0.72,
    clockMode: 'master',
    audioStatus: { playing: false, source: 'none', trackName: 'None', bpm: 120 },
  };
  const revAuth0 = computeAuthoredRevision(baseDesk);
  const revDesk0 = computeDeskRevision(baseDesk);
  const revAuthUndef = computeAuthoredRevision({ ...baseDesk, cableBook: undefined });
  assert.equal(revAuthUndef, revAuth0);

  const withBook = {
    ...baseDesk,
    cableBook: addCableDevice(undefined, CABLE_DEVICE_PRESETS[0].create()),
  };
  assert.notEqual(computeAuthoredRevision(withBook), revAuth0);
  assert.notEqual(computeDeskRevision(withBook), revDesk0);
  const snap = createAiRevertSnapshot(withBook);
  assert.deepEqual(snap.cableBook, withBook.cableBook);
});

test('G1 MVR-xchange revision accept keeps cableBook and leaves removed targets visibly dangling', async () => {
  const localRig = structuredClone(exampleV1.rig);
  const localStage = {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [
      { id: 'main-led' },
      { id: 'side-led', label: 'Side Screen', x: 5, y: 2.5, z: -2, width: 2, height: 1.5, yaw: -15 },
    ],
    screenEvents: [],
  };
  const remoteStage = {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [{ id: 'main-led' }],
    screenEvents: [],
  };
  const exported = exportMvrDocument(localRig, remoteStage, '1.6.1');
  const proposal = await createMvrXchangeProposal(
    exported.bytes,
    {
      showId: 'show-1',
      localDocumentRevision: 1,
      peerSessionId: 'peer-1',
      commitUuid: '11111111-1111-4111-8111-111111111111',
      fileName: 'update.mvr',
      comment: 'remove side wall',
      fileSize: exported.bytes.byteLength,
    },
    { rig: localRig, stage: localStage, cues: structuredClone(exampleV1.cues), look: structuredClone(exampleV1.look) },
  );
  const distro = CABLE_DEVICE_PRESETS[0].create();
  let book = addCableDevice(undefined, distro);
  book = addCableRun(book, {
    id: mintCableUuid(),
    signal: 'video_sdi',
    from: { target: `device:${distro.id}`, portId: 'out-1' },
    to: { target: 'wall:main-led', portId: 'video-in' },
  });
  book = addCableRun(book, {
    id: mintCableUuid(),
    signal: 'video_sdi',
    from: { target: `device:${distro.id}`, portId: 'out-2' },
    to: { target: 'wall:side-led', portId: 'video-in', labelSnapshot: 'Side Screen' },
  });
  const resolved = resolveMvrXchangeProposal(proposal, 'show-1', 1, {}, { cableBook: book });
  assert.ok(resolved.cableBook);
  assert.equal(resolved.cableBook.runs.length, 2);
  const check = resolveCableBook(resolved.rig, resolved.stage, resolved.cableBook);
  assert.equal(check.runs[0].to.status, 'connected');
  assert.equal(check.runs[1].to.status, 'dangling-target');
  assert.equal(check.runs[1].to.endpoint.target, 'wall:side-led');
});

test('G1 QA regressions (M1/M2/M3/L1/L3 + XR strip): long labelSnapshot, 512 KiB UI guard, truss-to-truss unidentified layout, device-only stage preservation, and XR < v27', async () => {
  // M1: 256-char fixture label clamps labelSnapshot to <= 120 chars and saves valid v27.
  const longLabel = 'A'.repeat(256);
  let rig = structuredClone(RIG_TEMPLATES.club_stage);
  const firstPlaced = placeFixtures(rig)[0];
  rig = editFixtureUnit(rig, firstPlaced, { label: longLabel });
  const stageWithUnidentifiedTrusses = {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [{ id: 'main-led' }],
    screenEvents: [],
    layout: {
      trusses: [
        { x: -4, z: -2, endX: -1, endZ: -2, height: 6 },
        { x: 1, z: -2, endX: 4, endZ: -2, height: 6 },
      ],
    },
  };
  const resolvedLong = resolveCableBook(rig, stageWithUnidentifiedTrusses);
  const longFix = resolvedLong.targets.find((t) => t.source === 'fixture' && t.label === longLabel);
  assert.ok(longFix);
  const ensuredLong = ensureCableEndpointTarget(rig, stageWithUnidentifiedTrusses, longFix);
  assert.equal([...ensuredLong.labelSnapshot].length, 120);
  // L1: Fixture or device attachment must NOT mutate an unidentified stage layout!
  assert.equal(ensuredLong.stage, stageWithUnidentifiedTrusses);

  const distro = CABLE_DEVICE_PRESETS[0].create('12345678-1234-4123-8123-1234567890AB');
  const devBook = addCableDevice(undefined, distro);
  const devTarget = resolveCableBook(rig, stageWithUnidentifiedTrusses, devBook).targetByKey.get(`device:${distro.id}`);
  assert.ok(devTarget);
  const ensuredDev = ensureCableEndpointTarget(rig, stageWithUnidentifiedTrusses, devTarget);
  assert.equal(ensuredDev.stage, stageWithUnidentifiedTrusses, 'L1: device endpoint must not rewrite unidentified stage');

  const longBook = addCableRun(devBook, {
    id: mintCableUuid(),
    signal: 'power_ac_1p',
    from: { target: ensuredDev.target, portId: 'out-1', labelSnapshot: ensuredDev.labelSnapshot },
    to: { target: ensuredLong.target, portId: 'power-in', labelSnapshot: ensuredLong.labelSnapshot },
  });
  const longShow = await makeShowFileAsync(
    ensuredLong.rig, SHOW_CUES, INITIAL_SHOW_STATE, SHOW_CUES[0].id,
    undefined, undefined, undefined, stageWithUnidentifiedTrusses,
    undefined, undefined, undefined, undefined, longBook,
  );
  assert.equal(longShow.version, 27);
  assert.equal((await parseShowFileAsync(JSON.stringify(longShow))).cableBook.runs[0].to.labelSnapshot.length, 120);

  // XR strip check: omitting cableBook keeps the handoff show strictly below v27 even when cableBook exists on desk.
  const xrShow = await makeShowFileAsync(
    ensuredLong.rig, SHOW_CUES, INITIAL_SHOW_STATE, SHOW_CUES[0].id,
    undefined, undefined, undefined, stageWithUnidentifiedTrusses,
    undefined, undefined, undefined, undefined, undefined,
  );
  assert.ok(xrShow.version < 27, `XR handoff without cableBook must stay < v27, got v${xrShow.version}`);
  assert.equal(xrShow.cableBook, undefined);

  // M3: Truss -> truss run on an unidentified layout converts BOTH endpoints to span:<UUID> and resolves connected!
  const trussTargets = resolvedLong.targets.filter((t) => t.source === 'truss' && t.target.startsWith('truss:layout-truss-'));
  assert.equal(trussTargets.length, 2);
  const t1 = ensureCableEndpointTarget(rig, stageWithUnidentifiedTrusses, trussTargets[0]);
  const t2 = ensureCableEndpointTarget(t1.rig, t1.stage, trussTargets[1]);
  assert.match(t1.target, /^span:[0-9A-F-]{36}$/);
  assert.match(t2.target, /^span:[0-9A-F-]{36}$/);
  assert.notEqual(t1.target, t2.target);
  const trussBook = {
    devices: [],
    unitPorts: [
      { target: t1.target, ports: [{ id: 'pwr-out', label: 'Truss Out', connector: 'socapex_19', signal: 'power_ac_1p', direction: 'out' }] },
      { target: t2.target, ports: [{ id: 'pwr-in', label: 'Truss In', connector: 'socapex_19', signal: 'power_ac_1p', direction: 'in' }] },
    ],
    runs: [{
      id: mintCableUuid(),
      signal: 'power_ac_1p',
      from: { target: t1.target, portId: 'pwr-out', labelSnapshot: t1.labelSnapshot },
      to: { target: t2.target, portId: 'pwr-in', labelSnapshot: t2.labelSnapshot },
    }],
  };
  const resolvedTruss = resolveCableBook(t2.rig, t2.stage, trussBook);
  assert.equal(resolvedTruss.summary.danglingEndpointCount, 0);
  assert.equal(resolvedTruss.runs[0].from.status, 'connected');
  assert.equal(resolvedTruss.runs[0].to.status, 'connected');

  // M2: UI size guard refuses cableBook exceeding 512 KiB before committing.
  const hugeBook = {
    devices: Array.from({ length: 300 }, (_, i) => ({
      ...structuredClone(distro),
      id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      notes: 'n'.repeat(480),
      ports: Array.from({ length: 4 }, (_, j) => ({
        id: `p-${j}`,
        label: `Port ${j}`,
        connector: 'xlr5_f',
        signal: 'dmx512',
        direction: 'out',
        notes: 'p'.repeat(480),
      })),
    })),
    runs: [],
  };
  const errMsg = cableBookSizeError(hugeBook);
  assert.ok(errMsg && /512 KiB/i.test(errMsg));
  assert.equal(cableBookSizeError(longBook), null);
});
