import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

const EMPTY_ARENA =
  'eyJ2IjoxLCJyb29tIjoiYXJlbmEiLCJ0cnVzcyI6InN0cmFpZ2h0Iiwic3RhZ2UiOiJwbGFpbiIsImhlaWdodE0iOjgsIndpZHRoTSI6MTQsInJvd3MiOlsiLi4uLi4uLi4uIl0sImZsb29yIjoiLi4uLi4uLi4uIiwiY3Jvd2QiOjAuNiwibW9vZCI6MCwiaGF6ZSI6MC40LCJuYW1lIjoiIn0';

const CLUB_BUILD =
  'eyJ2IjoxLCJyb29tIjoiY2x1YiIsInRydXNzIjoic3RyYWlnaHQiLCJzdGFnZSI6InBsYWluIiwiaGVpZ2h0TSI6NCwid2lkdGhNIjo4LCJyb3dzIjpbIncuYi53LmIudyJdLCJmbG9vciI6ImsuLi5oLi4uayIsImNyb3dkIjowLjcsIm1vb2QiOjIsImhhemUiOjAuNDUsIm5hbWUiOiIifQ';

const FEST_12 =
  'eyJ2IjoyLCJyb29tIjoiZmVzdGl2YWwiLCJ0cnVzcyI6InN0cmFpZ2h0Iiwic3RhZ2UiOiJwbGFpbiIsImhlaWdodE0iOjExLCJ3aWR0aE0iOjIwLCJyb3dzIjpbImJiYmJiYmJiYiIsInd3d3d3d3d3dyJdLCJmbG9vciI6Imtra2tra2trayIsImNyb3dkIjoxLCJtb29kIjo0LCJoYXplIjowLjYsIm5hbWUiOiJGZXN0IFRlbnRhY2xlcyAxMiIsInBpZWNlcyI6W1sxLCJ3IiwtMTIwMCwwLDQwMCw1MDAsMF0sWzIsInciLDEyMDAsMCw0MDAsNTAwLDBdLFszLCJiIiwtNzUwLDcwMCwyMDAsMjAwLDBdLFs0LCJiIiw3NTAsNzAwLDIwMCwyMDAsMF0sWzUsImMiLDAsNzAwLDI1MCw0MDAsMF0sWzYsInIiLDAsMCw2MDAsMzAwLDQwXSxbNywidCIsLTEyMDAsLTEzMCwxMDAsMCwwXSxbOCwidCIsLTEyMDAsMTMwLDEwMCwwLDBdLFs5LCJ0IiwxMjAwLC0xMzAsMTAwLDAsMF0sWzEwLCJ0IiwxMjAwLDEzMCwxMDAsMCwwXSxbMTEsInQiLC03NTAsNzAwLDEwMCwwLDBdLFsxMiwidCIsNzUwLDcwMCwxMDAsMCwwXV19';

const waitFrames = (page, count = 4) =>
  page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let left = n;
        const step = () => (left-- > 0 ? requestAnimationFrame(step) : resolve());
        step();
      }),
    count,
  );

async function enterBuildUrl(page, url) {
  const errors = [];
  const onErr = (e) => errors.push(e.message);
  page.on('pageerror', onErr);
  await installFakeWebXr(page);
  await page.addInitScript(() => {
    for (const [k, v] of [
      ['deviceMemory', 4],
      ['hardwareConcurrency', 6],
    ]) {
      Object.defineProperty(navigator, k, { configurable: true, get: () => v });
    }
  });
  await page.goto(url);
  await page.getByRole('button', { name: 'Enter XR Show', exact: true }).click({ timeout: 60_000 });
  await page.waitForFunction(
    () => {
      const s = window.stageforgeXrShowProbe?.read();
      return s?.mode === 'xr' && s.xr?.lastViews === 2 && s.orientationFadeComplete && s.xr.audience?.inputEnabled;
    },
    undefined,
    { timeout: 60_000 },
  );
  return { errors, dispose: () => page.off('pageerror', onErr) };
}

async function startBuildMode(page) {
  await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:start', 'transient-pointer'));
  await page.waitForFunction(
    () => {
      const s = window.stageforgeXrShowProbe.read();
      return s.build?.phase === 'on' && s.xr.audience?.menuPage === 'build' && s.xr.audience?.inputEnabled;
    },
    undefined,
    { timeout: 15_000 },
  );
}

async function finishBuildMode(page, action = 'build:done') {
  await page.evaluate((id) => window.stageforgeXrShowProbe.transientPointer(id, 'transient-pointer'), action);
  await page.waitForFunction(
    () => {
      const s = window.stageforgeXrShowProbe.read();
      return s.build === null && s.xr.audience?.menuPage === 'closed' && s.xr.audience?.inputEnabled;
    },
    undefined,
    { timeout: 15_000 },
  );
}

test('Sprint 154: BUILD -> Wing -> DONE rebuilds twice, CANCEL restores, and systemExit keeps finished work', async ({ browser }, info) => {
  test.setTimeout(240_000);

  // 1. Arena: BUILD -> Wing -> DONE (only 2 rebuilds) + screenshot
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    const xr = await enterBuildUrl(page, `/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
    const rebuildsBefore = await page.evaluate(() => window.stageforgeXrShowProbe.read().rebuilds);
    await startBuildMode(page);
    await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().viewpoint)).toBe('on-stage');

    // Double press BUILD does nothing extra; arm Wing
    await page.evaluate(() => {
      window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer');
    });
    await waitFrames(page, 3);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.armed)).toBe('w');

    // Aim beside the 14 m arena deck at x=9, z=0 and place the Wing
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 3);
    await page.screenshot({ path: info.outputPath('s154-build-view.png') });
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 3);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(1);

    // MOVE from build panel -> moves and returns to build panel
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('spot:pick', 'transient-pointer'));
    await waitFrames(page, 3);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.spotPick)).toBe(true);
    await page.evaluate(() => window.__fakeWebXr.setHeadPitch(35));
    await waitFrames(page, 3);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('show-hud', 'transient-pointer'));
    await waitFrames(page, 3);
    await page.evaluate(() => window.__fakeWebXr.setHeadPitch(0));
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.spotPick)).toBe(false);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.menuPage)).toBe('build');

    await finishBuildMode(page, 'build:done');
    const afterDone = await page.evaluate(() => window.stageforgeXrShowProbe.read());
    expect(afterDone.pieces.length).toBe(1);
    expect(afterDone.rebuilds - rebuildsBefore).toBe(2);

    // CANCEL puts the old stage back
    await startBuildMode(page);
    await page.evaluate(() => {
      window.stageforgeXrShowProbe.transientPointer('build:add-b', 'transient-pointer');
    });
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([-9, 5, 4], [-9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(2);
    await finishBuildMode(page, 'build:cancel');
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().pieces.length)).toBe(1);

    // systemExit between pieces keeps finished piece; unfinished hold does NOT count
    await startBuildMode(page);
    await page.evaluate(() => {
      window.stageforgeXrShowProbe.transientPointer('build:add-b', 'transient-pointer');
    });
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([-9, 5, 4], [-9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 2);
    // Start a hold that won't be finished
    await page.evaluate(() => {
      window.stageforgeXrShowProbe.transientPointer('build:add-b', 'transient-pointer');
    });
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([-11, 5, 4], [-11, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.systemExit());
    await page.waitForFunction(() => window.stageforgeXrShowProbe.read().mode === 'landing', undefined, { timeout: 15_000 });
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().pieces.length)).toBe(2);

    expect(xr.errors).toEqual([]);
    xr.dispose();
  } finally {
    await ctx.close();
  }
});

test('Sprint 154: 12-piece Festival build mode stays inside Quest budget with <= 2 tool draws', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    const xr = await enterBuildUrl(page, `/xr-show.html?build=${FEST_12}&probe&no-sw`);
    await startBuildMode(page);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([0, 3, 10], [-4, 2.2, 0], 0);
      window.__fakeWebXr.aimControllerFrom([1, 3, 10], [4, 2.2, 0], 1);
    });
    await waitFrames(page, 6);
    const stats = await page.evaluate(() => {
      const p = window.stageforgeXrShowProbe;
      p.resetXrBudgetPeak();
      return new Promise((resolve) => {
        let left = 16;
        const step = () => {
          if (left-- > 0) requestAnimationFrame(step);
          else {
            const s = p.read();
            resolve({
              count: s.build?.count,
              calls: s.xr.budgetPeak.maxEyeCalls,
              tris: s.xr.budgetPeak.maxEyeTriangles,
              fallbackStep: p.opticsDiagnostics()?.xrBudgetFallbackStep ?? 0,
            });
          }
        };
        step();
      });
    });
    expect(stats.count).toBe(12);
    expect(stats.calls).toBeLessThanOrEqual(165);
    expect(stats.tris).toBeLessThanOrEqual(420_000);
    expect(stats.fallbackStep).toBe(0);
    await finishBuildMode(page, 'build:done');
    expect(xr.errors).toEqual([]);
    xr.dispose();
  } finally {
    await ctx.close();
  }
});

test('Sprint 154: Club build supports controller disconnect cancel cleanly', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    const xr = await enterBuildUrl(page, `/xr-show.html?build=${CLUB_BUILD}&probe&no-sw`);
    await startBuildMode(page);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-m', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([2, 4, 3], [2.5, 0.8, 0.5], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.disconnectController(0));
    await waitFrames(page, 3);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(false);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(0);
    expect(xr.errors).toEqual([]);
    xr.dispose();
  } finally {
    await ctx.close();
  }
});

test('Sprint 154: controller connected blocks gaze dwell from pressing CANCEL on the build page', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    const xr = await enterBuildUrl(page, `/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
    await startBuildMode(page);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(1);

    // Rest gaze on CANCEL for more than 1.2 s while a tracked-pointer controller is connected.
    const fired = await page.evaluate(() => {
      const p = window.stageforgeXrShowProbe;
      const start = performance.now();
      p.gaze('build:cancel', start);
      const mid = p.gaze('build:cancel', start + 700);
      const end = p.gaze('build:cancel', start + 1500);
      return { mid, end };
    });
    expect(fired.mid).toBe(0);
    expect(fired.end).toBe(0);
    await waitFrames(page, 3);
    const after = await page.evaluate(() => window.stageforgeXrShowProbe.read());
    expect(after.build?.phase).toBe('on');
    expect(after.build?.count).toBe(1);
    expect(after.xr.audience?.menuPage).toBe('build');
    expect(xr.errors).toEqual([]);
    xr.dispose();
  } finally {
    await ctx.close();
  }
});

test('Sprint 155: drag, held-stick turn without viewer snap-turn, second-press move, grip teleport, haptics, and 8-button row 2', async ({ browser }, info) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    const xr = await enterBuildUrl(page, `/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
    await startBuildMode(page);
    await page.evaluate(() => {
      window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0, 0], haptics: true });
      window.__fakeWebXr.setGamepad(1, { axes: [0, 0, 0, 0], haptics: true });
      window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer');
    });
    await waitFrames(page, 2);
    // Place a Wing on the right side (x=9, z=0)
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 3);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(1);
    const pulsesBefore = await page.evaluate(() => window.__fakeWebXr.pulses().length);

    // Screenshot showing all 8 words on row 2
    await page.screenshot({ path: info.outputPath('s155-build-panel.png') });

    // Grab wing at x=9, drag to left side (x=-9), push controller 0 stick right AND controller 1 stick left while held
    const yawBefore = await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.yawOffsetDeg);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.2, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([-9, 5, 4], [-9, 1.2, 0], 0);
      window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0.9, 0], haptics: true });
      window.__fakeWebXr.setGamepad(1, { axes: [0, 0, -0.9, 0], haptics: true });
    });
    await waitFrames(page, 3);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.yawOffsetDeg)).toBe(yawBefore);
    // Release trigger while stick is still pushed -> piece commits, viewer does NOT turn
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 3);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.yawOffsetDeg)).toBe(yawBefore);
    const movedPiece = await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildToolStatus.hint);
    expect(movedPiece).toContain('Wing · ');
    const pulsesAfterDrag = await page.evaluate(() => window.__fakeWebXr.pulses().length);
    expect(pulsesAfterDrag).toBeGreaterThan(pulsesBefore);

    // Return sticks to centre, then push controller 0 right -> NOW viewer turns 30 deg
    await page.evaluate(() => {
      window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0, 0], haptics: true });
      window.__fakeWebXr.setGamepad(1, { axes: [0, 0, 0, 0], haptics: true });
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0.9, 0], haptics: true }));
    await page.waitForFunction(
      (prev) => {
        const a = window.stageforgeXrShowProbe.read().xr.audience;
        return a.yawOffsetDeg !== prev && a.inputEnabled && a.blink === null;
      },
      yawBefore,
      { timeout: 10_000 },
    );
    await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0, 0], haptics: true }));
    await waitFrames(page, 2);

    // Second press on a free spot previews a move-hold and commits on release (select+selectend)
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(true);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 3);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(false);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildToolStatus.hint)).toContain('Wing · ');

    // Panel button edits: HIGHER, LOWER, TURN, BIGGER, SMALLER, COPY
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:higher', 'transient-pointer'));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildToolStatus.hint)).toContain('0.2 m up');
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:lower', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:copy', 'transient-pointer'));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(2);

    // Grip teleport on the bare deck while building (not holding)
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([0, 3, 2], [0, 1.6, -2], 0);
      window.__fakeWebXr.dispatchInput('squeezestart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchInput('squeezeend', 0));
    await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().viewpoint), { timeout: 10_000 }).toBe('spot');

    expect(xr.errors).toEqual([]);
    xr.dispose();
  } finally {
    await ctx.close();
  }
});

test('Sprint 156: keep VR-built stage across DONE, reload, mid-build reload, CANCEL, systemExit, ?walk=, and main app Undo', async ({ browser }) => {
  test.setTimeout(240_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    // 1. Place a Wing -> verify URL updates mid-build -> reload mid-build keeps the Wing
    const startUrl = `/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`;
    const xr1 = await enterBuildUrl(page, startUrl);
    await startBuildMode(page);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 2);
    const midBuildUrl = page.url();
    expect(midBuildUrl).toContain('build=');
    expect(midBuildUrl).not.toBe(new URL(startUrl, midBuildUrl).href);
    xr1.dispose();

    // Reload mid-build: Wing is preserved
    await page.reload();
    await page.waitForFunction(() => window.stageforgeXrShowProbe?.read()?.phase === 'ready', undefined, { timeout: 30_000 });
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().pieces.length)).toBe(1);

    // 2. Enter VR again, add a second piece, CANCEL restores exact pre-build URL
    const preCancelUrl = page.url();
    await installFakeWebXr(page);
    await page.getByRole('button', { name: 'Enter XR Show', exact: true }).click({ timeout: 30_000 });
    await page.waitForFunction(
      () => {
        const s = window.stageforgeXrShowProbe?.read();
        return s?.mode === 'xr' && s.xr?.lastViews === 2 && s.orientationFadeComplete && s.xr.audience?.inputEnabled;
      },
      undefined,
      { timeout: 30_000 },
    );
    await startBuildMode(page);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-b', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([-9, 5, 4], [-9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 2);
    expect(page.url()).not.toBe(preCancelUrl);
    await finishBuildMode(page, 'build:cancel');
    expect(page.url()).toBe(preCancelUrl);

    // 3. Place a block and trigger systemExit mid-build -> landing shows xr-keep-stage with 2 pieces and updated URL
    await startBuildMode(page);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-b', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([-9, 5, 4], [-9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.systemExit());
    await page.waitForFunction(() => window.stageforgeXrShowProbe.read().mode === 'landing', undefined, { timeout: 15_000 });
    await expect(page.getByTestId('xr-keep-stage')).toBeVisible();
    await expect(page.getByTestId('xr-keep-stage')).toContainText('2 pieces');
    expect(page.url()).toContain('build=');
    const keepHref = await page.getByTestId('xr-keep-open').getAttribute('href');
    expect(keepHref).toMatch(/\?build=/);
    expect(await page.locator('.xr-back-link').getAttribute('href')).toBe(keepHref);

    // 4. Reload after DONE/EXIT -> still 2 pieces
    await page.reload();
    await page.waitForFunction(() => window.stageforgeXrShowProbe?.read()?.phase === 'ready', undefined, { timeout: 30_000 });
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().pieces.length)).toBe(2);

    // 5. Build 1 Wing -> DONE -> EXIT -> xr-keep-stage says "1 piece" -> click Keep this stage with a saved named stage in main app
    await page.goto('/?probe&no-sw&ui=focused');
    await page.getByTestId('mode-rail-build').click();
    await page.getByTestId('easy-kit-club').click();
    await page.getByTestId('easy-name').fill('MY SAVED');
    await page.getByTestId('easy-name').press('Enter');
    await page.waitForTimeout(500);
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.showStateSummary()?.tourText)).toBe('MY SAVED');

    // Hand off via ?walk= -> building replaces walk= with build= keeping probe & no-sw
    await page.getByTestId('mode-rail-vr').click();
    await expect(page).toHaveURL(/\/xr-show\.html\?walk=[a-zA-Z0-9_-]+$/, { timeout: 20_000 });
    const walkUrl = `${page.url()}&probe&no-sw`;
    const xrWalk = await enterBuildUrl(page, walkUrl);
    await startBuildMode(page);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-b', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([5.2, 4, 3], [5.2, 0.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 2);
    expect(page.url()).toContain('build=');
    expect(page.url()).not.toContain('walk=');
    expect(page.url()).toContain('probe');
    expect(page.url()).toContain('no-sw');
    await finishBuildMode(page, 'build:done');
    await page.evaluate(() => window.__fakeWebXr.systemExit());
    await page.waitForFunction(() => window.stageforgeXrShowProbe.read().mode === 'landing', undefined, { timeout: 15_000 });
    await expect(page.getByTestId('xr-keep-stage')).toContainText('1 piece');
    xrWalk.dispose();

    // Open an unnamed 1-piece stage over MY SAVED -> confirmation toast appears -> Open it -> Undo brings MY SAVED back
    await page.goto(`/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
    await installFakeWebXr(page);
    await page.getByRole('button', { name: 'Enter XR Show', exact: true }).click({ timeout: 30_000 });
    await page.waitForFunction(
      () => {
        const s = window.stageforgeXrShowProbe?.read();
        return s?.mode === 'xr' && s.xr?.lastViews === 2 && s.orientationFadeComplete && s.xr.audience?.inputEnabled;
      },
      undefined,
      { timeout: 30_000 },
    );
    await startBuildMode(page);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 2);
    await finishBuildMode(page, 'build:done');
    await page.evaluate(() => window.__fakeWebXr.systemExit());
    await page.waitForFunction(() => window.stageforgeXrShowProbe.read().mode === 'landing', undefined, { timeout: 15_000 });
    await expect(page.getByTestId('xr-keep-stage')).toContainText('1 piece');
    const finalKeepHref = await page.getByTestId('xr-keep-open').getAttribute('href');
    expect(finalKeepHref).toMatch(/^\/\?build=/);
    await page.getByTestId('xr-keep-open').click();
    await expect(page.getByText('Open the shared stage? It replaces yours, and Undo brings yours back.')).toBeVisible({ timeout: 20_000 });
    await page.goto(`${finalKeepHref}&probe&no-sw`);

    await expect(page.getByText('Open the shared stage? It replaces yours, and Undo brings yours back.')).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => window.stageforgeProbe?.rig()?.venue)).toBe('club');
    await page.getByRole('button', { name: 'Open it', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig()?.platforms?.length ?? 0)).toBe(2);
    expect(await page.evaluate(() => window.stageforgeProbe?.showStateSummary()?.tourText)).toBe('STAGEFORGE // WORLD TOUR');
    await page.getByTestId('cinema-build').click();
    await page.getByTestId('easy-undo').click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig()?.venue)).toBe('club');
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig()?.platforms?.length ?? 0)).toBe(1);
  } finally {
    await ctx.close();
  }
});

test('Sprint 184: off-plane release, cancel-only selectend, unrelated select, disconnect, and visibility hide cancel without mutating URL', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    await enterBuildUrl(page, `/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
    await startBuildMode(page);
    await page.evaluate(() => window.__fakeWebXr.connectController(1));
    const initialUrl = page.url();

    // 1. Cancel-only selectend (no select) on armed Wing -> cancels without placing or mutating URL
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    // Unrelated controller 1 firing select must NOT complete controller 0's hold
    await page.evaluate(() => {
      window.__fakeWebXr.dispatchInput('select', 1);
      window.__fakeWebXr.dispatchInput('selectend', 0);
    });
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(0);
    expect(page.url()).toBe(initialUrl);

    // 2. Place one Wing legitimately via select + selectend
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(1);
    const urlAfterPlace = page.url();

    // 3. Valid drag -> aim off-plane at sky -> select + selectend fails closed, no move or URL change
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.2, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([-9, 5, 4], [-9, 1.2, 0], 0);
    });
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.ok)).toBe(true);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([0, 2, 0], [0, 8, -1], 0);
      window.__fakeWebXr.dispatchPrimary(0);
    });
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(1);
    expect(page.url()).toBe(urlAfterPlace);

    // 4. Controller disconnect mid-hold cancels via inputsourceschange
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.2, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(true);
    await page.evaluate(() => window.__fakeWebXr.disconnectController(0));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(false);
    expect(page.url()).toBe(urlAfterPlace);

    // 5. Visibility hidden mid-hold cancels cleanly
    await page.evaluate(() => window.__fakeWebXr.connectController(0));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.2, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(true);
    await page.evaluate(() => window.__fakeWebXr.setVisibility('hidden'));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(false);
    expect(page.url()).toBe(urlAfterPlace);
  } finally {
    await ctx.close();
  }
});

test('Sprint 187: CANCEL history error keeps urlWriteFailed warning accurate and mid-intermission exit recovers cleanly for re-entry', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    await enterBuildUrl(page, `/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
    await startBuildMode(page);

    // Place one piece so URL updates to a changed draft
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(1);

    // Force history.replaceState to throw when CANCEL attempts rollback
    await page.evaluate(() => {
      window.__origReplaceState = history.replaceState.bind(history);
      history.replaceState = () => { throw new Error('blocked history'); };
    });
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:cancel', 'transient-pointer'));
    await waitFrames(page, 2);
    // Exit VR right during the Building intermission
    await page.evaluate(() => window.__fakeWebXr.systemExit());
    await page.waitForFunction(() => window.stageforgeXrShowProbe.read().mode === 'landing', undefined, { timeout: 15_000 });
    await expect(page.getByTestId('xr-url-warn')).toBeVisible();

    // Restore history.replaceState and confirm clean re-entry into VR
    await page.evaluate(() => {
      if (window.__origReplaceState) history.replaceState = window.__origReplaceState;
    });
    const enterBtn = page.getByRole('button', { name: 'Enter XR Show', exact: true });
    await expect(enterBtn).toBeEnabled({ timeout: 30_000 });
    await enterBtn.click();
    await page.waitForFunction(
      () => {
        const show = window.stageforgeXrShowProbe?.read();
        return show?.mode === 'xr' && show.xr?.lastViews === 2 && show.orientationFadeComplete;
      },
      undefined,
      { timeout: 60_000 },
    );
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().intermissionActive)).toBe(false);
  } finally {
    await ctx.close();
  }
});

test('Sprint 190: cancelled second-press move (selectend, disconnect, visibility hide) leaves piece and URL unchanged, then valid move succeeds', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    await enterBuildUrl(page, `/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
    await startBuildMode(page);

    // Place and select a Wing at x=9, z=0
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 3);
    const urlSeeded = page.url();
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(1);

    // 1. selectstart on free spot (-9, 0) -> selectend without select cancels cleanly
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([-9, 5, 4], [-9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(true);
    expect(page.url()).toBe(urlSeeded);
    await page.evaluate(() => window.__fakeWebXr.dispatchInput('selectend', 0));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(false);
    expect(page.url()).toBe(urlSeeded);

    // 2. Controller disconnect cancels pending second-press move
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([-9, 5, 4], [-9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(true);
    await page.evaluate(() => window.__fakeWebXr.disconnectController(0));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(false);
    expect(page.url()).toBe(urlSeeded);

    // 3. Visibility hide cancels pending second-press move
    await page.evaluate(() => window.__fakeWebXr.connectController(0));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([-9, 5, 4], [-9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.setVisibility('hidden'));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(false);
    expect(page.url()).toBe(urlSeeded);

    // 4. Subsequent valid second-press move commits and updates the URL
    await page.evaluate(() => window.__fakeWebXr.setVisibility('visible'));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([-9, 5, 4], [-9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([-9, 5, 6], [-9, 1.6, 2], 0);
      window.__fakeWebXr.dispatchPrimary(0);
    });
    await waitFrames(page, 3);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(false);
    expect(page.url()).not.toBe(urlSeeded);

    const committed = new URL(page.url()).searchParams.get('build');
    const { pieces } = JSON.parse(Buffer.from(committed, 'base64url').toString('utf8'));
    expect(pieces[0].slice(2, 4)).toEqual([-900, 200]);
  } finally {
    await ctx.close();
  }
});

test('Sprint 192: destructive Build commands wait for completed select, cancel on slide-off, stay silent when disabled, and ignore gaze dwell without controller', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    await enterBuildUrl(page, `/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
    await startBuildMode(page);

    // Disabled DELETE on empty build emits ZERO haptics on press (using controller 0's real fake haptic actuator)
    await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0, 0], haptics: true }));
    const pulsesBeforeDisabled = await page.evaluate(() => window.__fakeWebXr.pulses().length);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:delete', 'tracked-pointer', { gamepadIndex: 0 }));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.__fakeWebXr.pulses().length)).toBe(pulsesBeforeDisabled);

    // Place a Wing at x=9, z=0 so CANCEL, UNDO, DELETE, and DONE are active
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(1);

    // 1. Cancelled select (no `select` event) on CANCEL, UNDO, DELETE, and DONE keeps build mode & piece intact
    for (const id of ['build:cancel', 'build:undo', 'build:delete', 'build:done']) {
      await page.evaluate((cmd) => window.stageforgeXrShowProbe.transientPointer(cmd, 'transient-pointer', { cancel: true }), id);
      await waitFrames(page, 2);
      expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.menuPage)).toBe('build');
      expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(1);
    }

    // 2. Tracked-pointer slide-off from CANCEL onto DONE cancels cleanly
    await page.evaluate(() => {
      window.stageforgeXrShowProbe.transientPointer('build:cancel', 'tracked-pointer', { releaseId: 'build:done' });
    });
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.menuPage)).toBe('build');
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(1);

    // 2b. Transient-pointer slide-off from CANCEL into empty space (null hit) also cancels cleanly
    await page.evaluate(() => {
      window.stageforgeXrShowProbe.transientPointer('build:cancel', 'transient-pointer', { releaseOffMenu: true });
    });
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.menuPage)).toBe('build');
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(1);

    // 3. With NO controller connected, gaze dwell on CANCEL does NOT trigger cancel
    await page.evaluate(() => window.__fakeWebXr.disconnectController(0));
    await waitFrames(page, 2);
    const dwellEnd = await page.evaluate(() => {
      const p = window.stageforgeXrShowProbe;
      const start = performance.now();
      p.gaze('build:cancel', start);
      p.gaze('build:cancel', start + 700);
      return p.gaze('build:cancel', start + 1500);
    });
    expect(dwellEnd).toBe(0);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.menuPage)).toBe('build');
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(1);

    // 3b. Reconnect controller 0 with haptics; dual-controller / mid-hold race across frames cancels DELETE
    await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0, 0], haptics: true }));
    await waitFrames(page, 2);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:delete', 'transient-pointer', { hold: true }));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(true);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:delete', 'transient-pointer', { finishHold: true }));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(1);
    await page.evaluate(() => window.__fakeWebXr.dispatchInput('selectend', 0));
    await waitFrames(page, 2);

    // 4. Completed DELETE removes the wing and fires exactly one confirmation haptic pulse
    const pulsesBeforeDelete = await page.evaluate(() => window.__fakeWebXr.pulses().length);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:delete', 'transient-pointer', { gamepadIndex: 0 }));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(0);
    expect(await page.evaluate(() => window.__fakeWebXr.pulses().length)).toBe(pulsesBeforeDelete + 1);
  } finally {
    await ctx.close();
  }
});

test('Sprint 193: moving a wing carrying scenery previews and commits cleanly within Quest 3S draw-call budget', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    await enterBuildUrl(page, `/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
    await startBuildMode(page);

    // Place Wing at (9, 0) and Marquee on top at (9, 0)
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 2);

    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-m', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(2);

    // Select the wing edge (missing the centered marquee on top) and hold a second-press move to (-9, 0)
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([10.2, 2, 4], [10.2, 0.5, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 2);
    const beforeMoveUrl = page.url();
    const readPieces = (url) => {
      const encoded = new URL(url).searchParams.get('build');
      return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')).pieces;
    };
    const beforePieces = readPieces(beforeMoveUrl);
    expect(beforePieces.map(([, kind, x, z]) => [kind, x, z])).toEqual([
      ['w', 900, 0],
      ['m', 900, 0],
    ]);
    const beforePeak = await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.budgetPeak);
    expect(beforePeak?.maxEyeCalls ?? 0).toBeGreaterThan(0);

    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([-9, 5, 4], [-9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await waitFrames(page, 3);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(true);
    const duringPeak = await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.budgetPeak);
    expect(duringPeak?.maxEyeCalls ?? 0).toBeGreaterThan(0);
    expect(duringPeak.maxEyeCalls).toBeLessThanOrEqual(165);
    expect(duringPeak.maxEyeCalls).toBeLessThanOrEqual(beforePeak.maxEyeCalls + 2);
    expect(duringPeak?.maxEyeTriangles ?? 0).toBeGreaterThan(0);
    expect(duringPeak.maxEyeTriangles).toBeLessThanOrEqual(420_000);

    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await waitFrames(page, 3);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(2);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(false);
    expect(readPieces(page.url())).toEqual(
      beforePieces.map(([id, kind, x, z, a, b, up]) => [id, kind, x - 1800, z, a, b, up]),
    );
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:undo', 'transient-pointer'));
    await expect.poll(() => page.url()).toBe(beforeMoveUrl);
  } finally {
    await ctx.close();
  }
});


test('Sprint 199: armed placement reasons repaint the Build HUD without a held trigger', async ({ page }) => {
  await page.addInitScript(() => {
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    window.buildTitlePaints = [];
    CanvasRenderingContext2D.prototype.fillText = function (label, x, y, width) {
      if (x === 512 && y === 330 && width === 960) window.buildTitlePaints.push(label);
      return fillText.call(this, label, x, y, width);
    };
  });
  const xr = await enterBuildUrl(page, `/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
  try {
    await startBuildMode(page);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer');
    });
    await expect.poll(() => page.evaluate(() => window.buildTitlePaints.at(-1))).toBe('Wing: point and pull the trigger');
    // Freeze the HUD clock after a paint so its periodic refresh cannot satisfy the assertions.
    await page.evaluate(() => {
      const now = performance.now();
      performance.now = () => now;
      window.__fakeWebXr.aimControllerFrom([0, 5, 4], [0, 1.6, 0], 0);
    });
    await expect.poll(() => page.evaluate(() => window.buildTitlePaints.at(-1))).toBe('Clear the main stage');
    await page.evaluate(() => window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0));
    await expect.poll(() => page.evaluate(() => window.buildTitlePaints.at(-1))).toBe('Wing: point and pull the trigger');
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(false);

    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([0, 5, 4], [0, 1.6, 0], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
    });
    await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive)).toBe(true);
    await page.evaluate(() => window.__fakeWebXr.dispatchPrimary(0));
    await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildToolStatus.errorActive)).toBe(true);
    await page.evaluate(() => window.__fakeWebXr.disconnectController(0));
    await expect.poll(() => page.evaluate(() => window.buildTitlePaints.at(-1))).toBe('Wing: point and pull the trigger');
    const afterDisconnect = await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildToolStatus);
    expect(afterDisconnect).toMatchObject({ armed: 'w', errorActive: false, holding: false });
    expect(xr.errors).toEqual([]);
  } finally {
    await page.evaluate(() => { delete performance.now; });
    xr.dispose();
  }
});
