import type {
  AudioLtcConfig,
  SpectacleBinding,
  SpectacleDocument,
  SpectacleProgram,
} from '../types/spectacleTypes';

/**
 * Wave F (Show v24, `FL10`) pure spectacle semantics: cross-field validation and write-lowest normalization.
 *
 * The JSON-Schema reader in `showFile.ts` enforces shapes and per-field bounds; this module enforces every
 * rule the frozen schema cannot express (plan §7). No clocks, no randomness, no I/O.
 */

export const SPECTACLE_LIMITS = Object.freeze({
  flameNozzles: 64,
  fountainJets: 96,
  waterLights: 32,
  fireworkRacks: 64,
  drones: 2048,
  fireworkEvents: 4000,
  controlKeys: 20_000,
  serializedBytes: 2_097_152,
  waterLightRgbwMaxSlot: 509,
});

export const FIREWORK_FAMILY_IDS = [
  'peony', 'chrysanthemum', 'willow', 'brocade', 'crossette', 'mine', 'comet', 'ring', 'palm',
] as const;

export type SpectacleFail = (path: string, reason: string) => never;

const defaultFail: SpectacleFail = (path, reason) => {
  throw new Error(`${path} ${reason}.`);
};

export interface SpectacleBindingSite {
  path: string;
  binding: SpectacleBinding | undefined;
}

export interface SpectacleSemanticsInput {
  spectacle?: SpectacleDocument;
  audioLtc?: AudioLtcConfig;
  /** Cue / timeline-event program bindings that must resolve against `spectacle.programs`. */
  bindings?: Iterable<SpectacleBindingSite>;
}

const encoder = new TextEncoder();

function vecLength(v: readonly number[]): number {
  let sum = 0;
  for (const c of v) sum += c * c;
  return Math.sqrt(sum);
}

function checkOrderedKeys(keys: readonly { atMs: number }[], durationMs: number, path: string, fail: SpectacleFail) {
  let previous = -1;
  keys.forEach((key, i) => {
    if (key.atMs <= previous) fail(`${path}[${i}].atMs`, 'must be strictly greater than the previous key');
    if (key.atMs > durationMs) fail(`${path}[${i}].atMs`, 'exceeds the program duration');
    previous = key.atMs;
  });
}

/**
 * Validate every v24 cross-field rule. Throws through `fail` (default: readable `Error`) on the first violation.
 * `prefix` is prepended to reported paths (for example `show`).
 */
export function validateSpectacleSemantics(
  input: SpectacleSemanticsInput,
  fail: SpectacleFail = defaultFail,
  prefix = 'show',
): void {
  const { spectacle, audioLtc } = input;
  const sp = `${prefix}.spectacle`;
  const programIds = new Set<string>();

  if (spectacle) {
    const fixtureIds = new Set<string>();
    const claim = (id: string, path: string) => {
      if (fixtureIds.has(id)) fail(`${path}.id`, 'duplicates another spectacle fixture');
      fixtureIds.add(id);
    };
    const flames = spectacle.flames ?? [];
    const fountains = spectacle.fountains ?? [];
    const waterLights = spectacle.waterLights ?? [];
    const racks = spectacle.fireworkRacks ?? [];
    const groups = spectacle.droneGroups ?? [];
    const assets = spectacle.assets ?? [];
    const programs = spectacle.programs ?? [];

    const flameIds = new Set<string>();
    let nozzles = 0;
    flames.forEach((flame, i) => {
      const path = `${sp}.flames[${i}]`;
      claim(flame.id, path);
      flameIds.add(flame.id);
      if (flame.kind === 'projector' && flame.nozzleCount !== 1) fail(`${path}.nozzleCount`, 'must be 1 for a flame projector');
      nozzles += flame.nozzleCount;
    });
    if (nozzles > SPECTACLE_LIMITS.flameNozzles) {
      fail(`${sp}.flames`, `expands to ${nozzles} nozzles (limit ${SPECTACLE_LIMITS.flameNozzles})`);
    }

    const waterLightIds = new Set<string>();
    waterLights.forEach((light, i) => {
      claim(light.id, `${sp}.waterLights[${i}]`);
      waterLightIds.add(light.id);
    });

    const fountainIds = new Set<string>();
    let jets = 0;
    fountains.forEach((fountain, i) => {
      const path = `${sp}.fountains[${i}]`;
      claim(fountain.id, path);
      fountainIds.add(fountain.id);
      if (fountain.fanCount !== undefined && fountain.kind !== 'fan') fail(`${path}.fanCount`, 'is only allowed on fan nozzles');
      jets += fountain.kind === 'fan' ? fountain.fanCount ?? 1 : 1;
      const linked = new Set<string>();
      (fountain.waterLightIds ?? []).forEach((id, j) => {
        if (!waterLightIds.has(id)) fail(`${path}.waterLightIds[${j}]`, 'does not identify an underwater light');
        if (linked.has(id)) fail(`${path}.waterLightIds[${j}]`, 'duplicates another linked light');
        linked.add(id);
      });
    });
    if (jets > SPECTACLE_LIMITS.fountainJets) {
      fail(`${sp}.fountains`, `expands to ${jets} jets (limit ${SPECTACLE_LIMITS.fountainJets})`);
    }

    const rackIds = new Set<string>();
    racks.forEach((rack, i) => {
      const path = `${sp}.fireworkRacks[${i}]`;
      claim(rack.id, path);
      rackIds.add(rack.id);
      if (vecLength(rack.quaternion) <= 1e-6) fail(`${path}.quaternion`, 'must be a non-zero quaternion');
    });

    const assetById = new Map<string, (typeof assets)[number]>();
    assets.forEach((asset, i) => {
      if (assetById.has(asset.id)) fail(`${sp}.assets[${i}].id`, 'duplicates another spectacle asset');
      assetById.set(asset.id, asset);
    });

    let controlKeys = 0;
    let droneTotal = 0;
    const groupById = new Map<string, (typeof groups)[number]>();
    groups.forEach((group, i) => {
      const path = `${sp}.droneGroups[${i}]`;
      claim(group.id, path);
      groupById.set(group.id, group);
      droneTotal += group.count;
      if (group.source === 'asset') {
        const asset = group.assetId === undefined ? undefined : assetById.get(group.assetId);
        if (!asset) fail(`${path}.assetId`, 'must identify a drone-trajectory asset');
        if (asset.droneCount < group.count) fail(`${path}.count`, 'exceeds the trajectory asset drone count');
      } else {
        if (group.assetId !== undefined) fail(`${path}.assetId`, 'is only allowed on asset-driven drone groups');
        if (!group.formation) fail(`${path}.formation`, 'is required for procedural drone groups');
      }
      if (group.formation) {
        let previous = -1;
        group.formation.keys.forEach((key, k) => {
          const kp = `${path}.formation.keys[${k}]`;
          if (key.atMs <= previous) fail(`${kp}.atMs`, 'must be strictly greater than the previous key');
          previous = key.atMs;
          if (key.shape === 'text' && key.text === undefined) fail(`${kp}.text`, 'is required for text formations');
          if (key.shape !== 'text' && key.text !== undefined) fail(`${kp}.text`, 'is only allowed on text formations');
        });
        controlKeys += group.formation.keys.length;
      }
    });
    if (droneTotal > SPECTACLE_LIMITS.drones) {
      fail(`${sp}.droneGroups`, `total ${droneTotal} drones (limit ${SPECTACLE_LIMITS.drones})`);
    }

    let fireworkEvents = 0;
    programs.forEach((program, p) => {
      const pp = `${sp}.programs[${p}]`;
      if (programIds.has(program.id)) fail(`${pp}.id`, 'duplicates another spectacle program');
      programIds.add(program.id);
      const duration = program.durationMs;
      const unique = (seen: Set<string>, id: string, path: string, what: string) => {
        if (seen.has(id)) fail(path, `duplicates another ${what} in this program`);
        seen.add(id);
      };
      const flameTracks = new Set<string>();
      (program.flameTracks ?? []).forEach((track, t) => {
        const tp = `${pp}.flameTracks[${t}]`;
        if (!flameIds.has(track.flameId)) fail(`${tp}.flameId`, 'does not identify a flame fixture');
        unique(flameTracks, track.flameId, `${tp}.flameId`, 'flame track');
        checkOrderedKeys(track.keys, duration, `${tp}.keys`, fail);
        controlKeys += track.keys.length;
      });
      const fountainTracks = new Set<string>();
      (program.fountainTracks ?? []).forEach((track, t) => {
        const tp = `${pp}.fountainTracks[${t}]`;
        if (!fountainIds.has(track.fountainId)) fail(`${tp}.fountainId`, 'does not identify a fountain');
        unique(fountainTracks, track.fountainId, `${tp}.fountainId`, 'fountain track');
        checkOrderedKeys(track.keys, duration, `${tp}.keys`, fail);
        controlKeys += track.keys.length;
      });
      const patternIds = new Set<string>();
      (program.fountainPatterns ?? []).forEach((pattern, t) => {
        const tp = `${pp}.fountainPatterns[${t}]`;
        unique(patternIds, pattern.id, `${tp}.id`, 'fountain pattern');
        if (pattern.startMs > duration) fail(`${tp}.startMs`, 'exceeds the program duration');
        if (pattern.startMs + pattern.durationMs > duration) fail(`${tp}.durationMs`, 'runs past the program duration');
        if (pattern.fountainIds.length === 0) fail(`${tp}.fountainIds`, 'must target at least one fountain');
        const targets = new Set<string>();
        pattern.fountainIds.forEach((id, j) => {
          if (!fountainIds.has(id)) fail(`${tp}.fountainIds[${j}]`, 'does not identify a fountain');
          if (targets.has(id)) fail(`${tp}.fountainIds[${j}]`, 'duplicates another target of this pattern');
          targets.add(id);
        });
      });
      const lightTracks = new Set<string>();
      (program.waterLightTracks ?? []).forEach((track, t) => {
        const tp = `${pp}.waterLightTracks[${t}]`;
        if (!waterLightIds.has(track.waterLightId)) fail(`${tp}.waterLightId`, 'does not identify an underwater light');
        unique(lightTracks, track.waterLightId, `${tp}.waterLightId`, 'underwater light track');
        checkOrderedKeys(track.keys, duration, `${tp}.keys`, fail);
        controlKeys += track.keys.length;
      });
      const eventIds = new Set<string>();
      (program.fireworkEvents ?? []).forEach((event, e) => {
        const ep = `${pp}.fireworkEvents[${e}]`;
        unique(eventIds, event.id, `${ep}.id`, 'firework event');
        if (!rackIds.has(event.rackId)) fail(`${ep}.rackId`, 'does not identify a firework rack');
        if (event.burstMs < event.launchMs) fail(`${ep}.burstMs`, 'must be at or after launchMs');
        if (event.burstMs > duration) fail(`${ep}.burstMs`, 'exceeds the program duration');
        if (vecLength(event.direction) <= 1e-6) fail(`${ep}.direction`, 'must be a non-zero direction');
      });
      fireworkEvents += program.fireworkEvents?.length ?? 0;
      const owned = new Map<string, Array<[number, number]>>();
      (program.droneTracks ?? []).forEach((track, t) => {
        const tp = `${pp}.droneTracks[${t}]`;
        const group = groupById.get(track.droneGroupId);
        if (!group) fail(`${tp}.droneGroupId`, 'does not identify a drone group');
        const end = track.startIndex + track.count;
        if (end > group.count) fail(`${tp}.count`, 'exceeds the drone group size');
        if (track.trajectoryAssetId !== undefined) {
          const asset = assetById.get(track.trajectoryAssetId);
          if (!asset) fail(`${tp}.trajectoryAssetId`, 'does not identify a drone-trajectory asset');
          if (group.source !== 'asset') fail(`${tp}.trajectoryAssetId`, 'is only allowed on asset-driven drone groups');
          if (asset.droneCount < end) fail(`${tp}.count`, 'exceeds the trajectory asset drone count');
        }
        const ranges = owned.get(group.id) ?? [];
        for (const [start, stop] of ranges) {
          if (track.startIndex < stop && start < end) fail(tp, 'overlaps drones owned by another track');
        }
        ranges.push([track.startIndex, end]);
        owned.set(group.id, ranges);
        checkOrderedKeys(track.keys, duration, `${tp}.keys`, fail);
        controlKeys += track.keys.length;
      });
    });
    if (fireworkEvents > SPECTACLE_LIMITS.fireworkEvents) {
      fail(`${sp}.programs`, `contain ${fireworkEvents} firework events (limit ${SPECTACLE_LIMITS.fireworkEvents})`);
    }
    if (controlKeys > SPECTACLE_LIMITS.controlKeys) {
      fail(`${sp}`, `contains ${controlKeys} control keys (limit ${SPECTACLE_LIMITS.controlKeys})`);
    }

    const bindingIds = new Set<string>();
    // Occupied preview slots per universe: flameFire owns slot + armSlot, waterLightRgbw owns 4 consecutive slots.
    const occupied = new Map<number, Map<number, string>>();
    const occupy = (universe: number, slot: number, owner: string, path: string) => {
      let used = occupied.get(universe);
      if (!used) occupied.set(universe, (used = new Map<number, string>()));
      const other = used.get(slot);
      if (other !== undefined && other !== owner) fail(path, `collides with preview binding "${other}" on universe ${universe} slot ${slot}`);
      used.set(slot, owner);
    };
    (spectacle.previewBindings ?? []).forEach((binding, i) => {
      const bp = `${sp}.previewBindings[${i}]`;
      if (bindingIds.has(binding.id)) fail(`${bp}.id`, 'duplicates another preview binding');
      bindingIds.add(binding.id);
      const targets = binding.parameter === 'flameFire' ? flameIds
        : binding.parameter === 'fountainHeight' ? fountainIds : waterLightIds;
      if (!targets.has(binding.targetId)) fail(`${bp}.targetId`, `does not identify a target for ${binding.parameter}`);
      if (binding.parameter === 'flameFire' && (binding.armSlot === undefined || binding.armSlot === binding.slot)) {
        fail(`${bp}.armSlot`, 'is required for flameFire and must differ from slot');
      }
      if (binding.parameter !== 'flameFire' && binding.armSlot !== undefined) {
        fail(`${bp}.armSlot`, 'is only allowed on flameFire bindings');
      }
      if (binding.parameter === 'waterLightRgbw' && binding.slot > SPECTACLE_LIMITS.waterLightRgbwMaxSlot) {
        fail(`${bp}.slot`, `must be <= ${SPECTACLE_LIMITS.waterLightRgbwMaxSlot} so four RGBW slots fit the universe`);
      }
      const span = binding.parameter === 'waterLightRgbw' ? 4 : 1;
      for (let k = 0; k < span; k++) occupy(binding.universe, binding.slot + k, binding.id, `${bp}.slot`);
      if (binding.armSlot !== undefined) occupy(binding.universe, binding.armSlot, binding.id, `${bp}.armSlot`);
    });
  }

  for (const site of input.bindings ?? []) {
    const binding = site.binding;
    if (!binding) continue;
    binding.starts?.forEach((start, i) => {
      if (!programIds.has(start.programId)) fail(`${site.path}.starts[${i}].programId`, 'does not identify a spectacle program');
    });
    binding.stops?.forEach((id, i) => {
      if (!programIds.has(id)) fail(`${site.path}.stops[${i}]`, 'does not identify a spectacle program');
    });
  }

  if (spectacle || audioLtc) {
    const bytes = encoder.encode(JSON.stringify({ spectacle, audioLtc })).byteLength;
    if (bytes > SPECTACLE_LIMITS.serializedBytes) {
      fail(sp, `serializes to ${bytes} bytes (limit ${SPECTACLE_LIMITS.serializedBytes})`);
    }
  }
}

function nonEmpty<T>(list: readonly T[] | undefined): list is readonly T[] {
  return list !== undefined && list.length > 0;
}

/** True when a spectacle document carries anything a v24 file must represent. */
export function hasMeaningfulSpectacle(doc: SpectacleDocument | null | undefined): doc is SpectacleDocument {
  if (!doc) return false;
  return doc.environment !== undefined || doc.acoustics !== undefined ||
    nonEmpty(doc.flames) || nonEmpty(doc.fountains) || nonEmpty(doc.waterLights) || nonEmpty(doc.fireworkRacks) ||
    nonEmpty(doc.droneGroups) || nonEmpty(doc.programs) || nonEmpty(doc.assets) || nonEmpty(doc.previewBindings);
}

export function hasMeaningfulSpectacleBinding(binding: SpectacleBinding | null | undefined): binding is SpectacleBinding {
  return Boolean(binding && (nonEmpty(binding.starts) || nonEmpty(binding.stops)));
}

export function hasMeaningfulAudioLtc(config: AudioLtcConfig | null | undefined): config is AudioLtcConfig {
  return config !== undefined && config !== null;
}

export function cloneSpectacle(doc: SpectacleDocument): SpectacleDocument;
export function cloneSpectacle(doc: SpectacleDocument | undefined): SpectacleDocument | undefined;
export function cloneSpectacle(doc: SpectacleDocument | undefined): SpectacleDocument | undefined {
  return doc === undefined ? undefined : structuredClone(doc);
}

export function cloneAudioLtc(config: AudioLtcConfig | undefined): AudioLtcConfig | undefined {
  return config === undefined ? undefined : { ...config };
}

function normalizeProgram(program: SpectacleProgram): SpectacleProgram {
  const out: SpectacleProgram = { id: program.id, durationMs: program.durationMs };
  if (program.label !== undefined) out.label = program.label;
  if (nonEmpty(program.flameTracks)) out.flameTracks = structuredClone([...program.flameTracks]);
  if (nonEmpty(program.fountainTracks)) out.fountainTracks = structuredClone([...program.fountainTracks]);
  if (nonEmpty(program.fountainPatterns)) out.fountainPatterns = structuredClone([...program.fountainPatterns]);
  if (nonEmpty(program.waterLightTracks)) out.waterLightTracks = structuredClone([...program.waterLightTracks]);
  if (nonEmpty(program.fireworkEvents)) out.fireworkEvents = structuredClone([...program.fireworkEvents]);
  if (nonEmpty(program.droneTracks)) out.droneTracks = structuredClone([...program.droneTracks]);
  return out;
}

/**
 * Canonical write-lowest form: strips empty containers (so an empty spectacle never forces v24) and
 * returns `undefined` when nothing meaningful remains. Never mutates the input.
 */
export function normalizeSpectacle(doc: SpectacleDocument | null | undefined): SpectacleDocument | undefined {
  if (!hasMeaningfulSpectacle(doc)) return undefined;
  const out: SpectacleDocument = { mode: 'preview-only', version: 1, seed: doc.seed };
  if (doc.environment) out.environment = structuredClone(doc.environment);
  if (nonEmpty(doc.flames)) out.flames = structuredClone([...doc.flames]);
  if (nonEmpty(doc.fountains)) {
    out.fountains = doc.fountains.map((fountain) => {
      const copy = structuredClone(fountain);
      if (copy.waterLightIds !== undefined && copy.waterLightIds.length === 0) delete copy.waterLightIds;
      return copy;
    });
  }
  if (nonEmpty(doc.waterLights)) out.waterLights = structuredClone([...doc.waterLights]);
  if (nonEmpty(doc.fireworkRacks)) out.fireworkRacks = structuredClone([...doc.fireworkRacks]);
  if (nonEmpty(doc.droneGroups)) out.droneGroups = structuredClone([...doc.droneGroups]);
  if (nonEmpty(doc.programs)) out.programs = doc.programs.map(normalizeProgram);
  if (nonEmpty(doc.assets)) out.assets = structuredClone([...doc.assets]);
  if (nonEmpty(doc.previewBindings)) out.previewBindings = structuredClone([...doc.previewBindings]);
  if (doc.acoustics) out.acoustics = { ...doc.acoustics };
  return out;
}

/**
 * Normalize a cue/event binding: drops empty lists, and (when `programIds` is supplied) prunes references to
 * programs that no longer exist. Returns `undefined` when nothing remains.
 */
export function normalizeSpectacleBinding(
  binding: SpectacleBinding | null | undefined,
  programIds?: ReadonlySet<string>,
): SpectacleBinding | undefined {
  if (!binding) return undefined;
  const keep = (id: string) => !programIds || programIds.has(id);
  const starts = (binding.starts ?? []).filter((start) => keep(start.programId)).map((start) => ({ ...start }));
  const stops = (binding.stops ?? []).filter(keep);
  const out: SpectacleBinding = {};
  if (starts.length) out.starts = starts;
  if (stops.length) out.stops = [...stops];
  return out.starts || out.stops ? out : undefined;
}

/**
 * Take trim (`M8` / `N1`): Event 0's spectacle binding so `resolveActivePrograms(original, startMs + x)` matches
 * `resolveActivePrograms(trimmed, x)` for every `x >= 0`, including cue-started programs and programs stopped before
 * the cut.
 *
 * Walks every event at `<= startMs` in order, applying the fired cue's binding (`event.cueId`) first and then
 * `event.spectacle`, with `stops` before `starts` (identical to `resolveActivePrograms`). Any program still running
 * at `startMs` is carried in `starts` with its elapsed program time as `offsetMs` (overriding any Event 0 cue start).
 * Any program that Event 0's `cueId` would re-start even though it is NOT running at `startMs` (already finished or
 * stopped before the cut) is placed in `stops` so Event 0's cue binding cannot resurrect it.
 */
export function carrySpectacleStartsAcrossTrim(
  events: readonly { atMs: number; cueId?: string | null; spectacle?: SpectacleBinding }[],
  startMs: number,
  programs?: readonly { id: string; durationMs: number }[],
  cues?: readonly { id: string; spectacle?: SpectacleBinding }[],
  event0CueId?: string | null,
): SpectacleBinding | undefined {
  const cueBindings = new Map<string, SpectacleBinding>();
  for (const cue of cues ?? []) {
    if (cue.spectacle) cueBindings.set(cue.id, cue.spectacle);
  }
  const origins = new Map<string, number>();
  const apply = (binding: SpectacleBinding | undefined, atMs: number) => {
    if (!binding) return;
    for (const id of binding.stops ?? []) origins.delete(id);
    for (const start of binding.starts ?? []) {
      origins.delete(start.programId); // re-insert so carried starts keep the order they were (re)started in
      origins.set(start.programId, atMs - start.offsetMs);
    }
  };
  for (const event of events) {
    if (event.atMs > startMs) break;
    if (event.cueId) apply(cueBindings.get(event.cueId), event.atMs);
    apply(event.spectacle, event.atMs);
  }
  const durations = programs && new Map(programs.map((program) => [program.id, program.durationMs]));
  const running = new Map<string, number>();
  for (const [programId, originMs] of origins) {
    const durationMs = durations ? durations.get(programId) : Infinity;
    const elapsed = startMs - originMs;
    if (durationMs !== undefined && elapsed >= 0 && elapsed < durationMs) {
      running.set(programId, Math.min(3_600_000, Math.round(elapsed)));
    }
  }
  const stops: string[] = [];
  const seenStops = new Set<string>();
  const event0CueBinding = event0CueId ? cueBindings.get(event0CueId) : undefined;
  for (const start of event0CueBinding?.starts ?? []) {
    if (!running.has(start.programId) && !seenStops.has(start.programId)) {
      seenStops.add(start.programId);
      stops.push(start.programId);
    }
  }
  const starts: NonNullable<SpectacleBinding['starts']> = [];
  for (const [programId, offsetMs] of running) starts.push({ programId, offsetMs });
  if (!stops.length && !starts.length) return undefined;
  return {
    ...(stops.length ? { stops } : {}),
    ...(starts.length ? { starts } : {}),
  };
}

export function spectacleProgramIds(doc: SpectacleDocument | null | undefined): Set<string> {
  return new Set((doc?.programs ?? []).map((program) => program.id));
}
