import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';
import { ArrayBufferTarget, Muxer, StreamTarget } from '../src/capture/vendor/mp4Muxer.mjs';

let vite;
let aac;
before(async () => {
  vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  aac = await vite.ssrLoadModule('/src/capture/aacPresentation.ts');
});
after(() => vite?.close());

test('AAC measurement rejects missing onset, delay drift and ambiguous audio', () => {
  let state = 0x83431c05;
  const source = Float32Array.from({ length: 16_384 }, () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 2147483648 - 1;
  });
  for (const offset of [aac.AAC_LEAD_SAMPLES, aac.AAC_LEAD_SAMPLES + 2112]) {
    const decoded = new Float32Array(source.length + offset + 64);
    decoded.set(source, offset);
    assert.equal(aac.measureAacOffset(source, decoded), offset);
    decoded.fill(0, offset, offset + 384);
    assert.equal(aac.measureAacOffset(source, decoded), null);
    decoded.set(source, offset);
    decoded.set(source.subarray(8192), offset + 8193);
    assert.equal(aac.measureAacOffset(source, decoded), null);
  }
  const repeated = Float32Array.from({ length: 16_384 }, (_, index) => index % 2 ? 1 : -1);
  const periodic = Float32Array.from({ length: 30_000 }, (_, index) => index % 2 ? 1 : -1);
  assert.equal(aac.measureAacOffset(repeated, periodic), null);
});

test('AAC calibration closes the encoder on cancellation and timeout and does not cache failures', async (t) => {
  const globals = new Map(['AudioEncoder', 'AudioData', 'OfflineAudioContext'].map(name =>
    [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const encoders = [];
  const frames = [];
  let stall = false;
  class Encoder {
    state = 'unconfigured';
    constructor() { encoders.push(this); }
    configure(config) { this.config = config; this.state = 'configured'; }
    encode() {}
    flush() { return stall ? new Promise(() => {}) : Promise.resolve(); }
    close() { this.state = 'closed'; }
  }
  class AudioFrame {
    constructor(options) { this.options = options; frames.push(this); }
    close() { this.closed = true; }
  }
  for (const [name, value] of Object.entries({ AudioEncoder: Encoder, AudioData: AudioFrame, OfflineAudioContext: class {} })) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const config = { codec: 'mp4a.40.2', sampleRate: 44_100, numberOfChannels: 1, bitrate: 192_000 };
  try {
    assert.equal(await aac.calibrateAacPresentation(config), null);
    assert.equal(await aac.calibrateAacPresentation(config), null);
    assert.equal(encoders.length, 2);
    assert.deepEqual(encoders[0].config, config);
    assert.ok(frames.every(frame => frame.closed));
    assert.ok(frames[0].options.data.every(value => value === 0));
    assert.equal(frames[0].options.timestamp, 0);

    stall = true;
    const controller = new AbortController();
    const pending = aac.calibrateAacPresentation(config, controller.signal);
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(encoders.length, 3);
    assert.ok(encoders.every(encoder => encoder.state === 'closed'));

    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const timeout = aac.calibrateAacPresentation(config);
      t.mock.timers.tick(5000);
      assert.equal(await timeout, null);
      assert.equal(encoders.length, 4);
      assert.equal(encoders[3].state, 'closed');
    } finally {
      t.mock.timers.reset();
    }
    stall = false;
    assert.equal(await aac.calibrateAacPresentation(config), null);
    assert.equal(encoders.length, 5, 'the timeout did not cache an inconclusive result');
  } finally {
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
});

function boxes(bytes, start = 0, end = bytes.length) {
  const boxes = [];
  while (start < end) {
    const size32 = bytes.readUInt32BE(start);
    const header = size32 === 1 ? 16 : 8;
    const size = size32 === 1 ? Number(bytes.readBigUInt64BE(start + 8)) : size32;
    assert.ok(size >= header && start + size <= end, 'Valid MP4 box size');
    boxes.push({ type: bytes.toString('ascii', start + 4, start + 8), body: start + header, end: start + size });
    start += size;
  }
  return boxes;
}

function one(list, name) {
  const matches = list.filter(box => box.type === name);
  assert.equal(matches.length, 1, name);
  return matches[0];
}

function encodeFixture(audioPresentation, streaming = false) {
  let bytes = Buffer.alloc(0);
  const target = streaming ? new StreamTarget({
    onData(chunk, position) {
      if (position + chunk.length > bytes.length) {
        const next = Buffer.alloc(position + chunk.length);
        bytes.copy(next);
        bytes = next;
      }
      bytes.set(chunk, position);
    },
  }) : new ArrayBufferTarget();
  const muxer = new Muxer({
    target, audio: { codec: 'aac', sampleRate: 44_100, numberOfChannels: 1 },
    fastStart: false, audioPresentation,
  });
  for (let packet = 0; packet < 8; packet++) {
    const stamp = Math.round(packet * 1024 * 1e6 / 44_100);
    const end = Math.round((packet + 1) * 1024 * 1e6 / 44_100);
    muxer.addAudioChunkRaw(new Uint8Array([12, 34, packet]), 'key', stamp, end - stamp);
  }
  muxer.finalize();
  return streaming ? bytes : Buffer.from(target.buffer);
}

test('MP4 edits have sample-exact 44.1 kHz duration and roll groups in both sinks', () => {
  const unedited = encodeFixture(undefined);
  const edit = { mediaStartSamples: 4096, durationSamples: 3071 };
  const read = (bytes) => {
    const children = box => boxes(bytes, box.body, box.end);
    const top = boxes(bytes);
    const movie = children(one(top, 'moov'));
    const track = children(one(movie, 'trak'));
    const media = children(one(track, 'mdia'));
    return {
      mdat: one(top, 'mdat'),
      mvhd: one(movie, 'mvhd'),
      tkhd: one(track, 'tkhd'),
      mdhd: one(media, 'mdhd'),
      edts: track.find(box => box.type === 'edts'),
      samples: children(one(children(one(media, 'minf')), 'stbl')),
      children,
    };
  };
  const original = read(unedited);
  assert.equal(original.edts, undefined);
  assert.ok(!original.samples.some(box => box.type === 'sgpd' || box.type === 'sbgp'));

  for (const streaming of [false, true]) {
    const edited = encodeFixture(edit, streaming);
    const parsed = read(edited);
    const data = (bytes, box) => bytes.subarray(box.body, box.end);
    for (const box of ['mdat', 'mdhd']) {
      assert.deepEqual(data(edited, parsed[box]), data(unedited, original[box]));
    }
    for (const box of ['stts', 'stco']) {
      assert.deepEqual(data(edited, one(parsed.samples, box)), data(unedited, one(original.samples, box)));
    }
    const mvhd = parsed.mvhd.body;
    const tkhd = parsed.tkhd.body;
    const mvhdWide = edited[mvhd] === 1;
    const tkhdWide = edited[tkhd] === 1;
    assert.equal(edited.readUInt32BE(mvhd + (mvhdWide ? 20 : 12)), 44_100);
    assert.equal(mvhdWide ? Number(edited.readBigUInt64BE(mvhd + 24)) : edited.readUInt32BE(mvhd + 16), 3071);
    assert.equal(tkhdWide ? Number(edited.readBigUInt64BE(tkhd + 28)) : edited.readUInt32BE(tkhd + 20), 3071);
    assert.equal(data(edited, one(parsed.children(parsed.edts), 'elst')).toString('hex'), '000000000000000100000bff0000100000010000');
    assert.equal(data(edited, one(parsed.samples, 'sgpd')).toString('hex'), '01000000726f6c6c0000000200000001ffff');
    assert.equal(data(edited, one(parsed.samples, 'sbgp')).toString('hex'), '00000000726f6c6c000000010000000800000001');
  }
  assert.throws(() => encodeFixture({ mediaStartSamples: 4096, durationSamples: 8192 }), /does not cover/);
});
