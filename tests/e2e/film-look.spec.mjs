import { expect, test } from '@playwright/test';

async function openFestivalDrop(page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe === 'function')).toBe(true);
  await page.getByTestId('mode-rail-watch').click();
  await page.getByTestId('cinema-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await page.getByTestId('easy-kit-festival').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0]?.id)).toBe('easy-row-0');
}

test('Sprint 183: Film look sub-frame accumulation determinism, mean RGB, call count, beat interpolation, blackout, abort recovery', async ({ page }) => {
  test.setTimeout(180_000);
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.text().includes('INVALID_OPERATION')) {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));

  await openFestivalDrop(page);

  const report = await page.evaluate(async () => {
    const { offlineExport } = await window.stageforgeProbe.loadOfflineExportKit();
    const host = window.stageforgeProbe.createOfflineExportHostForTest();
    const sessionHost = host.getOfflineSessionHost();

    // Ensure moving beams sweep visibly during the drop window (demo startMs = 20_000)
    const runSeq = async ({ filmLook, durationMs = 500, startMs = 20_000, strobe = false, blackout = false }) => {
      if (blackout) window.stageforgeProbe.patchShowState({ blackout: true });
      else window.stageforgeProbe.patchShowState({ blackout: false, masterDimmer: 1, strobeRate: 0, blinderLevel: 0, autoDirector: true });

      const activeHost = strobe
        ? window.stageforgeProbe.createOfflineExportHostForTest({
          getAudioSourceSpec: () => ({ kind: 'none' }),
          applyShowStateAtMs: (nowMs) => {
            const on = Math.floor(nowMs / 50) % 2 === 0;
            window.stageforgeProbe.patchShowState({
              autoDirector: false,
              blackout: false,
              masterDimmer: 1,
              strobeRate: 1,
              blinderLevel: on ? 1 : 0,
              beamIntensity: on ? 1 : 0,
              washIntensity: on ? 1 : 0,
            });
          },
        })
        : host;

      const frames = [];
      let callCount = 0;
      const beatsSeen = [];
      let lastElapsed = 0;
      const origRender = sessionHost.renderOfflineFrame.bind(sessionHost);
      sessionHost.renderOfflineFrame = (nowMs, audio, dtSec) => {
        callCount++;
        if (audio?.musicClock) beatsSeen.push(audio.musicClock.beat);
        return origRender(nowMs, audio, dtSec);
      };
      if (strobe) window.stageforgeProbe.setFullRateStrobeForTest(true);
      try {
        await offlineExport.qualifyOfflineFrameSequence(activeHost, {
          width: 270,
          height: 480,
          durationMs,
          startMs,
          fpsPreset: '30',
          includeAudio: !strobe,
          filmLook,
          onPreEncodeFrame: ({ pixels }) => {
            lastElapsed = sessionHost.elapsed;
            frames.push(new Uint8Array(pixels));
          },
        });
      } finally {
        if (strobe) window.stageforgeProbe.setFullRateStrobeForTest(false);
        sessionHost.renderOfflineFrame = origRender;
      }

      let sumR = 0, sumG = 0, sumB = 0;
      let totalPx = 0;
      for (const f of frames) {
        for (let i = 0; i < f.length; i += 4) {
          sumR += f[i];
          sumG += f[i + 1];
          sumB += f[i + 2];
          totalPx++;
        }
      }

      // Flash count (luminance reversals across frames)
      let prevLum = null;
      let prevTrend = 0;
      let reversals = 0;
      let minLum = Infinity;
      let maxLum = -Infinity;
      for (const f of frames) {
        let s = 0;
        for (let i = 0; i < f.length; i += 16) {
          s += 0.2126 * f[i] + 0.7152 * f[i + 1] + 0.0722 * f[i + 2];
        }
        const lum = s / (f.length / 16);
        minLum = Math.min(minLum, lum);
        maxLum = Math.max(maxLum, lum);
        if (prevLum !== null) {
          const diff = lum - prevLum;
          const trend = Math.abs(diff) > 1.0 ? (diff > 0 ? 1 : -1) : 0;
          if (trend !== 0 && prevTrend !== 0 && trend !== prevTrend) reversals++;
          if (trend !== 0) prevTrend = trend;
        }
        prevLum = lum;
      }

      return {
        frames,
        callCount,
        beatsSeen,
        lastElapsed,
        meanR: sumR / totalPx,
        meanG: sumG / totalPx,
        meanB: sumB / totalPx,
        reversals,
        lumSpan: maxLum - minLum,
      };
    };

    const bytesEqual = (a, b) => {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
      return true;
    };

    // Live camera easing changes what an export sees. Pin the same starting pose for the pixel comparisons.
    const openingPose = window.stageforgeProbe.cameraPose();
    window.stageforgeProbe.setCameraPose(openingPose.position, openingPose.target);
    const pinnedPose = window.stageforgeProbe.cameraPose();
    const capturePoses = [];
    const captureAtPinnedPose = async (filmLook) => {
      capturePoses.push(window.stageforgeProbe.cameraPose());
      const result = await runSeq({ filmLook });
      capturePoses.push(window.stageforgeProbe.cameraPose());
      return result;
    };

    // 1. Two runs without Film look are byte-identical & 1 call/frame
    const base1 = await captureAtPinnedPose(false);
    const base2 = await captureAtPinnedPose(false);
    let identicalRuns = base1.frames.length === base2.frames.length;
    for (let i = 0; identicalRuns && i < base1.frames.length; i++) {
      identicalRuns = bytesEqual(base1.frames[i], base2.frames[i]);
    }

    // 2. With Film look: frame 0 identical, later frame differs, mean RGB within 3%
    const film = await captureAtPinnedPose(true);
    const frame0Equal = bytesEqual(base1.frames[0], film.frames[0]);
    let anyLaterDiff = false;
    for (let i = 1; i < film.frames.length; i++) {
      if (!bytesEqual(base1.frames[i], film.frames[i])) {
        anyLaterDiff = true;
        break;
      }
    }
    const relDiff = (a, b) => (Math.max(a, b) < 0.5 ? 0 : Math.abs(a - b) / Math.max(1, b));

    // Check rising musicClock.beat inside frame 2 (after frame 0 & frame 1)
    const stepCount = Math.round((film.callCount - 1) / (film.frames.length - 1));
    const beatsPerFrameSlice = film.beatsSeen.slice(1, 1 + stepCount);
    let beatsRising = beatsPerFrameSlice.length === stepCount;
    for (let i = 1; beatsRising && i < beatsPerFrameSlice.length; i++) {
      if (beatsPerFrameSlice[i] < beatsPerFrameSlice[i - 1]) beatsRising = false;
    }
    const lastBeatMatches = film.beatsSeen.length === 0 || (
      Math.abs(beatsPerFrameSlice[beatsPerFrameSlice.length - 1] - base1.beatsSeen[1]) < 1e-6
    );

    // 3. Fast strobe flash count <= without Film look over 2 s
    const strobeBase = await runSeq({ filmLook: false, durationMs: 2000, strobe: true });
    const strobeFilm = await runSeq({ filmLook: true, durationMs: 2000, strobe: true });

    // 4. Blackout: RGB=0, A=255 everywhere
    const dark = await runSeq({ filmLook: true, durationMs: 500, blackout: true });
    let allBlackOpaque = true;
    for (const f of dark.frames) {
      for (let i = 0; i < f.length; i += 4) {
        if (f[i] !== 0 || f[i + 1] !== 0 || f[i + 2] !== 0 || f[i + 3] !== 255) {
          allBlackOpaque = false;
          break;
        }
      }
      if (!allBlackOpaque) break;
    }

    // 5. Abort mid-export recovers live view & second run succeeds
    window.stageforgeProbe.patchShowState({ blackout: false, strobeRate: 0, blinderLevel: 0, autoDirector: true });
    const ac = new AbortController();
    let aborted = false;
    let seenBeforeAbort = 0;
    try {
      await offlineExport.qualifyOfflineFrameSequence(host, {
        width: 270,
        height: 480,
        durationMs: 1000,
        startMs: 20_000,
        fpsPreset: '30',
        includeAudio: true,
        filmLook: true,
        signal: ac.signal,
        onPreEncodeFrame: () => {
          seenBeforeAbort++;
          if (seenBeforeAbort === 3) ac.abort();
        },
      });
    } catch {
      aborted = true;
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const recovery = await runSeq({ filmLook: true, durationMs: 500 });

    return {
      pinnedPose,
      capturePoses,
      frameCount: base1.frames.length,
      baseCalls: base1.callCount,
      filmCalls: film.callCount,
      stepCount,
      identicalRuns,
      frame0Equal,
      anyLaterDiff,
      elapsedDiff: Math.abs(film.lastElapsed - base1.lastElapsed),
      meanDiffR: relDiff(film.meanR, base1.meanR),
      meanDiffG: relDiff(film.meanG, base1.meanG),
      meanDiffB: relDiff(film.meanB, base1.meanB),
      meanBase: [base1.meanR, base1.meanG, base1.meanB],
      meanFilm: [film.meanR, film.meanG, film.meanB],
      hasMusicClock: film.beatsSeen.length > 0,
      beatsPerFrameSlice,
      beatsRising,
      lastBeatMatches,
      strobeReversalsBase: strobeBase.reversals,
      strobeReversalsFilm: strobeFilm.reversals,
      strobeLumSpanBase: strobeBase.lumSpan,
      strobeLumSpanFilm: strobeFilm.lumSpan,
      allBlackOpaque,
      aborted,
      recoveryFrames: recovery.frames.length,
    };
  });

  console.log('FILM_LOOK_REPORT', JSON.stringify(report));
  expect(report.capturePoses).toHaveLength(6);
  for (const pose of report.capturePoses) {
    expect(pose.target).toEqual(report.pinnedPose.target);
    for (const [axis, expected] of report.pinnedPose.position.entries()) {
      const actual = pose.position[axis];
      expect(Number.isFinite(expected) && Number.isFinite(actual)).toBe(true);
      expect(Math.abs(actual - expected)).toBeLessThanOrEqual(32 * Number.EPSILON * Math.max(1, Math.abs(expected)));
    }
  }
  expect(report.identicalRuns).toBe(true);
  expect(report.baseCalls).toBe(report.frameCount);
  expect(report.frame0Equal).toBe(true);
  expect(report.anyLaterDiff).toBe(true);
  expect(report.filmCalls).toBe(1 + report.stepCount * (report.frameCount - 1));
  expect(report.elapsedDiff).toBeLessThan(0.001);
  expect(report.meanDiffR).toBeLessThanOrEqual(0.03);
  expect(report.meanDiffG).toBeLessThanOrEqual(0.03);
  expect(report.meanDiffB).toBeLessThanOrEqual(0.03);
  if (report.hasMusicClock) {
    expect(report.beatsRising).toBe(true);
    expect(report.lastBeatMatches).toBe(true);
  }
  expect(report.strobeReversalsBase).toBeGreaterThan(0);
  expect(report.strobeReversalsFilm).toBeLessThanOrEqual(report.strobeReversalsBase);
  expect(report.allBlackOpaque).toBe(true);
  expect(report.aborted).toBe(true);
  expect(report.recoveryFrames).toBeGreaterThan(0);

  const invalidOpErrors = consoleErrors.filter((e) => e.includes('INVALID_OPERATION'));
  expect(invalidOpErrors).toEqual([]);
});

test.describe('390x844 phone clip box Film look switch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('Sprint 183: switch starts off, >=44px high, no sideways scroll, same clip length and frame count', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/?probe&no-sw&ui=focused');
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe === 'function')).toBe(true);
    const buildBtn = page.getByTestId('cinema-build');
    if (!(await buildBtn.isVisible().catch(() => false))) await page.getByTestId('mode-rail-watch').click();
    await buildBtn.click();
    await page.getByTestId('easy-kit-festival').click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0]?.id)).toBe('easy-row-0');

    await page.getByRole('button', { name: 'Make a phone clip', exact: true }).click();
    const sw = page.getByTestId('easy-clip-film');
    await expect(sw).toBeVisible();
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await expect(sw).toHaveAttribute('role', 'switch');

    const metrics = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="easy-clip-film"]');
      const dlg = el.closest('[role="dialog"]') || document.documentElement;
      return {
        height: el.getBoundingClientRect().height,
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 ||
          dlg.scrollWidth > dlg.clientWidth + 1,
      };
    });
    expect(metrics.height).toBeGreaterThanOrEqual(44);
    expect(metrics.overflowX).toBe(false);

    // Toggle Film look ON and compare short export frame count/duration via production export helper
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    const exp = await page.evaluate(async () => {
      const off = await window.stageforgeProbe.runOfflineExportForTest({
        resolution: 'vertical',
        fpsPreset: '30',
        durationMs: 500,
        startMs: 20_000,
        showTitle: 'FilmOff',
        includeAudio: false,
        filmLook: false,
        destination: 'memory-blob',
        skipAutoDownload: true,
      });
      const on = await window.stageforgeProbe.runOfflineExportForTest({
        resolution: 'vertical',
        fpsPreset: '30',
        durationMs: 500,
        startMs: 20_000,
        showTitle: 'FilmOn',
        includeAudio: false,
        filmLook: true,
        destination: 'memory-blob',
        skipAutoDownload: true,
      });
      return {
        offFrames: off.frameCount,
        onFrames: on.frameCount,
        offDur: off.durationMs,
        onDur: on.durationMs,
      };
    });
    expect(exp.onFrames).toBe(exp.offFrames);
    expect(exp.onDur).toBe(exp.offDur);
  });
});
