import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import dgram from 'node:dgram';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const root = path.resolve(import.meta.dirname, '..', '..');
const appDir = path.join(root, 'desktop', 'build', 'app');
const require = createRequire(import.meta.url);
const electronExe = require('electron');

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function makeSfshowArchive(targetPath, fixtureObj) {
  const clean = structuredClone(fixtureObj);
  clean.media = {
    music: { kind: 'none', name: '', playing: false },
    screen: { ...(clean.media?.screen ?? {}), kind: 'none', name: '', playing: false },
  };
  delete clean.timeline;
  if (Array.isArray(clean.cues)) {
    for (const cue of clean.cues) {
      delete cue.screen;
    }
  }
  if (clean.stage?.screenEvents) clean.stage.screenEvents = [];
  const showBytes = strToU8(JSON.stringify(clean, null, 2) + '\n');
  const manifest = {
    format: 'stageforge-bundle',
    version: 1,
    show: { bytes: showBytes.length, sha256: sha256(showBytes) },
    media: [],
  };
  const zip = zipSync({
    'manifest.json': strToU8(JSON.stringify(manifest, null, 2) + '\n'),
    'show.json': showBytes,
  }, { level: 0 });
  await writeFile(targetPath, zip);
  return zip;
}

test('Desktop keeps attached drone bytes across native MVR open and Save As to a fresh profile', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'stageforge-s71-drone-'));
  const fixture = JSON.parse(await readFile(path.join(root, 'public', 'examples', 'amber-walk-on.stageforge.show.json'), 'utf8'));
  const original = path.join(tmp, 'original.sfshow');
  const mvr = path.join(tmp, 'same-rig.mvr');
  const saved = path.join(tmp, 'drone-show.sfshow');
  let app;
  try {
    await makeSfshowArchive(original, fixture);
    app = await electron.launch({ executablePath: electronExe, args: [appDir, `--user-data-dir=${path.join(tmp, 'author')}`, original] });
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = (_win, options) => options.buttons.findIndex(button => button.startsWith('Discard &'));
    });
    const page = await app.firstWindow();
    const openFiles = page.getByRole('button', { name: 'Show files', exact: true });
    const files = page.getByRole('dialog', { name: 'Show files', exact: true });
    await expect(openFiles).toBeVisible();
    await expect.poll(() => page.evaluate(async () => (await window.stageforgeDesktop.documentAction({ type: 'getState' })).displayName)).toBe('original.sfshow');
    await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
    const csv = 'time_ms,id,x,y,z,r,g,b\n0,a,0,10,-40,255,0,0\n4000,a,0,30,-40,0,255,0\n';
    await page.getByTestId('f4-import-file').setInputFiles({ name: 'sprint71.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await page.getByTestId('f4-import-commit').click();
    await openFiles.click();
    await expect(files.getByText(/· drone-trajectory/)).toBeVisible();
    await files.getByRole('button', { name: 'Close Show files' }).click();

    await app.evaluate(({ Menu, session }, target) => {
      globalThis.__s71Export = undefined;
      session.defaultSession.once('will-download', (_event, item) => {
        item.setSavePath(target);
        item.once('done', (_event, state) => { globalThis.__s71Export = state; });
      });
      Menu.getApplicationMenu().getMenuItemById('file-export-mvr').click();
    }, mvr);
    await expect.poll(() => app.evaluate(() => globalThis.__s71Export)).toBe('completed');
    await page.evaluate(() => { window.confirm = () => true; });
    await app.evaluate(({ dialog, Menu }, target) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] });
      Menu.getApplicationMenu().getMenuItemById('file-open').click();
    }, mvr);
    await expect.poll(() => page.evaluate(async () => (await window.stageforgeDesktop.documentAction({ type: 'getState' })).displayName)).toBe('same-rig.mvr');

    await app.evaluate(({ dialog, Menu }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
      Menu.getApplicationMenu().getMenuItemById('file-save').click();
    }, saved);
    await expect(page.getByText('Saved drone-show.sfshow.')).toBeVisible();
    const savedZip = unzipSync(await readFile(saved));
    const show = JSON.parse(strFromU8(savedZip['show.json']));
    expect(show.spectacle.droneGroups).toHaveLength(1);
    const trajectory = show.spectacle.assets[0];
    expect(sha256(savedZip[`assets/${trajectory.sha256}`])).toBe(trajectory.sha256);

    await app.close();
    app = undefined;
    app = await electron.launch({ executablePath: electronExe, args: [appDir, `--user-data-dir=${path.join(tmp, 'reader')}`, saved] });
    const fresh = await app.firstWindow();
    await expect(fresh.getByRole('button', { name: 'Show files', exact: true })).toBeVisible();
    await expect.poll(() => fresh.evaluate(async () => (await window.stageforgeDesktop.documentAction({ type: 'getState' })).displayName)).toBe('drone-show.sfshow');
    await fresh.getByRole('button', { name: 'Show files', exact: true }).click();
    const attachment = fresh.getByRole('dialog', { name: 'Show files', exact: true }).getByText(/· drone-trajectory/);
    await expect(attachment).toBeVisible();
    await expect(attachment).not.toContainText('Missing trajectory');
  } finally {
    await app?.close().catch(() => {});
    await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test.describe('Sprint D5: Desktop 1.0 (.sfshow, queued openPath, Recent, atomic Save, bounds, diagnostics, crash recovery)', () => {
  test.describe.configure({ mode: 'serial' });

  test('cold argv .sfshow open, warm second-instance open, corrupt rejection, Recent ack-gating, and atomic Save vs .mvr Save As @safety', async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'stageforge-d5-open-'));
    const profileDir = path.join(tmp, 'profile');
    const profileArg = `--user-data-dir=${profileDir}`;
    const baseFixture = JSON.parse(await readFile(path.join(root, 'public', 'examples', 'amber-walk-on.stageforge.show.json'), 'utf8'));
    const showA = structuredClone(baseFixture);
    showA.rig.name = 'Desktop Cold Launch Show';
    const showB = structuredClone(baseFixture);
    showB.rig.name = 'Desktop Second Instance Show';

    const sfshowA = path.join(tmp, 'cold-launch.sfshow');
    const sfshowB = path.join(tmp, 'warm-second.sfshow');
    const badSfshow = path.join(tmp, 'corrupt-body.sfshow');
    await makeSfshowArchive(sfshowA, showA);
    await makeSfshowArchive(sfshowB, showB);
    // Valid ZIP container with invalid manifest/show so main accepts magic bytes, then renderer validation rejects it.
    await writeFile(badSfshow, zipSync({ 'manifest.json': strToU8('{"format":"wrong"}') }, { level: 0 }));

    let app1;
    let app2;
    try {
      // 1. Cold-start startup argv open with .sfshow
      app1 = await electron.launch({
        executablePath: electronExe,
        args: [appDir, profileArg, sfshowA],
      });
      const page = await app1.firstWindow();
      await page.waitForLoadState('domcontentloaded');
      await expect(page.getByRole('button', { name: 'Show files', exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(/Desktop Cold Launch Show/)).toBeVisible({ timeout: 15_000 });

      // Physical DMX strictly OFF on cold file open
      const dmxStatus = await page.evaluate(() => window.stageforgeDesktop.dmxControl({ type: 'getStatus' }));
      expect(dmxStatus.enabled).toBe(false);

      // Recent Files updated ONLY after renderer ack, exposing opaque IDs (never raw filesystem paths)
      const stateAfterA = await page.evaluate(() => window.stageforgeDesktop.documentAction({ type: 'getState' }));
      expect(stateAfterA.hasFile).toBe(true);
      expect(stateAfterA.displayName).toBe('cold-launch.sfshow');
      expect(stateAfterA.canDirectSave).toBe(true);
      expect(stateAfterA.saveFormat).toBe('sfshow');
      expect(stateAfterA.recent.length).toBe(1);
      expect(stateAfterA.recent[0].displayName).toBe('cold-launch.sfshow');
      expect('filePath' in stateAfterA.recent[0]).toBe(false);

      // 2. Atomic Save (File -> Save) overwrites cold-launch.sfshow in place without opening Save As dialog
      await app1.evaluate(({ dialog }) => {
        globalThis.__d5SaveDialogs = [];
        dialog.showSaveDialog = async (_win, opts) => {
          globalThis.__d5SaveDialogs.push(opts);
          return { canceled: true, filePath: undefined };
        };
      });
      await app1.evaluate(({ Menu }) => {
        Menu.getApplicationMenu().getMenuItemById('file-save').click();
      });
      await expect(page.getByText('Saved cold-launch.sfshow.')).toBeVisible({ timeout: 15_000 });
      expect(await app1.evaluate(() => globalThis.__d5SaveDialogs.length)).toBe(0);
      const savedEntries = unzipSync(new Uint8Array(await readFile(sfshowA)));
      const savedShow = JSON.parse(strFromU8(savedEntries['show.json']));
      expect(savedShow.rig.name).toBe('Desktop Cold Launch Show');

      // 3. Warm second-instance launch forwards .sfshow path into the running window
      app2 = await electron.launch({
        executablePath: electronExe,
        args: [appDir, profileArg, sfshowB],
      }).catch(() => null);
      await expect(page.getByText(/Desktop Second Instance Show/)).toBeVisible({ timeout: 15_000 });
      const stateAfterB = await page.evaluate(() => window.stageforgeDesktop.documentAction({ type: 'getState' }));
      expect(stateAfterB.displayName).toBe('warm-second.sfshow');
      expect(stateAfterB.recent.map((r) => r.displayName)).toEqual(['warm-second.sfshow', 'cold-launch.sfshow']);

      // 4. Corrupt .sfshow fails renderer validation -> ackOpen(ok:false) -> Recent & current file remain untouched
      await page.evaluate(() => {
        globalThis.__d5Alerts = [];
        window.alert = (msg) => { globalThis.__d5Alerts.push(String(msg)); };
      });
      await app1.evaluate(({ dialog, Menu }, filePath) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
        Menu.getApplicationMenu().getMenuItemById('file-open').click();
      }, badSfshow);
      await expect.poll(() => page.evaluate(() => globalThis.__d5Alerts.length), { timeout: 10_000 }).toBeGreaterThan(0);
      const stateAfterBad = await page.evaluate(() => window.stageforgeDesktop.documentAction({ type: 'getState' }));
      expect(stateAfterBad.displayName).toBe('warm-second.sfshow');
      expect(stateAfterBad.recent.map((r) => r.displayName)).toEqual(['warm-second.sfshow', 'cold-launch.sfshow']);

      // 5. Recent reopen by opaque ID loads show A again cleanly
      const recentAId = stateAfterBad.recent.find((r) => r.displayName === 'cold-launch.sfshow').id;
      await page.evaluate((id) => window.stageforgeDesktop.documentAction({ type: 'openRecent', recentId: id }), recentAId);
      await expect(page.getByText(/Desktop Cold Launch Show/)).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => page.evaluate(async () =>
        (await window.stageforgeDesktop.documentAction({ type: 'getState' })).displayName,
      )).toBe('cold-launch.sfshow');

      // 6. Export MVR, open MVR -> canDirectSave MUST be false so File -> Save prompts Save As (.sfshow)
      const mvrPath = path.join(tmp, 'imported.mvr');
      const mvrBeforeSaveTarget = path.join(tmp, 'saved-from-mvr.sfshow');
      await app1.evaluate(({ session }, target) => {
        session.defaultSession.once('will-download', (_e, item) => {
          item.setSavePath(target);
        });
      }, mvrPath);
      await app1.evaluate(({ Menu }) => {
        Menu.getApplicationMenu().getMenuItemById('file-export-mvr').click();
      });
      await expect.poll(async () => {
        try { return (await readFile(mvrPath)).byteLength; } catch { return 0; }
      }, { timeout: 15_000 }).toBeGreaterThan(0);
      const mvrOriginalBytes = await readFile(mvrPath);

      await app1.evaluate(({ dialog, Menu }, filePath) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
        Menu.getApplicationMenu().getMenuItemById('file-open').click();
      }, mvrPath);
      await expect(page.getByText(/Opened Desktop Cold Launch Show from MVR/)).toBeVisible({ timeout: 15_000 });
      const stateAfterMvr = await page.evaluate(() => window.stageforgeDesktop.documentAction({ type: 'getState' }));
      expect(stateAfterMvr.canDirectSave).toBe(false);
      expect(stateAfterMvr.saveFormat).toBeNull();

      await app1.evaluate(({ dialog }, target) => {
        globalThis.__d5SaveDialogs = [];
        dialog.showSaveDialog = async (_win, opts) => {
          globalThis.__d5SaveDialogs.push(opts);
          return { canceled: false, filePath: target };
        };
      }, mvrBeforeSaveTarget);
      await app1.evaluate(({ Menu }) => {
        Menu.getApplicationMenu().getMenuItemById('file-save').click();
      });
      await expect(page.getByText('Saved saved-from-mvr.sfshow.')).toBeVisible({ timeout: 15_000 });
      expect(await app1.evaluate(() => globalThis.__d5SaveDialogs.length)).toBe(1);
      expect(await app1.evaluate(() => globalThis.__d5SaveDialogs[0].filters[0].extensions)).toEqual(['sfshow']);
      // Source MVR file MUST remain byte-identical
      expect(Buffer.compare(await readFile(mvrPath), mvrOriginalBytes)).toBe(0);

      // 7. H1 regression: opening another show via renderer-side picker/example detaches main's saved path
      //    so Ctrl+S prompts Save As instead of silently overwriting saved-from-mvr.sfshow!
      const savedMvrSfshowBeforeExample = await readFile(mvrBeforeSaveTarget);
      await page.getByRole('button', { name: 'Show files', exact: true }).click();
      const filesDlg = page.getByRole('dialog', { name: 'Show files' });
      await filesDlg.getByRole('button', { name: 'Open Amber Walk-on example', exact: true }).click();
      await expect(filesDlg).toBeHidden({ timeout: 15_000 });
      const stateAfterExample = await page.evaluate(() => window.stageforgeDesktop.documentAction({ type: 'getState' }));
      expect(stateAfterExample.hasFile).toBe(false);
      expect(stateAfterExample.canDirectSave).toBe(false);
      await app1.evaluate(({ dialog }) => {
        globalThis.__d5SaveDialogs = [];
        dialog.showSaveDialog = async (_win, opts) => {
          globalThis.__d5SaveDialogs.push(opts);
          return { canceled: true, filePath: undefined };
        };
      });
      // Sprint 66 (Finding 2): dirty the detached show, wait for recovery checkpoint, then cancel native Save As ->
      // dirty state, D2 Undo history, and IndexedDB session checkpoint MUST remain intact!
      await page.getByRole('button', { name: 'Show cues', exact: true }).click();
      await page.getByRole('button', { name: /Store cue/i }).click();
      await page.getByTestId('store-next-cue-btn').click();
      await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
      await expect(page.locator('main')).toHaveAttribute('data-session-recovery', 'saved', { timeout: 5000 });
      await app1.evaluate(({ Menu }) => {
        Menu.getApplicationMenu().getMenuItemById('file-save').click();
      });
      await expect.poll(() => app1.evaluate(() => globalThis.__d5SaveDialogs.length), { timeout: 10_000 }).toBe(1);
      expect(Buffer.compare(await readFile(mvrBeforeSaveTarget), savedMvrSfshowBeforeExample)).toBe(0);
      await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
      await expect(page.getByRole('button', { name: 'Undo document edit' })).toBeEnabled();

      // Completing native Save As clears dirty state and matching session checkpoint without touching saved-from-mvr.sfshow!
      const detachedSaveTarget = path.join(tmp, 'detached-amber.sfshow');
      await app1.evaluate(({ dialog }, target) => {
        dialog.showSaveDialog = async (_win, opts) => {
          globalThis.__d5SaveDialogs.push(opts);
          return { canceled: false, filePath: target };
        };
      }, detachedSaveTarget);
      await app1.evaluate(({ Menu }) => {
        Menu.getApplicationMenu().getMenuItemById('file-save').click();
      });
      await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false', { timeout: 15_000 });
      expect(Buffer.compare(await readFile(mvrBeforeSaveTarget), savedMvrSfshowBeforeExample)).toBe(0);

      // 8. Copy Diagnostics Report returns version, effective quality preset, GPU timer, native services
      const pkgVersion = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
      const diag = await page.evaluate(() => window.stageforgeDesktop.desktopDiagnostics({ type: 'copyReport' }));
      expect(diag.ok).toBe(true);
      expect(diag.report).toContain(`App Version: ${pkgVersion}`);
      expect(diag.report).toContain('Quality Preset:');
      expect(diag.report).toContain('GPU Timer:');
      expect(diag.report).toContain('Native Services:');
    } finally {
      await app2?.close().catch(() => {});
      await app1?.close().catch(() => {});
      await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });

  test('persisted window bounds clamp off-screen saved state and render-process-gone shuts down DMX before recovery dialog @safety', async () => {
    const { decodeSacnPacket, SACN_OPT_STREAM_TERMINATED } = require(path.join(root, 'desktop', 'dmx-packets.cjs'));
    const receiver = dgram.createSocket('udp4');
    const packets = [];
    receiver.on('message', (msg) => {
      const decoded = decodeSacnPacket(Buffer.from(msg));
      if (decoded) packets.push(decoded);
    });
    await new Promise((resolve, reject) => {
      receiver.once('error', reject);
      receiver.bind(0, '127.0.0.1', resolve);
    });
    const port = receiver.address().port;

    const tmp = await mkdtemp(path.join(os.tmpdir(), 'stageforge-d5-crash-'));
    const profileDir = path.join(tmp, 'profile');
    const profileArg = `--user-data-dir=${profileDir}`;
    // Seed an off-screen unplugged-monitor window-state.json before launch
    await writeFile(path.join(tmp, 'seed-placeholder.txt'), 'ok');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(profileDir, { recursive: true });
    await writeFile(
      path.join(profileDir, 'window-state.json'),
      JSON.stringify({ x: 99999, y: 99999, width: 1200, height: 760, maximized: false }),
    );

    let crashApp;
    try {
      crashApp = await electron.launch({
        executablePath: electronExe,
        args: [appDir, profileArg],
        env: { ...process.env, STAGEFORGE_DMX_TEST_PORT: String(port) },
      });
      const page = await crashApp.firstWindow();
      await page.waitForLoadState('domcontentloaded');
      await expect(page.getByRole('button', { name: 'DMX monitor', exact: true })).toBeVisible({ timeout: 20_000 });

      // Window bounds were clamped onto an active display workArea
      const clampedOk = await crashApp.evaluate(({ BrowserWindow, screen }) => {
        const win = BrowserWindow.getAllWindows()[0];
        const b = win.getBounds();
        return screen.getAllDisplays().some((d) => {
          const wa = d.workArea;
          return b.x >= wa.x && b.y >= wa.y && b.x < wa.x + wa.width && b.y < wa.y + wa.height;
        });
      });
      expect(clampedOk).toBe(true);

      // Stub dialog.showMessageBox to capture recovery prompt & return 0 ("Reload StageForge")
      await crashApp.evaluate(({ dialog }) => {
        globalThis.__d5CrashDialogs = [];
        dialog.showMessageBox = async (_win, opts) => {
          globalThis.__d5CrashDialogs.push({ title: opts.title, message: opts.message, at: Date.now() });
          return { response: 0, checkboxChecked: false };
        };
      });

      // Enable live sACN on loopback so we verify DMX blackout+terminate BEFORE recovery dialog
      await page.getByRole('button', { name: 'DMX monitor', exact: true }).click();
      await page.getByTestId('dmx-advanced-summary').click();
      await page.getByTestId('dmx-output-mode-sacn').click();
      await page.getByTestId('dmx-output-iface').selectOption('127.0.0.1');
      await page.getByTestId('dmx-output-sacn-unicast').click();
      await page.getByTestId('dmx-output-sacn-targets').fill('127.0.0.1');
      await page.getByTestId('dmx-open-preflight').click();
      const pf = page.getByTestId('preflight-panel');
      await pf.getByTestId('preflight-run-check').click();
      const ackBoxes = pf.locator('input[type="checkbox"][data-testid^="preflight-ack-"]');
      for (let i = 0; i < (await ackBoxes.count()); i++) {
        if (!(await ackBoxes.nth(i).isChecked())) await ackBoxes.nth(i).check();
      }
      const laserBoxes = pf.locator('input[type="checkbox"][data-testid^="preflight-laser-inhibit-"]');
      for (let i = 0; i < (await laserBoxes.count()); i++) {
        if (!(await laserBoxes.nth(i).isChecked())) await laserBoxes.nth(i).check();
      }
      await pf.getByRole('button', { name: 'Done', exact: true }).click();
      await page.getByTestId('dmx-output-arm').click();
      await page.getByTestId('dmx-output-go-live').click();
      await expect(page.getByTestId('live-dmx-badge')).toBeVisible({ timeout: 10_000 });

      const beforeCrash = packets.length;
      await crashApp.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.webContents.forcefullyCrashRenderer();
      });

      // Wait for sACN blackout + stream terminate packets
      await expect.poll(() => {
        const tail = packets.slice(beforeCrash).filter((p) => p.universe === 1);
        const termIdx = tail.findIndex((p) => (p.options & SACN_OPT_STREAM_TERMINATED) !== 0);
        return termIdx >= 3 && tail.slice(termIdx).length >= 3;
      }, { timeout: 10_000 }).toBe(true);

      // Recovery dialog ran AFTER DMX shutdown and triggered reload
      await expect.poll(
        () => crashApp.evaluate(() => globalThis.__d5CrashDialogs.length),
        { timeout: 10_000 },
      ).toBe(1);
      const dialogs = await crashApp.evaluate(() => globalThis.__d5CrashDialogs);
      expect(dialogs[0].title).toBe('StageForge window recovered safely');

      // Reloaded window spawns a fresh renderer process cleanly with DMX OFF
      await expect.poll(async () => crashApp.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        if (!win || win.isDestroyed() || win.webContents.isCrashed()) return null;
        try {
          return await win.webContents.executeJavaScript(
            `(() => {
              const btn = document.querySelector('button[aria-label="Show files"]');
              if (!btn || !window.stageforgeDesktop?.dmxControl) return null;
              return window.stageforgeDesktop.dmxControl({ type: 'getStatus' }).then(s => ({ ready: true, dmxEnabled: s.enabled }));
            })()`,
          );
        } catch {
          return null;
        }
      }), { timeout: 20_000 }).toEqual({ ready: true, dmxEnabled: false });
    } finally {
      await crashApp?.close().catch(() => {});
      await new Promise((resolve) => receiver.close(() => resolve()));
      await rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });
});
