import type { RigConfig } from '../types/show';
import type { NativeStage } from './showFile';
import { layoutObjects } from './studioGeometry';

/** Every place a stage document stores an identifier that new entities must not reuse. */
export const ID_NAMESPACES = [
  'unitOverrides',
  'layout',
  'organization',
  'shell',
  'seating',
  'sightlines',
  'access',
  'drapes',
  'av',
] as const;

export type IdNamespace = (typeof ID_NAMESPACES)[number];

/**
 * Collect upper-cased ids from the requested namespaces. Editors allocating new
 * UUIDs must pass every namespace that can collide with theirs; passing
 * {@link ID_NAMESPACES} guarantees uniqueness across the whole document.
 */
export function collectStageIds(
  rig: RigConfig,
  stage: NativeStage | undefined,
  namespaces: readonly IdNamespace[],
): Set<string> {
  const want = new Set<IdNamespace>(namespaces);
  const ids = new Set<string>();
  const add = (id: string | undefined) => {
    if (id) ids.add(id.toUpperCase());
  };
  if (want.has('unitOverrides')) {
    for (const g of [...rig.floorFx, ...rig.trussPods.flatMap((p) => p.fixtures)]) {
      for (const u of g.unitOverrides ?? []) add(u.unitId);
    }
  }
  if (want.has('layout') && stage?.layout) {
    for (const item of layoutObjects(stage.layout)) add(item.id);
  }
  if (want.has('organization') && stage?.organization) {
    for (const l of stage.organization.layers) add(l.id);
    for (const c of stage.organization.classes) add(c.id);
  }
  const v = stage?.venue;
  if (want.has('shell')) {
    for (const w of v?.shell?.walls ?? []) {
      add(w.id);
      for (const op of w.openings ?? []) add(op.id);
    }
  }
  if (want.has('seating')) {
    for (const b of v?.seating?.blocks ?? []) {
      add(b.id);
      for (const a of b.aisles ?? []) add(a.id);
      for (const s of b.wheelchairSpots ?? []) add(s.id);
    }
  }
  if (want.has('sightlines')) {
    for (const t of v?.sightlines?.targets ?? []) add(t.id);
    for (const vp of v?.sightlines?.viewpoints ?? []) add(vp.id);
  }
  if (want.has('access')) {
    for (const s of v?.stairs ?? []) add(s.id);
    for (const r of v?.ramps ?? []) add(r.id);
  }
  if (want.has('drapes')) {
    for (const d of v?.drapes ?? []) add(d.id);
  }
  if (want.has('av')) {
    for (const p of stage?.av?.projectors ?? []) add(p.id);
    for (const m of stage?.av?.videoMappings ?? []) {
      add(m.id);
      for (const r of m.receivers) add(r.id);
    }
    for (const pm of stage?.av?.pixelMaps ?? []) add(pm.id);
  }
  return ids;
}
