import * as THREE from 'three';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import type { RenderTier } from './hardwareMaterials';
import type { CinematicDepthFlags } from './qualityPolicy';
import {
  resolveEffectiveAa,
  resolveEffectiveBloomScale,
  resolveEffectiveLookOutput,
  type RenderSettings,
} from './renderSettings';
import type {
  CinematicEngineBindings,
  CinematicPassTimingsMs,
  CinematicPipelineDiagnostics,
  PostPipelineCreateOptions,
} from './engineRuntime';
import { ScaledBloomPass, STAGEFORGE_FXAA_SHADER } from './enginePost';
import { FX_LAYER_MASK, FxLayerSplitter } from './fxLayerSplit';
import { BeamVolumeCoverage } from './beamVolume';
import {
  disableDepthFxUniforms,
  syncDepthFxMaterials,
  updateDepthFxUniforms,
} from './depthAwareFx';
import { ContactAoPass } from './contactAoPass';
import { HeroShadowsController } from './heroShadows';
import { activeGpuTimerContexts } from './gpuTimer';

/** Sentinel checked by `scripts/check-bundle.mjs` to enforce 100% lazy loading (0 B in startup closures). */
export const CINEMATIC_PIPELINE_SENTINEL = 'stageforge.cinematic.pipeline.v1';

/** Unified EL8 offscreen render-target memory cap (256 MiB). */
export const CINEMATIC_MAX_RT_BYTES = 256 * 1024 * 1024;
/**
 * Two 2048x2048 Three.js r187 WebGLShadowMap targets for Hero Shadows (`sideFills[0..1]`).
 * H1: Each r187 SpotLight shadow map allocates an RGBA8 WebGLRenderTarget (4 B/px) plus a
 * 32-bit DepthTexture (4 B/px) = 8 B/px -> 64 MiB total for 2 maps (1-to-1 with real VRAM).
 */
export const HERO_SHADOWS_MAP_BYTES = 2 * 2048 * 2048 * 8;

export interface CinematicLedgerInput {
  readonly samples: number;
  readonly depthFx: boolean;
  readonly contactAo: boolean;
  readonly heroShadows: boolean;
  readonly bloomScale: 1 | 0.5 | 0;
  readonly bloomAllocated: boolean;
  /** Whether FXAA is active (allocates one single 8 B/px depth-less `postPingRT`). Defaults to `samples === 0`. */
  readonly fxaaActive?: boolean;
  /** Include the default canvas framebuffer (RGBA8 + D24S8 = 8 B/px). Default true. */
  readonly includeDefaultCanvas?: boolean;
  /** Additional caller-owned pixel buffers (e.g. stillCapture's 2D outCanvas = 4 B/px). */
  readonly extraBytes?: number;
}

export interface CinematicMemoryPlan {
  readonly width: number;
  readonly height: number;
  readonly samples: number;
  readonly fxaaActive: boolean;
  readonly depthFx: boolean;
  readonly contactAo: boolean;
  readonly heroShadows: boolean;
  readonly bloomScale: 1 | 0.5 | 0;
  readonly estimatedBytes: number;
  readonly downgradeNotices: readonly string[];
}

/**
 * Pure EL8 render-target memory ledger for the Cinematic depth pipeline (1-to-1 with real allocations).
 *
 * Pass E runs directly from `activeSceneRT` -> optional in-place `ScaledBloomPass` -> `OutputPass` ->
 * optional `FXAA` using AT MOST ONE depth-less `postPingRT` (8 B/px, allocated ONLY when FXAA is active;
 * zero EffectComposer ping-pong clone, zero redundant `SceneInputCompositePass` copy — R2-M1):
 * - At 4K (`3840x2160`) with FXAA (`samples = 0`, `fxaaActive = true`, bloom off):
 *   - `sceneRT` (RGBA16F 8 B + Depth24/32 4 B) = 12 B/px
 *   - `postPingRT` (single depth-less RGBA16F for OutputPass -> FXAA) = 8 B/px
 *   - default canvas framebuffer (RGBA8 + D24S8) = 8 B/px
 *   - `linDepthRT` (1/2-res R16F = 2 * 0.25) = 0.5 B/px
 *   - `aoRT` + blur ping (1/2-res 2 * R8 * 0.25) = 0.5 B/px
 *   Total = 29.0 B/px (~229.4 MiB at 4K <= 256 MiB cap).
 * - When `samples > 0` (MSAA 2x, `fxaaActive = false`):
 *   - `sceneRT` (color 8*(samples+1) + depth 4*(samples+1)) = 36 B/px
 *   - `fxRT` (single-sample RGBA16F color-only sharing `sceneRT.depthTexture`, 0 extra depth) = 8 B/px
 *   - `postPingRT` = 0 B/px (not allocated when FXAA is off; OutputPass renders straight to screen!)
 */
export function cinematicTargetBytes(
  width: number,
  height: number,
  input: CinematicLedgerInput,
): number {
  const w = Math.max(2, Math.round(width));
  const h = Math.max(2, Math.round(height));
  const px = w * h;
  const samples = Math.max(0, Math.round(input.samples));
  const fxaaActive = input.fxaaActive ?? (samples === 0);

  const sceneColorPerPx = samples > 0 ? 8 * (samples + 1) : 8;
  const sceneDepthPerPx = samples > 0 ? 4 * (samples + 1) : 4;
  let bytes = px * (sceneColorPerPx + sceneDepthPerPx);

  // H1: Single-sample resolved FX target (color-only RGBA16F, shares sceneRT.depthTexture) only when MSAA > 0.
  if (samples > 0) {
    bytes += px * 8;
  }

  // R2-M1: Single depth-less postPingRT (8 B/px RGBA16F) allocated ONLY when FXAA follows OutputPass.
  if (fxaaActive) {
    bytes += px * 8;
  }

  if (input.includeDefaultCanvas !== false) {
    // Resized default WebGL canvas backbuffer (RGBA8 + D24S8 = 8 B/px).
    bytes += px * 8;
  }

  const halfW = Math.max(2, Math.ceil(w * 0.5));
  const halfH = Math.max(2, Math.ceil(h * 0.5));
  const halfPx = halfW * halfH;

  if (input.depthFx || input.contactAo) {
    // Half-res R16F linear view-space depth target (2 B/px).
    bytes += halfPx * 2;
  }
  if (input.contactAo) {
    // Half-res R8 AO raw + bilateral blur ping target (2 * 1 B/px).
    bytes += halfPx * 2;
  }
  if (input.heroShadows) {
    bytes += HERO_SHADOWS_MAP_BYTES;
  }

  if (input.bloomAllocated && input.bloomScale > 0) {
    let rx = Math.max(1, Math.round((w * input.bloomScale) / 2));
    let ry = Math.max(1, Math.round((h * input.bloomScale) / 2));
    bytes += rx * ry * 8;
    for (let i = 0; i < 5; i++) {
      bytes += 2 * rx * ry * 8;
      rx = Math.max(1, Math.round(rx / 2));
      ry = Math.max(1, Math.round(ry / 2));
    }
  }

  if (typeof input.extraBytes === 'number' && Number.isFinite(input.extraBytes) && input.extraBytes > 0) {
    bytes += Math.round(input.extraBytes);
  }
  return bytes;
}

/**
 * Deterministic EL8 memory-cap resolver.
 * Strictly follows the locked downgrade order: MSAA (falling back to FXAA) -> Hero Shadows -> bloom to half
 * resolution -> Contact AO -> Depth FX -> bloom off. The cheap-to-lose items go first so Contact AO and soft beams
 * survive on 1440p and larger screens. It produces explicit user-visible downgrade notices whenever a feature is stepped down.
 */
export function resolveCinematicMemoryPlan(
  width: number,
  height: number,
  requested: CinematicLedgerInput,
  capBytes = CINEMATIC_MAX_RT_BYTES,
): CinematicMemoryPlan {
  const w = Math.max(2, Math.round(width));
  const h = Math.max(2, Math.round(height));
  let samples = Math.max(0, Math.round(requested.samples));
  let fxaaActive = requested.fxaaActive ?? (samples === 0);
  let depthFx = Boolean(requested.depthFx);
  let contactAo = Boolean(requested.contactAo);
  let heroShadows = Boolean(requested.heroShadows);
  let bloomScale: 1 | 0.5 | 0 = requested.bloomAllocated ? requested.bloomScale : 0;
  const notices: string[] = [];

  const measure = () => cinematicTargetBytes(w, h, {
    samples,
    fxaaActive,
    depthFx,
    contactAo,
    heroShadows,
    bloomScale,
    bloomAllocated: bloomScale > 0,
    includeDefaultCanvas: requested.includeDefaultCanvas,
    extraBytes: requested.extraBytes,
  });

  if (measure() > capBytes && samples > 0) {
    samples = 0;
    fxaaActive = true;
    notices.push('Stepped MSAA down to FXAA (256 MiB VRAM cap)');
  }
  if (measure() > capBytes && heroShadows) {
    heroShadows = false;
    notices.push('Rendered without Hero Shadows (256 MiB VRAM cap)');
  }
  if (measure() > capBytes && bloomScale === 1) {
    bloomScale = 0.5;
    notices.push('Stepped bloom down to half resolution (256 MiB VRAM cap)');
  }
  if (measure() > capBytes && contactAo) {
    contactAo = false;
    notices.push('Rendered without Contact AO (256 MiB VRAM cap)');
  }
  if (measure() > capBytes && depthFx) {
    depthFx = false;
    notices.push('Rendered without Depth-Aware FX (256 MiB VRAM cap)');
  }
  if (measure() > capBytes && bloomScale > 0) {
    bloomScale = 0;
    notices.push('Rendered without bloom (256 MiB VRAM cap)');
  }

  return {
    width: w,
    height: h,
    samples,
    fxaaActive,
    depthFx,
    contactAo,
    heroShadows,
    bloomScale,
    estimatedBytes: measure(),
    downgradeNotices: notices,
  };
}

/** Optional E2 plug-in contract for Contact AO inside Pass C (applied to opaque target BEFORE Pass D). */
export interface ContactAoStageLike {
  setSize(drawWidth: number, drawHeight: number): void;
  /**
   * Compute half-res AO from `linDepthTexture` and apply it multiplicatively onto `targetRT`
   * (always single-sample, preserving its depth buffer) BEFORE Pass D so Contact AO never
   * darkens volumetric beams or additive FX (EL6).
   */
  renderAndApply(
    renderer: THREE.WebGLRenderer,
    linDepthTexture: THREE.Texture,
    camera: THREE.Camera,
    targetRT: THREE.WebGLRenderTarget,
  ): void;
  releaseLostContextBindings?(): void;
  dispose(): void;
}

type CinematicPassKey = 'opaque' | 'depthAo' | 'fx' | 'shadows' | 'post';

interface DisjointTimerExtLike {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}

interface PendingPassQuery {
  readonly key: CinematicPassKey;
  readonly query: WebGLQuery;
}

const MAX_PENDING_PASS_QUERIES = 20;
/** L2: Sample GPU per-pass timer queries on frame 0 and 1-in-30 frames (~2 Hz at 60 fps) to avoid steady-state query churn. */
const PASS_TIMER_GPU_SAMPLE_STRIDE = 30;

/**
 * Non-overlapping per-pass GPU / CPU timer for Cinematic Depth (EL7 / EL13 / L1 / L2).
 * Coordinates with `gpuTimer.ts`'s context lock so it never collides with whole-frame
 * `measureFrames()` GPU queries or clears `GPU_DISJOINT_EXT` while `GpuTimerRing` owns the context.
 */
class CinematicPassTimer {
  private gl: WebGL2RenderingContext | null = null;
  private ext: DisjointTimerExtLike | null = null;
  private readonly pending: PendingPassQuery[] = [];
  private activeKey: CinematicPassKey | null = null;
  private activeCpuStart = 0;
  private activeUsesGpu = false;
  private frameCounter = 0;
  private sampleGpuThisFrame = false;
  private gpuSuspended = false;
  private hasGpuSamples = false;
  private hasCpuSamples = false;
  private readonly gpuMs: Record<CinematicPassKey, number | null> = {
    opaque: null,
    depthAo: null,
    fx: null,
    shadows: null,
    post: null,
  };
  private readonly cpuMs: Record<CinematicPassKey, number | null> = {
    opaque: null,
    depthAo: null,
    fx: null,
    shadows: null,
    post: null,
  };

  constructor(renderer: THREE.WebGLRenderer) {
    this.attachContext(renderer);
  }

  public attachContext(renderer: THREE.WebGLRenderer): void {
    const rawGl = typeof renderer.getContext === 'function' ? renderer.getContext() : null;
    if (!rawGl || typeof (rawGl as WebGL2RenderingContext).createQuery !== 'function') {
      this.gl = null;
      this.ext = null;
      return;
    }
    const gl2 = rawGl as WebGL2RenderingContext;
    const ext = gl2.getExtension('EXT_disjoint_timer_query_webgl2') as DisjointTimerExtLike | null;
    this.gl = ext ? gl2 : null;
    this.ext = ext;
  }

  public beginFrame(): void {
    const gl = this.gl;
    const busy = Boolean(gl && activeGpuTimerContexts.has(gl));
    if (busy) {
      // L1: Never read GPU_DISJOINT_EXT or issue queries while StageEngine's measureFrames() holds the timer.
      if (this.pending.length > 0) this.discardPending();
      this.gpuSuspended = true;
      this.sampleGpuThisFrame = false;
      return;
    }
    this.poll();
    // L2: Sample GPU queries on frame 0 and once every PASS_TIMER_GPU_SAMPLE_STRIDE frames.
    this.sampleGpuThisFrame = (this.frameCounter % PASS_TIMER_GPU_SAMPLE_STRIDE) === 0;
    this.frameCounter++;
  }

  public poll(): void {
    const gl = this.gl;
    const ext = this.ext;
    if (!gl || !ext || this.pending.length === 0) return;
    if (activeGpuTimerContexts.has(gl)) {
      this.gpuSuspended = true;
      return;
    }
    if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
      this.onContextLost();
      return;
    }
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      this.discardPending();
      return;
    }
    while (this.pending.length > 0) {
      const head = this.pending[0];
      if (!gl.getQueryParameter(head.query, gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      const ns = Number(gl.getQueryParameter(head.query, gl.QUERY_RESULT));
      gl.deleteQuery(head.query);
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        this.discardPending();
        break;
      }
      if (Number.isFinite(ns) && ns >= 0) {
        this.gpuMs[head.key] = ns / 1e6;
        this.hasGpuSamples = true;
        this.gpuSuspended = false;
      }
    }
  }

  public begin(key: CinematicPassKey): void {
    this.activeKey = key;
    this.activeCpuStart = typeof performance !== 'undefined' ? performance.now() : 0;
    this.activeUsesGpu = false;
    const gl = this.gl;
    const ext = this.ext;
    if (
      !this.sampleGpuThisFrame
      || !gl
      || !ext
      || this.pending.length >= MAX_PENDING_PASS_QUERIES
      || activeGpuTimerContexts.has(gl)
      || (typeof gl.isContextLost === 'function' && gl.isContextLost())
    ) {
      if (gl && activeGpuTimerContexts.has(gl)) this.gpuSuspended = true;
      return;
    }
    const query = gl.createQuery();
    if (!query) {
      return;
    }
    activeGpuTimerContexts.add(gl);
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    this.pending.push({ key, query });
    this.activeUsesGpu = true;
  }

  public end(key: CinematicPassKey): void {
    if (this.activeKey !== key) return;
    const cpuElapsed = typeof performance !== 'undefined' ? Math.max(0, performance.now() - this.activeCpuStart) : 0;
    this.cpuMs[key] = cpuElapsed;
    this.hasCpuSamples = true;
    this.activeKey = null;

    if (this.activeUsesGpu && this.gl && this.ext) {
      const gl = this.gl;
      const ext = this.ext;
      this.activeUsesGpu = false;
      activeGpuTimerContexts.delete(gl);
      if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
        this.onContextLost();
      } else {
        gl.endQuery(ext.TIME_ELAPSED_EXT);
      }
    }
  }

  public clearPass(key: CinematicPassKey): void {
    this.gpuMs[key] = null;
    this.cpuMs[key] = null;
  }

  public snapshot(): CinematicPassTimingsMs {
    if (this.hasGpuSamples && !this.gpuSuspended) {
      return {
        opaqueMs: this.gpuMs.opaque,
        depthAoMs: this.gpuMs.depthAo,
        fxMs: this.gpuMs.fx,
        shadowsMs: this.gpuMs.shadows,
        postMs: this.gpuMs.post,
        source: 'gpu',
      };
    }
    if (this.hasCpuSamples) {
      return {
        opaqueMs: this.cpuMs.opaque,
        depthAoMs: this.cpuMs.depthAo,
        fxMs: this.cpuMs.fx,
        shadowsMs: this.cpuMs.shadows,
        postMs: this.cpuMs.post,
        source: 'cpu',
      };
    }
    return {
      opaqueMs: null,
      depthAoMs: null,
      fxMs: null,
      shadowsMs: null,
      postMs: null,
      source: 'none',
    };
  }

  private discardPending(): void {
    const gl = this.gl;
    if (gl && !(typeof gl.isContextLost === 'function' && gl.isContextLost())) {
      for (const item of this.pending) {
        try { gl.deleteQuery(item.query); } catch { /* ignore */ }
      }
    }
    this.pending.length = 0;
  }

  public onContextLost(): void {
    if (this.activeUsesGpu) {
      this.activeUsesGpu = false;
      if (this.gl) activeGpuTimerContexts.delete(this.gl);
    }
    this.activeKey = null;
    this.pending.length = 0;
    this.gl = null;
    this.ext = null;
  }

  public dispose(): void {
    const gl = this.gl;
    const ext = this.ext;
    const lost = !gl || (typeof gl.isContextLost === 'function' && gl.isContextLost());
    if (this.activeUsesGpu && gl && ext && !lost) {
      try { gl.endQuery(ext.TIME_ELAPSED_EXT); } catch { /* ignore */ }
    }
    this.activeUsesGpu = false;
    this.activeKey = null;
    if (gl) activeGpuTimerContexts.delete(gl);
    this.discardPending();
    this.gl = null;
    this.ext = null;
  }
}

const DEPTH_LINEAR_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const DEPTH_LINEAR_FRAG = /* glsl */ `
  uniform sampler2D tDepth;
  uniform vec3 uCamParams; // x = near, y = far, z = isOrtho
  varying vec2 vUv;
  void main() {
    float raw = texture2D(tDepth, vUv).x;
    float linearZ;
    if (uCamParams.z > 0.5) {
      linearZ = mix(uCamParams.x, uCamParams.y, raw);
    } else {
      float zNdc = raw * 2.0 - 1.0;
      linearZ = (2.0 * uCamParams.x * uCamParams.y) / max(1e-5, uCamParams.y + uCamParams.x - zNdc * (uCamParams.y - uCamParams.x));
    }
    gl_FragColor = vec4(linearZ, 0.0, 0.0, 1.0);
  }
`;

const SCENE_COPY_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const SCENE_COPY_FRAG = /* glsl */ `
  uniform sampler2D tScene;
  varying vec2 vUv;
  void main() {
    gl_FragColor = texture2D(tScene, vUv);
  }
`;

export function isCinematicDepthSupported(renderer: THREE.WebGLRenderer): boolean {
  if (!renderer.capabilities?.isWebGL2) return false;
  return (
    renderer.extensions.has('EXT_color_buffer_half_float')
    || renderer.extensions.has('EXT_color_buffer_float')
  );
}

interface LastCinematicApply {
  width: number;
  height: number;
  dpr: number;
  renderSettings: RenderSettings;
  renderTier: RenderTier;
  prefersReducedMotion: boolean;
  bloomStrength: number;
  cinematicFlags: CinematicDepthFlags;
}

/**
 * Wave E Cinematic Depth Pipeline (EL3 / EL4 / EL5 / EL8).
 *
 * Pass graph (C1/H1/M1/R2-H1/R2-M1-safe):
 *   A OpaquePass    (L0 only -> sceneRT RGBA16F + DepthTexture UnsignedIntType; MSAA 2x when aa=msaa)
 *   B DepthLinear   (sceneRT.depthTexture -> 1/2-res R16F linDepthRT; resolves MSAA sceneRT once; 0 feedback loop)
 *   C OpaqueCopy+AO (when samples > 0: copy resolved sceneRT.texture into single-sample fxRT sharing sceneRT.depthTexture
 *                    with depthTest/Write=false; apply E2 Contact AO onto active single-sample target BEFORE Pass D)
 *   D FxPass        (L30 only, scene.background=null, autoClear=false, shadowMap.autoUpdate=false,
 *                    layer-0 lights enabled on L0|L30 -> active single-sample target; samples linDepthRT)
 *   E Direct Post   (optional in-place ScaledBloomPass on activeSceneRT -> OutputPass ->
 *                    optional FXAA via single depth-less postPingRT [0 B when FXAA off])
 */
export class CinematicPostPipeline {
  public readonly sentinel = CINEMATIC_PIPELINE_SENTINEL;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private activeCamera: THREE.Camera;
  private readonly options: PostPipelineCreateOptions;

  private readonly splitter = new FxLayerSplitter();
  private readonly beamVolume = new BeamVolumeCoverage();
  private readonly heroShadows = new HeroShadowsController();
  private readonly passTimer: CinematicPassTimer;
  private sceneRT: THREE.WebGLRenderTarget;
  /** Single-sample resolved FX target sharing `sceneRT.depthTexture`, allocated ONLY when `samples > 0` (H1). */
  private fxRT: THREE.WebGLRenderTarget | null = null;
  /** Half-res R16F linear depth target, allocated ONLY when `depthFx || contactAo` is active. */
  private linDepthRT: THREE.WebGLRenderTarget | null = null;
  /** Single depth-less RGBA16F post target allocated ONLY when FXAA follows OutputPass (R2-M1). */
  private postPingRT: THREE.WebGLRenderTarget | null = null;

  private readonly depthLinearMaterial: THREE.ShaderMaterial;
  private readonly depthLinearQuad: FullScreenQuad;
  private readonly opaqueCopyMaterial: THREE.ShaderMaterial;
  private readonly opaqueCopyQuad: FullScreenQuad;

  private bloomPass: ScaledBloomPass | null = null;
  private readonly outputPass: OutputPass;
  private fxaaPass: ShaderPass | null = null;
  private contactAoStage: ContactAoStageLike | null = null;
  private customContactAoStage = false;
  private heroShadowsOverride: boolean | null = null;

  private drawWidth: number;
  private drawHeight: number;
  private samplesRequested = 0;
  private effectiveFxaa = false;
  private effectiveDepthFx = false;
  private effectiveContactAo = false;
  private effectiveHeroShadows = false;
  private hookedMaterialCount = 0;
  private lastDowngradeNotices: readonly string[] = [];
  private lastToastedDowngradeKey = '';
  private lastEstimatedRtBytes = 0;
  private lastApply: LastCinematicApply | null = null;
  private lastBloomStrengthOverride: number | null = null;
  /** R2-H1: Set true on WebGL context loss so first post-restore render recreates sceneRT + fxRT + linDepthRT + postPingRT. */
  private needsTargetRebuild = false;
  private precompileInFlight = false;
  private precompileRerunQueued = false;
  private precompileToastShown = false;
  private disposed = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    dpr: number,
    options: PostPipelineCreateOptions = {},
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.activeCamera = camera;
    this.options = options;

    this.drawWidth = Math.max(2, renderer.domElement.width || Math.round(1280 * dpr));
    this.drawHeight = Math.max(2, renderer.domElement.height || Math.round(720 * dpr));

    this.passTimer = new CinematicPassTimer(renderer);
    this.sceneRT = this.createSceneRT(this.drawWidth, this.drawHeight, 0);
    this.fxRT = null;
    this.linDepthRT = null;
    this.postPingRT = null;

    this.depthLinearMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: this.sceneRT.depthTexture },
        uCamParams: { value: new THREE.Vector3(0.18, 220, 0) },
      },
      vertexShader: DEPTH_LINEAR_VERT,
      fragmentShader: DEPTH_LINEAR_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.depthLinearQuad = new FullScreenQuad(this.depthLinearMaterial);

    this.opaqueCopyMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: null as THREE.Texture | null },
      },
      vertexShader: SCENE_COPY_VERT,
      fragmentShader: SCENE_COPY_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.opaqueCopyQuad = new FullScreenQuad(this.opaqueCopyMaterial);

    this.outputPass = new OutputPass();
  }

  private createSceneRT(drawW: number, drawH: number, samples: number): THREE.WebGLRenderTarget {
    const depthTexture = new THREE.DepthTexture(drawW, drawH, THREE.UnsignedIntType);
    depthTexture.format = THREE.DepthFormat;
    depthTexture.type = THREE.UnsignedIntType;
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;
    depthTexture.generateMipmaps = false;

    const rt = new THREE.WebGLRenderTarget(drawW, drawH, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      samples,
      depthTexture,
    });
    rt.texture.generateMipmaps = false;
    return rt;
  }

  private createFxRT(drawW: number, drawH: number, sharedDepthTexture: THREE.DepthTexture): THREE.WebGLRenderTarget {
    const rt = new THREE.WebGLRenderTarget(drawW, drawH, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      samples: 0,
      depthTexture: sharedDepthTexture,
    });
    rt.texture.generateMipmaps = false;
    return rt;
  }

  private createPostPingRT(drawW: number, drawH: number): THREE.WebGLRenderTarget {
    const rt = new THREE.WebGLRenderTarget(drawW, drawH, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });
    rt.texture.generateMipmaps = false;
    return rt;
  }

  private createLinDepthRT(drawW: number, drawH: number): THREE.WebGLRenderTarget {
    const halfW = Math.max(2, Math.ceil(drawW * 0.5));
    const halfH = Math.max(2, Math.ceil(drawH * 0.5));
    const rt = new THREE.WebGLRenderTarget(halfW, halfH, {
      type: THREE.HalfFloatType,
      format: THREE.RedFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });
    rt.texture.generateMipmaps = false;
    return rt;
  }

  private disposeFxRT(): void {
    if (!this.fxRT) return;
    // Detach shared depthTexture before disposing so sceneRT retains ownership.
    this.fxRT.depthTexture = null;
    this.fxRT.dispose();
    this.fxRT = null;
  }

  private disposePostPingRT(): void {
    if (!this.postPingRT) return;
    this.postPingRT.dispose();
    this.postPingRT = null;
  }

  public get camera(): THREE.Camera {
    return this.activeCamera;
  }

  public set camera(cam: THREE.Camera) {
    this.activeCamera = cam;
  }

  public get samples(): number {
    return this.samplesRequested;
  }

  public get bloomAllocated(): boolean {
    return this.bloomPass !== null;
  }

  public get bloomActive(): boolean {
    return Boolean(this.bloomPass && this.bloomPass.enabled);
  }

  public setContactAoStage(stage: ContactAoStageLike | null): void {
    if (this.contactAoStage && this.contactAoStage !== stage) {
      this.contactAoStage.dispose();
    }
    this.contactAoStage = stage;
    this.customContactAoStage = stage !== null;
    if (stage) {
      stage.setSize(this.drawWidth, this.drawHeight);
    }
    this.reapplyLastSettings();
  }

  /** E2 hook: allows overriding Hero Shadows availability in unit tests; null uses renderer.shadowMap capability. */
  public setHeroShadowsActive(active: boolean): void {
    const next = Boolean(active);
    if (next === this.heroShadowsOverride) return;
    this.heroShadowsOverride = next;
    this.reapplyLastSettings();
  }

  private reapplyLastSettings(): void {
    if (!this.lastApply || this.disposed) return;
    const a = this.lastApply;
    const preservedBloom = this.lastBloomStrengthOverride;
    this.applySettings(
      a.width,
      a.height,
      a.dpr,
      a.renderSettings,
      a.renderTier,
      a.prefersReducedMotion,
      a.bloomStrength,
      a.cinematicFlags,
    );
    if (preservedBloom !== null) {
      this.setBloomStrength(preservedBloom);
    }
  }

  public markSceneDirty(): void {
    this.splitter.markDirty();
    this.heroShadows.markDirty();
  }

  public updateFxaaResolution(): void {
    if (!this.fxaaPass) return;
    const drawW = Math.max(1, this.renderer.domElement.width || this.drawWidth);
    const drawH = Math.max(1, this.renderer.domElement.height || this.drawHeight);
    const res = this.fxaaPass.material.uniforms.resolution?.value as THREE.Vector2 | undefined;
    if (res) res.set(1 / drawW, 1 / drawH);
  }

  public applySettings(
    width: number,
    height: number,
    dpr: number,
    renderSettings: RenderSettings,
    renderTier: RenderTier,
    prefersReducedMotion: boolean,
    bloomStrength: number,
    cinematicFlags: CinematicDepthFlags,
  ): void {
    this.lastApply = {
      width,
      height,
      dpr,
      renderSettings,
      renderTier,
      prefersReducedMotion,
      bloomStrength,
      cinematicFlags: { ...cinematicFlags },
    };
    this.lastBloomStrengthOverride = null;
    const drawW = Math.max(2, Math.round(width * dpr));
    const drawH = Math.max(2, Math.round(height * dpr));
    const effectiveAa = resolveEffectiveAa(renderSettings.aa);
    const look = resolveEffectiveLookOutput(renderSettings, renderTier, prefersReducedMotion);
    const rawBloomScale = resolveEffectiveBloomScale(renderSettings, renderTier, prefersReducedMotion);
    const effectiveBloomStrength = bloomStrength * look.bloomStrengthScale;

    const requestedSamples = effectiveAa === 'msaa' ? 2 : 0;
    const requestedFxaa = effectiveAa === 'fxaa';
    const heroShadowsSupported = this.heroShadowsOverride !== null
      ? this.heroShadowsOverride
      : Boolean(this.renderer.shadowMap);
    const plan = resolveCinematicMemoryPlan(drawW, drawH, {
      samples: requestedSamples,
      fxaaActive: requestedFxaa,
      depthFx: cinematicFlags.depthFx,
      contactAo: cinematicFlags.contactAo,
      heroShadows: cinematicFlags.heroShadows && heroShadowsSupported,
      bloomScale: rawBloomScale,
      bloomAllocated: rawBloomScale > 0,
    });

    if (this.effectiveDepthFx && !plan.depthFx) this.beamVolume.dispose();
    this.effectiveDepthFx = plan.depthFx;
    this.effectiveContactAo = plan.contactAo;
    this.effectiveHeroShadows = plan.heroShadows;
    this.effectiveFxaa = plan.fxaaActive;
    this.lastDowngradeNotices = plan.downgradeNotices;
    this.lastEstimatedRtBytes = plan.estimatedBytes;
    this.samplesRequested = plan.samples;
    this.splitter.markDirty();
    this.heroShadows.markDirty();

    // M3: Surface EL8 downgrade notices directly to the user (deduplicated per notice set).
    if (plan.downgradeNotices.length > 0) {
      const key = plan.downgradeNotices.join(' · ');
      if (key !== this.lastToastedDowngradeKey) {
        this.lastToastedDowngradeKey = key;
        this.options.onToast?.(key);
      }
    } else {
      this.lastToastedDowngradeKey = '';
    }

    const needLinDepth = plan.depthFx || plan.contactAo;
    const targetsNeedRebuild =
      this.needsTargetRebuild
      || drawW !== this.drawWidth
      || drawH !== this.drawHeight
      || this.sceneRT.samples !== plan.samples
      || (plan.samples > 0 && this.fxRT === null)
      || (needLinDepth && this.linDepthRT === null)
      || (!needLinDepth && this.linDepthRT !== null)
      || (plan.fxaaActive && this.postPingRT === null)
      || (!plan.fxaaActive && this.postPingRT !== null);

    if (targetsNeedRebuild) {
      this.drawWidth = drawW;
      this.drawHeight = drawH;
      this.needsTargetRebuild = false;
      this.rebuildTargets(drawW, drawH, plan.samples, plan.fxaaActive, needLinDepth);
    }

    // E2 EL6: Lazily allocate owned ContactAoPass only when effectiveContactAo is active (0 B when off).
    if (this.effectiveContactAo) {
      if (!this.contactAoStage) {
        this.contactAoStage = new ContactAoPass(drawW, drawH);
        this.customContactAoStage = false;
      } else {
        this.contactAoStage.setSize(drawW, drawH);
      }
    } else if (this.contactAoStage && !this.customContactAoStage) {
      this.contactAoStage.dispose();
      this.contactAoStage = null;
    }

    // E2 EL7 / L4: Configure Hero Shadows only on inactive->active transition (avoiding full-scene re-walks on resize).
    const bindings = this.options.getCinematicBindings?.() ?? null;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this.effectiveHeroShadows && this.renderer.shadowMap) {
      if (!this.heroShadows.isActive) {
        this.heroShadows.enable(
          this.renderer,
          this.scene,
          bindings?.sideFills ?? [],
          bindings?.batchGroup ?? null,
          nowMs,
        );
        this.triggerAsyncPrecompile(this.activeCamera);
      }
    } else if (this.heroShadows.isActive) {
      this.heroShadows.disableAndRelease(this.renderer, this.scene, bindings?.sideFills);
      this.passTimer.clearPass('shadows');
    }

    const bloomRadius = look.enabled && !look.reducedEffects && !look.trueColour ? Math.max(look.bloomRadius, 0.55) : look.bloomRadius;
    if (plan.bloomScale === 0) {
      if (this.bloomPass) {
        this.bloomPass.dispose();
        this.bloomPass = null;
      }
    } else {
      if (!this.bloomPass) {
        this.bloomPass = new ScaledBloomPass(
          new THREE.Vector2(drawW, drawH),
          effectiveBloomStrength,
          bloomRadius,
          look.bloomThreshold,
          plan.bloomScale,
        );
      } else {
        this.bloomPass.setScaleFactor(plan.bloomScale, drawW, drawH);
      }
      this.bloomPass.strength = effectiveBloomStrength;
      this.bloomPass.radius = bloomRadius;
      this.bloomPass.threshold = look.bloomThreshold;
      this.bloomPass.enabled = effectiveBloomStrength > 0.001;
    }

    if (plan.fxaaActive) {
      if (!this.fxaaPass) {
        this.fxaaPass = new ShaderPass(STAGEFORGE_FXAA_SHADER);
      }
      this.fxaaPass.enabled = true;
      this.updateFxaaResolution();
    } else if (this.fxaaPass) {
      this.fxaaPass.dispose();
      this.fxaaPass = null;
    }

    if (!this.effectiveDepthFx) {
      disableDepthFxUniforms();
    }
  }

  private rebuildTargets(
    drawW: number,
    drawH: number,
    samples: number,
    fxaaActive: boolean,
    needLinDepth = this.effectiveDepthFx || this.effectiveContactAo,
  ): void {
    this.disposeFxRT();
    this.disposePostPingRT();
    const oldScene = this.sceneRT;
    const oldDepth = oldScene.depthTexture;
    const oldLin = this.linDepthRT;

    this.sceneRT = this.createSceneRT(drawW, drawH, samples);
    this.fxRT = samples > 0 && this.sceneRT.depthTexture
      ? this.createFxRT(drawW, drawH, this.sceneRT.depthTexture)
      : null;
    this.linDepthRT = needLinDepth ? this.createLinDepthRT(drawW, drawH) : null;
    this.postPingRT = fxaaActive ? this.createPostPingRT(drawW, drawH) : null;
    this.depthLinearMaterial.uniforms.tDepth.value = this.sceneRT.depthTexture;

    oldDepth?.dispose();
    oldScene.dispose();
    oldLin?.dispose();
  }

  public setBloomStrength(strength: number): void {
    this.lastBloomStrengthOverride = strength;
    if (!this.bloomPass) return;
    this.bloomPass.strength = strength;
    this.bloomPass.enabled = strength > 0.001;
  }

  public setSize(width: number, height: number, dpr: number): void {
    if (this.lastApply) {
      // M1 (Round 3): Re-run the 256 MiB memory ledger on resize so maximizing to 4K steps down MSAA/features cleanly.
      this.lastApply.width = width;
      this.lastApply.height = height;
      this.lastApply.dpr = dpr;
      this.reapplyLastSettings();
      return;
    }
    const drawW = Math.max(2, Math.round(width * dpr));
    const drawH = Math.max(2, Math.round(height * dpr));
    if (this.needsTargetRebuild || drawW !== this.drawWidth || drawH !== this.drawHeight) {
      this.drawWidth = drawW;
      this.drawHeight = drawH;
      this.needsTargetRebuild = false;
      this.rebuildTargets(drawW, drawH, this.samplesRequested, this.effectiveFxaa);
    }
    this.bloomPass?.setSize(drawW, drawH);
    this.contactAoStage?.setSize(drawW, drawH);
    this.updateFxaaResolution();
  }

  private triggerAsyncPrecompile(camera: THREE.Camera): void {
    if (this.disposed) return;
    if (this.precompileInFlight) {
      // M1: Queue a follow-up compileAsync pass when new depth-FX hooks arrive while shadows precompile is in flight.
      this.precompileRerunQueued = true;
      return;
    }
    if (typeof this.renderer.compileAsync !== 'function') return;

    this.precompileInFlight = true;
    this.precompileRerunQueued = false;
    if (!this.precompileToastShown) {
      this.precompileToastShown = true;
      this.options.onToast?.('Preparing cinematic shaders…');
    }
    void this.renderer.compileAsync(this.scene, camera)
      .catch(() => { /* ignore compileAsync cancellation during disposal/context loss */ })
      .finally(() => {
        this.precompileInFlight = false;
        if (this.precompileRerunQueued && !this.disposed) {
          this.precompileRerunQueued = false;
          this.triggerAsyncPrecompile(this.activeCamera);
        }
      });
  }

  private compileBeamVariants(group: THREE.Group, camera: THREE.Camera, target: THREE.WebGLRenderTarget): Promise<unknown> {
    const renderer = this.renderer;
    const previousTarget = renderer.getRenderTarget();
    const previousMask = camera.layers.mask;
    try {
      // compileAsync starts compilation synchronously. Match Pass D's lights and offscreen
      // colour space/tone mapping, then restore state before its readiness polling runs.
      camera.layers.mask = FX_LAYER_MASK;
      renderer.setRenderTarget(target);
      return renderer.compileAsync(group, camera, this.scene);
    } catch (error) {
      return Promise.reject(error);
    } finally {
      renderer.setRenderTarget(previousTarget);
      camera.layers.mask = previousMask;
    }
  }

  public render(deltaTime?: number): void {
    if (this.disposed) return;
    const needLinDepth = this.effectiveDepthFx || this.effectiveContactAo;
    // R2-H1: Recreate sceneRT, fxRT (if MSAA > 0), linDepthRT (if needed), and postPingRT on first frame after WebGL context restore.
    if (
      this.needsTargetRebuild
      || (this.samplesRequested > 0 && !this.fxRT)
      || (needLinDepth && !this.linDepthRT)
      || (this.effectiveFxaa && !this.postPingRT)
    ) {
      this.needsTargetRebuild = false;
      this.passTimer.attachContext(this.renderer);
      this.rebuildTargets(this.drawWidth, this.drawHeight, this.samplesRequested, this.effectiveFxaa, needLinDepth);
      this.contactAoStage?.setSize(this.drawWidth, this.drawHeight);
    }

    this.passTimer.beginFrame();

    const bindings: CinematicEngineBindings | null = this.options.getCinematicBindings?.() ?? null;
    const batchGroup = bindings?.batchGroup ?? null;
    const sideFills = bindings?.sideFills ?? [];
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.splitter.refreshIfNeeded(this.scene, batchGroup, nowMs);

    if (this.effectiveDepthFx) {
      this.splitter.pruneDetachedObjects(this.scene);
      const hookStats = syncDepthFxMaterials(this.splitter.objects);
      this.hookedMaterialCount = hookStats.totalHooked;
      if (hookStats.newlyHooked > 0) {
        this.triggerAsyncPrecompile(this.activeCamera);
      }
    }

    const renderer = this.renderer;
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevBackground = this.scene.background;
    const prevShadowAutoUpdate = renderer.shadowMap ? renderer.shadowMap.autoUpdate : true;
    const cam = this.activeCamera;
    const isOrtho = 'isOrthographicCamera' in cam && Boolean((cam as THREE.OrthographicCamera).isOrthographicCamera);
    const typedCam = cam as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    const near = Number.isFinite(typedCam.near) && (typedCam.near > 0 || (isOrtho && typedCam.near === 0)) ? typedCam.near : 0.18;
    const far = Number.isFinite(typedCam.far) && typedCam.far > near ? typedCam.far : 220;
    const activeSceneRT = this.fxRT ?? this.sceneRT;
    // Leave room for the instancing, cell, gobo and interval varyings together.
    const useBeamIntervals = this.effectiveDepthFx && this.lastApply?.renderTier !== 'low' &&
      (isOrtho || (cam as THREE.PerspectiveCamera).isPerspectiveCamera) && !renderer.xr.isPresenting &&
      !renderer.capabilities.logarithmicDepthBuffer && !renderer.capabilities.reversedDepthBuffer &&
      renderer.clippingPlanes.length === 0 && renderer.capabilities.maxVaryings >= 24;
    let opaqueLinearDepth: THREE.Texture | null = null;

    try {
      this.splitter.withSplitLayers(
        cam,
        () => {
          if (useBeamIntervals && this.linDepthRT && typeof renderer.compileAsync === 'function') {
            void this.beamVolume.prepare(this.scene, this.splitter.objects, group => this.compileBeamVariants(group, cam, activeSceneRT));
          }
          // Pass 0 + Pass A: Hero Shadows (EL7, skipped on dark/blackout) + Opaque (L0 only -> sceneRT).
          // Run shadowMap.render inside WebGLRenderer.render so currentRenderState, RenderBatcher.sync(),
          // and clipping.beginShadows()/endShadows() stay 100% native, while timing shadows & opaque separately.
          const activeShadowLights = this.effectiveHeroShadows && this.heroShadows.isActive
            ? this.heroShadows.prepareFrame(renderer, this.scene, sideFills, batchGroup, nowMs)
            : null;
          const willRenderShadows = Boolean(
            activeShadowLights
            && activeShadowLights.length > 0
            && renderer.shadowMap
            && typeof renderer.shadowMap.render === 'function',
          );
          if (!willRenderShadows) {
            this.passTimer.clearPass('shadows');
          }

          this.sceneRT.resolveDepthBuffer = true;
          renderer.autoClear = true;
          renderer.setRenderTarget(this.sceneRT);

          if (willRenderShadows && renderer.shadowMap) {
            const shadowMap = renderer.shadowMap;
            const origShadowRender = shadowMap.render;
            let opaqueStarted = false;
            shadowMap.render = (lights, s, c) => {
              this.passTimer.begin('shadows');
              try {
                origShadowRender.call(shadowMap, lights, s, c);
              } finally {
                this.passTimer.end('shadows');
              }
              this.passTimer.begin('opaque');
              opaqueStarted = true;
            };
            try {
              renderer.render(this.scene, cam);
            } finally {
              shadowMap.render = origShadowRender;
              if (opaqueStarted) {
                this.passTimer.end('opaque');
              }
            }
          } else {
            this.passTimer.begin('opaque');
            try {
              renderer.render(this.scene, cam);
            } finally {
              this.passTimer.end('opaque');
            }
          }

          // Pass B + OpaqueCopy + Pass C (Linear depth -> optional MSAA copy -> Contact AO BEFORE Pass D).
          const runDepthOrAo = Boolean((this.effectiveDepthFx || this.effectiveContactAo) && this.linDepthRT);
          if (runDepthOrAo || this.fxRT) {
            this.passTimer.begin('depthAo');
            try {
              if (runDepthOrAo && this.linDepthRT) {
                this.depthLinearMaterial.uniforms.tDepth.value = this.sceneRT.depthTexture;
                (this.depthLinearMaterial.uniforms.uCamParams.value as THREE.Vector3).set(near, far, isOrtho ? 1 : 0);
                renderer.autoClear = true;
                renderer.setRenderTarget(this.linDepthRT);
                this.depthLinearQuad.render(renderer);
                opaqueLinearDepth = this.linDepthRT.texture;
              }

              // H1: When MSAA is active, Three.js invalidated the multisampled FBO during Pass A resolve.
              // Copy the resolved antialiased opaque texture into single-sample `fxRT` (which shares
              // `sceneRT.depthTexture`) with depthTest/Write=false so both color & depth survive cleanly.
              if (this.fxRT) {
                this.opaqueCopyMaterial.uniforms.tScene.value = this.sceneRT.texture;
                renderer.autoClear = false;
                renderer.setRenderTarget(this.fxRT);
                this.opaqueCopyQuad.render(renderer);
              }

              // Pass C (E2 EL6): Depth-only Contact AO applied multiplicatively onto single-sample
              // `activeSceneRT` BEFORE Pass D so Contact AO never darkens volumetric beams (EL6).
              if (this.effectiveContactAo && this.contactAoStage && this.linDepthRT) {
                this.contactAoStage.renderAndApply(renderer, this.linDepthRT.texture, cam, activeSceneRT);
              }
            } finally {
              this.passTimer.end('depthAo');
            }
          } else {
            this.passTimer.clearPass('depthAo');
          }
        },
        () => {
          // Pass D: FX (L30 only) -> single-sample `activeSceneRT`, depth-testing against Pass A depth
          // and sampling `linDepthRT` (0 feedback loop).
          // C1: Temporarily null `scene.background` so Three.js `WebGLBackground.render()` does NOT
          // force-clear opaque colour & depth when `scene.background` is a solid Color!
          // R2-L3: Disable shadowMap.autoUpdate during Pass D so E2 Hero Shadows never re-render with FX-only casters.
          updateDepthFxUniforms({
            enabled: this.effectiveDepthFx,
            linDepthTexture: this.effectiveDepthFx ? opaqueLinearDepth : null,
            drawWidth: this.drawWidth,
            drawHeight: this.drawHeight,
            camera: cam,
          });
          this.scene.background = null;
          if (renderer.shadowMap) renderer.shadowMap.autoUpdate = false;
          renderer.autoClear = false;
          renderer.setRenderTarget(activeSceneRT);
          this.passTimer.begin('fx');
          try {
            if (useBeamIntervals && opaqueLinearDepth) {
              this.beamVolume.render(this.scene, this.splitter.objects, () => renderer.render(this.scene, cam));
            } else {
              renderer.render(this.scene, cam);
            }
          } finally {
            this.passTimer.end('fx');
            this.scene.background = prevBackground;
            if (renderer.shadowMap) renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
            disableDepthFxUniforms();
          }
        },
      );

      // Pass E (R2-M1): Direct post chain using AT MOST ONE depth-less `postPingRT` (only when FXAA is active).
      renderer.autoClear = prevAutoClear;
      this.passTimer.begin('post');
      try {
        if (this.bloomPass && this.bloomPass.enabled) {
          this.bloomPass.renderToScreen = false;
          this.bloomPass.render(renderer, activeSceneRT, activeSceneRT, deltaTime ?? 0, false);
        }

        if (this.fxaaPass && this.fxaaPass.enabled && this.postPingRT) {
          this.outputPass.renderToScreen = false;
          this.outputPass.render(renderer, this.postPingRT, activeSceneRT, deltaTime ?? 0, false);
          this.fxaaPass.renderToScreen = true;
          this.fxaaPass.render(renderer, this.postPingRT, this.postPingRT, deltaTime ?? 0, false);
        } else {
          this.outputPass.renderToScreen = true;
          this.outputPass.render(renderer, activeSceneRT, activeSceneRT, deltaTime ?? 0, false);
        }
      } finally {
        this.passTimer.end('post');
      }
    } finally {
      this.scene.background = prevBackground;
      if (renderer.shadowMap) renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
      disableDepthFxUniforms();
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevTarget);
    }
  }

  public activePassNames(): string[] {
    const active: string[] = [];
    if (this.effectiveHeroShadows && this.heroShadows.isActive) active.push('HeroShadowsPass');
    active.push('CinematicOpaquePass');
    if (this.effectiveDepthFx || this.effectiveContactAo) active.push('DepthLinearPass');
    if (this.effectiveContactAo && this.contactAoStage) active.push('ContactAOPass');
    active.push('CinematicFxPass');
    if (this.bloomPass && this.bloomPass.enabled) active.push('UnrealBloomPass');
    active.push('OutputPass');
    if (this.fxaaPass && this.fxaaPass.enabled) active.push('FXAAPass');
    return active;
  }

  public describePasses(): { name: string; enabled: boolean }[] {
    const passes: { name: string; enabled: boolean }[] = [
      { name: 'HeroShadowsPass', enabled: this.effectiveHeroShadows && this.heroShadows.isActive },
      { name: 'CinematicOpaquePass', enabled: true },
      { name: 'DepthLinearPass', enabled: this.effectiveDepthFx || this.effectiveContactAo },
      { name: 'ContactAOPass', enabled: this.effectiveContactAo && this.contactAoStage !== null },
      { name: 'CinematicFxPass', enabled: true },
    ];
    if (this.bloomPass) {
      passes.push({ name: 'ScaledBloomPass', enabled: this.bloomPass.enabled });
    }
    passes.push({ name: 'OutputPass', enabled: true });
    if (this.fxaaPass) {
      passes.push({ name: 'FXAAPass', enabled: this.fxaaPass.enabled });
    }
    return passes;
  }

  public estimateRenderTargetBytes(
    drawingWidth: number,
    drawingHeight: number,
    bloomScale: 1 | 0.5 | 0,
    bloomAllocated: boolean,
  ): number {
    return cinematicTargetBytes(drawingWidth, drawingHeight, {
      samples: this.samplesRequested,
      fxaaActive: this.effectiveFxaa,
      depthFx: this.effectiveDepthFx,
      contactAo: this.effectiveContactAo,
      heroShadows: this.effectiveHeroShadows,
      bloomScale,
      bloomAllocated,
      includeDefaultCanvas: false,
    });
  }

  public getDiagnostics(): CinematicPipelineDiagnostics {
    return {
      active: true,
      loading: false,
      depthFxActive: this.effectiveDepthFx,
      contactAoActive: this.effectiveContactAo && this.contactAoStage !== null,
      heroShadowsActive: this.effectiveHeroShadows && this.heroShadows.isActive,
      fxRTActive: this.fxRT !== null,
      fxObjectCount: this.splitter.count,
      hookedMaterialCount: this.hookedMaterialCount,
      estimatedRtBytes: this.lastEstimatedRtBytes,
      downgradeNotices: this.lastDowngradeNotices,
      passTimingsMs: this.passTimer.snapshot(),
      shadowStats: this.heroShadows.getStats(),
    };
  }

  public releaseLostContextBindings(): void {
    disableDepthFxUniforms();
    this.beamVolume.dispose();
    this.passTimer.onContextLost();
    this.heroShadows.releaseLostContextBindings();
    this.contactAoStage?.releaseLostContextBindings?.();
    this.needsTargetRebuild = true;
    this.disposeFxRT();
    this.disposePostPingRT();
    this.sceneRT.depthTexture?.dispose();
    this.sceneRT.dispose();
    this.linDepthRT?.dispose();
    this.linDepthRT = null;
    if (this.bloomPass) {
      this.bloomPass.renderTargetBright.dispose();
      this.bloomPass.renderTargetsHorizontal.forEach((target) => target.dispose());
      this.bloomPass.renderTargetsVertical.forEach((target) => target.dispose());
    }
  }

  public dispose(): void {
    this.disposed = true;
    disableDepthFxUniforms();
    this.passTimer.dispose();
    const bindings = this.options.getCinematicBindings?.() ?? null;
    this.heroShadows.disableAndRelease(this.renderer, this.scene, bindings?.sideFills);
    this.splitter.clear();
    this.beamVolume.dispose();
    this.contactAoStage?.dispose();
    this.contactAoStage = null;
    this.customContactAoStage = false;
    this.disposeFxRT();
    this.disposePostPingRT();
    this.sceneRT.depthTexture?.dispose();
    this.sceneRT.dispose();
    this.linDepthRT?.dispose();
    this.linDepthRT = null;
    this.depthLinearMaterial.dispose();
    this.depthLinearQuad.dispose();
    this.opaqueCopyMaterial.dispose();
    this.opaqueCopyQuad.dispose();
    this.bloomPass?.dispose();
    this.bloomPass = null;
    this.outputPass.dispose();
    this.fxaaPass?.dispose();
    this.fxaaPass = null;
  }
}

export function createCinematicPostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  dpr: number,
  options?: PostPipelineCreateOptions,
): CinematicPostPipeline | null {
  if (!isCinematicDepthSupported(renderer)) return null;
  return new CinematicPostPipeline(renderer, scene, camera, dpr, options);
}
