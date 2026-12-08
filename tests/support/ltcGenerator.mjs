/**
 * TEST-ONLY SMPTE 12M Linear Timecode (LTC) biphase-mark PCM & WAV generator.
 *
 * Strictly under `tests/support/` — StageForge's application code is receive-only and NEVER generates or transmits LTC.
 */

const SYNC_BITS = [0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1]; // 0xBFFC (bits 64..79)

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Advance a SMPTE timecode by 1 frame, honouring 29.97 DF minute-boundary drops and 24-hour midnight rollover. */
export function nextSmpteFrame(tc) {
  let { hours, minutes, seconds, frames, fps } = tc;
  const maxFrames = fps === 24 ? 24 : fps === 25 ? 25 : 30;
  frames += 1;
  if (frames >= maxFrames) {
    frames = 0;
    seconds += 1;
    if (seconds >= 60) {
      seconds = 0;
      minutes += 1;
      if (minutes >= 60) {
        minutes = 0;
        hours = (hours + 1) % 24;
      }
      // 29.97 DF drops frames 00 and 01 at the start of every minute except every 10th minute.
      if (fps === 29.97 && minutes % 10 !== 0) {
        frames = 2;
      }
    }
  }
  return { hours, minutes, seconds, frames, fps };
}

/** Encode one SMPTE timecode frame into 80 LSB-first SMPTE 12M bits (including biphase polarity correction bit). */
export function encodeLtcFrameBits(tc) {
  const bits = new Uint8Array(80);
  const fUnits = tc.frames % 10;
  const fTens = Math.floor(tc.frames / 10);
  const sUnits = tc.seconds % 10;
  const sTens = Math.floor(tc.seconds / 10);
  const mUnits = tc.minutes % 10;
  const mTens = Math.floor(tc.minutes / 10);
  const hUnits = tc.hours % 10;
  const hTens = Math.floor(tc.hours / 10);

  for (let i = 0; i < 4; i++) bits[0 + i] = (fUnits >> i) & 1;
  for (let i = 0; i < 2; i++) bits[8 + i] = (fTens >> i) & 1;
  bits[10] = tc.fps === 29.97 ? 1 : 0; // Drop-Frame flag
  for (let i = 0; i < 4; i++) bits[16 + i] = (sUnits >> i) & 1;
  for (let i = 0; i < 3; i++) bits[24 + i] = (sTens >> i) & 1;
  for (let i = 0; i < 4; i++) bits[32 + i] = (mUnits >> i) & 1;
  for (let i = 0; i < 3; i++) bits[40 + i] = (mTens >> i) & 1;
  for (let i = 0; i < 4; i++) bits[48 + i] = (hUnits >> i) & 1;
  for (let i = 0; i < 2; i++) bits[56 + i] = (hTens >> i) & 1;
  for (let i = 0; i < 16; i++) bits[64 + i] = SYNC_BITS[i];

  // Biphase mark polarity correction bit (bit 59 for 25 fps, bit 27 for 24/29.97/30 fps): even count of 0 bits.
  const corrIdx = tc.fps === 25 ? 59 : 27;
  let ones = 0;
  for (let i = 0; i < 80; i++) {
    if (i !== corrIdx) ones += bits[i];
  }
  bits[corrIdx] = ones % 2 === 1 ? 1 : 0;
  return bits;
}

/**
 * Generate a Float32Array SMPTE 12M LTC audio waveform.
 *
 * @param {object} opts
 * @param {number} [opts.sampleRate=48000]
 * @param {24|25|29.97|30} [opts.fps=30]
 * @param {{hours:number,minutes:number,seconds:number,frames:number}} [opts.startTc]
 * @param {number} [opts.frameCount=30]
 * @param {number} [opts.amplitudeDb=-6] Peak amplitude in dBFS (e.g. -30 for -30 dBFS stress)
 * @param {number} [opts.noiseDb=-Infinity] Additive white noise RMS in dBFS (seeded)
 * @param {number} [opts.noiseSeed=1337]
 * @param {boolean} [opts.invertPolarity=false]
 * @param {number} [opts.speed=1.0] Varispeed factor (e.g. 0.8..1.25)
 * @param {boolean} [opts.reverse=false] Time-reverse the generated LTC audio buffer
 * @param {number} [opts.dcOffset=0] Optional DC bias to verify HPF DC-blocking
 * @param {number} [opts.leadSilenceSamples=0] Optional leading silence before frame 0
 * @param {Array<{afterFrame:number, silenceFrames:number, jumpFrames?:number}>} [opts.dropouts=[]]
 */
export function generateLtcPcm(opts = {}) {
  const sampleRate = opts.sampleRate ?? 48_000;
  const fps = opts.fps ?? 30;
  const frameCount = opts.frameCount ?? 30;
  const speed = opts.speed ?? 1.0;
  const amp = Math.pow(10, (opts.amplitudeDb ?? -6) / 20);
  const noiseAmp = Number.isFinite(opts.noiseDb) ? Math.pow(10, opts.noiseDb / 20) : 0;
  const invert = opts.invertPolarity ? -1 : 1;
  const dcOffset = opts.dcOffset ?? 0;
  const leadSilence = Math.max(0, Math.floor(opts.leadSilenceSamples ?? 0));
  const dropouts = opts.dropouts ?? [];

  const exactFps = fps === 29.97 ? 30000 / 1001 : fps;
  const frameSamples = sampleRate / (exactFps * speed);
  const bitSamples = frameSamples / 80;
  const halfBitSamples = bitSamples * 0.5;

  // Build timeline of frames and optional silence gaps
  const items = [];
  let tc = {
    hours: opts.startTc?.hours ?? 0,
    minutes: opts.startTc?.minutes ?? 0,
    seconds: opts.startTc?.seconds ?? 0,
    frames: opts.startTc?.frames ?? 0,
    fps,
  };
  const expectedTcs = [];

  for (let f = 0; f < frameCount; f++) {
    items.push({ kind: 'frame', tc: { ...tc }, bits: encodeLtcFrameBits(tc) });
    expectedTcs.push({ ...tc });
    tc = nextSmpteFrame(tc);
    const drop = dropouts.find((d) => d.afterFrame === f);
    if (drop) {
      items.push({ kind: 'silence', frames: drop.silenceFrames });
      const skip = drop.jumpFrames ?? drop.silenceFrames;
      for (let k = 0; k < skip; k++) tc = nextSmpteFrame(tc);
    }
  }

  let totalFramesSpan = 0;
  for (const it of items) totalFramesSpan += it.kind === 'frame' ? 1 : it.frames;
  const totalSamples = leadSilence + Math.ceil(totalFramesSpan * frameSamples) + Math.ceil(bitSamples * 4);
  const pcm = new Float32Array(totalSamples);

  // Render biphase-mark transitions cleanly with slight realistic 1-pole rise-time smoothing (~25 us)
  let polarity = invert;
  let cursor = leadSilence;
  const riseAlpha = 1 - Math.exp(-1 / Math.max(0.5, 25e-6 * sampleRate));
  let smoothed = 0;
  const rawWave = new Float32Array(totalSamples);

  for (const it of items) {
    if (it.kind === 'silence') {
      cursor += it.frames * frameSamples;
      continue;
    }
    const bits = it.bits;
    for (let b = 0; b < 80; b++) {
      const start = cursor;
      const mid = start + halfBitSamples;
      const end = start + bitSamples;
      // Mandatory edge at bit cell start
      polarity = -polarity;
      const s0 = Math.max(0, Math.floor(start));
      const sMid = Math.min(totalSamples, Math.floor(mid));
      const s1 = Math.min(totalSamples, Math.floor(end));
      for (let i = s0; i < sMid; i++) rawWave[i] = polarity * amp;
      if (bits[b] === 1) {
        // Extra mid-cell transition encodes '1'
        polarity = -polarity;
      }
      for (let i = sMid; i < s1; i++) rawWave[i] = polarity * amp;
      cursor = end;
    }
  }

  const rng = mulberry32(opts.noiseSeed ?? 1337);
  for (let i = 0; i < totalSamples; i++) {
    smoothed += (rawWave[i] - smoothed) * riseAlpha;
    // Triangular-ish zero-mean noise when noiseAmp > 0
    const noise = noiseAmp > 0 ? (rng() + rng() - 1) * noiseAmp * Math.SQRT2 : 0;
    pcm[i] = smoothed + dcOffset + noise;
  }

  if (opts.reverse) {
    pcm.reverse();
  }

  return { pcm, sampleRate, fps, expectedTcs, frameSamples };
}
