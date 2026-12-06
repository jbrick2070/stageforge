import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

let server;
let nav;

test.before(async () => {
  server = await createServer({
    configFile: false,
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

test('createViewportNav3d drives rAF flight with dt capping, locks drag modifiers, respects all guards, and cleans up cleanly', () => {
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

  class FakeHTMLElement {
    constructor(editable = false) {
      this.isContentEditable = editable;
    }
    closest() {
      return this.isContentEditable ? this : null;
    }
  }

  const container = makeTarget();
  const fakeWindow = makeTarget();
  let modalOpen = false;
  const fakeDocument = {
    ...makeTarget(),
    hidden: false,
    querySelector: (selector) => (modalOpen && selector.includes('dialog') ? {} : null),
  };

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHtmlElement = globalThis.HTMLElement;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  const prevPerfNow = performance.now.bind(performance);

  let nowMs = 1000;
  let nextRafId = 1;
  const rafQueue = new Map();
  const mods = [];
  const flyCalls = [];
  let orthoOrXr = false;

  const engine = {
    isOrthoOrXrActive: () => orthoOrXr,
    setOrbitDragModifiers: (shiftLift) => mods.push(shiftLift),
    flyCamera: (forward, right, up) => flyCalls.push({ forward, right, up }),
  };

  const pumpRaf = (deltaMs) => {
    nowMs += deltaMs;
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of entries) cb(nowMs);
  };

  try {
    globalThis.window = fakeWindow;
    globalThis.document = fakeDocument;
    globalThis.HTMLElement = FakeHTMLElement;
    performance.now = () => nowMs;
    globalThis.requestAnimationFrame = (cb) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    };
    globalThis.cancelAnimationFrame = (id) => {
      rafQueue.delete(id);
    };

    const controller = createViewportNav3d(container, engine);
    assert.equal(controller.isNavigationButtonHeld(), false);

    // 1. Middle mousedown & auxclick suppress browser auto-scroll.
    let mousedownPrevented = false;
    let auxPrevented = false;
    container.dispatch('mousedown', { button: 1, preventDefault: () => { mousedownPrevented = true; } });
    container.dispatch('auxclick', { button: 1, preventDefault: () => { auxPrevented = true; } });
    assert.equal(mousedownPrevented, true);
    assert.equal(auxPrevented, true);

    // 2. Right-drag without Shift locks floor-pan modifier; pressing Shift mid-drag boosts sprint
    //    WITHOUT flipping setOrbitDragModifiers to vertical lift mid-gesture!
    container.dispatch('pointerdown', { pointerType: 'mouse', button: 2, shiftKey: false }, true);
    assert.equal(controller.isNavigationButtonHeld(), true);
    assert.deepEqual(mods, [false]);

    let keyPrevented = false;
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', target: null, preventDefault: () => { keyPrevented = true; } }, true);
    assert.equal(keyPrevented, true);
    assert.equal(rafQueue.size, 1);

    // Pump 25ms -> 16 m/s * 0.025s = 0.4 m forward.
    pumpRaf(25);
    assert.equal(flyCalls.length, 1);
    assert.ok(Math.abs(flyCalls[0].forward - 0.4) < 1e-6);

    // Press Shift mid-drag -> modifiers stay locked (still only 1 mod entry!), flight sprints 2.5x!
    fakeWindow.dispatch('keydown', { key: 'Shift', code: 'ShiftLeft', target: null, preventDefault: () => {} }, true);
    assert.deepEqual(mods, [false]);
    // Pump 250ms -> dt capped to 0.05s => 40 m/s * 0.05s = 2.0 m forward!
    pumpRaf(250);
    assert.equal(flyCalls.length, 2);
    assert.ok(Math.abs(flyCalls[1].forward - 2.0) < 1e-6);

    // Pressing Escape does not break active held navigation.
    fakeWindow.dispatch('keydown', { key: 'Escape', code: 'Escape', target: null, preventDefault: () => {} }, true);
    assert.equal(controller.isNavigationButtonHeld(), true);

    // Keyup stops rAF cleanly when no flight keys remain.
    fakeWindow.dispatch('keyup', { key: 'w', code: 'KeyW' });
    assert.equal(rafQueue.size, 0);
    fakeWindow.dispatch('keyup', { key: 'Shift', code: 'ShiftLeft' });

    // 3. Guards: ctrl/meta/alt, editable target, and open modal block flight keys.
    const editable = new FakeHTMLElement(true);
    let blockedPrevented = false;
    const markPrevent = () => { blockedPrevented = true; };
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', ctrlKey: true, target: null, preventDefault: markPrevent }, true);
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', altKey: true, target: null, preventDefault: markPrevent }, true);
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', metaKey: true, target: null, preventDefault: markPrevent }, true);
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', target: editable, preventDefault: markPrevent }, true);
    modalOpen = true;
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', target: null, preventDefault: markPrevent }, true);
    modalOpen = false;
    assert.equal(blockedPrevented, false);
    assert.equal(rafQueue.size, 0);

    // Release Right button, start Shift+Middle lift, then test pointercancel & visibilitychange cleanup.
    fakeWindow.dispatch('pointerup', { pointerType: 'mouse', button: 2 });
    assert.equal(controller.isNavigationButtonHeld(), false);

    container.dispatch('pointerdown', { pointerType: 'mouse', button: 1, shiftKey: true }, true);
    assert.equal(mods.at(-1), true);
    fakeWindow.dispatch('pointercancel', {});
    assert.equal(controller.isNavigationButtonHeld(), false);
    assert.equal(mods.at(-1), false);

    container.dispatch('pointerdown', { pointerType: 'mouse', button: 1, shiftKey: false }, true);
    fakeDocument.hidden = true;
    fakeDocument.dispatch('visibilitychange', {});
    assert.equal(controller.isNavigationButtonHeld(), false);
    fakeDocument.hidden = false;

    // Blur clears held button state.
    container.dispatch('pointerdown', { pointerType: 'mouse', button: 1, shiftKey: true }, true);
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
    globalThis.HTMLElement = prevHtmlElement;
    performance.now = prevPerfNow;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancel;
  }
});
