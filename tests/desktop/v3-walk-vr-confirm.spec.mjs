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

// D3 (desktop half): Electron ignores the browser unload prompt unless the main process decides. The renderer
// arms `beforeunload` only while the desk has changes without a matching recovery checkpoint; main must then
// ask natively and keep the editor on "Stay". Contract: see HANDOFF (renderer arms beforeunload, main confirms).
test('Electron turns an armed beforeunload into a native Stay/Leave choice before leaving the editor @safety', async () => {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageforge-d3-unload-'));
  const app = await electron.launch({ args: [appDir, `--user-data-dir=${userDataDir}`] });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole('button', { name: 'Show files', exact: true })).toBeVisible({ timeout: 20_000 });
    await app.evaluate(({ dialog }) => {
      globalThis.__unloadChoices = [];
      globalThis.__unloadAnswer = 0;
      dialog.showMessageBox = async (_win, options) => {
        globalThis.__unloadChoices.push(options.buttons);
        return { response: globalThis.__unloadAnswer };
      };
    });
    // Sticky user activation is required for Chromium to honour beforeunload.
    await page.mouse.click(5, 5);
    await page.evaluate(() => { window.onbeforeunload = (event) => { event.preventDefault(); return ''; }; });

    // Stay: navigation to the XR page is refused and the editor remains.
    void page.evaluate(() => { location.href = 'stageforge://app/xr-show.html'; }).catch(() => {});
    await expect.poll(() => app.evaluate(() => globalThis.__unloadChoices.length)).toBe(1);
    expect(await app.evaluate(() => globalThis.__unloadChoices[0])).toEqual(['Stay in editor', 'Leave without saving']);
    await page.waitForTimeout(500);
    // Playwright's page.url() is unreliable after a vetoed navigation; ask the main process.
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.webContents.getURL()))).toEqual(['stageforge://app/']);

    // Leave: only an explicit native confirmation lets navigation proceed.
    await app.evaluate(() => { globalThis.__unloadAnswer = 1; });
    await page.mouse.click(5, 5);
    void page.evaluate(() => { location.href = 'stageforge://app/xr-show.html'; }).catch(() => {});
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getURL()), { timeout: 15_000 }).toMatch(/xr-show\.html/);
  } finally {
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); }).catch(() => {});
    await app.close();
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('Walk in VR from a dirty desk with a failed checkpoint never navigates until retry succeeds or discard is confirmed @safety', async () => {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'stageforge-d3-walk-'));
  const app = await electron.launch({ args: [appDir, `--user-data-dir=${userDataDir}`] });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole('button', { name: 'Show files', exact: true })).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => new Promise((ok, fail) => {
      navigator.locks.request('stageforge-session-recovery-v1', () => new Promise((release) => {
        window.releaseQaLock = release;
        ok();
      })).catch(fail);
    }));
    await page.getByRole('button', { name: /Beat sync/i }).first().evaluate((el) => el.click());
    await page.locator('main[data-file-dirty="true"]').waitFor();
    // Record and decline the renderer's discard confirmation (a native box would block the test).
    await page.evaluate(() => {
      window.qaConfirms = [];
      window.confirm = (message) => { window.qaConfirms.push(String(message)); return false; };
    });
    const walk = async () => {
      await page.getByRole('button', { name: 'Show files', exact: true }).evaluate((el) => el.click());
      await page.getByTestId('show-files-walk-vr').evaluate((el) => el.click());
    };
    await walk();
    await expect.poll(() => page.evaluate(() => window.qaConfirms.length), { timeout: 10_000 }).toBe(1);
    await page.waitForTimeout(1000);
    await expect(page).toHaveURL(/^stageforge:\/\/app\/$/);
    await page.locator('main[data-file-dirty="true"]').waitFor();
    // Retry after storage recovers: the matching checkpoint lets the transition proceed with no further prompt.
    await page.evaluate(() => window.releaseQaLock?.());
    await expect.poll(() => page.locator('main').getAttribute('data-session-recovery'), { timeout: 10_000 }).toBe('saved');
    await walk().catch(() => {});
    await expect.poll(() => page.url(), { timeout: 15_000 }).toMatch(/xr-show/);
    expect(await page.evaluate(() => window.qaConfirms?.length ?? 1).catch(() => 1)).toBeLessThanOrEqual(1);
  } finally {
    await app.close();
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
});
