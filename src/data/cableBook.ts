/**
 * G1 Cable Book core model, target resolver, frozen default port contracts, and mutation helpers.
 *
 * Kept strictly lazy so zero bytes enter `index.html` or `xr-show.html` static startup closures.
 */

import type {
  CableBookDocument,
  CableConnector,
  CableDepartment,
  CableDevice,
  CableDeviceCategory,
  CableDeviceInternalLink,
  CableDeviceRole,
  CableEndpoint,
  CablePhase,
  CablePoint3D,
  CablePort,
  CablePortDirection,
  CableRun,
  CableSignal,
} from '../types/cableBookTypes';
import type { FixtureType, FloorFxType, RigConfig } from '../types/show';
import type { NativeStage } from './showFile';
import { fixtureInterchangeKey } from './dmxPatch';
import { editFixtureUnit, placeFixtures, type FixturePlacement } from './fixturePlacement';
import { MAX_CABLE_BOOK_BYTES, validateCableBookSchema } from './cableBookValidate';
import { groupUnitWattsAndPf } from './powerReport';
import { getPlatforms, stageSurfaceHeight } from './stageDesign';
import { trussOrganizationKey } from './stageOrganization';
import { identifyStageLayout, planWalls, resolveStudioGeometry } from './studioGeometry';

export const CABLE_BOOK_SENTINEL = 'stageforge.cableBook.v1';
export const MAX_CABLE_DEVICES = 512;
export const MAX_CABLE_RUNS = 2048;
export const MAX_CABLE_UNIT_PORTS = 1024;
export const MAX_CABLE_PORTS_PER_DEVICE = 64;
export const MAX_CABLE_WAYPOINTS_PER_RUN = 64;
export const MAX_CABLE_STOCK_TABLES = 64;
export const MAX_CABLE_RULE_PROFILES = 64;
const MAX_LABEL_SNAPSHOT_CODEPOINTS = 120;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f\ufffe\uffff]/g;
const WHITESPACE_CONTROL_RE = /[\t\r\n]+/g;

/** Strip schema-forbidden control characters (collapsing tabs/newlines to spaces) and clamp to max code points. */
export function sanitizeCableText(raw: string, maxCodePoints: number): string {
  const cleaned = raw.replace(WHITESPACE_CONTROL_RE, ' ').replace(CONTROL_CHAR_RE, '').trim();
  const chars = [...cleaned];
  return chars.length <= maxCodePoints
    ? cleaned
    : chars.slice(0, maxCodePoints).join('').trim();
}

export function sanitizeLabelSnapshot(raw: string): string {
  return sanitizeCableText(raw, MAX_LABEL_SNAPSHOT_CODEPOINTS);
}

function containsControlChars(value: unknown): boolean {
  if (typeof value === 'string') return /[\u0000-\u001f\u007f]/.test(value);
  if (Array.isArray(value)) return value.some(containsControlChars);
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      if (containsControlChars(v)) return true;
    }
  }
  return false;
}

/** Check all v27 schema caps, control-character patterns, semantic rules, and the 512 KiB UTF-8 JSON cap before committing UI edits. */
export function cableBookSizeError(book: CableBookDocument | undefined): string | null {
  if (!book) return null;
  if (book.devices.length > MAX_CABLE_DEVICES) {
    return `Cable book supports at most ${MAX_CABLE_DEVICES} devices.`;
  }
  if (book.runs.length > MAX_CABLE_RUNS) {
    return `Cable book supports at most ${MAX_CABLE_RUNS} cable runs.`;
  }
  if ((book.unitPorts?.length ?? 0) > MAX_CABLE_UNIT_PORTS) {
    return `Cable book supports at most ${MAX_CABLE_UNIT_PORTS} target port overrides.`;
  }
  if ((book.stockTables?.length ?? 0) > MAX_CABLE_STOCK_TABLES) {
    return `Cable book supports at most ${MAX_CABLE_STOCK_TABLES} custom stock tables.`;
  }
  if ((book.profiles?.length ?? 0) > MAX_CABLE_RULE_PROFILES) {
    return `Cable book supports at most ${MAX_CABLE_RULE_PROFILES} custom rule profiles.`;
  }
  if (
    book.devices.some((d) => d.ports.length > MAX_CABLE_PORTS_PER_DEVICE) ||
    (book.unitPorts?.some((u) => u.ports.length > MAX_CABLE_PORTS_PER_DEVICE) ?? false)
  ) {
    return `Each cable device or target supports at most ${MAX_CABLE_PORTS_PER_DEVICE} ports.`;
  }
  if (book.runs.some((r) => (r.waypoints?.length ?? 0) > MAX_CABLE_WAYPOINTS_PER_RUN)) {
    return `Each cable run supports at most ${MAX_CABLE_WAYPOINTS_PER_RUN} waypoints.`;
  }
  if (containsControlChars(book)) {
    return 'Cable book text fields cannot contain control characters (tabs or line breaks).';
  }
  if (new TextEncoder().encode(JSON.stringify(book)).byteLength > MAX_CABLE_BOOK_BYTES) {
    return 'Cable book exceeds the 512 KiB size limit. Remove unused runs or shorten notes before adding more.';
  }
  try {
    validateCableBookSchema({ cableBook: book }, (path, reason) => {
      throw new Error(`${path}: ${reason}`);
    });
  } catch (err) {
    return err instanceof Error ? err.message : 'Cable book violates Show v27 validation rules.';
  }
  return null;
}

const UPPER_UUID_RE = /^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/;

export const CABLE_CONNECTOR_LABELS: Readonly<Record<CableConnector, string>> = {
  xlr3_m: 'XLR-3 Male',
  xlr3_f: 'XLR-3 Female',
  xlr4_m: 'XLR-4 Male',
  xlr4_f: 'XLR-4 Female',
  xlr5_m: 'XLR-5 Male',
  xlr5_f: 'XLR-5 Female',
  trs_quarter: '1/4" TRS',
  nl4_speakon: 'speakON NL4',
  nl8_speakon: 'speakON NL8',
  powercon_true1_in: 'powerCON TRUE1 In',
  powercon_true1_out: 'powerCON TRUE1 Out',
  powercon_blue: 'powerCON Blue (In)',
  powercon_grey: 'powerCON Grey (Out)',
  edison_5_15: 'Edison NEMA 5-15',
  edison_5_20: 'Edison NEMA 5-20',
  l6_20: 'NEMA L6-20',
  l6_30: 'NEMA L6-30',
  l14_30: 'NEMA L14-30',
  l21_30: 'NEMA L21-30',
  stage_pin_20: 'Stage Pin 20A',
  stage_pin_60: 'Stage Pin 60A',
  schuko: 'Schuko CEE 7/3',
  cee_16_1p: 'CEEform 16A 1φ',
  cee_32_1p: 'CEEform 32A 1φ',
  cee_32_3p: 'CEEform 32A 3φ',
  cee_63_3p: 'CEEform 63A 3φ',
  cee_125_3p: 'CEEform 125A 3φ',
  socapex_19: 'Socapex 19-pin',
  camlok: 'Camlok',
  ethercon_rj45: 'etherCON / RJ45',
  fiber_opticalcon: 'opticalCON Fiber',
  fiber_lc: 'LC Duplex Fiber',
  bnc_sdi: 'BNC (SDI)',
  hdmi: 'HDMI',
  other: 'Other',
};

export const CABLE_SIGNAL_LABELS: Readonly<Record<CableSignal, string>> = {
  dmx512: 'DMX512',
  rdm: 'DMX512 + RDM',
  sacn_artnet: 'sACN / Art-Net',
  ethernet_control: 'Ethernet / Control',
  power_ac_1p: 'AC Power 1φ',
  power_ac_3p: 'AC Power 3φ',
  power_dc: 'DC Power',
  audio_line: 'Audio (Line)',
  audio_mic: 'Audio (Mic)',
  audio_speaker: 'Audio (Speaker)',
  audio_aes_dante: 'Audio (AES / Dante)',
  video_sdi: 'Video (SDI)',
  video_hdmi: 'Video (HDMI)',
  video_fiber: 'Video (Fiber)',
  timecode_ltc: 'Timecode (LTC)',
  intercom: 'Intercom',
  other: 'Other',
};

export const CABLE_DIRECTION_LABELS: Readonly<Record<CablePortDirection, string>> = {
  in: 'In',
  out: 'Out',
  thru: 'Thru',
  bidir: 'Bi-dir',
};

export const CABLE_CATEGORY_LABELS: Readonly<Record<CableDeviceCategory, string>> = {
  power_distro: 'Power Distro',
  dimmer_rack: 'Dimmer Rack',
  breaker_panel: 'Breaker Panel',
  lighting_console: 'Lighting Console',
  dmx_node: 'DMX / sACN Node',
  dmx_splitter: 'DMX Opto-Splitter',
  network_switch: 'Network Switch',
  video_processor: 'Video Processor',
  audio_console: 'Audio Console',
  stagebox: 'Audio Stagebox',
  amp_rack: 'Amplifier Rack',
  adapter: 'Adapter',
  fanout: 'Fanout / Splitter',
  breakout: 'Breakout (Multicore)',
  junction: 'Junction / Box',
  other: 'Other Infrastructure',
};

export const CABLE_ROLE_LABELS: Readonly<Record<CableDeviceRole, string>> = {
  infrastructure: 'Infrastructure',
  adapter: 'Adapter',
  fanout: 'Fanout / Breakout',
};

export const CABLE_DEPARTMENT_LABELS: Readonly<Record<CableDepartment, string>> = {
  lighting: 'Lighting',
  power: 'Power',
  audio: 'Audio',
  video: 'Video',
  network: 'Network',
  rigging: 'Rigging',
  control: 'Control',
  other: 'Other',
};

export const CABLE_CONNECTOR_OPTIONS = Object.keys(CABLE_CONNECTOR_LABELS) as CableConnector[];
export const CABLE_SIGNAL_OPTIONS = Object.keys(CABLE_SIGNAL_LABELS) as CableSignal[];
export const CABLE_DIRECTION_OPTIONS: readonly CablePortDirection[] = ['in', 'out', 'thru', 'bidir'];
export const CABLE_PHASE_OPTIONS: readonly CablePhase[] = ['L1', 'L2', 'L3'];
export const CABLE_ROLE_OPTIONS: readonly CableDeviceRole[] = ['infrastructure', 'adapter', 'fanout'];
export const CABLE_CATEGORY_OPTIONS = Object.keys(CABLE_CATEGORY_LABELS) as CableDeviceCategory[];
export const CABLE_DEPARTMENT_OPTIONS = Object.keys(CABLE_DEPARTMENT_LABELS) as CableDepartment[];

export function createEmptyCableBook(): CableBookDocument {
  return { devices: [], runs: [] };
}

export function isCableBookEmpty(book?: CableBookDocument): boolean {
  if (!book) return true;
  return !(
    book.devices.length ||
    book.runs.length ||
    book.unitPorts?.length ||
    book.stockTables?.length ||
    book.profiles?.length ||
    (book.settings && Object.values(book.settings).some((v) => v !== undefined))
  );
}

export function normalizeCableBook(book?: CableBookDocument): CableBookDocument | undefined {
  if (!book || isCableBookEmpty(book)) return undefined;
  return book;
}

export function mintCableUuid(): string {
  return crypto.randomUUID().toUpperCase();
}

export function cableDeviceTargetKey(deviceId: string): string {
  return `device:${deviceId.toUpperCase()}`;
}

/**
 * Frozen built-in default ports for rig fixtures.
 * Port IDs (`power-in`, `power-thru`, `dmx-in`, `dmx-thru`, `eth-in`) are a permanent v27 contract.
 */
export function defaultPortsForFixture(
  type: FixtureType | FloorFxType,
  unitWatts?: number,
  powerFactor?: number,
): CablePort[] {
  const electrical = unitWatts !== undefined
    ? { loadWatts: unitWatts, ...(powerFactor !== undefined ? { powerFactor } : {}) }
    : undefined;
  const ports: CablePort[] = [
    {
      id: 'power-in',
      label: 'Power In',
      connector: 'powercon_true1_in',
      signal: 'power_ac_1p',
      direction: 'in',
      ...(electrical ? { electrical } : {}),
    },
    {
      id: 'power-thru',
      label: 'Power Thru',
      connector: 'powercon_true1_out',
      signal: 'power_ac_1p',
      direction: 'thru',
    },
    {
      id: 'dmx-in',
      label: 'DMX In',
      connector: 'xlr5_m',
      signal: 'dmx512',
      direction: 'in',
    },
    {
      id: 'dmx-thru',
      label: 'DMX Thru',
      connector: 'xlr5_f',
      signal: 'dmx512',
      direction: 'thru',
    },
  ];
  if (
    type === 'beam' ||
    type === 'wash' ||
    type === 'floor_beam' ||
    type === 'laser' ||
    type === 'floor_laser' ||
    type === 'strobe'
  ) {
    ports.push({
      id: 'eth-in',
      label: 'Ethernet / sACN In',
      connector: 'ethercon_rj45',
      signal: 'sacn_artnet',
      direction: 'in',
    });
  }
  return ports;
}

/** Frozen built-in default ports for LED walls (`wall:*`). */
export function defaultPortsForWall(): CablePort[] {
  return [
    { id: 'power-in', label: 'Power In', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in' },
    { id: 'data-in', label: 'LED Data In', connector: 'ethercon_rj45', signal: 'ethernet_control', direction: 'in' },
    { id: 'data-thru', label: 'LED Data Thru', connector: 'ethercon_rj45', signal: 'ethernet_control', direction: 'thru' },
    { id: 'video-in', label: 'Video SDI In', connector: 'bnc_sdi', signal: 'video_sdi', direction: 'in' },
  ];
}

/** Frozen built-in default ports for authored speaker hangs (`hang:<UUID>`). */
export function defaultPortsForHang(): CablePort[] {
  return [
    { id: 'speaker-in', label: 'Speaker In', connector: 'nl8_speakon', signal: 'audio_speaker', direction: 'in' },
    { id: 'speaker-thru', label: 'Speaker Thru', connector: 'nl8_speakon', signal: 'audio_speaker', direction: 'thru' },
    { id: 'power-in', label: 'Power In', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in' },
  ];
}

export type CableDevicePresetId =
  | 'power_distro'
  | 'dmx_splitter'
  | 'network_switch'
  | 'lighting_console'
  | 'video_processor'
  | 'adapter_xlr5_xlr3'
  | 'adapter_true1_edison'
  | 'fanout_socapex_6way'
  | 'generic';

export interface CableDevicePreset {
  id: CableDevicePresetId;
  label: string;
  description: string;
  create: (id?: string) => CableDevice;
}

export const CABLE_DEVICE_PRESETS: readonly CableDevicePreset[] = [
  {
    id: 'power_distro',
    label: 'Power Distro (60A 3φ)',
    description: 'Camlok 3φ input with 6× 20A L1–L3 branch outputs',
    create: (id = mintCableUuid()) => ({
      id,
      name: 'Stage Power Distro',
      role: 'infrastructure',
      category: 'power_distro',
      department: 'power',
      position: { x: -6, y: 0.6, z: -3 },
      locationLabel: 'Stage Left Wing',
      electrical: { voltageV: 208, maxAmps: 60, phases: 3, continuousFactor: 0.8 },
      ports: [
        { id: 'feed-in', label: '3φ Feeder In', connector: 'camlok', signal: 'power_ac_3p', direction: 'in', electrical: { voltageV: 208, maxAmps: 60, phases: 3, continuousFactor: 0.8 } },
        { id: 'out-1', label: 'Circuit 1 (L1)', connector: 'powercon_true1_out', signal: 'power_ac_1p', direction: 'out', phase: 'L1', electrical: { voltageV: 120, maxAmps: 20, phases: 1, continuousFactor: 0.8 } },
        { id: 'out-2', label: 'Circuit 2 (L2)', connector: 'powercon_true1_out', signal: 'power_ac_1p', direction: 'out', phase: 'L2', electrical: { voltageV: 120, maxAmps: 20, phases: 1, continuousFactor: 0.8 } },
        { id: 'out-3', label: 'Circuit 3 (L3)', connector: 'powercon_true1_out', signal: 'power_ac_1p', direction: 'out', phase: 'L3', electrical: { voltageV: 120, maxAmps: 20, phases: 1, continuousFactor: 0.8 } },
        { id: 'soca-1', label: 'Socapex A (6 ch)', connector: 'socapex_19', signal: 'power_ac_1p', direction: 'out', circuits: 6, electrical: { voltageV: 120, maxAmps: 20, phases: 1, continuousFactor: 0.8 } },
      ],
    }),
  },
  {
    id: 'dmx_splitter',
    label: 'DMX Opto-Splitter (1×4)',
    description: '1× XLR-5 In, 1× Thru, 4× optically isolated XLR-5 Outs',
    create: (id = mintCableUuid()) => ({
      id,
      name: 'DMX Opto-Splitter',
      role: 'fanout',
      category: 'dmx_splitter',
      department: 'lighting',
      position: { x: -4, y: 1.0, z: -2 },
      locationLabel: 'Dimmer Beach',
      ports: [
        { id: 'dmx-in', label: 'DMX In', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
        { id: 'dmx-thru', label: 'DMX Thru', connector: 'xlr5_f', signal: 'dmx512', direction: 'thru' },
        { id: 'out-1', label: 'Opto Out 1', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' },
        { id: 'out-2', label: 'Opto Out 2', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' },
        { id: 'out-3', label: 'Opto Out 3', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' },
        { id: 'out-4', label: 'Opto Out 4', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' },
        { id: 'power-in', label: 'Power In', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in', electrical: { loadWatts: 15 } },
      ],
      internals: [
        { fromPortId: 'dmx-in', toPortId: 'dmx-thru', signal: 'dmx512' },
        { fromPortId: 'dmx-in', toPortId: 'out-1', signal: 'dmx512' },
        { fromPortId: 'dmx-in', toPortId: 'out-2', signal: 'dmx512' },
        { fromPortId: 'dmx-in', toPortId: 'out-3', signal: 'dmx512' },
        { fromPortId: 'dmx-in', toPortId: 'out-4', signal: 'dmx512' },
      ],
    }),
  },
  {
    id: 'lighting_console',
    label: 'Lighting Console (FOH)',
    description: '2× XLR-5 DMX Outs + sACN Ethernet + TRUE1 Power In',
    create: (id = mintCableUuid()) => ({
      id,
      name: 'FOH Lighting Console',
      role: 'infrastructure',
      category: 'lighting_console',
      department: 'lighting',
      position: { x: 0, y: 1.1, z: 14 },
      locationLabel: 'FOH',
      ports: [
        { id: 'dmx-a', label: 'DMX Out A', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' },
        { id: 'dmx-b', label: 'DMX Out B', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' },
        { id: 'eth-1', label: 'sACN / Art-Net', connector: 'ethercon_rj45', signal: 'sacn_artnet', direction: 'bidir' },
        { id: 'power-in', label: 'Power In', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in', electrical: { loadWatts: 180 } },
      ],
    }),
  },
  {
    id: 'network_switch',
    label: 'Control Network Switch',
    description: '4× etherCON sACN/Control + 2× Fiber uplinks',
    create: (id = mintCableUuid()) => ({
      id,
      name: 'FOH Control Switch',
      role: 'infrastructure',
      category: 'network_switch',
      department: 'network',
      position: { x: 0.5, y: 0.9, z: 14 },
      locationLabel: 'FOH Rack',
      ports: [
        { id: 'eth-1', label: 'Port 1', connector: 'ethercon_rj45', signal: 'sacn_artnet', direction: 'bidir' },
        { id: 'eth-2', label: 'Port 2', connector: 'ethercon_rj45', signal: 'sacn_artnet', direction: 'bidir' },
        { id: 'eth-3', label: 'Port 3', connector: 'ethercon_rj45', signal: 'sacn_artnet', direction: 'bidir' },
        { id: 'eth-4', label: 'Port 4', connector: 'ethercon_rj45', signal: 'sacn_artnet', direction: 'bidir' },
        { id: 'sfp-1', label: 'Fiber Uplink A', connector: 'fiber_opticalcon', signal: 'ethernet_control', direction: 'bidir' },
        { id: 'sfp-2', label: 'Fiber Uplink B', connector: 'fiber_opticalcon', signal: 'ethernet_control', direction: 'bidir' },
      ],
    }),
  },
  {
    id: 'video_processor',
    label: 'LED Video Processor',
    description: 'SDI/HDMI inputs + 4× etherCON LED outputs',
    create: (id = mintCableUuid()) => ({
      id,
      name: 'LED Video Processor',
      role: 'infrastructure',
      category: 'video_processor',
      department: 'video',
      position: { x: 4, y: 1.0, z: -2 },
      locationLabel: 'Video World',
      ports: [
        { id: 'sdi-in', label: 'SDI In 1', connector: 'bnc_sdi', signal: 'video_sdi', direction: 'in' },
        { id: 'hdmi-in', label: 'HDMI In', connector: 'hdmi', signal: 'video_hdmi', direction: 'in' },
        { id: 'led-1', label: 'LED Port 1', connector: 'ethercon_rj45', signal: 'ethernet_control', direction: 'out' },
        { id: 'led-2', label: 'LED Port 2', connector: 'ethercon_rj45', signal: 'ethernet_control', direction: 'out' },
        { id: 'power-in', label: 'Power In', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in', electrical: { loadWatts: 65 } },
      ],
    }),
  },
  {
    id: 'adapter_xlr5_xlr3',
    label: 'Adapter: XLR-5 to XLR-3 DMX',
    description: 'Passive 5-pin to 3-pin DMX turnaround adapter',
    create: (id = mintCableUuid()) => ({
      id,
      name: 'XLR-5 to XLR-3 Adapter',
      role: 'adapter',
      category: 'adapter',
      department: 'lighting',
      ports: [
        { id: 'in-5p', label: 'XLR-5 In', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
        { id: 'out-3p', label: 'XLR-3 Out', connector: 'xlr3_f', signal: 'dmx512', direction: 'out' },
      ],
      internals: [
        { fromPortId: 'in-5p', toPortId: 'out-3p', signal: 'dmx512' },
      ],
    }),
  },
  {
    id: 'adapter_true1_edison',
    label: 'Adapter: Edison to TRUE1',
    description: 'Passive NEMA 5-20 to powerCON TRUE1 adapter',
    create: (id = mintCableUuid()) => ({
      id,
      name: 'Edison to TRUE1 Adapter',
      role: 'adapter',
      category: 'adapter',
      department: 'power',
      ports: [
        { id: 'edison-in', label: 'Edison 20A In', connector: 'edison_5_20', signal: 'power_ac_1p', direction: 'in', electrical: { voltageV: 120, maxAmps: 20, phases: 1, continuousFactor: 0.8 } },
        { id: 'true1-out', label: 'TRUE1 Out', connector: 'powercon_true1_out', signal: 'power_ac_1p', direction: 'out', electrical: { voltageV: 120, maxAmps: 20, phases: 1, continuousFactor: 0.8 } },
      ],
      internals: [
        { fromPortId: 'edison-in', toPortId: 'true1-out', signal: 'power_ac_1p' },
      ],
    }),
  },
  {
    id: 'fanout_socapex_6way',
    label: 'Fanout: Socapex 6-Way Breakout',
    description: '19-pin Socapex In (6 circuits) → 6× TRUE1 outputs on L1/L2/L3',
    create: (id = mintCableUuid()) => {
      const phases: CablePhase[] = ['L1', 'L2', 'L3', 'L1', 'L2', 'L3'];
      const outs: CablePort[] = phases.map((phase, idx) => ({
        id: `ckt-${idx + 1}`,
        label: `Breakout ${idx + 1} (${phase})`,
        connector: 'powercon_true1_out',
        signal: 'power_ac_1p',
        direction: 'out',
        phase,
        electrical: { voltageV: 120, maxAmps: 20, phases: 1, continuousFactor: 0.8 },
      }));
      const internals: CableDeviceInternalLink[] = phases.map((phase, idx) => ({
        fromPortId: 'soca-in',
        toPortId: `ckt-${idx + 1}`,
        fromCircuit: idx + 1,
        phase,
        signal: 'power_ac_1p',
      }));
      return {
        id,
        name: 'Socapex 6-Way Breakout',
        role: 'fanout',
        category: 'breakout',
        department: 'power',
        ports: [
          {
            id: 'soca-in',
            label: 'Socapex In (6×20A)',
            connector: 'socapex_19',
            signal: 'power_ac_1p',
            direction: 'in',
            circuits: 6,
            electrical: { voltageV: 120, maxAmps: 20, phases: 1, continuousFactor: 0.8 },
          },
          ...outs,
        ],
        internals,
      };
    },
  },
  {
    id: 'generic',
    label: 'Custom Infrastructure Device',
    description: 'Blank device with one configurable port',
    create: (id = mintCableUuid()) => ({
      id,
      name: 'Custom Infrastructure',
      role: 'infrastructure',
      category: 'other',
      department: 'other',
      ports: [
        { id: 'port-1', label: 'Port 1', connector: 'other', connectorLabel: 'Custom', signal: 'other', direction: 'bidir' },
      ],
    }),
  },
];

export type ResolvedTargetSource = 'device' | 'fixture' | 'wall' | 'hang' | 'truss' | 'deck' | 'prop' | 'model';
export type TargetWattsSource = 'fixture-catalog' | 'device-advisory' | 'unknown';

export interface ResolvedCableTarget {
  /** Canonical target key (`device:<UUID>`, `fixture:<unitId>`, `wall:<id>`, `hang:<UUID>`, etc.). */
  target: string;
  source: ResolvedTargetSource;
  label: string;
  /** Disambiguated display label (appends short durable tag when multiple targets share the same label). */
  displayLabel: string;
  sublabel?: string;
  position: CablePoint3D | null;
  /** Exact per-unit watts where known, or `null` when unknown. Never splits aggregate circuits. */
  watts: number | null;
  wattsSource: TargetWattsSource;
  ports: CablePort[];
  /** True when the unit still uses an ordinal key and will be assigned a durable UUID on first cable attach. */
  needsDurableId: boolean;
  fixture?: FixturePlacement;
  device?: CableDevice;
}

export interface ResolvedCableEndpointConnected {
  status: 'connected';
  endpoint: CableEndpoint;
  target: ResolvedCableTarget;
  port: CablePort;
  position: CablePoint3D | null;
}

export interface ResolvedCableEndpointDanglingTarget {
  status: 'dangling-target';
  endpoint: CableEndpoint;
  message: string;
}

export interface ResolvedCableEndpointDanglingPort {
  status: 'dangling-port';
  endpoint: CableEndpoint;
  target: ResolvedCableTarget;
  message: string;
}

export interface ResolvedCableEndpointOpen {
  status: 'open';
  message: string;
}

export type ResolvedCableEndpoint =
  | ResolvedCableEndpointConnected
  | ResolvedCableEndpointDanglingTarget
  | ResolvedCableEndpointDanglingPort
  | ResolvedCableEndpointOpen;

export interface ResolvedCableRun {
  run: CableRun;
  from: ResolvedCableEndpoint;
  to: ResolvedCableEndpoint;
  hasDangling: boolean;
  isComplete: boolean;
}

export interface ResolvedCableBook {
  targets: ResolvedCableTarget[];
  targetByKey: ReadonlyMap<string, ResolvedCableTarget>;
  runs: ResolvedCableRun[];
  hasUnauthoredStockHangs: boolean;
  summary: {
    deviceCount: number;
    runCount: number;
    connectedRunCount: number;
    danglingRunCount: number;
    openRunCount: number;
    danglingEndpointCount: number;
  };
}

function shortDurableTag(target: string): string {
  const idx = target.indexOf(':');
  const body = idx >= 0 ? target.slice(idx + 1) : target;
  if (UPPER_UUID_RE.test(body)) return `#${body.slice(0, 6)}`;
  return body.length <= 16 ? body : `${body.slice(0, 14)}…`;
}

function disambiguateLabels(targets: ResolvedCableTarget[]): void {
  const counts = new Map<string, number>();
  for (const item of targets) {
    const norm = item.label.trim().toLowerCase();
    counts.set(norm, (counts.get(norm) ?? 0) + 1);
  }
  for (const item of targets) {
    const norm = item.label.trim().toLowerCase();
    item.displayLabel = (counts.get(norm) ?? 0) > 1
      ? `${item.label} [${shortDurableTag(item.target)}]`
      : item.label;
  }
}

export function resolveCableTargets(
  sourceRig: RigConfig,
  stage?: NativeStage,
  book?: CableBookDocument,
): { targets: ResolvedCableTarget[]; hasUnauthoredStockHangs: boolean } {
  const { rig, hangs, props } = resolveStudioGeometry(sourceRig, stage?.layout);
  const unitPortMap = new Map<string, CablePort[]>(
    (book?.unitPorts ?? []).map((entry) => [entry.target, entry.ports]),
  );

  const targets: ResolvedCableTarget[] = [];

  // 1. Manually placed infrastructure devices, adapters, and fanouts.
  for (const device of book?.devices ?? []) {
    const target = cableDeviceTargetKey(device.id);
    // Prefer device-level loadWatts; otherwise sum rated input-port loads (e.g. console/splitter power-in presets).
    let loadWatts = device.electrical?.loadWatts;
    if (loadWatts === undefined) {
      let portLoadSum = 0;
      let hasPortLoad = false;
      for (const port of device.ports) {
        if (port.direction === 'in' && port.electrical?.loadWatts !== undefined) {
          portLoadSum += port.electrical.loadWatts;
          hasPortLoad = true;
        }
      }
      if (hasPortLoad) loadWatts = portLoadSum;
    }
    targets.push({
      target,
      source: 'device',
      label: device.name,
      displayLabel: device.name,
      sublabel: `${CABLE_CATEGORY_LABELS[device.category]}${device.locationLabel ? ` · ${device.locationLabel}` : ''}`,
      position: device.position ? { ...device.position } : null,
      watts: loadWatts !== undefined ? loadWatts : null,
      wattsSource: loadWatts !== undefined ? 'device-advisory' : 'unknown',
      ports: device.ports,
      needsDurableId: false,
      device,
    });
  }

  // 2. Installed rig fixtures (hung + floor) — coordinates from `placeFixtures`, per-unit watts from catalog.
  const podNames = new Map(rig.trussPods.map((pod) => [pod.id, pod.name]));
  for (const fixture of placeFixtures(rig)) {
    const key = `fixture:${fixture.unitId}`;
    const isDurable = UPPER_UUID_RE.test(fixture.unitId);
    const { watts, pf } = groupUnitWattsAndPf(fixture.group);
    const where = fixture.podId ? (podNames.get(fixture.podId) ?? fixture.podId) : 'Floor';
    const label = fixture.label?.trim() || `${where} · ${fixture.group.modelName} #${fixture.index + 1}`;
    const ports = unitPortMap.get(key) ?? defaultPortsForFixture(fixture.group.type, watts, pf);
    targets.push({
      target: key,
      source: 'fixture',
      label,
      displayLabel: label,
      sublabel: `U${fixture.universe}.${String(fixture.address).padStart(3, '0')} · ${fixture.group.modelName}`,
      position: { ...fixture.position },
      watts,
      wattsSource: 'fixture-catalog',
      ports,
      needsDurableId: !isDurable,
      fixture,
    });
  }

  // 3. LED walls (`wall:*`) — coordinates from `planWalls`; watts kept unknown (never split aggregate circuits).
  for (const { wall, frame } of planWalls(rig, stage)) {
    const key = `wall:${wall.id}`;
    const label = wall.label?.trim() || (wall.id === 'main-led' ? 'Main LED wall' : wall.id);
    targets.push({
      target: key,
      source: 'wall',
      label,
      displayLabel: label,
      sublabel: `LED wall · ${frame.width.toFixed(1)}×${frame.height.toFixed(1)} m`,
      position: { x: frame.x, y: frame.y, z: frame.z },
      watts: null,
      wattsSource: 'unknown',
      ports: unitPortMap.get(key) ?? defaultPortsForWall(),
      needsDurableId: false,
    });
  }

  // 4. Authored speaker hangs (`hang:<UUID>`) — stock hangs without durable IDs cannot be targeted until authored.
  const authoredHangs = stage?.layout?.hangs ?? [];
  const hasUnauthoredStockHangs = authoredHangs.length === 0 && (hangs?.length ?? 0) > 0;
  authoredHangs.forEach((hang, idx) => {
    if (!hang.id) return;
    const key = `hang:${hang.id.toUpperCase()}`;
    const label = `Speaker hang ${idx + 1}`;
    targets.push({
      target: key,
      source: 'hang',
      label,
      displayLabel: label,
      sublabel: `${hang.count} cabinets`,
      position: { x: hang.x, y: hang.y, z: hang.z },
      watts: null,
      wattsSource: 'unknown',
      ports: unitPortMap.get(key) ?? defaultPortsForHang(),
      needsDurableId: false,
    });
  });

  // 5. Trusses, decks, props, and 3D models (available for custom `unitPorts` attachments).
  for (const pod of rig.trussPods) {
    const key = trussOrganizationKey(pod.id, stage?.layout, sourceRig);
    targets.push({
      target: key,
      source: 'truss',
      label: pod.name,
      displayLabel: pod.name,
      sublabel: `Truss · ${pod.width.toFixed(1)} m`,
      position: { x: pod.x, y: pod.baseY, z: pod.z },
      watts: null,
      wattsSource: 'unknown',
      ports: unitPortMap.get(key) ?? [],
      needsDurableId: false,
    });
  }

  for (const deck of getPlatforms(rig)) {
    const key = `deck:${deck.id}`;
    targets.push({
      target: key,
      source: 'deck',
      label: deck.name,
      displayLabel: deck.name,
      sublabel: `Deck · ${deck.width.toFixed(1)}×${deck.depth.toFixed(1)} m`,
      position: { x: deck.x, y: deck.height, z: deck.z },
      watts: null,
      wattsSource: 'unknown',
      ports: unitPortMap.get(key) ?? [],
      needsDurableId: false,
    });
  }

  for (const prop of rig.props ?? []) {
    const key = `scenery:${prop.id}`;
    targets.push({
      target: key,
      source: 'prop',
      label: prop.id,
      displayLabel: prop.id,
      sublabel: 'Stage scenery',
      position: { x: prop.x, y: stageSurfaceHeight(rig, prop.x, prop.z), z: prop.z },
      watts: null,
      wattsSource: 'unknown',
      ports: unitPortMap.get(key) ?? [],
      needsDurableId: false,
    });
  }

  props.forEach((prop, idx) => {
    if (!prop.id) return;
    const key = `prop:${prop.id.toUpperCase()}`;
    const label = `Layout prop ${idx + 1}`;
    targets.push({
      target: key,
      source: 'prop',
      label,
      displayLabel: label,
      sublabel: prop.type,
      position: { x: prop.x, y: stageSurfaceHeight(rig, prop.x, prop.z), z: prop.z },
      watts: null,
      wattsSource: 'unknown',
      ports: unitPortMap.get(key) ?? [],
      needsDurableId: false,
    });
  });

  for (const model of stage?.layout?.models ?? []) {
    const key = `model:${model.id.toUpperCase()}`;
    targets.push({
      target: key,
      source: 'model',
      label: model.name,
      displayLabel: model.name,
      sublabel: model.role === 'performer' ? 'Performer model' : '3D model',
      position: { x: model.x, y: model.y, z: model.z },
      watts: null,
      wattsSource: 'unknown',
      ports: unitPortMap.get(key) ?? [],
      needsDurableId: false,
    });
  }

  disambiguateLabels(targets);
  return { targets, hasUnauthoredStockHangs };
}

function resolveEndpoint(
  endpoint: CableEndpoint | undefined,
  targetByKey: ReadonlyMap<string, ResolvedCableTarget>,
): ResolvedCableEndpoint {
  if (!endpoint) {
    return { status: 'open', message: 'Endpoint not connected' };
  }
  const target = targetByKey.get(endpoint.target);
  if (!target) {
    const hint = endpoint.labelSnapshot ? ` "${endpoint.labelSnapshot}"` : '';
    return {
      status: 'dangling-target',
      endpoint,
      message: `Dangling endpoint — target${hint} (${endpoint.target}) was removed. Close Gear and Undo (Ctrl+Z) to reconnect.`,
    };
  }
  const port = target.ports.find((p) => p.id === endpoint.portId);
  if (!port) {
    return {
      status: 'dangling-port',
      endpoint,
      target,
      message: `Port "${endpoint.portId}" is missing on ${target.displayLabel}.`,
    };
  }
  return {
    status: 'connected',
    endpoint,
    target,
    port,
    position: target.position,
  };
}

export function resolveCableBook(
  rig: RigConfig,
  stage?: NativeStage,
  book?: CableBookDocument,
): ResolvedCableBook {
  const { targets, hasUnauthoredStockHangs } = resolveCableTargets(rig, stage, book);
  const targetByKey = new Map(targets.map((t) => [t.target, t]));
  const runs: ResolvedCableRun[] = [];
  let connectedRunCount = 0;
  let danglingRunCount = 0;
  let openRunCount = 0;
  let danglingEndpointCount = 0;

  for (const run of book?.runs ?? []) {
    const from = resolveEndpoint(run.from, targetByKey);
    const to = resolveEndpoint(run.to, targetByKey);
    const fromDangling = from.status === 'dangling-target' || from.status === 'dangling-port';
    const toDangling = to.status === 'dangling-target' || to.status === 'dangling-port';
    if (fromDangling) danglingEndpointCount += 1;
    if (toDangling) danglingEndpointCount += 1;
    const hasDangling = fromDangling || toDangling;
    const isComplete = from.status === 'connected' && to.status === 'connected';
    if (hasDangling) danglingRunCount += 1;
    else if (isComplete) connectedRunCount += 1;
    else openRunCount += 1;
    runs.push({ run, from, to, hasDangling, isComplete });
  }

  return {
    targets,
    targetByKey,
    runs,
    hasUnauthoredStockHangs,
    summary: {
      deviceCount: book?.devices.length ?? 0,
      runCount: runs.length,
      connectedRunCount,
      danglingRunCount,
      openRunCount,
      danglingEndpointCount,
    },
  };
}

/**
 * Ensure a selected target has a permanent durable ID before storing a cable endpoint.
 * - For fixtures still using ordinal keys, mints an uppercase UUID via `editFixtureUnit`.
 * - For stage layout items missing `.id`, runs `identifyStageLayout`.
 * Returns the updated `rig`, `stage`, canonical durable `target` key, and `labelSnapshot`.
 */
export function ensureCableEndpointTarget(
  sourceRig: RigConfig,
  stage: NativeStage | undefined,
  selection: ResolvedCableTarget,
  legacyFixtureUuids?: Readonly<Record<string, string>>,
): { rig: RigConfig; stage: NativeStage | undefined; target: string; labelSnapshot: string } {
  let nextRig = sourceRig;
  let nextStage = stage;
  let targetKey = selection.target;

  if (selection.source === 'fixture' && selection.fixture) {
    const { group, index, podId, floor } = selection.fixture;
    // Re-locate against `nextRig` so attaching two fixtures from the same group in one edit
    // (e.g. Fixture #1 -> Fixture #2 daisy-chain) updates the latest group object cleanly.
    const liveUnit = placeFixtures(nextRig).find(
      (u) => u.floor === floor && u.podId === podId && u.group.id === group.id && u.index === index,
    );
    if (!liveUnit) {
      throw new Error('Selected fixture is no longer present in the rig.');
    }
    if (!UPPER_UUID_RE.test(liveUnit.unitId)) {
      const legacyKey = fixtureInterchangeKey(liveUnit.patch.scope, liveUnit.group.id, liveUnit.index);
      const preservedUuid = legacyFixtureUuids?.[legacyKey];
      const edited = editFixtureUnit(nextRig, liveUnit, {}, preservedUuid);
      const normalizeGroup = <T extends FixturePlacement['group']>(item: T): T => {
        if (item.id !== group.id) return item;
        const overrides = item.unitOverrides?.map((ov) =>
          ov.index === index && ov.unitId ? { ...ov, unitId: ov.unitId.toUpperCase() } : ov,
        );
        return overrides ? { ...item, unitOverrides: overrides } : item;
      };
      nextRig = floor
        ? { ...edited, floorFx: edited.floorFx.map(normalizeGroup) }
        : {
            ...edited,
            trussPods: edited.trussPods.map((pod) =>
              pod.id !== podId ? pod : { ...pod, fixtures: pod.fixtures.map(normalizeGroup) },
            ),
          };
      const placed = placeFixtures(nextRig).find(
        (u) => u.floor === floor && u.podId === podId && u.group.id === group.id && u.index === index,
      );
      if (!placed || !UPPER_UUID_RE.test(placed.unitId)) {
        throw new Error('Could not assign a durable UUID to the selected fixture.');
      }
      targetKey = `fixture:${placed.unitId}`;
    } else {
      targetKey = `fixture:${liveUnit.unitId}`;
    }
  } else if (
    nextStage?.layout &&
    (selection.source === 'truss' || selection.source === 'hang' || selection.source === 'prop' || selection.source === 'model')
  ) {
    const identified = identifyStageLayout(nextStage, nextRig, legacyFixtureUuids);
    if (identified !== nextStage) {
      nextStage = identified;
    }
    if (selection.source === 'truss' && targetKey.startsWith('truss:layout-truss-')) {
      const ordinal = Number(targetKey.slice('truss:layout-truss-'.length));
      const span = Number.isInteger(ordinal) && ordinal >= 1 ? nextStage?.layout?.trusses?.[ordinal - 1] : undefined;
      if (span?.id) targetKey = `span:${span.id.toUpperCase()}`;
    }
  }

  return {
    rig: nextRig,
    stage: nextStage,
    target: targetKey,
    labelSnapshot: sanitizeLabelSnapshot(selection.label) || targetKey.slice(0, MAX_LABEL_SNAPSHOT_CODEPOINTS),
  };
}

/** Collect every `wall:<id>` referenced in `cableBook` so `createSecondaryWall` never reuses a deleted wall's ID. */
export function cableBookReferencedWallIds(book?: CableBookDocument): Set<string> {
  const ids = new Set<string>();
  if (!book) return ids;
  const record = (target?: string) => {
    if (target && target.startsWith('wall:')) ids.add(target.slice(5));
  };
  for (const run of book.runs) {
    record(run.from?.target);
    record(run.to?.target);
  }
  for (const entry of book.unitPorts ?? []) record(entry.target);
  return ids;
}

// ── Pure immutable mutation helpers ──────────────────────────────────────────

export function addCableDevice(book: CableBookDocument | undefined, device: CableDevice): CableBookDocument {
  const base = book ?? createEmptyCableBook();
  return { ...base, devices: [...base.devices, device] };
}

export function updateCableDevice(
  book: CableBookDocument,
  deviceId: string,
  updater: (device: CableDevice) => CableDevice,
): CableBookDocument {
  let nextName: string | undefined;
  const devices = book.devices.map((d) => {
    if (d.id !== deviceId) return d;
    const updated = updater(d);
    if (updated.name !== d.name) nextName = updated.name;
    return updated;
  });
  if (!nextName) return { ...book, devices };
  const snapshot = sanitizeLabelSnapshot(nextName);
  const targetKey = cableDeviceTargetKey(deviceId);
  const runs = book.runs.map((run) => {
    const fromMatch = run.from?.target === targetKey;
    const toMatch = run.to?.target === targetKey;
    if (!fromMatch && !toMatch) return run;
    return {
      ...run,
      ...(fromMatch ? { from: { ...run.from!, labelSnapshot: snapshot || run.from!.labelSnapshot } } : {}),
      ...(toMatch ? { to: { ...run.to!, labelSnapshot: snapshot || run.to!.labelSnapshot } } : {}),
    };
  });
  return { ...book, devices, runs };
}

/**
 * Remove a manually placed infrastructure device while intentionally preserving all cable runs
 * referencing it so dangling endpoint warnings surface and Undo reconnects to the original ID.
 */
export function removeCableDevice(book: CableBookDocument, deviceId: string): CableBookDocument | undefined {
  const removed = book.devices.find((d) => d.id === deviceId);
  const snapshot = removed ? sanitizeLabelSnapshot(removed.name) : '';
  const targetKey = cableDeviceTargetKey(deviceId);
  const runs = removed && snapshot
    ? book.runs.map((run) => {
        const fromMatch = run.from?.target === targetKey;
        const toMatch = run.to?.target === targetKey;
        if (!fromMatch && !toMatch) return run;
        return {
          ...run,
          ...(fromMatch ? { from: { ...run.from!, labelSnapshot: snapshot } } : {}),
          ...(toMatch ? { to: { ...run.to!, labelSnapshot: snapshot } } : {}),
        };
      })
    : book.runs;
  return normalizeCableBook({
    ...book,
    devices: book.devices.filter((d) => d.id !== deviceId),
    runs,
  });
}

/**
 * Signal for a run being authored: an explicit user choice wins, otherwise the
 * signal of the active source port, otherwise DMX512.
 */
export function resolveNewRunSignal(
  activePort: { readonly signal: CableSignal } | undefined,
  override: CableSignal | null | undefined,
): CableSignal {
  return override ?? activePort?.signal ?? 'dmx512';
}

export function addCableRun(book: CableBookDocument | undefined, run: CableRun): CableBookDocument {
  const base = book ?? createEmptyCableBook();
  return { ...base, runs: [...base.runs, run] };
}

export function updateCableRun(
  book: CableBookDocument,
  runId: string,
  updater: (run: CableRun) => CableRun,
): CableBookDocument {
  return {
    ...book,
    runs: book.runs.map((r) => (r.id === runId ? updater(r) : r)),
  };
}

export function removeCableRun(book: CableBookDocument, runId: string): CableBookDocument | undefined {
  return normalizeCableBook({
    ...book,
    runs: book.runs.filter((r) => r.id !== runId),
  });
}
