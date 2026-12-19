import { useEffect, useMemo, useRef, useState } from 'react';
import type { NativeStage } from '../data/showFile';
import {
  createMappingTestCardCanvas,
  createPreviewRedrawGate,
  renderMappedProjectorOutput,
} from '../engine/avVideoMapping';

export interface AvOutputPreviewModalProps {
  stage?: NativeStage;
  initialProjectorId?: string;
  initialMappingId?: string;
  getPreviewSource: (mappingId: string) => CanvasImageSource | null;
  getMasterLevel: () => number;
  onToggleBlackout?: () => void;
  blackoutKey?: 'SPACE' | 'K';
  onClose: () => void;
}

export function AvOutputPreviewModal({
  stage,
  initialProjectorId,
  initialMappingId,
  getPreviewSource,
  getMasterLevel,
  onToggleBlackout,
  blackoutKey = 'SPACE',
  onClose,
}: AvOutputPreviewModalProps) {
  const projectors = stage?.av?.projectors ?? [];
  const mappings = stage?.av?.videoMappings ?? [];

  const [selectedProjectorId, setSelectedProjectorId] = useState<string>(() => {
    if (initialProjectorId && projectors.some((p) => p.id === initialProjectorId)) return initialProjectorId;
    return projectors[0]?.id ?? '';
  });
  const [selectedMappingId, setSelectedMappingId] = useState<string>(() => {
    if (initialMappingId && mappings.some((m) => m.id === initialMappingId)) return initialMappingId;
    const initialProj = projectors.find((p) => p.id === (initialProjectorId || projectors[0]?.id));
    if (initialProj?.mappingId && mappings.some((m) => m.id === initialProj.mappingId)) {
      return initialProj.mappingId;
    }
    return mappings[0]?.id ?? '';
  });
  const [showGrid, setShowGrid] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [blackout, setBlackout] = useState(() => getMasterLevel() <= 0.001);

  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fallbackCardRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);

  const activeProjector = useMemo(
    () => projectors.find((p) => p.id === selectedProjectorId) ?? null,
    [projectors, selectedProjectorId],
  );
  const activeMapping = useMemo(
    () => mappings.find((m) => m.id === selectedMappingId) ?? null,
    [mappings, selectedMappingId],
  );

  // Follow projector's linked mapping when user switches projectors.
  useEffect(() => {
    if (activeProjector?.mappingId && mappings.some((m) => m.id === activeProjector.mappingId)) {
      setSelectedMappingId(activeProjector.mappingId);
    }
  }, [activeProjector?.id, activeProjector?.mappingId, mappings]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  useEffect(() => {
    let rafId = 0;
    let alive = true;
    const shouldRedraw = createPreviewRedrawGate();
    const render = () => {
      if (!alive) return;
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      const isBlack = getMasterLevel() <= 0.001;
      setBlackout((prev) => (prev === isBlack ? prev : isBlack));

      if (canvas && ctx) {
        const aspect = activeProjector?.aspectRatio ?? (16 / 9);
        const targetH = 720;
        const targetW = Math.max(320, Math.round(targetH * aspect));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        let source: CanvasImageSource | null = activeMapping
          ? getPreviewSource(activeMapping.id)
          : null;
        let isStaticSource = false;
        if (!source) {
          const cardLabel = activeMapping?.label || activeProjector?.label || 'Mapped Output';
          if (!fallbackCardRef.current || fallbackCardRef.current.key !== cardLabel) {
            fallbackCardRef.current = {
              key: cardLabel,
              canvas: createMappingTestCardCanvas(cardLabel, targetW, targetH),
            };
          }
          source = fallbackCardRef.current.canvas;
          isStaticSource = true;
        } else if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
          // A still image that is still loading keeps redrawing until it is decodable.
          isStaticSource = source.complete && source.naturalWidth > 0;
        }
        const masterLevel = isBlack ? 0 : getMasterLevel();
        // A static card/still only needs redrawing when its inputs change; blackout is an input, so it lands next frame.
        if (shouldRedraw(isStaticSource, source, canvas.width, canvas.height, masterLevel, showGrid)) {
          try {
            renderMappedProjectorOutput(ctx, canvas.width, canvas.height, {
              source,
              projector: activeProjector ?? undefined,
              mapping: activeMapping ?? undefined,
              masterLevel,
              showGrid,
            });
          } catch {
            // The renderer already painted a full-canvas black fallback with balanced canvas state.
          }
        }
      }
      rafId = requestAnimationFrame(render);
    };
    render();
    return () => {
      alive = false;
      cancelAnimationFrame(rafId);
    };
  }, [activeProjector, activeMapping, getPreviewSource, getMasterLevel, showGrid]);

  const toggleFullscreen = () => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else if (typeof el.requestFullscreen === 'function') {
      void el.requestFullscreen().catch(() => {});
    }
  };

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="false"
      aria-label="Mapped output preview"
      data-testid="av-output-preview-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2600,
        background: '#000000',
        color: '#e2e8f0',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          padding: '8px 14px',
          background: 'rgba(15, 23, 42, 0.94)',
          borderBottom: '1px solid rgba(148, 163, 184, 0.22)',
          fontSize: '12px',
        }}
      >
        <strong style={{ color: '#38bdf8', letterSpacing: '0.03em' }}>Mapped Output Preview</strong>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          Projector
          <select
            aria-label="Output projector"
            data-testid="av-output-projector-select"
            value={selectedProjectorId}
            onChange={(e) => setSelectedProjectorId(e.target.value)}
            style={{ background: '#0f172a', color: '#f8fafc', border: '1px solid #334155', borderRadius: '4px', padding: '2px 6px' }}
          >
            <option value="">(Direct mapping output)</option>
            {projectors.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          Mapping
          <select
            aria-label="Output mapping"
            data-testid="av-output-mapping-select"
            value={selectedMappingId}
            onChange={(e) => setSelectedMappingId(e.target.value)}
            style={{ background: '#0f172a', color: '#f8fafc', border: '1px solid #334155', borderRadius: '4px', padding: '2px 6px' }}
          >
            <option value="">(Test card)</option>
            {mappings.map((m) => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer' }}>
          <input
            type="checkbox"
            data-testid="av-output-grid-toggle"
            checked={showGrid}
            onChange={(e) => setShowGrid(e.target.checked)}
          />
          Calibration grid
        </label>
        {blackout && (
          <span
            data-testid="av-output-blackout-badge"
            style={{
              background: '#991b1b',
              color: '#fef2f2',
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: '4px',
              letterSpacing: '0.06em',
            }}
          >
            BLACKOUT
          </span>
        )}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: '8px' }}>
          {onToggleBlackout && (
            <button
              type="button"
              data-testid="av-output-blackout-btn"
              data-editor-blackout-space=""
              onClick={onToggleBlackout}
              style={{
                background: blackout ? '#991b1b' : '#1e293b',
                color: '#fef2f2',
                border: `1px solid ${blackout ? '#ef4444' : '#475569'}`,
                borderRadius: '4px',
                padding: '4px 10px',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              {blackout ? 'Release Blackout' : `Blackout (${blackoutKey === 'K' ? 'K' : 'Space'})`}
            </button>
          )}
          <button
            type="button"
            data-testid="av-output-fullscreen-btn"
            onClick={toggleFullscreen}
            style={{ background: '#1e293b', color: '#e2e8f0', border: '1px solid #475569', borderRadius: '4px', padding: '4px 10px', cursor: 'pointer' }}
          >
            {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          </button>
          <button
            type="button"
            data-testid="av-output-close-btn"
            onClick={onClose}
            style={{ background: '#334155', color: '#f8fafc', border: '1px solid #64748b', borderRadius: '4px', padding: '4px 10px', cursor: 'pointer' }}
          >
            Close
          </button>
        </div>
      </div>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#000000',
          padding: isFullscreen ? 0 : '12px',
        }}
      >
        <canvas
          ref={canvasRef}
          width={1280}
          height={720}
          data-testid="av-output-preview-canvas"
          style={{
            maxWidth: '100%',
            maxHeight: '100%',
            width: 'auto',
            height: 'auto',
            background: '#000000',
            boxShadow: isFullscreen ? 'none' : '0 0 0 1px rgba(148,163,184,0.25)',
          }}
        />
      </div>
    </div>
  );
}
