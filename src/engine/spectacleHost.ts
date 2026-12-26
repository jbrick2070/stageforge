import type * as THREE from 'three';
import type { AssetBundleReference } from '../data/bundleAssets';
import type { PreviewFlashState } from './previewFlash';
import { createSpectacleRuntime } from '../spectacle/core/spectacleRuntime';
import type { SpectacleHostBridge, SpectacleRuntime, SpectacleXrEyeStats } from '../spectacle/core/spectacleTypes';
import type { SpectacleDocument } from '../types/spectacleTypes';
import type { ShowTimeline } from '../data/showFile';
import type { ShowCue } from '../types/show';
import type { FixtureGearPreview } from './fixtureModels';

/**
 * Wave F engine-side spectacle adapter (lazy, `0 B` in the startup closures; loaded by
 * `StageEngine.setSpectacleDocument`). It is the ONLY place that touches engine fields: the lazy runtime receives a
 * NARROW FROZEN facade (`FL1`) with read-only getters, never the engine itself, so no spectacle code can reach
 * engine methods, output buffers or network/desktop senders.
 */

/** Engine fields the adapter reads (structural; `StageEngine` keeps them private/declared). */
interface EngineSpectacleFields {
  readonly disposed: boolean;
  readonly scene: THREE.Scene;
  readonly camera: THREE.Camera;
  readonly previewFlashState: PreviewFlashState;
  readonly renderTier?: string;
  readonly webXrLease?: unknown;
  readonly xrShowLighting?: boolean;
  readonly offlineSession?: boolean;
  readonly modelCache?: { gear?: FixtureGearPreview };
  readonly movingFixtures: Parameters<FixtureGearPreview['setTargets']>[0];
  /** Previous XR frame's per-eye maxima, written after each XR frame (so read before the next `info.reset()`). */
  readonly webXrMaxEyeCalls?: number;
  readonly webXrMaxEyeTriangles?: number;
  spectacleMaster?: number;
  spectacleEasy?: boolean;
  readonly currentState?: { readonly masterDimmer: number };
  spectacleShowClock?: { readonly current: { playhead(): number; readonly timeline?: ShowTimeline } };
  /** F2: App's cue-list ref (read-only; `cue.spectacle` bindings fired by timeline events). */
  readonly spectacleCues?: { readonly current: readonly ShowCue[] };
  /** F2: the EXISTING live DMX RX monitor (renderer-only preview levels). Read via `read()` only — never written. */
  readonly artNetPreview?: { read(universe: number, now: number): { readonly data: Uint8Array } | null } | null;
  spectacle?: SpectacleRuntime;
  spectacleInput?: [SpectacleDocument | null | undefined, AssetBundleReference | null | undefined];
}

const NO_CUES: readonly ShowCue[] = Object.freeze([]);

/** Build the frozen read-only host facade handed to `createSpectacleRuntime`. */
export function createSpectacleHostBridge(engine: object): SpectacleHostBridge {
  const e = engine as EngineSpectacleFields;
  const eye = { calls: 0, tris: 0 };
  return Object.freeze({
    get scene() { return e.scene; },
    get camera() { return e.camera; },
    get previewFlashState() { return e.previewFlashState; },
    get spectacleMaster() {
      if (e.spectacleEasy) {
        if (e.webXrLease || e.xrShowLighting) return 0;
        return (e.spectacleMaster ?? 1) * (e.currentState?.masterDimmer ?? 1);
      }
      return e.spectacleMaster;
    },
    get spectacleEasy() { return Boolean(e.spectacleEasy); },
    get renderTier() { return e.renderTier; },
    get webXrLease() { return Boolean(e.webXrLease); },
    get xrShowMode() { return Boolean(e.xrShowLighting || e.webXrLease); },
    get offlineSession() { return e.offlineSession; },
    get xrPerEyeStats(): SpectacleXrEyeStats {
      eye.calls = e.webXrMaxEyeCalls ?? 0;
      eye.tris = e.webXrMaxEyeTriangles ?? 0;
      return eye;
    },
    get showPlayheadMs() {
      const ms = e.spectacleShowClock?.current.playhead() ?? 0;
      return Number.isFinite(ms) ? ms : 0;
    },
    get timeline() { return e.spectacleShowClock?.current.timeline; },
    get cues() { return e.spectacleCues?.current ?? NO_CUES; },
    /**
     * F2 RX-ONLY preview read of one slot (`1..512`) of the live DMX input monitor, `0..1`. Never writes, never sends;
     * the runtime calls it only while RX preview is enabled (off by default).
     */
    readPreviewDmxSlot(universe: number, slot: number): number {
      if (!Number.isInteger(universe) || !Number.isInteger(slot) || slot < 1 || slot > 512) return 0;
      const v = e.artNetPreview?.read(universe, performance.now())?.data[slot - 1];
      return typeof v === 'number' ? v / 255 : 0;
    },
  });
}

/**
 * Create the runtime on the first non-null document (never after dispose) and always prepare the LATEST
 * document/assets the engine holds (a null or edited document set while the lazy load is in flight wins).
 */
export default async function syncEngineSpectacle(engine: object): Promise<void> {
  const e = engine as EngineSpectacleFields;
  if (e.disposed) return;
  const [doc, assets] = e.spectacleInput ?? [];
  const hadLagoon = e.spectacle?.getGroup().getObjectByName('spectacle-lagoon-venue');
  if (doc && !e.spectacle) e.spectacle = createSpectacleRuntime(createSpectacleHostBridge(engine));
  await e.spectacle?.prepare(doc ?? null, assets ?? null);
  if (!e.disposed && !e.xrShowLighting && !e.webXrLease && (hadLagoon || doc?.environment?.kind === 'lagoon-night')) {
    e.modelCache?.gear?.setTargets(e.movingFixtures);
  }
}

export { syncEngineSpectacle };
