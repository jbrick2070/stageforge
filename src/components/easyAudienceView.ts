import { Box3, DoubleSide, InstancedMesh, Mesh, MeshBasicMaterial, PerspectiveCamera, Raycaster, Vector3 } from 'three';
import { EASY_ROOM_LIMITS } from '../data/easyBuild';
import { getPlatforms, stageSurfaceHeight } from '../data/stageDesign';
import { DJ_BOOTH_Z } from '../data/stageEquipment';
import { AUDIENCE_FRONT_RAILS, clubStandingArea, computeVenueBounds } from '../data/venueBounds';
import { axisAlignedRectToOriented, buildAuthoredAccessReservations, orientedRectsOverlap } from '../data/venueAccessDrapes';
import { BATCH_HIDDEN_LAYER } from '../engine/renderBatcher';
import { layoutDeckAccess } from '../engine/deckAccessLayout';
import type { StageEngine } from '../engine/StageEngine';
import { deriveAudienceViewpoints, XR_STANDING_EYE_HEIGHT_M, type XrViewpoint } from '../xr/audienceExperience';
import { easyStageObstacles } from '../xr/xrShowChoreography';

export type AudienceViewContext = NonNullable<ReturnType<StageEngine['getAudienceViewContext']>>;
export type AudienceCameraPose = { position: [number, number, number]; target: [number, number, number] };
type AudienceSeat = { pose: AudienceCameraPose; clear: boolean };
type AudienceSeatId = 'stage-front' | 'floor' | 'foh';

const standingHalfWidth = 0.65;
const headSamples = [[0, 0], [-0.09, -0.09], [-0.09, 0.09], [0.09, -0.09], [0.09, 0.09]];
const triangleMaterial = new MeshBasicMaterial({ side: DoubleSide });

export function sameAudiencePose(a: AudienceCameraPose | null | undefined, b: AudienceCameraPose) {
  return Boolean(a && a.position.every((n, i) => Math.abs(n - b.position[i]) < 0.001)
    && a.target.every((n, i) => Math.abs(n - b.target[i]) < 0.001));
}

function sceneOccluders(scenery: AudienceViewContext['scenery']) {
  const sources = new Map<Mesh, Mesh['material']>();
  for (const { root } of scenery) {
    let ancestor = root.parent;
    while (ancestor?.visible) ancestor = ancestor.parent;
    if (ancestor) continue;
    root.updateWorldMatrix(true, true);
    root.traverseVisible((object) => {
      if (!(object instanceof Mesh) || !(object.layers.mask & (1 | (1 << BATCH_HIDDEN_LAYER)))) return;
      const materials = object.material;
      // This probe uses the original geometry without changing the side of a rendered material.
      const probeMaterial = Array.isArray(materials) ? materials.map(() => triangleMaterial) : triangleMaterial;
      const probe = object instanceof InstancedMesh
        ? new InstancedMesh(object.geometry, probeMaterial, 0) : new Mesh(object.geometry, probeMaterial);
      if (object instanceof InstancedMesh && probe instanceof InstancedMesh) {
        probe.instanceMatrix = object.instanceMatrix;
        probe.count = object.count;
      }
      probe.matrixWorld.copy(object.matrixWorld);
      sources.set(probe, materials);
    });
  }
  return sources;
}

function hasClearHeadSamples(
  eye: Vector3, head: Vector3, decks: readonly Box3[], scenery: ReturnType<typeof sceneOccluders>,
) {
  const ray = new Raycaster();
  const meshes = [...scenery.keys()];
  const sample = new Vector3(), delta = new Vector3(), intersection = new Vector3();
  let clear = 0;
  for (const [x, y] of headSamples) {
    sample.set(head.x + x, head.y + y, head.z);
    delta.subVectors(sample, eye);
    ray.far = delta.length() - 1e-6;
    ray.set(eye, delta.normalize());
    if (decks.some(box => ray.ray.intersectBox(box, intersection) && intersection.distanceTo(eye) < ray.far)) continue;
    if (ray.intersectObjects(meshes, false).some(hit => {
      const materials = scenery.get(hit.object as Mesh);
      const material = Array.isArray(materials) ? materials[hit.face?.materialIndex ?? 0] : materials;
      return material?.visible && (!material.transparent || material.depthWrite && material.opacity > 0);
    })) continue;
    if (++clear >= 2) return true;
  }
  return false;
}

function standingReservations(rig: AudienceViewContext['rig'], visible: AudienceViewContext['rig'], venue: AudienceViewContext['venue']) {
  const authored = buildAuthoredAccessReservations(rig, venue);
  const { flights } = layoutDeckAccess(visible, rig, authored);
  const reservations = [...(authored?.reservedBoxes ?? [])];
  for (const { edge, center, width, run } of flights) {
    const start = center - width / 2, end = center + width / 2;
    const foot = edge.fixed + edge.side * (run + 0.22);
    const near = Math.min(edge.fixed, foot), far = Math.max(edge.fixed, foot);
    reservations.push(edge.alongX
      ? axisAlignedRectToOriented(start, end, near, far, edge.bottom, edge.top)
      : axisAlignedRectToOriented(near, far, start, end, edge.bottom, edge.top));
  }
  if (rig.venue !== 'club') {
    const rail = AUDIENCE_FRONT_RAILS.concert;
    const halfWidth = rig.stageWidth / 2 + (rig.venue === 'warehouse' ? 1 : 3);
    const z = rig.stageDepth / 2 + rail.offset;
    reservations.push(axisAlignedRectToOriented(-halfWidth, halfWidth, z - rail.depth / 2, z + rail.depth / 2, 0, rail.height));
  }
  return reservations;
}

export function checkAudienceViews(context: AudienceViewContext) {
  const { rig, hidden, venue, aspect, fov, obstacles } = context;
  // The Easy Build controls require a supported room. XR also supports other venues through its own controls.
  if (!Object.hasOwn(EASY_ROOM_LIMITS, rig.venue)) return null;
  if (!Number.isFinite(aspect) || aspect <= 0 || !Number.isFinite(fov) || fov <= 0 || fov >= 180) return null;
  const platforms = getPlatforms(rig).filter(platform => !hidden.has('deck:' + platform.id));
  const visible = { ...rig, platforms, props: rig.props?.filter(prop => !hidden.has('scenery:' + prop.id)) };
  const decks = platforms.map(({ x, z, width, depth, height }) => new Box3(
    new Vector3(x - width / 2, 0, z - depth / 2), new Vector3(x + width / 2, height, z + depth / 2),
  ));
  const reservations = standingReservations(rig, visible, venue);
  const bounds = computeVenueBounds(rig);
  const club = rig.venue === 'club' ? clubStandingArea(bounds.halfWidth, rig.stageDepth / 2) : undefined;
  if (club) {
    const half = club.columnSize / 2;
    for (const { x, z } of club.columns) {
      reservations.push(axisAlignedRectToOriented(x - half, x + half, z - half, z + half));
    }
  }
  const sideLimit = rig.venue === 'arena' ? bounds.halfWidth - 8.2
    : rig.venue === 'warehouse' ? bounds.halfWidth - 1.2 : bounds.halfWidth - 0.1;
  const viewpoints = deriveAudienceViewpoints(rig, undefined, [...obstacles, ...easyStageObstacles(visible)], hasStandingSpace);
  const scenery = sceneOccluders(context.scenery);
  // Match the procedural DJ's head in booth-local coordinates so animation and model swaps cannot change eligibility.
  const head = new Vector3(0, stageSurfaceHeight(rig, 0, DJ_BOOTH_Z) + 1.66, DJ_BOOTH_Z - 0.56);
  const lens = new PerspectiveCamera(fov, aspect);

  function hasStandingSpace({ x, floorY, z }: Pick<XrViewpoint, 'x' | 'floorY' | 'z'>) {
    const left = x - standingHalfWidth, right = x + standingHalfWidth;
    const back = z - standingHalfWidth, front = z + standingHalfWidth;
    if (left < -sideLimit || right > sideLimit) return false;
    if (club && (left < club.floor.minX || right > club.floor.maxX || back < club.floor.minZ || front > club.floor.maxZ)) return false;
    if (decks.some(deck => deck.max.y > 0 && deck.min.x < right && deck.max.x > left
      && deck.min.z < front && deck.max.z > back)) return false;
    const footprint = axisAlignedRectToOriented(left, right, back, front, floorY, floorY + 1.85);
    return !reservations.some(reservation => orientedRectsOverlap(footprint, reservation));
  }

  function check(viewpoint: XrViewpoint): AudienceSeat | undefined {
    if (viewpoint.blocked || viewpoint.virtualTier) return;
    const { x, floorY, z } = viewpoint;
    const eye = new Vector3(x, floorY + XR_STANDING_EYE_HEIGHT_M, z);
    const distance = Math.hypot(head.x - x, head.z - z);
    // A 2% downward slope clears OrbitControls' polar limit without lifting the eye.
    const target = new Vector3(head.x, Math.max(0, eye.y - distance * 0.02), head.z);
    lens.position.copy(eye);
    lens.lookAt(target);
    lens.updateMatrixWorld();
    const projected = head.clone().project(lens);
    if (!projected.toArray().every(axis => Number.isFinite(axis) && Math.abs(axis) <= 1)) return;
    return { pose: { position: eye.toArray(), target: target.toArray() }, clear: hasClearHeadSamples(eye, head, decks, scenery) };
  }

  const seats: Partial<Record<AudienceSeatId, AudienceSeat>> = {};
  for (const viewpoint of viewpoints) {
    if (viewpoint.id === 'stage-front' || viewpoint.id === 'floor' || viewpoint.id === 'foh') {
      seats[viewpoint.id] = check(viewpoint);
    }
  }
  return { seats, populated: obstacles.length > 0 };
}
