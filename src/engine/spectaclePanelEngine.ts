import type { GizmoCapabilities, GizmoMode, GizmoStartPose } from '../data/viewportTransform';
import type { SpectacleDanceStyle, SpectacleFixtureRef, SpectaclePanelEngine, SpectaclePanelStats } from '../types/spectacleTypes';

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
  };
  readonly renderer: { readonly domElement: HTMLCanvasElement };
  gizmoDiagnostics(): { targetKey: string | null };
  setTransformGizmo(
    mode: GizmoMode | null, pose: GizmoStartPose | null, caps: GizmoCapabilities | null, docRevision: number,
  ): boolean;
}

export function createSpectaclePanelEngine(ref: { readonly current: object | null }): SpectaclePanelEngine {
  const engine = () => ref.current as EnginePanelFields | null;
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
    setTransformGizmo: (mode: GizmoMode | null, pose: GizmoStartPose | null, caps: GizmoCapabilities | null, docRevision: number) =>
      engine()?.setTransformGizmo(mode, pose, caps, docRevision) ?? false,
    detachTransformGizmoIfTarget: (organizationKey: string) => {
      const e = engine();
      if (e && e.gizmoDiagnostics().targetKey === organizationKey) {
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
  });
}
