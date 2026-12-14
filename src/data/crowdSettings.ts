import { STEAMBOAT_MODEL_IDS } from './crowdFilmCast';
import { CROWD_MAX_AUTHORED_OCCUPANTS, type CrowdModelId } from './crowdModels';

import {
  CROWD_CHARACTER_IDS, LEGACY_CROWD_CHARACTER_IDS, type CrowdCharacter,
} from './crowdCharacterIds';

export type CrowdCharacterWeights = Record<(typeof LEGACY_CROWD_CHARACTER_IDS)[number], number> &
  Partial<Record<CrowdCharacter, number>>;

export function hasAdditionalCrowdCharacters(settings?: CrowdSettings): boolean {
  return !!settings && Object.keys(settings.characterWeights).length > LEGACY_CROWD_CHARACTER_IDS.length;
}

// The shipped mascot suits have a relaxed standing GLB for each of these model IDs.
export const CROWD_COSTUME_MODELS = ([
  'stageforge-alien-v1', 'stageforge-fox-v1', 'stageforge-moth-v1', 'stageforge-robot-v1',
  'stageforge-ticket-taker-v1', ...STEAMBOAT_MODEL_IDS,
] satisfies CrowdModelId[]).sort();

export interface CrowdSettings {
  totalCount: number;
  seatedPercent: number;
  phonePercent: number;
  costumePercent: number;
  characterWeights: CrowdCharacterWeights;
}

export function worldwideCrowdWeights(): CrowdCharacterWeights {
  return Object.fromEntries(CROWD_CHARACTER_IDS.map(id => [id, 1])) as CrowdCharacterWeights;
}

export function validateCrowdSettings(settings: CrowdSettings) {
  const boundedInteger = (value: unknown, max: number) => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= max;
  if (!boundedInteger(settings.totalCount, CROWD_MAX_AUTHORED_OCCUPANTS)) {
    throw new Error(`Crowd total count must be an integer from 0 to ${CROWD_MAX_AUTHORED_OCCUPANTS}.`);
  }
  const shares = [settings.seatedPercent, settings.phonePercent, settings.costumePercent];
  if (!shares.every(share => boundedInteger(share, 100)) || shares.reduce((sum, share) => sum + share, 0) > 100) {
    throw new Error('Crowd shares must be whole percentages with a combined maximum of 100%.');
  }
  const weights = settings.characterWeights;
  if (!weights || !LEGACY_CROWD_CHARACTER_IDS.every(id => Object.hasOwn(weights, id)) ||
      Object.entries(weights).some(([id, weight]) => !CROWD_CHARACTER_IDS.includes(id as CrowdCharacter) || !boundedInteger(weight, 100)) ||
      !Object.values(weights).some(weight => weight > 0)) {
    throw new Error('Crowd character weights must each be from 0 to 100 and at least one must be positive.');
  }
}

export function crowdCharacterPicker(weights: CrowdCharacterWeights) {
  let total = 0;
  const weighted = CROWD_CHARACTER_IDS.flatMap(id => {
    const weight = weights[id] ?? 0;
    if (!weight) return [];
    total += weight;
    return [{ id, upper: total }];
  });
  return (draw: number) => {
    const selected = weighted.find(({ upper }) => draw * total < upper);
    if (!selected) throw new Error('Crowd character selection needs a positive weight and a draw below one.');
    return selected.id;
  };
}
