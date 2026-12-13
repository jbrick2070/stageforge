import { readFile } from 'node:fs/promises';
import { test, expect } from '../support/browser-source-test.mjs';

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
    navigator.mediaDevices.enumerateDevices = async () => [];
    navigator.mediaDevices.getUserMedia = async () => new MediaStream();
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

test('desktop discovers loopback after a microphone prompt and browser falls back when loopback is busy', async ({ page }) => {
  await barePage(page);
  const result = await page.evaluate(async () => {
    const { AudioEngine } = await import('/src/audio/AudioEngine.ts');
    const tone = new AudioContext();
    const probe = tone.createMediaStreamDestination().stream;
    const loopback = tone.createMediaStreamDestination().stream;
    const shared = tone.createMediaStreamDestination().stream;
    const asked = [];
    let listed = 0;
    let allowed = false;
    let busy = false;
    let dialogOpened = 0;
    navigator.mediaDevices.getDisplayMedia = async () => { dialogOpened++; return shared; };
    navigator.mediaDevices.getUserMedia = async constraints => {
      asked.push(constraints);
      if (constraints.audio === true) {
        allowed = true;
        return probe;
      }
      if (busy) throw new DOMException('Device busy', 'NotReadableError');
      return loopback;
    };
    navigator.mediaDevices.enumerateDevices = async () => {
      listed++;
      return [{ kind: 'audioinput', deviceId: 'mix-1', label: allowed ? 'Stereo Mix (Realtek Audio)' : '' }];
    };
    navigator.permissions.query = async () => ({ state: 'granted' });
    const engine = new AudioEngine();
    await engine.startSystemAudio({ picker: false });
    const desktop = { status: engine.getStatus(), listed, dialogOpened, probe: probe.getTracks()[0].readyState };
    busy = true;
    await engine.startSystemAudio();
    const browser = { status: engine.getStatus(), dialogOpened, loopback: loopback.getTracks()[0].readyState };
    engine.dispose();
    await tone.close();
    return { desktop, browser, asked, shared: shared.getTracks()[0].readyState };
  });
  expect(result.desktop).toMatchObject({ listed: 2, dialogOpened: 0, probe: 'ended',
    status: { source: 'mic', liveInput: 'system', trackName: 'Computer audio · Stereo Mix (Realtek Audio)' } });
  expect(result.browser).toMatchObject({ dialogOpened: 1, loopback: 'ended',
    status: { source: 'mic', liveInput: 'system', trackName: 'Computer audio' } });
  const exact = { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, deviceId: { exact: 'mix-1' } } };
  expect(result.asked).toEqual([{ audio: true }, exact, exact]);
  expect(result.shared).toBe('ended');
});

test('Audio settings fits every source at each width and switches between live inputs @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    navigator.mediaDevices.enumerateDevices = async () => [];
    navigator.mediaDevices.getUserMedia = async () => {
      const tone = new AudioContext();
      const input = tone.createMediaStreamDestination().stream;
      window.micTrack = input.getAudioTracks()[0];
      return input;
    };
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
  // Everything in the box is inside the box: no button is cut off at its edge and it never scrolls sideways.
  const fit = () => audio.evaluate(region => {
    const box = region.getBoundingClientRect();
    return {
      scrollsSideways: region.scrollWidth > region.clientWidth,
      outsideWindow: box.left < 0 || box.right > window.innerWidth,
      cutOff: Array.from(region.querySelectorAll('button, input, output, .audio-grid-summary span')).filter(control => {
        const item = control.getBoundingClientRect();
        return item.width > 0 && (item.right > box.right + 0.5 || item.left < box.left - 0.5);
      }).map(control => control.getAttribute('aria-label') ?? control.textContent.trim()),
    };
  });
  const fitsAtEveryWidth = async () => {
    for (const width of [390, 1024, 1280, 1707]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await fit(), `Audio settings at ${width}px`).toEqual({ scrollsSideways: false, outsideWindow: false, cutOff: [] });
    }
  };
  await fitsAtEveryWidth();
  await expect(audio.getByRole('button', { name: 'Play demo track' })).toBeVisible();
  await audio.getByRole('button', { name: 'Play demo track' }).click();
  await expect(page.getByRole('button', { name: 'Audio settings', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Audio settings', exact: true }).click();
  await expect(audio.getByRole('button', { name: 'Next section' })).toBeVisible({ timeout: 25_000 });
  await expect(audio.getByText('Track grid', { exact: true })).toBeVisible();
  await fitsAtEveryWidth();
  await page.getByLabel('Load audio file').setInputFiles('public/demo/track.mp3');
  await expect(audio.getByText('track', { exact: true })).toBeVisible({ timeout: 25_000 });
  await expect(audio.getByRole('slider', { name: 'Track position' })).toBeVisible();
  await expect(audio.getByRole('button', { name: 'Restart 0:00' })).toBeVisible();
  await expect(audio.getByRole('button', { name: 'Next section' })).toHaveCount(0);
  await fitsAtEveryWidth();
  await computer.click();
  // The message is only up for a moment, so it is looked for first.
  await expect(page.getByText('Computer audio on: the lights follow what this computer plays')).toBeVisible();
  await expect(computer).toHaveAttribute('aria-pressed', 'true');
  await expect(mic).toHaveAttribute('aria-pressed', 'false');
  await fitsAtEveryWidth();
  expect(await page.evaluate(() => window.sharedSound.readyState)).toBe('live');
  // Nothing about a live input is written into a saved show beyond the fact that it was live.
  expect(await page.evaluate(() => window.stageforgeProbe.showStateSummary().blackout)).toBe(false);
  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await page.getByRole('button', { name: /^Audio \(/ }).click();
  const mappingMic = page.getByRole('button', { name: 'Mic', exact: true });
  await expect(mappingMic).toHaveAttribute('aria-pressed', 'false');
  await mappingMic.click();
  await expect(mappingMic).toHaveAttribute('aria-pressed', 'true');
  if (!(await audio.isVisible())) await page.getByRole('button', { name: 'Audio settings', exact: true }).click();
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  await expect(computer).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => [window.sharedSound.readyState, window.micTrack.readyState])).toEqual(['ended', 'live']);
  await fitsAtEveryWidth();
  await computer.click();
  await expect(computer).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.micTrack.readyState)).toBe('ended');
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

test('opening a show with live music names the saved input when you try to play it', async ({ page }) => {
  const show = JSON.parse(await readFile('public/examples/amber-walk-on.stageforge.show.json', 'utf8'));
  delete show.timeline;
  await page.goto('/?probe');
  for (const name of ['Computer audio', 'Mic input']) {
    show.media.music = { kind: 'live', name, playing: true };
    await page.getByRole('button', { name: 'Show files', exact: true }).click();
    await page.getByLabel('Open show file').setInputFiles({
      name: 'live-audio.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
    });
    const play = page.getByRole('button', { name: 'Live input', exact: true });
    await expect(page.getByRole('dialog', { name: 'Show files' })).toBeHidden();
    await play.click();
    await expect(page.getByText(`Select ${name} in Audio settings to use the live input.`)).toBeVisible();
  }
});

test('desktop skips microphone capture when the listed inputs are already named', async ({ page }) => {
  await barePage(page);
  const result = await page.evaluate(async () => {
    const { AudioEngine } = await import('/src/audio/AudioEngine.ts');
    const engine = new AudioEngine();
    let micOpens = 0;
    navigator.mediaDevices.enumerateDevices = async () => [
      { kind: 'audioinput', deviceId: 'built-in', label: 'Built-in Microphone' },
    ];
    navigator.mediaDevices.getUserMedia = async () => { micOpens++; return new MediaStream(); };
    const outcomes = [];
    for (let i = 0; i < 2; i++) {
      outcomes.push(await engine.startSystemAudio({ picker: false }).catch(error => error.name));
    }
    engine.dispose();
    return { outcomes, micOpens };
  });
  expect(result).toEqual({ outcomes: ['NotSupportedError', 'NotSupportedError'], micOpens: 0 });
});

test('a slow loopback failure offers a fresh click to open the browser share dialog', async ({ page }) => {
  await page.addInitScript(() => {
    let active = false;
    Object.defineProperty(navigator, 'userActivation', { value: { get isActive() { return active; } } });
    document.addEventListener('click', event => {
      if (event.target.closest('button')?.textContent.trim() === 'Computer audio') active = true;
    }, true);
    navigator.mediaDevices.enumerateDevices = async () => [
      { kind: 'audioinput', deviceId: 'loopback', label: 'BlackHole' },
    ];
    window.captureCalls = { loopback: 0, share: 0 };
    navigator.mediaDevices.getUserMedia = () => new Promise((resolve, reject) => {
      window.captureCalls.loopback++;
      window.rejectLoopback = () => {
        active = false;
        reject(new DOMException('Loopback busy', 'NotReadableError'));
      };
    });
    navigator.mediaDevices.getDisplayMedia = async () => {
      window.captureCalls.share++;
      if (!active) throw new DOMException('Activation expired', 'InvalidStateError');
      return new AudioContext().createMediaStreamDestination().stream;
    };
  });
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => !!window.stageforgeProbe), { timeout: 45_000 }).toBe(true);
  await page.getByRole('button', { name: 'Audio settings', exact: true }).click();
  const computer = page.getByRole('button', { name: 'Computer audio', exact: true });
  await computer.click();
  await expect.poll(() => page.evaluate(() => !!window.rejectLoopback)).toBe(true);
  await page.evaluate(() => window.rejectLoopback());
  await expect(page.getByText('Select Computer audio again to open the share dialog.')).toBeVisible();
  expect(await page.evaluate(() => window.captureCalls)).toEqual({ loopback: 1, share: 0 });
  await computer.click();
  await expect(computer).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.captureCalls)).toEqual({ loopback: 1, share: 1 });
});

test('replaying a take that expects Computer audio releases Mic input and names the expected source', async ({ page }) => {
  const show = JSON.parse(await readFile('public/examples/amber-walk-on.stageforge.show.json', 'utf8'));
  const music = { kind: 'live', name: 'Computer audio', playing: true };
  show.media.music = music;
  show.timeline = { durationMs: 60000, events: [{ ...show.timeline.events[0], music }] };
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = new AudioContext().createMediaStreamDestination().stream;
      window.replayMic = stream.getAudioTracks()[0];
      return stream;
    };
  });
  await page.goto('/?probe');
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  await page.getByLabel('Open show file').setInputFiles({
    name: 'live-take.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(page.getByRole('dialog', { name: 'Show files' })).toBeHidden();
  await page.getByRole('button', { name: 'Audio settings', exact: true }).click();
  const mic = page.getByRole('button', { name: 'Mic input', exact: true });
  await mic.click();
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Audio settings', exact: true }).click();
  await page.getByRole('button', { name: 'Replay take', exact: true }).click();
  await expect(page.getByText('Select Computer audio in Audio settings to use the live input.')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.replayMic.readyState)).toBe('ended');
});

test('desktop Computer audio explains recording-device failures without opening a share dialog', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    window.stageforgeDesktop = { onRigCommand: () => () => {} };
    window.audioCapture = { error: '', unnamed: false, deviceOpens: 0, shareOpens: 0 };
    navigator.mediaDevices.enumerateDevices = async () => window.audioCapture.error
      ? [{ kind: 'audioinput', deviceId: 'loopback', label: window.audioCapture.unnamed ? '' : 'BlackHole' }] : [];
    navigator.mediaDevices.getUserMedia = async () => {
      window.audioCapture.deviceOpens++;
      if (window.audioCapture.error === 'no-track') return new MediaStream();
      throw new DOMException('Capture failed', window.audioCapture.error || 'NotFoundError');
    };
    navigator.mediaDevices.getDisplayMedia = async () => {
      window.audioCapture.shareOpens++;
      return new MediaStream();
    };
  });
  await page.goto('/?probe');
  await page.getByRole('button', { name: 'Audio settings', exact: true }).click();
  const computer = page.getByRole('button', { name: 'Computer audio', exact: true });
  await computer.click();
  await expect(page.getByText(/desktop app needs a loopback device/)).toBeVisible();
  expect(await page.evaluate(() => window.audioCapture.deviceOpens)).toBe(0);
  for (const [index, error] of ['NotFoundError', 'no-track', 'NotReadableError', 'NotAllowedError'].entries()) {
    await page.evaluate(error => { window.audioCapture.error = error; }, error);
    await computer.click();
    await expect.poll(() => page.evaluate(() => window.audioCapture.deviceOpens)).toBe(index + 1);
    await expect(page.getByText(error === 'NotAllowedError'
      ? /Check microphone permission in system settings/
      : /could not open the loopback device/)).toBeVisible();
    await expect(computer).toHaveAttribute('aria-pressed', 'false');
  }
  for (const [index, error] of ['NotReadableError', 'NotFoundError', 'NotAllowedError'].entries()) {
    await page.evaluate(error => Object.assign(window.audioCapture, { unnamed: true, error }), error);
    await computer.click();
    await expect.poll(() => page.evaluate(() => window.audioCapture.deviceOpens)).toBe(index + 5);
    await expect(page.getByText(error === 'NotAllowedError'
      ? /Check microphone permission in system settings/
      : /could not open the default microphone to find recording devices/)).toBeVisible();
    await expect(computer).toHaveAttribute('aria-pressed', 'false');
  }
  expect(await page.evaluate(() => window.audioCapture.shareOpens)).toBe(0);
});
