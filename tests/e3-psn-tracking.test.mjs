import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { EventEmitter, once } from 'node:events';
import { createRequire } from 'node:module';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom', optimizeDeps: { noDiscovery: true } });
after(() => compiler.close());
const load = name => compiler.ssrLoadModule(`/src/${name}.ts`);
const { decodePsnPacket, encodePsnDataPacket, encodePsnInfoPacket, PSN_MAX_PACKET_BYTES } = await load('tracking/psnProtocol');
const { PsnPreviewController, createPsnCalibration, PSN_AXIS_PRESETS } = await load('tracking/psnPreview');
const { makeShowFile, parseShowFile } = await load('data/showFile');
const { evaluateRigLoads } = await load('data/rigLoads');
const { buildPhysicalUniverses } = await load('dmx/physicalDmx');
const { RIG_TEMPLATES } = await load('data/presets');
const { INITIAL_SHOW_STATE } = await load('data/showSeed');
const require = createRequire(import.meta.url);
const { acquirePsnInput, createPsnInput } = require('../desktop/psn-input.cjs');

const PROP_ID = 'AE306006-92E3-4D3F-9912-61F23908A1F4';
const TRACKER_ID = 7;
const vec = (x, y, z) => ({ x, y, z });
const outputPose = () => ({ position: vec(0, 0, 0), rotationDeg: null });
const data = (timestampUs, frameId, position = vec(1, 2, 3), fields = {}) =>
  encodePsnDataPacket({ timestampUs, frameId, trackers: [{ id: TRACKER_ID, position, ...fields }] });
const decodedData = (...args) => decodePsnPacket(data(...args));

function newPreview(calibration = {}) {
  const preview = new PsnPreviewController();
  preview.setCalibration({ ...createPsnCalibration(), ...calibration });
  preview.bind(PROP_ID, TRACKER_ID, 0);
  preview.start(0);
  return preview;
}

function expectVector(actual, expected, tolerance) {
  for (const axis of ['x', 'y', 'z']) assert.ok(Math.abs(actual[axis] - expected[axis]) <= tolerance,
    `${axis}: ${actual[axis]} differs from ${expected[axis]} by more than ${tolerance}`);
}

test('PSN v2.03 has little-endian datagram headers with the container flag and preserves uint64 timestamps', () => {
  // Wire bytes are independent of the encoder: root, header, list, tracker 7, position (1, 2, -3).
  const wire = Buffer.from('55672880 00000c00 0807060504030201 0203ff01 01001480 07001080 00000c00 0000803f 00000040 000040c0'.replaceAll(' ', ''), 'hex');
  const expected = { kind: 'data', timestampUs: 0x0102030405060708n, versionHigh: 2, versionLow: 3,
    frameId: 255, framePacketCount: 1, trackers: [{ id: 7, position: vec(1, 2, -3) }] };
  const padded = Buffer.concat([Buffer.from([255]), wire, Buffer.from([255])]);
  assert.deepEqual(decodePsnPacket(padded.subarray(1, -1)), expected);
  assert.deepEqual(Buffer.from(encodePsnDataPacket(expected)), wire);
  // VYV's C++ encoder uses sizeof(packet_header), which may include four bytes of padding.
  const alignedHeader = Buffer.concat([wire.subarray(0, 20), Buffer.alloc(4), wire.subarray(20)]);
  alignedHeader.writeUInt16LE(0x8000 | (alignedHeader.length - 4), 2);
  alignedHeader.writeUInt16LE(16, 6);
  assert.deepEqual(decodePsnPacket(alignedHeader), expected);
});

test('INFO and DATA round trip UTF-8 names, multiple tracker rows, all optional fields and split-frame count', () => {
  const header = { timestampUs: 18_446_744_073_709_551_615n, frameId: 11, framePacketCount: 2 };
  const info = { ...header, systemName: 'Scène 🎭', trackers: [{ id: 0, name: 'Plateau' }, { id: 65535, name: '測点' }] };
  assert.deepEqual(decodePsnPacket(encodePsnInfoPacket(info)), { ...info, kind: 'info', versionHigh: 2, versionLow: 3 });
  const fields = { ...header, trackers: [
    { id: 0, position: vec(1, 2, 3), speed: vec(-2, -1, 0), orientation: vec(0.125, -0.25, 0.5), validity: 0.75,
      acceleration: vec(4, 5, 6), targetPosition: vec(7, 8, 9), timestampUs: header.timestampUs - 99n },
    { id: 65535, position: vec(10, 20, 30), validity: 0 },
  ] };
  assert.deepEqual(decodePsnPacket(encodePsnDataPacket(fields)), { ...fields, kind: 'data', versionHigh: 2, versionLow: 3 });
  for (const versionLow of [0, 1, 2]) {
    assert.equal(decodePsnPacket(encodePsnDataPacket({ ...fields, versionLow })).versionLow, versionLow);
  }
  const preview = newPreview();
  preview.receive(decodePsnPacket(encodePsnInfoPacket(info)), 1);
  preview.receive(decodePsnPacket(encodePsnDataPacket({ ...header, trackers: [{ id: 0, position: vec(0, 0, 0) }] })), 2);
  preview.receive(decodePsnPacket(encodePsnDataPacket({ ...header, trackers: [{ id: 7, position: vec(1, 2, 3) }] })), 3);
  assert.deepEqual(preview.diagnostics(3).trackers, [{ id: 0, name: 'Plateau' }, { id: 7 }, { id: 65535, name: '測点' }]);
  assert.equal(preview.diagnostics(3).accepted, 1);
});

function withUnknownChunk(packet, depth) {
  let unknown = new Uint8Array([0x34, 0x12, 0, 0]);
  for (let level = 0; level < depth; level++) {
    const next = new Uint8Array(4 + unknown.length);
    new DataView(next.buffer).setUint16(2, 0x8000 | unknown.length, true);
    next.set(unknown, 4);
    unknown = next;
  }
  new DataView(unknown.buffer).setUint16(0, 0x1234, true);
  const bytes = Buffer.concat([packet, unknown]);
  bytes.writeUInt16LE(0x8000 | (bytes.length - 4), 2);
  return bytes;
}

test('decoder discards malformed input without admitting partial tracker discovery or motion', () => {
  const valid = data(1000n, 2);
  const corrupt = (at, value) => { const bytes = valid.slice(); bytes[at] = value; return bytes; };
  const badFloat = value => { const bytes = valid.slice(); new DataView(bytes.buffer).setFloat32(32, value, true); return bytes; };
  const badName = encodePsnInfoPacket({ timestampUs: 2000n, frameId: 1, trackers: [{ id: 3, name: 'A' }] });
  badName[badName.length - 1] = 0xff;
  assert.deepEqual(decodePsnPacket(withUnknownChunk(valid, 1)), decodePsnPacket(valid));
  const inputs = [null, new Uint8Array(PSN_MAX_PACKET_BYTES + 1), ...Array.from(valid, (_, index) => valid.subarray(0, index)),
    corrupt(0, 0), corrupt(3, 0), corrupt(6, 11), corrupt(16, 1), corrupt(17, 4), corrupt(19, 0),
    corrupt(22, 0xff), corrupt(26, 0xff), corrupt(30, 0xff), badFloat(NaN), badFloat(Infinity), badFloat(-Infinity),
    badName, withUnknownChunk(valid, 9)];
  const preview = newPreview();
  for (const input of inputs) {
    const packet = decodePsnPacket(input);
    assert.equal(packet, null);
    if (packet) preview.receive(packet, 1);
  }
  assert.equal(preview.diagnostics(2).accepted, 0);
  assert.deepEqual(preview.diagnostics(2).trackers, []);
  assert.equal(preview.samplePropPose(PROP_ID, 2, outputPose()), false);
});

test('marker calibration replays three known stage positions and orientations in every unit', () => {
  const path = [vec(1.1, -0.25, 2.5), vec(2.5, 0.75, 0.5), vec(-0.5, 0.9, -2)];
  const rotations = [vec(10, 15, -5), vec(12, 20, 1), vec(-16, 40, 23)];
  const origin = vec(4, -2, 7);
  const offset = { rx: 1, ry: 2, rz: 3 };
  for (const [units, scale] of Object.entries({ m: 1, cm: 0.01, mm: 0.001, ft: 0.3048, in: 0.0254 })) {
    for (const [preset, axisMap] of Object.entries({ ...PSN_AXIS_PRESETS, custom: { x: '-z', y: 'y', z: 'x' } })) {
      for (const orientationMode of ['euler-deg', 'euler-rad']) {
        const preview = newPreview({ units, axisMap, orientationMode, orientationOffsetDeg: offset });
        const output = outputPose();
        const inverse = ({ x, y, z }, divisor) => {
          if (preset === 'psn-zup') return vec(x / divisor, -z / divisor, y / divisor);
          if (preset === 'custom') return vec(z / divisor, y / divisor, -x / divisor);
          return vec(x / divisor, y / divisor, z / divisor);
        };
        for (const [index, position] of path.entries()) {
          const { x, y, z } = rotations[index];
          const rotation = inverse(vec(x - offset.rx, y - offset.ry, z - offset.rz), orientationMode === 'euler-rad' ? 180 / Math.PI : 1);
          const raw = inverse(vec(position.x - origin.x, position.y - origin.y, position.z - origin.z), scale);
          const at = 1 + index * 25;
          preview.receive(decodedData(BigInt(at * 1000), index, raw, { orientation: rotation }), at);
          if (index === 0) expectVector(preview.calibrateToStageMarker(position, at).originOffsetM, origin, 0.001);
          assert.equal(preview.samplePropPose(PROP_ID, at, output), true);
          expectVector(output.position, position, 0.001);
          expectVector(output.rotationDeg, rotations[index], 0.05);
        }
        const priorPosition = output.position;
        const priorRotation = output.rotationDeg;
        preview.samplePropPose(PROP_ID, 55, output);
        assert.equal(output.position, priorPosition);
        assert.equal(output.rotationDeg, priorRotation);
      }
    }
  }
});

test('timestamp ordering, uint8 wrap, expiry and tracking loss preserve the last valid pose through Stop', () => {
  const preview = newPreview({ staleTimeoutMs: 20 }); // clamped to 200 ms
  const out = outputPose();
  const authored = { position: vec(3, 0, 10), rotationDeg: vec(0, 15, 0) };
  const visual = now => preview.samplePropPose(PROP_ID, now, out) ? out : authored;
  assert.equal(preview.diagnostics(0).status, 'listening');
  assert.equal(preview.diagnostics(200).status, 'tracking-lost');
  preview.receive(decodedData(1_000_000n, 255), 10);
  preview.receive(decodedData(1_000_000n, 0, vec(4, 5, 6)), 10);
  preview.receive(decodedData(999_000n, 1, vec(100, 200, 300)), 11);
  preview.receive(decodedData(1_000_000n, 255, vec(300, 200, 100)), 12);
  preview.receive(decodedData(1_150_000n, 12, vec(1, 1, 1)), 20, 250); // IPC delay
  preview.receive(decodedData(1_050_000n, 12, vec(1, 1, 1)), 290); // lag relative to packet clock
  preview.receive(decodedData(1_100_000n, 12, vec(22, 23, 24), { validity: 0 }), 300);
  preview.receive({ ...decodedData(1_100_000n, 12), timestampUs: Infinity }, 300);
  assert.deepEqual(visual(209).position, vec(4, 5, 6));
  assert.equal(preview.diagnostics(209).status, 'tracking');
  assert.deepEqual(preview.diagnostics(210), { status: 'tracking-lost', propId: PROP_ID, trackerId: TRACKER_ID,
    trackers: [{ id: TRACKER_ID }], accepted: 2, droppedReordered: 2, droppedExpired: 3, lastTimestampUs: '1000000' });
  assert.deepEqual(visual(400).position, vec(4, 5, 6));
  assert.equal(preview.calibrateToStageMarker(vec(0, 0, 0), 400), null);

  preview.receive(decodedData(1_400_000n, 3, vec(7, 8, 9)), 410);
  assert.equal(preview.diagnostics(410).status, 'tracking');
  assert.deepEqual(visual(410).position, vec(7, 8, 9));
  preview.stop();
  preview.receive(decodedData(1_401_000n, 4), 411);
  assert.equal(preview.diagnostics(411).status, 'off');
  assert.deepEqual(visual(411), authored);
});

test('tracker capture timestamp contributes to packet age and repeats never extend the timeout', () => {
  for (const timebaseMode of ['packet-timestamp', 'local-receive']) {
    const local = timebaseMode === 'local-receive';
    const preview = newPreview({ timebaseMode, staleTimeoutMs: 200 });
    preview.receive(decodedData(10_000_000n, 1, vec(1, 2, 3), { timestampUs: 9_900_000n }), 10);
    preview.receive(decodedData(10_060_000n, 2, vec(20, 30, 40), { timestampUs: 9_900_000n }), 70);
    assert.equal(preview.diagnostics(109).status, 'tracking');
    assert.equal(preview.diagnostics(local ? 210 : 110).status, 'tracking-lost');
    assert.equal(preview.diagnostics(210).droppedReordered, 1);
    preview.receive(decodedData(10_400_000n, 3, vec(4, 5, 6), { timestampUs: 10_100_000n }), 410);
    assert.equal(preview.diagnostics(410).status, local ? 'tracking' : 'tracking-lost');
    assert.equal(preview.diagnostics(410).droppedExpired, local ? 0 : 1);
  }
});

test('visual motion leaves NativeStage, StageForgeShowFile, rig loads and physical DMX bytes identical', () => {
  const rig = structuredClone(RIG_TEMPLATES.arena_mainstage);
  const stage = { format: 'stageforge-native-stage', version: 1, walls: [], screenEvents: [], layout: {
    props: [{ id: PROP_ID, type: 'scenic', x: 2, z: 3, height: 1.2 }],
  } };
  const save = () => makeShowFile(rig, [], INITIAL_SHOW_STATE, null, undefined, undefined, undefined, stage);
  const wire = () => buildPhysicalUniverses(rig, new Uint8Array(512).fill(96), new Uint8Array(512).fill(48),
    () => ({ blackout: false, dimmer: 0.4, blinder: 0.3, smoke: 0.1, r: 0.5, g: 1, b: 0.2 }));
  const before = { stage: structuredClone(stage), rig: structuredClone(rig), show: save(), loads: evaluateRigLoads(rig, stage), wire: wire() };
  const preview = newPreview();
  preview.receive(decodedData(10n, 1, vec(321.25, 123.75, -91.5)), 10);
  const pose = outputPose();
  assert.equal(preview.samplePropPose(PROP_ID, 10, pose), true);
  assert.deepEqual(pose.position, vec(321.25, 123.75, -91.5));
  assert.deepEqual(stage, before.stage);
  assert.deepEqual(rig, before.rig);
  assert.deepEqual(save(), before.show);
  assert.deepEqual(parseShowFile(JSON.stringify(save())).stage, before.stage);
  assert.deepEqual(evaluateRigLoads(rig, stage), before.loads);
  assert.deepEqual(wire(), before.wire);
});

test('PSN v2.03 INFO and DATA traverse a real loopback UDP socket and release its port', async () => {
  const address = '127.0.0.1';
  const sender = dgram.createSocket('udp4');
  const events = new EventEmitter();
  const received = [];
  const onError = error => events.emit('error', error);
  const receiver = await acquirePsnInput(bytes => {
    received.push(decodePsnPacket(bytes));
    if (received.length === 2) events.emit('packets');
  }, { address, port: 0, multicast: false, onError });
  try {
    const packets = once(events, 'packets', { signal: AbortSignal.timeout(3000) });
    for (const bytes of [encodePsnInfoPacket({ timestampUs: 10n, frameId: 1, trackers: [{ id: 7, name: 'Flying arch' }] }),
      data(1000n, 2, vec(1, 2, 3))]) {
      await new Promise((resolve, reject) => sender.send(bytes, receiver.port, address, error => error ? reject(error) : resolve()));
    }
    await packets;
    assert.equal(received.find(packet => packet.kind === 'info').trackers[0].name, 'Flying arch');
    assert.deepEqual(received.find(packet => packet.kind === 'data').trackers[0].position, vec(1, 2, 3));
    await receiver.release();
    const reused = await acquirePsnInput(() => {}, { address, port: receiver.port, multicast: false, onError });
    await reused.release();
  } finally {
    await receiver.release();
    await new Promise(resolve => sender.close(resolve));
  }
});

test('PSN owner generations cancel pending binds and keep stalled IPC bounded', async () => {
  function editor(id, url = 'stageforge://app/') {
    const messages = [];
    const frame = { url };
    return { messages, senderFrame: frame, sender: { id, mainFrame: frame, isDestroyed: () => false,
      getURL: () => url, send: (channel, payload) => messages.push({ channel, payload }) } };
  }
  const owner = editor(1);
  const other = editor(2);
  const viewer = editor(3, 'stageforge://app/?view');
  const config = { address: '127.0.0.1', port: 0, multicast: false };
  const start = authority => ({ type: 'start', config, authority });
  const oldAuthority = { revision: 'older', generation: 1 };
  const document = { revision: 'current', generation: 2 };
  const authority = { ...document, generation: 3 };
  const acquisitions = [];
  let tick;
  const input = createPsnInput({
    decodePacket: decodePsnPacket, maxPacketBytes: PSN_MAX_PACKET_BYTES, listInterfaces: () => [], now: () => 50,
    schedule: callback => { tick = callback; return 1; }, unschedule: () => { tick = undefined; },
    acquire(receive) {
      const bound = Promise.withResolvers();
      const closed = Promise.withResolvers();
      const acquisition = { receive, bound, closed, releaseCount: 0, listen: () => bound.resolve({
        port: 56566, release() { acquisition.releaseCount++; return closed.promise; },
      }) };
      acquisitions.push(acquisition);
      return bound.promise;
    },
  });
  await assert.rejects(input.onControl(viewer, start(oldAuthority)), /authorized desktop editor/);
  assert.equal(acquisitions.length, 0);
  const first = input.onControl(owner, start(oldAuthority));
  await Promise.resolve();
  const [pending] = acquisitions;
  const changed = input.onControl(owner, { type: 'document', authority: document });
  pending.listen();
  await assert.rejects(first, /cancelled/);
  assert.equal(pending.releaseCount, 1);
  assert.equal(input.active, true);
  await assert.rejects(input.onControl(other, start(authority)), /busy/);
  assert.equal(acquisitions.length, 1);
  pending.closed.resolve();
  await changed;
  assert.equal(input.active, false);
  await assert.rejects(input.onControl(owner, start(oldAuthority)), /stale/i);

  const second = input.onControl(owner, start(authority));
  await Promise.resolve();
  const active = acquisitions[1];
  active.listen();
  assert.equal((await second).port, 56566);
  pending.receive(data(0n, 0));
  active.receive(data(1n, 1));
  tick();
  const batches = () => owner.messages.filter(message => message.channel === 'stageforge:psn-input-batch').map(message => message.payload);
  assert.equal(batches()[0].packets.length, 1);
  for (let index = 0; index < 40; index++) active.receive(data(BigInt(index + 2), index + 2));
  tick();
  assert.equal(batches().length, 1);
  assert.equal(input.onAck(other, { authority, batchId: 1 }), false);
  assert.equal(input.onAck(owner, { authority: oldAuthority, batchId: 1 }), false);
  assert.equal(input.onAck(owner, { authority, batchId: 1 }), true);
  tick();
  const latest = batches()[1];
  assert.equal(latest.packets.length, 32);
  assert.equal(latest.droppedCapacity, 8);
  assert.equal(decodePsnPacket(latest.packets[0].data).frameId, 10);
  assert.equal(decodePsnPacket(latest.packets.at(-1).data).frameId, 41);
  const stopped = input.onControl(owner, { type: 'stop', authority });
  active.closed.resolve();
  await stopped;
  assert.equal(active.releaseCount, 1);
  assert.equal(tick, undefined);
  assert.equal(input.active, false);
});
