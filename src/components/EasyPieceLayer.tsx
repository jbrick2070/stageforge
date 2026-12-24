import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { slotDepth, type EasyRecipe } from '../data/easyBuild';
import {
  EASY_PIECE_KINDS,
  piecePlatforms,
  sceneryFeet,
  type EasyPieceKind,
  type EasyPieceTuple,
  type EasySceneryPieceKind,
  type PieceSpace,
} from '../data/easyPieces';
import { clipSegmentNearCamera, type CameraPose, type ProjectFn } from '../data/easyPieceView';
import { stageSurfaceHeight } from '../data/stageDesign';
import type { RigConfig } from '../types/show';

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
  projectPoint: ProjectFn;
  getStageCameraPose?: () => CameraPose | null | undefined;
  dragPreview: PieceDragPreview | null;
  phone?: boolean;
  onSelect: (id: number | null) => void;
  onHandlePointerDown: (e: React.PointerEvent<HTMLButtonElement>, tuple: EasyPieceTuple) => void;
  onHandleClick: (id: number) => void;
}

const SPEC_BY_KIND = new Map(EASY_PIECE_KINDS.map((k) => [k.kind, k]));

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
): string {
  const parts: string[] = [];
  for (const [a, b] of segs) {
    const clipped = clipSegmentNearCamera(pose, a, b, 0.5);
    if (!clipped) continue;
    const pa = project(clipped[0][0], clipped[0][1], clipped[0][2]);
    const pb = project(clipped[1][0], clipped[1][1], clipped[1][2]);
    if (!pa || !pb) continue;
    if (!Number.isFinite(pa.x) || !Number.isFinite(pa.y) || !Number.isFinite(pb.x) || !Number.isFinite(pb.y)) {
      continue;
    }
    parts.push(`M${pa.x.toFixed(1)},${pa.y.toFixed(1)}L${pb.x.toFixed(1)},${pb.y.toFixed(1)}`);
  }
  return parts.join('');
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

export const EasyPieceLayer: React.FC<EasyPieceLayerProps> = ({
  recipe,
  space,
  selectedId,
  projectPoint,
  getStageCameraPose,
  dragPreview,
  phone = false,
  onHandlePointerDown,
  onHandleClick,
}) => {
  const pieces = recipe.pieces ?? [];
  const allPlatforms = useMemo(
    () => [...space.base, ...piecePlatforms(pieces, space)],
    [space, pieces],
  );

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
  const previewPathRef = useRef<SVGPathElement | null>(null);
  const readoutRef = useRef<HTMLDivElement | null>(null);
  const lastPoseKeyRef = useRef('');

  const dataRef = useRef({ pieces, space, allPlatforms, selectedId, projectPoint, getStageCameraPose, dragPreview, phone });
  dataRef.current = { pieces, space, allPlatforms, selectedId, projectPoint, getStageCameraPose, dragPreview, phone };

  const updatePositions = (force = false) => {
    const {
      pieces: curPieces,
      space: curSpace,
      allPlatforms: curPlatforms,
      selectedId: curSel,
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
    const poseKey = pose
      ? `${pose.position[0].toFixed(4)},${pose.position[1].toFixed(4)},${pose.position[2].toFixed(4)}|${pose.target[0].toFixed(4)},${pose.target[1].toFixed(4)},${pose.target[2].toFixed(4)}|${vw}x${vh}|${curPieces.length}|${curSel ?? 'n'}|${previewKey}`
      : `none|${vw}x${vh}`;
    if (!force && poseKey === lastPoseKeyRef.current) return;
    lastPoseKeyRef.current = poseKey;

    // Phase 1: reads & projections only
    const handleTransforms: Array<string | null> = new Array(curPieces.length);
    const piecePaths: string[] = new Array(curPieces.length);

    for (let i = 0; i < curPieces.length; i++) {
      const tuple = curPieces[i];
      if (!pose) {
        handleTransforms[i] = null;
        piecePaths[i] = '';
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
      piecePaths[i] = buildClippedPath(pieceEdgeSegments(tuple, curSpace, curPlatforms), pose, proj);
    }

    let previewPath = '';
    let readoutTransform: string | null = null;
    if (pose && preview && preview.tuples.length > 0) {
      const previewPlatforms = [...curPlatforms, ...piecePlatforms(preview.tuples, curSpace)];
      const segs: Array<[[number, number, number], [number, number, number]]> = [];
      for (const t of preview.tuples) {
        segs.push(...pieceEdgeSegments(t, curSpace, previewPlatforms));
      }
      previewPath = buildClippedPath(segs, pose, proj);
      const depth = slotDepth(pose, { x: preview.anchor[0], y: preview.anchor[1], z: preview.anchor[2] });
      if (depth >= 0.5) {
        const ap = proj(preview.anchor[0], preview.anchor[1], preview.anchor[2]);
        if (ap && Number.isFinite(ap.x) && Number.isFinite(ap.y)) {
          const minX = isPhone ? 8 : 140;
          const maxX = isPhone ? Math.max(8, vw - 188) : Math.max(140, vw - 260 - 188);
          const rx = Math.max(minX, Math.min(maxX, ap.x + 18));
          const ry = Math.max(72, Math.min(vh - (isPhone ? 120 : 96), ap.y - 34));
          readoutTransform = `translate(${rx.toFixed(1)}px, ${ry.toFixed(1)}px)`;
        }
      }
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
      const path = pathRefs.current[i];
      if (path) path.setAttribute('d', piecePaths[i]);
    }
    if (previewPathRef.current) {
      previewPathRef.current.setAttribute('d', previewPath);
      previewPathRef.current.setAttribute('stroke', preview?.valid ? '#4ade80' : '#f87171');
      previewPathRef.current.setAttribute('fill', preview?.valid ? 'rgba(74, 222, 128, 0.22)' : 'rgba(248, 113, 113, 0.24)');
    }
    if (readoutRef.current) {
      if (readoutTransform === null || !preview) {
        readoutRef.current.style.display = 'none';
      } else {
        readoutRef.current.style.display = 'block';
        readoutRef.current.style.transform = readoutTransform;
      }
    }
  };

  useLayoutEffect(() => {
    updatePositions(true);
  });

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
    <div className="easy-piece-layer" role="group" aria-label="Pieces on the stage" data-no-fly="">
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

      <div
        ref={readoutRef}
        data-testid="easy-piece-readout"
        className="easy-piece-readout"
        data-valid={dragPreview ? String(dragPreview.valid) : undefined}
        style={{ display: 'none' }}
      >
        {dragPreview?.readout ?? ''}
      </div>
    </div>
  );
};
