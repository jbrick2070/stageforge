import { placeFixtures, type FixturePlacement } from './fixturePlacement';
import { getPlatforms, stageSurfaceHeight } from './stageDesign';
import { defaultSpeakerHangs, isCustomMainWall, pruneNativeStage, resolveStudioGeometry, resolveWallFrame, type LayoutObjectLocation } from './studioGeometry';
import type { NativeStage } from './showFile';
import type { PlanPoint, RigConfig } from '../types/show';

export const MAX_ORGANIZATION_DEFINITIONS = 128;
export const MAX_ORGANIZATION_MEMBERS = 4096;
export const MAX_ORGANIZATION_BYTES = 512 * 1024;
export const ORGANIZATION_UUID = /^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}(?![\s\S])/;
export const ORGANIZATION_NAME = /^[^\u0000-\u001f\u007f-\u009f\ufffe\uffff]+(?![\s\S])/u;

export interface StageLayer { id: string; name: string; parentId?: string }
export interface StageClass { id: string; name: string }
export type CustomFieldValue = string | number | boolean;
const CUSTOM_FIELD_KEY = /^(?!(?:constructor|prototype)(?![\s\S]))[A-Za-z][A-Za-z0-9_.-]{0,31}(?![\s\S])/;

export function checkCustomFields(fields: unknown): asserts fields is Record<string, CustomFieldValue> {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields) ||
      (Object.getPrototypeOf(fields) !== Object.prototype && Object.getPrototypeOf(fields) !== null)) {
    throw new Error('Custom fields must be a record.');
  }
  const entries = Object.entries(fields);
  if (entries.length > 16) throw new Error('An object can have at most 16 custom fields.');
  for (const [key, value] of entries) {
    if (!CUSTOM_FIELD_KEY.test(key)) throw new Error('Use a custom field key of up to 32 letters, digits, periods, underscores or hyphens, starting with a letter.');
    if (typeof value === 'boolean') continue;
    if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e9) continue;
    if (typeof value === 'string' && [...value].length <= 256 &&
        (value === '' || ORGANIZATION_NAME.test(value)) && !/[\uD800-\uDFFF]/u.test(value)) continue;
    throw new Error('Custom field values must be text of up to 256 characters, booleans, or finite numbers between −1 billion and 1 billion.');
  }
}

export interface StageMembership {
  object: string;
  layerId?: string;
  classIds?: string[];
  fields?: Record<string, CustomFieldValue>;
}
export interface StageOrganization {
  layers: StageLayer[];
  classes: StageClass[];
  members: StageMembership[];
}

export const EMPTY_ORGANIZATION: StageOrganization = { layers: [], classes: [], members: [] };

export function nonemptyOrganization(organization: StageOrganization): StageOrganization | undefined {
  return organization.layers.length || organization.classes.length || organization.members.length ? organization : undefined;
}
export const LAYER_VIEW_KEY = 'stageforge.layer-view.v1';
export type LayerView = Record<string, { hidden?: boolean; locked?: boolean }>;
export type LayerViewAction = (id: string, flag: 'hidden' | 'locked', value: boolean) => void;
export const EMPTY_LAYER_VIEW: LayerView = {};

export function readLayerView(storage?: Pick<Storage, 'getItem'>): LayerView {
  try {
    const raw = (storage ?? localStorage).getItem(LAYER_VIEW_KEY);
    if (!raw || raw.length > 256 * 1024) return {};
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(
      ([id, flags]) => ORGANIZATION_UUID.test(id) && flags && typeof flags === 'object',
    ).slice(0, 2048).map(([id, flags]) => {
      const { hidden, locked } = flags as LayerView[string];
      return [id, { hidden: hidden === true, locked: locked === true }];
    }));
  } catch {
    return {};
  }
}

export function changeLayerView(view: LayerView, id: string, flag: 'hidden' | 'locked', value: boolean): LayerView {
  const entries = Object.entries(view).filter(([key]) => key !== id);
  const flags = { ...view[id], [flag]: value };
  if (flags.hidden || flags.locked) entries.push([id, flags]);
  return Object.fromEntries(entries.slice(-2048));
}

export function organizationView(organization?: StageOrganization, view: LayerView = EMPTY_LAYER_VIEW) {
  const layers = new Map(organization?.layers.map(layer => [layer.id, layer]));
  const members = new Map(organization?.members.map(member => [member.object, member]));
  const hidden = new Set<string>(), locked = new Set<string>();
  for (const [object, member] of members) {
    for (const id of member.classIds ?? []) {
      if (view[id]?.hidden) hidden.add(object);
      if (view[id]?.locked) locked.add(object);
    }
    let layerId = member.layerId;
    for (let depth = 0; layerId && depth < layers.size; depth++) {
      if (view[layerId]?.hidden) hidden.add(object);
      if (view[layerId]?.locked) locked.add(object);
      layerId = layers.get(layerId)?.parentId;
    }
  }
  return { hidden, locked, members };
}

export function trussOrganizationKey(podId: string, layout?: NativeStage['layout'], source?: RigConfig) {
  if (source && !layout?.replace && source.trussPods.some(pod => pod.id === podId)) return 'truss:' + podId;
  const span = /^layout-truss-([0-9A-F-]{36})-*$/.exec(podId)?.[1];
  return span && layout?.trusses?.some(item => item.id === span) ? 'span:' + span : 'truss:' + podId;
}

export interface OrganizationObject {
  key: string;
  label: string;
  data: unknown;
  position: PlanPoint & { y: number };
  fixture?: FixturePlacement;
  legacyLayout?: LayoutObjectLocation;
}

export function organizationObjects(
  source: RigConfig, stage?: NativeStage, includeLegacyLayout?: 'authored' | 'all',
): OrganizationObject[] {
  const { rig, hangs, props } = resolveStudioGeometry(source, stage?.layout);
  const walls = stage?.walls ?? [];
  const main = walls.find(wall => wall.id === 'main-led') ?? { id: 'main-led' };
  const screens = [ ...(rig.ledWall.enabled || isCustomMainWall(main) ? [main] : []), ...walls.filter(wall => wall.id !== 'main-led') ];
  return [
    ...getPlatforms(rig).map(deck => ({ key: 'deck:' + deck.id, label: deck.name, data: deck, position: { x: deck.x, y: deck.height, z: deck.z } })),
    ...rig.trussPods.map(pod => {
      const { fixtures, id, name, ...structure } = pod;
      const layoutTruss = !source.trussPods.includes(pod);
      const legacyOrdinal = layoutTruss && /^layout-truss-(\d+)-*$/.exec(id);
      return {
        key: trussOrganizationKey(id, stage?.layout, source), label: name,
        // Layout truss names and pod IDs are generated from the current layout.
        data: layoutTruss ? structure : { id, name, ...structure },
        position: { x: pod.x, y: pod.baseY, z: pod.z },
        ...(legacyOrdinal ? { legacyLayout: { kind: 'trusses' as const, index: Number(legacyOrdinal[1]) - 1 } } : {}),
      };
    }),
    ...(rig.props ?? []).map(prop => ({ key: 'scenery:' + prop.id, label: prop.id, data: prop, position: { x: prop.x, z: prop.z, y: stageSurfaceHeight(rig, prop.x, prop.z) } })),
    ...props.flatMap((prop, index) => prop.id || includeLegacyLayout ? [{
      key: prop.id ? 'prop:' + prop.id : 'legacy-prop:' + index,
      label: `Layout prop ${index + 1}`, data: prop,
      ...(!prop.id ? { legacyLayout: { kind: 'props' as const, index } } : {}),
      position: { x: prop.x, z: prop.z, y: stageSurfaceHeight(rig, prop.x, prop.z) + prop.height },
    }] : []),
    ...(hangs ?? (includeLegacyLayout === 'all' ? defaultSpeakerHangs(rig) : [])).flatMap((hang, index) => hang.id || includeLegacyLayout ? [{
      key: hang.id ? 'hang:' + hang.id : 'legacy-hang:' + index,
      label: `Speaker hang ${index + 1}`, data: hang, position: hang,
      ...(!hang.id && hangs ? { legacyLayout: { kind: 'hangs' as const, index } } : {}),
    }] : []),
    ...screens.map(wall => ({
      key: 'wall:' + wall.id, label: wall.label ?? (wall.id === 'main-led' ? 'Main LED wall' : wall.id),
      position: resolveWallFrame(rig, wall),
      data: { frame: resolveWallFrame(rig, wall), ledWall: wall.id === 'main-led' ? rig.ledWall : undefined },
    })),
    ...placeFixtures(rig).map(fixture => {
      const { unitOverrides, count, ...group } = fixture.group;
      const { position, yaw, address, universe, footprint, fixtureId, label, focusMarkId, patched } = fixture;
      return {
        key: 'fixture:' + fixture.unitId, label: label ?? `${fixture.podId ?? 'Floor'} · ${group.modelName} #${fixture.index + 1}`,
        data: { group, position, yaw, address, universe, footprint, fixtureId, label, focusMarkId, patched },
        position, fixture,
      };
    }),
  ];
}

export function checkOrganization(organization: StageOrganization, rig: RigConfig, stage: NativeStage) {
  const { layers, classes, members } = organization;
  const layerIds = new Set(layers.map(layer => layer.id));
  const classIds = new Set(classes.map(entry => entry.id));
  const parents = new Map(layers.map(layer => [layer.id, layer.parentId]));
  const objects = new Set(members.length ? organizationObjects(rig, stage).filter(
    entry => !entry.fixture || ORGANIZATION_UUID.test(entry.fixture.unitId),
  ).map(entry => entry.key) : []);
  const fail = (reason: string) => { throw new Error('show.stage.organization ' + reason + '.'); };
  if (layerIds.size !== layers.length || classIds.size !== classes.length || classes.some(entry => layerIds.has(entry.id))) {
    fail('contains duplicate layer or class IDs');
  }
  for (const layer of layers) {
    if (!layer.name.trim()) fail('contains a blank layer name');
    const seen = new Set([layer.id]);
    let parent = layer.parentId;
    while (parent) {
      if (!layerIds.has(parent) || seen.has(parent)) fail('contains a missing or cyclic layer parent');
      seen.add(parent);
      parent = parents.get(parent);
    }
  }
  if (classes.some(entry => !entry.name.trim())) fail('contains a blank class name');
  const seen = new Set<string>();
  for (const { object, layerId, classIds: tags = [], fields } of members) {
    if (!objects.has(object) || seen.has(object)) fail('contains a missing or repeated object');
    if ((layerId && !layerIds.has(layerId)) || tags.some(tag => !classIds.has(tag)) || new Set(tags).size !== tags.length) {
      fail('contains a missing or repeated layer or class reference');
    }
    if (fields !== undefined) checkCustomFields(fields);
    seen.add(object);
  }
  if (new TextEncoder().encode(JSON.stringify(organization)).length > MAX_ORGANIZATION_BYTES) fail('exceeds the 512 KiB limit');
}

export function pruneOrganization(rig: RigConfig, stage?: NativeStage): NativeStage | undefined {
  if (!stage?.organization) return stage;
  const { organization } = stage;
  if (!nonemptyOrganization(organization)) return pruneNativeStage({ ...stage, organization: undefined });
  if (!organization.members.length) return stage;
  const keys = new Set(organizationObjects(rig, stage).map(entry => entry.key));
  const members = organization.members.filter(member => keys.has(member.object));
  if (members.length === organization.members.length) return stage;
  return pruneNativeStage({ ...stage, organization: nonemptyOrganization({ ...organization, members }) });
}

export function protectedOrganizationObjectChanged(
  beforeRig: RigConfig, beforeStage: NativeStage | undefined, afterRig: RigConfig, afterStage: NativeStage | undefined, view: LayerView,
) {
  const { hidden, locked, members } = organizationView(beforeStage?.organization, view);
  if (!locked.size && !hidden.size) return false;
  const after = new Map(organizationObjects(afterRig, afterStage).map(object => [object.key, object.data]));
  const afterMembers = new Map(afterStage?.organization?.members.map(member => [member.object, member]));
  const beforeParents = new Map(beforeStage?.organization?.layers.map(layer => [layer.id, layer.parentId]));
  const afterParents = new Map(afterStage?.organization?.layers.map(layer => [layer.id, layer.parentId]));
  const ancestryChanged = (layerId?: string) => {
    for (let depth = 0; layerId && depth < beforeParents.size; depth++) {
      if (!afterParents.has(layerId) || beforeParents.get(layerId) !== afterParents.get(layerId)) return true;
      layerId = beforeParents.get(layerId);
    }
    return false;
  };
  return organizationObjects(beforeRig, beforeStage).some(({ key, data }) =>
    (hidden.has(key) || locked.has(key)) &&
    (JSON.stringify(data) !== JSON.stringify(after.get(key)) ||
     JSON.stringify(members.get(key)) !== JSON.stringify(afterMembers.get(key)) ||
     ancestryChanged(members.get(key)?.layerId)));
}

export function exchangeOrganizationName(prefix: string, entry: StageClass) {
  // The complete ID makes collisions impossible even when CAD normalizes case or punctuation.
  return `${prefix}_${entry.name.replace(/[^A-Za-z0-9 _-]/g, '_').trim()}_${entry.id}`;
}

export function orderedOrganizationEntries<T extends StageClass>(entries: readonly T[]): T[] {
  return [...entries].sort((a, b) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1);
}

/** An explicit snapshot of the objects omitted by local visibility. Omission means full export. */
export type StageExportScope = { hidden: ReadonlySet<string> };

export function stageExportScope(organization: StageOrganization | undefined, view: LayerView): StageExportScope {
  return { hidden: organizationView(organization, view).hidden };
}

export function stageScopeLabel(scope?: StageExportScope) {
  if (!scope) return 'Full show';
  const count = scope.hidden.size;
  return `Visible objects only (local layer and class visibility, ${count} hidden ${count === 1 ? 'object' : 'objects'} omitted)`;
}
