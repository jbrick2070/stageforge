import * as THREE from 'three';
import { exportRoleOf } from './exportRole';

/** Shared material name for LED display shader surfaces (used by StageEngine, FOH framing and GLB export). */
export const LED_DISPLAY_MATERIAL_NAME = 'LED display';

function authoredBounds(subjects: THREE.Object3D[], screens: THREE.ShaderMaterial[]) {
  const bounds = new THREE.Box3();
  const scratch = new THREE.Box3();
  for (const subject of subjects) {
    subject.updateWorldMatrix(true, true);
    subject.traverse(node => {
      if (!(node instanceof THREE.Mesh) || exportRoleOf(node) === 'preview') return;
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      if (materials.some(m => m instanceof THREE.ShaderMaterial && !screens.includes(m) && m.name !== LED_DISPLAY_MATERIAL_NAME)) return;
      const source = node instanceof THREE.InstancedMesh ? node : node.geometry;
      if (!source.boundingBox) source.computeBoundingBox();
      if (source.boundingBox) {
        scratch.copy(source.boundingBox).applyMatrix4(node.matrixWorld);
        if (Number.isFinite(scratch.min.lengthSq()) && Number.isFinite(scratch.max.lengthSq())) bounds.union(scratch);
      }
    });
  }
  return bounds;
}

/** Fit authored hardware from the positive-Z audience side. Beam volumes do not set the framing. */
export function fitAuthoredFoh(subjects: THREE.Object3D[], screens: THREE.ShaderMaterial[],
    aspect: number, roofY: number, roomFront: number, normalFov: number) {
  const bounds = authoredBounds(subjects, screens);
  if (bounds.isEmpty()) {
    return { target: new THREE.Vector3(0, 3, 0), position: new THREE.Vector3(0, 5, 24),
      distance: Math.hypot(2, 24), fov: normalFov, far: 220 };
  }

  const target = bounds.getCenter(new THREE.Vector3());
  const half = bounds.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const margin = 1.12;
  const tangent = Math.tan(THREE.MathUtils.degToRad(normalFov / 2));
  const estimatedDistance = half.z + margin * Math.max(half.x / aspect, half.y) / tangent;
  // A small downward angle reveals the deck. Keep the eye under the roof on long throws.
  const pitch = THREE.MathUtils.clamp(Math.atan2(roofY - 0.9 - target.y, Math.max(4, estimatedDistance)), 0.02, 0.24);
  const sin = Math.sin(pitch), cos = Math.cos(pitch);
  const corners: { towardEye: number; extent: number }[] = [];
  for (const y of [-half.y, half.y]) {
    for (const z of [-half.z, half.z]) {
      corners.push({ towardEye: y * sin + z * cos, extent: margin * Math.max(half.x / aspect, Math.abs(y * cos - z * sin)) });
    }
  }
  const distanceFor = (tanHalfFov: number) => Math.max(4.2, (half.z + 1.5) / cos,
    ...corners.map(c => c.towardEye + Math.max(c.extent / tanHalfFov, 0.5)));
  const normalDistance = distanceFor(tangent);
  const roomDistance = (roomFront - target.z) / cos;
  // On narrow screens widen the lens before crossing the room boundary. Very deep
  // designs still need a viewpoint beyond their foremost piece of hardware.
  const distance = Math.max(distanceFor(Math.tan(THREE.MathUtils.degToRad(78 / 2))),
    Math.min(normalDistance, roomDistance));
  const fittedTangent = Math.max(tangent, ...corners.map(c => c.extent / (distance - c.towardEye)));
  const position = new THREE.Vector3(target.x, target.y + distance * sin, target.z + distance * cos);
  return { target, position, distance, fov: THREE.MathUtils.radToDeg(2 * Math.atan(fittedTangent)),
    far: Math.max(220, distance + half.length() + 30) };
}

/** Fit the deck and main screen inside the vertical slot between the rig and venue steel. */
export function fitAuthoredOverhead(deck: THREE.Object3D, screenBounds: THREE.Box3, aspect: number,
    ceilingY: number, trussTop: number, normalFov: number,
    stage: { stageWidth: number; stageDepth: number; stageHeight: number; venue?: string }) {
  const bounds = authoredBounds([deck], []);
  if (bounds.isEmpty()) {
    bounds.min.set(-stage.stageWidth / 2, 0, -stage.stageDepth / 2);
    bounds.max.set(stage.stageWidth / 2, stage.stageHeight, stage.stageDepth / 2);
  }

  const target = bounds.getCenter(new THREE.Vector3());
  if (!screenBounds.isEmpty()) target.y = THREE.MathUtils.lerp(target.y, screenBounds.max.y, 0.17);
  const ceiling = ceilingY - 0.12;
  // A custom rig can intersect the roof. Keep the camera under the roof even when the slot is gone.
  let y = Math.min(ceiling, Math.max(ceiling - 0.7, (ceiling + trussTop) / 2));
  const position = new THREE.Vector3(target.x, y, bounds.max.z + Math.max(2, (y - target.y) * 0.43));
  // In a proscenium theatre with an active main screen, keep the Overhead sightline to the visible
  // screen top clear of the proscenium valance (~6.6 m at z = stageDepth/2 - 1.92) before fitting FOV.
  if (stage.venue === 'theatre' && !screenBounds.isEmpty()) {
    const valanceZ = stage.stageDepth / 2 - 1.92;
    const valanceClearY = 6.5;
    const screenZ = screenBounds.max.z;
    const topY = Math.min(screenBounds.max.y, 6.4);
    const span = valanceZ - screenZ;
    if (span > 0.25) {
      for (let iter = 0; iter < 4; iter++) {
        const maxEyeY = topY + ((valanceClearY - topY) * (position.z - screenZ)) / span;
        if (y <= maxEyeY) break;
        y = Math.max(target.y + 1.5, maxEyeY);
        position.y = y;
        position.z = bounds.max.z + Math.max(2, (y - target.y) * 0.43);
      }
    }
  }
  const pitch = Math.atan2(y - target.y, position.z - target.z);
  const [sin, cos] = [Math.sin(pitch), Math.cos(pitch)];
  let tangent = Math.tan(THREE.MathUtils.degToRad(normalFov / 2));
  for (const box of [bounds, screenBounds]) {
    if (box.isEmpty()) continue;
    const halfWidth = Math.max(Math.abs(box.max.x - target.x), Math.abs(box.min.x - target.x));
    for (const cornerY of [box.min.y, box.max.y]) {
      for (const cornerZ of [box.min.z, box.max.z]) {
        const dy = cornerY - y;
        const dz = position.z - cornerZ;
        const depth = Math.max(0.18, dz * cos - dy * sin);
        tangent = Math.max(tangent, 1.1 * Math.max(halfWidth / aspect, Math.abs(dy * cos + dz * sin)) / depth);
      }
    }
  }
  return { target, position, fov: THREE.MathUtils.radToDeg(2 * Math.atan(tangent)) };
}

export function fitTheatreConcertFoh(width: number, stageFront: number, height: number,
    aspect: number, rearLimit: number, fov: number) {
  const openingZ = stageFront - 1.5;
  const openingDistance = width / (2 * 0.65 * aspect * Math.tan(THREE.MathUtils.degToRad(fov / 2)));
  const z = Math.min(rearLimit, Math.max(stageFront + 5, openingZ + openingDistance));
  const position = new THREE.Vector3(0, height + 3.7, z);
  const target = new THREE.Vector3(0, height + 2.5, 0);
  const depth = (z - openingZ) * Math.cos(Math.atan2(position.y - target.y, z));
  return { position, target, fov: THREE.MathUtils.radToDeg(2 * Math.atan(width / (2 * 0.65 * aspect * depth))) };
}
