import * as THREE from 'three';
import { SPEAKER_PROFILES, type SpeakerProfileId } from '../data/speakerProfiles';
import { AUDIENCE_FRONT_RAILS } from '../data/venueBounds';
import type { RigConfig } from '../types/show';
import { exportRoleOf, withExportRole } from './exportRole';
import { createLineArray, type SharedMaterials } from './geometryBuilders';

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
}
interface Placement {
  mesh: THREE.Object3D;
  dispose?: () => void;
}
export interface GearAssembly {
  id: AssemblyId;
  parent: THREE.Object3D;
  originals: readonly THREE.Mesh[];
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
    return housing('marquee', root, body, [0.93, 4.35, 0.41], [0, 2.335, -0.04]);
  }
  if (prop.kind !== 'tentacle' && prop.kind !== 'arch' && prop.kind !== 'star') return;
  const id = prop.kind === 'star' ? 'foil-star' : prop.kind;
  const originals = stageMeshes(air);
  // Attach the stock shell to the same moving air node, retaining tie-downs and feet.
  return housing(id, air, originals);
}

function lagoonHousings(scene: THREE.Object3D): GearAssembly[] {
  const lagoon = scene.getObjectByName('spectacle-lagoon-venue');
  const stone = lagoon?.getObjectByName('lagoon-castle-arch');
  const spires = lagoon?.getObjectByName('lagoon-castle-spires');
  const water = lagoon?.getObjectByName('lagoon-water-surface');
  if (!lagoon || !water || !(stone instanceof THREE.Mesh) || !(spires instanceof THREE.Mesh)) return [];
  const base = water.position.y + 2.5;
  const towers: Array<[number, number, number, number]> = [
    [0, -63.5, 9, 42.7], [-14.5, -61.2, 6.8, 35.5], [14.5, -61.2, 6.8, 35.5],
    [-29, -59.5, 7.6, 27.7], [29, -59.5, 7.6, 27.7],
  ];
  return [
    housing('castle', lagoon, [stone], [26.5, 30.9, 7.5], [0, base + 15.45, -62]),
    ...towers.map(([x, z, diameter, height], index) =>
      housing('spire', lagoon, index === 0 ? [spires] : [],
        [diameter, height, diameter], [x, base + height / 2, z])),
    // The existing manifold and moving jet meshes retain their position and timing.
    ...[-6.5, 6.5].map(x =>
      housing('fountain', lagoon, [], [1.8, 0.42, 1.8], [x, water.position.y + 0.01, -16])),
  ];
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
      result.push(housing('dj-booth', node, body, [3.8, 1.29, 1.45], [0, 0.645, 0]));
    }
  }
  root.traverse(node => {
    if (node.type !== 'Group' || !node.name.startsWith('Chain hoist ')) return;
    const body = stageMeshes(node).filter(mesh => mesh.geometry.type !== 'CylinderGeometry');
    result.push(housing('hoist', node, body));
  });
  const venue = root.children.find(node => node.name === 'Venue');
  if (venue && rig && rig.venue !== 'theatre' && rig.venue !== 'club') {
    const width = rig.stageWidth + (rig.venue === 'warehouse' ? 2 : 6);
    const count = Math.max(1, Math.min(96, Math.ceil(width / 2.2)));
    const rail = AUDIENCE_FRONT_RAILS.concert;
    const size: Triple = [width / count, rail.height, rail.depth];
    for (let index = 0; index < count; index++) {
      const x = -width / 2 + (index + 0.5) * size[0];
      result.push(housing('barricade', venue, [], size, [x, rail.height / 2, rig.stageDepth / 2 + rail.offset]));
    }
  }
  const scene = root.parent;
  if (scene) {
    for (const node of scene.children) {
      if (!node.userData.scenicProp) continue;
      const target = scenicHousing(node);
      if (target) result.push(target);
    }
    result.push(...lagoonHousings(scene));
  }
  return result;
}
