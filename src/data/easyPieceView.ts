export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

export type ProjectFn = (x: number, y: number, z: number) => { x: number; y: number } | null | undefined;

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

function cameraBasis(pose: CameraPose): { f: Vec3; r: Vec3; u: Vec3 } | null {
  const fx = pose.target[0] - pose.position[0];
  const fy = pose.target[1] - pose.position[1];
  const fz = pose.target[2] - pose.position[2];
  const fLen = Math.hypot(fx, fy, fz);
  if (!Number.isFinite(fLen) || fLen < 1e-6) return null;
  const f: Vec3 = { x: fx / fLen, y: fy / fLen, z: fz / fLen };

  // r = f x (0, 1, 0) = (-f.z, 0, f.x)
  const rx = -f.z;
  const rz = f.x;
  const rLen = Math.hypot(rx, rz);
  if (!Number.isFinite(rLen) || rLen < 1e-6) return null;
  const r: Vec3 = { x: rx / rLen, y: 0, z: rz / rLen };

  // u = r x f
  const ux = r.y * f.z - r.z * f.y;
  const uy = r.z * f.x - r.x * f.z;
  const uz = r.x * f.y - r.y * f.x;
  const uLen = Math.hypot(ux, uy, uz);
  if (!Number.isFinite(uLen) || uLen < 1e-6) return null;
  const u: Vec3 = { x: ux / uLen, y: uy / uLen, z: uz / uLen };
  return { f, r, u };
}

export function screenToPlane(
  project: ProjectFn,
  pose: CameraPose,
  px: number,
  py: number,
  planeY: number,
  onShallowRay?: () => void,
): { x: number; z: number } | null {
  if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(planeY)) return null;
  const basis = cameraBasis(pose);
  if (!basis) return null;
  const { f, r, u } = basis;

  const p10x = pose.position[0] + 10 * f.x;
  const p10y = pose.position[1] + 10 * f.y;
  const p10z = pose.position[2] + 10 * f.z;
  const c = project(p10x, p10y, p10z);
  const cr = project(p10x + r.x, p10y + r.y, p10z + r.z);
  if (!c || !cr) return null;
  if (!Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(cr.x) || !Number.isFinite(cr.y)) {
    return null;
  }

  const F = 10 * Math.hypot(cr.x - c.x, cr.y - c.y);
  if (!Number.isFinite(F) || F < 1) return null;

  const sx = (px - c.x) / F;
  const sy = (py - c.y) / F;
  const dx = f.x + r.x * sx - u.x * sy;
  const dy = f.y + r.y * sx - u.y * sy;
  const dz = f.z + r.z * sx - u.z * sy;
  const dLen = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(dLen) || dLen < 1e-6) return null;
  if (Math.abs(dy) / dLen < 0.05) {
    onShallowRay?.();
    return null;
  }

  const t = (planeY - pose.position[1]) / dy;
  if (!Number.isFinite(t) || t <= 0) return null;

  const x = pose.position[0] + t * dx;
  const z = pose.position[2] + t * dz;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;

  // Guard against points behind the camera or distorted projections.
  const depth = (x - pose.position[0]) * f.x + (planeY - pose.position[1]) * f.y + (z - pose.position[2]) * f.z;
  if (!Number.isFinite(depth) || depth <= 0) return null;

  const re = project(x, planeY, z);
  if (!re || !Number.isFinite(re.x) || !Number.isFinite(re.y)) return null;
  if (Math.hypot(re.x - px, re.y - py) > 4) return null;

  return { x, z };
}

export function clipSegmentNearCamera(
  pose: CameraPose,
  a: [number, number, number],
  b: [number, number, number],
  minDepth = 0.5,
): [[number, number, number], [number, number, number]] | null {
  const fx = pose.target[0] - pose.position[0];
  const fy = pose.target[1] - pose.position[1];
  const fz = pose.target[2] - pose.position[2];
  const fLen = Math.hypot(fx, fy, fz);
  if (!Number.isFinite(fLen) || fLen < 1e-6) return null;
  const nx = fx / fLen;
  const ny = fy / fLen;
  const nz = fz / fLen;

  const da = (a[0] - pose.position[0]) * nx + (a[1] - pose.position[1]) * ny + (a[2] - pose.position[2]) * nz;
  const db = (b[0] - pose.position[0]) * nx + (b[1] - pose.position[1]) * ny + (b[2] - pose.position[2]) * nz;
  if (da < minDepth && db < minDepth) return null;
  if (da >= minDepth && db >= minDepth) return [a, b];

  const t = (minDepth - da) / (db - da);
  const mid: [number, number, number] = [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
  return da < minDepth ? [mid, b] : [a, mid];
}

export function phoneBuildStageBounds(sheet: Element | null) {
  const workspace = sheet?.closest('.stage-workstation');
  const stage = workspace?.querySelector('.stage-viewport')?.getBoundingClientRect();
  const header = workspace?.querySelector('header.stage-transport')?.getBoundingClientRect();
  return {
    left: Math.max(0, stage?.left ?? 0),
    right: Math.min(window.innerWidth, stage?.right ?? window.innerWidth),
    top: Math.max(0, stage?.top ?? 0, header?.bottom ?? 0),
    bottom: Math.min(window.innerHeight, stage?.bottom ?? window.innerHeight,
      sheet?.getBoundingClientRect().top ?? window.innerHeight),
  };
}

function fmtDist(v: number): string {
  const rounded = Math.round(Math.abs(v) * 10) / 10;
  return rounded % 1 === 0 ? String(rounded) : rounded.toFixed(1);
}

export function formatPieceOffset(x: number, z: number): string {
  const rx = Math.round(x * 10) / 10;
  const rz = Math.round(z * 10) / 10;
  const xPart = rx === 0 ? 'centre' : `${fmtDist(rx)} m ${rx > 0 ? 'right' : 'left'}`;
  const zPart = rz === 0 ? 'centre' : `${fmtDist(rz)} m ${rz > 0 ? 'front' : 'back'}`;
  if (rx === 0 && rz === 0) return 'centre';
  if (rx === 0) return zPart;
  if (rz === 0) return xPart;
  return `${xPart}, ${zPart}`;
}
