import * as THREE from 'three';
import type { VenueHandrails } from '../types/venueTypes';
import type { RampSegment } from '../data/venueAccessDrapes';
import { withExportRole, type ExportRole } from './exportRole';

export const DEFAULT_GOING = 0.28;

export interface AccessEdge {
  alongX: boolean;
  side: 1 | -1;
  fixed: number;
  start: number;
  end: number;
  top: number;
  bottom: number;
  upper: number;
  lower: number;
}

export interface LocalFrameTransform {
  readonly x: number;
  readonly z: number;
  readonly cosYaw: number;
  readonly sinYaw: number;
}

const LOCAL_EDGE: AccessEdge = {
  alongX: true,
  side: 1,
  fixed: 0,
  start: -100,
  end: 100,
  top: 1,
  bottom: 0,
  upper: 1,
  lower: 0,
};

const unitBox = new THREE.BoxGeometry(1, 1, 1);
const boxPositions = unitBox.getAttribute('position').array;
const boxNormals = unitBox.getAttribute('normal').array;
const boxIndices = unitBox.index!.array;
const boxVertices = boxPositions.length / 3;

/**
 * Append rectangular stock in edge coordinates (with optional planar rotation/translation
 * for free-standing rotated stairs & ramps), then submit a single indexed mesh per material.
 * Shared by `stageDetail.ts` (`buildDeckAccess`) and `venueShellMesh.ts` (authored stairs & ramps).
 */
export class Stock {
  private readonly bars: Array<{
    edge: AccessEdge;
    u: number;
    y0: number;
    v0: number;
    y1: number;
    v1: number;
    width: number;
    thickness: number;
    transform?: LocalFrameTransform;
  }> = [];

  get count(): number {
    return this.bars.length;
  }

  bar(
    edge: AccessEdge,
    u: number,
    y0: number,
    v0: number,
    y1: number,
    v1: number,
    width: number,
    thickness: number,
    transform?: LocalFrameTransform,
  ) {
    this.bars.push({ edge, u, y0, v0, y1, v1, width, thickness, transform });
  }

  addTo(group: THREE.Group, name: string, material: THREE.Material, role: ExportRole): THREE.Mesh | null {
    if (!this.bars.length) return null;
    const count = this.bars.length * boxVertices;
    const points = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const IndexArray = count > 65535 ? Uint32Array : Uint16Array;
    const indices = new IndexArray(this.bars.length * boxIndices.length);
    for (let bar = 0; bar < this.bars.length; bar++) {
      const { edge, u, y0, v0, y1, v1, width, thickness, transform } = this.bars[bar];
      const base = bar * boxVertices;
      const dy = y1 - y0;
      const dv = v1 - v0;
      const length = Math.hypot(dy, dv);
      if (length <= 1e-8) continue;
      const cos = dv / length;
      const sin = dy / length;
      const y = (y0 + y1) / 2;
      const v = edge.fixed + (edge.side * (v0 + v1)) / 2;
      const handedness = edge.alongX ? edge.side : -edge.side;
      for (let i = 0; i < boxPositions.length; i += 3) {
        const along = u + boxPositions[i] * width * handedness;
        const outward = v + edge.side * (boxPositions[i + 2] * dv - boxPositions[i + 1] * sin * thickness);
        const height = y + boxPositions[i + 2] * dy + boxPositions[i + 1] * cos * thickness;
        const normalAlong = boxNormals[i] * handedness;
        const normalOut = edge.side * (boxNormals[i + 2] * cos - boxNormals[i + 1] * sin);
        const lx = edge.alongX ? along : outward;
        const lz = edge.alongX ? outward : along;
        const lnx = edge.alongX ? normalAlong : normalOut;
        const lnz = edge.alongX ? normalOut : normalAlong;
        const p = base * 3 + i;
        if (transform) {
          // Rotate local (lx, lz) by yawRad about +Y: x' = lx*cos + lz*sin, z' = -lx*sin + lz*cos
          points[p] = transform.x + lx * transform.cosYaw + lz * transform.sinYaw;
          points[p + 1] = height;
          points[p + 2] = transform.z - lx * transform.sinYaw + lz * transform.cosYaw;
          normals[p] = lnx * transform.cosYaw + lnz * transform.sinYaw;
          normals[p + 1] = boxNormals[i + 2] * sin + boxNormals[i + 1] * cos;
          normals[p + 2] = -lnx * transform.sinYaw + lnz * transform.cosYaw;
        } else {
          points[p] = lx;
          points[p + 1] = height;
          points[p + 2] = lz;
          normals[p] = lnx;
          normals[p + 1] = boxNormals[i + 2] * sin + boxNormals[i + 1] * cos;
          normals[p + 2] = lnz;
        }
      }
      const offset = bar * boxIndices.length;
      for (let i = 0; i < boxIndices.length; i++) indices[offset + i] = base + boxIndices[i];
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(points, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    const mesh = withExportRole(new THREE.Mesh(geometry, material), role);
    mesh.name = name;
    mesh.userData.noBatch = true;
    group.add(mesh);
    return mesh;
  }
}

export interface StairFlightParams {
  readonly edge: AccessEdge;
  readonly center: number;
  readonly width: number;
  readonly risers: number;
  readonly run: number;
  readonly treadDepth?: number;
  readonly handrails?: VenueHandrails;
  readonly topLandingM?: number;
  readonly transform?: LocalFrameTransform;
}

/**
 * Single canonical stair flight emitter shared by automatic `buildDeckAccess`
 * and authored Venue V5 stairs. When called with default `treadDepth = 0.28`,
 * `handrails = 'both'`, `topLandingM = 0`, and no `transform`, output is bit-identical
 * to `buildDeckAccess`.
 */
export function appendStairFlight(treads: Stock, stairs: Stock, params: StairFlightParams): void {
  const {
    edge,
    center,
    width,
    risers,
    run,
    treadDepth = DEFAULT_GOING,
    handrails = 'both',
    topLandingM = 0,
    transform,
  } = params;
  const { top, bottom } = edge;
  const rise = (top - bottom) / risers;

  // Optional free-standing top landing platform + supporting legs/guardrails
  if (topLandingM > 1e-4) {
    treads.bar(edge, center, top - 0.045, -topLandingM, top - 0.045, 0, width, 0.09, transform);
    for (const side of [-1, 1]) {
      const lu = center + side * (width / 2 - 0.04);
      stairs.bar(edge, lu, bottom, -topLandingM + 0.04, top - 0.04, -topLandingM + 0.04, 0.06, 0.06, transform);
      stairs.bar(edge, lu, bottom, -0.04, top - 0.04, -0.04, 0.06, 0.06, transform);
      if (handrails === 'both' || (handrails === 'left' && side === -1) || (handrails === 'right' && side === 1)) {
        const railY = 0.94;
        stairs.bar(edge, lu, top, -topLandingM + 0.04, top + railY, -topLandingM + 0.04, 0.043, 0.043, transform);
        stairs.bar(edge, lu, top + railY, -topLandingM, top + railY, 0, 0.048, 0.048, transform);
        stairs.bar(edge, lu, top + 0.5, -topLandingM, top + 0.5, 0, 0.034, 0.034, transform);
      }
    }
  }

  for (let i = 1; i < risers; i++) {
    const y = top - i * rise;
    const front = i * treadDepth;
    treads.bar(edge, center, y - 0.021, front - treadDepth, y - 0.021, front, width, 0.042, transform);
  }
  // Closed riser faces join every tread to the next level.
  for (let i = 0; i < risers; i++) {
    const y = top - (i + 1) * rise;
    stairs.bar(edge, center, y, i * treadDepth - 0.019, y + rise, i * treadDepth - 0.019, width, 0.038, transform);
  }

  const railSides: number[] =
    handrails === 'both' ? [-1, 1]
    : handrails === 'left' ? [-1]
    : handrails === 'right' ? [1]
    : [];

  for (const side of [-1, 1]) {
    const u = center + side * (width / 2 - 0.037);
    stairs.bar(edge, u, top - Math.min(0.11, rise), 0, bottom + 0.044, run, 0.075, 0.085, transform);
    if (railSides.includes(side)) {
      const railY = 0.94;
      const posts = Math.max(1, Math.ceil(run / 1.4));
      for (let i = 0; i <= posts; i++) {
        const t = i / posts;
        const v = run * t;
        const y = top - (top - bottom) * t;
        stairs.bar(
          edge,
          u,
          Math.max(bottom, y - Math.min(0.1, (rise + 0.022) * t)),
          v,
          y + railY,
          v,
          0.043,
          0.043,
          transform,
        );
      }
      stairs.bar(edge, u, top + railY, 0, bottom + railY, run, 0.048, 0.048, transform);
      stairs.bar(edge, u, top + 0.5, 0, bottom + 0.5, run, 0.034, 0.034, transform);
    }
  }
}

/** Convenience helper building an `AccessEdge` + `LocalFrameTransform` for an authored world-space stair or ramp. */
export function makeWorldAccessFrame(
  topX: number,
  topZ: number,
  topY: number,
  bottomY: number,
  yawRad: number,
): { edge: AccessEdge; transform: LocalFrameTransform } {
  return {
    edge: { ...LOCAL_EDGE, top: topY, bottom: bottomY },
    transform: {
      x: topX,
      z: topZ,
      cosYaw: Math.cos(yawRad),
      sinYaw: Math.sin(yawRad),
    },
  };
}

/**
 * Emit a straight authored ramp (sloped deck slabs, flat intermediate/top/bottom landings,
 * protective side curbs, under-deck support legs, and optional handrails) into shared `Stock` batches.
 */
export function appendStraightRamp(
  decks: Stock,
  structure: Stock,
  params: {
    readonly topX: number;
    readonly topZ: number;
    readonly topY: number;
    readonly bottomY: number;
    readonly yawRad: number;
    readonly width: number;
    readonly curbHeightM: number;
    readonly handrails: VenueHandrails;
    readonly segments: readonly RampSegment[];
  },
): void {
  const { topX, topZ, topY, bottomY, yawRad, width, curbHeightM, handrails, segments } = params;
  const { edge, transform } = makeWorldAccessFrame(topX, topZ, topY, bottomY, yawRad);
  const deckThickness = 0.085;
  const railSides: number[] =
    handrails === 'both' ? [-1, 1]
    : handrails === 'left' ? [-1]
    : handrails === 'right' ? [1]
    : [];

  for (const seg of segments) {
    const segLen = seg.v1 - seg.v0;
    if (segLen <= 1e-4) continue;
    // Ramp deck surface
    decks.bar(
      edge,
      0,
      seg.y0 - deckThickness * 0.5,
      seg.v0,
      seg.y1 - deckThickness * 0.5,
      seg.v1,
      width,
      deckThickness,
      transform,
    );

    // Side stringers, protective curbs, support legs, and handrails
    for (const side of [-1, 1]) {
      const u = side * (width / 2 - 0.038);
      // Support legs at segment start/end when elevated above bottomY
      for (const [vLeg, yLeg] of [[seg.v0 + 0.04, seg.y0], [seg.v1 - 0.04, seg.y1]] as const) {
        if (yLeg > bottomY + 0.12) {
          structure.bar(edge, u, bottomY, vLeg, yLeg - deckThickness, vLeg, 0.055, 0.055, transform);
        }
      }
      // Protective edge curb
      if (curbHeightM > 0.01) {
        structure.bar(
          edge,
          u,
          seg.y0 + curbHeightM * 0.5,
          seg.v0,
          seg.y1 + curbHeightM * 0.5,
          seg.v1,
          0.045,
          curbHeightM,
          transform,
        );
      }
      // Handrails + posts
      if (railSides.includes(side)) {
        const railY = 0.92;
        const posts = Math.max(1, Math.ceil(segLen / 1.6));
        for (let p = 0; p <= posts; p++) {
          const t = p / posts;
          const v = seg.v0 + segLen * t;
          const y = seg.y0 + (seg.y1 - seg.y0) * t;
          structure.bar(edge, u, Math.max(bottomY, y - 0.04), v, y + railY, v, 0.04, 0.04, transform);
        }
        structure.bar(edge, u, seg.y0 + railY, seg.v0, seg.y1 + railY, seg.v1, 0.045, 0.045, transform);
        structure.bar(edge, u, seg.y0 + 0.48, seg.v0, seg.y1 + 0.48, seg.v1, 0.032, 0.032, transform);
      }
    }
  }
}
