import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import {
  createGdtfReadout,
  evaluateCompiledGdtfChannels,
  GdtfAttributeMask,
} from '../src/dmx/gdtfEval.ts';
import { XR_LAZY_PRECACHE_MODULES } from '../scripts/xr-lazy-modules.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const CHECK_BUNDLE = join(ROOT, 'scripts', 'check-bundle.mjs');

test('gdtfEval.ts is a pure runtime module with zero XML, ZIP, or MVR runtime imports', () => {
  const src = readFileSync(join(ROOT, 'src', 'dmx', 'gdtfEval.ts'), 'utf8');
  // Only type-only imports are permitted so XR startup never pulls fast-xml-parser or fflate.
  const runtimeImports = src.match(/^\s*import\s+(?!type\b)/gm) ?? [];
  assert.equal(runtimeImports.length, 0, `Expected 0 runtime imports in gdtfEval.ts, found: ${runtimeImports.join(', ')}`);
  assert.doesNotMatch(src, /fast-xml-parser|fflate/);
});

test('evaluateCompiledGdtfChannels evaluates 8-bit, 16-bit, out-of-range, and invalid start addresses', () => {
  const compiled = {
    modeName: 'Test Mode',
    status: 'supported',
    reason: 'All channel functions are supported for preview.',
    supportedAttributes: ['Dimmer', 'Pan', 'ColorAdd_R'],
    omittedFeatures: [],
    footprint: 4,
    xmlParseCount: 0,
    declaresDimmer: true,
    declaresColor: true,
    channels: [
      {
        coarseOffset: 0,
        fineOffset: -1,
        bounds: new Uint16Array([0, 255]),
        targets: new Uint8Array([GdtfAttributeMask.Dimmer]),
        values: new Float64Array([0, 1]),
      },
      {
        coarseOffset: 1,
        fineOffset: 2,
        bounds: new Uint16Array([0, 65535]),
        targets: new Uint8Array([GdtfAttributeMask.Pan]),
        values: new Float64Array([-270, 540]),
      },
      {
        coarseOffset: 3,
        fineOffset: -1,
        bounds: new Uint16Array([0, 200]),
        targets: new Uint8Array([GdtfAttributeMask.Red]),
        values: new Float64Array([0, 1]),
      },
    ],
  };

  const out = createGdtfReadout();
  const frame = new Uint8Array([128, 0x80, 0x00, 100]);
  evaluateCompiledGdtfChannels(compiled, frame, 0, out);
  assert.equal(out.status, 'supported');
  assert.ok(Math.abs(out.dimmer - 128 / 255) < 1e-6);
  assert.ok(Math.abs(out.panDeg - (-270 + 540 * (0x8000 / 65535))) < 1e-6);
  assert.ok(Math.abs(out.r - 0.5) < 1e-6);
  assert.equal(out.activeMask, GdtfAttributeMask.Dimmer | GdtfAttributeMask.Pan | GdtfAttributeMask.Red);

  // Out-of-range channel function triggers partial status while keeping matched attributes.
  const partialFrame = new Uint8Array([255, 0x00, 0x00, 250]);
  evaluateCompiledGdtfChannels(compiled, partialFrame, 0, out);
  assert.equal(out.status, 'partial');
  assert.equal(out.dimmer, 1);

  // Invalid base slot triggers fallback safely.
  evaluateCompiledGdtfChannels(compiled, frame, -1, out);
  assert.equal(out.status, 'fallback');
  assert.equal(out.activeMask, 0);
});

test('XR lazy-module precache guard catches startup leaks and missing offline precache entries', () => {
  assert.ok(Array.isArray(XR_LAZY_PRECACHE_MODULES) && XR_LAZY_PRECACHE_MODULES.length >= 1);
  assert.ok(XR_LAZY_PRECACHE_MODULES.some((entry) => entry.id === 'xrHandoffVerify'));
  assert.ok(XR_LAZY_PRECACHE_MODULES.some((entry) => entry.id === 'xrShowAudio'));

  const makeDist = ({ leakIntoStatic, omitFromPrecache }) => {
    const dir = mkdtempSync(join(tmpdir(), 'stageforge-lazy-guard-'));
    mkdirSync(join(dir, 'assets'), { recursive: true });
    const lazyAssets = XR_LAZY_PRECACHE_MODULES.map((entry, idx) => {
      const file = `assets/${entry.id}-${String(22222222 + idx)}.js`;
      const body = entry.requireDeferredSchema ? 'export const s = "show-v21.schema.json";' : `export const id = ${JSON.stringify(entry.id)};`;
      writeFileSync(join(dir, file), body);
      return { id: entry.id, file };
    });
    const firstLazy = lazyAssets[0].file.replace(/^assets\//, './');
    writeFileSync(join(dir, 'assets', 'xr-show-11111111.js'), leakIntoStatic ? `import "${firstLazy}";` : 'console.log("ok");');
    writeFileSync(join(dir, 'xr-show.html'), '<!doctype html><html><head><script type="module" src="/assets/xr-show-11111111.js"></script></head><body></body></html>');
    const xrPrecache = omitFromPrecache
      ? ['xr-show.html', 'assets/xr-show-11111111.js', ...lazyAssets.slice(1).map((a) => a.file)]
      : ['xr-show.html', 'assets/xr-show-11111111.js', ...lazyAssets.map((a) => a.file)];
    writeFileSync(join(dir, 'sw.js'), `const STAGEFORGE_PWA = ${JSON.stringify({ cacheName: 'stageforge-pwa-test', xrPrecache, editorPrecache: [] })};\n`);
    return dir;
  };

  const runGuard = (dir) => {
    try {
      const stdout = execFileSync(process.execPath, [CHECK_BUNDLE, dir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return { ok: true, out: stdout };
    } catch (err) {
      return { ok: false, out: String(err.stderr ?? '') };
    }
  };

  const goodDir = makeDist({ leakIntoStatic: false, omitFromPrecache: false });
  const leakDir = makeDist({ leakIntoStatic: true, omitFromPrecache: false });
  const missingDir = makeDist({ leakIntoStatic: false, omitFromPrecache: true });
  try {
    assert.equal(runGuard(goodDir).ok, true);
    const leak = runGuard(leakDir);
    assert.equal(leak.ok, false);
    assert.match(leak.out, /leaked into xr-show\.html static startup closure/i);
    const missing = runGuard(missingDir);
    assert.equal(missing.ok, false);
    assert.match(missing.out, /missing the lazy xrHandoffVerify chunk/i);
  } finally {
    rmSync(goodDir, { recursive: true, force: true });
    rmSync(leakDir, { recursive: true, force: true });
    rmSync(missingDir, { recursive: true, force: true });
  }
});
