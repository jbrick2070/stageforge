import { statSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

// Keep the XR gesture and network-mocking cases independent of the PWA lifecycle spec.
const showUrl = '/xr-show.html?probe&no-sw&show=signal-tower';
const trackBytes = statSync(new URL('../../public/demo/track.mp3', import.meta.url)).size;
const pollOptions = { timeout: 12_000 };

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

function readShow(page) {
  return page.evaluate(() => window.stageforgeXrShowProbe?.read());
}

function expectShow(page, state) {
  return expect.poll(() => readShow(page), pollOptions).toMatchObject(state);
}

function immersiveButton(page) {
  return page.getByRole('button', { name: 'Enter XR Show', exact: true });
}

async function enterXr(page) {
  await immersiveButton(page).click();
  await expectShow(page, { mode: 'xr', xr: { active: true, lastViews: 2 } });
}

async function aimWithGaze(page, control) {
  await expectShow(page, { xr: { audience: { inputEnabled: true } } });
  const beforeFrames = (await readShow(page)).xr.frames;
  await expect.poll(async () => (await readShow(page)).xr.frames, pollOptions).toBeGreaterThan(beforeFrames);
  return page.evaluate(control => {
    const show = window.stageforgeXrShowProbe;
    const start = Math.floor(performance.now());
    show.gaze(null, start);
    show.gaze(control, start);
    const justBeforeThreshold = show.gaze(control, start + 1199);
    const before = show.read();
    show.gaze(control, start + 1200);
    return {
      justBeforeThreshold,
      beforeViewpoint: before.viewpoint,
      blink: show.read().xr.audience.blink,
      destinationLabel: show.read().xr.audience.destinationLabel,
      menuRenderOrder: show.read().xr.audience.menuRenderOrder,
      ownedTextures: show.read().xr.audience.ownedTextures,
    };
  }, control);
}

async function tapXrControl(page, control, mode = 'transient-pointer') {
  await expectShow(page, { xr: { audience: { inputEnabled: true } } });
  const beforeFrames = (await readShow(page)).xr.frames;
  await expect.poll(async () => (await readShow(page)).xr.frames, pollOptions).toBeGreaterThan(beforeFrames);
  await page.evaluate(({ control, mode }) => {
    window.stageforgeXrShowProbe.transientPointer(control, mode);
  }, { control, mode });
}

async function addActivationWitness(page) {
  await page.evaluate(() => {
    const calls = [];
    const observe = (target, method) => {
      const native = target[method];
      target[method] = function (...args) {
        calls.push({ method, active: navigator.userActivation.isActive });
        return Reflect.apply(native, this, args);
      };
    };
    observe(AudioContext.prototype, 'resume');
    observe(HTMLMediaElement.prototype, 'play');
    observe(navigator.xr, 'requestSession');
    window.xr2Activation = calls;
  });
}

test('XR2 preloads the shipped track and starts immersive VR from one trusted click @safety @serial-perf', async ({ page }, testInfo) => {
  await installFakeWebXr(page);
  const errors = collectErrors(page);
  const decorativeRequests = [];
  page.on('request', request => {
    if (/\/models\/(?:gear|humans)\/|\/(?:gearModels|stageDetail)(?:-[^/]+)?\.(?:js|ts)$/.test(new URL(request.url()).pathname)) {
      decorativeRequests.push(request.url());
    }
  });
  let releaseMap;
  const mapGate = new Promise(resolve => { releaseMap = resolve; });
  await page.route('**/demo/track.json', async route => {
    await mapGate;
    await route.continue();
  });
  let releaseTrack;
  const trackGate = new Promise(resolve => { releaseTrack = resolve; });
  await page.route('**/demo/track.mp3', async route => {
    await trackGate;
    await route.continue();
  });
  const preparing = page.getByText('Preparing Signal Tower…', { exact: true });
  try {
    await page.goto(showUrl);
    await expect(preparing).toBeVisible();
    // Let the loading UI render before the metadata starts the real MP3 idle timer.
    await preparing.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const requestedTrack = page.waitForRequest(request => new URL(request.url()).pathname === '/demo/track.mp3');
    releaseMap();
    await requestedTrack;
    await expect(page.getByRole('heading', { name: 'Signal Tower' })).toBeVisible();
    await expect(preparing).toBeVisible();
    await expect(immersiveButton(page)).toHaveCount(0);
  } finally {
    releaseMap();
    releaseTrack();
  }
  await expect(page.getByText('Ready for VR')).toBeVisible();
  await expect(page.getByRole('button', { name: '360° Cinema Mode', exact: true })).toBeVisible();
  await expectShow(page, {
    ready: true, phase: 'ready', mode: 'landing', audioSource: 'file', trackBytes,
    physicalOutputInterlocked: true, safetyLimiterLocked: true,
    xrAdmission: { entryAllowed: true, admittedCount: 0, placeholderCount: 0 },
  });
  const warning = page.getByRole('complementary', { name: 'Before entering immersive VR' });
  await expect(warning).toBeVisible();
  await expect(warning).toContainText(/flashing lights.*photosensitive reactions/i);
  await expect(warning).toContainText(/immersive motion.*motion sickness/i);
  await expect(warning).toContainText(/lasers are simulated/i);
  await expect(immersiveButton(page)).toHaveAccessibleDescription(/photosensitive reactions/i);
  await immersiveButton(page).evaluate(button => button.click());
  expect(await page.evaluate(() => window.__fakeWebXr.snapshot().requests)).toEqual([]);
  await addActivationWitness(page);
  await enterXr(page);
  expect(await page.evaluate(() => window.xr2Activation.slice(0, 3))).toEqual([
    { method: 'resume', active: true },
    { method: 'play', active: true },
    { method: 'requestSession', active: true },
  ]);
  expect(await page.evaluate(() => window.__fakeWebXr.snapshot().requests))
    .toEqual([{ mode: 'immersive-vr', requiredFeatures: ['local-floor'] }]);
  await expectShow(page, {
    phase: 'running', orientationFadeComplete: true, sectionLabel: 'Walk-on', sectionIndex: 0, viewpoint: 'foh',
    audioState: 'playing', physicalOutputInterlocked: true, safetyLimiterLocked: true,
  });
  await expect.poll(async () => (await readShow(page)).timeSeconds, pollOptions).toBeGreaterThan(0.25);
  await expect(page.getByRole('button', { name: /safety limit|override/i })).toHaveCount(0);
  const initialHud = (await readShow(page)).xr.audience;
  expect(initialHud.safetyLabel).toBe('SAFETY LIMIT ≤3/s ACTIVE');
  expect(initialHud.smoothLocomotion).toBe(false);
  expect(initialHud.buttons.every(id => !/limit|override/i.test(id))).toBe(true);
  expect(initialHud.controllerCount).toBe(2);
  expect(initialHud.ownedTextures).toBe(1);
  const initialXrStats = (await readShow(page)).xr;
  expect(decorativeRequests).toEqual([]);
  expect(initialXrStats.lastCalls).toBeGreaterThan(0);
  expect(initialXrStats.lastCalls).toBeLessThanOrEqual(320);
  expect(Math.ceil(initialXrStats.lastCalls / Math.max(1, initialXrStats.lastViews))).toBeLessThanOrEqual(165);
  expect(initialXrStats.lastTriangles).toBeLessThanOrEqual(820_000);
  expect(Math.ceil(initialXrStats.lastTriangles / Math.max(1, initialXrStats.lastViews))).toBeLessThanOrEqual(420_000);

  for (const [index, label] of [[3, 'Broadcast Grid'], [6, 'Breakdown'], [8, 'Second drop'], [10, 'End Transmission']]) {
    await page.evaluate(index => window.stageforgeXrShowProbe.jumpToSection(index), index);
    await expectShow(page, {
      sectionIndex: index, sectionLabel: label, viewpoint: 'foh', safetyLimiterLocked: true, physicalOutputInterlocked: true,
    });
  }
  const sweepPeak = await page.evaluate(() => window.stageforgeXrShowProbe.xrBudgetPeak());
  await testInfo.attach('Signal Tower budget peak', { body: JSON.stringify(sweepPeak), contentType: 'application/json' });
  expect(sweepPeak).not.toBeNull();
  expect(sweepPeak.views).toBe(2);
  expect(sweepPeak.calls).toBeGreaterThanOrEqual(initialXrStats.lastCalls);
  expect(sweepPeak.perViewCalls).toBeGreaterThan(0);
  expect(sweepPeak.perViewCalls).toBeLessThanOrEqual(165);
  expect(sweepPeak.triangles).toBeGreaterThanOrEqual(initialXrStats.lastTriangles);
  expect(sweepPeak.perViewTriangles).toBeGreaterThan(0);
  expect(sweepPeak.perViewTriangles).toBeLessThanOrEqual(420_000);
  expect(sweepPeak.maxEyeCalls).toBeGreaterThan(0);
  expect(sweepPeak.maxEyeCalls).toBeLessThanOrEqual(141);
  expect(sweepPeak.maxEyeTriangles).toBeGreaterThan(0);
  expect(sweepPeak.maxEyeTriangles).toBeLessThanOrEqual(385_000);

  const dwell = await aimWithGaze(page, 'seat:front-row');
  expect(dwell.justBeforeThreshold).toBeCloseTo(1199 / 1200);
  expect(dwell.beforeViewpoint).toBe('foh');
  expect(dwell.blink).toBe('out');
  expect(dwell.destinationLabel).toBe('Front Row');
  expect(dwell.menuRenderOrder).toBe(10_005);
  expect(dwell.ownedTextures).toBe(1);
  await expectShow(page, {
    viewpoint: 'front-row',
    inputTier: 'gaze-dwell',
    xr: { audience: { blink: null, destinationLabel: null, menuRenderOrder: 9_990, ownedTextures: 1 } },
  });
  await tapXrControl(page, 'seat:on-stage');
  await expectShow(page, { viewpoint: 'on-stage', inputTier: 'transient-pointer' });
  await tapXrControl(page, 'seat:balcony', 'gaze');
  await expectShow(page, { viewpoint: 'balcony', inputTier: 'transient-pointer' });
  await tapXrControl(page, 'crowd-dance');
  await expectShow(page, { crowdDanceMode: 'organic', xr: { audience: { ownedTextures: 1 } } });
  await tapXrControl(page, 'crowd-dance');
  await expectShow(page, { crowdDanceMode: 'wave-lr', xr: { audience: { ownedTextures: 1 } } });
  await tapXrControl(page, 'hide-hud');
  // Closed means no buttons at all until the wearer looks down, and then only MENU.
  await expectShow(page, { hudOpen: false, xr: { audience: { menuPage: 'closed', buttons: [], menuVisible: false } } });
  await aimWithGaze(page, 'show-hud');
  await expectShow(page, { hudOpen: true, inputTier: 'gaze-dwell', xr: { audience: { menuPage: 'quick' } } });
  await tapXrControl(page, 'menu:more');
  await expectShow(page, { xr: { audience: { menuPage: 'full' } } });

  await page.evaluate(() => {
    const { menuRects, menuPose, menuWidth, menuHeight, canvasWidth, canvasHeight } =
      window.stageforgeXrShowProbe.read().xr.audience;
    const button = menuRects.find(rect => rect.id === 'seat:foh');
    const x = ((button.x + button.width / 2) / canvasWidth - 0.5) * menuWidth;
    const y = (0.5 - (button.y + button.height / 2) / canvasHeight) * menuHeight;
    window.__fakeWebXr.aimControllerAtMenu(menuPose, (0.5 + x / 1.25) * 1024, (0.5 - y / 1.25) * 1024);
  });
  await expectShow(page, { xr: { audience: { trackedPointerAiming: true } } });
  const suppressedDwell = await page.evaluate(() =>
    window.stageforgeXrShowProbe.gaze('seat:balcony', performance.now() + 1200));
  expect(suppressedDwell).toBe(0);
  await page.evaluate(() => {
    window.__fakeWebXr.dispatchInput('selectstart');
    window.__fakeWebXr.dispatchInput('selectend');
  });
  await expectShow(page, { viewpoint: 'foh', inputTier: 'tracked-pointer' });

  // HUD exit and immediate re-entry release the prior XR session and reuse the preloaded audio.
  await tapXrControl(page, 'exit');
  await expectShow(page, { phase: 'ready', mode: 'landing', physicalOutputInterlocked: true, audioState: 'ready' });
  await enterXr(page);
  await expectShow(page, { phase: 'running', audioState: 'playing', sectionIndex: 0, orientationFadeComplete: true });
  expect(decorativeRequests).toEqual([]);
  await page.evaluate(() => window.__fakeWebXr.systemExit());
  await expectShow(page, { phase: 'ready', mode: 'landing', physicalOutputInterlocked: true, xr: { active: false } });
  const fake = await page.evaluate(() => window.__fakeWebXr.snapshot());
  expect(fake.sessions).toBe(2);
  expect(fake.listenerBalances).toEqual([0, 0]);
  expect(fake.rafCounts).toEqual([0, 0]);
  expect(fake.requests).toHaveLength(2);
  await expect(warning).toBeVisible();

  // Cancel the platform chooser, then verify landing still requires a fresh trusted click.
  await page.evaluate(() => window.__fakeWebXr.deferNext());
  await immersiveButton(page).click();
  await expectShow(page, { phase: 'entering' });
  await page.evaluate(() => window.__fakeWebXr.rejectPending());
  await expectShow(page, { phase: 'ready', mode: 'landing', audioState: 'ready', xr: { active: false } });
  await expect(warning).toBeVisible();
  expect(await page.evaluate(() => window.__fakeWebXr.snapshot())).toMatchObject({
    active: false, sessions: 2, pending: 0,
  });
  expect(decorativeRequests).toEqual([]);
  expect(errors).toEqual([]);
});

for (const interrupt of ['rejected playback', 'a chooser pause']) {
  test(`XR2 recovers from ${interrupt} with a HUD pinch on the same immersive session @serial-perf`, async ({ page }) => {
    await installFakeWebXr(page);
    await page.addInitScript((rejectFirstPlay) => {
      const play = HTMLMediaElement.prototype.play;
      let blocked = rejectFirstPlay;
      HTMLMediaElement.prototype.play = function (...args) {
        window.xr2Media = this;
        if (blocked) {
          blocked = false;
          return Promise.reject(new DOMException('Audio activation denied by test', 'NotAllowedError'));
        }
        return Reflect.apply(play, this, args);
      };
    }, interrupt === 'rejected playback');
    const errors = collectErrors(page);
    await page.goto(showUrl);
    if (interrupt === 'a chooser pause') {
      await expect(immersiveButton(page)).toBeEnabled();
      await page.evaluate(() => window.__fakeWebXr.deferNext());
      await immersiveButton(page).click();
      await expectShow(page, { phase: 'entering' });
      await expect.poll(() => page.evaluate(() => window.xr2Media?.paused), pollOptions).toBe(false);
      await page.evaluate(() => {
        window.xr2Media.pause();
        window.__fakeWebXr.resolvePending();
      });
    } else {
      await enterXr(page);
    }
    await expectShow(page, {
      mode: 'xr', phase: 'running', audioState: 'retry-needed', audioRetryNeeded: true, orientationFadeComplete: true,
    });
    expect((await readShow(page)).xr.audience.buttons).toContain('retry-audio');
    await tapXrControl(page, 'retry-audio');
    await expectShow(page, {
      mode: 'xr', phase: 'running', audioState: 'playing', audioRetryNeeded: false,
      xr: { active: true, entries: 1, exits: 0 },
    });
    await expect.poll(async () => (await readShow(page)).timeSeconds, pollOptions).toBeGreaterThan(0.25);
    expect((await readShow(page)).xr.audience.buttons).not.toContain('retry-audio');
    await tapXrControl(page, 'exit');
    await expectShow(page, { phase: 'ready', mode: 'landing' });
    expect(errors).toEqual([]);
  });
}

test('XR2 ends a late chooser session after WebGL context loss while keeping output interlocked @safety', async ({ page }) => {
  await installFakeWebXr(page);
  await page.goto(showUrl);
  await expect(immersiveButton(page)).toBeEnabled();
  await page.evaluate(() => window.__fakeWebXr.deferNext());
  await immersiveButton(page).click();
  await expectShow(page, { phase: 'entering', physicalOutputInterlocked: true, xr: { active: false } });
  await page.evaluate(() => {
    const canvas = document.querySelector('.xr-viewport canvas');
    const extension = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
    window.restoreXr2Context = () => extension.restoreContext();
    return new Promise(resolve => {
      canvas.addEventListener('webglcontextlost', resolve, { once: true });
      extension.loseContext();
    });
  });
  await page.evaluate(() => {
    window.__fakeWebXr.deferEndNext();
    window.__fakeWebXr.resolvePending();
  });
  await expect.poll(() => page.evaluate(() => window.__fakeWebXr.snapshot().pendingEnds), pollOptions).toBe(1);
  await expectShow(page, { physicalOutputInterlocked: true, xr: { active: false, entries: 0 } });
  await page.evaluate(() => {
    window.__fakeWebXr.resolvePendingEnd();
    window.restoreXr2Context();
  });
  await expectShow(page, { phase: 'ready', mode: 'landing', physicalOutputInterlocked: true });
  expect(await page.evaluate(() => window.__fakeWebXr.snapshot().active)).toBe(false);
  await expectShow(page, { xr: { loopOwner: 'window-requestAnimationFrame' } });
});

test('XR2 gives OLED display glasses and a 375 × 667 browser the cinema HUD and host controls @safety', async ({ page }) => {
  await installFakeWebXr(page, { supported: false });
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(showUrl);
  const button = page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true });
  await expect(page.getByText('Ready to watch on this screen')).toBeVisible({ timeout: 15_000 });
  await expect(immersiveButton(page)).toHaveCount(0);
  const overflow = () => page.evaluate(() => {
    const root = document.documentElement;
    const hud = document.querySelector('.xr-hud');
    return Math.max(root.scrollWidth - root.clientWidth, hud ? hud.scrollWidth - hud.clientWidth : 0);
  });
  expect(await overflow()).toBe(0);
  await button.click();
  await expectShow(page, {
    mode: 'cinema', phase: 'running', orientationFadeComplete: true, inputTier: 'host', audioState: 'playing',
    safetyLimiterLocked: true, physicalOutputInterlocked: true,
  });
  expect(await page.evaluate(() => document.fullscreenElement?.matches('main.xr-show'))).toBe(true);
  const hud = page.getByRole('region', { name: 'Show controls' });
  await expect(hud.getByText('SAFETY LIMIT ≤3/s ACTIVE')).toBeVisible();
  await expect(hud.getByRole('button', { name: /limit|override/i })).toHaveCount(0);
  expect(await overflow()).toBe(0);
  for (const [key, viewpoint] of [['1', 'front-row'], ['2', 'foh'], ['3', 'on-stage'], ['4', 'balcony'], ['5', 'crowd']]) {
    await page.keyboard.press(key);
    await expectShow(page, { viewpoint });
    // Wait out the brief fade-in before starting the next manual snap.
    await expect(page.locator('.xr-fade')).toHaveCSS('opacity', '0');
  }
  await hud.getByRole('button', { name: 'FRONT ROW', exact: true }).click();
  await expectShow(page, { viewpoint: 'front-row' });
  await page.keyboard.press('Space');
  await expectShow(page, { audioState: 'paused' });
  await page.keyboard.press('n');
  await expectShow(page, { sectionLabel: 'Rising', sectionIndex: 1, viewpoint: 'front-row', audioState: 'paused' });
  await page.keyboard.press('Space');
  await expectShow(page, { sectionIndex: 1, audioState: 'playing' });
  await page.keyboard.press('m');
  await expectShow(page, { muted: true });
  await hud.getByRole('button', { name: 'HIDE HUD', exact: true }).click();
  await expectShow(page, { hudOpen: false });
  await page.getByRole('button', { name: 'SHOW HUD', exact: true }).click();
  await expectShow(page, { hudOpen: true });
  await page.evaluate(() => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false }));
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => [{ mapping: 'standard', connected: true, buttons }],
      configurable: true,
    });
    buttons[1].pressed = true;
  });
  await expectShow(page, { hudOpen: false });
  await page.keyboard.press('Escape');
  await expect(button).toBeEnabled();
  await expectShow(page, { phase: 'ready', mode: 'landing', audioState: 'ready', physicalOutputInterlocked: true });
  expect(await page.evaluate(() => window.__fakeWebXr.snapshot().requests)).toEqual([]);
  expect(errors).toEqual([]);
});

test('XR2 still starts with the library crowd when the posed crowd chunk is unavailable', async ({ page }) => {
  await installFakeWebXr(page);
  await page.route(/\/concertCrowdArchetypes(?:-[^/]+)?\.(?:js|ts)$/, route => route.abort());
  const requested = page.waitForRequest(/\/concertCrowdArchetypes(?:-[^/]+)?\.(?:js|ts)$/);
  await page.goto(showUrl);
  await requested;
  await expectShow(page, { ready: true, xrAdmission: { entryAllowed: true }, physicalOutputInterlocked: true });
  await enterXr(page);
  const { xr } = await readShow(page);
  // The library crowd is the heavier one: about 292,000 here, against 280,000 with the posed crowd.
  expect(xr.maxEyeTriangles).toBeGreaterThan(286_000);
  expect(xr.maxEyeTriangles).toBeLessThanOrEqual(420_000);
  expect(xr.maxEyeCalls).toBeLessThanOrEqual(165);
});

test('XR2 keeps the library crowd within budget when the posed crowd arrives after startup', async ({ page }) => {
  await installFakeWebXr(page);
  const crowdChunk = /\/concertCrowdArchetypes(?:-[^/]+)?\.(?:js|ts)$/;
  let releaseCrowd;
  const held = new Promise(resolve => { releaseCrowd = resolve; });
  await page.route(crowdChunk, async route => {
    await held;
    await route.continue();
  });
  const requested = page.waitForRequest(crowdChunk);
  try {
    await page.goto(showUrl, { waitUntil: 'domcontentloaded' });
    await requested;
    await expectShow(page, { ready: true, xrAdmission: { entryAllowed: true }, physicalOutputInterlocked: true });
    const lateResponse = page.waitForResponse(crowdChunk);
    releaseCrowd();
    expect((await lateResponse).ok()).toBe(true);
    await enterXr(page);
    const { xr } = await readShow(page);
    expect(xr.maxEyeTriangles).toBeGreaterThan(286_000);
    expect(xr.maxEyeTriangles).toBeLessThanOrEqual(420_000);
    expect(xr.maxEyeCalls).toBeLessThanOrEqual(165);
  } finally {
    releaseCrowd();
  }
});

test('LDI splash Launch One-Tap XR Show opens the dedicated entry at mobile width', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/?ldi');
  const splash = page.getByRole('dialog', { name: 'STAGEFORGE 3D', exact: true });
  await expect(splash.getByText('LDI HEADLINER · LIVE NOW', { exact: true })).toBeVisible({ timeout: 15_000 });
  const launch = splash.getByRole('link', { name: 'Launch One-Tap XR Show', exact: true });
  await expect(launch).toHaveAttribute('href', /(?:^|\/)xr-show\.html\?show=signal-tower$/);
  expect(await splash.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await launch.focus();
  await expect(launch).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/xr-show\.html\?show=signal-tower$/);
  await expect(page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true })).toBeEnabled({ timeout: 15_000 });
  expect(await page.evaluate(() => window.stageforgeXrShowProbe)).toBeUndefined();
});
