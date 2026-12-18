import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { HardwareType } from '../data/equipmentCatalog';
import {
  EASY_FLOOR_PARTS,
  EASY_HUNG_PARTS,
  easySlotPoints,
  sameSlotRef,
  slotDepth,
  slotOccupiedLetter,
  type EasyRecipe,
  type EasySlotPoint,
  type EasySlotRef,
} from '../data/easyBuild';
import { EquipmentThumbnail } from './EquipmentThumbnail';

export interface ProjectedSlotCandidate {
  ref: EasySlotRef;
  sx: number;
  sy: number;
  depth: number;
}

export interface EasySlotLayerProps {
  recipe: EasyRecipe;
  projectPoint?: (x: number, y: number, z: number) => { x: number; y: number } | null | undefined;
  getStageCameraPose?: () => { position: [number, number, number]; target: [number, number, number] } | null | undefined;
  projectedRef: React.MutableRefObject<ProjectedSlotCandidate[]>;
  snapTarget: EasySlotRef | null;
  snapTwin: EasySlotRef | null;
  popKeys: ReadonlySet<string>;
  onSlotPointerDown: (e: React.PointerEvent<HTMLButtonElement>, ref: EasySlotRef, letter: string) => void;
  onSlotClick: (ref: EasySlotRef, letter: string, sx: number, sy: number) => void;
}

const ALL_PARTS = [...EASY_HUNG_PARTS, ...EASY_FLOOR_PARTS] as const;

export function slotKey(ref: EasySlotRef): string {
  return ref.kind === 'row' ? `r${ref.row}-${ref.slot}` : `f-${ref.slot}`;
}

function partMetaForLetter(letter: string): { type: HardwareType; label: string } | null {
  const found = ALL_PARTS.find((p) => p.letter === letter);
  return found ? { type: found.type, label: found.label } : null;
}

function slotAriaLabel(pt: EasySlotPoint, letter: string): string {
  const place =
    pt.ref.kind === 'row'
      ? `Truss ${pt.ref.row + 1} slot ${pt.ref.slot + 1}`
      : `Floor slot ${pt.ref.slot + 1}`;
  const part = letter ? partMetaForLetter(letter) : null;
  if (part) return `${place}: ${part.label}`;
  return pt.centre ? `${place}: empty centre slot` : `${place}: empty slot`;
}

function markerRadius(pt: EasySlotPoint, occupied: boolean): number {
  if (occupied) return 14;
  return pt.centre ? 13 : 9;
}

export const EasySlotLayer: React.FC<EasySlotLayerProps> = ({
  recipe,
  projectPoint,
  getStageCameraPose,
  projectedRef,
  snapTarget,
  snapTwin,
  popKeys,
  onSlotPointerDown,
  onSlotClick,
}) => {
  const points = useMemo(() => easySlotPoints(recipe), [recipe]);
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pointsRef = useRef(points);
  const recipeRef = useRef(recipe);
  const projectRef = useRef(projectPoint);
  const poseRef = useRef(getStageCameraPose);

  pointsRef.current = points;
  recipeRef.current = recipe;
  projectRef.current = projectPoint;
  poseRef.current = getStageCameraPose;

  const updatePositions = () => {
    const pts = pointsRef.current;
    const getPose = poseRef.current;
    const project = projectRef.current;
    const pose = getPose?.() ?? null;
    const curRecipe = recipeRef.current;
    const nextProjected: ProjectedSlotCandidate[] = new Array(pts.length);
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      const el = btnRefs.current[i];
      if (!pose || !project) {
        if (el) el.style.display = 'none';
        nextProjected[i] = { ref: pt.ref, sx: -9999, sy: -9999, depth: -1 };
        continue;
      }
      const depth = slotDepth(pose, pt);
      if (depth < 0.5) {
        if (el) el.style.display = 'none';
        nextProjected[i] = { ref: pt.ref, sx: -9999, sy: -9999, depth };
        continue;
      }
      const proj = project(pt.x, pt.y, pt.z);
      if (!proj || !Number.isFinite(proj.x) || !Number.isFinite(proj.y) || proj.x < 0 || proj.x > vw || proj.y < 0 || proj.y > vh) {
        if (el) el.style.display = 'none';
        nextProjected[i] = { ref: pt.ref, sx: -9999, sy: -9999, depth: -1 };
        continue;
      }
      const occupied = Boolean(slotOccupiedLetter(curRecipe, pt.ref));
      const r = markerRadius(pt, occupied);
      if (el) {
        el.style.display = 'inline-flex';
        el.style.transform = `translate(${(proj.x - r).toFixed(1)}px, ${(proj.y - r).toFixed(1)}px)`;
      }
      nextProjected[i] = { ref: pt.ref, sx: proj.x, sy: proj.y, depth };
    }
    projectedRef.current = nextProjected;
  };

  useLayoutEffect(() => {
    updatePositions();
  });

  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      updatePositions();
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="easy-slot-layer" aria-label="Stage part slots">
      {points.map((pt, idx) => {
        const key = slotKey(pt.ref);
        const letter = slotOccupiedLetter(recipe, pt.ref);
        const part = letter ? partMetaForLetter(letter) : null;
        const isTarget = sameSlotRef(pt.ref, snapTarget);
        const isTwin = !isTarget && sameSlotRef(pt.ref, snapTwin);
        const snapState = isTarget ? 'target' : isTwin ? 'twin' : undefined;
        const popping = popKeys.has(key);

        return (
          <button
            key={key}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            data-testid={`easy-slot-${key}`}
            data-occupied={letter}
            data-snap={snapState}
            aria-label={slotAriaLabel(pt, letter)}
            className={`easy-slot-marker${part ? ' is-occupied' : pt.centre ? ' is-centre' : ''}`}
            onPointerDown={(e) => onSlotPointerDown(e, pt.ref, letter)}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              onSlotClick(pt.ref, letter, rect.left + rect.width / 2, rect.top + rect.height / 2);
            }}
          >
            <span className={`easy-slot-inner${popping ? ' easy-slot-pop' : ''}`}>
              {part ? (
                <EquipmentThumbnail type={part.type} className="w-6 h-6" />
              ) : (
                <span className="easy-slot-ring">{pt.centre && <span className="easy-slot-dot" />}</span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
};
