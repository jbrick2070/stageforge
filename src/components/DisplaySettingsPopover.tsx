import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, Monitor, ShieldAlert } from 'lucide-react';
import type { DetailedHumanDisplay } from '../engine/detailedHumans';
import type { CrowdCastMode } from '../data/crowdPlacement';
import type { AaMode, BloomMode, CrowdDanceMode, CrowdWaveRate, PhoneFrameRate, RenderSettings } from '../engine/renderSettings';
import type { RenderTier } from '../engine/hardwareMaterials';
import type { GpuTimerStatus } from '../engine/renderProbe';
import {
  formatCinematicDiagnosticsLines,
  formatGpuDiagnosticsBadge,
  formatQualityReadout,
  type CinematicDepthFlags,
  type ConcreteQualityPreset,
  type QualityPreset,
} from '../engine/qualityPolicy';
import type { CinematicPipelineDiagnostics } from '../engine/engineRuntime';
import { formatDprLabel, useViewportResolution } from '../hooks/useViewportResolution';
import type { UiDensity } from '../data/uiDensity';
import type {
  LegacyOpticalSceneryPresetId,
  PixelFxColorMode,
  PixelFxDirection,
  PixelFxEffect,
  PixelFxTarget,
} from '../data/concertOptics';
import type { ConcertOpticsUiPatch, ConcertOpticsUiState } from '../input/useConcertOptics';

export type ConcertOpticsControlState = ConcertOpticsUiState;

export interface ConcertOpticsControlProps {
  state: ConcertOpticsControlState;
  onChange: (patch: ConcertOpticsUiPatch) => void;
}

const GOBO_UI_OPTIONS: ReadonlyArray<readonly [number, string]> = [
  [0, 'Off (open beam)'],
  [1, '1 · Foliage breakup'],
  [2, '2 · Radial dot ring'],
  [3, '3 · Five-bar blinds'],
  [4, '4 · Window grid'],
  [5, '5 · Eight-point star'],
  [6, '6 · Glass shards'],
  [7, '7 · Concentric rings'],
  [8, '8 · Cloud breakup'],
  [9, '9 · Diagonal louvers'],
  [10, '10 · Honeycomb'],
  [11, '11 · Spiral vortex'],
  [12, '12 · Radial sunburst'],
  [13, '13 · Water ripples'],
  [14, '14 · Forest bars'],
  [15, '15 · Heavy frost'],
];

const SCENERY_UI_OPTIONS: ReadonlyArray<readonly [LegacyOpticalSceneryPresetId, string]> = [
  ['none', 'None (standard rig)'],
  ['fox-theatre', 'Grand Fox (velvet + scrim)'],
  ['russell-warehouse', 'Russell Warehouse (Vanish V8S mesh)'],
  ['standrews-club', "St. Andrew's Club (black scrim + LED)"],
  ['signal-tower', 'Signal Tower (skirt + silver gauze)'],
  ['hart-plaza', 'Hart Plaza (curved CB5 arc + wings)'],
  ['integrated-cutaway', 'Full Concert Cutaway (all lanes)'],
];

export interface DisplaySettingsPopoverProps {
  settings: RenderSettings;
  detailedHumanDisplay: DetailedHumanDisplay;
  onChangeSettings: (patch: Partial<RenderSettings>) => void;
  fullRateOptIn: boolean;
  effectiveFullRate: boolean;
  prefersReducedMotion: boolean;
  viewerMode: boolean;
  showWebXrSetting: boolean;
  effectiveReducedEffects: boolean;
  reducedEffectsReason: 'preference' | 'low-tier' | 'reduced-motion' | null;
  onSetFullRateOptIn: (enabled: boolean) => void;
  uiDensity?: UiDensity;
  onChangeUiDensity?: (density: UiDensity) => void;
  crowdCastMode?: CrowdCastMode;
  onChangeCrowdCastMode?: (mode: CrowdCastMode) => void;
  qualityPreset?: QualityPreset;
  effectiveQualityPreset?: ConcreteQualityPreset;
  cinematicFlags?: CinematicDepthFlags;
  renderTier?: RenderTier;
  showBalancedOffer?: boolean;
  onSelectQualityPreset?: (preset: QualityPreset) => void;
  onDismissBalancedOffer?: () => void;
  getDisplayDiagnostics?: () => {
    tier: RenderTier;
    gpuTimerStatus: GpuTimerStatus;
    lastGpuMs: number | null;
    disjoint?: boolean;
    cinematic?: CinematicPipelineDiagnostics | null;
  } | null;
  onFlushDesktopDiagnostics?: () => Promise<void>;
  concertOptics?: ConcertOpticsControlProps;
}

/**
 * Accessible device-local Display & safety controls (Sprint 15).
 * Available in both the editor TopBar and Pitch Viewer without mutating show files.
 * Full-rate strobe preview is strictly session-only, blocked under prefers-reduced-motion
 * and Pitch Viewer, and requires explicit confirmation with Cancel focused first.
 */
export const DisplaySettingsPopover: React.FC<DisplaySettingsPopoverProps> = ({
  settings,
  detailedHumanDisplay,
  onChangeSettings,
  fullRateOptIn,
  effectiveFullRate,
  prefersReducedMotion,
  viewerMode,
  showWebXrSetting,
  effectiveReducedEffects,
  reducedEffectsReason,
  onSetFullRateOptIn,
  uiDensity,
  onChangeUiDensity,
  crowdCastMode,
  onChangeCrowdCastMode,
  qualityPreset,
  effectiveQualityPreset,
  cinematicFlags,
  renderTier,
  showBalancedOffer,
  onSelectQualityPreset,
  onDismissBalancedOffer,
  getDisplayDiagnostics,
  onFlushDesktopDiagnostics,
  concertOptics,
}) => {
  const [open, setOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [diagnostics, setDiagnostics] = useState<{
    tier: RenderTier;
    gpuTimerStatus: GpuTimerStatus;
    lastGpuMs: number | null;
    disjoint?: boolean;
    cinematic?: CinematicPipelineDiagnostics | null;
  } | null>(null);
  const [diagCopied, setDiagCopied] = useState(false);
  const viewportRes = useViewportResolution();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const fullRateCheckboxRef = useRef<HTMLInputElement>(null);
  const cancelConfirmRef = useRef<HTMLButtonElement>(null);
  const enableConfirmRef = useRef<HTMLButtonElement>(null);
  const presetBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const warningId = useId();
  const panelId = useId();

  // Synchronously refresh `--transport-height` before first paint when opening so rapid viewport
  // resizes cannot leave the popover clamped against a stale pre-wrap header height.
  useLayoutEffect(() => {
    if (!open) return;
    const header = rootRef.current?.closest('.stage-transport') as HTMLElement | null;
    if (header) {
      header.style.setProperty('--transport-height', `${header.offsetHeight}px`);
    }
    if (getDisplayDiagnostics) {
      setDiagnostics(getDisplayDiagnostics());
    }
  }, [
    open,
    viewportRes.width,
    viewportRes.height,
    getDisplayDiagnostics,
    qualityPreset,
    effectiveQualityPreset,
    cinematicFlags?.depthFx,
    cinematicFlags?.contactAo,
    cinematicFlags?.heroShadows,
  ]);

  useEffect(() => {
    if (!open || !getDisplayDiagnostics) return;
    const id = window.setInterval(() => {
      setDiagnostics(getDisplayDiagnostics());
    }, 400);
    return () => window.clearInterval(id);
  }, [open, getDisplayDiagnostics]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (confirmOpen) return;
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmOpen && e.key === 'Tab') {
        const cancelEl = cancelConfirmRef.current;
        const enableEl = enableConfirmRef.current;
        if (cancelEl && enableEl) {
          e.preventDefault();
          const active = document.activeElement;
          if (e.shiftKey) {
            (active === cancelEl ? enableEl : cancelEl).focus();
          } else {
            (active === enableEl ? cancelEl : enableEl).focus();
          }
        }
        return;
      }
      if (e.key === 'Escape') {
        if (confirmOpen) {
          setConfirmOpen(false);
          fullRateCheckboxRef.current?.focus();
        } else {
          setOpen(false);
          triggerRef.current?.focus();
        }
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, confirmOpen]);

  useEffect(() => {
    if (confirmOpen) {
      cancelConfirmRef.current?.focus();
    }
  }, [confirmOpen]);

  const fullRateDisabled = prefersReducedMotion || viewerMode;
  const fullRateDisabledReason = prefersReducedMotion
    ? 'Disabled because your device has reduced motion enabled.'
    : viewerMode
      ? 'Disabled in read-only Pitch Viewer.'
      : null;

  const effectiveTier = diagnostics?.tier ?? renderTier ?? 'high';
  const cinematicSuppressed = effectiveTier !== 'high' || settings.trueColour || effectiveReducedEffects;
  const cinematicSuppressedReason = effectiveTier !== 'high'
    ? 'Needs a high-tier desktop GPU.'
    : settings.trueColour
      ? 'Disabled while True colour is active.'
      : effectiveReducedEffects
        ? 'Disabled while Reduced effects is active.'
        : null;

  const handleCopyDiagnosticsReport = async () => {
    const fresh = getDisplayDiagnostics ? getDisplayDiagnostics() : diagnostics;
    if (fresh) setDiagnostics(fresh);
    try {
      if (window.stageforgeDesktop?.desktopDiagnostics) {
        await onFlushDesktopDiagnostics?.();
        await window.stageforgeDesktop.desktopDiagnostics({ type: 'copyReport' });
      } else {
        const lines = [
          'StageForge 3D — Diagnostics Report',
          `Quality Preset: ${qualityPreset ?? 'unknown'} (effective: ${effectiveQualityPreset ?? 'unknown'}, tier: ${fresh?.tier ?? renderTier ?? 'unknown'})`,
          `GPU Timer: ${fresh?.gpuTimerStatus ?? 'unknown'}${typeof fresh?.lastGpuMs === 'number' ? ` (${fresh.lastGpuMs.toFixed(2)} ms)` : ''}`,
          ...formatCinematicDiagnosticsLines(fresh?.cinematic ?? null),
        ];
        await navigator.clipboard?.writeText(lines.join('\n') + '\n');
      }
      setDiagCopied(true);
      window.setTimeout(() => setDiagCopied(false), 1800);
    } catch {
      // Ignore clipboard denials in sandboxed contexts.
    }
  };

  return (
    <div ref={rootRef} className="display-settings">
      <button
        ref={triggerRef}
        type="button"
        className={`transport-btn${effectiveFullRate ? ' border-amber-400/70 text-amber-200' : ''}`}
        data-testid="display-settings-toggle"
        aria-label="Display and safety settings"
        title="Display quality & preview flash safety"
        aria-controls={panelId}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Monitor />
        <span className="tool-name-detail">Display</span>
      </button>

      {open && (
        <section
          id={panelId}
          role="dialog"
          aria-label="Display and safety settings"
          data-testid="display-settings-panel"
          className="audio-popover display-settings-panel"
        >
          <div className="flex items-center justify-between border-b border-white/10 pb-1.5 mb-2">
            <strong className="text-xs font-mono-tech text-zinc-100">Display &amp; safety</strong>
            <span className="text-[10px] font-mono-tech text-zinc-400">Device only</span>
          </div>

          {qualityPreset && effectiveQualityPreset && onSelectQualityPreset && (
            <div className="mb-2.5 rounded border border-white/10 bg-black/45 p-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono-tech uppercase tracking-wider text-zinc-300">
                  Graphics quality
                </span>
                {qualityPreset === 'custom' && (
                  <span
                    data-testid="quality-preset-custom-badge"
                    className="rounded border border-cyan-400/40 bg-cyan-500/15 px-1.5 py-0.5 font-mono-tech text-[10px] text-cyan-200"
                  >
                    Custom
                  </span>
                )}
              </div>

              {(() => {
                const presetOptions = [
                  ['auto', 'Auto'],
                  ['performance', 'Perf'],
                  ['balanced', 'Balanced'],
                  ['cinematic', 'Cinematic'],
                ] as const;
                const activeIdx = presetOptions.findIndex(([id]) => id === qualityPreset);
                const focusIdx = activeIdx >= 0 ? activeIdx : 0;
                const handleGroupKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
                  const len = presetOptions.length;
                  let nextIdx: number | null = null;
                  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                    nextIdx = (focusIdx + 1) % len;
                  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                    nextIdx = (focusIdx - 1 + len) % len;
                  } else if (e.key === 'Home') {
                    nextIdx = 0;
                  } else if (e.key === 'End') {
                    nextIdx = len - 1;
                  }
                  if (nextIdx === null) return;
                  e.preventDefault();
                  const [nextId] = presetOptions[nextIdx];
                  onSelectQualityPreset(nextId);
                  presetBtnRefs.current[nextIdx]?.focus();
                };
                return (
                  <div
                    role="radiogroup"
                    aria-label="Graphics quality preset"
                    data-testid="quality-preset-bar"
                    onKeyDown={handleGroupKeyDown}
                    className="grid grid-cols-4 gap-1"
                  >
                    {presetOptions.map(([id, label], idx) => {
                      const selected = qualityPreset === id;
                      return (
                        <button
                          key={id}
                          ref={(el) => { presetBtnRefs.current[idx] = el; }}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          tabIndex={idx === focusIdx ? 0 : -1}
                          data-testid={`quality-preset-${id}`}
                          onClick={() => onSelectQualityPreset(id)}
                          className={`min-h-[34px] rounded border px-1.5 py-1 font-mono-tech text-[10px] transition cursor-pointer ${
                            selected
                              ? 'border-cyan-400/80 bg-cyan-500/25 text-cyan-100 font-bold'
                              : 'border-white/15 bg-black/50 text-zinc-300 hover:bg-white/10'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                );
              })()}

              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] font-mono-tech">
                <span data-testid="quality-effective-readout" className="text-cyan-200">
                  {formatQualityReadout({
                    preset: qualityPreset,
                    effectivePreset: effectiveQualityPreset,
                    tier: diagnostics?.tier ?? renderTier ?? 'high',
                  })}
                </span>
                {diagnostics && (
                  <span data-testid="quality-gpu-diagnostics" className="text-zinc-400">
                    {formatGpuDiagnosticsBadge({
                      status: diagnostics.gpuTimerStatus,
                      lastGpuMs: diagnostics.lastGpuMs,
                      disjoint: diagnostics.disjoint,
                    })}
                  </span>
                )}
              </div>

              {showBalancedOffer && (
                <div
                  data-testid="quality-try-balanced-banner"
                  className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 rounded border border-cyan-400/40 bg-cyan-950/50 px-2 py-1.5 text-[10px] text-cyan-100"
                >
                  <span>Your previous render flags were kept in Custom.</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="quality-try-balanced-btn"
                      onClick={() => onSelectQualityPreset('balanced')}
                      className="rounded border border-cyan-300/60 bg-cyan-500/25 px-2 py-1 font-mono-tech font-semibold text-cyan-100 hover:bg-cyan-500/40 cursor-pointer"
                    >
                      Try Balanced graphics
                    </button>
                    {onDismissBalancedOffer && (
                      <button
                        type="button"
                        data-testid="quality-dismiss-balanced-btn"
                        onClick={onDismissBalancedOffer}
                        className="rounded border border-white/15 bg-white/5 px-1.5 py-1 font-mono-tech text-zinc-300 hover:bg-white/15 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          <div
            data-testid="display-resolution-readout"
            className="mb-2 flex items-center justify-between gap-2 rounded border border-white/10 bg-black/40 px-2 py-1 font-mono-tech text-[10px] text-zinc-300"
          >
            <span className="text-zinc-400">UI resolution</span>
            <span className="text-cyan-200">
              {viewportRes.width}×{viewportRes.height} · {viewportRes.renderWidth}×{viewportRes.renderHeight} ({formatDprLabel(viewportRes.dpr)})
            </span>
          </div>

          <div className="space-y-2 text-[11px]">
            <label className="flex items-center gap-2 min-h-[44px] cursor-pointer text-zinc-200">
              <input
                type="checkbox"
                data-testid="render-true-colour-checkbox"
                checked={settings.trueColour}
                onChange={(e) => onChangeSettings({ trueColour: e.target.checked })}
                className="h-4 w-4 accent-cyan-400"
              />
              <span>
                True colour <span className="text-zinc-400">(bypasses cosmetic effects and bloom)</span>
              </span>
            </label>

            <label className="flex items-center gap-2 min-h-[44px] cursor-pointer text-zinc-200">
              <input
                type="checkbox"
                data-testid="render-reduced-effects-checkbox"
                checked={settings.reducedEffects}
                onChange={(e) => onChangeSettings({ reducedEffects: e.target.checked })}
                className="h-4 w-4 accent-cyan-400"
              />
              <span>
                Reduced effects <span className="text-zinc-400">(less bloom and decorative motion)</span>
              </span>
            </label>

            <div className="sr-only" role="status" aria-live="polite" data-testid="look-accessibility-status">
              {settings.trueColour
                ? 'True colour active. Cosmetic effects and bloom are bypassed.'
                : 'True colour inactive.'}
              {' '}
              {effectiveReducedEffects
                ? `Reduced effects active${reducedEffectsReason === 'low-tier'
                  ? ' automatically for this low-tier device.'
                  : reducedEffectsReason === 'reduced-motion'
                    ? ' automatically because reduced motion is enabled.'
                    : ' by device preference.'}`
                : 'Reduced effects inactive.'}
            </div>

            <label className="flex items-center gap-2 min-h-[44px] text-zinc-200">
              <input
                type="checkbox"
                data-testid="render-detailed-humans-checkbox"
                checked={settings.detailedHumans && !detailedHumanDisplay.suppression}
                disabled={Boolean(detailedHumanDisplay.suppression)}
                onChange={(e) => onChangeSettings({ detailedHumans: e.target.checked })}
                className="h-4 w-4 accent-cyan-400"
              />
              <span>
                Detailed humans
                {detailedHumanDisplay.suppression && <span className="block text-zinc-400">
                  {detailedHumanDisplay.suppression === 'xr'
                    ? 'Temporarily disabled during VR preview.'
                    : 'Needs a desktop graphics card at high quality.'}
                </span>}
              </span>
            </label>
            {showWebXrSetting && (
              <label className="flex items-center gap-2 min-h-[44px] cursor-pointer text-zinc-200">
                <input
                  type="checkbox"
                  data-testid="render-webxr-audience-checkbox"
                  checked={settings.webxrAudience}
                  onChange={(e) => onChangeSettings({ webxrAudience: e.target.checked })}
                  className="h-4 w-4 accent-cyan-400"
                />
                <span>
                  Immersive VR audience preview <span className="text-zinc-400">(experimental)</span>
                </span>
              </label>
            )}

            {!viewerMode && uiDensity && onChangeUiDensity && (
              <label className="flex items-center justify-between gap-2 min-h-[36px]">
                <span className="text-zinc-300 font-mono-tech">Studio toolbar</span>
                <select
                  aria-label="Studio toolbar density"
                  data-testid="ui-density-select"
                  value={uiDensity}
                  onChange={(e) => onChangeUiDensity(e.target.value as UiDensity)}
                  className="rounded border border-white/15 bg-black/70 px-2 py-1 text-[11px] text-zinc-100"
                >
                  <option value="focused">Focused (Build · Light · VR)</option>
                  <option value="full">Full studio bar</option>
                </select>
              </label>
            )}

            <label className="flex items-center justify-between gap-2 min-h-[36px]">
              <span className="text-zinc-300 font-mono-tech">Crowd motion</span>
              <select
                aria-label="Crowd dance pattern"
                data-testid="render-crowd-dance-select"
                value={settings.crowdDanceMode}
                onChange={(e) => onChangeSettings({ crowdDanceMode: e.target.value as CrowdDanceMode })}
                className="rounded border border-white/15 bg-black/70 px-2 py-1 text-[11px] text-zinc-100"
              >
                <option value="auto">Auto (show sections)</option>
                <option value="organic">Organic (H/M/L + 2× beat)</option>
                <option value="wave-lr">Wave (Left → Right)</option>
                <option value="ripple">Circular ripple</option>
                <option value="sync">Synced beat</option>
              </select>
            </label>

            <label className="flex items-center justify-between gap-2 min-h-[36px]">
              <span className="text-zinc-300 font-mono-tech">Wave speed</span>
              <select
                aria-label="Crowd wave frequency"
                data-testid="render-crowd-wave-rate-select"
                value={settings.crowdWaveRate}
                onChange={(e) => onChangeSettings({ crowdWaveRate: e.target.value as CrowdWaveRate })}
                className="rounded border border-white/15 bg-black/70 px-2 py-1 text-[11px] text-zinc-100"
              >
                <option value="slow">Slow</option>
                <option value="medium">Medium</option>
                <option value="fast">Fast</option>
              </select>
            </label>

            {crowdCastMode && onChangeCrowdCastMode && (
              <label className="flex items-center justify-between gap-2 min-h-[36px]">
                <span className="text-zinc-300 font-mono-tech">Crowd cast</span>
                <select
                  aria-label="Crowd cast mode"
                  data-testid="render-crowd-cast-select"
                  value={crowdCastMode}
                  onChange={(e) => onChangeCrowdCastMode(e.target.value as CrowdCastMode)}
                  className="rounded border border-white/15 bg-black/70 px-2 py-1 text-[11px] text-zinc-100"
                >
                  <option value="mixed">Characters + Steamboat Willie</option>
                  <option value="humans-only">Realistic humans only</option>
                </select>
              </label>
            )}

            <label className="flex items-center justify-between gap-2 min-h-[36px]">
              <span className="text-zinc-300 font-mono-tech">Phone frame rate</span>
              <select
                value={settings.phoneFrameRate}
                onChange={(e) => onChangeSettings({ phoneFrameRate: e.target.value as PhoneFrameRate })}
                className="rounded border border-white/15 bg-black/70 px-2 py-1 text-[11px] text-zinc-100"
              >
                <option value="auto">Automatic</option>
                <option value="full">Always full rate</option>
              </select>
            </label>

            <details
              data-testid="display-advanced-details"
              onToggle={() => {
                if (getDisplayDiagnostics) setDiagnostics(getDisplayDiagnostics());
              }}
              className="rounded border border-white/10 bg-black/35 px-2 py-1.5"
            >
              <summary
                data-testid="display-advanced-summary"
                className="cursor-pointer select-none font-mono-tech text-[11px] font-semibold text-zinc-200"
              >
                Advanced <span className="font-normal text-zinc-400">(bloom, AA &amp; experimental optics)</span>
              </summary>
              <div className="mt-2 space-y-2">
                <label className="flex items-center justify-between gap-2 min-h-[36px]">
                  <span className="text-zinc-300 font-mono-tech">Bloom</span>
                  <select
                    aria-label="Bloom quality"
                    data-testid="render-bloom-select"
                    value={settings.bloom}
                    onChange={(e) => onChangeSettings({ bloom: e.target.value as BloomMode })}
                    className="rounded border border-white/15 bg-black/70 px-2 py-1 text-[11px] text-zinc-100"
                  >
                    <option value="auto">Auto (default)</option>
                    <option value="full">Full resolution</option>
                    <option value="half">Half resolution</option>
                    <option value="off">Off (bypass)</option>
                  </select>
                </label>

                <label className="flex items-center justify-between gap-2 min-h-[36px]">
                  <span className="text-zinc-300 font-mono-tech">Antialiasing</span>
                  <select
                    aria-label="Antialiasing mode"
                    data-testid="render-aa-select"
                    value={settings.aa}
                    onChange={(e) => onChangeSettings({ aa: e.target.value as AaMode })}
                    className="rounded border border-white/15 bg-black/70 px-2 py-1 text-[11px] text-zinc-100"
                  >
                    <option value="auto">Auto (MSAA 2×)</option>
                    <option value="msaa">MSAA 2×</option>
                    <option value="fxaa">FXAA (post-output)</option>
                    <option value="none">Off</option>
                  </select>
                </label>

                <label className="flex items-center gap-2 min-h-[44px] cursor-pointer text-zinc-200">
                  <input
                    type="checkbox"
                    data-testid="render-atmosphere-checkbox"
                    checked={settings.lookAtmosphere}
                    onChange={(e) => onChangeSettings({ lookAtmosphere: e.target.checked })}
                    className="h-4 w-4 accent-cyan-400"
                  />
                  <span>
                    Coloured atmospheric depth <span className="text-zinc-400">(default)</span>
                  </span>
                </label>

                <label className="flex items-center gap-2 min-h-[44px] cursor-pointer text-zinc-200">
                  <input
                    type="checkbox"
                    data-testid="render-neon-frame-checkbox"
                    checked={settings.lookNeonFrame}
                    onChange={(e) => onChangeSettings({ lookNeonFrame: e.target.checked })}
                    className="h-4 w-4 accent-cyan-400"
                  />
                  <span>
                    Neon architectural framing <span className="text-zinc-400">(default)</span>
                  </span>
                </label>

                <label className="flex items-center gap-2 min-h-[44px] cursor-pointer text-zinc-200">
                  <input
                    type="checkbox"
                    data-testid="render-falling-co2-checkbox"
                    checked={settings.fallingCo2}
                    onChange={(e) => onChangeSettings({ fallingCo2: e.target.checked })}
                    className="h-4 w-4 accent-cyan-400"
                  />
                  <span>
                    Falling CO2 plume <span className="text-zinc-400">(stylised approximation)</span>
                  </span>
                </label>

                <label className="flex items-center gap-2 min-h-[44px] cursor-pointer text-zinc-200">
                  <input
                    type="checkbox"
                    data-testid="render-prism-pools-checkbox"
                    checked={settings.prismPools}
                    onChange={(e) => onChangeSettings({ prismPools: e.target.checked })}
                    className="h-4 w-4 accent-cyan-400"
                  />
                  <span>
                    Prism floor projections <span className="text-zinc-400">(Cinematic)</span>
                  </span>
                </label>

                <label className="flex items-center gap-2 min-h-[44px] cursor-pointer text-zinc-200">
                  <input
                    type="checkbox"
                    data-testid="render-led-angular-checkbox"
                    checked={settings.ledAngularResponse}
                    onChange={(e) => onChangeSettings({ ledAngularResponse: e.target.checked })}
                    className="h-4 w-4 accent-cyan-400"
                  />
                  <span>
                    LED wall viewing-angle response <span className="text-zinc-400">(Balanced+)</span>
                  </span>
                </label>

                <label className="flex items-center gap-2 min-h-[44px] cursor-pointer text-zinc-200">
                  <input
                    type="checkbox"
                    data-testid="render-deck-sheen-checkbox"
                    checked={settings.deckSheen}
                    onChange={(e) => onChangeSettings({ deckSheen: e.target.checked })}
                    className="h-4 w-4 accent-cyan-400"
                  />
                  <span>
                    Deck sheen response <span className="text-zinc-400">(Balanced+)</span>
                  </span>
                </label>

                <label className="flex items-center gap-2 min-h-[44px] cursor-pointer text-zinc-200">
                  <input
                    type="checkbox"
                    data-testid="render-crowd-lighting-checkbox"
                    checked={settings.crowdLighting}
                    onChange={(e) => onChangeSettings({ crowdLighting: e.target.checked })}
                    className="h-4 w-4 accent-cyan-400"
                  />
                  <span>
                    Crowd show-light response <span className="text-zinc-400">(Balanced+)</span>
                  </span>
                </label>

                <label className="flex items-center gap-2 min-h-[44px] cursor-pointer text-zinc-200">
                  <input
                    type="checkbox"
                    data-testid="render-lit-puffs-checkbox"
                    checked={settings.litPuffs}
                    onChange={(e) => onChangeSettings({ litPuffs: e.target.checked })}
                    className="h-4 w-4 accent-cyan-400"
                  />
                  <span>
                    Locally beam-lit smoke &amp; CO2 puffs <span className="text-zinc-400">(Cinematic)</span>
                  </span>
                </label>

                <label className="flex items-center gap-2 min-h-[44px] cursor-pointer text-zinc-200">
                  <input
                    type="checkbox"
                    data-testid="render-ilda-scan-energy-checkbox"
                    checked={settings.ildaScanEnergy}
                    onChange={(e) => onChangeSettings({ ildaScanEnergy: e.target.checked })}
                    className="h-4 w-4 accent-cyan-400"
                  />
                  <span>
                    ILDA laser scan-energy ribbons <span className="text-zinc-400">(Cinematic)</span>
                  </span>
                </label>

                <div
                  data-testid="cinematic-depth-section"
                  className="border-t border-white/10 pt-2 space-y-1.5"
                >
                  <div className="font-mono-tech text-[10px] uppercase tracking-wider text-cyan-300/90">
                    Cinematic depth
                  </div>

                  <label className={`flex items-center gap-2 min-h-[40px] text-zinc-200 ${cinematicSuppressed ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
                    <input
                      type="checkbox"
                      data-testid="render-depth-fx-checkbox"
                      checked={Boolean(cinematicFlags?.depthFx) && !cinematicSuppressed}
                      disabled={cinematicSuppressed}
                      onChange={(e) => onChangeSettings({ depthFx: e.target.checked })}
                      className="h-4 w-4 accent-cyan-400"
                    />
                    <span>
                      Depth-aware beams &amp; smoke <span className="text-zinc-400">(Cinematic)</span>
                    </span>
                  </label>

                  <label className={`flex items-center gap-2 min-h-[40px] text-zinc-200 ${cinematicSuppressed ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
                    <input
                      type="checkbox"
                      data-testid="render-contact-ao-checkbox"
                      checked={Boolean(cinematicFlags?.contactAo) && !cinematicSuppressed}
                      disabled={cinematicSuppressed}
                      onChange={(e) => onChangeSettings({ contactAo: e.target.checked })}
                      className="h-4 w-4 accent-cyan-400"
                    />
                    <span>
                      Contact AO <span className="text-zinc-400">(Cinematic)</span>
                    </span>
                  </label>

                  <label className={`flex items-center gap-2 min-h-[40px] text-zinc-200 ${cinematicSuppressed ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
                    <input
                      type="checkbox"
                      data-testid="render-hero-shadows-checkbox"
                      checked={Boolean(cinematicFlags?.heroShadows) && !cinematicSuppressed}
                      disabled={cinematicSuppressed}
                      onChange={(e) => onChangeSettings({ heroShadows: e.target.checked })}
                      className="h-4 w-4 accent-cyan-400"
                    />
                    <span>
                      Hero shadows <span className="text-zinc-400">(Cinematic, 2 proxy spots)</span>
                    </span>
                  </label>

                  {cinematicSuppressedReason && (
                    <p className="text-[10px] text-zinc-400 font-mono-tech">{cinematicSuppressedReason}</p>
                  )}

                  {diagnostics?.cinematic?.active && (
                    <div
                      data-testid="cinematic-diagnostics-readout"
                      className="rounded border border-white/10 bg-black/50 px-2 py-1.5 font-mono-tech text-[10px] text-zinc-300 space-y-0.5"
                    >
                      {formatCinematicDiagnosticsLines(diagnostics.cinematic).map((line, i) => (
                        <div key={i}>{line}</div>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    data-testid="copy-display-diagnostics-btn"
                    onClick={() => { void handleCopyDiagnosticsReport(); }}
                    className="mt-1 w-full rounded border border-white/15 bg-white/5 hover:bg-white/10 px-2 py-1.5 font-mono-tech text-[10px] text-zinc-200 cursor-pointer"
                  >
                    {diagCopied ? 'Diagnostics copied' : 'Copy diagnostics report'}
                  </button>
                </div>
              </div>
            </details>

            {!viewerMode && concertOptics && (
              <details
                data-testid="concert-optics-details"
                className="rounded border border-cyan-400/20 bg-black/40 px-2 py-1.5"
              >
                <summary className="cursor-pointer select-none font-mono-tech text-[11px] font-semibold text-cyan-200">
                  Concert optics &amp; pixel FX <span className="font-normal text-zinc-400">(show v22)</span>
                </summary>
                <div className="mt-2 space-y-2">
                  <label className="flex items-center justify-between gap-2 min-h-[34px]">
                    <span className="text-zinc-300 font-mono-tech">Gobo pattern</span>
                    <select
                      aria-label="Gobo projection pattern"
                      data-testid="optics-gobo-select"
                      value={concertOptics.state.goboSlot}
                      onChange={(e) => concertOptics.onChange({ goboSlot: Number(e.target.value) })}
                      className="rounded border border-white/15 bg-black/70 px-1.5 py-1 text-[11px] text-zinc-100"
                    >
                      {GOBO_UI_OPTIONS.map(([id, label]) => (
                        <option key={id} value={id}>{label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center justify-between gap-2 min-h-[34px]">
                    <span className="text-zinc-300 font-mono-tech">Scenery</span>
                    <select
                      aria-label="Optical scenery preset"
                      data-testid="optics-scenery-select"
                      value={concertOptics.state.scenery}
                      onChange={(e) => concertOptics.onChange({ scenery: e.target.value as LegacyOpticalSceneryPresetId })}
                      className="rounded border border-white/15 bg-black/70 px-1.5 py-1 text-[11px] text-zinc-100"
                    >
                      {SCENERY_UI_OPTIONS.map(([id, label]) => (
                        <option key={id} value={id}>{label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-2 min-h-[36px] cursor-pointer text-zinc-200">
                    <input
                      type="checkbox"
                      data-testid="optics-mirror-ball-checkbox"
                      checked={concertOptics.state.mirrorBall}
                      onChange={(e) => concertOptics.onChange({ mirrorBall: e.target.checked })}
                      className="h-4 w-4 accent-cyan-400"
                    />
                    <span>Disco mirror ball &amp; room dots</span>
                  </label>
                  <label className="flex items-center gap-2 min-h-[36px] cursor-pointer text-zinc-200">
                    <input
                      type="checkbox"
                      data-testid="optics-height-haze-checkbox"
                      checked={concertOptics.state.heightHaze}
                      onChange={(e) => concertOptics.onChange({ heightHaze: e.target.checked, venueGrounding: e.target.checked })}
                      className="h-4 w-4 accent-cyan-400"
                    />
                    <span>Height haze &amp; venue grounding</span>
                  </label>
                  <label className="flex items-center gap-2 min-h-[36px] cursor-pointer text-zinc-200">
                    <input
                      type="checkbox"
                      data-testid="optics-ballad-phones-checkbox"
                      checked={concertOptics.state.balladPhones}
                      onChange={(e) => concertOptics.onChange({ balladPhones: e.target.checked })}
                      className="h-4 w-4 accent-cyan-400"
                    />
                    <span>Audience ballad phones / lighters</span>
                  </label>
                  <label className="flex items-center gap-2 min-h-[36px] cursor-pointer text-zinc-200">
                    <input
                      type="checkbox"
                      data-testid="optics-confetti-checkbox"
                      checked={concertOptics.state.confetti}
                      onChange={(e) => concertOptics.onChange({ confetti: e.target.checked })}
                      className="h-4 w-4 accent-cyan-400"
                    />
                    <span>Confetti burst</span>
                  </label>
                  <div className="border-t border-white/10 pt-2 space-y-1.5">
                    <div className="font-mono-tech text-[10px] uppercase tracking-wider text-cyan-300/90">
                      Multi-cell Pixel FX (flash-governed ≤ 3 Hz)
                    </div>
                    <label className="flex items-center justify-between gap-2 min-h-[32px]">
                      <span className="text-zinc-300 font-mono-tech">Effect</span>
                      <select
                        aria-label="Pixel FX effect"
                        data-testid="optics-pixelfx-effect-select"
                        value={concertOptics.state.pixelFx.effect}
                        onChange={(e) => concertOptics.onChange({ pixelFx: { effect: e.target.value as PixelFxEffect } })}
                        className="rounded border border-white/15 bg-black/70 px-1.5 py-1 text-[11px] text-zinc-100"
                      >
                        <option value="off">Off (uniform)</option>
                        <option value="chase">Chase</option>
                        <option value="wave">Wave</option>
                        <option value="center-out">Center-out</option>
                        <option value="rainbow">Rainbow</option>
                        <option value="sparkle">Sparkle</option>
                        <option value="audio-meter">Audio meter</option>
                      </select>
                    </label>
                    {concertOptics.state.pixelFx.effect !== 'off' && (
                      <>
                        <label className="flex items-center justify-between gap-2 min-h-[32px]">
                          <span className="text-zinc-300 font-mono-tech">Direction</span>
                          <select
                            aria-label="Pixel FX direction"
                            data-testid="optics-pixelfx-direction-select"
                            value={concertOptics.state.pixelFx.direction}
                            onChange={(e) => concertOptics.onChange({ pixelFx: { direction: e.target.value as PixelFxDirection } })}
                            className="rounded border border-white/15 bg-black/70 px-1.5 py-1 text-[11px] text-zinc-100"
                          >
                            <option value="forward">Forward</option>
                            <option value="reverse">Reverse</option>
                            <option value="bounce">Bounce</option>
                            <option value="radial">Radial</option>
                          </select>
                        </label>
                        <label className="flex items-center justify-between gap-2 min-h-[32px]">
                          <span className="text-zinc-300 font-mono-tech">Color</span>
                          <select
                            aria-label="Pixel FX color mode"
                            data-testid="optics-pixelfx-color-select"
                            value={concertOptics.state.pixelFx.colorMode}
                            onChange={(e) => concertOptics.onChange({ pixelFx: { colorMode: e.target.value as PixelFxColorMode } })}
                            className="rounded border border-white/15 bg-black/70 px-1.5 py-1 text-[11px] text-zinc-100"
                          >
                            <option value="fixture">Fixture</option>
                            <option value="accent">Accent blend</option>
                            <option value="rainbow">Rainbow</option>
                          </select>
                        </label>
                        <label className="flex items-center justify-between gap-2 min-h-[32px]">
                          <span className="text-zinc-300 font-mono-tech">Target</span>
                          <select
                            aria-label="Pixel FX target fixtures"
                            data-testid="optics-pixelfx-target-select"
                            value={concertOptics.state.pixelFx.target}
                            onChange={(e) => concertOptics.onChange({ pixelFx: { target: e.target.value as PixelFxTarget } })}
                            className="rounded border border-white/15 bg-black/70 px-1.5 py-1 text-[11px] text-zinc-100"
                          >
                            <option value="all">All pixel fixtures</option>
                            <option value="pixel-bars">Pixel bars (X4 / PXL)</option>
                            <option value="auras">Auras (MAC Aura XIP)</option>
                            <option value="hex">Hex (Spiider / Rogue)</option>
                            <option value="jdc">JDC1 strobes</option>
                          </select>
                        </label>
                        <label className="flex items-center justify-between gap-2 min-h-[30px]">
                          <span className="text-zinc-300 font-mono-tech">
                            Speed ({concertOptics.state.pixelFx.speedHz.toFixed(2)} Hz)
                          </span>
                          <input
                            type="range"
                            aria-label="Pixel FX speed in hertz"
                            data-testid="optics-pixelfx-speed-input"
                            min={0.05}
                            max={3.0}
                            step={0.05}
                            value={concertOptics.state.pixelFx.speedHz}
                            onChange={(e) => concertOptics.onChange({ pixelFx: { speedHz: Number(e.target.value) } })}
                            className="w-28 accent-cyan-400"
                          />
                        </label>
                        <label className="flex items-center justify-between gap-2 min-h-[30px]">
                          <span className="text-zinc-300 font-mono-tech">
                            Width ({Math.round(concertOptics.state.pixelFx.width * 100)}%)
                          </span>
                          <input
                            type="range"
                            aria-label="Pixel FX pulse width"
                            data-testid="optics-pixelfx-width-input"
                            min={0.05}
                            max={1.0}
                            step={0.05}
                            value={concertOptics.state.pixelFx.width}
                            onChange={(e) => concertOptics.onChange({ pixelFx: { width: Number(e.target.value) } })}
                            className="w-28 accent-cyan-400"
                          />
                        </label>
                      </>
                    )}
                  </div>
                  <label className="flex items-center gap-2 min-h-[36px] cursor-pointer text-zinc-200 border-t border-white/10 pt-1.5">
                    <input
                      type="checkbox"
                      data-testid="optics-glare-checkbox"
                      checked={concertOptics.state.glare}
                      onChange={(e) => concertOptics.onChange({ glare: e.target.checked })}
                      className="h-4 w-4 accent-cyan-400"
                    />
                    <span>Lens glare coronas <span className="text-zinc-400">(session)</span></span>
                  </label>
                </div>
              </details>
            )}
          </div>

          <div className="mt-3 border-t border-white/10 pt-2.5 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-mono-tech">
              <ShieldAlert className={`w-3.5 h-3.5 shrink-0 ${effectiveFullRate ? 'text-amber-300' : 'text-emerald-300'}`} aria-hidden="true" />
              <span className={effectiveFullRate ? 'text-amber-200 font-bold' : 'text-emerald-200'}>
                {effectiveFullRate
                  ? 'Full-rate strobe preview active (session only)'
                  : 'Preview flash limiter active (≤ 3 flashes/s)'}
              </span>
            </div>

            <label className={`flex items-start gap-2 min-h-[44px] text-[11px] ${fullRateDisabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
              <input
                ref={fullRateCheckboxRef}
                type="checkbox"
                data-testid="full-rate-strobe-checkbox"
                checked={fullRateOptIn && !fullRateDisabled}
                disabled={fullRateDisabled}
                aria-describedby={warningId}
                onChange={(e) => {
                  if (e.target.checked) {
                    setConfirmOpen(true);
                  } else {
                    onSetFullRateOptIn(false);
                  }
                }}
                className="mt-0.5 h-4 w-4 accent-amber-400 shrink-0"
              />
              <span className="text-zinc-100 font-medium">
                Full-rate strobe preview <span className="text-zinc-400 font-normal">(session only)</span>
              </span>
            </label>

            {fullRateDisabledReason && (
              <p className="text-[10px] text-amber-200/90 font-mono-tech" role="status">
                {fullRateDisabledReason}
              </p>
            )}

            <p id={warningId} className="text-[10px] leading-relaxed text-zinc-400">
              Full-rate preview can produce rapid flashing (above 3 flashes per second) that may trigger
              seizures or other symptoms in people with photosensitive epilepsy. This changes the on-screen
              preview only; physical DMX output is unaffected. Source-event limiting covers StageForge
              strobes, laser blanking, ILDA shimmer, LED beat/bar flashes, blinders, and rapid cue changes;
              uploaded video, animated ILDA clips, and camera motion are outside source-event limiting.
            </p>
          </div>
        </section>
      )}

      {confirmOpen && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="full-rate-strobe-title"
          aria-describedby="full-rate-strobe-desc"
          data-testid="full-rate-strobe-confirm"
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-amber-400/70 bg-zinc-950 p-4 shadow-2xl space-y-3">
            <div className="flex items-center gap-2 text-amber-300">
              <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
              <h2 id="full-rate-strobe-title" className="text-sm font-bold">
                Enable full-rate strobe preview?
              </h2>
            </div>
            <p id="full-rate-strobe-desc" className="text-xs leading-relaxed text-zinc-200">
              Shows strobes and laser flicker at their real rate (above 3 flashes per second).
              This can trigger seizures or other symptoms in people with photosensitive epilepsy.
              This setting applies to the on-screen preview for this session only and resets on reload.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                ref={cancelConfirmRef}
                type="button"
                data-testid="full-rate-strobe-cancel"
                onClick={() => {
                  setConfirmOpen(false);
                  fullRateCheckboxRef.current?.focus();
                }}
                className="rounded-lg border border-white/20 bg-white/10 hover:bg-white/20 px-3 py-2 text-xs font-medium text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                ref={enableConfirmRef}
                type="button"
                data-testid="full-rate-strobe-enable"
                onClick={() => {
                  setConfirmOpen(false);
                  onSetFullRateOptIn(true);
                  fullRateCheckboxRef.current?.focus();
                }}
                className="rounded-lg border border-amber-400/80 bg-amber-600 hover:bg-amber-500 px-3 py-2 text-xs font-bold text-black cursor-pointer"
              >
                Enable for this session
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
