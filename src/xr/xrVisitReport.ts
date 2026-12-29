import type { XrPacingDiagnostics } from '../engine/xrPacing';

declare const __STAGEFORGE_BUILD__: string | undefined;

const LIMIT_CALLS = 165;
const LIMIT_TRIANGLES = 420_000;
const MIN_SAMPLE_GAP_MS = 200;
const MIN_HARD_FRAMES = 30;
const ALLOWED_AUDIO_SOURCES = new Set(['file', 'authored-file', 'synth', 'silent'] as const);
const ALLOWED_INPUT_TIERS = new Set(['gaze-dwell', 'transient-pointer', 'tracked-pointer', 'host'] as const);
const ALLOWED_SEATS = new Set(['front-row', 'foh', 'on-stage', 'balcony', 'crowd', 'spot'] as const);
const SAFE_BUILD_RE = /^(?:[0-9a-f]{4,40}|dev)$/i;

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
  readonly places: readonly string[];
  readonly pacing: XrPacingDiagnostics;
  readonly peakCalls: number;
  readonly peakTriangles: number;
  readonly fallbackStep: number;
  readonly sound: 'on' | 'muted' | 'needs a tap' | 'silent';
  readonly audioSource?: VisitAudioSource;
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
  let startedAt = NaN;
  let lastSampleAt = -Infinity;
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
  return {
    sample(
      diagnostics: VisitDiagnostics, fallbackStep: number, place: string, label: string,
      audio: VisitData['sound'], now = performance.now(), meta?: VisitSampleMeta,
    ): void {
      const next = diagnostics.pacing;
      if (!diagnostics.active || !next || now - lastSampleAt < MIN_SAMPLE_GAP_MS) return;
      lastSampleAt = now;
      if (!pacing) startedAt = now;
      places.add(place);
      step = Math.max(step, fallbackStep);
      sound = audio;
      if (meta?.audioSource && ALLOWED_AUDIO_SOURCES.has(meta.audioSource as VisitAudioSource)) {
        audioSource = meta.audioSource as VisitAudioSource;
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
      const deltaFrames = Math.max(0, next.frames >= prevFrames ? next.frames - prevFrames : next.frames);
      const deltaLate = Math.max(0, next.late >= prevLate ? next.late - prevLate : next.late);
      const deltaLateByWork = Math.max(0, next.lateByWork >= prevLateByWork ? next.lateByWork - prevLateByWork : next.lateByWork);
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
      return pacing && totalFrames > 0 ? {
        build: cleanBuild,
        headset: describeHeadset(userAgent), linkSettings, durationMs: now - startedAt, places: [...places],
        pacing: { ...pacing, frames: totalFrames, late: totalLate, lateByWork: totalLateByWork, worstMs },
        peakCalls, peakTriangles, fallbackStep: step,
        sound: audioSource === 'silent' ? 'silent' : sound,
        ...(audioSource ? { audioSource } : {}),
        ...(inputTiers.size > 0 ? { inputTiers: [...inputTiers] } : {}),
        ...(seats.size > 0 ? { seats: [...seats] } : {}),
        sections: [...sections.values()],
      } : null;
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
export function reportSummary({ durationMs, pacing }: VisitData): string[] {
  const share = onTime(pacing.frames, pacing.late);
  return [
    `How long: ${duration(durationMs)}`,
    `How smooth: ${smoothWord(share)}, ${share}% of frames on time`,
    `How sharp: ${percent(pacing.scale)} of full size`,
  ];
}

function hardestMoment(sections: readonly VisitSection[]): string {
  let hardest: VisitSection | null = null;
  let lowest = 100;
  for (const section of sections) {
    if (section.frames < MIN_HARD_FRAMES || !section.late) continue;
    const share = onTime(section.frames, section.late);
    if (share < lowest) { hardest = section; lowest = share; }
  }
  return hardest ? `${[hardest.place, hardest.label].filter(Boolean).join(', ')}, ${lowest}% on time` : 'none';
}

/** The whole report, one fact per line. */
export function buildReportText(visit: VisitData): string {
  const { pacing } = visit;
  const off = SWITCHED_OFF.slice(0, visit.fallbackStep).filter(Boolean);
  const resizes = { on: 'yes', checking: 'not needed yet', unsupported: 'no, this browser ignores it', off: 'no' }[pacing.liveScale];
  const slowPage = pacing.late ? `, cause of ${percent(pacing.lateByWork / pacing.late)} of the late frames` : '';
  const soundLine = visit.audioSource === 'silent'
    ? 'Sound: silent'
    : visit.audioSource
      ? `Sound: ${visit.sound} (${visit.audioSource})`
      : `Sound: ${visit.sound}`;
  const lines = [
    'StageForge headset report',
    `Build: ${visit.build && SAFE_BUILD_RE.test(visit.build) ? visit.build : defaultBuildSha()}`,
    `Headset: ${visit.headset}`,
    `Visit: ${duration(visit.durationMs)}, ${visit.places.join(', ')}`,
    `Speed: ${pacing.targetHz} pictures a second asked, ${onTime(pacing.frames, pacing.late)}% on time, longest wait ${Math.round(pacing.worstMs)} ms`,
    `Page's own work: ${pacing.workMs.toFixed(1)} of ${(1000 / pacing.targetHz).toFixed(1)} ms a frame${slowPage}`,
    `Sharpness: ${percent(pacing.scale)} now, ${percent(pacing.lowestScale)} lowest, changes by itself: ${resizes}`,
    `Edge softening: ${percent(pacing.foveation)}`,
    `Drawing, most per eye: ${count(visit.peakCalls)} draws of ${LIMIT_CALLS}, ${count(visit.peakTriangles)} triangles of ${count(LIMIT_TRIANGLES)}`,
    `Looks held back to keep up: ${off.join(', ') || 'none'}`,
    `Hardest moment: ${hardestMoment(visit.sections)}`,
    soundLine,
  ];
  if (visit.inputTiers?.length) lines.push(`Input: ${visit.inputTiers.join(', ')}`);
  if (visit.seats?.length) lines.push(`Seats: ${visit.seats.join(', ')}`);
  lines.push(`Link settings: ${visit.linkSettings || 'none'}`);
  return lines.join('\n');
}
