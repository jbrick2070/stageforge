import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const nativeV3File = fileURLToPath(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url));

async function openFiles(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show files' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function storeNextCue(page) {
  const cuesTab = page.getByRole('button', { name: 'Show cues', exact: true });
  if ((await cuesTab.getAttribute('aria-selected')) !== 'true') {
    await cuesTab.click();
  }
  await page.getByRole('button', { name: /Store cue/i }).click();
  await page.getByTestId('store-next-cue-btn').click();
}

async function readSessionDb(page) {
  return await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = window.indexedDB.open('stageforge-session-recovery-v1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        if (!db.objectStoreNames.contains('snapshots')) {
          resolve({ current: null, previous: null });
          return;
        }
        const tx = db.transaction('snapshots', 'readonly');
        const store = tx.objectStore('snapshots');
        const curReq = store.get('current');
        const prevReq = store.get('previous');
        tx.oncomplete = () => resolve({ current: curReq.result ?? null, previous: prevReq.result ?? null });
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  });
}

async function readTakeDb(page) {
  return await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = window.indexedDB.open('stageforge-take-recovery');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        if (!db.objectStoreNames.contains('recovery')) {
          resolve({ current: null, previous: null });
          return;
        }
        const tx = db.transaction('recovery', 'readonly');
        const store = tx.objectStore('recovery');
        const curReq = store.get('current');
        const prevReq = store.get('previous');
        tx.oncomplete = () => resolve({ current: curReq.result ?? null, previous: prevReq.result ?? null });
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  });
}

test('Finding 1: cancelled replacements preserve dirty state, D2 Undo history, and checkpoint; mid-load edit invalidates consent @safety', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?probe&no-sw');
  const baseCues = await page.locator('.cue-list-row').count();

  await storeNextCue(page);
  await expect(page.locator('.cue-list-row')).toHaveCount(baseCues + 1);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await expect(page.locator('main')).toHaveAttribute('data-session-recovery', 'saved', { timeout: 5000 });
  const undoBtn = page.getByRole('button', { name: 'Undo document edit' });
  await expect(undoBtn).toBeEnabled();

  // 1. Decline Example open, File input open, and Lagoon generator open inside Show files: modal stays open & work survives!
  const files = await openFiles(page);
  const prompts = [];

  page.once('dialog', (d) => { prompts.push(d.message()); void d.dismiss(); });
  await files.getByRole('button', { name: 'Open Amber Walk-on example', exact: true }).click();
  await expect(files).toBeVisible();

  page.once('dialog', (d) => { prompts.push(d.message()); void d.dismiss(); });
  await files.getByLabel('Open show file').setInputFiles(nativeV3File);
  await expect(files).toBeVisible();

  page.once('dialog', (d) => { prompts.push(d.message()); void d.dismiss(); });
  await files.getByTestId('show-files-open-blank-lagoon').click();
  await expect(files).toBeVisible();

  expect(prompts).toEqual([
    'Open "Amber Walk-on" and discard unsaved changes?',
    'Open "native-authoring-v3.stageforge.show.json" and discard unsaved changes?',
    'Open "Blank Lagoon Canvas" and discard unsaved changes?',
  ]);

  await files.getByRole('button', { name: 'Close Show files' }).click();
  await expect(files).toBeHidden();

  // 2. Decline window drag-and-drop open: work, dirty state, Undo, and checkpoint remain intact!
  page.once('dialog', (d) => { prompts.push(d.message()); void d.dismiss(); });
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['{"format":"stageforge-show","version":1}'], 'dropped.stageforge.show.json', { type: 'application/json' }));
    window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  expect(prompts.at(-1)).toBe('Open "dropped.stageforge.show.json" and discard unsaved changes?');
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await expect(undoBtn).toBeEnabled();
  await expect(page.locator('.cue-list-row')).toHaveCount(baseCues + 1);
  expect((await readSessionDb(page)).current?.cueCount).toBe(baseCues + 1);

  // 3. Accept discard consent at rev N, then edit Beat sync while example JSON is still loading -> old consent is invalidated!
  let holdExample = true;
  const exampleHit = Promise.withResolvers();
  const releaseExample = Promise.withResolvers();
  await page.route('**/examples/amber-walk-on.stageforge.show.json', async (route) => {
    if (holdExample) {
      exampleHit.resolve();
      await releaseExample.promise;
    }
    await route.continue();
  });

  const files2 = await openFiles(page);
  page.once('dialog', (d) => void d.accept());
  await files2.getByRole('button', { name: 'Open Amber Walk-on example', exact: true }).click();
  await exampleHit.promise;
  await files2.getByRole('button', { name: 'Close Show files' }).click();
  await expect(files2).toBeHidden();

  // Edit Beat sync while openExample is still awaiting the example payload!
  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  const beatSyncBtn = page.getByRole('button', { name: /Beat sync/i }).first();
  const pressedBefore = await beatSyncBtn.getAttribute('aria-pressed');
  await beatSyncBtn.click();
  await expect(beatSyncBtn).toHaveAttribute('aria-pressed', pressedBefore === 'true' ? 'false' : 'true');

  holdExample = false;
  releaseExample.resolve();
  await expect(page.getByTestId('toast-queue')).toContainText('File open cancelled because the current show changed while loading.');
  expect(await page.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Signal Tower Broadcast Rig');
  await expect(page.locator('.cue-list-row')).toHaveCount(baseCues + 1);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('Finding 2: unacknowledged browser downloads and cancelled/mid-write-edited File System Access saves retain dirty state and recovery, while acknowledged writes clear only matching recovery @safety', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?probe&no-sw');
  await storeNextCue(page);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await expect(page.locator('main')).toHaveAttribute('data-session-recovery', 'saved', { timeout: 5000 });
  const undoBtn = page.getByRole('button', { name: 'Undo document edit' });
  await expect(undoBtn).toBeEnabled();

  // 1. Ordinary `<a download>` (`Save show JSON`) emits download but NEVER clears `data-file-dirty`, Undo, or IndexedDB checkpoint!
  let files = await openFiles(page);
  const dlPromise = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show JSON', exact: true }).click();
  const dl = await dlPromise;
  expect(dl.suggestedFilename()).toMatch(/\.stageforge\.show\.json$/);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await expect(undoBtn).toBeEnabled();
  expect((await readSessionDb(page)).current).not.toBeNull();

  // 2. Mocked `showSaveFilePicker` cancelled (`AbortError`) retains dirty state, Undo, and checkpoint.
  await page.evaluate(() => {
    window.__pickerWrites = [];
    window.__pickerCancelCalls = 0;
    window.showSaveFilePicker = async () => {
      window.__pickerCancelCalls += 1;
      const err = new Error('User cancelled');
      err.name = 'AbortError';
      throw err;
    };
  });
  await files.getByRole('button', { name: 'Save show JSON', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__pickerCancelCalls)).toBe(1);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await expect(undoBtn).toBeEnabled();
  expect((await readSessionDb(page)).current).not.toBeNull();

  // 3. Slow `showSaveFilePicker` stream edited mid-write invalidates save completion and retains dirty state!
  await page.evaluate(() => {
    window.showSaveFilePicker = async () => ({
      name: 'slow-save.stageforge.show.json',
      createWritable: async () => ({
        write: async (chunk) => { window.__pickerWrites.push(String(chunk)); },
        close: () => new Promise((resolve) => { window.__finishSlowPickerClose = resolve; }),
      }),
    });
  });
  await files.getByRole('button', { name: 'Save show JSON', exact: true }).click();
  await expect.poll(() => page.evaluate(() => typeof window.__finishSlowPickerClose)).toBe('function');
  await files.getByRole('button', { name: 'Close Show files' }).click();
  await expect(files).toBeHidden();

  // Edit Beat sync while `writable.close()` is still pending!
  await page.getByRole('button', { name: /Beat sync/i }).first().click();
  await page.evaluate(() => window.__finishSlowPickerClose());
  await expect(page.getByTestId('toast-queue')).toContainText('The active show changed while saving; save again.');
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');

  // 4. Completed `showSaveFilePicker` commit without concurrent edits clears `data-file-dirty` and matching checkpoint!
  await expect(page.locator('main')).toHaveAttribute('data-session-recovery', 'saved', { timeout: 5000 });
  await page.evaluate(() => {
    window.__committedShowText = null;
    window.showSaveFilePicker = async () => ({
      name: 'confirmed.stageforge.show.json',
      createWritable: async () => {
        let buf = '';
        return {
          write: async (chunk) => { buf += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk); },
          close: async () => { window.__committedShowText = buf; },
        };
      },
    });
  });
  files = await openFiles(page);
  await files.getByRole('button', { name: 'Save show JSON', exact: true }).click();
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false');
  await expect(undoBtn).toBeEnabled(); // Undo history remains available after save!
  const committedJson = await page.evaluate(() => JSON.parse(window.__committedShowText));
  expect(committedJson.format).toBe('stageforge-show');
  await expect.poll(async () => (await readSessionDb(page)).current).toBeNull();

  // 5. Sonnet QA H1 regression: edit cue, then start an acknowledged save BEFORE the 750ms autosave timer fires
  //    and keep the picker open past 900ms so autosave writes `rev N+1` while the picker is open -> completing
  //    that save (with zero newer edits) MUST still clear `rev N+1` so reload offers zero phantom recovery banners!
  await files.getByRole('button', { name: 'Close Show files' }).click();
  await expect(files).toBeHidden();
  await page.evaluate(() => {
    window.showSaveFilePicker = async () => {
      await new Promise((r) => setTimeout(r, 950));
      return {
        name: 'autosave-race.stageforge.show.json',
        createWritable: async () => ({ write: async () => {}, close: async () => {} }),
      };
    };
  });
  await storeNextCue(page);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  files = await openFiles(page);
  await files.getByRole('button', { name: 'Save show JSON', exact: true }).click();
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false', { timeout: 10_000 });
  const postRaceDb = await readSessionDb(page);
  expect(postRaceDb.current).toBeNull();
  expect(postRaceDb.previous).toBeNull();
});

test('Finding 3: two live tabs cannot delete or overwrite each other’s current or previous session and take recovery slots @safety', async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext();
  try {
    const tabA = await context.newPage();
    await tabA.goto('/?probe&no-sw');
    const baseCuesA = await tabA.locator('.cue-list-row').count();

    // Populate BOTH `current` and `previous` in takeRecovery on Tab A (committed take + 1s debounce + second committed take).
    await tabA.getByRole('button', { name: 'Show cues', exact: true }).click();
    await tabA.getByRole('button', { name: /^Record (?:new )?take$/ }).click();
    await tabA.waitForTimeout(450);
    await tabA.getByRole('button', { name: 'Stop recording', exact: true }).click();
    await expect(tabA.getByRole('button', { name: 'Replay take', exact: true })).toBeEnabled();
    await expect.poll(async () => (await readTakeDb(tabA)).current?.isDraft, { timeout: 5000 }).toBe(false);

    await tabA.getByRole('button', { name: /^Record (?:new )?take$/ }).click();
    await tabA.waitForTimeout(650);
    await tabA.getByRole('button', { name: 'Stop recording', exact: true }).click();
    await expect.poll(async () => (await readTakeDb(tabA)).previous !== null, { timeout: 5000 }).toBe(true);

    // Populate BOTH `current` and `previous` in sessionRecovery on Tab A (two distinct checkpointed cue edits).
    await storeNextCue(tabA);
    await expect(tabA.locator('main')).toHaveAttribute('data-session-recovery', 'saved', { timeout: 5000 });
    await storeNextCue(tabA);
    await expect.poll(async () => (await readSessionDb(tabA)).current?.cueCount, { timeout: 5000 }).toBe(baseCuesA + 2);

    const beforeSessionA = await readSessionDb(tabA);
    const beforeTakeA = await readTakeDb(tabA);
    expect(beforeSessionA.current?.cueCount).toBe(baseCuesA + 2);
    expect(beforeSessionA.previous?.cueCount).toBe(baseCuesA + 1);
    expect(beforeTakeA.current).not.toBeNull();
    expect(beforeTakeA.previous).not.toBeNull();

    // Pause Tab A's 3D render frames so software/GPU contexts don't contend across two live tabs while Tab A stays open & holds its Web Lock!
    await tabA.evaluate(() => window.stageforgeProbe?.setPreviewFramesPaused?.(true));

    // Open Tab B in the SAME BrowserContext while Tab A stays open!
    const tabB = await context.newPage();
    await tabB.goto('/?probe&no-sw');
    const sessionBannerB = tabB.getByTestId('session-recovery-banner');
    const takeBannerB = tabB.getByTestId('take-recovery-banner');
    await expect(sessionBannerB).toBeVisible({ timeout: 20_000 });
    await expect(takeBannerB).toBeVisible({ timeout: 20_000 });

    // 1. Tab B clicks Dismiss on BOTH banners -> hides locally in Tab B, deletes NOTHING of live Tab A!
    await sessionBannerB.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await takeBannerB.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(sessionBannerB).toHaveCount(0);
    await expect(takeBannerB).toHaveCount(0);

    // 2. Tab B edits its own show -> hits conflict (cannot overwrite Tab A), then performs an acknowledged disk save,
    //    AND opens Amber Walk-on example (`installShowDocument`) AND starts a New Show!
    await storeNextCue(tabB);
    await expect(tabB.locator('main')).toHaveAttribute('data-session-recovery', 'conflict', { timeout: 5000 });

    await tabB.evaluate(() => {
      window.showSaveFilePicker = async () => ({
        name: 'tab-b.stageforge.show.json',
        createWritable: async () => ({ write: async () => {}, close: async () => {} }),
      });
    });
    const filesB = await openFiles(tabB);
    await filesB.getByRole('button', { name: 'Save show JSON', exact: true }).click();
    await expect(tabB.locator('main')).toHaveAttribute('data-file-dirty', 'false');
    await filesB.getByRole('button', { name: 'Open Amber Walk-on example', exact: true }).click();
    await expect(filesB).toBeHidden();

    // Verify EVERY single slot (`current` and `previous`) of Tab A survived in BOTH IndexedDB stores!
    const afterSessionA = await readSessionDb(tabA);
    const afterTakeA = await readTakeDb(tabA);
    expect(afterSessionA.current?.contentHash).toBe(beforeSessionA.current?.contentHash);
    expect(afterSessionA.previous?.contentHash).toBe(beforeSessionA.previous?.contentHash);
    expect(afterTakeA.current?.showSha256).toBe(beforeTakeA.current?.showSha256);
    expect(afterTakeA.previous?.showSha256).toBe(beforeTakeA.previous?.showSha256);

    // Close both tabs and open Tab C -> Tab A's session & take checkpoints are offered and restore cleanly!
    await tabB.close();
    await tabA.close();
    const tabC = await context.newPage();
    await tabC.goto('/?probe&no-sw');
    await expect(tabC.getByTestId('session-recovery-banner')).toBeVisible({ timeout: 10_000 });
    await expect(tabC.getByTestId('take-recovery-banner')).toBeVisible({ timeout: 10_000 });
    await tabC.getByTestId('session-recovery-banner').getByRole('button', { name: 'Restore session' }).click();
    await expect(tabC.locator('.cue-list-row')).toHaveCount(baseCuesA + 2);
  } finally {
    await context.close();
  }
});

test('Finding 7 & qa-82 R1: BPM, volume, and Beat sync mark dirty and recover across reload; slow Open in viewer cancels on edit or Stage Designer draft @safety', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?probe&no-sw');
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false');

  // 1. Persisted desk controls: BPM, Master volume, and Beat sync each mark dirty and checkpoint to IndexedDB.
  const audioBtn = page.getByRole('button', { name: 'Audio settings' });
  if ((await audioBtn.getAttribute('aria-expanded')) !== 'true') {
    await audioBtn.click();
  }
  const audioRegion = page.getByRole('region', { name: 'Audio settings' });
  const incTempoBtn = audioRegion.getByRole('button', { name: 'Increase tempo', exact: true });
  for (let i = 0; i < 4; i += 1) {
    await incTempoBtn.click();
  }
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().bpm)).toBe(136);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');

  const volSlider = audioRegion.getByRole('slider', { name: 'Audio volume', exact: true });
  await volSlider.fill('0.36');
  await volSlider.dispatchEvent('change');

  const audioBeatSyncBtn = audioRegion.getByRole('button', { name: /Beat sync/i });
  const initialPressed = await audioBeatSyncBtn.getAttribute('aria-pressed');
  const expectedPressed = initialPressed === 'true' ? 'false' : 'true';
  await audioBeatSyncBtn.click();
  await expect(audioBeatSyncBtn).toHaveAttribute('aria-pressed', expectedPressed);

  await expect(page.locator('main')).toHaveAttribute('data-session-recovery', 'saved', { timeout: 5000 });

  // Reload and restore session -> verify BPM = 136, volume = 0.36, and Beat sync survived!
  await page.reload();
  const banner = page.getByTestId('session-recovery-banner');
  await expect(banner).toBeVisible({ timeout: 10_000 });
  await banner.getByRole('button', { name: 'Restore session' }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().bpm)).toBe(136);
  const audioBtnAfter = page.getByRole('button', { name: 'Audio settings' });
  if ((await audioBtnAfter.getAttribute('aria-expanded')) !== 'true') {
    await audioBtnAfter.click();
  }
  const audioRegionAfter = page.getByRole('region', { name: 'Audio settings' });
  await expect(audioRegionAfter.getByRole('slider', { name: 'Audio volume', exact: true })).toHaveValue('0.36');
  await expect(audioRegionAfter.getByRole('button', { name: /Beat sync/i })).toHaveAttribute('aria-pressed', expectedPressed);
  await audioBtnAfter.click();
  const restoredCkpt = await readSessionDb(page);
  expect(JSON.parse(restoredCkpt.current.showJson).controls.volume).toBeCloseTo(0.36, 2);

  // 2. qa-82 R1: Slow "Open in viewer…" cancelled when user closes Show files and edits desk OR opens Stage Designer!
  await page.evaluate(() => {
    const origText = File.prototype.text;
    window.__holdViewerRead = true;
    File.prototype.text = async function () {
      if (window.__holdViewerRead && this.name.includes('native-authoring-v3')) {
        await new Promise((resolve) => { window.__releaseViewerRead = resolve; });
      }
      return origText.call(this);
    };
  });

  // 2a. Slow viewer open + desk edit (Beat sync toggle) -> cancels viewer entry!
  let files = await openFiles(page);
  await files.getByLabel('Open show in viewer').setInputFiles(nativeV3File);
  await expect.poll(() => page.evaluate(() => typeof window.__releaseViewerRead)).toBe('function');
  await files.getByRole('button', { name: 'Close Show files' }).click();
  await expect(files).toBeHidden();

  await page.getByRole('button', { name: /Beat sync/i }).first().click();
  await page.evaluate(() => {
    const rel = window.__releaseViewerRead;
    window.__releaseViewerRead = undefined;
    rel();
  });
  await expect(page.getByTestId('toast-queue')).toContainText('Viewer open cancelled because the current show changed while loading.');
  expect(await page.evaluate(() => window.stageforgeProbe.viewerMode())).toBe(false);

  // 2b. Slow viewer open + opening Stage Designer with an unapplied draft -> cancels viewer entry without calling closeDesigner()!
  files = await openFiles(page);
  await files.getByLabel('Open show in viewer').setInputFiles(nativeV3File);
  await expect.poll(() => page.evaluate(() => typeof window.__releaseViewerRead)).toBe('function');
  await files.getByRole('button', { name: 'Close Show files' }).click();
  await expect(files).toBeHidden();

  await page.getByRole('button', { name: 'Design stage' }).click();
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  await expect(designer).toBeVisible();
  const authoredCrowd = designer.getByLabel('Authored crowd');
  await authoredCrowd.check();

  await page.evaluate(() => {
    window.__holdViewerRead = false;
    const rel = window.__releaseViewerRead;
    window.__releaseViewerRead = undefined;
    rel();
  });
  await expect(page.getByTestId('toast-queue')).toContainText('Viewer open cancelled because Stage Designer opened while loading.');
  await expect(designer).toBeVisible();
  await expect(authoredCrowd).toBeChecked();
  expect(await page.evaluate(() => window.stageforgeProbe.viewerMode())).toBe(false);
});

test('Sonnet QA H2 & M1: restored take is protected against unprompted replacement, and APC40 momentary holds do not falsely mark a clean manual show dirty @safety', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?probe&no-sw');

  // 1. H2: Record a take, reload, click Restore take -> show is marked dirty so opening an example prompts before discarding!
  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await page.getByRole('button', { name: /^Record (?:new )?take$/ }).click();
  await page.waitForTimeout(450);
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  await expect.poll(async () => (await readTakeDb(page)).current?.isDraft, { timeout: 5000 }).toBe(false);

  await page.reload();
  const takeBanner = page.getByTestId('take-recovery-banner');
  await expect(takeBanner).toBeVisible({ timeout: 10_000 });
  await takeBanner.getByRole('button', { name: 'Restore take', exact: true }).click();
  await expect(takeBanner).toHaveCount(0);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await expect(page.getByRole('button', { name: 'Replay take', exact: true })).toBeEnabled();

  const files = await openFiles(page);
  let discardPrompt = '';
  page.once('dialog', (d) => { discardPrompt = d.message(); void d.dismiss(); });
  await files.getByRole('button', { name: 'Open Amber Walk-on example', exact: true }).click();
  expect(discardPrompt).toBe('Open "Amber Walk-on" and discard unsaved changes?');
  await expect(files).toBeVisible();
  await files.getByRole('button', { name: 'Close Show files' }).click();
  await expect(page.getByRole('button', { name: 'Replay take', exact: true })).toBeEnabled();
  expect((await readTakeDb(page)).current).not.toBeNull();

  // 2. M1: Open Deep House rehearsal (clean manual show), press & release an APC40 momentary hold (`Fast movement`)
  //    -> show stays clean (`data-file-dirty="false"`), whereas moving a persisted APC40 fader marks dirty!
  const files2 = await openFiles(page);
  page.once('dialog', (d) => void d.accept());
  await files2.getByRole('button', { name: 'Open Deep House rehearsal', exact: true }).click();
  await expect(files2).toBeHidden();
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false');

  const apcDesk = page.getByRole('complementary', { name: /APC40/i });
  const moreControls = apcDesk.getByText('More controls', { exact: true });
  if (await moreControls.isVisible()) {
    await moreControls.click();
  }
  const fastMoveHold = apcDesk.getByRole('button', { name: 'Fast movement', exact: true });
  await fastMoveHold.focus();
  await page.keyboard.down('Space');
  await page.waitForTimeout(120);
  await page.keyboard.up('Space');
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false');

  const wallSlider = apcDesk.getByRole('slider', { name: 'LED wall brightness', exact: true });
  await wallSlider.focus();
  await wallSlider.press('ArrowDown');
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
});

test('Wave A: returning from Pitch Viewer preserves the dirty desk and keeps checkpointing @safety', async ({ page }) => {
  await page.goto('/?probe&no-sw');
  await storeNextCue(page);
  await expect(page.locator('main')).toHaveAttribute('data-session-recovery', 'saved');
  const before = (await readSessionDb(page)).current;
  const files = await openFiles(page);
  await files.getByLabel('Open show in viewer').setInputFiles(nativeV3File);
  const exitViewer = page.getByRole('button', { name: 'Exit viewer', exact: true });
  await expect(exitViewer).toBeVisible();
  await exitViewer.click();
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await storeNextCue(page);
  await expect.poll(async () => (await readSessionDb(page)).current?.cueCount).toBe(before.cueCount + 1);
  const after = (await readSessionDb(page)).current;
  expect(after.ownerTabId).toBe(before.ownerTabId);
  expect(after.documentId).toBe(before.documentId);
  expect(after.revision).toBeGreaterThan(before.revision);
  await expect(page.getByTestId('session-recovery-banner')).toHaveCount(0);
});

test('Wave A: discarding a document clears a checkpoint already waiting to write @safety', async ({ page }) => {
  await page.goto('/?probe&no-sw');
  await storeNextCue(page);
  await expect(page.locator('main')).toHaveAttribute('data-session-recovery', 'saved');
  await page.evaluate(() => new Promise(resolve => {
    void navigator.locks.request('stageforge-session-recovery-v1', () => new Promise(release => {
      window.releaseSessionWriteForTest = release;
      resolve();
    }));
  }));
  try {
    await storeNextCue(page);
    await expect(page.locator('main')).toHaveAttribute('data-session-recovery', 'saving');
    const files = await openFiles(page);
    page.once('dialog', dlg => void dlg.accept());
    await files.getByLabel('Open show file').setInputFiles(nativeV3File);
    await expect(files).toBeHidden();
    await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false');
  } finally {
    await page.evaluate(() => window.releaseSessionWriteForTest());
  }
  await expect.poll(async () => (await readSessionDb(page)).current).toBeNull();
  expect((await readSessionDb(page)).previous).toBeNull();
});

test('QA D1: an older delayed web save cannot overwrite a newer save to the same file @safety', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?probe&no-sw');
  await storeNextCue(page);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await page.evaluate(() => {
    window.commits = [];
    window.opens = 0;
    const handle = {
      name: 'same.stageforge.show.json',
      async isSameEntry(other) { return other === handle; },
      async createWritable() {
        const seq = ++window.opens;
        if (seq === 1) await new Promise((done) => { window.releaseFirst = done; });
        let body;
        return {
          async write(data) { body = typeof data === 'string' ? data : await data.text(); },
          async close() { window.commits.push({ seq, cues: JSON.parse(body).cues.length }); },
          async abort() { window.aborts = (window.aborts ?? 0) + 1; },
        };
      },
    };
    window.showSaveFilePicker = async () => handle;
  });
  const baseCues = await page.locator('.cue-list-row').count();
  let files = await openFiles(page);
  await files.getByRole('button', { name: 'Save show JSON', exact: true }).click();
  await page.waitForFunction(() => !!window.releaseFirst);
  await files.getByRole('button', { name: 'Close Show files' }).click();
  await storeNextCue(page);
  await expect(page.locator('.cue-list-row')).toHaveCount(baseCues + 1);
  files = await openFiles(page);
  await files.getByRole('button', { name: 'Save show JSON', exact: true }).click();
  await page.evaluate(() => window.releaseFirst());
  await page.waitForFunction(() => window.commits.some((entry) => entry.seq === 2));
  const result = await page.evaluate(() => ({ commits: window.commits, dirty: document.querySelector('main').dataset.fileDirty }));
  expect(result.commits.at(-1)).toEqual({ seq: 2, cues: baseCues + 1 });
  expect(result.dirty).toBe('false');
});

test('QA D1: an edit made while a picked-handle save is writing still commits the older bytes and keeps the show dirty @safety', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?probe&no-sw');
  await storeNextCue(page);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await page.evaluate(() => {
    window.commits = [];
    const handle = {
      name: 'editing.stageforge.show.json',
      async isSameEntry(other) { return other === handle; },
      async createWritable() {
        await new Promise((done) => { window.releaseOpen = done; });
        let body;
        return {
          async write(data) { body = typeof data === 'string' ? data : await data.text(); },
          async close() { window.commits.push({ cues: JSON.parse(body).cues.length }); },
          async abort() { window.aborts = (window.aborts ?? 0) + 1; },
        };
      },
    };
    window.showSaveFilePicker = async () => handle;
  });
  const baseCues = await page.locator('.cue-list-row').count();
  const files = await openFiles(page);
  await files.getByRole('button', { name: 'Save show JSON', exact: true }).click();
  await page.waitForFunction(() => !!window.releaseOpen);
  await files.getByRole('button', { name: 'Close Show files' }).click();
  await storeNextCue(page);
  await expect(page.locator('.cue-list-row')).toHaveCount(baseCues + 1);
  await page.evaluate(() => window.releaseOpen());
  await page.waitForFunction(() => window.commits.length === 1);
  const result = await page.evaluate(() => ({ commits: window.commits, aborts: window.aborts ?? 0, dirty: document.querySelector('main').dataset.fileDirty }));
  expect(result.commits).toEqual([{ cues: baseCues }]);
  expect(result.aborts).toBe(0);
  expect(result.dirty).toBe('true');
  await expect(page.getByTestId('toast-queue')).toContainText('newer edits remain unsaved');
});

test('QA D2: opening another show keeps an undismissed recovery offer from a closed tab @safety', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?probe&no-sw');
  await storeNextCue(page);
  await expect(page.locator('main')).toHaveAttribute('data-session-recovery', 'saved');
  const context = page.context();
  const before = (await readSessionDb(page)).current;
  await page.close();
  const next = await context.newPage();
  await next.goto('/?probe&no-sw');
  await expect(next.getByTestId('session-recovery-banner')).toBeVisible();
  const files = await openFiles(next);
  await files.getByLabel('Open show file').setInputFiles(nativeV3File);
  await expect(files).toBeHidden();
  await expect(next.getByTestId('session-recovery-banner')).toBeVisible();
  const afterOpen = (await readSessionDb(next)).current;
  expect(afterOpen?.documentId).toBe(before.documentId);
  expect(afterOpen?.ownerTabId).toBe(before.ownerTabId);
  expect(afterOpen?.showSha256).toBe(before.showSha256);
  await next.reload();
  await expect(next.getByTestId('session-recovery-banner')).toBeVisible();
});

test('QA U1: Pre-flight launcher contains focus, closes on Escape and restores the opener', async ({ page }) => {
  await page.goto('/?probe&no-sw');
  const launcher = page.getByRole('button', { name: /^Pre-flight status:/ });
  await launcher.click();
  const panel = page.getByTestId('preflight-panel');
  await expect(panel).toBeVisible();
  const inside = () => panel.evaluate((el) => el.contains(document.activeElement));
  await expect.poll(inside).toBe(true);
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    expect(await inside()).toBe(true);
  }
  await page.keyboard.press('Shift+Tab');
  expect(await inside()).toBe(true);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect.poll(() => launcher.evaluate((el) => el === document.activeElement)).toBe(true);
});
