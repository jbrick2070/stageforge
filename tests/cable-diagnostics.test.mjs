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
  ensureCableEndpointTarget,
  mintCableUuid,
  resolveCableBook,
} = await compiler.ssrLoadModule('/src/data/cableBook.ts');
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

  // 4) Single-end drop (dropFrom present, dropTo absent): auto vertical drop applies ONLY at absent `to` end!
  //    Horizontal 10.0 m + manualFrom 2.0 m + autoTo 5.0 m = 17.0 m geometric.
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

  const book = {
    devices: [devA, devB],
    runs: [runWaypoints, runAutoDrop, runBothDrops, runOneDrop],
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
  assert.equal(est4.autoDropToM, 5);
  assert.equal(est4.geometricLengthM, 17);
  assert.equal(est4.requiredLengthM, 17);
  assert.equal(est4.rentalPullLengthM, 25);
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
