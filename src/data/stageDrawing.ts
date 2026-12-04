import { formatCsv, type CsvValue } from './csv';
import { specToSvgPath, symbolForHardware } from './equipmentSymbols';
import { getPlatforms, podWorldPoint, trussCenterLine } from './stageDesign';
import { planWalls, widthAxis } from './stagePlan';
import { organizationObjects, stageScopeLabel, trussOrganizationKey, type StageExportScope } from './stageOrganization';
import { resolveStudioGeometry } from './studioGeometry';
import type { NativeStage } from './showFile';
import type { RigConfig } from '../types/show';

const XML_ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const escape = (value: string) => value
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\uD800-\uDFFF\ufffe\uffff]/gu, '\ufffd')
  .replace(/[&<>"']/g, char => XML_ENTITIES[char]);

export function exportStageFieldsCsv(rig: RigConfig, stage?: NativeStage, scope?: StageExportScope) {
  const organization = stage?.organization;
  const members = new Map(organization?.members.map(member => [member.object, member]));
  const layers = new Map(organization?.layers.map(layer => [layer.id, layer.name]));
  const rows: CsvValue[][] = [['Scope', 'Object ID', 'Object', 'Layer ID', 'Layer', 'Field', 'Type', 'Value']];
  const label = stageScopeLabel(scope);
  const objects = new Map(organizationObjects(rig, stage).map(object => [object.key, object.label]));
  for (const key of [...members.keys()].sort()) {
    const object = objects.get(key);
    const member = members.get(key)!;
    if (object === undefined || !member.fields || scope?.hidden.has(key)) continue;
    for (const field of Object.keys(member.fields).sort()) {
      const value = member.fields[field];
      rows.push([label, key, object, member.layerId, layers.get(member.layerId ?? ''), field, typeof value,
        typeof value === 'boolean' ? String(value) : value]);
    }
  }
  if (rows.length === 1) rows.push([label, '', '', '', '', '', '', '']);
  return formatCsv(rows);
}

/** A standalone top plan with object titles and field metadata, using X/Z in metres. */
export function exportStageSvg(source: RigConfig, stage?: NativeStage, scope?: StageExportScope) {
  const { rig } = resolveStudioGeometry(source, stage?.layout);
  const platforms = new Map(getPlatforms(rig).map(deck => ['deck:' + deck.id, deck]));
  const pods = new Map(rig.trussPods.map(pod => [trussOrganizationKey(pod.id, stage?.layout, source), pod]));
  const walls = new Map(planWalls(rig, stage).map(({ frame }) => ['wall:' + frame.id, frame]));
  const members = new Map(stage?.organization?.members.map(member => [member.object, member]));
  let left = -4, top = -2, right = 4, bottom = 2;
  const include = (x: number, z: number, dx = 0, dz = 0) => {
    left = Math.min(left, x - dx);
    top = Math.min(top, z - dz);
    right = Math.max(right, x + dx);
    bottom = Math.max(bottom, z + dz);
  };
  const groups = [];
  for (const { key, label, position: { x, z }, fixture } of organizationObjects(source, stage, 'all')) {
    if (scope?.hidden.has(key)) continue;
    include(x, z, 0.5, 0.5);
    const fields = members.get(key)?.fields ?? {};
    const title = [label, ...Object.keys(fields).sort().map(field => `${field}: ${fields[field]}`)].join('\n');
    const deck = platforms.get(key), pod = pods.get(key), wall = walls.get(key);
    let shape: string;
    if (deck) {
      include(x, z, deck.width / 2, deck.depth / 2);
      shape = `<rect x="${x - deck.width / 2}" y="${z - deck.depth / 2}" width="${deck.width}" height="${deck.depth}"/>`;
    } else if (pod?.shape === 'circle') {
      include(x, z, pod.width / 2, pod.width / 2);
      shape = `<circle cx="${x}" cy="${z}" r="${pod.width / 2}"/>`;
    } else if (pod) {
      const points = trussCenterLine(pod).map(point => podWorldPoint(pod, point));
      for (const point of points) include(point.x, point.z);
      shape = `<polyline points="${points.map(point => `${point.x},${point.z}`).join(' ')}"/>`;
    } else if (wall) {
      const axis = widthAxis(wall.yaw);
      const dx = axis.x * wall.width / 2, dz = axis.z * wall.width / 2;
      include(x, z, Math.abs(dx), Math.abs(dz));
      shape = `<line x1="${x - dx}" y1="${z - dz}" x2="${x + dx}" y2="${z + dz}"/>`;
    } else if (fixture) {
      const symbol = symbolForHardware(fixture.group.type, fixture.group.catalogId);
      const paths = symbol.plan.map(spec => `<path d="${specToSvgPath(spec)}"/>`).join('');
      shape = `<g transform="translate(${x} ${z}) rotate(${-fixture.yaw * 180 / Math.PI})">${paths}</g>`;
    } else {
      shape = `<rect x="${x - 0.25}" y="${z - 0.25}" width="0.5" height="0.5"/>`;
    }
    groups.push(`<g data-object="${escape(key)}"><title>${escape(title)}</title>${shape}</g>`);
  }
  const width = right - left + 2;
  const heading = `${rig.name} · Plan in metres`;
  const scopeLabel = stageScopeLabel(scope);
  const fit = (text: string, size: number) => Math.min(size, (width - 2) / (0.68 * [...text].length));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left - 1} ${top - 2} ${width} ${bottom - top + 3}">
<title>${escape(rig.name)}</title>
<text x="${left}" y="${top - 1.45}" font-size="${fit(heading, 0.34)}">${escape(heading)}</text>
<text x="${left}" y="${top - 0.9}" font-size="${fit(scopeLabel, 0.24)}">${escape(scopeLabel)}</text>
<g fill="none" stroke="#172437" stroke-width="0.065">${groups.join('\n')}</g>
</svg>\n`;
}
