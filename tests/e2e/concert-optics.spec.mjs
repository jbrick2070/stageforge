import { expect, test } from '@playwright/test';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';

test('Studio draws the library crowd while poses load and applies them once after recording', async ({ page }) => {
  const crowdChunk = /\/concertCrowdArchetypes(?:-[^/]+)?\.(?:js|ts)$/;
  let releaseCrowd;
  const held = new Promise(resolve => { releaseCrowd = resolve; });
  await page.route(crowdChunk, async route => {
    await held;
    await route.continue();
  });
  const requested = page.waitForRequest(crowdChunk, { timeout: 15_000 });
  try {
    await page.goto('/?probe&no-sw', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /^Cue 4, Arena Rock,/ }).first().click();
    await requested;
    const snapshot = () => page.evaluate(() => {
      const probe = window.stageforgeProbe;
      return {
        posed: probe.crowd().transforms.some(person => person.concertTemplate),
        rebuilds: probe.gizmoDiagnostics().rigRebuildCount,
      };
    });
    await expect.poll(async () => (await snapshot()).posed).toBe(false);
    const before = await snapshot();
    const record = page.getByRole('button', { name: /^Record (?:new )?take$/ });
    if (!await record.isVisible()) await page.getByRole('button', { name: 'Show cues', exact: true }).click();
    await record.click();
    const stop = page.getByRole('button', { name: 'Stop recording', exact: true });
    await expect(stop).toBeVisible();
    releaseCrowd();
    await page.waitForFunction(() =>
      Boolean(window.stageforgeProbe.getOfflineSessionHost().opticsDirector.getConcertCrowdModuleSync()));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await snapshot()).toEqual(before);
    await stop.click();
    await expect.poll(snapshot).toEqual({ posed: true, rebuilds: before.rebuilds + 1 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await snapshot()).toEqual({ posed: true, rebuilds: before.rebuilds + 1 });
  } finally {
    releaseCrowd();
  }
});

test('the mirror-ball capture keeps the legacy deck, its trim and stairs and restores preview visibility', async ({ page }) => {
  await page.goto('/?probe&no-sw');
  await openLegacyArena(page);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().deckDetailActive)).toBe(true);
  await page.getByTestId('display-settings-toggle').click();
  await page.getByTestId('concert-optics-details').locator('summary').click();
  await page.getByTestId('optics-mirror-ball-checkbox').check();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().mirrorBall.hasStaticCubemap)).toBe(true);

  const result = await page.evaluate(() => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    const { scene, renderer, deckAssembly, stageDetail, currentRig, opticsDirector } = engine;
    const reflection = opticsDirector.reflectionSystem;
    const fallback = deckAssembly.children[0];
    const trim = fallback.getObjectByName('Front deck trim');
    const stairs = fallback.children.filter(node => node.name.startsWith('Stair '));
    const detail = deckAssembly.getObjectByName('Deck detail');
    const exclusions = opticsDirector.reflectionCaptureExclusions();
    const preview = new (fallback.constructor)();
    preview.userData.exportRole = 'preview';
    scene.add(preview);
    const tracked = [fallback, trim, ...stairs, detail, reflection.group, preview, ...exclusions];
    const snapshot = () => tracked.map(node => node.visible);
    const render = renderer.render;
    function capture() {
      const before = snapshot();
      const during = { detail: false, deck: false, trim: false, stairs: false, preview: false };
      renderer.render = function (world, camera) {
        render.call(this, world, camera);
        world.traverseVisible(node => {
          if (node === detail) during.detail = true;
          if (node === reflection.group || node === preview) during.preview = true;
          if (node === trim && node.layers.test(camera.layers)) during.trim = true;
          if (stairs.includes(node) && node.layers.test(camera.layers)) during.stairs = true;
          if (node === engine.overheadDeck && node.layers.test(camera.layers)) during.deck = true;
          if (node.name === 'Panelled deck surface' && node.layers.test(camera.layers)) during.deck = true;
          if (node.name === 'Aluminium deck frame' && node.layers.test(camera.layers)) during.trim = true;
          if (node.name === 'Stair treads' && node.layers.test(camera.layers)) during.stairs = true;
          if (node.name.startsWith('Batch: Stair ') && node.layers.test(camera.layers)) during.stairs = true;
        });
      };
      try {
        reflection.captureStaticProbe(renderer, exclusions);
        return { during, restored: snapshot().every((visible, index) => visible === before[index]) };
      } finally {
        renderer.render = render;
      }
    }
    const detailed = capture();
    stageDetail.updateDeckDetail(deckAssembly, fallback, currentRig, engine.mats, false, true);
    try {
      const procedural = capture();
      const before = snapshot();
      const target = renderer.getRenderTarget();
      renderer.render = () => { throw new Error('capture aborted'); };
      let failure;
      try {
        reflection.captureStaticProbe(renderer, exclusions);
      } catch (error) {
        failure = error.message;
      }
      return { detailed, procedural, failure,
        restoredAfterFailure: renderer.getRenderTarget() === target &&
          snapshot().every((visible, index) => visible === before[index]) };
    } finally {
      renderer.render = render;
      preview.removeFromParent();
      engine.syncDeckDetail();
    }
  });
  expect(result).toEqual({
    detailed: { during: { detail: true, deck: true, trim: true, stairs: true, preview: false }, restored: true },
    procedural: { during: { detail: false, deck: true, trim: true, stairs: true, preview: false }, restored: true },
    failure: 'capture aborted', restoredAfterFailure: true,
  });
});

test('B2: Concert optics & Pixel FX UI persists on ShowState, supports Ctrl+Z/Ctrl+Y undo/redo, keeps glare session-only, and survives local-design v7 recovery', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error' || /THREE\.WebGLProgram/i.test(text)) errors.push(text);
  });

  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.concertOptics)).toBe('function');

  // Open Display Settings popover and expand Concert optics & pixel FX section.
  await page.getByTestId('display-settings-toggle').click();
  await page.getByTestId('concert-optics-details').locator('summary').click();

  // Enable Gobo pattern 3, Mirror ball, and Pixel FX Chase.
  await page.getByTestId('optics-gobo-select').selectOption('3');
  await page.getByTestId('optics-mirror-ball-checkbox').check();
  await page.getByTestId('optics-pixelfx-effect-select').selectOption('chase');
  await page.getByTestId('optics-pixelfx-direction-select').selectOption('bounce');
  await page.getByTestId('optics-confetti-checkbox').check();

  // Verify ShowState.concertOptics updated cleanly (no glare key).
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.concertOptics())).toMatchObject({
    gobo: { slot: 3 },
    mirrorBall: { enabled: true },
    pixelFx: { effect: 'chase', direction: 'bounce' },
    confetti: { enabled: true },
  });
  const hasGlareKey = await page.evaluate(() => 'glare' in (window.stageforgeProbe.concertOptics() ?? {}));
  expect(hasGlareKey).toBe(false);

  // Toggling session-only glare must NOT mutate ShowState.concertOptics.
  const beforeGlare = await page.evaluate(() => window.stageforgeProbe.concertOptics());
  await page.getByTestId('optics-glare-checkbox').uncheck();
  const afterGlare = await page.evaluate(() => window.stageforgeProbe.concertOptics());
  expect(afterGlare).toEqual(beforeGlare);

  // Close popover & verify Ctrl+Z undoes confetti, and Ctrl+Y redoes it!
  await page.getByTestId('display-settings-toggle').click();
  await page.evaluate(() => {
    const el = document.activeElement;
    if (el instanceof HTMLElement) el.blur();
  });
  await page.keyboard.press('Control+z');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.concertOptics()?.confetti?.enabled ?? false)).toBe(false);
  await page.keyboard.press('Control+y');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.concertOptics()?.confetti?.enabled ?? false)).toBe(true);

  // Verify local design v7 wrote look.concertOptics to localStorage and survives a full page reload!
  await expect.poll(() => page.evaluate(() => {
    const raw = localStorage.getItem('stageforge.design.v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return { version: parsed.version, effect: parsed.current?.look?.concertOptics?.pixelFx?.effect ?? null };
  })).toEqual({ version: 7, effect: 'chase' });

  // Verify live engine diagnostics reflect active gobo, mirror ball, and pixel FX.
  await expect.poll(() => page.evaluate(() => {
    const g = window.stageforgeProbe.graphicsProbe();
    return { goboSlot: g.gobos.slot, mirrorActive: g.mirrorBall.active, pxEffect: g.pixelFx.effect };
  })).toEqual({ goboSlot: 3, mirrorActive: true, pxEffect: 'chase' });

  // Reload page and confirm local-design v7 restores saved concertOptics cleanly.
  await page.reload();
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.concertOptics)).toBe('function');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.concertOptics())).toMatchObject({
    gobo: { slot: 3 },
    mirrorBall: { enabled: true },
    pixelFx: { effect: 'chase', direction: 'bounce' },
    confetti: { enabled: true },
  });

  expect(errors).toEqual([]);
});

test('S94: the mirror ball gets one beam of its own in Mirror Ball, none in First Pulse or on blackout, and turns slowly', async ({ page }) => {
  test.setTimeout(120_000);
  const ball = () => page.evaluate(() => {
    const b = window.stageforgeProbe.graphicsProbe().mirrorBall;
    return { active: b.active, beams: b.activeBeamCount, rpm: b.effectiveRpm };
  });

  await page.goto('/?probe&no-sw');
  page.on('dialog', (dialog) => void dialog.accept());
  await page.waitForFunction(() => typeof window.stageforgeProbe?.graphicsProbe === 'function', undefined, { timeout: 30_000 });
  await page.evaluate(() => window.stageforgeProbe.startConcertAct(0));
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId), { timeout: 25_000 }).toBe('detroit-act-1');

  // Seeking can be lost while the track is still loading, so each poll seeks again before it reads.
  const ballAt = async (seconds) => {
    await page.evaluate((s) => window.stageforgeProbe.seekConcertTrack(s), seconds);
    await page.waitForTimeout(600);
    return ball();
  };

  // 13 s is bar 6: the Mirror Ball section (bars 4 to 8).
  await expect.poll(async () => (await ballAt(13)).beams, { timeout: 30_000 }).toBe(1);
  const lit = await ball();
  expect(lit.active).toBe(true);
  expect(lit.rpm).toBeGreaterThan(0);
  expect(lit.rpm).toBeLessThanOrEqual(1);

  // 21 s is bar 10: First Pulse, where the ball is switched off for the section.
  await expect.poll(async () => (await ballAt(21)).beams, { timeout: 30_000 }).toBe(0);

  // Back at 13 s, a blackout takes the ball's light away at once.
  await expect.poll(async () => (await ballAt(13)).beams, { timeout: 30_000 }).toBe(1);
  await page.getByRole('button', { name: /Blackout/i }).first().click();
  await expect.poll(async () => (await ball()).beams, { timeout: 15_000 }).toBe(0);
  expect((await ball()).beams).toBe(0);
});
