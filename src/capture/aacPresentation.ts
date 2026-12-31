import { ArrayBufferTarget, Muxer } from './vendor/mp4Muxer.mjs';

export const AAC_BLOCK_SAMPLES = 1024;
export const AAC_LEAD_SAMPLES = 4096;
const MAX_ENCODER_DELAY_SAMPLES = 4096;
// Cover the edited end even when an encoder buffers or drops its final partial packet.
export const AAC_TAIL_SAMPLES = MAX_ENCODER_DELAY_SAMPLES + AAC_BLOCK_SAMPLES;
const CALIBRATION_SAMPLES = 16_384;
const CALIBRATION_TIMEOUT_MS = 5000;
const SUCCESS_CACHE_LIMIT = 16;
const successfulOffsets = new Map<string, number>();

export type AacPresentationConfig = Readonly<{
  codec: string;
  sampleRate: number;
  numberOfChannels: number;
  bitrate: number;
}>;

function calibrationSignal(channel: number): Float32Array {
  const pcm = new Float32Array(CALIBRATION_SAMPLES);
  let state = (0x21453ad9 ^ (channel * 0x165667b1)) >>> 0;
  for (let i = 0; i < pcm.length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const marker = i < 384 || i >= pcm.length - 384;
    pcm[i] = ((state >>> 0) / 2147483648 - 1) * (marker ? 0.72 : 0.32);
  }
  return pcm;
}

function similarity(source: Float32Array, decoded: Float32Array, start: number, count: number, offset: number, stride = 1): number {
  if (start + offset < 0 || start + offset + count > decoded.length) return 0;
  let dot = 0;
  let referenceEnergy = 0;
  let decodedEnergy = 0;
  for (let i = start; i < start + count; i += stride) {
    const a = source[i];
    const b = decoded[i + offset];
    dot += a * b;
    referenceEnergy += a * a;
    decodedEnergy += b * b;
  }
  // A good correlation with almost silent or clipped output does not verify the marker.
  if (decodedEnergy < referenceEnergy * 0.16 || decodedEnergy > referenceEnergy * 4) return 0;
  return dot / Math.sqrt(referenceEnergy * decodedEnergy);
}

function windowOffset(source: Float32Array, decoded: Float32Array, start: number): number | null {
  const count = 2048;
  const scores: number[] = [];
  let bestOffset = 0;
  let bestScore = 0;
  // Scan every sample offset. Sampling the waveform on a stride keeps the search bounded.
  for (let delay = 0; delay <= MAX_ENCODER_DELAY_SAMPLES; delay++) {
    const offset = AAC_LEAD_SAMPLES + delay;
    const score = similarity(source, decoded, start, count, offset, 4);
    scores.push(score);
    if (score > bestScore) {
      bestScore = score;
      bestOffset = offset;
    }
  }
  const competing = scores.some((score, delay) =>
    Math.abs(AAC_LEAD_SAMPLES + delay - bestOffset) > 1 && score > bestScore - 0.15);
  return bestScore >= 0.70 && !competing && similarity(source, decoded, start, count, bestOffset) >= 0.70
    ? bestOffset : null;
}

function hasAlignedEdges(source: Float32Array, decoded: Float32Array, offset: number): boolean {
  return similarity(source, decoded, 0, 384, offset) >= 0.65
    && similarity(source, decoded, source.length - 384, 384, offset) >= 0.65;
}

/** Measure the raw AAC offset and require the same offset at both interior windows and both edges. */
export function measureAacOffset(reference: Float32Array, decoded: Float32Array): number | null {
  if (reference.length < 8192) return null;
  const early = windowOffset(reference, decoded, 1024);
  const late = windowOffset(reference, decoded, reference.length - 3072);
  return early !== null && early === late && hasAlignedEdges(reference, decoded, early) ? early : null;
}

type Packet = { chunk: EncodedAudioChunk; metadata?: EncodedAudioChunkMetadata };

function calibrationContainer(config: AacPresentationConfig, packets: Packet[], mediaStartSamples?: number): ArrayBuffer {
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    audio: { codec: 'aac', sampleRate: config.sampleRate, numberOfChannels: config.numberOfChannels },
    fastStart: false,
    firstTimestampBehavior: 'strict',
    ...(mediaStartSamples === undefined ? {} : {
      audioPresentation: { mediaStartSamples, durationSamples: CALIBRATION_SAMPLES },
    }),
  });
  for (const { chunk, metadata } of packets) muxer.addAudioChunk(chunk, metadata);
  muxer.finalize();
  return target.buffer;
}

/** Probe the exact AAC encoder settings with synthetic PCM, then verify the edited MP4 with the browser decoder. */
export async function calibrateAacPresentation(
  config: AacPresentationConfig,
  signal?: AbortSignal,
): Promise<number | null> {
  const cancelError = () => new DOMException('Offline export canceled.', 'AbortError');
  if (signal?.aborted) throw cancelError();
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined' || typeof OfflineAudioContext === 'undefined') return null;
  const { codec, sampleRate, numberOfChannels, bitrate } = config;
  if (!/^mp4a\.40\.2$/i.test(codec) || !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000
    || ![1, 2].includes(numberOfChannels) || !Number.isFinite(bitrate) || bitrate <= 0) return null;
  const key = JSON.stringify([codec, sampleRate, numberOfChannels, bitrate, AAC_LEAD_SAMPLES]);
  const cached = successfulOffsets.get(key);
  if (cached !== undefined) return cached;

  const resources: { encoder?: AudioEncoder } = {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: () => void = () => {};
  const deadline = performance.now() + CALIBRATION_TIMEOUT_MS;
  let finished = false;
  const checkActive = () => {
    if (finished || signal?.aborted || performance.now() >= deadline) throw cancelError();
  };
  const interrupted = new Promise<null>((resolve) => {
    stop = () => resolve(null);
    timer = setTimeout(stop, CALIBRATION_TIMEOUT_MS);
    signal?.addEventListener('abort', stop, { once: true });
  });
  try {
    const run = async () => {
      const refs = Array.from({ length: numberOfChannels }, (_, channel) => calibrationSignal(channel));
      const inputSamples = AAC_LEAD_SAMPLES + CALIBRATION_SAMPLES + AAC_TAIL_SAMPLES;
      const packets: Packet[] = [];
      let failed = false;
      const encoder = new AudioEncoder({
        output: (chunk, metadata) => {
          if (!finished) packets.push({ chunk, metadata });
        },
        error: () => { failed = true; },
      });
      resources.encoder = encoder;
      encoder.configure(config);
      for (let first = 0; first < inputSamples; first += AAC_BLOCK_SAMPLES) {
        checkActive();
        const count = Math.min(AAC_BLOCK_SAMPLES, inputSamples - first);
        const planar = new Float32Array(count * numberOfChannels);
        const from = Math.max(first, AAC_LEAD_SAMPLES);
        const to = Math.min(first + count, AAC_LEAD_SAMPLES + CALIBRATION_SAMPLES);
        if (to > from) {
          refs.forEach((ref, channel) => planar.set(
            ref.subarray(from - AAC_LEAD_SAMPLES, to - AAC_LEAD_SAMPLES), channel * count + from - first,
          ));
        }
        const frame = new AudioData({
          format: 'f32-planar', sampleRate, numberOfChannels, numberOfFrames: count,
          timestamp: Math.round(first * 1_000_000 / sampleRate), data: planar,
        });
        try {
          encoder.encode(frame);
        } finally {
          frame.close();
        }
      }
      await encoder.flush();
      checkActive();
      if (failed || !packets.length) return null;
      encoder.close();
      const decoder = new OfflineAudioContext(numberOfChannels, 1, sampleRate);
      const raw = await decoder.decodeAudioData(calibrationContainer(config, packets));
      checkActive();
      if (raw.numberOfChannels !== numberOfChannels || raw.sampleRate !== sampleRate) return null;
      const offsets = refs.map((ref, channel) => measureAacOffset(ref, raw.getChannelData(channel)));
      const mediaStart = offsets[0];
      if (mediaStart === null || !offsets.every((offset) => offset === mediaStart)) return null;
      checkActive();
      const edited = await decoder.decodeAudioData(calibrationContainer(config, packets, mediaStart));
      checkActive();
      if (edited.numberOfChannels !== numberOfChannels || edited.sampleRate !== sampleRate || edited.length !== CALIBRATION_SAMPLES) return null;
      const aligned = refs.every((ref, channel) => {
        const pcm = edited.getChannelData(channel);
        return hasAlignedEdges(ref, pcm, 0) && similarity(ref, pcm, 1024, 2048, 0) >= 0.70
          && similarity(ref, pcm, ref.length - 3072, 2048, 0) >= 0.70;
      });
      return aligned ? mediaStart : null;
    };
    const mediaStart = await Promise.race([run(), interrupted]);
    if (signal?.aborted) throw cancelError();
    if (mediaStart === null || performance.now() >= deadline) return null;
    if (successfulOffsets.size >= SUCCESS_CACHE_LIMIT) {
      const oldest = successfulOffsets.keys().next().value;
      if (oldest !== undefined) successfulOffsets.delete(oldest);
    }
    successfulOffsets.set(key, mediaStart);
    return mediaStart;
  } catch {
    if (signal?.aborted) throw cancelError();
    return null;
  } finally {
    finished = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    const { encoder } = resources;
    if (encoder && encoder.state !== 'closed') encoder.close();
  }
}
