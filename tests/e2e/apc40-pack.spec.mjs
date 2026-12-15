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
      physical: p.physicalDmxSnapshot(), serial: p.serialDmxSnapshot?.(), simulated: p.simulatedDmxSnapshot?.()[3] };
  });
}

test('APC40 Deep House opens silently and plays independent rendered lighting, laser and lift with keyboard and mouse @safety', async ({ page }, info) => {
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
  if (process.env.PW_PRODUCTION !== '1') {
    expect(high.serial.u1.every(byte => byte === 0) && high.serial.u2.every(byte => byte === 0)).toBe(true);
    expect(high.simulated.some(Boolean)).toBe(true);
  }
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
  if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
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

async function connectApc(page) {
  await openPorts(page);
  await button(panel(page), 'Connect controller').click();
  await expect(panel(page).locator('.apc-link')).toHaveAttribute('data-link', 'apc');
}

test('APC40 Nudge + moves the light clock 10 ms later at 124 BPM and reports the shift @safety', async ({ page }) => {
  await page.addInitScript(installApcMidiMock);
  await page.goto('/?probe');
  await openExample(page);
  await connectApc(page);

  await emit(page, [0xb0, 0x0d, 2]);
  await expect.poll(async () => (await look(page)).bpm).toBe(124);
  const offset = () => page.evaluate(() => window.stageforgeProbe.lightClockOffsetMs());
  expect(await offset()).toBe(0);
  await emit(page, [0x90, 0x65, 127]);
  await expect(page.getByText('Beat 10 ms later', { exact: true })).toBeVisible();
  expect(await offset()).toBe(10);
  expect((await look(page)).bpm).toBe(124);
  await emit(page, [0x90, 0x64, 127]);
  await expect(page.getByText('Beat 10 ms earlier', { exact: true })).toBeVisible();
  expect(await offset()).toBe(0);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('APC40 shifts the lighting pulse with Beat sync on and gridless audio playing @safety', async ({ page }) => {
  await page.addInitScript(installApcMidiMock);
  await page.goto('/?probe');
  await openExample(page);
  await connectApc(page);
  const audio = button(page, 'Audio settings');
  if (await audio.getAttribute('aria-expanded') !== 'true') await audio.click();
  const settings = page.getByRole('region', { name: 'Audio settings', exact: true });
  await button(settings, 'Play synth demo').click();
  await expect(button(page, 'Pause')).toBeVisible();
  await expect(settings).toBeHidden();
  await audio.click();
  await expect(button(settings, 'Beat sync Off')).toBeVisible();
  await emit(page, [0x90, 0x5a, 127]);
  await expect(button(settings, 'Beat sync On')).toBeVisible();
  const { bpm } = await look(page);
  for (const [note, offsetMs] of [[0x65, 10], [0x64, 0], [0x64, -10]]) {
    await emit(page, [0x90, note, 127]);
    await emit(page, [0x80, note, 0]);
    expect(await page.evaluate(() => window.stageforgeProbe.lightClockOffsetMs())).toBe(offsetMs);
    if (offsetMs === 0) continue;
    const toast = offsetMs > 0 ? 'Beat 10 ms later' : 'Beat 10 ms earlier';
    await expect(page.getByText(toast, { exact: true })).toBeVisible();
    const frame = await page.evaluate(bpm => {
      const probe = window.stageforgeProbe;
      const period = 120 / bpm;
      const currentCycle = Math.floor(probe.lightingBeat().elapsedSeconds / period);
      // Sample the rising pulse at a fixed phase using the live audio input.
      const elapsedMs = (currentCycle + 1 + 1 / 12) * period * 1000;
      probe.setPreviewFramesPaused(true);
      try {
        probe.stepAndReadLuminance(16.667, undefined, elapsedMs);
        return { ...probe.lightingBeat(), gridless: probe.beatGrid() === null };
      } finally {
        probe.setPreviewFramesPaused(false);
      }
    }, bpm);
    const at = seconds => 0.15 * Math.max(0, Math.sin(seconds * (bpm / 60) * Math.PI));
    const shifted = at(frame.elapsedSeconds - offsetMs / 1000);
    expect(frame.gridless).toBe(true);
    expect(Math.abs(shifted - at(frame.elapsedSeconds))).toBeGreaterThan(0.001);
    expect(Math.abs(frame.pulse - shifted)).toBeLessThan(0.000001);
  }
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('APC40 reports the mapped demo tempo lock and explains Record while the wall is off @safety', async ({ page }) => {
  await page.addInitScript(installApcMidiMock);
  await page.goto('/?probe');
  await openExample(page);
  await connectApc(page);
  await button(page, 'Play demo').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.audioPlaybackTime()),
    { timeout: 20_000 }).toBeGreaterThan(0.1);

  const tempoToast = page.getByText('The demo track sets its own tempo', { exact: true });
  const wallToast = page.getByText('The demo has the LED wall off', { exact: true });
  await page.evaluate(() => window.stageforgeProbe.seekTrack(0.4));
  await page.evaluate(() => window.apcTest.burst([[0x90, 0x63, 127], [0x90, 0x5d, 127], [0x80, 0x5d, 0]]));
  await expect(tempoToast).toBeVisible();
  await expect(wallToast).toBeHidden();
  await expect(tempoToast).toBeHidden();

  await emit(page, [0xb0, 0x0d, 2]);
  await expect(tempoToast).toBeVisible();
  await expect(tempoToast).toBeHidden();

  await emit(page, [0x90, 0x5d, 127]);
  await expect(wallToast).toBeVisible();
  await emit(page, [0x80, 0x5d, 0]);
  await page.evaluate(() => window.stageforgeProbe.seekTrack(150));
  const visuals = () => page.evaluate(() => window.stageforgeProbe.showcaseVisuals());
  await expect.poll(async () => (await visuals()).wallBrightness).toBeGreaterThan(0);
  expect((await visuals()).wallMode).not.toBe(4);
  await emit(page, [0x90, 0x5d, 127]);
  await expect.poll(async () => (await visuals()).wallMode).toBe(4);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('APC40 mocked MIDI shares cue, pickup and Clip Stop paths with the desk @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(installApcMidiMock);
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
  await page.waitForTimeout(70);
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
  await extras.click();
  // Both presses can arrive in the same MIDI burst, before React updates the fader.
  const beamBefore = await fader(page, 'Beam level').inputValue();
  await page.evaluate(() => window.apcTest.burst([
    [0x90, 0x34, 127], [0x80, 0x34, 0], [0x90, 0x34, 127], [0x80, 0x34, 0],
    [0x90, 0x58, 127], [0x80, 0x58, 0],
  ]));
  await expect(button(panel(page), 'Beams only')).toHaveAttribute('aria-pressed', 'true');
  await expect(fader(page, 'Beam level')).toHaveValue(beamBefore);
  await expect(button(panel(page), 'Stop beams')).toHaveAttribute('aria-pressed', 'false');
  await button(panel(page), 'All heads').click();
  await extras.click();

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
  await expect.poll(laserLed).toEqual(['send', 'out-a', [0x92, 0x34, 1]]);
  await emit(page, [0x82, 0x34, 0]);
  await emit(page, [0x92, 0x34, 127]);
  await expect(laserLevel).toHaveValue(laserBefore);
  await expect(stopLaser).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(laserLed).toEqual(['send', 'out-a', [0x92, 0x34, 0]]);
  await emit(page, [0x82, 0x34, 0]);
  // Clip Stop 6 lowers the lift to its bottom trim, and a second press raises it again.
  const lift = fader(page, 'Simulated lift height');
  const liftBefore = await lift.inputValue();
  expect(Number(liftBefore)).toBeGreaterThan(0);
  const liftTrafficStart = (await midiCalls()).length;
  const liftLamp = async () => (await midiCalls()).slice(liftTrafficStart)
    .filter(([kind, port, data]) => kind === 'send' && port === 'out-a' && data[0] === 0x95 && data[1] === 0x34)
    .map(([, , data]) => data[2]);
  await emit(page, [0x95, 0x34, 127]);
  await expect(lift).toHaveValue('0');
  await expect(button(panel(page), 'Lower lift')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(liftLamp).toEqual([1]);
  await emit(page, [0x85, 0x34, 0]);
  await emit(page, [0x95, 0x34, 127]);
  await expect(lift).toHaveValue(liftBefore);
  await expect.poll(liftLamp).toEqual([1, 0]);
  await emit(page, [0x85, 0x34, 0]);
  // A Clip Stop note on a channel past the eight tracks is nothing.
  const quiet = await midiCalls();
  await emit(page, [0x98, 0x34, 127]);
  await emit(page, [0x88, 0x34, 0]);
  await page.waitForTimeout(70);
  expect(await midiCalls()).toEqual(quiet);
  // On screen: stop the beams, then raise the fader. The stop ends by itself.
  const stopBeams = button(panel(page), 'Stop beams');
  await stopBeams.click();
  await expect(fader(page, 'Beam level')).toHaveValue('0');
  await expect(stopBeams).toHaveAttribute('aria-pressed', 'true');
  await fader(page, 'Beam level').press('End');
  await expect(stopBeams).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await look(page)).beamIntensity).toBe(1);
});

test('APC40 Play switches off when sharing ends between preview frames @safety', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.addInitScript(installApcMidiMock);
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const context = new AudioContext();
      const stream = context.createMediaStreamDestination().stream;
      window.sharedAudioTrack = stream.getAudioTracks()[0];
      const canvas = document.createElement('canvas');
      return new MediaStream([window.sharedAudioTrack, ...canvas.captureStream(1).getVideoTracks()]);
    };
  });
  await page.goto('/?probe');
  await openExample(page);
  const desk = panel(page);
  await openPorts(page);
  await button(desk, 'Connect controller').click();
  await expect(desk.getByText('APC40 mkII ready', { exact: true })).toBeVisible();
  const playLamp = () => page.evaluate(() => window.apcTest.calls.findLast(([kind, port, bytes]) =>
    kind === 'send' && port === 'out-a' && bytes[0] === 0x90 && bytes[1] === 0x5b)?.[2][2]);
  await desk.getByText('More controls', { exact: true }).click();
  const play = button(desk, 'Play or pause music');
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  await button(page, 'Audio settings').click();
  await button(page, 'Computer audio').click();
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(playLamp).toBe(1);
  const tick = await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.setPreviewFramesPaused(true);
    window.sharedAudioTrack.stop();
    window.sharedAudioTrack.dispatchEvent(new Event('ended'));
    return probe.controlLoopHealth().seq;
  });
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(playLamp).toBe(0);
  expect(await page.evaluate(() => window.stageforgeProbe.controlLoopHealth().seq)).toBe(tick);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('APC40 suspends cue and fader writes in Chase and replay while blackout stays available @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(installApcMidiMock);
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto('/?probe');
  await openExample(page);
  const desk = panel(page);
  await button(desk, 'Connect now').click();
  await expect(desk.getByRole('status', { name: 'Controller connection' })).toHaveText('APC40 mkII connected');
  await emit(page, [0x90, 0x53, 127]);
  await emit(page, [0x80, 0x53, 0]);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.activeCueId())).toBe('deep-house-groove');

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

  const returnToMaster = page.getByTestId('clock-badge-master');
  await expect(returnToMaster).toBeVisible();
  await returnToMaster.press('Enter');
  await expect(fader(page, 'Master dimmer')).toBeEnabled();
  await button(page, 'Show cues').press('Enter');
  await button(page, 'Record take').press('Enter');
  await expect(button(page, 'Stop recording')).toBeVisible();
  // Give the replay assertions time to run while skipping intervening recording frames.
  await page.clock.fastForward(30_000);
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
  await expect(desk.getByText('Select Connect now to bind again.')).toBeVisible();
  await button(desk, 'Hide desk').click();
  await expect(desk.getByRole('status', { name: 'Controller connection' })).toHaveText('APC40 mkII disconnected');
  await expect(desk.getByText('Select Connect now to bind again.')).toBeVisible();
  await page.evaluate(() => window.apcTest.replug());
  await emit(page, [0x90, 0x51, 127]);
  // The separate sync listener only receives messages sent to its own input.
  await emit(page, [0x90, 0x51, 127], 'in-other');
  expect((await look(page)).operatorBlackout).toBe(false);
  expect(await page.evaluate(() => window.apcTest.priorSync.events)).toBe(1);
  const traffic = await page.evaluate(() => window.apcTest.calls.filter(([type]) => type === 'send'));
  // Only notes (lights), control changes (knob rings) and SysEx are ever written, and only to the bound output.
  expect(traffic.every(([, port, bytes]) => port === 'out-a' &&
    ((bytes[0] & 0xf0) === 0x90 || bytes[0] === 0xb0 || bytes[0] === 0xf0))).toBe(true);
});

test('APC40 drops a pending identity on a mixed U1 show and Viewer entry and leaves the pack unavailable @safety', async ({ page }) => {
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
  await page.evaluate(fileName => {
    const read = File.prototype.text;
    File.prototype.text = async function () {
      if (this.name === fileName) {
        File.prototype.text = read;
        await new Promise(resolve => { window.finishApcTestRead = resolve; });
      }
      return read.call(this);
    };
  }, payload.name);
  await files(page).getByLabel('Open show file').setInputFiles(payload);
  await expect.poll(() => page.evaluate(() => typeof window.finishApcTestRead)).toBe('function');
  await button(files(page), 'Close Show files').press('Enter');
  await expect(files(page)).toBeHidden();
  await expect(button(panel(page), 'Blackout')).toBeDisabled();
  await page.evaluate(() => window.finishApcTestRead());
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().floorFx[0].dmxUniverse), { timeout: 30_000 }).toBe(1);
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

test('another MIDI controller connects unidentified, plays the desk and is never sent pad lights or a mode message @safety', async ({ page }) => {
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

test('MIDI without SysEx still connects a controller, and the documented APC40 reply is still accepted @safety', async ({ page }) => {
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

test('a controller preset is made, taught from the controller, kept on the device, exported and imported @safety', async ({ page }) => {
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
  expect(exported).toEqual({ format: 'stageforge-controller-preset', version: 2, name: 'Club grid', bindings: {
    'pad:0': { kind: 'note', number: 60, channel: 9 }, 'fader:beamIntensity': { kind: 'control', number: 21, channel: 3 },
  }, targets: {} });

  // Kept on this device: after a reload the preset is still there and still selected. It is not in the show file.
  await page.reload();
  await openExample(page);
  await desk.getByText('MIDI controller connection', { exact: true }).click();
  await expect(presets).toHaveValue(/^preset-/);
  await expect(desk.getByRole('textbox', { name: 'Controller preset name' })).toHaveValue('Club grid');
  const picker = desk.getByLabel('Import controller preset');
  const shared = { ...exported, version: 1, bindings: { ...exported.bindings, blackout: { kind: 'note', number: 70, channel: null } } };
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

function beatGridTrack() {
  const sampleRate = 22050;
  const samples = 16 * sampleRate;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // Mono
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    const phase = (i / sampleRate) % 0.5;
    if (phase < 0.08) {
      const kick = Math.sin(2 * Math.PI * 90 * phase) * (1 - phase / 0.08);
      wav.writeInt16LE(Math.round(30000 * kick), 44 + i * 2);
    }
  }
  return wav;
}

test('cue recall overrides a batched tempo request even when both specify the same BPM @safety', async ({ page }) => {
  await page.addInitScript(installApcMidiMock);
  await page.goto('/?probe');
  await openExample(page);
  const show = JSON.parse(await readFile(sourceShow, 'utf8'));
  show.cues.find(cue => cue.id === 'deep-house-intro').state.bpm = 128;
  show.cues.find(cue => cue.id === 'deep-house-groove').state.bpm = 122;
  show.cues.find(cue => cue.id === 'deep-house-build').state.bpm = 128;
  await button(page, 'Show files').click();
  await files(page).getByLabel('Open show file').setInputFiles({
    name: 'cue-tempos.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(files(page)).toBeHidden();
  await openPorts(page);
  const desk = panel(page);
  await button(desk, 'Connect controller').click();
  await expect(desk.locator('.apc-link')).toHaveAttribute('data-link', 'apc');

  const audio = button(page, 'Audio settings');
  if (await audio.getAttribute('aria-expanded') !== 'true') await audio.click();
  const settings = page.getByRole('region', { name: 'Audio settings', exact: true });
  const chooser = page.waitForEvent('filechooser');
  await button(settings, 'Load track').click();
  await (await chooser).setFiles({ name: 'beat-grid.wav', mimeType: 'audio/wav', buffer: beatGridTrack() });
  await expect(settings.getByText('beat-grid', { exact: true })).toBeVisible();
  const grid = settings.getByText(/^\d+\.\d BPM · /);
  await expect(grid).toBeVisible({ timeout: 15_000 });

  await emit(page, [0x90, 0x52, 127]);
  await emit(page, [0x80, 0x52, 0]);
  await expect.poll(async () => (await look(page)).bpm).toBe(128);
  await button(settings, 'Increase tempo').click();
  await expect(grid).toHaveText(/^130\.0 BPM · /);
  const originalGrid = await grid.innerText();
  await button(page, 'Audio settings').click();
  await emit(page, [0x90, 0x52, 127]);
  await expect.poll(async () => (await look(page)).bpm).toBe(128);
  // Groove recalls the same BPM as the queued knob edit without retiming the track.
  await page.evaluate(() => window.apcTest.burst([[0xb0, 0x0d, 122], [0x90, 0x53, 127]]));
  const scenes = desk.getByRole('group', { name: 'Scene buttons' });
  await expect(button(scenes, 'Groove')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await look(page)).bpm).toBe(122);
  await button(page, 'Audio settings').click();
  await expect(grid).toHaveText(originalGrid);
  await emit(page, [0xb0, 0x0d, 1]);
  await expect(grid).toHaveText(/^123\.0 BPM · /);
  const beatGrid = () => page.evaluate(() => window.stageforgeProbe.beatGrid());
  const clockOffset = () => page.evaluate(() => window.stageforgeProbe.lightClockOffsetMs());
  const before = await beatGrid();
  await expect(button(settings, 'Beat sync Off')).toBeVisible();
  await expect(button(page, 'Pause')).toBeVisible();
  await emit(page, [0x90, 0x65, 127]);
  await emit(page, [0x80, 0x65, 0]);
  await expect(page.getByText('Beat 10 ms later', { exact: true })).toBeVisible();
  expect(await clockOffset()).toBe(10);
  expect(await beatGrid()).toEqual(before);

  await emit(page, [0x90, 0x5a, 127]);
  await expect(button(settings, 'Beat sync On')).toBeVisible();
  await emit(page, [0x90, 0x5b, 127]);
  await expect(button(page, 'Play track')).toBeVisible();
  await expect(page.getByText('Beat 10 ms later', { exact: true })).toBeHidden();
  await emit(page, [0x90, 0x65, 127]);
  await expect(page.getByText('Beat 10 ms later', { exact: true })).toBeVisible();
  const after = await beatGrid();
  expect(after.bpm).toBe(123);
  expect(after.anchorMs).toBeCloseTo((before.anchorMs ?? before.offsetMs) + 10);
  expect(await clockOffset()).toBe(10);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('the rest of the controller: held buttons, knobs with rings, endless tempo, looks, heads and their lights @safety', async ({ page }) => {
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
  const lastLamp = async (status, note) => (await sends(page))
    .filter(([, , data]) => data[0] === status && data[1] === note).at(-1)?.[2][2];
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
  await expect.poll(() => lastLamp(0x92, 0x31)).toBe(0);

  // The knob above column 1 spreads the beams and nothing else; its ring is lit from the desk.
  const washSpread = await value('Wash spread');
  const spreadNow = Math.round(Number(await value('Beam spread')) * 127);
  await emit(page, [0xb0, 0x30, spreadNow]);
  await emit(page, [0xb0, 0x30, 12]);
  await expect(fader(page, 'Beam spread')).toHaveValue('0.09');
  expect(await value('Wash spread')).toBe(washSpread);
  await expect.poll(() => lastLamp(0xb0, 0x30)).toBe(12);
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
  await expect.poll(() => lastLamp(0x92, 0x32)).toBe(1);
  // A/B 6 sets the truss to High roof, and lights orange.
  await emit(page, [0x95, 0x42, 127]);
  await emit(page, [0x85, 0x42, 0]);
  await expect(button(desk, 'Truss High roof')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => lastLamp(0x95, 0x42)).toBe(2);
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
  // Hiding the desk unmounts its buttons while MIDI stays connected.
  await button(desk, 'Flash haze').focus();
  await page.keyboard.down('Enter');
  await expect(fader(page, 'Haze level')).toHaveValue('1');
  await button(desk, 'Hide desk').evaluate(element => element.click());
  await expect(desk.getByRole('status', { name: 'Controller connection' })).toHaveText('APC40 mkII connected');
  await button(desk, 'Show desk').click();
  await expect(fader(page, 'Haze level')).toHaveValue(hazeBefore);
  await page.keyboard.up('Enter');
  if (!await button(desk, 'Raise lift').isVisible()) await desk.getByText('More controls', { exact: true }).click();
  await expect(button(desk, 'Raise lift')).toBeEnabled();

  // A MIDI truss mode change disables a held screen button and releases it without a keyup.
  await button(desk, 'Raise lift').focus();
  await page.keyboard.down('Enter');
  await expect(button(desk, 'Raise lift')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.apcTest.burst([[0x95, 0x42, 127], [0x85, 0x42, 0]]));
  await expect(button(desk, 'Raise lift')).toBeDisabled();
  await expect(button(desk, 'Raise lift')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.up('Enter');
  await page.evaluate(() => window.apcTest.burst([[0x94, 0x42, 127], [0x84, 0x42, 0]]));

  // Lift sliders stay enabled for the gesture, but dispatch refuses moves after
  // the new truss mode takes ownership.
  for (const [label, horizontal] of [['Simulated lift height', false], ['Lift tilt', true]]) {
    const slider = fader(page, label);
    await expect(slider).toBeEnabled();
    await slider.scrollIntoViewIfNeeded();
    const bounds = await slider.boundingBox();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.evaluate(() => window.apcTest.burst([[0x95, 0x42, 127], [0x85, 0x42, 0]]));
    await expect(button(desk, 'Raise lift')).toBeDisabled();
    await expect(slider).toBeEnabled();
    const parked = await slider.inputValue();
    await page.mouse.move(bounds.x + (horizontal ? 2 : bounds.width / 2),
      bounds.y + (horizontal ? bounds.height / 2 : bounds.height - 2), { steps: 5 });
    await expect(slider).toHaveValue(parked);
    await page.mouse.up();
    await expect(slider).toBeDisabled();
    await page.evaluate(() => window.apcTest.burst([[0x94, 0x42, 127], [0x84, 0x42, 0]]));
  }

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
  await desk.getByText('MIDI controller connection', { exact: true }).click();
  await button(desk, 'Disconnect controller').click();
  await expect(fader(page, 'LED wall brightness')).toHaveValue(wallNow);
  const wire = await page.evaluate(() => window.stageforgeProbe.physicalDmxSnapshot());
  expect([...wire.u1, ...wire.u2].every(byte => byte === 0)).toBe(true);
});

test('the desk shows whether a controller is connected, connects in one step and keeps playing with its panel closed @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(installApcMidiMock);
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto('/?probe');
  await openExample(page);
  const desk = panel(page);
  const link = desk.getByRole('status', { name: 'Controller connection' });
  const lastLamp = async note => (await sends(page))
    .filter(([, , data]) => data[0] === 0x90 && data[1] === note).at(-1)?.[2][2];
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
  await button(desk, 'Hide desk').click();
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
  const sceneLamp = await lastLamp(0x56);
  await emit(page, [0x90, 0x51, 127]);
  await emit(page, [0x80, 0x51, 0]);
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(true);
  await expect.poll(() => lastLamp(0x56), { message: 'Blackout scene lamp turns red after the blip' }).toBe(5);
  expect(await lastLamp(0x51)).toBeUndefined();
  await emit(page, [0x90, 0x51, 127]);
  await emit(page, [0x80, 0x51, 0]);
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(false);
  // The scene lights go back to their own colours: the last one sent is no longer red.
  await expect.poll(() => lastLamp(0x56)).toBe(sceneLamp);

  // Clear commits the blackout and lamps' source levels together, even inside a MIDI burst.
  await button(desk, 'Show desk').click();
  const blackout = button(desk, 'Blackout');
  await expect(blackout).toHaveAttribute('aria-pressed', 'false');
  const clearSnapshot = await blackout.evaluate(element => {
    window.apcTest.burst([[0x90, 0x50, 127], [0x80, 0x50, 0]]);
    return {
      blackout: element.getAttribute('aria-pressed'),
      beam: window.stageforgeProbe.showStateSummary().beamIntensity,
    };
  });
  expect(clearSnapshot).toEqual({ blackout: 'true', beam: 0 });
  for (const name of ['Beam level', 'Wash level', 'Virtual laser level', 'LED wall brightness', 'Haze level']) {
    await expect(fader(page, name)).toHaveValue('0');
  }
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(true);
  await expect.poll(() => lastLamp(0x50), { message: 'Master lamp turns on after Clear' }).toBe(1);
  for (const note of [0x33, 0x62]) {
    await emit(page, [0x90, note, 127]);
    await expect(fader(page, 'Beam level')).toHaveValue('1');
    await expect(button(desk, 'Blackout')).toHaveAttribute('aria-pressed', 'true');
    await emit(page, [0x80, note, 0]);
    await expect(fader(page, 'Beam level')).toHaveValue('0');
    await expect(button(desk, 'Blackout')).toHaveAttribute('aria-pressed', 'true');
  }
  // Bringing one level up ends the dark by itself, and only that level comes back.
  await fader(page, 'Beam level').press('ArrowUp');
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(false);
  await expect(fader(page, 'Beam level')).toHaveValue('0.01');
  await expect(fader(page, 'Wash level')).toHaveValue('0');
  await expect.poll(() => lastLamp(0x50)).toBe(0);

  // A lasting knob or cue change can also end the blackout.
  if (!await fader(page, 'Blinder level').isVisible()) await desk.getByText('More controls', { exact: true }).click();
  for (const raise of [
    () => page.evaluate(() => window.apcTest.burst([[0xb0, 0x37, 0], [0xb0, 0x37, 127]])),
    () => fader(page, 'Smoke level').press('ArrowUp'),
    () => button(desk.getByRole('group', { name: 'Scene buttons' }), 'Groove').click(),
  ]) {
    await page.evaluate(() => window.apcTest.burst([[0x90, 0x50, 127], [0x80, 0x50, 0]]));
    await expect(button(desk, 'Blackout')).toHaveAttribute('aria-pressed', 'true');
    await raise();
    await expect(button(desk, 'Blackout')).toHaveAttribute('aria-pressed', 'false');
  }

  // Clear refreshes its own channel list when a virtual projector becomes usable.
  await page.evaluate(() => window.stageforgeProbe.patchShowState({ laser: { enabled: false, intensity: 0 } }));
  await expect(fader(page, 'Virtual laser level')).toBeDisabled();
  await button(desk, 'Clear to dark').click();
  await page.evaluate(() => window.stageforgeProbe.patchShowState({ laser: { enabled: true, intensity: 0 } }));
  await expect(fader(page, 'Virtual laser level')).toBeEnabled();
  await button(desk, 'Clear to dark').click();
  await expect(button(desk, 'Blackout')).toHaveAttribute('aria-pressed', 'true');
  await fader(page, 'Virtual laser level').press('ArrowUp');
  await expect(button(desk, 'Blackout')).toHaveAttribute('aria-pressed', 'false');

  // Clear cannot take ownership of a blackout already engaged by the operator.
  await button(desk, 'Blackout').click();
  await page.evaluate(() => window.apcTest.burst([[0x90, 0x50, 127], [0x80, 0x50, 0]]));
  await expect(fader(page, 'Beam level')).toHaveValue('0');
  await fader(page, 'Beam level').press('ArrowUp');
  await expect(fader(page, 'Beam level')).toHaveValue('0.01');
  await expect(button(desk, 'Blackout')).toHaveAttribute('aria-pressed', 'true');
  await button(desk, 'Blackout').click();

  await button(desk, 'Hide desk').click();
  await button(desk, 'Disconnect').click();
  await expect(link).toHaveText('No controller connected');
  await button(desk, 'Connect now').click();
  await expect(link).toHaveText('APC40 mkII connected');

  // Unplugging stays visible across a replug until the performer connects again.
  await page.evaluate(() => window.apcTest.unplug());
  await expect(link).toHaveText('APC40 mkII disconnected');
  await expect(desk.getByText('Select Connect now to bind again.')).toBeVisible();
  await page.evaluate(() => window.apcTest.replug());
  await expect(link).toHaveText('APC40 mkII disconnected');
  await button(desk, 'Connect now').click();
  await expect(link).toHaveText('APC40 mkII connected');
});


test('screen holds release when Show files pauses the desk and stay with their own show @safety', async ({ page }) => {
  await page.addInitScript(() => {
    window.stageforgeDesktop = {
      onRigCommand: listener => {
        window.openReplacementShow = source => listener('open', source);
        return () => {};
      },
    };
  });
  await page.goto('/?probe');
  await openExample(page);
  const desk = panel(page);
  const flash = button(desk, 'Flash beams');
  await desk.getByText('More controls', { exact: true }).click();
  const beam = fader(page, 'Beam level');
  const before = await beam.inputValue();
  const hold = async () => {
    await flash.focus();
    await page.keyboard.down('Enter');
    await expect(beam).toHaveValue('1');
  };

  await hold();
  // Programmatic click keeps focus on the hold so this exercises the disabled
  // state, independently of the button's blur handler.
  await button(page, 'Show files').evaluate(element => element.click());
  const pausedFlash = page.locator('.apc-extra button').filter({ hasText: /^Flash beams$/ });
  await expect(pausedFlash).toBeDisabled();
  await expect(pausedFlash).toHaveAttribute('aria-pressed', 'false');
  await button(files(page), 'Close Show files').click();
  await expect(files(page)).toBeHidden();
  await expect(beam).toHaveValue(before);
  await page.keyboard.up('Enter');

  await hold();
  const show = JSON.parse(await readFile(sourceShow, 'utf8'));
  show.rig.floorFx[0].dmxUniverse = 1;
  show.look.beamIntensity = 1;
  await page.evaluate(source => window.openReplacementShow(source), JSON.stringify(show));
  await expect(flash).toBeDisabled();
  await expect(flash).toHaveAttribute('aria-pressed', 'false');
  await expect(beam).toHaveValue('1');
  await page.keyboard.up('Enter');
  await openExample(page);
  if (!await flash.isVisible()) await desk.getByText('More controls', { exact: true }).click();
  const solo = button(desk, 'Solo washes');
  await solo.focus();
  await page.keyboard.down('Enter');
  await expect(beam).toHaveValue('0');
  await page.keyboard.up('Enter');
  await expect(beam).toHaveValue(before);
});

test('a cue can author the same lift, movement and beam width values as active flashes @safety', async ({ page }) => {
  await page.goto('/?probe');
  await openExample(page);
  const show = JSON.parse(await readFile(sourceShow, 'utf8'));
  show.look.motors.mode = 'manual';
  show.look.motors.podTargets['deep-house-lift'] = { height: 0.3, tilt: 0 };
  show.look.movementSpeed = show.look.beamZoom = 0.3;
  const cue = show.cues.find(cue => cue.id === 'deep-house-groove');
  cue.state.motors = { ...show.look.motors, podTargets: { 'deep-house-lift': { height: 1, tilt: 0 } } };
  cue.state.movementSpeed = cue.state.beamZoom = 1;
  await button(page, 'Show files').click();
  await files(page).getByLabel('Open show file').setInputFiles({
    name: 'authored-flash-levels.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(files(page)).toBeHidden();
  const desk = panel(page);
  if (!await button(desk, 'Raise lift').isVisible()) await desk.getByText('More controls', { exact: true }).click();
  const groove = button(desk.getByRole('group', { name: 'Scene buttons' }), 'Groove');
  for (const [name, label] of [
    ['Raise lift', 'Simulated lift height'], ['Fast movement', 'Movement speed'], ['Wide beams', 'Beam width'],
  ]) {
    const slider = fader(page, label);
    await expect(slider).toBeEnabled();
    await slider.press('Home');
    await expect(slider).toHaveValue('0');
    const flash = button(desk, name);
    await flash.focus();
    await page.keyboard.down('Enter');
    await expect(slider).toHaveValue('1');
    await groove.evaluate(element => element.click());
    await page.keyboard.up('Enter');
    await expect(flash).toHaveAttribute('aria-pressed', 'false');
    await expect(slider).toHaveValue('1');
  }
});

test('the Lighting desk takes ownership of a beam level matching its flash @safety', async ({ page }) => {
  await page.addInitScript(installApcMidiMock);
  await page.goto('/?probe');
  await openExample(page);
  const desk = panel(page);
  await button(page.getByRole('region', { name: 'Lighting desk' }), 'Lighting').click();
  const beam = page.getByRole('slider', { name: 'BEAM', exact: true });
  await button(desk, 'Connect now').click();
  await expect(desk.getByRole('status', { name: 'Controller connection' })).toHaveText('APC40 mkII connected');
  await page.evaluate(() => window.apcTest.burst([[0x90, 0x50, 127], [0x80, 0x50, 0], [0x90, 0x33, 127]]));
  await expect(beam).toHaveValue('1');
  await expect(button(desk, 'Blackout')).toHaveAttribute('aria-pressed', 'true');
  await beam.evaluate(element => {
    // Deliver a console input event whose edit matches the MIDI-held value.
    element.value = '0.99';
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, '1');
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(button(desk, 'Blackout')).toHaveAttribute('aria-pressed', 'false');
  await emit(page, [0x80, 0x33, 0]);
  await expect(beam).toHaveValue('1');
});

test('a stock rig replacement resets APC head selection and Clear ownership @safety', async ({ page }) => {
  await page.addInitScript(installApcMidiMock);
  await page.goto('/?probe');
  await openExample(page);
  const desk = panel(page);
  await button(desk, 'Connect now').click();
  await expect(desk.getByRole('status', { name: 'Controller connection' })).toHaveText('APC40 mkII connected');
  await page.evaluate(() => window.apcTest.burst([
    [0x90, 0x58, 127], [0x80, 0x58, 0], [0x90, 0x50, 127], [0x80, 0x50, 0],
  ]));
  const more = desk.getByText('More controls', { exact: true });
  if (!await button(desk, 'Beams only').isVisible()) await more.click();
  await expect(button(desk, 'Beams only')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(desk, 'Blackout')).toHaveAttribute('aria-pressed', 'true');

  await button(page, 'Rig builder').click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: /Signal Tower Broadcast Rig/ }).click();
  await button(page, 'Close Rig Builder').click();
  const tower = page.getByRole('complementary', { name: 'APC40 mkII Signal Tower performance' });
  if (await button(tower, 'Show desk').isVisible()) await button(tower, 'Show desk').click();
  if (!await button(tower, 'All heads').isVisible()) await tower.getByText('More controls', { exact: true }).click();
  await expect(button(tower, 'All heads')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(tower, 'Blackout')).toHaveAttribute('aria-pressed', 'true');
});

test('a MIDI flash restores a beam edit delivered earlier in the same batch @safety', async ({ page }) => {
  await page.addInitScript(installApcMidiMock);
  await page.goto('/?probe');
  await openExample(page);
  const desk = panel(page);
  await button(desk, 'Connect now').click();
  await expect(desk.getByRole('status', { name: 'Controller connection' })).toHaveText('APC40 mkII connected');
  await button(page.getByRole('region', { name: 'Lighting desk' }), 'Lighting').click();
  const beam = page.getByRole('slider', { name: 'BEAM', exact: true });
  for (const [before, edited] of [[1, 0.2], [0.4, 0.7]]) {
    await page.evaluate(value => window.stageforgeProbe.patchShowState({ beamIntensity: value }), before);
    await expect(beam).toHaveValue(String(before));
    await beam.evaluate((element, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, String(value));
      element.dispatchEvent(new Event('input', { bubbles: true }));
      window.apcTest.emit([0x90, 0x33, 127]);
    }, edited);
    await expect(beam).toHaveValue('1');
    await emit(page, [0x80, 0x33, 0]);
    await expect(beam).toHaveValue(String(edited));
  }
});

test('batched desk edits survive MIDI flashes and a document fence rejects queued MIDI writes @safety', async ({ page }) => {
  await page.addInitScript(installApcMidiMock);
  await page.addInitScript(() => {
    let oscRxListening = false;
    window.stageforgeDesktop = {
      onRigCommand: listener => {
        window.openReplacementRig = source => listener('open', source);
        return () => {};
      },
      showControl: async command => {
        if (command.type === 'configure') oscRxListening = command.config.oscRxEnabled;
        if (command.type === 'stop') oscRxListening = false;
        return { oscRxListening, oscRxAddress: '127.0.0.1', oscRxPort: 8000, oscRxCount: 0 };
      },
      onShowControlStatus: () => () => {},
      onShowControlEvent: listener => {
        window.editVirtualMaster = value => listener({
          kind: 'trigger', source: 'osc', command: 'master', value, at: performance.now(),
        });
        return () => {};
      },
    };
  });
  await page.goto('/?probe');
  await openExample(page);
  await button(page, 'Show control').click();
  await page.getByTestId('clock-mode-caller').click();
  const listen = page.getByTestId('sc-osc-rx-toggle');
  await listen.click();
  await expect(listen).toBeChecked();
  await button(page.getByRole('complementary', { name: 'Show control', exact: true }), 'Close show control').press('Enter');
  const desk = panel(page);
  await button(desk, 'Connect now').click();
  await expect(desk.getByRole('status', { name: 'Controller connection' })).toHaveText('APC40 mkII connected');
  const beam = fader(page, 'Beam level');
  const before = await beam.inputValue();
  await page.evaluate(() => {
    window.editVirtualMaster(0.36);
    window.apcTest.emit([0x90, 0x33, 127]);
  });
  await expect(beam).toHaveValue('1');
  await expect(fader(page, 'Master dimmer')).toHaveValue('0.36');
  await page.evaluate(() => {
    window.editVirtualMaster(0.42);
    window.apcTest.emit([0x80, 0x33, 0]);
  });
  await expect(beam).toHaveValue(before);
  await expect(fader(page, 'Master dimmer')).toHaveValue('0.42');

  const clicks = 140 - (await look(page)).bpm;
  const lightClockOffset = () => page.evaluate(() => window.stageforgeProbe.lightClockOffsetMs());
  const beforeNudge = await lightClockOffset();
  await page.evaluate(delta => window.apcTest.burst([
    [0xb0, 0x0d, delta], [0x90, 0x64, 127], [0x80, 0x64, 0],
  ]), clicks);
  await expect.poll(async () => (await look(page)).bpm).toBe(140);
  await expect.poll(lightClockOffset).toBe(beforeNudge - 10);

  await page.evaluate(() => window.stageforgeProbe.patchShowState({ autoDirector: true }));
  const autoLd = page.getByTitle('Auto-LD runs show cues automatically');
  const otherShow = JSON.parse(await readFile(new URL(
    '../../public/examples/amber-walk-on.stageforge.show.json', import.meta.url), 'utf8'));
  if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await page.evaluate(async source => {
    window.apcTest.burst([[0xb0, 0x0e, 53], [0xb0, 0x0e, 124], [0x90, 0x33, 127], [0xb0, 0x0d, 1]]);
    await window.openReplacementRig(source);
  }, JSON.stringify(otherShow.rig));
  await expect(desk).toHaveCount(0);
  await expect(autoLd).toHaveAttribute('aria-pressed', 'true');
  expect((await look(page)).masterDimmer).toBe(0.42);
  expect((await look(page)).beamIntensity).toBe(Number(before));
  expect((await look(page)).bpm).toBe(140);
});

const resolumeTraffic = page => page.evaluate(() => window.apcTest.calls
  .filter(([type, port]) => type === 'send' && port === 'out-video').map(([, , message]) => message));
const resolumeSelect = desk => desk.getByRole('combobox', { name: 'Send to Resolume', exact: true });

async function prepareResolumeDesk(page) {
  await page.addInitScript(installApcMidiMock);
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto('/?probe');
  await openExample(page);
  await page.evaluate(() => {
    window.stageforgeProbe.setPreviewFramesPaused(true);
    window.apcTest.documentedIntroduction = true;
  });
  await openPorts(page);
  return panel(page);
}

async function openResolumeDesk(page) {
  const desk = await prepareResolumeDesk(page);
  await button(desk, 'Connect controller').click();
  await expect(desk.getByText('APC40 mkII ready', { exact: true })).toBeVisible();
  return desk;
}

test('Resolume bus becomes selectable again when a controller binding ends @safety', async ({ page }) => {
  const desk = await prepareResolumeDesk(page);
  const port = resolumeSelect(desk);
  const videoOption = port.locator('option[value="out-video"]');
  const input = desk.getByRole('combobox', { name: 'Controller MIDI input' });
  const output = desk.getByRole('combobox', { name: 'Controller MIDI output' });
  const connect = button(desk, 'Connect controller');
  await page.evaluate(() => window.apcTest.addVideoInput());

  await output.selectOption('out-video');
  await connect.click();
  await expect(videoOption).toHaveCount(0);
  await button(desk, 'Disconnect controller').click();
  await expect(videoOption).toHaveCount(1);

  await input.selectOption('in-video');
  await output.selectOption('');
  await connect.click();
  await expect(videoOption).toHaveCount(0);
  await button(page, 'Show files').evaluate(element => element.click());
  await expect(port).toHaveCount(0);
  await button(files(page), 'Close Show files').click();
  await button(desk, 'Enable MIDI access').click();
  await expect(videoOption).toHaveCount(1);

  await input.selectOption('in-a');
  await output.selectOption('out-video');
  await connect.click();
  await expect(videoOption).toHaveCount(0);
  await page.evaluate(() => window.apcTest.unplug());
  await expect(videoOption).toHaveCount(1);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('Connect now ignores the selected Resolume bus and finds the only physical controller @safety', async ({ page }) => {
  const desk = await prepareResolumeDesk(page);
  const port = resolumeSelect(desk);
  await page.evaluate(() => {
    window.apcTest.addVideoInput();
    window.apcTest.unplug();
    window.apcTest.unplugOther();
  });
  await port.selectOption('out-video');
  await button(desk, 'Connect now').click();
  await expect(desk.getByText('No MIDI input is connected.', { exact: true })).toBeVisible();
  await expect(port).toHaveValue('out-video');
  expect(await resolumeTraffic(page)).toEqual([]);

  await page.evaluate(() => window.apcTest.replugOther());
  await button(desk, 'Connect now').click();
  await expect(desk.getByRole('status', { name: 'Controller connection' })).toHaveText('Controller connected, no lights');
  await expect(desk.getByRole('combobox', { name: 'Controller MIDI input' })).toHaveValue('in-other');
  await expect(port).toHaveValue('out-video');
  expect(await resolumeTraffic(page)).toEqual([]);
  await button(desk, 'Video page').click();
  await emit(page, [0xb0, 7, 96], 'in-other');
  expect(await resolumeTraffic(page)).toEqual([[0xb0, 0, 96]]);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('Resolume preset targets forward by logical control after re-learning, with or without lighting @safety', async ({ page }) => {
  const desk = await openResolumeDesk(page);
  const port = resolumeSelect(desk);
  const red = button(desk, 'Lighting color Red');
  await expect(port).toHaveValue('');
  await expect(port.locator('option[value="out-a"]')).toHaveCount(0);
  await button(desk, 'Duplicate preset').click();
  await button(desk, 'Edit mapping').click();
  await red.click();
  const target = desk.getByRole('combobox', { name: 'Control target', exact: true });
  await expect(target).toHaveValue('lights');
  await target.selectOption('resolume');
  await emit(page, [0x99, 60, 75]);
  await expect(target).toHaveValue('lights'); // Learning advanced to the next pad.
  await target.selectOption('both');
  await red.click();
  await expect(target).toHaveValue('resolume');
  await button(desk, 'Blackout').click();
  await expect(target).toBeDisabled();
  await expect(target).toHaveValue('lights');
  await button(desk, 'Done mapping').click();

  const before = (await look(page)).primaryColor;
  await emit(page, [0x99, 60, 75]);
  await emit(page, [0x89, 60, 0]);
  expect(await resolumeTraffic(page)).toEqual([]);
  expect((await look(page)).primaryColor).toBe(before);

  await port.selectOption('out-video');
  await expect.poll(() => page.evaluate(() => window.apcTest.calls.some(([op, id]) => op === 'open' && id === 'out-video'))).toBe(true);
  await emit(page, [0x90, 32, 127]); // The previous binding was replaced.
  await emit(page, [0x99, 60, 75]);
  await emit(page, [0x99, 60, 75]); // A repeat during the same press.
  await emit(page, [0x89, 60, 0]);
  expect(await resolumeTraffic(page)).toEqual([[0x90, 0, 127], [0x80, 0, 0]]);
  expect((await look(page)).primaryColor).toBe(before);
  await emit(page, [0x90, 33, 80]);
  await emit(page, [0x90, 33, 0]);
  await expect(button(desk, 'Lighting color Amber')).toHaveAttribute('aria-pressed', 'true');
  expect(await resolumeTraffic(page)).toEqual([[0x90, 0, 127], [0x80, 0, 0], [0x90, 1, 127], [0x80, 1, 0]]);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test('Resolume Video page sends grid, scene and track controls while lighting keeps master and both blackouts @safety', async ({ page }) => {
  const desk = await openResolumeDesk(page);
  const port = resolumeSelect(desk);
  const video = button(desk, 'Video page');
  const red = button(desk, 'Lighting color Red');
  const topLeftLed = () => page.evaluate(() => window.apcTest.calls.findLast(([op, port, data]) =>
    op === 'send' && port === 'out-a' && data[0] === 0x90 && data[1] === 32)?.[2][2]);
  await expect.poll(topLeftLed).toBeDefined();
  const initialLed = await topLeftLed();
  const before = await look(page);
  const cueBefore = await page.evaluate(() => window.stageforgeProbe.activeCueId());

  await video.click();
  await expect(video).toHaveAttribute('aria-pressed', 'true');
  await expect(desk.getByText(/Video page on/)).toBeVisible();
  await expect.poll(topLeftLed).toBe(41);
  await expect(red).toBeDisabled();
  await emit(page, [0x90, 32, 127]);
  await emit(page, [0x80, 32, 0]);
  expect(await resolumeTraffic(page)).toEqual([]);
  expect((await look(page)).primaryColor).toBe(before.primaryColor);

  await port.selectOption('out-video');
  await expect(red).toBeEnabled();
  await red.click();
  await emit(page, [0x90, 0x53, 127]);
  await emit(page, [0x90, 0x53, 0]);
  await emit(page, [0xb0, 7, 94]);
  await expect.poll(async () => Number(await fader(page, 'Beam level').inputValue())).toBeCloseTo(94 / 127, 2);
  expect(await resolumeTraffic(page)).toEqual([[0x90, 0, 127], [0x80, 0, 0], [0x90, 41, 127], [0x80, 41, 0], [0xb0, 0, 94]]);
  expect(await page.evaluate(() => window.stageforgeProbe.activeCueId())).toBe(cueBefore);
  expect((await look(page)).beamIntensity).toBe(before.beamIntensity);
  expect((await look(page)).primaryColor).toBe(before.primaryColor);

  const master = Math.round(before.masterDimmer * 127);
  const changedMaster = master === 127 ? 64 : 127;
  await emit(page, [0xb0, 14, master]);
  await emit(page, [0xb0, 14, changedMaster]);
  await expect.poll(async () => (await look(page)).masterDimmer).toBeCloseTo(changedMaster / 127);
  await emit(page, [0x90, 0x51, 127]);
  await emit(page, [0x80, 0x51, 0]);
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(true);
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Space');
  await expect.poll(async () => (await look(page)).operatorBlackout).toBe(false);
  expect(await resolumeTraffic(page)).toHaveLength(5);

  await emit(page, [0x90, 32, 127]); // Switching pages releases the old note at the old destination.
  await video.click();
  await expect(video).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(topLeftLed).toBe(initialLed);
  await emit(page, [0x80, 32, 0]);
  expect((await resolumeTraffic(page)).slice(5)).toEqual([[0x90, 0, 127], [0x80, 0, 0]]);
  await emit(page, [0x90, 32, 127]);
  await expect(red).toHaveAttribute('aria-pressed', 'true');
  expect(await resolumeTraffic(page)).toHaveLength(7);

  await video.click();
  await expect(video).toHaveAttribute('aria-pressed', 'true');
  const beforeClear = await look(page);
  expect(beforeClear.operatorBlackout).toBe(false);
  await emit(page, [0x90, 0x50, 127]); // The hardware Master button is Clear to dark.
  await emit(page, [0x80, 0x50, 0]);
  await expect.poll(() => look(page)).toMatchObject({
    operatorBlackout: true,
    beamIntensity: 0,
    washIntensity: 0,
    masterDimmer: beforeClear.masterDimmer,
  });
  expect(await resolumeTraffic(page)).toHaveLength(7);
  await page.evaluate(() => { window.apcTest.unplugVideo(); window.apcTest.replugVideo(); });
  await expect(port).toHaveValue('');
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});
