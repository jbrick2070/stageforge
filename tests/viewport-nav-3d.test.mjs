import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

let server;
let nav;

test.before(async () => {
  server = await createServer({
    root: process.cwd(),
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
    logLevel: 'silent',
  });
  nav = await server.ssrLoadModule('/src/engine/viewportNav3d.ts');
});

test.after(async () => {
  if (server) await server.close();
});

test('computeFlyVelocity maps WASD/Arrows/Q/E, cancels opposites, normalizes diagonals, and applies Shift sprint', () => {
  const { computeFlyVelocity, isNavFlightKey } = nav;
  assert.equal(isNavFlightKey('KeyW'), true);
  assert.equal(isNavFlightKey('KeyE'), true);
  assert.equal(isNavFlightKey('ArrowLeft'), true);
  assert.equal(isNavFlightKey('Space'), false);
  assert.equal(isNavFlightKey('KeyH'), false);

  const forward = computeFlyVelocity(new Set(['KeyW']), false);
  assert.equal(forward.forward, 16);
  assert.equal(forward.right, 0);
  assert.equal(forward.up, 0);

  const canceled = computeFlyVelocity(new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE']), false);
  assert.deepEqual(canceled, { forward: 0, right: 0, up: 0 });

  const diag = computeFlyVelocity(new Set(['KeyW', 'KeyD']), false);
  assert.ok(Math.abs(Math.hypot(diag.forward, diag.right) - 16) < 1e-6);

  const sprint = computeFlyVelocity(new Set(['KeyW', 'KeyE']), true);
  assert.equal(sprint.forward, 40);
  assert.equal(sprint.up, 30);
});

test('createViewportNav3d suppresses middle-click auto-scroll, toggles Shift modifiers, and cleans up on blur/dispose', () => {
  const { createViewportNav3d } = nav;
  const makeTarget = () => {
    const map = new Map();
    return {
      addEventListener(type, fn, opts) {
        const key = `${type}:${Boolean(opts)}`;
        if (!map.has(key)) map.set(key, new Set());
        map.get(key).add(fn);
      },
      removeEventListener(type, fn, opts) {
        map.get(`${type}:${Boolean(opts)}`)?.delete(fn);
      },
      dispatch(type, event, capture = false) {
        for (const fn of map.get(`${type}:${capture}`) ?? []) fn(event);
      },
      listenerCount() {
        let total = 0;
        for (const set of map.values()) total += set.size;
        return total;
      },
    };
  };

  const container = makeTarget();
  const fakeWindow = makeTarget();
  const fakeDocument = { ...makeTarget(), hidden: false };
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;

  const mods = [];
  let orthoOrXr = false;
  const engine = {
    isOrthoOrXrActive: () => orthoOrXr,
    setOrbitDragModifiers: (shiftLift) => mods.push(shiftLift),
    flyCamera: () => {},
  };

  try {
    globalThis.window = fakeWindow;
    globalThis.document = fakeDocument;
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => {};

    const controller = createViewportNav3d(container, engine);
    assert.equal(controller.isNavigationButtonHeld(), false);

    // Middle mousedown suppresses browser auto-scroll.
    let prevented = false;
    container.dispatch('mousedown', { button: 1, preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);

    // Middle pointerdown enables orbit navigation without Shift lift.
    container.dispatch('pointerdown', { pointerType: 'mouse', button: 1, shiftKey: false }, true);
    assert.equal(controller.isNavigationButtonHeld(), true);
    assert.equal(mods.at(-1), false);

    // Holding Shift switches to vertical/screen-space elevation lift cleanly.
    fakeWindow.dispatch('keydown', { key: 'Shift', code: 'ShiftLeft', target: null }, true);
    assert.equal(mods.at(-1), true);

    // Blur clears held button state and resets modifiers.
    fakeWindow.dispatch('blur', {});
    assert.equal(controller.isNavigationButtonHeld(), false);
    assert.equal(mods.at(-1), false);

    // Ortho/XR disables navigation cleanly.
    orthoOrXr = true;
    container.dispatch('pointerdown', { pointerType: 'mouse', button: 1, shiftKey: false }, true);
    assert.equal(controller.isNavigationButtonHeld(), false);

    controller.dispose();
    assert.equal(container.listenerCount(), 0);
    assert.equal(fakeWindow.listenerCount(), 0);
    assert.equal(fakeDocument.listenerCount(), 0);
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancel;
  }
});
