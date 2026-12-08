import type { ShowCue } from '../types/show';
import type {
  FlameKind,
  FountainKind,
  SpectacleBinding,
  SpectacleDocument,
  SpectacleDroneGroup,
  SpectacleFixtureKind,
  SpectacleFixtureRef,
  SpectacleFlame,
  SpectacleFountain,
  SpectacleProgram,
  SpectacleQuaternion,
  SpectacleRack,
  SpectacleRgbw,
  SpectacleVec3,
  SpectacleWaterLight,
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
