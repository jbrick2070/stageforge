import { useCallback, useMemo, useState } from 'react';
import {
  cloneConcertOptics,
  DEFAULT_CONCERT_OPTICS,
  fromOpticalSceneryPresetId,
  isDefaultConcertOptics,
  normalizeConcertOptics,
  toOpticalSceneryPresetId,
  type ConcertOptics,
  type ConcertOpticsPixelFx,
  type LegacyOpticalSceneryPresetId,
} from '../data/concertOptics';
import type { DetroitOpticsSummary } from '../engine/concertOpticsDirector';

export interface ConcertOpticsUiState {
  goboSlot: number;
  goboFocus: number;
  scenery: LegacyOpticalSceneryPresetId;
  mirrorBall: boolean;
  mirrorBallRpm: number;
  heightHaze: boolean;
  venueGrounding: boolean;
  venueTrimSheets: boolean;
  balladPhones: boolean;
  pixelFx: ConcertOpticsPixelFx;
  confetti: boolean;
  /** Session-only display preference; never serialized into ShowState or undo history. */
  glare: boolean;
}

export interface ConcertOpticsUiPatch {
  goboSlot?: number;
  goboFocus?: number;
  scenery?: LegacyOpticalSceneryPresetId | ConcertOptics['scenery'];
  mirrorBall?: boolean;
  mirrorBallRpm?: number;
  heightHaze?: boolean;
  venueGrounding?: boolean;
  venueTrimSheets?: boolean;
  balladPhones?: boolean;
  pixelFx?: Partial<ConcertOpticsPixelFx>;
  confetti?: boolean;
  glare?: boolean;
}

export interface UseConcertOpticsOptions {
  authoredOptics: ConcertOptics | undefined;
  onCommitAuthoredOptics: (next: ConcertOptics | undefined) => void;
  onChangeSessionGlare: (enabled: boolean) => void;
}

/**
 * Single React owner for Studio Concert Optics:
 * - Persisted optics live strictly on `ShowState.concertOptics` (undoable, cueable, local-design v7).
 * - Session-only `glare` stays local to the browser session and never enters `ShowState` or history.
 * - Runtime Detroit Concert act overrides display in the controls without mutating user `ShowState`.
 */
export function useConcertOptics({
  authoredOptics,
  onCommitAuthoredOptics,
  onChangeSessionGlare,
}: UseConcertOpticsOptions) {
  const [glare, setGlare] = useState(true);
  const [detroitOverlay, setDetroitOverlay] = useState<DetroitOpticsSummary | null>(null);

  const effectiveAuthored = useMemo(
    () => (authoredOptics ? normalizeConcertOptics(authoredOptics) : cloneConcertOptics(DEFAULT_CONCERT_OPTICS)),
    [authoredOptics],
  );

  const state = useMemo<ConcertOpticsUiState>(() => {
    if (detroitOverlay) {
      return {
        goboSlot: detroitOverlay.goboSlot,
        goboFocus: effectiveAuthored.gobo.focus,
        scenery: detroitOverlay.scenery,
        mirrorBall: detroitOverlay.mirrorBall,
        mirrorBallRpm: effectiveAuthored.mirrorBall.rpm,
        heightHaze: detroitOverlay.heightHaze,
        venueGrounding: detroitOverlay.venueGrounding,
        venueTrimSheets: detroitOverlay.venueGrounding,
        balladPhones: detroitOverlay.balladPhones,
        pixelFx: effectiveAuthored.pixelFx,
        confetti: effectiveAuthored.confetti.enabled,
        glare,
      };
    }
    return {
      goboSlot: effectiveAuthored.gobo.slot,
      goboFocus: effectiveAuthored.gobo.focus,
      scenery: toOpticalSceneryPresetId(effectiveAuthored.scenery),
      mirrorBall: effectiveAuthored.mirrorBall.enabled,
      mirrorBallRpm: effectiveAuthored.mirrorBall.rpm,
      heightHaze: effectiveAuthored.heightHaze,
      venueGrounding: effectiveAuthored.venueGrounding.enabled,
      venueTrimSheets: effectiveAuthored.venueGrounding.trimSheets,
      balladPhones: effectiveAuthored.balladPhones,
      pixelFx: effectiveAuthored.pixelFx,
      confetti: effectiveAuthored.confetti.enabled,
      glare,
    };
  }, [detroitOverlay, effectiveAuthored, glare]);

  const onChange = useCallback((patch: ConcertOpticsUiPatch) => {
    if (patch.glare !== undefined) {
      setGlare(patch.glare);
      onChangeSessionGlare(patch.glare);
    }
    const touchesPersisted =
      patch.goboSlot !== undefined ||
      patch.goboFocus !== undefined ||
      patch.scenery !== undefined ||
      patch.mirrorBall !== undefined ||
      patch.mirrorBallRpm !== undefined ||
      patch.heightHaze !== undefined ||
      patch.venueGrounding !== undefined ||
      patch.venueTrimSheets !== undefined ||
      patch.balladPhones !== undefined ||
      patch.pixelFx !== undefined ||
      patch.confetti !== undefined;
    if (!touchesPersisted) return;

    // If user manually edits optics while a Detroit act overlay is shown, start from the displayed values
    // and clear the runtime Detroit overlay so the user's explicit edit takes over cleanly.
    const base = detroitOverlay
      ? normalizeConcertOptics({
          ...effectiveAuthored,
          scenery: fromOpticalSceneryPresetId(detroitOverlay.scenery),
          gobo: { ...effectiveAuthored.gobo, slot: detroitOverlay.goboSlot },
          heightHaze: detroitOverlay.heightHaze,
          venueGrounding: { enabled: detroitOverlay.venueGrounding, trimSheets: detroitOverlay.venueGrounding },
          mirrorBall: { ...effectiveAuthored.mirrorBall, enabled: detroitOverlay.mirrorBall },
          balladPhones: detroitOverlay.balladPhones,
        })
      : cloneConcertOptics(effectiveAuthored);
    if (detroitOverlay) setDetroitOverlay(null);

    const next = normalizeConcertOptics({
      scenery: patch.scenery !== undefined ? fromOpticalSceneryPresetId(patch.scenery) : base.scenery,
      gobo: {
        slot: patch.goboSlot !== undefined ? patch.goboSlot : base.gobo.slot,
        focus: patch.goboFocus !== undefined ? patch.goboFocus : base.gobo.focus,
      },
      heightHaze: patch.heightHaze !== undefined ? patch.heightHaze : base.heightHaze,
      venueGrounding: {
        enabled: patch.venueGrounding !== undefined ? patch.venueGrounding : base.venueGrounding.enabled,
        trimSheets: patch.venueTrimSheets !== undefined
          ? patch.venueTrimSheets
          : (patch.venueGrounding !== undefined ? patch.venueGrounding : base.venueGrounding.trimSheets),
      },
      mirrorBall: {
        enabled: patch.mirrorBall !== undefined ? patch.mirrorBall : base.mirrorBall.enabled,
        rpm: patch.mirrorBallRpm !== undefined ? patch.mirrorBallRpm : base.mirrorBall.rpm,
      },
      balladPhones: patch.balladPhones !== undefined ? patch.balladPhones : base.balladPhones,
      pixelFx: patch.pixelFx ? { ...base.pixelFx, ...patch.pixelFx } : base.pixelFx,
      confetti: {
        enabled: patch.confetti !== undefined ? patch.confetti : base.confetti.enabled,
      },
    });
    onCommitAuthoredOptics(isDefaultConcertOptics(next) ? undefined : next);
  }, [detroitOverlay, effectiveAuthored, onChangeSessionGlare, onCommitAuthoredOptics]);

  const setDetroitRuntimeOverlay = useCallback((summary: DetroitOpticsSummary | null) => {
    setDetroitOverlay(summary);
  }, []);

  return {
    state,
    onChange,
    setDetroitRuntimeOverlay,
  };
}
