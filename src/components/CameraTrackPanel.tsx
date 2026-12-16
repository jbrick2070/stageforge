import React, { useEffect, useMemo, useState } from 'react';
import { Camera, Clapperboard, Eye, Link2, PictureInPicture2, Play, Plus, RotateCcw, SlidersHorizontal, Trash2, Unlink } from 'lucide-react';
import type { CameraSensorPreset, CameraShotOpticsPatch } from '../engine/avCameraFrustums';
import {
  CAMERA_SHOT_EASES,
  MAX_CAMERA_SHOT_MOVE_MS,
  MAX_CAMERA_SHOT_NAME_LEN,
  MAX_SHOW_CAMERA_SHOTS,
  type CameraShotBinding,
  type CameraShotEase,
  type ShowCameraShot,
} from '../data/cameraShotTypes';
import { listTimelineCameraShots } from '../data/cameraTrack';
import type { ShowTimeline } from '../data/showFile';
import type { DirectorViewStatus } from '../engine/cameraDirector';
import type { ShowCue } from '../types/show';
import { TimelineOverview } from './TimelineOverview';

export interface CameraTrackPanelProps {
  readonly shots: readonly ShowCameraShot[];
  readonly cues: readonly ShowCue[];
  readonly activeCueId: string | null;
  readonly timeline?: ShowTimeline;
  readonly takeTimeMs: number;
  readonly hasTake: boolean;
  readonly director: DirectorViewStatus;
  readonly onToggleDirector: (enabled: boolean) => void;
  readonly onResumeDirector: () => void;
  readonly onCaptureShot: (name: string) => void;
  readonly onJumpShot: (shot: ShowCameraShot) => void;
  readonly onDeleteShot: (shotId: string) => void;
  readonly onUpdateShot?: (shot: ShowCameraShot) => boolean | void;
  readonly onBindCueShot: (cueId: string, binding: CameraShotBinding | null) => void;
  readonly onSetTimelineShot: (atMs: number, binding: CameraShotBinding | null) => void;
  readonly onSeekTake?: (atMs: number) => void;
  readonly frustumsVisible?: boolean;
  readonly pipShotId?: string | null;
  readonly onToggleFrustums?: (visible: boolean) => void;
  readonly onSelectPipShot?: (shotId: string | null) => void;
}

function formatMs(ms: number): string {
  const sec = Math.max(0, ms) / 1000;
  return `${sec.toFixed(1)}s`;
}

/**
 * Lazy-loaded Show v23 Camera Track & Director View workspace (EL9).
 * Kept strictly outside `index.html` and `xr-show.html` static startup closures via React.lazy.
 */
export const CameraTrackPanel: React.FC<CameraTrackPanelProps> = ({
  shots,
  cues,
  activeCueId,
  timeline,
  takeTimeMs,
  hasTake,
  director,
  onToggleDirector,
  onResumeDirector,
  onCaptureShot,
  onJumpShot,
  onDeleteShot,
  onUpdateShot,
  onBindCueShot,
  onSetTimelineShot,
  onSeekTake,
  frustumsVisible = false,
  pipShotId = null,
  onToggleFrustums,
  onSelectPipShot,
}) => {
  const [newShotName, setNewShotName] = useState('');
  const [moveMs, setMoveMs] = useState(1200);
  const [ease, setEase] = useState<CameraShotEase>('smooth');
  const [editingShotId, setEditingShotId] = useState<string | null>(null);
  const [opticsError, setOpticsError] = useState<string | null>(null);
  const [opticsHelper, setOpticsHelper] = useState<{
    presets: readonly CameraSensorPreset[];
    focals: readonly number[];
    build: typeof import('../engine/avCameraFrustums').buildUpdatedCameraShot;
    hFov: typeof import('../engine/avCameraFrustums').computeHorizontalFovDeg;
  } | null>(null);

  useEffect(() => {
    if (!editingShotId || opticsHelper) return;
    let cancelled = false;
    void import('../engine/avCameraFrustums').then((mod) => {
      if (cancelled) return;
      setOpticsHelper({
        presets: mod.CAMERA_SENSOR_PRESETS,
        focals: mod.CAMERA_FOCAL_PRESETS_MM,
        build: mod.buildUpdatedCameraShot,
        hFov: mod.computeHorizontalFovDeg,
      });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [editingShotId, opticsHelper]);

  const editingShot = useMemo(
    () => (editingShotId ? shots.find((s) => s.id === editingShotId) ?? null : null),
    [editingShotId, shots],
  );

  const [opticsDrafts, setOpticsDrafts] = useState<{
    sw: string;
    sh: string;
    fl: string;
    near: string;
    far: string;
  }>({ sw: '36', sh: '24', fl: '50', near: '0.5', far: '35' });

  const effectiveFarFor = (shot: ShowCameraShot) =>
    shot.farM ?? Math.max(35, Math.round(((shot.nearM ?? 0.5) + 0.5) * 10) / 10);

  const syncDraftsFromShot = (shot: ShowCameraShot | null) => {
    if (!shot) return;
    setOpticsDrafts({
      sw: String(shot.sensorWidthMm ?? 36),
      sh: String(shot.sensorHeightMm ?? 24),
      fl: String(shot.focalLengthMm ?? 50),
      near: String(shot.nearM ?? 0.5),
      far: String(effectiveFarFor(shot)),
    });
  };

  useEffect(() => {
    syncDraftsFromShot(editingShot);
  }, [
    editingShot?.id,
    editingShot?.sensorWidthMm,
    editingShot?.sensorHeightMm,
    editingShot?.focalLengthMm,
    editingShot?.nearM,
    editingShot?.farM,
  ]);

  const applyOpticsPatch = (shot: ShowCameraShot, patch: CameraShotOpticsPatch): boolean => {
    if (!onUpdateShot || !opticsHelper) return false;
    const res = opticsHelper.build(shot, patch);
    if (!res.ok) {
      setOpticsError(res.error);
      return false;
    }
    setOpticsError(null);
    return onUpdateShot(res.shot) !== false;
  };

  const commitOpticsDraft = (field: 'sw' | 'sh' | 'fl' | 'near' | 'far') => {
    if (!editingShot) return;
    const raw = opticsDrafts[field].trim();
    const displayed =
      field === 'sw' ? String(editingShot.sensorWidthMm ?? 36)
        : field === 'sh' ? String(editingShot.sensorHeightMm ?? 24)
          : field === 'fl' ? String(editingShot.focalLengthMm ?? 50)
            : field === 'near' ? String(editingShot.nearM ?? 0.5)
              : String(effectiveFarFor(editingShot));
    if (raw === displayed) return;
    const v = Number(raw);
    if (!raw || !Number.isFinite(v) || v <= 0) {
      syncDraftsFromShot(editingShot);
      return;
    }
    let ok = false;
    if (field === 'sw') {
      ok = applyOpticsPatch(editingShot, {
        sensorWidthMm: v,
        sensorHeightMm: editingShot.sensorHeightMm ?? 24,
        focalLengthMm: editingShot.focalLengthMm ?? 50,
      });
    } else if (field === 'sh') {
      ok = applyOpticsPatch(editingShot, {
        sensorWidthMm: editingShot.sensorWidthMm ?? 36,
        sensorHeightMm: v,
        focalLengthMm: editingShot.focalLengthMm ?? 50,
      });
    } else if (field === 'fl') {
      ok = applyOpticsPatch(editingShot, {
        sensorWidthMm: editingShot.sensorWidthMm ?? 36,
        sensorHeightMm: editingShot.sensorHeightMm ?? 24,
        focalLengthMm: v,
      });
    } else if (field === 'near') {
      const patch: CameraShotOpticsPatch =
        editingShot.farM === undefined && v >= 35
          ? { nearM: v, farM: Math.min(500, Math.round((v + 5) * 10) / 10) }
          : { nearM: v };
      ok = applyOpticsPatch(editingShot, patch);
    } else if (field === 'far') {
      ok = applyOpticsPatch(editingShot, { farM: v });
    }
    if (!ok) syncDraftsFromShot(editingShot);
  };

  const handleDraftKeyDown = (field: 'sw' | 'sh' | 'fl' | 'near' | 'far', e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitOpticsDraft(field);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpticsError(null);
      syncDraftsFromShot(editingShot);
    }
  };

  const shotById = useMemo(() => {
    const map = new Map<string, ShowCameraShot>();
    for (const s of shots) map.set(s.id, s);
    return map;
  }, [shots]);

  const activeCue = useMemo(
    () => (activeCueId ? cues.find((c) => c.id === activeCueId) ?? null : null),
    [cues, activeCueId],
  );

  const timelineMarkers = useMemo(() => listTimelineCameraShots(timeline), [timeline]);
  const boundCues = useMemo(() => cues.filter((c) => c.shot !== undefined), [cues]);
  const activeShotName = director.activeShotId ? shotById.get(director.activeShotId)?.name ?? director.activeShotId : null;

  const makeBinding = (shotId: string): CameraShotBinding => ({
    id: shotId,
    moveMs: ease === 'cut' ? 0 : Math.max(0, Math.min(MAX_CAMERA_SHOT_MOVE_MS, Math.round(moveMs))),
    ease,
  });

  const handleCapture = (e: React.FormEvent) => {
    e.preventDefault();
    onCaptureShot(newShotName);
    setNewShotName('');
  };

  return (
    <div
      data-testid="camera-track-panel"
      className="grid grid-cols-1 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-3 text-xs"
    >
      {/* Left: Director View controls + Show Camera Shots library */}
      <div className="space-y-2 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/45 px-2.5 py-2">
          <div className="flex items-center gap-2 min-w-0">
            <Clapperboard className="w-4 h-4 text-cyan-300 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="font-mono-tech text-[11px] font-semibold text-zinc-100">
                Director View
                <span className="ml-1.5 text-[10px] font-normal text-zinc-400">
                  {shots.length}/{MAX_SHOW_CAMERA_SHOTS} show shots (v23)
                </span>
              </div>
              <div className="text-[10px] font-mono-tech text-zinc-400 truncate">
                {director.enabled
                  ? activeShotName
                    ? `Following camera track · ${activeShotName}`
                    : 'Following camera track · drag viewport anytime to take manual control'
                  : director.pausedByOrbit
                    ? 'Paused after manual camera move'
                    : 'Manual camera · enable Director View to follow authored shots'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {onToggleFrustums && (
              <button
                type="button"
                data-testid="camera-frustums-toggle"
                aria-pressed={frustumsVisible}
                onClick={() => onToggleFrustums(!frustumsVisible)}
                className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-mono-tech text-[10px] font-semibold transition cursor-pointer ${
                  frustumsVisible
                    ? 'border-amber-400/80 bg-amber-500/20 text-amber-100'
                    : 'border-white/15 bg-white/5 hover:bg-white/15 text-zinc-200'
                }`}
              >
                <Eye className="w-3 h-3" aria-hidden="true" />
                {frustumsVisible ? 'Frustums ON' : 'Frustums'}
              </button>
            )}
            {director.pausedByOrbit && (
              <button
                type="button"
                data-testid="director-view-resume"
                onClick={onResumeDirector}
                className="inline-flex items-center gap-1 rounded border border-amber-400/70 bg-amber-500/20 hover:bg-amber-500/35 px-2.5 py-1 font-mono-tech text-[10px] font-semibold text-amber-100 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Resume Director
              </button>
            )}
            <button
              type="button"
              data-testid="director-view-toggle"
              aria-pressed={director.enabled}
              onClick={() => onToggleDirector(!director.enabled)}
              className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 font-mono-tech text-[10px] font-semibold transition cursor-pointer ${
                director.enabled
                  ? 'border-cyan-400/80 bg-cyan-500/25 text-cyan-100'
                  : 'border-white/15 bg-white/5 hover:bg-white/15 text-zinc-200'
              }`}
            >
              <Play className="w-3 h-3" aria-hidden="true" />
              {director.enabled ? 'Director ON' : 'Director View'}
            </button>
          </div>
        </div>

        <form onSubmit={handleCapture} className="flex flex-wrap items-center gap-1.5">
          <input
            type="text"
            aria-label="New show camera shot name"
            data-testid="camera-track-name-input"
            maxLength={MAX_CAMERA_SHOT_NAME_LEN}
            value={newShotName}
            onChange={(e) => setNewShotName(e.target.value)}
            placeholder="Shot name (e.g. Wide FOH, Hero Close)"
            className="flex-1 min-w-[140px] rounded border border-white/15 bg-black/60 px-2 py-1 text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:border-cyan-400/60 focus:outline-none"
          />
          <button
            type="submit"
            data-testid="camera-track-capture-shot"
            disabled={shots.length >= MAX_SHOW_CAMERA_SHOTS}
            className="inline-flex items-center gap-1 rounded border border-cyan-400/50 bg-cyan-500/20 hover:bg-cyan-500/35 disabled:opacity-45 px-2.5 py-1 font-mono-tech text-[10px] font-semibold text-cyan-100 cursor-pointer"
          >
            <Camera className="w-3 h-3" aria-hidden="true" />
            Save camera to show
          </button>
        </form>

        {shots.length === 0 ? (
          <p
            data-testid="camera-track-empty"
            className="rounded border border-white/10 bg-black/30 px-2.5 py-2 text-[11px] text-zinc-400"
          >
            No authored show shots yet. Frame a perspective view and click &ldquo;Save camera to show&rdquo;, or promote a local shot from Capture &amp; Export. Shows without camera shots keep saving at v1–v22.
          </p>
        ) : (
          <ul
            data-testid="camera-track-shot-list"
            className="space-y-1 max-h-36 overflow-y-auto pr-1"
          >
            {shots.map((shot) => {
              const isCurrent = director.activeShotId === shot.id;
              return (
                <li
                  key={shot.id}
                  data-testid="camera-track-shot-item"
                  data-shot-id={shot.id}
                  className={`flex items-center justify-between gap-2 rounded border px-2 py-1 ${
                    isCurrent
                      ? 'border-cyan-400/60 bg-cyan-950/35'
                      : 'border-white/10 bg-black/40'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-zinc-100 truncate text-[11px]">{shot.name}</div>
                    <div className="font-mono-tech text-[10px] text-zinc-400 truncate">
                      {shot.focalLengthMm && shot.sensorWidthMm && shot.sensorHeightMm
                        ? `${shot.focalLengthMm}mm · ${shot.fov.toFixed(2)}° · ${shot.sensorWidthMm}×${shot.sensorHeightMm}mm`
                        : `FOV ${shot.fov.toFixed(1)}°`}
                      {' '}· ({shot.position[0].toFixed(1)}, {shot.position[1].toFixed(1)}, {shot.position[2].toFixed(1)})
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {onSelectPipShot && (
                      <button
                        type="button"
                        data-testid={`camera-pip-btn-${shot.id}`}
                        aria-pressed={pipShotId === shot.id}
                        title={pipShotId === shot.id ? 'Close PiP preview' : `Preview ${shot.name} in bounded PiP`}
                        onClick={() => onSelectPipShot(pipShotId === shot.id ? null : shot.id)}
                        className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono-tech text-[10px] cursor-pointer ${
                          pipShotId === shot.id
                            ? 'border-amber-400/80 bg-amber-500/25 text-amber-100'
                            : 'border-white/15 bg-white/10 hover:bg-white/20 text-zinc-100'
                        }`}
                      >
                        <PictureInPicture2 className="w-3 h-3" aria-hidden="true" />
                        PiP
                      </button>
                    )}
                    {onUpdateShot && (
                      <button
                        type="button"
                        data-testid={`camera-lens-btn-${shot.id}`}
                        aria-pressed={editingShotId === shot.id}
                        title={`Edit sensor & lens optics for ${shot.name}`}
                        onClick={() => {
                          setOpticsError(null);
                          setEditingShotId((prev) => (prev === shot.id ? null : shot.id));
                        }}
                        className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono-tech text-[10px] cursor-pointer ${
                          editingShotId === shot.id
                            ? 'border-cyan-400/80 bg-cyan-500/25 text-cyan-100'
                            : 'border-white/15 bg-white/10 hover:bg-white/20 text-zinc-100'
                        }`}
                      >
                        <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                        Lens
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid={`camera-track-jump-${shot.id}`}
                      onClick={() => onJumpShot(shot)}
                      className="rounded border border-white/15 bg-white/10 hover:bg-white/20 px-1.5 py-0.5 font-mono-tech text-[10px] text-zinc-100 cursor-pointer"
                    >
                      Jump
                    </button>
                    <button
                      type="button"
                      data-testid={`camera-track-bind-cue-${shot.id}`}
                      disabled={!activeCue}
                      title={activeCue ? `Bind shot to active cue "${activeCue.name}"` : 'Select a cue first'}
                      onClick={() => activeCue && onBindCueShot(activeCue.id, makeBinding(shot.id))}
                      className="inline-flex items-center gap-0.5 rounded border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/30 disabled:opacity-40 px-1.5 py-0.5 font-mono-tech text-[10px] text-cyan-100 cursor-pointer"
                    >
                      <Link2 className="w-3 h-3" aria-hidden="true" />
                      Cue
                    </button>
                    {hasTake && (
                      <button
                        type="button"
                        data-testid={`camera-track-add-marker-${shot.id}`}
                        title={`Place camera marker at ${formatMs(takeTimeMs)}`}
                        onClick={() => onSetTimelineShot(takeTimeMs, makeBinding(shot.id))}
                        className="inline-flex items-center gap-0.5 rounded border border-purple-400/40 bg-purple-500/15 hover:bg-purple-500/30 px-1.5 py-0.5 font-mono-tech text-[10px] text-purple-100 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" aria-hidden="true" />
                        At {formatMs(takeTimeMs)}
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid={`camera-track-delete-${shot.id}`}
                      aria-label={`Delete show shot ${shot.name}`}
                      onClick={() => onDeleteShot(shot.id)}
                      className="rounded border border-white/10 bg-white/5 hover:bg-rose-500/30 p-1 text-zinc-300 hover:text-rose-200 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {editingShot && opticsHelper && onUpdateShot && (
          <div
            data-testid="camera-lens-editor"
            className="rounded-lg border border-cyan-400/40 bg-black/55 p-2 space-y-1.5 text-[11px]"
          >
            <div className="flex items-center justify-between gap-2">
              <strong className="font-mono-tech text-[10px] uppercase tracking-wider text-cyan-200">
                Lens &amp; Frustum · {editingShot.name}
              </strong>
              <button
                type="button"
                onClick={() => setEditingShotId(null)}
                className="rounded border border-white/15 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-white/10 cursor-pointer"
              >
                Done
              </button>
            </div>
            <div className="flex flex-wrap gap-1">
              {opticsHelper.presets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`camera-sensor-preset-${preset.id}`}
                  onClick={() => applyOpticsPatch(editingShot, {
                    sensorWidthMm: preset.sensorWidthMm,
                    sensorHeightMm: preset.sensorHeightMm,
                    focalLengthMm: editingShot.focalLengthMm ?? 50,
                  })}
                  className="rounded border border-white/15 bg-white/10 hover:bg-cyan-500/25 px-1.5 py-0.5 font-mono-tech text-[10px] text-zinc-100 cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
              <button
                type="button"
                data-testid="camera-sensor-preset-legacy"
                onClick={() => applyOpticsPatch(editingShot, {
                  sensorWidthMm: null,
                  sensorHeightMm: null,
                  focalLengthMm: null,
                  nearM: null,
                  farM: null,
                  fov: Math.max(15, editingShot.fov),
                })}
                className="rounded border border-white/15 bg-white/5 hover:bg-white/15 px-1.5 py-0.5 font-mono-tech text-[10px] text-zinc-300 cursor-pointer"
              >
                Clear lens (v23)
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <span className="font-mono-tech text-[10px] text-zinc-400">Focal:</span>
              {opticsHelper.focals.map((mm) => (
                <button
                  key={mm}
                  type="button"
                  data-testid={`camera-focal-preset-${mm}`}
                  onClick={() => applyOpticsPatch(editingShot, {
                    sensorWidthMm: editingShot.sensorWidthMm ?? 36,
                    sensorHeightMm: editingShot.sensorHeightMm ?? 24,
                    focalLengthMm: mm,
                  })}
                  className="rounded border border-white/15 bg-white/10 hover:bg-cyan-500/25 px-1.5 py-0.5 font-mono-tech text-[10px] text-zinc-100 cursor-pointer"
                >
                  {mm}mm
                </button>
              ))}
            </div>
            <div className="grid grid-cols-5 gap-1.5 font-mono-tech text-[10px]">
              <label className="flex flex-col gap-0.5 text-zinc-300">
                <span>Sensor W</span>
                <input
                  type="number"
                  step="any"
                  min={4}
                  max={70}
                  aria-label="Camera sensor width mm"
                  data-testid="camera-sensor-width-input"
                  value={opticsDrafts.sw}
                  onChange={(e) => setOpticsDrafts((prev) => ({ ...prev, sw: e.target.value }))}
                  onBlur={() => commitOpticsDraft('sw')}
                  onKeyDown={(e) => handleDraftKeyDown('sw', e)}
                  className="rounded border border-white/15 bg-black/70 px-1 py-0.5 text-[11px] text-zinc-100"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-zinc-300">
                <span>Sensor H</span>
                <input
                  type="number"
                  step="any"
                  min={3}
                  max={55}
                  aria-label="Camera sensor height mm"
                  data-testid="camera-sensor-height-input"
                  value={opticsDrafts.sh}
                  onChange={(e) => setOpticsDrafts((prev) => ({ ...prev, sh: e.target.value }))}
                  onBlur={() => commitOpticsDraft('sh')}
                  onKeyDown={(e) => handleDraftKeyDown('sh', e)}
                  className="rounded border border-white/15 bg-black/70 px-1 py-0.5 text-[11px] text-zinc-100"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-zinc-300">
                <span>Focal mm</span>
                <input
                  type="number"
                  step="any"
                  min={8}
                  max={600}
                  aria-label="Camera focal length mm"
                  data-testid="camera-focal-length-input"
                  value={opticsDrafts.fl}
                  onChange={(e) => setOpticsDrafts((prev) => ({ ...prev, fl: e.target.value }))}
                  onBlur={() => commitOpticsDraft('fl')}
                  onKeyDown={(e) => handleDraftKeyDown('fl', e)}
                  className="rounded border border-white/15 bg-black/70 px-1 py-0.5 text-[11px] text-zinc-100"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-zinc-300">
                <span>Near m</span>
                <input
                  type="number"
                  step="any"
                  min={0.1}
                  max={50}
                  aria-label="Camera frustum near m"
                  data-testid="camera-near-input"
                  value={opticsDrafts.near}
                  onChange={(e) => setOpticsDrafts((prev) => ({ ...prev, near: e.target.value }))}
                  onBlur={() => commitOpticsDraft('near')}
                  onKeyDown={(e) => handleDraftKeyDown('near', e)}
                  className="rounded border border-white/15 bg-black/70 px-1 py-0.5 text-[11px] text-zinc-100"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-zinc-300">
                <span>Far m</span>
                <input
                  type="number"
                  step="any"
                  min={1}
                  max={500}
                  aria-label="Camera frustum far m"
                  data-testid="camera-far-input"
                  value={opticsDrafts.far}
                  onChange={(e) => setOpticsDrafts((prev) => ({ ...prev, far: e.target.value }))}
                  onBlur={() => commitOpticsDraft('far')}
                  onKeyDown={(e) => handleDraftKeyDown('far', e)}
                  className="rounded border border-white/15 bg-black/70 px-1 py-0.5 text-[11px] text-zinc-100"
                />
              </label>
            </div>
            <div data-testid="camera-lens-derived-fov" className="font-mono-tech text-[10px] text-cyan-200">
              Derived FOV: {editingShot.fov.toFixed(2)}° V ×{' '}
              {opticsHelper.hFov(
                editingShot.fov,
                editingShot.sensorWidthMm && editingShot.sensorHeightMm
                  ? editingShot.sensorWidthMm / editingShot.sensorHeightMm
                  : 16 / 9,
              ).toFixed(2)}° H · Near/Far are overlay-only
            </div>
            {opticsError && (
              <div role="alert" className="text-[10px] text-rose-300">{opticsError}</div>
            )}
          </div>
        )}
      </div>

      {/* Right: Transition settings + Cue/Timeline bindings */}
      <div className="space-y-2 min-w-0">
        <div className="rounded-lg border border-white/10 bg-black/40 p-2 space-y-1.5">
          <div className="font-mono-tech text-[10px] uppercase tracking-wider text-zinc-400">
            Transition for new cue &amp; timeline bindings
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 font-mono-tech text-[10px] text-zinc-300">
              <span>Ease</span>
              <select
                aria-label="Camera transition ease"
                data-testid="camera-track-ease-select"
                value={ease}
                onChange={(e) => setEase(e.target.value as CameraShotEase)}
                className="rounded border border-white/15 bg-black/70 px-1.5 py-0.5 text-[11px] text-zinc-100"
              >
                {CAMERA_SHOT_EASES.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt === 'cut' ? 'Cut (instant)' : opt === 'linear' ? 'Linear' : 'Smooth'}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 font-mono-tech text-[10px] text-zinc-300">
              <span>Move (ms)</span>
              <input
                type="number"
                aria-label="Camera move duration in milliseconds"
                data-testid="camera-track-move-ms-input"
                min={0}
                max={MAX_CAMERA_SHOT_MOVE_MS}
                step={100}
                disabled={ease === 'cut'}
                value={ease === 'cut' ? 0 : moveMs}
                onChange={(e) => setMoveMs(Math.max(0, Math.min(MAX_CAMERA_SHOT_MOVE_MS, Number(e.target.value) || 0)))}
                className="w-20 rounded border border-white/15 bg-black/70 px-1.5 py-0.5 text-[11px] text-zinc-100 disabled:opacity-45"
              />
            </label>
          </div>
        </div>

        <div className="rounded-lg border border-white/10 bg-black/40 p-2 space-y-1">
          <div className="font-mono-tech text-[10px] uppercase tracking-wider text-zinc-400">
            Cue bindings ({boundCues.length})
          </div>
          {boundCues.length === 0 ? (
            <div className="text-[10px] text-zinc-500">
              {activeCue
                ? `Click "Cue" on any shot to bind it to "${activeCue.name}".`
                : 'Select a cue and bind a shot to move the camera on cue triggers.'}
            </div>
          ) : (
            <ul data-testid="camera-track-cue-bindings" className="space-y-1 max-h-20 overflow-y-auto">
              {boundCues.map((cue) => (
                <li
                  key={cue.id}
                  className="flex items-center justify-between gap-2 text-[10px] font-mono-tech text-zinc-200"
                >
                  <span className="truncate">
                    {cue.name} → <strong>{shotById.get(cue.shot!.id)?.name ?? cue.shot!.id}</strong>
                    {' '}({cue.shot!.ease}{cue.shot!.ease !== 'cut' ? ` ${cue.shot!.moveMs}ms` : ''})
                  </span>
                  <button
                    type="button"
                    aria-label={`Unbind shot from ${cue.name}`}
                    onClick={() => onBindCueShot(cue.id, null)}
                    className="rounded border border-white/10 bg-white/5 hover:bg-rose-500/25 p-0.5 text-zinc-400 hover:text-rose-200 cursor-pointer"
                  >
                    <Unlink className="w-3 h-3" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-lg border border-white/10 bg-black/40 p-2 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <div className="font-mono-tech text-[10px] uppercase tracking-wider text-zinc-400">
              Timeline camera markers ({timelineMarkers.length})
            </div>
            {hasTake && (
              <div className="font-mono-tech text-[10px] text-zinc-400">
                Playhead {formatMs(takeTimeMs)}
                {(timeline?.durationMs ?? 0) > 0 ? ` / ${formatMs(timeline!.durationMs)}` : ''}
              </div>
            )}
          </div>
          <TimelineOverview
            ariaLabel="Camera timeline overview"
            testId="camera-timeline-overview"
            durationMs={timeline?.durationMs}
            playheadMs={takeTimeMs}
            markers={timelineMarkers.map((marker) => ({
              key: `cam-bar-${marker.eventIndex}-${marker.atMs}`,
              atMs: marker.atMs,
              label: `${formatMs(marker.atMs)} → ${shotById.get(marker.shot.id)?.name ?? marker.shot.id}`,
              color: '#22d3ee',
            }))}
            onSeek={onSeekTake}
            railHeight={14}
            markerSize={9}
          />
          {timelineMarkers.length === 0 ? (
            <div className="text-[10px] text-zinc-500">
              {hasTake
                ? 'Scrub the take playhead and click "At …s" on a shot to keyframe camera moves.'
                : 'Record or open a take to place timed camera markers.'}
            </div>
          ) : (
            <ul data-testid="camera-track-timeline-markers" className="space-y-1 max-h-20 overflow-y-auto">
              {timelineMarkers.map((marker) => (
                <li
                  key={`${marker.eventIndex}-${marker.atMs}`}
                  className="flex items-center justify-between gap-2 text-[10px] font-mono-tech text-zinc-200"
                >
                  <button
                    type="button"
                    onClick={() => onSeekTake?.(marker.atMs)}
                    className="truncate text-left hover:text-cyan-200 cursor-pointer"
                  >
                    {formatMs(marker.atMs)} → <strong>{shotById.get(marker.shot.id)?.name ?? marker.shot.id}</strong>
                    {' '}({marker.shot.ease}{marker.shot.ease !== 'cut' ? ` ${marker.shot.moveMs}ms` : ''})
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove camera marker at ${formatMs(marker.atMs)}`}
                    onClick={() => onSetTimelineShot(marker.atMs, null)}
                    className="rounded border border-white/10 bg-white/5 hover:bg-rose-500/25 p-0.5 text-zinc-400 hover:text-rose-200 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};

export default CameraTrackPanel;
