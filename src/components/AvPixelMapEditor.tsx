import { useEffect, useMemo, useRef, useState } from 'react';
import type { RigConfig } from '../types/show';
import {
  MAX_AV_PIXEL_FOOTPRINT_CHANNELS,
  MAX_AV_PIXEL_MAP_GRID_DIM,
  MAX_AV_PIXEL_MAP_PIXELS,
  MAX_AV_PIXEL_MAPS,
  type AvPixelColorOrder,
  type AvPixelMap,
  type AvPixelOrientation,
  type AvPixelUniverseBoundaryRule,
  type AvUvCrop,
  type AvVideoMapping,
} from '../types/avTypes';
import type { NativeStage } from '../data/showFile';
import {
  AV_PIXEL_MAP_SENTINEL,
  createAsymmetricPixelTestCanvas,
  createDefaultPixelMap,
  detectPixelMapOverlaps,
  PIXEL_BOUNDARY_RULE_OPTIONS,
  PIXEL_COLOR_ORDER_OPTIONS,
  PIXEL_MAP_MAX_PREVIEW_HZ,
  PIXEL_MAP_PREVIEW_MIN_INTERVAL_MS,
  PIXEL_MAP_WIRE_GATE_NOTICE,
  PIXEL_ORIENTATION_OPTIONS,
  resolvePixelMapAddresses,
  type PixelMapSampleFrame,
  type PixelMapSourceStatus,
} from '../data/avPixelMap';
import { computePixelMapExtent, pixelColorOrderWidth } from '../data/avStageValidate';
import {
  AvPixelMapPreviewSampler,
  renderPixelMapGridCanvas,
  type PixelMapLiveSource,
} from '../engine/avPixelMapPreview';

export const AV_PIXEL_MAP_EDITOR_SENTINEL = AV_PIXEL_MAP_SENTINEL;

const EMPTY_MAPPINGS: readonly AvVideoMapping[] = [];

const CROP_PRESETS: ReadonlyArray<{ label: string; crop?: AvUvCrop }> = [
  { label: 'Full', crop: undefined },
  { label: 'Left 1/2', crop: { u0: 0, v0: 0, u1: 0.5, v1: 1 } },
  { label: 'Right 1/2', crop: { u0: 0.5, v0: 0, u1: 1, v1: 1 } },
  { label: 'Top 1/2', crop: { u0: 0, v0: 0.5, u1: 1, v1: 1 } },
  { label: 'Bottom 1/2', crop: { u0: 0, v0: 0, u1: 1, v1: 0.5 } },
];

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function describeSourceStatus(status: PixelMapSourceStatus): { label: string; tone: 'ok' | 'warn' | 'dark' } {
  switch (status) {
    case 'test-pattern':
      return { label: 'Asymmetric 2-color test image', tone: 'ok' };
    case 'mapping-live':
      return { label: 'Live capture mapping', tone: 'ok' };
    case 'mapping-video':
      return { label: 'Video mapping', tone: 'ok' };
    case 'mapping-image':
      return { label: 'Image mapping', tone: 'ok' };
    case 'blackout':
      return { label: 'Blackout — all channels 0', tone: 'dark' };
    case 'disabled':
      return { label: 'Map disabled — dark (0, 0, 0)', tone: 'dark' };
    case 'missing-mapping':
      return { label: 'Missing video mapping — dark (0, 0, 0)', tone: 'warn' };
    case 'missing-media':
      return { label: 'No active source frame — dark (0, 0, 0)', tone: 'warn' };
    case 'tainted':
      return { label: 'Cross-origin / tainted source — dark (0, 0, 0)', tone: 'warn' };
  }
}

export interface AvPixelMapPreviewPaneProps {
  rig?: RigConfig;
  stage?: NativeStage;
  map: AvPixelMap;
  getLiveSampleSource?: (mappingId: string) => PixelMapLiveSource | null;
  getMasterLevel?: () => number;
  getBlackout?: () => boolean;
  compact?: boolean;
}

/**
 * Live bounded (`<= 15 Hz`) 2D pixel-map preview pane.
 * Samples ONLY the single currently selected visible map into private DMX preview buffers.
 * Never imports or transmits to physical DMX output modules (wire output remains gated on P7).
 * Preview blackout is strictly local and never toggles live operator/show blackout.
 */
export function AvPixelMapPreviewPane({
  rig,
  stage,
  map,
  getLiveSampleSource,
  getMasterLevel,
  getBlackout,
  compact = false,
}: AvPixelMapPreviewPaneProps) {
  const samplerRef = useRef<AvPixelMapPreviewSampler | null>(null);
  const sampleNowRef = useRef<(() => void) | null>(null);
  const gridCanvasRef = useRef<HTMLCanvasElement>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const testPatternCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [showAllPixels, setShowAllPixels] = useState(false);
  const [previewBlackout, setPreviewBlackout] = useState(false);
  const [showBlackoutActive, setShowBlackoutActive] = useState(() => Boolean(getBlackout?.()));

  const mappings = stage?.av?.videoMappings ?? EMPTY_MAPPINGS;
  const mappingIdSet = useMemo(() => new Set(mappings.map((m) => m.id)), [mappings]);

  // Keep volatile callbacks & lookup state in refs so App re-renders never restart the 15 Hz interval
  // or trigger unthrottled forced samples (Opus M1 / Sonnet H1 & H2).
  const mappingIdSetRef = useRef(mappingIdSet);
  mappingIdSetRef.current = mappingIdSet;
  const getLiveSampleSourceRef = useRef(getLiveSampleSource);
  getLiveSampleSourceRef.current = getLiveSampleSource;
  const getMasterLevelRef = useRef(getMasterLevel);
  getMasterLevelRef.current = getMasterLevel;
  const getBlackoutRef = useRef(getBlackout);
  getBlackoutRef.current = getBlackout;
  const previewBlackoutRef = useRef(previewBlackout);
  previewBlackoutRef.current = previewBlackout;
  const mapRef = useRef(map);
  mapRef.current = map;

  const [frame, setFrame] = useState<PixelMapSampleFrame>(() => {
    const s = new AvPixelMapPreviewSampler();
    samplerRef.current = s;
    const rawLevel = getMasterLevel ? getMasterLevel() : 1;
    const isShowBlack = getBlackout ? getBlackout() : false;
    return s.sample({
      map,
      hasMapping: (id) => mappingIdSet.has(id),
      getLiveSampleSource,
      masterLevel: isShowBlack ? 0 : rawLevel,
      blackout: isShowBlack,
      force: true,
    });
  });

  useEffect(() => {
    return () => {
      samplerRef.current?.dispose();
      samplerRef.current = null;
      if (testPatternCanvasRef.current) {
        testPatternCanvasRef.current.width = 0;
        testPatternCanvasRef.current.height = 0;
        testPatternCanvasRef.current = null;
      }
    };
  }, []);

  // Single bounded <= 15 Hz timer; never restarts on App callback churn.
  useEffect(() => {
    let alive = true;
    const runSample = (force: boolean) => {
      if (!alive) return;
      if (typeof document !== 'undefined' && document.hidden && !force) return;
      let sampler = samplerRef.current;
      if (!sampler) {
        sampler = new AvPixelMapPreviewSampler();
        samplerRef.current = sampler;
      }
      const rawLevel = getMasterLevelRef.current ? getMasterLevelRef.current() : 1;
      const isShowBlack = getBlackoutRef.current ? getBlackoutRef.current() : false;
      const isEffectiveBlack = isShowBlack || previewBlackoutRef.current;
      setShowBlackoutActive((prev) => (prev === isShowBlack ? prev : isShowBlack));
      const next = sampler.sample({
        map: mapRef.current,
        hasMapping: (id) => mappingIdSetRef.current.has(id),
        getLiveSampleSource: getLiveSampleSourceRef.current,
        masterLevel: isEffectiveBlack ? 0 : rawLevel,
        blackout: isEffectiveBlack,
        force,
      });
      setFrame(next);
    };

    sampleNowRef.current = () => runSample(true);
    // Strict <= 15 Hz preview budget (70 ms ≈ 14.3 Hz)
    const intervalId = window.setInterval(() => {
      runSample(false);
    }, Math.max(PIXEL_MAP_PREVIEW_MIN_INTERVAL_MS, 70));

    return () => {
      alive = false;
      sampleNowRef.current = null;
      window.clearInterval(intervalId);
    };
  }, []);

  // Trigger one immediate sample when the authored map, mapping membership, or preview-local blackout changes.
  const firstMountRef = useRef(true);
  useEffect(() => {
    if (firstMountRef.current) {
      firstMountRef.current = false;
      return;
    }
    sampleNowRef.current?.();
  }, [map, mappingIdSet, previewBlackout]);

  // Draw 2D fixture pixel grid + small source thumbnail whenever `frame` updates
  useEffect(() => {
    const canvas = gridCanvasRef.current;
    if (canvas) {
      const targetW = compact ? 280 : 480;
      const aspect = Math.max(0.35, Math.min(3.5, map.cols / Math.max(1, map.rows)));
      const targetH = Math.max(compact ? 100 : 140, Math.min(compact ? 220 : 340, Math.round(targetW / aspect)));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      renderPixelMapGridCanvas(canvas, frame, map.cols * map.rows <= 64);
    }

    const srcCanvas = sourceCanvasRef.current;
    if (srcCanvas) {
      const sctx = srcCanvas.getContext('2d');
      if (sctx) {
        sctx.fillStyle = '#090b10';
        sctx.fillRect(0, 0, srcCanvas.width, srcCanvas.height);
        if (!frame.isDark) {
          if (map.source.kind === 'test-pattern') {
            if (!testPatternCanvasRef.current) {
              testPatternCanvasRef.current = createAsymmetricPixelTestCanvas(160, 96);
            }
            sctx.drawImage(testPatternCanvasRef.current, 0, 0, srcCanvas.width, srcCanvas.height);
          } else if (map.source.mappingId) {
            const live = getLiveSampleSourceRef.current?.(map.source.mappingId) ?? null;
            if (live) {
              try {
                sctx.drawImage(live.source, 0, 0, srcCanvas.width, srcCanvas.height);
              } catch {
                // Keep black thumbnail on tainted/unavailable source
              }
            }
          }
          // Draw crop rectangle overlay when cropped
          if (map.crop) {
            const cx = map.crop.u0 * srcCanvas.width;
            const cy = (1 - map.crop.v1) * srcCanvas.height;
            const cw = (map.crop.u1 - map.crop.u0) * srcCanvas.width;
            const ch = (map.crop.v1 - map.crop.v0) * srcCanvas.height;
            sctx.strokeStyle = '#facc15';
            sctx.lineWidth = 2;
            sctx.strokeRect(cx + 1, cy + 1, Math.max(1, cw - 2), Math.max(1, ch - 2));
          }
        }
      }
    }
  }, [frame, map.cols, map.rows, map.source.kind, map.source.mappingId, map.crop, compact]);

  const overlaps = useMemo(
    () => detectPixelMapOverlaps(stage?.av?.pixelMaps, rig).filter((w) => w.mapId === map.id || w.otherId === map.id),
    [stage?.av?.pixelMaps, rig, map.id],
  );

  const statusMeta = describeSourceStatus(frame.sourceStatus);

  const universeSummaries = useMemo(() => {
    return frame.layout.universes.map((u) => {
      const buf = frame.universes.get(u);
      let nonZero = 0;
      let firstCh = 513;
      let lastCh = 0;
      if (buf) {
        for (let i = 0; i < buf.length; i++) {
          if (buf[i] > 0) nonZero += 1;
        }
      }
      for (const px of frame.layout.pixels) {
        for (const s of px.slots) {
          if (s.universe === u) {
            if (s.channel < firstCh) firstCh = s.channel;
            if (s.channel > lastCh) lastCh = s.channel;
          }
        }
      }
      const isPhysical = u === 1 || u === 2;
      return { universe: u, nonZero, firstCh: firstCh <= 512 ? firstCh : 1, lastCh: lastCh >= 1 ? lastCh : 1, isPhysical };
    });
  }, [frame]);

  const visiblePixels = showAllPixels ? frame.pixelBytes : frame.pixelBytes.slice(0, 16);

  // Compact machine-readable summary for diagnostics & deterministic Playwright verification
  const summaryJson = useMemo(() => {
    const first8 = frame.pixelBytes.slice(0, 8).map((p) => ({
      i: p.index,
      c: p.col,
      r: p.row,
      v: p.values.map((s) => `${s.universe}:${s.channel}:${s.role}=${s.value}`),
    }));
    return JSON.stringify({
      status: frame.sourceStatus,
      isDark: frame.isDark,
      blackout: frame.blackout,
      previewBlackout,
      showBlackout: showBlackoutActive,
      sampleCount: samplerRef.current?.getStats().sampleCount ?? 0,
      universes: frame.layout.universes,
      end: `U${frame.layout.endUniverse}:${frame.layout.endChannel}`,
      first8,
    });
  }, [frame, previewBlackout, showBlackoutActive]);

  return (
    <div
      data-testid="pixel-map-preview-pane"
      data-pixel-summary={summaryJson}
      style={{
        border: '1px solid rgba(148, 163, 184, 0.3)',
        borderRadius: '6px',
        padding: compact ? '8px' : '12px',
        background: 'rgba(9, 12, 20, 0.72)',
      }}
    >
      <div
        data-testid="pixel-map-wire-gate-notice"
        style={{
          fontSize: '11px',
          padding: '5px 7px',
          borderRadius: '4px',
          marginBottom: '8px',
          background: 'rgba(56, 189, 248, 0.12)',
          border: '1px solid rgba(56, 189, 248, 0.4)',
          color: '#bae6fd',
        }}
      >
        {PIXEL_MAP_WIRE_GATE_NOTICE}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
        <span
          data-testid="pixel-map-status-badge"
          style={{
            fontSize: '11px',
            padding: '2px 7px',
            borderRadius: '999px',
            background:
              statusMeta.tone === 'ok'
                ? 'rgba(34, 197, 94, 0.18)'
                : statusMeta.tone === 'warn'
                  ? 'rgba(245, 158, 11, 0.2)'
                  : 'rgba(148, 163, 184, 0.2)',
            color:
              statusMeta.tone === 'ok'
                ? '#86efac'
                : statusMeta.tone === 'warn'
                  ? '#fcd34d'
                  : '#cbd5e1',
          }}
        >
          {statusMeta.label}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <span style={{ fontSize: '10px', opacity: 0.75 }}>Budget &le; {PIXEL_MAP_MAX_PREVIEW_HZ} Hz</span>
          {showBlackoutActive && (
            <span
              data-testid="pixel-map-show-blackout-badge"
              style={{
                fontSize: '10px',
                padding: '2px 6px',
                borderRadius: '4px',
                background: 'rgba(220, 38, 38, 0.25)',
                border: '1px solid rgba(248, 113, 113, 0.6)',
                color: '#fecaca',
              }}
            >
              Show Blackout ACTIVE
            </span>
          )}
          <button
            type="button"
            data-testid="pixel-map-blackout-btn"
            aria-pressed={previewBlackout}
            title="Preview-local blackout only (never changes live stage or DMX blackout)"
            onClick={() => setPreviewBlackout((v) => !v)}
            style={{
              fontSize: '11px',
              padding: '2px 8px',
              background: previewBlackout ? '#dc2626' : undefined,
              color: previewBlackout ? '#fff' : undefined,
            }}
          >
            {previewBlackout ? 'Preview Blackout ON' : 'Preview Blackout'}
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', flexWrap: 'wrap', marginBottom: '8px' }}>
        <div style={{ flex: '1 1 200px' }}>
          <div style={{ fontSize: '11px', opacity: 0.8, marginBottom: '3px' }}>
            Fixture Grid ({map.cols}×{map.rows} · {map.orientation}{map.serpentine ? ' · serpentine' : ''})
          </div>
          <canvas
            ref={gridCanvasRef}
            data-testid="pixel-map-grid-canvas"
            style={{ width: '100%', height: 'auto', display: 'block', borderRadius: '4px', border: '1px solid rgba(255,255,255,0.12)' }}
          />
        </div>
        <div style={{ width: compact ? '96px' : '144px', flexShrink: 0 }}>
          <div style={{ fontSize: '11px', opacity: 0.8, marginBottom: '3px' }}>Source</div>
          <canvas
            ref={sourceCanvasRef}
            width={160}
            height={96}
            data-testid="pixel-map-source-canvas"
            style={{ width: '100%', height: 'auto', display: 'block', borderRadius: '4px', border: '1px solid rgba(255,255,255,0.12)' }}
          />
          <div style={{ fontSize: '10px', opacity: 0.7, marginTop: '3px' }}>
            {map.colorOrder} · {map.fixtureFootprint.channels}ch/px
            {map.fixtureFootprint.dimmerOffset !== undefined ? ` (D@${map.fixtureFootprint.dimmerOffset})` : ''}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginBottom: '8px' }} data-testid="pixel-map-universe-badges">
        {universeSummaries.map((u) => (
          <span
            key={u.universe}
            data-testid={`pixel-map-universe-u${u.universe}`}
            style={{
              fontSize: '11px',
              padding: '2px 6px',
              borderRadius: '4px',
              background: 'rgba(30, 41, 59, 0.9)',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            }}
          >
            U{u.universe}:{u.firstCh}–{u.lastCh} ({u.nonZero} active{u.isPhysical ? ' · preview only' : ''})
          </span>
        ))}
      </div>

      {overlaps.length > 0 && (
        <div
          role="status"
          data-testid="pixel-map-overlap-warnings"
          style={{
            background: 'rgba(245, 158, 11, 0.14)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
            borderRadius: '5px',
            padding: '6px 8px',
            marginBottom: '8px',
            fontSize: '11px',
            color: '#fcd34d',
          }}
        >
          <strong>DMX Patch Overlap Warnings</strong>
          {overlaps.map((w, idx) => (
            <div key={idx}>{w.message}</div>
          ))}
        </div>
      )}

      <div
        data-testid="pixel-map-dmx-table"
        style={{
          maxHeight: compact ? '160px' : '240px',
          overflowY: 'auto',
          fontSize: '11px',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          border: '1px solid rgba(148, 163, 184, 0.2)',
          borderRadius: '4px',
          padding: '4px 6px',
          background: 'rgba(2, 6, 23, 0.7)',
        }}
      >
        {visiblePixels.map((px) => (
          <div
            key={px.index}
            data-testid={`pixel-map-row-${px.index}`}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: '8px',
              padding: '2px 0',
              borderBottom: '1px solid rgba(148, 163, 184, 0.1)',
            }}
          >
            <span style={{ whiteSpace: 'nowrap' }}>
              <span
                style={{
                  display: 'inline-block',
                  width: '9px',
                  height: '9px',
                  borderRadius: '2px',
                  marginRight: '5px',
                  verticalAlign: 'middle',
                  background: `rgb(${px.rgb[0]},${px.rgb[1]},${px.rgb[2]})`,
                  border: '1px solid rgba(255,255,255,0.25)',
                }}
              />
              p{px.index} ({px.col},{px.row})
            </span>
            <span style={{ opacity: 0.9, textAlign: 'right' }}>
              {px.values.map((v) => `U${v.universe}:${v.channel}[${v.role}]=${v.value}`).join(' ')}
            </span>
          </div>
        ))}
        {frame.pixelBytes.length > 16 && (
          <button
            type="button"
            onClick={() => setShowAllPixels((v) => !v)}
            style={{ marginTop: '4px', width: '100%', fontSize: '11px' }}
          >
            {showAllPixels ? 'Show first 16 pixels' : `Show all ${frame.pixelBytes.length} pixels`}
          </button>
        )}
      </div>
    </div>
  );
}

export interface AvPixelMapEditorProps {
  rig: RigConfig;
  stage?: NativeStage;
  allocateId: () => string;
  onCommitPixelMaps: (nextPixelMaps: AvPixelMap[], statusMsg?: string) => boolean;
  getLiveSampleSource?: (mappingId: string) => PixelMapLiveSource | null;
  getMasterLevel?: () => number;
  getBlackout?: () => boolean;
  onOpenPixelMapPreview?: (pixelMapId?: string) => void;
  onStatus?: (message: string) => void;
}

export function AvPixelMapEditor({
  rig,
  stage,
  allocateId,
  onCommitPixelMaps,
  getLiveSampleSource,
  getMasterLevel,
  getBlackout,
  onOpenPixelMapPreview,
  onStatus,
}: AvPixelMapEditorProps) {
  const pixelMaps = stage?.av?.pixelMaps ?? [];
  const mappings = stage?.av?.videoMappings ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(pixelMaps[0]?.id ?? null);
  const [labelDraft, setLabelDraft] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedId && !pixelMaps.some((pm) => pm.id === selectedId)) {
      setSelectedId(pixelMaps[0]?.id ?? null);
    } else if (!selectedId && pixelMaps.length > 0) {
      setSelectedId(pixelMaps[0].id);
    }
  }, [pixelMaps, selectedId]);

  const selectedMap = pixelMaps.find((pm) => pm.id === selectedId) ?? null;

  useEffect(() => {
    setLabelDraft(selectedMap?.label ?? '');
    setEditError(null);
  }, [selectedMap?.id, selectedMap?.label]);

  const tryPatchSelected = (patch: Partial<AvPixelMap>, msg?: string) => {
    if (!selectedMap) return;
    const candidate: AvPixelMap = { ...selectedMap, ...patch };
    const colorW = pixelColorOrderWidth(candidate.colorOrder);
    if (candidate.cols * candidate.rows > MAX_AV_PIXEL_MAP_PIXELS) {
      setEditError(`Grid ${candidate.cols}×${candidate.rows} exceeds ${MAX_AV_PIXEL_MAP_PIXELS} pixels.`);
      return;
    }
    if (candidate.fixtureFootprint.channels < colorW || candidate.fixtureFootprint.channels > MAX_AV_PIXEL_FOOTPRINT_CHANNELS) {
      setEditError(`Footprint channels must be ${colorW}..${MAX_AV_PIXEL_FOOTPRINT_CHANNELS} for ${candidate.colorOrder}.`);
      return;
    }
    if (candidate.fixtureFootprint.colorOffset + colorW > candidate.fixtureFootprint.channels) {
      setEditError(`Color offset ${candidate.fixtureFootprint.colorOffset} + ${colorW} exceeds footprint width ${candidate.fixtureFootprint.channels}.`);
      return;
    }
    if (
      candidate.fixtureFootprint.dimmerOffset !== undefined &&
      candidate.fixtureFootprint.dimmerOffset >= candidate.fixtureFootprint.colorOffset &&
      candidate.fixtureFootprint.dimmerOffset < candidate.fixtureFootprint.colorOffset + colorW
    ) {
      setEditError('Dimmer offset cannot overlap color channels.');
      return;
    }
    const extent = computePixelMapExtent(candidate);
    if (!extent.ok) {
      setEditError(extent.reason ?? 'Pixel map exceeds P2 U16:512 limit.');
      return;
    }
    setEditError(null);
    const next = pixelMaps.map((pm) => (pm.id === selectedMap.id ? candidate : pm));
    onCommitPixelMaps(next, msg);
  };

  const addPixelMap = (preset: 'default' | 'u2-u3-test') => {
    if (pixelMaps.length >= MAX_AV_PIXEL_MAPS) {
      onStatus?.(`Pixel map limit reached (${MAX_AV_PIXEL_MAPS}).`);
      return;
    }
    const id = allocateId();
    const nextMap = createDefaultPixelMap(id, pixelMaps.length, preset);
    if (onCommitPixelMaps([...pixelMaps, nextMap], `Added ${nextMap.label}.`)) {
      setSelectedId(id);
      setEditError(null);
    }
  };

  const deletePixelMap = (id: string) => {
    onCommitPixelMaps(
      pixelMaps.filter((pm) => pm.id !== id),
      'Deleted pixel map.',
    );
  };

  const commitLabelDraft = () => {
    if (!selectedMap) return;
    const trimmed = labelDraft.trim();
    if (!trimmed) {
      setLabelDraft(selectedMap.label);
      return;
    }
    if (trimmed === selectedMap.label) return;
    tryPatchSelected({ label: trimmed.slice(0, 64) });
  };

  const handleColorOrderChange = (order: AvPixelColorOrder) => {
    if (!selectedMap) return;
    const width = pixelColorOrderWidth(order);
    const fp = { ...selectedMap.fixtureFootprint };
    if (fp.channels < width) fp.channels = width;
    if (fp.colorOffset + width > fp.channels) {
      fp.colorOffset = Math.max(0, fp.channels - width);
    }
    if (fp.dimmerOffset !== undefined && fp.dimmerOffset >= fp.colorOffset && fp.dimmerOffset < fp.colorOffset + width) {
      // Shift dimmer cleanly out of color span
      if (fp.colorOffset > 0) {
        fp.dimmerOffset = 0;
      } else {
        fp.channels = Math.min(MAX_AV_PIXEL_FOOTPRINT_CHANNELS, Math.max(fp.channels, width + 1));
        fp.dimmerOffset = 0;
        fp.colorOffset = 1;
      }
    }
    tryPatchSelected({ colorOrder: order, fixtureFootprint: fp });
  };

  const handleToggleDimmer = (enabled: boolean) => {
    if (!selectedMap) return;
    const width = pixelColorOrderWidth(selectedMap.colorOrder);
    if (!enabled) {
      tryPatchSelected({
        fixtureFootprint: {
          channels: selectedMap.fixtureFootprint.channels,
          colorOffset: selectedMap.fixtureFootprint.colorOffset,
        },
      });
      return;
    }
    const channels = Math.min(
      MAX_AV_PIXEL_FOOTPRINT_CHANNELS,
      Math.max(selectedMap.fixtureFootprint.channels, width + 1),
    );
    const colorOffset = selectedMap.fixtureFootprint.colorOffset === 0 ? 1 : selectedMap.fixtureFootprint.colorOffset;
    const dimmerOffset = colorOffset > 0 ? 0 : Math.min(channels - 1, width);
    tryPatchSelected({
      fixtureFootprint: { channels, colorOffset, dimmerOffset },
    });
  };

  const selectedLayout = useMemo(
    () => (selectedMap ? resolvePixelMapAddresses(selectedMap) : null),
    [selectedMap],
  );

  return (
    <div data-testid="av-pixel-map-editor">
      <div style={{ display: 'flex', gap: '6px', marginBottom: '8px', flexWrap: 'wrap' }}>
        <button type="button" data-testid="av-add-pixel-map" onClick={() => addPixelMap('default')}>
          + Add Pixel Map
        </button>
        <button type="button" data-testid="av-add-u2u3-pixel-map" onClick={() => addPixelMap('u2-u3-test')}>
          + U2/U3 Test Map (U2:505)
        </button>
      </div>

      {editError && (
        <div role="alert" data-testid="av-pixel-map-error" style={{ color: '#fca5a5', fontSize: '11px', marginBottom: '6px' }}>
          {editError}
        </div>
      )}

      {pixelMaps.length > 0 && (
        <label style={{ display: 'block', marginBottom: '8px' }}>
          <span>Pixel Map</span>
          <select
            aria-label="Selected pixel map"
            data-testid="av-pixel-map-select"
            value={selectedId ?? ''}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {pixelMaps.map((pm) => (
              <option key={pm.id} value={pm.id}>
                {pm.label} ({pm.cols}×{pm.rows} · U{pm.startUniverse}:{pm.startChannel})
              </option>
            ))}
          </select>
        </label>
      )}

      {selectedMap ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
            <label style={{ flex: 1 }}>
              <span>Label</span>
              <input
                type="text"
                data-testid="av-pixel-map-label"
                value={labelDraft}
                maxLength={64}
                onChange={(e) => setLabelDraft(e.target.value)}
                onBlur={commitLabelDraft}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
              />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '4px', marginTop: '14px', fontSize: '12px' }}>
              <input
                type="checkbox"
                data-testid="av-pixel-map-enabled"
                checked={selectedMap.enabled !== false}
                onChange={(e) => tryPatchSelected({ enabled: e.target.checked })}
              />
              <span>Enabled</span>
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
            <label>
              <span>Source</span>
              <select
                data-testid="av-pixel-map-source-kind"
                value={selectedMap.source.kind}
                onChange={(e) => {
                  const kind = e.target.value as 'test-pattern' | 'mapping';
                  if (kind === 'test-pattern') {
                    tryPatchSelected({ source: { kind: 'test-pattern' } });
                  } else {
                    const firstId = mappings[0]?.id;
                    tryPatchSelected({
                      source: firstId ? { kind: 'mapping', mappingId: firstId } : { kind: 'mapping' },
                    });
                  }
                }}
              >
                <option value="test-pattern">Asymmetric 2-Color Test Image</option>
                <option value="mapping">Video Mapping (raw source)</option>
              </select>
            </label>

            {selectedMap.source.kind === 'mapping' ? (
              <label>
                <span>Video Mapping</span>
                <select
                  data-testid="av-pixel-map-source-mapping"
                  value={selectedMap.source.mappingId ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    tryPatchSelected({
                      source: val ? { kind: 'mapping', mappingId: val } : { kind: 'mapping' },
                    });
                  }}
                >
                  <option value="">(Unlinked — renders dark)</option>
                  {mappings.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  {selectedMap.source.mappingId && !mappings.some((m) => m.id === selectedMap.source.mappingId) && (
                    <option value={selectedMap.source.mappingId}>
                      Missing ({selectedMap.source.mappingId.slice(0, 8)})
                    </option>
                  )}
                </select>
              </label>
            ) : (
              <div style={{ fontSize: '11px', opacity: 0.78, alignSelf: 'end', paddingBottom: '4px' }}>
                Verifies orientation, color order &amp; U2/U3 addressing
              </div>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
            <label>
              <span>Cols (1–64)</span>
              <input
                type="number"
                min={1}
                max={MAX_AV_PIXEL_MAP_GRID_DIM}
                step={1}
                data-testid="av-pixel-map-cols"
                value={selectedMap.cols}
                onChange={(e) => {
                  const v = clamp(Math.round(Number(e.target.value) || 1), 1, MAX_AV_PIXEL_MAP_GRID_DIM);
                  tryPatchSelected({ cols: v });
                }}
              />
            </label>
            <label>
              <span>Rows (1–64)</span>
              <input
                type="number"
                min={1}
                max={MAX_AV_PIXEL_MAP_GRID_DIM}
                step={1}
                data-testid="av-pixel-map-rows"
                value={selectedMap.rows}
                onChange={(e) => {
                  const v = clamp(Math.round(Number(e.target.value) || 1), 1, MAX_AV_PIXEL_MAP_GRID_DIM);
                  tryPatchSelected({ rows: v });
                }}
              />
            </label>
            <label>
              <span>Color Order</span>
              <select
                data-testid="av-pixel-map-color-order"
                value={selectedMap.colorOrder}
                onChange={(e) => handleColorOrderChange(e.target.value as AvPixelColorOrder)}
              >
                {PIXEL_COLOR_ORDER_OPTIONS.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <label style={{ flex: 1 }}>
              <span>Orientation (Audience View)</span>
              <select
                data-testid="av-pixel-map-orientation"
                value={selectedMap.orientation}
                onChange={(e) => tryPatchSelected({ orientation: e.target.value as AvPixelOrientation })}
              >
                {PIXEL_ORIENTATION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '4px', marginTop: '14px', fontSize: '12px' }}>
              <input
                type="checkbox"
                data-testid="av-pixel-map-serpentine"
                checked={Boolean(selectedMap.serpentine)}
                onChange={(e) => tryPatchSelected({ serpentine: e.target.checked })}
              />
              <span>Serpentine</span>
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
            <label>
              <span>Ch / Fixture</span>
              <input
                type="number"
                min={pixelColorOrderWidth(selectedMap.colorOrder)}
                max={MAX_AV_PIXEL_FOOTPRINT_CHANNELS}
                step={1}
                data-testid="av-pixel-map-footprint-channels"
                value={selectedMap.fixtureFootprint.channels}
                onChange={(e) => {
                  const minCh = pixelColorOrderWidth(selectedMap.colorOrder);
                  const channels = clamp(Math.round(Number(e.target.value) || minCh), minCh, MAX_AV_PIXEL_FOOTPRINT_CHANNELS);
                  const colorOffset = Math.min(selectedMap.fixtureFootprint.colorOffset, channels - minCh);
                  const dim = selectedMap.fixtureFootprint.dimmerOffset;
                  const dimmerOffset = dim !== undefined && dim < channels ? dim : undefined;
                  tryPatchSelected({
                    fixtureFootprint: {
                      channels,
                      colorOffset,
                      ...(dimmerOffset !== undefined ? { dimmerOffset } : {}),
                    },
                  });
                }}
              />
            </label>
            <label>
              <span>Color Offset</span>
              <input
                type="number"
                min={0}
                max={Math.max(0, selectedMap.fixtureFootprint.channels - pixelColorOrderWidth(selectedMap.colorOrder))}
                step={1}
                data-testid="av-pixel-map-color-offset"
                value={selectedMap.fixtureFootprint.colorOffset}
                onChange={(e) => {
                  const maxOff = Math.max(0, selectedMap.fixtureFootprint.channels - pixelColorOrderWidth(selectedMap.colorOrder));
                  const colorOffset = clamp(Math.round(Number(e.target.value) || 0), 0, maxOff);
                  tryPatchSelected({
                    fixtureFootprint: { ...selectedMap.fixtureFootprint, colorOffset },
                  });
                }}
              />
            </label>
            <div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', marginBottom: '2px' }}>
                <input
                  type="checkbox"
                  data-testid="av-pixel-map-has-dimmer"
                  checked={selectedMap.fixtureFootprint.dimmerOffset !== undefined}
                  onChange={(e) => handleToggleDimmer(e.target.checked)}
                />
                <span>Dimmer Offset</span>
              </label>
              {selectedMap.fixtureFootprint.dimmerOffset !== undefined ? (
                <input
                  type="number"
                  min={0}
                  max={selectedMap.fixtureFootprint.channels - 1}
                  step={1}
                  data-testid="av-pixel-map-dimmer-offset"
                  value={selectedMap.fixtureFootprint.dimmerOffset}
                  onChange={(e) => {
                    const dimmerOffset = clamp(
                      Math.round(Number(e.target.value) || 0),
                      0,
                      selectedMap.fixtureFootprint.channels - 1,
                    );
                    tryPatchSelected({
                      fixtureFootprint: { ...selectedMap.fixtureFootprint, dimmerOffset },
                    });
                  }}
                />
              ) : (
                <div style={{ fontSize: '11px', opacity: 0.65, paddingTop: '5px' }}>None (scales RGB)</div>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
            <label>
              <span>Start Universe (U1–U16)</span>
              <select
                data-testid="av-pixel-map-start-universe"
                value={selectedMap.startUniverse}
                onChange={(e) => tryPatchSelected({ startUniverse: Number(e.target.value) })}
              >
                {Array.from({ length: 16 }, (_, idx) => idx + 1).map((u) => (
                  <option key={u} value={u}>
                    U{u}{u <= 2 ? ' (physical · preview only)' : ' (P2 logical)'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Start Channel (1–512)</span>
              <input
                type="number"
                min={1}
                max={512}
                step={1}
                data-testid="av-pixel-map-start-channel"
                value={selectedMap.startChannel}
                onChange={(e) => {
                  const ch = clamp(Math.round(Number(e.target.value) || 1), 1, 512);
                  tryPatchSelected({ startChannel: ch });
                }}
              />
            </label>
          </div>

          <label>
            <span>Universe Boundary Rule</span>
            <select
              data-testid="av-pixel-map-boundary-rule"
              value={selectedMap.universeBoundaryRule}
              onChange={(e) =>
                tryPatchSelected({ universeBoundaryRule: e.target.value as AvPixelUniverseBoundaryRule })
              }
            >
              {PIXEL_BOUNDARY_RULE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {selectedLayout && (
            <div style={{ fontSize: '11px', opacity: 0.85 }} data-testid="av-pixel-map-extent">
              Address span:{' '}
              <strong>
                U{selectedLayout.startUniverse}:{selectedLayout.startChannel} → U{selectedLayout.endUniverse}:{selectedLayout.endChannel}
              </strong>{' '}
              ({selectedLayout.pixelCount} px · {selectedLayout.pixelCount * selectedMap.fixtureFootprint.channels} ch)
            </div>
          )}

          <div>
            <div style={{ fontSize: '11px', opacity: 0.8, marginBottom: '3px' }}>Source Crop</div>
            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginBottom: '4px' }}>
              {CROP_PRESETS.map((cp) => (
                <button
                  key={cp.label}
                  type="button"
                  onClick={() => tryPatchSelected({ crop: cp.crop })}
                  style={{ fontSize: '11px', padding: '2px 6px' }}
                >
                  {cp.label}
                </button>
              ))}
            </div>
            {selectedMap.crop && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '4px' }}>
                {(['u0', 'u1', 'v0', 'v1'] as const).map((k) => (
                  <label key={k}>
                    <span>{k.toUpperCase()}</span>
                    <input
                      type="number"
                      step={0.05}
                      min={0}
                      max={1}
                      value={round3(selectedMap.crop![k])}
                      onChange={(e) => {
                        const val = clamp(Number(e.target.value) || 0, 0, 1);
                        const nextCrop = { ...selectedMap.crop!, [k]: round3(val) };
                        if (nextCrop.u1 - nextCrop.u0 < 0.01 || nextCrop.v1 - nextCrop.v0 < 0.01) {
                          setEditError('Source crop requires u1 - u0 >= 0.01 and v1 - v0 >= 0.01.');
                          return;
                        }
                        tryPatchSelected({ crop: nextCrop });
                      }}
                    />
                  </label>
                ))}
              </div>
            )}
          </div>

          <AvPixelMapPreviewPane
            rig={rig}
            stage={stage}
            map={selectedMap}
            getLiveSampleSource={getLiveSampleSource}
            getMasterLevel={getMasterLevel}
            getBlackout={getBlackout}
            compact
          />

          <div style={{ display: 'flex', gap: '6px' }}>
            {onOpenPixelMapPreview && (
              <button
                type="button"
                data-testid="av-open-pixel-map-preview"
                onClick={() => onOpenPixelMapPreview(selectedMap.id)}
                style={{ flex: 1 }}
              >
                Open Pixel-Map Preview Window
              </button>
            )}
            <button
              type="button"
              data-testid="av-delete-pixel-map"
              onClick={() => deletePixelMap(selectedMap.id)}
            >
              Delete
            </button>
          </div>
        </div>
      ) : (
        <p style={{ fontSize: '12px', opacity: 0.8 }}>
          No pixel maps yet. Add one (or use the U2/U3 Test Map preset) to preview 2D source-image sampling onto a bounded DMX fixture grid with orientation, color-order, and universe-boundary rules.
        </p>
      )}
    </div>
  );
}

export interface AvPixelMapPreviewModalProps {
  rig?: RigConfig;
  stage?: NativeStage;
  initialPixelMapId?: string;
  getLiveSampleSource?: (mappingId: string) => PixelMapLiveSource | null;
  getMasterLevel?: () => number;
  getBlackout?: () => boolean;
  onClose: () => void;
}

export function AvPixelMapPreviewModal({
  rig,
  stage,
  initialPixelMapId,
  getLiveSampleSource,
  getMasterLevel,
  getBlackout,
  onClose,
}: AvPixelMapPreviewModalProps) {
  const pixelMaps = stage?.av?.pixelMaps ?? [];
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [selectedId, setSelectedId] = useState<string>(() => {
    if (initialPixelMapId && pixelMaps.some((pm) => pm.id === initialPixelMapId)) return initialPixelMapId;
    return pixelMaps[0]?.id ?? '';
  });

  useEffect(() => {
    if (selectedId && !pixelMaps.some((pm) => pm.id === selectedId)) {
      setSelectedId(pixelMaps[0]?.id ?? '');
    } else if (!selectedId && pixelMaps.length > 0) {
      setSelectedId(pixelMaps[0].id);
    }
  }, [pixelMaps, selectedId]);

  // Open via native top-layer `showModal()` so opening from inside Stage Designer `<dialog>`
  // stacks above Stage Designer, and Escape cancels only this dialog without closing Stage Designer.
  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (!el.open && typeof el.showModal === 'function') {
      try {
        el.showModal();
      } catch {
        // Fallback when jsdom lacks showModal
      }
    }
    return () => {
      if (el.open && typeof el.close === 'function') el.close();
    };
  }, []);

  const activeMap = pixelMaps.find((pm) => pm.id === selectedId) ?? null;

  return (
    <dialog
      ref={dialogRef}
      aria-label="Pixel-map preview"
      data-testid="av-pixel-map-preview-modal"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        margin: 'auto',
        padding: 0,
        border: 'none',
        background: 'transparent',
        maxWidth: 'min(760px, 96vw)',
        width: 'min(760px, 96vw)',
        maxHeight: '90vh',
        overflow: 'visible',
        color: '#f8fafc',
      }}
    >
      <div
        style={{
          width: '100%',
          maxHeight: '90vh',
          overflowY: 'auto',
          background: '#0f172a',
          border: '1px solid rgba(148, 163, 184, 0.35)',
          borderRadius: '10px',
          padding: '16px',
          color: '#f8fafc',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.7)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
          <h3 style={{ margin: 0, fontSize: '16px' }}>Pixel-Map Preview (A4)</h3>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            {pixelMaps.length > 1 && (
              <select
                aria-label="Preview pixel map"
                data-testid="pixel-map-modal-select"
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
              >
                {pixelMaps.map((pm) => (
                  <option key={pm.id} value={pm.id}>
                    {pm.label} ({pm.cols}×{pm.rows} · U{pm.startUniverse}:{pm.startChannel})
                  </option>
                ))}
              </select>
            )}
            <button type="button" data-testid="pixel-map-modal-close" onClick={onClose}>
              Close
            </button>
          </div>
        </div>

        {activeMap ? (
          <AvPixelMapPreviewPane
            rig={rig}
            stage={stage}
            map={activeMap}
            getLiveSampleSource={getLiveSampleSource}
            getMasterLevel={getMasterLevel}
            getBlackout={getBlackout}
          />
        ) : (
          <p style={{ fontSize: '13px', opacity: 0.8 }}>
            No pixel maps authored in this show yet. Open Stage Designer → AV &amp; Projectors → Pixel Maps to add one.
          </p>
        )}
      </div>
    </dialog>
  );
}
