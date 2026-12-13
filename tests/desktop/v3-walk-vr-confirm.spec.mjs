import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const appDir = path.join(root, 'desktop', 'build', 'app');

test('Electron Walk in VR confirms before tearing down active Show Control and loads custom stage without native bridge @safety', async () => {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageforge-v3-walk-'));
  const app = await electron.launch({
    args: [appDir, `--user-data-dir=${userDataDir}`],
    env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' },
  });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on('pageerror', err => errors.push(err.message));

    await expect(page.getByRole('button', { name: 'Show files', exact: true })).toBeVisible({ timeout: 20_000 });

    // Enable Show Control Cue Caller mode (non-master active bridge)
    await page.getByRole('button', { name: 'Show control', exact: true }).click();
    const sc = page.getByRole('complementary', { name: 'Show control', exact: true });
    await expect(sc).toBeVisible();
    await sc.getByRole('button', { name: 'Cue Caller', exact: true }).click();
    await sc.getByRole('button', { name: 'Close show control', exact: true }).click();

    // Open Show files -> Walk this stage in VR: declining confirm keeps editor active without navigating
    await page.getByRole('button', { name: 'Show files', exact: true }).click();
    const filesDialog = page.getByRole('dialog', { name: 'Show files' });
    await expect(filesDialog).toBeVisible();

    let confirmMessages = [];
    page.once('dialog', async d => {
      confirmMessages.push(d.message());
      await d.dismiss();
    });
    await filesDialog.getByTestId('show-files-walk-vr').click();
    await expect.poll(() => confirmMessages.length).toBe(1);
    expect(confirmMessages[0]).toMatch(/DMX, Show Control, and AI Bridge/i);
    await expect(page).toHaveURL(/^stageforge:\/\/app\/$/);

    // Accepting confirm navigates cleanly to stageforge://app/xr-show.html?walk=<id> with zero native bridge
    await installFakeWebXr(page);
    page.once('dialog', async d => {
      confirmMessages.push(d.message());
      await d.accept();
    });
    await filesDialog.getByTestId('show-files-walk-vr').click();
    await expect(page).toHaveURL(/^stageforge:\/\/app\/xr-show\.html\?walk=[a-zA-Z0-9_-]+$/, { timeout: 15_000 });
    const enter = page.getByRole('button', { name: 'Enter XR Show', exact: true });
    await expect(enter).toBeEnabled({ timeout: 20_000 });
    await expect(page.getByRole('complementary', { name: 'Before entering immersive VR' })).toBeVisible();
    await enter.evaluate(button => button.click());
    expect(await page.evaluate(() => window.__fakeWebXr.snapshot().requests)).toEqual([]);
    expect(await page.evaluate(() => typeof window.stageforgeDesktop)).toBe('undefined');
    expect(errors).toEqual([]);
  } finally {
    await app.close();
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
});
