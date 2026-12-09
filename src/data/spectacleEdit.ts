import type { ShowCue } from '../types/show';
import type {
  FireworkFamily,
  FlameKind,
  FountainKind,
  SpectacleAcoustics,
  SpectacleBinding,
  SpectacleDocument,
  SpectacleDroneGroup,
  SpectacleEnvironment,
  SpectacleFixtureKind,
  SpectacleFormationKey,
  SpectacleFireworkEvent,
  SpectacleFixtureRef,
  SpectacleFlame,
  SpectacleFountain,
  SpectacleFountainPattern,
  SpectacleLevelKey,
  SpectaclePreviewBinding,
  SpectacleProgram,
  SpectacleQuaternion,
  SpectacleRack,
  SpectacleRgb,
  SpectacleRgbw,
  SpectacleTrajectoryAsset,
  SpectacleVec3,
  SpectacleWaterLight,
  SpectacleWaterLightKey,
} from '../types/spectacleTypes';
import type { ShowTimeline, TimelineEvent } from './showFile';
import { normalizeSpectacleBinding, SPECTACLE_LIMITS, validateSpectacleSemantics } from './spectacleSemantics';

/**
 * Wave F1 Planet Coaster-style spectacle authoring engine (lazy-only, `0 B` in startup closures).
 *
 * Pure immutable builders + CRUD for designing custom flame / fountain / underwater-light / firework-rack /
 * drone-swarm shows on ANY venue. Every function returns new objects and never mutates its inputs.
 * Deterministic: IDs come from the next unused `<prefix>-<n>` (no clocks, no randomness).
 *
 * VIRTUAL PREVIEW ONLY — nothing here can arm, fire, ignite, open a valve or fly anything.
 */
export const SPECTACLE_EDIT_SENTINEL = 'stageforge.spectacle.edit.v1';

export const SPECTACLE_FIXTURE_CAPS = Object.freeze({
  flames: SPECTACLE_LIMITS.flameNozzles,
  fountains: SPECTACLE_LIMITS.fountainJets,
  waterLights: SPECTACLE_LIMITS.waterLights,
  racks: SPECTACLE_LIMITS.fireworkRacks,
  drones: SPECTACLE_LIMITS.drones,
  programs: 256,
  bindingEntries: 16,
});

export interface SpectacleEditResult {
  doc: SpectacleDocument;
  refs: SpectacleFixtureRef[];
}

export interface SpectacleFixtureSummary {
  ref: SpectacleFixtureRef;
  label: string;
  kind: SpectacleFixtureKind;
  /** Sub-type (for example `projector`, `fan`, `procedural`). */
  variant: string;
  positionM: SpectacleVec3;
  yawDeg: number;
  pitchDeg: number;
}

export interface SpectacleFixtureCounts {
  flameNozzles: number;
  fountainJets: number;
  waterLights: number;
  racks: number;
  drones: number;
  programs: number;
}

const COORD_LIMIT = 2000;
const DEG = Math.PI / 180;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
const round3 = (value: number) => Math.round(value * 1000) / 1000;
const coord = (value: number) => round3(clamp(value, -COORD_LIMIT, COORD_LIMIT));
const vec3 = (v: readonly number[]): SpectacleVec3 => [coord(v[0] ?? 0), coord(v[1] ?? 0), coord(v[2] ?? 0)];
const wrapDeg = (deg: number) => {
  const d = ((((Number.isFinite(deg) ? deg : 0) + 180) % 360) + 360) % 360 - 180;
  return round3(d === -180 && deg > 0 ? 180 : d);
};

function fail(message: string): never {
  throw new Error(message);
}

/** Re-check the whole document so a builder can never hand back an invalid v24 spectacle. */
function checked(doc: SpectacleDocument): SpectacleDocument {
  validateSpectacleSemantics(
    { spectacle: doc },
    (path, reason) => fail(`${path.replace(/^show\.spectacle\.?/, '') || 'Spectacle'} ${reason}.`),
    'show',
  );
  return doc;
}

function allFixtureIds(doc: SpectacleDocument): Set<string> {
  return new Set([
    ...(doc.flames ?? []), ...(doc.fountains ?? []), ...(doc.waterLights ?? []),
    ...(doc.fireworkRacks ?? []), ...(doc.droneGroups ?? []),
  ].map((fixture) => fixture.id));
}

function nextId(taken: Set<string>, prefix: string): string {
  for (let n = 1; ; n++) {
    const id = `${prefix}-${n}`;
    if (!taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
}

function nextLabel(existing: readonly { label?: string }[], base: string): string {
  return `${base} ${existing.length + 1}`;
}

/** Symmetric row of `count` X positions spanning `spanM` centered on 0. */
export function symmetricRowX(count: number, spanM: number): number[] {
  const n = Math.max(1, Math.floor(count));
  if (n === 1) return [0];
  const span = Math.max(0, Number.isFinite(spanM) ? spanM : 0);
  return Array.from({ length: n }, (_, i) => round3(-span / 2 + (span * i) / (n - 1)));
}

export function yawPitchToQuaternion(yawDeg: number, pitchDeg: number): SpectacleQuaternion {
  const hy = (yawDeg * DEG) / 2;
  const hx = (pitchDeg * DEG) / 2;
  const cy = Math.cos(hy), sy = Math.sin(hy), cx = Math.cos(hx), sx = Math.sin(hx);
  const q: SpectacleQuaternion = [cy * sx, cx * sy, -sy * sx, cy * cx];
  return q.map((c) => Math.round(c * 1e6) / 1e6) as SpectacleQuaternion;
}

export function quaternionToYawPitch(q: readonly number[]): { yawDeg: number; pitchDeg: number } {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  const [x, y, z, w] = [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
  const m13 = 2 * (x * z + w * y);
  const m23 = 2 * (y * z - w * x);
  const m33 = 1 - 2 * (x * x + y * y);
  return { yawDeg: round3(Math.atan2(m13, m33) / DEG), pitchDeg: round3(Math.asin(clamp(-m23, -1, 1)) / DEG) };
}

export function createEmptySpectacle(seed = 1): SpectacleDocument {
  return { mode: 'preview-only', version: 1, seed: Math.floor(clamp(seed, 0, 4294967295)) };
}

export function spectacleFixtureCounts(doc: SpectacleDocument | undefined): SpectacleFixtureCounts {
  return {
    flameNozzles: (doc?.flames ?? []).reduce((sum, flame) => sum + flame.nozzleCount, 0),
    fountainJets: (doc?.fountains ?? []).reduce((sum, f) => sum + (f.kind === 'fan' ? f.fanCount ?? 1 : 1), 0),
    waterLights: doc?.waterLights?.length ?? 0,
    racks: doc?.fireworkRacks?.length ?? 0,
    drones: (doc?.droneGroups ?? []).reduce((sum, group) => sum + group.count, 0),
    programs: doc?.programs?.length ?? 0,
  };
}

// ---------- Flames ----------

export type FlameOptions = Partial<Omit<SpectacleFlame, 'id' | 'kind' | 'positionM'>>;

function makeFlame(id: string, label: string, kind: FlameKind, positionM: readonly number[], options: FlameOptions = {}): SpectacleFlame {
  const bar = kind === 'bar';
  const flame: SpectacleFlame = {
    id,
    label: options.label ?? label,
    kind,
    positionM: vec3(positionM),
    yawDeg: wrapDeg(options.yawDeg ?? 0),
    pitchDeg: round3(clamp(options.pitchDeg ?? 0, -30, 30)),
    nozzleCount: bar ? Math.round(clamp(options.nozzleCount ?? 6, 1, 12)) : 1,
    lengthM: round3(clamp(options.lengthM ?? (bar ? 2 : 0.6), 0.3, 6)),
    maxHeightM: round3(clamp(options.maxHeightM ?? (bar ? 4 : 6), 0.5, 12)),
    radiusM: round3(clamp(options.radiusM ?? (bar ? 0.1 : 0.15), 0.02, 2)),
    palette: options.palette ?? 'natural',
  };
  if (options.kelvin !== undefined) flame.kelvin = Math.round(clamp(options.kelvin, 1200, 2400));
  return flame;
}

export function addFlameFixture(
  doc: SpectacleDocument, kind: FlameKind, positionM: readonly number[], options?: FlameOptions,
): SpectacleEditResult {
  const flames = doc.flames ?? [];
  const id = nextId(allFixtureIds(doc), kind === 'bar' ? 'flame-bar' : 'flame');
  const flame = makeFlame(id, nextLabel(flames, kind === 'bar' ? 'Flame Bar' : 'Flame'), kind, positionM, options);
  return { doc: checked({ ...doc, flames: [...flames, flame] }), refs: [{ kind: 'flame', id }] };
}

export function addFlameRow(
  doc: SpectacleDocument, count: number, spanM: number, zM: number, yM: number, kind: FlameKind = 'projector',
): SpectacleEditResult {
  const taken = allFixtureIds(doc);
  const flames = [...(doc.flames ?? [])];
  const refs: SpectacleFixtureRef[] = [];
  for (const x of symmetricRowX(count, spanM)) {
    const id = nextId(taken, kind === 'bar' ? 'flame-bar' : 'flame');
    flames.push(makeFlame(id, nextLabel(flames, kind === 'bar' ? 'Flame Bar' : 'Flame'), kind, [x, yM, zM]));
    refs.push({ kind: 'flame', id });
  }
  return { doc: checked({ ...doc, flames }), refs };
}

// ---------- Fountains ----------

export type FountainOptions = Partial<Omit<SpectacleFountain, 'id' | 'kind' | 'positionM'>>;

const FOUNTAIN_DEFAULTS: Record<FountainKind, { pitchDeg: number; maxHeightM: number; label: string }> = {
  arc: { pitchDeg: 60, maxHeightM: 8, label: 'Arc Jet' },
  shooter: { pitchDeg: 90, maxHeightM: 20, label: 'Shooter' },
  mist: { pitchDeg: 90, maxHeightM: 2, label: 'Mist Ring' },
  fan: { pitchDeg: 75, maxHeightM: 10, label: 'Fan Nozzle' },
};

function makeFountain(id: string, label: string, kind: FountainKind, positionM: readonly number[], options: FountainOptions = {}): SpectacleFountain {
  const defaults = FOUNTAIN_DEFAULTS[kind];
  const fountain: SpectacleFountain = {
    id,
    label: options.label ?? label,
    kind,
    positionM: vec3(positionM),
    yawDeg: wrapDeg(options.yawDeg ?? 0),
    pitchDeg: round3(clamp(options.pitchDeg ?? defaults.pitchDeg, 0, 90)),
    maxHeightM: round3(clamp(options.maxHeightM ?? defaults.maxHeightM, 0.5, 40)),
  };
  if (kind === 'fan') fountain.fanCount = Math.round(clamp(options.fanCount ?? 5, 1, 9));
  if (options.valveLagMs !== undefined) fountain.valveLagMs = Math.round(clamp(options.valveLagMs, 0, 1000));
  if (options.waterLightIds?.length) fountain.waterLightIds = [...new Set(options.waterLightIds)].slice(0, 4);
  return fountain;
}

export function addFountainFixture(
  doc: SpectacleDocument, kind: FountainKind, positionM: readonly number[], options?: FountainOptions,
): SpectacleEditResult {
  const fountains = doc.fountains ?? [];
  const id = nextId(allFixtureIds(doc), `fountain-${kind}`);
  const fountain = makeFountain(id, nextLabel(fountains, FOUNTAIN_DEFAULTS[kind].label), kind, positionM, options);
  return { doc: checked({ ...doc, fountains: [...fountains, fountain] }), refs: [{ kind: 'fountain', id }] };
}

export function addFountainRow(
  doc: SpectacleDocument, count: number, spanM: number, zM: number, yM: number, kind: FountainKind = 'arc',
): SpectacleEditResult {
  const taken = allFixtureIds(doc);
  const fountains = [...(doc.fountains ?? [])];
  const refs: SpectacleFixtureRef[] = [];
  for (const x of symmetricRowX(count, spanM)) {
    const id = nextId(taken, `fountain-${kind}`);
    fountains.push(makeFountain(id, nextLabel(fountains, FOUNTAIN_DEFAULTS[kind].label), kind, [x, yM, zM]));
    refs.push({ kind: 'fountain', id });
  }
  return { doc: checked({ ...doc, fountains }), refs };
}

// ---------- Underwater lights ----------

export function addWaterLightFixture(
  doc: SpectacleDocument, positionM: readonly number[], rgbw: SpectacleRgbw = [0, 0.45, 1, 0],
): SpectacleEditResult {
  const lights = doc.waterLights ?? [];
  if (lights.length >= SPECTACLE_FIXTURE_CAPS.waterLights) fail(`Underwater lights are limited to ${SPECTACLE_FIXTURE_CAPS.waterLights}.`);
  const id = nextId(allFixtureIds(doc), 'water-light');
  const light: SpectacleWaterLight = {
    id,
    label: nextLabel(lights, 'Underwater RGBW'),
    positionM: vec3(positionM),
    yawDeg: 0,
    pitchDeg: 90,
    coneHalfAngleDeg: 20,
    rgbw: rgbw.map((c) => round3(clamp(c, 0, 1))) as SpectacleRgbw,
    intensity: 0.8,
  };
  return { doc: checked({ ...doc, waterLights: [...lights, light] }), refs: [{ kind: 'waterLight', id }] };
}

// ---------- Firework racks ----------

export function addFireworkRack(doc: SpectacleDocument, positionM: readonly number[], label?: string): SpectacleEditResult {
  const racks = doc.fireworkRacks ?? [];
  if (racks.length >= SPECTACLE_FIXTURE_CAPS.racks) fail(`Firework racks are limited to ${SPECTACLE_FIXTURE_CAPS.racks}.`);
  const id = nextId(allFixtureIds(doc), 'rack');
  const rack: SpectacleRack = { id, label: label ?? nextLabel(racks, 'Mortar Rack'), positionM: vec3(positionM), quaternion: [0, 0, 0, 1] };
  return { doc: checked({ ...doc, fireworkRacks: [...racks, rack] }), refs: [{ kind: 'fireworkRack', id }] };
}

export function addFireworkRackRow(doc: SpectacleDocument, count: number, spanM: number, zM: number, yM: number): SpectacleEditResult {
  const taken = allFixtureIds(doc);
  const racks = [...(doc.fireworkRacks ?? [])];
  const xs = symmetricRowX(count, spanM);
  if (racks.length + xs.length > SPECTACLE_FIXTURE_CAPS.racks) fail(`Firework racks are limited to ${SPECTACLE_FIXTURE_CAPS.racks}.`);
  const refs: SpectacleFixtureRef[] = [];
  for (const x of xs) {
    const id = nextId(taken, 'rack');
    racks.push({ id, label: nextLabel(racks, 'Mortar Rack'), positionM: vec3([x, yM, zM]), quaternion: [0, 0, 0, 1] });
    refs.push({ kind: 'fireworkRack', id });
  }
  return { doc: checked({ ...doc, fireworkRacks: racks }), refs };
}

// ---------- Drone swarms ----------

export type DroneGroupOptions = Partial<Omit<SpectacleDroneGroup, 'id' | 'originM' | 'count'>>;

export function addDroneGroup(
  doc: SpectacleDocument, originM: readonly number[], count = 100, options: DroneGroupOptions = {},
): SpectacleEditResult {
  const groups = doc.droneGroups ?? [];
  const id = nextId(allFixtureIds(doc), 'drones');
  const origin = vec3(originM);
  const source = options.source ?? 'procedural';
  const group: SpectacleDroneGroup = {
    id,
    label: options.label ?? nextLabel(groups, 'Drone Swarm'),
    count: Math.round(clamp(count, 1, 2048)),
    source,
    originM: origin,
    yawDeg: wrapDeg(options.yawDeg ?? 0),
    scale: round3(clamp(options.scale ?? 1, 0.1, 10)),
    minClearanceM: round3(clamp(options.minClearanceM ?? 1.5, 0.5, 10)),
    startMs: Math.round(clamp(options.startMs ?? 0, 0, 3600000)),
  };
  if (source === 'asset') {
    if (options.assetId === undefined) fail('An asset-driven drone swarm needs a trajectory asset.');
    group.assetId = options.assetId;
  } else {
    group.formation = options.formation ? structuredClone(options.formation) : {
      algorithm: 'sf-formations-1',
      seed: doc.seed,
      keys: [{
        atMs: 0, shape: 'grid', centerM: vec3([origin[0], origin[1] + 60, origin[2]]), sizeM: 40, yawDeg: 0,
        transitionMs: 2000, rgb: [1, 1, 1],
      }],
    };
  }
  return { doc: checked({ ...doc, droneGroups: [...groups, group] }), refs: [{ kind: 'droneGroup', id }] };
}

/** v24 drone caps: groups per show, trajectory assets per show, formation keys per group. */
export const DRONE_GROUP_MAX = 16;
export const DRONE_ASSET_MAX = 16;
export const DRONE_FORMATION_KEY_MAX = 128;
export const DRONE_TEXT_PATTERN = /^[A-Z0-9 ]{1,24}$/;
const FORMATION_SHAPES = new Set(['grid', 'ring', 'sphere', 'heart', 'star', 'arch', 'text']);

/** Formation text as the planner accepts it: upper-case `A–Z 0–9 space`, 1–24 characters (`null` when nothing is left). */
export function normalizeFormationText(text: string | undefined): string | null {
  const t = (text ?? '').toUpperCase().replace(/[^A-Z0-9 ]/g, '').slice(0, 24);
  return DRONE_TEXT_PATTERN.test(t) && t.trim() ? t : null;
}

function requireDroneGroup(doc: SpectacleDocument, groupId: string): SpectacleDroneGroup {
  return doc.droneGroups?.find((g) => g.id === groupId) ?? fail(`Unknown drone group "${groupId}".`);
}

function withDroneGroup(doc: SpectacleDocument, group: SpectacleDroneGroup): SpectacleDocument {
  return checked({ ...doc, droneGroups: (doc.droneGroups ?? []).map((g) => (g.id === group.id ? group : g)) });
}

function sanitizeFormationKey(key: SpectacleFormationKey): SpectacleFormationKey {
  const shape = FORMATION_SHAPES.has(key.shape) ? key.shape : 'grid';
  const out: SpectacleFormationKey = {
    atMs: Math.round(clamp(key.atMs, 0, 3600000)),
    shape,
    centerM: vec3(key.centerM),
    sizeM: round3(clamp(key.sizeM, 1, 500)),
    yawDeg: wrapDeg(key.yawDeg),
    transitionMs: Math.round(clamp(key.transitionMs, 500, 60000)),
    rgb: [0, 1, 2].map((i) => Math.round(clamp(key.rgb?.[i] ?? 1, 0, 1) * 10000) / 10000) as SpectacleRgb,
  };
  if (shape === 'text') out.text = normalizeFormationText(key.text) ?? fail('Formation text must be 1–24 characters A–Z, 0–9 or space.');
  return out;
}

/**
 * Sort keys by time (stable), nudging collisions 20 ms later; `index` is where input key `track` ended up. Keys pushed
 * past the 1 h cap are walked BACKWARD from 3,600,000 ms so times always stay strictly increasing (`L8`).
 */
function orderedKeys(keys: SpectacleFormationKey[], track = -1): { keys: SpectacleFormationKey[]; index: number } {
  const order = keys.map((k, i) => ({ k, i })).sort((a, b) => a.k.atMs - b.k.atMs || a.i - b.i);
  const sorted = order.map(({ k }) => k);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].atMs <= sorted[i - 1].atMs) sorted[i] = { ...sorted[i], atMs: sorted[i - 1].atMs + 20 };
  }
  for (let i = sorted.length - 1; i >= 0; i--) {
    const cap = i === sorted.length - 1 ? 3600000 : sorted[i + 1].atMs - 20;
    if (sorted[i].atMs > cap) sorted[i] = { ...sorted[i], atMs: Math.max(0, cap) };
  }
  return { keys: sorted, index: Math.max(0, order.findIndex(({ i }) => i === track)) };
}

/** Drone-group inspector patch (count, origin, yaw, scale, clearance, start, label); re-validated as a whole. */
export function updateDroneGroup(
  doc: SpectacleDocument, groupId: string,
  patch: Partial<Pick<SpectacleDroneGroup, 'label' | 'count' | 'originM' | 'yawDeg' | 'scale' | 'minClearanceM' | 'startMs'>>,
): SpectacleDocument {
  requireDroneGroup(doc, groupId);
  return updateSpectacleFixture(doc, { kind: 'droneGroup', id: groupId }, patch);
}

/** Append a formation key (defaults continue from the last key 10 s later); returns the new key's sorted index. */
export function addFormationKey(
  doc: SpectacleDocument, groupId: string, key: Partial<SpectacleFormationKey> = {},
): { doc: SpectacleDocument; index: number } {
  const group = requireDroneGroup(doc, groupId);
  if (group.source !== 'procedural' || !group.formation) fail('Formation keys belong to procedural drone groups.');
  const keys = group.formation.keys;
  if (keys.length >= DRONE_FORMATION_KEY_MAX) fail(`Drone formations are limited to ${DRONE_FORMATION_KEY_MAX} keys.`);
  const last = keys[keys.length - 1];
  const base: SpectacleFormationKey = last
    ? { ...structuredClone(last), atMs: last.atMs + 10000 }
    : { atMs: 0, shape: 'grid', centerM: vec3([group.originM[0], group.originM[1] + 60, group.originM[2]]), sizeM: 40, yawDeg: 0, transitionMs: 2000, rgb: [1, 1, 1] };
  const next = sanitizeFormationKey({ ...base, ...key, ...(key.shape === 'text' && key.text === undefined ? { text: 'HELLO' } : {}) } as SpectacleFormationKey);
  if (next.shape !== 'text') delete next.text;
  const { keys: ordered, index } = orderedKeys([...keys, next], keys.length);
  return { doc: withDroneGroup(doc, { ...group, formation: { ...group.formation, keys: ordered } }), index };
}

/** Patch formation key `index` (sorted order); returns the document and the key's new index after re-sorting. */
export function updateFormationKey(
  doc: SpectacleDocument, groupId: string, index: number, patch: Partial<SpectacleFormationKey>,
): { doc: SpectacleDocument; index: number } {
  const group = requireDroneGroup(doc, groupId);
  const keys = group.formation?.keys ?? [];
  const current = keys[index] ?? fail(`Formation key ${index + 1} does not exist.`);
  const merged = { ...current, ...patch } as SpectacleFormationKey;
  if (merged.shape === 'text' && merged.text === undefined) merged.text = 'HELLO';
  const next = sanitizeFormationKey(merged);
  if (next.shape !== 'text') delete next.text;
  const list = keys.map((k, i) => (i === index ? next : k));
  const { keys: ordered, index: at } = orderedKeys(list, index);
  return { doc: withDroneGroup(doc, { ...group, formation: { ...group.formation!, keys: ordered } }), index: at };
}

/** Delete formation key `index` (a procedural group always keeps at least one key). */
export function removeFormationKey(doc: SpectacleDocument, groupId: string, index: number): SpectacleDocument {
  const group = requireDroneGroup(doc, groupId);
  const keys = group.formation?.keys ?? [];
  if (!keys[index]) fail(`Formation key ${index + 1} does not exist.`);
  if (keys.length <= 1) fail('A procedural drone swarm needs at least one formation key.');
  return withDroneGroup(doc, { ...group, formation: { ...group.formation!, keys: keys.filter((_, i) => i !== index) } });
}

/** Spectacle half of a drone import (`importDroneFile(...).spectaclePatch`). */
export interface DroneImportPatch {
  droneGroups: readonly SpectacleDroneGroup[];
  assets: readonly SpectacleTrajectoryAsset[];
  programs?: readonly SpectacleProgram[];
}

/** Show-level caps a drone import must fit (total drones, groups, assets) — `null` when it fits. */
export function droneImportCapProblem(doc: SpectacleDocument | undefined, droneCount: number, groups = 1, assets = 1): string | null {
  const drones = (doc?.droneGroups ?? []).reduce((n, g) => n + g.count, 0);
  if (drones + droneCount > SPECTACLE_LIMITS.drones) {
    return `Import needs ${droneCount} drone(s) but only ${Math.max(0, SPECTACLE_LIMITS.drones - drones)} of ${SPECTACLE_LIMITS.drones} are free.`;
  }
  if ((doc?.droneGroups?.length ?? 0) + groups > DRONE_GROUP_MAX) return `Drone groups are limited to ${DRONE_GROUP_MAX}.`;
  if ((doc?.assets?.length ?? 0) + assets > DRONE_ASSET_MAX) return `Trajectory assets are limited to ${DRONE_ASSET_MAX}.`;
  return null;
}

/**
 * Merge a drone import ATOMICALLY: groups get fresh unique fixture IDs, an asset whose id + SHA-256 already exist is
 * reused, a colliding id with different bytes gets a fresh id, programs are re-keyed, and the whole document is
 * re-validated (throws, leaving the input untouched, on any cap or semantic failure). `assetIds` maps import asset
 * ids to the ids stored in the show (the bundle entries must use the mapped ids).
 */
export function applyDroneImport(
  doc: SpectacleDocument, patch: DroneImportPatch,
): SpectacleEditResult & { assetIds: Map<string, string>; groupIds: string[] } {
  const existingAssets = doc.assets ?? [];
  const assetIds = new Map<string, string>();
  const newAssets: SpectacleTrajectoryAsset[] = [];
  const takenAssets = new Set(existingAssets.map((a) => a.id));
  for (const asset of patch.assets) {
    const same = existingAssets.find((a) => a.id === asset.id && a.sha256 === asset.sha256)
      ?? newAssets.find((a) => a.sha256 === asset.sha256);
    if (same) { assetIds.set(asset.id, same.id); continue; }
    const id = takenAssets.has(asset.id) ? nextId(takenAssets, asset.id.slice(0, 56)) : (takenAssets.add(asset.id), asset.id);
    assetIds.set(asset.id, id);
    newAssets.push({ ...structuredClone(asset), id });
  }
  const added = patch.droneGroups.reduce((n, g) => n + g.count, 0);
  const capProblem = droneImportCapProblem(doc, added, patch.droneGroups.length, newAssets.length);
  if (capProblem) fail(capProblem);
  const taken = allFixtureIds(doc);
  const groupMap = new Map<string, string>();
  const groups = doc.droneGroups ?? [];
  const imported: SpectacleDroneGroup[] = patch.droneGroups.map((g, i) => {
    const id = taken.has(g.id) ? nextId(taken, 'drones') : (taken.add(g.id), g.id);
    groupMap.set(g.id, id);
    const copy = sanitizeFixture('droneGroup', { ...structuredClone(g), id, label: (g.label ?? `Imported Swarm ${groups.length + i + 1}`).slice(0, 128) }) as SpectacleDroneGroup;
    if (copy.assetId !== undefined) copy.assetId = assetIds.get(copy.assetId) ?? fail(`Imported group "${g.id}" references unknown asset "${copy.assetId}".`);
    return copy;
  });
  const programs = [...(doc.programs ?? [])];
  for (const source of patch.programs ?? []) {
    if (programs.length >= SPECTACLE_FIXTURE_CAPS.programs) fail(`Spectacle programs are limited to ${SPECTACLE_FIXTURE_CAPS.programs}.`);
    const id = programs.some((p) => p.id === source.id) ? nextSpectacleProgramId({ ...doc, programs }) : source.id;
    const droneTracks = (source.droneTracks ?? []).map((t) => ({
      ...structuredClone(t),
      droneGroupId: groupMap.get(t.droneGroupId) ?? fail(`Imported track references unknown group "${t.droneGroupId}".`),
      ...(t.trajectoryAssetId !== undefined ? { trajectoryAssetId: assetIds.get(t.trajectoryAssetId) ?? t.trajectoryAssetId } : {}),
    }));
    programs.push(dropEmptyProgramLists({ ...structuredClone(source), id, droneTracks }));
  }
  const next = checked({
    ...doc,
    droneGroups: [...groups, ...imported],
    assets: [...existingAssets, ...newAssets],
    ...(programs.length ? { programs } : {}),
  });
  return { doc: next, refs: imported.map((g) => ({ kind: 'droneGroup' as const, id: g.id })), assetIds, groupIds: imported.map((g) => g.id) };
}

// ---------- Generic fixture CRUD ----------

type AnyFixture = SpectacleFlame | SpectacleFountain | SpectacleWaterLight | SpectacleRack | SpectacleDroneGroup;
type FixtureListKey = 'flames' | 'fountains' | 'waterLights' | 'fireworkRacks' | 'droneGroups';

const LIST_KEY: Record<SpectacleFixtureKind, FixtureListKey> = {
  flame: 'flames',
  fountain: 'fountains',
  waterLight: 'waterLights',
  fireworkRack: 'fireworkRacks',
  droneGroup: 'droneGroups',
};

function fixtureList(doc: SpectacleDocument, kind: SpectacleFixtureKind): AnyFixture[] {
  return (doc[LIST_KEY[kind]] ?? []) as AnyFixture[];
}

function withFixtureList(doc: SpectacleDocument, kind: SpectacleFixtureKind, list: AnyFixture[]): SpectacleDocument {
  return { ...doc, [LIST_KEY[kind]]: list } as SpectacleDocument;
}

export function findSpectacleFixture(doc: SpectacleDocument | undefined, ref: SpectacleFixtureRef): AnyFixture | undefined {
  return doc ? fixtureList(doc, ref.kind).find((fixture) => fixture.id === ref.id) : undefined;
}

function requireIndex(doc: SpectacleDocument, ref: SpectacleFixtureRef): number {
  const index = fixtureList(doc, ref.kind).findIndex((fixture) => fixture.id === ref.id);
  if (index < 0) fail(`Spectacle fixture "${ref.id}" no longer exists.`);
  return index;
}

/** Clamp every numeric field of a fixture back into its schema bounds after a free-form inspector patch. */
function sanitizeFixture(kind: SpectacleFixtureKind, fixture: AnyFixture): AnyFixture {
  switch (kind) {
    case 'flame': {
      const f = fixture as SpectacleFlame;
      const label = f.label;
      const out = makeFlame(f.id, label ?? f.id, f.kind, f.positionM, { ...f });
      if (label === undefined) delete out.label;
      return out;
    }
    case 'fountain': {
      const f = fixture as SpectacleFountain;
      const out = makeFountain(f.id, f.label ?? f.id, f.kind, f.positionM, { ...f });
      if (f.label === undefined) delete out.label;
      return out;
    }
    case 'waterLight': {
      const f = fixture as SpectacleWaterLight;
      return {
        ...f,
        positionM: vec3(f.positionM),
        yawDeg: wrapDeg(f.yawDeg),
        pitchDeg: round3(clamp(f.pitchDeg, -90, 90)),
        coneHalfAngleDeg: round3(clamp(f.coneHalfAngleDeg, 1, 80)),
        rgbw: f.rgbw.map((c) => round3(clamp(c, 0, 1))) as SpectacleRgbw,
        intensity: round3(clamp(f.intensity, 0, 1)),
      };
    }
    case 'fireworkRack': {
      const f = fixture as SpectacleRack;
      const q = f.quaternion.map((c) => clamp(c, -1, 1));
      return { ...f, positionM: vec3(f.positionM), quaternion: (Math.hypot(...q) > 1e-6 ? q : [0, 0, 0, 1]) as SpectacleQuaternion };
    }
    case 'droneGroup': {
      const f = fixture as SpectacleDroneGroup;
      return {
        ...f,
        count: Math.round(clamp(f.count, 1, 2048)),
        originM: vec3(f.originM),
        yawDeg: wrapDeg(f.yawDeg),
        scale: round3(clamp(f.scale, 0.1, 10)),
        minClearanceM: round3(clamp(f.minClearanceM, 0.5, 10)),
        startMs: Math.round(clamp(f.startMs, 0, 3600000)),
      };
    }
  }
}

/** Patch any inspector field (id is immutable). Values are clamped to schema bounds; caps are re-validated. */
export function updateSpectacleFixture(
  doc: SpectacleDocument, ref: SpectacleFixtureRef, patch: Partial<AnyFixture>,
): SpectacleDocument {
  const index = requireIndex(doc, ref);
  const list = [...fixtureList(doc, ref.kind)];
  const { id: _ignored, ...rest } = patch as Partial<AnyFixture> & { id?: string };
  list[index] = sanitizeFixture(ref.kind, { ...list[index], ...rest } as AnyFixture);
  return checked(withFixtureList(doc, ref.kind, list));
}

/** Move / rotate a placed fixture (3D Transform Gizmo + inspector). */
export function transformSpectacleFixture(
  doc: SpectacleDocument, ref: SpectacleFixtureRef, positionM: readonly number[], yawDeg?: number, pitchDeg?: number,
): SpectacleDocument {
  const current = fixtureList(doc, ref.kind)[requireIndex(doc, ref)];
  if (ref.kind === 'droneGroup') {
    return updateSpectacleFixture(doc, ref, { originM: vec3(positionM), ...(yawDeg !== undefined ? { yawDeg } : {}) });
  }
  if (ref.kind === 'fireworkRack') {
    const prior = quaternionToYawPitch((current as SpectacleRack).quaternion);
    const quaternion = yawDeg === undefined && pitchDeg === undefined
      ? (current as SpectacleRack).quaternion
      : yawPitchToQuaternion(yawDeg ?? prior.yawDeg, pitchDeg ?? prior.pitchDeg);
    return updateSpectacleFixture(doc, ref, { positionM: vec3(positionM), quaternion });
  }
  return updateSpectacleFixture(doc, ref, {
    positionM: vec3(positionM),
    ...(yawDeg !== undefined ? { yawDeg } : {}),
    ...(pitchDeg !== undefined ? { pitchDeg } : {}),
  });
}

export function duplicateSpectacleFixture(
  doc: SpectacleDocument, ref: SpectacleFixtureRef, offsetM: readonly number[] = [1, 0, 0],
): SpectacleEditResult {
  const source = fixtureList(doc, ref.kind)[requireIndex(doc, ref)];
  const copy = structuredClone(source) as AnyFixture & { positionM?: SpectacleVec3; originM?: SpectacleVec3 };
  const prefix = ref.kind === 'flame' ? ((source as SpectacleFlame).kind === 'bar' ? 'flame-bar' : 'flame')
    : ref.kind === 'fountain' ? `fountain-${(source as SpectacleFountain).kind}`
    : ref.kind === 'waterLight' ? 'water-light' : ref.kind === 'fireworkRack' ? 'rack' : 'drones';
  copy.id = nextId(allFixtureIds(doc), prefix);
  if (source.label !== undefined) copy.label = `${source.label} copy`.slice(0, 128);
  const shift = (v: SpectacleVec3) => vec3([v[0] + (offsetM[0] ?? 0), v[1] + (offsetM[1] ?? 0), v[2] + (offsetM[2] ?? 0)]);
  if (copy.positionM) copy.positionM = shift(copy.positionM);
  if (copy.originM) copy.originM = shift(copy.originM);
  return {
    doc: checked(withFixtureList(doc, ref.kind, [...fixtureList(doc, ref.kind), copy])),
    refs: [{ kind: ref.kind, id: copy.id }],
  };
}

function dropEmptyProgramLists(program: SpectacleProgram): SpectacleProgram {
  const out = { ...program } as SpectacleProgram & Record<string, unknown>;
  for (const key of ['flameTracks', 'fountainTracks', 'fountainPatterns', 'waterLightTracks', 'fireworkEvents', 'droneTracks'] as const) {
    if ((out[key] as unknown[] | undefined)?.length === 0) delete out[key];
  }
  return out;
}

/** Delete a fixture AND every dangling reference to it (program tracks, patterns, events, light links, bindings). */
export function deleteSpectacleFixture(doc: SpectacleDocument, ref: SpectacleFixtureRef): SpectacleDocument {
  requireIndex(doc, ref);
  const id = ref.id;
  let next = withFixtureList(doc, ref.kind, fixtureList(doc, ref.kind).filter((fixture) => fixture.id !== id));
  if (ref.kind === 'waterLight' && next.fountains) {
    next = {
      ...next,
      fountains: next.fountains.map((fountain) => {
        if (!fountain.waterLightIds?.includes(id)) return fountain;
        const waterLightIds = fountain.waterLightIds.filter((lightId) => lightId !== id);
        const copy: SpectacleFountain = { ...fountain, waterLightIds };
        if (!waterLightIds.length) delete copy.waterLightIds;
        return copy;
      }),
    };
  }
  if (next.programs) {
    next = {
      ...next,
      programs: next.programs.map((program) => dropEmptyProgramLists({
        ...program,
        flameTracks: ref.kind === 'flame' ? program.flameTracks?.filter((t) => t.flameId !== id) : program.flameTracks,
        fountainTracks: ref.kind === 'fountain' ? program.fountainTracks?.filter((t) => t.fountainId !== id) : program.fountainTracks,
        fountainPatterns: ref.kind === 'fountain'
          ? program.fountainPatterns
            ?.map((pattern) => ({ ...pattern, fountainIds: pattern.fountainIds.filter((fid) => fid !== id) }))
            .filter((pattern) => pattern.fountainIds.length > 0)
          : program.fountainPatterns,
        waterLightTracks: ref.kind === 'waterLight' ? program.waterLightTracks?.filter((t) => t.waterLightId !== id) : program.waterLightTracks,
        fireworkEvents: ref.kind === 'fireworkRack' ? program.fireworkEvents?.filter((e) => e.rackId !== id) : program.fireworkEvents,
        droneTracks: ref.kind === 'droneGroup' ? program.droneTracks?.filter((t) => t.droneGroupId !== id) : program.droneTracks,
      })),
    };
    for (const program of next.programs ?? []) {
      for (const key of Object.keys(program) as (keyof SpectacleProgram)[]) if (program[key] === undefined) delete program[key];
    }
  }
  if (next.previewBindings) {
    const kindParam = ref.kind === 'flame' ? 'flameFire' : ref.kind === 'fountain' ? 'fountainHeight'
      : ref.kind === 'waterLight' ? 'waterLightRgbw' : null;
    next = { ...next, previewBindings: next.previewBindings.filter((b) => !(b.parameter === kindParam && b.targetId === id)) };
  }
  return checked(next);
}

// ---------- Programs ----------

export function upsertSpectacleProgram(doc: SpectacleDocument, program: SpectacleProgram): SpectacleDocument {
  const programs = doc.programs ?? [];
  const index = programs.findIndex((p) => p.id === program.id);
  if (index < 0 && programs.length >= SPECTACLE_FIXTURE_CAPS.programs) fail(`Spectacle programs are limited to ${SPECTACLE_FIXTURE_CAPS.programs}.`);
  const clean = dropEmptyProgramLists({
    ...structuredClone(program),
    durationMs: Math.round(clamp(program.durationMs, 1, 3600000)),
  });
  const next = index < 0 ? [...programs, clean] : programs.map((p, i) => (i === index ? clean : p));
  return checked({ ...doc, programs: next });
}

export function nextSpectacleProgramId(doc: SpectacleDocument | undefined): string {
  return nextId(new Set((doc?.programs ?? []).map((p) => p.id)), 'program');
}

export function deleteSpectacleProgram(doc: SpectacleDocument, programId: string): SpectacleDocument {
  return checked({ ...doc, programs: (doc.programs ?? []).filter((p) => p.id !== programId) });
}

// ---------- Cue / timeline bindings ----------

export type SpectacleBindAction = 'start' | 'stop' | 'remove';

function applyBinding(
  binding: SpectacleBinding | undefined, programId: string, action: SpectacleBindAction, offsetMs: number,
): SpectacleBinding | undefined {
  const starts = (binding?.starts ?? []).filter((s) => s.programId !== programId).map((s) => ({ ...s }));
  const stops = (binding?.stops ?? []).filter((id) => id !== programId);
  if (action === 'start') starts.push({ programId, offsetMs: Math.round(clamp(offsetMs, 0, 3600000)) });
  if (action === 'stop') stops.push(programId);
  if (starts.length > SPECTACLE_FIXTURE_CAPS.bindingEntries || stops.length > SPECTACLE_FIXTURE_CAPS.bindingEntries) {
    fail(`A cue or event can start or stop at most ${SPECTACLE_FIXTURE_CAPS.bindingEntries} programs.`);
  }
  return normalizeSpectacleBinding({ starts, stops });
}

function setBinding<T extends { spectacle?: SpectacleBinding }>(item: T, binding: SpectacleBinding | undefined): T {
  const copy = { ...item };
  if (binding) copy.spectacle = binding;
  else delete copy.spectacle;
  return copy;
}

export function bindProgramToCue(
  cues: readonly ShowCue[], cueId: string, programId: string, action: SpectacleBindAction, offsetMs = 0,
): ShowCue[] {
  if (!cues.some((cue) => cue.id === cueId)) fail(`Cue "${cueId}" no longer exists.`);
  return cues.map((cue) => (cue.id === cueId ? setBinding(cue, applyBinding(cue.spectacle, programId, action, offsetMs)) : cue));
}

function eventHasOtherContent(event: TimelineEvent) {
  return Object.entries(event).some(([key, value]) => key !== 'atMs' && value !== undefined);
}

/**
 * `L4`: an event whose binding was pruned must never be left as a bare `{ atMs }` (schema `minProperties: 2`). Bare
 * non-zero events are dropped; a bare Event 0 is dropped only when it is the sole event (a valid empty recording).
 */
function keepPrunedEvent(event: TimelineEvent, index: number, total: number) {
  return eventHasOtherContent(event) || (index === 0 && total > 1);
}

/** Minimum length of a take created from a blank timeline by the Timeline Sequencer. */
export const SPECTACLE_SEQUENCER_MIN_DURATION_MS = 60_000;

/** Complete Event 0 snapshot (`initialEvent`): everything a timeline event carries except `atMs`. */
export type SpectacleInitialSnapshot = Omit<TimelineEvent, 'atMs'>;

/**
 * Bind a program to the timeline event at `eventAtMs` (the event's identity on the take). When no event exists at
 * that time, a binding-only event is inserted in order; a binding-only event that becomes empty is removed.
 *
 * Whole-show sequencing (`H5`): with no take or an empty one, a valid minimal take is created — Event 0 at `0 ms`
 * carrying `fallbackEvent0` (the current desk look), plus the bound event at `atMs` — with
 * `durationMs >= max(atMs + programDurationMs, 60 s)`. Starting a program also extends an existing take so the
 * program can finish.
 */
export function bindProgramToTimelineEvent(
  timeline: ShowTimeline | undefined,
  eventAtMs: number,
  programId: string,
  action: SpectacleBindAction,
  fallbackEvent0?: SpectacleInitialSnapshot,
  programDurationMs = 0,
): ShowTimeline {
  const runMs = action === 'start' && Number.isFinite(programDurationMs) ? Math.max(0, Math.round(programDurationMs)) : 0;
  const requestedMs = Math.round(clamp(eventAtMs, 0, 3_600_000));
  if (!timeline || timeline.events.length === 0) {
    if (action === 'remove') return timeline ?? { durationMs: 0, events: [] };
    if (!fallbackEvent0?.look) fail('Binding on a blank timeline needs the current desk look for Event 0.');
    const event0: TimelineEvent = { ...structuredClone(fallbackEvent0), atMs: 0 };
    delete (event0 as { cueModified?: unknown }).cueModified;
    const seeded: ShowTimeline = {
      ...timeline,
      durationMs: Math.max(timeline?.durationMs ?? 0, requestedMs + runMs, SPECTACLE_SEQUENCER_MIN_DURATION_MS),
      events: [event0],
    };
    return bindProgramToTimelineEvent(seeded, requestedMs, programId, action);
  }
  const durationMs = Math.max(timeline.durationMs, requestedMs + runMs);
  const atMs = requestedMs;
  const events = [...timeline.events];
  let index = events.findIndex((event) => event.atMs === atMs);
  if (index < 0) {
    if (action === 'remove') return timeline;
    const binding = applyBinding(undefined, programId, action, 0);
    let insertAt = events.findIndex((event) => event.atMs > atMs);
    if (insertAt < 0) insertAt = events.length;
    events.splice(insertAt, 0, { atMs, ...(binding ? { spectacle: binding } : {}) });
    return { ...timeline, durationMs, events };
  }
  // Prefer the last event at this exact time so the binding applies after same-time look changes.
  while (index + 1 < events.length && events[index + 1].atMs === atMs) index++;
  const updated = setBinding(events[index], applyBinding(events[index].spectacle, programId, action, 0));
  if (keepPrunedEvent(updated, index, events.length)) events[index] = updated;
  else events.splice(index, 1);
  return { ...timeline, durationMs, events };
}

/** One spectacle-bound timeline event, for the Timeline Sequencer list. */
export interface SpectacleSequencerEntry {
  atMs: number;
  starts: { programId: string; offsetMs: number }[];
  stops: string[];
}

/** Every timeline event carrying a `spectacle` binding, in take order. */
export function listTimelineSpectacleBindings(timeline: ShowTimeline | undefined): SpectacleSequencerEntry[] {
  const out: SpectacleSequencerEntry[] = [];
  for (const event of timeline?.events ?? []) {
    const binding = event.spectacle;
    if (!binding) continue;
    out.push({ atMs: event.atMs, starts: (binding.starts ?? []).map((s) => ({ ...s })), stops: [...(binding.stops ?? [])] });
  }
  return out;
}

/** Remove the spectacle binding from every event at `atMs` (dropping events left bare, `L4`). */
export function unbindTimelineSpectacleAt(timeline: ShowTimeline, atMs: number): ShowTimeline {
  const events: TimelineEvent[] = [];
  timeline.events.forEach((event, i) => {
    if (event.atMs !== atMs || !event.spectacle) {
      events.push(event);
      return;
    }
    const updated = setBinding(event, undefined);
    if (keepPrunedEvent(updated, i, timeline.events.length)) events.push(updated);
  });
  return { ...timeline, events };
}

/** `mm:ss` (or `mm:ss.t` for sub-second positions) for the Timeline Sequencer. */
export function formatSequencerTime(ms: number): string {
  const safe = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalSec = Math.floor(safe / 1000);
  const tenths = Math.floor((safe % 1000) / 100);
  const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');
  return tenths ? `${mm}:${ss}.${tenths}` : `${mm}:${ss}`;
}

/** Remove every cue binding to a deleted program. */
export function removeProgramFromCues(cues: readonly ShowCue[], programId: string): ShowCue[] {
  return cues.map((cue) => (cue.spectacle ? setBinding(cue, applyBinding(cue.spectacle, programId, 'remove', 0)) : cue));
}

/** Remove every timeline binding to a deleted program (dropping events left bare, `L4`). */
export function removeProgramFromTimeline(timeline: ShowTimeline, programId: string): ShowTimeline {
  const events: TimelineEvent[] = [];
  timeline.events.forEach((event, i) => {
    if (!event.spectacle) {
      events.push(event);
      return;
    }
    const updated = setBinding(event, applyBinding(event.spectacle, programId, 'remove', 0));
    if (keepPrunedEvent(updated, i, timeline.events.length)) events.push(updated);
  });
  return { ...timeline, events };
}

// ---------- Listing for UI & 3D selection ----------

export function listSpectacleFixtures(doc: SpectacleDocument | undefined): SpectacleFixtureSummary[] {
  if (!doc) return [];
  const out: SpectacleFixtureSummary[] = [];
  for (const f of doc.flames ?? []) {
    out.push({ ref: { kind: 'flame', id: f.id }, label: f.label ?? f.id, kind: 'flame', variant: f.kind, positionM: f.positionM, yawDeg: f.yawDeg, pitchDeg: f.pitchDeg });
  }
  for (const f of doc.fountains ?? []) {
    out.push({ ref: { kind: 'fountain', id: f.id }, label: f.label ?? f.id, kind: 'fountain', variant: f.kind, positionM: f.positionM, yawDeg: f.yawDeg, pitchDeg: f.pitchDeg });
  }
  for (const f of doc.waterLights ?? []) {
    out.push({ ref: { kind: 'waterLight', id: f.id }, label: f.label ?? f.id, kind: 'waterLight', variant: 'rgbw', positionM: f.positionM, yawDeg: f.yawDeg, pitchDeg: f.pitchDeg });
  }
  for (const f of doc.fireworkRacks ?? []) {
    const { yawDeg, pitchDeg } = quaternionToYawPitch(f.quaternion);
    out.push({ ref: { kind: 'fireworkRack', id: f.id }, label: f.label ?? f.id, kind: 'fireworkRack', variant: 'mortar', positionM: f.positionM, yawDeg, pitchDeg });
  }
  for (const f of doc.droneGroups ?? []) {
    out.push({ ref: { kind: 'droneGroup', id: f.id }, label: f.label ?? f.id, kind: 'droneGroup', variant: f.source, positionM: f.originM, yawDeg: f.yawDeg, pitchDeg: 0 });
  }
  return out;
}

export function sameFixtureRef(a: SpectacleFixtureRef | null | undefined, b: SpectacleFixtureRef | null | undefined): boolean {
  return Boolean(a && b && a.kind === b.kind && a.id === b.id);
}

// ---------- Wave F2: flame bursts, fountain dance patterns, underwater RGBW keys, RX preview bindings ----------

export const F2_DEFAULT_BURST_MS = 600;
/** `L4`: shown for an unset fountain `valveLagMs`; equals the runtime's `FOUNTAIN_DEFAULT_VALVE_LAG_MS` (tested). */
export const DEFAULT_FOUNTAIN_VALVE_LAG_MS = 0;

function requireProgram(doc: SpectacleDocument, programId: string): SpectacleProgram {
  const program = (doc.programs ?? []).find((p) => p.id === programId);
  if (!program) fail(`Spectacle program "${programId}" no longer exists.`);
  return program;
}

export interface SpectacleFlameBurst {
  startMs: number;
  endMs: number;
  /** Level of the burst's first key. */
  level: number;
  /** `M5`: later `level > 0` keys inside the burst (level changes), preserved verbatim across burst edits. */
  interior?: SpectacleLevelKey[];
  /** `false` when the run has no closing 0 key (holds to the program end); a rewrite then adds none. */
  closed?: boolean;
}

/** Bursts (consecutive `level > 0` keys, step interpolation) of one flame track. */
export function listFlameBursts(program: SpectacleProgram | undefined, flameId: string): SpectacleFlameBurst[] {
  const keys = program?.flameTracks?.find((t) => t.flameId === flameId)?.keys ?? [];
  const out: SpectacleFlameBurst[] = [];
  let open: SpectacleFlameBurst | null = null;
  for (const key of keys) {
    if (key.level > 0.001 && !open) {
      out.push((open = { startMs: key.atMs, endMs: program!.durationMs, level: key.level, closed: false }));
    } else if (key.level > 0.001 && open) {
      (open.interior ??= []).push({ atMs: key.atMs, level: key.level });
    } else if (key.level <= 0.001 && open) {
      open.endMs = key.atMs;
      delete open.closed;
      open = null;
    }
  }
  return out;
}

function burstsToKeys(bursts: readonly SpectacleFlameBurst[], durationMs: number): SpectacleLevelKey[] {
  const keys: SpectacleLevelKey[] = [];
  for (const b of [...bursts].sort((x, y) => x.startMs - y.startMs)) {
    const start = Math.round(clamp(b.startMs, 0, durationMs));
    const end = Math.round(clamp(b.endMs, start + 1, durationMs));
    const last = keys[keys.length - 1];
    // `M4`: a burst starting exactly where the previous one closes replaces that closing 0 key (back-to-back bursts).
    if (last && last.atMs === start && last.level <= 0.001) keys.pop();
    else if (last && last.atMs >= start) continue; // overlapping bursts merge into the earlier one
    keys.push({ atMs: start, level: round3(clamp(b.level, 0.001, 1)) });
    for (const k of b.interior ?? []) if (k.atMs > start && k.atMs < end && k.level > 0.001) keys.push({ atMs: k.atMs, level: k.level });
    if (b.closed !== false && end > start && end <= durationMs) keys.push({ atMs: end, level: 0 });
  }
  return keys;
}

/** Split an existing burst around `[start, end)` so keys outside the edited range are preserved (`M5-R`). */
function splitBurstAroundRange(
  b: SpectacleFlameBurst, start: number, end: number, durationMs: number,
): SpectacleFlameBurst[] {
  if (b.endMs <= start || b.startMs >= end) return [b];
  const out: SpectacleFlameBurst[] = [];
  if (b.startMs < start) {
    const before = (b.interior ?? []).filter((k) => k.atMs < start);
    out.push({ startMs: b.startMs, endMs: start, level: b.level, ...(before.length ? { interior: before } : {}) });
  }
  const hasRemainder = b.endMs > end || (b.closed === false && end < durationMs);
  if (hasRemainder && end < durationMs) {
    let resumeLevel = b.level;
    for (const k of b.interior ?? []) if (k.atMs <= end) resumeLevel = k.level;
    const after = (b.interior ?? []).filter((k) => k.atMs > end);
    out.push({
      startMs: end,
      endMs: b.endMs,
      level: resumeLevel,
      ...(after.length ? { interior: after } : {}),
      ...(b.closed === false ? { closed: false } : {}),
    });
  }
  return out;
}

/** Add one closed-form flame burst (`level` for `durMs`) to a program's flame track (one undoable edit). */
export function addFlameBurst(
  doc: SpectacleDocument, programId: string, flameId: string, atMs: number, durMs = F2_DEFAULT_BURST_MS, level = 1,
): SpectacleDocument {
  const program = requireProgram(doc, programId);
  if (!(doc.flames ?? []).some((f) => f.id === flameId)) fail(`Flame "${flameId}" no longer exists.`);
  const start = Math.round(clamp(atMs, 0, program.durationMs - 1));
  const end = Math.min(program.durationMs, start + Math.max(50, Math.round(durMs)));
  // Split any overlapping burst around [start, end) so authored keys outside the edited range are never lost (`M5-R`).
  const bursts = listFlameBursts(program, flameId).flatMap((b) => splitBurstAroundRange(b, start, end, program.durationMs));
  bursts.push({ startMs: start, endMs: end, level });
  const keys = burstsToKeys(bursts, program.durationMs);
  const tracks = (program.flameTracks ?? []).filter((t) => t.flameId !== flameId);
  return upsertSpectacleProgram(doc, { ...program, flameTracks: [...tracks, { flameId, keys }] });
}

export function removeFlameBurst(doc: SpectacleDocument, programId: string, flameId: string, startMs: number): SpectacleDocument {
  const program = requireProgram(doc, programId);
  const bursts = listFlameBursts(program, flameId).filter((b) => b.startMs !== startMs);
  const tracks = (program.flameTracks ?? []).filter((t) => t.flameId !== flameId);
  const keys = burstsToKeys(bursts, program.durationMs);
  return upsertSpectacleProgram(doc, { ...program, flameTracks: keys.length ? [...tracks, { flameId, keys }] : tracks });
}

export function nextFountainPatternId(program: SpectacleProgram | undefined): string {
  return nextId(new Set((program?.fountainPatterns ?? []).map((p) => p.id)), 'pattern');
}

/** Insert / replace one fountain dance pattern (clamped into the program; frozen v24 pattern kinds only). */
export function upsertFountainPattern(doc: SpectacleDocument, programId: string, pattern: SpectacleFountainPattern): SpectacleDocument {
  const program = requireProgram(doc, programId);
  const startMs = Math.round(clamp(pattern.startMs, 0, program.durationMs - 1));
  const clean: SpectacleFountainPattern = {
    ...pattern,
    fountainIds: [...new Set(pattern.fountainIds)],
    startMs,
    durationMs: Math.round(clamp(pattern.durationMs, 1, program.durationMs - startMs)),
    periodMs: Math.round(clamp(pattern.periodMs, 100, 60000)),
    level: round3(clamp(pattern.level, 0, 1)),
  };
  const list = program.fountainPatterns ?? [];
  const index = list.findIndex((p) => p.id === clean.id);
  const next = index < 0 ? [...list, clean] : list.map((p, i) => (i === index ? clean : p));
  return upsertSpectacleProgram(doc, { ...program, fountainPatterns: next });
}

export function removeFountainPattern(doc: SpectacleDocument, programId: string, patternId: string): SpectacleDocument {
  const program = requireProgram(doc, programId);
  return upsertSpectacleProgram(doc, { ...program, fountainPatterns: (program.fountainPatterns ?? []).filter((p) => p.id !== patternId) });
}

/** Add (or replace at the same time) one underwater RGBW key on a program's light track. */
export function addWaterLightKey(doc: SpectacleDocument, programId: string, waterLightId: string, key: SpectacleWaterLightKey): SpectacleDocument {
  const program = requireProgram(doc, programId);
  if (!(doc.waterLights ?? []).some((l) => l.id === waterLightId)) fail(`Underwater light "${waterLightId}" no longer exists.`);
  const atMs = Math.round(clamp(key.atMs, 0, program.durationMs));
  const clean: SpectacleWaterLightKey = {
    atMs,
    rgbw: key.rgbw.map((c) => round3(clamp(c, 0, 1))) as SpectacleRgbw,
    intensity: round3(clamp(key.intensity, 0, 1)),
  };
  const tracks = program.waterLightTracks ?? [];
  const track = tracks.find((t) => t.waterLightId === waterLightId);
  const keys = [...(track?.keys ?? []).filter((k) => k.atMs !== atMs), clean].sort((a, b) => a.atMs - b.atMs);
  return upsertSpectacleProgram(doc, {
    ...program,
    waterLightTracks: [...tracks.filter((t) => t.waterLightId !== waterLightId), { waterLightId, keys }],
  });
}

export function removeWaterLightKey(doc: SpectacleDocument, programId: string, waterLightId: string, atMs: number): SpectacleDocument {
  const program = requireProgram(doc, programId);
  const tracks = (program.waterLightTracks ?? []).map((t) => (t.waterLightId === waterLightId ? { ...t, keys: t.keys.filter((k) => k.atMs !== atMs) } : t))
    .filter((t) => t.keys.length > 0);
  return upsertSpectacleProgram(doc, { ...program, waterLightTracks: tracks });
}

export function nextPreviewBindingId(doc: SpectacleDocument | undefined): string {
  return nextId(new Set((doc?.previewBindings ?? []).map((b) => b.id)), 'rx');
}

/**
 * Insert / replace one RX-ONLY preview binding (read-only DMX/sACN input → virtual preview; never transmits).
 * `flameFire` requires a distinct `armSlot` (two-channel arm + fire interlock).
 */
export function upsertPreviewBinding(doc: SpectacleDocument, binding: SpectaclePreviewBinding): SpectacleDocument {
  const clean: SpectaclePreviewBinding = {
    id: binding.id,
    parameter: binding.parameter,
    targetId: binding.targetId,
    universe: Math.round(clamp(binding.universe, 1, 64000)),
    slot: Math.round(clamp(binding.slot, 1, binding.parameter === 'waterLightRgbw' ? SPECTACLE_LIMITS.waterLightRgbwMaxSlot : 512)),
    threshold: round3(clamp(binding.threshold, 0, 1)),
    hysteresis: round3(clamp(binding.hysteresis, 0, 0.5)),
  };
  if (binding.parameter === 'flameFire') {
    if (binding.armSlot === undefined || Math.round(binding.armSlot) === clean.slot) fail('Flame fire bindings need a separate arm slot (two-channel interlock).');
    clean.armSlot = Math.round(clamp(binding.armSlot, 1, 512));
  }
  const list = doc.previewBindings ?? [];
  const index = list.findIndex((b) => b.id === clean.id);
  const next = index < 0 ? [...list, clean] : list.map((b, i) => (i === index ? clean : b));
  return checked({ ...doc, previewBindings: next });
}

export function deletePreviewBinding(doc: SpectacleDocument, bindingId: string): SpectacleDocument {
  const next = (doc.previewBindings ?? []).filter((b) => b.id !== bindingId);
  const out: SpectacleDocument = { ...doc, previewBindings: next };
  if (next.length === 0) delete out.previewBindings;
  return checked(out);
}

// ---------- Wave F3: firework shells, volleys, CSV import, rack orientation & acoustics ----------

/**
 * Program tail kept after the last authored break (`L5`): the longest family is a willow — 5.0 s star life × 1.2
 * jitter = 6.0 s, plus its 0.6 s trail stretch = 6.6 s — so 7 s never clips a shell when the program ends.
 */
export const F3_DEFAULT_SHELL_TAIL_MS = 7000;
/** Same mapping as the effect library (`sizeM = 0.6 · caliber mm`); kept local so this module stays engine-free. */
const SIZE_PER_CALIBER = 0.6;
const FAMILIES: readonly FireworkFamily[] = ['peony', 'chrysanthemum', 'willow', 'brocade', 'crossette', 'mine', 'comet', 'ring', 'palm'];

export interface FireworkShellInput {
  rackId: string;
  family: FireworkFamily;
  /** Visual break time (ms, program-relative). */
  atMs: number;
  caliberMm: number;
  heightM: number;
  rgb: readonly number[];
  /** Lift time (ms) from launch to break; `0` for mines. Solved by the caller (effect library) or defaulted. */
  liftMs?: number;
  direction?: readonly number[];
  seed?: number;
}

export interface FireworkShellSummary {
  id: string;
  rackId: string;
  family: FireworkFamily;
  launchMs: number;
  burstMs: number;
  caliberMm: number;
  heightM: number;
  rgb: SpectacleRgb;
}

/** Rough lift time when no solver result is supplied (≈ ballistic `t = √(2h/g)` with drag margin). */
function defaultLiftMs(family: FireworkFamily, heightM: number): number {
  return family === 'mine' ? 0 : Math.round(Math.sqrt((2 * heightM) / 9.81) * 1150);
}

function nextShellId(doc: SpectacleDocument, programId: string, taken?: Set<string>): string {
  const ids = taken ?? new Set((doc.programs ?? []).find((p) => p.id === programId)?.fireworkEvents?.map((e) => e.id) ?? []);
  return nextId(ids, 'shell');
}

function makeShell(id: string, input: FireworkShellInput): SpectacleFireworkEvent {
  const family = FAMILIES.includes(input.family) ? input.family : 'peony';
  const caliberMm = clamp(input.caliberMm, 25, 300);
  const heightM = round3(clamp(input.heightM, 5, 400));
  const burstMs = Math.round(clamp(input.atMs, 0, 3600000));
  const lift = Math.round(clamp(input.liftMs ?? defaultLiftMs(family, heightM), 0, burstMs));
  const dir = input.direction && Math.hypot(input.direction[0] ?? 0, input.direction[1] ?? 0, input.direction[2] ?? 0) > 1e-6
    ? input.direction.slice(0, 3).map((v) => round3(clamp(v, -1, 1))) as SpectacleVec3
    : [0, 1, 0] as SpectacleVec3;
  const event: SpectacleFireworkEvent = {
    id,
    rackId: input.rackId,
    family,
    launchMs: family === 'mine' ? burstMs : burstMs - lift,
    burstMs,
    direction: dir,
    burstHeightM: heightM,
    sizeM: round3(clamp(caliberMm * SIZE_PER_CALIBER, 1, 200)),
    rgb: [0, 1, 2].map((i) => round3(clamp(input.rgb[i] ?? 1, 0, 1))) as SpectacleRgb,
  };
  if (input.seed !== undefined && Number.isInteger(input.seed) && input.seed >= 0) event.seed = input.seed >>> 0;
  return event;
}

function withShells(doc: SpectacleDocument, program: SpectacleProgram, shells: SpectacleFireworkEvent[]): SpectacleDocument {
  const maxBurst = shells.reduce((m, e) => Math.max(m, e.burstMs), 0);
  const durationMs = Math.min(3600000, Math.max(program.durationMs, shells.length ? maxBurst + F3_DEFAULT_SHELL_TAIL_MS : 0));
  const sorted = [...shells].sort((a, b) => a.burstMs - b.burstMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return upsertSpectacleProgram(doc, { ...program, durationMs, fireworkEvents: sorted });
}

function requireRack(doc: SpectacleDocument, rackId: string): SpectacleRack {
  const rack = (doc.fireworkRacks ?? []).find((r) => r.id === rackId);
  if (!rack) fail(`Firework rack "${rackId}" no longer exists.`);
  return rack;
}

/** Add one shell (visual break at `atMs`; launch = break − lift) to a program (one undoable edit). */
export function addFireworkShellEvent(doc: SpectacleDocument, programId: string, input: FireworkShellInput): SpectacleEditResult & { eventId: string } {
  const program = requireProgram(doc, programId);
  requireRack(doc, input.rackId);
  const id = nextShellId(doc, programId);
  const shell = makeShell(id, input);
  return { doc: withShells(doc, program, [...(program.fireworkEvents ?? []), shell]), refs: [{ kind: 'fireworkRack', id: input.rackId }], eventId: id };
}

/** Symmetric 5-shell fan volley (−30°, −15°, 0°, +15°, +30° about the rack's local Z, same break time). */
export function addFireworkVolley(
  doc: SpectacleDocument, programId: string, input: FireworkShellInput, count = 5, spreadDeg = 60,
): SpectacleEditResult & { eventIds: string[] } {
  const program = requireProgram(doc, programId);
  requireRack(doc, input.rackId);
  const n = Math.max(1, Math.min(9, Math.floor(count)));
  const taken = new Set((program.fireworkEvents ?? []).map((e) => e.id));
  const shells: SpectacleFireworkEvent[] = [];
  for (let i = 0; i < n; i++) {
    const a = (n === 1 ? 0 : -spreadDeg / 2 + (spreadDeg * i) / (n - 1)) * DEG;
    shells.push(makeShell(nextShellId(doc, programId, taken), { ...input, direction: [round3(Math.sin(a)), round3(Math.cos(a)), 0] }));
  }
  return {
    doc: withShells(doc, program, [...(program.fireworkEvents ?? []), ...shells]),
    refs: [{ kind: 'fireworkRack', id: input.rackId }],
    eventIds: shells.map((s) => s.id),
  };
}

export function removeFireworkShellEvent(doc: SpectacleDocument, programId: string, eventId: string): SpectacleDocument {
  const program = requireProgram(doc, programId);
  const next = (program.fireworkEvents ?? []).filter((e) => e.id !== eventId);
  return upsertSpectacleProgram(doc, { ...program, fireworkEvents: next });
}

export function listFireworkShellEvents(program: SpectacleProgram | undefined): FireworkShellSummary[] {
  return (program?.fireworkEvents ?? []).map((e) => ({
    id: e.id,
    rackId: e.rackId,
    family: e.family,
    launchMs: e.launchMs,
    burstMs: e.burstMs,
    caliberMm: Math.round(e.sizeM / SIZE_PER_CALIBER),
    heightM: e.burstHeightM,
    rgb: e.rgb,
  }));
}

/** Shape of a validated firework CSV import (`importFireworkCsv` result). */
export interface FireworkImportPatch {
  racks: readonly SpectacleRack[];
  events: readonly SpectacleFireworkEvent[];
  spectaclePatch: { programs: readonly SpectacleProgram[] };
}

/**
 * Merge a firework CSV import into the show ATOMICALLY: imported racks get fresh unique IDs (no collisions with
 * existing fixtures), the imported program gets a fresh program ID, and the whole document is re-validated. Throws
 * (leaving the input untouched) when the merge would exceed any v24 limit.
 */
/**
 * `L2`: the show-level caps an import must fit (`SPECTACLE_LIMITS` racks / firework events, program count), checked
 * by the editor's Analyze step AND by `applyFinale3dImport` — `null` when the import fits.
 */
export function fireworkImportCapProblem(doc: SpectacleDocument | undefined, racks: number, events: number): string | null {
  const existing = doc?.fireworkRacks?.length ?? 0;
  if (existing + racks > SPECTACLE_FIXTURE_CAPS.racks) {
    return `Import needs ${racks} rack(s) but only ${SPECTACLE_FIXTURE_CAPS.racks - existing} of ${SPECTACLE_FIXTURE_CAPS.racks} are free.`;
  }
  const totalEvents = (doc?.programs ?? []).reduce((n, p) => n + (p.fireworkEvents?.length ?? 0), 0) + events;
  if (totalEvents > SPECTACLE_LIMITS.fireworkEvents) {
    return `Import would bring the show to ${totalEvents} firework events (limit ${SPECTACLE_LIMITS.fireworkEvents}).`;
  }
  if ((doc?.programs?.length ?? 0) >= SPECTACLE_FIXTURE_CAPS.programs) return `Spectacle programs are limited to ${SPECTACLE_FIXTURE_CAPS.programs}.`;
  return null;
}

export function applyFinale3dImport(doc: SpectacleDocument, result: FireworkImportPatch): SpectacleEditResult & { programId: string } {
  const existing = doc.fireworkRacks ?? [];
  const capProblem = fireworkImportCapProblem(doc, result.racks.length, result.events.length);
  if (capProblem) fail(capProblem);
  const source = result.spectaclePatch.programs[0];
  if (!source) fail('Import contains no program.');
  const taken = allFixtureIds(doc);
  const idMap = new Map<string, string>();
  const racks: SpectacleRack[] = result.racks.map((r) => {
    const id = taken.has(r.id) ? nextId(taken, 'rack') : (taken.add(r.id), r.id);
    idMap.set(r.id, id);
    const len = Math.hypot(...r.quaternion) || 1;
    return {
      id,
      label: (r.label ?? id).slice(0, 128),
      positionM: vec3(r.positionM),
      quaternion: r.quaternion.map((c) => Math.round((c / len) * 1e6) / 1e6) as SpectacleQuaternion,
    };
  });
  const programId = (doc.programs ?? []).some((p) => p.id === source.id) ? nextSpectacleProgramId(doc) : source.id;
  const events = (source.fireworkEvents ?? []).map((e) => {
    const rackId = idMap.get(e.rackId);
    if (!rackId) fail(`Imported event "${e.id}" references unknown rack "${e.rackId}".`);
    return { ...structuredClone(e), rackId };
  });
  const programs = doc.programs ?? [];
  if (programs.length >= SPECTACLE_FIXTURE_CAPS.programs) fail(`Spectacle programs are limited to ${SPECTACLE_FIXTURE_CAPS.programs}.`);
  const program = dropEmptyProgramLists({ ...structuredClone(source), id: programId, fireworkEvents: events });
  const next = checked({ ...doc, fireworkRacks: [...existing, ...racks], programs: [...programs, program] });
  return { doc: next, refs: racks.map((r) => ({ kind: 'fireworkRack' as const, id: r.id })), programId };
}

const qMul = (a: readonly number[], b: readonly number[]): [number, number, number, number] => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

/**
 * Rack Yaw° (about +Y) and Tilt° (about local +X) → normalized quaternion (one undoable edit). `L4`: whatever the
 * current orientation holds beyond yaw / tilt (an imported roll) is kept: `q' = YX(new) ⊗ (YX(current)⁻¹ ⊗ q)`.
 */
export function updateRackOrientation(doc: SpectacleDocument, rackId: string, yawDeg: number, tiltDeg: number): SpectacleDocument {
  const rack = requireRack(doc, rackId);
  const len = Math.hypot(...rack.quaternion) || 1;
  const q = rack.quaternion.map((c) => c / len);
  const cur = quaternionToYawPitch(q);
  const yx = yawPitchToQuaternion(cur.yawDeg, cur.pitchDeg);
  let residual = qMul([-yx[0], -yx[1], -yx[2], yx[3]], q);
  if (residual[3] < 0) residual = residual.map((c) => -c) as [number, number, number, number];
  const keep = Math.hypot(residual[0], residual[1], residual[2]) > 1e-4;
  const base = yawPitchToQuaternion(wrapDeg(yawDeg), clamp(tiltDeg, -80, 80));
  const combined = keep ? qMul(base, residual) : base;
  const n = Math.hypot(...combined) || 1;
  const quaternion = combined.map((c) => Math.round((c / n) * 1e6) / 1e6) as SpectacleQuaternion;
  return checked({ ...doc, fireworkRacks: (doc.fireworkRacks ?? []).map((r) => (r.id === rackId ? { ...r, quaternion } : r)) });
}

export function rackOrientationDeg(rack: SpectacleRack | undefined): { yawDeg: number; tiltDeg: number } {
  if (!rack) return { yawDeg: 0, tiltDeg: 0 };
  const { yawDeg, pitchDeg } = quaternionToYawPitch(rack.quaternion);
  return { yawDeg, tiltDeg: pitchDeg };
}

/** Acoustic delay settings (speed of sound clamped to 330–350 m/s). */
export function updateSpectacleAcoustics(doc: SpectacleDocument, patch: Partial<SpectacleAcoustics>): SpectacleDocument {
  const prev = doc.acoustics ?? { enabled: false, speedOfSoundMps: 343 };
  const acoustics: SpectacleAcoustics = {
    enabled: patch.enabled ?? prev.enabled,
    speedOfSoundMps: round3(clamp(patch.speedOfSoundMps ?? prev.speedOfSoundMps, 330, 350)),
  };
  return checked({ ...doc, acoustics });
}

/** F6: Enable, update, or clear the outdoor Lagoon waterfront environment (one undoable edit). */
export function setSpectacleEnvironment(
  doc: SpectacleDocument,
  next: Partial<SpectacleEnvironment> | null,
): SpectacleDocument {
  if (next === null) {
    const out = { ...doc };
    delete out.environment;
    return checked(out);
  }
  const prev = doc.environment;
  const environment: SpectacleEnvironment = {
    kind: 'lagoon-night',
    seed: next.seed ?? prev?.seed ?? doc.seed,
    widthM: round3(clamp(next.widthM ?? prev?.widthM ?? 180, 20, 500)),
    depthM: round3(clamp(next.depthM ?? prev?.depthM ?? 120, 20, 500)),
    waterLevelM: round3(clamp(next.waterLevelM ?? prev?.waterLevelM ?? -0.2, -10, 10)),
    listeningPositionM: next.listeningPositionM ?? prev?.listeningPositionM ?? [0, 2, 26],
    farClipM: round3(clamp(next.farClipM ?? prev?.farClipM ?? 690, 220, 1500)),
  };
  return checked({ ...doc, environment });
}
