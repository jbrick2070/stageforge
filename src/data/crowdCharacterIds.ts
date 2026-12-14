// Released v16–v24 shows require these keys in this selection order.
export const LEGACY_CROWD_CHARACTER_IDS = [
  'button-up', 'cargo', 'cropped-jacket', 'dastar', 'denim',
  'flannel', 'grey-bob', 'head-wrap', 'hearing-aid', 'hijab',
  'kippah', 'kurta', 'sweater', 'undercut', 'wide-leg',
  'windbreaker',
] as const;

export const ADDITIONAL_CROWD_CHARACTER_IDS = [
  'f-bird-flamingo', 'f-bird-toucan', 'f-dino-green', 'f-dino-purple',
  'f-mushroom-blue', 'f-mushroom-red', 'f-wig-dad', 'f-wig-mid',
  'f-wig-short', 'f-wig-tall', 'f-wig-tall-woman', 'grey-bob-2',
  'head-wrap-2', 'mime-short', 'mime-stout', 'mime-tall',
  'p-cactus', 'p-monstera', 'p-sunflower', 'v-cream',
  'v-drama', 'v-hearts', 'v-sax', 'v-tank',
  'v-vamp', 'wide-leg-2',
] as const;

export const CROWD_CHARACTER_IDS = [...LEGACY_CROWD_CHARACTER_IDS, ...ADDITIONAL_CROWD_CHARACTER_IDS] as const;
export type CrowdCharacter = (typeof CROWD_CHARACTER_IDS)[number];
