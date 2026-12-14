import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';

test('built Desktop renders the optional scan-energy ribbons offline and clears them on preview blackout', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'stageforge-laser-lines-'));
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
    await page.waitForFunction(() => window.stageforgeProbe?.graphicsProbe);
    await page.getByRole('button', { name: /^Cue 2, Laser Tunnel,/ }).first().click();
    const states = await page.evaluate(() => {
      const probe = window.stageforgeProbe;
      probe.setPreviewFramesPaused(true);
      probe.setRenderSettings({ ildaScanEnergy: true });
      probe.loadIldaClip({
        name: 'Desktop preview line',
        frames: [{ name: 'LINE', company: 'TEST', format: 5, offset: 0, count: 2, litCount: 2,
          litSpanX: 1, litSpanY: 0, minLitX: -0.5, maxLitX: 0.5, minLitY: 0, maxLitY: 0 }],
        xy: new Int16Array([-16384, 0, 16384, 0]),
        rgb: new Uint8Array([0, 255, 0, 0, 255, 0]),
        blank: new Uint8Array(2),
        totalPoints: 2,
        bounds: { minX: -0.5, maxX: 0.5, minY: 0, maxY: 0, hasLitPoints: true },
        warnings: [],
      });
      probe.patchShowState({
        autoDirector: false, audioReactive: false, blackout: false, masterDimmer: 1,
        laser: { enabled: true, strobe: 0, intensity: 1, rotation: 0, speed: 0 },
      });
      const snapshot = time => {
        for (let i = 0; i < 4; i++) probe.stepAndReadLuminance(125, undefined, time + 125 * i);
        probe.redrawAndCapture();
        return probe.graphicsProbe().ilda.scanEnergy;
      };
      const lit = snapshot(20_000);
      probe.patchShowState({ blackout: true });
      const dark = snapshot(21_000);
      return { lit, dark };
    });
    expect(states.lit.ribbonProjectors).toBeGreaterThan(0);
    expect(states.dark.ribbonProjectors).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await app?.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
