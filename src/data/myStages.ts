import { parseEasyRecipe, sanitizeEasyName, type EasyRecipe } from './easyBuild';

export const MY_STAGES_KEY = 'stageforge.easystages.v1';
export const MY_STAGES_MAX = 24;

export interface MyStageEntry {
  id: string;
  name: string;
  recipe: EasyRecipe;
  savedAt: number;
  starred: boolean;
}

export interface MyStagesResult {
  ok: boolean;
  stages: MyStageEntry[];
  error?: string;
}

interface StoredPayload {
  version: number;
  stages?: unknown[];
}

export function safeLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function defaultStageName(existing: readonly MyStageEntry[]): string {
  const taken = new Set(existing.map((s) => s.name));
  let n = 1;
  while (taken.has(`My stage ${n}`)) n++;
  return `My stage ${n}`;
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 8);
  }
  return Math.random().toString(36).slice(2, 10);
}

function sortStages(list: readonly MyStageEntry[]): MyStageEntry[] {
  return [...list].sort((a, b) => {
    if (a.starred !== b.starred) return a.starred ? -1 : 1;
    return b.savedAt - a.savedAt;
  });
}

function backupCorruptOnce(storage: Storage, raw: string): void {
  const backupKey = `${MY_STAGES_KEY}.corrupt`;
  try {
    if (storage.getItem(backupKey) === null) {
      storage.setItem(backupKey, raw);
    }
  } catch { /* ignore backup error */ }
}

function readInternal(storage: Storage | null | undefined): {
  ok: boolean;
  stages: MyStageEntry[];
  readOnly: boolean;
  error?: string;
} {
  if (!storage) {
    return { ok: false, stages: [], readOnly: true, error: 'Storage unavailable.' };
  }
  let raw: string | null;
  try {
    raw = storage.getItem(MY_STAGES_KEY);
  } catch {
    return { ok: false, stages: [], readOnly: true, error: 'Could not read saved stages.' };
  }
  if (!raw) return { ok: true, stages: [], readOnly: false };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    backupCorruptOnce(storage, raw);
    return { ok: true, stages: [], readOnly: false };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    backupCorruptOnce(storage, raw);
    return { ok: true, stages: [], readOnly: false };
  }
  const obj = parsed as StoredPayload;
  if (typeof obj.version === 'number' && obj.version > 1) {
    return { ok: false, stages: [], readOnly: true, error: 'Saved stages use a newer format.' };
  }
  const rawStages = Array.isArray(obj.stages) ? obj.stages : [];
  const stages: MyStageEntry[] = [];
  let droppedAny = false;
  for (const item of rawStages) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) { droppedAny = true; continue; }
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== 'string' || !rec.id.trim()) { droppedAny = true; continue; }
    let validRecipe: EasyRecipe;
    try {
      validRecipe = parseEasyRecipe(rec.recipe);
    } catch {
      droppedAny = true;
      continue;
    }
    const cleanName = sanitizeEasyName(typeof rec.name === 'string' ? rec.name : '') || defaultStageName(stages);
    const savedAt = typeof rec.savedAt === 'number' && Number.isFinite(rec.savedAt) ? rec.savedAt : 0;
    const starred = rec.starred === true;
    if (stages.length >= MY_STAGES_MAX) {
      droppedAny = true;
      break;
    }
    stages.push({ id: rec.id, name: cleanName, recipe: validRecipe, savedAt, starred });
  }
  if (droppedAny) backupCorruptOnce(storage, raw);
  return { ok: true, stages: sortStages(stages), readOnly: false };
}

function writeStages(storage: Storage | null | undefined, next: MyStageEntry[], prev: MyStageEntry[]): MyStagesResult {
  if (!storage) {
    return { ok: false, stages: prev, error: "This browser won't let StageForge save here. Use Share to keep a link." };
  }
  try {
    storage.setItem(MY_STAGES_KEY, JSON.stringify({ version: 1, stages: next }));
    return { ok: true, stages: sortStages(next) };
  } catch {
    return { ok: false, stages: prev, error: "This browser won't let StageForge save here. Use Share to keep a link." };
  }
}

export function readMyStages(storage: Storage | null | undefined): MyStagesResult {
  const { ok, stages, error } = readInternal(storage);
  return { ok, stages, ...(error ? { error } : {}) };
}

export function addMyStage(
  storage: Storage | null | undefined,
  recipe: EasyRecipe,
  name?: string,
  now = Date.now(),
): MyStagesResult {
  const loaded = readInternal(storage);
  if (loaded.readOnly) {
    return {
      ok: false,
      stages: loaded.stages,
      error: loaded.error ?? "This browser won't let StageForge save here. Use Share to keep a link.",
    };
  }
  if (loaded.stages.length >= MY_STAGES_MAX) {
    return { ok: false, stages: loaded.stages, error: 'My stages is full. Remove one first.' };
  }
  let validRecipe: EasyRecipe;
  try {
    validRecipe = parseEasyRecipe(recipe);
  } catch {
    return { ok: false, stages: loaded.stages, error: 'Could not save this stage.' };
  }
  const cleanName = sanitizeEasyName(name ?? validRecipe.name) || defaultStageName(loaded.stages);
  let id = makeId();
  const ids = new Set(loaded.stages.map((s) => s.id));
  while (ids.has(id)) id = makeId();
  const entry: MyStageEntry = { id, name: cleanName, recipe: validRecipe, savedAt: now, starred: false };
  return writeStages(storage, [entry, ...loaded.stages], loaded.stages);
}

export function renameMyStage(storage: Storage | null | undefined, id: string, rawName: string): MyStagesResult {
  const loaded = readInternal(storage);
  if (loaded.readOnly) {
    return { ok: false, stages: loaded.stages, error: loaded.error };
  }
  const clean = sanitizeEasyName(rawName);
  if (!clean) return { ok: true, stages: loaded.stages };
  const next = loaded.stages.map((s) => (s.id === id ? { ...s, name: clean } : s));
  return writeStages(storage, next, loaded.stages);
}

export function starMyStage(storage: Storage | null | undefined, id: string, starred?: boolean): MyStagesResult {
  const loaded = readInternal(storage);
  if (loaded.readOnly) {
    return { ok: false, stages: loaded.stages, error: loaded.error };
  }
  const next = loaded.stages.map((s) => (s.id === id ? { ...s, starred: starred ?? !s.starred } : s));
  return writeStages(storage, next, loaded.stages);
}

export function removeMyStage(storage: Storage | null | undefined, id: string): MyStagesResult {
  const loaded = readInternal(storage);
  if (loaded.readOnly) {
    return { ok: false, stages: loaded.stages, error: loaded.error };
  }
  const next = loaded.stages.filter((s) => s.id !== id);
  return writeStages(storage, next, loaded.stages);
}
