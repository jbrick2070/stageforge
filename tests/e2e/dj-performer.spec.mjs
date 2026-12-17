import { expect, test } from '@playwright/test';
import { DETROIT_CONCERT_ACTS, buildConcertActTrackMap } from '../../src/data/concertSetlist.ts';
import { demoTrackMsForStep } from '../../src/data/demoTrack.ts';

const pollOptions = { timeout: 30_000 };

const dj = (page) => page.evaluate(() => window.stageforgeProbe.graphicsProbe().djPerformer);

/** Seconds on the track clock for a point in the first section of a role. */
function inFirst(actIndex, role, extraSeconds) {
  const map = buildConcertActTrackMap(DETROIT_CONCERT_ACTS[actIndex]);
  const section = map.timeline.sections.find((s) => s.role === role && s.bars >= 4);
  expect(section, `Act ${actIndex + 1} has a ${role} of at least 4 bars`).toBeTruthy();
  const barSeconds = (60 / map.bpm) * 4;
  return { seconds: demoTrackMsForStep(map, section.startStep) / 1000 + extraSeconds, barSeconds };
}

test('the DJ performer appears in Act 1 and Act 6, stays small, and raises an arm for a drop', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?probe&no-sw');
  page.on('dialog', (dialog) => void dialog.accept());
  await page.waitForFunction(() => typeof window.stageforgeProbe?.graphicsProbe === 'function', undefined, pollOptions);

  for (const actIndex of [0, 5]) {
    await page.evaluate((i) => window.stageforgeProbe.startConcertAct(i), actIndex);
    await expect.poll(
      () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId),
      pollOptions,
    ).toBe(DETROIT_CONCERT_ACTS[actIndex].id);

    // The performer loads lazily once the booth is built; it must stay within the budget.
    await expect.poll(async () => (await dj(page))?.meshCount ?? 0, pollOptions).toBeGreaterThan(0);
    const budget = await dj(page);
    expect(budget.meshCount).toBeLessThanOrEqual(10);
    expect(budget.triangles).toBeLessThanOrEqual(2000);

    // Half a second into a drop: arm up. A second after bar 2: arm down again. Seeks can be lost while the track loads.
    const up = inFirst(actIndex, 'drop', 0.5);
    await expect.poll(async () => {
      await page.evaluate((s) => window.stageforgeProbe.seekConcertTrack(s), up.seconds);
      await page.waitForTimeout(500);
      return (await dj(page)).raise;
    }, pollOptions).toBeGreaterThan(0.9);
    const down = inFirst(actIndex, 'drop', 2 * up.barSeconds + 1.2);
    await expect.poll(async () => {
      await page.evaluate((s) => window.stageforgeProbe.seekConcertTrack(s), down.seconds);
      await page.waitForTimeout(500);
      return (await dj(page)).raise;
    }, pollOptions).toBeLessThan(0.1);
  }
});
