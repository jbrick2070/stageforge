import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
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

const {
  MAX_TOTAL_USER_GLB_TRIANGLES,
  MAX_USER_GLB_BYTES,
  MAX_USER_GLB_MATERIALS,
  MAX_USER_GLB_TEXTURE_DIM,
  MAX_USER_GLB_TRIANGLES,
} = await compiler.ssrLoadModule('/src/data/userGlbConstants.ts');
const {
  XR_SHOW_MAX_CALLS_PER_VIEW,
  XR_SHOW_MAX_STEREO_CALLS,
  XR_SHOW_MAX_STEREO_TRIS,
  XR_SHOW_MAX_TRIS_PER_VIEW,
} = await compiler.ssrLoadModule('/src/data/concertOptics.ts');
const { validateUserGlb } = await compiler.ssrLoadModule('/src/data/userGlb.ts');
const { UserModelManager } = await compiler.ssrLoadModule('/src/engine/userModels.ts');
const { createStageModel } = await compiler.ssrLoadModule('/src/data/stageModels.ts');
const { sha256 } = await compiler.ssrLoadModule('/src/data/bundleAssets.ts');
const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { admitXrCustomModels } = await compiler.ssrLoadModule('/src/xr/xrAssetAdmission.ts');
const {
  evaluateQuestAssetProfile,
  getQuestAssetTier,
  QUEST_ASSET_TIERS,
  QUEST_SCENE_BUDGET,
  sumCustomModelsSceneTotals,
} = await compiler.ssrLoadModule('/src/data/userGlbQuestProfile.ts');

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
  out.fill(0x20, 20 + rawJson.byteLength, 20 + jsonLen);
  if (hasBin) {
    const off = 20 + jsonLen;
    view.setUint32(off, binLen, true);
    view.setUint32(off + 4, 0x004e4942, true);
    out.set(bin, off + 8);
  }
  return out;
}

/** Build a synthetic WebP VP8X header buffer of exact declared dimensions (1..16384). */
function makeWebpHeader(width, height) {
  const buf = new Uint8Array(30);
  buf.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  const view = new DataView(buf.buffer);
  view.setUint32(4, 22, true);
  buf.set([0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58], 8); // "WEBPVP8X"
  view.setUint32(16, 10, true);
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  buf[24] = wMinus1 & 0xff;
  buf[25] = (wMinus1 >> 8) & 0xff;
  buf[26] = (wMinus1 >> 16) & 0xff;
  buf[27] = hMinus1 & 0xff;
  buf[28] = (hMinus1 >> 8) & 0xff;
  buf[29] = (hMinus1 >> 16) & 0xff;
  return buf;
}

/** Build a synthetic PNG header buffer of exact declared dimensions (sufficient for inspectImageHeader). */
function makePngHeader(width, height) {
  const buf = new Uint8Array(32);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(buf.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return buf;
}

/** Build a valid GLB with `triangleCount` indexed triangles and optional texture / doc mutator. */
function makeTriangleCountGlb(triangleCount, { textureDim = 0, mutate } = {}) {
  const positions = new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0, 1, 0.5]);
  const posBytes = new Uint8Array(positions.buffer);
  const indexCount = Math.max(3, triangleCount * 3);
  const indices = new Uint16Array(indexCount);
  for (let i = 0; i < indexCount; i++) indices[i] = i % 3;
  const idxBytes = new Uint8Array(indices.buffer);
  const pad4 = n => (4 - (n % 4)) % 4;
  const idxOff = posBytes.byteLength;
  const imgBytes = textureDim > 0 ? makePngHeader(textureDim, textureDim) : new Uint8Array(0);
  const imgOff = idxOff + idxBytes.byteLength + pad4(idxBytes.byteLength);
  const bin = new Uint8Array(imgOff + imgBytes.byteLength);
  bin.set(posBytes, 0);
  bin.set(idxBytes, idxOff);
  if (imgBytes.byteLength > 0) bin.set(imgBytes, imgOff);

  const doc = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{
      name: 'PropMesh',
      primitives: [{
        attributes: { POSITION: 0 },
        indices: 1,
        ...(textureDim > 0 ? { material: 0 } : {}),
        mode: 4,
      }],
    }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
      { bufferView: 1, componentType: 5123, count: indexCount, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
      { buffer: 0, byteOffset: idxOff, byteLength: idxBytes.byteLength },
    ],
    buffers: [{ byteLength: bin.byteLength }],
  };

  if (textureDim > 0) {
    doc.bufferViews.push({ buffer: 0, byteOffset: imgOff, byteLength: imgBytes.byteLength });
    doc.images = [{ bufferView: 2, mimeType: 'image/png' }];
    doc.textures = [{ source: 0 }];
    doc.materials = [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }];
  }

  if (mutate) mutate(doc, bin);
  return packGlb(doc, bin);
}

/** Load bytes through the real UserModelManager + applyXrAdmission('xr-show') to read calibrated per-view calls & tris. */
async function measureRealRuntimeXrCost(glbBytes, stats) {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const digest = await sha256(glbBytes);
  const model = createStageModel({ name: 'ParityCheck', assetSha256: digest, bounds: stats.bounds });
  const manager = new UserModelManager();
  try {
    manager.setDeferMountForXrAdmission(true);
    manager.sync(rig, [model], (d) => (d === digest ? glbBytes : undefined));
    const settled = await manager.waitForModelsSettled();
    assert.equal(settled.failed, 0);
    const decision = manager.applyXrAdmission('xr-show', { calls: 0, triangles: 0 });
    assert.equal(decision.admittedIds.has(model.id), true);
    return {
      drawCalls: decision.projectedCalls,
      renderedTriangles: decision.projectedTriangles,
    };
  } finally {
    manager.dispose();
  }
}

test('Quest tiers fit inside desktop hard caps, match XR_SHOW_MAX_* ceilings, keep XR loader lazy, and match docs/assets.md', async () => {
  assert.equal(QUEST_ASSET_TIERS.length, 3);
  assert.deepEqual(
    QUEST_ASSET_TIERS.map(t => ({
      id: t.id,
      min: t.recommendedMinTriangles,
      maxTris: t.maxTriangles,
      maxTex: t.maxTextureDim,
      maxMat: t.maxMaterialsPerMesh,
    })),
    [
      { id: 'background', min: 0, maxTris: 1_500, maxTex: 512, maxMat: 1 },
      { id: 'prop', min: 1_500, maxTris: 6_000, maxTex: 1_024, maxMat: 1 },
      { id: 'hero', min: 12_000, maxTris: 25_000, maxTex: 2_048, maxMat: 1 },
    ],
  );

  // Every advisory Quest tier fits strictly within StageForge's desktop hard caps.
  for (const tier of QUEST_ASSET_TIERS) {
    assert.ok(tier.maxTriangles <= MAX_USER_GLB_TRIANGLES, `${tier.id} triangles exceed desktop cap`);
    assert.ok(tier.maxTriangles <= MAX_TOTAL_USER_GLB_TRIANGLES, `${tier.id} triangles exceed scene cap`);
    assert.ok(tier.maxTextureDim <= MAX_USER_GLB_TEXTURE_DIM, `${tier.id} texture exceeds desktop cap`);
    assert.ok(tier.maxMaterialsPerMesh <= MAX_USER_GLB_MATERIALS, `${tier.id} materials exceed desktop cap`);
    assert.equal(getQuestAssetTier(tier.id), tier);
  }
  assert.equal(MAX_USER_GLB_BYTES, 15 * 1024 * 1024);

  // Scene-level XR limits match StageForge's single-source XR_SHOW_MAX_* constants verbatim.
  assert.equal(QUEST_SCENE_BUDGET.maxDrawCallsPerView, XR_SHOW_MAX_CALLS_PER_VIEW);
  assert.equal(QUEST_SCENE_BUDGET.maxTrianglesPerView, XR_SHOW_MAX_TRIS_PER_VIEW);
  assert.equal(QUEST_SCENE_BUDGET.maxStereoDrawCalls, XR_SHOW_MAX_STEREO_CALLS);
  assert.equal(QUEST_SCENE_BUDGET.maxStereoTriangles, XR_SHOW_MAX_STEREO_TRIS);
  assert.equal(QUEST_SCENE_BUDGET.maxDrawCallsPerView, 165);
  assert.equal(QUEST_SCENE_BUDGET.maxTrianglesPerView, 420_000);
  assert.equal(QUEST_SCENE_BUDGET.maxStereoDrawCalls, 330);
  assert.equal(QUEST_SCENE_BUDGET.maxStereoTriangles, 840_000);

  // Module boundary checks: XR's userGlb.ts / userGlbLoader.ts must not pull in editor report code,
  // and userGlbQuestProfile.ts must not pull in userGlbConstants.ts at runtime.
  const root = new URL('../', import.meta.url);
  const [userGlbSrc, userGlbLoaderSrc, questProfileSrc, assetsDoc, pkgJsonRaw] = await Promise.all([
    readFile(new URL('src/data/userGlb.ts', root), 'utf8'),
    readFile(new URL('src/data/userGlbLoader.ts', root), 'utf8'),
    readFile(new URL('src/data/userGlbQuestProfile.ts', root), 'utf8'),
    readFile(new URL('docs/assets.md', root), 'utf8'),
    readFile(new URL('package.json', root), 'utf8'),
  ]);
  assert.equal(/userGlbQuestProfile/.test(userGlbSrc), false, 'userGlb.ts must not import userGlbQuestProfile');
  assert.equal(/userGlbQuestProfile/.test(userGlbLoaderSrc), false, 'userGlbLoader.ts must not import userGlbQuestProfile');
  assert.equal(/from\s+['"]\.\/userGlbConstants['"]/.test(questProfileSrc), false, 'userGlbQuestProfile.ts must not runtime-import userGlbConstants');

  // Offline recipe in docs/assets.md stays coupled to exact tiers, XR ceilings, gltf-transform commands, and 0 added deps.
  const pkg = JSON.parse(pkgJsonRaw);
  const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
  assert.equal(Object.keys(allDeps).some(k => k.includes('gltf-transform')), false, 'gltf-transform must stay build-time offline only');

  for (const token of [
    '1,500',
    '6,000',
    '12,000',
    '25,000',
    '512 px',
    '1K (1024 px)',
    '2K (2048 px)',
    '165 draw calls',
    '420,000 triangles per view',
    '330 draw calls',
    '840,000 triangles',
    '@gltf-transform/cli',
    'uastc',
    'etc1s',
    'meshopt',
    'join',
    'prune',
    'webp',
    'provenance.json',
  ]) {
    assert.ok(assetsDoc.includes(token), `docs/assets.md missing expected token: ${token}`);
  }
  // Ensure unverified third-party budget numbers never appear in docs/assets.md or userGlbQuestProfile.ts.
  for (const forbidden of ['500 draw calls', '750,000', '1.5 to 2 GiB', '2 GiB']) {
    assert.equal(assetsDoc.includes(forbidden), false, `docs/assets.md must not include ${forbidden}`);
    assert.equal(questProfileSrc.includes(forbidden), false, `userGlbQuestProfile.ts must not include ${forbidden}`);
  }
});

test('Quest tier boundary classification, 6,001..11,999 gap, texture/triangle deciding factors, and explicit targetTier', () => {
  // Boundary matrix across background (<= 1,500), prop (<= 6,000), hero (<= 25,000, incl. 8,000 gap), and over (> 25,000).
  const cases = [
    { tris: 1, tex: 0, expectedOk: true, expectedTier: 'background', factor: 'balanced' },
    { tris: 1_500, tex: 512, expectedOk: true, expectedTier: 'background', factor: 'balanced' },
    { tris: 1_501, tex: 512, expectedOk: true, expectedTier: 'prop', factor: 'triangles' },
    { tris: 6_000, tex: 1_024, expectedOk: true, expectedTier: 'prop', factor: 'balanced' },
    { tris: 6_001, tex: 1_024, expectedOk: true, expectedTier: 'hero', factor: 'triangles' },
    { tris: 8_000, tex: 1_024, expectedOk: true, expectedTier: 'hero', factor: 'triangles' },
    { tris: 12_000, tex: 2_048, expectedOk: true, expectedTier: 'hero', factor: 'balanced' },
    { tris: 25_000, tex: 2_048, expectedOk: true, expectedTier: 'hero', factor: 'balanced' },
    { tris: 900, tex: 1_024, expectedOk: true, expectedTier: 'prop', factor: 'texture' },
    { tris: 900, tex: 2_048, expectedOk: true, expectedTier: 'hero', factor: 'texture' },
  ];

  for (const c of cases) {
    const stats = validateUserGlb(makeTriangleCountGlb(c.tris, { textureDim: c.tex }));
    const report = evaluateQuestAssetProfile(stats);
    assert.equal(report.desktopOk, true);
    assert.equal(report.desktopBadge, 'Desktop OK');
    assert.equal(report.questOk, c.expectedOk, `tris=${c.tris} tex=${c.tex}`);
    assert.equal(report.questBadge, 'Quest OK');
    assert.equal(report.matchedTier?.id, c.expectedTier, `tris=${c.tris} tex=${c.tex}`);
    assert.equal(report.decidingFactor, c.factor, `tris=${c.tris} tex=${c.tex}`);
    assert.match(report.summary, /^Desktop OK · Quest OK · /);
    if (c.factor === 'texture') {
      assert.match(report.questHeadline, /\[(?:1K|2K) tier\]/);
    }
  }

  // 25,001 triangles warns against the 25,000 hero model budget with exact +1 excess and never throws.
  const over25kStats = validateUserGlb(makeTriangleCountGlb(25_001, { textureDim: 512 }));
  const over25kReport = evaluateQuestAssetProfile(over25kStats);
  assert.equal(over25kReport.desktopOk, true);
  assert.equal(over25kReport.questOk, false);
  assert.equal(over25kReport.questBadge, 'Over the Quest budget');
  assert.equal(over25kReport.matchedTier, null);
  assert.equal(over25kReport.overages.length, 1);
  assert.deepEqual(over25kReport.overages[0], {
    kind: 'triangles',
    actual: 25_001,
    budget: 25_000,
    excess: 1,
    message: '25,001 triangles (+1 over the 25,000 hero model budget)',
  });
  assert.equal(
    over25kReport.questHeadline,
    'Over the Quest budget: 25,001 triangles (+1 over the 25,000 hero model budget)',
  );

  // Explicit targetTier flags texture dimension excess (e.g. 2048 px on an ordinary prop).
  const prop2kStats = validateUserGlb(makeTriangleCountGlb(2_000, { textureDim: 2_048 }));
  const explicitPropReport = evaluateQuestAssetProfile(prop2kStats, { targetTier: 'prop' });
  assert.equal(explicitPropReport.questOk, false);
  assert.equal(explicitPropReport.overages.length, 1);
  assert.equal(explicitPropReport.overages[0].kind, 'texture-dim');
  assert.equal(explicitPropReport.overages[0].excess, 1_024);
  assert.match(
    explicitPropReport.questHeadline,
    /Over the Quest budget: 2,048 px max texture \(\+1,024 px over the 1,024 px ordinary prop budget\)/,
  );
});

test('validateUserGlb distinguishes multi-material meshes from split same-material meshes, ignores unreferenced assets, and sanitizes mesh names', () => {
  // 1. Split same-material mesh (3 primitives sharing material 0) stays Quest OK and emits join tip.
  const splitSameMatGlb = makeTriangleCountGlb(10, {
    mutate(doc) {
      doc.materials = [{ name: 'MatA' }];
      const prim = doc.meshes[0].primitives[0];
      doc.meshes[0].primitives = [
        { ...prim, material: 0 },
        { ...prim, material: 0 },
        { ...prim, material: 0 },
      ];
    },
  });
  const splitStats = validateUserGlb(splitSameMatGlb);
  assert.equal(splitStats.maxMaterialsPerMesh, 1);
  assert.equal(splitStats.multiMaterialMeshCount, 0);
  assert.equal(splitStats.splitSameMaterialMeshCount, 1);
  assert.equal(splitStats.drawCallsPerView, 3);
  const splitReport = evaluateQuestAssetProfile(splitStats);
  assert.equal(splitReport.questOk, true);
  assert.ok(splitReport.tips.some(t => /gltf-transform join/.test(t)));

  // 2. Multi-material active meshes + hostile bidi/control/overlong mesh name + unreferenced heavy mesh/image.
  const png512 = makePngHeader(512, 512);
  const png2048Unused = makePngHeader(2048, 2048);
  const positions = new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0, 1, 0.5]);
  const posBytes = new Uint8Array(positions.buffer);
  const off1 = posBytes.byteLength;
  const off2 = off1 + png512.byteLength;
  const bin = new Uint8Array(off2 + png2048Unused.byteLength);
  bin.set(posBytes, 0);
  bin.set(png512, off1);
  bin.set(png2048Unused, off2);

  const hostileName = '\u202e\u0007SuperLongScenicTrussTowerCentrepieceMeshNameExceedingFortyCharacters';
  const multiMatGlb = packGlb({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0 }, { mesh: 1 }],
    meshes: [
      {
        name: hostileName,
        primitives: [
          { attributes: { POSITION: 0 }, material: 0, mode: 4 },
          { attributes: { POSITION: 0 }, material: 1, mode: 4 },
          { attributes: { POSITION: 0 }, mode: 4 }, // default (-1) counts as a 3rd distinct material slot
        ],
      },
      {
        name: 'Secondary',
        primitives: [
          { attributes: { POSITION: 0 }, material: 0, mode: 4 },
          { attributes: { POSITION: 0 }, material: 1, mode: 4 },
        ],
      },
      {
        // Unreferenced mesh 2 (not in scenes[0].nodes) with 4 materials + 2048px material 2 must NOT inflate active stats!
        name: 'UnusedHeavyMesh',
        primitives: [
          { attributes: { POSITION: 0 }, material: 0, mode: 4 },
          { attributes: { POSITION: 0 }, material: 1, mode: 4 },
          { attributes: { POSITION: 0 }, material: 2, mode: 4 },
          { attributes: { POSITION: 0 }, mode: 4 },
        ],
      },
    ],
    materials: [
      { pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
      { pbrMetallicRoughness: { baseColorFactor: [0.8, 0.2, 0.2, 1] } },
      { pbrMetallicRoughness: { baseColorTexture: { index: 1 } } }, // unused in active scene
    ],
    textures: [{ source: 0 }, { source: 1 }],
    images: [
      { bufferView: 1, mimeType: 'image/png' },
      { bufferView: 2, mimeType: 'image/png' },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
      { buffer: 0, byteOffset: off1, byteLength: png512.byteLength },
      { buffer: 0, byteOffset: off2, byteLength: png2048Unused.byteLength },
    ],
    buffers: [{ byteLength: bin.byteLength }],
  }, bin);

  const multiStats = validateUserGlb(multiMatGlb);
  assert.equal(multiStats.maxMaterialsPerMesh, 3);
  assert.equal(multiStats.multiMaterialMeshCount, 2);
  assert.equal(multiStats.maxTextureDim, 512, 'unused 2048px texture on unreferenced mesh must not inflate maxTextureDim');
  assert.equal(multiStats.unusedImageCount, 1);
  assert.ok(multiStats.worstMaterialMesh);
  assert.equal(multiStats.worstMaterialMesh.materials, 3);
  assert.equal(/[\u0000-\u001f\u202e]/.test(multiStats.worstMaterialMesh.name), false);
  assert.ok(Array.from(multiStats.worstMaterialMesh.name).length <= 41);
  assert.ok(multiStats.worstMaterialMesh.name.endsWith('…'));

  const multiReport = evaluateQuestAssetProfile(multiStats);
  assert.equal(multiReport.questOk, false);
  assert.match(multiReport.questHeadline, /\+2 over 1 material per mesh; 2 meshes exceed 1/);
  assert.ok(multiReport.tips.some(t => /1 embedded image is not used by active materials/.test(t)));

  // 3. KHR_materials_unlit ignores normalTexture in GLTFLoader, so normalTexture does not inflate maxTextureDim.
  const unlitGlb = packGlb({
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_materials_unlit'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0, mode: 4 }] }],
    materials: [{
      extensions: { KHR_materials_unlit: {} },
      pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
      normalTexture: { index: 1 },
    }],
    textures: [{ source: 0 }, { source: 1 }],
    images: [
      { bufferView: 1, mimeType: 'image/png' },
      { bufferView: 2, mimeType: 'image/png' },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
      { buffer: 0, byteOffset: off1, byteLength: png512.byteLength },
      { buffer: 0, byteOffset: off2, byteLength: png2048Unused.byteLength },
    ],
    buffers: [{ byteLength: bin.byteLength }],
  }, bin);
  const unlitStats = validateUserGlb(unlitGlb);
  assert.equal(unlitStats.maxTextureDim, 512);
  assert.equal(unlitStats.unusedImageCount, 1);
  assert.equal(evaluateQuestAssetProfile(unlitStats).matchedTier?.id, 'background');
});

test('static drawCallsPerView and trianglesPerView match Three.js parseUserGlbScene across BLEND doubleSided, DAG nodes, lines/points, strips, and fallback materials', async () => {
  const quadPos = new Float32Array([
    -1, 0, -1,
     1, 0, -1,
    -1, 0,  1,
     1, 0,  1,
  ]);
  const posBytes = new Uint8Array(quadPos.buffer);

  // Fixture combining:
  // - Node 0 & Node 1 both instancing Mesh 0 (TRIANGLE_STRIP 4 verts = 2 tris with doubleSided BLEND -> 2 calls & 4 tris per visit)
  // - Node 2 with Mesh 1:
  //   - Prim 0: LINES with doubleSided BLEND -> 2 calls, 0 tris
  //   - Prim 1: TRIANGLES (3 verts = 1 tri) with doubleSided fallback material (KHR_materials_transmission) -> 1 call, 1 tri (opaque fallback!)
  const complexGlb = packGlb({
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_materials_transmission'],
    scene: 0,
    scenes: [{ nodes: [0, 1, 2] }],
    nodes: [{ mesh: 0 }, { mesh: 0 }, { mesh: 1 }],
    meshes: [
      {
        name: 'GlassBanner',
        primitives: [{ attributes: { POSITION: 0 }, material: 0, mode: 5 }], // TRIANGLE_STRIP: 4 verts -> 2 tris
      },
      {
        name: 'HybridFrame',
        primitives: [
          { attributes: { POSITION: 1 }, material: 0, mode: 1 }, // LINES: 2 verts -> 0 tris, 2 calls (BLEND+doubleSided)
          { attributes: { POSITION: 2 }, material: 1, mode: 4 }, // TRIANGLES: 3 verts -> 1 tri, 1 call (amber fallback is opaque)
        ],
      },
    ],
    materials: [
      { name: 'Sheer', alphaMode: 'BLEND', doubleSided: true },
      { name: 'UnsupportedGlass', alphaMode: 'BLEND', doubleSided: true, extensions: { KHR_materials_transmission: { transmissionFactor: 1 } } },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-1, 0, -1], max: [1, 0, 1] },
      { bufferView: 0, componentType: 5126, count: 2, type: 'VEC3', min: [-1, 0, -1], max: [1, 0, -1] },
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-1, 0, -1], max: [1, 0, 1] },
    ],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength }],
    buffers: [{ byteLength: posBytes.byteLength }],
  }, posBytes);

  const stats = validateUserGlb(complexGlb);
  assert.equal(stats.triangles, 5); // 2 + 2 + 0 + 1
  assert.equal(stats.doubleSidedBlendMaterialCount, 1);
  assert.equal(stats.drawCallsPerView, 7); // (2) + (2) + (2 + 1)
  assert.equal(stats.trianglesPerView, 9); // (2*2) + (2*2) + (0 + 1)

  const runtimeCost = await measureRealRuntimeXrCost(complexGlb, stats);
  assert.equal(stats.drawCallsPerView, runtimeCost.drawCalls);
  assert.equal(stats.trianglesPerView, runtimeCost.renderedTriangles);
});

test('scene-level XR ceilings warn on single-model and cumulative custom-model excesses without ever claiming the full venue scene fits', () => {
  // 1. Single model with 180 single-material mesh instances (180 draw calls/view > 165 XR ceiling, <= 512 desktop cap).
  const single200CallsGlb = makeTriangleCountGlb(1, {
    mutate(doc) {
      doc.nodes = Array.from({ length: 180 }, () => ({ mesh: 0 }));
      doc.scenes = [{ nodes: doc.nodes.map((_, i) => i) }];
    },
  });
  const single180Stats = validateUserGlb(single200CallsGlb);
  assert.equal(single180Stats.drawCallsPerView, 180);
  const single180Report = evaluateQuestAssetProfile(single180Stats);
  assert.equal(single180Report.questOk, false);
  assert.equal(single180Report.overages.length, 1);
  assert.deepEqual(single180Report.overages[0], {
    kind: 'model-draw-calls',
    actual: 180,
    budget: 165,
    excess: 15,
    message: '180 draw calls per view (+15 over the 165 per-view XR ceiling)',
  });

  // 2. Cumulative custom-models draw calls (100 + 80 = 180 > 165) and rendered triangles (220,000 + 220,000 = 440,000 > 420,000).
  const modelA = {
    triangles: 110_000,
    drawCallsPerView: 100,
    trianglesPerView: 220_000, // e.g. double-sided BLEND
    maxMaterialsPerMesh: 1,
    multiMaterialMeshCount: 0,
    worstMaterialMesh: null,
    splitSameMaterialMeshCount: 0,
    maxTextureDim: 1_024,
    unusedImageCount: 0,
    doubleSidedBlendMaterialCount: 1,
  };
  const modelB = {
    triangles: 5_000,
    drawCallsPerView: 80,
    trianglesPerView: 220_000,
    maxMaterialsPerMesh: 1,
    multiMaterialMeshCount: 0,
    worstMaterialMesh: null,
    splitSameMaterialMeshCount: 0,
    maxTextureDim: 1_024,
    unusedImageCount: 0,
    doubleSidedBlendMaterialCount: 1,
  };
  const totals = sumCustomModelsSceneTotals([modelA, modelB]);
  assert.deepEqual(totals, { modelCount: 2, drawCallsPerView: 180, trianglesPerView: 440_000 });

  const cumulativeReport = evaluateQuestAssetProfile(modelB, { customModelsTotals: totals });
  assert.equal(cumulativeReport.questOk, false);
  assert.deepEqual(
    cumulativeReport.overages.map(o => ({ kind: o.kind, excess: o.excess })),
    [
      { kind: 'scene-draw-calls', excess: 15 },
      { kind: 'scene-triangles-per-view', excess: 20_000 },
    ],
  );
  assert.match(cumulativeReport.questHeadline, /Custom models together use 180 draw calls per view \(\+15 over the 165 per-view XR ceiling\)/);
  assert.match(cumulativeReport.questHeadline, /Custom models together use 440,000 rendered triangles per view \(\+20,000 over the 420,000 per-view XR ceiling\)/);
  assert.equal(cumulativeReport.sceneBudgetNote.includes('grey placeholders'), false);
  assert.match(cumulativeReport.sceneBudgetNote, /XR safety reserve share this ceiling; models that do not fit in XR Show render as bounding-box placeholders\./);
});

test('QA regressions: WebP dim over PNG fallback, empty scene.nodes, U+061C/U+2060/non-string names, omissions/duplicates, 415k reserve, FAN/POINTS/non-indexed parity, and built bundle isolation', async () => {
  // M1: 400-tri background mesh with 2048 px texture in auto mode emits explicit texture-promotion tip.
  const promoted400 = evaluateQuestAssetProfile(validateUserGlb(makeTriangleCountGlb(400, { textureDim: 2048 })));
  assert.equal(promoted400.questOk, true);
  assert.equal(promoted400.matchedTier?.id, 'hero');
  assert.ok(promoted400.tips.some(t => /Texture resolution \(2,048 px\) promotes a 400-triangle mesh from Background prop to Hero model/.test(t)));

  // Low 1: Dual-source EXT_texture_webp (512 px WebP + 2048 px PNG fallback) reports 512 px (matching GLTFLoader).
  const posBytes = new Uint8Array(new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0, 1, 0.5]).buffer);
  const png2048 = makePngHeader(2048, 2048);
  const webp512 = makeWebpHeader(512, 512);
  const offPng = posBytes.byteLength;
  const offWebp = offPng + png2048.byteLength;
  const dualBin = new Uint8Array(offWebp + webp512.byteLength);
  dualBin.set(posBytes, 0);
  dualBin.set(png2048, offPng);
  dualBin.set(webp512, offWebp);
  const dualWebpGlb = packGlb({
    asset: { version: '2.0' },
    extensionsUsed: ['EXT_texture_webp'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0, mode: 4 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0, extensions: { EXT_texture_webp: { source: 1 } } }],
    images: [
      { bufferView: 1, mimeType: 'image/png' },
      { bufferView: 2, mimeType: 'image/webp' },
    ],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
      { buffer: 0, byteOffset: offPng, byteLength: png2048.byteLength },
      { buffer: 0, byteOffset: offWebp, byteLength: webp512.byteLength },
    ],
    buffers: [{ byteLength: dualBin.byteLength }],
  }, dualBin);
  const dualStats = validateUserGlb(dualWebpGlb);
  assert.equal(dualStats.maxTextureDim, 512);
  assert.equal(dualStats.unusedImageCount, 0);
  assert.equal(evaluateQuestAssetProfile(dualStats).matchedTier?.id, 'background');

  // Low 2: Empty scene.nodes (`scenes: [{}]`) with 200 unreferenced meshes reports 1 draw call (matching GLTFLoader empty Group).
  const emptyScene200MeshesGlb = makeTriangleCountGlb(1, {
    mutate(doc) {
      const prim = doc.meshes[0].primitives[0];
      doc.meshes = Array.from({ length: 200 }, () => ({ primitives: [prim] }));
      doc.scenes = [{}];
    },
  });
  const emptySceneStats = validateUserGlb(emptyScene200MeshesGlb);
  assert.equal(emptySceneStats.drawCallsPerView, 1);
  assert.equal(emptySceneStats.maxMaterialsPerMesh, 0);
  const emptyRuntime = await measureRealRuntimeXrCost(emptyScene200MeshesGlb, emptySceneStats);
  assert.equal(emptySceneStats.drawCallsPerView, emptyRuntime.drawCalls);
  assert.equal(emptySceneStats.trianglesPerView, emptyRuntime.renderedTriangles);

  // Static vs runtime parity for TRIANGLE_FAN (mode 6), POINTS (mode 0), and non-indexed TRIANGLES (mode 4).
  const fanVerts = new Float32Array([
    0, 0, 0,  1, 0, 0,  1, 0, 1,  0, 0, 1,  -1, 0, 1,  -1, 0, 0,
  ]);
  const fanBytes = new Uint8Array(fanVerts.buffer);
  const fanPointsGlb = packGlb({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{
      primitives: [
        { attributes: { POSITION: 0 }, mode: 6 }, // TRIANGLE_FAN: 6 verts -> 4 tris, 1 call
        { attributes: { POSITION: 0 }, material: 0, mode: 0 }, // POINTS + doubleSided BLEND: 0 tris, 2 calls
        { attributes: { POSITION: 0 }, mode: 4 }, // Non-indexed TRIANGLES: 6 verts -> 2 tris, 1 call
      ],
    }],
    materials: [{ alphaMode: 'BLEND', doubleSided: true }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 6, type: 'VEC3', min: [-1, 0, 0], max: [1, 0, 1] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: fanBytes.byteLength }],
    buffers: [{ byteLength: fanBytes.byteLength }],
  }, fanBytes);
  const fanPointsStats = validateUserGlb(fanPointsGlb);
  assert.equal(fanPointsStats.triangles, 6); // 4 + 0 + 2
  assert.equal(fanPointsStats.drawCallsPerView, 4); // 1 + 2 + 1
  const fanPointsRuntime = await measureRealRuntimeXrCost(fanPointsGlb, fanPointsStats);
  assert.equal(fanPointsStats.drawCallsPerView, fanPointsRuntime.drawCalls);
  assert.equal(fanPointsStats.trianglesPerView, fanPointsRuntime.renderedTriangles);

  // Low 8 & numeric name TypeError hardening: U+061C, U+2066, U+2060 stripped; non-string names rejected cleanly.
  const formatCharsGlb = makeTriangleCountGlb(2, {
    mutate(doc) {
      doc.materials = [{ name: 'A' }, { name: 'B' }];
      const p = doc.meshes[0].primitives[0];
      doc.meshes[0].name = 'Riser\u061c\u2066\u2060Top\ufeff';
      doc.meshes[0].primitives = [{ ...p, material: 0 }, { ...p, material: 1 }];
    },
  });
  const fmtStats = validateUserGlb(formatCharsGlb);
  assert.equal(fmtStats.worstMaterialMesh?.name, 'Riser Top');

  for (const [label, mut] of [
    ['numeric mesh.name', d => { d.meshes[0].name = 42; }],
    ['numeric node.name', d => { d.nodes[0].name = 99; }],
    ['numeric material.name', d => { d.materials = [{ name: 7 }]; }],
    ['numeric scene.name', d => { d.scenes[0].name = 123; }],
  ]) {
    assert.throws(() => validateUserGlb(makeTriangleCountGlb(1, { mutate: mut })), /non-string name|invalid scene/i, label);
  }

  // Low 5 & Low 6: Omitted uncached models disclosure, duplicate placement summing, and 415k XR reserve cross-check.
  const singlePlacement = {
    triangles: 207_500,
    drawCallsPerView: 10,
    trianglesPerView: 207_500,
    maxMaterialsPerMesh: 1,
    multiMaterialMeshCount: 0,
    worstMaterialMesh: null,
    splitSameMaterialMeshCount: 0,
    maxTextureDim: 512,
    unusedImageCount: 0,
    doubleSidedBlendMaterialCount: 0,
  };
  const dupTotalsWithOmitted = sumCustomModelsSceneTotals([singlePlacement, singlePlacement], 2);
  assert.deepEqual(dupTotalsWithOmitted, {
    modelCount: 4,
    drawCallsPerView: 20,
    trianglesPerView: 415_000,
    omittedModelCount: 2,
  });
  const nearLimitReport = evaluateQuestAssetProfile(singlePlacement, { customModelsTotals: dupTotalsWithOmitted });
  assert.match(nearLimitReport.sceneBudgetNote, /2 uncached\/placeholder models not included in mesh totals/);
  assert.match(nearLimitReport.sceneBudgetNote, /XR safety reserve/);
  const xrDecision = admitXrCustomModels('xr-show', { calls: 0, triangles: 0 }, [
    { id: 'm1', name: 'M1', digest: 'a', calls: 10, triangles: 207_500, available: true },
    { id: 'm2', name: 'M2', digest: 'a', calls: 10, triangles: 207_500, available: true },
  ]);
  assert.equal(xrDecision.admittedIds.size, 1);
  assert.equal(xrDecision.placeholderIds.has('m2'), true);

  // Built bundle check: if dist/xr-closure.json exists, verify ZERO XR startup chunks, ZERO index startup chunks,
  // and ZERO XR userGlbLoader chunks contain Quest report strings (stays 100% isolated to lazy StageDesigner).
  const root = new URL('../', import.meta.url);
  const closureUrl = new URL('dist/xr-closure.json', root);
  if (existsSync(closureUrl)) {
    const closure = JSON.parse(await readFile(closureUrl, 'utf8'));
    for (const asset of closure.assets) {
      if (!asset.path.endsWith('.js')) continue;
      const code = await readFile(new URL(`dist/${asset.path}`, root), 'utf8');
      assert.equal(code.includes('Over the Quest budget'), false, `Quest report leaked into XR startup chunk ${asset.path}`);
    }
    const indexHtmlUrl = new URL('dist/index.html', root);
    if (existsSync(indexHtmlUrl)) {
      const indexHtml = await readFile(indexHtmlUrl, 'utf8');
      const startupRefs = [...indexHtml.matchAll(/(?:src|href)=["']([^"']*assets\/[^"']+\.js)["']/g)].map(m => m[1]);
      for (const ref of startupRefs) {
        const rel = ref.slice(ref.indexOf('assets/'));
        const code = await readFile(new URL(`dist/${rel}`, root), 'utf8');
        assert.equal(code.includes('Over the Quest budget'), false, `Quest report leaked into index startup chunk ${rel}`);
      }
    }
    const swUrl = new URL('dist/sw.js', root);
    if (existsSync(swUrl)) {
      const swText = await readFile(swUrl, 'utf8');
      const loaderMatch = /assets\/userGlbLoader-[^"']+\.js/.exec(swText);
      assert.ok(loaderMatch, 'Expected userGlbLoader chunk in dist/sw.js');
      const loaderCode = await readFile(new URL(`dist/${loaderMatch[0]}`, root), 'utf8');
      assert.equal(loaderCode.includes('Over the Quest budget'), false, 'Quest report leaked into XR userGlbLoader chunk');
    }
  }
});
