import { exchangeOrganizationName, orderedOrganizationEntries, trussOrganizationKey } from './stageOrganization';
import { modelPlanFootprint, modelWorldY } from './stageModels';
import { stageExportOrganization, stageExportScopeLabel, type StageExportScope } from './stageExportScope';
import { planWalls } from './stagePlan';
import { DxfWriter, LWPolylineFlags, Units, point2d, point3d } from '@tarikjabiri/dxf';
import type { DxfBlock, ExtendedData } from '@tarikjabiri/dxf';
import type { FixtureType, FloorFxType, PlanPoint, RigConfig, StagePropKind } from '../types/show';
import { formatDmxLabel } from './dmxPatch';
import { getPlatforms, podWorldPoint, stageSurfaceHeight, trussCenterLine } from './stageDesign';
import { PROP_CATALOG } from './stageProps';
import { placeFixtures, type FixturePlacement } from './fixturePlacement';
import { dxfBlockName, symbolForHardware } from './equipmentSymbols';
import type { NativeStage } from './showFile';
import { authoredWallFrames, resolveStudioGeometry } from './studioGeometry';
import { resolveSeatingBlock, wallPlanSegments } from './venueArchitecture';
import { evaluateVenueAccessAndDrapes } from './venueAccessDrapes';
import { evaluateVenueSightlines } from './venueSightlines';

type Equipment = FixtureType | FloorFxType;
type ShapeWriter = Pick<DxfWriter, 'addLWPolyline' | 'addLine' | 'addCircle'>;
const degrees = 180 / Math.PI;

// StageForge uses Y up, Z downstage. CAD model space uses Z up, Y upstage.
function cad(p: PlanPoint, elevation: number) {
  return point3d(p.x, -p.z, elevation);
}
function labelText(value: string) {
  // Keep the ASCII exchange stream intact, including for Unicode names and pasted newlines.
  return value.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/[\\%\u0080-\uffff]/g, ch =>
    '\\U+' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
}
function addProperty(data: ExtendedData, value: string) {
  // Writer 2.10.1 discards each chunk's final character. Supply a terminator for
  // each 255-byte DXF group so the full original ASCII value survives round-trip.
  const encoded = labelText(value);
  for (let i = 0; i < Math.max(encoded.length, 1); i += 255) {
    data.string(encoded.slice(i, i + 255) + ' ');
  }
}
function outline(writer: ShapeWriter, points: PlanPoint[], elevation: number, layerName: string, closed: boolean) {
  return writer.addLWPolyline(points.map(p => ({ point: point2d(p.x, -p.z) })), {
    layerName, elevation, flags: closed ? LWPolylineFlags.Closed : LWPolylineFlags.None,
  });
}
function rectangle(x: number, z: number, width: number, depth: number): PlanPoint[] {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ x: x+a*width/2, z: z+b*depth/2 }));
}

// Drafting symbols come from equipmentSymbols (same silhouettes as 3D models, 2D plan and picker).
function fixtureSymbol(block: DxfBlock, type: Equipment, catalogId?: string) {
  const symbol = symbolForHardware(type, catalogId);
  for (const spec of symbol.plan) {
    if (spec.kind === 'circle') {
      block.addCircle(point3d(spec.cx, -spec.cy, 0), spec.r);
    } else if (spec.kind === 'rect') {
      const pts: PlanPoint[] = [
        { x: spec.x, z: spec.y },
        { x: spec.x + spec.w, z: spec.y },
        { x: spec.x + spec.w, z: spec.y + spec.h },
        { x: spec.x, z: spec.y + spec.h },
      ];
      outline(block, pts, 0, '0', true);
    } else if (spec.pts.length >= 2) {
      if (spec.pts.length === 2 && !spec.closed) {
        block.addLine(point3d(spec.pts[0][0], -spec.pts[0][1], 0), point3d(spec.pts[1][0], -spec.pts[1][1], 0));
      } else {
        outline(block, spec.pts.map(([x, z]) => ({ x, z })), 0, '0', spec.closed);
      }
    }
  }
}

// Installed support footprints from the scenic models, in local metres.
function propSymbol(block: DxfBlock, kind: StagePropKind) {
  const foot = (x: number, width: number, depth: number, elevation=0) =>
    outline(block, rectangle(x,0,width,depth), elevation,'0',true);
  switch (kind) {
    case 'arch': foot(-3.5,1.3,1.3); foot(3.5,1.3,1.3); break;
    case 'star': foot(-1.12,0.48,0.36); foot(1.12,0.48,0.36); break;
    case 'tentacle': foot(0,1.85,1.85); break;
    case 'marquee': foot(0,1.45,1.05); break;
    case 'riser': foot(0,4,2.35,0.98); break;
  }
}

/** Editable R2010 model-space plan. All dimensions, block coordinates and elevations are metres. */
export function exportStageDxf(sourceRig: RigConfig, stage?: NativeStage, scope?: StageExportScope): string {
  const { rig, hangs, props: authoredProps } = resolveStudioGeometry(sourceRig, stage?.layout);
  const drawing = new DxfWriter();
  drawing.setVariable('$ACADVER', { 1: 'AC1024' });
  drawing.setUnits(Units.Meters);
  drawing.setVariable('$MEASUREMENT', { 70: 1 });
  for (const [name, color] of [['DECKS',4],['TRUSSES',2],['FIXTURES',1],['PROPS',3],['LABELS',7],['PATCH_TAGS',-7],['VENUE_WALLS',8],['VENUE_SEATING',5],['VENUE_SIGHTLINES',6],['VENUE_STAIRS',3],['VENUE_RAMPS',4],['VENUE_DRAPES',6]] as const) {
    drawing.addLayer(name, color, 'Continuous');
  }
  const organization = stageExportOrganization(stage?.organization, scope);
  const members = new Map(organization?.members.map(member => [member.object, member]));
  const layers = new Map(orderedOrganizationEntries(organization?.layers ?? []).map(entry => [entry.id, exchangeOrganizationName('SF_LAYER', entry)]));
  const classes = new Map(organization?.classes.map(entry => [entry.id, exchangeOrganizationName('SF_CLASS', entry)]));
  for (const name of layers.values()) drawing.addLayer(name, 7, 'Continuous');
  const layerFor = (key: string, fallback: string) => layers.get(members.get(key)?.layerId ?? '') ?? fallback;
  function addClasses(entity: { addXData: (name: string) => ExtendedData }, key: string) {
    const tags = members.get(key)?.classIds;
    if (tags?.length) {
      const data = entity.addXData('STAGEFORGE');
      for (const id of tags) addProperty(data, classes.get(id)!);
    }
  }
  // Same frames StageEngine builds: every secondary wall plus a custom main-led (stock fallbacks filled in).
  const walls = authoredWallFrames(rig, stage);
  if (members.has('wall:main-led') && !walls.some(wall => wall.id === 'main-led')) {
    const main = planWalls(rig, stage).find(wall => wall.primary);
    if (main) walls.unshift(main.frame);
  }
  const visibleWalls = walls.filter(wall => !scope?.hidden.has('wall:' + wall.id));
  const visibleHangs = (hangs ?? [])
    .map((hang, index) => ({ hang, key: 'hang:' + hang.id, number: index + 1 }))
    .filter(({ key }) => !scope?.hidden.has(key));
  if (visibleHangs.length) drawing.addLayer('PA', 5, 'Continuous');
  if (visibleWalls.length) drawing.addLayer('VIDEO_WALLS', 6, 'Continuous');
  drawing.tables.addAppId('STAGEFORGE');
  const defined = new Set<string>();
  let minX = 0, downstage = 0;
  function include(p: PlanPoint) {
    minX = Math.min(minX, p.x);
    downstage = Math.max(downstage, p.z);
  }
  function label(name: string, p: PlanPoint, elevation: number, size=0.19, layerName='LABELS') {
    drawing.addText(cad(p,elevation),size,labelText(name),{ layerName });
  }
  function fixture(unit: FixturePlacement) {
    const key = 'fixture:' + unit.unitId;
    if (scope?.hidden.has(key)) return;
    const { group, position: p, yaw: rotation } = unit;
    const elevation = p.y;
    const name = dxfBlockName(group.type, group.catalogId);
    if (!defined.has(name)) { fixtureSymbol(drawing.addBlock(name), group.type, group.catalogId); defined.add(name); }
    const insert = drawing.addInsert(name,cad(p,elevation),{layerName:layerFor(key, 'FIXTURES'),rotationAngle: rotation * degrees});
    const metadata = insert.addXData('STAGEFORGE');
    addProperty(metadata,group.modelName);
    addProperty(metadata,group.id);
    for (const id of members.get(key)?.classIds ?? []) addProperty(metadata, classes.get(id)!);
    const patchLabel = `${formatDmxLabel(unit.universe, unit.address)}${unit.patched ? '' : ' (invalid patch)'}`;
    addProperty(metadata,patchLabel);
    if (group.catalogId !== undefined) addProperty(metadata, group.catalogId);
    if (unit.fixtureId) addProperty(metadata, `FixtureID: ${unit.fixtureId}`);
    if (unit.label) {
      addProperty(metadata, `Fixture label: ${unit.label}`);
      label(unit.label, { x: p.x + 0.18, z: p.z - 0.15 }, elevation, 0.13);
    }
    label(patchLabel,{x:p.x+0.18,z:p.z+0.1},elevation,0.13,'PATCH_TAGS');
    include(p);
  }

  for (const deck of getPlatforms(rig)) {
    const corners = rectangle(deck.x,deck.z,deck.width,deck.depth);
    const key = 'deck:' + deck.id;
    if (scope?.hidden.has(key)) continue;
    addClasses(outline(drawing,corners,deck.height,layerFor(key, 'DECKS'),true), key);
    corners.forEach(include);
    label(deck.name,{x:corners[0].x+0.12,z:corners[0].z+0.30},deck.height);
  }
  for (const pod of rig.trussPods) {
    let labelAt: PlanPoint;
    const key = trussOrganizationKey(pod.id, stage?.layout, sourceRig);
    if (scope?.hidden.has(key)) continue;
    const layerName = layerFor(key, 'TRUSSES');
    if (pod.shape === 'circle') {
      addClasses(drawing.addCircle(cad(pod,pod.baseY),pod.width/2,{layerName}), key);
      include({x:pod.x-pod.width/2,z:pod.z+pod.width/2});
      labelAt = {x:pod.x,z:pod.z-pod.width/2};
    } else {
      const points = trussCenterLine(pod).map(p => podWorldPoint(pod,p));
      if (points.length < 2) continue;
      const first = points[0], last = points[points.length-1];
      const closed = points.length > 2 && Math.hypot(first.x-last.x,first.z-last.z)<0.0001;
      addClasses(outline(drawing,closed ? points.slice(0,-1) : points,pod.baseY,layerName,closed), key);
      points.forEach(include);
      labelAt = first;
    }
    label(pod.name,{x:labelAt.x,z:labelAt.z-0.24},pod.baseY);
  }
  // Shared with the MVR export and StageEngine's mount distribution.
  for (const unit of placeFixtures(rig)) {
    fixture(unit);
  }
  for (const prop of rig.props ?? []) {
    if (scope?.hidden.has(`scenery:${prop.id}`)) continue;
    const name = 'PROP_' + prop.kind.toUpperCase();
    if (!defined.has(name)) { propSymbol(drawing.addBlock(name),prop.kind); defined.add(name); }
    const elevation = stageSurfaceHeight(rig,prop.x,prop.z);
    const insert = drawing.addInsert(name,cad(prop,elevation),{layerName:layerFor('scenery:' + prop.id, 'PROPS'),rotationAngle:prop.rotation,
      scaleFactor:point3d(prop.scale,prop.scale,prop.scale)});
    const data = insert.addXData('STAGEFORGE');
    addProperty(data,prop.id);
    for (const id of members.get('scenery:' + prop.id)?.classIds ?? []) addProperty(data, classes.get(id)!);
    include(prop);
    label(PROP_CATALOG[prop.kind].label,{x:prop.x+0.12,z:prop.z+0.4*prop.scale},elevation);
  }
  for (const [i, prop] of authoredProps.entries()) {
    if (scope?.hidden.has(`prop:${prop.id}`)) continue;
    const name = prop.type === 'inflatable' ? 'SF_INFLATABLE' : 'SF_SCENIC';
    if (!defined.has(name)) {
      const block = drawing.addBlock(name);
      if (prop.type === 'inflatable') block.addCircle(point3d(0, 0, 0), 0.5);
      else outline(block, rectangle(0, 0, 0.95, 0.7), 0, '0', true);
      defined.add(name);
    }
    const elevation = stageSurfaceHeight(rig, prop.x, prop.z);
    const key = 'prop:' + prop.id;
    addClasses(drawing.addInsert(name, cad(prop, elevation), { layerName: layerFor(key, 'PROPS') }), key);
    include(prop);
    label(`${prop.type === 'inflatable' ? 'Inflatable' : 'Scenic'} ${i + 1}`, { x: prop.x + 0.15, z: prop.z + 0.3 }, elevation);
  }
  if (visibleHangs.length) {
    const block = drawing.addBlock('SF_PA_HANG');
    outline(block, rectangle(0, 0, 1.1, 0.55), 0, '0', true);
    block.addLine(point3d(0, 0, 0), point3d(0, -0.8, 0));
    for (const { hang, key, number } of visibleHangs) {
      const insert = drawing.addInsert('SF_PA_HANG', cad(hang, hang.y), { layerName: layerFor(key, 'PA'), rotationAngle: hang.yaw });
      const data = insert.addXData('STAGEFORGE');
      for (const id of members.get(key)?.classIds ?? []) addProperty(data, classes.get(id)!);
      addProperty(data, `PA Hang ${number}`);
      addProperty(data, `${hang.count} boxes · yaw ${hang.yaw} · tilt ${hang.tilt} · splay ${hang.splay}`);
      include(hang);
      label(`PA ${number} (${hang.count}x)`, { x: hang.x + 0.2, z: hang.z + 0.3 }, hang.y);
    }
  }
  for (const wall of visibleWalls) {
    const { width: w, x, y, z } = wall;
    // Three.js yaw about +Y maps local +X to (cos, -sin) in plan; cad() then flips Z.
    const rad = (wall.yaw * Math.PI) / 180;
    const dx = Math.cos(rad) * (w / 2), dz = -Math.sin(rad) * (w / 2);
    const pts: PlanPoint[] = [{ x: x - dx, z: z - dz }, { x: x + dx, z: z + dz }];
    const key = 'wall:' + wall.id;
    addClasses(outline(drawing, pts, y, layerFor(key, 'VIDEO_WALLS'), false), key);
    pts.forEach(include);
    label(wall.label || wall.id, { x: x + 0.15, z: z - 0.25 }, y);
  }
  for (const model of stage?.layout?.models ?? []) {
    const key = `model:${model.id}`;
    if (scope?.hidden.has(key)) continue;
    const points = modelPlanFootprint(model);
    const elevation = modelWorldY(rig, model);
    addClasses(outline(drawing, points, elevation, layerFor(key, 'PROPS'), true), key);
    points.forEach(include);
    label(model.name, model, elevation);
  }
  for (const [idx, wall] of (stage?.venue?.shell?.walls ?? []).entries()) {
    const elev = wall.baseY ?? 0;
    const { solid } = wallPlanSegments(wall);
    for (const seg of solid) {
      const pts: PlanPoint[] = [{ x: seg.x1, z: seg.z1 }, { x: seg.x2, z: seg.z2 }];
      outline(drawing, pts, elev, 'VENUE_WALLS', false);
      pts.forEach(include);
    }
    const mid = { x: (wall.x1 + wall.x2) / 2, z: (wall.z1 + wall.z2) / 2 };
    label(wall.label?.trim() || `Venue wall ${idx + 1}`, mid, elev);
  }
  for (const block of stage?.venue?.seating?.blocks ?? []) {
    const resolved = resolveSeatingBlock(block);
    const halfW = resolved.totalWidthM / 2;
    const toW = (lx: number, lz: number): PlanPoint => ({
      x: block.origin.x + lx * resolved.cosYaw + lz * resolved.sinYaw,
      z: block.origin.z - lx * resolved.sinYaw + lz * resolved.cosYaw,
    });
    const corners = [
      toW(-halfW, 0),
      toW(halfW, 0),
      toW(halfW, resolved.totalDepthM),
      toW(-halfW, resolved.totalDepthM),
    ];
    outline(drawing, corners, block.origin.y, 'VENUE_SEATING', true);
    corners.forEach(include);
    for (const run of resolved.seatRuns) {
      outline(drawing, [toW(run.localMinX, run.localCenterZ), toW(run.localMaxX, run.localCenterZ)], run.worldY, 'VENUE_SEATING', false);
    }
    const inv = resolved.inventory;
    label(`${block.label} (${inv.regularSeats} seats, ${inv.wheelchairSpots} ADA)`, toW(0, resolved.totalDepthM / 2), block.origin.y);
  }
  if (stage?.venue?.sightlines) {
    const sl = evaluateVenueSightlines(rig, stage);
    for (const ray of sl.rays) {
      const endPt = ray.hitPoint ?? ray.target;
      drawing.addLine(
        cad({ x: ray.eye.x, z: ray.eye.z }, ray.eye.y),
        cad({ x: endPt.x, z: endPt.z }, endPt.y),
        { layerName: 'VENUE_SIGHTLINES' },
      );
      include({ x: ray.eye.x, z: ray.eye.z });
      include({ x: endPt.x, z: endPt.z });
    }
    if (sl.rays.length) {
      label(sl.planningNote, { x: minX, z: downstage + 2.55 }, 0, 0.2);
    }
  }
  if (stage?.venue?.stairs?.length || stage?.venue?.ramps?.length || stage?.venue?.drapes?.length) {
    const ad = evaluateVenueAccessAndDrapes(rig, stage);
    for (const st of ad.stairs) {
      outline(drawing, [...st.planCorners], st.bottomY, 'VENUE_STAIRS', true);
      st.planCorners.forEach(include);
      if (st.topLandingCorners?.length) {
        outline(drawing, [...st.topLandingCorners], st.topY, 'VENUE_STAIRS', true);
        st.topLandingCorners.forEach(include);
      }
      label(`${st.label} (${st.risers}R ${st.widthM.toFixed(2)}m)`, { x: st.footprint.cx, z: st.footprint.cz }, st.topY);
    }
    for (const rm of ad.ramps) {
      outline(drawing, [...rm.planCorners], rm.bottomY, 'VENUE_RAMPS', true);
      rm.planCorners.forEach(include);
      label(`${rm.label} (1:${rm.slopeRatio} ${rm.totalLengthM.toFixed(1)}m)`, { x: rm.footprint.cx, z: rm.footprint.cz }, rm.topY);
    }
    for (const dr of ad.drapes) {
      outline(drawing, [...dr.planPoints], dr.bottomY, 'VENUE_DRAPES', false);
      dr.planPoints.forEach(include);
      const mid = dr.planPoints[Math.floor(dr.planPoints.length / 2)];
      if (mid) label(`${dr.label} (${dr.fabric})`, mid, dr.bottomY + dr.heightM);
    }
  }
  label(stageExportScopeLabel(scope), { x: minX, z: downstage + 1.65 }, 0, 0.22);
  if (organization?.layers.some(layer => layer.parentId)) {
    label('DXF layers are flat. World positions are preserved.', { x: minX, z: downstage + 2.1 }, 0, 0.22);
  }
  label(`${rig.name}   |   PLAN IN METRES   |   +Y UPSTAGE`,{x:minX,z:downstage+1.2},0,0.3);
  return drawing.stringify().replace(/\r?\n/g,'\r\n') + '\r\n';
}
