// Run from the repository root. --built uses the existing dist build.
// --compare takes a directory produced by an earlier run. --neon on keeps the opt-in variant separately.
// --posed-crowd warms the optional poses. Without it, keep the library crowd for stable comparisons.
import { chromium, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { build, createServer, preview } from 'vite';
import { openLegacyArena } from '../tests/support/open-legacy-arena.mjs';

const { values } = parseArgs({
  options: {
    sprint: { type: 'string', default: '83' },
    compare: { type: 'string' },
    neon: { type: 'string' },
    dev: { type: 'boolean' },
    built: { type: 'boolean' },
    dist: { type: 'string' },
    optics: { type: 'boolean' },
    'cameras-led': { type: 'boolean' },
    decks: { type: 'boolean' },
    'deck-detail': { type: 'boolean' },
    'posed-crowd': { type: 'boolean' },
    'detroit-act': { type: 'string', default: '1' },
    'procedural-crowd': { type: 'boolean' },
    'bloom-off': { type: 'boolean' },
    views: { type: 'string' },
    shots: { type: 'string' },
    before: { type: 'boolean' },
    'artifacts-only': { type: 'boolean' },
  },
});
if (!/^\d+$/.test(values.sprint)) throw new Error('--sprint must be a sprint number');
if (!/^[1-7]$/.test(values['detroit-act'])) throw new Error('--detroit-act must be between 1 and 7');
if (values.neon !== undefined && !['on', 'off'].includes(values.neon)) {
  throw new Error('--neon must be on or off');
}
if (values.dev && values.built) throw new Error('Choose at most one of --dev and --built');
if (values.dist && !values.built) throw new Error('--dist requires --built');
if (values['bloom-off'] && !values.optics) throw new Error('--bloom-off requires --optics');
if (!process.env.LOCALAPPDATA) throw new Error('LOCALAPPDATA is required for look-sheet pictures');

const size = { width: 1920, height: 1080 };
const seed = 0x23d0cafe;
const showTimeMs = 24_000;
const detroitAct = Number(values['detroit-act']);
const lookRoot = join(process.env.LOCALAPPDATA, 'stageforge-overnight', 'look');
const directory = join(lookRoot, `sprint-${values.sprint}${values.before ? '-before' : ''}`, values.neon === 'on' ? 'neon-on' : '');
const captureFile = id => `${id}.png`;
const particleFreeFile = id => `${id}-particle-free.png`;
const asDataUrl = bytes => `data:image/png;base64,${bytes.toString('base64')}`;
const fromDataUrl = url => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');

const allViews = [
  { id: 'foh', label: 'Front of house', camera: 'foh' },
  { id: 'front-row', label: 'Front row', camera: 'front_row' },
  { id: 'stage-side', label: 'Stage side', camera: 'stage_side' },
  { id: 'pa-close-up', label: 'PA close-up', camera: 'pa_closeup' },
  { id: 'overhead', label: 'Overhead', camera: 'overhead' },
  { id: 'wide-arena', label: 'Wide arena', camera: 'wide_arena' },
  { id: 'z-crowd', label: 'z-crowd', pose: [[2, 1.9, 16], [0, 1.6, 10]] },
  { id: 'z-deck', label: 'z-deck', pose: [[5, 2.7, 8], [0, 2.1, 1]] },
  { id: 'z-truss', label: 'z-truss', pose: [[-10, 10, 7], [-6, 11, 0]] },
  { id: 'dim', label: values.optics ? '04 Arena Rock · Dim' : '01 Liquid Sky · dim · haze 0', camera: 'foh', scene: 'dim' },
  { id: 'detroit', label: detroitAct === 1 ? 'Detroit Act 1 · Grand Fox Theatre' : `Detroit Act ${detroitAct}`, scene: 'detroit' },
  { id: 'festival', label: 'Festival Mainstage · Wide arena', camera: 'wide_arena', scene: 'festival' },
];
if (values.optics) allViews.push(
  { id: 'haze-off', label: '04 Arena Rock · Haze off', camera: 'foh', scene: 'dry' },
  { id: 'blackout', label: '04 Arena Rock · Blackout', camera: 'foh', scene: 'blackout' },
);
if (values['cameras-led']) allViews.push(
  { id: 'first-foh', label: 'Signal Tower · First front of house', scene: 'first' },
  { id: 'dim-portals', label: '01 Liquid Sky · Dim portals', camera: 'foh', scene: 'portals' },
);
if (values.decks) allViews.push(
  { id: 'deck-access', label: 'Signal Tower · Apron stairs', pose: [[9.6, 2.8, 9.1], [6.3, 1.2, 5.2]], scene: 'dry' },
  { id: 'legacy-foh', label: 'Arena World Tour Rig · Front of house', camera: 'foh', scene: 'legacy' },
  { id: 'legacy-side', label: 'Arena World Tour Rig · Stage side', camera: 'stage_side', scene: 'legacy' },
  { id: 'legacy-crowd', label: 'Arena World Tour Rig · z-crowd', pose: [[2, 1.9, 16], [0, 1.6, 10]], scene: 'legacy' },
  { id: 'legacy-access', label: 'Arena World Tour Rig · Corner stairs', pose: [[15, 3.3, 8.2], [11.9, 1, 4.6]], scene: 'legacy', dry: true },
);
const shotViews = (values.shots?.split(',') ?? []).map(shot => {
  const match = /^([1-7]):(\d+)$/.exec(shot);
  if (!match) throw new Error(`--shots needs act:second, got ${shot}`);
  const act = Number(match[1]);
  const second = Number(match[2]);
  return { id: `act${act}-${second}s`, label: `Detroit Act ${act} · ${second} s`, scene: 'detroit', act, timeMs: second * 1000 };
});
allViews.push(...shotViews);
const requestedViews = values.views?.split(',');
const views = requestedViews ? requestedViews.map(id => {
  const view = allViews.find(view => view.id === id);
  if (!view) throw new Error(`Unknown view ${id}`);
  return view;
}).concat(shotViews) : shotViews.length ? shotViews : allViews;

async function prepareView(page, view) {
  if (view.scene === 'detroit') {
    const act = view.act ?? detroitAct;
    const timeMs = view.timeMs ?? showTimeMs;
    await page.evaluate(act => window.stageforgeProbe.startConcertAct(act - 1), act);
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId))
      .toBe(`detroit-act-${act}`);
    const pause = page.getByRole('button', { name: 'Pause', exact: true });
    if (await pause.isVisible()) await pause.click();
    await page.evaluate(ms => window.stageforgeProbe.seekConcertTrack(ms / 1000), timeMs);
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.audioPlaybackTime()))
      .toBe(timeMs / 1000);
  } else if (view.scene !== 'first') {
    if (view.scene === 'legacy') {
      await openLegacyArena(page);
    } else if (view.scene === 'festival') {
      await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
      await page.getByRole('button', { name: 'Festival Mainstage Mega-Rig' }).click();
      await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();
      await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name))
        .toBe('Festival Mainstage Mega-Rig');
    } else {
      await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name))
        .toBe('Signal Tower Broadcast Rig');
    }
    const dim = view.scene === 'dim' || view.scene === 'portals';
    const portals = view.scene === 'portals' || (dim && !values.optics);
    const cue = page.getByRole('button', { name: portals ? /^Cue 1, Liquid Sky,/ : /^Cue 4, Arena Rock,/ }).first();
    if (view.scene !== 'festival' || await cue.count()) await cue.click();
    await page.evaluate(({ dim, scene, portals, dry }) => {
      window.stageforgeProbe.patchShowState({
        autoDirector: false,
        audioReactive: false,
        ...(dim ? { masterDimmer: 0.32 } : {}),
        ...(portals || scene === 'dry' || dry ? {
          atmo: { hazeLevel: 0, smokeOutput: 0, co2Active: false, co2AutoOnDrop: false },
        } : {}),
        ...(scene === 'blackout' ? { blackout: true } : {}),
      });
    }, { dim, scene: view.scene, portals, dry: Boolean(view.dry) });
  }

  if (view.camera) await page.getByRole('combobox', { name: 'Camera view' }).selectOption(view.camera);
  await page.evaluate(pose => {
    const probe = window.stageforgeProbe;
    const { position, target } = probe.cameraPose(true);
    probe.setCameraPose(...(pose ?? [position, target]));
  }, view.pose);
  if (values.neon !== undefined) {
    await page.evaluate(on => window.stageforgeProbe.setRenderSettings({ lookNeonFrame: on }), values.neon === 'on');
  }
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().drawingBufferSize)).toEqual(size);
}

async function prepareCrowd(page) {
  // Let each asset batch finish before planning the next one at a fixed camera and time.
  for (let tick = 0; tick < 8; tick++) {
    await page.evaluate(time => window.stageforgeProbe.stepAndReadLuminance(250, undefined, time), tick * 250);
    await expect.poll(() => page.evaluate(() => {
      const crowd = window.stageforgeProbe.graphicsProbe().detailedHumans;
      return crowd.manifest !== 'loading' && !Object.values(crowd.versions).includes('loading');
    }), { timeout: 30_000 }).toBe(true);
  }
  const crowd = await page.evaluate(() => window.stageforgeProbe.graphicsProbe().detailedHumans);
  if (crowd.warning || crowd.fallback['pending-frame'] || (crowd.manifest === 'ready' && !crowd.promoted)) {
    throw new Error('Detailed crowd assets did not settle for the capture');
  }
}

async function capture(page, timeMs) {
  return page.evaluate(({ seed, showTimeMs }) => {
    const probe = window.stageforgeProbe;
    probe.setPreviewFramesPaused(true);
    try {
      probe.resetParticles(seed);
      // Settle history-dependent motors and lighting before the final fixed-time frame.
      const tickMs = 250;
      let last;
      for (let i = Math.min(48, Math.floor(showTimeMs / tickMs)); i >= 0; i--) last = probe.stepAndReadLuminance(tickMs, undefined, showTimeMs - i * tickMs);
      const cell = ({ y, r, g, b }) => ({ y: +y.toFixed(4), r: +r.toFixed(4), g: +g.toFixed(4), b: +b.toFixed(4) });
      const grid = { whole: cell(last.grid.whole), cells: last.grid.cells.map(cell) };
      const image = probe.redrawAndCapture();
      const diagnostics = probe.graphicsProbe();
      const particleFree = probe.redrawAndCapture({ hideParticles: true });
      const { wallMode, wallBrightness } = probe.showcaseVisuals();
      return {
        image, particleFree, grid,
        camera: { ...probe.cameraPose(), fov: probe.getOfflineSessionHost().camera.fov },
        counts: {
          calls: diagnostics.stats.calls,
          triangles: diagnostics.stats.triangles,
          textures: diagnostics.stats.textures,
        },
        tier: diagnostics.tier,
        quality: diagnostics.quality.effectivePreset,
        renderer: diagnostics.debugRenderer,
        deckDetailActive: diagnostics.deckDetailActive ?? false,
        detailedHumans: {
          manifest: diagnostics.detailedHumans.manifest,
          occupants: probe.crowd().count,
          promoted: diagnostics.detailedHumans.promoted,
          near: diagnostics.detailedHumans.promotions.filter(person => person.lod === 'near').length,
          triangles: diagnostics.detailedHumans.triangles,
          draws: diagnostics.detailedHumans.draws,
          textureBytes: diagnostics.detailedHumans.textureBytes,
          fallback: diagnostics.detailedHumans.fallback,
        },
        neon: diagnostics.neonFrame,
        mainWall: { mode: wallMode, brightness: wallBrightness },
      };
    } finally {
      probe.setPreviewFramesPaused(false);
    }
  }, { seed, showTimeMs: timeMs });
}

async function compose(browser, rows, comparison) {
  const page = await browser.newPage();
  try {
    const columns = comparison ? 2 : 3;
    await page.evaluate(({ columns, count, comparison }) => {
      const canvas = document.createElement('canvas');
      canvas.width = columns * 640;
      canvas.height = (comparison ? count : Math.ceil(count / columns)) * 390;
      document.body.append(canvas);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#141821';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.font = '19px system-ui';
      ctx.fillStyle = '#f2f4f8';
    }, { columns, count: rows.length, comparison });

    for (const [index, { label, before, after }] of rows.entries()) {
      const tiles = comparison ? [
        { image: before, label: `Before · ${label}`, x: 0, y: index },
        { image: after, label: `After · ${label}`, x: 1, y: index },
      ] : [{ image: after, label, x: index % columns, y: Math.floor(index / columns) }];
      for (const tile of tiles) {
        await page.evaluate(async ({ image, label, x, y }) => {
          const canvas = document.querySelector('canvas');
          const ctx = canvas.getContext('2d');
          const img = new Image();
          img.src = image;
          await img.decode();
          ctx.drawImage(img, x * 640, y * 390 + 30, 640, 360);
          ctx.fillText(label, x * 640 + 10, y * 390 + 22);
        }, tile);
      }
    }
    return fromDataUrl(await page.locator('canvas').evaluate(canvas => canvas.toDataURL()));
  } finally {
    await page.close();
  }
}

function percentiles(summary) {
  return summary.count ? { p50: summary.p50, p95: summary.p95, p99: summary.p99, samples: summary.count } : null;
}

async function measure(page, viewId) {
  let timer;
  try {
    return await Promise.race([
      page.evaluate(() => window.stageforgeProbe.measureFrames({ warmupFrames: 60, sampleFrames: 240, gpu: true })),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Frame measurement timed out for ${viewId}`)), 120_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function comparePixels(page, before, after) {
  return page.evaluate(async ({ before, after }) => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const pixels = async src => {
      const image = new Image();
      image.src = src;
      await image.decode();
      canvas.width = image.width;
      canvas.height = image.height;
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, image.width, image.height);
    };
    const a = await pixels(before);
    const b = await pixels(after);
    if (a.width !== b.width || a.height !== b.height) throw new Error('Capture dimensions differ');
    let changed = 0;
    let maxChannelDelta = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      const delta = Math.max(
        Math.abs(a.data[i] - b.data[i]),
        Math.abs(a.data[i + 1] - b.data[i + 1]),
        Math.abs(a.data[i + 2] - b.data[i + 2]),
        Math.abs(a.data[i + 3] - b.data[i + 3]),
      );
      if (delta) changed++;
      maxChannelDelta = Math.max(maxChannelDelta, delta);
    }
    return {
      changedPixelsWithoutParticles: changed,
      maxChannelDeltaWithoutParticles: maxChannelDelta,
    };
  }, { before, after });
}

async function main() {
  const dirty = Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim());
  const baseRevision = values.built ? null
    : execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  const compareDir = values.compare && resolve(values.compare);
  if (compareDir) {
    await mkdir(directory, { recursive: true });
    const [reference, output] = await Promise.all([realpath(compareDir), realpath(directory)]);
    const normalize = path => process.platform === 'win32' ? path.toLowerCase() : path;
    if (normalize(reference) === normalize(output)) {
      throw new Error('--compare must point to a different capture directory');
    }
    await Promise.all(views.flatMap(view => [captureFile(view.id), particleFreeFile(view.id)]
      .map(file => access(join(compareDir, file)))));
  }
  if (!values.dev && !values.built) await build({ logLevel: 'warn' });
  const server = values.dev
    ? await createServer({ server: { host: '127.0.0.1', port: 0 } })
    : await preview({ build: { outDir: values.dist ?? 'dist' }, preview: { host: '127.0.0.1', port: 0 } });
  let browser;
  try {
    if (values.dev) await server.listen();
    const baseURL = `http://127.0.0.1:${server.httpServer.address().port}`;
    // On the Windows capture host, ANGLE Direct3D11 varies by one channel value even on
    // consecutive redraws of a frozen scene. Hardware Vulkan keeps those pixels stable.
    const args = process.platform === 'win32' ? ['--use-angle=vulkan', '--enable-features=Vulkan'] : [];
    browser = await chromium.launch({ channel: 'chrome', args });
    await mkdir(directory, { recursive: true });
    const rows = [];
    const results = [];
    for (const view of views) {
      const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
      try {
        const page = await context.newPage();
        const crowdQuery = values['posed-crowd'] ? '&posed-crowd' : '';
        await page.goto(`${baseURL}/?probe&look-sheet${crowdQuery}`);
        await page.waitForFunction(() => window.stageforgeProbe?.measureFrames);
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await page.addStyleTag({ content: '.stage-viewport { width: 1920px !important; height: 1080px !important; }' });
        const quality = values.optics ? 'cinematic' : 'balanced';
        await page.evaluate(({ quality, bloomOff }) => {
          window.stageforgeProbe.setQualityPreset(quality);
          if (bloomOff) window.stageforgeProbe.setRenderSettings({ bloom: 'off' });
        }, { quality, bloomOff: values['bloom-off'] });
        if (values.optics) {
          await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().cinematic?.depthFxActive)).toBe(true);
        }
        await prepareView(page, view);
        if (values['procedural-crowd']) {
          await page.evaluate(() => window.stageforgeProbe.setRenderSettings({ detailedHumans: false }));
        }
        const waitForPoses = values['posed-crowd'] && await page.evaluate(() => {
          const probe = window.stageforgeProbe;
          const crowd = probe.crowd();
          return !crowd.authored && !crowd.seated && crowd.count > 0 &&
            !crowd.transforms.some(person => person.concertTemplate);
        });
        if (values['deck-detail'] || waitForPoses) {
          // Give the lazy scene details a live draw before freezing time for the capture.
          await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(false));
          if (values['deck-detail']) {
            await page.waitForFunction(() => window.stageforgeProbe.graphicsProbe().deckDetailActive,
              undefined, { timeout: 15_000 });
          }
          if (waitForPoses) {
            await page.waitForFunction(() => window.stageforgeProbe.crowd().transforms.some(person => person.concertTemplate),
              undefined, { timeout: 15_000 });
          }
          await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(true));
        }
        await prepareCrowd(page);
        const { image, particleFree, ...snapshot } = await capture(page, view.timeMs ?? showTimeMs);
        const expectedQuality = values['bloom-off'] ? 'custom' : quality;
        if (snapshot.quality !== expectedQuality) throw new Error(`Expected ${expectedQuality} for ${view.id}`);
        if (process.platform === 'win32' && !snapshot.renderer.includes('Vulkan')) {
          throw new Error(`Expected Vulkan for ${view.id}, got ${snapshot.renderer}`);
        }
        const report = await measure(page, view.id);
        if (report.recordedFrames !== 240) throw new Error(`Incomplete frame sample for ${view.id}`);
        await writeFile(join(directory, captureFile(view.id)), fromDataUrl(image));
        await writeFile(join(directory, particleFreeFile(view.id)), fromDataUrl(particleFree));
        const before = compareDir && asDataUrl(await readFile(join(compareDir, captureFile(view.id))));
        const reference = compareDir && await readFile(join(compareDir, particleFreeFile(view.id)));
        const label = view.scene ? view.label : `04 Arena Rock · ${view.label}`;
        rows.push({ label, before, after: image });
        results.push({
          id: view.id, label, ...snapshot,
          particleFreeSha256: createHash('sha256').update(fromDataUrl(particleFree)).digest('hex'),
          ...(reference && {
            referenceParticleFreeSha256: createHash('sha256').update(reference).digest('hex'),
            ...await comparePixels(page, asDataUrl(reference), particleFree),
          }),
          cpuMs: percentiles(report.cpuTotalMs),
          gpuMs: percentiles(report.gpuMs),
          gpuTimerStatus: report.gpuTimerStatus,
          frameIntervalMs: percentiles(report.frameIntervalMs),
          medianFps: report.frameIntervalMs.p50 ? 1000 / report.frameIntervalMs.p50 : null,
          meanCalls: report.meanCalls,
          meanTriangles: report.meanTriangles,
        });
        console.log(`Captured ${label}`);
      } finally {
        await context.close();
      }
    }
    const sheet = join(directory, 'look-sheet.png');
    await writeFile(sheet, await compose(browser, rows, false));
    if (compareDir) {
      const comparison = join(directory, 'comparison.png');
      await writeFile(comparison, await compose(browser, rows, true));
      console.log(comparison);
    }
    const receipt = {
      sprint: Number(values.sprint),
      baseRevision, dirty, source: values.built ? 'existing-dist' : values.dev ? 'dev' : 'fresh-build',
      drawingBufferSize: size, seed, showTimeMs, warmupFrames: 60, measuredFrames: 240,
      views: results,
    };
    const output = values.neon === 'on' || values.dev || values['artifacts-only'] || values.views || values.before || values['bloom-off']
      ? join(directory, 'receipt.json') : `docs/receipts/look-sprint-${values.sprint}.json`;
    await writeFile(output, `${JSON.stringify(receipt, null, 2)}\n`);
    console.log(sheet);
    console.log(output);
  } finally {
    try {
      await browser?.close();
    } finally {
      await server.close();
    }
  }
}

await main();
