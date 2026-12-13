import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const fixture = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
const intro = await readFile(new URL('../../public/examples/amber-clouds.mp4', import.meta.url));
const secondIntro = Buffer.concat([intro, Buffer.from([0, 0, 0, 8, 102, 114, 101, 101])]);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const json = (name, doc) => ({ name: `${name}.stageforge.show.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) });
const screen = name => ({ kind: 'video', target: 'main-led', name, playing: false, offsetSeconds: 0 });
const makeShow = name => {
  const show = JSON.parse(JSON.stringify(fixture).replaceAll('amber-clouds.mp4', 'intro.mp4'));
  show.rig.name = name;
  show.media.screen = screen('intro.mp4');
  show.look.led = { ...show.look.led, enabled: true, visualMode: 'custom' };
  return show;
};

function bundle(show, video, full = false) {
  const showJson = strToU8(JSON.stringify(show));
  const entries = { 'show.json': showJson };
  const media = ['intro.mp4', 'guest-surface.mp4', 'blue-raster.mp4'].map(name => {
    const path = `media/video/${name}`;
    entries[path] = video;
    return { kind: 'video', name, path, mime: 'video/mp4', bytes: video.length, sha256: sha256(video), durationSec: null };
  });
  const manifest = { format: 'stageforge-bundle', version: full ? 2 : 1, show: { bytes: showJson.length, sha256: sha256(showJson) }, media };
  if (full) {
    const data = strToU8('Road case plan');
    const digest = sha256(data);
    const path = `assets/${digest}`;
    entries[path] = data;
    manifest.assets = [{
      id: 'tour-plan.txt', role: 'mvr-resource', name: 'tour-plan.txt', mime: 'text/plain', path,
      bytes: data.length, sha256: digest, required: true,
      provenance: { source: 'test', importedAt: '2026-12-13T00:00:00Z', originalName: 'tour-plan.txt' },
    }];
  }
  entries['manifest.json'] = strToU8(JSON.stringify(manifest));
  return { name: 'tour.stageforge.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync(entries)) };
}

async function files(page) {
  const panel = page.getByRole('dialog', { name: 'Show files', exact: true });
  if (!await panel.isVisible()) await page.getByRole('button', { name: 'Show files', exact: true }).click();
  return panel;
}

async function open(page, file) {
  const panel = await files(page);
  await panel.getByLabel('Open show file', { exact: true }).setInputFiles(file);
  await expect(panel).toBeHidden();
}

async function exportBundle(page) {
  const panel = await files(page);
  const transfer = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Save show bundle' }).click();
  const bytes = await readFile(await (await transfer).path());
  await panel.getByRole('button', { name: 'Close Show files' }).click();
  return { bytes, entries: unzipSync(bytes) };
}

async function dbRecord(page, database, table) {
  return page.evaluate(async ({ database, table }) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(database);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      if (!db.objectStoreNames.contains(table)) return null;
      return await new Promise((resolve, reject) => {
        const req = db.transaction(table).objectStore(table).get('current');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  }, { database, table });
}

async function showCues(page) {
  const tab = page.getByRole('button', { name: 'Show cues', exact: true });
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
}

test('Concert and Viewer suspend the same complete authored show and cold reopen preserves its bytes', async ({ page, browser }) => {
  const show = makeShow('Authored suspension tour');
  show.version = 24;
  show.$schema = 'https://jbrick2070.github.io/stageforge/schemas/show-v24.schema.json';
  show.crowd = {
    generatorVersion: 2, seed: 3, zones: [], exclusions: [],
    placements: [{ id: 'spectator', modelId: 'stageforge-human-v1', pose: 'standing', yaw: 180, position: { x: 0, y: 0, z: 13 } }],
  };
  show.interchange = { mvr: { uuids: { 'layer:stageforge': '11111111-2222-4333-8444-555555555555' } } };

  await page.goto('/?probe&no-sw');
  await open(page, bundle(show, intro, true));
  await showCues(page);
  await page.getByRole('button', { name: /Store cue/i }).click();
  await page.getByTestId('store-next-cue-btn').click();
  const baseline = await exportBundle(page);
  const baselineShow = JSON.parse(strFromU8(baseline.entries['show.json']));
  expect(baselineShow.crowd).toEqual(show.crowd);
  expect(baselineShow.interchange).toEqual(show.interchange);
  expect(baselineShow.timeline).toBeDefined();
  expect(baselineShow.stage.screenEvents.length).toBeGreaterThan(0);

  await page.getByRole('button', { name: 'Audio settings', exact: true }).click();
  await page.getByRole('group', { name: 'Detroit 7-Act Concert' }).getByRole('button', { name: /Play Concert/i }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.concertState().actIndex), { timeout: 15_000 }).toBe(0);
  const checkpoint = await dbRecord(page, 'stageforge-session-recovery-v1', 'snapshots');
  expect(JSON.parse(checkpoint.showJson)).toEqual(baselineShow);
  const assets = await page.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics());
  expect(assets.activeAssets).toEqual([]);
  expect(assets.suspendedAssets.map(a => a.id)).toEqual(['tour-plan.txt']);
  await expect(page.getByRole('button', { name: 'Undo document edit', exact: true })).toBeDisabled();

  await showCues(page);
  await page.getByRole('button', { name: /^Record (?:new )?take$/ }).click();
  await expect(page.getByTestId('toast-queue')).toContainText('Exit Detroit Concert before recording a take.');
  await expect(page.getByRole('button', { name: 'Stop recording', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /Store cue/i }).click();
  await page.getByTestId('store-next-cue-btn').click();
  expect(await dbRecord(page, 'stageforge-session-recovery-v1', 'snapshots')).toEqual(checkpoint);

  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  const stagePrompt = page.waitForEvent('dialog');
  const choosePreset = page.getByRole('button', { name: /Arena Touring Rig/i }).click();
  const stageDialog = await stagePrompt;
  const message = stageDialog.message();
  await stageDialog.dismiss();
  await choosePreset;
  expect(message).toContain('Replacing the rig discards');
  await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();
  await expect(page.getByTestId('studio-concert-bar')).toBeVisible();

  await page.getByRole('button', { name: 'Shows and demos', exact: true }).click();
  const leavePrompt = page.waitForEvent('dialog');
  const tryLeave = page.getByTestId('shows-exit-detroit').click();
  const dialog = await leavePrompt;
  expect(dialog.message()).toContain('discard its temporary preview changes');
  await dialog.dismiss();
  await tryLeave;
  await expect(page.getByTestId('studio-concert-bar')).toBeVisible();

  await page.getByRole('button', { name: 'Shows and demos', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByTestId('shows-exit-detroit').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe(show.rig.name);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await expect(page.getByRole('button', { name: 'Undo document edit', exact: true })).toBeEnabled();

  const panel = await files(page);
  await panel.getByLabel('Open show in viewer').setInputFiles(bundle(makeShow('Other viewer tour'), secondIntro));
  await page.getByRole('button', { name: 'Exit viewer', exact: true }).click();
  const restored = await exportBundle(page);
  expect(JSON.parse(strFromU8(restored.entries['show.json']))).toEqual(baselineShow);
  const manifest = JSON.parse(strFromU8(restored.entries['manifest.json']));
  for (const item of [...manifest.assets, ...manifest.media]) {
    expect(restored.entries[item.path]).toEqual(baseline.entries[item.path]);
  }
  expect(await page.evaluate(() => [window.stageforgeProbe.dmxArmed(), window.stageforgeProbe.dmxLive()])).toEqual([false, false]);

  const fresh = await browser.newContext({ baseURL: test.info().project.use.baseURL, acceptDownloads: true });
  try {
    const reopened = await fresh.newPage();
    await reopened.goto('/?probe&no-sw');
    await open(reopened, { name: 'restored.sfshow', mimeType: 'application/zip', buffer: restored.bytes });
    const cold = await exportBundle(reopened);
    expect(cold.entries).toEqual(restored.entries);
  } finally {
    await fresh.close();
  }
});

test('Studio video capture spans Concert act changes and stops an attempted switch to synth Demo', async ({ page }) => {
  await page.goto('/?probe&no-sw');
  const audio = page.getByRole('button', { name: 'Audio settings', exact: true });
  const concert = page.getByRole('group', { name: 'Detroit 7-Act Concert' });
  const actIndex = () => page.evaluate(() => window.stageforgeProbe.concertState().actIndex);
  await audio.click();
  await concert.getByRole('button', { name: /Play Concert/i }).click();
  await expect.poll(actIndex, { timeout: 15_000 }).toBe(0);
  if (await audio.getAttribute('aria-expanded') === 'true') await audio.click();

  await page.getByTestId('topbar-capture-toggle').click();
  await page.getByTestId('capture-start-recording').click();
  await expect(page.getByTestId('capture-recording-status')).toBeVisible();
  await page.getByTestId('capture-minimize-recording').click();

  await page.evaluate(() => window.stageforgeProbe.seekConcertTrack(274.8));
  await expect.poll(actIndex, { timeout: 15_000 }).toBe(1);
  await expect(page.getByTestId('capture-rec-pill')).toBeVisible();
  await audio.click();
  await concert.getByRole('button', { name: 'Next Act', exact: true }).click();
  await expect.poll(actIndex, { timeout: 15_000 }).toBe(2);
  await page.getByRole('button', { name: 'Play synth demo', exact: true }).click();
  await expect(page.getByTestId('toast-queue')).toContainText('Stop video capture first.');
  expect(await actIndex()).toBe(2);
  await expect(page.getByTestId('capture-rec-pill')).toBeVisible();
  await page.getByTestId('capture-pill-cancel').click();
  await expect(page.getByTestId('capture-rec-pill')).toHaveCount(0);
});

test('starting synth Demo after Concert uses the restored desk BPM and wall media', async ({ page }) => {
  const show = makeShow('Synth demo return');
  show.look.bpm = 137;
  await page.goto('/?probe&no-sw');
  await open(page, bundle(show, intro));
  const audio = page.getByRole('button', { name: 'Audio settings', exact: true });
  await audio.click();
  await page.getByRole('group', { name: 'Detroit 7-Act Concert' }).getByRole('button', { name: /Play Concert/i }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.concertState().actIndex), { timeout: 15_000 }).toBe(0);
  if (await audio.getAttribute('aria-expanded') !== 'true') await audio.click();
  await page.getByRole('button', { name: 'Play synth demo', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().bpm)).toBe(137);
  await expect(page.getByTestId('studio-concert-bar')).toHaveCount(0);
  const { entries } = await exportBundle(page);
  expect(Buffer.from(entries['media/video/intro.mp4'])).toEqual(intro);
});

test('a plain show must relink intro.mp4 even when the previous show bundled that filename', async ({ page }) => {
  await page.goto('/?probe&no-sw');
  await open(page, bundle(makeShow('First tour'), intro));
  await open(page, json('second', makeShow('Second tour')));
  const panel = await files(page);
  await expect(panel.getByText(/Files to relink/)).toContainText('intro.mp4');
  await panel.getByRole('button', { name: 'Save show bundle' }).click();
  await expect(panel.getByRole('status')).toContainText('Relink these files');
  await panel.getByLabel('Relink media files').setInputFiles(
    ['intro.mp4', 'guest-surface.mp4', 'blue-raster.mp4'].map(name => ({ name, mimeType: 'video/mp4', buffer: secondIntro })),
  );
  const { entries } = await exportBundle(page);
  expect(Buffer.from(entries['media/video/intro.mp4'])).toEqual(secondIntro);
});

test('a delayed show load cannot replace a newly started take and recovery carries current wall media', async ({ page }) => {
  await page.goto('/?probe&no-sw');
  await open(page, bundle(makeShow('Recording tour'), intro));
  await page.evaluate(() => {
    const text = File.prototype.text;
    File.prototype.text = async function () {
      if (this.name === 'pending.stageforge.show.json') await new Promise(resolve => { window.releaseShowRead = resolve; });
      return text.call(this);
    };
  });
  const panel = await files(page);
  await panel.getByLabel('Open show file', { exact: true }).setInputFiles(json('pending', makeShow('Delayed replacement')));
  await expect.poll(() => page.evaluate(() => typeof window.releaseShowRead)).toBe('function');
  await panel.getByRole('button', { name: 'Close Show files' }).click();
  await showCues(page);
  await page.getByRole('button', { name: /^Record (?:new )?take$/ }).click();
  await page.evaluate(() => window.releaseShowRead());
  await expect(page.getByTestId('toast-queue')).toContainText('Stop recording before replacing the current show.');
  await expect(page.getByRole('button', { name: 'Stop recording', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Motors & FX', exact: true }).click();
  await page.getByLabel('Load screen media', { exact: true }).setInputFiles({ name: 'new-intro.mp4', mimeType: 'video/mp4', buffer: secondIntro });
  await showCues(page);
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  const readTake = () => dbRecord(page, 'stageforge-take-recovery', 'recovery');
  await expect.poll(async () => (await readTake())?.isDraft).toBe(false);
  const recovery = await readTake();
  expect(JSON.parse(recovery.showJson).rig.name).toBe('Recording tour');
  expect(JSON.parse(recovery.showJson).media.screen.name).toBe('new-intro.mp4');
  expect(recovery.mediaRefs).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'new-intro.mp4', sha256: sha256(secondIntro) })]));
});

test('Pitch Viewer leaves a dirty editor active while its checkpoint cannot commit', async ({ page }) => {
  await page.goto('/?probe&no-sw');
  await open(page, bundle(makeShow('Checkpoint tour'), intro));
  await page.evaluate(async () => {
    await new Promise(acquired => {
      void navigator.locks.request('stageforge-session-recovery-v1', () => new Promise(release => {
        window.releaseCheckpoint = release;
        acquired();
      }));
    });
  });
  await showCues(page);
  await page.getByRole('button', { name: /Store cue/i }).click();
  await page.getByTestId('store-next-cue-btn').click();
  const panel = await files(page);
  await panel.getByLabel('Open show in viewer').setInputFiles(json('viewer', makeShow('Viewer tour')));
  await expect(panel.getByRole('status')).toContainText('Pitch Viewer needs a current local checkpoint');
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await expect(page.locator('main')).toHaveAttribute('data-viewer', 'false');
  await page.evaluate(() => window.releaseCheckpoint());
  await expect(page.locator('main')).toHaveAttribute('data-session-recovery', 'saved');
  await panel.getByLabel('Open show in viewer').setInputFiles(json('viewer', makeShow('Viewer tour')));
  await expect(page.getByRole('button', { name: 'Exit viewer', exact: true })).toBeVisible();
});
