import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { buildCompressedUserGlb } from './support/compressed-user-glb.mjs';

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
const THREE = await compiler.ssrLoadModule('three');
const {
  checkSceneModelBudgets,
  MAX_TOTAL_USER_GLB_TEXTURE_BYTES,
  MAX_TOTAL_USER_GLB_TRIANGLES,
  MAX_USER_GLB_ACCESSOR_BYTES,
  MAX_USER_GLB_BYTES,
  MAX_USER_GLB_IMAGES,
  MAX_USER_GLB_JSON_BYTES,
  MAX_USER_GLB_MATERIALS,
  MAX_USER_GLB_MESHES,
  MAX_USER_GLB_NODES,
  MAX_USER_GLB_PRIMITIVE_ATTRIBUTES,
  MAX_USER_GLB_PRIMITIVES,
  MAX_USER_GLB_SAMPLERS,
  MAX_USER_GLB_SCENE_NODE_VISITS,
  MAX_USER_GLB_TEXTURE_DIM,
  MAX_USER_GLB_TEXTURES,
  MAX_USER_GLB_TRIANGLES,
  MODEL_SOURCE_UNITS,
  scaleBoundsByUnit,
  validateUserGlb,
} = await compiler.ssrLoadModule('/src/data/userGlb.ts');
const {
  convertModelBoundsUnit,
  createModelGlbBundleAsset,
  createStageModel,
  modelPlanFootprint,
  modelScaledDimensions,
  modelWorldY,
  removeStageModel,
  upsertStageModel,
} = await compiler.ssrLoadModule('/src/data/stageModels.ts');
const {
  parseUserGlbScene,
  USER_GLB_FALLBACK_COLOR,
  USER_GLB_FALLBACK_EMISSIVE,
} = await compiler.ssrLoadModule('/src/engine/userGlbParse.ts');
const { summarizeStageModelsHealth } = await compiler.ssrLoadModule('/src/data/userGlbLoader.ts');
const { UserModelManager } = await compiler.ssrLoadModule('/src/engine/userModels.ts');
const { evaluateRigLoads } = await compiler.ssrLoadModule('/src/data/rigLoads.ts');
const { computePowerReport } = await compiler.ssrLoadModule('/src/data/powerReport.ts');
const { calculateProductionEstimate } = await compiler.ssrLoadModule('/src/data/productionEstimator.ts');
const { evaluatePreflight } = await compiler.ssrLoadModule('/src/data/preflight.ts');
const { createShowBundle, openShowBundle } = await compiler.ssrLoadModule('/src/data/showBundle.ts');
const { parseViewerSource } = await compiler.ssrLoadModule('/src/viewer/parseViewer.ts');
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
test('the vendored Basis wrapper and WASM match the pinned no-eval build', async () => {
  const files = {
    'basis_transcoder.js': '1d6d414927a8eb553854e8d127643367bbc5105e03867d550f1cbcda2fd69777',
    'basis_transcoder.wasm': 'cd6ffcaba9c38e6b884fa945b13095de173005281a9a58855d67931562dfa062',
  };
  for (const [name, sha256] of Object.entries(files)) {
    const bytes = await readFile(new URL(`../src/engine/vendor/basis/${name}`, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, name);
  }
});

test('Basis KTX2 and Meshopt preserve validation limits and measure decoded geometry', async () => {
  const { inspectUserGlb } = await compiler.ssrLoadModule('/src/data/userGlbLoader.ts');
  for (const uastc of [false, true]) {
    const bytes = await buildCompressedUserGlb({ uastc });
    const stats = await inspectUserGlb(bytes);
    assert.equal(stats.usesBasisTextures, true);
    assert.equal(stats.meshoptViews.length, 2);
    assert.deepEqual(stats.rawBounds, { min: [-1, 0, -0.5], max: [1, 2, 0.5] });
    assert.equal(stats.triangles, 1);
    assert.equal(stats.maxTextureDim, 8);
    assert.equal(stats.decodedTextureBytes, 344);
  }
  await assert.rejects(inspectUserGlb(await buildCompressedUserGlb({ invalidIndex: true })), /out-of-range vertex/);
  const cases = [
    [doc => { doc.buffers[1].uri = 'https://example.invalid/fallback.bin'; }, /URI/],
    [doc => { doc.images[0].bufferView = 1; }, /directly embedded/],
    [doc => { doc.bufferViews[0].extensions.EXT_meshopt_compression.byteOffset = doc.buffers[0].byteLength; }, /meshopt.*range/i],
    [doc => { doc.bufferViews[0].extensions.EXT_meshopt_compression.count = 2 ** 30; }, /decoded length/],
    [doc => { doc.bufferViews[0].extensions.EXT_meshopt_compression.filter = 'constructor'; }, /meshopt.*mode/i],
    [(doc, bin) => { bin.writeUInt32LE(1, doc.bufferViews[3].byteOffset + 32); }, /invalid.*KTX2/],
    [(doc, bin) => { bin.writeUInt32LE(8192, doc.bufferViews[3].byteOffset + 20); }, /maximum texture dimension/],
    [(doc, bin) => { bin.writeBigUInt64LE(2n ** 60n, doc.bufferViews[3].byteOffset + 80); }, /invalid.*KTX2/],
    [(doc, bin) => { bin.writeBigUInt64LE(2n ** 60n, doc.bufferViews[3].byteOffset + 96); }, /invalid.*KTX2/],
  ];
  for (const [mutate, reason] of cases) {
    const bytes = await buildCompressedUserGlb({ mutate });
    assert.throws(() => validateUserGlb(bytes), reason);
  }
});

test('a Meshopt decoder outage does not cache an invalid verdict for a valid GLB digest', async () => {
  const { summarizeStageModelsHealth } = await compiler.ssrLoadModule('/src/data/userGlbLoader.ts');
  const { MeshoptDecoder } = await import('three/examples/jsm/libs/meshopt_decoder.module.js');
  const bytes = await buildCompressedUserGlb();
  const models = [{ name: 'Meshopt prop', assetSha256: 'b'.repeat(64) }];
  const supported = MeshoptDecoder.supported;
  try {
    MeshoptDecoder.supported = false;
    assert.match(await summarizeStageModelsHealth(models, () => bytes), /Meshopt GLB decoding requires WebAssembly/);
  } finally {
    MeshoptDecoder.supported = supported;
  }
  assert.equal(await summarizeStageModelsHealth(models, () => bytes), null);
});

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
  for (const ext of ['KHR_draco_mesh_compression', 'KHR_meshopt_compression']) {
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

test('GLB views must fit the declared buffer even when BIN has alignment padding', () => {
  for (const buffers of [undefined, [], [{ byteLength: 35 }]]) {
    assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.buffers = buffers; })), /out-of-range bufferView/);
  }
  assert.doesNotThrow(() => validateUserGlb(makeMinimalGlb()));
});

test('standalone XR budgets deferred textures before decode, sharing admission across aliases', async (t) => {
  const png = makePngHeader(2048, 2048);
  const makeTextured = name => makeMinimalGlb((doc, _bin, offset) => {
    doc.nodes[0].name = name;
    doc.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: png.length });
    doc.images = [{ bufferView: 1, mimeType: 'image/png' }, { bufferView: 1, mimeType: 'image/png' }];
    doc.textures = [{ source: 0 }];
    doc.materials = [{ extras: { isTexture: true }, pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }];
    doc.meshes[0].primitives[0].material = 0;
  }, png);
  const inputs = new Map();
  const model = async (name, bytes) => {
    const digest = await sha256(bytes);
    inputs.set(digest, bytes);
    return createStageModel({ name, assetSha256: digest, bounds: validateUserGlb(bytes).bounds });
  };
  const a = await model('A', makeTextured('A'));
  const b = await model('B', makeTextured('B'));
  const alias = createStageModel({ name: 'Alias of A', assetSha256: a.assetSha256, bounds: a.bounds });
  const small = await model('Small', makeMinimalGlb());
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  assert.ok(validateUserGlb(inputs.get(a.assetSha256)).decodedTextureBytes * 2 > MAX_TOTAL_USER_GLB_TEXTURE_BYTES);

  const originalSelf = globalThis.self;
  const originalBitmap = globalThis.createImageBitmap;
  let decodes = 0;
  let closedBitmaps = 0;
  let pauseDecode;
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => {
    decodes++;
    await pauseDecode?.();
    return { width: 2048, height: 2048, close() { closedBitmaps++; } };
  };
  t.after(() => {
    if (originalSelf === undefined) delete globalThis.self;
    else globalThis.self = originalSelf;
    if (originalBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = originalBitmap;
  });

  for (const [first, overflow] of [[a, b], [b, a]]) {
    const manager = new UserModelManager();
    try {
      const reads = [];
      const resolve = d => { reads.push(d); return inputs.get(d); };
      decodes = 0;
      manager.setDeferMountForXrAdmission(true);
      manager.sync(rig, [first, overflow, alias, small], resolve);
      const deferred = await manager.waitForModelsSettled();
      assert.equal(deferred.loaded, 0);
      assert.equal(manager.getCachedTemplateCount(), 2);
      assert.deepEqual(reads, [first.assetSha256, overflow.assetSha256, small.assetSha256]);
      assert.equal(decodes, 1, 'overflow must never reach image decode');
      assert.match(deferred.loadErrors[overflow.assetSha256], /64 MiB/);

      if (first === b) {
        manager.sync(rig, [a, alias, small], resolve);
        await manager.waitForModelsSettled();
        assert.equal(decodes, 2, 'a structural removal allows the rejected digest to be reconsidered');
        assert.deepEqual(manager.getLoadStatus().loadErrors, {});
      }

      const decision = manager.applyXrAdmission('xr-show', { calls: 0, triangles: 0 });
      assert.deepEqual([...decision.admittedIds], [a.id, alias.id, small.id]);
      if (first === a) {
        const batches = manager.group.children.filter(child => child.isInstancedMesh);
        assert.equal(batches.length, 1);
        assert.equal(batches[0].count, 1);
        assert.deepEqual([...decision.placeholderIds], [b.id]);
        manager.sync(rig, [a, alias, small], resolve);
        assert.deepEqual(manager.getLoadStatus().loadErrors, {}, 'removed digests do not leave runtime errors behind');
      }
    } finally {
      manager.dispose();
    }
  }

  for (const abort of [true, false]) {
    const manager = new UserModelManager();
    const started = Promise.withResolvers();
    const finish = Promise.withResolvers();
    try {
      decodes = 0;
      closedBitmaps = 0;
      pauseDecode = () => { started.resolve(); return finish.promise; };
      manager.setDeferMountForXrAdmission(true);
      manager.sync(rig, [a], d => inputs.get(d));
      await started.promise;
      if (abort) assert.equal(manager.abortPendingLoads().settled, true);
      const next = abort ? b : a;
      manager.sync(rig, [next], d => inputs.get(d));
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(decodes, 1, 'an invalidated load holds the reservation until its decode finishes');
      pauseDecode = undefined;
      finish.resolve();
      await manager.waitForModelsSettled();
      assert.equal(closedBitmaps, 1, 'the invalidated bitmap was disposed before the next admission');
      assert.equal(decodes, 2);
      assert.deepEqual([...manager.applyXrAdmission('xr-show', { calls: 0, triangles: 0 }).admittedIds], [next.id]);
    } finally {
      finish.resolve();
      manager.dispose();
    }
  }

  const indices = new Uint16Array(150_000 * 3);
  for (let i = 0; i < indices.length; i++) indices[i] = i % 3;
  const indexedBytes = new Uint8Array(indices.buffer);
  const makeLarge = withTexture => {
    const extra = new Uint8Array(indexedBytes.length + (withTexture ? png.length : 0));
    extra.set(indexedBytes);
    if (withTexture) extra.set(png, indexedBytes.length);
    return makeMinimalGlb((doc, _bin, offset) => {
      doc.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: indexedBytes.length });
      doc.accessors.push({ bufferView: 1, componentType: 5123, count: indices.length, type: 'SCALAR' });
      doc.meshes[0].primitives[0].indices = 1;
      if (withTexture) {
        doc.bufferViews.push({ buffer: 0, byteOffset: offset + indexedBytes.length, byteLength: png.length });
        doc.images = [{ bufferView: 2, mimeType: 'image/png' }];
        doc.textures = [{ source: 0 }];
        doc.materials = [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }];
        doc.meshes[0].primitives[0].material = 0;
      }
    }, extra);
  };
  const large = await model('Large mesh', makeLarge(false));
  const largeAlias = createStageModel({ name: 'Large alias', assetSha256: large.assetSha256, bounds: large.bounds });
  const rejected = await model('Large textured mesh', makeLarge(true));
  const desktop = new UserModelManager();
  try {
    desktop.sync(rig, [large, largeAlias, rejected, a], d => inputs.get(d));
    await desktop.waitForModelsSettled();
    assert.equal(desktop.getRoots().get(rejected.id).userData.budgetExceeded, true);
    assert.equal(desktop.getRoots().get(a.id).userData.placeholder, undefined);
    assert.deepEqual(desktop.getLoadStatus().loadErrors, {});
  } finally {
    desktop.dispose();
  }

  for (const replaceResolver of [false, true]) {
    const manager = new UserModelManager();
    const beganReading = Promise.withResolvers();
    const finishReading = Promise.withResolvers();
    const read = d => {
      if (d !== a.assetSha256) return inputs.get(d);
      beganReading.resolve();
      return finishReading.promise;
    };
    try {
      manager.sync(rig, [a], read);
      await beganReading.promise;
      manager.sync(rig, [small], replaceResolver ? d => inputs.get(d) : read);
      const current = await manager.waitForModelsSettled(AbortSignal.timeout(3000));
      assert.equal(current.loaded, 1, 'a stale byte read must not block the current model');
      finishReading.resolve(inputs.get(a.assetSha256));
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(manager.getEntryCount(), 1);
      assert.equal(manager.getCachedTemplateCount(), 1);
    } finally {
      finishReading.resolve();
      manager.dispose();
    }
  }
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

/** Build a valid PNG header slice of declared width × height. */
function makePngHeader(width, height) {
  const buf = new Uint8Array(32);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(buf.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return buf;
}

/** Build an arbitrary box GLB spanning [minX, minY, minZ] .. [maxX, maxY, maxZ] (12 triangles). */
function makeCustomBoundsBoxGlb([minX, minY, minZ], [maxX, maxY, maxZ]) {
  const pos = new Float32Array([
    minX, minY, minZ,  maxX, minY, minZ,  maxX, maxY, minZ,  minX, maxY, minZ,
    minX, minY, maxZ,  maxX, minY, maxZ,  maxX, maxY, maxZ,  minX, maxY, maxZ,
  ]);
  const idx = new Uint16Array([
    0, 1, 2, 0, 2, 3,  4, 6, 5, 4, 7, 6,
    0, 4, 5, 0, 5, 1,  2, 6, 7, 2, 7, 3,
    0, 3, 7, 0, 7, 4,  1, 5, 6, 1, 6, 2,
  ]);
  const posBytes = new Uint8Array(pos.buffer);
  const idxBytes = new Uint8Array(idx.buffer);
  const bin = new Uint8Array(posBytes.byteLength + idxBytes.byteLength);
  bin.set(posBytes, 0);
  bin.set(idxBytes, posBytes.byteLength);
  return packGlb({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
      { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
      { buffer: 0, byteOffset: posBytes.byteLength, byteLength: idxBytes.byteLength },
    ],
    buffers: [{ byteLength: bin.byteLength }],
  }, bin);
}

test('V3 cap and cap+1 pre-allocation matrix covers every byte, JSON, accessor, node, mesh, primitive, attribute, material, image, sampler, texture, triangle, and multi-sampler GPU budget', () => {
  // 1. File byte cap: exact 15 MiB valid GLB passes; 15 MiB + 4 B fails before JSON parse.
  const baseMin = makeMinimalGlb();
  // Growing `buffers[0].byteLength` from 2 digits (`36`) to 8 digits (`15728336`) adds 6 JSON bytes -> +4 padded JSON bytes.
  const exactBinPad = MAX_USER_GLB_BYTES - baseMin.byteLength - 4;
  assert.equal(exactBinPad % 4, 0);
  const exactMaxFileGlb = makeMinimalGlb((doc, _bin, vertLen) => {
    doc.buffers[0].byteLength = vertLen + exactBinPad;
  }, new Uint8Array(exactBinPad));
  assert.equal(exactMaxFileGlb.byteLength, MAX_USER_GLB_BYTES);
  assert.equal(validateUserGlb(exactMaxFileGlb).bytes, MAX_USER_GLB_BYTES);
  assert.throws(() => validateUserGlb(new Uint8Array(MAX_USER_GLB_BYTES + 4)), /15 MiB/);

  // 2. JSON chunk cap: exact 4 MiB JSON chunk passes; 4 MiB + 4 B fails.
  const buildWithJsonLen = (targetJsonLen) => {
    const verts = new Float32Array([-1, 0, -0.5, 1, 0, -0.5, 0, 2, 0.5]);
    const bin = new Uint8Array(verts.buffer);
    const rawJson = new TextEncoder().encode(JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.byteLength }],
      buffers: [{ byteLength: bin.byteLength }],
    }));
    const total = 20 + targetJsonLen + 8 + bin.byteLength;
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x46546c67, true);
    view.setUint32(4, 2, true);
    view.setUint32(8, total, true);
    view.setUint32(12, targetJsonLen, true);
    view.setUint32(16, 0x4e4f534a, true);
    out.set(rawJson, 20);
    out.fill(0x20, 20 + rawJson.byteLength, 20 + targetJsonLen);
    const binOff = 20 + targetJsonLen;
    view.setUint32(binOff, bin.byteLength, true);
    view.setUint32(binOff + 4, 0x004e4942, true);
    out.set(bin, binOff + 8);
    return out;
  };
  assert.doesNotThrow(() => validateUserGlb(buildWithJsonLen(MAX_USER_GLB_JSON_BYTES)));
  assert.throws(() => validateUserGlb(buildWithJsonLen(MAX_USER_GLB_JSON_BYTES + 4)), /4 MiB|JSON/);

  // 3. Decoded accessor byte budget (30 MiB): exact 30 MiB via shared bufferView passes; +12 B fails.
  const chunkFloats = 1024 * 1024; // 1,048,576 bytes = 1 MiB (divisible by 16 for VEC4)
  const oneMibBuf = new Uint8Array(chunkFloats - 36);
  const exact30MibGlb = makeMinimalGlb((doc) => {
    // Base POSITION accessor[0] is 3 * 12 = 36 bytes. Add 29 x 1 MiB + (1 MiB - 36 B) = exact 30 MiB.
    doc.bufferViews.push({ buffer: 0, byteOffset: 0, byteLength: chunkFloats });
    for (let i = 0; i < 29; i++) {
      doc.accessors.push({ bufferView: 1, componentType: 5126, count: chunkFloats / 4, type: 'SCALAR' });
    }
    doc.accessors.push({ bufferView: 1, componentType: 5126, count: (chunkFloats - 36) / 4, type: 'SCALAR' });
  }, oneMibBuf);
  assert.doesNotThrow(() => validateUserGlb(exact30MibGlb));
  const over30MibGlb = makeMinimalGlb((doc) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: 0, byteLength: chunkFloats });
    for (let i = 0; i < 30; i++) {
      doc.accessors.push({ bufferView: 1, componentType: 5126, count: chunkFloats / 4, type: 'SCALAR' });
    }
  }, oneMibBuf);
  assert.equal(MAX_USER_GLB_ACCESSOR_BYTES, 30 * 1024 * 1024);
  assert.throws(() => validateUserGlb(over30MibGlb), /decoded geometry buffer budget/);

  // 4. Nodes: 1,024 passes; 1,025 fails.
  assert.doesNotThrow(() => validateUserGlb(makeMinimalGlb((doc) => {
    doc.nodes = Array.from({ length: MAX_USER_GLB_NODES }, (_, i) => (i === 0 ? { mesh: 0 } : {}));
  })));
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc) => {
    doc.nodes = Array.from({ length: MAX_USER_GLB_NODES + 1 }, (_, i) => (i === 0 ? { mesh: 0 } : {}));
  })), /1024/);

  // 5. Scene node visits: exact 8,192 passes; 8,193 fails.
  // A 13-level binary DAG (`1 + 2 + 4 + ... + 4096 = 8,191` visits) + 1 extra root = exact 8,192 visits!
  const buildVisitDag = (extraRoots) => makeMinimalGlb((doc) => {
    const levels = 13; // 2^13 - 1 = 8191 visits from node 0
    doc.nodes = Array.from({ length: levels }, (_, i) => (i < levels - 1 ? { children: [i + 1, i + 1] } : {}));
    doc.nodes[0].mesh = 0;
    doc.scenes = [{ nodes: [0, ...Array.from({ length: extraRoots }, () => levels - 1)] }];
  });
  assert.equal(MAX_USER_GLB_SCENE_NODE_VISITS, 8192);
  assert.doesNotThrow(() => validateUserGlb(buildVisitDag(1)));
  assert.throws(() => validateUserGlb(buildVisitDag(2)), /8192/);

  // 6. Meshes: 256 passes; 257 fails.
  assert.doesNotThrow(() => validateUserGlb(makeMinimalGlb((doc) => {
    const prim = doc.meshes[0].primitives[0];
    doc.meshes = Array.from({ length: MAX_USER_GLB_MESHES }, () => ({ primitives: [prim] }));
  })));
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc) => {
    const prim = doc.meshes[0].primitives[0];
    doc.meshes = Array.from({ length: MAX_USER_GLB_MESHES + 1 }, () => ({ primitives: [prim] }));
  })), /256/);

  // 7. Mesh primitives: 512 passes; 513 fails.
  assert.doesNotThrow(() => validateUserGlb(makeMinimalGlb((doc) => {
    const prim = doc.meshes[0].primitives[0];
    doc.meshes = [{ primitives: Array.from({ length: MAX_USER_GLB_PRIMITIVES }, () => prim) }];
  })));
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc) => {
    const prim = doc.meshes[0].primitives[0];
    doc.meshes = [{ primitives: Array.from({ length: MAX_USER_GLB_PRIMITIVES + 1 }, () => prim) }];
  })), /512/);

  // 8. Vertex attributes per primitive: 16 passes; 17 fails.
  const buildAttrGlb = (count) => makeMinimalGlb((doc) => {
    const attrs = { POSITION: 0 };
    for (let i = 1; i < count; i++) attrs[`_ATTR_${i}`] = 0;
    doc.meshes[0].primitives[0].attributes = attrs;
  });
  assert.doesNotThrow(() => validateUserGlb(buildAttrGlb(MAX_USER_GLB_PRIMITIVE_ATTRIBUTES)));
  assert.throws(() => validateUserGlb(buildAttrGlb(MAX_USER_GLB_PRIMITIVE_ATTRIBUTES + 1)), /16/);

  // 9. Materials: 128 passes; 129 fails.
  assert.doesNotThrow(() => validateUserGlb(makeMinimalGlb((doc) => {
    doc.materials = Array.from({ length: MAX_USER_GLB_MATERIALS }, () => ({}));
  })));
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc) => {
    doc.materials = Array.from({ length: MAX_USER_GLB_MATERIALS + 1 }, () => ({}));
  })), /128/);

  // 10. Images, samplers, and textures: exact cap passes; cap + 1 fails.
  const tinyPng = makePngHeader(1, 1);
  assert.doesNotThrow(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: tinyPng.byteLength });
    doc.images = Array.from({ length: MAX_USER_GLB_IMAGES }, () => ({ bufferView: 1, mimeType: 'image/png' }));
    doc.samplers = Array.from({ length: MAX_USER_GLB_SAMPLERS }, () => ({}));
    doc.textures = Array.from({ length: MAX_USER_GLB_TEXTURES }, (_, i) => ({ source: i % MAX_USER_GLB_IMAGES, sampler: i }));
  }, tinyPng)));
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: tinyPng.byteLength });
    doc.images = Array.from({ length: MAX_USER_GLB_IMAGES + 1 }, () => ({ bufferView: 1, mimeType: 'image/png' }));
  }, tinyPng)), /64/);
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc) => {
    doc.samplers = Array.from({ length: MAX_USER_GLB_SAMPLERS + 1 }, () => ({}));
  })), /128/);
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: tinyPng.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/png' }];
    doc.textures = Array.from({ length: MAX_USER_GLB_TEXTURES + 1 }, () => ({ source: 0 }));
  }, tinyPng)), /128/);

  // 11. Per-model triangles (150,000 passes; 150,001 fails) and scene total triangles (400,000 passes; 400,001 fails).
  const exact150kBytes = new Uint8Array(new Uint16Array(MAX_USER_GLB_TRIANGLES * 3).buffer);
  const exact150kGlb = makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: exact150kBytes.byteLength });
    doc.accessors.push({ bufferView: 1, componentType: 5123, count: MAX_USER_GLB_TRIANGLES * 3, type: 'SCALAR' });
    doc.meshes[0].primitives[0].indices = 1;
  }, exact150kBytes);
  assert.equal(validateUserGlb(exact150kGlb).triangles, MAX_USER_GLB_TRIANGLES);

  const d1 = '1'.repeat(64);
  const d2 = '2'.repeat(64);
  const exactSceneStats = new Map([
    [d1, { triangles: 150_000, decodedTextureBytes: 1024 }],
    [d2, { triangles: 100_000, decodedTextureBytes: 1024 }],
  ]);
  assert.equal(checkSceneModelBudgets([d1, d1, d2], exactSceneStats).error, undefined);
  assert.equal(checkSceneModelBudgets([d1, d1, d2], exactSceneStats).totalTriangles, MAX_TOTAL_USER_GLB_TRIANGLES);
  const overSceneStats = new Map([
    [d1, { triangles: 150_000, decodedTextureBytes: 1024 }],
    [d2, { triangles: 100_001, decodedTextureBytes: 1024 }],
  ]);
  assert.match(checkSceneModelBudgets([d1, d1, d2], overSceneStats).error, /400,000/);

  // 12. Texture dimensions (2048x2048 passes; 2049x1 and 1x2049 fail).
  const png2048 = makePngHeader(MAX_USER_GLB_TEXTURE_DIM, MAX_USER_GLB_TEXTURE_DIM);
  assert.doesNotThrow(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: png2048.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/png' }];
  }, png2048)));
  for (const [w, h] of [[MAX_USER_GLB_TEXTURE_DIM + 1, 1], [1, MAX_USER_GLB_TEXTURE_DIM + 1]]) {
    const overDimPng = makePngHeader(w, h);
    assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
      doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: overDimPng.byteLength });
      doc.images = [{ bufferView: 1, mimeType: 'image/png' }];
    }, overDimPng)), /2048/);
  }

  // 13. Decoded RGBA texture memory (64 MiB with x1.34 mipmaps) AND multi-sampler / multi-colorSpace GPU copy charging.
  // Two 2048x2048 images (~42.88 MiB) pass; three (~64.32 MiB > 64 MiB) fail.
  assert.doesNotThrow(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: png2048.byteLength });
    doc.images = [{ bufferView: 1 }, { bufferView: 1 }];
  }, png2048)));
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: png2048.byteLength });
    doc.images = [{ bufferView: 1 }, { bufferView: 1 }, { bufferView: 1 }];
  }, png2048)), /64 MiB/);

  // Single 1024x1024 image behind 4 distinct samplers charges 4x; single 2048x2048 image behind 4 samplers exceeds 64 MiB!
  const png1024 = makePngHeader(1024, 1024);
  const single1024Bytes = Math.ceil(1024 * 1024 * 4 * 1.34);
  const fourSamplers = [
    { wrapS: 10497, wrapT: 10497 },
    { wrapS: 33071, wrapT: 10497 },
    { wrapS: 33648, wrapT: 10497 },
    { wrapS: 33071, wrapT: 33071 },
  ];
  const multiSampler1024 = validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: png1024.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/png' }];
    doc.samplers = fourSamplers;
    doc.textures = fourSamplers.map((_, i) => ({ source: 0, sampler: i }));
    doc.materials = fourSamplers.map((_, i) => ({ pbrMetallicRoughness: { baseColorTexture: { index: i } } }));
  }, png1024));
  assert.equal(multiSampler1024.decodedTextureBytes, single1024Bytes * 4);

  // Same untransformed 1024x1024 texture shared across sRGB (baseColorTexture) and linear (normalTexture)
  // reuses one THREE.Texture object in GLTFLoader (1x), whereas KHR_texture_transform clones distinct colorSpace variants (2x).
  const sharedRole1024 = validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: png1024.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/png' }];
    doc.textures = [{ source: 0 }];
    doc.materials = [{
      pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
      normalTexture: { index: 0 },
    }];
  }, png1024));
  assert.equal(sharedRole1024.decodedTextureBytes, single1024Bytes);

  const transformedDualRole1024 = validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: png1024.byteLength });
    doc.extensionsUsed = ['KHR_texture_transform'];
    doc.images = [{ bufferView: 1, mimeType: 'image/png' }];
    doc.textures = [{ source: 0 }];
    doc.materials = [{
      pbrMetallicRoughness: {
        baseColorTexture: { index: 0, extensions: { KHR_texture_transform: { scale: [2, 2] } } },
      },
      normalTexture: { index: 0, extensions: { KHR_texture_transform: { scale: [1, 1] } } },
    }];
  }, png1024));
  assert.equal(transformedDualRole1024.decodedTextureBytes, single1024Bytes * 2);

  // Pass 2 Medium 1a: texCoord > 0 clones the THREE.Texture in GLTFLoader.assignTexture and charges a second GPU copy (2x).
  const texCoordClone1024 = validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: png1024.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/png' }];
    doc.textures = [{ source: 0 }];
    doc.materials = [{
      pbrMetallicRoughness: { baseColorTexture: { index: 0, texCoord: 1 } },
      normalTexture: { index: 0 },
    }];
  }, png1024));
  assert.equal(texCoordClone1024.decodedTextureBytes, single1024Bytes * 2);

  // Two 2048x2048 images cloned across sRGB (texCoord: 1) and linear (~85.76 MiB > 64 MiB) fail before decoder allocation!
  const twoPng2048 = new Uint8Array(png2048.byteLength * 2);
  twoPng2048.set(png2048, 0);
  twoPng2048.set(png2048, png2048.byteLength);
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push(
      { buffer: 0, byteOffset: vertLen, byteLength: png2048.byteLength },
      { buffer: 0, byteOffset: vertLen + png2048.byteLength, byteLength: png2048.byteLength },
    );
    doc.images = [
      { bufferView: 1, mimeType: 'image/png' },
      { bufferView: 2, mimeType: 'image/png' },
    ];
    doc.textures = [{ source: 0 }, { source: 1 }];
    doc.materials = [{
      pbrMetallicRoughness: { baseColorTexture: { index: 0, texCoord: 1 } },
      normalTexture: { index: 0 },
      emissiveTexture: { index: 1, texCoord: 1 },
      occlusionTexture: { index: 1 },
    }];
  }, twoPng2048)), /64 MiB/);

  // Pass 2 Medium 1b: Distinct textureDef.sampler indices (undefined vs sampler 0 with `{}`) produce separate
  // GLTFLoader textureCache objects, so sRGB on one and linear on the other uploads 2 GPU copies (2x).
  const distinctSamplerIndex1024 = validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: png1024.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/png' }];
    doc.samplers = [{}];
    doc.textures = [{ source: 0 }, { source: 0, sampler: 0 }];
    doc.materials = [{
      normalTexture: { index: 0 },
      pbrMetallicRoughness: { baseColorTexture: { index: 1 } },
    }];
  }, png1024));
  assert.equal(distinctSamplerIndex1024.decodedTextureBytes, single1024Bytes * 2);

  // Single 2048x2048 image behind 4 distinct samplers (~85.76 MiB > 64 MiB) is rejected before decoder allocation!
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: png2048.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/png' }];
    doc.samplers = fourSamplers;
    doc.textures = fourSamplers.map((_, i) => ({ source: 0, sampler: i }));
    doc.materials = fourSamplers.map((_, i) => ({ pbrMetallicRoughness: { baseColorTexture: { index: i } } }));
  }, png2048)), /64 MiB/);

  // Aggregate scene texture memory budget: exact 64 MiB passes; 64 MiB + 1 fails.
  const exactTexMap = new Map([
    [d1, { triangles: 12, decodedTextureBytes: 32 * 1024 * 1024 }],
    [d2, { triangles: 12, decodedTextureBytes: 32 * 1024 * 1024 }],
  ]);
  assert.equal(checkSceneModelBudgets([d1, d2], exactTexMap).totalTextureBytes, MAX_TOTAL_USER_GLB_TEXTURE_BYTES);
  assert.equal(checkSceneModelBudgets([d1, d2], exactTexMap).error, undefined);
  const overTexMap = new Map([
    [d1, { triangles: 12, decodedTextureBytes: 32 * 1024 * 1024 }],
    [d2, { triangles: 12, decodedTextureBytes: 32 * 1024 * 1024 + 1 }],
  ]);
  assert.match(checkSceneModelBudgets([d1, d2], overTexMap).error, /64 MiB/);

  // 14. New structural, index, morph-target, non-float32 POSITION, and JSON-depth rejections.
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.textures = [{ source: 0 }]; })), /out-of-range image source/);
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: tinyPng.byteLength });
    doc.images = [{ bufferView: 1 }];
    doc.textures = [{ source: 0, sampler: 0 }];
  }, tinyPng)), /out-of-range sampler/);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.textures = [{}];
  })), /missing a valid image source/);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.extensionsUsed = ['EXT_texture_webp'];
    doc.textures = [{ extensions: { EXT_texture_webp: { source: 0 } } }];
  })), /EXT_texture_webp image source/);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.materials = [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }];
  })), /invalid texture index/);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.meshes[0].primitives[0].material = 0;
  })), /invalid material index/);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.meshes[0].weights = [1];
  })), /Morph target/);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.meshes[0].primitives[0].targets = [{ POSITION: 0 }];
  })), /Morph target/);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.scene = 3;
  })), /out-of-range active scene/);
  // Non-float32 POSITION rejected so preview bounds always come from float32 binary vertices.
  const uint16PosBytes = new Uint8Array(new Uint16Array(9).buffer);
  const paddedUint16 = new Uint8Array(20);
  paddedUint16.set(uint16PosBytes, 0);
  assert.throws(() => validateUserGlb(packGlb({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
    accessors: [{ bufferView: 0, componentType: 5123, count: 3, type: 'VEC3', min: [-1, 0, -1], max: [1, 1, 1] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 18 }],
    buffers: [{ byteLength: 20 }],
  }, paddedUint16)), /32-bit float VEC3/);

  // Deeply nested object (> 32 levels outside extras) throws readable Error rather than silently stopping traversal.
  let nested = { KHR_texture_basisu: {} };
  for (let d = 0; d < 36; d++) nested = { child: nested };
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.materials = [{ pbrMetallicRoughness: nested }];
  })), /nesting depth/);
});

test('V3 unsupported material extensions render with visible amber fallback, zero console.warn, zero transmission passes, and unchanged SHA-256 bytes', async () => {
  const glbBytes = makeMinimalGlb((doc) => {
    doc.extensionsUsed = [
      'KHR_materials_transmission',
      'KHR_materials_pbrSpecularGlossiness',
      'VENDOR_stage_shader',
    ];
    doc.extensionsRequired = ['KHR_materials_pbrSpecularGlossiness'];
    doc.materials = [
      { name: 'ValidEmerald', pbrMetallicRoughness: { baseColorFactor: [0.1, 0.8, 0.4, 1], metallicFactor: 0.2, roughnessFactor: 0.6 } },
      { name: 'GlassPanel', doubleSided: true, extensions: { KHR_materials_transmission: { transmissionFactor: 1 } } },
      { name: 'LegacySpecGloss', extensions: { KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [1, 1, 1, 1] } } },
      { name: 'VendorCustom', extensions: { VENDOR_stage_shader: { mode: 'neon' } } },
    ];
    const basePrim = doc.meshes[0].primitives[0];
    doc.meshes = [{
      primitives: [
        { ...basePrim, material: 0 },
        { ...basePrim, material: 1 },
        { ...basePrim, material: 2 },
        { ...basePrim, material: 3 },
      ],
    }];
  });
  const originalSnapshot = new Uint8Array(glbBytes);
  const digestBefore = await sha256(glbBytes);

  const stats = validateUserGlb(glbBytes, 'm');
  assert.deepEqual(stats.fallbackMaterialIndices, [1, 2, 3]);
  assert.deepEqual(stats.unsupportedMaterialExtensions, [
    'KHR_materials_pbrSpecularGlossiness',
    'KHR_materials_transmission',
    'VENDOR_stage_shader',
  ]);
  assert.equal(stats.warnings.length, 1);
  assert.match(stats.warnings[0], /3 materials use unsupported glTF material extensions/);

  // Intercept console.warn and console.error during GLTFLoader parse to verify zero warning leakage.
  const warnings = [];
  const errors = [];
  const origWarn = console.warn;
  const origError = console.error;
  console.warn = (...args) => warnings.push(args.join(' '));
  console.error = (...args) => errors.push(args.join(' '));
  let scene;
  try {
    scene = await parseUserGlbScene(glbBytes, stats);
  } finally {
    console.warn = origWarn;
    console.error = origError;
  }
  assert.deepEqual(warnings, []);
  assert.deepEqual(errors, []);

  // Original bytes and SHA-256 remain 100% untouched.
  assert.deepEqual(glbBytes, originalSnapshot);
  assert.equal(await sha256(glbBytes), digestBefore);

  // Verify material 0 kept authored green while materials 1..3 received the visible amber fallback (with DoubleSide on #1).
  const meshMats = [];
  scene.traverse((obj) => {
    if (obj.isMesh) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) meshMats.push(m);
    }
  });
  assert.equal(meshMats.length, 4);
  assert.equal( Boolean(meshMats[0].userData?.fallbackMaterial), false);
  for (let i = 1; i <= 3; i++) {
    assert.equal(meshMats[i].userData?.fallbackMaterial, true, `primitive ${i} must use fallback material`);
    assert.equal(meshMats[i].color.getHex(), USER_GLB_FALLBACK_COLOR);
    assert.equal(meshMats[i].emissive.getHex(), USER_GLB_FALLBACK_EMISSIVE);
    assert.equal('transmission' in meshMats[i] ? meshMats[i].transmission : 0, 0);
  }
  assert.equal(meshMats[1].side, THREE.DoubleSide);
  assert.equal(meshMats[2].side, THREE.FrontSide);

  // Also verify UserModelManager preserves fallback color/emissive without PBR auto-calibration overwriting it,
  // and downgrades a stored over-cap GLB cleanly to a placeholder instead of crashing.
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const manager = new UserModelManager();
  try {
    const okModel = createStageModel({ name: 'Fallback Prop', assetSha256: digestBefore, bounds: stats.bounds });
    const overCapImagesGlb = makeMinimalGlb((doc, _bin, vertLen) => {
      const p = makePngHeader(1, 1);
      doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: p.byteLength });
      doc.images = Array.from({ length: MAX_USER_GLB_IMAGES + 1 }, () => ({ bufferView: 1, mimeType: 'image/png' }));
    }, makePngHeader(1, 1));
    const overCapDigest = await sha256(overCapImagesGlb);
    const legacyOverCapModel = createStageModel({ name: 'Legacy Over-Cap', assetSha256: overCapDigest, bounds: stats.bounds });

    manager.sync(rig, [okModel, legacyOverCapModel], (d) => (d === digestBefore ? glbBytes : d === overCapDigest ? overCapImagesGlb : undefined));
    const settled = await manager.waitForModelsSettled();
    assert.equal(settled.total, 2);
    assert.equal(settled.loaded, 1);
    assert.equal(settled.placeholder, 1);
    assert.equal(settled.failed, 1);
    assert.equal(settled.fallbackMaterials, 3);
    assert.match(settled.loadErrors?.[overCapDigest] ?? '', /65 images/);

    // A prop already cached under the same digest cannot bypass the performer contract.
    const invalidPerformer = createStageModel({
      name: 'Invalid performer', role: 'performer', assetSha256: digestBefore, bounds: stats.bounds,
    });
    manager.sync(rig, [okModel, invalidPerformer], d => d === digestBefore ? glbBytes : undefined);
    const mixed = await manager.waitForModelsSettled();
    assert.equal(mixed.loaded, 1);
    assert.equal(mixed.failed, 1);
    assert.match(mixed.loadErrors?.[`performer:${digestBefore}`] ?? '', /Performer GLB must be a grounded/);
    const admission = manager.applyXrAdmission('editor-vr', { calls: 0, triangles: 0 });
    assert.deepEqual([...admission.admittedIds], [okModel.id]);
    assert.equal(admission.placeholderIds.size, 0);
    const mixedHealth = await summarizeStageModelsHealth([okModel, invalidPerformer], () => glbBytes);
    assert.match(mixedHealth, /Placeholder 3D models: Invalid performer/);
    assert.match(mixedHealth, /Amber fallback material on: Fallback Prop/);

    const overviewSummary = await summarizeStageModelsHealth(
      [okModel, legacyOverCapModel],
      (d) => (d === digestBefore ? glbBytes : d === overCapDigest ? overCapImagesGlb : undefined),
    );
    assert.match(overviewSummary ?? '', /Placeholder 3D models: Legacy Over-Cap/);
    assert.match(overviewSummary ?? '', /Amber fallback material on: Fallback Prop/);
  } finally {
    manager.dispose();
  }

  // Hard-blocked extensions inside materials (KHR_materials_variants, KHR_texture_basisu) still fail validation.
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.materials = [{ extensions: { KHR_materials_variants: {} } }];
  })), /KHR_materials_variants/);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
    doc.materials = [{ pbrMetallicRoughness: { baseColorTexture: { index: 0, extensions: { KHR_texture_basisu: { source: 0 } } } } }];
  })), /KHR_texture_basisu/);
});

test('V3 1 m test cube matches stage scale across units, exercises autoGround vs origin pivot over raised deck, survives V2 bundle round-trip, and flags unknown bounds', async () => {
  // Centered 1 m cube [-0.5, -0.5, -0.5] .. [0.5, 0.5, 0.5] so autoGround shift (+0.5 m) is non-zero and distinct from fallback.
  const centeredCubeM = makeCustomBoundsBoxGlb([-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
  const statsM = validateUserGlb(centeredCubeM, 'm');
  assert.equal(statsM.boundsKnown, true);
  assert.equal(statsM.triangles, 12);
  assert.deepEqual(statsM.bounds, { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] });

  // Off-origin 1 m cube [2, 3, 4] .. [3, 4, 5] proves real vertex bounds (cannot match [-0.5,0,-0.5]..[0.5,1,0.5] fallback).
  const offOriginCube = makeCustomBoundsBoxGlb([2, 3, 4], [3, 4, 5]);
  const offStats = validateUserGlb(offOriginCube, 'm');
  assert.equal(offStats.boundsKnown, true);
  assert.deepEqual(offStats.bounds, { min: [2, 3, 4], max: [3, 4, 5] });

  // 100 cm cube in 'cm' and 1000 mm cube in 'mm' both resolve to exact 1 x 1 x 1 m.
  const cube100Cm = makeCustomBoundsBoxGlb([-50, -50, -50], [50, 50, 50]);
  assert.deepEqual(validateUserGlb(cube100Cm, 'cm').bounds, { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] });
  const cube1000Mm = makeCustomBoundsBoxGlb([-500, -500, -500], [500, 500, 500]);
  assert.deepEqual(validateUserGlb(cube1000Mm, 'mm').bounds, { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] });

  // Preview `scaleBoundsByUnit` and inspector `convertModelBoundsUnit` agree across all 5 units.
  for (const unit of MODEL_SOURCE_UNITS) {
    assert.deepEqual(
      scaleBoundsByUnit(offStats.rawBounds, unit),
      convertModelBoundsUnit(offStats.bounds, 'm', unit),
      `preview vs inspector unit conversion mismatch for ${unit}`,
    );
  }

  // Meshless active scene reports boundsKnown === false + warning.
  const meshlessSceneGlb = makeMinimalGlb((doc) => {
    doc.nodes = [{}]; // node 0 has no mesh reference
    doc.scenes = [{ nodes: [0] }];
  });
  const meshlessStats = validateUserGlb(meshlessSceneGlb, 'm');
  assert.equal(meshlessStats.boundsKnown, false);
  assert.ok(meshlessStats.warnings.some(w => /no positioned mesh vertices/i.test(w)));

  // Mount centered 1 m cube over a raised stage deck (stageHeight = 1.2 m) at (x: 2, y: 0.25, z: -1).
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  rig.stageHeight = 1.2;
  delete rig.platforms;
  const cubeDigest = await sha256(centeredCubeM);
  const groundedModel = createStageModel({
    name: '1m Cube Grounded',
    assetSha256: cubeDigest,
    bounds: statsM.bounds,
    x: 2,
    y: 0.25,
    z: -1,
    sourceUnit: 'm',
    autoGround: true,
  });
  const originModel = createStageModel({
    name: '1m Cube Origin',
    assetSha256: cubeDigest,
    bounds: statsM.bounds,
    x: -2,
    y: 0.25,
    z: -1,
    sourceUnit: 'm',
    autoGround: false,
  });

  assert.deepEqual(modelScaledDimensions(groundedModel), { width: 1, depth: 1, height: 1 });
  const fp = modelPlanFootprint(groundedModel);
  const fpMinX = Math.min(...fp.map(p => p.x));
  const fpMaxX = Math.max(...fp.map(p => p.x));
  const fpMinZ = Math.min(...fp.map(p => p.z));
  const fpMaxZ = Math.max(...fp.map(p => p.z));
  assert.ok(Math.abs((fpMaxX - fpMinX) - 1) < 1e-6 && Math.abs((fpMaxZ - fpMinZ) - 1) < 1e-6);

  const manager = new UserModelManager();
  try {
    manager.sync(rig, [groundedModel, originModel], (d) => (d === cubeDigest ? centeredCubeM : undefined));
    const status = await manager.waitForModelsSettled();
    assert.equal(status.loaded, 2);
    assert.equal(status.placeholder, 0);

    const groundedBox = new THREE.Box3().setFromObject(manager.getRoots().get(groundedModel.id));
    // autoGround: true -> base sits at stageHeight (1.2) + y (0.25) = 1.45, top at 2.45!
    assert.ok(Math.abs(groundedBox.min.x - 1.5) < 1e-4 && Math.abs(groundedBox.max.x - 2.5) < 1e-4);
    assert.ok(Math.abs(groundedBox.min.y - 1.45) < 1e-4 && Math.abs(groundedBox.max.y - 2.45) < 1e-4);
    assert.ok(Math.abs(groundedBox.min.z - (-1.5)) < 1e-4 && Math.abs(groundedBox.max.z - (-0.5)) < 1e-4);

    const originBox = new THREE.Box3().setFromObject(manager.getRoots().get(originModel.id));
    // autoGround: false -> model origin sits at y (0.25), so centered cube spans [-0.25 .. 0.75] in Y!
    assert.ok(Math.abs(originBox.min.x - (-2.5)) < 1e-4 && Math.abs(originBox.max.x - (-1.5)) < 1e-4);
    assert.ok(Math.abs(originBox.min.y - (-0.25)) < 1e-4 && Math.abs(originBox.max.y - 0.75) < 1e-4);
    assert.ok(Math.abs(originBox.min.z - (-1.5)) < 1e-4 && Math.abs(originBox.max.z - (-0.5)) < 1e-4);
  } finally {
    manager.dispose();
  }

  // V2 Show Bundle round-trip preserves the 1 m cube and its exact SHA-256 bytes, and Pitch Viewer rejects raw .glb files.
  const stageWithCube = finalizeStage(rig, upsertStageModel(rig, undefined, groundedModel));
  const showDoc = makeShowFile(rig, SHOW_CUES, INITIAL_SHOW_STATE, SHOW_CUES[0].id, undefined, undefined, undefined, stageWithCube);
  const assetInput = await createModelGlbBundleAsset('cube-1m.glb', centeredCubeM, cubeDigest);
  const bundleBlob = await createShowBundle(showDoc, [], [assetInput]);
  const bundleZip = new Uint8Array(await bundleBlob.arrayBuffer());
  const reopened = await openShowBundle(bundleZip);
  assert.equal(reopened.show.version, 21);
  assert.deepEqual(reopened.show.stage.layout.models[0].bounds, statsM.bounds);
  const reopenedAsset = reopened.assets.find(a => a.entry.sha256 === cubeDigest);
  assert.ok(reopenedAsset);
  assert.deepEqual(reopenedAsset.data, centeredCubeM);

  const rawGlbFile = new File([centeredCubeM], 'prop.glb', { type: 'model/gltf-binary' });
  await assert.rejects(
    () => parseViewerSource(rawGlbFile),
    /Pitch viewer.*read-only.*Stage Designer → Import GLB 3D model/,
  );
});

test('V3 untrusted custom GLB prop meshes are excluded from structural rigging loads, CoG, power, production estimates, and preflight', () => {
  for (const templateKey of ['club_stage', 'arena_mainstage']) {
    const rig = structuredClone(RIG_TEMPLATES[templateKey]);
    const baseStage = finalizeStage(rig, {
      format: 'stageforge-native-stage',
      version: 1,
      walls: [],
      screenEvents: [],
      layout: {
        props: [{ id: '11111111-1111-4111-8111-111111111111', x: 0, z: -2, type: 'scenic', height: 2.5 }],
      },
    });
    let stageWithModels = structuredClone(baseStage);
    for (let i = 0; i < 10; i++) {
      const m = createStageModel({
        name: `Heavy Scenic Tower ${i + 1}`,
        assetSha256: String(i).repeat(64).slice(0, 64),
        bounds: { min: [-4, 0, -4], max: [4, 12, 4] },
        x: -9 + i * 2,
        y: 0,
        z: -3 + (i % 3),
        scale: 2.5,
      });
      stageWithModels = upsertStageModel(rig, stageWithModels, m);
    }
    stageWithModels = finalizeStage(rig, stageWithModels);
    assert.equal(stageWithModels.layout.models.length, 10);

    assert.deepEqual(
      evaluateRigLoads(rig, stageWithModels),
      evaluateRigLoads(rig, baseStage),
      `${templateKey}: custom GLB props must never alter hoist reactions, span moments, or suspended/roof CoG`,
    );
    assert.deepEqual(
      computePowerReport(rig, stageWithModels),
      computePowerReport(rig, baseStage),
      `${templateKey}: custom GLB props must never alter electrical loads or phase balance`,
    );
    assert.deepEqual(
      calculateProductionEstimate(rig, stageWithModels),
      calculateProductionEstimate(rig, baseStage),
      `${templateKey}: custom GLB props must never alter production weight, watts, or trucking estimates`,
    );
    const preflightBase = evaluatePreflight({ rig, stage: baseStage, cues: SHOW_CUES, showState: INITIAL_SHOW_STATE, evaluatedAtIso: '2026-12-12T00:00:00Z' });
    const preflightModels = evaluatePreflight({ rig, stage: stageWithModels, cues: SHOW_CUES, showState: INITIAL_SHOW_STATE, evaluatedAtIso: '2026-12-12T00:00:00Z' });
    assert.deepEqual(
      preflightModels.rows.filter(r => r.kind === 'rigging' || r.kind === 'power'),
      preflightBase.rows.filter(r => r.kind === 'rigging' || r.kind === 'power'),
      `${templateKey}: preflight rigging and power rows invariant`,
    );
    assert.equal(preflightModels.canArm, preflightBase.canArm);
  }
});

test('QA regressions: C1 multi-JSON chunk & URL guard, H1 prototype-key accessor bypass, H2 JPEG 0xFF fill-byte header spoof, M2 unparseable scene/alignment/primitives, and L3 index range checks', async () => {
  const packMultiChunkGlb = (chunks) => {
    let total = 12;
    const encoded = chunks.map(({ type, data }) => {
      let bytes;
      if (typeof data === 'string' || (!ArrayBuffer.isView(data) && typeof data === 'object')) {
        const raw = new TextEncoder().encode(typeof data === 'string' ? data : JSON.stringify(data));
        const pad = (4 - (raw.byteLength % 4)) % 4;
        bytes = new Uint8Array(raw.byteLength + pad);
        bytes.set(raw, 0);
        bytes.fill(0x20, raw.byteLength);
      } else {
        const pad = (4 - (data.byteLength % 4)) % 4;
        bytes = new Uint8Array(data.byteLength + pad);
        bytes.set(data, 0);
      }
      total += 8 + bytes.byteLength;
      return { type, bytes };
    });
    const out = new Uint8Array(total);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546c67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, total, true);
    let off = 12;
    for (const c of encoded) {
      dv.setUint32(off, c.bytes.byteLength, true);
      dv.setUint32(off + 4, c.type, true);
      out.set(c.bytes, off + 8);
      off += 8 + c.bytes.byteLength;
    }
    return out;
  };

  const posBytes = new Uint8Array(new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0, 1, 0.5]).buffer);
  const cleanJson = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength }],
    buffers: [{ byteLength: posBytes.byteLength }],
  };

  // C1a: Second JSON chunk attempting to shadow Chunk 0 with an external buffer URI is rejected!
  const hostileSecondJsonGlb = packMultiChunkGlb([
    { type: 0x4e4f534a, data: cleanJson },
    { type: 0x004e4942, data: posBytes },
    {
      type: 0x4e4f534a,
      data: {
        ...cleanJson,
        buffers: [{ byteLength: posBytes.byteLength, uri: 'https://example.invalid/x.bin' }],
      },
    },
  ]);
  assert.throws(() => validateUserGlb(hostileSecondJsonGlb), /multiple JSON chunks/);

  // C1b: Per glTF 2.0 §4.4, well-formed unknown trailing vendor chunks after BIN are ignored (matching GLTFLoader),
  // whereas BIN placed after an unknown chunk or duplicate BIN chunks are rejected.
  const vendorTrailingChunkGlb = packMultiChunkGlb([
    { type: 0x4e4f534a, data: cleanJson },
    { type: 0x004e4942, data: posBytes },
    { type: 0x54534554, data: new Uint8Array(4) },
  ]);
  assert.equal(validateUserGlb(vendorTrailingChunkGlb).triangles, 1);

  const binAfterUnknownGlb = packMultiChunkGlb([
    { type: 0x4e4f534a, data: cleanJson },
    { type: 0x54534554, data: new Uint8Array(4) },
    { type: 0x004e4942, data: posBytes },
  ]);
  assert.throws(() => validateUserGlb(binAfterUnknownGlb), /BIN chunk must immediately follow/);

  const duplicateBinGlb = packMultiChunkGlb([
    { type: 0x4e4f534a, data: cleanJson },
    { type: 0x004e4942, data: posBytes },
    { type: 0x004e4942, data: posBytes },
  ]);
  assert.throws(() => validateUserGlb(duplicateBinGlb), /multiple BIN chunks/);

  // C1c: Defense-in-depth LoadingManager blocks non-blob: URLs before fetch even if parseUserGlbScene is called directly.
  let fetchCalled = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    fetchCalled = true;
    return origFetch(...args);
  };
  try {
    const unvalidatedExtGlb = packMultiChunkGlb([
      {
        type: 0x4e4f534a,
        data: { ...cleanJson, buffers: [{ byteLength: posBytes.byteLength, uri: 'https://example.invalid/x.bin' }] },
      },
    ]);
    await assert.rejects(
      () => parseUserGlbScene(unvalidatedExtGlb, { fallbackMaterialIndices: [], unsupportedMaterialExtensions: [] }),
      /External or data URLs are blocked/,
    );
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = origFetch;
  }

  // H1: Prototype property names on accessor.type / componentType cannot poison totalAccessorBytes with NaN.
  for (const badAcc of [
    { bufferView: 0, componentType: 5126, count: 1, type: 'constructor' },
    { bufferView: 0, componentType: 5126, count: 1, type: '__proto__' },
    { bufferView: 0, componentType: 'toString', count: 1, type: 'VEC3' },
  ]) {
    assert.throws(() => validateUserGlb(makeMinimalGlb(doc => {
      doc.accessors.unshift(badAcc);
      doc.meshes[0].primitives[0].attributes.POSITION = 1;
      delete doc.meshes[0].primitives[0].indices;
    })), /invalid accessor/);
  }
  const bigChunk = new Uint8Array(11 * 1024 * 1024); // 11 MiB bufferView reused 3x = 33 MiB > 30 MiB cap
  const overBudgetReuseGlb = packMultiChunkGlb([
    {
      type: 0x4e4f534a,
      data: {
        asset: { version: '2.0' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
        accessors: [
          { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
          { bufferView: 1, componentType: 5121, count: bigChunk.byteLength, type: 'SCALAR' },
          { bufferView: 1, componentType: 5121, count: bigChunk.byteLength, type: 'SCALAR' },
          { bufferView: 1, componentType: 5121, count: bigChunk.byteLength, type: 'SCALAR' },
        ],
        bufferViews: [
          { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
          { buffer: 0, byteOffset: posBytes.byteLength, byteLength: bigChunk.byteLength },
        ],
        buffers: [{ byteLength: posBytes.byteLength + bigChunk.byteLength }],
      },
    },
    {
      type: 0x004e4942,
      data: (() => {
        const b = new Uint8Array(posBytes.byteLength + bigChunk.byteLength);
        b.set(posBytes, 0);
        return b;
      })(),
    },
  ]);
  assert.throws(() => validateUserGlb(overBudgetReuseGlb), /decoded geometry buffer budget/);

  // H2: JPEG with repeated 0xFF fill bytes + standalone marker before a COM segment carrying fake 1x1 SOF0 bytes
  // followed by a real 16000x16000 SOF0 is caught and rejected!
  const spoofedFillJpeg = new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xff, 0xd0, // fill byte + standalone RST0 marker (no length payload)
    0xff, 0xff, 0xfe, 0x00, 0x0d, // fill byte + COM segment (length = 13 bytes incl. length field)
    // Inside COM payload: fake 1x1 SOF0 bytes that a naive non-fill-skipping parser could land on
    0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01,
    // Real SOF0: 16000 x 16000 (0x3e80 x 0x3e80)
    0xff, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x3e, 0x80, 0x3e, 0x80, 0x01, 0x01, 0x11, 0x00,
    0xff, 0xd9,
  ]);
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: spoofedFillJpeg.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/jpeg' }];
  }, spoofedFillJpeg)), /16000×16000px.*2048×2048px/);

  // Malformed JPEG byte-stuffing (0xFF 0x00 outside entropy data) is rejected cleanly.
  const badFramingJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00]);
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: badFramingJpeg.byteLength });
    doc.images = [{ bufferView: 1, mimeType: 'image/jpeg' }];
  }, badFramingJpeg)), /not a readable PNG, JPEG, or WebP/);

  // M2: Missing/empty scenes, multi-scene, unaligned accessor byteOffset, and missing/empty mesh.primitives all reject.
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { delete doc.scenes; })), /no active scene/);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.scenes = []; })), /no active scene/);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.scenes = [{ nodes: [0] }, { nodes: [0] }]; })), /Multi-scene/);
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: 16 });
    doc.accessors.push({ bufferView: 1, byteOffset: 2, componentType: 5126, count: 1, type: 'VEC3' });
  }, new Uint8Array(16))), /not aligned to its 4-byte component type/);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { delete doc.meshes[0].primitives; })), /contains no primitives/);
  assert.throws(() => validateUserGlb(makeMinimalGlb(doc => { doc.meshes[0].primitives = []; })), /contains no primitives/);

  // L3: Index accessor must be unsigned integer SCALAR with all indices < POSITION.count and !== restart sentinel.
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: 4 });
    doc.accessors.push({ bufferView: 1, componentType: 5123, count: 1, type: 'VEC2' });
    doc.meshes[0].primitives[0].indices = 1;
  }, new Uint8Array(4))), /unsigned integer SCALAR/);
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: 12 });
    doc.accessors.push({ bufferView: 1, componentType: 5126, count: 3, type: 'SCALAR' });
    doc.meshes[0].primitives[0].indices = 1;
  }, new Uint8Array(new Float32Array([0, 1, 2]).buffer))), /unsigned integer SCALAR/);
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    const oobIdx = new Uint8Array(new Uint16Array([0, 1, 99]).buffer);
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: oobIdx.byteLength });
    doc.accessors.push({ bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' });
    doc.meshes[0].primitives[0].indices = 1;
  }, new Uint8Array(new Uint16Array([0, 1, 99]).buffer))), /out-of-range vertex/);
  // WebGL2 primitive-restart sentinel 0xffff rejected even when POSITION.count > 65535.
  const largePos = new Uint8Array(new Float32Array(65537 * 3).buffer);
  const restartIdx = new Uint8Array(new Uint16Array([0, 1, 0xffff]).buffer);
  const combinedRestartBin = new Uint8Array(largePos.byteLength + restartIdx.byteLength);
  combinedRestartBin.set(largePos, 0);
  combinedRestartBin.set(restartIdx, largePos.byteLength);
  assert.throws(() => validateUserGlb(packMultiChunkGlb([
    {
      type: 0x4e4f534a,
      data: {
        asset: { version: '2.0' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
        accessors: [
          { bufferView: 0, componentType: 5126, count: 65537, type: 'VEC3' },
          { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
        ],
        bufferViews: [
          { buffer: 0, byteOffset: 0, byteLength: largePos.byteLength },
          { buffer: 0, byteOffset: largePos.byteLength, byteLength: restartIdx.byteLength },
        ],
        buffers: [{ byteLength: combinedRestartBin.byteLength }],
      },
    },
    { type: 0x004e4942, data: combinedRestartBin },
  ])), /out-of-range vertex/);

  // Strided index bufferView is forbidden by glTF 2.0 §3.6.2.4 and rejected cleanly.
  assert.throws(() => validateUserGlb(makeMinimalGlb((doc, _bin, vertLen) => {
    const idx4 = new Uint8Array(12);
    doc.bufferViews.push({ buffer: 0, byteOffset: vertLen, byteLength: idx4.byteLength, byteStride: 4 });
    doc.accessors.push({ bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' });
    doc.meshes[0].primitives[0].indices = 1;
  }, new Uint8Array(12))), /index bufferView must not define byteStride/);

  // Pass 2 Medium 2: 512 primitives sharing a large index accessor validate in O(indices + primitives) (< 350 ms, not seconds),
  // and summarizeStageModelsHealth memoizes validated digests so 60 Hz model drags perform zero redundant re-validations.
  const sharedIdxCount = 150_000 * 3; // 450,000 uint16 indices
  const sharedIdxBytes = new Uint8Array(new Uint16Array(sharedIdxCount).buffer);
  const sharedBin = new Uint8Array(posBytes.byteLength + sharedIdxBytes.byteLength);
  sharedBin.set(posBytes, 0);
  sharedBin.set(sharedIdxBytes, posBytes.byteLength);
  const sharedPrimGlb = packMultiChunkGlb([
    {
      type: 0x4e4f534a,
      data: {
        asset: { version: '2.0' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }], // active scene references mesh 0 (150k tris); mesh 1 holds 511 shared primitives
        meshes: [
          { primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] },
          {
            primitives: Array.from({ length: 511 }, () => ({
              attributes: { POSITION: 0 },
              indices: 1,
              mode: 4,
            })),
          },
        ],
        accessors: [
          { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
          { bufferView: 1, componentType: 5123, count: sharedIdxCount, type: 'SCALAR' },
        ],
        bufferViews: [
          { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
          { buffer: 0, byteOffset: posBytes.byteLength, byteLength: sharedIdxBytes.byteLength },
        ],
        buffers: [{ byteLength: sharedBin.byteLength }],
      },
    },
    { type: 0x004e4942, data: sharedBin },
  ]);
  const t0 = performance.now();
  const sharedStats = validateUserGlb(sharedPrimGlb, 'm');
  const elapsedMs = performance.now() - t0;
  assert.equal(sharedStats.primitives, 512);
  assert.ok(elapsedMs < 350, `Expected cached index validation < 350 ms for 512 shared primitives, took ${elapsedMs.toFixed(1)} ms`);

  const cachedDigest = 'a'.repeat(64);
  let resolveCount = 0;
  for (let iter = 0; iter < 50; iter++) {
    const res = await summarizeStageModelsHealth(
      [{ name: 'Dragged Prop', assetSha256: cachedDigest, sourceUnit: 'm' }],
      () => {
        resolveCount++;
        return sharedPrimGlb;
      },
    );
    assert.equal(res, null);
  }
  assert.equal(resolveCount, 50, 'every scan verifies that its bytes are still available');
  assert.match(await summarizeStageModelsHealth(
    [{ name: 'Dragged Prop', assetSha256: cachedDigest }], () => undefined,
  ), /Dragged Prop \(not cached\)/);
});

test('prop and performer placements of identical GLB bytes dispose their own lit templates', async (t) => {
  const bytes = await readFile(new URL('../public/models/humans/button-up-relaxed-near.glb', import.meta.url));
  const digest = await sha256(bytes);
  const bounds = validateUserGlb(bytes).bounds;
  const prop = createStageModel({ name: 'Prop', assetSha256: digest, bounds });
  const performer = createStageModel({ name: 'Performer', role: 'performer', assetSha256: digest, bounds });
  const originalSelf = globalThis.self;
  const originalBitmap = globalThis.createImageBitmap;
  let disposals = 0;
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1024, height: 1024, close() { disposals++; } });
  t.after(() => {
    if (originalSelf === undefined) delete globalThis.self;
    else globalThis.self = originalSelf;
    if (originalBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = originalBitmap;
  });

  const manager = new UserModelManager();
  try {
    const resolve = () => bytes;
    const rig = RIG_TEMPLATES.club_stage;
    manager.sync(rig, [prop, performer], resolve);
    assert.equal((await manager.waitForModelsSettled()).loaded, 2);
    assert.equal(manager.getCachedTemplateCount(), 2);
    const root = manager.getRoots().get(performer.id);
    const mesh = root.getObjectByProperty('isMesh', true);
    assert.equal(mesh.material.isMeshStandardMaterial, true);
    assert.equal(mesh.material.emissive.getHex(), 0);
    assert.equal(root.userData.exportRole, 'performer');
    manager.sync(rig, [performer], resolve);
    assert.equal(manager.hasXrCandidates(), false);
    assert.equal(manager.getCachedTemplateCount(), 1);
    assert.equal(disposals, 1);
    manager.sync(rig, [], resolve);
    assert.equal(manager.getCachedTemplateCount(), 0);
    assert.equal(disposals, 2);
  } finally {
    manager.dispose();
  }
});
