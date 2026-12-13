import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../../', import.meta.url));
const staged = path.join(root, 'desktop', 'build', 'app');
const installed = process.env.STAGEFORGE_APC_DESKTOP_EXE;
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

test('Spotlight packaged preview adjusts one beam without starting physical output @safety', async () => {
  test.setTimeout(90_000);
  const temp = await mkdtemp(path.join(os.tmpdir(), 'stageforge-spotlight-'));
  const profile = '--user-data-dir=' + path.join(temp, 'profile');
  let app;
  try {
    app = await electron.launch({
      executablePath: installed ? path.resolve(installed) : require('electron'),
      args: installed ? [profile] : [staged, profile], timeout: 20_000,
    });
    if (installed) expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(true);
    const page = await app.firstWindow({ timeout: 12_000 });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 900));
    page.setDefaultTimeout(12_000);
    await page.goto('stageforge://app/?probe', { waitUntil: 'domcontentloaded' });
    await button(page, 'Show files').click();
    const files = page.getByRole('dialog', { name: 'Show files', exact: true });
    await button(files, 'Open Deep House rehearsal').click();
    await expect(files).toBeHidden();
    const desk = page.getByRole('complementary', { name: 'APC40 mkII Deep House performance' });
    await desk.getByText('Spotlight', { exact: true }).click();
    const controls = desk.getByRole('group', { name: 'Spotlight controls', exact: true });
    const chooser = controls.getByRole('combobox', { name: 'Moving spotlight', exact: true });
    await expect.poll(() => chooser.locator('option').count()).toBeGreaterThan(2);
    await chooser.selectOption({ index: 1 });
    const id = await chooser.inputValue();
    const sample = () => page.evaluate(id => {
      const p = window.stageforgeProbe;
      for (let i = 0; i < 4; i++) p.stepAndReadLuminance(125);
      const selected = p.measureSnapshot().units.find(unit => unit.unitId === id);
      return { pan: selected.panDeg, tilt: selected.tiltDeg, panDmx: selected.panDmx, tiltDmx: selected.tiltDmx, direction: selected.direction,
        emittedVisible: selected.emittedVisible, cue: p.activeCueId(), physical: p.physicalDmxSnapshot() };
    }, id);
    const before = await sample();
    expect(before.emittedVisible).toBe(true);
    await controls.getByRole('slider', { name: 'Pan', exact: true }).press('End');
    await controls.getByRole('slider', { name: 'Tilt', exact: true }).press('Home');
    const aimed = await sample();
    expect(aimed.pan).toBeCloseTo(270, 3);
    expect(aimed.tilt).toBeCloseTo(-135, 3);
    expect(aimed.direction).not.toEqual(before.direction);
    expect(aimed.cue).toBe(before.cue);
    expect(aimed.emittedVisible).toBe(true);
    expect(aimed.physical).toEqual(before.physical);
    expect([...aimed.physical.u1, ...aimed.physical.u2].every(byte => byte === 0)).toBe(true);
    expect(await page.evaluate(() => window.stageforgeDesktop.dmxControl({ type: 'getStatus' }).then(status => status.enabled))).toBe(false);
    const release = button(controls, 'Return to cue');
    await release.press('Enter');
    const released = await sample();
    expect(Math.round(255 * (released.pan + 270) / 540)).toBe(released.panDmx);
    expect(Math.round(255 * (released.tilt + 135) / 270)).toBe(released.tiltDmx);
    await expect(release).toBeDisabled();
  } finally {
    await app?.close().catch(() => {});
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
