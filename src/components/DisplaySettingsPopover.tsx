import React, { useId, useRef, useState } from 'react';
import { Monitor } from 'lucide-react';
import type { DetailedHumanDisplay } from '../engine/detailedHumans';
import type { CrowdCastMode } from '../data/crowdPlacement';
import type { RenderSettings } from '../engine/renderSettings';
import type { RenderTier } from '../engine/hardwareMaterials';
import type { GpuTimerStatus } from '../engine/renderProbe';
import type {
  CinematicDepthFlags,
  ConcreteQualityPreset,
  QualityPreset,
} from '../engine/qualityPolicy';
import type { CinematicPipelineDiagnostics } from '../engine/engineRuntime';
import type { UiDensity } from '../data/uiDensity';
import type { ConcertOpticsUiPatch, ConcertOpticsUiState } from '../input/useConcertOptics';
import { deferredComponent } from './deferred';
import { ErrorBoundary } from './ErrorBoundary';

const DeferredDisplaySettingsPanel = deferredComponent(() =>
  import('./DisplaySettingsPanel').then((m) => m.DisplaySettingsPanel),
);

export type ConcertOpticsControlState = ConcertOpticsUiState;

export interface ConcertOpticsControlProps {
  state: ConcertOpticsControlState;
  onChange: (patch: ConcertOpticsUiPatch) => void;
}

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
  calmLights?: boolean;
  onChangeCalmLights?: (on: boolean) => void;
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
export const DisplaySettingsPopover: React.FC<DisplaySettingsPopoverProps> = (props) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const warmPanel = () => {
    void DeferredDisplaySettingsPanel.preload().catch(() => {});
  };

  return (
    <div ref={rootRef} className="display-settings">
      <button
        ref={triggerRef}
        type="button"
        className={`transport-btn${props.effectiveFullRate ? ' border-amber-400/70 text-amber-200' : ''}`}
        data-testid="display-settings-toggle"
        aria-label="Display and safety settings"
        title="Display quality & preview flash safety"
        aria-controls={panelId}
        aria-expanded={open}
        onPointerEnter={warmPanel}
        onFocus={warmPanel}
        onPointerDown={warmPanel}
        onClick={() => setOpen((v) => !v)}
      >
        <Monitor />
        <span className="tool-name-detail">Display</span>
      </button>

      {open && (
        <ErrorBoundary label="Display settings" onReset={() => setOpen(false)}>
          <DeferredDisplaySettingsPanel
            {...props}
            panelId={panelId}
            rootRef={rootRef}
            triggerRef={triggerRef}
            onClose={() => setOpen(false)}
          />
        </ErrorBoundary>
      )}
    </div>
  );
};
