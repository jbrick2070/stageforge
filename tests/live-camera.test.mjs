import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());
const {
  LIVE_CAMERA_STORAGE_KEY, listedCameras, loadCameraChoice, openLiveCamera, rememberedCamera, saveCameraChoice,
} = await compiler.ssrLoadModule('/src/data/liveWall.ts');

const WEBCAM = { id: 'cam-1', label: 'Integrated Webcam' };
const OBS = { id: 'obs-1', label: 'OBS Virtual Camera' };

/**
 * A browser's cameras. As in a real browser, they have no names until one has been allowed, and asking for
 * "any camera" opens the first. `fail` maps a camera id, or `any`, to the error its opening throws.
 */
function browser({ allowed = false, cameras = [WEBCAM, OBS], fail = {} } = {}) {
  const state = { asked: [], stopped: [], allowed };
  return {
    state,
    enumerateDevices: async () => [
      { kind: 'audioinput', deviceId: 'mic-1', label: state.allowed ? 'Headset Microphone' : '' },
      ...cameras.map(camera => ({ kind: 'videoinput', deviceId: state.allowed ? camera.id : '', label: state.allowed ? camera.label : '' })),
    ],
    getUserMedia: async (constraints) => {
      state.asked.push(constraints);
      const id = constraints.video === true ? cameras[0].id : constraints.video.deviceId.exact;
      const error = fail[constraints.video === true ? 'any' : id];
      if (error) throw Object.assign(new Error(error), { name: error });
      state.allowed = true;
      const track = { stop: () => state.stopped.push(id), getSettings: () => ({ deviceId: id }) };
      return { getTracks: () => [track], getVideoTracks: () => [track] };
    },
  };
}
const exact = id => ({ video: { deviceId: { exact: id } } });

test('cameras are listed by name: every video input the browser names, once each, and nothing else', () => {
  assert.deepEqual(listedCameras([
    { kind: 'audioinput', deviceId: 'mic-1', label: 'Headset Microphone' },
    { kind: 'videoinput', deviceId: 'cam-1', label: 'Integrated Webcam' },
    { kind: 'videoinput', deviceId: 'card-1', label: 'USB Capture HDMI' },
    { kind: 'videoinput', deviceId: 'obs-1', label: 'OBS Virtual Camera' },
    { kind: 'videoinput', deviceId: 'obs-1', label: 'OBS Virtual Camera' },
    { kind: 'audiooutput', deviceId: 'out-1', label: 'Speakers' },
  ]), [WEBCAM, { id: 'card-1', label: 'USB Capture HDMI' }, OBS]);
  // Before a camera has been allowed a browser gives no names, so there is nothing to pick from.
  assert.deepEqual(listedCameras([{ kind: 'videoinput', deviceId: '', label: '' }, { kind: 'videoinput', deviceId: 'x', label: '' }]), []);
  assert.equal(rememberedCamera([WEBCAM, OBS], 'OBS Virtual Camera'), OBS);
  assert.equal(rememberedCamera([WEBCAM], 'OBS Virtual Camera'), null);
  assert.equal(rememberedCamera([WEBCAM, OBS], null), null);
});

test('a first use opens the browser\'s own choice and comes back with every camera named', async () => {
  const media = browser();
  const opened = await openLiveCamera(media, null, null);
  assert.deepEqual(media.state.asked, [{ video: true }]);
  assert.deepEqual(opened.cameras, [WEBCAM, OBS]);
  assert.deepEqual(opened.camera, WEBCAM);
  assert.deepEqual(media.state.stopped, []);
});

test('the camera picked on this visit is the one opened, ahead of the one remembered', async () => {
  const media = browser({ allowed: true });
  const opened = await openLiveCamera(media, OBS.id, WEBCAM.label);
  assert.deepEqual(media.state.asked, [exact(OBS.id)]);
  assert.deepEqual(opened.camera, OBS);
  // With nothing picked, the remembered one is opened directly when the browser already names its cameras.
  const again = browser({ allowed: true });
  assert.deepEqual((await openLiveCamera(again, null, OBS.label)).camera, OBS);
  assert.deepEqual(again.state.asked, [exact(OBS.id)]);
});

test('a remembered camera that can only be found after another has opened is swapped in, and the first is let go', async () => {
  const media = browser();
  const opened = await openLiveCamera(media, null, OBS.label);
  assert.deepEqual(media.state.asked, [{ video: true }, exact(OBS.id)]);
  assert.deepEqual(media.state.stopped, [WEBCAM.id]);
  assert.deepEqual(opened.camera, OBS);
  // If the remembered camera will not open after all, the one that did open stays on.
  const busy = browser({ fail: { [OBS.id]: 'NotReadableError' } });
  const kept = await openLiveCamera(busy, null, OBS.label);
  assert.deepEqual(kept.camera, WEBCAM);
  assert.deepEqual(busy.state.stopped, []);
  // A remembered camera that is no longer there changes nothing.
  const unplugged = browser({ cameras: [WEBCAM] });
  assert.deepEqual((await openLiveCamera(unplugged, null, OBS.label)).camera, WEBCAM);
  assert.deepEqual(unplugged.state.asked, [{ video: true }]);
});

test('a picked camera that has gone falls back to any camera, but a refusal is never asked twice', async () => {
  const gone = browser({ allowed: true, fail: { [OBS.id]: 'OverconstrainedError' } });
  const opened = await openLiveCamera(gone, OBS.id, null);
  assert.deepEqual(gone.state.asked, [exact(OBS.id), { video: true }]);
  assert.deepEqual(opened.camera, WEBCAM);

  for (const refusal of ['NotAllowedError', 'SecurityError', 'AbortError']) {
    const refused = browser({ allowed: true, fail: { [OBS.id]: refusal, any: refusal } });
    await assert.rejects(openLiveCamera(refused, OBS.id, null), { name: refusal });
    assert.deepEqual(refused.state.asked, [exact(OBS.id)], refusal);
  }
  // No camera at all is reported as it is.
  const none = browser({ fail: { any: 'NotFoundError' } });
  await assert.rejects(openLiveCamera(none, null, null), { name: 'NotFoundError' });
  // A browser that cannot list its cameras still opens one.
  const unlisted = browser();
  unlisted.enumerateDevices = async () => { throw new Error('not available'); };
  const blind = await openLiveCamera(unlisted, null, OBS.label);
  assert.deepEqual([blind.cameras, blind.camera, unlisted.state.asked], [[], null, [{ video: true }]]);
});

test('the last camera is remembered by name on this device, and a blocked or damaged store is harmless', () => {
  const kept = new Map();
  const storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); } };
  assert.equal(loadCameraChoice(storage), null);
  assert.equal(saveCameraChoice('OBS Virtual Camera', storage), true);
  assert.equal(kept.get(LIVE_CAMERA_STORAGE_KEY), 'OBS Virtual Camera');
  assert.equal(loadCameraChoice(storage), 'OBS Virtual Camera');
  // Nothing is kept for an empty or absurd name, and an oversized stored value is ignored.
  assert.equal(saveCameraChoice('', storage), false);
  assert.equal(saveCameraChoice('x'.repeat(201), storage), false);
  kept.set(LIVE_CAMERA_STORAGE_KEY, 'x'.repeat(5000));
  assert.equal(loadCameraChoice(storage), null);
  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.equal(loadCameraChoice(blocked), null);
  assert.equal(saveCameraChoice('OBS Virtual Camera', blocked), false);
  assert.equal(saveCameraChoice('OBS Virtual Camera', undefined), false);
});

test('a failed camera switch never falls back to another device', async () => {
  const media = browser({ allowed: true, fail: { [OBS.id]: 'NotReadableError' } });
  await assert.rejects(openLiveCamera(media, OBS.id, WEBCAM.label, { switchTo: OBS }), { name: 'NotReadableError' });
  assert.deepEqual(media.state.asked, [exact(OBS.id)]);
});

test('canceling a camera request stops a late stream before listing devices again', async () => {
  const media = browser();
  const controller = new AbortController();
  const open = media.getUserMedia;
  let release;
  let requested;
  const opening = new Promise(resolve => { requested = resolve; });
  media.getUserMedia = constraints => new Promise(resolve => {
    release = () => resolve(open(constraints));
    requested();
  });
  const pending = openLiveCamera(media, null, OBS.label, { signal: controller.signal });
  await opening;
  controller.abort();
  release();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(media.state.asked, [{ video: true }]);
  assert.deepEqual(media.state.stopped, [WEBCAM.id]);
});

test('the wall keeps its current texture until a replacement plays and detaches failed candidates', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { StageEngine } = await compiler.ssrLoadModule('/src/engine/StageEngine.ts');
  const engine = Object.create(StageEngine.prototype);
  engine.ledWallMats = [];
  engine.bindScreenTexture = () => {};
  const videos = [];
  const previousDocument = globalThis.document;
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  globalThis.document = {
    createElement() {
      const video = Object.assign(new EventTarget(), {
        paused: true, readyState: 2, currentTime: 1, srcObject: null,
        pause() { this.paused = true; },
        play() {
          return new Promise((resolve, reject) => {
            this.start = () => { this.paused = false; resolve(); };
            this.reject = reject;
          });
        },
      });
      videos.push(video);
      return video;
    },
  };
  const track = Object.assign(new EventTarget(), { readyState: 'live' });
  const request = new AbortController();
  const stream = {};
  const commits = [];
  const play = (candidate, signal = request.signal) => engine.playLiveScreen(candidate, track, signal, {
    onCommit: () => commits.push(engine.liveScreenTexture?.image.srcObject),
    onFailure: () => {},
  });
  const initial = play(stream);
  videos[0].start();
  await initial;
  videos[0].readyState = 1;
  assert.equal(engine.liveScreenTransport().playing, true);

  const failed = play({});
  assert.equal(videos[0].srcObject, stream);
  videos[1].dispatchEvent(new Event('error'));
  await assert.rejects(failed, { name: 'OperationError' });
  assert.equal(videos[1].srcObject, null);
  assert.equal(videos[0].srcObject, stream);
  assert.equal(engine.liveScreenTransport().playing, true);

  const canceled = new AbortController();
  const pending = play({}, canceled.signal);
  canceled.abort();
  await assert.rejects(pending);
  assert.equal(videos[2].srcObject, null);
  assert.equal(videos[0].srcObject, stream);

  const stalled = play({});
  t.mock.timers.tick(10_000);
  await assert.rejects(stalled, { name: 'OperationError' });
  assert.equal(videos[3].srcObject, null);
  assert.equal(videos[0].srcObject, stream);

  const replacement = {};
  const next = play(replacement);
  videos[4].start();
  let committedBeforeResume;
  queueMicrotask(() => queueMicrotask(() => {
    committedBeforeResume = commits.at(-1);
  }));
  await next;
  assert.equal(committedBeforeResume, replacement);
  assert.deepEqual(commits, [stream, replacement]);
  assert.equal(videos[0].srcObject, null);
  assert.equal(engine.liveScreenTransport().playing, true);
  engine.clearLiveScreen();
  assert.equal(videos[4].srcObject, null);
});
