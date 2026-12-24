import React from 'react';
import { easyPieceSpace, type EasyRecipe } from '../data/easyBuild';
import {
  addPiece,
  EASY_PIECE_KINDS,
  EASY_PIECE_MAX,
  EASY_SCENERY_MAX,
  removePiece,
  twinPiece,
  type EasyPieceKind,
} from '../data/easyPieces';

export interface EasyPiecesTrayProps {
  recipe: EasyRecipe;
  mirror: boolean;
  selectedId: number | null;
  onSelect: (id: number | null) => void;
  onApply: (next: EasyRecipe) => boolean;
  onStatus: (text: string) => void;
  onPieceAddPointerDown?: (e: React.PointerEvent<HTMLButtonElement>, kind: EasyPieceKind) => void;
  wasPieceDragged?: () => boolean;
  phone: boolean;
}

function PieceIcon({ kind }: { kind: EasyPieceKind }) {
  return (
    <svg viewBox="0 0 36 22" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      {kind === 'b' && <rect x="11" y="4" width="14" height="14" rx="1.5" />}
      {kind === 'w' && <rect x="4" y="6" width="28" height="10" rx="1.5" />}
      {kind === 'c' && <rect x="12" y="2" width="12" height="18" rx="1.5" />}
      {kind === 'r' && (
        <>
          <rect x="6" y="5" width="24" height="11" rx="1.5" />
          <path d="M6 13h24" />
        </>
      )}
      {kind === 'm' && (
        <>
          <rect x="11" y="3" width="14" height="14" rx="1.5" />
          <path d="M9 19h18" />
        </>
      )}
      {kind === 'a' && <path d="M6 19V11a12 12 0 0 1 24 0v8M11 19v-8a7 7 0 0 1 14 0v8" />}
      {kind === 's' && <path d="M18 3l2.6 5.4 5.9.8-4.3 4.1 1 5.9L18 16.4l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8Z" />}
      {kind === 't' && <path d="M18 19c-4-4 3-8-1-13M13 19c0-5 5-7 2-11M23 19c1-4-2-7 1-11" />}
    </svg>
  );
}

const DECK_KINDS = EASY_PIECE_KINDS.filter((k) => k.category === 'deck');
const SCENERY_KINDS = EASY_PIECE_KINDS.filter((k) => k.category === 'scenery');
const LABEL_BY_KIND = new Map(EASY_PIECE_KINDS.map((k) => [k.kind, k.label]));

const EasyPiecesTray: React.FC<EasyPiecesTrayProps> = ({
  recipe,
  mirror,
  selectedId,
  onSelect,
  onApply,
  onStatus,
  onPieceAddPointerDown,
  wasPieceDragged,
  phone,
}) => {
  const pieces = recipe.pieces ?? [];
  const full = pieces.length >= EASY_PIECE_MAX;
  const sceneryCount = pieces.filter((p) => SCENERY_KINDS.some((s) => s.kind === p[1])).length;
  const sceneryFull = sceneryCount >= EASY_SCENERY_MAX;

  const handleAdd = (kind: EasyPieceKind) => {
    if (wasPieceDragged?.()) return;
    const isScenery = SCENERY_KINDS.some((s) => s.kind === kind);
    if (full || (isScenery && sceneryFull)) return;
    const space = easyPieceSpace(recipe);
    const added = addPiece(pieces, kind, space);
    if (!added) {
      onStatus("There's no free spot for that piece. Try a wider stage.");
      return;
    }
    let nextPieces = added.pieces;
    if (mirror) {
      const mirrored = twinPiece(added.pieces, added.id, space);
      if (mirrored) nextPieces = mirrored.pieces;
    }
    if (onApply({ ...recipe, v: 2, pieces: nextPieces })) {
      onSelect(added.id);
      onStatus('Added. Drag it on the stage to move it.');
    }
  };

  const handleRemove = (id: number) => {
    const space = easyPieceSpace(recipe);
    const nextPieces = removePiece(pieces, id, space);
    if (!nextPieces) {
      onStatus('Something stands on it. Move that first.');
      return;
    }
    const nextRecipe: EasyRecipe = nextPieces.length
      ? { ...recipe, v: 2, pieces: nextPieces }
      : { ...recipe, pieces: undefined };
    if (onApply(nextRecipe)) {
      if (selectedId === id) onSelect(null);
      onStatus('Removed.');
    }
  };

  const seenByKind = new Map<EasyPieceKind, number>();
  const rows = pieces.map((tuple) => {
    const [id, kind] = tuple;
    const n = (seenByKind.get(kind) ?? 0) + 1;
    seenByKind.set(kind, n);
    return { id, label: `${LABEL_BY_KIND.get(kind) ?? kind} ${n}` };
  });

  return (
    <div className={phone ? 'easy-pieces-tray easy-pieces-tray--phone' : 'easy-pieces-tray'}>
      <div>
        <p className="easy-group-title">Decks</p>
        <div className="easy-piece-grid">
          {DECK_KINDS.map((spec) => (
            <button
              key={spec.kind}
              type="button"
              data-testid={`easy-piece-add-${spec.kind}`}
              className="easy-piece-add-btn"
              disabled={full}
              onPointerDown={(e) => onPieceAddPointerDown?.(e, spec.kind)}
              onClick={() => handleAdd(spec.kind)}
            >
              <PieceIcon kind={spec.kind} />
              <span>{spec.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="easy-group-title">Scenery</p>
        <div className="easy-piece-grid">
          {SCENERY_KINDS.map((spec) => (
            <button
              key={spec.kind}
              type="button"
              data-testid={`easy-piece-add-${spec.kind}`}
              className="easy-piece-add-btn"
              disabled={full || sceneryFull}
              onPointerDown={(e) => onPieceAddPointerDown?.(e, spec.kind)}
              onClick={() => handleAdd(spec.kind)}
            >
              <PieceIcon kind={spec.kind} />
              <span>{spec.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="easy-group-title">On your stage</p>
        <div className="easy-piece-rows">
          {rows.map((row) => (
            <div key={row.id} className="easy-piece-row">
              <button
                type="button"
                data-testid={`easy-piece-row-${row.id}`}
                aria-pressed={selectedId === row.id}
                className="easy-piece-row-btn"
                onClick={() => onSelect(selectedId === row.id ? null : row.id)}
              >
                {row.label}
              </button>
              <button
                type="button"
                data-testid={`easy-piece-remove-${row.id}`}
                aria-label={`Remove ${row.label}`}
                className="easy-part-remove"
                onClick={() => handleRemove(row.id)}
              >
                −
              </button>
            </div>
          ))}
        </div>
        <p data-testid="easy-piece-count" className="easy-piece-count">
          {full
            ? `${EASY_PIECE_MAX} of ${EASY_PIECE_MAX} pieces. Remove one to add another.`
            : sceneryFull
              ? `${pieces.length} of ${EASY_PIECE_MAX} pieces (${EASY_SCENERY_MAX} of ${EASY_SCENERY_MAX} scenery).`
              : `${pieces.length} of ${EASY_PIECE_MAX} pieces`}
        </p>
      </div>
    </div>
  );
};

export default EasyPiecesTray;
