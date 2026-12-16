/**
 * Wave N (Sprint 62 / Card A2 Slice 1): Lazy 3D projector body, frustum wireframe,
 * surface-hit footprint, and two-projector blend overlap overlay.
 *
 * Planning overlay only: zero `exportRole` (never enters GLB), zero lights, zero render targets,
 * strictly excluded from XR (`xr-show.html` and Studio WebXR leases), clean GPU disposal.
 */

import * as THREE from 'three';
import type { RigConfig } from '../types/show';
import type { NativeStage } from '../data/showFile';
import {
  evaluateProjectorBlendOverlaps,
  evaluateProjectorFootprint,
  type ProjectorBlendOverlap,
  type ResolvedProjectorFootprint,
} from '../data/avProjectors';

export const AV_PROJECTOR_OVERLAY_GROUP_NAME = 'AV Projector Overlay';

export interface AvProjectorOverlaySnapshot {
  readonly projectorCount: number;
  readonly overlapCount: number;
  readonly footprints: readonly ResolvedProjectorFootprint[];
  readonly overlaps: readonly ProjectorBlendOverlap[];
}

export class AvProjectorOverlay3D {
  readonly group = new THREE.Group();
  private snapshot: AvProjectorOverlaySnapshot = {
    projectorCount: 0,
    overlapCount: 0,
    footprints: [],
    overlaps: [],
  };

  constructor() {
    this.group.name = AV_PROJECTOR_OVERLAY_GROUP_NAME;
    this.group.userData = { kind: 'avProjectorOverlay', planningOverlay: true };
  }

  getSnapshot(): AvProjectorOverlaySnapshot {
    return this.snapshot;
  }

  update(rig: RigConfig, stage?: NativeStage, visible = true): AvProjectorOverlaySnapshot {
    this.clearMeshes();
    const projectors = stage?.av?.projectors ?? [];
    if (!projectors.length) {
      this.group.visible = false;
      this.snapshot = { projectorCount: 0, overlapCount: 0, footprints: [], overlaps: [] };
      return this.snapshot;
    }

    const footprints = projectors.map((p) => evaluateProjectorFootprint(p, rig, stage));
    const overlaps = evaluateProjectorBlendOverlaps(footprints);
    this.snapshot = { projectorCount: footprints.length, overlapCount: overlaps.length, footprints, overlaps };
    this.group.visible = visible;
    if (!visible) return this.snapshot;

    const linePositions: number[] = [];
    const footprintVerts: number[] = [];
    const overlapVerts: number[] = [];

    const bodyGeo = new THREE.BoxGeometry(0.46, 0.24, 0.56);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.45, roughness: 0.55 });
    const lensMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const lensGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.08, 12);
    lensGeo.rotateX(Math.PI / 2);

    for (let i = 0; i < projectors.length; i++) {
      const p = projectors[i];
      const fp = footprints[i];

      // Projector housing oriented with exact YXZ basis
      const bodyMount = new THREE.Group();
      bodyMount.name = `Projector: ${p.label}`;
      bodyMount.position.set(p.position.x, p.position.y, p.position.z);
      bodyMount.rotation.order = 'YXZ';
      bodyMount.rotation.set(
        THREE.MathUtils.degToRad(p.pitch),
        THREE.MathUtils.degToRad(p.yaw),
        THREE.MathUtils.degToRad(p.roll ?? 0),
      );
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      const lens = new THREE.Mesh(lensGeo, lensMat);
      lens.position.z = 0.30;
      bodyMount.add(body, lens);
      this.group.add(bodyMount);

      // Frustum wireframe (4 rays from lens origin + 4 far edges)
      const [c0, c1, c2, c3] = fp.worldCorners;
      const o = p.position;
      const pushSeg = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => {
        linePositions.push(a.x, a.y, a.z, b.x, b.y, b.z);
      };
      pushSeg(o, c0); pushSeg(o, c1); pushSeg(o, c2); pushSeg(o, c3);
      pushSeg(c0, c1); pushSeg(c1, c2); pushSeg(c2, c3); pushSeg(c3, c0);

      // Translucent footprint quad on hit plane (offset +0.012 m along wall normal to avoid z-fighting)
      if (fp.valid) {
        const n = fp.hitWallFrame ? fp.optics.basis.normal : fp.optics.basis.normal;
        const eps = -0.012;
        const off = (pt: { x: number; y: number; z: number }) => [pt.x + n.x * eps, pt.y + n.y * eps, pt.z + n.z * eps];
        const p0 = off(c0), p1 = off(c1), p2 = off(c2), p3 = off(c3);
        footprintVerts.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
      }
    }

    // Two-projector blend overlap polygons (triangulated convex fans, offset +0.02 m in front of footprint)
    for (const ov of overlaps) {
      const poly = ov.overlapWorldPoly;
      if (poly.length < 3) continue;
      for (let k = 1; k < poly.length - 1; k++) {
        overlapVerts.push(
          poly[0].x, poly[0].y, poly[0].z,
          poly[k].x, poly[k].y, poly[k].z,
          poly[k + 1].x, poly[k + 1].y, poly[k + 1].z,
        );
      }
    }

    if (linePositions.length) {
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
      const lineMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.78 });
      const lines = new THREE.LineSegments(lineGeo, lineMat);
      lines.name = 'Projector frustum lines';
      this.group.add(lines);
    }
    if (footprintVerts.length) {
      const fpGeo = new THREE.BufferGeometry();
      fpGeo.setAttribute('position', new THREE.Float32BufferAttribute(footprintVerts, 3));
      const fpMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const fpMesh = new THREE.Mesh(fpGeo, fpMat);
      fpMesh.name = 'Projector footprints';
      this.group.add(fpMesh);
    }
    if (overlapVerts.length) {
      const ovGeo = new THREE.BufferGeometry();
      ovGeo.setAttribute('position', new THREE.Float32BufferAttribute(overlapVerts, 3));
      const ovMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      const ovMesh = new THREE.Mesh(ovGeo, ovMat);
      ovMesh.name = 'Projector blend overlaps';
      this.group.add(ovMesh);
    }

    return this.snapshot;
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible && this.snapshot.projectorCount > 0;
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
      if (mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!seenMat.has(m)) {
            seenMat.add(m);
            m.dispose();
          }
        }
      }
    });
    this.group.clear();
  }

  dispose(): void {
    this.clearMeshes();
    this.group.parent?.remove(this.group);
    this.snapshot = { projectorCount: 0, overlapCount: 0, footprints: [], overlaps: [] };
  }
}
