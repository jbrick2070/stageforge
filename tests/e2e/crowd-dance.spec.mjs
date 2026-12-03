import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const { bpm, firstDownbeatMs } = JSON.parse(readFileSync(new URL('../../public/demo/track.json', import.meta.url)));
const averageHop = sample => sample.people.reduce((sum, person) => sum + person.hop, 0) / sample.people.length;

async function seekPlaying(page, seconds) {
  await page.evaluate(time => window.stageforgeProbe.seekTrack(time), seconds);
  await expect.poll(() => page.evaluate(() => {
    const probe = window.stageforgeProbe;
    const time = probe.renderedPlaybackTime();
    return time !== null && !probe.crowdDance().settling ? time : null;
  }), { timeout: 15_000 }).toBeGreaterThanOrEqual(seconds + 4 * 60 / bpm);
}

async function samplePlaying(page, period, phase, tolerance) {
  let sample;
  await expect.poll(async () => {
    sample = await page.evaluate(({ bpm, firstDownbeatMs }) => {
      const probe = window.stageforgeProbe;
      const time = probe.renderedPlaybackTime();
      return time === null ? null : {
        beat: (time * 1000 - firstDownbeatMs) * bpm / 60000,
        dance: probe.crowdDance(),
      };
    }, { bpm, firstDownbeatMs });
    if (!sample) return false;
    const cycles = (sample.beat - phase) / period;
    return Math.abs(cycles - Math.round(cycles)) * period <= tolerance;
  }, { intervals: [16], timeout: 20_000 }).toBe(true);
  const difference = (sample.beat - sample.dance.barBeat) / 4;
  expect(Math.abs(difference - Math.round(difference)) * 4).toBeLessThan(0.02);
  return sample.dance;
}

test('demo crowd follows the beat and sections with static instance matrices', async ({ page }) => {
  const shaderErrors = [];
  page.on('console', message => {
    if (/THREE\.WebGLProgram.*Shader Error/i.test(message.text())) shaderErrors.push(message.text());
  });
  await page.goto('/?probe', { waitUntil: 'commit' });
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe))).toBe(true);
  // Promotion and LOD writes are covered by the detailed humans spec.
  await page.evaluate(() => window.stageforgeProbe.setRenderSettings({ detailedHumans: false }));
  await page.getByRole('button', { name: 'Play demo', exact: true }).click();
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  await expect(pause).toBeVisible();

  await seekPlaying(page, 22);
  const build = await samplePlaying(page, 4, 0, 0.13);
  expect(build.energy).toBeCloseTo(0.24);
  await seekPlaying(page, 40);
  const drop = await samplePlaying(page, 4, 0, 0.13);
  expect(drop.energy).toBeCloseTo(0.94);
  expect(averageHop(drop)).toBeGreaterThan(averageHop(build) + 0.10);
  expect(drop.beatsPerMs).toBeCloseTo(bpm / 60000, 8);

  await seekPlaying(page, 72);
  const peak = await samplePlaying(page, 1, 0, 0.10);
  const middle = await samplePlaying(page, 1, 0.5, 0.10);
  expect(peak.people).toHaveLength(50);
  expect(new Set(peak.people.map(person => person.style)).size).toBeGreaterThanOrEqual(3);
  expect(peak.people.filter((person, index) =>
    person.hop > 0.07 && middle.people[index].hop < 0.012).length).toBeGreaterThan(25);
  expect(peak.matrixVersions).toEqual(build.matrixVersions);
  expect(middle.matrixVersions).toEqual(peak.matrixVersions);

  await pause.click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.crowdDance().beatsPerMs)).toBe(0);
  const idle = await page.evaluate(() => window.stageforgeProbe.crowdDance());
  expect(averageHop(idle)).toBe(0);
  expect(idle.people.some(person => Math.abs(person.sway) > 0.001)).toBe(true);
  const policies = await page.evaluate(() => {
    const probe = window.stageforgeProbe;
    probe.setPreviewFramesPaused(true);
    try {
      const poses = [];
      probe.setRenderSettings({ reducedEffects: true });
      poses.push(probe.crowdDance());
      probe.setRenderSettings({ reducedEffects: false });
      probe.setPrefersReducedMotion(true);
      poses.push(probe.crowdDance());
      probe.setPrefersReducedMotion(false);
      probe.setCrowdPoseFrozen(true);
      poses.push(probe.crowdDance());
      return poses;
    } finally {
      probe.setPreviewFramesPaused(false);
    }
  });
  for (const frozen of policies) {
    expect(frozen.people.every(person => person.hop === 0 && person.sway === 0 && person.nod === 0)).toBe(true);
    expect(frozen.matrixVersions).toEqual(peak.matrixVersions);
  }
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  expect(shaderErrors).toEqual([]);
});
