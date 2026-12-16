/**
 * G3 Cable Schedule — single canonical sorted cable row model and RFC 4180 CSV exporter
 * shared across Paperwork, PaperworkPrintSheet, Show Files, and G3 diagrams (Sprint 56).
 *
 * Kept strictly lazy so zero bytes enter `index.html` or `xr-show.html` static startup closures.
 */

import type {
  CableBookDocument,
  CableInstallation,
  CablePhase,
  CableSignal,
} from '../types/cableBookTypes';
import type { RigConfig, VenueType } from '../types/show';
import type { NativeStage } from './showFile';
import { formatCsv, type CsvValue } from './csv';
import {
  CABLE_CONNECTOR_LABELS,
  CABLE_SIGNAL_LABELS,
  type ResolvedCableEndpoint,
} from './cableBook';
import {
  CABLE_INSTALLATION_LABELS,
  diagnoseCableBook,
  type CableBookDiagnosticsReport,
  type CableDiagnostic,
  type RunLengthEstimate,
} from './cableDiagnostics';

export const CABLE_SCHEDULE_SENTINEL = 'stageforge.cableSchedule.v1';
export const CABLE_SCHEDULE_CSV_SUFFIX = 'cable-schedule.csv';

export const CABLE_SCHEDULE_CSV_HEADERS = [
  'Row #',
  'Cable #',
  'Label',
  'Diagram Group',
  'Signal',
  'From Target',
  'From Port',
  'From Connector',
  'To Target',
  'To Port',
  'To Connector',
  'Phase',
  'Circuits',
  'Media',
  'AWG',
  'Installation',
  'Redundancy',
  'Geometric (m)',
  'Slack (m)',
  'Required (m)',
  'Rental Pull (m)',
  'Stock Status',
  'Load (W)',
  'Est. Current (A)',
  'Voltage Drop (%)',
  'Status',
  'Diagnostics',
  'Notes',
] as const;

export type CableScheduleRowStatus = 'OK' | 'WARN' | 'ERROR';

export interface CableScheduleRow {
  /** 1-based canonical row number after deterministic sorting. */
  rowNumber: number;
  /** Durable cable run UUID. */
  runId: string;
  cableNumber: string;
  label: string;
  diagramGroup: string;
  signal: CableSignal;
  signalLabel: string;
  fromTargetKey: string;
  fromTarget: string;
  fromPort: string;
  fromConnector: string;
  toTargetKey: string;
  toTarget: string;
  toPort: string;
  toConnector: string;
  phase: CablePhase | '';
  circuits: number | null;
  media: string;
  gaugeAwg: number | null;
  installation: CableInstallation;
  installationLabel: string;
  redundancy: string;
  geometricLengthM: number | null;
  slackM: number;
  requiredLengthM: number | null;
  rentalPullLengthM: number | null;
  stockStatus: RunLengthEstimate['stockStatus'];
  stockPullLabel: string;
  loadWatts: number | null;
  partialLoad: boolean;
  estimatedAmps: number | null;
  voltageDropPct: number | null;
  status: CableScheduleRowStatus;
  diagnosticCodes: string[];
  diagnosticsSummary: string;
  notes: string;
}

export interface CablePullSummaryItem {
  signal: CableSignal;
  signalLabel: string;
  stockLengthM: number;
  count: number;
  totalLengthM: number;
}

export interface CableSchedule {
  rigName: string;
  venue: VenueType;
  /** True when the show contains at least one authored cable run or infrastructure device. */
  hasAuthoredContent: boolean;
  deviceCount: number;
  runCount: number;
  danglingEndpointCount: number;
  rows: CableScheduleRow[];
  pullSummary: CablePullSummaryItem[];
  totals: {
    geometricLengthM: number;
    slackLengthM: number;
    requiredLengthM: number;
    rentalPullLengthM: number;
    positionedRunCount: number;
    roundedRunCount: number;
    unroundedRunCount: number;
    errorCount: number;
    warnCount: number;
    infoCount: number;
  };
}

const SIGNAL_ORDER: Readonly<Record<CableSignal, number>> = {
  power_ac_3p: 0,
  power_ac_1p: 1,
  power_dc: 2,
  dmx512: 10,
  rdm: 11,
  sacn_artnet: 20,
  ethernet_control: 21,
  audio_aes_dante: 22,
  video_sdi: 30,
  video_hdmi: 31,
  video_fiber: 32,
  audio_speaker: 40,
  audio_line: 41,
  audio_mic: 42,
  intercom: 50,
  timecode_ltc: 51,
  other: 99,
};

const NATURAL_COLLATOR = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function compareNonEmptyFirst(a: string, b: string): number {
  const aEmpty = a.length === 0;
  const bEmpty = b.length === 0;
  if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
  if (aEmpty) return 0;
  return NATURAL_COLLATOR.compare(a, b);
}

function formatEndpointForSchedule(ep: ResolvedCableEndpoint): {
  targetKey: string;
  target: string;
  port: string;
  connector: string;
  phase: CablePhase | '';
  circuits: number | null;
} {
  if (ep.status === 'connected') {
    const connector =
      ep.port.connector === 'other' && ep.port.connectorLabel
        ? ep.port.connectorLabel
        : CABLE_CONNECTOR_LABELS[ep.port.connector];
    return {
      targetKey: ep.target.target,
      target: ep.target.displayLabel,
      port: ep.port.label,
      connector,
      phase: ep.port.phase ?? '',
      circuits: ep.port.circuits && ep.port.circuits > 1 ? ep.port.circuits : null,
    };
  }
  if (ep.status === 'dangling-target') {
    const labelHint = ep.endpoint.labelSnapshot || ep.endpoint.target;
    return {
      targetKey: ep.endpoint.target,
      target: `[Dangling] ${labelHint}`,
      port: ep.endpoint.portId,
      connector: '',
      phase: '',
      circuits: null,
    };
  }
  if (ep.status === 'dangling-port') {
    return {
      targetKey: ep.target.target,
      target: ep.target.displayLabel,
      port: `[Missing port] ${ep.endpoint.portId}`,
      connector: '',
      phase: '',
      circuits: null,
    };
  }
  return {
    targetKey: '',
    target: 'Open / unconnected',
    port: '',
    connector: '',
    phase: '',
    circuits: null,
  };
}

function formatStockPullLabel(length: RunLengthEstimate): string {
  switch (length.stockStatus) {
    case 'rounded':
      return length.rentalPullLengthM !== null ? `${length.rentalPullLengthM.toFixed(1)} m` : '—';
    case 'exceeds-longest-stock':
      return length.longestStockM !== null ? `Exceeds max (${length.longestStockM} m)` : 'Exceeds max stock';
    case 'empty-stock-table':
      return 'Empty stock table';
    case 'missing-stock-table':
      return 'Missing stock table';
    default:
      return 'Unpositioned';
  }
}

function rowStatusFromDiagnostics(diags: readonly CableDiagnostic[]): CableScheduleRowStatus {
  if (diags.some((d) => d.severity === 'error')) return 'ERROR';
  if (diags.some((d) => d.severity === 'warn')) return 'WARN';
  return 'OK';
}

function compareDraftRows(a: Omit<CableScheduleRow, 'rowNumber'>, b: Omit<CableScheduleRow, 'rowNumber'>): number {
  const sigDiff = (SIGNAL_ORDER[a.signal] ?? 99) - (SIGNAL_ORDER[b.signal] ?? 99);
  if (sigDiff !== 0) return sigDiff;
  const grpDiff = compareNonEmptyFirst(a.diagramGroup, b.diagramGroup);
  if (grpDiff !== 0) return grpDiff;
  const numDiff = compareNonEmptyFirst(a.cableNumber, b.cableNumber);
  if (numDiff !== 0) return numDiff;
  const lblDiff = compareNonEmptyFirst(a.label, b.label);
  if (lblDiff !== 0) return lblDiff;
  const fromT = NATURAL_COLLATOR.compare(a.fromTarget, b.fromTarget);
  if (fromT !== 0) return fromT;
  const fromP = NATURAL_COLLATOR.compare(a.fromPort, b.fromPort);
  if (fromP !== 0) return fromP;
  const toT = NATURAL_COLLATOR.compare(a.toTarget, b.toTarget);
  if (toT !== 0) return toT;
  const toP = NATURAL_COLLATOR.compare(a.toPort, b.toPort);
  if (toP !== 0) return toP;
  return a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0;
}

/** True when a show's cable book has authored runs or infrastructure devices warranting a Production Book section. */
export function hasCableScheduleContent(book?: CableBookDocument): boolean {
  return Boolean(book && (book.runs.length > 0 || book.devices.length > 0));
}

/**
 * Build the canonical deterministically sorted Cable Schedule shared across Paperwork,
 * PaperworkPrintSheet, Show Files CSV, and G3 cable diagrams.
 */
export function buildCableSchedule(
  rig: RigConfig,
  stage?: NativeStage,
  book?: CableBookDocument,
  preReport?: CableBookDiagnosticsReport,
): CableSchedule {
  const report = preReport ?? diagnoseCableBook(rig, stage, book);
  const draftRows: Array<Omit<CableScheduleRow, 'rowNumber'>> = [];

  for (const item of report.runs) {
    const { resolved, length, electrical, diagnostics } = item;
    const { run } = resolved;
    const fromInfo = formatEndpointForSchedule(resolved.from);
    const toInfo = formatEndpointForSchedule(resolved.to);
    const phase = fromInfo.phase || toInfo.phase || '';
    const circuits = Math.max(fromInfo.circuits ?? 0, toInfo.circuits ?? 0) || null;
    const redundancy = run.redundancy ? `${run.redundancy.kind}:${run.redundancy.id}` : '';
    const diagnosticCodes = [...new Set(diagnostics.map((d) => d.code))];
    const diagnosticsSummary = diagnostics.map((d) => `[${d.code}] ${d.message}`).join('; ');

    draftRows.push({
      runId: run.id,
      cableNumber: run.cableNumber ?? '',
      label: run.label ?? '',
      diagramGroup: run.diagramGroup ?? '',
      signal: run.signal,
      signalLabel: CABLE_SIGNAL_LABELS[run.signal],
      fromTargetKey: fromInfo.targetKey,
      fromTarget: fromInfo.target,
      fromPort: fromInfo.port,
      fromConnector: fromInfo.connector,
      toTargetKey: toInfo.targetKey,
      toTarget: toInfo.target,
      toPort: toInfo.port,
      toConnector: toInfo.connector,
      phase,
      circuits,
      media: run.media ?? '',
      gaugeAwg: run.gaugeAwg ?? null,
      installation: electrical.installation,
      installationLabel: CABLE_INSTALLATION_LABELS[electrical.installation],
      redundancy,
      geometricLengthM: length.geometricLengthM,
      slackM: length.slackM,
      requiredLengthM: length.requiredLengthM,
      rentalPullLengthM: length.rentalPullLengthM,
      stockStatus: length.stockStatus,
      stockPullLabel: formatStockPullLabel(length),
      loadWatts: electrical.isPowerSignal && electrical.downstreamWatts > 0 ? electrical.downstreamWatts : null,
      partialLoad: electrical.isPowerSignal && electrical.hasUnknownDownstreamLoad,
      estimatedAmps: electrical.estimatedAmps,
      voltageDropPct: electrical.voltageDropPct,
      status: rowStatusFromDiagnostics(diagnostics),
      diagnosticCodes,
      diagnosticsSummary,
      notes: run.notes ?? '',
    });
  }

  draftRows.sort(compareDraftRows);
  const rows: CableScheduleRow[] = draftRows.map((row, idx) => ({
    rowNumber: idx + 1,
    ...row,
  }));

  // Aggregate rental pull counts by (signal, rounded stock length) for quick load-out picking.
  const pullMap = new Map<string, CablePullSummaryItem>();
  for (const row of rows) {
    if (row.stockStatus !== 'rounded' || row.rentalPullLengthM === null) continue;
    const key = `${row.signal}::${row.rentalPullLengthM}`;
    const existing = pullMap.get(key);
    if (existing) {
      existing.count += 1;
      existing.totalLengthM = Math.round((existing.totalLengthM + row.rentalPullLengthM) * 1000) / 1000;
    } else {
      pullMap.set(key, {
        signal: row.signal,
        signalLabel: row.signalLabel,
        stockLengthM: row.rentalPullLengthM,
        count: 1,
        totalLengthM: row.rentalPullLengthM,
      });
    }
  }
  const pullSummary = [...pullMap.values()].sort((a, b) => {
    const sigDiff = (SIGNAL_ORDER[a.signal] ?? 99) - (SIGNAL_ORDER[b.signal] ?? 99);
    if (sigDiff !== 0) return sigDiff;
    return a.stockLengthM - b.stockLengthM;
  });

  const unroundedRunCount = Math.max(0, report.totals.positionedRunCount - report.totals.roundedRunCount);

  return {
    rigName: rig.name,
    venue: rig.venue,
    hasAuthoredContent: hasCableScheduleContent(book),
    deviceCount: report.resolved.summary.deviceCount,
    runCount: report.resolved.summary.runCount,
    danglingEndpointCount: report.resolved.summary.danglingEndpointCount,
    rows,
    pullSummary,
    totals: {
      geometricLengthM: report.totals.geometricLengthM,
      slackLengthM: report.totals.slackLengthM,
      requiredLengthM: report.totals.requiredLengthM,
      rentalPullLengthM: report.totals.rentalPullLengthM,
      positionedRunCount: report.totals.positionedRunCount,
      roundedRunCount: report.totals.roundedRunCount,
      unroundedRunCount,
      errorCount: report.totals.errorCount,
      warnCount: report.totals.warnCount,
      infoCount: report.totals.infoCount,
    },
  };
}

/**
 * Serialize the canonical sorted Cable Schedule to RFC 4180 UTF-8 CSV (with BOM and strict formula neutralization).
 * Identical bytes are emitted by Paperwork, Show Files, browser downloads, and Electron Desktop saves.
 */
export function cableScheduleCsv(schedule: CableSchedule): string {
  const csvRows: CsvValue[][] = [
    [...CABLE_SCHEDULE_CSV_HEADERS],
    ...schedule.rows.map((r) => [
      r.rowNumber,
      r.cableNumber,
      r.label,
      r.diagramGroup,
      r.signalLabel,
      r.fromTarget,
      r.fromPort,
      r.fromConnector,
      r.toTarget,
      r.toPort,
      r.toConnector,
      r.phase,
      r.circuits,
      r.media,
      r.gaugeAwg,
      r.installationLabel,
      r.redundancy,
      r.geometricLengthM,
      r.slackM,
      r.requiredLengthM,
      r.rentalPullLengthM,
      r.stockStatus,
      r.loadWatts,
      r.estimatedAmps,
      r.voltageDropPct,
      r.status,
      r.diagnosticsSummary,
      r.notes,
    ]),
  ];
  return formatCsv(csvRows, { bom: true, guardFreeText: true });
}
