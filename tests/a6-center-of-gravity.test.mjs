import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const load = path => compiler.ssrLoadModule(`/src/data/${path}.ts`);
const { createBlankDesign } = await load('stageDesign');
const { evaluateRigLoads, formatSupportReactionsCsv } = await load('rigLoads');
const { buildShowPaperwork } = await load('showPaperwork');
const { buildPlotPlan } = await load('plotPlan');
const { ledPlacement } = await load('stageEquipment');
const { PlotPlanPage } = await compiler.ssrLoadModule('/src/components/PlotPlanPage.tsx');
const { RigCenterOfGravitySummary } = await compiler.ssrLoadModule('/src/components/RigCenterOfGravitySummary.tsx');
const { DEFAULT_MEASURE_OVERLAY_OPTIONS, isMeasureOverlayActive, MeasureOverlay3D } =
  await compiler.ssrLoadModule('/src/engine/measureOverlay.ts');

const near = (actual, expected, tolerance = 1e-9) => {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);
};

function nearPoint(actual, expected) {
  assert.ok(actual);
  for (const axis of ['x', 'y', 'z']) near(actual[axis], expected[axis]);
}

function fixture(id, catalogId, x, y, z, dmxStartChannel = 1) {
  return {
    id, catalogId, modelName: id, type: 'beam', count: 1, dmxUniverse: 1, dmxStartChannel,
    unitOverrides: [{ index: 0, pose: { x, y, z, yaw: 0 } }],
  };
}

function pod(overrides = {}) {
  return {
    id: 'front', name: 'Front truss', shape: 'box', width: 10, x: 0, z: 0, baseY: 8, rotationY: 0,
    motorized: false, motorMinY: 8, motorMaxY: 8,
    trussProfileId: 'prolyte-h30v', hoistId: 'chainmaster-d8plus-500', hoistCount: 2,
    fixtures: [], ...overrides,
  };
}

function rigWith(...pods) {
  const rig = createBlankDesign();
  rig.venue = 'arena';
  rig.trussPods = pods;
  return rig;
}

function asymmetricPod(overrides = {}) {
  return pod({ fixtures: [
    fixture('MAC Ultra', 'martin-mac-ultra-performance', -1, -1, 1.25),
    fixture('BMFL Spot', 'robe-bmfl-spot', 3, -0.3, -0.5, 49),
  ], ...overrides });
}

// H30V is 7 kg/m. A 44 kg MAC Ultra and a 36 kg BMFL contribute 49.4 and 40.6 kg
// at their authored mounts after the 1 kg clamp and 10% cable allowances.
const asymmetricMass = 160;
const asymmetricMoment = { x: 72.4, y: -61.58, z: 41.45 };
const asymmetricLocal = { x: 72.4 / 160, y: -61.58 / 160, z: 41.45 / 160 };

function assertReactionBalance(load) {
  const sum = load.points.reduce((mass, point) => mass + point.hoistLoadKg, 0);
  near(sum, load.centerOfGravity.totalModeledSuspendedKg);
  near(load.centerOfGravity.reactionBalanceErrorKg, 0);
  assert.equal(load.centerOfGravity.reactionBalanced, true);
}

test('symmetric fixtures leave X/Z centered and shift the suspended and roof centroids vertically by their mass', () => {
  const report = evaluateRigLoads(rigWith(pod({ fixtures: [
    fixture('Left MAC', 'martin-mac-ultra-performance', -2, -0.5, 0.2),
    fixture('Right MAC', 'martin-mac-ultra-performance', 2, -0.5, -0.2, 49),
  ] })));
  const load = report.pods[0];
  const cog = load.centerOfGravity;
  const totalSuspended = 70 + 2 * 49.4;
  const chainKg = 0.59 * 7.8;
  const totalRoof = totalSuspended + 2 * (17 + chainKg);
  const roofMomentY = -49.4 + 2 * chainKg * (7.8 / 2);
  near(cog.totalModeledSuspendedKg, totalSuspended);
  near(cog.totalModeledRoofKg, totalRoof);
  nearPoint(cog.localSuspendedCentroid, { x: 0, y: -49.4 / totalSuspended, z: 0 });
  nearPoint(cog.suspendedCentroid, { x: 0, y: 8 - 49.4 / totalSuspended, z: 0 });
  nearPoint(cog.roofCentroid, { x: 0, y: 8 + roofMomentY / totalRoof, z: 0 });
  nearPoint(report.centerOfGravity.suspendedCentroid, cog.suspendedCentroid);
  nearPoint(report.centerOfGravity.roofCentroid, cog.roofCentroid);
  assert.equal(cog.coverage, 'estimated');
  assert.equal(cog.unknownMassCount, 0);
  assert.equal(cog.unlocatedMassCount, 0);
  for (const point of load.points) near(point.hoistLoadKg, totalSuspended / 2);
  assertReactionBalance(load);
});

test('asymmetric fixture mass and both pick coordinates follow pod translation and +Y rotation', () => {
  const [original] = evaluateRigLoads(rigWith(asymmetricPod())).pods;
  nearPoint(original.centerOfGravity.localSuspendedCentroid, asymmetricLocal);
  nearPoint(original.centerOfGravity.suspendedCentroid, { ...asymmetricLocal, y: 8 + asymmetricLocal.y });
  const edited = asymmetricPod({ x: 4, baseY: 9, z: -3, rotationY: Math.PI / 2 });
  const [moved] = evaluateRigLoads(rigWith(edited)).pods;
  const cog = moved.centerOfGravity;
  const chainKg = 0.59 * 6.8;
  const roofMass = asymmetricMass + 2 * (17 + chainKg);
  const roofMomentY = asymmetricMoment.y + 2 * chainKg * (6.8 / 2);
  near(cog.totalModeledSuspendedKg, asymmetricMass);
  near(cog.totalModeledRoofKg, roofMass);
  nearPoint(cog.localSuspendedCentroid, asymmetricLocal);
  nearPoint(cog.suspendedCentroid, { x: 4 + asymmetricLocal.z, y: 9 + asymmetricLocal.y, z: -3 - asymmetricLocal.x });
  nearPoint(cog.roofCentroid, { x: 4 + asymmetricMoment.z / roofMass, y: 9 + roofMomentY / roofMass,
    z: -3 - asymmetricMoment.x / roofMass });

  const rightReaction = (asymmetricMass * 3.6 + asymmetricMoment.x) / 7.2;
  const expectedPicks = [{ x: 4, y: 9, z: 0.6 }, { x: 4, y: 9, z: -6.6 }];
  for (const [i, point] of moved.points.entries()) {
    nearPoint({ x: point.worldX, y: point.worldY, z: point.worldZ }, expectedPicks[i]);
    near(point.hoistLoadKg, i ? rightReaction : asymmetricMass - rightReaction);
    near(point.hoistLoadKg, original.points[i].hoistLoadKg);
  }
  assertReactionBalance(original);
  assertReactionBalance(moved);
});

test('each truss shape uses its geometric centerline centroid, including unequal path lengths and a closing segment', () => {
  const path = [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }];
  const cases = [
    ['box', undefined, 10, 0, 0],
    ['circle', undefined, 10 * Math.PI, 0, 0],
    ['chevron', undefined, 10 / Math.cos(0.36), 0, -2.5 * Math.tan(0.36)],
    ['path', path, 7, (4 * 2 + 3 * 4) / 7, (3 * 1.5) / 7],
    ['path', [...path, path[0]], 12, (4 * 2 + 3 * 4 + 5 * 2) / 12, (3 * 1.5 + 5 * 1.5) / 12],
  ];
  for (const [shape, vertices, lengthM, x, z] of cases) {
    const report = evaluateRigLoads(rigWith(pod({ shape, path: vertices })));
    const load = report.pods[0];
    assert.equal(load.centerOfGravity.coverage, 'complete', shape);
    assert.equal(report.centerOfGravity.coverage, 'complete', shape);
    assert.deepEqual(load.centerOfGravity.unknownReasons, []);
    near(load.centerOfGravity.totalModeledSuspendedKg, 7 * lengthM);
    nearPoint(load.centerOfGravity.localSuspendedCentroid, { x, y: 0, z });
    assertReactionBalance(load);
  }
});

test('unknown equipment yields incomplete modeled pod and rig coverage with actionable reasons', () => {
  const rig = rigWith(asymmetricPod({ trussProfileId: 'unlisted-truss', hoistId: 'unlisted-hoist' }));
  rig.trussPods[0].fixtures[0].catalogId = 'unlisted-fixture';
  const report = evaluateRigLoads(rig);
  const load = report.pods[0];
  assert.equal(load.trussSelfWeightKg, 0);
  assert.ok(load.points.every(point => point.hoistHardwareKg === 0));
  for (const cog of [load.centerOfGravity, report.centerOfGravity]) {
    assert.equal(cog.coverage, 'incomplete');
    assert.equal(cog.unknownMassCount, 4); // One truss, two hoist picks and one fixture.
    assert.equal(cog.unlocatedMassCount, 0);
    for (const id of ['unlisted-truss', 'unlisted-hoist', 'unlisted-fixture']) {
      assert.ok(cog.unknownReasons.some(reason => reason.includes(id)), cog.unknownReasons.join('\n'));
    }
    assert.ok(cog.suspendedCentroid);
  }
  assertReactionBalance(load);

  delete rig.trussPods[0].trussProfileId;
  delete rig.trussPods[0].hoistId;
  delete rig.trussPods[0].fixtures[0].catalogId;
  const legacy = evaluateRigLoads(rig).centerOfGravity;
  assert.equal(legacy.coverage, 'estimated');
  assert.equal(legacy.unknownMassCount, 0);
  assert.ok(legacy.unknownReasons.length > 0);
});

test('an unlocated fixture and a nonfinite flown pose are excluded and reported as incomplete', () => {
  const unlocated = fixture('Unlocated MAC', 'martin-mac-ultra-performance', 0, 0, 0);
  delete unlocated.unitOverrides;
  const rig = rigWith(pod({ shape: 'path', path: [], fixtures: [unlocated] }));
  const stage = { format: 'stageforge-native-stage', version: 1, walls: [
    { id: 'led-unknown', label: 'Unlocated LED', x: NaN, y: 3, z: 2, width: 2, height: 2 },
  ], screenEvents: [] };
  const report = evaluateRigLoads(rig, stage);
  assert.equal(report.pods[0].centerOfGravity.unlocatedMassCount, 1);
  assert.equal(report.centerOfGravity.unlocatedMassCount, 2);
  assert.equal(report.centerOfGravity.coverage, 'incomplete');
  assert.equal(report.centerOfGravity.suspendedCentroid, null);
  assert.equal(report.centerOfGravity.totalModeledSuspendedKg, 0);
  assert.equal(report.otherFlown[0].located, false);
  assert.equal(report.otherFlown[0].position, null);
  assert.match(report.centerOfGravity.unknownReasons.join('\n'), /Unlocated LED/);
  const brokenTransform = evaluateRigLoads(rigWith(pod({ rotationY: NaN })));
  assert.equal(brokenTransform.pods[0].centerOfGravity.suspendedCentroid, null);
  assert.equal(brokenTransform.centerOfGravity.roofCentroid, null);
  assert.equal(brokenTransform.centerOfGravity.unlocatedMassCount, 3); // Truss and two hoist picks.
});

test('authored and stock flown PA and LEDs have world coordinates and contribute to rig modeled mass', () => {
  const rig = rigWith(pod({ x: -1, z: 2 }));
  rig.audioRig.speakerProfile = 'k2';
  const stage = { format: 'stageforge-native-stage', version: 1, walls: [
    { id: 'main-led', x: 5, y: 4, z: -3, width: 3, height: 2 },
    { id: 'secondary', x: 2, y: 3, z: -1, width: 2, height: 2 },
  ], screenEvents: [], layout: { hangs: [{ x: -4, y: 10, z: 1, count: 5, splay: 4, tilt: 0, yaw: 0 }] } };
  const report = evaluateRigLoads(rig, stage);
  const expectedLoads = [
    { kg: 70, x: -1, y: 8, z: 2 },
    { kg: (123 * 5 + 150) / 2.20462, x: -4, y: 10, z: 1 },
    { kg: (3 * 2 * 62) / 2.20462, x: 5, y: 4, z: -3 },
    { kg: (2 * 2 * 62) / 2.20462, x: 2, y: 3, z: -1 },
  ];
  assert.equal(report.otherFlown.length, 3);
  for (const [index, item] of report.otherFlown.entries()) {
    assert.equal(item.located, true);
    nearPoint(item.position, expectedLoads[index + 1]);
    near(item.totalWeightKg, expectedLoads[index + 1].kg);
  }
  const mass = expectedLoads.reduce((sum, item) => sum + item.kg, 0);
  near(report.centerOfGravity.totalModeledSuspendedKg, mass);
  const average = (items, total, axis) => items.reduce((sum, item) => sum + item.kg * item[axis], 0) / total;
  nearPoint(report.centerOfGravity.suspendedCentroid, Object.fromEntries(['x', 'y', 'z'].map(axis =>
    [axis, average(expectedLoads, mass, axis)])));
  const roofBody = { ...expectedLoads[0], kg: 2 * 17 };
  const roofChain = { ...expectedLoads[0], y: 8 + 7.8 / 2, kg: 2 * 0.59 * 7.8 };
  near(report.centerOfGravity.totalModeledRoofKg, mass + roofBody.kg + roofChain.kg);
  nearPoint(report.centerOfGravity.roofCentroid, Object.fromEntries(['x', 'y', 'z'].map(axis =>
    [axis, average([...expectedLoads, roofBody, roofChain], mass + roofBody.kg + roofChain.kg, axis)])));
  assert.equal(report.centerOfGravity.coverage, 'estimated');

  rig.audioRig.lineArrays = true;
  Object.assign(rig.ledWall, { enabled: true, height: 3, width: 8, sideWings: true });
  const stock = evaluateRigLoads(rig);
  const [left, right, main, leftWing, rightWing] = stock.otherFlown;
  assert.ok(stock.otherFlown.every(item => item.located));
  nearPoint(left.position, { x: -rig.stageWidth / 2 - 1.35, y: 11.65, z: rig.stageDepth / 2 - 0.4 });
  nearPoint(right.position, { ...left.position, x: -left.position.x });
  const wall = ledPlacement(rig);
  nearPoint(main.position, wall);
  const wingOffset = wall.width * 0.5 + wall.wingGap + wall.wing.width * 0.5;
  nearPoint(leftWing.position, { x: wall.x - wingOffset, y: wall.y, z: wall.z + 2.2 });
  nearPoint(rightWing.position, { x: wall.x + wingOffset, y: wall.y, z: wall.z + 2.2 });
});

test('2D PlotPlan takes the exact pod and rig marker coordinates and statuses from paperwork loads', () => {
  const rig = rigWith(asymmetricPod({ x: 4, z: -3, rotationY: Math.PI / 2 }),
    pod({ id: 'upstage', name: 'Upstage truss', x: -3, z: 2, hoistId: 'unlisted-hoist' }));
  const stage = { format: 'stageforge-native-stage', version: 1, walls: [
    { id: 'main-led', x: 5, y: 4, z: -3, width: 3, height: 2 },
  ], screenEvents: [] };
  const paperwork = buildShowPaperwork(rig, stage, []);
  const options = { generatedDate: '2026-12-04' };
  const plan = buildPlotPlan(paperwork, rig, stage, options);
  assert.deepEqual(plan.centerOfGravityMarkers, buildPlotPlan(paperwork, rig, stage, options).centerOfGravityMarkers);
  const expected = [...paperwork.loads.pods.map(load => ({ id: load.podId, cog: load.centerOfGravity })),
    { id: null, cog: paperwork.loads.centerOfGravity }];
  assert.equal(plan.centerOfGravityMarkers.length, expected.length);
  for (const { id, cog } of expected) {
    const marker = plan.centerOfGravityMarkers.find(mark => id ? mark.scope === 'pod' && mark.podId === id : mark.scope === 'rig');
    assert.ok(marker);
    assert.equal(marker.x, cog.suspendedCentroid.x);
    assert.equal(marker.z, cog.suspendedCentroid.z);
    assert.equal(marker.coverage, cog.coverage);
  }
});

test('rendered SVG targets and paperwork rows expose the same CoG coordinates and coverage', () => {
  const rig = rigWith(asymmetricPod({ x: 4, z: -3, rotationY: Math.PI / 2, hoistId: 'unlisted-hoist' }));
  const paperwork = buildShowPaperwork(rig, undefined, []);
  const plan = buildPlotPlan(paperwork, rig, undefined, { generatedDate: '2026-12-04' });
  const svg = renderToStaticMarkup(createElement(PlotPlanPage, { plan }));
  const summary = renderToStaticMarkup(createElement(RigCenterOfGravitySummary, { loads: paperwork.loads, onExport: () => {} }));
  const print = renderToStaticMarkup(createElement(RigCenterOfGravitySummary, { loads: paperwork.loads, print: true }));
  assert.match(svg, /<svg[^>]+data-testid="plot-plan-svg"/);
  assert.match(summary, /<button[^>]*>[\s\S]*?Export point loads CSV/);
  for (const markup of [summary, print]) {
    assert.match(markup, /data-testid="center-of-gravity-warning"/);
    assert.match(markup, /Incomplete mass coverage/);
    assert.match(markup, /unlisted-hoist/);
  }

  const cases = [['pod', paperwork.loads.pods[0].centerOfGravity], ['rig', paperwork.loads.centerOfGravity]];
  for (const [scope, center] of cases) {
    const { x, y, z } = center.suspendedCentroid;
    const svgTarget = svg.match(new RegExp(`<g[^>]*data-cog-scope="${scope}"[^>]*>`))?.[0];
    assert.ok(svgTarget);
    assert.ok(svgTarget.includes(`data-cog-x="${x}" data-cog-z="${z}" data-cog-coverage="incomplete"`));
    const targetMarkup = svg.slice(svg.indexOf(svgTarget));
    assert.match(targetMarkup, /^<g[^>]*><title>[^<]*incomplete<\/title><g[^>]*><circle[^>]*><\/circle><path[^>]*>/);
    for (const markup of [summary, print]) {
      const row = markup.match(new RegExp(`<tr[^>]*data-cog-scope="${scope}"[^>]*>`))?.[0];
      assert.ok(row);
      assert.ok(row.includes(`data-cog-x="${x}" data-cog-y="${y}" data-cog-z="${z}" data-cog-coverage="incomplete"`));
      if (scope === 'pod') assert.ok(row.includes('data-cog-pod-id="front"'));
      assert.ok(markup.slice(markup.indexOf(row)).includes([x, y, z].map(value => value.toFixed(2)).join(', ')));
    }
  }
});

test('3D CoG builds one batch from exact report coordinates and removes the batch when disabled', () => {
  const rig = rigWith(asymmetricPod({ x: 4, z: -3, rotationY: Math.PI / 2, hoistId: 'unlisted-hoist' }));
  rig.platforms = [{ id: 'deck', name: 'Deck', x: 0, z: 0, width: 16, depth: 10, height: 1.25 }];
  const report = evaluateRigLoads(rig);
  const overlay = new MeasureOverlay3D();
  assert.equal(DEFAULT_MEASURE_OVERLAY_OPTIONS.showCenterOfGravity, false);
  assert.equal(isMeasureOverlayActive(DEFAULT_MEASURE_OVERLAY_OPTIONS), false);
  assert.equal(overlay.group.children.length, 0);

  overlay.updateCenterOfGravity(rig, report);
  const { markers, coverage, unknownReasons } = overlay.centerOfGravity();
  assert.equal(markers.length, 2);
  assert.equal(coverage, 'incomplete');
  assert.deepEqual(unknownReasons, report.centerOfGravity.unknownReasons);
  nearPoint(markers[0], report.pods[0].centerOfGravity.suspendedCentroid);
  nearPoint(markers[1], report.centerOfGravity.suspendedCentroid);
  assert.equal(overlay.group.children.length, 1);
  const [batch] = overlay.group.children;
  assert.equal(batch.type, 'LineSegments');
  const points = batch.geometry.getAttribute('position');
  assert.equal(points.count, 12);
  for (const [index, marker] of markers.entries()) {
    const end = index * 6 + 5;
    near(points.getX(end), marker.x, 1e-6);
    near(points.getZ(end), marker.z, 1e-6);
    assert.equal(points.getY(end), 1.25);
  }
  let disposals = 0;
  batch.geometry.addEventListener('dispose', () => { disposals++; });
  batch.material.addEventListener('dispose', () => { disposals++; });
  overlay.updateCenterOfGravity(rig, null);
  assert.equal(disposals, 2);
  assert.equal(overlay.group.children.length, 0);
  assert.deepEqual(overlay.centerOfGravity().markers, []);
  overlay.dispose();
});

test('Support Reactions CSV declares the model and units, protects text, and keeps signed reaction numbers', () => {
  const heavy = fixture('MAC Ultra', 'martin-mac-ultra-performance', -5, -1, 0);
  heavy.count = 5;
  heavy.unitOverrides = Array.from({ length: 5 }, (_, index) => ({ index, pose: { x: -5, y: -1, z: 0, yaw: 0 } }));
  const rig = rigWith(pod({ id: '+pickup', name: '  @Name, "flown"', x: 2, z: -1, fixtures: [heavy] }));
  const report = evaluateRigLoads(rig);
  const original = structuredClone(report);
  const csv = formatSupportReactionsCsv(report, '=SUM(1,2)');
  assert.deepEqual(report, original);
  assert.equal(formatSupportReactionsCsv(report, '=SUM(1,2)'), csv);
  assert.ok(csv.startsWith('Support Reactions\r\n'));
  assert.ok(csv.includes(`Rig,"'=SUM(1,2)"\r\n`));
  assert.ok(formatSupportReactionsCsv(report, '＝SUM(1,2)').includes(`Rig,"'＝SUM(1,2)"\r\n`));
  assert.ok(csv.includes('Units,"kg, lbs, m"\r\n'));
  assert.ok(csv.includes('Sign convention,"Downward gravity (+kg), uplift (-kg)"\r\n'));
  assert.ok(csv.includes('Coordinate axes,"Stage coordinates: +X stage right, +Y up, +Z downstage/audience"\r\n'));
  assert.ok(csv.includes('Pod ID,Pod name,Pick,Pick X (m),Pick Y (m),Pick Z (m),Hook reaction (kg),Hook reaction (lbs)'));
  assert.ok(csv.includes('Solver kind,Solver assumptions,Coverage'));
  assert.ok(csv.includes('Scope,ID,Name,Coverage,Suspended CoG X (m),Suspended CoG Y (m),Suspended CoG Z (m)'));
  assert.ok(csv.includes('Reaction balance error (kg),Reaction balanced,Unknown mass count,Unlocated mass count,Coverage reasons'));
  const escapedPod = `"'+pickup","'  @Name, ""flown"""`;
  const uplift = csv.split('\r\n').find(line => line.startsWith(`${escapedPod},P2,`));
  assert.ok(uplift);
  const reaction = (70 * 3.6 + (5 * 49.4) * (3.6 - 5)) / 7.2;
  const pointFields = uplift.slice(`${escapedPod},P2,`.length).split(',');
  for (const [i, value] of [5.6, 8, -1, reaction, reaction * 2.20462].entries()) {
    assert.match(pointFields[i], /^-?\d/);
    near(Number(pointFields[i]), value);
  }
  assert.ok(reaction < 0);
  assert.ok(uplift.includes(`,${report.pods[0].solver},`));
  assert.ok(uplift.includes(report.pods[0].solverNote));
  assert.ok(uplift.endsWith(',estimated'));

  const podLine = csv.split('\r\n').find(line => line.startsWith(`Pod,${escapedPod},estimated,`));
  const rigLine = csv.split('\r\n').find(line => line.startsWith(`Rig,,"'=SUM(1,2)",estimated,`));
  assert.ok(podLine && rigLine);
  const [x, y, z, roofX, roofY, roofZ, suspendedKg, roofKg, errorKg, balanced] =
    podLine.slice(`Pod,${escapedPod},estimated,`.length).split(',');
  const { centerOfGravity: cog } = report.pods[0];
  nearPoint({ x: Number(x), y: Number(y), z: Number(z) }, cog.suspendedCentroid);
  nearPoint({ x: Number(roofX), y: Number(roofY), z: Number(roofZ) }, cog.roofCentroid);
  near(Number(suspendedKg), cog.totalModeledSuspendedKg);
  near(Number(roofKg), cog.totalModeledRoofKg);
  near(Number(errorKg), 0);
  assert.equal(balanced, 'Yes');
});
