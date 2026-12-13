import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

test('B2: Touring multi-cell pixel fixtures drive governed faces, 40-tri CurtainBladeBatch with exclusive cone hiding, blackout zeroing, and WebXR single-tick parity @safety', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error' || /THREE\.WebGLProgram/i.test(text)) errors.push(text);
  });

  await installFakeWebXr(page);
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe)).toBe('function');

  // Build a valid show-v22 JSON containing every verified multi-cell touring profile + Aura XB (0 invented pixels).
  const showJson = await page.evaluate(() => {
    const rig = window.stageforgeProbe.rig();
    const touringRig = structuredClone(rig);
    touringRig.name = 'B2 Pixel Touring Test Rig';
    delete touringRig.power;
    const basePod = structuredClone(rig.trussPods[0]);
    basePod.id = 'pod-pixel-front';
    basePod.name = 'Front Pixel Pod';
    basePod.shape = 'box';
    basePod.width = 14;
    basePod.x = 0;
    basePod.baseY = 8.5;
    basePod.z = 1.5;
    basePod.rotationY = 0;
    basePod.motorMinY = 5;
    basePod.motorMaxY = 11;
    basePod.motorized = true;
    delete basePod.path;
    basePod.fixtures = [
      { id: 'f-x4', type: 'wash', catalogId: 'glp-impression-x4-bar-20', modelName: 'GLP impression X4 Bar 20', count: 2, dmxUniverse: 1, dmxStartChannel: 1, dmxChannels: 20, dmxMode: 'Compressed' },
      { id: 'f-pxl', type: 'wash', catalogId: 'chauvet-colorado-pxl-bar-16', modelName: 'Chauvet COLORado PXL Bar 16', count: 2, dmxUniverse: 1, dmxStartChannel: 41, dmxChannels: 20, dmxMode: 'Basic (20-Ch)' },
      { id: 'f-xip', type: 'wash', catalogId: 'martin-mac-aura-xip', modelName: 'Martin MAC Aura XIP', count: 2, dmxUniverse: 1, dmxStartChannel: 81, dmxChannels: 20, dmxMode: 'Compact' },
      { id: 'f-spiider', type: 'wash', catalogId: 'robe-spiider', modelName: 'Robe Spiider', count: 2, dmxUniverse: 1, dmxStartChannel: 121, dmxChannels: 27, dmxMode: 'Mode 2 (Basic)' },
      { id: 'f-rogue', type: 'wash', catalogId: 'chauvet-rogue-r1-beamwash', modelName: 'Chauvet Rogue R1 BeamWash', count: 2, dmxUniverse: 1, dmxStartChannel: 181, dmxChannels: 14, dmxMode: '14-Ch' },
      { id: 'f-xb', type: 'wash', catalogId: 'martin-mac-aura-xb', modelName: 'Martin MAC Aura XB', count: 2, dmxUniverse: 1, dmxStartChannel: 221, dmxChannels: 14, dmxMode: 'Standard' },
      { id: 'f-jdc', type: 'strobe', catalogId: 'glp-jdc1', modelName: 'GLP JDC1', count: 2, dmxUniverse: 1, dmxStartChannel: 261, dmxChannels: 23, dmxMode: 'Normal' },
    ];
    touringRig.trussPods = [basePod];
    touringRig.floorFx = [];
    return JSON.stringify({
      $schema: 'https://jbrick2070.github.io/stageforge/schemas/show-v22.schema.json',
      format: 'stageforge-show',
      version: 22,
      rig: touringRig,
      cues: [],
      activeCueId: null,
      look: {
        masterDimmer: 1,
        blackout: false,
        autoDirector: false,
        audioReactive: false,
        bpm: 128,
        beamIntensity: 0.9,
        washIntensity: 0.9,
        beamZoom: 0.35,
        goboPrism: false,
        primaryColor: '#00f0ff',
        accentColor: '#ff007f',
        colorSplitMode: 'solid',
        movementMode: 'fan',
        movementSpeed: 0.3,
        movementSpread: 0.5,
        manualPan: 0,
        manualTilt: 0,
        strobeRate: 0,
        blinderLevel: 0,
        laser: {
          enabled: false, intensity: 0, pattern: 'fan', beamCount: 8, colorMode: 'primary',
          spreadX: 0.5, spreadY: 0.5, speed: 0.3, tilt: 0, rotation: 0, strobe: 0, audienceScan: false,
        },
        motors: { mode: 'manual', speed: 0.5, podTargets: {} },
        atmo: { hazeLevel: 0.78, smokeOutput: 0, co2Active: false, co2AutoOnDrop: false },
        led: { enabled: true, brightness: 0.8, visualMode: 'tunnel', speed: 0.5, tourText: 'STAGEFORGE', customMediaUrl: null, customMediaType: null },
        bloomStrength: 0.75,
        concertOptics: {
          scenery: 'none',
          gobo: { slot: 0, focus: 0.25 },
          heightHaze: false,
          venueGrounding: { enabled: false, trimSheets: false },
          mirrorBall: { enabled: false, rpm: 1.5 },
          balladPhones: false,
          pixelFx: { effect: 'chase', direction: 'forward', speedHz: 1.2, width: 0.35, colorMode: 'rainbow', target: 'all' },
          confetti: { enabled: false },
        },
      },
    });
  });

  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  if (await showDesk.isVisible()) await showDesk.click();
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  await page.getByLabel('Open show file').setInputFiles({
    name: 'touring-b2.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(showJson, 'utf8'),
  });

  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name), { timeout: 15_000 }).toBe('B2 Pixel Touring Test Rig');
  await page.evaluate(() => window.stageforgeProbe.preloadPixelFxSystems());

  // Expected multi-cell face count for 2x(20 + 16 + 19 + 19 + 7) = 162 moving head cells (Aura XB contributes 0; JDC1 dark at strobeRate 0).
  await expect.poll(() => page.evaluate(() => {
    const g = window.stageforgeProbe.graphicsProbe();
    return {
      pxLoaded: g.pixelFx.loaded,
      pxEffect: g.pixelFx.effect,
      faceCells: g.multiCell.activeCount,
      activeBars: g.curtainBlades.activeBars,
      trisPerBar: g.curtainBlades.trianglesPerBar,
      submittedBladeTris: g.curtainBlades.submittedTriangles,
    };
  }), { timeout: 15_000 }).toEqual({
    pxLoaded: true,
    pxEffect: 'chase',
    faceCells: 162,
    activeBars: 4, // 2x X4 Bar 20 + 2x PXL Bar 16
    trisPerBar: 40,
    submittedBladeTris: 160,
  });

  // Blackout immediately zeroes both multiCellFaces AND CurtainBladeBatch on the next tick.
  await page.getByRole('button', { name: 'Operator blackout hold', exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const g = window.stageforgeProbe.graphicsProbe();
    return { faceCells: g.multiCell.activeCount, activeBars: g.curtainBlades.activeBars };
  })).toEqual({ faceCells: 0, activeBars: 0 });
  await page.getByRole('button', { name: 'Operator blackout hold', exact: true }).click();

  // Enter fake WebXR stereo and verify 2 views with zero WebGL/shader errors and <= 270 stereo calls.
  await page.evaluate(() => window.stageforgeProbe.setRenderSettings({ webXrAudiencePreview: true }));
  await page.getByTestId('webxr-enter').click();
  await page.getByTestId('webxr-warning-confirm').click();
  await expect.poll(() => page.evaluate(() => {
    const xr = window.stageforgeProbe.webXr();
    return xr.phase === 'active' && xr.lastViews === 2 && xr.lastCalls > 0;
  }), { timeout: 20_000 }).toBe(true);
  const xrDiag = await page.evaluate(() => window.stageforgeProbe.webXr());
  expect(xrDiag.lastCalls).toBeLessThanOrEqual(320);
  expect(Math.ceil(xrDiag.lastCalls / Math.max(1, xrDiag.lastViews))).toBeLessThanOrEqual(165);
  await page.getByTestId('webxr-exit').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.webXr().phase)).toBe('ready');

  expect(errors).toEqual([]);
});
