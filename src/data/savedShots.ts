import {
  promoteLocalShotToShowShot,
  type ShowCameraShot,
} from './cameraShotTypes';
import type { RigConfig } from '../types/show';
import { isSignalTower } from './signalTower';

export const SAVED_SHOTS_STORAGE_KEY = 'stageforge.shots.v1';
export const MAX_SAVED_SHOTS = 12;
export const MAX_SAVED_SHOT_DOCUMENTS = 16;
export const MAX_SAVED_SHOT_NAME_LEN = 48;
export const MIN_SHOT_FOV = 15;
export const MAX_SHOT_FOV = 110;
export const DEFAULT_SHOT_FOV = 52;
export const MIN_SHOT_ZOOM = 0.05;
export const MAX_SHOT_ZOOM = 20;

export type ShotProjection = 'perspective' | 'orthographic';
export type ShotViewMode = 'perspective' | 'ortho-top' | 'ortho-front' | 'ortho-side';

export interface SavedShot {
  readonly id: string;
  readonly name: string;
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fov: number;
  readonly projection: ShotProjection;
  readonly viewMode: ShotViewMode;
  readonly zoom: number;
  readonly createdAt: number;
}

export interface PersistedSavedShotsStore {
  readonly version: 1;
  readonly byDocument: Readonly<Record<string, readonly SavedShot[]>>;
}

function isFiniteVec3(v: unknown): v is [number, number, number] {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    typeof v[0] === 'number' && Number.isFinite(v[0]) &&
    typeof v[1] === 'number' && Number.isFinite(v[1]) &&
    typeof v[2] === 'number' && Number.isFinite(v[2])
  );
}

function sanitizeName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().replace(/\s+/g, ' ').slice(0, MAX_SAVED_SHOT_NAME_LEN);
  return trimmed.length > 0 ? trimmed : fallback;
}

function clampFov(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_SHOT_FOV;
  return Math.max(MIN_SHOT_FOV, Math.min(MAX_SHOT_FOV, Math.round(raw * 10) / 10));
}

function clampZoom(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return 1;
  return Math.max(MIN_SHOT_ZOOM, Math.min(MAX_SHOT_ZOOM, Math.round(raw * 1000) / 1000));
}

function sanitizeViewMode(raw: unknown, projection: ShotProjection): ShotViewMode {
  if (raw === 'ortho-top' || raw === 'ortho-front' || raw === 'ortho-side') return raw;
  if (raw === 'perspective') return 'perspective';
  return projection === 'orthographic' ? 'ortho-top' : 'perspective';
}

function sanitizeShot(raw: unknown, index: number): SavedShot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (!isFiniteVec3(obj.position) || !isFiniteVec3(obj.target)) return null;
  const id = typeof obj.id === 'string' && obj.id.trim().length > 0 && obj.id.length <= 64
    ? obj.id.trim()
    : `shot-${index + 1}`;
  const rawProjection: ShotProjection = obj.projection === 'orthographic' ? 'orthographic' : 'perspective';
  const viewMode = sanitizeViewMode(obj.viewMode, rawProjection);
  const projection: ShotProjection = viewMode === 'perspective' ? 'perspective' : 'orthographic';
  const createdAt = typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) && obj.createdAt >= 0
    ? Math.floor(obj.createdAt)
    : 0;
  return {
    id,
    name: sanitizeName(obj.name, `Shot ${index + 1}`),
    position: [obj.position[0], obj.position[1], obj.position[2]],
    target: [obj.target[0], obj.target[1], obj.target[2]],
    fov: clampFov(obj.fov),
    projection,
    viewMode,
    zoom: clampZoom(obj.zoom),
    createdAt,
  };
}

export function parseSavedShotsStore(raw: unknown): PersistedSavedShotsStore {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { version: 1, byDocument: {} };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1 || !obj.byDocument || typeof obj.byDocument !== 'object' || Array.isArray(obj.byDocument)) {
    return { version: 1, byDocument: {} };
  }
  const src = obj.byDocument as Record<string, unknown>;
  const byDocument: Record<string, SavedShot[]> = {};
  const docKeys = Object.keys(src).slice(0, MAX_SAVED_SHOT_DOCUMENTS);
  for (const docId of docKeys) {
    if (!docId || docId.length > 128) continue;
    const list = src[docId];
    if (!Array.isArray(list)) continue;
    const seen = new Set<string>();
    const clean: SavedShot[] = [];
    for (let i = 0; i < list.length && clean.length < MAX_SAVED_SHOTS; i++) {
      const shot = sanitizeShot(list[i], i);
      if (!shot || seen.has(shot.id)) continue;
      seen.add(shot.id);
      clean.push(shot);
    }
    if (clean.length > 0) {
      byDocument[docId] = clean;
    }
  }
  return { version: 1, byDocument };
}

export type SavedShotsReadState = 'ok' | 'missing' | 'unreadable' | 'malformed' | 'unavailable';

export interface SavedShotsReadResult {
  readonly state: SavedShotsReadState;
  readonly store: PersistedSavedShotsStore;
  /** Raw stored text, kept only for `malformed` so a deliberate rewrite can back it up first. */
  readonly raw: string | null;
}

export type SavedShotsPersistResult =
  | { readonly ok: true }
  | {
    readonly ok: false;
    readonly reason: 'invalid-document' | 'unavailable' | 'unreadable' | 'write-failed';
    readonly error: string;
  };

const MAX_STORE_TEXT_LENGTH = 131_072;
const EMPTY_STORE: PersistedSavedShotsStore = { version: 1, byDocument: {} };
export const SAVED_SHOTS_CORRUPT_BACKUP_KEY = `${SAVED_SHOTS_STORAGE_KEY}.corrupt`;

function resolveStorage<T>(storage: T | null | undefined): T | null {
  if (storage !== undefined) return storage;
  return typeof localStorage !== 'undefined' ? (localStorage as unknown as T) : null;
}

/** Distinguishes a missing store from an unreadable or malformed one so callers never treat a failed read as empty. */
export function readSavedShotsStore(storage?: Pick<Storage, 'getItem'> | null): SavedShotsReadResult {
  const store = resolveStorage(storage);
  if (!store) return { state: 'unavailable', store: EMPTY_STORE, raw: null };
  let raw: string | null;
  try {
    raw = store.getItem(SAVED_SHOTS_STORAGE_KEY);
  } catch {
    return { state: 'unreadable', store: EMPTY_STORE, raw: null };
  }
  if (raw === null || raw === undefined || raw === '') return { state: 'missing', store: EMPTY_STORE, raw: null };
  if (typeof raw !== 'string' || raw.length > MAX_STORE_TEXT_LENGTH) {
    return { state: 'malformed', store: EMPTY_STORE, raw: typeof raw === 'string' ? raw : null };
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { state: 'malformed', store: EMPTY_STORE, raw };
  }
  const obj = json as Record<string, unknown> | null;
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || obj.version !== 1
    || !obj.byDocument || typeof obj.byDocument !== 'object' || Array.isArray(obj.byDocument)) {
    return { state: 'malformed', store: EMPTY_STORE, raw };
  }
  return { state: 'ok', store: parseSavedShotsStore(json), raw };
}

export function loadSavedShots(
  documentId: string,
  storage?: Pick<Storage, 'getItem'> | null,
): SavedShot[] {
  if (!documentId) return [];
  const { store } = readSavedShotsStore(storage);
  const existing = store.byDocument[documentId];
  return existing ? existing.map((s) => ({ ...s, position: [...s.position], target: [...s.target] })) : [];
}

/**
 * The single result-aware persistence path for add, rename and delete. It refuses to rewrite the
 * whole store after a failed read (which would erase every other show's shots). Malformed data is
 * backed up under a `.corrupt` key before it is replaced.
 */
export function persistSavedShots(
  documentId: string,
  shots: readonly SavedShot[],
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): SavedShotsPersistResult {
  if (!documentId) {
    return { ok: false, reason: 'invalid-document', error: 'No show is open, so camera shots cannot be saved.' };
  }
  const store = resolveStorage(storage);
  if (!store) {
    return { ok: false, reason: 'unavailable', error: 'Browser storage is unavailable, so camera shots cannot be saved.' };
  }
  const prev = readSavedShotsStore(store);
  if (prev.state === 'unreadable') {
    return {
      ok: false,
      reason: 'unreadable',
      error: 'Saved camera shots could not be read, so nothing was changed to protect other shows. Try again.',
    };
  }
  try {
    if (prev.state === 'malformed' && prev.raw !== null) {
      try { store.setItem(SAVED_SHOTS_CORRUPT_BACKUP_KEY, prev.raw.slice(0, MAX_STORE_TEXT_LENGTH)); } catch { /* best effort */ }
    }
    const nextByDoc: Record<string, SavedShot[]> = {};
    // Keep existing other documents, newest last, capped to MAX_SAVED_SHOT_DOCUMENTS - 1.
    const otherEntries = Object.entries(prev.store.byDocument)
      .filter(([key]) => key !== documentId)
      .slice(-(MAX_SAVED_SHOT_DOCUMENTS - 1));
    for (const [key, list] of otherEntries) {
      nextByDoc[key] = list.slice(0, MAX_SAVED_SHOTS).map((s) => ({ ...s }));
    }
    const clean = shots
      .slice(0, MAX_SAVED_SHOTS)
      .map((s, idx) => sanitizeShot(s, idx))
      .filter((s): s is SavedShot => s !== null);
    if (clean.length > 0) {
      nextByDoc[documentId] = clean;
    }
    store.setItem(SAVED_SHOTS_STORAGE_KEY, JSON.stringify({ version: 1, byDocument: nextByDoc }));
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: 'write-failed',
      error: 'Camera shots could not be saved (browser storage is full or blocked). Your change was not kept.',
    };
  }
}

export function saveSavedShots(
  documentId: string,
  shots: readonly SavedShot[],
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): boolean {
  return persistSavedShots(documentId, shots, storage).ok;
}

export function addSavedShot(
  shots: readonly SavedShot[],
  input: {
    readonly name?: string;
    readonly position: readonly [number, number, number];
    readonly target: readonly [number, number, number];
    readonly fov: number;
    readonly projection: ShotProjection;
    readonly viewMode?: ShotViewMode;
    readonly zoom?: number;
  },
  nowMs = Date.now(),
): { readonly ok: true; readonly shots: SavedShot[]; readonly added: SavedShot } | { readonly ok: false; readonly error: string } {
  if (shots.length >= MAX_SAVED_SHOTS) {
    return {
      ok: false,
      error: `Up to ${MAX_SAVED_SHOTS} saved camera shots are supported per show. Delete one to add another.`,
    };
  }
  if (!isFiniteVec3(input.position) || !isFiniteVec3(input.target)) {
    return { ok: false, error: 'Current camera pose has non-finite coordinates.' };
  }
  const existingIds = new Set(shots.map((s) => s.id));
  let suffix = shots.length + 1;
  let id = `shot-${nowMs}-${suffix}`;
  while (existingIds.has(id)) {
    suffix++;
    id = `shot-${nowMs}-${suffix}`;
  }
  const viewMode = sanitizeViewMode(input.viewMode, input.projection);
  const projection: ShotProjection = viewMode === 'perspective' ? 'perspective' : 'orthographic';
  const added: SavedShot = {
    id,
    name: sanitizeName(input.name, `Shot ${shots.length + 1}`),
    position: [input.position[0], input.position[1], input.position[2]],
    target: [input.target[0], input.target[1], input.target[2]],
    fov: clampFov(input.fov),
    projection,
    viewMode,
    zoom: clampZoom(input.zoom),
    createdAt: Math.max(0, Math.floor(nowMs)),
  };
  return { ok: true, shots: [...shots, added], added };
}

export function renameSavedShot(
  shots: readonly SavedShot[],
  id: string,
  nextName: string,
): SavedShot[] {
  return shots.map((shot) => (
    shot.id === id
      ? { ...shot, name: sanitizeName(nextName, shot.name) }
      : shot
  ));
}

export function deleteSavedShot(
  shots: readonly SavedShot[],
  id: string,
): SavedShot[] {
  return shots.filter((shot) => shot.id !== id);
}

/**
 * Copy saved shots from `fromDocumentId` to `toDocumentId` when a show is renamed or its venue
 * changes in-place so existing shots stay attached across save/reopen without mutating v1..v22 schemas.
 */
export function migrateSavedShotsDocumentKey(
  fromDocumentId: string,
  toDocumentId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): boolean {
  if (!fromDocumentId || !toDocumentId || fromDocumentId === toDocumentId) return false;
  const existing = loadSavedShots(fromDocumentId, storage);
  if (existing.length === 0) return false;
  const target = loadSavedShots(toDocumentId, storage);
  if (target.length > 0) return false;
  return saveSavedShots(toDocumentId, existing, storage);
}

/** Wave E3 (EL9): One-click promote hook from a local D4 SavedShot into show-embedded v23 `cameraShots[]`. */
export function promoteSavedShotToShow(
  existingShowShots: readonly ShowCameraShot[],
  shot: SavedShot,
) {
  return promoteLocalShotToShowShot(existingShowShots, {
    name: shot.name,
    position: shot.position,
    target: shot.target,
    fov: shot.fov,
    zoom: shot.zoom,
    projection: shot.projection,
  });
}

/**
 * Stable per-show Saved Camera Shots key derived from the active rig, so history that restores a rig also
 * restores the key the Capture modal reads (QA S2). Concert acts override it at the call site.
 */
export function deriveShowShotDocumentId(rig: RigConfig): string {
  if (isSignalTower(rig)) return 'workspace:signal-tower';
  const signature = `${rig.venue}|${rig.name.trim().toLowerCase() || 'untitled'}`;
  let hash = 2166136261;
  for (let i = 0; i < signature.length; i++) {
    hash ^= signature.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `show:${rig.venue}:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}
