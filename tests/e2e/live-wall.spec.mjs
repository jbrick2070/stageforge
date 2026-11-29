import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Stand-ins for a shared window and a camera: a canvas that keeps repainting, so the stream carries moving frames.
function installFeeds() {
  const feed = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 36;
    const context = canvas.getContext('2d');
    let frame = 0;
    const paint = () => { context.fillStyle = frame++ % 2 ? '#ff00ff' : '#00ffff'; context.fillRect(0, 0, 64, 36); };
    paint();
    const timer = setInterval(paint, 50);
    const stream = canvas.captureStream(20);
    stream.getVideoTracks()[0].addEventListener('ended', () => clearInterval(timer));
    return stream;
  };
  window.liveTest = { asked: [], streams: [], refuse: false };
  const open = kind => async options => {
    window.liveTest.asked.push([kind, options]);
    if (window.liveTest.refuse) throw new DOMException('Permission denied', 'NotAllowedError');
    const stream = feed();
    window.liveTest.streams.push(stream);
    return stream;
  };
  navigator.mediaDevices.getDisplayMedia = open('window');
  navigator.mediaDevices.getUserMedia = open('camera');
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const screen = page => page.evaluate(() => window.stageforgeProbe.primaryScreen());
const lastTrack = page => page.evaluate(() => window.liveTest.streams.at(-1).getVideoTracks()[0].readyState);

// A laptop with a webcam and OBS running. As in a real browser, the cameras have no names until one has been
// allowed, asking for "any camera" opens the first, and each opened track says which camera it is.
function installCameras() {
  const cameras = [['cam-1', 'Integrated Webcam'], ['obs-1', 'OBS Virtual Camera']];
  const open = navigator.mediaDevices.getUserMedia;
  window.liveTest.allowed = false;
  window.liveTest.tracks = [];
  navigator.mediaDevices.enumerateDevices = async () => cameras.map(([deviceId, label]) => ({
    kind: 'videoinput', deviceId: window.liveTest.allowed ? deviceId : '', label: window.liveTest.allowed ? label : '',
  }));
  navigator.mediaDevices.getUserMedia = async options => {
    const stream = await open(options);
    window.liveTest.allowed = true;
    const deviceId = options.video === true ? cameras[0][0] : options.video.deviceId.exact;
    const track = stream.getVideoTracks()[0];
    track.getSettings = () => ({ deviceId });
    window.liveTest.tracks.push(track);
    return stream;
  };
}

async function openWallControls(page, ...more) {
  for (const script of [installFeeds, ...more]) await page.addInitScript(script);
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => !!window.stageforgeProbe), { timeout: 45_000 }).toBe(true);
  await button(page, 'Motors & FX').click();
}

test('a shared window goes onto the LED wall as a live picture, is never saved, and comes off cleanly', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page);
  await button(page, 'Live window').click();
  // The lasting signs that the feed is up: the one button to stop it, and the wall's media named as live.
  await expect(button(page, 'Stop live video')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Live video', { exact: true })).toBeVisible();
  // Only the picture is asked for: a shared window never brings its sound along.
  expect(await page.evaluate(() => window.liveTest.asked)).toEqual([['window', { video: true, audio: false }]]);
  // The wall is playing the feed: its clock runs, with no file behind it and nothing to pause or seek.
  await expect.poll(async () => (await screen(page)).playing, { timeout: 15_000 }).toBe(true);
  const before = (await screen(page)).offsetSeconds;
  await expect.poll(async () => (await screen(page)).offsetSeconds, { timeout: 20_000 }).toBeGreaterThan(before + 0.2);
  await expect(page.getByRole('button', { name: /Play video|Pause video/ })).toHaveCount(0);
  await expect(page.getByText('Store cues at current video position')).toHaveCount(0);

  // A show saved while the feed is up carries no trace of it.
  await button(page, 'Show files').click();
  const files = page.getByRole('dialog', { name: 'Show files', exact: true });
  const download = page.waitForEvent('download');
  await button(files, 'Save show JSON').click();
  const saved = await readFile(await (await download).path(), 'utf8');
  expect(saved).not.toContain('stageforge-live');
  expect(JSON.parse(saved).look.led.customMediaUrl).toBeNull();
  await page.keyboard.press('Escape');
  await expect(files).toBeHidden();

  await button(page, 'Stop live video').click();
  await expect(button(page, 'Live window')).toBeVisible();
  expect(await lastTrack(page)).toBe('ended');
  expect(await screen(page)).toEqual({ playing: false, offsetSeconds: 0 });
});

test('a camera feed ends when the browser ends it, when other media goes on the wall, and a refusal changes nothing', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page);
  // Refused in the browser's own dialog: the wall stays as it was.
  await page.evaluate(() => { window.liveTest.refuse = true; });
  await button(page, 'Live window').click();
  await expect(page.getByText('Nothing was shared, so the wall is unchanged.')).toBeVisible();
  await expect(button(page, 'Stop live video')).toHaveCount(0);
  await page.evaluate(() => { window.liveTest.refuse = false; });

  await button(page, 'Live camera').click();
  await expect(button(page, 'Stop live video')).toBeVisible();
  expect((await page.evaluate(() => window.liveTest.asked)).at(-1)).toEqual(['camera', { video: true }]);
  await expect.poll(async () => (await screen(page)).playing).toBe(true);
  // Ended from outside: the browser's sharing bar, or a camera unplugged.
  await page.evaluate(() => {
    const track = window.liveTest.streams.at(-1).getVideoTracks()[0];
    track.stop();
    track.dispatchEvent(new Event('ended'));
  });
  await expect(button(page, 'Live camera')).toBeVisible();
  expect((await screen(page)).playing).toBe(false);

  // Loading a picture onto the wall takes the feed's place and stops the capture.
  await button(page, 'Live window').click();
  await expect(button(page, 'Stop live video')).toBeVisible();
  const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.getByLabel('Load screen media').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: dot });
  await expect(button(page, 'Stop live video')).toHaveCount(0);
  expect(await lastTrack(page)).toBe('ended');
});

test('Live camera names every camera once one is allowed, switches the wall to the one picked and remembers it', async ({ page }) => {
  test.setTimeout(150_000);
  await openWallControls(page, installCameras);
  const picker = page.getByLabel('Camera for the LED wall');
  const asked = () => page.evaluate(() => window.liveTest.asked.map(([, options]) => options));
  const tracks = () => page.evaluate(() => window.liveTest.streams.map(stream => stream.getVideoTracks()[0].readyState));
  const obs = { video: { deviceId: { exact: 'obs-1' } } };
  // Nothing has been allowed yet, so the browser names no cameras and there is nothing to pick from.
  await expect(picker).toHaveCount(0);

  await button(page, 'Live camera').click();
  await expect(button(page, 'Stop live video')).toBeVisible({ timeout: 15_000 });
  expect(await asked()).toEqual([{ video: true }]);
  // Now every camera is listed by name, and the one that opened is shown as the choice.
  await expect(picker).toHaveValue('cam-1');
  expect(await picker.locator('option').allTextContents()).toEqual(['Camera…', 'Integrated Webcam', 'OBS Virtual Camera']);

  // Picking another while a camera is up switches the wall to it and lets the first one go.
  await picker.selectOption({ label: 'OBS Virtual Camera' });
  await expect.poll(asked, { timeout: 15_000 }).toEqual([{ video: true }, obs]);
  await expect.poll(tracks, { timeout: 15_000 }).toEqual(['ended', 'live']);
  await expect(picker).toHaveValue('obs-1');
  await expect(button(page, 'Stop live video')).toBeVisible();
  await expect.poll(async () => (await screen(page)).playing, { timeout: 15_000 }).toBe(true);

  // With the camera off the list stays. Choosing from it opens nothing; Live camera then opens the one chosen.
  await button(page, 'Stop live video').click();
  await expect(button(page, 'Live camera')).toBeVisible();
  await expect(picker).toHaveValue('obs-1');
  await picker.selectOption({ label: 'Integrated Webcam' });
  await picker.selectOption({ label: 'OBS Virtual Camera' });
  expect(await asked()).toHaveLength(2);
  await button(page, 'Live camera').click();
  await expect(button(page, 'Stop live video')).toBeVisible({ timeout: 15_000 });
  expect(await asked()).toEqual([{ video: true }, obs, obs]);
  await button(page, 'Stop live video').click();
  await expect(button(page, 'Live camera')).toBeVisible();

  // The device remembers the camera by name. On the next visit the browser names no cameras until one is
  // open, so the remembered one is found then and swapped in for the one that opened first.
  expect(await page.evaluate(() => localStorage.getItem('stageforge.liveWall.camera.v1'))).toBe('OBS Virtual Camera');
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!window.stageforgeProbe), { timeout: 45_000 }).toBe(true);
  await button(page, 'Motors & FX').click();
  await expect(picker).toHaveCount(0);
  await button(page, 'Live camera').click();
  await expect(button(page, 'Stop live video')).toBeVisible({ timeout: 15_000 });
  await expect.poll(asked, { timeout: 15_000 }).toEqual([{ video: true }, obs]);
  expect(await tracks()).toEqual(['ended', 'live']);
  await expect(picker).toHaveValue('obs-1');
});
