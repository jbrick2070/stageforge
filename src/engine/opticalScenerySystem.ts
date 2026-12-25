import * as THREE from 'three';
import { withExportRole } from './exportRole';
import type { RenderTier } from './hardwareMaterials';
import type { RigConfig } from '../types/show';
import type { GoboTextureHandle } from './goboAtlas';
import {
  attachLedSpillReceiverHook,
  clearLedZoneSpill,
  createLedPerimeterSkirt,
  createLedSpillSharedUniforms,
  createLedZoneSpillRecord,
  detachLedSpillReceiverHook,
  evaluateProceduralLedZones,
  LedMediaZoneSampler,
  syncLedSpillUniforms,
  type LedSpillSharedUniforms,
  type LedZoneSpillRecord,
} from './ledZoneSpill';
import {
  buildPleatedVelvetGeometry,
  createMatteCyclorama,
  createPleatedVelvetMaterial,
  createTheatricalScrim,
  createVelvetWeaveTexture,
  type CycloramaHandle,
  type FiniteScrimPlane,
  type TheatricalScrimHandle,
} from './scenicFabrics';

/**
 * Lazy-loaded Concert Optical Scenery System (Sprint 4).
 *
 * Registered in `scripts/xr-lazy-modules.mjs` so it stays strictly outside `xr-show.html`'s
 * static startup closure while remaining precached offline in `sw.js`.
 *
 * Manages:
 *  - 4 parametric LED architectural forms (concave arc, convex column, overhead fascia ribbon,
 *    transparent blow-through mesh wall) with separate normalized media UVs vs metric physical UVs
 *    and derivative-filtered anti-moiré diode/cabinet masks (`gx + gy - gx*gy`).
 *  - Product-faithful ROE Carbon / Vanish presets kept separate from generic artistic mesh transparency.
 *  - 4x2 linear RGB LED illumination zones + independent `ShaderHookRegistry` deck bounce + feathered skirt.
 *  - Theatrical white/black sharkstooth scrims, silver projection gauze, pleated velvet drapes, and cyclorama.
 */

export type LedSurfaceForm = 'concave-arc' | 'convex-column' | 'overhead-ribbon' | 'transparent-mesh';

export type LedProductPresetId =
  | 'roe-cb3'
  | 'roe-cb5'
  | 'roe-cb8'
  | 'roe-v5s'
  | 'roe-v8s'
  | 'roe-v8t'
  | 'roe-v8-legacy'
  | 'roe-vanish-air'
  | 'generic-mesh';

export interface LedProductPreset {
  readonly id: LedProductPresetId;
  readonly family: 'ROE Carbon' | 'ROE Vanish' | 'Generic Artistic';
  readonly label: string;
  readonly pitchMm: number;
  readonly cabinetMm: readonly [number, number];
  readonly calibratedNits: number | null;
  /** Structural openness / transparency in [0, 1]; 0 for solid panels. */
  readonly transparency: number;
  readonly transparencyMetricKind: 'solid' | 'stated-transparency' | 'visual-transparency-marketing' | 'artistic-control';
  readonly maxConcaveDeg: number;
  readonly maxConvexDeg: number;
  readonly notes: string;
}

export const LED_PRODUCT_PRESETS: Readonly<Record<LedProductPresetId, LedProductPreset>> = Object.freeze({
  'roe-cb3': Object.freeze({
    id: 'roe-cb3', family: 'ROE Carbon', label: 'ROE Carbon CB3', pitchMm: 3.75, cabinetMm: [600, 1200] as const,
    calibratedNits: 1500, transparency: 0, transparencyMetricKind: 'solid', maxConcaveDeg: 15, maxConvexDeg: 10,
    notes: 'Solid Carbon cabinet (600x1200 mm, 600x600 mm option); convex curving requires custom tiles.',
  }),
  'roe-cb5': Object.freeze({
    id: 'roe-cb5', family: 'ROE Carbon', label: 'ROE Carbon CB5', pitchMm: 5.77, cabinetMm: [600, 1200] as const,
    calibratedNits: 6000, transparency: 0, transparencyMetricKind: 'solid', maxConcaveDeg: 15, maxConvexDeg: 10,
    notes: 'Solid Carbon cabinet (6000- and 4500-nit variants); unverified 23% transparency never applied.',
  }),
  'roe-cb8': Object.freeze({
    id: 'roe-cb8', family: 'ROE Carbon', label: 'ROE Carbon CB8', pitchMm: 8.33, cabinetMm: [600, 1200] as const,
    calibratedNits: 5000, transparency: 0, transparencyMetricKind: 'solid', maxConcaveDeg: 15, maxConvexDeg: 10,
    notes: 'Solid Carbon touring panel.',
  }),
  'roe-v5s': Object.freeze({
    id: 'roe-v5s', family: 'ROE Vanish', label: 'ROE Vanish V5S', pitchMm: 5.68, cabinetMm: [1000, 1000] as const,
    calibratedNits: 2000, transparency: 0.35, transparencyMetricKind: 'stated-transparency', maxConcaveDeg: 10, maxConvexDeg: 10,
    notes: '5.68 mm pitch, 35% stated transparency, 2000 calibrated nits, 1000x1000x67 mm.',
  }),
  'roe-v8s': Object.freeze({
    id: 'roe-v8s', family: 'ROE Vanish', label: 'ROE Vanish V8S', pitchMm: 8.9, cabinetMm: [1000, 1000] as const,
    calibratedNits: 3500, transparency: 0.62, transparencyMetricKind: 'stated-transparency', maxConcaveDeg: 10, maxConvexDeg: 10,
    notes: '8.9 mm pitch, 62% stated transparency, 3500 calibrated nits, 1000x1000x67 mm.',
  }),
  'roe-v8t': Object.freeze({
    id: 'roe-v8t', family: 'ROE Vanish', label: 'ROE Vanish V8T', pitchMm: 8.9, cabinetMm: [1000, 1000] as const,
    calibratedNits: 4000, transparency: 0.50, transparencyMetricKind: 'stated-transparency', maxConcaveDeg: 10, maxConvexDeg: 10,
    notes: 'Outdoor touring 8.9 mm pitch, 50% stated transparency, 4000 calibrated nits, 1000x1000x95 mm; optional 10 deg curving.',
  }),
  'roe-v8-legacy': Object.freeze({
    id: 'roe-v8-legacy', family: 'ROE Vanish', label: 'ROE Legacy Vanish V8', pitchMm: 8.9, cabinetMm: [1000, 1000] as const,
    calibratedNits: null, transparency: 0.60, transparencyMetricKind: 'stated-transparency', maxConcaveDeg: 10, maxConvexDeg: 10,
    notes: 'Legacy V8 60% specification kept distinct from V8S (62%) and V8T (50%).',
  }),
  'roe-vanish-air': Object.freeze({
    id: 'roe-vanish-air', family: 'ROE Vanish', label: 'ROE Vanish Air Rental', pitchMm: 6.94, cabinetMm: [1000, 1000] as const,
    calibratedNits: 4000, transparency: 0.92, transparencyMetricKind: 'visual-transparency-marketing', maxConcaveDeg: 5, maxConvexDeg: 5,
    notes: 'Manufacturer announcement states 92% visual transparency (not an independently measured radiometric transmission coefficient).',
  }),
  'generic-mesh': Object.freeze({
    id: 'generic-mesh', family: 'Generic Artistic', label: 'Generic Transparent LED Mesh', pitchMm: 8.0, cabinetMm: [1000, 1000] as const,
    calibratedNits: null, transparency: 0.60, transparencyMetricKind: 'artistic-control', maxConcaveDeg: 15, maxConvexDeg: 15,
    notes: 'Generic artistic exploration range 0.35-0.85 kept strictly distinct from named manufacturer presets.',
  }),
});

export type OpticalSceneryPresetId =
  | 'none'
  | 'fox-theatre'
  | 'russell-warehouse'
  | 'standrews-club'
  | 'hart-plaza'
  | 'signal-tower'
  | 'integrated-cutaway';

export interface ParametricLedGeometryOptions {
  readonly form: LedSurfaceForm;
  readonly width: number;
  readonly height: number;
  readonly radius?: number;
  readonly arcRad?: number;
  readonly segmentsX?: number;
  readonly segmentsY?: number;
}

/**
 * Build one of the 4 parametric concert LED architectural forms (128-512 tris/surface)
 * storing normalized media UVs (`uv`) separately from physical metric UVs (`aMetricUv` in metres)
 * so diode pitch, cabinet seams, and frame bars never stretch on resize.
 */
export function buildParametricLedGeometry(opts: ParametricLedGeometryOptions): THREE.BufferGeometry {
  const w = Math.max(0.5, opts.width);
  const h = Math.max(0.5, opts.height);
  const segX = Math.max(8, Math.min(48, Math.round(opts.segmentsX ?? (opts.form === 'transparent-mesh' ? 12 : 28))));
  const segY = Math.max(4, Math.min(12, Math.round(opts.segmentsY ?? 6)));

  const geo = new THREE.PlaneGeometry(w, h, segX, segY);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const metricUv = new Float32Array(uv.count * 2);

  let physicalWidth = w;
  if (opts.form === 'concave-arc') {
    const R = Math.max(w * 0.65, opts.radius ?? w * 1.15);
    const arc = Math.min(Math.PI * 0.72, opts.arcRad ?? (w / R));
    physicalWidth = R * arc;
    for (let i = 0; i < pos.count; i++) {
      const u = uv.getX(i) - 0.5;
      const theta = u * arc;
      pos.setX(i, Math.sin(theta) * R);
      pos.setZ(i, (1 - Math.cos(theta)) * R);
      metricUv[i * 2] = uv.getX(i) * physicalWidth;
      metricUv[i * 2 + 1] = uv.getY(i) * h;
    }
  } else if (opts.form === 'convex-column') {
    const R = Math.max(0.35, opts.radius ?? (w / Math.PI));
    const arc = Math.min(Math.PI * 2, opts.arcRad ?? Math.PI * 1.25);
    physicalWidth = R * arc;
    for (let i = 0; i < pos.count; i++) {
      const u = uv.getX(i) - 0.5;
      const theta = u * arc;
      pos.setX(i, Math.sin(theta) * R);
      pos.setZ(i, Math.cos(theta) * R - R);
      metricUv[i * 2] = uv.getX(i) * physicalWidth;
      metricUv[i * 2 + 1] = uv.getY(i) * h;
    }
  } else if (opts.form === 'overhead-ribbon') {
    const R = Math.max(w * 0.7, opts.radius ?? w * 0.95);
    const arc = Math.min(Math.PI * 0.85, opts.arcRad ?? (w / R));
    physicalWidth = R * arc;
    for (let i = 0; i < pos.count; i++) {
      const u = uv.getX(i) - 0.5;
      const theta = u * arc;
      // Forward-curving overhead fascia ribbon facing the audience (+Z).
      pos.setX(i, Math.sin(theta) * R);
      pos.setZ(i, -(1 - Math.cos(theta)) * R);
      metricUv[i * 2] = uv.getX(i) * physicalWidth;
      metricUv[i * 2 + 1] = uv.getY(i) * h;
    }
  } else {
    for (let i = 0; i < pos.count; i++) {
      metricUv[i * 2] = uv.getX(i) * w;
      metricUv[i * 2 + 1] = uv.getY(i) * h;
    }
  }

  geo.setAttribute('aMetricUv', new THREE.BufferAttribute(metricUv, 2));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Safe derivative-filtered 2D rectangular grid mask (`gx + gy - gx*gy`) with ordered clamp bounds
 * when derivative width exceeds 0.5 (Section 7.2 anti-moiré contract).
 */
export function evaluateFilteredGridCoverageCpu(
  coordX: number,
  coordY: number,
  fwX: number,
  fwY: number,
  barFractionX: number,
  barFractionY: number,
): number {
  const evalAxis = (c: number, fw: number, bar: number) => {
    const safeBar = Math.max(0.01, Math.min(0.99, bar));
    const safeFw = Math.max(1e-5, fw);
    if (safeFw >= 0.5) return safeBar; // fully minified analytic average
    const d = Math.abs(((c % 1) + 1) % 1 - 0.5);
    const halfBar = safeBar * 0.5;
    const edge0 = Math.max(0, halfBar - safeFw * 0.5);
    const edge1 = Math.min(0.5, halfBar + safeFw * 0.5);
    if (edge1 <= edge0 + 1e-6) return d <= halfBar ? 1 : 0;
    const t = Math.max(0, Math.min(1, (d - edge0) / (edge1 - edge0)));
    const sm = t * t * (3 - 2 * t);
    return 1 - sm;
  };
  const gx = evalAxis(coordX, fwX, barFractionX);
  const gy = evalAxis(coordY, fwY, barFractionY);
  return Math.max(0, Math.min(1, gx + gy - gx * gy));
}

const LED_ARCH_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  attribute vec2 aMetricUv;
  varying vec2 vUv;
  varying vec2 vMetricUv;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vMetricUv = aMetricUv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

const LED_ARCH_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  uniform float uTime;
  uniform float uBrightness;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uBass;
  uniform float uBeatPulse;
  uniform float uPitchM;
  uniform vec2 uCabinetSizeM;
  uniform float uOpenness; // 0 = solid Carbon panel, >0 = blow-through Vanish mesh

  varying vec2 vUv;
  varying vec2 vMetricUv;
  varying vec3 vWorld;

  float filteredBar1D(float coord, float fw, float barFrac) {
    float safeBar = clamp(barFrac, 0.01, 0.99);
    if (fw >= 0.5) return safeBar;
    float d = abs(fract(coord + 0.5) - 0.5);
    float halfBar = safeBar * 0.5;
    float e0 = max(0.0, halfBar - fw * 0.5);
    float e1 = min(0.5, halfBar + fw * 0.5);
    if (e1 <= e0 + 1e-5) return d <= halfBar ? 1.0 : 0.0;
    return 1.0 - smoothstep(e0, e1, d);
  }

  void main() {
    // Evaluate ALL screen-space derivatives BEFORE any branch or discard (GLSL ES 3.0).
    vec2 diodeCoord = vMetricUv / max(uPitchM, 0.002);
    vec2 diodeFw = max(fwidth(diodeCoord), vec2(1e-4));
    vec2 cabCoord = vMetricUv / max(uCabinetSizeM, vec2(0.1));
    vec2 cabFw = max(fwidth(cabCoord), vec2(1e-4));
    #include <clipping_planes_fragment>

    // Cabinet structural frame bars (always opaque even when video is black!).
    float cabBarX = filteredBar1D(cabCoord.x, cabFw.x, 0.036);
    float cabBarY = filteredBar1D(cabCoord.y, cabFw.y, 0.036);
    float frameCov = clamp(cabBarX + cabBarY - cabBarX * cabBarY, 0.0, 1.0);

    // Structural louver/diode bars (independent from luminous fill & video brightness!).
    float solidFrac = clamp(1.0 - uOpenness, 0.04, 1.0);
    float barFracY = clamp(solidFrac * 0.85, 0.06, 0.96);
    float barFracX = uOpenness > 0.01 ? clamp(solidFrac * 0.35, 0.04, 0.92) : 0.96;
    float meshX = filteredBar1D(diodeCoord.x, diodeFw.x, barFracX);
    float meshY = filteredBar1D(diodeCoord.y, diodeFw.y, barFracY);
    float diodeStructCov = uOpenness > 0.01 ? clamp(meshX + meshY - meshX * meshY, 0.0, 1.0) : 1.0;
    float structAlpha = clamp(max(frameCov, diodeStructCov), 0.0, 1.0);

    // Luminous diode emitter response (zero when brightness == 0 -> opaque frames still occlude cleanly!).
    vec3 emission = vec3(0.0);
    if (uBrightness > 0.001) {
      float wave = 0.5 + 0.5 * sin(vUv.x * 10.0 - uTime * 1.4 + sin(vUv.y * 5.0 + uTime * 0.8));
      float pulse = 0.72 + 0.38 * uBass + 0.30 * uBeatPulse;
      vec3 mediaCol = mix(uColorA, uColorB, clamp(vUv.x * 0.7 + wave * 0.3, 0.0, 1.0)) * (0.45 + 0.75 * wave) * pulse;
      float emitterCov = max(0.0, diodeStructCov * (1.0 - frameCov));
      // Subtle matte frame glint from neighboring media, zero emission when media is black.
      emission = mediaCol * (uBrightness * 0.82) * emitterCov;
    }
    vec3 frameDark = vec3(0.012, 0.014, 0.018) * frameCov;
    vec3 premulLinear = emission + frameDark;

    if (uOpenness > 0.01) {
      // Coverage-aware premultiplied composition with separate desktop HDR vs direct XR contracts.
      #if defined( TONE_MAPPING )
        vec3 uncovered = premulLinear / max(structAlpha, 0.04);
        gl_FragColor = vec4(uncovered, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor = vec4(gl_FragColor.rgb * structAlpha, structAlpha);
      #else
        gl_FragColor = vec4(premulLinear, structAlpha);
      #endif
    } else {
      gl_FragColor = vec4(premulLinear, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  }
`;

export interface OpticalSceneryFrameInputs {
  readonly timeSec: number;
  readonly ledMode: number;
  readonly ledBrightness: number;
  readonly ledSpeed: number;
  readonly ledPhaseOffset: number;
  readonly primaryColor: THREE.Color;
  readonly accentColor: THREE.Color;
  readonly bass: number;
  readonly mid: number;
  readonly high: number;
  readonly beatPulse: number;
  readonly previewMaster: number;
  readonly blackout: boolean;
  readonly backdropGain?: number;
  readonly heroBeams?: readonly {
    origin: THREE.Vector3;
    axis: THREE.Vector3;
    basisX: THREE.Vector3;
    basisY: THREE.Vector3;
    r: number;
    g: number;
    b: number;
    intensity: number;
    lensRadius: number;
    slope: number;
    goboSlot: number;
    goboRotRad: number;
  }[];
  readonly laserPlanes?: readonly {
    origin: THREE.Vector3;
    normal: THREE.Vector3;
    r: number;
    g: number;
    b: number;
    intensity: number;
  }[];
  readonly customMediaSource?: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | null;
}

export interface OpticalSceneryStats {
  readonly presetId: OpticalSceneryPresetId;
  readonly active: boolean;
  readonly ledSurfaceCount: number;
  readonly scrimCount: number;
  readonly velvetCount: number;
  readonly hasCyclorama: boolean;
  readonly hasPerimeterSkirt: boolean;
  readonly velvetTextureAllocated: boolean;
  readonly spillSource: LedZoneSpillRecord['source'];
  readonly spillGain: number;
}

export class OpticalScenerySystem {
  readonly group = withExportRole(new THREE.Group(), 'preview');
  readonly spillRecord: LedZoneSpillRecord = createLedZoneSpillRecord();
  readonly spillUniforms: LedSpillSharedUniforms = createLedSpillSharedUniforms(this.spillRecord);
  readonly mediaSampler = new LedMediaZoneSampler();

  private presetId: OpticalSceneryPresetId = 'none';
  private tier: RenderTier = 'high';
  private ledMeshes: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private scrims: TheatricalScrimHandle[] = [];
  private velvetMeshes: THREE.Mesh[] = [];
  private velvetMaterials: THREE.MeshPhysicalMaterial[] = [];
  private velvetWeaveTex: THREE.DataTexture | null = null;
  private cyclorama: CycloramaHandle | null = null;
  private perimeterSkirt: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  private attachedDeckMat: THREE.MeshStandardMaterial | null = null;
  private goboTextures: GoboTextureHandle | null = null;

  constructor(private readonly scene: THREE.Scene, tier: RenderTier = 'high') {
    this.tier = tier;
    this.group.name = 'Concert optical scenery';
    this.scene.add(this.group);
  }

  setQuality(tier: RenderTier): void {
    this.tier = tier;
    for (const s of this.scrims) {
      s.mesh.material.uniforms.uSwayScale.value = tier === 'low' ? 0.5 : 1.0;
    }
  }

  bindGoboTextures(handle: GoboTextureHandle | null): void {
    this.goboTextures = handle;
    for (const scrim of this.scrims) {
      this.applyGoboToScrim(scrim.mesh.material);
    }
  }

  private applyGoboToScrim(mat: THREE.ShaderMaterial): void {
    const defines: Record<string, number> = {};
    if (this.goboTextures) {
      if (this.goboTextures.mode === 'array') {
        defines.USE_GOBO_ARRAY = 1;
        mat.uniforms.uGoboArray = { value: this.goboTextures.texture };
        delete mat.uniforms.uGoboAtlas;
      } else {
        defines.USE_GOBO_PACKED = 1;
        mat.uniforms.uGoboAtlas = { value: this.goboTextures.texture };
        delete mat.uniforms.uGoboArray;
      }
      mat.uniforms.uGoboAverages = { value: this.goboTextures.layerAverages };
    } else {
      delete mat.uniforms.uGoboArray;
      delete mat.uniforms.uGoboAtlas;
      delete mat.uniforms.uGoboAverages;
    }
    mat.defines = defines;
    mat.needsUpdate = true;
  }

  private createLedArchMesh(
    name: string,
    opts: ParametricLedGeometryOptions,
    presetId: LedProductPresetId,
    pos: THREE.Vector3,
    yawRad = 0,
    artisticTransparency?: number,
  ): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
    const preset = LED_PRODUCT_PRESETS[presetId];
    const openness = presetId === 'generic-mesh' && artisticTransparency !== undefined
      ? Math.max(0.35, Math.min(0.85, artisticTransparency))
      : preset.transparency;
    const geo = buildParametricLedGeometry(opts);
    const transparent = openness > 0.01;
    const mat = new THREE.ShaderMaterial({
      clipping: true,
      vertexShader: LED_ARCH_VERT,
      fragmentShader: LED_ARCH_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uBrightness: { value: 0 },
        uColorA: { value: new THREE.Color(0x00f0ff) },
        uColorB: { value: new THREE.Color(0xff00aa) },
        uBass: { value: 0 },
        uBeatPulse: { value: 0 },
        uPitchM: { value: preset.pitchMm / 1000 },
        uCabinetSizeM: { value: new THREE.Vector2(preset.cabinetMm[0] / 1000, preset.cabinetMm[1] / 1000) },
        uOpenness: { value: openness },
      },
      transparent,
      depthTest: true,
      depthWrite: !transparent,
      premultipliedAlpha: transparent,
      ...(transparent
        ? {
            blending: THREE.CustomBlending,
            blendSrc: THREE.OneFactor,
            blendDst: THREE.OneMinusSrcAlphaFactor,
            blendEquation: THREE.AddEquation,
          }
        : {}),
      side: THREE.DoubleSide,
      toneMapped: true,
    });
    const mesh = withExportRole(new THREE.Mesh(geo, mat), 'preview');
    mesh.name = name;
    mesh.position.copy(pos);
    mesh.rotation.y = yawRad;
    mesh.renderOrder = transparent ? 20 : 0;
    this.group.add(mesh);
    this.ledMeshes.push(mesh);
    return mesh;
  }

  private ensureVelvetWeaveTexture(): THREE.DataTexture {
    if (!this.velvetWeaveTex) {
      this.velvetWeaveTex = createVelvetWeaveTexture();
    }
    return this.velvetWeaveTex;
  }

  private addVelvetCurtains(
    rig: RigConfig,
    colorHex: number,
    sheenHex: number,
    includeBorder = true,
  ): void {
    const tex = this.ensureVelvetWeaveTexture();
    const mat = createPleatedVelvetMaterial(colorHex, sheenHex, tex);
    this.velvetMaterials.push(mat);

    const folds = this.tier === 'low' ? 24 : 36;
    const sw = rig.stageWidth;
    const sd = rig.stageDepth;
    const legH = Math.min(9.2, Math.max(5.2, rig.stageHeight + 6.4));
    const legGeo = buildPleatedVelvetGeometry(2.2, legH, folds, 0.09);

    for (const side of [-1, 1]) {
      const leg = withExportRole(new THREE.Mesh(legGeo, mat), 'preview');
      leg.name = `Pleated velvet leg ${side < 0 ? 'left' : 'right'}`;
      leg.position.set(side * (sw * 0.5 + 0.55), rig.stageHeight + legH * 0.5, sd * 0.34);
      leg.rotation.y = -side * 0.16;
      this.group.add(leg);
      this.velvetMeshes.push(leg);
    }

    if (includeBorder) {
      const borderGeo = buildPleatedVelvetGeometry(sw + 1.8, 1.45, Math.min(48, folds + 8), 0.07);
      const border = withExportRole(new THREE.Mesh(borderGeo, mat), 'preview');
      border.name = 'Pleated velvet upper valance';
      border.position.set(0, rig.stageHeight + legH - 0.55, sd * 0.36);
      this.group.add(border);
      this.velvetMeshes.push(border);
    }
  }

  private clearGeometry(keepVelvetTexture = false): void {
    for (const m of this.ledMeshes) {
      m.removeFromParent();
      m.geometry.dispose();
      m.material.dispose();
    }
    this.ledMeshes = [];

    for (const s of this.scrims) s.dispose();
    this.scrims = [];

    const seenGeo = new Set<THREE.BufferGeometry>();
    for (const m of this.velvetMeshes) {
      m.removeFromParent();
      if (!seenGeo.has(m.geometry)) {
        seenGeo.add(m.geometry);
        m.geometry.dispose();
      }
    }
    this.velvetMeshes = [];
    for (const mat of this.velvetMaterials) mat.dispose();
    this.velvetMaterials = [];

    if (!keepVelvetTexture && this.velvetWeaveTex) {
      this.velvetWeaveTex.dispose();
      this.velvetWeaveTex = null;
    }

    if (this.cyclorama) {
      this.cyclorama.dispose();
      this.cyclorama = null;
    }
    if (this.perimeterSkirt) {
      this.perimeterSkirt.removeFromParent();
      this.perimeterSkirt.geometry.dispose();
      this.perimeterSkirt.material.dispose();
      this.perimeterSkirt = null;
    }
  }

  /**
   * Rebuild optical scenery for the active rig & preset.
   * Preset `'none'` allocates 0 textures, 0 meshes, and detaches deck spill hooks (preserving Arena baseline!).
   */
  rebuild(
    rig: RigConfig,
    presetId: OpticalSceneryPresetId,
    stageDeckMat: THREE.MeshStandardMaterial | null,
  ): void {
    const needsVelvet = presetId === 'fox-theatre' || presetId === 'standrews-club' || presetId === 'integrated-cutaway';
    this.clearGeometry(needsVelvet);
    this.presetId = presetId;

    if (this.attachedDeckMat && this.attachedDeckMat !== stageDeckMat) {
      detachLedSpillReceiverHook(this.attachedDeckMat);
      this.attachedDeckMat = null;
    }

    if (presetId === 'none') {
      if (this.attachedDeckMat) {
        detachLedSpillReceiverHook(this.attachedDeckMat);
        this.attachedDeckMat = null;
      }
      clearLedZoneSpill(this.spillRecord);
      syncLedSpillUniforms(this.spillUniforms, this.spillRecord);
      return;
    }

    const sw = rig.stageWidth;
    const sd = rig.stageDepth;
    const sh = rig.stageHeight;
    const wallW = Math.min(sw * 0.92, Math.max(8, rig.ledWall.width || sw * 0.8));
    const wallH = Math.max(4.0, rig.ledWall.height || 5.8);
    const wallY = sh + wallH * 0.5 + 0.35;
    const wallZ = -sd * 0.5 + 0.35;

    this.spillRecord.proxy.center.set(0, wallY, wallZ);
    this.spillRecord.proxy.right.set(1, 0, 0);
    this.spillRecord.proxy.up.set(0, 1, 0);
    this.spillRecord.proxy.normal.set(0, 0, 1);
    this.spillRecord.proxy.halfWidth = wallW * 0.5;
    this.spillRecord.proxy.halfHeight = wallH * 0.5;

    if (stageDeckMat) {
      attachLedSpillReceiverHook(stageDeckMat, this.spillUniforms);
      this.attachedDeckMat = stageDeckMat;
    }

    switch (presetId) {
      case 'fox-theatre': {
        this.addVelvetCurtains(rig, 0x4a0c19, 0x822036, true);
        const scrim = createTheatricalScrim('white-sharkstooth', Math.min(sw * 0.84, 13), Math.min(6.4, wallH + 0.6), new THREE.Vector3(0, sh + 3.2, sd * 0.24));
        this.applyGoboToScrim(scrim.mesh.material);
        this.group.add(scrim.mesh);
        this.scrims.push(scrim);

        this.cyclorama = createMatteCyclorama(sw * 0.94, Math.min(7.8, wallH + 1.4), sw * 1.45, new THREE.Vector3(0, sh + 3.8, -sd * 0.48));
        this.group.add(this.cyclorama.mesh);
        break;
      }

      case 'russell-warehouse': {
        this.createLedArchMesh(
          'Blow-through Vanish V8S mesh wall',
          { form: 'transparent-mesh', width: Math.min(sw * 0.78, 12), height: Math.min(5.2, wallH) },
          'roe-v8s',
          new THREE.Vector3(0, sh + 2.8, sd * 0.14),
        );
        this.createLedArchMesh(
          'Overhead LED fascia ribbon',
          { form: 'overhead-ribbon', width: Math.min(sw * 0.92, 16), height: 1.15, radius: sw * 0.85 },
          'roe-cb5',
          new THREE.Vector3(0, sh + wallH + 1.15, sd * 0.22),
        );
        this.perimeterSkirt = createLedPerimeterSkirt(wallW, wallH, this.spillUniforms, 1.05);
        this.perimeterSkirt.position.set(0, wallY, wallZ + 0.04);
        this.group.add(this.perimeterSkirt);
        break;
      }

      case 'standrews-club': {
        this.addVelvetCurtains(rig, 0x0e0f14, 0x262936, false);
        const scrim = createTheatricalScrim('black-sharkstooth', Math.min(sw * 0.82, 9.5), Math.min(4.8, wallH), new THREE.Vector3(0, sh + 2.5, sd * 0.18));
        this.applyGoboToScrim(scrim.mesh.material);
        this.group.add(scrim.mesh);
        this.scrims.push(scrim);
        break;
      }

      case 'hart-plaza': {
        this.createLedArchMesh(
          'Concave Carbon CB5 backdrop arc',
          { form: 'concave-arc', width: Math.min(sw * 0.92, 18), height: Math.min(6.4, wallH), radius: Math.max(14, sw * 1.1) },
          'roe-cb5',
          new THREE.Vector3(0, wallY, wallZ + 0.45),
        );
        for (const side of [-1, 1]) {
          this.createLedArchMesh(
            `Convex LED column ${side < 0 ? 'left' : 'right'}`,
            { form: 'convex-column', width: 2.2, height: Math.min(6.0, wallH), radius: 0.72, arcRad: Math.PI * 1.1 },
            'roe-cb3',
            new THREE.Vector3(side * (sw * 0.46), wallY - 0.15, sd * 0.12),
            -side * 0.35,
          );
        }
        this.perimeterSkirt = createLedPerimeterSkirt(wallW, wallH, this.spillUniforms, 1.25);
        this.perimeterSkirt.position.set(0, wallY, wallZ + 0.08);
        this.group.add(this.perimeterSkirt);
        break;
      }

      case 'signal-tower': {
        const gauze = createTheatricalScrim('silver-gauze', Math.min(sw * 0.72, 12), Math.min(5.6, wallH), new THREE.Vector3(0, sh + 3.1, sd * 0.18));
        this.applyGoboToScrim(gauze.mesh.material);
        this.group.add(gauze.mesh);
        this.scrims.push(gauze);
        this.perimeterSkirt = createLedPerimeterSkirt(wallW, wallH, this.spillUniforms, 1.15);
        this.perimeterSkirt.position.set(0, wallY, wallZ + 0.06);
        this.group.add(this.perimeterSkirt);
        break;
      }

      case 'integrated-cutaway': {
        // Complete concert cutaway combining all optical scenery elements for acceptance verification.
        this.addVelvetCurtains(rig, 0x4a0c19, 0x822036, true);
        this.createLedArchMesh(
          'Concave Carbon CB5 arc',
          { form: 'concave-arc', width: Math.min(sw * 0.86, 15), height: Math.min(5.8, wallH), radius: Math.max(12, sw * 1.1) },
          'roe-cb5',
          new THREE.Vector3(0, wallY, wallZ + 0.55),
        );
        this.createLedArchMesh(
          'Transparent Vanish V8S mesh',
          { form: 'transparent-mesh', width: Math.min(sw * 0.55, 8.5), height: Math.min(4.8, wallH * 0.85) },
          'roe-v8s',
          new THREE.Vector3(-sw * 0.18, sh + 2.6, sd * 0.06),
        );
        this.createLedArchMesh(
          'Overhead fascia ribbon',
          { form: 'overhead-ribbon', width: Math.min(sw * 0.90, 15), height: 1.05, radius: sw * 0.92 },
          'roe-cb3',
          new THREE.Vector3(0, sh + wallH + 1.0, sd * 0.20),
        );
        const scrim = createTheatricalScrim('silver-gauze', Math.min(sw * 0.52, 8.0), Math.min(4.8, wallH * 0.85), new THREE.Vector3(sw * 0.18, sh + 2.6, sd * 0.22));
        this.applyGoboToScrim(scrim.mesh.material);
        this.group.add(scrim.mesh);
        this.scrims.push(scrim);
        this.cyclorama = createMatteCyclorama(sw * 0.96, Math.min(7.5, wallH + 1.2), sw * 1.5, new THREE.Vector3(0, sh + 3.8, -sd * 0.52));
        this.group.add(this.cyclorama.mesh);
        this.perimeterSkirt = createLedPerimeterSkirt(wallW, wallH, this.spillUniforms, 1.10);
        this.perimeterSkirt.position.set(0, wallY, wallZ + 0.10);
        this.group.add(this.perimeterSkirt);
        break;
      }
    }
  }

  update(frame: OpticalSceneryFrameInputs): void {
    const backdrop = frame.backdropGain ?? 1;
    if (this.presetId === 'none') return;
    const blackout = frame.blackout || frame.previewMaster <= 0.001;
    const nowMs = frame.timeSec * 1000;

    if (blackout) {
      clearLedZoneSpill(this.spillRecord);
    } else if (frame.ledMode === 7 && frame.customMediaSource) {
      const ok = this.mediaSampler.sampleMedia(frame.customMediaSource, nowMs, frame.ledBrightness * frame.previewMaster, false, this.spillRecord);
      if (!ok) {
        evaluateProceduralLedZones(this.spillRecord, {
          mode: 6,
          brightness: frame.ledBrightness * frame.previewMaster,
          time: frame.timeSec,
          speed: frame.ledSpeed,
          phaseOffset: frame.ledPhaseOffset,
          colorA: frame.primaryColor,
          colorB: frame.accentColor,
          bass: frame.bass,
          mid: frame.mid,
          high: frame.high,
          beatPulse: frame.beatPulse,
          blackout: false,
        }, nowMs);
      }
    } else {
      evaluateProceduralLedZones(this.spillRecord, {
        mode: frame.ledMode,
        brightness: frame.ledBrightness * frame.previewMaster,
        time: frame.timeSec,
        speed: frame.ledSpeed,
        phaseOffset: frame.ledPhaseOffset,
        colorA: frame.primaryColor,
        colorB: frame.accentColor,
        bass: frame.bass,
        mid: frame.mid,
        high: frame.high,
        beatPulse: frame.beatPulse,
        blackout: false,
      }, nowMs);
    }
    syncLedSpillUniforms(this.spillUniforms, this.spillRecord);

    const ledBright = blackout ? 0 : Math.max(0, frame.ledBrightness * frame.previewMaster);
    for (const mesh of this.ledMeshes) {
      const u = mesh.material.uniforms;
      u.uTime.value = frame.timeSec;
      u.uBrightness.value = ledBright;
      (u.uColorA.value as THREE.Color).copy(frame.primaryColor);
      (u.uColorB.value as THREE.Color).copy(frame.accentColor);
      u.uBass.value = frame.bass;
      u.uBeatPulse.value = frame.beatPulse;
    }

    if (this.perimeterSkirt) {
      this.perimeterSkirt.visible = !blackout && this.spillUniforms.uLedSpillGain.value > 0.001;
    }

    if (this.cyclorama) {
      this.cyclorama.uniforms.uCycTopColor.value.copy(frame.primaryColor).multiplyScalar(0.55);
      this.cyclorama.uniforms.uCycBottomColor.value.copy(frame.accentColor).multiplyScalar(0.62);
      this.cyclorama.uniforms.uCycIntensity.value = blackout ? 0 : backdrop * frame.previewMaster * (0.35 + 0.35 * frame.ledBrightness);
    }

    const beams = frame.heroBeams ?? [];
    const lasers = frame.laserPlanes ?? [];
    const bCount = Math.min(4, beams.length);
    let beamSum = 0;
    for (let i = 0; i < bCount; i++) beamSum += Math.max(0, beams[i].intensity);
    const scrimGain = this.presetId === 'fox-theatre'
      ? Math.min(backdrop, 0.3 + 0.9 * Math.min(1, beamSum))
      : backdrop;
    for (const scrim of this.scrims) {
      const u = scrim.mesh.material.uniforms;
      u.uTime.value = frame.timeSec;
      u.uMasterGate.value = blackout ? 0 : frame.previewMaster;
      (u.uFrontWashColor.value as THREE.Color).copy(frame.primaryColor).lerp(frame.accentColor, 0.35);
      u.uFrontWashIntensity.value = blackout ? 0 : scrimGain * (0.14 + 0.24 * frame.bass + 0.16 * frame.beatPulse);

      u.uHeroBeamCount.value = bCount;
      const origins = u.uBeamOrigin.value as THREE.Vector3[];
      const axes = u.uBeamAxis.value as THREE.Vector3[];
      const bx = u.uBeamBasisX.value as THREE.Vector3[];
      const by = u.uBeamBasisY.value as THREE.Vector3[];
      const cp = u.uBeamColorPower.value as THREE.Vector4[];
      const opt = u.uBeamOptics.value as THREE.Vector4[];
      for (let i = 0; i < bCount; i++) {
        const b = beams[i];
        origins[i].copy(b.origin);
        axes[i].copy(b.axis);
        bx[i].copy(b.basisX);
        by[i].copy(b.basisY);
        cp[i].set(b.r, b.g, b.b, b.intensity);
        opt[i].set(b.lensRadius, b.slope, b.goboSlot, b.goboRotRad);
      }

      const lCount = Math.min(2, lasers.length);
      u.uLaserCount.value = lCount;
      const lOrigins = u.uLaserOrigin.value as THREE.Vector3[];
      const lNormals = u.uLaserNormal.value as THREE.Vector3[];
      const lCp = u.uLaserColorPower.value as THREE.Vector4[];
      for (let j = 0; j < lCount; j++) {
        const l = lasers[j];
        lOrigins[j].copy(l.origin);
        lNormals[j].copy(l.normal);
        lCp[j].set(l.r, l.g, l.b, l.intensity);
      }
    }
  }

  getActiveScrimPlanes(): readonly FiniteScrimPlane[] {
    return this.scrims.map((s) => s.plane);
  }

  onContextRestored(): void {
    this.mediaSampler.reset();
    if (this.velvetWeaveTex) this.velvetWeaveTex.needsUpdate = true;
  }

  getStats(): OpticalSceneryStats {
    return {
      presetId: this.presetId,
      active: this.presetId !== 'none',
      ledSurfaceCount: this.ledMeshes.length,
      scrimCount: this.scrims.length,
      velvetCount: this.velvetMeshes.length,
      hasCyclorama: this.cyclorama !== null,
      hasPerimeterSkirt: this.perimeterSkirt !== null,
      velvetTextureAllocated: this.velvetWeaveTex !== null,
      spillSource: this.spillRecord.source,
      spillGain: this.spillUniforms.uLedSpillGain.value,
    };
  }

  dispose(): void {
    this.clearGeometry(false);
    if (this.attachedDeckMat) {
      detachLedSpillReceiverHook(this.attachedDeckMat);
      this.attachedDeckMat = null;
    }
    this.mediaSampler.dispose();
    this.group.removeFromParent();
  }
}

/** Resolve default optical scenery preset for Detroit Concert acts (zero schema bump). */
export function resolveDetroitOpticalSceneryPreset(actId: string | null | undefined): OpticalSceneryPresetId {
  switch (actId) {
    case 'detroit-act-1': return 'fox-theatre';
    case 'detroit-act-2': return 'russell-warehouse';
    case 'detroit-act-3': return 'standrews-club';
    case 'detroit-act-4':
    case 'detroit-act-7': return 'signal-tower';
    case 'detroit-act-5': return 'hart-plaza';
    default: return 'none';
  }
}
