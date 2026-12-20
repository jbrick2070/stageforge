import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';

test.use({ actionTimeout: 15_000 });

const source = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
const fixtureId = '00000000-0000-4000-8000-000000000071';
const layerId = '00000000-0000-4000-8000-000000000072';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const legend = page => page.getByTestId('lux-overlay-legend');
const lux = page => page.evaluate(() => window.stageforgeProbe.luxOverlay());
const rendererMemory = page => page.evaluate(() => {
  const { geometries, textures } = window.stageforgeProbe.linkedViewDiagnostics().rendererMemory;
  return { geometries, textures };
});
const afterFrames = (page, count = 3) => page.evaluate(async frames => {
  for (let index = 0; index < frames; index++) await new Promise(requestAnimationFrame);
}, count);

async function openDesk(page) {
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.luxOverlay), { timeout: 15_000 }).toBe('function');
  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  const views = button(page, 'Views');
  await expect(showDesk.or(views).filter({ visible: true }).first()).toBeVisible();
  if (await showDesk.isVisible()) await showDesk.click();
  await expect(views).toBeVisible();
  await page.evaluate(() => window.stageforgeProbe.patchShowState({ laser: { enabled: false } }));
  await assertOutputOff(page);
}

async function assertOutputOff(page) {
  expect(await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    return { armed: probe.dmxArmed(), live: probe.dmxLive() };
  })).toEqual({ armed: false, live: false });
}

async function selectArenaRock(page) {
  await button(page, 'Show cues').click();
  await page.getByRole('button', { name: /^Cue \d+, Arena Rock,/ }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.activeCueId())).toBe('cue-4');
  await assertOutputOff(page);
}

async function setLux(page, enabled, touch = false) {
  const views = button(page, 'Views');
  if (await views.getAttribute('aria-expanded') !== 'true') await views.click();
  const toggle = button(page, 'Lux');
  await expect(toggle).toHaveAttribute('aria-pressed', String(!enabled));
  if (touch) {
    await expect.poll(async () => (await toggle.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await toggle.tap();
  } else {
    await toggle.click();
  }
  await expect.poll(async () => (await lux(page)).enabled).toBe(enabled);
  if (enabled) await expect(legend(page)).toBeVisible();
  else await expect(legend(page)).toHaveCount(0);
}

async function expectLegendFits(page) {
  const layout = await legend(page).evaluate(card => {
    const viewport = card.closest('.stage-viewport').getBoundingClientRect();
    const { top, left, right, bottom } = card.getBoundingClientRect();
    const overflow = [card, document.documentElement].map(node => node.scrollWidth - node.clientWidth);
    return {
      insideViewport: top >= viewport.top - 1 && left >= viewport.left - 1 &&
        right <= viewport.right + 1 && bottom <= viewport.bottom + 1,
      horizontalOverflow: Math.max(...overflow),
      pointerEvents: getComputedStyle(card).pointerEvents,
    };
  });
  expect(layout).toEqual({ insideViewport: true, horizontalOverflow: 0, pointerEvents: 'none' });
}

test('Signal Tower distinguishes lux, dark and unknown coverage and releases WebGL resources on each disable @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  // The crowd's asynchronously admitted 3D models change the same renderer counters.
  await page.addInitScript(() => {
    localStorage.setItem('stageforge.render.v1', JSON.stringify({ detailedHumans: false }));
  });
  await openDesk(page);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Signal Tower Broadcast Rig');
  await selectArenaRock(page);
  await page.evaluate(() => window.stageforgeProbe.patchShowState({
    autoDirector: false, audioReactive: false, movementMode: 'manual', focusMarkId: 'platform:p-main', manualPan: 0, manualTilt: 0,
  }));
  await afterFrames(page, 12);
  await expect(legend(page)).toHaveCount(0);
  expect(await lux(page)).toMatchObject({ enabled: false, sampleCount: 0, textureCount: 0, geometryCount: 0 });
  const baseline = await rendererMemory(page);
  expect(baseline.geometries).toBeGreaterThan(0);

  let lastCount = 0;
  for (let cycle = 0; cycle < 3; cycle++) {
    await setLux(page, true);
    await expect.poll(async () => (await lux(page)).sampleCount).toBeGreaterThan(lastCount);
    await expect.poll(() => rendererMemory(page)).toEqual({ geometries: baseline.geometries + 1, textures: baseline.textures + 1 });
    if (cycle === 0) {
      await expect(legend(page)).toContainText(/\blx\b/);
      await expect(legend(page)).toContainText(/\d+(?:\.\d+)? m\s*·\s*[\d,]+ cells/);
      await expect(legend(page)).toContainText('Out of beam');
      await expect(legend(page)).toContainText('Unknown lumens');
      await expect(legend(page)).toContainText(/Uniform cone.*cos\(α\) ≥ 0\.05.*throw ≥ 0\.5 m.*direct only.*AABB occlusion/i);
      await expectLegendFits(page);
      await expect.poll(async () => {
        const summary = await lux(page);
        return [summary.litCells > 0, summary.outOfBeamCells > 0, summary.unknownOnlyCells + summary.mixedUnknownCells > 0];
      }).toEqual([true, true, true]);
      const summary = await lux(page);
      expect(summary.grid.cellCount).toBeLessThanOrEqual(2400);
      expect(summary.litCells + summary.outOfBeamCells + summary.unknownOnlyCells).toBe(summary.grid.cellCount);
      expect(summary.characterizedFixtures).toBeGreaterThan(0);
      expect(summary.unknownLumensFixtures).toBeGreaterThan(0);
    }
    await setLux(page, false);
    const disabled = await lux(page);
    expect(disabled).toMatchObject({ textureCount: 0, geometryCount: 0 });
    await afterFrames(page, 16);
    expect((await lux(page)).sampleCount).toBe(disabled.sampleCount);
    expect(await rendererMemory(page)).toEqual(baseline);
    lastCount = disabled.sampleCount;
  }
  await assertOutputOff(page);
});

function singleHeadShow() {
  const show = structuredClone(source);
  show.version = 20;
  show.$schema = show.$schema.replace('show-v3', 'show-v20');
  show.activeCueId = null;
  show.cues = [];
  delete show.timeline;
  delete show.media;
  show.rig.name = 'Lux reference deck';
  show.rig.audioRig.crowdDensity = 0;
  show.rig.stageWidth = 8.5;
  show.rig.stageDepth = 6.5;
  show.rig.stageHeight = 0.65;
  show.rig.platforms = [{ ...show.rig.platforms[0], width: 8.5, depth: 6.5 }];
  const pod = show.rig.trussPods[0];
  pod.z = 0;
  pod.fixtures = [{ ...pod.fixtures[1], count: 1, unitOverrides: [{
    index: 0, unitId: fixtureId, label: 'Photometric reference head', pose: { x: 0, y: -0.65, z: 0, yaw: 0 },
  }] }];
  show.look = { ...show.look, blackout: false, masterDimmer: 0.75, washIntensity: 0.8 };
  show.stage.screenEvents = [];
  show.stage.organization = {
    layers: [{ id: layerId, name: 'Photometric reference' }],
    classes: [],
    members: [{ object: `fixture:${fixtureId}`, layerId }],
  };
  return show;
}

async function openFiles(page) {
  await button(page, 'Show files').click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  await expect(files).toBeVisible();
  return files;
}

async function download(page, dialog, name) {
  const transfer = page.waitForEvent('download', { timeout: 30_000 });
  await dialog.getByRole('button', { name }).click();
  return readFile(await (await transfer).path());
}

async function exportGeometry(page) {
  const files = await openFiles(page);
  const mvr = unzipSync(new Uint8Array(await download(page, files, /Rig for consoles and visualizers/)));
  const glb = await download(page, files, /^3D scene GLB$/);
  const show = JSON.parse(await download(page, files, /^Save show JSON$/));
  await files.getByRole('button', { name: 'Close Show files' }).click();

  await button(page, 'Gear, cost and crew').click();
  const paper = page.getByRole('dialog', { name: 'Gear & production' });
  await paper.getByRole('tab', { name: /Paperwork/ }).click();
  const panel = paper.getByRole('tabpanel', { name: /Paperwork/ });
  await panel.getByRole('radio', { name: /Plot plan/ }).click({ force: true });
  const plot = panel.locator('.plot-preview [data-testid="plot-plan-metres"]');
  await expect(plot).toBeVisible();
  const paperPlot = await plot.evaluate(node => node.outerHTML);
  await panel.getByRole('button', { name: 'Print full book' }).click();
  await page.emulateMedia({ media: 'print' });
  const print = page.locator('.print-sheet [data-testid="plot-plan-metres"]');
  await expect(print).toBeVisible();
  const printPlot = await print.evaluate(node => node.outerHTML);
  await page.emulateMedia({ media: 'screen' });
  await paper.getByRole('button', { name: /Close/ }).click();
  return { mvr, glb, show, paperPlot, printPlot };
}

test('the on-axis grid sample matches Measure, respects local visibility and stays out of exports @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => { window.print = () => {}; });
  await openDesk(page);
  const files = await openFiles(page);
  const show = singleHeadShow();
  await files.getByLabel('Open show file').setInputFiles({
    name: 'lux-reference.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(files).toBeHidden({ timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe(show.rig.name);

  await setLux(page, true);
  await page.getByTestId('topbar-measure-toggle').click();
  const readout = page.getByTestId('measure-lux');
  await expect(readout).toContainText(/\blx\b/);
  await expect.poll(async () => (await lux(page)).maxLux).toBeGreaterThan(0);
  const { axis, reading } = await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    const axis = probe.measureSnapshot().units[0];
    return { axis, reading: probe.sampleLuxAtWorldPoint(axis.hitPoint) };
  });
  expect(axis.unitId.toLowerCase()).toBe(fixtureId);
  expect(axis.luxLiveEst).toBeGreaterThan(0);
  expect(axis.incidenceDeg).toBeCloseTo(0, 5);
  expect(reading.unknownLumensHits).toBe(0);
  expect(Math.abs(reading.lux - axis.luxLiveEst)).toBeLessThan(1e-6);
  const summary = await lux(page);
  expect(Math.abs(summary.maxLux - axis.luxLiveEst)).toBeLessThan(1e-6);
  expect(summary).toMatchObject({ exportRole: 'preview', characterizedFixtures: 1, unknownLumensFixtures: 0 });
  const visibleLux = Number((await readout.textContent()).match(/[\d,.]+/)[0].replaceAll(',', ''));
  expect(Math.abs(visibleLux - axis.luxLiveEst)).toBeLessThanOrEqual(0.5);
  await page.getByRole('button', { name: 'Close measure overlay' }).click();

  const layers = page.locator('summary').filter({ hasText: /^Layers$/ });
  await layers.click();
  const hide = page.getByRole('checkbox', { name: 'Hide layer 1: Photometric reference' });
  await hide.check();
  await expect.poll(async () => (await lux(page)).characterizedFixtures).toBe(0);
  expect((await lux(page)).maxLux).toBe(0);
  await hide.uncheck();
  await expect.poll(async () => (await lux(page)).characterizedFixtures).toBe(1);
  await layers.click();

  // GLB captures live fixture materials and poses. Hold the scene at the same frame for both exports.
  await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(true));
  const withLux = await exportGeometry(page);
  await setLux(page, false);
  const withoutLux = await exportGeometry(page);
  expect(withLux.glb.equals(withoutLux.glb)).toBe(true);
  expect(strFromU8(withLux.mvr['GeneralSceneDescription.xml'])).toBe(strFromU8(withoutLux.mvr['GeneralSceneDescription.xml']));
  expect(withLux.mvr).toEqual(withoutLux.mvr);
  expect(withLux.paperPlot).toBe(withoutLux.paperPlot);
  expect(withLux.printPlot).toBe(withoutLux.printPlot);
  expect(withLux.show).toEqual(withoutLux.show);
  await assertOutputOff(page);

  await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(false));
  await setLux(page, true);
  await button(page, 'Cinema mode').click();
  await expect(legend(page)).toHaveCount(0);
  await expect.poll(async () => (await lux(page)).enabled).toBe(false);
  const stopped = (await lux(page)).sampleCount;
  await afterFrames(page, 16);
  expect((await lux(page)).sampleCount).toBe(stopped);
  await page.reload();
  await page.waitForFunction(() => typeof window.stageforgeProbe?.luxOverlay === 'function');
  await expect.poll(async () => (await lux(page)).sampleCount).toBe(0);
  await expect(legend(page)).toHaveCount(0);
  await assertOutputOff(page);
});

test('Arena Rock Lux sampling stays within the preview frame budget @safety @serial-perf', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDesk(page);
  await openLegacyArena(page);
  await selectArenaRock(page);
  const measureFrames = () => page.evaluate(() => window.stageforgeProbe.measureFrames({ warmupFrames: 15, sampleFrames: 45, gpu: false }));
  const off = await measureFrames();
  await setLux(page, true);
  const samplesBefore = (await lux(page)).sampleCount;
  const on = await measureFrames();
  const sampled = (await lux(page)).sampleCount - samplesBefore;
  const summary = { off: { cpu: off.cpuTotalMs, interval: off.frameIntervalMs }, on: { cpu: on.cpuTotalMs, interval: on.frameIntervalMs }, sampled };
  await info.attach('Arena Rock off/on frame timings', { body: JSON.stringify(summary, null, 2), contentType: 'application/json' });
  console.log(JSON.stringify(summary));
  expect(off.recordedFrames).toBe(45);
  expect(on.recordedFrames).toBe(45);
  expect(sampled).toBeGreaterThan(0);
  expect(on.cpuTotalMs.p95).toBeLessThanOrEqual(Math.max(off.cpuTotalMs.p95 * 1.6, off.cpuTotalMs.p95 + 8));
  expect(on.frameIntervalMs.p95).toBeLessThanOrEqual(Math.max(off.frameIntervalMs.p95 * 2, 100));
  await assertOutputOff(page);
});

for (const viewport of [{ width: 375, height: 667 }, { width: 874, height: 402 }]) {
  test.describe(`${viewport.width}×${viewport.height} touch desk`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });

    test('applies the phone cell cap before sampling and fits the Lux control and legend @safety', async ({ page }) => {
      await page.setViewportSize({ width: 1024, height: 768 });
      await openDesk(page);
      await setLux(page, true);
      await expect.poll(async () => (await lux(page)).sampleCount).toBeGreaterThan(0);
      const before = (await lux(page)).sampleCount;

      await page.setViewportSize(viewport);
      await expect(page.locator('.stage-workstation')).toHaveAttribute('data-phone', 'true');
      await expect.poll(async () => {
        const s = await lux(page);
        return s.phone === true && s.grid !== null && s.sampleCount > before;
      }).toBe(true);
      const summary = await lux(page);
      expect(summary.phone).toBe(true);
      expect(summary.grid.cellCount).toBeGreaterThan(0);
      expect(summary.grid.cellCount).toBeLessThanOrEqual(600);
      expect(summary.grid.cellSizeM).toBeGreaterThanOrEqual(0.5);
      await expect(legend(page)).toContainText('Phone cap active');
      await expectLegendFits(page);
      await setLux(page, false, true);
      await assertOutputOff(page);
    });
  });
}
