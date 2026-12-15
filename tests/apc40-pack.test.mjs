import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());
const { parseShowFile, makeShowFile } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const {
  APC_BUTTONS, APC_CUE_IDS, APC_FADERS, APC_KNOBS, APC_LEVELS, APC_LIFT_ID, APC_PADS, APC_ROWS, APC_SCENES, APC_STOPS,
  ApcLevelHolds, apcActionAvailable, apcButtonLit, apcClearDials, apcClearLook, apcDark, apcFaderValue, apcHoldEffect, apcLampValue, apcPadSelected, apcRefusalReason, apcTempoBpm, applyApcLook,
  resolveApcRig,
} = await compiler.ssrLoadModule('/src/input/apc40Pack.ts');
const {
  APC_BLIP_MS, APC_CONNECT_SETUP, APC_IDENTIFY_MS, APC_INQUIRY, APC_LED_COUNT, APC_MODE, APC_READY, CONTROLLER_READY, ApcMidiSession, advanceApcPickup,
  apcLedMessage, decodeApcMidi, isApcControlDump, isApcIdentity, isApcIntroduction, selectMidiPair,
} = await compiler.ssrLoadModule('/src/input/apc40Midi.ts');
const { toggleTrussMotor } = await compiler.ssrLoadModule('/src/data/trussMotors.ts');
const bundled = await readFile(new URL('../public/examples/deep-house.stageforge.show.json', import.meta.url), 'utf8');
const identity = [0xf0, 0x7e, 0, 6, 2, 0x47, 0x29, 0, 0x19, ...Array(25).fill(0), 0xf7];
const introduced = [0xf0, 0x47, 0x7f, 0x29, 0x61, 0, 4, ...Array(9).fill(0), 0xf7];
// A physical APC40 mkII's answer to the mode message, captured 2026-11-28: fader positions, not SysEx.
const faderReport = [[0xb0, 7, 0], ...[1, 2, 3, 4, 5, 6, 7].map(channel => [0xb0 + channel, 7, 127]), [0xb0, 14, 127], [0xb0, 15, 0]];
const active = { suspended: false, motorDrop: false, laserClip: false };

test('APC40 authoring round trips the complete U3 rehearsal and rejects a mixed, conflicting or arbitrary rig', () => {
  const show = parseShowFile(bundled);
  assert.deepEqual(APC_ROWS.map(row => row.pads.length), [8, 8, 8, 8, 8]);
  assert.equal(APC_FADERS.length, 9);
  assert.deepEqual(show.cues.map(cue => cue.id), APC_CUE_IDS);
  assert.deepEqual(APC_SCENES.map(scene => scene.name), ['Intro', 'Groove', 'Build', 'Peak', 'Close']);
  // Every pad rests one step dimmer than the shade it shows when selected (white: grey, then white).
  assert.equal(APC_PADS.every(pad => pad.led === (pad.selectedLed === 3 ? 2 : pad.selectedLed + 1)), true);
  assert.deepEqual(APC_ROWS[0].pads.map(pad => pad.selectedLed), [5, 9, 13, 21, 37, 41, 49, 3]);
  const rig = resolveApcRig(show.rig);
  assert.equal(rig.eligible, true);
  assert.equal(rig.rgb, true);
  assert.equal(rig.lift.id, APC_LIFT_ID);
  assert.equal(show.media, undefined);
  assert.equal(show.cues.every(cue => cue.state.motors.mode === 'manual' && cue.state.laser.colorMode === 'custom' &&
    !cue.state.laser.projectors && !cue.state.laser.audienceScan && cue.state.laser.strobe === 0), true);
  const save = makeShowFile(show.rig, show.cues, show.look, show.activeCueId, show.controls);
  assert.equal(resolveApcRig(parseShowFile(JSON.stringify(save)).rig).eligible, true);
  for (const edit of [
    rig => { rig.floorFx[0].dmxUniverse = 1; }, rig => { rig.floorFx[0].dmxUniverse = 4; },
    rig => { rig.floorFx[0].dmxStartChannel = 1; },
    rig => { rig.trussPods.forEach(pod => pod.fixtures.forEach(group => { group.id += '-other'; })); },
  ]) {
    const renamed = structuredClone(show.rig);
    edit(renamed);
    assert.equal(resolveApcRig(renamed).eligible, false);
  }
  const noLift = structuredClone(show.rig);
  noLift.trussPods = noLift.trussPods.filter(pod => pod.id !== APC_LIFT_ID);
  assert.equal(resolveApcRig(noLift).eligible, true);
  assert.equal(resolveApcRig(noLift).lift, undefined);
});

test('APC40 pattern speed requires travel, a moving pattern and no drop override', () => {
  const show = parseShowFile(bundled);
  const knob = { kind: 'fader', fader: 'trussSpeed', value: 0.5 };
  const rig = resolveApcRig(show.rig);
  for (const mode of ['manual', 'high', 'low', 'drop', 'v_tilt', 'wave', 'breathe']) {
    const look = { ...show.look, motors: { ...show.look.motors, mode } };
    assert.equal(apcActionAvailable(knob, rig, look, show.cues, active), ['v_tilt', 'wave', 'breathe'].includes(mode), mode);
    assert.equal(apcActionAvailable(knob, rig, look, show.cues, { ...active, motorDrop: true }), false, mode);
  }
});

test('APC40 motor controls require travel, and Truss drop works without the named lift', () => {
  const show = parseShowFile(bundled);
  const manual = APC_BUTTONS.find(button => button.id === 'truss:manual');
  const drop = { kind: 'hold', id: 'bump:motorDrop', down: true };
  const knob = { kind: 'fader', fader: 'trussSpeed', value: 1 };
  const liftActions = [
    { kind: 'fader', fader: 'lift', value: 1 },
    { kind: 'fader', fader: 'liftTilt', value: 1 },
    { kind: 'stop', fader: 'lift' },
    { kind: 'hold', id: 'flash:lift', down: true },
  ];
  const available = (action, look = show.look) =>
    apcActionAvailable(action, resolveApcRig(show.rig), look, show.cues, active);
  const wave = { ...show.look, motors: { ...show.look.motors, mode: 'wave' } };
  const lamp = () => apcLampValue(manual, apcButtonLit(manual.action, show.look, {
    cueId: null, heads: 'all', held: new Set(), playing: false,
    hasMotorizedPods: resolveApcRig(show.rig).hasMotorizedPods,
  }));

  assert.equal(available(manual.action), true);
  assert.equal(lamp(), 2);
  for (const pod of show.rig.trussPods) pod.motorized = false;
  assert.equal(resolveApcRig(show.rig).eligible, true);
  assert.equal(available(knob, wave), false);
  assert.equal(lamp(), 0);

  const wash = show.rig.trussPods.find(pod => pod.id === 'deep-house-wash-truss');
  wash.motorized = true;
  for (const max of [wash.motorMinY, wash.motorMinY - 1]) {
    wash.motorMaxY = max;
    for (const action of [manual.action, drop, ...liftActions]) {
      assert.equal(available(action), false, JSON.stringify(action));
    }
    assert.equal(available(knob, wave), false);
    assert.equal(lamp(), 0);
  }
  assert.equal(available({ ...drop, down: false }), true);

  wash.motorized = false;
  Object.assign(wash, toggleTrussMotor(wash));
  assert.equal(resolveApcRig(show.rig).lift, undefined);
  assert.equal(available(manual.action), true);
  assert.equal(available(drop), true);
  assert.equal(available(knob, wave), true);
  assert.equal(lamp(), 2);
  for (const action of liftActions) assert.equal(available(action), false);
});

test('APC40 shared actions isolate laser, lighting, wall, lift and neighboring state', () => {
  const show = parseShowFile(bundled);
  const rig = resolveApcRig(show.rig);
  const [lighting, laser] = [APC_ROWS[0].pads[0].action, APC_ROWS[1].pads[3].action];
  const lit = applyApcLook(show.look, lighting);
  assert.deepEqual(lit.laser, show.look.laser);
  assert.equal(lit.colorSplitMode, 'solid');
  const reLaser = applyApcLook(lit, laser);
  assert.equal(reLaser.primaryColor, lit.primaryColor);
  assert.equal(reLaser.accentColor, lit.accentColor);
  assert.deepEqual(reLaser.laser, { ...lit.laser, colorMode: 'custom', colorA: laser.primary });
  assert.equal(apcPadSelected(lighting, reLaser, null), true);
  assert.equal(apcPadSelected(laser, reLaser, null), true);
  const wall = applyApcLook(reLaser, APC_ROWS[3].pads[0].action);
  assert.deepEqual(wall.led, { ...reLaser.led, visualMode: 'tunnel' });
  const lift = { kind: 'fader', fader: 'lift', value: 0.81 };
  const lookWithNeighbor = { ...wall, motors: { ...wall.motors, podTargets: { ...wall.motors.podTargets, other: { height: 0.4, tilt: -0.3 } } } };
  const lifted = applyApcLook(lookWithNeighbor, lift);
  assert.deepEqual(lifted.motors, { ...lookWithNeighbor.motors, podTargets: { ...lookWithNeighbor.motors.podTargets,
    [APC_LIFT_ID]: { height: 0.81, tilt: wall.motors.podTargets[APC_LIFT_ID].tilt } } });
  assert.equal(apcFaderValue(lifted, 'lift', rig), 0.81);
  assert.equal(apcActionAvailable(lift, rig, wall, show.cues, { ...active, motorDrop: true }), false);
  assert.equal(apcActionAvailable(lift, rig, { ...wall, motors: { ...wall.motors, mode: 'high' } }, show.cues, active), false);
  assert.equal(apcActionAvailable(laser, rig, wall, show.cues, { ...active, laserClip: true }), false);
  assert.equal(apcActionAvailable(laser, { ...rig, rgb: false }, wall, show.cues, active), false);
  for (const action of [...APC_PADS.map(pad => pad.action), ...APC_FADERS.map(([fader]) => ({ kind: 'fader', fader, value: 1 }))]) {
    assert.equal(apcActionAvailable(action, rig, wall, show.cues, { ...active, suspended: true }), false);
  }
  assert.equal(apcActionAvailable({ kind: 'blackout' }, rig, wall, show.cues, { ...active, suspended: true }), true);
  assert.equal(apcActionAvailable({ kind: 'blackout' }, { ...rig, eligible: false }, wall, show.cues, active), false);
});

test('APC40 Nudge notes shift beat phase instead of changing tempo', async () => {
  const { APC40_PRESET, compilePreset } = await compiler.ssrLoadModule('/src/input/controllerPresets.ts');
  const decode = compilePreset(APC40_PRESET);
  for (const [note, label, command] of [[0x64, 'Nudge −', 'nudgeEarlier'], [0x65, 'Nudge +', 'nudgeLater']]) {
    const action = { kind: 'command', command };
    assert.deepEqual(decodeApcMidi([0x90, note, 127]).action, action);
    assert.deepEqual(decode([0x90, note, 127]).action, action);
    assert.equal(APC_BUTTONS.find(button => button.note === note).label, label);
  }
});

test('APC40 refusals explain each lock, and releasing a hold stays silent', () => {
  const show = parseShowFile(bundled);
  const rig = resolveApcRig(show.rig);
  const look = show.look;
  const command = command => ({ kind: 'command', command });
  const fader = fader => ({ kind: 'fader', fader, value: 0 });
  const hold = (id, down = true) => ({ kind: 'hold', id, down });
  const wall = { kind: 'wall', mode: 'strobe_bars' };
  const truss = { kind: 'truss', mode: 'high' };
  const check = (expected, action, { patch = {}, state = look, options = {}, cues = show.cues } = {}) => {
    const resolved = { ...rig, ...patch };
    const availability = { ...active, ...options };
    assert.equal(apcRefusalReason(action, resolved, state, cues, availability), expected);
    assert.equal(apcActionAvailable(action, resolved, state, cues, availability), expected === null);
  };

  check('This rig needs a valid APC40 patch', wall, { patch: { eligible: false } });
  check('No cue is assigned here', { kind: 'cue', id: 'missing' });
  check('There are no show cues', command('nextCue'), { cues: [] });
  check('This channel has no Clip Stop', { kind: 'stop', fader: 'masterDimmer' });
  check('This rig has no LED wall', wall, { patch: { wall: false } });
  const wallOff = { ...look, led: { ...look.led, enabled: false } };
  check('Turn the LED wall on first', wall, { state: wallOff });
  check('The demo has the LED wall off', wall, {
    state: { ...wallOff, autoDirector: true }, options: { demoTrackActive: true },
  });
  check('Turn the LED wall on first', hold('flash:wall'), { state: wallOff });
  check(null, wall, { patch: { showcase: true }, state: wallOff });
  check('This rig needs an RGB laser', fader('laser'), { patch: { rgb: false } });
  check('An ILDA clip owns the laser', fader('laser'), { options: { laserClip: true } });
  check('Individual projector settings own the laser', fader('laser'), {
    state: { ...look, laser: { ...look.laser, projectors: { 'virtual-laser': { enabled: true } } } },
  });
  check('Turn the laser on first', hold('flash:laser'), {
    state: { ...look, laser: { ...look.laser, enabled: false } },
  });
  check('This rig has no moving truss', truss, { patch: { hasMotorizedPods: false } });
  check('Release Truss drop first', truss, { options: { motorDrop: true } });
  check('Select a moving truss pattern first', fader('trussSpeed'), {
    state: { ...look, motors: { ...look.motors, mode: 'manual' } },
  });
  check('This rig has no desk-controlled lift', fader('lift'), { patch: { lift: undefined } });
  check('Select Manual truss mode first', fader('liftTilt'), {
    state: { ...look, motors: { ...look.motors, mode: 'high' } },
  });
  for (const action of [command('tapTempo'), command('nudgeEarlier'), command('nudgeLater'), fader('tempo')]) {
    check('The demo track sets its own tempo', action, { options: { demoTrackActive: true } });
  }
  check('Playback owns the desk', wall, { options: { suspended: true } });
  for (const suspensionReason of ['The desk is chasing an external clock', 'A recorded take is playing', 'The show timeline is playing']) {
    const options = { suspended: true, suspensionReason };
    check(suspensionReason, wall, { options });
    check(null, { kind: 'blackout' }, { options });
    check(null, hold('flash:wall', false), { options, patch: { eligible: false }, state: wallOff });
  }
});

test('APC40 protocol checks exact model/format, reversed grid orientation, scene, note release and track faders', () => {
  assert.equal(isApcIdentity(identity), true);
  assert.equal(isApcIntroduction(introduced), true);
  assert.equal(isApcIdentity(identity.with(6, 0x73)), false);
  assert.equal(isApcIdentity(identity.slice(0, 34)), false);
  assert.equal(isApcIntroduction(introduced.with(4, 0x60)), false);
  assert.deepEqual(decodeApcMidi([0x90, 32, 127]).action, APC_ROWS[0].pads[0].action);
  assert.deepEqual(decodeApcMidi([0x90, 0, 127]).action, APC_ROWS[4].pads[0].action);
  assert.deepEqual(decodeApcMidi([0x90, 0x56, 127]).action, APC_SCENES[4].action);
  assert.deepEqual(decodeApcMidi([0x90, 0x51, 127]).action, { kind: 'blackout' });
  assert.equal(decodeApcMidi([0x90, 32, 0]).pressed, false);
  assert.equal(decodeApcMidi([0x80, 32, 127]).pressed, false);
  assert.deepEqual(apcLedMessage(0, 5), [0x90, 32, 5]);
  assert.deepEqual(apcLedMessage(32, 5), [0x90, 0, 5]);
  assert.deepEqual(apcLedMessage(40, 5), [0x90, 0x52, 5]);
  assert.deepEqual(decodeApcMidi([0xb5, 7, 48]), { id: 'fader:lift', destination: 'lights', kind: 'continuous', fader: 'lift', value: 48 / 127 });
  assert.deepEqual(decodeApcMidi([0xb0, 14, 127]), { id: 'fader:masterDimmer', destination: 'lights', kind: 'continuous', fader: 'masterDimmer', value: 1 });
  for (const invalid of [[0xb8, 7, 50], [0xf8], [0x90, 32, 128], [0xc0, 1, 127], [0x90, 32]]) assert.equal(decodeApcMidi(invalid), null);
});

test('APC40 pickup requires proximity or a crossing and discards old hardware position after a software edit', () => {
  let pickup = advanceApcPickup(undefined, 0.6, 0.13);
  assert.equal(pickup.latched, false);
  pickup = advanceApcPickup(pickup, 0.6, 0.72);
  assert.equal(pickup.latched, true);
  assert.equal(advanceApcPickup(pickup, 0.6, 0.2).latched, true);
  pickup = advanceApcPickup(pickup, 0.91, 0.59);
  assert.equal(pickup.latched, false);
  assert.equal(advanceApcPickup(pickup, 0.91, 0.9).latched, true);
});

function fakePort(id, calls, options = {}) {
  const port = new EventTarget();
  return Object.assign(port, {
    id, name: 'APC40 mkII', state: 'connected', connection: options.initial ?? 'closed',
    async open() { calls.push(['open', id]); await options.waitOpen?.(); this.connection = 'open'; },
    async close() { calls.push(['close', id]); this.connection = 'closed'; },
    send(bytes) { calls.push(['send', id, Array.from(bytes)]); },
    emit(bytes) {
      const event = new Event('midimessage');
      Object.defineProperty(event, 'data', { value: Uint8Array.from(bytes) });
      this.dispatchEvent(event);
    },
  });
}
const turn = () => new Promise(resolve => setImmediate(resolve));

test('APC40 selected-port handshake is ordered, scoped and deduped and sends only changed LEDs', async t => {
  const calls = [];
  const input = fakePort('A', calls);
  const output = fakePort('out-A', calls);
  const other = fakePort('B', calls);
  // A second device with the same name never blocks the ports the user picked, and the output is optional.
  assert.deepEqual(selectMidiPair([input, other], [output], 'A', 'out-A'), { input, output });
  assert.deepEqual(selectMidiPair([input], [output], 'A', ''), { input, output: null });
  assert.equal(selectMidiPair([input], [output], 'missing', 'out-A'), null);
  assert.equal(selectMidiPair([input], [output], 'A', 'missing'), null);
  assert.equal(selectMidiPair([Object.assign(fakePort('gone', []), { state: 'disconnected' })], [output], 'gone', ''), null);
  let liveEpoch = 1;
  let software = 0.5;
  let mirrorLag = false;
  const actions = [];
  const session = new ApcMidiSession({
    current: epoch => epoch === liveEpoch, read: () => software, status: () => {},
    send(action) { actions.push(action); if (action.kind === 'fader' && !mirrorLag) software = action.value; return true; },
  });
  t.after(() => session.disconnect());
  session.setFeedback(Array(45).fill(37));
  session.connect(input, output, liveEpoch);
  assert.equal(calls.length, 0);
  await turn();
  assert.deepEqual(calls, [['open', 'A'], ['open', 'out-A'], ['send', 'out-A', APC_INQUIRY]]);
  other.emit(identity);
  input.emit(identity.with(6, 0x73));
  input.emit([0x90, 32, 127]);
  assert.equal(calls.length, 3);
  assert.equal(actions.length, 0);
  input.emit(identity);
  assert.deepEqual(calls.at(-1), ['send', 'out-A', APC_MODE]);
  input.emit([0x90, 32, 127]);
  assert.equal(actions.length, 0);
  input.emit(introduced);
  // Every button light is switched off and each knob ring given its style first, in the same turn; pad lights follow.
  assert.deepEqual(calls.slice(4).map(([, , bytes]) => bytes), APC_CONNECT_SETUP);
  // 8 Clip Stop lights, the 56 other buttons that have a light, and 16 knob rings.
  assert.equal(APC_CONNECT_SETUP.length, 80);
  await wait(45);
  assert.equal(calls.length, 129);
  const change = Array(45).fill(37).with(0, 4);
  session.setFeedback(change);
  session.setFeedback(change);
  await wait(45);
  assert.deepEqual(calls.at(-1), ['send', 'out-A', [0x90, 32, 4]]);
  assert.equal(calls.length, 130);
  input.emit([0x90, 32, 127]);
  input.emit([0x90, 32, 127]);
  input.emit([0x90, 32, 0]);
  input.emit([0x90, 32, 127]);
  assert.equal(actions.length, 2);
  input.emit([0xb0, 7, 10]);
  input.emit([0xb0, 7, 90]);
  assert.equal(actions.length, 3);
  software = 0.23;
  input.emit([0xb0, 7, 90]);
  assert.equal(actions.length, 3);
  input.emit([0xb0, 7, 27]);
  assert.equal(actions.length, 4);
  software = 64 / 127;
  mirrorLag = true;
  session.rearm();
  for (const value of [64, 70, 76]) input.emit([0xb0, 7, value]);
  assert.deepEqual(actions.slice(-3).map(action => action.value), [64 / 127, 70 / 127, 76 / 127]);
  software = 70 / 127;
  input.emit([0xb0, 7, 80]);
  assert.equal(actions.at(-1).value, 80 / 127);
  software = 0.31;
  input.emit([0xb0, 7, 90]);
  assert.equal(actions.length, 8, 'an independent software change still clears pickup');
  session.setFeedback(Array(45).fill(4));
  liveEpoch++;
  input.emit([0x90, 0x51, 127]);
  await wait(45);
  assert.equal(actions.length, 8);
  assert.equal(calls.filter(([type]) => type === 'send').length, 128);
  assert.deepEqual(calls.slice(-2), [['close', 'A'], ['close', 'out-A']]);
});

test('APC40 canceled async opens are drained before a same-port rebind while borrowed ports stay open', async t => {
  const calls = [];
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  const input = fakePort('A', calls, { waitOpen: () => delayed });
  const output = fakePort('out-A', calls, { initial: 'open' });
  let epoch = 1;
  const session = new ApcMidiSession({ current: value => value === epoch, read: () => null, send: () => false, status: () => {} });
  t.after(() => { release(); session.disconnect(); });
  session.connect(input, output, epoch);
  await turn();
  assert.deepEqual(calls, [['open', 'A']]);
  session.disconnect();
  session.connect(input, output, ++epoch);
  await turn();
  assert.deepEqual(calls, [['open', 'A']]);
  release();
  await turn();
  assert.deepEqual(calls, [['open', 'A'], ['close', 'A'], ['open', 'A'], ['send', 'out-A', APC_INQUIRY]]);
  session.disconnect();
  await turn();
  assert.deepEqual(calls.at(-1), ['close', 'A']);
  assert.equal(calls.some(([type, id]) => type === 'close' && id === output.id), false);
});

function deskSession(t, software = {}) {
  const calls = [], statuses = [], actions = [], seen = [];
  const session = new ApcMidiSession({
    current: () => true, read: fader => software[fader] ?? 0.5,
    status: (message, state) => statuses.push([message, state]),
    monitor: (bytes, mapped) => seen.push([Array.from(bytes), mapped]),
    send(action) { actions.push(action); if (action.kind === 'fader') software[action.fader] = action.value; return true; },
  });
  t.after(() => session.disconnect());
  const sends = () => calls.filter(([type]) => type === 'send');
  return { calls, statuses, actions, seen, session, sends, input: fakePort('A', calls), output: fakePort('out-A', calls) };
}

test('a lost binding reports whether its controller had been identified', async t => {
  const { statuses, actions, session, input, output } = deskSession(t);
  session.connect(input, output, 1);
  await turn();
  input.emit(identity);
  for (const message of faderReport) input.emit(message);
  assert.deepEqual(statuses.at(-1), [APC_READY, 'ready']);
  session.lost();
  assert.deepEqual(statuses.at(-1), ['APC40 mkII disconnected. Select Connect to bind again.', 'apc-lost']);
  input.emit([0x90, 0x51, 127]);
  assert.equal(actions.length, 0);

  session.connect(input, null, 1);
  await turn();
  session.lost();
  assert.deepEqual(statuses.at(-1), ['Controller disconnected. Select Connect to bind again.', 'controller-lost']);
  session.disconnect('MIDI disconnected');
  assert.deepEqual(statuses.at(-1), ['MIDI disconnected', 'closed']);
});

test('a send error during LED feedback reports controller loss before any port event', async t => {
  const { statuses, session, input, output } = deskSession(t);
  session.connect(input, output, 1);
  await turn();
  input.emit(identity);
  input.emit(introduced);
  output.send = () => { throw new Error('Port disconnected'); };
  session.setFeedback(Array(45).fill(37));
  await wait(80);
  assert.equal(session.pair, null);
  assert.match(statuses.at(-1)[0], /APC40 mkII disconnected/);
  assert.equal(statuses.at(-1)[1], 'apc-lost');
});

test('a setup send failure drops the triggering fader report before monitoring it', async t => {
  const { actions, seen, session, input, output } = deskSession(t);
  session.connect(input, output, 1);
  await turn();
  input.emit(identity);
  output.send = () => { throw new Error('Port disconnected'); };
  input.emit(faderReport[0]);
  assert.equal(session.pair, null);
  assert.deepEqual(seen, []);
  assert.deepEqual(actions, []);
});

for (const acknowledges of [true, false]) {
  test(`late APC40 identity leaves live faders working ${acknowledges ? 'after an introduction' : 'without a startup reply'}`, async t => {
    const { actions, session, input, output } = deskSession(t, { beamIntensity: 0.5 });
    session.connect(input, output, 1);
    await turn();
    await wait(APC_IDENTIFY_MS + 30);
    input.emit([0xb0, 7, 64]); // Latch pickup before identification.
    input.emit(identity);
    if (acknowledges) input.emit(introduced);
    input.emit([0xb0, 7, 90]);
    await wait(60);
    assert.deepEqual(actions.at(-1), { kind: 'fader', fader: 'beamIntensity', value: 90 / 127 });
  });
}

test('a physical APC40 mkII finishes the handshake with its fader report, which seeds pickup and never moves the desk', async t => {
  assert.equal(faderReport.every(isApcControlDump), true);
  for (const other of [[0x90, 32, 127], [0xb0, 16, 5], [0xf8], introduced]) assert.equal(isApcControlDump(other), false);
  // Fader 1 already sits where the desk is; fader 2 (wash) is above it.
  const { calls, statuses, actions, session, sends, input, output } = deskSession(t, { beamIntensity: 0, washIntensity: 0.5 });
  session.setFeedback(Array(45).fill(37));
  session.connect(input, output, 1);
  await turn();
  input.emit(identity);
  assert.deepEqual(calls.at(-1), ['send', 'out-A', APC_MODE]);
  for (const message of faderReport) input.emit(message);
  assert.deepEqual(statuses.at(-1), [APC_READY, 'ready']);
  assert.equal(actions.length, 0, 'the report says where the faders are; it is not a hand moving them');
  await wait(200);
  assert.equal(sends().length, 127, 'identity inquiry, mode, the 80 connect messages, then 45 pad and scene lights');
  input.emit([0xb1, 7, 100]);
  assert.equal(actions.length, 0, 'a fader above the desk value has to cross it first');
  input.emit([0xb1, 7, 50]);
  assert.deepEqual(actions.at(-1), { kind: 'fader', fader: 'washIntensity', value: 50 / 127 });
  input.emit([0xb0, 7, 30]);
  assert.deepEqual(actions.at(-1), { kind: 'fader', fader: 'beamIntensity', value: 30 / 127 }, 'a fader already at the desk value takes over at once');
  input.emit([0x90, 32, 127]);
  assert.deepEqual(actions.at(-1), APC_ROWS[0].pads[0].action);
});

test('another controller that never identifies is accepted, plays the desk and is never sent lights or a mode message', async t => {
  const { statuses, actions, seen, session, sends, calls, input, output } = deskSession(t);
  session.setFeedback(Array(45).fill(37));
  session.connect(input, output, 1);
  await turn();
  assert.equal(statuses.at(-1)[1], 'connecting');
  input.emit([0x90, 32, 127]);
  input.emit([0x90, 32, 0]);
  assert.equal(actions.length, 0, 'nothing is acted on while the device is still being identified');
  await wait(APC_IDENTIFY_MS + 80);
  assert.deepEqual(statuses.at(-1), [CONTROLLER_READY, 'ready']);
  input.emit([0x90, 32, 127]);
  assert.deepEqual(actions, [APC_ROWS[0].pads[0].action]);
  input.emit([0x90, 110, 127]);
  assert.deepEqual(seen.slice(-2), [[[0x90, 32, 127], true], [[0x90, 110, 127], false]]);
  input.emit([0x90, 0x51, 127]);
  assert.deepEqual(actions.at(-1), { kind: 'blackout' });
  session.setFeedback(Array(45).fill(4));
  await wait(APC_BLIP_MS + 80);
  assert.deepEqual(sends(), [['send', 'out-A', APC_INQUIRY]], 'no lights, no flash and no mode message for an unidentified device');
  // An APC40 mkII that was slow to answer is still recognised afterwards.
  input.emit([0x93, 0x33, 127]);
  input.emit(identity);
  input.emit([0x93, 0x33, 0]);
  assert.deepEqual(actions.slice(-2), [
    { kind: 'hold', id: 'flash:wall', down: true },
    { kind: 'hold', id: 'flash:wall', down: false },
  ]);
  assert.deepEqual(calls[3], ['send', 'out-A', APC_MODE]);
  assert.deepEqual(statuses.at(-1), [APC_READY, 'ready']);
  const { APC40_PRESET, assignBinding, compilePreset } = await compiler.ssrLoadModule('/src/input/controllerPresets.ts');
  session.setDecoder(compilePreset(assignBinding(APC40_PRESET, 'flash:wall',
    { kind: 'control', number: 0x70, channel: 15 })));
  input.emit([0xbf, 0x70, 127]);
  input.emit([0xbf, 0x70, 0]);
  assert.deepEqual(actions.slice(-2), [
    { kind: 'hold', id: 'flash:wall', down: true },
    { kind: 'hold', id: 'flash:wall', down: false },
  ]);
  await wait(45);
  assert.equal(sends().length, 127);

});

test('a controller with no output, or without SysEx, connects at once and nothing is ever sent to it', async t => {
  const { statuses, actions, session, sends, calls, input, output } = deskSession(t);
  session.setFeedback(Array(45).fill(37));
  session.connect(input, null, 1);
  await turn();
  assert.deepEqual(statuses.at(-1), [CONTROLLER_READY, 'ready']);
  assert.deepEqual(calls, [['open', 'A']]);
  input.emit([0xb0, 7, 64]);
  assert.deepEqual(actions, [{ kind: 'fader', fader: 'beamIntensity', value: 64 / 127 }]);
  session.disconnect();
  await turn();
  session.connect(input, output, 2, { sysex: false });
  await turn();
  assert.deepEqual(statuses.at(-1), [CONTROLLER_READY, 'ready']);
  input.emit(identity);
  input.emit([0x90, 0x51, 127]);
  await wait(APC_BLIP_MS + 80);
  assert.deepEqual(sends(), [], 'without SysEx the device cannot be identified, so it is never written to');
  assert.deepEqual(actions.at(-1), { kind: 'blackout' });
});

test('Stop All Clips flashes the APC40 mkII scene buttons amber and then restores their colours', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { actions, session, sends, input, output } = deskSession(t);
  session.setFeedback(Array(45).fill(37));
  session.connect(input, output, 1);
  await turn();
  input.emit(identity);
  input.emit(introduced);
  t.mock.timers.tick(45);
  assert.equal(sends().length, 127);
  input.emit([0x90, 0x51, 127]);
  assert.deepEqual(actions, [{ kind: 'blackout' }]);
  assert.deepEqual(sends().slice(127).map(([, , bytes]) => bytes), [0x52, 0x53, 0x54, 0x55, 0x56].map(note => [0x90, note, 9]));
  // A pad lit during the flash waits for it to finish.
  session.setFeedback(Array(45).fill(37).with(0, 4));
  t.mock.timers.tick(45);
  assert.equal(sends().length, 132);
  t.mock.timers.tick(APC_BLIP_MS - 46);
  assert.equal(sends().length, 132);
  t.mock.timers.tick(1);
  assert.deepEqual(sends().slice(132).map(([, , bytes]) => bytes),
    [[0x90, 32, 4], ...[0x52, 0x53, 0x54, 0x55, 0x56].map(note => [0x90, note, 37])]);
});

test('Clip Stop buttons stop the channel in their column and light while it is stopped', async t => {
  const show = parseShowFile(bundled);
  const rig = resolveApcRig(show.rig);
  // Every column has one: a stop for the five levels, and the low end of the fader for the other three.
  assert.deepEqual(APC_STOPS.map(([fader]) => fader), APC_FADERS.slice(0, 8).map(([fader]) => fader));
  // Clip Stop is one note on each track's own channel.
  assert.deepEqual(decodeApcMidi([0x90, 0x34, 127]).action, { kind: 'stop', fader: 'beamIntensity' });
  assert.deepEqual(decodeApcMidi([0x94, 0x34, 127]).action, { kind: 'stop', fader: 'haze' });
  assert.deepEqual(decodeApcMidi([0x95, 0x34, 127]).action, { kind: 'stop', fader: 'lift' });
  assert.notEqual(decodeApcMidi([0x90, 0x34, 127]).key, decodeApcMidi([0x91, 0x34, 127]).key);
  assert.equal(decodeApcMidi([0x98, 0x34, 127]), null);
  // Pads, scenes and Clip Stops, then every other button. Stop All Clips has no light.
  assert.equal(APC_LED_COUNT, 53 + APC_BUTTONS.length);
  assert.equal(apcLedMessage(APC_LED_COUNT, 1), null);
  assert.deepEqual(apcLedMessage(45, 1), [0x90, 0x34, 1]);
  assert.deepEqual(apcLedMessage(49, 1), [0x94, 0x34, 1]);
  // A stop is available exactly when its fader is, and only for a column that has one.
  const stop = fader => ({ kind: 'stop', fader });
  assert.equal(apcActionAvailable(stop('laser'), rig, show.look, show.cues, active), true);
  assert.equal(apcActionAvailable(stop('laser'), rig, show.look, show.cues, { ...active, laserClip: true }), false);
  assert.equal(apcActionAvailable(stop('beamIntensity'), rig, show.look, show.cues, { ...active, suspended: true }), false);
  assert.equal(apcActionAvailable(stop('lift'), rig, show.look, show.cues, active), true);
  assert.equal(apcActionAvailable(stop('lift'), rig, show.look, show.cues, { ...active, motorDrop: true }), false);
  assert.equal(apcActionAvailable(stop('masterDimmer'), rig, show.look, show.cues, active), false, 'the master has no Clip Stop');

  const { actions, session, sends, input, output } = deskSession(t);
  const idle = [...Array(45).fill(37), ...Array(8).fill(0)];
  session.setFeedback(idle);
  session.connect(input, output, 1);
  await turn();
  input.emit(identity);
  input.emit(introduced);
  await wait(45);
  assert.equal(sends().length, 127, 'Clip Stop lights go dark with the other track lights and are not sent again');
  input.emit([0x92, 0x34, 127]);
  input.emit([0x92, 0x34, 127]);
  assert.deepEqual(actions, [{ kind: 'stop', fader: 'laser' }], 'a held button acts once');
  input.emit([0x82, 0x34, 0]);
  session.setFeedback(idle.with(47, 1));
  await wait(45);
  assert.deepEqual(sends().slice(127).map(([, , bytes]) => bytes), [[0x92, 0x34, 1]]);
  session.setFeedback(idle);
  await wait(45);
  assert.deepEqual(sends().at(-1)[2], [0x92, 0x34, 0]);
  input.emit([0x92, 0x34, 127]);
  assert.equal(actions.length, 2, 'released, so the next press acts again');
});

test('a session reads the selected controller preset, and while one is being taught the controller plays nothing', async t => {
  const { CONTROLS, assignBinding, compilePreset, makePreset } = await compiler.ssrLoadModule('/src/input/controllerPresets.ts');
  const { statuses, actions, seen, session, sends, input } = deskSession(t);
  session.connect(input, null, 1);
  await turn();
  assert.deepEqual(statuses.at(-1), [CONTROLLER_READY, 'ready']);
  const preset = assignBinding(makePreset('preset-a', 'Grid'), CONTROLS[0].id, { kind: 'note', number: 60, channel: 9 });
  session.setDecoder(compilePreset(preset));
  input.emit([0x90, 32, 127]);
  assert.equal(actions.length, 0, 'the APC40 mkII number is not in this preset');
  input.emit([0x99, 60, 100]);
  assert.deepEqual(actions, [APC_ROWS[0].pads[0].action]);
  input.emit([0x89, 60, 0]);
  const taught = [];
  session.setLearn(bytes => taught.push(Array.from(bytes)));
  input.emit([0x99, 60, 100]);
  input.emit([0xb2, 20, 64]);
  assert.equal(actions.length, 1, 'nothing reaches the show while a preset is being taught');
  assert.deepEqual(taught, [[0x99, 60, 100], [0xb2, 20, 64]]);
  assert.deepEqual(seen.at(-1), [[0xb2, 20, 64], false]);
  session.setLearn(null);
  input.emit([0x89, 60, 0]);
  input.emit([0x99, 60, 100]);
  assert.equal(actions.length, 2);
  session.setDecoder(decodeApcMidi);
  input.emit([0x90, 33, 127]);
  assert.deepEqual(actions.at(-1), APC_ROWS[0].pads[1].action, 'back on the built-in map');
  assert.deepEqual(sends(), []);
});

test('every other APC40 mkII button and knob has a job, a light where it has one, and a place in the preset', async () => {
  const { CONTROLS } = await compiler.ssrLoadModule('/src/input/controllerPresets.ts');
  assert.equal(APC_BUTTONS.length, 65);
  assert.equal(new Set(APC_BUTTONS.map(button => button.id)).size, 65);
  assert.equal(APC_KNOBS.length, 18);
  // 40 pads, 5 scenes, blackout, 8 Clip Stops, 9 faders, 65 other buttons, 18 knobs and the second tempo knob.
  assert.equal(CONTROLS.length, 147);
  // Note numbers and channels as printed in Akai's protocol document, pages 30 to 33.
  const at = id => { const { note, channel, lamp } = APC_BUTTONS.find(button => button.id === id); return [note, channel, lamp]; };
  assert.deepEqual(at('flash:wall'), [0x33, 3, 'mono']);
  assert.deepEqual(at('do:clear'), [0x50, null, 'mono']);
  assert.deepEqual(at('solo:laser'), [0x31, 2, 'mono']);
  assert.deepEqual(at('hold:prism'), [0x31, 7, 'mono']);
  assert.deepEqual(at('move:circle'), [0x32, 2, 'mono']);
  assert.deepEqual(at('laser:tunnel'), [0x30, 1, 'mono']);
  assert.deepEqual(at('split:rainbow'), [0x42, 3, 'yellow']);
  assert.deepEqual(at('truss:manual'), [0x42, 4, 'orange']);
  assert.deepEqual(['bump:blinder', 'truss:breathe', 'heads:all', 'heads:wash', 'toggle:beatSync', 'do:play', 'wall:strobe_bars', 'do:autoLd',
    'do:tapTempo', 'do:halfTime', 'do:doubleTime', 'do:prevCamera', 'do:nextCamera', 'do:nextCue', 'do:prevCue', 'hold:all', 'do:firstCue']
    .map(id => at(id)[0]), [0x3a, 0x41, 0x57, 0x59, 0x5a, 0x5b, 0x5d, 0x66, 0x63, 0x64, 0x65, 0x5e, 0x5f, 0x60, 0x61, 0x62, 0x67]);
  assert.deepEqual(decodeApcMidi([0x93, 0x33, 127]).action, { kind: 'hold', id: 'flash:wall', down: true });
  assert.deepEqual(decodeApcMidi([0x90, 0x3b, 127]).action, { kind: 'hold', id: 'bump:strobe', down: true });
  assert.deepEqual(decodeApcMidi([0x97, 0x32, 127]).action, { kind: 'movement', mode: 'crowd_scan' });
  // Track knobs are controls 0x30 to 0x37, device knobs 0x10 to 0x17, and the crossfader 0x0F.
  assert.deepEqual(decodeApcMidi([0xb0, 0x30, 127]), { id: 'knob:beamSpread', destination: 'lights', kind: 'continuous', fader: 'beamSpread', value: 1 });
  assert.deepEqual(decodeApcMidi([0xb0, 0x35, 0]), { id: 'knob:liftTilt', destination: 'lights', kind: 'continuous', fader: 'liftTilt', value: 0 });
  assert.deepEqual(decodeApcMidi([0xb0, 0x15, 0]), { id: 'knob:trussSpeed', destination: 'lights', kind: 'continuous', fader: 'trussSpeed', value: 0 });
  assert.deepEqual(decodeApcMidi([0xb0, 0x0f, 127]), { id: 'knob:glow', destination: 'lights', kind: 'continuous', fader: 'glow', value: 1 });
  // The Tempo and Cue Level knobs are endless: 1 to 63 is that many clicks up, 127 down to 64 is clicks down.
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, a + ' is not ' + b);
  const up = decodeApcMidi([0xb0, 0x0d, 2]);
  assert.deepEqual([up.kind, up.fader], ['relative', 'tempo']);
  near(up.delta, 2 / 110);
  near(decodeApcMidi([0xb0, 0x0d, 127]).delta, -1 / 110);
  near(decodeApcMidi([0xb0, 0x0d, 64]).delta, -64 / 110);
  near(decodeApcMidi([0xb0, 0x2f, 1]).delta, 0.1 / 110);
  assert.equal(decodeApcMidi([0xb0, 0x0d, 0]), null);
  // Lights: one message per button, on that button's own note and channel; some buttons have none.
  const light = id => 53 + APC_BUTTONS.findIndex(button => button.id === id);
  assert.deepEqual(apcLedMessage(light('flash:wall'), 1), [0x93, 0x33, 1]);
  assert.deepEqual(apcLedMessage(light('truss:low'), 2), [0x96, 0x42, 2]);
  assert.deepEqual(apcLedMessage(light('do:play'), 1), [0x90, 0x5b, 1]);
  assert.equal(apcLedMessage(light('do:tapTempo'), 1), null);
  // Knob rings: a bar for a level, a bar from the centre for the two tilts.
  assert.deepEqual(APC_CONNECT_SETUP.slice(-16), [
    ...[2, 2, 3, 2, 2, 3, 2, 2].map((style, index) => [0xb0, 0x38 + index, style]),
    ...Array.from({ length: 8 }, (_, index) => [0xb0, 0x18 + index, 2]),
  ]);
});

test('the mocked APC40 plays every factory binding and releases held controls when the input is replaced', async t => {
  const { APC40_PRESET, CONTROLS } = await compiler.ssrLoadModule('/src/input/controllerPresets.ts');
  const { actions, calls, input, seen, session } = deskSession(t);
  session.connect(input, null, 1);
  await turn();

  for (const control of CONTROLS) {
    const { kind, number, channel, step } = APC40_PRESET.bindings[control.id];
    const message = [(kind === 'note' ? 0x90 : 0xb0) + (channel ?? 0), number,
      kind === 'note' ? 127 : step ? 1 : 64];
    assert.equal(decodeApcMidi(message)?.id, control.id);
    const prior = actions.length;
    input.emit(message);
    assert.deepEqual(seen.at(-1), [message, true]);
    assert.equal(actions.length, prior + 1, control.id);
    if (control.kind === 'button') {
      assert.deepEqual(actions.at(-1), control.action, control.id);
      input.emit([message[0] - 0x10, number, 0]);
      if (control.action.kind === 'hold') assert.deepEqual(actions.at(-1), { ...control.action, down: false });
    } else {
      assert.equal(actions.at(-1).kind, 'fader');
      assert.equal(actions.at(-1).fader, control.fader);
    }
  }

  // Akai's protocol table lists transport Stop, but the mkII surface has Play/pause, Clip Stop and Stop All Clips.
  input.emit([0x90, 0x5c, 127]);
  assert.deepEqual(seen.at(-1), [[0x90, 0x5c, 127], false]);
  input.emit([0x93, 0x33, 127]);
  const replacement = fakePort('B', calls);
  session.connect(replacement, null, 2);
  assert.deepEqual(actions.slice(-2), [
    { kind: 'hold', id: 'flash:wall', down: true },
    { kind: 'hold', id: 'flash:wall', down: false },
  ]);
  await turn();
  const prior = actions.length;
  input.emit([0x90, 0x51, 127]);
  assert.equal(actions.length, prior);
  replacement.emit([0x90, 0x51, 127]);
  assert.equal(actions.length, prior + 1);
  assert.deepEqual(actions.at(-1), { kind: 'blackout' });
});

test('knobs, the heads the pads address and the new looks each change only their own part of the show', () => {
  const show = parseShowFile(bundled);
  const rig = resolveApcRig(show.rig);
  const look = show.look;
  const knob = (state, fader, value) => applyApcLook(state, { kind: 'fader', fader, value }, { rig });
  // Every knob reads back what it was set to, on the desk's 0 to 1 scale.
  for (const [name] of APC_KNOBS) for (const value of [0, 0.25, 0.5, 1]) {
    assert.ok(Math.abs(apcFaderValue(knob(look, name, value), name, rig) - value) < 1e-9, name + ' at ' + value);
  }
  // A group knob moves its own heads; the Movement speed fader then takes both together.
  const fast = knob(look, 'beamSpeed', 0.9);
  assert.equal(apcFaderValue(fast, 'beamSpeed', rig), 0.9);
  assert.equal(apcFaderValue(fast, 'washSpeed', rig), apcFaderValue(look, 'washSpeed', rig));
  const together = knob(fast, 'movementSpeed', 0.2);
  assert.deepEqual([apcFaderValue(together, 'beamSpeed', rig), apcFaderValue(together, 'washSpeed', rig)], [0.2, 0.2]);
  assert.equal(knob(look, 'laserTilt', 0).laser.tilt, -1);
  assert.equal(knob(look, 'glow', 1).bloomStrength, 2);
  assert.deepEqual([knob(look, 'tempo', 0).bpm, knob(look, 'tempo', 1).bpm], [70, 180]);
  assert.deepEqual(knob(look, 'liftTilt', 1).motors.podTargets[APC_LIFT_ID], { height: look.motors.podTargets[APC_LIFT_ID].height, tilt: 1 });
  // Laser, wall and lift knobs follow the same rules as their faders.
  const can = (action, state = look, options = active, on = rig) => apcActionAvailable(action, on, state, show.cues, options);
  assert.equal(can({ kind: 'fader', fader: 'laserRotation', value: 0 }), true);
  assert.equal(can({ kind: 'fader', fader: 'laserRotation', value: 0 }, look, { ...active, laserClip: true }), false);
  assert.equal(can({ kind: 'laserPattern', pattern: 'tunnel' }, look, active, { ...rig, rgb: false }), false);
  assert.equal(can({ kind: 'fader', fader: 'liftTilt', value: 0 }, { ...look, motors: { ...look.motors, mode: 'high' } }), false);
  assert.equal(can({ kind: 'truss', mode: 'wave' }, look, { ...active, motorDrop: true }), false);
  assert.equal(can({ kind: 'hold', id: 'flash:laser', down: true }, look, { ...active, laserClip: true }), false);
  // Playback owns the desk: every new button is refused, but letting go of one never is.
  for (const button of APC_BUTTONS) assert.equal(can(button.action, look, { ...active, suspended: true }), false, button.id);
  assert.equal(can({ kind: 'hold', id: 'flash:laser', down: false }, look, { ...active, suspended: true }), true);
  // With the pads addressing one group, a colour or a movement look goes to that group alone.
  const red = APC_ROWS[0].pads[0].action;
  const beamsRed = applyApcLook(look, red, { heads: 'beam' });
  assert.deepEqual(['beam', 'wash', 'all'].map(heads => apcPadSelected(red, beamsRed, null, heads)), [true, false, false]);
  assert.equal(apcPadSelected(red, applyApcLook(beamsRed, red), null), true);
  const eight = { kind: 'movement', mode: 'figure8' };
  const washEight = applyApcLook(look, eight, { heads: 'wash' });
  assert.deepEqual(['beam', 'wash'].map(heads => apcPadSelected(eight, washEight, null, heads)), [false, true]);
  assert.equal(applyApcLook(look, { kind: 'laserPattern', pattern: 'matrix' }).laser.pattern, 'matrix');
  assert.equal(applyApcLook(look, { kind: 'truss', mode: 'breathe' }).motors.mode, 'breathe');
  assert.equal(applyApcLook(look, { kind: 'toggle', what: 'prism' }).goboPrism, !look.goboPrism);
  assert.equal(applyApcLook(look, { kind: 'toggle', what: 'beatSync' }).audioReactive, !look.audioReactive);
  assert.equal(apcPadSelected({ kind: 'split', mode: 'rainbow' }, applyApcLook(look, { kind: 'split', mode: 'rainbow' }), null), true);
  // What shows as on, and the light value it takes: 1, or 2 for the orange of an A/B button.
  const button = id => APC_BUTTONS.find(item => item.id === id);
  const desk = { cueId: null, heads: 'beam', held: new Set(['flash:wall']), playing: true, hasMotorizedPods: true };
  assert.deepEqual(['flash:wall', 'flash:laser', 'heads:beam', 'heads:all', 'do:play', 'do:nextCue', 'truss:manual']
    .map(id => apcButtonLit(button(id).action, look, desk)), [true, false, true, false, true, false, look.motors.mode === 'manual']);
  assert.deepEqual([apcLampValue(button('truss:manual'), true), apcLampValue(button('split:solid'), true), apcLampValue(button('split:solid'), false)], [2, 1, 0]);
});

test('a held button changes the look only while it is held, and leaves alone whatever was moved meanwhile', () => {
  const show = parseShowFile(bundled);
  const rig = resolveApcRig(show.rig);
  const look = { ...show.look, goboPrism: false };
  const level = (state, fader) => apcFaderValue(state, fader, rig);
  const every = () => true;
  const holds = new ApcLevelHolds();
  const flashed = holds.start('flash:wall', look, rig, every);
  assert.equal(level(flashed, 'wall'), 1);
  assert.deepEqual(holds.end('flash:wall', flashed, rig), look);
  holds.start('flash:wall', look, rig, every);
  const moved = applyApcLook(flashed, { kind: 'fader', fader: 'wall', value: 0.3 });
  assert.equal(holds.end('flash:wall', moved, rig), moved);
  const soloed = holds.start('solo:laser', look, rig, every);
  assert.deepEqual(APC_LEVELS.map(fader => level(soloed, fader) > 0), [false, false, true, false, false]);
  assert.deepEqual(holds.end('solo:laser', soloed, rig), look);
  const partial = holds.start('all', look, rig, fader => fader !== 'laser');
  assert.deepEqual(APC_LEVELS.map(fader => level(partial, fader)), [1, 1, level(look, 'laser'), 1, 1]);
  // Hold movement: both groups stand still, then take up the looks they had.
  const mode = { kind: 'movement', mode: look.movementMode };
  const hold = apcHoldEffect('movement', look);
  const still = hold.apply(look);
  assert.equal(apcPadSelected({ kind: 'movement', mode: 'manual' }, still, null), true);
  assert.equal(apcPadSelected(mode, hold.undo(still), null), apcPadSelected(mode, look, null));
  const changed = applyApcLook(still, { kind: 'movement', mode: 'circle' });
  assert.equal(hold.undo(changed), changed, 'a look chosen during the hold is kept');
  const prism = apcHoldEffect('prism', look);
  assert.equal(prism.apply(look).goboPrism, true);
  assert.equal(prism.undo(prism.apply(look)).goboPrism, false);
  assert.equal(apcHoldEffect('bump:strobe', look), null, 'effect bumps are not part of the look');
});

test('on an APC40 mkII held buttons are let go, endless knobs nudge and the knob rings follow the show', async t => {
  const { actions, session, sends, input, output } = deskSession(t, { tempo: 0.5, beamSpread: 0.25 });
  session.setFeedback([]);
  session.setRings(Array(16).fill(0).with(0, 32));
  session.connect(input, output, 1);
  await turn();
  input.emit(identity);
  input.emit(introduced);
  await wait(45);
  assert.equal(sends().length, 2 + APC_CONNECT_SETUP.length + 16, 'the two SysEx messages, the connect set-up, then the sixteen ring values');
  assert.deepEqual(sends().at(-16)[2], [0xb0, 0x30, 32]);
  assert.deepEqual(sends().at(-1)[2], [0xb0, 0x17, 0]);
  // A hold is passed on when pressed and again when released, once each.
  input.emit([0x93, 0x33, 127]);
  input.emit([0x93, 0x33, 127]);
  assert.deepEqual(actions, [{ kind: 'hold', id: 'flash:wall', down: true }]);
  input.emit([0x83, 0x33, 0]);
  assert.deepEqual(actions.slice(1), [{ kind: 'hold', id: 'flash:wall', down: false }]);
  // Starting to teach a preset lets go of whatever is held.
  input.emit([0x90, 0x3a, 127]);
  session.setLearn(() => {});
  assert.deepEqual(actions.slice(-2), [{ kind: 'hold', id: 'bump:blinder', down: true }, { kind: 'hold', id: 'bump:blinder', down: false }]);
  session.setLearn(null);
  // The endless Tempo knob moves the value from where it stands.
  input.emit([0xb0, 0x0d, 3]);
  assert.equal(actions.at(-1).fader, 'tempo');
  assert.ok(Math.abs(actions.at(-1).value - (0.5 + 3 / 110)) < 1e-9);
  input.emit([0xb0, 0x0d, 126]);
  assert.ok(Math.abs(actions.at(-1).value - (0.5 + 1 / 110)) < 1e-9);
  // A turned knob has its ring lit where it now is at once, and the desk holds off writing to it.
  input.emit([0xb0, 0x30, 33]);
  assert.deepEqual(actions.at(-1), { kind: 'fader', fader: 'beamSpread', value: 33 / 127 });
  assert.deepEqual(sends().at(-1)[2], [0xb0, 0x30, 33]);
  const afterTurn = sends().length;
  session.setRings(Array(16).fill(0).with(0, 50));
  await wait(60);
  assert.equal(sends().length, afterTurn, 'a knob in use is not written to');
  const stopLeds = Array(53).fill(0).with(47, 1);
  session.setFeedback(stopLeds);
  await wait(60);
  assert.ok(sends().slice(afterTurn).some(([, , bytes]) => bytes.join() === [0x92, 0x34, 1].join()),
    'a pending knob retry does not delay the Clip Stop light');
  assert.ok(sends().slice(afterTurn).every(([, , bytes]) => bytes[0] !== 0xb0));
  await wait(270);
  assert.deepEqual(sends().at(-1)[2], [0xb0, 0x30, 50], 'once at rest it is brought into line with the show');
  // Going away lets go as well.
  input.emit([0x90, 0x3a, 127]);
  session.disconnect();
  assert.deepEqual(actions.at(-1), { kind: 'hold', id: 'bump:blinder', down: false });
});

test('Clear to dark takes every level to zero and remembers nothing', () => {
  const show = parseShowFile(bundled);
  const rig = resolveApcRig(show.rig);
  const look = { ...show.look, blinderLevel: 0.4, strobeRate: 0.3, atmo: { ...show.look.atmo, smokeOutput: 0.5 } };
  assert.equal(apcDark(look, rig, () => true), false);
  const canClear = (fader, state = look) => apcActionAvailable({ kind: 'fader', fader, value: 0 }, rig, state, [],
    { suspended: false, motorDrop: false, laserClip: false });
  const dark = apcClearLook(look, canClear);
  assert.deepEqual(APC_LEVELS.map(fader => apcFaderValue(dark, fader, rig)), [0, 0, 0, 0, 0]);
  assert.deepEqual([dark.blinderLevel, dark.strobeRate, dark.atmo.smokeOutput, dark.laser.strobe], [0, 0, 0, 0]);
  assert.equal(apcDark(dark, rig, () => true), true);
  // Colours, looks, positions and the master are left as they are, ready for the levels to come up.
  assert.deepEqual([dark.primaryColor, dark.movementMode, dark.masterDimmer, dark.laser.pattern, dark.led.visualMode, dark.motors],
    [look.primaryColor, look.movementMode, look.masterDimmer, look.laser.pattern, look.led.visualMode, look.motors]);
  // A channel the desk cannot use now is left alone.
  const reducedRig = { ...rig, rgb: false, wall: false };
  const usable = fader => apcActionAvailable({ kind: 'fader', fader, value: 0 }, reducedRig, look, [],
    { suspended: false, motorDrop: false, laserClip: false });
  const partial = apcClearLook(look, usable);
  assert.equal(partial.laser.intensity, look.laser.intensity);
  assert.equal(partial.led.brightness, look.led.brightness);
  assert.equal(apcDark(partial, rig, () => true), false);
  assert.equal(apcDark(partial, rig, usable), true);
  const clear = APC_BUTTONS.find(button => button.id === 'do:clear');
  const desk = { cueId: null, heads: 'all', held: new Set(), playing: false, hasMotorizedPods: true };
  assert.deepEqual([look, dark, partial].map(state =>
    apcButtonLit(clear.action, state, { ...desk, dark: apcDark(state, rig, usable) })), [false, true, true]);
});

test('overlapping flash and solo holds share their base in either release order', () => {
  const show = parseShowFile(bundled);
  const rig = resolveApcRig(show.rig);
  const look = { ...show.look, beamIntensity: 0.37 };
  for (const flash of ['flash:beamIntensity', 'all']) {
    const solo = 'solo:washIntensity';
    for (const order of [[flash, solo], [solo, flash]]) {
      const holds = new ApcLevelHolds();
      const flashed = holds.start(flash, look, rig, () => true);
      const overlapped = holds.start(solo, flashed, rig, () => true);
      assert.equal(overlapped.beamIntensity, 0);
      const remaining = holds.end(order[0], overlapped, rig);
      assert.equal(remaining.beamIntensity, order[0] === flash ? 0 : 1);
      assert.deepEqual(holds.end(order[1], remaining, rig), look);
    }
  }
  const holds = new ApcLevelHolds();
  const flashed = holds.start('flash:beamIntensity', look, rig, () => true);
  const soloed = holds.start('solo:washIntensity', flashed, rig, () => true);
  const edited = { ...soloed, beamIntensity: 0.24 };
  assert.equal(holds.end('flash:beamIntensity', holds.end('solo:washIntensity', edited, rig), rig).beamIntensity, 0.24);
});

test('both endless tempo knobs accumulate ten clicks before the desk renders', async t => {
  let software = 0.5;
  const sent = [];
  const input = fakePort('input', []);
  const session = new ApcMidiSession({
    current: () => true, read: () => software, status: () => {},
    send: action => { sent.push(action.value); return true; },
  });
  t.after(() => session.disconnect());
  session.connect(input, null, 1);
  await turn();
  for (const [cc, step] of [[0x0d, 1 / 110], [0x2f, 0.1 / 110]]) {
    for (let i = 0; i < 10; i++) input.emit([0xb0, cc, 1]);
    assert.ok(Math.abs(sent.at(-1) - (software + 10 * step)) < 1e-9);
    software = sent.at(-1);
  }
  software = 0.25;
  input.emit([0xb0, 0x0d, 1]);
  assert.ok(Math.abs(sent.at(-1) - (0.25 + 1 / 110)) < 1e-9);
});


test('releasing an overlapping hold after an edit abandons the old restoration point', () => {
  const show = parseShowFile(bundled);
  const rig = resolveApcRig(show.rig);
  const holds = new ApcLevelHolds();
  const flashed = holds.start('flash:beamIntensity', { ...show.look, beamIntensity: 0.4 }, rig, () => true);
  const soloed = holds.start('solo:washIntensity', flashed, rig, () => true);
  const turnedUp = holds.end('solo:washIntensity', { ...soloed, beamIntensity: 0.6 }, rig);
  assert.equal(turnedUp.beamIntensity, 0.6);
  const turnedDown = { ...turnedUp, beamIntensity: 0 };
  assert.equal(holds.end('flash:beamIntensity', turnedDown, rig), turnedDown);
});

test('a new hold after an external edit does not revive a superseded hold', () => {
  const show = parseShowFile(bundled);
  const rig = resolveApcRig(show.rig);
  const holds = new ApcLevelHolds();
  const flashed = holds.start('flash:beamIntensity', { ...show.look, beamIntensity: 0.4 }, rig, () => true);
  const soloed = holds.start('solo:washIntensity', { ...flashed, beamIntensity: 0.6 }, rig, () => true);
  assert.equal(soloed.beamIntensity, 0);
  const released = holds.end('solo:washIntensity', soloed, rig);
  assert.equal(released.beamIntensity, 0.6);
  assert.equal(holds.end('flash:beamIntensity', released, rig), released);
});

test('Clear tracks every level it zeroes including the effect knobs', () => {
  const show = parseShowFile(bundled);
  const rig = resolveApcRig(show.rig);
  for (const hasLaser of [true, false]) {
    const usable = fader => fader !== 'laser' || hasLaser;
    const dials = apcClearDials(usable);
    assert.deepEqual(dials.filter(dial => !APC_LEVELS.includes(dial)),
      ['blinder', 'strobeRate', 'smoke', ...(hasLaser ? ['laserStrobe'] : [])]);
    const raised = dials.reduce((state, fader) => applyApcLook(state, { kind: 'fader', fader, value: 1 }), show.look);
    const cleared = apcClearLook(raised, usable);
    assert.ok(dials.every(dial => apcFaderValue(cleared, dial, rig) === 0));
  }
});

async function tempoDesk(t, bpm, applyImmediately) {
  const { APC40_PRESET, assignBinding, compilePreset, parseControllerPreset } = await compiler.ssrLoadModule('/src/input/controllerPresets.ts');
  const input = fakePort('input', []);
  const session = new ApcMidiSession({
    current: () => true, read: () => (bpm - 70) / 110, status: () => {},
    send: action => {
      if (applyImmediately) bpm = apcTempoBpm(action.value);
      else pendingBpm = apcTempoBpm(action.value);
      return true;
    },
  });
  let pendingBpm;
  t.after(() => session.disconnect());
  session.connect(input, null, 1);
  await turn();
  return {
    teachAbsolute: () => session.setDecoder(compilePreset(assignBinding(APC40_PRESET, 'knob:tempo',
      { kind: 'control', number: 21, channel: 15 }))),
    importRelative: step => session.setDecoder(compilePreset(parseControllerPreset({
      ...APC40_PRESET, bindings: { 'knob:tempo': { kind: 'control', number: 21, channel: 15, step } },
    }, 'test-tempo'))),
    emit: (cc, value, status = 0xb0) => input.emit([status, cc, value]),
    set bpm(value) { bpm = value; },
    get bpm() { return bpm; },
    get pendingBpm() { return pendingBpm; },
    render: () => { if (pendingBpm !== undefined) bpm = pendingBpm; pendingBpm = undefined; },
  };
}

test('absolute Tempo stays picked up after its own move rounds to the next tenth', async t => {
  for (const immediate of [true, false]) {
    const desk = await tempoDesk(t, 70.8, immediate);
    desk.teachAbsolute();
    desk.emit(21, 1, 0xbf);
    if (!immediate) desk.render();
    assert.equal(desk.bpm, 70.9);
    desk.emit(21, 20, 0xbf);
    if (!immediate) desk.render();
    assert.equal(desk.bpm, 87.3);
    desk.bpm = 87.4;
    desk.emit(21, 100, 0xbf);
    if (!immediate) desk.render();
    assert.equal(desk.bpm, 87.4);
  }
});

test('endless Tempo starts from the desk after an external reset to an earlier BPM', async t => {
  const desk = await tempoDesk(t, 125, true);
  for (let i = 0; i < 10; i++) desk.emit(0x0d, 1);
  assert.equal(desk.bpm, 135);
  desk.bpm = 125;
  desk.emit(0x0d, 127);
  assert.equal(desk.bpm, 124);
  desk.bpm = 125;
  desk.emit(0x0d, 1);
  assert.equal(desk.bpm, 126);
});

test('Tempo fine forces a taught absolute knob to pick up again', async t => {
  const desk = await tempoDesk(t, 125.4, true);
  desk.teachAbsolute();
  desk.emit(21, 64, 0xbf);
  assert.equal(desk.bpm, 125.4);
  desk.emit(0x2f, 1);
  assert.equal(desk.bpm, 125.5);
  desk.emit(21, 100, 0xbf);
  assert.equal(desk.bpm, 125.5);
  desk.emit(21, 64, 0xbf);
  desk.emit(21, 100, 0xbf);
  assert.equal(desk.bpm, 156.6);
});


test('relative Tempo keeps fractional imported steps below the desk rounding threshold', async t => {
  const desk = await tempoDesk(t, 125, true);
  desk.importRelative(0.0004);
  desk.emit(21, 1, 0xbf);
  assert.equal(desk.bpm, 125);
  desk.emit(21, 1, 0xbf);
  desk.emit(21, 1, 0xbf);
  desk.emit(21, 1, 0xbf);
  assert.equal(desk.bpm, 125.2);
});

test('a complete late startup report preserves a relative Tempo click', async t => {
  const { APC40_PRESET, compilePreset, parseControllerPreset } = await compiler.ssrLoadModule('/src/input/controllerPresets.ts');
  const input = fakePort('input', []);
  const output = fakePort('output', []);
  let bpm = 125;
  const writes = [];
  const session = new ApcMidiSession({
    current: () => true, read: () => (bpm - 70) / 110, status: () => {},
    send: action => { writes.push(action); bpm = apcTempoBpm(action.value); return true; },
  });
  t.after(() => session.disconnect());
  session.setDecoder(compilePreset(parseControllerPreset({
    ...APC40_PRESET, bindings: {
      'knob:tempo': { kind: 'control', number: 7, channel: 0 },
      'knob:tempoFine': { kind: 'control', number: 47, channel: 0, step: 0.0004 },
    },
  }, 'test-tempo')));
  session.connect(input, output, 1);
  await turn();
  await wait(APC_IDENTIFY_MS + 30);
  input.emit([0xb0, 47, 1]);
  assert.equal(bpm, 125);
  input.emit(identity);
  input.emit([0xb0, 7, 64]);
  for (const message of faderReport.slice(1)) input.emit(message);
  assert.equal(writes.length, 1);
  input.emit([0xb0, 47, 1]);
  assert.equal(bpm, 125.1);
});

test('relative Tempo keeps a reversal queued when an earlier write renders first', async t => {
  const desk = await tempoDesk(t, 125, false);
  desk.emit(0x0d, 1);
  const first = desk.pendingBpm;
  desk.emit(0x0d, 127);
  assert.equal(desk.pendingBpm, 125);
  desk.bpm = first;
  desk.emit(0x0d, 1);
  assert.equal(desk.pendingBpm, 126);
});

test('APC40 rings keep their encoder positions when lighting does not own the routed control', async t => {
  const { APC40_PRESET, assignBinding, assignDestination, compilePreset } = await compiler.ssrLoadModule('/src/input/controllerPresets.ts');
  const calls = [];
  const input = fakePort('input', calls);
  const feedback = fakePort('feedback', calls);
  const video = Object.assign(fakePort('video', calls), { name: 'Virtual video bus' });
  const actions = [];
  let laser = null;
  const session = new ApcMidiSession({
    current: () => true, read: fader => fader === 'laserTilt' ? laser : 0.5, status: () => {},
    send(action) { actions.push(action); return true; },
  });
  t.after(() => { session.disconnect(); session.setResolumeOutput(null); });
  let preset = assignDestination(APC40_PRESET, 'knob:beamSpread', 'resolume');
  // The preset can route a physical ringed knob to a different logical control.
  preset = assignBinding(preset, 'knob:beamSpread', { kind: 'control', number: 0x31, channel: 0 });
  preset = assignDestination(preset, 'knob:laserTilt', 'both');
  session.setDecoder(compilePreset(preset));
  session.setRings(Array(16).fill(64));
  session.setResolumeOutput(video);
  session.connect(input, feedback, 1);
  await turn();
  input.emit(identity);
  input.emit(introduced);
  await wait(45);

  const rings = number => calls.filter(([op, port, bytes]) =>
    op === 'send' && port === 'feedback' && bytes[0] === 0xb0 && bytes[1] === number).map(([, , bytes]) => bytes[2]);
  assert.deepEqual(rings(0x31), []);
  assert.deepEqual(rings(0x32), []);
  input.emit([0xb0, 0x31, 120]);
  input.emit([0xb0, 0x32, 100]);
  session.setRings(Array(16).fill(50));
  await wait(350);
  assert.deepEqual(rings(0x31), [120]);
  assert.deepEqual(rings(0x32), [100]);
  assert.deepEqual(rings(0x33), [64, 50]);
  assert.deepEqual(actions, []);
  const forwarded = calls.filter(([op, port]) => op === 'send' && port === 'video').map(([, , bytes]) => bytes);
  assert.deepEqual(forwarded, [[0xb0, 9, 120], [0xb0, 11, 100]]);

  laser = 50 / 127;
  session.setRings(Array(16).fill(50));
  await wait(45);
  assert.deepEqual(rings(0x31), [120]);
  assert.deepEqual(rings(0x32), [100, 50]);
  session.setDecoder(compilePreset(APC40_PRESET));
  await wait(45);
  assert.deepEqual(rings(0x31), [120, 50]);
  assert.deepEqual(rings(0x32), [100, 50]);
});

test('Resolume routing keeps startup and learning quiet and releases notes when the page or port changes', async t => {
  const { APC40_PRESET, assignBinding, assignDestination, compilePreset } = await compiler.ssrLoadModule('/src/input/controllerPresets.ts');
  const calls = [];
  const input = fakePort('input', calls);
  const feedback = fakePort('feedback', calls);
  const output = Object.assign(fakePort('video', calls), { name: 'Virtual video bus' });
  const actions = [];
  const session = new ApcMidiSession({
    current: () => true, read: () => 0.5, status: () => {},
    send(action) { actions.push(action); return true; },
  });
  t.after(() => { session.disconnect(); session.setResolumeOutput(null); });
  const traffic = () => calls.filter(([op, port]) => op === 'send' && port === 'video').map(([, , bytes]) => bytes);
  let preset = assignDestination(APC40_PRESET, 'pad:0', 'resolume');
  preset = assignDestination(preset, 'pad:1', 'both');
  preset = assignDestination(preset, 'knob:tempo', 'resolume');
  preset = assignBinding(preset, 'pad:0', { kind: 'control', number: 41, channel: 3 });
  session.setDecoder(compilePreset(preset));
  session.connect(input, feedback, 1);
  session.setResolumeOutput(feedback);
  assert.equal(session.resolumePort, null);
  session.setResolumeOutput(output);
  session.setVideoPage(true);
  await turn();
  input.emit(identity);
  input.emit([0xb0, 7, 64]); // Real APC40 introduction starts with a position report.
  input.emit([0xb1, 7, 127]);
  assert.deepEqual(traffic(), []);
  assert.deepEqual(actions, []);

  input.emit([0xb3, 41, 75]);
  session.setVideoPage(false); // Release at the destination selected for the press.
  input.emit([0xb3, 41, 0]);
  input.emit([0x90, 33, 100]);
  input.emit([0x80, 33, 0]);
  input.emit([0xb0, 13, 55]);
  input.emit([0xb0, 13, 127]);
  assert.deepEqual(traffic(), [
    [0x90, 0, 127], [0x80, 0, 0], [0x90, 1, 127], [0x80, 1, 0], [0xb0, 26, 64], [0xb0, 26, 62],
  ]);
  assert.deepEqual(actions, [APC_ROWS[0].pads[1].action]);
  session.setLearn(() => {});
  input.emit([0xb3, 41, 127]);
  assert.equal(traffic().length, 6);
  session.setLearn(null);
  input.emit([0xb3, 41, 127]);
  session.setResolumeOutput(null);
  input.emit([0xb3, 41, 0]);
  input.emit([0xb3, 41, 127]);
  input.emit([0x90, 33, 127]); // Both still plays the lights while no port is selected.
  assert.deepEqual(traffic().slice(6), [[0x90, 0, 127], [0x80, 0, 0]]);
  assert.deepEqual(actions, [APC_ROWS[0].pads[1].action, APC_ROWS[0].pads[1].action]);
  await turn();
  assert.ok(calls.some(([op, id]) => op === 'close' && id === 'video'));
});

test('Resolume output switching closes a superseded open without sending to it', async t => {
  const calls = [];
  let finishOpen;
  const opening = new Promise(resolve => { finishOpen = resolve; });
  const old = fakePort('old', calls, { waitOpen: () => opening });
  const next = fakePort('next', calls);
  const desk = new ApcMidiSession({ current: () => true, read: () => null, status: () => {}, send: () => false });
  t.after(() => desk.setResolumeOutput(null));
  desk.setVideoPage(true);
  desk.setResolumeOutput(old);
  await turn();
  desk.playVideoControl('pad:0');
  desk.setResolumeOutput(next);
  finishOpen();
  await turn();
  desk.playVideoControl('pad:0');
  assert.deepEqual(calls.filter(([op]) => op === 'send'), [
    ['send', 'next', [0x90, 0, 127]], ['send', 'next', [0x80, 0, 0]],
  ]);
  assert.equal(old.connection, 'closed');
  assert.equal(next.connection, 'open');
});
