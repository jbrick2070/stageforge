import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

let clampStart;
try {
  ({ clampStart } = await vite.ssrLoadModule('/src/components/EasyClipPanel.tsx'));
} finally {
  await vite.close();
}

test('clampStart keeps clip inside known song length', () => {
  // Drop near the end of a 120s song with a 30s clip pulls back to 90s.
  assert.equal(clampStart(110_000, 120_000, 30_000), 90_000);
  // Drop safely inside stays untouched.
  assert.equal(clampStart(40_000, 120_000, 15_000), 40_000);
  // Song shorter than the clip clamps to 0.
  assert.equal(clampStart(8_000, 10_000, 15_000), 0);
  assert.equal(clampStart(0, 10_000, 15_000), 0);
  // Negative input clamps to 0.
  assert.equal(clampStart(-5_000, 120_000, 15_000), 0);
});

test('clampStart leaves valid drop unchanged when songMs is null', () => {
  assert.equal(clampStart(40_000, null, 15_000), 40_000);
  assert.equal(clampStart(-2_000, null, 15_000), 0);
  assert.equal(clampStart(Number.NaN, null, 15_000), 0);
});
