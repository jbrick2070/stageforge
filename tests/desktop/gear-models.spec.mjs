import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';

test('built Desktop loads and renders the gear housings through the app protocol while offline', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'stageforge-gear-'));
  let app;
  try {
    app = await electron.launch({
      args: [fileURLToPath(new URL('../../desktop/build/app', import.meta.url)), '--user-data-dir=' + profile],
    });
    const page = await app.firstWindow();
    await page.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => false }));
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (/THREE\.WebGLProgram/.test(message.text())) errors.push(message.text());
    });
    const models = ['fx-head-megapointe', 'fx-atme', 'fx-co2', 'line-array', 'subwoofer', 'dj-booth', 'barricade'].map(id =>
      page.waitForResponse(response => response.url() === `stageforge://app/models/gear/prop-${id}.glb` && response.ok()));
    await page.goto('stageforge://app/?probe');
    expect(await page.evaluate(() => navigator.onLine)).toBe(false);
    await Promise.all(models);
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.renderStats().gearMeshes)).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  } finally {
    await app?.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
