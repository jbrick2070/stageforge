import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false, appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
const {
  STAGE_PICTURE_MAX_CHARS,
  STAGE_PICTURE_PREFIX,
  cleanStagePictures,
  readStagePicture,
  removeStagePicture,
  saveStagePicture,
} = await vite.ssrLoadModule('/src/data/stagePictures.ts');

function fakeStorage() {
  const map = new Map();
  return {
    map,
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
  };
}

function throwingStorage() {
  return {
    get length() { throw new Error('denied'); },
    key() { throw new Error('denied'); },
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('denied'); },
    clear() { throw new Error('denied'); },
  };
}

const WEBP = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';

test('save, read, remove, and clean manage isolated stage pictures', () => {
  const st = fakeStorage();
  st.setItem('stageforge.easystages.v1', '{"version":1,"stages":[]}');
  st.setItem('unrelated.key', 'keep-me');

  assert.equal(saveStagePicture(st, 'a1', WEBP), true);
  assert.equal(saveStagePicture(st, 'b2', JPEG), true);
  assert.equal(readStagePicture(st, 'a1'), WEBP);
  assert.equal(readStagePicture(st, 'b2'), JPEG);
  assert.notEqual(readStagePicture(st, 'a1'), readStagePicture(st, 'b2'));

  st.setItem(`${STAGE_PICTURE_PREFIX}orphan`, WEBP);
  assert.equal(cleanStagePictures(st, ['a1', 'b2']), 1);
  assert.equal(readStagePicture(st, 'a1'), WEBP);
  assert.equal(readStagePicture(st, 'b2'), JPEG);
  assert.equal(readStagePicture(st, 'orphan'), null);
  assert.equal(st.getItem('stageforge.easystages.v1'), '{"version":1,"stages":[]}');
  assert.equal(st.getItem('unrelated.key'), 'keep-me');

  removeStagePicture(st, 'a1');
  assert.equal(readStagePicture(st, 'a1'), null);
  assert.equal(readStagePicture(st, 'b2'), JPEG);
});

test('throwing storage never throws and returns false/null/0', () => {
  const bad = throwingStorage();
  assert.equal(saveStagePicture(bad, 'a1', WEBP), false);
  assert.equal(readStagePicture(bad, 'a1'), null);
  assert.doesNotThrow(() => removeStagePicture(bad, 'a1'));
  assert.equal(cleanStagePictures(bad, []), 0);
});

test('non-image or oversized values are rejected on save and ignored on read', () => {
  const st = fakeStorage();
  const svg = 'data:image/svg+xml;base64,PHN2Zz4=';
  const tooBig = 'data:image/webp;base64,' + 'A'.repeat(STAGE_PICTURE_MAX_CHARS);

  assert.equal(saveStagePicture(st, 'svg', svg), false);
  assert.equal(saveStagePicture(st, 'html', '<img src=x onerror=alert(1)>'), false);
  assert.equal(saveStagePicture(st, 'big', tooBig), false);

  st.setItem(`${STAGE_PICTURE_PREFIX}svg`, svg);
  st.setItem(`${STAGE_PICTURE_PREFIX}big`, tooBig);
  st.setItem(`${STAGE_PICTURE_PREFIX}junk`, 'not-a-picture');
  assert.equal(readStagePicture(st, 'svg'), null);
  assert.equal(readStagePicture(st, 'big'), null);
  assert.equal(readStagePicture(st, 'junk'), null);
});
