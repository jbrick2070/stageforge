/**
 * Venue V4 authored architecture & occupied seating types (Show v28).
 * Type-only module (0 B runtime) shared across schema validation, geometry/ray resolution,
 * lazy 3D mesh builders, Stage Designer, Measure, Preflight, and XR.
 */

export type VenueWallMaterial = 'plaster' | 'concrete' | 'acoustic' | 'dark' | 'wood';

export type VenueOpeningKind = 'single_door' | 'double_door' | 'loading_door' | 'opening';

export type VenueSeatingMaterialStyle = 'arena' | 'theatre' | 'club';

export type VenueAisleKind = 'vertical' | 'cross';

export interface VenueWallOpening {
  id: string;
  kind: VenueOpeningKind;
  /** Distance in metres from wall start `(x1, z1)` to the near jamb. */
  startOffsetM: number;
  widthM: number;
  heightM: number;
  /** Bottom sill height in metres relative to the wall's `baseY` (default `0`). */
  sillM?: number;
  label?: string;
}

export interface VenueWallSegment {
  id: string;
  label?: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  /** Wall base elevation in metres (default `0`, range `[0, 40]`). */
  baseY?: number;
  height: number;
  /** Total wall thickness in metres centred on the authored line (default `0.3`, range `[0.05, 3.0]`). */
  thickness?: number;
  material?: VenueWallMaterial;
  openings?: VenueWallOpening[];
}

export interface VenueCeiling {
  heightM: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  material?: VenueWallMaterial;
}

export interface VenueShell {
  /** When true, hides procedural venue walls & ceiling and disables procedural wall/ceiling ray planes. */
  replaceProcedural?: boolean;
  walls?: VenueWallSegment[];
  ceiling?: VenueCeiling;
}

export interface VenueSeatingAisle {
  id: string;
  kind: VenueAisleKind;
  /** 1-based seat index (for `vertical`, `1..seatsPerRow - 1`) or row index (for `cross`, `1..rows - 1`). */
  afterIndex: number;
  widthM: number;
}

export interface VenueWheelchairSpot {
  id: string;
  /** 1-based starting row (`1..rows`). */
  row: number;
  /** 1-based starting seat (`1..seatsPerRow`). */
  seat: number;
  /** Number of consecutive seat pitches occupied (`1..6`), never crossing a vertical aisle. */
  spanSeats: number;
  /** Number of consecutive row pitches occupied (`1..4`, default `1`), never crossing a cross aisle. */
  spanRows?: number;
  label?: string;
}

export interface VenueRemovedSeat {
  /** 1-based row (`1..rows`). */
  row: number;
  /** 1-based seat (`1..seatsPerRow`). */
  seat: number;
}

export interface VenueSeatingBlock {
  id: string;
  label: string;
  /** Front-centre of Row 1 floor/tier base. At `yawDeg = 0`, audience faces `-Z` and Seat 1 is at lowest X. */
  origin: { x: number; y: number; z: number };
  yawDeg: number;
  rows: number;
  seatsPerRow: number;
  rowPitchM: number;
  seatPitchM: number;
  risePerRowM: number;
  aisles?: VenueSeatingAisle[];
  wheelchairSpots?: VenueWheelchairSpot[];
  removedSeats?: VenueRemovedSeat[];
  materialStyle?: VenueSeatingMaterialStyle;
}

export interface VenueSeating {
  /** When true, hides procedural theatre/arena seating, suppresses generated theatre seated crowd, and rejects explicit seated theatre placements. */
  replaceProcedural?: boolean;
  blocks: VenueSeatingBlock[];
}

export interface VenueArchitecture {
  shell?: VenueShell;
  seating?: VenueSeating;
}

export interface VenueSeatingBlockInventory {
  readonly blockId: string;
  readonly label: string;
  readonly gridCells: number;
  readonly regularSeats: number;
  readonly wheelchairSpots: number;
  readonly wheelchairCoveredCells: number;
  readonly removedSeats: number;
  readonly totalCapacity: number;
}

export interface VenueSeatingInventory {
  readonly blocks: readonly VenueSeatingBlockInventory[];
  readonly gridCells: number;
  readonly regularSeats: number;
  readonly wheelchairSpots: number;
  readonly wheelchairCoveredCells: number;
  readonly removedSeats: number;
  readonly totalCapacity: number;
  /** Planning guidance note for seat counts and accessibility layouts. */
  readonly planningNote: string;
}
