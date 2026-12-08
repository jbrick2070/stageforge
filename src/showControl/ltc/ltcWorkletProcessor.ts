import { LtcDecoder, type LtcFrameRate } from './ltcDecoder';

/**
 * Wave F5 AudioWorkletProcessor core & registration (`0 B` in startup & XR).
 *
 * - Handles arbitrary / variable render quanta (`input.length` can be 37, 64, 128, 256, 512…) and any sample rate.
 * - Throttles outbound `port.postMessage` to `<= 30 msg/s` (never posts raw audio samples).
 * - Always zeroes every output buffer so raw LTC audio is NEVER monitored to speakers.
 * - Pure `createLtcWorkletCore` is exported so Node unit tests exercise the exact variable-quantum loop directly.
 */

export const LTC_WORKLET_PROCESSOR_NAME = 'stageforge-ltc-decoder-v1';
export const LTC_WORKLET_MAX_MSG_HZ = 30;
export const LTC_MAX_CHANNEL = 31;

export interface LtcWorkletConfigMessage {
  readonly type: 'config';
  readonly channel?: number;
  readonly frameRate?: LtcFrameRate | 'auto';
  readonly reset?: boolean;
}

export interface LtcWorkletStopMessage {
  readonly type: 'stop';
}

export type LtcWorkletInboundMessage = LtcWorkletConfigMessage | LtcWorkletStopMessage;

export interface LtcWorkletFrameMessage {
  readonly type: 'ltc-frame';
  readonly ms: number;
  readonly fps: LtcFrameRate;
  readonly dropFrame: boolean;
  readonly reverse: boolean;
  /** Audio sample index where this decoded frame STARTED (`bit 0`). */
  readonly frameStartSample: number;
  /** Audio sample index where this decoded frame ENDED (`bit 79`). */
  readonly frameEndSample: number;
  /** Current total processed samples in the AudioWorklet graph. */
  readonly sampleFrame: number;
  readonly signalDb: number;
}

export interface LtcWorkletCore {
  configure(patch: { channel?: number; frameRate?: LtcFrameRate | 'auto'; reset?: boolean }): void;
  reset(): void;
  /**
   * Process one Web Audio render quantum. Returns a message to post (rate-limited to `<= 30 msg/s`), or `null`.
   * Zeroes every output channel so LTC never reaches speakers.
   */
  process(inputs: readonly (readonly Float32Array[])[], outputs: readonly (readonly Float32Array[])[], currentFrame: number): LtcWorkletFrameMessage | null;
}

export function createLtcWorkletCore(
  sampleRate: number,
  initial: { channel?: number; frameRate?: LtcFrameRate | 'auto' } = {},
): LtcWorkletCore {
  let channel = clampChannel(initial.channel ?? 0);
  let hasLatest = false;
  let latestMs = 0;
  let latestFps: LtcFrameRate = 30;
  let latestDropFrame = false;
  let latestReverse = false;
  let latestStartSample = 0;
  let latestEndSample = 0;
  let lastPostSample = -Infinity;
  const minPostGapSamples = Math.ceil(sampleRate / LTC_WORKLET_MAX_MSG_HZ);
  // Anchor decoder sample indices to AudioWorklet `currentFrame`, rebasing cleanly after any gap/discontinuity.
  let frameBase: number | null = null;
  let expectedNextFrame: number | null = null;

  const decoder = new LtcDecoder({
    sampleRate,
    frameRate: initial.frameRate ?? 'auto',
    onFrame: (f) => {
      hasLatest = true;
      latestMs = f.ms;
      latestFps = f.fps;
      latestDropFrame = f.dropFrame;
      latestReverse = f.reverse;
      latestStartSample = f.frameStartSample;
      latestEndSample = f.frameEndSample;
    },
  });

  const resetStream = () => {
    decoder.reset();
    hasLatest = false;
    frameBase = null;
    expectedNextFrame = null;
  };

  return {
    configure(patch) {
      let needsReset = Boolean(patch.reset);
      if (patch.channel !== undefined) {
        const nextCh = clampChannel(patch.channel);
        if (nextCh !== channel) {
          channel = nextCh;
          needsReset = true;
        }
      }
      if (needsReset) resetStream();
      if (patch.frameRate !== undefined) decoder.setFrameRate(patch.frameRate);
    },
    reset() {
      resetStream();
      lastPostSample = -Infinity;
    },
    process(inputs, outputs, currentFrame) {
      // Always output bit-exact silence — LTC must never be monitored to speakers.
      for (let o = 0; o < outputs.length; o++) {
        const outBus = outputs[o];
        for (let c = 0; c < outBus.length; c++) {
          outBus[c].fill(0);
        }
      }

      const bus = inputs[0];
      // Never substitute channel 0 when the requested channel is absent; drop stale pre-gap state & stay silent.
      if (!bus || channel >= bus.length) {
        if (frameBase !== null || hasLatest) resetStream();
        return null;
      }
      const buf = bus[channel];
      if (!buf || buf.length === 0) {
        if (frameBase !== null || hasLatest) resetStream();
        return null;
      }

      // Rebase against `currentFrame` on start or after any empty-input discontinuity so timestamps never lag.
      if (frameBase === null || (expectedNextFrame !== null && currentFrame !== expectedNextFrame)) {
        decoder.reset();
        hasLatest = false;
        frameBase = currentFrame;
      }
      expectedNextFrame = currentFrame + buf.length;

      decoder.processBlock(buf, buf.length);
      const nowSample = frameBase + decoder.currentSampleIndex;

      if (hasLatest && nowSample - lastPostSample >= minPostGapSamples) {
        hasLatest = false;
        lastPostSample = nowSample;
        return {
          type: 'ltc-frame',
          ms: latestMs,
          fps: latestFps,
          dropFrame: latestDropFrame,
          reverse: latestReverse,
          frameStartSample: frameBase + latestStartSample,
          frameEndSample: frameBase + latestEndSample,
          sampleFrame: nowSample,
          signalDb: decoder.signalDb,
        };
      }
      return null;
    },
  };
}

function clampChannel(ch: number): number {
  if (!Number.isFinite(ch)) return 0;
  return Math.max(0, Math.min(LTC_MAX_CHANNEL, Math.floor(ch)));
}

// Register inside an AudioWorkletGlobalScope only (safe to import in Node tests / main thread).
interface AudioWorkletProcessorBase {
  readonly port: {
    onmessage: ((event: { data: LtcWorkletInboundMessage }) => void) | null;
    postMessage(message: LtcWorkletFrameMessage): void;
    close?: () => void;
  };
}

const g = globalThis as unknown as {
  AudioWorkletProcessor?: new (options?: { processorOptions?: { channel?: number; frameRate?: LtcFrameRate | 'auto' } }) => AudioWorkletProcessorBase;
  registerProcessor?: (name: string, ctor: unknown) => void;
  sampleRate?: number;
  currentFrame?: number;
};

if (typeof g.AudioWorkletProcessor === 'function' && typeof g.registerProcessor === 'function') {
  const Base = g.AudioWorkletProcessor;
  class StageForgeLtcProcessor extends Base {
    private readonly core: LtcWorkletCore;
    private stopped = false;

    constructor(options?: { processorOptions?: { channel?: number; frameRate?: LtcFrameRate | 'auto' } }) {
      super(options);
      const sr = typeof g.sampleRate === 'number' && Number.isFinite(g.sampleRate) ? g.sampleRate : 48_000;
      this.core = createLtcWorkletCore(sr, options?.processorOptions ?? {});
      this.port.onmessage = (event) => {
        const data = event.data;
        if (!data) return;
        if (data.type === 'stop') {
          this.stopped = true;
          this.core.reset();
          this.port.onmessage = null;
          try { this.port.close?.(); } catch { /* ignore */ }
          return;
        }
        if (data.type === 'config' && !this.stopped) {
          this.core.configure(data);
        }
      };
    }

    process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
      if (this.stopped) {
        for (let o = 0; o < outputs.length; o++) {
          const outBus = outputs[o];
          for (let c = 0; c < outBus.length; c++) outBus[c].fill(0);
        }
        return false;
      }
      const cf = typeof g.currentFrame === 'number' ? g.currentFrame : 0;
      const msg = this.core.process(inputs, outputs, cf);
      if (msg) this.port.postMessage(msg);
      return true;
    }
  }
  g.registerProcessor(LTC_WORKLET_PROCESSOR_NAME, StageForgeLtcProcessor);
}
