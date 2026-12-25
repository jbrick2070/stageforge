import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { showWithSizedTake } from '../support/large-show.mjs';

const examplePath = fileURLToPath(new URL('../../public/examples/amber-walk-on.stageforge.show.json', import.meta.url));
const example = JSON.parse(await readFile(examplePath, 'utf8'));

async function openFiles(page) {
  await page.getByRole('button', { name: 'Show files' }).click();
  return page.getByRole('dialog', { name: 'Show files' });
}

async function saveShow(page, dialog, path, expectedName = 'amber-walk-on.stageforge.show.json') {
  const saving = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save show JSON' }).click();
  const download = await saving;
  expect(download.suggestedFilename()).toBe(expectedName);
  await download.saveAs(path);
  return JSON.parse(await readFile(path, 'utf8'));
}

test('browser reopens a compact boundary show and keeps the desk dirty if the next save exceeds the UTF-8 limit', async ({ page }, info) => {
  const limit = 32 * 1024 * 1024;
  await page.goto('/');
  await (await openFiles(page)).getByLabel('Open show file').setInputFiles(examplePath);
  await expect(page.getByRole('dialog', { name: 'Show files' })).toBeHidden();
  const files = await openFiles(page);
  const normalized = await saveShow(page, files, info.outputPath('normalized.stageforge.show.json'));
  const boundaryPath = info.outputPath('boundary.stageforge.show.json');
  const boundary = showWithSizedTake(normalized, limit - 256);
  await writeFile(boundaryPath, JSON.stringify(boundary));
  await files.getByLabel('Open show file').setInputFiles(boundaryPath);
  await expect(files).toBeHidden();

  await openFiles(page);
  const savedPath = info.outputPath('compacted.stageforge.show.json');
  const compacted = await saveShow(page, files, savedPath);
  const disk = await readFile(savedPath);
  expect(disk.length).toBeGreaterThan(limit - 1024);
  expect(disk.length).toBeLessThanOrEqual(limit);
  expect(disk.includes(10)).toBe(false);
  expect(compacted.timeline.events).toHaveLength(boundary.timeline.events.length);
  await files.getByLabel('Open show file').setInputFiles(savedPath);
  await expect(files).toBeHidden();

  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await page.getByRole('button', { name: /Store cue/i }).click();
  await page.getByTestId('store-next-cue-btn').click();
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await openFiles(page);
  const downloads = [];
  page.on('download', download => downloads.push(download.suggestedFilename()));
  await files.getByRole('button', { name: 'Save show JSON' }).click();
  await expect(files.getByRole('status')).toContainText('exceeds the 32 MiB JSON limit');
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  expect(downloads).toEqual([]);
});

// A real one-minute PCM soundtrack gives the invalid-import check a live media clock.
function rehearsalTrack() {
  const rate = 8000, samples = rate * 60;
  const wav = Buffer.alloc(44 + samples, 128);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate, 28);
  wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34);
  wav.write('data', 36); wav.writeUInt32LE(samples, 40);
  return { name: 'Rehearsal #2.wav', mimeType: 'audio/wav', buffer: wav };
}

test('a web save preserves native stage data and a replacement rig starts without it @safety', async ({ page }, info) => {
  const nativeFile = fileURLToPath(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url));
  const { stage } = JSON.parse(await readFile(nativeFile, 'utf8'));
  await page.goto('/');
  const files = await openFiles(page);
  await files.getByLabel('Open show file').setInputFiles(nativeFile);
  await expect(files).toBeHidden();
  await openFiles(page);
  const saved = await saveShow(page, files, info.outputPath('native.stageforge.show.json'), 'split-rig-rehearsal.stageforge.show.json');
  expect(saved.version).toBe(3);
  expect(saved.stage).toEqual(stage);
  await files.getByRole('button', { name: 'Close Show files' }).click();
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  // Replacing the rig asks before discarding authored walls, hangs and wall cues.
  const prompts = [];
  page.once('dialog', dialog => { prompts.push(dialog.message()); void dialog.dismiss(); });
  await page.getByRole('button', { name: /Small Proscenium Theatre/ }).click();
  await expect.poll(() => prompts.length).toBe(1);
  expect(prompts[0]).toMatch(/discards .*secondary screens.*wall cues.*aimed speaker hangs/);
  page.once('dialog', dialog => void dialog.accept());
  await page.getByRole('button', { name: /Small Proscenium Theatre/ }).click();
  await page.getByRole('button', { name: 'Close Rig Builder' }).click();
  await openFiles(page);
  const download = page.waitForEvent('download');
  await files.getByRole('button', { name: 'Save show JSON' }).click();
  const replacing = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(replacing.stage).toBeUndefined();
  expect(replacing.version).toBeLessThan(3);
});

test('open an authored show, run and edit its cues, reject an invalid file during playback, then reopen the download @safety', async ({ page }, info) => {
  await page.goto('/?probe');
  const playbackPosition = () => page.evaluate(() => window.stageforgeProbe.audioPlaybackTime());
  const files = await openFiles(page);
  await files.getByLabel('Open show file').setInputFiles(examplePath);
  await expect(files).toBeHidden();
  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  const go = page.getByRole('button', { name: 'GO', exact: true });
  await expect(page.getByRole('button', { name: 'Cue 1, Walk-on in black' })).toHaveAttribute('aria-pressed', 'true');
  await go.click();
  await expect(page.getByRole('button', { name: 'Cue 2, Amber reveal' })).toHaveAttribute('aria-pressed', 'true');
  await openFiles(page);
  const reveal = await saveShow(page, files, info.outputPath('reveal.stageforge.show.json'));
  expect(reveal.look.masterDimmer).toBe(0.72);
  expect(reveal.timeline).toEqual(example.timeline);
  await files.getByRole('button', { name: 'Close Show files' }).click();

  await page.getByRole('button', { name: 'Edit cue list' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit cue list' });
  await editor.getByLabel('Follow after (seconds)').fill('');
  await editor.getByLabel('Cue order').selectOption('reveal');
  await editor.getByLabel('Cue name').fill('House amber');
  await editor.getByLabel('Fade time (seconds)').fill('1.25');
  await editor.getByLabel('Follow after (seconds)').fill('0.75');
  await editor.getByRole('button', { name: 'Move earlier' }).click();
  await editor.getByRole('button', { name: 'Apply cues' }).click();
  await expect(editor).toBeHidden();

  const amber = page.getByRole('button', { name: 'Cue 1, House amber' });
  const black = page.getByRole('button', { name: 'Cue 2, Walk-on in black' });
  await black.click();
  await go.click();
  await expect(amber).toHaveAttribute('aria-pressed', 'true');
  await expect(black).toHaveAttribute('aria-pressed', 'true', { timeout: 8000 });
  await expect(go).toBeEnabled();

  await page.getByLabel('Load audio file').setInputFiles(rehearsalTrack());
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await openFiles(page);
  await expect(files.getByText('Rehearsal #2.wav', { exact: true })).toBeVisible();
  await expect.poll(playbackPosition).toBeGreaterThan(0);
  const before = await saveShow(page, files, info.outputPath('before-invalid.stageforge.show.json'));
  expect(before.media.music.playing).toBe(true);
  const bad = { ...before, rig: { ...before.rig, name: 'Must not load' }, activeCueId: 'missing' };
  page.once('dialog', (d) => void d.accept());
  await files.getByLabel('Open show file').setInputFiles({
    name: 'invalid.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bad)),
  });
  await expect(files.getByRole('status')).toContainText('activeCueId');
  await expect(files.getByText('Amber Walk-on', { exact: true })).toBeVisible();
  await expect(files.getByText('Rehearsal #2.wav', { exact: true })).toBeVisible();
  await expect.poll(playbackPosition).toBeGreaterThan(before.media.music.offsetSeconds);

  const output = info.outputPath('amber-walk-on.stageforge.show.json');
  const saved = await saveShow(page, files, output);
  expect(saved).toEqual({ ...before, media: { ...before.media, music: { ...before.media.music, offsetSeconds: saved.media.music.offsetSeconds } } });
  expect(saved.media.music.offsetSeconds).toBeGreaterThan(before.media.music.offsetSeconds);
  expect(saved.controls).toEqual(example.controls);
  expect(saved.timeline).toEqual(example.timeline);
  expect(saved.version).toBe(9);
  expect(saved.cues.map(cue => [cue.id, cue.name, cue.fadeSeconds, cue.followSeconds])).toEqual([
    ['reveal', 'House amber', 1.25, 0.75], ['walk-on', 'Walk-on in black', undefined, undefined],
  ]);
  expect(saved.activeCueId).toBe('walk-on');
  expect(saved.look.led.customMediaUrl).toBe(null);
  await info.attach('portable-show', { path: output, contentType: 'application/json' });

  // Reopen exactly the bytes the browser downloaded after a full page reload.
  await page.reload();
  await openFiles(page);
  await files.getByLabel('Open show file').setInputFiles(output);
  await expect(files).toBeHidden();
  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await expect(amber).toBeVisible();
  await expect(black).toHaveAttribute('aria-pressed', 'true');
  await openFiles(page);
  await expect(files.getByText('Rehearsal #2.wav', { exact: true })).toBeVisible();
  await expect(files.getByText(/Files to relink/)).toContainText('amber-clouds.mp4');
  await expect(files.getByText(/4 events/)).toBeVisible();
});

test('Resume demo continues the saved score position under the authored manual look @safety', async ({ page }, info) => {
  const saved = structuredClone(example);
  saved.activeCueId = 'reveal';
  saved.look.masterDimmer = 0.51;
  saved.look.primaryColor = '#b28a41';
  saved.media.music = { kind: 'demo', name: 'Arena Anthem', playing: false, demoStep: 96.5 };
  await page.addInitScript(() => {
    const NativeAudioContext = window.AudioContext;
    window.AudioContext = class extends NativeAudioContext {
      constructor(...args) {
        super(...args);
        window.resumeDemoAudioContext = this;
      }
    };
  });
  await page.goto('/');
  const files = await openFiles(page);
  await files.getByLabel('Open show file').setInputFiles({
    name: 'resume.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(saved)),
  });
  await expect(files).toBeHidden();
  const resume = page.getByRole('button', { name: 'Resume demo', exact: true });
  await resume.evaluate(button => button.addEventListener('click', () => {
    window.resumeDemoStartedAt = window.resumeDemoAudioContext?.currentTime ?? 0;
  }, { once: true }));
  await resume.click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Auto-LD' })).toHaveAttribute('aria-pressed', 'false');
  await openFiles(page);
  await files.getByRole('button', { name: 'Save show JSON' }).evaluate(button => button.addEventListener('click', () => {
    window.resumeDemoSavedAt = window.resumeDemoAudioContext.currentTime;
  }, { once: true }));
  const playing = await saveShow(page, files, info.outputPath('resumed.stageforge.show.json'));
  expect(playing.activeCueId).toBe('reveal');
  expect(playing.look).toEqual(saved.look);
  expect(playing.media.music).toMatchObject({ kind: 'demo', playing: true });
  // The audio clock can advance while other tests keep the browser busy. Account for
  // that elapsed time while allowing up to a second for audio scheduling and output latency.
  const elapsedSeconds = await page.evaluate(() => window.resumeDemoSavedAt - window.resumeDemoStartedAt);
  const stepsPerSecond = saved.look.bpm / 15;
  const expectedStep = saved.media.music.demoStep + elapsedSeconds * stepsPerSecond;
  expect(playing.media.music.demoStep).toBeGreaterThanOrEqual(saved.media.music.demoStep);
  expect(Math.abs(playing.media.music.demoStep - expectedStep)).toBeLessThan(stepsPerSecond);
});

test('Sprint 43 async schema guards: slow-boot saved-design restore preserves take/session recovery, pending session offer blocks autosave, and stale New Show / StageDesigner Apply cancel cleanly @safety', async ({ browser, page }) => {
  test.setTimeout(120_000);
  const nativeFile = fileURLToPath(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url));
  const v18Pattern = /(?:\/assets\/show-v18\.schema-[^/]+\.js|\/src\/schemas\/show-v18\.schema\.json)(?:\?|$)/;
  const v3Pattern = /(?:\/assets\/show-v3\.schema-[^/]+\.js|\/src\/schemas\/show-v3\.schema\.json)(?:\?|$)/;
  const v1Pattern = /(?:\/assets\/show-v1\.schema-[^/]+\.js|\/src\/schemas\/show-v1\.schema\.json)(?:\?|$)/;
  const anySchemaPattern = /(?:\/assets\/show-v\d+\.schema-[^/]+\.js|\/src\/schemas\/show-v\d+\.schema\.json)(?:\?|$)/;

  // 1. Seed a real rig-only v18 saved design ("Small Proscenium Theatre", whose recovery show needs v1),
  //    a real recorded take in IndexedDB, and a real v3 unsaved crash checkpoint ("Split Rig Rehearsal").
  await page.goto('/?probe&no-sw');
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  await page.getByRole('button', { name: /Small Proscenium Theatre/ }).click();
  await page.getByRole('button', { name: 'Close Rig Builder' }).click();
  let files = await openFiles(page);
  await files.getByRole('button', { name: 'Save as local design', exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.localStorage.getItem('stageforge.design.v1')))).toBe(true);

  page.once('dialog', (d) => void d.accept());
  await files.getByLabel('Open show file').setInputFiles(nativeFile);
  await expect(files).toBeHidden();

  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await page.getByRole('button', { name: /^Record (?:new )?take$/ }).click();
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Replay take', exact: true })).toBeEnabled();

  const v3CueCount = await page.locator('.cue-list-row').count();
  await page.getByRole('button', { name: /Store cue/i }).click();
  await page.getByTestId('store-next-cue-btn').click();
  await expect(page.locator('.cue-list-row')).toHaveCount(v3CueCount + 1);
  await expect(page.locator('main')).toHaveAttribute('data-session-recovery', 'saved', { timeout: 5000 });

  // Hold both show-v18 (saved design) and show-v3 (session crash checkpoint) across reload so main.tsx hits its 3s boot timeout.
  let holdV18 = true;
  let holdV3 = true;
  const v18Hit = Promise.withResolvers();
  const releaseV18 = Promise.withResolvers();
  const v3Hit = Promise.withResolvers();
  const releaseV3 = Promise.withResolvers();

  await page.route(v18Pattern, async (route) => {
    if (holdV18) {
      v18Hit.resolve();
      await releaseV18.promise;
    }
    await route.continue();
  });
  await page.route(v3Pattern, async (route) => {
    if (holdV3) {
      v3Hit.resolve();
      await releaseV3.promise;
    }
    await route.continue();
  });

  await page.reload();
  await v18Hit.promise;
  // Boot rendered on fallback preset after 3s timeout while v18 is still in flight; take recovery banner is already visible.
  await expect(page.locator('canvas')).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Signal Tower Broadcast Rig');
  await expect(page.getByTestId('take-recovery-banner')).toBeVisible({ timeout: 10_000 });
  await v3Hit.promise;

  // Release v18 while keeping v3 held: deferred auto-restore must install Small Proscenium Theatre (fetching v1 without self-cancelling)
  // AND preserve both the take recovery banner and the still-loading v3 session crash checkpoint!
  holdV18 = false;
  releaseV18.resolve();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name), { timeout: 10_000 }).toBe('Small Proscenium Theatre');
  await expect(page.getByTestId('take-recovery-banner')).toBeVisible();
  await expect(page.getByTestId('session-recovery-banner')).toHaveCount(0);

  // Edit the show while v3 session checkpoint is STILL loading: pendingSessionOfferRef must block the 750ms autosave from clobbering IndexedDB!
  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await page.getByRole('button', { name: /Store cue/i }).click();
  await page.getByTestId('store-next-cue-btn').click();
  await page.waitForTimeout(1000);

  // Directly inspect IndexedDB before releasing v3 to verify the stored crash checkpoint record was not overwritten!
  const storedCheckpoint = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = window.indexedDB.open('stageforge-session-recovery-v1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('snapshots', 'readonly');
        const getReq = tx.objectStore('snapshots').get('current');
        getReq.onsuccess = () => resolve(getReq.result);
        getReq.onerror = () => reject(getReq.error);
      });
    } finally {
      db.close();
    }
  });
  expect(storedCheckpoint?.rigName).toBe('Split Rig rehearsal');
  expect(storedCheckpoint?.cueCount).toBe(v3CueCount + 1);

  holdV3 = false;
  releaseV3.resolve();
  const sessionBanner = page.getByTestId('session-recovery-banner');
  await expect(sessionBanner).toBeVisible({ timeout: 10_000 });
  await expect(sessionBanner).toContainText(`${v3CueCount + 1} cues`);
  await page.unrouteAll({ behavior: 'ignoreErrors' });

  // 2. Fresh isolated context: verify cold StageDesigner Apply -> Cancel/Discard drops late callback,
  //    and cold New Show -> post-confirmation edit cancels New Show without clearing dirty state.
  const ctx2 = await browser.newContext();
  try {
    await ctx2.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true });
    });
    const page2 = await ctx2.newPage();
    let gateV18 = true;
    let v18Intercepted = Promise.withResolvers();
    let unblockV18 = Promise.withResolvers();
    await page2.route(v18Pattern, async (route) => {
      if (gateV18) {
        v18Intercepted.resolve();
        await unblockV18.promise;
      }
      await route.continue();
    });

    await page2.goto('/?probe&no-sw&ui=full');

    // 2a. StageDesigner Apply while v18 is cold -> Apply button disables -> Cancel -> Discard -> release v18 -> 0 mutations!
    await page2.getByRole('button', { name: 'Design stage' }).click();
    const designer = page2.getByRole('dialog', { name: 'Stage designer' });
    await expect(designer).toBeVisible();
    await v18Intercepted.promise;
    await designer.getByLabel('Authored crowd').check();
    const applyBtn = designer.getByRole('button', { name: 'Apply design' });
    await applyBtn.click();
    await expect(applyBtn).toBeDisabled();
    await designer.getByRole('button', { name: 'Cancel', exact: true }).click();
    await designer.getByTestId('stage-designer-discard-confirm').getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(designer).toBeHidden();

    gateV18 = false;
    unblockV18.resolve();
    await page2.waitForTimeout(150);
    expect(await page2.evaluate(() => window.stageforgeProbe.crowd().authored)).toBe(false);
    await expect(page2.getByRole('button', { name: 'Undo document edit' })).toBeDisabled();
    await page2.unrouteAll({ behavior: 'ignoreErrors' });
  } finally {
    await ctx2.close();
  }

  // 3. Fresh cold context with Start a Show visible and schema loading gated: click New Show, then edit cues before schema resolves -> New Show cancels!
  const ctx3 = await browser.newContext();
  try {
    await ctx3.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true });
    });
    const page3 = await ctx3.newPage();
    let gateNewShow = true;
    const newShowIntercepted = Promise.withResolvers();
    const unblockNewShow = Promise.withResolvers();
    await page3.route(anySchemaPattern, async (route) => {
      if (gateNewShow) {
        newShowIntercepted.resolve();
        await unblockNewShow.promise;
      }
      await route.continue();
    });

    await page3.goto('/?no-sw&ui=full');
    const startDialog = page3.getByRole('dialog', { name: /Start a Show/i });
    await expect(startDialog).toBeVisible();
    const baseCues = await page3.locator('.cue-list-row').count();

    await startDialog.getByTestId('start-more-toggle').click();
    await startDialog.getByTestId('start-new-show').click();
    await expect(startDialog).toBeHidden();
    await newShowIntercepted.promise;

    await page3.getByRole('button', { name: 'Show cues', exact: true }).click();
    await page3.getByRole('button', { name: /Store cue/i }).click();
    await page3.getByTestId('store-next-cue-btn').click();
    await expect(page3.locator('.cue-list-row')).toHaveCount(baseCues + 1);
    await expect(page3.locator('main')).toHaveAttribute('data-file-dirty', 'true');

    gateNewShow = false;
    unblockNewShow.resolve();
    await expect(page3.getByTestId('toast-queue')).toContainText('New show cancelled because the current show changed while loading.');
    await expect(page3.locator('.cue-list-row')).toHaveCount(baseCues + 1);
    await expect(page3.locator('main')).toHaveAttribute('data-file-dirty', 'true');
    await page3.unrouteAll({ behavior: 'ignoreErrors' });
  } finally {
    await ctx3.close();
  }

  // 4. Cold-schema Restore take, Restore saved design, and Save show JSON cancel cleanly if edited before schema resolves.
  const ctx4 = await browser.newContext();
  try {
    const page4 = await ctx4.newPage();

    // Seed default Mainstage Arena as saved local design (format schema v18 at boot, recovery show v1/v2) + v3 recorded take ("Split Rig rehearsal").
    await page4.goto('/?probe&no-sw');
    let files4 = await openFiles(page4);
    await files4.getByRole('button', { name: 'Save as local design', exact: true }).click();
    await files4.getByLabel('Open show file').setInputFiles(nativeFile);
    await expect(files4).toBeHidden();
    await page4.getByRole('button', { name: 'Show cues', exact: true }).click();
    await page4.getByRole('button', { name: /^Record (?:new )?take$/ }).click();
    await page4.waitForTimeout(700);
    await page4.getByRole('button', { name: 'Stop recording', exact: true }).click();
    await expect(page4.getByRole('button', { name: 'Replay take', exact: true })).toBeEnabled();

    // Open a fresh tab in ctx4: boot only loads show-v18 for SAVED_DESIGN_FORMAT, leaving v3 and v7 cold in loadedSchemas.
    const page4b = await ctx4.newPage();
    let holdTakeV3 = true;
    const takeV3Hit = Promise.withResolvers();
    const releaseTakeV3 = Promise.withResolvers();
    let holdRestoreV7 = true;
    const restoreV7Hit = Promise.withResolvers();
    const releaseRestoreV7 = Promise.withResolvers();
    const v7Pattern = /(?:\/assets\/show-v7\.schema-[^/]+\.js|\/src\/schemas\/show-v7\.schema\.json)(?:\?|$)/;

    await page4b.route(v3Pattern, async (route) => {
      if (holdTakeV3) {
        takeV3Hit.resolve();
        await releaseTakeV3.promise;
      }
      await route.continue();
    });
    await page4b.route(v7Pattern, async (route) => {
      if (holdRestoreV7) {
        restoreV7Hit.resolve();
        await releaseRestoreV7.promise;
      }
      await route.continue();
    });

    await page4b.goto('/?probe&no-sw');
    await expect.poll(() => page4b.evaluate(() => window.stageforgeProbe?.rig().name)).toBe('Signal Tower Broadcast Rig');

    // 4a. Click Restore take (holds on v3), edit cues before v3 resolves -> Take restore cancels!
    const takeBanner = page4b.getByTestId('take-recovery-banner');
    await expect(takeBanner).toBeVisible({ timeout: 10_000 });
    const startCues4b = await page4b.locator('.cue-list-row').count();
    await takeBanner.getByRole('button', { name: 'Restore take', exact: true }).click();
    await takeV3Hit.promise;

    await page4b.getByRole('button', { name: 'Show cues', exact: true }).click();
    await page4b.getByRole('button', { name: /Store cue/i }).click();
    await page4b.getByTestId('store-next-cue-btn').click();
    await expect(page4b.locator('.cue-list-row')).toHaveCount(startCues4b + 1);

    holdTakeV3 = false;
    releaseTakeV3.resolve();
    await expect(page4b.getByTestId('toast-queue')).toContainText('Take restore cancelled because the current show changed while loading.');
    expect(await page4b.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Signal Tower Broadcast Rig');
    await expect(page4b.locator('.cue-list-row')).toHaveCount(startCues4b + 1);

    // 4b. Open nativeFile (v3, detaches from local design while v7 stays held), click Restore saved design (awaits held v7), close Show files & edit cues -> cancels!
    files4 = await openFiles(page4b);
    page4b.once('dialog', (d) => void d.accept());
    await files4.getByLabel('Open show file').setInputFiles(nativeFile);
    await expect(files4).toBeHidden();
    expect(await page4b.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Split Rig rehearsal');
    const detachedCues = await page4b.locator('.cue-list-row').count();

    files4 = await openFiles(page4b);
    page4b.once('dialog', (d) => void d.accept());
    await files4.getByRole('button', { name: 'Restore saved design', exact: true }).click();
    await restoreV7Hit.promise;
    await files4.getByRole('button', { name: 'Close Show files' }).click();
    await expect(files4).toBeHidden();

    await page4b.getByRole('button', { name: 'Show cues', exact: true }).click();
    await page4b.getByRole('button', { name: /Store cue/i }).click();
    await page4b.getByTestId('store-next-cue-btn').click();
    await expect(page4b.locator('.cue-list-row')).toHaveCount(detachedCues + 1);

    holdRestoreV7 = false;
    releaseRestoreV7.resolve();
    await page4b.waitForTimeout(150);
    expect(await page4b.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Split Rig rehearsal');
    await expect(page4b.locator('.cue-list-row')).toHaveCount(detachedCues + 1);
    await page4b.unrouteAll({ behavior: 'ignoreErrors' });
  } finally {
    await ctx4.close();
  }

  // 5. Cold-schema Save show JSON followed by an edit before schema resolves emits 0 downloads and shows STALE_SAVE_MSG.
  const ctx5 = await browser.newContext();
  try {
    const page5 = await ctx5.newPage();
    let holdSaveSchema = true;
    const saveSchemaHit = Promise.withResolvers();
    const releaseSaveSchema = Promise.withResolvers();
    await page5.route(anySchemaPattern, async (route) => {
      if (holdSaveSchema) {
        saveSchemaHit.resolve();
        await releaseSaveSchema.promise;
      }
      await route.continue();
    });

    let downloadsCount = 0;
    page5.on('download', () => { downloadsCount += 1; });

    await page5.goto('/?probe&no-sw');
    const files5 = await openFiles(page5);
    await files5.getByRole('button', { name: 'Save show JSON', exact: true }).click();
    await saveSchemaHit.promise;
    await files5.getByRole('button', { name: 'Close Show files' }).click();
    await expect(files5).toBeHidden();

    await page5.getByRole('button', { name: 'Show cues', exact: true }).click();
    await page5.getByRole('button', { name: /Store cue/i }).click();
    await page5.getByTestId('store-next-cue-btn').click();
    await expect(page5.locator('main')).toHaveAttribute('data-file-dirty', 'true');

    holdSaveSchema = false;
    releaseSaveSchema.resolve();
    await expect(page5.getByTestId('toast-queue')).toContainText('The active show changed while saving; save again.');
    await page5.waitForTimeout(150);
    expect(downloadsCount).toBe(0);
    await expect(page5.locator('main')).toHaveAttribute('data-file-dirty', 'true');
    await page5.unrouteAll({ behavior: 'ignoreErrors' });
  } finally {
    await ctx5.close();
  }

  // 6. Cold-schema ShowFiles JSON open & Example open cancel cleanly when Show files closes and the show is edited (qa-80 R1).
  const ctx6 = await browser.newContext();
  try {
    const page6 = await ctx6.newPage();
    let holdOpenV3 = true;
    const openV3Hit = Promise.withResolvers();
    const releaseOpenV3 = Promise.withResolvers();
    let holdExampleV1 = true;
    const exampleV1Hit = Promise.withResolvers();
    const releaseExampleV1 = Promise.withResolvers();

    await page6.route(v3Pattern, async (route) => {
      if (holdOpenV3) {
        openV3Hit.resolve();
        await releaseOpenV3.promise;
      }
      await route.continue();
    });
    await page6.route(v1Pattern, async (route) => {
      if (holdExampleV1) {
        exampleV1Hit.resolve();
        await releaseExampleV1.promise;
      }
      await route.continue();
    });

    await page6.goto('/?probe&no-sw');
    await expect(page6.locator('.cue-list-row').first()).toBeAttached();
    const baseCues6 = await page6.locator('.cue-list-row').count();

    // 6a. Select v3 JSON in Show files -> close Show files while v3 is held -> store cue -> release v3 -> no replacement!
    let files6 = await openFiles(page6);
    await files6.getByLabel('Open show file').setInputFiles(nativeFile);
    await openV3Hit.promise;
    await files6.getByRole('button', { name: 'Close Show files' }).click();
    await expect(files6).toBeHidden();

    await page6.getByRole('button', { name: 'Show cues', exact: true }).click();
    await page6.getByRole('button', { name: /Store cue/i }).click();
    await page6.getByTestId('store-next-cue-btn').click();
    await expect(page6.locator('.cue-list-row')).toHaveCount(baseCues6 + 1);

    holdOpenV3 = false;
    releaseOpenV3.resolve();
    await page6.waitForTimeout(200);
    expect(await page6.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Signal Tower Broadcast Rig');
    await expect(page6.locator('.cue-list-row')).toHaveCount(baseCues6 + 1);

    // 6b. Click Open Amber Walk-on example (v1 held) -> close Show files -> store second cue -> release v1 -> no replacement!
    files6 = await openFiles(page6);
    page6.once('dialog', (d) => void d.accept());
    await files6.getByRole('button', { name: 'Open Amber Walk-on example', exact: true }).click();
    await exampleV1Hit.promise;
    await files6.getByRole('button', { name: 'Close Show files' }).click();
    await expect(files6).toBeHidden();

    await page6.getByRole('button', { name: /Store cue/i }).click();
    await page6.getByTestId('store-next-cue-btn').click();
    await expect(page6.locator('.cue-list-row')).toHaveCount(baseCues6 + 2);

    holdExampleV1 = false;
    releaseExampleV1.resolve();
    await page6.waitForTimeout(200);
    expect(await page6.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Signal Tower Broadcast Rig');
    await expect(page6.locator('.cue-list-row')).toHaveCount(baseCues6 + 2);
    await page6.unrouteAll({ behavior: 'ignoreErrors' });
  } finally {
    await ctx6.close();
  }

  // 7. Cold-schema session checkpoint across two rapid edits coalesces and writes the newest snapshot without conflict (qa-80 R2).
  const ctx7 = await browser.newContext();
  try {
    const page7 = await ctx7.newPage();
    let holdCkptSchema = true;
    const ckptSchemaHit = Promise.withResolvers();
    const releaseCkptSchema = Promise.withResolvers();
    await page7.route(anySchemaPattern, async (route) => {
      if (holdCkptSchema) {
        ckptSchemaHit.resolve();
        await releaseCkptSchema.promise;
      }
      await route.continue();
    });

    await page7.goto('/?probe&no-sw');
    await expect(page7.locator('.cue-list-row').first()).toBeAttached();
    const baseCues7 = await page7.locator('.cue-list-row').count();

    // Edit A triggers 750ms session checkpoint -> pauses inside deskShowFileAsync on schema load!
    await page7.getByRole('button', { name: 'Show cues', exact: true }).click();
    await page7.getByRole('button', { name: /Store cue/i }).click();
    await page7.getByTestId('store-next-cue-btn').click();
    await expect(page7.locator('.cue-list-row')).toHaveCount(baseCues7 + 1);
    await ckptSchemaHit.promise;

    // Make Edit B while Edit A's schema import is held, then immediately release BEFORE Edit B's 750ms debounce fires!
    await page7.getByRole('button', { name: /Store cue/i }).click();
    await page7.getByTestId('store-next-cue-btn').click();
    await expect(page7.locator('.cue-list-row')).toHaveCount(baseCues7 + 2);
    holdCkptSchema = false;
    releaseCkptSchema.resolve();

    await expect(page7.locator('main')).toHaveAttribute('data-session-recovery', 'saved', { timeout: 15_000 });
    const latestCkpt = await page7.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = window.indexedDB.open('stageforge-session-recovery-v1');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction('snapshots', 'readonly');
          const getReq = tx.objectStore('snapshots').get('current');
          getReq.onsuccess = () => resolve(getReq.result);
          getReq.onerror = () => reject(getReq.error);
        });
      } finally {
        db.close();
      }
    });
    expect(latestCkpt?.cueCount).toBe(baseCues7 + 2);
    expect(JSON.parse(latestCkpt.showJson).cues).toHaveLength(baseCues7 + 2);
    await page7.unrouteAll({ behavior: 'ignoreErrors' });
  } finally {
    await ctx7.close();
  }
});
