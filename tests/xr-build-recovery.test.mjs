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
