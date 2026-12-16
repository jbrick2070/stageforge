import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import type { RigConfig } from '../types/show';
import {
  MAX_AV_MAPPING_RECEIVERS,
  MAX_AV_PROJECTORS,
  MAX_AV_VIDEO_MAPPINGS,
  type AvBlendEdge,
  type AvLiveCaptureKind,
  type AvPixelMap,
  type AvProjector,
  type AvUvCrop,
  type AvUvQuad,
  type AvVideoMapping,
  type AvVideoReceiver,
  type StageAvConfig,
} from '../types/avTypes';
import type { NativeStage } from '../data/showFile';
import { ensureNativeStage, layoutObjects, pruneNativeStage } from '../data/studioGeometry';
import { planWalls } from '../data/studioGeometryCore';
import {
  evaluateProjectorBlendOverlaps,
  evaluateProjectorFootprint,
  UNIT_UV_QUAD,
} from '../data/avProjectors';
import {
  collectAvDanglingRefWarnings,
  removeAvVideoMappingFromStage,
  validateConvexUvQuad,
  validateLivePlaceholderLabel,
  validateStageAvSchema,
} from '../data/avStageValidate';

const AvPixelMapEditor = lazy(() =>
  import('./AvPixelMapEditor').then((m) => ({ default: m.AvPixelMapEditor })),
);

export interface AvProjectorMappingEditorProps {
  rig: RigConfig;
  stage?: NativeStage;
  availableMedia?: readonly { kind: 'video' | 'image'; name: string }[];
  onRegisterMediaFile?: (kind: 'video' | 'image', file: File) => void;
  onCommitStage: (stage: NativeStage | undefined) => void;
  onOpenOutputPreview?: (projectorId?: string, mappingId?: string) => void;
  onOpenPixelMapPreview?: (pixelMapId?: string) => void;
  getLiveSampleSource?: (mappingId: string) => { source: CanvasImageSource; kind: 'video' | 'image' | 'live' } | null;
  getMasterLevel?: () => number;
  getBlackout?: () => boolean;
  onToggleBlackout?: () => void;
  onStatus?: (message: string) => void;
}

const ASPECT_PRESETS = [
  { label: '16:9', value: 16 / 9 },
  { label: '16:10', value: 1.6 },
  { label: '4:3', value: 4 / 3 },
  { label: '21:9', value: 21 / 9 },
] as const;

const QUAD_PRESETS: ReadonlyArray<{ label: string; quad: AvUvQuad }> = [
  { label: 'Normal', quad: UNIT_UV_QUAD },
  { label: 'Mirror H', quad: [[1, 0], [0, 0], [0, 1], [1, 1]] },
  { label: 'Flip V', quad: [[0, 1], [1, 1], [1, 0], [0, 0]] },
  { label: 'Keystone In', quad: [[0.08, 0.04], [0.92, 0.04], [1, 1], [0, 1]] },
];

const CROP_PRESETS: ReadonlyArray<{ label: string; crop: AvUvCrop }> = [
  { label: 'Full', crop: { u0: 0, v0: 0, u1: 1, v1: 1 } },
  { label: 'Left 1/2', crop: { u0: 0, v0: 0, u1: 0.5, v1: 1 } },
  { label: 'Right 1/2', crop: { u0: 0.5, v0: 0, u1: 1, v1: 1 } },
  { label: 'Left 1/3', crop: { u0: 0, v0: 0, u1: 1 / 3, v1: 1 } },
  { label: 'Mid 1/3', crop: { u0: 1 / 3, v0: 0, u1: 2 / 3, v1: 1 } },
  { label: 'Right 1/3', crop: { u0: 2 / 3, v0: 0, u1: 1, v1: 1 } },
];

function collectUsedIds(rig: RigConfig, stage?: NativeStage): Set<string> {
  const ids = new Set<string>();
  for (const g of [...rig.floorFx, ...rig.trussPods.flatMap((p) => p.fixtures)]) {
    for (const u of g.unitOverrides ?? []) {
      if (u.unitId) ids.add(u.unitId.toUpperCase());
    }
  }
  if (stage?.layout) {
    for (const item of layoutObjects(stage.layout)) {
      if (item.id) ids.add(item.id.toUpperCase());
    }
  }
  for (const p of stage?.av?.projectors ?? []) ids.add(p.id.toUpperCase());
  for (const m of stage?.av?.videoMappings ?? []) {
    ids.add(m.id.toUpperCase());
    for (const r of m.receivers) ids.add(r.id.toUpperCase());
  }
  for (const pm of stage?.av?.pixelMaps ?? []) ids.add(pm.id.toUpperCase());
  return ids;
}

function allocateAvUuid(usedIds: Set<string>): string {
  for (let attempt = 0; attempt < 32; attempt++) {
    let uuid: string;
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      uuid = crypto.randomUUID().toUpperCase();
    } else {
      const hex = (n: number) => Math.floor(Math.random() * n).toString(16).padStart(4, '0').toUpperCase();
      uuid = `${hex(0x10000)}${hex(0x10000)}-${hex(0x10000)}-4${hex(0x1000).slice(1)}-8${hex(0x1000).slice(1)}-${hex(0x10000)}${hex(0x10000)}${hex(0x10000)}`;
    }
    if (!usedIds.has(uuid)) {
      usedIds.add(uuid);
      return uuid;
    }
  }
  return 'A2000000-0000-4000-8000-000000000001';
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function pruneAvConfig(av: StageAvConfig | undefined): StageAvConfig | undefined {
  if (!av) return undefined;
  const projectors = av.projectors?.length ? av.projectors : undefined;
  const videoMappings = av.videoMappings?.length ? av.videoMappings : undefined;
  const pixelMaps = av.pixelMaps?.length ? av.pixelMaps : undefined;
  if (!projectors && !videoMappings && !pixelMaps) return undefined;
  return {
    ...(projectors ? { projectors } : {}),
    ...(videoMappings ? { videoMappings } : {}),
    ...(pixelMaps ? { pixelMaps } : {}),
  };
}

function commitAv(
  rig: RigConfig,
  stage: NativeStage | undefined,
  nextAv: StageAvConfig | undefined,
  onCommitStage: (stage: NativeStage | undefined) => void,
  onStatus?: (message: string) => void,
): boolean {
  const prunedAv = pruneAvConfig(nextAv);
  if (prunedAv) {
    let validationErr: string | null = null;
    try {
      validateStageAvSchema(
        { walls: stage?.walls ?? [], av: prunedAv },
        (path, reason) => {
          throw new Error(`${path}: ${reason}`);
        },
      );
    } catch (e) {
      validationErr = e instanceof Error ? e.message : String(e);
    }
    if (validationErr) {
      onStatus?.(validationErr);
      return false;
    }
  }
  const base = ensureNativeStage(rig, stage);
  const nextStage: NativeStage = {
    ...base,
    av: prunedAv,
  };
  if (!prunedAv) delete nextStage.av;
  onCommitStage(pruneNativeStage(nextStage));
  return true;
}

export function AvProjectorMappingEditor({
  rig,
  stage,
  availableMedia = [],
  onRegisterMediaFile,
  onCommitStage,
  onOpenOutputPreview,
  onOpenPixelMapPreview,
  getLiveSampleSource,
  getMasterLevel,
  getBlackout,
  onToggleBlackout,
  onStatus,
}: AvProjectorMappingEditorProps) {
  const [subtab, setSubtab] = useState<'projectors' | 'mappings' | 'pixelMaps'>('projectors');
  const projectors = stage?.av?.projectors ?? [];
  const mappings = stage?.av?.videoMappings ?? [];
  const pixelMaps = stage?.av?.pixelMaps ?? [];

  const [selectedProjectorId, setSelectedProjectorId] = useState<string | null>(projectors[0]?.id ?? null);
  const [selectedMappingId, setSelectedMappingId] = useState<string | null>(mappings[0]?.id ?? null);
  const [quadError, setQuadError] = useState<string | null>(null);
  const [liveLabelDraft, setLiveLabelDraft] = useState<string>('');
  const [liveLabelError, setLiveLabelError] = useState<string | null>(null);
  const [liveSlotWallId, setLiveSlotWallId] = useState<string>('');

  useEffect(() => {
    if (selectedProjectorId && !projectors.some((p) => p.id === selectedProjectorId)) {
      setSelectedProjectorId(projectors[0]?.id ?? null);
    } else if (!selectedProjectorId && projectors.length > 0) {
      setSelectedProjectorId(projectors[0].id);
    }
  }, [projectors, selectedProjectorId]);

  useEffect(() => {
    if (selectedMappingId && !mappings.some((m) => m.id === selectedMappingId)) {
      setSelectedMappingId(mappings[0]?.id ?? null);
    } else if (!selectedMappingId && mappings.length > 0) {
      setSelectedMappingId(mappings[0].id);
    }
  }, [mappings, selectedMappingId]);

  const wallOptions = useMemo(() => {
    const list: Array<{ id: string; label: string }> = [];
    const authored = stage?.walls ?? [];
    const hasMain = authored.some((w) => w.id === 'main-led') || rig.ledWall.enabled;
    if (hasMain) list.push({ id: 'main-led', label: 'Main LED wall' });
    for (const w of authored) {
      if (w.id === 'main-led') continue;
      list.push({ id: w.id, label: w.label || w.id });
    }
    return list;
  }, [rig.ledWall.enabled, stage?.walls]);

  const footprints = useMemo(
    () => projectors.map((p) => evaluateProjectorFootprint(p, rig, stage)),
    [projectors, rig, stage],
  );
  const blendOverlaps = useMemo(
    () => evaluateProjectorBlendOverlaps(footprints),
    [footprints],
  );
  const danglingWarnings = useMemo(
    () => collectAvDanglingRefWarnings(stage),
    [stage],
  );
  const screenEventTargets = useMemo(
    () => new Set((stage?.screenEvents ?? []).map((e) => e.target)),
    [stage?.screenEvents],
  );

  const selectedProjector = projectors.find((p) => p.id === selectedProjectorId) ?? null;
  const selectedFootprint = footprints.find((f) => f.projectorId === selectedProjectorId) ?? null;
  const selectedMapping = mappings.find((m) => m.id === selectedMappingId) ?? null;

  useEffect(() => {
    setLiveLabelDraft(selectedMapping?.livePlaceholder?.label ?? '');
    setLiveLabelError(null);
  }, [selectedMapping?.id, selectedMapping?.livePlaceholder?.label]);

  const addLiveWallSlot = (kind: AvLiveCaptureKind = 'camera') => {
    if (mappings.length >= MAX_AV_VIDEO_MAPPINGS) {
      onStatus?.(`Video mapping limit reached (${MAX_AV_VIDEO_MAPPINGS}).`);
      return;
    }
    const claimed = new Set(mappings.flatMap((m) => m.receivers.map((r) => r.wallId)));
    const preferredWall =
      (liveSlotWallId && !claimed.has(liveSlotWallId) && wallOptions.find((w) => w.id === liveSlotWallId)) ||
      wallOptions.find((w) => w.id !== 'main-led' && !claimed.has(w.id)) ||
      wallOptions.find((w) => !claimed.has(w.id));
    if (!preferredWall) {
      onStatus?.('All LED walls are already claimed by existing video mappings.');
      return;
    }
    const used = collectUsedIds(rig, stage);
    const id = allocateAvUuid(used);
    const next: AvVideoMapping = {
      id,
      label: `Live ${preferredWall.label}`.slice(0, 64),
      livePlaceholder: { kind },
      receivers: [{ id: allocateAvUuid(used), wallId: preferredWall.id }],
    };
    updateMappings([...mappings, next], `Added relinkable live input slot on ${preferredWall.label}.`);
    setSelectedMappingId(id);
  };

  const commitLivePlaceholderLabel = () => {
    if (!selectedMapping?.livePlaceholder) return;
    const raw = liveLabelDraft.trim();
    const cur = selectedMapping.livePlaceholder.label ?? '';
    if (raw === cur) return;
    if (!raw) {
      setLiveLabelError(null);
      patchMapping(selectedMapping.id, { livePlaceholder: { kind: selectedMapping.livePlaceholder.kind } });
      return;
    }
    const check = validateLivePlaceholderLabel(raw);
    if (!check.ok) {
      setLiveLabelError(check.reason);
      setLiveLabelDraft(cur);
      return;
    }
    setLiveLabelError(null);
    patchMapping(selectedMapping.id, {
      livePlaceholder: { kind: selectedMapping.livePlaceholder.kind, label: check.value },
    });
  };

  const updateProjectors = (nextList: AvProjector[], message?: string) => {
    const ok = commitAv(rig, stage, { ...stage?.av, projectors: nextList }, onCommitStage, onStatus);
    if (ok && message) onStatus?.(message);
  };

  const updateMappings = (nextList: AvVideoMapping[], message?: string) => {
    const ok = commitAv(rig, stage, { ...stage?.av, videoMappings: nextList }, onCommitStage, onStatus);
    if (ok && message) onStatus?.(message);
  };

  const addProjector = () => {
    if (projectors.length >= MAX_AV_PROJECTORS) {
      onStatus?.(`Projector limit reached (${MAX_AV_PROJECTORS}).`);
      return;
    }
    const used = collectUsedIds(rig, stage);
    const id = allocateAvUuid(used);
    const idx = projectors.length + 1;
    const defaultWall = wallOptions[0]?.id;
    const targetFrame = planWalls(rig, stage).find((w) => w.wall.id === defaultWall)?.frame;
    const next: AvProjector = {
      id,
      label: `Projector ${idx}`,
      position: {
        x: round3(targetFrame?.x ?? 0),
        y: round3(targetFrame?.y ?? Math.max(2.5, rig.stageHeight + 3.2)),
        z: round3((targetFrame?.z ?? -4) + 10),
      },
      yaw: 180,
      pitch: 0,
      roll: 0,
      throwRatio: 1.5,
      aspectRatio: 16 / 9,
      lensShiftH: 0,
      lensShiftV: 0,
      lumens: 12000,
      ...(defaultWall ? { targetWallId: defaultWall } : {}),
    };
    updateProjectors([...projectors, next], `Added ${next.label}.`);
    setSelectedProjectorId(id);
  };

  const addTwoProjectorBlendPair = () => {
    if (projectors.length + 2 > MAX_AV_PROJECTORS) {
      onStatus?.(`Need 2 open projector slots (limit ${MAX_AV_PROJECTORS}).`);
      return;
    }
    const used = collectUsedIds(rig, stage);
    const leftId = allocateAvUuid(used);
    const rightId = allocateAvUuid(used);
    const defaultWall = wallOptions[0]?.id;
    const targetFrame = planWalls(rig, stage).find((w) => w.wall.id === defaultWall)?.frame;
    const mountX = targetFrame?.x ?? 0;
    const mountY = round3(targetFrame?.y ?? Math.max(2.5, rig.stageHeight + 3.4));
    const mountZ = round3((targetFrame?.z ?? -4) + 10.5);
    const halfOffset = round3(Math.max(1.2, Math.min(3.2, (targetFrame?.width ?? 10) * 0.2)));
    const left: AvProjector = {
      id: leftId,
      label: `Blend Left ${projectors.length + 1}`,
      position: { x: round3(mountX - halfOffset), y: mountY, z: mountZ },
      yaw: 180,
      pitch: 0,
      roll: 0,
      throwRatio: 1.5,
      aspectRatio: 16 / 9,
      lensShiftH: 0,
      lensShiftV: 0,
      lumens: 15000,
      ...(defaultWall ? { targetWallId: defaultWall } : {}),
      blendEdge: { left: 0, right: 0.2, top: 0, bottom: 0, gamma: 2.2 },
    };
    const right: AvProjector = {
      id: rightId,
      label: `Blend Right ${projectors.length + 2}`,
      position: { x: round3(mountX + halfOffset), y: mountY, z: mountZ },
      yaw: 180,
      pitch: 0,
      roll: 0,
      throwRatio: 1.5,
      aspectRatio: 16 / 9,
      lensShiftH: 0,
      lensShiftV: 0,
      lumens: 15000,
      ...(defaultWall ? { targetWallId: defaultWall } : {}),
      blendEdge: { left: 0.2, right: 0, top: 0, bottom: 0, gamma: 2.2 },
    };
    updateProjectors([...projectors, left, right], 'Added two-projector edge-blend pair.');
    setSelectedProjectorId(leftId);
  };

  const patchProjector = (id: string, patch: Partial<AvProjector>) => {
    updateProjectors(projectors.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const patchBlendEdge = (id: string, edgePatch: Partial<AvBlendEdge>) => {
    const cur = projectors.find((p) => p.id === id);
    if (!cur) return;
    const nextEdge: AvBlendEdge = {
      left: cur.blendEdge?.left ?? 0,
      right: cur.blendEdge?.right ?? 0,
      top: cur.blendEdge?.top ?? 0,
      bottom: cur.blendEdge?.bottom ?? 0,
      gamma: cur.blendEdge?.gamma ?? 2.2,
      ...edgePatch,
    };
    patchProjector(id, { blendEdge: nextEdge });
  };

  const deleteProjector = (id: string) => {
    const next = projectors.filter((p) => p.id !== id);
    updateProjectors(next, 'Removed projector.');
    setSelectedProjectorId(next[0]?.id ?? null);
  };

  const addMapping = () => {
    if (mappings.length >= MAX_AV_VIDEO_MAPPINGS) {
      onStatus?.(`Video mapping limit reached (${MAX_AV_VIDEO_MAPPINGS}).`);
      return;
    }
    const used = collectUsedIds(rig, stage);
    const id = allocateAvUuid(used);
    const claimedWalls = new Set(mappings.flatMap((m) => m.receivers.map((r) => r.wallId)));
    const freeWalls = wallOptions.filter((w) => !claimedWalls.has(w.id));
    const initialWalls = freeWalls.slice(0, Math.min(3, freeWalls.length));
    if (initialWalls.length === 0) {
      onStatus?.('All LED walls are already claimed by existing video mappings.');
      return;
    }
    const receivers: AvVideoReceiver[] = initialWalls.map((w, idx) => ({
      id: allocateAvUuid(used),
      wallId: w.id,
      crop: {
        u0: round3(idx / initialWalls.length),
        v0: 0,
        u1: round3((idx + 1) / initialWalls.length),
        v1: 1,
      },
    }));
    const next: AvVideoMapping = {
      id,
      label: `Video Mapping ${mappings.length + 1}`,
      receivers,
    };
    updateMappings([...mappings, next], `Added ${next.label} (${receivers.length} surface${receivers.length === 1 ? '' : 's'}).`);
    setSelectedMappingId(id);
  };

  const patchMapping = (id: string, patch: Partial<AvVideoMapping>) => {
    updateMappings(mappings.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  };

  const deleteMapping = (id: string) => {
    const base = ensureNativeStage(rig, stage);
    const { nextStage, removedCueCount } = removeAvVideoMappingFromStage(base, id);
    if (nextStage.av) {
      try {
        validateStageAvSchema(
          { walls: nextStage.walls, av: nextStage.av },
          (path, reason) => { throw new Error(`${path}: ${reason}`); },
        );
      } catch (e) {
        onStatus?.(e instanceof Error ? e.message : String(e));
        return;
      }
    }
    onCommitStage(pruneNativeStage(nextStage));
    const nextMappings = nextStage.av?.videoMappings ?? [];
    onStatus?.(
      removedCueCount > 0
        ? `Removed video mapping and ${removedCueCount} linked screen cue${removedCueCount === 1 ? '' : 's'}.`
        : 'Removed video mapping.',
    );
    setSelectedMappingId(nextMappings[0]?.id ?? null);
  };

  const updateReceiver = (mappingId: string, index: number, patch: Partial<AvVideoReceiver>) => {
    const mapping = mappings.find((m) => m.id === mappingId);
    if (!mapping) return;
    const nextReceivers = mapping.receivers.map((r, i) => (i === index ? { ...r, ...patch } : r));
    patchMapping(mappingId, { receivers: nextReceivers });
  };

  const addReceiver = (mappingId: string) => {
    const mapping = mappings.find((m) => m.id === mappingId);
    if (!mapping) return;
    if (mapping.receivers.length >= MAX_AV_MAPPING_RECEIVERS) {
      onStatus?.(`Receiver limit reached (${MAX_AV_MAPPING_RECEIVERS}).`);
      return;
    }
    const claimedWalls = new Set(mappings.flatMap((m) => m.receivers.map((r) => r.wallId)));
    const nextWall = wallOptions.find((w) => !claimedWalls.has(w.id));
    if (!nextWall) {
      onStatus?.('No unclaimed LED wall available for another receiver.');
      return;
    }
    const used = collectUsedIds(rig, stage);
    patchMapping(mappingId, {
      receivers: [
        ...mapping.receivers,
        { id: allocateAvUuid(used), wallId: nextWall.id, crop: { u0: 0, v0: 0, u1: 1, v1: 1 } },
      ],
    });
  };

  const removeReceiver = (mappingId: string, index: number) => {
    const mapping = mappings.find((m) => m.id === mappingId);
    if (!mapping || mapping.receivers.length <= 1) {
      onStatus?.('A video mapping requires at least one receiver surface.');
      return;
    }
    patchMapping(mappingId, {
      receivers: mapping.receivers.filter((_, i) => i !== index),
    });
  };

  const autoSplitHorizontally = (mappingId: string) => {
    const mapping = mappings.find((m) => m.id === mappingId);
    if (!mapping || mapping.receivers.length === 0) return;
    const count = mapping.receivers.length;
    const nextReceivers = mapping.receivers.map((r, idx) => ({
      ...r,
      crop: {
        u0: round3(idx / count),
        v0: 0,
        u1: round3((idx + 1) / count),
        v1: 1,
      },
    }));
    patchMapping(mappingId, { receivers: nextReceivers });
    onStatus?.(`Split ${mapping.label} evenly across ${count} surfaces.`);
  };

  const handleFilePick = (mappingId: string, file: File | null) => {
    if (!file) return;
    const kind: 'video' | 'image' = file.type.startsWith('video/') ? 'video' : 'image';
    onRegisterMediaFile?.(kind, file);
    patchMapping(mappingId, { source: { mediaName: file.name } });
    onStatus?.(`Linked local ${kind} "${file.name}" to mapping.`);
  };

  return (
    <div className="sd-av-editor" data-testid="av-projector-mapping-editor">
      <div className="sd-venue-subtabs" role="group" aria-label="AV editor section" style={{ marginBottom: '8px' }}>
        <button
          type="button"
          aria-pressed={subtab === 'projectors'}
          data-testid="av-tab-projectors"
          onClick={() => setSubtab('projectors')}
        >
          Projectors ({projectors.length})
        </button>
        <button
          type="button"
          aria-pressed={subtab === 'mappings'}
          data-testid="av-tab-mappings"
          onClick={() => setSubtab('mappings')}
        >
          Video Mappings ({mappings.length})
        </button>
        <button
          type="button"
          aria-pressed={subtab === 'pixelMaps'}
          data-testid="av-tab-pixel-maps"
          onClick={() => setSubtab('pixelMaps')}
        >
          Pixel Maps ({pixelMaps.length})
        </button>
      </div>

      {onOpenOutputPreview && (
        <div style={{ marginBottom: '8px' }}>
          <button
            type="button"
            data-testid="av-open-output-preview"
            onClick={() => onOpenOutputPreview(selectedProjectorId ?? undefined, selectedMappingId ?? undefined)}
            style={{ width: '100%' }}
          >
            Open Mapped Output Preview
          </button>
        </div>
      )}

      {danglingWarnings.length > 0 && (
        <div
          role="status"
          data-testid="av-dangling-warnings"
          style={{
            background: 'rgba(245, 158, 11, 0.14)',
            border: '1px solid rgba(245, 158, 11, 0.5)',
            borderRadius: '6px',
            padding: '6px 8px',
            marginBottom: '8px',
            fontSize: '11px',
            color: '#fcd34d',
          }}
        >
          <strong>AV Reference Warnings</strong>
          {danglingWarnings.map((w, idx) => (
            <div key={idx}>{w.message}</div>
          ))}
        </div>
      )}

      {quadError && (
        <div role="alert" style={{ color: '#fca5a5', fontSize: '11px', marginBottom: '6px' }}>
          {quadError}
        </div>
      )}

      {subtab === 'projectors' ? (
        <div>
          <div style={{ display: 'flex', gap: '6px', marginBottom: '8px', flexWrap: 'wrap' }}>
            <button type="button" data-testid="av-add-projector" onClick={addProjector}>
              + Add Projector
            </button>
            <button type="button" data-testid="av-add-blend-pair" onClick={addTwoProjectorBlendPair}>
              + Two-Projector Blend Pair
            </button>
          </div>

          {projectors.length > 0 && (
            <label style={{ display: 'block', marginBottom: '8px' }}>
              <span>Projector</span>
              <select
                aria-label="Select projector"
                data-testid="av-projector-select"
                value={selectedProjectorId ?? ''}
                onChange={(e) => setSelectedProjectorId(e.target.value || null)}
              >
                {projectors.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
            </label>
          )}

          {selectedProjector ? (
            <div data-testid="av-projector-inspector">
              <label>
                <span>Label</span>
                <input
                  type="text"
                  aria-label="Projector label"
                  value={selectedProjector.label}
                  onChange={(e) => patchProjector(selectedProjector.id, { label: e.target.value.slice(0, 64) })}
                />
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
                <label>
                  <span>X (m)</span>
                  <input
                    type="number"
                    step="any"
                    aria-label="Projector X"
                    value={selectedProjector.position.x}
                    onChange={(e) => patchProjector(selectedProjector.id, {
                      position: { ...selectedProjector.position, x: Number(e.target.value) || 0 },
                    })}
                  />
                </label>
                <label>
                  <span>Y (m)</span>
                  <input
                    type="number"
                    step="any"
                    aria-label="Projector Y"
                    value={selectedProjector.position.y}
                    onChange={(e) => patchProjector(selectedProjector.id, {
                      position: { ...selectedProjector.position, y: clamp(Number(e.target.value) || 0, 0, 50) },
                    })}
                  />
                </label>
                <label>
                  <span>Z (m)</span>
                  <input
                    type="number"
                    step="any"
                    aria-label="Projector Z"
                    value={selectedProjector.position.z}
                    onChange={(e) => patchProjector(selectedProjector.id, {
                      position: { ...selectedProjector.position, z: Number(e.target.value) || 0 },
                    })}
                  />
                </label>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
                <label>
                  <span>Yaw (°)</span>
                  <input
                    type="number"
                    step="any"
                    aria-label="Projector yaw"
                    value={selectedProjector.yaw}
                    onChange={(e) => patchProjector(selectedProjector.id, { yaw: clamp(Number(e.target.value) || 0, -360, 360) })}
                  />
                </label>
                <label>
                  <span>Pitch (°)</span>
                  <input
                    type="number"
                    step="any"
                    aria-label="Projector pitch"
                    value={selectedProjector.pitch}
                    onChange={(e) => patchProjector(selectedProjector.id, { pitch: clamp(Number(e.target.value) || 0, -90, 90) })}
                  />
                </label>
                <label>
                  <span>Roll (°)</span>
                  <input
                    type="number"
                    step="any"
                    aria-label="Projector roll"
                    value={selectedProjector.roll ?? 0}
                    onChange={(e) => patchProjector(selectedProjector.id, { roll: clamp(Number(e.target.value) || 0, -180, 180) })}
                  />
                </label>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                <label>
                  <span>Throw ratio</span>
                  <input
                    type="number"
                    step="any"
                    min={0.3}
                    max={6}
                    aria-label="Throw ratio"
                    value={selectedProjector.throwRatio}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) patchProjector(selectedProjector.id, { throwRatio: clamp(v, 0.3, 6) });
                    }}
                  />
                </label>
                <label>
                  <span>Aspect ratio</span>
                  <select
                    aria-label="Projector aspect ratio"
                    value={String(round3(selectedProjector.aspectRatio))}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) patchProjector(selectedProjector.id, { aspectRatio: clamp(v, 0.5, 4) });
                    }}
                  >
                    {ASPECT_PRESETS.map((a) => (
                      <option key={a.label} value={String(round3(a.value))}>{a.label}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
                <label>
                  <span>Shift H</span>
                  <input
                    type="number"
                    step="any"
                    min={-0.6}
                    max={0.6}
                    aria-label="Lens shift H"
                    value={selectedProjector.lensShiftH ?? 0}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) patchProjector(selectedProjector.id, { lensShiftH: clamp(v, -0.6, 0.6) });
                    }}
                  />
                </label>
                <label>
                  <span>Shift V</span>
                  <input
                    type="number"
                    step="any"
                    min={-0.6}
                    max={0.6}
                    aria-label="Lens shift V"
                    value={selectedProjector.lensShiftV ?? 0}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) patchProjector(selectedProjector.id, { lensShiftV: clamp(v, -0.6, 0.6) });
                    }}
                  />
                </label>
                <label>
                  <span>Lumens</span>
                  <input
                    type="number"
                    step="any"
                    min={500}
                    max={100000}
                    aria-label="Projector lumens"
                    value={selectedProjector.lumens ?? 12000}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) patchProjector(selectedProjector.id, { lumens: clamp(v, 500, 100000) });
                    }}
                  />
                </label>
              </div>
              <label>
                <span>Target surface</span>
                <select
                  aria-label="Projector target wall"
                  value={selectedProjector.targetWallId ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) {
                      const copy = { ...selectedProjector };
                      delete copy.targetWallId;
                      updateProjectors(projectors.map((p) => (p.id === selectedProjector.id ? copy : p)));
                    } else {
                      patchProjector(selectedProjector.id, { targetWallId: val });
                    }
                  }}
                >
                  <option value="">(Auto nearest wall)</option>
                  {wallOptions.map((w) => (
                    <option key={w.id} value={w.id}>{w.label}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Linked video mapping</span>
                <select
                  aria-label="Projector linked mapping"
                  value={selectedProjector.mappingId ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) {
                      const copy = { ...selectedProjector };
                      delete copy.mappingId;
                      updateProjectors(projectors.map((p) => (p.id === selectedProjector.id ? copy : p)));
                    } else {
                      patchProjector(selectedProjector.id, { mappingId: val });
                    }
                  }}
                >
                  <option value="">(None / test card)</option>
                  {mappings.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              </label>

              <fieldset style={{ border: '1px solid rgba(148,163,184,0.22)', borderRadius: '6px', padding: '6px', marginTop: '6px' }}>
                <legend style={{ fontSize: '11px' }}>Edge Blend &amp; Gamma</legend>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '4px' }}>
                  <label>
                    <span>Left</span>
                    <input
                      type="number"
                      step="any"
                      min={0}
                      max={0.45}
                      aria-label="Blend edge left"
                      value={selectedProjector.blendEdge?.left ?? 0}
                      onChange={(e) => patchBlendEdge(selectedProjector.id, { left: clamp(Number(e.target.value) || 0, 0, 0.45) })}
                    />
                  </label>
                  <label>
                    <span>Right</span>
                    <input
                      type="number"
                      step="any"
                      min={0}
                      max={0.45}
                      aria-label="Blend edge right"
                      value={selectedProjector.blendEdge?.right ?? 0}
                      onChange={(e) => patchBlendEdge(selectedProjector.id, { right: clamp(Number(e.target.value) || 0, 0, 0.45) })}
                    />
                  </label>
                  <label>
                    <span>Gamma</span>
                    <input
                      type="number"
                      step="any"
                      min={1}
                      max={3}
                      aria-label="Blend gamma"
                      value={selectedProjector.blendEdge?.gamma ?? 2.2}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) patchBlendEdge(selectedProjector.id, { gamma: clamp(v, 1, 3) });
                      }}
                    />
                  </label>
                </div>
              </fieldset>

              <fieldset style={{ border: '1px solid rgba(148,163,184,0.22)', borderRadius: '6px', padding: '6px', marginTop: '6px' }}>
                <legend style={{ fontSize: '11px' }}>Output Keystone Preset</legend>
                <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                  {QUAD_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setQuadError(null);
                        patchProjector(selectedProjector.id, {
                          outputCorners: preset.label === 'Normal' ? undefined : preset.quad,
                        });
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </fieldset>

              {selectedFootprint && (
                <div
                  data-testid="av-projector-optics"
                  style={{
                    marginTop: '8px',
                    padding: '6px 8px',
                    background: 'rgba(15, 23, 42, 0.72)',
                    border: '1px solid rgba(56, 189, 248, 0.35)',
                    borderRadius: '6px',
                    fontSize: '11px',
                  }}
                >
                  <div>
                    <strong>FOV:</strong> {selectedFootprint.optics.hFovDeg.toFixed(1)}° × {selectedFootprint.optics.vFovDeg.toFixed(1)}°
                  </div>
                  <div>
                    <strong>Throw:</strong> {selectedFootprint.throwDistanceM.toFixed(2)} m ·{' '}
                    <strong>Image:</strong> {selectedFootprint.imageWidthM.toFixed(2)} × {selectedFootprint.imageHeightM.toFixed(2)} m
                  </div>
                  <div>
                    <strong>Surface:</strong> {selectedFootprint.hitWallId ?? 'Free air'} ·{' '}
                    <strong>Coverage:</strong> {selectedFootprint.coveragePct.toFixed(0)}%
                    {selectedFootprint.overshoot ? ' (overshoots)' : ''}
                  </div>
                  <div>
                    <strong>Illuminance:</strong>{' '}
                    {selectedFootprint.illuminanceLux !== null ? `${Math.round(selectedFootprint.illuminanceLux)} lux` : 'n/a'}
                  </div>
                </div>
              )}

              <button
                type="button"
                data-testid="av-delete-projector"
                onClick={() => deleteProjector(selectedProjector.id)}
                style={{ marginTop: '8px', width: '100%' }}
              >
                Delete Projector
              </button>
            </div>
          ) : (
            <p style={{ fontSize: '12px', opacity: 0.8 }}>
              No projectors authored yet. Add a single projector or a two-projector blend pair to inspect throw footprints and overlap zones.
            </p>
          )}

          {blendOverlaps.length > 0 && (
            <div
              data-testid="av-blend-overlaps"
              style={{
                marginTop: '10px',
                padding: '6px 8px',
                background: 'rgba(245, 158, 11, 0.12)',
                border: '1px solid rgba(245, 158, 11, 0.45)',
                borderRadius: '6px',
                fontSize: '11px',
              }}
            >
              <strong>Two-Projector Blend Overlaps ({blendOverlaps.length})</strong>
              {blendOverlaps.map((ov) => (
                <div key={`${ov.projectorAId}-${ov.projectorBId}`} style={{ marginTop: '4px' }}>
                  <div>
                    {ov.projectorALabel} ↔ {ov.projectorBLabel} ({ov.wallId})
                  </div>
                  <div>
                    Overlap: {ov.overlapWidthM.toFixed(2)} × {ov.overlapHeightM.toFixed(2)} m ({ov.overlapAreaM2.toFixed(2)} m²) ·
                    Rec. blend: {(ov.recommendedBlendFraction * 100).toFixed(0)}%
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div>
          <div style={{ display: 'flex', gap: '6px', marginBottom: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" data-testid="av-add-mapping" onClick={addMapping}>
              + Add Video Mapping
            </button>
            <button type="button" data-testid="av-add-live-wall-slot" onClick={() => addLiveWallSlot('camera')}>
              + Live Wall Slot
            </button>
            {wallOptions.length > 1 && (
              <select
                aria-label="Target wall for new live slot"
                data-testid="av-live-slot-wall-select"
                value={liveSlotWallId}
                onChange={(e) => setLiveSlotWallId(e.target.value)}
                style={{ fontSize: '11px' }}
              >
                <option value="">Auto free wall</option>
                {wallOptions.map((w) => (
                  <option key={w.id} value={w.id}>{w.label}</option>
                ))}
              </select>
            )}
          </div>

          {mappings.length > 0 && (
            <label style={{ display: 'block', marginBottom: '8px' }}>
              <span>Video Mapping</span>
              <select
                aria-label="Select video mapping"
                data-testid="av-mapping-select"
                value={selectedMappingId ?? ''}
                onChange={(e) => setSelectedMappingId(e.target.value || null)}
              >
                {mappings.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </label>
          )}

          {selectedMapping ? (
            <div data-testid="av-mapping-inspector">
              <label>
                <span>Label</span>
                <input
                  type="text"
                  aria-label="Mapping label"
                  value={selectedMapping.label}
                  onChange={(e) => patchMapping(selectedMapping.id, { label: e.target.value.slice(0, 64) })}
                />
              </label>

              <label>
                <span>Source media (shared clock across all receivers)</span>
                <select
                  aria-label="Mapping media source"
                  data-testid="av-mapping-source-select"
                  value={selectedMapping.source?.mediaName ?? ''}
                  onChange={(e) => {
                    const name = e.target.value;
                    if (!name) {
                      const copy = { ...selectedMapping };
                      delete copy.source;
                      updateMappings(mappings.map((m) => (m.id === selectedMapping.id ? copy : m)));
                    } else {
                      patchMapping(selectedMapping.id, { source: { mediaName: name } });
                    }
                  }}
                >
                  <option value="">(Built-in calibration test card)</option>
                  {availableMedia.map((m) => (
                    <option key={`${m.kind}:${m.name}`} value={m.name}>
                      {m.name} ({m.kind})
                    </option>
                  ))}
                  {selectedMapping.source?.mediaName && !availableMedia.some((m) => m.name === selectedMapping.source?.mediaName) && (
                    <option value={selectedMapping.source.mediaName}>
                      {selectedMapping.source.mediaName} (unlinked — relink file)
                    </option>
                  )}
                </select>
              </label>

              {onRegisterMediaFile && (
                <label style={{ display: 'block', marginTop: '4px', fontSize: '11px' }}>
                  <span>Link local video/image file</span>
                  <input
                    type="file"
                    accept="video/*,image/*"
                    data-testid="av-mapping-file-input"
                    onChange={(e) => handleFilePick(selectedMapping.id, e.target.files?.[0] ?? null)}
                  />
                </label>
              )}

              <fieldset
                data-testid="av-live-placeholder-fieldset"
                style={{ border: '1px solid rgba(148,163,184,0.22)', borderRadius: '6px', padding: '6px', marginTop: '6px', fontSize: '11px' }}
              >
                <legend style={{ fontSize: '11px' }}>Relinkable Live Placeholder (Show v31)</legend>
                <label style={{ display: 'block' }}>
                  <span>Live input kind (saves placeholder only — never device IDs or pixels)</span>
                  <select
                    aria-label="Mapping live capture placeholder kind"
                    data-testid="av-mapping-live-kind-select"
                    value={selectedMapping.livePlaceholder?.kind ?? ''}
                    onChange={(e) => {
                      const val = e.target.value as '' | AvLiveCaptureKind;
                      setLiveLabelError(null);
                      if (!val) {
                        const copy = { ...selectedMapping };
                        delete copy.livePlaceholder;
                        updateMappings(mappings.map((m) => (m.id === selectedMapping.id ? copy : m)));
                      } else {
                        patchMapping(selectedMapping.id, {
                          livePlaceholder: {
                            kind: val,
                            ...(selectedMapping.livePlaceholder?.label ? { label: selectedMapping.livePlaceholder.label } : {}),
                          },
                        });
                      }
                    }}
                  >
                    <option value="">None (recorded or test card only)</option>
                    <option value="camera">Live camera (relinkable)</option>
                    <option value="window">Live window (relinkable)</option>
                  </select>
                </label>
                {selectedMapping.livePlaceholder && (
                  <label style={{ display: 'block', marginTop: '4px' }}>
                    <span>Generic slot label (optional, e.g. Stage Cam A)</span>
                    <input
                      type="text"
                      maxLength={80}
                      placeholder={selectedMapping.livePlaceholder.kind === 'camera' ? 'Live camera' : 'Live window'}
                      aria-label="Live placeholder label"
                      data-testid="av-mapping-live-label-input"
                      value={liveLabelDraft}
                      onChange={(e) => setLiveLabelDraft(e.target.value)}
                      onBlur={commitLivePlaceholderLabel}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitLivePlaceholderLabel();
                        } else if (e.key === 'Escape') {
                          setLiveLabelError(null);
                          setLiveLabelDraft(selectedMapping.livePlaceholder?.label ?? '');
                        }
                      }}
                    />
                  </label>
                )}
                {liveLabelError && (
                  <div role="alert" style={{ color: '#fda4af', marginTop: '3px', fontSize: '10px' }}>
                    {liveLabelError}
                  </div>
                )}
              </fieldset>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px', gap: '4px' }}>
                <strong style={{ fontSize: '12px' }}>Receivers ({selectedMapping.receivers.length})</strong>
                <div style={{ display: 'flex', gap: '4px' }}>
                  <button type="button" data-testid="av-add-receiver" onClick={() => addReceiver(selectedMapping.id)}>
                    + Wall
                  </button>
                  <button type="button" data-testid="av-auto-split-receivers" onClick={() => autoSplitHorizontally(selectedMapping.id)}>
                    Auto-Split
                  </button>
                </div>
              </div>

              {selectedMapping.receivers.map((receiver, idx) => {
                const overridesCue = screenEventTargets.has(receiver.wallId);
                return (
                  <div
                    key={`${receiver.wallId}-${idx}`}
                    data-testid={`av-receiver-${idx}`}
                    style={{
                      marginTop: '6px',
                      padding: '6px',
                      border: '1px solid rgba(148,163,184,0.24)',
                      borderRadius: '6px',
                      fontSize: '11px',
                    }}
                  >
                    <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                      <select
                        aria-label={`Receiver ${idx + 1} wall`}
                        value={receiver.wallId}
                        onChange={(e) => updateReceiver(selectedMapping.id, idx, { wallId: e.target.value })}
                        style={{ flex: 1 }}
                      >
                        {wallOptions.map((w) => (
                          <option key={w.id} value={w.id}>{w.label}</option>
                        ))}
                        {!wallOptions.some((w) => w.id === receiver.wallId) && (
                          <option value={receiver.wallId}>{receiver.wallId} (missing)</option>
                        )}
                      </select>
                      <button
                        type="button"
                        aria-label={`Remove receiver ${idx + 1}`}
                        onClick={() => removeReceiver(selectedMapping.id, idx)}
                      >
                        ×
                      </button>
                    </div>

                    {overridesCue && (
                      <div style={{ color: '#fcd34d', marginTop: '3px' }}>
                        Overrides individual wall screen cues on {receiver.wallId}.
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: '3px', flexWrap: 'wrap', marginTop: '4px' }}>
                      {CROP_PRESETS.map((cp) => (
                        <button
                          key={cp.label}
                          type="button"
                          onClick={() => updateReceiver(selectedMapping.id, idx, { crop: cp.crop })}
                        >
                          {cp.label}
                        </button>
                      ))}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '4px', marginTop: '4px' }}>
                      {(() => {
                        const crop = receiver.crop ?? { u0: 0, v0: 0, u1: 1, v1: 1 };
                        return (
                          <>
                            <label>
                              <span>U0</span>
                              <input
                                type="number"
                                step="any"
                                min={0}
                                max={0.99}
                                aria-label={`Receiver ${idx + 1} crop U0`}
                                value={round3(crop.u0)}
                                onChange={(e) => {
                                  const u0 = clamp(Number(e.target.value) || 0, 0, Math.max(0, crop.u1 - 0.01));
                                  updateReceiver(selectedMapping.id, idx, { crop: { ...crop, u0: round3(u0) } });
                                }}
                              />
                            </label>
                            <label>
                              <span>V0</span>
                              <input
                                type="number"
                                step="any"
                                min={0}
                                max={0.99}
                                aria-label={`Receiver ${idx + 1} crop V0`}
                                value={round3(crop.v0)}
                                onChange={(e) => {
                                  const v0 = clamp(Number(e.target.value) || 0, 0, Math.max(0, crop.v1 - 0.01));
                                  updateReceiver(selectedMapping.id, idx, { crop: { ...crop, v0: round3(v0) } });
                                }}
                              />
                            </label>
                            <label>
                              <span>U1</span>
                              <input
                                type="number"
                                step="any"
                                min={0.01}
                                max={1}
                                aria-label={`Receiver ${idx + 1} crop U1`}
                                value={round3(crop.u1)}
                                onChange={(e) => {
                                  const u1 = clamp(Number(e.target.value) || 1, Math.min(1, crop.u0 + 0.01), 1);
                                  updateReceiver(selectedMapping.id, idx, { crop: { ...crop, u1: round3(u1) } });
                                }}
                              />
                            </label>
                            <label>
                              <span>V1</span>
                              <input
                                type="number"
                                step="any"
                                min={0.01}
                                max={1}
                                aria-label={`Receiver ${idx + 1} crop V1`}
                                value={round3(crop.v1)}
                                onChange={(e) => {
                                  const v1 = clamp(Number(e.target.value) || 1, Math.min(1, crop.v0 + 0.01), 1);
                                  updateReceiver(selectedMapping.id, idx, { crop: { ...crop, v1: round3(v1) } });
                                }}
                              />
                            </label>
                          </>
                        );
                      })()}
                    </div>

                    <div style={{ display: 'flex', gap: '3px', flexWrap: 'wrap', marginTop: '4px' }}>
                      {QUAD_PRESETS.map((qp) => (
                        <button
                          key={qp.label}
                          type="button"
                          data-testid={`av-receiver-${idx}-warp-${qp.label.toLowerCase().replace(/\s+/g, '-')}`}
                          onClick={() => {
                            const res = validateConvexUvQuad(qp.quad);
                            if (!res.ok) {
                              setQuadError(res.reason);
                              return;
                            }
                            setQuadError(null);
                            updateReceiver(selectedMapping.id, idx, {
                              corners: qp.label === 'Normal' ? undefined : qp.quad,
                            });
                          }}
                        >
                          {qp.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}

              <button
                type="button"
                data-testid="av-delete-mapping"
                onClick={() => deleteMapping(selectedMapping.id)}
                style={{ marginTop: '8px', width: '100%' }}
              >
                Delete Video Mapping
              </button>
            </div>
          ) : (
            <p style={{ fontSize: '12px', opacity: 0.8 }}>
              No multi-surface video mappings yet. Create one to share a single synced video or test card across multiple walls with crop slices and 4-corner warp.
            </p>
          )}
        </div>
      )}

      {subtab === 'pixelMaps' && (
        <Suspense fallback={<p style={{ fontSize: '12px', opacity: 0.8 }}>Loading pixel-map editor…</p>}>
          <AvPixelMapEditor
            rig={rig}
            stage={stage}
            allocateId={() => allocateAvUuid(collectUsedIds(rig, stage))}
            onCommitPixelMaps={(nextPixelMaps: AvPixelMap[], statusMsg?: string) => {
              const ok = commitAv(
                rig,
                stage,
                { ...stage?.av, pixelMaps: nextPixelMaps.length ? nextPixelMaps : undefined },
                onCommitStage,
                onStatus,
              );
              if (ok && statusMsg) onStatus?.(statusMsg);
              return ok;
            }}
            getLiveSampleSource={getLiveSampleSource}
            getMasterLevel={getMasterLevel}
            getBlackout={getBlackout}
            onToggleBlackout={onToggleBlackout}
            onOpenPixelMapPreview={onOpenPixelMapPreview}
            onStatus={onStatus}
          />
        </Suspense>
      )}
    </div>
  );
}
