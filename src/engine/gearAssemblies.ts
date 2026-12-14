import * as THREE from 'three';
import { SPEAKER_PROFILES, type SpeakerProfileId } from '../data/speakerProfiles';
import { AUDIENCE_FRONT_RAILS } from '../data/venueBounds';
import type { RigConfig } from '../types/show';
import type { SpectacleDocument } from '../types/spectacleTypes';
import { exportRoleOf, withExportRole } from './exportRole';
import { createLineArray, type SharedMaterials } from './geometryBuilders';
import { registerShaderHook } from './shaderHookRegistry';

export const assemblyLimits = {
  'line-array': 900, subwoofer: 800, wedge: 700, 'dj-booth': 3000,
  hoist: 1400, barricade: 900, arch: 1800, 'foil-star': 600, marquee: 2500,
  tentacle: 2000, castle: 8000, spire: 2500, fountain: 3500,
} as const;

type AssemblyId = keyof typeof assemblyLimits;
type Model = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
export interface AssemblyContext {
  rig?: RigConfig;
  roofY: number;
  mats: SharedMaterials;
  spectacle?: SpectacleDocument | null;
}
interface Placement {
  mesh: THREE.Object3D;
  dispose?: () => void;
  material?: THREE.MeshStandardMaterial;
}
export interface GearAssembly {
  id: AssemblyId;
  parent: THREE.Object3D;
  originals: readonly THREE.Mesh[];
  requires?: AssemblyId;
  place(model: Model): Placement;
}

function stageMeshes(group: THREE.Object3D) {
  const meshes: THREE.Mesh[] = [];
  group.traverse(node => {
    if (node instanceof THREE.Mesh && exportRoleOf(node) === 'stage') meshes.push(node);
  });
  return meshes;
}

function localBounds(root: THREE.Object3D, meshes: readonly THREE.Mesh[]) {
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  const transform = new THREE.Matrix4();
  const bounds = new THREE.Box3();
  for (const mesh of meshes) {
    const geometry = mesh instanceof THREE.InstancedMesh ? mesh : mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingBox) continue;
    transform.multiplyMatrices(inverse, mesh.matrixWorld);
    bounds.union(geometry.boundingBox.clone().applyMatrix4(transform));
  }
  return bounds;
}

type Triple = [number, number, number];

export function createAssemblyModel(source: Model) {
  const geometry = source.geometry.clone();
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox!;
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  if (size.toArray().some(value => !(value > 0 && Number.isFinite(value)))) {
    geometry.dispose();
    return null;
  }
  geometry.translate(-center.x, -center.y, -center.z);
  geometry.scale(1 / size.x, 1 / size.y, 1 / size.z);
  return new THREE.Mesh(geometry, source.material);
}

function fit(model: Model, id: AssemblyId, size: Triple, center: Triple, yaw = 0) {
  const mesh = withExportRole(new THREE.Mesh(model.geometry, model.material), 'preview');
  mesh.name = 'Stock ' + id + ' housing';
  mesh.scale.set(...size);
  mesh.position.set(...center);
  mesh.rotation.y = yaw;
  return mesh;
}

function housing(
  id: AssemblyId, parent: THREE.Object3D, originals: readonly THREE.Mesh[],
  size?: Triple, center?: Triple, yaw = 0,
): GearAssembly {
  return {
    id, parent, originals,
    place(model) {
      const bounds = size && center ? null : localBounds(parent, originals);
      return { mesh: fit(model, id, size ?? bounds!.getSize(new THREE.Vector3()).toArray(),
        center ?? bounds!.getCenter(new THREE.Vector3()).toArray(), yaw) };
    },
  };
}

function lineArrays(array: THREE.Object3D, profile: SpeakerProfileId, context: AssemblyContext): GearAssembly[] {
  const { width, height, depth } = SPEAKER_PROFILES[profile].array;
  const size: Triple = [width, height, depth];
  if (array.userData.splay !== undefined) {
    return array.children.filter(child => child.type === 'Group')
      .map(cab => housing('line-array', cab, stageMeshes(cab), size, [0, 0, 0]));
  }
  return [{
    id: 'line-array', parent: array, originals: stageMeshes(array),
    place(model) {
      // Reuse the legacy fly frame and splay calculation with the cabinet prototype replaced.
      const cabinet = fit(model, 'line-array', size, [0, 0, 0]);
      const replacement = withExportRole(createLineArray(1, context.mats, array.userData.cabinets,
        context.roofY - array.position.y, profile, cabinet), 'preview');
      replacement.rotation.y = 0; // The canonical parent already owns yaw.
      replacement.traverse(node => {
        if (node instanceof THREE.Mesh) {
          withExportRole(node, 'preview');
          if (node.material === model.material) node.name = cabinet.name;
        }
      });
      return {
        mesh: replacement,
        dispose: () => replacement.traverse(node => {
          if (node instanceof THREE.Mesh) node.geometry.dispose();
        }),
      };
    },
  }];
}

function scenicHousing(root: THREE.Object3D): GearAssembly | undefined {
  const prop = root.userData.scenicProp;
  const air = root.children[0];
  if (!air) return;
  if (prop.kind === 'marquee') {
    // The lamp row and pedestal keep their original animated material and floor contact.
    const body = root.children.filter((child, index): child is THREE.Mesh =>
      index !== 0 && child instanceof THREE.Mesh && !(child instanceof THREE.InstancedMesh) && exportRoleOf(child) === 'stage');
    return tintScenery(housing('marquee', root, body, [0.93, 4.35, 0.41], [0, 2.335, -0.04]), root);
  }
  if (prop.kind !== 'tentacle' && prop.kind !== 'arch' && prop.kind !== 'star') return;
  const id = prop.kind === 'star' ? 'foil-star' : prop.kind;
  const originals = stageMeshes(air);
  // Attach the stock shell to the same moving air node, retaining tie-downs and feet.
  return tintScenery(housing(id, air, originals), root);
}

function tintScenery(assembly: GearAssembly, root: THREE.Object3D): GearAssembly {
  return {
    ...assembly,
    place(model) {
      const { mesh } = assembly.place(model) as { mesh: Model };
      const material = model.material.clone();
      const fabric = assembly.originals[0]?.material;
      // The inflatable and foil shells keep the authored material's response to the stage lights.
      if (assembly.id !== 'marquee' && fabric instanceof THREE.MeshStandardMaterial) {
        material.roughness = fabric.roughness;
        material.metalness = fabric.metalness;
      }
      // Use the atlas for surface details and leave the authored fabric colour in control of albedo.
      registerShaderHook(material, {
        id: 'stock-scenery-tint',
        cacheKey: '|stock-scenery-tint',
        order: 0,
        patch(shader) {
          const map = THREE.ShaderChunk.map_fragment.replace('diffuseColor *= sampledDiffuseColor;', `
            float detail = dot(sampledDiffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
            diffuseColor *= vec4(vec3(mix(0.72, 1.0, detail)), sampledDiffuseColor.a);
          `);
          shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', map);
        },
      });
      const sync = () => material.color.set(root.userData.scenicProp.color);
      sync();
      mesh.material = material;
      mesh.onBeforeRender = sync;
      return { mesh, material, dispose: () => material.dispose() };
    },
  };
}

function lagoonHousings(scene: THREE.Object3D, spectacle?: SpectacleDocument | null): GearAssembly[] {
  const lagoon = scene.getObjectByName('spectacle-lagoon-venue');
  const stone = lagoon?.getObjectByName('lagoon-castle-arch');
  const spires = lagoon?.getObjectByName('lagoon-castle-spires');
  const water = lagoon?.getObjectByName('lagoon-water-surface');
  if (!lagoon || !water || !(stone instanceof THREE.Mesh) || !(spires instanceof THREE.Mesh) ||
      !stone.geometry.index || !Number.isInteger(stone.userData.wingStart)) return [];
  const base = water.position.y + 2.5;
  const towers: Array<[number, number, number, number]> = [
    [0, -63.5, 9, 42.7], [-14.5, -61.2, 6.8, 35.5], [14.5, -61.2, 6.8, 35.5],
    [-29, -59.5, 7.6, 27.7], [29, -59.5, 7.6, 27.7],
  ];
  const castle = housing('castle', lagoon, [stone], [26.5, 30.9, 7.5], [0, base + 15.45, -62]);
  return [
    {
      ...castle,
      requires: 'spire',
      place(model) {
        const wings = stone.geometry.clone();
        const start = stone.userData.wingStart;
        wings.setDrawRange(start, wings.index!.count - start);
        const retained = withExportRole(new THREE.Mesh(wings, stone.material), 'preview');
        retained.name = 'Lagoon curtain walls and wings';
        return { mesh: withExportRole(new THREE.Group().add(castle.place(model).mesh, retained), 'preview'),
          dispose: () => wings.dispose() };
      },
    },
    ...towers.map(([x, z, diameter, height], index) =>
      ({ ...housing('spire', lagoon, index === 0 ? [spires] : [],
        [diameter, height, diameter], [x, base + height / 2, z]), requires: 'castle' as const })),
    // The existing manifold and moving jet meshes retain their position and timing.
    ...(spectacle?.fountains ?? []).filter(fountain => fountain.kind === 'fan').map(fountain =>
      housing('fountain', lagoon, [], [1.8, 0.42, 1.8], [...fountain.positionM])),
  ];
}

function barricade(venue: THREE.Object3D, rig: RigConfig, material: THREE.Material): GearAssembly | undefined {
  if (rig.venue === 'theatre' || rig.venue === 'club') return;
  const width = rig.stageWidth + (rig.venue === 'warehouse' ? 2 : 6);
  const rail = AUDIENCE_FRONT_RAILS.concert;
  const z = rig.stageDepth / 2 + rail.offset;
  const postGaps = Math.min(96, Math.floor(width / 2.2));
  const railIndices = 36 * (postGaps + 2);
  // The venue builder appends the top rail and posts last, then merges them by material.
  // Confirm that the tail is still in the barricade envelope before masking the canonical mesh.
  const original = venue.children.find(child => {
    if (!(child instanceof THREE.Mesh) || child.material !== material || exportRoleOf(child) !== 'stage') return false;
    const position = child.geometry.getAttribute('position');
    const index = child.geometry.index;
    const end = index?.count ?? position.count;
    const epsilon = 1e-4;
    if (end < railIndices) return false;
    for (let i = end - railIndices; i < end; i++) {
      const vertex = index ? index.getX(i) : i;
      if (Math.abs(position.getX(vertex)) > width / 2 + 0.04 + epsilon ||
          Math.abs(position.getZ(vertex) - z) > rail.depth / 2 + epsilon ||
          position.getY(vertex) < -epsilon || position.getY(vertex) > rail.height + 0.05 + epsilon) return false;
    }
    return true;
  }) as THREE.Mesh | undefined;
  if (!original) return;
  const count = Math.max(1, Math.min(96, Math.ceil(width / 2.2)));
  const size: Triple = [width / count, rail.height, rail.depth];
  return {
    id: 'barricade', parent: venue, originals: [original],
    place(model) {
      const geometry = original.geometry.clone();
      geometry.setDrawRange(0, (geometry.index?.count ?? geometry.getAttribute('position').count) - railIndices);
      const remainder = withExportRole(new THREE.Mesh(geometry, original.material), 'preview');
      const group = withExportRole(new THREE.Group().add(remainder), 'preview');
      for (let index = 0; index < count; index++) {
        const x = -width / 2 + (index + 0.5) * size[0];
        const bay = fit(model, 'barricade', size, [x, rail.height / 2, z], Math.PI);
        bay.name = 'Venue barricade housing';
        group.add(bay);
      }
      return { mesh: group, dispose: () => geometry.dispose() };
    },
  };
}

export function discoverGearAssemblies(root: THREE.Group, context: AssemblyContext): GearAssembly[] {
  const { rig } = context;
  const result: GearAssembly[] = [];
  const stage = root.getObjectByName('Stage and PA');
  const profile = rig?.audioRig.speakerProfile ?? 'touring';
  const { sub, monitor } = SPEAKER_PROFILES[profile];
  for (const node of stage?.children ?? []) {
    const kind = node.userData.kind;
    if (kind === 'lineArray') result.push(...lineArrays(node, profile, context));
    else if (kind === 'subwoofer') {
      result.push(housing('subwoofer', node, stageMeshes(node), [sub.width, sub.height, sub.depth], [0, 0, 0]));
    } else if (kind === 'monitor') {
      const installed = localBounds(node, stageMeshes(node));
      result.push(housing('wedge', node, stageMeshes(node),
        [profile === 'k2' ? monitor.height : monitor.width,
          installed.max.y - installed.min.y, installed.max.z - installed.min.z],
        installed.getCenter(new THREE.Vector3()).toArray(), Math.PI));
    } else if (node.name === 'DJ booth') {
      const body = stageMeshes(node).filter(mesh => !(mesh.material instanceof THREE.MeshBasicMaterial));
      result.push(housing('dj-booth', node, body, [3.8, 1.22, 1.45], [0, 0.61, 0]));
    }
  }
  root.traverse(node => {
    if (node.type !== 'Group' || !node.name.startsWith('Chain hoist ')) return;
    const body = stageMeshes(node).filter(mesh => mesh.geometry.type !== 'CylinderGeometry');
    result.push(housing('hoist', node, body));
  });
  const venue = root.children.find(node => node.name === 'Venue');
  const rail = venue && rig && barricade(venue, rig, context.mats.darkSteel);
  if (rail) result.push(rail);
  const scene = root.parent;
  if (scene) {
    for (const node of scene.children) {
      if (!node.userData.scenicProp) continue;
      const target = scenicHousing(node);
      if (target) result.push(target);
    }
    result.push(...lagoonHousings(scene, context.spectacle));
  }
  return result;
}
