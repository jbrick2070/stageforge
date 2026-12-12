import { parseRigJson } from './rigImport';
import {
  canonicalSavedDesignContent,
  ensureShowSchemas,
  makeShowFile,
  makeShowFileAsync,
  parseDesignContent,
  peekSavedDesignJsonSchemaVersions,
  savedDesignFormatSchemaVersion,
  ShowSchemaLoadError,
  ShowSchemaNotReadyError,
  showSchemasReady,
  versionForSavedDesign,
  type DesignContent,
} from './showFile';
import type { ShowSchemaVersion } from '../schemas/registry';
import { INITIAL_SHOW_STATE } from './showSeed';
import { cloneConcertOptics, isDefaultConcertOptics } from './concertOptics';

export const SAVED_DESIGN_KEY = 'stageforge.design.v1';
const FORMAT = 'stageforge-local-design';
const VERSION = 7;
const MAX_STORAGE_LENGTH = 64 * 1024 * 1024;

export interface SavedDesignRecord {
  current: DesignContent;
  previous?: DesignContent;
}

export type SavedDesignRead =
  | { status: 'ready'; record: SavedDesignRecord }
  | { status: 'missing' | 'corrupt' | 'newer' | 'inaccessible' };

export function peekSavedDesignSchemaVersions(storage?: Pick<Storage, 'getItem'>): ShowSchemaVersion[] {
  try {
    return peekSavedDesignJsonSchemaVersions((storage ?? localStorage).getItem(SAVED_DESIGN_KEY), MAX_STORAGE_LENGTH);
  } catch {
    return [];
  }
}

export function savedDesignRecordSchemaVersions(record: SavedDesignRecord): ShowSchemaVersion[] {
  const cleanCurrent = canonicalSavedDesignContent(record.current);
  const cleanPrevious = record.previous !== undefined ? canonicalSavedDesignContent(record.previous) : undefined;
  return [savedDesignFormatSchemaVersion(Math.max(versionForSavedDesign(cleanCurrent), cleanPrevious ? versionForSavedDesign(cleanPrevious) : 1))];
}

export function readSavedDesign(storage?: Pick<Storage, 'getItem'>): SavedDesignRead {
  let raw: string | null;
  try {
    raw = (storage ?? localStorage).getItem(SAVED_DESIGN_KEY);
  } catch {
    return { status: 'inaccessible' };
  }
  if (raw === null) return { status: 'missing' };
  if (raw.length > MAX_STORAGE_LENGTH) return { status: 'corrupt' };
  try {
    const value = JSON.parse(raw);
    if (value?.format !== FORMAT) {
      return { status: 'ready', record: { current: { rig: parseRigJson(raw) } } };
    }
    if (Number.isSafeInteger(value.version) && value.version > VERSION) return { status: 'newer' };
    if ((![1, 2, 3, 4, 5, 6, VERSION].includes(value.version)) ||
        Object.keys(value).some(key => !['format', 'version', 'current', 'previous'].includes(key))) {
      return { status: 'corrupt' };
    }
    const schemaVersion = savedDesignFormatSchemaVersion(value.version);
    const compatibility = { schemaVersion, unitOverrideLevel: Math.min(value.version - 1, 2) } as const;
    const current = parseDesignContent(value.current, compatibility);
    const previous = value.previous === undefined ? undefined : parseDesignContent(value.previous, compatibility);
    return { status: 'ready', record: { current, previous } };
  } catch (error) {
    if (error instanceof ShowSchemaNotReadyError || error instanceof ShowSchemaLoadError) {
      return { status: 'inaccessible' };
    }
    return { status: 'corrupt' };
  }
}

export function writeSavedDesign(record: SavedDesignRecord, storage?: Pick<Storage, 'setItem'>) {
  const cleanRecord: SavedDesignRecord = {
    current: canonicalSavedDesignContent(record.current),
    ...(record.previous !== undefined ? { previous: canonicalSavedDesignContent(record.previous) } : {}),
  };
  const version = Math.max(versionForSavedDesign(cleanRecord.current), cleanRecord.previous ? versionForSavedDesign(cleanRecord.previous) : 1);
  const schemaVersion = savedDesignFormatSchemaVersion(version);
  if (!showSchemasReady([schemaVersion])) throw new ShowSchemaNotReadyError(schemaVersion);
  const json = JSON.stringify({ format: FORMAT, version, ...cleanRecord });
  if (json.length > MAX_STORAGE_LENGTH) throw new Error('The local design is too large. Save Show JSON or a Show Bundle.');
  if (readSavedDesign({ getItem: () => json }).status !== 'ready') throw new Error('The local design is not valid for recovery.');
  (storage ?? localStorage).setItem(SAVED_DESIGN_KEY, json);
}

function recoveryLookFor(look: DesignContent['look']) {
  return look?.concertOptics && !isDefaultConcertOptics(look.concertOptics)
    ? { ...INITIAL_SHOW_STATE, concertOptics: cloneConcertOptics(look.concertOptics) }
    : INITIAL_SHOW_STATE;
}

export function makeDesignRecoveryShow({ rig, stage, crowd, look }: DesignContent) {
  return makeShowFile(rig, [], recoveryLookFor(look), null, undefined, undefined, undefined, stage, undefined, crowd);
}

export function makeDesignRecoveryShowAsync({ rig, stage, crowd, look }: DesignContent) {
  return makeShowFileAsync(rig, [], recoveryLookFor(look), null, undefined, undefined, undefined, stage, undefined, crowd);
}

export async function loadSavedDesignRecoveryShow() {
  await ensureShowSchemas(peekSavedDesignSchemaVersions());
  const saved = readSavedDesign();
  if (saved.status !== 'ready') throw new Error('No readable local design is available for recovery.');
  return makeDesignRecoveryShowAsync(saved.record.current);
}
