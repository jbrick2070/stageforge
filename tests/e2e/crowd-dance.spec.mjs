import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const { bpm, firstDownbeatMs } = JSON.parse(readFileSync(new URL('../../public/demo/track.json', import.meta.url)));
const averageHop = sample => sample.people.reduce((sum, person) => sum + person.hop, 0) / sample.people.length;

async function samplePlaying(page, beat) {
  const seconds = firstDownbeatMs / 1000 + beat * 60 / bpm;
  await page.evaluate(time => window.stageforgeProbe.seekTrack(time), seconds);
  let sample;
  await expect.poll(async () => {
    sample = await page.evaluate(() => {
      const probe = window.stageforgeProbe;
      return { time: probe.renderedPlaybackTime(), dance: probe.crowdDance() };
    });
    return sample.time !== null && Math.abs(sample.time - seconds) < 0.001 &&
      !sample.dance.settling && sample.dance.musicMix === 1;
  }, { timeout: 15_000 }).toBe(true);
  const renderedBeat = (sample.time * 1000 - firstDownbeatMs) * bpm / 60000;
  const difference = (renderedBeat - sample.dance.barBeat) / 4;
  expect(Math.abs(difference - Math.round(difference)) * 4).toBeLessThan(0.02);
  return sample.dance;
}

test('demo crowd follows the beat and sections with static instance matrices @safety', async ({ page }) => {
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

  // Hold each real audio seek at its target so slow draws cannot miss a beat or reach the next section.
  await page.evaluate(() => {
    const nativeTime = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
    const heldTimes = new WeakMap();
    Object.defineProperty(HTMLAudioElement.prototype, 'currentTime', {
      configurable: true,
      get() { return heldTimes.get(this) ?? nativeTime.get.call(this); },
      set(seconds) {
        nativeTime.set.call(this, seconds);
        heldTimes.set(this, nativeTime.get.call(this));
      },
    });
  });

  const build = await samplePlaying(page, 52);
  expect(build.energy).toBeCloseTo(0.24);
  const drop = await samplePlaying(page, 88);
  expect(drop.energy).toBeCloseTo(0.94);
  // Under DL0b organic FFT-staggered jumping, Low/Mid/High pockets jump on distinct beat slots (0/2, 1/3, off-beats)
  // rather than all leaping on beat 0 in unison, so single-beat average hop rises cleanly (> +0.05) while bar-wide jump peaks are strong.
  const dropBeat1 = await samplePlaying(page, 89);
  const dropHalf = await samplePlaying(page, 88.5);
  expect(averageHop(drop)).toBeGreaterThan(averageHop(build) + 0.05);
  expect(Math.max(averageHop(drop), averageHop(dropBeat1), averageHop(dropHalf))).toBeGreaterThan(averageHop(build) + 0.05);
  expect(drop.beatsPerMs).toBeCloseTo(bpm / 60000, 8);

  const peak = await samplePlaying(page, 152);
  const middle = await samplePlaying(page, 152.5);
  expect(peak.people).toHaveLength(50);
  expect(new Set(peak.people.map(person => person.style)).size).toBeGreaterThanOrEqual(3);
  expect(new Set(peak.people.map(person => person.band)).size).toBe(3);
  expect(new Set(peak.people.map(person => person.rhythm)).size).toBe(3);
  // Under DL0b organic FFT-staggered jumping, double-beat and high-band dancers are active on half-beats (152.5)
  // while low-band downbeat dancers peak at 152 and settle by 152.5 (proving non-unison phase staggering).
  expect(middle.people.some(person => person.rhythm === 'double' && person.hop > 0.04)).toBe(true);
  const peakOnlyCount = peak.people.filter((person, index) =>
    person.hop > 0.07 && middle.people[index].hop < 0.012).length;
  expect(peakOnlyCount).toBeGreaterThanOrEqual(5);
  expect(peakOnlyCount).toBeLessThan(35);
  expect(peak.matrixVersions).toEqual(build.matrixVersions);
  expect(middle.matrixVersions).toEqual(peak.matrixVersions);

  // Switch Crowd Motion modes cleanly from Display settings (Wave L->R and Circular Ripple) with static matrices and zero shader errors.
  await page.getByTestId('display-settings-toggle').click();
  const modeSelect = page.getByTestId('render-crowd-dance-select');
  const rateSelect = page.getByTestId('render-crowd-wave-rate-select');
  await expect(modeSelect).toHaveValue('auto');
  await modeSelect.selectOption('wave-lr');
  await rateSelect.selectOption('fast');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.crowdDance().pattern?.activePattern)).toBe('wave-lr');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.crowdDance().pattern?.waveLrWeight)).toBeGreaterThan(0.5);
  await modeSelect.selectOption('ripple');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.crowdDance().pattern?.activePattern)).toBe('ripple');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.crowdDance().pattern?.rippleWeight)).toBeGreaterThan(0.5);
  await modeSelect.selectOption('auto');
  await page.keyboard.press('Escape');
  expect((await page.evaluate(() => window.stageforgeProbe.crowdDance())).matrixVersions).toEqual(peak.matrixVersions);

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
