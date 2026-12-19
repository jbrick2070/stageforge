import assert from 'node:assert/strict';
import test from 'node:test';
import { accountForSafety } from '../scripts/check-executed-safety.mjs';
import { compareRuns } from '../scripts/compare-worker-runs.mjs';
import { executedCases, parseReceipt } from '../scripts/lib/pw-report.mjs';
import { verifyPackagedReport } from '../scripts/run-packaged-startup.mjs';

const spec = (title, status, { skip = '', results } = {}) => ({
  title,
  tests: [{
    projectName: '',
    status,
    annotations: skip ? [{ type: 'skip', description: skip }] : [],
    results: results ?? [{ status: status === 'expected' ? 'passed' : status === 'skipped' ? 'skipped' : 'failed' }],
  }],
});
const report = (...specs) => ({ suites: [{ title: 'a.spec.mjs', specs, suites: [] }] });

test('Q8 a probe-only case skipped in production is accounted for only when development executed it', () => {
  const discovered = ['a.spec.mjs > probe @safety @dev-probe', 'a.spec.mjs > plain @safety'];
  const production = executedCases(report(spec('probe @safety @dev-probe', 'skipped', { skip: 'needs development probes' }), spec('plain @safety', 'expected')));
  const development = executedCases(report(spec('probe @safety @dev-probe', 'expected')));

  const withoutDev = accountForSafety({ discovered, modes: { production } });
  assert.deepEqual(withoutDev.unaccounted.map(({ key }) => key), ['a.spec.mjs > probe @safety @dev-probe']);
  assert.deepEqual(withoutDev.unaccounted[0].seen, [{ mode: 'production', status: 'skipped', skipReason: 'needs development probes' }]);

  const both = accountForSafety({ discovered, modes: { production, development } });
  assert.deepEqual(both.unaccounted, []);
  assert.equal(both.passed, 2);
});

test('Q8 unexecuted and failed safety cases are never accounted for', () => {
  const discovered = ['a.spec.mjs > never @safety', 'a.spec.mjs > broken @safety'];
  const modes = { production: executedCases(report(spec('broken @safety', 'unexpected'))) };
  const { unaccounted } = accountForSafety({ discovered, modes });
  assert.deepEqual(unaccounted.map(({ key }) => key), discovered);
  assert.deepEqual(unaccounted[0].seen, []);
});

test('Q8 a packaged-only skip is deferred only when explicitly deferred and the reason matches', () => {
  const key = 'a.spec.mjs > packaged @safety';
  const skipped = (reason) => ({ desktop: executedCases(report(spec('packaged @safety', 'skipped', { skip: reason }))) });
  const reason = 'Supply the installed StageForge executable for the packaged cold-start proof.';
  assert.equal(accountForSafety({ discovered: [key], modes: skipped(reason) }).unaccounted.length, 1);
  assert.deepEqual(accountForSafety({ discovered: [key], modes: skipped(reason), deferPackaged: true }).deferred, [key]);
  assert.equal(accountForSafety({ discovered: [key], modes: skipped('flaky GPU'), deferPackaged: true }).unaccounted.length, 1);
});

test('Q8 flaky passes are surfaced, not hidden', () => {
  const flaky = executedCases(report(spec('t @safety', 'flaky', { results: [{ status: 'failed' }, { status: 'passed' }] })));
  const result = accountForSafety({ discovered: ['a.spec.mjs > t @safety'], modes: { production: flaky } });
  assert.deepEqual(result.unaccounted, []);
  assert.equal(result.flaky.length, 1);
});

test('Q8 worker-count runs report per-test disagreement by name', () => {
  const four = executedCases(report(spec('stable', 'expected'), spec('racy', 'unexpected'), spec('only4', 'expected')));
  const one = executedCases(report(spec('stable', 'expected'), spec('racy', 'expected')));
  assert.deepEqual(compareRuns(four, one), [
    { key: 'a.spec.mjs > only4', left: 'passed', right: 'missing' },
    { key: 'a.spec.mjs > racy', left: 'failed', right: 'passed' },
  ]);
  assert.deepEqual(compareRuns(four, four), []);
});

test('Q4 the packaged startup proof fails on a skip and on a missing case', () => {
  const key = verifyPackagedReport(report(spec('P4 packaged desktop opens on Desk', 'expected')));
  assert.match(key, /packaged desktop opens on Desk/);
  assert.throws(() => verifyPackagedReport(report(spec('P4 packaged desktop opens on Desk', 'skipped', { skip: 'Supply the installed StageForge executable' }))), /did not execute and pass \(skipped\)/);
  assert.throws(() => verifyPackagedReport(report(spec('P4 packaged desktop opens on Desk', 'unexpected'))), /did not execute and pass/);
  assert.throws(() => verifyPackagedReport({ suites: [] }), /found 0/);
});

test('the safety receipt parses into the three reviewed sections', async () => {
  const { readFileSync } = await import('node:fs');
  const sections = parseReceipt(readFileSync(new URL('../docs/receipts/sprint-69-safety.txt', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(sections), ['parallel', 'serial', 'desktop']);
  assert.ok(sections.parallel.some((line) => line.endsWith('@dev-probe')));
});
