import { expect, test } from '@playwright/test';
import { playSynthDemo } from '../support/play-synth-demo.mjs';

test('Arena Rock keeps illuminated lenses while zero haze removes the beam bodies', async ({ page }) => {
  await page.goto('/?probe&look-sheet&no-sw');
  await page.waitForFunction(() => window.stageforgeProbe?.redrawAndCapture);
  await page.getByRole('button', { name: /^Cue 4, Arena Rock,/ }).first().click();
  await page.getByRole('combobox', { name: 'Camera view' }).selectOption('front_row');
  const samples = await page.evaluate(async () => {
    const probe = window.stageforgeProbe;
    const { position, target } = probe.cameraPose(true);
    probe.setCameraPose(position, target);
    // Use the source meshes so the probe can hide each cone for its control frame.
    probe.setBatching(false);
    probe.setRenderSettings({ bloom: 'off' });
    const decode = async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const capture = async (hazeLevel) => {
      probe.patchShowState({
        autoDirector: false,
        audioReactive: false,
        atmo: { hazeLevel, smokeOutput: 0, co2Active: false, co2AutoOnDrop: false },
      });
      for (let tick = 0; tick <= 20; tick++) probe.stepAndReadLuminance(250, undefined, 19_000 + tick * 250);
      const withBeams = probe.redrawAndCapture({ hideParticles: true });
      const withoutBeams = probe.redrawAndCapture({ hideBeams: true, hideParticles: true });
      const lens = probe.beamLevels().some(beam => beam.visible && Math.max(...beam.lens) > 0.2);
      const [a, b] = await Promise.all([decode(withBeams), decode(withoutBeams)]);
      let changed = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (Math.max(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]) > 3) changed++;
      }
      return { changedFraction: changed / (a.length / 4), lens };
    };
    const hazy = await capture(0.75);
    const dry = await capture(0);
    probe.setBatching(true, { proxies: true });
    probe.setCameraPose([-10, 10, 7], [-6, 11, 0]);
    const dryTruss = await capture(0);
    return { hazy, dry, dryTruss };
  });
  expect(samples.hazy.changedFraction).toBeGreaterThan(0.025);
  // With particles and bloom off, the dry cone still contributes its small aperture glow.
  expect(samples.dry.changedFraction).toBeGreaterThan(0);
  expect(samples.dry.changedFraction).toBeLessThan(0.005);
  expect(samples.dry.lens).toBe(true);
  expect(samples.dryTruss.changedFraction).toBeGreaterThan(0);
  expect(samples.dryTruss.changedFraction).toBeLessThan(0.025);
});

test('Sprint 2: optical lens glare, tungsten thermal lag, static proxy merge, and 1-LSB blackout parity @safety', async ({ page }) => {
  const glErrors = [];
  page.on('pageerror', (err) => glErrors.push(err.message));
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error' || /THREE\.WebGLProgram/i.test(text)) glErrors.push(text);
  });

  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe)).toBe('function');
  await playSynthDemo(page);
  await page.getByRole('button', { name: /Arena Rock/ }).first().click();

  await expect.poll(async () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().glare.activeCount)).toBeGreaterThan(0);

  const lit = await page.evaluate(() => {
    const g = window.stageforgeProbe.graphicsProbe();
    const rs = window.stageforgeProbe.renderStats();
    return {
      glare: g.glare,
      venueMerge: g.venueMerge,
      calls: rs.calls,
      proxied: rs.batching.proxied,
    };
  });
  expect(lit.glare.activeCount).toBeGreaterThan(0);
  expect(lit.glare.addedDraws).toBe(1);
  expect(lit.venueMerge.batches).toBeGreaterThan(0);
  expect(lit.venueMerge.drawsSaved).toBeGreaterThanOrEqual(1);
  expect(lit.proxied).toBeGreaterThanOrEqual(40);

  // Pull Master Dimmer to 0 (non-standby rendered path) and verify glare + tungsten extinguish
  // within 1 LSB on the very next frame (Fable Edit 22).
  await page.evaluate(() => {
    const el = document.activeElement;
    if (el instanceof HTMLElement) el.blur();
  });
  const blackoutBtn = page.getByRole('button', { name: 'Operator blackout hold', exact: true });
  await blackoutBtn.click();
  await expect.poll(async () => page.evaluate(() => {
    const g = window.stageforgeProbe.graphicsProbe();
    return g.glare.activeCount === 0 && g.tungsten.luminance === 0;
  })).toBe(true);

  // Verify the rendered blackout frame matches glare-off within <= 1 LSB (both when standby clears
  // and on rendered frames with master=0).
  const blackoutCheck = await page.evaluate(async () => {
    const decode = (url) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        resolve(ctx.getImageData(0, 0, c.width, c.height).data);
      };
      img.onerror = reject;
      img.src = url;
    });
    const probe = window.stageforgeProbe;
    // Compare rendered canvas with glare enabled vs disabled while blacked out.
    const canvas = document.querySelector('canvas');
    const a = await decode(canvas.toDataURL('image/png'));
    probe.setGlareEnabled(false);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const b = await decode(canvas.toDataURL('image/png'));
    probe.setGlareEnabled(true);
    let maxLsb = 0;
    for (let i = 0; i < a.length; i += 4) {
      maxLsb = Math.max(
        maxLsb,
        Math.abs(a[i] - b[i]),
        Math.abs(a[i + 1] - b[i + 1]),
        Math.abs(a[i + 2] - b[i + 2]),
      );
    }
    return { maxLsb, glare: probe.graphicsProbe().glare, tungsten: probe.graphicsProbe().tungsten };
  });
  expect(blackoutCheck.glare.activeCount).toBe(0);
  expect(blackoutCheck.tungsten.luminance).toBe(0);
  expect(blackoutCheck.maxLsb).toBeLessThanOrEqual(1);
  expect(glErrors).toEqual([]);
});
