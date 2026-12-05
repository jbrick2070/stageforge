import type { RigConfig } from '../types/show';
import type { LinkedSelectionObject } from './linkedSelection';
import type { NativeStage, StageLayoutModel } from './showFile';

export type GizmoViewMode = 'perspective' | 'ortho-top' | 'ortho-front' | 'ortho-side';
import { MAX_RIG_COORDINATE, stageSurfaceHeight, trussCenterLine } from './stageDesign';
import {
  commitDraggedFixturePose,
  computeDraggedFixturePose,
  fixtureSelectionKey,
  type FixtureWorldPose,
} from './fixtureDrag';
import type { FixturePlacement } from './fixturePlacement';
import { modelWorldY, upsertStageModel } from './stageModels';

export type GizmoMode = 'translate' | 'rotate';

export const GIZMO_TRANSLATION_SNAP_M = 0.1;
export const GIZMO_ROTATION_SNAP_DEG = 15;
export const GIZMO_ROTATION_SNAP_RAD = (GIZMO_ROTATION_SNAP_DEG * Math.PI) / 180;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EPS_POS = 1e-4;
const EPS_ROT = 1e-4;

export interface GizmoCapabilities {
  supported: boolean;
  translate: boolean;
  rotate: boolean;
  axes: { x: boolean; y: boolean; z: boolean };
  reason?: string;
  rotateReason?: string;
}

export interface GizmoStartPose {
  kind: 'fixture' | 'model';
  organizationKey: string;
  x: number;
  y: number;
  z: number;
  yawRad: number;
  authoredY: number;
  autoGround?: boolean;
  fixture?: FixturePlacement;
  model?: StageLayoutModel;
}

export interface GizmoPoseSample {
  x: number;
  y: number;
  z: number;
  yawRad: number;
  authoredY: number;
  yawDeg: number;
}

export type GizmoCommitResult =
  | { kind: 'fixture'; rig: RigConfig; selectionKey: string }
  | { kind: 'model'; stage: NativeStage; modelId: string };

function round3(value: number): number {
  const rounded = Number(value.toFixed(3));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function snapValue(value: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) return value;
  return Math.round(value / step) * step;
}

function clampCoord(value: number, limit: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-limit, Math.min(limit, value));
}

/** Wrap any finite radian angle into (-pi, pi] cleanly for schema v21 pose.yaw compliance. */
export function wrapRadiansSigned(rad: number): number {
  if (!Number.isFinite(rad)) return 0;
  const turn = 2 * Math.PI;
  let wrapped = ((rad + Math.PI) % turn + turn) % turn - Math.PI;
  if (wrapped <= -Math.PI + 1e-9) wrapped = Math.PI;
  const rounded = Number(wrapped.toFixed(6));
  if (Object.is(rounded, -0) || Math.abs(rounded) < 1e-9) return 0;
  return Math.max(-Math.PI, Math.min(Math.PI, rounded));
}

/** Wrap any finite degree angle into (-180, 180] cleanly for StageLayoutModel.yaw compliance. */
export function wrapDegreesSigned(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let wrapped = ((deg + 180) % 360 + 360) % 360 - 180;
  if (wrapped <= -180 + 1e-6) wrapped = 180;
  const rounded = round3(wrapped);
  return Object.is(rounded, -0) ? 0 : rounded;
}

function hasValidHungPod(rig: RigConfig, unit: FixturePlacement): boolean {
  if (unit.floor) return true;
  if (!unit.podId) return false;
  const pod = rig.trussPods.find((p) => p.id === unit.podId);
  if (!pod) return false;
  if (pod.shape === 'circle') return Number.isFinite(pod.width) && pod.width > 0;
  const line = trussCenterLine(pod);
  if (line.length < 2) return false;
  for (let i = 1; i < line.length; i++) {
    if (Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z) > 1e-6) {
      return true;
    }
  }
  return false;
}

/**
 * Resolve a Wave 1 transformable gizmo target (`fixture:` or `model:`) and capture its
 * canonical starting world pose.
 */
export function resolveGizmoTarget(
  object: LinkedSelectionObject | null,
  rig: RigConfig,
  stage: NativeStage | undefined,
): GizmoStartPose | null {
  if (!object || object.locked) return null;

  if (object.organizationKey.startsWith('fixture:') && object.fixture) {
    const unit = object.fixture;
    if (!hasValidHungPod(rig, unit)) return null;
    const x = round3(unit.position.x);
    const y = round3(unit.position.y);
    const z = round3(unit.position.z);
    return {
      kind: 'fixture',
      organizationKey: object.organizationKey,
      x,
      y,
      z,
      yawRad: wrapRadiansSigned(unit.yaw),
      authoredY: y,
      fixture: unit,
    };
  }

  if (object.organizationKey.startsWith('model:')) {
    const id = object.target.id;
    const model = stage?.layout?.models?.find((m) => m.id === id);
    if (!model) return null;
    const worldY = modelWorldY(rig, model);
    return {
      kind: 'model',
      organizationKey: object.organizationKey,
      x: round3(model.x),
      y: worldY,
      z: round3(model.z),
      yawRad: wrapRadiansSigned(model.yaw * DEG_TO_RAD),
      authoredY: round3(model.y),
      autoGround: model.autoGround,
      model,
    };
  }

  return null;
}

/**
 * Determine permitted Wave 1 3D gizmo modes, axes, and user-facing disable reasons for a selection.
 */
export function gizmoCapabilities(
  object: LinkedSelectionObject | null,
  rig: RigConfig,
  stage: NativeStage | undefined,
  viewMode: GizmoViewMode = 'perspective',
): GizmoCapabilities {
  const none: GizmoCapabilities = {
    supported: false,
    translate: false,
    rotate: false,
    axes: { x: false, y: false, z: false },
  };
  if (!object) {
    return { ...none, reason: 'Select a fixture or custom 3D model to transform.' };
  }
  if (object.locked) {
    return { ...none, reason: 'Unlock object to transform in 3D.' };
  }

  const isFixture = object.organizationKey.startsWith('fixture:') && Boolean(object.fixture);
  const isModel = object.organizationKey.startsWith('model:');
  if (!isFixture && !isModel) {
    return { ...none, reason: '3D transform gizmo supports individual fixtures and custom 3D models.' };
  }

  if (isFixture && object.fixture && !hasValidHungPod(rig, object.fixture)) {
    return { ...none, reason: 'Fixture truss centerline is unavailable.' };
  }

  const rotateBlockedOrtho = viewMode === 'ortho-front' || viewMode === 'ortho-side';
  const rotateReason = rotateBlockedOrtho
    ? 'Switch to Perspective or Top view to rotate yaw.'
    : undefined;

  if (isFixture) {
    return {
      supported: true,
      translate: true,
      rotate: !rotateBlockedOrtho,
      axes: { x: true, y: false, z: true },
      rotateReason,
    };
  }

  const model = stage?.layout?.models?.find((m) => m.id === object.target.id);
  if (!model) {
    return { ...none, reason: 'Custom 3D model is no longer present in the stage layout.' };
  }
  return {
    supported: true,
    translate: true,
    rotate: !rotateBlockedOrtho,
    axes: { x: true, y: !model.autoGround, z: true },
    rotateReason,
  };
}

/**
 * Constrain a raw gizmo pivot pose according to Wave 1 target rules, snapping, and schema bounds.
 */
export function constrainGizmoPose(
  start: GizmoStartPose,
  mode: GizmoMode,
  proposed: { x: number; y: number; z: number; yawRad: number },
  rig: RigConfig,
  options?: { snapStep?: number; rotationSnapRad?: number },
): GizmoPoseSample {
  const snapStep = options?.snapStep ?? GIZMO_TRANSLATION_SNAP_M;
  const rotationSnapRad = options?.rotationSnapRad ?? GIZMO_ROTATION_SNAP_RAD;

  if (mode === 'rotate') {
    const rawDelta = wrapRadiansSigned(proposed.yawRad - start.yawRad);
    if (Math.abs(rawDelta) <= EPS_ROT) {
      return {
        x: start.x,
        y: start.y,
        z: start.z,
        yawRad: start.yawRad,
        authoredY: start.authoredY,
        yawDeg: start.model ? wrapDegreesSigned(start.model.yaw) : wrapDegreesSigned(start.yawRad * RAD_TO_DEG),
      };
    }
    if (start.kind === 'model' && start.model) {
      const snapDeg = rotationSnapRad > 0 ? rotationSnapRad * RAD_TO_DEG : 0;
      const deltaDeg = snapDeg > 0
        ? Math.round((rawDelta * RAD_TO_DEG) / snapDeg) * snapDeg
        : rawDelta * RAD_TO_DEG;
      const yawDeg = wrapDegreesSigned(start.model.yaw + deltaDeg);
      return {
        x: start.x,
        y: start.y,
        z: start.z,
        yawRad: wrapRadiansSigned(yawDeg * DEG_TO_RAD),
        authoredY: start.authoredY,
        yawDeg,
      };
    }

    const snappedDelta = rotationSnapRad > 0
      ? Math.round(rawDelta / rotationSnapRad) * rotationSnapRad
      : rawDelta;
    const yawRad = wrapRadiansSigned(start.yawRad + snappedDelta);
    return {
      x: start.x,
      y: start.y,
      z: start.z,
      yawRad,
      authoredY: start.authoredY,
      yawDeg: wrapDegreesSigned(yawRad * RAD_TO_DEG),
    };
  }

  // Zero-movement click: preserve unsnapped starting pose cleanly so clicks never jump or commit.
  if (Math.hypot(proposed.x - start.x, proposed.y - start.y, proposed.z - start.z) <= EPS_POS) {
    return {
      x: start.x,
      y: start.y,
      z: start.z,
      yawRad: start.yawRad,
      authoredY: start.authoredY,
      yawDeg: start.model ? wrapDegreesSigned(start.model.yaw) : wrapDegreesSigned(start.yawRad * RAD_TO_DEG),
    };
  }

  // Translate mode: keep starting yaw unchanged.
  if (start.kind === 'fixture' && start.fixture) {
    const pose: FixtureWorldPose = computeDraggedFixturePose(
      rig,
      start.fixture,
      { x: proposed.x, z: proposed.z },
      {
        constrainToTruss: !start.fixture.floor,
        snapStep,
      },
    );
    return {
      x: pose.x,
      y: pose.y,
      z: pose.z,
      yawRad: start.yawRad,
      authoredY: pose.y,
      yawDeg: wrapDegreesSigned(start.yawRad * RAD_TO_DEG),
    };
  }

  // Custom GLB model: XZ snapped at 0.1 m; Y snapped only when autoGround is false.
  const x = round3(clampCoord(snapValue(proposed.x, snapStep), MAX_RIG_COORDINATE));
  const z = round3(clampCoord(snapValue(proposed.z, snapStep), MAX_RIG_COORDINATE));
  const authoredY = start.autoGround
    ? start.authoredY
    : round3(clampCoord(snapValue(proposed.y, snapStep), MAX_RIG_COORDINATE));
  const worldY = start.autoGround
    ? round3(stageSurfaceHeight(rig, x, z) + authoredY)
    : authoredY;
  const yawDeg = start.model ? wrapDegreesSigned(start.model.yaw) : wrapDegreesSigned(start.yawRad * RAD_TO_DEG);
  return {
    x,
    y: worldY,
    z,
    yawRad: start.yawRad,
    authoredY,
    yawDeg,
  };
}

/**
 * Returns true only when the user actually moved or rotated the target past noise tolerance,
 * so zero-movement clicks on gizmo handles never record history or stop live output.
 */
export function hasGizmoPoseChanged(
  start: GizmoStartPose,
  next: GizmoPoseSample,
  mode: GizmoMode,
): boolean {
  if (mode === 'rotate') {
    const delta = Math.abs(wrapRadiansSigned(next.yawRad - start.yawRad));
    return delta > EPS_ROT;
  }
  return (
    Math.abs(next.x - start.x) > EPS_POS
    || Math.abs(next.y - start.y) > EPS_POS
    || Math.abs(next.z - start.z) > EPS_POS
    || Math.abs(next.authoredY - start.authoredY) > EPS_POS
  );
}

/**
 * Produce the canonical immutable rig or stage patch once at pointer-up.
 * Reuses `commitDraggedFixturePose` (preserving DMX patch & minting/keeping `unitId`)
 * and `upsertStageModel` (running `sanitizeStageModel` & preserving pitch/roll/scale).
 */
export function commitGizmoPose(
  rig: RigConfig,
  stage: NativeStage | undefined,
  start: GizmoStartPose,
  next: GizmoPoseSample,
  legacyUuid?: string,
): GizmoCommitResult {
  if (start.kind === 'fixture' && start.fixture) {
    const nextRig = commitDraggedFixturePose(
      rig,
      start.fixture,
      { x: next.x, y: next.y, z: next.z, yaw: next.yawRad },
      legacyUuid,
    );
    return {
      kind: 'fixture',
      rig: nextRig,
      selectionKey: fixtureSelectionKey(start.fixture),
    };
  }

  if (start.kind === 'model' && start.model) {
    const latest = stage?.layout?.models?.find((m) => m.id === start.model!.id);
    if (!latest) {
      throw new Error('Custom 3D model is no longer present in the stage layout.');
    }
    const updated: StageLayoutModel = {
      ...latest,
      x: next.x,
      y: next.authoredY,
      z: next.z,
      yaw: wrapDegreesSigned(next.yawDeg),
    };
    const nextStage = upsertStageModel(rig, stage, updated);
    return {
      kind: 'model',
      stage: nextStage,
      modelId: latest.id,
    };
  }

  throw new Error('Unsupported 3D transform gizmo target.');
}
