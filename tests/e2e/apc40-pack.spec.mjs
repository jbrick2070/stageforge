import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { installApcMidiMock } from '../support/apc40-midi.mjs';
import { dragApcFaderTo } from '../support/apc40-surface.mjs';

const sourceShow = new URL('../../public/examples/deep-house.stageforge.show.json', import.meta.url);
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const panel = page => page.getByRole('complementary', { name: 'APC40 mkII Deep House performance' });
const fader = (page, name) => panel(page).getByRole('slider', { name, exact: true });
const files = page => page.getByRole('dialog', { name: 'Show files', exact: true });
const look = page => page.evaluate(() => window.stageforgeProbe.showStateSummary());
const emit = (page, bytes, id) => page.evaluate(([data, port]) => window.apcTest.emit(data, port), [bytes, id]);

async function openExample(page) {
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe)), { timeout: 30_000 }).toBe(true);
  await button(page, 'Show files').click();
  await button(files(page), 'Open Deep House rehearsal').click();
  // Opening the rehearsal fetches the show and builds its stage before closing the dialog.
  await expect(files(page)).toBeHidden({ timeout: 30_000 });
  await expect(panel(page).getByRole('heading', { name: 'Deep House', exact: true })).toBeVisible();
}

// What an APC40 mkII is sent on connect: two SysEx messages, 80 to set the lights and knob rings up, 45 pad
// and scene lights, 16 ring values, and one more for each button that starts lit (the current movement look,
// laser pattern, colour split, truss mode and the heads the pads address).
const connectTraffic = async page => 143 + await panel(page).locator('.apc-extra button[aria-pressed="true"]').count();

async function openPorts(page) {
  await panel(page).getByText('MIDI controller connection', { exact: true }).click();
  await button(panel(page), 'Enable MIDI access').click();
  await panel(page).getByRole('combobox', { name: 'Controller MIDI input' }).selectOption('in-a');
  await panel(page).getByRole('combobox', { name: 'Controller MIDI output' }).selectOption('out-a');
}

async function expectControllerGeometry(page, desk) {
  const geometry = await desk.evaluate(root => {
    const bounds = selector => Array.from(root.querySelectorAll(selector), element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2, width, height };
    });
    return {
      pads: bounds('.apc-row button'), scenes: bounds('.apc-scenes button'),
      faders: bounds('.apc-faders input'), stop: bounds('.apc-stop')[0], stops: bounds('.apc-stops button'),
      labelsFit: Array.from(root.querySelectorAll('.apc-faders label span'), element => {
        const text = element.getBoundingClientRect();
        const slot = element.parentElement.getBoundingClientRect();
        return text.width > 0 && text.height > 0 && element.scrollWidth <= element.clientWidth + 1 &&
          text.left >= slot.left - 1 && text.right <= slot.right + 1 &&
          text.top >= slot.top - 1 && text.bottom <= slot.bottom + 1;
      }),
      direction: getComputedStyle(root.querySelector('.apc-faders input')).direction,
      writingMode: getComputedStyle(root.querySelector('.apc-faders input')).writingMode,
    };
  });
  expect(geometry.pads).toHaveLength(40);
  expect(geometry.scenes).toHaveLength(5);
  expect(geometry.faders).toHaveLength(9);
  expect(geometry.direction).toBe('rtl');
  expect(geometry.writingMode).toBe('vertical-lr');
  expect(geometry.labelsFit).toHaveLength(18);
  expect(geometry.labelsFit.every(Boolean)).toBe(true);
  for (const [index, scene] of geometry.scenes.entries()) {
    const row = geometry.pads.slice(index * 8, index * 8 + 8);
    expect(Math.abs(scene.y - row[0].y)).toBeLessThan(2);
    expect(scene.x).toBeGreaterThan(row[7].x + row[7].width / 2);
    row.forEach((pad, column) => expect(Math.abs(pad.x - geometry.faders[column].x)).toBeLessThan(2));
  }
  expect(Math.abs(geometry.stop.x - geometry.scenes[4].x)).toBeLessThan(2);
  expect(geometry.stop.y).toBeGreaterThan(geometry.scenes[4].y);
  expect(Math.abs(geometry.faders[8].x - geometry.scenes[4].x)).toBeLessThan(2);
  expect(geometry.faders.every(fader => fader.height > fader.width && fader.y > geometry.stop.y)).toBe(true);
  // As on the controller, the eight Clip Stop buttons run under the pad grid in the row that ends at
  // Stop All Clips, each in the column of the fader it takes to zero.
  expect(geometry.stops).toHaveLength(8);
  for (const [column, stop] of geometry.stops.entries()) {
    expect(Math.abs(stop.x - geometry.faders[column].x)).toBeLessThan(2);
    expect(Math.abs(stop.x - geometry.pads[32 + column].x)).toBeLessThan(2);
    expect(stop.y).toBeGreaterThan(geometry.pads[32 + column].y);
    expect(Math.abs(stop.y - geometry.stop.y)).toBeLessThan(6);
    expect(stop.y).toBeLessThan(geometry.faders[column].y);
  }
  await button(desk, 'Cue looks White Room').focus();
  await page.keyboard.press('Tab');
  await expect(button(desk.getByRole('group', { name: 'Scene buttons' }), 'Intro')).toBeFocused();
  await button(desk.getByRole('group', { name: 'Scene buttons' }), 'Close').focus();
  await page.keyboard.press('Tab');
  await expect(button(desk, 'Stop beams')).toBeFocused();
  await button(desk, 'Narrow beams').focus();
  await page.keyboard.press('Tab');
  await expect(button(desk, 'Blackout')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(fader(page, 'Beam level')).toBeFocused();
}

async function readStage(page) {
  return page.evaluate(() => {
    const p = window.stageforgeProbe;
    for (let i = 0; i < 6; i++) p.stepAndReadLuminance(180);
    const unit = p.measureSnapshot().units.find(unit => unit.groupId === 'deep-house-beams');
    const beam = p.beamLevels().find(beam => beam.unitId === unit.unitId);
    return { beam, origin: unit.lensOrigin, laser: p.laserPreviewColors()[0],
      physical: p.physicalDmxSnapshot(), serial: p.serialDmxSnapshot(), simulated: p.simulatedDmxSnapshot()[3] };
  });
}

test('APC40 Deep House opens silently and plays independent rendered lighting, laser and lift with keyboard and mouse', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => !!window.stageforgeProbe)).toBe(true);
  const fetched = [];
  const record = request => { if (/\/examples\/|\.(?:mp3|mp4|webm)(?:$|\?)/.test(request.url())) fetched.push(new URL(request.url()).pathname); };
  page.on('request', record);
  await openExample(page);
  page.off('request', record);
  expect(fetched).toEqual([expect.stringMatching(/\/examples\/deep-house\.stageforge\.show\.json$/)]);
  expect(await page.evaluate(() => window.stageforgeProbe.audioPlaybackTime())).toBe(0);
  expect(await page.evaluate(() => window.stageforgeProbe.takeState().mode)).toBe('idle');
  const desk = panel(page);
  for (const name of ['Lighting color', 'Virtual laser color', 'Lighting palettes', 'Wall and movement', 'Cue looks']) {
    await expect(desk.getByRole('group', { name, exact: true }).getByRole('button')).toHaveCount(8);
  }
  await expect(desk.getByRole('group', { name: 'Performance faders' }).getByRole('slider')).toHaveCount(9);
  await expectControllerGeometry(page, desk);
  await page.setViewportSize({ width: 1280, height: 1050 });
  await expectControllerGeometry(page, desk);
  await page.setViewportSize({ width: 1440, height: 1050 });
  const early = await readStage(page);
  expect(early.laser.visible).toBe(true);
  expect(early.laser.intensity).toBeGreaterThan(0.1);
  expect(early.beam.preview).toBeGreaterThan(0.1);
  const red = button(desk, 'Lighting color Red');
  await red.press('Enter');
  await expect(red).toHaveAttribute('aria-pressed', 'true');
  const redFrame = await readStage(page);
  expect(redFrame.beam.lens[0]).toBeGreaterThan(redFrame.beam.lens[2] + 0.1);
  expect(redFrame.laser.color).toEqual(early.laser.color);
  const green = button(desk, 'Virtual laser color Green');
  await green.click();
  await expect(green).toHaveAttribute('aria-pressed', 'true');
  const greenFrame = await readStage(page);
  expect(greenFrame.laser.color[1]).toBeGreaterThan(greenFrame.laser.color[0] + 0.2);
  expect(greenFrame.laser.color).not.toEqual(redFrame.laser.color);
  expect(greenFrame.beam.lens).toEqual(redFrame.beam.lens);
  const lift = fader(page, 'Simulated lift height');
  await lift.press('Home');
  await expect(lift).toHaveValue('0');
  await lift.press('ArrowUp');
  await expect(lift).toHaveValue('0.01');
  await lift.press('ArrowDown');
  await expect(lift).toHaveValue('0');
  await lift.press('End');
  await expect(lift).toHaveValue('1');
  await dragApcFaderTo(page, lift, 'bottom');
  await expect(lift).toHaveValue('0');
  await dragApcFaderTo(page, lift, 'top');
  await expect(lift).toHaveValue('1');
  const high = await readStage(page);
  expect(high.origin.y).toBeGreaterThan(greenFrame.origin.y + 1);
  expect(high.physical.u1.every(byte => byte === 0) && high.physical.u2.every(byte => byte === 0)).toBe(true);
  expect(high.serial.u1.every(byte => byte === 0) && high.serial.u2.every(byte => byte === 0)).toBe(true);
  expect(high.simulated.some(Boolean)).toBe(true);
  const scenes = desk.getByRole('group', { name: 'Scene buttons' });
  await button(scenes, 'Groove').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.activeCueId())).toBe('deep-house-groove');
  await expect(button(scenes, 'Groove')).toHaveAttribute('aria-pressed', 'true');
  await button(desk, 'Wall and movement Wall Plasma').press('Enter');
  await expect(button(desk, 'Wall and movement Wall Plasma')).toHaveAttribute('aria-pressed', 'true');
  const wallLevel = fader(page, 'LED wall brightness');
  await wallLevel.press('End');
  await expect(wallLevel).toHaveValue('1');
  const layout = button(desk, 'Compact view');
  const existingFader = await wallLevel.elementHandle();
  await layout.evaluate(element => element.click());
  await expect(layout).toHaveAttribute('aria-pressed', 'true');
  await expect(wallLevel).toBeFocused();
  await expect(wallLevel).toHaveValue('1');
  expect(await wallLevel.evaluate((element, before) => element === before, existingFader)).toBe(true);
  await expect(button(scenes, 'Groove')).toHaveAttribute('aria-pressed', 'true');
  await layout.evaluate(element => element.click());
  await expect(layout).toHaveAttribute('aria-pressed', 'false');
  await expect(wallLevel).toBeFocused();
  await readStage(page);
  await desk.locator('.apc-desk').evaluate(element => { element.scrollTop = 0; });
  const imagePath = info.outputPath('deep-house-signal-room.png');
  await page.screenshot({ path: imagePath });
  await info.attach('Deep House stage and APC40 performance desk', { path: imagePath, contentType: 'image/png' });

  await button(page, 'Show files').click();
  const download = page.waitForEvent('download');
  await button(files(page), 'Save show JSON').click();
  const saved = await readFile(await (await download).path(), 'utf8');
  const show = JSON.parse(saved);
  expect(show.look.laser.colorMode).toBe('custom');
  expect(show.look.motors.mode).toBe('manual');
  expect(show.look.led).toMatchObject({ visualMode: 'plasma', brightness: 1 });
  expect(show.activeCueId).toBe('deep-house-groove');
  await files(page).getByLabel('Open show file').setInputFiles({
    name: 'reopen.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(saved),
  });
  await expect(files(page)).toBeHidden();
  await expect(button(desk, 'Wall and movement Wall Plasma')).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(layout).toBeHidden();
  await expect(wallLevel).toHaveValue('1');
  expect(await wallLevel.evaluate(element => getComputedStyle(element).writingMode)).toBe('horizontal-tb');
  const narrowFit = await desk.evaluate(root => {
    const { left, right } = root.getBoundingClientRect();
    return left >= 0 && right <= window.innerWidth && document.documentElement.scrollWidth <= window.innerWidth;
  });
  expect(narrowFit).toBe(true);
});

test('APC40 mocked MIDI shares cue and pickup paths, latches blackout and suspends in Chase', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(installApcMidiMock);
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto('/?probe');
  await openExample(page);
  // Keep the graphics loop out of the fake clock used for MIDI and take scheduling.
  await page.evaluate(() => window.stageforgeProbe.setPreviewFramesPaused(true));
  expect(await page.evaluate(() => window.apcTest.calls)).toEqual([]);
  await openPorts(page);
  await button(panel(page), 'Connect controller').click();
  await expect(panel(page).getByText('APC40 mkII ready', { exact: true })).toBeVisible();
  const midiCalls = () => page.evaluate(() => window.apcTest.calls);
  const onConnect = await connectTraffic(page);
  expect(onConnect).toBeGreaterThan(143);
  await expect.poll(async () => (await midiCalls()).filter(([type]) => type === 'send').length).toBe(onConnect);
  const beforeLayout = await midiCalls();
  const layout = button(panel(page), 'Compact view');
  await layout.click();
  await expect(layout).toHaveAttribute('aria-pressed', 'true');
  await expect(panel(page).getByText('APC40 mkII ready', { exact: true })).toBeVisible();
  await layout.click();
  await expect(layout).toHaveAttribute('aria-pressed', 'false');
  await page.clock.runFor(70);
  expect(await midiCalls()).toEqual(beforeLayout);
  const extras = panel(page).getByText('More controls', { exact: true });
  await extras.click();
  const trussSpeed = fader(page, 'Truss speed');
  await expect(trussSpeed).toBeDisabled();
  const originalSpeed = await trussSpeed.inputValue();
  const pickup = Math.round(Number(originalSpeed) * 127);
  const turn = pickup < 64 ? 127 : 0;
  await emit(page, [0xb0, 0x15, pickup]);
  await emit(page, [0xb0, 0x15, turn]);
  await expect(trussSpeed).toHaveValue(originalSpeed);

  await button(panel(page), 'Truss Kinetic wave').click();
  await expect(trussSpeed).toBeEnabled();
  await emit(page, [0xb0, 0x15, pickup]);
  await emit(page, [0xb0, 0x15, turn]);
  await expect(trussSpeed).toHaveValue(String(turn / 127));
  await button(panel(page), 'Truss Manual hoists').click();
  await expect(trussSpeed).toBeDisabled();
  await extras.click();
  await emit(page, [0x90, 32, 127], 'in-other');
  expect((await look(page)).primaryColor).not.toBe('#ff243f');
  await emit(page, [0x90, 32, 127]);
  await expect.poll(async () => (await look(page)).primaryColor).toBe('#ff243f');
  await expect(button(panel(page), 'Lighting color Red')).toHaveAttribute('aria-pressed', 'true');
  await emit(page, [0x90, 32, 0]);
  await emit(page, [0x90, 0x53, 127]);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.activeCueId())).toBe('deep-house-groove');
  await emit(page, [0xb0, 7, 10]);
  await expect(fader(page, 'Beam level')).toHaveValue('0.66');
  await emit(page, [0xb0, 7, 110]);
  await expect.poll(async () => (await look(page)).beamIntensity).toBeCloseTo(110 / 127);
  await expect.poll(async () => Number(await fader(page, 'Beam level').inputValue())).toBeCloseTo(110 / 127, 2);
  await fader(page, 'Beam level').press('End');
  await emit(page, [0xb0, 7, 40]);
  await expect.poll(async () => (await look(page)).beamIntensity).toBe(1);
  // Clip Stop under column 3 stops the laser and lights; a second press brings the level back.
  const laserLevel = fader(page, 'Virtual laser level');
  const stopLaser = button(panel(page), 'Stop laser');
  const laserLed = async () => (await midiCalls()).findLast(([kind, port, bytes]) =>
    kind === 'send' && port === 'out-a' && bytes[0] === 0x92 && bytes[1] === 0x34);
  const laserBefore = await laserLevel.inputValue();
  expect(Number(laserBefore)).toBeGreaterThan(0);
  await emit(page, [0x92, 0x34, 127]);
  await expect(laserLevel).toHaveValue('0');
  await expect(stopLaser).toHaveAttribute('aria-pressed', 'true');
  await page.clock.runFor(70);
  await expect.poll(laserLed).toEqual(['send', 'out-a', [0x92, 0x34, 1]]);
  await emit(page, [0x82, 0x34, 0]);
  await emit(page, [0x92, 0x34, 127]);
  await expect(laserLevel).toHaveValue(laserBefore);
  await expect(stopLaser).toHaveAttribute('aria-pressed', 'false');
  await page.clock.runFor(70);
  await expect.poll(laserLed).toEqual(['send', 'out-a', [0x92, 0x34, 0]]);
  await emit(page, [0x82, 0x34, 0]);
  // Clip Stop 6 lowers the lift to its bottom trim, and a second press raises it again.
  const lift = fader(page, 'Simulated lift height');
  const liftBefore = await lift.inputValue();
  expect(Number(liftBefore)).toBeGreaterThan(0);
  await emit(page, [0x95, 0x34, 127]);
  await expect(lift).toHaveValue('0');
  await expect(button(panel(page), 'Lower lift')).toHaveAttribute('aria-pressed', 'true');
  await emit(page, [0x85, 0x34, 0]);
  await emit(page, [0x95, 0x34, 127]);
  await expect(lift).toHaveValue(liftBefore);
  await emit(page, [0x85, 0x34, 0]);
  // A Clip Stop note on a channel past the eight tracks is nothing.
  await page.clock.runFor(70);
  const quiet = await midiCalls();
  await emit(page, [0x98, 0x34, 127]);
  await emit(page, [0x88, 0x34, 0]);
  await page.clock.runFor(70);
  expect(await midiCalls()).toEqual(quiet);
  // On screen: stop the beams, then raise the fader. The stop ends by itself.
  const stopBeams = button(panel(page), 'Stop beams');
  await stopBeams.click();
  await expect(fader(page, 'Beam level')).toHaveValue('0');
  await expect(stopBeams).toHaveAttribute('aria-pressed', 'true');
  await fader(page, 'Beam level').press('End');
  await expect(stopBeams).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await look(page)).beamIntensity).toBe(1);
  await button(page, 'Show control').click();
  await page.getByTestId('clock-mode-chase').click();
  await button(page.getByRole('complementary', { name: 'Show control', exact: true }), 'Close show control').press('Enter');
  await expect(fader(page, 'Master dimmer')).toBeDisabled();
  await expect(button(panel(page), 'Stop beams')).toBeDisabled();
  await expect(button(panel(page), 'Blackout')).toBeEnabled();
  const before = await look(page);
  await emit(page, [0xb0, 14, 114]);
  await emit(page, [0x90, 0x54, 127]);
  expect((await look(page)).masterDimmer).toBe(before.masterDimmer);
  expect(await page.evaluate(() => window.stageforgeProbe.activeCueId())).toBe('deep-house-groove');
  await emit(page, [0x90, 0x51, 127]);
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(true);
  await emit(page, [0x80, 0x51, 127]);
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(true);
  await button(page, 'Operator blackout hold').press('Enter');
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(false);

  await button(page, 'Show control').click();
  const masterMode = page.getByTestId('clock-mode-master');
  await expect(masterMode).toBeVisible();
  await masterMode.press('Enter');
  await expect(masterMode).toHaveAttribute('aria-pressed', 'true');
  await button(page.getByRole('complementary', { name: 'Show control', exact: true }), 'Close show control').press('Enter');
  await button(page, 'Show cues').press('Enter');
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100);
  await button(page, 'Record take').press('Enter');
  await page.clock.runFor(1600);
  await button(page, 'Stop recording').press('Enter');
  await button(page, 'Replay take').press('Enter');
  await expect(fader(page, 'Master dimmer')).toBeDisabled();
  await emit(page, [0x80, 0x54, 127]);
  await emit(page, [0x90, 0x54, 127]);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.activeCueId())).toBe('deep-house-groove');
  await emit(page, [0x90, 0x51, 127]);
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(true);
  await button(page, 'Stop replay').press('Enter');
  await button(page, 'Operator blackout hold').press('Enter');
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(false);
  await expect(fader(page, 'Master dimmer')).toBeEnabled();
  await page.evaluate(() => window.apcTest.unplug());
  await expect(panel(page).getByText(/APC40 mkII disconnected/)).toBeVisible();
  await page.evaluate(() => window.apcTest.replug());
  await emit(page, [0x90, 0x51, 127]);
  expect((await look(page)).operatorBlackout).toBe(false);
  expect(await page.evaluate(() => window.apcTest.priorSync.events)).toBe(1);
  const traffic = await page.evaluate(() => window.apcTest.calls.filter(([type]) => type === 'send'));
  // Only notes (lights), control changes (knob rings) and SysEx are ever written, and only to the bound output.
  expect(traffic.every(([, port, bytes]) => port === 'out-a' &&
    ((bytes[0] & 0xf0) === 0x90 || bytes[0] === 0xb0 || bytes[0] === 0xf0))).toBe(true);
});

test('APC40 drops a pending identity on a mixed U1 show and Viewer entry and leaves the pack unavailable', async ({ page }) => {
  await page.addInitScript(installApcMidiMock);
  await page.goto('/?probe');
  await openExample(page);
  await page.evaluate(() => { window.apcTest.deferIdentity = true; });
  await openPorts(page);
  await button(panel(page), 'Connect controller').click();
  await expect.poll(() => page.evaluate(() => window.apcTest.calls.filter(([type]) => type === 'send').length)).toBe(1);
  await button(page, 'Show files').click();
  const show = JSON.parse(await readFile(sourceShow, 'utf8'));
  show.rig.floorFx[0].dmxUniverse = 1;
  const payload = {
    name: 'mixed-u1.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  };
  await files(page).getByLabel('Open show file').setInputFiles(payload);
  await expect(files(page)).toBeHidden();
  await expect(button(panel(page), 'Blackout')).toBeDisabled();
  await page.evaluate(() => { window.apcTest.identity(); window.apcTest.emit([0x90, 0x51, 127]); });
  expect((await look(page)).operatorBlackout).toBe(false);
  expect(await page.evaluate(() => window.apcTest.calls.filter(([type]) => type === 'send').length)).toBe(1);
  await button(page, 'Show files').click();
  await files(page).getByLabel('Open show in viewer').setInputFiles(payload);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.viewerMode())).toBe(true);
  await expect(panel(page)).toHaveCount(0);
});

const sends = page => page.evaluate(() => window.apcTest.calls.filter(([type]) => type === 'send'));
async function enableMidi(page) {
  await panel(page).getByText('MIDI controller connection', { exact: true }).click();
  await button(panel(page), 'Enable MIDI access').click();
}

test('another MIDI controller connects unidentified, plays the desk and is never sent pad lights or a mode message', async ({ page }) => {
  await page.addInitScript(installApcMidiMock);
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto('/?probe');
  await openExample(page);
  await enableMidi(page);
  const input = panel(page).getByRole('combobox', { name: 'Controller MIDI input' });
  const output = panel(page).getByRole('combobox', { name: 'Controller MIDI output' });
  // Every connected port is offered, APC40 mkII ports first.
  await expect(input.locator('option')).toHaveText(['Select input', 'APC40 mkII', 'Unrelated controller']);
  await input.selectOption('in-other');
  await expect(output).toHaveValue('out-other');
  await button(panel(page), 'Connect controller').click();
  await expect(panel(page).getByText(/did not identify as an APC40 mkII/)).toBeVisible();
  const inquiry = [['send', 'out-other', [0xf0, 0x7e, 0x7f, 6, 1, 0xf7]]];
  expect(await sends(page)).toEqual(inquiry);
  await emit(page, [0x90, 32, 127], 'in-other');
  await expect(button(panel(page), 'Lighting color Red')).toHaveAttribute('aria-pressed', 'true');
  await emit(page, [0x90, 110, 127], 'in-other');
  await expect(panel(page).getByText(/note 110 on, channel 1 · not used by the desk/)).toBeVisible();
  await emit(page, [0x90, 0x51, 127], 'in-other');
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(true);
  await button(page, 'Operator blackout hold').press('Enter');
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(false);
  // A second device appearing does not unbind the one in use.
  await page.evaluate(() => window.apcTest.addDuplicate());
  await expect(panel(page).getByText(/did not identify as an APC40 mkII/)).toBeVisible();
  await emit(page, [0x90, 33, 127], 'in-other');
  await expect(button(panel(page), 'Lighting color Amber')).toHaveAttribute('aria-pressed', 'true');
  expect(await sends(page)).toEqual(inquiry);

  // Input only: nothing at all is written to any device.
  await button(panel(page), 'Disconnect controller').click();
  await output.selectOption('');
  await page.evaluate(() => { window.apcTest.calls.length = 0; });
  await button(panel(page), 'Connect controller').click();
  await expect(panel(page).getByText(/did not identify as an APC40 mkII/)).toBeVisible();
  await emit(page, [0x90, 34, 127], 'in-other');
  await expect(button(panel(page), 'Lighting color Yellow')).toHaveAttribute('aria-pressed', 'true');
  expect(await sends(page)).toEqual([]);
  const wire = await page.evaluate(() => window.stageforgeProbe.physicalDmxSnapshot());
  expect([...wire.u1, ...wire.u2].every(byte => byte === 0)).toBe(true);
});

test('MIDI without SysEx still connects a controller, and the documented APC40 reply is still accepted', async ({ page }) => {
  await page.addInitScript(installApcMidiMock);
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto('/?probe');
  await openExample(page);
  await page.evaluate(() => { window.apcTest.denySysex = true; });
  await openPorts(page);
  await expect(panel(page).getByText(/SysEx is off/)).toBeVisible();
  await button(panel(page), 'Connect controller').click();
  await expect(panel(page).getByText(/did not identify as an APC40 mkII/)).toBeVisible();
  await emit(page, [0x90, 32, 127]);
  await expect(button(panel(page), 'Lighting color Red')).toHaveAttribute('aria-pressed', 'true');
  expect(await sends(page)).toEqual([]);
  expect(await page.evaluate(() => window.apcTest.calls.filter(([type]) => type === 'access'))).toEqual([['access', true], ['access', false]]);

  await page.reload();
  await openExample(page);
  await page.evaluate(() => { window.apcTest.documentedIntroduction = true; });
  await openPorts(page);
  await button(panel(page), 'Connect controller').click();
  await expect(panel(page).getByText('APC40 mkII ready', { exact: true })).toBeVisible();
  await expect.poll(async () => (await sends(page)).length).toBe(await connectTraffic(page));
});

test('a controller preset is made, taught from the controller, kept on the device, exported and imported', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(installApcMidiMock);
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto('/?probe');
  await openExample(page);
  await enableMidi(page);
  const desk = panel(page);
  const presets = desk.getByRole('combobox', { name: 'Controller preset', exact: true });
  await expect(presets.locator('option')).toHaveText(['Akai APC40 mkII (built in)']);
  // The built-in map is never edited: mapping is only offered on a preset of your own.
  await expect(button(desk, 'Edit mapping')).toHaveCount(0);
  await button(desk, 'New empty preset').click();
  await expect(desk.getByText('Made “My controller” with nothing mapped yet.')).toBeVisible();
  await expect(presets.locator('option')).toHaveText(['Akai APC40 mkII (built in)', 'My controller']);
  await expect(button(desk, 'Edit mapping')).toBeDisabled();
  await expect(desk.getByText('Connect your controller to edit this preset’s mapping.')).toBeVisible();
  await desk.getByRole('combobox', { name: 'Controller MIDI input' }).selectOption('in-other');
  await button(desk, 'Connect controller').click();
  await expect(desk.getByText(/did not identify as an APC40 mkII/)).toBeVisible();
  // Nothing is mapped yet, so the APC40 mkII's numbers do nothing.
  await emit(page, [0x90, 32, 127], 'in-other');
  await expect(desk.getByText(/note 32 on, channel 1 · not used by the desk/)).toBeVisible();
  await emit(page, [0x90, 32, 0], 'in-other');
  expect((await look(page)).primaryColor).not.toBe('#ff243f');

  await button(desk, 'Edit mapping').click();
  const mapper = desk.getByRole('group', { name: 'Controller mapping' });
  const prompt = mapper.getByRole('status');
  await expect(prompt).toHaveText(/Select a pad, button or fader below/);
  const red = button(desk, 'Lighting color Red');
  const amber = button(desk, 'Lighting color Amber');
  await red.click();
  await expect(red).toHaveAttribute('aria-pressed', 'true');
  await expect(prompt).toHaveText('Lighting color Red: Not set. Press a pad or button on your controller.');
  await emit(page, [0x99, 60, 100], 'in-other');
  // Learned and shown on the pad, and the next control is ready to be taught.
  await expect(red.locator('.apc-binding')).toHaveText('N60·10');
  await expect(prompt).toHaveText('Lighting color Amber: Not set. Press a pad or button on your controller.');
  // The pad that was just learned does not teach the next control as well.
  await emit(page, [0x89, 60, 0], 'in-other');
  await emit(page, [0x99, 60, 100], 'in-other');
  await emit(page, [0x89, 60, 0], 'in-other');
  await expect(amber.locator('.apc-binding')).toHaveText('–');
  await emit(page, [0x99, 61, 100], 'in-other');
  await expect(amber.locator('.apc-binding')).toHaveText('N61·10');
  // A fader is taught by moving it, and a note cannot be a fader.
  const mapBeam = button(desk, 'Map Beam level');
  await mapBeam.click();
  await expect(prompt).toHaveText('Beam level: Not set. Move a fader or knob on your controller.');
  await emit(page, [0x99, 62, 100], 'in-other');
  await expect(mapBeam).toHaveText('–');
  await emit(page, [0xb3, 21, 64], 'in-other');
  await expect(mapBeam).toHaveText('C21·4');
  await expect(prompt).toHaveText(/^Wash level: Not set\./);
  await amber.click();
  await button(mapper, 'Clear this control').click();
  await expect(amber.locator('.apc-binding')).toHaveText('–');
  // Mapping played nothing.
  expect((await look(page)).primaryColor).not.toBe('#ff243f');
  await button(mapper, 'Done mapping').click();
  await expect(mapper).toBeHidden();

  // The taught preset plays the desk, and still nothing but the identity question was ever written.
  await emit(page, [0x99, 60, 100], 'in-other');
  await expect(red).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await look(page)).primaryColor).toBe('#ff243f');
  const beamNow = Math.round((await look(page)).beamIntensity * 127);
  await emit(page, [0xb3, 21, beamNow], 'in-other');
  await emit(page, [0xb3, 21, 127], 'in-other');
  await expect.poll(async () => (await look(page)).beamIntensity).toBe(1);
  expect(await sends(page)).toEqual([['send', 'out-other', [0xf0, 0x7e, 0x7f, 6, 1, 0xf7]]]);

  const name = desk.getByRole('textbox', { name: 'Controller preset name' });
  await name.fill('Club grid');
  await name.press('Enter');
  await expect(presets.locator('option')).toHaveText(['Akai APC40 mkII (built in)', 'Club grid']);
  const download = page.waitForEvent('download');
  await button(desk, 'Export preset').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('club-grid.stageforge-controller.json');
  const exported = JSON.parse(await readFile(await file.path(), 'utf8'));
  expect(exported).toEqual({ format: 'stageforge-controller-preset', version: 1, name: 'Club grid', bindings: {
    'pad:0': { kind: 'note', number: 60, channel: 9 }, 'fader:beamIntensity': { kind: 'control', number: 21, channel: 3 },
  } });

  // Kept on this device: after a reload the preset is still there and still selected. It is not in the show file.
  await page.reload();
  await openExample(page);
  await desk.getByText('MIDI controller connection', { exact: true }).click();
  await expect(presets).toHaveValue(/^preset-/);
  await expect(desk.getByRole('textbox', { name: 'Controller preset name' })).toHaveValue('Club grid');
  const picker = desk.getByLabel('Import controller preset');
  const shared = { ...exported, bindings: { ...exported.bindings, blackout: { kind: 'note', number: 70, channel: null } } };
  await picker.setInputFiles({ name: 'shared.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(shared)) });
  await expect(desk.getByText('Imported “Club grid 2”.')).toBeVisible();
  await expect(presets.locator('option')).toHaveText(['Akai APC40 mkII (built in)', 'Club grid', 'Club grid 2']);
  // A file that gives one message to two controls is refused, with the reason.
  const clash = { ...shared, bindings: { ...shared.bindings, 'pad:1': { kind: 'note', number: 60, channel: null } } };
  await picker.setInputFiles({ name: 'clash.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(clash)) });
  await expect(desk.getByText('Note 60 is mapped to more than one control.')).toBeVisible();
  await picker.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(desk.getByText('That file is not a StageForge controller preset.')).toBeVisible();
  await expect(presets.locator('option')).toHaveCount(3);

  await button(desk, 'Delete preset').click();
  await button(desk, 'Confirm delete').click();
  await expect(desk.getByText('Deleted “Club grid 2”.')).toBeVisible();
  await expect(presets).toHaveValue('akai-apc40-mk2');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('stageforge.controllers.v1')));
  expect(stored.presets.map(preset => preset.name)).toEqual(['Club grid']);
  expect(stored.activeId).toBe('akai-apc40-mk2');
  await button(page, 'Show files').click();
  const save = page.waitForEvent('download');
  await button(files(page), 'Save show JSON').click();
  expect(await readFile(await (await save).path(), 'utf8')).not.toContain('stageforge-controller-preset');
});

test('the rest of the controller: held buttons, knobs with rings, endless tempo, looks, heads and their lights', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(installApcMidiMock);
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto('/?probe');
  await openExample(page);
  await openPorts(page);
  const desk = panel(page);
  await button(desk, 'Connect controller').click();
  await expect(desk.getByText('APC40 mkII ready', { exact: true })).toBeVisible();
  await expect.poll(async () => (await sends(page)).length).toBe(await connectTraffic(page));
  await desk.getByText('More controls', { exact: true }).click();
  const last = async () => (await sends(page)).at(-1)[2];
  const sent = async bytes => (await sends(page)).some(([, , data]) => String(data) === String(bytes));
  const value = name => fader(page, name).inputValue();

  // Track Select 4 flashes the wall for as long as it is held, and its light follows.
  const wallBefore = await value('LED wall brightness');
  expect(wallBefore).not.toBe('1');
  await emit(page, [0x93, 0x33, 127]);
  await expect(fader(page, 'LED wall brightness')).toHaveValue('1');
  await expect(button(desk, 'Flash wall')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(last).toEqual([0x93, 0x33, 1]);
  await emit(page, [0x83, 0x33, 0]);
  await expect(fader(page, 'LED wall brightness')).toHaveValue(wallBefore);
  await expect.poll(last).toEqual([0x93, 0x33, 0]);

  // Solo 3 leaves only the laser while it is held.
  const beamBefore = await value('Beam level');
  await emit(page, [0x92, 0x31, 127]);
  await expect(fader(page, 'Beam level')).toHaveValue('0');
  await expect(fader(page, 'Haze level')).toHaveValue('0');
  expect(Number(await value('Virtual laser level'))).toBeGreaterThan(0);
  await emit(page, [0x82, 0x31, 0]);
  await expect(fader(page, 'Beam level')).toHaveValue(beamBefore);

  // The knob above column 1 spreads the beams and nothing else; its ring is lit from the desk.
  const washSpread = await value('Wash spread');
  const spreadNow = Math.round(Number(await value('Beam spread')) * 127);
  await emit(page, [0xb0, 0x30, spreadNow]);
  await emit(page, [0xb0, 0x30, 12]);
  await expect(fader(page, 'Beam spread')).toHaveValue('0.09');
  expect(await value('Wash spread')).toBe(washSpread);
  await expect.poll(last).toEqual([0xb0, 0x30, 12]);
  // Right-hand knob 1 is the same column's speed, live at the same time.
  const speedNow = Math.round(Number(await value('Beam speed')) * 127);
  await emit(page, [0xb0, 0x10, speedNow]);
  await emit(page, [0xb0, 0x10, 120]);
  await expect(fader(page, 'Beam speed')).toHaveValue('0.94');
  await expect(fader(page, 'Beam spread')).toHaveValue('0.09');

  // The endless Tempo knob counts clicks: three up, one down, then half a BPM on the fine knob.
  const bpm = (await look(page)).bpm;
  await emit(page, [0xb0, 0x0d, 3]);
  await expect.poll(async () => (await look(page)).bpm).toBe(bpm + 3);
  await emit(page, [0xb0, 0x0d, 127]);
  await expect.poll(async () => (await look(page)).bpm).toBe(bpm + 2);
  await emit(page, [0xb0, 0x2f, 5]);
  await expect.poll(async () => (await look(page)).bpm).toBe(bpm + 2.5);

  // Activator 3 picks the Circle movement look. The pad that does the same lights with it.
  await emit(page, [0x92, 0x32, 127]);
  await emit(page, [0x82, 0x32, 0]);
  await expect(button(desk, 'Move Circle')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(desk, 'Wall and movement Movement Circle')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => sent([0x92, 0x32, 1])).toBe(true);
  // A/B 6 sets the truss to High roof, and lights orange.
  await emit(page, [0x95, 0x42, 127]);
  await emit(page, [0x85, 0x42, 0]);
  await expect(button(desk, 'Truss High roof')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => sent([0x95, 0x42, 2])).toBe(true);
  await expect(fader(page, 'Simulated lift height')).toBeDisabled();
  await emit(page, [0x94, 0x42, 127]);
  await emit(page, [0x84, 0x42, 0]);
  await expect(fader(page, 'Simulated lift height')).toBeEnabled();

  // Sends makes the colour pads address the beams alone; User, the washes; Pan, all the heads again.
  await emit(page, [0x90, 0x58, 127]);
  await emit(page, [0x80, 0x58, 0]);
  await expect(button(desk, 'Beams only')).toHaveAttribute('aria-pressed', 'true');
  await emit(page, [0x90, 32, 127]);
  await emit(page, [0x80, 32, 0]);
  await expect(button(desk, 'Lighting color Red')).toHaveAttribute('aria-pressed', 'true');
  await emit(page, [0x90, 0x59, 127]);
  await emit(page, [0x80, 0x59, 0]);
  await expect(button(desk, 'Washes only')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(desk, 'Lighting color Red')).toHaveAttribute('aria-pressed', 'false');
  await emit(page, [0x90, 0x57, 127]);
  await emit(page, [0x80, 0x57, 0]);
  await expect(button(desk, 'All heads')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(desk, 'Lighting color Red')).toHaveAttribute('aria-pressed', 'false');

  // The first button under the right-hand knobs holds the blinders, as the desk's own bump button does.
  const blinders = page.locator('.bump-btn', { hasText: 'BLINDERS' });
  await emit(page, [0x90, 0x3a, 127]);
  await expect(button(desk, 'Blinders')).toHaveAttribute('aria-pressed', 'true');
  await expect(blinders).toHaveAttribute('aria-pressed', 'true');
  await emit(page, [0x80, 0x3a, 0]);
  await expect(blinders).toHaveAttribute('aria-pressed', 'false');

  // On screen a hold is held with the keyboard or the mouse.
  const hazeBefore = await value('Haze level');
  await button(desk, 'Flash haze').focus();
  await page.keyboard.down('Enter');
  await expect(fader(page, 'Haze level')).toHaveValue('1');
  await page.keyboard.up('Enter');
  await expect(fader(page, 'Haze level')).toHaveValue(hazeBefore);
  // Next cue and previous cue on the arrows.
  await emit(page, [0x90, 0x60, 127]);
  await emit(page, [0x80, 0x60, 0]);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.activeCueId())).toBe('deep-house-groove');
  await emit(page, [0x90, 0x61, 127]);
  await emit(page, [0x80, 0x61, 0]);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.activeCueId())).toBe('deep-house-intro');

  // A controller that goes away while a button is held lets go of it. Nothing physical was ever driven.
  const wallNow = await value('LED wall brightness');
  await emit(page, [0x93, 0x33, 127]);
  await expect(fader(page, 'LED wall brightness')).toHaveValue('1');
  await button(desk, 'Disconnect controller').click();
  await expect(fader(page, 'LED wall brightness')).toHaveValue(wallNow);
  const wire = await page.evaluate(() => window.stageforgeProbe.physicalDmxSnapshot());
  expect([...wire.u1, ...wire.u2].every(byte => byte === 0)).toBe(true);
});

test('the desk shows whether a controller is connected, connects in one step and keeps playing with its panel closed', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(installApcMidiMock);
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto('/?probe');
  await openExample(page);
  const desk = panel(page);
  const link = desk.getByRole('status', { name: 'Controller connection' });
  const sent = async bytes => (await sends(page)).some(([, , data]) => String(data) === String(bytes));
  await expect(link).toHaveText('No controller connected');
  // One press: MIDI is asked for, the APC40 mkII and its own output are picked, and the desk says so.
  await button(desk, 'Connect now').click();
  await expect(link).toHaveText('APC40 mkII connected');
  await expect(button(desk, 'Connect now')).toHaveCount(0);
  await desk.getByText('MIDI controller connection', { exact: true }).click();
  await expect(desk.getByRole('combobox', { name: 'Controller MIDI input' })).toHaveValue('in-a');
  await expect(desk.getByRole('combobox', { name: 'Controller MIDI output' })).toHaveValue('out-a');
  await expect.poll(async () => (await sends(page)).length).toBe(await connectTraffic(page));

  // Closing the panel only gets it out of the way of the stage: the controller stays connected and keeps playing.
  await button(desk, 'Close APC40 desk').click();
  await expect(desk.getByRole('group', { name: 'Scene buttons' })).toHaveCount(0);
  await expect(link).toHaveText('APC40 mkII connected');
  await emit(page, [0x90, 32, 127]);
  await emit(page, [0x80, 32, 0]);
  await expect.poll(async () => (await look(page)).primaryColor).toBe('#ff243f');
  // The same in Cinema mode, where the whole desk is hidden.
  await page.keyboard.press('h');
  await expect(desk).toHaveCount(0);
  await emit(page, [0x90, 33, 127]);
  await emit(page, [0x80, 33, 0]);
  await expect.poll(async () => (await look(page)).primaryColor).toBe('#ff931a');
  await page.keyboard.press('h');
  await expect(link).toHaveText('APC40 mkII connected');

  // Stop All Clips is the blackout, on and off. It has no light of its own, so the scene buttons stay red while it is on.
  await emit(page, [0x90, 0x51, 127]);
  await emit(page, [0x80, 0x51, 0]);
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(true);
  await expect.poll(() => sent([0x90, 0x56, 5])).toBe(true);
  expect(await sent([0x90, 0x51, 1])).toBe(false);
  await emit(page, [0x90, 0x51, 127]);
  await emit(page, [0x80, 0x51, 0]);
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(false);
  // The scene lights go back to their own colours: the last one sent is no longer red.
  await expect.poll(async () => (await sends(page)).filter(([, , data]) => data[0] === 0x90 && data[1] === 0x56).at(-1)[2][2]).not.toBe(5);

  // Master, right under it, is the other kind: every level to zero and the stage blacked out, set dressing
  // included, with nothing remembered.
  await button(desk, 'APC40 performance').click();
  await expect(button(desk, 'Blackout')).toHaveAttribute('aria-pressed', 'false');
  await emit(page, [0x90, 0x50, 127]);
  await emit(page, [0x80, 0x50, 0]);
  for (const name of ['Beam level', 'Wash level', 'Virtual laser level', 'LED wall brightness', 'Haze level']) {
    await expect(fader(page, name)).toHaveValue('0');
  }
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(true);
  await expect.poll(() => sent([0x90, 0x50, 1])).toBe(true);
  // Bringing one level up ends the dark by itself, and only that level comes back.
  await fader(page, 'Beam level').press('ArrowUp');
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(false);
  await expect(fader(page, 'Beam level')).toHaveValue('0.01');
  await expect(fader(page, 'Wash level')).toHaveValue('0');
  await expect.poll(() => sent([0x90, 0x50, 0])).toBe(true);

  // Unplugged: the desk says so at once. Plugged back in, one press brings it back.
  await page.evaluate(() => window.apcTest.unplug());
  await expect(link).toHaveText('No controller connected');
  await page.evaluate(() => window.apcTest.replug());
  await button(desk, 'Connect now').click();
  await expect(link).toHaveText('APC40 mkII connected');
});
