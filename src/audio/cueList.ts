import { parseDemoTrackMap, type DemoTrackMap } from '../data/demoTrack';
import type { DemoSectionId } from '../data/demoShow';
import { parseCsvText } from '../importers/csvReader';
import { labelSongSections } from './songSections';

export const CUE_LIST_MAX_CHARS = 65_536;
export const CUE_LIST_MAX_LINES = 400;
const CUE_LIST_MAX_PARTS = 24;
const CUE_LIST_MAX_SECTION_BARS = 64;
const HOUR_MS = 3_600_000;
const TOO_LONG_MESSAGE = "That's too long for a cue list.";

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const AUDACITY_LINE_RE = /^(\d+(?:\.\d+)?)\t\d+(?:\.\d+)?\t(.*)$/;
const TIME_RE = /(?:\b(\d{1,2}):(\d{2}):(\d{2})[:;](\d{1,3})\b|\b(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)\b|\b(\d{1,3}):(\d{2}(?:\.\d+)?)\b)/;
const BARE_SECONDS_RE = /^\d+(?:\.\d+)?$/;

const TIME_HEADERS = new Set(['time', 'start', 'position', 'timecode', 'at']);
const WORD_HEADERS = new Set(['name', 'label', 'section', 'part', 'cue name', 'description', 'notes', 'mood']);

const MOOD_RULES: ReadonlyArray<readonly [DemoSectionId, RegExp]> = [
  ['finale', /(?<![a-z0-9])(?:finale|final drop|final chorus|last chorus|climax)(?![a-z0-9])/],
  ['rebuild', /(?<![a-z0-9])(?:rebuild|second build)(?![a-z0-9])/],
  ['build', /(?<![a-z0-9])(?:build-up|buildup|build|riser|rise|pre-chorus|prechorus|pre chorus)(?![a-z0-9])/],
  ['breakdown', /(?<![a-z0-9])(?:breakdown|break|bridge|quiet|calm|soft)(?![a-z0-9])/],
  ['drop', /(?<![a-z0-9])(?:drop|chorus|hook|peak|hit)(?![a-z0-9])/],
  ['intro', /(?<![a-z0-9])(?:intro|opening|start|walk-on)(?![a-z0-9])/],
  ['outro', /(?<![a-z0-9])(?:outro|ending|end|fade out)(?![a-z0-9])/],
  ['groove', /(?<![a-z0-9])(?:groove|verse|main|beat|steady)(?![a-z0-9])/],
];

export interface CueListEntry {
  atMs: number;
  role: DemoSectionId;
  words: string;
}

export interface CueListSkipped {
  line: number;
  text: string;
}

export interface CueListResult {
  cues: CueListEntry[];
  skipped: CueListSkipped[];
  message: string;
}

function cleanInput(raw: string): string {
  const withoutBom = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
  return withoutBom.replace(/\r\n?/g, '\n').replace(CONTROL_CHARS_RE, '');
}

function trimEdgeJunk(text: string): string {
  let start = 0;
  let end = text.length;
  const isJunk = (ch: string) =>
    ch === ' ' || ch === '\t' || ch === '[' || ch === ']' || ch === '(' || ch === ')'
    || ch === '-' || ch === '\u2013' || ch === '\u2014' || ch === ',' || ch === '|';
  while (start < end && isJunk(text[start])) start++;
  while (end > start && isJunk(text[end - 1])) end--;
  return text.slice(start, end);
}

function matchMood(words: string): DemoSectionId | null {
  const lower = words.toLowerCase();
  for (const [role, re] of MOOD_RULES) {
    if (re.test(lower)) return role;
  }
  return null;
}

function timeMatchToMs(m: RegExpExecArray): number | null {
  if (m[1] !== undefined) {
    const h = Number(m[1]);
    const min = Number(m[2]);
    const sec = Number(m[3]);
    if (min >= 60 || sec >= 60) return null;
    return ((h * 3600) + (min * 60) + sec) * 1000;
  }
  if (m[5] !== undefined) {
    const h = Number(m[5]);
    const min = Number(m[6]);
    const sec = Number(m[7]);
    if (min >= 60 || sec >= 60 || !Number.isFinite(sec)) return null;
    return Math.round(((h * 3600) + (min * 60) + sec) * 1000);
  }
  if (m[8] !== undefined) {
    const min = Number(m[8]);
    const sec = Number(m[9]);
    if (sec >= 60 || !Number.isFinite(sec)) return null;
    return Math.round(((min * 60) + sec) * 1000);
  }
  return null;
}

function parseTimeString(raw: string, allowBareSeconds: boolean): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (allowBareSeconds && BARE_SECONDS_RE.test(trimmed)) {
    const sec = Number(trimmed);
    return Number.isFinite(sec) ? Math.round(sec * 1000) : null;
  }
  const m = TIME_RE.exec(trimmed);
  if (!m) return null;
  if (trimmed.slice(0, m.index).trim() || trimmed.slice(m.index + m[0].length).trim()) {
    return null;
  }
  return timeMatchToMs(m);
}

function parseAudacity(lines: readonly string[]): CueListResult | null {
  const cues: CueListEntry[] = [];
  const skipped: CueListSkipped[] = [];
  let sawAny = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.startsWith('\\')) continue;
    const m = AUDACITY_LINE_RE.exec(line);
    if (!m) return null;
    sawAny = true;
    const sec = Number(m[1]);
    const words = trimEdgeJunk(m[2]);
    const role = matchMood(words);
    if (!Number.isFinite(sec) || !role) {
      skipped.push({ line: i + 1, text: line.slice(0, 120) });
      continue;
    }
    cues.push({ atMs: Math.round(sec * 1000), role, words });
  }
  if (!sawAny) return null;
  return { cues, skipped, message: '' };
}

function detectTableDelimiter(headerLine: string): '\t' | ';' | ',' | null {
  const candidates: ReadonlyArray<'\t' | ';' | ','> = ['\t', ';', ','];
  for (const delim of candidates) {
    if (!headerLine.includes(delim)) continue;
    const cols = headerLine.split(delim).map((c) => c.trim().replace(/^"|"$/g, '').toLowerCase());
    if (cols.some((c) => TIME_HEADERS.has(c)) && cols.some((c) => WORD_HEADERS.has(c))) {
      return delim;
    }
  }
  return null;
}

function parseTable(cleaned: string, delimiter: '\t' | ';' | ','): CueListResult | null {
  let table;
  try {
    table = parseCsvText(cleaned, { delimiter, header: true, maxBytes: CUE_LIST_MAX_CHARS * 4 });
  } catch {
    return null;
  }
  const timeIdx = table.headers.findIndex((h) => TIME_HEADERS.has(h.trim().toLowerCase()));
  const wordIdx = table.headers.findIndex((h) => WORD_HEADERS.has(h.trim().toLowerCase()));
  if (timeIdx < 0 || wordIdx < 0) return null;
  const cues: CueListEntry[] = [];
  const skipped: CueListSkipped[] = [];
  for (let r = 0; r < table.rows.length; r++) {
    const row = table.rows[r];
    const timeRaw = row[timeIdx] ?? '';
    const wordsRaw = row[wordIdx] ?? '';
    if (!timeRaw.trim() && !wordsRaw.trim()) continue;
    const atMs = parseTimeString(timeRaw, true);
    const words = trimEdgeJunk(wordsRaw);
    const role = atMs !== null ? matchMood(words) : null;
    if (atMs === null || !role) {
      skipped.push({ line: r + 2, text: `${timeRaw} ${wordsRaw}`.trim().slice(0, 120) });
      continue;
    }
    cues.push({ atMs, role, words });
  }
  return { cues, skipped, message: '' };
}

function parsePlainLines(lines: readonly string[]): CueListResult {
  const cues: CueListEntry[] = [];
  const skipped: CueListSkipped[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.startsWith('\\')) continue;
    const head = line.slice(0, 40);
    const m = TIME_RE.exec(head);
    const atMs = m ? timeMatchToMs(m) : null;
    if (!m || atMs === null) {
      skipped.push({ line: i + 1, text: line.trim().slice(0, 120) });
      continue;
    }
    const after = trimEdgeJunk(line.slice(m.index + m[0].length));
    const before = trimEdgeJunk(line.slice(0, m.index));
    const words = after || before;
    const role = matchMood(words);
    if (!role) {
      skipped.push({ line: i + 1, text: line.trim().slice(0, 120) });
      continue;
    }
    cues.push({ atMs, role, words });
  }
  return { cues, skipped, message: '' };
}

export function readCueList(text: string): CueListResult {
  if (typeof text !== 'string') return { cues: [], skipped: [], message: '' };
  if (text.length > CUE_LIST_MAX_CHARS) {
    return { cues: [], skipped: [], message: TOO_LONG_MESSAGE };
  }
  const cleaned = cleanInput(text);
  const lines = cleaned.split('\n');
  if (lines.length > CUE_LIST_MAX_LINES) {
    return { cues: [], skipped: [], message: TOO_LONG_MESSAGE };
  }
  const firstLine = lines.find((l) => l.trim().length > 0 && !l.startsWith('\\'));
  if (!firstLine) return { cues: [], skipped: [], message: '' };

  const audacity = parseAudacity(lines);
  if (audacity) return audacity;

  const delim = detectTableDelimiter(firstLine);
  if (delim) {
    const tableResult = parseTable(cleaned, delim);
    if (tableResult) return tableResult;
  }

  return parsePlainLines(lines);
}

export function cueListToSongMap(map: DemoTrackMap, cues: readonly CueListEntry[]): DemoTrackMap | null {
  try {
    if (!map || !Array.isArray(cues) || cues.length === 0) return null;
    const totalBars = Math.round(map.timeline.totalSteps / 16);
    if (totalBars < 1 || totalBars * 16 !== map.timeline.totalSteps) return null;
    const lastBar = totalBars - 1;
    const barMs = 240_000 / map.bpm;
    const songEndMs = map.firstDownbeatMs + totalBars * barMs;

    let hourShiftMs = 0;
    const minAt = cues.reduce((m, c) => (c.atMs < m ? c.atMs : m), Infinity);
    if (Number.isFinite(minAt) && minAt >= HOUR_MS && minAt > songEndMs) {
      hourShiftMs = Math.floor(minAt / HOUR_MS) * HOUR_MS;
    }

    const byBar = new Map<number, DemoSectionId>();
    for (const cue of cues) {
      const shiftedMs = cue.atMs - hourShiftMs;
      if (!Number.isFinite(shiftedMs) || shiftedMs < 0 || shiftedMs > songEndMs) continue;
      const bar = Math.max(0, Math.min(lastBar, Math.round((shiftedMs - map.firstDownbeatMs) / barMs)));
      byBar.set(bar, cue.role);
    }
    if (byBar.size === 0) return null;

    const sorted = Array.from(byBar.entries()).sort((a, b) => a[0] - b[0]);
    if (sorted[0][0] > 0) {
      sorted.unshift([0, 'intro']);
    }

    const sections: { role: DemoSectionId; bars: number }[] = [];
    for (let i = 0; i < sorted.length; i++) {
      const startBar = sorted[i][0];
      const endBar = i + 1 < sorted.length ? sorted[i + 1][0] : totalBars;
      let remaining = endBar - startBar;
      const role = sorted[i][1];
      while (remaining > 0) {
        const chunk = Math.min(CUE_LIST_MAX_SECTION_BARS, remaining);
        sections.push({ role, bars: chunk });
        remaining -= chunk;
      }
    }
    if (sections.length === 0 || sections.length > CUE_LIST_MAX_PARTS) return null;

    const labels = labelSongSections(sections.map((s) => s.role));
    const parsed = parseDemoTrackMap({
      format: map.format,
      version: map.version,
      title: map.title,
      file: map.file,
      bpm: map.bpm,
      firstDownbeatMs: map.firstDownbeatMs,
      sections: sections.map((s, i) => ({
        role: s.role,
        label: labels[i],
        bars: s.bars,
      })),
    });
    return parsed.timeline.totalSteps === map.timeline.totalSteps ? parsed : null;
  } catch {
    return null;
  }
}
