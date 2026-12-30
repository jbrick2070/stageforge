import type { XrPacingDiagnostics } from '../engine/xrPacing';

declare const __STAGEFORGE_BUILD__: string | undefined;

const LIMIT_CALLS = 165;
const LIMIT_TRIANGLES = 420_000;
const MIN_SAMPLE_GAP_MS = 200;
const MIN_HARD_FRAMES = 30;
const MAX_AUDIO_HISTORY = 6;
const ALLOWED_AUDIO_SOURCES = new Set(['file', 'authored-file', 'synth', 'silent'] as const);
const ALLOWED_INPUT_TIERS = new Set(['gaze-dwell', 'transient-pointer', 'tracked-pointer', 'host'] as const);
const ALLOWED_SEATS = new Set(['front-row', 'foh', 'on-stage', 'balcony', 'crowd', 'spot'] as const);
const ALLOWED_SOUNDS = new Set(['on', 'muted', 'needs a tap', 'silent'] as const);
const LIVE_SCALE_LABELS: Record<string, string> = {
  on: 'yes',
  checking: 'not needed yet',
  unsupported: 'no, this browser ignores it',
  off: 'no',
};
const SAFE_BUILD_RE = /^(?:[0-9a-f]{4,40}(?:-dirty)?|dev)$/i;
const SAFE_HEADSET_RE = /^(?:Quest(?: [0-9A-Za-z_]{1,16}(?: or 3S)?)?, browser \d{1,6}|(?:Chrome|Edge|Firefox) \d{1,6}|unknown browser)$/;
const SAFE_LINK_TOKEN_RE = /^(?:vrscale (?:1|0\.\d{1,20})|vrhz (?:72|80|90|120)|vrlook (?:light|full))$/;
const UNSAFE_TEXT_RE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;

function stripUnsafeText(value: unknown, maxLen = 64): string {
  if (typeof value !== 'string') return '';
  return value.replace(UNSAFE_TEXT_RE, '').trim().slice(0, maxLen);
}

function sanitizeLinkSettings(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return 'none';
  const valid = value.split(', ').map(t => t.trim()).filter(t => SAFE_LINK_TOKEN_RE.test(t));
  return valid.length > 0 ? valid.slice(0, 3).join(', ') : 'none';
}

function defaultBuildSha(): string {
  try {
    return typeof __STAGEFORGE_BUILD__ === 'string' && SAFE_BUILD_RE.test(__STAGEFORGE_BUILD__)
      ? __STAGEFORGE_BUILD__
      : 'dev';
  } catch {
    return 'dev';
  }
}
/**
 * Plain names for XR_BUDGET_FALLBACK_ORDER, in the same order. The sparkle fan is never on in a headset.
 * A step also holds back every look before it, even one that isn't due in the section that was too heavy.
 */
const SWITCHED_OFF = ['wristbands', 'phone lights', '', 'mirror ball', 'glare', 'confetti', 'curtain blades'];

interface VisitSection {
  readonly place: string;
  readonly label: string;
  frames: number;
  late: number;
}

export type VisitAudioSource = 'file' | 'authored-file' | 'synth' | 'silent';

export interface VisitSampleMeta {
  readonly audioSource?: string | null;
  readonly inputTier?: string | null;
  readonly seatId?: string | null;
}

export interface VisitData {
  readonly build?: string;
  readonly headset: string;
  readonly linkSettings: string;
  readonly durationMs: number;
  readonly activeDurationMs?: number;
  readonly places: readonly string[];
  readonly pacing: XrPacingDiagnostics;
  readonly peakCalls: number;
  readonly peakTriangles: number;
  readonly fallbackStep: number;
  readonly sound: 'on' | 'muted' | 'needs a tap' | 'silent';
  readonly audioSource?: VisitAudioSource;
  readonly audioSources?: readonly VisitAudioSource[];
  readonly audioHistoryTruncated?: boolean;
  readonly neededTap?: boolean;
  readonly inputTiers?: readonly string[];
  readonly seats?: readonly string[];
  readonly sections: readonly VisitSection[];
}

/** The part of `engine.webXrDiagnostics()` the recorder reads. */
interface VisitDiagnostics {
  active: boolean;
  budgetPeak: { maxEyeCalls: number; maxEyeTriangles: number };
  pacing: XrPacingDiagnostics | null;
}

export function describeHeadset(userAgent: string): string {
  const quest = /OculusBrowser\/(\d+)/.exec(userAgent);
  if (quest) {
    // A Quest 3S calls itself "Quest 3".
    const model = /Quest (\w+)/.exec(userAgent)?.[1];
    return `Quest ${model === '3' ? '3 or 3S' : model ?? ''}`.trim() + `, browser ${quest[1]}`;
  }
  for (const [name, pattern] of [['Edge', /Edg\/(\d+)/], ['Firefox', /Firefox\/(\d+)/], ['Chrome', /Chrome\/(\d+)/]] as const) {
    const version = pattern.exec(userAgent)?.[1];
    if (version) return `${name} ${version}`;
  }
  return 'unknown browser';
}

/** Adds up one headset visit. Fed about four times a second. A visitor's own names for things never go in. */
export function createVisitRecorder(userAgent: string, linkSettings = '', build?: string) {
  const cleanBuild = typeof build === 'string' && SAFE_BUILD_RE.test(build) ? build : defaultBuildSha();
  const places = new Set<string>();
  const sections = new Map<string, VisitSection>();
  const inputTiers = new Set<string>();
  const seats = new Set<string>();
  const audioHistory: VisitAudioSource[] = [];
  let startedAt = NaN;
  let lastSampleAt = -Infinity;
  let activeDurationMs = 0;
  let pacing: XrPacingDiagnostics | null = null;
  let totalFrames = 0;
  let totalLate = 0;
  let totalLateByWork = 0;
  let worstMs = 0;
  let prevFrames = 0;
  let prevLate = 0;
  let prevLateByWork = 0;
  let peakCalls = 0;
  let peakTriangles = 0;
  let step = 0;
  let sound: VisitData['sound'] = 'on';
  let audioSource: VisitAudioSource | undefined;
  let neededTap = false;
  let audioHistoryTruncated = false;
  return {
    sample(
      diagnostics: VisitDiagnostics, fallbackStep: number, place: string, label: string,
      audio: VisitData['sound'], now = performance.now(), meta?: VisitSampleMeta,
    ): void {
      const next = diagnostics.pacing;
      if (!diagnostics.active || !next || now - lastSampleAt < MIN_SAMPLE_GAP_MS) return;
      if (!pacing) startedAt = now;
      else activeDurationMs += Math.min(1000, Math.max(0, now - lastSampleAt));
      lastSampleAt = now;
      places.add(place);
      step = Math.max(step, fallbackStep);
      sound = audio;
      if (audio === 'needs a tap') neededTap = true;
      if (meta?.audioSource && ALLOWED_AUDIO_SOURCES.has(meta.audioSource as VisitAudioSource)) {
        const src = meta.audioSource as VisitAudioSource;
        audioSource = src;
        if (audioHistory[audioHistory.length - 1] !== src) {
          audioHistory.push(src);
          if (audioHistory.length > MAX_AUDIO_HISTORY) {
            audioHistory.shift();
            audioHistoryTruncated = true;
          }
        }
      }
      if (meta?.inputTier && ALLOWED_INPUT_TIERS.has(meta.inputTier as 'gaze-dwell' | 'transient-pointer' | 'tracked-pointer' | 'host')) {
        inputTiers.add(meta.inputTier);
      }
      if (meta?.seatId && ALLOWED_SEATS.has(meta.seatId as 'front-row' | 'foh' | 'on-stage' | 'balcony' | 'crowd' | 'spot')) {
        seats.add(meta.seatId);
      }
      peakCalls = Math.max(peakCalls, diagnostics.budgetPeak.maxEyeCalls);
      peakTriangles = Math.max(peakTriangles, diagnostics.budgetPeak.maxEyeTriangles);
      const key = `${place}|${label}`;
      let section = sections.get(key);
      if (!section) sections.set(key, section = { place, label, frames: 0, late: 0 });
      // These counters share one epoch. A reset with no decrease needs a producer signal.
      const reset = next.frames < prevFrames || next.late < prevLate || next.lateByWork < prevLateByWork;
      const deltaFrames = Math.max(0, next.frames - (reset ? 0 : prevFrames));
      const deltaLate = Math.max(0, next.late - (reset ? 0 : prevLate));
      const deltaLateByWork = Math.max(0, next.lateByWork - (reset ? 0 : prevLateByWork));
      prevFrames = next.frames;
      prevLate = next.late;
      prevLateByWork = next.lateByWork;
      totalFrames += deltaFrames;
      totalLate += deltaLate;
      totalLateByWork += deltaLateByWork;
      worstMs = Math.max(worstMs, next.worstMs);
      section.frames += deltaFrames;
      section.late += deltaLate;
      pacing = next;
    },
    /** Null when the headset never showed a frame. */
    finish(now = performance.now()): VisitData | null {
      if (!pacing || totalFrames <= 0) return null;
      const seenSources = [...audioHistory];
      const allSilent = !audioHistoryTruncated && seenSources.length > 0 && seenSources.every(s => s === 'silent');
      const finalActiveMs = activeDurationMs + Math.min(1000, Math.max(0, now - lastSampleAt));
      return {
        build: cleanBuild,
        headset: describeHeadset(userAgent), linkSettings, durationMs: Math.max(0, now - startedAt),
        activeDurationMs: finalActiveMs,
        places: [...places],
        pacing: { ...pacing, frames: totalFrames, late: totalLate, lateByWork: totalLateByWork, worstMs },
        peakCalls, peakTriangles, fallbackStep: step,
        sound: allSilent ? 'silent' : sound,
        ...(audioSource ? { audioSource } : {}),
        ...(seenSources.length > 0 ? { audioSources: seenSources } : {}),
        ...(audioHistoryTruncated ? { audioHistoryTruncated: true } : {}),
        ...(neededTap ? { neededTap: true } : {}),
        ...(inputTiers.size > 0 ? { inputTiers: [...inputTiers] } : {}),
        ...(seats.size > 0 ? { seats: [...seats] } : {}),
        sections: [...sections.values()],
      };
    },
  };
}

export type VisitRecorder = ReturnType<typeof createVisitRecorder>;

const duration = (ms: number) => {
  const total = Math.round(ms / 1000);
  return total < 60 ? `${total} s` : `${Math.floor(total / 60)} min ${total % 60} s`;
};
const count = (value: number) => Math.round(value).toLocaleString('en-US');
const percent = (share: number) => `${Math.round(share * 100)}%`;
/** Rounded down, so a near miss never looks like a pass. */
const onTime = (frames: number, late: number) => Math.floor(100 * (frames - late) / frames);
const smoothWord = (share: number) => (share >= 95 ? 'Smooth' : share >= 85 ? 'Mostly smooth' : 'Choppy');

/** The three short lines shown on the landing page. */
export function reportSummary({ durationMs, activeDurationMs, pacing }: VisitData): string[] {
  const share = onTime(pacing.frames, pacing.late);
  const shownMs = typeof activeDurationMs === 'number' && durationMs - activeDurationMs > 5000
    ? activeDurationMs
    : durationMs;
  const suffix = shownMs === activeDurationMs && durationMs - activeDurationMs > 5000 ? ' in headset' : '';
  return [
    `How long: ${duration(shownMs)}${suffix}`,
    `How smooth: ${smoothWord(share)}, ${share}% of frames on time`,
    `How sharp: ${percent(pacing.scale)} of full size`,
  ];
}

function hardestMoment(sections: readonly VisitSection[]): string {
  if (!Array.isArray(sections)) return 'none';
  let hardest: VisitSection | null = null;
  let lowest = 100;
  const limit = Math.min(sections.length, 256);
  for (let i = 0; i < limit; i++) {
    const section = sections[i];
    if (!section || section.frames < MIN_HARD_FRAMES || !section.late) continue;
    const share = onTime(section.frames, section.late);
    if (share < lowest) { hardest = section; lowest = share; }
  }
  if (!hardest) return 'none';
  const place = stripUnsafeText(hardest.place);
  const label = stripUnsafeText(hardest.label);
  return `${[place, label].filter(Boolean).join(', ') || 'unknown'}, ${lowest}% on time`;
}

/** The whole report, one fact per line. */
export function buildReportText(visit: VisitData): string {
  const { pacing } = visit;
  const off = SWITCHED_OFF.slice(0, visit.fallbackStep).filter(Boolean);
  const resizes = Object.prototype.hasOwnProperty.call(LIVE_SCALE_LABELS, pacing.liveScale)
    ? LIVE_SCALE_LABELS[pacing.liveScale]
    : 'no';
  const slowPage = pacing.late ? `, ${percent(pacing.lateByWork / pacing.late)} of late frames came during heavy page work` : '';
  const sources: VisitAudioSource[] = [];
  let audioHistoryTruncated = visit.audioHistoryTruncated === true;
  if (Array.isArray(visit.audioSources)) {
    for (let i = visit.audioSources.length - 1; i >= 0; i--) {
      const source = visit.audioSources[i];
      if (!ALLOWED_AUDIO_SOURCES.has(source) || source === sources[sources.length - 1]) continue;
      if (sources.length === MAX_AUDIO_HISTORY) {
        audioHistoryTruncated = true;
        break;
      }
      sources.push(source);
    }
    sources.reverse();
  } else if (visit.audioSource && ALLOWED_AUDIO_SOURCES.has(visit.audioSource)) {
    sources.push(visit.audioSource);
  }
  const omission = audioHistoryTruncated ? ', earlier changes omitted' : '';
  const hasNonSilent = sources.some(s => s !== 'silent');
  const sourcesText = sources.join(', then ');
  const safeSound = ALLOWED_SOUNDS.has(visit.sound) ? visit.sound : 'unknown';
  const tapSuffix = visit.neededTap && safeSound !== 'needs a tap' ? ', needed a tap' : '';
  const soundLine = safeSound === 'silent'
    ? (hasNonSilent ? `Sound: silent (${sourcesText})${tapSuffix}` : `Sound: silent${tapSuffix}`)
    : sourcesText
      ? `Sound: ${safeSound} (${sourcesText})${tapSuffix}`
      : `Sound: ${safeSound}${tapSuffix}`;
  const safeInputTiers = Array.isArray(visit.inputTiers)
    ? [...new Set(visit.inputTiers.filter((t): t is string => ALLOWED_INPUT_TIERS.has(t as 'gaze-dwell' | 'transient-pointer' | 'tracked-pointer' | 'host')))]
    : [];
  const safeSeats = Array.isArray(visit.seats)
    ? [...new Set(visit.seats.filter((s): s is string => ALLOWED_SEATS.has(s as 'front-row' | 'foh' | 'on-stage' | 'balcony' | 'crowd' | 'spot')))]
    : [];
  const safePlaces = Array.isArray(visit.places)
    ? visit.places.slice(0, 32).map(p => stripUnsafeText(p)).filter(Boolean)
    : [];
  const safeHeadset = typeof visit.headset === 'string' && SAFE_HEADSET_RE.test(visit.headset)
    ? visit.headset
    : 'unknown browser';
  const safeLinkSettings = sanitizeLinkSettings(visit.linkSettings);
  const totalDurationMs = Math.max(0, visit.durationMs);
  const visitTiming = typeof visit.activeDurationMs === 'number' && totalDurationMs - visit.activeDurationMs > 5000
    ? `${duration(visit.activeDurationMs)} in headset (${duration(totalDurationMs)} total)`
    : duration(totalDurationMs);
  const lines = [
    'StageForge headset report',
    `Build: ${visit.build && SAFE_BUILD_RE.test(visit.build) ? visit.build : defaultBuildSha()}`,
    `Headset: ${safeHeadset}`,
    `Visit: ${visitTiming}, ${safePlaces.join(', ')}`,
    `Speed: ${pacing.targetHz} pictures a second asked, ${onTime(pacing.frames, pacing.late)}% on time, longest wait ${Math.round(pacing.worstMs)} ms`,
    `Page's own work: ${pacing.workMs.toFixed(1)} of ${(1000 / pacing.targetHz).toFixed(1)} ms a frame${slowPage}`,
    `Sharpness: ${percent(pacing.scale)} now, ${percent(pacing.lowestScale)} lowest, changes by itself: ${resizes}`,
    `Edge softening: ${percent(pacing.foveation)}`,
    `Drawing, most per eye: ${count(visit.peakCalls)} draws of ${LIMIT_CALLS}, ${count(visit.peakTriangles)} triangles of ${count(LIMIT_TRIANGLES)}`,
    `Looks held back to keep up: ${off.join(', ') || 'none'}`,
    `Hardest moment: ${hardestMoment(visit.sections)}`,
    soundLine + omission,
  ];
  if (safeInputTiers.length) lines.push(`Input: ${safeInputTiers.join(', ')}`);
  if (safeSeats.length) lines.push(`Seats: ${safeSeats.join(', ')}`);
  lines.push(`Link settings: ${safeLinkSettings}`);
  return lines.join('\n');
}
