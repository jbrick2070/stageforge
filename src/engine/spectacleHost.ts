import type * as THREE from 'three';
import type { AssetBundleReference } from '../data/bundleAssets';
import type { PreviewFlashState } from './previewFlash';
import { createSpectacleRuntime } from '../spectacle/core/spectacleRuntime';
import type { SpectacleHostBridge, SpectacleRuntime, SpectacleXrEyeStats } from '../spectacle/core/spectacleTypes';
import type { SpectacleDocument } from '../types/spectacleTypes';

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
  readonly offlineSession?: boolean;
  /** Previous XR frame's per-eye maxima, written after each XR frame (so read before the next `info.reset()`). */
  readonly webXrMaxEyeCalls?: number;
  readonly webXrMaxEyeTriangles?: number;
  spectacleMaster?: number;
  spectacleShowClock?: { readonly current: { playhead(): number } };
  spectacle?: SpectacleRuntime;
  spectacleInput?: [SpectacleDocument | null | undefined, AssetBundleReference | null | undefined];
}

/** Build the frozen read-only host facade handed to `createSpectacleRuntime`. */
export function createSpectacleHostBridge(engine: object): SpectacleHostBridge {
  const e = engine as EngineSpectacleFields;
  const eye = { calls: 0, tris: 0 };
  return Object.freeze({
    get scene() { return e.scene; },
    get camera() { return e.camera; },
    get previewFlashState() { return e.previewFlashState; },
    get spectacleMaster() { return e.spectacleMaster; },
    get renderTier() { return e.renderTier; },
    get webXrLease() { return Boolean(e.webXrLease); },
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
  if (doc && !e.spectacle) e.spectacle = createSpectacleRuntime(createSpectacleHostBridge(engine));
  await e.spectacle?.prepare(doc ?? null, assets ?? null);
}

export { syncEngineSpectacle };
