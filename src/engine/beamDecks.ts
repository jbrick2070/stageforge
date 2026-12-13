import { Vector4 } from 'three';
import { getPlatforms } from '../data/stageDesign';
import type { RigConfig } from '../types/show';

export function selectBeamDecks(rig: RigConfig, xrShow: boolean) {
  const decks = getPlatforms(rig).filter(deck => deck.height > 0.05)
    .sort((a, b) => b.width * b.depth - a.width * a.depth)
    .slice(0, xrShow ? 2 : 6);
  return {
    uDeckRects: { value: decks.map(({ x, z, width, depth }) =>
      new Vector4(x - width / 2, z - depth / 2, x + width / 2, z + depth / 2)) },
    uDeckHeights: { value: new Float32Array(decks.map(deck => deck.height)) },
    uDeckTop: { value: Math.max(0, ...decks.map(deck => deck.height)) },
  };
}

export type BeamDeckUniforms = ReturnType<typeof selectBeamDecks>;
