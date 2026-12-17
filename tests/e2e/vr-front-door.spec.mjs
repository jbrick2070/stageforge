import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

const poll = { timeout: 30_000 };
const read = page => page.evaluate(() => window.stageforgeXrShowProbe.read());

async function enter(page, address) {
  await installFakeWebXr(page);
  await page.goto(address);
  await page.getByRole('button', { name: 'Enter XR Show', exact: true }).click({ timeout: 60_000 });
  await page.waitForFunction(() => {
    const show = window.stageforgeXrShowProbe?.read();
    return show?.mode === 'xr' && show.xr?.lastViews === 2 && show.orientationFadeComplete;
  }, undefined, poll);
}

test('a plain address opens Detroit Act 1 with the house lights up, then down, and blackout wins', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await enter(page, '/xr-show.html?probe&no-sw'); // front-door: default
  expect(await read(page)).toMatchObject({ showId: 'detroit-concert', actIndex: 0, rigVenue: 'theatre' });

  await page.evaluate(() => window.stageforgeXrShowProbe.seekToSeconds(0.5));
  await expect.poll(async () => (await read(page)).houseLights, poll).toBeGreaterThan(0.9);
  await page.evaluate(() => window.stageforgeXrShowProbe.setBlackoutForTest(true));
  await expect.poll(async () => (await read(page)).houseLights, poll).toBe(0);
  await page.evaluate(() => window.stageforgeXrShowProbe.setBlackoutForTest(false));
  await expect.poll(async () => (await read(page)).houseLights, poll).toBeGreaterThan(0.9);

  await page.evaluate(() => window.stageforgeXrShowProbe.seekToSeconds(20));
  await expect.poll(async () => (await read(page)).houseLights, poll).toBe(0);
  // A jump back in the music brings the lights up over a second, not in one frame.
  const rise = await page.evaluate(async () => {
    const probe = window.stageforgeXrShowProbe;
    const levels = [];
    probe.seekToSeconds(0);
    for (let frame = 0; frame < 600 && !(levels.at(-1) > 0.9); frame++) {
      await new Promise(requestAnimationFrame);
      levels.push(probe.read().houseLights);
    }
    return levels;
  });
  expect(rise.at(-1)).toBeGreaterThan(0.9);
  expect(rise.filter(level => level > 0.05 && level < 0.85).length, 'levels on the way up').toBeGreaterThan(3);

  await page.evaluate(() => window.stageforgeXrShowProbe.jumpToAct(1));
  await page.waitForFunction(() => {
    const show = window.stageforgeXrShowProbe.read();
    return show.actIndex === 1 && !show.actLoading && !show.intermissionActive;
  }, undefined, poll);
  expect((await read(page)).houseLights).toBe(0);
  expect(errors).toEqual([]);
});

test('a named Signal Tower opens Signal Tower with no house lights', async ({ page }) => {
  test.setTimeout(120_000);
  await enter(page, '/xr-show.html?probe&no-sw&show=signal-tower');
  expect(await read(page)).toMatchObject({ showId: 'signal-tower', houseLights: 0 });
});
