import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const { matchesDesignerKind, matchesSelectionFilter } = await compiler.ssrLoadModule('/src/data/selectionFilter.ts');
const {
  commitDraggedFixturePose,
  computeDraggedFixturePose,
  constrainPointToPod,
  findFixtureBySelectionKey,
  fixtureSelectionKey,
  formatMetresOrFeet,
  podMountY,
  previewFixturePose,
} = await compiler.ssrLoadModule('/src/data/fixtureDrag.ts');
const {
  applyAutoPlace,
  countReplacedIdentities,
  previewAutoPlace,
} = await compiler.ssrLoadModule('/src/data/fixtureAutoPlace.ts');
const {
  checkSceneModelBudgets,
  MAX_USER_GLB_BYTES,
  validateUserGlb,
} = await compiler.ssrLoadModule('/src/data/userGlb.ts');
const {
  convertModelBoundsUnit,
  createStageModel,
  modelPlanFootprint,
  modelScaledDimensions,
  modelWorldY,
  removeStageModel,
  upsertStageModel,
} = await compiler.ssrLoadModule('/src/data/stageModels.ts');
const { makeShowFile, parseShowFile, V21_SCHEMA_URL } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { readSavedDesign, writeSavedDesign } = await compiler.ssrLoadModule('/src/data/savedDesign.ts');
const { finalizeStage, moveStageItem, removeStageItem } = await compiler.ssrLoadModule('/src/data/stagePlan.ts');
const { hungFixtureMounts, placeFixtures } = await compiler.ssrLoadModule('/src/data/fixturePlacement.ts');
const { buildDmxPatch } = await compiler.ssrLoadModule('/src/data/dmxPatch.ts');
const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { INITIAL_SHOW_STATE, SHOW_CUES } = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const { checkOrganization, organizationObjects } = await compiler.ssrLoadModule('/src/data/stageOrganization.ts');
const { boxGlb } = await compiler.ssrLoadModule('/src/interchange/mvr/glb.ts');
const { exportMvrDocument } = await compiler.ssrLoadModule('/src/interchange/mvr/exportMvr.ts');
const { importMvr } = await compiler.ssrLoadModule('/src/interchange/mvr/importMvr.ts');
const { sha256 } = await compiler.ssrLoadModule('/src/data/bundleAssets.ts');

/** Helper to assemble a raw GLB 2.0 binary from a JSON object + optional BIN Uint8Array. */
function packGlb(jsonObj, bin = new Uint8Array(0)) {
  const rawJson = new TextEncoder().encode(JSON.stringify(jsonObj));
  const jsonPad = (4 - (rawJson.byteLength % 4)) % 4;
  const jsonLen = rawJson.byteLength + jsonPad;
  const binPad = (4 - (bin.byteLength % 4)) % 4;
  const binLen = bin.byteLength + binPad;
  const hasBin = bin.byteLength > 0;
  const total = 12 + 8 + jsonLen + (hasBin ? 8 + binLen : 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(rawJson, 20);
  for (let i = 0; i < jsonPad; i++) out[20 + rawJson.byteLength + i] = 0x20;
  if (hasBin) {
    const off = 20 + jsonLen;
    view.setUint32(off, binLen, true);
    view.setUint32(off + 4, 0x004e4942, true);
    out.set(bin, off + 8);
  }
  return out;
}

/** Build a tiny valid 1-triangle GLB with optional JSON mutations. */
function makeMinimalGlb(mutate = () => {}, extraBin = new Uint8Array(0)) {
  const verts = new Float32Array([
    -1, 0, -0.5,
    1, 0, -0.5,
    0, 2, 0.5,
  ]);
  const vertBytes = new Uint8Array(verts.buffer);
  const bin = new Uint8Array(vertBytes.byteLength + extraBin.byteLength);
  bin.set(vertBytes, 0);
  bin.set(extraBin, vertBytes.byteLength);
  const doc = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
    accessors: [{
      bufferView: 0,
      componentType: 5126,
      count: 3,
      type: 'VEC3',
      min: [-1, 0, -0.5],
      max: [1, 2, 0.5],
    }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: vertBytes.byteLength }],
    buffers: [{ byteLength: bin.byteLength }],
  };
  mutate(doc, bin, vertBytes.byteLength);
  return packGlb(doc, bin);
}

test('selection filter maps categories strictly and leaves uncategorised kinds in All only', () => {
  assert.equal(matchesSelectionFilter('all', 'fixture:u1'), true);
  assert.equal(matchesSelectionFilter('all', 'model:abc'), true);
  assert.equal(matchesSelectionFilter('all', 'hang:h1'), true);
  assert.equal(matchesSelectionFilter('truss', 'truss:pod-1'), true);
  assert.equal(matchesSelectionFilter('truss', 'span:s-1'), true);
  assert.equal(matchesSelectionFilter('truss', 'fixture:u1'), false);
  assert.equal(matchesSelectionFilter('fixtures', 'fixture:u1'), true);
  assert.equal(matchesSelectionFilter('fixtures', 'deck:main'), false);
  assert.equal(matchesSelectionFilter('platforms', 'deck:main'), true);
  assert.equal(matchesSelectionFilter('walls', 'wall:main-led'), true);
  assert.equal(matchesSelectionFilter('walls', 'model:abc'), false);

  assert.equal(matchesDesignerKind('truss', 'truss'), true);
  assert.equal(matchesDesignerKind('truss', 'span'), true);
  assert.equal(matchesDesignerKind('fixtures', 'fixture'), true);
  assert.equal(matchesDesignerKind('fixtures', 'truss'), false);
  assert.equal(matchesDesignerKind('platforms', 'platform'), true);
  assert.equal(matchesDesignerKind('walls', 'wall'), true);
  assert.equal(matchesDesignerKind('walls', 'model'), false);
  assert.equal(matchesDesignerKind('all', 'model'), true);
});

test('stagePlan exhaustive kind dispatch ignores unknown kinds safely instead of mutating props', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const stage = { format: 'stageforge-native-stage', version: 1, walls: [], screenEvents: [], layout: { props: [{ id: '11111111-1111-4111-8111-111111111111', x: 1, z: 2, type: 'scenic', height: 2 }] } };
  const moved = moveStageItem(rig, stage, { kind: 'model', id: 'not-an-index' }, { x: 0, z: 0 }, { x: 5, z: 5 });
  assert.deepEqual(moved, stage);
  const removed = removeStageItem(rig, stage, { kind: 'fixture', id: '0' });
  assert.deepEqual(removed, stage);
});

test('mount height parity holds across profiled and non-profiled trusses', () => {
  const cases = [
    { id: 'box-legacy', name: 'Box', shape: 'box', width: 10, x: 0, baseY: 6, z: 0, rotationY: 0, motorized: false, motorMinY: 6, motorMaxY: 6, fixtures: [{ id: 'g1', type: 'beam', modelName: 'Beam', count: 2, dmxUniverse: 1, dmxStartChannel: 1 }] },
    { id: 'box-h30v', name: 'Box H30V', shape: 'box', width: 10, x: 0, baseY: 6, z: 0, rotationY: 0, motorized: false, motorMinY: 6, motorMaxY: 6, trussProfileId: 'prolyte-h30v', fixtures: [{ id: 'g1', type: 'beam', modelName: 'Beam', count: 2, dmxUniverse: 1, dmxStartChannel: 1 }] },
    { id: 'circle-legacy', name: 'Ring', shape: 'circle', width: 6, x: 0, baseY: 6, z: 0, rotationY: 0, motorized: false, motorMinY: 6, motorMaxY: 6, fixtures: [{ id: 'g1', type: 'wash', modelName: 'Wash', count: 4, dmxUniverse: 1, dmxStartChannel: 1 }] },
    { id: 'circle-tomcat', name: 'Ring HD', shape: 'circle', width: 6, x: 0, baseY: 6, z: 0, rotationY: 0, motorized: false, motorMinY: 6, motorMaxY: 6, trussProfileId: 'tomcat-20-5x20-5', fixtures: [{ id: 'g1', type: 'wash', modelName: 'Wash', count: 4, dmxUniverse: 1, dmxStartChannel: 1 }] },
    { id: 'path-legacy', name: 'Path', shape: 'path', width: 8, path: [{ x: -4, z: 0 }, { x: 0, z: 2 }, { x: 4, z: 0 }], x: 0, baseY: 6, z: 0, rotationY: 0, motorized: false, motorMinY: 6, motorMaxY: 6, fixtures: [{ id: 'g1', type: 'beam', modelName: 'Beam', count: 3, dmxUniverse: 1, dmxStartChannel: 1 }] },
  ];
  for (const pod of cases) {
    const mounts = hungFixtureMounts(pod);
    assert.ok(mounts.length > 0);
    assert.ok(Math.abs(mounts[0].position.y - podMountY(pod)) < 1e-6, `${pod.id} mount Y mismatch`);
  }
});

test('2D fixture drag snaps by arc length on rotated trusses, keeps preview pure, and preserves DMX/identity on commit', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const pod = rig.trussPods[0];
  pod.rotationY = Math.PI / 4; // 45 deg rotated truss

  const projected = constrainPointToPod(pod, { x: pod.x + 1.1, z: pod.z - 0.9 }, 0.5);
  // Must lie strictly on local z = 0 centerline of box truss and snap arc length to 0.5 m multiple.
  assert.ok(Math.abs(projected.local.z) < 1e-3);
  assert.ok(Math.abs(projected.arcLength % 0.5) < 1e-3 || Math.abs(projected.arcLength % 0.5 - 0.5) < 1e-3);

  const unitsBefore = placeFixtures(rig);
  const target = unitsBefore.find(u => !u.floor && u.podId === pod.id);
  const sibling = unitsBefore.find(u => !u.floor && u.podId === pod.id && u !== target);
  assert.ok(target && sibling);
  const selKey = fixtureSelectionKey(target);

  const newPose = computeDraggedFixturePose(rig, target, { x: pod.x + 1.2, z: pod.z - 1.2 }, {
    constrainToTruss: true,
    snapStep: 0.25,
  });

  // Preview must NOT mint a unitId and must leave sibling pose untouched.
  const previewed = previewFixturePose(rig, target, newPose);
  const previewPod = previewed.trussPods.find(p => p.id === pod.id);
  const previewGroup = previewPod.fixtures.find(g => g.id === target.group.id);
  const previewOv = previewGroup.unitOverrides.find(o => o.index === target.index);
  assert.equal(previewOv.unitId, undefined, 'drag preview must not mint a UUID');
  const siblingAfterPreview = findFixtureBySelectionKey(placeFixtures(previewed), fixtureSelectionKey(sibling));
  assert.deepEqual(siblingAfterPreview.position, sibling.position);

  // Commit mints durable unitId while preserving DMX address and stable selection key.
  const committed = commitDraggedFixturePose(rig, target, newPose);
  const afterUnits = placeFixtures(committed);
  const movedUnit = findFixtureBySelectionKey(afterUnits, selKey);
  assert.ok(movedUnit, 'stable selection key must locate unit after UUID minting');
  assert.equal(movedUnit.universe, target.universe);
  assert.equal(movedUnit.address, target.address);
  assert.ok(Math.abs(movedUnit.position.x - newPose.x) < 0.01);
  const siblingAfterCommit = findFixtureBySelectionKey(afterUnits, fixtureSelectionKey(sibling));
  assert.deepEqual(siblingAfterCommit.position, sibling.position);

  // Display unit helper formats metres and feet cleanly.
  assert.equal(formatMetresOrFeet(1, 'm'), '1 m');
  assert.equal(formatMetresOrFeet(1, 'ft'), '3.28 ft');
});

test('auto-place bakes existing poses in Add mode, handles closed/chevron/aim/DMX splits, and reports Replace impact', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const pod = rig.trussPods[0];
  pod.rotationY = 0.55; // rotated pod to test world-frame downstage aim

  const beforeMap = new Map(
    placeFixtures(rig)
      .filter(u => u.podId === pod.id)
      .map(u => [fixtureSelectionKey(u), u.position]),
  );

  // Add mode must NOT move any existing un-overridden fixture on that pod.
  const added = applyAutoPlace(rig, {
    podId: pod.id,
    fixtureType: 'strobe',
    mode: 'count',
    count: 4,
    spacingM: 1,
    insetM: 0.5,
    symmetry: 'center_even',
    aim: 'downstage',
    action: 'add',
  });
  const afterUnits = placeFixtures(added.rig);
  for (const [key, prevPos] of beforeMap) {
    const now = findFixtureBySelectionKey(afterUnits, key);
    assert.ok(now, `existing fixture ${key} preserved`);
    assert.ok(Math.hypot(now.position.x - prevPos.x, now.position.z - prevPos.z) < 0.005, 'existing fixture must not jump');
  }
  // Every downstage-aimed new fixture must have world yaw === 0 (facing +Z audience).
  for (const pt of added.preview.points) {
    assert.ok(Math.abs(pt.worldYaw) < 1e-3, `downstage worldYaw expected 0, got ${pt.worldYaw}`);
  }

  // 32 x 20ch (640 ch > 512) must split cleanly across universes with zero DMX conflicts.
  const big = applyAutoPlace(rig, {
    podId: pod.id,
    fixtureType: 'beam',
    dmxChannels: 20,
    mode: 'count',
    count: 32,
    spacingM: 0.5,
    insetM: 0.25,
    symmetry: 'center_even',
    aim: 'fan_out',
    action: 'add',
  });
  assert.ok(big.preview.dmxSlices.length >= 2, '32 x 20ch splits across at least 2 DMX groups/universes');
  const patch = buildDmxPatch(big.rig);
  assert.equal(patch.units.some(u => u.conflict || u.overflow), false, 'multi-universe auto-place has zero DMX conflicts');

  // Closed circle ignores inset and uses floor(L / spacing) without +1.
  const circleRig = structuredClone(RIG_TEMPLATES.blank_stage);
  circleRig.trussPods = [{
    id: 'ring-1', name: 'Center Ring', shape: 'circle', width: 4, x: 0, baseY: 7, z: 0, rotationY: 0,
    motorized: false, motorMinY: 7, motorMaxY: 7, fixtures: [],
  }];
  const circlePreview = previewAutoPlace(circleRig, {
    podId: 'ring-1', fixtureType: 'wash', mode: 'spacing', count: 1, spacingM: 2, insetM: 1.5,
    symmetry: 'center_even', aim: 'perpendicular', action: 'add',
  });
  assert.equal(circlePreview.closed, true);
  // Circumference = 4 * pi ~= 12.566 m -> floor(12.566 / 2) = 6 (NOT 7)
  assert.equal(circlePreview.count, 6);

  // Chevron distributes symmetrically across arms around apex.
  const chevRig = structuredClone(RIG_TEMPLATES.blank_stage);
  chevRig.trussPods = [{
    id: 'chev-1', name: 'Chevron', shape: 'chevron', width: 10, x: 0, baseY: 7, z: 0, rotationY: 0,
    motorized: false, motorMinY: 7, motorMaxY: 7, fixtures: [],
  }];
  const chevPreview = previewAutoPlace(chevRig, {
    podId: 'chev-1', fixtureType: 'beam', mode: 'count', count: 4, spacingM: 1, insetM: 0.4,
    symmetry: 'center_even', aim: 'center', action: 'add',
  });
  assert.equal(chevPreview.count, 4);
  assert.ok(Math.abs(chevPreview.points[0].local.x + chevPreview.points[3].local.x) < 0.01);
  assert.ok(Math.abs(chevPreview.points[1].local.x + chevPreview.points[2].local.x) < 0.01);

  // Usable length <= 0 collapses to 1 centered fixture and flags clamped.
  const tinyChev = previewAutoPlace(chevRig, {
    podId: 'chev-1', fixtureType: 'beam', mode: 'count', count: 8, spacingM: 1, insetM: 50,
    symmetry: 'center_even', aim: 'downstage', action: 'add',
  });
  assert.equal(tinyChev.count, 1);
  assert.equal(tinyChev.clamped, true);
  const boxRig = structuredClone(RIG_TEMPLATES.blank_stage);
  boxRig.trussPods = [{
    id: 'short-1', name: 'Short Box', shape: 'box', width: 2, x: 0, baseY: 6, z: 0, rotationY: 0,
    motorized: false, motorMinY: 6, motorMaxY: 6, fixtures: [],
  }];
  const zeroUsable = previewAutoPlace(boxRig, {
    podId: 'short-1', fixtureType: 'beam', mode: 'count', count: 6, spacingM: 0.5, insetM: 2,
    symmetry: 'center_even', aim: 'downstage', action: 'add',
  });
  assert.equal(zeroUsable.count, 1);
  assert.equal(zeroUsable.clamped, true);
  assert.ok(Math.abs(zeroUsable.points[0].local.x) < 0.01);

  // Replace impact accurately reports existing fixtures.
  const impact = countReplacedIdentities(rig, undefined, pod.id);
  assert.equal(impact.existingFixtures, beforeMap.size);
});

test('schema v21 is strictly v20 + models, preserves <=v20 without models, and round-trips models-only shows, drafts and MVR', async () => {
  const v20 = JSON.parse(await readFile(new URL('../src/schemas/show-v20.schema.json', import.meta.url), 'utf8'));
  const v21 = JSON.parse(await readFile(new URL('../src/schemas/show-v21.schema.json', import.meta.url), 'utf8'));
  const v21Stripped = structuredClone(v21);
  v21Stripped.$id = v20.$id;
  v21Stripped.title = v20.title;
  v21Stripped.description = v20.description;
  v21Stripped.properties.$schema.const = v20.properties.$schema.const;
  v21Stripped.properties.version.const = v20.properties.version.const;
  delete v21Stripped.$defs.modelBounds;
  delete v21Stripped.$defs.nativeModel;
  delete v21Stripped.$defs.nativeLayout.properties.models;
  assert.deepEqual(v21Stripped, v20, 'v21 must be structurally identical to v20 + models');

  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const plainShow = makeShowFile(rig, SHOW_CUES, INITIAL_SHOW_STATE, SHOW_CUES[0].id);
  assert.ok(plainShow.version <= 20, `show without models wrote v${plainShow.version}`);

  const glbBytes = boxGlb(2, 3, 1.5, { base: true, color: [0.5, 0.7, 0.9] });
  const digest = await sha256(glbBytes);
  const stats = validateUserGlb(glbBytes, 'm');
  const model = createStageModel({ name: 'DJ Riser.glb', assetSha256: digest, bounds: stats.bounds, x: 1.5, y: 0.2, z: -1, sourceUnit: 'm' });
  const stage = upsertStageModel(rig, undefined, model);
  assert.equal(modelScaledDimensions(model).width, 2);
  assert.equal(modelPlanFootprint(model).length, 4);
  assert.ok(modelWorldY(rig, model) >= 0.2);

  // Unit switch rescales bounds cleanly.
  const cmBounds = convertModelBoundsUnit(model.bounds, 'm', 'cm');
  assert.ok(Math.abs((cmBounds.max[0] - cmBounds.min[0]) - 0.02) < 1e-4);

  // Models-only stage survives finalizeStage + makeShowFile + parseShowFile at v21.
  const finalized = finalizeStage(rig, stage);
  assert.equal(finalized.layout.models.length, 1);
  const showV21 = makeShowFile(rig, SHOW_CUES, INITIAL_SHOW_STATE, SHOW_CUES[0].id, undefined, undefined, undefined, finalized);
  assert.equal(showV21.version, 21);
  assert.equal(showV21.$schema, V21_SCHEMA_URL);
  const reparsed = parseShowFile(JSON.stringify(showV21));
  assert.deepEqual(reparsed.stage.layout.models, finalized.layout.models);

  // Organization membership accepts `model:<UUID>`.
  const layerId = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA';
  const orgStage = {
    ...finalized,
    organization: {
      layers: [{ id: layerId, name: 'Scenic Models' }],
      classes: [],
      members: [{ object: `model:${model.id}`, layerId }],
    },
  };
  assert.ok(organizationObjects(rig, orgStage).some(o => o.key === `model:${model.id}`));
  assert.doesNotThrow(() => checkOrganization(orgStage.organization, rig, orgStage));

  // Local draft round-trip (savedDesign v6) preserves models-only stage.
  const store = new Map();
  writeSavedDesign({ current: { rig, stage: orgStage } }, { setItem: (k, v) => store.set(k, v) });
  const readBack = readSavedDesign({ getItem: k => store.get(k) ?? null });
  assert.equal(readBack.status, 'ready');
  assert.equal(readBack.record.current.stage.layout.models.length, 1);

  // MVR export strips layout.models from embedded payload, emits a SceneObject box + warning, and re-imports cleanly.
  const mvr = exportMvrDocument(rig, orgStage, '1.3.0');
  assert.ok(mvr.notes.some(n => /custom 3D model/i.test(n)), 'MVR export warns about custom model box export');
  const imported = importMvr(mvr.bytes, { strict: true });
  assert.equal(imported.rig.trussPods.length, rig.trussPods.length);

  // Deleting the model clears layout.models and removes its organization member.
  const afterDelete = removeStageModel(rig, orgStage, model.id);
  assert.equal(afterDelete.layout, undefined);
  assert.equal(afterDelete.organization.members.length, 0);
});

test('validateUserGlb accepts clean and textured GLBs and rejects every hostile or over-budget input', () => {
  // Valid boxGlb
  const validBox = boxGlb(1, 2, 1);
  const ok = validateUserGlb(validBox, 'm');
  assert.equal(ok.triangles, 12);
  assert.ok(Math.abs((ok.bounds.max[1] - ok.bounds.min[1]) - 2) < 1e-3);

  // Valid cm scaling
  const okCm = validateUserGlb(validBox, 'cm');
  assert.ok(Math.abs((okCm.bounds.max[1] - okCm.bounds.min[1]) - 0.02) < 1e-4);

  // Valid embedded PNG texture in BIN bufferView
  const pngHeader = new Uint8Array(32);
  pngHeader.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const pngView = new DataView(pngHeader.buffer);
  pngView.setUint32(16, 256, false);
  pngView.setUint32(20, 128, false);
  const textured = makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: pngHeader.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/png' }];
  }, pngHeader);
  const texStats = validateUserGlb(textured, 'm');
  assert.equal(texStats.textureCount, 1);
  assert.equal(texStats.decodedTextureBytes, Math.ceil(256 * 128 * 4 * 1.34));

  // Bad magic
  const badMagic = new Uint8Array(validBox);
  badMagic[0] = 0x00;
  assert.throws(() => validateUserGlb(badMagic), /glTF 2\.0/i);

  // Truncated chunk
  assert.throws(() => validateUserGlb(validBox.subarray(0, validBox.byteLength - 8)), /length|truncated/i);

  // External buffer URI
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.buffers[0].uri = 'https://evil.invalid/a.bin'; })), /URI/i);

  // data: buffer URI
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.buffers[0].uri = 'data:application/octet-stream;base64,AAAA'; })), /URI/i);

  // External and data: image URIs
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.images = [{ uri: 'tex.png' }]; })), /URI/i);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.images = [{ uri: 'data:image/png;base64,AAAA' }]; })), /URI/i);

  // Rejected compression extensions (required and used)
  for (const ext of ['KHR_draco_mesh_compression', 'KHR_texture_basisu', 'EXT_meshopt_compression']) {
    assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.extensionsRequired = [ext]; })), /extension/i);
    assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.extensionsUsed = [ext]; })), /extension/i);
  }
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.extensionsRequired = ['VENDOR_unknown_ext']; })), /extension/i);

  // Skins rejected
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.skins = [{ joints: [0] }]; })), /Skinned/i);

  // Sparse accessor rejected
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.accessors[0].sparse = { count: 1 }; })), /Sparse/i);

  // Out-of-range bufferView rejected
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.bufferViews[0].byteLength = 999999; })), /bufferView/i);

  // Circular node cycle rejected
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.nodes = [{ children: [1] }, { children: [0] }];
  })), /circular/i);

  // Over 15 MiB size limit rejected
  const oversized = new Uint8Array(MAX_USER_GLB_BYTES + 16);
  assert.throws(() => validateUserGlb(oversized), /15 MiB/i);

  // Exponential DAG fanout rejected by scene node instance cap
  const dagBomb = makeMinimalGlb(doc => {
    doc.nodes = Array.from({ length: 10 }, (_, i) => (i < 9 ? { children: [i + 1, i + 1, i + 1, i + 1] } : { mesh: 0 }));
  });
  assert.throws(() => validateUserGlb(dagBomb), /scene node instance limit/i);

  // Over 150k per-model triangles rejected cleanly by triangle cap
  const idxCount = 150_001 * 3;
  const idxBytes = new Uint8Array(new Uint16Array(idxCount).buffer);
  const overTris = makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: idxBytes.byteLength });
    doc.accessors.push({ bufferView: 1, componentType: 5123, count: idxCount, type: 'SCALAR' });
    doc.meshes[0].primitives[0].indices = 1;
  }, idxBytes);
  assert.throws(() => validateUserGlb(overTris), /150,000|triangles/i);

  // Aggregate 400k triangle budget check
  const budgetStats = new Map([['a'.repeat(64), { triangles: 140_000, decodedTextureBytes: 1024 }]]);
  const overBudget = checkSceneModelBudgets(['a'.repeat(64), 'a'.repeat(64), 'a'.repeat(64)], budgetStats);
  assert.match(overBudget.error, /400,000/);

  // Texture bomb (30000x30000 declared PNG header) must be REJECTED rather than clamped
  const bombPng = new Uint8Array(32);
  bombPng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const bombView = new DataView(bombPng.buffer);
  bombView.setUint32(16, 30000, false);
  bombView.setUint32(20, 30000, false);
  const bombGlb = makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: bombPng.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/png' }];
  }, bombPng);
  assert.throws(() => validateUserGlb(bombGlb), /2048|dimension/i);

  // Unsupported MIME type, MIME/header mismatch, and unknown image header must all be rejected
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: pngHeader.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/svg+xml' }];
  }, pngHeader)), /Unsupported GLB texture format/i);
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: pngHeader.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/jpeg' }];
  }, pngHeader)), /does not match/i);
  const junkImg = new Uint8Array(32).fill(0x41);
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: junkImg.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/png' }];
  }, junkImg)), /readable PNG, JPEG, or WebP/i);

  // Null primitive throws a clean Error (never raw TypeError)
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.meshes[0].primitives = [null];
  })), /invalid primitive/i);

  // Pass-2 hardening regressions: bufferView-less accessor, invalid byteStride, animations, multi-scene, mismatched attribute count
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.accessors.push({ componentType: 5126, count: 1000000, type: 'VEC3' });
  })), /bufferView/i);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.bufferViews[0].byteStride = '12';
  })), /byteStride/i);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.bufferViews[0].byteStride = 14;
  })), /byteStride/i);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.animations = [{ channels: [], samplers: [] }];
  })), /Animated/i);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.scenes = [{ nodes: [0] }, { nodes: [0] }];
  })), /Multi-scene/i);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.accessors.push({ bufferView: 0, componentType: 5126, count: 2, type: 'VEC3' });
    doc.meshes[0].primitives[0].attributes.NORMAL = 1;
  })), /does not match POSITION count/i);

  // Pass-3 hardening regressions: EXT_mesh_gpu_instancing, KHR_lights_punctual, unknown extensionsUsed/node/root extensions
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.extensionsUsed = ['EXT_mesh_gpu_instancing'];
  })), /extension/i);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.nodes[0].extensions = { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 0 } } };
  })), /EXT_mesh_gpu_instancing/i);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.extensionsUsed = ['KHR_lights_punctual'];
  })), /extension/i);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.extensions = { KHR_lights_punctual: { lights: [] } };
  })), /root extension/i);
  assert.doesNotThrow(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.extensionsUsed = ['KHR_materials_unlit', 'KHR_texture_transform'];
  })));

  // Pass-4 + Sprint 44 V3 material fallback vs hard-blocked texture codec regressions:
  // Non-allowlisted material-only extensions succeed in validateUserGlb with fallback indices + warnings,
  // while texture-codec extensions (like KHR_texture_basisu) and invalid texture indices remain hard-blocked.
  const transStats = validateUserGlb(makeMinimalGlb(doc => {
    doc.materials = [{ extensions: { KHR_materials_transmission: { transmissionFactor: 1 } } }];
  }));
  assert.deepEqual(transStats.fallbackMaterialIndices, [0]);
  assert.deepEqual(transStats.unsupportedMaterialExtensions, ['KHR_materials_transmission']);
  const volStats = validateUserGlb(makeMinimalGlb(doc => {
    doc.materials = [{ extensions: { KHR_materials_volume: { thicknessFactor: 1 } } }];
  }));
  assert.deepEqual(volStats.fallbackMaterialIndices, [0]);
  assert.deepEqual(volStats.unsupportedMaterialExtensions, ['KHR_materials_volume']);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.textures = [{ extensions: { KHR_texture_basisu: { source: 0 } } }];
  })), /KHR_texture_basisu/i);
  assert.doesNotThrow(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: pngHeader.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/png' }];
    doc.textures = [{ source: 0 }];
    doc.materials = [{
      extensions: { KHR_materials_unlit: {} },
      pbrMetallicRoughness: {
        baseColorTexture: { index: 0, extensions: { KHR_texture_transform: { scale: [1, 1] } } },
      },
    }];
  }, pngHeader)));

  // Auto-place enforces MAX_RIG_FIXTURE_UNITS (1024) cap across the rig
  const nearFullRig = structuredClone(Object.values(RIG_TEMPLATES)[0]);
  const existingCount = nearFullRig.trussPods.reduce((s, p) => s + p.fixtures.reduce((a, f) => a + f.count, 0), 0)
    + nearFullRig.floorFx.reduce((s, f) => s + f.count, 0);
  nearFullRig.floorFx.push({
    id: 'cap-filler',
    type: 'beam',
    count: Math.max(0, 1022 - existingCount),
    x: 0,
    z: 0,
    spread: 2,
    dmxUniverse: 15,
    dmxStartChannel: 1,
  });
  const capReq = {
    podId: nearFullRig.trussPods[0].id,
    fixtureType: 'beam',
    mode: 'count',
    count: 4,
    spacingM: 1,
    insetM: 0.5,
    symmetry: 'center_even',
    aim: 'downstage',
    action: 'add',
  };
  const capPreview = previewAutoPlace(nearFullRig, capReq);
  assert.equal(capPreview.rigCapOverflow, true);
  assert.equal(capPreview.remainingRigCapacity, 2);
  assert.throws(() => applyAutoPlace(nearFullRig, capReq), /1,024 fixture limit/);
});

test('validateUserGlb computes bounds from binary float32 vertices over spoofed accessor min/max and rejects non-finite vertices', () => {
  // Spoofed accessor.min/max claims tiny 0.01m box, while real binary vertices span [-1,0,-0.5]..[1,2,0.5]
  const spoofedGlb = makeMinimalGlb(doc => {
    doc.accessors[0].min = [0, 0, 0];
    doc.accessors[0].max = [0.01, 0.01, 0.01];
  });
  const stats = validateUserGlb(spoofedGlb, 'm');
  assert.deepEqual(stats.rawBounds.min, [-1, 0, -0.5]);
  assert.deepEqual(stats.rawBounds.max, [1, 2, 0.5]);

  // Non-finite vertex coordinate (NaN) in binary buffer must be rejected even if accessor min/max looks finite
  const nanGlb = makeMinimalGlb((_doc, bin) => {
    const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    view.setFloat32(4, Number.NaN, true);
  });
  assert.throws(() => validateUserGlb(nanGlb, 'm'), /non-finite/i);

  // Infinity coordinate also rejected
  const infGlb = makeMinimalGlb((_doc, bin) => {
    const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    view.setFloat32(8, Number.POSITIVE_INFINITY, true);
  });
  assert.throws(() => validateUserGlb(infGlb, 'm'), /non-finite/i);
});
