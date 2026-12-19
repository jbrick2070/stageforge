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

const {
  makeShowFileAsync,
  parseShowFileAsync,
  preloadAllShowSchemas,
} = await compiler.ssrLoadModule('/src/data/showFile.ts');
const {
  CABLE_DEVICE_PRESETS,
  cableBookSizeError,
  ensureCableEndpointTarget,
  mintCableUuid,
  resolveCableBook,
  sanitizeCableText,
} = await compiler.ssrLoadModule('/src/data/cableBook.ts');
const { fixtureInterchangeKey } = await compiler.ssrLoadModule('/src/data/dmxPatch.ts');
const {
  awgToCrossSectionMm2,
  diagnoseCableBook,
  estimateRunLength,
} = await compiler.ssrLoadModule('/src/data/cableDiagnostics.ts');
const { computePowerReport } = await compiler.ssrLoadModule('/src/data/powerReport.ts');
const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { INITIAL_SHOW_STATE, SHOW_CUES } = await compiler.ssrLoadModule('/src/data/showSeed.ts');

await preloadAllShowSchemas();

function makeDevice(id, name, pos, ports, extra = {}) {
  return {
    id,
    name,
    role: 'infrastructure',
    category: 'other',
    department: 'other',
    position: pos,
    ports,
    ...extra,
  };
}

test('G2 hand-measured metric waypoint polyline, automatic vertical drop only where absent, slack once, and stock rounding', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const stage = { format: 'stageforge-native-stage', version: 1, walls: [{ id: 'main-led' }], screenEvents: [] };

  const devA = makeDevice('10000000-0000-4000-8000-000000000001', 'Rack A', { x: 0, y: 1, z: 0 }, [
    { id: 'out-1', label: 'Out 1', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' },
    { id: 'out-2', label: 'Out 2', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' },
    { id: 'out-3', label: 'Out 3', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' },
    { id: 'out-4', label: 'Out 4', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' },
  ]);
  const devB = makeDevice('10000000-0000-4000-8000-000000000002', 'Truss Box B', { x: 8, y: 6, z: 6 }, [
    { id: 'in-1', label: 'In 1', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
    { id: 'in-2', label: 'In 2', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
    { id: 'in-3', label: 'In 3', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
    { id: 'in-4', label: 'In 4', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
  ]);

  // 1) Hand-measured waypoint route:
  //    (0,1,0) -> (0,6,0) [5m] -> (8,6,0) [8m] -> (8,6,6) [6m] = 19.0 m exact geometric.
  //    Slack applied ONCE: +2.0 m -> 21.0 m required -> stock [5, 10, 15, 25] -> 25.0 m rental pull.
  const runWaypoints = {
    id: '20000000-0000-4000-8000-000000000001',
    label: 'Waypoint DMX',
    signal: 'dmx512',
    from: { target: `device:${devA.id}`, portId: 'out-1' },
    to: { target: `device:${devB.id}`, portId: 'in-1' },
    waypoints: [
      { x: 0, y: 6, z: 0 },
      { x: 8, y: 6, z: 0 },
    ],
    slackM: 2,
    stockTableId: 'custom-dmx',
  };

  // 2) No waypoints, auto vertical drop where absent:
  //    Horizontal plan dist = hypot(8, 6) = 10.0 m; vertical deltaY = |6 - 1| = 5.0 m -> 15.0 m geometric!
  //    Default slack 1.5 m -> 16.5 m required -> rounds to 25.0 m.
  const runAutoDrop = {
    id: '20000000-0000-4000-8000-000000000002',
    label: 'Auto Drop DMX',
    signal: 'dmx512',
    from: { target: `device:${devA.id}`, portId: 'out-2' },
    to: { target: `device:${devB.id}`, portId: 'in-2' },
    stockTableId: 'custom-dmx',
  };

  // 3) Explicit per-end drops (both ends present): auto vertical drop MUST NOT double-count!
  //    Horizontal 10.0 m + dropFrom 2.0 m + dropTo 4.0 m = 16.0 m geometric (autoDrop = 0).
  const runBothDrops = {
    id: '20000000-0000-4000-8000-000000000003',
    label: 'Per-end Drops DMX',
    signal: 'dmx512',
    from: { target: `device:${devA.id}`, portId: 'out-3' },
    to: { target: `device:${devB.id}`, portId: 'in-3' },
    dropFromM: 2,
    dropToM: 4,
    slackM: 1,
    stockTableId: 'custom-dmx',
  };

  // 4) Single-end drop (dropFrom present, dropTo absent): auto vertical drop adds ONLY residual max(0, deltaY - dropFromM)!
  //    Horizontal 10.0 m + manualFrom 2.0 m + residual autoTo (5 - 2 = 3.0 m) = 15.0 m geometric.
  const runOneDrop = {
    id: '20000000-0000-4000-8000-000000000004',
    label: 'Single-end Drop DMX',
    signal: 'dmx512',
    from: { target: `device:${devA.id}`, portId: 'out-4' },
    to: { target: `device:${devB.id}`, portId: 'in-4' },
    dropFromM: 2,
    slackM: 0,
    stockTableId: 'custom-dmx',
  };

  // 5) Single-end drop exceeding full deltaY (dropFrom = 6 >= deltaY = 5): residual autoTo = 0 (never double-counts!).
  //    Horizontal 10.0 m + manualFrom 6.0 m + autoTo 0.0 m = 16.0 m geometric.
  const runFullSingleDrop = {
    id: '20000000-0000-4000-8000-000000000005',
    label: 'Full Single Drop DMX',
    signal: 'dmx512',
    from: { target: `device:${devA.id}`, portId: 'out-4' },
    to: { target: `device:${devB.id}`, portId: 'in-4' },
    dropFromM: 6,
    slackM: 0,
    stockTableId: 'custom-dmx',
  };

  const book = {
    devices: [devA, devB],
    runs: [runWaypoints, runAutoDrop, runBothDrops, runOneDrop, runFullSingleDrop],
    stockTables: [{ id: 'custom-dmx', name: 'Custom DMX', lengthsM: [25, 5, 15, 10] }],
    settings: { defaultSlackM: 1.5, autoVerticalDrop: true },
  };

  const resolved = resolveCableBook(rig, stage, book);
  const est1 = estimateRunLength(resolved.runs[0], book);
  assert.equal(est1.polylineLengthM, 19);
  assert.equal(est1.autoDropFromM, 0);
  assert.equal(est1.autoDropToM, 0);
  assert.equal(est1.geometricLengthM, 19);
  assert.equal(est1.slackM, 2);
  assert.equal(est1.requiredLengthM, 21);
  assert.equal(est1.rentalPullLengthM, 25);
  assert.equal(est1.stockStatus, 'rounded');

  const est2 = estimateRunLength(resolved.runs[1], book);
  assert.equal(est2.polylineLengthM, 10);
  assert.equal(est2.autoDropFromM, 0);
  assert.equal(est2.autoDropToM, 5);
  assert.equal(est2.geometricLengthM, 15);
  assert.equal(est2.slackM, 1.5);
  assert.equal(est2.requiredLengthM, 16.5);
  assert.equal(est2.rentalPullLengthM, 25);

  const est3 = estimateRunLength(resolved.runs[2], book);
  assert.equal(est3.polylineLengthM, 10);
  assert.equal(est3.manualDropFromM, 2);
  assert.equal(est3.manualDropToM, 4);
  assert.equal(est3.autoDropFromM, 0);
  assert.equal(est3.autoDropToM, 0);
  assert.equal(est3.geometricLengthM, 16);
  assert.equal(est3.requiredLengthM, 17);
  assert.equal(est3.rentalPullLengthM, 25);

  const est4 = estimateRunLength(resolved.runs[3], book);
  assert.equal(est4.polylineLengthM, 10);
  assert.equal(est4.manualDropFromM, 2);
  assert.equal(est4.autoDropToM, 3);
  assert.equal(est4.geometricLengthM, 15);
  assert.equal(est4.requiredLengthM, 15);
  assert.equal(est4.rentalPullLengthM, 15);

  const est5 = estimateRunLength(resolved.runs[4], book);
  assert.equal(est5.polylineLengthM, 10);
  assert.equal(est5.manualDropFromM, 6);
  assert.equal(est5.autoDropToM, 0);
  assert.equal(est5.geometricLengthM, 16);
  assert.equal(est5.requiredLengthM, 16);

  // autoVerticalDrop: false falls back to direct 3D Euclidean hypotenuse: sqrt(8^2 + 5^2 + 6^2) = sqrt(125) ≈ 11.180 m.
  const bookNoAutoDrop = {
    ...book,
    settings: { defaultSlackM: 0, autoVerticalDrop: false },
  };
  const estNoAuto = estimateRunLength(resolved.runs[1], bookNoAutoDrop);
  assert.equal(estNoAuto.autoDropFromM, 0);
  assert.equal(estNoAuto.autoDropToM, 0);
  assert.ok(Math.abs(estNoAuto.geometricLengthM - Math.hypot(8, 5, 6)) < 0.002);
});

test('G2 empty stock table, run longer than longest stock, missing stock table, and length override yield distinct outcomes', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const devA = makeDevice('11000000-0000-4000-8000-000000000001', 'Console', { x: 0, y: 1, z: 0 }, [
    { id: 'out-1', label: 'Out 1', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' },
    { id: 'out-2', label: 'Out 2', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' },
    { id: 'out-3', label: 'Out 3', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' },
  ]);
  const devB = makeDevice('11000000-0000-4000-8000-000000000002', 'Stage Rack', { x: 40, y: 1, z: 0 }, [
    { id: 'in-1', label: 'In 1', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
    { id: 'in-2', label: 'In 2', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
    { id: 'in-3', label: 'In 3', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
  ]);

  const book = {
    devices: [devA, devB],
    stockTables: [
      { id: 'empty', name: 'Empty Stock', lengthsM: [] },
      { id: 'short', name: 'Short Stock', lengthsM: [3, 5, 10, 20] },
    ],
    runs: [
      {
        id: '21000000-0000-4000-8000-000000000001',
        label: 'Empty Stock Run',
        signal: 'dmx512',
        from: { target: `device:${devA.id}`, portId: 'out-1' },
        to: { target: `device:${devB.id}`, portId: 'in-1' },
        stockTableId: 'empty',
      },
      {
        id: '21000000-0000-4000-8000-000000000002',
        label: 'Too Long Run',
        signal: 'dmx512',
        from: { target: `device:${devA.id}`, portId: 'out-2' },
        to: { target: `device:${devB.id}`, portId: 'in-2' },
        stockTableId: 'short',
      },
      {
        id: '21000000-0000-4000-8000-000000000003',
        label: 'Override Short Run',
        signal: 'dmx512',
        from: { target: `device:${devA.id}`, portId: 'out-3' },
        to: { target: `device:${devB.id}`, portId: 'in-3' },
        lengthOverrideM: 8,
        slackM: 1,
        stockTableId: 'short',
      },
    ],
  };

  const report = diagnoseCableBook(rig, undefined, book);
  assert.equal(report.runs[0].length.stockStatus, 'empty-stock-table');
  assert.equal(report.runs[0].length.rentalPullLengthM, null);
  assert.ok(report.runs[0].diagnostics.some((d) => d.code === 'EMPTY_STOCK_TABLE'));

  assert.equal(report.runs[1].length.stockStatus, 'exceeds-longest-stock');
  assert.equal(report.runs[1].length.rentalPullLengthM, null);
  assert.equal(report.runs[1].length.longestStockM, 20);
  assert.ok(report.runs[1].diagnostics.some((d) => d.code === 'EXCEEDS_LONGEST_STOCK'));

  assert.equal(report.runs[2].length.source, 'override');
  assert.equal(report.runs[2].length.geometricLengthM, 8);
  assert.equal(report.runs[2].length.requiredLengthM, 9);
  assert.equal(report.runs[2].length.rentalPullLengthM, 10);
  assert.equal(report.runs[2].length.stockStatus, 'rounded');
});

test('G2 compatible adapter, duplicate port attachment, valid network ring, and invalid power loop yield distinct outcomes', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);

  // Compatible XLR5 -> XLR3 adapter bridge (zero CONNECTOR_MISMATCH, emits COMPATIBLE_ADAPTER).
  const consoleDev = CABLE_DEVICE_PRESETS.find((p) => p.id === 'lighting_console').create('30000000-0000-4000-8000-000000000001');
  const adapter = CABLE_DEVICE_PRESETS.find((p) => p.id === 'adapter_xlr5_xlr3').create('30000000-0000-4000-8000-000000000002');
  adapter.position = { x: 0, y: 1, z: 12 };
  const xlr3Fixture = makeDevice('30000000-0000-4000-8000-000000000003', '3-Pin Mover', { x: 0, y: 5, z: 0 }, [
    { id: 'dmx-in', label: 'DMX 3-pin In', connector: 'xlr3_m', signal: 'dmx512', direction: 'in' },
  ]);

  // Duplicate port attachment on console dmx-b.
  const dupTarget1 = makeDevice('30000000-0000-4000-8000-000000000004', 'Node A', { x: 2, y: 1, z: 0 }, [
    { id: 'in', label: 'DMX In', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
  ]);
  const dupTarget2 = makeDevice('30000000-0000-4000-8000-000000000005', 'Node B', { x: 4, y: 1, z: 0 }, [
    { id: 'in', label: 'DMX In', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
  ]);

  // Valid network ring across 3 switches (all marked redundancy: { id: 'foh-ring', kind: 'ring' }).
  const sw1 = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('31000000-0000-4000-8000-000000000001');
  const sw2 = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('31000000-0000-4000-8000-000000000002');
  const sw3 = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('31000000-0000-4000-8000-000000000003');
  sw1.name = 'SW1'; sw1.position = { x: 0, y: 1, z: 10 };
  sw2.name = 'SW2'; sw2.position = { x: -5, y: 1, z: 0 };
  sw3.name = 'SW3'; sw3.position = { x: 5, y: 1, z: 0 };

  // Invalid power loop across 2 power distros / boxes.
  const pwr1 = CABLE_DEVICE_PRESETS.find((p) => p.id === 'power_distro').create('32000000-0000-4000-8000-000000000001');
  const pwr2 = makeDevice('32000000-0000-4000-8000-000000000002', 'Stage Box', { x: 2, y: 1, z: -2 }, [
    { id: 'pwr-in', label: 'Power In', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in' },
    { id: 'pwr-thru', label: 'Power Thru', connector: 'powercon_true1_out', signal: 'power_ac_1p', direction: 'thru' },
  ]);

  const book = {
    devices: [consoleDev, adapter, xlr3Fixture, dupTarget1, dupTarget2, sw1, sw2, sw3, pwr1, pwr2],
    runs: [
      // Adapter bridge: console (xlr5_f) -> adapter (in-5p / out-3p) -> xlr3Fixture (xlr3_m).
      {
        id: '40000000-0000-4000-8000-000000000001',
        label: 'Console to Adapter',
        signal: 'dmx512',
        from: { target: `device:${consoleDev.id}`, portId: 'dmx-a' },
        to: { target: `device:${adapter.id}`, portId: 'in-5p' },
      },
      {
        id: '40000000-0000-4000-8000-000000000002',
        label: 'Adapter to 3-Pin Fixture',
        signal: 'dmx512',
        from: { target: `device:${adapter.id}`, portId: 'out-3p' },
        to: { target: `device:${xlr3Fixture.id}`, portId: 'dmx-in' },
      },
      // Duplicate attachment on console dmx-b.
      {
        id: '40000000-0000-4000-8000-000000000003',
        label: 'Dup A',
        signal: 'dmx512',
        from: { target: `device:${consoleDev.id}`, portId: 'dmx-b' },
        to: { target: `device:${dupTarget1.id}`, portId: 'in' },
      },
      {
        id: '40000000-0000-4000-8000-000000000004',
        label: 'Dup B',
        signal: 'dmx512',
        from: { target: `device:${consoleDev.id}`, portId: 'dmx-b' },
        to: { target: `device:${dupTarget2.id}`, portId: 'in' },
      },
      // Valid redundant network ring SW1 <-> SW2 <-> SW3 <-> SW1.
      {
        id: '41000000-0000-4000-8000-000000000001',
        label: 'Ring Leg 1',
        signal: 'sacn_artnet',
        from: { target: `device:${sw1.id}`, portId: 'eth-1' },
        to: { target: `device:${sw2.id}`, portId: 'eth-1' },
        redundancy: { id: 'foh-ring', kind: 'ring' },
      },
      {
        id: '41000000-0000-4000-8000-000000000002',
        label: 'Ring Leg 2',
        signal: 'sacn_artnet',
        from: { target: `device:${sw2.id}`, portId: 'eth-2' },
        to: { target: `device:${sw3.id}`, portId: 'eth-1' },
        redundancy: { id: 'foh-ring', kind: 'ring' },
      },
      {
        id: '41000000-0000-4000-8000-000000000003',
        label: 'Ring Leg 3',
        signal: 'sacn_artnet',
        from: { target: `device:${sw3.id}`, portId: 'eth-2' },
        to: { target: `device:${sw1.id}`, portId: 'eth-2' },
        redundancy: { id: 'foh-ring', kind: 'ring' },
      },
      // Invalid power loop: pwr1 out-1 -> pwr2 pwr-in, and pwr2 pwr-thru -> pwr1 out-2!
      {
        id: '42000000-0000-4000-8000-000000000001',
        label: 'Power Forward',
        signal: 'power_ac_1p',
        from: { target: `device:${pwr1.id}`, portId: 'out-1' },
        to: { target: `device:${pwr2.id}`, portId: 'pwr-in' },
      },
      {
        id: '42000000-0000-4000-8000-000000000002',
        label: 'Power Backfeed',
        signal: 'power_ac_1p',
        from: { target: `device:${pwr2.id}`, portId: 'pwr-thru' },
        to: { target: `device:${pwr1.id}`, portId: 'out-2' },
      },
    ],
  };

  const report = diagnoseCableBook(rig, undefined, book);
  const codes = new Set(report.diagnostics.map((d) => d.code));

  // Distinct outcomes verified:
  assert.equal(codes.has('COMPATIBLE_ADAPTER'), true);
  assert.equal(codes.has('CONNECTOR_MISMATCH'), false, 'adapter bridge must avoid connector mismatch');
  assert.equal(codes.has('DUPLICATE_PORT_ATTACHMENT'), true);
  assert.equal(codes.has('VALID_NETWORK_RING'), true);
  assert.equal(codes.has('UNMANAGED_NETWORK_LOOP'), false);
  assert.equal(codes.has('INVALID_POWER_LOOP'), true);

  const ringDiag = report.diagnostics.find((d) => d.code === 'VALID_NETWORK_RING');
  const pwrLoopDiag = report.diagnostics.find((d) => d.code === 'INVALID_POWER_LOOP');
  assert.equal(ringDiag.severity, 'info');
  assert.equal(pwrLoopDiag.severity, 'error');
});

test('G2 electrical warnings stay conditional on rated inputs, respect installation derating, and never mutate powerReport', async () => {
  let rig = structuredClone(RIG_TEMPLATES.club_stage);
  const stage = { format: 'stageforge-native-stage', version: 1, walls: [{ id: 'main-led' }], screenEvents: [] };
  const powerBefore = computePowerReport(rig, stage);

  // Unrated power box -> unrated target: MUST emit UNKNOWN_ELECTRICAL_RATING and ZERO overload/voltage-drop errors!
  const unratedSrc = makeDevice('50000000-0000-4000-8000-000000000001', 'Unrated Box', { x: 0, y: 0, z: 0 }, [
    { id: 'out', label: 'Out', connector: 'edison_5_20', signal: 'power_ac_1p', direction: 'out' },
  ]);
  const unratedDst = makeDevice('50000000-0000-4000-8000-000000000002', 'Unrated Load', { x: 50, y: 0, z: 0 }, [
    { id: 'in', label: 'In', connector: 'edison_5_20', signal: 'power_ac_1p', direction: 'in' },
  ]);

  // Rated 120V / 20A branch feeding an 1800 W load over 35 m of 16 AWG in conduit (derating 0.70 -> 14 A effective!):
  // Current = 1800 / (120 * 0.95) = 15.79 A > 14.0 A derated -> ELECTRICAL_OVERLOAD!
  // Voltage drop on 16 AWG (~1.31 mm²) over 36.5 m: 15.79 * 36.5 * (2 * 0.01724 / 1.31) ≈ 15.17 V (12.6% > 5%) -> VOLTAGE_DROP_EXCEEDED!
  const ratedSrc = makeDevice('50000000-0000-4000-8000-000000000003', 'Rated Distro', { x: 0, y: 1, z: 0 }, [
    {
      id: 'out-1',
      label: '20A Branch',
      connector: 'powercon_true1_out',
      signal: 'power_ac_1p',
      direction: 'out',
      electrical: { voltageV: 120, maxAmps: 20, phases: 1, continuousFactor: 0.8 },
    },
  ]);
  const ratedLoad = makeDevice('50000000-0000-4000-8000-000000000004', 'Heavy Load', { x: 35, y: 1, z: 0 }, [
    {
      id: 'in-1',
      label: 'Power In',
      connector: 'powercon_true1_in',
      signal: 'power_ac_1p',
      direction: 'in',
      electrical: { voltageV: 120, powerFactor: 0.95 },
    },
  ], { electrical: { loadWatts: 1800 } });

  const book = {
    devices: [unratedSrc, unratedDst, ratedSrc, ratedLoad],
    runs: [
      {
        id: '60000000-0000-4000-8000-000000000001',
        label: 'Unrated Run',
        signal: 'power_ac_1p',
        from: { target: `device:${unratedSrc.id}`, portId: 'out' },
        to: { target: `device:${unratedDst.id}`, portId: 'in' },
      },
      {
        id: '60000000-0000-4000-8000-000000000002',
        label: 'Rated Conduit Run',
        signal: 'power_ac_1p',
        from: { target: `device:${ratedSrc.id}`, portId: 'out-1' },
        to: { target: `device:${ratedLoad.id}`, portId: 'in-1' },
        gaugeAwg: 16,
        installation: 'conduit',
        slackM: 1.5,
      },
    ],
  };

  assert.ok(awgToCrossSectionMm2(12) > 3.2 && awgToCrossSectionMm2(12) < 3.4);
  const report = diagnoseCableBook(rig, stage, book);

  const unratedDiags = report.runs[0].diagnostics.map((d) => d.code);
  assert.ok(unratedDiags.includes('UNKNOWN_ELECTRICAL_RATING'));
  assert.equal(unratedDiags.includes('ELECTRICAL_OVERLOAD'), false);
  assert.equal(unratedDiags.includes('VOLTAGE_DROP_WARN'), false);
  assert.equal(unratedDiags.includes('VOLTAGE_DROP_EXCEEDED'), false);

  const ratedDiags = report.runs[1].diagnostics.map((d) => d.code);
  assert.equal(report.runs[1].electrical.deratingFactor, 0.7);
  assert.equal(report.runs[1].electrical.effectiveMaxAmps, 14);
  assert.ok(ratedDiags.includes('ELECTRICAL_OVERLOAD'));
  assert.ok(ratedDiags.includes('VOLTAGE_DROP_EXCEEDED'));

  // Same rated run in free_air (derating 1.0 -> 20 A effective, 16 A continuous) with 12 AWG (low drop) drops overload!
  const bookFreeAir = structuredClone(book);
  bookFreeAir.runs[1].installation = 'free_air';
  bookFreeAir.runs[1].gaugeAwg = 10;
  bookFreeAir.runs[1].lengthOverrideM = 5;
  const reportFreeAir = diagnoseCableBook(rig, stage, bookFreeAir);
  const freeDiags = reportFreeAir.runs[1].diagnostics.map((d) => d.code);
  assert.equal(freeDiags.includes('ELECTRICAL_OVERLOAD'), false);
  assert.equal(freeDiags.includes('VOLTAGE_DROP_EXCEEDED'), false);

  // v27 round-trip without schema bump & zero mutation of powerReport!
  const firstFixture = resolveCableBook(rig, stage).targets.find((t) => t.source === 'fixture');
  const ensured = ensureCableEndpointTarget(rig, stage, firstFixture);
  rig = ensured.rig;
  book.runs.push({
    id: mintCableUuid(),
    label: 'Fixture Feed',
    signal: 'power_ac_1p',
    from: { target: `device:${ratedSrc.id}`, portId: 'out-1' },
    to: { target: ensured.target, portId: 'power-in' },
  });
  const show = await makeShowFileAsync(
    rig, SHOW_CUES, INITIAL_SHOW_STATE, SHOW_CUES[0].id, undefined, undefined, undefined, stage,
    undefined, undefined, undefined, undefined, book,
  );
  assert.equal(show.version, 27);
  assert.deepEqual((await parseShowFileAsync(JSON.stringify(show))).cableBook, book);
  assert.deepEqual(computePowerReport(rig, stage), powerBefore);
});

test('G2 DMX opto-splitter isolates buffered outputs while detecting >32 fixture chains on a single bus', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  // Build 64 durable fixtures on the primary truss pod so 4x16 behind an opto-splitter totals 64 (> 32)
  // without overflowing any isolated 16-unit bus.
  const unitIds = [];
  for (let i = 0; i < 64; i++) {
    unitIds.push(`70000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`);
  }
  const baseGroup = rig.trussPods[0].fixtures[0];
  rig.trussPods = [{
    ...rig.trussPods[0],
    fixtures: [{
      ...baseGroup,
      count: 64,
      unitOverrides: unitIds.map((unitId, index) => ({ index, unitId })),
    }],
  }];
  rig.floorFx = [];

  const consoleDev = CABLE_DEVICE_PRESETS.find((p) => p.id === 'lighting_console').create('71000000-0000-4000-8000-000000000001');
  const splitter = CABLE_DEVICE_PRESETS.find((p) => p.id === 'dmx_splitter').create('71000000-0000-4000-8000-000000000002');
  const runs = [
    {
      id: '72000000-0000-4000-8000-000000000001',
      label: 'Console -> Splitter',
      signal: 'dmx512',
      from: { target: `device:${consoleDev.id}`, portId: 'dmx-a' },
      to: { target: `device:${splitter.id}`, portId: 'dmx-in' },
    },
  ];
  let runSeq = 2;
  const nextRunId = () => `72000000-0000-4000-8000-${String(runSeq++).padStart(12, '0')}`;
  // Wire 4 isolated outputs, 16 fixtures each (64 total!).
  for (let branch = 0; branch < 4; branch++) {
    const firstId = unitIds[branch * 16];
    runs.push({
      id: nextRunId(),
      label: `Splitter Out ${branch + 1}`,
      signal: 'dmx512',
      from: { target: `device:${splitter.id}`, portId: `out-${branch + 1}` },
      to: { target: `fixture:${firstId}`, portId: 'dmx-in' },
    });
    for (let j = 0; j < 15; j++) {
      const a = unitIds[branch * 16 + j];
      const b = unitIds[branch * 16 + j + 1];
      runs.push({
        id: nextRunId(),
        label: `Chain B${branch + 1}-${j + 1}`,
        signal: 'dmx512',
        from: { target: `fixture:${a}`, portId: 'dmx-thru' },
        to: { target: `fixture:${b}`, portId: 'dmx-in' },
      });
    }
  }

  const splitReport = diagnoseCableBook(rig, undefined, { devices: [consoleDev, splitter], runs });
  assert.equal(splitReport.resolved.summary.danglingEndpointCount, 0, 'all 64 fixtures must resolve cleanly');
  assert.equal(
    splitReport.diagnostics.some((d) => d.code === 'DMX_CHAIN_LOAD'),
    false,
    '4x16 fixtures behind an opto-splitter must NOT trigger DMX_CHAIN_LOAD',
  );

  // Now chain 34 fixtures directly on ONE isolated output (out-1) -> MUST emit DMX_CHAIN_LOAD on out-1 only!
  const overloadedRuns = [
    runs[0],
    {
      id: '73000000-0000-4000-8000-000000000001',
      label: 'Overloaded Out 1',
      signal: 'dmx512',
      from: { target: `device:${splitter.id}`, portId: 'out-1' },
      to: { target: `fixture:${unitIds[0]}`, portId: 'dmx-in' },
    },
  ];
  for (let i = 0; i < 33; i++) {
    overloadedRuns.push({
      id: `73000000-0000-4000-8000-${String(i + 2).padStart(12, '0')}`,
      label: `Daisy ${i + 1}`,
      signal: 'dmx512',
      from: { target: `fixture:${unitIds[i]}`, portId: 'dmx-thru' },
      to: { target: `fixture:${unitIds[i + 1]}`, portId: 'dmx-in' },
    });
  }
  const overloadedReport = diagnoseCableBook(rig, undefined, { devices: [consoleDev, splitter], runs: overloadedRuns });
  assert.equal(overloadedReport.resolved.summary.danglingEndpointCount, 0);
  const dmxLoadDiags = overloadedReport.diagnostics.filter((d) => d.code === 'DMX_CHAIN_LOAD');
  assert.equal(dmxLoadDiags.length, 1);
  assert.deepEqual(dmxLoadDiags[0].runIds, ['73000000-0000-4000-8000-000000000001']);
  assert.match(dmxLoadDiags[0].message, /34 fixtures/);
});

test('G2 partial unknown load, continuous caution, voltage drop warn, DMX loop, direction/signal/length/self-loop/missing-stock, and shared-edge rings', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);

  // Partial unknown load: distro (120V / 20A) -> 1500W known load -> unknown load.
  // 1500 / (120 * 0.95) = 13.16 A (below 16A continuous), but MUST still emit UNKNOWN_ELECTRICAL_RATING ('load watts (partial)')!
  const distro = makeDevice('80000000-0000-4000-8000-000000000001', 'Distro', { x: 0, y: 1, z: 0 }, [
    { id: 'out-1', label: 'Out 1', connector: 'powercon_true1_out', signal: 'power_ac_1p', direction: 'out', electrical: { voltageV: 120, maxAmps: 20, phases: 1, continuousFactor: 0.8 } },
    { id: 'out-2', label: 'Out 2', connector: 'powercon_true1_out', signal: 'power_ac_1p', direction: 'out', electrical: { voltageV: 120, maxAmps: 20, phases: 1, continuousFactor: 0.8 } },
    { id: 'dmx-out', label: 'DMX Out', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' },
    { id: 'dmx-in', label: 'DMX In', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
  ]);
  const knownLoad = makeDevice('80000000-0000-4000-8000-000000000002', 'Known 1500W', { x: 5, y: 1, z: 0 }, [
    { id: 'in', label: 'In', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in', electrical: { voltageV: 120, powerFactor: 0.95 } },
    { id: 'thru', label: 'Thru', connector: 'powercon_true1_out', signal: 'power_ac_1p', direction: 'thru' },
  ], { electrical: { loadWatts: 1500 } });
  const unknownLoad = makeDevice('80000000-0000-4000-8000-000000000003', 'Unknown Load', { x: 8, y: 1, z: 0 }, [
    { id: 'in', label: 'In', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in' },
  ]);
  // Continuous caution + voltage drop warn (3-5%): 2000W on 120V/20A -> 17.54 A (> 16A 80% continuous, < 20A max!).
  // Over 18 m + 1.5 m slack = 19.5 m of 14 AWG (~2.08 mm²): drop = 17.54 * 19.5 * (2 * 0.01724 / 2.081) ≈ 5.66 V = 4.72% (between 3% warn and 5% fail!).
  const cautionLoad = makeDevice('80000000-0000-4000-8000-000000000004', 'Caution 2000W', { x: 18, y: 1, z: 0 }, [
    { id: 'in', label: 'In', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in', electrical: { voltageV: 120, powerFactor: 0.95 } },
  ], { electrical: { loadWatts: 2000 } });

  // DMX loop devices + direction/signal/self-loop/missing-stock/run-length-limit tests.
  const dmxBox = makeDevice('80000000-0000-4000-8000-000000000005', 'DMX Box', { x: 25, y: 1, z: 0 }, [
    { id: 'in', label: 'In', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
    { id: 'thru', label: 'Thru', connector: 'xlr5_f', signal: 'dmx512', direction: 'thru' },
    { id: 'in2', label: 'In 2', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
    { id: 'hdmi-out', label: 'HDMI Out', connector: 'hdmi', signal: 'video_hdmi', direction: 'out' },
    { id: 'hdmi-in', label: 'HDMI In', connector: 'hdmi', signal: 'video_hdmi', direction: 'in' },
  ]);

  const book = {
    devices: [distro, knownLoad, unknownLoad, cautionLoad, dmxBox],
    stockTables: [{ id: 'bad-table', name: 'Bad Table', lengthsM: [Number.NaN, -5, 10] }],
    runs: [
      // Partial unknown load chain: distro -> knownLoad -> unknownLoad.
      {
        id: '81000000-0000-4000-8000-000000000001',
        label: 'Partial Load Feed',
        signal: 'power_ac_1p',
        from: { target: `device:${distro.id}`, portId: 'out-1' },
        to: { target: `device:${knownLoad.id}`, portId: 'in' },
        gaugeAwg: 12,
      },
      {
        id: '81000000-0000-4000-8000-000000000002',
        label: 'Unknown Tail',
        signal: 'power_ac_1p',
        from: { target: `device:${knownLoad.id}`, portId: 'thru' },
        to: { target: `device:${unknownLoad.id}`, portId: 'in' },
        gaugeAwg: 12,
      },
      // Continuous caution + voltage drop warn.
      {
        id: '81000000-0000-4000-8000-000000000003',
        label: 'Caution Branch',
        signal: 'power_ac_1p',
        from: { target: `device:${distro.id}`, portId: 'out-2' },
        to: { target: `device:${cautionLoad.id}`, portId: 'in' },
        gaugeAwg: 14,
        slackM: 1.5,
      },
      // Invalid DMX loop (distro -> dmxBox -> distro).
      {
        id: '81000000-0000-4000-8000-000000000004',
        label: 'DMX Forward',
        signal: 'dmx512',
        from: { target: `device:${distro.id}`, portId: 'dmx-out' },
        to: { target: `device:${dmxBox.id}`, portId: 'in' },
      },
      {
        id: '81000000-0000-4000-8000-000000000005',
        label: 'DMX Return Loop',
        signal: 'dmx512',
        from: { target: `device:${dmxBox.id}`, portId: 'thru' },
        to: { target: `device:${distro.id}`, portId: 'dmx-in' },
      },
      // Direction conflict (in -> in) + signal mismatch (audio_line on dmx512 ports) + missing stock table.
      {
        id: '81000000-0000-4000-8000-000000000006',
        label: 'Conflict Run',
        signal: 'audio_line',
        from: { target: `device:${distro.id}`, portId: 'dmx-in' },
        to: { target: `device:${dmxBox.id}`, portId: 'in2' },
        stockTableId: 'nonexistent-table',
      },
      // Passive HDMI run > 15 m (RUN_LENGTH_LIMIT) + same-port self-loop.
      {
        id: '81000000-0000-4000-8000-000000000007',
        label: 'Long HDMI',
        signal: 'video_hdmi',
        from: { target: `device:${dmxBox.id}`, portId: 'hdmi-out' },
        to: { target: `device:${dmxBox.id}`, portId: 'hdmi-in' },
        lengthOverrideM: 20,
      },
      {
        id: '81000000-0000-4000-8000-000000000008',
        label: 'Self Port Loop',
        signal: 'video_hdmi',
        from: { target: `device:${dmxBox.id}`, portId: 'hdmi-out' },
        to: { target: `device:${dmxBox.id}`, portId: 'hdmi-out' },
      },
      // Unpositioned run against a table with invalid entries must filter cleanly.
      {
        id: '81000000-0000-4000-8000-000000000009',
        label: 'Unpositioned Bad Table',
        signal: 'dmx512',
        stockTableId: 'bad-table',
      },
    ],
  };

  const report = diagnoseCableBook(rig, undefined, book);
  assert.equal(report.runs[0].electrical.hasUnknownDownstreamLoad, true);
  assert.ok(report.runs[0].electrical.missingRatings.includes('load watts (partial)'));
  assert.ok(report.runs[0].diagnostics.some((d) => d.code === 'UNKNOWN_ELECTRICAL_RATING'));

  const cautionCodes = report.runs[2].diagnostics.map((d) => d.code);
  assert.ok(cautionCodes.includes('ELECTRICAL_CONTINUOUS_CAUTION'));
  assert.equal(cautionCodes.includes('ELECTRICAL_OVERLOAD'), false);
  assert.ok(cautionCodes.includes('VOLTAGE_DROP_WARN'));
  assert.equal(cautionCodes.includes('VOLTAGE_DROP_EXCEEDED'), false);

  assert.ok(report.diagnostics.some((d) => d.code === 'INVALID_DMX_LOOP'));
  const conflictCodes = report.runs[5].diagnostics.map((d) => d.code);
  assert.ok(conflictCodes.includes('DIRECTION_CONFLICT'));
  assert.ok(conflictCodes.includes('SIGNAL_MISMATCH'));
  assert.ok(conflictCodes.includes('MISSING_STOCK_TABLE'));
  assert.ok(report.runs[6].diagnostics.some((d) => d.code === 'RUN_LENGTH_LIMIT'));
  assert.ok(report.runs[7].diagnostics.some((d) => d.code === 'SELF_LOOP_SAME_PORT'));
  assert.equal(report.runs[8].length.longestStockM, 10);

  // Shared-edge managed network rings (order-independent across run ordering!).
  const swA = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('82000000-0000-4000-8000-000000000001');
  const swB = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('82000000-0000-4000-8000-000000000002');
  const swC = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('82000000-0000-4000-8000-000000000003');
  const swD = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('82000000-0000-4000-8000-000000000004');
  const sharedRingRuns = [
    { id: '83000000-0000-4000-8000-000000000001', signal: 'sacn_artnet', from: { target: `device:${swA.id}`, portId: 'eth-1' }, to: { target: `device:${swB.id}`, portId: 'eth-1' }, redundancy: { id: 'ring-1', kind: 'ring' } },
    { id: '83000000-0000-4000-8000-000000000002', signal: 'sacn_artnet', from: { target: `device:${swB.id}`, portId: 'eth-2' }, to: { target: `device:${swC.id}`, portId: 'eth-1' }, redundancy: { id: 'ring-1', kind: 'ring' } },
    { id: '83000000-0000-4000-8000-000000000003', signal: 'sacn_artnet', from: { target: `device:${swC.id}`, portId: 'eth-2' }, to: { target: `device:${swA.id}`, portId: 'eth-2' }, redundancy: { id: 'ring-1', kind: 'ring' } },
    { id: '83000000-0000-4000-8000-000000000004', signal: 'sacn_artnet', from: { target: `device:${swC.id}`, portId: 'eth-3' }, to: { target: `device:${swD.id}`, portId: 'eth-1' }, redundancy: { id: 'ring-2', kind: 'ring' } },
    { id: '83000000-0000-4000-8000-000000000005', signal: 'sacn_artnet', from: { target: `device:${swD.id}`, portId: 'eth-2' }, to: { target: `device:${swB.id}`, portId: 'eth-3' }, redundancy: { id: 'ring-2', kind: 'ring' } },
  ];
  for (const ordered of [sharedRingRuns, [...sharedRingRuns].reverse()]) {
    const ringReport = diagnoseCableBook(rig, undefined, { devices: [swA, swB, swC, swD], runs: ordered });
    assert.ok(ringReport.diagnostics.some((d) => d.code === 'VALID_NETWORK_RING'));
    assert.equal(ringReport.diagnostics.some((d) => d.code === 'UNMANAGED_NETWORK_LOOP'), false);
  }
});

test('G2 2,000-run power daisy chain diagnoses in linear time (< 500 ms)', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const count = 2000;
  const devices = [];
  const runs = [];
  for (let i = 0; i <= count; i++) {
    devices.push(makeDevice(
      `90000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      `Node ${i}`,
      { x: i * 0.5, y: 1, z: 0 },
      [
        { id: 'in', label: 'In', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in', electrical: { voltageV: 120, maxAmps: 20, phases: 1 } },
        { id: 'out', label: 'Out', connector: 'powercon_true1_out', signal: 'power_ac_1p', direction: 'thru', electrical: { voltageV: 120, maxAmps: 20, phases: 1 } },
      ],
      { electrical: { loadWatts: 10 } },
    ));
  }
  for (let i = 0; i < count; i++) {
    runs.push({
      id: `91000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      signal: 'power_ac_1p',
      from: { target: `device:${devices[i].id}`, portId: 'out' },
      to: { target: `device:${devices[i + 1].id}`, portId: 'in' },
      gaugeAwg: 12,
    });
  }

  const start = performance.now();
  const report = diagnoseCableBook(rig, undefined, { devices, runs });
  const elapsedMs = performance.now() - start;

  assert.equal(report.runs.length, count);
  // First run feeds all 2,000 downstream nodes × 10 W = 20,000 W; last run feeds 1 node × 10 W = 10 W.
  assert.equal(report.runs[0].electrical.downstreamWatts, 20000);
  assert.equal(report.runs[count - 1].electrical.downstreamWatts, 10);
  assert.ok(elapsedMs < 500, `Expected 2,000-run chain to diagnose in < 500 ms, got ${elapsedMs.toFixed(1)} ms`);
});

test('Wave J Opus review regressions: schema guard (64 tables/profiles + control chars), MVR UUID preservation, Socapex per-circuit load, preset port watts, and trimmed ring IDs', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);

  // M1: sanitizeCableText collapses tabs/newlines cleanly; cableBookSizeError rejects control chars and >64 tables/profiles.
  assert.equal(sanitizeCableText('DMX 101\tFOH\nMain', 120), 'DMX 101 FOH Main');
  assert.match(
    cableBookSizeError({
      devices: [],
      runs: [{ id: '92000000-0000-4000-8000-000000000001', label: 'DMX\t101', signal: 'dmx512' }],
    }) ?? '',
    /control characters/i,
  );
  const tooManyTables = Array.from({ length: 65 }, (_, i) => ({ id: `t-${i}`, name: `T${i}`, lengthsM: [5] }));
  assert.match(cableBookSizeError({ devices: [], runs: [], stockTables: tooManyTables }) ?? '', /64 custom stock tables/);
  const tooManyProfiles = Array.from({ length: 65 }, (_, i) => ({ id: `p-${i}`, name: `P${i}` }));
  assert.match(cableBookSizeError({ devices: [], runs: [], profiles: tooManyProfiles }) ?? '', /64 custom rule profiles/);

  // M2: Attaching a cable to an ordinal fixture preserves its stored MVR UUID when legacyFixtureUuids is passed.
  const firstFixture = resolveCableBook(rig).targets.find((t) => t.source === 'fixture');
  const legacyKey = fixtureInterchangeKey(
    firstFixture.fixture.patch.scope,
    firstFixture.fixture.group.id,
    firstFixture.fixture.index,
  );
  const savedMvrUuid = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';
  const ensured = ensureCableEndpointTarget(rig, undefined, firstFixture, { [legacyKey]: savedMvrUuid });
  assert.equal(ensured.target, `fixture:${savedMvrUuid}`);

  // M3: Socapex 6-way trunk with 6x 1,200 W balanced outputs = ~10.5 A per circuit (NO false overload!),
  // while overloading circuit 3 to 2,400 W (~21.1 A > 20 A) DOES trigger ELECTRICAL_OVERLOAD.
  const distro = CABLE_DEVICE_PRESETS.find((p) => p.id === 'power_distro').create('93000000-0000-4000-8000-000000000001');
  const breakout = CABLE_DEVICE_PRESETS.find((p) => p.id === 'fanout_socapex_6way').create('93000000-0000-4000-8000-000000000002');
  breakout.position = { x: 4, y: 1, z: -3 };
  const cktLoads = Array.from({ length: 6 }, (_, i) =>
    makeDevice(
      `93000000-0000-4000-8000-00000000010${i + 1}`,
      `Fixture C${i + 1}`,
      { x: 6 + i, y: 1, z: -3 },
      [{ id: 'in', label: 'In', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in' }],
      { electrical: { loadWatts: 1200 } },
    ),
  );
  const socaRuns = [
    {
      id: '94000000-0000-4000-8000-000000000001',
      label: 'Socapex Trunk',
      signal: 'power_ac_1p',
      from: { target: `device:${distro.id}`, portId: 'soca-1' },
      to: { target: `device:${breakout.id}`, portId: 'soca-in' },
      gaugeAwg: 12,
    },
    ...cktLoads.map((dev, i) => ({
      id: `94000000-0000-4000-8000-00000000010${i + 1}`,
      label: `Breakout C${i + 1}`,
      signal: 'power_ac_1p',
      from: { target: `device:${breakout.id}`, portId: `ckt-${i + 1}` },
      to: { target: `device:${dev.id}`, portId: 'in' },
      gaugeAwg: 12,
    })),
  ];
  const socaBalanced = diagnoseCableBook(rig, undefined, { devices: [distro, breakout, ...cktLoads], runs: socaRuns });
  assert.equal(socaBalanced.runs[0].electrical.downstreamWatts, 7200);
  assert.ok(socaBalanced.runs[0].electrical.estimatedAmps > 10 && socaBalanced.runs[0].electrical.estimatedAmps < 11);
  assert.equal(socaBalanced.runs[0].diagnostics.some((d) => d.code === 'ELECTRICAL_OVERLOAD'), false);

  const socaOverloadedLoads = structuredClone(cktLoads);
  socaOverloadedLoads[2].electrical.loadWatts = 2400;
  const socaOverloaded = diagnoseCableBook(rig, undefined, {
    devices: [distro, breakout, ...socaOverloadedLoads],
    runs: socaRuns,
  });
  assert.ok(socaOverloaded.runs[0].diagnostics.some((d) => d.code === 'ELECTRICAL_OVERLOAD'));

  // L2: Preset console (180 W) and opto-splitter (15 W) surface their input-port loadWatts.
  const consoleDev = CABLE_DEVICE_PRESETS.find((p) => p.id === 'lighting_console').create('95000000-0000-4000-8000-000000000001');
  const splitterDev = CABLE_DEVICE_PRESETS.find((p) => p.id === 'dmx_splitter').create('95000000-0000-4000-8000-000000000002');
  const presetResolved = resolveCableBook(rig, undefined, { devices: [consoleDev, splitterDev], runs: [] });
  assert.equal(presetResolved.targetByKey.get(`device:${consoleDev.id}`).watts, 180);
  assert.equal(presetResolved.targetByKey.get(`device:${splitterDev.id}`).watts, 15);

  // Sonnet L2: Ring IDs with trailing whitespace still match cleanly.
  const sw1 = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('96000000-0000-4000-8000-000000000001');
  const sw2 = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('96000000-0000-4000-8000-000000000002');
  const sw3 = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('96000000-0000-4000-8000-000000000003');
  const sw4 = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('96000000-0000-4000-8000-000000000004');
  const trimmedRingReport = diagnoseCableBook(rig, undefined, {
    devices: [sw1, sw2, sw3, sw4],
    runs: [
      { id: '97000000-0000-4000-8000-000000000001', signal: 'sacn_artnet', from: { target: `device:${sw1.id}`, portId: 'eth-1' }, to: { target: `device:${sw2.id}`, portId: 'eth-1' }, redundancy: { id: 'ring-a ', kind: 'ring' } },
      { id: '97000000-0000-4000-8000-000000000002', signal: 'sacn_artnet', from: { target: `device:${sw2.id}`, portId: 'eth-2' }, to: { target: `device:${sw3.id}`, portId: 'eth-1' }, redundancy: { id: 'ring-a', kind: 'ring' } },
      { id: '97000000-0000-4000-8000-000000000003', signal: 'sacn_artnet', from: { target: `device:${sw3.id}`, portId: 'eth-2' }, to: { target: `device:${sw1.id}`, portId: 'eth-2' }, redundancy: { id: ' ring-a', kind: 'ring' } },
      { id: '97000000-0000-4000-8000-000000000004', signal: 'sacn_artnet', from: { target: `device:${sw3.id}`, portId: 'eth-3' }, to: { target: `device:${sw4.id}`, portId: 'eth-1' }, redundancy: { id: 'ring-b', kind: 'ring' } },
      { id: '97000000-0000-4000-8000-000000000005', signal: 'sacn_artnet', from: { target: `device:${sw4.id}`, portId: 'eth-2' }, to: { target: `device:${sw2.id}`, portId: 'eth-3' }, redundancy: { id: 'ring-b', kind: 'ring' } },
    ],
  });
  assert.ok(trimmedRingReport.diagnostics.some((d) => d.code === 'VALID_NETWORK_RING'));
  assert.equal(trimmedRingReport.diagnostics.some((d) => d.code === 'UNMANAGED_NETWORK_LOOP'), false);
});

test('QA C1 compatible-adapter verdict is suppressed for broken, disconnected and conflicting runs but kept for a valid pair', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const id = (n) => `30000000-0000-4000-8000-00000000010${n}`;
  const preset = (p, n) => CABLE_DEVICE_PRESETS.find((x) => x.id === p).create(id(n));
  const fixture = makeDevice(id(3), '3-Pin Mover', { x: 0, y: 5, z: 0 }, [
    { id: 'dmx-in', label: 'DMX 3-pin In', connector: 'xlr3_m', signal: 'dmx512', direction: 'in' },
  ]);
  const end = (n, portId) => ({ target: `device:${id(n)}`, portId });
  const codesFor = (devices, runs) => {
    const report = diagnoseCableBook(rig, undefined, { devices, runs });
    return report.diagnostics.map((d) => d.code);
  };
  const run = (n, from, to) => ({ id: id(n + 4), label: `r${n}`, signal: 'dmx512', from, to });

  // broken: console -> adapter -> second console (direction + connector conflict)
  const broken = codesFor(
    [preset('lighting_console', 1), preset('adapter_xlr5_xlr3', 2), preset('lighting_console', 3)],
    [run(1, end(1, 'dmx-a'), end(2, 'in-5p')), run(2, end(2, 'out-3p'), end(3, 'dmx-a'))],
  );
  assert.ok(broken.includes('DIRECTION_CONFLICT') || broken.includes('CONNECTOR_MISMATCH'));
  assert.ok(!broken.includes('COMPATIBLE_ADAPTER'), broken.join(' '));

  // disconnected: second run has no far endpoint
  const disconnected = codesFor(
    [preset('lighting_console', 1), preset('adapter_xlr5_xlr3', 2), fixture],
    [run(1, end(1, 'dmx-a'), end(2, 'in-5p')), run(2, end(2, 'out-3p'), undefined)],
  );
  assert.ok(!disconnected.includes('COMPATIBLE_ADAPTER'), disconnected.join(' '));

  // dangling: second run points at a missing device
  const dangling = codesFor(
    [preset('lighting_console', 1), preset('adapter_xlr5_xlr3', 2), fixture],
    [run(1, end(1, 'dmx-a'), end(2, 'in-5p')), run(2, end(2, 'out-3p'), end(9, 'dmx-in'))],
  );
  assert.ok(!dangling.includes('COMPATIBLE_ADAPTER'), dangling.join(' '));

  // valid pair still reports the verified bridge
  const valid = codesFor(
    [preset('lighting_console', 1), preset('adapter_xlr5_xlr3', 2), fixture],
    [run(1, end(1, 'dmx-a'), end(2, 'in-5p')), run(2, end(2, 'out-3p'), end(3, 'dmx-in'))],
  );
  assert.ok(valid.includes('COMPATIBLE_ADAPTER'), valid.join(' '));
});
