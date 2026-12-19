import { fixtureInterchangeKey, fixtureScope, FLOOR_FIXTURE_SCOPE } from './dmxPatch';
import { LIVE_WALL_URL } from './liveWall';
import { LATEST_SHOW_SCHEMA_VERSION, SHOW_SCHEMA_VERSIONS, showSchemaUrl, type ShowSchemaVersion } from '../schemas/registry';
import type { CableBookDocument } from '../types/cableBookTypes';
import type { StageAvConfig, WallSupportKind } from '../types/avTypes';
import type { VenueArchitecture } from '../types/venueTypes';
import type { AudioLtcConfig, SpectacleBinding, SpectacleDocument, SpectacleShowFields } from '../types/spectacleTypes';
import {
  cloneAudioLtc,
  hasMeaningfulAudioLtc,
  hasMeaningfulSpectacleBinding,
  normalizeSpectacle,
  normalizeSpectacleBinding,
  spectacleProgramIds,
  validateSpectacleSemantics,
  type SpectacleBindingSite,
} from './spectacleSemantics';
import {
  cloneShowCameraShot,
  hasCameraShotV30Fields,
  hasNonZeroCameraLookVector,
  type CameraShotBinding,
  type ShowCameraShot,
} from './cameraShotTypes';
import { isDefaultConcertOptics, normalizeConcertOptics } from './concertOptics';
import { isFullLookSnapshot } from './cueLook';
import type { ModelBounds, ModelSourceUnit } from './userGlb';
import { checkOrganization, type StageOrganization } from './stageOrganization';
import type { BumpState, CameraPreset, MusicRef, RigConfig, ScreenRef, ShowCue, ShowState } from '../types/show';
import type { CueFadeDescriptor } from './cueFade';
import { fixtureUnitOverrideLevel } from './fixturePlacement';
import { parseRigJson } from './rigImport';
import { readJsonSource } from './jsonSource';
import { hasExtendedDmx, MAX_LOGICAL_DMX_UNIVERSE } from './dmxUniverses';
import { focusMarks } from '../engine/focusAim';
import { laserProjectors, remapLaserReferences } from './laserProjectors';
import { defaultSpeakerHangs, hasV30StageContent, hasV31StageContent, hasVenueContent, hasVenueV5Content, layoutObjects, pruneStageAv, pruneVenueArchitecture, resolveStudioGeometry } from './studioGeometry';
import {
  allowsNegativeAmount,
  HAZE_MIN_ATTACK_MS,
  HAZE_MIN_RELEASE_MS,
  isValidAudioTargetParam,
} from '../engine/audioModulation';
import { hasAdditionalCrowdCharacters } from './crowdSettings';
import { crowdShowVersion, resolveCrowdLayout, type CrowdLayout } from './crowdPlacement';

export type { MusicRef, ScreenRef } from '../types/show';
export const MAX_SHOW_JSON_BYTES = 32 * 1024 * 1024;
export const MAX_PASSTHROUGH_BYTES = 8 * 1024 * 1024;
export const SHOW_SCHEMA_URL = showSchemaUrl(1);
export const V4_SCHEMA_URL = showSchemaUrl(4);
export const V5_SCHEMA_URL = showSchemaUrl(5);
export const V6_SCHEMA_URL = showSchemaUrl(6);
export const V7_SCHEMA_URL = showSchemaUrl(7);
export const V8_SCHEMA_URL = showSchemaUrl(8);
export const V9_SCHEMA_URL = showSchemaUrl(9);
export const V10_SCHEMA_URL = showSchemaUrl(10);
export const V11_SCHEMA_URL = showSchemaUrl(11);
export const V12_SCHEMA_URL = showSchemaUrl(12);
export const V13_SCHEMA_URL = showSchemaUrl(13);
export const V14_SCHEMA_URL = showSchemaUrl(14);
export const V15_SCHEMA_URL = showSchemaUrl(15);
export const V16_SCHEMA_URL = showSchemaUrl(16);
export const V17_SCHEMA_URL = showSchemaUrl(17);
export const V18_SCHEMA_URL = showSchemaUrl(18);
export const V19_SCHEMA_URL = showSchemaUrl(19);
export const V20_SCHEMA_URL = showSchemaUrl(20);
export const V21_SCHEMA_URL = showSchemaUrl(21);
export const V22_SCHEMA_URL = showSchemaUrl(22);
export const V23_SCHEMA_URL = showSchemaUrl(23);
export const V24_SCHEMA_URL = showSchemaUrl(24);
export const V25_SCHEMA_URL = showSchemaUrl(25);

export type SmpteFrameRate = 24 | 25 | 29.97 | 30;

export interface MvrFixtureSpec {
  spec: string;
  mode: string;
}

export interface MvrPassthrough {
  userData?: string[];
  auxData?: string[];
  sceneNodes?: string[];
  objectExtras?: Record<string, string[]>;
}

export interface MvrInterchange {
  uuids?: Record<string, string>;
  synthetic?: string[];
  fixtureSpecs?: Record<string, MvrFixtureSpec>;
  passthrough?: MvrPassthrough;
}

export interface ShowInterchange {
  mvr?: MvrInterchange;
}

export interface StageLayoutModel {
  id: string;
  name: string;
  assetSha256: string;
  role?: 'performer';
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  scale: number;
  sourceUnit: ModelSourceUnit;
  autoGround: boolean;
  bounds: ModelBounds;
}

export interface NativeStage {
  format: 'stageforge-native-stage';
  version: 1;
  walls: Array<{
    id: string;
    label?: string;
    x?: number;
    y?: number;
    z?: number;
    yaw?: number;
    pitch?: number;
    roll?: number;
    width?: number;
    height?: number;
    support?: WallSupportKind;
  }>;
  screenEvents: Array<Omit<ScreenRef, 'target'> & { target: string; atMs: number }>;
  organization?: StageOrganization;
  /** Optional Venue V4 authored shell (walls/doors/ceiling) and seating (Show v28). */
  venue?: VenueArchitecture;
  /** Optional Wave N AV projectors and multi-surface video mappings (Show v30). */
  av?: StageAvConfig;
  layout?: {
    replace?: boolean;
    trusses?: Array<{ id?: string; x: number; z: number; endX: number; endZ: number; height: number }>;
    hangs?: Array<{ id?: string; x: number; y: number; z: number; yaw: number; tilt: number; count: number; splay: number }>;
    props?: Array<{ id?: string; x: number; z: number; type: 'inflatable' | 'scenic'; height: number }>;
    models?: StageLayoutModel[];
  };
}

export interface ShowControls {
  camera: CameraPreset;
  volume: number;
}

export interface TimelineEvent {
  atMs: number;
  look?: Partial<ShowState>;
  cueFade?: CueFadeDescriptor;
  cueId?: string | null;
  camera?: CameraPreset;
  shot?: CameraShotBinding;
  volume?: number;
  bump?: BumpState;
  music?: MusicRef;
  screen?: ScreenRef;
  /** Optional preview-only spectacle program starts/stops (Show v24). */
  spectacle?: SpectacleBinding;
}

export interface ShowTimeline {
  durationMs: number;
  events: TimelineEvent[];
  frameRate?: SmpteFrameRate;
  timecodeOffsetMs?: number;
}

export interface ShowMedia {
  music: MusicRef;
  screen: ScreenRef;
}

/** Distinct clip names that AV video mappings point at (the mapping source carries no kind). */
export function avMappingMediaNames(stage: NativeStage | undefined): Set<string> {
  const names = new Set<string>();
  for (const mapping of stage?.av?.videoMappings ?? []) {
    if (mapping.source?.mediaName) names.add(mapping.source.mediaName);
  }
  return names;
}

/** Playback order for a mapping clip name: video first, then image (same as the live media resolver). */
export const AV_MAPPING_MEDIA_KINDS = ['video', 'image'] as const;

export interface AvMappingMediaResolution {
  /** Linked asset key for each mapping clip name; absent when no video/image is linked. */
  resolved: Map<string, string>;
  /** Names with no linked video or image. */
  missing: string[];
  /** Names linked as both a video and an image; the video is used. */
  ambiguous: string[];
}

/** The one resolver for mapping-only clips, shared by save, open, recovery, relink and missing-file reports. */
export function resolveAvMappingMedia(
  stage: NativeStage | undefined, has: (key: string) => boolean,
): AvMappingMediaResolution {
  const resolved = new Map<string, string>();
  const missing: string[] = [];
  const ambiguous: string[] = [];
  for (const name of avMappingMediaNames(stage)) {
    const linked = AV_MAPPING_MEDIA_KINDS.map(kind => kind + ':' + name).filter(has);
    if (linked.length) resolved.set(name, linked[0]);
    else missing.push(name);
    if (linked.length > 1) ambiguous.push(name);
  }
  return { resolved, missing, ambiguous };
}

/**
 * Files a show needs. When `has` is supplied, AV mapping clips are included too: linked ones by their
 * resolved key, unlinked ones as `video:<name>` so callers report them as missing.
 */
export function referencedFiles(
  media: ShowMedia | undefined, cues: ShowCue[], timeline?: ShowTimeline, stage?: NativeStage,
  has?: (key: string) => boolean,
) {
  const refs = [media?.music, media?.screen, ...cues.map(cue => cue.screen),
    ...(timeline?.events.flatMap(event => [event.music, event.screen]) ?? []), ...(stage?.screenEvents ?? [])];
  const keys = new Set<string>();
  for (const ref of refs) {
    if (ref && (ref.kind === 'file' || ref.kind === 'image' || ref.kind === 'video')) {
      keys.add(ref.kind + ':' + ref.name);
    }
  }
  if (has) {
    const { resolved, missing } = resolveAvMappingMedia(stage, has);
    for (const key of resolved.values()) keys.add(key);
    for (const name of missing) keys.add('video:' + name);
  }
  return keys;
}

export interface StageForgeShowFile {
  $schema: ReturnType<typeof showSchemaUrl>;
  format: 'stageforge-show';
  version: ShowSchemaVersion;
  rig: RigConfig;
  cues: ShowCue[];
  look: ShowState;
  activeCueId: string | null;
  controls?: ShowControls;
  timeline?: ShowTimeline;
  media?: ShowMedia;
  stage?: NativeStage;
  crowd?: CrowdLayout;
  interchange?: ShowInterchange;
  cameraShots?: ShowCameraShot[];
  /** Optional preview-only spectacle layer (Show v24). Never a firing or flight system. */
  spectacle?: SpectacleDocument;
  /** Optional audio LTC chase settings (Show v24, Studio/Desktop only). */
  audioLtc?: AudioLtcConfig;
  /** Optional cable book: infrastructure devices, ports, runs, routes and rules (Show v27). */
  cableBook?: CableBookDocument;
}

// The public schema also supplies the reader's field allowlist and value bounds.
interface Rule {
  $ref?: string;
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  minItems?: number;
  maxItems?: number;
  items?: Rule;
  prefixItems?: Rule[];
  required?: string[];
  properties?: Record<string, Rule>;
  propertyNames?: Rule;
  additionalProperties?: false | Rule;
  minProperties?: number;
  maxProperties?: number;
  if?: { properties: Record<string, { const?: unknown; enum?: string[] }> };
  then?: { required?: string[]; properties?: Record<string, Rule> };
}

const SHOW_SCHEMA_CHECK = Symbol.for('stageforge.showSchemaCheck');
type ShowSchema = Rule & {
  $defs: Record<string, Rule>;
  [SHOW_SCHEMA_CHECK]?: (show: StageForgeShowFile, invalid: (path: string, reason: string) => never) => void;
};
const compiledPatterns = new Map<string, RegExp>();

class ShowFormatError extends Error {}

export class ShowSchemaNotReadyError extends Error {
  readonly version: ShowSchemaVersion;
  constructor(version: ShowSchemaVersion) {
    super(`Show format v${version} is still loading. Try again in a moment.`);
    this.name = 'ShowSchemaNotReadyError';
    this.version = version;
  }
}

export class ShowSchemaLoadError extends Error {
  readonly version: ShowSchemaVersion;
  constructor(version: ShowSchemaVersion, cause?: unknown) {
    super(`Could not load show format v${version}. Reload StageForge and try again.`, cause !== undefined ? { cause } : undefined);
    this.name = 'ShowSchemaLoadError';
    this.version = version;
  }
}

export function isShowSchemaLoadingError(error: unknown): error is ShowSchemaNotReadyError | ShowSchemaLoadError {
  return error instanceof ShowSchemaNotReadyError || error instanceof ShowSchemaLoadError;
}

export function isShowSchemaVersion(value: unknown): value is ShowSchemaVersion {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= LATEST_SHOW_SCHEMA_VERSION;
}

export const STAGE_DESIGNER_SCHEMA_VERSIONS: readonly ShowSchemaVersion[] = [3, 6, 7, 15, 17, 18, 19, 20, 21, 28, 29, 30, 31];
export const MVR_IMPORT_SCHEMA_VERSIONS: readonly ShowSchemaVersion[] = [3, 4, 6, 7, 15, 17, 18, 19, 20, 21, 28, 29, 30, 31];
export const MVR_XCHANGE_SCHEMA_VERSIONS: readonly ShowSchemaVersion[] = MVR_IMPORT_SCHEMA_VERSIONS;
export const SAVED_DESIGN_SCHEMA_VERSIONS: readonly ShowSchemaVersion[] = [18, 19, 20, 21, 22, 25, 26, 28, 29, 30, 31];

export function savedDesignFormatSchemaVersion(formatVersion: number): 18 | 19 | 20 | 21 | 22 | 25 | 26 | 28 | 29 | 30 | 31 {
  return formatVersion >= 13 ? 31 : formatVersion >= 12 ? 30 : formatVersion >= 11 ? 29 : formatVersion >= 10 ? 28 : formatVersion >= 9 ? 26 : formatVersion >= 8 ? 25 : formatVersion >= 7 ? 22 : formatVersion >= 6 ? 21 : formatVersion >= 5 ? 20 : formatVersion >= 4 ? 19 : 18;
}

export function canonicalSavedDesignContent(design: DesignContent): DesignContent {
  const optics = design.look?.concertOptics;
  if (optics !== undefined && !isDefaultConcertOptics(optics)) {
    return {
      rig: design.rig,
      ...(design.stage !== undefined ? { stage: design.stage } : {}),
      ...(design.crowd !== undefined ? { crowd: design.crowd } : {}),
      look: { concertOptics: normalizeConcertOptics(optics) },
    };
  }
  return {
    rig: design.rig,
    ...(design.stage !== undefined ? { stage: design.stage } : {}),
    ...(design.crowd !== undefined ? { crowd: design.crowd } : {}),
  };
}

export function versionForSavedDesign(design: DesignContent): number {
  return hasV31StageContent(design.stage) ? 13
    : hasV30StageContent(design.stage) ? 12
    : hasVenueV5Content(design.stage?.venue) ? 11
    : hasVenueContent(design.stage?.venue) ? 10
    : design.stage?.layout?.models?.some(model => model.role === 'performer') ||
      design.crowd?.placements.some(placement => placement.customPerson) ? 9
    : hasAdditionalCrowdCharacters(design.crowd?.settings) ? 8
    : design.look?.concertOptics !== undefined && !isDefaultConcertOptics(design.look.concertOptics) ? 7
    : design.stage?.layout?.models?.length ? 6
    : design.stage?.organization ? 5
    : layoutObjects(design.stage?.layout).some(item => item.id !== undefined) ? 4
    : 1 + fixtureUnitOverrideLevel(design.rig);
}

export const SAVED_DESIGN_KEY = 'stageforge.design.v1';
const SAVED_DESIGN_FORMAT = 'stageforge-local-design';
const SAVED_DESIGN_VERSION = 13;
const MAX_SAVED_DESIGN_LENGTH = 64 * 1024 * 1024;

export interface SavedDesignRecord {
  current: DesignContent;
  previous?: DesignContent;
}

export type SavedDesignRead =
  | { status: 'ready'; record: SavedDesignRecord }
  | { status: 'missing' | 'corrupt' | 'newer' | 'inaccessible' | 'schema-unavailable' };

export function peekSavedDesignJsonSchemaVersions(raw: string | null, maxLen = MAX_SAVED_DESIGN_LENGTH): ShowSchemaVersion[] {
  if (raw === null || raw.length > maxLen) return [];
  try {
    const value = JSON.parse(raw);
    if (value?.format !== SAVED_DESIGN_FORMAT || ![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, SAVED_DESIGN_VERSION].includes(value.version)) return [];
    return [savedDesignFormatSchemaVersion(value.version)];
  } catch {
    return [];
  }
}

export function peekSavedDesignSchemaVersions(storage?: Pick<Storage, 'getItem'>): ShowSchemaVersion[] {
  try {
    return peekSavedDesignJsonSchemaVersions((storage ?? localStorage).getItem(SAVED_DESIGN_KEY), MAX_SAVED_DESIGN_LENGTH);
  } catch {
    return [];
  }
}

export function savedDesignRecordSchemaVersions(record: SavedDesignRecord): ShowSchemaVersion[] {
  const cleanCurrent = canonicalSavedDesignContent(record.current);
  const cleanPrevious = record.previous !== undefined ? canonicalSavedDesignContent(record.previous) : undefined;
  return [savedDesignFormatSchemaVersion(Math.max(versionForSavedDesign(cleanCurrent), cleanPrevious ? versionForSavedDesign(cleanPrevious) : 1))];
}

export function readSavedDesign(storage?: Pick<Storage, 'getItem'>): SavedDesignRead {
  let raw: string | null;
  try {
    raw = (storage ?? localStorage).getItem(SAVED_DESIGN_KEY);
  } catch {
    return { status: 'inaccessible' };
  }
  if (raw === null) return { status: 'missing' };
  if (raw.length > MAX_SAVED_DESIGN_LENGTH) return { status: 'corrupt' };
  try {
    const value = JSON.parse(raw);
    if (value?.format !== SAVED_DESIGN_FORMAT) {
      return { status: 'ready', record: { current: { rig: parseRigJson(raw) } } };
    }
    if (Number.isSafeInteger(value.version) && value.version > SAVED_DESIGN_VERSION) return { status: 'newer' };
    if ((![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, SAVED_DESIGN_VERSION].includes(value.version)) ||
        Object.keys(value).some(key => !['format', 'version', 'current', 'previous'].includes(key))) {
      return { status: 'corrupt' };
    }
    const schemaVersion = savedDesignFormatSchemaVersion(value.version);
    const compatibility = { schemaVersion, unitOverrideLevel: Math.min(value.version - 1, 2) } as const;
    const current = parseDesignContent(value.current, compatibility);
    const previous = value.previous === undefined ? undefined : parseDesignContent(value.previous, compatibility);
    return { status: 'ready', record: { current, previous } };
  } catch (error) {
    if (isShowSchemaLoadingError(error)) {
      return { status: 'schema-unavailable' };
    }
    return { status: 'corrupt' };
  }
}

export function formatLocalDesignNotice(
  status: SavedDesignRead['status'],
  awaitingRetry: boolean,
  detachedPending: boolean,
  saveFailed: boolean,
): string | undefined {
  return status === 'corrupt' ? 'The local design is unreadable and has been preserved.'
    : status === 'newer' ? 'The local design was saved by a newer version and has been preserved.'
    : status === 'schema-unavailable' ? 'Could not load the local design format. Reload StageForge or retry to restore your saved design.'
    : status === 'inaccessible' ? 'Local design storage is unavailable. Save Show JSON or a Show Bundle.'
    : awaitingRetry ? 'A later save is in place. Retry to save your edit and keep that design as its previous version.'
    : detachedPending ? 'An earlier local design is waiting to be saved. Save Show JSON to keep changes to the open show.'
    : saveFailed ? 'Could not save the latest design. The previous save remains intact.'
    : undefined;
}

export function writeSavedDesign(record: SavedDesignRecord, storage?: Pick<Storage, 'setItem'>) {
  const cleanRecord: SavedDesignRecord = {
    current: canonicalSavedDesignContent(record.current),
    ...(record.previous !== undefined ? { previous: canonicalSavedDesignContent(record.previous) } : {}),
  };
  const version = Math.max(versionForSavedDesign(cleanRecord.current), cleanRecord.previous ? versionForSavedDesign(cleanRecord.previous) : 1);
  const schemaVersion = savedDesignFormatSchemaVersion(version);
  if (!showSchemasReady([schemaVersion])) throw new ShowSchemaNotReadyError(schemaVersion);
  const json = JSON.stringify({ format: SAVED_DESIGN_FORMAT, version, ...cleanRecord });
  if (json.length > MAX_SAVED_DESIGN_LENGTH) throw new Error('The local design is too large. Save Show JSON or a Show Bundle.');
  if (readSavedDesign({ getItem: () => json }).status !== 'ready') throw new Error('The local design is not valid for recovery.');
  (storage ?? localStorage).setItem(SAVED_DESIGN_KEY, json);
}

const loadedSchemas = new Map<ShowSchemaVersion, ShowSchema>();
const inFlightSchemas = new Map<ShowSchemaVersion, Promise<ShowSchema>>();
let loaderMapPromise: Promise<Readonly<Record<ShowSchemaVersion, () => Promise<unknown>>>> | null = null;
let customSchemaLoaderForTests: ((version: ShowSchemaVersion) => Promise<unknown>) | null = null;

function schemaFor(version: ShowSchemaVersion): ShowSchema {
  const schema = loadedSchemas.get(version);
  if (!schema) throw new ShowSchemaNotReadyError(version);
  return schema;
}

export function showSchemasReady(versions: readonly ShowSchemaVersion[] = SHOW_SCHEMA_VERSIONS): boolean {
  return versions.every((v) => loadedSchemas.has(v));
}

function loadSingleShowSchema(version: ShowSchemaVersion): Promise<ShowSchema> {
  const existing = loadedSchemas.get(version);
  if (existing) return Promise.resolve(existing);
  const pending = inFlightSchemas.get(version);
  if (pending) return pending;
  const load = (async () => {
    try {
      let raw: unknown;
      if (customSchemaLoaderForTests) {
        raw = await customSchemaLoaderForTests(version);
      } else {
        if (!loaderMapPromise) {
          loaderMapPromise = import('../schemas/showSchemaLoaders').then(
            (m) => m.SHOW_SCHEMA_LOADERS,
            (err) => {
              loaderMapPromise = null;
              throw err;
            },
          );
        }
        const loaders = await loaderMapPromise;
        raw = await loaders[version]();
      }
      if (!raw || typeof raw !== 'object' || !('$defs' in raw)) {
        throw new Error(`Invalid show schema payload for v${version}.`);
      }
      const schema = raw as ShowSchema;
      loadedSchemas.set(version, schema);
      return schema;
    } catch (err) {
      throw err instanceof ShowSchemaLoadError ? err : new ShowSchemaLoadError(version, err);
    } finally {
      inFlightSchemas.delete(version);
    }
  })();
  inFlightSchemas.set(version, load);
  return load;
}

export async function ensureShowSchemas(versions: readonly ShowSchemaVersion[]): Promise<void> {
  const missing: ShowSchemaVersion[] = [];
  for (const v of versions) {
    if (isShowSchemaVersion(v) && !loadedSchemas.has(v) && !missing.includes(v)) {
      missing.push(v);
    }
  }
  if (missing.length === 0) return;
  await Promise.all(missing.map((v) => loadSingleShowSchema(v)));
}

export function preloadAllShowSchemas(): Promise<void> {
  return ensureShowSchemas(SHOW_SCHEMA_VERSIONS);
}

export async function warmShowSchemasInPairs(
  versions: readonly ShowSchemaVersion[] = SHOW_SCHEMA_VERSIONS,
  shouldContinue?: () => boolean,
): Promise<void> {
  for (let i = 0; i < versions.length; i += 2) {
    if (shouldContinue && !shouldContinue()) return;
    await ensureShowSchemas(versions.slice(i, i + 2));
  }
}

/**
 * Run `fn` synchronously in the current tick when `versions` are already loaded; otherwise
 * load only the missing version chunk(s) first and invoke `fn` once ready.
 */
export function withShowSchemas<T>(
  versions: readonly ShowSchemaVersion[],
  fn: () => T,
  onError?: (error: unknown) => void,
): T | Promise<T> {
  if (showSchemasReady(versions)) {
    if (!onError) return fn();
    try {
      return fn();
    } catch (err) {
      onError(err);
      return undefined as T;
    }
  }
  return ensureShowSchemas(versions).then(fn).catch((err) => {
    if (onError) {
      onError(err);
      return undefined as T;
    }
    throw err;
  });
}

export async function ensureAiProposalSchemas(tool: string, rawShow: unknown): Promise<void> {
  if (tool === 'propose_show') {
    const v = rawShow && typeof rawShow === 'object' && 'version' in rawShow ? (rawShow as { version?: unknown }).version : undefined;
    await ensureShowSchemas(isShowSchemaVersion(v) ? [v, ...SAVED_DESIGN_SCHEMA_VERSIONS] : SAVED_DESIGN_SCHEMA_VERSIONS);
    return;
  }
  await ensureShowSchemas([LATEST_SHOW_SCHEMA_VERSION, ...SAVED_DESIGN_SCHEMA_VERSIONS]);
}

export function __resetShowSchemaStoreForTests(
  customLoader?: ((version: ShowSchemaVersion) => Promise<unknown>) | null,
): void {
  loadedSchemas.clear();
  inFlightSchemas.clear();
  loaderMapPromise = null;
  customSchemaLoaderForTests = customLoader ?? null;
}

function invalid(path: string, reason: string): never {
  throw new ShowFormatError(path + ' ' + reason + '.');
}

function read(value: unknown, rule: Rule, path: string, writing: boolean, schema: ShowSchema): unknown {
  if (rule.$ref) {
    const target = schema.$defs[rule.$ref.slice('#/$defs/'.length)];
    // Look snapshots share the cue layout, with the desk fields required.
    return read(value, rule.required ? { ...target, required: rule.required } : target, path, writing, schema);
  }
  if ('const' in rule && value !== rule.const) invalid(path, 'has an unsupported value');
  if (rule.enum && !rule.enum.includes(value)) invalid(path, 'has an unsupported value');
  if (!rule.type) return value;
  const types = Array.isArray(rule.type) ? rule.type : [rule.type];
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (!types.includes(kind) && !(types.includes('integer') && Number.isSafeInteger(value)))
    invalid(path, 'must be ' + types.join(' or '));

  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < (rule.minimum ?? -Infinity) ||
        value > (rule.maximum ?? Infinity) || value <= (rule.exclusiveMinimum ?? -Infinity))
      invalid(path, 'is out of range');
  } else if (typeof value === 'string') {
    if (rule.minLength !== undefined || rule.maxLength !== undefined) {
      if (rule.maxLength !== undefined && value.length > rule.maxLength * 2) invalid(path, 'has an invalid length');
      const length = [...value].length;
      if (length < (rule.minLength ?? 0) || length > (rule.maxLength ?? Infinity)) invalid(path, 'has an invalid length');
    }
    if (rule.pattern) {
      let pattern = compiledPatterns.get(rule.pattern);
      if (!pattern) compiledPatterns.set(rule.pattern, pattern = new RegExp(rule.pattern, 'u'));
      if (!pattern.test(value)) invalid(path, 'has invalid text');
    }
  } else if (Array.isArray(value)) {
    if (value.length < (rule.minItems ?? 0) || value.length > (rule.maxItems ?? Infinity))
      invalid(path, 'has an invalid number of entries');
    return value.map((item, i) => read(item, rule.prefixItems?.[i] ?? rule.items!, path + '[' + i + ']', writing, schema));
  } else if (value !== null && typeof value === 'object') {
    let record = value as Record<string, unknown>;
    if (rule.properties?.customMediaUrl && rule.properties.visualMode && record.customMediaUrl === LIVE_WALL_URL) {
      // Accept the former live marker without relaxing the schema for other media URLs.
      record = { ...record, customMediaUrl: null };
      if (record.customMediaType === 'video') record.customMediaType = null;
      if (record.visualMode === 'custom') record.visualMode = 'tunnel';
    }
    const required = rule.required ?? [];
    for (const key of required) {
      if (!Object.hasOwn(record, key) || record[key] === undefined) invalid(path + '.' + key, 'is required');
    }
    const conditional = rule.if && Object.entries(rule.if.properties).every(([key, condition]) =>
      condition.enum ? condition.enum.includes(record[key] as string) : record[key] === condition.const);
    if (conditional) {
      for (const key of rule.then?.required ?? []) if (!Object.hasOwn(record, key)) invalid(path + '.' + key, 'is required');
      for (const [key, child] of Object.entries(rule.then?.properties ?? {})) read(record[key], child, path + '.' + key, writing, schema);
    }
    const output: [string, unknown][] = [];
    for (const [key, item] of Object.entries(record)) {
      if (writing && item === undefined) continue;
      const child = rule.properties && Object.hasOwn(rule.properties, key) ? rule.properties[key] : rule.additionalProperties;
      if (!child) {
        if (!writing) invalid(path + '.' + key, 'is not a show field');
        continue;
      }
      if (rule.propertyNames) read(key, rule.propertyNames, path + ' key', writing, schema);
      output.push([key, read(item, child, path + '.' + key, writing, schema)]);
    }
    if (output.length < (rule.minProperties ?? 0) || output.length > (rule.maxProperties ?? Infinity))
      invalid(path, 'has an invalid number of fields');
    return Object.fromEntries(output);
  }
  return value;
}

function rigReferences(rig: RigConfig) {
  return {
    pods: new Set(rig.trussPods.map(pod => pod.id)),
    marks: new Set(focusMarks(rig).map(mark => mark.id)),
    lasers: new Map(laserProjectors(rig).flatMap(({ key, ordinalKey }) => [[key, key], [ordinalKey, key]])),
  };
}
type RigReferences = ReturnType<typeof rigReferences>;

function portableLook<T extends Partial<ShowState>>(look: T, refs: RigReferences, preserveResetSentinels = false): T {
  look = remapLaserReferences(look, refs.lasers);
  const result = { ...look };
  if (look.led) result.led = {
    ...look.led, customMediaUrl: null, customMediaType: null,
    visualMode: look.led.customMediaUrl === LIVE_WALL_URL && look.led.visualMode === 'custom' ? 'tunnel' : look.led.visualMode,
  };
  if (look.motors) {
    result.motors = {
      ...look.motors,
      podTargets: Object.fromEntries(Object.entries(look.motors.podTargets).filter(([id]) => refs.pods.has(id))),
    };
  }
  if (look.focusMarkId && !refs.marks.has(look.focusMarkId)) result.focusMarkId = null;
  if (look.movingGroups) {
    result.movingGroups = { ...look.movingGroups };
    for (const kind of ['beam','wash'] as const) {
      const group = look.movingGroups[kind];
      if (group?.focusMarkId && !refs.marks.has(group.focusMarkId))
        result.movingGroups[kind] = { ...group, focusMarkId: null };
    }
  }
  if (look.audioMap) {
    // Drop mappings targeting removed laser projectors rather than turning a single-projector mapping into all-projectors.
    const kept = look.audioMap.mappings
      .filter((m) => !m.target.projectorKey || (m.target.group === 'laser' && refs.lasers.has(m.target.projectorKey)))
      .map((m) => ({
        ...m,
        ...(m.source === 'band' && m.bands ? { bands: [m.bands[0], m.bands[1]] as [number, number] } : {}),
        target: { ...m.target },
      }));
    if (kept.length > 0) {
      result.audioMap = { mappings: kept };
    } else if (preserveResetSentinels) {
      // Preserve explicit `{ mappings: [] }` clears on cues and timeline patches (including when pruning empties a patch).
      result.audioMap = { mappings: [] };
    } else {
      delete result.audioMap;
    }
  }
  if (look.concertOptics !== undefined) {
    const normalized = normalizeConcertOptics(look.concertOptics);
    const retainReset = preserveResetSentinels && !isFullLookSnapshot(look);
    if (!isDefaultConcertOptics(normalized) || retainReset) {
      result.concertOptics = normalized;
    } else {
      delete result.concertOptics;
    }
  }
  return result;
}

function portableMedia<T extends ScreenRef | MusicRef>(ref: T): T {
  // Browsers normally return File.name. Other hosts can supply full paths.
  let name = ref.name;
  const candidate = name.trimStart();
  if (candidate.startsWith('//') || (/^[a-z][a-z0-9+.-]*:/i.test(candidate) && !/^[a-z]:[\\/]/i.test(candidate))) name = '';
  name = name.split(/[\\/]/).pop()!;
  if (!name.trim() && ref.kind !== 'none') name = ref.kind === 'live' ? 'Live mic' : ref.kind === 'demo' ? 'Demo' : 'Local media';
  return { ...ref, name };
}

function checkLook(look: Partial<ShowState>, refs: RigReferences, path: string) {
  if (look.laser?.projectors && Object.keys(look.laser.projectors).some(key => !refs.lasers.has(key)))
    invalid(path + '.laser.projectors', 'contains an unknown laser projector');
  if (look.focusMarkId && !refs.marks.has(look.focusMarkId)) invalid(path + '.focusMarkId', 'does not identify a focus mark');
  for (const [kind, group] of Object.entries(look.movingGroups ?? {})) {
    if (group.focusMarkId && !refs.marks.has(group.focusMarkId))
      invalid(path + '.movingGroups.' + kind + '.focusMarkId', 'does not identify a focus mark');
  }
  if (look.motors && Object.keys(look.motors.podTargets).some(id => !refs.pods.has(id)))
    invalid(path + '.motors.podTargets', 'contains an unknown pod ID');
  if (look.audioMap) {
    const seen = new Set<string>();
    look.audioMap.mappings.forEach((m, i) => {
      const mp = `${path}.audioMap.mappings[${i}]`;
      if (seen.has(m.id)) invalid(`${mp}.id`, 'duplicates another audio mapping');
      seen.add(m.id);
      if (m.bands && m.bands[0] > m.bands[1]) {
        invalid(`${mp}.bands`, 'must have start band <= end band');
      }
      if (!isValidAudioTargetParam(m.target.group, m.target.param)) {
        invalid(`${mp}.target.param`, `is not valid for target group "${m.target.group}"`);
      }
      if (m.target.projectorKey !== undefined) {
        if (m.target.group !== 'laser') {
          invalid(`${mp}.target.projectorKey`, 'is only allowed on laser targets');
        }
        if (!refs.lasers.has(m.target.projectorKey)) {
          invalid(`${mp}.target.projectorKey`, 'contains an unknown laser projector');
        }
      }
      if (!allowsNegativeAmount(m.target.group, m.target.param) && m.amount < 0) {
        invalid(`${mp}.amount`, `cannot be negative for ${m.target.group}.${m.target.param}`);
      }
      if (m.target.group === 'haze' && (m.attackMs < HAZE_MIN_ATTACK_MS || m.releaseMs < HAZE_MIN_RELEASE_MS)) {
        invalid(`${mp}`, `haze requires attackMs >= ${HAZE_MIN_ATTACK_MS} and releaseMs >= ${HAZE_MIN_RELEASE_MS}`);
      }
    });
  }
}

const ILLEGAL_XML_FRAGMENT_CHARS = /[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/;
const USER_DATA_ROOT = /^<Data(?:\s|\/|>)/;
const AUX_DATA_ROOT = /^<(?:Symdef|Position|MappingDefinition|Class)(?:\s|\/|>)/;
const SCENE_NODE_ROOT = /^<(?:Support|Projector|FocusPoint|GroupObject|Fixture|Truss|VideoScreen|SceneObject)(?:\s|\/|>)/;
const OBJECT_EXTRA_ROOT = /^<[A-Za-z_][A-Za-z0-9_.:-]*(?:\s|\/|>)/;
const STAGEFORGE_PROVIDER_ATTR = /\bprovider\s*=\s*(?:"StageForge"|'StageForge')/i;

/** Strip empty containers from an interchange block so an empty block never triggers v4. */
export function normalizeInterchange(interchange?: ShowInterchange): ShowInterchange | undefined {
  if (!interchange?.mvr) return undefined;
  const src = interchange.mvr;
  const mvr: MvrInterchange = {};
  if (src.uuids && Object.keys(src.uuids).length) mvr.uuids = { ...src.uuids };
  if (src.synthetic?.length) mvr.synthetic = [...new Set(src.synthetic)];
  if (src.fixtureSpecs && Object.keys(src.fixtureSpecs).length) mvr.fixtureSpecs = { ...src.fixtureSpecs };
  if (src.passthrough) {
    const pt: MvrPassthrough = {};
    if (src.passthrough.userData?.length) pt.userData = [...src.passthrough.userData];
    if (src.passthrough.auxData?.length) pt.auxData = [...src.passthrough.auxData];
    if (src.passthrough.sceneNodes?.length) pt.sceneNodes = [...src.passthrough.sceneNodes];
    if (src.passthrough.objectExtras) {
      const extras = Object.fromEntries(
        Object.entries(src.passthrough.objectExtras).filter(([, list]) => list.length > 0).map(([k, list]) => [k, [...list]]),
      );
      if (Object.keys(extras).length) pt.objectExtras = extras;
    }
    if (Object.keys(pt).length) mvr.passthrough = pt;
  }
  return Object.keys(mvr).length ? { mvr } : undefined;
}

/** Return the opening tag slice "<Tag ...>" respecting quoted attributes, or undefined if malformed. */
function openingTagSlice(trimmed: string): string | undefined {
  if (!trimmed.startsWith('<') || !trimmed.endsWith('>')) return undefined;
  let quote = 0;
  for (let i = 1; i < trimmed.length; i++) {
    const ch = trimmed.charCodeAt(i);
    if (quote) {
      if (ch === quote) quote = 0;
    } else if (ch === 34 /* '"' */ || ch === 39 /* "'" */) {
      quote = ch;
    } else if (ch === 62 /* '>' */) {
      return trimmed.slice(0, i + 1);
    }
  }
  return undefined;
}

function checkInterchange(interchange: ShowInterchange, path: string) {
  const mvr = interchange.mvr;
  if (!mvr) return;
  if (mvr.synthetic) {
    const seen = new Set<string>();
    for (const id of mvr.synthetic) {
      if (seen.has(id)) invalid(path + '.mvr.synthetic', 'contains a duplicate pod ID');
      seen.add(id);
    }
  }
  const pt = mvr.passthrough;
  if (!pt) return;
  let totalBytes = 0;
  const encoder = new TextEncoder();
  const checkFragment = (fragment: string, rootPattern: RegExp, fragPath: string, forbidStageForgeProvider = false, forbidChildList = false) => {
    const trimmed = fragment.trim();
    if (trimmed.includes('<!') || trimmed.includes('<?') || ILLEGAL_XML_FRAGMENT_CHARS.test(fragment)) {
      invalid(fragPath, 'contains disallowed XML constructs');
    }
    const openTag = openingTagSlice(trimmed);
    if (!openTag || !rootPattern.test(openTag)) invalid(fragPath, 'does not start with an allowed MVR element');
    if (forbidChildList && /^<ChildList(?:\s|\/|>)/.test(openTag)) invalid(fragPath, 'cannot contain ChildList');
    if (forbidStageForgeProvider && STAGEFORGE_PROVIDER_ATTR.test(openTag)) {
      invalid(fragPath, 'cannot spoof the StageForge UserData provider');
    }
    totalBytes += encoder.encode(fragment).length;
    if (totalBytes > MAX_PASSTHROUGH_BYTES) invalid(path + '.mvr.passthrough', 'exceeds the 8 MiB passthrough limit');
  };
  pt.userData?.forEach((frag, i) => checkFragment(frag, USER_DATA_ROOT, `${path}.mvr.passthrough.userData[${i}]`, true));
  pt.auxData?.forEach((frag, i) => checkFragment(frag, AUX_DATA_ROOT, `${path}.mvr.passthrough.auxData[${i}]`));
  pt.sceneNodes?.forEach((frag, i) => checkFragment(frag, SCENE_NODE_ROOT, `${path}.mvr.passthrough.sceneNodes[${i}]`));
  if (pt.objectExtras) {
    for (const [key, list] of Object.entries(pt.objectExtras)) {
      list.forEach((frag, i) => checkFragment(frag, OBJECT_EXTRA_ROOT, `${path}.mvr.passthrough.objectExtras.${key}[${i}]`, false, true));
    }
  }
}

/** Validate a standalone interchange block (for example from an embedded MVR payload). */
export function parseInterchange(value: unknown): ShowInterchange {
  const schema = schemaFor(4);
  const parsed = read(value, schema.$defs.interchange, 'interchange', false, schema) as ShowInterchange;
  checkInterchange(parsed, 'interchange');
  return parsed;
}

/** Drop imported MVR GDTF fixtureSpec entries for a group whose catalogue model or DMX mode changed. */
export function pruneInterchangeFixtureSpecs(
  interchange: ShowInterchange | undefined,
  podId: string | undefined,
  groupId: string,
): ShowInterchange | undefined {
  const specs = interchange?.mvr?.fixtureSpecs;
  if (!specs) return interchange;
  const prefix = 'fixture:' + JSON.stringify(podId !== undefined ? ['pod', podId, groupId] : ['floor', groupId]).slice(0, -1) + ',';
  let changed = false;
  const kept: Record<string, MvrFixtureSpec> = {};
  for (const [key, spec] of Object.entries(specs)) {
    if (key.startsWith(prefix)) {
      changed = true;
    } else {
      kept[key] = spec;
    }
  }
  if (!changed) return interchange;
  return normalizeInterchange({
    ...interchange,
    mvr: {
      ...interchange.mvr,
      fixtureSpecs: Object.keys(kept).length ? kept : undefined,
    },
  });
}

type FixtureInterchangeGroup = RigConfig['floorFx'][number] | RigConfig['trussPods'][number]['fixtures'][number];

function visitFixtureGroups(rig: RigConfig, visit: (group: FixtureInterchangeGroup, scope: ReturnType<typeof fixtureScope>) => void) {
  for (const pod of rig.trussPods) for (const group of pod.fixtures) visit(group, fixtureScope(pod.id));
  for (const group of rig.floorFx) visit(group, FLOOR_FIXTURE_SCOPE);
}

/** Retire only the imported Focus link. The foreign focus point and other extras remain available. */
export function retireSupersededFixtureFocus(interchange: ShowInterchange | undefined, ...rigs: RigConfig[]) {
  const mvr = interchange?.mvr;
  const passthrough = mvr?.passthrough;
  if (!passthrough?.objectExtras) return interchange;

  const objectExtras = { ...passthrough.objectExtras };
  for (const rig of rigs) {
    visitFixtureGroups(rig, (group, scope) => {
      for (const unit of group.unitOverrides ?? []) {
        if (unit.focusMarkId === undefined) continue;
        const key = fixtureInterchangeKey(scope, group.id, unit.index);
        if (objectExtras[key]) {
          objectExtras[key] = objectExtras[key].filter(fragment => !/^<Focus(?:\s|\/|>)/.test(fragment.trimStart()));
        }
      }
    });
  }
  return normalizeInterchange({ ...interchange, mvr: { ...mvr, passthrough: { ...passthrough, objectExtras } } });
}

/** Discard ordinal-keyed import metadata when a fixture unit leaves the rig. */
export function pruneRemovedFixtureInterchange(interchange: ShowInterchange | undefined, rig: RigConfig) {
  const mvr = interchange?.mvr;
  if (!mvr?.uuids && !mvr?.fixtureSpecs && !mvr?.passthrough?.objectExtras) return interchange;

  const retained = new Set<string>();
  visitFixtureGroups(rig, (group, scope) => {
    for (let ordinal = 0; ordinal < group.count; ordinal++) retained.add(fixtureInterchangeKey(scope, group.id, ordinal));
  });
  const keep = <T>(entries?: Record<string, T>) => entries && Object.fromEntries(Object.entries(entries)
    .filter(([key]) => !key.startsWith('fixture:') || retained.has(key)));
  return normalizeInterchange({
    ...interchange,
    mvr: {
      ...mvr,
      uuids: keep(mvr.uuids),
      fixtureSpecs: keep(mvr.fixtureSpecs),
      passthrough: mvr.passthrough && { ...mvr.passthrough, objectExtras: keep(mvr.passthrough.objectExtras) },
    },
  });
}

/** Remove MVR entries owned by layout objects that no longer exist. */
export function pruneRemovedLayoutInterchange(
  interchange: ShowInterchange | undefined, rig: RigConfig, stage?: NativeStage, previousStage?: NativeStage,
) {
  const mvr = interchange?.mvr;
  if (!mvr?.uuids) return interchange;
  const layout = stage?.layout;
  const retained = new Set(rig.trussPods.map(pod => `truss:${pod.id}`));
  if (layout?.trusses?.length) {
    for (const pod of resolveStudioGeometry(rig, layout).rig.trussPods) retained.add(`truss:${pod.id}`);
  }
  layout?.props?.forEach((prop, index) => retained.add(`prop:${prop.id ?? index}`));
  // The old hang keys are shared with stock arrays. Resetting authored hangs retires those keys.
  const hangs = layout?.hangs ?? (previousStage?.layout?.hangs === undefined ? defaultSpeakerHangs(rig) : []);
  hangs.forEach((hang, index) => retained.add(`hang:${hang.id ?? index}`));

  const layoutKey = /^(?:prop:|hang:|truss:layout-truss-)(?:\d+|[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12})-*$/;
  const entries = Object.entries(mvr.uuids);
  const uuids = entries.filter(([key]) => !layoutKey.test(key) || retained.has(key));
  if (uuids.length === entries.length) return interchange;
  return normalizeInterchange({ ...interchange, mvr: { ...mvr, uuids: Object.fromEntries(uuids) } });
}

function checkNativeStage(stage: NativeStage, durationMs: number, rig: RigConfig) {
  const ids = new Set([...rig.floorFx, ...rig.trussPods.flatMap(pod => pod.fixtures)]
    .flatMap(group => (group.unitOverrides ?? []).flatMap(unit => unit.unitId ? [unit.unitId.toUpperCase()] : [])));
  for (const item of layoutObjects(stage.layout)) {
    if (item.id === undefined) continue;
    if (ids.has(item.id)) invalid('show.stage.layout', 'contains a duplicate object ID');
    ids.add(item.id);
  }
  for (const [i, model] of (stage.layout?.models ?? []).entries()) {
    for (let axis = 0; axis < 3; axis++) {
      if (model.bounds.min[axis] > model.bounds.max[axis]) {
        invalid(`show.stage.layout.models[${i}].bounds`, 'must have min <= max on every axis');
      }
    }
  }
  const walls = new Set<string>();
  for (const wall of stage.walls) {
    if (walls.has(wall.id)) invalid('show.stage.walls', 'contains a duplicate wall ID');
    walls.add(wall.id);
  }
  const mappingIds = new Set((stage.av?.videoMappings ?? []).map((m) => m.id));
  let previous = 0;
  for (const [i, event] of stage.screenEvents.entries()) {
    const path = 'show.stage.screenEvents[' + i + ']';
    const isSecondaryWall = walls.has(event.target) && event.target !== 'main-led';
    const isMapping = mappingIds.has(event.target);
    if (!isSecondaryWall && !isMapping) invalid(path + '.target', 'must identify a secondary wall or video mapping');
    if (event.atMs < previous || event.atMs > durationMs) invalid(path + '.atMs', 'falls outside the ordered timeline');
    previous = event.atMs;
  }
}

export interface DesignContent {
  rig: RigConfig;
  stage?: NativeStage;
  crowd?: CrowdLayout;
  look?: Pick<ShowState, 'concertOptics'>;
}

export function parseDesignContent(value: unknown, { schemaVersion, unitOverrideLevel }: {
  schemaVersion: 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 28 | 29 | 30 | 31;
  unitOverrideLevel: number;
}): DesignContent {
  const allowedKeys = schemaVersion >= 22 ? ['rig', 'stage', 'crowd', 'look'] : ['rig', 'stage', 'crowd'];
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('rig' in value) ||
      Object.keys(value).some(key => !allowedKeys.includes(key))) invalid('design', 'is invalid');
  const { rig: rawRig, ...layout } = value;
  const schema = schemaFor(schemaVersion);
  const properties: Record<string, Rule> = {
    stage: { $ref: '#/$defs/nativeStage' },
    crowd: { $ref: '#/$defs/crowd' },
  };
  if (schemaVersion >= 22) {
    properties.look = {
      type: 'object',
      properties: {
        concertOptics: { $ref: '#/$defs/concertOptics' },
      },
      additionalProperties: false,
    };
  }
  const design = read(layout, {
    type: 'object', properties, additionalProperties: false,
  }, 'design', false, schema) as Omit<DesignContent, 'rig'>;
  const rig = parseRigJson(JSON.stringify(rawRig), MAX_LOGICAL_DMX_UNIVERSE, unitOverrideLevel);
  if (design.stage) checkNativeStage(design.stage, design.stage.screenEvents.at(-1)?.atMs ?? 0, rig);
  if (design.stage?.organization) checkOrganization(design.stage.organization, rig, design.stage);
  if (design.crowd) resolveCrowdLayout(rig, design.crowd);
  schema[SHOW_SCHEMA_CHECK]?.({ rig, stage: design.stage, crowd: design.crowd } as unknown as StageForgeShowFile, invalid);
  return { ...design, rig };
}

function decode(value: unknown, writing: boolean): StageForgeShowFile {
  const version = value && typeof value === 'object' && 'version' in value ? value.version : undefined;
  if (!isShowSchemaVersion(version)) invalid('show.version', 'has an unsupported value');
  const schema = schemaFor(version);
  const show = read(value, schema, 'show', writing, schema) as StageForgeShowFile;
  // Share ID, geometry, patch count and motor-range checks with the legacy rig reader.
  const rig = parseRigJson(JSON.stringify(show.rig), version >= 15 ? MAX_LOGICAL_DMX_UNIVERSE : 2, version >= 18 ? 2 : version >= 17 ? 1 : 0);
  show.rig = read(rig, schema.$defs.rig, 'show.rig', false, schema) as RigConfig;
  const refs = rigReferences(show.rig);
  const shotIds = new Set<string>();
  if (show.cameraShots) {
    show.cameraShots.forEach((shot, i) => {
      if (shotIds.has(shot.id)) invalid('show.cameraShots[' + i + '].id', 'duplicates another camera shot');
      shotIds.add(shot.id);
      if (!hasNonZeroCameraLookVector(shot.position, shot.target)) {
        invalid('show.cameraShots[' + i + ']', 'must have distinct position and target coordinates');
      }
    });
  }
  const ids = new Set<string>();
  show.cues.forEach((cue, i) => {
    if (ids.has(cue.id)) invalid('show.cues[' + i + '].id', 'duplicates another cue');
    ids.add(cue.id);
    checkLook(cue.state, refs, 'show.cues[' + i + '].state');
    if (cue.shot && !shotIds.has(cue.shot.id)) {
      invalid('show.cues[' + i + '].shot.id', 'does not identify a camera shot');
    }
  });
  if (show.activeCueId !== null && !ids.has(show.activeCueId)) invalid('show.activeCueId', 'does not identify a cue');
  checkLook(show.look, refs, 'show.look');
  if (show.timeline) {
    let last = 0;
    for (const [index, event] of show.timeline.events.entries()) {
      const path = 'show.timeline.events[' + index + ']';
      if (event.atMs < last || event.atMs > show.timeline.durationMs) invalid(path + '.atMs', 'falls outside the ordered timeline');
      if (event.look) checkLook(event.look, refs, path + '.look');
      if (event.shot && !shotIds.has(event.shot.id)) {
        invalid(path + '.shot.id', 'does not identify a camera shot');
      }
      last = event.atMs;
    }
  }
  if (show.stage) checkNativeStage(show.stage, show.timeline?.durationMs ?? 0, rig);
  if (show.stage?.organization) checkOrganization(show.stage.organization, rig, show.stage);
  if (show.interchange) checkInterchange(show.interchange, 'show.interchange');
  if (show.crowd) {
    try {
      resolveCrowdLayout(show.rig, show.crowd);
    } catch (error) {
      invalid('show.crowd', error instanceof Error ? error.message : 'is invalid');
    }
  }
  if (version >= 24) {
    validateSpectacleSemantics(
      { spectacle: show.spectacle, audioLtc: show.audioLtc, bindings: spectacleBindingSites(show.cues, show.timeline) },
      invalid,
      'show',
    );
  }
  schema[SHOW_SCHEMA_CHECK]?.(show, invalid);
  return show;
}

function spectacleBindingSites(cues: readonly ShowCue[], timeline?: ShowTimeline): SpectacleBindingSite[] {
  const sites: SpectacleBindingSite[] = [];
  cues.forEach((cue, i) => {
    if (cue.spectacle) sites.push({ path: `show.cues[${i}].spectacle`, binding: cue.spectacle });
  });
  timeline?.events.forEach((event, i) => {
    if (event.spectacle) sites.push({ path: `show.timeline.events[${i}].spectacle`, binding: event.spectacle });
  });
  return sites;
}

function requiredShowVersions(features: {
  stage: boolean;
  interchange: boolean;
  timecode: boolean;
  catalogue: boolean;
  power: boolean;
  audioMap: boolean;
  cueFade: boolean;
  crowd?: CrowdLayout;
  extendedPatch: boolean;
  unitOverrideLevel: number;
  durableReferences: boolean;
  organization: boolean;
  models: boolean;
  performers: boolean;
  concertOptics: boolean;
  cameraTrack: boolean;
  spectacle?: boolean;
  cableBook?: boolean;
  venue?: boolean;
  venueV5?: boolean;
  avOptics?: boolean;
  avLiveAndPixelMap?: boolean;
}): ShowSchemaVersion[] {
  const required: ShowSchemaVersion[] = [2];
  if (features.stage) required.push(3);
  if (features.interchange) required.push(4);
  if (features.timecode) required.push(5);
  if (features.catalogue) required.push(6);
  if (features.power) required.push(7);
  if (features.audioMap) required.push(8);
  if (features.cueFade) required.push(9);
  if (features.crowd) required.push(crowdShowVersion(features.crowd));
  if (features.extendedPatch) required.push(15);
  if (features.crowd?.settings) required.push(16);
  if (features.unitOverrideLevel) required.push(features.unitOverrideLevel === 2 ? 18 : 17);
  if (features.durableReferences) required.push(19);
  if (features.organization) required.push(20);
  if (features.models) required.push(21);
  if (features.concertOptics) required.push(22);
  if (features.cameraTrack) required.push(23);
  if (features.spectacle) required.push(24);
  if (hasAdditionalCrowdCharacters(features.crowd?.settings)) required.push(25);
  if (features.performers) required.push(26);
  if (features.cableBook) required.push(27);
  if (features.venue) required.push(28);
  if (features.venueV5) required.push(29);
  if (features.avOptics) required.push(30);
  if (features.avLiveAndPixelMap) required.push(31);
  return required;
}

/** An event keeps at least one field besides `atMs` (schema `minProperties: 2`), so a pruned binding-only event is
 * dropped rather than written invalid (`L4`; a bare Event 0 only when it is the sole event: a valid empty take). */
function eventHasContent(event: TimelineEvent) {
  return Object.entries(event).some(([key, value]) => key !== 'atMs' && value !== undefined);
}

interface PlannedShowFile {
  version: ShowSchemaVersion;
  candidate: Record<string, unknown>;
}

function hasCableBookContent(book?: CableBookDocument): boolean {
  if (!book) return false;
  return Boolean(
    book.devices.length ||
    book.runs.length ||
    book.unitPorts?.length ||
    book.stockTables?.length ||
    book.profiles?.length ||
    (book.settings && Object.values(book.settings).some((v) => v !== undefined)),
  );
}

function planShowFile(
  rig: RigConfig, cues: ShowCue[], look: ShowState, activeCueId: string | null,
  controls?: ShowControls, timeline?: ShowTimeline, media?: ShowMedia, stage?: NativeStage,
  interchange?: ShowInterchange,
  crowd?: CrowdLayout,
  cameraShots?: readonly ShowCameraShot[],
  spectacleFields?: SpectacleShowFields,
  cableBook?: CableBookDocument,
): PlannedShowFile {
  // Write-lowest (FL10): empty spectacle containers and dangling program bindings never force v24.
  const cleanSpectacle = normalizeSpectacle(spectacleFields?.spectacle);
  const cleanAudioLtc = hasMeaningfulAudioLtc(spectacleFields?.audioLtc) ? cloneAudioLtc(spectacleFields.audioLtc) : undefined;
  const programIds = spectacleProgramIds(cleanSpectacle);
  const refs = rigReferences(rig);
  const cleanInterchange = normalizeInterchange(pruneRemovedLayoutInterchange(interchange, rig, stage));
  // A browser take may end before a secondary wall's last native event.
  // Both tracks share the file's duration when either one is edited.
  const stageEnd = stage?.screenEvents.at(-1)?.atMs ?? 0;
  if (stageEnd > (timeline?.durationMs ?? 0)) {
    timeline = {
      durationMs: stageEnd,
      events: timeline?.events ?? [],
      ...(timeline?.frameRate !== undefined ? { frameRate: timeline.frameRate } : {}),
      ...(timeline?.timecodeOffsetMs !== undefined ? { timecodeOffsetMs: timeline.timecodeOffsetMs } : {}),
    };
  }
  const cleanCues = cues.map(cue => ({
    ...cue, state: portableLook(cue.state, refs, true), screen: cue.screen && portableMedia(cue.screen),
    spectacle: normalizeSpectacleBinding(cue.spectacle, programIds),
  }));
  const cleanLook = portableLook(look, refs, false);
  const cleanTimeline = timeline && {
    durationMs: timeline.durationMs,
    ...(timeline.frameRate !== undefined ? { frameRate: timeline.frameRate } : {}),
    ...(timeline.timecodeOffsetMs !== undefined ? { timecodeOffsetMs: timeline.timecodeOffsetMs } : {}),
    events: timeline.events.map(event => ({
      ...event, look: event.look && portableLook(event.look, refs, true),
      music: event.music && portableMedia(event.music), screen: event.screen && portableMedia(event.screen),
      spectacle: normalizeSpectacleBinding(event.spectacle, programIds),
    })).filter((event, index, all) => !timeline.events[index].spectacle || eventHasContent(event) || (index === 0 && all.length > 1)),
  };
  const hasAudioMapField = (s?: Partial<ShowState>) => s?.audioMap !== undefined;
  const hasV9 =
    cleanCues.some((cue) => cue.fadeSeconds !== undefined) ||
    (cleanTimeline?.events.some((event) => event.cueFade !== undefined) ?? false);
  const hasV8 =
    hasAudioMapField(cleanLook) ||
    cleanCues.some((c) => hasAudioMapField(c.state)) ||
    (cleanTimeline?.events.some((e) => hasAudioMapField(e.look)) ?? false);
  const hasV7 =
    rig.power !== undefined ||
    rig.trussPods.some(
      (pod) =>
        pod.trussProfileId !== undefined ||
        pod.hoistId !== undefined ||
        pod.hoistCount !== undefined ||
        pod.fixtures.some((f) => f.circuitGroup !== undefined || f.phase !== undefined),
    ) ||
    rig.floorFx.some((f) => f.circuitGroup !== undefined || f.phase !== undefined);
  const hasV6 =
    rig.trussPods.some((pod) => pod.fixtures.some((f) => f.catalogId !== undefined || f.dmxMode !== undefined || f.dmxChannels !== undefined)) ||
    rig.floorFx.some((f) => f.catalogId !== undefined || f.dmxMode !== undefined || f.dmxChannels !== undefined) ||
    rig.ledWall.cabinets?.cabinetId !== undefined;
  const hasV5Timeline = cleanTimeline?.frameRate !== undefined || cleanTimeline?.timecodeOffsetMs !== undefined;
  const hasDurableLaser = (state?: Partial<ShowState>) =>
    Object.keys(state?.laser?.projectors ?? {}).some(key => key.startsWith('unit:')) ||
    state?.audioMap?.mappings.some(({ target }) => target.projectorKey?.startsWith('unit:'));
  const durableReferences = layoutObjects(stage?.layout).some(item => item.id !== undefined) ||
    hasDurableLaser(cleanLook) || cleanCues.some(cue => hasDurableLaser(cue.state)) ||
    (cleanTimeline?.events.some(event => hasDurableLaser(event.look)) ?? false);
  const hasModels = (stage?.layout?.models?.length ?? 0) > 0;
  const hasConcertOpticsField = (s?: Partial<ShowState>) => s?.concertOptics !== undefined;
  const hasV22 =
    hasConcertOpticsField(cleanLook) ||
    cleanCues.some((c) => hasConcertOpticsField(c.state)) ||
    (cleanTimeline?.events.some((e) => hasConcertOpticsField(e.look)) ?? false);
  const cleanCameraShots: ShowCameraShot[] | undefined =
    cameraShots && cameraShots.length > 0
      ? cameraShots.map(cloneShowCameraShot)
      : undefined;
  const hasV23 =
    (cleanCameraShots !== undefined && cleanCameraShots.length > 0) ||
    cleanCues.some((c) => c.shot !== undefined) ||
    (cleanTimeline?.events.some((e) => e.shot !== undefined) ?? false);
  const hasV24 = cleanSpectacle !== undefined || cleanAudioLtc !== undefined ||
    cleanCues.some((c) => hasMeaningfulSpectacleBinding(c.spectacle)) ||
    (cleanTimeline?.events.some((e) => hasMeaningfulSpectacleBinding(e.spectacle)) ?? false);
  // Deliberate exception to `checkOrganization`: never prune dangling cable endpoints on save so deleting
  // a fixture or device surfaces a visible dangling warning and D2 Undo reconnects to the original ID.
  const hasV27 = hasCableBookContent(cableBook);
  const cleanVenue = pruneVenueArchitecture(stage?.venue);
  const cleanAv = pruneStageAv(stage?.av);
  const cleanWalls = stage?.walls.some((w) => (w.pitch !== undefined && Math.abs(w.pitch) <= 1e-9) || (w.roll !== undefined && Math.abs(w.roll) <= 1e-9))
    ? stage.walls.map((w) => {
        const dropPitch = w.pitch !== undefined && Math.abs(w.pitch) <= 1e-9;
        const dropRoll = w.roll !== undefined && Math.abs(w.roll) <= 1e-9;
        if (!dropPitch && !dropRoll) return w;
        const copy = { ...w };
        if (dropPitch) delete copy.pitch;
        if (dropRoll) delete copy.roll;
        return copy;
      })
    : stage?.walls;
  let cleanStage: NativeStage | undefined = stage;
  if (cleanStage) {
    if (cleanVenue !== cleanStage.venue) {
      cleanStage = cleanVenue ? { ...cleanStage, venue: cleanVenue } : (({ venue: _drop, ...rest }) => rest)(cleanStage);
    }
    if (cleanAv !== cleanStage.av) {
      cleanStage = cleanAv ? { ...cleanStage, av: cleanAv } : (({ av: _drop, ...rest }) => rest)(cleanStage);
    }
    if (cleanWalls && cleanWalls !== cleanStage.walls) {
      cleanStage = { ...cleanStage, walls: cleanWalls };
    }
  }
  const hasV28 = cleanVenue !== undefined;
  const hasV29 = hasVenueV5Content(cleanVenue);
  const hasV30 =
    hasV30StageContent(cleanStage) ||
    (cleanCameraShots?.some(hasCameraShotV30Fields) ?? false);
  const hasV31 = hasV31StageContent(cleanStage);
  const version = Math.max(...requiredShowVersions({
    stage: !!cleanStage, interchange: !!cleanInterchange, timecode: hasV5Timeline,
    catalogue: hasV6, power: hasV7, audioMap: hasV8, cueFade: hasV9,
    crowd, extendedPatch: hasExtendedDmx(rig), unitOverrideLevel: fixtureUnitOverrideLevel(rig), durableReferences,
    organization: cleanStage?.organization !== undefined,
    models: hasModels,
    performers: cleanStage?.layout?.models?.some(model => model.role === 'performer') ?? false,
    concertOptics: hasV22,
    cameraTrack: hasV23,
    spectacle: hasV24,
    cableBook: hasV27,
    venue: hasV28,
    venueV5: hasV29,
    avOptics: hasV30,
    avLiveAndPixelMap: hasV31,
  })) as ShowSchemaVersion;
  const $schema = showSchemaUrl(version);
  return {
    version,
    candidate: {
      $schema, format: 'stageforge-show', version, rig, stage: cleanStage, crowd, interchange: cleanInterchange,
      ...(cleanCameraShots ? { cameraShots: cleanCameraShots } : {}),
      ...(cleanSpectacle ? { spectacle: cleanSpectacle } : {}),
      ...(cleanAudioLtc ? { audioLtc: cleanAudioLtc } : {}),
      ...(hasV27 ? { cableBook } : {}),
      cues: cleanCues,
      look: cleanLook, activeCueId, controls,
      timeline: cleanTimeline,
      media: media && { music: portableMedia(media.music), screen: portableMedia(media.screen) },
    },
  };
}

function requiredWriteSchemas(version: ShowSchemaVersion): ShowSchemaVersion[] {
  return version <= 2 ? [1, version] : [version];
}

function commitPlannedShowFile({ version, candidate }: PlannedShowFile): StageForgeShowFile {
  const show = decode(candidate, true);
  if (version > 2) return show;
  // Emit the oldest schema that represents every field, including saved cues and takes.
  const v1Schema = schemaFor(1);
  const legacy = { ...show, version: 1 as const, $schema: SHOW_SCHEMA_URL };
  try {
    read(legacy, v1Schema, 'show', false, v1Schema);
    return legacy;
  } catch (error) {
    if (!(error instanceof ShowFormatError)) throw error;
    return show;
  }
}

export function makeShowFile(
  rig: RigConfig, cues: ShowCue[], look: ShowState, activeCueId: string | null,
  controls?: ShowControls, timeline?: ShowTimeline, media?: ShowMedia, stage?: NativeStage,
  interchange?: ShowInterchange,
  crowd?: CrowdLayout,
  cameraShots?: readonly ShowCameraShot[],
  spectacleFields?: SpectacleShowFields,
  cableBook?: CableBookDocument,
): StageForgeShowFile {
  return commitPlannedShowFile(planShowFile(
    rig, cues, look, activeCueId, controls, timeline, media, stage, interchange, crowd, cameraShots, spectacleFields, cableBook,
  ));
}

export function planShowFileVersions(...args: Parameters<typeof makeShowFile>): ShowSchemaVersion[] {
  return requiredWriteSchemas(planShowFile(...args).version);
}

function hasV2OnlyShowState(state?: Partial<ShowState>): boolean {
  if (!state) return false;
  if (state.movingGroups !== undefined) return true;
  const laser = state.laser;
  if (!laser) return false;
  return (
    laser.patternSegments !== undefined ||
    laser.colorA !== undefined ||
    laser.colorB !== undefined ||
    laser.projectors !== undefined ||
    (laser.beamCount !== undefined && laser.beamCount < 4) ||
    laser.colorMode === 'custom' ||
    laser.colorMode === 'custom_dual'
  );
}

function hasV2OnlyFields(candidate: Record<string, unknown>): boolean {
  const rig = candidate.rig as RigConfig;
  if (rig.ledWall.cabinets !== undefined) return true;
  if (rig.trussPods.some((pod) => pod.fixtures.some((f) => f.optics !== undefined))) return true;
  if (rig.floorFx.some((f) => f.optics !== undefined)) return true;
  if (hasV2OnlyShowState(candidate.look as Partial<ShowState> | undefined)) return true;
  const cues = candidate.cues as ShowCue[];
  if (cues.some((cue) => hasV2OnlyShowState(cue.state))) return true;
  const timeline = candidate.timeline as ShowTimeline | undefined;
  return timeline?.events.some((event) => hasV2OnlyShowState(event.look)) ?? false;
}

export function estimateShowFileVersion(...args: Parameters<typeof makeShowFile>): ShowSchemaVersion {
  const planned = planShowFile(...args);
  const needed = requiredWriteSchemas(planned.version);
  if (showSchemasReady(needed)) return commitPlannedShowFile(planned).version;
  void ensureShowSchemas(needed).catch(() => {});
  if (planned.version > 2) return planned.version;
  return hasV2OnlyFields(planned.candidate) ? 2 : 1;
}

export async function makeShowFileAsync(...args: Parameters<typeof makeShowFile>): Promise<StageForgeShowFile> {
  const planned = planShowFile(...args);
  await ensureShowSchemas(requiredWriteSchemas(planned.version));
  return commitPlannedShowFile(planned);
}

const SHOW_SOURCE_MESSAGES = {
  tooLarge: 'This show JSON file exceeds the 32 MiB limit.',
  invalid: 'Choose a valid StageForge show JSON file.',
};

/** Schema version a parsed show (or loose-bundle envelope) needs, if recognisable. */
export function showSchemaVersionOf(value: unknown): ShowSchemaVersion | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const record = value as Record<string, unknown>;
  const target = record.format === 'stageforge-loose-bundle' && record.show && typeof record.show === 'object'
    ? (record.show as Record<string, unknown>).version
    : record.version;
  return isShowSchemaVersion(target) ? target : undefined;
}

function checkedShowVersion(value: unknown): ShowSchemaVersion {
  const version = value && typeof value === 'object' && 'version' in value
    ? (value as { version?: unknown }).version
    : undefined;
  if (!isShowSchemaVersion(version)) invalid('show.version', 'has an unsupported value');
  return version;
}

/** Decode an already-parsed show document (schemas for its version must be loaded). */
export function parseShowValue(value: unknown): StageForgeShowFile {
  checkedShowVersion(value);
  return decode(value, false);
}

export async function parseShowValueAsync(value: unknown): Promise<StageForgeShowFile> {
  await ensureShowSchemas([checkedShowVersion(value)]);
  return decode(value, false);
}

export function parseShowFile(source: string): StageForgeShowFile {
  return parseShowValue(readJsonSource(source, MAX_SHOW_JSON_BYTES, SHOW_SOURCE_MESSAGES).value);
}

export async function parseShowFileAsync(source: string): Promise<StageForgeShowFile> {
  return parseShowValueAsync(readJsonSource(source, MAX_SHOW_JSON_BYTES, SHOW_SOURCE_MESSAGES).value);
}

/**
 * Preload only the single schema version needed by a raw show JSON or loose-bundle JSON string.
 * Oversized, malformed, rig-only, or unsupported-version inputs return without fetching any chunk
 * so synchronous downstream callers preserve their exact context-specific validation errors.
 * Prefer `parseDocumentJsonAsync`, which parses once; this stays for callers that only preload.
 */
export async function preloadShowSchemaForDocumentJson(rawJson: string): Promise<void> {
  let parsed: unknown;
  try { parsed = readJsonSource(rawJson, MAX_SHOW_JSON_BYTES, SHOW_SOURCE_MESSAGES).value; }
  catch { return; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !('format' in parsed)) return;
  const target = showSchemaVersionOf(parsed);
  if (target) await ensureShowSchemas([target]);
}

/**
 * Strict, non-pruning validators for AI bridge proposals.
 * Reuse the latest canonical JSON Schema reader and `checkLook` directly without calling `makeShowFile`,
 * so unknown keys, out-of-range numbers, and invalid references are rejected rather than stripped.
 */
export function validateLookFragmentForRig(value: unknown, rig: RigConfig, path = 'patch'): Partial<ShowState> {
  const schema = schemaFor(LATEST_SHOW_SCHEMA_VERSION);
  const parsed = read(value, schema.$defs.cueState, path, false, schema) as Partial<ShowState>;
  checkLook(parsed, rigReferences(rig), path);
  return parsed;
}

export function validateFullLookForRig(value: unknown, rig: RigConfig, path = 'look'): ShowState {
  const schema = schemaFor(LATEST_SHOW_SCHEMA_VERSION);
  const parsed = read(value, schema.$defs.look, path, false, schema) as ShowState;
  checkLook(parsed, rigReferences(rig), path);
  return parsed;
}

export function validateCueListForRig(
  value: unknown,
  rig: RigConfig,
  path = 'cues',
  cameraShots?: readonly ShowCameraShot[],
  spectacle?: SpectacleDocument,
): ShowCue[] {
  const schema = schemaFor(LATEST_SHOW_SCHEMA_VERSION);
  const parsed = read(value, { type: 'array', maxItems: 500, items: { $ref: '#/$defs/cue' } }, path, false, schema) as ShowCue[];
  const refs = rigReferences(rig);
  const ids = new Set<string>();
  const shotIds = new Set((cameraShots ?? []).map((s) => s.id));
  parsed.forEach((cue, i) => {
    if (ids.has(cue.id)) invalid(`${path}[${i}].id`, 'duplicates another cue');
    ids.add(cue.id);
    checkLook(cue.state, refs, `${path}[${i}].state`);
    if (cue.shot && !shotIds.has(cue.shot.id)) {
      invalid(`${path}[${i}].shot.id`, `references unknown camera shot "${cue.shot.id}"`);
    }
  });
  validateBindingsOnly(spectacle, parsed.map((cue, i) => ({ path: `${path}[${i}].spectacle`, binding: cue.spectacle })));
  return parsed;
}

/** Strict proposal check: every cue/event program binding must resolve against the current spectacle programs. */
function validateBindingsOnly(spectacle: SpectacleDocument | undefined, sites: SpectacleBindingSite[]) {
  if (!sites.some((site) => site.binding)) return;
  const programs = { mode: 'preview-only', version: 1, seed: 0, programs: spectacle?.programs } as SpectacleDocument;
  validateSpectacleSemantics({ spectacle: programs, bindings: sites }, invalid, '');
}

export function validateTimelineForRig(
  value: unknown,
  rig: RigConfig,
  stage?: NativeStage,
  path = 'timeline',
  cameraShots?: readonly ShowCameraShot[],
  spectacle?: SpectacleDocument,
): ShowTimeline {
  const schema = schemaFor(LATEST_SHOW_SCHEMA_VERSION);
  const parsed = read(value, schema.$defs.timeline, path, false, schema) as ShowTimeline;
  const refs = rigReferences(rig);
  const shotIds = new Set((cameraShots ?? []).map((s) => s.id));
  let last = 0;
  for (const [index, event] of parsed.events.entries()) {
    const ep = `${path}.events[${index}]`;
    if (event.atMs < last || event.atMs > parsed.durationMs) invalid(`${ep}.atMs`, 'falls outside the ordered timeline');
    if (event.look) checkLook(event.look, refs, `${ep}.look`);
    if (event.shot && !shotIds.has(event.shot.id)) {
      invalid(`${ep}.shot.id`, `references unknown camera shot "${event.shot.id}"`);
    }
    last = event.atMs;
  }
  const stageEnd = stage?.screenEvents.at(-1)?.atMs ?? 0;
  if (stageEnd > parsed.durationMs) {
    invalid(`${path}.durationMs`, `must be at least ${stageEnd} ms to cover existing secondary wall cues`);
  }
  validateBindingsOnly(spectacle, parsed.events.map((event, i) => ({ path: `${path}.events[${i}].spectacle`, binding: event.spectacle })));
  return parsed;
}

export function validateAudioMapForRig(
  value: unknown,
  rig: RigConfig,
  path = 'audioMap',
): NonNullable<ShowState['audioMap']> {
  const schema = schemaFor(LATEST_SHOW_SCHEMA_VERSION);
  const parsed = read(value, schema.$defs.audioMap, path, false, schema) as NonNullable<ShowState['audioMap']>;
  checkLook({ audioMap: parsed }, rigReferences(rig), path);
  return parsed;
}

export function validateSecondaryScreenEventForStage(
  value: unknown,
  stage: NativeStage | undefined,
  path = 'event',
) {
  const schema = schemaFor(LATEST_SHOW_SCHEMA_VERSION);
  const parsed = read(value, schema.$defs.secondaryScreenEvent, path, false, schema) as NativeStage['screenEvents'][number];
  const walls = new Set((stage?.walls ?? []).map((w) => w.id));
  const mappings = new Set((stage?.av?.videoMappings ?? []).map((m) => m.id));
  const isSecondaryWall = walls.has(parsed.target) && parsed.target !== 'main-led';
  if (!isSecondaryWall && !mappings.has(parsed.target)) {
    invalid(`${path}.target`, 'must identify an existing secondary wall or video mapping');
  }
  return parsed;
}

if (import.meta.env.SSR) {
  await preloadAllShowSchemas();
}
