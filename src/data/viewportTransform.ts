import type { RigConfig, StageProp, TrussPodConfig } from '../types/show';
import type { LinkedSelectionObject } from './linkedSelection';
import type { NativeStage, StageLayoutModel } from './showFile';
import { MAX_RIG_COORDINATE, stageSurfaceHeight, trussCenterLine } from './stageDesign';
import {
  commitDraggedFixturePose,
  computeDraggedFixturePose,
  fixtureSelectionKey,
  type FixtureWorldPose,
} from './fixtureDrag';
import { placeFixtures, type FixturePlacement } from './fixturePlacement';
import { modelWorldY, upsertStageModel } from './stageModels';
import { organizationView, type LayerView } from './stageOrganization';

type LayoutTruss = NonNullable<NonNullable<NativeStage['layout']>['trusses']>[number];
type LayoutProp = NonNullable<NonNullable<NativeStage['layout']>['props']>[number];

export type GizmoMode = 'translate' | 'rotate';
export type GizmoViewMode = 'perspective' | 'ortho-top' | 'ortho-front' | 'ortho-side';
export type GizmoTargetKind = 'fixture' | 'model' | 'truss' | 'span' | 'scenery' | 'prop';

export const GIZMO_TRANSLATION_SNAP_M = 0.1;
export const GIZMO_ROTATION_SNAP_DEG = 15;
export const GIZMO_ROTATION_SNAP_RAD = (GIZMO_ROTATION_SNAP_DEG * Math.PI) / 180;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EPS_POS = 1e-4;
const EPS_ROT = 1e-4;
const MIN_SPAN_HEIGHT_M = 0.01;
const MAX_SPAN_HEIGHT_M = 1000;

export interface GizmoCapabilities {
  supported: boolean;
  translate: boolean;
  rotate: boolean;
  axes: { x: boolean; y: boolean; z: boolean };
  reason?: string;
  rotateReason?: string;
}

export interface GizmoStartPose {
  kind: GizmoTargetKind;
  previewKind: 'root' | 'bounds';
  organizationKey: string;
  targetId: string;
  x: number;
  y: number;
  z: number;
  yawRad: number;
  authoredY: number;
  autoGround?: boolean;
  fixture?: FixturePlacement;
  model?: StageLayoutModel;
  trussPod?: TrussPodConfig;
  layoutSpan?: LayoutTruss;
  sceneryProp?: StageProp;
  layoutProp?: LayoutProp;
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
  | { kind: 'model'; stage: NativeStage; modelId: string }
  | { kind: 'truss'; rig: RigConfig; podId: string }
  | { kind: 'span'; stage: NativeStage; spanId: string }
  | { kind: 'scenery'; rig: RigConfig; propId: string }
  | { kind: 'prop'; stage: NativeStage; propId: string };

function round3(value: number): number {
  const rounded = Number(value.toFixed(3));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function snapValue(value: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) return value;
  return Math.round(value / step) * step;
}

/** Snap an axis only when the user actually dragged it past EPS_POS, preserving non-grid authored coordinates on untouched axes. */
function snapIfMoved(proposed: number, start: number, step: number): number {
  if (!Number.isFinite(proposed)) return start;
  return Math.abs(proposed - start) > EPS_POS ? snapValue(proposed, step) : start;
}

function clampCoord(value: number, limit: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-limit, Math.min(limit, value));
}

function clampRange(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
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

/** Wrap any finite degree angle into (-180, 180] cleanly for StageLayoutModel/StageProp yaw compliance. */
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

function hasProtectedPodChildren(
  rig: RigConfig,
  podId: string,
  stage: NativeStage | undefined,
  layerView?: LayerView,
): boolean {
  if (!stage?.organization) return false;
  const { hidden, locked } = organizationView(stage.organization, layerView);
  if (hidden.size === 0 && locked.size === 0) return false;
  for (const unit of placeFixtures(rig)) {
    if (unit.podId !== podId) continue;
    const key = `fixture:${unit.unitId}`;
    if (hidden.has(key) || locked.has(key)) return true;
  }
  return false;
}

function isLegacyId(id: string): boolean {
  return id.startsWith('legacy:');
}

function filterAxesForView(
  axes: { x: boolean; y: boolean; z: boolean },
  viewMode: GizmoViewMode,
): { x: boolean; y: boolean; z: boolean } {
  return {
    x: axes.x && viewMode !== 'ortho-side',
    y: axes.y && viewMode !== 'ortho-top',
    z: axes.z && viewMode !== 'ortho-front',
  };
}

/**
 * Returns true if the selection's organization key belongs to one of the 6 V2b/V2c
 * transformable kinds (fixture, custom GLB model, truss pod, layout span, rig scenery prop, layout prop).
 */
export function isGizmoTargetKey(organizationKey: string): boolean {
  return (
    organizationKey.startsWith('fixture:')
    || organizationKey.startsWith('model:')
    || organizationKey.startsWith('truss:')
    || organizationKey.startsWith('span:')
    || organizationKey.startsWith('scenery:')
    || organizationKey.startsWith('prop:')
  );
}

/**
 * Resolve a transformable gizmo target (`fixture:`, `model:`, `truss:`, `span:`, `scenery:`, `prop:`)
 * from the source rig & stage and capture its canonical authored starting pose.
 */
export function resolveGizmoTarget(
  object: LinkedSelectionObject | null,
  rig: RigConfig,
  stage: NativeStage | undefined,
  layerView?: LayerView,
): GizmoStartPose | null {
  if (!object || object.locked) return null;
  const key = object.organizationKey;

  if (key.startsWith('fixture:') && object.fixture) {
    const unit = object.fixture;
    if (!hasValidHungPod(rig, unit)) return null;
    const x = round3(unit.position.x);
    const y = round3(unit.position.y);
    const z = round3(unit.position.z);
    return {
      kind: 'fixture',
      previewKind: 'root',
      organizationKey: key,
      targetId: object.target.id,
      x,
      y,
      z,
      yawRad: wrapRadiansSigned(unit.yaw),
      authoredY: y,
      fixture: unit,
    };
  }

  if (key.startsWith('model:')) {
    const id = object.target.id;
    const model = stage?.layout?.models?.find((m) => m.id === id);
    if (!model) return null;
    const worldY = modelWorldY(rig, model);
    return {
      kind: 'model',
      previewKind: 'root',
      organizationKey: key,
      targetId: id,
      x: round3(model.x),
      y: worldY,
      z: round3(model.z),
      yawRad: wrapRadiansSigned(model.yaw * DEG_TO_RAD),
      authoredY: round3(model.y),
      autoGround: model.autoGround,
      model,
    };
  }

  if (key.startsWith('truss:')) {
    if (stage?.layout?.replace) return null;
    const id = object.target.id;
    const pod = rig.trussPods.find((p) => p.id === id);
    if (!pod) return null;
    if (hasProtectedPodChildren(rig, pod.id, stage, layerView)) return null;
    return {
      kind: 'truss',
      previewKind: 'bounds',
      organizationKey: key,
      targetId: pod.id,
      x: round3(pod.x),
      y: round3(pod.baseY),
      z: round3(pod.z),
      yawRad: wrapRadiansSigned(pod.rotationY),
      authoredY: round3(pod.baseY),
      trussPod: pod,
    };
  }

  if (key.startsWith('span:')) {
    const id = object.target.id;
    if (isLegacyId(id)) return null;
    const span = stage?.layout?.trusses?.find((t) => t.id === id);
    if (!span || (span.x === span.endX && span.z === span.endZ)) return null;
    return {
      kind: 'span',
      previewKind: 'bounds',
      organizationKey: key,
      targetId: id,
      x: round3((span.x + span.endX) / 2),
      y: round3(span.height),
      z: round3((span.z + span.endZ) / 2),
      yawRad: 0,
      authoredY: round3(span.height),
      layoutSpan: span,
    };
  }

  if (key.startsWith('scenery:')) {
    const id = object.target.id;
    const prop = rig.props?.find((p) => p.id === id);
    if (!prop) return null;
    const groundY = round3(stageSurfaceHeight(rig, prop.x, prop.z));
    return {
      kind: 'scenery',
      previewKind: 'bounds',
      organizationKey: key,
      targetId: id,
      x: round3(prop.x),
      y: groundY,
      z: round3(prop.z),
      yawRad: wrapRadiansSigned(prop.rotation * DEG_TO_RAD),
      authoredY: groundY,
      sceneryProp: prop,
    };
  }

  if (key.startsWith('prop:')) {
    const id = object.target.id;
    if (isLegacyId(id)) return null;
    const prop = stage?.layout?.props?.find((p) => p.id === id);
    if (!prop) return null;
    const groundY = round3(stageSurfaceHeight(rig, prop.x, prop.z));
    return {
      kind: 'prop',
      previewKind: 'bounds',
      organizationKey: key,
      targetId: id,
      x: round3(prop.x),
      y: groundY,
      z: round3(prop.z),
      yawRad: 0,
      authoredY: groundY,
      layoutProp: prop,
    };
  }

  return null;
}

/**
 * Determine permitted 3D gizmo modes, visible axes, and user-facing disable reasons for a selection.
 */
export function gizmoCapabilities(
  object: LinkedSelectionObject | null,
  rig: RigConfig,
  stage: NativeStage | undefined,
  viewMode: GizmoViewMode = 'perspective',
  layerView?: LayerView,
): GizmoCapabilities {
  const none: GizmoCapabilities = {
    supported: false,
    translate: false,
    rotate: false,
    axes: { x: false, y: false, z: false },
  };
  if (!object) {
    return { ...none, reason: 'Select a fixture, truss, prop, or custom 3D model to transform.' };
  }
  if (object.locked) {
    return { ...none, reason: 'Unlock object to transform in 3D.' };
  }

  const key = object.organizationKey;
  const rotateBlockedOrtho = viewMode === 'ortho-front' || viewMode === 'ortho-side';
  const orthoRotateReason = rotateBlockedOrtho
    ? 'Switch to Perspective or Top view to rotate yaw.'
    : undefined;

  if (key.startsWith('fixture:') && object.fixture) {
    if (!hasValidHungPod(rig, object.fixture)) {
      return { ...none, reason: 'Fixture truss centerline is unavailable.' };
    }
    const axes = filterAxesForView({ x: true, y: false, z: true }, viewMode);
    return {
      supported: true,
      translate: axes.x || axes.y || axes.z,
      rotate: !rotateBlockedOrtho,
      axes,
      rotateReason: orthoRotateReason,
    };
  }

  if (key.startsWith('model:')) {
    const model = stage?.layout?.models?.find((m) => m.id === object.target.id);
    if (!model) {
      return { ...none, reason: 'Custom 3D model is no longer present in the stage layout.' };
    }
    const axes = filterAxesForView({ x: true, y: !model.autoGround, z: true }, viewMode);
    return {
      supported: true,
      translate: axes.x || axes.y || axes.z,
      rotate: !rotateBlockedOrtho,
      axes,
      rotateReason: orthoRotateReason,
    };
  }

  if (key.startsWith('truss:')) {
    if (stage?.layout?.replace) {
      return { ...none, reason: 'Rig trusses are hidden while layout replace is enabled.' };
    }
    const pod = rig.trussPods.find((p) => p.id === object.target.id);
    if (!pod) {
      return { ...none, reason: 'Truss pod is no longer present in the rig.' };
    }
    if (hasProtectedPodChildren(rig, pod.id, stage, layerView)) {
      return { ...none, reason: 'Unlock and show all fixtures on this truss before transforming it.' };
    }
    const axes = filterAxesForView({ x: true, y: true, z: true }, viewMode);
    return {
      supported: true,
      translate: axes.x || axes.y || axes.z,
      rotate: !rotateBlockedOrtho,
      axes,
      rotateReason: orthoRotateReason,
    };
  }

  if (key.startsWith('span:')) {
    if (isLegacyId(object.target.id)) {
      return { ...none, reason: 'Legacy truss span has no durable ID — edit in Stage Designer.' };
    }
    const span = stage?.layout?.trusses?.find((t) => t.id === object.target.id);
    if (!span || (span.x === span.endX && span.z === span.endZ)) {
      return { ...none, reason: 'Authored truss span is no longer present in the stage layout.' };
    }
    const axes = filterAxesForView({ x: true, y: true, z: true }, viewMode);
    return {
      supported: true,
      translate: axes.x || axes.y || axes.z,
      rotate: false,
      axes,
      rotateReason: 'Rotate this truss span by editing its endpoints in Stage Designer.',
    };
  }

  if (key.startsWith('scenery:')) {
    const prop = rig.props?.find((p) => p.id === object.target.id);
    if (!prop) {
      return { ...none, reason: 'Scenic prop is no longer present in the rig.' };
    }
    const axes = filterAxesForView({ x: true, y: false, z: true }, viewMode);
    return {
      supported: true,
      translate: axes.x || axes.y || axes.z,
      rotate: !rotateBlockedOrtho,
      axes,
      rotateReason: orthoRotateReason,
    };
  }

  if (key.startsWith('prop:')) {
    if (isLegacyId(object.target.id)) {
      return { ...none, reason: 'Legacy stage prop has no durable ID — edit in Stage Designer.' };
    }
    const prop = stage?.layout?.props?.find((p) => p.id === object.target.id);
    if (!prop) {
      return { ...none, reason: 'Stage prop is no longer present in the stage layout.' };
    }
    const axes = filterAxesForView({ x: true, y: false, z: true }, viewMode);
    return {
      supported: true,
      translate: axes.x || axes.y || axes.z,
      rotate: false,
      axes,
      rotateReason: 'This stage prop has no saved rotation.',
    };
  }

  return { ...none, reason: '3D transform gizmo supports fixtures, trusses, props, and custom 3D models.' };
}

function unchangedSample(start: GizmoStartPose): GizmoPoseSample {
  const yawDeg = start.model
    ? wrapDegreesSigned(start.model.yaw)
    : start.sceneryProp
      ? wrapDegreesSigned(start.sceneryProp.rotation)
      : wrapDegreesSigned(start.yawRad * RAD_TO_DEG);
  return {
    x: start.x,
    y: start.y,
    z: start.z,
    yawRad: start.yawRad,
    authoredY: start.authoredY,
    yawDeg,
  };
}

/**
 * Constrain a raw gizmo pivot pose according to target rules, snapping, and schema bounds.
 */
export function constrainGizmoPose(
  start: GizmoStartPose,
  mode: GizmoMode,
  proposed: { x: number; y: number; z: number; yawRad: number },
  rig: RigConfig,
  options?: { snapStep?: number; rotationSnapRad?: number },
): GizmoPoseSample {
  if (!Number.isFinite(proposed.x) || !Number.isFinite(proposed.y) || !Number.isFinite(proposed.z) || !Number.isFinite(proposed.yawRad)) {
    return unchangedSample(start);
  }

  const snapStep = options?.snapStep ?? GIZMO_TRANSLATION_SNAP_M;
  const rotationSnapRad = options?.rotationSnapRad ?? GIZMO_ROTATION_SNAP_RAD;

  if (mode === 'rotate') {
    if (start.kind === 'span' || start.kind === 'prop') {
      return unchangedSample(start);
    }
    const rawDelta = wrapRadiansSigned(proposed.yawRad - start.yawRad);
    if (Math.abs(rawDelta) <= EPS_ROT) {
      return unchangedSample(start);
    }
    if ((start.kind === 'model' && start.model) || (start.kind === 'scenery' && start.sceneryProp)) {
      const baseDeg = start.model ? start.model.yaw : start.sceneryProp!.rotation;
      const snapDeg = rotationSnapRad > 0 ? rotationSnapRad * RAD_TO_DEG : 0;
      const deltaDeg = snapDeg > 0
        ? Math.round((rawDelta * RAD_TO_DEG) / snapDeg) * snapDeg
        : rawDelta * RAD_TO_DEG;
      const yawDeg = wrapDegreesSigned(baseDeg + deltaDeg);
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
    return unchangedSample(start);
  }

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

  if (start.kind === 'model') {
    const x = round3(clampCoord(snapIfMoved(proposed.x, start.x, snapStep), MAX_RIG_COORDINATE));
    const z = round3(clampCoord(snapIfMoved(proposed.z, start.z, snapStep), MAX_RIG_COORDINATE));
    const authoredY = start.autoGround
      ? start.authoredY
      : round3(clampCoord(snapIfMoved(proposed.y, start.y, snapStep), MAX_RIG_COORDINATE));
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

  if (start.kind === 'truss' && start.trussPod) {
    const pod = start.trussPod;
    const x = round3(clampCoord(snapIfMoved(proposed.x, start.x, snapStep), MAX_RIG_COORDINATE));
    const z = round3(clampCoord(snapIfMoved(proposed.z, start.z, snapStep), MAX_RIG_COORDINATE));
    const desiredY = snapIfMoved(proposed.y, start.y, snapStep);
    const rawDeltaY = desiredY - pod.baseY;
    // Clamp the shared delta against baseY, motorMinY, and motorMaxY simultaneously
    // so travel range and motorMinY <= motorMaxY are always preserved.
    const minDeltaY = Math.max(
      0 - pod.baseY,
      -MAX_RIG_COORDINATE - pod.motorMinY,
      -MAX_RIG_COORDINATE - pod.motorMaxY,
    );
    const maxDeltaY = Math.min(
      MAX_RIG_COORDINATE - pod.baseY,
      MAX_RIG_COORDINATE - pod.motorMinY,
      MAX_RIG_COORDINATE - pod.motorMaxY,
    );
    const clampedDeltaY = clampRange(rawDeltaY, minDeltaY, maxDeltaY);
    const nextBaseY = round3(pod.baseY + clampedDeltaY);
    return {
      x,
      y: nextBaseY,
      z,
      yawRad: start.yawRad,
      authoredY: nextBaseY,
      yawDeg: wrapDegreesSigned(start.yawRad * RAD_TO_DEG),
    };
  }

  if (start.kind === 'span' && start.layoutSpan) {
    const span = start.layoutSpan;
    const rawDx = snapIfMoved(proposed.x, start.x, snapStep) - start.x;
    const rawDz = snapIfMoved(proposed.z, start.z, snapStep) - start.z;
    const minDx = Math.max(-MAX_RIG_COORDINATE - span.x, -MAX_RIG_COORDINATE - span.endX);
    const maxDx = Math.min(MAX_RIG_COORDINATE - span.x, MAX_RIG_COORDINATE - span.endX);
    const minDz = Math.max(-MAX_RIG_COORDINATE - span.z, -MAX_RIG_COORDINATE - span.endZ);
    const maxDz = Math.min(MAX_RIG_COORDINATE - span.z, MAX_RIG_COORDINATE - span.endZ);
    const dx = clampRange(rawDx, minDx, maxDx);
    const dz = clampRange(rawDz, minDz, maxDz);
    const height = round3(clampRange(snapIfMoved(proposed.y, start.y, snapStep), MIN_SPAN_HEIGHT_M, MAX_SPAN_HEIGHT_M));
    return {
      x: round3(start.x + dx),
      y: height,
      z: round3(start.z + dz),
      yawRad: 0,
      authoredY: height,
      yawDeg: 0,
    };
  }

  if (start.kind === 'scenery' || start.kind === 'prop') {
    const x = round3(clampCoord(snapIfMoved(proposed.x, start.x, snapStep), MAX_RIG_COORDINATE));
    const z = round3(clampCoord(snapIfMoved(proposed.z, start.z, snapStep), MAX_RIG_COORDINATE));
    const groundY = round3(stageSurfaceHeight(rig, x, z));
    return {
      x,
      y: groundY,
      z,
      yawRad: start.yawRad,
      authoredY: groundY,
      yawDeg: start.sceneryProp ? start.sceneryProp.rotation : 0,
    };
  }

  return unchangedSample(start);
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
 * Never value-imports `stagePlan.ts` or `showFile.ts` so XR startup stays schema-free,
 * and never mints UUIDs on unrelated legacy entries.
 */
export function commitGizmoPose(
  rig: RigConfig,
  stage: NativeStage | undefined,
  start: GizmoStartPose,
  next: GizmoPoseSample,
  mode: GizmoMode = 'translate',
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
      yaw: mode === 'rotate' ? wrapDegreesSigned(next.yawDeg) : latest.yaw,
    };
    const nextStage = upsertStageModel(rig, stage, updated);
    return {
      kind: 'model',
      stage: nextStage,
      modelId: latest.id,
    };
  }

  if (start.kind === 'truss' && start.trussPod) {
    const latest = rig.trussPods.find((p) => p.id === start.trussPod!.id);
    if (!latest) {
      throw new Error('Truss pod is no longer present in the rig.');
    }
    const rawDeltaY = mode === 'translate' ? next.authoredY - latest.baseY : 0;
    const minDeltaY = Math.max(
      0 - latest.baseY,
      -MAX_RIG_COORDINATE - latest.motorMinY,
      -MAX_RIG_COORDINATE - latest.motorMaxY,
    );
    const maxDeltaY = Math.min(
      MAX_RIG_COORDINATE - latest.baseY,
      MAX_RIG_COORDINATE - latest.motorMinY,
      MAX_RIG_COORDINATE - latest.motorMaxY,
    );
    const deltaY = clampRange(rawDeltaY, minDeltaY, maxDeltaY);
    const updatedPod: TrussPodConfig = {
      ...latest,
      x: mode === 'translate' ? next.x : latest.x,
      baseY: mode === 'translate' ? round3(latest.baseY + deltaY) : latest.baseY,
      z: mode === 'translate' ? next.z : latest.z,
      motorMinY: mode === 'translate' ? round3(latest.motorMinY + deltaY) : latest.motorMinY,
      motorMaxY: mode === 'translate' ? round3(latest.motorMaxY + deltaY) : latest.motorMaxY,
      rotationY: mode === 'rotate' ? wrapRadiansSigned(next.yawRad) : latest.rotationY,
    };
    return {
      kind: 'truss',
      rig: {
        ...rig,
        trussPods: rig.trussPods.map((p) => (p.id === latest.id ? updatedPod : p)),
      },
      podId: latest.id,
    };
  }

  if (start.kind === 'span' && start.layoutSpan) {
    const trusses = stage?.layout?.trusses;
    const latest = trusses?.find((t) => t.id === start.layoutSpan!.id);
    if (!stage?.layout || !trusses || !latest || !latest.id) {
      throw new Error('Authored truss span is no longer present in the stage layout.');
    }
    const currentMidX = (latest.x + latest.endX) / 2;
    const currentMidZ = (latest.z + latest.endZ) / 2;
    const rawDx = next.x - currentMidX;
    const rawDz = next.z - currentMidZ;
    const minDx = Math.max(-MAX_RIG_COORDINATE - latest.x, -MAX_RIG_COORDINATE - latest.endX);
    const maxDx = Math.min(MAX_RIG_COORDINATE - latest.x, MAX_RIG_COORDINATE - latest.endX);
    const minDz = Math.max(-MAX_RIG_COORDINATE - latest.z, -MAX_RIG_COORDINATE - latest.endZ);
    const maxDz = Math.min(MAX_RIG_COORDINATE - latest.z, MAX_RIG_COORDINATE - latest.endZ);
    const dx = clampRange(rawDx, minDx, maxDx);
    const dz = clampRange(rawDz, minDz, maxDz);
    const updatedSpan: LayoutTruss = {
      ...latest,
      x: round3(latest.x + dx),
      endX: round3(latest.endX + dx),
      z: round3(latest.z + dz),
      endZ: round3(latest.endZ + dz),
      height: round3(clampRange(next.authoredY, MIN_SPAN_HEIGHT_M, MAX_SPAN_HEIGHT_M)),
    };
    const nextStage: NativeStage = {
      ...stage,
      layout: {
        ...stage.layout,
        trusses: trusses.map((t) => (t.id === latest.id ? updatedSpan : t)),
      },
    };
    return {
      kind: 'span',
      stage: nextStage,
      spanId: latest.id,
    };
  }

  if (start.kind === 'scenery' && start.sceneryProp) {
    const latest = rig.props?.find((p) => p.id === start.sceneryProp!.id);
    if (!latest || !rig.props) {
      throw new Error('Scenic prop is no longer present in the rig.');
    }
    const updatedProp: StageProp = {
      ...latest,
      x: mode === 'translate' ? next.x : latest.x,
      z: mode === 'translate' ? next.z : latest.z,
      rotation: mode === 'rotate' ? wrapDegreesSigned(next.yawDeg) : latest.rotation,
    };
    return {
      kind: 'scenery',
      rig: {
        ...rig,
        props: rig.props.map((p) => (p.id === latest.id ? updatedProp : p)),
      },
      propId: latest.id,
    };
  }

  if (start.kind === 'prop' && start.layoutProp) {
    const props = stage?.layout?.props;
    const latest = props?.find((p) => p.id === start.layoutProp!.id);
    if (!stage?.layout || !props || !latest || !latest.id) {
      throw new Error('Stage prop is no longer present in the stage layout.');
    }
    const updatedProp: LayoutProp = {
      ...latest,
      x: next.x,
      z: next.z,
    };
    const nextStage: NativeStage = {
      ...stage,
      layout: {
        ...stage.layout,
        props: props.map((p) => (p.id === latest.id ? updatedProp : p)),
      },
    };
    return {
      kind: 'prop',
      stage: nextStage,
      propId: latest.id,
    };
  }

  throw new Error('Unsupported 3D transform gizmo target.');
}
