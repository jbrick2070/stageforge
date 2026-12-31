import React, { useLayoutEffect, useRef, useState } from 'react';
import { easyPieceSpace, type EasyRecipe } from '../data/easyBuild';
import { proposeMirrorWing } from '../data/easyMirrorWing';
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
  pieceRevision: number;
  layoutKey: string;
  onSelect: (id: number | null) => void;
  onApply: (next: EasyRecipe) => boolean;
  onApplyMirror: (id: number, pieces: NonNullable<EasyRecipe['pieces']>) => boolean;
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

function revealInTray(target: HTMLElement) {
  for (let parent = target.parentElement; parent; parent = parent.parentElement) {
    if (!parent.matches('.easy-build-tray, .easy-sheet-content, .easy-sheet-body')) continue;
    if (getComputedStyle(parent).overflowY !== 'auto' || parent.scrollHeight <= parent.clientHeight) continue;
    const box = target.getBoundingClientRect();
    const area = parent.getBoundingClientRect();
    const top = area.top + parent.clientTop + 3;
    const bottom = area.top + parent.clientTop + parent.clientHeight - 3;
    if (box.bottom > bottom) parent.scrollTop += box.bottom - bottom;
    else if (box.top < top) parent.scrollTop += box.top - top;
    return;
  }
}

const EasyPiecesTray: React.FC<EasyPiecesTrayProps> = ({
  recipe,
  mirror,
  selectedId,
  pieceRevision,
  layoutKey,
  onSelect,
  onApply,
  onApplyMirror,
  onStatus,
  onPieceAddPointerDown,
  wasPieceDragged,
  phone,
}) => {
  const pieces = recipe.pieces ?? [];
  const full = pieces.length >= EASY_PIECE_MAX;
  const sceneryCount = pieces.filter((p) => SCENERY_KINDS.some((s) => s.kind === p[1])).length;
  const sceneryFull = sceneryCount >= EASY_SCENERY_MAX;
  const selection = useRef({ id: selectedId, revision: pieceRevision });
  if (selection.current.id !== selectedId || selection.current.revision !== pieceRevision) {
    selection.current = { id: selectedId, revision: pieceRevision };
  }
  const pointerPress = useRef<typeof selection.current | null>(null);
  const keyPress = useRef<typeof selection.current | null>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const trayRef = useRef<HTMLDivElement>(null);
  const focusTransfer = useRef<{ source: number; result: number; revision: number | null; before: string } | null>(null);
  const [refusal, setRefusal] = useState<{ selection: typeof selection.current; text: string } | null>(null);
  const activeRefusal = refusal?.selection === selection.current ? refusal : null;
  const selectedWing = pieces.some((p) => p[0] === selectedId && p[1] === 'w');

  useLayoutEffect(() => {
    const transfer = focusTransfer.current;
    if (transfer && transfer.revision === null && selectedId === transfer.result) return;
    if (actionRef.current && !wasPieceDragged?.()) revealInTray(actionRef.current);
  }, [selectedId, selectedWing, wasPieceDragged]);

  useLayoutEffect(() => {
    const transfer = focusTransfer.current;
    if (!transfer) return;
    if (transfer.revision === null && selectedId === transfer.result) {
      transfer.revision = pieceRevision;
      const row = trayRef.current?.querySelector<HTMLButtonElement>(`[data-testid="easy-piece-row-${transfer.result}"]`);
      row?.focus({ preventScroll: true });
      if (row && document.activeElement === row) revealInTray(row);
      else focusTransfer.current = null;
      return;
    }
    if (selectedId === transfer.result && transfer.revision === pieceRevision) return;
    focusTransfer.current = null;
    // Both keyboard and toolbar Undo restore the exact layout that preceded the mirror.
    if (transfer.revision !== null && pieceRevision === transfer.revision + 1 && layoutKey === transfer.before
      && document.activeElement === document.body
      && !trayRef.current?.querySelector(`[data-testid="easy-piece-row-${transfer.result}"]`)) {
      const row = trayRef.current?.querySelector<HTMLButtonElement>(`[data-testid="easy-piece-row-${transfer.source}"]`);
      row?.focus({ preventScroll: true });
      if (row) revealInTray(row);
    }
  }, [selectedId, pieceRevision, layoutKey]);

  useLayoutEffect(() => {
    if (activeRefusal && feedbackRef.current) revealInTray(feedbackRef.current);
  }, [activeRefusal]);

  const handleMirror = (id: number, detail: number) => {
    const press = detail > 0 ? pointerPress : keyPress;
    const started = press.current;
    press.current = null;
    if ((started && started !== selection.current) || id !== selectedId || wasPieceDragged?.()) return;
    const proposal = proposeMirrorWing(pieces, id, easyPieceSpace(recipe));
    if (!proposal.ok) {
      setRefusal({ selection: selection.current, text: proposal.reason });
      onStatus(proposal.reason);
      return;
    }
    if (onApplyMirror(id, proposal.pieces)) {
      focusTransfer.current = { source: id, result: proposal.primaryId, revision: null, before: layoutKey };
      setRefusal(null);
      onSelect(proposal.primaryId);
      onStatus('Wing mirrored.');
    }
  };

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
      if (focusTransfer.current?.result === id) focusTransfer.current = null;
      if (selectedId === id) onSelect(null);
      onStatus('Removed.');
    }
  };

  const seenByKind = new Map<EasyPieceKind, number>();
  const rows = pieces.map((tuple) => {
    const [id, kind] = tuple;
    const n = (seenByKind.get(kind) ?? 0) + 1;
    seenByKind.set(kind, n);
    return { id, kind, label: `${LABEL_BY_KIND.get(kind) ?? kind} ${n}` };
  });

  return (
    <div ref={trayRef} className={phone ? 'easy-pieces-tray easy-pieces-tray--phone' : 'easy-pieces-tray'}>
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
                onKeyDown={(event) => {
                  if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
                }}
                onBlur={(event) => {
                  if (event.relatedTarget && focusTransfer.current?.result === row.id) focusTransfer.current = null;
                }}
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
              {row.kind === 'w' && selectedId === row.id && (
                <>
                  <button
                    ref={actionRef}
                    type="button"
                    data-testid="easy-piece-mirror-wing"
                    className="easy-piece-row-btn easy-piece-mirror-btn"
                    onPointerDown={() => { pointerPress.current = selection.current; }}
                    onPointerCancel={() => { pointerPress.current = null; }}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return;
                      if (event.repeat) event.preventDefault();
                      else keyPress.current = selection.current;
                    }}
                    onBlur={() => { keyPress.current = null; }}
                    onClick={(event) => handleMirror(row.id, event.detail)}
                  >
                    Mirror wing with scenery
                  </button>
                  {activeRefusal && (
                    <p ref={feedbackRef} className="easy-piece-mirror-refusal" data-testid="easy-piece-mirror-refusal">
                      {activeRefusal.text}
                    </p>
                  )}
                </>
              )}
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
