import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { decideOverloadRerun, OVERLOAD_RERUN_MAX, productionBrowserWorkers, rerunResults } from '../scripts/overload-rerun.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('production browser workers require the opt-in on a local Windows IDREAM wave', () => {
  const env = { COMPUTERNAME: 'IDREAM', STAGEFORGE_WAVE_TEN_WORKERS: '1' };
  const wave = { gate: 'wave', platform: 'win32', env };
  assert.equal(productionBrowserWorkers(wave).workers, 10);
  for (const gate of ['ship', 'fast', 'nightly', 'parity']) {
    assert.equal(productionBrowserWorkers({ ...wave, gate }).workers, 4, gate);
  }
  assert.equal(productionBrowserWorkers({ ...wave, platform: 'darwin' }).workers, 4);
  assert.equal(productionBrowserWorkers({ ...wave, env: { ...env, CI: 'true' } }).workers, 4);
  assert.equal(productionBrowserWorkers({ ...wave, env: { ...env, COMPUTERNAME: 'OTHER' } }).workers, 4);
  assert.equal(productionBrowserWorkers({ ...wave, env: { COMPUTERNAME: 'IDREAM' } }).workers, 4);
  assert.equal(productionBrowserWorkers({ ...wave, env: { ...env, STAGEFORGE_WAVE_TEN_WORKERS: 'true' } }).workers, 4);
});

test('production browser workers use one worker only for the opted-in local Windows MRKT wave', () => {
  const env = { COMPUTERNAME: 'MRKT', STAGEFORGE_WAVE_ONE_WORKER: '1' };
  const wave = { gate: 'wave', platform: 'win32', env };
  assert.deepEqual(productionBrowserWorkers(wave), { workers: 1, reason: 'local Windows MRKT wave opt-in' });
  assert.equal(productionBrowserWorkers({ ...wave, env: { ...env, COMPUTERNAME: 'mrkt' } }).workers, 1);

  const bothFlags = { ...env, STAGEFORGE_WAVE_TEN_WORKERS: '1' };
  assert.equal(productionBrowserWorkers({ ...wave, env: bothFlags }).workers, 1);
  assert.equal(productionBrowserWorkers({ ...wave, env: { ...bothFlags, COMPUTERNAME: 'IDREAM' } }).workers, 10);

  for (const gate of ['ship', 'fast', 'nightly', 'parity']) {
    assert.equal(productionBrowserWorkers({ ...wave, gate, env: bothFlags }).workers, 4, gate);
  }
  for (const platform of ['darwin', 'linux']) {
    assert.equal(productionBrowserWorkers({ ...wave, platform, env: bothFlags }).workers, 4, platform);
  }
  for (const COMPUTERNAME of [undefined, 'OTHER', 'IDREAM']) {
    assert.equal(productionBrowserWorkers({ ...wave, env: { ...env, COMPUTERNAME } }).workers, 4, COMPUTERNAME);
  }
  for (const flag of [undefined, '', 'true', '0']) {
    assert.equal(productionBrowserWorkers({ ...wave, env: { ...env, STAGEFORGE_WAVE_ONE_WORKER: flag } }).workers, 4, flag);
  }
  assert.equal(productionBrowserWorkers({ ...wave, env: { ...bothFlags, CI: 'true' } }).workers, 4);
});

test('decideOverloadRerun rejects null, non-failed statuses, empty lists, non-arrays, and over-limit counts', () => {
  assert.equal(OVERLOAD_RERUN_MAX, 35);

  const missing = decideOverloadRerun(null);
  assert.equal(missing.rerun, false);
  assert.equal(missing.count, 0);
  assert.equal(missing.reason, 'no last-run record');

  const passed = decideOverloadRerun({ status: 'passed', failedTests: [] });
  assert.equal(passed.rerun, false);
  assert.equal(passed.reason, 'last run was passed');

  const interrupted = decideOverloadRerun({ status: 'interrupted', failedTests: ['a'] });
  assert.equal(interrupted.rerun, false);
  assert.equal(interrupted.count, 1);
  assert.equal(interrupted.reason, 'last run was interrupted');

  const empty = decideOverloadRerun({ status: 'failed', failedTests: [] });
  assert.equal(empty.rerun, false);
  assert.equal(empty.count, 0);
  assert.equal(empty.reason, 'no failed tests recorded');

  const notArray = decideOverloadRerun({ status: 'failed', failedTests: 'oops' });
  assert.equal(notArray.rerun, false);
  assert.equal(notArray.count, 0);
  assert.equal(notArray.reason, 'no failed tests recorded');

  const one = decideOverloadRerun({ status: 'failed', failedTests: ['id-1'] });
  assert.equal(one.rerun, true);
  assert.equal(one.count, 1);
  assert.equal(one.reason, '1 failed at four workers');

  const thirtyFive = decideOverloadRerun({
    status: 'failed',
    failedTests: Array.from({ length: 35 }, (_, i) => `id-${i}`),
  });
  assert.equal(thirtyFive.rerun, true);
  assert.equal(thirtyFive.count, 35);
  assert.equal(thirtyFive.reason, '35 failed at four workers');

  const thirtySix = decideOverloadRerun({
    status: 'failed',
    failedTests: Array.from({ length: 36 }, (_, i) => `id-${i}`),
  });
  assert.equal(thirtySix.rerun, false);
  assert.equal(thirtySix.count, 36);
  assert.ok(thirtySix.reason.includes('36'));
});

test('rerunResults returns one entry per test from nested Playwright suites and handles missing suites', () => {
  assert.deepEqual(rerunResults(null), []);
  assert.deepEqual(rerunResults({}), []);

  const report = {
    suites: [
      {
        title: 'alpha.spec.mjs',
        suites: [
          {
            title: 'group A',
            specs: [
              {
                title: 'first passes',
                tests: [{ projectName: '', status: 'expected', results: [{ status: 'passed' }] }],
              },
              {
                title: 'second fails',
                tests: [{ projectName: '', status: 'unexpected', results: [{ status: 'failed' }] }],
              },
            ],
          },
        ],
      },
      {
        title: 'beta.spec.mjs',
        specs: [
          {
            title: 'third passes',
            tests: [{ projectName: '', status: 'expected', results: [{ status: 'passed' }] }],
          },
        ],
      },
    ],
  };

  const results = rerunResults(report);
  assert.equal(results.length, 3);
  assert.ok(results[0].name.includes('alpha.spec.mjs') && results[0].name.includes('first passes'));
  assert.equal(results[0].passed, true);
  assert.ok(results[1].name.includes('alpha.spec.mjs') && results[1].name.includes('second fails'));
  assert.equal(results[1].passed, false);
  assert.ok(results[2].name.includes('beta.spec.mjs') && results[2].name.includes('third passes'));
  assert.equal(results[2].passed, true);
});

test('run-gate fast --list keeps the exact seven step names in order', () => {
  const proc = spawnSync(process.execPath, ['scripts/run-gate.mjs', 'fast', '--list'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, npm_execpath: 'unused' },
  });
  assert.equal(proc.status, 0);
  const steps = JSON.parse(proc.stdout);
  assert.deepEqual(steps, [
    'typecheck',
    'unit',
    'build',
    'bundle',
    'safety',
    'safety-dev-probe',
    'safety-serial',
  ]);
});
