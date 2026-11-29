import { test, expect } from '@playwright/test';

// Engine-level checks run on a bare page, after one click so the browser allows audio.
async function barePage(page) {
  await page.route('**/system-audio-check', route => route.fulfill({
    contentType: 'text/html', body: '<button>Enable audio</button>',
  }));
  await page.goto('/system-audio-check');
  await page.getByRole('button').click();
}

test('computer audio keeps only the sound of a share and stops it when the source is let go', async ({ page }) => {
  await barePage(page);
  const result = await page.evaluate(async () => {
    const { AudioEngine } = await import('/src/audio/AudioEngine.ts');
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    // A shared screen that carries sound: a low tone, with a canvas for the picture.
    const tone = new AudioContext();
    const oscillator = tone.createOscillator();
    oscillator.frequency.value = 70;
    const out = tone.createMediaStreamDestination();
    oscillator.connect(out);
    oscillator.start();
    const canvas = document.createElement('canvas');
    canvas.getContext('2d').fillRect(0, 0, 4, 4);
    const picture = canvas.captureStream(1).getVideoTracks()[0];
    const sound = out.stream.getAudioTracks()[0];
    const asked = [];
    navigator.mediaDevices.getDisplayMedia = async options => { asked.push(options); return new MediaStream([picture, sound]); };
    const engine = new AudioEngine();
    const generation = await engine.startSystemAudio();
    let bass = 0;
    for (let i = 0; i < 40; i++) { bass = Math.max(bass, engine.getMetrics(1 / 60).bass); await pause(16); }
    const on = { status: engine.getStatus(), music: engine.timelineMusic(), liveInput: engine.getMetrics(1 / 60).liveInput,
      active: engine.isSourceGenerationActive(generation), picture: picture.readyState, sound: sound.readyState };
    engine.stopAll();
    const off = { status: engine.getStatus(), music: engine.timelineMusic(), sound: sound.readyState };
    engine.dispose();
    await tone.close();
    return { asked, bass, on, off };
  });
  // The picture has to be asked for with the sound; the whole computer's sound is asked for, unprocessed.
  expect(result.asked).toEqual([{ video: true, systemAudio: 'include',
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false } }]);
  expect(result.on).toMatchObject({ active: true, liveInput: 'system', picture: 'ended', sound: 'live',
    status: { source: 'mic', liveInput: 'system', trackName: 'Computer audio', playing: true },
    music: { kind: 'live', name: 'Computer audio', playing: true } });
  expect(result.bass).toBeGreaterThan(0.05);
  expect(result.off).toMatchObject({ sound: 'ended', status: { source: 'none', liveInput: null, playing: false }, music: { kind: 'none' } });
});

test('a share without sound, a cancelled share, no share dialog and a changed mind each end cleanly and say why', async ({ page }) => {
  await barePage(page);
  const result = await page.evaluate(async () => {
    const { AudioEngine } = await import('/src/audio/AudioEngine.ts');
    const engine = new AudioEngine();
    const picture = () => {
      const canvas = document.createElement('canvas');
      canvas.getContext('2d').fillRect(0, 0, 4, 4);
      return canvas.captureStream(1).getVideoTracks()[0];
    };
    const outcome = (options) => engine.startSystemAudio(options).then(() => 'started', error => error.name);
    const silentPicture = picture();
    navigator.mediaDevices.getDisplayMedia = async () => new MediaStream([silentPicture]);
    const silent = await outcome();
    navigator.mediaDevices.getDisplayMedia = async () => { throw new DOMException('Permission denied', 'NotAllowedError'); };
    const cancelled = await outcome();
    // The desktop app has no share dialog for sound, and here there is no loopback device either.
    let dialogOpened = false;
    navigator.mediaDevices.getDisplayMedia = async () => { dialogOpened = true; return new MediaStream(); };
    const noDialog = await outcome({ picker: false });
    // The user picks another source while the share dialog is still open.
    const tone = new AudioContext();
    const out = tone.createMediaStreamDestination();
    const lateSound = out.stream.getAudioTracks()[0];
    let release;
    navigator.mediaDevices.getDisplayMedia = () => new Promise(resolve => { release = () => resolve(new MediaStream([picture(), lateSound])); });
    const pending = outcome();
    await new Promise(resolve => setTimeout(resolve, 20));
    engine.stopAll();
    release();
    const changedMind = await pending;
    const status = engine.getStatus();
    engine.dispose();
    await tone.close();
    return { silent, silentPicture: silentPicture.readyState, cancelled, noDialog, dialogOpened, changedMind, lateSound: lateSound.readyState, status };
  });
  expect(result).toMatchObject({ silent: 'NotFoundError', silentPicture: 'ended', cancelled: 'NotAllowedError',
    noDialog: 'NotSupportedError', dialogOpened: false, changedMind: 'AbortError', lateSound: 'ended',
    status: { source: 'none', playing: false } });
});

test('a loopback recording device is used with no share dialog, and only when the microphone is already allowed', async ({ page }) => {
  await barePage(page);
  const result = await page.evaluate(async () => {
    const { AudioEngine } = await import('/src/audio/AudioEngine.ts');
    const tone = new AudioContext();
    const out = tone.createMediaStreamDestination();
    let dialogOpened = false, listed = 0;
    const asked = [];
    navigator.mediaDevices.getDisplayMedia = async () => { dialogOpened = true; return new MediaStream(); };
    navigator.mediaDevices.getUserMedia = async constraints => { asked.push(constraints); return out.stream; };
    navigator.mediaDevices.enumerateDevices = async () => {
      listed++;
      return [
        { kind: 'audioinput', deviceId: 'mic-1', label: 'Headset Microphone' },
        { kind: 'audiooutput', deviceId: 'out-1', label: 'Speakers (Loopback Audio)' },
        { kind: 'audioinput', deviceId: 'mix-1', label: 'Stereo Mix (Realtek Audio)' },
      ];
    };
    const engine = new AudioEngine();
    // Device names are only given once the microphone is allowed, and it is never asked for just to look.
    navigator.permissions.query = async () => ({ state: 'prompt' });
    const withoutPermission = await engine.startSystemAudio({ picker: false }).then(() => 'started', error => error.name);
    const listedWithoutPermission = listed;
    navigator.permissions.query = async () => ({ state: 'granted' });
    await engine.startSystemAudio();
    const status = engine.getStatus();
    engine.dispose();
    await tone.close();
    return { withoutPermission, listedWithoutPermission, status, asked, dialogOpened };
  });
  expect(result.withoutPermission).toBe('NotSupportedError');
  expect(result.listedWithoutPermission).toBe(0);
  expect(result.status).toMatchObject({ source: 'mic', liveInput: 'system', trackName: 'Computer audio · Stereo Mix (Realtek Audio)' });
  expect(result.asked).toEqual([{ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, deviceId: { exact: 'mix-1' } } }]);
  expect(result.dialogOpened).toBe(false);
});

test('Audio settings has Computer audio beside Mic input, and says when it is on, off or was not shared', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const tone = new AudioContext();
      const oscillator = tone.createOscillator();
      const out = tone.createMediaStreamDestination();
      oscillator.connect(out);
      oscillator.start();
      const canvas = document.createElement('canvas');
      canvas.getContext('2d').fillRect(0, 0, 4, 4);
      window.sharedSound = out.stream.getAudioTracks()[0];
      return new MediaStream([canvas.captureStream(1).getVideoTracks()[0], window.sharedSound]);
    };
  });
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => !!window.stageforgeProbe), { timeout: 45_000 }).toBe(true);
  await page.getByRole('button', { name: 'Audio settings', exact: true }).click();
  const audio = page.getByRole('region', { name: 'Audio settings', exact: true });
  const computer = audio.getByRole('button', { name: 'Computer audio', exact: true });
  const mic = audio.getByRole('button', { name: 'Mic input', exact: true });
  await expect(computer).toHaveAttribute('aria-pressed', 'false');
  await computer.click();
  // The message is only up for a moment, so it is looked for first.
  await expect(page.getByText('Computer audio on: the lights follow what this computer plays')).toBeVisible();
  await expect(computer).toHaveAttribute('aria-pressed', 'true');
  await expect(mic).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => window.sharedSound.readyState)).toBe('live');
  // Nothing about a live input is written into a saved show beyond the fact that it was live.
  expect(await page.evaluate(() => window.stageforgeProbe.showStateSummary().blackout)).toBe(false);
  await computer.click();
  await expect(page.getByText('Computer audio stopped')).toBeVisible();
  await expect(computer).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => window.sharedSound.readyState)).toBe('ended');
  // A share with the sound left off says how to put it right.
  await page.evaluate(() => { navigator.mediaDevices.getDisplayMedia = async () => new MediaStream(); });
  await computer.click();
  await expect(page.getByText(/No sound was shared\. Choose Entire screen or a tab/)).toBeVisible();
  await expect(computer).toHaveAttribute('aria-pressed', 'false');
});
