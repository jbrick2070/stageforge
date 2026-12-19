import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';

const root = path.resolve(import.meta.dirname, '..', '..');
const fixture = JSON.parse(await readFile(path.join(root, 'tests/fixtures/native-authoring-v3.stageforge.show.json'), 'utf8'));
const require = createRequire(import.meta.url);

let app, page, tmp, first, second;

async function menu(id) {
  await app.evaluate(({ Menu }, id) => { Menu.getApplicationMenu().getMenuItemById(id).click(); }, id);
}

async function chooseOpen(target, id = 'file-open') {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, target);
  await menu(id);
}

function state() {
  return page.evaluate(() => window.stageforgeDesktop.documentAction({ type: 'getState' }));
}

async function storeCue() {
  const tab = page.getByRole('button', { name: 'Show cues', exact: true });
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
  await page.getByRole('button', { name: /Store cue/i }).click();
  await page.getByTestId('store-next-cue-btn').click();
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
}

async function pauseFileOperation(method, times = 1) {
  await app.evaluate(async (_electron, { method, times, seed }) => {
    const { open } = process.getBuiltinModule('node:fs/promises');
    const file = await open(seed);
    const prototype = Object.getPrototypeOf(file);
    await file.close();
    const original = prototype[method];
    globalThis.filePauses = [];
    prototype[method] = async function (...args) {
      if (globalThis.filePauses.length + 1 === times) prototype[method] = original;
      await new Promise(resolve => globalThis.filePauses.push(resolve));
      return original.apply(this, args);
    };
  }, { method, times, seed: first });
}

function releaseFileOperation(index) {
  return app.evaluate((_electron, index) => { globalThis.filePauses[index](); }, index);
}

function filePauseCount() {
  return app.evaluate(() => globalThis.filePauses.length);
}

test.beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'stageforge-sprint67-'));
  first = path.join(tmp, 'first.stageforge.show.json');
  second = path.join(tmp, 'second.stageforge.show.json');
  const show = structuredClone(fixture);
  delete show.timeline;
  show.stage.screenEvents = [];
  show.media.music = { kind: 'none', name: '', playing: false };
  show.media.screen = { ...show.media.screen, kind: 'none', name: '', playing: false };
  for (const cue of show.cues) delete cue.screen;
  for (const [file, name] of [[first, 'First native show'], [second, 'Second native show']]) {
    show.rig.name = name;
    await writeFile(file, JSON.stringify(show));
  }
  const profile = `--user-data-dir=${path.join(tmp, 'profile')}`;
  app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'desktop/build/app'), profile, first],
  });
  page = await app.firstWindow();
  await expect.poll(async () => (await state()).displayName).toBe(path.basename(first));
  await app.evaluate(({ dialog }) => {
    globalThis.fileErrors = [];
    globalThis.discardPrompts = [];
    dialog.showErrorBox = (title, message) => { globalThis.fileErrors.push({ title, message }); };
    dialog.showMessageBoxSync = (_window, options) => {
      if (options.title === 'Unsaved show changes') globalThis.discardPrompts.push(options.message);
      return 1;
    };
  });
});

test.afterEach(async () => {
  try { await app?.close(); }
  finally {
    if (tmp) await rm(tmp, { recursive: true, force: true });
    app = undefined;
    tmp = undefined;
  }
});

test('edits during File Open and after Recent Files discard consent stay on the desk', async () => {
  await chooseOpen(second);
  await expect.poll(async () => (await state()).displayName).toBe(path.basename(second));
  const recentFirst = (await state()).recent.find(item => item.displayName === path.basename(first));
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = () => new Promise(resolve => { globalThis.finishOpenDialog = resolve; });
  });
  await menu('file-open');
  await expect.poll(() => app.evaluate(() => typeof globalThis.finishOpenDialog)).toBe('function');
  await storeCue();
  await app.evaluate((_electron, file) => {
    globalThis.finishOpenDialog({ canceled: false, filePaths: [file] });
  }, first);
  await expect.poll(() => app.evaluate(() => globalThis.fileErrors.length)).toBe(1);

  await pauseFileOperation('readFile');
  await app.evaluate(({ Menu }, label) => {
    const recent = Menu.getApplicationMenu().getMenuItemById('file-open-recent');
    recent.submenu.items.find(item => item.label === label).click();
  }, recentFirst.displayName);
  await expect.poll(filePauseCount).toBe(1);
  expect(await app.evaluate(() => globalThis.discardPrompts.length)).toBe(1);
  await storeCue();
  await releaseFileOperation(0);
  await expect.poll(() => app.evaluate(() => globalThis.fileErrors.length)).toBe(2);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  expect(await state()).toMatchObject({ hasPendingOpen: false, displayName: path.basename(second) });

  await menu('file-save');
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false');
  expect(JSON.parse(await readFile(second, 'utf8')).cues).toHaveLength(fixture.cues.length + 2);
  expect(JSON.parse(await readFile(first, 'utf8')).cues).toHaveLength(fixture.cues.length);
});

test('a second native Open cannot detach the file installed by the first Open', async () => {
  const secondText = await readFile(second, 'utf8');
  const third = path.join(tmp, 'third.stageforge.show.json');
  await writeFile(third, secondText.replace('Second native show', 'Third native show'));
  await page.evaluate(source => {
    const parse = JSON.parse;
    let reads = 0;
    JSON.parse = function (input, reviver) {
      // Opens parse the document once (B4). The schema is already cached by earlier opens, so the continuation
      // past the replacement guard runs in microtasks: the queued second picker result cannot interleave.
      if (input === source && ++reads === 1) {
        JSON.parse = parse;
        console.info('Second native show is installing');
        const until = performance.now() + 1500;
        while (performance.now() < until) { /* simulate a slow synchronous parse */ }
      }
      return parse(input, reviver);
    };
  }, secondText);
  const installing = page.waitForEvent('console', msg => msg.text() === 'Second native show is installing');
  await app.evaluate(({ dialog, Menu }, filePath) => {
    let count = 0;
    dialog.showOpenDialog = async () => ++count === 1
      ? { canceled: false, filePaths: [filePath] }
      : new Promise(resolve => { globalThis.finishSecondPicker = resolve; });
    const item = Menu.getApplicationMenu().getMenuItemById('file-open');
    item.click();
    item.click();
  }, second);
  await installing;
  await app.evaluate((_electron, filePath) => {
    globalThis.finishSecondPicker({ canceled: false, filePaths: [filePath] });
  }, third);
  await expect(page.getByText('File open cancelled because the current show changed while opening.')).toBeVisible();
  expect(await state()).toMatchObject({ hasPendingOpen: false, displayName: path.basename(second) });
  await storeCue();
  await menu('file-save');
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false');
  expect(JSON.parse(await readFile(second, 'utf8')).cues).toHaveLength(fixture.cues.length + 1);
  expect(JSON.parse(await readFile(first, 'utf8')).cues).toHaveLength(fixture.cues.length);
});

test('a show copy delayed at fsync cannot overwrite a newer save to the same file', async () => {
  const initial = await readFile(first);
  await storeCue();
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, first);
  await pauseFileOperation('sync', 2);
  await menu('file-save-show');
  await expect.poll(filePauseCount).toBe(1);
  await storeCue();
  await menu('file-save');
  await releaseFileOperation(0);
  await expect.poll(filePauseCount).toBe(2);
  expect(await readFile(first)).toEqual(initial);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await releaseFileOperation(1);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false');
  expect(JSON.parse(await readFile(first, 'utf8')).cues).toHaveLength(fixture.cues.length + 2);
  expect((await readdir(tmp)).filter(name => name.startsWith('.stageforge-tmp-'))).toEqual([]);
});

test('a cancelled copy and a copy to a different path leave an in-flight Save intact', async () => {
  const copy = path.join(tmp, 'copy.stageforge.show.json');
  const initial = await readFile(first);
  await storeCue();
  await pauseFileOperation('sync');
  await menu('file-save');
  await expect.poll(filePauseCount).toBe(1);
  await app.evaluate(({ dialog }, filePath) => {
    globalThis.copyPickers = 0;
    dialog.showSaveDialog = async () => ++globalThis.copyPickers === 1
      ? { canceled: true }
      : { canceled: false, filePath };
  }, copy);
  await menu('file-save-show');
  await expect.poll(() => app.evaluate(() => globalThis.copyPickers)).toBe(1);
  await menu('file-save-show');
  await expect(page.getByText(`Saved ${path.basename(copy)}.`, { exact: true })).toBeVisible();
  expect(await readFile(first)).toEqual(initial);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await releaseFileOperation(0);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false');
  expect(await readFile(first)).toEqual(await readFile(copy));
});

test('cancelling a binding Save As reports that an interrupted Save needs another attempt', async () => {
  const initial = await readFile(first);
  await storeCue();
  await pauseFileOperation('sync');
  await menu('file-save');
  await expect.poll(filePauseCount).toBe(1);
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => ({ canceled: true });
  });
  await menu('file-save-sfshow');
  await expect(page.getByText('Save cancelled. Save again to write the current show.')).toBeVisible();
  await releaseFileOperation(0);
  await expect.poll(async () => (await readdir(tmp)).filter(name => name.startsWith('.stageforge-tmp-'))).toEqual([]);
  expect(await readFile(first)).toEqual(initial);
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await menu('file-save');
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false');
  expect(JSON.parse(await readFile(first, 'utf8')).cues).toHaveLength(fixture.cues.length + 1);
});

test('Viewer cancels a pending native relink and leaves both Save commands usable', async () => {
  const loose = path.join(tmp, 'pending.stageforge.loose.json');
  const sha256 = 'a'.repeat(64);
  await writeFile(loose, JSON.stringify({
    format: 'stageforge-loose-bundle', version: 2,
    show: JSON.parse(await readFile(second, 'utf8')),
    assets: [{
      id: 'missing', role: 'reference-dxf', name: 'plan.dxf', path: `assets/${sha256}`, mime: '',
      bytes: 1, sha256, required: false,
      provenance: { source: 'file', importedAt: '2026-01-01T00:00:00Z', originalName: 'plan.dxf' },
    }],
  }));
  await storeCue();
  await chooseOpen(loose);
  const relink = page.getByRole('dialog', { name: 'Relink assets for Second native show' });
  await expect(relink).toBeVisible();
  expect(await state()).toMatchObject({ hasPendingOpen: true, displayName: path.basename(first) });
  await chooseOpen(second, 'file-open-viewer');
  await expect(page.getByText('VIEW ONLY', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Exit viewer' }).click();
  await expect(relink).toBeHidden();
  await expect.poll(async () => (await state()).hasPendingOpen).toBe(false);
  expect((await state()).displayName).toBe(path.basename(first));

  await storeCue();
  await menu('file-save');
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false');
  const saved = JSON.parse(await readFile(first, 'utf8'));
  expect(saved.rig.name).toBe('First native show');
  expect(saved.cues).toHaveLength(fixture.cues.length + 2);
  const archive = path.join(tmp, 'from-viewer.sfshow');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, archive);
  await menu('file-save-sfshow');
  await expect.poll(async () => (await state()).displayName).toBe(path.basename(archive));
  const archived = unzipSync(new Uint8Array(await readFile(archive)));
  expect(JSON.parse(strFromU8(archived['show.json'])).rig.name).toBe(saved.rig.name);
});

test('Closing the window immediately after entering Viewer preserves the unsaved desktop show', async () => {
  await storeCue();
  await chooseOpen(second, 'file-open-viewer');
  await expect(page.getByRole('button', { name: 'Exit viewer', exact: true })).toBeVisible();
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = (_window, options) => {
      if (options.title === 'Unsaved show changes') globalThis.discardPrompts.push(options.message);
      return 0;
    };
  });
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await expect.poll(() => app.evaluate(() => globalThis.discardPrompts.length)).toBe(1);
    await expect(page.getByRole('button', { name: 'Exit viewer', exact: true })).toBeVisible();
  } finally {
    await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
  }
  const disposed = page.waitForEvent('close');
  await app.close();
  await disposed;
  app = await electron.launch({
    executablePath: require('electron'),
    args: [path.join(root, 'desktop/build/app'), `--user-data-dir=${path.join(tmp, 'profile')}`],
  });
  await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
  page = await app.firstWindow();
  const recovery = page.getByTestId('session-recovery-banner');
  await expect(recovery).toContainText('First native show');
  await recovery.getByRole('button', { name: 'Restore session' }).click();
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'true');
  await expect(recovery).toBeHidden();
});

test('Concert protects the native Save binding until the authored show is restored', async () => {
  const original = await readFile(first, 'utf8');
  await storeCue();
  await page.getByRole('button', { name: 'Audio settings', exact: true }).click();
  await page.getByRole('group', { name: 'Detroit 7-Act Concert' }).getByRole('button', { name: /Play Concert/i }).click();
  await expect(page.getByTestId('studio-concert-bar')).toBeVisible();

  const saveAlert = page.waitForEvent('dialog', { timeout: 10_000 });
  await menu('file-save');
  const alert = await saveAlert;
  const message = alert.message();
  await alert.dismiss();
  expect(message).toBe('Exit Detroit Concert before saving the show.');
  expect(await readFile(first, 'utf8')).toBe(original);

  await page.getByRole('button', { name: 'Shows and demos', exact: true }).click();
  await page.getByTestId('shows-exit-detroit').click();
  await expect(page.getByTestId('studio-concert-bar')).toHaveCount(0);
  await menu('file-save');
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false');
  const saved = JSON.parse(await readFile(first, 'utf8'));
  expect(saved.rig.name).toBe('First native show');
  expect(saved.cues).toHaveLength(fixture.cues.length + 1);
});

test('Concert video capture preserves the native close warning for preview edits @safety', async () => {
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false');
  const audio = page.getByRole('button', { name: 'Audio settings', exact: true });
  await audio.click();
  await page.getByRole('group', { name: 'Detroit 7-Act Concert' }).getByRole('button', { name: /Play Concert/i }).click();
  await expect(page.getByTestId('studio-concert-bar')).toBeVisible();
  if (await audio.getAttribute('aria-expanded') === 'true') await audio.click();
  const cues = page.getByRole('button', { name: 'Show cues', exact: true });
  if (await cues.getAttribute('aria-selected') !== 'true') await cues.click();
  await page.getByRole('button', { name: /Store cue/i }).click();
  await page.getByTestId('store-next-cue-btn').click();
  await expect(page.locator('main')).toHaveAttribute('data-file-dirty', 'false');

  await page.getByTestId('topbar-capture-toggle').click();
  await page.getByTestId('capture-start-recording').click();
  await expect(page.getByTestId('capture-recording-status')).toBeVisible();
  await page.getByTestId('capture-minimize-recording').click();
  await page.getByTestId('capture-pill-cancel').click();
  await expect(page.getByTestId('capture-rec-pill')).toHaveCount(0);

  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = (_window, options) => {
      if (options.title === 'Unsaved show changes') globalThis.discardPrompts.push(options.message);
      return 0;
    };
  });
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await expect.poll(() => app.evaluate(() => globalThis.discardPrompts.length)).toBe(1);
    await expect(page.getByTestId('studio-concert-bar')).toBeVisible();
  } finally {
    if (!page.isClosed()) await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
  }
});
