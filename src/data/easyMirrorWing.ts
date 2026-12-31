import {
  carryPiece,
  findMirrorTwin,
  PIECE_PLACEMENT_REASON,
  proposePiecePlacement,
  type EasyPieceTuple,
  type PieceSpace,
} from './easyPieces';

type MirrorWingProposal =
  | { ok: true; pieces: EasyPieceTuple[]; changed: EasyPieceTuple[]; primaryId: number }
  | { ok: false; reason: string };

const CENTER_REASON = 'Move the wing away from the center';

export function proposeMirrorWing(
  pieces: readonly EasyPieceTuple[],
  sourceId: number,
  space: PieceSpace,
): MirrorWingProposal {
  const wing = pieces.find((piece) => piece[0] === sourceId && piece[1] === 'w');
  if (!wing) return { ok: false, reason: 'Select a wing to mirror' };
  if (Math.abs(wing[2]) <= 25) return { ok: false, reason: CENTER_REASON };
  if (findMirrorTwin(pieces, sourceId)) return { ok: false, reason: 'This wing already has a mirror twin' };

  const usedIds = new Set(pieces.map((piece) => piece[0]));
  let id = 1;
  const changed = carryPiece(pieces, sourceId, wing[2] / 100, wing[3] / 100).map((piece): EasyPieceTuple => {
    while (usedIds.has(id)) id++;
    const next = [...piece] as EasyPieceTuple;
    next[0] = id++;
    next[2] = -piece[2] || 0;
    if (piece[0] !== sourceId) next[5] = ((360 - piece[5]) % 360 + 360) % 360;
    return next;
  });
  const primaryId = changed[0][0];
  const proposal = proposePiecePlacement(pieces, space, { type: 'add', primaryId, changed });
  if (proposal.ok) return { ...proposal, primaryId };
  if (proposal.code === 'deck-overlap' && proposal.id === primaryId && Math.abs(wing[2]) < wing[4] / 2) {
    return { ok: false, reason: CENTER_REASON };
  }
  return { ok: false, reason: PIECE_PLACEMENT_REASON[proposal.code] };
}
