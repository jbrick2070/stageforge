/**
 * Show v27 Cable Book types (Waves J & K: G1 devices/ports/runs, G2 routes/diagnostics, G3 schedules/diagrams).
 *
 * Type-only module so `src/data/showFile.ts` can reference `CableBookDocument` with zero runtime startup bytes.
 */

export type CableConnector =
  | 'xlr3_m'
  | 'xlr3_f'
  | 'xlr4_m'
  | 'xlr4_f'
  | 'xlr5_m'
  | 'xlr5_f'
  | 'trs_quarter'
  | 'nl4_speakon'
  | 'nl8_speakon'
  | 'powercon_true1_in'
  | 'powercon_true1_out'
  | 'powercon_blue'
  | 'powercon_grey'
  | 'edison_5_15'
  | 'edison_5_20'
  | 'l6_20'
  | 'l6_30'
  | 'l14_30'
  | 'l21_30'
  | 'stage_pin_20'
  | 'stage_pin_60'
  | 'schuko'
  | 'cee_16_1p'
  | 'cee_32_1p'
  | 'cee_32_3p'
  | 'cee_63_3p'
  | 'cee_125_3p'
  | 'socapex_19'
  | 'camlok'
  | 'ethercon_rj45'
  | 'fiber_opticalcon'
  | 'fiber_lc'
  | 'bnc_sdi'
  | 'hdmi'
  | 'other';

export type CableSignal =
  | 'dmx512'
  | 'rdm'
  | 'sacn_artnet'
  | 'ethernet_control'
  | 'power_ac_1p'
  | 'power_ac_3p'
  | 'power_dc'
  | 'audio_line'
  | 'audio_mic'
  | 'audio_speaker'
  | 'audio_aes_dante'
  | 'video_sdi'
  | 'video_hdmi'
  | 'video_fiber'
  | 'timecode_ltc'
  | 'intercom'
  | 'other';

export type CablePortDirection = 'in' | 'out' | 'thru' | 'bidir';
export type CablePhase = 'L1' | 'L2' | 'L3';
export type CableDepartment = 'lighting' | 'power' | 'audio' | 'video' | 'network' | 'rigging' | 'control' | 'other';
export type CableDeviceRole = 'infrastructure' | 'adapter' | 'fanout';

export type CableDeviceCategory =
  | 'power_distro'
  | 'dimmer_rack'
  | 'breaker_panel'
  | 'lighting_console'
  | 'dmx_node'
  | 'dmx_splitter'
  | 'network_switch'
  | 'video_processor'
  | 'audio_console'
  | 'stagebox'
  | 'amp_rack'
  | 'adapter'
  | 'fanout'
  | 'breakout'
  | 'junction'
  | 'other';

export type CableInstallation = 'free_air' | 'bundled' | 'conduit' | 'truss_loom' | 'floor_ramp';

/**
 * Optional advisory electrical rating on a port or infrastructure device.
 * - `maxAmps` is capacity (per circuit when `circuits > 1` on multi-circuit connectors like Socapex).
 * - `loadWatts` is advisory/equipment load shown as "not in power report"; it is NEVER added to `powerReport.ts`.
 * - Any omitted field is treated explicitly as unknown in G2 diagnostics.
 */
export interface CableElectricalRating {
  voltageV?: number;
  maxAmps?: number;
  phases?: 1 | 3;
  continuousFactor?: number;
  loadWatts?: number;
  powerFactor?: number;
}

export interface CablePort {
  id: string;
  label: string;
  connector: CableConnector;
  /** Optional custom connector description when `connector === 'other'`. */
  connectorLabel?: string;
  signal: CableSignal;
  direction: CablePortDirection;
  phase?: CablePhase;
  /** Multi-circuit count (e.g. 6 for 19-pin Socapex). When set, `electrical` applies per circuit. */
  circuits?: number;
  electrical?: CableElectricalRating;
  notes?: string;
}

/** Explicit internal link for adapters, fanouts, breakouts, and opto-splitters. */
export interface CableDeviceInternalLink {
  fromPortId: string;
  toPortId: string;
  fromCircuit?: number;
  toCircuit?: number;
  phase?: CablePhase;
  signal?: CableSignal;
  notes?: string;
}

export interface CablePoint3D {
  x: number;
  y: number;
  z: number;
}

export interface CableDevice {
  id: string;
  name: string;
  role: CableDeviceRole;
  category: CableDeviceCategory;
  department: CableDepartment;
  position?: CablePoint3D;
  locationLabel?: string;
  profileId?: string;
  electrical?: CableElectricalRating;
  ports: CablePort[];
  internals?: CableDeviceInternalLink[];
  notes?: string;
}

/** Optional explicit port list overriding or extending built-in default ports on a durable rig/stage target. */
export interface CableUnitPorts {
  /** Prefixed durable target key (`fixture:<UUID>`, `wall:<id>`, `hang:<UUID>`, `span:<UUID>`, `truss:<id>`, `prop:<UUID>`, `model:<id>`, `deck:<id>`, `scenery:<id>`). */
  target: string;
  ports: CablePort[];
}

/**
 * Durable cable endpoint referencing either a manually placed `device:<UUID>` or an existing
 * `organizationObjects` durable target (`fixture:<UUID>`, `wall:<id>`, `hang:<UUID>`, etc.) plus `portId`.
 * `labelSnapshot` is display-only fallback when dangling after target removal — never used for resolution.
 */
export interface CableEndpoint {
  target: string;
  portId: string;
  labelSnapshot?: string;
}

export interface CableRedundancy {
  id: string;
  kind: 'ring' | 'backup';
}

export interface CableRun {
  id: string;
  cableNumber?: string;
  label?: string;
  signal: CableSignal;
  /** Optional so unfinished ("never connected") runs stay distinct from target-deleted dangling ends. */
  from?: CableEndpoint;
  to?: CableEndpoint;
  media?: string;
  gaugeAwg?: number;
  crossSectionMm2?: number;
  conductorCount?: number;
  maxAmps?: number;
  maxLengthM?: number;
  voltageDropPerAmpM?: number;
  /** Optional explicit total length override in metres (G2). */
  lengthOverrideM?: number;
  waypoints?: CablePoint3D[];
  dropFromM?: number;
  dropToM?: number;
  slackM?: number;
  stockTableId?: string;
  profileId?: string;
  installation?: CableInstallation;
  redundancy?: CableRedundancy;
  diagramGroup?: string;
  notes?: string;
}

export interface CableStockTable {
  id: string;
  name: string;
  signal?: CableSignal;
  /** Allowed to be empty (`[]`) for G2 empty-stock-table diagnostics. */
  lengthsM: number[];
}

export interface CableInstallationDerating {
  free_air?: number;
  bundled?: number;
  conduit?: number;
  truss_loom?: number;
  floor_ramp?: number;
}

export interface CableRuleProfile {
  id: string;
  name: string;
  signal?: CableSignal;
  maxRunLengthM?: number;
  maxVoltageDropWarnPct?: number;
  maxVoltageDropFailPct?: number;
  maxLoadUtilization?: number;
  maxDmxFixturesPerRun?: number;
  maxBranchCurrentA?: number;
  allowNetworkRing?: boolean;
  installationDerating?: CableInstallationDerating;
  notes?: string;
}

export interface CableBookSettings {
  defaultSlackM?: number;
  autoVerticalDrop?: boolean;
  defaultStockTableId?: string;
  defaultInstallation?: CableInstallation;
  defaultProfileId?: string;
  diagramDenseThreshold?: number;
}

export interface CableBookDocument {
  devices: CableDevice[];
  runs: CableRun[];
  unitPorts?: CableUnitPorts[];
  stockTables?: CableStockTable[];
  profiles?: CableRuleProfile[];
  settings?: CableBookSettings;
}
