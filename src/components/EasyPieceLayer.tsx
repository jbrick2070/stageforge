import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { slotDepth, type EasyRecipe } from '../data/easyBuild';
import {
  proposePiecePlacement,
  copyPiece,
  copyPieceFailureCode,
  EASY_PIECE_KINDS,
  piecePlatforms,
  PIECE_PLACEMENT_REASON,
  removePieceMirrored,
  sceneryFeet,
  type EasyPieceKind,
  type EasyPieceTuple,
  type EasySceneryPieceKind,
  type PieceSpace,
} from '../data/easyPieces';
import { clipSegmentNearCamera, phoneBuildStageBounds, type CameraPose, type ProjectFn } from '../data/easyPieceView';
import { stageSurfaceHeight } from '../data/stageDesign';
import type { RigConfig } from '../types/show';

const PIECE_ACTION_ICONS = {
  zoom: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm5-2 4.5 4.5M8 10.5h5m-2.5-2.5v5',
  lower: 'M12 4v13m-5-5 5 5 5-5M5 21h14',
  higher: 'M12 17V4m-5 5 5-5 5 5M5 21h14',
  turn: 'M5 9a7.5 7.5 0 1 1-.1 6M4 4v6h6',
  smaller: 'M3 3l6 6m-5 0h5V4m12 17-6-6m5 0h-5v5',
  bigger: 'm9 9-6-6m0 5V3h5m7 12 6 6m0-5v5h-5',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  delete: 'M4 6h16m-14 0 1 14h10l1-14M9 6V3h6v3m-5 4v6m4-6v6',
};

function PieceActionLabel({ action, children }: { action: keyof typeof PIECE_ACTION_ICONS; children: string }) {
  return (
    <>
      <svg className="easy-piece-action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={PIECE_ACTION_ICONS[action]} />
      </svg>
      <span className="easy-piece-action-label">{children}</span>
    </>
  );
}

export type PieceEdgeSide = 'left' | 'right' | 'front' | 'back';

export interface PieceDragPreview {
  tuples: EasyPieceTuple[];
  valid: boolean;
  readout: string;
  anchor: [number, number, number];
}

export interface EasyPieceLayerProps {
  recipe: EasyRecipe;
  space: PieceSpace;
  selectedId: number | null;
  snap: boolean;
  mirror: boolean;
  projectPoint: ProjectFn;
  getStageCameraPose?: () => CameraPose | null | undefined;
  onFrameStage?: (pos: [number, number, number], target: [number, number, number]) => void;
  dragPreview: PieceDragPreview | null;
  phone?: boolean;
  onSelect: (id: number | null) => void;
  onApply: (next: EasyRecipe) => boolean;
  onStatus: (text: string) => void;
  onHandlePointerDown: (e: React.PointerEvent<HTMLButtonElement>, tuple: EasyPieceTuple) => void;
  onEdgePointerDown: (e: React.PointerEvent<HTMLButtonElement>, tuple: EasyPieceTuple, edge: PieceEdgeSide) => void;
  onHandleClick: (id: number) => void;
}

const SPEC_BY_KIND = new Map(EASY_PIECE_KINDS.map((k) => [k.kind, k]));
const EDGE_SIDES: readonly PieceEdgeSide[] = ['left', 'right', 'front', 'back'];

function pieceEdgeSegments(
  tuple: EasyPieceTuple,
  space: PieceSpace,
  allPlatforms: ReturnType<typeof piecePlatforms>,
): Array<[[number, number, number], [number, number, number]]> {
  const [, kind, xCm, zCm, a, b, upCm] = tuple;
  const spec = SPEC_BY_KIND.get(kind);
  if (!spec) return [];
  const x = xCm / 100;
  const z = zCm / 100;
  if (spec.category === 'deck') {
    const hw = a / 200;
    const hd = b / 200;
    const y = space.stageHeight + upCm / 100 + 0.02;
    const corners: Array<[number, number, number]> = [
      [x - hw, y, z - hd],
      [x + hw, y, z - hd],
      [x + hw, y, z + hd],
      [x - hw, y, z + hd],
    ];
    return [
      [corners[0], corners[1]],
      [corners[1], corners[2]],
      [corners[2], corners[3]],
      [corners[3], corners[0]],
    ];
  }
  const y = stageSurfaceHeight({ platforms: allPlatforms } as RigConfig, x, z) + 0.03;
  const feet = sceneryFeet(kind as EasySceneryPieceKind, x, z, a / 100, b);
  const segs: Array<[[number, number, number], [number, number, number]]> = [];
  for (const foot of feet) {
    const c = foot.corners;
    for (let i = 0; i < c.length; i++) {
      const p0 = c[i];
      const p1 = c[(i + 1) % c.length];
      segs.push([
        [p0.x, y, p0.z],
        [p1.x, y, p1.z],
      ]);
    }
  }
  return segs;
}

function buildClippedPath(
  segs: Array<[[number, number, number], [number, number, number]]>,
  pose: CameraPose,
  project: ProjectFn,
): { d: string; minX: number; maxX: number; minY: number; maxY: number } {
  const parts: string[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [a, b] of segs) {
    const clipped = clipSegmentNearCamera(pose, a, b, 0.5);
    if (!clipped) continue;
    const pa = project(clipped[0][0], clipped[0][1], clipped[0][2]);
    const pb = project(clipped[1][0], clipped[1][1], clipped[1][2]);
    if (!pa || !pb) continue;
    if (!Number.isFinite(pa.x) || !Number.isFinite(pa.y) || !Number.isFinite(pb.x) || !Number.isFinite(pb.y)) {
      continue;
    }
    minX = Math.min(minX, pa.x, pb.x);
    maxX = Math.max(maxX, pa.x, pb.x);
    minY = Math.min(minY, pa.y, pb.y);
    maxY = Math.max(maxY, pa.y, pb.y);
    parts.push(`M${pa.x.toFixed(1)},${pa.y.toFixed(1)}L${pb.x.toFixed(1)},${pb.y.toFixed(1)}`);
  }
  return { d: parts.join(''), minX, maxX, minY, maxY };
}

export function pieceCenterPoint(
  tuple: EasyPieceTuple,
  space: PieceSpace,
  allPlatforms: ReturnType<typeof piecePlatforms>,
): { x: number; y: number; z: number } {
  const [, kind, xCm, zCm, , , upCm] = tuple;
  const spec = SPEC_BY_KIND.get(kind);
  const x = xCm / 100;
  const z = zCm / 100;
  if (spec?.category === 'deck') {
    return { x, y: space.stageHeight + upCm / 100, z };
  }
  return { x, y: stageSurfaceHeight({ platforms: allPlatforms } as RigConfig, x, z), z };
}

function edgeMidpoint(tuple: EasyPieceTuple, space: PieceSpace, side: PieceEdgeSide): { x: number; y: number; z: number } {
  const [, , xCm, zCm, a, b, upCm] = tuple;
  const x = xCm / 100;
  const z = zCm / 100;
  const y = space.stageHeight + upCm / 100 + 0.02;
  const hw = a / 200;
  const hd = b / 200;
  if (side === 'left') return { x: x - hw, y, z };
  if (side === 'right') return { x: x + hw, y, z };
  if (side === 'front') return { x, y, z: z + hd };
  return { x, y, z: z - hd };
}

export const EasyPieceLayer: React.FC<EasyPieceLayerProps> = ({
  recipe,
  space,
  selectedId,
  snap,
  mirror,
  projectPoint,
  getStageCameraPose,
  onFrameStage,
  dragPreview,
  phone = false,
  onSelect,
  onApply,
  onStatus,
  onHandlePointerDown,
  onEdgePointerDown,
  onHandleClick,
}) => {
  const pieces = recipe.pieces ?? [];
  const allPlatforms = useMemo(
    () => [...space.base, ...piecePlatforms(pieces, space)],
    [space, pieces],
  );
  const selectedTuple = useMemo(
    () => (selectedId !== null ? pieces.find((p) => p[0] === selectedId) ?? null : null),
    [pieces, selectedId],
  );
  const selectedSpec = selectedTuple ? SPEC_BY_KIND.get(selectedTuple[1]) ?? null : null;
  const selectedIsDeck = selectedSpec?.category === 'deck';

  const labelsById = useMemo(() => {
    const seen = new Map<EasyPieceKind, number>();
    const map = new Map<number, string>();
    for (const [id, kind] of pieces) {
      const n = (seen.get(kind) ?? 0) + 1;
      seen.set(kind, n);
      map.set(id, `${SPEC_BY_KIND.get(kind)?.label ?? kind} ${n}`);
    }
    return map;
  }, [pieces]);

  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pathRefs = useRef<Array<SVGPathElement | null>>([]);
  const edgeRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const barRef = useRef<HTMLDivElement | null>(null);
  const previewPathRef = useRef<SVGPathElement | null>(null);
  const readoutRef = useRef<HTMLDivElement | null>(null);
  const lastPoseKeyRef = useRef('');

  const dataRef = useRef({
    pieces,
    space,
    allPlatforms,
    selectedId,
    selectedTuple,
    selectedIsDeck,
    projectPoint,
    getStageCameraPose,
    dragPreview,
    phone,
  });
  dataRef.current = {
    pieces,
    space,
    allPlatforms,
    selectedId,
    selectedTuple,
    selectedIsDeck,
    projectPoint,
    getStageCameraPose,
    dragPreview,
    phone,
  };

  const applySelectedNext = (nextTuple: EasyPieceTuple) => {
    if (!selectedTuple) return;
    const edited = proposePiecePlacement(pieces, space, {
      type: 'edit', primaryId: selectedTuple[0], candidate: nextTuple, mirror,
    });
    if (!edited.ok) {
      onStatus(PIECE_PLACEMENT_REASON[edited.code]);
      return;
    }
    if (onApply({ ...recipe, v: 2, pieces: edited.pieces })) onStatus('');
  };

  const handleTurn = () => {
    if (!selectedTuple || !selectedSpec) return;
    const [id, kind, xCm, zCm, a, b, upCm] = selectedTuple;
    const next: EasyPieceTuple =
      selectedSpec.category === 'deck'
        ? [id, kind, xCm, zCm, b, a, upCm]
        : [id, kind, xCm, zCm, a, (b + 45) % 360, 0];
    applySelectedNext(next);
  };

  const handleResize = (dir: -1 | 1) => {
    if (!selectedTuple || !selectedSpec) return;
    const [id, kind, xCm, zCm, a, b, upCm] = selectedTuple;
    if (selectedSpec.category === 'deck') {
      const na = a + dir * 50;
      const nb = b + dir * 50;
      if (na < 100 || na > 800 || nb < 100 || nb > 800) {
        onStatus(PIECE_PLACEMENT_REASON['size-limit']);
        return;
      }
      applySelectedNext([id, kind, xCm, zCm, na, nb, upCm]);
    } else {
      const na = a + dir * 10;
      if (na < 35 || na > 200) {
        onStatus(PIECE_PLACEMENT_REASON['size-limit']);
        return;
      }
      applySelectedNext([id, kind, xCm, zCm, na, b, 0]);
    }
  };

  const handleElevation = (dir: -1 | 1) => {
    if (!selectedTuple || !selectedIsDeck) return;
    const [id, kind, xCm, zCm, a, b, upCm] = selectedTuple;
    const nextUp = upCm + dir * 20;
    if (nextUp < 0) {
      onStatus(PIECE_PLACEMENT_REASON['height-clamp']);
      return;
    }
    applySelectedNext([id, kind, xCm, zCm, a, b, nextUp]);
  };

  const handleCopy = () => {
    if (!selectedTuple) return;
    const copied = copyPiece(pieces, selectedTuple[0], space);
    if (!copied) {
      onStatus(PIECE_PLACEMENT_REASON[copyPieceFailureCode(pieces, selectedTuple[0])]);
      return;
    }
    if (onApply({ ...recipe, v: 2, pieces: copied.pieces })) {
      onSelect(copied.id);
      onStatus('');
    }
  };

  const handleLookCloser = () => {
    if (!selectedTuple || !selectedSpec || !onFrameStage) return;
    const [, kind, xCm, zCm, a, b, upCm] = selectedTuple;
    const x = xCm / 100;
    const z = zCm / 100;
    let t: [number, number, number];
    let longestSide: number;
    if (selectedSpec.category === 'deck') {
      const w = a / 100;
      const d = b / 100;
      const h = Math.max(0.4, upCm / 100);
      t = [x, space.stageHeight + upCm / 100, z];
      longestSide = Math.max(w, d, h);
    } else {
      const scale = a / 100;
      const height = selectedSpec.height * scale;
      const surface = stageSurfaceHeight({ platforms: allPlatforms } as RigConfig, x, z);
      const feet = sceneryFeet(kind as EasySceneryPieceKind, x, z, scale, b);
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const foot of feet) {
        for (const c of foot.corners) {
          if (c.x < minX) minX = c.x;
          if (c.x > maxX) maxX = c.x;
          if (c.z < minZ) minZ = c.z;
          if (c.z > maxZ) maxZ = c.z;
        }
      }
      if (!Number.isFinite(minX)) {
        minX = x - scale;
        maxX = x + scale;
        minZ = z - scale;
        maxZ = z + scale;
      }
      const cx = (minX + maxX) / 2;
      const cz = (minZ + maxZ) / 2;
      t = [cx, surface + height / 2, cz];
      longestSide = Math.max(maxX - minX, maxZ - minZ, height);
    }
    const dist = Math.max(4, 2.2 * longestSide);
    const currentPose = getStageCameraPose?.() ?? null;
    const dx = (currentPose?.position[0] ?? t[0]) - t[0];
    const dz = (currentPose?.position[2] ?? (t[2] + 10)) - t[2];
    const horiz = Math.hypot(dx, dz);
    const dirX = horiz < 0.05 ? 0 : dx / horiz;
    const dirZ = horiz < 0.05 ? 1 : dz / horiz;
    const minEl = (15 * Math.PI) / 180;
    const maxEl = (75 * Math.PI) / 180;
    const rawEl =
      currentPose && horiz >= 0.05
        ? Math.atan2(currentPose.position[1] - t[1], horiz)
        : (25 * Math.PI) / 180;
    const elev = Math.min(maxEl, Math.max(minEl, rawEl));
    const p: [number, number, number] = [
      t[0] + dirX * Math.cos(elev) * dist,
      Math.max(0.5, t[1] + Math.sin(elev) * dist),
      t[2] + dirZ * Math.cos(elev) * dist,
    ];
    onFrameStage(p, t);
  };

  const handleDelete = () => {
    if (!selectedTuple) return;
    const nextPieces = removePieceMirrored(pieces, selectedTuple[0], space, mirror);
    if (!nextPieces) {
      onStatus('Something stands on it. Move that first.');
      return;
    }
    const nextRecipe: EasyRecipe = nextPieces.length
      ? { ...recipe, v: 2, pieces: nextPieces }
      : { ...recipe, pieces: undefined };
    if (onApply(nextRecipe)) {
      onSelect(null);
      onStatus('Removed.');
    }
  };

  const handleGroupKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!selectedTuple || e.ctrlKey || e.metaKey || e.altKey) return;
    const stepCm = snap ? 50 : 10;
    const [id, kind, xCm, zCm, a, b, upCm] = selectedTuple;
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
    };
    if (e.key === 'ArrowLeft') {
      stop();
      applySelectedNext([id, kind, xCm - stepCm, zCm, a, b, upCm]);
    } else if (e.key === 'ArrowRight') {
      stop();
      applySelectedNext([id, kind, xCm + stepCm, zCm, a, b, upCm]);
    } else if (e.key === 'ArrowUp') {
      stop();
      applySelectedNext([id, kind, xCm, zCm - stepCm, a, b, upCm]);
    } else if (e.key === 'ArrowDown') {
      stop();
      applySelectedNext([id, kind, xCm, zCm + stepCm, a, b, upCm]);
    } else if (e.key === 'r' || e.key === 'R') {
      stop();
      handleTurn();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      stop();
      handleDelete();
    } else if (e.key === 'Escape') {
      stop();
      onSelect(null);
    }
  };

  const updatePositions = (force = false) => {
    const {
      pieces: curPieces,
      space: curSpace,
      allPlatforms: curPlatforms,
      selectedId: curSel,
      selectedTuple: curSelTuple,
      selectedIsDeck: curSelIsDeck,
      projectPoint: proj,
      getStageCameraPose: getPose,
      dragPreview: preview,
      phone: isPhone,
    } = dataRef.current;
    const pose = getPose?.() ?? null;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

    const previewKey = preview
      ? `${preview.valid ? 1 : 0}:${preview.readout}:${JSON.stringify(preview.tuples)}`
      : 'none';
    const selKey = curSelTuple ? JSON.stringify(curSelTuple) : 'none';
    const targetProj = pose ? proj(pose.target[0], pose.target[1], pose.target[2]) : null;
    const offsetProj = pose ? proj(pose.target[0] + 1, pose.target[1], pose.target[2]) : null;
    const targetKey = targetProj && Number.isFinite(targetProj.x) && Number.isFinite(targetProj.y)
      ? `${targetProj.x.toFixed(1)},${targetProj.y.toFixed(1)}`
      : 'none';
    const offsetKey = offsetProj && Number.isFinite(offsetProj.x) && Number.isFinite(offsetProj.y)
      ? `${offsetProj.x.toFixed(1)},${offsetProj.y.toFixed(1)}`
      : 'none';
    const poseKey = pose
      ? `${pose.position[0].toFixed(4)},${pose.position[1].toFixed(4)},${pose.position[2].toFixed(4)}|${pose.target[0].toFixed(4)},${pose.target[1].toFixed(4)},${pose.target[2].toFixed(4)}|${targetKey}|${offsetKey}|${vw}x${vh}|${curPieces.length}|${selKey}|${previewKey}|${isPhone ? 1 : 0}`
      : `none|${vw}x${vh}`;
    if (!force && poseKey === lastPoseKeyRef.current) return;
    lastPoseKeyRef.current = poseKey;

    // Phase 1: reads & projections only
    const handleTransforms: Array<string | null> = new Array(curPieces.length);
    const changedPiecePaths: Array<[SVGPathElement, string]> = [];
    let selBbox: { minX: number; maxX: number; minY: number; maxY: number } | null = null;

    for (let i = 0; i < curPieces.length; i++) {
      const tuple = curPieces[i];
      const path = pathRefs.current[i];
      if (!pose) {
        handleTransforms[i] = null;
        if (path && path.getAttribute('d') !== '') changedPiecePaths.push([path, '']);
        continue;
      }
      const center = pieceCenterPoint(tuple, curSpace, curPlatforms);
      const depth = slotDepth(pose, center);
      if (depth < 0.5) {
        handleTransforms[i] = null;
      } else {
        const p = proj(center.x, center.y, center.z);
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < -24 || p.x > vw + 24 || p.y < -24 || p.y > vh + 24) {
          handleTransforms[i] = null;
        } else {
          handleTransforms[i] = `translate(${(p.x - 22).toFixed(1)}px, ${(p.y - 22).toFixed(1)}px)`;
        }
      }
      const built = buildClippedPath(pieceEdgeSegments(tuple, curSpace, curPlatforms), pose, proj);
      if (path && path.getAttribute('d') !== built.d) changedPiecePaths.push([path, built.d]);
      if (tuple[0] === curSel && Number.isFinite(built.minX)) {
        selBbox = { minX: built.minX, maxX: built.maxX, minY: built.minY, maxY: built.maxY };
      }
    }

    const edgeTransforms: Array<string | null> = [null, null, null, null];
    if (pose && curSelTuple && curSelIsDeck && !preview) {
      for (let i = 0; i < EDGE_SIDES.length; i++) {
        const mp = edgeMidpoint(curSelTuple, curSpace, EDGE_SIDES[i]);
        if (slotDepth(pose, mp) >= 0.5) {
          const ep = proj(mp.x, mp.y, mp.z);
          if (ep && Number.isFinite(ep.x) && Number.isFinite(ep.y) && ep.x >= -24 && ep.x <= vw + 24 && ep.y >= -24 && ep.y <= vh + 24) {
            edgeTransforms[i] = `translate(${(ep.x - 22).toFixed(1)}px, ${(ep.y - 22).toFixed(1)}px)`;
          }
        }
      }
    }

    const sheetEl = isPhone ? document.querySelector('[data-testid="easy-build-sheet"]') : null;
    const bottomEl = isPhone ? null : document.querySelector('.easy-build-bottom');
    const headerEl = document.querySelector('header.stage-transport');
    const phoneStage = sheetEl ? phoneBuildStageBounds(sheetEl) : null;
    const freeLeft = isPhone ? (phoneStage?.left ?? 0) + 6 : 138;
    const freeRight = isPhone ? (phoneStage?.right ?? vw) - 6 : vw - 266;
    const freeTop = (phoneStage?.top ?? headerEl?.getBoundingClientRect().bottom ?? 64) + 6;
    const freeBottom = (phoneStage?.bottom ?? bottomEl?.getBoundingClientRect().top
      ?? (isPhone ? vh * 0.58 : vh - 56)) - 6;

    let previewPath = '';
    const previewPathEl = previewPathRef.current;
    let readoutTransform: string | null = null;
    const readoutEl = readoutRef.current;
    if (pose && preview && preview.tuples.length > 0) {
      const movedPlatforms = piecePlatforms(preview.tuples, curSpace);
      const previewPlatforms = [
        ...curPlatforms.filter((current) => !movedPlatforms.some((moved) => moved.id === current.id)),
        ...movedPlatforms,
      ];
      const segs: Array<[[number, number, number], [number, number, number]]> = [];
      for (const t of preview.tuples) {
        segs.push(...pieceEdgeSegments(t, curSpace, previewPlatforms));
      }
      previewPath = buildClippedPath(segs, pose, proj).d;
      const depth = slotDepth(pose, { x: preview.anchor[0], y: preview.anchor[1], z: preview.anchor[2] });
      if (readoutEl && depth >= 0.5) {
        const ap = proj(preview.anchor[0], preview.anchor[1], preview.anchor[2]);
        if (ap && Number.isFinite(ap.x) && Number.isFinite(ap.y)) {
          const rx = Math.max(freeLeft, Math.min(freeRight - readoutEl.offsetWidth, ap.x + 18));
          const ry = Math.max(freeTop, Math.min(freeBottom - readoutEl.offsetHeight, ap.y - 34));
          readoutTransform = `translate(${rx.toFixed(1)}px, ${ry.toFixed(1)}px)`;
        }
      }
    }

    const previewPathChanged = previewPathEl?.getAttribute('d') !== previewPath;

    let barTransform: string | null = null;
    const barEl = barRef.current;
    if (barEl && curSelTuple && selBbox && !preview) {
      const bw = barEl.offsetWidth;
      const bh = barEl.offsetHeight;
      const cx = (selBbox.minX + selBbox.maxX) / 2;
      const bx = Math.max(freeLeft, Math.min(freeRight - bw, cx - bw / 2));
      let by = selBbox.maxY + 16;
      if (by + bh > freeBottom) {
        const above = selBbox.minY - 16 - bh;
        by = above >= freeTop ? above : Math.max(freeTop, freeBottom - bh);
      }
      by = Math.max(freeTop, Math.min(freeBottom - bh, by));
      barTransform = `translate(${bx.toFixed(1)}px, ${by.toFixed(1)}px)`;
    }

    // Phase 2: DOM writes only
    for (let i = 0; i < curPieces.length; i++) {
      const btn = btnRefs.current[i];
      if (btn) {
        const t = handleTransforms[i];
        if (t === null) {
          if (btn.style.display !== 'none') btn.style.display = 'none';
        } else {
          if (btn.style.display !== 'inline-flex') btn.style.display = 'inline-flex';
          btn.style.transform = t;
        }
      }
    }
    for (const [path, d] of changedPiecePaths) path.setAttribute('d', d);
    for (let i = 0; i < EDGE_SIDES.length; i++) {
      const eb = edgeRefs.current[i];
      if (!eb) continue;
      const t = edgeTransforms[i];
      if (t === null) {
        if (eb.style.display !== 'none') eb.style.display = 'none';
      } else {
        if (eb.style.display !== 'inline-flex') eb.style.display = 'inline-flex';
        eb.style.transform = t;
      }
    }
    if (barEl) {
      barEl.style.visibility = barTransform === null ? 'hidden' : 'visible';
      if (barTransform !== null) {
        barEl.style.transform = barTransform;
      }
    }
    if (previewPathEl) {
      if (previewPathChanged) previewPathEl.setAttribute('d', previewPath);
      previewPathEl.setAttribute('stroke', preview?.valid ? '#4ade80' : '#f87171');
      previewPathEl.setAttribute('fill', preview?.valid ? 'rgba(74, 222, 128, 0.22)' : 'rgba(248, 113, 113, 0.24)');
    }
    if (readoutEl) {
      readoutEl.style.visibility = readoutTransform === null ? 'hidden' : 'visible';
      if (readoutTransform !== null) readoutEl.style.transform = readoutTransform;
    }
  };

  useLayoutEffect(() => {
    updatePositions(true);
  });

  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => updatePositions(true));
    for (const selector of ['header.stage-transport', '[data-testid="easy-build-sheet"]', '.easy-build-bottom']) {
      const element = document.querySelector(selector);
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
    // The frame updater reads the current props through dataRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone]);

  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      updatePositions(false);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className={phone ? 'easy-piece-layer easy-piece-layer--phone' : 'easy-piece-layer'}
      role="group"
      aria-label="Pieces on the stage"
      data-no-fly=""
      onKeyDown={handleGroupKeyDown}
    >
      <svg className="easy-piece-svg" aria-hidden="true">
        {pieces.map((tuple, idx) => (
          <path
            key={tuple[0]}
            ref={(el) => {
              pathRefs.current[idx] = el;
            }}
            className={selectedId === tuple[0] ? 'easy-piece-outline is-selected' : 'easy-piece-outline'}
          />
        ))}
        <path
          ref={previewPathRef}
          className="easy-piece-preview-outline"
          data-testid="easy-piece-preview"
          data-valid={dragPreview ? String(dragPreview.valid) : undefined}
        />
      </svg>

      {pieces.map((tuple, idx) => {
        const id = tuple[0];
        const label = labelsById.get(id) ?? `Piece ${id}`;
        return (
          <button
            key={id}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            data-testid={`easy-piece-handle-${id}`}
            aria-label={label}
            aria-pressed={selectedId === id}
            className={selectedId === id ? 'easy-piece-handle is-selected' : 'easy-piece-handle'}
            onPointerDown={(e) => onHandlePointerDown(e, tuple)}
            onClick={() => onHandleClick(id)}
          >
            <span className="easy-piece-handle-dot" aria-hidden="true" />
          </button>
        );
      })}

      {selectedTuple && selectedIsDeck &&
        EDGE_SIDES.map((side, idx) => (
          <button
            key={side}
            ref={(el) => {
              edgeRefs.current[idx] = el;
            }}
            type="button"
            data-testid={`easy-piece-edge-${side}`}
            aria-label={`Resize ${side} edge`}
            className={`easy-piece-edge-handle is-${side}`}
            onPointerDown={(e) => onEdgePointerDown(e, selectedTuple, side)}
          >
            <span className="easy-piece-edge-dot" aria-hidden="true" />
          </button>
        ))}

      {selectedTuple && (
        <div
          ref={barRef}
          data-testid="easy-piece-bar"
          role="toolbar"
          aria-label="Selected piece controls"
          className={selectedIsDeck ? 'easy-piece-bar is-deck' : 'easy-piece-bar'}
        >
          {onFrameStage && (
            <button
              type="button"
              data-testid="easy-piece-zoom"
              aria-label="Look closer"
              className="easy-piece-bar-btn"
              onClick={handleLookCloser}
            >
              <PieceActionLabel action="zoom">Look closer</PieceActionLabel>
            </button>
          )}
          {selectedIsDeck && (
            <>
              <button
                type="button"
                data-testid="easy-piece-lower"
                aria-label="Lower"
                className="easy-piece-bar-btn"
                onClick={() => handleElevation(-1)}
              >
                <PieceActionLabel action="lower">Lower</PieceActionLabel>
              </button>
              <button
                type="button"
                data-testid="easy-piece-higher"
                aria-label="Higher"
                className="easy-piece-bar-btn"
                onClick={() => handleElevation(1)}
              >
                <PieceActionLabel action="higher">Higher</PieceActionLabel>
              </button>
            </>
          )}
          <button
            type="button"
            data-testid="easy-piece-turn"
            aria-label="Turn"
            className="easy-piece-bar-btn"
            onClick={handleTurn}
          >
            <PieceActionLabel action="turn">Turn</PieceActionLabel>
          </button>
          <button
            type="button"
            data-testid="easy-piece-smaller"
            aria-label="Smaller"
            className="easy-piece-bar-btn"
            onClick={() => handleResize(-1)}
          >
            <PieceActionLabel action="smaller">Smaller</PieceActionLabel>
          </button>
          <button
            type="button"
            data-testid="easy-piece-bigger"
            aria-label="Bigger"
            className="easy-piece-bar-btn"
            onClick={() => handleResize(1)}
          >
            <PieceActionLabel action="bigger">Bigger</PieceActionLabel>
          </button>
          <button
            type="button"
            data-testid="easy-piece-copy"
            aria-label="Copy"
            className="easy-piece-bar-btn"
            onClick={handleCopy}
          >
            <PieceActionLabel action="copy">Copy</PieceActionLabel>
          </button>
          <button
            type="button"
            data-testid="easy-piece-delete"
            aria-label="Delete"
            className="easy-piece-bar-btn is-danger"
            onClick={handleDelete}
          >
            <PieceActionLabel action="delete">Delete</PieceActionLabel>
          </button>
        </div>
      )}

      <div
        ref={readoutRef}
        data-testid="easy-piece-readout"
        className="easy-piece-readout"
        data-valid={dragPreview ? String(dragPreview.valid) : undefined}
      >
        {dragPreview?.readout ?? ''}
      </div>
    </div>
  );
};
