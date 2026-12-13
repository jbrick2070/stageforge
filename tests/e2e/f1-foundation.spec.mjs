import { expect, test } from '@playwright/test';

/**
 * Wave F1 foundation (VIRTUAL PREVIEW — NOT A FIRING / FLIGHT SYSTEM):
 *  - empty lazy runtime load + dispose; far clip stays 220 m (and extends/restores with environment.farClipM)
 *  - stub-emitter blackout: readPixels = 0 for the spectacle layer and full-scene pixel parity (FL4)
 *  - FL12: renderer.info.programs stays stable across blackout / master / re-prepare churn
 *  - Spectacle console tab: place, move, Undo/Redo, status badge
 */
const POLL = { timeout: 25_000 };

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

async function openStudio(page) {
  await page.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe?.getOfflineSessionHost?.())), POLL).toBe(true);
}

test('F1 lazy spectacle runtime: empty load/dispose, far clip, stub blackout readPixels = 0 + parity, stable programs @safety', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await openStudio(page);

  const result = await page.evaluate(async () => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    const out = {};
    out.initialFar = engine.camera.far;
    out.loadedBeforeAnyDoc = Boolean(engine.spectacle);
    await engine.setSpectacleDocument(null);
    out.loadedAfterNull = Boolean(engine.spectacle);

    // Empty (non-null) document: the runtime lazy-loads, stays inactive, and disposes cleanly.
    await engine.setSpectacleDocument({ mode: 'preview-only', version: 1, seed: 1 });
    const empty = engine.spectacle;
    out.emptyLoaded = Boolean(empty);
    out.emptyActive = empty.isActive();
    out.emptyStats = empty.getStats();
    out.rootInScene = engine.scene.children.some((c) => c.name === 'stageforge-spectacle');
    empty.dispose();
    out.rootAfterDispose = engine.scene.children.some((c) => c.name === 'stageforge-spectacle');
    out.farAfterEmpty = engine.camera.far;
    engine.spectacle = undefined;

    // Far clip: extended by environment.farClipM, restored to 220 when cleared.
    const env = { kind: 'lagoon-night', widthM: 200, depthM: 200, waterLevelM: 0, farClipM: 900 };
    await engine.setSpectacleDocument({ mode: 'preview-only', version: 1, seed: 1, environment: env });
    out.farExtended = engine.camera.far;
    await engine.setSpectacleDocument({ mode: 'preview-only', version: 1, seed: 1 });
    out.farRestored = engine.camera.far;

    // Stub emitter directly in front of the camera.
    const runtime = engine.spectacle;
    const renderer = engine.renderer;
    const gl = renderer.getContext();
    const cam = engine.camera;
    const dir = cam.getWorldDirection(cam.position.clone());
    const at = cam.position.clone().addScaledVector(dir, 6);
    const stub = runtime.registerTestStubEmitter({ rgb: [1, 1, 1], intensity: 1, positionM: [at.x, at.y, at.z], sizeM: 4 });
    stub.mesh.lookAt(cam.position);

    const prevTarget = renderer.getRenderTarget();
    const prevClear = renderer.getClearColor(cam.position.clone().set(0, 0, 0)).clone?.() ?? null;
    const prevAlpha = renderer.getClearAlpha();
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const read = (object) => {
      renderer.setRenderTarget(null);
      renderer.setClearColor(0x000000, 0);
      renderer.render(object, cam);
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px;
    };
    const sum = (px) => { let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i] + px[i + 1] + px[i + 2]; return s; };

    // Spectacle layer only: lit when open, exactly 0 under blackout.
    runtime.evaluate(1000, 1 / 60, false);
    out.layerLit = sum(read(runtime.getGroup()));
    runtime.evaluate(1016, 1 / 60, true);
    out.layerBlackout = sum(read(runtime.getGroup()));

    // Full-scene parity: blackout with the stub registered == blackout without it.
    const withStub = read(engine.scene);
    stub.dispose();
    runtime.evaluate(1032, 1 / 60, true);
    const withoutStub = read(engine.scene);
    let diff = 0;
    for (let i = 0; i < withStub.length; i++) if (withStub[i] !== withoutStub[i]) diff++;
    out.parityDiff = diff;

    // FL12: no shader program churn from blackout / master / re-prepare / marker toggles.
    const doc = {
      mode: 'preview-only', version: 1, seed: 1,
      flames: [{ id: 'flame-1', kind: 'projector', positionM: [0, 0, 2], yawDeg: 0, pitchDeg: 0, nozzleCount: 1 }],
    };
    await engine.setSpectacleDocument(doc);
    const stub2 = runtime.registerTestStubEmitter({ rgb: [1, 0.5, 0.2], intensity: 1, positionM: [at.x, at.y, at.z], sizeM: 2 });
    for (let i = 0; i < 4; i++) { runtime.evaluate(2000 + i * 16, 1 / 60, false); read(engine.scene); }
    const programsBefore = renderer.info.programs?.length ?? -1;
    for (let i = 0; i < 30; i++) {
      engine.spectacleMaster = i % 3 === 0 ? 0 : 1;
      runtime.evaluate(3000 + i * 16, 1 / 60, i % 2 === 0);
      if (i % 10 === 0) await engine.setSpectacleDocument(structuredClone(doc));
      read(engine.scene);
    }
    engine.spectacleMaster = 1;
    out.programsBefore = programsBefore;
    out.programsAfter = renderer.info.programs?.length ?? -1;
    stub2.dispose();

    renderer.setRenderTarget(prevTarget);
    if (prevClear) renderer.setClearColor(prevClear, prevAlpha);
    await engine.setSpectacleDocument(null);
    out.activeAfterClear = engine.spectacle.isActive();
    return out;
  });

  expect(result.initialFar).toBe(220);
  expect(result.loadedBeforeAnyDoc).toBe(false);
  expect(result.loadedAfterNull).toBe(false);
  expect(result.emptyLoaded).toBe(true);
  expect(result.emptyActive).toBe(false);
  expect(result.emptyStats).toMatchObject({ active: false, fixtures: 0, markers: 0 });
  expect(result.rootInScene).toBe(true);
  expect(result.rootAfterDispose).toBe(false);
  expect(result.farAfterEmpty).toBe(220);
  expect(result.farExtended).toBe(900);
  expect(result.farRestored).toBe(220);
  expect(result.layerLit).toBeGreaterThan(0);
  expect(result.layerBlackout).toBe(0);
  expect(result.parityDiff).toBe(0);
  expect(result.programsBefore).toBeGreaterThan(0);
  expect(result.programsAfter).toBe(result.programsBefore);
  expect(result.activeAfterClear).toBe(false);
  expect(errors).toEqual([]);
});

test('H1 operator blackout with a placed fixture + lit stub emitter skips the scene render and reads back raw 0 @safety', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await openStudio(page);

  const result = await page.evaluate(async () => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    const renderer = engine.renderer;
    const gl = renderer.getContext();
    const silentAudio = {
      playing: false, source: 'none', trackName: 'H1 Blackout', energy: 0, bass: 0, mid: 0, high: 0,
      beat: false, beatPulse: 0, drop: false, spectrum: new Float32Array(32),
    };
    const out = {};
    // A placed spectacle fixture (marker) plus a lit stub emitter right in front of the camera.
    await engine.setSpectacleDocument({
      mode: 'preview-only', version: 1, seed: 1,
      flames: [{ id: 'flame-1', kind: 'projector', positionM: [0, 0, 2], yawDeg: 0, pitchDeg: 0, nozzleCount: 1 }],
    });
    const runtime = engine.spectacle;
    const cam = engine.camera;
    const dir = cam.getWorldDirection(cam.position.clone());
    const at = cam.position.clone().addScaledVector(dir, 6);
    const stub = runtime.registerTestStubEmitter({ rgb: [1, 1, 1], intensity: 1, positionM: [at.x, at.y, at.z], sizeM: 4 });
    stub.mesh.lookAt(cam.position);
    // Raw readback of the default framebuffer in the same task as the frame (before compositing clears it).
    const rawSum = () => {
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const px = new Uint8Array(w * h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let s = 0;
      for (let i = 0; i < px.length; i += 4) s += px[i] + px[i + 1] + px[i + 2];
      return s;
    };
    try {
      out.renderedOpen = engine.renderOfflineFrame(1000, silentAudio, 1 / 60);
      out.lastOpen = engine.lastFrameRenderedScene;
      out.sumOpen = rawSum();
      out.spectacleActive = runtime.isActive();
      engine.setOperatorBlackout(true);
      out.renderedBlackout = engine.renderOfflineFrame(1016, silentAudio, 1 / 60);
      out.lastBlackout = engine.lastFrameRenderedScene;
      out.sumBlackout = rawSum();
      out.emittingBlackout = runtime.isEmitting();
    } finally {
      engine.setOperatorBlackout(false);
      stub.dispose();
      await engine.setSpectacleDocument(null);
    }
    return out;
  });

  expect(result.spectacleActive).toBe(true);
  expect(result.renderedOpen).toBe(true);
  expect(result.lastOpen).toBe(true);
  expect(result.sumOpen).toBeGreaterThan(0);
  expect(result.renderedBlackout).toBe(false);
  expect(result.lastBlackout).toBe(false);
  expect(result.sumBlackout).toBe(0);
  expect(result.emittingBlackout).toBe(false);
  expect(errors).toEqual([]);
});

test('F1 Spectacle tab: banner, place a fixture, move it, Undo/Redo, and the status badge', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await openStudio(page);

  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
  await expect(page.getByTestId('spectacle-panel')).toBeVisible(POLL);
  await expect(page.getByTestId('spectacle-preview-banner')).toHaveText('VIRTUAL PREVIEW — NOT A FIRING / FLIGHT SYSTEM');
  await expect(page.getByTestId('spectacle-add-flame')).toContainText('0/64');
  await expect(page.getByTestId('spectacle-add-drones')).toContainText('0/2048');

  const markerX = () => page.evaluate(() => {
    const runtime = window.stageforgeProbe.getOfflineSessionHost().spectacle;
    if (!runtime) return null;
    let x = null;
    runtime.getGroup().traverse((o) => { if (o.name === 'spectacle-marker:flame:flame-1') x = o.position.x; });
    return x;
  });

  // Place.
  await page.getByTestId('spectacle-add-flame').click();
  await expect(page.getByTestId('spectacle-fixture-flame-1')).toBeVisible(POLL);
  await expect(page.getByTestId('spectacle-add-flame')).toContainText('1/64');
  await expect(page.getByTestId('spectacle-badge')).toContainText('1 fixtures', POLL);
  await expect(page.getByTestId('spectacle-badge')).toContainText('1 markers', POLL);
  await expect.poll(markerX, POLL).toBe(0);

  // Move via the inspector (one undoable edit).
  const x = page.getByTestId('spectacle-pos-x');
  await x.fill('3');
  await x.press('Enter');
  await expect.poll(markerX, POLL).toBe(3);

  // Gizmo attach is accepted for the selected fixture — and really attached in the engine (L6).
  const gizmo = () => page.evaluate(() => {
    const d = window.stageforgeProbe.getOfflineSessionHost().gizmoDiagnostics();
    return { attached: d.attached, mode: d.mode, targetKey: d.targetKey };
  });
  await page.getByTestId('spectacle-gizmo-move').click();
  await expect.poll(gizmo, POLL).toEqual({ attached: true, mode: 'translate', targetKey: 'spectacle:flame:flame-1' });
  await page.waitForTimeout(1200); // two status-badge samples: the panel must NOT see a detach and clear its toggle
  expect(await gizmo()).toMatchObject({ attached: true, targetKey: 'spectacle:flame:flame-1' });
  await page.getByTestId('spectacle-gizmo-move').click();
  await expect.poll(async () => (await gizmo()).attached, POLL).toBe(false);

  // Undo / Redo through the document history.
  const undo = page.getByRole('button', { name: 'Undo document edit', exact: true });
  const redo = page.getByRole('button', { name: 'Redo document edit', exact: true });
  await undo.click();
  await expect.poll(markerX, POLL).toBe(0);
  await redo.click();
  await expect.poll(markerX, POLL).toBe(3);
  await undo.click();
  await undo.click();
  await expect(page.getByTestId('spectacle-fixture-flame-1')).toHaveCount(0, POLL);
  await expect(page.getByTestId('spectacle-badge')).toContainText('0 fixtures', POLL);
  await redo.click();
  await expect(page.getByTestId('spectacle-fixture-flame-1')).toBeVisible(POLL);

  // H5: sequence a program on the (blank) take — Add to timeline at 5 s, start at the playhead, then unbind.
  await page.getByTestId('spectacle-add-program').click();
  await expect(page.getByTestId('spectacle-add-to-timeline')).toBeEnabled(POLL);
  await page.getByTestId('spectacle-at-seconds').fill('5');
  await page.getByTestId('spectacle-add-to-timeline').click();
  await expect(page.getByTestId('spectacle-seq-5000')).toContainText('00:05', POLL);
  await expect(page.getByTestId('spectacle-seq-5000')).toContainText('Program 1');
  await page.getByTestId('spectacle-start-playhead').click();
  await expect(page.getByTestId('spectacle-sequencer').locator('[data-testid^="spectacle-seq-"]')).toHaveCount(2, POLL);

  // Wave G2: Shared TimelineOverview verifies accessible names (00:05 / 00:00), marker seek, inert empty-rail click,
  // unclipped keyboard focus ring, and keyboard marker activation.
  const specOverview = page.getByTestId('spectacle-timeline-overview');
  await expect(specOverview).toBeVisible(POLL);
  await expect(specOverview).toHaveAttribute('aria-label', 'Spectacle timeline overview');
  expect(await specOverview.evaluate((el) => getComputedStyle(el).overflow)).toBe('visible');
  const specPlayhead = page.getByTestId('spectacle-timeline-overview-playhead');
  const m5 = specOverview.getByRole('button', { name: /00:05 · Program 1/ });
  const m0 = specOverview.getByRole('button', { name: /00:00 · Program 1/ });
  await expect(m5).toBeVisible(POLL);
  await expect(m0).toBeVisible(POLL);
  await m5.click();
  await expect.poll(() => specPlayhead.evaluate((el) => parseFloat(el.style.left)), POLL).toBeCloseTo((5000 / 60000) * 100, 1);
  // Empty-rail click at midpoint (50%) must stay inert and preserve playhead at 5 s (8.33%).
  const railBox = await specOverview.boundingBox();
  expect(railBox).not.toBeNull();
  await page.mouse.click(railBox.x + railBox.width * 0.5, railBox.y + railBox.height * 0.5);
  await expect.poll(() => specPlayhead.evaluate((el) => parseFloat(el.style.left)), POLL).toBeCloseTo((5000 / 60000) * 100, 1);
  // Keyboard navigation onto the 00:00 marker must show a visible unclipped focus ring and seek playhead back to 0%.
  await m5.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(m0).toBeFocused();
  expect(await m0.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
  await page.keyboard.press('Enter');
  await expect.poll(() => specPlayhead.evaluate((el) => parseFloat(el.style.left)), POLL).toBeCloseTo(0, 1);

  await page.getByTestId('spectacle-seq-5000').getByRole('button', { name: 'Unbind' }).click();
  await expect(page.getByTestId('spectacle-seq-5000')).toHaveCount(0, POLL);
  await expect(page.getByTestId('spectacle-sequencer').locator('[data-testid^="spectacle-seq-"]')).toHaveCount(1);

  expect(errors).toEqual([]);
});

// The session's first gizmo attaches only after its code chunk loads; hold that chunk back.
async function openSpectacleWithSlowGizmoCode(page) {
  const loads = [];
  await page.route(/ViewportTransformController[^/]*\.(js|ts)/, async (route) => {
    loads.push(route.request().url());
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await openStudio(page);
  await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
  await page.getByTestId('spectacle-add-flame').click();
  await expect(page.getByTestId('spectacle-fixture-flame-1')).toBeVisible(POLL);
  const attached = () => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().gizmoDiagnostics().attached);
  return { attached, loads };
}

test('F1 first gizmo of a session: a slow code load leaves the Move button on, so one click removes it', async ({ page }) => {
  test.setTimeout(90_000);
  const { attached, loads } = await openSpectacleWithSlowGizmoCode(page);
  await page.getByTestId('spectacle-gizmo-move').click();
  await expect.poll(attached, POLL).toBe(true);
  expect(loads).toHaveLength(1); // the gizmo really waited for its code
  await page.getByTestId('spectacle-gizmo-move').click();
  await expect.poll(attached, POLL).toBe(false);
});

test('F1 first gizmo of a session: switched off while its code loads, it never attaches', async ({ page }) => {
  test.setTimeout(90_000);
  const { attached, loads } = await openSpectacleWithSlowGizmoCode(page);
  await page.getByTestId('spectacle-gizmo-move').click();
  await expect.poll(() => loads.length, POLL).toBe(1);
  await page.getByTestId('spectacle-gizmo-move').click();
  await page.waitForTimeout(3000); // well past the held load
  expect(await attached()).toBe(false);
});

test('F1 Move button follows the engine when something else clears the gizmo, while loading or attached', async ({ page }) => {
  test.setTimeout(90_000);
  const { attached, loads } = await openSpectacleWithSlowGizmoCode(page);
  const move = page.getByTestId('spectacle-gizmo-move');
  const clearFromOutside = () => page.evaluate(() => {
    window.stageforgeProbe.getOfflineSessionHost().setTransformGizmo(null, null, null, 0);
  });
  await move.click();
  await expect.poll(() => loads.length, POLL).toBe(1);
  await expect(move).toHaveAttribute('aria-pressed', 'true');
  await clearFromOutside(); // the held attach is cancelled
  await expect(move).toHaveAttribute('aria-pressed', 'false', POLL);
  await page.waitForTimeout(2000);
  expect(await attached()).toBe(false);
  await move.click();
  await expect.poll(attached, POLL).toBe(true);
  await expect(move).toHaveAttribute('aria-pressed', 'true');
  await clearFromOutside();
  await expect(move).toHaveAttribute('aria-pressed', 'false', POLL);
});
