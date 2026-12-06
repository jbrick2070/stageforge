import * as THREE from 'three';
import { withExportRole } from './exportRole';
import { DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL } from './shaders';

/**
 * Lazy-loaded Aerial Curtain Blade Batch for multi-cell pixel bars (X4 Bar 20, PXL Bar 16).
 *
 * Contract:
 * - Single normalized 20-segment geometry (`PlaneGeometry(1, 1, 20, 1)` = exact 40 triangles/bar).
 * - Single instanced draw call per view across all supported bar models (capacity = 64 bars).
 * - Zero textures: per-cell governed intensities (up to 20 cells) arrive via two ordinary Float32
 *   `vec4` attributes (`instCells0`, `instCells1`), 3 bytes per scalar (`q0 + 256*q1 + 65536*q2`).
 * - Total vertex attribute locations: 3 (pos/norm/uv) + 9 instanced = 12/16 (strictly <= 15/16).
 * - Uses fixture colour modulated by governed per-cell intensities; preserves near-eye fade,
 *   floor/deck/back-wall clipping, and pass-scoped HDR/XR direct-output tone mapping.
 */

export const CURTAIN_BLADE_CAPACITY = 64;
export const CURTAIN_BLADE_SEGMENTS = 20;
export const CURTAIN_BLADE_TRIS_PER_BAR = CURTAIN_BLADE_SEGMENTS * 2; // 40 tris/bar

export const CURTAIN_BLADE_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  attribute vec3 instOrigin;      // bar lens-face center (world)
  attribute vec3 instBarRight;    // bar right axis * physical bar width (world)
  attribute vec3 instBeamDir;     // beam throw axis * beam length (world)
  attribute vec4 instSpread;      // nearHalfWidthScale, farWidthScale, softness, haze
  attribute vec3 instColor;       // fixture linear RGB
  attribute vec4 instParams;      // intensity, seed, timeSec, cellCount
  attribute vec4 instZones;       // 4 governed macro-zones
  attribute highp vec4 instCells0; // cells 0..11 packed (3 bytes/scalar)
  attribute highp vec4 instCells1; // cells 12..19 packed + count in .w

  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vBladeNormal;
  varying vec3 vLensOrigin;
  flat varying vec3 vColor;
  flat varying vec4 vParams;
  flat varying vec4 vSpread;
  flat varying vec4 vZones;
  flat varying highp vec4 vCells0;
  flat varying highp vec4 vCells1;

  void main() {
    vUv = uv;
    vColor = instColor;
    vParams = instParams;
    vSpread = instSpread;
    vZones = instZones;
    vCells0 = instCells0;
    vCells1 = instCells1;
    vLensOrigin = instOrigin;

    // uv.y = 1 at lens face, uv.y = 0 at throw end (matching VOLUMETRIC_BEAM_VERT convention)
    float along = 1.0 - uv.y;
    float widthScale = mix(instSpread.x, instSpread.y, along);
    float across = position.x; // [-0.5, +0.5]
    vec3 world = instOrigin + instBarRight * (across * widthScale) + instBeamDir * along;
    vWorld = world;
    vec3 rawNorm = cross(instBarRight, instBeamDir);
    float nLen = length(rawNorm);
    vBladeNormal = nLen > 1e-5 ? rawNorm / nLen : vec3(0.0, 0.0, 1.0);

    vec4 mvPosition = viewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

export const CURTAIN_BLADE_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  uniform float uFloorY;
  uniform vec4 uStageDeckBounds;
  uniform float uStageDeckY;
  uniform vec4 uBackWallPlane;

  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vBladeNormal;
  varying vec3 vLensOrigin;
  flat varying vec3 vColor;
  flat varying vec4 vParams;
  flat varying vec4 vSpread;
  flat varying vec4 vZones;
  flat varying highp vec4 vCells0;
  flat varying highp vec4 vCells1;

  float unpackCellByte(highp float p, int lane) {
    highp float divisor = lane == 0 ? 1.0 : (lane == 1 ? 256.0 : 65536.0);
    return mod(floor(p / divisor), 256.0) / 255.0;
  }

  float samplePackedCell(highp vec4 c0, highp vec4 c1, int idx) {
    int s = idx / 3;
    int lane = idx - s * 3;
    highp float packed = 0.0;
    if (s == 0) packed = c0.x;
    else if (s == 1) packed = c0.y;
    else if (s == 2) packed = c0.z;
    else if (s == 3) packed = c0.w;
    else if (s == 4) packed = c1.x;
    else if (s == 5) packed = c1.y;
    else if (s == 6) packed = c1.z;
    return unpackCellByte(packed, lane);
  }

  void main() {
    #include <clipping_planes_fragment>
    float intensity = vParams.x;
    if (intensity <= 0.0005) discard;

    // Physical venue clipping matching VOLUMETRIC_BEAM_FRAG
    if (vWorld.y < uFloorY - 0.02) discard;
    if (
      uStageDeckY > -900.0 &&
      vWorld.y < uStageDeckY - 0.02 &&
      vWorld.x >= uStageDeckBounds.x && vWorld.x <= uStageDeckBounds.y &&
      vWorld.z >= uStageDeckBounds.z && vWorld.z <= uStageDeckBounds.w
    ) {
      discard;
    }
    if (dot(vWorld, uBackWallPlane.xyz) + uBackWallPlane.w < -0.05) discard;

    // Sample governed per-cell intensity with subtle inter-beamlet trough shaping
    float cellCount = clamp(vCells1.w, 1.0, 20.0);
    float pos = clamp(vUv.x, 0.0, 0.9999) * cellCount;
    int cellIdx = int(floor(pos));
    float cellLocal = fract(pos); // 0..1 across one beamlet
    float cellLevel = samplePackedCell(vCells0, vCells1, cellIdx);

    // Distinct beamlet fingers near the bar that softly blend together with throw distance
    float along = 1.0 - vUv.y;
    float edgeDist = abs(cellLocal - 0.5) * 2.0; // 0 at beamlet center, 1 at seam
    float fingerSharp = mix(0.82, 0.25, smoothstep(0.05, 0.85, along));
    float beamletMask = 1.0 - fingerSharp * smoothstep(0.45, 1.0, edgeDist);

    // End caps & throw attenuation
    float barEdgeFade = smoothstep(0.0, 0.04, vUv.x) * smoothstep(1.0, 0.96, vUv.x);
    float lenFade = pow(clamp(vUv.y, 0.0, 1.0), 1.35) * smoothstep(0.0, 0.14, vUv.y);
    float lensHot = 1.0 + 0.65 * smoothstep(0.84, 1.0, vUv.y);

    // View-angle soft falloff so curtain remains readable from FOH, balcony, and side angles
    vec3 toCam = normalize(cameraPosition - vWorld);
    float facing = mix(0.42, 1.0, abs(dot(normalize(vBladeNormal), toCam)));

    // Per-eye near-eye fade (exact XR stereo safety parity)
    float camDist = length(cameraPosition - vWorld);
    float nearEyeFade = smoothstep(0.45, 1.65, camDist);

    float hazeFactor = 0.28 + 0.72 * clamp(vSpread.w, 0.0, 1.0);
    float alpha = intensity * cellLevel * beamletMask * barEdgeFade * lenFade * lensHot * facing * nearEyeFade * hazeFactor * 0.44;
    if (alpha <= 0.0005) discard;

    gl_FragColor = vec4(vColor, clamp(alpha, 0.0, 0.92));
    ${DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL}
  }
`;

export interface CurtainBladeBarInput {
  originX: number;
  originY: number;
  originZ: number;
  rightX: number;
  rightY: number;
  rightZ: number;
  dirX: number;
  dirY: number;
  dirZ: number;
  nearWidthScale: number;
  farWidthScale: number;
  softness: number;
  haze: number;
  colorR: number;
  colorG: number;
  colorB: number;
  intensity: number;
  seed: number;
  timeSec: number;
  zones: Float32Array;
  packedCells0: Float32Array;
  packedCells1: Float32Array;
}

export interface CurtainBladeStats {
  readonly capacity: number;
  readonly activeBars: number;
  readonly trianglesPerBar: number;
  readonly submittedTriangles: number;
}

export class CurtainBladeBatch {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly capacity: number;

  private readonly originAttr: THREE.InstancedBufferAttribute;
  private readonly rightAttr: THREE.InstancedBufferAttribute;
  private readonly dirAttr: THREE.InstancedBufferAttribute;
  private readonly spreadAttr: THREE.InstancedBufferAttribute;
  private readonly colorAttr: THREE.InstancedBufferAttribute;
  private readonly paramsAttr: THREE.InstancedBufferAttribute;
  private readonly zonesAttr: THREE.InstancedBufferAttribute;
  private readonly cells0Attr: THREE.InstancedBufferAttribute;
  private readonly cells1Attr: THREE.InstancedBufferAttribute;
  private readonly instanceAttrs: readonly THREE.InstancedBufferAttribute[];
  private count = 0;

  constructor(capacity = CURTAIN_BLADE_CAPACITY) {
    this.capacity = Math.max(1, Math.min(CURTAIN_BLADE_CAPACITY, capacity));
    const base = new THREE.PlaneGeometry(1, 1, CURTAIN_BLADE_SEGMENTS, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.getAttribute('position'));
    geo.setAttribute('normal', base.getAttribute('normal'));
    geo.setAttribute('uv', base.getAttribute('uv'));
    base.dispose();

    const makeAttr = (itemSize: number) => {
      const attr = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * itemSize), itemSize);
      attr.setUsage(THREE.DynamicDrawUsage);
      return attr;
    };

    this.originAttr = makeAttr(3);
    this.rightAttr = makeAttr(3);
    this.dirAttr = makeAttr(3);
    this.spreadAttr = makeAttr(4);
    this.colorAttr = makeAttr(3);
    this.paramsAttr = makeAttr(4);
    this.zonesAttr = makeAttr(4);
    this.cells0Attr = makeAttr(4);
    this.cells1Attr = makeAttr(4);
    this.instanceAttrs = [
      this.originAttr,
      this.rightAttr,
      this.dirAttr,
      this.spreadAttr,
      this.colorAttr,
      this.paramsAttr,
      this.zonesAttr,
      this.cells0Attr,
      this.cells1Attr,
    ];

    geo.setAttribute('instOrigin', this.originAttr);
    geo.setAttribute('instBarRight', this.rightAttr);
    geo.setAttribute('instBeamDir', this.dirAttr);
    geo.setAttribute('instSpread', this.spreadAttr);
    geo.setAttribute('instColor', this.colorAttr);
    geo.setAttribute('instParams', this.paramsAttr);
    geo.setAttribute('instZones', this.zonesAttr);
    geo.setAttribute('instCells0', this.cells0Attr);
    geo.setAttribute('instCells1', this.cells1Attr);
    geo.instanceCount = 0;

    const mat = new THREE.ShaderMaterial({
      clipping: true,
      vertexShader: CURTAIN_BLADE_VERT,
      fragmentShader: CURTAIN_BLADE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uFloorY: { value: 0 },
        uStageDeckBounds: { value: new THREE.Vector4(-11, 11, -5.5, 5.5) },
        uStageDeckY: { value: -999 },
        uBackWallPlane: { value: new THREE.Vector4(0, 0, 1, 200) },
      },
    });

    this.mesh = withExportRole(new THREE.Mesh(geo, mat), 'preview');
    this.mesh.name = 'AerialCurtainBlades';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 2;
  }

  public syncVenueBounds(floorY: number, deckBounds: THREE.Vector4, deckY: number, backWallPlane: THREE.Vector4): void {
    const u = this.mesh.material.uniforms;
    u.uFloorY.value = floorY;
    (u.uStageDeckBounds.value as THREE.Vector4).copy(deckBounds);
    u.uStageDeckY.value = deckY;
    (u.uBackWallPlane.value as THREE.Vector4).copy(backWallPlane);
  }

  public beginFrame(): void {
    this.count = 0;
  }

  public pushBar(bar: CurtainBladeBarInput): boolean {
    if (this.count >= this.capacity) return false;
    const i = this.count++;
    const i3 = i * 3;
    const i4 = i * 4;

    const oa = this.originAttr.array as Float32Array;
    oa[i3] = bar.originX;
    oa[i3 + 1] = bar.originY;
    oa[i3 + 2] = bar.originZ;

    const ra = this.rightAttr.array as Float32Array;
    ra[i3] = bar.rightX;
    ra[i3 + 1] = bar.rightY;
    ra[i3 + 2] = bar.rightZ;

    const da = this.dirAttr.array as Float32Array;
    da[i3] = bar.dirX;
    da[i3 + 1] = bar.dirY;
    da[i3 + 2] = bar.dirZ;

    const sa = this.spreadAttr.array as Float32Array;
    sa[i4] = bar.nearWidthScale;
    sa[i4 + 1] = bar.farWidthScale;
    sa[i4 + 2] = bar.softness;
    sa[i4 + 3] = bar.haze;

    const ca = this.colorAttr.array as Float32Array;
    ca[i3] = bar.colorR;
    ca[i3 + 1] = bar.colorG;
    ca[i3 + 2] = bar.colorB;

    const pa = this.paramsAttr.array as Float32Array;
    pa[i4] = bar.intensity;
    pa[i4 + 1] = bar.seed;
    pa[i4 + 2] = bar.timeSec;
    pa[i4 + 3] = bar.packedCells1[3];

    const za = this.zonesAttr.array as Float32Array;
    za[i4] = bar.zones[0];
    za[i4 + 1] = bar.zones[1];
    za[i4 + 2] = bar.zones[2];
    za[i4 + 3] = bar.zones[3];

    const c0 = this.cells0Attr.array as Float32Array;
    c0[i4] = bar.packedCells0[0];
    c0[i4 + 1] = bar.packedCells0[1];
    c0[i4 + 2] = bar.packedCells0[2];
    c0[i4 + 3] = bar.packedCells0[3];

    const c1 = this.cells1Attr.array as Float32Array;
    c1[i4] = bar.packedCells1[0];
    c1[i4 + 1] = bar.packedCells1[1];
    c1[i4 + 2] = bar.packedCells1[2];
    c1[i4 + 3] = bar.packedCells1[3];
    return true;
  }

  public commit(blackout = false): void {
    if (blackout) {
      this.count = 0;
    }
    this.mesh.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count === 0) return;

    for (let i = 0; i < this.instanceAttrs.length; i++) {
      const attr = this.instanceAttrs[i];
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, this.count * attr.itemSize);
      attr.needsUpdate = true;
    }
  }

  public getStats(): CurtainBladeStats {
    return {
      capacity: this.capacity,
      activeBars: this.count,
      trianglesPerBar: CURTAIN_BLADE_TRIS_PER_BAR,
      submittedTriangles: this.count * CURTAIN_BLADE_TRIS_PER_BAR,
    };
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
