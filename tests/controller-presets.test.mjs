import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());
const { APC_ROWS } = await compiler.ssrLoadModule('/src/input/apc40Pack.ts');
const {
  APC40_PRESET, APC40_PRESET_ID, BLACKOUT_CONTROL_ID, CONTROLLER_PRESETS_STORAGE_KEY, CONTROLS, MAX_USER_PRESETS,
  assignBinding, bindingFromMessage, clearBinding, compilePreset, controlById, describeBinding, faderControlId,
  loadControllerStore, makePreset, newPresetId, parseControllerPreset, sameMessage, saveControllerStore,
  serializeControllerPreset, shortBinding, uniquePresetName,
} = await compiler.ssrLoadModule('/src/input/controllerPresets.ts');

const red = CONTROLS[0], amber = CONTROLS[1];
const beam = controlById(faderControlId('beamIntensity'));
const taught = () => {
  let preset = makePreset('preset-a', '  My   grid  ');
  preset = assignBinding(preset, red.id, { kind: 'note', number: 60, channel: 9 });
  preset = assignBinding(preset, beam.id, { kind: 'control', number: 21, channel: 3 });
  return assignBinding(preset, BLACKOUT_CONTROL_ID, { kind: 'control', number: 64, channel: 0 });
};

test('the built-in APC40 mkII preset binds every desk control to its own message', () => {
  // 40 pads, 5 scenes, blackout, 8 Clip Stops, 9 faders, 65 other buttons, 18 knobs and the second tempo knob.
  assert.equal(CONTROLS.length, 147);
  assert.equal(new Set(CONTROLS.map(control => control.id)).size, 147);
  const bindings = CONTROLS.map(control => APC40_PRESET.bindings[control.id]);
  assert.equal(bindings.every(Boolean), true);
  for (const [index, binding] of bindings.entries()) {
    assert.equal(bindings.some((other, at) => at !== index && sameMessage(other, binding)), false, CONTROLS[index].label);
  }
  const copy = parseControllerPreset(JSON.parse(serializeControllerPreset(APC40_PRESET)), 'preset-copy');
  assert.deepEqual(copy.bindings, APC40_PRESET.bindings);
  assert.equal(describeBinding(APC40_PRESET.bindings[red.id]), 'Note 32');
  assert.equal(shortBinding(APC40_PRESET.bindings[red.id]), 'N32');
  assert.equal(describeBinding(APC40_PRESET.bindings[beam.id]), 'CC 7 · ch 1');
  assert.equal(shortBinding(APC40_PRESET.bindings[beam.id]), 'C7·1');
  assert.equal(describeBinding(APC40_PRESET.bindings['knob:tempo']), 'CC 13 · endless');
  assert.equal(describeBinding(undefined), 'Not set');
  assert.equal(shortBinding(undefined), '–');
});

test('a preset taught from another controller plays the desk from that controller\'s own messages', () => {
  // A button learns from a press, never a release. A fader learns only from a control change.
  assert.equal(bindingFromMessage(red, [0x89, 60, 0]), null);
  assert.equal(bindingFromMessage(red, [0x99, 60, 0]), null);
  assert.deepEqual(bindingFromMessage(red, [0x99, 60, 101]), { kind: 'note', number: 60, channel: 9 });
  assert.equal(bindingFromMessage(beam, [0x99, 60, 101]), null);
  assert.deepEqual(bindingFromMessage(beam, [0xb3, 21, 5]), { kind: 'control', number: 21, channel: 3 });
  // Some controllers send a control change from a button; that is a button too.
  assert.deepEqual(bindingFromMessage(controlById(BLACKOUT_CONTROL_ID), [0xb0, 64, 127]), { kind: 'control', number: 64, channel: 0 });
  for (const other of [[0xf8], [0xe0, 1, 2], [0x99, 60], [0x99, 200, 1]]) assert.equal(bindingFromMessage(red, other), null);

  const preset = taught();
  assert.equal(preset.name, 'My grid');
  const decode = compilePreset(preset);
  const press = decode([0x99, 60, 101]);
  assert.deepEqual(press.action, APC_ROWS[0].pads[0].action);
  assert.equal(press.pressed, true);
  assert.deepEqual([decode([0x89, 60, 0]).pressed, decode([0x89, 60, 0]).key], [false, press.key]);
  assert.equal(decode([0x90, 60, 101]), null, 'the same note on another channel is another control');
  assert.equal(decode([0x90, 32, 127]), null, 'APC40 mkII numbers mean nothing unless the preset has them');
  assert.deepEqual(decode([0xb3, 21, 127]), { id: 'fader:beamIntensity', destination: 'lights', kind: 'continuous', fader: 'beamIntensity', value: 1 });
  assert.deepEqual(decode([0xb0, 64, 127]).action, { kind: 'blackout' });
  assert.equal(decode([0xb0, 64, 0]).pressed, false);
  assert.notEqual(decode([0xb0, 64, 127]).key, decode([0x90, 64, 127])?.key);

  // One message plays one control: teaching it to another control takes it from the first.
  const moved = assignBinding(preset, amber.id, { kind: 'note', number: 60, channel: 9 });
  assert.equal(Object.hasOwn(moved.bindings, red.id), false);
  assert.deepEqual(compilePreset(moved)([0x99, 60, 1]).action, APC_ROWS[0].pads[1].action);
  assert.equal(Object.hasOwn(preset.bindings, red.id), true, 'the preset it came from is untouched');
  // A binding on any channel covers that note on every channel.
  const wide = assignBinding(preset, amber.id, { kind: 'note', number: 60, channel: null });
  assert.equal(Object.hasOwn(wide.bindings, red.id), false);
  assert.deepEqual(compilePreset(wide)([0x93, 60, 1]).action, APC_ROWS[0].pads[1].action);
  // A fader refuses a note, and a control the desk does not have is ignored.
  assert.equal(assignBinding(preset, beam.id, { kind: 'note', number: 1, channel: 0 }), preset);
  assert.equal(assignBinding(preset, 'pad:400', { kind: 'note', number: 1, channel: 0 }), preset);
  assert.equal(Object.hasOwn(clearBinding(preset, red.id).bindings, red.id), false);
  assert.equal(clearBinding(preset, amber.id), preset);
});

test('an imported preset is checked field by field and refused with a reason', () => {
  const preset = taught();
  const text = serializeControllerPreset(preset);
  const good = JSON.parse(text);
  assert.deepEqual(Object.keys(good), ['format', 'version', 'name', 'bindings', 'targets'], 'an export carries no device id');
  assert.equal(serializeControllerPreset(parseControllerPreset(good, 'preset-b')), text);
  assert.deepEqual(parseControllerPreset(good, 'preset-b'), { ...preset, id: 'preset-b' });
  const refused = (edit, reason) => {
    const copy = structuredClone(good);
    edit(copy);
    assert.throws(() => parseControllerPreset(copy, 'preset-x'), reason);
  };
  refused(copy => { copy.format = 'something-else'; }, /not a StageForge controller preset/);
  refused(copy => { copy.version = 3; }, /newer StageForge/);
  refused(copy => { copy.name = '   '; }, /no name/);
  refused(copy => { copy.bindings = []; }, /no control map/);
  refused(copy => { copy.bindings['pad:99'] = { kind: 'note', number: 1, channel: 0 }; }, /not a control on this desk/);
  refused(copy => { copy.bindings['pad:0'] = 'note 60'; }, /is not valid/);
  refused(copy => { copy.bindings['pad:0'].kind = 'sysex'; }, /note or a control change/);
  refused(copy => { copy.bindings['pad:0'].number = 128; }, /number from 0 to 127/);
  refused(copy => { copy.bindings['pad:0'].number = 1.5; }, /number from 0 to 127/);
  refused(copy => { copy.bindings['pad:0'].channel = 16; }, /channel from 1 to 16/);
  refused(copy => { copy.bindings['fader:beamIntensity'] = { kind: 'note', number: 3, channel: 0 }; }, /needs a control change/);
  refused(copy => { copy.bindings['pad:1'] = { kind: 'note', number: 60, channel: null }; }, /Note 60 is mapped to more than one control/);
  // Only a fader or knob can be an endless knob, and its step has to be a share of the travel.
  refused(copy => { copy.bindings['pad:0'].step = 0.1; }, /step that is not valid/);
  refused(copy => { copy.bindings['fader:beamIntensity'].step = 2; }, /step that is not valid/);
  const endless = structuredClone(good);
  endless.bindings['fader:beamIntensity'].step = 0.01;
  assert.equal(parseControllerPreset(endless, 'preset-x').bindings['fader:beamIntensity'].step, 0.01);
  for (const junk of [null, 'text', 7, [], {}]) assert.throws(() => parseControllerPreset(junk, 'preset-x'), /not a StageForge controller preset/);
  // A hostile key is just an unknown control.
  const hostile = '{"format":"stageforge-controller-preset","version":1,"name":"x","bindings":{"__proto__":{"kind":"note","number":1,"channel":0}}}';
  assert.throws(() => parseControllerPreset(JSON.parse(hostile), 'preset-x'), /not a control on this desk/);
  assert.equal(parseControllerPreset({ ...good, name: 'x'.repeat(200) }, 'preset-x').name.length, 48);
});

test('presets are kept on the device, and damaged or surplus entries are dropped without an error', () => {
  const memory = new Map();
  const storage = { getItem: key => memory.get(key) ?? null, setItem: (key, value) => { memory.set(key, value); } };
  const empty = { presets: [], activeId: APC40_PRESET_ID };
  assert.deepEqual(loadControllerStore(storage), empty);
  const first = makePreset('preset-a', 'One', APC40_PRESET.bindings), second = taught();
  second.id = 'preset-b';
  assert.notEqual(first.bindings[red.id], APC40_PRESET.bindings[red.id], 'a copy does not share the built-in bindings');
  assert.equal(saveControllerStore({ presets: [first, second], activeId: 'preset-b' }, storage), true);
  assert.deepEqual([...memory.keys()], [CONTROLLER_PRESETS_STORAGE_KEY]);
  assert.deepEqual(loadControllerStore(storage), { presets: [first, second], activeId: 'preset-b' });

  const raw = JSON.parse(memory.get(CONTROLLER_PRESETS_STORAGE_KEY));
  raw.presets[0].bindings['pad:0'].number = 400;
  raw.presets.push({ ...raw.presets[1] }, { ...raw.presets[1], id: APC40_PRESET_ID }, { ...raw.presets[1], id: 'Bad Id' }, null, 'text');
  raw.activeId = 'preset-a';
  memory.set(CONTROLLER_PRESETS_STORAGE_KEY, JSON.stringify(raw));
  assert.deepEqual(loadControllerStore(storage), { presets: [second], activeId: APC40_PRESET_ID },
    'the damaged preset, the repeated id, the built-in id and the junk are all left out');
  for (const broken of ['{not json', 'null', '[]', '{"presets":7}']) {
    memory.set(CONTROLLER_PRESETS_STORAGE_KEY, broken);
    assert.deepEqual(loadControllerStore(storage), empty);
  }
  const many = Array.from({ length: MAX_USER_PRESETS + 3 }, (_, index) => makePreset('preset-' + index, 'Preset ' + index));
  memory.set(CONTROLLER_PRESETS_STORAGE_KEY, JSON.stringify({ presets: many, activeId: 'preset-1' }));
  assert.equal(loadControllerStore(storage).presets.length, MAX_USER_PRESETS);
  assert.equal(loadControllerStore(storage).activeId, 'preset-1');
  // A browser that refuses storage is reported, never thrown.
  assert.equal(saveControllerStore(empty, { setItem() { throw new Error('full'); } }), false);
  assert.deepEqual(loadControllerStore({ getItem() { throw new Error('blocked'); } }), empty);

  assert.equal(uniquePresetName('My controller', ['My controller', 'My controller 2']), 'My controller 3');
  assert.equal(uniquePresetName('   ', []), 'My controller');
  const id = newPresetId(['preset-a']);
  assert.match(id, /^preset-[a-z0-9]{8}$/);
  assert.notEqual(id, 'preset-a');
});

test('a taught absolute tempo knob stays latched through rounded desk echoes', async t => {
  const { ApcMidiSession } = await compiler.ssrLoadModule('/src/input/apc40Midi.ts');
  const { apcTempoBpm } = await compiler.ssrLoadModule('/src/input/apc40Pack.ts');
  const input = Object.assign(new EventTarget(), { state: 'connected', connection: 'open' });
  const preset = assignBinding(makePreset('tempo-test', 'Absolute tempo'), 'knob:tempo',
    { kind: 'control', number: 40, channel: 0 });
  let software = 64 / 127;
  const sent = [];
  const session = new ApcMidiSession({
    current: () => true, read: () => software, status: () => {},
    send(action) {
      sent.push(action.value);
      software = (apcTempoBpm(action.value) - 70) / 110;
      return true;
    },
  });
  t.after(() => session.disconnect());
  session.setDecoder(compilePreset(preset));
  session.connect(input, null, 1);
  await new Promise(resolve => setImmediate(resolve));
  // The first move is within pickup distance. Later moves must stay latched as BPM rounds.
  for (const position of [65, 95, 115]) {
    const event = new Event('midimessage');
    Object.defineProperty(event, 'data', { value: Uint8Array.of(0xb0, 40, position) });
    input.dispatchEvent(event);
  }
  assert.deepEqual(sent, [65 / 127, 95 / 127, 115 / 127]);
});

test('version 1 presets migrate to Lights and version 2 targets survive export, reload and re-learning', async () => {
  const { assignDestination, controlDestination } = await compiler.ssrLoadModule('/src/input/controllerPresets.ts');
  const legacy = { ...taught(), version: 1, targets: { [red.id]: 'resolume' } };
  const before = parseControllerPreset(legacy, legacy.id);
  assert.equal(before.version, 2);
  assert.ok(CONTROLS.every(({ id }) => controlDestination(before, id) === 'lights'));

  let routed = assignDestination(before, red.id, 'resolume');
  routed = assignDestination(routed, beam.id, 'both');
  const roundTrip = parseControllerPreset(JSON.parse(serializeControllerPreset(routed)), routed.id);
  assert.deepEqual(roundTrip, routed);
  const storage = { getItem: () => JSON.stringify({ presets: [legacy, { ...roundTrip, id: 'preset-routed' }], activeId: 'preset-routed' }) };
  assert.deepEqual(loadControllerStore(storage).presets, [before, { ...routed, id: 'preset-routed' }]);

  const remapped = assignBinding(clearBinding(roundTrip, red.id), red.id, { kind: 'control', number: 45, channel: 2 });
  const decode = compilePreset(remapped);
  assert.equal(decode([0x99, 60, 127]), null);
  assert.deepEqual(decode([0xb2, 45, 32]), {
    id: red.id, destination: 'resolume', kind: 'note', key: 0x800 | (2 << 7) | 45, pressed: true, action: red.action,
  });
  assert.equal(decode([0xb3, 21, 80]).destination, 'both');
  for (const id of [BLACKOUT_CONTROL_ID, 'do:clear', 'fader:masterDimmer']) {
    assert.equal(assignDestination(routed, id, 'resolume'), routed);
    assert.equal(controlDestination(parseControllerPreset({ ...routed, targets: { [id]: 'resolume' } }, routed.id), id), 'lights');
  }
  assert.throws(() => parseControllerPreset({ ...routed, targets: { [red.id]: 'other' } }, routed.id), /target for .* is invalid/);
  assert.throws(() => parseControllerPreset({ ...routed, targets: { 'pad:99': 'both' } }, routed.id), /not a control on this desk/);
});

test('Resolume has one fixed channel 1 address per routable desk control', async () => {
  const { isVideoPageControl, resolumeMidiMessage } = await compiler.ssrLoadModule('/src/input/resolumeMidi.ts');
  const { isLightsOnly } = await compiler.ssrLoadModule('/src/input/controllerPresets.ts');
  const addresses = CONTROLS.filter(({ id }) => !isLightsOnly(id)).map(({ id }) => {
    const address = resolumeMidiMessage(id, 1);
    assert.ok(address, id);
    return address;
  });
  assert.equal(addresses.length, CONTROLS.length - 3);
  assert.equal(new Set(addresses.map(([status, number]) => `${status}:${number}`)).size, addresses.length);
  assert.ok(addresses.every(([status, number, value]) => (status === 0x90 || status === 0xb0) && number <= 127 && value === 127));
  assert.equal(CONTROLS.filter(({ id }) => isVideoPageControl(id)).length, 53);
  const fixed = [
    ['pad:0', [0x90, 0, 127]], ['pad:39', [0x90, 39, 127]], ['scene:4', [0x90, 44, 127]],
    ['stop:beamIntensity', [0x90, 46, 127]], ['flash:beamIntensity', [0x90, 54, 127]],
    ['do:firstCue', [0x90, 118, 127]], ['fader:beamIntensity', [0xb0, 0, 127]],
    ['fader:beamZoom', [0xb0, 7, 127]], ['knob:beamSpread', [0xb0, 9, 127]], ['knob:tempoFine', [0xb0, 27, 127]],
  ];
  for (const [id, message] of fixed) assert.deepEqual(resolumeMidiMessage(id, 1), message, id);
  for (const id of [BLACKOUT_CONTROL_ID, 'do:clear', 'fader:masterDimmer']) {
    assert.equal(resolumeMidiMessage(id, 1), null);
    assert.equal(isVideoPageControl(id), false);
  }
});
