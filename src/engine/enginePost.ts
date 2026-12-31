import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import type { RenderTier } from './hardwareMaterials';
import type { CinematicDepthFlags } from './qualityPolicy';
import {
  estimateRenderTargetBytes,
  resolveEffectiveAa,
  resolveEffectiveBloomScale,
  resolveEffectiveLookOutput,
  type RenderSettings,
} from './renderSettings';
import type {
  CinematicPipelineDiagnostics,
  EnginePostPipelineLike,
  PostPipelineCreateOptions,
} from './engineRuntime';
import type { CinematicPostPipeline } from './cinematicPipeline';

/**
 * Clean HLSL-warning-free FXAA shader derived from Three's FXAAShader:
 * - Uses `textureLod(..., 0.0)` so edge-search loops never emit ANGLE D3D11 warning X3595
 *   ("gradient instruction used in a loop with varying iteration").
 * - Uses a single exit return in `ApplyFXAA` so ANGLE D3D11 never emits warning X4000
 *   ("use of potentially uninitialized variable (f_ApplyFXAA)"), without double-fetching edge pixels.
 */
export const STAGEFORGE_FXAA_SHADER = {
  ...FXAAShader,
  fragmentShader: FXAAShader.fragmentShader
    .replace('return texture( tex2D, uv );', 'return textureLod( tex2D, uv, 0.0 );')
    .replace(
      /vec4 ApplyFXAA\([\s\S]*?\n\t\t\}/,
      `vec4 ApplyFXAA( sampler2D tex2D, vec2 texSize, vec2 uv ) {
			vec4 result;
			LuminanceData luminance = SampleLuminanceNeighborhood( tex2D, texSize, uv );
			if ( ShouldSkipPixel( luminance ) ) {
				result = Sample( tex2D, uv );
			} else {
				float pixelBlend = DeterminePixelBlendFactor( luminance );
				EdgeData edge = DetermineEdge( texSize, luminance );
				float edgeBlend = DetermineEdgeBlendFactor( tex2D, texSize, luminance, edge, uv );
				float finalBlend = max( pixelBlend, edgeBlend );
				if ( edge.isHorizontal ) {
					uv.y += edge.pixelStep * finalBlend;
				} else {
					uv.x += edge.pixelStep * finalBlend;
				}
				result = Sample( tex2D, uv );
			}
			return result;
		}`,
    ),
};

/** UnrealBloomPass with an independent resolution scale factor (1 or 0.5) so only bloom internal targets scale. */
export class ScaledBloomPass extends UnrealBloomPass {
  private scaleFactor: 1 | 0.5;
  constructor(resolution: THREE.Vector2, strength: number, radius: number, threshold: number, scaleFactor: 1 | 0.5) {
    super(
      new THREE.Vector2(
        Math.max(2, Math.round(resolution.x * scaleFactor)),
        Math.max(2, Math.round(resolution.y * scaleFactor)),
      ),
      strength,
      radius,
      threshold,
    );
    this.scaleFactor = scaleFactor;
    const materials = this.separableBlurMaterials;
    if (materials?.length !== 5) return;
    const blur = materials[3];
    const shared = materials[4];
    if (blur?.defines?.KERNEL_PAIRS !== 9 || shared?.defines?.KERNEL_PAIRS !== 11 ||
        Object.keys(blur.defines).length !== 1 || Object.keys(shared.defines).length !== 1 ||
        blur.vertexShader !== shared.vertexShader || blur.fragmentShader !== shared.fragmentShader) return;
    const offsets = blur.uniforms?.gaussianOffsets;
    const weights = blur.uniforms?.gaussianWeights;
    const sharedOffsets = shared.uniforms?.gaussianOffsets?.value;
    const sharedWeights = shared.uniforms?.gaussianWeights?.value;
    if (!Array.isArray(offsets?.value) || offsets.value.length !== 9 ||
        !Array.isArray(weights?.value) || weights.value.length !== 9 ||
        !Array.isArray(sharedOffsets) || sharedOffsets.length !== 11 ||
        !Array.isArray(sharedWeights) || sharedWeights.length !== 11) return;

    // Reuse the smallest mip's shader while retaining the second-smallest mip's nine real taps.
    offsets.value = [...offsets.value, 0, 0];
    weights.value = [...weights.value, 0, 0];
    blur.defines.KERNEL_PAIRS = 11;
  }
  public setScaleFactor(scaleFactor: 1 | 0.5, width: number, height: number) {
    this.scaleFactor = scaleFactor;
    this.setSize(width, height);
  }
  public override setSize(width: number, height: number) {
    super.setSize(
      Math.max(2, Math.round(width * this.scaleFactor)),
      Math.max(2, Math.round(height * this.scaleFactor)),
    );
  }
}

/** Desktop post-processing chain: HDR RenderPass -> optional ScaledBloomPass -> OutputPass -> optional FXAA. */
export class EnginePostPipeline implements EnginePostPipelineLike {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private bloomPass: ScaledBloomPass | null = null;
  private readonly outputPass: OutputPass;
  private fxaaPass: ShaderPass | null = null;
  private samplesRequested = 0;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, dpr: number) {
    this.renderer = renderer;
    this.composer = new EffectComposer(renderer);
    this.composer.setPixelRatio(dpr);
    this.renderPass = new RenderPass(scene, camera);
    this.outputPass = new OutputPass();
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.outputPass);
  }

  public get camera(): THREE.Camera {
    return this.renderPass.camera;
  }

  public set camera(cam: THREE.Camera) {
    this.renderPass.camera = cam;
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

  public updateFxaaResolution(): void {
    if (!this.fxaaPass) return;
    const drawW = Math.max(1, this.renderer.domElement.width);
    const drawH = Math.max(1, this.renderer.domElement.height);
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
  ): void {
    const effectiveAa = resolveEffectiveAa(renderSettings.aa);
    const requestedSamples = effectiveAa === 'msaa' ? 2 : 0;
    const samplesChanged =
      this.composer.renderTarget1.samples !== requestedSamples ||
      this.composer.renderTarget2.samples !== requestedSamples;
    this.samplesRequested = requestedSamples;

    if (samplesChanged) {
      this.composer.renderTarget1.samples = requestedSamples;
      this.composer.renderTarget2.samples = requestedSamples;
      // Three.js r187 only reallocates multisample buffers after disposing existing render targets.
      this.composer.renderTarget1.dispose();
      this.composer.renderTarget2.dispose();
    }

    const look = resolveEffectiveLookOutput(renderSettings, renderTier, prefersReducedMotion);
    const bloomScale = resolveEffectiveBloomScale(renderSettings, renderTier, prefersReducedMotion);
    const effectiveBloomStrength = bloomStrength * look.bloomStrengthScale;
    if (bloomScale === 0) {
      if (this.bloomPass) {
        this.composer.removePass(this.bloomPass);
        this.bloomPass.dispose();
        this.bloomPass = null;
      }
    } else {
      const drawW = Math.max(2, Math.round(width * dpr));
      const drawH = Math.max(2, Math.round(height * dpr));
      if (!this.bloomPass) {
        this.bloomPass = new ScaledBloomPass(
          new THREE.Vector2(drawW, drawH),
          effectiveBloomStrength,
          look.bloomRadius,
          look.bloomThreshold,
          bloomScale,
        );
        const outputIdx = this.composer.passes.indexOf(this.outputPass);
        this.composer.insertPass(this.bloomPass, outputIdx >= 0 ? outputIdx : 1);
      } else {
        this.bloomPass.setScaleFactor(bloomScale, drawW, drawH);
      }
      this.bloomPass.strength = effectiveBloomStrength;
      this.bloomPass.radius = look.bloomRadius;
      this.bloomPass.threshold = look.bloomThreshold;
      this.bloomPass.enabled = effectiveBloomStrength > 0.001;
    }

    // FXAA strictly follows OutputPass (operates on tone-mapped sRGB values) and never stacks with MSAA.
    if (effectiveAa === 'fxaa') {
      if (!this.fxaaPass) {
        this.fxaaPass = new ShaderPass(STAGEFORGE_FXAA_SHADER);
        this.composer.addPass(this.fxaaPass);
      }
      this.fxaaPass.enabled = true;
      this.updateFxaaResolution();
    } else if (this.fxaaPass) {
      this.composer.removePass(this.fxaaPass);
      this.fxaaPass.dispose();
      this.fxaaPass = null;
    }
  }

  public setBloomStrength(strength: number): void {
    if (!this.bloomPass) return;
    this.bloomPass.strength = strength;
    this.bloomPass.enabled = strength > 0.001;
  }

  public setSize(width: number, height: number, dpr: number): void {
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);
    this.updateFxaaResolution();
  }

  public render(deltaTime?: number): void {
    this.composer.render(deltaTime);
  }

  public activePassNames(): string[] {
    const activePasses: string[] = [];
    for (const p of this.composer.passes) {
      if (!p.enabled) continue;
      if (p === this.renderPass) activePasses.push('RenderPass');
      else if (p === this.bloomPass) activePasses.push('UnrealBloomPass');
      else if (p === this.outputPass) activePasses.push('OutputPass');
      else if (p === this.fxaaPass) activePasses.push('FXAAPass');
      else activePasses.push(p.constructor?.name ?? 'Pass');
    }
    return activePasses;
  }

  public describePasses(): { name: string; enabled: boolean }[] {
    return this.composer.passes.map((pass) => ({
      name: pass.constructor?.name ?? 'Pass',
      enabled: pass.enabled,
    }));
  }

  /** R2-M2: Release offscreen GPU render targets when Cinematic takes over so both pipelines never co-exist in VRAM. */
  public releaseRenderTargets(): void {
    this.composer.renderTarget1.dispose();
    this.composer.renderTarget2.dispose();
    if (this.bloomPass) {
      this.composer.removePass(this.bloomPass);
      this.bloomPass.dispose();
      this.bloomPass = null;
    }
  }

  public releaseLostContextBindings(): void {
    this.composer.renderTarget1.dispose();
    this.composer.renderTarget2.dispose();
    if (this.bloomPass) {
      this.bloomPass.renderTargetBright.dispose();
      this.bloomPass.renderTargetsHorizontal.forEach((target) => target.dispose());
      this.bloomPass.renderTargetsVertical.forEach((target) => target.dispose());
    }
    // Three's fullscreen passes share this geometry. Leave pass state and the XR layer intact.
    new FullScreenQuad().dispose();
  }

  public dispose(): void {
    this.composer.passes.forEach((pass) => pass.dispose());
    this.composer.dispose();
    this.bloomPass = null;
    this.fxaaPass = null;
  }
}

interface CachedApplySettings {
  width: number;
  height: number;
  dpr: number;
  renderSettings: RenderSettings;
  renderTier: RenderTier;
  prefersReducedMotion: boolean;
  bloomStrength: number;
}

/**
 * Wave E EL2 switchable desktop post pipeline (0 XR bytes).
 * Wraps the synchronous `EnginePostPipeline` and lazily imports `./cinematicPipeline` ONLY when
 * Cinematic depth features (`depthFx` or `contactAo`) are enabled, keeping Balanced/Performance
 * startup cost at 0 B and guaranteeing zero blank frames while the chunk resolves.
 */
export class SwitchablePostPipeline implements EnginePostPipelineLike {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private activeCamera: THREE.Camera;
  private dpr: number;
  private readonly options: PostPipelineCreateOptions;
  private readonly base: EnginePostPipeline;

  private cinematic: CinematicPostPipeline | null = null;
  private cinematicMod: typeof import('./cinematicPipeline') | null = null;
  private cinematicLoadPromise: Promise<void> | null = null;
  private cinematicUnsupported = false;
  private xrSuppressed = false;
  private baseTargetsReleased = false;
  private cinematicFlags: CinematicDepthFlags = {
    depthFx: false,
    contactAo: false,
    heroShadows: false,
  };
  private lastApply: CachedApplySettings | null = null;
  private lastBloomStrength: number | null = null;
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
    this.dpr = dpr;
    this.options = options;
    this.base = new EnginePostPipeline(renderer, scene, camera, dpr);
  }

  private effectiveCinematicFlags(settings?: RenderSettings): CinematicDepthFlags {
    return {
      depthFx: typeof settings?.depthFx === 'boolean' ? settings.depthFx : this.cinematicFlags.depthFx,
      contactAo: typeof settings?.contactAo === 'boolean' ? settings.contactAo : this.cinematicFlags.contactAo,
      heroShadows: typeof settings?.heroShadows === 'boolean' ? settings.heroShadows : this.cinematicFlags.heroShadows,
    };
  }

  private wantsCinematicPipeline(settings?: RenderSettings): boolean {
    if (this.xrSuppressed || this.cinematicUnsupported) return false;
    const flags = this.effectiveCinematicFlags(settings);
    return flags.depthFx || flags.contactAo || flags.heroShadows;
  }

  private isCinematicActive(): boolean {
    return this.cinematic !== null && this.wantsCinematicPipeline(this.lastApply?.renderSettings);
  }

  private releaseBaseTargetsOnce(): void {
    if (this.baseTargetsReleased) return;
    this.baseTargetsReleased = true;
    this.base.releaseRenderTargets();
  }

  private instantiateCinematicFromCache(): void {
    if (this.cinematic || !this.cinematicMod || this.cinematicUnsupported || this.disposed) return;
    const created = this.cinematicMod.createCinematicPostPipeline(
      this.renderer,
      this.scene,
      this.activeCamera,
      this.dpr,
      this.options,
    );
    if (!created) {
      this.cinematicUnsupported = true;
      return;
    }
    this.cinematic = created;
    this.cinematic.camera = this.activeCamera;
    // R2-M2: Free Balanced/base composer targets immediately so both pipelines never occupy VRAM simultaneously.
    this.releaseBaseTargetsOnce();
    if (this.lastApply) {
      const a = this.lastApply;
      const flags = this.effectiveCinematicFlags(a.renderSettings);
      this.cinematic.applySettings(
        a.width,
        a.height,
        a.dpr,
        a.renderSettings,
        a.renderTier,
        a.prefersReducedMotion,
        a.bloomStrength,
        flags,
      );
      if (this.lastBloomStrength !== null) {
        this.cinematic.setBloomStrength(this.lastBloomStrength);
      }
    }
  }

  /** L1: Free Cinematic GPU render targets immediately when returning to Balanced/Performance. */
  private releaseCinematicTargets(): void {
    if (!this.cinematic) return;
    this.cinematic.dispose();
    this.cinematic = null;
  }

  private ensureCinematicLoaded(): void {
    if (this.cinematic || this.cinematicUnsupported || this.disposed) return;
    if (this.cinematicMod) {
      this.instantiateCinematicFromCache();
      return;
    }
    if (this.cinematicLoadPromise) return;
    this.cinematicLoadPromise = import('./cinematicPipeline')
      .then((mod) => {
        if (this.disposed) return;
        this.cinematicMod = mod;
        // Only allocate targets if Cinematic is still requested when the chunk resolves.
        if (this.wantsCinematicPipeline(this.lastApply?.renderSettings)) {
          this.instantiateCinematicFromCache();
        }
      })
      .catch(() => {
        // L2: Transient chunk load failures stay retryable instead of permanently disabling Cinematic.
      })
      .finally(() => {
        this.cinematicLoadPromise = null;
      });
  }

  public get camera(): THREE.Camera {
    return this.activeCamera;
  }

  public set camera(cam: THREE.Camera) {
    this.activeCamera = cam;
    this.base.camera = cam;
    if (this.cinematic) this.cinematic.camera = cam;
  }

  public get samples(): number {
    return this.isCinematicActive() ? this.cinematic!.samples : this.base.samples;
  }

  public get bloomAllocated(): boolean {
    return this.isCinematicActive() ? this.cinematic!.bloomAllocated : this.base.bloomAllocated;
  }

  public get bloomActive(): boolean {
    return this.isCinematicActive() ? this.cinematic!.bloomActive : this.base.bloomActive;
  }

  public setCinematicFlags(flags: CinematicDepthFlags): void {
    this.cinematicFlags = {
      depthFx: Boolean(flags.depthFx),
      contactAo: Boolean(flags.contactAo),
      heroShadows: Boolean(flags.heroShadows),
    };
    const effective = this.effectiveCinematicFlags(this.lastApply?.renderSettings);
    const wantCin = !this.xrSuppressed && !this.cinematicUnsupported && (effective.depthFx || effective.contactAo || effective.heroShadows);
    if (wantCin) {
      this.ensureCinematicLoaded();
    } else {
      this.releaseCinematicTargets();
    }
    if (this.lastApply) {
      const a = this.lastApply;
      if (this.cinematic && wantCin) {
        this.releaseBaseTargetsOnce();
        this.cinematic.applySettings(
          a.width,
          a.height,
          a.dpr,
          a.renderSettings,
          a.renderTier,
          a.prefersReducedMotion,
          a.bloomStrength,
          effective,
        );
      } else {
        this.baseTargetsReleased = false;
        this.base.applySettings(
          a.width,
          a.height,
          a.dpr,
          a.renderSettings,
          a.renderTier,
          a.prefersReducedMotion,
          a.bloomStrength,
        );
      }
    }
  }

  public applySettings(
    width: number,
    height: number,
    dpr: number,
    renderSettings: RenderSettings,
    renderTier: RenderTier,
    prefersReducedMotion: boolean,
    bloomStrength: number,
  ): void {
    this.dpr = dpr;
    this.lastApply = {
      width,
      height,
      dpr,
      renderSettings,
      renderTier,
      prefersReducedMotion,
      bloomStrength,
    };
    this.lastBloomStrength = null;
    const effective = this.effectiveCinematicFlags(renderSettings);
    const wantCin = !this.xrSuppressed && !this.cinematicUnsupported && (effective.depthFx || effective.contactAo || effective.heroShadows);
    if (wantCin) {
      this.ensureCinematicLoaded();
    } else {
      this.releaseCinematicTargets();
    }
    if (wantCin && this.cinematic) {
      this.releaseBaseTargetsOnce();
      this.cinematic.applySettings(
        width,
        height,
        dpr,
        renderSettings,
        renderTier,
        prefersReducedMotion,
        bloomStrength,
        effective,
      );
    } else {
      this.baseTargetsReleased = false;
      this.base.applySettings(
        width,
        height,
        dpr,
        renderSettings,
        renderTier,
        prefersReducedMotion,
        bloomStrength,
      );
    }
  }

  public setBloomStrength(strength: number): void {
    this.lastBloomStrength = strength;
    this.base.setBloomStrength(strength);
    this.cinematic?.setBloomStrength(strength);
  }

  public setSize(width: number, height: number, dpr: number): void {
    this.dpr = dpr;
    if (this.lastApply) {
      this.lastApply.width = width;
      this.lastApply.height = height;
      this.lastApply.dpr = dpr;
    }
    this.base.setSize(width, height, dpr);
    this.cinematic?.setSize(width, height, dpr);
  }

  public updateFxaaResolution(): void {
    this.base.updateFxaaResolution();
    this.cinematic?.updateFxaaResolution();
  }

  public render(deltaTime?: number): void {
    if (this.isCinematicActive()) {
      this.cinematic!.render(deltaTime);
    } else {
      this.baseTargetsReleased = false;
      this.base.render(deltaTime);
    }
  }

  public activePassNames(): string[] {
    return this.isCinematicActive() ? this.cinematic!.activePassNames() : this.base.activePassNames();
  }

  public describePasses(): { name: string; enabled: boolean }[] {
    return this.isCinematicActive() ? this.cinematic!.describePasses() : this.base.describePasses();
  }

  public estimateRenderTargetBytes(
    drawingWidth: number,
    drawingHeight: number,
    bloomScale: 1 | 0.5 | 0,
    bloomAllocated: boolean,
  ): number {
    if (this.isCinematicActive()) {
      return this.cinematic!.estimateRenderTargetBytes(drawingWidth, drawingHeight, bloomScale, bloomAllocated);
    }
    return estimateRenderTargetBytes({
      drawingWidth,
      drawingHeight,
      samples: this.base.samples,
      bloomScale,
      bloomAllocated,
    });
  }

  /**
   * EL7 / EL12: Synchronously disable Cinematic shadows/depthFx/AO and await `compileAsync`
   * BEFORE `renderer.xr.setSession` so XR frame 0 never runs shadow passes or exceeds XR draw ceilings.
   */
  public async prepareForXrEntry(): Promise<void> {
    this.xrSuppressed = true;
    const hadCinematic = this.cinematic !== null;
    const hadShadowMap = Boolean(this.renderer.shadowMap?.enabled);
    this.releaseCinematicTargets();
    if (!hadCinematic && !hadShadowMap) return;
    const compileAsync = (this.renderer as THREE.WebGLRenderer & {
      compileAsync?: (scene: THREE.Object3D, camera: THREE.Camera) => Promise<THREE.Object3D>;
    }).compileAsync;
    if (typeof compileAsync === 'function' && !this.disposed) {
      try {
        await compileAsync.call(this.renderer, this.scene, this.activeCamera);
      } catch {
        // Ignore compileAsync rejection if context lost or disposed during XR handoff.
      }
    }
  }

  /** Restore desktop Cinematic pipeline state after exiting an XR session. */
  public restoreAfterXrExit(): void {
    if (!this.xrSuppressed) return;
    this.xrSuppressed = false;
    if (this.disposed) return;
    if (this.lastApply) {
      const a = this.lastApply;
      this.applySettings(
        a.width,
        a.height,
        a.dpr,
        a.renderSettings,
        a.renderTier,
        a.prefersReducedMotion,
        a.bloomStrength,
      );
      if (this.lastBloomStrength !== null) {
        this.setBloomStrength(this.lastBloomStrength);
      }
    }
  }

  public getCinematicDiagnostics(): CinematicPipelineDiagnostics {
    if (this.isCinematicActive()) {
      return this.cinematic!.getDiagnostics();
    }
    return {
      active: false,
      loading: !this.xrSuppressed && this.cinematicLoadPromise !== null,
      depthFxActive: false,
      contactAoActive: false,
      heroShadowsActive: false,
      fxRTActive: false,
      fxObjectCount: 0,
      hookedMaterialCount: 0,
      estimatedRtBytes: 0,
      downgradeNotices: [],
      passTimingsMs: {
        opaqueMs: null,
        depthAoMs: null,
        fxMs: null,
        shadowsMs: null,
        postMs: null,
        source: 'none',
      },
      shadowStats: null,
    };
  }

  public releaseLostContextBindings(): void {
    this.base.releaseLostContextBindings();
    this.cinematic?.releaseLostContextBindings();
  }

  public dispose(): void {
    this.disposed = true;
    this.cinematic?.dispose();
    this.cinematic = null;
    this.base.dispose();
  }
}

export function createEnginePostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  dpr: number,
  options?: PostPipelineCreateOptions,
): EnginePostPipelineLike {
  return new SwitchablePostPipeline(renderer, scene, camera, dpr, options);
}
