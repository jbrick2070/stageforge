import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { createRequire } from 'node:module';
import { strFromU8, unzipSync } from 'fflate';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const docFiles = require('../desktop/document-files.cjs');

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { SHOW_CUES, INITIAL_SHOW_STATE } = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const { createBundleAsset, sha256 } = await compiler.ssrLoadModule('/src/data/bundleAssets.ts');
const { openShowBundle, XR_BUNDLE_LIMITS } = await compiler.ssrLoadModule('/src/data/showBundle.ts');
const { parseShowFileAsync, preloadAllShowSchemas } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const {
  createProductionTemplate,
  instantiateProductionTemplate,
  remapProductionTemplateShow,
} = await compiler.ssrLoadModule('/src/data/productionTemplate.ts');
const { parseViewerSource } = await compiler.ssrLoadModule('/src/viewer/parseViewer.ts');
const { focusMarks, fixtureDefaultFocus } = await compiler.ssrLoadModule('/src/engine/focusAim.ts');
const { checkOrganization, organizationObjects } = await compiler.ssrLoadModule('/src/data/stageOrganization.ts');
const { fixtureInterchangeKey } = await compiler.ssrLoadModule('/src/data/dmxPatch.ts');
const { importMvr } = await compiler.ssrLoadModule('/src/interchange/mvr/importMvr.ts');
const { exportMvrDocument } = await compiler.ssrLoadModule('/src/interchange/mvr/exportMvr.ts');
const { buildSfTrajectory, encodeSfTrajectory } = await compiler.ssrLoadModule('/src/spectacle/drones/sfTrajectory.ts');

await preloadAllShowSchemas();

const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
const shaHex = (buf) => createHash('sha256').update(buf).digest('hex');

function collectDurableIds(show) {
  const ids = new Set();
  for (const pod of show.rig.trussPods) {
    for (const g of pod.fixtures) {
      for (const u of g.unitOverrides ?? []) if (u.unitId) ids.add(u.unitId);
    }
  }
  for (const fx of show.rig.floorFx) {
    for (const u of fx.unitOverrides ?? []) if (u.unitId) ids.add(u.unitId);
  }
  for (const t of show.stage?.layout?.trusses ?? []) if (t.id) ids.add(t.id);
  for (const h of show.stage?.layout?.hangs ?? []) if (h.id) ids.add(h.id);
  for (const p of show.stage?.layout?.props ?? []) if (p.id) ids.add(p.id);
  for (const m of show.stage?.layout?.models ?? []) if (m.id) ids.add(m.id);
  for (const l of show.stage?.organization?.layers ?? []) ids.add(l.id);
  for (const c of show.stage?.organization?.classes ?? []) ids.add(c.id);
  return ids;
}

test('production template round-trips V2 assets, strips show-only fields, remaps lowercase/UUID refs, and keeps copies independent', async () => {
  const rig = structuredClone(RIG_TEMPLATES.arena_mainstage);
  rig.name = 'Touring Arena Template';

  // Use a real hung non-laser group + a real laser group (with >= 2 units so index 0 uses durable unit: key
  // and index 1 exercises the ordinal projector key!).
  const beamGroup = rig.trussPods[0].fixtures[0];
  const laserPod = rig.trussPods.find(p => p.fixtures.some(f => f.type === 'laser'));
  const hungLaserGroup = laserPod?.fixtures.find(f => f.type === 'laser');
  const floorLaserGroup = rig.floorFx.find(f => f.type === 'floor_laser');
  const laserTargetGroup = hungLaserGroup ?? floorLaserGroup;
  const laserScope = hungLaserGroup ? laserPod.id : null;
  assert.ok(laserTargetGroup && laserTargetGroup.count >= 2, 'expected a laser fixture group with >= 2 units');

  // Include a lowercase unitId on a hung fixture, an uppercase unitId on a floor laser (or second fixture),
  // AND leave index 1 without a unitId to verify un-ID'd fixtures are not forced to bump schema.
  const oldHungUnitLower = '11111111-1111-4111-8111-111111111111'.replace(/1/g, 'a'); // lowercase!
  const oldHungUnitUpper = oldHungUnitLower.toUpperCase();
  const oldLaserUnitId = '22222222-2222-4222-8222-222222222222';
  const oldSpanId = '33333333-3333-4333-8333-333333333333';
  const oldHangId = '44444444-4444-4444-8444-444444444444';
  const oldPropId = '55555555-5555-4555-8555-555555555555';
  const oldModelId = '66666666-6666-4666-8666-666666666666';
  const oldParentLayerId = '77777777-7777-4777-8777-777777777777';
  const oldChildLayerId = '88888888-8888-4888-8888-888888888888';
  const oldClassId = '99999999-9999-4999-8999-999999999999';

  // Literal pod whose ID mimics a layout truss UUID key — must NOT be corrupted by remapping!
  const literalPodId = `layout-truss-${oldSpanId}`;
  rig.trussPods.push({
    ...structuredClone(rig.trussPods[0]),
    id: literalPodId,
    name: 'Literal Named Pod',
    fixtures: [],
  });

  const firstPlatformMark = focusMarks(rig).find(m => m.id.startsWith('platform:'));
  assert.ok(firstPlatformMark, 'expected a platform focus mark');

  beamGroup.unitOverrides = [
    { index: 0, unitId: oldHungUnitLower, label: 'Key Spot', focusMarkId: firstPlatformMark.id, pose: { x: -2.5, y: 0, z: 0, yaw: 0 } },
  ];
  laserTargetGroup.unitOverrides = [{ index: 0, unitId: oldLaserUnitId, label: 'Laser A' }];

  // Minimal valid GLB header bytes + synthetic GDTF bytes + an unrelated asset that must NOT be embedded.
  const glbBytes = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]);
  const glbDigest = await sha256(glbBytes);
  const glbAsset = await createBundleAsset({
    id: glbDigest,
    role: 'venue-prop-glb',
    name: 'riser-cube.glb',
    mime: 'model/gltf-binary',
    required: false,
    provenance: { source: 'stage-designer-glb', importedAt: '2026-12-15T00:00:00.000Z', originalName: 'riser-cube.glb' },
  }, glbBytes);

  const gdtfBytes = new Uint8Array([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const gdtfAsset = await createBundleAsset({
    id: 'custom-spot.gdtf',
    role: 'gdtf-profile',
    name: 'CustomSpot.gdtf',
    mime: 'application/zip',
    required: false,
    provenance: { source: 'test', importedAt: '2026-12-15T00:00:00.000Z', originalName: 'CustomSpot.gdtf' },
  }, gdtfBytes);

  const unrelatedAsset = await createBundleAsset({
    id: 'unused-resource.gdtf',
    role: 'gdtf-profile',
    name: 'UnusedProfile.gdtf',
    mime: 'application/zip',
    required: false,
    provenance: { source: 'test', importedAt: '2026-12-15T00:00:00.000Z', originalName: 'UnusedProfile.gdtf' },
  }, gdtfBytes);

  const stage = {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [{ id: 'side-led', label: 'Stage right', x: 5, y: 2.5, z: -2, width: 3, height: 2, yaw: -15 }],
    screenEvents: [{ target: 'side-led', atMs: 1000, kind: 'video', name: 'clip.mp4', playing: true, offsetSeconds: 0 }],
    layout: {
      trusses: [{ id: oldSpanId, x: -3, z: -2, endX: 3, endZ: -2, height: 6 }],
      hangs: [{ id: oldHangId, x: -4.5, y: 5, z: 2, yaw: 0, tilt: 5, count: 6, splay: 4 }],
      props: [{ id: oldPropId, x: 2, z: 0, type: 'scenic', height: 2 }],
      models: [{
        id: oldModelId,
        name: 'Riser Cube',
        assetSha256: glbDigest,
        x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, scale: 1,
        sourceUnit: 'm', autoGround: true,
        bounds: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
      }],
    },
    organization: {
      layers: [
        { id: oldParentLayerId, name: 'Rigging' },
        { id: oldChildLayerId, name: 'Front Truss', parentId: oldParentLayerId },
      ],
      classes: [{ id: oldClassId, name: 'Hero' }],
      members: [
        { object: `fixture:${oldHungUnitUpper}`, layerId: oldChildLayerId, classIds: [oldClassId], fields: { purpose: 'Key' } },
        { object: `span:${oldSpanId}`, layerId: oldParentLayerId },
        { object: `hang:${oldHangId}`, layerId: oldParentLayerId },
        { object: `prop:${oldPropId}`, layerId: oldChildLayerId },
        { object: `model:${oldModelId}`, classIds: [oldClassId] },
        { object: `truss:${literalPodId}`, layerId: oldParentLayerId },
        { object: 'wall:side-led', layerId: oldChildLayerId },
      ],
    },
  };

  const ordinalLaserKey = JSON.stringify([laserScope, laserTargetGroup.id, 2]);
  const look = structuredClone(INITIAL_SHOW_STATE);
  look.movementMode = 'manual';
  look.focusMarkId = firstPlatformMark.id;
  look.laser = {
    ...look.laser,
    projectors: {
      [`unit:${oldLaserUnitId}`]: { enabled: true, pattern: 'fan', color: '#00f0ff', speed: 0.5 },
      [ordinalLaserKey]: { enabled: false, pattern: 'wave', color: '#ff00aa', speed: 0.2 },
    },
  };
  look.audioMap = {
    mappings: [{
      id: 'map-laser-1',
      name: 'Bass to Laser',
      enabled: true,
      source: 'bass',
      target: { group: 'laser', param: 'intensity', projectorKey: `unit:${oldLaserUnitId}` },
      amount: 0.6,
      attackMs: 20,
      releaseMs: 120,
      threshold: 0.1,
      curve: 'linear',
    }],
  };

  const cues = SHOW_CUES.slice(0, 2).map((cue, idx) => ({
    ...structuredClone(cue),
    ...(idx === 0 ? {
      state: {
        ...structuredClone(cue.state),
        focusMarkId: firstPlatformMark.id,
        laser: {
          ...cue.state.laser,
          projectors: { [`unit:${oldLaserUnitId}`]: { enabled: true, pattern: 'tunnel', color: '#00ff88', speed: 0.8 } },
        },
        audioMap: structuredClone(look.audioMap),
      },
      screen: { kind: 'video', name: 'clip.mp4', playing: true, offsetSeconds: 0 },
    } : {}),
  }));

  const specFixtureKey = fixtureInterchangeKey(rig.trussPods[0].id, beamGroup.id, 0);
  const interchange = {
    mvr: {
      uuids: { [specFixtureKey]: oldHungUnitUpper, [`truss:${rig.trussPods[0].id}`]: 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE' },
      synthetic: [rig.trussPods[0].id],
      fixtureSpecs: { [specFixtureKey]: { spec: 'CustomSpot.gdtf', mode: 'Standard' } },
      passthrough: {
        sceneNodes: ['<FocusPoint uuid="AAAAAAAA-0000-4000-8000-000000000001" name="Lead"/>'],
      },
    },
  };

  const artifact = await createProductionTemplate({
    rig,
    cues,
    look,
    activeCueId: cues[0].id,
    controls: { camera: 'foh', volume: 0.72 },
    stage,
    interchange,
    bundleAssets: [glbAsset, gdtfAsset, unrelatedAsset],
  });

  assert.equal(artifact.droppedPassthrough, true);
  assert.equal(artifact.show.timeline, undefined);
  assert.equal(artifact.show.media, undefined);
  assert.equal(artifact.show.audioLtc, undefined);
  assert.deepEqual(artifact.show.stage.screenEvents, []);
  assert.equal(artifact.show.cues[0].screen, undefined);
  assert.equal(artifact.show.interchange?.mvr?.uuids, undefined);
  assert.equal(artifact.show.interchange?.mvr?.passthrough, undefined);
  assert.deepEqual(artifact.show.interchange?.mvr?.fixtureSpecs, interchange.mvr.fixtureSpecs);
  assert.deepEqual(artifact.show.interchange?.mvr?.synthetic, interchange.mvr.synthetic);

  const templateBytes = await bytesOf(artifact.blob);
  const templateHashBefore = shaHex(templateBytes);
  const unzipped = unzipSync(templateBytes);
  const manifest = JSON.parse(strFromU8(unzipped['manifest.json']));
  assert.equal(manifest.format, 'stageforge-template');
  assert.equal(manifest.version, 2);
  assert.deepEqual(manifest.media, []);
  const embeddedNames = manifest.assets.map(a => a.name).sort();
  assert.deepEqual(embeddedNames, ['CustomSpot.gdtf', 'riser-cube.glb']);

  // Instantiate twice from the exact same bytes.
  const copyA = await instantiateProductionTemplate(templateBytes);
  const copyB = await instantiateProductionTemplate(templateBytes);

  // Template bytes stayed immutable.
  assert.equal(shaHex(templateBytes), templateHashBefore);

  // All durable UUID sets across source, copyA, and copyB must be strictly disjoint.
  const sourceIds = new Set([
    oldHungUnitUpper, oldLaserUnitId, oldSpanId, oldHangId, oldPropId, oldModelId,
    oldParentLayerId, oldChildLayerId, oldClassId,
  ]);
  const idsA = collectDurableIds(copyA.show);
  const idsB = collectDurableIds(copyB.show);
  assert.equal(idsA.size, sourceIds.size);
  assert.equal(idsB.size, sourceIds.size);
  for (const id of idsA) {
    assert.equal(sourceIds.has(id), false, `copyA reused source ID ${id}`);
    assert.equal(idsB.has(id), false, `copyA and copyB shared ID ${id}`);
  }
  for (const id of idsB) {
    assert.equal(sourceIds.has(id), false, `copyB reused source ID ${id}`);
  }

  // Verify copyA internal links, literal pod preservation, uppercase normalization, laser/audioMap, GDTF, and focus marks.
  for (const copy of [copyA, copyB]) {
    const newHungId = copy.idMap.get(oldHungUnitUpper);
    const newLaserId = copy.idMap.get(oldLaserUnitId);
    const newParentId = copy.idMap.get(oldParentLayerId);
    const newChildId = copy.idMap.get(oldChildLayerId);
    const newClassId = copy.idMap.get(oldClassId);
    const newSpanId = copy.idMap.get(oldSpanId);

    const hungOverride = copy.show.rig.trussPods[0].fixtures[0].unitOverrides.find(u => u.index === 0);
    assert.equal(hungOverride.unitId, newHungId);
    assert.equal(hungOverride.unitId, hungOverride.unitId.toUpperCase());

    // Un-ID'd fixtures remain without unitOverrides (if none existed on index 1).
    if (laserTargetGroup !== beamGroup) {
      assert.equal(copy.show.rig.trussPods[0].fixtures[0].unitOverrides.length, 1);
    }

    // Organization validates cleanly and preserves literal truss:layout-truss-<UUID>.
    assert.doesNotThrow(() => checkOrganization(copy.show.stage.organization, copy.show.rig, copy.show.stage));
    const memberKeys = new Set(copy.show.stage.organization.members.map(m => m.object));
    assert.ok(memberKeys.has(`fixture:${newHungId}`));
    assert.ok(memberKeys.has(`span:${newSpanId}`));
    assert.ok(memberKeys.has(`truss:${literalPodId}`), 'literal pod ID must stay untouched');
    assert.ok(memberKeys.has('wall:side-led'));
    const childLayer = copy.show.stage.organization.layers.find(l => l.id === newChildId);
    assert.equal(childLayer.parentId, newParentId);
    const fixtureMember = copy.show.stage.organization.members.find(m => m.object === `fixture:${newHungId}`);
    assert.equal(fixtureMember.layerId, newChildId);
    assert.deepEqual(fixtureMember.classIds, [newClassId]);

    // Laser projector & audioMap remapping (durable + ordinal preserved).
    assert.ok(Object.hasOwn(copy.show.look.laser.projectors, `unit:${newLaserId}`));
    assert.ok(Object.hasOwn(copy.show.look.laser.projectors, ordinalLaserKey));
    assert.equal(copy.show.look.audioMap.mappings[0].target.projectorKey, `unit:${newLaserId}`);
    assert.ok(Object.hasOwn(copy.show.cues[0].state.laser.projectors, `unit:${newLaserId}`));
    assert.equal(copy.show.cues[0].state.audioMap.mappings[0].target.projectorKey, `unit:${newLaserId}`);

    // Focus marks resolve cleanly.
    const marks = focusMarks(copy.show.rig);
    assert.ok(fixtureDefaultFocus(marks, hungOverride.focusMarkId));
    assert.ok(fixtureDefaultFocus(marks, copy.show.look.focusMarkId));

    // Embedded assets & GDTF specs present.
    assert.equal(copy.assets.length, 2);
    assert.deepEqual(copy.show.interchange.mvr.fixtureSpecs, interchange.mvr.fixtureSpecs);
    assert.equal(copy.show.interchange.mvr.uuids, undefined);
  }

  // Move fixture in copyA and confirm copyB and template bytes remain completely independent.
  copyA.show.rig.trussPods[0].fixtures[0].unitOverrides[0].pose.x = 4.25;
  copyA.show.rig.trussPods[0].fixtures[0].unitOverrides[0].focusMarkId = 'audience';
  assert.equal(copyB.show.rig.trussPods[0].fixtures[0].unitOverrides[0].pose.x, -2.5);
  assert.equal(copyB.show.rig.trussPods[0].fixtures[0].unitOverrides[0].focusMarkId, firstPlatformMark.id);
  assert.equal(shaHex(templateBytes), templateHashBefore);
});

test('MVR-imported rig saved as template strips mvr.uuids so copies stay independent', async () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const exported = exportMvrDocument(rig, undefined, '1.6.1');
  const imported = importMvr(exported.bytes);
  assert.ok(Object.keys(imported.interchange?.mvr?.uuids ?? {}).length > 0);

  const artifact = await createProductionTemplate({
    rig: imported.rig,
    cues: SHOW_CUES.slice(0, 1),
    look: INITIAL_SHOW_STATE,
    activeCueId: SHOW_CUES[0].id,
    stage: imported.stage,
    interchange: imported.interchange,
  });
  assert.equal(artifact.show.interchange?.mvr?.uuids, undefined);

  const bytes = await bytesOf(artifact.blob);
  const copyA = await instantiateProductionTemplate(bytes);
  const copyB = await instantiateProductionTemplate(bytes);
  assert.equal(copyA.show.interchange?.mvr?.uuids, undefined);
  assert.equal(copyB.show.interchange?.mvr?.uuids, undefined);

  const idsA = collectDurableIds(copyA.show);
  const idsB = collectDurableIds(copyB.show);
  for (const id of idsA) assert.equal(idsB.has(id), false);
});

test('saving a template fails closed when a referenced model or custom audience GLB is missing', async () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const missingDigest = 'f'.repeat(64);
  const stage = {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [],
    screenEvents: [],
    layout: {
      models: [{
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Missing Prop',
        assetSha256: missingDigest,
        x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, scale: 1,
        sourceUnit: 'm', autoGround: true,
        bounds: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
      }],
    },
  };
  await assert.rejects(
    () => createProductionTemplate({
      rig,
      cues: SHOW_CUES.slice(0, 1),
      look: INITIAL_SHOW_STATE,
      activeCueId: SHOW_CUES[0].id,
      stage,
      bundleAssets: [],
      resolveCachedAsset: async () => null,
    }),
    /Missing embedded 3D model "Missing Prop"/,
  );
});

test('Pitch Viewer and XR fail closed on both normal and renamed production templates', async () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const artifact = await createProductionTemplate({
    rig,
    cues: SHOW_CUES.slice(0, 1),
    look: INITIAL_SHOW_STATE,
    activeCueId: SHOW_CUES[0].id,
  });
  const templateBytes = await bytesOf(artifact.blob);

  // Default openShowBundle (used by Pitch Viewer and XR) rejects templates.
  await assert.rejects(() => openShowBundle(templateBytes), /Production templates must be opened on the StageForge desk/);
  await assert.rejects(
    () => openShowBundle(templateBytes, { limits: XR_BUNDLE_LIMITS }),
    /Production templates must be opened on the StageForge desk/,
  );

  // parseViewerSource rejects both `.stageforge.template.zip` and renamed `.stageforge.zip`.
  await assert.rejects(
    () => parseViewerSource(new File([templateBytes], 'club.stageforge.template.zip', { type: 'application/zip' })),
    /Production templates must be opened on the StageForge desk/,
  );
  await assert.rejects(
    () => parseViewerSource(new File([templateBytes], 'renamed.stageforge.zip', { type: 'application/zip' })),
    /Production templates must be opened on the StageForge desk/,
  );
});

test('desktop document-files classifies templates read-only, blocks viewer and blocks overwrite even when renamed', async () => {
  assert.ok(docFiles.OS_OPEN_SUFFIXES.includes('.stageforge.template.zip'));
  assert.deepEqual(
    docFiles.classifyDocumentSuffix('C:\\shows\\tour.stageforge.template.zip', { allowGenericDialogExt: true }),
    { kind: 'template', command: 'openBundle', binary: true, canDirectSave: false, saveFormat: null },
  );

  for (const fmt of ['sfshow', 'bundle', 'show', 'loose-show']) {
    assert.throws(
      () => docFiles.normalizeSaveTargetPath('C:\\shows\\tour.stageforge.template.zip', fmt),
      /Production templates are read-only sources/,
    );
  }

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'sf-template-docfiles-'));
  try {
    const rig = structuredClone(RIG_TEMPLATES.club_stage);
    const artifact = await createProductionTemplate({
      rig,
      cues: SHOW_CUES.slice(0, 1),
      look: INITIAL_SHOW_STATE,
      activeCueId: SHOW_CUES[0].id,
    });
    const bytes = await bytesOf(artifact.blob);
    const templatePath = path.join(tmpDir, 'tour.stageforge.template.zip');
    const renamedPath = path.join(tmpDir, 'renamed.stageforge.zip');
    await writeFile(templatePath, bytes);
    await writeFile(renamedPath, bytes);

    await assert.rejects(
      () => docFiles.readValidatedDocumentFile(templatePath, { viewerOnly: true }),
      /Pitch viewer opens StageForge shows/,
    );

    const validated = await docFiles.readValidatedDocumentFile(templatePath, { viewerOnly: false });
    assert.equal(validated.kind, 'template');
    assert.equal(validated.canDirectSave, false);

    // Acking a renamed `.stageforge.zip` template with restrictDirectSave=true protects its source path.
    const session = docFiles.createDocumentSessionManager();
    const renamedValidated = await docFiles.readValidatedDocumentFile(renamedPath, { viewerOnly: false });
    const token = session.issueOpenToken(1, renamedValidated);
    const ack = await session.ackOpen(1, { openToken: token, ok: true, title: 'Renamed', restrictDirectSave: true });
    assert.equal(ack.canDirectSave, false);
    const current = session.getCurrentDocument(1);
    assert.equal(current.kind, 'template');
    assert.ok(current.protectedSourcePath);

    await assert.rejects(
      () => docFiles.assertNotProtectedTemplatePath(renamedPath, current.protectedSourcePath),
      /Production templates are read-only sources/,
    );
    await assert.doesNotReject(
      () => docFiles.assertNotProtectedTemplatePath(path.join(tmpDir, 'new-show.sfshow'), current.protectedSourcePath),
    );
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('template gathers custom audience GLBs (clamping long cached names) and drone trajectories, and fails closed when missing', async () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const audienceGlb = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]);
  const audienceDigest = await sha256(audienceGlb);
  const trajBytes = encodeSfTrajectory(buildSfTrajectory([{
    id: 1, originM: [0, 0, 0], segments: [{ t0Ms: 0, durMs: 1000, degree: 0, points: [0, 0, 0] }],
  }], 1000));
  const trajDigest = await sha256(trajBytes);

  const crowd = {
    generatorVersion: 1,
    seed: 7,
    zones: [],
    exclusions: [],
    placements: [{
      id: 'fan-1',
      modelId: 'stageforge-human-v1',
      pose: 'standing',
      position: { x: 0, y: 0, z: 4 },
      yaw: Math.PI,
      customPerson: { assetSha256: audienceDigest },
    }],
  };
  const spectacle = {
    version: 1,
    mode: 'preview-only',
    seed: 1,
    assets: [{
      id: 'opener', role: 'drone-trajectory', sha256: trajDigest, bytes: trajBytes.byteLength,
      format: 'sf-trajectory', version: 1, droneCount: 1, durationMs: 1000,
    }],
    droneGroups: [{
      id: 'swarm-1', count: 1, source: 'asset', assetId: 'opener', originM: [0, 0, 0],
      yawDeg: 0, scale: 1, minClearanceM: 1, startMs: 0,
    }],
  };

  // Cached fallback with a >260-char filename + whitespace trims & clamps to <= 255 chars cleanly.
  const longCachedName = `  ${'audience-hero-'.repeat(25)}model.glb  `;
  const artifact = await createProductionTemplate({
    rig,
    cues: SHOW_CUES.slice(0, 1),
    look: INITIAL_SHOW_STATE,
    activeCueId: SHOW_CUES[0].id,
    crowd,
    spectacle,
    bundleAssets: [],
    resolveCachedAsset: async (digest) => {
      if (digest === audienceDigest) return { sha256: digest, bytes: audienceGlb, mime: 'model/gltf-binary', name: longCachedName, storedAt: 1 };
      if (digest === trajDigest) return { sha256: digest, bytes: trajBytes, mime: 'application/octet-stream', name: 'opener.sf-trajectory', storedAt: 1 };
      return null;
    },
  });

  const glbEntry = artifact.embeddedAssets.find(a => a.entry.role === 'venue-prop-glb');
  assert.ok(glbEntry, 'expected cached audience GLB to be embedded');
  assert.ok(glbEntry.entry.name.endsWith('.glb') && glbEntry.entry.name.length <= 255);
  assert.ok(artifact.embeddedAssets.some(a => a.entry.role === 'drone-trajectory' && a.entry.id === 'opener'));

  // Missing custom audience GLB fails closed.
  await assert.rejects(
    () => createProductionTemplate({
      rig,
      cues: SHOW_CUES.slice(0, 1),
      look: INITIAL_SHOW_STATE,
      activeCueId: SHOW_CUES[0].id,
      crowd,
      bundleAssets: [],
      resolveCachedAsset: async () => null,
    }),
    /Missing embedded custom audience 3D model/,
  );

  // Missing required drone trajectory fails closed.
  await assert.rejects(
    () => createProductionTemplate({
      rig,
      cues: SHOW_CUES.slice(0, 1),
      look: INITIAL_SHOW_STATE,
      activeCueId: SHOW_CUES[0].id,
      spectacle,
      bundleAssets: [],
      resolveCachedAsset: async () => null,
    }),
    /Missing required drone trajectory asset "opener"/,
  );

  // Malformed template with an unmapped member UUID rejects cleanly.
  const malformed = structuredClone(artifact.show);
  malformed.stage = {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [],
    screenEvents: [],
    organization: {
      layers: [],
      classes: [],
      members: [{ object: 'fixture:00000000-0000-4000-8000-0000000000FF' }],
    },
  };
  assert.throws(() => remapProductionTemplateShow(malformed), /unmapped organization member/);
});
