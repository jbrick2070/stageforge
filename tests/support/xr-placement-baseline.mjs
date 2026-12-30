// Opt-in fake WebXR comparison. Run from the checkout, outside the ordinary test suite:
// Set PW_HARDWARE=1 and PW_PORT=4198, then run:
// node tests/support/xr-placement-baseline.mjs <output-dir>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { installFakeWebXr } from './fake-webxr.mjs';

const outputArg = process.argv[2];
assert.ok(outputArg && process.env.PW_HARDWARE === '1', 'Set PW_HARDWARE=1 and supply an output directory');
const output = resolve(outputArg);
const buildSpec = await readFile(new URL('../e2e/vr-build.spec.mjs', import.meta.url), 'utf8');
function getRecipe(name, room, count) {
  const token = buildSpec.match(new RegExp(`const ${name}\\s*=\\s*'([\\w-]+)'`))?.[1];
  assert.ok(token, `Missing ${name}`);
  const recipe = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
  assert.equal(recipe.room, room);
  assert.equal(recipe.pieces?.length ?? 0, count);
  return { token, recipe };
}

const { token: club } = getRecipe('CLUB_BUILD', 'club', 0);
const { token: festival, recipe: festivalRecipe } = getRecipe('FEST_12', 'festival', 12);
assert.deepEqual(festivalRecipe.pieces[0].slice(0, 4), [1, 'w', -1200, 0]);
const { recipe: emptyArena } = getRecipe('EMPTY_ARENA', 'arena', 0);
// Same wing and marquee rider coordinates as the existing XR carry regression.
const customPieces = [[1, 'w', 900, 0, 400, 200, 0], [2, 'm', 900, 0, 100, 0, 0]];
const custom = Buffer.from(JSON.stringify({
  ...emptyArena, v: 2, name: 'Carry fixture', pieces: customPieces,
})).toString('base64url');

const venues = [
  { name: 'Club', token: club, pieces: 0, start: [6, 0], fixed: [6, 0], rejected: [0, 0], add: 'w' },
  { name: 'Festival', token: festival, pieces: 12, start: [-12, 0], fixed: [-12, 0.5], rejected: [0, 0] },
  { name: 'Custom', token: custom, pieces: 2, start: [10.2, 0], fixed: [-9, 0], rejected: [0, 0] },
  { name: 'Detroit', act: 1 },
];
const framesPerPath = 240;
const warmupFrames = 60;
const viewport = { width: 1280, height: 800 };
const port = Number(process.env.PW_PORT) || 4198;
const origin = `http://127.0.0.1:${port}`;
const server = await createServer({
  server: { host: '127.0.0.1', port, strictPort: true },
  logLevel: 'error',
});
let browser;

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = p => sorted[Math.ceil(sorted.length * p) - 1];
  return { p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99) };
}

const hash = value => createHash('sha256').update(value).digest('hex');
async function identifyCheckout() {
  const git = (...args) => execFileSync('git', args, { maxBuffer: 32 * 1024 * 1024 });
  const patch = git('diff', '--no-ext-diff', '--no-textconv', '--binary', 'HEAD');
  const paths = git('ls-files', '--others', '--exclude-standard', '-z', '--', 'src/')
    .toString('utf8').split('\0').filter(Boolean);
  const untrackedSource = await Promise.all(paths.map(async path => ({
    path, sha256: hash(await readFile(path)),
  })));
  return {
    revision: git('rev-parse', 'HEAD').toString('utf8').trim(),
    dirty: patch.length > 0 || untrackedSource.length > 0,
    trackedDiffSha256: hash(patch),
    untrackedSource,
  };
}

try {
  await mkdir(output, { recursive: true });
  await server.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] });
  const receipt = {
    ...await identifyCheckout(),
    browser: browser.version(), simulated: true, viewport, framesPerPath, warmupFrames, venues: [],
    callbackCpu: 'Elapsed wall time inside the application XR animation callback, including WebGL submission but not GPU completion',
    bookkeeping: 'Per-sample observer time after the application callback',
    timingScope: 'Frame gaps, late counts, elapsed time and paint allowances include instrumentation',
    rawFieldOrder: ['xrFrameGapMs', 'callbackCpuMs', 'bookkeepingMs'],
  };

  for (const venue of venues) {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
    try {
      await context.route('**/*', (route) => route.request().url().startsWith(origin + '/')
        ? route.continue() : route.abort());
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await installFakeWebXr(page);
      await page.addInitScript(() => {
        for (const [key, value] of [['deviceMemory', 4], ['hardwareConcurrency', 6]]) {
          Object.defineProperty(navigator, key, { configurable: true, get: () => value });
        }
      });
      const source = venue.token ? `build=${venue.token}` : `concert=detroit&act=${venue.act}`;
      await page.goto(`${origin}/xr-show.html?${source}&probe&no-sw`);
      await page.evaluate(async () => {
        const fake = window.__fakeWebXr;
        const titleFills = [];
        const toolbarFills = new Set();
        const closedFills = new Set();
        const fillText = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (label, x, y, width) {
          if (this.canvas.width === 1024 && this.canvas.height === 678) {
            if ((x === 512 && y === 330 && width === 960) ||
                (x === 28 && y === 74 && width === 640)) titleFills.push(label);
            if (y === 496) toolbarFills.add(label);
            if (label === 'MENU' || label === 'Trigger or pinch for the menu') closedFills.add(label);
          }
          return fillText.apply(this, arguments);
        };

        // Capture the actual Build instance reached by the XR scene, without touching its buffers.
        let tool;
        const { XrStageBuild } = await import('/src/xr/xrStageBuild.ts');
        const aim = XrStageBuild.prototype.aim;
        XrStageBuild.prototype.aim = function (...args) {
          tool = this;
          return aim.apply(this, args);
        };
        const geometry = () => ({
          mesh: tool.root.children.find(child => child.isInstancedMesh),
          outline: tool.root.children.find(child => child.isLineSegments),
        });
        const versions = () => {
          if (!tool) return null;
          const { mesh, outline } = geometry();
          return [mesh.instanceMatrix.version, mesh.instanceColor?.version ?? 0, outline.geometry.getAttribute('position').version];
        };

        const visualState = () => {
          const { mesh, outline } = geometry();
          const matrices = mesh.instanceMatrix.array.subarray(0, mesh.count * 16);
          const positions = outline.visible ? outline.geometry.getAttribute('position').array : [];
          return `${matrices.join(',')}|${positions.join(',')}`;
        };

        // Measure the XR session callback itself so display gaps and callback work stay separate.
        let recording;
        let previousTime;
        const waitForFrames = (count, setPose) => new Promise((resolve, reject) => {
          if (recording) throw new Error('An XR frame measurement is already running');
          const timer = setTimeout(() => {
            recording = null;
            reject(new Error(`Timed out waiting for ${count} XR callbacks`));
          }, 30000);
          recording = { count, setPose, resolve, rows: [], states: [], visuals: new Set(), timer };
        });
        const requestSession = navigator.xr.requestSession.bind(navigator.xr);
        navigator.xr.requestSession = async (...args) => {
          const session = await requestSession(...args);
          const requestFrame = session.requestAnimationFrame.bind(session);
          session.requestAnimationFrame = callback => requestFrame((time, frame) => {
            const sample = recording;
            sample?.setPose?.(sample.rows.length);
            const start = performance.now();
            callback(time, frame);
            const end = performance.now();
            if (sample) {
              const row = [+(time - previousTime).toFixed(3), +(end - start).toFixed(3)];
              sample.rows.push(row);
              const status = tool?.status();
              if (sample.setPose && status) {
                sample.states.push({ holding: status.holding, ok: status.ok, hint: status.hint });
                sample.visuals.add(visualState());
              }
              row.push(+(performance.now() - end).toFixed(3));
              if (sample.rows.length === sample.count) {
                recording = null;
                clearTimeout(sample.timer);
                sample.resolve({ rows: sample.rows, states: sample.states, distinctVisuals: sample.visuals.size });
              }
            }
            previousTime = time;
          });
          return session;
        };
        window.placementBenchmark = {
          waitForFrames, versions, titleFills, toolbarFills, closedFills, fake,
          previewPieces: () => tool?.previewPieces ?? [],
        };
      });

      await page.getByRole('button', { name: 'Enter XR Show', exact: true }).click({ timeout: 60_000 });
      await page.waitForFunction(() => {
        const state = window.stageforgeXrShowProbe?.read();
        return state?.mode === 'xr' && state.xr?.lastViews === 2
          && state.orientationFadeComplete && state.xr.audience?.inputEnabled && !state.actLoading;
      }, undefined, { timeout: 60_000 });

      const result = await page.evaluate(async ({ fixture, framesPerPath, warmupFrames }) => {
        const probe = window.stageforgeXrShowProbe;
        const { waitForFrames, versions, titleFills, toolbarFills, closedFills, fake, previewPieces } = window.placementBenchmark;
        const check = (condition, diagnostic) => {
          if (!condition) throw new Error(`${fixture.name}: ${JSON.stringify(diagnostic)}`);
        };
        const read = () => probe.read();
        const input = id => probe.transientPointer(id, 'transient-pointer');
        const pose = ([x, z]) => fake.aimControllerFrom([x, 10, z], [x, 0, z]);
        const hudState = () => {
          const { buttons, hintVisible, menuPage, buildToolStatus } = read().xr.audience;
          return { buttons, hintVisible, menuPage, buildToolStatus, title: titleFills.at(-1) };
        };
        const captures = [];
        const measure = async (name, setPose) => {
          const firstVersion = versions();
          titleFills.length = 0;
          probe.resetXrBudgetPeak();
          const beforePacing = read().xr.pacing;
          const { rows, states, distinctVisuals } = await waitForFrames(framesPerPath, setPose);
          const afterVersion = versions();
          const { budgetPeak, pacing } = read().xr;
          const { maxEyeCalls: calls, maxEyeTriangles: triangles } = budgetPeak;
          check(calls > 0 && calls <= 165 && triangles > 0 && triangles <= 420000, { name, calls, triangles });
          check(rows.every(([gap, cpu, bookkeeping]) => Number.isFinite(gap) && gap > 0 && cpu >= 0 && bookkeeping >= 0), { name, rows });
          check(firstVersion === null || afterVersion.every((v, i) => v >= firstVersion[i]), { firstVersion, afterVersion });
          const flags = firstVersion ? afterVersion.map((v, i) => v - firstVersion[i]) : null;
          captures.push({
            name, rows, titleFills: titleFills.length, titles: [...new Set(titleFills)],
            bufferVersions: flags ? { matrix: flags[0], color: flags[1], outline: flags[2] } : null,
            worstEye: { calls, triangles },
            pacing: { frames: pacing.frames - beforePacing.frames, late: pacing.late - beforePacing.late,
              lateByWork: pacing.lateByWork - beforePacing.lateByWork },
            distinctVisuals: firstVersion ? distinctVisuals : null,
            heldFrames: states.filter(s => s.holding).length,
            legalFrames: states.filter(s => s.ok).length,
            hints: [...new Set(states.map(s => s.hint))],
          });
          return { states, distinctVisuals };
        };

        await waitForFrames(warmupFrames);
        const closedHud = hudState();
        fake.setHeadPitch(25);
        await waitForFrames(8);
        check(hudState().buttons.includes('show-hud') && closedFills.has('MENU'), hudState());
        input('show-hud');
        fake.setHeadPitch(0);
        await waitForFrames(8);
        const quickHud = hudState();
        check(quickHud.menuPage === 'quick' && typeof quickHud.title === 'string', quickHud);
        if (fixture.name === 'Detroit') {
          check(read().showId === 'detroit-concert' && read().actIndex === fixture.act - 1 && read().build === null, {
            showId: read().showId, actIndex: read().actIndex, build: read().build,
          });
          check(quickHud.menuPage === 'quick' && !quickHud.buttons.some(id => id.startsWith('build:')), quickHud);
          await measure('quick-menu');
          check(captures[0].titleFills > 0, captures[0]);
          return { closedHud, closedFills: [...closedFills], quickHud, captures,
            unavailable: 'Build title, placement paths and preview buffers' };
        }

        input('build:start');
        for (let i = 0; i < 180; i++) {
          const state = read();
          if (state.build?.phase === 'on' && state.xr.audience.inputEnabled) break;
          await waitForFrames(8);
        }
        await waitForFrames(warmupFrames);
        const buildHud = hudState();
        const initial = read().build;
        check(initial?.phase === 'on' && initial.count === fixture.pieces && buildHud.menuPage === 'build', { initial, buildHud });
        const expectedToolbar = ['UNDO', 'TURN', 'LOWER', 'HIGHER', 'SMALLER', 'BIGGER', 'COPY', 'DELETE'];
        check(buildHud.title === buildHud.buildToolStatus.hint &&
          expectedToolbar.every(label => toolbarFills.has(label)), { buildHud, toolbarFills: [...toolbarFills] });
        const url = location.href;
        const transitions = [];
        fake.setGamepad();
        pose(fixture.start);
        if (fixture.add) {
          titleFills.length = 0;
          input(`build:add-${fixture.add}`);
          await waitForFrames(8);
          const armedLegal = hudState();
          const armedLegalFills = titleFills.length;
          pose(fixture.rejected);
          await waitForFrames(8);
          const armedRejected = hudState();
          const armedRejectedFills = titleFills.length - armedLegalFills;
          pose(fixture.start);
          await waitForFrames(8);
          const armedRestored = hudState();
          const armedRestoredFills = titleFills.length - armedLegalFills - armedRejectedFills;
          check(armedLegal.buildToolStatus.armed === fixture.add && !armedLegal.buildToolStatus.holding &&
            armedLegal.title === 'Wing: point and pull the trigger' &&
            armedRejected.title === 'Clear the main stage' && armedRestored.title === armedLegal.title &&
            armedLegalFills > 0 && armedRejectedFills > 0 && armedRestoredFills > 0,
          { armedLegal, armedRejected, armedRestored });
          transitions.push({ title: armedLegal.title, titleFills: armedLegalFills },
            { title: armedRejected.title, titleFills: armedRejectedFills },
            { title: armedRestored.title, titleFills: armedRestoredFills });
        }

        // For the two built-up stages, select an existing wing before holding its second-press move.
        if (!fixture.add) {
          fake.dispatchInput('selectstart');
          await waitForFrames(4);
          fake.dispatchPrimary();
          await waitForFrames(4);
          check(hudState().buildToolStatus.selected === 1, hudState());
        }
        if (fixture.name === 'Custom') pose(fixture.fixed);
        fake.dispatchInput('selectstart');
        pose(fixture.fixed);
        await waitForFrames(warmupFrames);
        check(hudState().buildToolStatus.holding && versions() !== null, hudState());

        const [x, z] = fixture.fixed;
        if (fixture.name === 'Custom') {
          const wingAndRider = previewPieces().map(piece => piece.slice(0, 4));
          check(JSON.stringify(wingAndRider) === JSON.stringify([[1, 'w', -900, 0], [2, 'm', -900, 0]]), wingAndRider);
        }
        const paths = [
          ['fixed-legal', () => fixture.fixed, true],
          ['steady-rejected', () => fixture.rejected, false],
          ['sub-snap-jitter', i => [x + (i % 5 - 2) * 0.001, z], true],
          ['moving-aim', i => [x, z + (i % 8) * 0.22], true],
        ];
        for (const [name, position, legal] of paths) {
          pose(position(0));
          await waitForFrames(8);
          const { states, distinctVisuals } = await measure(name, i => pose(position(i)));
          check(name === 'moving-aim' ? distinctVisuals > 1 : distinctVisuals === 1, { name, distinctVisuals });
          check(states.length === framesPerPath && states.every(state => state.holding) &&
            (name === 'moving-aim' ? states.some(state => state.ok) : states.every(state => state.ok === legal)),
          { name, states: states.reduce((acc, state) => ({ ...acc, [state.hint]: state.ok }), {}) });
        }
        fake.dispatchInput('selectend');
        await waitForFrames(8);
        check(!read().xr.audience.buildHoldActive && read().build.count === fixture.pieces && location.href === url, read().build);
        return { closedHud, closedFills: [...closedFills], quickHud, buildHud,
          toolbarFills: expectedToolbar.filter(label => toolbarFills.has(label)), transitions, captures };
      }, { fixture: { ...venue, token: undefined }, framesPerPath, warmupFrames });

      if (venue.name === 'Detroit') {
        await page.evaluate(() => window.__fakeWebXr.systemExit());
        const report = page.getByTestId('xr-visit-report');
        await report.waitFor();
        await report.locator('summary').click();
        assert.match(await page.getByTestId('xr-visit-text').textContent(), /Page's own work:/);
        await report.screenshot({ path: resolve(output, 'visit-report.png') });
      }
      assert.deepEqual(errors, []);
      const raw = Object.fromEntries(result.captures.map(({ name, rows }) => [name, rows]));
      const rawFile = `${venue.name.toLowerCase()}-frames.json`;
      await writeFile(resolve(output, rawFile), JSON.stringify(raw) + '\n');
      for (const capture of result.captures) {
        const gaps = capture.rows.map(row => row[0]);
        const work = capture.rows.map(row => row[1]);
        capture.elapsedMs = +gaps.reduce((sum, gap) => sum + gap, 0).toFixed(3);
        capture.steadyPaintAllowance = 1 + Math.ceil(capture.elapsedMs / 250);
        capture.gapMs = summarize(gaps);
        capture.callbackCpuMs = summarize(work);
        capture.bookkeepingMs = summarize(capture.rows.map(row => row[2]));
        delete capture.rows;
      }
      receipt.venues.push({ ...venue, token: undefined, rawFile, ...result });
      console.log(`${venue.name}: ${result.captures.map(c => `${c.name}=${c.titleFills} fills`).join(', ')}`);
    } finally {
      await context.close();
    }
  }
  await writeFile(resolve(output, 'baseline.json'), JSON.stringify(receipt, null, 2) + '\n');
} finally {
  await browser?.close();
  await server.close();
}
