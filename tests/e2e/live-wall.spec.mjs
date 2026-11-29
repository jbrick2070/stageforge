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

async function openWallControls(page) {
  await page.addInitScript(installFeeds);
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
