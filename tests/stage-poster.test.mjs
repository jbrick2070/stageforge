import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

let posterMod;
let easyShareMod;
let easyBuildMod;
let openOnQuestMod;

try {
  posterMod = await vite.ssrLoadModule('/src/data/stagePoster.ts');
  easyShareMod = await vite.ssrLoadModule('/src/data/easyShare.ts');
  easyBuildMod = await vite.ssrLoadModule('/src/data/easyBuild.ts');
  openOnQuestMod = await vite.ssrLoadModule('/src/xr/OpenOnQuest.tsx');
} finally {
  await vite.close();
}

test('fitPosterTitle shrinks to fit, falls back to My stage, and wraps to 2 lines with ellipsis', () => {
  // Simple proportional measure: ~0.58 * fontSize per char.
  const measure = (text, fontSize) => text.length * fontSize * 0.58;

  const empty = posterMod.fitPosterTitle('   ', measure);
  assert.equal(empty.fontSize, 132);
  assert.deepEqual(empty.lines, ['My stage']);

  const short = posterMod.fitPosterTitle('Neon Club', measure);
  assert.equal(short.fontSize, 132);
  assert.deepEqual(short.lines, ['Neon Club']);

  const mid = posterMod.fitPosterTitle('Summer Festival Night', measure);
  assert.equal(mid.lines.length, 1);
  assert.ok(mid.fontSize < 132 && mid.fontSize >= 72);
  assert.ok(measure(mid.lines[0], mid.fontSize) <= posterMod.POSTER_TITLE_MAX_WIDTH);

  const forty = 'Festival Stage Wrapped Max Name For 2026!';
  const wrapped = posterMod.fitPosterTitle(forty, measure);
  assert.equal(wrapped.fontSize, 72);
  assert.equal(wrapped.lines.length, 2);
  assert.ok(measure(wrapped.lines[0], 72) <= posterMod.POSTER_TITLE_MAX_WIDTH);
  assert.ok(measure(wrapped.lines[1], 72) <= posterMod.POSTER_TITLE_MAX_WIDTH);

  const giant = 'Super Long Unforgettable Touring Stage Production Name That Definitely Needs Ellipsis';
  const truncated = posterMod.fitPosterTitle(giant, measure);
  assert.equal(truncated.fontSize, 72);
  assert.equal(truncated.lines.length, 2);
  assert.ok(truncated.lines[1].endsWith('…'));
  assert.ok(measure(truncated.lines[0], 72) <= posterMod.POSTER_TITLE_MAX_WIDTH);
  assert.ok(measure(truncated.lines[1], 72) <= posterMod.POSTER_TITLE_MAX_WIDTH);
});

test('shouldIncludePosterQr, posterRoomSubtitle, and QR path match easyShareUrl', () => {
  assert.equal(posterMod.shouldIncludePosterQr(''), false);
  assert.equal(posterMod.shouldIncludePosterQr('a'.repeat(900)), true);
  assert.equal(posterMod.shouldIncludePosterQr('a'.repeat(901)), false);
  assert.equal(posterMod.posterRoomSubtitle('club'), 'Club stage · StageForge');
  assert.equal(posterMod.posterRoomSubtitle('festival'), 'Festival stage · StageForge');

  const recipe = easyBuildMod.EASY_KITS.club;
  const url = easyShareMod.easyShareUrl(recipe, {
    protocol: 'http:',
    hostname: '127.0.0.1',
    origin: 'http://127.0.0.1:4173',
    pathname: '/',
  });
  assert.equal(posterMod.shouldIncludePosterQr(url), true);
  const qr = openOnQuestMod.qrPath(url);
  assert.ok(qr.size > 20);
  assert.ok(qr.d.length > 50);
});

test('waitForPosterHostReady polls until out of standby, then waits 2 frames and adds 300ms settle', async () => {
  const calls = [];
  let checks = 0;
  const wasStandby = await posterMod.waitForPosterHostReady(
    { isViewportInStandby: () => ++checks <= 3 },
    async (frames, extraMs) => { calls.push([frames, extraMs]); },
  );
  assert.equal(wasStandby, true);
  assert.deepEqual(calls, [[1, 0], [1, 0], [2, 300]]);

  const calls2 = [];
  const wasStandby2 = await posterMod.waitForPosterHostReady(
    { isViewportInStandby: () => false },
    async (frames, extraMs) => { calls2.push([frames, extraMs]); },
  );
  assert.equal(wasStandby2, false);
  assert.deepEqual(calls2, [[2, 0]]);
});

test('qrPath produces identical output for the exact easyShareUrl string', () => {
  const recipe = { ...easyBuildMod.EASY_KITS.club, name: 'Test Poster Stage' };
  const exactUrl = easyShareMod.easyShareUrl(recipe, {
    protocol: 'https:',
    hostname: 'jbrick2070.github.io',
    origin: 'https://jbrick2070.github.io',
    pathname: '/stageforge/',
  });
  assert.equal(posterMod.shouldIncludePosterQr(exactUrl), true);
  const qr1 = openOnQuestMod.qrPath(exactUrl);
  const qr2 = openOnQuestMod.qrPath(exactUrl);
  const qrDifferent = openOnQuestMod.qrPath(`${exactUrl}x`);
  assert.deepEqual(qr1, qr2);
  assert.notEqual(qr1.d, qrDifferent.d);
});
