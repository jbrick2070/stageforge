import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { localFixturePose } from '../data/fixturePlacement';
import {
  constrainGizmoPose,
  GIZMO_ROTATION_SNAP_RAD,
  GIZMO_TRANSLATION_SNAP_M,
  hasGizmoPoseChanged,
  type GizmoCapabilities,
  type GizmoMode,
  type GizmoPoseSample,
  type GizmoStartPose,
} from '../data/viewportTransform';
import type { RigConfig } from '../types/show';

const DEG_TO_RAD = Math.PI / 180;
const NOOP_RAYCAST = () => {};

export interface GizmoCommitPayload {
  start: GizmoStartPose;
  next: GizmoPoseSample;
  mode: GizmoMode;
  docRevision: number;
}

export interface ViewportTransformHooks {
  onOrbitLockChange: (locked: boolean) => void;
  onPreviewChanged: () => void;
  /** Returns true if the document edit was accepted, false if rejected (reverts visual pose). */
  onCommit: (payload: GizmoCommitPayload) => boolean;
  onCancel?: () => void;
  isClipped?: (worldPos: THREE.Vector3) => boolean;
}

export interface GizmoAttachParams {
  camera: THREE.Camera;
  mode: GizmoMode;
  caps: GizmoCapabilities;
  targetRoot?: THREE.Object3D;
  previewBounds?: THREE.Box3;
  startPose: GizmoStartPose;
  rig: RigConfig;
  docRevision: number;
}

export interface GizmoScreenPoint {
  x: number;
  y: number;
}

export interface GizmoDiagnosticsSnapshot {
  attached: boolean;
  mode: GizmoMode | null;
  dragging: boolean;
  axis: string | null;
  targetKey: string | null;
  /** Set by the engine while an attach waits for this module to load. */
  pendingTargetKey?: string | null;
  previewKind: 'root' | 'bounds' | null;
  boundsPreviewVisible: boolean;
  helperInScene: boolean;
  pivotScreen: GizmoScreenPoint | null;
  handlesScreen: Partial<Record<'X' | 'Y' | 'Z', GizmoScreenPoint>>;
  rigRebuildCount?: number;
}

interface BoundsPreviewResources {
  group: THREE.Group;
  lines: THREE.LineSegments;
  geometry: THREE.BufferGeometry;
  material: THREE.LineBasicMaterial;
}

interface AttachedState {
  mode: GizmoMode;
  caps: GizmoCapabilities;
  targetRoot?: THREE.Object3D;
  boundsPreview?: BoundsPreviewResources;
  startPose: GizmoStartPose;
  rig: RigConfig;
  docRevision: number;
  origRootPos?: THREE.Vector3;
  origRootRot?: THREE.Euler;
  origLocalFixturePos: { x: number; y: number; z: number } | null;
  lastSample: GizmoPoseSample | null;
}

function createBoundsPreview(startPose: GizmoStartPose, worldBox: THREE.Box3): BoundsPreviewResources {
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  if (worldBox.isEmpty()) {
    size.set(0.8, 0.8, 0.8);
    center.set(startPose.x, startPose.y, startPose.z);
  } else {
    worldBox.getSize(size);
    worldBox.getCenter(center);
    size.set(Math.max(0.2, size.x), Math.max(0.2, size.y), Math.max(0.2, size.z));
  }

  const boxGeo = new THREE.BoxGeometry(size.x, size.y, size.z);
  const geometry = new THREE.EdgesGeometry(boxGeo);
  boxGeo.dispose();

  const material = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.92,
    depthTest: true,
  });

  const lines = new THREE.LineSegments(geometry, material);
  lines.name = 'StageForge Transform Bounds Preview';
  lines.raycast = NOOP_RAYCAST;
  lines.userData.noBatch = true;
  lines.userData.gizmoHelper = true;
  lines.userData.exportRole = 'preview';

  // Express the captured world box inside the pivot's starting frame so translating/rotating
  // `group` applies exact `Mnext * inverse(Mstart)` without mutating geometry.
  const offset = center.clone().sub(new THREE.Vector3(startPose.x, startPose.y, startPose.z));
  if (Math.abs(startPose.yawRad) > 1e-6) {
    offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), -startPose.yawRad);
    lines.rotation.y = -startPose.yawRad;
  }
  lines.position.copy(offset);

  const group = new THREE.Group();
  group.name = 'StageForge Transform Bounds Preview Root';
  group.rotation.order = 'YXZ';
  group.position.set(startPose.x, startPose.y, startPose.z);
  group.rotation.set(0, startPose.yawRad, 0);
  group.visible = false;
  group.userData.noBatch = true;
  group.userData.gizmoHelper = true;
  group.userData.exportRole = 'preview';
  group.add(lines);

  return { group, lines, geometry, material };
}

function disposeBoundsPreview(preview: BoundsPreviewResources | undefined): void {
  if (!preview) return;
  preview.group.removeFromParent();
  preview.group.clear();
  preview.geometry.dispose();
  preview.material.dispose();
}

/**
 * Owns Three.js `TransformControls`, its scene-only-when-attached helper (`getHelper()`),
 * an optional 12-edge bounds-outline preview for structural targets (trusses, spans, props),
 * and an invisible proxy `Object3D` so Three.js never mutates scene objects directly outside
 * pure pose constraints and explicit pointer-up transactions.
 *
 * Loaded lazily by `StageEngine` on first editor gizmo attach so `TransformControls`
 * adds zero bytes to `xr-show.html`'s startup closure.
 */
export class ViewportTransformController {
  private readonly scene: THREE.Scene;
  private readonly domElement: HTMLElement;
  private readonly hooks: ViewportTransformHooks;
  private readonly controls: TransformControls;
  private readonly helper: THREE.Object3D;
  private readonly pivot: THREE.Object3D;

  private attached: AttachedState | null = null;
  private dragging = false;
  private orbitLocked = false;
  private applyingConstraint = false;
  private disposed = false;

  constructor(
    scene: THREE.Scene,
    camera: THREE.Camera,
    domElement: HTMLElement,
    hooks: ViewportTransformHooks,
  ) {
    this.scene = scene;
    this.domElement = domElement;
    this.hooks = hooks;

    this.pivot = new THREE.Object3D();
    this.pivot.name = 'StageForge Transform Gizmo Pivot';
    this.pivot.rotation.order = 'YXZ';
    this.pivot.userData.noBatch = true;
    this.pivot.userData.gizmoHelper = true;
    this.pivot.userData.exportRole = 'preview';

    this.controls = new TransformControls(camera, domElement);
    this.controls.setSpace('world');
    this.controls.setSize(0.95);
    this.controls.setTranslationSnap(GIZMO_TRANSLATION_SNAP_M);
    this.controls.setRotationSnap(GIZMO_ROTATION_SNAP_RAD);
    this.controls.showE = false;
    this.controls.showXYZE = false;

    this.helper = this.controls.getHelper();
    this.helper.name = 'StageForge Transform Gizmo';
    this.helper.userData.noBatch = true;
    this.helper.userData.gizmoHelper = true;
    this.helper.userData.exportRole = 'preview';
    this.helper.traverse((obj) => {
      obj.userData.noBatch = true;
      obj.userData.gizmoHelper = true;
      obj.userData.exportRole = 'preview';
    });

    this.controls.addEventListener('axis-changed', this.handleAxisChanged);
    this.controls.addEventListener('dragging-changed', this.handleDraggingChanged);
    this.controls.addEventListener('objectChange', this.handleObjectChange);
    this.domElement.addEventListener('pointerleave', this.handlePointerLeave);
  }

  public isAttached(): boolean {
    return this.attached !== null;
  }

  public isDragging(): boolean {
    return this.dragging;
  }

  public isPointerActive(): boolean {
    if (this.disposed || !this.attached) return false;
    return this.dragging || this.controls.axis !== null;
  }

  public getTargetKey(): string | null {
    return this.attached?.startPose.organizationKey ?? null;
  }

  public getMode(): GizmoMode | null {
    return this.attached?.mode ?? null;
  }

  public setCamera(camera: THREE.Camera): void {
    if (this.disposed) return;
    this.controls.camera = camera;
  }

  public attach(params: GizmoAttachParams): void {
    if (this.disposed) return;
    if (this.dragging) {
      this.cancelDrag();
    }
    // Always release any prior bounds-preview GPU resources before attaching a new target.
    if (this.attached?.boundsPreview) {
      disposeBoundsPreview(this.attached.boundsPreview);
      this.attached.boundsPreview = undefined;
    }

    const { camera, mode, caps, targetRoot, previewBounds, startPose, rig, docRevision } = params;
    let origLocalFixturePos: { x: number; y: number; z: number } | null = null;
    if (startPose.kind === 'fixture' && startPose.fixture && !startPose.fixture.floor) {
      try {
        const local = localFixturePose(rig, startPose.fixture, {
          x: startPose.x,
          y: startPose.y,
          z: startPose.z,
          yaw: startPose.yawRad,
        });
        origLocalFixturePos = { x: local.x, y: local.y, z: local.z };
      } catch {
        origLocalFixturePos = null;
      }
    }

    const boundsPreview = startPose.previewKind === 'bounds'
      ? createBoundsPreview(startPose, previewBounds ?? new THREE.Box3())
      : undefined;
    if (boundsPreview) {
      this.scene.add(boundsPreview.group);
    }

    this.attached = {
      mode,
      caps,
      targetRoot,
      boundsPreview,
      startPose,
      rig,
      docRevision,
      origRootPos: targetRoot?.position.clone(),
      origRootRot: targetRoot?.rotation.clone(),
      origLocalFixturePos,
      lastSample: null,
    };

    this.applyingConstraint = true;
    try {
      this.pivot.position.set(startPose.x, startPose.y, startPose.z);
      this.pivot.rotation.set(0, startPose.yawRad, 0);
      this.pivot.scale.set(1, 1, 1);
      this.pivot.updateMatrixWorld(true);
    } finally {
      this.applyingConstraint = false;
    }

    if (this.pivot.parent !== this.scene) this.scene.add(this.pivot);
    if (this.helper.parent !== this.scene) this.scene.add(this.helper);

    this.controls.camera = camera;
    this.controls.setMode(mode);
    this.controls.setSpace('world');
    this.controls.setTranslationSnap(GIZMO_TRANSLATION_SNAP_M);
    this.controls.setRotationSnap(GIZMO_ROTATION_SNAP_RAD);

    if (mode === 'rotate') {
      this.controls.showX = false;
      this.controls.showY = true;
      this.controls.showZ = false;
      this.controls.showXY = false;
      this.controls.showYZ = false;
      this.controls.showXZ = false;
      this.controls.showE = false;
      this.controls.showXYZE = false;
    } else {
      this.controls.showX = caps.axes.x;
      this.controls.showY = caps.axes.y;
      this.controls.showZ = caps.axes.z;
      this.controls.showXY = caps.axes.x && caps.axes.y;
      this.controls.showYZ = caps.axes.y && caps.axes.z;
      this.controls.showXZ = caps.axes.x && caps.axes.z;
      this.controls.showE = false;
      this.controls.showXYZE = false;
    }

    this.controls.attach(this.pivot);
    this.controls.enabled = true;
  }

  /**
   * Revert any in-progress drag back to the captured starting pose without detaching the gizmo.
   * Returns `true` if an active drag was cancelled.
   */
  public cancelDrag(): boolean {
    const state = this.attached;
    const wasDragging = this.dragging;
    this.dragging = false;
    if (state) {
      state.lastSample = null;
      this.restoreTargetVisual(state);
      this.applyingConstraint = true;
      try {
        this.pivot.position.set(state.startPose.x, state.startPose.y, state.startPose.z);
        this.pivot.rotation.set(0, state.startPose.yawRad, 0);
        this.pivot.updateMatrixWorld(true);
      } finally {
        this.applyingConstraint = false;
      }
      if (wasDragging) {
        this.controls.reset();
        this.controls.pointerUp(null);
      }
    }
    this.syncOrbitLock(false);
    if (wasDragging) {
      this.hooks.onPreviewChanged();
      this.hooks.onCancel?.();
    }
    return wasDragging;
  }

  public detach(revert = true): void {
    const state = this.attached;
    const wasDragging = this.dragging;
    if (revert && state) {
      this.restoreTargetVisual(state);
    }
    if (state?.boundsPreview) {
      disposeBoundsPreview(state.boundsPreview);
      state.boundsPreview = undefined;
    }
    this.dragging = false;
    this.attached = null;
    if (wasDragging) {
      this.controls.reset();
      this.controls.pointerUp(null);
    }
    this.controls.enabled = false;
    this.controls.detach();
    if (this.helper.parent) this.helper.removeFromParent();
    if (this.pivot.parent) this.pivot.removeFromParent();
    this.syncOrbitLock(false);
    if (revert && state) {
      this.hooks.onPreviewChanged();
    }
  }

  public diagnostics(camera: THREE.Camera): GizmoDiagnosticsSnapshot {
    const rect = this.domElement.getBoundingClientRect();
    const projectWorld = (world: THREE.Vector3): GizmoScreenPoint | null => {
      if (!rect.width || !rect.height) return null;
      const ndc = world.clone().project(camera);
      if (!Number.isFinite(ndc.x) || !Number.isFinite(ndc.y)) return null;
      return {
        x: Math.round((rect.left + ((ndc.x + 1) * 0.5) * rect.width) * 10) / 10,
        y: Math.round((rect.top + ((1 - ndc.y) * 0.5) * rect.height) * 10) / 10,
      };
    };

    const handlesScreen: Partial<Record<'X' | 'Y' | 'Z', GizmoScreenPoint>> = {};
    let pivotScreen: GizmoScreenPoint | null = null;
    if (this.attached && this.helper.parent === this.scene) {
      camera.updateMatrixWorld();
      this.pivot.updateMatrixWorld(true);
      this.helper.updateMatrixWorld(true);
      const origin = this.pivot.getWorldPosition(new THREE.Vector3());
      pivotScreen = projectWorld(origin);

      const factor = camera instanceof THREE.OrthographicCamera
        ? ((camera.top - camera.bottom) / camera.zoom) / 4
        : camera instanceof THREE.PerspectiveCamera
          ? (origin.distanceTo(camera.position) * Math.min((1.9 * Math.tan((Math.PI * camera.fov) / 360)) / camera.zoom, 7)) / 4
          : 1;
      const handleLen = factor * this.controls.size * 0.6;
      if (this.attached.mode === 'translate') {
        if (this.controls.showX) {
          const p = projectWorld(origin.clone().add(new THREE.Vector3(handleLen, 0, 0)));
          if (p) handlesScreen.X = p;
        }
        if (this.controls.showY) {
          const p = projectWorld(origin.clone().add(new THREE.Vector3(0, handleLen, 0)));
          if (p) handlesScreen.Y = p;
        }
        if (this.controls.showZ) {
          const p = projectWorld(origin.clone().add(new THREE.Vector3(0, 0, handleLen)));
          if (p) handlesScreen.Z = p;
        }
      } else {
        const ringR = factor * this.controls.size * 0.5;
        const p = projectWorld(origin.clone().add(new THREE.Vector3(ringR, 0, 0)));
        if (p) handlesScreen.Y = p;
      }
    }

    return {
      attached: this.attached !== null,
      mode: this.attached?.mode ?? null,
      dragging: this.dragging,
      axis: this.controls.axis,
      targetKey: this.attached?.startPose.organizationKey ?? null,
      previewKind: this.attached?.startPose.previewKind ?? null,
      boundsPreviewVisible: Boolean(this.attached?.boundsPreview?.group.visible),
      helperInScene: this.helper.parent === this.scene,
      pivotScreen,
      handlesScreen,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detach(true);
    this.controls.removeEventListener('axis-changed', this.handleAxisChanged);
    this.controls.removeEventListener('dragging-changed', this.handleDraggingChanged);
    this.controls.removeEventListener('objectChange', this.handleObjectChange);
    this.domElement.removeEventListener('pointerleave', this.handlePointerLeave);
    this.controls.dispose();
  }

  private syncOrbitLock(locked: boolean): void {
    if (this.orbitLocked === locked) return;
    this.orbitLocked = locked;
    this.hooks.onOrbitLockChange(locked);
  }

  private restoreTargetVisual(state: AttachedState): void {
    if (state.boundsPreview) {
      state.boundsPreview.group.position.set(state.startPose.x, state.startPose.y, state.startPose.z);
      state.boundsPreview.group.rotation.set(0, state.startPose.yawRad, 0);
      state.boundsPreview.group.visible = false;
      state.boundsPreview.group.updateMatrixWorld(true);
      return;
    }
    if (state.targetRoot && state.origRootPos && state.origRootRot) {
      state.targetRoot.position.copy(state.origRootPos);
      state.targetRoot.rotation.copy(state.origRootRot);
      state.targetRoot.updateMatrixWorld(true);
    }
  }

  private applyPreview(state: AttachedState, sample: GizmoPoseSample): void {
    const { startPose, targetRoot, boundsPreview, rig, mode } = state;

    if (boundsPreview) {
      boundsPreview.group.position.set(sample.x, sample.y, sample.z);
      boundsPreview.group.rotation.set(0, sample.yawRad, 0);
      boundsPreview.group.visible = true;
      boundsPreview.group.updateMatrixWorld(true);
      return;
    }

    if (!targetRoot) return;

    if (startPose.kind === 'model' && startPose.model) {
      targetRoot.position.set(sample.x, sample.y, sample.z);
      targetRoot.rotation.order = 'YXZ';
      targetRoot.rotation.set(
        startPose.model.pitch * DEG_TO_RAD,
        sample.yawDeg * DEG_TO_RAD,
        startPose.model.roll * DEG_TO_RAD,
      );
      targetRoot.updateMatrixWorld(true);
      return;
    }

    if (startPose.kind === 'fixture' && startPose.fixture && state.origRootPos && state.origRootRot) {
      if (mode === 'rotate') {
        const yawDelta = sample.yawRad - startPose.yawRad;
        targetRoot.rotation.set(
          state.origRootRot.x,
          state.origRootRot.y + yawDelta,
          state.origRootRot.z,
          state.origRootRot.order,
        );
      } else if (startPose.fixture.floor) {
        targetRoot.position.set(
          state.origRootPos.x + (sample.x - startPose.x),
          state.origRootPos.y + (sample.y - startPose.y),
          state.origRootPos.z + (sample.z - startPose.z),
        );
      } else if (state.origLocalFixturePos) {
        try {
          const nextLocal = localFixturePose(rig, startPose.fixture, {
            x: sample.x,
            y: sample.y,
            z: sample.z,
            yaw: sample.yawRad,
          });
          targetRoot.position.set(
            state.origRootPos.x + (nextLocal.x - state.origLocalFixturePos.x),
            state.origRootPos.y + (nextLocal.y - state.origLocalFixturePos.y),
            state.origRootPos.z + (nextLocal.z - state.origLocalFixturePos.z),
          );
        } catch {
          return;
        }
      }
      targetRoot.updateMatrixWorld(true);
    }
  }

  private readonly handlePointerLeave = () => {
    if (this.disposed || this.dragging || !this.attached) return;
    if (this.controls.axis !== null) {
      this.controls.axis = null;
      this.syncOrbitLock(false);
    }
  };

  private readonly handleAxisChanged = (event: { value: unknown }) => {
    if (this.disposed || !this.attached) return;
    const hovered = event.value !== null;
    this.syncOrbitLock(this.dragging || hovered);
  };

  private readonly handleDraggingChanged = (event: { value: unknown }) => {
    if (this.disposed) return;
    const state = this.attached;
    const nowDragging = Boolean(event.value);

    if (nowDragging) {
      if (!state) return;
      this.dragging = true;
      if (state.targetRoot) {
        state.origRootPos = state.targetRoot.position.clone();
        state.origRootRot = state.targetRoot.rotation.clone();
      }
      if (state.boundsPreview) {
        state.boundsPreview.group.visible = true;
      }
      state.lastSample = null;
      this.syncOrbitLock(true);
      return;
    }

    const wasDragging = this.dragging;
    this.dragging = false;
    this.syncOrbitLock(this.controls.axis !== null);
    if (!wasDragging || !state) return;

    const sample = state.lastSample;
    if (!sample || !hasGizmoPoseChanged(state.startPose, sample, state.mode)) {
      state.lastSample = null;
      this.restoreTargetVisual(state);
      this.hooks.onPreviewChanged();
      return;
    }

    const accepted = this.hooks.onCommit({
      start: state.startPose,
      next: sample,
      mode: state.mode,
      docRevision: state.docRevision,
    });
    state.lastSample = null;
    if (!accepted) {
      this.restoreTargetVisual(state);
      if (this.attached === state) {
        this.applyingConstraint = true;
        try {
          this.pivot.position.set(state.startPose.x, state.startPose.y, state.startPose.z);
          this.pivot.rotation.set(0, state.startPose.yawRad, 0);
          this.pivot.updateMatrixWorld(true);
        } finally {
          this.applyingConstraint = false;
        }
      }
      this.hooks.onPreviewChanged();
    } else if (state.boundsPreview) {
      // Immediately clear accepted bounds preview (critical for fast-path scenery edits that skip rebuildRig).
      disposeBoundsPreview(state.boundsPreview);
      state.boundsPreview = undefined;
    }
  };

  private readonly handleObjectChange = () => {
    if (this.disposed || this.applyingConstraint || !this.dragging || !this.attached) return;
    const state = this.attached;

    if (this.hooks.isClipped?.(this.pivot.position)) {
      const prev = state.lastSample ?? {
        x: state.startPose.x,
        y: state.startPose.y,
        z: state.startPose.z,
        yawRad: state.startPose.yawRad,
        authoredY: state.startPose.authoredY,
        yawDeg: 0,
      };
      this.applyingConstraint = true;
      try {
        this.pivot.position.set(prev.x, prev.y, prev.z);
        this.pivot.rotation.set(0, prev.yawRad, 0);
        this.pivot.updateMatrixWorld(true);
      } finally {
        this.applyingConstraint = false;
      }
      return;
    }

    const euler = new THREE.Euler().setFromQuaternion(this.pivot.quaternion, 'YXZ');
    const sample = constrainGizmoPose(
      state.startPose,
      state.mode,
      {
        x: this.pivot.position.x,
        y: this.pivot.position.y,
        z: this.pivot.position.z,
        yawRad: euler.y,
      },
      state.rig,
    );

    this.applyingConstraint = true;
    try {
      this.pivot.position.set(sample.x, sample.y, sample.z);
      this.pivot.rotation.set(0, sample.yawRad, 0);
      this.pivot.updateMatrixWorld(true);
    } finally {
      this.applyingConstraint = false;
    }

    state.lastSample = sample;
    this.applyPreview(state, sample);
    this.hooks.onPreviewChanged();
  };
}
