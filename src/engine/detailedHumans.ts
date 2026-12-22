import { withExportRole } from './exportRole';
import * as THREE from 'three';
import { crowdDancer } from '../data/crowdDance';
import { getCachedAsset } from '../data/assetCache';
import type { CustomAudienceAssets } from '../data/crowdPlacement';
import { CROWD_PLACEMENT_ENVELOPE } from '../data/crowdModels';
import { CrowdDanceUniforms, crowdDanceAttribute, expandCrowdDanceBounds, writeCrowdDancer } from './crowdDanceShader';
import {
  DETAILED_NEAR_DISTANCE_M, DETAILED_EVAL_INTERVAL_MS, MAX_DETAILED_DRAW_CALLS, MAX_DETAILED_TEXTURE_BYTES,
  MAX_HUMAN_DIRECTORY_BYTES, MAX_HUMAN_GLB_BYTES, MAX_HUMAN_MANIFEST_BYTES, MAX_HUMAN_MANIFEST_ENTRIES,
  MAX_NEAR_HUMAN_TEXTURE_SIZE, MAX_FAR_HUMAN_TEXTURE_SIZE,
  humanAssetIdentity, humanAssetUrl, humanMipBytes, detailedVariant, isCostumeVariant, parseHumanAsset, selectDetailedHumans,
  type HumanAssetState, type HumanCandidate, type HumanClearance, type HumanDiagnosticFallback,
  type HumanGeometry, type HumanLod, type HumanPromotion,
} from '../data/detailedCrowdModels';
import { humanSha256, inspectHumanGlb } from '../data/detailedHumanGlb';
import type { ModelBytesResolver } from './userModels';

export interface DetailedHumanDisplay {
  suppression: 'tier' | 'xr' | null;
  warning: boolean;
}

interface Person extends HumanCandidate {
  rotY: number;
  customPerson?: CustomAudienceAssets;
}

const eligibleForAssets = (person: Person) =>
  (person.human || person.modelId !== undefined) && person.standing && (!person.phone || !!person.customPerson) && !person.seated;

type CustomVersion = Pick<HumanGeometry, 'id' | 'characterId' | 'poseId' | 'lod' | 'sha256'>;

interface Version {
  asset: HumanGeometry | null;
  file?: string;
  custom?: CustomVersion;
  state: HumanAssetState;
  mesh?: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  atlas?: Atlas;
  atlasKey?: string;
  reported?: boolean;
  pending?: { bytes: Uint8Array<ArrayBuffer>; image: Uint8Array<ArrayBuffer>; capacity: number };
}

interface Atlas {
  texture: Promise<THREE.Texture>;
  references: number;
  bytes: number;
}

const same = (a: number, b: number) => Math.abs(a - b) <= 1e-5;

export function validateDecodedHuman(scene: THREE.Group, asset: HumanGeometry, texture: THREE.Texture) {
  const mesh = scene.children[0];
  const image = texture.image as ImageBitmap | null;
  if (scene.children.length !== 1 || !(mesh instanceof THREE.Mesh) || mesh.children.length ||
      !(mesh.material instanceof THREE.MeshStandardMaterial) || mesh.material.map !== texture ||
      !image || image.width !== asset.baseColorSize[0] || image.height !== asset.baseColorSize[1] ||
      texture.colorSpace !== THREE.SRGBColorSpace || mesh.material.transparent ||
      mesh.material.metalness !== 0 || mesh.material.roughness < 0.82 || mesh.material.roughness > 0.90) {
    throw new Error('Detailed human GLB decoded to an unsupported scene or texture');
  }
  const geometry = mesh.geometry as THREE.BufferGeometry;
  if (geometry.index?.count !== asset.triangles * 3 || geometry.getAttribute('position')?.count !== asset.vertices ||
      Object.keys(geometry.attributes).sort().join(' ') !== 'normal position uv') {
    throw new Error('Detailed human GLB decoded to unsupported geometry');
  }
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox!;
  if (!bounds.min.toArray().every((value, axis) => same(value, asset.aabb.min[axis])) ||
      !bounds.max.toArray().every((value, axis) => same(value, asset.aabb.max[axis]))) {
    throw new Error('Detailed human decoded bounds differ from the manifest');
  }
  return mesh as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
}

export async function readAsset(url: string, limit: number, signal: AbortSignal) {
  const response = await fetch(url, { signal, redirect: 'error' });
  if (response.status === 404 || response.status === 410) return null;
  if (!response.ok || !response.body) throw new Error('Could not read detailed human asset');
  const bytes = new Uint8Array(limit);
  const reader = response.body.getReader();
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return bytes.slice(0, size);
      if (size + value.length > limit) throw new Error('Detailed human asset exceeds its size limit');
      bytes.set(value, size);
      size += value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export class DetailedHumans {
  private cycle: AbortController | null = null;
  private customReadCycle = new Set<() => void>();
  private versions = new Map<string, Version>();
  private atlases = new Map<string, Atlas>();
  private planningAtlases = { far: 0, near: 0 };
  private rankedCamera: THREE.Vector3 | null = null;
  private manifest: HumanAssetState = 'unrequested';
  private variants: string[] = [];
  private assignments = new Map<string, Person[]>();
  private sharedPoses = new Map<string, string>();
  private people: readonly Person[] = [];
  private group: THREE.Group | null = null;
  private seed = 0;
  private clearance: HumanClearance = { minX: 0, maxX: 0, minZ: 0, maxZ: 0, ceiling: 0, exclusions: [] };
  private suppression: DetailedHumanDisplay['suppression'] = 'tier';
  private enabled = false;
  private offlineSuspended = false;
  /** M4: re-suppress preserved live promotions on the first live frame after offline export without re-running hysteresis. */
  private resumeSync = false;
  private failures = new Set<string>();
  private lastEval = -Infinity;
  private promotion = new Map<string, HumanPromotion>();
  private members = new Map<string, Array<{ person: Person; promotion: HumanPromotion }>>();
  private summary: ReturnType<typeof selectDetailedHumans> | null = null;
  private stageFront = 0;
  private resolveBytes?: ModelBytesResolver;
  private readonly transform = new THREE.Object3D();
  private readonly point = new THREE.Vector3();

  constructor(private readonly onDisplay: (state: DetailedHumanDisplay) => void,
              private readonly unbindLighting: () => void,
              private readonly rebindLighting: () => void,
              private readonly textureLimit = MAX_DETAILED_TEXTURE_BYTES,
              private readonly dance = new CrowdDanceUniforms()) {}

  public get batches() {
    return [...this.versions.values()].flatMap(version => version.mesh ? [{ mesh: version.mesh, phonesMesh: null }] : []);
  }

  public setVenue(group: THREE.Group, people: readonly Person[], seed: number, clearance: HumanClearance, stageFront = 0,
                  resolveBytes?: ModelBytesResolver) {
    this.resetAssets();
    this.group = group;
    this.stageFront = stageFront;
    this.resolveBytes = resolveBytes;
    this.people = people;
    this.seed = seed;
    this.clearance = clearance;
    this.startIfEligible();
  }

  public setPolicy(enabled: boolean, suppression: DetailedHumanDisplay['suppression']) {
    if (this.enabled === enabled && this.suppression === suppression) return;
    this.enabled = enabled;
    this.suppression = suppression;
    if (!enabled || suppression) this.resetAssets();
    this.onDisplay({ warning: this.warning, suppression });
    this.startIfEligible();
    this.invalidate();
  }

  public clearVenue() {
    this.resetAssets();
    this.group = null;
    this.people = [];
    this.resolveBytes = undefined;
  }

  public refreshCustomAssets() {
    this.cancelCustomReads();
    for (const version of this.versions.values()) {
      if (!version.custom || version.state !== 'missing') continue;
      version.asset = null;
      version.atlasKey = undefined;
      version.state = 'unrequested';
      this.invalidate();
    }
  }

  private cancelCustomReads() {
    const reads = this.customReadCycle;
    this.customReadCycle = new Set();
    for (const cancel of reads) cancel();
  }

  private resetAssets() {
    this.cycle?.abort();
    this.cycle = null;
    this.cancelCustomReads();
    const hadMeshes = this.batches.length > 0;
    if (hadMeshes) this.unbindLighting();
    for (const version of this.versions.values()) {
      const mesh = version.mesh;
      if (!mesh) continue;
      mesh.removeFromParent();
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.versions.clear();
    for (const atlas of this.atlases.values()) this.disposeAtlas(atlas);
    this.atlases.clear();
    this.planningAtlases = { far: 0, near: 0 };
    this.rankedCamera = null;
    this.variants = [];
    this.assignments.clear();
    this.sharedPoses.clear();
    this.manifest = 'unrequested';
    if (this.warning) this.onDisplay({ warning: false, suppression: this.suppression });
    this.failures.clear();
    this.promotion.clear();
    this.members.clear();
    this.summary = null;
    this.resumeSync = false;
    this.invalidate();
  }

  public invalidate() {
    this.lastEval = -Infinity;
  }

  /** Suspend detailed humans during offline export while preserving live promotions/hysteresis (`M4`). */
  public beginOfflineSuspend() {
    if (this.offlineSuspended) return;
    // Restore procedural crowd matrices BEFORE setting offlineSuspended so restoreProceduralCrowd() sees live promotions.
    this.unbindLighting();
    this.offlineSuspended = true;
    for (const v of this.versions.values()) if (v.mesh) v.mesh.visible = false;
  }

  /** Resume live detailed-human LOD streaming & restore exact pre-capture promotions/hysteresis (`M4`). */
  public endOfflineSuspend() {
    if (!this.offlineSuspended) return;
    this.offlineSuspended = false;
    for (const v of this.versions.values()) if (v.mesh) v.mesh.visible = v.mesh.count > 0;
    this.resumeSync = this.promotion.size > 0;
    this.rebindLighting();
    this.lastEval = 0;
  }

  private startIfEligible() {
    if (!this.enabled || this.suppression || !this.group || this.cycle ||
        !this.people.some(eligibleForAssets)) return;
    const cycle = this.cycle = new AbortController();
    const builtIn = this.registerCustomVersions();
    if (builtIn) {
      this.manifest = 'loading';
      void this.loadManifest(cycle.signal);
    }
    this.invalidate();
  }

  private registerCustomVersions() {
    let builtIn = false;
    this.people = this.people.map(person => {
      if (!person.customPerson) {
        builtIn ||= eligibleForAssets(person);
        return person;
      }
      if (!eligibleForAssets(person)) return person;
      const { assetSha256, farAssetSha256 } = person.customPerson;
      const characterId = `custom:${assetSha256}:${farAssetSha256 ?? ''}`;
      const poseId = 'standing';
      const variant = `${characterId}-${poseId}`;
      const custom = { ...person, phone: false, customVariant: variant };
      const members = this.assignments.get(variant);
      if (members) members.push(custom);
      else {
        this.assignments.set(variant, [custom]);
        for (const lod of ['near', 'far'] as const) {
          const sha256 = lod === 'near' ? assetSha256 : farAssetSha256;
          if (!sha256) continue;
          const id = `${variant}-${lod}`;
          this.versions.set(id, { asset: null, custom: { id, characterId, poseId, lod, sha256 }, state: 'unrequested' });
        }
      }
      return custom;
    });
    return builtIn;
  }

  private url(file: string) {
    return humanAssetUrl(import.meta.env.BASE_URL, window.location.href, file);
  }

  private get warning() {
    return this.failures.size > 0;
  }

  private failed(label: string, state: 'missing' | 'invalid') {
    this.invalidate();
    console.error(`Detailed human asset ${label} is ${state}`);
    const hadWarning = this.warning;
    this.failures.add(label);
    if (!hadWarning) this.onDisplay({ warning: true, suppression: this.suppression });
  }

  private async loadManifest(signal: AbortSignal) {
    try {
      const bytes = await readAsset(this.url('manifest.json'), MAX_HUMAN_MANIFEST_BYTES, signal);
      if (signal.aborted) return;
      const document = bytes ? JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) : null;
      if (!bytes || (Array.isArray(document?.variants) && !document.variants.length)) {
        this.manifest = 'missing';
        this.failed('manifest', 'missing');
        return;
      }
      if (!Array.isArray(document?.variants) || document.variants.length > MAX_HUMAN_MANIFEST_ENTRIES) throw new Error('Invalid human manifest');
      const versions = new Map<string, Version>();
      const variants = new Set<string>();
      let unidentified = false;
      let total = bytes.length;
      for (const raw of document.variants) {
        const identity = humanAssetIdentity(raw);
        if (!identity) {
          unidentified = true;
          continue;
        }
        variants.add(identity.key);
        const asset = parseHumanAsset(raw);
        if (!asset || versions.has(identity.id)) {
          versions.set(identity.id, { asset: null, state: 'invalid' });
        } else {
          total += asset.byteLength;
          versions.set(identity.id, { asset, file: asset.file, state: 'unrequested' });
        }
      }
      if (!variants.size || total > MAX_HUMAN_DIRECTORY_BYTES) throw new Error('Invalid human manifest');
      for (const [id, version] of versions) this.versions.set(id, version);
      this.variants = [...variants].filter(key => !isCostumeVariant(key)).sort();
      this.manifest = 'ready';
      if (unidentified) this.failed('manifest', 'invalid');
      if (!this.variants.length && this.people.some(person => !person.customPerson && person.human && eligibleForAssets(person))) {
        this.failed('ordinary human pool', 'missing');
      }
      for (const person of this.people) {
        if (person.customPerson || !eligibleForAssets(person)) continue;
        const id = detailedVariant(person, this.variants, this.seed);
        if (!id || !variants.has(id)) continue;
        const members = this.assignments.get(id) ?? [];
        members.push(person);
        this.assignments.set(id, members);
      }
      this.sharePosesInLargeCrowds();
      this.invalidate();
    } catch {
      if (signal.aborted) return;
      this.manifest = 'invalid';
      this.failed('manifest', 'invalid');
    }
  }

  private sharePosesInLargeCrowds() {
    // Share poses when far variants alone would take over two thirds of the draw budget.
    // Keep the chosen pose fixed for this venue so camera movement only changes its LOD.
    const groups = [...this.assignments].filter(([, people]) => !people[0].customPerson);
    if (groups.length <= Math.floor(MAX_DETAILED_DRAW_CALLS * 2 / 3)) return;
    const preferred = new Map<string, string>();
    groups.sort(([a, left], [b, right]) =>
      right.length - left.length || a.localeCompare(b));
    for (const [variant, people] of groups) {
      const far = this.versions.get(`${variant}-far`)?.asset;
      if (!far || !this.versions.get(`${variant}-near`)?.asset) continue;
      const shared = preferred.get(far.characterId);
      if (shared === undefined) {
        preferred.set(far.characterId, variant);
        continue;
      }
      this.assignments.get(shared)!.push(...people);
      this.assignments.delete(variant);
      for (const person of people) this.sharedPoses.set(person.id, shared);
    }
  }

  private requestVersions(camera: THREE.Vector3) {
    if (!this.cycle) return;
    const { signal } = this.cycle;
    const requests: Array<{ version: Version; lod: HumanLod; capacity: number }> = [];
    for (const [id, members] of this.assignments) {
      const close = members.some(person =>
        Math.hypot(person.x - camera.x, person.y + 1 - camera.y, person.z - camera.z) <= DETAILED_NEAR_DISTANCE_M);
      for (const lod of close ? ['far', 'near'] as const : ['far'] as const) {
        const key = `${id}-${lod}`;
        const version = this.versions.get(key);
        if (!version) {
          if (members[0].customPerson) continue;
          this.versions.set(key, { asset: null, state: 'missing' });
          this.failed(key, 'missing');
        } else if (version.state === 'invalid' && !version.asset && !version.reported) {
          version.reported = true;
          this.failed(key, 'invalid');
        } else if (version.state === 'unrequested' && (version.asset || version.custom) && !version.pending && !version.atlasKey) {
          version.state = 'loading';
          requests.push({ version, lod, capacity: members.length });
        }
      }
    }
    if (!requests.length) return;
    // Rank requests together when their textures could exceed the resident cap.
    const potentialBytes = [...this.assignments.keys()].reduce((total, id) => {
      for (const lod of ['far', 'near'] as const) {
        const version = this.versions.get(`${id}-${lod}`);
        const limit = lod === 'far' ? MAX_FAR_HUMAN_TEXTURE_SIZE : MAX_NEAR_HUMAN_TEXTURE_SIZE;
        if (version?.asset) total += humanMipBytes(...version.asset.baseColorSize);
        else if (version?.custom) total += humanMipBytes(limit, limit);
      }
      return total;
    }, 0);
    const defer = potentialBytes > this.textureLimit;
    for (const lod of ['far', 'near'] as const) {
      const batch = requests.filter(request => request.lod === lod);
      if (!batch.length) continue;
      if (defer) this.planningAtlases[lod]++;
      void Promise.all(batch.map(({ version, capacity }) =>
        this.prepareVersion(version, capacity, signal, defer))).then(() => {
        if (signal.aborted) return;
        if (defer) this.planningAtlases[lod]--;
        this.invalidate();
      });
    }
  }

  private get textureBytes() {
    return [...this.atlases.values()].reduce((total, atlas) => total + atlas.bytes, 0);
  }

  private reserveAtlas(key: string, imageBytes: Uint8Array<ArrayBuffer>, asset: HumanGeometry, signal: AbortSignal) {
    const old = this.atlases.get(key);
    if (old) {
      old.references++;
      return old;
    }
    const bytes = humanMipBytes(...asset.baseColorSize);
    if (this.textureBytes + bytes > this.textureLimit) {
      return undefined;
    }
    const texture = (async () => {
      const bitmap = await createImageBitmap(new Blob([imageBytes], { type: 'image/png' }),
        { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      if (signal.aborted || bitmap.width !== asset.baseColorSize[0] || bitmap.height !== asset.baseColorSize[1]) {
        bitmap.close();
        throw new Error('Invalid detailed human atlas');
      }
      const map = new THREE.Texture(bitmap);
      map.flipY = false;
      map.colorSpace = THREE.SRGBColorSpace;
      map.needsUpdate = true;
      return map;
    })();
    // The loader can still be importing while bitmap decoding finishes.
    void texture.catch(() => {});
    const atlas = { texture, references: 1, bytes };
    this.atlases.set(key, atlas);
    return atlas;
  }

  private disposeAtlas(atlas: Atlas) {
    void atlas.texture.then(texture => {
      texture.dispose();
      (texture.image as ImageBitmap).close();
    }, () => {});
  }

  private async prepareVersion(version: Version, capacity: number,
                               signal: AbortSignal, deferAtlas: boolean) {
    const { custom, asset, file } = version;
    const source = custom ?? asset!;
    try {
      let bytes: Uint8Array<ArrayBuffer> | null | undefined;
      if (custom) {
        // Refreshes supersede byte lookups. Verified decodes still belong to the venue cycle.
        while (!signal.aborted) {
          const reads = this.customReadCycle;
          try {
            bytes = await this.readCustomBytes(custom.sha256, reads);
          } catch (error) {
            if (reads === this.customReadCycle) throw error;
          }
          if (reads === this.customReadCycle) break;
        }
      } else {
        bytes = await readAsset(this.url(file!), asset!.byteLength, signal);
      }
      if (signal.aborted) return;
      if (!bytes) {
        version.state = 'missing';
        this.failed(source.id, 'missing');
        return;
      }
      const hash = await humanSha256(bytes);
      if (signal.aborted) return;
      if (hash !== source.sha256) throw new Error('Detailed human GLB digest mismatch');
      const { imageBytes, geometry } = inspectHumanGlb(bytes, asset ?? undefined, source.lod);
      if (custom) version.asset = { ...custom, ...geometry };
      const image = new Uint8Array(imageBytes);
      const atlasKey = await humanSha256(image);
      if (signal.aborted) return;
      version.atlasKey = atlasKey;
      version.pending = { bytes, image, capacity };
      if (deferAtlas) version.state = 'unrequested';
      else void this.loadVersion(version, signal);
    } catch {
      if (!signal.aborted) {
        version.state = 'invalid';
        this.failed(source.id, 'invalid');
      }
    }
  }

  private async readCustomBytes(digest: string, reads: Set<() => void>) {
    let canceled = false;
    const read = async () => {
      const attached = await this.resolveBytes?.(digest);
      if (canceled) return;
      const bytes = attached ?? (await getCachedAsset(digest))?.bytes;
      if (canceled || !bytes) return;
      if (bytes.byteLength > MAX_HUMAN_GLB_BYTES) throw new Error('Custom audience GLB exceeds the byte limit');
      return new Uint8Array(bytes);
    };
    let cancel!: () => void;
    const interrupted = new Promise<undefined>(resolve => {
      cancel = () => {
        canceled = true;
        resolve(undefined);
      };
    });
    reads.add(cancel);
    try {
      return await Promise.race([read(), interrupted]);
    } finally {
      reads.delete(cancel);
    }
  }

  private async loadVersion(version: Version, signal: AbortSignal) {
    const { asset, atlasKey, pending } = version;
    if (!asset || !atlasKey || !pending) return;
    const { bytes, image, capacity } = pending;
    const atlas = this.reserveAtlas(atlasKey, image, asset, signal);
    if (!atlas) return;
    version.pending = undefined;
    version.state = 'loading';
    let scene: THREE.Group | undefined;
    try {
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      const texture = await atlas.texture;
      if (signal.aborted) return;
      const loader = new GLTFLoader().register(() => ({ name: 'StageForgeHumanAtlas', loadTexture: () => Promise.resolve(texture) }));
      scene = (await loader.parseAsync(bytes.buffer, '')).scene;
      if (signal.aborted) return;
      const source = validateDecodedHuman(scene, asset, texture);
      const mesh = withExportRole(new THREE.InstancedMesh(source.geometry, source.material, capacity), 'audience');
      mesh.name = `Detailed human ${asset.id}`;
      mesh.matrixAutoUpdate = false;
      mesh.geometry.setAttribute('crowdDancer', crowdDanceAttribute(capacity));
      this.dance.bind(source.material);
      mesh.count = 0;
      mesh.visible = false;
      this.group!.add(mesh);
      version.mesh = mesh;
      version.atlas = atlas;
      version.state = 'ready';
      scene = undefined;
      if (version.custom && this.failures.delete(asset.id) && !this.warning) {
        this.onDisplay({ warning: false, suppression: this.suppression });
      }
      if (!this.offlineSuspended) this.rebindLighting();
      this.invalidate();
    } catch {
      if (!signal.aborted) {
        version.state = 'invalid';
        this.failed(asset.id, 'invalid');
      }
    } finally {
      scene?.traverse(node => {
        if (node instanceof THREE.Mesh) {
          node.geometry.dispose();
          for (const material of Array.isArray(node.material) ? node.material : [node.material]) material.dispose();
        }
      });
      if (!signal.aborted) {
        if (version.atlas !== atlas && --atlas.references === 0) {
          this.atlases.delete(atlasKey);
          this.rankedCamera = null;
          this.disposeAtlas(atlas);
        }
      }
    }
  }

  private select(camera: Pick<THREE.Vector3, 'x' | 'y' | 'z'>, versions: ReadonlyMap<string, Version> = this.versions) {
    return selectDetailedHumans({
      camera, candidates: this.people, current: this.promotion, variants: this.variants, sharedPoses: this.sharedPoses, versions,
      manifest: this.manifest, seed: this.seed, clearance: this.clearance, suppression: this.suppression,
      standingSlotRadius: CROWD_PLACEMENT_ENVELOPE.standing.clearanceRadiusM,
      residentAtlasBytes: new Map([...this.atlases].map(([key, atlas]) => [key, atlas.bytes])),
      textureLimit: this.textureLimit,
    });
  }

  private loadRankedAtlases(camera: THREE.Vector3) {
    if (this.planningAtlases.far || !this.cycle) return;
    // Rank completed far assets while near requests are still in flight.
    const candidates = [...this.versions.values()].filter(version =>
      version.state === 'unrequested' && version.asset && version.atlasKey &&
      (version.asset.lod === 'far' || !this.planningAtlases.near));
    if (!candidates.length || (this.rankedCamera?.equals(camera) && !candidates.some(version => version.pending))) return;
    const residentBytes = this.textureBytes;
    const rankable = new Set(candidates.filter(version => version.pending || this.atlases.has(version.atlasKey!) ||
      residentBytes + humanMipBytes(...version.asset!.baseColorSize) <= this.textureLimit));
    if (!rankable.size) return;
    this.rankedCamera = camera.clone();
    const known = new Map([...this.atlases].map(([key, atlas]) => [key, atlas.bytes]));
    for (const version of rankable) known.set(version.atlasKey!, humanMipBytes(...version.asset!.baseColorSize));
    const allowed = [...known.values()].reduce((total, bytes) => total + bytes, 0) <= this.textureLimit ? known :
      this.select(camera, new Map([...this.versions].map(([id, version]) =>
        [id, version.atlasKey && (rankable.has(version) || version.state === 'loading')
          ? { ...version, state: 'ready' } : version]))).atlasKeys;
    const { signal } = this.cycle;
    for (const version of rankable) {
      if (allowed.has(version.atlasKey!)) {
        if (version.pending) void this.loadVersion(version, signal);
        else {
          const asset = version.asset!;
          const capacity = this.assignments.get(`${asset.characterId}-${asset.poseId}`)!.length;
          version.state = 'loading';
          this.planningAtlases[asset.lod]++;
          void this.prepareVersion(version, capacity, signal, true).then(() => {
            if (signal.aborted) return;
            this.planningAtlases[asset.lod]--;
            this.invalidate();
          });
        }
      }
      // Keep the atlas digest for later ranking and release any unadmitted payload.
      if (version.pending) version.pending = undefined;
    }
  }

  public evaluate(now: number, camera: THREE.Vector3) {
    if (this.offlineSuspended) return;
    if (this.resumeSync) {
      this.resumeSync = false;
      this.lastEval = now;
      return new Map<string, HumanPromotion>();
    }
    if (!this.enabled || !this.group || now - this.lastEval < DETAILED_EVAL_INTERVAL_MS) return;
    this.lastEval = now;
    if (this.suppression) {
      this.summary = null;
      return;
    }
    this.loadRankedAtlases(camera);
    this.requestVersions(camera);
    this.summary = this.select(camera);
    const previous = this.promotion;
    const next = this.summary.promotions;
    if (previous.size === next.size && [...next].every(([id, item]) => {
      const prior = previous.get(id);
      return prior?.asset === item.asset && prior.scale === item.scale &&
        prior.horizontalScale === item.horizontalScale && prior.yaw === item.yaw;
    })) return;
    this.promotion = next;
    this.members.clear();
    for (const person of this.people) {
      const promotion = this.promotion.get(person.id);
      if (!promotion) continue;
      const id = promotion.asset.id;
      const members = this.members.get(id) ?? [];
      if (!members.length) this.members.set(id, members);
      members.push({ person, promotion });
    }
    for (const [id, version] of this.versions) {
      const mesh = version.mesh;
      if (!mesh) continue;
      const members = this.members.get(id) ?? [];
      mesh.count = members.length;
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      mesh.boundingBox ??= new THREE.Box3();
      mesh.boundingBox.makeEmpty();
      const attribute = mesh.geometry.getAttribute('crowdDancer') as THREE.InstancedBufferAttribute;
      for (const [index, { person, promotion }] of members.entries()) {
        this.transform.position.set(person.x, person.y, person.z);
        this.transform.rotation.y = person.rotY + promotion.yaw;
        this.transform.scale.set(promotion.horizontalScale, promotion.scale, promotion.horizontalScale);
        this.transform.updateMatrix();
        mesh.setMatrixAt(index, this.transform.matrix);
        writeCrowdDancer(attribute, index, crowdDancer(person.id, person.z, this.stageFront, person.seated, person.x));
        const margin = promotion.radius;
        mesh.boundingBox.expandByPoint(this.point.set(
          person.x - margin, person.y + promotion.scale * promotion.asset.aabb.min[1], person.z - margin));
        mesh.boundingBox.expandByPoint(this.point.set(
          person.x + margin, person.y + promotion.scale * promotion.asset.aabb.max[1], person.z + margin));
      }
      expandCrowdDanceBounds(mesh);
      attribute.needsUpdate = true;
      mesh.instanceMatrix.needsUpdate = true;
    }
    return previous;
  }

  public hasPromotions() {
    return !this.offlineSuspended && this.promotion.size > 0;
  }

  public isPromoted(id: string | undefined) {
    return !this.offlineSuspended && id !== undefined && this.promotion.has(id);
  }

  public matricesForTest() {
    const matrix = new THREE.Matrix4();
    return [...this.members].flatMap(([id, members]) => {
      const mesh = this.versions.get(id)!.mesh!;
      return members.map(({ person }, index) => {
        mesh.getMatrixAt(index, matrix);
        return { id: person.id, matrix: matrix.toArray() };
      });
    });
  }

  public diagnostics(occupants = this.people.length, camera = { x: 0, y: 1, z: 0 }) {
    let fallback: Partial<Record<HumanDiagnosticFallback, number>> = this.summary?.fallback ?? {};
    if (this.enabled && this.suppression && occupants) fallback = { [this.suppression]: occupants };
    else if (this.enabled && (!this.summary || this.lastEval === -Infinity) && this.people.length) {
      const preview = this.select(camera);
      fallback = {};
      for (const [id, reason] of preview.reasons) {
        if (!this.promotion.has(id)) fallback[reason] = (fallback[reason] ?? 0) + 1;
      }
      for (const id of preview.promotions.keys()) {
        if (!this.promotion.has(id)) fallback['pending-frame'] = (fallback['pending-frame'] ?? 0) + 1;
      }
    }
    return {
      requested: this.enabled, suppression: this.suppression, manifest: this.manifest, warning: this.warning,
      versions: Object.fromEntries([...this.versions].map(([id, item]) => [id, item.state])),
      promoted: this.promotion.size, fallback, batches: this.summary?.batches ?? {},
      promotions: [...this.promotion].map(([id, promotion]) => ({ id, variant: promotion.asset.id, lod: promotion.asset.lod })),
      triangles: this.summary?.triangles ?? 0, draws: this.summary?.draws ?? 0,
      textureBytes: this.textureBytes,
    };
  }
}
