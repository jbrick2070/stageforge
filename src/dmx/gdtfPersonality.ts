import {
  MODE_NAME, PLAYBACK_PROFILES, PROFILES, profileArchive, readGdtfPlayback,
  type GdtfModeChannel, type GdtfPlaybackModeSummary, type GdtfPlaybackSummary, type GdtfReadBudget, type Hardware,
} from '../interchange/mvr/gdtf';
import { MAX_XML_BYTES } from '../interchange/mvr/xml';

export type GdtfPlaybackStatus = 'supported' | 'partial' | 'fallback' | 'missing' | 'corrupt';

export enum GdtfAttributeMask {
  Dimmer = 1,
  Pan = 2,
  Tilt = 4,
  Red = 8,
  Green = 16,
  Blue = 32,
}

const TARGETS = {
  Dimmer: GdtfAttributeMask.Dimmer,
  Pan: GdtfAttributeMask.Pan,
  Tilt: GdtfAttributeMask.Tilt,
  ColorAdd_R: GdtfAttributeMask.Red,
  ColorAdd_G: GdtfAttributeMask.Green,
  ColorAdd_B: GdtfAttributeMask.Blue,
} as const;

export type SupportedGdtfAttribute = keyof typeof TARGETS;

interface CompiledChannel {
  /** Relative zero-based byte offsets. An 8-bit channel has fineOffset = -1. */
  readonly coarseOffset: number;
  readonly fineOffset: number;
  /** Inclusive [from, to] pairs sorted by the first value. */
  readonly bounds: Uint16Array;
  readonly targets: Uint8Array;
  /** Physical [start, delta] pairs converted to preview units. */
  readonly values: Float64Array;
}

export interface CompiledGdtfMode {
  readonly modeName: string;
  readonly status: GdtfPlaybackStatus;
  readonly reason: string;
  readonly supportedAttributes: readonly SupportedGdtfAttribute[];
  readonly omittedFeatures: readonly string[];
  readonly footprint: number;
  readonly xmlParseCount: number;
  readonly mode?: GdtfPlaybackModeSummary;
  readonly channels: readonly CompiledChannel[];
  /** Even an omitted dimmer can gate a fixture's independent RGB channels. */
  readonly declaresDimmer: boolean;
  readonly declaresColor: boolean;
}

export interface GdtfReadout {
  dimmer: number;
  panDeg: number;
  tiltDeg: number;
  r: number;
  g: number;
  b: number;
  activeMask: number;
  status: GdtfPlaybackStatus;
  reason?: string;
}

export function createGdtfReadout(): GdtfReadout {
  return { dimmer: 0, panDeg: 0, tiltDeg: 0, r: 0, g: 0, b: 0, activeMask: 0, status: 'missing', reason: undefined };
}

export function unavailableGdtfMode(
  modeName: string, status: 'missing' | 'corrupt', reason: string,
): CompiledGdtfMode {
  return {
    modeName, status, reason, supportedAttributes: [], omittedFeatures: [], footprint: 0,
    xmlParseCount: 0, channels: [], declaresDimmer: false, declaresColor: false,
  };
}

function isSupportedAttribute(attribute: string): attribute is SupportedGdtfAttribute {
  return Object.hasOwn(TARGETS, attribute);
}

function previewScale(target: GdtfAttributeMask, unit: string): number {
  const normalized = unit.trim().toLowerCase();
  if (target === GdtfAttributeMask.Pan || target === GdtfAttributeMask.Tilt) {
    if (['angle', 'degree', 'degrees', 'deg', 'none'].includes(normalized)) return 1;
    if (['radian', 'radians', 'rad'].includes(normalized)) return 180 / Math.PI;
    return NaN;
  }
  if (normalized === 'percent') return 0.01;
  return normalized === 'none' || normalized === 'colorcomponent' ? 1 : NaN;
}

const BLOCKING_ISSUES = new Set([
  'ModeMaster', 'Relations', 'DMXProfile', 'MultiInstance', 'DuplicateOffset', 'invalidBreak', 'missingBreak',
  'slotOutOfRange', 'InvalidDMXFrom',
]);

/** Compile a mode from an already parsed description, shared across fixtures and mode selections. */
export function compileGdtfSummaryMode(summary: GdtfPlaybackSummary, modeName: string): CompiledGdtfMode {
  const mode = modeName ? summary.modes.find(candidate => candidate.name === modeName) : summary.modes[0];
  if (!mode) return unavailableGdtfMode(modeName, 'missing', 'The selected DMX mode is absent from this GDTF profile. Select a mode or relink the profile.');

  const omitted = new Set([...mode.issues, ...(mode.flags ?? [])]);
  let blocked = !!mode.flags?.length || mode.issues.some(issue => BLOCKING_ISSUES.has(issue));
  if (mode.breaks.length > 1) {
    omitted.add('MultiBreak');
    blocked = true;
  }
  if (mode.breaks.length === 1 && mode.breaks[0].dmxBreak !== 1) {
    omitted.add('missingBreak');
    blocked = true;
  }

  const channels: CompiledChannel[] = [];
  const supported = new Set<SupportedGdtfAttribute>();
  const ownership = new Map<SupportedGdtfAttribute, GdtfModeChannel>();
  const slots = new Uint8Array(513);
  let declaresDimmer = false;
  let declaresColor = false;
  for (const channel of mode.channels) {
    for (const issue of channel.issues) {
      omitted.add(issue);
      if (BLOCKING_ISSUES.has(issue)) blocked = true;
    }
    for (const attribute of channel.logicalAttributes) {
      if (attribute === 'Dimmer') declaresDimmer = true;
      if (attribute.startsWith('Color')) declaresColor = true;
      if (attribute.startsWith('Shutter')) blocked = true;
      if (!isSupportedAttribute(attribute)) omitted.add(attribute);
    }
    const width = channel.effectiveOffsets.length;
    if (channel.offsets.length > 2) omitted.add('UnsupportedResolution');
    if (!channel.functions.length && channel.logicalAttributes.some(isSupportedAttribute)) omitted.add('MissingChannelFunction');
    const canRead = channel.effectiveBreak === 1 && (width === 1 || width === 2);
    if (channel.effectiveBreak === 1) {
      for (const slot of channel.effectiveOffsets) {
        if (slots[slot]) {
          omitted.add('OverlappingOffset');
          blocked = true;
        }
        slots[slot] = 1;
      }
    }
    const bounds: number[] = [];
    const targets: number[] = [];
    const values: number[] = [];
    if ((channel.functions[0]?.dmxFrom ?? 0) > 0) omitted.add('UnmappedRange');
    for (const fn of channel.functions) {
      if (fn.attribute === 'Dimmer') declaresDimmer = true;
      if (fn.attribute.startsWith('Color')) declaresColor = true;
      for (const issue of fn.issues) {
        omitted.add(issue);
        if (BLOCKING_ISSUES.has(issue)) blocked = true;
      }
      if (fn.dmxTo < fn.dmxFrom) {
        omitted.add('OverlappingRange');
        blocked = true;
      }
      if (!isSupportedAttribute(fn.attribute)) {
        omitted.add(fn.attribute);
        // A shutter gates light independently of the dimmer.
        if (fn.attribute.startsWith('Shutter')) blocked = true;
        continue;
      }
      if (!canRead || fn.issues.length || fn.dmxTo < fn.dmxFrom) continue;
      const target = TARGETS[fn.attribute];
      const scale = previewScale(target, fn.physicalUnit);
      if (!Number.isFinite(scale)) {
        omitted.add(`${fn.attribute} physical unit ${fn.physicalUnit}`);
        continue;
      }
      const from = fn.physicalFrom * scale;
      const to = fn.physicalTo * scale;
      const delta = to - from;
      if (!Number.isFinite(delta)) {
        omitted.add('InvalidPhysicalRange');
        continue;
      }
      const owner = ownership.get(fn.attribute);
      if (owner && owner !== channel) {
        omitted.add(owner.geometry === channel.geometry ? 'DuplicateAttribute' : 'MultiInstance');
        blocked = true;
      }
      ownership.set(fn.attribute, channel);
      supported.add(fn.attribute);
      bounds.push(fn.dmxFrom, fn.dmxTo);
      targets.push(target);
      values.push(from, delta);
    }
    if (targets.length) {
      channels.push({
        coarseOffset: channel.effectiveOffsets[0] - 1,
        fineOffset: width === 2 ? channel.effectiveOffsets[1] - 1 : -1,
        bounds: new Uint16Array(bounds), targets: new Uint8Array(targets), values: new Float64Array(values),
      });
    }
  }

  const omittedFeatures = [...omitted].sort();
  const fallback = blocked || !channels.length;
  const status = fallback ? 'fallback' : omittedFeatures.length ? 'partial' : 'supported';
  const features = omittedFeatures.join(', ');
  let reason = 'All channel functions are supported for preview.';
  if (status === 'partial') reason = `Preview omits ${features}.`;
  if (status === 'fallback') {
    reason = features ? `Preview unavailable. Unsupported GDTF mode features: ${features}.` : 'This mode has no supported DMX channel functions.';
  }
  return {
    modeName: mode.name, mode, status, reason, footprint: mode.footprint, omittedFeatures, declaresDimmer, declaresColor,
    supportedAttributes: fallback ? [] : [...supported], xmlParseCount: 0, channels: fallback ? [] : channels,
  };
}

export interface CompileGdtfOptions {
  budget?: GdtfReadBudget;
}

/** Read the bounded GDTF archive and compile it outside the render loop. */
export function compileGdtfMode(bytes: Uint8Array, modeName: string, options?: CompileGdtfOptions): CompiledGdtfMode {
  const budget = options?.budget ?? { remaining: MAX_XML_BYTES };
  const before = budget.xmlParseCount ?? 0;
  budget.xmlParseCount = before;
  let result: CompiledGdtfMode;
  try {
    result = compileGdtfSummaryMode(readGdtfPlayback(bytes, budget), modeName);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'The GDTF archive could not be read.';
    result = unavailableGdtfMode(modeName, 'corrupt', detail);
  }
  return { ...result, xmlParseCount: budget.xmlParseCount - before };
}

const movingProfiles = Object.values(PLAYBACK_PROFILES);
export const BUNDLED_GDTF_PROFILES = movingProfiles.map(profile => ({
  spec: profile.file,
  mode: MODE_NAME,
  label: profile.name,
  footprint: Math.max(...profile.channels.flatMap((channel, index) => channel.offsets ?? [index + 1])),
}));

function bundledProfile(profileKey: string) {
  if (profileKey === 'beam' || profileKey === 'floor_beam') return PLAYBACK_PROFILES.beam;
  if (profileKey === 'wash') return PLAYBACK_PROFILES.wash;
  if (Object.hasOwn(PROFILES, profileKey)) return PROFILES[profileKey as Hardware];
  const normalized = profileKey.toLowerCase();
  return movingProfiles.find(profile => profile.file.toLowerCase() === normalized)
    ?? Object.values(PROFILES).find(profile => profile.file.toLowerCase() === normalized);
}

export function bundledGdtfProfileArchive(profileKey: string): Uint8Array | undefined {
  const profile = bundledProfile(profileKey);
  if (profile) return profileArchive(profile);
}

export function compileBundledGdtfProfile(profileKey: string, modeName = MODE_NAME): CompiledGdtfMode {
  const bytes = bundledGdtfProfileArchive(profileKey);
  if (bytes) return compileGdtfMode(bytes, modeName);
  return unavailableGdtfMode(modeName, 'missing', 'This bundled StageForge GDTF profile is unavailable.');
}

const clampUnit = (value: number) => Math.min(1, Math.max(0, value));

/** Evaluate from a zero-based fixture start. The caller owns the result and reuses it across frames. */
export function evaluateCompiledGdtfChannels(
  compiled: CompiledGdtfMode, frame: Uint8Array | null, baseSlot: number, out: GdtfReadout,
): GdtfReadout {
  out.dimmer = out.panDeg = out.tiltDeg = out.r = out.g = out.b = out.activeMask = 0;
  out.status = compiled.status;
  out.reason = compiled.reason;
  if (!frame || !compiled.channels.length) return out;
  if (!Number.isInteger(baseSlot) || baseSlot < 0) {
    out.status = 'fallback';
    out.reason = 'The fixture has no valid DMX start address.';
    return out;
  }
  let omitted = false;
  let incompleteFrame = false;
  for (let i = 0; i < compiled.channels.length; i++) {
    const channel = compiled.channels[i];
    const coarse = baseSlot + channel.coarseOffset;
    const fine = baseSlot + channel.fineOffset;
    if (coarse >= frame.length || channel.fineOffset >= 0 && fine >= frame.length) {
      incompleteFrame = true;
      continue;
    }
    const raw = channel.fineOffset < 0 ? frame[coarse] : (frame[coarse] << 8) | frame[fine];
    let low = 0;
    let high = channel.targets.length - 1;
    let hit = false;
    while (low <= high) {
      const index = (low + high) >>> 1;
      const pair = index * 2;
      const from = channel.bounds[pair];
      const to = channel.bounds[pair + 1];
      if (raw < from) {
        high = index - 1;
      } else if (raw > to) {
        low = index + 1;
      } else {
        const value = channel.values[pair] + (to > from ? channel.values[pair + 1] * ((raw - from) / (to - from)) : 0);
        const target = channel.targets[index];
        switch (target) {
          case GdtfAttributeMask.Dimmer: out.dimmer = clampUnit(value); break;
          case GdtfAttributeMask.Pan: out.panDeg = value; break;
          case GdtfAttributeMask.Tilt: out.tiltDeg = value; break;
          case GdtfAttributeMask.Red: out.r = clampUnit(value); break;
          case GdtfAttributeMask.Green: out.g = clampUnit(value); break;
          case GdtfAttributeMask.Blue: out.b = clampUnit(value); break;
        }
        out.activeMask |= target;
        hit = true;
        break;
      }
    }
    if (!hit) omitted = true;
  }
  if (omitted || incompleteFrame) {
    out.status = out.activeMask ? 'partial' : 'fallback';
    out.reason = incompleteFrame ? 'Current DMX input does not contain all fixture slots.'
      : 'Current DMX input activates an unsupported or undefined channel function range.';
  }
  return out;
}
