import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const ROOT = resolve(import.meta.dirname, '..');
const CHECK_BUNDLE = join(ROOT, 'scripts', 'check-bundle.mjs');

function makeSyntheticDist(basePrefix) {
  const dir = mkdtempSync(join(tmpdir(), 'stageforge-base-check-'));
  mkdirSync(join(dir, 'assets'), { recursive: true });
  mkdirSync(join(dir, 'fonts'), { recursive: true });
  writeFileSync(join(dir, 'fonts', 'fonts.css'), 'body {}');
  writeFileSync(join(dir, 'assets', 'index-12345678.js'), 'console.log("index");');
  writeFileSync(join(dir, 'assets', 'xr-show-12345678.js'), 'console.log("xr");');
  writeFileSync(
    join(dir, 'index.html'),
    `<!doctype html><html><head><link rel="stylesheet" href="${basePrefix}fonts/fonts.css"><script type="module" src="${basePrefix}assets/index-12345678.js"></script></head><body></body></html>`,
  );
  writeFileSync(
    join(dir, 'xr-show.html'),
    `<!doctype html><html><head><link rel="stylesheet" href="${basePrefix}fonts/fonts.css"><script type="module" src="${basePrefix}assets/xr-show-12345678.js"></script></head><body></body></html>`,
  );
  return dir;
}

test('package.json build script forwards CLI flags directly to vite build', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.match(
    pkg.scripts.build,
    /\bvite build\s*$/,
    'scripts.build must end directly with "vite build" so `npm run build -- --base=...` forwards flags to Vite instead of a nested npm script swallowing them',
  );
  assert.equal(pkg.scripts['build:web'], 'vite build');
});

test('GitHub Pages workflow passes --base directly to vite build and verifies dist HTML base paths', () => {
  const yml = readFileSync(join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');
  assert.match(yml, /npm run build:web -- --base="\$\{PAGES_BASE_PATH%\/\}\/"/);
  assert.match(yml, /node scripts\/check-bundle\.mjs dist --expect-base="\$\{PAGES_BASE_PATH%\/\}\/"/);
});

test('check-bundle.mjs --expect-base passes when HTML shells match the Pages subpath', () => {
  const distDir = makeSyntheticDist('/stageforge/');
  try {
    const out = execFileSync(
      process.execPath,
      [CHECK_BUNDLE, distDir, '--expect-base=/stageforge/'],
      { encoding: 'utf8' },
    );
    assert.match(out, /HTML base-path guard \(\/stageforge\/\): PASS/);
    assert.match(out, /XR bundle guard: PASS/);
  } finally {
    rmSync(distDir, { recursive: true, force: true });
  }
});

test('check-bundle.mjs --expect-base fails when HTML shells leak root-relative URLs', () => {
  const distDir = makeSyntheticDist('/');
  try {
    let failed = false;
    let stderr = '';
    try {
      execFileSync(
        process.execPath,
        [CHECK_BUNDLE, distDir, '--expect-base=/stageforge/'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
    } catch (err) {
      failed = true;
      stderr = String(err.stderr ?? '');
    }
    assert.equal(failed, true, 'expected check-bundle.mjs to exit non-zero on root-relative HTML URLs');
    assert.match(stderr, /index\.html asset "\/fonts\/fonts\.css" does not start with expected base "\/stageforge\/"/);
    assert.match(stderr, /xr-show\.html asset "\/assets\/xr-show-12345678\.js" does not start with expected base "\/stageforge\/"/);
  } finally {
    rmSync(distDir, { recursive: true, force: true });
  }
});
