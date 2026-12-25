import type { DemoSectionId } from '../data/demoShow';
export { ownShowCamera } from '../data/ownShowCamera';
import {
  DEMO_TRACK_FORMAT,
  DEMO_TRACK_MAX_SECTION_BARS,
  DEMO_TRACK_MAX_TOTAL_BARS,
  DEMO_TRACK_VERSION,
  parseDemoTrackMap,
  type DemoTrackMap,
} from '../data/demoTrack';
import type { BeatGrid } from './tempoEngine';

const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

export function computeSongEnvelope(buffer: AudioBuffer, hopMs: number): Float32Array {
  const win = Math.max(1, Math.round((buffer.sampleRate * hopMs) / 1000));
  const length = buffer.length;
  const channels = Math.max(1, buffer.numberOfChannels);
  const count = Math.ceil(length / win);
  const envelope = new Float32Array(count);
  const chData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) chData.push(buffer.getChannelData(c));
  for (let w = 0; w < count; w++) {
    const start = w * win;
    const end = Math.min(length, start + win);
    const n = end - start;
    if (n <= 0) continue;
    let sumSq = 0;
    for (let c = 0; c < channels; c++) {
      const arr = chData[c];
      for (let i = start; i < end; i++) {
        const s = arr[i];
        sumSq += s * s;
      }
    }
    envelope[w] = Math.sqrt(sumSq / (n * channels));
  }
  chData.length = 0;
  return envelope;
}

export type SongSectionsStatus =
  | { state: 'none' }
  | { state: 'reading'; name: string }
  | { state: 'found'; name: string; parts: number; fromCues?: true }
  | { state: 'not-found'; name: string; reason: string };

export function formatSongSectionsToast(count: number): string {
  return `Lights follow your song: ${count} parts found`;
}

export function songStatusText(s: SongSectionsStatus): string {
  switch (s.state) {
    case 'none': return '';
    case 'reading': return 'Reading your song…';
    case 'found': return s.fromCues ? `Lights follow your cue list: ${s.parts} parts` : formatSongSectionsToast(s.parts);
    case 'not-found': return `Your song is playing. ${s.reason || "StageForge couldn't find clear parts in it."}`;
  }
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function cleanSongTitle(fileName: string): string {
  const withoutExt = typeof fileName === 'string' ? fileName.replace(/\.[^/.]+$/, '') : '';
  const stripped = withoutExt.replace(CONTROL_AND_BIDI_RE, '').trim();
  const capped = [...stripped].slice(0, 80).join('').trim();
  return capped || 'Your song';
}

export function labelSongSections(roles: readonly DemoSectionId[]): string[] {
  const counts = new Map<DemoSectionId, number>();
  return roles.map((role) => {
    const occ = (counts.get(role) ?? 0) + 1;
    counts.set(role, occ);
    const baseLabel = role[0].toUpperCase() + role.slice(1);
    return occ === 1 ? baseLabel : `${baseLabel} ${occ}`;
  });
}

export function withSectionRole(map: DemoTrackMap, index: number, role: DemoSectionId): DemoTrackMap | null {
  try {
    if (!map || !Number.isInteger(index) || index < 0 || index >= map.sections.length) return null;
    const roles = map.sections.map((s, i) => (i === index ? role : s.role));
    const labels = labelSongSections(roles);
    return parseDemoTrackMap({
      format: map.format,
      version: map.version,
      title: map.title,
      file: map.file,
      bpm: map.bpm,
      firstDownbeatMs: map.firstDownbeatMs,
      sections: map.sections.map((s, i) => ({
        role: roles[i],
        label: labels[i],
        bars: s.bars,
      })),
    });
  } catch {
    return null;
  }
}

export function detectSongSections(
  envelope: Float32Array,
  hopMs: number,
  grid: BeatGrid,
  durationMs: number,
  fileName: string,
): DemoTrackMap | null {
  try {
    if (
      !(envelope instanceof Float32Array)
      || envelope.length === 0
      || !Number.isFinite(hopMs)
      || hopMs <= 0
      || !grid
      || !Number.isFinite(grid.bpm)
      || grid.bpm <= 0
      || !Number.isFinite(grid.offsetMs)
      || !Number.isFinite(durationMs)
    ) {
      return null;
    }

    const barMs = 240000 / grid.bpm;
    const firstDownbeatMs = Math.max(0, Math.round(grid.offsetMs));
    const totalBars = Math.floor((durationMs - firstDownbeatMs) / barMs);
    if (totalBars < 16 || totalBars > DEMO_TRACK_MAX_TOTAL_BARS) {
      return null;
    }

    const phraseLen = totalBars > 384 ? 32 : totalBars > 192 ? 16 : 8;
    const phrases: Array<{ startBar: number; bars: number }> = [];
    for (let b = 0; b < totalBars; b += phraseLen) {
      const rem = totalBars - b;
      if (rem < 4 && phrases.length > 0) {
        phrases[phrases.length - 1].bars += rem;
        break;
      }
      phrases.push({ startBar: b, bars: Math.min(phraseLen, rem) });
    }
    const n = phrases.length;
    if (n === 0) return null;

    const energies: number[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const p = phrases[i];
      const startMs = firstDownbeatMs + p.startBar * barMs;
      const endMs = firstDownbeatMs + (p.startBar + p.bars) * barMs;
      const wStart = Math.max(0, Math.min(envelope.length - 1, Math.floor(startMs / hopMs)));
      const wEnd = Math.max(wStart + 1, Math.min(envelope.length, Math.floor(endMs / hopMs)));
      let sum = 0;
      for (let w = wStart; w < wEnd; w++) {
        const val = envelope[w];
        if (Number.isFinite(val)) sum += val;
      }
      energies[i] = sum / Math.max(1, wEnd - wStart);
    }

    const sorted = [...energies].sort((a, b) => a - b);
    const p10 = sorted[Math.floor(0.1 * (n - 1))];
    const p90 = sorted[Math.floor(0.9 * (n - 1))];
    const span = Math.max(p90 - p10, 1e-6);
    const levels = energies.map((e) => clamp01((e - p10) / span));

    const roles: DemoSectionId[] = new Array(n);
    let sawDrop = false;
    for (let i = 0; i < n; i++) {
      const lvl = levels[i];
      let role: DemoSectionId;
      if (lvl >= 0.75) {
        let laterHigh = false;
        for (let j = i + 1; j < n; j++) {
          if (levels[j] >= 0.75) {
            laterHigh = true;
            break;
          }
        }
        role = laterHigh ? 'drop' : 'finale';
      } else if (i === 0) {
        role = 'intro';
      } else if (i === n - 1) {
        role = 'outro';
      } else if (levels[i + 1] >= 0.75) {
        role = sawDrop ? 'rebuild' : 'build';
      } else if (lvl <= 0.35) {
        role = 'breakdown';
      } else {
        role = 'groove';
      }
      roles[i] = role;
      if (role === 'drop') sawDrop = true;
    }

    const merged: Array<{ role: DemoSectionId; bars: number }> = [];
    for (let i = 0; i < n; i++) {
      const role = roles[i];
      const bars = phrases[i].bars;
      const prev = merged.at(-1);
      if (prev && prev.role === role && prev.bars + bars <= DEMO_TRACK_MAX_SECTION_BARS) {
        prev.bars += bars;
      } else {
        merged.push({ role, bars });
      }
    }

    const labels = labelSongSections(merged.map((sec) => sec.role));
    const sections = merged.map((sec, i) => ({
      role: sec.role,
      label: labels[i],
      bars: sec.bars,
    }));

    return parseDemoTrackMap({
      format: DEMO_TRACK_FORMAT,
      version: DEMO_TRACK_VERSION,
      title: cleanSongTitle(fileName),
      file: 'your-song.wav',
      bpm: grid.bpm,
      firstDownbeatMs,
      sections,
    });
  } catch {
    return null;
  }
}
