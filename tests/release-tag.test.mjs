import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseReleaseTag, resolveRelease } from '../scripts/release-tag.mjs';

const PACKAGE_VERSION = '1.6.1';
const push = (refName, extra = {}) => ({ eventName: 'push', refType: 'tag', refName, packageVersion: PACKAGE_VERSION, ...extra });

test('Q1 valid stable and approved preview tags select exactly one lane', () => {
  assert.deepEqual(resolveRelease(push('v1.6.1')), { lane: 'signed-release', signed: '1', version: '1.6.1' });
  for (const tag of ['v1.6.1-preview', 'v1.6.1-preview.1', 'v1.6.1-preview.12']) {
    assert.deepEqual(resolveRelease(push(tag)), { lane: 'preview', signed: '0', version: '1.6.1' }, tag);
  }
});

test('Q1 malformed, mismatched and unexpected-suffix tags are rejected before any lane is chosen', () => {
  const rejected = [
    // Unexpected prerelease suffixes (the original defect: these fell into the signed lane).
    'v1.6.1-rc.1', 'v1.6.1-beta', 'v1.6.1-previewx', 'v1.6.1-preview-evil', 'v1.6.1-preview.', 'v1.6.1-preview.01',
    'v1.6.1-PREVIEW', 'v1.6.1-preview.1.2', 'v1.6.1+build', 'v1.6.1-',
    // Malformed.
    '1.6.1', 'V1.6.1', 'v1.6', 'v1.6.1.0', 'v01.6.1', 'v1.06.1', 'v1.6.01', 'v1.6.1 ', ' v1.6.1', 'v1.6.1\n', 'v1.6.1-preview.1;touch x', '', 'main', 'refs/tags/v1.6.1',
  ];
  for (const tag of rejected) {
    assert.equal(parseReleaseTag(tag), null, JSON.stringify(tag));
    assert.throws(() => resolveRelease(push(tag)), /not vX\.Y\.Z/, JSON.stringify(tag));
  }
  for (const tag of ['v1.6.2', 'v1.7.1', 'v2.6.1', 'v1.6.0', 'v1.6.2-preview.1']) {
    assert.throws(() => resolveRelease(push(tag)), /does not match package\.json/, tag);
  }
});

test('Q1 only tag pushes and explicit manual dispatch build; the version floor holds', () => {
  assert.throws(() => resolveRelease(push('v1.6.1', { refType: 'branch' })), /tag push or manual dispatch/);
  assert.throws(() => resolveRelease(push('v1.6.1', { eventName: 'pull_request' })), /tag push or manual dispatch/);
  assert.throws(() => resolveRelease(push('v1.2.9', { packageVersion: '1.2.9' })), /regressed below/);
  // Manual dispatch is separate: the lane is the explicit input and a branch ref is irrelevant.
  for (const [lane, signed] of [['preview', '0'], ['signed-release', '1']]) {
    assert.deepEqual(
      resolveRelease({ eventName: 'workflow_dispatch', refType: 'branch', refName: 'main', inputLane: lane, packageVersion: PACKAGE_VERSION }),
      { lane, signed, version: PACKAGE_VERSION },
    );
  }
  for (const lane of ['', undefined, 'signed', 'Preview', 'signed-release ']) {
    assert.throws(() => resolveRelease({ eventName: 'workflow_dispatch', refType: 'branch', refName: 'main', inputLane: lane, packageVersion: PACKAGE_VERSION }), /Unknown manual lane/);
  }
});

test('Q1 the CLI reads the ref from the environment and writes only lane and signed outputs', () => {
  const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  const dir = mkdtempSync(path.join(os.tmpdir(), 'release-tag-'));
  try {
    const output = path.join(dir, 'out.txt');
    const run = (refName) => spawnSync(process.execPath, ['scripts/release-tag.mjs'], {
      cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8',
      env: { ...process.env, EVENT_NAME: 'push', REF_TYPE: 'tag', REF_NAME: refName, INPUT_LANE: '', GITHUB_OUTPUT: output },
    });
    assert.equal(run(`v${version}-preview.3`).status, 0);
    assert.equal(readFileSync(output, 'utf8'), 'lane=preview\nsigned=0\n');
    const bad = run(`v${version}-rc.1`);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /refusing to choose a lane/);
    assert.equal(readFileSync(output, 'utf8'), 'lane=preview\nsigned=0\n', 'a rejected tag writes no outputs');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
