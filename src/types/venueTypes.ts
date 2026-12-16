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

export type VenueDisplayUnits = 'm' | 'ft';

export type VenueSightlineTargetKind = 'stage_lip' | 'performer' | 'led_center' | 'custom';

export type VenueSightlinePosture = 'seated' | 'standing' | 'wheelchair';

export type VenueAccessEdge = 'front' | 'back' | 'left' | 'right';

export type VenueHandrails = 'both' | 'left' | 'right' | 'none';

export type VenueDrapeKind = 'leg' | 'border' | 'traveler' | 'backdrop' | 'cyclorama' | 'scrim' | 'masking';

export type VenueDrapeFabric = 'velvet' | 'commando' | 'scrim_black' | 'scrim_white' | 'scrim_silver' | 'cyclorama';

export interface VenueSightlineCriteria {
  eyeHeightSeatedM?: number;
  eyeHeightStandingM?: number;
  eyeHeightWheelchairM?: number;
  headAboveEyeM?: number;
  grazingMarginM?: number;
  maxDownAngleDeg?: number;
  maxUpAngleDeg?: number;
  maxHorizontalAngleDeg?: number;
}

export interface VenueSightlineTarget {
  id: string;
  label: string;
  kind?: VenueSightlineTargetKind;
  x: number;
  y: number;
  z: number;
}

export interface VenueSightlineSeatRef {
  blockId: string;
  row: number;
  seat: number;
}

export interface VenueSightlineViewpoint {
  id: string;
  label: string;
  posture: VenueSightlinePosture;
  seatRef?: VenueSightlineSeatRef;
  wheelchairSpotId?: string;
  /** Floor position in metres; posture eye height (or `eyeHeightOverrideM`) is added vertically. */
  position?: { x: number; y: number; z: number };
  eyeHeightOverrideM?: number;
}

export interface VenueSightlines {
  /** Display units only; all persisted values stay in metres. */
  units?: VenueDisplayUnits;
  criteria?: VenueSightlineCriteria;
  targets?: VenueSightlineTarget[];
  viewpoints?: VenueSightlineViewpoint[];
}

export interface VenueStair {
  id: string;
  label: string;
  /** Deck ID (`rig.platforms[].id`, or `'main-deck'` for single-deck rigs). Mutually exclusive with `origin`. */
  deckId?: string;
  /** Deck edge (`left` = -X, `right` = +X, `front` = +Z, `back` = -Z). Required with `deckId`. */
  edge?: VenueAccessEdge;
  /** Signed offset along the edge centre (positive toward +X or +Z). */
  offsetAlongEdgeM?: number;
  /** Bottom landing anchor for free-standing stairs (`origin.y` = bottom elevation). Mutually exclusive with `deckId`. */
  origin?: { x: number; y: number; z: number };
  yawDeg?: number;
  /** Top elevation in metres (required for free-standing stairs; forbidden when deck-anchored). */
  topY?: number;
  /** Optional top landing depth in metres for free-standing stairs. */
  topLandingM?: number;
  widthM: number;
  maxRiserM?: number;
  treadDepthM?: number;
  handrails?: VenueHandrails;
}

export interface VenueRamp {
  id: string;
  label: string;
  deckId?: string;
  edge?: VenueAccessEdge;
  offsetAlongEdgeM?: number;
  origin?: { x: number; y: number; z: number };
  yawDeg?: number;
  topY?: number;
  widthM: number;
  /** Horizontal run per unit rise (e.g. `12` = 1:12 slope), excluding landings. Straight runs only. */
  slopeRatio: number;
  maxRisePerRunM?: number;
  intermediateLandingM?: number;
  topLandingM?: number;
  bottomLandingM?: number;
  handrails?: VenueHandrails;
  curbHeightM?: number;
}

export interface VenueDrape {
  id: string;
  label: string;
  kind: VenueDrapeKind;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  bottomY: number;
  heightM: number;
  fullness?: number;
  curveDepthM?: number;
  fabric?: VenueDrapeFabric;
  color?: string;
  /** Defaults to `false` for scrims and `true` for opaque fabrics. Never enters laser safety or Measure rays. */
  occludesSightlines?: boolean;
}

export interface VenueArchitecture {
  shell?: VenueShell;
  seating?: VenueSeating;
  /** Venue V5 sightline targets, viewpoints, and local planning criteria (Show v29). */
  sightlines?: VenueSightlines;
  /** Single venue-level switch: when true, hides automatic deck access flights & legacy XR steps. */
  replaceAutoAccess?: boolean;
  /** Venue V5 parametric stairs built on `buildDeckAccess` (Show v29). */
  stairs?: VenueStair[];
  /** Venue V5 straight parametric ramps (Show v29). */
  ramps?: VenueRamp[];
  /** Venue V5 soft-goods drapes (Show v29). */
  drapes?: VenueDrape[];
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
