import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

// Sprint 108: the headset opens on the show, with the menu closed.
const url = '/xr-show.html?probe&no-sw&concert=detroit&act=1';
const poll = { timeout: 15_000 };
const OLD_FULL_MENU_IDS = [
  'seat:front-row', 'seat:foh', 'seat:on-stage', 'seat:balcony', 'seat:crowd', 'snap:left', 'reset', 'snap:right', 'vignette',
  'eye:seated', 'eye:standing', 'spatial-audio', 'prev-section', 'play-pause', 'next-section', 'restart', 'mute',
  'prev-look', 'next-look', 'seek:-15', 'seek:+15', 'crowd-dance', 'prev-act',
  'act:1', 'act:2', 'act:3', 'act:4', 'act:5', 'act:6', 'act:7', 'next-act', 'hide-hud', 'exit',
];

const read = page => page.evaluate(() => window.stageforgeXrShowProbe?.read());
const audience = async page => (await read(page)).xr.audience;
const expectAudience = (page, state) => expect.poll(() => audience(page), poll).toMatchObject(state);

async function open(page, { blockSound = false } = {}) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await installFakeWebXr(page);
  if (blockSound) {
    await page.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play;
      let blocked = true;
      HTMLMediaElement.prototype.play = function (...args) {
        if (blocked) {
          blocked = false;
          return Promise.reject(new DOMException('Audio activation denied by test', 'NotAllowedError'));
        }
        return Reflect.apply(play, this, args);
      };
    });
  }
  await page.goto(url);
  await page.getByRole('button', { name: 'Enter XR Show', exact: true }).click();
  await expect.poll(() => read(page), poll).toMatchObject({
    mode: 'xr', phase: 'running', orientationFadeComplete: true, xr: { audience: { inputEnabled: true } },
  });
  return errors;
}

async function frames(page, count = 4) {
  const start = (await read(page)).xr.frames;
  await expect.poll(async () => (await read(page)).xr.frames, poll).toBeGreaterThanOrEqual(start + count);
}

const tap = async (page, id) => {
  await frames(page, 2);
  await page.evaluate(control => window.stageforgeXrShowProbe.transientPointer(control, 'transient-pointer'), id);
};

// A trigger pull with the first controller. Its ray points straight ahead, away from every button.
async function pullTrigger(page) {
  await frames(page, 2);
  await page.evaluate(() => {
    window.__fakeWebXr.dispatchInput('selectstart');
    window.__fakeWebXr.dispatchInput('select');
    window.__fakeWebXr.dispatchInput('selectend');
  });
}

async function openQuick(page) {
  await pullTrigger(page);
  await expectAudience(page, { menuPage: 'quick' });
}

test('on arrival the menu is closed, a short hint shows once, then nothing of the menu is drawn', async ({ page }) => {
  const errors = await open(page);
  const first = await read(page);
  expect(first.hudOpen).toBe(false);
  expect(first.xr.audience).toMatchObject({ menuPage: 'closed', buttons: [], hintVisible: true, menuVisible: true });
  // The hint goes after 8 seconds and the plane is hidden, so it costs no draw call and no buttons are left.
  await expectAudience(page, { menuPage: 'closed', hintVisible: false, menuVisible: false, buttons: [] });
  await frames(page, 8);
  expect(await audience(page)).toMatchObject({ menuPage: 'closed', menuVisible: false, buttons: [] });
  expect(errors).toEqual([]);
});

test('looking down shows a small MENU button, looking up takes it away, looking at it opens the quick menu', async ({ page }) => {
  const errors = await open(page);
  await expectAudience(page, { menuPage: 'closed', lookDown: false });
  await page.evaluate(() => window.__fakeWebXr.setHeadPitch(10));
  await frames(page, 6);
  expect(await audience(page)).toMatchObject({ lookDown: false, buttons: [] });
  await page.evaluate(() => window.__fakeWebXr.setHeadPitch(20));
  await expectAudience(page, { lookDown: true, buttons: ['show-hud'], menuVisible: true });
  // It stays until the wearer looks up past 8 degrees.
  await page.evaluate(() => window.__fakeWebXr.setHeadPitch(10));
  await frames(page, 6);
  expect(await audience(page)).toMatchObject({ lookDown: true, buttons: ['show-hud'] });
  await page.evaluate(() => window.__fakeWebXr.setHeadPitch(6));
  await expectAudience(page, { lookDown: false, buttons: [] });
  await page.evaluate(() => window.__fakeWebXr.setHeadPitch(20));
  await expectAudience(page, { lookDown: true });
  const { rect, canvasHeight } = await audience(page).then(a => ({ rect: a.menuRects[0], canvasHeight: a.canvasHeight }));
  expect(rect.id).toBe('show-hud');
  expect(rect.y + rect.height).toBeLessThan(canvasHeight);
  // One second and a fifth of looking at it opens the quick menu.
  await page.evaluate(() => {
    const show = window.stageforgeXrShowProbe;
    const start = Math.floor(performance.now());
    show.gaze(null, start);
    show.gaze('show-hud', start);
    show.gaze('show-hud', start + 1199);
    show.gaze('show-hud', start + 1200);
  });
  await expectAudience(page, { menuPage: 'quick' });
  expect(errors).toEqual([]);
});

test('a trigger pull in empty space opens the quick menu, and the buttons on it work', async ({ page }) => {
  const errors = await open(page);
  await openQuick(page);
  const quick = await audience(page);
  expect(quick.buttons).toEqual(['next-act', 'seat:next', 'play-pause', 'mute', 'menu:more', 'hide-hud', 'exit']);
  expect((await read(page)).hudOpen).toBe(true);
  // Four big buttons, at least 110 pixels high with at least 12 pixels between them.
  const big = quick.menuRects.slice(0, 4);
  for (const rect of big) expect(rect.height).toBeGreaterThanOrEqual(110);
  expect(big[2].y - (big[0].y + big[0].height)).toBeGreaterThanOrEqual(12);
  expect(big[1].x - (big[0].x + big[0].width)).toBeGreaterThanOrEqual(12);
  for (const rect of quick.menuRects) {
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(quick.canvasWidth);
    expect(rect.y + rect.height).toBeLessThanOrEqual(quick.canvasHeight);
  }
  // A pull that misses the panel while it is open does nothing. Aim well above the panel and pull.
  await page.evaluate(() => window.__fakeWebXr.aimControllerAtMenu(window.stageforgeXrShowProbe.read().xr.audience.menuPose, 512, 10));
  await frames(page, 3);
  await pullTrigger(page);
  await frames(page, 4);
  expect(await audience(page)).toMatchObject({ menuPage: 'quick', inputEnabled: true });
  expect((await read(page)).muted).toBe(false);

  // Seat: the next free seat in order. It stays open afterwards.
  await tap(page, 'seat:next');
  await expect.poll(async () => (await read(page)).viewpoint, poll).toBe('on-stage');
  await expectAudience(page, { menuPage: 'quick', blink: null, inputEnabled: true });
  // Play and pause.
  await tap(page, 'play-pause');
  await expect.poll(async () => (await read(page)).audioState, poll).toBe('paused');
  await tap(page, 'play-pause');
  await expect.poll(async () => (await read(page)).audioState, poll).toBe('playing');
  // Sound off and on.
  await tap(page, 'mute');
  await expect.poll(async () => (await read(page)).muted, poll).toBe(true);
  await tap(page, 'mute');
  await expect.poll(async () => (await read(page)).muted, poll).toBe(false);
  // MORE shows today's menu with every old button, plus BACK.
  await tap(page, 'menu:more');
  await expectAudience(page, { menuPage: 'full' });
  const full = await audience(page);
  expect(full.buttons).toEqual(expect.arrayContaining([...OLD_FULL_MENU_IDS, 'menu:back']));
  // BACK goes to the quick menu, CLOSE closes it, a pull in empty space opens it again.
  await tap(page, 'menu:back');
  await expectAudience(page, { menuPage: 'quick' });
  await tap(page, 'hide-hud');
  await expectAudience(page, { menuPage: 'closed', buttons: [], menuVisible: false });
  expect((await read(page)).hudOpen).toBe(false);
  await openQuick(page);
  // HIDE HUD closes the full menu too.
  await tap(page, 'menu:more');
  await tap(page, 'hide-hud');
  await expectAudience(page, { menuPage: 'closed' });
  await openQuick(page);
  await tap(page, 'exit');
  await expect.poll(() => read(page), poll).toMatchObject({ phase: 'ready', mode: 'landing' });
  expect(errors).toEqual([]);
});

test('Next act closes the menu and the next act follows', async ({ page }) => {
  const errors = await open(page);
  await openQuick(page);
  await tap(page, 'next-act');
  await expectAudience(page, { menuPage: 'closed' });
  await expect.poll(async () => (await read(page)).actIndex, { timeout: 30_000 }).toBe(1);
  await expect.poll(async () => (await audience(page)).intermission, { timeout: 30_000 }).toBeNull();
  expect(errors).toEqual([]);
});

test('TAP FOR SOUND stays within reach with the menu closed, and again in the quick menu', async ({ page }) => {
  const errors = await open(page, { blockSound: true });
  await expect.poll(() => read(page), poll).toMatchObject({ audioRetryNeeded: true });
  await expectAudience(page, { menuPage: 'closed', buttons: ['retry-audio'], menuVisible: true });
  await openQuick(page);
  expect((await audience(page)).buttons).toEqual(['next-act', 'seat:next', 'play-pause', 'retry-audio', 'menu:more', 'hide-hud', 'exit']);
  await tap(page, 'hide-hud');
  await expectAudience(page, { menuPage: 'closed', buttons: ['retry-audio'] });
  await tap(page, 'retry-audio');
  await expect.poll(() => read(page), poll).toMatchObject({ audioState: 'playing', audioRetryNeeded: false });
  await expectAudience(page, { menuPage: 'closed', buttons: [] });
  expect(errors).toEqual([]);
});

test('the thumbstick turns the view 30 degrees once per push, A opens and closes the menu, B pauses', async ({ page }) => {
  const errors = await open(page);
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0));
  await frames(page, 3);
  const yaw = async () => (await audience(page)).yawOffsetDeg;
  expect(await yaw()).toBe(0);
  // One long push to the right turns once.
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0.9, 0] }));
  await expect.poll(yaw, poll).toBe(30);
  await expectAudience(page, { blink: null, inputEnabled: true });
  await frames(page, 12);
  expect(await yaw()).toBe(30);
  // Easing off to 0.5 is not enough to arm it again.
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0.5, 0] }));
  await frames(page, 4);
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0.9, 0] }));
  await frames(page, 12);
  expect(await yaw()).toBe(30);
  // Back to the middle, then left.
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0.1, 0] }));
  await frames(page, 4);
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, -0.9, 0] }));
  await expect.poll(yaw, poll).toBe(0);
  await expectAudience(page, { blink: null, inputEnabled: true });
  // Forward and back do nothing for now.
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0, -1] }));
  await frames(page, 8);
  expect(await yaw()).toBe(0);
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0));
  await frames(page, 3);

  // A opens the quick menu, A again closes it.
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { pressed: [4] }));
  await expectAudience(page, { menuPage: 'quick' });
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0));
  await frames(page, 4);
  expect((await audience(page)).menuPage).toBe('quick');
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { pressed: [4] }));
  await expectAudience(page, { menuPage: 'closed' });
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0));
  // A also closes the full menu.
  await openQuick(page);
  await tap(page, 'menu:more');
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { pressed: [4] }));
  await expectAudience(page, { menuPage: 'closed' });
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0));
  await frames(page, 3);
  // B pauses.
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { pressed: [5] }));
  await expect.poll(async () => (await read(page)).audioState, poll).toBe('paused');
  expect(errors).toEqual([]);
});

test('the thumbstick turns 30 degrees from where the wearer is looking, even after turning their head', async ({ page }) => {
  const errors = await open(page);
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0));
  await frames(page, 3);
  // Returns resolved viewer yaw in degrees relative to -Z, positive to the right.
  const viewerYawDeg = () => page.evaluate(() => {
    const [x, y, z, w] = window.stageforgeXrShowProbe.read().xr.camera.quaternion;
    const fx = -2 * (x * z + w * y);
    const fz = -(1 - 2 * (x * x + y * y));
    return Math.round(Math.atan2(fx, -fz) * 180 / Math.PI);
  });
  const baseYaw = await viewerYawDeg();
  const delta = (a, b) => ((((a - b) % 360) + 540) % 360) - 180;

  // Turn head 90 deg left, then push stick left: must turn 30 deg further left (-120 deg), not 60 deg right.
  await page.evaluate(() => window.__fakeWebXr.setHeadYaw(-90));
  await expect.poll(async () => Math.abs(delta(await viewerYawDeg(), baseYaw - 90)), poll).toBeLessThanOrEqual(2);
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, -0.9, 0] }));
  await expectAudience(page, { blink: null, inputEnabled: true });
  await expect.poll(async () => Math.abs(delta(await viewerYawDeg(), baseYaw - 120)), poll).toBeLessThanOrEqual(2);

  // Release stick, then push stick right: must turn 30 deg right back to -90 deg.
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0));
  await frames(page, 4);
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0.9, 0] }));
  await expectAudience(page, { blink: null, inputEnabled: true });
  await expect.poll(async () => Math.abs(delta(await viewerYawDeg(), baseYaw - 90)), poll).toBeLessThanOrEqual(2);

  // Reset to center, turn head 60 deg right, push stick right: must turn 30 deg further right (+90 deg), not left.
  await page.evaluate(() => { window.__fakeWebXr.setGamepad(0); window.__fakeWebXr.setHeadYaw(0); });
  await tap(page, 'reset');
  await expectAudience(page, { blink: null, inputEnabled: true });
  await page.evaluate(() => window.__fakeWebXr.setHeadYaw(60));
  await expect.poll(async () => Math.abs(delta(await viewerYawDeg(), baseYaw + 60)), poll).toBeLessThanOrEqual(2);
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { axes: [0, 0, 0.9, 0] }));
  await expectAudience(page, { blink: null, inputEnabled: true });
  await expect.poll(async () => Math.abs(delta(await viewerYawDeg(), baseYaw + 90)), poll).toBeLessThanOrEqual(2);
  expect(errors).toEqual([]);
});

test('a controller with a motor buzzes softly on aim and harder on a press, and a broken motor is ignored', async ({ page }) => {
  const errors = await open(page);
  await openQuick(page);
  await page.evaluate(() => window.__fakeWebXr.setGamepad(0, { rejectPulse: true }));
  await frames(page, 3);
  await page.evaluate(() => window.__fakeWebXr.clearPulses());
  const aimAt = id => page.evaluate(buttonId => {
    const { menuRects, menuPose, menuWidth, menuHeight, canvasWidth, canvasHeight } = window.stageforgeXrShowProbe.read().xr.audience;
    const rect = menuRects.find(item => item.id === buttonId);
    const x = ((rect.x + rect.width / 2) / canvasWidth - 0.5) * menuWidth;
    const y = (0.5 - (rect.y + rect.height / 2) / canvasHeight) * menuHeight;
    window.__fakeWebXr.aimControllerAtMenu(menuPose, (0.5 + x / 1.25) * 1024, (0.5 - y / 1.25) * 1024);
  }, id);
  await aimAt('play-pause');
  await expect.poll(() => page.evaluate(() => window.__fakeWebXr.pulses()), poll).toEqual([{ index: 0, value: 0.12, duration: 12 }]);
  await frames(page, 6);
  expect(await page.evaluate(() => window.__fakeWebXr.pulses())).toHaveLength(1);
  await page.evaluate(() => {
    window.__fakeWebXr.dispatchInput('selectstart');
    window.__fakeWebXr.dispatchInput('select');
    window.__fakeWebXr.dispatchInput('selectend');
  });
  await expect.poll(() => page.evaluate(() => window.__fakeWebXr.pulses()), poll)
    .toEqual([{ index: 0, value: 0.12, duration: 12 }, { index: 0, value: 0.25, duration: 18 }]);
  await expect.poll(async () => (await read(page)).audioState, poll).toBe('paused');
  expect(errors).toEqual([]);
});
