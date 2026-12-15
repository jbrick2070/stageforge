#!/usr/bin/env node
/**
 * Sprint F6 (`FL15` / `EL8`): Real-hardware 3-machine GPU perf matrix benchmark on the
 * Flagship Show "Lagoon Nocturne" (Act 5 Grand Finale — all Wave F systems firing simultaneously:
 * Lagoon waterfront venue + 48 flames + 64 fountains + 32 water lights + 600-shell fireworks + 1,000 drones
 * + 48 moving heads + 6 lasers + 3 LED surfaces [1 main + 2 side wings]) across 1920x1080, 2560x1440,
 * and 3840x2160 using ABBA paired ordering (Balanced -> Cinematic -> Cinematic -> Balanced).
 *
 * Usage:
 *   node scripts/bench-wave-f-matrix.mjs --url http://127.0.0.1:4175/?probe&no-sw --profile rtx4060
 */
import { createHash } from 'node:crypto';
import { chromium } from '@playwright/test';

const WAVE_F_MAX_VENUE_GEOMETRY_BYTES = 8 * 1024 * 1024;
const SOFTWARE_GPU_RE = /\b(SwiftShader|llvmpipe|softpipe|lavapipe|Software|Basic Render Driver)\b|Mesa\/X\.org|Google Inc\.\s*\(Google\)/i;
const MASKED_GPU_RE = /^(unknown|WebKit WebGL|Mozilla|ANGLE|WebGL(\s+[\d.]+)?|Intel|Apple|NVIDIA|AMD)$/i;
const KNOWN_HW_GPU_RE = /\b(NVIDIA\s+GeForce|GeForce\s+(RTX|GTX)|RTX\s+\d|GTX\s+\d|Quadro\b|Radeon\b|Intel\s*\(R\)\s*(UHD|Iris|HD|Arc)|Intel\s+Arc\s+[A-Z]\d|Apple\s+(M\d|GPU|A\d)|Adreno\s*\(TM\)\s*\d|Mali-[GT]\d|PowerVR\b)/i;
const PROFILE_GPU_EXPECTATIONS = {
  rtx4060: { gpuRe: /\bRTX\s+4060\s+Laptop\s+GPU\b/i, backendRe: /\b(Direct3D11|D3D11)\b/i },
  rtx5080: { gpuRe: /\bRTX\s+5080\s+Laptop\s+GPU\b/i, backendRe: /\b(Direct3D11|D3D11)\b/i },
  applem6: { gpuRe: /\bApple\s+M6\b/i, backendRe: /\bMetal\b/i },
};

function assertHardwareGpu(renderer, profile = null) {
  const clean = typeof renderer === 'string' ? renderer.trim() : '';
  if (!clean || MASKED_GPU_RE.test(clean) || SOFTWARE_GPU_RE.test(clean) || !KNOWN_HW_GPU_RE.test(clean)) {
    throw new Error(`Refusing hardware GPU benchmark on unidentifiable/masked/software renderer: "${renderer}"`);
  }
  if (profile !== null) {
    const spec = PROFILE_GPU_EXPECTATIONS[profile];
    if (!spec) {
      throw new Error(`Unknown hardware GPU profile "--profile ${profile}" (valid: ${Object.keys(PROFILE_GPU_EXPECTATIONS).join(', ')})`);
    }
    if (!spec.gpuRe.test(clean) || !spec.backendRe.test(clean)) {
      throw new Error(`Profile "--profile ${profile}" does not match actual WebGL hardware renderer/backend: "${clean}"`);
    }
  }
  return clean;
}

/** Resolve the exact deployment directory URL (preserving subpath deployments like `/stageforge` and `/stageforge/`, R4-M8/R5-L9). */
function getTargetBaseUrl(rawUrl) {
  const u = new URL(rawUrl);
  const path = u.pathname;
  if (path.endsWith('/')) return `${u.origin}${path}`;
  const lastSeg = path.slice(path.lastIndexOf('/') + 1);
  // Treat extensionless last path segments (e.g., `/stageforge`) as deployment directories rather than root files.
  const dirPath = lastSeg && !lastSeg.includes('.') ? `${path}/` : path.replace(/\/[^/]*$/, '/');
  return `${u.origin}${dirPath}`;
}

/** H5 / R4-M8: Hash the exact HTML + startup entry assets served under `targetUrl`'s deployment path. */
async function computeServedEntrySha256(page, rawTargetUrl) {
  const baseUrl = getTargetBaseUrl(rawTargetUrl);
  const hash = createHash('sha256');
  const htmlFiles = ['index.html', 'xr-show.html'];
  const assetEntries = new Map();
  for (const rel of htmlFiles) {
    const htmlUrl = new URL(rel, baseUrl).href;
    const resp = await page.request.get(htmlUrl);
    if (!resp.ok()) throw new Error(`Failed to fetch ${htmlUrl} for build digest (${resp.status()})`);
    const body = await resp.body();
    hash.update(`${rel}:${createHash('sha256').update(body).digest('hex')}\n`);
    const text = body.toString('utf8');
    for (const m of text.matchAll(/(?:src|href)=["']([^"']+\.(?:js|css))["']/g)) {
      const resolved = new URL(m[1], htmlUrl);
      const assetIdx = resolved.pathname.indexOf('/assets/');
      if (assetIdx === -1) continue;
      const key = resolved.pathname.slice(assetIdx + 1);
      if (!assetEntries.has(key)) assetEntries.set(key, resolved.href);
    }
  }
  for (const rel of [...assetEntries.keys()].sort()) {
    const assetUrl = assetEntries.get(rel);
    const resp = await page.request.get(assetUrl);
    if (!resp.ok()) throw new Error(`Failed to fetch ${assetUrl} for build digest (${resp.status()})`);
    const body = await resp.body();
    hash.update(`${rel}:${createHash('sha256').update(body).digest('hex')}\n`);
  }
  return hash.digest('hex');
}

function parseArg(flag, fallback = null) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && idx + 1 < process.argv.length ? process.argv[idx + 1] : fallback;
}

const PROFILE_LABELS = {
  rtx4060: 'RTX 4060 Laptop GPU (Windows D3D11)',
  rtx5080: 'RTX 5080 Laptop GPU (Windows D3D11)',
  applem6: 'Apple M6 (macOS Metal ANGLE)',
};
const portArg = parseArg('--port', null);
const profileArg = parseArg('--profile', null);
const targetUrl = parseArg('--url', portArg ? `http://127.0.0.1:${portArg}/?probe&no-sw` : 'http://127.0.0.1:4173/?probe&no-sw');
const machineLabel = (profileArg && PROFILE_LABELS[profileArg]) || parseArg('--label', `${process.platform}/${process.arch}`);
const warmupFrames = Number(parseArg('--warmup', '25'));
const sampleFrames = Number(parseArg('--samples', '45'));

const RESOLUTIONS = [
  { id: '1080p', width: 1920, height: 1080 },
  { id: '1440p', width: 2560, height: 1440 },
  { id: '4k', width: 3840, height: 2160 },
];

const MODE_DEFS = {
  balanced: { id: 'balanced', preset: 'balanced', depthFx: false, contactAo: false, heroShadows: false },
  cinematic: { id: 'cinematic', preset: 'cinematic', depthFx: true, contactAo: true, heroShadows: true },
};
const ABBA_ORDER = ['balanced', 'cinematic', 'cinematic', 'balanced'];

const launchArgs = [
  '--ignore-gpu-blocklist',
  '--enable-webgl',
  '--disable-gpu-vsync',
];
if (process.platform === 'win32') {
  launchArgs.push('--use-gl=angle', '--use-angle=d3d11');
} else if (process.platform === 'darwin') {
  launchArgs.push('--use-gl=angle', '--use-angle=metal');
}

function median(values) {
  const clean = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 === 1 ? clean[mid] : (clean[mid - 1] + clean[mid]) * 0.5;
}

const r3 = (v) => (v === null || v === undefined ? null : Number(v.toFixed(3)));

async function openLagoonNocturneAct5(page) {
  const showFilesBtn = page.getByRole('button', { name: 'Show files', exact: true });
  await showFilesBtn.waitFor({ state: 'visible', timeout: 30_000 });
  await showFilesBtn.click();
  const lagoonBtn = page.getByTestId('show-files-open-lagoon-nocturne');
  await lagoonBtn.waitFor({ state: 'visible', timeout: 15_000 });
  await lagoonBtn.click();

  await page.waitForFunction(
    () => {
      const e = window.stageforgeProbe?.getOfflineSessionHost?.();
      const subs = e?.spectacle?.getStats?.()?.subsystems ?? [];
      return window.stageforgeProbe?.rig?.()?.name === 'Lagoon Nocturne'
        && subs.includes('venue')
        && subs.includes('flames')
        && subs.includes('fountains')
        && subs.includes('fireworks')
        && subs.includes('drones');
    },
    null,
    { timeout: 30_000 },
  );

  // M11: Seek through the REAL take to Act 5 Grand Finale (click chapter button -> seekTake(280_000) ->
  // apply authored resolveTakeFrame look at 320_000 ms, ZERO manual opening-look patches!) and pin the
  // spectacle show clock to 320_000 ms so all systems fire identically across runs and GPUs.
  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
  const act5Chapter = page.getByTestId('spectacle-chapter-280000');
  await act5Chapter.waitFor({ state: 'visible', timeout: 15_000 });
  await act5Chapter.click();
  await page.waitForFunction(
    () => window.stageforgeProbe?.activeCueId?.() === 'cue-act5-grand-finale',
    null,
    { timeout: 15_000 },
  );
  // Close Spectacle drawer so the full viewport is unobstructed for exact 1080p/1440p/4K canvas sizing.
  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();

  const verifiedAct5 = await page.evaluate(async () => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    await engine.spectacle.ready();
    const { offlineExport } = await window.stageforgeProbe.loadOfflineExportKit();
    const host = window.stageforgeProbe.createOfflineExportHostForTest();
    offlineExport.beginOfflineTakeVisuals(host.getTakeVisuals()).apply(320_000);
    const baseClock = engine.spectacleShowClock?.current;
    engine.spectacleShowClock = {
      current: {
        playhead: () => 320_000,
        timeline: baseClock?.timeline,
      },
    };
    window.stageforgeProbe.setCameraPose([0, 14, 48], [0, 18, -42], 54);
    window.stageforgeProbe.resetParticles(42);
    // Let one live frame evaluate at 320_000 ms so spectacle.getStats().activePrograms reflects Act 5.
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const st = engine.currentState;
    const stats = engine.spectacle?.getStats?.() ?? null;
    return {
      activeCueId: window.stageforgeProbe.activeCueId(),
      laserPattern: st?.laser?.pattern ?? null,
      laserBeamCount: st?.laser?.beamCount ?? 0,
      ledVisualMode: st?.led?.visualMode ?? null,
      activePrograms: stats?.activePrograms ?? [],
    };
  });

  if (
    verifiedAct5.activeCueId !== 'cue-act5-grand-finale'
    || verifiedAct5.laserPattern !== 'starburst'
    || verifiedAct5.laserBeamCount !== 16
    || verifiedAct5.ledVisualMode !== 'tunnel'
    || !verifiedAct5.activePrograms.includes('prog-act5-grand-finale')
  ) {
    throw new Error(`Act 5 Grand Finale authored state verification failed: ${JSON.stringify(verifiedAct5)}`);
  }
  return verifiedAct5;
}

async function setExactCanvasSize(page, targetW, targetH) {
  const readGlSize = () => page.evaluate(() => {
    const gl = window.stageforgeProbe.getOfflineSessionHost().renderer.getContext();
    const gp = window.stageforgeProbe.graphicsProbe().drawingBufferSize;
    return {
      width: gl.drawingBufferWidth,
      height: gl.drawingBufferHeight,
      canvasWidth: gp?.width ?? 0,
      canvasHeight: gp?.height ?? 0,
    };
  });
  await page.setViewportSize({ width: targetW, height: targetH });
  await page.waitForTimeout(150);
  const measured = await readGlSize();
  const chromeW = Math.max(0, targetW - measured.width);
  const chromeH = Math.max(0, targetH - measured.height);
  if (chromeW > 0 || chromeH > 0) {
    await page.setViewportSize({ width: targetW + chromeW, height: targetH + chromeH });
    await page.waitForTimeout(200);
  }
  const verified = await readGlSize();
  if (
    verified.width !== targetW
    || verified.height !== targetH
    || verified.canvasWidth !== targetW
    || verified.canvasHeight !== targetH
  ) {
    throw new Error(
      `Failed to set exact WebGL drawingBuffer ${targetW}x${targetH}; got gl=${verified.width}x${verified.height}, canvas=${verified.canvasWidth}x${verified.canvasHeight}.`,
    );
  }
  return { width: verified.width, height: verified.height };
}

async function main() {
  const launchOpts = { headless: true, args: launchArgs };
  let browser;
  let browserChannel = 'bundled-chromium';
  if (process.platform === 'win32' || process.platform === 'darwin') {
    try {
      browser = await chromium.launch({ ...launchOpts, channel: 'chrome' });
      browserChannel = 'chrome';
    } catch {
      browser = await chromium.launch(launchOpts);
      browserChannel = 'bundled-chromium-fallback';
    }
  } else {
    browser = await chromium.launch(launchOpts);
  }

  const rows = [];
  let debugRenderer = '';
  let servedEntrySha256 = '';
  let spectacleSummary = null;
  let verifiedAct5 = null;
  try {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    // R5-L9: Hash the FINAL resolved post-navigation URL so slashless subpath redirects (`/stageforge` -> `/stageforge/`) hash the loaded app.
    servedEntrySha256 = await computeServedEntrySha256(page, page.url());
    await page.waitForFunction(() => typeof window.stageforgeProbe?.graphicsProbe === 'function', null, { timeout: 45_000 });

    debugRenderer = assertHardwareGpu(
      await page.evaluate(() => window.stageforgeProbe.graphicsProbe().debugRenderer ?? ''),
      profileArg,
    );

    verifiedAct5 = await openLagoonNocturneAct5(page);
    await page.waitForTimeout(300);

    // Pre-warm Cinematic pipeline chunk and run global GPU clock warmup in 1080p Cinematic
    await page.evaluate(() => {
      window.stageforgeProbe.setRenderSettings({
        qualityPreset: 'cinematic',
        depthFx: true,
        contactAo: true,
        heroShadows: true,
      });
    });
    await page.waitForFunction(
      () => Boolean(window.stageforgeProbe.graphicsProbe().cinematic?.active),
      null,
      { timeout: 25_000 },
    );

    await setExactCanvasSize(page, 1920, 1080);
    await page.evaluate(async () => {
      await window.stageforgeProbe.measureFrames({ warmupFrames: 30, sampleFrames: 60, gpu: true });
    });

    spectacleSummary = await page.evaluate(() => {
      const e = window.stageforgeProbe.getOfflineSessionHost();
      const s = e.spectacle?.getStats?.() ?? null;
      const venue = e.spectacle?.getSubsystem?.('venue');
      return {
        subsystems: s?.subsystems ?? [],
        activePrograms: s?.activePrograms ?? [],
        fixtures: s?.fixtures ?? 0,
        spectacleDrawCalls: s?.drawCalls ?? 0,
        spectacleTriangles: s?.triangles ?? 0,
        venueGeometryBytes: venue?.geometryBytes ?? 0,
        farClipM: Math.round(e.camera?.far ?? 0),
      };
    });
    if (!(spectacleSummary.venueGeometryBytes > 0 && spectacleSummary.venueGeometryBytes <= WAVE_F_MAX_VENUE_GEOMETRY_BYTES)) {
      throw new Error(
        `Wave F venue geometry ledger out of bounds (0 < bytes <= 8 MiB): ${spectacleSummary.venueGeometryBytes}`,
      );
    }

    for (const res of RESOLUTIONS) {
      await setExactCanvasSize(page, res.width, res.height);
      const runsByMode = { balanced: [], cinematic: [] };

      for (const modeId of ABBA_ORDER) {
        const mode = MODE_DEFS[modeId];
        const expectCinematic = modeId === 'cinematic';
        await page.evaluate((m) => {
          const p = window.stageforgeProbe;
          p.resetParticles(42);
          p.setRenderSettings({
            qualityPreset: m.preset,
            depthFx: m.depthFx,
            contactAo: m.contactAo,
            heroShadows: m.heroShadows,
          });
        }, mode);
        // M12: Explicitly wait for the requested pipeline mode (`cinematic.active`) BEFORE measuring!
        await page.waitForFunction(
          (wantCin) => Boolean(window.stageforgeProbe.graphicsProbe().cinematic?.active) === wantCin,
          expectCinematic,
          { timeout: 15_000 },
        );
        await page.waitForTimeout(100);

        const runSample = await page.evaluate(
          async ({ w, s, isCinematic }) => {
            const p = window.stageforgeProbe;
            const m = await p.measureFrames({ warmupFrames: w, sampleFrames: s, gpu: true });

            const passSamples = [];
            if (isCinematic) {
              for (let cycle = 0; cycle < 3; cycle++) {
                await new Promise((resolve) => {
                  let n = 0;
                  const step = () => (++n >= 34 ? resolve() : requestAnimationFrame(step));
                  requestAnimationFrame(step);
                });
                const t = p.graphicsProbe().cinematic?.passTimingsMs;
                if (t && t.source === 'gpu') passSamples.push({ ...t });
              }
            }

            const gp = p.graphicsProbe();
            const gl = p.getOfflineSessionHost().renderer.getContext();
            const glDrawingBufferSize = { width: gl.drawingBufferWidth, height: gl.drawingBufferHeight };
            const actualCinematic = Boolean(gp.cinematic?.active);
            const rtBytes = isCinematic
              ? gp.cinematic?.estimatedRtBytes
              : gp.resources?.renderTargetBytesEstimate;
            return {
              debugRenderer: gp.debugRenderer ?? 'unknown',
              drawingBufferSize: glDrawingBufferSize,
              canvasBufferSize: gp.drawingBufferSize,
              tier: gp.tier,
              actualCinematic,
              frameIntervalP50Ms: m.frameIntervalMs?.p50 ?? 0,
              cpuTotalP50Ms: m.cpuTotalMs?.p50 ?? 0,
              gpuTimerStatus: m.gpuTimerStatus ?? 'unknown',
              gpuP50Ms: m.gpuMs?.count > 0 ? m.gpuMs.p50 : null,
              meanCalls: m.meanCalls ?? 0,
              meanTriangles: m.meanTriangles ?? 0,
              rtBytes: typeof rtBytes === 'number' && Number.isFinite(rtBytes) ? rtBytes : null,
              cinematic: gp.cinematic
                ? {
                    active: actualCinematic,
                    depthFxActive: Boolean(gp.cinematic.depthFxActive),
                    contactAoActive: Boolean(gp.cinematic.contactAoActive),
                    heroShadowsActive: Boolean(gp.cinematic.heroShadowsActive),
                    fxObjectCount: gp.cinematic.fxObjectCount ?? 0,
                    passSamples,
                    downgradeNotices: gp.cinematic.downgradeNotices ?? [],
                  }
                : null,
            };
          },
          { w: warmupFrames, s: sampleFrames, isCinematic: expectCinematic },
        );

        // M12 / R4-M9: Enforce exact pipeline mode AND exact WebGL gl.drawingBufferWidth/Height on EVERY run!
        if (runSample.actualCinematic !== expectCinematic) {
          throw new Error(
            `Mode mismatch on ${res.id}/${modeId}: expected cinematic.active=${expectCinematic}, got ${runSample.actualCinematic}`,
          );
        }
        if (
          runSample.drawingBufferSize?.width !== res.width
          || runSample.drawingBufferSize?.height !== res.height
          || runSample.canvasBufferSize?.width !== res.width
          || runSample.canvasBufferSize?.height !== res.height
        ) {
          throw new Error(
            `WebGL drawingBuffer mismatch on ${res.id}/${modeId}: expected exact ${res.width}x${res.height}, got gl=${JSON.stringify(runSample.drawingBufferSize)} canvas=${JSON.stringify(runSample.canvasBufferSize)}`,
          );
        }
        if (!(typeof runSample.rtBytes === 'number' && Number.isFinite(runSample.rtBytes) && runSample.rtBytes > 0)) {
          throw new Error(`Invalid rtBytes on ${res.id}/${modeId}: ${runSample.rtBytes}`);
        }

        debugRenderer = assertHardwareGpu(runSample.debugRenderer, profileArg);
        runsByMode[modeId].push(runSample);
      }

      for (const modeId of ['balanced', 'cinematic']) {
        const pair = runsByMode[modeId];
        const allPassSamples = pair.flatMap((x) => x.cinematic?.passSamples ?? []);
        let passTimingsMs = null;
        if (modeId === 'cinematic' && allPassSamples.length > 0) {
          passTimingsMs = {
            source: 'gpu',
            sampleCycles: allPassSamples.length,
            strideFramesPerSample: 34,
            opaqueMs: r3(median(allPassSamples.map((x) => x.opaqueMs))),
            depthAoMs: r3(median(allPassSamples.map((x) => x.depthAoMs))),
            fxMs: r3(median(allPassSamples.map((x) => x.fxMs))),
            shadowsMs: r3(median(allPassSamples.map((x) => x.shadowsMs))),
            postMs: r3(median(allPassSamples.map((x) => x.postMs))),
          };
        }

        const last = pair[pair.length - 1];
        // M12: Take the MAXIMUM measured render-target bytes across the paired ABBA runs (never only the last run!).
        const rtBytes = Math.max(...pair.map((x) => x.rtBytes));
        const rtMeasured = typeof rtBytes === 'number' && Number.isFinite(rtBytes) && rtBytes > 0;
        const el8BudgetApplicable = modeId === 'cinematic';
        const el8Pass = el8BudgetApplicable
          ? (rtMeasured && rtBytes <= 256 * 1024 * 1024)
          : null;
        rows.push({
          resolution: res.id,
          targetCanvas: `${res.width}x${res.height}`,
          drawingBufferSize: last.drawingBufferSize,
          mode: modeId,
          abbaRuns: pair.length,
          tier: last.tier,
          frameIntervalP50Ms: r3(median(pair.map((x) => x.frameIntervalP50Ms))),
          cpuTotalP50Ms: r3(median(pair.map((x) => x.cpuTotalP50Ms))),
          gpuTimerStatus: last.gpuTimerStatus,
          gpuP50Ms: r3(median(pair.map((x) => x.gpuP50Ms))),
          meanCalls: Math.round(median(pair.map((x) => x.meanCalls)) ?? 0),
          meanTriangles: Math.round(median(pair.map((x) => x.meanTriangles)) ?? 0),
          rtBytes,
          rtMiB: rtMeasured ? Number((rtBytes / (1024 * 1024)).toFixed(1)) : null,
          rtPipeline: el8BudgetApplicable ? 'cinematic-el8' : 'legacy-effect-composer',
          el8BudgetApplicable,
          el8Pass,
          cinematic: last.cinematic
            ? {
                active: last.cinematic.active,
                depthFxActive: last.cinematic.depthFxActive,
                contactAoActive: last.cinematic.contactAoActive,
                heroShadowsActive: last.cinematic.heroShadowsActive,
                fxObjectCount: last.cinematic.fxObjectCount,
                passTimingsMs,
                downgradeNotices: last.cinematic.downgradeNotices,
              }
            : null,
        });
      }
    }
  } finally {
    await browser.close();
  }

  const missingRt = rows.filter((r) => !(typeof r.rtBytes === 'number' && Number.isFinite(r.rtBytes) && r.rtBytes > 0));
  if (missingRt.length > 0) {
    throw new Error(
      `Render-target memory measurement missing/nonfinite on ${missingRt.length} row(s): `
      + missingRt.map((r) => `${r.resolution}/${r.mode} (${r.rtBytes})`).join(', '),
    );
  }
  const failedEl8 = rows.filter((r) => r.el8BudgetApplicable && r.el8Pass !== true);
  if (failedEl8.length > 0) {
    throw new Error(
      `EL8 <= 256 MiB Cinematic render-target budget failed on ${failedEl8.length} row(s): `
      + failedEl8.map((r) => `${r.resolution}/${r.mode} (${r.rtBytes} B)`).join(', '),
    );
  }
  const report = {
    machine: machineLabel,
    platform: `${process.platform}/${process.arch}`,
    browserChannel,
    debugRenderer,
    servedEntrySha256,
    measuredAt: new Date().toISOString(),
    verifiedAct5,
    spectacle: spectacleSummary,
    rows,
  };
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
