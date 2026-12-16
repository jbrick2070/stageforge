import { formatCsv, type CsvValue } from './csv';
import { specToSvgPath, symbolForHardware } from './equipmentSymbols';
import { DEFAULT_FIXTURE_LABEL_TOKEN, resolveFixtureLabel, type FixtureLabelToken } from './fixtureLabel';
import { linkedSelectionObjects } from './linkedSelection';
import { stageExportScopeLabel, type StageExportScope } from './stageExportScope';
import type { NativeStage } from './showFile';
import type { RigConfig } from '../types/show';
import { resolveSeatingBlock, wallPlanSegments } from './venueArchitecture';
import { evaluateVenueSightlines } from './venueSightlines';

const XML_ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
function xml(value: string) {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, '\ufffd')
    .replace(/[&<>"']/g, char => XML_ENTITIES[char]);
}

export function exportStageFieldsCsv(rig: RigConfig, stage?: NativeStage, scope?: StageExportScope): string {
  const organization = stage?.organization;
  const members = new Map(organization?.members.map(member => [member.object, member]));
  const layers = new Map(organization?.layers.map(layer => [layer.id, layer.name]));
  const rows: CsvValue[][] = [['Scope', 'Object ID', 'Object', 'Layer ID', 'Layer', 'Field', 'Type', 'Value']];
  const label = stageExportScopeLabel(scope);
  const names = new Map(linkedSelectionObjects(rig, stage).map(object => [object.organizationKey, object.label]));
  for (const key of [...members.keys()].sort()) {
    const object = names.get(key);
    const member = members.get(key)!;
    if (object === undefined || !member.fields || scope?.hidden.has(key)) continue;
    for (const field of Object.keys(member.fields).sort()) {
      const value = member.fields[field];
      rows.push([label, key, object, member.layerId, layers.get(member.layerId ?? ''), field, typeof value,
        typeof value === 'boolean' ? String(value) : value]);
    }
  }
  if (rows.length === 1) rows.push([label, '', '', '', '', '', '', '']);
  return formatCsv(rows, { guardFreeText: true });
}

/** Standalone top plan with object titles and authored layer IDs, using X/Z in metres. */
export function exportStageSvg(
  rig: RigConfig, stage?: NativeStage, scope?: StageExportScope,
  fixtureLabelToken: FixtureLabelToken = DEFAULT_FIXTURE_LABEL_TOKEN,
): string {
  const members = new Map(stage?.organization?.members.map(member => [member.object, member]));
  let left = -4, top = -2, right = 4, bottom = 2;
  function include(x: number, z: number, margin = 0) {
    left = Math.min(left, x - margin);
    top = Math.min(top, z - margin);
    right = Math.max(right, x + margin);
    bottom = Math.max(bottom, z + margin);
  }
  const groups: string[] = [];
  for (const { organizationKey: key, label, target, outline, fixture, layer } of linkedSelectionObjects(rig, stage)) {
    if (scope?.hidden.has(key)) continue;
    const member = members.get(key);
    const fields = member?.fields ?? {};
    const fixtureLabel = fixture && resolveFixtureLabel(fixtureLabelToken, {
      label: fixture.label,
      modelName: fixture.group.modelName,
      fixtureId: fixture.fixtureId,
    }, fields);
    const title = [fixtureLabel ?? label, ...Object.keys(fields).sort().map(field => `${field}: ${fields[field]}`)].join('\n');
    let shape: string;
    if (fixture) {
      const { x, z } = fixture.position;
      const symbol = symbolForHardware(fixture.group.type, fixture.group.catalogId);
      include(x, z, 0.6);
      const paths = symbol.plan.map(spec => `<path d="${specToSvgPath(spec)}"/>`).join('');
      shape = `<g transform="translate(${x} ${z}) rotate(${-fixture.yaw * 180 / Math.PI})">${paths}</g>`;
    } else {
      for (const point of outline) include(point.x, point.z);
      const points = outline.map(point => `${point.x},${point.z}`).join(' ');
      shape = target.kind === 'truss' || target.kind === 'wall'
        ? `<polyline points="${points}"/>` : `<polygon points="${points}"/>`;
    }
    const layerAttrs = member?.layerId ? ` data-layer-id="${xml(member.layerId)}" data-layer="${xml(layer ?? '')}"` : '';
    groups.push(`<g data-object="${xml(key)}"${layerAttrs}><title>${xml(title)}</title>${shape}</g>`);
  }
  const venueWalls = stage?.venue?.shell?.walls ?? [];
  if (venueWalls.length) {
    const segs: string[] = [];
    for (const [idx, wall] of venueWalls.entries()) {
      include(wall.x1, wall.z1, 0.3);
      include(wall.x2, wall.z2, 0.3);
      const { solid, openings } = wallPlanSegments(wall);
      const label = wall.label?.trim() || `Venue wall ${idx + 1}`;
      const solidMarkup = solid
        .map(s => `<line x1="${s.x1}" y1="${s.z1}" x2="${s.x2}" y2="${s.z2}" stroke-width="${Math.max(0.08, wall.thickness ?? 0.3)}"/>`)
        .join('');
      const openMarkup = openings
        .map(o => `<line x1="${o.x1}" y1="${o.z1}" x2="${o.x2}" y2="${o.z2}" stroke="#4b7b9f" stroke-width="0.06" stroke-dasharray="0.18 0.14"/>`)
        .join('');
      segs.push(`<g data-object="venue-wall:${xml(wall.id)}"><title>${xml(label)}</title>${solidMarkup}${openMarkup}</g>`);
    }
    groups.push(`<g data-object="venue:shell">${segs.join('')}</g>`);
  }
  const seatingBlocks = stage?.venue?.seating?.blocks ?? [];
  if (seatingBlocks.length) {
    const blockMarkup: string[] = [];
    for (const block of seatingBlocks) {
      const resolved = resolveSeatingBlock(block);
      const halfW = resolved.totalWidthM / 2;
      const toW = (lx: number, lz: number) => ({
        x: block.origin.x + lx * resolved.cosYaw + lz * resolved.sinYaw,
        z: block.origin.z - lx * resolved.sinYaw + lz * resolved.cosYaw,
      });
      const corners = [
        toW(-halfW, 0),
        toW(halfW, 0),
        toW(halfW, resolved.totalDepthM),
        toW(-halfW, resolved.totalDepthM),
      ];
      for (const p of corners) include(p.x, p.z, 0.3);
      const outlinePts = corners.map(p => `${p.x},${p.z}`).join(' ');
      const runLines = resolved.seatRuns
        .map((run) => {
          const a = toW(run.localMinX, run.localCenterZ);
          const b = toW(run.localMaxX, run.localCenterZ);
          return `<line x1="${a.x}" y1="${a.z}" x2="${b.x}" y2="${b.z}" stroke="#5a6f88" stroke-width="0.22"/>`;
        })
        .join('');
      const wcPolys = resolved.wheelchairSpots
        .map((wc) => {
          const pts = [
            toW(wc.localMinX, wc.localMinZ),
            toW(wc.localMaxX, wc.localMinZ),
            toW(wc.localMaxX, wc.localMaxZ),
            toW(wc.localMinX, wc.localMaxZ),
          ].map(p => `${p.x},${p.z}`).join(' ');
          return `<polygon points="${pts}" stroke="#2c6e9b" stroke-width="0.08"/>`;
        })
        .join('');
      const inv = resolved.inventory;
      const title = `${block.label} (${inv.regularSeats} seats, ${inv.wheelchairSpots} ADA, ${inv.removedSeats} removed)`;
      blockMarkup.push(`<g data-object="venue-seating:${xml(block.id)}"><title>${xml(title)}</title><polygon points="${outlinePts}" stroke="#3f546d" stroke-width="0.08"/>${runLines}${wcPolys}</g>`);
    }
    groups.push(`<g data-object="venue:seating">${blockMarkup.join('')}</g>`);
  }
  if (stage?.venue?.sightlines) {
    const sl = evaluateVenueSightlines(rig, stage);
    const rayMarkup: string[] = [];
    for (const ray of sl.rays) {
      const endX = ray.hitPoint ? ray.hitPoint.x : ray.target.x;
      const endZ = ray.hitPoint ? ray.hitPoint.z : ray.target.z;
      include(ray.eye.x, ray.eye.z);
      include(endX, endZ);
      const color = ray.status === 'obstructed' ? '#dc2626' : ray.status === 'grazing' ? '#d97706' : '#16a34a';
      const dash = ray.status === 'grazing' ? ' stroke-dasharray="0.28 0.16"' : '';
      rayMarkup.push(`<line x1="${ray.eye.x.toFixed(3)}" y1="${ray.eye.z.toFixed(3)}" x2="${endX.toFixed(3)}" y2="${endZ.toFixed(3)}" stroke="${color}" stroke-width="0.06"${dash}><title>${xml(`${ray.viewpointLabel} -> ${ray.targetLabel}: ${ray.reason}`)}</title></line>`);
      if (ray.hitPoint) {
        rayMarkup.push(`<circle cx="${ray.hitPoint.x.toFixed(3)}" cy="${ray.hitPoint.z.toFixed(3)}" r="0.16" fill="#dc2626"/>`);
      }
    }
    if (rayMarkup.length) {
      groups.push(`<g data-object="venue:sightlines"><title>${xml(sl.planningNote)}</title>${rayMarkup.join('')}</g>`);
    }
  }
  const width = right - left + 2;
  const heading = `${rig.name} · Plan in metres`;
  const scopeLabel = stageExportScopeLabel(scope);
  const fit = (value: string, size: number) => Math.min(size, (width - 2) / (0.68 * [...value].length));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left - 1} ${top - 2} ${width} ${bottom - top + 3}">
<title>${xml(rig.name)}</title>
<text x="${left}" y="${top - 1.45}" font-size="${fit(heading, 0.34)}">${xml(heading)}</text>
<text x="${left}" y="${top - 0.9}" font-size="${fit(scopeLabel, 0.24)}">${xml(scopeLabel)}</text>
<g fill="none" stroke="#172437" stroke-width="0.065">${groups.join('\n')}</g>
</svg>\n`;
}
