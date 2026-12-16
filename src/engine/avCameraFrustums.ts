/**
 * Wave N (Sprint 63 / Card A2 Slice 2): Lazy camera sensor/lens presets, pure 2D/3D camera frustum math,
 * and 3D planning frustum overlay (`AV Camera Frustums`).
 *
 * Strictly lazy — zero bytes in Studio or XR static startup closures; guarded in `scripts/check-bundle.mjs`.
 * `nearM` and `farM` drive the planning frustum overlay ONLY — never the live Three.js render camera.
 */

import * as THREE from 'three';
import type { ShowCameraShot } from '../data/cameraShotTypes';

export const AV_FRUSTUMS_SENTINEL = 'stageforge.av.frustums.v1';
export const AV_CAMERA_FRUSTUM_GROUP_NAME = 'AV Camera Frustums';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const DEFAULT_ASPECT = 16 / 9;
const DEFAULT_OVERLAY_NEAR_M = 0.5;
const DEFAULT_OVERLAY_FAR_M = 35;

export interface CameraSensorPreset {
  readonly id: 'full-frame' | 'super35' | 'mft' | 'broadcast-2-3';
  readonly label: string;
  readonly sensorWidthMm: number;
  readonly sensorHeightMm: number;
}

export const CAMERA_SENSOR_PRESETS: readonly CameraSensorPreset[] = Object.freeze([
  { id: 'full-frame', label: 'Full-Frame 35mm (36×24)', sensorWidthMm: 36, sensorHeightMm: 24 },
  { id: 'super35', label: 'Super 35 (24.89×14)', sensorWidthMm: 24.89, sensorHeightMm: 14 },
  { id: 'mft', label: 'Micro Four Thirds (17.3×13)', sensorWidthMm: 17.3, sensorHeightMm: 13 },
  { id: 'broadcast-2-3', label: 'Broadcast 2/3" (9.6×5.4)', sensorWidthMm: 9.6, sensorHeightMm: 5.4 },
]);

export const CAMERA_FOCAL_PRESETS_MM: readonly number[] = Object.freeze([24, 35, 50, 85, 135, 200, 400]);

export interface CameraShotOpticsPatch {
  readonly sensorWidthMm?: number | null;
  readonly sensorHeightMm?: number | null;
  readonly focalLengthMm?: number | null;
  readonly nearM?: number | null;
  readonly farM?: number | null;
  readonly fov?: number;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Exact vertical FOV in degrees from sensor height and focal length (mm). */
export function computeVerticalFovDeg(sensorHeightMm: number, focalLengthMm: number): number {
  return 2 * Math.atan(sensorHeightMm / (2 * focalLengthMm)) * RAD_TO_DEG;
}

/** Exact horizontal FOV in degrees from vertical FOV and aspect ratio. */
export function computeHorizontalFovDeg(vFovDeg: number, aspect: number): number {
  return 2 * Math.atan(Math.tan((vFovDeg * DEG_TO_RAD) * 0.5) * aspect) * RAD_TO_DEG;
}

/**
 * Produce a frozen-v30-valid updated `ShowCameraShot` from an optics/frustum edit.
 * - Supplying sensor+lens derives `fov` to within 0.001° (strictly inside v30's 0.05° tolerance)
 *   and refuses combinations outside `0.5°..110°`.
 * - Clearing sensor/lens removes the v30 optics keys and clamps `fov` back to legacy `15°..110°` if desired.
 */
export function buildUpdatedCameraShot(
  shot: ShowCameraShot,
  patch: CameraShotOpticsPatch,
): { readonly ok: true; readonly shot: ShowCameraShot } | { readonly ok: false; readonly error: string } {
  const sensorWidthMm = patch.sensorWidthMm === null
    ? undefined
    : patch.sensorWidthMm !== undefined
      ? round3(clamp(patch.sensorWidthMm, 4, 70))
      : shot.sensorWidthMm;
  const sensorHeightMm = patch.sensorHeightMm === null
    ? undefined
    : patch.sensorHeightMm !== undefined
      ? round3(clamp(patch.sensorHeightMm, 3, 55))
      : shot.sensorHeightMm;
  const focalLengthMm = patch.focalLengthMm === null
    ? undefined
    : patch.focalLengthMm !== undefined
      ? round3(clamp(patch.focalLengthMm, 8, 600))
      : shot.focalLengthMm;

  const hasAnyLens = sensorWidthMm !== undefined || sensorHeightMm !== undefined || focalLengthMm !== undefined;
  let nextFov = patch.fov !== undefined && Number.isFinite(patch.fov) ? patch.fov : shot.fov;

  if (hasAnyLens) {
    if (sensorWidthMm === undefined || sensorHeightMm === undefined || focalLengthMm === undefined) {
      return { ok: false, error: 'Sensor width, sensor height, and focal length must be specified together.' };
    }
    const derived = round3(computeVerticalFovDeg(sensorHeightMm, focalLengthMm));
    if (!Number.isFinite(derived) || derived < 0.5 || derived > 110) {
      return {
        ok: false,
        error: `Sensor/lens vertical FOV (${derived.toFixed(2)}°) is outside the supported 0.5°–110° range.`,
      };
    }
    nextFov = derived;
  } else if (patch.fov !== undefined && Number.isFinite(patch.fov)) {
    nextFov = Math.round(clamp(nextFov, 15, 110) * 10) / 10;
  } else if (shot.focalLengthMm !== undefined) {
    nextFov = Math.round(clamp(nextFov, 15, 110) * 10) / 10;
  }

  const nearM = patch.nearM === null
    ? undefined
    : patch.nearM !== undefined
      ? round3(clamp(patch.nearM, 0.1, 50))
      : shot.nearM;
  const farM = patch.farM === null
    ? undefined
    : patch.farM !== undefined
      ? round3(clamp(patch.farM, 1, 500))
      : shot.farM;

  if (nearM !== undefined && farM !== undefined && nearM >= farM) {
    return { ok: false, error: 'Frustum Near distance must be strictly less than Far distance.' };
  }

  const updated: ShowCameraShot = {
    id: shot.id,
    name: shot.name,
    position: [shot.position[0], shot.position[1], shot.position[2]],
    target: [shot.target[0], shot.target[1], shot.target[2]],
    fov: nextFov,
    ...(hasAnyLens ? { sensorWidthMm, sensorHeightMm, focalLengthMm } : {}),
    ...(nearM !== undefined ? { nearM } : {}),
    ...(farM !== undefined ? { farM } : {}),
  };
  return { ok: true, shot: updated };
}

export interface Vec3Plain {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface ResolvedCameraFrustum {
  readonly shotId: string;
  readonly name: string;
  readonly origin: Vec3Plain;
  readonly forward: Vec3Plain;
  readonly right: Vec3Plain;
  readonly up: Vec3Plain;
  readonly vFovDeg: number;
  readonly hFovDeg: number;
  readonly aspect: number;
  readonly nearM: number;
  readonly farM: number;
  /** World-space near plane corners (BL, BR, TR, TL). */
  readonly nearCorners: readonly [Vec3Plain, Vec3Plain, Vec3Plain, Vec3Plain];
  /** World-space far plane corners (BL, BR, TR, TL). */
  readonly farCorners: readonly [Vec3Plain, Vec3Plain, Vec3Plain, Vec3Plain];
  /** 2D plan-view XZ outline (origin, far-left, far-right) for top-down plan overlays. */
  readonly planWedge: readonly [{ x: number; z: number }, { x: number; z: number }, { x: number; z: number }];
}

function normalize3(x: number, y: number, z: number): Vec3Plain {
  const len = Math.hypot(x, y, z);
  if (len <= 1e-8) return { x: 0, y: 0, z: -1 };
  return { x: x / len, y: y / len, z: z / len };
}

function cross3(a: Vec3Plain, b: Vec3Plain): Vec3Plain {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

/**
 * Pure camera frustum geometry for 2D plan & 3D planning overlays.
 * Uses `shot.nearM` / `shot.farM` strictly for overlay visualization (never alters render camera clip planes).
 */
export function computeCameraShotFrustum(shot: ShowCameraShot): ResolvedCameraFrustum {
  const origin: Vec3Plain = { x: shot.position[0], y: shot.position[1], z: shot.position[2] };
  const forward = normalize3(
    shot.target[0] - origin.x,
    shot.target[1] - origin.y,
    shot.target[2] - origin.z,
  );
  // Choose a stable up reference even when pointing straight down/up
  const worldUp: Vec3Plain = Math.abs(forward.y) > 0.99 ? { x: 0, y: 0, z: -1 } : { x: 0, y: 1, z: 0 };
  const rightRaw = cross3(forward, worldUp);
  const right = normalize3(rightRaw.x, rightRaw.y, rightRaw.z);
  const upRaw = cross3(right, forward);
  const up = normalize3(upRaw.x, upRaw.y, upRaw.z);

  const aspect = shot.sensorWidthMm && shot.sensorHeightMm && shot.sensorHeightMm > 0
    ? shot.sensorWidthMm / shot.sensorHeightMm
    : DEFAULT_ASPECT;
  const vFovDeg = clamp(Number.isFinite(shot.fov) ? shot.fov : 52, 0.5, 110);
  const hFovDeg = computeHorizontalFovDeg(vFovDeg, aspect);
  const nearM = clamp(shot.nearM ?? DEFAULT_OVERLAY_NEAR_M, 0.1, 50);
  const farM = Math.max(nearM + 0.5, clamp(shot.farM ?? DEFAULT_OVERLAY_FAR_M, 1, 500));

  const tanHalfV = Math.tan((vFovDeg * DEG_TO_RAD) * 0.5);
  const tanHalfH = tanHalfV * aspect;

  const cornersAt = (dist: number): [Vec3Plain, Vec3Plain, Vec3Plain, Vec3Plain] => {
    const hw = dist * tanHalfH;
    const hh = dist * tanHalfV;
    const cx = origin.x + forward.x * dist;
    const cy = origin.y + forward.y * dist;
    const cz = origin.z + forward.z * dist;
    const pt = (sx: number, sy: number): Vec3Plain => ({
      x: cx + right.x * (sx * hw) + up.x * (sy * hh),
      y: cy + right.y * (sx * hw) + up.y * (sy * hh),
      z: cz + right.z * (sx * hw) + up.z * (sy * hh),
    });
    return [pt(-1, -1), pt(1, -1), pt(1, 1), pt(-1, 1)];
  };

  const nearCorners = cornersAt(nearM);
  const farCorners = cornersAt(farM);
  const farLeftXZ = { x: (farCorners[0].x + farCorners[3].x) * 0.5, z: (farCorners[0].z + farCorners[3].z) * 0.5 };
  const farRightXZ = { x: (farCorners[1].x + farCorners[2].x) * 0.5, z: (farCorners[1].z + farCorners[2].z) * 0.5 };

  return {
    shotId: shot.id,
    name: shot.name,
    origin,
    forward,
    right,
    up,
    vFovDeg,
    hFovDeg,
    aspect,
    nearM,
    farM,
    nearCorners,
    farCorners,
    planWedge: [{ x: origin.x, z: origin.z }, farLeftXZ, farRightXZ],
  };
}

export interface AvCameraFrustumSnapshot {
  readonly enabled: boolean;
  readonly visible: boolean;
  readonly frustumCount: number;
  readonly activeShotId: string | null;
  readonly frustums: readonly ResolvedCameraFrustum[];
}

/**
 * 3D planning overlay rendering camera bodies & lens frustums for authored `cameraShots[]`.
 * Zero `exportRole` (never enters GLB), zero lights, zero render targets, strictly excluded
 * from XR, Pitch Viewer, still captures, offline exports, and PiP camera renders.
 */
export class AvCameraFrustumOverlay3D {
  readonly group = new THREE.Group();
  private snapshot: AvCameraFrustumSnapshot = {
    enabled: false,
    visible: false,
    frustumCount: 0,
    activeShotId: null,
    frustums: [],
  };

  constructor() {
    this.group.name = AV_CAMERA_FRUSTUM_GROUP_NAME;
    this.group.userData = { kind: 'avCameraFrustums', planningOverlay: true };
    this.group.visible = false;
  }

  getSnapshot(): AvCameraFrustumSnapshot {
    return { ...this.snapshot, visible: this.group.visible };
  }

  update(
    shots: readonly ShowCameraShot[],
    enabled: boolean,
    allowed: boolean,
    activeShotId: string | null = null,
  ): AvCameraFrustumSnapshot {
    this.clearMeshes();
    const shouldShow = enabled && allowed && shots.length > 0;
    const frustums = shots.map(computeCameraShotFrustum);
    this.snapshot = {
      enabled,
      visible: shouldShow,
      frustumCount: frustums.length,
      activeShotId,
      frustums,
    };
    this.group.visible = shouldShow;
    if (!shouldShow) return this.snapshot;

    const normalLines: number[] = [];
    const activeLines: number[] = [];
    const bodyGeo = new THREE.BoxGeometry(0.28, 0.22, 0.34);
    const lensGeo = new THREE.CylinderGeometry(0.065, 0.08, 0.14, 12);
    lensGeo.rotateX(Math.PI / 2);
    const normalBodyMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
    const activeBodyMat = new THREE.MeshBasicMaterial({ color: 0x78350f });
    const normalLensMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const activeLensMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });

    const mat4 = new THREE.Matrix4();
    const xAxis = new THREE.Vector3();
    const yAxis = new THREE.Vector3();
    const zAxis = new THREE.Vector3();

    const pushSeg = (buf: number[], a: Vec3Plain, b: Vec3Plain) => {
      buf.push(a.x, a.y, a.z, b.x, b.y, b.z);
    };

    for (const f of frustums) {
      const isActive = f.shotId === activeShotId;
      const buf = isActive ? activeLines : normalLines;

      // Camera housing oriented with exact look basis (+Z = -forward in Three camera convention, lens on -Z)
      const camNode = new THREE.Group();
      camNode.name = `Camera: ${f.name}`;
      camNode.position.set(f.origin.x, f.origin.y, f.origin.z);
      xAxis.set(f.right.x, f.right.y, f.right.z);
      yAxis.set(f.up.x, f.up.y, f.up.z);
      zAxis.set(-f.forward.x, -f.forward.y, -f.forward.z);
      mat4.makeBasis(xAxis, yAxis, zAxis);
      camNode.quaternion.setFromRotationMatrix(mat4);

      const body = new THREE.Mesh(bodyGeo, isActive ? activeBodyMat : normalBodyMat);
      const lens = new THREE.Mesh(lensGeo, isActive ? activeLensMat : normalLensMat);
      lens.position.z = -0.22;
      camNode.add(body, lens);
      this.group.add(camNode);

      const [n0, n1, n2, n3] = f.nearCorners;
      const [f0, f1, f2, f3] = f.farCorners;
      // Near rect
      pushSeg(buf, n0, n1); pushSeg(buf, n1, n2); pushSeg(buf, n2, n3); pushSeg(buf, n3, n0);
      // Far rect
      pushSeg(buf, f0, f1); pushSeg(buf, f1, f2); pushSeg(buf, f2, f3); pushSeg(buf, f3, f0);
      // Connecting edges
      pushSeg(buf, n0, f0); pushSeg(buf, n1, f1); pushSeg(buf, n2, f2); pushSeg(buf, n3, f3);
    }

    if (normalLines.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(normalLines, 3));
      const mat = new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.72 });
      const lines = new THREE.LineSegments(geo, mat);
      lines.name = 'Camera frustums';
      this.group.add(lines);
    }
    if (activeLines.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(activeLines, 3));
      const mat = new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.92 });
      const lines = new THREE.LineSegments(geo, mat);
      lines.name = 'Active camera frustum';
      this.group.add(lines);
    }

    return this.snapshot;
  }

  private clearMeshes(): void {
    const seenGeo = new Set<THREE.BufferGeometry>();
    const seenMat = new Set<THREE.Material>();
    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry && !seenGeo.has(mesh.geometry)) {
        seenGeo.add(mesh.geometry);
        mesh.geometry.dispose();
      }
      const m = mesh.material;
      if (Array.isArray(m)) {
        for (const item of m) {
          if (!seenMat.has(item)) {
            seenMat.add(item);
            item.dispose();
          }
        }
      } else if (m && !seenMat.has(m)) {
        seenMat.add(m);
        m.dispose();
      }
    });
    this.group.clear();
  }

  dispose(): void {
    this.clearMeshes();
    this.group.visible = false;
    this.snapshot = { enabled: false, visible: false, frustumCount: 0, activeShotId: null, frustums: [] };
  }
}
