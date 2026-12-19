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
    const stream = canvas.captureStream(0);
    const track = stream.getVideoTracks()[0];
    const paint = () => {
      track.requestFrame();
      context.fillStyle = window.liveTest.color ?? (frame++ % 2 ? '#ff00ff' : '#00ffff');
      context.fillRect(0, 0, 64, 36);
      if (window.liveTest.color) {
        // Keep frame delivery moving even when the sampled picture is a solid colour.
        context.fillStyle = frame++ % 2 ? '#000000' : '#ffffff';
        context.fillRect(0, 0, 1, 1);
      }
    };
    paint();
    const timer = setInterval(paint, 50);
    const stop = track.stop.bind(track);
    track.stop = () => { clearInterval(timer); stop(); };
    track.addEventListener('ended', () => clearInterval(timer));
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

const production = process.env.PW_PRODUCTION === '1';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const screen = page => page.evaluate(() => window.stageforgeProbe.liveScreen());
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
  await page.addInitScript({ content: [installFeeds, ...more].map(script => `(${script})();`).join('\n') });
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => !!window.stageforgeProbe), { timeout: 45_000 }).toBe(true);
  await button(page, 'Motors & FX').click();
}

test('leaving Detroit Concert releases its shared window before restoring the editor wall', async ({ page }) => {
  await openWallControls(page);
  await page.evaluate(() => window.stageforgeProbe.startConcertAct(2));
  await expect(page.getByTestId('studio-concert-bar')).toBeVisible();
  await button(page, 'Live window').click();
  await expect(button(page, 'Stop live video')).toBeVisible();
  expect(await lastTrack(page)).toBe('live');
  await button(page, 'Shows and demos').click();
  await page.getByTestId('shows-exit-detroit').click();
  await expect(page.getByTestId('studio-concert-bar')).toHaveCount(0);
  expect(await lastTrack(page)).toBe('ended');
  await expect(button(page, 'Live window')).toBeVisible();
});

test('a shared window goes onto the LED wall as a live picture, is never saved, and comes off cleanly @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page);
  const idle = await page.evaluate(() => window.stageforgeProbe.controlLoopHealth());
  expect(idle.standby).toBe(true);
  const ready = page.getByText('Signal Tower is ready.', { exact: false });
  await expect(ready).toBeVisible();
  await button(page, 'Live window').click();
  // The lasting signs that the feed is up: the one button to stop it, and the wall's media named as live.
  await expect(button(page, 'Stop live video')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Live video', { exact: true })).toBeVisible();
  await expect(ready).toBeHidden();
  // Only the picture is asked for: a shared window never brings its sound along.
  expect(await page.evaluate(() => window.liveTest.asked)).toEqual([['window', { video: true, audio: false }]]);
  // The wall is playing the feed: its clock runs, with no file behind it and nothing to pause or seek.
  await expect.poll(async () => (await screen(page)).playing, { timeout: 15_000 }).toBe(true);
  // Starting the feed from the idle desk also wakes the preview.
  const before = (await screen(page)).offsetSeconds;
  await expect.poll(async () => (await screen(page)).offsetSeconds, { timeout: 20_000 }).toBeGreaterThan(before + 0.2);
  expect(await page.evaluate(() => window.stageforgeProbe.redrawAndCapture().length)).toBeGreaterThan(0);
  if (!production) {
    const captured = await page.evaluate(async () => (await window.stageforgeProbe.captureAiFrame()).byteLength);
    expect(captured).toBeGreaterThan(0);
  }
  const output = await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    return { health: probe.controlLoopHealth(), network: probe.physicalDmxSnapshot(), serial: probe.serialDmxSnapshot?.() };
  });
  expect(output.health).toMatchObject({ standby: true, seq: idle.seq });
  expect([...output.network.u1, ...output.network.u2].every(byte => byte === 0)).toBe(true);
  if (!production) expect([...output.serial.u1, ...output.serial.u2].every(byte => byte === 0)).toBe(true);
  await expect(page.getByRole('button', { name: /Play video|Pause video/ })).toHaveCount(0);
  await expect(page.getByText('Store cues at current video position')).toHaveCount(0);

  // A show saved while the feed is up carries no trace of it.
  await button(page, 'Show files').click();
  const files = page.getByRole('dialog', { name: 'Show files', exact: true });
  const download = page.waitForEvent('download');
  await button(files, 'Save show JSON').click();
  const saved = await readFile(await (await download).path(), 'utf8');
  expect(saved).not.toContain('stageforge-live');
  expect(JSON.parse(saved).look.led).toMatchObject({ visualMode: 'tour_text', customMediaUrl: null, customMediaType: null });
  await page.keyboard.press('Escape');
  await expect(files).toBeHidden();

  await button(page, 'Stop live video').click();
  await expect(button(page, 'Live window')).toBeVisible();
  expect(await lastTrack(page)).toBe('ended');
  expect(await screen(page)).toEqual({ playing: false, offsetSeconds: 0 });
  const afterStop = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
    const probe = window.stageforgeProbe;
    resolve({ calls: probe.renderStats().calls, health: probe.controlLoopHealth() });
  }))));
  await expect(ready).toBeHidden();
  expect(afterStop.calls).toBeGreaterThan(0);
  expect(afterStop.health).toMatchObject({ standby: true, seq: idle.seq });
});

test('capture stops when either the stock or the last custom main wall goes away @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page);
  const drawer = page.getByRole('complementary', { name: 'Rig Builder' });
  const openBuilder = () => button(page, 'Rig builder').click();
  const closeBuilder = () => button(drawer, 'Close Rig Builder').click();
  const toggleStockWall = () => drawer.getByText('Main LED Wall', { exact: true }).click();
  const start = async () => {
    await button(page, 'Live window').click();
    await expect(button(page, 'Stop live video')).toHaveAttribute('aria-pressed', 'true');
  };
  const expectStopped = async () => {
    await closeBuilder();
    await expect(button(page, 'Live window')).toBeDisabled();
    expect(await lastTrack(page)).toBe('ended');
    expect(await screen(page)).toEqual({ playing: false, offsetSeconds: 0 });
  };

  await start();
  await openBuilder();
  await toggleStockWall();
  await expectStopped();

  await openBuilder();
  await toggleStockWall();
  await drawer.getByLabel('Stage screen', { exact: true }).selectOption('main-led');
  await drawer.getByLabel('Screen X (m)', { exact: true }).fill('1');
  await drawer.getByLabel('Screen X (m)', { exact: true }).press('Enter');
  await expect(button(drawer, 'Use rig placement')).toBeVisible();
  await closeBuilder();

  await start();
  await openBuilder();
  await toggleStockWall();
  expect(await lastTrack(page)).toBe('live');
  // Reopening the builder selects a secondary screen by default on Signal Tower.
  await drawer.getByLabel('Stage screen', { exact: true }).selectOption('main-led');
  await button(drawer, 'Use rig placement').click();
  await expectStopped();
});

for (const action of ['stop', 'end']) {
  test(`live video releases the texture when a feed is told to ${action} as playback commits @safety`, async ({ page }) => {
    test.setTimeout(120_000);
    await openWallControls(page);
    await page.evaluate(action => {
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        const track = this.srcObject?.getVideoTracks()[0];
        const playing = play.call(this);
        if (!track) return playing;
        window.liveTest.video = this;
        return {
          then(onPlaying, onFailure) {
            return playing.then(() => {
              onPlaying();
              // Run after the engine commits playback, before the caller resumes its await.
              queueMicrotask(() => {
                window.liveTest.committed = window.stageforgeProbe.liveScreen().playing;
                if (action === 'stop') {
                  [...document.querySelectorAll('button')].find(button => button.textContent === 'Stop live video').click();
                } else {
                  track.stop();
                  track.dispatchEvent(new Event('ended'));
                }
              });
            }, onFailure);
          },
        };
      };
    }, action);
    await button(page, 'Live window').click();
    await expect.poll(() => page.evaluate(() => window.liveTest.committed)).toBe(true);
    await expect(button(page, 'Stop live video')).toHaveCount(0);
    expect(await lastTrack(page)).toBe('ended');
    expect(await page.evaluate(() => window.liveTest.video.srcObject)).toBeNull();
    expect(await screen(page)).toEqual({ playing: false, offsetSeconds: 0 });
  });
}

test('a camera feed ends when the browser ends it, when other media goes on the wall, and a refusal changes nothing @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page);
  // Refused in the browser's own dialog: the wall stays as it was.
  await page.evaluate(() => { window.liveTest.refuse = true; });
  await button(page, 'Live window').click();
  await expect(page.getByText('Nothing was shared, so the wall is unchanged.')).toBeVisible();
  await expect(button(page, 'Stop live video')).toHaveCount(0);
  await page.evaluate(() => { window.liveTest.refuse = false; });

  await button(page, 'Live camera').click();
  await expect(button(page, 'Stop live video')).toHaveAttribute('aria-pressed', 'true');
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

test('Live camera names every camera once one is allowed, switches the wall to the one picked and remembers it @safety', async ({ page }) => {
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

test('Stop wins over a pending window and live playback errors release the feed @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page);
  await page.evaluate(() => {
    const capture = navigator.mediaDevices.getDisplayMedia;
    window.liveTest.pendingWindows = [];
    navigator.mediaDevices.getDisplayMedia = options => new Promise(resolve => {
      window.liveTest.pendingWindows.push(() => resolve(capture(options)));
    });
    const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject');
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
      ...descriptor,
      set(stream) {
        if (stream?.getVideoTracks().length) window.liveTest.video = this;
        descriptor.set.call(this, stream);
      },
    });
  });
  await button(page, 'Live window').click();
  await expect(button(page, 'Live window')).toBeDisabled();
  await expect(button(page, 'Live camera')).toBeDisabled();
  await expect.poll(() => page.evaluate(() => window.liveTest.pendingWindows.length)).toBe(1);
  await button(page, 'Stop live video').click();
  await expect(button(page, 'Stop live video')).toHaveCount(0);
  await button(page, 'Live window').click();
  await expect.poll(() => page.evaluate(() => window.liveTest.pendingWindows.length)).toBe(2);
  await page.evaluate(() => { window.liveTest.pendingWindows[0](); });
  await expect.poll(() => lastTrack(page)).toBe('ended');
  await expect(button(page, 'Live window')).toBeDisabled();
  expect((await screen(page)).playing).toBe(false);
  await page.evaluate(() => { window.liveTest.pendingWindows[1](); });
  await expect(button(page, 'Stop live video')).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
  await expect.poll(async () => (await screen(page)).playing).toBe(true);
  await page.evaluate(() => window.liveTest.video.dispatchEvent(new Event('error')));
  await expect(page.getByText('Live video stopped because the wall could not play the feed.')).toBeVisible();
  expect(await lastTrack(page)).toBe('ended');
  await expect(button(page, 'Stop live video')).toHaveCount(0);
});

test('a failed or canceled camera switch preserves the saved choice and releases every track @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page, installCameras);
  await button(page, 'Live camera').click();
  const picker = page.getByLabel('Camera for the LED wall');
  await expect(picker).toHaveValue('cam-1', { timeout: 15_000 });
  await page.evaluate(() => {
    const capture = navigator.mediaDevices.getUserMedia;
    navigator.mediaDevices.getUserMedia = async options => {
      if (window.liveTest.busy) throw new DOMException('Busy', 'NotReadableError');
      return new Promise(resolve => { window.liveTest.release = () => resolve(capture(options)); });
    };
    window.liveTest.busy = true;
  });
  await picker.selectOption('obs-1');
  await expect(page.getByText('The camera is busy or could not be read.')).toBeVisible();
  await expect(picker).toHaveValue('cam-1');
  expect(await lastTrack(page)).toBe('live');
  expect(await page.evaluate(() => localStorage.getItem('stageforge.liveWall.camera.v1'))).toBe('Integrated Webcam');
  await page.evaluate(() => { window.liveTest.busy = false; });
  await picker.selectOption('obs-1');
  await expect(picker).toBeDisabled();
  await expect.poll(() => page.evaluate(() => !!window.liveTest.release)).toBe(true);
  await button(page, 'Stop live video').click();
  await page.evaluate(() => { window.liveTest.release(); });
  await expect.poll(() => page.evaluate(() => window.liveTest.tracks.map(track => track.readyState))).toEqual(['ended', 'ended']);
  await expect(picker).toHaveValue('cam-1');
});

test('selecting a pattern and going through Pitch Viewer each stop the live feed @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page);
  await button(page, 'Live window').click();
  await expect.poll(async () => (await screen(page)).playing).toBe(true);
  await button(page, 'Mandala').click();
  expect(await lastTrack(page)).toBe('ended');
  await button(page, 'Live window').click();
  await expect.poll(async () => (await screen(page)).playing).toBe(true);
  await button(page, 'Show files').click();
  await page.getByLabel('Open show in viewer').setInputFiles('public/examples/amber-walk-on.stageforge.show.json');
  await expect(button(page, 'Exit viewer')).toBeVisible();
  expect(await lastTrack(page)).toBe('ended');
  await button(page, 'Exit viewer').click();
  await expect(button(page, 'Motors & FX')).toBeVisible();
  if (!(await button(page, 'Live window').isVisible())) await button(page, 'Motors & FX').click();
  await expect(button(page, 'Stop live video')).toHaveCount(0);
  await button(page, 'Show files').click();
  const download = page.waitForEvent('download');
  await button(page, 'Save show JSON').click();
  const saved = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(saved.look.led.visualMode).toBe('mandala');
});

test('APC40 wall pads and the strobe bars button stop the live feed @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page);
  await button(page, 'Show files').click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  await button(files, 'Open Deep House rehearsal').click();
  await expect(files).toBeHidden({ timeout: 30_000 });
  const apc = page.getByRole('complementary', { name: 'APC40 mkII Deep House performance' });
  if (!(await button(page, 'Live window').isVisible())) await button(page, 'Motors & FX').click();
  for (const pattern of ['Wall and movement Wall Mandala', 'Wall Strobe bars']) {
    await button(page, 'Live window').click();
    await expect(button(page, 'Stop live video')).toBeVisible();
    if (pattern === 'Wall Strobe bars') await apc.getByText('More controls', { exact: true }).click();
    await button(apc, pattern).click();
    await expect(button(apc, pattern)).toHaveAttribute('aria-pressed', 'true');
    expect(await lastTrack(page)).toBe('ended');
    await expect(button(page, 'Stop live video')).toHaveCount(0);
  }
});

test('opening a rig file stops the live feed @safety', async ({ page }) => {
  await openWallControls(page);
  await button(page, 'Live window').click();
  await expect(button(page, 'Stop live video')).toBeVisible();
  const rig = await page.evaluate(() => window.stageforgeProbe.rig());
  await button(page, 'Show files').click();
  await page.getByLabel('Open show file').setInputFiles({
    name: 'rig.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(rig)),
  });
  await expect(page.getByRole('dialog', { name: 'Show files' })).toBeHidden({ timeout: 30_000 });
  expect(await lastTrack(page)).toBe('ended');
  expect(await screen(page)).toEqual({ playing: false, offsetSeconds: 0 });
});

test('relinking a secondary clip preserves live video until the main wall clip is relinked @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(installFeeds);
  await page.goto('/?probe');
  await button(page, 'Show files').click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  const show = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
  show.media.screen = { target: 'main-led', kind: 'video', name: 'main-wall.mp4', playing: false };
  await files.getByLabel('Open show file').setInputFiles({
    name: 'relink.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(files).toBeHidden();
  await button(page, 'Motors & FX').click();
  await button(page, 'Live window').click();
  await expect(button(page, 'Stop live video')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Show files').click();
  const relink = files.getByLabel('Relink media files');
  const buffer = await readFile(new URL('../../public/examples/amber-clouds.mp4', import.meta.url));
  await relink.setInputFiles({ name: 'guest-surface.mp4', mimeType: 'video/mp4', buffer });
  await expect(files.getByRole('status')).toHaveText('Relinked 1 media reference.');
  expect(await lastTrack(page)).toBe('live');
  expect((await screen(page)).playing).toBe(true);
  await relink.setInputFiles({ name: 'main-wall.mp4', mimeType: 'video/mp4', buffer });
  await expect.poll(() => lastTrack(page)).toBe('ended');
  expect((await screen(page)).playing).toBe(false);
});

test('an uploaded video freezes under a live feed and resumes when the feed stops @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page);
  await page.getByLabel('Load screen media').setInputFiles('tests/fixtures/transport.webm');
  const fileScreen = () => page.evaluate(() => window.stageforgeProbe.primaryScreen());
  // The transport requests play before the decoder presents its first frame.
  await expect.poll(async () => (await fileScreen()).offsetSeconds, { timeout: 15_000 }).toBeGreaterThan(0);
  await button(page, 'Live window').click();
  await expect(button(page, 'Stop live video')).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
  const frozen = await fileScreen();
  expect(frozen.playing).toBe(false);
  const liveOffset = (await screen(page)).offsetSeconds;
  await expect.poll(async () => (await screen(page)).offsetSeconds).toBeGreaterThan(liveOffset + 0.2);
  expect(await fileScreen()).toEqual(frozen);
  if (!production) {
    expect(await page.evaluate(() => window.stageforgeProbe.captureAiSnapshot().screen)).toMatchObject({
      playing: true, offsetSeconds: frozen.offsetSeconds,
    });
  }

  await button(page, 'Stop live video').click();
  await expect(button(page, 'Pause video')).toBeVisible();
  await expect.poll(async () => (await fileScreen()).offsetSeconds).not.toBe(frozen.offsetSeconds);
});

test('the live overlay leaves a paused video and the wall power intact @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page);
  await page.getByLabel('Load screen media').setInputFiles('tests/fixtures/transport.webm');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.primaryScreen().playing)).toBe(true);
  await button(page, 'Pause video').click();
  const fileScreen = () => page.evaluate(() => window.stageforgeProbe.primaryScreen());
  await expect.poll(async () => (await fileScreen()).playing).toBe(false);
  const paused = await fileScreen();
  const power = page.getByText('LED VIDEO WALL', { exact: true }).locator('..');
  await button(power, 'ON').click();
  await button(page, 'Live window').click();
  await expect.poll(async () => (await screen(page)).playing).toBe(true);
  await expect(button(power, 'OFF')).toBeVisible();
  expect(await fileScreen()).toEqual(paused);
  await button(page, 'Stop live video').click();
  await expect(button(power, 'OFF')).toBeVisible();
  await expect(page.getByText('transport.webm', { exact: true })).toBeVisible();
  expect(await fileScreen()).toEqual(paused);
  expect(await lastTrack(page)).toBe('ended');
});

test('camera discovery ignores stale and unnamed device lists @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page, installCameras);
  await button(page, 'Live camera').click();
  const picker = page.getByLabel('Camera for the LED wall');
  await expect(picker).toHaveValue('cam-1');
  await button(page, 'Stop live video').click();
  await page.evaluate(async () => {
    const media = navigator.mediaDevices;
    const old = [{ kind: 'videoinput', deviceId: 'old', label: 'Old list' }];
    const latest = [
      { kind: 'videoinput', deviceId: 'cam-1', label: 'Integrated Webcam' },
      { kind: 'videoinput', deviceId: 'new', label: 'New camera' },
    ];
    let stale;
    media.enumerateDevices = () => new Promise(resolve => { stale = resolve; });
    media.dispatchEvent(new Event('devicechange'));
    media.enumerateDevices = async () => latest;
    media.dispatchEvent(new Event('devicechange'));
    await Promise.resolve();
    stale(old);
  });
  await expect(picker.locator('option')).toHaveText(['Camera…', 'Integrated Webcam', 'New camera']);
  await page.evaluate(() => {
    navigator.mediaDevices.enumerateDevices = async () => [{ kind: 'videoinput', deviceId: '', label: '' }];
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
  });
  await expect(picker.locator('option')).toHaveText(['Camera…', 'Integrated Webcam', 'New camera']);
  await expect(picker).toHaveValue('cam-1');
});

test('unavailable capture, camera refusal and a missing camera have distinct messages @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page);
  await page.evaluate(() => { navigator.mediaDevices.getDisplayMedia = undefined; });
  await button(page, 'Live window').click();
  await expect(page.getByText('Live window sharing is unavailable in this browser.')).toBeVisible();
  await page.evaluate(() => { window.liveTest.refuse = true; });
  await button(page, 'Live camera').click();
  await expect(page.getByText('Camera permission was refused.')).toBeVisible();
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('No camera', 'NotFoundError'); };
  });
  await button(page, 'Live camera').click();
  await expect(page.getByText('The requested camera was not found.')).toBeVisible();
  await page.evaluate(() => { Object.defineProperty(navigator, 'mediaDevices', { value: undefined }); });
  await button(page, 'Live camera').click();
  await expect(page.getByText('Live camera capture is unavailable in this browser.')).toBeVisible();
  await expect(button(page, 'Stop live video')).toHaveCount(0);
});

test('cues and takes save the authored wall while live, and cue media or a new show stops capture @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page);
  await button(page, 'Live window').click();
  await expect(button(page, 'Stop live video')).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
  await expect.poll(async () => (await screen(page)).playing).toBe(true);
  await button(page, 'Show cues').click();
  const firstCue = page.getByRole('button', { name: /^Cue 1,/ });
  await button(page, 'Store cue').click();
  await firstCue.click();
  await button(page, 'Record take').click();
  await button(page, 'Stop recording').click();
  await button(page, 'Show files').click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  const download = page.waitForEvent('download');
  await button(files, 'Save show JSON').click();
  const saved = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(saved.cues[0].state.led).toMatchObject({ visualMode: 'tour_text', customMediaUrl: null });
  expect(saved.timeline.events[0].look.led).toMatchObject({ visualMode: 'tour_text', customMediaUrl: null });
  expect(await lastTrack(page)).toBe('live');
  await page.keyboard.press('Escape');
  await expect(files).toBeHidden();
  await firstCue.click();
  expect(await lastTrack(page)).toBe('ended');

  await button(page, 'Motors & FX').click();
  await button(page, 'Live window').click();
  await expect.poll(async () => (await screen(page)).playing).toBe(true);
  await button(page, 'Show files').click();
  page.once('dialog', (d) => void d.accept());
  await page.getByLabel('Open show file').setInputFiles('public/examples/amber-walk-on.stageforge.show.json');
  await expect(files).toBeHidden();
  expect(await lastTrack(page)).toBe('ended');
});

test('a replacement camera must play before it can take over the wall @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page, installCameras);
  await button(page, 'Live camera').click();
  const picker = page.getByLabel('Camera for the LED wall');
  await expect(picker).toHaveValue('cam-1');
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.srcObject?.getVideoTracks()[0]?.getSettings().deviceId !== 'obs-1') return play.call(this);
      return new Promise((resolve, reject) => {
        window.liveTest.failPlayback = () => reject(new DOMException('Could not play', 'NotSupportedError'));
        window.liveTest.failVideo = () => this.dispatchEvent(new Event('error'));
      });
    };
  });
  for (const failure of ['failPlayback', 'failVideo']) {
    await picker.selectOption('obs-1');
    await expect(picker).toBeDisabled();
    await expect.poll(() => page.evaluate(key => !!window.liveTest[key], failure)).toBe(true);
    expect(await page.evaluate(() => window.liveTest.tracks[0].readyState)).toBe('live');
    expect((await screen(page)).playing).toBe(true);
    await page.evaluate(key => {
      window.liveTest[key]();
      delete window.liveTest.failPlayback;
      delete window.liveTest.failVideo;
    }, failure);
    await expect(page.getByText('The wall could not play the new feed.')).toBeVisible();
    await expect(picker).toBeEnabled();
    await expect(picker).toHaveValue('cam-1');
    expect(await lastTrack(page)).toBe('ended');
    expect(await page.evaluate(() => localStorage.getItem('stageforge.liveWall.camera.v1'))).toBe('Integrated Webcam');
  }
});

async function holdCameraReplacement(page) {
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      const camera = this.srcObject?.getVideoTracks()[0]?.getSettings().deviceId;
      if (camera === 'cam-1') window.liveTest.outgoingVideo = this;
      if (camera !== 'obs-1') return play.call(this);
      const commit = new Promise(resolve => {
        window.liveTest.startReplacement = () => {
          delete window.liveTest.startReplacement;
          resolve();
        };
      });
      return Promise.all([play.call(this), commit]);
    };
  });
}

async function unplugCamera(page, id, holdList) {
  await page.evaluate(({ id, holdList }) => {
    const media = navigator.mediaDevices;
    const enumerate = media.enumerateDevices;
    media.enumerateDevices = async () => {
      const list = enumerate().then(devices => {
        const remaining = devices.filter(camera => camera.deviceId !== id);
        const usb = { kind: 'videoinput', deviceId: 'usb-1', label: 'USB camera' };
        // Put USB first for the outgoing unplug so a first-device fallback cannot pass.
        return id === 'cam-1' ? [usb, ...remaining] : [...remaining, usb];
      });
      if (!holdList) return list;
      return new Promise(resolve => {
        window.liveTest.releaseDevices = () => {
          delete window.liveTest.releaseDevices;
          resolve(list);
        };
      });
    };
    media.dispatchEvent(new Event('devicechange'));
    media.enumerateDevices = enumerate;
  }, { id, holdList });
}

const releaseDeviceList = page => page.evaluate(() => window.liveTest.releaseDevices());

async function switchAfterOutgoingDrop(page, event, delay, refreshDevices = null) {
  const picker = page.getByLabel('Camera for the LED wall');
  const stop = button(page, 'Stop live video');
  await expect(picker).toHaveValue('cam-1');
  await expect(stop).toHaveAttribute('aria-pressed', 'true');
  await picker.selectOption('obs-1');
  await expect.poll(() => page.evaluate(() => !!window.liveTest.startReplacement)).toBe(true);
  await page.evaluate(event => {
    const { outgoingVideo, tracks } = window.liveTest;
    if (event === 'ended') {
      const outgoing = tracks.at(-2);
      outgoing.stop();
      outgoing.dispatchEvent(new Event('ended'));
    } else {
      outgoingVideo.dispatchEvent(new Event('error'));
    }
  }, event);
  if (refreshDevices) await unplugCamera(page, 'cam-1', refreshDevices === 'after');
  await expect(stop).toHaveAttribute('aria-pressed', 'false');
  expect((await screen(page)).playing).toBe(false);
  const usb = picker.getByRole('option', { name: 'USB camera' });
  if (refreshDevices === 'before') {
    await expect(usb).toHaveCount(1);
    await expect(picker).toHaveValue('obs-1');
  }
  await expect(picker).toBeDisabled();
  await page.evaluate(delay => delay
    ? new Promise(resolve => setTimeout(() => { window.liveTest.startReplacement(); resolve(); }, delay))
    : window.liveTest.startReplacement(), delay);
  await expect(picker).toHaveValue('obs-1');
  await expect(picker).toBeEnabled();
  if (refreshDevices === 'after') {
    await releaseDeviceList(page);
    await expect(usb).toHaveCount(1);
    await expect(picker).toHaveValue('obs-1');
  }
  await expect(stop).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.liveTest.tracks.slice(-2).map(track => track.readyState))).toEqual(['ended', 'live']);
  expect((await screen(page)).playing).toBe(true);
}

for (const outgoingEvent of ['ended', 'error']) {
  test(`an outgoing camera ${outgoingEvent} event leaves a pending replacement intact @safety`, async ({ page }) => {
    test.setTimeout(120_000);
    await openWallControls(page, installCameras);
    await holdCameraReplacement(page);
    await button(page, 'Live camera').click();
    await switchAfterOutgoingDrop(page, outgoingEvent, 0);
  });
}

test('repeated camera switches survive outgoing ended and error events @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page, installCameras);
  await holdCameraReplacement(page);
  for (const [index, delay] of [0, 20, 50, 75, 100, 125, 160, 200].entries()) {
    if (index) {
      await button(page, 'Stop live video').click();
      await page.getByLabel('Camera for the LED wall').selectOption('cam-1');
    }
    await button(page, 'Live camera').click();
    const event = index % 2 === 0 ? 'ended' : 'error';
    const refreshDevices = [null, null, 'before', 'after'][index % 4];
    await switchAfterOutgoingDrop(page, event, delay, refreshDevices);
    if (refreshDevices) {
      await page.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange')));
      await expect(page.getByRole('option', { name: 'Integrated Webcam' })).toHaveCount(1);
    }
  }
});

for (const refresh of ['before', 'after']) {
  test(`an unplugged replacement stays out of the camera list when refresh resolves ${refresh} commit @safety`, async ({ page }) => {
    test.setTimeout(120_000);
    await openWallControls(page, installCameras);
    await holdCameraReplacement(page);
    await button(page, 'Live camera').click();
    const picker = page.getByLabel('Camera for the LED wall');
    const stop = button(page, 'Stop live video');
    await expect(stop).toHaveAttribute('aria-pressed', 'true');
    await picker.selectOption('obs-1');
    await expect.poll(() => page.evaluate(() => !!window.liveTest.startReplacement)).toBe(true);

    const usb = picker.getByRole('option', { name: 'USB camera' });
    await unplugCamera(page, 'obs-1', refresh === 'after');
    if (refresh === 'before') await expect(usb).toHaveCount(1);
    await page.evaluate(() => window.liveTest.startReplacement());
    await expect(picker).toBeEnabled();
    expect((await screen(page)).playing).toBe(true);
    if (refresh === 'after') await releaseDeviceList(page);
    await expect(usb).toHaveCount(1);
    await expect(picker.getByRole('option', { name: 'OBS Virtual Camera' })).toHaveCount(0);
    await expect(picker).toHaveValue('cam-1');

    await page.evaluate(() => {
      const track = window.liveTest.tracks.at(-1);
      track.stop();
      track.dispatchEvent(new Event('ended'));
    });
    await expect(button(page, 'Live camera')).toBeEnabled();
    await expect(picker).toHaveValue('cam-1');
    expect((await screen(page)).playing).toBe(false);
  });
}

test('the camera picker selects a remaining device when devicechange comes before track end @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page, installCameras);
  await button(page, 'Live camera').click();
  const picker = page.getByLabel('Camera for the LED wall');
  await expect(picker).toHaveValue('cam-1');
  await picker.selectOption('obs-1');
  await expect(picker).toBeEnabled();
  await expect(picker).toHaveValue('obs-1');
  expect(await page.evaluate(() => window.liveTest.tracks.map(track => track.readyState))).toEqual(['ended', 'live']);
  await page.evaluate(() => {
    const media = navigator.mediaDevices;
    const enumerate = media.enumerateDevices;
    media.enumerateDevices = async () => [
      ...(await enumerate()).filter(camera => camera.deviceId !== 'obs-1'),
      { kind: 'videoinput', deviceId: 'usb-1', label: 'USB camera' },
    ];
    media.dispatchEvent(new Event('devicechange'));
  });
  await expect(picker.getByRole('option', { name: 'USB camera' })).toHaveCount(1);
  expect(await lastTrack(page)).toBe('live');
  await page.evaluate(() => {
    const track = window.liveTest.tracks.at(-1);
    track.stop();
    track.dispatchEvent(new Event('ended'));
  });
  await expect(button(page, 'Live camera')).toBeEnabled();
  await expect(picker).toHaveValue('cam-1');
});

test('a camera switch cannot replace a newer devicechange list @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page, installCameras);
  await button(page, 'Live camera').click();
  const picker = page.getByLabel('Camera for the LED wall');
  await expect(button(page, 'Stop live video')).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
  await expect(picker).toHaveValue('cam-1');
  await page.evaluate(() => {
    const media = navigator.mediaDevices;
    const enumerate = media.enumerateDevices;
    media.enumerateDevices = async () => {
      const stale = await enumerate();
      return new Promise(resolve => {
        window.liveTest.releaseList = () => resolve(stale);
        media.enumerateDevices = async () => [...await enumerate(),
          { kind: 'videoinput', deviceId: 'usb-1', label: 'USB camera' }];
        media.dispatchEvent(new Event('devicechange'));
      });
    };
  });
  await picker.selectOption('obs-1');
  await expect(picker.getByRole('option', { name: 'USB camera' })).toHaveCount(1, { timeout: 15_000 });
  await expect(picker).toBeDisabled();
  await expect(picker).toHaveValue('obs-1');
  await page.evaluate(() => window.liveTest.releaseList());
  await expect(picker).toBeEnabled();
  await expect(picker).toHaveValue('obs-1');
  await expect(picker.getByRole('option', { name: 'USB camera' })).toHaveCount(1);
});

test('desktop window sharing opens capture when allowed and leaves the wall unchanged when denied @safety', async ({ page }) => {
  await openWallControls(page, () => { window.stageforgeDesktop = { onRigCommand: () => () => {} }; });
  // 1. Denied / cancelled desktop share leaves wall unchanged and requests display media once.
  await page.evaluate(() => { window.liveTest.refuse = true; });
  await button(page, 'Live window').click();
  await expect(page.getByText('Nothing was shared, so the wall is unchanged.')).toBeVisible();
  expect(await page.evaluate(() => window.liveTest.asked)).toEqual([['window', { video: true, audio: false }]]);
  expect((await screen(page)).playing).toBe(false);

  // 2. Allowed desktop share drives the live wall and stops cleanly.
  await page.evaluate(() => { window.liveTest.refuse = false; });
  await button(page, 'Live window').click();
  await expect.poll(async () => (await screen(page)).playing).toBe(true);
  expect(await page.evaluate(() => window.liveTest.asked)).toEqual([
    ['window', { video: true, audio: false }],
    ['window', { video: true, audio: false }],
  ]);
  await button(page, 'Stop live video').click();
  await expect(button(page, 'Stop live video')).toHaveCount(0);
  expect(await lastTrack(page)).toBe('ended');
});

test('AI desk snapshots omit the live feed and restore an old marker as no media @safety @dev-probe', async ({ page }) => {
  test.skip(production, 'AI snapshot and restore probes are development-only.');
  test.setTimeout(120_000);
  await openWallControls(page);
  await button(page, 'Mandala').click();
  const snapshotWall = () => page.evaluate(() => {
    const { look, screen } = window.stageforgeProbe.captureAiSnapshot();
    return { led: look.led, screen };
  });
  const authored = await snapshotWall();
  await button(page, 'Live window').click();
  await expect.poll(async () => (await screen(page)).playing).toBe(true);
  expect(await snapshotWall()).toEqual(authored);

  await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    const snapshot = probe.captureAiSnapshot();
    Object.assign(snapshot.look.led, {
      visualMode: 'custom', customMediaUrl: 'stageforge-live:wall', customMediaType: 'video',
    });
    snapshot.cues.push({ id: 'legacy', name: 'Legacy', tag: '', accent: '#ffffff', state: { led: snapshot.look.led } });
    snapshot.timeline = { durationMs: 1000, events: [
      { atMs: 0, look: { led: snapshot.look.led } },
      { atMs: 500, look: { led: { ...snapshot.look.led, customMediaUrl: 'blob:existing-video' } } },
    ] };
    probe.restoreAiSnapshot(snapshot);
  });
  await expect(button(page, 'Stop live video')).toHaveCount(0);
  expect(await lastTrack(page)).toBe('ended');
  const restored = await page.evaluate(() => window.stageforgeProbe.captureAiSnapshot());
  const clean = { visualMode: 'tunnel', customMediaUrl: null, customMediaType: null };
  expect(restored.look.led).toMatchObject(clean);
  expect(restored.cues.find(cue => cue.id === 'legacy').state.led).toMatchObject(clean);
  expect(restored.timeline.events[0].look.led).toMatchObject(clean);
  expect(restored.timeline.events[1].look.led).toMatchObject({ visualMode: 'custom', customMediaUrl: 'blob:existing-video' });
});

test('the rendered live picture follows wall power, brightness, master dimmer and blackout @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openWallControls(page);
  const power = page.getByText('LED VIDEO WALL', { exact: true }).locator('..');
  const brightness = page.getByRole('slider', { name: 'BRIGHT', exact: true });
  const greenLight = (aiFrame = false) => page.evaluate(async aiFrame => {
    const probe = window.stageforgeProbe;
    const image = new Image();
    image.src = aiFrame ? 'data:image/jpeg;base64,' + (await probe.captureAiFrame()).base64
      : probe.redrawAndCapture({ hideBeams: true, hidePools: true, hideParticles: true });
    await image.decode();
    const canvas = document.createElement('canvas');
    const width = canvas.width = 320;
    const height = canvas.height = Math.round(width * image.height / image.width);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height).data;
    let green = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      green += Math.max(0, pixels[i + 1] - Math.max(pixels[i], pixels[i + 2]) - 30);
    }
    return green;
  }, aiFrame);
  // Use a fixed view of the main wall and a neutral look to isolate the green feed.
  await button(page, 'Tunnel').click();
  await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    const wall = probe.mainWallPlacement();
    probe.setCameraPose([wall.x, wall.y, wall.z + wall.width], [wall.x, wall.y, wall.z]);
    probe.patchShowState({ autoDirector: false, blackout: false, masterDimmer: 1,
      primaryColor: '#ffffff', accentColor: '#ffffff', strobeRate: 0, audioReactive: false, laser: { enabled: false } });
  });
  await button(power, 'ON').click();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const baseline = await greenLight();
  await page.evaluate(() => { window.liveTest.color = '#00ff00'; });
  await button(page, 'Live window').click();
  await expect.poll(async () => (await screen(page)).playing).toBe(true);
  await button(power, 'OFF').click();
  await brightness.press('End');
  await expect.poll(greenLight).toBeGreaterThan(baseline + 2000);
  const full = await greenLight();
  if (!production) expect(await greenLight(true)).toBeLessThan(full / 3);
  const dark = (reference = full) => expect.poll(greenLight).toBeLessThan(reference / 3);
  const bright = (reference = full) => expect.poll(greenLight).toBeGreaterThan(reference * 0.75);

  await brightness.press('Home');
  await dark();
  await brightness.press('End');
  await bright();
  await button(power, 'ON').click();
  await dark();
  await button(power, 'OFF').click();
  await bright();

  await button(page, 'Show cues').click();
  const master = page.getByRole('slider', { name: 'MASTER', exact: true });
  // Changing tabs can resize the stage and change the wall's projected pixel area.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const cuesFull = await greenLight();
  expect(cuesFull).toBeGreaterThan(full / 3);
  await master.press('Home');
  await dark(cuesFull);
  await master.press('End');
  await bright(cuesFull);
  await button(page, 'Operator blackout hold').click();
  await dark(cuesFull);
  expect((await screen(page)).playing).toBe(true);
  expect(await lastTrack(page)).toBe('live');
});
