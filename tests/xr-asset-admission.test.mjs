import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  logLevel: 'silent',
  server: { middlewareMode: true, watch: null },
});

try {
  const {
    admitXrCustomModels,
    XR_ADMISSION_TRIANGLE_RESERVE,
    XR_PLACEHOLDER_BATCH_DRAW_CALLS,
    XR_PLACEHOLDER_TRIANGLES_PER_MODEL,
  } = await server.ssrLoadModule('/src/xr/xrAssetAdmission.ts');

  test('admits all models with zero placeholder batch overhead when everything fits xr-show budget', () => {
    const decision = admitXrCustomModels(
      'xr-show',
      { calls: 120, triangles: 250_000 },
      [
        { id: 'm1', name: 'Arch', digest: 'a', calls: 10, triangles: 40_000, available: true },
        { id: 'm2', name: 'Statue', digest: 'b', calls: 15, triangles: 80_000, available: true },
      ],
    );
    assert.equal(decision.entryAllowed, true);
    assert.deepEqual([...decision.admittedIds], ['m1', 'm2']);
    assert.equal(decision.placeholderIds.size, 0);
    assert.equal(decision.budgetDowngradedCount, 0);
    assert.equal(decision.projectedCalls, 145);
    assert.equal(decision.projectedTriangles, 370_000);
    assert.equal(decision.notice, null);
  });

  test('deterministically admits greedy prefix in stage.models order and downgrades excess to 1-draw placeholder batch', () => {
    const decision = admitXrCustomModels(
      'xr-show',
      { calls: 150, triangles: 300_000 },
      [
        { id: 'first', name: 'First', digest: 'a', calls: 8, triangles: 50_000, available: true },
        { id: 'second', name: 'Second', digest: 'b', calls: 8, triangles: 50_000, available: true },
        { id: 'third', name: 'Third', digest: 'c', calls: 4, triangles: 20_000, available: true },
      ],
    );
    // Max calls = 165, base = 150 -> headroom 15. With 1-draw placeholder batch reserved, 14 calls left:
    // first (8) fits (6 left); second (8) exceeds 6 -> placeholder; third (4) fits (2 left)!
    assert.equal(decision.entryAllowed, true);
    assert.deepEqual([...decision.admittedIds], ['first', 'third']);
    assert.deepEqual([...decision.placeholderIds], ['second']);
    assert.equal(decision.budgetDowngradedCount, 1);
    assert.equal(decision.projectedCalls, 150 + 8 + 4 + XR_PLACEHOLDER_BATCH_DRAW_CALLS);
    assert.equal(decision.projectedTriangles, 300_000 + 50_000 + 20_000 + XR_PLACEHOLDER_TRIANGLES_PER_MODEL);
    assert.equal(decision.notice, '1 of 3 custom models shown as placeholders to hold the VR frame budget');
  });

  test('enforces 10k triangle safety reserve and 2x stereo multiplier in editor-vr mode', () => {
    const decision = admitXrCustomModels(
      'editor-vr',
      { calls: 240, triangles: 680_000 },
      [
        { id: 'a', name: 'A', digest: 'a', calls: 10, triangles: 30_000, available: true },
        { id: 'b', name: 'B', digest: 'b', calls: 10, triangles: 30_000, available: true },
      ],
    );
    // Editor-VR max = 270 stereo calls / (760k - 10k = 750k) stereo tris.
    // Model A costs 20 stereo calls / 60k stereo tris -> 260 calls / 740k tris + placeholder batch (2 calls / 24 tris) = 262 / 740,024 <= 270 / 750k!
    // Model B would push stereo calls to 280 and tris to 800k -> downgraded to placeholder!
    assert.equal(XR_ADMISSION_TRIANGLE_RESERVE, 10_000);
    assert.equal(decision.entryAllowed, true);
    assert.deepEqual([...decision.admittedIds], ['a']);
    assert.deepEqual([...decision.placeholderIds], ['b']);
    assert.equal(decision.projectedCalls, 240 + 20 + 2);
    assert.equal(decision.projectedTriangles, 680_000 + 60_000 + 24);
    assert.equal(decision.notice, '1 of 2 custom models shown as placeholders to hold the VR frame budget');
  });

  test('enforces the per-eye call ceiling and triangle reserve for venues without models', () => {
    for (const [calls, triangles, allowed] of [
      [165, 410_000, true],
      [166, 410_000, false],
      [165, 410_001, false],
      [165, 420_000, false],
      [165, 420_001, false],
    ]) {
      const decision = admitXrCustomModels('xr-show', { calls, triangles }, []);
      assert.equal(decision.entryAllowed, allowed, `${calls} calls and ${triangles} triangles`);
      assert.equal(decision.effectiveMaxTriangles, 410_000);
      assert.equal(decision.projectedCalls, calls);
      assert.equal(decision.projectedTriangles, triangles);
      assert.equal(decision.placeholderIds.size, 0);
      if (!allowed) assert.match(decision.notice, /Base venue exceeds the VR frame budget/);
    }
  });

  test('refuses xr-show immersive entry cleanly when base venue + placeholders still exceeds VR cap', () => {
    const decision = admitXrCustomModels(
      'xr-show',
      { calls: 165, triangles: 390_000 },
      [
        { id: 'm1', name: 'Prop', digest: 'a', calls: 2, triangles: 5_000, available: true },
      ],
    );
    assert.equal(decision.entryAllowed, false);
    assert.equal(decision.admittedIds.size, 0);
    assert.deepEqual([...decision.placeholderIds], ['m1']);
    assert.match(decision.notice ?? '', /exceeds the VR frame budget/i);
  });

  test('editor-vr downgrades custom models to placeholders without blocking rigs that rely on runtime suppression', () => {
    const decision = admitXrCustomModels(
      'editor-vr',
      { calls: 280, triangles: 700_000 },
      [
        { id: 'm1', name: 'Prop', digest: 'a', calls: 4, triangles: 8_000, available: true },
      ],
    );
    assert.equal(decision.entryAllowed, true);
    assert.equal(decision.admittedIds.size, 0);
    assert.deepEqual([...decision.placeholderIds], ['m1']);
    assert.equal(decision.notice, '1 of 1 custom models shown as placeholders to hold the VR frame budget');
  });
} finally {
  await server.close();
}
