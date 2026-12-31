import { expect } from '@playwright/test';

async function tap(page, id) {
  await page.waitForFunction(() => window.stageforgeXrShowProbe.read().xr.audience?.inputEnabled);
  const tappedFrame = await page.evaluate((control) => {
    const probe = window.stageforgeXrShowProbe;
    const frame = probe.read().xr.frames;
    probe.transientPointer(control);
    return frame;
  }, id);
  // The HUD rejects a second transient tap in the same XR frame.
  await page.waitForFunction((frame) => {
    const { xr } = window.stageforgeXrShowProbe.read();
    return xr.frames > frame && xr.lastViews === 2 && xr.lastCalls > 0 && xr.audience?.inputEnabled;
  }, tappedFrame);
}

// Only for before/after comparisons. The seat and section sweeps still run live.
// A running show changes its draw list between two seeks, and an open HUD can
// disappear during the sample. Hold both constant and count rendered XR frames.
export async function withPausedXr(page, readViews) {
  const { playing: resume, hudOpen } = await page.evaluate(() => {
    const { playing, hudOpen } = window.stageforgeXrShowProbe.read();
    return { playing, hudOpen };
  });
  if (resume) await tap(page, 'play-pause');
  let sampleFailed = false;
  try {
    await page.waitForFunction(() => window.stageforgeXrShowProbe.read().audioState === 'paused');
    return await readViews();
  } catch (error) {
    sampleFailed = true;
    throw error;
  } finally {
    try {
      if (resume) {
        await tap(page, 'play-pause');
        await page.waitForFunction(() => window.stageforgeXrShowProbe.read().playing);
      }
      if (await page.evaluate(() => window.stageforgeXrShowProbe.read().hudOpen) !== hudOpen) {
        await tap(page, hudOpen ? 'show-hud' : 'hide-hud');
        await page.waitForFunction(open => window.stageforgeXrShowProbe.read().hudOpen === open, hudOpen);
      }
    } catch (cleanupError) {
      // Restore the original controls when possible without masking a failed sample.
      if (!sampleFailed) throw cleanupError;
    }
  }
}

export async function sampleFixedXrView(page, frames, settleMs = 0) {
  if (await page.evaluate(() => window.stageforgeXrShowProbe.read().hudOpen)) await tap(page, 'hide-hud');
  await page.waitForFunction(() => !window.stageforgeXrShowProbe.read().hudOpen);
  const result = await page.evaluate(async ({ frames, settleMs }) => {
    const probe = window.stageforgeXrShowProbe;
    const advance = async count => {
      const target = probe.read().xr.frames + count;
      while (probe.read().xr.frames < target) await new Promise(requestAnimationFrame);
    };
    const sample = () => {
      const show = probe.read();
      const diagnostics = probe.opticsDiagnostics();
      return {
        frame: show.xr.frames, calls: show.xr.maxEyeCalls, tris: show.xr.maxEyeTriangles,
        view: { act: show.actNumber, seat: show.viewpoint, section: show.sectionIndex,
          time: show.timeSeconds, state: show.audioState, hud: show.hudOpen },
        batches: diagnostics?.venueMerge?.batches, released: diagnostics?.batcher?.released,
        fallback: diagnostics?.xrBudgetFallbackStep ?? 0,
      };
    };
    const start = performance.now();
    await advance(30);
    while (performance.now() - start < settleMs) await new Promise(requestAnimationFrame);
    const first = sample();
    probe.resetXrBudgetPeak();
    await advance(frames);
    return { first, last: sample(), peak: probe.read().xr.budgetPeak };
  }, { frames, settleMs });
  const { first, last, peak } = result;
  expect(first.view).toMatchObject({ state: 'paused', hud: false });
  expect(last.view).toEqual(first.view);
  expect(last.frame - first.frame).toBeGreaterThanOrEqual(frames);
  expect(first.fallback).toBe(0);
  expect(last.fallback).toBe(0);
  expect(peak.maxEyeCalls).toBeGreaterThan(0);
  expect(peak.maxEyeCalls).toBeLessThanOrEqual(165);
  expect(peak.maxEyeTriangles).toBeLessThanOrEqual(420_000);
  return result;
}
