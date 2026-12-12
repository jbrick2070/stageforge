import type { GizmoCapabilities, GizmoMode, GizmoStartPose } from '../data/viewportTransform';
import type {
  FireworkFamily,
  SpectacleDanceStyle,
  SpectacleDroneGroupInfo,
  SpectacleFixtureRef,
  SpectaclePanelEngine,
  SpectaclePanelStats,
  SpectacleRgb,
} from '../types/spectacleTypes';

/**
 * Wave F engine-side facade for the lazy Spectacle builder tab (`FL1`, `M5`). Built inside the lazy console-panel
 * chunk from App's engine ref, frozen, and exposing ONLY these five calls — the panel never sees the engine, its
 * output buffers, or any network/desktop sender.
 */

interface EnginePanelFields {
  spectacleMaster?: number;
  readonly spectacle?: {
    getStats(): { active: boolean; fixtures: number; markers: number; governorGain: number };
    pickMarker(ndcX: number, ndcY: number): SpectacleFixtureRef | null;
    triggerPreviewProgram?(programId: string | null): void;
    triggerPreviewPulse?(kind: 'flame' | 'fountain', targetId?: string, style?: SpectacleDanceStyle): void;
    setRxPreviewEnabled?(enabled: boolean): void;
    isRxPreviewEnabled?(): boolean;
    triggerPreviewFirework?(rackId: string, options?: { family?: FireworkFamily; rgb?: SpectacleRgb; heightM?: number; caliberMm?: number }): boolean;
    setLiveAudioContext?(context: unknown): void;
    triggerPreviewDroneSwarm?(groupId?: string): boolean;
    getDroneGroupInfo?(groupId: string): SpectacleDroneGroupInfo | null;
  };
  readonly renderer: { readonly domElement: HTMLCanvasElement };
  gizmoDiagnostics(): { targetKey: string | null };
  setTransformGizmo(
    mode: GizmoMode | null, pose: GizmoStartPose | null, caps: GizmoCapabilities | null, docRevision: number,
  ): boolean;
}

/** Minimal `AudioContext` surface the facade creates inside a user gesture for the live acoustic booms (F3). */
interface LiveAudioContextLike {
  readonly state: string;
  resume(): Promise<void>;
}

/**
 * `M3`: ONE page-level live boom AudioContext shared by every facade instance (the panel facade is rebuilt on each
 * Spectacle tab mount), so remounting never allocates another context (browsers cap how many may exist).
 */
let sharedLiveAudio: LiveAudioContextLike | null = null;

/** Test seam: the shared context currently held (never exposed to the panel). */
export function getSharedLiveBoomAudioContextForTests(): unknown {
  return sharedLiveAudio;
}

export function createSpectaclePanelEngine(ref: { readonly current: object | null }): SpectaclePanelEngine {
  const engine = () => ref.current as EnginePanelFields | null;
  // The session's first gizmo attaches only after its code loads; until then the engine reports no target.
  let requestedKey: string | null = null;
  return Object.freeze({
    getSpectacleMaster: () => {
      const m = engine()?.spectacleMaster ?? 1;
      return Number.isFinite(m) ? Math.min(1, Math.max(0, m)) : 0;
    },
    setSpectacleMaster: (level: number) => {
      const e = engine();
      if (e) e.spectacleMaster = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
    },
    getSpectacleStats: (): SpectaclePanelStats | null => {
      const e = engine();
      const s = e?.spectacle?.getStats();
      if (!e || !s) return null;
      return { active: s.active, fixtures: s.fixtures, markers: s.markers, governorGain: s.governorGain, gizmoKey: e.gizmoDiagnostics().targetKey };
    },
    setTransformGizmo: (mode: GizmoMode | null, pose: GizmoStartPose | null, caps: GizmoCapabilities | null, docRevision: number) => {
      requestedKey = mode && pose ? pose.organizationKey : null;
      return engine()?.setTransformGizmo(mode, pose, caps, docRevision) ?? false;
    },
    detachTransformGizmoIfTarget: (organizationKey: string) => {
      const e = engine();
      if (!e) return;
      const target = e.gizmoDiagnostics().targetKey;
      // With no target yet, clearing the gizmo also cancels an attach that is waiting for its code.
      if (target === organizationKey || (target === null && requestedKey === organizationKey)) {
        requestedKey = null;
        e.setTransformGizmo(null, null, null, 0);
      }
    },
    getSpectacleMarkerAt: (clientX: number, clientY: number) => {
      const e = engine();
      if (!e?.spectacle) return null;
      const rect = e.renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const x = ((clientX - rect.left) / rect.width) * 2 - 1;
      const y = -(((clientY - rect.top) / rect.height) * 2 - 1);
      if (Math.abs(x) > 1 || Math.abs(y) > 1) return null;
      return e.spectacle.pickMarker(x, y);
    },
    // F2 Studio preview triggers (virtual preview only; the runtime clears them on blackout and offline export).
    triggerPreviewProgram: (programId: string | null) => engine()?.spectacle?.triggerPreviewProgram?.(programId),
    triggerPreviewPulse: (kind: 'flame' | 'fountain', targetId?: string, style?: SpectacleDanceStyle) =>
      engine()?.spectacle?.triggerPreviewPulse?.(kind, targetId, style),
    setRxPreviewEnabled: (enabled: boolean) => {
      const s = engine()?.spectacle;
      s?.setRxPreviewEnabled?.(Boolean(enabled));
      return s?.isRxPreviewEnabled?.() ?? false;
    },
    isRxPreviewEnabled: () => engine()?.spectacle?.isRxPreviewEnabled?.() ?? false,
    // F3 Studio Test Launch (virtual preview only; the runtime clears it on blackout and offline export).
    triggerPreviewFirework: (rackId: string, family: FireworkFamily, rgb: SpectacleRgb, heightM?: number, caliberMm?: number) =>
      engine()?.spectacle?.triggerPreviewFirework?.(rackId, { family, rgb, heightM, caliberMm }) ?? false,
    // F4 Studio Preview Swarm (virtual preview only; the runtime clears it on blackout and offline export).
    triggerPreviewDroneSwarm: (groupId?: string) => { engine()?.spectacle?.triggerPreviewDroneSwarm?.(groupId); },
    // F4 (`M6`) read-only drone group diagnostics (planner warnings / errors / violations, compiled trajectory for QA).
    getDroneGroupInfo: (groupId: string) => engine()?.spectacle?.getDroneGroupInfo?.(String(groupId)) ?? null,
    /**
     * F3: create / resume the live boom AudioContext. Called ONLY from a user click (Test Launch / acoustics toggle), so
     * browsers allow it to run; local speaker output only — no network, device or desktop path.
     */
    armLiveBoomAudio: () => {
      const s = engine()?.spectacle;
      const Ctor = (globalThis as { AudioContext?: new () => LiveAudioContextLike }).AudioContext;
      if (!s?.setLiveAudioContext || !Ctor) return false;
      try {
        if (!sharedLiveAudio || sharedLiveAudio.state === 'closed') sharedLiveAudio = new Ctor();
        const audio = sharedLiveAudio;
        if (audio.state === 'suspended') void audio.resume().catch(() => undefined);
        s.setLiveAudioContext(audio);
        return audio.state === 'running';
      } catch {
        return false;
      }
    },
  });
}
