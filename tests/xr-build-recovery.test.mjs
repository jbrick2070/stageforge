import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const { buildRigFromRecipe, EASY_KITS, easyLookPatch } = await compiler.ssrLoadModule('/src/data/easyBuild.ts');
const { buildEasySky } = await compiler.ssrLoadModule('/src/data/easySky.ts');
const { INITIAL_SHOW_STATE } = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const { makeShowFileAsync } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { sha256 } = await compiler.ssrLoadModule('/src/data/bundleAssets.ts');
const { resolveVerifiedCustomWalk, XR_EASY_SKY_NOTICE, XR_SPECTACLE_NOTICE } = await compiler.ssrLoadModule('/src/xr/xrHandoffVerify.ts');
const { commitXrBuildFinish } = await compiler.ssrLoadModule('/src/xr/xrStageBuild.ts');

test('Sprint 187: resolveVerifiedCustomWalk strips Easy Sky defensively and keeps Pro spectacles intact', async () => {
  const rig = buildRigFromRecipe({ ...EASY_KITS.empty, room: 'festival' });
  const look = { ...INITIAL_SHOW_STATE, ...easyLookPatch({ mood: 4 }) };
  const easySky = buildEasySky(rig, ['flames', 'fireworks', 'drones']);
  assert.ok(easySky, 'expected Easy Sky spectacle doc for festival stage');

  const easyFile = await makeShowFileAsync(rig, [], look, null, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { spectacle: easySky });
  const easyJson = JSON.stringify(easyFile);
  const easyRecord = {
    id: 'easy-sky-walk',
    createdAt: Date.now(),
    showJson: easyJson,
    sha256: await sha256(new TextEncoder().encode(easyJson)),
    assetDigests: [],
    audioAssets: [],
  };
  const emptyPool = { get: async () => null, replacePins: async () => {} };
  const easyWalk = await resolveVerifiedCustomWalk('easy-sky-walk', easyRecord, [], [], emptyPool, async () => null);
  assert.equal(easyWalk.isCustom, true);
  assert.equal(easyWalk.spectacle, undefined);
  assert.equal(easyWalk.spectacleAssets, undefined);
  assert.ok(easyWalk.takeNotices.includes(XR_EASY_SKY_NOTICE));
  assert.ok(!easyWalk.takeNotices.includes(XR_SPECTACLE_NOTICE));

  // Pro spectacle document (non-Easy-Sky seed) must stay intact with XR-lite notice
  const proSpectacle = { ...structuredClone(easySky), seed: easySky.seed + 1 };
  const proFile = await makeShowFileAsync(rig, [], look, null, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { spectacle: proSpectacle });
  const proJson = JSON.stringify(proFile);
  const proRecord = {
    id: 'pro-spec-walk',
    createdAt: Date.now(),
    showJson: proJson,
    sha256: await sha256(new TextEncoder().encode(proJson)),
    assetDigests: [],
    audioAssets: [],
  };
  const proWalk = await resolveVerifiedCustomWalk('pro-spec-walk', proRecord, [], [], emptyPool, async () => null);
  assert.equal(proWalk.isCustom, true);
  assert.ok(proWalk.spectacle, 'Pro spectacle document must be preserved');
  assert.ok(proWalk.takeNotices.includes(XR_SPECTACLE_NOTICE));
  assert.ok(!proWalk.takeNotices.includes(XR_EASY_SKY_NOTICE));
});

test('Wave 1B (B1): commitXrBuildFinish restores previous rig and preserves edited draft on rebuild failure', () => {
  const calls = [];
  const failed = commitXrBuildFinish(
    true,
    true,
    () => { calls.push('target'); throw new Error('rig rebuild failed'); },
    () => { calls.push('restore'); },
  );
  assert.deepEqual(calls, ['target', 'restore']);
  assert.equal(failed.saved, false);
  assert.equal(failed.saveFailed, true);
  assert.equal(failed.preserveDraft, true);
  assert.equal(failed.restorePreviousUrl, true);
  assert.equal(failed.banner, 'Restored');
  assert.match(failed.notice, /draft is saved below/i);

  // Clean save clears notice and keeps Ready banner
  const ok = commitXrBuildFinish(true, true, () => {}, () => { assert.fail('must not restore'); });
  assert.equal(ok.saved, true);
  assert.equal(ok.saveFailed, false);
  assert.equal(ok.preserveDraft, true);
  assert.equal(ok.restorePreviousUrl, false);
  assert.equal(ok.notice, '');
  assert.equal(ok.banner, 'Ready');

  // Unchanged save failure does not falsely claim a draft edit
  const unchanged = commitXrBuildFinish(true, false, () => { throw new Error('boom'); }, () => {});
  assert.equal(unchanged.preserveDraft, false);
  assert.equal(unchanged.restorePreviousUrl, true);
  assert.equal(unchanged.notice, '');
});

test('Sprint 196: resolveVerifiedCustomWalk isolates bad trajectory manifests (both orders), rejecting cache readers, and unavailable crypto.subtle', async () => {
  const sfTraj = await compiler.ssrLoadModule('/src/spectacle/drones/sfTrajectory.ts');
  const planner = await compiler.ssrLoadModule('/src/spectacle/drones/formationPlanner.ts');
  const stageModelsMod = await compiler.ssrLoadModule('/src/data/stageModels.ts');
  const rig = buildRigFromRecipe({ ...EASY_KITS.empty, room: 'festival' });
  const look = { ...INITIAL_SHOW_STATE, ...easyLookPatch({ mood: 4 }) };
  const baseSpec = buildEasySky(rig, ['drones']);
  assert.ok(baseSpec);
  const proSpec = { ...structuredClone(baseSpec), seed: baseSpec.seed + 7 };
  const compiled = planner.compileFormationGroup({
    id: 's196-drones',
    label: 'S196 Swarm',
    count: 4,
    source: 'procedural',
    originM: [0, 10, -20],
    yawDeg: 0,
    scale: 1,
    minClearanceM: 1.5,
    startMs: 0,
    formation: {
      algorithm: 'sf-formations-1',
      seed: 7,
      keys: [
        { atMs: 0, shape: 'grid', centerM: [0, 20, 0], sizeM: 12, yawDeg: 0, transitionMs: 1000, rgb: [1, 0.5, 0] },
        { atMs: 2000, shape: 'ring', centerM: [0, 24, 0], sizeM: 14, yawDeg: 0, transitionMs: 2000, rgb: [0.2, 0.8, 1] },
      ],
    },
  });
  const encoded = sfTraj.encodeSfTrajectory(compiled.trajectory);
  const encodedSha = await sha256(encoded);
  const glbBytes = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]);
  const glbSha = await sha256(glbBytes);
  const model = stageModelsMod.createStageModel({
    name: 'ModelOnly',
    assetSha256: glbSha,
    bounds: { min: [-1, 0, -1], max: [1, 2, 1] },
  });
  const makeRec = async (spectacle, stageOverride, assetDigests = [encodedSha]) => {
    const file = await makeShowFileAsync(
      rig, [], look, null, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { spectacle: proSpec },
    );
    const raw = structuredClone(file);
    raw.spectacle = spectacle;
    if (stageOverride) raw.stage = stageOverride;
    const json = JSON.stringify(raw);
    return {
      id: 's196-walk',
      createdAt: Date.now(),
      showJson: json,
      sha256: await sha256(new TextEncoder().encode(json)),
      assetDigests,
      audioAssets: [],
    };
  };
  const emptyPool = { get: async () => null, replacePins: async () => {} };
  const goodAlias = {
    id: 'good-alias',
    role: 'drone-trajectory',
    sha256: encodedSha,
    bytes: encoded.byteLength,
    format: 'sf-trajectory',
    version: 1,
    droneCount: 4,
    durationMs: compiled.trajectory.durationMs,
  };
  const badMetaAlias = { ...goodAlias, id: 'bad-meta-alias', durationMs: compiled.trajectory.durationMs + 5000 };
  const badOverlong = { ...goodAlias, id: 'x'.repeat(245) };
  const badTraversal = { ...goodAlias, id: '../evil' };

  // 1a. Both alias orders: schema-valid mismatched metadata alias isolates ONLY the offending alias
  for (const [label, assets] of [
    ['bad-meta-then-good', [badMetaAlias, goodAlias]],
    ['good-then-bad-meta', [goodAlias, badMetaAlias]],
  ]) {
    let reads = 0;
    const rec = await makeRec({ ...proSpec, assets }, undefined, [encodedSha]);
    const walk = await resolveVerifiedCustomWalk('s196-walk', rec, [encodedSha], [], emptyPool, async (d) => {
      reads++;
      return d === encodedSha ? { bytes: encoded } : null;
    });
    assert.equal(walk.isCustom, true, label);
    assert.equal(reads, 1, `${label}: digest read once`);
    assert.deepEqual(walk.spectacleAssets?.read('drone-trajectory', 'good-alias'), encoded, `${label}: good alias admitted`);
    assert.equal(walk.spectacleAssets?.read('drone-trajectory', 'bad-meta-alias'), undefined, `${label}: bad alias rejected`);
    const joined = walk.fallbackNotice ?? '';
    assert.match(joined, /failed VR binary\/metadata verification/, `${label}: accurate notice`);
    assert.ok(!/exceeds/i.test(joined), `${label}: must not misreport as size-limit error`);
    walk.spectacleAssets?.release();
  }

  // 1b. Non-portable & overlong ids fail closed at parseShowFileAsync (safe fallback to Signal Tower)
  for (const [label, badAlias] of [['overlong-id', badOverlong], ['traversal-id', badTraversal]]) {
    let rejectedIdReads = 0;
    const badRec = await makeRec({ ...proSpec, assets: [badAlias] }, undefined, [encodedSha]);
    const badWalk = await resolveVerifiedCustomWalk('s196-bad', badRec, [encodedSha], [], emptyPool, async () => {
      rejectedIdReads++;
      return null;
    });
    assert.equal(badWalk.isCustom, false, `${label}: falls back safely to Signal Tower`);
    assert.equal(rejectedIdReads, 0, `${label}: must never read cache for schema-rejected trajectory id`);
    assert.equal(badWalk.spectacleAssets, undefined, label);
  }

  // 2. Rejecting injected readCachedAsset on model-only, trajectory, and shared digests keeps walkthrough alive
  const sharedModel = stageModelsMod.createStageModel({
    name: 'SharedModel',
    assetSha256: encodedSha,
    bounds: { min: [-1, 0, -1], max: [1, 2, 1] },
  });
  const sharedStage = {
    format: 'stageforge-native-stage',
    version: 1,
    walls: [{ id: 'main-led' }],
    screenEvents: [],
    layout: { models: [model, sharedModel] },
  };
  let rejectReads = 0;
  const rejectRec = await makeRec({ ...proSpec, assets: [goodAlias] }, sharedStage, [glbSha, encodedSha]);
  const rejectWalk = await resolveVerifiedCustomWalk('s196-walk', rejectRec, [glbSha, encodedSha], [], emptyPool, async () => {
    rejectReads++;
    throw new Error('IDB read failed');
  });
  assert.equal(rejectWalk.isCustom, true);
  assert.equal(rejectWalk.cachedModels?.size ?? 0, 0);
  assert.equal(rejectWalk.spectacleAssets, undefined);
  assert.equal(rejectReads, 2, 'one read attempt for model-only digest + one read attempt for shared digest');
  assert.match(rejectWalk.fallbackNotice ?? '', /2 custom 3D models were not in local cache/);
  assert.match(rejectWalk.fallbackNotice ?? '', /1 drone trajectory asset was unavailable in local cache/);

  // 3. Unavailable/throwing crypto.subtle fails closed (never admits unverified bytes) and keeps walkthrough alive
  const subtle = globalThis.crypto.subtle;
  const hadOwnDigest = Object.hasOwn(subtle, 'digest');
  const origDigestDesc = hadOwnDigest ? Object.getOwnPropertyDescriptor(subtle, 'digest') : undefined;
  try {
    let subtleReads = 0;
    const cryptoRec = await makeRec({ ...proSpec, assets: [goodAlias, { ...goodAlias, id: 'good-alias-2' }] }, sharedStage, [glbSha, encodedSha]);
    subtle.digest = async () => { throw new Error('subtle unavailable'); };
    const cryptoWalk = await resolveVerifiedCustomWalk('s196-walk', cryptoRec, [glbSha, encodedSha], [], emptyPool, async (d) => {
      subtleReads++;
      return d === glbSha ? { bytes: glbBytes } : d === encodedSha ? { bytes: encoded } : null;
    });
    assert.equal(cryptoWalk.isCustom, true);
    assert.equal(cryptoWalk.cachedModels?.size ?? 0, 0, 'unverified model bytes must not be admitted');
    assert.equal(cryptoWalk.spectacleAssets, undefined, 'unverified trajectory bytes must not be admitted');
    assert.equal(subtleReads, 2, 'memoized failure prevents sibling alias re-read');
    assert.match(cryptoWalk.fallbackNotice ?? '', /failed VR binary\/metadata verification/);
  } finally {
    if (hadOwnDigest && origDigestDesc) Object.defineProperty(subtle, 'digest', origDigestDesc);
    else delete subtle.digest;
  }
});
