/**
 * Wave O (Sprint 64 / Card A3): Strictly lazy Studio live-capture dock for multi-surface
 * `AvVideoMapping` slots (including secondary and pitched A1 LED surfaces).
 *
 * Mounted ONLY when `!viewerMode && (stage?.av?.videoMappings?.length ?? 0) > 0` via React.lazy
 * so zero bytes enter `index.html` or `xr-show.html` static startup closures.
 * Imports `AvLiveCaptureManager` statically inside this lazy chunk so clicking "Live window"
 * or "Live camera" invokes `getDisplayMedia`/`getUserMedia` synchronously inside the user gesture!
 */

import { useEffect, useRef, useState } from 'react';
import type { AvLiveCaptureKind, AvVideoMapping } from '../types/avTypes';
import type { NativeStage } from '../data/showFile';
import type { LiveCamera } from '../data/liveWall';
import type { AvRuntimeHost } from '../engine/avRuntimeHost';
import {
  AvLiveCaptureManager,
  type AvLiveCaptureSnapshot,
} from '../engine/avLiveCapture';

export interface AvLiveCaptureDockProps {
  readonly stage: NativeStage | undefined;
  readonly mainWallEnabled: boolean;
  readonly canEdit: () => boolean;
  readonly ensureAvHost: () => Promise<AvRuntimeHost | null>;
  readonly onClaimMainWall: () => void;
  readonly onStatus: (message: string) => void;
  readonly onRegisterManager: (manager: AvLiveCaptureManager | null) => void;
  readonly onActiveCountChange?: (count: number) => void;
  readonly hidden?: boolean;
}

export function AvLiveCaptureDock({
  stage,
  mainWallEnabled,
  canEdit,
  ensureAvHost,
  onClaimMainWall,
  onStatus,
  onRegisterManager,
  onActiveCountChange,
  hidden = false,
}: AvLiveCaptureDockProps) {
  const managerRef = useRef<AvLiveCaptureManager | null>(null);
  if (!managerRef.current) {
    managerRef.current = new AvLiveCaptureManager();
  }

  const stageRef = useRef(stage);
  stageRef.current = stage;
  const onActiveCountChangeRef = useRef(onActiveCountChange);
  onActiveCountChangeRef.current = onActiveCountChange;

  const [open, setOpen] = useState(false);
  const [snap, setSnap] = useState<AvLiveCaptureSnapshot>(() => managerRef.current!.getSnapshot());
  const [cameras, setCameras] = useState<readonly LiveCamera[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');

  useEffect(() => {
    const mgr = managerRef.current!;
    onRegisterManager(mgr);
    return () => {
      onRegisterManager(null);
      onActiveCountChangeRef.current?.(0);
      mgr.dispose();
    };
  }, [onRegisterManager]);

  useEffect(() => {
    onActiveCountChangeRef.current?.(snap.activeCount);
  }, [snap.activeCount]);

  // Reconcile active live sessions whenever stage mappings or walls change (wall deletion / mapping deletion).
  useEffect(() => {
    const mappings = stage?.av?.videoMappings ?? [];
    const validWalls = new Set<string>(stage?.walls.map((w) => w.id) ?? []);
    if (mainWallEnabled || stage?.walls.some((w) => w.id === 'main-led')) {
      validWalls.add('main-led');
    }
    managerRef.current?.reconcileMappings(mappings, validWalls);
  }, [stage, mainWallEnabled]);

  const mappings = stage?.av?.videoMappings ?? [];
  if (hidden || mappings.length === 0) return null;

  const activeByMapping = new Map(snap.sessions.map((s) => [s.mappingId, s]));

  const startCapture = (mappingId: string, kind: AvLiveCaptureKind) => {
    const mgr = managerRef.current;
    if (!mgr) return;
    const picked = kind === 'camera' && selectedCameraId
      ? cameras.find((c) => c.id === selectedCameraId)
      : undefined;
    // Synchronous call inside click handler -> preserves browser user activation for getDisplayMedia/getUserMedia!
    void mgr.start(mappingId, kind, {
      canEdit,
      ensureAvHost,
      getMapping: (id) => stageRef.current?.av?.videoMappings?.find((m) => m.id === id),
      pickedCamera: picked,
      onClaimMainWall,
      onStatus,
      onCamerasUpdated: (list) => {
        setCameras(list);
        setSelectedCameraId((prev) => (prev && list.some((c) => c.id === prev) ? prev : list[0]?.id ?? ''));
      },
      onSessionsChanged: setSnap,
    });
  };

  const stopMapping = (mappingId: string) => {
    managerRef.current?.stop(mappingId, 'Live capture stopped; fallback surface restored.');
  };

  const stopAll = () => {
    managerRef.current?.stopAll('All live capture feeds stopped.');
  };

  const placeholderText = (m: AvVideoMapping): string | null => {
    if (!m.livePlaceholder) return null;
    const generic = m.livePlaceholder.kind === 'camera' ? 'Live camera' : 'Live window';
    return m.livePlaceholder.label ? `${m.livePlaceholder.label} (${generic})` : generic;
  };

  return (
    <div
      data-testid="av-live-capture-dock"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        top: '44px',
        right: '12px',
        zIndex: 24,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: '6px',
        pointerEvents: 'auto',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
        {snap.activeCount > 0 && (
          <div
            data-testid="av-live-capture-indicator"
            role="status"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 8px',
              borderRadius: '999px',
              background: 'rgba(185, 28, 28, 0.9)',
              border: '1px solid rgba(252, 165, 165, 0.7)',
              color: '#fff',
              fontSize: '11px',
              fontWeight: 600,
              fontFamily: 'monospace',
            }}
          >
            <span>LIVE · {snap.activeCount} active</span>
            <button
              type="button"
              data-testid="av-live-capture-stop-all"
              onClick={stopAll}
              style={{
                background: 'rgba(0,0,0,0.45)',
                color: '#fff',
                border: '1px solid rgba(255,255,255,0.35)',
                borderRadius: '4px',
                padding: '1px 6px',
                fontSize: '10px',
                cursor: 'pointer',
              }}
            >
              Stop live
            </button>
          </div>
        )}
        <button
          type="button"
          data-testid="av-live-capture-toggle"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          style={{
            padding: '5px 10px',
            borderRadius: '6px',
            background: open ? 'rgba(14, 116, 144, 0.92)' : 'rgba(15, 23, 42, 0.86)',
            border: '1px solid rgba(56, 189, 248, 0.5)',
            color: '#e0f2fe',
            fontSize: '11px',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          Live Inputs ({mappings.length})
        </button>
      </div>

      {open && (
        <div
          data-testid="av-live-capture-panel"
          style={{
            width: '296px',
            maxHeight: '360px',
            overflowY: 'auto',
            padding: '8px',
            borderRadius: '8px',
            background: 'rgba(10, 15, 28, 0.94)',
            border: '1px solid rgba(56, 189, 248, 0.45)',
            color: '#e2e8f0',
            fontSize: '11px',
            boxShadow: '0 10px 28px rgba(0,0,0,0.45)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
            <strong style={{ fontSize: '11px', letterSpacing: '0.04em', textTransform: 'uppercase', color: '#7dd3fc' }}>
              Live Mapped Inputs
            </strong>
            <span style={{ fontSize: '10px', opacity: 0.75 }}>Session only · never saved</span>
          </div>

          {cameras.length > 0 && (
            <label style={{ display: 'block', marginBottom: '6px' }}>
              <span style={{ display: 'block', fontSize: '10px', opacity: 0.8, marginBottom: '2px' }}>Camera device</span>
              <select
                aria-label="Live capture camera device"
                data-testid="av-live-camera-select"
                value={selectedCameraId}
                onChange={(e) => setSelectedCameraId(e.target.value)}
                style={{
                  width: '100%',
                  padding: '3px 6px',
                  borderRadius: '4px',
                  background: 'rgba(15,23,42,0.9)',
                  border: '1px solid rgba(148,163,184,0.35)',
                  color: '#f8fafc',
                  fontSize: '11px',
                }}
              >
                {cameras.map((cam) => (
                  <option key={cam.id} value={cam.id}>{cam.label}</option>
                ))}
              </select>
            </label>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {mappings.map((m) => {
              const active = activeByMapping.get(m.id);
              const isOpening = snap.openingMappingId === m.id;
              const ph = placeholderText(m);
              return (
                <div
                  key={m.id}
                  data-testid={`av-live-slot-${m.id}`}
                  style={{
                    padding: '6px',
                    borderRadius: '6px',
                    background: active ? 'rgba(127, 29, 29, 0.25)' : 'rgba(15, 23, 42, 0.72)',
                    border: active ? '1px solid rgba(248, 113, 113, 0.55)' : '1px solid rgba(148, 163, 184, 0.24)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                    <strong style={{ fontSize: '11px', color: '#f8fafc' }}>{m.label}</strong>
                    <span style={{ fontSize: '10px', opacity: 0.75 }}>
                      {m.receivers.length} wall{m.receivers.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  {ph && (
                    <div style={{ fontSize: '10px', color: active ? '#fca5a5' : '#fbbf24', marginTop: '2px' }}>
                      {active ? `Connected · ${ph}` : `Placeholder · ${ph}`}
                    </div>
                  )}
                  {m.source?.mediaName && (
                    <div style={{ fontSize: '10px', opacity: 0.72, marginTop: '1px' }}>
                      Fallback: {m.source.mediaName}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: '4px', marginTop: '6px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      disabled={isOpening}
                      data-testid={`av-live-window-btn-${m.id}`}
                      onClick={() => startCapture(m.id, 'window')}
                      style={{
                        flex: 1,
                        padding: '3px 6px',
                        borderRadius: '4px',
                        background: active?.kind === 'window' ? 'rgba(220, 38, 38, 0.55)' : 'rgba(255,255,255,0.1)',
                        border: '1px solid rgba(255,255,255,0.2)',
                        color: '#fff',
                        fontSize: '10px',
                        cursor: 'pointer',
                      }}
                    >
                      Live window
                    </button>
                    <button
                      type="button"
                      disabled={isOpening}
                      data-testid={`av-live-camera-btn-${m.id}`}
                      onClick={() => startCapture(m.id, 'camera')}
                      style={{
                        flex: 1,
                        padding: '3px 6px',
                        borderRadius: '4px',
                        background: active?.kind === 'camera' ? 'rgba(220, 38, 38, 0.55)' : 'rgba(255,255,255,0.1)',
                        border: '1px solid rgba(255,255,255,0.2)',
                        color: '#fff',
                        fontSize: '10px',
                        cursor: 'pointer',
                      }}
                    >
                      Live camera
                    </button>
                    {active && (
                      <button
                        type="button"
                        data-testid={`av-live-stop-btn-${m.id}`}
                        onClick={() => stopMapping(m.id)}
                        style={{
                          padding: '3px 7px',
                          borderRadius: '4px',
                          background: 'rgba(185, 28, 28, 0.85)',
                          border: '1px solid rgba(252, 165, 165, 0.6)',
                          color: '#fff',
                          fontSize: '10px',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Stop
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
