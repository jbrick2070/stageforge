import * as THREE from 'three';
import { exportRoleOf, requiresExportRole } from './exportRole';
import { orderGlbImages } from './orderGlbImages';
import { buildPlatformDeck, buildVenueArchitecture, type SharedMaterials } from './geometryBuilders';
import {
  atlasSizeForTier,
  generateDeckPixels,
  pixelsToCanvasTexture,
  STAGE_DECK_BASE_ROUGHNESS,
  STAGE_DECK_REPEAT_X,
  STAGE_DECK_REPEAT_Y,
  STAGE_DECK_SEED,
  type RenderTier,
} from './hardwareMaterials';
import { buildScenicPiece } from './scenicProps';
import { LED_DISPLAY_MATERIAL_NAME } from './fohFraming';
import { authoredTrussGeometry, buildDeckAccess, layoutDeckAccess } from './stageDetail';
import { buildAuthoredAccessReservations } from '../data/venueAccessDrapes';
import type { VenueArchitecture } from '../types/venueTypes';
import type { FloorFxUnit, MountedFixtureGroup, RigConfig, StageProp } from '../types/show';

import type { FixturePatchUnit } from '../data/dmxPatch';
import { nameFixtureUnit } from './fixtureNaming';
export { nameFixtureUnit };

export const MAX_GLB_CABINET_BACK_INSTANCES = 2000;
let warnedMissingExportRole = false;

interface AuthoredPropTransform {
  root: THREE.Object3D;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
}

interface AuthoredFixturePose {
  yoke: THREE.Group;
  head: THREE.Group;
  currentPan: number;
  currentTilt: number;
}

/** Capture geometry, materials and local poses synchronously, before the show advances. */
function buildStageSnapshot(rig: RigConfig, roots: THREE.Object3D[], mats: SharedMaterials,
  authoredProp?: AuthoredPropTransform, focusedFixture?: AuthoredFixturePose) {
  const scene = new THREE.Scene();
  scene.name = rig.name;
  scene.userData = { application: 'StageForge', units: 'metres', venue: rig.venue };
  const geometries = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  const materials = new Map<THREE.Material, THREE.Material>();
  const names = new Map(Object.entries(mats).map(([name, mat]) => [mat as THREE.Material, name]));
  const screen = new THREE.MeshStandardMaterial({
    name: 'LED display surface', color: 0x26292e, roughness: 0.64, side: THREE.DoubleSide,
  });
  let cabinetBackNodes = 0;
  let deck: THREE.Object3D | undefined;
  const tempTextures: THREE.Texture[] = [];

  function geometryFor(source: THREE.BufferGeometry) {
    let geometry = geometries.get(source);
    if (!geometry) {
      // GLTFExporter may normalize attributes and generate indices. Keep those
      // writes isolated from meshes that the concert renderer is still drawing.
      geometry = source.clone();
      const colors = geometry.getAttribute('color');
      if (colors) for (let i = 0; i < colors.count; i++) {
        colors.setXYZ(i, THREE.MathUtils.clamp(colors.getX(i), 0, 1),
          THREE.MathUtils.clamp(colors.getY(i), 0, 1), THREE.MathUtils.clamp(colors.getZ(i), 0, 1));
      }
      geometries.set(source, geometry);
    }
    return geometry;
  }

  function materialFor(source: THREE.Material) {
    if (source instanceof THREE.ShaderMaterial) return source.name === LED_DISPLAY_MATERIAL_NAME ? screen : null;
    let material = materials.get(source);
    if (!material) {
      const copy = source.clone();
      copy.name = source.name || names.get(source) || source.type;
      if (copy instanceof THREE.MeshStandardMaterial) {
        // Restore canonical pre-PBR fallback so runtime-async venue WebPs never cause timing/tier GLB diffs.
        const pbrBase = source.userData?.__venuePbrBase as { c: number; r: number } | undefined;
        if (pbrBase) {
          if (copy.map?.userData?.sharedVenueTexture) copy.map = null;
          if (!source.userData?.staticVenueColors) copy.color.setHex(pbrBase.c);
          copy.roughness = pbrBase.r;
          copy.roughnessMap = null;
          copy.aoMap = null;
          copy.aoMapIntensity = 1;
          copy.normalScale.set(1, 1);
        } else {
          if (copy.map?.userData?.sharedVenueTexture) copy.map = null;
          if (copy.roughnessMap?.userData?.sharedVenueTexture) copy.roughnessMap = null;
          if (copy.aoMap?.userData?.sharedVenueTexture) copy.aoMap = null;
        }
        // Keep albedo + roughness/metalness atlas in GLB while stripping normal maps to keep files compact.
        copy.normalMap = null;
        if (copy.userData) {
          delete copy.userData.venuePbr;
          delete copy.userData.__venuePbrBase;
          delete copy.userData.renderTier;
        }
        if (source === mats.stageDeck) {
          // Device-local experimental deckSheen must not alter production GLB exports.
          if (!copy.map && typeof document !== 'undefined') {
            const tier = (source.userData?.renderTier as RenderTier | undefined) ?? 'high';
            const size = atlasSizeForTier(tier);
            const deckTex = pixelsToCanvasTexture(generateDeckPixels(size, STAGE_DECK_SEED), size, size, THREE.SRGBColorSpace, 1);
            if (deckTex) {
              deckTex.name = 'stage-deck-marley';
              deckTex.wrapS = THREE.RepeatWrapping;
              deckTex.wrapT = THREE.RepeatWrapping;
              deckTex.repeat.set(STAGE_DECK_REPEAT_X, STAGE_DECK_REPEAT_Y);
              copy.map = deckTex;
              copy.color.setHex(0xffffff);
              tempTextures.push(deckTex);
            }
          }
          copy.roughnessMap = null;
          copy.roughness = STAGE_DECK_BASE_ROUGHNESS;
          copy.normalScale.set(1, 1);
        }
      }
      if (copy instanceof THREE.MeshBasicMaterial || copy instanceof THREE.MeshStandardMaterial) {
        // Light lenses in the HDR renderer can exceed glTF's base-color range.
        const { r, g, b } = copy.color;
        copy.color.setRGB(THREE.MathUtils.clamp(r, 0, 1), THREE.MathUtils.clamp(g, 0, 1), THREE.MathUtils.clamp(b, 0, 1));
      }
      material = copy;
      materials.set(source, copy);
    }
    return material;
  }

  function copyNode(source: THREE.Object3D, index: number): THREE.Object3D | undefined {
    const role = exportRoleOf(source);
    if (role === 'audience' || role === 'performer' || role === 'preview' || source.userData.kind === 'deckDetail') return;
    if (!role && requiresExportRole(source)) {
      if (import.meta.env.DEV && !warnedMissingExportRole) {
        warnedMissingExportRole = true;
        console.warn('Stage GLB skipped a renderable object without an export role.', source.name || source.type);
      }
      return;
    }
    let sourceForChildren = source;
    if (source.userData.kind === 'venue' && rig.venue === 'theatre') {
      // The live theatre fits cushions to seated figures. Export the empty house while keeping authored shell & screen state.
      const rebuilt = buildVenueArchitecture(rig.venue, 0, mats, rig.stageWidth,
        rig.stageDepth, rig.stageHeight, undefined, 'high', 'library', null, undefined, false, undefined, {
          mainScreenOn: source.userData.mainScreenOn === true,
          hideProceduralShell: source.userData.hideProceduralShell === true,
          hideProceduralSeating: source.userData.hideProceduralSeating === true,
        }).group;
      for (const child of source.children) {
        if (child.userData.kind === 'authoredVenueShell') rebuilt.add(child.clone(true));
      }
      sourceForChildren = rebuilt;
    }
    if (source.userData.scenicProp && source.userData.scenicTier === 'low') {
      // Always export canonical high-detail scenery regardless of preview tier.
      sourceForChildren = buildScenicPiece(source.userData.scenicProp as StageProp, mats.fixtureBody, 'high').root;
    }
    const children = sourceForChildren.userData.kind === 'platforms'
      ? buildPlatformDeck(rig, mats, true).children
      : sourceForChildren.children;
    let node: THREE.Object3D;
    if (source instanceof THREE.Mesh || source instanceof THREE.Line || source instanceof THREE.Points) {
      const mapped = Array.isArray(source.material) ? source.material.map(materialFor) : null;
      const material = mapped ? mapped.every(m => m !== null) ? mapped : null : materialFor(source.material);
      if (!material) throw new Error('A stage export material has no glTF representation.');
      if (source instanceof THREE.InstancedMesh) {
        if (source.userData.kind === 'ledCabinetBacks' && cabinetBackNodes + source.count > MAX_GLB_CABINET_BACK_INSTANCES) {
          scene.userData.cabinetBacksOmitted = true;
          return;
        }
        const geometry = geometryFor(source.geometry);
        // Standard nodes share a single mesh and work in importers without GPU instancing support.
        node = new THREE.Group();
        const matrix = new THREE.Matrix4();
        for (let i = 0; i < source.count; i++) {
          const instance = new THREE.Mesh(geometry, material);
          instance.name = `${source.name || 'Detail'} ${i + 1}`;
          source.getMatrixAt(i, matrix);
          matrix.decompose(instance.position, instance.quaternion, instance.scale);
          node.add(instance);
        }
        if (source.userData.kind === 'ledCabinetBacks') cabinetBackNodes += source.count;
      } else {
        const geometry = geometryFor(source instanceof THREE.Mesh ? authoredTrussGeometry(source) : source.geometry);
        if (source instanceof THREE.Mesh) node = new THREE.Mesh(geometry, material);
        else if (source instanceof THREE.LineSegments) node = new THREE.LineSegments(geometry, material);
        else if (source instanceof THREE.LineLoop) node = new THREE.LineLoop(geometry, material);
        else if (source instanceof THREE.Line) node = new THREE.Line(geometry, material);
        else node = new THREE.Points(geometry, material);
      }
    } else {
      if (requiresExportRole(source)) throw new Error(`A stage ${source.type} has no glTF geometry representation.`);
      node = new THREE.Group();
    }
    node.name = source.name || `${source instanceof THREE.Mesh ? (names.get(source.material) || 'Mesh') : 'Assembly'} ${index + 1}`;
    // Strip runtime-only scenery LOD metadata so low-tier and high-tier exports produce identical glTF extras.
    const { exportRole: _exportRole, scenicProp: _scenicProp, scenicTier: _scenicTier,
      staticDeck: _staticDeck, ...cleanUserData } = source.userData;
    node.userData = cleanUserData;
    node.scale.copy(source.scale);
    if (authoredProp?.root === source) {
      node.position.copy(authoredProp.position);
      node.quaternion.copy(authoredProp.quaternion);
    } else if (source.matrixAutoUpdate) {
      node.position.copy(source.position);
      node.quaternion.copy(source.quaternion);
    } else {
      source.matrix.decompose(node.position, node.quaternion, node.scale);
    }
    if (focusedFixture && (source === focusedFixture.yoke || source === focusedFixture.head)) {
      node.rotation.copy(source.rotation);
      if (source === focusedFixture.yoke) node.rotation.y = focusedFixture.currentPan;
      else node.rotation.x = focusedFixture.currentTilt;
    }
    children.forEach((child, i) => {
      const copy = copyNode(child, i);
      if (copy) node.add(copy);
    });
    if (node instanceof THREE.Group && node.children.length === 0) return;
    if (source.userData.kind === 'deckAssembly') deck = node;
    return node;
  }

  roots.forEach((root, i) => {
    const copy = copyNode(root, i);
    if (copy) scene.add(copy);
  });
  return { scene, copyNode, deck, tempTextures };
}

export function stageSnapshot(rig: RigConfig, roots: THREE.Object3D[], mats: SharedMaterials,
  authoredProp?: AuthoredPropTransform, focusedFixture?: AuthoredFixturePose) {
  return buildStageSnapshot(rig, roots, mats, authoredProp, focusedFixture).scene;
}

export async function exportStageGlb(rig: RigConfig, roots: THREE.Object3D[], mats: SharedMaterials,
  authoredProp?: AuthoredPropTransform, focusedFixture?: AuthoredFixturePose, venue?: VenueArchitecture): Promise<Blob> {
  const { scene, copyNode, deck, tempTextures } = buildStageSnapshot(rig, roots, mats, authoredProp, focusedFixture);
  try {
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
    if (deck) {
      const accessRes = buildAuthoredAccessReservations(rig, venue);
      const access = copyNode(buildDeckAccess(rig, mats, layoutDeckAccess(rig, rig, accessRes)), deck.children.length);
      if (access) deck.add(access);
    }
    const binary = await new GLTFExporter().parseAsync(scene, { binary: true, maxTextureSize: 512 });
    if (!(binary instanceof ArrayBuffer)) throw new Error('The stage could not be encoded as a binary glTF.');
    return new Blob(orderGlbImages(binary), { type: 'model/gltf-binary' });
  } finally {
    for (const tex of tempTextures) tex.dispose();
  }
}
