import assert from 'node:assert/strict';
import { readdir, stat } from 'node:fs/promises';
import { test } from 'node:test';

for (const [name, output, renderer] of [
  ['web', '../../dist/', ''],
  ['desktop', '../../desktop/build/app/', 'renderer/'],
]) {
  test(`${name} output includes the human manifest and excludes authoring sources`, async () => {
    const root = new URL(output, import.meta.url);
    assert.ok((await stat(new URL(renderer + 'models/humans/manifest.json', root))).isFile());
    const files = await readdir(root, { recursive: true });
    assert.deepEqual(files.filter(file =>
      /(?:^|[/\\])assets-src(?:[/\\]|$)|(?:^|[/\\])(?:build_mpfb_humans\.py|LICENSE-GPL-3\.0\.txt|provenance\.json)$/i.test(file)), []);
  });
}
