import * as THREE from 'three';

/** Sentinel checked by `scripts/check-bundle.mjs` to enforce 100% lazy loading (0 B in startup closures). */
export const HERO_SHADOWS_SENTINEL = 'stageforge.heroShadows.v1';

/** Must match `BATCH_HIDDEN_LAYER` (`31`) in `renderBatcher.ts` (decoupled to avoid chunk splits; unit-tested). */
export const HERO_SHADOWS_BATCH_HIDDEN_LAYER = 31;
export const HERO_SHADOWS_BATCH_HIDDEN_MASK = (1 << HERO_SHADOWS_BATCH_HIDDEN_LAYER) >>> 0;

/** Locked EL7 Hero Shadows parameters. */
export const HERO_SHADOW_MAP_SIZE = 2048;
export const HERO_SHADOW_BIAS = -0.0004;
export const HERO_SHADOW_NORMAL_BIAS = 0.03;
export const HERO_SHADOW_CAMERA_NEAR = 0.85;
export const HERO_SHADOW_DARK_INTENSITY_EPS = 0.05;
export const HERO_SHADOW_ANALYTIC_DIM_FACTOR = 0.28;
/** Time constant (ms) for smoothly easing analytic contact shadow dimming when Hero Shadows engages (EL7). */
export const HERO_SHADOW_ANALYTIC_FADE_MS = 180;

const REFRESH_THROTTLE_MS = 500;

/** Lit Three.js material types that participate in PCF shadow reception & opaque casting. */
const LIT_MATERIAL_TYPES = new Set([
  'MeshStandardMaterial',
  'MeshPhysicalMaterial',
  'MeshLambertMaterial',
  'MeshPhongMaterial',
]);

/**
 * Fixture hardware & flat deck/floor names excluded from shadow casting (preventing moving-head
 * housings from self-shadowing their own proxy lenses and preventing flat deck slabs from self-shadowing).
 * Matches both unbatched names and `Batch: <name>` instanced batches.
 */
const NON_CASTER_NAME_RE = /^(?:Batch:\s*)?(?:Venue\b|Base housing|Truss clamp|Rubber feet|Pan yoke|Yoke arms|Tilt head|Head housing|Lens bezel|Optical lens|Laser chassis|Aperture bezel|Laser aperture|Strobe housing|Strobe bezel|Strobe tube|Strobe plate|Blinder housing|Blinder reflectors|Blinder lamp|LED cabinet backs|Main stage deck|Platforms|Front deck trim|Deck edge strip|Analytic contact shadows|Crowd footprints|Measure & Safety Overlay|Linked view selection|ILDA laser projection)/i;

const OVERLAY_SKIP_RE = /^(?:Measure & Safety Overlay|Linked view selection|TransformControls|Analytic contact shadows|Crowd footprints|ILDA laser projection)/i;

export interface HeroShadowStats {
  readonly active: boolean;
  readonly casterCount: number;
  readonly receiverCount: number;
  readonly renderedFrames: number;
  readonly skippedDarkFrames: number;
  readonly analyticDimmedCount: number;
  readonly mapSize: number;
  readonly shadowMapType: 'PCFShadowMap';
}

interface SavedMeshFlags {
  castShadow: boolean;
  receiveShadow: boolean;
}

interface SavedLightShadowState {
  castShadow: boolean;
  bias: number;
  normalBias: number;
  near: number;
  mapSizeW: number;
  mapSizeH: number;
}

interface SavedRendererShadowState {
  enabled: boolean;
  type: THREE.ShadowMapType;
  autoUpdate: boolean;
}

function isOpaqueLitMaterial(material: THREE.Material | THREE.Material[] | null | undefined): boolean {
  if (!material) return false;
  if (Array.isArray(material)) {
    for (let i = 0; i < material.length; i++) {
      if (isOpaqueLitMaterial(material[i])) return true;
    }
    return false;
  }
  if (material.transparent) return false;
  if (material.blending === THREE.AdditiveBlending) return false;
  return LIT_MATERIAL_TYPES.has(material.type);
}

/**
 * Pure EL7 blackout/dark-frame predicate.
 * Returns `true` when none of the active proxy `sideFills[0..1]` emit meaningful illumination so
 * shadow map rendering is skipped completely (`shadowMap.needsUpdate = false`).
 */
export function isDarkShadowFrame(sideFills: readonly THREE.SpotLight[]): boolean {
  const count = Math.min(2, sideFills.length);
  if (count === 0) return true;
  for (let i = 0; i < count; i++) {
    const light = sideFills[i];
    if (!light || !light.visible) continue;
    if (light.intensity <= HERO_SHADOW_DARK_INTENSITY_EPS) continue;
    const colorSum = light.color.r + light.color.g + light.color.b;
    if (colorSum > 0.001) return false;
  }
  return true;
}

/**
 * Pure EL7 post-batch caster/receiver classifier.
 * - Never touches hidden batched originals (`layers.mask === BATCH_HIDDEN_MASK`).
 * - Excludes fixture heads/housings/lenses, venue shells, overlays, and audience crowd from casting
 *   while allowing scenery, props, truss, stage/PA hardware, and user models to cast.
 * - Enables shadow reception across all opaque lit stage, floor, venue, crowd, and prop surfaces.
 */
export function classifyHeroShadowMesh(
  node: THREE.Object3D,
  inVenueSubtree: boolean,
  inOverlaySubtree: boolean,
): { eligible: boolean; cast: boolean; receive: boolean } {
  if (inOverlaySubtree) return { eligible: false, cast: false, receive: false };
  if ((node.layers.mask >>> 0) === HERO_SHADOWS_BATCH_HIDDEN_MASK) {
    return { eligible: false, cast: false, receive: false };
  }
  const mesh = node as THREE.Mesh;
  if (!mesh.isMesh || !mesh.material) {
    return { eligible: false, cast: false, receive: false };
  }
  const name = mesh.name || '';
  if (OVERLAY_SKIP_RE.test(name)) {
    return { eligible: false, cast: false, receive: false };
  }
  if (!isOpaqueLitMaterial(mesh.material)) {
    return { eligible: false, cast: false, receive: false };
  }

  const exportRole = mesh.userData?.exportRole as string | undefined;
  const isVenueSurface = inVenueSubtree || /^Batch:\s*Venue\b/i.test(name);
  const isAudience = exportRole === 'audience';
  const excludedCaster = isVenueSurface || isAudience || NON_CASTER_NAME_RE.test(name);

  return {
    eligible: true,
    cast: !excludedCaster,
    receive: true,
  };
}

function disposeLightShadowMaps(light: THREE.SpotLight): void {
  const shadow = light.shadow;
  if (!shadow) return;
  if (shadow.map) {
    if (shadow.map.depthTexture) {
      shadow.map.depthTexture.dispose();
      shadow.map.depthTexture = null;
    }
    shadow.map.dispose();
    shadow.map = null;
  }
  if (shadow.mapPass) {
    shadow.mapPass.dispose();
    shadow.mapPass = null;
  }
}

function computeShallowSceneHash(scene: THREE.Scene, batchGroup: THREE.Group | null): number {
  let h = scene.children.length * 37 + (batchGroup ? batchGroup.children.length * 137 : 0);
  const top = scene.children;
  for (let i = 0; i < top.length; i++) {
    h = (h * 31 + top[i].children.length) | 0;
  }
  return h;
}

/**
 * Wave E2 Hero Shadows controller (EL7).
 *
 * - Drives real `THREE.PCFShadowMap` (never removed `PCFSoftShadowMap` in r187) strictly on the
 *   2 existing proxy SpotLights (`sideFills[0..1]`), adding 0 new lights.
 * - Never toggles `castShadow` or `shadowMap.enabled` per frame. Instead keeps `autoUpdate = false`
 *   and skips shadow rendering on dark/blackout frames via `needsUpdate = false`.
 * - Tags casters/receivers post-batch without mutating batch keys or touching `BATCH_HIDDEN_MASK`.
 * - Smoothly dims analytic contact shadows (`Analytic contact shadows` + `Crowd footprints`) while
 *   active to prevent double-darkening, and restores everything cleanly on disable or XR entry.
 */
export class HeroShadowsController {
  public readonly sentinel = HERO_SHADOWS_SENTINEL;
  private active = false;
  private dirty = true;
  private lastRefreshMs = -Infinity;
  private lastStructureHash = 0;

  private savedRenderer: SavedRendererShadowState | null = null;
  private readonly savedLights = new WeakMap<THREE.SpotLight, SavedLightShadowState>();
  private readonly activeLights: THREE.SpotLight[] = [];
  private readonly savedMeshes = new WeakMap<THREE.Object3D, SavedMeshFlags>();
  private readonly taggedMeshes = new Set<THREE.Object3D>();
  private readonly savedFootprintOpacity = new WeakMap<THREE.Material, number>();
  private readonly dimmedAnalyticMeshes = new Set<THREE.Object3D>();

  private casterCount = 0;
  private receiverCount = 0;
  private renderedFrames = 0;
  private skippedDarkFrames = 0;
  private analyticDimFactor = 1.0;
  private lastAnalyticFadeMs = -Infinity;

  public get isActive(): boolean {
    return this.active;
  }

  public markDirty(): void {
    this.dirty = true;
  }

  public enable(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    sideFills: readonly THREE.SpotLight[],
    batchGroup: THREE.Group | null,
    nowMs: number,
  ): void {
    if (!renderer.shadowMap) return;

    if (!this.savedRenderer) {
      this.savedRenderer = {
        enabled: renderer.shadowMap.enabled,
        type: renderer.shadowMap.type,
        autoUpdate: renderer.shadowMap.autoUpdate,
      };
    }

    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = false;

    this.activeLights.length = 0;
    const count = Math.min(2, sideFills.length);
    for (let i = 0; i < count; i++) {
      const light = sideFills[i];
      if (!light) continue;
      if (!this.savedLights.has(light)) {
        this.savedLights.set(light, {
          castShadow: light.castShadow,
          bias: light.shadow.bias,
          normalBias: light.shadow.normalBias,
          near: light.shadow.camera.near,
          mapSizeW: light.shadow.mapSize.width,
          mapSizeH: light.shadow.mapSize.height,
        });
      }
      light.castShadow = true;
      light.shadow.mapSize.set(HERO_SHADOW_MAP_SIZE, HERO_SHADOW_MAP_SIZE);
      light.shadow.bias = HERO_SHADOW_BIAS;
      light.shadow.normalBias = HERO_SHADOW_NORMAL_BIAS;
      light.shadow.camera.near = HERO_SHADOW_CAMERA_NEAR;
      // EL7: Omit redundant manual shadow.camera.far (SpotLightShadow.updateMatrices derives it from light.distance).
      light.shadow.camera.updateProjectionMatrix();
      this.activeLights.push(light);
    }

    this.active = true;
    this.dirty = true;
    this.lastAnalyticFadeMs = nowMs;
    this.syncSceneTags(scene, batchGroup, nowMs, true);
  }

  private applyAnalyticDimToNode(node: THREE.Object3D, factor: number): void {
    if (node.name === 'Analytic contact shadows') {
      const mat = (node as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
      if (mat?.isShaderMaterial && mat.uniforms?.uHeroShadowDim) {
        mat.uniforms.uHeroShadowDim.value = factor;
      }
    } else if (node.name === 'Crowd footprints') {
      const mat = (node as THREE.Mesh).material as THREE.Material | undefined;
      if (mat && !Array.isArray(mat) && typeof mat.opacity === 'number') {
        if (!this.savedFootprintOpacity.has(mat)) {
          this.savedFootprintOpacity.set(mat, mat.opacity);
        }
        const baseOpacity = this.savedFootprintOpacity.get(mat) ?? 1;
        mat.opacity = baseOpacity * factor;
      }
    }
  }

  private advanceAnalyticFade(nowMs: number): void {
    const dtMs = Number.isFinite(this.lastAnalyticFadeMs)
      ? Math.max(0, Math.min(250, nowMs - this.lastAnalyticFadeMs))
      : 16;
    this.lastAnalyticFadeMs = nowMs;
    if (Math.abs(this.analyticDimFactor - HERO_SHADOW_ANALYTIC_DIM_FACTOR) <= 0.002) {
      this.analyticDimFactor = HERO_SHADOW_ANALYTIC_DIM_FACTOR;
    } else {
      const alpha = 1 - Math.exp(-dtMs / HERO_SHADOW_ANALYTIC_FADE_MS);
      this.analyticDimFactor += (HERO_SHADOW_ANALYTIC_DIM_FACTOR - this.analyticDimFactor) * alpha;
    }
    for (const node of this.dimmedAnalyticMeshes) {
      this.applyAnalyticDimToNode(node, this.analyticDimFactor);
    }
  }

  private syncSceneTags(
    scene: THREE.Scene,
    batchGroup: THREE.Group | null,
    nowMs: number,
    force: boolean,
  ): void {
    const hash = computeShallowSceneHash(scene, batchGroup);
    const structuralEdge = force || this.dirty || hash !== this.lastStructureHash;
    if (!structuralEdge && nowMs - this.lastRefreshMs < REFRESH_THROTTLE_MS) {
      return;
    }
    this.dirty = false;
    this.lastRefreshMs = nowMs;
    this.lastStructureHash = hash;

    let casters = 0;
    let receivers = 0;
    const seen = new Set<THREE.Object3D>();
    const seenAnalytic = new Set<THREE.Object3D>();

    const visit = (
      node: THREE.Object3D,
      allowBatchGroup: boolean,
      inVenueSubtree: boolean,
      inOverlaySubtree: boolean,
    ): void => {
      if (!allowBatchGroup && batchGroup && node === batchGroup) return;
      const name = node.name || '';
      const nextVenue = inVenueSubtree || name === 'Venue';
      const nextOverlay = inOverlaySubtree || OVERLAY_SKIP_RE.test(name);

      // Dim analytic contact shadows while Hero Shadows is active (EL7 no double-darkening).
      if ((node.layers.mask >>> 0) !== HERO_SHADOWS_BATCH_HIDDEN_MASK) {
        if (name === 'Analytic contact shadows') {
          const mat = (node as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
          if (mat?.isShaderMaterial && mat.uniforms?.uHeroShadowDim) {
            this.applyAnalyticDimToNode(node, this.analyticDimFactor);
            seenAnalytic.add(node);
            this.dimmedAnalyticMeshes.add(node);
          }
        } else if (name === 'Crowd footprints') {
          const mat = (node as THREE.Mesh).material as THREE.Material | undefined;
          if (mat && !Array.isArray(mat) && typeof mat.opacity === 'number') {
            this.applyAnalyticDimToNode(node, this.analyticDimFactor);
            seenAnalytic.add(node);
            this.dimmedAnalyticMeshes.add(node);
          }
        }
      }

      const role = classifyHeroShadowMesh(node, nextVenue, nextOverlay);
      if (role.eligible) {
        if (!this.savedMeshes.has(node)) {
          this.savedMeshes.set(node, {
            castShadow: node.castShadow,
            receiveShadow: node.receiveShadow,
          });
        }
        node.castShadow = role.cast;
        node.receiveShadow = role.receive;
        this.taggedMeshes.add(node);
        seen.add(node);
        if (role.cast) casters++;
        if (role.receive) receivers++;
      }

      const children = node.children;
      for (let i = 0; i < children.length; i++) {
        visit(children[i], allowBatchGroup, nextVenue, nextOverlay);
      }
    };

    visit(scene, false, false, false);
    if (batchGroup) {
      visit(batchGroup, true, false, false);
    }

    // L3: Restore original flags before dropping meshes that stopped qualifying or were detached.
    for (const prev of this.taggedMeshes) {
      if (!seen.has(prev)) {
        const saved = this.savedMeshes.get(prev);
        if (saved) {
          prev.castShadow = saved.castShadow;
          prev.receiveShadow = saved.receiveShadow;
        }
        this.taggedMeshes.delete(prev);
      }
    }
    for (const prev of this.dimmedAnalyticMeshes) {
      if (!seenAnalytic.has(prev)) {
        this.applyAnalyticDimToNode(prev, 1.0);
        this.dimmedAnalyticMeshes.delete(prev);
      }
    }

    this.casterCount = casters;
    this.receiverCount = receivers;
  }

  /**
   * Called right before Pass A while `camera.layers` is Layer 0 only.
   * Returns the active shadow-casting lights when a shadow render is needed on this frame,
   * or `null` when the frame is dark/blackout (shadow rendering skipped cleanly).
   */
  public prepareFrame(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    sideFills: readonly THREE.SpotLight[],
    batchGroup: THREE.Group | null,
    nowMs: number,
  ): THREE.SpotLight[] | null {
    if (!this.active || !renderer.shadowMap) return null;

    // If `sideFills` was populated after first enable, bind them now without toggling per frame.
    if (this.activeLights.length === 0 && sideFills.length > 0) {
      this.enable(renderer, scene, sideFills, batchGroup, nowMs);
    }

    this.syncSceneTags(scene, batchGroup, nowMs, false);
    this.advanceAnalyticFade(nowMs);
    renderer.shadowMap.autoUpdate = false;

    if (isDarkShadowFrame(this.activeLights)) {
      renderer.shadowMap.needsUpdate = false;
      this.skippedDarkFrames++;
      return null;
    }

    renderer.shadowMap.needsUpdate = true;
    this.renderedFrames++;
    return this.activeLights;
  }

  private restoreAnalyticDimming(scene: THREE.Scene | null): void {
    const restoreNode = (node: THREE.Object3D): void => {
      if (node.name === 'Analytic contact shadows') {
        const mat = (node as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
        if (mat?.isShaderMaterial && mat.uniforms?.uHeroShadowDim) {
          mat.uniforms.uHeroShadowDim.value = 1.0;
        }
      } else if (node.name === 'Crowd footprints') {
        const mat = (node as THREE.Mesh).material as THREE.Material | undefined;
        if (mat && !Array.isArray(mat)) {
          const orig = this.savedFootprintOpacity.get(mat);
          if (orig !== undefined) mat.opacity = orig;
        }
      }
    };

    for (const node of this.dimmedAnalyticMeshes) {
      restoreNode(node);
    }
    this.dimmedAnalyticMeshes.clear();

    if (scene) {
      scene.traverse((node) => {
        if (node.name === 'Analytic contact shadows' || node.name === 'Crowd footprints') {
          restoreNode(node);
        }
      });
    }
  }

  /**
   * Synchronously disable Hero Shadows, restore every mesh/light/analytic-shadow flag, and
   * free the 2x 2048^2 shadow map render targets + depth textures (64 MiB VRAM in Three r187).
   */
  public disableAndRelease(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene | null,
    sideFills?: readonly THREE.SpotLight[],
  ): void {
    this.restoreAnalyticDimming(scene);

    for (const mesh of this.taggedMeshes) {
      const saved = this.savedMeshes.get(mesh);
      if (saved) {
        mesh.castShadow = saved.castShadow;
        mesh.receiveShadow = saved.receiveShadow;
      }
    }
    this.taggedMeshes.clear();

    const lightsToClean = new Set<THREE.SpotLight>(this.activeLights);
    if (sideFills) {
      for (let i = 0; i < Math.min(2, sideFills.length); i++) {
        if (sideFills[i]) lightsToClean.add(sideFills[i]);
      }
    }
    for (const light of lightsToClean) {
      const saved = this.savedLights.get(light);
      if (saved) {
        light.castShadow = saved.castShadow;
        light.shadow.bias = saved.bias;
        light.shadow.normalBias = saved.normalBias;
        light.shadow.camera.near = saved.near;
        light.shadow.mapSize.set(saved.mapSizeW, saved.mapSizeH);
        light.shadow.camera.updateProjectionMatrix();
      } else {
        light.castShadow = false;
      }
      disposeLightShadowMaps(light);
    }
    this.activeLights.length = 0;

    if (renderer.shadowMap) {
      renderer.shadowMap.enabled = this.savedRenderer?.enabled ?? false;
      renderer.shadowMap.type = this.savedRenderer?.type ?? THREE.PCFShadowMap;
      renderer.shadowMap.autoUpdate = this.savedRenderer?.autoUpdate ?? true;
      renderer.shadowMap.needsUpdate = false;
    }

    this.active = false;
    this.casterCount = 0;
    this.receiverCount = 0;
    this.analyticDimFactor = 1.0;
    this.lastAnalyticFadeMs = -Infinity;
    this.dirty = true;
  }

  public releaseLostContextBindings(): void {
    for (const light of this.activeLights) {
      disposeLightShadowMaps(light);
    }
    this.dirty = true;
  }

  public getStats(): HeroShadowStats {
    return {
      active: this.active,
      casterCount: this.casterCount,
      receiverCount: this.receiverCount,
      renderedFrames: this.renderedFrames,
      skippedDarkFrames: this.skippedDarkFrames,
      analyticDimmedCount: this.dimmedAnalyticMeshes.size,
      mapSize: HERO_SHADOW_MAP_SIZE,
      shadowMapType: 'PCFShadowMap',
    };
  }
}
