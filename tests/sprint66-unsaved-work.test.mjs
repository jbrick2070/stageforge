import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
test.after(() => vite.close());

const {
  beginDocumentReplacement,
  canAcknowledgeWebFilePicker,
  formatReplacementDiscardPrompt,
  openWebSavePicker,
  reconfirmTwoStepReplacement,
  revalidateDocumentReplacement,
  stageArchiveSuggestedName,
} = await vite.ssrLoadModule('/src/data/documentReplacement.ts');

const {
  acquireRecoveryTabLease,
  createMemorySessionBackend,
  createSessionRecoveryStore,
} = await vite.ssrLoadModule('/src/data/sessionRecovery.ts');

const {
  MediaPool,
  createMemoryMediaPoolBackend,
} = await vite.ssrLoadModule('/src/data/mediaPool.ts');

const {
  TakeRecoveryStore,
  createMemoryTakeRecoveryBackend,
} = await vite.ssrLoadModule('/src/data/takeRecovery.ts');

function makeSnap(overrides = {}) {
  return {
    canEdit: true,
    viewerMode: false,
    designerOpen: false,
    recordingActive: false,
    fileDirty: false,
    dirtyRevision: 0,
    docEpoch: 0,
    sessionEpoch: 1,
    ...overrides,
  };
}

test('Finding 1: beginDocumentReplacement & revalidateDocumentReplacement enforce revision-bound consent and invalidate on mid-load edits', () => {
  let reqSeq = 10;
  let prompts = [];

  // 1. Clean show does not prompt and captures current revision.
  const cleanRes = beginDocumentReplacement({
    kind: 'open-example',
    label: 'Amber Walk-on',
    snapshot: makeSnap({ fileDirty: false, dirtyRevision: 3 }),
    allocateRequest: () => ++reqSeq,
    confirm: (msg) => {
      prompts.push(msg);
      return true;
    },
  });
  assert.equal(cleanRes.ok, true);
  assert.equal(prompts.length, 0);
  assert.equal(cleanRes.consent.request, 11);
  assert.equal(cleanRes.consent.approvedDirtyRevision, 3);

  // 2. Dirty show prompts at initiation; declining does NOT allocate a request ID.
  const declined = beginDocumentReplacement({
    kind: 'open-file',
    label: 'festival.sfshow',
    snapshot: makeSnap({ fileDirty: true, dirtyRevision: 4 }),
    allocateRequest: () => ++reqSeq,
    confirm: (msg) => {
      prompts.push(msg);
      return false;
    },
  });
  assert.equal(declined.ok, false);
  assert.equal(declined.reason, 'declined');
  assert.equal(reqSeq, 11);
  assert.equal(prompts.at(-1), 'Open "festival.sfshow" and discard unsaved changes?');

  // 3. Accepting on dirty show captures revision 4, and editing to revision 5 mid-load invalidates consent.
  const accepted = beginDocumentReplacement({
    kind: 'open-file',
    label: 'festival.sfshow',
    snapshot: makeSnap({ fileDirty: true, dirtyRevision: 4 }),
    allocateRequest: () => ++reqSeq,
    confirm: () => true,
  });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.consent.request, 12);

  const unchanged = revalidateDocumentReplacement(
    accepted.consent,
    makeSnap({ fileDirty: true, dirtyRevision: 4 }),
    12,
  );
  assert.equal(unchanged.ok, true);

  const editedMidLoad = revalidateDocumentReplacement(
    accepted.consent,
    makeSnap({ fileDirty: true, dirtyRevision: 5 }),
    12,
  );
  assert.equal(editedMidLoad.ok, false);
  assert.equal(editedMidLoad.reason, 'revision-changed');
  assert.equal(editedMidLoad.message, 'File open cancelled because the current show changed while loading.');

  // 4. Desktop preconfirmed open skips duplicate renderer dialog at arrival, yet still invalidates if edited during load.
  let desktopPrompted = false;
  const desktopOpen = beginDocumentReplacement({
    kind: 'desktop-open',
    label: 'tour.sfshow',
    preconfirmed: true,
    snapshot: makeSnap({ fileDirty: true, dirtyRevision: 7 }),
    allocateRequest: () => ++reqSeq,
    confirm: () => {
      desktopPrompted = true;
      return false;
    },
  });
  assert.equal(desktopOpen.ok, true);
  assert.equal(desktopPrompted, false);
  const desktopEdited = revalidateDocumentReplacement(
    desktopOpen.consent,
    makeSnap({ fileDirty: true, dirtyRevision: 8 }),
    desktopOpen.consent.request,
  );
  assert.equal(desktopEdited.ok, false);
  assert.equal(desktopEdited.reason, 'revision-changed');

  // 5. Recording or Stage Designer blocks replacement at initiation and revalidation.
  const whileRecording = beginDocumentReplacement({
    kind: 'new-show',
    snapshot: makeSnap({ recordingActive: true }),
    allocateRequest: () => ++reqSeq,
    confirm: () => true,
  });
  assert.equal(whileRecording.ok, false);
  assert.equal(whileRecording.reason, 'recording-active');
  assert.equal(whileRecording.message, 'Stop recording before starting a new show.');

  // 6. Two-step modal (commitMvr / finishLooseRelink) re-prompts only if revision advanced while modal was open.
  let modalPrompts = 0;
  const modalUnchanged = reconfirmTwoStepReplacement(
    accepted.consent,
    makeSnap({ fileDirty: true, dirtyRevision: 4 }),
    12,
    () => {
      modalPrompts += 1;
      return true;
    },
  );
  assert.equal(modalUnchanged.ok, true);
  assert.equal(modalPrompts, 0);

  const modalDeclined = reconfirmTwoStepReplacement(
    accepted.consent,
    makeSnap({ fileDirty: true, dirtyRevision: 6 }),
    12,
    () => {
      modalPrompts += 1;
      return false;
    },
  );
  assert.equal(modalDeclined.ok, false);
  assert.equal(modalDeclined.reason, 'declined');
  assert.equal(modalPrompts, 1);

  assert.equal(formatReplacementDiscardPrompt('restore-session'), 'Discard current unsaved changes and restore the recovered session?');
  assert.equal(formatReplacementDiscardPrompt('restore-take'), 'Discard current unsaved changes and restore the recovered take?');
});

test('Finding 2: Web File System Access capability gate distinguishes desktop, WebDriver native picker, mocked picker, cancel, and no-gesture fallback', async () => {
  assert.equal(stageArchiveSuggestedName('Signal Tower // Rig!', 'sfshow'), 'signal-tower-rig.sfshow');
  assert.equal(stageArchiveSuggestedName('Main Arena', 'bundle'), 'main-arena.stageforge.zip');
  assert.equal(stageArchiveSuggestedName('Main Arena', 'show'), 'main-arena.stageforge.show.json');
  assert.equal(stageArchiveSuggestedName('Main Arena', 'loose-show'), 'main-arena.stageforge.loose.json');

  // Electron uses native bridge rather than web picker.
  assert.equal(
    canAcknowledgeWebFilePicker({
      stageforgeDesktop: {},
      showSaveFilePicker: async () => ({ createWritable: async () => ({ write: async () => {}, close: async () => {} }) }),
    }),
    false,
  );

  // WebDriver + `[native code]` falls back to `<a download>` so automated Playwright runs never hang on OS dialogs.
  const fakeNativePicker = Object.assign(async () => {
    throw new Error('should not call');
  }, { toString: () => 'function showSaveFilePicker() { [native code] }' });
  // Function.prototype.toString.call(fakeNativePicker) prints JS source unless bound (`bind` produces `[native code]`).
  const boundNativeLike = (() => {}).bind(null);
  assert.match(Function.prototype.toString.call(boundNativeLike), /\[native code\]/);
  assert.equal(
    canAcknowledgeWebFilePicker({
      navigator: { webdriver: true },
      showSaveFilePicker: boundNativeLike,
    }),
    false,
  );

  // Real user browser (`webdriver: false`) with `[native code]` picker IS enabled!
  assert.equal(
    canAcknowledgeWebFilePicker({
      navigator: { webdriver: false },
      showSaveFilePicker: boundNativeLike,
    }),
    true,
  );

  // Mocked JS picker under `webdriver: true` IS enabled so E2E tests can test acknowledged writes!
  let receivedOpts = null;
  const mockHandle = {
    name: 'saved.sfshow',
    createWritable: async () => ({ write: async () => {}, close: async () => {} }),
  };
  const picked = await openWebSavePicker(
    {
      navigator: { webdriver: true },
      showSaveFilePicker: async (opts) => {
        receivedOpts = opts;
        return mockHandle;
      },
    },
    'My Tour',
    'sfshow',
  );
  assert.equal(picked.mode, 'picked');
  assert.equal(receivedOpts.suggestedName, 'my-tour.sfshow');

  // User cancelling the OS dialog (`AbortError`) returns `{ mode: 'cancelled' }`.
  const cancelled = await openWebSavePicker(
    {
      navigator: { webdriver: false },
      showSaveFilePicker: async () => {
        const err = new Error('User aborted');
        err.name = 'AbortError';
        throw err;
      },
    },
    'My Tour',
    'show',
  );
  assert.equal(cancelled.mode, 'cancelled');

  // Non-gesture call (`SecurityError` / `NotAllowedError`) falls back cleanly to `<a download>`.
  const noGesture = await openWebSavePicker(
    {
      navigator: { webdriver: false },
      showSaveFilePicker: async () => {
        const err = new Error('Must be handling a user gesture');
        err.name = 'SecurityError';
        throw err;
      },
    },
    'My Tour',
    'show',
  );
  assert.equal(noGesture.mode, 'fallback-download');
});

test('Finding 3: SessionRecoveryStore prevents two live tabs from deleting or overwriting each other’s current or previous slots', async () => {
  const backend = createMemorySessionBackend();
  const storeA = createSessionRecoveryStore(backend);
  const storeB = createSessionRecoveryStore(backend);

  const releaseA = acquireRecoveryTabLease('tab-A');
  const releaseB = acquireRecoveryTabLease('tab-B');
  try {
    // Tab A writes rev 1 (previous) and rev 2 (current).
    const a1 = await storeA.save({
      documentId: 'doc-A',
      ownerTabId: 'tab-A',
      expectedRevision: 0,
      nextRevision: 1,
      rigName: 'Show A',
      cueCount: 2,
      showJson: '{"a":1}',
    });
    const a2 = await storeA.save({
      documentId: 'doc-A',
      ownerTabId: 'tab-A',
      expectedRevision: 1,
      nextRevision: 2,
      rigName: 'Show A',
      cueCount: 3,
      showJson: '{"a":2}',
    });
    assert.equal(a1.ok && a2.ok, true);

    // Tab B saving its own show to disk (`clearOwned`) MUST NOT touch Tab A's `current` or `previous`.
    const clearB = await storeB.clearOwned({
      ownerTabId: 'tab-B',
      documentId: 'doc-B',
      maxRevision: 99,
    });
    assert.equal(clearB.cleared, false);
    let pair = await storeA.load();
    assert.equal(pair.current?.revision, 2);
    assert.equal(pair.previous?.revision, 1);

    // Tab B clicking Dismiss on Tab A's banner while Tab A is alive MUST NOT delete Tab A's slots.
    const dismissWhileLive = await storeB.clearPresented({
      requesterTabId: 'tab-B',
      envelope: a2.envelope,
    });
    assert.equal(dismissWhileLive.cleared, false);
    assert.equal(dismissWhileLive.liveOwner, true);
    pair = await storeA.load();
    assert.equal(pair.current?.revision, 2);
    assert.equal(pair.previous?.revision, 1);

    // Even if Tab B restored Tab A's checkpoint (same documentId `doc-A`, `adopted: a2.envelope`),
    // while Tab A is still open Tab B cannot overwrite or clear Tab A's slots without explicit forceOverwrite!
    const adoptedConflict = await storeB.save({
      documentId: 'doc-A',
      ownerTabId: 'tab-B',
      adopted: a2.envelope,
      expectedRevision: 2,
      nextRevision: 3,
      rigName: 'Show A',
      cueCount: 4,
      showJson: '{"a":3}',
    });
    assert.equal(adoptedConflict.ok, false);
    assert.equal(adoptedConflict.reason, 'conflict');

    const adoptedClearBlocked = await storeB.clearOwned({
      ownerTabId: 'tab-B',
      documentId: 'doc-A',
      maxRevision: 10,
      adopted: a2.envelope,
    });
    assert.equal(adoptedClearBlocked.cleared, false);
    assert.equal(adoptedClearBlocked.liveOwner, true);

    // If Tab B explicitly clicks `Overwrite checkpoint` once (`current = B1`, `previous = A2`),
    // Tab B's subsequent normal save (`B2`) preserves live Tab A's `A2` in `previous`!
    const forcedB1 = await storeB.save({
      documentId: 'doc-B',
      ownerTabId: 'tab-B',
      expectedRevision: 0,
      nextRevision: 1,
      rigName: 'Show B',
      cueCount: 1,
      showJson: '{"b":1}',
      forceOverwrite: true,
    });
    assert.equal(forcedB1.ok, true);
    const normalB2 = await storeB.save({
      documentId: 'doc-B',
      ownerTabId: 'tab-B',
      expectedRevision: 1,
      nextRevision: 2,
      rigName: 'Show B',
      cueCount: 2,
      showJson: '{"b":2}',
    });
    assert.equal(normalB2.ok, true);
    pair = await storeB.load();
    assert.equal(pair.current?.documentId, 'doc-B');
    assert.equal(pair.current?.revision, 2);
    assert.equal(pair.previous?.documentId, 'doc-A');
    assert.equal(pair.previous?.revision, 2);

    // Now Tab B saves `doc-B` to disk: `clearOwned` removes ONLY `doc-B` and promotes Tab A's `A2` back to `current`!
    const clearedB = await storeB.clearOwned({
      ownerTabId: 'tab-B',
      documentId: 'doc-B',
      maxRevision: 2,
    });
    assert.equal(clearedB.cleared, true);
    pair = await storeA.load();
    assert.equal(pair.current?.documentId, 'doc-A');
    assert.equal(pair.current?.revision, 2);
    assert.equal(pair.previous, null);

    // Tab A writes `rev 3` (`current = A3, previous = A2`), then Tab A crashes/closes (`releaseA()`).
    const a3 = await storeA.save({
      documentId: 'doc-A',
      ownerTabId: 'tab-A',
      expectedRevision: 2,
      nextRevision: 3,
      rigName: 'Show A',
      cueCount: 5,
      showJson: '{"a":3}',
    });
    assert.equal(a3.ok, true);
    releaseA();

    // Tab B (after Tab A is dead) dismisses `A3`: both `A3` and dead Tab A's older `A2` are cleared so `A2` is not re-offered!
    const dismissAfterCrash = await storeB.clearPresented({
      requesterTabId: 'tab-B',
      envelope: a3.envelope,
    });
    assert.equal(dismissAfterCrash.cleared, true);
    pair = await storeB.load();
    assert.equal(pair.current, null);
    assert.equal(pair.previous, null);
  } finally {
    releaseA();
    releaseB();
  }
});

test('Finding 3: TakeRecoveryStore enforces live-tab ownership, MediaPool staging pin cleanup, and slot promotion', async () => {
  let now = 20_000;
  const backend = createMemoryTakeRecoveryBackend();
  const pool = new MediaPool(createMemoryMediaPoolBackend(), 10 * 1024 * 1024, () => now);
  const storeA = new TakeRecoveryStore(backend, pool, () => now);
  const storeB = new TakeRecoveryStore(backend, pool, () => now);

  const releaseA = acquireRecoveryTabLease('tab-A');
  const releaseB = acquireRecoveryTabLease('tab-B');
  try {
    const fileA1 = new File([new Uint8Array([10, 11, 12])], 'take-a1.mp3', { type: 'audio/mpeg' });
    const fileA2 = new File([new Uint8Array([20, 21, 22])], 'take-a2.mp3', { type: 'audio/mpeg' });
    const fileB1 = new File([new Uint8Array([30, 31, 32])], 'take-b1.mp3', { type: 'audio/mpeg' });

    const a1 = await storeA.save({
      showJson: '{"version":22,"take":"a1"}',
      isDraft: false,
      mediaFiles: [{ kind: 'file', file: fileA1 }],
      ownerTabId: 'tab-A',
      documentId: 'doc-A',
      revision: 1,
    });
    now += 100;
    const a2 = await storeA.save({
      showJson: '{"version":22,"take":"a2"}',
      isDraft: true,
      mediaFiles: [{ kind: 'file', file: fileA2 }],
      ownerTabId: 'tab-A',
      documentId: 'doc-A',
      revision: 2,
    });
    assert.equal(a1.ok && a2.ok, true);

    // Tab B recording a take conflicts against live Tab A and leaks ZERO staging pins in MediaPool!
    now += 100;
    const conflictB = await storeB.save({
      showJson: '{"version":22,"take":"b1"}',
      isDraft: false,
      mediaFiles: [{ kind: 'file', file: fileB1 }],
      ownerTabId: 'tab-B',
      documentId: 'doc-B',
      revision: 1,
    });
    assert.equal(conflictB.ok, false);
    assert.equal(conflictB.reason, 'conflict');

    const metasAfterConflict = await pool.listMeta();
    const b1Meta = metasAfterConflict.find((m) => m.name === 'take-b1.mp3');
    assert.deepEqual(b1Meta?.pins ?? [], [], 'Aborted conflicting take save must release all staging pins');
    const a2Meta = metasAfterConflict.find((m) => m.name === 'take-a2.mp3');
    const a1Meta = metasAfterConflict.find((m) => m.name === 'take-a1.mp3');
    assert.deepEqual(a2Meta?.pins, ['recovery:current']);
    assert.deepEqual(a1Meta?.pins, ['recovery:previous']);

    // Tab B cancelling a recording (`discardDraft`), saving (`clearOwned`), or dismissing (`clearPresented`)
    // MUST NOT delete live Tab A's draft (`current`) or committed (`previous`) take!
    await storeB.discardDraft({ ownerTabId: 'tab-B', documentId: 'doc-B' });
    const clearOwnedB = await storeB.clearOwned({ ownerTabId: 'tab-B', documentId: 'doc-B', maxRevision: 99 });
    const clearPresentedB = await storeB.clearPresented({
      requesterTabId: 'tab-B',
      envelope: {
        ownerTabId: a2.envelope.ownerTabId,
        documentId: a2.envelope.documentId,
        revision: a2.envelope.revision,
        showSha256: a2.envelope.showSha256,
        savedAt: a2.envelope.savedAt,
      },
    });
    assert.equal(clearOwnedB.cleared, false);
    assert.equal(clearPresentedB.cleared, false);
    assert.equal(clearPresentedB.liveOwner, true);
    assert.equal((await storeA.read('current'))?.showSha256, a2.envelope.showSha256);
    assert.equal((await storeA.read('previous'))?.showSha256, a1.envelope.showSha256);

    // Tab A cancelling its OWN draft promotes `a1` back to `current` and updates MediaPool pins!
    await storeA.discardDraft({ ownerTabId: 'tab-A', documentId: 'doc-A' });
    assert.equal((await storeA.read('current'))?.showSha256, a1.envelope.showSha256);
    assert.equal(await storeA.read('previous'), null);
    const metasAfterDiscardA = await pool.listMeta();
    assert.deepEqual(metasAfterDiscardA.find((m) => m.name === 'take-a1.mp3')?.pins, ['recovery:current']);
    assert.deepEqual(metasAfterDiscardA.find((m) => m.name === 'take-a2.mp3')?.pins, []);

    // Tab A closes (`releaseA()`), Tab B restores `a1` and confirms disk save (`clearOwned` with `adopted`): clears `a1` and unpins!
    releaseA();
    const clearAdopted = await storeB.clearOwned({
      ownerTabId: 'tab-B',
      documentId: 'doc-B',
      maxRevision: 1,
      adopted: {
        ownerTabId: a1.envelope.ownerTabId,
        documentId: a1.envelope.documentId,
        revision: a1.envelope.revision,
        showSha256: a1.envelope.showSha256,
        savedAt: a1.envelope.savedAt,
      },
    });
    assert.equal(clearAdopted.cleared, true);
    assert.equal(await storeB.readLatest(), null);
    const metasFinal = await pool.listMeta();
    assert.deepEqual(metasFinal.find((m) => m.name === 'take-a1.mp3')?.pins, []);
  } finally {
    releaseA();
    releaseB();
  }
});

test('Sonnet QA M2: desktop preload sanitizeOpenMeta forwards discardConfirmed only when strictly true', async () => {
  const { readFile } = await import('node:fs/promises');
  const vm = await import('node:vm');
  const preloadSrc = await readFile(new URL('../desktop/preload.cjs', import.meta.url), 'utf8');
  const ipcHandlers = new Map();
  let exposedApi = null;
  const fakeRequire = (spec) => {
    if (spec === 'electron') {
      return {
        contextBridge: {
          exposeInMainWorld: (_name, api) => {
            exposedApi = api;
          },
        },
        ipcRenderer: {
          on: (channel, handler) => ipcHandlers.set(channel, handler),
          invoke: async () => ({}),
          send: () => {},
        },
      };
    }
    throw new Error(`Unexpected require(${spec})`);
  };
  const fn = vm.runInNewContext(`(function (require) {\n${preloadSrc}\n})`, {
    Buffer,
    Uint8Array,
    ArrayBuffer,
    console,
    location: { pathname: '/index.html' },
    process: { platform: 'win32' },
  });
  fn(fakeRequire);
  const fire = ipcHandlers.get('stageforge:rig-command');
  assert.equal(typeof fire, 'function');
  const received = [];
  exposedApi.onRigCommand((...args) => received.push(args));

  // 1. Clean window open (`discardConfirmed` omitted / false / spoofed string): `discardConfirmed` is NOT set on sanitized meta!
  fire({}, 'open', '{"format":"stageforge-show"}', {
    openToken: 'tok-clean',
    displayName: 'clean.stageforge.show.json',
    kind: 'show',
    canDirectSave: true,
    saveFormat: 'show',
    documentRevision: 0,
    discardConfirmed: 'spoofed',
  });
  assert.equal(received.length, 1);
  assert.equal(received[0][2].discardConfirmed, undefined);

  // 2. Dirty window open where main actually prompted & confirmed (`discardConfirmed: true`): forwarded strictly as `true`!
  fire({}, 'open', '{"format":"stageforge-show"}', {
    openToken: 'tok-dirty',
    displayName: 'confirmed.stageforge.show.json',
    kind: 'show',
    canDirectSave: true,
    saveFormat: 'show',
    documentRevision: 42,
    discardConfirmed: true,
  });
  assert.equal(received.length, 2);
  assert.equal(received[1][2].discardConfirmed, true);
  assert.equal(received[1][2].documentRevision, 42);
});
