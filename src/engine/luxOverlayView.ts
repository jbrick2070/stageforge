import * as THREE from 'three';
import {
  evaluateLuxCell, evaluateLuxGrid, luxColorForCell, LUX_ASSUMPTIONS,
  type LuxFixture, type LuxGridStats, type LuxOccluder, type LuxReceiverGrid,
} from '../data/luxOverlay';
import type { Vec3Tuple } from '../data/venueBounds';
import { withExportRole } from './exportRole';

type LuxEvaluation = ReturnType<typeof evaluateLuxGrid>;

export interface LuxOverlaySummary extends Omit<LuxEvaluation, 'cells'> {
  readonly enabled: boolean;
  readonly phone: boolean;
  readonly sampleCount: number;
  readonly grid: LuxGridStats | null;
  readonly scaleMaxLux: number;
  readonly textureCount: number;
  readonly geometryCount: number;
  readonly exportRole: 'preview' | null;
}

const EMPTY_LUX_STATS: Omit<LuxEvaluation, 'cells'> = {
  maxLux: 0,
  meanLitLux: 0,
  peakCell: null,
  litCells: 0,
  outOfBeamCells: 0,
  unknownOnlyCells: 0,
  mixedUnknownCells: 0,
  characterizedFixtures: 0,
  unknownLumensFixtures: 0,
  occludedRays: 0,
  assumptions: LUX_ASSUMPTIONS,
};

// One atlas tile per sample. Four pixels per side allow a diagonal hatch without a second map.
const TILE_PX = 4;
const DECK_OFFSET_M = 0.002;
const overlayScaleMax = (peakLux: number) => peakLux > 0 ? peakLux : 1;

function sameFixtures(before: readonly LuxFixture[] | null, next: readonly LuxFixture[]): boolean {
  return before?.length === next.length && next.every((fixture, index) => {
    const last = before[index];
    const { lensOrigin, direction } = fixture;
    return lensOrigin.x === last.lensOrigin.x && lensOrigin.y === last.lensOrigin.y && lensOrigin.z === last.lensOrigin.z &&
      direction.x === last.direction.x && direction.y === last.direction.y && direction.z === last.direction.z &&
      fixture.beamAngleDeg === last.beamAngleDeg && fixture.dimmer === last.dimmer &&
      fixture.lumens === last.lumens && fixture.maxThrowM === last.maxThrowM;
  });
}

export class LuxOverlayView {
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null;
  private readonly texture: THREE.DataTexture | null;
  private readonly pixels: Uint8Array<ArrayBuffer>;
  private readonly atlasWidthPx: number;
  private readonly atlasCols: number;
  private readonly triangleCells: number[] = [];
  private lastFixtures: readonly LuxFixture[] | null = null;
  private lastOccluders: readonly LuxOccluder[] = [];
  private evaluation: LuxEvaluation | null = null;
  private readonly stats: LuxGridStats;

  constructor(private readonly grid: LuxReceiverGrid, scene: THREE.Scene) {
    const { cells, ...stats } = grid;
    this.stats = stats;
    this.atlasCols = Math.ceil(Math.sqrt(cells.length)) || 1;
    const atlasRows = Math.ceil(cells.length / this.atlasCols);
    this.atlasWidthPx = this.atlasCols * TILE_PX;
    const atlasHeightPx = atlasRows * TILE_PX;
    this.pixels = new Uint8Array(this.atlasWidthPx * atlasHeightPx * 4);
    if (!cells.length) {
      this.texture = null;
      this.mesh = null;
      return;
    }

    const positions: number[] = [];
    const uv: number[] = [];
    const indices: number[] = [];
    for (const [index, cell] of cells.entries()) {
      const tileX = index % this.atlasCols * TILE_PX;
      const tileY = Math.floor(index / this.atlasCols) * TILE_PX;
      const u0 = (tileX + 0.5) / this.atlasWidthPx;
      const u1 = (tileX + TILE_PX - 0.5) / this.atlasWidthPx;
      const v0 = (tileY + 0.5) / atlasHeightPx;
      const v1 = (tileY + TILE_PX - 0.5) / atlasHeightPx;
      const y = cell.position.y + DECK_OFFSET_M;
      for (const { minX, maxX, minZ, maxZ } of cell.patches) {
        const vertex = positions.length / 3;
        positions.push(minX, y, minZ, minX, y, maxZ, maxX, y, maxZ, maxX, y, minZ);
        uv.push(u0, v0, u0, v1, u1, v1, u1, v0);
        indices.push(vertex, vertex + 1, vertex + 3, vertex + 1, vertex + 2, vertex + 3);
        this.triangleCells.push(index, index);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setIndex(indices);
    const texture = this.texture = new THREE.DataTexture(this.pixels, this.atlasWidthPx, atlasHeightPx);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({
      map: texture, transparent: true, depthWrite: false, toneMapped: false, fog: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    this.mesh = withExportRole(new THREE.Mesh(geometry, material), 'preview');
    this.mesh.name = 'Photometric lux overlay';
    scene.add(this.mesh);
  }

  /** Returns false for unchanged static poses, so the GPU and HUD do not receive a redundant update. */
  update(fixtures: readonly LuxFixture[], occluders: readonly LuxOccluder[]): boolean {
    if (occluders === this.lastOccluders && sameFixtures(this.lastFixtures, fixtures)) return false;
    this.lastFixtures = fixtures;
    this.lastOccluders = occluders;
    const evaluation = this.evaluation = evaluateLuxGrid(this.grid, fixtures, occluders);
    if (!this.texture) return true;
    const scaleMaxLux = overlayScaleMax(evaluation.maxLux);
    for (const [index, cell] of evaluation.cells.entries()) {
      const { color, hatch } = luxColorForCell(cell, scaleMaxLux);
      const tileX = index % this.atlasCols * TILE_PX;
      const tileY = Math.floor(index / this.atlasCols) * TILE_PX;
      for (let row = 0; row < TILE_PX; row++) {
        const start = ((tileY + row) * this.atlasWidthPx + tileX) * 4;
        for (let col = 0; col < TILE_PX; col++) {
          this.pixels.set(hatch && (row + col) % TILE_PX < 2 ? hatch : color, start + col * 4);
        }
      }
    }
    this.texture.needsUpdate = true;
    return true;
  }

  summary(phone: boolean, sampleCount: number): LuxOverlaySummary {
    const { cells: _cells, ...stats } = this.evaluation ?? { ...EMPTY_LUX_STATS, cells: [] };
    return {
      ...stats, enabled: true, phone, sampleCount, grid: this.stats, scaleMaxLux: overlayScaleMax(stats.maxLux),
      textureCount: Number(Boolean(this.texture)), geometryCount: Number(Boolean(this.mesh)),
      exportRole: this.mesh ? 'preview' : null,
    };
  }

  sampleAt(point: Vec3Tuple) {
    if (!this.lastFixtures) return null;
    const cell = this.grid.cells.find(({ position, patches }) => Math.abs(position.y - point.y) <= 1e-5 &&
      patches.some(({ minX, maxX, minZ, maxZ }) => point.x >= minX - 1e-5 && point.x <= maxX + 1e-5 &&
        point.z >= minZ - 1e-5 && point.z <= maxZ + 1e-5));
    if (!cell) return null;
    const sample = { position: { x: point.x, y: cell.position.y, z: point.z }, normal: cell.normal };
    return { ...sample, ...evaluateLuxCell(sample, this.lastFixtures, this.lastOccluders) };
  }

  pick(ray: THREE.Raycaster, clipping: THREE.Plane | null) {
    if (!this.mesh || !this.evaluation) return null;
    const hit = ray.intersectObject(this.mesh, false).find(({ point }) => !clipping || clipping.distanceToPoint(point) >= 0);
    return hit?.faceIndex == null ? null : this.evaluation.cells[this.triangleCells[hit.faceIndex]] ?? null;
  }

  dispose(): void {
    this.mesh?.removeFromParent();
    this.mesh?.geometry.dispose();
    this.mesh?.material.dispose();
    this.texture?.dispose();
  }
}

export function emptyLuxOverlaySummary(enabled: boolean, phone: boolean, sampleCount: number): LuxOverlaySummary {
  return {
    ...EMPTY_LUX_STATS, enabled, phone, sampleCount, grid: null, scaleMaxLux: 0,
    textureCount: 0, geometryCount: 0, exportRole: null,
  };
}
