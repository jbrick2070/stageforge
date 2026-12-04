import { parseRigJson } from './rigImport';
import { makeShowFile, parseDesignContent, type DesignContent } from './showFile';
import { INITIAL_SHOW_STATE } from './presets';
import { layoutObjects } from './studioGeometry';
import { fixtureUnitOverrideLevel } from './fixturePlacement';

export const SAVED_DESIGN_KEY = 'stageforge.design.v1';
const FORMAT = 'stageforge-local-design';
const VERSION = 6;
const MAX_STORAGE_LENGTH = 64 * 1024 * 1024;

export interface SavedDesignRecord {
  current: DesignContent;
  previous?: DesignContent;
}

export type SavedDesignRead =
  | { status: 'ready'; record: SavedDesignRecord }
  | { status: 'missing' | 'corrupt' | 'newer' | 'inaccessible' };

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
    if ((![1, 2, 3, 4, 5, VERSION].includes(value.version)) ||
        Object.keys(value).some(key => !['format', 'version', 'current', 'previous'].includes(key))) {
      return { status: 'corrupt' };
    }
    const schemaVersion = value.version >= 6 ? 21 : value.version >= 5 ? 20 : value.version >= 4 ? 19 : 18;
    const compatibility = { schemaVersion, unitOverrideLevel: Math.min(value.version - 1, 2) } as const;
    const current = parseDesignContent(value.current, compatibility);
    const previous = value.previous === undefined ? undefined : parseDesignContent(value.previous, compatibility);
    return { status: 'ready', record: { current, previous } };
  } catch {
    return { status: 'corrupt' };
  }
}

export function writeSavedDesign(record: SavedDesignRecord, storage?: Pick<Storage, 'setItem'>) {
  const versionFor = (design: DesignContent) =>
    design.stage?.layout?.models?.length ? 6
      : design.stage?.organization ? 5
      : layoutObjects(design.stage?.layout).some(item => item.id !== undefined) ? 4
      : 1 + fixtureUnitOverrideLevel(design.rig);
  const version = Math.max(versionFor(record.current), record.previous ? versionFor(record.previous) : 1);
  const json = JSON.stringify({ format: FORMAT, version, ...record });
  if (json.length > MAX_STORAGE_LENGTH) throw new Error('The local design is too large. Save Show JSON or a Show Bundle.');
  if (readSavedDesign({ getItem: () => json }).status !== 'ready') throw new Error('The local design is not valid for recovery.');
  (storage ?? localStorage).setItem(SAVED_DESIGN_KEY, json);
}

export function makeDesignRecoveryShow({ rig, stage, crowd }: DesignContent) {
  return makeShowFile(rig, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, stage, undefined, crowd);
}
