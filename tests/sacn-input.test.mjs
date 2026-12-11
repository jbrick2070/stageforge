import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { sacnData } from './support/sacn-packet.mjs';

const require = createRequire(import.meta.url);
const { decodeSacnPacket } = require('../desktop/dmx-packets.cjs');
const { createArtNetInput, validateInputConfig } = require('../desktop/artnet-input.cjs');
const { acquireSacnInput, createSacnUniverse } = require('../desktop/sacn-input.cjs');
const { createOutputInterlock } = require('../desktop/output-interlock.cjs');
const { createQuitDrain } = require('../desktop/quit-drain.cjs');
const { createViewerIpcHandler, createViewerModeTracker } = require('../desktop/viewer-ipc.cjs');

const loopback = '127.0.0.1';
const config = { protocol: 'sacn', binding: 'loopback', address: loopback, mappings: [
  { portAddress: 3, universe: 3 }, { portAddress: 63999, universe: 1 },
] };
const authority = { revision: 'rehearsal', generation: 1 };
const start = { type: 'start', authority, config };
const terminate = { options: 0x40, slots: [] };

function editor(id = 1, query = '') {
  const reports = [];
  const frame = { url: `stageforge://app/${query}` };
  const sender = { id, mainFrame: frame, getURL: () => frame.url, isDestroyed: () => false,
    send: (channel, message) => reports.push([channel, message]) };
  return { sender, senderFrame: frame, reports };
}

function pendingSacn(interlock, tracker = createViewerModeTracker()) {
  const sockets = [];
  const dgramModule = {
    createSocket() {
      const socket = new EventEmitter();
      socket.bind = (_options, listening) => { socket.finishBind = listening; };
      socket.address = () => ({ port: 12345 });
      socket.close = closed => { socket.finishClose = closed; };
      sockets.push(socket);
      return socket;
    },
  };
  const service = createArtNetInput({
    interlock, isRestricted: tracker.isViewerWindow, listInterfaces: () => [],
    acquireSacn: (onPacket, opts) => acquireSacnInput(onPacket, { ...opts, dgramModule }),
  });
  return { service, sockets, tracker };
}

const turn = () => new Promise(resolve => setImmediate(resolve));

test('E1.31 golden packet decoder accepts 0 and 512 slots and rejects invalid envelope, priority and universe', () => {
  for (const [slots, priority, universe] of [[[], 0, 1], [[255], 200, 63999], [Array(512).fill(64), 100, 3]]) {
    const raw = sacnData({ universe, priority, slots, options: slots.length ? 0 : 0x40 });
    assert.equal(raw.length, 126 + slots.length);
    const decoded = decodeSacnPacket(raw);
    assert.deepEqual([...decoded.slots], slots);
    assert.equal(decoded.priority, priority);
    assert.equal(decoded.universe, universe);
    assert.equal(decoded.cid[0], 0x34);
    assert.equal(decoded.options, slots.length ? 0 : 0x40);
  }
  for (const raw of [sacnData({ priority: 201 }), sacnData({ universe: 0 }), sacnData({ universe: 64000 }),
    sacnData({ slots: Array(513).fill(0) }), sacnData().subarray(0, 125),
    sacnData().subarray(0, 127), Buffer.concat([sacnData(), Buffer.alloc(1)])]) {
    assert.equal(decodeSacnPacket(raw), null);
  }
  for (const offset of [16, 20, 38, 42, 115, 117, 118, 120, 122, 124]) {
    const raw = sacnData();
    raw[offset] ^= 1;
    assert.equal(decodeSacnPacket(raw), null, `offset ${offset}`);
  }
});

test('sACN arbitration keys by CID, merges equal priorities, and falls back on termination or independent expiry', () => {
  const universe = createSacnUniverse();
  const data = new Uint8Array(512);
  const times = new Float64Array(512);
  const receive = (packet, now) => universe.receive(decodeSacnPacket(sacnData(packet)), now);
  const result = () => [universe.render(data, times), [...data.subarray(0, 3)]];
  assert.equal(receive({ slots: [10, 200, 5] }, 0), 'changed');
  receive({ cid: 2, priority: 90, slots: [255, 255] }, 100);
  assert.deepEqual(result(), [{ priority: 100, preview: false, winners: 1, sources: 2, lastAt: 0 }, [10, 200, 5]]);
  receive({ cid: 2, priority: 100, sequence: 2, options: 0x80, slots: [220, 1] }, 200);
  assert.deepEqual(result(), [{ priority: 100, preview: true, winners: 2, sources: 2, lastAt: 200 }, [220, 200, 5]]);
  assert.deepEqual([...times.slice(0, 4)], [200, 0, 0, -1]);
  receive({ cid: 2, sequence: 3, options: 0x80, slots: [220, 200] }, 201);
  assert.deepEqual(result()[1], [220, 200, 5]);
  assert.deepEqual([...times.slice(0, 3)], [201, 201, 0]);
  receive({ cid: 3, priority: 101, slots: [40] }, 300);
  assert.deepEqual(result()[1], [40, 0, 0]);
  assert.equal(receive({ cid: 3, priority: 101, ...terminate, sequence: 2 }, 400), 'changed');
  assert.deepEqual(result()[1], [220, 200, 5]);
  assert.equal(universe.expire(2499), false);
  assert.equal(universe.expire(2500), true);
  assert.deepEqual(result(), [{ priority: 100, preview: true, winners: 1, sources: 1, lastAt: 201 }, [220, 200, 0]]);
  assert.equal(universe.expire(2700), false);
  assert.equal(universe.expire(2701), true);
  assert.deepEqual(result()[1], [0, 0, 0]);
  assert.equal(receive({ cid: 2 }, 2702), 'changed');
  universe.clear();
  assert.deepEqual(result(), [{ priority: null, preview: false, winners: 0, sources: 0, lastAt: null }, [0, 0, 0]]);
});

test('sACN sequence window, unsupported packet classes and capped admission preserve the winning data', () => {
  const universe = createSacnUniverse();
  const data = new Uint8Array(512);
  const times = new Float64Array(512);
  const receive = (packet, now = 0) => universe.receive(decodeSacnPacket(sacnData(packet)), now);
  for (const sequence of [255, 0]) assert.equal(receive({ sequence }), 'changed');
  for (const sequence of [0, 255, 237]) assert.equal(receive({ sequence, ...terminate }), 'sequence');
  assert.equal(receive({ sequence: 236 }), 'changed');
  assert.equal(receive({ sequence: 237, sync: 1 }), 'sync');
  assert.equal(receive({ sequence: 237, options: 0x20 }), 'sync');
  assert.equal(receive({ sequence: 237, startCode: 0xdd }), 'perAddressPriority');
  assert.equal(receive({ sequence: 237, startCode: 0x91 }), 'startCode');
  for (let cid = 2; cid <= 4; cid++) receive({ cid, slots: [25 * cid] }, cid);
  assert.equal(receive({ cid: 5, slots: [255] }), 'capacity');
  assert.deepEqual(universe.render(data, times), { priority: 100, preview: false, winners: 4, sources: 4, lastAt: 4 });
  assert.equal(data[0], 127);
  assert.equal(receive({ cid: 5, priority: 101, slots: [10] }, 5), 'changed');
  assert.equal(receive({ cid: 5, priority: 101, ...terminate, sequence: 2 }, 6), 'changed');
  assert.deepEqual(universe.render(data, times), { priority: 100, preview: false, winners: 3, sources: 3, lastAt: 4 });
  assert.equal(data[0], 100);
});

test('sACN desktop reuses one preview lease, rejects mixed settings, and drains pending Stop before restart', async () => {
  assert.deepEqual(validateInputConfig(config, []), config);
  const lock = createOutputInterlock();
  const page = editor();
  const arrivals = [];
  let close;
  const blockedClose = new Promise(resolve => { close = resolve; });
  const service = createArtNetInput({
    interlock: lock, listInterfaces: () => [], sacnPort: 0,
    acquireSacn(onPacket, options) {
      arrivals.push({ onPacket, ...options });
      return Promise.resolve({ port: 12345, release: () => blockedClose });
    },
  });
  await assert.rejects(service.onControl(editor(2, '?view=1'), start), /authorized/);
  for (const candidate of [
    { ...config, binding: 'all' },
    { ...config, address: '0.0.0.0' },
    { ...config, mappings: [config.mappings[0], config.mappings[0]] },
    { ...config, mappings: [{ ...config.mappings[0], sender: loopback }] },
  ]) await assert.rejects(service.onControl(page, { ...start, config: candidate }), /sACN/);
  assert.equal(arrivals.length, 0);
  assert.equal(lock.canEnableBridge(), null);
  const ready = service.onControl(page, start);
  assert.match(lock.canEnableBridge(), /Stop sACN input/);
  assert.match(lock.canClaimOutput(), /Stop sACN input/);
  assert.throws(() => lock.reserveDiscovery(2), /Stop sACN input/);
  const stopped = service.stopForWindow(1);
  await assert.rejects(ready, /cancelled/);
  assert.equal(arrivals[0].address, loopback);
  await assert.rejects(service.onControl(editor(2), start), /busy/);
  assert.match(lock.canClaimOutput(), /Stop sACN input/);
  close();
  await stopped;
  arrivals[0].onPacket(sacnData());
  assert.equal(service.active, false);
  assert.equal(lock.canClaimOutput(), null);
  await service.onControl(page, { ...start, authority: { ...authority, generation: 2 } });
  await service.stopForWindow(1);
});

test('sACN authorization loss after a successful bind reports cancellation and drains the socket', async () => {
  const lock = createOutputInterlock();
  const { service, sockets, tracker } = pendingSacn(lock);
  const page = editor();
  const cancelled = assert.rejects(service.onControl(page, start), /sACN input startup was cancelled/);
  tracker.setViewerWindow(page.sender.id, true);
  sockets[0].finishBind();
  await turn();
  assert.match(lock.canClaimOutput(), /Stop sACN input/);
  sockets[0].finishClose();
  await cancelled;
  assert.equal(lock.canClaimOutput(), null);
  assert.deepEqual(sockets[0].eventNames(), []);
  assert.deepEqual(page.reports.map(([, report]) => report.phase), ['starting']);
});

test('sACN Pitch Viewer entry waits for a pending bind and close before another editor may listen', async () => {
  const lock = createOutputInterlock();
  const { service, sockets, tracker } = pendingSacn(lock);
  const page = editor();
  const next = editor(2);
  const enterViewer = createViewerIpcHandler({ tracker, onEnterViewer: service.stopForWindow });
  const cancelled = assert.rejects(service.onControl(page, start), /cancelled/);
  const viewerReady = enterViewer(page, true);
  assert.equal(tracker.isViewerWindow(page.sender.id), true);
  await assert.rejects(service.onControl(page, start), /authorized/);
  sockets[0].finishBind();
  await cancelled;
  sockets[0].emit('message', sacnData());
  await assert.rejects(service.onControl(next, start), /busy/);
  assert.deepEqual(page.reports.map(([, report]) => report.phase), ['starting']);
  sockets[0].finishClose();
  assert.deepEqual(await viewerReady, { viewer: true });
  assert.deepEqual(sockets[0].eventNames(), []);
  const restarted = service.onControl(next, start);
  sockets[1].finishBind();
  assert.equal((await restarted).phase, 'listening');
  const stopped = service.stopForWindow();
  await turn();
  sockets[1].finishClose();
  await stopped;
});

test('sACN before-quit waits for pending bind and cleanup, and closes admissions', async () => {
  const lock = createOutputInterlock();
  const { service, sockets } = pendingSacn(lock);
  const cancelled = assert.rejects(service.onControl(editor(), start), /cancelled/);
  let quits = 0;
  let prevented = 0;
  const onQuit = createQuitDrain({
    closeAdmissions: () => lock.closeAdmissions(),
    hasWork: () => service.active,
    drain: () => service.stopForWindow(),
    quit: () => { quits++; },
  });
  const event = { preventDefault: () => { prevented++; } };
  onQuit(event);
  onQuit(event);
  await turn();
  await assert.rejects(service.onControl(editor(2), start), /closing/);
  sockets[0].finishBind();
  await cancelled;
  assert.equal(quits, 0);
  assert.equal(service.active, true);
  sockets[0].finishClose();
  await turn();
  onQuit(event);
  assert.deepEqual([prevented, quits], [2, 1]);
  assert.equal(service.active, false);
  assert.deepEqual(sockets[0].eventNames(), []);
});

test('sACN receive socket on loopback coalesces universes, ignores invalid input and drains cleanly', async () => {
  const page = editor();
  const lock = createOutputInterlock();
  const sockets = [];
  let rejectBind = true;
  const dgramModule = {
    createSocket(type) {
      assert.equal(type, 'udp4');
      const socket = new EventEmitter();
      socket.bind = (tuple, onListening) => {
        assert.deepEqual(tuple, { port: 0, address: loopback, exclusive: true });
        queueMicrotask(() => {
          if (rejectBind) socket.emit('error', new Error('Bind refused'));
          else onListening();
        });
      };
      socket.address = () => ({ port: 12345 });
      socket.close = (closed) => queueMicrotask(closed);
      sockets.push(socket);
      return socket;
    },
  };
  let tick, clock = 0;
  const service = createArtNetInput({
    interlock: lock, listInterfaces: () => [], sacnPort: 0, now: () => clock,
    acquireSacn: (onPacket, opts) => acquireSacnInput(onPacket, { ...opts, dgramModule }),
    schedule(fn) { tick = fn; return 1; }, unschedule() { tick = null; },
  });
  await assert.rejects(service.onControl(page, { ...start, authority: { ...authority, generation: 0 } }), /receive socket/);
  assert.equal(sockets.shift().eventNames().length, 0);
  assert.equal(lock.canClaimOutput(), null);
  rejectBind = false;
  const { port } = await service.onControl(page, start);
  assert.equal(port, 12345);
  const batches = () => page.reports.filter(([channel]) => channel.endsWith('-batch')).map(([, batch]) => batch);
  sockets[0].emit('message', sacnData({ slots: [5, 120] }));
  clock = 10;
  for (const raw of [sacnData({ cid: 2, slots: [170, 1], options: 0x80 }),
    sacnData({ universe: 63999, slots: [77] }), sacnData({ priority: 201 }),
    sacnData({ startCode: 0xdd }), sacnData({ sync: 4 }), sacnData({ startCode: 0x91 }), sacnData({ sequence: 1 })]) {
    sockets[0].emit('message', raw);
  }
  tick();
  const received = batches().at(-1);
  assert.deepEqual(received.drops, { invalid: 1, unselected: 0, unmapped: 0, sequence: 1,
    sync: 1, perAddressPriority: 1, startCode: 1, capacity: 0 });
  assert.deepEqual(received.rows.map(row => [...row.data.slice(0, 2)]), [[170, 120], [77, 0]]);
  assert.equal(received.rows[0].sampleAtMs, 10);
  assert.equal(received.rows[0].ageMs, 0);
  assert.deepEqual([...received.rows[0].slotSampleAtMs.slice(0, 2)], [10, 0]);
  assert.equal(received.rows[0].merge.preview, true);
  clock = 2499;
  tick();
  assert.equal(batches().at(-1), received);
  assert.equal(service.onAck(page, { authority, batchId: received.batchId }), true);
  clock = 2500;
  tick();
  const fallback = batches().at(-1);
  assert.equal(fallback.rows[0].state, 'active');
  assert.deepEqual([...fallback.rows[0].data.slice(0, 2)], [170, 1]);
  assert.deepEqual([...received.rows[0].slotSampleAtMs.slice(0, 2)], [10, 0], 'published timestamps do not mutate');
  assert.equal(service.onAck(page, { authority, batchId: fallback.batchId }), true);
  clock = 2510;
  tick();
  const expired = batches().at(-1);
  assert(expired.rows.every(row => row.state === 'stale' && row.data.every(level => level === 0) && row.merge.sources === 0));
  await service.stopForWindow(1);
  assert.equal(sockets[0].eventNames().length, 0);
  assert.equal(tick, null);
  assert.equal(service.active, false);
  assert.equal(lock.canClaimOutput(), null);
  const authority2 = { ...authority, generation: 2 };
  await service.onControl(page, { ...start, authority: authority2 });
  tick();
  const reopened = batches().at(-1);
  assert.deepEqual(reopened.authority, authority2);
  assert(reopened.rows.every(row => row.state === 'awaiting' && row.merge === null && row.data.every(level => level === 0)));
  sockets[1].emit('error', new Error('Socket error'));
  await service.stopForWindow(1);
  assert.equal(sockets[1].eventNames().length, 0);
  assert.equal(page.reports.at(-1)[1].error, 'sACN receive socket failed.');
  assert.equal(lock.canClaimOutput(), null);
});
