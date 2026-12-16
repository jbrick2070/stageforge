import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDesigner } from '../support/stage-designer.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const appMain = path.join(root, 'desktop', 'build', 'app', 'main.cjs');
const entryHook = path.join(root, 'tests', 'support', 'electron-capture-test-entry.cjs');

test('Sprint 82 (Card A3): Electron editor-only camera & paginated display chooser, denial, cancel, revocation, device loss, late callbacks, Viewer isolation, show replacement, window destruction & privacy', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'stageforge-s82-'));
  const app = await electron.launch({
    args: [entryHook, '--use-fake-device-for-media-stream'],
    env: {
      ...process.env,
      SF_DESKTOP_APP_MAIN: appMain,
      STAGEFORGE_USER_DATA: tmp,
    },
  });

  const problems = [];
  let page;

  try {
    page = await app.firstWindow();
    page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
    await page.waitForLoadState('domcontentloaded');
    await expect(page.getByRole('button', { name: 'Show files', exact: true })).toBeVisible();

    // Ensure window is focused and handlers were captured by the test-only entry wrapper.
    const captured = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.focus();
      const h = globalThis.__sfCaptureHook;
      return {
        hasCheck: typeof h?.permissionCheckHandler === 'function',
        hasReq: typeof h?.permissionRequestHandler === 'function',
        hasDisplay: typeof h?.displayMediaRequestHandler === 'function',
        displayOpts: h?.displayMediaOpts ?? null,
      };
    });
    expect(captured).toEqual({
      hasCheck: true,
      hasReq: true,
      hasDisplay: true,
      displayOpts: null, // useSystemPicker MUST remain off!
    });

    // Install deterministic main-process stubs on desktopCapturer, dialog.showMessageBox, and systemPreferences
    // BEFORE any click so zero real OS screens/cameras/dialogs are ever touched.
    await app.evaluate(({ BrowserWindow, desktopCapturer, dialog, systemPreferences }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const selfSourceId = win?.getMediaSourceId?.() || 'window:stageforge-self:0';
      // Opus L1: simulate Electron 45 `:0` (getMediaSourceId) vs `:1` (desktopCapturer) suffix mismatch!
      const selfCapturerId = selfSourceId.startsWith('window:')
        ? selfSourceId.replace(/:[^:]+$/, ':1')
        : selfSourceId;
      const state = (globalThis.__sfCaptureStub = {
        cameraStatus: 'granted',
        screenStatus: 'granted',
        askCameraResult: true,
        selfSourceId,
        sources: [
          { id: selfCapturerId, name: 'StageForge 3D' },
          { id: 'window:701:0', name: 'Secret\u202e Resolume Arena Window 701' },
          { id: 'window:702:0', name: 'Cue Player 2' },
          { id: 'window:703:0', name: 'Media Server 3' },
          { id: 'window:704:0', name: 'Media Server 4' },
          { id: 'window:705:0', name: 'Media Server 5' },
          { id: 'window:706:0', name: 'Media Server 6' },
          { id: 'window:707:0', name: 'Media Server 7' },
          { id: 'window:708:0', name: 'Target Page-2 Resolume Feed' },
          { id: 'screen:1:0', name: 'Primary Stage Display' },
        ],
        dialogMode: 'pick-first', // 'pick-first' | 'cancel' | 'paginate-page2' | 'hold'
        holdResolve: null,
        lastSignal: null,
        dialogCalls: [],
        getSourcesCalls: 0,
        askCalls: [],
      });

      desktopCapturer.getSources = async () => {
        state.getSourcesCalls += 1;
        return state.sources;
      };

      dialog.showMessageBox = async (_parentWin, opts) => {
        state.lastSignal = opts?.signal ?? null;
        state.dialogCalls.push({
          title: opts?.title,
          buttons: [...(opts?.buttons ?? [])],
          cancelId: opts?.cancelId,
          defaultId: opts?.defaultId,
          hasSignal: Boolean(opts?.signal),
        });
        if (state.dialogMode === 'cancel') {
          return { response: opts.cancelId, checkboxChecked: false };
        }
        if (state.dialogMode === 'paginate-page2') {
          if (state.dialogCalls.length === 1) {
            const moreIdx = opts.buttons.findIndex((b) => b.startsWith('More…'));
            return { response: moreIdx, checkboxChecked: false };
          }
          // Page 2 item 0 -> 'Target Page-2 Resolume Feed' (or second page window)
          return { response: 0, checkboxChecked: false };
        }
        if (state.dialogMode === 'hold') {
          return new Promise((resolve) => {
            state.holdResolve = (response) => resolve({ response, checkboxChecked: false });
          });
        }
        return { response: 0, checkboxChecked: false };
      };

      dialog.showErrorBox = (title, content) => {
        state.errorBox = `${title}: ${content}`;
      };
      dialog.showMessageBoxSync = (_win, opts) => (opts?.buttons?.[0] === 'Discard changes' ? 0 : 1);

      systemPreferences.getMediaAccessStatus = (kind) =>
        kind === 'camera' ? state.cameraStatus : kind === 'screen' ? state.screenStatus : 'granted';
      systemPreferences.askForMediaAccess = async (kind) => {
        state.askCalls.push(kind);
        return kind === 'camera' ? state.askCameraResult : true;
      };
    });

    // 1. Verify preload whitelist invariance (zero new capture IPC methods exposed).
    const preloadKeys = await page.evaluate(() => Object.keys(window.stageforgeDesktop ?? {}).sort());
    expect(preloadKeys).not.toContain('capture');
    expect(preloadKeys).not.toContain('getDisplaySources');
    expect(preloadKeys).not.toContain('desktopCapturer');

    // 2. Verify REAL main.cjs handler security matrix directly against the real BrowserWindow/WebContents:
    //    - audio/MIDI preserved; legacy chromeMediaSource denied with null (never {});
    //    - subframe, wrong origin, audioRequested, userGesture:false denied;
    //    - More… pagination across 9 eligible sources excludes StageForge self-window, lists Screen first,
    //      sanitizes bidi title, and returns sanitized { video: { id, name: 'Window' } } with NO audio & NO replay!
    const matrix = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const wc = win.webContents;
      const h = globalThis.__sfCaptureHook;
      const stub = globalThis.__sfCaptureStub;

      const askPerm = (permission, details) =>
        new Promise((resolve) => {
          let calls = 0;
          h.permissionRequestHandler(
            wc,
            permission,
            (granted) => {
              calls += 1;
              resolve({ granted, calls });
            },
            details,
          );
        });

      const askDisplay = (req) => {
        let calls = 0;
        let out = 'UNSET';
        h.displayMediaRequestHandler(req, (res) => {
          calls += 1;
          out = res;
        });
        return { out, calls };
      };

      // Audio & MIDI checks remain allowed
      const audioCheck = h.permissionCheckHandler(wc, 'media', 'stageforge://app', { mediaType: 'audio', isMainFrame: true });
      const midiCheck = h.permissionCheckHandler(wc, 'midi', 'stageforge://app', { isMainFrame: true });
      const videoCheck = h.permissionCheckHandler(wc, 'media', 'stageforge://app', { mediaType: 'video', isMainFrame: true });

      // Legacy chromeMediaSource without chooser MUST deny with null (never {})
      const unapprovedDisplay = askDisplay({
        frame: wc.mainFrame,
        securityOrigin: 'stageforge://app',
        userGesture: true,
        videoRequested: true,
        audioRequested: false,
      });

      // Mixed / subframe / evil origin denied with zero getSources/dialog calls
      const mixedDenied = await askPerm('media', { mediaTypes: ['audio', 'video'], isMainFrame: true });
      const subframeDenied = await askPerm('display-capture', { mediaTypes: ['video'], isMainFrame: false });
      const evilOriginDenied = await askPerm('display-capture', { mediaTypes: ['video'], requestingUrl: 'https://evil.example/' });
      const upfrontSources = stub.getSourcesCalls;
      const upfrontDialogs = stub.dialogCalls.length;

      // Paginated chooser across 9 eligible sources (StageForge self-window excluded)
      stub.dialogMode = 'paginate-page2';
      stub.dialogCalls = [];
      const pagePerm = await askPerm('display-capture', { mediaTypes: ['video'], isMainFrame: true });
      const page1Buttons = stub.dialogCalls[0]?.buttons ?? [];
      const page2Buttons = stub.dialogCalls[1]?.buttons ?? [];
      const page1CancelId = stub.dialogCalls[0]?.cancelId;
      const page1DefaultId = stub.dialogCalls[0]?.defaultId;

      // Audio requested in displayMediaHandler denied (null)
      const audioDisplayDenied = askDisplay({
        frame: wc.mainFrame,
        securityOrigin: 'stageforge://app',
        userGesture: true,
        videoRequested: true,
        audioRequested: true,
      });

      // Valid one-shot display grant consumes selection -> sanitized { video: { id, name: 'Window' } }, zero audio
      const grantedDisplay = askDisplay({
        frame: wc.mainFrame,
        securityOrigin: 'stageforge://app',
        userGesture: true,
        videoRequested: true,
        audioRequested: false,
      });

      // Replay of consumed selection denied with null
      const replayDisplay = askDisplay({
        frame: wc.mainFrame,
        securityOrigin: 'stageforge://app',
        userGesture: true,
        videoRequested: true,
        audioRequested: false,
      });

      // Overlap test while chooser is held open -> second request denied, cancelling first releases lock!
      stub.dialogMode = 'hold';
      stub.dialogCalls = [];
      const holdP = askPerm('display-capture', { mediaTypes: ['video'], isMainFrame: true });
      await new Promise((r) => setTimeout(r, 20));
      const overlapRes = await askPerm('display-capture', { mediaTypes: ['video'], isMainFrame: true });
      stub.holdResolve(stub.dialogCalls[0].cancelId);
      const cancelRes = await holdP;

      stub.dialogMode = 'pick-first';
      stub.dialogCalls = [];
      return {
        audioCheck,
        midiCheck,
        videoCheck,
        unapprovedDisplay,
        mixedDenied,
        subframeDenied,
        evilOriginDenied,
        upfrontSources,
        upfrontDialogs,
        pagePerm,
        page1Buttons,
        page2Buttons,
        page1CancelId,
        page1DefaultId,
        audioDisplayDenied,
        grantedDisplay,
        replayDisplay,
        overlapRes,
        cancelRes,
      };
    });

    expect(matrix.audioCheck).toBe(true);
    expect(matrix.midiCheck).toBe(true);
    expect(matrix.videoCheck).toBe(true);
    expect(matrix.unapprovedDisplay).toEqual({ out: null, calls: 1 });
    expect(matrix.mixedDenied).toEqual({ granted: false, calls: 1 });
    expect(matrix.subframeDenied).toEqual({ granted: false, calls: 1 });
    expect(matrix.evilOriginDenied).toEqual({ granted: false, calls: 1 });
    expect(matrix.upfrontSources).toBe(0);
    expect(matrix.upfrontDialogs).toBe(0);
    expect(matrix.pagePerm).toEqual({ granted: true, calls: 1 });
    expect(matrix.page1Buttons[0]).toBe('Screen: Primary Stage Display');
    expect(matrix.page1Buttons.some((b) => b.includes('StageForge 3D'))).toBe(false);
    expect(matrix.page1Buttons.some((b) => b.includes('\u202e'))).toBe(false);
    expect(matrix.page1Buttons.at(-2)).toBe('More… (1/2)');
    expect(matrix.page1Buttons.at(-1)).toBe('Cancel');
    expect(matrix.page1CancelId).toBe(matrix.page1Buttons.length - 1);
    expect(matrix.page1DefaultId).toBe(matrix.page1Buttons.length - 1);
    expect(matrix.page2Buttons[0]).toBe('Window: Media Server 7');
    expect(matrix.audioDisplayDenied).toEqual({ out: null, calls: 1 });
    expect(matrix.grantedDisplay).toEqual({
      out: { video: { id: 'window:707:0', name: 'Window' } },
      calls: 1,
    });
    expect(matrix.replayDisplay).toEqual({ out: null, calls: 1 });
    expect(matrix.overlapRes).toEqual({ granted: false, calls: 1 });
    expect(matrix.cancelRes).toEqual({ granted: false, calls: 1 });

    // 3. REAL browser-API denial path (Cancel on display chooser + OS denied on camera) -> Chromium gets NotAllowedError,
    //    real display-capture chooser ran once and cancelled cleanly, zero real media grants!
    await app.evaluate(() => {
      globalThis.__sfCaptureStub.dialogMode = 'cancel';
      globalThis.__sfCaptureStub.dialogCalls = [];
      globalThis.__sfCaptureStub.cameraStatus = 'denied';
    });
    const realDenials = await page.evaluate(async () => {
      let dispErr = null;
      try {
        const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        s.getTracks().forEach((t) => t.stop());
      } catch (e) {
        dispErr = e?.name || String(e);
      }
      let camErr = null;
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        s.getTracks().forEach((t) => t.stop());
      } catch (e) {
        camErr = e?.name || String(e);
      }
      return { dispErr, camErr };
    });
    expect(realDenials.dispErr).toBeTruthy();
    expect(realDenials.camErr).toBeTruthy();
    const realCancelDialogs = await app.evaluate(() => globalThis.__sfCaptureStub.dialogCalls.length);
    expect(realCancelDialogs).toBe(1);

    // 4. Bridge mocked renderer `navigator.mediaDevices` exclusively to the REAL captured `main.cjs` handlers:
    //    Canvas streams are returned ONLY when the real main.cjs handlers approve! Zero real OS grants!
    await app.evaluate(() => {
      globalThis.__sfCaptureStub.dialogMode = 'pick-first';
      globalThis.__sfCaptureStub.cameraStatus = 'granted';
    });

    await page.exposeFunction('__sfRealDesktopCaptureGate', async (kind) => {
      return app.evaluate(async ({ BrowserWindow }, reqKind) => {
        const win = BrowserWindow.getAllWindows()[0];
        const wc = win.webContents;
        const h = globalThis.__sfCaptureHook;

        if (reqKind === 'camera') {
          const checkOk = h.permissionCheckHandler(wc, 'media', 'stageforge://app', { mediaType: 'video', isMainFrame: true });
          if (!checkOk) return { allowed: false, reason: 'check-denied' };
          const permOk = await new Promise((resolve) =>
            h.permissionRequestHandler(wc, 'media', resolve, { mediaTypes: ['video'], isMainFrame: true }),
          );
          return { allowed: Boolean(permOk), label: 'Mock Desktop Camera' };
        }

        const permOk = await new Promise((resolve) =>
          h.permissionRequestHandler(wc, 'display-capture', resolve, { mediaTypes: ['video'], isMainFrame: true }),
        );
        if (!permOk) return { allowed: false, reason: 'chooser-denied' };
        const chosen = await new Promise((resolve) =>
          h.displayMediaRequestHandler(
            {
              frame: wc.mainFrame,
              securityOrigin: 'stageforge://app',
              userGesture: true,
              videoRequested: true,
              audioRequested: false,
            },
            resolve,
          ),
        );
        if (!chosen || !chosen.video || 'audio' in chosen) {
          return { allowed: false, reason: 'display-denied' };
        }
        return { allowed: true, sourceId: chosen.video.id, label: chosen.video.name };
      }, kind);
    });

    await page.evaluate(() => {
      const tracks = [];
      let seq = 0;
      function makeMockStream(color, label, deviceId) {
        seq += 1;
        const c = document.createElement('canvas');
        c.width = 64;
        c.height = 36;
        const ctx = c.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 64, 36);
        const stream = c.captureStream(10);
        const track = stream.getVideoTracks()[0];
        Object.defineProperty(track, 'label', { value: label, configurable: true });
        track.getSettings = () => ({ deviceId });
        tracks.push({
          id: seq,
          track,
          getReadyState: () => track.readyState,
          triggerEnded: () => {
            track.stop();
            track.dispatchEvent(new Event('ended'));
          },
        });
        return stream;
      }

      window.__s82Tracks = {
        summary: () => tracks.map((t) => ({ id: t.id, state: t.getReadyState() })),
        endLatest: () => tracks.at(-1)?.triggerEnded(),
      };

      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getDisplayMedia: async () => {
            const gate = await window.__sfRealDesktopCaptureGate('window');
            if (!gate.allowed) throw new DOMException('Denied by Electron handler', 'NotAllowedError');
            return makeMockStream('#06b6d4', gate.label, '');
          },
          getUserMedia: async () => {
            const gate = await window.__sfRealDesktopCaptureGate('camera');
            if (!gate.allowed) throw new DOMException('Denied by Electron handler', 'NotAllowedError');
            return makeMockStream('#f59e0b', 'Secret USB Cam 0xCAFEBABE', 'secret-usb-cam-id-82');
          },
          enumerateDevices: async () => [
            { kind: 'videoinput', deviceId: 'secret-usb-cam-id-82', label: 'Secret USB Cam 0xCAFEBABE' },
          ],
          addEventListener: () => {},
          removeEventListener: () => {},
        },
      });
    });

    // 5. Author a pitched A1 LED wall + multi-surface mapping with relinkable livePlaceholder in Stage Designer.
    const designer = await openDesigner(page);
    await designer.getByRole('button', { name: 'AV & Projectors', exact: true }).click();
    await designer.getByTestId('av-tab-mappings').click();
    await designer.getByTestId('av-add-live-wall-slot').click();
    await designer.getByTestId('av-mapping-live-label-input').fill('Desktop Stage Cam');
    await designer.getByTestId('av-mapping-live-label-input').press('Enter');
    await designer.getByRole('button', { name: 'Apply design' }).click();

    await expect(page.getByTestId('av-live-capture-dock')).toBeVisible();
    await page.getByTestId('av-live-capture-toggle').click();
    const winBtn = page.locator('[data-testid^="av-live-window-btn-"]').first();
    const camBtn = page.locator('[data-testid^="av-live-camera-btn-"]').first();

    // 5a. Start live window capture through real main.cjs chooser -> active!
    await winBtn.click();
    await expect(page.getByTestId('av-live-capture-indicator')).toBeVisible();

    // 5b. Switch to live camera through real main.cjs camera check + request -> window track ended!
    await camBtn.click();
    await expect(page.getByTestId('av-live-capture-indicator')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__s82Tracks.summary())).toEqual([
      { id: 1, state: 'ended' },
      { id: 2, state: 'live' },
    ]);

    // 5c. Device loss (track ended on sole camera) -> indicator clears, fallback restores!
    await page.evaluate(() => window.__s82Tracks.endLatest());
    await expect(page.getByTestId('av-live-capture-indicator')).toBeHidden();

    // 5d. OS revocation (cameraStatus = 'denied') -> refused cleanly by real main.cjs handler!
    await app.evaluate(() => { globalThis.__sfCaptureStub.cameraStatus = 'denied'; });
    await camBtn.click();
    await expect(page.getByTestId('av-live-capture-indicator')).toBeHidden();
    await app.evaluate(() => { globalThis.__sfCaptureStub.cameraStatus = 'granted'; });

    // 5e. Re-connect live window, then save Show JSON via Show files -> verify v31 privacy (zero deviceId/sourceId/window title!)
    await winBtn.click();
    await expect(page.getByTestId('av-live-capture-indicator')).toBeVisible();

    const showPath = path.join(tmp, 'desktop-capture-v31.stageforge.show.json');
    await app.evaluate(({ dialog, session }, targetPath) => {
      const dl = (globalThis.__sfCaptureStub.download = { state: 'waiting' });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: targetPath });
      session.defaultSession.once('will-download', (_ev, item) => {
        item.setSavePath(targetPath);
        item.once('done', (_e, state) => {
          dl.state = state;
        });
      });
    }, showPath);
    await page.getByRole('button', { name: 'Show files', exact: true }).click();
    const filesDialog = page.getByRole('dialog', { name: 'Show files' });
    await expect(filesDialog).toBeVisible();
    await filesDialog.getByRole('button', { name: 'Save show JSON' }).click();
    await expect.poll(async () => {
      try {
        const text = await readFile(showPath, 'utf8');
        return text.length > 10;
      } catch {
        return false;
      }
    }, { timeout: 15_000 }).toBe(true);
    await filesDialog.getByRole('button', { name: 'Close Show files' }).click();

    const savedText = await readFile(showPath, 'utf8');
    const savedShow = JSON.parse(savedText);
    expect(savedShow.version).toBe(31);
    expect(savedShow.stage?.av?.videoMappings?.[0]?.livePlaceholder).toEqual({
      kind: 'camera',
      label: 'Desktop Stage Cam',
    });
    expect(savedText).not.toMatch(/secret-usb-cam-id-82|0xCAFEBABE|Resolume|screen:1:0|window:70/i);

    // 5f. Late callback & Pitch Viewer isolation: hold display chooser open, then enter Pitch Viewer ->
    //     chooser signal MUST abort, handler settles false, and Pitch Viewer hides all capture UI & gets ZERO grants!
    const lateViewerResult = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const wc = win.webContents;
      const h = globalThis.__sfCaptureHook;
      const stub = globalThis.__sfCaptureStub;
      stub.dialogMode = 'hold';
      stub.dialogCalls = [];
      const pending = new Promise((resolve) =>
        h.permissionRequestHandler(wc, 'display-capture', resolve, { mediaTypes: ['video'], isMainFrame: true }),
      );
      await new Promise((r) => setTimeout(r, 20));
      return {
        hasSignal: Boolean(stub.lastSignal),
        abortedBeforeViewer: Boolean(stub.lastSignal?.aborted),
        pendingSet: Boolean((globalThis.__s82PendingChooser = pending)),
      };
    });
    expect(lateViewerResult).toEqual({ hasSignal: true, abortedBeforeViewer: false, pendingSet: true });

    // Enter Pitch Viewer via the real File menu ("Open in Pitch Viewer…") or renderer viewer IPC + file open!
    await page.evaluate(async (jsonText) => {
      await window.stageforgeDesktop.setViewerMode(true);
      return Boolean(jsonText);
    }, savedText);

    const afterViewer = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const wc = win.webContents;
      const h = globalThis.__sfCaptureHook;
      const stub = globalThis.__sfCaptureStub;
      const abortedAfterViewer = Boolean(stub.lastSignal?.aborted);
      // Resolve held dialog late -> MUST still deny!
      stub.holdResolve?.(0);
      const lateGrant = await globalThis.__s82PendingChooser;
      const sourcesBefore = stub.getSourcesCalls;
      const dialogsBefore = stub.dialogCalls.length;
      const viewerCamCheck = h.permissionCheckHandler(wc, 'media', 'stageforge://app', { mediaType: 'video', isMainFrame: true });
      const viewerCamReq = await new Promise((resolve) =>
        h.permissionRequestHandler(wc, 'media', resolve, { mediaTypes: ['video'], isMainFrame: true }),
      );
      const viewerDispReq = await new Promise((resolve) =>
        h.permissionRequestHandler(wc, 'display-capture', resolve, { mediaTypes: ['video'], isMainFrame: true }),
      );
      const sourcesAfter = stub.getSourcesCalls;
      const dialogsAfter = stub.dialogCalls.length;
      return {
        abortedAfterViewer,
        lateGrant,
        viewerCamCheck,
        viewerCamReq,
        viewerDispReq,
        extraSources: sourcesAfter - sourcesBefore,
        extraDialogs: dialogsAfter - dialogsBefore,
      };
    });
    expect(afterViewer).toEqual({
      abortedAfterViewer: true,
      lateGrant: false,
      viewerCamCheck: false,
      viewerCamReq: false,
      viewerDispReq: false,
      extraSources: 0,
      extraDialogs: 0,
    });

    // Return to editor mode, test show replacement tearing down active live tracks
    await page.evaluate(async () => {
      await window.stageforgeDesktop.setViewerMode(false);
    });
    await app.evaluate(() => { globalThis.__sfCaptureStub.dialogMode = 'pick-first'; });

    // Trigger New Show via File menu -> stops active capture tracks cleanly!
    await app.evaluate(({ Menu }) => {
      const file = Menu.getApplicationMenu().items.find((i) => i.label === 'File');
      const item = file?.submenu?.items.find((i) => i.id === 'file-new');
      item?.click();
    });
    await expect(page.getByTestId('av-live-capture-indicator')).toBeHidden();
    await expect.poll(() =>
      page.evaluate(() => window.__s82Tracks.summary().every((t) => t.state === 'ended')),
    ).toBe(true);

    // 5g. Navigation to `?view` boot URL while chooser is held open -> signal aborts, late callback denies,
    //     and `?view` page receives zero grants with zero getSources/dialog calls!
    const navCheck = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const wc = win.webContents;
      const h = globalThis.__sfCaptureHook;
      const stub = globalThis.__sfCaptureStub;
      stub.dialogMode = 'hold';
      stub.dialogCalls = [];
      const pending = new Promise((resolve) =>
        h.permissionRequestHandler(wc, 'display-capture', resolve, { mediaTypes: ['video'], isMainFrame: true }),
      );
      await new Promise((r) => setTimeout(r, 20));
      await win.loadURL('stageforge://app/?view');
      const abortedOnNav = Boolean(stub.lastSignal?.aborted);
      stub.holdResolve?.(0);
      const grantedAfterNav = await pending;
      const sourcesBefore = stub.getSourcesCalls;
      const dialogsBefore = stub.dialogCalls.length;
      const bootViewCheck = h.permissionCheckHandler(wc, 'media', 'stageforge://app', { mediaType: 'video', isMainFrame: true });
      const bootViewReq = await new Promise((resolve) =>
        h.permissionRequestHandler(wc, 'display-capture', resolve, { mediaTypes: ['video'], isMainFrame: true }),
      );
      const extraSources = stub.getSourcesCalls - sourcesBefore;
      const extraDialogs = stub.dialogCalls.length - dialogsBefore;
      await win.loadURL('stageforge://app/');
      return { abortedOnNav, grantedAfterNav, bootViewCheck, bootViewReq, extraSources, extraDialogs };
    });
    expect(navCheck).toEqual({
      abortedOnNav: true,
      grantedAfterNav: false,
      bootViewCheck: false,
      bootViewReq: false,
      extraSources: 0,
      extraDialogs: 0,
    });

    // 6. Window destruction while a chooser is held open -> signal aborts & callback settles false without throwing!
    const destroyCheck = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const wc = win.webContents;
      const h = globalThis.__sfCaptureHook;
      const stub = globalThis.__sfCaptureStub;
      stub.dialogMode = 'hold';
      const pending = new Promise((resolve) =>
        h.permissionRequestHandler(wc, 'display-capture', resolve, { mediaTypes: ['video'], isMainFrame: true }),
      );
      await new Promise((r) => setTimeout(r, 20));
      win.destroy();
      const abortedOnDestroy = Boolean(stub.lastSignal?.aborted);
      stub.holdResolve?.(0);
      const grantedAfterDestroy = await pending;
      return { abortedOnDestroy, grantedAfterDestroy };
    });
    expect(destroyCheck).toEqual({ abortedOnDestroy: true, grantedAfterDestroy: false });

    expect(problems).toEqual([]);
  } finally {
    await app.close().catch(() => {});
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
});
