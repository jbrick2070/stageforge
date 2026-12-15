import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

export async function loadOfflineVideoTake(page, { withTake = true } = {}) {
  const show = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
  show.version = 9;
  show.$schema = show.$schema.replace('show-v3.', 'show-v9.');
  const screen = (name, offsetSeconds, playing = false) => ({ target: 'main-led', kind: 'video', name, offsetSeconds, playing });
  const desk = screen('desk.webm', 0.4);
  const first = screen('first.webm', 0, true);
  const second = screen('second.webm', 0.375);
  const firstImage = { ...desk, name: 'first.png', kind: 'image' };
  const secondImage = { ...firstImage, name: 'second.png' };
  const levels = (beamIntensity, washIntensity) => ({ beamIntensity, washIntensity });
  const cueFade = { durationMs: 4000, from: levels(0.2, 0.4), to: levels(0.8, 0.6) };
  show.stage.screenEvents = [];
  show.look.led = { ...show.look.led, enabled: true, brightness: 1, visualMode: 'custom' };
  show.media.screen = { ...desk, playing: !withTake };
  show.timeline.events = [
    { ...show.timeline.events[0], look: show.look, screen: desk },
    { atMs: 8000, cueFade },
    { atMs: 10000, screen: first, look: cueFade.to, cueFade },
    { atMs: 12084, screen: second },
    { atMs: 12167, look: cueFade.to },
    { atMs: 12300, screen: { ...second, playing: true } },
    { atMs: 13000, screen: firstImage },
    { atMs: 13200, screen: secondImage },
  ];
  if (!withTake) delete show.timeline;
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  await files.getByLabel('Open show file').setInputFiles({
    name: 'offline-video.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(files).toBeHidden();
  const firstBytes = await readFile(new URL('../fixtures/transport.webm', import.meta.url));
  const secondBytes = await readFile(new URL('../fixtures/sprint23-colour-bars.webm', import.meta.url));
  const imageBytes = await readFile(new URL('../fixtures/sprint23-colour-bars.png', import.meta.url));
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const clips = [
    { name: desk.name, mimeType: 'video/webm', buffer: firstBytes },
    { name: first.name, mimeType: 'video/webm', buffer: firstBytes },
    { name: second.name, mimeType: 'video/webm', buffer: secondBytes },
    { name: firstImage.name, mimeType: 'image/png', buffer: imageBytes },
    { name: secondImage.name, mimeType: 'image/png', buffer: imageBytes },
  ];
  await files.getByLabel('Relink media files').setInputFiles(withTake ? clips : clips.slice(0, 1));
  await expect(files.getByRole('status')).toHaveText(withTake ? 'Relinked 5 media references.' : 'Relinked 1 media reference.');
  await files.getByRole('button', { name: 'Close Show files' }).click();
  if (withTake) await page.getByRole('button', { name: 'Show cues', exact: true }).click();
}

export async function readOfflineVideoFrame(page) {
  return page.evaluate(() => {
    const probe = window.stageforgeProbe;
    const video = probe.getOfflineSessionHost().customVideoEl;
    if (!video || video.seeking || video.readyState < 2) return null;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 4;
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0, 4, 4);
    return {
      src: video.src, seconds: video.currentTime, paused: video.paused,
      preview: probe.cuePreview(), pixels: Array.from(context.getImageData(0, 0, 4, 4).data),
    };
  });
}

export async function seekOfflineVideoTake(page, atMs, clipSeconds) {
  await page.getByRole('slider', { name: 'Take position' }).fill(String(atMs));
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.takeState().timeMs)).toBe(atMs);
  await expect.poll(async () => (await readOfflineVideoFrame(page))?.seconds).toBeCloseTo(clipSeconds, 2);
  return readOfflineVideoFrame(page);
}

export function exportOfflineVideoTake(page, mode = 'complete', startMs = 12000) {
  return page.evaluate(async ({ mode, startMs }) => {
    const probe = window.stageforgeProbe;
    const session = probe.getOfflineSessionHost();
    const abort = new AbortController();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 4;
    const context = canvas.getContext('2d');
    const frames = [];
    try {
      const result = await probe.runOfflineExportForTest({
        resolution: '720p', fpsPreset: '60', startMs, durationMs: 250, includeAudio: false,
        destination: 'memory-blob', skipAutoDownload: true, signal: abort.signal,
        onPreEncodeFrame: () => {
          const video = session.customVideoEl;
          if (!video || video.seeking || video.readyState < 2) throw new Error('Captured before video was ready');
          context.drawImage(video, 0, 0, 4, 4);
          frames.push({
            src: video.src, seconds: video.currentTime, paused: video.paused,
            preview: probe.cuePreview(), pixels: Array.from(context.getImageData(0, 0, 4, 4).data),
          });
          if (frames.length === 7 && mode === 'cancel') abort.abort();
          if (frames.length === 7 && mode === 'fail') {
            probe.patchShowState({ masterDimmer: 0.377 });
            throw new Error('Injected frame failure');
          }
        },
      }, { getAudioSourceSpec: () => ({ kind: 'none' }) });
      return { canceled: result.canceled, count: result.frameCount, frames };
    } catch (error) {
      return { error: error.message, frames };
    }
  }, { mode, startMs });
}
