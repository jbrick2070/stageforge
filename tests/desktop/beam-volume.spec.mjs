import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';

test('built Desktop renders the Cinematic beam pass and returns to the ordinary renderer offline', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'stageforge-beams-'));
  let app;
  try {
    app = await electron.launch({
      args: [fileURLToPath(new URL('../../desktop/build/app', import.meta.url)), '--user-data-dir=' + profile],
    });
    const page = await app.firstWindow();
    await page.context().setOffline(true);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (/THREE\.WebGLProgram|Atomic patch aborted/.test(message.text())) errors.push(message.text());
    });
    await page.goto('stageforge://app/?probe');
    await page.waitForFunction(() => window.stageforgeProbe?.stepAndReadLuminance);
    await page.getByRole('button', { name: /^Cue 4, Arena Rock,/ }).first().click();
    await page.evaluate(() => {
      const probe = window.stageforgeProbe;
      probe.setPreviewFramesPaused(true);
      probe.setQualityPreset('cinematic');
      probe.setRenderSettings({ aa: 'none' });
    });
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().cinematic?.depthFxActive)).toBe(true);
    const cinematic = await page.evaluate(() => {
      const probe = window.stageforgeProbe;
      for (let i = 0; i < 10; i++) probe.stepAndReadLuminance(250, undefined, 20_000 + i * 250);
      return probe.graphicsProbe();
    });
    expect(cinematic.activePasses).toContain('CinematicFxPass');
    expect(cinematic.cinematic.hookedMaterialCount).toBeGreaterThan(0);
    expect(cinematic.batcher.released).toBe(0);
    expect(cinematic.cinematic.fxRTActive).toBe(false);
    const msaa = await page.evaluate(() => {
      const probe = window.stageforgeProbe;
      probe.setRenderSettings({ aa: 'msaa' });
      probe.stepAndReadLuminance(250, undefined, 22_750);
      return probe.graphicsProbe().cinematic;
    });
    expect(msaa.depthFxActive).toBe(true);
    expect(msaa.fxRTActive).toBe(true);
    expect(msaa.estimatedRtBytes).toBeGreaterThan(cinematic.cinematic.estimatedRtBytes);
    await page.evaluate(() => {
      const probe = window.stageforgeProbe;
      probe.setQualityPreset('balanced');
      probe.stepAndReadLuminance(250, undefined, 23_000);
    });
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().cinematic?.active ?? false)).toBe(false);
    await page.getByRole('combobox', { name: 'Camera view' }).selectOption('overhead');
    const overhead = await page.evaluate(() => {
      const probe = window.stageforgeProbe;
      const { position } = probe.cameraPose(true);
      probe.setCameraPose(position, probe.cameraPose(true).target);
      probe.stepAndReadLuminance(50, undefined, 24_000);
      return { eyeY: position[1], wallMode: probe.showcaseVisuals().wallMode, frame: probe.redrawAndCapture() };
    });
    expect(overhead.eyeY).toBeGreaterThan(14.6);
    expect(overhead.eyeY).toBeLessThan(15.8);
    expect(overhead.wallMode).toBe(6);
    expect(overhead.frame).toMatch(/^data:image\/png;base64,/);
    expect(errors).toEqual([]);
  } finally {
    await app?.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
