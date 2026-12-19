import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';

const root = path.resolve(import.meta.dirname, '..', '..');

test('First visitor launch displays the clean Start Panel with actions, resolution, startup opt-out, and LDI Board entry', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const startPanel = page.getByTestId('start-panel');
  await expect(startPanel).toBeVisible({ timeout: 15_000 });
  await expect(startPanel.getByTestId('start-watch-detroit')).toBeVisible();
  await expect(startPanel.getByTestId('start-main-door')).toBeVisible();
  await expect(startPanel.getByTestId('start-main-door')).toBeEnabled();
  await expect(startPanel.getByTestId('start-main-door')).toContainText('Start the show');
  await expect(startPanel.getByTestId('start-open-show')).toBeVisible();
  await startPanel.getByTestId('start-more-toggle').click();
  await expect(startPanel.getByTestId('start-play-signal-tower')).toBeVisible();
  await expect(startPanel.getByTestId('start-new-show')).toBeVisible();
  await expect(startPanel.getByTestId('start-import-mvr')).toBeVisible();
  await expect(startPanel.getByRole('link', { name: /One-Tap XR Show/i })).toHaveAttribute('href', /(?:^|\/)xr-show\.html$/);

  // Verify live UI resolution indicator inside Start Panel updates on resize
  const splashRes = startPanel.getByTestId('splash-resolution-indicator');
  await expect(splashRes).toContainText('1280×800');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(splashRes).toContainText('1440×900');

  // Toggle "Don't show on startup" persists to localStorage
  await startPanel.getByLabel("Don't show on startup").check();

  // Enter Live Stage dismisses Start Panel
  await startPanel.getByRole('button', { name: 'Enter Live Stage', exact: true }).click();
  await expect(startPanel).toBeHidden();

  // TopBar resolution indicator and Display & safety readout show live resolution
  const topRes = page.getByTestId('ui-resolution-indicator');
  await expect(topRes).toBeVisible();
  await expect(topRes).toContainText('1440×900');

  await page.getByRole('button', { name: 'Display and safety settings' }).click();
  const displayRes = page.getByTestId('display-resolution-readout');
  await expect(displayRes).toBeVisible();
  await expect(displayRes).toContainText('1440×900');
  await page.keyboard.press('Escape');

  // Reloading stays dismissed when "Don't show on startup" was checked
  await page.reload();
  await expect(page.getByTestId('start-panel')).toHaveCount(0);

  // Reopening LDI Vegas Board from ? Help -> LDI Vegas Board works cleanly
  await page.locator('.transport-tools').getByRole('button', { name: 'Help and tutorial' }).click();
  const helpDialog = page.getByRole('dialog', { name: 'StageForge 3D · Interactive Guide' });
  await expect(helpDialog).toBeVisible();
  await helpDialog.getByRole('button', { name: 'LDI Vegas Board' }).click();
  await expect(helpDialog).toBeHidden();

  const splash = page.getByRole('dialog', { name: 'STAGEFORGE 3D', exact: true });
  await expect(splash).toBeVisible({ timeout: 15_000 });
  await expect(splash).toContainText('WELCOME TO FABULOUS LDI LAS VEGAS');

  // Clicking 4-Step Interactive Guide switches directly back to Help
  await splash.getByRole('button', { name: '4-Step Interactive Guide' }).click();
  await expect(splash).toBeHidden();
  await expect(helpDialog).toBeVisible();
  await page.keyboard.press('Escape');
});

test('Legacy ?ldi query displays full LDI Vegas engineering sprint board, backdrop artwork, and fits 375x667 phone', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?ldi');

  const splash = page.getByRole('dialog', { name: 'STAGEFORGE 3D', exact: true });
  await expect(splash).toBeVisible({ timeout: 15_000 });
  await expect(splash).toContainText('WELCOME TO FABULOUS LDI LAS VEGAS');
  await expect(splash).toContainText('FAST 2D→3D STAGE BUILDER · REAL-TIME LIGHTING & VR');
  await expect(splash).toContainText(/sketch stages, truss paths, fixtures, and custom 3D scenery/i);

  const headliner = splash.getByRole('region', { name: 'LDI XR headliner preview' });
  await expect(headliner).toBeVisible();
  await expect(headliner).toContainText('LDI HEADLINER');
  await expect(headliner).toContainText('Universal WebXR 360° VR Stage Walkthrough');

  const shipped = splash.getByRole('region', { name: 'Shipped capabilities live now' });
  const upcoming = splash.getByRole('region', { name: 'Upcoming engineering roadmap' });
  await expect(upcoming.getByRole('heading')).toHaveText('NEXT UP · STAGEFORGE ROADMAP');
  await expect(shipped.locator('.ldi-card-id').nth(0)).toHaveText('V1');
  await expect(upcoming.locator('.ldi-card-id')).toHaveText(['XR3']);

  const backdrop = splash.locator('.ldi-splash-bg');
  await expect.poll(() => backdrop.evaluate((img) => (
    img.complete && img.naturalWidth > 800 && img.naturalHeight > 400
    && new URL(img.currentSrc).pathname.endsWith('.webp')
  ))).toBe(true);

  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/?ldi');
  await expect(splash).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => splash.evaluate((el) => Math.max(
    ...[document.documentElement, el, el.querySelector('.ldi-splash-content')]
      .map((node) => node.scrollWidth - node.clientWidth),
  ))).toBe(0);
  await page.keyboard.press('Escape');
  await expect(splash).toBeHidden();
});

test('Start Panel stays hidden in automated runs, ?probe, and ?view, and fits 375x667 phone with zero overflow', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.getByTestId('start-panel')).toHaveCount(0);
  await expect(page.locator('.ldi-splash-modal')).toHaveCount(0);

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });
  await page.goto('/?probe');
  await expect(page.getByTestId('start-panel')).toHaveCount(0);

  await page.goto('/?view');
  await expect(page.getByTestId('start-panel')).toHaveCount(0);

  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');
  const panel = page.getByTestId('start-panel');
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => panel.evaluate((el) => Math.max(
    ...[document.documentElement, el, el.querySelector('.start-panel-content')]
      .map((node) => node.scrollWidth - node.clientWidth),
  ))).toBe(0);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
});

test('DL14: .sfshow bundle alias opens identically in Editor and Pitch Viewer', async ({ page }) => {
  const fixture = JSON.parse(await readFile(path.join(root, 'public', 'examples', 'amber-walk-on.stageforge.show.json'), 'utf8'));
  fixture.rig.name = 'Portable SFShow Alias';
  fixture.media = {
    music: { kind: 'none', name: '', playing: false },
    screen: { ...(fixture.media?.screen ?? {}), kind: 'none', name: '', playing: false },
  };
  delete fixture.timeline;
  if (Array.isArray(fixture.cues)) {
    for (const cue of fixture.cues) delete cue.screen;
  }
  if (fixture.stage?.screenEvents) fixture.stage.screenEvents = [];
  const showBytes = strToU8(JSON.stringify(fixture, null, 2) + '\n');
  const manifest = {
    format: 'stageforge-bundle',
    version: 1,
    show: { bytes: showBytes.length, sha256: createHash('sha256').update(showBytes).digest('hex') },
    media: [],
  };
  const sfshowBytes = Buffer.from(zipSync({
    'manifest.json': strToU8(JSON.stringify(manifest, null, 2) + '\n'),
    'show.json': showBytes,
  }, { level: 0 }));

  await page.goto('/');
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Show files' });
  await files.getByLabel('Open show file').setInputFiles({
    name: 'portable-test.sfshow',
    mimeType: 'application/octet-stream',
    buffer: sfshowBytes,
  });
  await expect(page.getByText(/Opened Portable SFShow Alias/)).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  await page.getByRole('dialog', { name: 'Show files' }).getByLabel('Open show in viewer').setInputFiles({
    name: 'portable-test.sfshow',
    mimeType: 'application/octet-stream',
    buffer: sfshowBytes,
  });
  await expect(page.getByText('VIEW ONLY', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('header.pitch-viewer-bar h1')).toHaveText('Portable SFShow Alias');
});
