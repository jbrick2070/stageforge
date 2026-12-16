import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { VenueArchitecture, VenueWallMaterial } from '../types/venueTypes';
import { resolveVenueWall } from '../data/venueArchitecture';
import { withExportRole } from './exportRole';

const WALL_MATERIAL_SPECS: Readonly<Record<VenueWallMaterial, { color: number; roughness: number; metalness: number }>> = {
  plaster: { color: 0x342f32, roughness: 0.90, metalness: 0.04 },
  concrete: { color: 0x424750, roughness: 0.86, metalness: 0.06 },
  acoustic: { color: 0x242934, roughness: 0.95, metalness: 0.02 },
  dark: { color: 0x1a1c22, roughness: 0.92, metalness: 0.05 },
  wood: { color: 0x5c402a, roughness: 0.78, metalness: 0.05 },
};

function createMaterial(kind: VenueWallMaterial): THREE.MeshStandardMaterial {
  const spec = WALL_MATERIAL_SPECS[kind] ?? WALL_MATERIAL_SPECS.plaster;
  return new THREE.MeshStandardMaterial({
    name: `Venue shell ${kind}`,
    color: spec.color,
    roughness: spec.roughness,
    metalness: spec.metalness,
  });
}

function addOrientedBox(
  target: THREE.BufferGeometry[],
  width: number,
  height: number,
  depth: number,
  cx: number,
  cy: number,
  cz: number,
  yawRad: number,
): void {
  if (width <= 1e-4 || height <= 1e-4 || depth <= 1e-4) return;
  const box = new THREE.BoxGeometry(width, height, depth);
  if (Math.abs(yawRad) > 1e-6) box.rotateY(yawRad);
  box.translate(cx, cy, cz);
  target.push(box);
}

/**
 * Build merged, low-draw-call 3D geometry for Venue V4 authored shell (walls with openings,
 * subtle door/opening jamb frames, and ceiling). Merged by material to stay <= 7 draw calls
 * total (within Quest 3S XR budgets) and parented under `venueRoot`.
 */
export function buildAuthoredVenueShellGroup(venue: VenueArchitecture): THREE.Group | null {
  const shell = venue.shell;
  if (!shell) return null;
  const walls = shell.walls ?? [];
  const ceiling = shell.ceiling;
  if (!walls.length && !ceiling) return null;

  const group = new THREE.Group();
  group.name = 'Authored Venue Shell';
  group.userData.kind = 'authoredVenueShell';

  const byMaterial = new Map<VenueWallMaterial, THREE.BufferGeometry[]>();
  const frameGeos: THREE.BufferGeometry[] = [];
  const FRAME_BAR = 0.045;

  for (let i = 0; i < walls.length; i++) {
    const resolved = resolveVenueWall(walls[i], i);
    const list = byMaterial.get(resolved.material) ?? [];
    if (!byMaterial.has(resolved.material)) byMaterial.set(resolved.material, list);
    // Align local +X along (ux, uz) and local +Z along (-uz, ux) = (nx, nz): rotateY(atan2(-uz, ux)).
    const yawRad = Math.atan2(-resolved.uz, resolved.ux);

    for (const box of resolved.solidBoxes) {
      const sMid = (box.s0 + box.s1) * 0.5;
      const cx = resolved.x1 + resolved.ux * sMid;
      const cz = resolved.z1 + resolved.uz * sMid;
      const cy = (box.y0 + box.y1) * 0.5;
      addOrientedBox(list, box.s1 - box.s0, box.y1 - box.y0, resolved.thickness, cx, cy, cz, yawRad);
    }

    // Subtle jamb & head trim around each opening so doors read cleanly in 3D without narrowing the ray opening.
    const frameDepth = resolved.thickness + 0.03;
    for (const op of resolved.openings) {
      const sillY = resolved.baseY + (op.sillM ?? 0);
      const topY = sillY + op.heightM;
      const sStart = op.startOffsetM;
      const sEnd = op.startOffsetM + op.widthM;
      const sMid = (sStart + sEnd) * 0.5;

      // Left & right jambs
      for (const sPos of [sStart + FRAME_BAR * 0.5, sEnd - FRAME_BAR * 0.5]) {
        addOrientedBox(
          frameGeos,
          FRAME_BAR,
          op.heightM,
          frameDepth,
          resolved.x1 + resolved.ux * sPos,
          (sillY + topY) * 0.5,
          resolved.z1 + resolved.uz * sPos,
          yawRad,
        );
      }
      // Head lintel
      addOrientedBox(
        frameGeos,
        op.widthM,
        FRAME_BAR,
        frameDepth,
        resolved.x1 + resolved.ux * sMid,
        topY - FRAME_BAR * 0.5,
        resolved.z1 + resolved.uz * sMid,
        yawRad,
      );
      // Bottom sill bar when raised off wall base (e.g. window/pass-through opening)
      if ((op.sillM ?? 0) > 0.02) {
        addOrientedBox(
          frameGeos,
          op.widthM,
          FRAME_BAR,
          frameDepth,
          resolved.x1 + resolved.ux * sMid,
          sillY + FRAME_BAR * 0.5,
          resolved.z1 + resolved.uz * sMid,
          yawRad,
        );
      }
    }
  }

  const materialCache = new Map<VenueWallMaterial, THREE.MeshStandardMaterial>();
  const materialFor = (kind: VenueWallMaterial) => {
    let mat = materialCache.get(kind);
    if (!mat) {
      mat = createMaterial(kind);
      materialCache.set(kind, mat);
    }
    return mat;
  };

  for (const [kind, geos] of byMaterial) {
    if (!geos.length) continue;
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) continue;
    const mesh = withExportRole(new THREE.Mesh(merged, materialFor(kind)), 'stage');
    mesh.name = `Authored venue walls (${kind})`;
    mesh.userData.venueShellPart = 'walls';
    group.add(mesh);
  }

  if (frameGeos.length) {
    const mergedFrames = mergeGeometries(frameGeos, false);
    for (const g of frameGeos) g.dispose();
    if (mergedFrames) {
      const frameMat = new THREE.MeshStandardMaterial({
        name: 'Venue opening frames',
        color: 0x1b2028,
        roughness: 0.55,
        metalness: 0.45,
      });
      const mesh = withExportRole(new THREE.Mesh(mergedFrames, frameMat), 'stage');
      mesh.name = 'Authored venue opening frames';
      mesh.userData.venueShellPart = 'frames';
      group.add(mesh);
    }
  }

  if (ceiling) {
    const spanX = ceiling.maxX - ceiling.minX;
    const spanZ = ceiling.maxZ - ceiling.minZ;
    if (spanX > 1e-3 && spanZ > 1e-3) {
      const mat = materialFor(ceiling.material ?? 'dark');
      const plane = new THREE.PlaneGeometry(spanX, spanZ);
      // Single-sided downward normal (-Y): visible from inside room & XR, unobstructed from Overhead above.
      const mesh = withExportRole(new THREE.Mesh(plane, mat), 'stage');
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set((ceiling.minX + ceiling.maxX) * 0.5, ceiling.heightM, (ceiling.minZ + ceiling.maxZ) * 0.5);
      mesh.name = 'Authored venue ceiling';
      mesh.userData.venueShellPart = 'ceiling';
      group.add(mesh);
    }
  }

  return group.children.length > 0 ? group : null;
}
