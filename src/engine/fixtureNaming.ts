import type * as THREE from 'three';
import type { FloorFxUnit, MountedFixtureGroup } from '../types/show';
import type { FixturePatchUnit } from '../data/dmxPatch';

export function nameFixtureUnit(
  object: THREE.Object3D,
  group: FloorFxUnit | MountedFixtureGroup,
  unit: FixturePatchUnit,
) {
  object.name = unit.label ?? `${group.modelName} ${unit.ordinal + 1}`;
  object.userData = {
    ...object.userData,
    kind: group.type,
    groupId: group.id,
    unit: unit.ordinal + 1,
    model: group.modelName,
    ...(group.catalogId !== undefined ? { catalogId: group.catalogId } : {}),
    dmxUniverse: unit.universe,
    dmxStartChannel: unit.effectiveStart || null,
    unitId: unit.unitId,
    ...(unit.fixtureId && { fixtureId: unit.fixtureId }),
    ...(unit.focusMarkId && { focusMarkId: unit.focusMarkId }),
  };
  return object;
}
