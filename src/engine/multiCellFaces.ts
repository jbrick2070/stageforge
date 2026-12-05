import * as THREE from 'three';
import { withExportRole } from './exportRole';
import { DIRECT_OUTPUT_SURFACE_TAIL_GLSL } from './shaders';

/**
 * Batched multi-cell emissive face system (up to 1,024 cells in one instanced draw per view).
 *
 * - Exact 12,288-byte RGB color buffer (`Float32Array(1024 * 3)`) with dirty-range uploads.
 * - Maps stable cell keys (`${unitId}:${cellIndex}`) independently of geometry order.
 * - Supports rectangular cells (JDC1 plates/tubes, X4 Bar 20 / PXL Bar 16 battens) and
 *   circular/hex lens cells (MAC Aura XIP 7+12, Robe Spiider 19, Rogue R1 7), while respecting
 *   fixtures with no individual pixel control (MAC Aura XB emits beam cluster + aura ring only).
 * - Uses `withExportRole('preview')` and `frustumCulled = false`; consumes `previewMaster`-gated
 *   values so blackout immediately extinguishes every cell on the next frame.
 */

export const MULTI_CELL_MAX_INSTANCES = 1024;
export const MULTI_CELL_COLOR_BYTES = MULTI_CELL_MAX_INSTANCES * 3 * 4; // 12,288 B

export const MULTI_CELL_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  attribute vec3 cellCenter;
  attribute vec3 cellRight;
  attribute vec3 cellUp;
  attribute vec4 cellMeta;   // halfWidth, halfHeight, roundness (0=rect, 1=circle), gain
  attribute vec3 cellColor;

  varying vec2 vLocal;
  varying vec3 vColor;
  varying float vRoundness;

  void main() {
    vLocal = position.xy * 2.0; // [-1, 1]^2
    vColor = cellColor * cellMeta.w;
    vRoundness = cellMeta.z;
    vec3 worldPos = cellCenter
      + cellRight * (position.x * 2.0 * cellMeta.x)
      + cellUp * (position.y * 2.0 * cellMeta.y);
    vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

export const MULTI_CELL_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  varying vec2 vLocal;
  varying vec3 vColor;
  varying float vRoundness;

  void main() {
    #include <clipping_planes_fragment>
    float power = max(vColor.r, max(vColor.g, vColor.b));
    if (power <= 0.0005) discard;
    float shapeMask;
    if (vRoundness > 0.5) {
      float r = length(vLocal);
      if (r >= 1.0) discard;
      shapeMask = (1.0 - smoothstep(0.76, 1.0, r)) * (0.72 + 0.28 * (1.0 - r * r));
    } else {
      vec2 edge = abs(vLocal);
      if (max(edge.x, edge.y) >= 1.0) discard;
      float ex = 1.0 - smoothstep(0.84, 1.0, edge.x);
      float ey = 1.0 - smoothstep(0.84, 1.0, edge.y);
      shapeMask = ex * ey * (0.82 + 0.18 * (1.0 - 0.5 * dot(edge, edge)));
    }
    gl_FragColor = vec4(vColor * shapeMask, shapeMask);
    ${DIRECT_OUTPUT_SURFACE_TAIL_GLSL}
  }
`;

export interface LocalCellDescriptor {
  readonly cellIndex: number;
  readonly localX: number;
  readonly localY: number;
  readonly localZ: number;
  readonly halfWidth: number;
  readonly halfHeight: number;
  readonly roundness: 0 | 1;
  readonly group: 'beam' | 'aura' | 'strobe-tube' | 'rgb-plate';
}

export interface MultiCellStats {
  readonly capacity: number;
  readonly activeCount: number;
  readonly colorBufferBytes: number;
  readonly lastDirtyCount: number;
}

/**
 * Generate physically grounded local face-cell layouts for supported multi-cell touring profiles.
 * Local coordinates lie in the fixture's face plane: (localX, localY) in face axes, localZ = normal offset.
 */
export function buildLocalCellLayout(
  catalogId: string | undefined,
  width: number,
  height: number,
): readonly LocalCellDescriptor[] {
  switch (catalogId) {
    case 'glp-impression-x4-bar-20': {
      const cells: LocalCellDescriptor[] = [];
      const count = 20;
      const step = (width * 0.90) / count;
      const r = Math.min(step * 0.42, height * 0.34);
      for (let i = 0; i < count; i++) {
        const lx = -width * 0.45 + (i + 0.5) * step;
        cells.push({ cellIndex: i, localX: lx, localY: 0, localZ: 0.002, halfWidth: r, halfHeight: r, roundness: 1, group: 'beam' });
      }
      return cells;
    }
    case 'chauvet-colorado-pxl-bar-16': {
      const cells: LocalCellDescriptor[] = [];
      const count = 16;
      const step = (width * 0.90) / count;
      const r = Math.min(step * 0.42, height * 0.36);
      for (let i = 0; i < count; i++) {
        const lx = -width * 0.45 + (i + 0.5) * step;
        cells.push({ cellIndex: i, localX: lx, localY: 0, localZ: 0.002, halfWidth: r, halfHeight: r, roundness: 1, group: 'beam' });
      }
      return cells;
    }
    case 'glp-jdc1': {
      const cells: LocalCellDescriptor[] = [];
      // 12 white strobe tube sections along center + 2x6 RGB plate sections above/below = 24 sections.
      const tubeStep = (width * 0.86) / 12;
      for (let i = 0; i < 12; i++) {
        const lx = -width * 0.43 + (i + 0.5) * tubeStep;
        cells.push({
          cellIndex: i,
          localX: lx,
          localY: 0,
          localZ: 0.004,
          halfWidth: tubeStep * 0.46,
          halfHeight: height * 0.10,
          roundness: 0,
          group: 'strobe-tube',
        });
      }
      const plateStep = (width * 0.86) / 6;
      let idx = 12;
      for (const rowSign of [1, -1]) {
        for (let col = 0; col < 6; col++) {
          const lx = -width * 0.43 + (col + 0.5) * plateStep;
          cells.push({
            cellIndex: idx++,
            localX: lx,
            localY: rowSign * height * 0.27,
            localZ: 0.003,
            halfWidth: plateStep * 0.45,
            halfHeight: height * 0.11,
            roundness: 0,
            group: 'rgb-plate',
          });
        }
      }
      return cells;
    }
    case 'martin-mac-aura-xip': {
      const cells: LocalCellDescriptor[] = [];
      const radius = Math.min(width, height) * 0.44;
      const cellR = radius * 0.24;
      // 7 beam emitters (1 center + 6 hex ring)
      cells.push({ cellIndex: 0, localX: 0, localY: 0, localZ: 0.003, halfWidth: cellR, halfHeight: cellR, roundness: 1, group: 'beam' });
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        cells.push({
          cellIndex: 1 + i,
          localX: Math.cos(a) * radius * 0.56,
          localY: Math.sin(a) * radius * 0.56,
          localZ: 0.003,
          halfWidth: cellR,
          halfHeight: cellR,
          roundness: 1,
          group: 'beam',
        });
      }
      // 12 outer aura filaments
      const filR = radius * 0.10;
      for (let i = 0; i < 12; i++) {
        const a = ((i + 0.5) / 12) * Math.PI * 2;
        cells.push({
          cellIndex: 7 + i,
          localX: Math.cos(a) * radius * 0.88,
          localY: Math.sin(a) * radius * 0.88,
          localZ: 0.002,
          halfWidth: filR,
          halfHeight: filR,
          roundness: 1,
          group: 'aura',
        });
      }
      return cells;
    }
    case 'robe-spiider': {
      const cells: LocalCellDescriptor[] = [];
      const radius = Math.min(width, height) * 0.44;
      // 1 x 60W center + 6 inner + 12 outer = 19 hex-layout emitters
      cells.push({ cellIndex: 0, localX: 0, localY: 0, localZ: 0.003, halfWidth: radius * 0.21, halfHeight: radius * 0.21, roundness: 1, group: 'beam' });
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        cells.push({
          cellIndex: 1 + i,
          localX: Math.cos(a) * radius * 0.45,
          localY: Math.sin(a) * radius * 0.45,
          localZ: 0.003,
          halfWidth: radius * 0.16,
          halfHeight: radius * 0.16,
          roundness: 1,
          group: 'beam',
        });
      }
      for (let i = 0; i < 12; i++) {
        const a = ((i + 0.5) / 12) * Math.PI * 2;
        cells.push({
          cellIndex: 7 + i,
          localX: Math.cos(a) * radius * 0.82,
          localY: Math.sin(a) * radius * 0.82,
          localZ: 0.003,
          halfWidth: radius * 0.14,
          halfHeight: radius * 0.14,
          roundness: 1,
          group: 'beam',
        });
      }
      return cells;
    }
    case 'chauvet-rogue-r1-beamwash': {
      const cells: LocalCellDescriptor[] = [];
      const radius = Math.min(width, height) * 0.44;
      const cellR = radius * 0.25;
      cells.push({ cellIndex: 0, localX: 0, localY: 0, localZ: 0.003, halfWidth: cellR, halfHeight: cellR, roundness: 1, group: 'beam' });
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        cells.push({
          cellIndex: 1 + i,
          localX: Math.cos(a) * radius * 0.58,
          localY: Math.sin(a) * radius * 0.58,
          localZ: 0.003,
          halfWidth: cellR,
          halfHeight: cellR,
          roundness: 1,
          group: 'beam',
        });
      }
      return cells;
    }
    default:
      // MAC Aura XB and non-pixel fixtures deliberately return no individual pixel cells.
      return [];
  }
}

export class MultiCellFaceBatch {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly capacity: number;

  private readonly centerAttr: THREE.InstancedBufferAttribute;
  private readonly rightAttr: THREE.InstancedBufferAttribute;
  private readonly upAttr: THREE.InstancedBufferAttribute;
  private readonly metaAttr: THREE.InstancedBufferAttribute;
  private readonly colorAttr: THREE.InstancedBufferAttribute;

  private readonly centerArr: Float32Array;
  private readonly rightArr: Float32Array;
  private readonly upArr: Float32Array;
  private readonly metaArr: Float32Array;
  private readonly colorArr: Float32Array;

  private readonly keyToIndex = new Map<string, number>();
  private count = 0;
  private dirtyMin = MULTI_CELL_MAX_INSTANCES;
  private dirtyMax = -1;
  private lastDirtyCount = 0;
  private geometryDirty = false;
  private enabled = true;

  constructor(capacity = MULTI_CELL_MAX_INSTANCES) {
    this.capacity = Math.max(1, Math.min(MULTI_CELL_MAX_INSTANCES, Math.floor(capacity)));

    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, -0.5, 0,
         0.5, -0.5, 0,
         0.5,  0.5, 0,
        -0.5,  0.5, 0,
      ], 3),
    );
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.instanceCount = 0;

    this.centerArr = new Float32Array(this.capacity * 3);
    this.rightArr = new Float32Array(this.capacity * 3);
    this.upArr = new Float32Array(this.capacity * 3);
    this.metaArr = new Float32Array(this.capacity * 4);
    this.colorArr = new Float32Array(this.capacity * 3);

    this.centerAttr = new THREE.InstancedBufferAttribute(this.centerArr, 3).setUsage(THREE.DynamicDrawUsage);
    this.rightAttr = new THREE.InstancedBufferAttribute(this.rightArr, 3).setUsage(THREE.DynamicDrawUsage);
    this.upAttr = new THREE.InstancedBufferAttribute(this.upArr, 3).setUsage(THREE.DynamicDrawUsage);
    this.metaAttr = new THREE.InstancedBufferAttribute(this.metaArr, 4).setUsage(THREE.DynamicDrawUsage);
    this.colorAttr = new THREE.InstancedBufferAttribute(this.colorArr, 3).setUsage(THREE.DynamicDrawUsage);

    geo.setAttribute('cellCenter', this.centerAttr);
    geo.setAttribute('cellRight', this.rightAttr);
    geo.setAttribute('cellUp', this.upAttr);
    geo.setAttribute('cellMeta', this.metaAttr);
    geo.setAttribute('cellColor', this.colorAttr);

    const mat = new THREE.ShaderMaterial({
      clipping: true,
      vertexShader: MULTI_CELL_VERT,
      fragmentShader: MULTI_CELL_FRAG,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: true,
    });

    this.mesh = withExportRole(new THREE.Mesh(geo, mat), 'preview');
    this.mesh.name = 'Multi-cell emissive faces';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.mesh.visible = false;
      this.mesh.geometry.instanceCount = 0;
    }
  }

  beginFrame(): void {
    this.count = 0;
    this.keyToIndex.clear();
    this.dirtyMin = this.capacity;
    this.dirtyMax = -1;
    this.geometryDirty = false;
  }

  /**
   * Append or update one cell instance for the current frame.
   * Returns its assigned slot index or -1 if capacity was reached.
   */
  pushCell(
    cellKey: string,
    cx: number, cy: number, cz: number,
    rx: number, ry: number, rz: number,
    ux: number, uy: number, uz: number,
    halfW: number, halfH: number, roundness: 0 | 1, gain: number,
    r: number, g: number, b: number,
  ): number {
    if (!this.enabled || this.count >= this.capacity) return -1;
    const i = this.count++;
    this.keyToIndex.set(cellKey, i);
    const i3 = i * 3;
    const i4 = i * 4;

    this.centerArr[i3] = cx;
    this.centerArr[i3 + 1] = cy;
    this.centerArr[i3 + 2] = cz;
    this.rightArr[i3] = rx;
    this.rightArr[i3 + 1] = ry;
    this.rightArr[i3 + 2] = rz;
    this.upArr[i3] = ux;
    this.upArr[i3 + 1] = uy;
    this.upArr[i3 + 2] = uz;

    this.metaArr[i4] = halfW;
    this.metaArr[i4 + 1] = halfH;
    this.metaArr[i4 + 2] = roundness;
    this.metaArr[i4 + 3] = gain;

    this.colorArr[i3] = r;
    this.colorArr[i3 + 1] = g;
    this.colorArr[i3 + 2] = b;

    if (i < this.dirtyMin) this.dirtyMin = i;
    if (i > this.dirtyMax) this.dirtyMax = i;
    this.geometryDirty = true;
    return i;
  }

  /** Update only a single cell's color by stable key, marking only the touched range dirty. */
  setCellColorByKey(cellKey: string, r: number, g: number, b: number): boolean {
    const idx = this.keyToIndex.get(cellKey);
    if (idx === undefined) return false;
    const i3 = idx * 3;
    if (this.colorArr[i3] === r && this.colorArr[i3 + 1] === g && this.colorArr[i3 + 2] === b) return true;
    this.colorArr[i3] = r;
    this.colorArr[i3 + 1] = g;
    this.colorArr[i3 + 2] = b;
    if (idx < this.dirtyMin) this.dirtyMin = idx;
    if (idx > this.dirtyMax) this.dirtyMax = idx;
    return true;
  }

  getSlotByKey(cellKey: string): number | undefined {
    return this.keyToIndex.get(cellKey);
  }

  /** Upload dirty ranges and finalize instanceCount (0 on blackout / empty frame). */
  commit(): number {
    const active = this.enabled ? this.count : 0;
    this.mesh.geometry.instanceCount = active;
    this.mesh.visible = active > 0;
    if (active === 0) {
      this.lastDirtyCount = 0;
      return 0;
    }

    if (this.geometryDirty) {
      this.centerAttr.clearUpdateRanges();
      this.centerAttr.addUpdateRange(0, active * 3);
      this.centerAttr.needsUpdate = true;

      this.rightAttr.clearUpdateRanges();
      this.rightAttr.addUpdateRange(0, active * 3);
      this.rightAttr.needsUpdate = true;

      this.upAttr.clearUpdateRanges();
      this.upAttr.addUpdateRange(0, active * 3);
      this.upAttr.needsUpdate = true;

      this.metaAttr.clearUpdateRanges();
      this.metaAttr.addUpdateRange(0, active * 4);
      this.metaAttr.needsUpdate = true;
    }

    if (this.dirtyMax >= this.dirtyMin) {
      const start = Math.max(0, this.dirtyMin);
      const end = Math.min(active - 1, this.dirtyMax);
      const count = Math.max(0, end - start + 1);
      this.colorAttr.clearUpdateRanges();
      this.colorAttr.addUpdateRange(start * 3, count * 3);
      this.colorAttr.needsUpdate = true;
      this.lastDirtyCount = count;
    } else {
      this.lastDirtyCount = 0;
    }
    this.dirtyMin = this.capacity;
    this.dirtyMax = -1;
    this.geometryDirty = false;
    return active;
  }

  getStats(): MultiCellStats {
    return {
      capacity: this.capacity,
      activeCount: this.enabled ? this.count : 0,
      colorBufferBytes: this.colorArr.byteLength,
      lastDirtyCount: this.lastDirtyCount,
    };
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.keyToIndex.clear();
  }
}
