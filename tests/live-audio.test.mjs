import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());
const { AudioEngine } = await compiler.ssrLoadModule('/src/audio/AudioEngine.ts');

function audioDesk(t, mediaDevices, userActivation, onLiveInputChange) {
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices, userActivation } });
  const engine = new AudioEngine(onLiveInputChange);
  engine.ensureContext = () => ({ createMediaStreamSource: () => ({ connect() {}, disconnect() {} }) });
  t.after(() => {
    engine.dispose();
    if (navigator) Object.defineProperty(globalThis, 'navigator', navigator);
    else delete globalThis.navigator;
  });
  return engine;
}

function liveAudioStream() {
  const track = Object.assign(new EventTarget(), { readyState: 'live', stop() { this.readyState = 'ended'; } });
  return { track, getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [] };
}

test('live input changes are published without an audio metrics frame', async t => {
  const shared = liveAudioStream();
  const mic = liveAudioStream();
  const changes = [];
  const engine = audioDesk(t, {
    getDisplayMedia: async () => shared,
    getUserMedia: async () => mic,
  }, { isActive: true }, status => changes.push(status));

  await engine.startSystemAudio();
  await engine.startMicInput();
  assert.equal(shared.track.readyState, 'ended');
  mic.track.stop();
  mic.track.dispatchEvent(new Event('ended'));
  assert.deepEqual(changes.map(({ source, liveInput, playing }) => [source, liveInput, playing]), [
    ['mic', 'system', true], ['mic', 'mic', true], ['none', undefined, false],
  ]);
});

test('a browser can use a fresh click to share audio after a slow loopback failure', async t => {
  const activation = { isActive: true };
  const shared = liveAudioStream();
  let loopbackAttempts = 0;
  let pickerAttempts = 0;
  const engine = audioDesk(t, {
    enumerateDevices: async () => [{ kind: 'audioinput', label: 'BlackHole', deviceId: 'loopback' }],
    getUserMedia: async () => {
      loopbackAttempts++;
      activation.isActive = false;
      throw new DOMException('Device busy', 'NotReadableError');
    },
    getDisplayMedia: async () => {
      pickerAttempts++;
      assert.equal(activation.isActive, true);
      return shared;
    },
  }, activation);
  await assert.rejects(engine.startSystemAudio(), { name: 'ShareNeedsClick' });
  assert.equal(pickerAttempts, 0);
  activation.isActive = true;
  await engine.startSystemAudio();
  assert.equal(loopbackAttempts, 1);
  assert.equal(pickerAttempts, 1);
  assert.equal(engine.getStatus().liveInput, 'system');
});

test('desktop skips the permission probe when audio input labels are already available', async t => {
  let micOpens = 0;
  const engine = audioDesk(t, {
    enumerateDevices: async () => [{ kind: 'audioinput', label: 'Built-in Microphone' }],
    getUserMedia: async () => { micOpens++; return liveAudioStream(); },
  });
  await assert.rejects(engine.startSystemAudio({ picker: false }), { name: 'NotSupportedError' });
  assert.equal(micOpens, 0);
});

test('desktop probes only once when labels stay hidden and no loopback is available', async t => {
  const probe = liveAudioStream();
  let micOpens = 0;
  let listings = 0;
  const engine = audioDesk(t, {
    enumerateDevices: async () => {
      listings++;
      return [{ kind: 'audioinput', label: '' }];
    },
    getUserMedia: async () => { micOpens++; return probe; },
  });
  await assert.rejects(engine.startSystemAudio({ picker: false }), { name: 'NotSupportedError' });
  assert.equal(probe.track.readyState, 'ended');
  await assert.rejects(engine.startSystemAudio({ picker: false }), { name: 'NotSupportedError' });
  assert.equal(micOpens, 1);
  assert.equal(listings, 3);
});

test('desktop distinguishes default microphone probe failures from loopback capture failures', async t => {
  let label = '';
  let failure = 'NotReadableError';
  const requests = [];
  const engine = audioDesk(t, {
    enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'loopback', label }],
    getUserMedia: async ({ audio }) => {
      requests.push(audio === true ? 'microphone probe' : audio.deviceId.exact);
      throw new DOMException('Recording device unavailable', failure);
    },
  });
  for (const name of ['NotReadableError', 'NotFoundError', 'NotAllowedError']) {
    failure = name;
    await assert.rejects(engine.startSystemAudio({ picker: false }), {
      name: name === 'NotAllowedError' ? name : 'RecordingDeviceProbeError',
    });
  }
  label = 'BlackHole';
  failure = 'NotReadableError';
  await assert.rejects(engine.startSystemAudio({ picker: false }), { name: failure });
  assert.deepEqual(requests, ['microphone probe', 'microphone probe', 'microphone probe', 'loopback']);
});

test('take restore keeps a matching live input and releases a different live input', async t => {
  const mic = liveAudioStream();
  const engine = audioDesk(t, { getUserMedia: async () => mic });
  await engine.startMicInput();
  await engine.restoreTimelineMusic({ kind: 'live', name: 'Mic input', playing: true }, undefined, 120, 0);
  assert.equal(mic.track.readyState, 'live');
  await engine.restoreTimelineMusic({ kind: 'live', name: 'Computer audio', playing: true }, undefined, 120, 0);
  assert.equal(mic.track.readyState, 'ended');
  assert.equal(engine.getStatus().source, 'none');
});

test('desktop with no recording inputs skips the microphone probe', async t => {
  let micOpens = 0;
  const engine = audioDesk(t, {
    enumerateDevices: async () => [],
    getUserMedia: async () => { micOpens++; throw new DOMException('No input', 'NotFoundError'); },
  });
  await assert.rejects(engine.startSystemAudio({ picker: false }), { name: 'NotSupportedError' });
  assert.equal(micOpens, 0);
});

for (const canceled of [false, true]) {
  test(`desktop retries a ${canceled ? 'canceled' : 'denied'} permission probe`, async t => {
    const firstProbe = liveAudioStream();
    const retryProbe = liveAudioStream();
    const loopback = liveAudioStream();
    let named = false;
    let attempts = 0;
    let settleFirst;
    let firstOpened;
    const pending = new Promise(resolve => { firstOpened = resolve; });
    const engine = audioDesk(t, {
      enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'loopback', label: named ? 'BlackHole' : '' }],
      getUserMedia: async ({ audio }) => {
        if (audio !== true) return loopback;
        if (++attempts === 1) {
          firstOpened();
          return new Promise((resolve, reject) => {
            settleFirst = () => canceled ? resolve(firstProbe) : reject(new DOMException('Permission denied', 'NotAllowedError'));
          });
        }
        named = true;
        return retryProbe;
      },
    });
    const first = engine.startSystemAudio({ picker: false });
    await pending;
    if (canceled) engine.cancelPendingSource();
    settleFirst();
    await assert.rejects(first, { name: canceled ? 'AbortError' : 'NotAllowedError' });
    if (canceled) assert.equal(firstProbe.track.readyState, 'ended');

    await engine.startSystemAudio({ picker: false });
    assert.equal(attempts, 2);
    assert.equal(retryProbe.track.readyState, 'ended');
    assert.equal(engine.getStatus().liveInput, 'system');
  });
}
