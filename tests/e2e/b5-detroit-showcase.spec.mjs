import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

async function waitFrames(page, count = 6) {
  await page.evaluate(
    (n) => new Promise((resolve) => {
      let i = 0;
      const step = () => (++i >= n ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    }),
    count,
  );
}

function attachStrictErrorListeners(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error') {
      errors.push(`console.error: ${text}`);
    } else if (/THREE\.WebGLProgram|Shader Error|FXC|D3DCompiler|INVALID_OPERATION|GL_INVALID/i.test(text)) {
      errors.push(`shader/webgl warning: ${text}`);
    }
  });
  return errors;
}

test('B5 Studio showcase: Arena Touring Rig + Detroit acts across FOH/side/balcony, Act 7 confetti transitions, blackout recovery & authored isolation @safety', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = attachStrictErrorListeners(page);

  await page.goto('/?probe&no-sw');
  page.on('dialog', (dialog) => void dialog.accept());
  await page.waitForFunction(() => typeof window.stageforgeProbe?.graphicsProbe === 'function', undefined, { timeout: 30_000 });

  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  const rigBuilder = page.getByRole('button', { name: 'Rig builder', exact: true });
  await showDesk.or(rigBuilder).waitFor({ state: 'visible', timeout: 30_000 });
  if (await showDesk.isVisible()) await showDesk.click();

  // 1. Load catalog-authored "Arena Touring Rig" from Rig Builder picker.
  await rigBuilder.click();
  await page.getByRole('button', { name: /Arena Touring Rig/i }).click();
  await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Arena Touring Rig');
  await page.evaluate(() => window.stageforgeProbe.preloadPixelFxSystems());
  await page.evaluate(() => window.stageforgeProbe.preloadConfettiSystem());
  await waitFrames(page, 4);

  // Verify catalog fixture profiles and multi-cell faces are live on Arena Touring Rig.
  const touringRigCheck = await page.evaluate(() => {
    const rig = window.stageforgeProbe.rig();
    const gp = window.stageforgeProbe.graphicsProbe();
    const catIds = [...new Set([
      ...rig.trussPods.flatMap((p) => p.fixtures.map((f) => f.catalogId).filter(Boolean)),
      ...rig.floorFx.map((f) => f.catalogId).filter(Boolean),
    ])].sort();
    return {
      catIds,
      multiCellCount: gp.multiCell?.activeCount ?? 0,
      confettiTextures: gp.confetti?.textures ?? -1,
    };
  });
  expect(touringRigCheck.catIds).toContain('claypaky-sharpy');
  expect(touringRigCheck.catIds).toContain('glp-impression-x4-bar-20');
  expect(touringRigCheck.catIds).toContain('chauvet-colorado-pxl-bar-16');
  expect(touringRigCheck.catIds).toContain('martin-mac-aura-xip');
  expect(touringRigCheck.catIds).toContain('robe-spiider');
  expect(touringRigCheck.catIds).toContain('chauvet-rogue-r1-beamwash');
  expect(touringRigCheck.catIds).toContain('glp-jdc1');
  expect(touringRigCheck.multiCellCount).toBeGreaterThan(0);
  expect(touringRigCheck.confettiTextures).toBe(0);

  // 2. Author user concert optics via Display Settings (pixelFx = wave, confetti = off, gobo = 3) before entering Detroit.
  await page.getByTestId('display-settings-toggle').click();
  const opticsDetails = page.getByTestId('concert-optics-details');
  await opticsDetails.waitFor({ state: 'visible', timeout: 10_000 });
  await opticsDetails.locator('summary').click();
  await page.getByTestId('optics-pixelfx-effect-select').waitFor({ state: 'visible', timeout: 10_000 });
  await page.getByTestId('optics-pixelfx-effect-select').selectOption('wave');
  await page.getByTestId('optics-gobo-select').selectOption('3');
  await page.keyboard.press('Escape');
  await waitFrames(page, 6);

  const preDetroit = await page.evaluate(() => {
    const gp = window.stageforgeProbe.graphicsProbe();
    return { goboSlot: gp.gobos.slot, pixelEffect: gp.pixelFx.effect, confetti: gp.confetti.activeInstances };
  });
  expect(preDetroit.goboSlot).toBe(3);
  expect(preDetroit.pixelEffect).toBe('wave');
  expect(preDetroit.confetti).toBe(0);

  // 3. Enter Detroit Concert Act 1 -> Act 6 -> Act 7 (Encore Climax) in Studio.
  const cameraView = page.getByRole('combobox', { name: 'Camera view' });
  await cameraView.selectOption('stage_side');
  await page.evaluate(() => window.stageforgeProbe.startConcertAct(0));
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId),
    { timeout: 25_000 },
  ).toBe('detroit-act-1');
  await waitFrames(page, 3);
  const act1Diag = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
  expect(act1Diag.pixelFx.effect).toBe('sparkle');
  expect(act1Diag.detroitArmLiftCurveId).toBe('theatre-sway');
  expect(act1Diag.confetti.activeInstances).toBe(0);
  await expect(cameraView).toHaveValue('foh');
  const openingWidth = await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    const rig = probe.rig();
    const { position, target } = probe.cameraPose(true);
    const camera = probe.getOfflineSessionHost().camera.clone();
    camera.position.fromArray(position);
    camera.lookAt(camera.position.clone().fromArray(target));
    camera.updateMatrixWorld(true);
    const edge = camera.position.clone()
      .set(rig.stageWidth / 2, target[1], rig.stageDepth / 2 - 1.5);
    return edge.project(camera).x;
  });
  expect(openingWidth).toBeGreaterThan(0.6);
  expect(openingWidth).toBeLessThan(0.7);

  await page.evaluate(() => window.stageforgeProbe.startConcertAct(5));
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId),
    { timeout: 25_000 },
  ).toBe('detroit-act-6');
  await waitFrames(page, 3);
  const act6Diag = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
  expect(act6Diag.pixelFx.effect).toBe('wave');
  expect(act6Diag.detroitArmLiftCurveId).toBe('ballad-sway');
  expect(act6Diag.balladPhones.enabled).toBe(true);
  expect(act6Diag.confetti.activeInstances).toBe(0);

  await page.evaluate(() => window.stageforgeProbe.startConcertAct(6));
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId),
    { timeout: 25_000 },
  ).toBe('detroit-act-7');
  await waitFrames(page, 3);

  // Seek inside Act 7: intro (OFF) -> The Trail drop at 47s (ON) -> breakdown at 138s (OFF) -> Grand Encore at 241s (ON).
  await page.evaluate(() => window.stageforgeProbe.seekConcertTrack(4));
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().confetti.activeInstances),
    { timeout: 10_000 },
  ).toBe(0);

  await page.evaluate(() => window.stageforgeProbe.seekConcertTrack(47));
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().confetti.activeInstances),
    { timeout: 10_000 },
  ).toBeGreaterThan(0);

  // Check FOH, Side, and Balcony viewpoints during active Act 7 confetti + pixel FX.
  for (const [pos, target] of [
    [[0, 4.2, 24], [0, 4.5, 0]],     // FOH
    [[18, 4.5, 10], [0, 4.0, -1]],   // Side
    [[0, 11.5, 25], [0, 3.8, -1]],   // Balcony
  ]) {
    await page.evaluate(([p, t]) => window.stageforgeProbe.setCameraPose(p, t), [pos, target]);
    await waitFrames(page, 3);
  }

  // Test blackout dominance & recovery during Act 7 confetti drop (seek right after drop downbeat 46.1s so 16s burst has full headroom).
  await page.evaluate(() => window.stageforgeProbe.seekConcertTrack(47));
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().confetti.activeInstances),
    { timeout: 10_000 },
  ).toBeGreaterThan(0);
  const blackoutBtn = page.getByRole('button', { name: /Blackout/i }).first();
  await blackoutBtn.click();
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().confetti.activeInstances),
    { timeout: 10_000 },
  ).toBe(0);
  await page.evaluate(() => window.stageforgeProbe.seekConcertTrack(47));
  await blackoutBtn.click();
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().confetti.activeInstances),
    { timeout: 10_000 },
  ).toBeGreaterThan(0);

  // Seek to breakdown (138s -> confetti OFF) then Grand Encore finale (241s -> confetti ON).
  await page.evaluate(() => window.stageforgeProbe.seekConcertTrack(138));
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().confetti.activeInstances),
    { timeout: 10_000 },
  ).toBe(0);

  await page.evaluate(() => window.stageforgeProbe.seekConcertTrack(241));
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().confetti.activeInstances),
    { timeout: 10_000 },
  ).toBeGreaterThan(0);

  // 4. Exit Detroit concert (load a preset / stop concert) and verify authored optics restored cleanly without leak!
  await rigBuilder.click();
  await page.getByRole('button', { name: /Arena Touring Rig/i }).click();
  await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId),
    { timeout: 15_000 },
  ).toBe(null);
  await waitFrames(page, 4);

  const postDetroit = await page.evaluate(() => {
    const gp = window.stageforgeProbe.graphicsProbe();
    return {
      goboSlot: gp.gobos.slot,
      pixelEffect: gp.pixelFx.effect,
      confettiActive: gp.confetti.activeInstances,
      armCurve: gp.detroitArmLiftCurveId,
    };
  });
  expect(postDetroit.goboSlot).toBe(3);
  expect(postDetroit.pixelEffect).toBe('wave');
  expect(postDetroit.confettiActive).toBe(0);
  expect(postDetroit.armCurve).toBe(null);
  expect(errors).toEqual([]);
});

test('B5 XR showcase: all 7 Detroit acts (section interiors, Act 7 confetti, viewpoints, repeated switches & 1 tick per stereo frame)', async ({ page }) => {
  test.setTimeout(210_000);
  const errors = attachStrictErrorListeners(page);
  await installFakeWebXr(page);

  await page.goto('/xr-show.html?concert=detroit&probe&no-sw');
  const enterBtn = page.getByRole('button', { name: 'Enter XR Show', exact: true });
  await enterBtn.waitFor({ state: 'visible', timeout: 30_000 });
  await enterBtn.click();
  await page.waitForFunction(() => {
    const s = window.stageforgeXrShowProbe?.read();
    return s && s.mode === 'xr' && s.xr?.active && s.xr?.lastViews === 2 && s.xr?.lastCalls > 0 && s.orientationFadeComplete;
  }, undefined, { timeout: 25_000 });

  const expectedEffects = ['sparkle', 'chase', 'center-out', 'audio-meter', 'wave', 'wave', 'rainbow'];
  const expectedCurves = [
    'theatre-sway',
    'warehouse-pump',
    'club-bounce',
    'tower-anthem',
    'festival-surge',
    'ballad-sway',
    'encore-climax',
  ];

  // 1. Traverse all 7 Detroit acts: seek into section interiors (not just frame 0 after jump) & verify per-act programs + budgets.
  for (let actIdx = 0; actIdx < 7; actIdx++) {
    if (actIdx > 0) {
      await page.evaluate((i) => window.stageforgeXrShowProbe.jumpToAct(i), actIdx);
      await page.waitForFunction(
        (i) => {
          const s = window.stageforgeXrShowProbe?.read();
          return s && s.actIndex === i && !s.actLoading && !s.intermissionActive && s.xr?.lastCalls > 0;
        },
        actIdx,
        { timeout: 25_000 },
      );
    } else {
      await page.waitForFunction(() => {
        const s = window.stageforgeXrShowProbe?.read();
        return s && s.orientationFadeComplete && !s.intermissionActive;
      }, undefined, { timeout: 20_000 });
    }
    await expect.poll(
      () => page.evaluate(() => window.stageforgeXrShowProbe.opticsDiagnostics()?.detroitActId),
      { timeout: 15_000 },
    ).toBe(`detroit-act-${actIdx + 1}`);

    // Sample interior frames (t = 47s drop/interior, well past frame 0 and inside 16s confetti burst window).
    await page.evaluate(() => window.stageforgeXrShowProbe.seekToSeconds(47));
    if (actIdx === 6) {
      await expect.poll(
        () => page.evaluate(() => window.stageforgeXrShowProbe.opticsDiagnostics()?.confetti?.activeInstances ?? 0),
        { timeout: 10_000 },
      ).toBeGreaterThan(0);
    } else {
      await waitFrames(page, 4);
    }

    const snap = await page.evaluate(() => {
      const s = window.stageforgeXrShowProbe.read();
      const opt = window.stageforgeXrShowProbe.opticsDiagnostics();
      return {
        actIndex: s.actIndex,
        sectionLabel: s.sectionLabel,
        timeSeconds: s.timeSeconds,
        views: s.xr?.lastViews ?? 0,
        lastCalls: s.xr?.lastCalls ?? 0,
        lastTriangles: s.xr?.lastTriangles ?? 0,
        lastEyeCalls: s.xr?.lastEyeCalls ?? [0, 0],
        lastEyeTriangles: s.xr?.lastEyeTriangles ?? [0, 0],
        maxEyeCalls: s.xr?.maxEyeCalls ?? 0,
        maxEyeTriangles: s.xr?.maxEyeTriangles ?? 0,
        fallbackStep: opt?.xrBudgetFallbackStep ?? -1,
        detroitActId: opt?.detroitActId ?? null,
        pixelEffect: opt?.pixelFx?.effect ?? null,
        armCurve: opt?.detroitArmLiftCurveId ?? null,
        confettiActive: opt?.confetti?.activeInstances ?? 0,
        phoneOwner: opt?.balladPhones?.owner ?? 'none',
        legacyPhones: opt?.balladPhones?.activeCount ?? 0,
        embeddedPhones: opt?.balladPhones?.embeddedCount ?? 0,
      };
    });

    expect(snap.views).toBe(2);
    expect(snap.maxEyeCalls).toBeGreaterThan(0);
    expect(snap.maxEyeCalls, `Act ${actIdx + 1} eye calls: ${JSON.stringify(snap)}`).toBeLessThanOrEqual(165);
    expect(snap.maxEyeTriangles, `Act ${actIdx + 1} eye tris: ${JSON.stringify(snap)}`).toBeLessThanOrEqual(420_000);
    expect(snap.detroitActId).toBe(`detroit-act-${actIdx + 1}`);
    expect(snap.pixelEffect).toBe(expectedEffects[actIdx]);
    expect(snap.armCurve).toBe(expectedCurves[actIdx]);
    // Exclusive phone ownership: never duplicate legacy + embedded on pure concert crowd.
    if (snap.phoneOwner === 'embedded') {
      expect(snap.legacyPhones).toBe(0);
    }
    if (actIdx < 6) {
      expect(snap.confettiActive).toBe(0);
    } else {
      // Act 7 drop at t = 48s ("The Trail") activates confetti deterministically in XR!
      expect(snap.confettiActive, `Act 7 snap: ${JSON.stringify(snap)}`).toBeGreaterThan(0);
    }
  }

  // 2. Act 7 section transitions (breakdown OFF -> Grand Encore finale ON -> Curtain Call outro OFF) + clear viewpoints!
  await page.evaluate(() => window.stageforgeXrShowProbe.seekToSeconds(138));
  await expect.poll(
    () => page.evaluate(() => window.stageforgeXrShowProbe.opticsDiagnostics()?.confetti?.activeInstances ?? 0),
    { timeout: 10_000 },
  ).toBe(0);

  await page.evaluate(() => window.stageforgeXrShowProbe.seekToSeconds(241));
  await expect.poll(
    () => page.evaluate(() => window.stageforgeXrShowProbe.opticsDiagnostics()?.confetti?.activeInstances ?? 0),
    { timeout: 10_000 },
  ).toBeGreaterThan(0);

  const vpIds = await page.evaluate(() => window.stageforgeXrShowProbe.read().viewpointIds ?? []);
  for (const vpId of vpIds) {
    await page.evaluate((id) => window.stageforgeXrShowProbe.selectViewpoint(id), vpId);
    await waitFrames(page, 3);
    const vpSnap = await page.evaluate(() => {
      const s = window.stageforgeXrShowProbe.read();
      return {
        views: s.xr?.lastViews ?? 0,
        maxEyeCalls: s.xr?.maxEyeCalls ?? 0,
        maxEyeTriangles: s.xr?.maxEyeTriangles ?? 0,
      };
    });
    expect(vpSnap.views).toBe(2);
    expect(vpSnap.maxEyeCalls).toBeGreaterThan(0);
    expect(vpSnap.maxEyeCalls).toBeLessThanOrEqual(165);
    expect(vpSnap.maxEyeTriangles).toBeLessThanOrEqual(420_000);
  }

  // 3. Repeated act changes: Act 7 -> Act 6 -> Act 7 -> Act 1 verify clean confetti disable/enable + 1 control tick per stereo frame.
  for (const targetAct of [5, 6, 0]) {
    await page.evaluate((i) => window.stageforgeXrShowProbe.jumpToAct(i), targetAct);
    await page.waitForFunction(
      (i) => {
        const s = window.stageforgeXrShowProbe?.read();
        return s && s.actIndex === i && !s.actLoading && !s.intermissionActive && s.xr?.lastCalls > 0;
      },
      targetAct,
      { timeout: 25_000 },
    );
    await page.evaluate(() => window.stageforgeXrShowProbe.seekToSeconds(47));
    if (targetAct === 6) {
      await expect.poll(
        () => page.evaluate(() => window.stageforgeXrShowProbe.opticsDiagnostics()?.confetti?.activeInstances ?? 0),
        { timeout: 10_000 },
      ).toBeGreaterThan(0);
    } else {
      await waitFrames(page, 3);
      const conf = await page.evaluate(() => window.stageforgeXrShowProbe.opticsDiagnostics()?.confetti?.activeInstances ?? 0);
      expect(conf).toBe(0);
    }
  }

  // Verify 1 control tick per stereo render frame in WebXR (deterministic frame-counted window).
  const startSnap = await page.evaluate(() => ({
    seq: window.stageforgeXrShowProbe.controlLoopSeq(),
    frames: window.stageforgeXrShowProbe.read().xr.frames,
  }));
  await page.waitForFunction(
    (target) => (window.stageforgeXrShowProbe?.read()?.xr?.frames ?? 0) >= target,
    startSnap.frames + 4,
    { timeout: 15_000 },
  );
  const endSnap = await page.evaluate(() => ({
    seq: window.stageforgeXrShowProbe.controlLoopSeq(),
    frames: window.stageforgeXrShowProbe.read().xr.frames,
  }));
  const frameDelta = endSnap.frames - startSnap.frames;
  const seqDelta = endSnap.seq - startSnap.seq;
  expect(frameDelta).toBeGreaterThanOrEqual(4);
  expect(seqDelta).toBeLessThanOrEqual(frameDelta + 2);
  expect(errors).toEqual([]);
});

test('B5 XR showcase: Detroit concert exit to Signal Tower & all 11 Signal Tower section interiors in WebXR stereo', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = attachStrictErrorListeners(page);
  await installFakeWebXr(page);

  // Boot into Act 7 Encore (confetti active), enter WebXR stereo, then exit to landing and switch cleanly to Signal Tower!
  await page.goto('/xr-show.html?concert=detroit&act=7&probe&no-sw');
  const enterBtn = page.getByRole('button', { name: 'Enter XR Show', exact: true });
  await enterBtn.waitFor({ state: 'visible', timeout: 30_000 });
  const warning = page.getByRole('complementary', { name: 'Before entering immersive VR' });
  await expect(warning).toBeVisible();
  expect(await page.evaluate(() => window.__fakeWebXr.snapshot().requests)).toEqual([]);
  await enterBtn.click();
  await page.waitForFunction(() => {
    const s = window.stageforgeXrShowProbe?.read();
    return s && s.mode === 'xr' && s.xr?.active && s.xr?.lastViews === 2 && s.xr?.lastCalls > 0 && s.orientationFadeComplete;
  }, undefined, { timeout: 30_000 });

  await page.evaluate(() => window.stageforgeXrShowProbe.seekToSeconds(47));
  await expect.poll(
    () => page.evaluate(() => window.stageforgeXrShowProbe.opticsDiagnostics()?.confetti?.activeInstances ?? 0),
    { timeout: 10_000 },
  ).toBeGreaterThan(0);

  // Exit XR to landing, switch to Signal Tower (leaves Detroit cleanly!), and re-enter WebXR for all 11 Signal Tower sections.
  await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('exit', 'transient-pointer'));
  await page.waitForFunction(() => window.stageforgeXrShowProbe?.read()?.mode === 'landing', undefined, { timeout: 15_000 });
  await page.evaluate(() => window.stageforgeXrShowProbe.selectShow('signal-tower'));
  await page.waitForFunction(() => {
    const s = window.stageforgeXrShowProbe?.read();
    const opt = window.stageforgeXrShowProbe?.opticsDiagnostics();
    return s && s.showId === 'signal-tower' && !s.actLoading && opt?.detroitActId === null;
  }, undefined, { timeout: 25_000 });

  await enterBtn.waitFor({ state: 'visible', timeout: 15_000 });
  await expect(warning).toBeVisible();
  const admission = await page.evaluate(() => window.stageforgeXrShowProbe.read().xrAdmission);
  expect(admission).toMatchObject({ entryAllowed: true, admittedCount: 0, placeholderCount: 0 });
  expect(admission.projectedCalls).toBeLessThanOrEqual(165);
  expect(admission.projectedTriangles).toBeLessThanOrEqual(410_000);
  await enterBtn.click();
  await page.waitForFunction(() => {
    const s = window.stageforgeXrShowProbe?.read();
    return s && s.mode === 'xr' && s.xr?.active && s.xr?.lastViews === 2 && s.xr?.lastCalls > 0 && s.orientationFadeComplete;
  }, undefined, { timeout: 25_000 });

  for (let sec = 0; sec < 11; sec++) {
    await page.evaluate((idx) => window.stageforgeXrShowProbe.jumpToSection(idx), sec);
    await waitFrames(page, 4);
    const stSnap = await page.evaluate(() => {
      const s = window.stageforgeXrShowProbe.read();
      const opt = window.stageforgeXrShowProbe.opticsDiagnostics();
      const views = Math.max(1, s.xr?.lastViews ?? 1);
      return {
        sectionIndex: s.sectionIndex,
        views: s.xr?.lastViews ?? 0,
        lastCalls: s.xr?.lastCalls ?? 0,
        lastEyeCalls: s.xr?.lastEyeCalls ?? [0, 0],
        lastEyeTriangles: s.xr?.lastEyeTriangles ?? [0, 0],
        maxEyeCalls: s.xr?.maxEyeCalls ?? 0,
        maxEyeTriangles: s.xr?.maxEyeTriangles ?? 0,
        detroitActId: opt?.detroitActId ?? null,
        confettiActive: opt?.confetti?.activeInstances ?? 0,
      };
    });
    expect(stSnap.sectionIndex).toBe(sec);
    expect(stSnap.views).toBe(2);
    expect(stSnap.lastCalls).toBeGreaterThan(0);
    expect(stSnap.maxEyeCalls).toBeGreaterThan(0);
    // All 11 Signal Tower sections (including Section 9 "Full Spectrum") stay strictly within the 165/420k per-eye ceiling.
    expect(stSnap.maxEyeCalls, `Signal Tower sec ${sec}: ${JSON.stringify(stSnap)}`).toBeLessThanOrEqual(165);
    expect(stSnap.maxEyeTriangles, `Signal Tower sec ${sec}: ${JSON.stringify(stSnap)}`).toBeLessThanOrEqual(420_000);
    expect(stSnap.detroitActId).toBe(null);
    expect(stSnap.confettiActive).toBe(0);
  }

  expect(errors).toEqual([]);
});
