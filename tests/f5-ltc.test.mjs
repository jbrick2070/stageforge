import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { generateLtcPcm } from './support/ltcGenerator.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

let compiler;
let ltcDecoder;
let ltcWorkletProc;
let ltcHostClock;
let ltcTrackMap;
let clockOwner;
let useShowControl;
let timecode;
let offlineAudio;
let codecProbe;
let offlineExport;
let previewFlash;
let audioMod;
let headMotion;
let opticsModel;

before(async () => {
  compiler = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  ltcDecoder = await compiler.ssrLoadModule('/src/showControl/ltc/ltcDecoder.ts');
  ltcWorkletProc = await compiler.ssrLoadModule('/src/showControl/ltc/ltcWorkletProcessor.ts');
  ltcHostClock = await compiler.ssrLoadModule('/src/showControl/ltc/ltcHostClock.ts');
  ltcTrackMap = await compiler.ssrLoadModule('/src/showControl/ltc/ltcTrackMap.ts');
  clockOwner = await compiler.ssrLoadModule('/src/showControl/clockOwner.ts');
  useShowControl = await compiler.ssrLoadModule('/src/showControl/useShowControl.ts');
  timecode = await compiler.ssrLoadModule('/src/showControl/timecode.ts');
  offlineAudio = await compiler.ssrLoadModule('/src/capture/offlineAudio.ts');
  codecProbe = await compiler.ssrLoadModule('/src/capture/codecProbe.ts');
  offlineExport = await compiler.ssrLoadModule('/src/capture/offlineExport.ts');
  previewFlash = await compiler.ssrLoadModule('/src/engine/previewFlash.ts');
  audioMod = await compiler.ssrLoadModule('/src/engine/audioModulation.ts');
  headMotion = await compiler.ssrLoadModule('/src/engine/headMotion.ts');
  opticsModel = await compiler.ssrLoadModule('/src/engine/fixtureOpticsModel.ts');
});

after(async () => {
  if (compiler) await compiler.close();
});

function tcKey(tc) {
  return `${tc.hours}:${tc.minutes}:${tc.seconds}:${tc.frames}`;
}

test('F5 LTC decoder decodes 24, 25, 29.97 DF and 30 fps at 44.1, 48 and 96 kHz with lock <= 4 frames', () => {
  assert.equal(ltcDecoder.LTC_SENTINEL, 'stageforge.ltc.v1');
  const rates = [24, 25, 29.97, 30];
  const sampleRates = [44_100, 48_000, 96_000];
  for (const fps of rates) {
    for (const sampleRate of sampleRates) {
      const startTc = { hours: 1, minutes: 2, seconds: 3, frames: fps === 29.97 ? 2 : 0 };
      const { pcm, expectedTcs } = generateLtcPcm({
        sampleRate,
        fps,
        startTc,
        frameCount: 16,
      });
      const decoded = ltcDecoder.decodeLtcChannel(pcm, sampleRate, fps);
      assert.ok(decoded.length >= 12, `Expected >= 12 decoded frames for ${fps} fps @ ${sampleRate} Hz, got ${decoded.length}`);
      const firstMatchIdx = expectedTcs.findIndex((e) => tcKey(e) === tcKey(decoded[0].tc));
      assert.ok(firstMatchIdx >= 0 && firstMatchIdx <= 3, `Lock took ${firstMatchIdx + 1} frames (> 4) for ${fps} fps @ ${sampleRate} Hz`);
      for (let i = 0; i < decoded.length; i++) {
        const exp = expectedTcs[firstMatchIdx + i];
        assert.ok(exp, `Unexpected extra decoded frame at ${i}`);
        assert.equal(tcKey(decoded[i].tc), tcKey(exp), `Mismatch at ${fps}@${sampleRate} frame ${i}`);
        assert.equal(decoded[i].fps, fps);
        assert.equal(decoded[i].dropFrame, fps === 29.97);
        assert.equal(decoded[i].reverse, false);
      }
    }
  }
});

test('F5 LTC decoder handles -30 dBFS + noise, DC offset, and inverted polarity', () => {
  for (const invertPolarity of [false, true]) {
    const { pcm, expectedTcs } = generateLtcPcm({
      sampleRate: 48_000,
      fps: 30,
      startTc: { hours: 0, minutes: 10, seconds: 0, frames: 0 },
      frameCount: 20,
      amplitudeDb: -30,
      noiseDb: -46,
      dcOffset: 0.25,
      invertPolarity,
      noiseSeed: invertPolarity ? 9001 : 4242,
    });
    const decoded = ltcDecoder.decodeLtcChannel(pcm, 48_000, 30);
    assert.ok(decoded.length >= 16, `Expected >= 16 frames at -30 dBFS (invert=${invertPolarity}), got ${decoded.length}`);
    const startIdx = expectedTcs.findIndex((e) => tcKey(e) === tcKey(decoded[0].tc));
    assert.ok(startIdx >= 0 && startIdx <= 3, `Lock > 4 frames at -30 dBFS (invert=${invertPolarity}): idx=${startIdx}`);
    for (let i = 0; i < decoded.length; i++) {
      assert.equal(tcKey(decoded[i].tc), tcKey(expectedTcs[startIdx + i]));
    }
  }
});

test('F5 LTC decoder tracks 0.8x and 1.25x varispeed cleanly across rates', () => {
  for (const speed of [0.8, 1.25]) {
    for (const fps of [24, 30]) {
      const { pcm, expectedTcs } = generateLtcPcm({
        sampleRate: 48_000,
        fps,
        startTc: { hours: 0, minutes: 0, seconds: 5, frames: 0 },
        frameCount: 20,
        speed,
      });
      const decoded = ltcDecoder.decodeLtcChannel(pcm, 48_000, fps);
      assert.ok(decoded.length >= 15, `Varispeed ${speed}x @ ${fps} fps decoded only ${decoded.length} frames`);
      const firstIdx = expectedTcs.findIndex((e) => tcKey(e) === tcKey(decoded[0].tc));
      assert.ok(firstIdx >= 0 && firstIdx <= 3, `Varispeed ${speed}x @ ${fps} lock took > 4 frames`);
      for (let i = 0; i < decoded.length; i++) {
        assert.equal(tcKey(decoded[i].tc), tcKey(expectedTcs[firstIdx + i]));
      }
    }
  }
});

test('F5 LTC decoder detects reverse playback with descending timecodes and reverse=true', () => {
  const { pcm, expectedTcs } = generateLtcPcm({
    sampleRate: 48_000,
    fps: 30,
    startTc: { hours: 0, minutes: 1, seconds: 0, frames: 0 },
    frameCount: 20,
    reverse: true,
  });
  const decoded = ltcDecoder.decodeLtcChannel(pcm, 48_000, 30);
  assert.ok(decoded.length >= 15, `Expected >= 15 reverse frames, got ${decoded.length}`);
  const revExpected = [...expectedTcs].reverse();
  const startIdx = revExpected.findIndex((e) => tcKey(e) === tcKey(decoded[0].tc));
  assert.ok(startIdx >= 0 && startIdx <= 3, `Reverse lock took > 4 frames (idx=${startIdx})`);
  for (let i = 0; i < decoded.length; i++) {
    assert.equal(decoded[i].reverse, true);
    assert.equal(tcKey(decoded[i].tc), tcKey(revExpected[startIdx + i]));
  }
});

test('F5 LTC decoder handles 29.97 DF minute boundaries (drops :00/:01 on min 1, keeps :00/:01 on min 10)', () => {
  const m1 = generateLtcPcm({
    sampleRate: 48_000,
    fps: 29.97,
    startTc: { hours: 0, minutes: 0, seconds: 59, frames: 24 },
    frameCount: 14,
  });
  const d1 = ltcDecoder.decodeLtcChannel(m1.pcm, 48_000, 29.97);
  const keys1 = d1.map((f) => tcKey(f.tc));
  assert.ok(keys1.includes('0:0:59:29'), 'includes 00:00:59;29');
  assert.ok(keys1.includes('0:1:0:2'), 'jumps to 00:01:00;02');
  assert.ok(!keys1.includes('0:1:0:0') && !keys1.includes('0:1:0:1'), 'dropped 00 and 01');

  const m10 = generateLtcPcm({
    sampleRate: 48_000,
    fps: 29.97,
    startTc: { hours: 0, minutes: 9, seconds: 59, frames: 24 },
    frameCount: 14,
  });
  const d10 = ltcDecoder.decodeLtcChannel(m10.pcm, 48_000, 29.97);
  const keys10 = d10.map((f) => tcKey(f.tc));
  assert.ok(keys10.includes('0:9:59:29'), 'includes 00:09:59;29');
  assert.ok(keys10.includes('0:10:0:0'), 'keeps 00:10:00;00');
  assert.ok(keys10.includes('0:10:0:1'), 'keeps 00:10:00;01');
});

test('F5 LTC decoder decodes 00:00:00:00 (all-zero data bits) and 24-hour midnight rollover (23:59:59:29 -> 00:00:00:00)', () => {
  const { pcm } = generateLtcPcm({
    sampleRate: 48_000,
    fps: 30,
    startTc: { hours: 23, minutes: 59, seconds: 59, frames: 22 },
    frameCount: 16,
  });
  const decoded = ltcDecoder.decodeLtcChannel(pcm, 48_000, 30);
  const keys = decoded.map((f) => tcKey(f.tc));
  assert.ok(keys.includes('23:59:59:29'), 'includes 23:59:59:29');
  assert.ok(keys.includes('0:0:0:0'), 'rolls over cleanly to 00:00:00:00');
  assert.ok(keys.includes('0:0:0:1'), 'advances to 00:00:00:01');
});

test('F5 AudioWorklet core handles variable render quanta, throttles <= 30 msg/s, and always outputs bit-exact silence', () => {
  const sr = 48_000;
  const { pcm } = generateLtcPcm({
    sampleRate: sr,
    fps: 30,
    startTc: { hours: 0, minutes: 0, seconds: 0, frames: 0 },
    frameCount: 60,
  });
  const core = ltcWorkletProc.createLtcWorkletCore(sr, { channel: 2, frameRate: 30 });
  const quanta = [37, 64, 128, 256, 512, 93];
  const msgs = [];
  let cursor = 0;
  let qIdx = 0;
  while (cursor < pcm.length) {
    const len = Math.min(quanta[qIdx % quanta.length], pcm.length - cursor);
    qIdx++;
    const silentA = new Float32Array(len);
    const silentB = new Float32Array(len);
    const ltcSlice = pcm.subarray(cursor, cursor + len);
    const outBuf = new Float32Array(len).fill(0.75);
    const msg = core.process([[silentA, silentB, ltcSlice]], [[outBuf]], cursor);
    for (let i = 0; i < len; i++) {
      assert.equal(outBuf[i], 0, 'Worklet output must be bit-exact 0.0 silence (never monitor LTC to speakers)');
    }
    if (msg) msgs.push(msg);
    cursor += len;
  }
  assert.ok(msgs.length >= 40, `Expected >= 40 decoded frames over 2s, got ${msgs.length}`);
  const durationSec = pcm.length / sr;
  const msgRateHz = msgs.length / durationSec;
  assert.ok(msgRateHz <= ltcWorkletProc.LTC_WORKLET_MAX_MSG_HZ + 0.5, `Worklet message rate ${msgRateHz.toFixed(1)} Hz exceeded ${ltcWorkletProc.LTC_WORKLET_MAX_MSG_HZ} Hz`);
  for (const m of msgs) {
    assert.ok(Number.isFinite(m.frameStartSample) && Number.isFinite(m.frameEndSample));
    assert.ok(m.frameEndSample > m.frameStartSample);
  }
});

test('F5 ltcHostClock maps sampleFrame via AudioContext.getOutputTimestamp() minus latencyCompensationMs (immune to message arrival jitter)', () => {
  const sr = 48_000;
  const ts = { contextTime: 10.0, performanceTime: 5000.0 };
  const h0 = ltcHostClock.mapSampleFrameToHostMs(480_000, sr, ts, 25, 999_999, 999);
  assert.equal(h0, 4975.0, 'Must use getOutputTimestamp(), ignoring fallback arrival time');
  const h1 = ltcHostClock.mapSampleFrameToHostMs(528_000, sr, ts, 25, 123_456, 123);
  assert.equal(h1, 5975.0);
  assert.equal(ltcHostClock.mapSampleFrameToHostMs(480_000, sr, ts, -15), 5015.0);
});

test('F5 clockOwner authorizes ltc in chase only, preserves 300ms/1000ms defaults, pins competing MTC/Art-Net TC, and prevents self-seeking audio clock master', () => {
  assert.equal(clockOwner.allows('chase', 'ltc', 'timecode_transport'), true);
  assert.equal(clockOwner.allows('master', 'ltc', 'timecode_transport'), false);
  assert.equal(clockOwner.allows('caller', 'ltc', 'timecode_transport'), false);
  assert.equal(clockOwner.allows('chase', 'ltc', 'outbound_timecode'), false);

  const defaults = useShowControl.defaultShowControlSettings();
  assert.equal(defaults.dropoutMs, 300);
  assert.equal(defaults.freewheelMs, 1000);

  const chase = new clockOwner.ChaseEngine();
  const fMs = timecode.frameDurationMs(30);
  let t = 10_000;
  const s1 = chase.onTimecode({ ms: 1000, fps: 30, source: 'ltc' }, t);
  assert.equal(s1.lockState, 'LOCKING');
  assert.equal(chase.activeSource, 'ltc');

  t += fMs;
  const s2 = chase.onTimecode({ ms: 1000 + fMs, fps: 30, source: 'ltc' }, t);
  assert.equal(s2.lockState, 'LOCKED');
  assert.equal(s2.action, 'seek');

  const compMtc = chase.onTimecode({ ms: 99_000, fps: 30, source: 'mtc' }, t + 10);
  assert.equal(compMtc.action, 'none');
  assert.equal(chase.activeSource, 'ltc');
  const compArtnet = chase.onTimecode({ ms: 88_000, fps: 30, source: 'artnetTC' }, t + 20);
  assert.equal(compArtnet.action, 'none');
  assert.equal(chase.activeSource, 'ltc');

  const preDrop = chase.tick(t + 290);
  assert.equal(preDrop.lockState, 'LOCKED');
  const fw = chase.tick(t + 305);
  assert.equal(fw.lockState, 'FREEWHEEL');
  assert.equal(fw.action, 'advance');

  const fwMid = chase.tick(t + 305 + 950);
  assert.equal(fwMid.lockState, 'FREEWHEEL');
  const stopped = chase.tick(t + 305 + 1000);
  assert.equal(stopped.lockState, 'STOPPED');
  assert.equal(stopped.action, 'stop');
  assert.equal(chase.activeSource, null);

  let paused = 0;
  let resumed = 0;
  let stoppedAudio = 0;
  let restoredMusic = 0;
  const handlers = clockOwner.createChaseTransportHandlers({
    held: { audio: false, screen: false },
    getEndMs: () => 60_000,
    setReplaying: () => {},
    clearFollow: () => {},
    prepareSeek: () => {},
    chaseSeekTimeline: () => {},
    chaseAdvanceTimeline: () => {},
    resolveTimelineFrame: () => ({ music: { playing: true } }),
    restoreTimelineMusic: () => { restoredMusic++; },
    restoreTimelineScreen: () => {},
    isAudioPlaying: () => true,
    pauseAudio: () => { paused++; },
    resumeAudio: () => { resumed++; },
    stopAudio: () => { stoppedAudio++; },
    isScreenVideoPlaying: () => false,
    setScreenPlaying: () => {},
    setWallClock: () => {},
    getWallClockPos: () => 0,
    clearReplayBumps: () => {},
    isAudioClockMaster: () => true,
  });
  handlers.onChaseHold(5000);
  handlers.onChaseAdvance(5100, { resumedFromHold: true });
  handlers.onChaseStop();
  assert.equal(paused, 0, 'LTC audio clock master must not pause itself on hold');
  assert.equal(resumed, 0, 'LTC audio clock master must not resume itself');
  assert.equal(restoredMusic, 0, 'LTC audio clock master must not seek/restore itself');
  assert.equal(stoppedAudio, 0, 'LTC audio clock master must not stop itself on chase stop');
});

test('F5 offline ltcTrackMap is frame-exact (±0 frames), monotonic across midnight rollover & freewheel gaps, and strips LTC from FFT & exported WAV', () => {
  const sr = 48_000;
  const fps = 30;
  const startTc = { hours: 1, minutes: 0, seconds: 0, frames: 0 };
  const { pcm: ltcCh } = generateLtcPcm({
    sampleRate: sr,
    fps,
    startTc,
    frameCount: 90,
    amplitudeDb: -3,
  });
  const musicL = new Float32Array(ltcCh.length);
  const musicR = new Float32Array(ltcCh.length);
  const track = offlineAudio.createOfflinePcmTrackFromChannels([musicL, musicR, ltcCh], sr);

  const offsetMs = timecode.smpteToMs({ ...startTc, fps });
  const map = ltcTrackMap.buildOfflineLtcTrackMap(
    track,
    { source: 'program-audio-channel', channel: 2, frameRate: fps, latencyCompensationMs: 0 },
    { timecodeOffsetMs: offsetMs, freewheelMs: 1000 },
  );
  assert.equal(map.locked, true);
  assert.equal(map.dropoutCount, 0);
  assert.equal(map.rolloverCount, 0);

  const fMs = timecode.frameDurationMs(fps);
  let prevShow = -1;
  for (let f = 0; f < 88; f++) {
    const mediaMs = f * fMs;
    const mapped = map.resolveShowTimeMs(mediaMs);
    assert.ok(mapped >= prevShow, `Non-monotonic at frame ${f}: ${mapped} < ${prevShow}`);
    prevShow = mapped;
    const frameErr = Math.abs(mapped - mediaMs) / fMs;
    assert.ok(frameErr < 0.25, `Frame ${f} error ${frameErr.toFixed(3)} frames (>= 0.25 frames)`);
  }

  const stripped = ltcTrackMap.stripLtcChannelFromPcm(track, 2);
  assert.equal(stripped.numberOfChannels, 2);
  let maxAbs = 0;
  for (let i = 0; i < stripped.mono.length; i++) {
    const a = Math.abs(stripped.mono[i]);
    if (a > maxAbs) maxAbs = a;
  }
  assert.equal(maxAbs, 0, 'Stripped program mono mix must have zero LTC leakage');

  const analyzer = new offlineAudio.OfflineAudioAnalyzer(stripped);
  const metrics = analyzer.sampleAt(1000, 1 / 60, { source: 'file', playing: true, trackName: 'LTC Test', bpm: 120 });
  assert.equal(metrics.energy, 0, 'OfflineAudioAnalyzer FFT must receive zero LTC energy');

  const wavBytes = codecProbe.encodePcmTrackToWavBytes(stripped, 1000);
  let nonZeroWav = 0;
  for (let i = 44; i < wavBytes.byteLength; i++) {
    if (wavBytes[i] !== 0) nonZeroWav++;
  }
  assert.equal(nonZeroWav, 0, 'Exported WAV audio mix must contain zero LTC bytes');

  // 24-hour midnight rollover + 2.0s dropout gap (> 1.0s freewheelMs)
  const roll = generateLtcPcm({
    sampleRate: sr,
    fps: 30,
    startTc: { hours: 23, minutes: 59, seconds: 59, frames: 0 },
    frameCount: 150,
    dropouts: [{ afterFrame: 45, silenceFrames: 60, jumpFrames: 60 }],
  });
  const rollTrack = offlineAudio.createOfflinePcmTrackFromChannels([new Float32Array(roll.pcm.length), roll.pcm], sr);
  const rollOffset = timecode.smpteToMs({ hours: 23, minutes: 59, seconds: 59, frames: 0, fps: 30 });
  const rollMap = ltcTrackMap.buildOfflineLtcTrackMap(
    rollTrack,
    { source: 'program-audio-channel', channel: 1, frameRate: 30 },
    { timecodeOffsetMs: rollOffset, freewheelMs: 1000 },
  );
  assert.equal(rollMap.locked, true);
  assert.equal(rollMap.rolloverCount, 1);
  assert.equal(rollMap.dropoutCount, 1);
  let prev = -1;
  for (let ms = 0; ms <= 6500; ms += 10) {
    const s = rollMap.resolveShowTimeMs(ms);
    assert.ok(s >= prev, `Rollover+dropout map went backward at ${ms}ms: ${s} < ${prev}`);
    prev = s;
  }
  const atHoldStart = rollMap.resolveShowTimeMs(2700);
  const atHoldEnd = rollMap.resolveShowTimeMs(3300);
  assert.ok(Math.abs(atHoldEnd - atHoldStart) < 1, `Expected freewheel hold plateau: ${atHoldStart} vs ${atHoldEnd}`);
  assert.ok(Math.abs(rollMap.resolveShowTimeMs(4200) - 4200) < fMs * 0.5, 'Re-locked accurately after dropout');
});

test('F5 repeated and cancelled offline exports apply LTC show-time map, exclude LTC from AudioEncoder/FFT, restore state cleanly, and never rearm outputs', async () => {
  const savedGlobals = {
    VideoEncoder: globalThis.VideoEncoder,
    VideoFrame: globalThis.VideoFrame,
    AudioEncoder: globalThis.AudioEncoder,
    AudioData: globalThis.AudioData,
    EncodedVideoChunk: globalThis.EncodedVideoChunk,
    EncodedAudioChunk: globalThis.EncodedAudioChunk,
    window: globalThis.window,
  };

  let encodedAudioPeak = 0;
  let encodedAudioChannels = 0;
  const interlockLog = [];

  class FakeVideoFrame {
    constructor(_canvas, init) {
      this.timestamp = init.timestamp;
      this.duration = init.duration;
    }
    close() {}
  }
  class FakeAudioData {
    constructor(init) {
      this.timestamp = init.timestamp;
      this.duration = Math.round((init.numberOfFrames / init.sampleRate) * 1_000_000);
      encodedAudioChannels = init.numberOfChannels;
      for (let i = 0; i < init.data.length; i++) {
        const a = Math.abs(init.data[i]);
        if (a > encodedAudioPeak) encodedAudioPeak = a;
      }
    }
    close() {}
  }
  class FakeEncodedVideoChunk {
    constructor(init) {
      this.type = init.type;
      this.timestamp = init.timestamp;
      this.duration = init.duration;
      this._data = init.data;
      this.byteLength = init.data.byteLength;
    }
    copyTo(dst) { new Uint8Array(dst.buffer, dst.byteOffset, dst.byteLength).set(this._data); }
  }
  class FakeEncodedAudioChunk {
    constructor(init) {
      this.type = init.type;
      this.timestamp = init.timestamp;
      this.duration = init.duration;
      this._data = init.data;
      this.byteLength = init.data.byteLength;
    }
    copyTo(dst) { new Uint8Array(dst.buffer, dst.byteOffset, dst.byteLength).set(this._data); }
  }
  class FakeVideoEncoder {
    static async isConfigSupported(cfg) {
      return { supported: cfg.codec === 'vp09.00.41.08', config: cfg };
    }
    constructor(init) { this._init = init; this.encodeQueueSize = 0; this.state = 'unconfigured'; }
    configure() { this.state = 'configured'; }
    encode(frame, opts) {
      this._init.output(new FakeEncodedVideoChunk({ type: opts?.keyFrame ? 'key' : 'delta', timestamp: frame.timestamp, duration: frame.duration, data: new Uint8Array(256) }), {});
    }
    async flush() {}
    close() { this.state = 'closed'; }
  }
  class FakeAudioEncoder {
    static async isConfigSupported(cfg) {
      return { supported: cfg.codec === 'opus', config: cfg };
    }
    constructor(init) { this._init = init; this.encodeQueueSize = 0; this.state = 'unconfigured'; }
    configure() { this.state = 'configured'; }
    encode(audioData) {
      this._init.output(new FakeEncodedAudioChunk({ type: 'key', timestamp: audioData.timestamp, duration: audioData.duration, data: new Uint8Array(32) }), {});
    }
    async flush() {}
    close() { this.state = 'closed'; }
  }

  try {
    globalThis.VideoEncoder = FakeVideoEncoder;
    globalThis.VideoFrame = FakeVideoFrame;
    globalThis.AudioEncoder = FakeAudioEncoder;
    globalThis.AudioData = FakeAudioData;
    globalThis.EncodedVideoChunk = FakeEncodedVideoChunk;
    globalThis.EncodedAudioChunk = FakeEncodedAudioChunk;
    globalThis.window = {};

    const sr = 48_000;
    const { pcm: ltcCh } = generateLtcPcm({
      sampleRate: sr,
      fps: 30,
      startTc: { hours: 1, minutes: 0, seconds: 10, frames: 0 }, // 01:00:10:00
      frameCount: 45, // 1.5s
      amplitudeDb: -2,
    });
    // 3-ch track: Ch 0 & Ch 1 silent program audio, Ch 2 loud LTC
    const pcmTrack = offlineAudio.createOfflinePcmTrackFromChannels(
      [new Float32Array(ltcCh.length), new Float32Array(ltcCh.length), ltcCh],
      sr,
    );

    let activeTimeHook = null;
    const timeHookLog = [];
    let restoredCount = 0;
    let rearmedCount = 0;
    let maxFrameAudioEnergy = 0;
    const makeStillHost = () => ({
      renderer: {
        domElement: { width: 1280, height: 720 },
        getPixelRatio: () => 1,
        setPixelRatio: () => {},
        setSize: () => {},
        getContext: () => ({
          getParameter: () => 8192,
          MAX_TEXTURE_SIZE: 0x0d33,
          MAX_RENDERBUFFER_SIZE: 0x84e8,
          MAX_SAMPLES: 0x8d57,
        }),
      },
      container: { clientWidth: 1280, clientHeight: 720 },
      camera: { aspect: 16 / 9, updateProjectionMatrix: () => {} },
      post: null,
      getRenderSettings: () => ({ aa: 'fxaa', bloom: 'off', depthFx: false, contactAo: false, heroShadows: false }),
      getRenderTier: () => 'high',
      getPrefersReducedMotion: () => false,
      getBloomStrength: () => 0,
      getLinkedHighlight: () => null,
      isContextLost: () => false,
      setViewportHeight: () => {},
      restoreViewport: () => {},
    });
    const sessionHost = {
      disposed: false,
      webXrLease: null,
      offlineSession: false,
      rafId: null,
      elapsed: 42.5,
      standby: false,
      lastFrameTime: 100,
      deferredSceneTime: 0,
      lightingBeatPulse: 0,
      lightClockOffsetMs: 0,
      beamPhaseOffset: 0,
      washPhaseOffset: 0,
      motorPhaseOffset: 0,
      ledPhaseOffset: 0,
      pendingPreviewBeat: null,
      beamPhaseState: headMotion.createGroupPhaseState(),
      washPhaseState: headMotion.createGroupPhaseState(),
      laserSpeedPhaseOffsets: [],
      laserRotPhaseOffsets: [],
      previewFlashState: previewFlash.createPreviewFlashState(),
      audioModState: audioMod.createAudioModulationState(),
      blinderTungsten: opticsModel.createTungstenFilamentState(),
      spectacle: {
        snapshotSession: () => ({ ok: true }),
        beginOfflineSession: () => {},
        restoreSession: () => {},
        setTimeMapHook: (fn) => { activeTimeHook = fn; timeHookLog.push(fn ? 'set' : 'clear'); },
        resolveShowTimeMs: (ms) => (activeTimeHook ? activeTimeHook(ms) : ms),
        prepareAudio: () => {},
        prewarmGovernor: () => {},
      },
      isContextLost: () => false,
      setCaptureOutputInterlock: (active) => {
        interlockLog.push(active);
        // Releasing interlock must NEVER re-arm DMX or LTC outputs.
        if (!active && sessionHost.offlineSession) rearmedCount++;
      },
      startLoop: () => {},
      renderOfflineFrame: (_nowMs, audio) => {
        if (audio.energy > maxFrameAudioEnergy) maxFrameAudioEnergy = audio.energy;
        return true;
      },
    };

    const runOne = async (signal) => {
      const appliedTimes = [];
      const res = await offlineExport.runOfflineExport(
        {
          getOfflineSessionHost: () => sessionHost,
          getStillHost: makeStillHost,
          getLiveInputBlockingReason: () => null,
          getAudioSourceSpec: () => ({ kind: 'pcm', track: pcmTrack, trackName: 'LTC Show' }),
          getOfflineLtc: () => ({
            config: { source: 'program-audio-channel', channel: 2, frameRate: 30, latencyCompensationMs: 0 },
            timecodeOffsetMs: 3_600_000, // 01:00:00:00 -> 01:00:10:00 maps to showMs = 10,000 ms!
            freewheelMs: 1000,
          }),
          applyShowStateAtMs: (showMs) => { appliedTimes.push(showMs); },
          restoreShowStateAfterExport: () => { restoredCount++; },
        },
        {
          resolution: '720p',
          fpsPreset: '30',
          durationMs: 1000,
          includeAudio: true,
          destination: 'memory-blob',
          skipAutoDownload: true,
          signal,
        },
      );
      return { res, appliedTimes };
    };

    // Run 1 & Run 2 (repeated export determinism + state restoration)
    const r1 = await runOne();
    assert.equal(r1.res.canceled, false);
    assert.equal(r1.res.frameCount, 30);
    assert.equal(activeTimeHook, null, 'Time-map hook cleared after export 1');
    assert.equal(sessionHost.elapsed, 42.5, 'Live elapsed restored after export 1');
    assert.equal(sessionHost.offlineSession, false);
    assert.equal(encodedAudioChannels, 2, 'AudioEncoder received 2 stripped program channels (not 3)');
    assert.equal(encodedAudioPeak, 0, 'AudioEncoder received zero LTC leakage');
    assert.equal(maxFrameAudioEnergy, 0, 'OfflineAudioAnalyzer FFT received zero LTC leakage');
    // Verify frame 0 mapped to ~10,000 ms and frame 29 mapped to ~10,966.7 ms (±0 frames)
    assert.ok(Math.abs(r1.appliedTimes[0] - 10_000) < 8, `Frame 0 showMs=${r1.appliedTimes[0]} expected ~10000`);
    assert.ok(Math.abs(r1.appliedTimes[29] - (10_000 + 29 * (1000 / 30))) < 8);

    const r2 = await runOne();
    assert.equal(r2.res.canceled, false);
    assert.deepEqual(r2.appliedTimes, r1.appliedTimes, 'Repeated export produces identical LTC show-time sequence');
    assert.equal(activeTimeHook, null, 'Time-map hook cleared after export 2');
    assert.equal(sessionHost.elapsed, 42.5);

    // Run 3: Cancelled mid-export -> clean restoration, time hook cleared, no re-arm
    const ac = new AbortController();
    let seenFrames = 0;
    const cancelRes = await offlineExport.runOfflineExport(
      {
        getOfflineSessionHost: () => sessionHost,
        getStillHost: makeStillHost,
        getLiveInputBlockingReason: () => null,
        getAudioSourceSpec: () => ({ kind: 'pcm', track: pcmTrack, trackName: 'LTC Show' }),
        getOfflineLtc: () => ({
          config: { source: 'program-audio-channel', channel: 2, frameRate: 30, latencyCompensationMs: 0 },
          timecodeOffsetMs: 3_600_000,
          freewheelMs: 1000,
        }),
        applyShowStateAtMs: () => {
          seenFrames++;
          if (seenFrames >= 5) ac.abort();
        },
        restoreShowStateAfterExport: () => { restoredCount++; },
      },
      {
        resolution: '720p',
        fpsPreset: '30',
        durationMs: 1000,
        includeAudio: true,
        destination: 'memory-blob',
        skipAutoDownload: true,
        signal: ac.signal,
      },
    );
    assert.equal(cancelRes.canceled, true);
    assert.equal(activeTimeHook, null, 'Time-map hook cleared on cancelled export');
    assert.equal(sessionHost.offlineSession, false);
    assert.equal(sessionHost.elapsed, 42.5, 'Live elapsed restored on cancelled export');
    assert.equal(restoredCount, 3, 'restoreShowStateAfterExport called on all 3 exports');
    assert.equal(rearmedCount, 0, 'Outputs never re-armed');
    assert.deepEqual(timeHookLog, ['set', 'clear', 'set', 'clear', 'set', 'clear']);
    assert.deepEqual(interlockLog, [true, false, true, false, true, false]);
  } finally {
    globalThis.VideoEncoder = savedGlobals.VideoEncoder;
    globalThis.VideoFrame = savedGlobals.VideoFrame;
    globalThis.AudioEncoder = savedGlobals.AudioEncoder;
    globalThis.AudioData = savedGlobals.AudioData;
    globalThis.EncodedVideoChunk = savedGlobals.EncodedVideoChunk;
    globalThis.EncodedAudioChunk = savedGlobals.EncodedAudioChunk;
    globalThis.window = savedGlobals.window;
  }
});

test('F5 LTC stays 0 B in XR startup closure & sw.js xrPrecache, and default ShowControlSettings never persists ltcRxEnabled', () => {
  const settings = useShowControl.defaultShowControlSettings();
  assert.equal('ltcRxEnabled' in settings, false, 'ltcRxEnabled must never be persisted in ShowControlSettings');

  const xrClosurePath = join(ROOT, 'dist', 'xr-closure.json');
  if (existsSync(xrClosurePath)) {
    const closure = JSON.parse(readFileSync(xrClosurePath, 'utf8'));
    for (const a of closure.assets ?? []) {
      assert.ok(!/ltc/i.test(a.path), `LTC chunk leaked into XR closure: ${a.path}`);
    }
  }
  const swPath = join(ROOT, 'dist', 'sw.js');
  if (existsSync(swPath)) {
    const settingsLine = /^const STAGEFORGE_PWA = (.+);/m.exec(readFileSync(swPath, 'utf8'));
    assert.ok(settingsLine, 'Expected the production worker precache settings');
    const { xrPrecache } = JSON.parse(settingsLine[1]);
    for (const path of xrPrecache) assert.ok(!/ltc/i.test(path), `LTC chunk leaked into xrPrecache: ${path}`);
  }
});

// --- QA Round 1 Regression Tests (Findings #1-#15) ---

test('F5 QA-R1 #12/#13/#14: zero-alloc borrowed callback object, auto-rate stability across frame 24, and 22.05..192 kHz sample-rate contract', () => {
  // #12: Zero-allocation hot loop reuses the exact same frame & tc scratch objects across all decoded frames
  const { pcm } = generateLtcPcm({
    sampleRate: 48_000,
    fps: 30,
    startTc: { hours: 0, minutes: 0, seconds: 0, frames: 0 },
    frameCount: 35,
  });
  const seenFrames = new Set();
  const seenTcs = new Set();
  const decodedAuto = [];
  const dec = new ltcDecoder.LtcDecoder({
    sampleRate: 48_000,
    frameRate: 'auto',
    onFrame: (f) => {
      seenFrames.add(f);
      seenTcs.add(f.tc);
      decodedAuto.push({ fps: f.fps, frames: f.tc.frames, ms: f.ms });
    },
  });
  for (let i = 0; i < pcm.length; i += 128) dec.processBlock(pcm.subarray(i, Math.min(pcm.length, i + 128)));
  assert.ok(decodedAuto.length >= 30, 'decoded >= 30 frames');
  assert.equal(seenFrames.size, 1, 'hot loop must reuse 1 preallocated frame object (0 per-frame allocs)');
  assert.equal(seenTcs.size, 1, 'hot loop must reuse 1 preallocated tc object (0 per-frame allocs)');

  // #13: Auto-rate stays locked to 30 fps at frame 23 -> 24 -> 25 with strictly monotonic ms
  const f23 = decodedAuto.find((d) => d.frames === 23);
  const f24 = decodedAuto.find((d) => d.frames === 24);
  const f25 = decodedAuto.find((d) => d.frames === 25);
  assert.ok(f23 && f24 && f25);
  assert.equal(f23.fps, 30);
  assert.equal(f24.fps, 30, 'frame 24 on clean 30 fps stream must NOT flip to 25 fps');
  assert.equal(f25.fps, 30);
  assert.ok(f23.ms < f24.ms && f24.ms < f25.ms, 'ms strictly increases across 23 -> 24 -> 25');

  // #14: Sub-Nyquist 11,025 Hz rejected cleanly; 22,050..192,000 Hz edge sample rates decode accurately
  assert.throws(() => new ltcDecoder.LtcDecoder({ sampleRate: 11_025, frameRate: 30 }), /Unsupported LTC sample rate/i);
  for (const sr of [22_050, 32_000, 192_000]) {
    for (const fps of [24, 25, 29.97, 30]) {
      const fx = generateLtcPcm({
        sampleRate: sr,
        fps,
        startTc: { hours: 0, minutes: 0, seconds: 1, frames: fps === 29.97 ? 2 : 0 },
        frameCount: 16,
      });
      const out = ltcDecoder.decodeLtcChannel(fx.pcm, sr, fps);
      assert.ok(out.length >= 12, `Expected >= 12 frames at ${fps} fps @ ${sr} Hz, got ${out.length}`);
    }
  }
});

test('F5 QA-R1 #8/#9: worklet rebases timestamps after empty input gaps and never substitutes channel 0 for absent channels', () => {
  const sr = 48_000;
  const { pcm } = generateLtcPcm({
    sampleRate: sr,
    fps: 30,
    startTc: { hours: 0, minutes: 2, seconds: 0, frames: 0 },
    frameCount: 40,
  });

  // #9: Requesting channel 31 on a mono LTC bus must emit 0 decoded frames (never fall back to channel 0)
  const absentCore = ltcWorkletProc.createLtcWorkletCore(sr, { channel: 31, frameRate: 30 });
  let absentCount = 0;
  for (let i = 0; i < pcm.length; i += 128) {
    const slice = pcm.subarray(i, Math.min(pcm.length, i + 128));
    if (absentCore.process([[slice]], [[new Float32Array(slice.length)]], i)) absentCount++;
  }
  assert.equal(absentCount, 0, 'Absent channel 31 on mono bus must emit 0 LTC frames');

  // #8: 1 second of empty input buses advances currentFrame; resumed worklet must rebase to exact currentFrame
  const gapCore = ltcWorkletProc.createLtcWorkletCore(sr, { channel: 0, frameRate: 30 });
  let cf = 0;
  for (let i = 0; i < sr / 2; i += 128) {
    const slice = pcm.subarray(i, i + 128);
    gapCore.process([[slice]], [[new Float32Array(128)]], cf);
    cf += 128;
  }
  // 1 second of empty input quanta
  for (let q = 0; q < Math.ceil(sr / 128); q++) {
    const emptyMsg = gapCore.process([[]], [[new Float32Array(128)]], cf);
    assert.equal(emptyMsg, null);
    cf += 128;
  }
  const resumeStart = cf;
  let resumedMsg = null;
  for (let i = 0; i < pcm.length - 128 && !resumedMsg; i += 128) {
    const slice = pcm.subarray(i, i + 128);
    resumedMsg = gapCore.process([[slice]], [[new Float32Array(128)]], cf);
    cf += 128;
  }
  assert.ok(resumedMsg, 'Must decode again after empty-input gap');
  assert.ok(
    resumedMsg.sampleFrame >= resumeStart && resumedMsg.sampleFrame === cf,
    `Worklet sampleFrame (${resumedMsg.sampleFrame}) must match resumed currentFrame (${cf}), not lag by 1s`,
  );
});

test('F5 QA-R1 #6/#7: 29.97 DF midnight rollover has exact 86,399,913.6 ms day cycle and 0.8x varispeed dropout preserves exact locked timing', () => {
  const sr = 48_000;
  // #6: 29.97 DF midnight rollover across 23:59:59;20 -> 00:00:00;00
  const dfRoll = generateLtcPcm({
    sampleRate: sr,
    fps: 29.97,
    startTc: { hours: 23, minutes: 59, seconds: 59, frames: 20 },
    frameCount: 40,
  });
  const dfTrack = offlineAudio.createOfflinePcmTrackFromChannels([new Float32Array(dfRoll.pcm.length), dfRoll.pcm], sr);
  const dfOffset = timecode.smpteToMs({ hours: 23, minutes: 59, seconds: 59, frames: 20, fps: 29.97 });
  const dfMap = ltcTrackMap.buildOfflineLtcTrackMap(
    dfTrack,
    { source: 'program-audio-channel', channel: 1, frameRate: 29.97 },
    { timecodeOffsetMs: dfOffset, freewheelMs: 1000 },
  );
  assert.equal(dfMap.rolloverCount, 1);
  // 25 frames after start (~834.17 ms, well past midnight): error must be < 1 ms (NOT 86.4 ms!)
  const tAfterMidnight = 25 * timecode.frameDurationMs(29.97);
  const errAfter = Math.abs(dfMap.resolveShowTimeMs(tAfterMidnight) - tAfterMidnight);
  assert.ok(errAfter < 1.0, `29.97 DF post-midnight error was ${errAfter.toFixed(3)} ms (expected < 1 ms)`);
  // Live helper also wraps 23:59:59;29 -> 00:00:00;00 cleanly
  const lastDfMs = timecode.smpteToMs({ hours: 23, minutes: 59, seconds: 59, frames: 29, fps: 29.97 });
  const wrappedLive = ltcHostClock.advanceLtcFrameEndMs(lastDfMs, 29.97, false);
  assert.ok(wrappedLive < 0.01, `Live 29.97 DF midnight end wrap should be ~0 ms, got ${wrappedLive}`);

  // #7: 0.8x varispeed with 6-frame silence gap must NOT overwrite authoritative re-locked anchor timing
  const vari = generateLtcPcm({
    sampleRate: sr,
    fps: 30,
    startTc: { hours: 0, minutes: 0, seconds: 0, frames: 0 },
    frameCount: 60,
    speed: 0.8,
    dropouts: [{ afterFrame: 30, silenceFrames: 6, jumpFrames: 6 }],
  });
  const variTrack = offlineAudio.createOfflinePcmTrackFromChannels([new Float32Array(vari.pcm.length), vari.pcm], sr);
  const variMap = ltcTrackMap.buildOfflineLtcTrackMap(
    variTrack,
    { source: 'program-audio-channel', channel: 1, frameRate: 30 },
    { timecodeOffsetMs: 0, freewheelMs: 1000 },
  );
  assert.equal(variMap.dropoutCount, 1);
  for (const a of variMap.anchors) {
    if (a.kind === 'lock') {
      const err = Math.abs(a.showMs - a.rawTcMs);
      assert.ok(err < 1.0, `Locked anchor overwritten: rawTcMs=${a.rawTcMs}, showMs=${a.showMs}, err=${err.toFixed(3)} ms`);
    }
  }
});

test('F5 QA-R1 #1/#2/#5/#10/#11/#15: live program channel separator excludes LTC from masterGain, cancels pending startup immediately, guards delayed stop, and stops captureStream tracks', async () => {
  const saved = {
    AudioContext: globalThis.AudioContext,
    AudioWorkletNode: globalThis.AudioWorkletNode,
    navigator: globalThis.navigator,
  };

  class MockAudioNode {
    constructor(name, channels = 2) {
      this.name = name;
      this.channelCount = channels;
      this.channelInterpretation = 'speakers';
      this.edges = [];
    }
    connect(dest, outIdx = 0, inIdx = 0) {
      this.edges.push({ dest, outIdx, inIdx });
      return dest;
    }
    disconnect(dest) {
      if (!dest) this.edges = [];
      else this.edges = this.edges.filter((e) => e.dest !== dest);
    }
  }

  let liveContexts = 0;
  let closeDelayResolve = null;
  let delayNextClose = false;

  class MockAudioContext {
    constructor() {
      this.sampleRate = 48_000;
      this.state = 'running';
      this.currentTime = 0;
      this.destination = new MockAudioNode('destination', 2);
      this.audioWorklet = { addModule: async () => {} };
      liveContexts++;
    }
    async resume() { this.state = 'running'; }
    createGain() { const n = new MockAudioNode('gain', 1); n.gain = { value: 1 }; return n; }
    createChannelSplitter(n) { return new MockAudioNode(`splitter(${n})`, n); }
    createChannelMerger(n) { return new MockAudioNode(`merger(${n})`, n); }
    createMediaStreamSource() { return new MockAudioNode('streamSrc', 2); }
    getOutputTimestamp() { return { contextTime: 1, performanceTime: 1000 }; }
    async close() {
      if (this.state === 'closed') return;
      if (delayNextClose) {
        delayNextClose = false;
        await new Promise((r) => { closeDelayResolve = r; });
      }
      this.state = 'closed';
      liveContexts--;
    }
  }
  class MockAudioWorkletNode extends MockAudioNode {
    constructor(_ctx, _name, opts) {
      super('worklet', opts?.channelCount ?? 1);
      this.port = { onmessage: null, postMessage: () => {} };
    }
  }

  try {
    globalThis.AudioContext = MockAudioContext;
    globalThis.AudioWorkletNode = MockAudioWorkletNode;

    // #1: Program audio channel separation across 1-ch (LTC-only), 2-ch (music+LTC), and 3-ch (stereo+LTC)
    for (const { chCount, ltcCh, expectMasterInputs } of [
      { chCount: 1, ltcCh: 0, expectMasterInputs: [] },
      { chCount: 2, ltcCh: 1, expectMasterInputs: [0, 0] },
      { chCount: 3, ltcCh: 2, expectMasterInputs: [0, 1] },
    ]) {
      const ctx = new MockAudioContext();
      const src = new MockAudioNode('mediaElSrc', chCount);
      const master = new MockAudioNode('masterGain', 2);
      src.connect(master);
      const sess = await ltcHostClock.startLtcLiveSession({
        source: 'program-audio-channel',
        channel: ltcCh,
        frameRate: 30,
        programAudioGraph: { ctx, node: src, masterGain: master, channelCount: chCount },
        onFrame: () => {},
      });
      // Direct src -> masterGain must be disconnected!
      assert.equal(src.edges.some((e) => e.dest === master), false, `Direct link must be removed (${chCount}-ch)`);
      const splitter = src.edges[0].dest;
      const toWorklet = splitter.edges.filter((e) => e.dest.name === 'worklet');
      assert.equal(toWorklet.length, 1);
      assert.equal(toWorklet[0].outIdx, ltcCh, 'Only LTC channel connects to worklet');
      const toMerger = splitter.edges.filter((e) => e.dest.name.startsWith('merger'));
      assert.deepEqual(toMerger.map((e) => e.outIdx), expectMasterInputs, `Master receives only non-LTC channels (${chCount}-ch)`);
      await sess.stop();
      // Restores src -> masterGain without closing AudioEngine's shared context
      assert.equal(src.edges.some((e) => e.dest === master), true, 'Stop restores direct src -> masterGain');
      assert.equal(ctx.state, 'running', 'Shared AudioEngine context must NOT be closed');
      await ctx.close();
    }

    // #5: Standalone programAudioElement without captureStream rejects cleanly (never calls createMediaElementSource)
    await assert.rejects(
      () => ltcHostClock.startLtcLiveSession({
        source: 'program-audio-channel',
        channel: 0,
        frameRate: 30,
        programAudioElement: {},
        onFrame: () => {},
      }),
      /unsupported/i,
    );

    // #10: captureStream() owned tracks ARE stopped on teardown
    let capStopped = 0;
    const capSess = await ltcHostClock.startLtcLiveSession({
      source: 'program-audio-channel',
      channel: 0,
      frameRate: 30,
      programAudioElement: { captureStream: () => ({ getTracks: () => [{ stop: () => { capStopped++; } }] }) },
      onFrame: () => {},
    });
    await capSess.stop();
    assert.equal(capStopped, 1, 'captureStream() track must be stopped on session teardown');

    // #2 & #15: Delayed stop() from session A must NOT overwrite newer session B's active state / config
    let latestState = null;
    const ctrl = ltcHostClock.createLtcLiveController({
      isShowControlEnabled: () => true,
      getDefaultFrameRate: () => 30,
      onTimecode: () => {},
      onState: (st) => { latestState = st; },
    });
    const fakeStream = { getTracks: () => [] };
    await ctrl.setEnabled(true, { source: 'external-input', channel: 1, frameRate: 25 }, { mediaStream: fakeStream });
    assert.equal(latestState.enabled, true);
    assert.equal(latestState.config.channel, 1);
    delayNextClose = true;
    const slowStop = ctrl.stop();
    await ctrl.setEnabled(true, { source: 'external-input', channel: 2, frameRate: 30 }, { mediaStream: fakeStream });
    assert.equal(latestState.enabled, true);
    assert.equal(latestState.config.channel, 2);
    closeDelayResolve?.();
    await slowStop;
    assert.equal(latestState.enabled, true, 'Delayed old stop() must NOT flip newer active session to Off');
    assert.equal(latestState.config.channel, 2);
    await ctrl.stop();
    assert.equal(latestState.phase, 'off');
    assert.equal(latestState.busy, false);

    // #11: Stopping while getUserMedia is unresolved immediately closes AudioContext AND stops late-arriving stream!
    let resolveGum;
    let lateTracksStopped = 0;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        mediaDevices: {
          getUserMedia: () => new Promise((r) => { resolveGum = r; }),
        },
      },
    });
    liveContexts = 0;
    const startPromise = ctrl.setEnabled(true, { source: 'external-input', channel: 0, frameRate: 30 });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(latestState.phase, 'starting');
    assert.equal(latestState.busy, true, 'busy must be true while getUserMedia is pending (blocks offline export)');
    await ctrl.stop();
    assert.equal(liveContexts, 0, 'AudioContext must close IMMEDIATELY on cancel without waiting for getUserMedia');
    resolveGum({ getTracks: () => [{ stop: () => { lateTracksStopped++; } }] });
    await startPromise;
    assert.equal(lateTracksStopped, 1, 'Late-arriving getUserMedia stream tracks must be stopped immediately');
    assert.equal(liveContexts, 0);
  } finally {
    globalThis.AudioContext = saved.AudioContext;
    globalThis.AudioWorkletNode = saved.AudioWorkletNode;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: saved.navigator });
  }
});

test('F5 QA-R1 #3/#4: video-only export still applies LTC show-time map, and rejected mono AAC reprobe falls back to WAV sidecar instead of configuring rejected codec', async () => {
  const savedGlobals = {
    VideoEncoder: globalThis.VideoEncoder,
    VideoFrame: globalThis.VideoFrame,
    AudioEncoder: globalThis.AudioEncoder,
    AudioData: globalThis.AudioData,
    EncodedVideoChunk: globalThis.EncodedVideoChunk,
    EncodedAudioChunk: globalThis.EncodedAudioChunk,
    window: globalThis.window,
  };
  const configuredAudioConfigs = [];

  class FakeVideoFrame { constructor(_c, i) { this.timestamp = i.timestamp; this.duration = i.duration; } close() {} }
  class FakeAudioData { constructor(i) { this.timestamp = i.timestamp; this.duration = 20_000; } close() {} }
  class FakeChunk {
    constructor(i) { this.type = i.type; this.timestamp = i.timestamp; this.duration = i.duration; this._d = i.data; this.byteLength = i.data.byteLength; }
    copyTo(dst) { new Uint8Array(dst.buffer, dst.byteOffset, dst.byteLength).set(this._d); }
  }
  class FakeVideoEncoder {
    static async isConfigSupported(cfg) {
      return { supported: cfg.codec === 'avc1.640028' || cfg.codec === 'vp09.00.41.08', config: cfg };
    }
    constructor(init) { this._init = init; this.encodeQueueSize = 0; this.state = 'unconfigured'; }
    configure() { this.state = 'configured'; }
    encode(f, o) {
      this._init.output(new FakeChunk({ type: o?.keyFrame ? 'key' : 'delta', timestamp: f.timestamp, duration: f.duration, data: new Uint8Array(128) }), {
        decoderConfig: { codec: 'avc1.640028', description: new Uint8Array([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 0, 1, 0, 0]) },
      });
    }
    async flush() {}
    close() { this.state = 'closed'; }
  }
  class FakeAudioEncoder {
    static async isConfigSupported(cfg) {
      // Stereo AAC supported, mono AAC REJECTED, mono Opus supported (triggers #4 container-mismatch reprobe!)
      if (cfg.codec === 'mp4a.40.2') return { supported: cfg.numberOfChannels === 2, config: cfg };
      if (cfg.codec === 'opus') return { supported: true, config: cfg };
      return { supported: false, config: cfg };
    }
    constructor(init) { this._init = init; this.encodeQueueSize = 0; this.state = 'unconfigured'; }
    configure(cfg) { configuredAudioConfigs.push(cfg); this.state = 'configured'; }
    encode(a) { this._init.output(new FakeChunk({ type: 'key', timestamp: a.timestamp, duration: a.duration, data: new Uint8Array(16) }), {}); }
    async flush() {}
    close() { this.state = 'closed'; }
  }

  try {
    globalThis.VideoEncoder = FakeVideoEncoder;
    globalThis.VideoFrame = FakeVideoFrame;
    globalThis.AudioEncoder = FakeAudioEncoder;
    globalThis.AudioData = FakeAudioData;
    globalThis.EncodedVideoChunk = FakeChunk;
    globalThis.EncodedAudioChunk = FakeChunk;
    globalThis.window = {};

    const sr = 48_000;
    const { pcm: ltcCh } = generateLtcPcm({
      sampleRate: sr,
      fps: 30,
      startTc: { hours: 1, minutes: 0, seconds: 10, frames: 0 },
      frameCount: 45,
      amplitudeDb: -3,
    });
    // 2-channel track (Ch 0 = mono music, Ch 1 = LTC) -> strips to 1-ch mono!
    const twoChPcm = offlineAudio.createOfflinePcmTrackFromChannels([new Float32Array(ltcCh.length), ltcCh], sr);

    const makeHosts = () => ({
      still: {
        renderer: {
          domElement: { width: 1280, height: 720 },
          getPixelRatio: () => 1, setPixelRatio: () => {}, setSize: () => {},
          getContext: () => ({ getParameter: () => 8192, MAX_TEXTURE_SIZE: 0x0d33, MAX_RENDERBUFFER_SIZE: 0x84e8, MAX_SAMPLES: 0x8d57 }),
        },
        container: { clientWidth: 1280, clientHeight: 720 },
        camera: { aspect: 16 / 9, updateProjectionMatrix: () => {} },
        post: null,
        getRenderSettings: () => ({ aa: 'fxaa', bloom: 'off', depthFx: false, contactAo: false, heroShadows: false }),
        getRenderTier: () => 'high', getPrefersReducedMotion: () => false, getBloomStrength: () => 0,
        getLinkedHighlight: () => null, isContextLost: () => false, setViewportHeight: () => {}, restoreViewport: () => {},
      },
      session: {
        disposed: false, webXrLease: null, offlineSession: false, rafId: null, elapsed: 0, standby: false,
        lastFrameTime: 0, deferredSceneTime: 0, lightingBeatPulse: 0, lightClockOffsetMs: 0,
        beamPhaseOffset: 0, washPhaseOffset: 0, motorPhaseOffset: 0, ledPhaseOffset: 0, pendingPreviewBeat: null,
        beamPhaseState: headMotion.createGroupPhaseState(), washPhaseState: headMotion.createGroupPhaseState(),
        laserSpeedPhaseOffsets: [], laserRotPhaseOffsets: [],
        previewFlashState: previewFlash.createPreviewFlashState(), audioModState: audioMod.createAudioModulationState(),
        blinderTungsten: opticsModel.createTungstenFilamentState(),
        isContextLost: () => false, setCaptureOutputInterlock: () => {}, startLoop: () => {}, renderOfflineFrame: () => true,
      },
    });

    // #3: Video-only export (`includeAudio: false`) STILL applies LTC show-time map (frame 0 -> 10,000 ms)
    const h1 = makeHosts();
    const videoOnlyTimes = [];
    const voRes = await offlineExport.runOfflineExport(
      {
        getOfflineSessionHost: () => h1.session,
        getStillHost: () => h1.still,
        getLiveInputBlockingReason: () => null,
        getAudioSourceSpec: () => ({ kind: 'pcm', track: twoChPcm, trackName: '2ch LTC' }),
        getOfflineLtc: () => ({
          config: { source: 'program-audio-channel', channel: 1, frameRate: 30 },
          timecodeOffsetMs: 3_600_000,
          freewheelMs: 1000,
        }),
        applyShowStateAtMs: (ms) => { videoOnlyTimes.push(ms); },
      },
      { resolution: '720p', fpsPreset: '30', durationMs: 500, includeAudio: false, destination: 'memory-blob', skipAutoDownload: true },
    );
    assert.equal(voRes.canceled, false);
    assert.equal(voRes.audioMode, 'none');
    assert.ok(Math.abs(videoOnlyTimes[0] - 10_000) < 8, `Video-only export must still map LTC frame 0 to ~10000ms, got ${videoOnlyTimes[0]}`);

    // #4: 2-ch file (initial probe assumes 2ch stereo AAC -> MP4) strips to 1-ch mono where mono AAC is rejected:
    // MUST NOT configure rejected mono AAC; falls back cleanly to wav-sidecar inside MP4!
    const h2 = makeHosts();
    const fakeFile = new Uint8Array(await makeWavBlob(2, sr, twoChPcm.length).arrayBuffer());
    const savedOac = globalThis.OfflineAudioContext;
    globalThis.OfflineAudioContext = class {
      async decodeAudioData() {
        return {
          sampleRate: sr,
          length: twoChPcm.length,
          numberOfChannels: 2,
          getChannelData: (c) => twoChPcm.channels[c],
        };
      }
    };
    try {
      const fbRes = await offlineExport.runOfflineExport(
        {
          getOfflineSessionHost: () => h2.session,
          getStillHost: () => h2.still,
          getLiveInputBlockingReason: () => null,
          getAudioSourceSpec: () => ({ kind: 'file', source: fakeFile, trackName: '2ch.wav', bpm: 120 }),
          getOfflineLtc: () => ({
            config: { source: 'program-audio-channel', channel: 1, frameRate: 30 },
            timecodeOffsetMs: 3_600_000,
            freewheelMs: 1000,
          }),
        },
        { resolution: '720p', fpsPreset: '30', durationMs: 500, includeAudio: true, destination: 'memory-blob', skipAutoDownload: true },
      );
      assert.equal(fbRes.canceled, false);
      assert.equal(fbRes.container, 'mp4');
      assert.equal(fbRes.audioMode, 'wav-sidecar', 'Must fall back to wav-sidecar when mono AAC is rejected on opened MP4');
      assert.ok(fbRes.wavSidecarBlob, 'Synchronized WAV sidecar blob emitted');
      assert.equal(configuredAudioConfigs.length, 0, 'Must NEVER configure rejected mono AAC AudioEncoder');
    } finally {
      globalThis.OfflineAudioContext = savedOac;
    }
  } finally {
    globalThis.VideoEncoder = savedGlobals.VideoEncoder;
    globalThis.VideoFrame = savedGlobals.VideoFrame;
    globalThis.AudioEncoder = savedGlobals.AudioEncoder;
    globalThis.AudioData = savedGlobals.AudioData;
    globalThis.EncodedVideoChunk = savedGlobals.EncodedVideoChunk;
    globalThis.EncodedAudioChunk = savedGlobals.EncodedAudioChunk;
    globalThis.window = savedGlobals.window;
  }
});

/** Build a tiny valid multi-channel RIFF/WAVE File/Blob for R2-1 / R2-2 live channel-count & AudioEngine tests. */
function makeWavBlob(channels, sampleRate = 48_000, frames = 64) {
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const str = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataBytes, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, channels, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * blockAlign, true); v.setUint16(32, blockAlign, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, dataBytes, true);
  return new File([buf], `test-${channels}ch.wav`, { type: 'audio/wav' });
}

test('F5 QA-R2 #R2-1..R2-5: real AudioEngine file replacement stays separated, 3/4-ch WAV preserves all program channels, addModule abort leaks 0 nodes, pending-start configure applies, and repeated stop awaits teardown', async () => {
  const audioEngineMod = await compiler.ssrLoadModule('/src/audio/AudioEngine.ts');
  const saved = {
    AudioContext: globalThis.AudioContext,
    AudioWorkletNode: globalThis.AudioWorkletNode,
    Audio: globalThis.Audio,
    navigator: globalThis.navigator,
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
  };

  class TrackNode {
    constructor(name, channels = 2) {
      this.name = name;
      this.channelCount = channels;
      this.channelInterpretation = 'speakers';
      this.edges = [];
    }
    connect(dest, outIdx = 0, inIdx = 0) {
      this.edges.push({ dest, outIdx, inIdx });
      return dest;
    }
    disconnect(dest) {
      if (!dest) this.edges = [];
      else this.edges = this.edges.filter((e) => e.dest !== dest);
    }
  }

  let delayAddModule = null;
  let delayClose = null;
  const createdWorklets = [];
  const workletPosts = [];
  const createdElements = [];

  class MockAudioEl {
    constructor() {
      this.readyState = 4;
      this.duration = 10;
      this.currentTime = 0;
      this.paused = true;
      this.ended = false;
      this.loop = true;
      this.muted = false;
      this.preload = 'auto';
      this._src = '';
      createdElements.push(this);
    }
    set src(v) { this._src = v; }
    get src() { return this._src; }
    addEventListener() {}
    removeEventListener() {}
    removeAttribute() {}
    load() {}
    pause() { this.paused = true; }
    async play() { this.paused = false; }
  }

  class MockCtx {
    constructor() {
      this.sampleRate = 48_000;
      this.state = 'running';
      this.currentTime = 0;
      this.destination = new TrackNode('destination', 2);
      this.audioWorklet = {
        addModule: async () => {
          if (delayAddModule) await delayAddModule();
        },
      };
    }
    async resume() { this.state = 'running'; }
    createGain() { const g = new TrackNode('gain', 2); g.gain = { value: 1 }; return g; }
    createAnalyser() { const a = new TrackNode('analyser', 2); a.fftSize = 512; a.frequencyBinCount = 256; a.getByteFrequencyData = () => {}; return a; }
    createChannelSplitter(n) { return new TrackNode(`splitter(${n})`, n); }
    createChannelMerger(n) { return new TrackNode(`merger(${n})`, n); }
    createMediaElementSource() { return new TrackNode('mediaElSrc', 2); } // Fixed to 2 like real browser spec!
    createMediaStreamSource() { return new TrackNode('streamSrc', 2); }
    getOutputTimestamp() { return { contextTime: 1, performanceTime: 1000 }; }
    async close() {
      if (this.state === 'closed') return;
      if (delayClose) await delayClose();
      this.state = 'closed';
    }
  }

  class MockWorklet extends TrackNode {
    constructor(_ctx, _name, opts) {
      super('worklet', opts?.channelCount ?? 1);
      this.initOpts = opts;
      this.port = {
        onmessage: null,
        postMessage: (m) => workletPosts.push(m),
      };
      createdWorklets.push(this);
    }
  }

  try {
    globalThis.AudioContext = MockCtx;
    globalThis.AudioWorkletNode = MockWorklet;
    globalThis.Audio = MockAudioEl;
    URL.createObjectURL = () => 'blob:mock';
    URL.revokeObjectURL = () => {};

    // R2-1 & R2-2: Real AudioEngine.loadFileSource() with 3-channel [LTC, L, R] WAV (channel 0 = LTC),
    // then replace with 4-channel [L, R, LTC, Aux] WAV while armed (NO explicit channelCount override!).
    const ae = new audioEngineMod.AudioEngine();
    const wav3 = makeWavBlob(3);
    await ae.loadFileSource(wav3, false);
    const graph1 = ae.getOfflineAudioInfo().ltcGraph;
    assert.ok(graph1 && graph1.file === wav3);
    const sess = await ltcHostClock.startLtcLiveSession({
      source: 'program-audio-channel',
      channel: 0, // [LTC, music L, music R]
      frameRate: 30,
      programAudioGraph: graph1,
      onFrame: () => {},
    });
    // Verify 3-ch media with LTC ch 0 routes BOTH music ch 1 & ch 2 (NOT [1, 1]!)
    assert.equal(graph1.node.edges.some((e) => e.dest === graph1.masterGain), false);
    const sp1 = graph1.node.edges[0].dest;
    assert.equal(sp1.channelCount, 3, '3-ch WAV splitter must be sized to actual 3 channels, not AudioNode.channelCount=2');
    const m1 = sp1.edges.filter((e) => e.dest.name.startsWith('merger')).map((e) => e.outIdx);
    assert.deepEqual(m1, [1, 2], '3-ch [LTC, L, R] routes both music channels 1 & 2');

    // Load replacement 4-ch WAV while armed -> AudioEngine MUST route through separator, NEVER directly to masterGain!
    const wav4 = makeWavBlob(4);
    await ae.loadFileSource(wav4, false);
    // Allow microtask for async WAV header probe on replacement file
    await new Promise((r) => setTimeout(r, 15));
    const graph2 = ae.getOfflineAudioInfo().ltcGraph;
    assert.notEqual(graph2.node, graph1.node);
    assert.equal(graph2.node.edges.some((e) => e.dest === graph2.masterGain), false, 'Replacement file must NEVER connect directly to masterGain');
    const sp2 = graph2.node.edges[0]?.dest;
    assert.ok(sp2 && sp2.name === 'splitter(4)', `Replacement 4-ch file must use splitter(4), got ${sp2?.name}`);
    // Rewire LTC to channel 2 on 4-ch file -> music routes [0, 1, 3] (ch 3 preserved!)
    sess.configure({ channel: 2 });
    const sp2b = graph2.node.edges[0].dest;
    assert.deepEqual(
      sp2b.edges.filter((e) => e.dest.name.startsWith('merger')).map((e) => e.outIdx),
      [0, 1, 3],
      '4-ch file with LTC ch 2 routes all non-LTC channels [0, 1, 3]',
    );
    await sess.stop();
    // Stop restores current replacement node -> masterGain
    assert.equal(graph2.node.edges.some((e) => e.dest === graph2.masterGain), true);

    // R2-3: Aborting while addModule() is pending must NOT leak any AudioWorkletNode or sink on shared context
    let releaseAddModule;
    delayAddModule = () => new Promise((r) => { releaseAddModule = r; });
    const workletCountBefore = createdWorklets.length;
    const sharedCtx = new MockCtx();
    const ac3 = new AbortController();
    const p3 = ltcHostClock.startLtcLiveSession({
      source: 'program-audio-channel',
      channel: 0,
      frameRate: 30,
      programAudioGraph: { ctx: sharedCtx, node: new TrackNode('src', 2), masterGain: new TrackNode('m', 2), channelCount: 2 },
      signal: ac3.signal,
      onFrame: () => {},
    });
    await new Promise((r) => setTimeout(r, 10));
    ac3.abort();
    releaseAddModule();
    await assert.rejects(() => p3, /AbortError|cancel/i);
    assert.equal(createdWorklets.length, workletCountBefore, 'Aborting during addModule must not create/connect a worklet node');
    delayAddModule = null;
    await sharedCtx.close();

    // R2-4: Configure changes during pending getUserMedia MUST be applied to the created receiver
    let releaseGum;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { mediaDevices: { getUserMedia: () => new Promise((r) => { releaseGum = r; }) } },
    });
    workletPosts.length = 0;
    let uiSt = null;
    const ctrl = ltcHostClock.createLtcLiveController({
      isShowControlEnabled: () => true,
      getDefaultFrameRate: () => 30,
      onTimecode: () => {},
      onState: (s) => { uiSt = s; },
    });
    const start4 = ctrl.setEnabled(true, { source: 'external-input', channel: 0, frameRate: 30, latencyCompensationMs: 0 });
    await new Promise((r) => setTimeout(r, 10));
    ctrl.configure({ channel: 2, frameRate: 25, latencyCompensationMs: 100 });
    releaseGum({ getTracks: () => [{ stop: () => {} }] });
    await start4;
    assert.equal(uiSt.enabled, true);
    assert.equal(uiSt.config.channel, 2);
    assert.equal(uiSt.config.frameRate, 25);
    assert.equal(uiSt.config.latencyCompensationMs, 100);
    assert.ok(
      workletPosts.some((m) => m.type === 'config' && m.channel === 2 && m.frameRate === 25),
      `Pending configure during startup must be posted to worklet, got ${JSON.stringify(workletPosts)}`,
    );

    // R2-5: Repeated stop() calls while AudioContext.close() is delayed MUST keep busy=true until close() resolves
    let releaseClose;
    delayClose = () => new Promise((r) => { releaseClose = r; });
    const stopA = ctrl.stop();
    const stopB = ctrl.stop();
    let stopBResolved = false;
    void stopB.then(() => { stopBResolved = true; });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(stopBResolved, false, 'Second stop() must wait for in-flight teardown promise');
    assert.equal(uiSt.busy, true, 'busy must remain true until AudioContext.close() actually completes');
    assert.equal(uiSt.phase, 'stopping');
    releaseClose();
    await Promise.all([stopA, stopB]);
    assert.equal(uiSt.busy, false);
    assert.equal(uiSt.phase, 'off');
    delayClose = null;
    ae.dispose();
  } finally {
    globalThis.AudioContext = saved.AudioContext;
    globalThis.AudioWorkletNode = saved.AudioWorkletNode;
    globalThis.Audio = saved.Audio;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: saved.navigator });
    URL.createObjectURL = saved.createObjectURL;
    URL.revokeObjectURL = saved.revokeObjectURL;
  }
});

test('F5 QA-R3 #R3-1..R3-6: startup file swap separation, PCM/concurrency decode cap, stop mid-probe restore, reused-element swap, failed restart teardown guard, and worklet processor stop', async () => {
  const audioEngineMod = await compiler.ssrLoadModule('/src/audio/AudioEngine.ts');
  const saved = {
    AudioContext: globalThis.AudioContext,
    AudioWorkletNode: globalThis.AudioWorkletNode,
    Audio: globalThis.Audio,
    navigator: globalThis.navigator,
    URLCreate: URL.createObjectURL,
    URLRevoke: URL.revokeObjectURL,
    AudioWorkletProcessor: globalThis.AudioWorkletProcessor,
    registerProcessor: globalThis.registerProcessor,
    sampleRate: globalThis.sampleRate,
    currentFrame: globalThis.currentFrame,
  };

  let delayAddModule = null;
  let delayClose = null;
  let decodeCalls = 0;
  let activeDecodes = 0;
  let maxConcurrentDecodes = 0;
  let decodeImpl = null;
  const splitters = [];
  const mergers = [];
  const workletPosts = [];
  const workletCloses = [];

  class FakeNode {
    constructor(kind, meta = {}) {
      this.kind = kind;
      this.meta = meta;
      this.conns = [];
      this.channelCount = 2;
    }
    connect(dest, outIdx = 0, inIdx = 0) {
      this.conns.push({ dest, outIdx, inIdx });
      return dest;
    }
    disconnect(dest) {
      if (dest) this.conns = this.conns.filter((c) => c.dest !== dest);
      else this.conns = [];
    }
  }

  class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.sampleRate = 48_000;
      this.currentTime = 0;
      this.destination = new FakeNode('destination');
      this.audioWorklet = {
        addModule: async () => {
          if (delayAddModule) await delayAddModule();
        },
      };
    }
    async resume() { this.state = 'running'; }
    async close() {
      if (delayClose) await delayClose();
      this.state = 'closed';
    }
    createGain() {
      const g = new FakeNode('gain');
      g.gain = { value: 1, setTargetAtTime: () => {} };
      return g;
    }
    createAnalyser() {
      const a = new FakeNode('analyser');
      a.fftSize = 256;
      a.smoothingTimeConstant = 0.8;
      a.frequencyBinCount = 128;
      a.getByteFrequencyData = () => {};
      return a;
    }
    createMediaElementSource(el) { return new FakeNode('media-el', { el }); }
    createMediaStreamSource(stream) { return new FakeNode('media-stream', { stream }); }
    createChannelSplitter(n) {
      const s = new FakeNode('splitter', { n });
      splitters.push(s);
      return s;
    }
    createChannelMerger(n) {
      const m = new FakeNode('merger', { n });
      mergers.push(m);
      return m;
    }
    async decodeAudioData(buf) {
      decodeCalls++;
      activeDecodes++;
      if (activeDecodes > maxConcurrentDecodes) maxConcurrentDecodes = activeDecodes;
      try {
        if (decodeImpl) return await decodeImpl(buf);
        return { numberOfChannels: 2 };
      } finally {
        activeDecodes--;
      }
    }
  }

  class FakeAudioWorkletNode extends FakeNode {
    constructor(ctx, name, opts) {
      super('worklet', { name, opts });
      this.port = {
        onmessage: null,
        postMessage: (m) => { workletPosts.push(m); },
        close: () => { workletCloses.push(this); },
      };
    }
  }

  class FakeAudioElement {
    constructor() {
      this.paused = true;
      this.ended = false;
      this.seeking = false;
      this.currentTime = 0;
      this.duration = 4;
      this.readyState = 4;
      this.src = '';
    }
    addEventListener(ev, fn) {
      if (ev === 'loadedmetadata') queueMicrotask(fn);
    }
    removeEventListener() {}
    removeAttribute() {}
    load() {}
    pause() { this.paused = true; }
    async play() { this.paused = false; }
  }

  globalThis.AudioContext = FakeAudioContext;
  globalThis.AudioWorkletNode = FakeAudioWorkletNode;
  globalThis.Audio = FakeAudioElement;
  URL.createObjectURL = () => 'blob:fake-r3';
  URL.revokeObjectURL = () => {};

  try {
    // R3-1: Replacing file via real AudioEngine while addModule() is pending MUST separate file B & never attach stale file A
    const ae = new audioEngineMod.AudioEngine();
    const wavA = makeWavBlob(2);
    await ae.loadFileSource(wavA);
    const graphA = ae.getOfflineAudioInfo().ltcGraph;
    const nodeA = graphA.node;

    let releaseAddModule;
    delayAddModule = () => new Promise((r) => { releaseAddModule = r; });
    const startPromise = ltcHostClock.startLtcLiveSession({
      source: 'program-audio-channel',
      channel: 0,
      frameRate: 30,
      programAudioGraph: graphA,
      onFrame: () => {},
    });
    // R7-2: Initial program source MUST be muted synchronously BEFORE addModule() resolves so raw LTC never leaks during startup!
    assert.equal(nodeA.conns.some((c) => c.dest === graphA.masterGain), false, 'R7-2: initial file A must be disconnected from masterGain synchronously during startup');
    await new Promise((r) => setTimeout(r, 10));
    const wavB = makeWavBlob(3);
    await ae.loadFileSource(wavB);
    const graphB = ae.getOfflineAudioInfo().ltcGraph;
    const nodeB = graphB.node;
    assert.notEqual(nodeB, nodeA);
    assert.equal(nodeB.conns.some((c) => c.dest === graphB.masterGain), false, 'R3-1: file B must never connect directly to masterGain during startup');

    releaseAddModule();
    delayAddModule = null;
    const sess1 = await startPromise;
    assert.equal(nodeA.conns.some((c) => c.dest.kind === 'splitter'), false, 'R3-1: obsolete file A must not get a splitter');
    assert.equal(nodeB.conns.some((c) => c.dest.kind === 'splitter'), true, 'R3-1: current file B must be attached to splitter');
    assert.equal(splitters[splitters.length - 1].meta.n, 3, 'R3-1: splitter width must match replacement file B (3 ch)');

    // R3-4: Reused-element swap via real AudioEngine.loadDemoTrack(..., reuseUnlockedElement=true) must re-probe, rewire 4 ch, and reset decoder
    const wav4 = makeWavBlob(4);
    const postsBeforeSwap = workletPosts.length;
    await ae.loadDemoTrack(
      wav4,
      { id: 'act2', title: 'Act 2', bpm: 120, firstDownbeatMs: 0, timeline: { totalSteps: 64, sections: [] } },
      undefined,
      undefined,
      undefined,
      true,
    );
    await new Promise((r) => setTimeout(r, 15));
    const graphAfterSwap = ae.getOfflineAudioInfo().ltcGraph;
    assert.equal(graphAfterSwap.node, nodeB, 'R3-4: reused-element swap must keep the same MediaElementAudioSourceNode');
    assert.equal(nodeB.conns.some((c) => c.dest === graphAfterSwap.masterGain), false, 'R3-4: reused node must not connect directly to masterGain');
    assert.equal(splitters[splitters.length - 1].meta.n, 4, 'R3-4: splitter must rewire to 4 channels on reused-element swap');
    assert.equal(mergers[mergers.length - 1].meta.n, 3, 'R3-4: merger must keep 3 non-LTC channels on 4-ch reused-element swap');
    assert.ok(
      workletPosts.slice(postsBeforeSwap).some((m) => m.type === 'config' && m.reset === true),
      'R3-4: reused-element swap must reset worklet decoder state',
    );

    // R3-2 & R4-1: Strict 32-ch worst-case PCM budget + unknown-duration rejection + zero-decode MP3 & MP4/esds probes
    const probeCtx = new FakeAudioContext();
    decodeCalls = 0;
    // (a) 55 MiB opaque file, 57 KiB unknown-duration opaque file, and 40s opaque file (40*48k*32*4 > 32 MiB) MUST all reject with 0 decodeAudioData() calls
    const opaqueBig = { size: 55 * 1024 * 1024, slice: () => new Blob([new Uint8Array(64)]), arrayBuffer: async () => new ArrayBuffer(64) };
    assert.equal(await ltcHostClock.detectMediaChannelCount(opaqueBig, probeCtx), null);
    const opaqueUnknownDur = new Blob([new Uint8Array(57_505)], { type: 'audio/mp4' });
    assert.equal(await ltcHostClock.detectMediaChannelCount(opaqueUnknownDur, probeCtx), null, 'R4-1: unknown-duration opaque blob must never call decodeAudioData');
    const fortySecOpaque = new Blob([new Uint8Array(128)], { type: 'audio/mp4' });
    assert.equal(await ltcHostClock.detectMediaChannelCount(fortySecOpaque, probeCtx, undefined, 40), null, 'R4-1: 40s opaque blob (32-ch worst-case > 32 MiB) must never call decodeAudioData');
    assert.equal(decodeCalls, 0, 'R4-1: none of the unbounded fallback probes may invoke decodeAudioData');

    // (b) Valid MP3 frames & valid ISO-BMFF MP4/M4A with 6-ch AAC esds resolve via zero-decode header probes
    const mp3Bytes = new Uint8Array(1024);
    mp3Bytes.set([0xff, 0xfb, 0x90, 0x00], 0);
    mp3Bytes.set([0xff, 0xfb, 0x90, 0x00], 417);
    assert.equal(await ltcHostClock.detectMediaChannelCount(new Blob([mp3Bytes], { type: 'audio/mpeg' }), probeCtx), 2);
    // Minimal MP4 box builder: ftyp + moov(trak(mdia(hdlr:'soun', minf(stbl(stsd(mp4a ch=2 + esds chCfg=6))))))
    const mp4Box = (type, payload) => {
      const out = new Uint8Array(8 + payload.length);
      const dv = new DataView(out.buffer);
      dv.setUint32(0, out.length, false);
      for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
      out.set(payload, 8);
      return out;
    };
    const concat = (...arrs) => {
      const len = arrs.reduce((a, b) => a + b.length, 0);
      const out = new Uint8Array(len);
      let p = 0;
      for (const a of arrs) { out.set(a, p); p += a.length; }
      return out;
    };
    // AudioSpecificConfig: AOT=2 (00010), freqIdx=3 48kHz (0011), chCfg=6 (0110) => 0x11 0xB0
    const esds = mp4Box('esds', new Uint8Array([0, 0, 0, 0, 0x03, 0x19, 0, 0, 0, 0x04, 0x11, 0x40, 0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x05, 0x02, 0x11, 0xb0]));
    const mp4aPayload = new Uint8Array(28);
    new DataView(mp4aPayload.buffer).setUint16(16, 2, false); // stsd says 2, esds says 6 (5.1)
    const mp4a = mp4Box('mp4a', concat(mp4aPayload, esds));
    const stsd = mp4Box('stsd', concat(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]), mp4a));
    const hdlr = mp4Box('hdlr', concat(new Uint8Array(8), new TextEncoder().encode('soun'), new Uint8Array(12)));
    const mp4File = concat(
      mp4Box('ftyp', new TextEncoder().encode('M4A \0\0\0\0')),
      mp4Box('moov', mp4Box('trak', mp4Box('mdia', concat(hdlr, mp4Box('minf', mp4Box('stbl', stsd)))))),
    );
    assert.equal(await ltcHostClock.detectMediaChannelCount(new Blob([mp4File], { type: 'audio/mp4' }), probeCtx), 6, 'R4-1: 6-ch AAC MP4 resolves exact channel count via zero-decode box walk');
    assert.equal(decodeCalls, 0, 'R4-1: valid MP3 & 6-ch MP4 must resolve without calling decodeAudioData');

    // R5-1: 6-ch AAC with Program Config Element (esds channelConfiguration = 0) & stsd placeholder channelcount = 2
    // MUST NOT return fake stereo (2); with short finite duration it uses bounded decodeAudioData (6), and with long duration rejects (null).
    const esdsPce = mp4Box('esds', new Uint8Array([0, 0, 0, 0, 0x03, 0x19, 0, 0, 0, 0x04, 0x11, 0x40, 0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x05, 0x02, 0x11, 0x80]));
    const mp4aPce = mp4Box('mp4a', concat(mp4aPayload, esdsPce));
    const stsdPce = mp4Box('stsd', concat(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]), mp4aPce));
    const mp4PceFile = new Blob([concat(
      mp4Box('ftyp', new TextEncoder().encode('M4A \0\0\0\0')),
      mp4Box('moov', mp4Box('trak', mp4Box('mdia', concat(hdlr, mp4Box('minf', mp4Box('stbl', stsdPce)))))),
    )], { type: 'audio/mp4' });
    decodeCalls = 0;
    assert.equal(await ltcHostClock.detectMediaChannelCount(mp4PceFile, probeCtx, undefined, 40), null, 'R5-1: 40s AAC-PCE must NOT return placeholder stsd=2 and must reject over-budget decode');
    assert.equal(decodeCalls, 0);
    decodeImpl = async () => ({ numberOfChannels: 6 });
    assert.equal(await ltcHostClock.detectMediaChannelCount(mp4PceFile, probeCtx, undefined, 4), 6, 'R5-1: short 4s AAC-PCE must fall back to bounded decodeAudioData and return exact 6 channels');
    assert.equal(decodeCalls, 1);
    decodeImpl = null;

    // R6-2: QuickTime version-2 `lpcm` sample entry stores `always3` at +24, float64 sampleRate at +40..47,
    // and authoritative `numAudioChannels` at +48..51; must return 6 (not legacy 3) and reject truncated v2!
    const lpcmV2Payload = new Uint8Array(64); // 8-byte box hdr + 64-byte payload = 72-byte v2 entry
    const lpcmV2Dv = new DataView(lpcmV2Payload.buffer);
    lpcmV2Dv.setUint16(8, 2, false);          // entryStart + 16: version = 2
    lpcmV2Dv.setUint16(16, 3, false);         // entryStart + 24: always3 = 3 (legacy field, NOT channels!)
    lpcmV2Dv.setUint32(28, 72, false);        // entryStart + 36: sizeOfStructOnly = 72
    lpcmV2Dv.setFloat64(32, 48_000, false);   // entryStart + 40..47: audioSampleRate = 48000.0
    lpcmV2Dv.setUint32(40, 6, false);         // entryStart + 48..51: numAudioChannels = 6
    const lpcmV2 = mp4Box('lpcm', lpcmV2Payload);
    const stsdLpcmV2 = mp4Box('stsd', concat(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]), lpcmV2));
    const qtV2File = new Blob([concat(
      mp4Box('ftyp', new TextEncoder().encode('qt  \0\0\0\0')),
      mp4Box('moov', mp4Box('trak', mp4Box('mdia', concat(hdlr, mp4Box('minf', mp4Box('stbl', stsdLpcmV2)))))),
    )], { type: 'video/quicktime' });
    decodeCalls = 0;
    assert.equal(await ltcHostClock.detectMediaChannelCount(qtV2File, probeCtx), 6, 'R6-2: QuickTime v2 lpcm must read numAudioChannels at +48 (6), never always3 (3)');
    const truncV2 = mp4Box('lpcm', lpcmV2Payload.subarray(0, 40)); // truncated < 72 bytes
    const stsdTruncV2 = mp4Box('stsd', concat(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]), truncV2));
    const qtTruncV2 = new Blob([concat(
      mp4Box('ftyp', new TextEncoder().encode('qt  \0\0\0\0')),
      mp4Box('moov', mp4Box('trak', mp4Box('mdia', concat(hdlr, mp4Box('minf', mp4Box('stbl', stsdTruncV2)))))),
    )], { type: 'video/quicktime' });
    assert.equal(await ltcHostClock.detectMediaChannelCount(qtTruncV2, probeCtx), null, 'R6-2: truncated QuickTime v2 lpcm must return null, never legacy always3');
    // R7-3: Truncated version-0 `lpcm` entry (< 36 bytes, e.g. 28 bytes with channelcount=6 at +24) MUST be rejected!
    const truncV0Payload = new Uint8Array(20); // 8-byte box hdr + 20-byte payload = 28 bytes (< 36)
    const truncV0Dv = new DataView(truncV0Payload.buffer);
    truncV0Dv.setUint16(8, 0, false);  // entryStart + 16: version = 0
    truncV0Dv.setUint16(16, 6, false); // entryStart + 24: channelcount = 6
    const stsdTruncV0 = mp4Box('stsd', concat(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]), mp4Box('lpcm', truncV0Payload)));
    const qtTruncV0 = new Blob([concat(
      mp4Box('ftyp', new TextEncoder().encode('qt  \0\0\0\0')),
      mp4Box('moov', mp4Box('trak', mp4Box('mdia', concat(hdlr, mp4Box('minf', mp4Box('stbl', stsdTruncV0)))))),
    )], { type: 'video/quicktime' });
    assert.equal(await ltcHostClock.detectMediaChannelCount(qtTruncV0, probeCtx), null, 'R7-3: truncated version-0 lpcm (< 36 B) must return null');
    assert.equal(decodeCalls, 0);

    // R5-2: Reused-element swap (`loadDemoTrack(..., reuseUnlockedElement=true)`) with a FALLBACK-ONLY 4s file
    // must mute immediately, await metadata duration, invoke bounded decodeAudioData, and attach splitter/merger cleanly!
    decodeCalls = 0;
    decodeImpl = async () => ({ numberOfChannels: 3 });
    const fallbackSwapFile = new File([new Uint8Array(64).fill(0xaa)], 'reused-fallback.m4a', { type: 'audio/mp4' });
    await ae.loadDemoTrack(
      fallbackSwapFile,
      { id: 'act3', title: 'Act 3', bpm: 120, firstDownbeatMs: 0, timeline: { totalSteps: 64, sections: [] } },
      undefined,
      undefined,
      undefined,
      true,
    );
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(decodeCalls, 1, 'R5-2: reused-element swap of fallback-only 4s file must pass finite duration and decode once');
    assert.equal(nodeB.conns.some((c) => c.dest.kind === 'splitter'), true, 'R5-2: reused-element fallback file must NOT stay muted after metadata loads');
    assert.equal(splitters[splitters.length - 1].meta.n, 3, 'R5-2: splitter must match decoded 3-ch fallback layout');
    decodeImpl = null;

    // R6-1: Fallback-only reused-element swap whose play()/metadata finishes AFTER addModule() completes during startup
    // MUST wait for the follow-up duration notification instead of failing startup and restoring direct masterGain!
    const aeR6 = new audioEngineMod.AudioEngine();
    await aeR6.loadFileSource(makeWavBlob(2));
    const graphR6 = aeR6.getOfflineAudioInfo().ltcGraph;
    const reusedNodeR6 = graphR6.node;
    const origPlay = FakeAudioElement.prototype.play;
    let releaseSwapPlay;
    FakeAudioElement.prototype.play = function () {
      return new Promise((resolve) => {
        releaseSwapPlay = () => {
          this.paused = false;
          this.duration = 4;
          resolve();
        };
      });
    };
    let releaseAddR6;
    delayAddModule = () => new Promise((r) => { releaseAddR6 = r; });
    decodeCalls = 0;
    decodeImpl = async () => ({ numberOfChannels: 3 });
    try {
      const startR6 = ltcHostClock.startLtcLiveSession({
        source: 'program-audio-channel',
        channel: 0,
        frameRate: 30,
        programAudioGraph: graphR6,
        onFrame: () => {},
      });
      await new Promise((r) => setTimeout(r, 10));
      // Initiate reused-element swap to fallback-only file while addModule() is still pending
      const swapR6 = aeR6.loadDemoTrack(
        new File([new Uint8Array(64).fill(0xbb)], 'startup-swap-fallback.m4a', { type: 'audio/mp4' }),
        { id: 'act4', title: 'Act 4', bpm: 120, firstDownbeatMs: 0, timeline: { totalSteps: 64, sections: [] } },
        undefined,
        undefined,
        undefined,
        true,
      );
      await new Promise((r) => setTimeout(r, 10));
      // Complete addModule() BEFORE swap metadata/play finishes!
      releaseAddR6();
      delayAddModule = null;
      // R7-1: Session resolves in muted pending state with routing hook retained (never timing out into direct audio!)
      const sessR6 = await startR6;
      assert.equal(sessR6.active, true);
      assert.equal(reusedNodeR6.conns.some((c) => c.dest === graphR6.masterGain), false, 'R7-1/R6-1: reused node must stay muted with no timeout leak while awaiting swap metadata');
      assert.equal(decodeCalls, 0);
      // Now complete swap play()/metadata (even arbitrarily later) -> follow-up route triggers decode & attaches splitter!
      releaseSwapPlay();
      await swapR6;
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(decodeCalls, 1, 'R7-1/R6-1: follow-up metadata notification must decode once and separate');
      assert.equal(reusedNodeR6.conns.some((c) => c.dest === graphR6.masterGain), false, 'R7-1/R6-1: node must NEVER leak directly to masterGain');
      assert.equal(reusedNodeR6.conns.some((c) => c.dest.kind === 'splitter'), true, 'R7-1/R6-1: node must attach through separator after metadata completes');
      assert.equal(splitters[splitters.length - 1].meta.n, 3);
      await sessR6.stop();
      assert.equal(reusedNodeR6.conns.some((c) => c.dest === graphR6.masterGain), true, 'R7-1/R6-1: stop restores direct connection');

      // R8-1: Initiate reused-element swap BEFORE arming (element.duration = NaN while metadata pending), THEN arm LTC!
      // ltcGraph.durationSec must preserve NaN so startup enters muted pending state and separates once metadata resolves.
      decodeCalls = 0;
      const swapR8 = aeR6.loadDemoTrack(
        new File([new Uint8Array(64).fill(0xcc)], 'pre-arm-swap-fallback.m4a', { type: 'audio/mp4' }),
        { id: 'act5', title: 'Act 5', bpm: 120, firstDownbeatMs: 0, timeline: { totalSteps: 64, sections: [] } },
        undefined,
        undefined,
        undefined,
        true,
      );
      // Simulate real HTMLMediaElement src-setter resetting duration to NaN before loadedmetadata
      aeR6.activeFile.element.duration = NaN;
      const infoR8 = aeR6.getOfflineAudioInfo();
      assert.equal(infoR8.durationSec, undefined, 'R8-1: outer durationSec stays normalized undefined when NaN');
      assert.equal(Number.isNaN(infoR8.ltcGraph.durationSec), true, 'R8-1: ltcGraph.durationSec preserves pending NaN');
      const sessR8 = await ltcHostClock.startLtcLiveSession({
        source: 'program-audio-channel',
        channel: 0,
        frameRate: 30,
        programAudioGraph: infoR8.ltcGraph,
        onFrame: () => {},
      });
      assert.equal(sessR8.active, true);
      assert.equal(reusedNodeR6.conns.some((c) => c.dest === infoR8.ltcGraph.masterGain), false, 'R8-1: pre-arm swap stays muted while awaiting metadata');
      assert.equal(decodeCalls, 0);
      releaseSwapPlay();
      await swapR8;
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(decodeCalls, 1, 'R8-1: metadata arrival triggers bounded decode once');
      assert.equal(reusedNodeR6.conns.some((c) => c.dest === infoR8.ltcGraph.masterGain), false, 'R8-1: never leaks direct audio after metadata');
      assert.equal(reusedNodeR6.conns.some((c) => c.dest.kind === 'splitter'), true, 'R8-1: attaches separator after metadata completes');
      await sessR8.stop();
      assert.equal(reusedNodeR6.conns.some((c) => c.dest === infoR8.ltcGraph.masterGain), true, 'R8-1: disarm restores direct audio');
    } finally {
      FakeAudioElement.prototype.play = origPlay;
      delayAddModule = null;
      decodeImpl = null;
      aeR6.dispose();
    }

    // (c) 8 rapid opaque replacements must serialize/coalesce so maxConcurrentDecodes === 1 and total decode calls <= 2
    decodeCalls = 0;
    activeDecodes = 0;
    maxConcurrentDecodes = 0;
    const decodeResolvers = [];
    decodeImpl = () => new Promise((r) => { decodeResolvers.push(() => r({ numberOfChannels: 3 })); });
    // First replacement enters decodeAudioData() and blocks inside it
    await ae.loadFileSource(new File([new Uint8Array(64).fill(1)], 'track-0.m4a', { type: 'audio/mp4' }));
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(decodeCalls, 1, 'R3-2: first opaque replacement starts 1 decodeAudioData call');
    // Now fire 7 more rapid replacements while #1 is STILL blocked in decodeAudioData()
    for (let i = 1; i < 8; i++) {
      const opaqueSmall = new File([new Uint8Array(64).fill(i + 1)], `track-${i}.m4a`, { type: 'audio/mp4' });
      await ae.loadFileSource(opaqueSmall);
    }
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(maxConcurrentDecodes, 1, 'R3-2: rapid replacements must NEVER run concurrent decodeAudioData calls');
    assert.equal(decodeCalls, 1, 'R3-2: only 1 probe may run while 7 subsequent replacements wait/coalesce');
    // Release first probe -> only the 8th (latest) replacement runs next!
    decodeResolvers.shift()();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(maxConcurrentDecodes, 1);
    assert.equal(decodeCalls, 2, 'R3-2: 8 rapid replacements must coalesce to exactly 2 total decodeAudioData calls (first + latest)');

    // R3-3 & R4-2: Stopping RX mid-probe restores latest node->masterGain SYNCHRONOUSLY while keeping stop() pending until decode settles!
    const latestGraph = ae.getOfflineAudioInfo().ltcGraph;
    const latestNode = latestGraph.node;
    let sess1Stopped = false;
    const stopSess1P = sess1.stop().then(() => { sess1Stopped = true; });
    assert.equal(
      latestNode.conns.filter((c) => c.dest === latestGraph.masterGain).length,
      1,
      'R3-3: stopping mid-probe must SYNCHRONOUSLY restore latest committed replacement node -> masterGain',
    );
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(sess1Stopped, false, 'R4-2: stop() teardown promise must stay pending until in-flight decodeAudioData settles');
    // Now start a NEW session on the SAME AudioContext while old decode is still running -> MUST serialize (maxConcurrentDecodes === 1)!
    const restartGraph = ae.getOfflineAudioInfo().ltcGraph;
    let restartCtrlState = null;
    const restartCtrl = ltcHostClock.createLtcLiveController({
      isShowControlEnabled: () => true,
      getDefaultFrameRate: () => 30,
      onTimecode: () => {},
      onState: (s) => { restartCtrlState = s; },
    });
    const restartP = restartCtrl.setEnabled(true, { source: 'program-audio-channel', channel: 0, frameRate: 30 }, { programAudioGraph: restartGraph });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(maxConcurrentDecodes, 1, 'R4-2: restarting on same AudioContext while old decode is pending must NEVER exceed 1 concurrent decode');
    assert.equal(decodeCalls, 2, 'R4-2: restart probe must wait behind the in-flight decode before calling decodeAudioData');
    // Release the old decode -> sess1.stop() settles, then restart probe starts its own decode
    decodeResolvers.shift()();
    await stopSess1P;
    assert.equal(sess1Stopped, true);
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(maxConcurrentDecodes, 1, 'R4-2: serialized cross-session decodes must keep maxConcurrentDecodes === 1');
    assert.equal(decodeCalls, 3);
    // Stop restartCtrl mid-probe -> MUST keep busy=true / phase='stopping' until decode #3 resolves!
    const stopRestartP = restartCtrl.stop();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(restartCtrlState.phase, 'stopping', 'R4-2: controller stop() during pending decode must hold phase=stopping');
    assert.equal(restartCtrlState.busy, true, 'R4-2: controller stop() during pending decode must keep export guard busy=true');
    decodeResolvers.shift()();
    await Promise.all([restartP, stopRestartP]);
    assert.equal(restartCtrlState.phase, 'off');
    assert.equal(restartCtrlState.busy, false);
    assert.equal(
      latestNode.conns.filter((c) => c.dest === latestGraph.masterGain).length,
      1,
      'R3-3: final restored node -> masterGain must remain intact after stale decode settles',
    );
    decodeImpl = null;

    // R3-5: Failed restart while prior external AudioContext.close() is pending MUST keep busy=true / phase='stopping'
    let uiSt = null;
    const ctrl = ltcHostClock.createLtcLiveController({
      isShowControlEnabled: () => true,
      getDefaultFrameRate: () => 30,
      onTimecode: () => {},
      onState: (s) => { uiSt = s; },
    });
    const fakeStream = { getTracks: () => [{ stop: () => {} }] };
    await ctrl.setEnabled(true, { source: 'external-input', channel: 0, frameRate: 30 }, { mediaStream: fakeStream });
    assert.equal(uiSt.phase, 'active');

    let releaseOldClose;
    let delayedOnce = false;
    delayClose = () => {
      if (delayedOnce) return Promise.resolve();
      delayedOnce = true;
      return new Promise((r) => { releaseOldClose = r; });
    };
    const failedSwitch = ctrl.setEnabled(true, { source: 'program-audio-channel', channel: 0, frameRate: 30 }, {});
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(uiSt.phase, 'stopping', 'R3-5: failed restart must hold phase=stopping while older teardown is pending');
    assert.equal(uiSt.busy, true, 'R3-5: failed restart must keep offline-export busy guard locked until older teardown finishes');
    assert.ok(uiSt.error, 'R3-5: startup error message must still be surfaced');
    releaseOldClose();
    delayClose = null;
    await failedSwitch;
    assert.equal(uiSt.phase, 'off', 'R3-5: phase must transition to off once older teardown settles');
    assert.equal(uiSt.busy, false, 'R3-5: busy must clear once older teardown settles');
    assert.ok(uiSt.error);

    // R3-6: Worklet dispose() sends { type: 'stop' }, closes MessagePort, and processor returns false from process()
    assert.ok(workletPosts.some((m) => m.type === 'stop'), 'R3-6: dispose() must send explicit stop message to worklet processor');
    assert.ok(workletCloses.length > 0, 'R3-6: dispose() must close the MessagePort');

    let RegisteredProc = null;
    globalThis.sampleRate = 48_000;
    globalThis.currentFrame = 0;
    globalThis.AudioWorkletProcessor = class {
      constructor() {
        const port = { closed: false, onmessage: null, postMessage: () => {}, close: () => { port.closed = true; } };
        this.port = port;
      }
    };
    globalThis.registerProcessor = (_name, ctor) => { RegisteredProc = ctor; };
    await compiler.ssrLoadModule('/src/showControl/ltc/ltcWorkletProcessor.ts?r3test=1');
    assert.ok(RegisteredProc, 'R3-6: StageForgeLtcProcessor should register when AudioWorkletProcessor global exists');
    const proc = new RegisteredProc({ processorOptions: { channel: 0, frameRate: 30 } });
    const outBuf = new Float32Array(128).fill(0.5);
    assert.equal(proc.process([[new Float32Array(128)]], [[outBuf]]), true, 'R3-6: active processor returns true');
    assert.equal(outBuf[0], 0);
    proc.port.onmessage({ data: { type: 'stop' } });
    outBuf.fill(0.25);
    assert.equal(proc.process([[new Float32Array(128)]], [[outBuf]]), false, 'R3-6: stopped processor MUST return false to release active-source lifetime');
    assert.equal(outBuf[0], 0, 'R3-6: stopped processor still zeroes output buffer');
    assert.equal(proc.port.closed, true, 'R3-6: processor closes its port on stop');

    ae.dispose();
  } finally {
    globalThis.AudioContext = saved.AudioContext;
    globalThis.AudioWorkletNode = saved.AudioWorkletNode;
    globalThis.Audio = saved.Audio;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: saved.navigator });
    URL.createObjectURL = saved.URLCreate;
    URL.revokeObjectURL = saved.URLRevoke;
    globalThis.AudioWorkletProcessor = saved.AudioWorkletProcessor;
    globalThis.registerProcessor = saved.registerProcessor;
    globalThis.sampleRate = saved.sampleRate;
    globalThis.currentFrame = saved.currentFrame;
  }
});


