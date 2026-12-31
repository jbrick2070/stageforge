import { expect, test } from '@playwright/test';

function useDisplayTimestamps(page, stepMs, preserveLongIntervals = false) {
  return page.addInitScript(({ stepMs, preserveLongIntervals }) => {
    const request = window.requestAnimationFrame.bind(window);
    const last = new WeakMap();
    window.requestAnimationFrame = callback => request(now => {
      const previous = last.get(callback);
      // Keep real stalls in the throttled test so the sampling window advances on slow hosts.
      const interval = previous && preserveLongIntervals ? Math.max(stepMs, now - previous.now) : stepMs;
      const timestamp = previous ? previous.timestamp + interval : now;
      last.set(callback, { now, timestamp });
      callback(timestamp);
    });
    window.samplePreviewTiming = count => new Promise(resolve => {
      const samples = [];
      const sample = () => {
        const probe = window.stageforgeProbe;
        samples.push({ ...probe.previewTiming(), seq: probe.controlLoopHealth().seq });
        if (samples.length < count) request(sample);
        else resolve(samples);
      };
      request(sample);
    });
  }, { stepMs, preserveLongIntervals });
}

const pacing = page => page.evaluate(() => {
  const p = window.stageforgeProbe?.graphicsProbe();
  return p && { tier: p.tier, pacing: p.pacing, reason: p.pacingReason, switchedAt: p.pacingSwitchedAtMs };
});

test.describe('phone viewport', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

  test('phone pacing skips draws while the demo cues and beat follow audio @safety', async ({ page }) => {
    await useDisplayTimestamps(page, 25);
    await page.goto('/?probe', { waitUntil: 'commit' });
    const graphics = () => pacing(page);
    await page.getByRole('button', { name: 'Play demo', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await expect.poll(graphics, { timeout: 30_000 }).toMatchObject({
      tier: 'low', pacing: 'steady30', reason: 'slow-display', switchedAt: expect.any(Number),
    });

    await page.evaluate(() => window.stageforgeProbe.seekTrack(0.25));
    await expect.poll(() => page.evaluate(() => {
      const p = window.stageforgeProbe;
      const time = p.renderedPlaybackTime();
      return time > 0 && time < 3 && p.fixtureParams().master === 0;
    })).toBe(true);

    // Cross the first drop on the audio clock and observe the actual Auto-LD camera cue.
    const { bpm, firstDownbeatMs, sections } = await page.evaluate(() => window.stageforgeProbe.demoTrackAvailable());
    const dropAt = firstDownbeatMs / 1000 + (sections[0].bars + sections[1].bars) * 4 * 60 / bpm;
    await page.evaluate(seconds => window.stageforgeProbe.seekTrack(seconds), dropAt - 2);
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.demoPosition()?.sectionId)).toBe('build');
    await expect.poll(() => page.evaluate(() => {
      const p = window.stageforgeProbe;
      return { section: p.demoPosition()?.sectionId, camera: p.camera() };
    })).toEqual({ section: 'drop', camera: 'wide_arena' });

    const samples = await page.evaluate(() => window.samplePreviewTiming(14));
    const ticks = samples.filter((sample, index) => index === 0 || sample.seq !== samples[index - 1].seq);
    expect(ticks.length).toBeGreaterThanOrEqual(4);
    const drawn = ticks.map(({ controlTime, renderedTime, musicBeat }) => {
      expect(musicBeat).toBeCloseTo((controlTime - firstDownbeatMs / 1000) * bpm / 60, 1);
      return controlTime === renderedTime;
    });
    expect(drawn).toContain(false);
    expect(drawn).toContain(true);
    expect(drawn.slice(0, -1).every((draw, i) => draw || drawn[i + 1] || ticks[i + 1].seq > ticks[i].seq + 1)).toBe(true);

    const watch = page.locator('.stage-workstation');
    if (await watch.getAttribute('data-watch-idle') === 'true') {
      const wakePoint = await page.evaluate(() => {
        const stage = document.querySelector('.stage-viewport');
        const rect = stage?.getBoundingClientRect();
        if (!rect) return null;
        for (const [fx, fy] of [[0.5, 0.48], [0.4, 0.55], [0.6, 0.55]]) {
          const x = Math.round(rect.left + rect.width * fx);
          const y = Math.round(rect.top + rect.height * fy);
          const hit = document.elementFromPoint(x, y);
          if (hit && stage.contains(hit) && !hit.closest('button, input, a, [role="button"], [contenteditable]')) return { x, y };
        }
        return null;
      });
      expect(wakePoint).not.toBeNull();
      await page.touchscreen.tap(wakePoint.x, wakePoint.y);
    }
    await expect.poll(() => watch.getAttribute('data-watch-idle')).toBeNull();
    await page.getByTitle('Show desk (H)', { exact: true }).click();
    await page.getByTestId('display-settings-toggle').click();
    const frameRate = page.getByRole('combobox', { name: 'Phone frame rate' });
    await expect(frameRate).toHaveValue('auto');
    await frameRate.selectOption({ label: 'Always full rate' });
    await expect.poll(graphics).toMatchObject({ pacing: 'full', reason: 'always-full-rate' });
    expect(await page.evaluate(async () =>
      (await window.samplePreviewTiming(8)).every(({ controlTime, renderedTime }) => controlTime === renderedTime),
    )).toBe(true);
    expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
    await page.reload({ waitUntil: 'commit' });
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.graphicsProbe().settings.phoneFrameRate)).toBe('full');
  });

  test('Signal Tower paces during slow display callbacks with 4x CPU throttling @serial-perf @safety', async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    // CPU throttling can leave the display cadence healthy on a fast host.
    await useDisplayTimestamps(page, 25, true);
    await page.goto('/?probe', { waitUntil: 'commit' });
    await page.getByRole('button', { name: 'Play demo', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await page.evaluate(() => window.stageforgeProbe.seekTrack(40));
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.renderedPlaybackTime())).toBeGreaterThanOrEqual(40);
    await expect.poll(() => pacing(page), { timeout: 30_000 }).toMatchObject({
      tier: 'low', pacing: 'steady30', reason: 'slow-display',
      switchedAt: expect.any(Number),
    });
    expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  });
});

test('the high-tier StageEngine stays at full rate under sustained slow callbacks @safety', async ({ page }) => {
  await useDisplayTimestamps(page, 40);
  await page.goto('/?probe', { waitUntil: 'commit' });
  await page.getByRole('button', { name: 'Play demo', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.renderedPlaybackTime())).toBeGreaterThan(0);

  // Wait for more active engine callbacks than a three-second sampling window at 40 ms.
  const initialTicks = await page.evaluate(() => window.stageforgeProbe.controlLoopHealth().seq);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.controlLoopHealth().seq), {
    timeout: 30_000,
  }).toBeGreaterThan(initialTicks + 76);
  expect(await pacing(page)).toEqual({ tier: 'high', pacing: 'full', reason: null, switchedAt: null });
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});
