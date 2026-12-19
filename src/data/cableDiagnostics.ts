/**
 * G2 Cable Book route-length estimator and advisory diagnostics engine.
 *
 * Kept strictly lazy so zero bytes enter `index.html` or `xr-show.html` static startup closures.
 * Computes:
 *   1. Metric waypoint polyline (3D Euclidean when waypoints exist; plan + vertical otherwise)
 *   2. Automatic vertical drop ONLY where absent (per-end drops respected without double-counting)
 *   3. Slack applied ONCE (run override -> book settings default -> 1.5 m)
 *   4. Stock-length rounding distinguishing geometric length, slack, required length, and rental pull length
 *   5. Advisory diagnostics: empty stock table, exceeds longest stock, compatible adapter verification,
 *      duplicate port attachment, valid redundant network ring vs invalid power/DMX loop, signal/connector/
 *      direction checks, and conditional electrical ampacity / installation-derating / voltage-drop warnings
 *      that stay silent and report `UNKNOWN_ELECTRICAL_RATING` whenever rated inputs are missing.
 */

import type {
  CableBookDocument,
  CableConnector,
  CableDevice,
  CableInstallation,
  CablePoint3D,
  CablePort,
  CableRuleProfile,
  CableRun,
  CableSignal,
  CableStockTable,
} from '../types/cableBookTypes';
import type { RigConfig } from '../types/show';
import type { NativeStage } from './showFile';
import {
  cableDeviceTargetKey,
  resolveCableBook,
  type ResolvedCableBook,
  type ResolvedCableEndpointConnected,
  type ResolvedCableRun,
  type ResolvedCableTarget,
} from './cableBook';

export const CABLE_DIAGNOSTICS_SENTINEL = 'stageforge.cableDiagnostics.v1';
export const DEFAULT_SLACK_M = 1.5;

/** Standard metric copper resistivity at ~20°C (ohm·mm²/m). */
const COPPER_RESISTIVITY_OHM_MM2_PER_M = 0.01724;
const SQRT3 = Math.sqrt(3);

export const DEFAULT_INSTALLATION_DERATING: Readonly<Record<CableInstallation, number>> = {
  free_air: 1.0,
  truss_loom: 0.85,
  bundled: 0.8,
  floor_ramp: 0.75,
  conduit: 0.7,
};

export const CABLE_INSTALLATION_LABELS: Readonly<Record<CableInstallation, string>> = {
  free_air: 'Free air (1.00×)',
  truss_loom: 'Truss loom (0.85×)',
  bundled: 'Bundled (0.80×)',
  floor_ramp: 'Floor ramp (0.75×)',
  conduit: 'Conduit / raceway (0.70×)',
};

export const CABLE_INSTALLATION_OPTIONS: readonly CableInstallation[] = [
  'free_air',
  'truss_loom',
  'bundled',
  'floor_ramp',
  'conduit',
];

export const BUILTIN_STOCK_TABLES: readonly CableStockTable[] = [
  { id: 'builtin-dmx', name: 'Built-in DMX Stock (m)', signal: 'dmx512', lengthsM: [1.5, 3, 5, 10, 15, 25, 30, 50] },
  { id: 'builtin-power', name: 'Built-in Power Stock (m)', signal: 'power_ac_1p', lengthsM: [1.5, 3, 5, 10, 15, 25, 30, 50] },
  { id: 'builtin-network', name: 'Built-in Network Stock (m)', signal: 'sacn_artnet', lengthsM: [1, 2, 3, 5, 10, 15, 25, 30, 50, 75, 100] },
  { id: 'builtin-video', name: 'Built-in Video Stock (m)', signal: 'video_sdi', lengthsM: [1, 2, 3, 5, 10, 15, 25, 30, 50, 75] },
  { id: 'builtin-audio', name: 'Built-in Audio Stock (m)', signal: 'audio_speaker', lengthsM: [1.5, 3, 5, 10, 15, 25, 30, 50] },
  { id: 'builtin-generic', name: 'Built-in Standard Stock (m)', lengthsM: [1.5, 3, 5, 10, 15, 25, 30, 50] },
];

export const BUILTIN_RULE_PROFILES: readonly CableRuleProfile[] = [
  {
    id: 'builtin-dmx512',
    name: 'Built-in DMX512 / RDM (EIA-485)',
    signal: 'dmx512',
    maxRunLengthM: 300,
    maxDmxFixturesPerRun: 32,
    allowNetworkRing: false,
    notes: 'EIA-485 32 unit-load / 300 m cable advisory guidance',
  },
  {
    id: 'builtin-network',
    name: 'Built-in Copper Ethernet / sACN',
    signal: 'sacn_artnet',
    maxRunLengthM: 100,
    allowNetworkRing: true,
    notes: 'IEEE 802.3 100 m Cat6 channel guidance; RSTP/managed rings allowed when marked',
  },
  {
    id: 'builtin-power',
    name: 'Built-in AC Power Branch',
    signal: 'power_ac_1p',
    maxVoltageDropWarnPct: 3,
    maxVoltageDropFailPct: 5,
    maxLoadUtilization: 0.8,
    allowNetworkRing: false,
    installationDerating: { ...DEFAULT_INSTALLATION_DERATING },
    notes: '3% warn / 5% fail voltage drop and 80% continuous load guidance',
  },
  {
    id: 'builtin-sdi',
    name: 'Built-in 3G-SDI Video',
    signal: 'video_sdi',
    maxRunLengthM: 100,
    allowNetworkRing: false,
  },
  {
    id: 'builtin-hdmi',
    name: 'Built-in Passive HDMI',
    signal: 'video_hdmi',
    maxRunLengthM: 15,
    allowNetworkRing: false,
  },
  {
    id: 'builtin-fiber',
    name: 'Built-in Fiber Optic',
    signal: 'video_fiber',
    maxRunLengthM: 1000,
    allowNetworkRing: true,
  },
  {
    id: 'builtin-speaker',
    name: 'Built-in Speaker Cable',
    signal: 'audio_speaker',
    maxRunLengthM: 50,
    allowNetworkRing: false,
  },
];

export type StockRoundingStatus =
  | 'rounded'
  | 'unpositioned'
  | 'empty-stock-table'
  | 'missing-stock-table'
  | 'exceeds-longest-stock';

export interface RunLengthEstimate {
  /** Whether computed from positions, an explicit override, or unavailable. */
  source: 'computed' | 'override' | 'unpositioned';
  /** Pure polyline distance (3D with waypoints, horizontal plan with drops/auto-drop, or 3D direct if autoVerticalDrop=false). */
  polylineLengthM: number | null;
  manualDropFromM: number;
  manualDropToM: number;
  autoDropFromM: number;
  autoDropToM: number;
  /** Geometric route length including drops, BEFORE slack. */
  geometricLengthM: number | null;
  /** Slack applied ONCE (never per-waypoint). */
  slackM: number;
  /** Geometric + slack, BEFORE stock rounding. */
  requiredLengthM: number | null;
  /** Rounded rental pull length from the resolved stock table, or null when unpositioned / empty / exceeded. */
  rentalPullLengthM: number | null;
  stockStatus: StockRoundingStatus;
  stockTableId: string | null;
  stockTableName: string | null;
  longestStockM: number | null;
}

export interface RunElectricalSummary {
  isPowerSignal: boolean;
  downstreamWatts: number;
  hasUnknownDownstreamLoad: boolean;
  voltageV: number | null;
  phases: 1 | 3 | null;
  powerFactor: number | null;
  estimatedAmps: number | null;
  ratedMaxAmps: number | null;
  installation: CableInstallation;
  deratingFactor: number;
  effectiveMaxAmps: number | null;
  continuousFactor: number | null;
  utilizationPct: number | null;
  voltageDropV: number | null;
  voltageDropPct: number | null;
  missingRatings: string[];
}

export type CableDiagnosticSeverity = 'error' | 'warn' | 'info';

export type CableDiagnosticCode =
  | 'DANGLING_TARGET'
  | 'DANGLING_PORT'
  | 'OPEN_ENDPOINT'
  | 'SELF_LOOP_SAME_PORT'
  | 'DUPLICATE_PORT_ATTACHMENT'
  | 'SIGNAL_MISMATCH'
  | 'DIRECTION_CONFLICT'
  | 'CONNECTOR_MISMATCH'
  | 'COMPATIBLE_ADAPTER'
  | 'EMPTY_STOCK_TABLE'
  | 'MISSING_STOCK_TABLE'
  | 'EXCEEDS_LONGEST_STOCK'
  | 'RUN_LENGTH_LIMIT'
  | 'VALID_NETWORK_RING'
  | 'UNMANAGED_NETWORK_LOOP'
  | 'INVALID_POWER_LOOP'
  | 'INVALID_DMX_LOOP'
  | 'DMX_CHAIN_LOAD'
  | 'ELECTRICAL_OVERLOAD'
  | 'ELECTRICAL_CONTINUOUS_CAUTION'
  | 'VOLTAGE_DROP_WARN'
  | 'VOLTAGE_DROP_EXCEEDED'
  | 'UNKNOWN_ELECTRICAL_RATING';

export interface CableDiagnostic {
  code: CableDiagnosticCode;
  severity: CableDiagnosticSeverity;
  message: string;
  runIds: string[];
  targetKeys: string[];
}

export interface DiagnosedCableRun {
  resolved: ResolvedCableRun;
  length: RunLengthEstimate;
  electrical: RunElectricalSummary;
  profile: CableRuleProfile | null;
  diagnostics: CableDiagnostic[];
}

export interface CableBookDiagnosticsReport {
  resolved: ResolvedCableBook;
  runs: DiagnosedCableRun[];
  diagnostics: CableDiagnostic[];
  totals: {
    geometricLengthM: number;
    slackLengthM: number;
    requiredLengthM: number;
    rentalPullLengthM: number;
    positionedRunCount: number;
    roundedRunCount: number;
    errorCount: number;
    warnCount: number;
    infoCount: number;
  };
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

function dist3(a: CablePoint3D, b: CablePoint3D): number {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
}

function dist2XZ(a: CablePoint3D, b: CablePoint3D): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

export function isPowerSignal(signal: CableSignal): boolean {
  return signal === 'power_ac_1p' || signal === 'power_ac_3p' || signal === 'power_dc';
}

export function isNetworkSignal(signal: CableSignal): boolean {
  return signal === 'sacn_artnet' || signal === 'ethernet_control' || signal === 'audio_aes_dante';
}

export function isDmxSignal(signal: CableSignal): boolean {
  return signal === 'dmx512' || signal === 'rdm';
}

function signalFamily(signal: CableSignal): string {
  if (isDmxSignal(signal)) return 'dmx';
  if (isNetworkSignal(signal)) return 'network';
  if (signal === 'power_ac_1p') return 'power_ac_1p';
  if (signal === 'power_ac_3p') return 'power_ac_3p';
  if (signal === 'power_dc') return 'power_dc';
  if (signal === 'audio_line' || signal === 'audio_mic') return 'audio_analog';
  if (signal === 'audio_speaker') return 'audio_speaker';
  return signal;
}

function signalsCompatible(a: CableSignal, b: CableSignal): boolean {
  if (a === b) return true;
  if (a === 'other' || b === 'other') return true;
  return signalFamily(a) === signalFamily(b);
}

/** Connector mating groups (identical physical mating interface, ignoring male/female gender). */
function connectorFamily(connector: CableConnector): string {
  switch (connector) {
    case 'xlr3_m':
    case 'xlr3_f':
      return 'xlr3';
    case 'xlr4_m':
    case 'xlr4_f':
      return 'xlr4';
    case 'xlr5_m':
    case 'xlr5_f':
      return 'xlr5';
    case 'powercon_true1_in':
    case 'powercon_true1_out':
      return 'powercon_true1';
    case 'powercon_blue':
    case 'powercon_grey':
      return 'powercon_classic';
    case 'edison_5_15':
    case 'edison_5_20':
      return 'edison';
    default:
      return connector;
  }
}

function connectorsCompatible(a: CableConnector, b: CableConnector): boolean {
  if (a === 'other' || b === 'other') return true;
  return connectorFamily(a) === connectorFamily(b);
}

function directionsCompatible(fromDir: CablePort['direction'], toDir: CablePort['direction']): boolean {
  if (fromDir === 'bidir' || toDir === 'bidir') return true;
  if (fromDir === 'out' && (toDir === 'in' || toDir === 'thru')) return true;
  if (fromDir === 'thru' && (toDir === 'in' || toDir === 'thru')) return true;
  if (fromDir === 'in' && (toDir === 'out' || toDir === 'thru')) return true;
  return false;
}

/** Approximate copper cross-section (mm²) from AWG gauge: A = 0.012668 * 92^((36 - AWG)/19.5). */
export function awgToCrossSectionMm2(awg: number): number {
  return 0.012668 * Math.pow(92, (36 - awg) / 19.5);
}

/** Round-trip copper voltage drop per Amp-metre (V / (A·m)) for 1φ/DC (2 conductors) or 3φ (√3 factor). */
export function voltageDropPerAmpMForConductor(
  run: CableRun,
  phases: 1 | 3,
): number | null {
  if (run.voltageDropPerAmpM !== undefined) return run.voltageDropPerAmpM;
  const areaMm2 =
    run.crossSectionMm2 !== undefined
      ? run.crossSectionMm2
      : run.gaugeAwg !== undefined
        ? awgToCrossSectionMm2(run.gaugeAwg)
        : null;
  if (!areaMm2 || areaMm2 <= 0) return null;
  const rPerM = COPPER_RESISTIVITY_OHM_MM2_PER_M / areaMm2;
  const factor = phases === 3 ? SQRT3 : 2;
  return factor * rPerM;
}

function builtinStockTableForSignal(signal: CableSignal): CableStockTable {
  if (isDmxSignal(signal)) return BUILTIN_STOCK_TABLES[0];
  if (isPowerSignal(signal)) return BUILTIN_STOCK_TABLES[1];
  if (isNetworkSignal(signal)) return BUILTIN_STOCK_TABLES[2];
  if (signal === 'video_sdi' || signal === 'video_hdmi' || signal === 'video_fiber') return BUILTIN_STOCK_TABLES[3];
  if (signal === 'audio_line' || signal === 'audio_mic' || signal === 'audio_speaker') return BUILTIN_STOCK_TABLES[4];
  return BUILTIN_STOCK_TABLES[5];
}

function resolveStockTable(
  run: CableRun,
  book?: CableBookDocument,
): { table: CableStockTable | null; missingId?: string } {
  const userTables = book?.stockTables ?? [];
  const requestedId = run.stockTableId ?? book?.settings?.defaultStockTableId;
  if (requestedId) {
    const found =
      userTables.find((t) => t.id === requestedId) ??
      BUILTIN_STOCK_TABLES.find((t) => t.id === requestedId);
    if (!found) return { table: null, missingId: requestedId };
    return { table: found };
  }
  const bySignal = userTables.find((t) => t.signal && signalsCompatible(t.signal, run.signal));
  if (bySignal) return { table: bySignal };
  return { table: builtinStockTableForSignal(run.signal) };
}

function builtinProfileForSignal(signal: CableSignal): CableRuleProfile | null {
  if (isDmxSignal(signal)) return BUILTIN_RULE_PROFILES[0];
  if (isNetworkSignal(signal)) return BUILTIN_RULE_PROFILES[1];
  if (isPowerSignal(signal)) return BUILTIN_RULE_PROFILES[2];
  if (signal === 'video_sdi') return BUILTIN_RULE_PROFILES[3];
  if (signal === 'video_hdmi') return BUILTIN_RULE_PROFILES[4];
  if (signal === 'video_fiber') return BUILTIN_RULE_PROFILES[5];
  if (signal === 'audio_speaker') return BUILTIN_RULE_PROFILES[6];
  return null;
}

function resolveRuleProfile(
  run: CableRun,
  fromTarget: ResolvedCableTarget | undefined,
  toTarget: ResolvedCableTarget | undefined,
  book?: CableBookDocument,
): CableRuleProfile | null {
  const userProfiles = book?.profiles ?? [];
  const requestedId =
    run.profileId ??
    fromTarget?.device?.profileId ??
    toTarget?.device?.profileId ??
    book?.settings?.defaultProfileId;
  if (requestedId) {
    const found =
      userProfiles.find((p) => p.id === requestedId) ??
      BUILTIN_RULE_PROFILES.find((p) => p.id === requestedId);
    if (found) return found;
  }
  const bySignal = userProfiles.find((p) => p.signal && signalsCompatible(p.signal, run.signal));
  if (bySignal) return bySignal;
  return builtinProfileForSignal(run.signal);
}

function validSortedStockLengths(table?: CableStockTable | null): number[] {
  if (!table) return [];
  return [...table.lengthsM]
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
}

/**
 * Compute metric route length for one resolved run:
 *   metric waypoint polyline -> automatic vertical drop ONLY where absent -> slack ONCE -> stock rounding.
 */
export function estimateRunLength(
  resolvedRun: ResolvedCableRun,
  book?: CableBookDocument,
): RunLengthEstimate {
  const { run, from, to } = resolvedRun;
  const slackM = run.slackM ?? book?.settings?.defaultSlackM ?? DEFAULT_SLACK_M;
  const autoVerticalDrop = book?.settings?.autoVerticalDrop !== false;
  const { table, missingId } = resolveStockTable(run, book);

  const finalizeWithGeometric = (
    source: 'computed' | 'override',
    polylineLengthM: number,
    manualDropFromM: number,
    manualDropToM: number,
    autoDropFromM: number,
    autoDropToM: number,
  ): RunLengthEstimate => {
    const geometricLengthM = round3(polylineLengthM + manualDropFromM + manualDropToM + autoDropFromM + autoDropToM);
    const requiredLengthM = round3(geometricLengthM + slackM);

    if (missingId) {
      return {
        source,
        polylineLengthM: round3(polylineLengthM),
        manualDropFromM: round3(manualDropFromM),
        manualDropToM: round3(manualDropToM),
        autoDropFromM: round3(autoDropFromM),
        autoDropToM: round3(autoDropToM),
        geometricLengthM,
        slackM: round3(slackM),
        requiredLengthM,
        rentalPullLengthM: null,
        stockStatus: 'missing-stock-table',
        stockTableId: missingId,
        stockTableName: null,
        longestStockM: null,
      };
    }

    const lengths = validSortedStockLengths(table);

    if (lengths.length === 0) {
      return {
        source,
        polylineLengthM: round3(polylineLengthM),
        manualDropFromM: round3(manualDropFromM),
        manualDropToM: round3(manualDropToM),
        autoDropFromM: round3(autoDropFromM),
        autoDropToM: round3(autoDropToM),
        geometricLengthM,
        slackM: round3(slackM),
        requiredLengthM,
        rentalPullLengthM: null,
        stockStatus: 'empty-stock-table',
        stockTableId: table?.id ?? null,
        stockTableName: table?.name ?? null,
        longestStockM: null,
      };
    }

    const longestStockM = lengths[lengths.length - 1];
    const match = lengths.find((len) => len + 1e-9 >= requiredLengthM);
    if (match === undefined) {
      return {
        source,
        polylineLengthM: round3(polylineLengthM),
        manualDropFromM: round3(manualDropFromM),
        manualDropToM: round3(manualDropToM),
        autoDropFromM: round3(autoDropFromM),
        autoDropToM: round3(autoDropToM),
        geometricLengthM,
        slackM: round3(slackM),
        requiredLengthM,
        rentalPullLengthM: null,
        stockStatus: 'exceeds-longest-stock',
        stockTableId: table?.id ?? null,
        stockTableName: table?.name ?? null,
        longestStockM,
      };
    }

    return {
      source,
      polylineLengthM: round3(polylineLengthM),
      manualDropFromM: round3(manualDropFromM),
      manualDropToM: round3(manualDropToM),
      autoDropFromM: round3(autoDropFromM),
      autoDropToM: round3(autoDropToM),
      geometricLengthM,
      slackM: round3(slackM),
      requiredLengthM,
      rentalPullLengthM: round3(match),
      stockStatus: 'rounded',
      stockTableId: table?.id ?? null,
      stockTableName: table?.name ?? null,
      longestStockM,
    };
  };

  if (run.lengthOverrideM !== undefined) {
    return finalizeWithGeometric('override', run.lengthOverrideM, 0, 0, 0, 0);
  }

  const p0 = from.status === 'connected' ? from.position : null;
  const p1 = to.status === 'connected' ? to.position : null;
  if (!p0 || !p1) {
    const validLengths = validSortedStockLengths(table);
    return {
      source: 'unpositioned',
      polylineLengthM: null,
      manualDropFromM: run.dropFromM ?? 0,
      manualDropToM: run.dropToM ?? 0,
      autoDropFromM: 0,
      autoDropToM: 0,
      geometricLengthM: null,
      slackM: round3(slackM),
      requiredLengthM: null,
      rentalPullLengthM: null,
      stockStatus: 'unpositioned',
      stockTableId: missingId ?? table?.id ?? null,
      stockTableName: table?.name ?? null,
      longestStockM: validLengths.length > 0 ? validLengths[validLengths.length - 1] : null,
    };
  }

  const waypoints = run.waypoints ?? [];
  const manualDropFromM = run.dropFromM ?? 0;
  const manualDropToM = run.dropToM ?? 0;

  if (waypoints.length > 0) {
    // Explicit 3D metric waypoint polyline: P0 -> W1 -> ... -> Wk -> P1.
    // Vertical transitions already follow the authored 3D waypoints; only explicit manual drops are added.
    const pts: CablePoint3D[] = [p0, ...waypoints, p1];
    let polyline = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      polyline += dist3(pts[i], pts[i + 1]);
    }
    return finalizeWithGeometric('computed', polyline, manualDropFromM, manualDropToM, 0, 0);
  }

  // No waypoints: apply automatic vertical drop ONLY where absent.
  const hasManualFrom = run.dropFromM !== undefined;
  const hasManualTo = run.dropToM !== undefined;
  const deltaY = Math.abs(p1.y - p0.y);

  if (hasManualFrom && hasManualTo) {
    return finalizeWithGeometric('computed', dist2XZ(p0, p1), manualDropFromM, manualDropToM, 0, 0);
  }

  if (autoVerticalDrop) {
    const horiz = dist2XZ(p0, p1);
    if (hasManualFrom && !hasManualTo) {
      // Only add the remaining uncovered elevation delta at the absent end so a full manual drop is never double-counted.
      const autoTo = Math.max(0, deltaY - manualDropFromM);
      return finalizeWithGeometric('computed', horiz, manualDropFromM, 0, 0, autoTo);
    }
    if (!hasManualFrom && hasManualTo) {
      const autoFrom = Math.max(0, deltaY - manualDropToM);
      return finalizeWithGeometric('computed', horiz, 0, manualDropToM, autoFrom, 0);
    }
    // Neither end has an explicit drop: attribute elevation delta to the higher end once.
    const autoFrom = p0.y >= p1.y ? deltaY : 0;
    const autoTo = p1.y > p0.y ? deltaY : 0;
    return finalizeWithGeometric('computed', horiz, 0, 0, autoFrom, autoTo);
  }

  // autoVerticalDrop disabled and at least one drop omitted: direct 3D Euclidean + any explicit drop(s).
  return finalizeWithGeometric('computed', dist3(p0, p1), manualDropFromM, manualDropToM, 0, 0);
}

interface OutgoingCableEdge {
  runId: string;
  signal: CableSignal;
  fromPort: CablePort;
  toTarget: ResolvedCableTarget;
}

interface DownstreamSummary {
  downstreamWatts: number;
  hasUnknownDownstreamLoad: boolean;
  dmxFixtureCount: number;
}

interface SignalDownstreamIndex {
  isDmx: boolean;
  outgoingByTarget: Map<string, OutgoingCableEdge[]>;
  cyclicNodes: Set<string>;
  memo: Map<string, DownstreamSummary>;
}

/** DMX opto-splitters, nodes, and consoles optically/electrically isolate buffered `out` ports from their input bus. */
function isDmxIsolatingDevice(target: ResolvedCableTarget): boolean {
  const cat = target.device?.category;
  return cat === 'dmx_splitter' || cat === 'dmx_node' || cat === 'lighting_console';
}

function targetLoadContribution(target: ResolvedCableTarget): { watts: number; unknown: boolean } {
  // Passive adapters/fanouts without loadWatts are pass-throughs, not unknown loads.
  if (target.device && (target.device.role === 'adapter' || target.device.role === 'fanout') && target.watts === null) {
    return { watts: 0, unknown: false };
  }
  if (target.watts !== null) return { watts: target.watts, unknown: false };
  return { watts: 0, unknown: true };
}

function buildDownstreamIndex(
  runs: readonly ResolvedCableRun[],
  family: string,
  cycles: readonly ResolvedCableRun[][],
): SignalDownstreamIndex {
  const outgoingByTarget = new Map<string, OutgoingCableEdge[]>();
  const undirectedAdj = new Map<string, string[]>();
  const cyclicSeeds = new Set<string>();

  for (const r of runs) {
    if (r.from.status !== 'connected' || r.to.status !== 'connected') continue;
    if (signalFamily(r.run.signal) !== family) continue;
    const u = r.from.target.target;
    const v = r.to.target.target;
    if (!undirectedAdj.has(u)) undirectedAdj.set(u, []);
    if (!undirectedAdj.has(v)) undirectedAdj.set(v, []);
    undirectedAdj.get(u)!.push(v);
    undirectedAdj.get(v)!.push(u);
    if (u === v) cyclicSeeds.add(u);

    if (r.from.port.direction === 'out' || r.from.port.direction === 'thru' || r.from.port.direction === 'bidir') {
      const list = outgoingByTarget.get(u) ?? [];
      list.push({ runId: r.run.id, signal: r.run.signal, fromPort: r.from.port, toTarget: r.to.target });
      outgoingByTarget.set(u, list);
    } else if (
      (r.to.port.direction === 'out' || r.to.port.direction === 'thru' || r.to.port.direction === 'bidir') &&
      r.from.port.direction === 'in'
    ) {
      const list = outgoingByTarget.get(v) ?? [];
      list.push({ runId: r.run.id, signal: r.run.signal, fromPort: r.to.port, toTarget: r.from.target });
      outgoingByTarget.set(v, list);
    }
  }

  for (const cycle of cycles) {
    for (const r of cycle) {
      if (r.from.status === 'connected') cyclicSeeds.add(r.from.target.target);
      if (r.to.status === 'connected') cyclicSeeds.add(r.to.target.target);
    }
  }

  // Mark every target in any connected component that contains a cycle or self-loop.
  const cyclicNodes = new Set<string>(cyclicSeeds);
  const queue = [...cyclicSeeds];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    for (const next of undirectedAdj.get(cur) ?? []) {
      if (!cyclicNodes.has(next)) {
        cyclicNodes.add(next);
        queue.push(next);
      }
    }
  }

  return {
    isDmx: family === 'dmx',
    outgoingByTarget,
    cyclicNodes,
    memo: new Map<string, DownstreamSummary>(),
  };
}

/** Collect downstream load & DMX fixture count in O(1) amortized on acyclic trees and indexed BFS on cyclic graphs. */
function queryDownstreamSummary(
  index: SignalDownstreamIndex,
  startRunId: string,
  startTarget: ResolvedCableTarget,
  excludeTargetKey?: string,
): DownstreamSummary {
  const canFollow = (current: ResolvedCableTarget, edge: OutgoingCableEdge): boolean => {
    if (index.isDmx && isDmxIsolatingDevice(current) && edge.fromPort.direction !== 'thru') {
      // Buffered `out` ports on an opto-splitter/node/console start their own electrically isolated DMX bus;
      // only passive `thru` ports remain on the upstream EIA-485 bus.
      return false;
    }
    return true;
  };

  // Acyclic component fast path: iterative post-order DP memoized by (target, excludedParent).
  if (!index.cyclicNodes.has(startTarget.target)) {
    const rootExclude = excludeTargetKey ?? '';
    const rootKey = `${startTarget.target}|${rootExclude}`;
    const cachedRoot = index.memo.get(rootKey);
    if (cachedRoot) return cachedRoot;

    interface Frame {
      target: ResolvedCableTarget;
      exclude: string;
      key: string;
      expanded: boolean;
      childKeys: string[];
    }
    const stack: Frame[] = [{ target: startTarget, exclude: rootExclude, key: rootKey, expanded: false, childKeys: [] }];

    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (index.memo.has(frame.key)) {
        stack.pop();
        continue;
      }
      if (!frame.expanded) {
        frame.expanded = true;
        const edges = index.outgoingByTarget.get(frame.target.target) ?? [];
        for (const edge of edges) {
          if (edge.runId === startRunId && frame.target.target === startTarget.target) continue;
          if (edge.toTarget.target === frame.exclude || edge.toTarget.target === frame.target.target) continue;
          if (!canFollow(frame.target, edge)) continue;
          const childExclude = frame.target.target;
          const childKey = `${edge.toTarget.target}|${childExclude}`;
          frame.childKeys.push(childKey);
          if (!index.memo.has(childKey)) {
            stack.push({ target: edge.toTarget, exclude: childExclude, key: childKey, expanded: false, childKeys: [] });
          }
        }
      } else {
        stack.pop();
        const own = targetLoadContribution(frame.target);
        let downstreamWatts = own.watts;
        let hasUnknownDownstreamLoad = own.unknown;
        let dmxFixtureCount = frame.target.source === 'fixture' ? 1 : 0;
        for (const ck of frame.childKeys) {
          const sub = index.memo.get(ck);
          if (!sub) continue;
          downstreamWatts += sub.downstreamWatts;
          hasUnknownDownstreamLoad = hasUnknownDownstreamLoad || sub.hasUnknownDownstreamLoad;
          dmxFixtureCount += sub.dmxFixtureCount;
        }
        index.memo.set(frame.key, { downstreamWatts, hasUnknownDownstreamLoad, dmxFixtureCount });
      }
    }

    return index.memo.get(rootKey) ?? { downstreamWatts: 0, hasUnknownDownstreamLoad: false, dmxFixtureCount: 0 };
  }

  // Cyclic component fallback: indexed BFS with head pointer (no quadratic scans or Array.shift).
  const visitedTargets = new Set<string>([startTarget.target]);
  if (excludeTargetKey) visitedTargets.add(excludeTargetKey);
  const queue: ResolvedCableTarget[] = [startTarget];
  let head = 0;
  let downstreamWatts = 0;
  let hasUnknownDownstreamLoad = false;
  let dmxFixtureCount = 0;

  while (head < queue.length) {
    const current = queue[head++];
    const own = targetLoadContribution(current);
    downstreamWatts += own.watts;
    hasUnknownDownstreamLoad = hasUnknownDownstreamLoad || own.unknown;
    if (current.source === 'fixture') dmxFixtureCount += 1;

    for (const edge of index.outgoingByTarget.get(current.target) ?? []) {
      if (edge.runId === startRunId) continue;
      if (!canFollow(current, edge)) continue;
      if (!visitedTargets.has(edge.toTarget.target)) {
        visitedTargets.add(edge.toTarget.target);
        queue.push(edge.toTarget);
      }
    }
  }

  return { downstreamWatts, hasUnknownDownstreamLoad, dmxFixtureCount };
}

/** Find undirected cycles within a signal domain using spanning-tree edge checks. */
interface DomainEdge {
  run: ResolvedCableRun;
  u: string;
  v: string;
}

function findCycleRunGroups(edges: readonly DomainEdge[]): ResolvedCableRun[][] {
  // Build adjacency list and detect biconnected / fundamental cycles cleanly.
  const adj = new Map<string, Array<{ to: string; edge: DomainEdge }>>();
  for (const edge of edges) {
    if (!adj.has(edge.u)) adj.set(edge.u, []);
    if (!adj.has(edge.v)) adj.set(edge.v, []);
    adj.get(edge.u)!.push({ to: edge.v, edge });
    adj.get(edge.v)!.push({ to: edge.u, edge });
  }

  const cycles: ResolvedCableRun[][] = [];
  const seenSignatures = new Set<string>();
  const visited = new Set<string>();
  const parentNode = new Map<string, string | null>();
  const parentEdge = new Map<string, DomainEdge | null>();
  const depth = new Map<string, number>();

  for (const start of adj.keys()) {
    if (visited.has(start)) continue;
    const stack: string[] = [start];
    visited.add(start);
    parentNode.set(start, null);
    parentEdge.set(start, null);
    depth.set(start, 0);

    while (stack.length > 0) {
      const u = stack.pop()!;
      const uParentEdgeId = parentEdge.get(u)?.run.run.id;
      for (const { to: v, edge } of adj.get(u) ?? []) {
        const currentEdgeId = edge.run.run.id;
        if (uParentEdgeId !== undefined && uParentEdgeId === currentEdgeId) continue;
        if (u === v) {
          // Self-loop on two different ports of the same target.
          if (!seenSignatures.has(currentEdgeId)) {
            seenSignatures.add(currentEdgeId);
            cycles.push([edge.run]);
          }
          continue;
        }
        if (!visited.has(v)) {
          visited.add(v);
          parentNode.set(v, u);
          parentEdge.set(v, edge);
          depth.set(v, (depth.get(u) ?? 0) + 1);
          stack.push(v);
        } else {
          // Walk back to LCA to extract exact cycle edges.
          const cycleRuns: ResolvedCableRun[] = [edge.run];
          let a: string | null | undefined = u;
          let b: string | null | undefined = v;
          let guard = 0;
          while (a && b && a !== b && guard++ < 2048) {
            if ((depth.get(a) ?? 0) >= (depth.get(b) ?? 0)) {
              const pe = parentEdge.get(a);
              if (pe) cycleRuns.push(pe.run);
              a = parentNode.get(a);
            } else {
              const pe = parentEdge.get(b);
              if (pe) cycleRuns.push(pe.run);
              b = parentNode.get(b);
            }
          }
          if (a === b) {
            const sig = [...new Set(cycleRuns.map((r) => r.run.id))].sort().join('|');
            if (!seenSignatures.has(sig)) {
              seenSignatures.add(sig);
              cycles.push(cycleRuns);
            }
          }
        }
      }
    }
  }

  return cycles;
}

function evaluateRunElectrical(
  resolvedRun: ResolvedCableRun,
  downstreamIndex: SignalDownstreamIndex | undefined,
  length: RunLengthEstimate,
  profile: CableRuleProfile | null,
  book?: CableBookDocument,
): { summary: RunElectricalSummary; diagnostics: CableDiagnostic[] } {
  const { run, from, to } = resolvedRun;
  const installation: CableInstallation =
    run.installation ?? book?.settings?.defaultInstallation ?? 'free_air';
  const deratingFactor =
    profile?.installationDerating?.[installation] ?? DEFAULT_INSTALLATION_DERATING[installation];

  if (!isPowerSignal(run.signal)) {
    return {
      summary: {
        isPowerSignal: false,
        downstreamWatts: 0,
        hasUnknownDownstreamLoad: false,
        voltageV: null,
        phases: null,
        powerFactor: null,
        estimatedAmps: null,
        ratedMaxAmps: null,
        installation,
        deratingFactor,
        effectiveMaxAmps: null,
        continuousFactor: null,
        utilizationPct: null,
        voltageDropV: null,
        voltageDropPct: null,
        missingRatings: [],
      },
      diagnostics: [],
    };
  }

  const diagnostics: CableDiagnostic[] = [];
  const fromConn = from.status === 'connected' ? from : null;
  const toConn = to.status === 'connected' ? to : null;

  // Determine downstream endpoint (prefer `to`, fall back to `from` if `from` is `in`).
  const loadSide =
    toConn && toConn.port.direction !== 'out'
      ? toConn
      : fromConn && fromConn.port.direction === 'in'
        ? fromConn
        : toConn;

  const sourceSide = loadSide === toConn ? fromConn : toConn;
  const circuitCount = Math.max(fromConn?.port.circuits ?? 1, toConn?.port.circuits ?? 1);
  let downstreamWatts = 0;
  let hasUnknownDownstreamLoad = false;
  let perCircuitEvalWatts: number | null = null;
  let missingCircuitMapping = false;

  if (loadSide && downstreamIndex) {
    const ds = queryDownstreamSummary(
      downstreamIndex,
      run.id,
      loadSide.target,
      sourceSide?.target.target,
    );
    downstreamWatts = ds.downstreamWatts;
    hasUnknownDownstreamLoad = ds.hasUnknownDownstreamLoad;

    if (circuitCount > 1) {
      // Multi-circuit trunk (e.g. 6-way Socapex): `maxAmps` applies per circuit, so evaluate peak single-circuit load
      // via explicit `internals` (`fromCircuit` -> output port) rather than summing all circuits onto one conductor.
      const circuitLinks = (loadSide.target.device?.internals ?? []).filter(
        (link) => link.fromPortId === loadSide.port.id && link.fromCircuit !== undefined,
      );
      if (circuitLinks.length > 0) {
        const portsByCircuit = new Map<number, Set<string>>();
        for (const link of circuitLinks) {
          const ckt = link.fromCircuit!;
          const set = portsByCircuit.get(ckt) ?? new Set<string>();
          set.add(link.toPortId);
          portsByCircuit.set(ckt, set);
        }
        const outgoing = downstreamIndex.outgoingByTarget.get(loadSide.target.target) ?? [];
        let maxCircuitWatts = 0;
        let anyCircuitUnknown = false;
        for (const portIds of portsByCircuit.values()) {
          let cktWatts = 0;
          let cktUnknown = false;
          for (const edge of outgoing) {
            if (!portIds.has(edge.fromPort.id)) continue;
            const sub = queryDownstreamSummary(downstreamIndex, edge.runId, edge.toTarget, loadSide.target.target);
            cktWatts += sub.downstreamWatts;
            cktUnknown = cktUnknown || sub.hasUnknownDownstreamLoad;
          }
          if (cktWatts > maxCircuitWatts) maxCircuitWatts = cktWatts;
          anyCircuitUnknown = anyCircuitUnknown || cktUnknown;
        }
        perCircuitEvalWatts = maxCircuitWatts;
        hasUnknownDownstreamLoad = anyCircuitUnknown;
      } else {
        missingCircuitMapping = true;
      }
    } else {
      perCircuitEvalWatts = downstreamWatts;
    }
  } else {
    hasUnknownDownstreamLoad = true;
  }

  // Strictly gather rated inputs (no fabricated voltage/ampacity guesses).
  const voltageV =
    fromConn?.port.electrical?.voltageV ??
    toConn?.port.electrical?.voltageV ??
    fromConn?.target.device?.electrical?.voltageV ??
    toConn?.target.device?.electrical?.voltageV ??
    null;

  const phases: 1 | 3 | null =
    run.signal === 'power_ac_3p'
      ? 3
      : run.signal === 'power_ac_1p' || run.signal === 'power_dc'
        ? (fromConn?.port.electrical?.phases ?? toConn?.port.electrical?.phases ?? 1)
        : null;

  const powerFactor =
    run.signal === 'power_dc'
      ? 1.0
      : (toConn?.port.electrical?.powerFactor ??
        fromConn?.port.electrical?.powerFactor ??
        toConn?.target.device?.electrical?.powerFactor ??
        0.95);

  const ampCandidates = [
    run.maxAmps,
    fromConn?.port.electrical?.maxAmps,
    toConn?.port.electrical?.maxAmps,
    profile?.maxBranchCurrentA,
  ].filter((v): v is number => v !== undefined && Number.isFinite(v) && v > 0);
  const ratedMaxAmps = ampCandidates.length > 0 ? Math.min(...ampCandidates) : null;

  const continuousFactor =
    fromConn?.port.electrical?.continuousFactor ??
    toConn?.port.electrical?.continuousFactor ??
    profile?.maxLoadUtilization ??
    0.8;

  const effectiveMaxAmps = ratedMaxAmps !== null ? round3(ratedMaxAmps * deratingFactor) : null;

  const missingRatings: string[] = [];
  if (missingCircuitMapping) {
    missingRatings.push('per-circuit mapping');
  }
  if (hasUnknownDownstreamLoad) {
    missingRatings.push(downstreamWatts > 0 ? 'load watts (partial)' : 'load watts');
  }
  if (voltageV === null) missingRatings.push('voltage');
  if (ratedMaxAmps === null) missingRatings.push('ampacity');

  const estimatedAmps =
    perCircuitEvalWatts !== null && perCircuitEvalWatts > 0 && voltageV !== null && voltageV > 0
      ? round3(
          phases === 3
            ? perCircuitEvalWatts / (SQRT3 * voltageV * powerFactor)
            : perCircuitEvalWatts / (voltageV * powerFactor),
        )
      : null;

  const utilizationPct =
    estimatedAmps !== null && effectiveMaxAmps !== null && effectiveMaxAmps > 0
      ? round3((estimatedAmps / effectiveMaxAmps) * 100)
      : null;

  const dropPerAmpM = phases ? voltageDropPerAmpMForConductor(run, phases) : null;
  if (dropPerAmpM === null) missingRatings.push('conductor gauge/drop rate');

  const evalLengthM = length.requiredLengthM ?? length.geometricLengthM;
  const voltageDropV =
    estimatedAmps !== null && dropPerAmpM !== null && evalLengthM !== null
      ? round3(estimatedAmps * evalLengthM * dropPerAmpM)
      : null;
  const voltageDropPct =
    voltageDropV !== null && voltageV !== null && voltageV > 0
      ? round3((voltageDropV / voltageV) * 100)
      : null;

  const targetKeys = [fromConn?.target.target, toConn?.target.target].filter((k): k is string => Boolean(k));
  const label = run.label || run.cableNumber || `#${run.id.slice(0, 6)}`;

  const approxPrefix = hasUnknownDownstreamLoad ? '≥ ' : '';

  // Conditional electrical warnings: fire ONLY when all required rated inputs exist!
  if (estimatedAmps !== null && effectiveMaxAmps !== null) {
    if (estimatedAmps > effectiveMaxAmps + 1e-6) {
      diagnostics.push({
        code: 'ELECTRICAL_OVERLOAD',
        severity: 'error',
        message: `${label}: estimated ${approxPrefix}${estimatedAmps.toFixed(1)} A exceeds derated capacity ${effectiveMaxAmps.toFixed(1)} A (${ratedMaxAmps} A × ${deratingFactor} ${installation}).`,
        runIds: [run.id],
        targetKeys,
      });
    } else if (estimatedAmps > effectiveMaxAmps * continuousFactor + 1e-6) {
      diagnostics.push({
        code: 'ELECTRICAL_CONTINUOUS_CAUTION',
        severity: 'warn',
        message: `${label}: estimated ${approxPrefix}${estimatedAmps.toFixed(1)} A exceeds ${Math.round(continuousFactor * 100)}% continuous guidance (${(effectiveMaxAmps * continuousFactor).toFixed(1)} A of ${effectiveMaxAmps.toFixed(1)} A derated).`,
        runIds: [run.id],
        targetKeys,
      });
    }
  }

  if (voltageDropPct !== null) {
    const warnPct = profile?.maxVoltageDropWarnPct ?? 3;
    const failPct = profile?.maxVoltageDropFailPct ?? 5;
    if (voltageDropPct > failPct + 1e-6) {
      diagnostics.push({
        code: 'VOLTAGE_DROP_EXCEEDED',
        severity: 'error',
        message: `${label}: estimated voltage drop ${approxPrefix}${voltageDropPct.toFixed(2)}% (${approxPrefix}${voltageDropV?.toFixed(2)} V) exceeds ${failPct}% fail limit over ${evalLengthM?.toFixed(1)} m.`,
        runIds: [run.id],
        targetKeys,
      });
    } else if (voltageDropPct > warnPct + 1e-6) {
      diagnostics.push({
        code: 'VOLTAGE_DROP_WARN',
        severity: 'warn',
        message: `${label}: estimated voltage drop ${approxPrefix}${voltageDropPct.toFixed(2)}% (${approxPrefix}${voltageDropV?.toFixed(2)} V) exceeds ${warnPct}% advisory threshold over ${evalLengthM?.toFixed(1)} m.`,
        runIds: [run.id],
        targetKeys,
      });
    }
  }

  if (missingRatings.length > 0) {
    diagnostics.push({
      code: 'UNKNOWN_ELECTRICAL_RATING',
      severity: 'info',
      message: `${label}: electrical checks partial — unrated ${missingRatings.join(', ')}.`,
      runIds: [run.id],
      targetKeys,
    });
  }

  return {
    summary: {
      isPowerSignal: true,
      downstreamWatts: round3(downstreamWatts),
      hasUnknownDownstreamLoad,
      voltageV,
      phases,
      powerFactor,
      estimatedAmps,
      ratedMaxAmps,
      installation,
      deratingFactor,
      effectiveMaxAmps,
      continuousFactor,
      utilizationPct,
      voltageDropV,
      voltageDropPct,
      missingRatings,
    },
    diagnostics,
  };
}

const ADAPTER_BLOCKING_CODES: ReadonlySet<CableDiagnosticCode> = new Set<CableDiagnosticCode>([
  'DANGLING_TARGET',
  'DANGLING_PORT',
  'OPEN_ENDPOINT',
  'SELF_LOOP_SAME_PORT',
  'SIGNAL_MISMATCH',
  'DIRECTION_CONFLICT',
  'CONNECTOR_MISMATCH',
  'DUPLICATE_PORT_ATTACHMENT',
]);

/**
 * Verify explicit adapter / fanout bridges: when a device with `role === 'adapter' | 'fanout'`
 * connects two runs via an explicit internal link whose port connectors & signals match their attached runs,
 * emit a `COMPATIBLE_ADAPTER` info finding confirming the verified bridge.
 */
function evaluateAdapters(
  devices: readonly CableDevice[],
  runs: readonly ResolvedCableRun[],
  blockedRunIds: ReadonlySet<string>,
): CableDiagnostic[] {
  const diagnostics: CableDiagnostic[] = [];
  for (const device of devices) {
    if (device.role !== 'adapter' && device.role !== 'fanout') continue;
    const internals = device.internals ?? [];
    if (internals.length === 0) continue;
    const targetKey = cableDeviceTargetKey(device.id);
    const attachedByPort = new Map<string, ResolvedCableRun[]>();
    for (const r of runs) {
      if (r.from.status === 'connected' && r.from.target.target === targetKey) {
        const list = attachedByPort.get(r.from.port.id) ?? [];
        list.push(r);
        attachedByPort.set(r.from.port.id, list);
      }
      if (r.to.status === 'connected' && r.to.target.target === targetKey) {
        const list = attachedByPort.get(r.to.port.id) ?? [];
        list.push(r);
        attachedByPort.set(r.to.port.id, list);
      }
    }

    for (const link of internals) {
      const fromPort = device.ports.find((p) => p.id === link.fromPortId);
      const toPort = device.ports.find((p) => p.id === link.toPortId);
      if (!fromPort || !toPort) continue;
      const inRuns = attachedByPort.get(fromPort.id) ?? [];
      const outRuns = attachedByPort.get(toPort.id) ?? [];
      if (inRuns.length === 0 || outRuns.length === 0) continue;
      const bridgeSignal = link.signal ?? fromPort.signal;
      // A positive verdict is only valid when every attached run is itself clean
      // (both endpoints connected; no signal, direction, connector or occupancy conflict).
      const attached = [...inRuns, ...outRuns];
      if (attached.some((r) => blockedRunIds.has(r.run.id))) continue;
      const allCompatible =
        signalsCompatible(fromPort.signal, toPort.signal) &&
        inRuns.every((r) => signalsCompatible(r.run.signal, bridgeSignal)) &&
        outRuns.every((r) => signalsCompatible(r.run.signal, bridgeSignal));
      if (allCompatible) {
        diagnostics.push({
          code: 'COMPATIBLE_ADAPTER',
          severity: 'info',
          message: `Compatible ${device.role} "${device.name}" bridges ${fromPort.label} (${fromPort.connector}) → ${toPort.label} (${toPort.connector}) cleanly.`,
          runIds: [...new Set([...inRuns, ...outRuns].map((r) => r.run.id))],
          targetKeys: [targetKey],
        });
      }
    }
  }
  return diagnostics;
}

/** Run full G2 route-length estimation and advisory diagnostics for the cable book. */
export function diagnoseCableBook(
  rig: RigConfig,
  stage?: NativeStage,
  book?: CableBookDocument,
  preResolved?: ResolvedCableBook,
): CableBookDiagnosticsReport {
  const resolved = preResolved ?? resolveCableBook(rig, stage, book);
  const globalDiagnostics: CableDiagnostic[] = [];
  const diagnosedRuns: DiagnosedCableRun[] = [];

  // Track port attachments for DUPLICATE_PORT_ATTACHMENT detection.
  const portAttachments = new Map<string, { target: ResolvedCableTarget; port: CablePort; runIds: string[] }>();
  const registerAttachment = (conn: ResolvedCableEndpointConnected, runId: string) => {
    const key = `${conn.target.target}::${conn.port.id}`;
    const existing = portAttachments.get(key);
    if (existing) {
      existing.runIds.push(runId);
    } else {
      portAttachments.set(key, { target: conn.target, port: conn.port, runIds: [runId] });
    }
  };

  // Pre-compute signal domain edges, cycles, and indexed downstream lookups once for linear performance.
  const powerEdges: DomainEdge[] = [];
  const networkEdges: DomainEdge[] = [];
  const dmxEdges: DomainEdge[] = [];
  const hasIncomingDmxTarget = new Set<string>();

  for (const r of resolved.runs) {
    if (r.from.status !== 'connected' || r.to.status !== 'connected') continue;
    if (isDmxSignal(r.run.signal)) {
      if (r.to.port.direction === 'in' || r.to.port.direction === 'thru' || r.to.port.direction === 'bidir') {
        hasIncomingDmxTarget.add(r.to.target.target);
      }
    }
    // Same-port self-loops are already reported separately as SELF_LOOP_SAME_PORT.
    if (r.from.target.target === r.to.target.target && r.from.port.id === r.to.port.id) continue;
    const edge: DomainEdge = { run: r, u: r.from.target.target, v: r.to.target.target };
    if (isPowerSignal(r.run.signal)) powerEdges.push(edge);
    else if (isNetworkSignal(r.run.signal)) networkEdges.push(edge);
    else if (isDmxSignal(r.run.signal)) dmxEdges.push(edge);
  }

  const powerCycles = findCycleRunGroups(powerEdges);
  const dmxCycles = findCycleRunGroups(dmxEdges);
  const networkCycles = findCycleRunGroups(networkEdges);

  const downstreamIndices = new Map<string, SignalDownstreamIndex>([
    ['dmx', buildDownstreamIndex(resolved.runs, 'dmx', dmxCycles)],
    ['power_ac_1p', buildDownstreamIndex(resolved.runs, 'power_ac_1p', powerCycles)],
    ['power_ac_3p', buildDownstreamIndex(resolved.runs, 'power_ac_3p', powerCycles)],
    ['power_dc', buildDownstreamIndex(resolved.runs, 'power_dc', powerCycles)],
  ]);

  let geometricLengthM = 0;
  let slackLengthM = 0;
  let requiredLengthM = 0;
  let rentalPullLengthM = 0;
  let positionedRunCount = 0;
  let roundedRunCount = 0;

  for (const resolvedRun of resolved.runs) {
    const { run, from, to } = resolvedRun;
    const runDiags: CableDiagnostic[] = [];
    const label = run.label || run.cableNumber || `#${run.id.slice(0, 6)}`;
    const fromConn = from.status === 'connected' ? from : null;
    const toConn = to.status === 'connected' ? to : null;
    const targetKeys = [fromConn?.target.target, toConn?.target.target].filter((k): k is string => Boolean(k));

    if (fromConn) registerAttachment(fromConn, run.id);
    if (toConn) registerAttachment(toConn, run.id);

    // Structural endpoint checks.
    for (const [side, ep] of [['From', from], ['To', to]] as const) {
      if (ep.status === 'dangling-target') {
        runDiags.push({
          code: 'DANGLING_TARGET',
          severity: 'error',
          message: `${label} (${side}): ${ep.message}`,
          runIds: [run.id],
          targetKeys: [ep.endpoint.target],
        });
      } else if (ep.status === 'dangling-port') {
        runDiags.push({
          code: 'DANGLING_PORT',
          severity: 'error',
          message: `${label} (${side}): ${ep.message}`,
          runIds: [run.id],
          targetKeys: [ep.target.target],
        });
      } else if (ep.status === 'open') {
        runDiags.push({
          code: 'OPEN_ENDPOINT',
          severity: 'info',
          message: `${label} (${side}): endpoint not connected.`,
          runIds: [run.id],
          targetKeys,
        });
      }
    }

    // Same-port self-loop, signal, direction, and connector compatibility.
    if (fromConn && toConn) {
      if (fromConn.target.target === toConn.target.target && fromConn.port.id === toConn.port.id) {
        runDiags.push({
          code: 'SELF_LOOP_SAME_PORT',
          severity: 'error',
          message: `${label}: connects ${fromConn.target.displayLabel} (${fromConn.port.label}) directly to itself.`,
          runIds: [run.id],
          targetKeys: [fromConn.target.target],
        });
      }
      if (!signalsCompatible(run.signal, fromConn.port.signal) || !signalsCompatible(run.signal, toConn.port.signal)) {
        runDiags.push({
          code: 'SIGNAL_MISMATCH',
          severity: 'error',
          message: `${label}: run signal (${run.signal}) conflicts with port signals (${fromConn.port.signal} → ${toConn.port.signal}).`,
          runIds: [run.id],
          targetKeys,
        });
      }
      if (!directionsCompatible(fromConn.port.direction, toConn.port.direction)) {
        runDiags.push({
          code: 'DIRECTION_CONFLICT',
          severity: 'warn',
          message: `${label}: port directions (${fromConn.port.direction} → ${toConn.port.direction}) may not mate directly.`,
          runIds: [run.id],
          targetKeys,
        });
      }
      if (!connectorsCompatible(fromConn.port.connector, toConn.port.connector)) {
        runDiags.push({
          code: 'CONNECTOR_MISMATCH',
          severity: 'warn',
          message: `${label}: connector mismatch (${fromConn.port.connector} → ${toConn.port.connector}) without an explicit adapter.`,
          runIds: [run.id],
          targetKeys,
        });
      }
    }

    // Length & stock estimation.
    const profile = resolveRuleProfile(run, fromConn?.target, toConn?.target, book);
    const length = estimateRunLength(resolvedRun, book);

    if (length.geometricLengthM !== null && length.requiredLengthM !== null) {
      positionedRunCount += 1;
      geometricLengthM += length.geometricLengthM;
      slackLengthM += length.slackM;
      requiredLengthM += length.requiredLengthM;
      if (length.rentalPullLengthM !== null) {
        roundedRunCount += 1;
        rentalPullLengthM += length.rentalPullLengthM;
      }
    }

    if (length.stockStatus === 'empty-stock-table') {
      runDiags.push({
        code: 'EMPTY_STOCK_TABLE',
        severity: 'warn',
        message: `${label}: selected stock table "${length.stockTableName ?? length.stockTableId}" has no cable lengths.`,
        runIds: [run.id],
        targetKeys,
      });
    } else if (length.stockStatus === 'missing-stock-table') {
      runDiags.push({
        code: 'MISSING_STOCK_TABLE',
        severity: 'warn',
        message: `${label}: referenced stock table "${length.stockTableId}" was not found.`,
        runIds: [run.id],
        targetKeys,
      });
    } else if (length.stockStatus === 'exceeds-longest-stock') {
      runDiags.push({
        code: 'EXCEEDS_LONGEST_STOCK',
        severity: 'warn',
        message: `${label}: required ${length.requiredLengthM?.toFixed(2)} m exceeds longest stock length (${length.longestStockM} m in ${length.stockTableName ?? 'stock table'}).`,
        runIds: [run.id],
        targetKeys,
      });
    }

    const maxLengthLimit = run.maxLengthM ?? profile?.maxRunLengthM;
    if (
      maxLengthLimit !== undefined &&
      length.requiredLengthM !== null &&
      length.requiredLengthM > maxLengthLimit + 1e-6
    ) {
      runDiags.push({
        code: 'RUN_LENGTH_LIMIT',
        severity: 'warn',
        message: `${label}: required ${length.requiredLengthM.toFixed(2)} m exceeds ${maxLengthLimit} m limit${profile ? ` (${profile.name})` : ''}.`,
        runIds: [run.id],
        targetKeys,
      });
    }

    // DMX unit-load check (evaluated at the head of each electrically isolated DMX bus).
    const isDmxBusHead =
      !fromConn ||
      fromConn.target.source === 'device' ||
      !hasIncomingDmxTarget.has(fromConn.target.target);
    if (isDmxSignal(run.signal) && toConn && isDmxBusHead) {
      const limit = profile?.maxDmxFixturesPerRun ?? 32;
      const dmxIdx = downstreamIndices.get('dmx')!;
      const { dmxFixtureCount: downstreamFixtures } = queryDownstreamSummary(
        dmxIdx,
        run.id,
        toConn.target,
        fromConn?.target.target,
      );
      const headFixture = fromConn?.target.source === 'fixture' ? 1 : 0;
      const dmxFixtureCount = downstreamFixtures + headFixture;
      if (dmxFixtureCount > limit) {
        runDiags.push({
          code: 'DMX_CHAIN_LOAD',
          severity: 'warn',
          message: `${label}: DMX chain serves ${dmxFixtureCount} fixtures (exceeds ${limit}-unit advisory limit — insert an opto-splitter).`,
          runIds: [run.id],
          targetKeys,
        });
      }
    }

    // Conditional electrical diagnostics.
    const electricalResult = evaluateRunElectrical(
      resolvedRun,
      downstreamIndices.get(signalFamily(run.signal)),
      length,
      profile,
      book,
    );
    runDiags.push(...electricalResult.diagnostics);

    diagnosedRuns.push({
      resolved: resolvedRun,
      length,
      electrical: electricalResult.summary,
      profile,
      diagnostics: runDiags,
    });
  }

  // Duplicate port attachment diagnostics.
  const runById = new Map(diagnosedRuns.map((d) => [d.resolved.run.id, d]));
  for (const { target, port, runIds } of portAttachments.values()) {
    const uniqueRuns = [...new Set(runIds)];
    if (uniqueRuns.length > 1) {
      const diag: CableDiagnostic = {
        code: 'DUPLICATE_PORT_ATTACHMENT',
        severity: 'error',
        message: `Duplicate port attachment: ${uniqueRuns.length} runs share ${target.displayLabel} · ${port.label} (${port.id}).`,
        runIds: uniqueRuns,
        targetKeys: [target.target],
      };
      globalDiagnostics.push(diag);
      for (const id of uniqueRuns) runById.get(id)?.diagnostics.push(diag);
    }
  }

  // Explicit compatible adapter / fanout verification.
  const blockedRunIds = new Set<string>();
  for (const [id, d] of runById) {
    if (d.diagnostics.some((x) => ADAPTER_BLOCKING_CODES.has(x.code))) blockedRunIds.add(id);
  }
  const adapterDiags = evaluateAdapters(book?.devices ?? [], resolved.runs, blockedRunIds);
  for (const diag of adapterDiags) {
    globalDiagnostics.push(diag);
    for (const id of diag.runIds) runById.get(id)?.diagnostics.push(diag);
  }

  // Graph cycle analysis per signal domain: power loop (error) vs valid network ring (info) vs unmanaged network loop (warn) vs DMX loop (error).
  for (const cycle of powerCycles) {
    const runIds = cycle.map((r) => r.run.id);
    const targetKeys = [...new Set(cycle.flatMap((r) => [
      r.from.status === 'connected' ? r.from.target.target : '',
      r.to.status === 'connected' ? r.to.target.target : '',
    ]).filter(Boolean))];
    const diag: CableDiagnostic = {
      code: 'INVALID_POWER_LOOP',
      severity: 'error',
      message: `Invalid power loop detected across ${cycle.length} run(s) — parallel/backfed power paths are unsafe.`,
      runIds,
      targetKeys,
    };
    globalDiagnostics.push(diag);
    for (const id of runIds) runById.get(id)?.diagnostics.push(diag);
  }

  for (const cycle of dmxCycles) {
    const runIds = cycle.map((r) => r.run.id);
    const targetKeys = [...new Set(cycle.flatMap((r) => [
      r.from.status === 'connected' ? r.from.target.target : '',
      r.to.status === 'connected' ? r.to.target.target : '',
    ]).filter(Boolean))];
    const diag: CableDiagnostic = {
      code: 'INVALID_DMX_LOOP',
      severity: 'error',
      message: `Invalid DMX512 loop detected across ${cycle.length} run(s) — DMX requires linear chains or an opto-splitter.`,
      runIds,
      targetKeys,
    };
    globalDiagnostics.push(diag);
    for (const id of runIds) runById.get(id)?.diagnostics.push(diag);
  }

  // Pre-verify which ring IDs form closed single-ID rings (order-independent even when two managed rings share a trunk link).
  const edgesByRingId = new Map<string, DomainEdge[]>();
  for (const edge of networkEdges) {
    const red = edge.run.run.redundancy;
    const rid = red?.kind === 'ring' ? red.id.trim() : '';
    const p = runById.get(edge.run.run.id)?.profile;
    if (rid.length > 0 && p?.allowNetworkRing !== false) {
      const list = edgesByRingId.get(rid) ?? [];
      list.push(edge);
      edgesByRingId.set(rid, list);
    }
  }
  const closedRingIds = new Set<string>();
  for (const [ringId, rEdges] of edgesByRingId.entries()) {
    if (findCycleRunGroups(rEdges).length > 0) closedRingIds.add(ringId);
  }

  for (const cycle of networkCycles) {
    const runIds = cycle.map((r) => r.run.id);
    const targetKeys = [...new Set(cycle.flatMap((r) => [
      r.from.status === 'connected' ? r.from.target.target : '',
      r.to.status === 'connected' ? r.to.target.target : '',
    ]).filter(Boolean))];
    const ringIds = new Set(cycle.map((r) => (r.run.redundancy?.kind === 'ring' ? r.run.redundancy.id.trim() : '')));
    const profileAllowsRing = cycle.every((r) => {
      const p = runById.get(r.run.id)?.profile;
      return p?.allowNetworkRing !== false;
    });
    const allMarkedRings =
      profileAllowsRing &&
      cycle.every((r) => r.run.redundancy?.kind === 'ring') &&
      !ringIds.has('');
    const hasClosedRingInCycle = [...ringIds].some((id) => closedRingIds.has(id));
    const everySecondaryRingSubstantial = [...ringIds].every(
      (id) => closedRingIds.has(id) || (edgesByRingId.get(id)?.length ?? 0) >= 2,
    );
    const isValidRing =
      allMarkedRings &&
      (ringIds.size === 1 || (hasClosedRingInCycle && everySecondaryRingSubstantial));
    const ringLabel = [...ringIds].sort().join(' + ');
    const diag: CableDiagnostic = isValidRing
      ? {
          code: 'VALID_NETWORK_RING',
          severity: 'info',
          message: `Valid redundant network ring "${ringLabel}" verified across ${cycle.length} link(s).`,
          runIds,
          targetKeys,
        }
      : {
          code: 'UNMANAGED_NETWORK_LOOP',
          severity: 'warn',
          message: `Network loop across ${cycle.length} link(s) is not marked as a managed redundancy ring (assign a shared Ring ID or break the loop).`,
          runIds,
          targetKeys,
        };
    globalDiagnostics.push(diag);
    for (const id of runIds) runById.get(id)?.diagnostics.push(diag);
  }

  // Deduplicate combined diagnostics list cleanly.
  const allDiagnostics: CableDiagnostic[] = [];
  const seenGlobal = new Set<CableDiagnostic>(globalDiagnostics);
  for (const d of diagnosedRuns) {
    for (const diag of d.diagnostics) {
      if (!seenGlobal.has(diag)) allDiagnostics.push(diag);
    }
  }
  allDiagnostics.push(...globalDiagnostics);

  let errorCount = 0;
  let warnCount = 0;
  let infoCount = 0;
  for (const diag of allDiagnostics) {
    if (diag.severity === 'error') errorCount += 1;
    else if (diag.severity === 'warn') warnCount += 1;
    else infoCount += 1;
  }

  return {
    resolved,
    runs: diagnosedRuns,
    diagnostics: allDiagnostics,
    totals: {
      geometricLengthM: round3(geometricLengthM),
      slackLengthM: round3(slackLengthM),
      requiredLengthM: round3(requiredLengthM),
      rentalPullLengthM: round3(rentalPullLengthM),
      positionedRunCount,
      roundedRunCount,
      errorCount,
      warnCount,
      infoCount,
    },
  };
}
