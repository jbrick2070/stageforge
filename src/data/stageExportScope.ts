import type { StageOrganization } from './stageOrganization';

export interface StageExportScope {
  hidden: ReadonlySet<string>;
}

export function stageExportOrganization(organization?: StageOrganization, scope?: StageExportScope) {
  if (!organization || !scope) return organization;
  const members = organization.members.filter(member => !scope.hidden.has(member.object));
  const parents = new Map(organization.layers.map(layer => [layer.id, layer.parentId]));
  const layers = new Set<string>();
  const classes = new Set<string>();
  for (const member of members) {
    for (let layer = member.layerId; layer && !layers.has(layer); layer = parents.get(layer)) {
      layers.add(layer);
    }
    for (const id of member.classIds ?? []) classes.add(id);
  }
  return {
    members,
    layers: organization.layers.filter(layer => layers.has(layer.id)),
    classes: organization.classes.filter(entry => classes.has(entry.id)),
  };
}

export function stageExportScopeLabel(scope?: StageExportScope): string {
  return scope ? 'Export scope: Visible only' : 'Export scope: Full show';
}
