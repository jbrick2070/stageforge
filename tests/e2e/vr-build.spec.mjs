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

test('Sprint 201: Mirror Wing confirms the selected Wing once, supports dwell, and saves via DONE', async ({ page }) => {
  test.setTimeout(120_000);
  const pieces = [[1, 'w', 900, 0, 400, 200, 0], [2, 'w', -900, 250, 400, 200, 0]];
  const recipe = { ...JSON.parse(Buffer.from(EMPTY_ARENA, 'base64url').toString()), v: 2, room: 'festival', pieces };
  const token = Buffer.from(JSON.stringify(recipe)).toString('base64url');
  const xr = await enterBuildUrl(page, `/xr-show.html?build=${token}&probe&no-sw`);
  const read = () => page.evaluate(() => {
    const probe = window.stageforgeXrShowProbe.read();
    return { tool: probe.xr.audience.buildToolStatus, frame: probe.xr.frames,
      token: new URL(location.href).searchParams.get('build'), history: history.length, pulses: window.__fakeWebXr.pulses() };
  });
  const afterStereo = async () => {
    const { frame } = await read();
    await page.waitForFunction((before) => {
      const { xr } = window.stageforgeXrShowProbe.read();
      return xr.frames >= before + 2 && xr.lastViews === 2 && xr.audience.inputEnabled;
    }, frame);
  };
  const aimMenu = async (hand, x, y = 592) => {
    await page.evaluate(({ hand, x, y }) => {
      const { menuPose, menuWidth, menuHeight, canvasWidth, canvasHeight } =
        window.stageforgeXrShowProbe.read().xr.audience;
      const localX = (x / canvasWidth - 0.5) * menuWidth;
      const localY = (0.5 - y / canvasHeight) * menuHeight;
      window.__fakeWebXr.aimControllerAtMenu(menuPose, (0.5 + localX / 1.25) * 1024, (0.5 - localY / 1.25) * 1024, hand);
    }, { hand, x, y });
    await afterStereo();
  };
  const press = hand => page.evaluate(hand => window.__fakeWebXr.dispatchInput('selectstart', hand), hand);
  const release = hand => page.evaluate(hand => window.__fakeWebXr.dispatchPrimary(hand), hand);
  const selectWing = async (x, z, id, hand = 1) => {
    await page.evaluate(({ x, z, hand }) => window.__fakeWebXr.aimControllerFrom([x, 5, z + 4], [x, 2.2, z], hand), { x, z, hand });
    await afterStereo();
    await press(hand);
    await release(hand);
    await expect.poll(async () => (await read()).tool).toMatchObject({ selected: id, holding: false, canMirrorWing: true });
    await afterStereo();
  };

  try {
    await startBuildMode(page);
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.connectController(0);
      fake.connectController(1);
      fake.setGamepad(0);
      fake.setGamepad(1);
    });
    await selectWing(9, 0, 1);
    const first = await read();
    expect(first.tool).toMatchObject({ count: 2, revision: 0, canUndo: false, hint: 'Wing · 4 × 2 m' });
    await aimMenu(0, 635);
    await press(0);
    await selectWing(-9, 2.5, 2);
    const nextSelection = await read();
    expect(nextSelection.tool.hint).toBe(first.tool.hint);
    await release(0);
    await afterStereo();
    expect(await read()).toMatchObject({
      tool: { selected: 2, count: 2, revision: 0, canUndo: false }, token,
      history: first.history, pulses: nextSelection.pulses,
    });

    await aimMenu(0, 635);
    await press(0);
    await aimMenu(0, 512);
    await release(0);
    await afterStereo();
    expect(await read()).toMatchObject({ tool: { count: 2, revision: 0, canUndo: false }, token });

    await aimMenu(0, 635);
    await aimMenu(1, 635);
    await press(0);
    await afterStereo();
    await press(1);
    await afterStereo();
    await release(0);
    await release(1);
    await expect.poll(read).toMatchObject({ tool: { selected: 3, count: 3, revision: 1, canUndo: true } });
    const reflected = (await read()).token;
    expect(reflected).not.toBe(token);
    expect(JSON.parse(Buffer.from(reflected, 'base64url').toString()).pieces).toEqual([
      ...pieces, [3, 'w', 900, 250, 400, 200, 0],
    ]);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:undo', 'tracked-pointer'));
    await expect.poll(read).toMatchObject({ tool: { count: 2, selected: null, revision: 2, canUndo: false }, token });

    await selectWing(9, 0, 1);
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.disconnectController(1);
      fake.disconnectController(0);
    });
    await afterStereo();
    await page.evaluate(() => {
      const p = window.stageforgeXrShowProbe;
      const start = performance.now();
      p.gaze('build:mirror-wing', start);
      p.gaze('build:mirror-wing', start + 700);
      p.gaze('build:mirror-wing', start + 1600);
    });
    await expect.poll(read).toMatchObject({ tool: { selected: 3, count: 3, revision: 3 } });
    await afterStereo();
    const saved = (await read()).token;
    await finishBuildMode(page);
    expect((await read()).token).toBe(saved);
    expect(JSON.parse(Buffer.from(saved, 'base64url').toString()).pieces).toEqual([
      ...pieces, [3, 'w', -900, 0, 400, 200, 0],
    ]);

    await startBuildMode(page);
    await page.evaluate(() => {
      window.__fakeWebXr.connectController(0);
      window.__fakeWebXr.setGamepad(0);
    });
    await selectWing(-9, 2.5, 2, 0);
    await aimMenu(0, 635);
    await press(0);
    await release(0);
    await expect.poll(read).toMatchObject({ tool: { count: 4 } });
    await afterStereo();
    await finishBuildMode(page, 'build:cancel');
    expect((await read()).token).toBe(saved);
    expect(xr.errors).toEqual([]);
  } finally {
    xr.dispose();
  }
});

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
    const releaseFrame = await page.evaluate(() => {
      const frame = window.stageforgeXrShowProbe.read().xr.frames;
      window.__fakeWebXr.dispatchPrimary(0);
      return frame;
    });
    await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildToolStatus.errorActive)).toBe(true);
    // Give the still-tracked controller time to render a rejected preview again.
    await page.waitForFunction(frame => {
      const { xr } = window.stageforgeXrShowProbe.read();
      return xr.frames >= frame + 3 && xr.lastViews === 2 && xr.audience.inputEnabled;
    }, releaseFrame);
    await page.evaluate(() => window.__fakeWebXr.disconnectController(0));
    const afterDisconnect = await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildToolStatus);
    expect(afterDisconnect).toMatchObject({ armed: 'w', errorActive: true, holding: false, hint: 'Clear the main stage' });
    await page.evaluate(() => {
      const now = performance.now();
      performance.now = () => now + 2200;
    });
    await expect.poll(() => page.evaluate(() => window.buildTitlePaints.at(-1))).toBe('Wing: point and pull the trigger');
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildToolStatus.errorActive)).toBe(false);
    expect(xr.errors).toEqual([]);
  } finally {
    await page.evaluate(() => { delete performance.now; });
    xr.dispose();
  }
});


test('Sprint 200: steady valid, invalid and jittering holds limit actual Build HUD paints and use the final ray', async ({ page }) => {
  await page.addInitScript(() => {
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    const requestFrame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => requestFrame((time) => {
      window.buildFrameTime = time;
      callback(window.freezeBuildFrameTime ?? time);
    });
    window.buildTitlePaints = [];
    CanvasRenderingContext2D.prototype.fillText = function (label, x, y, width) {
      if (x === 512 && y === 330 && width === 960) window.buildTitlePaints.push(label);
      return fillText.call(this, label, x, y, width);
    };
  });
  const xr = await enterBuildUrl(page, `/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
  const titles = () => page.evaluate(() => window.buildTitlePaints.at(-1));
  const aimAt = (x) => page.evaluate((x) => window.__fakeWebXr.aimControllerFrom([x, 5, 4], [x, 1.6, 0], 0), x);
  const samplePaints = (jitter) => page.evaluate(async (jitter) => {
    const start = performance.now();
    const firstPaint = window.buildTitlePaints.length;
    let frames = 0;
    await new Promise((resolve) => {
      function sample() {
        frames++;
        if (jitter) {
          const x = 9 + (frames % 2 ? 0.01 : -0.01);
          window.__fakeWebXr.aimControllerFrom([x, 5, 4], [x, 1.6, 0], 0);
        }
        if (performance.now() - start < 600 || frames < 10) requestAnimationFrame(sample);
        else resolve();
      }
      requestAnimationFrame(sample);
    });
    return { elapsed: performance.now() - start, paints: window.buildTitlePaints.slice(firstPaint) };
  }, jitter);
  try {
    await startBuildMode(page);
    await expect.poll(titles).toBe('Choose a piece, or point at one to select');
    await aimAt(9);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer'));
    await waitFrames(page, 2);
    const holdActive = () => page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.buildHoldActive);
    await page.evaluate(() => window.__fakeWebXr.dispatchInput('selectstart', 0));
    await expect.poll(holdActive).toBe(true);
    const valid = 'Wing: point and pull the trigger';
    const invalid = 'Clear the main stage';
    await expect.poll(titles).toBe(valid);

    // Hold the animation timestamp constant so periodic refresh cannot paint a transition.
    await page.evaluate(() => { window.freezeBuildFrameTime = window.buildFrameTime; });
    await aimAt(0);
    await expect.poll(titles).toBe(invalid);
    await aimAt(9);
    await expect.poll(titles).toBe(valid);

    // Lowering an armed piece at floor height makes a timed warning during this hold.
    await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0, 0.9] }));
    await expect.poll(() => page.evaluate(() =>
      window.stageforgeXrShowProbe.read().xr.audience.buildToolStatus.errorActive)).toBe(true);
    await expect.poll(titles).toBe('Deck height limit reached');
    await page.evaluate(() => {
      window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0, 0] });
      const now = performance.now.bind(performance);
      performance.now = () => now() + 2200;
    });
    await expect.poll(titles).toBe(valid);
    await page.evaluate(() => { window.freezeBuildFrameTime = null; });

    for (const path of [
      { x: 9, label: valid, jitter: false },
      { x: 0, label: invalid, jitter: false },
      { x: 9, label: valid, jitter: true },
    ]) {
      await aimAt(path.x);
      await expect.poll(titles).toBe(path.label);
      const { elapsed, paints } = await samplePaints(path.jitter);
      expect(paints.length).toBeGreaterThan(0);
      expect(paints.length).toBeLessThanOrEqual(1 + Math.ceil(elapsed / 250));
      expect([...new Set(paints)]).toEqual([path.label]);
    }

    // Change aim and release synchronously after the last steady sample.
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([-9, 5, 4], [-9, 1.6, 0], 0);
      window.__fakeWebXr.dispatchPrimary(0);
    });
    await expect.poll(() => page.evaluate(() => window.stageforgeXrShowProbe.read().build.count)).toBe(1);
    const encoded = new URL(page.url()).searchParams.get('build');
    const [wing] = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')).pieces;
    expect(wing.slice(1, 3)).toEqual(['w', -900]);

    // Re-enter the hold and unplug the source while its rejected preview is showing.
    await aimAt(0);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer'));
    await waitFrames(page, 2);
    await page.evaluate(() => window.__fakeWebXr.dispatchInput('selectstart', 0));
    await expect.poll(holdActive).toBe(true);
    await expect.poll(titles).toBe(invalid);
    const beforeDisconnect = page.url();
    await page.evaluate(() => window.__fakeWebXr.disconnectController(0));
    await expect.poll(titles).toBe(valid);
    await expect.poll(holdActive).toBe(false);
    await aimAt(0); // The fake connects the pointer when it receives a new aim.
    await expect.poll(titles).toBe(invalid);
    expect(page.url()).toBe(beforeDisconnect);
    expect(xr.errors).toEqual([]);
  } finally {
    await page.evaluate(() => {
      delete performance.now;
      window.freezeBuildFrameTime = null;
    });
    xr.dispose();
  }
});

test('Sprint 200: XR Wing aim suspends through a tracking gap and requires a centered stick', async ({ page }) => {
  await page.addInitScript(() => {
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    const requestFrame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => requestFrame((time) => {
      window.trackingGapFrameTime = time;
      callback(window.freezeTrackingGapTime ?? time);
    });
    window.trackingGapTitles = [];
    CanvasRenderingContext2D.prototype.fillText = function (label, x, y, width) {
      if (x === 512 && y === 330 && width === 960) window.trackingGapTitles.push(label);
      return fillText.call(this, label, x, y, width);
    };
  });
  const xr = await enterBuildUrl(page, `/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
  const read = () => page.evaluate(() => {
    const state = window.stageforgeXrShowProbe.read();
    return {
      title: window.trackingGapTitles.at(-1), paints: window.trackingGapTitles.length,
      frames: state.xr.frames, views: state.xr.lastViews, build: state.build,
      tool: state.xr.audience.buildToolStatus, holding: state.xr.audience.buildHoldActive,
      pulses: window.__fakeWebXr.pulses(),
    };
  });
  const title = (text) => expect.poll(async () => (await read()).title).toBe(text);
  const rendered = async () => {
    const start = (await read()).frames;
    await expect.poll(async () => (await read()).frames).toBeGreaterThanOrEqual(start + 3);
    const frame = await read();
    expect(frame.views).toBe(2);
    return frame;
  };
  const valid = 'Wing: point and pull the trigger';
  const missing = 'Aim at the stage';
  try {
    await startBuildMode(page);
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer');
    });
    await title(valid);
    const originalUrl = page.url();
    await page.evaluate(() => {
      window.freezeTrackingGapTime = window.trackingGapFrameTime;
      const now = performance.now();
      performance.now = () => now;
      window.__fakeWebXr.setControllerTracking(0, false);
    });
    await title(missing);
    const gap = await read();
    expect(gap.build.ok).toBe(false);
    expect((await rendered()).paints).toBe(gap.paints);

    // Armed preview can use another tracked hand, even while the first is absent.
    await page.evaluate(() => window.__fakeWebXr.aimControllerFrom([0, 5, 4], [0, 1.6, 0], 1));
    await title('Clear the main stage');
    await page.evaluate(() => window.__fakeWebXr.setControllerTracking(0, true));
    await title(valid);

    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      const originalSet = window.setTimeout;
      const originalClear = window.clearTimeout;
      const timerId = -1;
      let callback = null;
      let captureNext = false;
      // Hold only the next deferred invalid haptic while the real XR frames continue.
      window.setTimeout = function (handler, delay, ...args) {
        if (captureNext && delay === 80 && typeof handler === 'function') {
          captureNext = false;
          callback = () => handler(...args);
          return timerId;
        }
        return originalSet.call(window, handler, delay, ...args);
      };
      window.clearTimeout = function (id) {
        if (id === timerId) callback = null;
        else originalClear.call(window, id);
      };
      window.trackingGapHaptic = {
        capture: () => { captureNext = true; },
        pending: () => callback !== null,
        drain: () => {
          const run = callback;
          callback = null;
          run?.();
        },
        restore: () => {
          window.setTimeout = originalSet;
          window.clearTimeout = originalClear;
          delete window.trackingGapHaptic;
        },
      };
      fake.setGamepad(0);
      fake.dispatchInput('selectstart', 0);
      fake.clearPulses();
      window.trackingGapHaptic.capture();
      fake.setGamepad(0, { axes: [0, 0, 0, 0.9] });
    });
    await expect.poll(async () => (await read()).holding).toBe(true);
    await title('Deck height limit reached');
    const pendingHaptic = () => page.evaluate(() => window.trackingGapHaptic.pending());
    await expect.poll(pendingHaptic).toBe(true);
    const invalidPulse = { index: 0, value: 0.12, duration: 12 };
    expect((await read()).pulses).toEqual([invalidPulse]);
    await page.evaluate(() => {
      window.trackingGapHaptic.drain();
      window.__fakeWebXr.setGamepad(0);
    });
    expect((await read()).pulses).toEqual([invalidPulse, invalidPulse]);
    await rendered();
    await page.evaluate(() => {
      window.trackingGapHaptic.capture();
      window.__fakeWebXr.clearPulses();
      window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0, 0.9] });
    });
    await expect.poll(pendingHaptic).toBe(true);
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.clearPulses();
      fake.aimControllerFrom([-9, 5, 4], [-9, 1.6, 0], 1);
      fake.setControllerTracking(0, false);
    });
    await title(missing);
    const heldGap = await rendered();
    expect(await pendingHaptic()).toBe(false);
    await page.evaluate(() => {
      window.trackingGapHaptic.drain();
      window.trackingGapHaptic.restore();
    });
    expect(heldGap.holding).toBe(true);
    expect(heldGap.build.ok).toBe(false);
    expect(heldGap.tool.errorActive).toBe(false);
    expect(heldGap.pulses).toEqual([]);
    expect(page.url()).toBe(originalUrl);

    // A recovered pose without a gamepad cannot be mistaken for a centered stick.
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.clearGamepad(0);
      fake.aimControllerFrom([0, 5, 4], [0, 1.6, 0], 0);
      fake.setControllerTracking(0, true);
    });
    await title('Clear the main stage');
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      fake.setGamepad(0, { axes: [0, 0, 0, 0.9] });
    });
    await title(valid);
    const stuck = await rendered();
    expect(stuck.title).toBe(valid);
    expect(stuck.pulses).toEqual([]);

    // Release with no pose cannot place the last valid preview.
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.setControllerTracking(0, false);
      fake.dispatchPrimary(0);
    });
    await expect.poll(async () => (await read()).holding).toBe(false);
    expect((await read()).build.count).toBe(0);
    expect(page.url()).toBe(originalUrl);

    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.setControllerTracking(0, true);
      fake.setGamepad(0);
    });
    await rendered();
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.dispatchInput('selectstart', 0);
      fake.setControllerTracking(0, false);
    });
    await title(missing);
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.setControllerTracking(0, true);
      fake.setGamepad(0);
    });
    await title(valid);
    await rendered();
    await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0, -0.9] }));
    await rendered();
    await page.evaluate(() => window.__fakeWebXr.setControllerTracking(0, false));
    await title(missing);
    // Restore the pose and release in one turn. No recovered frame has supplied this aim.
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.aimControllerFrom([-9, 5, 4], [-9, 1.6, 0], 0);
      fake.setControllerTracking(0, true);
      fake.dispatchPrimary(0);
    });
    await expect.poll(async () => (await read()).build.count).toBe(1);
    const encoded = new URL(page.url()).searchParams.get('build');
    const [wing] = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')).pieces;
    expect(wing[2]).toBe(-900);
    expect(wing[6]).toBe(20);
    expect(xr.errors).toEqual([]);
  } finally {
    await page.evaluate(() => {
      window.freezeTrackingGapTime = null;
      window.trackingGapHaptic?.restore();
      delete performance.now;
    });
    xr.dispose();
  }
});

test('Sprint 200: a held stick cannot snap-turn after a missing-pose release', async ({ page }) => {
  const xr = await enterBuildUrl(page, `/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
  const read = () => page.evaluate(() => {
    const { xr, build } = window.stageforgeXrShowProbe.read();
    return {
      frame: xr.frames, views: xr.lastViews, yaw: xr.audience.yawOffsetDeg, blink: xr.audience.blink,
      enabled: xr.audience.inputEnabled, holding: xr.audience.buildHoldActive,
      hint: xr.audience.buildToolStatus.hint, count: build.count,
    };
  });
  const advance = async () => {
    const start = (await read()).frame;
    await expect.poll(async () => (await read()).frame).toBeGreaterThanOrEqual(start + 3);
    const state = await read();
    expect(state.views).toBe(2);
    return state;
  };
  try {
    await startBuildMode(page);
    const armFrame = await page.evaluate(() => {
      const probe = window.stageforgeXrShowProbe;
      const frame = probe.read().xr.frames;
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      probe.transientPointer('build:add-w', 'transient-pointer');
      return frame;
    });
    await page.waitForFunction(frame => {
      const state = window.stageforgeXrShowProbe.read();
      return state.xr.frames > frame && state.xr.lastViews === 2 && state.xr.audience.inputEnabled
        && state.xr.audience.buildToolStatus?.armed === 'w';
    }, armFrame);
    await expect.poll(async () => (await read()).hint).toBe('Wing: point and pull the trigger');
    const before = await read();
    const url = page.url();
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.setGamepad(0);
      fake.dispatchInput('selectstart', 0);
      fake.setGamepad(0, { axes: [0, 0, 0.9, 0] });
    });
    await expect.poll(async () => (await read()).holding).toBe(true);
    await advance();
    // Lose the ray and the entire gamepad in the same turn as release.
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.setControllerTracking(0, false);
      fake.clearGamepad(0);
      fake.dispatchPrimary(0);
    });
    await expect.poll(async () => (await read()).holding).toBe(false);
    await advance();
    // Neither an absent pad nor neutral axes without a tracked pose clear the guard.
    await page.evaluate(() => window.__fakeWebXr.setGamepad(0));
    await advance();
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.setGamepad(0, { axes: [0, 0, 0.9] });
      fake.setControllerTracking(0, true);
    });
    expect(await advance()).toMatchObject({ yaw: before.yaw, blink: null, enabled: true, count: before.count });
    await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0.9, 0] }));
    expect(await advance()).toMatchObject({ yaw: before.yaw, blink: null, enabled: true, count: before.count });
    expect(page.url()).toBe(url);

    // Navigation from the other hand continues while the recovered hand stays pushed.
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.aimControllerFrom([-9, 5, 4], [-9, 1.6, 0], 1);
      fake.setGamepad(1, { axes: [0, 0, 0.9, 0] });
    });
    await expect.poll(async () => Math.abs((await read()).yaw - before.yaw)).toBe(30);
    await expect.poll(async () => (await read()).enabled).toBe(true);
    const otherYaw = (await read()).yaw;
    await page.evaluate(() => {
      window.__fakeWebXr.setGamepad(0);
      window.__fakeWebXr.setGamepad(1);
    });
    expect((await advance()).yaw).toBe(otherYaw);
    await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0.9, 0] }));
    await expect.poll(async () => Math.abs((await read()).yaw - otherYaw)).toBe(30);
    await expect.poll(async () => (await read()).enabled).toBe(true);
    const rearmed = await read();
    expect((await advance()).yaw).toBe(rearmed.yaw);

    // A replacement with the same handedness also needs a center after disconnection.
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.disconnectController(1);
      fake.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      fake.dispatchInput('selectstart', 0);
    });
    await expect.poll(async () => (await read()).holding).toBe(true);
    await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.disconnectController(0);
      fake.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      fake.setGamepad(0, { axes: [0, 0, 0.9, 0] });
    });
    expect(await advance()).toMatchObject({ yaw: rearmed.yaw, blink: null, enabled: true, count: before.count, holding: false });
    expect(page.url()).toBe(url);
    expect(xr.errors).toEqual([]);
  } finally {
    xr.dispose();
  }
});

test('Sprint 200: sub-centimeter viewer clearance updates the HUD and release', async ({ page }) => {
  await page.addInitScript(() => {
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    const requestFrame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => requestFrame(time => {
      window.headClearanceFrameTime = time;
      callback(window.frozenHeadClearanceTime ?? time);
    });
    CanvasRenderingContext2D.prototype.fillText = function (label, x, y, width) {
      if (x === 512 && y === 330 && width === 960) window.headClearanceTitle = label;
      return fillText.call(this, label, x, y, width);
    };
  });
  const xr = await enterBuildUrl(page, `/xr-show.html?build=${EMPTY_ARENA}&probe&no-sw`);
  const valid = 'Wing: point and pull the trigger';
  const blocked = 'Step clear of the wing';
  const read = () => page.evaluate(() => {
    const { xr } = window.stageforgeXrShowProbe.read();
    return {
      frames: xr.frames, views: xr.lastViews, enabled: xr.audience.inputEnabled,
      menuPage: xr.audience.menuPage, menuOpen: xr.audience.menuOpen, menuVisible: xr.audience.menuVisible,
      title: window.headClearanceTitle, tool: xr.audience.buildToolStatus,
      viewer: window.__fakeWebXr.renderedViewer(), historyLength: history.length,
    };
  });
  const verify = async (x, title, holding, afterFrame) => {
    await expect.poll(async () => {
      const state = await read();
      return state.frames > afterFrame && state.views === 2 && state.enabled && state.title === title
        && state.tool.holding === holding && state.tool.ok === (title === valid)
        && Math.abs((state.viewer?.position.x ?? 0) - x) < 1e-5;
    }).toBe(true);
    const { viewer } = await read();
    expect(viewer.position.z).toBeCloseTo(0, 5);
    const [a, b] = viewer.eyes.map(eye => eye.position);
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeCloseTo(0.064, 4);
    expect((a.x + b.x) / 2).toBeCloseTo(x, 5);
    expect((a.z + b.z) / 2).toBeCloseTo(0, 5);
  };
  const move = async (x, title, holding) => {
    const frame = await page.evaluate(x => {
      const frame = window.stageforgeXrShowProbe.read().xr.frames;
      window.__fakeWebXr.setViewerCenter(x, 0);
      return frame;
    }, x);
    await verify(x, title, holding, frame);
  };
  const press = () => page.evaluate(() => window.__fakeWebXr.dispatchInput('selectstart', 0));
  const release = () => page.evaluate(() => {
    window.__fakeWebXr.dispatchInput('select', 0);
    window.__fakeWebXr.dispatchInput('selectend', 0);
  });

  try {
    await startBuildMode(page);
    const frame = await page.evaluate(() => {
      const frame = window.stageforgeXrShowProbe.read().xr.frames;
      window.__fakeWebXr.setViewerCenter(11.304, 0);
      window.__fakeWebXr.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 0);
      window.stageforgeXrShowProbe.transientPointer('build:add-w', 'transient-pointer');
      return frame;
    });
    await verify(11.304, valid, false, frame);
    const originalUrl = page.url();
    const before = await read();
    await page.evaluate(() => { window.frozenHeadClearanceTime = window.headClearanceFrameTime; });

    // The fixed 4 m Wing at x=9 ends at x=11; the viewer clearance ends at x=11.30.
    await move(11.296, blocked, false);
    await move(11.304, valid, false);
    await press();
    await expect.poll(async () => (await read()).tool.holding).toBe(true);
    await move(11.296, blocked, true);
    await release();
    await expect.poll(async () => (await read()).tool.holding).toBe(false);
    const rejected = await read();
    expect(rejected.tool).toMatchObject({ count: 0, canUndo: false, hint: blocked });
    expect(rejected.historyLength).toBe(before.historyLength);
    expect(page.url()).toBe(originalUrl);

    await move(11.304, valid, false);
    await press();
    await expect.poll(async () => (await read()).tool.holding).toBe(true);
    await release();
    await expect.poll(async () => (await read()).tool.count).toBe(1);
    await expect.poll(() => page.url()).not.toBe(originalUrl);
    const recipe = new URL(page.url()).searchParams.get('build');
    const [wing] = JSON.parse(Buffer.from(recipe, 'base64url').toString('utf8')).pieces;
    expect(wing.slice(1, 5)).toEqual(['w', 900, 0, 400]);
    expect((await read()).tool).toMatchObject({ canUndo: true, revision: before.tool.revision + 1 });
    const releasedFrame = await page.evaluate(() => {
      window.frozenHeadClearanceTime = null;
      return window.stageforgeXrShowProbe.read().xr.frames;
    });
    await expect.poll(async () => {
      const state = await read();
      return state.frames > releasedFrame && state.views === 2 && state.enabled
        && state.menuPage === 'build' && state.menuOpen && state.menuVisible
        && state.tool.selected === wing[0] && state.tool.canUndo && /^Wing · /.test(state.title);
    }).toBe(true);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('build:undo', 'transient-pointer'));
    const originalToken = new URL(originalUrl).searchParams.get('build');
    await expect.poll(() => new URL(page.url()).searchParams.get('build')).toBe(originalToken);
    const canonicalUrl = value => {
      const url = new URL(value);
      url.search = url.searchParams.toString();
      return url.href;
    };
    expect(canonicalUrl(page.url())).toBe(canonicalUrl(originalUrl));
    const restored = await read();
    expect(restored.historyLength).toBe(before.historyLength);
    expect(restored.tool).toMatchObject({ count: 0, canUndo: false });
    expect(xr.errors).toEqual([]);
  } finally {
    await page.evaluate(() => { window.frozenHeadClearanceTime = null; });
    xr.dispose();
  }
});

test('Sprint 200: losing a transient release ray cannot confirm a hidden Build Delete', async ({ page }) => {
  const tuple = [1, 'w', 900, 0, 400, 200, 0];
  const recipe = { ...JSON.parse(Buffer.from(EMPTY_ARENA, 'base64url').toString('utf8')), v: 2, pieces: [tuple] };
  const token = Buffer.from(JSON.stringify(recipe)).toString('base64url');
  const xr = await enterBuildUrl(page, `/xr-show.html?build=${token}&probe&no-sw`);
  const read = () => page.evaluate(() => {
    const { xr } = window.stageforgeXrShowProbe.read();
    const { menuPage, spotPick, inputEnabled, buildHoldActive, buttons, buildToolStatus } = xr.audience;
    return { frame: xr.frames, views: xr.lastViews, menuPage, spotPick, inputEnabled, buildHoldActive, buttons,
      tool: buildToolStatus, url: location.href, historyLength: history.length, pulses: window.__fakeWebXr.pulses() };
  });
  const stereoAfter = frame => expect.poll(async () => {
    const next = await read();
    return next.frame >= frame + 2 && next.views === 2 && next.inputEnabled && next.menuPage === 'build';
  }).toBe(true);
  const aimControl = (id, hand) => page.evaluate(({ id, hand }) => {
    const { menuRects, menuPose, menuWidth, menuHeight, canvasWidth, canvasHeight } =
      window.stageforgeXrShowProbe.read().xr.audience;
    const rect = menuRects.find(button => button.id === id);
    if (!rect) throw new Error('XR control is not shown: ' + id);
    const x = ((rect.x + rect.width / 2) / canvasWidth - 0.5) * menuWidth;
    const y = (0.5 - (rect.y + rect.height / 2) / canvasHeight) * menuHeight;
    window.__fakeWebXr.aimControllerAtMenu(menuPose, (0.5 + x / 1.25) * 1024, (0.5 - y / 1.25) * 1024, hand);
  }, { id, hand });
  const press = hand => page.evaluate(hand => window.__fakeWebXr.dispatchInput('selectstart', hand), hand);
  const completeWithoutRay = (hand, duplicate = false) => page.evaluate(({ hand, duplicate }) => {
    const fake = window.__fakeWebXr;
    fake.setControllerTracking(hand, false);
    fake.dispatchInput('select', hand);
    if (duplicate) fake.dispatchInput('select', hand);
    fake.dispatchInput('selectend', hand);
  }, { hand, duplicate });
  const clickControl = async (id, hand) => {
    const { frame } = await read();
    await aimControl(id, hand);
    await stereoAfter(frame);
    await page.evaluate(hand => {
      window.__fakeWebXr.dispatchInput('selectstart', hand);
      window.__fakeWebXr.dispatchPrimary(hand);
    }, hand);
  };
  const expectNoEdit = (before, after) => {
    expect(after.tool).toMatchObject({ selected: 1, count: 1, canDelete: true, canUndo: false, revision: before.tool.revision });
    expect(after.buildHoldActive).toBe(false);
    expect(after.url).toBe(before.url);
    expect(after.historyLength).toBe(before.historyLength);
    expect(after.pulses).toEqual(before.pulses);
  };

  try {
    await startBuildMode(page);
    const setupFrame = await page.evaluate(() => {
      const fake = window.__fakeWebXr;
      fake.connectController(0).targetRayMode = 'transient-pointer';
      fake.connectController(1);
      fake.setGamepad(0);
      fake.setGamepad(1);
      fake.aimControllerFrom([9, 5, 4], [9, 1.6, 0], 1);
      return window.stageforgeXrShowProbe.read().xr.frames;
    });
    await stereoAfter(setupFrame);
    await page.evaluate(() => {
      window.__fakeWebXr.dispatchInput('selectstart', 1);
      window.__fakeWebXr.dispatchPrimary(1);
    });
    await expect.poll(async () => (await read()).tool.selected).toBe(1);
    await stereoAfter((await read()).frame);
    const selected = await read();
    expect(selected.tool).toMatchObject({ selected: 1, count: 1, canDelete: true, canUndo: false });
    expect(selected.buildHoldActive).toBe(false);
    expect(new URL(selected.url).searchParams.get('build')).toBe(token);

    // A tracked pointer still needs its release pose when Delete is visible.
    await aimControl('build:delete', 1);
    await stereoAfter(selected.frame);
    await press(1);
    const tracked = await read();
    await completeWithoutRay(1);
    await stereoAfter(tracked.frame);
    expectNoEdit(tracked, await read());

    await aimControl('build:delete', 0);
    await stereoAfter((await read()).frame);
    await press(0);
    const pending = await read();
    await page.evaluate(() => window.__fakeWebXr.setControllerTracking(1, true));
    await clickControl('spot:pick', 1);
    await expect.poll(async () => (await read()).spotPick).toBe(true);
    await stereoAfter(pending.frame);
    const hidden = await read();
    expect(hidden).toMatchObject({ menuPage: 'build', spotPick: true, inputEnabled: true, buildHoldActive: false });
    expect(hidden.buttons).not.toContain('build:delete');
    expect(hidden.tool).toMatchObject({ selected: 1, count: 1, canDelete: true, canUndo: false, revision: pending.tool.revision });
    await completeWithoutRay(0);
    await stereoAfter(hidden.frame);
    expectNoEdit(hidden, await read());

    await page.evaluate(() => window.__fakeWebXr.setHeadPitch(35));
    await expect.poll(async () => (await read()).buttons.includes('show-hud')).toBe(true);
    await clickControl('show-hud', 1);
    await expect.poll(async () => (await read()).spotPick).toBe(false);
    await page.evaluate(() => {
      window.__fakeWebXr.setHeadPitch(0);
      window.__fakeWebXr.setControllerTracking(0, true);
    });
    await stereoAfter((await read()).frame);
    const visible = await read();
    expect(visible.buttons).toContain('build:delete');
    expect(visible.tool).toMatchObject({ selected: 1, count: 1, canDelete: true, canUndo: false, revision: hidden.tool.revision });
    await aimControl('build:delete', 0);
    await stereoAfter(visible.frame);
    await press(0);
    const deliberate = await read();
    await completeWithoutRay(0, true);
    await expect.poll(async () => (await read()).tool.count).toBe(0);
    await expect.poll(() => page.url()).not.toBe(visible.url);
    const deleted = await read();
    expect(deleted.tool).toMatchObject({ count: 0, canUndo: true, revision: visible.tool.revision + 1 });
    const next = new URL(deleted.url).searchParams.get('build');
    expect(JSON.parse(Buffer.from(next, 'base64url').toString('utf8')).pieces ?? []).toEqual([]);
    expect(deleted.pulses.slice(deliberate.pulses.length)).toEqual([{ index: 0, value: 0.25, duration: 18 }]);
    expect(xr.errors).toEqual([]);
  } finally {
    xr.dispose();
  }
});
