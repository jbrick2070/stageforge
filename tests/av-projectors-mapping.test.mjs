import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const FROZEN_SHOW_V30_SHA256 = 'b3d1750635cf8a86cba58ef7c3dd00409184f4439d01179123e803c4b995130d';

const compiler = await createServer({
  configFile: false,
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
});

after(async () => {
  await compiler.close();
});

const THREE = await import('three');
const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { INITIAL_SHOW_STATE } = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const BASE_RIG = Object.values(RIG_TEMPLATES).find((r) => r?.ledWall?.enabled);
const { LED_WALL_FRAG, LED_WALL_VERT } = await compiler.ssrLoadModule('/src/engine/shaders.ts');
const { LED_MODE_INDEX } = await compiler.ssrLoadModule('/src/engine/ledModes.ts');
const { WallPlayer } = await compiler.ssrLoadModule('/src/engine/StageScreens.ts');
const { planWalls } = await compiler.ssrLoadModule('/src/data/studioGeometryCore.ts');
const { ensureNativeStage } = await compiler.ssrLoadModule('/src/data/studioGeometry.ts');
const {
  AV_PROJECTORS_SENTINEL,
  applyHomography,
  composeReceiverWarp,
  computeQuadHomography,
  evaluateProjectorBlendOverlaps,
  evaluateProjectorFootprint,
  invertMat3,
  resolveProjectorOptics,
  UNIT_UV_QUAD,
} = await compiler.ssrLoadModule('/src/data/avProjectors.ts');
const {
  collectAvDanglingRefWarnings,
  removeAvVideoMappingFromStage,
  validateConvexUvQuad,
  validateStageAvSchema,
} = await compiler.ssrLoadModule('/src/data/avStageValidate.ts');
const {
  AV_MAPPING_SENTINEL,
  AvVideoMappingController,
  evaluateBlendEdgeGain,
  patchLedMaterialForAvMapping,
  createPreviewRedrawGate,
  renderMappedProjectorOutput,
  unpatchLedMaterialForAvMapping,
} = await compiler.ssrLoadModule('/src/engine/avVideoMapping.ts');
const {
  AV_PROJECTOR_OVERLAY_GROUP_NAME,
  AvProjectorOverlay3D,
} = await compiler.ssrLoadModule('/src/engine/avProjectorOverlay3D.ts');
const { AV_RUNTIME_HOST_SENTINEL, AvRuntimeHost } = await compiler.ssrLoadModule('/src/engine/avRuntimeHost.ts');
const { makeShowFileAsync, parseShowFileAsync } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { secondaryScreensAt } = await compiler.ssrLoadModule('/src/data/showClock.ts');

function makeLedShaderMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: LED_WALL_VERT,
    fragmentShader: LED_WALL_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uPhaseOffset: { value: 0 },
      uMode: { value: 0 },
      uBrightness: { value: 0.85 },
      uEmissiveGain: { value: 1 },
      uSpeed: { value: 0.5 },
      uColorA: { value: new THREE.Color(0x00f0ff) },
      uColorB: { value: new THREE.Color(0xff00aa) },
      uBass: { value: 0 },
      uMid: { value: 0 },
      uHigh: { value: 0 },
      uBeatPulse: { value: 0 },
      uCustomTex: { value: new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1) },
      uTextTex: { value: new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1) },
      uTextRegion: { value: 0 },
      uHasCustom: { value: 0 },
      uCustomTexDecode: { value: 0 },
      uFlashLimited: { value: 1 },
      uAspect: { value: 16 / 9 },
      uCanvasPixels: { value: new THREE.Vector2(1920, 1080) },
      uCabinetGrid: { value: new THREE.Vector2(16, 9) },
      uPixelSnap: { value: 0 },
    },
  });
}

test('Sprint 62 keeps frozen show-v30.schema.json untouched and lazy sentinels intact', () => {
  const bytes = readFileSync('src/schemas/show-v30.schema.json');
  const sha = createHash('sha256').update(bytes).digest('hex');
  assert.equal(sha, FROZEN_SHOW_V30_SHA256);
  assert.equal(AV_PROJECTORS_SENTINEL, 'stageforge.av.projectors.v1');
  assert.equal(AV_MAPPING_SENTINEL, 'stageforge.av.mapping.v1');
  assert.equal(AV_RUNTIME_HOST_SENTINEL, 'stageforge.av.runtime.v1');
});

test('projector calibrated throw rectangle and off-axis lens shift match exact analytic geometry', () => {
  const rig = structuredClone(BASE_RIG);
  const mainWall = planWalls(rig).find((w) => w.wall.id === 'main-led')?.frame;
  assert.ok(mainWall, 'template has main-led wall');

  // Place projector exactly D = 9.0 m in front of main-led facing -Z (yaw = 180 deg)
  const D = 9.0;
  const throwRatio = 1.5;
  const aspectRatio = 16 / 9;
  const expectedW = D / throwRatio; // 6.0 m
  const expectedH = expectedW / aspectRatio; // 3.375 m
  const wallCenterY = mainWall.y;

  const centeredProj = {
    id: 'A2000000-0000-4000-8000-000000000001',
    label: 'Calibrated FOH',
    position: { x: mainWall.x, y: wallCenterY, z: mainWall.z + D },
    yaw: 180,
    pitch: 0,
    roll: 0,
    throwRatio,
    aspectRatio,
    lensShiftH: 0,
    lensShiftV: 0,
    lumens: 20250,
    targetWallId: 'main-led',
  };

  const optics = resolveProjectorOptics(centeredProj);
  const expectedHFov = 2 * Math.atan(1 / (2 * throwRatio)) * (180 / Math.PI);
  const expectedVFov = 2 * Math.atan(1 / (2 * throwRatio * aspectRatio)) * (180 / Math.PI);
  assert.ok(Math.abs(optics.hFovDeg - expectedHFov) < 1e-9);
  assert.ok(Math.abs(optics.vFovDeg - expectedVFov) < 1e-9);

  const fp = evaluateProjectorFootprint(centeredProj, rig);
  assert.equal(fp.valid, true);
  assert.equal(fp.hitWallId, 'main-led');
  assert.ok(Math.abs(fp.throwDistanceM - D) < 1e-9);
  assert.ok(Math.abs(fp.imageWidthM - expectedW) < 1e-9);
  assert.ok(Math.abs(fp.imageHeightM - expectedH) < 1e-9);

  // Verify projected world corner span matches 6.0 m x 3.375 m on wall plane
  const [bl, br, tr, tl] = fp.worldCorners;
  const spanW = Math.hypot(br.x - bl.x, br.y - bl.y, br.z - bl.z);
  const spanH = Math.hypot(tl.x - bl.x, tl.y - bl.y, tl.z - bl.z);
  assert.ok(Math.abs(spanW - expectedW) < 1e-9, `expected width ${expectedW}, got ${spanW}`);
  assert.ok(Math.abs(spanH - expectedH) < 1e-9, `expected height ${expectedH}, got ${spanH}`);
  assert.ok(Math.abs(fp.illuminanceLux - 20250 / (expectedW * expectedH)) < 1e-6);

  // Off-axis lens shift: +25% vertical, -15% horizontal
  const shiftedProj = {
    ...centeredProj,
    lensShiftH: -0.15,
    lensShiftV: 0.25,
  };
  const shiftedFp = evaluateProjectorFootprint(shiftedProj, rig);
  const center = {
    x: (shiftedFp.worldCorners[0].x + shiftedFp.worldCorners[2].x) / 2,
    y: (shiftedFp.worldCorners[0].y + shiftedFp.worldCorners[2].y) / 2,
    z: (shiftedFp.worldCorners[0].z + shiftedFp.worldCorners[2].z) / 2,
  };
  // At yaw=180, projector +right is world -X, so lensShiftH = -0.15 shifts +0.15*W along +X,
  // and lensShiftV = +0.25 shifts +0.25*H along +Y.
  assert.ok(Math.abs(center.y - (wallCenterY + 0.25 * expectedH)) < 1e-9);
  assert.ok(Math.abs(center.x - (mainWall.x + 0.15 * expectedW)) < 1e-9);
  assert.ok(Math.abs(center.z - mainWall.z) < 1e-9);
});

test('two-projector blend overlap computes exact overlap polygon, area, and skips disjoint projectors', () => {
  const rig = structuredClone(BASE_RIG);
  const mainWall = planWalls(rig).find((w) => w.wall.id === 'main-led')?.frame;
  const wallCenterY = mainWall.y;
  const D = 9.0; // 6.0 m x 3.375 m image

  // Place left at x=-2.0 and right at x=+2.0 -> image X spans [-5, +1] and [-1, +5] -> exact 2.0 m overlap width!
  const projL = {
    id: 'A2000000-0000-4000-8000-000000000010',
    label: 'Blend Left',
    position: { x: mainWall.x - 2.0, y: wallCenterY, z: mainWall.z + D },
    yaw: 180,
    pitch: 0,
    throwRatio: 1.5,
    aspectRatio: 16 / 9,
    targetWallId: 'main-led',
    blendEdge: { right: 0.333, gamma: 2.2 },
  };
  const projR = {
    id: 'A2000000-0000-4000-8000-000000000011',
    label: 'Blend Right',
    position: { x: mainWall.x + 2.0, y: wallCenterY, z: mainWall.z + D },
    yaw: 180,
    pitch: 0,
    throwRatio: 1.5,
    aspectRatio: 16 / 9,
    targetWallId: 'main-led',
    blendEdge: { left: 0.333, gamma: 2.2 },
  };

  const fpL = evaluateProjectorFootprint(projL, rig);
  const fpR = evaluateProjectorFootprint(projR, rig);
  const overlaps = evaluateProjectorBlendOverlaps([fpL, fpR]);
  assert.equal(overlaps.length, 1);
  assert.equal(overlaps[0].wallId, 'main-led');
  assert.ok(Math.abs(overlaps[0].overlapWidthM - 2.0) < 1e-6, `got width ${overlaps[0].overlapWidthM}`);
  assert.ok(Math.abs(overlaps[0].overlapHeightM - 3.375) < 1e-6, `got height ${overlaps[0].overlapHeightM}`);
  assert.ok(Math.abs(overlaps[0].overlapAreaM2 - 6.75) < 1e-5, `got area ${overlaps[0].overlapAreaM2}`);
  assert.ok(overlaps[0].recommendedBlendFraction > 0.15 && overlaps[0].recommendedBlendFraction <= 0.45);
  assert.ok(overlaps[0].overlapWorldPoly.length >= 4);

  // Separate them to x = +/- 4.0 (no overlap: [-7,-1] vs [+1,+7])
  const farL = evaluateProjectorFootprint({ ...projL, position: { ...projL.position, x: mainWall.x - 4.0 } }, rig);
  const farR = evaluateProjectorFootprint({ ...projR, position: { ...projR.position, x: mainWall.x + 4.0 } }, rig);
  assert.equal(evaluateProjectorBlendOverlaps([farL, farR]).length, 0);
});

test('3x3 projective homography round-trips keystone, mirror-H, THREE.Matrix3 parity, and rejects bowties', () => {
  const keystone = [[0.08, 0.04], [0.92, 0.06], [0.98, 0.96], [0.02, 0.94]];
  const H = computeQuadHomography(UNIT_UV_QUAD, keystone, true);
  const invH = invertMat3(H);

  for (let i = 0; i < 4; i++) {
    const [su, sv] = UNIT_UV_QUAD[i];
    const mapped = applyHomography(H, su, sv);
    assert.ok(mapped);
    assert.ok(Math.abs(mapped[0] - keystone[i][0]) < 1e-9);
    assert.ok(Math.abs(mapped[1] - keystone[i][1]) < 1e-9);
    const back = applyHomography(invH, mapped[0], mapped[1]);
    assert.ok(back);
    assert.ok(Math.abs(back[0] - su) < 1e-9);
    assert.ok(Math.abs(back[1] - sv) < 1e-9);
  }

  // Verify THREE.Matrix3 column-major GLSL mat3 * vec3 parity
  const mat3 = new THREE.Matrix3().set(
    invH[0], invH[1], invH[2],
    invH[3], invH[4], invH[5],
    invH[6], invH[7], invH[8],
  );
  const samplePt = applyHomography(H, 0.35, 0.65);
  const v = new THREE.Vector3(samplePt[0], samplePt[1], 1).applyMatrix3(mat3);
  assert.ok(Math.abs(v.x / v.z - 0.35) < 1e-9);
  assert.ok(Math.abs(v.y / v.z - 0.65) < 1e-9);

  // Mirror-H quad: BL=[1,0], BR=[0,0], TR=[0,1], TL=[1,1]
  const mirrorH = [[1, 0], [0, 0], [0, 1], [1, 1]];
  assert.equal(validateConvexUvQuad(mirrorH).ok, true);
  const warp = composeReceiverWarp({ u0: 0, v0: 0, u1: 0.5, v1: 1 }, mirrorH);
  const local = applyHomography(warp.invHomography, 0.25, 0.4);
  assert.ok(Math.abs(local[0] - 0.75) < 1e-9);
  assert.ok(Math.abs(local[1] - 0.4) < 1e-9);
  assert.deepEqual(warp.cropRect, [0, 0, 0.5, 1]);

  // Bowtie (self-intersecting) rejected
  const bowtie = [[0, 0], [1, 1], [1, 0], [0, 1]];
  assert.equal(validateConvexUvQuad(bowtie).ok, false);
  assert.throws(() => computeQuadHomography(UNIT_UV_QUAD, bowtie, true));
});

test('mode-7 LED shader patcher patches cleanly, restores byte-identical shader, and throws on missing anchor', () => {
  const mat = makeLedShaderMaterial();
  const originalFrag = mat.fragmentShader;
  const warp = composeReceiverWarp({ u0: 0.25, v0: 0, u1: 0.75, v1: 1 }, [[1, 0], [0, 0], [0, 1], [1, 1]]);

  patchLedMaterialForAvMapping(mat, warp.invHomography, warp.cropRect);
  assert.equal(mat.userData._avPatched, true);
  assert.ok(mat.fragmentShader.includes('uniform mat3 uAvInvHomography;'));
  assert.ok(mat.fragmentShader.includes('uniform vec4 uAvCropRect;'));
  assert.ok(mat.uniforms.uAvInvHomography.value instanceof THREE.Matrix3);
  assert.deepEqual(mat.uniforms.uAvCropRect.value.toArray(), [0.25, 0, 0.5, 1]);

  unpatchLedMaterialForAvMapping(mat);
  assert.equal(mat.userData._avPatched, undefined);
  assert.equal(mat.fragmentShader, originalFrag);
  assert.equal(mat.uniforms.uAvInvHomography, undefined);
  assert.equal(mat.uniforms.uAvCropRect, undefined);

  // Also verify production-compacted GLSL (matching scripts/compact-shared-shaders.mjs)
  const compactedFrag = originalFrag
    .replace(/^[\t ]*\/\/[^\r\n]*\r?\n|[\t ]+\/\/[^\r\n]*/gm, '')
    .replace(/^[\t ]+/gm, '')
    .replace(/[\t ]*([(),;])[\t ]*/g, '$1');
  const compactedMat = makeLedShaderMaterial();
  compactedMat.fragmentShader = compactedFrag;
  patchLedMaterialForAvMapping(compactedMat, warp.invHomography, warp.cropRect);
  assert.equal(compactedMat.userData._avPatched, true);
  unpatchLedMaterialForAvMapping(compactedMat);
  assert.equal(compactedMat.fragmentShader, compactedFrag);

  // Missing anchor must throw loudly (never fail silently)
  const brokenMat = makeLedShaderMaterial();
  brokenMat.fragmentShader = 'void main() { gl_FragColor = vec4(1.0); }';
  assert.throws(() => patchLedMaterialForAvMapping(brokenMat, warp.invHomography, warp.cropRect), /missing uniform anchor/i);
});

test('AvVideoMappingController shares ONE texture across 3 surfaces, protects borrowed textures on WallPlayer.dispose, and blacks out immediately', () => {
  const mainMat = makeLedShaderMaterial();
  const wingLMat = makeLedShaderMaterial();
  const wingRMat = makeLedShaderMaterial();
  const fallbackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);

  const playerL = new WallPlayer('wing-l', fallbackTex);
  const playerR = new WallPlayer('wing-r', fallbackTex);
  playerL.bind(wingLMat);
  playerR.bind(wingRMat);

  let mainBorrowed = null;
  const mats = new Map([
    ['main-led', mainMat],
    ['wing-l', wingLMat],
    ['wing-r', wingRMat],
  ]);

  const controller = new AvVideoMappingController({
    getLedMaterialForWall: (id) => mats.get(id),
    setWallBorrowedTexture: (id, tex, isVideo) => {
      if (id === 'main-led') {
        mainBorrowed = tex;
        mainMat.uniforms.uCustomTex.value = tex ?? fallbackTex;
        mainMat.uniforms.uHasCustom.value = tex ? 1 : 0;
        mainMat.uniforms.uCustomTexDecode.value = isVideo ? 1 : 0;
      } else if (id === 'wing-l') {
        playerL.setBorrowedTexture(tex, isVideo);
      } else if (id === 'wing-r') {
        playerR.setBorrowedTexture(tex, isVideo);
      }
    },
  });

  const mapping = {
    id: 'A2000000-0000-4000-8000-000000000100',
    label: 'Tri-Surface Panoramic Split',
    receivers: [
      { id: 'A2000000-0000-4000-8000-000000000101', wallId: 'wing-l', crop: { u0: 0, v0: 0, u1: 1 / 3, v1: 1 } },
      { id: 'A2000000-0000-4000-8000-000000000102', wallId: 'main-led', crop: { u0: 1 / 3, v0: 0, u1: 2 / 3, v1: 1 } },
      {
        id: 'A2000000-0000-4000-8000-000000000103',
        wallId: 'wing-r',
        crop: { u0: 2 / 3, v0: 0, u1: 1, v1: 1 },
        corners: [[1, 0], [0, 0], [0, 1], [1, 1]], // Mirrored horizontally
      },
    ],
  };

  controller.sync([mapping]);

  const diag = controller.diagnostics();
  assert.equal(diag.length, 1);
  assert.deepEqual(diag[0].receiverWallIds, ['wing-l', 'main-led', 'wing-r']);

  // All 3 walls must share the EXACT SAME Texture instance & uuid
  assert.ok(mainBorrowed);
  assert.equal(mainMat.uniforms.uCustomTex.value.uuid, diag[0].sharedTextureUuid);
  assert.equal(wingLMat.uniforms.uCustomTex.value.uuid, diag[0].sharedTextureUuid);
  assert.equal(wingRMat.uniforms.uCustomTex.value.uuid, diag[0].sharedTextureUuid);
  assert.equal(playerL.isBorrowed(), true);
  assert.equal(playerR.isBorrowed(), true);

  // Borrowed WallPlayer stays in mode 7 and tracks master level
  playerL.setMaster(0.8, true);
  assert.equal(wingLMat.uniforms.uMode.value, LED_MODE_INDEX.custom);
  assert.equal(wingLMat.uniforms.uBrightness.value, 0.8);

  // Blackout drops ALL mapped walls immediately to uBrightness = 0
  controller.setMasterLevel(0);
  assert.equal(mainMat.uniforms.uBrightness.value, 0);
  assert.equal(wingLMat.uniforms.uBrightness.value, 0);
  assert.equal(wingRMat.uniforms.uBrightness.value, 0);
  assert.equal(controller.diagnostics()[0].blackedOut, true);

  // Disposing a secondary WallPlayer MUST NOT dispose the shared texture owned by controller
  let sharedDisposeCount = 0;
  const origDispose = mainBorrowed.dispose.bind(mainBorrowed);
  mainBorrowed.dispose = () => {
    sharedDisposeCount++;
    origDispose();
  };
  playerL.dispose();
  assert.equal(sharedDisposeCount, 0, 'WallPlayer.dispose must never dispose borrowed shared texture');

  // Disposing controller unpatches shaders and disposes shared texture cleanly
  controller.dispose();
  assert.equal(sharedDisposeCount, 1);
  assert.equal(mainMat.fragmentShader, LED_WALL_FRAG);
  assert.equal(wingRMat.fragmentShader, LED_WALL_FRAG);
  assert.equal(mainBorrowed, null);
  assert.equal(playerR.isBorrowed(), false);
  playerR.dispose();
});

test('soft-edge blend gain and Canvas2D mapped output preview blackout cleanly', () => {
  assert.equal(evaluateBlendEdgeGain(0, 0.5, { left: 0.2, gamma: 2.2 }), 0);
  assert.equal(evaluateBlendEdgeGain(0.5, 0.5, { left: 0.2, right: 0.2, gamma: 2.2 }), 1);
  const mid = evaluateBlendEdgeGain(0.1, 0.5, { left: 0.2, gamma: 2.2 });
  assert.ok(mid > 0.5 && mid < 0.9, `expected gamma-lifted midpoint, got ${mid}`);

  // Mock 2D context verifies immediate pure black fill + early return on blackout
  const calls = [];
  const mockCtx = {
    fillStyle: '',
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    fillRect: (x, y, w, h) => calls.push(['fillRect', mockCtx.fillStyle, x, y, w, h]),
    drawImage: () => calls.push('drawImage'),
  };
  renderMappedProjectorOutput(mockCtx, 1280, 720, { source: null, masterLevel: 0, showGrid: true });
  assert.deepEqual(calls, ['save', ['fillRect', '#000000', 0, 0, 1280, 720], 'restore']);
});

test('AvProjectorOverlay3D builds planning geometry with zero exportRole/lights and disposes cleanly', () => {
  const rig = structuredClone(BASE_RIG);
  const mainWall = planWalls(rig).find((w) => w.wall.id === 'main-led')?.frame;
  const y = mainWall.y;
  const stage = {
    walls: [],
    screenEvents: [],
    av: {
      projectors: [
        {
          id: 'A2000000-0000-4000-8000-000000000201',
          label: 'P1',
          position: { x: -2, y, z: mainWall.z + 9 },
          yaw: 180,
          pitch: 0,
          throwRatio: 1.5,
          aspectRatio: 16 / 9,
          targetWallId: 'main-led',
        },
        {
          id: 'A2000000-0000-4000-8000-000000000202',
          label: 'P2',
          position: { x: 2, y, z: mainWall.z + 9 },
          yaw: 180,
          pitch: 0,
          throwRatio: 1.5,
          aspectRatio: 16 / 9,
          targetWallId: 'main-led',
        },
      ],
    },
  };

  const overlay = new AvProjectorOverlay3D();
  assert.equal(overlay.group.name, AV_PROJECTOR_OVERLAY_GROUP_NAME);
  const snap = overlay.update(rig, stage, true);
  assert.equal(snap.projectorCount, 2);
  assert.equal(snap.overlapCount, 1);
  assert.equal(overlay.group.visible, true);

  let meshCount = 0;
  let lineCount = 0;
  let lightCount = 0;
  overlay.group.traverse((obj) => {
    assert.equal(obj.userData.exportRole, undefined, 'projector overlay must never enter GLB export');
    if (obj.isMesh) meshCount++;
    if (obj.isLineSegments) lineCount++;
    if (obj.isLight) lightCount++;
  });
  assert.ok(meshCount >= 4, 'projector bodies, footprints, and overlap mesh present');
  assert.ok(lineCount >= 1, 'frustum wireframes present');
  assert.equal(lightCount, 0, 'projector overlay must add zero lights');

  overlay.dispose();
  assert.equal(overlay.group.children.length, 0);
});

test('dangling-wall warnings and show-v30 projector + multi-surface mapping round-trip', async () => {
  const rig = structuredClone(BASE_RIG);
  const stage = {
    ...ensureNativeStage(rig),
    walls: [
      { id: 'wing-l', label: 'SL Wing', x: -7, y: 2, z: -2, width: 3, height: 3, yaw: 18 },
      { id: 'wing-r', label: 'SR Wing', x: 7, y: 2, z: -2, width: 3, height: 3, yaw: -18 },
    ],
    screenEvents: [],
    av: {
      projectors: [
        {
          id: 'A2000000-0000-4000-8000-000000000301',
          label: 'FOH Blend L',
          position: { x: -2, y: 5, z: 10 },
          yaw: 180,
          pitch: -5,
          throwRatio: 1.5,
          aspectRatio: 16 / 9,
          targetWallId: 'deleted-wall',
          mappingId: 'A2000000-0000-4000-8000-000000000310',
          blendEdge: { right: 0.2, gamma: 2.2 },
          outputCorners: [[0.04, 0.02], [0.96, 0.02], [1, 1], [0, 1]],
        },
      ],
      videoMappings: [
        {
          id: 'A2000000-0000-4000-8000-000000000310',
          label: 'Main Split',
          source: { mediaName: 'intro-loop.mp4' },
          receivers: [
            { id: 'A2000000-0000-4000-8000-000000000311', wallId: 'main-led', crop: { u0: 0, v0: 0, u1: 0.5, v1: 1 } },
            { id: 'A2000000-0000-4000-8000-000000000312', wallId: 'wing-r', crop: { u0: 0.5, v0: 0, u1: 1, v1: 1 }, corners: [[1, 0], [0, 0], [0, 1], [1, 1]] },
          ],
        },
      ],
    },
  };

  const warnings = collectAvDanglingRefWarnings(stage);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].kind, 'projector-target-wall');
  assert.equal(warnings[0].missingWallId, 'deleted-wall');

  const show = await makeShowFileAsync(
    rig, [], INITIAL_SHOW_STATE, null, undefined, { durationMs: 10000, events: [] }, undefined, stage,
  );
  assert.equal(show.version, 30);
  const parsed = await parseShowFileAsync(JSON.stringify(show));
  assert.equal(parsed.stage?.av?.projectors?.length, 1);
  assert.equal(parsed.stage?.av?.projectors?.[0].blendEdge?.gamma, 2.2);
  assert.deepEqual(parsed.stage?.av?.projectors?.[0].outputCorners, [[0.04, 0.02], [0.96, 0.02], [1, 1], [0, 1]]);
  assert.equal(parsed.stage?.av?.videoMappings?.[0].receivers.length, 2);
  assert.deepEqual(parsed.stage?.av?.videoMappings?.[0].receivers[1].corners, [[1, 0], [0, 0], [0, 1], [1, 1]]);

  // M1 regression: deleting a cue-targeted mapping strips its screenEvents and clears projector.mappingId
  const stageWithCue = {
    ...stage,
    screenEvents: [
      { id: 'cue-1', atMs: 1000, target: 'A2000000-0000-4000-8000-000000000310', kind: 'none', name: '', playing: false },
      { id: 'cue-2', atMs: 2000, target: 'wing-l', kind: 'none', name: '', playing: false },
    ],
  };
  const { nextStage, removedCueCount } = removeAvVideoMappingFromStage(stageWithCue, 'A2000000-0000-4000-8000-000000000310');
  assert.equal(removedCueCount, 1);
  assert.equal(nextStage.screenEvents.length, 1);
  assert.equal(nextStage.screenEvents[0].target, 'wing-l');
  assert.equal(nextStage.av?.projectors?.[0].mappingId, undefined);
  assert.equal(nextStage.av?.videoMappings, undefined);
  const cleanedShow = await makeShowFileAsync(
    rig, [], INITIAL_SHOW_STATE, null, undefined, { durationMs: 10000, events: [] }, undefined, nextStage,
  );
  const cleanedParsed = await parseShowFileAsync(JSON.stringify(cleanedShow));
  assert.equal(cleanedParsed.stage?.screenEvents.length, 1);
});

test('Sprint 62 QA regressions: offline overlay suspend/resume, wall-normal lift, image failure fallback, and live stream rebind', () => {
  // 1. Offline suspend hides projector overlay and restores cleanly (M2 + Low 6)
  const rig = structuredClone(BASE_RIG);
  const mainWall = planWalls(rig).find((w) => w.wall.id === 'main-led').frame;
  const scene = new THREE.Scene();
  const mainMat = makeLedShaderMaterial();
  const host = new AvRuntimeHost(scene, {
    getLedMaterialForWall: (id) => (id === 'main-led' ? mainMat : undefined),
    setWallBorrowedTexture: () => {},
  });
  const stage = {
    ...ensureNativeStage(rig),
    av: {
      projectors: [
        {
          id: 'A2000000-0000-4000-8000-000000000401',
          label: 'P1',
          position: { x: mainWall.x - 1.5, y: mainWall.y, z: mainWall.z + 9 },
          yaw: 180,
          pitch: 0,
          throwRatio: 1.5,
          aspectRatio: 16 / 9,
          targetWallId: 'main-led',
        },
        {
          id: 'A2000000-0000-4000-8000-000000000402',
          label: 'P2',
          position: { x: mainWall.x + 1.5, y: mainWall.y, z: mainWall.z + 9 },
          yaw: 180,
          pitch: 0,
          throwRatio: 1.5,
          aspectRatio: 16 / 9,
          targetWallId: 'main-led',
        },
      ],
    },
  };
  host.sync(rig, stage, true);
  assert.equal(host.getOverlayGroup().visible, true);

  // Verify wall-normal lift (Low 4): footprint sits at mainWall.z + 0.012, overlap at mainWall.z + 0.024
  const fpMesh = host.getOverlayGroup().children.find((c) => c.name === 'Projector footprints');
  const ovMesh = host.getOverlayGroup().children.find((c) => c.name === 'Projector blend overlaps');
  assert.ok(fpMesh && ovMesh);
  assert.ok(Math.abs(fpMesh.geometry.getAttribute('position').getZ(0) - (mainWall.z + 0.012)) < 1e-5);
  assert.ok(Math.abs(ovMesh.geometry.getAttribute('position').getZ(0) - (mainWall.z + 0.024)) < 1e-5);

  const wasVis = host.beginOfflineSuspend();
  assert.deepEqual(wasVis, { proj: true, frustum: false });
  assert.equal(host.getOverlayGroup().visible, false);
  host.endOfflineSuspend(wasVis);
  assert.equal(host.getOverlayGroup().visible, true);

  // Pitch Viewer / XR gate keeps overlay hidden
  host.sync(rig, stage, false);
  assert.equal(host.getOverlayGroup().visible, false);
  host.dispose();

  // 2. Image load failure replaces texture with dark/missing fallback and reports error (Low 2)
  const origImage = globalThis.Image;
  const createdImages = [];
  class FakeImage {
    constructor() {
      this.crossOrigin = '';
      this.onload = null;
      this.onerror = null;
      createdImages.push(this);
    }
    set src(val) {
      this._src = val;
    }
  }
  globalThis.Image = FakeImage;
  try {
    const imgErrors = [];
    const wallMat = makeLedShaderMaterial();
    let lastTex = null;
    const ctrl = new AvVideoMappingController({
      getLedMaterialForWall: (id) => (id === 'main-led' ? wallMat : undefined),
      setWallBorrowedTexture: (_id, tex) => { lastTex = tex; },
      resolveMediaByName: () => ({ kind: 'image', url: 'blob:broken-image' }),
      onError: (msg) => imgErrors.push(msg),
    });
    ctrl.sync([{
      id: 'A2000000-0000-4000-8000-000000000410',
      label: 'Broken Image Mapping',
      source: { mediaName: 'broken.png' },
      receivers: [{ id: 'A2000000-0000-4000-8000-000000000411', wallId: 'main-led' }],
    }]);
    const initialTex = lastTex;
    assert.equal(createdImages.length, 1);
    createdImages[0].onerror();
    assert.equal(imgErrors.length, 1);
    assert.notEqual(lastTex, initialTex, 'failed image must swap out initial placeholder texture');
    assert.equal(ctrl.diagnostics()[0].sourceKind, 'missing');
    ctrl.dispose();
  } finally {
    globalThis.Image = origImage;
  }

  // 3. Rebinding live stream B onto an already-live mapping swaps texture cleanly (Low 1)
  const origDoc = globalThis.document;
  const fakeVideos = [];
  globalThis.document = {
    createElement: (tag) => {
      if (tag === 'video') {
        const v = { muted: false, playsInline: false, paused: true, currentTime: 0, readyState: 2, srcObject: null, play: () => { v.paused = false; return Promise.resolve(); }, pause: () => { v.paused = true; } };
        fakeVideos.push(v);
        return v;
      }
      return { width: 64, height: 64, getContext: () => ({ fillRect() {}, strokeRect() {}, fillText() {}, beginPath() {}, closePath() {}, arc() {}, fill() {}, save() {}, restore() {}, moveTo() {}, lineTo() {}, stroke() {}, createLinearGradient: () => ({ addColorStop() {} }), measureText: () => ({ width: 10 }) }) };
    },
  };
  try {
    const wallMat = makeLedShaderMaterial();
    let currentTex = null;
    const ctrl = new AvVideoMappingController({
      getLedMaterialForWall: (id) => (id === 'main-led' ? wallMat : undefined),
      setWallBorrowedTexture: (_id, tex) => { currentTex = tex; },
    });
    const mId = 'A2000000-0000-4000-8000-000000000420';
    ctrl.sync([{
      id: mId,
      label: 'Live Slot',
      receivers: [{ id: 'A2000000-0000-4000-8000-000000000421', wallId: 'main-led' }],
    }]);
    ctrl.bindLiveStream(mId, { id: 'stream-a' });
    const texA = currentTex;
    assert.equal(ctrl.diagnostics()[0].sourceKind, 'live');
    ctrl.bindLiveStream(mId, { id: 'stream-b' });
    const texB = currentTex;
    assert.notEqual(texB.uuid, texA.uuid, 'rebinding live stream B must install fresh VideoTexture');
    assert.equal(ctrl.diagnostics()[0].sharedTextureUuid, texB.uuid);
    ctrl.dispose();
  } finally {
    globalThis.document = origDoc;
  }

  // 4. Schema-parity bounds check in validateStageAvSchema (throwRatio 0.3..6, lensShift -0.6..0.6, lumens 500..100000, gamma 1..3)
  const validProj = {
    id: 'A2000000-0000-4000-8000-000000000499',
    label: 'Bounds Check',
    position: { x: 0, y: 4, z: 10 },
    yaw: 180,
    pitch: 0,
    throwRatio: 0.3,
    aspectRatio: 16 / 9,
    lensShiftH: -0.6,
    lensShiftV: 0.6,
    lumens: 500,
    blendEdge: { left: 0.2, gamma: 3 },
  };
  const fail = (path, reason) => { throw new Error(`${path}: ${reason}`); };
  validateStageAvSchema({ walls: [], av: { projectors: [validProj] } }, fail);
  assert.throws(() => validateStageAvSchema({ walls: [], av: { projectors: [{ ...validProj, throwRatio: 0.25 }] } }, fail), /throwRatio/);
  assert.throws(() => validateStageAvSchema({ walls: [], av: { projectors: [{ ...validProj, throwRatio: 7 }] } }, fail), /throwRatio/);
  assert.throws(() => validateStageAvSchema({ walls: [], av: { projectors: [{ ...validProj, lensShiftH: 0.8 }] } }, fail), /lensShiftH/);
  assert.throws(() => validateStageAvSchema({ walls: [], av: { projectors: [{ ...validProj, lumens: 100 }] } }, fail), /lumens/);
  assert.throws(() => validateStageAvSchema({ walls: [], av: { projectors: [{ ...validProj, blendEdge: { left: 0.2, gamma: 3.5 } }] } }, fail), /gamma/);
});

test('Wave N review regressions: offline export cue schedule (H1), anchored transport no-rewind (H2), and mid-load sync retention (M1)', () => {
  const origDoc = globalThis.document;
  const origImage = globalThis.Image;
  const fakeVideos = [];
  const createdImages = [];

  globalThis.document = {
    createElement: (tag) => {
      if (tag === 'video') {
        const v = {
          muted: false, loop: false, playsInline: false, preload: '', src: '',
          paused: true, currentTime: 0, duration: 120, readyState: 0,
          onloadedmetadata: null, onerror: null,
          play: () => { v.paused = false; return Promise.resolve(); },
          pause: () => { v.paused = true; },
          removeAttribute: () => { v.src = ''; },
          load: () => {},
        };
        fakeVideos.push(v);
        return v;
      }
      return { width: 64, height: 64, getContext: () => ({ fillRect() {}, strokeRect() {}, fillText() {}, beginPath() {}, closePath() {}, arc() {}, fill() {}, save() {}, restore() {}, moveTo() {}, lineTo() {}, stroke() {}, createLinearGradient: () => ({ addColorStop() {} }), measureText: () => ({ width: 10 }) }) };
    },
  };
  globalThis.Image = class FakeImage {
    constructor() { this.crossOrigin = ''; this.src = ''; this.onload = null; this.onerror = null; createdImages.push(this); }
  };

  try {
    const mainMat = makeLedShaderMaterial();
    const wingMat = makeLedShaderMaterial();
    const borrowed = new Map();
    const scene = new THREE.Scene();
    const mA = 'A2000000-0000-4000-8000-000000000501';
    const mB = 'A2000000-0000-4000-8000-000000000502';
    const stage = {
      walls: [],
      screenEvents: [
        { atMs: 0, target: mA, kind: 'video', name: 'clip-a.mp4', playing: true, offsetSeconds: 0 },
        { atMs: 8000, target: mA, kind: 'video', name: 'clip-a.mp4', playing: false, offsetSeconds: 8 },
        { atMs: 12000, target: mA, kind: 'video', name: 'clip-a.mp4', playing: true, offsetSeconds: 8 },
        { atMs: 10000, target: mB, kind: 'video', name: 'clip-b.mp4', playing: true, offsetSeconds: 0 },
      ],
      av: {
        videoMappings: [
          { id: mA, label: 'Map A', source: { mediaName: 'clip-a.mp4' }, receivers: [{ id: 'A2000000-0000-4000-8000-000000000511', wallId: 'main-led' }] },
          { id: mB, label: 'Map B', source: { mediaName: 'clip-b.mp4' }, receivers: [{ id: 'A2000000-0000-4000-8000-000000000512', wallId: 'wing-l' }] },
        ],
      },
    };

    const host = new AvRuntimeHost(scene, {
      getLedMaterialForWall: (id) => (id === 'main-led' ? mainMat : id === 'wing-l' ? wingMat : undefined),
      setWallBorrowedTexture: (id, tex) => { borrowed.set(id, tex); },
      resolveMediaByName: (name) => ({ kind: 'video', url: `blob:${name}` }),
    });
    host.sync(BASE_RIG, stage, true);

    // Opus H1: Even when the desk is stopped (playing: false), offline export evaluates stage.screenEvents at showMs!
    host.syncSecondaryStates({ [mA]: { kind: 'video', name: 'clip-a.mp4', playing: false, offsetSeconds: 0 } });
    const at5 = host.getOfflineExportVideos(5);
    assert.equal(at5.length, 2);
    assert.equal(at5[0].targetSeconds, 5, 'mA playing at 5 s from cue at 0 s');
    assert.equal(at5[1].targetSeconds, 0, 'mB held at 0 s before its first cue at 10 s');

    const at10 = host.getOfflineExportVideos(10);
    assert.equal(at10[0].targetSeconds, 8, 'mA frozen at 8 s during pause cue (8..12 s)');
    assert.equal(at10[1].targetSeconds, 0, 'mB starts at 0 s at its 10 s cue');

    const at15 = host.getOfflineExportVideos(15);
    assert.equal(at15[0].targetSeconds, 11, 'mA resumed at 12 s from 8 s -> 11 s at 15 s');
    assert.equal(at15[1].targetSeconds, 5, 'mB playing from 10 s -> 5 s at 15 s');

    // Opus H2: Anchored transport advances with elapsed wall clock and never rewinds on sync/camera-tool toggle!
    const vidA = fakeVideos[0];
    vidA.readyState = 2;
    const anchorMs = performance.now() - 60_000;
    host.syncSecondaryStates({ [mA]: { kind: 'video', name: 'clip-a.mp4', playing: true, offsetSeconds: 0 } }, anchorMs);
    assert.ok(vidA.currentTime >= 59.5 && vidA.currentTime <= 61.5, `expected ~60 s anchored playback, got ${vidA.currentTime}`);
    const beforeSyncTime = vidA.currentTime;
    host.sync(BASE_RIG, stage, true);
    host.syncCameraTools([], true, null, true);
    assert.ok(vidA.currentTime >= beforeSyncTime - 0.1, `sync/camera tools must never rewind playing video (${vidA.currentTime} < ${beforeSyncTime})`);

    // Opus M1: A second sync while an image is still loading must NOT drop its onload callback!
    const imgCtrl = new AvVideoMappingController({
      getLedMaterialForWall: (id) => (id === 'main-led' ? mainMat : undefined),
      setWallBorrowedTexture: (id, tex) => { borrowed.set(id, tex); },
      resolveMediaByName: () => ({ kind: 'image', url: 'blob:slow-still.png' }),
    });
    const mImg = {
      id: 'A2000000-0000-4000-8000-000000000599',
      label: 'Slow Image',
      source: { mediaName: 'slow-still.png' },
      receivers: [{ id: 'A2000000-0000-4000-8000-000000000598', wallId: 'main-led', crop: { u0: 0, v0: 0, u1: 1, v1: 1 } }],
    };
    imgCtrl.sync([mImg]);
    const placeholderTex = borrowed.get('main-led');
    // Edit crop & re-sync BEFORE onload fires
    imgCtrl.sync([{
      ...mImg,
      receivers: [{ id: 'A2000000-0000-4000-8000-000000000598', wallId: 'main-led', crop: { u0: 0, v0: 0, u1: 0.5, v1: 1 } }],
    }]);
    assert.equal(createdImages.length, 1);
    createdImages[0].onload();
    const loadedTex = borrowed.get('main-led');
    assert.notEqual(loadedTex, placeholderTex, 'in-flight image onload must still attach loaded texture after concurrent sync');
    assert.equal(imgCtrl.getPreviewSource(mImg.id), createdImages[0]);

    imgCtrl.dispose();
    host.dispose();
  } finally {
    globalThis.document = origDoc;
    globalThis.Image = origImage;
  }
});

test('V2: cued mapped video holds at zero before its first cue, on load and on every backward seek, matching offline export', () => {
  const origDoc = globalThis.document;
  const videos = [];
  globalThis.document = {
    createElement: (tag) => {
      if (tag !== 'video') {
        return { width: 64, height: 64, getContext: () => new Proxy({}, { get: (o, k) => o[k] ?? (() => ({ addColorStop() {}, width: 10 })) }) };
      }
      const v = {
        paused: true, currentTime: 0, duration: 120, readyState: 0, onloadedmetadata: null, onerror: null,
        play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; },
        removeAttribute() {}, load() {},
      };
      videos.push(v);
      return v;
    },
  };
  const material = makeLedShaderMaterial();
  const idCued = 'A2000000-0000-4000-8000-000000000701';
  const idLoose = 'A2000000-0000-4000-8000-000000000702';
  const idGone = 'A2000000-0000-4000-8000-000000000703';
  const mapping = (id, wall) => ({ id, label: id, source: { mediaName: `${id}.mp4` }, receivers: [{ id: `${id}-r`, wallId: wall }] });
  const stage = {
    walls: [],
    screenEvents: [
      { atMs: 10000, target: idCued, kind: 'video', name: 'cued.mp4', playing: true, offsetSeconds: 0 },
      { atMs: 20000, target: idCued, kind: 'video', name: 'cued.mp4', playing: false, offsetSeconds: 10 },
      { atMs: 30000, target: idGone, kind: 'video', name: 'gone.mp4', playing: true, offsetSeconds: 0 },
    ],
    av: { videoMappings: [mapping(idCued, 'w1'), mapping(idLoose, 'w2'), mapping(idGone, 'w3')] },
  };
  const host = new AvRuntimeHost(new THREE.Scene(), {
    getLedMaterialForWall: () => material,
    setWallBorrowedTexture() {},
    resolveMediaByName: (name) => ({ kind: 'video', url: `blob:${name}` }),
  });
  try {
    host.sync(BASE_RIG, stage, true);
    const [cued, loose, gone] = videos;
    const seek = (ms, s = stage) => host.syncSecondaryStates(
      secondaryScreensAt(s, ms, true, (_, name) => `blob:${name}`));
    const loaded = (v) => { v.readyState = 2; v.onloadedmetadata?.(); };
    // Initial load: nothing may play before the first cue, but an uncued mapping keeps looping.
    seek(0);
    videos.forEach(loaded);
    assert.deepEqual([cued.paused, gone.paused, loose.paused], [true, true, false]);
    seek(15000);
    assert.ok(!cued.paused && Math.abs(cued.currentTime - 5) < 0.2);
    seek(25000);
    assert.ok(cued.paused && Math.abs(cued.currentTime - 10) < 0.2);
    // Backward seek before the first cue: paused at zero, same as offline export.
    seek(5000);
    assert.deepEqual([cued.paused, cued.currentTime], [true, 0]);
    assert.equal(host.getOfflineExportVideos(5).find((e) => e.video === cued).targetSeconds, 0);
    assert.equal(loose.paused, false, 'uncued looping video is untouched by seeks');
    // Forward resume plays again from the cue offset.
    seek(12000);
    assert.ok(!cued.paused && Math.abs(cued.currentTime - 2) < 0.2);
    // A removed mapping drops its cached transport and cue, and cannot be revived by a later sync.
    const next = { ...stage, screenEvents: stage.screenEvents.filter((e) => e.target !== idGone),
      av: { videoMappings: [mapping(idCued, 'w1'), mapping(idLoose, 'w2')] } };
    host.sync(BASE_RIG, next, true);
    assert.equal(host.transportStates.has(idGone), false);
    seek(5000, next);
    assert.deepEqual([cued.paused, cued.currentTime], [true, 0]);
  } finally {
    host.dispose();
    material.dispose();
    globalThis.document = origDoc;
  }
});

function countingCanvas({ failDrawAt = 0 } = {}) {
  const log = { draws: 0, depth: 0, maxDepth: 0, fills: [], alphaAtDraw: [], clipsAtFill: 0 };
  let alpha = 1;
  const stack = [];
  const ctx = new Proxy({
    save() { stack.push(alpha); log.depth++; log.maxDepth = Math.max(log.maxDepth, log.depth); },
    restore() { alpha = stack.pop() ?? alpha; log.depth--; },
    drawImage() { log.draws++; log.alphaAtDraw.push(alpha); if (failDrawAt && log.draws === failDrawAt) throw new Error('InvalidStateError'); },
    fillRect(x, y, w, h) { log.fills.push([x, y, w, h, alpha, stack.length]); },
    createLinearGradient: () => ({ addColorStop() {} }),
    set globalAlpha(v) { alpha = v; }, get globalAlpha() { return alpha; },
  }, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => { o[k] = v; return true; } });
  return { ctx, log };
}
const WARPED = [[0.05, 0.02], [0.95, 0.06], [0.9, 0.97], [0.1, 0.93]];

test('V3: a failing warped draw unwinds every nested save, paints a clean full-canvas black fallback and the next frame renders', () => {
  const projector = { id: 'p', label: 'P', outputCorners: WARPED };
  for (const failDrawAt of [1, 37, 128]) {
    const { ctx, log } = countingCanvas({ failDrawAt });
    for (let frame = 0; frame < 5; frame++) {
      try {
        renderMappedProjectorOutput(ctx, 1280, 720, { masterLevel: 1, projector, source: { width: 1280, height: 720 } });
        assert.ok(frame > 0, 'only the injected first frame fails');
      } catch (error) {
        assert.equal(error.message, 'InvalidStateError');
        assert.equal(frame, 0);
        const last = log.fills.at(-1);
        assert.deepEqual(last.slice(0, 4), [0, 0, 1280, 720], 'black fallback covers the full canvas');
        assert.equal(last[4], 1, 'fallback is not inherited from a clipped/translucent triangle scope');
        assert.equal(last[5], 1, 'fallback paints only inside the outer scope');
      }
      assert.equal(log.depth, 0, `unbalanced save/restore on frame ${frame}`);
    }
  }
});

test('V3: a failing identity blit and a failing source size lookup also leave depth at zero', () => {
  const { ctx, log } = countingCanvas({ failDrawAt: 1 });
  assert.throws(() => renderMappedProjectorOutput(ctx, 640, 360, { masterLevel: 0.5, source: { width: 640, height: 360 } }), /InvalidStateError/);
  assert.equal(log.depth, 0);
  const bad = { id: 'p', label: 'P', outputCorners: [[0, 0], [1, 0], [0.5, 0.5], [0, 1]] };
  assert.throws(() => renderMappedProjectorOutput(ctx, 640, 360, { masterLevel: 1, projector: bad, source: { width: 8, height: 8 } }));
  assert.equal(log.depth, 0);
});

test('V4: an identity projection takes one scaled source blit per frame (was 128), keeping master, grid, edge blend and blackout', () => {
  const frames = 60;
  const run = (options) => {
    const { ctx, log } = countingCanvas();
    for (let i = 0; i < frames; i++) renderMappedProjectorOutput(ctx, 1280, 720, { source: { width: 1280, height: 720 }, ...options });
    return log;
  };
  const identity = run({ masterLevel: 1 });
  assert.equal(identity.draws, frames);
  assert.equal(identity.depth, 0);
  const dim = run({ masterLevel: 0.4 });
  assert.equal(dim.draws, frames);
  assert.ok(dim.alphaAtDraw.every((a) => Math.abs(a - 0.4) < 1e-9), 'master level applied to the single blit');
  assert.equal(run({ masterLevel: 0 }).draws, 0, 'blackout draws no source');
  const blend = run({ masterLevel: 1, showGrid: true, projector: { id: 'p', label: 'P', blendEdge: { left: 0.2, gamma: 2.2 } } });
  assert.equal(blend.draws, frames);
  assert.ok(blend.fills.length > frames, 'edge-blend gradient still painted');
  const warped = run({ masterLevel: 1, projector: { id: 'p', label: 'P', outputCorners: WARPED } });
  assert.equal(warped.draws / frames, 128, 'a real keystone still uses the full triangle mesh, from cached coefficients');
});

test('V4: warped output is identical across frames and the static preview gate redraws only on change', () => {
  const projector = { id: 'p', label: 'P', outputCorners: WARPED };
  const a = countingCanvas();
  const b = countingCanvas();
  const options = { masterLevel: 1, projector, source: { width: 800, height: 450 } };
  renderMappedProjectorOutput(a.ctx, 1280, 720, options);
  renderMappedProjectorOutput(b.ctx, 1280, 720, options);
  assert.equal(a.log.draws, b.log.draws);
  const gate = createPreviewRedrawGate();
  const card = {};
  assert.equal(gate(true, card, 1280, 720, 1, true), true, 'first frame draws');
  for (let i = 0; i < 59; i++) assert.equal(gate(true, card, 1280, 720, 1, true), false, 'unchanged static card is not redrawn');
  assert.equal(gate(true, card, 1280, 720, 0, true), true, 'blackout lands on the next frame');
  assert.equal(gate(true, card, 1280, 720, 0, true), false);
  assert.equal(gate(true, card, 1920, 1080, 0, true), true, 'resize redraws');
  assert.equal(gate(false, card, 1920, 1080, 0, true), true, 'a moving source always redraws');
  assert.equal(gate(false, card, 1920, 1080, 0, true), true);
  assert.equal(gate(true, card, 1920, 1080, 0, true), true, 'returning to static redraws once');
});
