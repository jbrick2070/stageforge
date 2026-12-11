import { STEAMBOAT_MODEL_IDS } from './crowdFilmCast';
import { CROWD_MAX_AUTHORED_OCCUPANTS, type CrowdModelId } from './crowdModels';

export const CROWD_CHARACTERS = {
  'button-up': 'Button-front shirt, short curls and beard',
  cargo: 'Short hair, crewneck and olive trousers',
  'cropped-jacket': 'Wavy bob, layered jacket and jeans',
  dastar: 'Dastar, beard and padded jacket',
  denim: 'Braid and denim jacket',
  flannel: 'Short-sleeved top, shorts and curved running blade',
  'grey-bob': 'Grey bob and crewneck',
  'head-wrap': 'Folded head wrap, plain top and jeans',
  'hearing-aid': 'White hair, hearing aid and padded jacket',
  hijab: 'Draped hijab, long sleeves and trousers',
  kippah: 'Kippah, short hair and casual separates',
  kurta: 'Kurta, long braid and trousers',
  sweater: 'Grey hair, glasses and crewneck',
  undercut: 'Side-swept hair and dark jacket',
  'wide-leg': 'Long straight hair, wide-leg trousers and sneakers',
  windbreaker: 'Short hair, glasses and dark padded jacket',
} as const;

export type CrowdCharacter = keyof typeof CROWD_CHARACTERS;
export type CrowdCharacterWeights = Record<CrowdCharacter, number>;
export const CROWD_CHARACTER_IDS = Object.keys(CROWD_CHARACTERS) as CrowdCharacter[];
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
  if (!weights || Object.keys(weights).length !== CROWD_CHARACTER_IDS.length ||
      !CROWD_CHARACTER_IDS.every(id => Object.hasOwn(weights, id) && boundedInteger(weights[id], 100)) ||
      !CROWD_CHARACTER_IDS.some(id => weights[id] > 0)) {
    throw new Error('Crowd character weights must each be from 0 to 100 and at least one must be positive.');
  }
}

export function weightedCrowdCharacter(weights: CrowdCharacterWeights, draw: number) {
  let remaining = draw * CROWD_CHARACTER_IDS.reduce((sum, id) => sum + weights[id], 0);
  for (const id of CROWD_CHARACTER_IDS) {
    if (remaining < weights[id]) return id;
    remaining -= weights[id];
  }
  throw new Error('Crowd character selection needs a positive weight and a draw below one.');
}
