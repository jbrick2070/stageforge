import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

const QUEST_UA =
  'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/41.0.0.0 Chrome/144.0.0.0 VR Safari/537.36';

// 12-piece Festival Easy Build stages (6 decks + 6 scenery, 2 full rows + floor, crowd 1)
const FEST_TENTACLES =
  'eyJ2IjoyLCJyb29tIjoiZmVzdGl2YWwiLCJ0cnVzcyI6InN0cmFpZ2h0Iiwic3RhZ2UiOiJwbGFpbiIsImhlaWdodE0iOjExLCJ3aWR0aE0iOjIwLCJyb3dzIjpbImJiYmJiYmJiYiIsInd3d3d3d3d3dyJdLCJmbG9vciI6Imtra2tra2trayIsImNyb3dkIjoxLCJtb29kIjo0LCJoYXplIjowLjYsIm5hbWUiOiJGZXN0IFRlbnRhY2xlcyAxMiIsInBpZWNlcyI6W1sxLCJ3IiwtMTIwMCwwLDQwMCw1MDAsMF0sWzIsInciLDEyMDAsMCw0MDAsNTAwLDBdLFszLCJiIiwtNzUwLDcwMCwyMDAsMjAwLDBdLFs0LCJiIiw3NTAsNzAwLDIwMCwyMDAsMF0sWzUsImMiLDAsNzAwLDI1MCw0MDAsMF0sWzYsInIiLDAsMCw2MDAsMzAwLDQwXSxbNywidCIsLTEyMDAsLTEzMCwxMDAsMCwwXSxbOCwidCIsLTEyMDAsMTMwLDEwMCwwLDBdLFs5LCJ0IiwxMjAwLC0xMzAsMTAwLDAsMF0sWzEwLCJ0IiwxMjAwLDEzMCwxMDAsMCwwXSxbMTEsInQiLC03NTAsNzAwLDEwMCwwLDBdLFsxMiwidCIsNzUwLDcwMCwxMDAsMCwwXV19';

const FEST_MARQUEES =
  'eyJ2IjoyLCJyb29tIjoiZmVzdGl2YWwiLCJ0cnVzcyI6InN0cmFpZ2h0Iiwic3RhZ2UiOiJwbGFpbiIsImhlaWdodE0iOjExLCJ3aWR0aE0iOjIwLCJyb3dzIjpbImJiYmJiYmJiYiIsInd3d3d3d3d3dyJdLCJmbG9vciI6Imtra2tra2trayIsImNyb3dkIjoxLCJtb29kIjo0LCJoYXplIjowLjYsIm5hbWUiOiJGZXN0IE1hcnF1ZWVzIDEyIiwicGllY2VzIjpbWzEsInciLC0xMjAwLDAsNDAwLDUwMCwwXSxbMiwidyIsMTIwMCwwLDQwMCw1MDAsMF0sWzMsImIiLC03NTAsNzAwLDIwMCwyMDAsMF0sWzQsImIiLDc1MCw3MDAsMjAwLDIwMCwwXSxbNSwiYyIsMCw3MDAsMjUwLDQwMCwwXSxbNiwiciIsMCwwLDYwMCwzMDAsNDBdLFs3LCJtIiwtMTIwMCwtMTMwLDEwMCwwLDBdLFs4LCJtIiwtMTIwMCwxMzAsMTAwLDAsMF0sWzksIm0iLDEyMDAsLTEzMCwxMDAsMCwwXSxbMTAsIm0iLDEyMDAsMTMwLDEwMCwwLDBdLFsxMSwibSIsLTc1MCw3MDAsMTAwLDAsMF0sWzEyLCJtIiw3NTAsNzAwLDEwMCwwLDBdXX0';

// Measured on base 70a5b6d before Sprint 150 (SwiftShader: 62; PW_HARDWARE=1: 58)
const DETROIT_ACT1_BASE_MAX_EYE_CALLS = 62;

async function handoffEasyStage(page, encoded, { blackout = false } = {}) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/?build=${encoded}&probe&no-sw&ui=focused`);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const rig = window.stageforgeProbe?.rig?.();
        return rig ? `${rig.name}|${rig.platforms?.length ?? 0}|${rig.props?.length ?? 0}` : '';
      }),
    )
    .toBe('Easy Build stage|7|6');
  const remixBtn = page.getByRole('button', { name: 'Remix', exact: true });
  if (await remixBtn.isVisible().catch(() => false)) {
    await remixBtn.click();
  }
  await expect(page.getByTestId('mode-rail-vr')).toBeVisible({ timeout: 20_000 });
  if (blackout) {
    await page.keyboard.press('k');
    await expect
      .poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().blackout))
      .toBe(true);
  }
  await page.getByTestId('mode-rail-vr').click();
  await expect(page).toHaveURL(/\/xr-show\.html\?walk=[a-zA-Z0-9_-]+$/, { timeout: 20_000 });
  return page.url();
}

async function openAndEnterVr(page, url) {
  const errors = [];
  const onErr = (err) => errors.push(err.message);
  page.on('pageerror', onErr);
  await installFakeWebXr(page);
  await page.addInitScript(() => {
    for (const [key, value] of [
      ['deviceMemory', 4],
      ['hardwareConcurrency', 6],
    ]) {
      Object.defineProperty(navigator, key, { configurable: true, get: () => value });
    }
  });
  await page.goto(url);
  const enterBtn = page.getByRole('button', { name: 'Enter XR Show', exact: true });
  await expect(enterBtn).toBeEnabled({ timeout: 60_000 });
  await enterBtn.click();
  await page.waitForFunction(
    () => {
      const show = window.stageforgeXrShowProbe?.read();
      return show?.mode === 'xr' && show.xr?.lastViews === 2 && show.orientationFadeComplete;
    },
    undefined,
    { timeout: 60_000 },
  );
  return { page, errors, dispose: () => page.off('pageerror', onErr) };
}

async function selectSeat(page, seatId) {
  await page.waitForFunction(
    () => window.stageforgeXrShowProbe.read().xr.audience?.inputEnabled,
    undefined,
    { timeout: 15_000 },
  );
  await page.evaluate(
    (id) => window.stageforgeXrShowProbe.transientPointer(`seat:${id}`, 'transient-pointer'),
    seatId,
  );
  await page.waitForFunction(
    (id) => {
      const show = window.stageforgeXrShowProbe.read();
      return show.viewpoint === id && show.xr.audience?.blink === null;
    },
    seatId,
    { timeout: 10_000 },
  );
}

async function verifyAllSeatsAndSections(page, label) {
  const pre = await page.evaluate(() => ({
    rigName: window.stageforgeXrShowProbe.read().rigName,
    deckDetailActive: window.stageforgeXrShowProbe.opticsDiagnostics()?.deckDetailActive ?? false,
    viewpointIds: window.stageforgeXrShowProbe.read().viewpointIds,
  }));
  expect(pre.rigName, `${label} rigName`).toBe('Easy Build stage');
  expect(pre.deckDetailActive, `${label} deckDetailActive`).toBe(true);
  expect(pre.viewpointIds.length, `${label} clear seats`).toBeGreaterThan(0);

  let sectionsMeasured = 0;
  let totalFramesMeasured = 0;
  let maxCallsSeen = 0;
  let maxTrisSeen = 0;

  for (const seatId of pre.viewpointIds) {
    await selectSeat(page, seatId);
    for (let section = 0; ; section++) {
      const row = await page.evaluate(async (idx) => {
        const probe = window.stageforgeXrShowProbe;
        probe.jumpToSection(idx);
        if (probe.read().sectionIndex !== idx) return null;
        const frames = (count) =>
          new Promise((resolve) => {
            let n = count;
            const step = () => (n-- > 0 ? requestAnimationFrame(step) : resolve());
            step();
          });
        await frames(4);
        probe.resetXrBudgetPeak();
        await frames(22);
        const show = probe.read();
        return {
          section: show.sectionLabel,
          frames: 22,
          maxEyeCalls: show.xr.budgetPeak.maxEyeCalls,
          maxEyeTriangles: show.xr.budgetPeak.maxEyeTriangles,
          fallbackStep: probe.opticsDiagnostics()?.xrBudgetFallbackStep ?? 0,
        };
      }, section);
      if (!row) break;
      sectionsMeasured++;
      totalFramesMeasured += row.frames;
      maxCallsSeen = Math.max(maxCallsSeen, row.maxEyeCalls);
      maxTrisSeen = Math.max(maxTrisSeen, row.maxEyeTriangles);
      expect(row.maxEyeCalls, `${label} ${seatId} ${row.section} calls`).toBeLessThanOrEqual(165);
      expect(row.maxEyeTriangles, `${label} ${seatId} ${row.section} tris`).toBeLessThanOrEqual(420_000);
      expect(row.fallbackStep, `${label} ${seatId} ${row.section} fallbackStep`).toBe(0);
    }
  }
  expect(sectionsMeasured, `${label} sectionsMeasured`).toBeGreaterThanOrEqual(1);
  expect(totalFramesMeasured, `${label} totalFramesMeasured`).toBeGreaterThanOrEqual(20);

  // Confirm batching stays steady: after settling 20 frames on a fixed seat/section, draws 10 and 120 frames later match within ±3
  if (pre.viewpointIds.includes('front-row')) {
    await selectSeat(page, 'front-row');
  }
  const steady = await page.evaluate(async () => {
    const p = window.stageforgeXrShowProbe;
    p.jumpToSection(1);
    const frames = (count) =>
      new Promise((resolve) => {
        let n = count;
        const step = () => (n-- > 0 ? requestAnimationFrame(step) : resolve());
        step();
      });
    await frames(25);
    p.seekToSeconds(15);
    await frames(4);
    const s10 = p.read();
    const d10 = p.opticsDiagnostics();
    await frames(110);
    p.seekToSeconds(15);
    await frames(4);
    const s120 = p.read();
    const d120 = p.opticsDiagnostics();
    return {
      c10: s10.xr.maxEyeCalls,
      c120: s120.xr.maxEyeCalls,
      vm120: d120?.venueMerge?.batches ?? 0,
      rel120: d120?.batcher?.released ?? -1,
      tris120: s120.xr.maxEyeTriangles,
      d10Rel: d10?.batcher?.released ?? -1,
    };
  });
  console.log(`S150_STEADY_${label.toUpperCase()}=${JSON.stringify(steady)}`);
  expect(steady.vm120, `${label} venueMerge active`).toBeGreaterThanOrEqual(1);
  expect(steady.rel120, `${label} no released batches`).toBe(0);
  expect(Math.abs(steady.c120 - steady.c10), `${label} steady per-eye draws c10=${steady.c10} c120=${steady.c120}`).toBeLessThanOrEqual(3);
  return { maxCallsSeen, maxTrisSeen, steady };
}

test('Sprint 150: 12-piece Festival stages stay inside Quest budget with real decks', async ({ browser }, info) => {
  test.setTimeout(360_000);

  const runCase = async (encoded, { blackout = false, label, captureFrontRow = false, directBuildUrl = false }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    try {
      const targetUrl = directBuildUrl
        ? `/xr-show.html?build=${encoded}&probe&no-sw`
        : `${await handoffEasyStage(page, encoded, { blackout })}&probe&no-sw`;
      const xr = await openAndEnterVr(page, targetUrl);
      try {
        if (blackout) {
          const diag = await xr.page.evaluate(() => ({
            rigName: window.stageforgeXrShowProbe.read().rigName,
            deckDetailActive: window.stageforgeXrShowProbe.opticsDiagnostics()?.deckDetailActive ?? false,
          }));
          expect(diag).toEqual({ rigName: 'Easy Build stage', deckDetailActive: true });
        } else {
          if (directBuildUrl) {
            // Confirm On-Stage is unblocked and lights move while the track plays
            const pre = await xr.page.evaluate(() => ({
              title: window.stageforgeXrShowProbe.read().title,
              viewpointIds: window.stageforgeXrShowProbe.read().viewpointIds,
            }));
            expect(pre.viewpointIds).toContain('on-stage');
            const barBefore = await xr.page.evaluate(() => window.stageforgeXrShowProbe.read().bar ?? 0);
            await xr.page.evaluate(
              () =>
                new Promise((resolve) => {
                  let n = 45;
                  const step = () => (n-- > 0 ? requestAnimationFrame(step) : resolve());
                  step();
                }),
            );
            const after = await xr.page.evaluate(() => ({
              bar: window.stageforgeXrShowProbe.read().bar ?? 0,
              calls: window.stageforgeXrShowProbe.read().xr.maxEyeCalls,
            }));
            expect(after.bar).toBeGreaterThanOrEqual(barBefore);
            expect(after.calls).toBeGreaterThan(0);
          }
          const stats = await verifyAllSeatsAndSections(xr.page, label);
          console.log(`S150_${label.toUpperCase()}=${JSON.stringify(stats)}`);
          if (captureFrontRow && (await xr.page.evaluate(() => window.stageforgeXrShowProbe.read().viewpointIds)).includes('front-row')) {
            await selectSeat(xr.page, 'front-row');
            await xr.page.evaluate(() => {
              const p = window.stageforgeXrShowProbe;
              p.jumpToSection(3);
              if (p.read().hudOpen) p.transientPointer('hide-hud', 'transient-pointer');
            });
            await xr.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
            await xr.page.screenshot({ path: info.outputPath('s150-front-row.png') });
          }
        }
        expect(xr.errors).toEqual([]);
      } finally {
        xr.dispose();
      }
    } finally {
      await ctx.close();
    }
  };

  await runCase(FEST_TENTACLES, { label: 'tentacles', captureFrontRow: true, directBuildUrl: true });
  await runCase(FEST_TENTACLES, { blackout: true, label: 'tentacles-blackout' });
  await runCase(FEST_MARQUEES, { label: 'marquees', directBuildUrl: true });
});

test('Sprint 150: Detroit Act 1 keeps deckDetailActive false and baseline peak draws', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext({
    userAgent: QUEST_UA,
    hasTouch: true,
    isMobile: true,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  try {
    await installFakeWebXr(page);
    await page.addInitScript(() => {
      for (const [key, value] of [
        ['deviceMemory', 4],
        ['hardwareConcurrency', 6],
      ]) {
        Object.defineProperty(navigator, key, { configurable: true, get: () => value });
      }
    });
    await page.goto('/xr-show.html?concert=detroit&act=1&probe&no-sw');
    await page.getByRole('button', { name: 'Enter XR Show', exact: true }).click({ timeout: 60_000 });
    await page.waitForFunction(
      () => {
        const s = window.stageforgeXrShowProbe?.read();
        return s?.mode === 'xr' && s.xr?.lastViews === 2 && s.orientationFadeComplete;
      },
      undefined,
      { timeout: 60_000 },
    );
    const res = await page.evaluate(async () => {
      const p = window.stageforgeXrShowProbe;
      const frames = (n) =>
        new Promise((resolve) => {
          let left = n;
          const step = () => (left-- > 0 ? requestAnimationFrame(step) : resolve());
          step();
        });
      await frames(6);
      p.resetXrBudgetPeak();
      await frames(24);
      const s = p.read();
      return {
        deckDetailActive: p.opticsDiagnostics()?.deckDetailActive ?? false,
        maxEyeCalls: s.xr.budgetPeak.maxEyeCalls,
      };
    });
    expect(res.deckDetailActive).toBe(false);
    console.log('DETROIT_ACT1_NOW=' + JSON.stringify(res));
    expect(res.maxEyeCalls).toBeLessThanOrEqual(DETROIT_ACT1_BASE_MAX_EYE_CALLS);
    expect(errors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

// Club starter stage encoded via easyShare
const CLUB_BUILD =
  'eyJ2IjoxLCJyb29tIjoiY2x1YiIsInRydXNzIjoic3RyYWlnaHQiLCJzdGFnZSI6InBsYWluIiwiaGVpZ2h0TSI6NCwid2lkdGhNIjo4LCJyb3dzIjpbIncuYi53LmIudyJdLCJmbG9vciI6ImsuLi5oLi4uayIsImNyb3dkIjowLjcsIm1vb2QiOjIsImhhemUiOjAuNDUsIm5hbWUiOiIifQ';

test('Sprint 153: grip-and-point and MOVE teleport on Club and Festival stages', async ({ browser }) => {
  test.setTimeout(180_000);
  const waitFrames = (p, n = 4) =>
    p.evaluate(
      (count) =>
        new Promise((resolve) => {
          let left = count;
          const step = () => (left-- > 0 ? requestAnimationFrame(step) : resolve());
          step();
        }),
      n,
    );

  // 1. Club: grip hold toward deck, preserve yaw within 2 deg, MOVE button, red spot, SEAT leaves spot, MENU cancels MOVE, disconnect cancels hold
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    const xr = await openAndEnterVr(page, `/xr-show.html?build=${CLUB_BUILD}&probe&no-sw`);
    await page.waitForFunction(() => window.stageforgeXrShowProbe.read().xr.audience?.inputEnabled, undefined, { timeout: 15_000 });
    await page.evaluate(() => window.__fakeWebXr.setHeadYaw(15));
    await waitFrames(page, 4);

    // Hold grip aiming at the clear right-front corner of the Club deck (x=2.5, y=0.8, z=1.5)
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([0, 1.5, 6], [2.5, 0.8, 1.5], 0);
      window.__fakeWebXr.dispatchInput('squeezestart', 0);
    });
    await waitFrames(page, 4);
    const holdDiag = await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience);
    expect(holdDiag.spotActive).toBe(true);
    expect(holdDiag.spotValid).toBe(true);

    // Release grip -> blinks to 'spot' keeping ~15 deg head yaw
    await page.evaluate(() => window.__fakeWebXr.dispatchInput('squeezeend', 0));
    await page.waitForFunction(() => {
      const s = window.stageforgeXrShowProbe.read();
      return s.viewpoint === 'spot' && s.xr.audience?.blink === null && s.xr.audience?.inputEnabled;
    }, undefined, { timeout: 10_000 });
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.spotActive)).toBe(false);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.yawOffsetDeg)).toBe(0);

    // MOVE button via quick menu -> red spot (DJ booth) does NOT move, valid floor spot moves without opening menu
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('spot:pick', 'transient-pointer'));
    await waitFrames(page, 4);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.spotPick)).toBe(true);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().hudOpen)).toBe(false);

    // Aim at DJ booth (red) and pull trigger -> stays on 'spot', still picking
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([0, 2.2, 4], [0, 0.8, 0.6], 0);
      window.__fakeWebXr.dispatchInput('selectstart', 0);
      window.__fakeWebXr.dispatchInput('selectend', 0);
    });
    await waitFrames(page, 4);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.spotPick)).toBe(true);

    // Look down MENU cancels MOVE
    await page.evaluate(() => window.__fakeWebXr.setHeadPitch(35));
    await waitFrames(page, 4);
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('show-hud', 'transient-pointer'));
    await waitFrames(page, 4);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.spotPick)).toBe(false);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().hudOpen)).toBe(true);
    await page.evaluate(() => window.__fakeWebXr.setHeadPitch(0));

    // NEXT SEAT leaves 'spot'
    await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('seat:next', 'transient-pointer'));
    await page.waitForFunction(() => {
      const s = window.stageforgeXrShowProbe.read();
      return s.viewpoint !== 'spot' && s.xr.audience?.blink === null && s.xr.audience?.inputEnabled;
    }, undefined, { timeout: 10_000 });

    // Disconnecting controller during grip hold cancels cleanly
    await page.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([0, 1.5, 6], [2.5, 0.8, 1.5], 0);
      window.__fakeWebXr.dispatchInput('squeezestart', 0);
    });
    await waitFrames(page, 3);
    await page.evaluate(() => window.__fakeWebXr.disconnectController?.(0));
    await waitFrames(page, 3);
    expect(await page.evaluate(() => window.stageforgeXrShowProbe.read().xr.audience.spotActive)).toBe(false);
    expect(xr.errors).toEqual([]);
    xr.dispose();
  } finally {
    await ctx.close();
  }

  // 2. 12-piece Festival stage: from FOH point at front of deck -> stands on it; ring + 2 rays within Quest budget
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page2 = await ctx2.newPage();
  try {
    const xr2 = await openAndEnterVr(page2, `/xr-show.html?build=${FEST_TENTACLES}&probe&no-sw`);
    await page2.waitForFunction(() => window.stageforgeXrShowProbe.read().xr.audience?.inputEnabled, undefined, { timeout: 15_000 });
    await page2.evaluate(() => {
      window.__fakeWebXr.aimControllerFrom([0, 1.5, 16], [-5, 1.2, 5], 0);
      window.__fakeWebXr.aimControllerFrom([1, 1.5, 16], [5, 1.2, 5], 1);
      window.__fakeWebXr.dispatchInput('squeezestart', 0);
    });
    await waitFrames(page2, 8);
    const budget = await page2.evaluate(() => {
      const p = window.stageforgeXrShowProbe;
      p.resetXrBudgetPeak();
      return new Promise((resolve) => {
        let left = 12;
        const step = () => {
          if (left-- > 0) requestAnimationFrame(step);
          else {
            const s = p.read();
            resolve({
              spotActive: s.xr.audience?.spotActive,
              spotValid: s.xr.audience?.spotValid,
              calls: s.xr.budgetPeak.maxEyeCalls,
              tris: s.xr.budgetPeak.maxEyeTriangles,
            });
          }
        };
        step();
      });
    });
    expect(budget.spotActive).toBe(true);
    expect(budget.spotValid).toBe(true);
    expect(budget.calls).toBeLessThanOrEqual(165);
    expect(budget.tris).toBeLessThanOrEqual(420_000);
    await page2.evaluate(() => window.__fakeWebXr.dispatchInput('squeezeend', 0));
    await page2.waitForFunction(() => {
      const s = window.stageforgeXrShowProbe.read();
      return s.viewpoint === 'spot' && s.xr.audience?.blink === null;
    }, undefined, { timeout: 10_000 });
    expect(xr2.errors).toEqual([]);
    xr2.dispose();
  } finally {
    await ctx2.close();
  }
});

test('Sprint 157: 12-piece Festival with side screens stays inside Quest budget', async ({ browser }) => {
  test.setTimeout(180_000);
  const festSidesObj = { ...JSON.parse(Buffer.from(FEST_TENTACLES, 'base64url').toString('utf8')), sides: true };
  const festSides = Buffer.from(JSON.stringify(festSidesObj)).toString('base64url');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  try {
    const xr = await openAndEnterVr(page, `/xr-show.html?build=${festSides}&probe&no-sw`);
    const stats = await verifyAllSeatsAndSections(page, 'fest-sides');
    console.log(`S157_FEST_SIDES=${JSON.stringify(stats)}`);
    expect(stats.maxCallsSeen).toBeLessThanOrEqual(165);
    expect(stats.maxTrisSeen).toBeLessThanOrEqual(420_000);
    expect(xr.errors).toEqual([]);
    xr.dispose();
  } finally {
    await ctx.close();
  }
});

test('Sprint 158: all four new starter stages stay inside Quest budget at every free seat', async ({ browser }) => {
  test.setTimeout(300_000);
  const newKits = [
    { id: 'catwalk', recipe: { v: 2, room: 'arena', truss: 'straight', stage: 'plain', heightM: 9, widthM: 18, rows: ['b.w.b.w.b', 'w.l.w.l.w'], floor: 'k.f...f.k', crowd: 0.85, mood: 6, haze: 0.55, name: '', pieces: [[1, 'c', 0, 650, 200, 400, 0], [2, 'b', 0, 950, 400, 200, 0], [3, 's', -700, -200, 100, 0, 0], [4, 's', 700, -200, 100, 0, 0]] } },
    { id: 'towers', recipe: { v: 2, room: 'warehouse', truss: 'v', stage: 'plain', heightM: 8, widthM: 12, rows: ['b.w.b.w.b'], floor: 'k...h...k', crowd: 0.8, mood: 0, haze: 0.5, name: '', pieces: [[1, 'w', -800, 0, 400, 200, 40], [2, 'w', 800, 0, 400, 200, 40], [3, 'r', 0, 60, 600, 300, 40], [4, 'm', -800, 0, 100, 0, 0], [5, 'm', 800, 0, 100, 0, 0]] } },
    { id: 'deep-sea', recipe: { v: 2, room: 'festival', truss: 'straight', stage: 'thrust', heightM: 11, widthM: 20, rows: ['w.b.w.b.w', 'l.w.l.w.l'], floor: 'k.p.k.p.k', crowd: 0.9, mood: 6, haze: 0.65, name: '', pieces: [[1, 'r', 0, 60, 600, 300, 40], [2, 't', -750, 150, 130, 0, 0], [3, 't', 750, 150, 130, 0, 0], [4, 't', -850, -250, 100, 45, 0], [5, 't', 850, -250, 100, 315, 0]] } },
    { id: 'gate', recipe: { v: 2, room: 'arena', truss: 'ring', stage: 'thrust', heightM: 10, widthM: 16, rows: ['b.l.b.l.b.l.'], floor: 'f.k...k.f', crowd: 0.85, mood: 4, haze: 0.6, name: '', pieces: [[1, 'b', -600, 250, 200, 200, 60], [2, 'b', 600, 250, 200, 200, 60], [3, 'a', 0, -260, 120, 0, 0]] } },
  ];
  for (const kit of newKits) {
    const enc = Buffer.from(JSON.stringify(kit.recipe)).toString('base64url');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    try {
      const xr = await openAndEnterVr(page, `/xr-show.html?build=${enc}&probe&no-sw`);
      const stats = await verifyAllSeatsAndSections(page, `kit-${kit.id}`);
      console.log(`S158_${kit.id.toUpperCase()}=${JSON.stringify(stats)}`);
      expect(stats.maxCallsSeen, kit.id).toBeLessThanOrEqual(165);
      expect(stats.maxTrisSeen, kit.id).toBeLessThanOrEqual(420_000);
      expect(xr.errors, kit.id).toEqual([]);
      xr.dispose();
    } finally {
      await ctx.close();
    }
  }
});
