import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInterleavedBenchmarkSchedule, classifyPhoneBenchmark, runControlledPhoneBenchmark, assertBenchmarkWindowInvariants,
} from './support/phone-perf-benchmark.mjs';

test('phone benchmark alternates order and interleaves matched controls', () => {
  const steps = buildInterleavedBenchmarkSchedule(4);
  assert.deepEqual(steps.map(s => s.orderLabel), ['AA(off)', 'AB', 'BA', 'AA(on)', 'AB', 'BA', 'AA(off)']);
  for (const s of steps) assert.equal(s.order[0] === s.order[1], s.kind === 'aa');
});

test('phone budgets never absorb noise or drift', () => {
  for (const budgetMs of [0.20, 0.30]) {
    const classify = (abPairDeltasMs, aaPairDeltasMs = [0, 0, 0]) =>
      classifyPhoneBenchmark({ budgetMs, abPairDeltasMs, aaPairDeltasMs }).classification;
    assert.equal(classify([0, budgetMs, 4]), 'passed');
    assert.equal(classify([0, 0, 0], [-1, 1, 0]), 'inconclusive');
    assert.equal(classify([-1, 0, 1]), 'inconclusive');
    assert.equal(classify([0.4, 0.4, 0.4], [0.2, -0.2, 0]), 'inconclusive');
    assert.equal(classify([1, 2, 2]), 'failed');
    assert.throws(() => classify([NaN]), /finite/);
  }
});

test('phone windows reject wrong tier, pacing, sample count, empty frames and wrong path', () => {
  const probe = { settings: { phoneFrameRate: 'full' }, tier: 'low', pacing: 'full',
    pacingReason: null, stats: { calls: 1 } };
  const report = { warmupFrames: 10, recordedFrames: 40, cpuTotalMs: { count: 40, p50: 1 }, meanCalls: 1 };
  const check = (p = {}, r = {}, assertPath) => assertBenchmarkWindowInvariants(
    { probe: { ...probe, ...p }, report: { ...report, ...r } }, { warmupFrames: 10, sampleFrames: 40, assertPath });
  check();
  for (const p of [{ tier: 'high' }, { pacing: 'steady30' }, { stats: { calls: 0 } }, { contextLost: true }]) {
    assert.throws(() => check(p), { classification: 'invalid' });
  }
  assert.throws(() => check({}, { recordedFrames: 39 }), /recorded/);
  assert.throws(() => check({}, {}, () => assert.fail('wrong path')), /wrong path/);
});

test('an invalid phone window retains raw evidence and restores CPU throttling', async () => {
  const rates = [];
  const session = { send: async (_, { rate }) => rates.push(rate), detach: async () => {} };
  const results = [undefined, { ok: true }, { ok: true }, { recordedFrames: 40 }, { tier: 'high' }];
  const page = {
    evaluate: async () => results.shift(),
    context: () => ({ newCDPSession: async () => session }),
  };
  let partial;
  await assert.rejects(runControlledPhoneBenchmark(page, {
    name: 'invalid-path', pairs: 2, aaPairs: 1, warmupPairs: 0, budgetMs: 0.20,
    warmupFrames: 10, sampleFrames: 40, applySetting: async () => {},
    testInfo: { attach: async (_, { body }) => { partial = JSON.parse(body); } },
  }), /expected tier/);
  assert.equal(partial.windows[0].probe.tier, 'high');
  assert.equal(partial.windows[0].report.recordedFrames, 40);
  assert.equal(partial.input.budgetMs, 0.20);
  assert.deepEqual(rates, [4, 1]);
});
