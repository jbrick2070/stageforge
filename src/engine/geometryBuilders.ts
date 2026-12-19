import { exportRoleOf, withExportRole, type ExportRole } from './exportRole';
import { DJ_BOOTH_DEPTH, DJ_BOOTH_HEIGHT, DJ_BOOTH_STRIP_DEPTH, DJ_BOOTH_STRIP_Z, DJ_BOOTH_WIDTH,
  GRID_HEIGHT, stageBayWidth } from '../data/stageEquipment';
import { hoistPoints } from '../data/hoistPoints';
import { getTrussProfile, trussAnchorY, trussBraceRadius, trussChordRadius, trussHalfHeight, trussMountY } from '../data/rigCatalog';
import { trussMounts } from '../data/trussMounts';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  makeMixedHumanGeometry, makeOriginalFoxGeometry, makeOriginalHumanGeometry, makeOriginalMothGeometry,
  makeOriginalTicketTakerGeometry, makeSeatedOriginalHumanGeometry, seatedHumanSupport,
} from './originalCrowdGeometry';
import { packCrowdGeometry, setPackedCrowdMaterial } from './packedCrowdGeometry';
import { registerShaderHook } from './shaderHookRegistry';
import { mulberry32 } from './prng';
import type { ApplyVenuePbrOptions, VenuePbrMaterialId, VenuePbrPresetKey } from './venuePbrTextures';

let venuePbrModPromise: Promise<typeof import('./venuePbrTextures')> | null = null;
const loadPbrMod = () => (venuePbrModPromise ??= import('./venuePbrTextures').catch((e) => { venuePbrModPromise = null; throw e; }));
const hasDom = () => typeof window !== 'undefined' && typeof document !== 'undefined';
const isXrPage = () => hasDom() && Boolean((globalThis as { __sfWebXrActive?: number }).__sfWebXrActive || window.location?.pathname?.includes('xr-show'));

let pbrStubs: readonly [THREE.DataTexture, THREE.DataTexture] | null = null;
function bindPbrStubs(m: THREE.MeshStandardMaterial, albedoOnly = false, detailOnly = false): void {
  if (!hasDom() || (albedoOnly && detailOnly)) return;
  m.userData.__venuePbrBase ??= { c: m.color.getHex(), r: m.roughness };
  if (!pbrStubs) {
    const s = (v: number) => Object.assign(new THREE.DataTexture(new Uint8Array([v, v, 255, 255]), 1, 1), {
      colorSpace: THREE.NoColorSpace, channel: 0, needsUpdate: true, userData: { sharedVenueTexture: true },
    });
    pbrStubs = [s(255), s(128)];
  }
  if (!detailOnly) m.map ??= pbrStubs[0];
  if (!albedoOnly) { m.normalMap ??= pbrStubs[1]; m.roughnessMap ??= pbrStubs[0]; m.aoMap ??= pbrStubs[0]; }
}

/** Lazily attach Comfy Tatami venue PBR maps in browser runtimes (0 B in startup closure, safe no-op in Node). */
export function attachVenuePbrAsync(
  material: THREE.MeshStandardMaterial,
  id: VenuePbrMaterialId,
  options?: ApplyVenuePbrOptions,
): void {
  if (!hasDom() || (options?.albedoOnly && options?.detailOnly)) return;
  bindPbrStubs(material, Boolean(options?.albedoOnly), Boolean(options?.detailOnly));
  material.userData.venuePbr = { id, options };
  void loadPbrMod().then((m) => m.applyVenuePbrMaterial(material, id, options)).catch(() => {});
}

// pbrMode: 0 = Desktop full 4-map PBR, 1 = Quest 3S XR albedo-only, 2 = low-tier phone skip.
function attachPbrPreset(
  material: THREE.MeshStandardMaterial,
  preset: VenuePbrPresetKey,
  mode: 0 | 1 | 2 = 0,
  groupKey?: string,
  colorHex?: number,
  roughness = 1,
  overrides?: Partial<ApplyVenuePbrOptions>,
): void {
  if (mode === 2 || !hasDom()) return;
  const albedoOnly = mode === 1 || preset === 'dk';
  const detailOnly = preset === 'fs' || preset === 'ad';
  if (albedoOnly && detailOnly) return;
  bindPbrStubs(material, albedoOnly, detailOnly);
  material.userData.venuePbr = groupKey
    ? { p: preset, k: groupKey, c: colorHex, r: roughness, l: albedoOnly }
    : { p: preset, l: albedoOnly };
  void loadPbrMod().then((m) => m.applyVenuePbrPreset(material, preset, albedoOnly, overrides)).catch(() => {});
}

/** Scale BoxGeometry UVs to physical world metres so tileable PBR textures never stretch across walls. */
export function scaleBoxUvs(geo: THREE.BoxGeometry, tile: number): THREE.BoxGeometry {
  const uv = tile > 0 ? geo.getAttribute('uv') : null;
  if (!uv || uv.count < 24) return geo;
  const { width: w, height: h, depth: d } = geo.parameters;
  const s = [d, h, d, h, w, d, w, d, w, h, w, h];
  for (let f = 0; f < 6; f++) {
    const su = s[f * 2] / tile, sv = s[f * 2 + 1] / tile;
    for (let k = 0; k < 4; k++) uv.setXY(f * 4 + k, uv.getX(f * 4 + k) * su, uv.getY(f * 4 + k) * sv);
  }
  uv.needsUpdate = true;
  return geo;
}

/** Scale PlaneGeometry UVs to physical world metres for seamless floors, ceilings, and drapes. */
export function scalePlaneUvs(geo: THREE.PlaneGeometry, tile: number): THREE.PlaneGeometry {
  const uv = tile > 0 ? geo.getAttribute('uv') : null;
  if (!uv) return geo;
  const { width: w, height: h } = geo.parameters;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * h) / tile);
  uv.needsUpdate = true;
  return geo;
}
import { isSteamboatModelId } from '../data/crowdFilmCast';
import { steamboatCrowdGeometry } from './steamboatCrowdGeometry';
import type { PlanPoint, RigConfig, TrussShape, VenueType } from '../types/show';
import { AUDIENCE_FRONT_RAILS, clubStandingArea, THEATRE_STALLS, VENUE_WALL_THICKNESS } from '../data/venueBounds';
import { SPEAKER_PROFILES, type SpeakerProfileId } from '../data/speakerProfiles';
import type { SpeakerHang } from '../data/studioGeometry';
import { theatreSeatAnchors, type ResolvedCrowdLayout, type ResolvedCrowdPlacement, type TheatreSeatAnchor } from '../data/crowdPlacement';
import {
  CROWD_FOOTPRINT_TRIANGLES,
  CROWD_HANDSET_TRIANGLES,
  CROWD_HUMAN_CLOTHING_COLORS,
  CROWD_HUMAN_SKIN_TONES,
  crowdModel,
  crowdMotionScaleY,
  crowdMotionScaleXZ,
  crowdResourceAdmission,
  planCrowdFigureBatches,
  type CrowdModelId,
  type CrowdPose,
  type CrowdPresentation,
  type CrowdRenderTier,
  type CrowdResourceAdmission,
} from '../data/crowdModels';
import {
  atlasSizeForTier,
  createHardwareMaterials,
  generateDeckPixels,
  pixelsToCanvasTexture,
  STAGE_DECK_BASE_METALNESS,
  STAGE_DECK_BASE_ROUGHNESS,
  STAGE_DECK_REPEAT_X,
  STAGE_DECK_REPEAT_Y,
  STAGE_DECK_SEED,
  type RenderTier,
} from './hardwareMaterials';

// Shared high-quality PBR materials for authentic touring hardware
export interface SharedMaterials {
  aluminumTruss: THREE.MeshStandardMaterial;
  darkSteel: THREE.MeshStandardMaterial;
  fixtureBody: THREE.MeshStandardMaterial;
  hardwareBody: THREE.MeshStandardMaterial;
  hardwareGlass: THREE.MeshStandardMaterial;
  hoistOrange: THREE.MeshStandardMaterial;
  stageDeck: THREE.MeshStandardMaterial;
  speakerCabinet: THREE.MeshStandardMaterial;
  speakerGrille: THREE.MeshStandardMaterial;
  speakerFabric: THREE.MeshStandardMaterial;
  speakerCone: THREE.MeshStandardMaterial;
  speakerRim: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
}

export interface SharedMaterialOptions {
  tier?: RenderTier;
  maxAnisotropy?: number;
}

export function createSharedMaterials(options: SharedMaterialOptions = {}): SharedMaterials {
  const tier = options.tier ?? 'high';
  const maxAnisotropy = options.maxAnisotropy ?? 1;
  const deckSize = atlasSizeForTier(tier);
  const hasDom = typeof document !== 'undefined';

  let deckTex: THREE.CanvasTexture | null = null;
  let grilleTex: THREE.CanvasTexture | null = null;
  let clothTex: THREE.CanvasTexture | null = null;

  if (hasDom) {
    // Deterministic subtle brushed stage marley texture (seeded PRNG)
    const deckPixels = generateDeckPixels(deckSize, STAGE_DECK_SEED);
    deckTex = pixelsToCanvasTexture(deckPixels, deckSize, deckSize, THREE.SRGBColorSpace, tier === 'high' ? Math.min(4, maxAnisotropy) : 1);
    if (deckTex) {
      deckTex.name = 'stage-deck-marley';
      deckTex.wrapS = THREE.RepeatWrapping;
      deckTex.wrapT = THREE.RepeatWrapping;
      deckTex.repeat.set(STAGE_DECK_REPEAT_X, STAGE_DECK_REPEAT_Y);
    }

    // Stamp the perforations into a mipmapped surface so the grille resolves at FOH distance.
    const perforations = document.createElement('canvas');
    perforations.width = perforations.height = 128;
    const grille = perforations.getContext('2d');
    if (grille) {
      grille.fillStyle = '#575c62';
      grille.fillRect(0, 0, 128, 128);
      grille.globalCompositeOperation = 'destination-out';
      grille.fillStyle = 'rgba(0,0,0,0.94)';
      for (let row = 0; row < 16; row++) {
        for (let col = -1; col <= 16; col++) {
          grille.beginPath();
          grille.arc(col * 8 + (row % 2) * 4, row * 8 + 4, 3.15, 0, Math.PI * 2);
          grille.fill();
        }
      }
      grilleTex = new THREE.CanvasTexture(perforations);
      grilleTex.name = 'speaker-grille-perforations';
      grilleTex.colorSpace = THREE.SRGBColorSpace;
      grilleTex.wrapS = grilleTex.wrapT = THREE.RepeatWrapping;
      grilleTex.repeat.set(5, 3);

      const cloth = document.createElement('canvas');
      cloth.width = cloth.height = 128;
      const fabric = cloth.getContext('2d');
      if (fabric) {
        fabric.drawImage(perforations, 0, 0);
        fabric.globalCompositeOperation = 'destination-over';
        fabric.fillStyle = 'rgba(31,34,35,0.73)';
        fabric.fillRect(0, 0, 128, 128);
        clothTex = new THREE.CanvasTexture(cloth);
        clothTex.name = 'speaker-acoustic-cloth';
        clothTex.colorSpace = THREE.SRGBColorSpace;
        clothTex.wrapS = clothTex.wrapT = THREE.RepeatWrapping;
        clothTex.repeat.copy(grilleTex.repeat);
      }
    }
  }

  const hardware = createHardwareMaterials(tier, maxAnisotropy);

  const shared: SharedMaterials = {
    aluminumTruss: new THREE.MeshStandardMaterial({
      color: 0xc2cad6,
      metalness: 0.88,
      roughness: 0.26,
    }),
    darkSteel: new THREE.MeshStandardMaterial({
      color: 0x1b1e26,
      metalness: 0.82,
      roughness: 0.36,
    }),
    fixtureBody: new THREE.MeshStandardMaterial({
      color: 0x14161c,
      metalness: 0.65,
      roughness: 0.38,
    }),
    hardwareBody: hardware.hardwareBody,
    hardwareGlass: hardware.hardwareGlass,
    hoistOrange: new THREE.MeshStandardMaterial({
      color: 0xff6a00,
      metalness: 0.45,
      roughness: 0.42,
    }),
    stageDeck: new THREE.MeshStandardMaterial({
      color: deckTex ? 0xffffff : 0x373b40,
      map: deckTex,
      metalness: STAGE_DECK_BASE_METALNESS,
      roughness: STAGE_DECK_BASE_ROUGHNESS,
    }),
    speakerCabinet: new THREE.MeshStandardMaterial({
      color: 0x27292e,
      metalness: 0.10,
      roughness: 0.74,
    }),
    speakerGrille: new THREE.MeshStandardMaterial({
      map: grilleTex,
      color: 0xe4e7eb,
      metalness: 0.46,
      roughness: 0.56,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    }),
    speakerCone: new THREE.MeshStandardMaterial({ color: 0x505053, roughness: 0.79, metalness: 0.04 }),
    speakerRim: new THREE.MeshStandardMaterial({ color: 0x393c40, roughness: 0.43, metalness: 0.3 }),
    speakerFabric: new THREE.MeshStandardMaterial({
      color: 0xb4b1aa,
      map: clothTex,
      roughness: 0.78,
      metalness: 0.18,
      transparent: true,
      depthWrite: false,
    }),
    chrome: new THREE.MeshStandardMaterial({
      color: 0xe6edf7,
      metalness: 0.95,
      roughness: 0.14,
    }),
  };
  for (const mat of Object.values(shared) as THREE.Material[]) {
    if (mat && mat.userData) mat.userData.sharedRigMaterial = true;
    if (mat instanceof THREE.MeshStandardMaterial && !mat.transparent && mat.fog !== false) {
      mat.dithering = true;
    }
  }
  shared.stageDeck.userData.renderTier = tier;
  const xr = isXrPage();
  const pbrAniso = tier === 'high' && !xr ? Math.min(4, maxAnisotropy) : 1;
  if (tier === 'high' || xr) {
    attachPbrPreset(shared.stageDeck, 'dk', 1, undefined, undefined, 1, { anisotropy: pbrAniso });
  }
  if (tier === 'high') {
    attachPbrPreset(shared.speakerCabinet, 'sp', xr ? 1 : 0, undefined, undefined, 1, { anisotropy: pbrAniso });
  }
  return shared;
}

/** Dispose every material and unique texture in a SharedMaterials bundle. */
export function disposeSharedMaterials(mats: SharedMaterials | undefined) {
  if (!mats) return;
  const textures = new Set<THREE.Texture>();
  for (const material of Object.values(mats) as THREE.MeshStandardMaterial[]) {
    if (!material) continue;
    for (const value of Object.values(material)) {
      if (value instanceof THREE.Texture && !value.userData?.sharedVenueTexture) textures.add(value);
    }
    material.dispose();
  }
  textures.forEach((texture) => texture.dispose());
}

// Bake static assemblies in local coordinates. The engine still moves the whole
// assembly (and any separately attached fixtures) through its original group.
function batchHardware(group: THREE.Group) {
  group.updateMatrixWorld(true);
  const local = group.matrixWorld.clone().invert();
  const batches = new Map<THREE.Material, Map<ExportRole, THREE.BufferGeometry[]>>();
  // Semantic identity (e.g. the cyclorama) of a bucket's sole contributor survives baking, so callers never have to
  // locate a surface by its colour.
  const identities = new Map<THREE.BufferGeometry[], { name: string; venueRole: unknown }>();
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const role = exportRoleOf(object);
    if (!role) throw new Error('Hardware mesh is missing an export role.');
    const byRole = batches.get(object.material) ?? new Map<ExportRole, THREE.BufferGeometry[]>();
    const parts = byRole.get(role) ?? [];
    const geometry = object.geometry.clone();
    geometry.applyMatrix4(new THREE.Matrix4().multiplyMatrices(local, object.matrixWorld));
    parts.push(geometry);
    if (object.userData.venueRole !== undefined) identities.set(parts, { name: object.name, venueRole: object.userData.venueRole });
    byRole.set(role, parts);
    batches.set(object.material, byRole);
  });
  const looseObjects = group.children.filter(child => !(child instanceof THREE.Mesh || child instanceof THREE.Group));
  group.clear();
  for (const object of looseObjects) group.add(object);
  for (const [material, byRole] of batches) {
    for (const [role, parts] of byRole) {
      const indexed = parts.every(geometry => geometry.index !== null);
      const attributes = indexed ? parts : parts.map(geometry => geometry.index ? geometry.toNonIndexed() : geometry);
      const geometry = mergeGeometries(attributes, false)!;
      const merged = withExportRole(new THREE.Mesh(geometry, material), role);
      const identity = identities.get(parts);
      if (identity && parts.length === 1) {
        merged.name = identity.name;
        merged.userData.venueRole = identity.venueRole;
      }
      group.add(merged);
    }
  }
}

function addBox(group: THREE.Group, material: THREE.Material, x: number, y: number, z: number,
                width: number, height: number, depth: number, tileSizeM = 0) {
  const geo = scaleBoxUvs(new THREE.BoxGeometry(width, height, depth), tileSizeM);
  const mesh = withExportRole(new THREE.Mesh(geo, material), 'stage');
  mesh.position.set(x, y, z);
  group.add(mesh);
  return mesh;
}

// Helper to create a strut between two 3D points
function addTubeStrut(
  group: THREE.Group,
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
  mat: THREE.Material,
  role: ExportRole = 'stage',
) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len < 0.001) return;
  const geom = new THREE.CylinderGeometry(radius, radius, len, 6, 1, false);
  const mesh = withExportRole(new THREE.Mesh(geom, mat), role);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  group.add(mesh);
}

/** Build the exposed walkable tops and fascia of a set of rectangular stage modules. */
export function buildPlatformDeck(rig: RigConfig, mats: SharedMaterials, separateModules = false): THREE.Group {
  const group = new THREE.Group();
  const modules = rig.platforms ?? [];
  const coordinates = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);
  const xs = coordinates(modules.flatMap(p => [p.x - p.width / 2, p.x + p.width / 2]));
  const zs = coordinates(modules.flatMap(p => [p.z - p.depth / 2, p.z + p.depth / 2]));
  const depth = Math.max(0, zs.length - 1);
  const heights = new Float64Array(Math.max(0, xs.length - 1) * depth);
  for (const p of modules) {
    const endX = xs.indexOf(p.x + p.width / 2), endZ = zs.indexOf(p.z + p.depth / 2);
    const startZ = zs.indexOf(p.z - p.depth / 2);
    for (let i = xs.indexOf(p.x - p.width / 2); i < endX; i++) {
      for (let j = startZ; j < endZ; j++) {
        const cell = i * depth + j;
        heights[cell] = Math.max(heights[cell], p.height);
      }
    }
  }
  // The live renderer batches the deck in two draws. Exchange files keep each
  // authored module selectable while sharing the same exposed-surface calculation.
  const surfaces = Array.from({ length: separateModules ? modules.length : 1 }, () => ({
    tops: [] as number[], sides: [] as number[],
  }));
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j < depth; j++) {
      const cell = i * depth + j;
      const h = heights[cell];
      if (h <= 0) continue;
      const x0 = xs[i], x1 = xs[i + 1], z0 = zs[j], z1 = zs[j + 1];
      const owner = separateModules ? modules.findIndex(p => p.height === h &&
        x0 >= p.x - p.width / 2 && x1 <= p.x + p.width / 2 &&
        z0 >= p.z - p.depth / 2 && z1 <= p.z + p.depth / 2) : 0;
      const { tops, sides } = surfaces[owner];
      tops.push(x0, x1, z0, z1, h);
      const left = heights[cell - depth] ?? 0, right = heights[cell + depth] ?? 0;
      const front = j + 1 < depth ? heights[cell + 1] : 0, rear = j > 0 ? heights[cell - 1] : 0;
      if (left < h) sides.push(x0, z0, x0, z1, h, left, -1, 0);
      if (front < h) sides.push(x0, z1, x1, z1, h, front, 0, 1);
      if (right < h) sides.push(x1, z1, x1, z0, h, right, 1, 0);
      if (rear < h) sides.push(x1, z0, x0, z0, h, rear, 0, -1);
    }
  }
  for (const [index, { tops, sides }] of surfaces.entries()) {
    const part = separateModules ? new THREE.Group() : group;
    if (separateModules) {
      const { id, name, x, z, width, depth, height } = modules[index];
      part.name = name;
      part.userData = { kind: 'platform', id, width, depth, height };
      part.position.set(x, 0, z);
      group.add(part);
    }
    for (const [faces, stride, material] of [[tops, 5, mats.stageDeck], [sides, 8, mats.fixtureBody]] as const) {
      if (!faces.length) continue;
      const geo = new THREE.BufferGeometry();
      const count = faces.length / stride * 6;
      const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
      const uv = faces === tops ? new Float32Array(count * 2) : undefined;
      let v = 0;
      const vertex = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => {
        // Match the single-precision live positions before applying module-local offsets.
        positions[v * 3] = Math.fround(x) - part.position.x;
        positions[v * 3 + 1] = y;
        positions[v * 3 + 2] = Math.fround(z) - part.position.z;
        normals[v * 3] = nx;
        normals[v * 3 + 1] = ny;
        normals[v * 3 + 2] = nz;
        if (uv) {
          uv[v * 2] = x / 18;
          uv[v * 2 + 1] = z / 9;
        }
        v++;
      };
      for (let i = 0; i < faces.length; i += stride) {
        if (uv) {
          const x0 = faces[i], x1 = faces[i + 1], z0 = faces[i + 2], z1 = faces[i + 3], y = faces[i + 4];
          vertex(x0, y, z0, 0, 1, 0);
          vertex(x0, y, z1, 0, 1, 0);
          vertex(x1, y, z0, 0, 1, 0);
          vertex(x0, y, z1, 0, 1, 0);
          vertex(x1, y, z1, 0, 1, 0);
          vertex(x1, y, z0, 0, 1, 0);
        } else {
          const ax = faces[i], az = faces[i + 1], bx = faces[i + 2], bz = faces[i + 3];
          const top = faces[i + 4], bottom = faces[i + 5], nx = faces[i + 6], nz = faces[i + 7];
          vertex(ax, top, az, nx, 0, nz);
          vertex(ax, bottom, az, nx, 0, nz);
          vertex(bx, top, bz, nx, 0, nz);
          vertex(ax, bottom, az, nx, 0, nz);
          vertex(bx, bottom, bz, nx, 0, nz);
          vertex(bx, top, bz, nx, 0, nz);
        }
      }
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      if (uv) geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      const surface = withExportRole(new THREE.Mesh(geo, material), 'stage');
      surface.name = faces === tops ? 'Deck surface' : 'Deck fascia';
      part.add(surface);
    }
  }
  return group;
}

// Span dimensions remain in metres. Limit the repeated visual detail on oversized runs.
const MAX_TRUSS_BAYS = 192;
const MAX_COUPLER_SECTIONS = 64;
const MAX_BARRICADE_BAYS = 96;

export type TrussDetail = (group: THREE.Group, shape: TrussShape, width: number, halfHeight: number,
  chordRadius: number, pathRings?: readonly THREE.Vector3[][]) => void;

// Draw four continuous chords through the corners. Both adjoining spans use
// the same mitred cross-section, including the closing joint on a loop.
function buildTrussPath(path: readonly PlanPoint[], mats: SharedMaterials, trussProfileId?: string, detail?: TrussDetail) {
  const group = new THREE.Group();
  const hSize = trussHalfHeight(trussProfileId);
  const chordR = trussChordRadius(trussProfileId);
  const braceR = trussBraceRadius(trussProfileId);
  const anchorY = trussAnchorY(trussProfileId, 'path');
  const points: THREE.Vector2[] = [];
  for (const p of path) {
    const point = new THREE.Vector2(p.x, p.z);
    if (!points.length || points[points.length - 1].distanceToSquared(point) > 1e-8) points.push(point);
  }
  if (points.length < 2) return { group, anchorPoints: [] as THREE.Vector3[] };
  const closed = points[0].distanceToSquared(points[points.length - 1]) < 1e-8;
  const segments = points.slice(1).map((end, i) => {
    const direction = end.clone().sub(points[i]);
    const length = direction.length();
    direction.divideScalar(length);
    return { start: points[i], end, length, direction, normal: new THREE.Vector2(-direction.y, direction.x) };
  });
  const joints = points.map((_, i) => {
    const before = (segments[i - 1] ?? (closed ? segments[segments.length - 1] : segments[0])).normal;
    const after = (segments[i] ?? (closed ? segments[0] : segments[segments.length - 1])).normal;
    const dot = before.dot(after);
    return dot < -0.92 ? after : before.clone().add(after).divideScalar(Math.max(0.4, 1 + dot));
  });
  const total = segments.reduce((length, seg) => length + seg.length, 0);
  // Long festival runs keep their full length while sharing a finite bracing budget.
  const bayLength = Math.max(0.85, total / MAX_TRUSS_BAYS);
  const ring = (p: THREE.Vector2, n: THREE.Vector2) => [
    new THREE.Vector3(p.x + n.x * hSize, -hSize, p.y + n.y * hSize),
    new THREE.Vector3(p.x + n.x * hSize,  hSize, p.y + n.y * hSize),
    new THREE.Vector3(p.x - n.x * hSize,  hSize, p.y - n.y * hSize),
    new THREE.Vector3(p.x - n.x * hSize, -hSize, p.y - n.y * hSize),
  ];
  const rings = detail && points.map((point, i) => ring(point, joints[i]));
  for (const [i, seg] of segments.entries()) {
    let from = ring(seg.start, joints[i]);
    const bays = Math.max(1, Math.round(seg.length / bayLength));
    for (let j = 1; j <= bays; j++) {
      const to = ring(seg.start.clone().lerp(seg.end, j / bays), j === bays ? joints[i + 1] : seg.normal);
      for (let corner = 0; corner < 4; corner++) {
        const next = (corner + 1) % 4;
        addTubeStrut(group, from[corner], to[corner], chordR, mats.aluminumTruss);
        addTubeStrut(group, from[j % 2 ? corner : next], to[j % 2 ? next : corner], braceR, mats.aluminumTruss);
        if (j === 1) addTubeStrut(group, from[corner], from[next], 0.026, mats.chrome);
        if (!closed && i === segments.length - 1 && j === bays) addTubeStrut(group, to[corner], to[next], 0.026, mats.chrome);
      }
      from = to;
    }
  }
  const anchorPoints = hoistPoints({ shape: 'path', width: 0, path }).map(
    (p) => new THREE.Vector3(p.x, anchorY, p.z),
  );
  detail?.(group, 'path', total, hSize, chordR, rings);
  batchHardware(group);
  return { group, anchorPoints };
}

/** Four-chord touring truss with diagonal lacing and underside fixture mounts. */
export function buildTrussGeometry(
  shape: TrussShape,
  width: number,
  mats: SharedMaterials,
  path: readonly PlanPoint[] = [],
  fixtureCount?: number,
  trussProfileId?: string,
  hoistCount?: number,
  detail?: TrussDetail,
  profileScale = 1,
): { group: THREE.Group; anchorPoints: THREE.Vector3[]; mountSlots: { pos: THREE.Vector3; rotY: number }[] } {
  const knownProfile = getTrussProfile(trussProfileId);
  const mountY = knownProfile ? trussMountY(trussProfileId, shape, width) : undefined;
  const mountSlots = trussMounts(shape, width, path, fixtureCount, mountY).map(m => ({
    pos: new THREE.Vector3(m.x, m.y, m.z), rotY: m.rotY,
  }));
  if (shape === 'path') return { ...buildTrussPath(path, mats, trussProfileId, detail), mountSlots };
  const group = new THREE.Group();

  const chordR = trussChordRadius(trussProfileId);
  const braceR = trussBraceRadius(trussProfileId);
  const hSize = trussHalfHeight(trussProfileId, shape, width) * profileScale;
  const anchorY = trussAnchorY(trussProfileId, shape, width);
  const anchorPoints = hoistPoints({ shape, width, path, hoistCount }).map(
    (p) => new THREE.Vector3(p.x, anchorY, p.z),
  );

  if (shape === 'box') {
    const halfW = width / 2;
    const corners = [
      [-hSize, -hSize],
      [hSize, -hSize],
      [hSize, hSize],
      [-hSize, hSize],
    ];

    // 4 longitudinal main aluminum tubes
    const tubeGeo = new THREE.CylinderGeometry(chordR, chordR, width, 8);
    tubeGeo.rotateZ(Math.PI / 2);
    for (const [cy, cz] of corners) {
      const m = withExportRole(new THREE.Mesh(tubeGeo, mats.aluminumTruss), 'stage');
      m.position.set(0, cy, cz);
      group.add(m);
    }

    // Diagonal lacing bays along the truss
    const bayCount = THREE.MathUtils.clamp(Math.round(width / 0.85), 4, MAX_TRUSS_BAYS);
    const bayW = width / bayCount;
    for (let i = 0; i < bayCount; i++) {
      const x0 = -halfW + i * bayW;
      const x1 = x0 + bayW;
      const flip = i % 2 === 0;

      // Front & Back face diagonals
      addTubeStrut(
        group,
        new THREE.Vector3(x0, flip ? -hSize : hSize, hSize),
        new THREE.Vector3(x1, flip ? hSize : -hSize, hSize),
        braceR,
        mats.aluminumTruss
      );
      addTubeStrut(
        group,
        new THREE.Vector3(x0, flip ? hSize : -hSize, -hSize),
        new THREE.Vector3(x1, flip ? -hSize : hSize, -hSize),
        braceR,
        mats.aluminumTruss
      );
      // Top & Bottom face diagonals
      addTubeStrut(
        group,
        new THREE.Vector3(x0, hSize, flip ? -hSize : hSize),
        new THREE.Vector3(x1, hSize, flip ? hSize : -hSize),
        braceR,
        mats.aluminumTruss
      );
      addTubeStrut(
        group,
        new THREE.Vector3(x0, -hSize, flip ? hSize : -hSize),
        new THREE.Vector3(x1, -hSize, flip ? -hSize : hSize),
        braceR,
        mats.aluminumTruss
      );
    }

    // Join modular sections with coupler collars. These catch the side light on long spans.
    const baySections = THREE.MathUtils.clamp(Math.round(width / 3), 1, MAX_COUPLER_SECTIONS);
    const coupler = new THREE.CylinderGeometry(chordR * 1.45, chordR * 1.45, 0.095, 8);
    coupler.rotateZ(Math.PI / 2);
    for (let j = 1; j < baySections; j++) {
      for (const [cy, cz] of corners) {
        const joint = withExportRole(new THREE.Mesh(coupler, mats.chrome), 'stage');
        joint.position.set(-halfW + width * (j / baySections), cy, cz);
        group.add(joint);
      }
    }

    // End square frame plates
    if (!detail) for (const ex of [-halfW, halfW]) {
      const plate = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(0.06, hSize * 2.1, hSize * 2.1), mats.darkSteel), 'stage');
      plate.position.set(ex, 0, 0);
      group.add(plate);
    }
  } else if (shape === 'circle') {
    const radius = width / 2;
    const ringOffsets = [
      [radius - hSize, hSize],
      [radius + hSize, hSize],
      [radius - hSize, -hSize],
      [radius + hSize, -hSize],
    ];
    for (const [r, y] of ringOffsets) {
      const torus = withExportRole(new THREE.Mesh(new THREE.TorusGeometry(r, chordR, 8, 48), mats.aluminumTruss), 'stage');
      torus.rotation.x = Math.PI / 2;
      torus.position.y = y;
      group.add(torus);
    }

    // Radial + diagonal cross-bracing around the circle
    const segs = 28;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const outer0 = new THREE.Vector3(Math.cos(a0) * (radius + hSize), hSize, Math.sin(a0) * (radius + hSize));
      const outer1 = new THREE.Vector3(Math.cos(a1) * (radius + hSize), -hSize, Math.sin(a1) * (radius + hSize));
      const inner0 = new THREE.Vector3(Math.cos(a0) * (radius - hSize), -hSize, Math.sin(a0) * (radius - hSize));
      const inner1 = new THREE.Vector3(Math.cos(a1) * (radius - hSize), hSize, Math.sin(a1) * (radius - hSize));
      addTubeStrut(group, outer0, outer1, braceR, mats.aluminumTruss);
      addTubeStrut(group, inner0, inner1, braceR, mats.aluminumTruss);
      addTubeStrut(group, outer0, new THREE.Vector3(Math.cos(a0) * (radius - hSize), hSize, Math.sin(a0) * (radius - hSize)), braceR, mats.aluminumTruss);
    }
  } else {
    // Chevron / Angled Kinetic Wing truss
    const angle = 0.36;
    const armLen = width / (2 * Math.cos(angle));
    const armDepth = Math.sin(angle) * armLen;
    const leftArm = buildTrussGeometry('box', armLen, mats, [], undefined, trussProfileId, undefined, detail);
    leftArm.group.position.set(-width / 4, 0, -armDepth / 2);
    leftArm.group.rotation.y = -angle;
    group.add(leftArm.group);

    const rightArm = buildTrussGeometry('box', armLen, mats, [], undefined, trussProfileId, undefined, detail);
    rightArm.group.position.set(width / 4, 0, -armDepth / 2);
    rightArm.group.rotation.y = angle;
    group.add(rightArm.group);

    // Center steel corner junction block
    if (!detail) addBox(group, mats.darkSteel, 0, 0, 0, 0.62, hSize * 2.2, hSize * 2.2);
  }

  detail?.(group, shape, width, hSize, chordR);
  batchHardware(group);
  return { group, anchorPoints, mountSlots };
}

/**
 * CM Lodestar / Kinesys-style Chain Hoist Motor Unit + dynamic steel chain mesh
 */
export function createChainHoistUnit(mats: SharedMaterials) {
  const root = new THREE.Group();

  // Motor body sitting on the truss anchor
  const body = withExportRole(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.42, 12), mats.darkSteel), 'stage');
  body.rotation.z = Math.PI / 2;
  body.position.y = 0.24;
  root.add(body);

  // Orange safety housing cap (classic CM Lodestar accent)
  const capL = withExportRole(new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.06, 12), mats.hoistOrange), 'stage');
  capL.rotation.z = Math.PI / 2;
  capL.position.set(-0.2, 0.24, 0);
  root.add(capL);
  const capR = capL.clone();
  capR.position.set(0.2, 0.24, 0);
  root.add(capR);

  // Chain bag hanging slightly beside motor
  const bag = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.34, 0.14), mats.fixtureBody), 'stage');
  bag.position.set(0.24, 0.05, 0.12);
  root.add(bag);

  // Shackle connecting to truss
  const shackle = withExportRole(new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.018, 6, 12), mats.chrome), 'stage');
  shackle.position.y = 0.05;
  root.add(shackle);

  // Dynamic steel hoist chain extending upward from motor to roof grid (unit height 1, scaled live every frame!)
  batchHardware(root);
  const chainGeo = new THREE.CylinderGeometry(0.022, 0.022, 1.0, 6);
  chainGeo.translate(0, 0.5, 0); // origin at bottom, grows +Y
  const chainMesh = withExportRole(new THREE.Mesh(chainGeo, mats.chrome), 'stage');
  chainMesh.position.y = 0.32;
  root.add(chainMesh);

  return { root, chainMesh };
}

/** Build a plywood enclosure from its side elevation (depth, height). */
function speakerCase(width: number, profile: [number, number][], material: THREE.Material) {
  const outline = new THREE.Shape(profile.map(([z, y]) => new THREE.Vector2(z, y)));
  const geometry = new THREE.ExtrudeGeometry(outline, {
    depth: width - 0.02, bevelEnabled: true, bevelSegments: 1, bevelSize: 0.01, bevelThickness: 0.01,
  });
  geometry.translate(0, 0, -(width - 0.02) / 2).rotateY(-Math.PI / 2);
  return withExportRole(new THREE.Mesh(geometry, material), 'stage');
}

/** Headset gear keeps every part of a speaker but rounds its cones with fewer sides. */
export type GearDetail = 'full' | 'headset';

// The driver front is +Z. A concave paper cone, dust cap and rolled surround
// sit behind the grille rather than being painted on the plywood face.
function addDriver(group: THREE.Group, mats: SharedMaterials, x: number, y: number, z: number, radius: number,
                   detail: GearDetail = 'full') {
  const sides = detail === 'headset' ? 10 : 24;
  const section = [
    [1, 0.16], [0.96, 0.22], [0.90, 0.23], [0.86, 0.16], [0.36, 0.012],
    [0.28, 0.064], [0.16, 0.12], [0, 0.145],
  ].map(([r, depth]) => new THREE.Vector2(r * radius, depth * radius));
  const cone = withExportRole(new THREE.Mesh(new THREE.LatheGeometry(section, sides), mats.speakerCone), 'stage');
  cone.rotation.x = Math.PI / 2;
  cone.position.set(x, y, z);
  const rim = withExportRole(new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.048,
    detail === 'headset' ? 4 : 6, sides), mats.speakerRim), 'stage');
  rim.position.set(x, y, z + radius * 0.17);
  group.add(cone, rim);
}

function addWaveguide(group: THREE.Group, mats: SharedMaterials, w: number, h: number, z: number) {
  const geo = new THREE.PlaneGeometry(w, h, 3, 3);
  const vertices = geo.getAttribute('position');
  for (let i = 0; i < vertices.count; i++) {
    const inside = i % 4 === 1 || i % 4 === 2;
    if (inside && (Math.floor(i / 4) === 1 || Math.floor(i / 4) === 2)) {
      vertices.setXYZ(i, vertices.getX(i) * 0.35, vertices.getY(i) * 0.95, -h * 0.2);
    }
  }
  geo.computeVertexNormals();
  const horn = withExportRole(new THREE.Mesh(geo, mats.speakerRim), 'stage');
  horn.position.z = z;
  group.add(horn);
}

function addGrille(group: THREE.Group, mats: SharedMaterials, w: number, h: number, z: number,
                   frontMaterial = mats.speakerGrille) {
  const grille = withExportRole(new THREE.Mesh(new THREE.PlaneGeometry(w, h), frontMaterial), 'stage');
  grille.position.z = z;
  group.add(grille);
  const fastener = new THREE.CylinderGeometry(0.009, 0.009, 0.005, 6);
  fastener.rotateX(Math.PI / 2);
  for (const x of [-w * 0.48, w * 0.48]) {
    for (const y of [-h * 0.45, h * 0.45]) {
      const screw = withExportRole(new THREE.Mesh(fastener, mats.speakerRim), 'stage');
      screw.position.set(x, y, z + 0.003);
      group.add(screw);
    }
  }
  addBox(group, mats.darkSteel, 0, -h * 0.38, z + 0.0035, w * 0.078, Math.min(0.027, h * 0.08), 0.006);
  addBox(group, mats.aluminumTruss, 0, -h * 0.38, z + 0.007, w * 0.046, 0.007, 0.002);
}

function touringArrayCabinet(mats: SharedMaterials, detail?: GearDetail) {
  const cab = new THREE.Group();
  cab.add(speakerCase(1.34, [
    [-0.33, -0.16], [0.30, -0.197], [0.30, 0.197], [-0.33, 0.16],
  ], mats.speakerCabinet));
  for (const x of [-0.418, 0.418]) addDriver(cab, mats, x, 0, 0.312, 0.143, detail);
  addWaveguide(cab, mats, 0.38, 0.27, 0.35);
  addGrille(cab, mats, 1.28, 0.358, 0.37);
  for (const direction of [-1, 1]) {
    addBox(cab, mats.speakerRim, direction * 0.65, 0, 0.337, 0.036, 0.393, 0.075);
    addBox(cab, mats.darkSteel, direction * 0.676, 0, -0.21, 0.023, 0.34, 0.14);
    addBox(cab, mats.fixtureBody, direction * 0.682, 0, 0.01, 0.017, 0.097, 0.23);
    const pin = withExportRole(new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.039, 8), mats.chrome), 'stage');
    pin.rotation.z = Math.PI / 2;
    pin.position.set(direction * 0.68, -0.121, -0.215);
    cab.add(pin);
    addBox(cab, mats.speakerRim, 0, direction * 0.19, 0.338, 1.30, 0.020, 0.058);
  }
  return cab;
}

// Match the published outer envelope including grille, runners and side hardware.
// Apply the calibration before rotating the cabinet into its installed orientation.
function fitCabinet(group: THREE.Group, w: number, h: number, d: number) {
  batchHardware(group);
  const bounds = new THREE.Box3().setFromObject(group);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  for (const child of group.children as THREE.Mesh[]) {
    child.geometry.translate(-center.x, -center.y, -center.z);
    child.geometry.scale(w / size.x, h / size.y, d / size.z);
  }
  return group;
}

function k2Cabinet(mats: SharedMaterials, detail?: GearDetail) {
  const cab = new THREE.Group();
  cab.add(speakerCase(1.315, [
    [-0.195, -0.132], [0.125, -0.168], [0.125, 0.168], [-0.195, 0.132],
  ], mats.speakerCabinet));
  for (const side of [-1, 1]) {
    addDriver(cab, mats, side * 0.46, 0, 0.141, 0.1524, detail);
    for (const y of [-0.083, 0.083]) {
      addDriver(cab, mats, side * 0.217, y, 0.141, 0.08255, detail);
    }
    const wing = new THREE.Group();
    addGrille(wing, mats, 0.532, 0.32, 0.19, mats.speakerFabric);
    wing.position.x = side * 0.391;
    cab.add(wing);
    const fin = addBox(cab, mats.speakerRim, side * 0.102, 0, 0.16, 0.052, 0.31, 0.024);
    fin.rotation.y = side * 0.36;
    addBox(cab, mats.darkSteel, side * 0.659, 0, -0.024, 0.014, 0.09, 0.15);
    for (const y of [-0.119, 0.119]) {
      addBox(cab, mats.speakerRim, side * 0.66, y, -0.12, 0.012, 0.057, 0.11);
    }
  }
  // The two HF compression drivers feed the central waveguide behind the fixed fins.
  for (const y of [-0.077, 0.077]) {
    const throat = new THREE.Group();
    addWaveguide(throat, mats, 0.18, 0.15, 0.178);
    throat.position.y = y;
    cab.add(throat);
  }
  const spec = SPEAKER_PROFILES.k2.array;
  return fitCabinet(cab, spec.width, spec.height, spec.depth);
}

// An optional pickup height sets the suspension termination relative to the fly frame.
export function createLineArray(side: -1 | 1, mats: SharedMaterials, boxCount = 9,
                                pickupHeight = 4.4, profile: SpeakerProfileId = 'touring', housing?: THREE.Mesh,
                                detail?: GearDetail) {
  const group = new THREE.Group();
  const referenced = profile === 'k2';
  const front = referenced ? SPEAKER_PROFILES.k2.array.depth / 2 : 0.365;
  const halfHeight = referenced ? SPEAKER_PROFILES.k2.array.height / 2 : 0.21;
  const frameDepth = referenced ? 0.49 : 0.88;
  for (const x of [-0.65, 0.65]) addBox(group, mats.darkSteel, x, 0, 0, 0.10, 0.16, frameDepth);
  for (const z of [-1, 1].map(direction => direction * (frameDepth / 2 - 0.06))) {
    addBox(group, mats.darkSteel, 0, 0, z, 1.38, 0.15, 0.10);
    const eye = new THREE.Vector3(0, 0.78, z * 0.63);
    for (const x of [-0.55, 0.55]) {
      addTubeStrut(group, new THREE.Vector3(x, 0.08, z), eye, 0.017, mats.chrome);
    }
    addTubeStrut(group, eye, new THREE.Vector3(0, Math.max(0.80, pickupHeight), eye.z), 0.017, mats.chrome);
  }

  const count = THREE.MathUtils.clamp(Math.round(boxCount) || 9, 4, 12);
  const prototype = housing ?? (referenced ? k2Cabinet(mats, detail) : touringArrayCabinet(mats, detail));
  const k2Angles = [0.25, 1, 2, 3, 4, 5, 7.5, 10];
  let pitch = 0.025;
  let hingeY = -0.095;
  let hingeZ = front;
  for (let i = 0; i < count; i++) {
    const cab = prototype.clone();
    cab.rotation.x = pitch;
    cab.position.set(0, hingeY - halfHeight * Math.cos(pitch) + front * Math.sin(pitch),
      hingeZ - halfHeight * Math.sin(pitch) - front * Math.cos(pitch));
    group.add(cab);
    hingeY -= 2 * halfHeight * Math.cos(pitch);
    hingeZ -= 2 * halfHeight * Math.sin(pitch);
    const depth = i / (count - 1);
    const angle = referenced ? k2Angles[Math.round(depth * (k2Angles.length - 1))] : 1.0 + 6.5 * depth * depth;
    pitch += THREE.MathUtils.degToRad(angle);
  }
  batchHardware(group);
  group.rotation.y = -side * 0.14;
  return group;
}

/** Each cabinet pivots about the previous joint under the fly point. */
export function createAuthoredLineArray(hang: SpeakerHang, mats: SharedMaterials, profile: SpeakerProfileId,
                                        detail?: GearDetail) {
  const group = new THREE.Group();
  group.position.set(hang.x, hang.y, hang.z);
  // Intrinsic Y-X-Z rotation order (yaw, then tilt) with the cabinet face toward +Z, as v3 hangs are authored.
  group.rotation.set(THREE.MathUtils.degToRad(hang.tilt), THREE.MathUtils.degToRad(hang.yaw), 0, 'YXZ');
  group.userData = { kind: 'lineArray', model: SPEAKER_PROFILES[profile].array.label, cabinets: hang.count,
    yaw: hang.yaw, tilt: hang.tilt, splay: hang.splay };
  const spec = SPEAKER_PROFILES[profile].array;
  const prototype = profile === 'k2' ? k2Cabinet(mats, detail) : touringArrayCabinet(mats, detail);
  batchHardware(prototype);
  const joint = new THREE.Vector3();
  for (let i = 0; i < hang.count; i++) {
    const cab = prototype.clone();
    cab.name = `Cabinet ${i + 1}`;
    cab.rotation.x = THREE.MathUtils.degToRad(-i * hang.splay);
    const drop = new THREE.Vector3(0, -spec.height, 0).applyQuaternion(cab.quaternion);
    cab.position.copy(joint).addScaledVector(drop, 0.5);
    group.add(cab);
    joint.add(drop);
  }
  return group;
}

/** Ground-stack dual-18 sub. Origin at cabinet center, front at +Z. */
export function createSubwoofer(mats: SharedMaterials, profile: SpeakerProfileId = 'touring',
                                detail?: GearDetail): THREE.Group {
  const group = new THREE.Group();
  if (profile === 'k2') {
    group.add(speakerCase(1.318, [
      [-0.351, -0.241], [-0.337, -0.253], [0.282, -0.253], [0.282, 0.255], [-0.351, 0.255],
    ], mats.speakerCabinet));
    for (const side of [-1, 1]) {
      addDriver(group, mats, side * 0.355, 0, 0.287, 0.2286, detail);
      const wing = new THREE.Group();
      addGrille(wing, mats, 0.555, 0.486, 0.35, mats.speakerFabric);
      wing.position.x = side * 0.355;
      group.add(wing);
      const vent = addBox(group, mats.speakerRim, side * 0.075, 0, 0.307, 0.025, 0.476, 0.078);
      vent.rotation.y = side * 0.28;
      addBox(group, mats.fixtureBody, side * 0.43, -0.264, -0.01, 0.093, 0.022, 0.62);
      for (const z of [-0.21, 0.05]) {
        addBox(group, mats.darkSteel, side * 0.663, 0, z, 0.014, 0.115, 0.16);
      }
    }
    addBox(group, mats.fixtureBody, 0, 0, 0.293, 0.115, 0.476, 0.012);
    const spec = SPEAKER_PROFILES.k2.sub;
    return fitCabinet(group, spec.width, spec.height, spec.depth);
  }
  const cab = speakerCase(1.38, [
    [-0.47, -0.395], [-0.43, -0.428], [0.425, -0.428], [0.425, 0.428], [-0.47, 0.428],
  ], mats.speakerCabinet);
  group.add(cab);
  for (const side of [-1, 1]) {
    addDriver(group, mats, side * 0.326, 0.040, 0.437, 0.235, detail);
    // The recessed vent mouth and lower lip sit below each front-loaded driver.
    addBox(group, mats.fixtureBody, side * 0.33, -0.292, 0.441, 0.49, 0.088, 0.020);
    addBox(group, mats.speakerRim, side * 0.33, -0.340, 0.452, 0.52, 0.012, 0.055);
    addBox(group, mats.speakerRim, side * 0.676, 0, 0.461, 0.027, 0.85, 0.07);
    addBox(group, mats.darkSteel, side * 0.696, -0.009, -0.02, 0.014, 0.18, 0.34);
    addBox(group, mats.speakerRim, side * 0.705, 0.025, -0.02, 0.013, 0.04, 0.25);
    for (const z of [-0.31, 0.32]) addBox(group, mats.fixtureBody, side * 0.53, -0.437, z, 0.12, 0.03, 0.1);
  }
  addBox(group, mats.speakerRim, 0, 0, 0.466, 0.026, 0.79, 0.035);
  addGrille(group, mats, 1.33, 0.80, 0.493);
  // Bumper rails protect the front grille and remain visible from FOH.
  for (const y of [-0.41, 0.41]) addBox(group, mats.speakerRim, 0, y, 0.463, 1.36, 0.029, 0.07);
  batchHardware(group);
  return group;
}

/** Coaxial floor monitor, local origin on the deck, aiming up towards −Z. */
export function createMonitorWedge(mats: SharedMaterials, profile: SpeakerProfileId = 'touring'): THREE.Group {
  const group = new THREE.Group();
  if (profile === 'k2') {
    // Along X lies the original upright cabinet's long axis. Rotate its side bevel
    // onto the floor, leaving the acoustic axis 35 degrees from vertical.
    const cab = new THREE.Group();
    cab.add(speakerCase(0.49, [
      [-0.179, -0.150], [-0.025, -0.207], [0.128, -0.207],
      [0.128, 0.207], [0.041, 0.207], [-0.179, -0.107],
    ], mats.speakerCabinet));
    addDriver(cab, mats, 0, 0, 0.138, 0.1524);
    const ellipse = new THREE.LatheGeometry([
      new THREE.Vector2(1, 0), new THREE.Vector2(0.78, -0.005),
      new THREE.Vector2(0.41, -0.018), new THREE.Vector2(0.20, -0.028),
    ], 20);
    ellipse.rotateX(Math.PI / 2).scale(0.073, 0.05, 1);
    const horn = withExportRole(new THREE.Mesh(ellipse, mats.speakerRim), 'stage');
    horn.position.z = 0.171;
    cab.add(horn);
    addGrille(cab, mats, 0.473, 0.405, 0.18, mats.speakerFabric);
    for (const side of [-1, 1]) {
      addBox(cab, mats.darkSteel, side * 0.24, 0, -0.055, 0.012, 0.068, 0.092);
      addBox(cab, mats.fixtureBody, side * 0.204, 0, 0.141, 0.026, 0.20, 0.025);
    }
    const spec = SPEAKER_PROFILES.k2.monitor;
    fitCabinet(cab, spec.height, spec.width, spec.depth);
    cab.rotation.x = THREE.MathUtils.degToRad(-125);
    cab.position.y = -new THREE.Box3().setFromObject(cab, true).min.y;
    group.add(cab);
    return group;
  }
  group.add(speakerCase(0.59, [
    [-0.34, 0.035], [0.33, 0.035], [0.33, 0.40], [0.19, 0.55], [-0.34, 0.105],
  ], mats.speakerCabinet));
  const face = new THREE.Group();
  face.rotation.x = -Math.atan2(0.53, -0.445);
  face.position.set(0, 0.331, -0.080);
  addDriver(face, mats, 0, 0, 0.015, 0.198);
  addWaveguide(face, mats, 0.102, 0.092, 0.057);
  addGrille(face, mats, 0.55, 0.625, 0.067);
  for (const y of [-0.315, 0.315]) addBox(face, mats.speakerRim, 0, y, 0.059, 0.56, 0.017, 0.025);
  group.add(face);
  for (const side of [-1, 1]) {
    addBox(group, mats.darkSteel, side * 0.298, 0.19, 0.08, 0.016, 0.09, 0.23);
    for (const z of [-0.22, 0.22]) addBox(group, mats.fixtureBody, side * 0.19, 0.016, z, 0.08, 0.033, 0.075);
  }
  batchHardware(group);
  return group;
}

/**
 * DJ / Live Console Booth with glowing CDJ platters & silhouette artist
 */
export function createDjBooth(mats: SharedMaterials): { group: THREE.Group; stripMat: THREE.MeshBasicMaterial; silhouette: THREE.Group } {
  const group = new THREE.Group();

  // Main black acrylic booth riser
  const table = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(DJ_BOOTH_WIDTH, DJ_BOOTH_HEIGHT, DJ_BOOTH_DEPTH), mats.fixtureBody), 'stage');
  table.position.y = DJ_BOOTH_HEIGHT / 2;
  group.add(table);

  // Illuminated front accent trim strip (reacts to primary show color!)
  const stripMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
  const frontStrip = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(3.62, 0.06, DJ_BOOTH_STRIP_DEPTH), stripMat), 'stage');
  frontStrip.position.set(0, 1.04, DJ_BOOTH_STRIP_Z);
  group.add(frontStrip);
  const bottomStrip = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(3.62, 0.04, DJ_BOOTH_STRIP_DEPTH), stripMat), 'stage');
  bottomStrip.position.set(0, 0.08, DJ_BOOTH_STRIP_Z);
  group.add(bottomStrip);

  // 4 CDJ decks + DJM mixer on top
  const mixer = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.09, 0.52), mats.darkSteel), 'stage');
  mixer.position.set(0, 1.19, 0.05);
  group.add(mixer);

  for (const dx of [-1.05, -0.58, 0.58, 1.05]) {
    const cdj = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.08, 0.48), mats.darkSteel), 'stage');
    cdj.position.set(dx, 1.185, 0.05);
    const jog = withExportRole(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.02, 16), mats.chrome), 'stage');
    jog.position.set(dx, 1.235, 0.1);
    const ring = withExportRole(new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.01, 6, 20), stripMat), 'stage');
    ring.rotation.x = Math.PI / 2;
    ring.position.set(dx, 1.24, 0.1);
    group.add(cdj, jog, ring);
  }

  // Stylized artist silhouette standing behind the decks
  const silhouetteMat = new THREE.MeshStandardMaterial({ color: 0x0a0b10, roughness: 0.85, metalness: 0.1 });
  const silhouette = new THREE.Group();
  silhouette.name = 'DJ silhouette';
  const torso = withExportRole(new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.15, 0.65, 10), silhouetteMat), 'audience');
  torso.position.set(0, 1.18, -0.58);
  const head = withExportRole(new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 12), silhouetteMat), 'audience');
  head.position.set(0, 1.66, -0.56);
  const headphones = withExportRole(new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.025, 6, 16, Math.PI), silhouetteMat), 'audience');
  headphones.position.set(0, 1.67, -0.56);
  // A bent arm at each deck gives the performer a readable working posture.
  for (const side of [-1, 1]) {
    const shoulder = new THREE.Vector3(side * 0.15, 1.45, -0.54);
    const elbow = new THREE.Vector3(side * 0.28, 1.23, -0.38);
    const hand = new THREE.Vector3(side * (side > 0 ? 0.56 : 0.23), 1.25, -0.09);
    addTubeStrut(silhouette, shoulder, elbow, 0.065, silhouetteMat, 'audience');
    addTubeStrut(silhouette, elbow, hand, 0.045, silhouetteMat, 'audience');
  }
  // Removable fluted fascia breaks up grazing reflections across the booth.
  for (let i = -12; i <= 12; i++) {
    addBox(group, mats.darkSteel, i * 0.142, 0.55, 0.735, 0.022, 0.82, 0.03);
  }
  silhouette.add(torso, head, headphones);
  batchHardware(silhouette);
  batchHardware(group);
  for (const mesh of silhouette.children) mesh.userData.noBatch = true;
  group.add(silhouette);
  return { group, stripMat, silhouette };
}

function crowdGeometry() {
  // Coordinates are in metres. Share the torso, head and legs across all poses.
  const pieces: THREE.BufferGeometry[] = [];
  const part = (geometry: THREE.BufferGeometry, color: number) => {
    const tint = new THREE.Color(color);
    const count = geometry.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) tint.toArray(colors, i * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    pieces.push(geometry);
  };
  const jacket = new THREE.LatheGeometry([
    new THREE.Vector2(0.16, 0.80), new THREE.Vector2(0.17, 1.07),
    new THREE.Vector2(0.22, 1.35), new THREE.Vector2(0.19, 1.43),
    new THREE.Vector2(0.08, 1.49)
  ], 8).scale(1, 1, 0.75);
  part(jacket, 0xa2a5ad);
  const head = new THREE.LatheGeometry([
    new THREE.Vector2(0.055, 1.44), new THREE.Vector2(0.06, 1.51),
    new THREE.Vector2(0.099, 1.57), new THREE.Vector2(0.111, 1.67),
    new THREE.Vector2(0.09, 1.735), new THREE.Vector2(0.03, 1.765),
    new THREE.Vector2(0, 1.77)
  ], 8).scale(1, 1, 1.05);
  part(head, 0xbda398);
  for (const side of [-1, 1]) {
    const leg = new THREE.CylinderGeometry(0.094, 0.067, 0.86, 6, 1, true);
    leg.rotateZ(side * 0.042).translate(side * 0.09, 0.43, 0);
    part(leg, 0x50555e);
  }

  const limb = (from: THREE.Vector3, to: THREE.Vector3, r1: number, r2: number) => {
    const delta = to.clone().sub(from);
    const geom = new THREE.CylinderGeometry(r2, r1, delta.length(), 5, 1, true);
    geom.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize()));
    return geom.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
  };
  const fixedParts = pieces.length;
  const poses: THREE.BufferGeometry[] = [];
  for (let pose = 0; pose < 3; pose++) {
    pieces.length = fixedParts;
    for (const side of [-1, 1]) {
      const raised = pose === 2 || (pose === 1 && side > 0);
      const shoulder = new THREE.Vector3(side * 0.18, 1.39, 0);
      const elbow = new THREE.Vector3(side * (raised ? 0.41 : 0.25), raised ? 1.55 : 1.12, 0.01);
      const wrist = new THREE.Vector3(side * (raised ? 0.37 : 0.21), raised ? 1.85 : 0.96, 0.14);
      part(limb(shoulder, elbow, 0.078, 0.056), 0xa2a5ad);
      part(limb(elbow, wrist, 0.056, 0.038), 0xa88f82);
      const hand = new THREE.SphereGeometry(1, 5, 3);
      hand.scale(0.043, 0.068, 0.039).translate(wrist.x, wrist.y, wrist.z);
      part(hand, 0xbda398);
    }
    poses.push(mergeGeometries(pieces, false)!);
  }
  const geometry = poses[0];
  geometry.morphAttributes.position = poses.slice(1).map(pose => pose.getAttribute('position'));
  geometry.morphAttributes.normal = poses.slice(1).map(pose => pose.getAttribute('normal'));
  return geometry;
}

export function originalCrowdGeometry(modelId: CrowdModelId) {
  if (modelId === 'stageforge-human-v2') return makeOriginalHumanGeometry();
  if (modelId === 'stageforge-fox-v1') return makeOriginalFoxGeometry();
  if (modelId === 'stageforge-moth-v1') return makeOriginalMothGeometry();
  if (modelId === 'stageforge-ticket-taker-v1') return makeOriginalTicketTakerGeometry();
  if (isSteamboatModelId(modelId)) return steamboatCrowdGeometry(modelId);

  const pieces: THREE.BufferGeometry[] = [];
  const part = (geometry: THREE.BufferGeometry, color: number) => {
    const tint = new THREE.Color(color);
    const colors = new Float32Array(geometry.attributes.position.count * 3);
    for (let i = 0; i < geometry.attributes.position.count; i++) tint.toArray(colors, i * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    pieces.push(geometry);
  };
  if (modelId === 'stageforge-robot-v1') {
    part(new THREE.BoxGeometry(0.36, 0.62, 0.25).translate(0, 1.18, 0), 0x748697);
    part(new THREE.BoxGeometry(0.32, 0.28, 0.28).translate(0, 1.66, 0), 0xa9bac3);
    part(new THREE.BoxGeometry(0.30, 0.18, 0.23).translate(0, 0.79, 0), 0x445363);
    part(new THREE.BoxGeometry(0.24, 0.08, 0.025).translate(0, 1.67, 0.15), 0x9dd6dc);
    for (const side of [-1, 1]) {
      part(new THREE.BoxGeometry(0.13, 0.15, 0.24).translate(side * 0.255, 1.38, 0), 0x526778);
      part(new THREE.CylinderGeometry(0.055, 0.065, 0.72, 6).translate(side * 0.10, 0.40, 0), 0x334252);
      part(new THREE.CylinderGeometry(0.05, 0.06, 0.62, 6).translate(side * 0.27, 1.08, 0), 0x647a8d);
    }
  } else if (modelId === 'stageforge-alien-v1') {
    part(new THREE.CylinderGeometry(0.15, 0.22, 0.70, 8).translate(0, 1.12, 0), 0x637f70);
    const head = new THREE.SphereGeometry(0.22, 8, 4).scale(0.78, 1.18, 0.72).translate(0, 1.65, 0);
    part(head, 0x9cb6a1);
    for (const side of [-1, 1]) {
      part(new THREE.CylinderGeometry(0.045, 0.065, 0.86, 5).translate(side * 0.09, 0.43, 0), 0x4c665a);
      const arm = new THREE.CylinderGeometry(0.038, 0.055, 0.76, 5);
      arm.rotateZ(side * -0.22).translate(side * 0.27, 1.11, 0.01);
      part(arm, 0x789584);
      part(new THREE.SphereGeometry(0.038, 5, 3).scale(1.35, 0.82, 0.55).translate(side * 0.075, 1.70, 0.145), 0x162129);
    }
  } else {
    throw new Error(`No original crowd geometry factory exists for ${modelId}.`);
  }
  const geometry = mergeGeometries(pieces, false);
  pieces.forEach(piece => piece.dispose());
  if (!geometry) throw new Error(`Could not merge crowd geometry for ${modelId}.`);
  return geometry;
}

function setCrowdTintAttributes(
  geometry: THREE.BufferGeometry,
  placements: readonly ResolvedCrowdPlacement[],
): void {
  const skin = new Float32Array(placements.length * 3).fill(1);
  const clothing = new Float32Array(placements.length * 3).fill(1);
  const color = new THREE.Color();
  placements.forEach((placement, index) => {
    const appearance = placement.humanColors;
    if (!appearance) {
      if (placement.modelId === 'stageforge-human-v2') throw new Error(`Missing human colors for crowd placement ${placement.id}.`);
      return;
    }
    color.setHex(CROWD_HUMAN_SKIN_TONES[appearance.skinToneIndex]).toArray(skin, index * 3);
    color.setHex(CROWD_HUMAN_CLOTHING_COLORS[appearance.clothingColorIndex]).toArray(clothing, index * 3);
  });
  geometry.setAttribute('crowdSkinColor', new THREE.InstancedBufferAttribute(skin, 3));
  geometry.setAttribute('crowdClothingColor', new THREE.InstancedBufferAttribute(clothing, 3));
}

function applyOriginalHumanColors(
  geometry: THREE.BufferGeometry,
  material: THREE.MeshStandardMaterial,
  placements: readonly ResolvedCrowdPlacement[],
  mixedSeat = false,
): void {
  setCrowdTintAttributes(geometry, placements);
  registerShaderHook(material, {
    id: 'crowd-human-tint',
    cacheKey: mixedSeat ? 'crowd-human-mixed-seat-v1' : 'crowd-human-tint-regions-v1',
    order: 20,
    patch: (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <color_pars_vertex>', `
#include <color_pars_vertex>
attribute float crowdColorRegion;
attribute vec3 crowdSkinColor;
attribute vec3 crowdClothingColor;
${mixedSeat ? 'attribute vec3 crowdSeatPosition; attribute vec3 crowdSeatNormal; attribute vec4 crowdSeatColorRegion;' : ''}`)
        .replace('#include <color_vertex>', `
#include <color_vertex>
float crowdActiveRegion = crowdColorRegion;
${mixedSeat ? `if (crowdSeatTurn < 3.0) {
  vColor.rgb = crowdSeatColorRegion.rgb;
  crowdActiveRegion = crowdSeatColorRegion.a;
}` : ''}
if (crowdActiveRegion > 1.5) {
  vColor.rgb *= crowdClothingColor;
} else if (crowdActiveRegion > 0.5) {
  vColor.rgb *= crowdSkinColor;
}`);
      if (mixedSeat) {
        shader.vertexShader = shader.vertexShader
          .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = crowdSeatTurn < 3.0 ? crowdSeatNormal : normal;')
          .replace('#include <begin_vertex>', 'vec3 transformed = crowdSeatTurn < 3.0 ? crowdSeatPosition : position;');
      }
    },
  });
}

const SEATED_HUMAN_SOURCE = 'stageforge-human-v2:seated' as const;
type CrowdSourceKey = CrowdModelId | typeof SEATED_HUMAN_SOURCE;
type DirectHumanPose = 'ordinary' | 'supported' | 'mixed';

function crowdSourceGeometry(key: CrowdSourceKey, tier: CrowdRenderTier, material: THREE.MeshStandardMaterial) {
  const geometry = key === SEATED_HUMAN_SOURCE ? makeSeatedOriginalHumanGeometry()
    : key === 'stageforge-human-v1' ? crowdGeometry() : originalCrowdGeometry(key);
  try {
    const supported = key === SEATED_HUMAN_SOURCE;
    validateCrowdGeometryAdmission(supported ? 'stageforge-human-v2' : key, tier, geometry, material, supported);
    return geometry;
  } catch (error) {
    geometry.dispose();
    throw error;
  }
}

function buildDirectCrowdGeometry(modelId: CrowdModelId, pose: DirectHumanPose, tier: CrowdRenderTier, material: THREE.MeshStandardMaterial) {
  if (pose === 'supported') return crowdSourceGeometry(SEATED_HUMAN_SOURCE, tier, material);
  const ordinary = crowdSourceGeometry(modelId, tier, material);
  if (pose === 'ordinary') return ordinary;
  try {
    const seated = crowdSourceGeometry(SEATED_HUMAN_SOURCE, tier, material);
    try {
      return makeMixedHumanGeometry(ordinary, seated);
    } finally {
      seated.dispose();
    }
  } finally {
    ordinary.dispose();
  }
}

function buildPackedOriginalCrowd(
  modelIds: readonly CrowdModelId[],
  keys: ReadonlySet<CrowdSourceKey>,
  trianglesPerInstance: number,
  tier: CrowdRenderTier,
  material: THREE.MeshStandardMaterial,
) {
  // Retain each model's original slot. A second pose of the same human is appended.
  const ordered: CrowdSourceKey[] = modelIds.map(id => keys.has(id) ? id : SEATED_HUMAN_SOURCE);
  if (keys.has('stageforge-human-v2') && keys.has(SEATED_HUMAN_SOURCE)) ordered.push(SEATED_HUMAN_SOURCE);
  const sources = new Map<CrowdSourceKey, THREE.BufferGeometry>();
  try {
    for (const key of ordered) sources.set(key, crowdSourceGeometry(key, tier, material));
    return packCrowdGeometry(sources, trianglesPerInstance);
  } finally {
    sources.forEach(geometry => geometry.dispose());
  }
}

function applySeatFacing(
  material: THREE.MeshStandardMaterial,
  geometry: THREE.BufferGeometry,
  turns: Float32Array,
  source: 'direct' | 'mixed' | 'packed',
) {
  geometry.setAttribute('crowdSeatTurn', new THREE.InstancedBufferAttribute(turns, 1));
  const localY = source === 'packed' ? 'packedPosition.y'
    : source === 'mixed' ? '(crowdSeatTurn < 3.0 ? crowdSeatPosition.y : position.y)' : 'position.y';
  registerShaderHook(material, {
    id: 'crowd-seat-facing',
    cacheKey: `|seated-human-facing-${source}-v1`,
    order: 30,
    patch: (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `
#include <common>
attribute float crowdSeatTurn;
vec3 crowdSeatFacing(vec3 value, float localY) {
  if (crowdSeatTurn >= 3.0 || localY <= ${seatedHumanSupport.headJointY.toFixed(2)}) return value;
  float c = cos(crowdSeatTurn), s = sin(crowdSeatTurn);
  value.xz = mat2(c, -s, s, c) * value.xz;
  return value;
}`)
        .replace('#include <defaultnormal_vertex>', `
objectNormal = crowdSeatFacing(objectNormal, ${localY});
#include <defaultnormal_vertex>`)
        .replace('#include <morphtarget_vertex>', `
transformed = crowdSeatFacing(transformed, transformed.y);
#include <morphtarget_vertex>`);
    },
  });
}

function supportedHeadTurn(rotY: number) {
  const angle = THREE.MathUtils.euclideanModulo(rotY, 2 * Math.PI) - Math.PI;
  return THREE.MathUtils.clamp(Math.abs(angle + Math.PI) < 1e-8 ? Math.PI : angle, -Math.PI / 6, Math.PI / 6);
}

export interface CrowdBaseTransform {
  x: number;
  y: number;
  z: number;
  scaleY: number;
  phase: number;
  rotY: number;
  placementId?: string;
  phone?: boolean;
  embeddedPhone?: true;
  concertTemplate?: true;
  legacyPhoneEligible?: true;
  packedNonPhone?: true;
  detailedVariant?: string;
  modelId?: CrowdModelId;
  pose?: CrowdPose;
  pivot?: readonly [number, number, number];
  generatorVersion?: 1 | 2;
  supportedHumanSeat?: true;
}

export interface CrowdRenderBatch {
  modelId: CrowdModelId;
  modelIds: CrowdModelId[];
  packed: boolean;
  concertTemplate?: boolean;
  batchIndex: number;
  mesh: THREE.InstancedMesh;
  phonesMesh: THREE.InstancedMesh | null;
  transforms: CrowdBaseTransform[];
  placementIds: string[];
}

export interface CrowdPlacementBinding {
  placementId: string;
  modelId: CrowdModelId;
  batchIndex: number;
  instanceIndex: number;
  pose: CrowdPose;
  phase: number;
}

export interface CrowdGeometryAdmission {
  modelId: CrowdModelId;
  tier: CrowdRenderTier;
  trianglesPerInstance: number;
  materialSlots: number;
  materialTextures: number;
  morphTextures: number;
  floorMinY: number;
  standingHeightM: number;
  seatedHeightM: number;
}

export interface CrowdAccessoryAdmission {
  maxHeightM: number;
  maxRadiusM: number;
}

const CROWD_ORIGIN_PIVOT = Object.freeze([0, 0, 0] as const);

function materialTextureCount(material: THREE.MeshStandardMaterial) {
  const maps = [
    material.map, material.alphaMap, material.aoMap, material.bumpMap, material.displacementMap,
    material.emissiveMap, material.envMap, material.lightMap, material.metalnessMap, material.normalMap,
    material.roughnessMap,
  ];
  return maps.filter(Boolean).length;
}

/** Compare renderer facts with the authoritative manifest before a batch is admitted. */
export function validateCrowdGeometryAdmission(
  modelId: CrowdModelId,
  tier: CrowdRenderTier,
  geometry: THREE.BufferGeometry,
  material: THREE.MeshStandardMaterial,
  supportedHumanSeat = false,
): CrowdGeometryAdmission {
  if (supportedHumanSeat && modelId !== 'stageforge-human-v2') throw new Error('Unsupported seated crowd source.');
  const index = geometry.getIndex();
  if (!index || index.count % 3 !== 0) throw new Error(`crowd model ${modelId} must use indexed triangle geometry.`);
  const positions = [geometry.getAttribute('position'), ...(geometry.morphAttributes.position ?? [])] as THREE.BufferAttribute[];
  let floorMinY = Infinity;
  let maxY = -Infinity;
  let maxRadius = 0;
  for (const position of positions) {
    for (let i = 0; i < position.count; i++) {
      floorMinY = Math.min(floorMinY, position.getY(i));
      maxY = Math.max(maxY, position.getY(i));
      maxRadius = Math.max(maxRadius, Math.hypot(position.getX(i), position.getZ(i)));
    }
  }
  const actual: CrowdGeometryAdmission = {
    modelId,
    tier,
    trianglesPerInstance: index.count / 3,
    materialSlots: 1,
    materialTextures: materialTextureCount(material),
    morphTextures: (geometry.morphAttributes.position?.length ?? 0) > 0 ? 1 : 0,
    floorMinY,
    standingHeightM: supportedHumanSeat ? maxY : maxY * 1.12,
    seatedHeightM: supportedHumanSeat ? maxY : maxY * 0.74,
  };
  const model = crowdModel(modelId);
  const expectedHeight = supportedHumanSeat ? seatedHumanSupport.height : model.geometryHeightM;
  const expectedRadius = supportedHumanSeat ? seatedHumanSupport.radius : model.geometryRadiusM;
  if (Math.abs(maxY - expectedHeight) > 1e-5) {
    throw new Error(`crowd model ${modelId} geometry height measured ${maxY}, expected ${expectedHeight}.`);
  }
  if (Math.abs(maxRadius - expectedRadius) > 1e-5) {
    throw new Error(`crowd model ${modelId} geometry radius measured ${maxRadius}, expected ${expectedRadius}.`);
  }
  if (supportedHumanSeat && (Math.abs(floorMinY) > 1e-5 || maxRadius > model.poses.seated.clearanceRadiusM)) {
    throw new Error('Seated human source exceeds its chair contact envelope.');
  }
  const budget = model.budgets[tier];
  for (const key of ['trianglesPerInstance', 'materialSlots', 'materialTextures', 'morphTextures'] as const) {
    if (actual[key] !== budget[key]) {
      throw new Error(`crowd model ${modelId} ${tier} ${key} measured ${actual[key]}, expected ${budget[key]}.`);
    }
  }
  if (actual.floorMinY < -0.01) throw new Error(`crowd model ${modelId} extends below its placement pivot.`);
  if (actual.standingHeightM > model.poses.standing.maxHeightM + 1e-6) {
    throw new Error(`crowd model ${modelId} standing geometry exceeds its declared height.`);
  }
  if (actual.seatedHeightM > model.poses.seated.maxHeightM + 1e-6) {
    throw new Error(`crowd model ${modelId} seated geometry exceeds its declared height.`);
  }
  return actual;
}

/** Measure a registered handset after its socket transform, before sharing the owner's matrix. */
export function validateCrowdHandsetAdmission(
  modelId: CrowdModelId,
  geometry: THREE.BufferGeometry,
): CrowdAccessoryAdmission {
  const pose = crowdModel(modelId).poses.standing;
  if (!pose.handset) throw new Error(`crowd model ${modelId} does not declare a handset socket.`);
  const position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!position) throw new Error(`crowd model ${modelId} handset has no position attribute.`);
  let maxHeightM = -Infinity;
  let maxRadiusM = 0;
  for (let index = 0; index < position.count; index++) {
    maxHeightM = Math.max(maxHeightM, position.getY(index));
    maxRadiusM = Math.max(maxRadiusM, Math.hypot(position.getX(index), position.getZ(index)));
  }
  if (maxHeightM > pose.submittedHeightM + 1e-6 || maxRadiusM > pose.submittedRadiusM + 1e-6) {
    throw new Error(`crowd model ${modelId} handset exceeds its submitted bounds.`);
  }
  return { maxHeightM, maxRadiusM };
}

export function setCrowdObjectMatrix(object: THREE.Object3D, transform: CrowdBaseTransform, hop = 0, sway = 0) {
  if (transform.supportedHumanSeat) {
    object.position.set(transform.x, transform.y, transform.z);
    object.scale.set(1, 1, 1);
    object.rotation.set(0, Math.PI, 0);
    object.updateMatrix();
    return;
  }
  const pivot = transform.pivot ?? CROWD_ORIGIN_PIVOT;
  const modelId = transform.modelId ?? 'stageforge-human-v1';
  const pose = transform.pose ?? 'standing';
  const envelopeSafe = transform.generatorVersion === 2;
  const motionScaleY = crowdMotionScaleY(modelId, pose, transform.scaleY, hop, sway, envelopeSafe);
  const motionScaleXZ = crowdMotionScaleXZ(modelId, pose, motionScaleY, sway, envelopeSafe);
  const sin = Math.sin(transform.rotY);
  const cos = Math.cos(transform.rotY);
  const px = pivot[0] * motionScaleXZ;
  const py = pivot[1] * motionScaleY;
  const pz = pivot[2] * motionScaleXZ;
  object.position.set(
    transform.x - (px * cos + pz * sin),
    transform.y + hop - py,
    transform.z - (-px * sin + pz * cos),
  );
  object.scale.set(motionScaleXZ, motionScaleY, motionScaleXZ);
  object.rotation.set(0, transform.rotY, sway);
  object.updateMatrix();
}

/** Interior bounds of a small room, so cameras stay inside its walls and under its ceiling. */
export interface VenueRoom {
  halfWidth: number;
  rearZ: number;
  ceilingY: number;
}

// Large or off-centre designs expand the room envelope. Keep decorative detail bounded.
function detailPositions(start: number, end: number, pitch: number, budget: number) {
  const count = Math.min(budget, Math.max(0, Math.floor((end - start) / pitch) + 1));
  const step = count === budget ? (end - start) / (budget - 1) : pitch;
  return Array.from({ length: count }, (_, i) => start + i * step);
}

/** Velour hung in soft pleats; faces the audience (+Z). */
function pleatedDrape(width: number, height: number, material: THREE.Material, depth = 0.1, tileSizeM = 0) {
  const geometry = scalePlaneUvs(
    new THREE.PlaneGeometry(width, height, THREE.MathUtils.clamp(Math.round(width * 6), 8, 384), 1),
    tileSizeM,
  );
  const folds = geometry.getAttribute('position');
  for (let i = 0; i < folds.count; i++) {
    const x = folds.getX(i);
    folds.setZ(i, Math.cos(x * 5.0 + 0.2 * Math.sin(x * 1.4)) * depth);
  }
  geometry.computeVertexNormals();
  return withExportRole(new THREE.Mesh(geometry, material), 'stage');
}

function theatreSeatLocation(point: { x: number; y: number; z: number }) {
  return `${point.x}/${point.y}/${point.z}`;
}

/**
 * A ~350-seat proscenium house: apron, proscenium arch with gathered house tabs, a fly tower,
 * black legs and borders masking the wings, a cyclorama, an orchestra-pit rail and a raked stalls.
 */
function buildTheatreHouse(
  group: THREE.Group,
  mats: SharedMaterials,
  practicals: THREE.MeshBasicMaterial[],
  houseLamp: THREE.MeshBasicMaterial,
  stageWidth: number,
  stageDepth: number,
  stageHeight: number,
  roofY: number,
  supportedSeats: ReadonlySet<string>,
  mainScreenOn = false,
  hideProceduralShell = false,
  hideProceduralSeating = false,
  pbrMode: 0 | 1 | 2 = 0,
): { room: VenueRoom | null; seats: TheatreSeatAnchor[] } {
  const front = stageDepth / 2;
  const prosZ = front - 1.5; // 1.5 m apron (forestage) in front of the proscenium line
  const openW = Math.max(8, stageWidth - 1.2);
  const openH = 7.6;
  const houseCeiling = 10.5;
  const houseW = Math.max(18, openW + 8);
  const stageHouseW = stageBayWidth('theatre', stageWidth);
  const backZ = -stageDepth / 2 - 1.2;

  const plaster = new THREE.MeshStandardMaterial({ color: 0x2b2627, roughness: 0.92 });
  const velour = new THREE.MeshStandardMaterial({ color: 0x131115, roughness: 0.98 });
  const houseRed = new THREE.MeshStandardMaterial({ color: 0x5e121b, roughness: 0.95 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x6d5734, roughness: 0.55, metalness: 0.35 });
  const cyclorama = new THREE.MeshStandardMaterial({ color: 0xc4c7ce, roughness: 1 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x4b1a21, roughness: 0.9 });
  const tierMat = new THREE.MeshStandardMaterial({ color: 0x241c1e, roughness: 0.95 });

  attachPbrPreset(plaster, 'fp', pbrMode, 'fp', 0xd8cec2);
  attachPbrPreset(trim, 'fg', pbrMode, 'fg', 0xb09464);
  attachPbrPreset(houseRed, 'fr', pbrMode, 'fv', 0xf0dce0);
  attachPbrPreset(velour, 'fd', pbrMode, 'fv', 0x2c2228);
  attachPbrPreset(cyclorama, 'cm', pbrMode, 'sm', 0xe6e8ee);
  attachPbrPreset(seatMat, 'fs', pbrMode);
  attachPbrPreset(tierMat, 'ft', pbrMode, 'fc', 0xc8b8be);

  if (!hideProceduralShell) {
    // Proscenium wall, gilded arch trim, and the fly tower above the house ceiling.
    const sideW = (houseW - openW) / 2;
    for (const s of [-1, 1]) {
      addBox(group, plaster, s * (openW / 2 + sideW / 2), houseCeiling / 2, prosZ, sideW, houseCeiling, 0.8, 3.2);
      addBox(group, trim, s * (openW / 2 + 0.14), openH / 2, prosZ + 0.43, 0.28, openH, 0.08, 1.2);
    }
    addBox(group, plaster, 0, (openH + houseCeiling) / 2, prosZ, openW, houseCeiling - openH, 0.8, 3.2);
    addBox(group, trim, 0, openH + 0.14, prosZ + 0.43, openW + 0.56, 0.28, 0.08, 1.2);
    addBox(group, plaster, 0, (houseCeiling + roofY + 1) / 2, prosZ, stageHouseW, roofY + 1 - houseCeiling, 0.8, 3.2);

    // House tabs flown out and gathered at the sides, under a matching valance.
    for (const s of [-1, 1]) {
      const tab = pleatedDrape(1.4, openH, houseRed, 0.12, 1.4);
      tab.position.set(s * (openW / 2 - 0.7), openH / 2, prosZ - 0.5);
      group.add(tab);
    }
    const valance = pleatedDrape(openW, 1.0, houseRed, 0.06, 1.4);
    valance.position.set(0, openH - 0.5, prosZ - 0.42);
    group.add(valance);

    // Stage house walls and the fly grid the electrics hang from.
    const towerH = roofY + 1;
    for (const s of [-1, 1]) {
      addBox(group, plaster, s * (stageHouseW / 2), towerH / 2, (prosZ + backZ) / 2, 0.6, towerH, prosZ - backZ, 3.2);
    }
    addBox(group, plaster, 0, towerH / 2, backZ, stageHouseW, towerH, 0.6, 3.2);
    for (const z of detailPositions(backZ + 0.6, prosZ - 0.4, 0.6, 128)) {
      addBox(group, mats.darkSteel, 0, roofY, z, stageHouseW - 0.8, 0.1, 0.1);
    }

    // Black legs and borders mask the wings and the flies between the electrics.
    for (const offset of detailPositions(2.2, prosZ + stageDepth / 2 - 1.2, 2.6, 20)) {
      const z = prosZ - offset;
      for (const s of [-1, 1]) {
        const leg = pleatedDrape(1.8, openH + 1.4, velour, 0.08, 1.4);
        leg.position.set(s * (openW / 2 + 0.6), (openH + 1.4) / 2, z);
        group.add(leg);
      }
      const border = pleatedDrape(openW + 3, 1.6, velour, 0.05, 1.4);
      border.position.set(0, openH + 1.2, z - 0.25);
      group.add(border);
    }

    // Cyclorama with a black ground row along its base. When the optional main LED screen is on,
    // recess both behind the deck's upstage edge so FOH and Overhead rays hit the LED wall cleanly.
    const cycZ = mainScreenOn ? backZ + 0.35 : -stageDepth / 2 + 0.45;
    const cyc = withExportRole(
      new THREE.Mesh(scalePlaneUvs(new THREE.PlaneGeometry(openW + 3, 9.5), 2.0), cyclorama),
      'stage',
    );
    cyc.name = 'Cyclorama';
    cyc.userData.venueRole = 'cyclorama';
    cyc.position.set(0, stageHeight + 4.75, cycZ);
    group.add(cyc);
    addBox(group, velour, 0, stageHeight + 0.25, cycZ + 0.6, openW + 3, 0.5, 0.1);
  }

  // Orchestra-pit rail, then a raked stalls split by two aisles into three banks.
  const { rows, pitch, firstRowOffset, rearFloorDepth } = THEATRE_STALLS;
  const firstZ = front + firstRowOffset;
  let seats: TheatreSeatAnchor[] = [];
  if (!hideProceduralSeating) {
    const rail = AUDIENCE_FRONT_RAILS.theatre;
    addBox(group, plaster, 0, rail.height / 2, front + rail.offset, houseW - 2, rail.height, rail.depth, 3.2);
    const rise = 0.17,
      seatW = 0.52;
    const halfUsable = houseW / 2 - 1.3; // side aisles along the walls
    const aisleX = halfUsable * 0.38;
    seats = theatreSeatAnchors({ venue: 'theatre', stageWidth, stageDepth });
    for (let r = 0; r < rows; r++) {
      const y = r * rise,
        z = firstZ + r * pitch;
      if (y > 0) addBox(group, tierMat, 0, y / 2, z, houseW - 0.6, y, pitch, 2.4);
      for (const seat of seats) {
        if (seat.row !== r) continue;
        const x = seat.x;
        const supported = supportedSeats.has(theatreSeatLocation(seat));
        const cushionZ = supported ? z + seatedHumanSupport.cushionCentreFromRowZ : z;
        const cushionDepth = supported ? seatedHumanSupport.cushionDepth : 0.46;
        addBox(group, seatMat, x, y + 0.42, cushionZ, seatW - 0.05, 0.1, cushionDepth);
        addBox(group, seatMat, x, y + 0.72, z + 0.26, seatW - 0.05, 0.6, 0.08);
      }
      for (const s of [-1, 1]) addBox(group, houseLamp, s * aisleX, y + 0.06, z - 0.42, 0.06, 0.03, 0.06);
    }
  }

  const rearZ = firstZ + rows * pitch + rearFloorDepth;
  if (!hideProceduralShell) {
    // House shell: side walls with sconces, rear wall with the control-booth window, ceiling.
    for (const s of [-1, 1]) {
      addBox(group, plaster, s * (houseW / 2), houseCeiling / 2, (prosZ + rearZ) / 2, VENUE_WALL_THICKNESS.theatre, houseCeiling, rearZ - prosZ, 3.2);
      for (const z of detailPositions(prosZ + 3, rearZ - 1.5, 3.5, 12)) {
        addBox(group, houseLamp, s * (houseW / 2 - 0.32), 3.4, z, 0.06, 0.35, 0.22);
      }
      // FOH box-boom pipes on the side walls.
      addBox(group, mats.darkSteel, s * (houseW / 2 - 0.6), 4.2, prosZ + 2.6, 0.06, 5.5, 0.06);
    }
    addBox(group, plaster, 0, houseCeiling / 2, rearZ, houseW, houseCeiling, VENUE_WALL_THICKNESS.theatre, 3.2);
    const boothGlass = new THREE.MeshBasicMaterial({ color: 0x1d3550 });
    practicals.push(boothGlass);
    addBox(group, boothGlass, 0, 4.6, rearZ - 0.32, 4, 0.9, 0.04);
    const ceiling = withExportRole(
      new THREE.Mesh(scalePlaneUvs(new THREE.PlaneGeometry(houseW, rearZ - prosZ), 3.2), plaster),
      'stage',
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, houseCeiling, (prosZ + rearZ) / 2);
    group.add(ceiling);

    // Exit signs stay lit through blackouts.
    const exitSign = new THREE.MeshBasicMaterial({ color: 0x2bd46b });
    for (const s of [-1, 1]) {
      addBox(group, exitSign, s * (houseW / 2 - 1.6), 2.6, rearZ - 0.33, 0.6, 0.22, 0.04);
      addBox(group, exitSign, s * (houseW / 2 - 0.33), 2.6, prosZ + 1.6, 0.04, 0.22, 0.6);
    }
  }

  return { room: hideProceduralShell ? null : { halfWidth: houseW / 2, rearZ, ceilingY: houseCeiling }, seats };
}

/**
 * A ~300-capacity club: black box room under a low soffit with unistrut and ductwork,
 * a back bar along one wall, a front-of-house mix riser and a standing floor.
 */
function buildClubRoom(
  group: THREE.Group,
  mats: SharedMaterials,
  practicals: THREE.MeshBasicMaterial[],
  stageWidth: number,
  stageDepth: number,
  roofY: number,
  hideProceduralShell = false,
  pbrMode: 0 | 1 | 2 = 0,
): { room: VenueRoom | null; floor: { minX: number; maxX: number; minZ: number; maxZ: number } } {
  const front = stageDepth / 2;
  const halfW = stageBayWidth('club', stageWidth) / 2;
  const { floor, columns, columnSize } = clubStandingArea(halfW, front);
  if (hideProceduralShell) return { room: null, floor };
  const backZ = -stageDepth / 2 - 0.9;
  const rearZ = front + 19;
  const wallH = roofY + 0.4;

  const paint = new THREE.MeshStandardMaterial({ color: 0x17181c, roughness: 0.9 });
  const velour = new THREE.MeshStandardMaterial({ color: 0x111014, roughness: 0.98 });
  const galvanised = new THREE.MeshStandardMaterial({ color: 0x5d6168, roughness: 0.45, metalness: 0.6 });
  const barWood = new THREE.MeshStandardMaterial({ color: 0x2e211a, roughness: 0.7 });
  const barTop = new THREE.MeshStandardMaterial({ color: 0x0f0f11, roughness: 0.3 });

  attachPbrPreset(paint, 'cb', pbrMode, 'rb', 0x484b54);
  attachPbrPreset(velour, 'cv', pbrMode, 'fv', 0x28222a);
  attachPbrPreset(barWood, 'cw', pbrMode, 'cw', 0xd4c2b2);
  attachPbrPreset(barTop, 'cs', pbrMode, 'bs', 0x70747c);

  for (const s of [-1, 1]) addBox(group, paint, s * halfW, wallH / 2, (backZ + rearZ) / 2, VENUE_WALL_THICKNESS.club, wallH, rearZ - backZ, 2.4);
  addBox(group, paint, 0, wallH / 2, backZ, 2 * halfW, wallH, VENUE_WALL_THICKNESS.club, 2.4);
  addBox(group, paint, 0, wallH / 2, rearZ, 2 * halfW, wallH, VENUE_WALL_THICKNESS.club, 2.4);
  const soffit = withExportRole(
    new THREE.Mesh(scalePlaneUvs(new THREE.PlaneGeometry(2 * halfW, rearZ - backZ), 2.4), paint),
    'stage',
  );
  soffit.rotation.x = Math.PI / 2;
  soffit.position.set(0, roofY + 0.35, (backZ + rearZ) / 2);
  group.add(soffit);

  // Unistrut grid and two runs of spiral duct under the soffit.
  for (const x of detailPositions(-halfW + 1, halfW - 1, 2, 96)) {
    addBox(group, mats.darkSteel, x, roofY - 0.02, (backZ + rearZ) / 2, 0.04, 0.04, rearZ - backZ - 1);
  }
  for (const z of detailPositions(backZ + 1.5, rearZ - 1, 3, 96)) {
    addBox(group, mats.darkSteel, 0, roofY - 0.06, z, 2 * halfW - 1, 0.04, 0.04);
  }
  for (const s of [-1, 1]) {
    const duct = withExportRole(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, rearZ - backZ - 2, 14, 1), galvanised), 'stage');
    duct.rotation.x = Math.PI / 2;
    duct.position.set(s * (halfW - 1.4), roofY - 0.1, (backZ + rearZ) / 2);
    group.add(duct);
  }

  // Black velour upstage of the deck.
  const drape = pleatedDrape(2 * halfW - 0.8, roofY, velour, 0.1, 1.4);
  drape.position.set(0, roofY / 2, backZ + 0.35);
  group.add(drape);

  // Back bar along the house-right wall: counter with LED lip, backlit shelves, neon.
  const barX = -halfW + 1.35,
    barZ = front + 10;
  addBox(group, barWood, barX, 0.55, barZ, 0.7, 1.1, 8, 1.8);
  addBox(group, barTop, barX, 1.12, barZ, 0.8, 0.05, 8.1, 1.6);
  const barGlow = new THREE.MeshBasicMaterial({ color: 0xff8a3d });
  const bottleGlow = new THREE.MeshBasicMaterial({ color: 0x7fb6c4 });
  practicals.push(barGlow, bottleGlow);
  addBox(group, barGlow, barX + 0.37, 1.0, barZ, 0.03, 0.05, 8);
  for (let level = 0; level < 3; level++) {
    addBox(group, barTop, -halfW + 0.42, 1.3 + level * 0.45, barZ, 0.3, 0.035, 7);
    for (let k = 0; k < 14; k++) {
      addBox(group, bottleGlow, -halfW + 0.42, 1.43 + level * 0.45, barZ - 3.25 + k * 0.5, 0.07, 0.22, 0.07);
    }
  }
  const neon = new THREE.MeshBasicMaterial({ color: 0xff3aa8 });
  const neonX = -halfW + 0.3;
  addBox(group, neon, neonX, 3.5, barZ, 0.03, 0.04, 3.0);
  addBox(group, neon, neonX, 2.7, barZ, 0.03, 0.04, 3.0);
  for (const dz of [-1.5, 1.5]) addBox(group, neon, neonX, 3.1, barZ + dz, 0.03, 0.8, 0.04);

  // Front-of-house mix position on a low riser with a rail.
  const fohZ = front + 13.6;
  addBox(group, paint, 0, 0.2, fohZ + 0.4, 3.2, 0.4, 2.2, 2.4);
  addBox(group, barWood, 0, 0.85, fohZ, 2.2, 0.9, 0.8, 1.8);
  const consoleGlow = new THREE.MeshBasicMaterial({ color: 0x3d7bd9 });
  practicals.push(consoleGlow);
  addBox(group, consoleGlow, 0, 1.31, fohZ, 1.9, 0.02, 0.5);
  addBox(group, mats.darkSteel, 0, 1.2, fohZ - 0.75, 3.2, 0.05, 0.05);

  for (const { x, z } of columns) addBox(group, paint, x, roofY / 2, z, columnSize, roofY, columnSize, 2.4);
  const exitSign = new THREE.MeshBasicMaterial({ color: 0x2bd46b });
  for (const s of [-1, 1]) addBox(group, exitSign, s * (halfW - 1.4), 2.4, rearZ - 0.23, 0.6, 0.22, 0.04);

  return {
    room: { halfWidth: halfW, rearZ, ceilingY: roofY },
    floor,
  };
}

/**
 * Venue architecture (Arena / Warehouse / Festival / Theatre / Club) + Instanced Animated Crowd
 */
export const LEGACY_CROWD_SEED = 249057;

export interface ConcertCrowdTemplateHooks {
  readonly buildConcertTemplateGeometry: () => THREE.BufferGeometry;
  readonly validateConcertTemplateAdmission: (
    geometry: THREE.BufferGeometry,
    sourceModelIds: readonly CrowdModelId[],
    maxScaleY?: number,
  ) => unknown;
  readonly populateConcertTemplateInstanceAttributes: (
    geometry: THREE.BufferGeometry,
    instances: readonly { id: string; phone?: boolean; paletteIndex?: number }[],
    seed?: number,
    ambientPhones?: boolean,
  ) => Uint8Array;
  readonly attachConcertCrowdSurfaceHook?: (
    material: THREE.MeshStandardMaterial,
    phoneGlowUniform?: { value: number },
  ) => void;
}

export const ARENA_SEAT_RISERS = { firstTop: 0.85, rise: 0.86 };

export function buildVenueArchitecture(
  venue: VenueType,
  crowdDensity: number,
  mats: SharedMaterials,
  stageWidth = 22,
  stageDepth = 11,
  stageHeight = 1.8,
  authoredCrowd?: ResolvedCrowdLayout,
  crowdTier: CrowdRenderTier = 'high',
  crowdPresentation: CrowdPresentation = 'library',
  concertTemplateHooks?: ConcertCrowdTemplateHooks | null,
  concertPhoneGlowUniform?: { value: number },
  omitConcertFootprints = false,
  detail?: (tower: boolean) => TrussDetail,
  venueOptions?: { mainScreenOn?: boolean; hideProceduralShell?: boolean; hideProceduralSeating?: boolean },
): {
  group: THREE.Group;
  crowdMesh: THREE.InstancedMesh | null;
  phonesMesh: THREE.InstancedMesh | null;
  crowdBatches: CrowdRenderBatch[];
  placementBindings: CrowdPlacementBinding[];
  resourceAdmission: CrowdResourceAdmission | null;
  practicals: (THREE.MeshBasicMaterial | THREE.PointsMaterial)[];
  crowdBaseTransforms: CrowdBaseTransform[];
  roofY: number;
  room: VenueRoom | null;
  seated: boolean;
} {
  const group = new THREE.Group();
  group.userData.kind = 'venue';
  const roofY = GRID_HEIGHT[venue];
  const practicals: (THREE.MeshBasicMaterial | THREE.PointsMaterial)[] = [];
  let room: VenueRoom | null = null;
  let seats: TheatreSeatAnchor[] | null = null;
  let standingFloor: { minX: number; maxX: number; minZ: number; maxZ: number } | null = null;

  // Vast dark arena / festival floor with subtle specular bounce for stage lights & lasers!
  // Desktop Studio: full 4-map PBR (0); Quest 3S XR: albedo-only budget (1); low-tier phone Studio: skip (2).
  const pbrMode: 0 | 1 | 2 = isXrPage() ? 1 : crowdTier === 'low' ? 2 : crowdPresentation === 'posed' ? 1 : 0;
  const floorMat = new THREE.MeshStandardMaterial({
    color: venue === 'festival' ? 0x292a25 : venue === 'theatre' ? 0x2a2124 : venue === 'club' ? 0x2a2b2e : 0x33363c,
    roughness: venue === 'warehouse' ? 0.46 : venue === 'club' ? 0.32 : venue === 'theatre' ? 0.95 : 0.67,
    metalness: 0.08,
  });
  const floorTileM = venue === 'theatre' || venue === 'club' ? 2.4 : 4.0;
  if (venue === 'theatre') attachPbrPreset(floorMat, 'fc', pbrMode, 'fc', 0xe0d2d6);
  else if (venue === 'club') attachPbrPreset(floorMat, 'cf', pbrMode, 'cw', 0xc8bfb8, 0.82);
  else if (venue === 'festival') attachPbrPreset(floorMat, 'xf', pbrMode, 'ic', 0x9c9e92);
  else attachPbrPreset(floorMat, venue === 'warehouse' ? 'xw' : 'af', pbrMode, 'ic', venue === 'warehouse' ? 0xb0b6be : 0xc2c8d2, venue === 'warehouse' ? 0.85 : 0.95);
  const floor = withExportRole(
    new THREE.Mesh(scalePlaneUvs(new THREE.PlaneGeometry(140, 140), floorTileM), floorMat),
    'stage',
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0;
  group.add(floor);

  const houseLamp = new THREE.MeshBasicMaterial({ color: 0xaa805b });
  practicals.push(houseLamp);
  const supportedPeople = new Set(venue === 'theatre' && authoredCrowd?.generatorVersion === 2
    ? authoredCrowd.placements.filter(person => person.modelId === 'stageforge-human-v2' && person.pose === 'seated')
    : []);
  const sourceKey = (person: ResolvedCrowdPlacement): CrowdSourceKey =>
    supportedPeople.has(person) ? SEATED_HUMAN_SOURCE : person.modelId;
  const mainScreenOn = venueOptions?.mainScreenOn === true;
  const hideProceduralShell = venueOptions?.hideProceduralShell === true;
  const hideProceduralSeating = venueOptions?.hideProceduralSeating === true;
  group.userData.mainScreenOn = mainScreenOn;
  group.userData.hideProceduralShell = hideProceduralShell;
  group.userData.hideProceduralSeating = hideProceduralSeating;
  if (venue === 'theatre') {
    const supportedSeats = new Set(Array.from(supportedPeople, theatreSeatLocation));
    ({ room, seats } = buildTheatreHouse(group, mats, practicals as THREE.MeshBasicMaterial[], houseLamp,
      stageWidth, stageDepth, stageHeight, roofY, supportedSeats, mainScreenOn, hideProceduralShell, hideProceduralSeating, pbrMode));
  } else if (venue === 'club') {
    ({ room, floor: standingFloor } = buildClubRoom(group, mats, practicals as THREE.MeshBasicMaterial[],
      stageWidth, stageDepth, roofY, hideProceduralShell, pbrMode));
  } else if ((venue === 'arena' || venue === 'warehouse') && !hideProceduralShell) {
    const hallW = stageBayWidth(venue, stageWidth);
    const hallD = venue === 'warehouse' ? 46 : 78;

    // Overhead structural roof rigging grid (where the chain hoist motors hang from!)
    const beamMat = mats.darkSteel;
    for (let z = -12; z <= 18; z += 5) {
      const crossBeam = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(hallW, 0.42, 0.42), beamMat), 'stage');
      crossBeam.position.set(0, roofY, z);
      group.add(crossBeam);
    }
    for (let x = -hallW / 2 + 4; x <= hallW / 2 - 4; x += 6) {
      const longBeam = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.36, 36), beamMat), 'stage');
      longBeam.position.set(x, roofY + 0.35, 3);
      group.add(longBeam);
    }

    // Dark ceiling shell
    const ceilingMat = new THREE.MeshStandardMaterial({ color: 0x242831, roughness: 0.9 });
    attachPbrPreset(ceilingMat, 'ac', pbrMode, 'ic', 0x848b98);
    const ceiling = withExportRole(new THREE.Mesh(
      scalePlaneUvs(new THREE.PlaneGeometry(hallW + 6, hallD), 4.0),
      ceilingMat,
    ), 'stage');
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, roofY + 1.2, 12);
    group.add(ceiling);

    // Side structural columns & dark walls
    const wallTileM = venue === 'warehouse' ? 2.6 : 3.8;
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x242932, roughness: 0.87 });
    if (venue === 'warehouse') attachPbrPreset(wallMat, 'wb', pbrMode, 'rb', 0x8c8d92);
    else attachPbrPreset(wallMat, 'aw', pbrMode, 'ic', 0x9ea6b4);
    const seatMat = new THREE.MeshStandardMaterial({ name: 'Arena seats', color: 0x36404c, roughness: 0.85 });
    const warehouseGlass = new THREE.MeshBasicMaterial({ color: 0x182b39 });
    practicals.push(warehouseGlass);
    for (const side of [-1, 1]) {
      const wall = withExportRole(
        new THREE.Mesh(scaleBoxUvs(new THREE.BoxGeometry(VENUE_WALL_THICKNESS[venue], roofY + 2, hallD), wallTileM), wallMat),
        'stage',
      );
      wall.position.set(side * (hallW / 2), (roofY + 2) / 2, 12);
      group.add(wall);

      for (let z = -14; z <= 38; z += 7.5) {
        if (Math.abs(z - 12) >= hallD / 2) continue;
        const col = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(0.75, roofY + 1, 0.75), mats.darkSteel), 'stage');
        col.position.set(side * (hallW / 2 - 0.5), roofY / 2, z);
        group.add(col);
        if (venue === 'warehouse') {
          const x = side * (hallW / 2 - 0.35);
          for (let pane = 0; pane < 5; pane++) {
            addBox(group, warehouseGlass, x, roofY * 0.68, z + (pane - 2) * 1.05, 0.05, 1.2, 0.96);
          }
          addBox(group, wallMat, x - side * 0.05, roofY * 0.68, z, 0.07, 0.07, 5.2, wallTileM);
        }
      }

      // Arena tiered side bleachers in the shadows
      if (venue === 'arena' && !hideProceduralSeating) {
        for (let tier = 0; tier < 5; tier++) {
          const edgeX = side * (hallW / 2 - 1.5 - (4 - tier) * 1.4);
          const top = ARENA_SEAT_RISERS.firstTop + tier * ARENA_SEAT_RISERS.rise;
          addBox(group, wallMat, edgeX, top / 2, 22, 1.46, top, 44, wallTileM);
          // Step lights follow the risers in the clear aisles between seat banks.
          for (let bank = 0; bank < 4; bank++) {
            const z = 5.5 + bank * 11;
            addBox(group, seatMat, edgeX, top + 0.25, z, 0.58, 0.14, 9.55);
            addBox(group, seatMat, edgeX + side * 0.26, top + 0.44, z, 0.10, 0.4, 9.55);
            // Keep the emitting face close to the original marker's area in dark cues.
            addBox(group, houseLamp, edgeX - side * 0.74, top - 0.14, z - 5.15, 0.03, 0.035, 0.42);
          }
          if (tier === 4) {
            addBox(group, mats.darkSteel, edgeX + side * 0.68, top + 1.06, 22, 0.05, 0.05, 44);
            for (let z = 0; z <= 44; z += 2.75) {
              addBox(group, mats.darkSteel, edgeX + side * 0.68, top + 0.52, z, 0.045, 1.05, 0.045);
            }
          }
        }
      }
    }

    // Back arena wall behind stage & far rear FOH wall
    const backStageWall = withExportRole(
      new THREE.Mesh(scaleBoxUvs(new THREE.BoxGeometry(hallW, roofY + 2, 0.6), wallTileM), wallMat),
      'stage',
    );
    backStageWall.position.set(0, (roofY + 2) / 2, -16);
    group.add(backStageWall);
    // Pleated velour behind the show catches spill across the folds as the desk changes color.
    const curtainGeo = scalePlaneUvs(new THREE.PlaneGeometry(hallW - 3.0, roofY - 1.0, Math.round(hallW * 6), 1), 1.6);
    const folds = curtainGeo.getAttribute('position');
    for (let i = 0; i < folds.count; i++) {
      const x = folds.getX(i);
      folds.setZ(i, Math.cos(x * 5.0 + 0.2 * Math.sin(x * 1.4)) * 0.14);
    }
    curtainGeo.computeVertexNormals();
    const drapeMat = new THREE.MeshStandardMaterial({
      name: 'Pleated curtain', color: 0x302b32, roughness: 0.97,
    });
    attachPbrPreset(drapeMat, 'ad', pbrMode);
    const drape = withExportRole(new THREE.Mesh(curtainGeo, drapeMat), 'stage');
    drape.position.set(0, (roofY - 1.0) / 2, -14.9);
    group.add(drape);
  } else {
    // Outdoor Festival Mega-Structure: giant truss goalposts + open night sky!
    const towerX = stageBayWidth('festival', stageWidth) / 2;
    const rearZ = -stageDepth / 2;
    const frontZ = stageDepth / 2 - 0.4;
    const centerZ = (frontZ + rearZ) / 2;
    const canopyDepth = frontZ - rearZ + 0.9;
    const festivalTruss = (width: number, tower: boolean) => {
      const truss = buildTrussGeometry('box', width, mats, [], undefined, undefined, undefined,
        detail?.(tower), detail ? 1.7 : 1).group;
      if (!detail) truss.scale.set(1, 1.7, 1.7);
      return truss;
    };
    for (const sx of [-towerX, towerX]) {
      for (const sz of [rearZ, frontZ]) {
        const tower = festivalTruss(roofY, true);
        tower.rotation.z = Math.PI / 2;
        tower.position.set(sx, roofY / 2, sz);
        group.add(tower);
      }
      const sideRoof = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, canopyDepth), mats.darkSteel), 'stage');
      sideRoof.position.set(sx, roofY, centerZ);
      group.add(sideRoof);
    }
    for (const sz of [rearZ, centerZ, frontZ]) {
      const span = festivalTruss(2 * towerX, false);
      span.position.set(0, roofY, sz);
      group.add(span);
    }
    const canopy = withExportRole(new THREE.Mesh(new THREE.PlaneGeometry(2 * towerX + 1, canopyDepth),
      new THREE.MeshStandardMaterial({ color: 0x333945, roughness: 0.88 })), 'stage');
    canopy.rotation.x = Math.PI / 2;
    canopy.position.set(0, roofY + 0.54, centerZ);
    group.add(canopy);
    // Starry festival night sky points
    const starPositions: number[] = [];
    const random = mulberry32(0x57a25);
    for (let i = 0; i < 650; i++) {
      const theta = random() * Math.PI * 2;
      const phi = random() * Math.PI * 0.44;
      const r = 95;
      starPositions.push(
        r * Math.sin(phi) * Math.cos(theta),
        r * Math.cos(phi) + 6,
        r * Math.sin(phi) * Math.sin(theta)
      );
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
    const stars = withExportRole(new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ color: 0xbcd4ff, size: 0.35, transparent: true, opacity: 0.55 })
    ), 'preview');
    group.add(stars);
    practicals.push(stars.material);
  }

  // Front-of-stage crowd barricade fence (concert venues; theatres and clubs have none)
  const barricadeLen = stageWidth + (venue === 'warehouse' ? 2 : 6);
  const rail = AUDIENCE_FRONT_RAILS.concert;
  const barricadeZ = stageDepth / 2 + rail.offset;
  if (!room && venue !== 'theatre' && venue !== 'club') {
    const barTop = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(barricadeLen, 0.1, 0.14), mats.darkSteel), 'stage');
    barTop.position.set(0, rail.height, barricadeZ);
    group.add(barTop);
    const postGaps = Math.min(MAX_BARRICADE_BAYS, Math.floor(barricadeLen / 2.2));
    const postSpacing = Math.max(2.2, barricadeLen / MAX_BARRICADE_BAYS);
    for (let i = 0; i <= postGaps; i++) {
      const x = -barricadeLen / 2 + i * postSpacing;
      const post = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(0.08, rail.height, rail.depth), mats.darkSteel), 'stage');
      post.position.set(x, rail.height / 2, barricadeZ);
      group.add(post);
    }
  }

  batchHardware(group);

  // Instanced crowd: the absent-authored branch below is the frozen legacy allocation path.
  const density = THREE.MathUtils.clamp(crowdDensity, 0, 1);
  const authoredPlacements = authoredCrowd ? [...authoredCrowd.placements] : null;
  const authoredGeneratorVersion = authoredCrowd?.generatorVersion ?? 1;
  const footprintRadiusM = 0.42;
  const maxCrowd = authoredPlacements?.length ?? Math.floor((seats ? seats.length : standingFloor ? 300 : 680) * density);
  let crowdMesh: THREE.InstancedMesh | null = null;
  let phonesMesh: THREE.InstancedMesh | null = null;
  const crowdBaseTransforms: CrowdBaseTransform[] = [];
  const crowdBatches: CrowdRenderBatch[] = [];
  const placementBindings: CrowdPlacementBinding[] = [];
  let resourceAdmission: CrowdResourceAdmission | null = null;

  if (maxCrowd > 0 && !authoredPlacements) {
    const personGeo = crowdGeometry();
    const personMat = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.90, metalness: 0.02,
    });
    crowdMesh = withExportRole(new THREE.InstancedMesh(personGeo, personMat, maxCrowd), 'audience');
    crowdMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const personTransform = new THREE.Mesh(personGeo, personMat);
    const colors = [0x5c6579, 0x5e5156, 0x87939e, 0x858079, 0x666e62, 0x755d64, 0x688491];
    const phoneCount = seats ? 0 : Math.floor(maxCrowd * 0.09);
    // A feathered contact patch anchors feet to the floor even without shadow maps.
    const footprint = new THREE.CircleGeometry(1, 10);
    if ((footprint.getIndex()?.count ?? 0) / 3 !== CROWD_FOOTPRINT_TRIANGLES) {
      throw new Error('crowd footprint geometry no longer matches resource admission.');
    }
    footprint.rotateX(-Math.PI / 2).scale(footprintRadiusM, 1, 0.32).translate(0, 0.012, 0);
    const opacity = new Float32Array(footprint.attributes.position.count * 4);
    opacity[3] = 0.68;
    footprint.setAttribute('color', new THREE.BufferAttribute(opacity, 4));
    const shadowMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
    const footprints = withExportRole(new THREE.InstancedMesh(footprint, shadowMat, maxCrowd), 'audience');
    footprints.name = 'Crowd footprints';
    let seed = LEGACY_CROWD_SEED;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    // A theatre fills a random selection of its seats; density is the house's occupancy.
    const seatOrder = seats ? seats.map((_, i) => i) : [];
    for (let i = seatOrder.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [seatOrder[i], seatOrder[j]] = [seatOrder[j], seatOrder[i]];
    }

    for (let i = 0; i < maxCrowd; i++) {
      let x: number,
        y = 0,
        z: number;
      if (seats) {
        ({ x, y, z } = seats[seatOrder[i]]);
      } else {
        // Scatter into distinct floor spaces. Increasing density fills gaps in the same crowd.
        const cell = (i * 229) % 713;
        const row = (Math.floor(cell / 31) + 0.18 + random() * 0.64) / 23;
        const column = (cell % 31 + 0.22 + random() * 0.56) / 31;
        if (standingFloor) {
          z = standingFloor.minZ + row * (standingFloor.maxZ - standingFloor.minZ);
          x = standingFloor.minX + column * (standingFloor.maxX - standingFloor.minX);
        } else {
          z = barricadeZ + 0.6 + row * (15 + 8 * row);
          const maxX = venue === 'warehouse' ? 9.2 + 2 * row : 14.0 + 4 * row;
          x = (column * 2 - 1) * maxX;
        }
      }
      // Seated figures are scaled so heads sit at seated eye height above the cushion.
      const scaleY = seats ? 0.68 + random() * 0.06 : 0.88 + random() * 0.24;
      const phase = random() * Math.PI * 2;
      const rotY = (seats ? Math.atan2(-x * 0.3, -z) : Math.atan2(-x, -z)) + (random() - 0.5) * (seats ? 0.12 : 0.45);
      const pose = seats ? 0 : random();
      const hasPhone = i < phoneCount;
      personTransform.morphTargetInfluences![0] = hasPhone || (pose > 0.64 && pose < 0.85) ? 1 : 0;
      personTransform.morphTargetInfluences![1] = !hasPhone && pose >= 0.85 ? 1 : 0;
      crowdMesh.setMorphAt(i, personTransform);
      crowdMesh.setColorAt(i, new THREE.Color(colors[Math.floor(random() * colors.length)]));

      const placementId = `legacy-${i}`;
      const modelId = 'stageforge-human-v1';
      const crowdPose = seats ? 'seated' : 'standing';
      crowdBaseTransforms.push({ x, y, z, scaleY, phase, rotY, placementId, modelId, pose: crowdPose, phone: hasPhone });
      placementBindings.push({ placementId, modelId, pose: crowdPose, batchIndex: 0, instanceIndex: i, phase });
      personTransform.position.set(x, y, z);
      personTransform.scale.set(1, scaleY, 1);
      personTransform.rotation.set(0, rotY, 0);
      personTransform.updateMatrix();
      crowdMesh.setMatrixAt(i, personTransform.matrix);
      footprints.setMatrixAt(i, personTransform.matrix);
    }
    crowdMesh.morphTexture!.needsUpdate = true;
    crowdMesh.instanceMatrix.needsUpdate = true;
    group.add(footprints, crowdMesh);

    // Recording phones share their owner's animated matrix; only the first rows of
    // the buffer are drawn, with owners already scattered throughout the room.
    if (phoneCount > 0) {
      const screen = new THREE.PlaneGeometry(0.073, 0.13);
      if ((screen.getIndex()?.count ?? 0) / 3 !== CROWD_HANDSET_TRIANGLES) {
        throw new Error('crowd handset geometry no longer matches resource admission.');
      }
      screen.rotateY(Math.PI).translate(0.37, 1.90, 0.145);
      const screenMat = new THREE.MeshBasicMaterial({ color: 0x94a9c6 });
      practicals.push(screenMat);
      phonesMesh = withExportRole(new THREE.InstancedMesh(screen, screenMat, phoneCount), 'audience');
      phonesMesh.instanceMatrix = crowdMesh.instanceMatrix;
      group.add(phonesMesh);
    }
    crowdBatches.push({
      modelId: 'stageforge-human-v1', modelIds: ['stageforge-human-v1'], packed: false, batchIndex: 0, mesh: crowdMesh, phonesMesh,
      transforms: crowdBaseTransforms, placementIds: placementBindings.map(binding => binding.placementId),
    });
  } else if (maxCrowd > 0 && authoredPlacements) {
    const effectivePresentation = concertTemplateHooks ? crowdPresentation : 'library';
    resourceAdmission = crowdResourceAdmission(authoredPlacements, crowdTier, undefined, effectivePresentation);
    if (!resourceAdmission.admitted) {
      throw new Error(`Authored crowd exceeds Arena XR headroom: ${JSON.stringify(resourceAdmission.arenaDelta)}.`);
    }
    const colors = [0x5c6579, 0x5e5156, 0x87939e, 0x858079, 0x666e62, 0x755d64, 0x688491];
    if (!omitConcertFootprints) {
      const footprint = new THREE.CircleGeometry(1, 10);
      if ((footprint.getIndex()?.count ?? 0) / 3 !== CROWD_FOOTPRINT_TRIANGLES) {
        throw new Error('crowd footprint geometry no longer matches resource admission.');
      }
      footprint.rotateX(-Math.PI / 2).scale(footprintRadiusM, 1, 0.32).translate(0, 0.012, 0);
      const opacity = new Float32Array(footprint.attributes.position.count * 4);
      opacity[3] = 0.68;
      footprint.setAttribute('color', new THREE.BufferAttribute(opacity, 4));
      const shadowMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
      const footprints = withExportRole(new THREE.InstancedMesh(footprint, shadowMat, maxCrowd), 'audience');
      footprints.name = 'Crowd footprints';
      const footprintDummy = new THREE.Object3D();
      for (const [index, person] of [...authoredPlacements].sort((a, b) => a.id.localeCompare(b.id)).entries()) {
        const transform: CrowdBaseTransform = {
          x: person.x, y: person.y, z: person.z, scaleY: person.scaleY, phase: person.phase, rotY: person.rotY,
          placementId: person.id, modelId: person.modelId, pose: person.pose,
          pivot: crowdModel(person.modelId).poses[person.pose].pivot,
          generatorVersion: authoredGeneratorVersion,
        };
        setCrowdObjectMatrix(footprintDummy, transform);
        if (supportedPeople.has(person)) {
          // The existing patch sits beneath both shoes in the theatre chair frame.
          footprintDummy.position.set(person.x, person.y, person.z - 0.149);
          footprintDummy.rotation.set(0, Math.PI, 0);
          footprintDummy.scale.set(0.110 / footprintRadiusM, 1, 0.053 / 0.32);
          footprintDummy.updateMatrix();
        } else if (authoredGeneratorVersion === 2) {
          // Keep this static patch centred on its seat or floor anchor even when the
          // figure has a nonzero pivot or the patch is wider than the figure.
          const clearanceM = crowdModel(person.modelId).poses[person.pose].clearanceRadiusM;
          const scaleXZ = Math.min(footprintDummy.scale.x, clearanceM / footprintRadiusM);
          footprintDummy.position.set(person.x, person.y, person.z);
          footprintDummy.scale.set(scaleXZ, footprintDummy.scale.y, scaleXZ);
          footprintDummy.updateMatrix();
        }
        footprints.setMatrixAt(index, footprintDummy.matrix);
      }
      footprints.instanceMatrix.needsUpdate = true;
      group.add(footprints);
    }

    const figurePlans = planCrowdFigureBatches(authoredPlacements, crowdTier, effectivePresentation);
    for (const [batchIndex, plan] of figurePlans.entries()) {
      const { modelIds, placements } = plan;
      const modelId = modelIds[0];
      const model = crowdModel(modelId);
      placements.sort((a, b) => Number(b.phone) - Number(a.phone) || a.id.localeCompare(b.id));
      const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.90, metalness: 0.02 });
      const sourceKeys = new Set(placements.map(sourceKey));
      const hasSupportedSeat = sourceKeys.has(SEATED_HUMAN_SOURCE);
      const directPose = !hasSupportedSeat ? 'ordinary' : sourceKeys.size === 1 ? 'supported' : 'mixed';
      const isConcertBatch = Boolean(plan.concertTemplate && concertTemplateHooks);
      const packed = !isConcertBatch && plan.packed
        ? buildPackedOriginalCrowd(modelIds, sourceKeys, plan.trianglesPerInstance, crowdTier, material) : null;
      let concertArchetypeCodes: Uint8Array | null = null;
      let geometry: THREE.BufferGeometry;
      if (isConcertBatch && concertTemplateHooks) {
        const maxScaleY = placements.reduce((m, p) => Math.max(m, p.scaleY), 1.12);
        geometry = concertTemplateHooks.buildConcertTemplateGeometry();
        concertTemplateHooks.validateConcertTemplateAdmission(geometry, modelIds, maxScaleY);
        concertArchetypeCodes = concertTemplateHooks.populateConcertTemplateInstanceAttributes(
          geometry,
          placements,
          LEGACY_CROWD_SEED,
          effectivePresentation === 'concert',
        );
        material.defines = { ...(material.defines ?? {}), CROWD_CONCERT_TEMPLATE: 1 };
        concertTemplateHooks.attachConcertCrowdSurfaceHook?.(material, concertPhoneGlowUniform);
      } else {
        geometry = packed?.geometry ?? buildDirectCrowdGeometry(modelId, directPose, crowdTier, material);
      }
      const mixedDirect = !isConcertBatch && !packed && directPose === 'mixed';
      const useVertexPalette = isConcertBatch || plan.packed || model.geometryKey === 'original-human-v2' || model.geometryKey === 'original-fox-v1';
      if (packed) {
        const slots = Float32Array.from(placements, person => packed.slots.get(sourceKey(person))!);
        geometry.setAttribute('crowdGeometrySlot', new THREE.InstancedBufferAttribute(slots, 1));
        setCrowdTintAttributes(geometry, placements);
        setPackedCrowdMaterial(material, packed.vertexTexture);
      } else if (!isConcertBatch && model.geometryKey === 'original-human-v2') {
        applyOriginalHumanColors(geometry, material, placements, mixedDirect);
      }
      if (!isConcertBatch && hasSupportedSeat) {
        const turns = Float32Array.from(placements, person => supportedPeople.has(person) ? supportedHeadTurn(person.rotY) : 4);
        applySeatFacing(material, geometry, turns, packed ? 'packed' : mixedDirect ? 'mixed' : 'direct');
      }
      const mesh = withExportRole(new THREE.InstancedMesh(geometry, material, placements.length), 'audience');
      if (packed) mesh.addEventListener('dispose', () => packed.vertexTexture.dispose());
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const personTransform = new THREE.Mesh(geometry, material);
      const transforms: CrowdBaseTransform[] = [];
      const posedBounds = isConcertBatch || packed || hasSupportedSeat ? new THREE.Box3() : null;
      const boundCorner = new THREE.Vector3();
      for (const [instanceIndex, person] of placements.entries()) {
        const pose = crowdModel(person.modelId).poses[person.pose];
        const hasEmbeddedPhone = Boolean(concertArchetypeCodes && concertArchetypeCodes[instanceIndex] === 3);
        const transform: CrowdBaseTransform = {
          x: person.x, y: person.y, z: person.z, scaleY: person.scaleY, phase: person.phase, rotY: person.rotY,
          placementId: person.id, modelId: person.modelId, pose: person.pose, phone: person.phone,
          ...(isConcertBatch ? { concertTemplate: true as const } : {}),
          ...(isConcertBatch && effectivePresentation === 'posed' && !hasEmbeddedPhone
            ? { legacyPhoneEligible: true as const } : {}),
          ...(hasEmbeddedPhone ? { embeddedPhone: true as const } : {}),
          ...(packed && !isConcertBatch ? { packedNonPhone: true as const } : {}),
          ...(person.detailedVariant ? { detailedVariant: person.detailedVariant } : {}),
          pivot: pose.pivot,
          generatorVersion: authoredGeneratorVersion,
          ...(supportedPeople.has(person) ? { supportedHumanSeat: true as const } : {}),
        };
        transforms.push(transform);
        crowdBaseTransforms.push(transform);
        placementBindings.push({
          placementId: person.id, modelId: person.modelId, batchIndex, instanceIndex, pose: person.pose, phase: person.phase,
        });
        if (!isConcertBatch && plan.morphTextures) {
          personTransform.morphTargetInfluences![0] = person.phone || (person.gesture > 0.64 && person.gesture < 0.85) ? 1 : 0;
          personTransform.morphTargetInfluences![1] = !person.phone && person.gesture >= 0.85 ? 1 : 0;
          mesh.setMorphAt(instanceIndex, personTransform);
        }
        if (!useVertexPalette) mesh.setColorAt(instanceIndex, new THREE.Color(colors[person.paletteIndex]));
        setCrowdObjectMatrix(personTransform, transform);
        mesh.setMatrixAt(instanceIndex, personTransform.matrix);
        if (posedBounds) {
          // Three cannot infer the alternate or texture-backed vertices from its base position attribute.
          const radius = pose.clearanceRadiusM;
          posedBounds.expandByPoint(boundCorner.set(person.x - radius, person.y - radius, person.z - radius));
          posedBounds.expandByPoint(boundCorner.set(person.x + radius, person.y + pose.maxHeightM, person.z + radius));
        }
      }
      if (posedBounds) {
        mesh.boundingBox = posedBounds;
        mesh.boundingSphere = posedBounds.getBoundingSphere(new THREE.Sphere());
      }
      if (!isConcertBatch && plan.morphTextures) {
        if (!mesh.morphTexture) throw new Error(`crowd model ${modelId} did not allocate its declared morph texture.`);
        mesh.morphTexture.needsUpdate = true;
      } else if (mesh.morphTexture) {
        throw new Error(`crowd model ${modelId} allocated an undeclared morph texture.`);
      }
      mesh.instanceMatrix.needsUpdate = true;
      group.add(mesh);

      const phoneCount = isConcertBatch ? 0 : placements.filter(person => person.phone).length;
      let modelPhones: THREE.InstancedMesh | null = null;
      if (phoneCount > 0) {
        const socket = model.poses.standing.handset;
        if (!socket) throw new Error(`crowd model ${modelId} has phone owners without a handset socket.`);
        const screen = new THREE.PlaneGeometry(0.073, 0.13);
        if ((screen.getIndex()?.count ?? 0) / 3 !== CROWD_HANDSET_TRIANGLES) {
          throw new Error('crowd handset geometry no longer matches resource admission.');
        }
        screen.applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(...socket.rotation)));
        screen.translate(...socket.translation);
        validateCrowdHandsetAdmission(modelId, screen);
        const screenMat = new THREE.MeshBasicMaterial({ color: 0x94a9c6 });
        practicals.push(screenMat);
        modelPhones = withExportRole(new THREE.InstancedMesh(screen, screenMat, phoneCount), 'audience');
        modelPhones.instanceMatrix = mesh.instanceMatrix;
        group.add(modelPhones);
      }
      crowdBatches.push({
        modelId, modelIds, packed: Boolean(packed), concertTemplate: isConcertBatch, batchIndex, mesh, phonesMesh: modelPhones, transforms,
        placementIds: placements.map(person => person.id),
      });
    }
    const compatibilityBatch = crowdBatches.find(batch => batch.modelId === 'stageforge-human-v1') ?? crowdBatches[0];
    crowdMesh = compatibilityBatch?.mesh ?? null;
    phonesMesh = crowdBatches.find(batch => batch.phonesMesh)?.phonesMesh ?? null;
  }

  // Enable Three.js built-in dithering on FogExp2-affected opaque venue/stage materials to eliminate 8-bit banding.
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const mat = object.material;
    if (mat instanceof THREE.MeshStandardMaterial && !mat.transparent && mat.fog !== false) {
      mat.dithering = true;
    }
  });

  return {
    group, practicals, crowdMesh, phonesMesh, crowdBatches, placementBindings, resourceAdmission,
    crowdBaseTransforms, roofY, room, seated: Boolean(seats?.length),
  };
}
