import type { LtcFrameRate } from './ltcDecoder';
import ltcWorkletProcessorUrl from './ltcWorkletProcessor?worker&url';
import {
  LTC_WORKLET_PROCESSOR_NAME,
  type LtcWorkletConfigMessage,
  type LtcWorkletFrameMessage,
} from './ltcWorkletProcessor';

/**
 * Wave F5 lazy AudioWorklet loader (`0 B` in startup & XR).
 *
 * Registers `ltcWorkletProcessor.ts` via a same-origin module URL (`script-src 'self'` CSP safe — no `blob:` URLs)
 * and creates a silent receive-only `AudioWorkletNode` routed to a zero-gain sink so raw LTC never reaches speakers.
 */

const registeredContexts = new WeakSet<BaseAudioContext>();

export interface CreateLtcWorkletNodeOptions {
  readonly channel: number;
  readonly frameRate: LtcFrameRate | 'auto';
  readonly signal?: AbortSignal;
  readonly onFrame: (msg: LtcWorkletFrameMessage) => void;
}

export interface LtcWorkletHandle {
  readonly node: AudioWorkletNode;
  readonly sink: GainNode;
  configure(patch: { channel?: number; frameRate?: LtcFrameRate | 'auto'; reset?: boolean }): void;
  dispose(): void;
}

export async function createLtcWorkletHandle(
  ctx: AudioContext,
  options: CreateLtcWorkletNodeOptions,
): Promise<LtcWorkletHandle> {
  if (options.signal?.aborted) {
    throw typeof DOMException !== 'undefined'
      ? new DOMException('Audio LTC worklet load cancelled.', 'AbortError')
      : Object.assign(new Error('Audio LTC worklet load cancelled.'), { name: 'AbortError' });
  }
  if (!ctx.audioWorklet) {
    throw new Error('AudioWorklet is unavailable in this browser context (requires HTTPS, localhost, or StageForge Desktop).');
  }
  if (!registeredContexts.has(ctx)) {
    await ctx.audioWorklet.addModule(ltcWorkletProcessorUrl);
    registeredContexts.add(ctx);
  }
  // R2-3: re-check cancellation AFTER `addModule()` and BEFORE allocating/connecting `AudioWorkletNode` + sink.
  if (options.signal?.aborted) {
    throw typeof DOMException !== 'undefined'
      ? new DOMException('Audio LTC worklet load cancelled.', 'AbortError')
      : Object.assign(new Error('Audio LTC worklet load cancelled.'), { name: 'AbortError' });
  }

  const clampedCh = Math.max(0, Math.min(31, Math.floor(options.channel)));
  const channelCount = Math.max(1, Math.min(32, clampedCh + 1));
  const node = new AudioWorkletNode(ctx, LTC_WORKLET_PROCESSOR_NAME, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount,
    channelCountMode: 'explicit',
    channelInterpretation: 'discrete',
    processorOptions: {
      channel: clampedCh,
      frameRate: options.frameRate,
    },
  });

  // Zero-gain sink keeps Chromium's audio graph pulling while guaranteeing 0.00 silence at speakers.
  const sink = ctx.createGain();
  sink.gain.value = 0;
  node.connect(sink);
  sink.connect(ctx.destination);

  node.port.onmessage = (event: MessageEvent<LtcWorkletFrameMessage>) => {
    if (event.data && event.data.type === 'ltc-frame') {
      options.onFrame(event.data);
    }
  };

  let disposed = false;

  return {
    node,
    sink,
    configure(patch) {
      if (disposed) return;
      if (patch.channel !== undefined && Number.isFinite(patch.channel)) {
        const nextCh = Math.max(0, Math.min(31, Math.floor(patch.channel)));
        const nextCount = Math.max(1, Math.min(32, nextCh + 1));
        if (node.channelCount !== nextCount) {
          node.channelCount = nextCount;
        }
        const msg: LtcWorkletConfigMessage = { type: 'config', channel: nextCh, frameRate: patch.frameRate, reset: patch.reset };
        node.port.postMessage(msg);
        return;
      }
      const msg: LtcWorkletConfigMessage = { type: 'config', ...patch };
      node.port.postMessage(msg);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      // R3-6: Explicitly tell the processor to return `false` from `process()`, close MessagePort, and disconnect graph.
      try { node.port.postMessage({ type: 'stop' }); } catch { /* ignore */ }
      node.port.onmessage = null;
      try { (node.port as MessagePort & { close?: () => void }).close?.(); } catch { /* ignore */ }
      try { node.disconnect(); } catch { /* ignore */ }
      try { sink.disconnect(); } catch { /* ignore */ }
    },
  };
}
