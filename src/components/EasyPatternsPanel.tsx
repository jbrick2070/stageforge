import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_CONCERT_OPTICS, type ConcertOptics } from '../data/concertOptics';
import type { CameraPreset, ShowState } from '../types/show';

export interface EasyPatternEntry {
  readonly slot: number;
  readonly name: string;
}

export const EASY_PATTERNS: readonly EasyPatternEntry[] = Object.freeze([
  Object.freeze({ slot: 0, name: 'Plain' }),
  Object.freeze({ slot: 5, name: 'Star' }),
  Object.freeze({ slot: 7, name: 'Rings' }),
  Object.freeze({ slot: 4, name: 'Window' }),
  Object.freeze({ slot: 11, name: 'Swirl' }),
  Object.freeze({ slot: 12, name: 'Sun rays' }),
  Object.freeze({ slot: 2, name: 'Dots' }),
  Object.freeze({ slot: 3, name: 'Blinds' }),
]);

interface EasyPatternsPanelProps {
  look: ShowState;
  hasMovingLights: boolean;
  onChangeOptics: (next: ConcertOptics) => void;
  onSelectCamera: (cam: CameraPreset) => void;
  onAddMovingLights: () => void;
  onClose: () => void;
  panelRef?: React.RefObject<HTMLDivElement | null>;
}

const PREVIEW_PX = 64;

const GoboDisc: React.FC<{ pixels: Uint8Array | null }> = ({ pixels }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !pixels) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(PREVIEW_PX, PREVIEW_PX);
    const data = img.data;
    const total = PREVIEW_PX * PREVIEW_PX;
    for (let i = 0; i < total; i++) {
      const v = pixels[i] ?? 0;
      const o = i * 4;
      data[o] = v;
      data[o + 1] = v;
      data[o + 2] = v;
      data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [pixels]);

  if (!pixels) {
    return <span className="easy-pattern-disc easy-pattern-disc--empty" aria-hidden="true" />;
  }
  return (
    <canvas
      ref={ref}
      width={PREVIEW_PX}
      height={PREVIEW_PX}
      className="easy-pattern-disc"
      aria-hidden="true"
    />
  );
};

export const EasyPatternsPanel: React.FC<EasyPatternsPanelProps> = ({
  look,
  hasMovingLights,
  onChangeOptics,
  onSelectCamera,
  onAddMovingLights,
  onClose,
  panelRef,
}) => {
  const activeSlot = look.concertOptics?.gobo.slot ?? 0;
  const [previews, setPreviews] = useState<ReadonlyMap<number, Uint8Array> | null>(null);

  useEffect(() => {
    let cancelled = false;
    void import('../engine/goboAtlas')
      .then(({ generateGoboLayerPixels }) => {
        if (cancelled) return;
        const map = new Map<number, Uint8Array>();
        for (const p of EASY_PATTERNS) {
          map.set(p.slot, generateGoboLayerPixels(p.slot, PREVIEW_PX));
        }
        setPreviews(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handlePick = (slot: number) => {
    if (slot === activeSlot) return;
    const base = look.concertOptics ?? DEFAULT_CONCERT_OPTICS;
    const next: ConcertOptics = {
      ...base,
      gobo: {
        ...base.gobo,
        slot,
      },
    };
    onChangeOptics(next);
  };

  const renderTile = (p: EasyPatternEntry) => (
    <button
      key={p.slot}
      type="button"
      data-testid={`easy-pattern-${p.slot}`}
      className="easy-mood-chip easy-pattern-chip"
      aria-pressed={activeSlot === p.slot}
      onClick={() => handlePick(p.slot)}
    >
      <GoboDisc pixels={previews?.get(p.slot) ?? null} />
      <span className="easy-mood-name">{p.name}</span>
    </button>
  );

  return (
    <div ref={panelRef} className="easy-ai-panel easy-patterns-panel" data-testid="easy-patterns-panel">
      <div className="easy-looks-head">
        <span className="easy-group-title" style={{ margin: 0 }}>Light patterns</span>
        <button type="button" className="easy-btn" style={{ minHeight: 40 }} onClick={onClose}>Close</button>
      </div>
      {hasMovingLights ? (
        <>
          <p className="easy-ai-note">
            Shapes your hanging moving lights throw on the stage floor. Lighting people call them gobos. Best seen from above.
          </p>
          <button
            type="button"
            data-testid="easy-pattern-above"
            className="easy-btn"
            style={{ minHeight: 40 }}
            onClick={() => onSelectCamera('overhead')}
          >
            See it from above
          </button>
          <div className="easy-mood-grid">
            {EASY_PATTERNS.map(renderTile)}
          </div>
        </>
      ) : (
        <>
          <button
            type="button"
            data-testid="easy-pattern-add"
            className="easy-btn easy-btn--hint"
            style={{ minHeight: 40 }}
            onClick={onAddMovingLights}
          >
            Patterns need moving lights: add some
          </button>
          {activeSlot > 0 && (
            <div className="easy-mood-grid">
              {renderTile(EASY_PATTERNS[0])}
            </div>
          )}
        </>
      )}
    </div>
  );
};
