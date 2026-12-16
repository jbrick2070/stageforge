/**
 * Coordinate bridge between StageForge and MVR.
 *
 * StageForge: right-handed, Y up, metres, +Z toward the audience; yaw is a rotation about +Y.
 * MVR 1.6: right-handed, Z up, millimetres; a Matrix is written `{u}{v}{w}{o}` where u, v, w
 * are the object's local X, Y, Z axes in the parent frame and o is the origin in millimetres.
 *
 * The change of basis C maps StageForge (x, y, z) to MVR (x, −z, y): a +90° rotation about X.
 * The audience therefore sits toward MVR −Y and upstage toward +Y. Because C is a proper
 * rotation, a yaw about StageForge +Y becomes the same-signed yaw about MVR +Z.
 */

import { resolveWallBasis, type WallBasis } from '../../data/studioGeometryCore';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface MvrMatrix {
  u: Vec3;
  v: Vec3;
  w: Vec3;
  /** Origin in millimetres. */
  o: Vec3;
}

export const IDENTITY: MvrMatrix = {
  u: { x: 1, y: 0, z: 0 },
  v: { x: 0, y: 1, z: 0 },
  w: { x: 0, y: 0, z: 1 },
  o: { x: 0, y: 0, z: 0 },
};

const DEG = Math.PI / 180;

/** StageForge metres → MVR millimetres. */
export function toMvrPoint(p: Vec3): Vec3 {
  return { x: p.x * 1000, y: -p.z * 1000, z: p.y * 1000 };
}

/** MVR millimetres → StageForge metres. */
export function fromMvrPoint(p: Vec3): Vec3 {
  return { x: p.x / 1000, y: p.z / 1000, z: -p.y / 1000 };
}

const rotate = (axis: Vec3, c: number, s: number, flip: boolean): Vec3 => {
  // Yaw about MVR +Z, applied after an optional 180° turn about X (a standing fixture).
  const y = flip ? -axis.y : axis.y, z = flip ? -axis.z : axis.z;
  return { x: c * axis.x - s * y, y: s * axis.x + c * y, z };
};

/**
 * MVR matrix for an object at `position` (StageForge metres) yawed by `yawDeg` about +Y.
 * `standing` turns the object upright: GDTF models fixtures hanging, so a floor fixture is
 * rotated 180° about its local X axis.
 */
export function poseMatrix(position: Vec3, yawDeg: number, standing = false): MvrMatrix {
  const c = Math.cos(yawDeg * DEG), s = Math.sin(yawDeg * DEG);
  return {
    u: rotate(IDENTITY.u, c, s, standing),
    v: rotate(IDENTITY.v, c, s, standing),
    w: rotate(IDENTITY.w, c, s, standing),
    o: toMvrPoint(position),
  };
}

/**
 * Full 3D MVR matrix for a StageForge wall with YXZ Euler orientation `(pitch, yaw, roll)`.
 * Change of basis `C(x, y, z) = (x, -z, y)` maps `u = C·right`, `v = C·(-normal)`, `w = C·up`.
 * Delegates directly to `poseMatrix` when pitch and roll are zero for byte-identical v1–v29 exports.
 */
export function wallPoseMatrix(position: Vec3, yawDeg: number, pitchDeg = 0, rollDeg = 0): MvrMatrix {
  if (!pitchDeg && !rollDeg) return poseMatrix(position, yawDeg);
  const { right, up, normal } = resolveWallBasis(yawDeg, pitchDeg, rollDeg);
  const z0 = (n: number) => (n === 0 ? 0 : n);
  return {
    u: { x: z0(right.x), y: z0(-right.z), z: z0(right.y) },
    v: { x: z0(-normal.x), y: z0(normal.z), z: z0(-normal.y) },
    w: { x: z0(up.x), y: z0(-up.z), z: z0(up.y) },
    o: toMvrPoint(position),
  };
}

export interface WallPose {
  position: Vec3;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  basis: WallBasis;
}

function wrapSigned180(deg: number): number {
  const wrapped = ((((deg + 180) % 360) + 360) % 360) - 180;
  const clamped = wrapped === -180 ? 180 : wrapped;
  return Math.abs(clamped) < 1e-6 ? 0 : Number(clamped.toFixed(3));
}

/**
 * Extract full 3D YXZ Euler wall orientation `(yaw, pitch, roll)` and orthonormal StageForge basis
 * from an MVR `VideoScreen` matrix. Handles gimbal lock at `pitch = ±90°` by setting `roll = 0`
 * and reading `yaw` from the wall's `right` axis.
 */
export function readWallPose(m: MvrMatrix): WallPose {
  const norm = (a: Vec3, fallback: Vec3): Vec3 => {
    const l = Math.hypot(a.x, a.y, a.z);
    return l > 1e-9 ? { x: a.x / l, y: a.y / l, z: a.z / l } : fallback;
  };
  const fromMvrAxis = (a: Vec3): Vec3 => ({ x: a.x, y: a.z, z: -a.y });
  const uHat = norm(m.u, { x: 1, y: 0, z: 0 });
  const wRaw = norm(m.w, { x: 0, y: 0, z: 1 });
  // Orthonormalize StageForge basis (right, up, normal) starting from right & up so scaled/sheared MVR matrices stay valid.
  const right = fromMvrAxis(uHat);
  const upRaw = fromMvrAxis(wRaw);
  const dotRU = right.x * upRaw.x + right.y * upRaw.y + right.z * upRaw.z;
  const up = norm(
    { x: upRaw.x - dotRU * right.x, y: upRaw.y - dotRU * right.y, z: upRaw.z - dotRU * right.z },
    { x: 0, y: 1, z: 0 },
  );
  const normal = norm(
    {
      x: right.y * up.z - right.z * up.y,
      y: right.z * up.x - right.x * up.z,
      z: right.x * up.y - right.y * up.x,
    },
    { x: 0, y: 0, z: 1 },
  );

  const sp = Math.max(-1, Math.min(1, -normal.y));
  const pitchRad = Math.asin(sp);
  const cp = Math.cos(pitchRad);
  let yawRad: number;
  let rollRad: number;
  if (cp > 1e-6) {
    yawRad = Math.atan2(normal.x, normal.z);
    rollRad = Math.atan2(right.y, up.y);
  } else {
    rollRad = 0;
    yawRad = Math.atan2(-right.z, right.x);
  }
  const rawPitch = (pitchRad / DEG);
  const pitchDeg = Math.abs(rawPitch) < 1e-6 ? 0 : Math.max(-90, Math.min(90, Number(rawPitch.toFixed(3))));
  const yawDeg = wrapSigned180(yawRad / DEG);
  const rollDeg = wrapSigned180(rollRad / DEG);
  return {
    position: fromMvrPoint(m.o),
    yawDeg,
    pitchDeg,
    rollDeg,
    basis: { right, up, normal },
  };
}

export interface Pose {
  position: Vec3;
  /** Yaw about StageForge +Y in degrees, −180 … 180. */
  yawDeg: number;
  /** True when the object's local Z points down in MVR (upright / floor-standing). */
  standing: boolean;
  /** Tilt of the local Z axis away from vertical, degrees (0 for hung or standing objects). */
  tiltDeg: number;
}

/** Read position and yaw back from an MVR matrix (the inverse of poseMatrix for its outputs). */
export function readPose(m: MvrMatrix): Pose {
  const wLen = Math.hypot(m.w.x, m.w.y, m.w.z) || 1;
  // Ignore tiny negative floating-point noise (-1e-16) on horizontal boom mounts while keeping
  // deliberately tilted floor-standing fixtures classified as standing.
  const standing = m.w.z / wLen < -1e-6;
  // For a hung object u = (cos, sin, 0); for a standing one u is unchanged by the X flip.
  // When u is nearly vertical, fall back to projecting v onto the horizontal plane.
  const uHoriz = Math.hypot(m.u.x, m.u.y);
  const yaw = (uHoriz > 1e-6
    ? Math.atan2(m.u.y, m.u.x)
    : Math.atan2(standing ? m.v.x : -m.v.x, standing ? -m.v.y : m.v.y)) / DEG;
  const tilt = Math.acos(Math.max(-1, Math.min(1, Math.abs(m.w.z) / wLen))) / DEG;
  const wrapped = ((((yaw + 180) % 360) + 360) % 360) - 180;
  return { position: fromMvrPoint(m.o), yawDeg: wrapped === -180 ? 180 : wrapped, standing, tiltDeg: tilt };
}

const num = (n: number) => {
  const rounded = Math.round(n * 1e6) / 1e6;
  return Object.is(rounded, -0) ? '0' : String(rounded);
};

/** Matrix text in MVR's `{ux,uy,uz}{vx,vy,vz}{wx,wy,wz}{ox,oy,oz}` form. */
export function matrixText(m: MvrMatrix): string {
  return [m.u, m.v, m.w, m.o].map((a) => `{${num(a.x)},${num(a.y)},${num(a.z)}}`).join('');
}

/** Largest accepted matrix component: axes are unit-ish and origins are millimetres (1000 km). */
export const MAX_MATRIX_COMPONENT = 1e9;

/**
 * Read MVR matrix text. An absent matrix is the identity (the spec's default); malformed text or
 * an absurdly large component gives undefined, so callers can tell "unknown" from "at the origin".
 */
export function readMatrix(text: string | undefined): MvrMatrix | undefined {
  if (text === undefined || !text.trim()) return structuredClone(IDENTITY);
  const groups = text.match(/\{[^}]*\}/g);
  if (!groups || groups.length !== 4) return undefined;
  const parts = groups.map((g) => g.slice(1, -1).split(',').map((v) => v.trim()));
  if (parts.some((v) => v.length !== 3 || v.some((s) => !s))) return undefined;
  const vecs = parts.map((v) => v.map(Number));
  if (vecs.some((v) => v.some((n) => !Number.isFinite(n) || Math.abs(n) > MAX_MATRIX_COMPONENT))) return undefined;
  const [u, v, w, o] = vecs.map(([x, y, z]) => ({ x, y, z }));
  return { u, v, w, o };
}

/** Parse MVR matrix text, falling back to identity for an absent, malformed or absurd value. */
export function parseMatrix(text: string | undefined): MvrMatrix {
  return readMatrix(text) ?? structuredClone(IDENTITY);
}

/** Compose parent ∘ child (child expressed in the parent's frame). */
export function compose(parent: MvrMatrix, child: MvrMatrix): MvrMatrix {
  const apply = (a: Vec3): Vec3 => ({
    x: parent.u.x * a.x + parent.v.x * a.y + parent.w.x * a.z,
    y: parent.u.y * a.x + parent.v.y * a.y + parent.w.y * a.z,
    z: parent.u.z * a.x + parent.v.z * a.y + parent.w.z * a.z,
  });
  const o = apply(child.o);
  return { u: apply(child.u), v: apply(child.v), w: apply(child.w), o: { x: o.x + parent.o.x, y: o.y + parent.o.y, z: o.z + parent.o.z } };
}

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);

export interface RotationDelta {
  /** Geodesic 3D rotation angle between source and target frames in degrees (0..180). */
  deg: number;
  /** True when any basis axis is near-zero or collinear, so orientation cannot be recovered cleanly. */
  degenerate: boolean;
  /** True when the source matrix has negative determinant (left-handed / mirrored). */
  mirrored: boolean;
}

/**
 * Geodesic angular difference between an arbitrary MVR matrix's orientation and a StageForge
 * target pose matrix. Orthonormalises starting from w (the GDTF beam axis −Z) so scaled or
 * sheared group matrices still yield a meaningful beam-aligned comparison.
 */
export function matrixRotationDeltaDeg(source: MvrMatrix, target: MvrMatrix): RotationDelta {
  const uLen = len(source.u);
  const vLen = len(source.v);
  const wLen = len(source.w);
  if (!Number.isFinite(uLen) || !Number.isFinite(vLen) || !Number.isFinite(wLen) ||
      uLen < 1e-9 || vLen < 1e-9 || wLen < 1e-9) {
    return { deg: 180, degenerate: true, mirrored: false };
  }
  const det = dot(cross(source.u, source.v), source.w);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12 * uLen * vLen * wLen) {
    return { deg: 180, degenerate: true, mirrored: false };
  }
  const mirrored = det < 0;
  const wHat: Vec3 = { x: source.w.x / wLen, y: source.w.y / wLen, z: source.w.z / wLen };
  const uw = dot(source.u, wHat);
  const uOrtho: Vec3 = { x: source.u.x - uw * wHat.x, y: source.u.y - uw * wHat.y, z: source.u.z - uw * wHat.z };
  const uOrthoLen = len(uOrtho);
  if (!Number.isFinite(uOrthoLen) || uOrthoLen < 1e-9 * uLen) {
    return { deg: 180, degenerate: true, mirrored };
  }
  const uHat: Vec3 = { x: uOrtho.x / uOrthoLen, y: uOrtho.y / uOrthoLen, z: uOrtho.z / uOrthoLen };
  const vHat = cross(wHat, uHat);
  const tr = dot(uHat, target.u) + dot(vHat, target.v) + dot(wHat, target.w);
  const cosTheta = Math.max(-1, Math.min(1, (tr - 1) / 2));
  const deg = (Math.acos(cosTheta) * 180) / Math.PI;
  return { deg: Number.isFinite(deg) ? deg : 180, degenerate: false, mirrored };
}
