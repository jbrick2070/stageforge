import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { RigConfig } from '../types/show';
import type { VenueArchitecture, VenueSeatingMaterialStyle, VenueWallMaterial } from '../types/venueTypes';
import { resolveSeatingBlock, resolveVenueWall } from '../data/venueArchitecture';
import {
  evaluateVenueAccessAndDrapes,
  resolveVenueDrapes,
  type ResolvedVenueDrape,
} from '../data/venueAccessDrapes';
import {
  appendStairFlight,
  appendStraightRamp,
  makeWorldAccessFrame,
  Stock,
} from './deckAccessGeometry';
import { withExportRole } from './exportRole';
import { attachVenuePbrAsync, scaleBoxUvs, type SharedMaterials } from './geometryBuilders';
import type { VenuePbrMaterialId } from './venuePbrTextures';
import {
  buildPleatedVelvetGeometry,
  createPleatedVelvetMaterial,
  getSharedVelvetWeaveTexture,
} from './scenicFabrics';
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

const WALL_PBR_BINDINGS: Readonly<Record<VenueWallMaterial, {
  readonly id: VenuePbrMaterialId;
  readonly tileMeters: number;
  readonly colorHex: number;
  readonly normalScale: number;
}>> = {
  plaster: { id: 'fox-plaster', tileMeters: 3.2, colorHex: 0xd8cec2, normalScale: 0.72 },
  concrete: { id: 'industrial-concrete', tileMeters: 4.0, colorHex: 0x9aa2ae, normalScale: 0.58 },
  acoustic: { id: 'acoustic-panel', tileMeters: 2.0, colorHex: 0xa0a8b8, normalScale: 0.78 },
  dark: { id: 'russell-brick', tileMeters: 2.6, colorHex: 0x525660, normalScale: 0.70 },
  wood: { id: 'club-wood', tileMeters: 2.4, colorHex: 0xd4c2b2, normalScale: 0.50 },
};

function createMaterial(kind: VenueWallMaterial, xr: boolean, skipPbr: boolean): THREE.MeshStandardMaterial {
  const spec = WALL_MATERIAL_SPECS[kind] ?? WALL_MATERIAL_SPECS.plaster;
  const mat = new THREE.MeshStandardMaterial({
    name: `Venue shell ${kind}`,
    color: spec.color,
    roughness: spec.roughness,
    metalness: spec.metalness,
  });
  const pbr = WALL_PBR_BINDINGS[kind];
  if (!skipPbr && pbr) {
    attachVenuePbrAsync(
      mat,
      pbr.id,
      xr
        ? { colorHex: pbr.colorHex, albedoOnly: true, anisotropy: 1 }
        : { colorHex: pbr.colorHex, normalScale: pbr.normalScale, aoMapIntensity: 0.55, roughness: 1.0 },
    );
  }
  return mat;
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
  tileSizeM = 0,
): THREE.BufferGeometry | null {
  if (width <= 1e-4 || height <= 1e-4 || depth <= 1e-4) return null;
  const box = scaleBoxUvs(new THREE.BoxGeometry(width, height, depth), tileSizeM);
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
  /** Tighten seating & drape geometry budgets for Quest 3S XR (`<= 16,000` seat tris, `<= 6,000` drape tris). */
  readonly xr?: boolean;
  /** Active rig needed to resolve deck-anchored stairs & ramps. */
  readonly rig?: RigConfig;
  /** Shared rig materials reused for authored stairs & ramps so draw calls & GLB stay cohesive. */
  readonly mats?: SharedMaterials;
}

type DrapeMaterialBucket = 'velvet' | 'commando' | 'cyclorama' | 'scrim_cotton' | 'scrim_silver';

function buildDrapeGeometry(drape: ResolvedVenueDrape, maxTrisForDrape: number): THREE.BufferGeometry {
  const dx = drape.source.x2 - drape.source.x1;
  const dz = drape.source.z2 - drape.source.z1;
  const len = Math.max(0.1, Math.hypot(dx, dz));
  const ux = dx / len;
  const uz = dz / len;
  const nx = -uz;
  const nz = ux;
  const yawRad = Math.atan2(-uz, ux);
  const centerX = (drape.source.x1 + drape.source.x2) * 0.5;
  const centerZ = (drape.source.z1 + drape.source.z2) * 0.5;
  const centerY = drape.bottomY + drape.heightM * 0.5;

  const isPleated = drape.fullness > 1.05 && drape.fabric !== 'cyclorama';
  const foldDepth = isPleated ? Math.min(0.14, 0.045 + (drape.fullness - 1) * 0.06) : 0;

  let geo: THREE.BufferGeometry;
  if (drape.curveDepthM > 0.02) {
    // Curved backdrop or cyclorama along the exact quadratic Bezier used in sightlines & 2D plan.
    const maxSegX = Math.max(4, Math.min(32, Math.floor(maxTrisForDrape / 4)));
    const segX = Math.max(4, Math.min(maxSegX, Math.round(len * 2.5)));
    const segY = 2;
    geo = new THREE.PlaneGeometry(len, drape.heightM, segX, segY);
    const pos = geo.getAttribute('position');
    const midX = centerX - nx * drape.curveDepthM;
    const midZ = centerZ - nz * drape.curveDepthM;
    const folds = isPleated ? Math.max(4, Math.floor(segX / 2)) : 0;
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const ly = pos.getY(i);
      const t = lx / len + 0.5; // 0 .. 1
      const mt = 1 - t;
      const bx = mt * mt * drape.source.x1 + 2 * mt * t * midX + t * t * drape.source.x2;
      const bz = mt * mt * drape.source.z1 + 2 * mt * t * midZ + t * t * drape.source.z2;
      const pleat = folds > 0 ? Math.sin(t * Math.PI * 2 * folds) * foldDepth * 0.5 : 0;
      pos.setXYZ(i, bx + nx * pleat, centerY + ly, bz + nz * pleat);
    }
    geo.computeVertexNormals();
  } else if (isPleated) {
    const desiredFolds = Math.max(4, Math.min(48, Math.round(len * (1.8 + (drape.fullness - 1) * 2.2))));
    // Reuse Sprint 88 `buildPleatedVelvetGeometry` whenever per-drape triangle budget fits >= 16 folds (256 tris).
    if (maxTrisForDrape >= 256) {
      const budgetFolds = Math.max(16, Math.min(48, Math.floor(maxTrisForDrape / 16)));
      const folds = Math.min(desiredFolds, budgetFolds);
      geo = buildPleatedVelvetGeometry(len, drape.heightM, Math.max(16, folds), foldDepth);
    } else {
      const budgetSegX = Math.max(4, Math.min(32, Math.floor(maxTrisForDrape / 4)));
      const folds = Math.max(2, Math.min(desiredFolds, Math.floor(budgetSegX / 2)));
      geo = new THREE.PlaneGeometry(len, drape.heightM, folds * 2, 2);
      const pos = geo.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const u = pos.getX(i) / len + 0.5;
        pos.setZ(i, Math.sin(u * Math.PI * 2 * folds) * foldDepth * 0.5);
      }
      geo.computeVertexNormals();
    }
    if (Math.abs(yawRad) > 1e-6) geo.rotateY(yawRad);
    geo.translate(centerX, centerY, centerZ);
  } else {
    geo = new THREE.PlaneGeometry(len, drape.heightM, 2, 2);
    if (Math.abs(yawRad) > 1e-6) geo.rotateY(yawRad);
    geo.translate(centerX, centerY, centerZ);
  }

  // Bake per-drape color + subtle fold/vertical shading into static vertex colors so all drapes in a fabric family merge to 1 draw.
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  const base = new THREE.Color(drape.color);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const vNorm = Math.max(0, Math.min(1, (pos.getY(i) - drape.bottomY) / Math.max(0.1, drape.heightM)));
    const facingShade = isPleated
      ? 0.72 + 0.28 * Math.abs(norm.getX(i) * nx + norm.getZ(i) * nz)
      : 1.0;
    const verticalShade = 0.88 + 0.12 * vNorm;
    c.copy(base).multiplyScalar(facingShade * verticalShade);
    c.toArray(colors, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function createDrapeBucketMaterial(bucket: DrapeMaterialBucket, xr: boolean, skipPbr: boolean): THREE.Material {
  if (bucket === 'velvet') {
    if (!xr) {
      const mat = createPleatedVelvetMaterial(0xffffff, 0x3b3a3c, getSharedVelvetWeaveTexture());
      mat.name = 'Authored drapes (velvet)';
      mat.vertexColors = true;
      mat.userData.staticVenueColors = true;
      return mat;
    }
    const mat = new THREE.MeshStandardMaterial({
      name: 'Authored drapes (velvet)',
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0,
      side: THREE.DoubleSide,
      vertexColors: true,
    });
    mat.userData.staticVenueColors = true;
    return mat;
  }
  if (bucket === 'commando') {
    const mat = new THREE.MeshStandardMaterial({
      name: 'Authored drapes (commando)',
      color: 0xffffff,
      roughness: 0.96,
      metalness: 0,
      side: THREE.DoubleSide,
      vertexColors: true,
    });
    mat.userData.staticVenueColors = true;
    if (!xr && !skipPbr) {
      attachVenuePbrAsync(mat, 'fox-velvet', { detailOnly: true, normalScale: 0.36, aoMapIntensity: 0.45, roughness: 1.0 });
    }
    return mat;
  }
  if (bucket === 'cyclorama') {
    const mat = new THREE.MeshStandardMaterial({
      name: 'Authored drapes (cyclorama)',
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0,
      side: THREE.DoubleSide,
      vertexColors: true,
    });
    mat.userData.staticVenueColors = true;
    if (!xr && !skipPbr) {
      attachVenuePbrAsync(mat, 'stage-muslin', { detailOnly: true, normalScale: 0.28, aoMapIntensity: 0.32, roughness: 1.0 });
    }
    return mat;
  }
  if (bucket === 'scrim_silver') {
    // Export-safe standard transparent material (NEVER createTheatricalScrim ShaderMaterial!).
    const mat = new THREE.MeshStandardMaterial({
      name: 'Authored drapes (silver gauze)',
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.22,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexColors: true,
    });
    mat.userData.staticVenueColors = true;
    return mat;
  }
  const mat = new THREE.MeshStandardMaterial({
    name: 'Authored drapes (scrim)',
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0.04,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexColors: true,
  });
  mat.userData.staticVenueColors = true;
  return mat;
}

/**
 * Build merged, low-draw-call 3D geometry for Venue V4 authored shell & seating AND
 * Venue V5 authored stairs, straight ramps, and soft-goods drapes (single render owner
 * visible in Desktop, WebXR, Standalone XR, and GLB export).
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
  const stairsInput = venue.stairs ?? [];
  const rampsInput = venue.ramps ?? [];
  const drapesInput = venue.drapes ?? [];
  if (!walls.length && !ceiling && !blocks.length && !stairsInput.length && !rampsInput.length && !drapesInput.length) {
    return null;
  }

  const group = new THREE.Group();
  group.name = 'Authored Venue Shell';
  group.userData.kind = 'authoredVenueShell';
  group.userData.builtForXr = Boolean(options?.xr);

  const byMaterial = new Map<VenueWallMaterial, THREE.BufferGeometry[]>();
  const frameGeos: THREE.BufferGeometry[] = [];
  const FRAME_BAR = 0.045;

  for (let i = 0; i < walls.length; i++) {
    const resolved = resolveVenueWall(walls[i], i);
    const list = byMaterial.get(resolved.material) ?? [];
    if (!byMaterial.has(resolved.material)) byMaterial.set(resolved.material, list);
    const yawRad = Math.atan2(-resolved.uz, resolved.ux);

    const wallTileM = WALL_PBR_BINDINGS[resolved.material]?.tileMeters ?? 0;
    for (const box of resolved.solidBoxes) {
      const sMid = (box.s0 + box.s1) * 0.5;
      const cx = resolved.x1 + resolved.ux * sMid;
      const cz = resolved.z1 + resolved.uz * sMid;
      const cy = (box.y0 + box.y1) * 0.5;
      addOrientedBox(list, box.s1 - box.s0, box.y1 - box.y0, resolved.thickness, cx, cy, cz, yawRad, wallTileM);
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

  const shellXr = Boolean(options?.xr || (globalThis as { __sfWebXrActive?: number }).__sfWebXrActive);
  const skipPbr = !shellXr && (options?.mats
    ? options.mats.stageDeck?.userData?.renderTier === 'low'
    : (typeof window !== 'undefined' && window.innerWidth <= 640));
  const materialCache = new Map<VenueWallMaterial, THREE.MeshStandardMaterial>();
  const materialFor = (kind: VenueWallMaterial) => {
    let mat = materialCache.get(kind);
    if (!mat) {
      mat = createMaterial(kind, shellXr, skipPbr);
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
        addOrientedBox(riserList, tier.maxX - tier.minX, tier.topY, tier.maxZ - tier.minZ, wp.x, wp.y, wp.z, yawRad, 2.4);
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

  // Venue V5 authored stairs & straight ramps (shared `deckAccessGeometry.ts` emitter, single render owner!)
  if (options?.rig && (stairsInput.length > 0 || rampsInput.length > 0)) {
    const access = evaluateVenueAccessAndDrapes(options.rig, {
      format: 'stageforge-native-stage',
      version: 1,
      walls: [],
      screenEvents: [],
      venue,
    });
    const treadMat = options.mats?.darkSteel ?? new THREE.MeshStandardMaterial({
      name: 'Authored stair treads',
      color: 0x22262e,
      roughness: 0.78,
      metalness: 0.35,
    });
    const railMat = options.mats?.aluminumTruss ?? new THREE.MeshStandardMaterial({
      name: 'Authored access rails',
      color: 0xb8c0cc,
      roughness: 0.38,
      metalness: 0.82,
    });

    const xrAccessBudget = options?.xr === true;
    // Opus L1: cap total authored stair + ramp triangles in XR to <= 8,000 tris even for 32 tall stairs + 16 ramps.
    const estStairBars = access.stairs.reduce((sum, st) => sum + st.risers * 2 + 12, 0);
    const estRampBars = access.ramps.reduce((sum, rm) => sum + rm.segments.length * 14, 0);
    const simplifyAccessForXr = xrAccessBudget && (estStairBars + estRampBars) * 12 > 8_000;

    if (access.stairs.length > 0) {
      const stairTreads = new Stock();
      const stairStruct = new Stock();
      for (const st of access.stairs) {
        const { edge, transform } = makeWorldAccessFrame(st.topX, st.topZ, st.topY, st.bottomY, st.yawRad);
        if (simplifyAccessForXr) {
          // Low-poly XR fallback (<= 24 tris per stair): sloped flight volume + optional top landing.
          stairTreads.bar(edge, 0, st.topY - 0.08, 0, st.bottomY + 0.04, st.runM, st.widthM, 0.14, transform);
          if (st.topLandingM > 1e-4) {
            stairTreads.bar(edge, 0, st.topY - 0.045, -st.topLandingM, st.topY - 0.045, 0, st.widthM, 0.09, transform);
          }
        } else {
          appendStairFlight(stairTreads, stairStruct, {
            edge,
            center: 0,
            width: st.widthM,
            risers: st.risers,
            run: st.runM,
            treadDepth: st.treadDepthM,
            handrails: st.handrails,
            topLandingM: st.topLandingM,
            transform,
          });
        }
      }
      const mTreads = stairTreads.addTo(group, 'Authored stairs (treads)', treadMat, 'stage');
      if (mTreads) mTreads.userData.venueShellPart = 'stairs';
      const mStruct = stairStruct.addTo(group, 'Authored stairs (structure)', railMat, 'stage');
      if (mStruct) mStruct.userData.venueShellPart = 'stairs';
    }

    if (access.ramps.length > 0) {
      const rampDecks = new Stock();
      const rampStruct = new Stock();
      for (const rm of access.ramps) {
        if (simplifyAccessForXr) {
          const { edge, transform } = makeWorldAccessFrame(rm.topX, rm.topZ, rm.topY, rm.bottomY, rm.yawRad);
          for (const seg of rm.segments) {
            if (seg.v1 - seg.v0 <= 1e-4) continue;
            rampDecks.bar(edge, 0, seg.y0 - 0.045, seg.v0, seg.y1 - 0.045, seg.v1, rm.widthM, 0.09, transform);
          }
        } else {
          appendStraightRamp(rampDecks, rampStruct, {
            topX: rm.topX,
            topZ: rm.topZ,
            topY: rm.topY,
            bottomY: rm.bottomY,
            yawRad: rm.yawRad,
            width: rm.widthM,
            curbHeightM: rm.curbHeightM,
            handrails: rm.handrails,
            segments: rm.segments,
          });
        }
      }
      const mDecks = rampDecks.addTo(group, 'Authored ramps (decks)', treadMat, 'stage');
      if (mDecks) mDecks.userData.venueShellPart = 'ramps';
      const mStruct = rampStruct.addTo(group, 'Authored ramps (rails)', railMat, 'stage');
      if (mStruct) mStruct.userData.venueShellPart = 'ramps';
    }
  }

  // Venue V5 authored soft-goods drapes (export-safe pooled materials <= 5 draws, vertex-colored, triangle-capped)
  if (drapesInput.length > 0) {
    const resolvedDrapes = resolveVenueDrapes(venue);
    if (resolvedDrapes.length > 0) {
      const xr = options?.xr === true;
      const totalTriCap = xr ? 6_000 : 16_000;
      const perDrapeTriCap = Math.max(16, Math.floor(totalTriCap / resolvedDrapes.length));
      const buckets = new Map<DrapeMaterialBucket, THREE.BufferGeometry[]>();
      let xrTransparentScrims = 0;

      for (const dr of resolvedDrapes) {
        let bucket: DrapeMaterialBucket;
        if (dr.fabric === 'velvet') bucket = 'velvet';
        else if (dr.fabric === 'commando') bucket = 'commando';
        else if (dr.fabric === 'cyclorama') bucket = 'cyclorama';
        else if (dr.fabric === 'scrim_silver') {
          if (xr && xrTransparentScrims >= 2) bucket = 'commando';
          else {
            xrTransparentScrims++;
            bucket = 'scrim_silver';
          }
        } else {
          if (xr && xrTransparentScrims >= 2) bucket = 'commando';
          else {
            xrTransparentScrims++;
            bucket = 'scrim_cotton';
          }
        }
        const list = buckets.get(bucket) ?? [];
        if (!buckets.has(bucket)) buckets.set(bucket, list);
        list.push(buildDrapeGeometry(dr, perDrapeTriCap));
      }

      for (const [bucket, geos] of buckets) {
        if (!geos.length) continue;
        const merged = mergeGeometries(geos, false);
        for (const g of geos) g.dispose();
        if (!merged) continue;
        const mat = createDrapeBucketMaterial(bucket, xr, skipPbr);
        const mesh = withExportRole(new THREE.Mesh(merged, mat), 'stage');
        mesh.name = mat.name || `Authored drapes (${bucket})`;
        mesh.userData.venueShellPart = 'drapes';
        mesh.userData.drapeBucket = bucket;
        if (bucket === 'scrim_cotton' || bucket === 'scrim_silver') {
          mesh.renderOrder = 2;
        }
        group.add(mesh);
      }
    }
  }

  return group.children.length > 0 ? group : null;
}

/**
 * Rebuild `Authored Venue Shell` under `venueRoot` whenever Studio WebXR entry/exit
 * flips the target XR geometry/material budget (`builtForXr !== wantXr`).
 */
export function syncAuthoredVenueShellForXr(
  venueRoot: THREE.Group | undefined,
  venue: VenueArchitecture | undefined,
  options: VenueShellBuildOptions,
): boolean {
  if (!venueRoot || !venue || !options.rig) return false;
  const wantXr = Boolean(options.xr);
  const existing = venueRoot.children.find((c) => c.userData.kind === 'authoredVenueShell');
  if (existing && Boolean(existing.userData.builtForXr) === wantXr) return false;
  if (existing) {
    existing.removeFromParent();
    existing.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && !m.userData?.sharedRigMaterial) m.dispose();
        }
      }
    });
  }
  const rebuilt = buildAuthoredVenueShellGroup(venue, options);
  if (rebuilt) venueRoot.add(rebuilt);
  return true;
}
