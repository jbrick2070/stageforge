import * as THREE from 'three';
import { crowdDancer } from '../data/crowdDance';
import { CROWD_PLACEMENT_ENVELOPE } from '../data/crowdModels';
import {
  DETAILED_SWAY_M,
  MAX_HUMAN_MANIFEST_BYTES,
  humanAssetUrl,
  parseHumanAsset,
  type HumanAsset,
} from '../data/detailedCrowdModels';
import { humanSha256, inspectHumanGlb } from '../data/detailedHumanGlb';
import { crowdDanceAttribute, expandCrowdDanceBounds, writeCrowdDancer, type CrowdDanceUniforms } from './crowdDanceShader';
import { readAsset, validateDecodedHuman } from './detailedHumans';
import { withExportRole } from './exportRole';
import { setCrowdObjectMatrix, type CrowdBaseTransform, type CrowdRenderBatch } from './geometryBuilders';

export const NEIGHBOUR_FIGURES = Object.freeze([
  // Near (4)
  'f-wig-tall-relaxed-near',
  'p-sunflower-relaxed-near',
  'v-hearts-relaxed-near',
  'f-bird-flamingo-relaxed-near',
  // Far (8)
  'f-mushroom-red-relaxed-far',
  'denim-relaxed-far',
  'kurta-relaxed-far',
  'hijab-relaxed-far',
  'f-dino-green-relaxed-far',
  'flannel-relaxed-far',
  'v-sax-relaxed-far',
  'cropped-jacket-relaxed-far',
] as const);

export const MAX_NEIGHBOUR_RADIUS_M = CROWD_PLACEMENT_ENVELOPE.standing.clearanceRadiusM - DETAILED_SWAY_M;

export function neighbourSidewaysScale(maxXzRadiusM: number): number {
  if (!Number.isFinite(maxXzRadiusM) || maxXzRadiusM <= 0) return 1;
  return Math.min(1, MAX_NEIGHBOUR_RADIUS_M / maxXzRadiusM);
}

export interface NeighbourCandidate {
  x: number;
  y: number;
  z: number;
  rotY: number;
  placementId?: string;
  seated?: boolean;
  pose?: string;
  phone?: boolean;
}

export function pickNeighbours<T extends NeighbourCandidate>(
  people: readonly T[],
  seat: { x: number; z: number },
  limit = 12,
): T[] {
  const scored: Array<{ person: T; dist: number; score: number }> = [];
  for (const person of people) {
    if (person.seated || person.pose === 'seated' || person.phone) continue;
    const dist = Math.hypot(person.x - seat.x, person.z - seat.z);
    if (dist < 0.6 || dist > 7) continue;
    const score = dist + (person.z > seat.z ? 2 : 0);
    scored.push({ person, dist, score });
  }
  scored.sort((a, b) => (
    a.score - b.score
    || a.dist - b.dist
    || (a.person.placementId ?? '').localeCompare(b.person.placementId ?? '')
    || a.person.x - b.person.x
    || a.person.z - b.person.z
  ));
  return scored.slice(0, Math.max(0, limit)).map((entry) => entry.person);
}

export interface NeighbourBatchRef {
  mesh: THREE.InstancedMesh;
  phonesMesh: null;
}

interface LoadedFigure {
  asset: HumanAsset;
  mesh: THREE.InstancedMesh;
  texture: THREE.Texture;
  bitmap: ImageBitmap;
}

interface HiddenPerson {
  batch: CrowdRenderBatch;
  index: number;
  transform: CrowdBaseTransform;
}

export interface CrowdNeighbours {
  readonly batches: NeighbourBatchRef[];
  readonly people: CrowdBaseTransform[];
  load(): Promise<boolean>;
  show(seat: { x: number; z: number }, crowdBatches: readonly CrowdRenderBatch[], stageFront: number, restore?: boolean): void;
  hide(restore?: boolean): void;
  dispose(): void;
}

export function createCrowdNeighbours(options: {
  parent: THREE.Object3D;
  dance: CrowdDanceUniforms;
  baseUrl: string;
  pageUrl: string;
}): CrowdNeighbours {
  const { parent, dance, baseUrl, pageUrl } = options;
  const controller = new AbortController();
  const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  const tmpObj = new THREE.Object3D();
  const tmpPoint = new THREE.Vector3();
  const figures: LoadedFigure[] = [];
  const hidden: HiddenPerson[] = [];
  const batches: NeighbourBatchRef[] = [];
  const people: CrowdBaseTransform[] = [];
  let disposed = false;
  let ready = false;
  let loadPromise: Promise<boolean> | null = null;

  const releaseFigures = () => {
    for (const fig of figures) {
      fig.mesh.removeFromParent();
      fig.mesh.geometry.dispose();
      const mat = fig.mesh.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat.dispose();
      fig.texture.dispose();
      fig.bitmap.close();
    }
    figures.length = 0;
  };

  const load = (): Promise<boolean> => {
    if (disposed) return Promise.resolve(false);
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      try {
        const manifestUrl = humanAssetUrl(baseUrl, pageUrl, 'manifest.json');
        const manifestBytes = await readAsset(manifestUrl, MAX_HUMAN_MANIFEST_BYTES, controller.signal);
        if (!manifestBytes || disposed) return false;
        const manifestJson = JSON.parse(new TextDecoder().decode(manifestBytes)) as { variants?: unknown[] };
        const variants = Array.isArray(manifestJson?.variants) ? manifestJson.variants : [];
        const byId = new Map<string, HumanAsset>();
        for (const raw of variants) {
          const parsed = parseHumanAsset(raw);
          if (parsed) byId.set(parsed.id, parsed);
        }
        const wanted: HumanAsset[] = [];
        for (const id of NEIGHBOUR_FIGURES) {
          const asset = byId.get(id);
          if (!asset) return false;
          wanted.push(asset);
        }

        const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
        if (disposed) return false;

        const loaded: Array<LoadedFigure | null> = new Array(wanted.length).fill(null);
        let cursor = 0;
        let failed = false;

        const worker = async () => {
          while (!failed && !disposed) {
            const idx = cursor++;
            if (idx >= wanted.length) return;
            const asset = wanted[idx];
            let scene: THREE.Group | undefined;
            let bitmap: ImageBitmap | undefined;
            let texture: THREE.Texture | undefined;
            try {
              const url = humanAssetUrl(baseUrl, pageUrl, asset.file);
              const bytes = await readAsset(url, asset.byteLength, controller.signal);
              if (!bytes || disposed) { failed = true; return; }
              const digest = await humanSha256(bytes);
              if (digest !== asset.sha256 || disposed) { failed = true; return; }
              const { imageBytes } = inspectHumanGlb(bytes, asset, asset.lod);
              bitmap = await createImageBitmap(new Blob([new Uint8Array(imageBytes)], { type: 'image/png' }), {
                colorSpaceConversion: 'none',
                premultiplyAlpha: 'none',
              });
              if (disposed || bitmap.width !== asset.baseColorSize[0] || bitmap.height !== asset.baseColorSize[1]) {
                failed = true;
                bitmap.close();
                bitmap = undefined;
                return;
              }
              texture = new THREE.Texture(bitmap);
              texture.flipY = false;
              texture.colorSpace = THREE.SRGBColorSpace;
              texture.needsUpdate = true;

              const tex = texture;
              const loader = new GLTFLoader().register(() => ({
                name: 'StageForgeHumanAtlas',
                loadTexture: () => Promise.resolve(tex),
              }));
              scene = (await loader.parseAsync(bytes.buffer, '')).scene;
              if (disposed) { failed = true; return; }
              const source = validateDecodedHuman(scene, asset, texture);
              const mesh = withExportRole(new THREE.InstancedMesh(source.geometry, source.material, 1), 'audience');
              mesh.name = `Crowd neighbour ${asset.id}`;
              mesh.matrixAutoUpdate = false;
              mesh.geometry.setAttribute('crowdDancer', crowdDanceAttribute(1));
              dance.bind(source.material);
              mesh.count = 0;
              mesh.visible = false;
              parent.add(mesh);
              loaded[idx] = { asset, mesh, texture, bitmap };
              scene = undefined;
              texture = undefined;
              bitmap = undefined;
            } catch {
              failed = true;
            } finally {
              if (scene) {
                scene.traverse((node) => {
                  if (node instanceof THREE.Mesh) {
                    node.geometry.dispose();
                    if (Array.isArray(node.material)) node.material.forEach((m) => m.dispose());
                    else node.material.dispose();
                  }
                });
              }
              texture?.dispose();
              bitmap?.close();
            }
          }
        };

        await Promise.all([worker(), worker(), worker()]);
        if (failed || disposed || loaded.some((f) => !f)) {
          for (const fig of loaded) {
            if (!fig) continue;
            fig.mesh.removeFromParent();
            fig.mesh.geometry.dispose();
            const mat = fig.mesh.material;
            if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
            else mat.dispose();
            fig.texture.dispose();
            fig.bitmap.close();
          }
          return false;
        }
        figures.push(...(loaded as LoadedFigure[]));
        ready = true;
        return true;
      } catch {
        releaseFigures();
        return false;
      }
    })();
    return loadPromise;
  };

  const hide = (restore = true) => {
    if (restore) {
      for (const item of hidden) {
        setCrowdObjectMatrix(tmpObj, item.transform);
        item.batch.mesh.setMatrixAt(item.index, tmpObj.matrix);
        item.batch.mesh.instanceMatrix.needsUpdate = true;
      }
    }
    hidden.length = 0;
    for (const fig of figures) {
      fig.mesh.count = 0;
      fig.mesh.visible = false;
    }
    batches.length = 0;
    people.length = 0;
  };

  const show = (seat: { x: number; z: number }, crowdBatches: readonly CrowdRenderBatch[], stageFront: number, restore = true) => {
    if (!ready || disposed) return;
    hide(restore);
    const candidates: Array<HiddenPerson & NeighbourCandidate> = [];
    for (const batch of crowdBatches) {
      for (let index = 0; index < batch.transforms.length; index++) {
        const transform = batch.transforms[index];
        candidates.push({
          batch,
          index,
          transform,
          x: transform.x,
          y: transform.y,
          z: transform.z,
          rotY: transform.rotY,
          placementId: transform.placementId,
          pose: transform.pose,
          phone: transform.phone,
        });
      }
    }
    const picked = pickNeighbours(candidates, seat, figures.length);
    for (let i = 0; i < picked.length; i++) {
      const target = picked[i];
      const fig = figures[i];
      target.batch.mesh.setMatrixAt(target.index, zeroMatrix);
      target.batch.mesh.instanceMatrix.needsUpdate = true;
      hidden.push({ batch: target.batch, index: target.index, transform: target.transform });

      const sideScale = neighbourSidewaysScale(fig.asset.maxXzRadiusM);
      tmpObj.position.set(target.x, target.y, target.z);
      tmpObj.rotation.set(0, target.rotY, 0);
      tmpObj.scale.set(sideScale, 1, sideScale);
      tmpObj.updateMatrix();
      fig.mesh.setMatrixAt(0, tmpObj.matrix);
      fig.mesh.count = 1;
      fig.mesh.visible = true;
      const attr = fig.mesh.geometry.getAttribute('crowdDancer') as THREE.InstancedBufferAttribute;
      writeCrowdDancer(attr, 0, crowdDancer(target.placementId ?? fig.asset.id, target.z, stageFront, false, target.x));
      attr.needsUpdate = true;
      fig.mesh.boundingBox ??= new THREE.Box3();
      fig.mesh.boundingBox.makeEmpty();
      const margin = fig.asset.maxXzRadiusM * sideScale + DETAILED_SWAY_M;
      fig.mesh.boundingBox.expandByPoint(tmpPoint.set(target.x - margin, target.y + fig.asset.aabb.min[1], target.z - margin));
      fig.mesh.boundingBox.expandByPoint(tmpPoint.set(target.x + margin, target.y + fig.asset.aabb.max[1], target.z + margin));
      expandCrowdDanceBounds(fig.mesh);
      fig.mesh.instanceMatrix.needsUpdate = true;

      batches.push({ mesh: fig.mesh, phonesMesh: null });
      people.push(target.transform);
    }
  };

  const dispose = () => {
    disposed = true;
    controller.abort();
    hide(false);
    releaseFigures();
  };

  return { batches, people, load, show, hide, dispose };
}
