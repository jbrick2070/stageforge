import {
  ensureShowSchemas,
  makeShowFile,
  makeShowFileAsync,
  peekSavedDesignSchemaVersions,
  readSavedDesign,
  SAVED_DESIGN_KEY,
  savedDesignRecordSchemaVersions,
  writeSavedDesign,
  type DesignContent,
  type SavedDesignRead,
  type SavedDesignRecord,
} from './showFile';
import { INITIAL_SHOW_STATE } from './showSeed';
import { cloneConcertOptics, isDefaultConcertOptics } from './concertOptics';

export {
  peekSavedDesignSchemaVersions,
  readSavedDesign,
  SAVED_DESIGN_KEY,
  savedDesignRecordSchemaVersions,
  writeSavedDesign,
  type SavedDesignRead,
  type SavedDesignRecord,
};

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
