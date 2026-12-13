import { expect, test } from '@playwright/test';
import { playSynthDemo } from '../support/play-synth-demo.mjs';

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
