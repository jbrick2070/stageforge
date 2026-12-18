import { expect, test } from '@playwright/test';

async function waitFrames(page, count = 3) {
  await page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let i = 0;
        const step = () => (++i >= n ? resolve() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      }),
    count,
  );
}

test("measures Detroit Act 1's first 20 seconds", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  page.on('dialog', (dialog) => void dialog.accept());

  await page.goto('/?probe&no-sw');
  await page.waitForFunction(
    () =>
      typeof window.stageforgeProbe?.startConcertAct === 'function' &&
      typeof window.stageforgeProbe?.graphicsProbe === 'function',
    undefined,
    { timeout: 30_000 },
  );

  await page.evaluate(() => window.stageforgeProbe.startConcertAct(0));
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId), {
      timeout: 30_000,
    })
    .toBe('detroit-act-1');

  const samples = [];
  for (let s = 1; s <= 19; s++) {
    await page.evaluate((sec) => window.stageforgeProbe.seekConcertTrack(sec), s);
    await expect
      .poll(
        async () => {
          const t = await page.evaluate(() => window.stageforgeProbe.renderedPlaybackTime());
          return typeof t === 'number' && t >= s - 0.05 && t <= s + 1;
        },
        { timeout: 10_000, message: `Detroit Act 1 seek to ${s}s` },
      )
      .toBe(true);
    await waitFrames(page, 3);
    const y = await page.evaluate(() => window.stageforgeProbe.stepAndReadLuminance(16.667).grid.whole.y);
    samples.push(y);
  }

  console.log(`DETROIT_OPENING_1_TO_19: ${JSON.stringify(samples)}`);
  await testInfo.attach('detroit-opening.json', {
    body: JSON.stringify(samples, null, 2),
    contentType: 'application/json',
  });

  expect(samples).toHaveLength(19);
  for (const value of samples) {
    expect(Number.isFinite(value)).toBe(true);
  }
});
