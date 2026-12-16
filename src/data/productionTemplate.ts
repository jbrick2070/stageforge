/**
 * D6 Slice 2: Reusable rig & stage production templates (`.stageforge.template.zip`).
 *
 * Kept strictly lazy so zero bytes enter `index.html` or `xr-show.html` static startup closures.
 * Uses the V2 show-bundle container with `manifest.format = 'stageforge-template'` and no show-schema bump.
 */

import { getCachedAsset, type CachedAssetRecord } from './assetCache';
import {
  createBundleAsset,
  gdtfSpecKey,
  hasBundleAssetData,
  isGdtfBundleAsset,
  type AssetBundleReference,
  type BundleAssetInput,
} from './bundleAssets';
import { addCrowdAssetDigests, type CrowdLayout } from './crowdPlacement';
import type { ShowCameraShot } from './cameraShotTypes';
import {
  makeShowFileAsync,
  normalizeInterchange,
  parseShowFileAsync,
  type NativeStage,
  type ShowControls,
  type ShowInterchange,
  type StageForgeShowFile,
} from './showFile';
import { createShowBundle, openShowBundle, trajectoryAttachment, type OpenShowBundleOptions } from './showBundle';
import type { RigConfig, ShowCue, ShowState } from '../types/show';
import type { CableBookDocument } from '../types/cableBookTypes';
import type { SpectacleDocument } from '../types/spectacleTypes';

export const PRODUCTION_TEMPLATE_SENTINEL = 'stageforge.productionTemplate.v1';
export const PRODUCTION_TEMPLATE_SUFFIX = 'stageforge.template.zip';

const UUID_PATTERN = /^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/;
const REMAP_MEMBER_PREFIXES = ['fixture:', 'span:', 'hang:', 'prop:', 'model:'] as const;
const REMAP_CABLE_TARGET_PREFIXES = ['device:', 'fixture:', 'span:', 'hang:', 'prop:', 'model:'] as const;

export interface CreateProductionTemplateParams {
  rig: RigConfig;
  cues: ShowCue[];
  look: ShowState;
  activeCueId: string | null;
  controls?: ShowControls;
  stage?: NativeStage;
  interchange?: ShowInterchange;
  crowd?: CrowdLayout;
  cameraShots?: readonly ShowCameraShot[];
  spectacle?: SpectacleDocument;
  cableBook?: CableBookDocument;
  bundleAssets?: AssetBundleReference | readonly BundleAssetInput[];
  resolveCachedAsset?: (digest: string) => Promise<CachedAssetRecord | null>;
}

export interface ProductionTemplateArtifact {
  blob: Blob;
  show: StageForgeShowFile;
  embeddedAssets: readonly BundleAssetInput[];
  droppedPassthrough: boolean;
}

export interface InstantiatedProductionTemplate {
  show: StageForgeShowFile;
  assets: readonly BundleAssetInput[];
  warnings: string[];
  idMap: ReadonlyMap<string, string>;
}

function stripTemplateInterchange(interchange?: ShowInterchange): {
  interchange: ShowInterchange | undefined;
  droppedPassthrough: boolean;
} {
  const mvr = interchange?.mvr;
  if (!mvr) return { interchange: undefined, droppedPassthrough: false };
  const droppedPassthrough = Boolean(
    mvr.passthrough?.userData?.length ||
    mvr.passthrough?.auxData?.length ||
    mvr.passthrough?.sceneNodes?.length ||
    (mvr.passthrough?.objectExtras && Object.keys(mvr.passthrough.objectExtras).length > 0),
  );
  const cleaned = normalizeInterchange({
    mvr: {
      ...(mvr.synthetic?.length ? { synthetic: [...mvr.synthetic] } : {}),
      ...(mvr.fixtureSpecs && Object.keys(mvr.fixtureSpecs).length ? { fixtureSpecs: { ...mvr.fixtureSpecs } } : {}),
    },
  });
  return { interchange: cleaned, droppedPassthrough };
}

function stripTemplateAv(av?: NativeStage['av']): NativeStage['av'] {
  if (!av) return undefined;
  return {
    ...(av.projectors ? { projectors: av.projectors.map(p => structuredClone(p)) } : {}),
    ...(av.videoMappings ? {
      videoMappings: av.videoMappings.map((m) => {
        const { source: _dropSource, ...rest } = m;
        return structuredClone(rest);
      }),
    } : {}),
    ...(av.pixelMaps ? { pixelMaps: av.pixelMaps.map(pm => structuredClone(pm)) } : {}),
  };
}

function stripTemplateStage(stage?: NativeStage): NativeStage | undefined {
  if (!stage) return undefined;
  const av = stripTemplateAv(stage.av);
  const next: NativeStage = {
    ...stage,
    walls: stage.walls.map(wall => ({ ...wall })),
    screenEvents: [],
    ...(av ? { av } : {}),
  };
  if (!av) delete next.av;
  return next;
}

function stripTemplateCues(cues: readonly ShowCue[]): ShowCue[] {
  return cues.map(cue => {
    if (cue.screen === undefined) return { ...cue };
    const { screen: _dropped, ...rest } = cue;
    return rest;
  });
}

function collectReferencedTrajectories(spectacle?: SpectacleDocument): Set<string> {
  const ids = new Set<string>();
  for (const group of spectacle?.droneGroups ?? []) {
    if (group.assetId) ids.add(group.assetId);
  }
  for (const program of spectacle?.programs ?? []) {
    for (const track of program.droneTracks ?? []) {
      if (track.trajectoryAssetId) ids.add(track.trajectoryAssetId);
    }
  }
  return ids;
}

async function gatherTemplateAssets(
  show: StageForgeShowFile,
  sourceAssets: readonly BundleAssetInput[],
  resolveCached: (digest: string) => Promise<CachedAssetRecord | null>,
): Promise<BundleAssetInput[]> {
  const embedded: BundleAssetInput[] = [];
  const seenKeys = new Set<string>();
  const addInput = (input: BundleAssetInput) => {
    const key = `${input.entry.role}:${input.entry.id}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    embedded.push(input);
  };

  // 1. GDTF profiles referenced by kept MVR fixtureSpecs.
  const specKeys = new Set(
    Object.values(show.interchange?.mvr?.fixtureSpecs ?? {}).map(({ spec }) => gdtfSpecKey(spec)),
  );
  if (specKeys.size > 0) {
    for (const input of sourceAssets) {
      if (!isGdtfBundleAsset(input.entry) || !specKeys.has(gdtfSpecKey(input.entry.name))) continue;
      if (input.corrupt || !hasBundleAssetData(input)) {
        throw new Error(`Missing or corrupt GDTF profile "${input.entry.name}". Relink it in Show files before saving a production template.`);
      }
      addInput(input);
    }
  }

  // 2. Stage model GLBs and custom audience GLBs (fail closed if any referenced GLB is missing).
  const glbLabels = new Map<string, string>();
  for (const model of show.stage?.layout?.models ?? []) {
    const digest = model.assetSha256.toLowerCase();
    if (!glbLabels.has(digest)) glbLabels.set(digest, `3D model "${model.name}"`);
  }
  const audienceDigests = addCrowdAssetDigests(new Set(), show.crowd);
  for (const digest of audienceDigests) {
    const lower = digest.toLowerCase();
    if (!glbLabels.has(lower)) glbLabels.set(lower, `custom audience 3D model (${lower.slice(0, 12)})`);
  }

  const byGlbDigest = new Map<string, BundleAssetInput>();
  for (const input of sourceAssets) {
    if (input.entry.role === 'venue-prop-glb' && hasBundleAssetData(input) && !input.corrupt) {
      byGlbDigest.set(input.entry.sha256.toLowerCase(), input);
    }
  }

  for (const [digest, label] of glbLabels) {
    const attached = byGlbDigest.get(digest);
    if (attached) {
      addInput(attached);
      continue;
    }
    const cached = await resolveCached(digest);
    if (!cached) {
      throw new Error(`Missing embedded ${label}. Reopen or relink the GLB before saving this production template.`);
    }
    const rawStem = (cached.name || '')
      .trim()
      .replace(/[\\/:\x00-\x1f\x7f]/gu, '_')
      .replace(/\.glb$/iu, '')
      .trim()
      .slice(0, 251);
    const safeName = `${rawStem && rawStem !== '.' && rawStem !== '..' ? rawStem : digest.slice(0, 12)}.glb`;
    const created = await createBundleAsset({
      id: digest,
      role: 'venue-prop-glb',
      name: safeName,
      mime: cached.mime || 'model/gltf-binary',
      required: false,
      provenance: {
        source: 'production-template',
        importedAt: new Date().toISOString(),
        originalName: safeName,
      },
    }, cached.bytes);
    addInput(created);
  }

  // 3. Drone trajectory assets referenced by kept spectacle programs/groups.
  if (show.spectacle?.assets?.length) {
    const requiredTrajIds = collectReferencedTrajectories(show.spectacle);
    const byTrajId = new Map<string, BundleAssetInput>();
    for (const input of sourceAssets) {
      if (input.entry.role === 'drone-trajectory' && hasBundleAssetData(input) && !input.corrupt) {
        byTrajId.set(input.entry.id, input);
      }
    }
    for (const asset of show.spectacle.assets) {
      const required = requiredTrajIds.has(asset.id);
      const attached = byTrajId.get(asset.id);
      if (attached && attached.entry.sha256 === asset.sha256 && attached.entry.bytes === asset.bytes) {
        addInput(attached);
        continue;
      }
      const cached = await resolveCached(asset.sha256);
      if (cached && cached.bytes.byteLength === asset.bytes) {
        const meta = trajectoryAttachment(asset);
        const created = await createBundleAsset({
          id: meta.id,
          role: meta.role,
          name: meta.name,
          mime: meta.mime,
          required: meta.required,
          provenance: meta.provenance,
        }, cached.bytes);
        addInput(created);
        continue;
      }
      if (required) {
        throw new Error(`Missing required drone trajectory asset "${asset.id}". Relink it in Show files before saving this production template.`);
      }
    }
  }

  return embedded;
}

/**
 * Package the current rig, stage, organization, look, cues, and referenced V2 assets into a
 * portable `.stageforge.template.zip` archive. Strips timeline, media, audio LTC, MVR UUIDs,
 * and MVR passthrough XML.
 */
export async function createProductionTemplate(
  params: CreateProductionTemplateParams,
): Promise<ProductionTemplateArtifact> {
  const { interchange, droppedPassthrough } = stripTemplateInterchange(params.interchange);
  const templateStage = stripTemplateStage(params.stage);
  const templateCues = stripTemplateCues(params.cues);
  const templateShow = await makeShowFileAsync(
    params.rig,
    templateCues,
    params.look,
    params.activeCueId,
    params.controls,
    undefined, // strip timeline
    undefined, // strip media
    templateStage,
    interchange,
    params.crowd,
    params.cameraShots,
    params.spectacle ? { spectacle: params.spectacle } : undefined, // strip audioLtc
    params.cableBook,
  );

  const resolveCached = params.resolveCachedAsset ?? ((digest: string) => getCachedAsset(digest));
  let embeddedAssets: BundleAssetInput[];
  if (params.bundleAssets && 'readAll' in params.bundleAssets) {
    const lease = params.bundleAssets.retain();
    try {
      embeddedAssets = await gatherTemplateAssets(templateShow, lease.readAll(), resolveCached);
    } finally {
      lease.release();
    }
  } else {
    embeddedAssets = await gatherTemplateAssets(templateShow, params.bundleAssets ?? [], resolveCached);
  }

  const blob = await createShowBundle(templateShow, new Map(), embeddedAssets, 'stageforge-template');
  return { blob, show: templateShow, embeddedAssets, droppedPassthrough };
}

interface RefCounts {
  unitIds: number;
  layoutIds: number;
  layerIds: number;
  classIds: number;
  members: number;
  laserUnitKeys: number;
  laserTotalKeys: number;
  audioUnitKeys: number;
  audioTotalKeys: number;
  cableDeviceIds: number;
  cableRunIds: number;
  cableUuidTargets: number;
  avProjectorIds: number;
  avMappingIds: number;
  avReceiverIds: number;
  avPixelMapIds: number;
  avPixelMapSourceMappingRefs: number;
}

function countDurableRefs(show: StageForgeShowFile): RefCounts {
  let unitIds = 0;
  for (const pod of show.rig.trussPods) {
    for (const group of pod.fixtures) {
      for (const override of group.unitOverrides ?? []) {
        if (override.unitId) unitIds += 1;
      }
    }
  }
  for (const fx of show.rig.floorFx) {
    for (const override of fx.unitOverrides ?? []) {
      if (override.unitId) unitIds += 1;
    }
  }

  const layout = show.stage?.layout;
  const layoutIds =
    (layout?.trusses?.filter(t => t.id !== undefined).length ?? 0) +
    (layout?.hangs?.filter(h => h.id !== undefined).length ?? 0) +
    (layout?.props?.filter(p => p.id !== undefined).length ?? 0) +
    (layout?.models?.filter(m => m.id !== undefined).length ?? 0);

  const org = show.stage?.organization;
  const layerIds = org?.layers.length ?? 0;
  const classIds = org?.classes.length ?? 0;
  const members = org?.members.length ?? 0;

  let laserUnitKeys = 0;
  let laserTotalKeys = 0;
  let audioUnitKeys = 0;
  let audioTotalKeys = 0;
  const countLook = (look?: Partial<ShowState>) => {
    if (!look) return;
    for (const key of Object.keys(look.laser?.projectors ?? {})) {
      laserTotalKeys += 1;
      if (key.startsWith('unit:')) laserUnitKeys += 1;
    }
    for (const mapping of look.audioMap?.mappings ?? []) {
      const pk = mapping.target?.projectorKey;
      if (pk) {
        audioTotalKeys += 1;
        if (pk.startsWith('unit:')) audioUnitKeys += 1;
      }
    }
  };
  countLook(show.look);
  for (const cue of show.cues) countLook(cue.state);

  const cableBook = show.cableBook;
  const cableDeviceIds = cableBook?.devices.length ?? 0;
  const cableRunIds = cableBook?.runs.length ?? 0;
  let cableUuidTargets = 0;
  const countCableTarget = (target?: string) => {
    if (!target) return;
    if (REMAP_CABLE_TARGET_PREFIXES.some((prefix) => target.startsWith(prefix))) cableUuidTargets += 1;
  };
  for (const run of cableBook?.runs ?? []) {
    countCableTarget(run.from?.target);
    countCableTarget(run.to?.target);
  }
  for (const entry of cableBook?.unitPorts ?? []) countCableTarget(entry.target);

  const av = show.stage?.av;
  const avProjectorIds = av?.projectors?.length ?? 0;
  const avMappingIds = av?.videoMappings?.length ?? 0;
  const avReceiverIds = (av?.videoMappings ?? []).reduce((sum, m) => sum + m.receivers.length, 0);
  const avPixelMapIds = av?.pixelMaps?.length ?? 0;
  const avPixelMapSourceMappingRefs = (av?.pixelMaps ?? []).filter((pm) => pm.source.mappingId !== undefined).length;

  return {
    unitIds, layoutIds, layerIds, classIds, members, laserUnitKeys, laserTotalKeys, audioUnitKeys, audioTotalKeys,
    cableDeviceIds, cableRunIds, cableUuidTargets,
    avProjectorIds, avMappingIds, avReceiverIds, avPixelMapIds, avPixelMapSourceMappingRefs,
  };
}

function remapLookLaserIds<T extends Partial<ShowState>>(
  look: T,
  idMap: ReadonlyMap<string, string>,
): T {
  let next = look;
  const projectors = look.laser?.projectors;
  if (projectors) {
    const rewritten: NonNullable<ShowState['laser']['projectors']> = {};
    let changed = false;
    for (const [key, value] of Object.entries(projectors)) {
      if (key.startsWith('unit:')) {
        const rawId = key.slice(5).toUpperCase();
        const mapped = idMap.get(rawId);
        if (!mapped) {
          throw new Error(`Production template references unknown laser unit ID "${key}".`);
        }
        rewritten[`unit:${mapped}`] = value;
        changed = true;
      } else {
        rewritten[key] = value;
      }
    }
    if (changed) {
      next = { ...next, laser: { ...next.laser!, projectors: rewritten } };
    }
  }
  const mappings = next.audioMap?.mappings;
  if (mappings?.some(m => m.target?.projectorKey?.startsWith('unit:'))) {
    const rewrittenMappings = mappings.map(mapping => {
      const pk = mapping.target?.projectorKey;
      if (!pk || !pk.startsWith('unit:')) return mapping;
      const rawId = pk.slice(5).toUpperCase();
      const mapped = idMap.get(rawId);
      if (!mapped) {
        throw new Error(`Production template audio mapping references unknown laser unit ID "${pk}".`);
      }
      return { ...mapping, target: { ...mapping.target, projectorKey: `unit:${mapped}` } };
    });
    next = { ...next, audioMap: { mappings: rewrittenMappings } };
  }
  return next;
}

/**
 * Purely clone a template's inner show, strip any show-local/passthrough leftovers,
 * mint fresh uppercase UUIDs for all UUID-type durable IDs, and remap every internal reference
 * by exact field and prefix.
 */
export function remapProductionTemplateShow(
  source: StageForgeShowFile,
  mintUuid: () => string = () => crypto.randomUUID().toUpperCase(),
): { show: StageForgeShowFile; idMap: Map<string, string> } {
  const show = structuredClone(source);

  // Defense-in-depth strip of show-specific and foreign-UUID fields even on hand-edited templates.
  delete show.timeline;
  delete show.media;
  delete show.audioLtc;
  if (show.stage) {
    show.stage.screenEvents = [];
    if (show.stage.av?.videoMappings) {
      for (const mapping of show.stage.av.videoMappings) {
        delete mapping.source;
      }
    }
  }
  for (const cue of show.cues) delete cue.screen;
  if (show.interchange) {
    const { interchange } = stripTemplateInterchange(show.interchange);
    if (interchange) show.interchange = interchange;
    else delete show.interchange;
  }

  const beforeCounts = countDurableRefs(show);

  // Pass 1: Collect every existing durable UUID (uppercased) so fresh IDs can never collide with old or new IDs.
  const reserved = new Set<string>();
  const oldIdsInOrder: string[] = [];
  const registerOldId = (raw?: string) => {
    if (!raw) return;
    const upper = raw.toUpperCase();
    if (!reserved.has(upper)) {
      reserved.add(upper);
      oldIdsInOrder.push(upper);
    }
  };

  for (const pod of show.rig.trussPods) {
    for (const group of pod.fixtures) {
      for (const override of group.unitOverrides ?? []) registerOldId(override.unitId);
    }
  }
  for (const fx of show.rig.floorFx) {
    for (const override of fx.unitOverrides ?? []) registerOldId(override.unitId);
  }
  for (const span of show.stage?.layout?.trusses ?? []) registerOldId(span.id);
  for (const hang of show.stage?.layout?.hangs ?? []) registerOldId(hang.id);
  for (const prop of show.stage?.layout?.props ?? []) registerOldId(prop.id);
  for (const model of show.stage?.layout?.models ?? []) registerOldId(model.id);
  for (const layer of show.stage?.organization?.layers ?? []) registerOldId(layer.id);
  for (const cls of show.stage?.organization?.classes ?? []) registerOldId(cls.id);
  for (const wall of show.stage?.venue?.shell?.walls ?? []) {
    registerOldId(wall.id);
    for (const op of wall.openings ?? []) registerOldId(op.id);
  }
  for (const block of show.stage?.venue?.seating?.blocks ?? []) {
    registerOldId(block.id);
    for (const aisle of block.aisles ?? []) registerOldId(aisle.id);
    for (const spot of block.wheelchairSpots ?? []) registerOldId(spot.id);
  }
  for (const target of show.stage?.venue?.sightlines?.targets ?? []) registerOldId(target.id);
  for (const vp of show.stage?.venue?.sightlines?.viewpoints ?? []) {
    registerOldId(vp.id);
    // Register dangling blockId / wheelchairSpotId references before remapping so instantiation never throws.
    if (vp.seatRef?.blockId) registerOldId(vp.seatRef.blockId);
    if (vp.wheelchairSpotId) registerOldId(vp.wheelchairSpotId);
  }
  for (const stair of show.stage?.venue?.stairs ?? []) registerOldId(stair.id);
  for (const ramp of show.stage?.venue?.ramps ?? []) registerOldId(ramp.id);
  for (const drape of show.stage?.venue?.drapes ?? []) registerOldId(drape.id);
  for (const projector of show.stage?.av?.projectors ?? []) {
    registerOldId(projector.id);
    if (projector.mappingId) registerOldId(projector.mappingId);
  }
  for (const mapping of show.stage?.av?.videoMappings ?? []) {
    registerOldId(mapping.id);
    for (const receiver of mapping.receivers) registerOldId(receiver.id);
  }
  for (const pm of show.stage?.av?.pixelMaps ?? []) {
    registerOldId(pm.id);
    // Register even dangling mappingId references before remapping so instantiation never throws.
    if (pm.source.mappingId) registerOldId(pm.source.mappingId);
  }
  const registerCableTargetUuid = (target?: string) => {
    if (!target) return;
    for (const prefix of REMAP_CABLE_TARGET_PREFIXES) {
      if (target.startsWith(prefix)) {
        const body = target.slice(prefix.length).toUpperCase();
        if (!UUID_PATTERN.test(body)) {
          throw new Error(`Production template has a non-UUID cable target "${target}".`);
        }
        // Register even dangling UUID targets so they receive fresh UUIDs and remain visibly dangling without throwing.
        registerOldId(body);
        break;
      }
    }
  };
  if (show.cableBook) {
    for (const device of show.cableBook.devices) registerOldId(device.id);
    for (const run of show.cableBook.runs) {
      registerOldId(run.id);
      registerCableTargetUuid(run.from?.target);
      registerCableTargetUuid(run.to?.target);
    }
    for (const entry of show.cableBook.unitPorts ?? []) {
      registerCableTargetUuid(entry.target);
    }
  }

  // Pass 2: Mint fresh unique uppercase UUIDs.
  const idMap = new Map<string, string>();
  const allocateFresh = () => {
    for (let attempt = 0; attempt < 32; attempt += 1) {
      const candidate = mintUuid().toUpperCase();
      if (!UUID_PATTERN.test(candidate)) {
        throw new Error(`Invalid minted UUID "${candidate}".`);
      }
      if (!reserved.has(candidate)) {
        reserved.add(candidate);
        return candidate;
      }
    }
    throw new Error('Could not allocate a unique durable ID for template instantiation.');
  };
  for (const oldId of oldIdsInOrder) {
    idMap.set(oldId, allocateFresh());
  }

  const requireMapped = (raw: string, context: string) => {
    const mapped = idMap.get(raw.toUpperCase());
    if (!mapped) throw new Error(`Production template has an unmapped ${context} reference "${raw}".`);
    return mapped;
  };

  // Pass 3: Rewrite durable UUID fields and exact-prefix cross-references.
  for (const pod of show.rig.trussPods) {
    for (const group of pod.fixtures) {
      for (const override of group.unitOverrides ?? []) {
        if (override.unitId) override.unitId = requireMapped(override.unitId, 'fixture unitId');
      }
    }
  }
  for (const fx of show.rig.floorFx) {
    for (const override of fx.unitOverrides ?? []) {
      if (override.unitId) override.unitId = requireMapped(override.unitId, 'floor fixture unitId');
    }
  }

  if (show.stage?.layout) {
    for (const span of show.stage.layout.trusses ?? []) {
      if (span.id !== undefined) span.id = requireMapped(span.id, 'layout truss');
    }
    for (const hang of show.stage.layout.hangs ?? []) {
      if (hang.id !== undefined) hang.id = requireMapped(hang.id, 'layout hang');
    }
    for (const prop of show.stage.layout.props ?? []) {
      if (prop.id !== undefined) prop.id = requireMapped(prop.id, 'layout prop');
    }
    for (const model of show.stage.layout.models ?? []) {
      model.id = requireMapped(model.id, 'layout model');
    }
  }

  if (show.stage?.organization) {
    const org = show.stage.organization;
    for (const layer of org.layers) {
      layer.id = requireMapped(layer.id, 'layer');
      if (layer.parentId !== undefined) {
        layer.parentId = requireMapped(layer.parentId, 'layer parentId');
      }
    }
    for (const cls of org.classes) {
      cls.id = requireMapped(cls.id, 'class');
    }
    for (const member of org.members) {
      if (member.layerId !== undefined) {
        member.layerId = requireMapped(member.layerId, 'member layerId');
      }
      if (member.classIds) {
        member.classIds = member.classIds.map(cid => requireMapped(cid, 'member classId'));
      }
      for (const prefix of REMAP_MEMBER_PREFIXES) {
        if (member.object.startsWith(prefix)) {
          const oldId = member.object.slice(prefix.length);
          member.object = prefix + requireMapped(oldId, `organization member (${prefix})`);
          break;
        }
      }
    }
  }

  if (show.stage?.venue) {
    for (const wall of show.stage.venue.shell?.walls ?? []) {
      wall.id = requireMapped(wall.id, 'venue wall');
      for (const op of wall.openings ?? []) {
        op.id = requireMapped(op.id, 'venue opening');
      }
    }
    for (const block of show.stage.venue.seating?.blocks ?? []) {
      block.id = requireMapped(block.id, 'venue seating block');
      for (const aisle of block.aisles ?? []) {
        aisle.id = requireMapped(aisle.id, 'venue seating aisle');
      }
      for (const spot of block.wheelchairSpots ?? []) {
        spot.id = requireMapped(spot.id, 'venue wheelchair spot');
      }
    }
    for (const target of show.stage.venue.sightlines?.targets ?? []) {
      target.id = requireMapped(target.id, 'venue sightline target');
    }
    for (const vp of show.stage.venue.sightlines?.viewpoints ?? []) {
      vp.id = requireMapped(vp.id, 'venue sightline viewpoint');
      if (vp.seatRef?.blockId) vp.seatRef.blockId = requireMapped(vp.seatRef.blockId, 'venue sightline seat block');
      if (vp.wheelchairSpotId) vp.wheelchairSpotId = requireMapped(vp.wheelchairSpotId, 'venue sightline wheelchair spot');
    }
    for (const stair of show.stage.venue.stairs ?? []) {
      stair.id = requireMapped(stair.id, 'venue stair');
    }
    for (const ramp of show.stage.venue.ramps ?? []) {
      ramp.id = requireMapped(ramp.id, 'venue ramp');
    }
    for (const drape of show.stage.venue.drapes ?? []) {
      drape.id = requireMapped(drape.id, 'venue drape');
    }
  }

  if (show.stage?.av) {
    for (const projector of show.stage.av.projectors ?? []) {
      projector.id = requireMapped(projector.id, 'AV projector');
      if (projector.mappingId) {
        projector.mappingId = requireMapped(projector.mappingId, 'AV projector mappingId');
      }
    }
    for (const mapping of show.stage.av.videoMappings ?? []) {
      mapping.id = requireMapped(mapping.id, 'AV video mapping');
      for (const receiver of mapping.receivers) {
        receiver.id = requireMapped(receiver.id, 'AV video receiver');
      }
    }
    for (const pm of show.stage.av.pixelMaps ?? []) {
      pm.id = requireMapped(pm.id, 'AV pixel map');
      if (pm.source.mappingId) {
        pm.source.mappingId = requireMapped(pm.source.mappingId, 'AV pixel map source.mappingId');
      }
    }
  }

  if (show.cableBook) {
    const remapCableTarget = (target: string): string => {
      for (const prefix of REMAP_CABLE_TARGET_PREFIXES) {
        if (target.startsWith(prefix)) {
          return prefix + requireMapped(target.slice(prefix.length), `cable target (${prefix})`);
        }
      }
      return target;
    };
    for (const device of show.cableBook.devices) {
      device.id = requireMapped(device.id, 'cable device');
    }
    for (const run of show.cableBook.runs) {
      run.id = requireMapped(run.id, 'cable run');
      if (run.from) run.from.target = remapCableTarget(run.from.target);
      if (run.to) run.to.target = remapCableTarget(run.to.target);
    }
    for (const entry of show.cableBook.unitPorts ?? []) {
      entry.target = remapCableTarget(entry.target);
    }
  }

  show.look = remapLookLaserIds(show.look, idMap);
  show.cues = show.cues.map(cue => ({
    ...cue,
    state: remapLookLaserIds(cue.state, idMap),
  }));

  const afterCounts = countDurableRefs(show);
  for (const key of Object.keys(beforeCounts) as (keyof RefCounts)[]) {
    if (beforeCounts[key] !== afterCounts[key]) {
      throw new Error(`Production template remap integrity check failed (${key}: ${beforeCounts[key]} -> ${afterCounts[key]}).`);
    }
  }

  return { show, idMap };
}

/**
 * Parse a `.stageforge.template.zip` archive from bytes, mint fresh durable IDs, remap internal
 * references, and strictly re-validate the resulting show before returning.
 */
export async function instantiateProductionTemplate(
  archive: Uint8Array,
  options?: OpenShowBundleOptions & { mintUuid?: () => string },
): Promise<InstantiatedProductionTemplate> {
  const bundle = await openShowBundle(archive, { ...options, allowTemplate: true });
  if (bundle.manifestFormat !== 'stageforge-template') {
    throw new Error('Choose a StageForge production template (.stageforge.template.zip).');
  }
  const { show: remapped, idMap } = remapProductionTemplateShow(bundle.show, options?.mintUuid);
  const validated = await parseShowFileAsync(JSON.stringify(remapped));
  return {
    show: validated,
    assets: bundle.assets,
    warnings: bundle.warnings,
    idMap,
  };
}
