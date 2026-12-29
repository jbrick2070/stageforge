import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

test.use({
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/41.0.0.0 Chrome/144.0.0.0 VR Safari/537.36',
  hasTouch: true,
  isMobile: true,
});

const pacing = page => page.evaluate(() => window.stageforgeXrShowProbe.read().xr.pacing);
const headset = page => page.evaluate(() => window.__fakeWebXr.snapshot());

async function enter(page) {
  await page.getByRole('button', { name: 'Enter XR Show', exact: true }).click({ timeout: 60_000 });
  await page.waitForFunction(() => {
    const show = window.stageforgeXrShowProbe?.read();
    return show?.mode === 'xr' && show.xr?.lastViews === 2 && show.xr.audience?.inputEnabled;
  }, undefined, { timeout: 60_000 });
}

test('the picture starts at three quarters and gets smaller when frames come late @serial-perf', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await installFakeWebXr(page, { viewportScaling: true, minFrameMs: 13 });
  await page.addInitScript(() => {
    window.__viewports = new Set();
    const set = WebGL2RenderingContext.prototype.viewport;
    WebGL2RenderingContext.prototype.viewport = function (x, y, width, height) {
      if (window.__watchViewports) window.__viewports.add(`${x},${y},${width},${height}`);
      return set.call(this, x, y, width, height);
    };
  });
  await page.goto('/xr-show.html?show=signal-tower&probe&no-sw');
  await enter(page);
  expect(await pacing(page)).toMatchObject({ liveScale: 'on', scale: 0.75, foveation: 0.65 });
  expect(await headset(page)).toMatchObject({ scaleFactor: 1, viewportScales: { left: 0.75, right: 0.75 } });

  // Both eyes are really drawn smaller, each in its own half of the full-size picture.
  const drawn = await page.evaluate(() => new Promise(resolve => {
    window.__watchViewports = true;
    const started = performance.now();
    const check = () => {
      const elapsed = performance.now() - started;
      if (elapsed >= 300 && (window.__viewports.size >= 2 || elapsed >= 2000)) {
        window.__watchViewports = false;
        resolve([...window.__viewports]);
        return;
      }
      setTimeout(check, 50);
    };
    setTimeout(check, 300);
  }));
  expect(drawn).toEqual(expect.arrayContaining(['0,0,384,384', '512,0,384,384']));
  expect(drawn).not.toContain('0,0,512,512');

  await page.evaluate(() => { window.__fakeWebXr.state.minFrameMs = 40; });
  await expect.poll(async () => (await pacing(page)).scale, { timeout: 15_000 }).toBeLessThan(0.75);
  const slow = await pacing(page);
  expect(slow.late).toBeGreaterThan(2);
  expect(slow.worstMs).toBeGreaterThan(30);
  const { viewportRequests } = await headset(page);
  expect(viewportRequests.length, 'one request per eye and change, not one per frame').toBeLessThanOrEqual(8);
  expect(errors).toEqual([]);
});

test('a browser that ignores the request gets softer edges, and the next visit reserves less @serial-perf', async ({ page }) => {
  test.setTimeout(120_000);
  await installFakeWebXr(page);
  await page.goto('/xr-show.html?show=signal-tower&probe&no-sw');
  await enter(page);
  expect(await pacing(page)).toMatchObject({ liveScale: 'unsupported', scale: 1 });
  expect((await pacing(page)).foveation).toBeGreaterThan(0.65);
  expect((await headset(page)).scaleFactor).toBe(1);
  await page.evaluate(() => window.__fakeWebXr.systemExit());
  await expect(page.getByRole('button', { name: 'Enter XR Show', exact: true })).toBeEnabled({ timeout: 15_000 });
  await enter(page);
  expect(await pacing(page)).toMatchObject({ liveScale: 'off', scale: 0.75 });
  expect((await headset(page)).scaleFactor).toBe(0.75);
});

test('Sprint 189: a runtime that throws from requestViewportScale falls back to softer edges without errors @serial-perf', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await installFakeWebXr(page, { viewportScaling: true, minFrameMs: 13 });
  await page.addInitScript(() => {
    let calls = 0;
    window.__throwingScaleCalls = () => calls;
    const origRequestSession = navigator.xr.requestSession.bind(navigator.xr);
    navigator.xr.requestSession = async (...args) => {
      const session = await origRequestSession(...args);
      const origRaf = session.requestAnimationFrame.bind(session);
      session.requestAnimationFrame = cb => origRaf((time, frame) => {
        if (frame) {
          const origGetPose = frame.getViewerPose.bind(frame);
          frame.getViewerPose = space => {
            const pose = origGetPose(space);
            if (pose?.views) {
              for (const view of pose.views) {
                view.requestViewportScale = () => {
                  calls++;
                  throw new DOMException('Viewport scaling rejected', 'NotSupportedError');
                };
              }
            }
            return pose;
          };
        }
        return cb(time, frame);
      });
      return session;
    };
  });
  await page.goto('/xr-show.html?show=signal-tower&probe&no-sw');
  await enter(page);
  const state = await pacing(page);
  expect(state).toMatchObject({ liveScale: 'unsupported', scale: 1, lowestScale: 1 });
  expect(state.foveation).toBeGreaterThan(0.65);
  expect(state.frames).toBeGreaterThan(5);
  const callsAfterEnter = await page.evaluate(() => window.__throwingScaleCalls());
  expect(callsAfterEnter).toBe(1);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.__throwingScaleCalls())).toBe(1);
  expect((await pacing(page)).frames).toBeGreaterThan(state.frames);
  expect(errors).toEqual([]);
});
