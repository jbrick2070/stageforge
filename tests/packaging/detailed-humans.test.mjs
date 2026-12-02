import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'vite';
import { prepareDesktop } from '../../desktop/prepare.mjs';

for (const [name, renderer, base] of [
  ['web', '', '/stageforge/'],
  ['desktop', 'renderer', './'],
]) {
  test(`${name} output includes the human assets and excludes authoring sources`, async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'stageforge-human-package-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const outDir = path.join(root, renderer);
    await build({ base, logLevel: 'warn', build: { outDir, emptyOutDir: true } });
    if (renderer) await prepareDesktop(root);

    const manifest = 'models/humans/manifest.json';
    const bundled = await readFile(path.join(outDir, manifest));
    assert.deepEqual(bundled, await readFile(path.join('public', manifest)));
    for (const { file, byteLength } of JSON.parse(bundled).variants) {
      assert.equal((await readFile(path.join(outDir, 'models/humans', file))).length, byteLength, file);
    }
    const files = await readdir(root, { recursive: true });
    assert.deepEqual(files.filter(file =>
      /(?:^|[/\\])assets-src(?:[/\\]|$)|(?:^|[/\\])(?:build_mpfb_humans\.py|LICENSE-GPL-3\.0\.txt|provenance\.json)$/i.test(file)), []);
  });
}
