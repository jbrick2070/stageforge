#!/usr/bin/env node
/**
 * Sprint F6 Real-Hardware Qualification Script:
 *  1. Measures stereo WebXR per-eye draw calls & triangles on Signal Tower, Detroit Act 5, and ALL 5 acts of
 *     Lagoon Nocturne (BOTH real effects-suppressed Lagoon base AND full XR-lite L0 peak, waiting for >= 3 fresh
 *     stereo WebXR frames per sample and enforcing ALL THREE limits: Lagoon base <= 155/400,000, Lagoon peak
 *     <= 159/401,920, hard ceiling <= 165/420,000) -> writes `docs/receipts/xr-budget-F6.json`.
 *  2. Executes a real WebCodecs MP4 + DemoScore + acoustic-boom export smoke on the Act 5 finale window
 *     (`282–285 s`, `180` frames @ `1280x720` / `60 fps`) immediately after opening Lagoon Nocturne through the
 *     ORDINARY export host (ZERO `hostOverrides`, without pressing Play), verifying `mp4`, `avc1.*`, `aac`,
 *     `1280x720`, `180` frames, `boomMixReport.mixed > 0`, and non-software hardware GPU.
 *  3. Executes BOTH consecutive full 360 s @ 60 fps (21,600 frames x 2) passes of Lagoon Nocturne through the
 *     PRODUCTION offline pre-encode loop (`qualifyOfflineFrameSequence` with `includeAudio: true`: shared
 *     resolution ledger, DemoScore + acoustic boom mix, per-frame `OfflineAudioAnalyzer`, `OfflineClock`,
 *     `OfflineRenderSession`, `prewarmGovernor`, `applyShowStateAtMs`, `v23` camera track, `renderOfflineFrame`,
 *     authored `cue-final-blackout` at 358-360 s, ZERO forced blackout), verifying:
 *       - 21,600 / 21,600 identical per-frame pre-encode RGBA SHA-256 digests across both runs
 *       - Exact 21,480 lit pre-blackout frames + 120 exact-zero blackout frames on BOTH passes
 *       - Canonical `analyzeRollingFlashRate` on the canonical 8x8 luminance grid (`src/engine/renderProbe.ts`)
 *         <= 3 Hz across all 21,600 frames (with 7-reversal Math.ceil + localized 5 Hz single-8x8-cell self-tests)
 *     -> writes `docs/receipts/wave-f-export-qualification.json`.
 *
 * Usage:
 *   node scripts/qualify-wave-f6.mjs
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { createServer as createViteServer } from 'vite';
import { installFakeWebXr } from '../tests/support/fake-webxr.mjs';

const DIST_DIR = resolve('dist');
const DIST_REAL = realpathSync(DIST_DIR);
const RECEIPTS_DIR = resolve('docs', 'receipts');
const SOFTWARE_GPU_RE = /\b(SwiftShader|llvmpipe|softpipe|lavapipe|Software|Basic Render Driver)\b|Mesa\/X\.org|Google Inc\.\s*\(Google\)/i;
const MASKED_GPU_RE = /^(unknown|WebKit WebGL|Mozilla|ANGLE|WebGL(\s+[\d.]+)?|Intel|Apple|NVIDIA|AMD)$/i;
const KNOWN_HW_GPU_RE = /\b(NVIDIA\s+GeForce|GeForce\s+(RTX|GTX)|RTX\s+\d|GTX\s+\d|Quadro\b|Radeon\b|Intel\s*\(R\)\s*(UHD|Iris|HD|Arc)|Intel\s+Arc\s+[A-Z]\d|Apple\s+(M\d|GPU|A\d)|Adreno\s*\(TM\)\s*\d|Mali-[GT]\d|PowerVR\b)/i;

function assertHardwareGpu(renderer, label) {
  const clean = typeof renderer === 'string' ? renderer.trim() : '';
  if (!clean || MASKED_GPU_RE.test(clean) || SOFTWARE_GPU_RE.test(clean) || !KNOWN_HW_GPU_RE.test(clean)) {
    throw new Error(`Refusing hardware qualification (${label}) on unidentifiable/masked/software WebGL renderer: "${renderer}"`);
  }
  return clean;
}

/** R5-L6: Compute served entry digest matching `bench-wave-f-matrix.mjs` / `run-3gpu-matrix.mjs` across all 3 receipts. */
function computeServedEntrySha256(distDir) {
  const hash = createHash('sha256');
  const htmlFiles = ['index.html', 'xr-show.html'];
  const assetRefs = new Set();
  for (const rel of htmlFiles) {
    const body = readFileSync(join(distDir, rel));
    hash.update(`${rel}:${createHash('sha256').update(body).digest('hex')}\n`);
    const text = body.toString('utf8');
    for (const m of text.matchAll(/(?:src|href)=["']\/?(assets\/[^"']+\.(?:js|css))["']/g)) {
      assetRefs.add(m[1]);
    }
  }
  for (const rel of [...assetRefs].sort()) {
    const body = readFileSync(join(distDir, rel));
    hash.update(`${rel}:${createHash('sha256').update(body).digest('hex')}\n`);
  }
  return hash.digest('hex');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.ogg': 'audio/ogg',
  '.woff2': 'font/woff2',
};

/** Compute deterministic manifest digest of EVERY file in built `dist/` (`H5` / `R6-L7`) to bind receipts to 100% of the tested build. */
function computeDistManifestSha256(distDir) {
  const hash = createHash('sha256');
  const entries = [];
  const walk = (dir, prefix) => {
    for (const dirent of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${dirent.name}` : dirent.name;
      const full = join(dir, dirent.name);
      if (dirent.isDirectory()) walk(full, rel);
      else if (dirent.isFile()) entries.push(rel);
    }
  };
  walk(distDir, '');
  entries.sort();
  for (const rel of entries) {
    const full = join(distDir, rel);
    const fileSha = createHash('sha256').update(readFileSync(full)).digest('hex');
    hash.update(`${rel}:${fileSha}\n`);
  }
  return hash.digest('hex');
}

/** Safe containment check (`M2`): rejects traversal into sibling directories or symlinks escaping `dist`. */
function resolveDistFile(rawUrlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawUrlPath.split('?')[0]);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const relPath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const candidate = resolve(DIST_REAL, relPath);
  const initialRel = relative(DIST_REAL, candidate);
  if (!initialRel || initialRel.startsWith('..') || isAbsolute(initialRel)) return null;
  if (!existsSync(candidate)) return null;
  try {
    const real = realpathSync(candidate);
    const realRel = relative(DIST_REAL, real);
    if (!realRel || realRel.startsWith('..') || isAbsolute(realRel)) return null;
    if (!statSync(real).isFile()) return null;
    return real;
  } catch {
    return null;
  }
}

function startDistServer() {
  return new Promise((resolveServer, reject) => {
    const server = createHttpServer((req, res) => {
      try {
        const full = resolveDistFile(req.url || '/');
        if (!full) {
          res.statusCode = 404;
          res.end('Not found');
          return;
        }
        const body = readFileSync(full);
        res.setHeader('Content-Type', MIME[extname(full).toLowerCase()] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        res.end(body);
      } catch {
        if (!res.headersSent) res.statusCode = 500;
        res.end('Internal error');
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolveServer({ server, port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function getHeadSha() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

async function launchHardwareChrome(angleBackend = null) {
  const args = ['--ignore-gpu-blocklist', '--enable-webgl', '--disable-gpu-vsync'];
  if (process.platform === 'win32') {
    const backend = angleBackend ?? 'vulkan';
    if (backend === 'vulkan') args.push('--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan');
    else args.push('--use-gl=angle', `--use-angle=${backend}`);
  } else if (process.platform === 'darwin') {
    args.push('--use-gl=angle', '--use-angle=metal');
  }
  try {
    const browser = await chromium.launch({ headless: true, channel: 'chrome', args });
    return { browser, browserChannel: 'chrome' };
  } catch {
    const browser = await chromium.launch({ headless: true, args });
    return { browser, browserChannel: 'bundled-chromium' };
  }
}

/** Wait until at least `minFreshFrames` NEW stereo WebXR frames have rendered after reset (`M10`). */
async function sampleFreshStereoFrames(page, minFreshFrames = 3) {
  const startFrames = await page.evaluate(() => {
    window.stageforgeXrShowProbe.resetXrBudgetPeak();
    return window.stageforgeXrShowProbe.read().xr?.frames ?? 0;
  });
  await page.waitForFunction(
    ({ baseline, minDelta }) => {
      const r = window.stageforgeXrShowProbe?.read();
      return Boolean(
        r?.xr?.active
        && r.xr.lastViews === 2
        && (r.xr.frames ?? 0) >= baseline + minDelta
        && (r.xr.maxEyeCalls ?? 0) > 0,
      );
    },
    { baseline: startFrames, minDelta: minFreshFrames },
    { timeout: 15_000 },
  );
  return page.evaluate(() => {
    const r = window.stageforgeXrShowProbe.read();
    const peak = window.stageforgeXrShowProbe.xrBudgetPeak();
    return {
      showId: r.showId ?? null,
      actIndex: r.actIndex ?? null,
      rigVenue: r.rigVenue ?? null,
      rigName: r.rigName ?? null,
      xr: r.xr,
      peak,
      spectacle: r.spectacle,
      maxEyeCalls: Math.max(r.xr?.maxEyeCalls ?? 0, peak?.maxEyeCalls ?? 0),
      maxEyeTriangles: Math.max(r.xr?.maxEyeTriangles ?? 0, peak?.maxEyeTriangles ?? 0),
      views: r.xr?.lastViews ?? 0,
      frames: r.xr?.frames ?? 0,
    };
  });
}

async function enterXrShow(page, url, extraCheck = null) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const enterBtn = page.getByRole('button', { name: 'Enter XR Show', exact: true });
  await enterBtn.waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Enter XR Show');
    return Boolean(btn && !btn.disabled);
  }, undefined, { timeout: 30_000 });
  await enterBtn.click();
  await page.waitForFunction(
    (requireVenue) => {
      const s = window.stageforgeXrShowProbe?.read();
      if (!(s && s.mode === 'xr' && s.xr?.active && s.xr?.lastViews === 2 && s.xr?.maxEyeCalls > 0)) return false;
      return requireVenue ? Boolean(s.spectacle?.subsystems?.includes('venue')) : true;
    },
    Boolean(extraCheck === 'venue'),
    { timeout: 30_000 },
  );
}

async function measureXrBudget(browser, baseUrl, expectedDetroitAct5) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
  const page = await context.newPage();

  // 1. Measure Signal Tower in stereo WebXR (verify identity BEFORE sampling frames)
  await installFakeWebXr(page);
  await enterXrShow(page, `${baseUrl}/xr-show.html?probe&no-sw`);
  const stPre = await page.evaluate(() => {
    const r = window.stageforgeXrShowProbe?.read();
    return { showId: r?.showId ?? null, rigName: r?.rigName ?? null };
  });
  if (stPre.showId !== 'signal-tower') {
    throw new Error(`Expected Signal Tower showId="signal-tower" before sampling, got ${JSON.stringify(stPre)}`);
  }
  const stSample = await sampleFreshStereoFrames(page, 4);
  if (stSample.showId !== 'signal-tower') {
    throw new Error(`Expected Signal Tower showId="signal-tower", got ${JSON.stringify(stSample.showId)}`);
  }
  const signalTower = {
    showId: stSample.showId,
    maxEyeCalls: stSample.maxEyeCalls,
    maxEyeTriangles: stSample.maxEyeTriangles,
    views: stSample.views,
  };

  // 2. R5-H1 / R6-L1: Verify Detroit Act 5 identity (exact showId, actIndex, rigVenue, exact rigName matching
  // authoritative `DETROIT_CONCERT_ACTS[4]`) BEFORE sampling stereo frames!
  await enterXrShow(page, `${baseUrl}/xr-show.html?show=detroit&act=5&probe&no-sw`);
  const detPre = await page.evaluate(() => {
    const r = window.stageforgeXrShowProbe?.read();
    return {
      showId: r?.showId ?? null,
      actIndex: r?.actIndex ?? null,
      rigVenue: r?.rigVenue ?? null,
      rigName: r?.rigName ?? null,
    };
  });
  if (
    detPre.showId !== 'detroit-concert'
    || detPre.actIndex !== expectedDetroitAct5.actIndex
    || detPre.rigVenue !== expectedDetroitAct5.rigVenue
    || detPre.rigName !== expectedDetroitAct5.rigName
  ) {
    throw new Error(
      `R5-H1/R6-L1: Pre-sample identity mismatch for Detroit Act 5; expected ${JSON.stringify(expectedDetroitAct5)}, got ${JSON.stringify(detPre)}`,
    );
  }
  const detSample = await sampleFreshStereoFrames(page, 4);
  if (
    detSample.showId !== 'detroit-concert'
    || detSample.actIndex !== expectedDetroitAct5.actIndex
    || detSample.rigVenue !== expectedDetroitAct5.rigVenue
    || detSample.rigName !== expectedDetroitAct5.rigName
  ) {
    throw new Error(
      `R5-H1/R6-L1: Post-sample identity mismatch for Detroit Act 5; expected ${JSON.stringify(expectedDetroitAct5)}, got ${JSON.stringify({ showId: detSample.showId, actIndex: detSample.actIndex, rigVenue: detSample.rigVenue, rigName: detSample.rigName })}`,
    );
  }
  const detroitAct5 = {
    showId: detSample.showId,
    actId: expectedDetroitAct5.id,
    actIndex: detSample.actIndex,
    rigVenue: detSample.rigVenue,
    rigName: detSample.rigName,
    maxEyeCalls: detSample.maxEyeCalls,
    maxEyeTriangles: detSample.maxEyeTriangles,
    views: detSample.views,
  };

  // 3. Stage Lagoon Nocturne via real Studio -> Walk in VR handoff and measure all 5 acts in stereo WebXR
  const studioPage = await context.newPage();
  await studioPage.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
  await studioPage.goto(`${baseUrl}/?ui=focused&probe&no-sw`, { waitUntil: 'domcontentloaded' });
  await studioPage.waitForFunction(() => Boolean(window.stageforgeProbe?.getOfflineSessionHost?.()), undefined, { timeout: 30_000 });
  const debugRenderer = assertHardwareGpu(
    await studioPage.evaluate(() => window.stageforgeProbe.graphicsProbe().debugRenderer ?? ''),
    'Studio handoff',
  );

  await studioPage.getByRole('button', { name: 'Show files', exact: true }).click();
  await studioPage.getByTestId('show-files-open-lagoon-nocturne').click();
  await studioPage.waitForFunction(() => window.stageforgeProbe?.rig?.()?.name === 'Lagoon Nocturne', undefined, { timeout: 30_000 });
  await studioPage.getByTestId('mode-rail-vr').click();
  await studioPage.waitForURL(/\/xr-show\.html\?walk=[a-zA-Z0-9_-]+$/, { timeout: 25_000 });
  const walkUrl = studioPage.url();
  const walkId = new URL(walkUrl).searchParams.get('walk');
  await studioPage.close();

  const acts = [
    { actIndex: 1, id: 'act-1', title: 'Act 1 · Awakening', sampleSec: 15, expectedProgram: 'prog-act1-awakening' },
    { actIndex: 2, id: 'act-2', title: 'Act 2 · Water Ballet', sampleSec: 95, expectedProgram: 'prog-act2-water-ballet' },
    { actIndex: 3, id: 'act-3', title: 'Act 3 · Fire Line', sampleSec: 165, expectedProgram: 'prog-act3-fire-line' },
    { actIndex: 4, id: 'act-4', title: 'Act 4 · Constellations', sampleSec: 240, expectedProgram: 'prog-act4-constellations' },
    { actIndex: 5, id: 'act-5', title: 'Act 5 · Grand Finale', sampleSec: 320, expectedProgram: 'prog-act5-grand-finale' },
  ];
  const REQUIRED_FULL_SUBSYSTEMS = ['venue', 'flames', 'fountains', 'fireworks', 'drones'];

  // 3a. Measure FULL Lagoon Nocturne (venue + XR-lite L0 spectacle effects) across all 5 acts
  await enterXrShow(page, `${walkUrl}&probe&no-sw`, 'venue');
  const xrDebugRenderer = assertHardwareGpu(
    await page.evaluate(() => {
      const diag = window.stageforgeXrShowProbe?.opticsDiagnostics?.();
      if (diag?.debugRenderer) return diag.debugRenderer;
      const canvas = document.querySelector('canvas');
      const gl = canvas?.getContext('webgl2') || canvas?.getContext('webgl');
      if (!gl) return '';
      // R4-M7: Require unmasked WEBGL_debug_renderer_info; never fall back to masked gl.RENDERER.
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
    }),
    'XR stereo page',
  );
  const peakSamples = [];
  for (const act of acts) {
    await page.evaluate((sec) => {
      window.stageforgeXrShowProbe.seekToSeconds(sec);
    }, act.sampleSec);
    const snap = await sampleFreshStereoFrames(page, 4);
    const subs = snap.spectacle?.subsystems ?? [];
    for (const reqSub of REQUIRED_FULL_SUBSYSTEMS) {
      if (!subs.includes(reqSub)) {
        throw new Error(`Full Lagoon XR sample ${act.id} missing required subsystem "${reqSub}" (got ${JSON.stringify(subs)})`);
      }
    }
    if (snap.spectacle?.xrLevel !== 0) {
      throw new Error(`Full Lagoon XR sample ${act.id} expected XR-lite L0 (xrLevel=0), got ${snap.spectacle?.xrLevel}`);
    }
    const activePrograms = snap.spectacle?.activePrograms ?? [];
    if (!activePrograms.includes(act.expectedProgram)) {
      throw new Error(`Full Lagoon XR sample ${act.id} expected active program "${act.expectedProgram}", got ${JSON.stringify(activePrograms)}`);
    }
    peakSamples.push(snap);
  }

  // 3b. M10: Clone the exact Lagoon Nocturne handoff with ONLY the 4 effect subsystems stripped (keeping
  //     identical Lagoon waterfront venue, 48-head / 6-laser / 3-LED barge rig, cues, and 360 s take)
  //     to MEASURE the real effects-suppressed Lagoon base across all 5 acts (no arithmetic estimation!).
  const baseWalkId = `${walkId}_base`;
  await page.evaluate(async ({ srcId, dstId }) => {
    const db = await new Promise((resolveDb, rejectDb) => {
      const req = indexedDB.open('stageforge-asset-cache', 1);
      req.onsuccess = () => resolveDb(req.result);
      req.onerror = () => rejectDb(req.error);
    });
    const record = await new Promise((resolveRec, rejectRec) => {
      const tx = db.transaction('xrHandoff', 'readonly');
      const r = tx.objectStore('xrHandoff').get(srcId);
      r.onsuccess = () => resolveRec(r.result);
      r.onerror = () => rejectRec(r.error);
    });
    if (!record) throw new Error(`Missing XR handoff record ${srcId}`);
    const parsed = JSON.parse(record.showJson);
    if (parsed.spectacle) {
      parsed.spectacle = {
        mode: parsed.spectacle.mode ?? 'preview-only',
        version: parsed.spectacle.version ?? 1,
        seed: parsed.spectacle.seed ?? 1,
        environment: parsed.spectacle.environment,
      };
    }
    if (Array.isArray(parsed.cues)) {
      for (const cue of parsed.cues) delete cue.spectacle;
    }
    if (Array.isArray(parsed.timeline?.events)) {
      for (const ev of parsed.timeline.events) delete ev.spectacle;
    }
    const baseJson = JSON.stringify(parsed);
    const bytes = new TextEncoder().encode(baseJson);
    const digestBuf = await crypto.subtle.digest('SHA-256', bytes);
    const showSha256 = Array.from(new Uint8Array(digestBuf), (b) => b.toString(16).padStart(2, '0')).join('');
    const baseRec = {
      ...record,
      id: dstId,
      showJson: baseJson,
      showSha256,
      assetDigests: [],
      createdAt: Date.now(),
    };
    await new Promise((resolvePut, rejectPut) => {
      const tx = db.transaction('xrHandoff', 'readwrite');
      tx.objectStore('xrHandoff').put(baseRec);
      tx.oncomplete = () => resolvePut();
      tx.onerror = () => rejectPut(tx.error);
    });
    db.close();
  }, { srcId: walkId, dstId: baseWalkId });

  await enterXrShow(page, `${baseUrl}/xr-show.html?walk=${baseWalkId}&probe&no-sw`, 'venue');
  const baseSamples = [];
  for (const act of acts) {
    await page.evaluate((sec) => {
      window.stageforgeXrShowProbe.seekToSeconds(sec);
    }, act.sampleSec);
    const snap = await sampleFreshStereoFrames(page, 4);
    const subs = snap.spectacle?.subsystems ?? [];
    if (subs.length !== 1 || subs[0] !== 'venue') {
      throw new Error(`Effects-suppressed Lagoon base expected subsystems=['venue'], got ${JSON.stringify(subs)}`);
    }
    baseSamples.push(snap);
  }

  // Clean up temporary base handoff record from IndexedDB
  await page.evaluate(async (dstId) => {
    const db = await new Promise((resolveDb) => {
      const req = indexedDB.open('stageforge-asset-cache', 1);
      req.onsuccess = () => resolveDb(req.result);
      req.onerror = () => resolveDb(null);
    });
    if (!db) return;
    await new Promise((resolveDel) => {
      const tx = db.transaction('xrHandoff', 'readwrite');
      tx.objectStore('xrHandoff').delete(dstId);
      tx.oncomplete = () => resolveDel();
      tx.onerror = () => resolveDel();
    });
    db.close();
  }, baseWalkId);

  const lagoonActs = acts.map((act, i) => {
    const peak = peakSamples[i];
    const base = baseSamples[i];
    return {
      ...act,
      views: peak.views,
      xrLevel: peak.spectacle?.xrLevel ?? 'suppressed',
      peakEyeCalls: peak.maxEyeCalls,
      peakEyeTriangles: peak.maxEyeTriangles,
      measuredBaseEyeCalls: base.maxEyeCalls,
      measuredBaseEyeTriangles: base.maxEyeTriangles,
      observedEffectsDeltaCalls: peak.maxEyeCalls - base.maxEyeCalls,
      observedEffectsDeltaTriangles: peak.maxEyeTriangles - base.maxEyeTriangles,
      spectacleSubsystems: peak.spectacle?.subsystems ?? [],
      activePrograms: peak.spectacle?.activePrograms ?? [],
    };
  });

  await context.close();
  return { debugRenderer: xrDebugRenderer, studioDebugRenderer: debugRenderer, signalTower, detroitAct5, lagoonActs };
}

/**
 * Pack a single raw WebGL RGBA frame (`width x height`) into full-precision IEEE-754 `Float64Array`
 * linear RGB averages for the canonical 8x8 luminance grid + whole frame (`H1`: zero Float32 quantization!).
 */
const CANONICAL_GRID_COLS = 8;
const CANONICAL_GRID_ROWS = 8;
const CANONICAL_GRID_CELLS = CANONICAL_GRID_COLS * CANONICAL_GRID_ROWS;
const CANONICAL_GRID_STRIDE = (1 + CANONICAL_GRID_CELLS) * 3; // whole(r,g,b) + 64 cells(r,g,b) = 195 float64s/frame
const SRGB_TO_LINEAR_LUT = (() => {
  const lut = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    lut[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  return lut;
})();

function packRgbaFrameIntoFloat64Grid(pixels, width, height, targetFloat64, frameIndex) {
  const sumR = new Float64Array(CANONICAL_GRID_CELLS);
  const sumG = new Float64Array(CANONICAL_GRID_CELLS);
  const sumB = new Float64Array(CANONICAL_GRID_CELLS);
  const counts = new Uint32Array(CANONICAL_GRID_CELLS);
  let tR = 0, tG = 0, tB = 0;
  for (let y = 0; y < height; y++) {
    const cy = Math.min(CANONICAL_GRID_ROWS - 1, Math.floor(((height - 1 - y) * CANONICAL_GRID_ROWS) / height));
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x++) {
      const cx = Math.min(CANONICAL_GRID_COLS - 1, Math.floor((x * CANONICAL_GRID_COLS) / width));
      const idx = rowOff + x * 4;
      const r = SRGB_TO_LINEAR_LUT[pixels[idx]];
      const g = SRGB_TO_LINEAR_LUT[pixels[idx + 1]];
      const b = SRGB_TO_LINEAR_LUT[pixels[idx + 2]];
      const cell = cy * CANONICAL_GRID_COLS + cx;
      sumR[cell] += r;
      sumG[cell] += g;
      sumB[cell] += b;
      counts[cell]++;
      tR += r;
      tG += g;
      tB += b;
    }
  }
  const base = frameIndex * CANONICAL_GRID_STRIDE;
  const totalPx = width * height;
  targetFloat64[base] = tR / totalPx;
  targetFloat64[base + 1] = tG / totalPx;
  targetFloat64[base + 2] = tB / totalPx;
  for (let c = 0; c < CANONICAL_GRID_CELLS; c++) {
    const cnt = Math.max(1, counts[c]);
    const o = base + (1 + c) * 3;
    targetFloat64[o] = sumR[c] / cnt;
    targetFloat64[o + 1] = sumG[c] / cnt;
    targetFloat64[o + 2] = sumB[c] / cnt;
  }
}

function analyzePackedLinearGrid(base64Float64, totalFrames, analyzeRollingFlashRate) {
  const buf = Buffer.from(base64Float64, 'base64');
  const f64 = new Float64Array(buf.buffer, buf.byteOffset, buf.byteLength / 8);
  if (f64.length !== totalFrames * CANONICAL_GRID_STRIDE) {
    throw new Error(`Packed Float64 8x8 luminance grid length mismatch: got ${f64.length}, expected ${totalFrames * CANONICAL_GRID_STRIDE}`);
  }
  const makeMetric = (r, g, b) => {
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const s = r + g + b;
    return { y, r, g, b, redRatio: s > 1e-6 ? r / s : 0, redMetric: Math.max(0, (r - g - b) * 320) };
  };
  const samples = new Array(totalFrames);
  for (let f = 0; f < totalFrames; f++) {
    const base = f * CANONICAL_GRID_STRIDE;
    const whole = makeMetric(f64[base], f64[base + 1], f64[base + 2]);
    const cells = new Array(CANONICAL_GRID_CELLS);
    for (let c = 0; c < CANONICAL_GRID_CELLS; c++) {
      const o = base + (1 + c) * 3;
      cells[c] = makeMetric(f64[o], f64[o + 1], f64[o + 2]);
    }
    samples[f] = {
      timeMs: (f * 1000) / 60,
      grid: { cols: CANONICAL_GRID_COLS, rows: CANONICAL_GRID_ROWS, whole, cells },
    };
  }
  return analyzeRollingFlashRate(samples);
}

async function runFull360sDoubleExport(browser, baseUrl, analyzeRollingFlashRate) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
  await page.goto(`${baseUrl}/?probe&no-sw`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => Boolean(window.stageforgeProbe?.createOfflineExportHostForTest && window.stageforgeProbe?.loadOfflineExportKit),
    undefined,
    { timeout: 30_000 },
  );

  // Open Lagoon Nocturne via Show Files (without pressing Play — verifies ordinary authored audio resolution too!)
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  await page.getByTestId('show-files-open-lagoon-nocturne').click();
  await page.waitForFunction(() => {
    const e = window.stageforgeProbe?.getOfflineSessionHost?.();
    const subs = e?.spectacle?.getStats?.()?.subsystems ?? [];
    return window.stageforgeProbe?.rig?.()?.name === 'Lagoon Nocturne'
      && subs.includes('venue') && subs.includes('flames') && subs.includes('fountains')
      && subs.includes('fireworks') && subs.includes('drones');
  }, undefined, { timeout: 30_000 });
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 14, 48], [0, 16, -42], 54));

  // Execute BOTH consecutive full 360 s @ 60 fps (21,600 frames x 2) passes through the PRODUCTION
  // `qualifyOfflineFrameSequence` with `includeAudio: true` (`H2`: exact shared resolution ledger,
  // DemoScore + boom mix, per-frame OfflineAudioAnalyzer, OfflineClock, OfflineRenderSession,
  // prewarmGovernor, applyShowStateAtMs, v23 camera track, full-scene renderOfflineFrame, and
  // authored cue-final-blackout at 358-360 s).
  const raw = await page.evaluate(async () => {
    const gpuRenderer = window.stageforgeProbe.graphicsProbe().debugRenderer ?? 'unknown';
    const { offlineExport } = await window.stageforgeProbe.loadOfflineExportKit();
    const TOTAL_FRAMES = 360 * 60;
    const W = 640;
    const H = 360;
    const COLS = 8;
    const ROWS = 8;
    const CELLS = COLS * ROWS;
    const STRIDE = (1 + CELLS) * 3;

    // Exact sRGB -> linear LUT matching src/engine/renderProbe.ts `srgbChannelToLinear`
    const lut = new Float64Array(256);
    for (let i = 0; i < 256; i++) {
      const c = i / 255;
      lut[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }

    const runPass = async (collectLuminance) => {
      const t0 = performance.now();
      const host = window.stageforgeProbe.createOfflineExportHostForTest();
      const frameHashes = new Uint8Array(TOTAL_FRAMES * 32);
      // H1: Use full-precision Float64Array so boundary luminance steps (e.g. exact 0.1000) never suffer Float32 rounding loss!
      const packedGrid = collectLuminance ? new Float64Array(TOTAL_FRAMES * STRIDE) : null;
      const sumR = new Float64Array(CELLS);
      const sumG = new Float64Array(CELLS);
      const sumB = new Float64Array(CELLS);
      const counts = new Uint32Array(CELLS);

      let litFrames = 0;
      let blackoutNonZeroFrames = 0;
      let blackoutFramesChecked = 0;

      const BATCH = 16;
      const batchBufs = Array.from({ length: BATCH }, () => new Uint8Array(W * H * 4));
      let batchPending = [];

      const flushBatch = async () => {
        if (!batchPending.length) return;
        const resolved = await Promise.all(batchPending.map((item) => item.promise));
        for (let k = 0; k < resolved.length; k++) {
          frameHashes.set(new Uint8Array(resolved[k]), batchPending[k].frameIdx * 32);
        }
        batchPending = [];
      };

      const seq = await offlineExport.qualifyOfflineFrameSequence(host, {
        durationMs: 360_000,
        fpsPreset: '60',
        width: W,
        height: H,
        includeAudio: true,
        useShowCameraTrack: true,
        onPreEncodeFrame: async ({ frameIndex, nowMs, pixels }) => {
          const slot = batchPending.length;
          batchBufs[slot].set(pixels);
          batchPending.push({ frameIdx: frameIndex, promise: crypto.subtle.digest('SHA-256', batchBufs[slot]) });
          if (batchPending.length >= BATCH) await flushBatch();

          // Authored cue-final-blackout starts at 358,000 ms (NOT forced by script — verified directly from rendered output!)
          let nonZero = false;
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] | pixels[i + 1] | pixels[i + 2]) { nonZero = true; break; }
          }
          if (nowMs >= 358_000) {
            blackoutFramesChecked++;
            if (nonZero) blackoutNonZeroFrames++;
          } else if (nonZero) {
            litFrames++;
          }

          if (packedGrid) {
            sumR.fill(0); sumG.fill(0); sumB.fill(0); counts.fill(0);
            let tR = 0, tG = 0, tB = 0;
            for (let y = 0; y < H; y++) {
              const cy = Math.min(ROWS - 1, Math.floor(((H - 1 - y) * ROWS) / H));
              const rowOff = y * W * 4;
              for (let x = 0; x < W; x++) {
                const cx = Math.min(COLS - 1, Math.floor((x * COLS) / W));
                const idx = rowOff + x * 4;
                const r = lut[pixels[idx]], g = lut[pixels[idx + 1]], b = lut[pixels[idx + 2]];
                const cell = cy * COLS + cx;
                sumR[cell] += r; sumG[cell] += g; sumB[cell] += b; counts[cell]++;
                tR += r; tG += g; tB += b;
              }
            }
            const base = frameIndex * STRIDE;
            packedGrid[base] = tR / (W * H);
            packedGrid[base + 1] = tG / (W * H);
            packedGrid[base + 2] = tB / (W * H);
            for (let c = 0; c < CELLS; c++) {
              const cnt = Math.max(1, counts[c]);
              const o = base + (1 + c) * 3;
              packedGrid[o] = sumR[c] / cnt;
              packedGrid[o + 1] = sumG[c] / cnt;
              packedGrid[o + 2] = sumB[c] / cnt;
            }
          }
        },
      });

      await flushBatch();
      const sequenceDigest = Array.from(
        new Uint8Array(await crypto.subtle.digest('SHA-256', frameHashes)),
        (b) => b.toString(16).padStart(2, '0'),
      ).join('');

      let packedBase64 = null;
      if (packedGrid) {
        const u8 = new Uint8Array(packedGrid.buffer);
        let bin = '';
        for (let i = 0; i < u8.length; i += 32768) {
          bin += String.fromCharCode(...u8.subarray(i, Math.min(u8.length, i + 32768)));
        }
        packedBase64 = btoa(bin);
      }

      return {
        elapsedMs: Math.round(performance.now() - t0),
        frameCount: seq.frameCount,
        audioKind: seq.audioKind,
        boomMixReport: seq.boomMixReport,
        sequenceDigest,
        frameHashes,
        litFrames,
        blackoutFramesChecked,
        blackoutNonZeroFrames,
        packedBase64,
      };
    };

    const p1 = await runPass(true);
    const p2 = await runPass(false);

    let mismatchedFrames = 0;
    for (let f = 0; f < TOTAL_FRAMES; f++) {
      const off = f * 32;
      for (let b = 0; b < 32; b++) {
        if (p1.frameHashes[off + b] !== p2.frameHashes[off + b]) {
          mismatchedFrames++;
          break;
        }
      }
    }

    return {
      gpuRenderer,
      frameCount: p1.frameCount,
      fps: 60,
      durationSeconds: 360,
      pipeline: 'production-shared-pre-encode-audio-on-OfflineRenderSession',
      readbackResolution: `${W}x${H}`,
      flashGrid: `${COLS}x${ROWS}`,
      audioKind: p1.audioKind,
      pass2AudioKind: p2.audioKind,
      boomMixReport: p1.boomMixReport,
      pass2BoomMixReport: p2.boomMixReport,
      pass1ElapsedMs: p1.elapsedMs,
      pass2ElapsedMs: p2.elapsedMs,
      pass1SequenceSha256: p1.sequenceDigest,
      pass2SequenceSha256: p2.sequenceDigest,
      identicalPerFrameSha256: mismatchedFrames === 0 && p1.sequenceDigest === p2.sequenceDigest,
      mismatchedFrames,
      pass1LitFrames: p1.litFrames,
      pass2LitFrames: p2.litFrames,
      blackoutFramesCheckedPass1: p1.blackoutFramesChecked,
      blackoutFramesCheckedPass2: p2.blackoutFramesChecked,
      blackoutNonZeroFramesPass1: p1.blackoutNonZeroFrames,
      blackoutNonZeroFramesPass2: p2.blackoutNonZeroFrames,
      packedBase64: p1.packedBase64,
    };
  });

  await context.close();
  assertHardwareGpu(raw.gpuRenderer, '360 s export qualification');
  const rollingFlashAnalysis = analyzePackedLinearGrid(raw.packedBase64, raw.frameCount, analyzeRollingFlashRate);
  const { packedBase64: _drop, ...clean } = raw;
  return { ...clean, rollingFlashAnalysis };
}

async function runWebCodecsMp4Smoke(baseUrl) {
  // Run WebCodecs MP4 + authored DemoScore + Act 5 acoustic-boom smoke through the ORDINARY export host
  // (ZERO hostOverrides, immediately after opening Lagoon Nocturne without pressing Play — `H3` & `M13`)
  // on the OS default hardware GPU backend (D3D11 on Windows, Metal on macOS).
  const { browser, browserChannel } = await launchHardwareChrome(process.platform === 'win32' ? 'd3d11' : null);
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
    await page.goto(`${baseUrl}/?probe&no-sw`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.stageforgeProbe?.runOfflineExportForTest), undefined, { timeout: 30_000 });
    await page.getByRole('button', { name: 'Show files', exact: true }).click();
    await page.getByTestId('show-files-open-lagoon-nocturne').click();
    await page.waitForFunction(() => {
      const e = window.stageforgeProbe?.getOfflineSessionHost?.();
      const subs = e?.spectacle?.getStats?.()?.subsystems ?? [];
      return window.stageforgeProbe?.rig?.()?.name === 'Lagoon Nocturne'
        && subs.includes('venue') && subs.includes('flames') && subs.includes('fountains')
        && subs.includes('fireworks') && subs.includes('drones');
    }, undefined, { timeout: 30_000 });
    await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 14, 48], [0, 16, -42], 54));
    const res = await page.evaluate(async () => {
      const debugRenderer = window.stageforgeProbe.graphicsProbe().debugRenderer ?? 'unknown';
      const ordinaryHost = window.stageforgeProbe.createOfflineExportHostForTest();
      const openingAudioAt282 = ordinaryHost.getAudioSourceSpec(282_000);
      const mp4Smoke = await window.stageforgeProbe.runOfflineExportForTest({
        resolution: '720p',
        fpsPreset: '60',
        startMs: 282_000,
        durationMs: 3_000,
        showTitle: 'Lagoon Nocturne',
        includeAudio: true,
        useShowCameraTrack: true,
        destination: 'memory-blob',
        skipAutoDownload: true,
      });
      return {
        gpuRenderer: debugRenderer,
        startMs: 282_000,
        durationMs: 3_000,
        hostOverridesUsed: false,
        demoAudioKind: openingAudioAt282.kind,
        demoVolume: openingAudioAt282.kind === 'demo' ? (openingAudioAt282.volume ?? 0.72) : 0,
        demoBpm: openingAudioAt282.kind === 'demo' ? openingAudioAt282.bpm : null,
        demoStartStep: openingAudioAt282.kind === 'demo' ? (openingAudioAt282.startStep ?? 0) : null,
        demoEndStep: openingAudioAt282.kind === 'demo'
          ? Number(((openingAudioAt282.startStep ?? 0) + (3_000 / 1000) * (openingAudioAt282.bpm / 15)).toFixed(3))
          : null,
        container: mp4Smoke.container,
        videoCodec: mp4Smoke.videoCodec,
        audioMode: mp4Smoke.audioMode,
        width: mp4Smoke.width,
        height: mp4Smoke.height,
        frameCount: mp4Smoke.frameCount,
        totalBytes: mp4Smoke.totalBytes,
        canceled: mp4Smoke.canceled,
        boomMixReport: mp4Smoke.boomMixReport ?? null,
      };
    });
    await context.close();
    assertHardwareGpu(res.gpuRenderer, 'WebCodecs MP4 smoke');
    return { browserChannel, ...res };
  } finally {
    await browser.close();
  }
}

async function main() {
  mkdirSync(RECEIPTS_DIR, { recursive: true });
  const distManifestSha256 = computeDistManifestSha256(DIST_REAL);
  const servedEntrySha256 = computeServedEntrySha256(DIST_REAL);
  const vite = await createViteServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  const renderProbe = await vite.ssrLoadModule('/src/engine/renderProbe.ts');
  const { analyzeRollingFlashRate } = renderProbe;

  // Self-verify canonical Math.ceil boundary (7 reversals in 1 s -> 4 flashes/s > 3 Hz).
  const boundarySamples = Array.from({ length: 9 }, (_, i) => {
    const v = i % 2 === 0 ? 0 : 1;
    const m = { y: v, r: v, g: v, b: v, redRatio: 0, redMetric: 0 };
    return { timeMs: i * 125, grid: { cols: 1, rows: 1, whole: m, cells: [m] } };
  });
  const boundaryCheck = analyzeRollingFlashRate(boundarySamples);
  if (boundaryCheck.maxGeneralFlashesPerSec !== 4) {
    throw new Error(`Canonical analyzeRollingFlashRate boundary check failed: expected 4, got ${boundaryCheck.maxGeneralFlashesPerSec}`);
  }

  // H1 self-test: feed ACTUAL 640x360 RGBA pixels where ONE 80x45 cell alternates between 5 and 365 white pixels
  // (exact Delta-Y = 360/3600 = 0.1000000000000000) at 5 Hz through the exact Float64 RGBA packer & unpacker!
  const testW = 640;
  const testH = 360;
  const rgbaLow = new Uint8Array(testW * testH * 4);
  const rgbaHigh = new Uint8Array(testW * testH * 4);
  const fillCellWhitePixels = (buf, count) => {
    let written = 0;
    for (let y = 0; y < 45 && written < count; y++) {
      for (let x = 0; x < 80 && written < count; x++) {
        const idx = (y * testW + x) * 4;
        buf[idx] = 255; buf[idx + 1] = 255; buf[idx + 2] = 255; buf[idx + 3] = 255;
        written++;
      }
    }
  };
  fillCellWhitePixels(rgbaLow, 5);
  fillCellWhitePixels(rgbaHigh, 365);
  const selfTestGrid = new Float64Array(120 * CANONICAL_GRID_STRIDE);
  for (let f = 0; f < 120; f++) {
    const on = Math.floor(f / 6) % 2 === 1;
    packRgbaFrameIntoFloat64Grid(on ? rgbaHigh : rgbaLow, testW, testH, selfTestGrid, f);
  }
  const selfTestBase64 = Buffer.from(selfTestGrid.buffer).toString('base64');
  const localizedCheck = analyzePackedLinearGrid(selfTestBase64, 120, analyzeRollingFlashRate);
  if (localizedCheck.maxGeneralFlashesPerSec !== 5) {
    throw new Error(`Canonical 8x8 RGBA exact-0.10-threshold 5 Hz self-test failed: expected 5, got ${localizedCheck.maxGeneralFlashesPerSec}`);
  }

  const concertSetlist = await vite.ssrLoadModule('/src/data/concertSetlist.ts');
  const act5Spec = concertSetlist.DETROIT_CONCERT_ACTS[4];
  const act5Stage = concertSetlist.resolveConcertActStage(act5Spec);
  const expectedDetroitAct5 = {
    id: act5Spec.id,
    actIndex: 4,
    rigVenue: act5Stage.rig.venue,
    rigName: act5Stage.rig.name,
  };

  const { server, baseUrl } = await startDistServer();
  const { browser, browserChannel } = await launchHardwareChrome();
  try {
    console.log('[qualify-f6] 1/3 Measuring stereo WebXR per-eye budgets (Signal Tower, Detroit Act 5, Lagoon Nocturne 5 acts peak + real effects-suppressed base)...');
    const xr = await measureXrBudget(browser, baseUrl, expectedDetroitAct5);
    const peakLagoonCalls = Math.max(...xr.lagoonActs.map((a) => a.peakEyeCalls));
    const peakLagoonTris = Math.max(...xr.lagoonActs.map((a) => a.peakEyeTriangles));
    const peakLagoonBaseCalls = Math.max(...xr.lagoonActs.map((a) => a.measuredBaseEyeCalls));
    const peakLagoonBaseTris = Math.max(...xr.lagoonActs.map((a) => a.measuredBaseEyeTriangles));

    const xrReceipt = {
      schemaVersion: 2,
      kind: 'xr-budget-F6',
      recordedAt: new Date().toISOString(),
      baseHeadSha: getHeadSha(),
      distManifestSha256,
      servedEntrySha256,
      environment: {
        platform: `${process.platform}/${process.arch}`,
        node: process.version,
        browserChannel,
        gpuRenderer: xr.debugRenderer,
        hardwareWebGl: true,
      },
      budget: {
        maxCallsPerEye: 165,
        maxTrianglesPerEye: 420000,
        lagoonBaseTargetCallsPerEye: 155,
        lagoonBaseTargetTrianglesPerEye: 400000,
        lagoonPeakTargetCallsPerEye: 159,
        lagoonPeakTargetTrianglesPerEye: 401920,
      },
      existingScenesUnchanged: {
        signalTower: xr.signalTower,
        detroitAct5: xr.detroitAct5,
      },
      lagoonNocturne: {
        baseMeasurementMethod: 'real-effects-suppressed-lagoon-handoff',
        peakBaseEyeCalls: peakLagoonBaseCalls,
        peakBaseEyeTriangles: peakLagoonBaseTris,
        peakEyeCalls: peakLagoonCalls,
        peakEyeTriangles: peakLagoonTris,
        withinLagoonBaseTarget: peakLagoonBaseCalls <= 155 && peakLagoonBaseTris <= 400000,
        withinLagoonPeakTarget: peakLagoonCalls <= 159 && peakLagoonTris <= 401920,
        withinHardXrCeiling: peakLagoonCalls <= 165 && peakLagoonTris <= 420000,
        acts: xr.lagoonActs,
      },
    };
    // R4-L6: Verify existing scenes stay within the hard stereo WebXR ceiling (`<= 165 / 420,000`, 2 eyes).
    if (
      xr.signalTower.views !== 2
      || xr.signalTower.maxEyeCalls <= 0
      || xr.signalTower.maxEyeCalls > 165
      || xr.signalTower.maxEyeTriangles > 420000
    ) {
      throw new Error(`Existing scene Signal Tower exceeded XR ceiling (<=165 / 420,000): ${JSON.stringify(xr.signalTower)}`);
    }
    if (
      xr.detroitAct5.views !== 2
      || xr.detroitAct5.maxEyeCalls <= 0
      || xr.detroitAct5.maxEyeCalls > 165
      || xr.detroitAct5.maxEyeTriangles > 420000
    ) {
      throw new Error(`Existing scene Detroit Act 5 exceeded XR ceiling (<=165 / 420,000): ${JSON.stringify(xr.detroitAct5)}`);
    }
    // M10: Enforce ALL THREE Lagoon XR limits BEFORE writing any receipt (`R4-L8`)!
    if (!xrReceipt.lagoonNocturne.withinLagoonBaseTarget) {
      throw new Error(`Lagoon XR base exceeded target (<=155 / 400,000): ${peakLagoonBaseCalls} calls / ${peakLagoonBaseTris} tris`);
    }
    if (!xrReceipt.lagoonNocturne.withinLagoonPeakTarget) {
      throw new Error(`Lagoon XR peak exceeded target (<=159 / 401,920): ${peakLagoonCalls} calls / ${peakLagoonTris} tris`);
    }
    if (!xrReceipt.lagoonNocturne.withinHardXrCeiling) {
      throw new Error(`Lagoon XR peak exceeded hard ceiling (<=165 / 420,000): ${peakLagoonCalls} calls / ${peakLagoonTris} tris`);
    }

    console.log('[qualify-f6] 2/3 Running real WebCodecs MP4 + authored DemoScore + Act 5 finale boom smoke (720p @ 60 fps / 282-285 s, ordinary host)...');
    const webCodecsMp4Smoke = await runWebCodecsMp4Smoke(baseUrl);
    console.log(`[qualify-f6] WebCodecs MP4 smoke: ${webCodecsMp4Smoke.container} ${webCodecsMp4Smoke.videoCodec} ${webCodecsMp4Smoke.width}x${webCodecsMp4Smoke.height} ${webCodecsMp4Smoke.frameCount}f ${webCodecsMp4Smoke.totalBytes}B (${webCodecsMp4Smoke.audioMode}, booms=${webCodecsMp4Smoke.boomMixReport?.mixed ?? 0})`);
    if (
      webCodecsMp4Smoke.canceled
      || webCodecsMp4Smoke.container !== 'mp4'
      || !/^avc1\./.test(webCodecsMp4Smoke.videoCodec)
      || webCodecsMp4Smoke.audioMode !== 'aac'
      || webCodecsMp4Smoke.demoAudioKind !== 'demo'
      // R7-L4: Require unmuted authored DemoScore volume (> 0) spanning audible voices past step 32.
      || !(typeof webCodecsMp4Smoke.demoVolume === 'number' && webCodecsMp4Smoke.demoVolume > 0)
      || !(typeof webCodecsMp4Smoke.demoStartStep === 'number' && webCodecsMp4Smoke.demoStartStep >= 0 && webCodecsMp4Smoke.demoStartStep < 1024)
      // R6-L6: DemoScore intro steps [0, 32) are silent; require the smoke window to span active musical voices (> step 32).
      || !(typeof webCodecsMp4Smoke.demoEndStep === 'number' && webCodecsMp4Smoke.demoEndStep > 32)
      || webCodecsMp4Smoke.width !== 1280
      || webCodecsMp4Smoke.height !== 720
      || webCodecsMp4Smoke.frameCount !== 180
      || webCodecsMp4Smoke.totalBytes < 10_000
      || !(webCodecsMp4Smoke.boomMixReport && webCodecsMp4Smoke.boomMixReport.mixed > 0)
    ) {
      throw new Error(`WebCodecs MP4 finale smoke failed strict contract: ${JSON.stringify(webCodecsMp4Smoke)}`);
    }

    console.log('[qualify-f6] 3/3 Running full 360 s / 60 fps (21,600 frames x 2) production audio-on OfflineRenderSession qualification + canonical 8x8 renderProbe flash analysis...');
    const exp = await runFull360sDoubleExport(browser, baseUrl, analyzeRollingFlashRate);
    const expReceipt = {
      schemaVersion: 3,
      kind: 'wave-f-export-qualification',
      recordedAt: new Date().toISOString(),
      baseHeadSha: getHeadSha(),
      distManifestSha256,
      servedEntrySha256,
      show: 'Lagoon Nocturne (360 s / 5 Acts)',
      flashAnalyzerSource: 'src/engine/renderProbe.ts#analyzeRollingFlashRate',
      environment: {
        platform: `${process.platform}/${process.arch}`,
        node: process.version,
        browserChannel,
        gpuRenderer: exp.gpuRenderer,
        hardwareWebGl: true,
      },
      ...exp,
      webCodecsMp4Smoke,
      flashSafeUnder3Hz:
        exp.rollingFlashAnalysis.maxGeneralFlashesPerSec <= 3
        && exp.rollingFlashAnalysis.maxRedFlashesPerSec <= 3
        && exp.rollingFlashAnalysis.maxWholeFrameFlashesPerSec <= 3,
      litFramesExact:
        exp.pass1LitFrames === 21480
        && exp.pass2LitFrames === 21480,
      blackoutExactZero:
        exp.blackoutFramesCheckedPass1 === 120
        && exp.blackoutFramesCheckedPass2 === 120
        && exp.blackoutNonZeroFramesPass1 === 0
        && exp.blackoutNonZeroFramesPass2 === 0,
    };

    // Validate ALL export & boom assertions across BOTH passes BEFORE writing either receipt (`R4-L7` / `R4-L8`).
    if (!expReceipt.identicalPerFrameSha256) throw new Error(`Double 360 s export mismatch: ${exp.mismatchedFrames} frames`);
    if (!expReceipt.litFramesExact) throw new Error(`Expected 21,480 lit pre-blackout frames on both passes, got ${exp.pass1LitFrames}/${exp.pass2LitFrames}`);
    if (!expReceipt.flashSafeUnder3Hz) throw new Error(`Canonical 8x8 flash rate exceeded 3 Hz: ${JSON.stringify(exp.rollingFlashAnalysis)}`);
    if (!expReceipt.blackoutExactZero) throw new Error(`Blackout check failed: nonZero=${exp.blackoutNonZeroFramesPass1}/${exp.blackoutNonZeroFramesPass2} checked=${exp.blackoutFramesCheckedPass1}/${exp.blackoutFramesCheckedPass2}`);
    const p1Booms = exp.boomMixReport;
    const p2Booms = exp.pass2BoomMixReport;
    if (
      exp.audioKind !== 'demo'
      || exp.pass2AudioKind !== 'demo'
      || !p1Booms || !p2Booms
      || !p1Booms.enabled || !p2Booms.enabled
      || p1Booms.booms !== 600 || p1Booms.mixed !== 600 || p1Booms.droppedOutOfRange !== 0
      || p2Booms.booms !== 600 || p2Booms.mixed !== 600 || p2Booms.droppedOutOfRange !== 0
    ) {
      throw new Error(`360 s audio-on qualification expected demo audio + exact 600/600 booms on BOTH passes, got audioKind=${exp.audioKind}/${exp.pass2AudioKind}, p1=${JSON.stringify(p1Booms)}, p2=${JSON.stringify(p2Booms)}`);
    }

    // R4-L8 / R5-L7 / R6-L3: Stage BOTH receipts to sibling temp files first and back up the first receipt before
    // renaming so a failure on the second rename rolls back the first and NEVER leaves a mixed-generation pair.
    const xrOutPath = join(RECEIPTS_DIR, 'xr-budget-F6.json');
    const expOutPath = join(RECEIPTS_DIR, 'wave-f-export-qualification.json');
    const xrTmpPath = `${xrOutPath}.tmp.${process.pid}`;
    const expTmpPath = `${expOutPath}.tmp.${process.pid}`;
    const xrBakPath = `${xrOutPath}.bak.${process.pid}`;
    let xrMoved = false;
    let hadXrBak = false;
    try {
      writeFileSync(xrTmpPath, JSON.stringify(xrReceipt, null, 2) + '\n', 'utf8');
      writeFileSync(expTmpPath, JSON.stringify(expReceipt, null, 2) + '\n', 'utf8');
      if (existsSync(xrOutPath)) {
        renameSync(xrOutPath, xrBakPath);
        hadXrBak = true;
      }
      renameSync(xrTmpPath, xrOutPath);
      xrMoved = true;
      renameSync(expTmpPath, expOutPath);
    } catch (err) {
      if (xrMoved) {
        try {
          rmSync(xrOutPath, { force: true });
          if (hadXrBak && existsSync(xrBakPath)) renameSync(xrBakPath, xrOutPath);
        } catch { /* preserve original error */ }
      } else if (hadXrBak && existsSync(xrBakPath) && !existsSync(xrOutPath)) {
        try { renameSync(xrBakPath, xrOutPath); } catch { /* ignore */ }
      }
      rmSync(xrTmpPath, { force: true });
      rmSync(expTmpPath, { force: true });
      throw err;
    }
    // R7-L1: Delete the XR backup ONLY after BOTH receipts have committed (outside the rollback handler).
    if (hadXrBak) {
      try { rmSync(xrBakPath, { force: true }); } catch { /* best-effort cleanup after commit */ }
    }
    console.log(`[qualify-f6] Wrote ${xrOutPath}: Lagoon peak ${peakLagoonCalls} calls / ${peakLagoonTris} tris per eye (measured base ${peakLagoonBaseCalls} / ${peakLagoonBaseTris})`);
    console.log(`[qualify-f6] Wrote ${expOutPath}: ${exp.frameCount}x2 frames, mismatched=${exp.mismatchedFrames}, lit=${exp.pass1LitFrames}/${exp.pass2LitFrames}, flash8x8=${JSON.stringify(exp.rollingFlashAnalysis)}, blackoutNonZero=${exp.blackoutNonZeroFramesPass1}/${exp.blackoutNonZeroFramesPass2}, booms=${p1Booms.mixed}/${p2Booms.mixed}, mp4=${webCodecsMp4Smoke.totalBytes}B`);
  } finally {
    await browser.close();
    server.close();
    await vite.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
