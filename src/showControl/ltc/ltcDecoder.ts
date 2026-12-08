import { DAY_MS, frameDurationMs, isValidSmpte, smpteToMs, type SmpteFrameRate, type SmpteTimecode } from '../timecode';

/**
 * Wave F5 pure zero-allocation SMPTE 12M Linear Timecode (LTC) biphase-mark decoder (`0 B` in startup & XR).
 *
 * Signal chain (hot loop allocates zero objects / typed arrays):
 *  1. First-order DC-blocking high-pass filter (~30 Hz cutoff at arbitrary sample rate 44.1 / 48 / 96 kHz).
 *  2. Adaptive peak envelope follower + ~10% hysteresis Schmitt trigger with sub-sample linear crossing interpolation
 *     (decodes down to -30 dBFS + noise and is inherently invariant to inverted polarity).
 *  3. 64-interval bimodal gap estimator for the half-bit period `T_half`, tracking 0.8×–1.25× varispeed regardless of
 *     the frame's 0/1 density (e.g., `00:00:00:00` where >60% of intervals are full-bit long intervals).
 *  4. 80-bit shift register scanning both the forward sync word (`0xBFFC`, bits 64..79) and the reverse sync word
 *     (`0x3FFD` when played backwards), unpacking SMPTE 12M BCD fields + Drop-Frame flag and validating 24 / 25 /
 *     29.97 DF / 30 fps bounds including 29.97 DF minute-boundary rules.
 *
 * Receive-only — StageForge never generates or transmits LTC.
 */
export const LTC_SENTINEL = 'stageforge.ltc.v1';

export type LtcFrameRate = SmpteFrameRate; // 24 | 25 | 29.97 | 30

/** Exact duration of one 24-hour SMPTE timecode label cycle in ms (29.97 DF has 2,589,408 frames = 86,399,913.6 ms). */
export function smpteDayDurationMs(fps: LtcFrameRate): number {
  return fps === 29.97 ? (2_589_408 * 1001) / 30 : DAY_MS;
}

export const LTC_MIN_SAMPLE_RATE = 22_050;
export const LTC_MAX_SAMPLE_RATE = 192_000;

export interface LtcDecodedFrame {
  /** Decoded SMPTE timecode. */
  readonly tc: SmpteTimecode;
  /** Exact SMPTE timecode value in milliseconds (`smpteToMs(tc)`). */
  readonly ms: number;
  /** Frame rate (`24 | 25 | 29.97 | 30`). */
  readonly fps: LtcFrameRate;
  /** Drop-frame flag bit (bit 10). */
  readonly dropFrame: boolean;
  /** True when decoded from a time-reversed LTC signal. */
  readonly reverse: boolean;
  /** Estimated exact audio sample index where bit 0 of this frame started. */
  readonly frameStartSample: number;
  /** Exact sub-sample index where the sync word completed. */
  readonly frameEndSample: number;
  /** Estimated instantaneous bit period (samples/bit) — reflects varispeed. */
  readonly bitPeriodSamples: number;
  /** Current adaptive signal peak amplitude (0..1+). */
  readonly signalPeak: number;
}

export interface LtcDecoderOptions {
  /** Audio sample rate in Hz (e.g., 44100, 48000, 96000). */
  readonly sampleRate: number;
  /** Expected frame rate (`24 | 25 | 29.97 | 30`), or `'auto'` to infer from bit rate & DF flag. */
  readonly frameRate?: LtcFrameRate | 'auto';
  /**
   * Callback invoked synchronously for each valid decoded 80-bit LTC frame.
   * NOTE: `frame` and `frame.tc` are preallocated borrowed scratch objects reused across calls (zero-allocation hot loop);
   * copy scalar fields or clone if retaining past the callback.
   */
  readonly onFrame?: (frame: LtcDecodedFrame) => void;
}

/** SMPTE 12M forward sync word (bits 64..79, LSB-first: `0011 1111 1111 1101`, 0xBFFC). */
const SYNC_FORWARD = new Uint8Array([0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1]);
/** Time-reversed SMPTE 12M sync word (`1011 1111 1111 1100`, 0x3FFD). */
const SYNC_REVERSE = new Uint8Array([1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0]);

const INTERVAL_WINDOW = 64;
const MIN_SIGNAL_FLOOR = 0.0012; // ~ -58 dBFS noise floor; cleanly captures -30 dBFS (0.0316 peak)
const HYSTERESIS_RATIO = 0.10;   // ~10% adaptive peak hysteresis
const SUPPORTED_NON_DF_RATES: readonly LtcFrameRate[] = [24, 25, 30];

function clampSampleRate(sr: number): number {
  if (!Number.isFinite(sr) || sr < LTC_MIN_SAMPLE_RATE || sr > LTC_MAX_SAMPLE_RATE) {
    throw new Error(`Unsupported LTC sample rate: ${sr} Hz (supported: ${LTC_MIN_SAMPLE_RATE}..${LTC_MAX_SAMPLE_RATE} Hz).`);
  }
  return sr;
}

export class LtcDecoder {
  readonly sampleRate: number;
  private expectedRate: LtcFrameRate | 'auto';
  private onFrameCb: ((frame: LtcDecodedFrame) => void) | null;

  // DC-block high-pass filter state (~30 Hz cutoff)
  private readonly hpR: number;
  private prevX = 0;
  private prevY = 0;

  // Adaptive envelope + hysteresis Schmitt trigger
  private readonly peakDecay: number;
  private peak = MIN_SIGNAL_FLOOR;
  private schmittState = 0; // -1, 0, or +1
  private sampleIndex = 0;
  private lastEdgeSample = -1;

  // 64-interval circular buffer & preallocated scratch sort buffer (zero alloc)
  private readonly intervals = new Float64Array(INTERVAL_WINDOW);
  private readonly sorted = new Float64Array(INTERVAL_WINDOW);
  private intervalWrite = 0;
  private intervalCount = 0;
  private halfBitSamples: number;
  private readonly minHalfBitSamples: number;
  private readonly maxHalfBitSamples: number;

  // Biphase-mark state
  private pendingHalf = false;

  // 80-bit circular shift register (zero alloc)
  private readonly bits = new Uint8Array(80);
  private bitHead = 0; // next write slot (= oldest bit when bitsSeen >= 80)
  private bitsSeen = 0;
  private bitsSinceLastFrame = 0;

  // Frame-rate tracking & statistics
  private observedMaxFrame = 0;
  private decodedCount = 0;
  private lastFrameMs = -1;
  private lastDecodedFps: LtcFrameRate = 30;
  private autoCandidateFps: LtcFrameRate | null = null;
  private autoCandidateStreak = 0;
  private autoPinnedFps: LtcFrameRate | null = null;

  // Preallocated borrowed output structs so `decodeFrame` performs zero heap allocations in the hot loop.
  private readonly scratchTc: SmpteTimecode = { hours: 0, minutes: 0, seconds: 0, frames: 0, fps: 30 };
  private readonly scratchFrame: {
    tc: SmpteTimecode;
    ms: number;
    fps: LtcFrameRate;
    dropFrame: boolean;
    reverse: boolean;
    frameStartSample: number;
    frameEndSample: number;
    bitPeriodSamples: number;
    signalPeak: number;
  };

  constructor(options: LtcDecoderOptions) {
    this.sampleRate = clampSampleRate(options.sampleRate);
    this.expectedRate = options.frameRate ?? 'auto';
    this.onFrameCb = options.onFrame ?? null;
    this.hpR = Math.exp((-2 * Math.PI * 30) / this.sampleRate);
    // Peak envelope decays to 1/e in ~80 ms (handles sudden level drops without losing -30 dBFS signal).
    this.peakDecay = Math.exp(-1 / (0.08 * this.sampleRate));

    // Nominal half-bit bounds across 24..30 fps at 0.75×..1.35× varispeed:
    // 24 fps @ 0.75× => 18 fps => 1440 bits/s => T_half = sr / 2880
    // 30 fps @ 1.35× => 40.5 fps => 3240 bits/s => T_half = sr / 6480
    const nominalFps = this.expectedRate === 'auto' ? 30 : this.expectedRate;
    this.halfBitSamples = this.sampleRate / (nominalFps * 160);
    this.minHalfBitSamples = this.sampleRate / (30 * 160 * 1.45);
    this.maxHalfBitSamples = this.sampleRate / (24 * 160 * 0.65);
    this.scratchFrame = {
      tc: this.scratchTc,
      ms: 0,
      fps: nominalFps,
      dropFrame: nominalFps === 29.97,
      reverse: false,
      frameStartSample: 0,
      frameEndSample: 0,
      bitPeriodSamples: this.halfBitSamples * 2,
      signalPeak: MIN_SIGNAL_FLOOR,
    };
  }

  setFrameRate(frameRate: LtcFrameRate | 'auto'): void {
    this.expectedRate = frameRate;
    this.autoCandidateFps = null;
    this.autoCandidateStreak = 0;
    this.autoPinnedFps = null;
    if (frameRate !== 'auto') {
      this.halfBitSamples = this.sampleRate / (frameRate * 160);
      this.lastDecodedFps = frameRate;
    }
  }

  setOnFrame(cb: ((frame: LtcDecodedFrame) => void) | null): void {
    this.onFrameCb = cb;
  }

  get framesDecoded(): number {
    return this.decodedCount;
  }

  get currentSampleIndex(): number {
    return this.sampleIndex;
  }

  get signalPeak(): number {
    return this.peak;
  }

  get signalDb(): number {
    return this.peak > 1e-6 ? 20 * Math.log10(this.peak) : -120;
  }

  reset(): void {
    this.prevX = 0;
    this.prevY = 0;
    this.peak = MIN_SIGNAL_FLOOR;
    this.schmittState = 0;
    this.sampleIndex = 0;
    this.lastEdgeSample = -1;
    this.intervals.fill(0);
    this.intervalWrite = 0;
    this.intervalCount = 0;
    const nominalFps = this.expectedRate === 'auto' ? 30 : this.expectedRate;
    this.halfBitSamples = this.sampleRate / (nominalFps * 160);
    this.pendingHalf = false;
    this.bits.fill(0);
    this.bitHead = 0;
    this.bitsSeen = 0;
    this.bitsSinceLastFrame = 0;
    this.observedMaxFrame = 0;
    this.decodedCount = 0;
    this.lastFrameMs = -1;
    this.autoCandidateFps = null;
    this.autoCandidateStreak = 0;
    this.autoPinnedFps = null;
  }

  /**
   * Process an arbitrary-length audio render quantum (`samples.length` can be 37, 64, 128, 256, 512, etc.).
   * Returns the number of valid LTC frames decoded in this block.
   */
  processBlock(samples: Float32Array, length = samples.length): number {
    const startDecoded = this.decodedCount;
    const hpR = this.hpR;
    const peakDecay = this.peakDecay;
    let prevX = this.prevX;
    let prevY = this.prevY;
    let peak = this.peak;
    let state = this.schmittState;
    let idx = this.sampleIndex;
    const n = Math.min(length, samples.length);

    for (let i = 0; i < n; i++) {
      const raw = samples[i];
      const x = Number.isFinite(raw) ? raw : 0;
      // 1. DC-block high-pass filter
      const y = x - prevX + hpR * prevY;

      // 2. Adaptive peak envelope & ~10% hysteresis threshold
      const absY = y < 0 ? -y : y;
      const decayed = peak * peakDecay;
      peak = absY > decayed ? absY : decayed < MIN_SIGNAL_FLOOR ? MIN_SIGNAL_FLOOR : decayed;
      const thresh = peak * HYSTERESIS_RATIO;
      const effThresh = thresh > MIN_SIGNAL_FLOOR ? thresh : MIN_SIGNAL_FLOOR;

      // 3. Hysteresis Schmitt trigger with linear sub-sample crossing interpolation
      if (state <= 0 && y >= effThresh) {
        const denom = y - prevY;
        const frac = denom > 1e-12 ? (effThresh - prevY) / denom : 0;
        const clampedFrac = frac < 0 ? 0 : frac > 1 ? 1 : frac;
        state = 1;
        this.peak = peak;
        this.onEdge(idx - 1 + clampedFrac);
      } else if (state >= 0 && y <= -effThresh) {
        const denom = prevY - y;
        const frac = denom > 1e-12 ? (prevY + effThresh) / denom : 0;
        const clampedFrac = frac < 0 ? 0 : frac > 1 ? 1 : frac;
        state = -1;
        this.peak = peak;
        this.onEdge(idx - 1 + clampedFrac);
      }

      prevX = x;
      prevY = y;
      idx++;
    }

    this.prevX = prevX;
    this.prevY = prevY;
    this.peak = peak;
    this.schmittState = state;
    this.sampleIndex = idx;
    return this.decodedCount - startDecoded;
  }

  /** Record a zero/hysteresis crossing at exact sub-sample position `edgeSample`. */
  private onEdge(edgeSample: number): void {
    const prev = this.lastEdgeSample;
    this.lastEdgeSample = edgeSample;
    if (prev < 0) return;

    const dt = edgeSample - prev;
    if (dt < this.minHalfBitSamples * 0.5 || dt > this.maxHalfBitSamples * 3.5) {
      // Gap / dropout / glitch: clear half-bit pairing so next valid edge re-locks cleanly.
      this.pendingHalf = false;
      return;
    }

    // Store interval into 64-entry circular window and refresh bimodal half-bit estimate.
    this.intervals[this.intervalWrite] = dt;
    this.intervalWrite = (this.intervalWrite + 1) & (INTERVAL_WINDOW - 1);
    if (this.intervalCount < INTERVAL_WINDOW) this.intervalCount++;
    if (this.intervalCount >= 16) {
      this.updateHalfBitPeriod();
    }

    const half = this.halfBitSamples;
    const split = half * 1.48;
    const maxFull = half * 2.75;
    const minHalf = half * 0.45;

    if (dt >= minHalf && dt < split) {
      // Short interval = half-bit; two consecutive half-bits encode a '1' bit.
      if (this.pendingHalf) {
        this.pendingHalf = false;
        this.pushBit(1, edgeSample);
      } else {
        this.pendingHalf = true;
      }
    } else if (dt >= split && dt <= maxFull) {
      // Long interval = full-bit = '0' bit.
      this.pendingHalf = false;
      this.pushBit(0, edgeSample);
    } else {
      this.pendingHalf = false;
    }
  }

  /**
   * Zero-allocation bimodal half-bit period estimator over the 64-interval window.
   * Works identically at any 0/1 bit ratio (even 00:00:00:00 where >60% of intervals are full-bit) and tracks
   * 0.8×–1.25× varispeed smoothly.
   */
  private updateHalfBitPeriod(): void {
    const count = this.intervalCount;
    const sorted = this.sorted;
    for (let i = 0; i < count; i++) sorted[i] = this.intervals[i];
    // Insertion sort on <= 64 elements (zero alloc, fast on cache-hot Float64Array)
    for (let i = 1; i < count; i++) {
      const v = sorted[i];
      let j = i - 1;
      while (j >= 0 && sorted[j] > v) {
        sorted[j + 1] = sorted[j];
        j--;
      }
      sorted[j + 1] = v;
    }
    const trim = count >= 32 ? 2 : 1;
    const lo = sorted[trim];
    const hi = sorted[count - 1 - trim];
    if (lo <= 0) return;

    let est = this.halfBitSamples;
    if (hi / lo > 1.42) {
      // Both short (T_half) and long (2*T_half) modes present: split at geometric mean & take medians of both clusters.
      const split = Math.sqrt(lo * hi);
      let splitIdx = trim;
      while (splitIdx < count - trim && sorted[splitIdx] <= split) splitIdx++;
      const shortCount = splitIdx - trim;
      const longCount = (count - trim) - splitIdx;
      if (shortCount > 0 && longCount > 0) {
        const shortMed = sorted[trim + (shortCount >> 1)];
        const longMed = sorted[splitIdx + (longCount >> 1)];
        const ratio = longMed / shortMed;
        if (ratio >= 1.55 && ratio <= 2.45) {
          est = 0.5 * (shortMed + 0.5 * longMed);
        }
      }
    } else {
      // Single cluster (e.g., long run of 0s or 1s): snap to whichever of T_half or 2*T_half is closer to current estimate.
      const med = sorted[count >> 1];
      const dShort = Math.abs(med - this.halfBitSamples);
      const dLong = Math.abs(med * 0.5 - this.halfBitSamples);
      est = dShort <= dLong ? med : med * 0.5;
    }

    if (est >= this.minHalfBitSamples && est <= this.maxHalfBitSamples) {
      // Mild smoothing avoids single-interval jitter while tracking rapid 0.8–1.25× varispeed within < 1 frame.
      this.halfBitSamples = this.halfBitSamples * 0.35 + est * 0.65;
    }
  }

  private pushBit(bit: 0 | 1, edgeSample: number): void {
    this.bits[this.bitHead] = bit;
    this.bitHead = (this.bitHead + 1) % 80;
    if (this.bitsSeen < 80) this.bitsSeen++;
    this.bitsSinceLastFrame++;
    if (this.bitsSeen < 80) return;

    // Check forward sync word at logical bits 64..79 (oldest bit is at `this.bitHead`).
    const base = this.bitHead;
    let fwd = true;
    for (let k = 0; k < 16; k++) {
      if (this.bits[(base + 64 + k) % 80] !== SYNC_FORWARD[k]) {
        fwd = false;
        break;
      }
    }
    if (fwd) {
      this.decodeFrame(base, false, edgeSample);
      return;
    }

    // Check reverse sync word at logical bits 0..15 (when played backwards, a frame enters as [Sync_rev(16)][Data_rev(64)]).
    let rev = true;
    for (let k = 0; k < 16; k++) {
      if (this.bits[(base + k) % 80] !== SYNC_REVERSE[k]) {
        rev = false;
        break;
      }
    }
    if (rev) {
      this.decodeFrame(base, true, edgeSample);
    }
  }

  private bitAt(base: number, logicalIndex: number, reverse: boolean): number {
    // Forward: logical bits 0..63 sit at positions 0..63.
    // Reverse: Sync_rev sits at 0..15 and Data_rev (d63..d0) sits at 16..79, so logical bit `i` is at `79 - i`.
    const pos = reverse ? 79 - logicalIndex : logicalIndex;
    return this.bits[(base + pos) % 80];
  }

  private bcd(base: number, startBit: number, width: number, reverse: boolean): number {
    let v = 0;
    for (let i = 0; i < width; i++) {
      v |= this.bitAt(base, startBit + i, reverse) << i;
    }
    return v;
  }

  private decodeFrame(base: number, reverse: boolean, edgeSample: number): void {
    const fUnits = this.bcd(base, 0, 4, reverse);
    const fTens = this.bcd(base, 8, 2, reverse);
    const dropFrame = this.bitAt(base, 10, reverse) === 1;
    const sUnits = this.bcd(base, 16, 4, reverse);
    const sTens = this.bcd(base, 24, 3, reverse);
    const mUnits = this.bcd(base, 32, 4, reverse);
    const mTens = this.bcd(base, 40, 3, reverse);
    const hUnits = this.bcd(base, 48, 4, reverse);
    const hTens = this.bcd(base, 56, 2, reverse);

    if (fUnits > 9 || sUnits > 9 || mUnits > 9 || hUnits > 9) return;
    const frames = fTens * 10 + fUnits;
    const seconds = sTens * 10 + sUnits;
    const minutes = mTens * 10 + mUnits;
    const hours = hTens * 10 + hUnits;
    if (hours > 23 || minutes > 59 || seconds > 59 || frames > 29) return;

    if (frames > this.observedMaxFrame) this.observedMaxFrame = frames;
    const bitSamples = this.halfBitSamples * 2;
    const fps = this.resolveFrameRate(dropFrame, frames, bitSamples);
    if (!fps) return;

    const tc = this.scratchTc;
    tc.hours = hours;
    tc.minutes = minutes;
    tc.seconds = seconds;
    tc.frames = frames;
    tc.fps = fps;
    if (!isValidSmpte(tc)) return;
    const ms = smpteToMs(tc);
    if (ms === null) return;

    this.decodedCount++;
    this.lastDecodedFps = fps;
    this.lastFrameMs = ms;
    this.bitsSinceLastFrame = 0;

    // Both forward (bit 0 → bit 79) and reverse (bit 79 → bit 0) complete after all 80 bits of the frame have arrived.
    const frameStartSample = Math.max(0, edgeSample - 80 * bitSamples);

    const out = this.scratchFrame;
    out.ms = ms;
    out.fps = fps;
    out.dropFrame = dropFrame;
    out.reverse = reverse;
    out.frameStartSample = frameStartSample;
    out.frameEndSample = edgeSample;
    out.bitPeriodSamples = bitSamples;
    out.signalPeak = this.peak;
    this.onFrameCb?.(out);
  }

  private resolveFrameRate(dropFrame: boolean, frames: number, bitSamples: number): LtcFrameRate | null {
    if (this.expectedRate !== 'auto') {
      // Strictly honour configured rate (still reject invalid frames via `isValidSmpte`, and require DF=1 on 29.97 DF).
      if (this.expectedRate === 29.97 && !dropFrame) return null;
      if (this.expectedRate !== 29.97 && dropFrame) return null;
      return this.expectedRate;
    }
    if (dropFrame) {
      this.autoPinnedFps = 29.97;
      return 29.97;
    }
    if (this.observedMaxFrame >= 25 || frames >= 25) {
      this.autoPinnedFps = 30;
      return 30;
    }
    // If already pinned to a non-drop rate that remains compatible with `observedMaxFrame`, keep it pinned (avoids
    // jitter/varispeed flip-flopping). Note: seeing frame 24 only eliminates 24 fps, NOT 30 fps!
    if (this.autoPinnedFps !== null && this.autoPinnedFps !== 29.97) {
      const maxValid = this.autoPinnedFps === 24 ? 23 : this.autoPinnedFps === 25 ? 24 : 29;
      if (this.observedMaxFrame <= maxValid) return this.autoPinnedFps;
      this.autoPinnedFps = null;
    }
    const measuredFps = this.sampleRate / (80 * bitSamples);
    let best: LtcFrameRate = 30;
    let bestErr = Infinity;
    for (const r of SUPPORTED_NON_DF_RATES) {
      if (r === 24 && this.observedMaxFrame > 23) continue;
      if (r === 25 && this.observedMaxFrame > 24) continue;
      const err = Math.abs(measuredFps - r);
      if (err < bestErr) {
        bestErr = err;
        best = r;
      }
    }
    if (best === this.autoCandidateFps) {
      this.autoCandidateStreak++;
      if (this.autoCandidateStreak >= 2) this.autoPinnedFps = best;
    } else {
      this.autoCandidateFps = best;
      this.autoCandidateStreak = 1;
    }
    return best;
  }

  /** Convenience frame duration helper for the last decoded rate. */
  get activeFrameDurationMs(): number {
    return frameDurationMs(this.lastDecodedFps);
  }

  get lastDecodedMs(): number {
    return this.lastFrameMs;
  }
}

/** Decode every valid LTC frame in a Float32 PCM channel buffer deterministically. */
export function decodeLtcChannel(
  samples: Float32Array,
  sampleRate: number,
  frameRate: LtcFrameRate | 'auto' = 'auto',
): LtcDecodedFrame[] {
  const frames: LtcDecodedFrame[] = [];
  const decoder = new LtcDecoder({
    sampleRate,
    frameRate,
    onFrame: (frame) => frames.push({ ...frame, tc: { ...frame.tc } }),
  });
  // Process in 128-sample blocks (matching AudioWorklet quantum behavior while remaining deterministic).
  const chunk = 128;
  for (let offset = 0; offset < samples.length; offset += chunk) {
    const end = Math.min(samples.length, offset + chunk);
    decoder.processBlock(samples.subarray(offset, end));
  }
  return frames;
}
