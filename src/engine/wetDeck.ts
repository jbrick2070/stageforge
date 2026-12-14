import { withExportRole } from './exportRole';
import * as THREE from 'three';
import {
  hasShaderHook,
  registerShaderHook,
  replaceAnchorOnce,
  unregisterShaderHook,
  type ShaderHookDescriptor,
} from './shaderHookRegistry';

export type StageEnvironmentComposition = 'legacy' | 'wet-neutral';

export interface EnvironmentPanelPlan {
  size: readonly [number, number];
  position: readonly [number, number, number];
  lookAt: readonly [number, number, number];
  radiance: readonly [number, number, number];
}

export interface StageEnvironmentPlan {
  composition: StageEnvironmentComposition;
  background: number;
  blur: number;
  panels: readonly EnvironmentPanelPlan[];
}

export interface WetDeckEnvironmentStats {
  requested: boolean;
  active: boolean;
  composition: StageEnvironmentComposition;
  targetId: number;
  targetUuid: string;
  targetWidth: number;
  targetHeight: number;
  buildCount: number;
  persistentTargetCount: 0 | 1;
  narrowStripCount: number;
  extraGpuBytes: 0;
  sceneOwnsTargetTexture: boolean;
}

let nextEnvironmentTargetId = 1;

function panel(size: EnvironmentPanelPlan['size'], position: EnvironmentPanelPlan['position'],
  lookAt: EnvironmentPanelPlan['lookAt'], radiance: EnvironmentPanelPlan['radiance']): EnvironmentPanelPlan {
  return { size, position, lookAt, radiance };
}

/**
 * Deterministic source scene for the one StageEngine PMREM target. The wet plan replaces the
 * legacy blue/purple cards with a dark venue shell and near-neutral rig strips. It is distant lighting only:
 * no fixture position, LED media, show colour, clock, audio, or camera value enters this plan.
 */
export function stageEnvironmentPlan(wetDeck: boolean): StageEnvironmentPlan {
  if (!wetDeck) {
    return {
      composition: 'legacy',
      background: 0x090c14,
      blur: 0.04,
      panels: [
        panel([20, 6], [0, 10, -10], [0, 10, 0], [0.04373502925049377, 0.13286832154414627, 0.31854677811435356]),
        panel([20, 4], [12, 6, 8], [0, 6, 8], [0.09084171117479915, 0.015996293361446288, 0.13286832154414627]),
        panel([16, 8], [-4, 12, 7], [0, 3, 0], [1.8, 1.7, 1.55]),
      ],
    };
  }

  return {
    composition: 'wet-neutral',
    background: 0x06080c,
    blur: 0.04,
    panels: [
      panel([40, 38], [0, 17, 0], [0, 0, 0], [0.009, 0.010, 0.012]),
      ...[-1, 1].flatMap(side => [
        panel([38, 17], [side * 20, 8.5, 0], [0, 8.5, 0], [0.025, 0.027, 0.032]),
        panel([20, 0.48], [side * 12, 9, 0], [0, 2, 0], [0.88, 0.89, 0.92]),
        panel([28, 0.64], [0, 11, side * 12], [0, 2, 0], [1.50, 1.48, 1.43]),
      ]),
      panel([14, 0.34], [0, 7, 16], [0, 1, 0], [0.55, 0.57, 0.60]),
    ],
  };
}

export function buildStageEnvironment(
  renderer: THREE.WebGLRenderer,
  wetDeck: boolean,
): { target: THREE.WebGLRenderTarget; stats: Omit<WetDeckEnvironmentStats, 'sceneOwnsTargetTexture'> } {
  const plan = stageEnvironmentPlan(wetDeck);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(plan.background);
  const panels: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  const pmrem = new THREE.PMREMGenerator(renderer);
  try {
    for (const panel of plan.panels) {
      const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      material.color.setRGB(panel.radiance[0], panel.radiance[1], panel.radiance[2]);
      const mesh = withExportRole(new THREE.Mesh(new THREE.PlaneGeometry(panel.size[0], panel.size[1]), material), 'preview');
      mesh.position.set(panel.position[0], panel.position[1], panel.position[2]);
      mesh.lookAt(panel.lookAt[0], panel.lookAt[1], panel.lookAt[2]);
      panels.push(mesh);
      envScene.add(mesh);
    }
    const target = pmrem.fromScene(envScene, plan.blur);
    return {
      target,
      stats: {
        requested: wetDeck,
        active: wetDeck,
        composition: plan.composition,
        targetId: nextEnvironmentTargetId++,
        targetUuid: target.texture.uuid,
        targetWidth: target.width,
        targetHeight: target.height,
        buildCount: 1,
        persistentTargetCount: 1,
        narrowStripCount: wetDeck ? plan.panels.filter(panel => panel.size[1] < 1).length : 0,
        extraGpuBytes: 0,
      },
    };
  } finally {
    for (const panel of panels) {
      panel.geometry.dispose();
      panel.material.dispose();
    }
    pmrem.dispose();
  }
}

const WET_DECK_HOOK_ID = 'wet-deck';
const WET_DECK_CACHE_KEY = '|stageforge-wet-deck-v1';

const WET_DECK_SHADER_HOOK: ShaderHookDescriptor = {
  id: WET_DECK_HOOK_ID,
  cacheKey: WET_DECK_CACHE_KEY,
  order: 10,
  patch(shader) {
    const marker = '#include <roughnessmap_fragment>';
    const patched = replaceAnchorOnce(
      shader.fragmentShader,
      marker,
      `${marker}
#if defined( USE_MAP ) && !defined( USE_ROUGHNESSMAP )
  // Reuse the existing seeded Marley sample: darker seams stay rough while brighter
  // scuffs break the neutral grazing strips without another texture allocation or lookup.
  roughnessFactor = 0.69 - sampledDiffuseColor.g * 3.5;
  #if defined( TONE_MAPPING )
    // Direct XR output guard: avoid subpixel specular shimmer on stereo headsets.
    roughnessFactor = max(0.12, roughnessFactor);
  #endif
#endif`,
      WET_DECK_HOOK_ID,
    );
    if (patched.applied) shader.fragmentShader = patched.source;
  },
};

/**
 * Add spatial roughness breakup without allocating another texture. The seeded Marley albedo
 * already contains seams, grain and scuffs; its decoded sample plus the same repeated UVs drive a
 * conservative roughness response. Sprint 18's explicit roughness map remains authoritative.
 */
export function setWetDeckMaterial(material: THREE.MeshStandardMaterial, enabled: boolean): void {
  const active = hasShaderHook(material, WET_DECK_HOOK_ID);
  if (active === enabled) return;
  if (enabled) registerShaderHook(material, WET_DECK_SHADER_HOOK);
  else unregisterShaderHook(material, WET_DECK_HOOK_ID);
}
