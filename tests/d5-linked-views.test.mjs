import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { unzipSync } from 'fflate';
import { Plane, Vector3 } from 'three';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
after(() => compiler.close());
const load = name => compiler.ssrLoadModule('/src/' + name + '.ts');
const { linkedFixtureTarget, linkedSelectionObjects, resolveLinkedSelection } = await load('data/linkedSelection');
const { changeLayerView } = await load('data/stageOrganization');
const { linkedWorkspaceLayout } = await load('data/linkedWorkspace');
const { LinkedViewState, DEFAULT_SECTION_CLIP_STATE, sectionClipPlane } = await load('engine/linkedViewState');
const { makeShowFile, parseShowFile } = await load('data/showFile');
const { buildShowPaperwork } = await load('data/showPaperwork');
const { buildPlotPlan } = await load('data/plotPlan');
const { exportStageDxf } = await load('data/stageDxf');
const { exportMvrDocument } = await load('interchange/mvr/exportMvr');

const source = JSON.parse(await readFile(new URL('./fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

function authoredStage() {
  const { rig, stage } = structuredClone(source);
  rig.trussPods[0].fixtures[0].unitOverrides = [{ index: 0, unitId: id(1), label: 'Key light' }];
  rig.floorFx = [{
    id: 'floor-beam', modelName: 'Floor beam', type: 'floor_beam', count: 1,
    x: 2, z: 3, spread: 0, dmxUniverse: 2, dmxStartChannel: 101,
    unitOverrides: [{ index: 0, unitId: id(2), label: 'Floor special' }],
  }];
  stage.layout.trusses[0].id = id(3);
  stage.layout.hangs.forEach((hang, index) => { hang.id = id(4 + index); });
  stage.layout.props[0].id = id(6);
  stage.organization = {
    layers: [{ id: id(7), name: 'Lighting' }, { id: id(8), name: 'Front rig', parentId: id(7) }],
    classes: [{ id: id(9), name: 'Key' }],
    members: [{ object: 'fixture:' + id(1), layerId: id(8), classIds: [id(9)] }],
  };
  return { rig, stage };
}

test('linked selections resolve hung and floor fixture identities and authored stage objects', () => {
  const { rig, stage } = authoredStage();
  const entries = linkedSelectionObjects(rig, stage);
  const hung = entries.find(entry => entry.target.id === id(1));
  const floor = entries.find(entry => entry.target.id === id(2));
  assert.deepEqual(linkedFixtureTarget(hung.fixture), {
    kind: 'fixture', id: id(1), groupKey: hung.fixture.patch.groupKey,
    podId: 'cl-front', groupId: 'beams', unitIndex: 0,
  });
  assert.deepEqual(linkedFixtureTarget(floor.fixture), {
    kind: 'fixture', id: id(2), groupKey: floor.fixture.patch.groupKey,
    groupId: 'floor-beam', unitIndex: 0,
  });
  assert.equal(hung.label, 'Key light');
  assert.equal(hung.layer, 'Front rig');
  assert.deepEqual(hung.classes, ['Key']);
  assert.equal(hung.fixture.universe, 1);
  assert.equal(floor.fixture.universe, 2);
  assert.deepEqual([floor.position.x, floor.position.z], [2, 3]);
  for (const target of [
    { kind: 'truss', id: id(3), organizationKind: 'span' }, { kind: 'truss', id: 'cl-front', organizationKind: 'truss' },
    { kind: 'hang', id: id(4) }, { kind: 'prop', id: id(6), organizationKind: 'prop' },
    { kind: 'wall', id: 'side-led' }, { kind: 'deck', id: 'main-deck' },
    hung.target, floor.target,
  ]) {
    assert.deepEqual(resolveLinkedSelection(target, rig, stage)?.target, target);
  }
});

test('D4 namespaces keep same-ID rig scenery, authored props, rig trusses and spans distinct', () => {
  const { rig, stage } = authoredStage();
  rig.trussPods[0].id = id(3);
  rig.props = [{ id: id(6), kind: 'arch', x: 3, z: -2, scale: 1, rotation: 0, color: '#ffffff' }];
  const entries = linkedSelectionObjects(rig, stage);
  const pairs = [
    [id(3), 'truss:' + id(3), 'span:' + id(3)],
    [id(6), 'prop:' + id(6), 'scenery:' + id(6)],
  ];
  for (const [sameId, first, second] of pairs) {
    const candidates = entries.filter(entry => entry.target.id === sameId);
    assert.equal(candidates.length, 2);
    assert.deepEqual(candidates.map(entry => entry.organizationKey).sort(), [first, second].sort());
    for (const entry of candidates) {
      assert.equal(resolveLinkedSelection(entry.target, rig, stage)?.organizationKey, entry.organizationKey);
    }
    assert.equal(resolveLinkedSelection({ kind: candidates[0].target.kind, id: sameId }, rig, stage), null);
  }
});

test('legacy layout geometry can be selected across a v3 save and reopen without authoring IDs', () => {
  const { rig, cues, look, activeCueId, controls, timeline, media, stage, interchange, crowd } = parseShowFile(JSON.stringify(source));
  const targets = linkedSelectionObjects(rig, stage).map(entry => entry.target).filter(target =>
    target.kind === 'hang' || target.organizationKind === 'span' || target.organizationKind === 'prop');
  assert.equal(targets.length, 4);
  assert.equal(new Set(targets.map(target => target.id)).size, 4);
  const saved = makeShowFile(rig, cues, look, activeCueId, controls, timeline, media, stage, interchange, crowd);
  assert.equal(saved.version, 3);
  assert.deepEqual(saved.stage.layout, source.stage.layout);
  const reopened = parseShowFile(JSON.stringify(saved));
  for (const target of targets) {
    assert.deepEqual(resolveLinkedSelection(target, reopened.rig, reopened.stage)?.target, target);
  }
  const [firstHang, secondHang] = targets.filter(target => target.kind === 'hang');
  reopened.stage.layout.hangs.shift();
  assert.equal(resolveLinkedSelection(firstHang, reopened.rig, reopened.stage), null);
  assert.deepEqual(resolveLinkedSelection(secondHang, reopened.rig, reopened.stage)?.target, secondHang);
});

test('linked selection follows layer inheritance, reports locks and discards retired objects', () => {
  const { rig, stage } = authoredStage();
  const selected = linkedSelectionObjects(rig, stage).find(entry => entry.target.id === id(1)).target;
  const hidden = changeLayerView({}, id(7), 'hidden', true);
  assert.equal(resolveLinkedSelection(selected, rig, stage, hidden), null);
  assert.ok(!linkedSelectionObjects(rig, stage, hidden).some(entry => entry.target.id === id(1)));
  const shown = changeLayerView(hidden, id(7), 'hidden', false);
  assert.deepEqual(resolveLinkedSelection(selected, rig, stage, shown).target, selected);
  const locked = changeLayerView(shown, id(9), 'locked', true);
  assert.equal(resolveLinkedSelection(selected, rig, stage, locked).locked, true);

  const edited = structuredClone(rig);
  edited.trussPods[0].fixtures[0].unitOverrides[0].label = 'Tour key light';
  const saved = makeShowFile(edited, [], source.look, null, undefined, undefined, undefined, stage);
  const reopened = parseShowFile(JSON.stringify(saved));
  assert.equal(saved.version, 20);
  assert.equal(resolveLinkedSelection(selected, rig, stage).label, 'Key light');
  assert.equal(resolveLinkedSelection(selected, edited, stage).label, 'Tour key light');
  assert.deepEqual(resolveLinkedSelection(selected, reopened.rig, reopened.stage).target, selected);
  edited.trussPods[0].fixtures[0].unitOverrides = [];
  assert.equal(resolveLinkedSelection(selected, edited, stage), null);
  assert.equal(resolveLinkedSelection({ kind: 'wall', id: 'side-led' }, rig, {
    ...stage, walls: stage.walls.filter(wall => wall.id !== 'side-led'),
  }), null);
});

test('an orthographic tour restores the precise perspective position, target and zoom', () => {
  const views = new LinkedViewState();
  const pose = { position: [7.25, 8.125, 21.375], target: [-2.5, 3.75, 0.125], zoom: 1.875 };
  const expected = structuredClone(pose);
  const orthographicPose = { position: [0, 40, 0], target: [0, 0, 0], zoom: 4 };
  assert.equal(views.viewMode, 'perspective');
  views.setViewMode('ortho-top', pose);
  pose.position[0] = 999;
  pose.target[1] = 999;
  pose.zoom = 999;
  views.setViewMode('ortho-front', orthographicPose);
  views.setViewMode('ortho-side', orthographicPose);
  assert.deepEqual(views.setViewMode('perspective', orthographicPose), expected);
  assert.equal(views.viewMode, 'perspective');
});

test('world section planes flip the retained side and remain local to each view and outside document exports', () => {
  const { rig, stage } = authoredStage();
  const snapshot = structuredClone({ rig, stage });
  const plot = () => buildPlotPlan(buildShowPaperwork(rig, stage), rig, stage, { generatedDate: '2026-12-04' });
  const mvrContents = () => unzipSync(exportMvrDocument(rig, stage).bytes);
  const beforePlot = plot();
  const beforeDxf = exportStageDxf(rig, stage);
  const beforeMvr = mvrContents();
  const views = new LinkedViewState();
  const base = { enabled: true, positionM: 2.75 };
  const x = { ...base, axis: 'x', invert: false };
  views.setSectionClip('ortho-top', x);
  assert.deepEqual(views.sectionClip(), DEFAULT_SECTION_CLIP_STATE);

  const camera = { position: [3, 4, 5], target: [0, 2, 0], zoom: 1 };
  views.setViewMode('ortho-top', camera);
  assert.deepEqual(views.sectionClip(), x);
  views.setViewMode('ortho-front', camera);
  assert.deepEqual(views.sectionClip(), DEFAULT_SECTION_CLIP_STATE);
  views.setSectionClip('ortho-front', { ...base, axis: 'z', invert: true });
  views.setViewMode('ortho-top', camera);
  assert.deepEqual(views.sectionClip(), x);

  for (const [axis, index] of [['x', 0], ['y', 1], ['z', 2]]) {
    for (const invert of [false, true]) {
      const direction = invert ? -1 : 1;
      const expected = [0, 0, 0];
      expected[index] = direction;
      const spec = sectionClipPlane({ ...base, axis, invert });
      assert.deepEqual(spec.normal, expected);
      assert.equal(spec.constant, -direction * base.positionM);
      const plane = new Plane(new Vector3(...spec.normal), spec.constant);
      const onPlane = new Vector3().setComponent(index, base.positionM);
      assert.equal(plane.distanceToPoint(onPlane), 0);
      const kept = onPlane.clone().setComponent(index, base.positionM + direction);
      const clipped = onPlane.clone().setComponent(index, base.positionM - direction);
      assert.equal(plane.distanceToPoint(kept), 1);
      assert.equal(plane.distanceToPoint(clipped), -1);
    }
  }
  assert.equal(sectionClipPlane(DEFAULT_SECTION_CLIP_STATE), null);
  assert.deepEqual({ rig, stage }, snapshot);
  assert.deepEqual(plot(), beforePlot);
  assert.equal(exportStageDxf(rig, stage), beforeDxf);
  assert.deepEqual(mvrContents(), beforeMvr);
});

test('linked workspace switches from a split to exactly one pane below 960 CSS pixels', () => {
  for (const width of [375, 390, 959]) {
    assert.equal(linkedWorkspaceLayout(width, true, 'stage'), 'stage');
    assert.equal(linkedWorkspaceLayout(width, true, 'plan'), 'plan');
    assert.equal(linkedWorkspaceLayout(width, false, 'plan'), 'stage');
  }
  for (const width of [960, 1280]) {
    assert.equal(linkedWorkspaceLayout(width, true, 'stage'), 'split');
    assert.equal(linkedWorkspaceLayout(width, true, 'plan'), 'split');
    assert.equal(linkedWorkspaceLayout(width, false, 'plan'), 'stage');
  }
});
