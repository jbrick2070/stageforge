import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const { createShowControlService } = require('../desktop/show-control-service.cjs');
const { isValidIpv4, isReservedOrBroadcastIpv4 } = require('../desktop/dmx-packets.cjs');

const compiler = await createServer({
  configFile: false,
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());
const midi = await compiler.ssrLoadModule('/src/showControl/midiShowControl.ts');
const { isValidUnicastIpv4, isCanonicalIpv4 } = await compiler.ssrLoadModule('/src/showControl/ipv4.ts');

function withMockMidi(t, ids) {
  const ports = new Map(ids.map((id) => [id, Object.assign(new EventTarget(), { id })]));
  const old = Object.getOwnPropertyDescriptor(navigator, 'requestMIDIAccess');
  const access = { inputs: ports, outputs: new Map(), onstatechange: null };
  navigator.requestMIDIAccess = async () => access;
  const received = [];
  const client = new midi.MidiShowControlClient((msg) => received.push(msg), () => {});
  t.after(() => {
    client.dispose();
    if (old) Object.defineProperty(navigator, 'requestMIDIAccess', old);
    else delete navigator.requestMIDIAccess;
  });
  const send = (id, data) => ports.get(id).dispatchEvent(Object.assign(new Event('midimessage'), { data }));
  return { client, ports, access, received, send };
}
const ALL = { mtcEnabled: true, mscEnabled: false, inputId: 'all', outputId: '', deviceId: 127 };

test('M1: split frames from two inputs never merge, and a complete frame decodes with the normal correction', async (t) => {
  const { client, received, send } = withMockMidi(t, ['a', 'b']);
  await client.connect();
  client.configure(ALL);
  const early = midi.encodeMtcQuarterFrames(12000, 30);
  const late = midi.encodeMtcQuarterFrames(3600000, 30);
  for (let i = 0; i < 8; i++) send(i < 4 ? 'a' : 'b', (i < 4 ? early : late)[i]);
  assert.deepEqual(received, []);
  const reference = new midi.MtcDecoder();
  let expected = null;
  for (const data of early) expected = reference.feedQuarterFrame(data[1], 0) ?? expected;
  for (const data of early) send('a', data);
  assert.equal(received.length, 1);
  assert.equal(received[0].ms, expected.ms);
});

test('M1: chase stays locked to one source until it drops out, then another complete source may take over', async (t) => {
  const { client, received, send } = withMockMidi(t, ['a', 'b']);
  const realNow = Date.now;
  let clock = 1_000_000;
  Date.now = () => clock;
  t.after(() => { Date.now = realNow; });
  await client.connect();
  client.configure(ALL);
  const frames = (ms) => midi.encodeMtcQuarterFrames(ms, 30);
  const play = (id, ms) => { for (const data of frames(ms)) { send(id, data); clock += 5; } };
  play('a', 12000);
  assert.ok(received.length > 0);
  play('b', 3600000);
  assert.ok(received.every((ev) => ev.ms < 100_000), 'second source ignored while the first is live');
  play('a', 12100);
  assert.ok(received.every((ev) => ev.ms < 100_000));
  const before = received.length;
  clock += midi.MTC_LOCK_DROPOUT_MS + 100;
  play('b', 3600000);
  assert.ok(received.length > before, 'second source adopted after dropout');
  assert.ok(received.at(-1).ms > 3_000_000);
});

test('M1: disconnect, reassignment and transport reset clear partial frames and the lock', async (t) => {
  const { client, received, send, access } = withMockMidi(t, ['a', 'b']);
  await client.connect();
  client.configure(ALL);
  const early = midi.encodeMtcQuarterFrames(12000, 30);
  // Partial from a, then a is unplugged and replugged: the stale half must not combine with a fresh half.
  for (let i = 0; i < 4; i++) send('a', early[i]);
  const a = access.inputs.get('a');
  access.inputs.delete('a');
  access.onstatechange();
  access.inputs.set('a', a);
  access.onstatechange();
  for (let i = 4; i < 8; i++) send('a', early[i]);
  assert.deepEqual(received, []);
  // Reassigning to port b clears a's lock and partials.
  for (const data of early) send('a', data);
  assert.equal(received.length, 1);
  client.configure({ ...ALL, inputId: 'b' });
  send('a', early[0]);
  for (const data of early) send('b', data);
  assert.equal(received.length, 2);
  // Transport reset drops the lock: after it, a late source may lock immediately.
  client.configure(ALL);
  client.resetTimecode();
  for (const data of midi.encodeMtcQuarterFrames(3600000, 30)) send('a', data);
  assert.equal(received.length, 3);
});

function makeService({ onEvent = () => {}, releases }) {
  const handlers = [];
  const svc = createShowControlService({
    artnetRx: { acquire: async (_op, handler) => { handlers.push(handler); return { port: 6454, release: async () => { releases.count++; } }; } },
    dgramModule: { createSocket() {
      const sock = new EventEmitter();
      sock.bind = () => queueMicrotask(() => sock.emit('listening'));
      sock.address = () => ({ port: 8000 });
      sock.close = (cb) => queueMicrotask(cb);
      return sock;
    } },
    onEvent, onStatus() {},
  });
  return { svc, handlers };
}
const tcPacket = () => require('../desktop/osc-packets.cjs').encodeArtNetTimecode(require('../desktop/osc-packets.cjs').msToSmpte(5000, 30));

test('M2: an owner stop is honored when another field is invalid, once, and late events are suppressed', async (t) => {
  const releases = { count: 0 };
  const events = [];
  const { svc, handlers } = makeService({ releases, onEvent: (ev) => events.push(ev) });
  t.after(() => svc.shutdown());
  await svc.configure({ artnetTcRxEnabled: true, oscTxEnabled: true }, 42);
  assert.equal(svc.getStatus().artnetTcRxListening, true);
  // Another window cannot stop the owner's receiver.
  await assert.rejects(svc.configure({ artnetTcRxEnabled: false, oscTxEnabled: true, oscTxHost: '127.000.000.002' }, 99));
  assert.equal(svc.getStatus().artnetTcRxListening, true);
  assert.equal(releases.count, 0);
  await assert.rejects(svc.configure({ artnetTcRxEnabled: false, oscTxEnabled: true, oscTxHost: '127.000.000.002' }, 42), /Invalid OSC feedback host/);
  assert.deepEqual({ listening: svc.getStatus().artnetTcRxListening, releases: releases.count }, { listening: false, releases: 1 });
  handlers[0](tcPacket(), { address: '10.0.0.9' });
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(events.filter((ev) => ev.kind === 'timecode'), []);
  await svc.shutdown();
  assert.equal(releases.count, 1);
});

test('M2: a live Art-Net event is delivered while listening', async (t) => {
  const releases = { count: 0 };
  const events = [];
  const { svc, handlers } = makeService({ releases, onEvent: (ev) => events.push(ev) });
  t.after(() => svc.shutdown());
  await svc.configure({ artnetTcRxEnabled: true }, 7);
  handlers[0](tcPacket(), { address: '10.0.0.9' });
  assert.equal(events.filter((ev) => ev.kind === 'timecode').length, 1);
});

test('M2: renderer and desktop share the canonical IPv4 rule', () => {
  const samples = ['127.0.0.1', '127.000.000.002', '010.0.0.1', '1.2.3', '1.2.3.4.5', '256.1.1.1', '0.0.0.0', '224.0.0.1',
    '239.255.255.250', '255.255.255.255', '192.168.1.255', '01.2.3.4', '1.2.3.04', ' 1.2.3.4', '', 'abc', '10.0.0.1'];
  for (const ip of samples) {
    assert.equal(isCanonicalIpv4(ip), isValidIpv4(ip), `canonical ${JSON.stringify(ip)}`);
    assert.equal(isValidUnicastIpv4(ip), isValidIpv4(ip) && !isReservedOrBroadcastIpv4(ip), `unicast ${JSON.stringify(ip)}`);
  }
});
