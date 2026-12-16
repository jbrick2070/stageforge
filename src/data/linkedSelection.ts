import type { PlanPoint, RigConfig } from '../types/show';
import { FIXTURE_UUID_PATTERN } from './dmxPatch';
import { placeFixtures, type FixturePlacement } from './fixturePlacement';
import type { NativeStage } from './showFile';
import { getPlatforms, podWorldPoint, stageSurfaceHeight, trussCenterLine } from './stageDesign';
import { organizationView, trussOrganizationKey, type LayerView } from './stageOrganization';
import { PROP_CATALOG } from './stageProps';
import { modelPlanFootprint, modelWorldY } from './stageModelsCore';
import { planWalls, resolveStudioGeometry, widthAxis } from './studioGeometryCore';

export interface LinkedFixtureTarget {
  kind: 'fixture';
  id: string;
  groupKey: string;
  podId?: string;
  groupId: string;
  unitIndex: number;
}

export type LinkedSelectionTarget = LinkedFixtureTarget
  | { kind: 'truss'; id: string; organizationKind?: 'truss' | 'span' }
  | { kind: 'prop'; id: string; organizationKind?: 'prop' | 'scenery' }
  | { kind: 'wall' | 'deck' | 'hang' | 'model'; id: string };

interface LinkedSelectionGeometry {
  target: LinkedSelectionTarget;
  organizationKey: string;
  label: string;
  position: PlanPoint & { y: number };
  outline: readonly PlanPoint[];
  fixture?: FixturePlacement;
}

export interface LinkedSelectionObject extends LinkedSelectionGeometry {
  locked: boolean;
  layer?: string;
  classes: string[];
}

export function linkedFixtureTarget(fixture: FixturePlacement): LinkedFixtureTarget {
  return {
    kind: 'fixture', id: fixture.unitId, groupKey: fixture.patch.groupKey,
    ...(fixture.podId === undefined ? {} : { podId: fixture.podId }),
    groupId: fixture.group.id, unitIndex: fixture.index,
  };
}

/** Scoped legacy patch keys and authored UUIDs both come from the resolved D1 unit. */
export function linkedSelectionKey(target: LinkedSelectionTarget): string {
  const id = target.kind === 'fixture' && FIXTURE_UUID_PATTERN.test(target.id)
    ? target.id.toUpperCase()
    : target.id;
  const scope = target.kind === 'truss' || target.kind === 'prop' ? target.organizationKind : undefined;
  return `${scope ?? target.kind}:${id}`;
}

/** Legacy layout data has no stored UUID. Match its unchanged geometry without authoring an ID. */
export function linkedLayoutIds<T extends { id?: string }>(entries: readonly T[] = []): string[] {
  const counts = new Map<string, number>();
  const signatures = entries.map(({ id, ...geometry }) => {
    if (id) return { id } as const;
    const signature = JSON.stringify(geometry, Object.keys(geometry).sort());
    counts.set(signature, (counts.get(signature) ?? 0) + 1);
    return { signature } as const;
  });
  const occurrences = new Map<string, number>();
  return signatures.map(({ id, signature }) => {
    if (signature === undefined) return id;
    const occurrence = (occurrences.get(signature) ?? 0) + 1;
    occurrences.set(signature, occurrence);
    // A changed group of identical legacy objects invalidates its previous selections.
    return `legacy:${signature}:${occurrence}/${counts.get(signature)}`;
  });
}

function rectangle(center: PlanPoint, width: number, depth: number, yaw = 0): PlanPoint[] {
  const axis = widthAxis(yaw);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([side, front]) => ({
    x: center.x + side * axis.x * width / 2 - front * axis.z * depth / 2,
    z: center.z + side * axis.z * width / 2 + front * axis.x * depth / 2,
  }));
}

function circle(center: PlanPoint, radius: number): PlanPoint[] {
  return Array.from({ length: 49 }, (_, index) => ({
    x: center.x + Math.cos(index * Math.PI / 24) * radius,
    z: center.z + Math.sin(index * Math.PI / 24) * radius,
  }));
}

/** The desk's live plan uses authored world coordinates and shares D4's local visibility. */
export function linkedSelectionObjects(source: RigConfig, stage?: NativeStage, layerView?: LayerView): LinkedSelectionObject[] {
  const { rig, hangs, props } = resolveStudioGeometry(source, stage?.layout);
  const spans = stage?.layout?.trusses ?? [];
  const spanIds = linkedLayoutIds(spans);
  const propIds = linkedLayoutIds(props);
  const hangIds = linkedLayoutIds(hangs);
  const organization = stage?.organization;
  const { hidden, locked, members } = organizationView(organization, layerView);
  const layerNames = new Map(organization?.layers.map(layer => [layer.id, layer.name]));
  const classNames = new Map(organization?.classes.map(entry => [entry.id, entry.name]));
  const objects: LinkedSelectionObject[] = [];
  function add(entry: LinkedSelectionGeometry, accessKey = entry.organizationKey) {
    if (hidden.has(accessKey)) return;
    const member = members.get(accessKey);
    objects.push({
      ...entry, locked: locked.has(accessKey),
      layer: layerNames.get(member?.layerId ?? ''),
      classes: (member?.classIds ?? []).map(id => classNames.get(id)).filter(name => name !== undefined),
    });
  }

  for (const deck of [...getPlatforms(rig)].sort((a, b) => a.height - b.height)) {
    add({ target: { kind: 'deck', id: deck.id }, organizationKey: `deck:${deck.id}`, label: deck.name,
      position: { x: deck.x, y: deck.height, z: deck.z }, outline: rectangle(deck, deck.width, deck.depth) });
  }
  for (const prop of rig.props ?? []) {
    add({ target: { kind: 'prop', id: prop.id, organizationKind: 'scenery' }, organizationKey: `scenery:${prop.id}`, label: PROP_CATALOG[prop.kind].label,
      position: { x: prop.x, y: stageSurfaceHeight(rig, prop.x, prop.z), z: prop.z },
      outline: rectangle(prop, prop.scale * 2, prop.scale * 2, prop.rotation) });
  }
  for (const [index, prop] of props.entries()) {
    const id = propIds[index];
    const inflatable = prop.type === 'inflatable';
    add({ target: { kind: 'prop', id, organizationKind: 'prop' }, organizationKey: `prop:${id}`,
      label: `${inflatable ? 'Inflatable' : 'Scenic prop'} ${index + 1}`,
      position: { x: prop.x, y: stageSurfaceHeight(rig, prop.x, prop.z), z: prop.z },
      outline: inflatable ? circle(prop, Math.max(0.275, prop.height * 0.24)) : rectangle(prop, 0.95, 0.7) });
  }
  for (const model of stage?.layout?.models ?? []) {
    add({ target: { kind: 'model', id: model.id }, organizationKey: `model:${model.id}`,
      label: model.name,
      position: { x: model.x, y: modelWorldY(rig, model), z: model.z },
      outline: modelPlanFootprint(model) });
  }
  for (const pod of stage?.layout?.replace ? [] : source.trussPods) {
    add({ target: { kind: 'truss', id: pod.id, organizationKind: 'truss' }, organizationKey: `truss:${pod.id}`, label: pod.name,
      position: { x: pod.x, y: pod.baseY, z: pod.z },
      outline: pod.shape === 'circle' ? circle(pod, pod.width / 2) : trussCenterLine(pod).map(point => podWorldPoint(pod, point)) });
  }
  let spanPodIndex = stage?.layout?.replace ? 0 : source.trussPods.length;
  for (const [index, span] of spans.entries()) {
    if (span.x === span.endX && span.z === span.endZ) continue;
    const id = spanIds[index];
    const podId = rig.trussPods[spanPodIndex++].id;
    const accessKey = trussOrganizationKey(podId, stage?.layout, source);
    add({ target: { kind: 'truss', id, organizationKind: 'span' }, organizationKey: `span:${id}`, label: `Authored truss ${index + 1}`,
      position: { x: (span.x + span.endX) / 2, y: span.height, z: (span.z + span.endZ) / 2 },
      outline: [{ x: span.x, z: span.z }, { x: span.endX, z: span.endZ }] }, accessKey);
  }
  for (const { wall, frame, primary } of planWalls(rig, stage)) {
    const axis = widthAxis(frame.yaw);
    add({ target: { kind: 'wall', id: wall.id }, organizationKey: `wall:${wall.id}`,
      label: wall.label ?? (primary ? 'Main LED wall' : wall.id),
      position: { x: frame.x, y: frame.y, z: frame.z },
      outline: [-1, 1].map(side => ({ x: frame.x + side * axis.x * frame.width / 2, z: frame.z + side * axis.z * frame.width / 2 })) });
  }
  for (const [index, hang] of (hangs ?? []).entries()) {
    const id = hangIds[index];
    add({ target: { kind: 'hang', id }, organizationKey: `hang:${id}`, label: `Speaker hang ${index + 1}`,
      position: { x: hang.x, y: hang.y, z: hang.z }, outline: rectangle(hang, 0.6, 0.4, hang.yaw) });
  }
  const podNames = new Map(rig.trussPods.map(pod => [pod.id, pod.name]));
  for (const fixture of placeFixtures(rig)) {
    const location = fixture.podId === undefined ? 'Stage floor' : podNames.get(fixture.podId);
    add({ target: linkedFixtureTarget(fixture), organizationKey: `fixture:${fixture.unitId}`,
      label: fixture.label ?? `${location} · ${fixture.group.modelName} #${fixture.index + 1}`,
      position: fixture.position, outline: [fixture.position], fixture });
  }
  return objects;
}

/** Resolve from the current document instead of using cached fixture scope or indices. */
export function resolveLinkedSelection(
  target: LinkedSelectionTarget | null | undefined, rig: RigConfig, stage?: NativeStage, layerView?: LayerView,
): LinkedSelectionObject | null {
  if (!target) return null;
  const { kind, id } = target;
  // Rig and overlay IDs are scoped independently. Raw IDs are accepted when they identify one source.
  if ((kind === 'truss' || kind === 'prop') && !target.organizationKind) {
    const rigEntries = kind === 'truss' ? rig.trussPods : rig.props;
    const layout = stage?.layout;
    if (!layout?.replace && rigEntries?.some(entry => entry.id === id)) {
      const layoutIdPresent = kind === 'truss' ? linkedLayoutIds(layout?.trusses).some((entryId, index) => {
        const span = layout?.trusses?.[index];
        return entryId === id && span && (span.x !== span.endX || span.z !== span.endZ);
      }) : linkedLayoutIds(layout?.props).includes(id);
      if (layoutIdPresent) return null;
    }
    return linkedSelectionObjects(rig, stage, layerView).find(entry => entry.target.kind === kind && entry.target.id === id) ?? null;
  }
  const key = linkedSelectionKey(target);
  return linkedSelectionObjects(rig, stage, layerView).find(entry => entry.organizationKey === key) ?? null;
}
