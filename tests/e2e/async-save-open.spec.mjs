// Saves and opens that wait for a show format file: nothing queued or newer may be lost or replaced.
import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const nativeFile = fileURLToPath(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url));
const schema = (version) => new RegExp(`(?:/assets/show-v${version}\\.schema-[^/]+\\.js|/src/schemas/show-v${version}\\.schema\\.json)(?:\\?|$)`);
const anySchema = schema('\\d+');

/** Holds every request matching the pattern, once armed, until released. */
async function gate(page, pattern) {
  const hit = Promise.withResolvers();
  const release = Promise.withResolvers();
  let armed = false;
  await page.route(pattern, async (route) => {
    if (armed) {
      hit.resolve();
      await release.promise;
    }
    await route.continue();
  });
  return {
    arm: () => { armed = true; },
    hit: hit.promise,
    release: () => { armed = false; release.resolve(); },
  };
}

const stored = (page, database, store) => page.evaluate(async ([name, storeName]) => {
  const db = await new Promise((resolve, reject) => {
    const request = window.indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    if (!db.objectStoreNames.contains(storeName)) return null;
    return await new Promise((resolve, reject) => {
      const request = db.transaction(storeName, 'readonly').objectStore(storeName).get('current');
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}, [database, store]);
const checkpoint = (page) => stored(page, 'stageforge-session-recovery-v1', 'snapshots');
const takeRecord = (page) => stored(page, 'stageforge-take-recovery', 'recovery');

const rigName = (page) => page.evaluate(() => window.stageforgeProbe.rig().name);
const cues = (page) => page.locator('.cue-list-row');
async function storeCue(page) {
  const before = await cues(page).count();
  await page.getByRole('button', { name: /Store cue/i }).click();
  await page.getByTestId('store-next-cue-btn').click();
  await expect(cues(page)).toHaveCount(before + 1);
}
async function start(page) {
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe)), { timeout: 30_000 }).toBe(true);
  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
}
async function pickTheatre(page) {
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  await page.getByRole('button', { name: /Small Proscenium Theatre/ }).click();
  await page.getByRole('button', { name: 'Close Rig Builder' }).click();
}
async function openFiles(page) {
  await page.getByRole('button', { name: 'Show files' }).click();
  return page.getByRole('dialog', { name: 'Show files' });
}

test('stopping a recording while its draft save is still loading writes the finished take @safety', async ({ page }) => {
  const formats = await gate(page, anySchema);
  await start(page);
  formats.arm();
  await page.getByRole('button', { name: /^Record (?:new )?take$/ }).click();
  await formats.hit;
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  formats.release();
  await expect.poll(async () => (await takeRecord(page))?.isDraft, { timeout: 10_000 }).toBe(false);
});

test('a checkpoint queued behind a show switch is still written @safety', async ({ page }) => {
  // Hold every format except v3, so another show can be opened while the first checkpoint is stuck.
  const formats = await gate(page, schema('(?!3\\.)\\d+'));
  await start(page);
  formats.arm();
  await storeCue(page);
  await formats.hit;
  const files = await openFiles(page);
  page.once('dialog', (d) => void d.accept());
  await files.getByLabel('Open show file').setInputFiles(nativeFile);
  await expect.poll(() => rigName(page)).toBe('Split Rig rehearsal');
  await expect(files).toBeHidden();
  await storeCue(page);
  await page.waitForTimeout(1_000);
  formats.release();
  const expected = { rigName: await rigName(page), cueCount: await cues(page).count() };
  await expect.poll(async () => {
    const record = await checkpoint(page);
    return record && { rigName: record.rigName, cueCount: record.cueCount };
  }, { timeout: 10_000 }).toEqual(expected);
});

test('a queued checkpoint records the camera as it is now, not as it was when the save started @safety', async ({ page }) => {
  const formats = await gate(page, anySchema);
  await start(page);
  formats.arm();
  await storeCue(page);
  await formats.hit;
  await page.getByLabel('Camera view', { exact: true }).selectOption('overhead');
  await storeCue(page);
  await page.waitForTimeout(1_000);
  formats.release();
  await expect.poll(async () => {
    const record = await checkpoint(page);
    return record && JSON.parse(record.showJson).controls?.camera;
  }, { timeout: 10_000 }).toBe('overhead');
});

test('a load that was abandoned does not close the Show files window or cancel the next load', async ({ page }) => {
  const v3 = await gate(page, schema(3));
  const v1 = await gate(page, schema(1));
  await start(page);
  v3.arm();
  v1.arm();
  let files = await openFiles(page);
  await files.getByLabel('Open show file').setInputFiles(nativeFile);
  await v3.hit;
  await files.getByRole('button', { name: 'Close Show files' }).click();
  files = await openFiles(page);
  await files.getByRole('button', { name: 'Open Amber Walk-on example', exact: true }).click();
  await v1.hit;
  v3.release();
  await page.waitForTimeout(500);
  await expect(files).toBeVisible();
  v1.release();
  await expect(files).toBeHidden({ timeout: 15_000 });
  expect(await rigName(page)).not.toBe('Signal Tower Broadcast Rig');
  expect(await rigName(page)).not.toBe('Split Rig rehearsal');
});

test('a slow load does not replace a venue picked after it', async ({ page }) => {
  const v3 = await gate(page, schema(3));
  await start(page);
  v3.arm();
  const files = await openFiles(page);
  await files.getByLabel('Open show file').setInputFiles(nativeFile);
  await v3.hit;
  await files.getByRole('button', { name: 'Close Show files' }).click();
  const first = await rigName(page);
  await pickTheatre(page);
  await expect.poll(() => rigName(page)).not.toBe(first);
  const picked = await rigName(page);
  v3.release();
  await page.waitForTimeout(1_000);
  expect(await rigName(page)).toBe(picked);
});
