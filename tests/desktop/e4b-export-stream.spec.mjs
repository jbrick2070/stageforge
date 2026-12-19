import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';
import { exportOfflineVideoTake, loadOfflineVideoTake, readOfflineVideoFrame, seekOfflineVideoTake } from '../support/offline-take-video.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const desktopRoot = fileURLToPath(new URL('../../desktop/build/app', import.meta.url));
const POLL = { timeout: 25_000 };

test('built Desktop decodes take clips across a cut and restores the paused Studio preview', async () => {
  test.setTimeout(75_000);
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-e4b-take-video-'));
  try {
    const app = await electron.launch({ executablePath: electronPath, args: [desktopRoot, `--user-data-dir=${userDataDir}`] });
    try {
      const page = await app.firstWindow();
      await page.goto('stageforge://app/?probe');
      await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe?.runOfflineExportForTest)), POLL).toBe(true);
      await loadOfflineVideoTake(page);
      const first = await seekOfflineVideoTake(page, 12000, 2);
      const cut = await seekOfflineVideoTake(page, 12100, 0.375);
      const desk = await seekOfflineVideoTake(page, 9000, 0.4);
      const completed = await exportOfflineVideoTake(page);
      expect(completed).toMatchObject({ canceled: false, count: 15 });
      expect(completed.frames[0]).toEqual(first);
      expect(completed.frames[6]).toEqual(cut);
      await expect.poll(() => readOfflineVideoFrame(page)).toEqual(desk);
    } finally {
      await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
      await app.close();
    }
  } finally {
    await fs.rm(userDataDir, { recursive: true, force: true });
  }
});

test('E4b Desktop positional-write streaming IPC: real offline export atomic finalize, abort unlink, and security rejections @safety', async () => {
  test.setTimeout(120_000);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-e4b-desktop-export-'));
  const userDataDir = path.join(tmpDir, 'user-data');
  const exportDir = path.join(tmpDir, 'exports');
  await fs.mkdir(exportDir, { recursive: true });

  const env = { ...process.env, STAGEFORGE_TEST_EXPORT_DIR: exportDir };
  delete env.ELECTRON_RUN_AS_NODE;

  const app = await electron.launch({
    executablePath: electronPath,
    args: [desktopRoot, `--user-data-dir=${userDataDir}`],
    env,
  });

  try {
    const page = await app.firstWindow();
    await page.goto('stageforge://app/?probe');
    await page.waitForLoadState('domcontentloaded');
    await expect.poll(
      () => page.evaluate(() => Boolean(window.stageforgeDesktop?.exportStream && window.stageforgeProbe?.runOfflineExportForTest)),
      POLL,
    ).toBe(true);

    // 1. Stream a real 1.0 s @ 24/1 fps = 24 frames WebCodecs offline export straight to disk via Desktop IPC!
    const targetFile = path.join(exportDir, 'desktop-show.mp4');
    const streamRes = await page.evaluate(async (targetPath) => {
      const codecMod = await window.stageforgeProbe.loadOfflineExportKit();
      const cap = await codecMod.codecProbe.probeOfflineExportCodecs({
        width: 1280,
        height: 720,
        fpsPreset: '24',
        includeAudio: false,
      });
      const actualTarget = cap.container === 'webm'
        ? targetPath.replace(/\.mp4$/i, '.webm')
        : targetPath;

      const exported = await window.stageforgeProbe.runOfflineExportForTest(
        {
          resolution: '720p',
          fpsPreset: '24',
          durationMs: 1000,
          showTitle: 'Desktop Stream Test',
          includeAudio: false,
          useShowCameraTrack: false,
          desktopTestTargetPath: actualTarget,
        },
        { getAudioSourceSpec: () => ({ kind: 'none' }) },
      );

      // 2. Test explicit abort unlink over real IPC.
      const abortTarget = actualTarget.replace(/desktop-show\./, 'aborted-show.');
      const openedAbort = await window.stageforgeDesktop.exportStream({
        type: 'open',
        extension: exported.extension,
        suggestedName: 'aborted-show.' + exported.extension,
        testTargetPath: abortTarget,
      });
      await window.stageforgeDesktop.exportStream({
        type: 'writeAt',
        handleId: openedAbort.handleId,
        offset: 0,
        chunk: new Uint8Array([0x00, 0x01, 0x02, 0x03]),
      });
      await window.stageforgeDesktop.exportStream({
        type: 'abort',
        handleId: openedAbort.handleId,
      });

      // 3. Test security rejections at BOTH preload AND main process IPC boundaries (`M6`).
      const rejectBadExt = await window.stageforgeDesktop
        .exportStream({ type: 'open', extension: 'exe', suggestedName: 'bad.exe', testTargetPath: actualTarget.replace(/\.\w+$/, '.exe') })
        .then(() => false, () => true);
      const rejectEscape = await window.stageforgeDesktop
        .exportStream({ type: 'open', extension: 'mp4', suggestedName: 'escape.mp4', testTargetPath: '../escape.mp4' })
        .then(() => false, (e) => /escapes|disabled/i.test(String(e)));
      // Valid preload shape (valid UUID, non-negative offset, valid chunk) -> reaches main process & rejected!
      const rejectUnknownMainHandle = await window.stageforgeDesktop
        .exportStream({ type: 'writeAt', handleId: '00000000-0000-0000-0000-000000000000', offset: 0, chunk: new Uint8Array([1]) })
        .then(() => false, (e) => /Unknown or closed/i.test(String(e)));
      // Opening 3 concurrent streams reaches main process & rejects the 3rd!
      const h1 = await window.stageforgeDesktop.exportStream({
        type: 'open',
        extension: 'mp4',
        suggestedName: 'cap1.mp4',
        testTargetPath: actualTarget.replace(/desktop-show\.\w+$/, 'cap1.mp4'),
      });
      const h2 = await window.stageforgeDesktop.exportStream({
        type: 'open',
        extension: 'wav',
        suggestedName: 'cap2.wav',
        testTargetPath: actualTarget.replace(/desktop-show\.\w+$/, 'cap2.wav'),
      });
      const rejectThirdMainStream = await window.stageforgeDesktop
        .exportStream({
          type: 'open',
          extension: 'mp4',
          suggestedName: 'cap3.mp4',
          testTargetPath: actualTarget.replace(/desktop-show\.\w+$/, 'cap3.mp4'),
        })
        .then(() => false, (e) => /Too many concurrent/i.test(String(e)));
      await window.stageforgeDesktop.exportStream({ type: 'abort', handleId: h1.handleId });
      await window.stageforgeDesktop.exportStream({ type: 'abort', handleId: h2.handleId });

      return {
        exported: {
          canceled: exported.canceled,
          destination: exported.destination,
          container: exported.container,
          extension: exported.extension,
          frameCount: exported.frameCount,
          totalBytes: exported.totalBytes,
          displayName: exported.displayName,
        },
        actualTarget,
        abortTarget,
        rejectBadExt,
        rejectEscape,
        rejectUnknownMainHandle,
        rejectThirdMainStream,
      };
    }, targetFile);

    expect(streamRes.exported.canceled).toBe(false);
    expect(streamRes.exported.destination).toBe('desktop-stream');
    expect(streamRes.exported.frameCount).toBe(24);
    expect(streamRes.exported.totalBytes).toBeGreaterThan(2_000);
    expect(streamRes.rejectBadExt).toBe(true);
    expect(streamRes.rejectEscape).toBe(true);
    expect(streamRes.rejectUnknownMainHandle).toBe(true);
    expect(streamRes.rejectThirdMainStream).toBe(true);

    // Verify finalized file on disk has valid container signature and zero leftover .sfpart-* temp files!
    const bytes = await fs.readFile(streamRes.actualTarget);
    expect(bytes.byteLength).toBeGreaterThan(2_000);
    if (streamRes.exported.container === 'mp4') {
      // ISO BMFF box header contains 'ftyp' at bytes 4..7.
      expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp');
    } else {
      // Matroska / WebM EBML header magic bytes 0x1A 0x45 0xDF 0xA3.
      expect(Array.from(bytes.subarray(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    }
    const dirFiles = await fs.readdir(exportDir);
    expect(dirFiles).toEqual([path.basename(streamRes.actualTarget)]);
  } finally {
    await app.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('T1: built Desktop routes still, recording and controller-preset downloads, denies the rest, and reports confirmed completion only @safety', async () => {
  test.setTimeout(75_000);
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-t1-downloads-'));
  const app = await electron.launch({ executablePath: electronPath, args: [desktopRoot, `--user-data-dir=${userDataDir}`] });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole('button', { name: 'Show files', exact: true })).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => {
      window.__downloadDone = [];
      window.stageforgeDesktop.onSaveDownloadDone((result) => window.__downloadDone.push(result));
    });
    const results = await app.evaluate(({ BrowserWindow, session, dialog }) => {
      const editor = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('stageforge://app/')).webContents;
      const hooks = session.defaultSession.listeners('will-download');
      const run = (filename, contents, finalState) => {
        const record = { filename, action: 'none', done: null };
        const item = {
          getFilename: () => filename,
          cancel() { record.action = 'cancel'; record.done?.({}, 'cancelled'); },
          setSaveDialogOptions() { record.action = 'save'; },
          once(name, fn) { if (name === 'done') record.done = fn; },
        };
        for (const fn of hooks) fn({}, item, contents);
        if (record.action === 'save') record.done?.({}, finalState);
        return { filename, action: record.action };
      };
      const names = ['t.stageforge.show.json', 't-1920x1080.png', 't-realtime-1280x720.mp4',
        't-realtime-1280x720.webm', 't.stageforge-controller.json'];
      const accepted = names.map((n) => run(n, editor, 'completed'));
      dialog.showErrorBox = () => {};
      const interrupted = run('t-2.png', editor, 'interrupted');
      const denied = run('evil.exe', editor, 'completed');
      return { accepted, interrupted, denied };
    });
    expect(results.accepted.filter((r) => r.action !== 'save')).toEqual([]);
    expect(results.interrupted.action).toBe('save');
    expect(results.denied.action).toBe('cancel');
    await expect.poll(() => page.evaluate(() => window.__downloadDone.length), POLL).toBe(7);
    const done = await page.evaluate(() => window.__downloadDone);
    expect(done.filter((d) => d.state === 'completed').map((d) => d.filename)).toEqual([
      't.stageforge.show.json', 't-1920x1080.png', 't-realtime-1280x720.mp4',
      't-realtime-1280x720.webm', 't.stageforge-controller.json',
    ]);
    expect(done.find((d) => d.filename === 't-2.png').state).toBe('interrupted');
    expect(done.find((d) => d.filename === 'evil.exe').state).toBe('cancelled');
    expect(new Set(done.map((d) => d.id)).size).toBe(done.length);
  } finally {
    await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
    await app.close();
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('saveEditorFile writes a real PNG and controller preset through the native dialog and rejects bad input @safety', async () => {
  test.setTimeout(60_000);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-save-editor-'));
  const app = await electron.launch({ executablePath: electronPath, args: [desktopRoot, `--user-data-dir=${path.join(tmpDir, 'ud')}`] });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole('button', { name: 'Show files', exact: true })).toBeVisible({ timeout: 30_000 });
    await app.evaluate(({ dialog }, dir) => {
      globalThis.__dialogCalls = [];
      dialog.showSaveDialog = async (...args) => {
        const options = args[args.length - 1];
        globalThis.__dialogCalls.push(options);
        return { canceled: false, filePath: `${dir}/${options.defaultPath}` };
      };
    }, tmpDir.replace(/\\/g, '/'));
    const out = await page.evaluate(async () => {
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const preset = new TextEncoder().encode('{"ok":true}');
      const a = await window.stageforgeDesktop.saveEditorFile({ kind: 'png', suggestedName: 'frame:1.png', bytes: png });
      const b = await window.stageforgeDesktop.saveEditorFile({ kind: 'controller-preset', suggestedName: 'x.stageforge-controller.json', bytes: preset });
      const bad = await window.stageforgeDesktop.saveEditorFile({ kind: 'exe', suggestedName: 'a.exe', bytes: png }).then(() => 'ok', (e) => String(e));
      return { a, b, bad };
    });
    expect(out.a).toMatchObject({ canceled: false, displayName: 'frame-1.png', totalBytes: 8 });
    expect(out.b).toMatchObject({ canceled: false, displayName: 'x.stageforge-controller.json' });
    expect(out.bad).toMatch(/valid editor save command/);
    expect([...await fs.readFile(path.join(tmpDir, 'frame-1.png'))].slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(JSON.parse(await fs.readFile(path.join(tmpDir, 'x.stageforge-controller.json'), 'utf8'))).toEqual({ ok: true });
    expect((await fs.readdir(tmpDir)).filter((n) => n.includes('.sfpart-'))).toEqual([]);
  } finally {
    await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; }).catch(() => {});
    await app.close();
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});
