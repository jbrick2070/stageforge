import { readFile } from 'node:fs/promises';
import { Color } from 'three';
import { installApcMidiMock } from '../support/apc40-midi.mjs';
import { expect, test } from '@playwright/test';
import { waitForPosedCrowd } from '../support/wait-for-posed-crowd.mjs';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';

const barSec = bar => 0.096 + bar * 4 * 60 / 122;
const buildEnd = barSec(16);
const button = (page, name) => page.getByRole('button', { name, exact: true });
const apcDesk = page => page.getByRole('complementary', { name: 'APC40 mkII Signal Tower performance' });
const read = (page, key) => page.evaluate(key => window.stageforgeProbe[key](), key);
const fader = (page, name) => page.getByRole('slider', { name, exact: true });

async function play(page) {
  await button(page, 'Play demo').click();
  await expect.poll(() => read(page, 'audioPlaybackTime'), { timeout: 20_000 }).toBeGreaterThan(0.1);
}

async function seek(page, seconds) {
  await page.evaluate(time => window.stageforgeProbe.seekTrack(time), seconds);
  await expect.poll(() => read(page, 'audioPlaybackTime')).toBeGreaterThanOrEqual(seconds - 0.1);
}

async function settleStageSide(page) {
  await expect.poll(() => read(page, 'camera'), { timeout: 15_000 }).toBe('stage_side');
  await expect.poll(async () => {
    const { cameraPosition, cameraPresetPosition } = await read(page, 'showcaseVisuals');
    return Math.hypot(...cameraPosition.map((value, axis) => value - cameraPresetPosition[axis]));
  }, { timeout: 15_000 }).toBeLessThan(0.2);
}

async function shot(page, testInfo, name) {
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
}

test('Signal Tower plays all stage systems through the incremental rock-build arc @safety', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.goto('/?probe');
  await page.waitForFunction(() => typeof window.stageforgeProbe?.rig === 'function');
  await expect.poll(() => read(page, 'rig')).toMatchObject({ name: 'Signal Tower Broadcast Rig' });
  await expect(page.getByText(/fixtures · \d+ lasers · [1-9]\d* fps/)).toBeVisible();
  expect((await read(page, 'controlLoopHealth')).standby).toBe(true);
  expect((await read(page, 'graphicsProbe')).ledWalls.secondaryMaterialCount).toBe(7);
  expect((await read(page, 'screens')).map(screen => screen.id)).toHaveLength(7);
  const ready = page.locator('.showcase-ready');
  await expect(ready).toHaveText('Signal Tower is ready. Select Play demo to start.');
  await shot(page, testInfo, '01-before-play');
  await play(page);
  await expect(ready).toBeHidden();
  await seek(page, 0.4);
  await expect.poll(async () => (await read(page, 'fixtureParams')).master).toBe(0);

  // Rising (bar 12): beams-only in low letterbox trim — zero washes, zero LED screens, zero lasers.
  await seek(page, barSec(12));
  await expect.poll(async () => (await read(page, 'showStateSummary')).motorMode).toBe('manual');
  await expect.poll(async () => (await read(page, 'screens')).filter(screen => screen.brightness > 0).length).toBe(0);
  await expect.poll(async () => (await read(page, 'laserPreviewColors')).filter(laser => laser.visible).length).toBe(0);
  await shot(page, testInfo, '02-rising-beams-only');

  // Kick enters (bar 19): restrained floor-beam solo — still zero strobe, zero screens, zero lasers, zero CO2.
  await seek(page, barSec(19));
  await expect.poll(async () => (await read(page, 'fixtureParams')).strobe.strobe.rate).toBe(0);
  expect((await read(page, 'graphicsProbe')).fullRateStrobePreview).toBe(false);
  await expect.poll(async () => (await read(page, 'screens')).filter(screen => screen.brightness > 0).length).toBe(0);
  await expect.poll(async () => (await read(page, 'laserPreviewColors')).filter(laser => laser.visible).length).toBe(0);
  await shot(page, testInfo, '03-kick-floor-solo');

  // Broadcast Grid LED solo (bar 51): monochrome wireframe tunnel on main + header wall, 0 moving heads.
  await seek(page, barSec(51));
  await settleStageSide(page);
  await expect.poll(async () => (await read(page, 'showcaseVisuals')).wallMode).toBe(0);
  await expect.poll(async () => (await read(page, 'screens')).filter(screen => screen.brightness > 0).length).toBe(1);
  await shot(page, testInfo, '04-grid-led-solo');

  // Breakdown (bar 112): hard-blackout Monochrome Laser Solo (0 screens, 0 beams/washes, 7 lasers visible).
  await seek(page, barSec(112));
  await expect.poll(async () => (await read(page, 'screens')).filter(screen => screen.brightness > 0).length).toBe(0);
  await expect.poll(async () => (await read(page, 'laserPreviewColors')).filter(laser => laser.visible).length).toBe(7);
  await expect.poll(async () => {
    const { u2 } = await read(page, 'dmxSnapshot');
    return [237, 253, 269, 285, 317, 333, 349].every(start =>
      u2[start - 1] === 255 && u2[start - 1 + 4] > 0);
  }).toBe(true);
  const physical = (await read(page, 'physicalDmxSnapshot')).u2;
  expect([...physical.slice(236, 300), ...physical.slice(316, 364)].every(byte => byte === 0)).toBe(true);
  await shot(page, testInfo, '05-breakdown-laser-solo');

  // Second drop (bar 132): vivid contrast + prisms + V-tilt motors + all 7 secondary screens + 7 lasers + smoke.
  await seek(page, barSec(132));
  await expect.poll(async () => (await read(page, 'showStateSummary')).motorMode).toBe('v_tilt');
  await expect.poll(async () => (await read(page, 'screens')).filter(screen => screen.brightness > 0).length).toBe(7);
  await expect.poll(async () => (await read(page, 'laserPreviewColors')).filter(laser => laser.visible).length).toBe(7);
  await expect.poll(async () => (await read(page, 'showcaseVisuals')).particles.smoke.alive).toBeGreaterThan(0);
  const applied = await read(page, 'fixtureParams');
  expect(applied.laser.audienceScan).toBe(false);
  expect(applied.atmo.haze).toBeGreaterThan(0.4);
  expect(applied.wash.dimmer).toBeGreaterThan(0.4);
  expect(applied.beam.dimmer).toBeGreaterThan(0.4);
  expect((await read(page, 'crowd')).count).toBeGreaterThan(0);
  expect((await read(page, 'showcaseVisuals')).props).toBe(4);
  await expect.poll(async () => (await read(page, 'screens'))
    .filter(screen => screen.id.startsWith('wall-cube'))
    .every(screen => screen.mode === 2 && screen.audio.slice(0, 3).some(band => band > 0))).toBe(true);

  // Full Spectrum 4-bar climax (bar 144.05): CO2 downbeat + plasma full spectrum + all 7 screens & 7 lasers.
  await seek(page, barSec(144) + 0.05);
  await expect.poll(async () => (await read(page, 'showcaseVisuals')).particles.cryo.alive).toBeGreaterThan(0);
  await expect.poll(async () => (await read(page, 'showcaseVisuals')).wallMode).toBe(3);
  await shot(page, testInfo, '06-climax-full-spectrum');
  expect(await read(page, 'dmxLive')).toBe(false);
});

test('the desk makes visible changes while the demo keeps playing @safety', async ({ page }) => {
  await page.goto('/?probe');
  await button(page, 'Motors & FX').click();
  await button(page, 'High Roof').click();
  const halo = async () => (await read(page, 'trussPositions')).find(pod => pod.id === 'pod-halo').y;
  await expect.poll(halo).toBeGreaterThan(13);
  await button(page, 'Manual Hoists').click();
  const hoists = page.getByRole('group', { name: 'Manual hoist heights' });
  const hoistNames = ['Downstage Bridge', 'Broadcast Halo', 'SR Satellite Chevron',
    'SL Satellite Chevron', 'Broadcast M-Arch', 'Upstage Skyline'];
  const hoistRows = hoistNames.map(name => hoists.getByRole('slider', { name, exact: true }));
  for (const slider of hoistRows) {
    await expect(slider).toBeEnabled();
    await expect(slider).toBeInViewport({ ratio: 1 });
  }
  await fader(page, 'Broadcast Halo').fill('0.1');
  await expect.poll(halo).toBeLessThan(7.5);
  await play(page);
  await seek(page, buildEnd + 12);
  await expect(button(page, 'Auto-LD')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'High Roof').click();
  await expect(page.getByText('Desk took over from Auto-LD')).toBeVisible();
  await expect(button(page, 'Auto-LD')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(halo).toBeGreaterThan(13);
  await button(page, 'Manual Hoists').click();
  await fader(page, 'Broadcast Halo').fill('0.1');
  await expect.poll(halo).toBeLessThan(7.5);

  await button(page, 'Kinetic Wave').click();
  const before = await halo();
  await fader(page, 'Pattern speed').fill('0.92');
  await expect.poll(async () => (await read(page, 'showStateSummary')).motorSpeed).toBe(0.92);
  await expect.poll(async () => Math.abs(await halo() - before)).toBeGreaterThan(0.5);
  await button(page, 'Plasma').click();
  await expect.poll(async () => (await read(page, 'showcaseVisuals')).wallMode).toBe(3);
  await fader(page, 'BRIGHT').fill('0.25');
  await expect.poll(async () => (await read(page, 'showcaseVisuals')).wallBrightness).toBeLessThan(0.3);
  await fader(page, 'ARENA HAZE').fill('0.8');
  await expect.poll(async () => (await read(page, 'fixtureParams')).atmo.haze).toBeGreaterThan(0.7);
  await fader(page, 'SMOKE JETS').fill('0.75');
  await expect.poll(async () => (await read(page, 'fixtureParams')).atmo.smoke).toBe(0.75);
  await button(page, 'CO2 LATCH OFF').click();
  await expect.poll(async () => (await read(page, 'fixtureParams')).atmo.co2).toBe(true);

  await button(page, 'Lighting').click();
  await page.getByLabel('PRIMARY', { exact: true }).fill('#44da23');
  await page.getByLabel('ACCENT', { exact: true }).fill('#c027fb');
  await expect.poll(async () => (await read(page, 'showStateSummary')).primaryColor).toBe('#44da23');
  await expect.poll(async () => (await read(page, 'showStateSummary')).accentColor).toBe('#c027fb');
  await fader(page, 'SPREAD').fill('0.42');
  await expect.poll(async () => (await read(page, 'fixtureParams')).beam.spread).toBeCloseTo(0.25 + 0.42 * 1.15, 5);
  const prismMix = async () => Math.max(...(await read(page, 'beamPrisms')).map(beam => beam.mix));
  const beforePrism = await prismMix();
  await page.getByRole('button', { name: /8-FACET PRISM/ }).click();
  await expect.poll(prismMix).not.toBe(beforePrism);
  await button(page, 'Sweep').click();
  const axes = await read(page, 'beamAxes');
  await expect.poll(async () => (await read(page, 'beamAxes'))[0].dir).not.toEqual(axes[0].dir);
  await fader(page, 'SPEED').fill('0.83');
  await expect.poll(async () => (await read(page, 'fixtureParams')).beam.speed).toBeCloseTo(0.83, 2);
  await fader(page, 'BEAM').fill('0.25');
  await expect.poll(async () => (await read(page, 'fixtureParams')).beam.dimmer).toBeLessThan(0.4);
  await fader(page, 'ZOOM').fill('0.72');
  await expect.poll(async () => (await read(page, 'fixtureParams')).beam.zoom).toBeCloseTo(0.72, 2);
  await fader(page, 'WASH').fill('0.24');
  await expect.poll(async () => (await read(page, 'fixtureParams')).wash.dimmer).toBeLessThan(0.4);
  await fader(page, 'BLIND').fill('0.55');
  await expect.poll(async () => (await read(page, 'fixtureParams')).blinder.dimmer).toBeGreaterThan(0.25);
  await fader(page, 'STROBE').fill('0.28');
  await expect.poll(async () => (await read(page, 'fixtureParams')).strobe.strobe.rate).toBeGreaterThan(0);

  await button(page, 'Lasers').click();
  await page.getByRole('button', { name: /Beam Fan/ }).click();
  const laserParams = async () => (await read(page, 'fixtureParams')).laser;
  const projector = async () => (await read(page, 'laserPreviewColors'))[0];
  for (const [name, key] of [['X-SPREAD', 'spreadX'], ['Y-WAVE', 'spreadY'], ['SCAN SPD', 'speed'], ['ROTATE', 'rotation']]) {
    await fader(page, name).fill('0.66');
    await expect.poll(async () => (await laserParams())[key]).toBeCloseTo(0.66, 5);
  }
  await fader(page, 'PITCH').fill('0.66');
  // The first projector hangs from the truss. Its overhead pitch is adjusted by the signed UI value.
  await expect.poll(async () => (await projector()).pitch).toBeCloseTo(-0.02 - (0.66 * 2 - 1) * 0.34, 5);
  await fader(page, 'BLANKING').fill('0.66');
  await expect.poll(async () => (await laserParams()).strobe.rate).toBeCloseTo(0.66, 5);
  // Compare projector color and visibility with a steady beam between the blanking and power checks.
  await fader(page, 'BLANKING').fill('0');
  await expect.poll(async () => (await laserParams()).strobe.rate).toBe(0);
  await fader(page, 'Beams per projector').fill('13');
  await expect.poll(async () => (await projector()).beamCount).toBe(13);
  await page.getByLabel('Laser color mode').selectOption('custom');
  await page.getByLabel('Laser color A').fill('#23e571');
  await expect.poll(async () => new Color().fromArray((await projector()).color).getHexString()).toBe('23e571');
  await expect.poll(async () => (await projector()).visible).toBe(true);
  await fader(page, 'POWER').fill('0.35');
  await expect.poll(async () => (await read(page, 'fixtureParams')).laser.intensity).toBeGreaterThan(0.15);
  const cameraAtStart = (await read(page, 'showcaseVisuals')).cameraPosition;
  await page.getByLabel('Camera view', { exact: true }).selectOption('front_row');
  await expect.poll(async () => (await read(page, 'showcaseVisuals')).cameraPosition).not.toEqual(cameraAtStart);
  await button(page, 'Auto-LD').click();
  await seek(page, buildEnd + 48);
  expect(await read(page, 'camera')).toBe('front_row');

  await expect.poll(async () => (await read(page, 'showcaseVisuals')).wallMode).toBe(0);
  await expect(button(page, 'Pause')).toBeVisible();
  expect(await read(page, 'dmxLive')).toBe(false);
});

test('the APC desk and MIDI controller change beam colors while the demo keeps playing @safety', async ({ page }) => {
  await page.addInitScript(installApcMidiMock);
  await page.goto('/?probe');
  await play(page);
  await seek(page, buildEnd + 48);
  await expect.poll(async () => (await read(page, 'showcaseVisuals')).wallMode).toBe(0);
  const oldRgb = (await read(page, 'beamAxes'))[0].rgb;
  await button(apcDesk(page), 'Show desk').click();
  await page.getByRole('group', { name: 'Lighting color', exact: true }).getByRole('button').first().click();
  await expect.poll(async () => (await read(page, 'beamAxes'))[0].rgb).not.toBe(oldRgb);
  await page.getByText('MIDI controller connection', { exact: true }).click();
  await button(page, 'Enable MIDI access').click();
  await page.getByRole('combobox', { name: 'Controller MIDI input' }).selectOption('in-a');
  await page.getByRole('combobox', { name: 'Controller MIDI output' }).selectOption('out-a');
  await button(page, 'Connect controller').click();
  await expect(page.getByRole('status', { name: 'Controller connection' })).toHaveText('APC40 mkII connected');
  await page.evaluate(() => window.apcTest.emit([0x93, 35, 127]));
  await expect.poll(async () => (await read(page, 'beamAxes'))[0].rgb).toBe('25ee75');
  await expect(button(page, 'Pause')).toBeVisible();
  expect(await read(page, 'dmxLive')).toBe(false);
});

test('a standard Xbox controller moves the camera and fires a simulated effect @safety', async ({ page }) => {
  await page.addInitScript(() => {
    window.showcaseAxes = [0, 0, 0, 0];
    window.showcaseButtons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    Object.defineProperty(navigator, 'getGamepads', { value: () => [{
      id: 'Xbox Wireless Controller', mapping: 'standard', index: 0, connected: true,
      axes: window.showcaseAxes, buttons: window.showcaseButtons, timestamp: performance.now(),
    }] });
  });
  await page.goto('/?probe');
  await play(page);
  await seek(page, buildEnd + 10);
  const initialCamera = await read(page, 'camera');
  const initialPosition = (await read(page, 'showcaseVisuals')).cameraPosition;
  await page.evaluate(() => { window.showcaseAxes[2] = 0.7; });
  await expect.poll(async () => (await read(page, 'showcaseVisuals')).cameraPosition).not.toEqual(initialPosition);
  await page.evaluate(() => { window.showcaseAxes[2] = 0; });
  await seek(page, buildEnd + 45);
  expect(await read(page, 'camera')).toBe(initialCamera);
  await seek(page, 0.4);
  await expect.poll(async () => (await read(page, 'fixtureParams')).master).toBe(0);
  await page.evaluate(() => { window.showcaseButtons[12].pressed = true; window.showcaseButtons[12].value = 1; });
  await expect(page.getByText('Desk took over from Auto-LD')).toBeVisible();
  await expect.poll(async () => (await read(page, 'fixtureParams')).master).toBeGreaterThan(0);
  await page.evaluate(() => { window.showcaseButtons[12].pressed = false; window.showcaseButtons[12].value = 0; });
  await page.evaluate(() => { window.showcaseButtons[3].pressed = true; window.showcaseButtons[3].value = 1; });
  await expect.poll(async () => (await read(page, 'fixtureParams')).atmo.co2).toBe(true);
  await page.evaluate(() => { window.showcaseButtons[3].pressed = false; window.showcaseButtons[3].value = 0; });
  expect(await read(page, 'dmxLive')).toBe(false);
});

test('Show cues, palette, quick levels and bump bank drive the playing stage @safety', async ({ page }) => {
  await page.goto('/?probe');
  await play(page);
  await seek(page, buildEnd + 8);
  await button(page, 'GO').click();
  await expect(page.getByText(/Desk took over ·/)).toBeVisible();
  await button(page, 'Reset to cue 1').click();
  await expect.poll(() => read(page, 'activeCueId')).toBe('cue-1');
  await page.getByRole('button', { name: /^Cue 4, Arena Rock,/ }).click();
  await expect.poll(() => read(page, 'activeCueId')).toBe('cue-4');
  await button(page, 'Jade').click();
  const colors = async () => new Set((await read(page, 'beamAxes')).slice(0, 10).map(beam => beam.rgb)).size;
  for (const split of ['alternate', 'gradient', 'rainbow']) {
    await button(page, split + ' color split').click();
    await expect(button(page, split + ' color split')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(colors).toBeGreaterThan(1);
  }
  await button(page, 'solid color split').click();
  await expect.poll(async () => (await read(page, 'beamAxes'))[0].rgb).toBe('38ecc1');
  const levels = [
    ['MASTER', '0.62', p => p.master, 0.62],
    ['HAZE', '0.74', p => p.atmo.haze, 0.74],
    // Beat Sync still adds a live boost after the desk takes over from Auto-LD.
    ['LASER', '0.58', p => p.laser.intensity / (1 + p.legacyBoost * 0.38), 0.58 * 0.62],
  ];
  for (const [name, value, parameter, expected] of levels) {
    await fader(page, name).fill(value);
    await expect.poll(async () => parameter(await read(page, 'fixtureParams'))).toBeCloseTo(expected, 5);
  }
  const bloom = fader(page, 'BLOOM');
  if (await bloom.isEnabled()) {
    await bloom.fill('0.45');
    await expect.poll(async () => (await read(page, 'graphicsProbe')).bloomStrength).toBeCloseTo(0.54, 2);
    const { lookOutput } = await read(page, 'graphicsProbe');
    if (lookOutput.enabled && !lookOutput.reducedEffects && !lookOutput.trueColour) {
      expect(lookOutput).toMatchObject({ bloomStrengthScale: 0.50, bloomThreshold: 0.90 });
    }
  } else {
    await expect(bloom).toHaveAttribute('title', /.+/);
  }

  await fader(page, 'LASER').fill('0');
  const effects = [
    ['BLINDERS', p => p.blinder.dimmer > 0.1],
    ['STROBE', p => p.strobe.dimmer > 0],
    ['CO2 CRYO', p => p.atmo.co2],
    ['SMOKE', p => p.atmo.smoke > 0.4],
    ['LASER HIT', p => p.laser.intensity > 0.2],
  ];
  for (const [name, applied] of effects) {
    const bump = page.getByRole('button', { name: new RegExp('^' + name) });
    await bump.focus();
    await page.keyboard.down('Enter');
    await expect.poll(async () => applied(await read(page, 'fixtureParams')), { intervals: [20, 30, 40, 50] }).toBe(true);
    await page.keyboard.up('Enter');
    await expect(bump).toHaveAttribute('aria-pressed', 'false');
  }
  await button(page, 'Motors & FX').click();
  await button(page, 'High Roof').click();
  const halo = async () => (await read(page, 'trussPositions')).find(pod => pod.id === 'pod-halo').y;
  await expect.poll(halo).toBeGreaterThan(13);
  const drop = page.getByRole('button', { name: /^RIG DROP/ });
  await drop.focus();
  await page.keyboard.down('Enter');
  await expect.poll(halo).toBeLessThan(12);
  await page.keyboard.up('Enter');
  await button(page, 'Operator blackout hold').click();
  await expect.poll(async () => (await read(page, 'fixtureParams')).master).toBe(0);
  await button(page, 'Operator blackout hold').click();
  await expect.poll(async () => (await read(page, 'fixtureParams')).master).toBeGreaterThan(0);
  await expect(button(page, 'Pause')).toBeVisible();
  expect(await read(page, 'dmxLive')).toBe(false);
});

test('APC40 spotlight, labels, trim capture and preview power work on Signal Tower @safety', async ({ page }) => {
  await page.goto('/?probe');
  await play(page);
  await button(apcDesk(page), 'Show desk').click();
  await expect(button(page, 'Cue looks Liquid Sky')).toBeEnabled();
  await expect(button(page, 'Wall and movement Wall Signal Tower')).toBeEnabled();
  await expect(page.getByRole('group', { name: 'Scene buttons' }).getByRole('button', { name: 'Cyber Matrix' })).toBeEnabled();
  await seek(page, 0.4);
  await fader(page, 'Master dimmer').fill('0.76');
  await expect(page.getByText('Desk took over from Auto-LD')).toBeVisible();
  await expect.poll(async () => (await read(page, 'fixtureParams')).master).toBeCloseTo(0.76, 2);
  await button(page, 'Wall and movement Wall Signal Tower').click();
  await expect.poll(async () => (await read(page, 'showcaseVisuals')).wallBrightness).toBeGreaterThan(0);
  await fader(page, 'Virtual laser level').fill('0.45');
  await page.getByRole('group', { name: 'Virtual laser color' }).getByRole('button').first().click();
  await expect.poll(async () => (await read(page, 'laserPreviewColors')).some(laser => laser.visible)).toBe(true);
  await page.getByText('Spotlight', { exact: true }).click();
  const fixture = page.getByLabel('Moving spotlight');
  await expect(fixture).toBeEnabled();
  await fixture.selectOption({ index: 1 });
  await expect(button(page, 'Aim in preview')).toBeEnabled();
  await page.getByRole('slider', { name: 'Pan', exact: true }).fill('20');
  await expect(button(page, 'Return to cue')).toBeEnabled();
  await button(page, 'Return to cue').click();
  await page.getByText('Spotlight', { exact: true }).click();

  const transportAutoLd = button(page.locator('header.stage-transport'), 'Auto-LD');
  const deskAutoLd = button(page.getByRole('group', { name: 'Music and tempo' }), 'Auto-LD');
  await transportAutoLd.click();
  await seek(page, barSec(130));
  await page.getByText('More controls', { exact: true }).click();
  await expect(deskAutoLd).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await read(page, 'showStateSummary')).motorMode).toBe('v_tilt');
  // Compare against the settled V rather than a sample taken while the pods are still moving.
  await expect.poll(async () => (await read(page, 'trussPositions')).every((pod, index) => {
    const target = pod.minY + pod.range * (index % 2 === 0 ? 0.45 : 0.70);
    return Math.abs(pod.y - target) < 0.2;
  })).toBe(true);
  const before = await read(page, 'trussPositions');
  await button(page, 'Truss Manual hoists').click();
  await expect(page.getByText('Desk took over from Auto-LD')).toBeVisible();
  await expect(transportAutoLd).toHaveAttribute('aria-pressed', 'false');
  await expect(deskAutoLd).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await read(page, 'showStateSummary')).motorMode).toBe('manual');
  const after = await page.evaluate(async () => {
    for (let i = 0; i < 20; i++) await new Promise(resolve => requestAnimationFrame(resolve));
    return window.stageforgeProbe.trussPositions();
  });
  for (const [index, pod] of before.entries()) expect(Math.abs(after[index].y - pod.y)).toBeLessThan(0.8);
  expect(await read(page, 'dmxLive')).toBe(false);
});

test('the mouse owns orbit until Replay track restores camera choreography @safety', async ({ page }) => {
  await page.goto('/?probe');
  await play(page);
  await seek(page, buildEnd + 8);
  await expect.poll(() => read(page, 'camera')).toBe('wide_arena');
  const canvas = await page.locator('.stage-viewport canvas').boundingBox();
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width / 2 + 80, canvas.y + canvas.height / 2 + 20, { steps: 4 });
  await page.mouse.up();
  await seek(page, buildEnd + 45);
  expect(await read(page, 'camera')).toBe('wide_arena');
  await seek(page, 309.2);
  await button(page, 'Replay track').click();
  await expect.poll(() => read(page, 'camera')).toBe('foh');
  await seek(page, buildEnd + 45);
  await expect.poll(() => read(page, 'camera'), { timeout: 15_000 }).toBe('stage_side');
});

async function orbitFromFoh(page) {
  await expect(page.getByText(/fixtures · \d+ lasers · [1-9]\d* fps/)).toBeVisible();
  const lateralOffset = async () => {
    const { cameraPosition, cameraPresetPosition } = await read(page, 'showcaseVisuals');
    return Math.abs(cameraPosition[0] - cameraPresetPosition[0]);
  };
  const canvas = await page.locator('.stage-viewport canvas').boundingBox();
  const x = canvas.x + canvas.width / 2;
  const y = canvas.y + canvas.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 120, y + 20, { steps: 4 });
  await page.mouse.up();
  await expect.poll(lateralOffset).toBeGreaterThan(2);
  expect(await read(page, 'camera')).toBe('foh');
}

test('Play demo and Replay track restore the FOH pose after manual orbit @safety', async ({ page }) => {
  await page.goto('/?probe');
  const expectFohPose = async () => {
    await expect.poll(() => read(page, 'camera')).toBe('foh');
    // Authored FOH is fitted again at restart using the current stage bounds.
    await expect.poll(async () => {
      const { cameraPosition, cameraPresetPosition } = await read(page, 'showcaseVisuals');
      return Math.hypot(...cameraPosition.map((value, axis) => value - cameraPresetPosition[axis]));
    }, { timeout: 10_000 }).toBeLessThan(0.2);
  };
  await expect(page.getByText(/fixtures · \d+ lasers · [1-9]\d* fps/)).toBeVisible();
  await expectFohPose();
  await orbitFromFoh(page);
  await play(page);
  await expectFohPose();
  await orbitFromFoh(page);
  await seek(page, 309.2);
  await button(page, 'Replay track').click();
  await expectFohPose();
});

for (const action of ['orbit', 'blinder hotkey', 'Spotlight']) {
  test(`the ready prompt clears after ${action} @safety`, async ({ page }) => {
    await page.goto('/?probe');
    const ready = page.locator('.showcase-ready');
    await expect(ready).toBeVisible();
    if (action === 'orbit') {
      await orbitFromFoh(page);
    } else if (action === 'blinder hotkey') {
      await page.keyboard.press('KeyB');
    } else {
      await button(apcDesk(page), 'Show desk').click();
      await expect(ready).toBeVisible();
      await page.getByText('Spotlight', { exact: true }).click();
    }
    await expect(ready).toBeHidden();
    expect(await read(page, 'dmxLive')).toBe(false);
  });
}

test('the demo track keeps its mapped tempo through preset reloads and replay @safety', async ({ page }) => {
  await page.goto('/?probe');
  await play(page);
  const bpm = async () => (await read(page, 'showStateSummary')).bpm;
  await expect.poll(bpm).toBe(122);
  await openLegacyArena(page);
  await button(page, 'Rig builder').click();
  await page.getByRole('button', { name: /Signal Tower Broadcast Rig/ }).click();
  await button(page, 'Close Rig Builder').click();
  await expect.poll(bpm).toBe(122);
  const playback = await read(page, 'audioPlaybackTime');
  await expect.poll(() => read(page, 'audioPlaybackTime')).toBeGreaterThan(playback);
  await seek(page, 309.2);
  await button(page, 'Replay track').click();
  await expect.poll(() => read(page, 'audioPlaybackTime')).toBeLessThan(10);
  await expect.poll(bpm).toBe(122);
});

test('APC40 channel stops restore disabled laser and wall previews @safety', async ({ page }) => {
  await page.goto('/?probe');
  await button(apcDesk(page), 'Show desk').click();
  await page.getByText('More controls', { exact: true }).click();
  const laser = button(page, 'Stop laser');
  const wall = button(page, 'Stop wall');
  await laser.click();
  await wall.click();
  await expect(laser).toHaveAttribute('aria-pressed', 'true');
  await expect(wall).toHaveAttribute('aria-pressed', 'true');
  await play(page);
  await button(page, 'Pause').click();
  const laserVisible = async () => (await read(page, 'laserPreviewColors')).some(unit => unit.visible);
  const wallBrightness = async () => (await read(page, 'showcaseVisuals')).wallBrightness;
  await expect.poll(laserVisible).toBe(false);
  await expect.poll(wallBrightness).toBe(0);
  await expect(laser).toHaveAttribute('aria-pressed', 'true');
  await expect(wall).toHaveAttribute('aria-pressed', 'true');
  await laser.click();
  await wall.click();
  await expect.poll(laserVisible).toBe(true);
  await expect.poll(wallBrightness).toBeGreaterThan(0);
  await expect(laser).toHaveAttribute('aria-pressed', 'false');
  await expect(wall).toHaveAttribute('aria-pressed', 'false');
  expect(await read(page, 'dmxLive')).toBe(false);
});

test('opening a standalone legacy rig clears Signal Tower look and cue defaults @safety', async ({ page }) => {
  const { rig } = JSON.parse(await readFile(new URL('../fixtures/legacy-v1.stageforge.show.json', import.meta.url)));
  await page.goto('/?probe');
  await button(page, 'Show files').click();
  await page.getByRole('dialog', { name: 'Show files' }).getByLabel('Open show file').setInputFiles({
    name: 'legacy.stageforge.rig.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(rig)),
  });
  await expect.poll(() => read(page, 'rig')).toMatchObject({ name: rig.name });
  await expect.poll(async () => (await read(page, 'showStateSummary')).tourText).toBe('STAGEFORGE // WORLD TOUR');
  await button(page, 'Lasers').click();
  await expect(fader(page, 'PITCH')).toHaveValue('0.56');
  await button(page, 'Show cues').click();
  await page.getByRole('button', { name: /^Cue 2, Laser Tunnel,/ }).click();
  await expect.poll(async () => (await read(page, 'fixtureParams')).laser.audienceScan).toBe(true);
});

test('rig swaps reset the showcase look and leave unavailable desk controls explained @safety', async ({ page }) => {
  await page.goto('/?probe');
  const preset = async name => {
    await button(page, 'Rig builder').click();
    await page.getByRole('button', { name }).click();
    await button(page, 'Close Rig Builder').click();
  };
  await preset(/Arena World Tour Rig/);
  await expect.poll(async () => (await read(page, 'showStateSummary')).tourText).toBe('STAGEFORGE // WORLD TOUR');
  await button(page, 'Lasers').click();
  await expect(fader(page, 'PITCH')).toHaveValue('0.56');
  await button(page, 'Show cues').click();
  await page.getByRole('button', { name: /^Cue 4, Arena Rock,/ }).click();
  await expect.poll(async () => (await read(page, 'showStateSummary')).tourText).toBe('STAGEFORGE // WORLD TOUR');
  await page.getByRole('button', { name: /^Cue 2, Laser Tunnel,/ }).click();
  await expect.poll(async () => (await read(page, 'fixtureParams')).laser.audienceScan).toBe(true);
  await preset(/Signal Tower Broadcast Rig/);
  await expect.poll(async () => (await read(page, 'fixtureParams')).laser.audienceScan).toBe(false);
  await expect.poll(async () => (await read(page, 'showStateSummary')).tourText).toBe('SIGNAL TOWER // LIVE FEED');

  await button(page, 'Motors & FX').click();
  await page.getByLabel('Load screen media').setInputFiles({
    name: 'wall-test.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2iQAAAAASUVORK5CYII=', 'base64'),
  });
  await expect.poll(async () => (await read(page, 'showcaseVisuals')).wallMode).toBe(7);
  const header = async () => (await read(page, 'screens')).find(screen => screen.id === 'wall-ticker-top');
  await expect.poll(header).toMatchObject({ mode: 1 });
  await button(page, 'Rig builder').click();
  await button(page, 'Remove Upstage Skyline').click();
  await button(page, 'Close Rig Builder').click();
  await expect(button(apcDesk(page), 'Show desk')).toBeVisible();
  await expect.poll(async () => (await read(page, 'screens')).filter(screen => screen.brightness > 0).length).toBe(7);

  page.once('dialog', dialog => dialog.accept());
  await button(page, 'Rig builder').click();
  await page.getByRole('button', { name: /Blank Stage/ }).click();
  const removeLaser = button(page, 'Remove one KVANT Clubmax 12W');
  await removeLaser.click();
  await removeLaser.click();
  await button(page, 'Close Rig Builder').click();
  await button(page, 'Lasers').click();
  await expect(fader(page, 'POWER')).toBeDisabled();
  await expect(page.getByLabel('Laser color mode')).toBeDisabled();
  await expect(page.getByText('This stage has no laser projectors.', { exact: true })).toBeVisible();
  await button(page, 'Motors & FX').click();
  for (const name of ['MEDIA', 'Live window', 'Live camera']) await expect(button(page, name)).toBeDisabled();
  await expect(page.getByText('This stage has no main wall.', { exact: true })).toBeVisible();
});

test('laser settings preserve disarm and zero power during manual takeover @safety', async ({ page }) => {
  await page.goto('/?probe');
  await play(page);
  await seek(page, 0.4);
  await button(page, 'Lasers').click();
  await fader(page, 'X-SPREAD').fill('0.77');
  await expect(page.getByText('Desk took over from Auto-LD')).toBeVisible();
  await expect.poll(async () => (await read(page, 'fixtureParams')).laser.spreadX).toBeCloseTo(0.77, 2);
  const visible = async () => (await read(page, 'laserPreviewColors')).filter(laser => laser.visible).length;
  await expect.poll(visible).toBe(0);
  await button(page, 'LASER OFF').click();
  await expect.poll(visible).toBe(7);
  await button(page, 'LASER ARMED').click();
  await fader(page, 'PITCH').fill('0.84');
  await page.getByLabel('Laser color mode').selectOption('custom');
  await page.getByLabel('Laser projector').selectOption({ index: 1 });
  await fader(page, 'Beams per projector').fill('13');
  await button(page, 'Use all-projector defaults').click();
  await expect(button(page, 'LASER OFF')).toBeVisible();
  await expect.poll(visible).toBe(0);
  await fader(page, 'POWER').fill('0.45');
  await expect.poll(visible).toBe(7);
  await fader(page, 'POWER').fill('0');
  await fader(page, 'X-SPREAD').fill('0.71');
  await expect(fader(page, 'POWER')).toHaveValue('0');
  await expect(button(page, 'LASER OFF')).toBeVisible();
  await expect.poll(visible).toBe(0);
  expect(await read(page, 'dmxLive')).toBe(false);
});

test('switching off Auto-LD in the opening gives the manual desk visible beams and washes @safety', async ({ page }) => {
  await page.goto('/?probe');
  await play(page);
  await seek(page, 0.35);
  await expect.poll(async () => (await read(page, 'fixtureParams')).master).toBe(0);
  await button(page, 'Auto-LD').click();
  await expect(button(page, 'Auto-LD')).toHaveAttribute('aria-pressed', 'false');
  await button(page, 'Lighting').click();
  await fader(page, 'ZOOM').fill('0.63');
  await expect.poll(async () => (await read(page, 'fixtureParams')).beam.zoom).toBeCloseTo(0.63, 5);
  await expect.poll(async () => (await read(page, 'fixtureParams')).wash.dimmer).toBeGreaterThan(0);
  await expect.poll(async () => (await read(page, 'beamLevels')).some(beam => beam.visible && beam.aerial > 0)).toBe(true);
});

test('APC40 All flash leaves disabled devices and their levels at rest @safety', async ({ page }) => {
  await page.goto('/?probe');
  await play(page);
  await button(page, 'Pause').click();
  await seek(page, 0.4);
  await button(apcDesk(page), 'Show desk').click();
  await page.getByText('More controls', { exact: true }).click();
  const flash = button(page, 'All flash');
  await flash.focus();
  await page.keyboard.down('Enter');
  await expect(flash).toHaveAttribute('aria-pressed', 'true');
  await expect(fader(page, 'Virtual laser level')).toHaveValue('0');
  await expect(fader(page, 'LED wall brightness')).toHaveValue('0');
  await expect.poll(async () => (await read(page, 'showStateSummary')).beamIntensity).toBe(1);
  await page.keyboard.up('Enter');
  await expect(flash).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await read(page, 'showStateSummary')).beamIntensity).toBeGreaterThan(0);
  expect(await read(page, 'dmxLive')).toBe(false);
});

test('the desk controls a repositioned primary wall with inherited dimensions @safety', async ({ page }) => {
  const show = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url)));
  show.rig.ledWall.enabled = false;
  show.look.blackout = false;
  show.look.led.enabled = true;
  const index = show.stage.walls.findIndex(wall => wall.id === 'main-led');
  show.stage.walls[index] = { id: 'main-led', x: 0.4, yaw: 5 };
  await page.goto('/?probe');
  await button(page, 'Show files').click();
  await page.getByRole('dialog', { name: 'Show files' }).getByLabel('Open show file').setInputFiles({
    name: 'positioned-wall.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(page.getByRole('dialog', { name: 'Show files' })).toBeHidden();
  await button(page, 'Motors & FX').click();
  await expect(button(page, 'MEDIA')).toBeEnabled();
  await button(page, 'Plasma').click();
  await expect.poll(async () => (await read(page, 'showcaseVisuals')).wallMode).toBe(3);
});

async function openFullScreenStack(page) {
  await page.goto('/?probe');
  await play(page);
  await seek(page, barSec(144.5));
  await expect.poll(async () => (await read(page, 'screens')).filter(screen => screen.brightness > 0).length).toBe(7);
  await expect.poll(async () => (await read(page, 'laserPreviewColors')).filter(laser => laser.visible).length).toBe(7);
}

test('Signal Tower stays within the render budget with the full screen stack and lasers active @safety', async ({ page }) => {
  await openFullScreenStack(page);
  await waitForPosedCrowd(page);
  const { stats, detailedTriangles } = await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    return { stats: probe.renderStats(), detailedTriangles: probe.graphicsProbe().detailedHumans?.triangles ?? 0 };
  });
  expect(stats.tier).toBe('high');
  expect(stats.calls).toBeGreaterThan(0);
  expect(stats.calls).toBeLessThanOrEqual(270);
  expect(stats.triangles - detailedTriangles).toBeLessThanOrEqual(760_000);
  expect(detailedTriangles).toBeLessThanOrEqual(1_200_000);
});

test('Signal Tower full screen stack and lasers meet the hardware FPS budget @serial-perf @safety', async ({ page }, testInfo) => {
  test.skip(process.env.PW_HARDWARE !== '1', 'FPS budget requires a hardware GPU.');
  await openFullScreenStack(page);
  const stats = await read(page, 'renderStats');
  await page.waitForTimeout(2000);
  const timing = await page.evaluate(async () => {
    const frames = [];
    for (let i = 0; i <= 120; i++) frames.push(await new Promise(resolve => requestAnimationFrame(resolve)));
    const intervals = frames.slice(1).map((time, i) => time - frames[i]).sort((a, b) => a - b);
    return { fps: 120e3 / (frames.at(-1) - frames[0]), p95Ms: intervals[113] };
  });
  await testInfo.attach('Signal Tower frame timing', { body: JSON.stringify({ ...stats, ...timing }), contentType: 'application/json' });
  // A 60 Hz display commonly reports about 59.94 fps.
  expect(timing.fps).toBeGreaterThanOrEqual(59);
  expect(timing.p95Ms).toBeLessThanOrEqual(18);
});
