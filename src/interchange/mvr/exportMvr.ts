import { exchangeOrganizationName, orderedOrganizationEntries, trussOrganizationKey } from '../../data/stageOrganization';
import { stageExportOrganization, stageExportScopeLabel, type StageExportScope } from '../../data/stageExportScope';
import { fixtureInterchangeKey, fixtureScope } from '../../data/dmxPatch';
import {
  normalizeInterchange,
  type MvrFixtureSpec,
  type MvrPassthrough,
  type NativeStage,
  type ShowInterchange,
} from '../../data/showFile';
import type { PlanPoint, RigConfig, TrussPodConfig } from '../../types/show';
import { getPlatforms, stageSurfaceHeight } from '../../data/stageDesign';
import { modelScaledDimensions, modelWorldY } from '../../data/stageModels';
import { hasV30StageContent, hasV31StageContent, hasVenueV5Content, layoutObjects, normalizeStageWallZeros, pruneNativeStage, resolveStudioGeometry } from '../../data/studioGeometry';
import { effectiveHangs, planWalls } from '../../data/stagePlan';
import { fixtureUnitOverrideLevel, placeFixtures, supportsFixtureFocus, type FixturePlacement } from '../../data/fixturePlacement';
import { absoluteDmxAddress, hasExtendedDmx } from '../../data/dmxUniverses';
import { focusMarks } from '../../engine/focusAim';
import { isRootName, MAX_ARCHIVE_BYTES, MAX_ENTRIES, writeArchive, utf8, type ArchiveEntry } from './archive';
import { IDENTITY, matrixText, poseMatrix, toMvrPoint, wallPoseMatrix, type MvrMatrix } from './coords';
import { MODE_NAME, profileArchive, profileFor, PROFILES, readGdtf, singleBreakGdtfMode, type GdtfSummary } from './gdtf';
import { boxGlb } from './glb';
import { uuidV5 } from './uuid';
import { attr, buildXml, child, list, parseXml, text, type XmlNode } from './xml';

/**
 * Lossless re-import: the full StageForge rig, stage and interchange metadata travel as an extra
 * root file in the archive, flagged by an empty provider marker in UserData. (MVR 1.6's XSD gives
 * UserData/Data an empty content model, so keeping the payload out of the XML keeps the scene
 * strictly valid.)
 */
export const PAYLOAD_PROVIDER = 'StageForge';
export const PAYLOAD_FILE = 'StageForge_show.json';

export interface MvrPayload {
  format: 'stageforge-mvr';
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
  rig: RigConfig;
  stage?: NativeStage;
  interchange?: ShowInterchange;
}

export interface MvrExportResult {
  bytes: Uint8Array;
  interchange: ShowInterchange;
  notes: string[];
}

export const UUID_CANONICAL = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;

/** StageForge's deterministic object UUID for a key, upper case as MVR files write it. */
export const stageforgeUuid = (name: string) => uuidV5(name).toUpperCase();

/** Resolve an object's persisted MVR UUID from interchange metadata, falling back to deterministic v5. */
export function resolveUuid(key: string, interchange?: ShowInterchange, seed = key): string {
  const stored = interchange?.mvr?.uuids?.[key];
  return stored && UUID_CANONICAL.test(stored) ? stored : stageforgeUuid(seed);
}

/** UUID key of a fixture unit; JSON keeps IDs containing ':' from colliding. */
export const fixtureKey = (unit: Pick<FixturePlacement, 'podId' | 'group' | 'index'>) =>
  fixtureInterchangeKey(fixtureScope(unit.podId), unit.group.id, unit.index);

export interface ExportedFixtureNumbers {
  fixtureId: string;
  fixtureIdNumeric: number;
  unitNumber: number;
  customId: string;
}

/** Console fixture numbering written by MVR export, shared with import preflight. */
export function fixtureNumbers(rig: RigConfig): Map<string, ExportedFixtureNumbers> {
  const out = new Map<string, ExportedFixtureNumbers>();
  placeFixtures(rig).forEach((unit, n) => {
    const id = String(n + 1);
    out.set(fixtureKey(unit), {
      fixtureId: unit.fixtureId ?? id,
      fixtureIdNumeric: n + 1,
      unitNumber: unit.index + 1,
      customId: id,
    });
  });
  return out;
}

/** MVR 1.6 XSD child-element sequence order for <Fixture>. */
export const FIXTURE_XSD_ORDER = [
  'Matrix', 'Classing', 'GDTFSpec', 'GDTFMode',
  'Focus', 'CastShadow', 'DMXInvertPan', 'DMXInvertTilt', 'Position', 'Function', 'ChildPosition',
  'FixtureID', 'FixtureIDNumeric', 'UnitNumber', 'Container',
  'Addresses', 'CIEColor', 'Color', 'FixtureTypeId', 'CustomIdType', 'CustomId',
  'Overwrites', 'Connections', 'Mappings', 'Gobo', 'ChildList', 'CustomCommands', 'Protocols', 'Alignments',
] as const;

/** XSD-valid optional <Fixture> child elements preserved via objectExtras (never ChildList or StageForge-owned fields). */
export const FIXTURE_EXTRA_TAGS = new Set<string>([
  'Focus', 'CastShadow', 'DMXInvertPan', 'DMXInvertTilt', 'Position', 'Function', 'ChildPosition',
  'Container', 'CIEColor', 'Color', 'FixtureTypeId',
  'Overwrites', 'Connections', 'Mappings', 'Gobo', 'CustomCommands', 'Protocols', 'Alignments',
]);

const AUX_ALLOWED_TAGS = new Set(['Symdef', 'Position', 'MappingDefinition', 'Class']);
const SCENE_NODE_ALLOWED_TAGS = new Set([
  'Support', 'Projector', 'FocusPoint', 'GroupObject', 'Fixture', 'Truss', 'VideoScreen', 'SceneObject',
]);
const FRAGMENT_LIMITS = { maxBytes: 262_144 * 4, maxDepth: 32, maxElements: 10_000 };
const GENERIC_GDTF_FILES = new Set(Object.values(PROFILES).map((p) => p.file.toLowerCase()));

const RAD_TO_DEG = 180 / Math.PI;
const mm = (n: number) => Math.round(n * 1000);

const CLASSES = ['Lighting', 'Rigging', 'Video', 'Audio', 'Staging', 'Scenery', 'Focus'] as const;
type ClassName = (typeof CLASSES)[number];
const classUuid = (name: ClassName) => stageforgeUuid(`class:${name}`);

/** Object fields in the XSD's sequence order for Truss, VideoScreen and SceneObject. */
function placed(name: string, uuid: string, matrix: MvrMatrix, cls: ClassName, geometries: XmlNode, fixtureId = '', numeric = 0): XmlNode {
  return {
    '@_uuid': uuid, '@_name': name,
    Matrix: matrixText(matrix),
    Classing: classUuid(cls),
    Geometries: geometries,
    FixtureID: fixtureId,
    FixtureIDNumeric: String(numeric),
  };
}

/** Straight spans of a truss in its local plan frame (rings become 16 chords). */
function spans(pod: TrussPodConfig): Array<[PlanPoint, PlanPoint]> {
  const r = pod.width / 2;
  const points: PlanPoint[] = pod.shape === 'path' ? pod.path ?? []
    : pod.shape === 'circle' ? Array.from({ length: 17 }, (_, i) => ({ x: r * Math.cos((i / 16) * 2 * Math.PI), z: r * Math.sin((i / 16) * 2 * Math.PI) }))
    : pod.shape === 'chevron' ? [{ x: -r, z: -r * Math.tan(0.36) }, { x: 0, z: 0 }, { x: r, z: -r * Math.tan(0.36) }]
    : [{ x: -r, z: 0 }, { x: r, z: 0 }];
  const out: Array<[PlanPoint, PlanPoint]> = [];
  for (let i = 1; i < points.length; i++) {
    if (Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z) > 0.001) out.push([points[i - 1], points[i]]);
  }
  return out;
}

/** Parse a single-root XML fragment into { tag, value } if valid and within tight fragment bounds. */
function parseSingleFragment(fragment: string): { tag: string; value: unknown } | undefined {
  let doc: XmlNode;
  try {
    doc = parseXml(fragment, FRAGMENT_LIMITS);
  } catch {
    return undefined;
  }
  const keys = Object.keys(doc);
  if (keys.length !== 1) return undefined;
  const tag = keys[0];
  const raw = doc[tag];
  if (Array.isArray(raw)) {
    if (raw.length !== 1) return undefined;
    return { tag, value: raw[0] };
  }
  return { tag, value: raw };
}

/**
 * Remap any `@_uuid` inside a parsed passthrough node tree that collides with `usedUuids`
 * so the node (and any GroupObject siblings/children) is preserved with unique UUIDs.
 */
function remapCollidingUuids(
  node: unknown,
  usedUuids: Set<string>,
  onRemap: () => void,
  depth = 0,
): void {
  if (!node || typeof node !== 'object' || depth > 32) return;
  if (Array.isArray(node)) {
    for (const item of node) remapCollidingUuids(item, usedUuids, onRemap, depth + 1);
    return;
  }
  const record = node as XmlNode;
  const u = attr(record, 'uuid')?.toUpperCase();
  if (u) {
    if (usedUuids.has(u)) {
      let seq = 1;
      let next = stageforgeUuid(`passthrough-remap:${u}:${seq}`);
      while (usedUuids.has(next)) next = stageforgeUuid(`passthrough-remap:${u}:${++seq}`);
      record['@_uuid'] = next;
      usedUuids.add(next);
      onRemap();
    } else {
      usedUuids.add(u);
    }
  }
  for (const [k, v] of Object.entries(record)) {
    if (!k.startsWith('@_') && v && typeof v === 'object') remapCollidingUuids(v, usedUuids, onRemap, depth + 1);
  }
}

function collectForeignFocusIds(node: unknown, ids: Set<string>) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) collectForeignFocusIds(child, ids);
    return;
  }
  for (const [tag, value] of Object.entries(node)) {
    if (tag === 'FocusPoint') {
      for (const focus of Array.isArray(value) ? value : [value]) {
        const id = attr(focus as XmlNode, 'uuid')?.toUpperCase();
        if (id && UUID_CANONICAL.test(id)) ids.add(id);
      }
    }
    collectForeignFocusIds(value, ids);
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Copy archive resources referenced by a passthrough node (Geometry3D/@fileName, GDTFSpec) when
 * available in `bundleResource`. Removes unbundled Geometry3D references and falls back dangling
 * passthrough Fixture GDTFSpecs to a bundled generic profile so the archive stays self-consistent.
 */
function reconcilePassthroughResources(
  node: unknown,
  bundleResource: (fileName: string) => string | undefined,
  fallbackGdtf: () => { spec: string; mode: string },
  onMissing: () => void,
  depth = 0,
): void {
  if (!node || typeof node !== 'object' || depth > 32) return;
  if (Array.isArray(node)) {
    for (const item of node) reconcilePassthroughResources(item, bundleResource, fallbackGdtf, onMissing, depth + 1);
    return;
  }
  const record = node as XmlNode;
  if (record.Geometry3D !== undefined) {
    const rawGeo3d = record.Geometry3D;
    const items = Array.isArray(rawGeo3d) ? rawGeo3d : [rawGeo3d];
    const kept: unknown[] = [];
    for (const geo of items) {
      const ref = attr(geo, 'fileName');
      if (!ref) {
        kept.push(geo);
        continue;
      }
      const bundled = bundleResource(ref);
      if (bundled) {
        (geo as XmlNode)['@_fileName'] = bundled;
        kept.push(geo);
      } else {
        onMissing();
      }
    }
    if (kept.length) record.Geometry3D = kept;
    else delete record.Geometry3D;
  }
  const spec = text(record, 'GDTFSpec');
  if (spec) {
    const bundled = bundleResource(spec) ?? bundleResource(`${spec}.gdtf`);
    if (bundled) {
      record.GDTFSpec = bundled;
    } else {
      const fb = fallbackGdtf();
      record.GDTFSpec = fb.spec;
      if (Object.hasOwn(record, 'GDTFMode')) record.GDTFMode = fb.mode;
      onMissing();
    }
  }
  for (const [k, v] of Object.entries(record)) {
    if (!k.startsWith('@_') && k !== 'Geometry3D' && v && typeof v === 'object') {
      reconcilePassthroughResources(v, bundleResource, fallbackGdtf, onMissing, depth + 1);
    }
  }
}

/** Export a StageForge rig to MVR 1.6 and return the bytes alongside persisted interchange metadata. */
export function exportMvrDocument(
  sourceRig: RigConfig,
  stage?: NativeStage,
  providerVersion = '1',
  interchange?: ShowInterchange,
  resources?: ReadonlyMap<string, Uint8Array>,
  scope?: StageExportScope,
): MvrExportResult {
  const customModels = stage?.layout?.models ?? [];
  const visibleModels = scope ? customModels.filter(model => !scope.hidden.has(`model:${model.id}`)) : customModels;
  const passthroughSource = scope ? undefined : interchange?.mvr?.passthrough;
  const payloadStage = (() => {
    const normalized = normalizeStageWallZeros(stage);
    if (!normalized || !customModels.length) return normalized;
    const nextLayout = normalized.layout ? { ...normalized.layout } : undefined;
    if (nextLayout) delete nextLayout.models;
    const nextOrg = normalized.organization ? {
      ...normalized.organization,
      members: normalized.organization.members.filter(m => !m.object.startsWith('model:')),
    } : undefined;
    return pruneNativeStage({
      ...normalized,
      ...(nextLayout && Object.keys(nextLayout).length ? { layout: nextLayout } : { layout: undefined }),
      ...(nextOrg ? { organization: nextOrg } : {}),
    });
  })();
  const overrideLevel = fixtureUnitOverrideLevel(sourceRig);
  const layoutIds = new Set(layoutObjects(payloadStage?.layout).flatMap(item => item.id ? [item.id] : []));
  const organization = stageExportOrganization(stage?.organization, scope);
  const hasAvV31 = hasV31StageContent(payloadStage);
  const hasAvV30 = hasV30StageContent(payloadStage);
  const hasVenueV5 = hasVenueV5Content(payloadStage?.venue);
  const hasVenue = Boolean(payloadStage?.venue);
  const payloadVersion = hasAvV31 ? 10 : hasAvV30 ? 9 : hasVenueV5 ? 8 : hasVenue ? 7 : organization ? 6 : layoutIds.size ? 5 : overrideLevel === 2 ? 4 : overrideLevel === 1 ? 3 : hasExtendedDmx(sourceRig) ? 2 : 1;
  const { rig, props: layoutProps } = resolveStudioGeometry(sourceRig, stage?.layout);
  const files = new Map<string, Uint8Array>();
  const filesLower = new Map<string, string>();
  const addFile = (name: string, data: Uint8Array): string => {
    const lower = name.toLowerCase();
    const existing = filesLower.get(lower);
    if (existing) return existing;
    files.set(name, data);
    filesLower.set(lower, name);
    return name;
  };
  const glb = (name: string, make: () => Uint8Array) => {
    const lower = name.toLowerCase();
    if (!filesLower.has(lower)) addFile(name, make());
    return { Geometry3D: [{ '@_fileName': filesLower.get(lower)! }] };
  };

  const resourceIndex = new Map<string, { name: string; data: Uint8Array }>();
  if (resources) {
    for (const [resName, data] of resources) {
      const base = resName.split(/[\\/]/).pop() ?? '';
      if (!isRootName(base)) continue;
      const lower = base.toLowerCase();
      if (lower === 'generalscenedescription.xml' || lower === PAYLOAD_FILE.toLowerCase()) continue;
      if (!resourceIndex.has(lower)) resourceIndex.set(lower, { name: base, data });
    }
  }
  const bundleResource = (fileName: string): string | undefined => {
    const base = fileName.trim().split(/[\\/]/).pop() ?? '';
    if (!base) return undefined;
    const hit = resourceIndex.get(base.toLowerCase());
    if (!hit) return undefined;
    const hitLower = hit.name.toLowerCase();
    const existingName = filesLower.get(hitLower);
    const reservedGeneric = GENERIC_GDTF_FILES.has(hitLower) || /^stageforge@.*_\d+ch\.gdtf$/.test(hitLower);
    if (!existingName && !reservedGeneric) return addFile(hit.name, hit.data);
    if (existingName && sameBytes(files.get(existingName)!, hit.data)) return existingName;
    // Collision with a StageForge-generated file or reserved generic profile name: store under a unique prefix.
    let seq = 1;
    let renamed = `res-${seq}-${hit.name}`;
    while (filesLower.has(renamed.toLowerCase())) {
      if (sameBytes(files.get(filesLower.get(renamed.toLowerCase())!)!, hit.data)) return filesLower.get(renamed.toLowerCase())!;
      renamed = `res-${++seq}-${hit.name}`;
    }
    return addFile(renamed, hit.data);
  };

  const notes: string[] = scope ? [stageExportScopeLabel(scope)] : [];
  const emittedUuids: Record<string, string> = {};
  const usedUuids = new Set<string>();
  const fixtures = placeFixtures(rig);
  const reservedIds = new Set(fixtures.filter(unit => UUID_CANONICAL.test(unit.unitId)).map(unit => unit.unitId));
  for (const id of layoutIds) reservedIds.add(id);
  const foreignNodes = (passthroughSource?.sceneNodes ?? []).map(xml => ({ xml, parsed: parseSingleFragment(xml) }));
  for (const { parsed } of foreignNodes) {
    if (parsed) collectForeignFocusIds({ [parsed.tag]: parsed.value }, reservedIds);
  }
  const claimUuid = (key: string, id?: string, seed = key, remember = true): string => {
    let candidate = id ?? resolveUuid(key, interchange, seed);
    let suffix = 0;
    while (usedUuids.has(candidate) || (!id && reservedIds.has(candidate))) {
      candidate = stageforgeUuid(`${seed}#${++suffix}`);
    }
    usedUuids.add(candidate);
    if (remember) emittedUuids[key] = candidate;
    return candidate;
  };

  const layerUuid = claimUuid('layer:stageforge');
  const authoredLayers = orderedOrganizationEntries(organization?.layers ?? []);
  const authoredClasses = orderedOrganizationEntries(organization?.classes ?? []);
  const claimOrganizationUuid = (key: string) => claimUuid(key, undefined, key, false);
  const authoredLayerIds = new Map(authoredLayers.map(layer => [layer.id, claimOrganizationUuid('layer:authored:' + layer.id)]));
  const authoredClassIds = new Map(authoredClasses.map(entry => [entry.id, claimOrganizationUuid('class:authored:' + entry.id)]));
  const objectMembership = new Map(organization?.members.map(member => [member.object, member]));
  const membershipByUuid = new Map<string, NonNullable<NativeStage['organization']>['members'][number]>();
  const organizedUuid = (object: string, uuid: string) => {
    const membership = objectMembership.get(object);
    if (membership) membershipByUuid.set(uuid, membership);
    return uuid;
  };
  const syntheticPods = new Set(interchange?.mvr?.synthetic ?? []);
  const keptSynthetic: string[] = [];
  const keptSpecs: Record<string, MvrFixtureSpec> = {};
  const keptObjectExtras: Record<string, string[]> = {};

  type SceneBucket = 'FocusPoint' | 'SceneObject' | 'Truss' | 'VideoScreen' | 'Fixture' | 'Support' | 'Projector' | 'GroupObject';
  const children: Record<SceneBucket, XmlNode[]> = {
    FocusPoint: [], SceneObject: [], Truss: [], VideoScreen: [], Fixture: [], Support: [], Projector: [], GroupObject: [],
  };

  const visibleFocus = scope && new Set(fixtures
    .filter(unit => !scope.hidden.has(`fixture:${unit.unitId}`) && supportsFixtureFocus(unit.group.type))
    .map(unit => unit.focusMarkId));
  const focusUuids = new Map<string, string>();
  for (const mark of focusMarks(rig)) {
    if (visibleFocus && !visibleFocus.has(mark.id)) continue;
    const uuid = claimUuid(`focus:${mark.id}`);
    focusUuids.set(mark.id, uuid);
    children.FocusPoint.push({
      '@_uuid': uuid, '@_name': mark.name,
      Matrix: matrixText(poseMatrix({ x: mark.x, y: mark.y, z: mark.z }, 0)),
      Classing: classUuid('Focus'),
      Geometries: '',
    });
  }

  for (const deck of getPlatforms(rig)) {
    if (scope?.hidden.has(`deck:${deck.id}`)) continue;
    const file = `deck-${mm(deck.width)}x${mm(deck.depth)}x${mm(deck.height)}.glb`;
    children.SceneObject.push(placed(deck.name, organizedUuid(`deck:${deck.id}`, claimUuid(`deck:${deck.id}`)), poseMatrix({ x: deck.x, y: 0, z: deck.z }, 0), 'Staging',
      glb(file, () => boxGlb(deck.width, deck.height, deck.depth, { base: true, color: [0.17, 0.32, 0.3] }))));
  }

  for (const prop of rig.props ?? []) {
    if (scope?.hidden.has(`scenery:${prop.id}`)) continue;
    const size = 1.5 * prop.scale, tall = 2.2 * prop.scale;
    const file = `scenery-${prop.kind}-${mm(size)}.glb`;
    const y = stageSurfaceHeight(rig, prop.x, prop.z);
    children.SceneObject.push(placed(`Scenery ${prop.kind}`, organizedUuid(`scenery:${prop.id}`, claimUuid(`scenery:${prop.id}`)), poseMatrix({ x: prop.x, y, z: prop.z }, prop.rotation), 'Scenery',
      glb(file, () => boxGlb(size, tall, size, { base: true, color: [0.6, 0.5, 0.75] }))));
  }
  layoutProps.forEach((prop, i) => {
    if (scope?.hidden.has(`prop:${prop.id}`)) return;
    const file = `prop-${prop.type}-${mm(prop.height)}.glb`;
    const y = stageSurfaceHeight(rig, prop.x, prop.z);
    children.SceneObject.push(placed(`${prop.type === 'inflatable' ? 'Inflatable' : 'Scenic'} prop ${i + 1}`, organizedUuid(`prop:${prop.id}`, claimUuid(`prop:${prop.id ?? i}`, prop.id)),
      poseMatrix({ x: prop.x, y, z: prop.z }, 0), 'Scenery',
      glb(file, () => boxGlb(1, prop.height, 1, { base: true, color: [0.76, 0.6, 0.92] }))));
  });
  for (const model of visibleModels) {
    const dims = modelScaledDimensions(model);
    const file = `model-box-${mm(dims.width)}x${mm(dims.depth)}x${mm(dims.height)}.glb`;
    const y = modelWorldY(rig, model);
    children.SceneObject.push(placed(
      model.name,
      organizedUuid(`model:${model.id}`, claimUuid(`model:${model.id}`, undefined, `model:${model.id}`, false)),
      poseMatrix({ x: model.x, y, z: model.z }, model.yaw),
      'Scenery',
      glb(file, () => boxGlb(dims.width, dims.height, dims.depth, { base: true, color: [0.52, 0.66, 0.78] })),
    ));
  }
  if (visibleModels.length) {
    notes.push(
      `Exported ${visibleModels.length} custom 3D ${visibleModels.length === 1 ? 'model' : 'models'} as bounding-box SceneObjects; custom GLB meshes are not embedded in MVR payloads yet.`,
    );
  }

  const { hangs, authored: authoredHangs } = effectiveHangs(sourceRig, stage);
  for (const [i, hang] of hangs.entries()) {
    if (scope?.hidden.has(`hang:${hang.id}`)) continue;
    const height = hang.count * 0.42;
    const file = `pa-hang-${hang.count}.glb`;
    // The array hangs from its pick point; tilt and splay travel in the StageForge payload.
    const key = `hang:${hang.id ?? i}`;
    // Stock arrays share legacy lookup keys but must never regenerate an authored ordinal UUID.
    const uuid = organizedUuid(key, claimUuid(key, hang.id, authoredHangs ? key : `hang:rig:${i}`));
    children.SceneObject.push(placed(`PA hang ${i + 1} (${hang.count} boxes)`, uuid,
      poseMatrix({ x: hang.x, y: hang.y - height / 2, z: hang.z }, hang.yaw), 'Audio',
      glb(file, () => boxGlb(1.34, height, 0.7, { color: [0.12, 0.12, 0.13] }))));
  }

  for (const pod of rig.trussPods) {
    const key = trussOrganizationKey(pod.id, stage?.layout, sourceRig);
    if (scope?.hidden.has(key)) continue;
    const authored = !sourceRig.trussPods.includes(pod);
    if (syntheticPods.has(pod.id) && !authored && !objectMembership.has(`truss:${pod.id}`)) {
      keptSynthetic.push(pod.id);
      continue;
    }
    const pieces = spans(pod).map(([a, b]) => {
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const centre = toMvrPoint({ x: (a.x + b.x) / 2, y: 0, z: (a.z + b.z) / 2 });
      const local: MvrMatrix = { ...poseMatrix({ x: 0, y: 0, z: 0 }, -Math.atan2(b.z - a.z, b.x - a.x) * RAD_TO_DEG), o: centre };
      const file = `truss-${mm(length)}.glb`;
      if (!filesLower.has(file.toLowerCase())) addFile(file, boxGlb(length, 0.3, 0.3, { color: [0.75, 0.77, 0.8] }));
      return { '@_fileName': filesLower.get(file.toLowerCase())!, Matrix: matrixText(local) };
    });
    const layoutId = pod.id.startsWith('layout-truss-') ? pod.id.slice('layout-truss-'.length, 'layout-truss-'.length + 36) : '';
    const authoredId = authored && layoutIds.has(layoutId) ? layoutId : undefined;
    children.Truss.push(placed(pod.name, organizedUuid(key, claimUuid(`truss:${pod.id}`, authoredId)), poseMatrix({ x: pod.x, y: pod.baseY, z: pod.z }, pod.rotationY * RAD_TO_DEG),
      'Rigging', { Geometry3D: pieces }));
  }

  for (const { wall, frame, primary } of planWalls(rig, stage)) {
    if (scope?.hidden.has(`wall:${wall.id}`)) continue;
    const file = `screen-${mm(frame.width)}x${mm(frame.height)}.glb`;
    children.VideoScreen.push(placed(wall.label ?? (primary ? 'Main LED wall' : wall.id), organizedUuid(`wall:${wall.id}`, claimUuid(`wall:${wall.id}`)),
      wallPoseMatrix({ x: frame.x, y: frame.y, z: frame.z }, frame.yaw, frame.pitch ?? 0, frame.roll ?? 0), 'Video',
      glb(file, () => boxGlb(frame.width, frame.height, 0.12, { color: [0.05, 0.08, 0.12] }))));
  }

  const usedGeneric = new Map<string, ReturnType<typeof profileFor>>();
  const genericFallbacks = new Map<string, number>();
  const importedProfiles = new Map<string, GdtfSummary | undefined>();
  const profileBudget = { remaining: 128 * 1024 * 1024, opsRemaining: 1_000_000 };
  const importedMode = (spec: MvrFixtureSpec, width: number) => {
    const base = spec.spec.trim().split(/[\\/]/).pop()?.toLowerCase() ?? '';
    const hit = resourceIndex.get(base) ?? resourceIndex.get(`${base}.gdtf`);
    if (!hit) return;
    const key = hit.name.toLowerCase();
    if (!importedProfiles.has(key) && importedProfiles.size < 64 && profileBudget.remaining > 0) {
      let summary: GdtfSummary | undefined;
      try { summary = readGdtf(hit.data, profileBudget); } catch { /* use a bounded generic reserve */ }
      importedProfiles.set(key, summary);
    }
    const summary = importedProfiles.get(key);
    const mode = summary && singleBreakGdtfMode(summary, spec.mode);
    if (mode?.footprint === width) return { file: hit.name, mode: mode.name };
  };
  const useGeneric = (type: Parameters<typeof profileFor>[0], width?: number) => {
    const profile = profileFor(type, width);
    if (!usedGeneric.has(profile.file) && usedGeneric.size === 64) {
      throw new Error('This MVR needs more than 64 distinct generic DMX profiles. Reduce the number of fixture footprints before export.');
    }
    usedGeneric.set(profile.file, profile);
    return profile.file;
  };
  let droppedFragments = 0;
  let missingResourceCount = 0;

  const exportedNumbers = fixtureNumbers(rig);
  fixtures.forEach((unit, n) => {
    if (scope?.hidden.has(`fixture:${unit.unitId}`)) return;
    const key = fixtureKey(unit);
    const fixtureUuid = organizedUuid(`fixture:${unit.unitId}`, claimUuid(key, UUID_CANONICAL.test(unit.unitId) ? unit.unitId : undefined));
    const focusUuid = unit.focusMarkId && supportsFixtureFocus(unit.group.type) ? focusUuids.get(unit.focusMarkId) : undefined;
    const numbers = exportedNumbers.get(key) ?? {
      fixtureId: String(n + 1),
      fixtureIdNumeric: n + 1,
      unitNumber: unit.index + 1,
      customId: String(n + 1),
    };
    const specPref = interchange?.mvr?.fixtureSpecs?.[key];
    let gdtfSpec: string;
    let gdtfMode: string;
    const width = unit.patch.width;
    const validated = specPref && importedMode(specPref, width);
    const bundledSpec = validated && bundleResource(validated.file);
    if (validated && bundledSpec) {
      gdtfSpec = bundledSpec;
      gdtfMode = validated.mode;
      keptSpecs[key] = { spec: bundledSpec, mode: gdtfMode };
    } else {
      gdtfSpec = useGeneric(unit.group.type, width);
      gdtfMode = MODE_NAME;
      if (specPref) keptSpecs[key] = specPref;
      const label = `${unit.group.type}, ${width} ${width === 1 ? 'slot' : 'slots'}`;
      genericFallbacks.set(label, (genericFallbacks.get(label) ?? 0) + 1);
    }

    const baseFields: Record<string, unknown> = {
      Matrix: matrixText(poseMatrix(unit.position, unit.yaw * RAD_TO_DEG, unit.floor)),
      Classing: classUuid('Lighting'),
      GDTFSpec: gdtfSpec,
      GDTFMode: gdtfMode,
      FixtureID: numbers.fixtureId,
      FixtureIDNumeric: String(numbers.fixtureIdNumeric),
      UnitNumber: String(numbers.unitNumber),
      ...(focusUuid ? { Focus: focusUuid } : {}),
      ...(unit.patched ? { Addresses: { Address: [{ '@_break': '0', '#text': String(absoluteDmxAddress(unit.universe, unit.address)) }] } } : {}),
      CustomIdType: '1',
      CustomId: numbers.customId,
    };

    const extraFragments = passthroughSource?.objectExtras?.[key];
    const extraFields: Record<string, unknown> = {};
    if (extraFragments?.length) {
      const validExtras: string[] = [];
      for (const fragment of extraFragments) {
        const parsed = parseSingleFragment(fragment);
        if (!parsed || !FIXTURE_EXTRA_TAGS.has(parsed.tag)) {
          droppedFragments++;
          continue;
        }
        if (parsed.tag === 'Focus' && unit.focusMarkId !== undefined) continue;
        extraFields[parsed.tag] = parsed.value;
        validExtras.push(fragment);
      }
      if (validExtras.length) keptObjectExtras[key] = validExtras;
    }

    // Emit fixture children in strict MVR 1.6 XSD sequence order.
    const fixtureNode: XmlNode = {
      '@_uuid': fixtureUuid,
      '@_name': unit.label ?? `${unit.group.modelName} ${unit.index + 1}`,
    };
    for (const tag of FIXTURE_XSD_ORDER) {
      if (Object.hasOwn(baseFields, tag)) fixtureNode[tag] = baseFields[tag];
      else if (Object.hasOwn(extraFields, tag)) fixtureNode[tag] = extraFields[tag];
    }
    children.Fixture.push(fixtureNode);
  });

  const ensureGenericFallback = () => {
    return { spec: useGeneric('blinder'), mode: MODE_NAME };
  };

  // Merge validated passthrough UserData, AUXData and SceneNodes.
  const userDataEntries: XmlNode[] = [{ '@_provider': PAYLOAD_PROVIDER, '@_ver': String(payloadVersion) }];
  const keptUserData: string[] = [];
  for (const fragment of passthroughSource?.userData ?? []) {
    const parsed = parseSingleFragment(fragment);
    if (!parsed || parsed.tag !== 'Data' || !parsed.value || typeof parsed.value !== 'object') {
      droppedFragments++;
      continue;
    }
    const provider = attr(parsed.value, 'provider');
    if (provider?.toLowerCase() === PAYLOAD_PROVIDER.toLowerCase()) {
      droppedFragments++;
      continue;
    }
    userDataEntries.push(parsed.value as XmlNode);
    keptUserData.push(fragment);
  }

  const usedClassUuids = new Set<string>([...CLASSES.map(classUuid), ...authoredClassIds.values()]);
  const auxData: Record<string, XmlNode[]> = {
    Class: [
      ...CLASSES.map(name => ({ '@_uuid': classUuid(name), '@_name': name })),
      ...authoredClasses.map(entry => ({ '@_uuid': authoredClassIds.get(entry.id)!, '@_name': exchangeOrganizationName('SF_CLASS', entry) })),
    ],
  };
  const keptAuxData: string[] = [];
  for (const fragment of passthroughSource?.auxData ?? []) {
    const parsed = parseSingleFragment(fragment);
    if (!parsed || !AUX_ALLOWED_TAGS.has(parsed.tag) || !parsed.value || typeof parsed.value !== 'object') {
      droppedFragments++;
      continue;
    }
    const node = parsed.value as XmlNode;
    if (parsed.tag === 'Class') {
      const u = attr(node, 'uuid')?.toUpperCase();
      if (u && usedClassUuids.has(u)) continue;
      if (u) usedClassUuids.add(u);
    }
    reconcilePassthroughResources(node, bundleResource, ensureGenericFallback, () => { missingResourceCount++; });
    if (!auxData[parsed.tag]) auxData[parsed.tag] = [];
    auxData[parsed.tag].push(node);
    keptAuxData.push(fragment);
  }

  const keptSceneNodes: string[] = [];
  let remappedUuids = 0;
  for (const { xml, parsed } of foreignNodes) {
    if (!parsed || !SCENE_NODE_ALLOWED_TAGS.has(parsed.tag) || !parsed.value || typeof parsed.value !== 'object') {
      droppedFragments++;
      continue;
    }
    const node = parsed.value as XmlNode;
    remapCollidingUuids(node, usedUuids, () => { remappedUuids++; });
    reconcilePassthroughResources(node, bundleResource, ensureGenericFallback, () => { missingResourceCount++; });
    children[parsed.tag as SceneBucket].push(node);
    keptSceneNodes.push(xml);
  }

  for (const profile of usedGeneric.values()) {
    const data = profileArchive(profile);
    const existing = filesLower.get(profile.file.toLowerCase());
    if (!existing) {
      addFile(profile.file, data);
    } else if (!sameBytes(files.get(existing)!, data)) {
      // Never let an earlier foreign resource overwrite a StageForge generic profile.
      files.set(existing, data);
    }
  }

  if (droppedFragments) notes.push(`Skipped ${droppedFragments} invalid passthrough XML ${droppedFragments === 1 ? 'fragment' : 'fragments'}.`);
  if (remappedUuids) notes.push(`Remapped ${remappedUuids} colliding passthrough ${remappedUuids === 1 ? 'UUID' : 'UUIDs'}.`);
  if (missingResourceCount) notes.push(`${missingResourceCount} passthrough resource ${missingResourceCount === 1 ? 'file was' : 'files were'} not available in this session.`);
  for (const [label, count] of genericFallbacks) {
    notes.push(`${count} × generic StageForge profile (${label}). No manufacturer mode is claimed.`);
  }

  const passthrough: MvrPassthrough = {};
  if (keptUserData.length) passthrough.userData = keptUserData;
  if (keptAuxData.length) passthrough.auxData = keptAuxData;
  if (keptSceneNodes.length) passthrough.sceneNodes = keptSceneNodes;
  if (Object.keys(keptObjectExtras).length) passthrough.objectExtras = keptObjectExtras;

  const nextInterchange = normalizeInterchange({
    mvr: {
      uuids: emittedUuids,
      ...(keptSynthetic.length ? { synthetic: keptSynthetic } : {}),
      ...(Object.keys(keptSpecs).length ? { fixtureSpecs: keptSpecs } : {}),
      ...(Object.keys(passthrough).length ? { passthrough } : {}),
    },
  }) ?? { mvr: { uuids: emittedUuids } };

  const payload: MvrPayload = {
    format: 'stageforge-mvr',
    version: payloadVersion,
    rig: sourceRig,
    ...(payloadStage ? { stage: payloadStage } : {}),
    interchange: nextInterchange,
  };
  const layerChildren = new Map(authoredLayers.map(layer => [layer.id, {} as Partial<typeof children>]));
  for (const bucket of Object.keys(children) as SceneBucket[]) {
    children[bucket] = children[bucket].filter(node => {
      const member = membershipByUuid.get(String(node['@_uuid']));
      if (!member) return true;
      const classId = member.classIds?.[0];
      if (classId) node.Classing = authoredClassIds.get(classId)!;
      const target = member.layerId && layerChildren.get(member.layerId);
      if (!target) return true;
      (target[bucket] ??= []).push(node);
      return false;
    });
  }
  if (authoredLayers.some(layer => layer.parentId)) {
    notes.push('MVR layers are flat. World positions are preserved.' + (scope ? '' : ' The StageForge payload retains layer parents.'));
  }
  if (organization?.members.some(member => (member.classIds?.length ?? 0) > 1)) {
    notes.push('MVR scene objects store the first class.' + (scope ? '' : ' The StageForge payload retains additional classes.'));
  }
  const xml = buildXml({
    GeneralSceneDescription: {
      '@_verMajor': '1', '@_verMinor': '6', '@_provider': 'StageForge', '@_providerVersion': providerVersion,
      ...(!scope && { UserData: { Data: userDataEntries } }),
      Scene: {
        AUXData: auxData,
        Layers: { Layer: [{ '@_uuid': layerUuid, '@_name': sourceRig.name || 'StageForge',
          Matrix: matrixText(IDENTITY), ChildList: children },
          ...authoredLayers.map(layer => ({ '@_uuid': authoredLayerIds.get(layer.id)!, '@_name': exchangeOrganizationName('SF_LAYER', layer),
            Matrix: matrixText(IDENTITY), ChildList: layerChildren.get(layer.id)! })),
        ] },
      },
    },
  });
  const entries: ArchiveEntry[] = [
    { name: 'GeneralSceneDescription.xml', data: utf8.encode(scope
      ? xml.replace('\n', `\n<!-- ${stageExportScopeLabel(scope)} -->\n`) : xml) },
  ];
  if (!scope) entries.push({ name: PAYLOAD_FILE, data: utf8.encode(JSON.stringify(payload)) });
  for (const [name, data] of files) entries.push({ name, data });
  if (entries.length > MAX_ENTRIES || entries.reduce((size, entry) => size + entry.data.byteLength, 0) > MAX_ARCHIVE_BYTES) {
    throw new Error('This MVR would exceed the archive size or entry limit. Remove unused resources before export.');
  }
  return { bytes: writeArchive(entries), interchange: nextInterchange, notes };
}

export function exportMvr(
  sourceRig: RigConfig,
  stage?: NativeStage,
  providerVersion = '1',
  interchange?: ShowInterchange,
  resources?: ReadonlyMap<string, Uint8Array>,
  scope?: StageExportScope,
): Uint8Array {
  return exportMvrDocument(sourceRig, stage, providerVersion, interchange, resources, scope).bytes;
}
