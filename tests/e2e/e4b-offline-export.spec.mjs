import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { exportOfflineVideoTake, loadOfflineVideoTake, readOfflineVideoFrame, seekOfflineVideoTake } from '../support/offline-take-video.mjs';

const POLL = { timeout: 25_000 };

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

async function waitStudioReady(page) {
  await expect.poll(
    () => page.evaluate(() => Boolean(window.stageforgeProbe?.runOfflineExportForTest)),
    POLL,
  ).toBe(true);
}

test('offline video matches Studio clip and cue fade samples, then restores the desk on every exit', async ({ page }) => {
  test.setTimeout(75_000);
  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);
  await loadOfflineVideoTake(page);
  const first = await seekOfflineVideoTake(page, 12000, 2);
  const held = await seekOfflineVideoTake(page, 12100, 0.375);
  const afterFade = await seekOfflineVideoTake(page, 12200, 0.375);
  expect(await seekOfflineVideoTake(page, 12000, 2)).toEqual(first);
  const desk = await seekOfflineVideoTake(page, 9000, 0.4);
  expect(first.src).not.toBe(held.src);
  expect(first.pixels).not.toEqual(held.pixels);
  expect(desk.src).not.toBe(first.src);
  expect(first.preview).toEqual({ beamIntensity: 0.5, washIntensity: 0.5 });
  expect(held.preview).not.toBeNull();
  expect(afterFade.preview).toBeNull();
  expect(desk.preview).not.toBeNull();

  const completed = await exportOfflineVideoTake(page);
  expect(completed).toMatchObject({ canceled: false, count: 15 });
  expect(completed.frames[0]).toEqual(first);
  expect(completed.frames[6]).toEqual(held);
  expect(completed.frames[12]).toEqual(afterFade);
  expect(completed.frames[14]).toEqual(afterFade);
  await expect.poll(() => readOfflineVideoFrame(page)).toEqual(desk);

  const cancelled = await exportOfflineVideoTake(page, 'cancel');
  expect(cancelled.canceled).toBe(true);
  expect(cancelled.frames[6]).toEqual(held);
  await expect.poll(() => readOfflineVideoFrame(page)).toEqual(desk);
  const failed = await exportOfflineVideoTake(page, 'fail');
  expect(failed.error).toBe('Injected frame failure');
  await expect.poll(() => readOfflineVideoFrame(page)).toEqual({ ...desk, preview: null });
  expect(await page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().currentState.masterDimmer)).toBe(0.377);
});

test('offline export renders the new image on the first frame at the cut', async ({ page }) => {
  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);
  await loadOfflineVideoTake(page);
  const sources = await page.evaluate(async () => {
    const probe = window.stageforgeProbe;
    const engine = probe.getOfflineSessionHost();
    const sources = [];
    await probe.runOfflineExportForTest({
      resolution: '720p', fpsPreset: '60', startMs: 13150, durationMs: 250, includeAudio: false,
      destination: 'memory-blob', skipAutoDownload: true,
      onPreEncodeFrame: () => sources.push({ decoded: engine.customTex?.image?.src, bound: engine.currentState.led.customMediaUrl }),
    }, { getAudioSourceSpec: () => ({ kind: 'none' }) });
    return sources;
  });
  expect(sources).toHaveLength(15);
  expect(sources[3].bound).not.toBe(sources[2].bound);
  for (const source of sources) {
    expect(source.bound).toMatch(/^blob:/);
    expect(source.decoded).toBe(source.bound);
  }
});

test('playing desk video range exports repeat from the show clock across different desk positions', async ({ page }) => {
  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);
  await loadOfflineVideoTake(page, { withTake: false });
  const results = [];
  for (const position of [0.5, 2.5]) {
    await page.evaluate(seconds => window.stageforgeProbe.getOfflineSessionHost().restoreScreenTransport(true, seconds), position);
    await expect.poll(async () => {
      const video = await readOfflineVideoFrame(page);
      return video && !video.paused && video.seconds >= position - 0.05 && video.seconds < position + 0.8;
    }).toBe(true);
    results.push(await exportOfflineVideoTake(page, 'complete', 1000));
  }
  expect(results[0]).toMatchObject({ canceled: false, count: 15 });
  expect(results[0].frames[0].seconds).toBe(1);
  expect(results[1]).toEqual(results[0]);
});

test('an export without a take uses the authored levels and resumes the running desk fade', async ({ page }) => {
  const show = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
  show.version = 9;
  show.$schema = show.$schema.replace('show-v3.', 'show-v9.');
  show.cues[1].fadeSeconds = 60;
  show.stage.screenEvents = [];
  delete show.timeline;

  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  await files.getByLabel('Open show file').setInputFiles({
    name: 'desk-fade.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(files).toBeHidden();
  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await page.getByRole('button', { name: 'Cue 2, Drummer in amber' }).press('Enter');
  const readFade = () => page.evaluate(() => window.stageforgeProbe.cuePreview()?.washIntensity);
  await expect.poll(readFade).toBeGreaterThan(0);

  const exported = await page.evaluate(async () => {
    const probe = window.stageforgeProbe;
    const previews = [];
    await probe.runOfflineExportForTest({
      resolution: '720p', fpsPreset: '24', durationMs: 250, includeAudio: false,
      destination: 'memory-blob', skipAutoDownload: true,
      onPreEncodeFrame: () => previews.push(probe.cuePreview()),
    }, { getAudioSourceSpec: () => ({ kind: 'none' }) });
    return { previews, restored: probe.cuePreview()?.washIntensity };
  });
  expect(exported.previews).toEqual(Array(6).fill(null));
  expect(exported.restored).toBeGreaterThan(0);
  await expect.poll(readFade).toBeGreaterThan(exported.restored);
});

test('offline take export restores authored state on cancellation and re-exports from the requested frame', async ({ page }) => {
  const show = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
  show.look.masterDimmer = 0.9;
  const opening = show.timeline.events[0];
  show.timeline.events = [[0, 0.2], [300, 0.4], [300, 0.6], [600, 0.8]]
    .map(([atMs, masterDimmer]) => ({ ...opening, atMs, look: { ...opening.look, masterDimmer } }));
  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  await files.getByLabel('Open show file').setInputFiles({
    name: 'offline-take.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(files).toBeHidden();

  const result = await page.evaluate(async () => {
    const probe = window.stageforgeProbe;
    const session = probe.getOfflineSessionHost();
    const host = probe.createOfflineExportHostForTest({ getAudioSourceSpec: () => ({ kind: 'none' }) });
    const options = { resolution: '720p', fpsPreset: '24', includeAudio: false, destination: 'memory-blob', skipAutoDownload: true };
    const abort = new AbortController();
    const cancelled = await probe.runOfflineExportForTest({
      ...options, startMs: 600, durationMs: 500, signal: abort.signal,
      onProgress: ({ frameIndex }) => { if (frameIndex >= 3) abort.abort(); },
    }, host);
    const afterCancel = session.currentState.masterDimmer;
    const frames = [];
    const retry = await probe.runOfflineExportForTest({
      ...options, startMs: 250, durationMs: 250,
      onPreEncodeFrame: () => { frames.push(session.currentState.masterDimmer); },
    }, host);
    return { cancelled: cancelled.canceled, afterCancel, frameCount: retry.frameCount, frames, afterRetry: session.currentState.masterDimmer };
  });
  expect(result).toEqual({ cancelled: true, afterCancel: 0.9, frameCount: 6, frames: [0.2, 0.2, 0.6, 0.6, 0.6, 0.6], afterRetry: 0.9 });
});

test('E4b Offline Export real UI click-through + WebCodecs MP4/WebM export: exact frame count, A/V duration alignment, decoded video & viewport restore @safety', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);

  // 1. Real UI click-through via CaptureExportModal -> createOfflineExportHost -> createCaptureInterlock -> Web File System Access stream!
  await page.evaluate(() => {
    const writes = [];
    let closed = false;
    let aborted = false;
    window.__e4bUiStream = {
      writes,
      get closed() { return closed; },
      get aborted() { return aborted; },
    };
    window.showSaveFilePicker = async (opts) => ({
      name: opts?.suggestedName || 'ui-export.mp4',
      createWritable: async () => ({
        write: async (cmd) => {
          const bytes = cmd?.data instanceof Uint8Array ? cmd.data : new Uint8Array(cmd?.data || 0);
          writes.push({ position: cmd?.position ?? 0, head: Array.from(bytes.slice(0, 12)), length: bytes.byteLength });
        },
        close: async () => { closed = true; },
        abort: async () => { aborted = true; },
      }),
    });
  });

  await page.getByTestId('topbar-capture-toggle').click();
  await expect(page.getByTestId('capture-export-modal')).toBeVisible(POLL);
  await expect(page.getByTestId('capture-tab-offline')).toBeVisible(POLL);
  await page.getByTestId('capture-tab-offline').click();
  await expect(page.getByTestId('offline-export-panel')).toBeVisible(POLL);
  await expect.poll(
    () => page.getByTestId('offline-codec-capability').textContent(),
    POLL,
  ).toMatch(/MP4|WebM/i);

  // Configure 720p / 24 fps / 1s and click the REAL production Export button!
  await page.getByTestId('offline-res-720p').click();
  await page.getByTestId('offline-fps-24').click();
  await page.getByTestId('offline-duration-input').fill('1');
  await expect(page.getByTestId('offline-export-start')).toBeEnabled(POLL);
  await page.getByTestId('offline-export-start').click();
  await expect(page.getByTestId('offline-export-result')).toContainText(/Exported .* · 1280×720 · 24 frames/i, { timeout: 60_000 });

  const uiStreamStats = await page.evaluate(() => ({
    closed: window.__e4bUiStream.closed,
    aborted: window.__e4bUiStream.aborted,
    writeCount: window.__e4bUiStream.writes.length,
    totalWritten: window.__e4bUiStream.writes.reduce((s, w) => Math.max(s, w.position + w.length), 0),
    interlockAfter: window.stageforgeProbe.captureInterlockActive(),
  }));
  expect(uiStreamStats.closed).toBe(true);
  expect(uiStreamStats.aborted).toBe(false);
  expect(uiStreamStats.writeCount).toBeGreaterThan(0);
  expect(uiStreamStats.totalWritten).toBeGreaterThan(2_000);
  expect(uiStreamStats.interlockAfter).toBe(false);

  // Close modal before running headless Blob inspection export.
  await page.getByTestId('capture-close').click();
  await expect(page.getByTestId('capture-export-modal')).toHaveCount(0);

  // 2. Run a real 1.5 s @ 30/1 fps = exact 45 frames 720p WebCodecs offline export with DemoScore audio & v23 camera track.
  const outcome = await page.evaluate(async () => {
    const beforePose = window.stageforgeProbe.cameraPose();
    const beforeCanvas = (() => {
      const c = document.querySelector('canvas');
      return { w: c?.width ?? 0, h: c?.height ?? 0 };
    })();
    const { codecProbe } = await window.stageforgeProbe.loadOfflineExportKit();
    const advertisedAudioMode = (await codecProbe.probeOfflineExportCodecs({
      width: 1280, height: 720, fpsPreset: '30', includeAudio: true, sampleRate: 48_000, numberOfChannels: 2,
    })).audioMode;

    const res = await window.stageforgeProbe.runOfflineExportForTest(
      {
        resolution: '720p',
        fpsPreset: '30',
        durationMs: 1500,
        showTitle: 'E4b Sync Test',
        includeAudio: true,
        useShowCameraTrack: true,
        destination: 'memory-blob',
        skipAutoDownload: true,
      },
      {
        getAudioSourceSpec: () => ({
          kind: 'demo',
          bpm: 128,
          startStep: 128,
          volume: 0.75,
          trackName: 'Arena Anthem',
        }),
        getCameraTrack: () => ({
          cameraShots: [
            { id: 'shot-a', name: 'Wide', position: [0, 7, 26], target: [0, 4, 0], fov: 50 },
            { id: 'shot-b', name: 'Close', position: [6, 5, 16], target: [0, 4, 0], fov: 42 },
          ],
          cues: [],
          timeline: {
            events: [
              { atMs: 0, shot: { id: 'shot-a', moveMs: 0, ease: 'cut' } },
              { atMs: 500, shot: { id: 'shot-b', moveMs: 700, ease: 'smooth' } },
            ],
          },
        }),
      },
    );

    const afterPose = window.stageforgeProbe.cameraPose();
    const afterCanvas = (() => {
      const c = document.querySelector('canvas');
      return { w: c?.width ?? 0, h: c?.height ?? 0 };
    })();

    if (!res.blob) {
      return { error: 'Missing exported Blob', res };
    }

    // Decode the actual exported video Blob in Chromium <video> to verify dimensions, exact duration, & visible frame!
    const url = URL.createObjectURL(res.blob);
    let videoMeta = null;
    try {
      videoMeta = await new Promise((resolve, reject) => {
        const v = document.createElement('video');
        v.muted = true;
        v.playsInline = true;
        v.preload = 'auto';
        const timer = setTimeout(() => reject(new Error('Timed out loading exported video in <video>')), 15_000);
        v.onerror = () => {
          clearTimeout(timer);
          reject(new Error(`Exported video failed to decode (code ${v.error?.code ?? 'unknown'})`));
        };
        v.onloadeddata = () => {
          v.currentTime = 0.5;
        };
        v.onseeked = () => {
          clearTimeout(timer);
          const probe = document.createElement('canvas');
          probe.width = 160;
          probe.height = 90;
          const ctx = probe.getContext('2d');
          ctx.drawImage(v, 0, 0, 160, 90);
          const px = ctx.getImageData(0, 0, 160, 90).data;
          let sum = 0;
          for (let i = 0; i < px.length; i += 4) {
            sum += (px[i] * 0.2126 + px[i + 1] * 0.7152 + px[i + 2] * 0.0722) / 255;
          }
          resolve({
            videoWidth: v.videoWidth,
            videoHeight: v.videoHeight,
            duration: v.duration,
            meanLuma: sum / (160 * 90),
          });
        };
        v.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }

    // Verify decoded audio sync within ~1 video frame (either muxed track or WAV sidecar).
    let audioCheck = null;
    const audioBlob = res.audioMode === 'wav-sidecar' ? res.wavSidecarBlob : res.blob;
    if (audioBlob) {
      const buf = await audioBlob.arrayBuffer();
      const ctx = new OfflineAudioContext(2, 128, 48_000);
      const decoded = await ctx.decodeAudioData(buf.slice(0));
      const ch0 = decoded.getChannelData(0);
      let sq = 0;
      for (let i = 0; i < ch0.length; i++) sq += ch0[i] * ch0[i];
      const beat0End = Math.min(ch0.length, Math.round(decoded.sampleRate * 0.12));
      let beat0Sq = 0;
      for (let i = 0; i < beat0End; i++) beat0Sq += ch0[i] * ch0[i];
      audioCheck = {
        durationSec: decoded.duration,
        framesPerChannel: decoded.length,
        channels: decoded.numberOfChannels,
        rms: Math.sqrt(sq / Math.max(1, ch0.length)),
        beat0Rms: Math.sqrt(beat0Sq / Math.max(1, beat0End)),
      };
    }

    return {
      canceled: res.canceled,
      container: res.container,
      videoCodec: res.videoCodec,
      audioMode: res.audioMode,
      advertisedAudioMode,
      width: res.width,
      height: res.height,
      frameCount: res.frameCount,
      totalBytes: res.totalBytes,
      videoMeta,
      audioCheck,
      beforeCanvas,
      afterCanvas,
      camDrift: Math.hypot(
        beforePose.position[0] - afterPose.position[0],
        beforePose.position[1] - afterPose.position[1],
        beforePose.position[2] - afterPose.position[2],
      ),
      interlockAfter: window.stageforgeProbe.captureInterlockActive(),
      dmxArmedAfter: window.stageforgeProbe.dmxArmed(),
    };
  });

  expect(outcome.error).toBeUndefined();
  expect(outcome.canceled).toBe(false);
  expect(outcome.frameCount).toBe(45); // Exact 1.5s * 30/1 fps!
  expect(outcome.width).toBe(1280);
  expect(outcome.height).toBe(720);
  expect(outcome.totalBytes).toBeGreaterThan(5_000);
  expect(outcome.videoMeta.videoWidth).toBe(1280);
  expect(outcome.videoMeta.videoHeight).toBe(720);
  // Video duration matches exact 1.5 s (45 frames @ 30/1 fps) within 1 video frame (33.4 ms).
  expect(Math.abs(outcome.videoMeta.duration - 1.5)).toBeLessThanOrEqual(0.034);
  expect(outcome.videoMeta.meanLuma).toBeGreaterThan(0.002);
  // Audio duration matches 1.5 s within 1 video frame + 1 AAC/Opus priming frame (~60 ms) and starts cleanly on beat 0.
  expect(outcome.audioCheck).not.toBeNull();
  if (outcome.advertisedAudioMode === 'aac') {
    expect(outcome.container).toBe('mp4');
    expect(outcome.audioMode).toBe('aac');
  }
  if (outcome.audioMode === 'aac') {
    expect(outcome.audioCheck.framesPerChannel).toBe(72_000);
  }
  expect(Math.abs(outcome.audioCheck.durationSec - 1.5)).toBeLessThanOrEqual(0.06);
  expect(Math.abs(outcome.audioCheck.durationSec - outcome.videoMeta.duration)).toBeLessThanOrEqual(0.06);
  expect(outcome.audioCheck.rms).toBeGreaterThan(0.005);
  expect(outcome.audioCheck.beat0Rms).toBeGreaterThan(0.005);
  // Viewport, camera, and safety interlock restored cleanly.
  expect(outcome.afterCanvas).toEqual(outcome.beforeCanvas);
  expect(outcome.camDrift).toBeLessThan(0.05);
  expect(outcome.interlockAfter).toBe(false);
  expect(outcome.dmxArmedAfter).toBe(false);
  // Force uncertainty only at AAC calibration decode. The new rate/channel
  // combination cannot use the successful 48 kHz stereo calibration above.
  const fallback = await page.evaluate(async () => {
    const probe = window.stageforgeProbe;
    const { codecProbe } = await probe.loadOfflineExportKit();
    const rate = 44_100;
    const capability = await codecProbe.probeOfflineExportCodecs({
      width: 1280, height: 720, fpsPreset: '24', includeAudio: true,
      sampleRate: rate, strictSampleRate: true, numberOfChannels: 1,
    });
    if (capability.audioMode !== 'aac') return null;
    const proto = OfflineAudioContext.prototype;
    const saved = Object.getOwnPropertyDescriptor(proto, 'decodeAudioData');
    let decodeCalls = 0;
    Object.defineProperty(proto, 'decodeAudioData', {
      configurable: true,
      value: () => {
        decodeCalls++;
        return Promise.reject(new DOMException('Test calibration decode failure', 'EncodingError'));
      },
    });
    try {
      const mono = new Float32Array(rate).fill(0.25);
      const result = await probe.runOfflineExportForTest({
        resolution: '720p', fpsPreset: '24', durationMs: 251,
        includeAudio: true, destination: 'memory-blob', skipAutoDownload: true,
      }, {
        getAudioSourceSpec: () => ({
          kind: 'pcm', audioOffsetMs: 10,
          track: { sampleRate: rate, numberOfChannels: 1, length: mono.length, durationMs: 1000,
            channels: [mono], mono, byteLength: mono.byteLength },
        }),
      });
      const wav = new DataView(await result.wavSidecarBlob?.slice(0, 44).arrayBuffer() ?? new ArrayBuffer(44));
      return {
        canceled: result.canceled, container: result.container, audioMode: result.audioMode,
        video: result.blob?.type, wavRate: wav.getUint32(24, true), wavBytes: wav.getUint32(40, true),
        notice: result.notices.some(notice => notice.includes('MP4 audio timing could not be verified')),
        decodeCalls, interlockAfter: probe.captureInterlockActive(),
      };
    } finally {
      if (saved) Object.defineProperty(proto, 'decodeAudioData', saved);
      else delete proto.decodeAudioData;
    }
  });
  if (fallback) {
    expect(fallback).toEqual({
      canceled: false, container: 'mp4', audioMode: 'wav-sidecar', video: 'video/mp4',
      wavRate: 44_100, wavBytes: Math.round(251 * 44.1) * 2,
      notice: true, decodeCalls: 1, interlockAfter: false,
    });
  }
  expect(errors).toEqual([]);
});

test('E4b Offline Strobe Export (EL11): decoded video enforces <= 3 Hz flash rate, disarms DMX, and supports clean cancel @safety', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 960, height: 540 });
  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);

  const result = await page.evaluate(async () => {
    const host = window.stageforgeProbe.getOfflineSessionHost();
    host.standby = false;
    const mockDmx = window.stageforgeProbe.armMockDmxListenerForTest();
    window.stageforgeProbe.setFullRateStrobeForTest(true);
    const dmxCountBefore = mockDmx.getCount();

    // 1. Export 2.0 s @ 24/1 fps = 48 frames while driving a rapid 10 Hz strobe on media clock.
    const res = await window.stageforgeProbe.runOfflineExportForTest(
      {
        resolution: '720p',
        fpsPreset: '24',
        durationMs: 2000,
        showTitle: 'Strobe Safety Check',
        includeAudio: false,
        useShowCameraTrack: false,
        destination: 'memory-blob',
        skipAutoDownload: true,
      },
      {
        getAudioSourceSpec: () => ({ kind: 'none' }),
        applyShowStateAtMs: (nowMs) => {
          const strobeOn = Math.floor(nowMs / 50) % 2 === 0;
          window.stageforgeProbe.patchShowState({
            autoDirector: false,
            masterDimmer: 1,
            blinderLevel: strobeOn ? 1 : 0,
            strobeRate: 1,
            beamIntensity: 0.5,
            washIntensity: 0.4,
          });
        },
      },
    );
    const dmxFramesDuringExport = mockDmx.getCount() - dmxCountBefore;

    // Decode the actual exported video across 24 evenly spaced timestamps in [0, 1.95 s]
    // and measure real frame luminance transitions (EL11).
    const url = URL.createObjectURL(res.blob);
    const lumaSamples = [];
    try {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.preload = 'auto';
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('Timed out loading strobe video')), 15_000);
        v.onerror = () => { clearTimeout(t); reject(new Error('Strobe video decode error')); };
        v.onloadeddata = () => { clearTimeout(t); resolve(); };
        v.src = url;
      });
      const probe = document.createElement('canvas');
      probe.width = 160;
      probe.height = 90;
      const ctx = probe.getContext('2d');
      for (let i = 0; i < 24; i++) {
        const tSec = (i * 1.92) / 24;
        await new Promise((resolve) => {
          const onSeeked = () => resolve();
          v.addEventListener('seeked', onSeeked, { once: true });
          v.currentTime = tSec;
        });
        ctx.drawImage(v, 0, 0, 160, 90);
        const px = ctx.getImageData(0, 0, 160, 90).data;
        let sum = 0;
        for (let k = 0; k < px.length; k += 4) {
          sum += (px[k] * 0.2126 + px[k + 1] * 0.7152 + px[k + 2] * 0.0722) / 255;
        }
        lumaSamples.push({ tMs: tSec * 1000, luma: sum / (160 * 90) });
      }
    } finally {
      URL.revokeObjectURL(url);
    }

    let minLuma = Infinity;
    let maxLuma = -Infinity;
    for (const s of lumaSamples) {
      if (s.luma < minLuma) minLuma = s.luma;
      if (s.luma > maxLuma) maxLuma = s.luma;
    }
    const mid = (minLuma + maxLuma) * 0.5;
    const hyst = Math.max(0.015, (maxLuma - minLuma) * 0.2);
    const transitions = [];
    let state = lumaSamples[0].luma > mid ? 1 : 0;
    for (let i = 1; i < lumaSamples.length; i++) {
      const next = lumaSamples[i].luma > mid + hyst ? 1 : lumaSamples[i].luma < mid - hyst ? 0 : state;
      if (next !== state) {
        transitions.push(lumaSamples[i].tMs);
        state = next;
      }
    }
    let maxFlashesInAny1sWindow = 0;
    for (let i = 0; i < transitions.length; i++) {
      let j = i;
      while (j < transitions.length && transitions[j] - transitions[i] < 1000) j++;
      const flashes = Math.ceil((j - i) / 2);
      if (flashes > maxFlashesInAny1sWindow) maxFlashesInAny1sWindow = flashes;
    }

    // 2. Verify clean cancellation mid-export releases interlock & restores viewport.
    const abortController = new AbortController();
    const cancelRes = await window.stageforgeProbe.runOfflineExportForTest(
      {
        resolution: '720p',
        fpsPreset: '30',
        durationMs: 3000,
        includeAudio: false,
        destination: 'memory-blob',
        skipAutoDownload: true,
        signal: abortController.signal,
        onProgress: (p) => {
          if (p.frameIndex >= 3) abortController.abort();
        },
      },
      { getAudioSourceSpec: () => ({ kind: 'none' }) },
    );

    return {
      frameCount: res.frameCount,
      dmxFramesDuringExport,
      dmxListenerAfter: host.dmxFrameListener !== undefined,
      fullRateAfter: window.stageforgeProbe.getFullRateStrobeForTest(),
      lumaSwing: maxLuma - minLuma,
      maxFlashesInAny1sWindow,
      cancelResultCanceled: cancelRes.canceled,
      interlockAfterCancel: window.stageforgeProbe.captureInterlockActive(),
    };
  });

  expect(result.frameCount).toBe(48);
  expect(result.dmxFramesDuringExport).toBe(0);
  expect(result.dmxListenerAfter).toBe(false);
  expect(result.fullRateAfter).toBe(false);
  expect(result.lumaSwing).toBeGreaterThan(0.01);
  expect(result.maxFlashesInAny1sWindow).toBeLessThanOrEqual(3);
  expect(result.cancelResultCanceled).toBe(true);
  expect(result.interlockAfterCancel).toBe(false);
  expect(errors).toEqual([]);
});
