'use strict';

/**
 * Wave P (Sprint 82 / Card A3): Pure Electron main-process camera & display-capture
 * permission controller with explicit paginated display-source chooser.
 *
 * Security invariants:
 * - Editor-only: refuses Pitch Viewer (`viewerTracker` OR `?view` URL), subframes,
 *   non-app origins, `xr-show.html`, unloaded, unfocused (on requests), and destroyed callers
 *   with ZERO `desktopCapturer.getSources`, dialog, or macOS prompt calls.
 * - `display-capture` runs the explicit user chooser inside `setPermissionRequestHandler`
 *   and stores a one-shot, per-window-epoch, 5 s selection consumed exclusively by
 *   `setDisplayMediaRequestHandler` (blocking silent capture; note that legacy
 *   `chromeMediaSource: 'desktop'` still prompts through the chooser, though once approved
 *   Chromium does not bind it to the chosen source ID).
 * - Never passes raw `DesktopCapturerSource` (returns `{ video: { id, name: 'Screen' | 'Window' } }`
 *   only; never grants `audio` in display capture; never denies with `{}` — always `callback(null)`).
 * - Preserves audio-only `media`, `midi`, `midiSysex`, and `serial` decisions untouched.
 */

const DEFAULT_SELECTION_TTL_MS = 5000;
const DEFAULT_PAGE_SIZE = 7;
const DEFAULT_GET_SOURCES_TIMEOUT_MS = 10000;

/**
 * Normalize a `window:<handle>:<subId>` media source ID to `window:<handle>` so StageForge
 * excludes its own windows even if `BrowserWindow.getMediaSourceId()` (`:0`) and
 * `desktopCapturer.getSources()` (`:1`) report different trailing process suffixes.
 */
function normalizeWindowSourceKey(id) {
  if (typeof id !== 'string' || !id.startsWith('window:')) return id;
  const parts = id.split(':');
  return parts.length >= 2 ? `window:${parts[1]}` : id;
}

// Strip ASCII C0, DEL, C1 controls, bidi overrides/isolates/marks, and zero-width chars.
const UNSAFE_TITLE_CHARS_RE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

function sanitizeSourceTitle(rawTitle, fallback = 'Window', maxLen = 64) {
  if (typeof rawTitle !== 'string') return fallback;
  const cleaned = rawTitle
    .replace(/[\t\r\n]+/g, ' ')
    .replace(UNSAFE_TITLE_CHARS_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, Math.max(1, maxLen - 1)).trimEnd() + '…';
}

function isViewerUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !URL.canParse(rawUrl)) return false;
  return new URL(rawUrl).searchParams.has('view');
}

function makeSettleOnce(fn) {
  let settled = false;
  return (value) => {
    if (settled) return;
    settled = true;
    try {
      fn(value);
    } catch {
      // Never allow callback re-throw to cause secondary settlement or unhandled rejections.
    }
  };
}

function createCapturePermissionController(deps) {
  const {
    dialog,
    desktopCapturer,
    systemPreferences,
    BrowserWindow,
    webContents,
    isAppPage,
    isEditorPage,
    isViewerWindow,
    isLoadedWebContents,
    platform = process.platform,
    now = () => Date.now(),
    selectionTtlMs = DEFAULT_SELECTION_TTL_MS,
    pageSize = DEFAULT_PAGE_SIZE,
    getSourcesTimeoutMs = DEFAULT_GET_SOURCES_TIMEOUT_MS,
  } = deps;

  const epochs = new Map();
  const activeControllers = new Map();
  let sessionEpoch = 0;
  let chooserInFlight = false;
  let pendingDisplaySelection = null;

  function getEpoch(wcId) {
    return epochs.get(wcId) ?? 0;
  }

  function registerController(wcId, controller) {
    let set = activeControllers.get(wcId);
    if (!set) {
      set = new Set();
      activeControllers.set(wcId, set);
    }
    set.add(controller);
  }

  function unregisterController(wcId, controller) {
    const set = activeControllers.get(wcId);
    if (!set) return;
    set.delete(controller);
    if (set.size === 0) activeControllers.delete(wcId);
  }

  function invalidateWindow(wcId) {
    if (typeof wcId !== 'number') return;
    epochs.set(wcId, getEpoch(wcId) + 1);
    const set = activeControllers.get(wcId);
    if (set) {
      for (const ctrl of [...set]) {
        try {
          ctrl.abort();
        } catch {
          // Ignore abort listener errors.
        }
      }
      activeControllers.delete(wcId);
    }
    if (pendingDisplaySelection && pendingDisplaySelection.wcId === wcId) {
      pendingDisplaySelection = null;
    }
  }

  function invalidateAll() {
    sessionEpoch += 1;
    for (const [wcId, set] of [...activeControllers.entries()]) {
      epochs.set(wcId, getEpoch(wcId) + 1);
      for (const ctrl of [...set]) {
        try {
          ctrl.abort();
        } catch {
          // Ignore abort listener errors.
        }
      }
    }
    activeControllers.clear();
    pendingDisplaySelection = null;
  }

  function getOsMediaStatus(mediaType) {
    if (!systemPreferences || typeof systemPreferences.getMediaAccessStatus !== 'function') {
      return 'unknown';
    }
    try {
      return systemPreferences.getMediaAccessStatus(mediaType);
    } catch {
      return 'unknown';
    }
  }

  function isValidLiveEditorContents(contents, { requireLoaded = true, requireFocused = false } = {}) {
    if (!contents || typeof contents.id !== 'number') return false;
    if (typeof contents.isDestroyed === 'function' && contents.isDestroyed()) return false;
    let url = '';
    try {
      url = typeof contents.getURL === 'function' ? contents.getURL() : '';
    } catch {
      return false;
    }
    if (!isEditorPage(url) || isViewerUrl(url)) return false;
    if (isViewerWindow(contents.id)) return false;
    if (requireLoaded && !isLoadedWebContents(contents.id)) return false;
    if (requireFocused) {
      const focused = BrowserWindow && typeof BrowserWindow.getFocusedWindow === 'function'
        ? BrowserWindow.getFocusedWindow()
        : null;
      const focusedWc = focused && !(typeof focused.isDestroyed === 'function' && focused.isDestroyed())
        ? focused.webContents
        : null;
      if (!focusedWc || focusedWc.id !== contents.id) return false;
    }
    return true;
  }

  function isSameEpoch(wcId, startEpoch, startSessionEpoch) {
    return getEpoch(wcId) === startEpoch && sessionEpoch === startSessionEpoch;
  }

  /**
   * Permission check handler for `media` (`audio`, `video`, or unspecified `mediaType`).
   * Returns `boolean | null`: returns `null` when `permission !== 'media'` so `main.cjs`
   * continues running its untouched `serial`, `midi`, and `midiSysex` checks.
   */
  function handleMediaPermissionCheck(contents, permission, requestingOrigin, details) {
    if (permission !== 'media') return null;
    if (!isAppPage(requestingOrigin)) return false;
    if (contents && ((typeof contents.isDestroyed === 'function' && contents.isDestroyed()) || !isEditorPage(contents.getURL()))) return false;
    if (details && details.isMainFrame === false) return false;
    if (contents && isViewerWindow(contents.id)) return false;

    if (details?.mediaType === 'video') {
      // Camera check: non-null live loaded non-viewer editor; NO focus requirement so
      // enumerateDevices() does not flicker while unfocused.
      if (!isValidLiveEditorContents(contents, { requireLoaded: true, requireFocused: false })) {
        return false;
      }
      if (platform === 'darwin' || platform === 'win32') {
        const status = getOsMediaStatus('camera');
        if (status === 'denied' || status === 'restricted') return false;
      }
      return true;
    }

    // Audio & missing-mediaType checks preserved identically to pre-Sprint-82 behavior.
    return !details?.mediaType || details.mediaType === 'audio';
  }

  function collectEligibleSources(rawSources) {
    const allWindows = BrowserWindow && typeof BrowserWindow.getAllWindows === 'function'
      ? BrowserWindow.getAllWindows()
      : [];
    const ownIds = new Set();
    const ownWindowKeys = new Set();
    for (const win of allWindows) {
      if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) continue;
      try {
        const mediaId = typeof win.getMediaSourceId === 'function' ? win.getMediaSourceId() : null;
        if (typeof mediaId === 'string' && mediaId) {
          ownIds.add(mediaId);
          if (mediaId.startsWith('window:')) ownWindowKeys.add(normalizeWindowSourceKey(mediaId));
        }
      } catch {
        // Ignore unavailable window handle.
      }
    }

    const screens = [];
    const windows = [];
    for (const src of Array.isArray(rawSources) ? rawSources : []) {
      if (!src || typeof src.id !== 'string' || !src.id) continue;
      if (ownIds.has(src.id)) continue;
      if (src.id.startsWith('window:') && ownWindowKeys.has(normalizeWindowSourceKey(src.id))) continue;
      if (src.id.startsWith('screen:')) {
        screens.push({
          id: src.id,
          kind: 'screen',
          label: `Screen: ${sanitizeSourceTitle(src.name, 'Screen')}`,
        });
      } else {
        windows.push({
          id: src.id,
          kind: 'window',
          label: `Window: ${sanitizeSourceTitle(src.name, 'Window')}`,
        });
      }
    }
    // Screens listed first, then non-StageForge windows.
    return [...screens, ...windows];
  }

  async function runDisplayChooser(contents, settle) {
    const wcId = contents.id;
    const startEpoch = getEpoch(wcId);
    const startSessionEpoch = sessionEpoch;
    const controller = new AbortController();
    chooserInFlight = true;
    registerController(wcId, controller);

    try {
      let getSourcesTimer = null;
      let rawSources;
      try {
        const sourcesPromise = Promise.resolve(
          desktopCapturer.getSources({
            types: ['screen', 'window'],
            thumbnailSize: { width: 0, height: 0 },
            fetchWindowIcons: false,
          }),
        );
        const timeoutPromise = new Promise((_resolve, reject) => {
          getSourcesTimer = setTimeout(() => reject(new Error('desktopCapturer.getSources timed out')), getSourcesTimeoutMs);
        });
        rawSources = await Promise.race([sourcesPromise, timeoutPromise]);
      } finally {
        if (getSourcesTimer) clearTimeout(getSourcesTimer);
      }

      if (
        controller.signal.aborted ||
        !isSameEpoch(wcId, startEpoch, startSessionEpoch) ||
        !isValidLiveEditorContents(contents, { requireLoaded: true, requireFocused: false })
      ) {
        settle(false);
        return;
      }

      const items = collectEligibleSources(rawSources);
      if (items.length === 0) {
        settle(false);
        return;
      }

      const safePageSize = Math.max(1, Math.floor(pageSize));
      const totalPages = Math.ceil(items.length / safePageSize);
      let pageIndex = 0;

      while (true) {
        const win = BrowserWindow && typeof BrowserWindow.fromWebContents === 'function'
          ? BrowserWindow.fromWebContents(contents)
          : null;
        if (
          controller.signal.aborted ||
          !win ||
          (typeof win.isDestroyed === 'function' && win.isDestroyed()) ||
          !isSameEpoch(wcId, startEpoch, startSessionEpoch) ||
          !isValidLiveEditorContents(contents, { requireLoaded: true, requireFocused: false })
        ) {
          settle(false);
          return;
        }

        const slice = items.slice(pageIndex * safePageSize, (pageIndex + 1) * safePageSize);
        const hasMore = totalPages > 1;
        const buttons = slice.map((item) => item.label);
        const moreIdx = hasMore ? buttons.length : -1;
        if (hasMore) {
          buttons.push(`More… (${pageIndex + 1}/${totalPages})`);
        }
        const cancelId = buttons.length;
        buttons.push('Cancel');

        const result = await dialog.showMessageBox(win, {
          type: 'question',
          title: 'Share a screen or window',
          message: 'Choose a screen or window for StageForge live video capture (video only, no audio):',
          buttons,
          cancelId,
          defaultId: cancelId,
          noLink: true,
          signal: controller.signal,
        });

        if (
          controller.signal.aborted ||
          !isSameEpoch(wcId, startEpoch, startSessionEpoch) ||
          !isValidLiveEditorContents(contents, { requireLoaded: true, requireFocused: false })
        ) {
          settle(false);
          return;
        }

        const idx = result && typeof result.response === 'number' ? result.response : cancelId;
        if (hasMore && idx === moreIdx) {
          pageIndex = (pageIndex + 1) % totalPages;
          continue;
        }
        if (idx >= 0 && idx < slice.length) {
          const chosen = slice[idx];
          pendingDisplaySelection = {
            wcId,
            epoch: startEpoch,
            sessionEpoch: startSessionEpoch,
            // Never pass the raw OS window title into Chromium's video stream device label.
            source: {
              id: chosen.id,
              name: chosen.kind === 'screen' ? 'Screen' : 'Window',
            },
            expiresAt: now() + selectionTtlMs,
          };
          settle(true);
          return;
        }

        settle(false);
        return;
      }
    } catch {
      settle(false);
    } finally {
      unregisterController(wcId, controller);
      chooserInFlight = false;
    }
  }

  /**
   * Permission request handler for `media` and `display-capture`.
   * Returns `true` if handled (`media` or `display-capture`), or `false` if another
   * permission (e.g. `midi`, `midiSysex`) should be handled by `main.cjs`.
   */
  function handleMediaPermissionRequest(contents, permission, rawCallback, details) {
    if (permission !== 'media' && permission !== 'display-capture') return false;
    const settle = makeSettleOnce(rawCallback);

    if (!contents || (typeof contents.isDestroyed === 'function' && contents.isDestroyed())) {
      settle(false);
      return true;
    }
    if (!isEditorPage(contents.getURL())) {
      settle(false);
      return true;
    }
    if (details && details.isMainFrame === false) {
      settle(false);
      return true;
    }
    if (details?.requestingUrl && !isAppPage(details.requestingUrl)) {
      settle(false);
      return true;
    }
    if (details?.securityOrigin && !isAppPage(details.securityOrigin)) {
      settle(false);
      return true;
    }
    if (isViewerWindow(contents.id)) {
      settle(false);
      return true;
    }

    const mediaTypes = Array.isArray(details?.mediaTypes) ? details.mediaTypes : [];

    // 1. Existing audio-only media request (microphone / loopback) — unchanged.
    if (permission === 'media' && mediaTypes.length > 0 && mediaTypes.every((t) => t === 'audio')) {
      if (platform === 'darwin') {
        void Promise.resolve(systemPreferences.askForMediaAccess('microphone')).then(
          (ok) => settle(Boolean(ok)),
          () => settle(false),
        );
      } else {
        settle(true);
      }
      return true;
    }

    // 2. Camera-only media request: exact ['video'] on a loaded, focused, non-viewer editor window.
    if (permission === 'media' && mediaTypes.length === 1 && mediaTypes[0] === 'video') {
      if (!isValidLiveEditorContents(contents, { requireLoaded: true, requireFocused: true })) {
        settle(false);
        return true;
      }
      const wcId = contents.id;
      const startEpoch = getEpoch(wcId);
      const startSessionEpoch = sessionEpoch;

      if (platform === 'darwin') {
        const status = getOsMediaStatus('camera');
        if (status === 'denied' || status === 'restricted') {
          settle(false);
          return true;
        }
        void Promise.resolve(systemPreferences.askForMediaAccess('camera')).then(
          (granted) => {
            // Re-check liveness, page, viewer state, loaded & epoch (NOT focus — macOS prompt takes focus).
            const ok =
              granted === true &&
              isSameEpoch(wcId, startEpoch, startSessionEpoch) &&
              isValidLiveEditorContents(contents, { requireLoaded: true, requireFocused: false });
            settle(ok);
          },
          () => settle(false),
        );
        return true;
      }

      if (platform === 'win32') {
        const status = getOsMediaStatus('camera');
        if (status === 'denied' || status === 'restricted') {
          settle(false);
          return true;
        }
      }
      settle(true);
      return true;
    }

    // 3. Display capture: exact ['video'] on loaded, focused, non-viewer editor window + explicit chooser.
    if (permission === 'display-capture' && mediaTypes.length === 1 && mediaTypes[0] === 'video') {
      if (!isValidLiveEditorContents(contents, { requireLoaded: true, requireFocused: true })) {
        settle(false);
        return true;
      }
      if (chooserInFlight) {
        settle(false);
        return true;
      }
      if (platform === 'darwin') {
        const status = getOsMediaStatus('screen');
        if (status === 'denied' || status === 'restricted') {
          settle(false);
          return true;
        }
      }
      void runDisplayChooser(contents, settle);
      return true;
    }

    // Deny mixed (e.g. ['audio', 'video']), empty, or unknown mediaTypes.
    settle(false);
    return true;
  }

  /**
   * `session.setDisplayMediaRequestHandler` callback.
   * Consumes ONLY a matching, unexpired one-shot selection created by `runDisplayChooser`.
   * Always denies with `callback(null)` — NEVER `callback({})`.
   */
  function handleDisplayMediaRequest(request, rawCallback) {
    const settle = makeSettleOnce(rawCallback);

    const frame = request?.frame ?? null;
    if (!frame) {
      settle(null);
      return;
    }
    if (!isAppPage(request?.securityOrigin)) {
      settle(null);
      return;
    }
    if (request?.userGesture !== true || request?.videoRequested !== true || request?.audioRequested !== false) {
      settle(null);
      return;
    }

    let wc = null;
    try {
      wc = webContents && typeof webContents.fromFrame === 'function'
        ? webContents.fromFrame(frame)
        : null;
    } catch {
      wc = null;
    }

    if (!wc || !isValidLiveEditorContents(wc, { requireLoaded: true, requireFocused: false })) {
      settle(null);
      return;
    }
    if (!wc.mainFrame || frame !== wc.mainFrame) {
      settle(null);
      return;
    }

    const sel = pendingDisplaySelection;
    if (!sel) {
      settle(null);
      return;
    }
    const currentNow = now();
    if (
      sel.wcId !== wc.id ||
      sel.epoch !== getEpoch(wc.id) ||
      sel.sessionEpoch !== sessionEpoch ||
      currentNow > sel.expiresAt
    ) {
      if (currentNow > sel.expiresAt || sel.wcId === wc.id) {
        pendingDisplaySelection = null;
      }
      settle(null);
      return;
    }

    // Consume one-shot selection immediately so it cannot be replayed.
    pendingDisplaySelection = null;
    settle({ video: sel.source });
  }

  return {
    handleMediaPermissionCheck,
    handleMediaPermissionRequest,
    handleDisplayMediaRequest,
    invalidateWindow,
    invalidateAll,
  };
}

module.exports = {
  DEFAULT_GET_SOURCES_TIMEOUT_MS,
  DEFAULT_PAGE_SIZE,
  DEFAULT_SELECTION_TTL_MS,
  normalizeWindowSourceKey,
  sanitizeSourceTitle,
  isViewerUrl,
  createCapturePermissionController,
};
