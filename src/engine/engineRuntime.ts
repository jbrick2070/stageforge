import type * as THREE from 'three';
import type { RenderTier } from './hardwareMaterials';
import type { RenderSettings } from './renderSettings';
import type { CinematicDepthFlags } from './qualityPolicy';
import type { DetailedHumans, DetailedHumanDisplay } from './detailedHumans';
import type { CrowdDanceUniforms } from './crowdDanceShader';
import type { computeFrameLuminanceGrid } from './renderProbe';
import type { humanSuppression, readHumanRenderer } from '../data/detailedCrowdModels';
import type { SurfaceLightingRuntime } from './surfaceLighting';

/** Minimal camera controls contract satisfied by Three.js OrbitControls and XR null-controls. */
export interface ViewControlsLike {
  enabled: boolean;
  enableDamping: boolean;
  dampingFactor: number;
  maxPolarAngle: number;
  minDistance: number;
  maxDistance: number;
  screenSpacePanning: boolean;
  zoomToCursor: boolean;
  panSpeed: number;
  rotateSpeed: number;
  zoomSpeed: number;
  enableRotate: boolean;
  minZoom: number;
  maxZoom: number;
  mouseButtons: {
    LEFT?: THREE.MOUSE | null;
    MIDDLE?: THREE.MOUSE | null;
    RIGHT?: THREE.MOUSE | null;
  };
  touches: {
    ONE?: THREE.TOUCH | null;
    TWO?: THREE.TOUCH | null;
  };
  target: THREE.Vector3;
  update(): boolean | void;
  connect(domElement: HTMLElement): void;
  disconnect(): void;
  addEventListener(type: string, listener: () => void): void;
  dispose(): void;
}

/** Wave E1/E2: Minimal read-only bindings exposed by StageEngine to the desktop Cinematic pipeline. */
export interface CinematicEngineBindings {
  readonly batchGroup: THREE.Group | null;
  readonly sideFills: readonly THREE.SpotLight[];
}

export interface CinematicPassTimingsMs {
  readonly opaqueMs: number | null;
  readonly depthAoMs: number | null;
  readonly fxMs: number | null;
  readonly shadowsMs: number | null;
  readonly postMs: number | null;
  readonly source: 'gpu' | 'cpu' | 'none';
}

export interface HeroShadowDiagnostics {
  readonly active: boolean;
  readonly casterCount: number;
  readonly receiverCount: number;
  readonly renderedFrames: number;
  readonly skippedDarkFrames: number;
  readonly analyticDimmedCount: number;
  readonly mapSize: number;
  readonly shadowMapType: 'PCFShadowMap';
}

export interface CinematicPipelineDiagnostics {
  readonly active: boolean;
  readonly loading: boolean;
  readonly depthFxActive: boolean;
  readonly contactAoActive: boolean;
  readonly heroShadowsActive: boolean;
  readonly fxRTActive: boolean;
  readonly fxObjectCount: number;
  readonly hookedMaterialCount: number;
  readonly estimatedRtBytes: number;
  readonly downgradeNotices: readonly string[];
  readonly passTimingsMs: CinematicPassTimingsMs;
  readonly shadowStats: HeroShadowDiagnostics | null;
}

export interface PostPipelineCreateOptions {
  readonly getCinematicBindings?: () => CinematicEngineBindings;
  readonly onToast?: (message: string) => void;
}

/** Optional desktop post-processing chain injected by Studio (`xr-show` runs direct hardware MSAA). */
export interface EnginePostPipelineLike {
  camera: THREE.Camera;
  readonly samples: number;
  readonly bloomAllocated: boolean;
  readonly bloomActive: boolean;
  applySettings(
    width: number,
    height: number,
    dpr: number,
    renderSettings: RenderSettings,
    renderTier: RenderTier,
    prefersReducedMotion: boolean,
    bloomStrength: number,
  ): void;
  setCinematicFlags?(flags: CinematicDepthFlags): void;
  getCinematicDiagnostics?(): CinematicPipelineDiagnostics;
  prepareForXrEntry?(): Promise<void>;
  restoreAfterXrExit?(): void;
  estimateRenderTargetBytes?(
    drawingWidth: number,
    drawingHeight: number,
    bloomScale: 1 | 0.5 | 0,
    bloomAllocated: boolean,
  ): number;
  setBloomStrength(strength: number): void;
  setSize(width: number, height: number, dpr: number): void;
  updateFxaaResolution(): void;
  render(deltaTime?: number): void;
  activePassNames(): string[];
  describePasses(): { name: string; enabled: boolean }[];
  releaseLostContextBindings(): void;
  dispose(): void;
}

/**
 * Synchronous dependency-injection kit passed by desktop Studio (`engineStudioKit.ts`).
 * `xr-show.html` omits it completely so OrbitControls, EffectComposer/Bloom/FXAA,
 * DetailedHumans, GLTFExporter, and renderProbe stay strictly outside XR startup closure.
 */
export interface StageEngineRuntime {
  readonly createGearPreview?: typeof import('./engineStudioKit').createGearPreview;
  readonly collectLinkedMeshes?: typeof import('./engineStudioKit').collectLinkedMeshes;
  readonly showProceduralStage?: typeof import('./engineStudioKit').showProceduralStage;
  readonly hangDiagnostics?: typeof import('./engineStudioKit').hangDiagnostics;
  readonly missingExportRoles?: typeof import('./engineStudioKit').missingExportRoles;
  readonly laserPreviewColors?: typeof import('./engineStudioKit').laserPreviewColors;
  readonly createPostPipeline?: (
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    dpr: number,
    options?: PostPipelineCreateOptions,
  ) => EnginePostPipelineLike;
  readonly createOrbitControls?: (camera: THREE.Camera, domElement?: HTMLElement) => ViewControlsLike;
  readonly readHumanRenderer?: typeof readHumanRenderer;
  readonly humanSuppression?: typeof humanSuppression;
  readonly createDetailedHumans?: (
    onDisplay: (display: DetailedHumanDisplay) => void,
    onRestoreProcedural: () => void,
    onBindLighting: () => void,
    crowdDance: CrowdDanceUniforms,
  ) => DetailedHumans;
  readonly computeFrameLuminanceGrid?: typeof computeFrameLuminanceGrid;
  readonly surfaceLighting?: SurfaceLightingRuntime;
  /** ILDA laser-picture playback. Only the Studio can load a clip, so `xr-show.html` never downloads it. */
  readonly ilda?: {
    readonly BakedIldaClip: typeof import('./ildaRenderer').BakedIldaClip;
    readonly ildaScanEnergyBudget: typeof import('./ildaScanEnergy').ildaScanEnergyBudget;
  };
  /** DL13: 100% lazy capture session loader (0 B in main startup and xr-show.html). */
  readonly loadCaptureSession?: () => Promise<typeof import('../capture/captureSession')>;
}
