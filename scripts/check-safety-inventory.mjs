// Compare actual Playwright discovery (including inherited tags and generated cases)
// with the reviewed inventory. --write is for intentional inventory changes only.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const receipt = new URL('../docs/receipts/sprint-69-safety.txt', import.meta.url);
function list(...args) {
  const { suites } = JSON.parse(execFileSync(process.execPath,
    [cli, 'test', '--list', '--reporter=json', ...args],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, PW_PRODUCTION: '1', PW_HARDWARE: '1' } }));
  const cases = [];
  function visit(suite, parents) {
    const path = [...parents, suite.title];
    for (const spec of suite.specs) {
      for (const test of spec.tests) {
        assert.equal(test.expectedStatus, 'passed', 'Disabled safety case: ' + spec.title);
        cases.push([...path, test.projectName, spec.title].filter(Boolean).join(' > '));
      }
    }
    for (const child of suite.suites ?? []) visit(child, path);
  }
  for (const suite of suites) visit(suite, []);
  assert.ok(cases.length, 'Empty selection: ' + args.join(' '));
  return cases.sort();
}

const parallel = list('--grep', '@safety', '--grep-invert', '@serial-perf');
const serial = list('--grep', '(?=.*@safety)(?=.*@serial-perf)');
const desktop = list('--config=playwright.desktop.config.mjs', '--grep', '@safety');
const isolatedPhones = list('--grep', '@phone-benchmark');
assert.deepEqual(isolatedPhones, list('--grep', '(?=.*@serial-perf)(?=.*@phone-benchmark)'));
const serialBenchmarks = [...list('--grep', '@serial-perf', '--grep-invert', '@phone-benchmark'), ...isolatedPhones];
assert.equal(new Set(serialBenchmarks).size, serialBenchmarks.length);
assert.deepEqual(serialBenchmarks.sort(), list('--grep', '@serial-perf'));
const browser = [...parallel, ...serial];
assert.deepEqual(browser.sort(), list('--grep', '@safety'));
const rows = [];
for (const [name, cases] of Object.entries({ parallel, serial, desktop })) {
  console.log(name, cases.length);
  rows.push('[' + name + ']', ...cases, '');
}
for (const cases of [browser, desktop]) assert.equal(new Set(cases).size, cases.length);
const actual = rows.join('\n');
if (process.argv.includes('--write')) writeFileSync(receipt, actual);
else if (readFileSync(receipt, 'utf8').replaceAll('\r\n', '\n') !== actual) {
  throw new Error('Safety inventory changed. Review the Playwright selections before updating the receipt.');
}
