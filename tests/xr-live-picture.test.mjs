// Sprint 105: the picture in the headset gets smaller when frames come late and sharper when there is time.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
});
after(() => server.close());
const { createXrLivePicture } = await server.ssrLoadModule('/src/xr/xrLivePicture.ts');
const { canResizeXrPicture, xrShowPicture } = await server.ssrLoadModule('/src/xr/audienceExperience.ts');

const FRAME = 1000 / 72;
const QUEST = xrShowPicture('standalone-low', true);

/** A headset with two eyes. It uses a new size from the next frame on, like the real one. */
function headset(picture, { listens = true, work = 2 } = {}) {
  const asked = [];
  const foveation = [];
  const view = { requestViewportScale(value) { asked.push(value); } };
  const eye = { viewport: { width: 1000 } };
  const renderer = { xr: { getReferenceSpace: () => ({}), setFoveation: value => foveation.push(value) } };
  const visit = { steady: true, now: 0, work, asked, foveation };
  const pacing = createXrLivePicture(renderer, { frameRate: 72 }, picture, () => visit.steady);
  const frame = { getViewerPose: () => ({ views: [view, view] }) };
  visit.pacing = pacing;
  visit.run = (frames, gap = FRAME) => {
    for (let i = 0; i < frames; i++) {
      visit.now += gap;
      if (listens && asked.length) eye.viewport.width = 1000 * asked.at(-1);
      pacing.begin(visit.now, frame, { cameras: [eye, eye] });
      pacing.end(visit.work);
    }
    return pacing.diagnostics();
  };
  return visit;
}

test('a Quest reserves the full size, starts at three quarters and gets sharper while frames are on time', () => {
  assert.deepEqual(QUEST, { framebufferScale: 1, foveation: 0.65, start: 0.75, top: 1, adapts: 'size' });
  const visit = headset(QUEST);
  const start = visit.run(20);
  assert.equal(start.liveScale, 'on');
  assert.equal(start.scale, 0.75);
  assert.deepEqual(visit.asked, [0.75, 0.75], 'one request per eye, not one per frame');
  assert.equal(visit.run(230).scale, 0.8);
  const end = visit.run(72 * 60);
  assert.equal(end.scale, 1);
  assert.equal(end.late, 0);
  assert.equal(end.lowestScale, 0.75);
});

test('late frames make the picture smaller at once, and the size that was too slow is not tried again for a minute', () => {
  const visit = headset(QUEST);
  visit.run(250);
  assert.equal(visit.pacing.diagnostics().scale, 0.8);
  visit.run(40);
  const slow = visit.run(4, FRAME * 2);
  assert.equal(slow.late, 4);
  assert.ok(Math.abs(slow.worstMs - FRAME * 2) < 1e-6);
  assert.equal(visit.run(2).scale, 0.7);
  assert.equal(visit.run(72 * 40).scale, 0.75, 'climbs back, but not to 0.8');
  assert.equal(visit.run(72 * 30).scale, 0.8, 'tries it again after a minute');
});

test('one hitch changes nothing, and the size never leaves its range', () => {
  const visit = headset(QUEST);
  visit.run(60);
  visit.run(1, 900);
  assert.equal(visit.run(30).scale, 0.75);
  assert.equal(visit.run(600, FRAME * 2).scale, 0.6);
});

test('a page that is too slow itself does not lose sharpness, and the report says so', () => {
  const visit = headset(QUEST, { work: 30 });
  const result = visit.run(600, FRAME * 3);
  assert.equal(result.scale, 0.75);
  assert.ok(result.lateByWork > 550);
  assert.ok(result.workMs > 29);
});

test('a browser that ignores the request gets softer edges instead', () => {
  const visit = headset(QUEST, { listens: false });
  const result = visit.run(20);
  assert.equal(result.liveScale, 'unsupported');
  assert.equal(result.scale, 1, 'every pixel is drawn');
  assert.deepEqual(visit.foveation, [1]);
  assert.ok(Math.abs(visit.run(300).foveation - 0.85) < 1e-9, 'sharper edges when there is time');
  assert.equal(visit.asked.length, 2, 'it is not asked again');
});

test('a browser without the function keeps its old size and only softens the edges', () => {
  const picture = xrShowPicture('standalone-low', false);
  assert.deepEqual(picture, { framebufferScale: 0.75, foveation: 0.65, start: 0.75, top: 0.75, adapts: 'edges' });
  const visit = headset(picture);
  assert.equal(visit.run(300).foveation, 0.65);
  const slow = visit.run(60, FRAME * 2);
  assert.equal(slow.liveScale, 'off');
  assert.equal(slow.scale, 0.75);
  assert.ok(slow.foveation > 0.65);
  assert.deepEqual(visit.asked, []);
});

test('a PC headset starts at the full size and asks for nothing until frames come late', () => {
  const visit = headset(xrShowPicture('pc-link-high', true));
  const start = visit.run(400);
  assert.equal(start.scale, 1);
  assert.equal(start.liveScale, 'checking');
  assert.deepEqual(visit.asked, []);
  visit.run(40, FRAME * 2);
  const slow = visit.run(10);
  assert.equal(slow.liveScale, 'on');
  assert.ok(slow.scale < 1);
});

test('a fixed picture never changes', () => {
  const visit = headset({ framebufferScale: 0.7, foveation: 0.65, start: 0.7, top: 0.7, adapts: 'nothing' });
  const result = visit.run(600, FRAME * 2);
  assert.equal(result.scale, 0.7);
  assert.equal(result.foveation, 0.65);
  assert.ok(result.late > 500);
});

test('seat changes and pauses do not count against the picture', () => {
  const visit = headset(QUEST);
  visit.run(60);
  visit.steady = false;
  assert.equal(visit.run(60, FRAME * 3).scale, 0.75, 'slow frames behind the fade are only counted');
  assert.equal(visit.pacing.diagnostics().late, 60);
  visit.steady = true;
  visit.pacing.pause();
  visit.now += 60_000;
  const back = visit.run(30);
  assert.equal(back.scale, 0.75);
  assert.equal(back.late, 60);
  assert.ok(back.worstMs < 100, 'taking the headset off is not a stall');
});

test('the size is only changed where the browser can do it', () => {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'XRView');
  try {
    delete globalThis.XRView;
    assert.equal(canResizeXrPicture('OculusBrowser/41.0'), false);
    globalThis.XRView = class { requestViewportScale() {} };
    assert.equal(canResizeXrPicture('OculusBrowser/41.0'), true);
    assert.equal(canResizeXrPicture('OculusBrowser/35.2'), false);
    assert.equal(canResizeXrPicture('Chrome/140'), true);
    globalThis.XRView = class {};
    assert.equal(canResizeXrPicture('Chrome/140'), false);
  } finally {
    if (had) Object.defineProperty(globalThis, 'XRView', had); else delete globalThis.XRView;
  }
});

test('Sprint 189: missing requestViewportScale on one or all views latches unsupported and softens edges once', () => {
  for (const views of [[{}, {}], [{ requestViewportScale() { assert.fail('must not call partial view'); } }, {}]]) {
    const foveation = [];
    const renderer = { xr: { getReferenceSpace: () => ({}), setFoveation: value => foveation.push(value) } };
    const pacing = createXrLivePicture(renderer, { frameRate: 72 }, QUEST, () => true);
    const frame = { getViewerPose: () => ({ views }) };
    const eye = { viewport: { width: 1000 } };
    for (let i = 1; i <= 20; i++) {
      pacing.begin(i * FRAME, frame, { cameras: [eye, eye] });
      pacing.end(2);
    }
    const diag = pacing.diagnostics();
    assert.equal(diag.liveScale, 'unsupported');
    assert.equal(diag.scale, 1);
    assert.equal(diag.lowestScale, 1);
    assert.deepEqual(foveation, [1]);
  }
});

test('Sprint 189: empty views wait without latching unsupported', () => {
  const foveation = [];
  const asked = [];
  const view = { requestViewportScale: value => asked.push(value) };
  const renderer = { xr: { getReferenceSpace: () => ({}), setFoveation: value => foveation.push(value) } };
  const pacing = createXrLivePicture(renderer, { frameRate: 72 }, QUEST, () => true);
  const eye = { viewport: { width: 1000 } };
  pacing.begin(FRAME, { getViewerPose: () => ({ views: [] }) }, { cameras: [eye, eye] });
  assert.equal(pacing.diagnostics().liveScale, 'checking');
  assert.deepEqual(foveation, []);
  eye.viewport.width = 750;
  for (let i = 2; i <= 5; i++) {
    pacing.begin(i * FRAME, { getViewerPose: () => ({ views: [view, view] }) }, { cameras: [eye, eye] });
    pacing.end(2);
  }
  assert.equal(pacing.diagnostics().liveScale, 'on');
  assert.deepEqual(asked, [0.75, 0.75]);
});

test('Sprint 189: throwing requestViewportScale latches unsupported cleanly on first frame and mid-session', () => {
  let calls = 0;
  const foveation = [];
  const view = { requestViewportScale() { calls++; throw new Error('rejected'); } };
  const renderer = { xr: { getReferenceSpace: () => ({}), setFoveation: value => foveation.push(value) } };
  const pacing = createXrLivePicture(renderer, { frameRate: 72 }, QUEST, () => true);
  const frame = { getViewerPose: () => ({ views: [view, view] }) };
  const eye = { viewport: { width: 1000 } };
  for (let i = 1; i <= 20; i++) {
    pacing.begin(i * FRAME, frame, { cameras: [eye, eye] });
    pacing.end(2);
  }
  assert.equal(calls, 1);
  assert.equal(pacing.diagnostics().liveScale, 'unsupported');
  assert.equal(pacing.diagnostics().scale, 1);
  assert.equal(pacing.diagnostics().lowestScale, 1);
  assert.deepEqual(foveation, [1]);

  // Mid-session throw after liveScale === 'on'
  let shouldThrow = false;
  let midCalls = 0;
  const midFoveation = [];
  const midView = {
    requestViewportScale(value) {
      midCalls++;
      if (shouldThrow) throw new Error('late rejection');
      midEye.viewport.width = 1000 * value;
    },
  };
  const midEye = { viewport: { width: 1000 } };
  const midRenderer = { xr: { getReferenceSpace: () => ({}), setFoveation: value => midFoveation.push(value) } };
  const midPacing = createXrLivePicture(midRenderer, { frameRate: 72 }, QUEST, () => true);
  const midFrame = { getViewerPose: () => ({ views: [midView, midView] }) };
  let now = 0;
  for (let i = 0; i < 20; i++) {
    now += FRAME;
    midPacing.begin(now, midFrame, { cameras: [midEye, midEye] });
    midPacing.end(2);
  }
  assert.equal(midPacing.diagnostics().liveScale, 'on');
  shouldThrow = true;
  const before = midCalls;
  for (let i = 0; i < 10; i++) {
    now += FRAME * 2;
    midPacing.begin(now, midFrame, { cameras: [midEye, midEye] });
    midPacing.end(2);
  }
  assert.equal(midCalls, before + 1);
  assert.equal(midPacing.diagnostics().liveScale, 'unsupported');
  assert.equal(midPacing.diagnostics().scale, 1);
  assert.deepEqual(midFoveation, [1]);
});

test('Sprint 189: consecutive pause() calls during tracking loss are idempotent and prevent stall spikes', () => {
  const visit = headset(QUEST);
  visit.run(20);
  visit.pacing.pause();
  visit.now += 20_000;
  visit.pacing.pause();
  visit.now += 20_000;
  const back = visit.run(10);
  assert.equal(back.late, 0);
  assert.ok(back.worstMs < 100);
});
