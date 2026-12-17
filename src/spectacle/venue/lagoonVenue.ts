import * as THREE from 'three';
import type { AssetBundleReference } from '../../data/bundleAssets';
import { withExportRole } from '../../engine/exportRole';
import type { SpectacleDocument, SpectacleEnvironment } from '../../types/spectacleTypes';
import { clamp01, clampRange, hash01 } from '../core/spectacleMath';
import type {
  SpectacleCost,
  SpectacleFlashRequest,
  SpectacleFrame,
  SpectacleSubsystem,
  SpectacleXrLevel,
} from '../core/spectacleTypes';

/**
 * Wave F6 lazy Lagoon waterfront venue (`0 B` in `index.html` / `xr-show.html` static startup closures).
 *
 * Pure deterministic outdoor night environment (`FL6`: zero wall clocks, zero `Math.random`, zero `+= dt`;
 * `FL1`: strictly virtual preview; `FL12`: 0 new `THREE.Light`s; `EL8`: 0 new render targets; `FL11`: leaves
 * legacy festival stars untouched while swapping in a seeded 1,800-point night sky and hiding the flat festival
 * ground plane for the lifetime of the Lagoon environment).
 */
export const LAGOON_VENUE_SENTINEL = 'stageforge.spectacle.venue.v1';

export const LAGOON_DEFAULT_WIDTH_M = 180;
export const LAGOON_DEFAULT_DEPTH_M = 120;
export const LAGOON_DEFAULT_WATER_LEVEL_M = -0.2;
export const LAGOON_STAR_COUNT = 1800;
const WATER_SEGMENTS_DESKTOP = 60; // 60 * 60 * 2 = 7,200 tris (<= 8,192 budget)
const WATER_SEGMENTS_XR = 32;      // 32 * 32 * 2 = 2,048 tris
const TREE_COUNT = 96;
const SKYLINE_COUNT = 48;

const WATER_VERT = /* glsl */ `
uniform float uShowSec;
varying vec3 vWorldPos;
varying vec2 vUv;

void main() {
  vUv = uv;
  vec3 pos = position;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  // Gentle deterministic vertical swell (<= 4 cm) purely from authoritative show clock.
  float w1 = sin(wp.x * 0.14 + uShowSec * 1.15) * cos(wp.z * 0.11 - uShowSec * 0.85);
  float w2 = sin((wp.x * 0.27 - wp.z * 0.21) + uShowSec * 1.65);
  wp.y += (w1 * 0.025 + w2 * 0.012);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WATER_FRAG = /* glsl */ `
uniform float uShowSec;
uniform float uGovernorGain;
uniform float uMaster;
uniform vec3 uShimmerColor;
varying vec3 vWorldPos;
varying vec2 vUv;

float waveHeight(vec2 p, float t) {
  float a = sin(p.x * 0.55 + t * 1.45) * cos(p.y * 0.42 - t * 1.10);
  float b = sin(p.x * 1.18 - p.y * 0.93 + t * 2.15) * 0.45;
  float c = cos(p.x * 2.35 + p.y * 1.85 - t * 2.75) * 0.20;
  return a + b + c;
}

void main() {
  vec2 p = vWorldPos.xz;
  float eps = 0.22;
  float h0 = waveHeight(p, uShowSec);
  float hx = waveHeight(p + vec2(eps, 0.0), uShowSec) - h0;
  float hz = waveHeight(p + vec2(0.0, eps), uShowSec) - h0;
  vec3 N = normalize(vec3(-hx * 0.24, 1.0, -hz * 0.24));
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 3.4);

  // Dark night lagoon base + fake night-sky reflection gradient (zero extra render passes).
  vec3 deepWater = vec3(0.008, 0.016, 0.032);
  vec3 skyReflect = vec3(0.028, 0.052, 0.095);
  vec3 baseCol = mix(deepWater, skyReflect, fresnel * 0.85);

  // Analytic reflection glint from the illuminated castle arch & fountain line (governed via FL5).
  vec3 archDir = normalize(vec3(0.0, 22.0, -62.0) - vWorldPos);
  vec3 H1 = normalize(archDir + V);
  float spec1 = pow(clamp(dot(N, H1), 0.0, 1.0), 42.0);
  vec3 stageDir = normalize(vec3(0.0, 10.0, -14.0) - vWorldPos);
  vec3 H2 = normalize(stageDir + V);
  float spec2 = pow(clamp(dot(N, H2), 0.0, 1.0), 26.0);

  // Soft radial falloff toward far shorelines so water blends smoothly into the night horizon.
  // Use strictly ascending GLSL smoothstep edges (edge0 < edge1) for portable WebGL2/D3D11/Metal behavior.
  float edgeFade = smoothstep(0.0, 0.08, vUv.x) * (1.0 - smoothstep(0.92, 1.0, vUv.x))
                 * smoothstep(0.0, 0.08, vUv.y) * (1.0 - smoothstep(0.96, 1.0, vUv.y));
  float activeGain = uGovernorGain * uMaster;
  vec3 shimmer = uShimmerColor * (spec1 * 0.55 + spec2 * 0.35 + fresnel * 0.14) * activeGain;
  vec3 col = (baseCol * uMaster + shimmer) * mix(0.55, 1.0, edgeFade);
  gl_FragColor = vec4(col, 1.0);
}
`;

/** Merge an array of static BufferGeometries into one indexed BufferGeometry and dispose inputs. */
function mergeStaticGeometries(parts: THREE.BufferGeometry[], includeUv = false): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of parts) {
    const pos = g.getAttribute('position');
    totalVerts += pos.count;
    totalIndices += g.index ? g.index.count : pos.count;
  }
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = includeUv ? new Float32Array(totalVerts * 2) : null;
  const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

  let vOff = 0;
  let iOff = 0;
  for (const g of parts) {
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    const uv = includeUv ? g.getAttribute('uv') : undefined;
    for (let i = 0; i < pos.count; i++) {
      const k = (vOff + i) * 3;
      positions[k] = pos.getX(i);
      positions[k + 1] = pos.getY(i);
      positions[k + 2] = pos.getZ(i);
      if (norm) {
        normals[k] = norm.getX(i);
        normals[k + 1] = norm.getY(i);
        normals[k + 2] = norm.getZ(i);
      } else {
        normals[k + 1] = 1;
      }
      if (uvs && uv) {
        const uk = (vOff + i) * 2;
        uvs[uk] = uv.getX(i);
        uvs[uk + 1] = uv.getY(i);
      }
    }
    if (g.index) {
      const idx = g.index;
      for (let i = 0; i < idx.count; i++) indices[iOff++] = idx.getX(i) + vOff;
    } else {
      for (let i = 0; i < pos.count; i++) indices[iOff++] = vOff + i;
    }
    vOff += pos.count;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  return merged;
}

function boxPart(w: number, h: number, d: number, x: number, y: number, z: number, ry = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.getAttribute('uv');
  const tile = 3.5;
  if (uv && uv.count >= 24) {
    const scales: readonly [number, number][] = [
      [d / tile, h / tile], [d / tile, h / tile],
      [w / tile, d / tile], [w / tile, d / tile],
      [w / tile, h / tile], [w / tile, h / tile],
    ];
    for (let f = 0; f < 6; f++) {
      const [su, sv] = scales[f];
      for (let k = 0; k < 4; k++) uv.setXY(f * 4 + k, uv.getX(f * 4 + k) * su, uv.getY(f * 4 + k) * sv);
    }
  }
  if (ry !== 0) g.rotateY(ry);
  g.translate(x, y, z);
  return g;
}

function cylPart(rt: number, rb: number, h: number, segs: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rt, rb, h, segs, 1);
  const uv = g.getAttribute('uv');
  if (uv) {
    const su = (Math.PI * (rt + rb)) / 3.5;
    const sv = h / 3.5;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  }
  g.translate(x, y, z);
  return g;
}

function conePart(r: number, h: number, segs: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(r, h, segs, 1);
  g.translate(x, y, z);
  return g;
}

function countTriangles(geo: THREE.BufferGeometry, instances = 1): number {
  const tri = geo.index ? geo.index.count / 3 : (geo.getAttribute('position')?.count ?? 0) / 3;
  return Math.floor(tri) * instances;
}

export interface LagoonVenueSubsystem extends SpectacleSubsystem {
  readonly waterLevelM: number;
  readonly starCount: number;
  readonly geometryBytes: number;
  whenMaterialsReady(): Promise<void>;
  setXrGeometry(xr: boolean): boolean;
  getVenueBreakdown(): {
    water: SpectacleCost;
    structures: SpectacleCost;
    skyline: SpectacleCost;
    sky: { drawCalls: number; triangles: number; points: number };
    total: SpectacleCost;
  };
}

export function createLagoonVenueSystem(scene: THREE.Scene): LagoonVenueSubsystem {
  const group = new THREE.Group();
  group.name = 'spectacle-lagoon-venue';

  let disposed = false;
  let builtKey = '';
  let waterLevelM = LAGOON_DEFAULT_WATER_LEVEL_M;
  let materialsReady: Promise<void> = Promise.resolve();
  let waterMat: THREE.ShaderMaterial | null = null;
  let waterMeshRef: THREE.Mesh | null = null;
  let waterGeoDesktop: THREE.BufferGeometry | null = null;
  let waterGeoXr: THREE.BufferGeometry | null = null;
  let waterTrisDesktop = 0;
  let waterTrisXr = 0;
  let basinTris = 0;
  let activeWaterXr = false;
  let castleAccentMat: THREE.MeshBasicMaterial | null = null;
  let starMat: THREE.PointsMaterial | null = null;
  let geometries: THREE.BufferGeometry[] = [];
  let materials: THREE.Material[] = [];
  let instancedMeshes: THREE.InstancedMesh[] = [];
  let geometryBytes = 0;

  // Track hidden legacy festival floor + unseeded festival stars so removing Lagoon restores them cleanly.
  const hiddenOriginals = new Map<THREE.Object3D, boolean>();
  let hiddenVenueNode: THREE.Object3D | null = null;

  let breakdown = {
    water: { drawCalls: 0, triangles: 0 },
    structures: { drawCalls: 0, triangles: 0 },
    skyline: { drawCalls: 0, triangles: 0 },
    sky: { drawCalls: 0, triangles: 0, points: 0 },
    total: { drawCalls: 0, triangles: 0 },
  };

  let currentMaster = 1;
  let currentShowSec = 0;

  const restoreFestivalVenue = () => {
    for (const [obj, wasVisible] of hiddenOriginals) {
      obj.visible = wasVisible;
    }
    hiddenOriginals.clear();
    hiddenVenueNode = null;
  };

  const syncFestivalVenueMask = () => {
    const venueNode = scene.getObjectByName('Venue');
    if (venueNode === hiddenVenueNode) return;
    restoreFestivalVenue();
    if (!venueNode) return;
    hiddenVenueNode = venueNode;
    for (const child of venueNode.children) {
      // Hide ONLY the flat 140×140 festival ground plane at y=0 and legacy unseeded festival sky Points.
      const isPoints = (child as THREE.Points).isPoints === true;
      const isFlatFloor = (child as THREE.Mesh).isMesh === true
        && (child as THREE.Mesh).geometry?.type === 'PlaneGeometry'
        && Math.abs(child.position.y) < 0.05
        && Math.abs(child.rotation.x + Math.PI / 2) < 0.05;
      if (isPoints || isFlatFloor) {
        hiddenOriginals.set(child, child.visible);
        child.visible = false;
      }
    }
  };

  const clearGeometry = () => {
    for (const im of instancedMeshes) im.dispose();
    instancedMeshes = [];
    for (const child of [...group.children]) group.remove(child);
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    geometries = [];
    materials = [];
    waterMat = null;
    waterMeshRef = null;
    waterGeoDesktop = null;
    waterGeoXr = null;
    waterTrisDesktop = 0;
    waterTrisXr = 0;
    basinTris = 0;
    activeWaterXr = false;
    castleAccentMat = null;
    starMat = null;
    geometryBytes = 0;
  };

  const trackGeo = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
    geometries.push(g);
    for (const attr of Object.values(g.attributes)) {
      if (attr && 'array' in attr && attr.array) geometryBytes += (attr.array as ArrayBufferView).byteLength;
    }
    if (g.index?.array) geometryBytes += g.index.array.byteLength;
    return g;
  };

  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const trackInstanced = (im: THREE.InstancedMesh): THREE.InstancedMesh => {
    instancedMeshes.push(im);
    if (im.instanceMatrix?.array) geometryBytes += (im.instanceMatrix.array as ArrayBufferView).byteLength;
    if (im.instanceColor?.array) geometryBytes += (im.instanceColor.array as ArrayBufferView).byteLength;
    return im;
  };

  const buildVenue = (env: SpectacleEnvironment, docSeed: number, isXr: boolean) => {
    clearGeometry();
    const widthM = clampRange(env.widthM, 20, 500, LAGOON_DEFAULT_WIDTH_M);
    const depthM = clampRange(env.depthM, 20, 500, LAGOON_DEFAULT_DEPTH_M);
    waterLevelM = clampRange(env.waterLevelM, -10, 10, LAGOON_DEFAULT_WATER_LEVEL_M);
    const seed = (env.seed ?? docSeed ?? 20260601) >>> 0;

    // 1. Lagoon water plane (1 draw, <= 7,200 tris desktop / 2,048 XR) + dark basin floor (1 draw, 2 tris) = 2 draws.
    const waterCenterZ = -depthM * 0.44;
    waterGeoDesktop = trackGeo(new THREE.PlaneGeometry(widthM, depthM, WATER_SEGMENTS_DESKTOP, WATER_SEGMENTS_DESKTOP));
    waterGeoDesktop.rotateX(-Math.PI / 2);
    waterGeoXr = trackGeo(new THREE.PlaneGeometry(widthM, depthM, WATER_SEGMENTS_XR, WATER_SEGMENTS_XR));
    waterGeoXr.rotateX(-Math.PI / 2);
    waterTrisDesktop = countTriangles(waterGeoDesktop);
    waterTrisXr = countTriangles(waterGeoXr);
    activeWaterXr = isXr;
    waterMat = trackMat(new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      uniforms: {
        uShowSec: { value: 0 },
        uGovernorGain: { value: 1 },
        uMaster: { value: 1 },
        uShimmerColor: { value: new THREE.Color(0.28, 0.56, 0.92) },
      },
      depthWrite: true,
      toneMapped: true,
    }));
    const waterMesh = withExportRole(new THREE.Mesh(isXr ? waterGeoXr : waterGeoDesktop, waterMat), 'stage');
    waterMeshRef = waterMesh;
    waterMesh.name = 'lagoon-water-surface';
    waterMesh.position.set(0, waterLevelM, waterCenterZ);
    waterMesh.receiveShadow = false;
    waterMesh.castShadow = false;
    group.add(waterMesh);

    const basinGeo = trackGeo(new THREE.PlaneGeometry(widthM + 80, depthM + 80, 1, 1));
    basinGeo.rotateX(-Math.PI / 2);
    const basinMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x03060d }));
    const basinMesh = withExportRole(new THREE.Mesh(basinGeo, basinMat), 'stage');
    basinMesh.name = 'lagoon-basin-floor';
    basinMesh.position.set(0, waterLevelM - 1.25, waterCenterZ);
    group.add(basinMesh);

    basinTris = countTriangles(basinGeo);
    const waterCost: SpectacleCost = {
      drawCalls: 2,
      triangles: (isXr ? waterTrisXr : waterTrisDesktop) + basinTris,
    };

    // 2. Shoreline promenade, seawall, viewing berm & castle island foundation (1 merged draw).
    const shoreParts: THREE.BufferGeometry[] = [
      // South audience plaza/promenade at y = -0.02 (flush with festival crowd y = 0)
      boxPart(126, 0.6, 56, 0, -0.32, 36.5),
      // Seawall coping lip along water edge (z = +8.5)
      boxPart(128, 0.55, 1.2, 0, 0.02, 8.6),
      // Left & right waterfront terrace wings wrapping the lagoon shore
      boxPart(24, 0.85, 76, -74, 0.1, -24, 0.12),
      boxPart(24, 0.85, 76, 74, 0.1, -24, -0.12),
      // Gentle tiered rear lawn viewing berm behind audience
      boxPart(140, 2.4, 24, 0, 0.9, 64),
      boxPart(152, 4.2, 18, 0, 1.8, 78),
      // Far castle island stone plinth & embankments (z = -62 m)
      boxPart(64, 2.8, 24, 0, waterLevelM + 1.1, -62),
      boxPart(46, 1.8, 14, 0, waterLevelM + 2.8, -62),
      // Causeway piers extending from the castle island into the lagoon
      boxPart(8, 1.6, 10, -28, waterLevelM + 0.55, -52),
      boxPart(8, 1.6, 10, 28, waterLevelM + 0.55, -52),
      // Five shore firework launch pads along the far north berm (z = -74 m)
      boxPart(6, 1.2, 6, -48, waterLevelM + 0.4, -74),
      boxPart(6, 1.2, 6, -24, waterLevelM + 0.4, -74),
      boxPart(6, 1.2, 6, 0, waterLevelM + 0.4, -74),
      boxPart(6, 1.2, 6, 24, waterLevelM + 0.4, -74),
      boxPart(6, 1.2, 6, 48, waterLevelM + 0.4, -74),
    ];
    const shoreGeo = trackGeo(mergeStaticGeometries(shoreParts, true));
    const shoreMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1e2430, roughness: 0.86, metalness: 0.06 }));
    const shoreMesh = withExportRole(new THREE.Mesh(shoreGeo, shoreMat), 'stage');
    shoreMesh.name = 'lagoon-shoreline-berm';
    group.add(shoreMesh);

    // 3. Floating barge stage hull + wing service pontoons + mooring dolphins (1 merged draw).
    const bargeParts: THREE.BufferGeometry[] = [
      // Main stage barge hull directly under the 28 × 13 m festival stage deck
      boxPart(34, 1.5, 16.5, 0, waterLevelM - 0.1, 0),
      // Steel barge deck rim / gunwale
      boxPart(35.2, 0.32, 17.6, 0, waterLevelM + 0.65, 0),
      // Left & right floating flame/fountain service pontoons
      boxPart(14, 1.0, 5.5, -26, waterLevelM + 0.15, -4),
      boxPart(14, 1.0, 5.5, 26, waterLevelM + 0.15, -4),
      // Submerged fountain manifold spine at z = -18 m
      boxPart(86, 0.65, 2.2, 0, waterLevelM - 0.05, -18),
      // Four steel mooring dolphins at barge corners
      cylPart(0.55, 0.65, 3.6, 8, -17.8, waterLevelM + 1.0, 8.2),
      cylPart(0.55, 0.65, 3.6, 8, 17.8, waterLevelM + 1.0, 8.2),
      cylPart(0.55, 0.65, 3.6, 8, -17.8, waterLevelM + 1.0, -8.2),
      cylPart(0.55, 0.65, 3.6, 8, 17.8, waterLevelM + 1.0, -8.2),
    ];
    const bargeGeo = trackGeo(mergeStaticGeometries(bargeParts));
    const bargeMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x262d38, roughness: 0.62, metalness: 0.35 }));
    const bargeMesh = withExportRole(new THREE.Mesh(bargeGeo, bargeMat), 'stage');
    bargeMesh.name = 'lagoon-stage-barge';
    group.add(bargeMesh);

    // 4. Procedural ~45 m Castle / Grand Triumphal Arch Backdrop at z = -62 m (3 merged draws: stone, spires, accents).
    const castleBaseY = waterLevelM + 2.5;
    const castleZ = -62;
    const castleStoneParts: THREE.BufferGeometry[] = [
      // Grand central triumphal arch twin piers (spanning x = -11..+11 m, opening 14 m wide × 18 m high)
      boxPart(5.2, 24, 7.5, -10.0, castleBaseY + 12, castleZ),
      boxPart(5.2, 24, 7.5, 10.0, castleBaseY + 12, castleZ),
      // Upper arch lintel & stepped gallery spanning across the central opening
      boxPart(26.5, 6.2, 7.2, 0, castleBaseY + 23.2, castleZ),
      boxPart(20.0, 5.0, 6.4, 0, castleBaseY + 28.4, castleZ),
      // Central grand keep tower rising to y = 35 m (spire reaches 45 m!)
      cylPart(3.8, 4.4, 33.0, 10, 0, castleBaseY + 16.5, castleZ - 1.5),
      // Inner flanking spire towers (y = 28 m stone + 10 m spire = 38 m)
      cylPart(2.8, 3.3, 25.5, 10, -14.5, castleBaseY + 12.75, castleZ + 0.8),
      cylPart(2.8, 3.3, 25.5, 10, 14.5, castleBaseY + 12.75, castleZ + 0.8),
      // Outer bastion towers (y = 21 m stone + 8.5 m spire = 29.5 m)
      cylPart(3.1, 3.6, 19.5, 10, -29.0, castleBaseY + 9.75, castleZ + 2.5),
      cylPart(3.1, 3.6, 19.5, 10, 29.0, castleBaseY + 9.75, castleZ + 2.5),
    ];
    const castleWingParts = [
      // Curtain walls extending to outer bastions
      boxPart(14.0, 13.5, 4.4, -22.0, castleBaseY + 6.75, castleZ + 1.5),
      boxPart(14.0, 13.5, 4.4, 22.0, castleBaseY + 6.75, castleZ + 1.5),
      // Low flanking colonnade wings framing the lagoon
      boxPart(10.0, 7.5, 3.8, -36.5, castleBaseY + 3.75, castleZ + 4.0, 0.16),
      boxPart(10.0, 7.5, 3.8, 36.5, castleBaseY + 3.75, castleZ + 4.0, -0.16),
    ];
    const wingStart = castleStoneParts.reduce((total, part) => total + countTriangles(part) * 3, 0);
    const castleStoneGeo = trackGeo(mergeStaticGeometries([...castleStoneParts, ...castleWingParts], true));
    const castleStoneMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x353c4d, roughness: 0.78, metalness: 0.10 }));
    materialsReady = import('../../engine/venuePbrTextures')
      .then(async (mod) => {
        if (disposed) return;
        const pbrAniso = isXr ? 1 : 4;
        await Promise.all([
          mod.applyVenuePbrMaterial(castleStoneMat, 'lagoon-stone', {
            colorHex: 0xa8b4cc,
            normalScale: 0.75,
            aoMapIntensity: 0.60,
            roughness: 1.0,
            albedoOnly: isXr,
            anisotropy: pbrAniso,
          }),
          mod.applyVenuePbrMaterial(shoreMat, 'lagoon-stone', {
            colorHex: 0x6c768a,
            normalScale: 0.65,
            aoMapIntensity: 0.60,
            roughness: 1.0,
            albedoOnly: isXr,
            anisotropy: pbrAniso,
          }),
        ]);
      })
      .catch(() => { /* keep clean solid stone fallback */ });
    const castleStoneMesh = withExportRole(new THREE.Mesh(castleStoneGeo, castleStoneMat), 'stage');
    castleStoneMesh.name = 'lagoon-castle-arch';
    castleStoneMesh.userData.wingStart = wingStart;
    group.add(castleStoneMesh);

    // Conical dark-slate spires crowning the 5 towers (central spire tip at y = 45.0 m!)
    const spireParts: THREE.BufferGeometry[] = [
      // Central spire: base at castleBaseY + 33.0 (~35.3 m), height 9.7 m -> tip at ~45.0 m!
      conePart(4.5, 9.7, 10, 0, castleBaseY + 33.0 + 4.85, castleZ - 1.5),
      // Inner flanking spires (tip at ~37.8 m)
      conePart(3.4, 10.0, 10, -14.5, castleBaseY + 25.5 + 5.0, castleZ + 0.8),
      conePart(3.4, 10.0, 10, 14.5, castleBaseY + 25.5 + 5.0, castleZ + 0.8),
      // Outer bastion spires (tip at ~29.8 m)
      conePart(3.8, 8.2, 10, -29.0, castleBaseY + 19.5 + 4.1, castleZ + 2.5),
      conePart(3.8, 8.2, 10, 29.0, castleBaseY + 19.5 + 4.1, castleZ + 2.5),
    ];
    const spireGeo = trackGeo(mergeStaticGeometries(spireParts));
    const spireMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1d2740, roughness: 0.54, metalness: 0.22 }));
    const spireMesh = withExportRole(new THREE.Mesh(spireGeo, spireMat), 'stage');
    spireMesh.name = 'lagoon-castle-spires';
    group.add(spireMesh);

    // Governed warm architectural window/arch accent strips (exact 0.00 on blackout FL4!)
    const accentParts: THREE.BufferGeometry[] = [
      // Arch keystone & upper gallery lancet windows
      boxPart(1.1, 4.2, 0.2, 0, castleBaseY + 24.5, castleZ + 3.7),
      boxPart(0.8, 3.6, 0.2, -4.2, castleBaseY + 23.6, castleZ + 3.7),
      boxPart(0.8, 3.6, 0.2, 4.2, castleBaseY + 23.6, castleZ + 3.7),
      // Flanking tower lancet windows
      boxPart(0.7, 3.8, 0.2, -14.5, castleBaseY + 18.0, castleZ + 4.2),
      boxPart(0.7, 3.8, 0.2, 14.5, castleBaseY + 18.0, castleZ + 4.2),
      boxPart(0.7, 3.2, 0.2, -29.0, castleBaseY + 13.5, castleZ + 6.2),
      boxPart(0.7, 3.2, 0.2, 29.0, castleBaseY + 13.5, castleZ + 6.2),
      // Subtle low waterfront bollard accents along promenade seawall
      boxPart(18.0, 0.14, 0.16, -24, 0.26, 8.0),
      boxPart(18.0, 0.14, 0.16, 24, 0.26, 8.0),
    ];
    const accentGeo = trackGeo(mergeStaticGeometries(accentParts));
    castleAccentMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: true }));
    const accentMesh = withExportRole(new THREE.Mesh(accentGeo, castleAccentMat), 'stage');
    accentMesh.name = 'lagoon-castle-accents';
    group.add(accentMesh);

    const structuresCost: SpectacleCost = {
      drawCalls: 5,
      triangles: countTriangles(shoreGeo) + countTriangles(bargeGeo) + countTriangles(castleStoneGeo)
        + countTriangles(spireGeo) + countTriangles(accentGeo),
    };

    // 5. Instanced shoreline cypress/tree silhouettes + far horizon skyline towers (2 draws, <= 2,000 tris).
    const treeGeo = trackGeo(new THREE.ConeGeometry(2.8, 12.0, 6, 1));
    treeGeo.translate(0, 6.0, 0);
    const treeMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x101822, roughness: 0.94, metalness: 0.02 }));
    const treeInst = trackInstanced(withExportRole(new THREE.InstancedMesh(treeGeo, treeMat, TREE_COUNT), 'stage'));
    treeInst.name = 'lagoon-shore-trees';
    const inst = new THREE.Object3D();
    for (let i = 0; i < TREE_COUNT; i++) {
      // Arrange around far western, northern, and eastern lagoon rim (avoiding the audience promenade south arc).
      const u = (i + 0.5) / TREE_COUNT;
      const angle = Math.PI * (0.06 + u * 0.88); // +X -> -Z -> -X semicircle
      const radius = 84 + hash01(seed ^ 0x1111, i) * 38;
      const x = Math.cos(angle) * radius;
      const z = -Math.sin(angle) * radius - 14;
      const sx = 0.75 + hash01(seed ^ 0x2222, i) * 0.85;
      const sy = 0.70 + hash01(seed ^ 0x3333, i) * 1.15;
      inst.position.set(x, waterLevelM - 0.1, z);
      inst.rotation.set(0, hash01(seed ^ 0x4444, i) * Math.PI * 2, 0);
      inst.scale.set(sx, sy, sx);
      inst.updateMatrix();
      treeInst.setMatrixAt(i, inst.matrix);
    }
    treeInst.instanceMatrix.needsUpdate = true;
    group.add(treeInst);

    const skylineGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
    skylineGeo.translate(0, 0.5, 0);
    const skylineMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x090e18 }));
    const skylineInst = trackInstanced(withExportRole(new THREE.InstancedMesh(skylineGeo, skylineMat, SKYLINE_COUNT), 'stage'));
    skylineInst.name = 'lagoon-horizon-skyline';
    for (let i = 0; i < SKYLINE_COUNT; i++) {
      const u = (i + 0.5) / SKYLINE_COUNT;
      const angle = Math.PI * (0.02 + u * 0.96);
      const radius = 148 + hash01(seed ^ 0x5555, i) * 58;
      const x = Math.cos(angle) * radius;
      const z = -Math.sin(angle) * radius - 22;
      const w = 6 + hash01(seed ^ 0x6666, i) * 14;
      const h = 10 + hash01(seed ^ 0x7777, i) * 28;
      const d = 6 + hash01(seed ^ 0x8888, i) * 12;
      inst.position.set(x, waterLevelM - 0.4, z);
      inst.rotation.set(0, angle + Math.PI * 0.5, 0);
      inst.scale.set(w, h, d);
      inst.updateMatrix();
      skylineInst.setMatrixAt(i, inst.matrix);
    }
    skylineInst.instanceMatrix.needsUpdate = true;
    group.add(skylineInst);

    const skylineCost: SpectacleCost = {
      drawCalls: 2,
      triangles: countTriangles(treeGeo, TREE_COUNT) + countTriangles(skylineGeo, SKYLINE_COUNT),
    };

    // 6. Seeded night sky (1 draw, 0 tris, 1,800 <= 2,000 points, strictly mulberry/hash-seeded FL6 & FL11!).
    const starPos = new Float32Array(LAGOON_STAR_COUNT * 3);
    const starCol = new Float32Array(LAGOON_STAR_COUNT * 3);
    const skyRadius = 520;
    for (let i = 0; i < LAGOON_STAR_COUNT; i++) {
      const theta = hash01(seed ^ 0x9999, i) * Math.PI * 2;
      // Uniform upper hemisphere above 5 degrees elevation so stars sit cleanly above the horizon.
      const sinElev = 0.09 + hash01(seed ^ 0xaaaa, i) * 0.91;
      const cosElev = Math.sqrt(Math.max(0, 1 - sinElev * sinElev));
      starPos[i * 3] = skyRadius * cosElev * Math.cos(theta);
      starPos[i * 3 + 1] = skyRadius * sinElev;
      starPos[i * 3 + 2] = skyRadius * cosElev * Math.sin(theta);

      const temp = hash01(seed ^ 0xbbbb, i);
      const bright = 0.45 + 0.55 * Math.pow(hash01(seed ^ 0xcccc, i), 2.0);
      // Cool blue-white to warm pale-gold stars.
      starCol[i * 3] = bright * (temp < 0.35 ? 0.78 : temp > 0.75 ? 1.0 : 0.92);
      starCol[i * 3 + 1] = bright * (temp < 0.35 ? 0.88 : temp > 0.75 ? 0.91 : 0.95);
      starCol[i * 3 + 2] = bright * (temp < 0.35 ? 1.0 : temp > 0.75 ? 0.74 : 1.0);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
    trackGeo(starGeo);
    starMat = trackMat(new THREE.PointsMaterial({
      size: isXr ? 1.6 : 1.9,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      fog: false,
    }));
    const stars = withExportRole(new THREE.Points(starGeo, starMat), 'preview');
    stars.name = 'lagoon-seeded-sky';
    stars.frustumCulled = false;
    group.add(stars);

    const skyCost = { drawCalls: 1, triangles: 0, points: LAGOON_STAR_COUNT };
    breakdown = {
      water: waterCost,
      structures: structuresCost,
      skyline: skylineCost,
      sky: skyCost,
      total: {
        drawCalls: waterCost.drawCalls + structuresCost.drawCalls + skylineCost.drawCalls + skyCost.drawCalls,
        triangles: waterCost.triangles + structuresCost.triangles + skylineCost.triangles,
      },
    };
  };

  function setXrGeometry(xr: boolean): boolean {
    const previous = activeWaterXr;
    if (waterMeshRef && waterGeoDesktop && waterGeoXr && xr !== previous) {
      activeWaterXr = xr;
      waterMeshRef.geometry = xr ? waterGeoXr : waterGeoDesktop;
      if (starMat) starMat.size = xr ? 1.6 : 1.9;
      breakdown.water.triangles = (xr ? waterTrisXr : waterTrisDesktop) + basinTris;
      breakdown.total.triangles = breakdown.water.triangles + breakdown.structures.triangles + breakdown.skyline.triangles;
    }
    return previous;
  }

  return {
    id: 'venue',
    channel: 'waterLights',
    group,
    setXrGeometry,
    get waterLevelM() { return waterLevelM; },
    get starCount() { return LAGOON_STAR_COUNT; },
    get geometryBytes() { return geometryBytes; },
    getVenueBreakdown() {
      return {
        water: { ...breakdown.water },
        structures: { ...breakdown.structures },
        skyline: { ...breakdown.skyline },
        sky: { ...breakdown.sky },
        total: { ...breakdown.total },
      };
    },
    prepare(doc: SpectacleDocument, _assets: AssetBundleReference | null, options?: { xr?: boolean }) {
      if (disposed) return Promise.resolve();
      const env = doc.environment;
      if (!env || env.kind !== 'lagoon-night') {
        clearGeometry();
        restoreFestivalVenue();
        builtKey = '';
        materialsReady = Promise.resolve();
        return materialsReady;
      }
      const xr = Boolean(options?.xr);
      const key = `${env.seed ?? doc.seed}:${env.widthM}:${env.depthM}:${env.waterLevelM}:${xr ? 1 : 0}`;
      if (key !== builtKey) {
        buildVenue(env, doc.seed, xr);
        builtKey = key;
      } else {
        setXrGeometry(xr);
      }
      syncFestivalVenueMask();
      return materialsReady;
    },
    evaluate(frame: SpectacleFrame, out: SpectacleFlashRequest) {
      if (disposed || !builtKey) return;
      syncFestivalVenueMask();
      setXrGeometry(frame.xr);
      currentShowSec = frame.showMs / 1000;
      currentMaster = clamp01(frame.master);
      if (waterMat) {
        waterMat.uniforms.uShowSec.value = currentShowSec;
        waterMat.uniforms.uMaster.value = currentMaster;
      }
      // Subtle ambient shimmer & castle window accent request routed through shared room flash governor (`FL5`).
      const subtle = 0.045 * currentMaster;
      out.r = subtle * 0.85;
      out.g = subtle * 0.78;
      out.b = subtle * 0.65;
    },
    sampleRaw(_showMs: number, out: SpectacleFlashRequest) {
      out.r = 0.038;
      out.g = 0.035;
      out.b = 0.029;
    },
    applyGain(gain: number) {
      const g = clamp01(gain);
      if (waterMat) waterMat.uniforms.uGovernorGain.value = g;
      if (castleAccentMat) {
        const k = g * currentMaster;
        castleAccentMat.color.setRGB(0.68 * k, 0.44 * k, 0.18 * k);
      }
      if (starMat) {
        starMat.opacity = 0.82 * g * currentMaster;
      }
    },
    zeroEmission() {
      if (waterMat) {
        waterMat.uniforms.uGovernorGain.value = 0;
        waterMat.uniforms.uMaster.value = 0;
      }
      if (castleAccentMat) castleAccentMat.color.setRGB(0, 0, 0);
      if (starMat) starMat.opacity = 0;
    },
    snapshot() {
      return {
        visible: group.visible,
        showSec: currentShowSec,
        master: currentMaster,
        governorGain: waterMat ? Number(waterMat.uniforms.uGovernorGain.value) : 1,
        waterMaster: waterMat ? Number(waterMat.uniforms.uMaster.value) : currentMaster,
        castleRgb: castleAccentMat ? castleAccentMat.color.toArray() : null,
        starOpacity: starMat ? starMat.opacity : null,
      };
    },
    restore(raw: unknown) {
      if (!raw || typeof raw !== 'object') return;
      const s = raw as {
        visible?: boolean;
        showSec?: number;
        master?: number;
        governorGain?: number;
        waterMaster?: number;
        castleRgb?: number[] | null;
        starOpacity?: number | null;
      };
      if (typeof s.visible === 'boolean') group.visible = s.visible;
      if (typeof s.showSec === 'number' && Number.isFinite(s.showSec)) currentShowSec = s.showSec;
      if (typeof s.master === 'number' && Number.isFinite(s.master)) currentMaster = s.master;
      if (waterMat) {
        waterMat.uniforms.uShowSec.value = currentShowSec;
        waterMat.uniforms.uGovernorGain.value = typeof s.governorGain === 'number' && Number.isFinite(s.governorGain) ? s.governorGain : 1;
        waterMat.uniforms.uMaster.value = typeof s.waterMaster === 'number' && Number.isFinite(s.waterMaster) ? s.waterMaster : currentMaster;
      }
      if (castleAccentMat && Array.isArray(s.castleRgb) && s.castleRgb.length >= 3) {
        castleAccentMat.color.setRGB(s.castleRgb[0], s.castleRgb[1], s.castleRgb[2]);
      }
      if (starMat && typeof s.starOpacity === 'number' && Number.isFinite(s.starOpacity)) {
        starMat.opacity = s.starOpacity;
      }
    },
    getCost(_level: SpectacleXrLevel): SpectacleCost {
      return { ...breakdown.total };
    },
    whenMaterialsReady() {
      return materialsReady;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearGeometry();
      restoreFestivalVenue();
      group.removeFromParent();
    },
  };
}
