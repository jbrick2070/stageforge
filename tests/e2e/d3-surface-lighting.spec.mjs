import { expect, test } from '@playwright/test';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';
import { playSynthDemo } from '../support/play-synth-demo.mjs';

const waitFrames = (page, count = 4) =>
  page.evaluate((n) => new Promise((resolve) => {
    let i = 0;
    const step = () => (++i >= n ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), count);

test.describe('Wave D3 — Light That Lands (DL1-DL3, DL19-DL20)', () => {
  test('cue-driven fixture proxies, true blackout & show-coupled fill, LED HDR gain + haze fog, and Balanced+ contact grounding @safety', async ({ page }) => {
    test.setTimeout(150_000);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error' || /THREE\.WebGLProgram/i.test(msg.text())) errors.push(msg.text());
    });

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?probe&no-sw');
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe), { timeout: 30_000 }).toBe('function');
    await openLegacyArena(page);
    await playSynthDemo(page);
    await page.getByRole('button', { name: /Arena Rock/ }).first().click();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await waitFrames(page, 4);

    // Wait for lazy desktop-preset contact grounding batch (0 trim-sheet textures)
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().venueGrounding.contactShadows)).toBeGreaterThan(10);

    // 1. Verify DL1 (no shadow maps), DL2 (0 added SpotLights + 2 cue-driven proxies), DL3 (device-local contact grounding), DL20 (LED HDR + fog)
    const initial = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.stepAndReadLuminance(220);
      p.stepAndReadLuminance(220);
      return p.graphicsProbe();
    });
    expect(initial.surfaceLighting.shadowMapEnabled).toBe(false);
    expect(initial.surfaceLighting.spotLightCount).toBe(3); // 1 scenicKey + 2 reused sideFills
    expect(initial.surfaceLighting.fixtureProxiesActive).toBe(true);
    expect(initial.surfaceLighting.boundProxyUnitIds.length).toBe(2);
    expect(initial.surfaceLighting.boundProxyUnitIds[0]).not.toBe(initial.surfaceLighting.boundProxyUnitIds[1]);
    expect(initial.surfaceLighting.showCoupledFillActive).toBe(true);
    expect(initial.surfaceLighting.showCoupledFillEnvelope).toBeGreaterThan(0.2);
    expect(initial.surfaceLighting.ledEmissiveGain).toBe(1.25);
    expect(initial.ledWalls.emissiveGain).toBe(1.25);
    expect(initial.ledWalls.fogEnabled).toBe(true);
    expect(initial.venueGrounding.enabled).toBe(true);
    expect(initial.venueGrounding.authoredEnabled).toBe(false);
    expect(initial.venueGrounding.trimSheetsAllocated).toBe(false);

    const proxyGroups = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      const sample = (beamIntensity, washIntensity) => {
        p.patchShowState({ beamIntensity, washIntensity, autoDirector: false, audioReactive: false, strobeRate: 0 });
        for (let i = 0; i < 4; i++) p.stepAndReadLuminance(220);
        const selected = p.graphicsProbe().surfaceLighting.boundProxyUnitIds;
        const axes = p.beamAxes();
        return p.beamLevels().flatMap(({ unitId }, i) => selected.includes(unitId) ? [axes[i].group] : []);
      };
      return { washes: sample(0, 1), beams: sample(1, 0) };
    });
    expect(proxyGroups.washes).toEqual(['wash', 'wash']);
    expect(proxyGroups.beams).toEqual(['beam', 'beam']);

    // 2. DL19: True blackouts produce exact black (<= 0.0005, no 0.06 floor) and instant darkening of fill
    const blackoutCheck = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.patchShowState({
        autoDirector: false,
        audioReactive: false,
        blackout: true,
        masterDimmer: 1,
        beamIntensity: 1,
        washIntensity: 1,
        blinderLevel: 1,
        led: { enabled: true, brightness: 1 },
        atmo: { hazeLevel: 0.9, smokeOutput: 0, co2Active: false },
      });
      const res = p.stepAndReadLuminance(30);
      const gp = p.graphicsProbe();
      return {
        wholeY: res.grid.whole.y,
        maxCellY: Math.max(...res.grid.cells.map((c) => c.y)),
        ambient: gp.surfaceLighting.houseAmbientIntensity,
        env: gp.surfaceLighting.environmentIntensity,
        envelope: gp.surfaceLighting.showCoupledFillEnvelope,
      };
    });
    expect(blackoutCheck.wholeY).toBeLessThan(0.0005);
    expect(blackoutCheck.maxCellY).toBeLessThan(0.0005);
    expect(blackoutCheck.ambient).toBe(0);
    expect(blackoutCheck.env).toBe(0);
    expect(blackoutCheck.envelope).toBe(0);

    // 2b. Designer work-light (idle linked 2D/3D workspace at master 0, blackout false) restores IBL >= 0.55
    await page.getByRole('button', { name: 'Views', exact: true }).click();
    await page.getByRole('button', { name: 'Linked 2D Plan', exact: true }).click();
    await page.getByRole('button', { name: 'Views', exact: true }).click();
    await expect(page.getByTestId('linked-plan-pane')).toBeVisible({ timeout: 10_000 });
    const workLightCheck = await page.evaluate(() => {
      const p = window.stageforgeProbe;
      p.patchShowState({ blackout: false, masterDimmer: 0 });
      p.stepAndReadLuminance(30);
      p.redrawAndCapture();
      const gp = p.graphicsProbe();
      return {
        showEnv: gp.surfaceLighting.environmentIntensity,
        workLightEnv: gp.surfaceLighting.workLightEnvironmentIntensity,
      };
    });
    expect(workLightCheck.showEnv).toBe(0);
    expect(workLightCheck.workLightEnv).toBeGreaterThanOrEqual(0.55);
    await page.getByRole('button', { name: 'Views', exact: true }).click();
    await page.getByRole('button', { name: 'Linked 2D Plan', exact: true }).click();
    await page.getByRole('button', { name: 'Views', exact: true }).click();
    await expect(page.getByTestId('linked-plan-pane')).toBeHidden({ timeout: 10_000 });

    // 3. DL20: LED HDR gain, exact black at brightness=0 even with heavy haze, and haze veiling at distance
    const ledChecks = await page.evaluate(async () => {
      const p = window.stageforgeProbe;
      const decode = (url) => new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = img.width; c.height = img.height;
          const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
          resolve(ctx.getImageData(0, 0, c.width, c.height));
        };
        img.onerror = reject;
        img.src = url;
      });
      const centerLuma = (img) => {
        const x0 = Math.floor(img.width * 0.46), x1 = Math.ceil(img.width * 0.54);
        const y0 = Math.floor(img.height * 0.44), y1 = Math.ceil(img.height * 0.56);
        let sum = 0, maxV = 0, n = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const idx = (y * img.width + x) * 4;
            const v = (img.data[idx] + img.data[idx + 1] + img.data[idx + 2]) / (3 * 255);
            sum += v; if (v > maxV) maxV = v; n++;
          }
        }
        return { mean: sum / Math.max(1, n), max: maxV };
      };

      const solid = document.createElement('canvas');
      solid.width = 64; solid.height = 64;
      const sctx = solid.getContext('2d');
      sctx.fillStyle = 'rgb(110, 150, 190)';
      sctx.fillRect(0, 0, 64, 64);
      const blob = await new Promise((r) => solid.toBlob(r, 'image/png'));
      const url = URL.createObjectURL(blob);

      const [cx, cy, cz] = p.graphicsProbe().ledWalls.primaryCenter;
      p.setQualityPreset('balanced');
      p.setRenderSettings({ bloom: 'off', aa: 'msaa', ledAngularResponse: false });
      p.patchShowState({
        autoDirector: false, audioReactive: false, blackout: false, masterDimmer: 1,
        bloomStrength: 0, beamIntensity: 0, washIntensity: 0, blinderLevel: 0, strobeRate: 0,
        laser: { enabled: false, intensity: 0 },
        atmo: { hazeLevel: 0, smokeOutput: 0, co2Active: false },
        led: { enabled: true, brightness: 0.75, visualMode: 'custom', customMediaUrl: url, customMediaType: 'image', speed: 0 },
      });
      p.setCameraPose([cx, cy, cz + 12], [cx, cy, cz]);
      p.stepAndReadLuminance(220);
      p.stepAndReadLuminance(220);
      for (let i = 0; i < 20; i++) {
        const g = p.stepAndReadLuminance(40).grid;
        if (Math.max(g.cells[27].y, g.cells[28].y) > 0.02) break;
        await new Promise((r) => setTimeout(r, 40));
      }

      // A/B: Balanced (1.25x) vs Performance (1.0x)
      const imgBal = await decode(p.redrawAndCapture());
      const gainBal = p.graphicsProbe().ledWalls.emissiveGain;

      p.setQualityPreset('performance');
      p.setRenderSettings({ bloom: 'off', aa: 'msaa', ledAngularResponse: false });
      p.stepAndReadLuminance(30);
      const imgPerf = await decode(p.redrawAndCapture());
      const gpPerf = p.graphicsProbe();

      // Distance haze veiling on Balanced (34 m distance, haze 0 vs haze 0.95)
      p.setQualityPreset('balanced');
      p.setRenderSettings({ bloom: 'off', aa: 'msaa', ledAngularResponse: false });
      p.setCameraPose([cx, cy, cz + 34], [cx, cy, cz]);
      p.patchShowState({ atmo: { hazeLevel: 0, smokeOutput: 0, co2Active: false } });
      p.stepAndReadLuminance(40);
      const imgFarClear = await decode(p.redrawAndCapture());

      p.patchShowState({ atmo: { hazeLevel: 0.95, smokeOutput: 0, co2Active: false } });
      p.stepAndReadLuminance(40);
      const imgFarHaze = await decode(p.redrawAndCapture());

      // Exact black at uBrightness = 0 even at high haze
      p.setCameraPose([cx, cy, cz + 12], [cx, cy, cz]);
      p.patchShowState({
        atmo: { hazeLevel: 0.95, smokeOutput: 0, co2Active: false },
        led: { enabled: true, brightness: 0, visualMode: 'custom', customMediaUrl: url, customMediaType: 'image', speed: 0 },
      });
      p.stepAndReadLuminance(40);
      const imgZeroHaze = await decode(p.redrawAndCapture());

      // trueColour & reducedEffects force emissiveGain back to 1.0
      p.setQualityPreset('balanced');
      p.setRenderSettings({ trueColour: true });
      const gainTrueColour = p.graphicsProbe().ledWalls.emissiveGain;
      p.setRenderSettings({ trueColour: false, reducedEffects: true });
      const gainReduced = p.graphicsProbe().ledWalls.emissiveGain;
      p.setRenderSettings({ reducedEffects: false });

      URL.revokeObjectURL(url);
      return {
        gainBal,
        gainPerf: gpPerf.ledWalls.emissiveGain,
        proxiesPerf: gpPerf.surfaceLighting.fixtureProxiesActive,
        fillPerf: gpPerf.surfaceLighting.showCoupledFillActive,
        groundingPerf: gpPerf.venueGrounding.contactShadows,
        lumaBal: centerLuma(imgBal).mean,
        lumaPerf: centerLuma(imgPerf).mean,
        farClearMean: centerLuma(imgFarClear).mean,
        farHazeMean: centerLuma(imgFarHaze).mean,
        zeroHazeMax: centerLuma(imgZeroHaze).max,
        gainTrueColour,
        gainReduced,
      };
    });

    expect(ledChecks.gainBal).toBe(1.25);
    expect(ledChecks.gainPerf).toBe(1.0);
    expect(ledChecks.proxiesPerf).toBe(false);
    expect(ledChecks.fillPerf).toBe(false);
    expect(ledChecks.groundingPerf).toBe(0);
    expect(ledChecks.lumaBal).toBeGreaterThan(ledChecks.lumaPerf * 1.15);
    // Heavy haze veils distant LED wall toward dark arena fog
    expect(ledChecks.farHazeMean).toBeLessThan(ledChecks.farClearMean * 0.88);
    // Unlit LED wall stays exact black even under heavy haze
    expect(ledChecks.zeroHazeMax).toBeLessThan(0.005);
    expect(ledChecks.gainTrueColour).toBe(1.0);
    expect(ledChecks.gainReduced).toBe(1.0);

    // 4. Low tier (390x844 mobile) keeps all D3 desktop extras off (emissiveGain=1.0, 0 preset contact shadows)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe), { timeout: 30_000 }).toBe('function');
    const mobile = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
    expect(mobile.tier).toBe('low');
    expect(mobile.surfaceLighting.fixtureProxiesActive).toBe(false);
    expect(mobile.surfaceLighting.showCoupledFillActive).toBe(false);
    expect(mobile.surfaceLighting.ledEmissiveGain).toBe(1.0);
    expect(mobile.venueGrounding.contactShadows).toBe(0);

    expect(errors).toEqual([]);
  });
});

test('Signal Tower proxy spots follow moving beam axes to the stage surfaces', async ({ page }) => {
  const shaderErrors = [];
  page.on('console', message => {
    if (/THREE\.WebGLProgram/.test(message.text())) shaderErrors.push(message.text());
  });
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig().name)).toBe('Signal Tower Broadcast Rig');
  await page.getByRole('button', { name: /^Cue 4, Arena Rock,/ }).first().click();
  const poses = await page.evaluate(() => {
    const p = window.stageforgeProbe;
    p.setQualityPreset('balanced');
    p.patchShowState({ autoDirector: false, audioReactive: false, beamIntensity: 1, washIntensity: 0,
      strobeRate: 0, movementMode: 'manual', movingGroups: {}, manualPan: 0 });
    const sample = manualTilt => {
      p.patchShowState({ manualTilt });
      for (let i = 0; i < 5; i++) p.stepAndReadLuminance(220);
      const axes = p.beamAxes();
      const levels = p.beamLevels();
      return p.graphicsProbe().surfaceLighting.proxyTargets.map(({ unitId, point }) => {
        const { origin, dir } = axes[levels.findIndex(unit => unit.unitId === unitId)];
        const offset = point.map((v, i) => v - origin[i]);
        const distance = offset.reduce((sum, v, i) => sum + v * dir[i], 0);
        const axisError = Math.hypot(...offset.map((v, i) => v - distance * dir[i]));
        return { unitId, point, axisError };
      });
    };
    return [-0.4, -0.2, 0, 0.2, 0.4].map(sample);
  });
  expect(poses.every(pair => pair.length === 2)).toBe(true);
  for (const pose of poses.flat()) expect(pose.axisError).toBeLessThan(1e-4);
  expect(poses.flat().map(({ point }) => point[1])).toContainEqual(expect.closeTo(1.8, 4));
  expect(poses.at(-1)).not.toEqual(poses[0]);
  expect(shaderErrors).toEqual([]);
});

test('S94: Detroit Act 3 reads fully black on blackout even with the stage key and mirror ball lit', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?probe&no-sw');
  page.on('dialog', (dialog) => void dialog.accept());
  await page.waitForFunction(() => typeof window.stageforgeProbe?.graphicsProbe === 'function', undefined, { timeout: 30_000 });
  await page.evaluate(() => window.stageforgeProbe.startConcertAct(2));
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId), { timeout: 25_000 }).toBe('detroit-act-3');
  const read = () => page.evaluate(() => {
    const p = window.stageforgeProbe;
    p.stepAndReadLuminance(30);
    const res = p.stepAndReadLuminance(30);
    return { y: res.grid.whole.y, fill: p.graphicsProbe().surfaceLighting.showCoupledFillActive };
  });
  // Seeking can be lost while the track loads, so seek again on each poll until the stage is lit.
  await expect.poll(async () => {
    await page.evaluate(() => window.stageforgeProbe.seekConcertTrack(60));
    await page.waitForTimeout(600);
    return (await read()).y;
  }, { timeout: 30_000 }).toBeGreaterThan(0.005);
  expect((await read()).fill).toBe(true);

  await page.getByRole('button', { name: /Blackout/i }).first().click();
  await waitFrames(page, 8);
  const dark = await page.evaluate(() => {
    const p = window.stageforgeProbe;
    p.stepAndReadLuminance(30);
    const res = p.stepAndReadLuminance(30);
    return { y: res.grid.whole.y, maxCell: Math.max(...res.grid.cells.map((c) => c.y)) };
  });
  expect(dark.y).toBeLessThan(0.0005);
  expect(dark.maxCell).toBeLessThan(0.0005);
});
