import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { VenueArchitecture, VenueSeatingMaterialStyle, VenueWallMaterial } from '../types/venueTypes';
import { resolveSeatingBlock, resolveVenueWall } from '../data/venueArchitecture';
import { withExportRole } from './exportRole';
import { evaluateArchitecturalAo } from './venueGrounding';

const WALL_MATERIAL_SPECS: Readonly<Record<VenueWallMaterial, { color: number; roughness: number; metalness: number }>> = {
  plaster: { color: 0x342f32, roughness: 0.90, metalness: 0.04 },
  concrete: { color: 0x424750, roughness: 0.86, metalness: 0.06 },
  acoustic: { color: 0x242934, roughness: 0.95, metalness: 0.02 },
  dark: { color: 0x1a1c22, roughness: 0.92, metalness: 0.05 },
  wood: { color: 0x5c402a, roughness: 0.78, metalness: 0.05 },
};

/**
 * Sprint 88 seating palettes (`stageDetail.ts:894`, `geometryBuilders.ts:1489,1803`) tinted with
 * `evaluateArchitecturalAo` into static vertex colors (`userData.staticVenueColors = true`).
 */
const SPRINT_88_SEAT_SPECS: Readonly<Record<VenueSeatingMaterialStyle, {
  name: string;
  roughness: number;
  riserColor: number;
  tints: readonly number[];
}>> = {
  arena: {
    name: 'Arena seats',
    roughness: 0.85,
    riserColor: 0x242932,
    tints: [0x70849d, 0x78899e, 0x657c96, 0x7a879b, 0x6a839b],
  },
  theatre: {
    name: 'Theatre seats',
    roughness: 0.90,
    riserColor: 0x241c1e,
    tints: [0x562028, 0x4b1a21, 0x521d25, 0x47181f, 0x4e1c23],
  },
  club: {
    name: 'Club seats',
    roughness: 0.88,
    riserColor: 0x1e2128,
    tints: [0x343a46, 0x2d333d, 0x383f4c, 0x2a2f39, 0x313742],
  },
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
): THREE.BufferGeometry | null {
  if (width <= 1e-4 || height <= 1e-4 || depth <= 1e-4) return null;
  const box = new THREE.BoxGeometry(width, height, depth);
  if (Math.abs(yawRad) > 1e-6) box.rotateY(yawRad);
  box.translate(cx, cy, cz);
  target.push(box);
  return box;
}

function tintGeometryWithSprint88Ao(
  geometry: THREE.BufferGeometry,
  baseHex: number,
  aoBounds: { minX: number; maxX: number; floorY: number; ceilingY: number; minZ: number; maxZ: number },
): void {
  const pos = geometry.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const tint = new THREE.Color(baseHex);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const ao = evaluateArchitecturalAo(pos.getX(i), pos.getY(i), pos.getZ(i), aoBounds);
    c.copy(tint).multiplyScalar(ao);
    c.toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

export interface VenueShellBuildOptions {
  /** Tighten seating geometry budget for Quest 3S XR (`<= 16,000` seat tris). */
  readonly xr?: boolean;
}

/**
 * Build merged, low-draw-call 3D geometry for Venue V4 authored shell (walls with openings,
 * subtle door/opening jamb frames, ceiling) and authored seating blocks (stepped risers,
 * merged-run seats using Sprint 88 materials & architectural AO, and wheelchair bays).
 * Parented under `venueRoot` so ortho hiding, FOH framing exclusion, and GLB export stay consistent.
 */
export function buildAuthoredVenueShellGroup(
  venue: VenueArchitecture,
  options?: VenueShellBuildOptions,
): THREE.Group | null {
  const shell = venue.shell;
  const seating = venue.seating;
  const walls = shell?.walls ?? [];
  const ceiling = shell?.ceiling;
  const blocks = seating?.blocks ?? [];
  if (!walls.length && !ceiling && !blocks.length) return null;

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
    const yawRad = Math.atan2(-resolved.uz, resolved.ux);

    for (const box of resolved.solidBoxes) {
      const sMid = (box.s0 + box.s1) * 0.5;
      const cx = resolved.x1 + resolved.ux * sMid;
      const cz = resolved.z1 + resolved.uz * sMid;
      const cy = (box.y0 + box.y1) * 0.5;
      addOrientedBox(list, box.s1 - box.s0, box.y1 - box.y0, resolved.thickness, cx, cy, cz, yawRad);
    }

    const frameDepth = resolved.thickness + 0.03;
    for (const op of resolved.openings) {
      const sillY = resolved.baseY + (op.sillM ?? 0);
      const topY = sillY + op.heightM;
      const sStart = op.startOffsetM;
      const sEnd = op.startOffsetM + op.widthM;
      const sMid = (sStart + sEnd) * 0.5;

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
      const mesh = withExportRole(new THREE.Mesh(plane, mat), 'stage');
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set((ceiling.minX + ceiling.maxX) * 0.5, ceiling.heightM, (ceiling.minZ + ceiling.maxZ) * 0.5);
      mesh.name = 'Authored venue ceiling';
      mesh.userData.venueShellPart = 'ceiling';
      group.add(mesh);
    }
  }

  // Authored seating blocks: stepped risers, merged-run Sprint 88 seats, and accessible wheelchair bays.
  if (blocks.length) {
    const seatsByStyle = new Map<VenueSeatingMaterialStyle, THREE.BufferGeometry[]>();
    const risersByStyle = new Map<VenueSeatingMaterialStyle, THREE.BufferGeometry[]>();
    const wheelchairGeos: THREE.BufferGeometry[] = [];

    const resolvedEntries = blocks.map((raw) => ({ raw, resolved: resolveSeatingBlock(raw) }));
    const TRIS_PER_BOX = 12;
    // Unified 16k seat-triangle cap protects both xr-show and main-app WebXR (webXrLease) without rebuilding on XR entry.
    const maxSeatTris = options?.xr === false ? 24_000 : 16_000;
    const totalRuns = resolvedEntries.reduce((sum, e) => sum + e.resolved.seatRuns.length, 0);
    // Helper: split a block's seat runs per row across vertical aisles and wheelchair bays (coalescing only removed-seat micro-gaps).
    const rowSegmentsFor = (entry: typeof resolvedEntries[number]) => {
      const { raw, resolved } = entry;
      const verticalAisles = (raw.aisles ?? []).filter((a) => a.kind === 'vertical').map((a) => a.afterIndex);
      const segments: Array<{ row: number; minX: number; maxX: number; worldY: number; localCenterZ: number }> = [];
      const byRow = new Map<number, typeof resolved.seatRuns[number][]>();
      for (const run of resolved.seatRuns) {
        const list = byRow.get(run.row);
        if (list) list.push(run);
        else byRow.set(run.row, [run]);
      }
      for (const [row, runs] of byRow) {
        runs.sort((a, b) => a.startSeat - b.startSeat);
        const wcGaps = resolved.wheelchairSpots.filter((w) => row >= w.row && row < w.row + w.spanRows);
        let cur: { row: number; endSeat: number; minX: number; maxX: number; worldY: number; localCenterZ: number } | null = null;
        for (const run of runs) {
          const crossesWheelchair = cur !== null && wcGaps.some((w) => w.seat > cur!.endSeat && w.seat < run.startSeat);
          const crossesAisle = cur !== null && verticalAisles.some((idx) => idx >= cur!.endSeat && idx < run.startSeat);
          if (!cur || crossesWheelchair || crossesAisle) {
            cur = { row, endSeat: run.endSeat, minX: run.localMinX, maxX: run.localMaxX, worldY: run.worldY, localCenterZ: run.localCenterZ };
            segments.push(cur);
          } else {
            cur.endSeat = run.endSeat;
            cur.maxX = Math.max(cur.maxX, run.localMaxX);
          }
        }
      }
      return segments;
    };
    type SeatDetailMode = 'full' | 'compact' | 'row-bank' | 'block-bank';
    let seatDetail: SeatDetailMode = 'full';
    const cachedSegments = new Map<string, ReturnType<typeof rowSegmentsFor>>();
    if (totalRuns * 2 * TRIS_PER_BOX > maxSeatTris) {
      if (totalRuns * TRIS_PER_BOX <= maxSeatTris) {
        seatDetail = 'compact';
      } else {
        let totalSegments = 0;
        for (const entry of resolvedEntries) {
          const segs = rowSegmentsFor(entry);
          cachedSegments.set(entry.resolved.id, segs);
          totalSegments += segs.length;
        }
        seatDetail = totalSegments * TRIS_PER_BOX <= maxSeatTris ? 'row-bank' : 'block-bank';
      }
    }

    for (const { resolved } of resolvedEntries) {
      const style = resolved.materialStyle;
      const spec = SPRINT_88_SEAT_SPECS[style];
      const seatList = seatsByStyle.get(style) ?? [];
      if (!seatsByStyle.has(style)) seatsByStyle.set(style, seatList);
      const riserList = risersByStyle.get(style) ?? [];
      if (!risersByStyle.has(style)) risersByStyle.set(style, riserList);

      const yawRad = (resolved.yawDeg * Math.PI) / 180;
      const toWorld = (lx: number, ly: number, lz: number) => ({
        x: resolved.origin.x + lx * resolved.cosYaw + lz * resolved.sinYaw,
        y: ly,
        z: resolved.origin.z - lx * resolved.sinYaw + lz * resolved.cosYaw,
      });

      // Block AO bounds in world coordinates for Sprint 88 architectural occlusion.
      const halfW = resolved.totalWidthM * 0.5;
      const corners = [
        toWorld(-halfW, 0, 0),
        toWorld(halfW, 0, 0),
        toWorld(-halfW, 0, resolved.totalDepthM),
        toWorld(halfW, 0, resolved.totalDepthM),
      ];
      const blockMinX = Math.min(...corners.map((c) => c.x));
      const blockMaxX = Math.max(...corners.map((c) => c.x));
      const blockMinZ = Math.min(...corners.map((c) => c.z));
      const blockMaxZ = Math.max(...corners.map((c) => c.z));
      const ceilY = Math.max(resolved.maxTierY + 6, ceiling?.heightM ?? 14);

      // 1. Solid stepped risers for every raised row & cross-aisle landing.
      for (const tier of resolved.tiers) {
        if (tier.topY <= 1e-4) continue;
        const midX = (tier.minX + tier.maxX) * 0.5;
        const midZ = (tier.minZ + tier.maxZ) * 0.5;
        const wp = toWorld(midX, tier.topY * 0.5, midZ);
        addOrientedBox(riserList, tier.maxX - tier.minX, tier.topY, tier.maxZ - tier.minZ, wp.x, wp.y, wp.z, yawRad);
      }

      // 2. Merged contiguous seat runs with Sprint 88 vertex AO, bounded by `maxSeatTris`.
      if (seatDetail === 'full' || seatDetail === 'compact') {
        for (const run of resolved.seatRuns) {
          const spanW = Math.max(0.28, (run.localMaxX - run.localMinX) - 0.05);
          const midX = (run.localMinX + run.localMaxX) * 0.5;
          const tintHex = spec.tints[(run.row - 1) % spec.tints.length];
          const aoBounds = { minX: blockMinX, maxX: blockMaxX, floorY: run.worldY, ceilingY: ceilY, minZ: blockMinZ, maxZ: blockMaxZ };

          if (seatDetail === 'full') {
            const cushionPos = toWorld(midX, run.worldY + 0.42, run.localCenterZ);
            const cushion = addOrientedBox(seatList, spanW, 0.10, 0.44, cushionPos.x, cushionPos.y, cushionPos.z, yawRad);
            if (cushion) tintGeometryWithSprint88Ao(cushion, tintHex, aoBounds);

            const backPos = toWorld(midX, run.worldY + 0.72, run.localCenterZ + 0.24);
            const backrest = addOrientedBox(seatList, spanW, 0.56, 0.08, backPos.x, backPos.y, backPos.z, yawRad);
            if (backrest) tintGeometryWithSprint88Ao(backrest, tintHex, aoBounds);
          } else {
            const seatPos = toWorld(midX, run.worldY + 0.52, run.localCenterZ + 0.04);
            const seatBox = addOrientedBox(seatList, spanW, 0.68, 0.48, seatPos.x, seatPos.y, seatPos.z, yawRad);
            if (seatBox) tintGeometryWithSprint88Ao(seatBox, tintHex, aoBounds);
          }
        }
      } else if (seatDetail === 'row-bank') {
        // Coalesce removed-seat micro-gaps while keeping aisles and wheelchair bays open.
        for (const bank of cachedSegments.get(resolved.id) ?? []) {
          const spanW = Math.max(0.28, (bank.maxX - bank.minX) - 0.05);
          const midX = (bank.minX + bank.maxX) * 0.5;
          const tintHex = spec.tints[(bank.row - 1) % spec.tints.length];
          const aoBounds = { minX: blockMinX, maxX: blockMaxX, floorY: bank.worldY, ceilingY: ceilY, minZ: blockMinZ, maxZ: blockMaxZ };
          const seatPos = toWorld(midX, bank.worldY + 0.52, bank.localCenterZ + 0.04);
          const seatBox = addOrientedBox(seatList, spanW, 0.68, 0.48, seatPos.x, seatPos.y, seatPos.z, yawRad);
          if (seatBox) tintGeometryWithSprint88Ao(seatBox, tintHex, aoBounds);
        }
      } else if (resolved.seatRuns.length) {
        // Extreme 24-block x 80-row fallback: one seat volume per block so XR always stays <= 16k seat tris.
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const run of resolved.seatRuns) {
          if (run.localMinX < minX) minX = run.localMinX;
          if (run.localMaxX > maxX) maxX = run.localMaxX;
          if (run.localCenterZ - 0.22 < minZ) minZ = run.localCenterZ - 0.22;
          if (run.localCenterZ + 0.28 > maxZ) maxZ = run.localCenterZ + 0.28;
          if (run.worldY < minY) minY = run.worldY;
          if (run.worldY + 0.86 > maxY) maxY = run.worldY + 0.86;
        }
        const aoBounds = { minX: blockMinX, maxX: blockMaxX, floorY: minY, ceilingY: ceilY, minZ: blockMinZ, maxZ: blockMaxZ };
        const pos = toWorld((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
        const box = addOrientedBox(seatList, Math.max(0.28, maxX - minX), Math.max(0.4, maxY - minY), Math.max(0.4, maxZ - minZ), pos.x, pos.y, pos.z, yawRad);
        if (box) tintGeometryWithSprint88Ao(box, spec.tints[0], aoBounds);
      }

      // 3. Accessible wheelchair bays (flat deck marker + low front boundary bar).
      for (const wc of resolved.wheelchairSpots) {
        const w = Math.max(0.5, wc.localMaxX - wc.localMinX - 0.04);
        const d = Math.max(0.5, wc.localMaxZ - wc.localMinZ - 0.04);
        const midX = (wc.localMinX + wc.localMaxX) * 0.5;
        const midZ = (wc.localMinZ + wc.localMaxZ) * 0.5;
        const padPos = toWorld(midX, wc.worldY + 0.025, midZ);
        addOrientedBox(wheelchairGeos, w, 0.05, d, padPos.x, padPos.y, padPos.z, yawRad);
        const railPos = toWorld(midX, wc.worldY + 0.09, wc.localMinZ + 0.05);
        addOrientedBox(wheelchairGeos, w, 0.08, 0.05, railPos.x, railPos.y, railPos.z, yawRad);
      }
    }

    for (const [style, geos] of risersByStyle) {
      if (!geos.length) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const spec = SPRINT_88_SEAT_SPECS[style];
      const riserMat = new THREE.MeshStandardMaterial({
        name: `Authored seating risers (${style})`,
        color: spec.riserColor,
        roughness: 0.95,
      });
      const mesh = withExportRole(new THREE.Mesh(merged, riserMat), 'stage');
      mesh.name = `Authored seating risers (${style})`;
      mesh.userData.venueShellPart = 'seating-risers';
      group.add(mesh);
    }

    for (const [style, geos] of seatsByStyle) {
      if (!geos.length) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const spec = SPRINT_88_SEAT_SPECS[style];
      const seatMat = new THREE.MeshStandardMaterial({
        name: spec.name,
        color: 0xffffff,
        roughness: spec.roughness,
        vertexColors: true,
      });
      seatMat.userData.staticVenueColors = true;
      const mesh = withExportRole(new THREE.Mesh(merged, seatMat), 'stage');
      mesh.name = `Authored seats (${style})`;
      mesh.userData.venueShellPart = 'seating-seats';
      group.add(mesh);
    }

    if (wheelchairGeos.length) {
      const mergedWc = mergeGeometries(wheelchairGeos, false);
      for (const g of wheelchairGeos) g.dispose();
      if (mergedWc) {
        const wcMat = new THREE.MeshStandardMaterial({
          name: 'Accessible seating spots',
          color: 0x2c6e9b,
          roughness: 0.72,
          metalness: 0.08,
        });
        const mesh = withExportRole(new THREE.Mesh(mergedWc, wcMat), 'stage');
        mesh.name = 'Authored wheelchair spots';
        mesh.userData.venueShellPart = 'seating-wheelchair';
        group.add(mesh);
      }
    }
  }

  return group.children.length > 0 ? group : null;
}
