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
  const { computeFlyVelocity, isDirectFlightKey, isNavFlightKey } = nav;
  assert.equal(isNavFlightKey('KeyW'), true);
  assert.equal(isNavFlightKey('KeyE'), true);
  assert.equal(isNavFlightKey('ArrowLeft'), true);
  assert.equal(isNavFlightKey('Space'), false);
  assert.equal(isNavFlightKey('KeyH'), false);

  // Direct hands-free Planet Zoo flight: WASD + Q/E + Up/Down work without holding mouse buttons,
  // while Shift+S (Strobe), Shift+D (Motor Drop), and ArrowLeft/ArrowRight (Cue Back/GO) stay untouched.
  assert.equal(isDirectFlightKey('KeyW', false), true);
  assert.equal(isDirectFlightKey('KeyW', true), true);
  assert.equal(isDirectFlightKey('KeyA', false), true);
  assert.equal(isDirectFlightKey('KeyS', false), true);
  assert.equal(isDirectFlightKey('KeyS', true), false);
  assert.equal(isDirectFlightKey('KeyD', false), true);
  assert.equal(isDirectFlightKey('KeyD', true), false);
  assert.equal(isDirectFlightKey('KeyQ', false), true);
  assert.equal(isDirectFlightKey('KeyE', true), true);
  assert.equal(isDirectFlightKey('ArrowUp', false), true);
  assert.equal(isDirectFlightKey('ArrowDown', false), true);
  assert.equal(isDirectFlightKey('ArrowLeft', false), false);
  assert.equal(isDirectFlightKey('ArrowRight', false), false);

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

test('createViewportNav3d supports direct Planet Zoo WASD/Q/E flight without mouse hold, preserves DL18 bumps & cue arrows, and handles mouse-held nav cleanly', () => {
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
    constructor(kind = 'div') {
      this.kind = kind;
      this.isContentEditable = kind === 'editable';
    }
    closest(selector) {
      if (this.kind === 'editable' || this.kind === 'text-input') {
        if (selector.includes('textarea') || selector.includes('input')) return this;
      }
      if (this.kind === 'slider') {
        if (selector.includes('input[type=range]') || selector.includes('input:not([type=button])')) return this;
      }
      if (this.kind === 'select' && selector.includes('select')) return this;
      if (this.kind === 'dialog-btn' && selector.includes('[role=dialog]')) return this;
      if (this.kind === 'no-fly' && selector.includes('[data-no-fly]')) return this;
      return null;
    }
  }

  const container = makeTarget();
  const fakeWindow = makeTarget();
  let modalOpen = false;
  let activeElement = null;
  const fakeDocument = {
    ...makeTarget(),
    hidden: false,
    get activeElement() { return activeElement; },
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

    // 0. Direct hands-free flight (NO mouse button held!): E straight up, Q straight down, WASD forward/back/left/right.
    let directPrevented = false;
    fakeWindow.dispatch('keydown', { key: 'e', code: 'KeyE', shiftKey: false, target: null, preventDefault: () => { directPrevented = true; } }, true);
    assert.equal(directPrevented, true);
    assert.equal(rafQueue.size, 1);
    pumpRaf(25);
    assert.equal(flyCalls.length, 1);
    assert.equal(flyCalls[0].forward, 0);
    assert.equal(flyCalls[0].right, 0);
    assert.ok(Math.abs(flyCalls[0].up - 0.3) < 1e-6); // 16 * 0.75 * 0.025 = 0.3m straight up
    fakeWindow.dispatch('keyup', { key: 'e', code: 'KeyE' });
    assert.equal(rafQueue.size, 0);

    // Direct Q straight down + Shift sprint (no mouse hold) -> -0.75m in 25ms
    fakeWindow.dispatch('keydown', { key: 'Q', code: 'KeyQ', shiftKey: true, target: null, preventDefault: () => {} }, true);
    pumpRaf(25);
    assert.ok(Math.abs(flyCalls.at(-1).up - (-0.75)) < 1e-6);
    fakeWindow.dispatch('keyup', { key: 'Q', code: 'KeyQ' });

    // Direct W/A/S/D without mouse hold moves cleanly even when a range slider is focused,
    // while ArrowUp/ArrowDown do NOT steal focus from a range slider!
    const slider = new FakeHTMLElement('slider');
    let sliderArrowPrevented = false;
    fakeWindow.dispatch('keydown', { key: 'ArrowUp', code: 'ArrowUp', shiftKey: false, target: slider, preventDefault: () => { sliderArrowPrevented = true; } }, true);
    assert.equal(sliderArrowPrevented, false);
    assert.equal(rafQueue.size, 0);

    let sliderWPrevented = false;
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', shiftKey: false, target: slider, preventDefault: () => { sliderWPrevented = true; } }, true);
    assert.equal(sliderWPrevented, true);
    fakeWindow.dispatch('keyup', { key: 'w', code: 'KeyW' });

    // Shift+S (Strobe), Shift+D (Motor Drop), and ArrowLeft/ArrowRight (Cue Back/GO) are NOT intercepted without mouse hold.
    let reservedPrevented = false;
    const markReserved = () => { reservedPrevented = true; };
    fakeWindow.dispatch('keydown', { key: 'S', code: 'KeyS', shiftKey: true, target: null, preventDefault: markReserved }, true);
    fakeWindow.dispatch('keydown', { key: 'D', code: 'KeyD', shiftKey: true, target: null, preventDefault: markReserved }, true);
    fakeWindow.dispatch('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', shiftKey: false, target: null, preventDefault: markReserved }, true);
    fakeWindow.dispatch('keydown', { key: 'ArrowRight', code: 'ArrowRight', shiftKey: false, target: null, preventDefault: markReserved }, true);
    assert.equal(reservedPrevented, false);
    assert.equal(rafQueue.size, 0);

    // R11-M6: Hold Shift+S, release Shift first, keep S held (repeat: true) -> MUST NOT start camera flight!
    let repeatPrevented = false;
    fakeWindow.dispatch('keydown', { key: 'Shift', code: 'ShiftLeft', shiftKey: true, repeat: false, target: null, preventDefault: () => {} }, true);
    fakeWindow.dispatch('keydown', { key: 'S', code: 'KeyS', shiftKey: true, repeat: false, target: null, preventDefault: () => { repeatPrevented = true; } }, true);
    fakeWindow.dispatch('keyup', { key: 'Shift', code: 'ShiftLeft' });
    fakeWindow.dispatch('keydown', { key: 's', code: 'KeyS', shiftKey: false, repeat: true, target: null, preventDefault: () => { repeatPrevented = true; } }, true);
    fakeWindow.dispatch('keyup', { key: 's', code: 'KeyS' });
    assert.equal(repeatPrevented, false);
    assert.equal(rafQueue.size, 0);

    // R11-M7: Holding W then opening a modal/dialog cancels active flight on next rAF (0 motion);
    // focusing a button inside `[role=dialog]` also cancels active flight and blocks new keys!
    flyCalls.length = 0;
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', shiftKey: false, repeat: false, target: null, preventDefault: () => {} }, true);
    assert.equal(rafQueue.size, 1);
    modalOpen = true;
    pumpRaf(25);
    assert.equal(flyCalls.length, 0);
    assert.equal(rafQueue.size, 0);
    modalOpen = false;

    const dialogBtn = new FakeHTMLElement('dialog-btn');
    let dialogBtnPrevented = false;
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', shiftKey: false, repeat: false, target: dialogBtn, preventDefault: () => { dialogBtnPrevented = true; } }, true);
    assert.equal(dialogBtnPrevented, false);
    assert.equal(rafQueue.size, 0);

    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', shiftKey: false, repeat: false, target: null, preventDefault: () => {} }, true);
    assert.equal(rafQueue.size, 1);
    activeElement = dialogBtn;
    fakeDocument.dispatch('focusin', { target: dialogBtn });
    assert.equal(rafQueue.size, 0);
    activeElement = null;
    flyCalls.length = 0;

    // R12-L2: Holding ArrowUp then focusing a range slider MUST stop ArrowUp flight and let repeated ArrowUp pass to slider!
    const rangeSlider = new FakeHTMLElement('slider');
    fakeWindow.dispatch('keydown', { key: 'ArrowUp', code: 'ArrowUp', shiftKey: false, repeat: false, target: null, preventDefault: () => {} }, true);
    assert.equal(rafQueue.size, 1);
    activeElement = rangeSlider;
    fakeDocument.dispatch('focusin', { target: rangeSlider });
    assert.equal(rafQueue.size, 0);
    let sliderRepeatPrevented = false;
    fakeWindow.dispatch('keydown', { key: 'ArrowUp', code: 'ArrowUp', shiftKey: false, repeat: true, target: rangeSlider, preventDefault: () => { sliderRepeatPrevented = true; } }, true);
    assert.equal(sliderRepeatPrevented, false);
    activeElement = null;
    flyCalls.length = 0;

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
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', shiftKey: false, target: null, preventDefault: () => { keyPrevented = true; } }, true);
    assert.equal(keyPrevented, true);
    assert.equal(rafQueue.size, 1);

    // Pump 25ms -> 16 m/s * 0.025s = 0.4 m forward.
    pumpRaf(25);
    assert.equal(flyCalls.length, 1);
    assert.ok(Math.abs(flyCalls[0].forward - 0.4) < 1e-6);

    // Press Shift mid-drag -> modifiers stay locked (still only 1 mod entry!), flight sprints 2.5x!
    fakeWindow.dispatch('keydown', { key: 'Shift', code: 'ShiftLeft', shiftKey: true, target: null, preventDefault: () => {} }, true);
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

    // 3. Guards: ctrl/meta/alt, editable target, text input, select, and open modal block flight keys.
    const editable = new FakeHTMLElement('editable');
    const textInput = new FakeHTMLElement('text-input');
    const selectEl = new FakeHTMLElement('select');
    let blockedPrevented = false;
    const markPrevent = () => { blockedPrevented = true; };
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', ctrlKey: true, target: null, preventDefault: markPrevent }, true);
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', altKey: true, target: null, preventDefault: markPrevent }, true);
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', metaKey: true, target: null, preventDefault: markPrevent }, true);
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', target: editable, preventDefault: markPrevent }, true);
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', target: textInput, preventDefault: markPrevent }, true);
    fakeWindow.dispatch('keydown', { key: 'w', code: 'KeyW', target: selectEl, preventDefault: markPrevent }, true);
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

    // Keys from inside [data-no-fly] do not fly the camera
    flyCalls.length = 0;
    const noFlyTarget = new FakeHTMLElement('no-fly');
    for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown']) {
      let prevented = false;
      fakeWindow.dispatch('keydown', { code, key: code, shiftKey: false, target: noFlyTarget, preventDefault() { prevented = true; } });
      assert.equal(prevented, false);
    }
    pumpRaf(100);
    assert.equal(flyCalls.length, 0);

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
