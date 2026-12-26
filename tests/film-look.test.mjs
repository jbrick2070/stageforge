import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server;
let motionBlur;
let stillCapture;

before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'error',
    server: { middlewareMode: true },
    appType: 'custom',
  });
  motionBlur = await server.ssrLoadModule('/src/capture/motionBlurAccumulator.ts');
  stillCapture = await server.ssrLoadModule('/src/capture/stillCapture.ts');
});

after(async () => {
  await server?.close();
});

test('Sprint 183: FILM_STEPS sums to 1', () => {
  const sum = motionBlur.FILM_STEPS.reduce((a, b) => a + b, 0);
  assert.ok(motionBlur.FILM_STEPS.length >= 4);
  assert.ok(Math.abs(sum - 1) < 1e-12, `expected FILM_STEPS sum 1, got ${sum}`);
});

test('Sprint 183: filmLookFits accepts 1080x1920 and rejects 3840x2160 with bloom on', () => {
  const phoneReport = stillCapture.evaluateStillResolutionCapability({
    width: 1080,
    height: 1920,
    bloomActive: true,
    maxTextureSize: 8192,
    maxRenderbufferSize: 8192,
  });
  assert.equal(phoneReport.allowed, true);
  assert.equal(motionBlur.filmLookFits(phoneReport.estimatedRtBytes, 1080, 1920), true);

  const fourKReport = stillCapture.evaluateStillResolutionCapability({
    width: 3840,
    height: 2160,
    bloomActive: true,
    maxTextureSize: 8192,
    maxRenderbufferSize: 8192,
  });
  assert.equal(motionBlur.filmLookFits(fourKReport.estimatedRtBytes, 3840, 2160), false);
});
