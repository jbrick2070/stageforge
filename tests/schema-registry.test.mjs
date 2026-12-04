import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  LATEST_SHOW_SCHEMA_VERSION, SHOW_SCHEMA_BASE_URL, SHOW_SCHEMA_FILES, SHOW_SCHEMA_VERSION_RANGE,
  SHOW_SCHEMA_VERSIONS, showSchemaFile, showSchemaUrl,
} from '../src/schemas/registry.ts';

const require = createRequire(import.meta.url);
const desktopRegistry = require('../desktop/schema-registry.cjs');
const schemas = new URL('../src/schemas/', import.meta.url);
const expected = {
  versions: SHOW_SCHEMA_VERSIONS,
  latestVersion: LATEST_SHOW_SCHEMA_VERSION,
  baseUrl: SHOW_SCHEMA_BASE_URL,
  files: SHOW_SCHEMA_FILES,
};

function assertDesktopRegistry(registry) {
  assert.deepEqual(registry.SHOW_SCHEMA_VERSIONS, SHOW_SCHEMA_VERSIONS);
  assert.equal(registry.LATEST_SHOW_SCHEMA_VERSION, LATEST_SHOW_SCHEMA_VERSION);
  assert.equal(registry.SHOW_SCHEMA_BASE_URL, SHOW_SCHEMA_BASE_URL);
  assert.deepEqual(registry.SHOW_SCHEMA_FILES, SHOW_SCHEMA_FILES);
  assert.equal(registry.formatShowSchemaRange(), SHOW_SCHEMA_VERSION_RANGE);
  for (const version of SHOW_SCHEMA_VERSIONS) {
    assert.equal(registry.showSchemaFile(version), showSchemaFile(version));
    assert.equal(registry.showSchemaUrl(version), showSchemaUrl(version));
  }
}

test('show schema versions are contiguous from 1 through the latest version', () => {
  const contiguous = Array.from({ length: LATEST_SHOW_SCHEMA_VERSION }, (_, index) => index + 1);
  assert.deepEqual(SHOW_SCHEMA_VERSIONS, contiguous);
  assert.equal(SHOW_SCHEMA_VERSION_RANGE, `v1–v${LATEST_SHOW_SCHEMA_VERSION}`);
});

test('the registry lists every frozen show schema and matches its metadata', async () => {
  const files = (await readdir(schemas)).filter(file => /^show-v.*\.schema\.json$/.test(file));
  assert.deepEqual(files.sort(), [...SHOW_SCHEMA_FILES].sort());
  for (const version of SHOW_SCHEMA_VERSIONS) {
    const file = showSchemaFile(version);
    const url = showSchemaUrl(version);
    const schema = JSON.parse(await readFile(new URL(file, schemas), 'utf8'));
    assert.equal(schema.$id, url, `${file} $id`);
    assert.equal(schema.properties.$schema.const, url, `${file} $schema const`);
    assert.equal(schema.properties.version.const, version, `${file} version const`);
  }
});

test('the Electron development registry matches the TypeScript registry', () => {
  assert.deepEqual(desktopRegistry.loadSchemaRegistry(), expected);
  assertDesktopRegistry(desktopRegistry);
});

test('the Electron registry loads the packaged JSON and rejects invalid manifests', async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'stageforge-schema-registry-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const manifest = join(temp, 'schema-registry.json');
  const loader = join(temp, 'schema-registry.cjs');
  await writeFile(manifest, JSON.stringify(expected) + '\n', 'utf8');
  await copyFile(new URL('../desktop/schema-registry.cjs', import.meta.url), loader);

  assert.deepEqual(desktopRegistry.loadSchemaRegistry(manifest), expected);
  const packagedRegistry = require(loader);
  assert.deepEqual(packagedRegistry.loadSchemaRegistry(), expected);
  assertDesktopRegistry(packagedRegistry);

  const invalid = [
    ['malformed JSON', '{'],
    ['missing fields', '{}'],
    ['non-contiguous versions', JSON.stringify({ ...expected, versions: SHOW_SCHEMA_VERSIONS.slice(1) })],
    ['wrong latest version', JSON.stringify({ ...expected, latestVersion: LATEST_SHOW_SCHEMA_VERSION - 1 })],
    ['invalid base URL', JSON.stringify({ ...expected, baseUrl: `${SHOW_SCHEMA_BASE_URL}?query=value` })],
    ['wrong filenames', JSON.stringify({ ...expected, files: [...SHOW_SCHEMA_FILES].reverse() })],
  ];
  for (const [description, contents] of invalid) {
    await writeFile(manifest, contents, 'utf8');
    assert.throws(() => packagedRegistry.loadSchemaRegistry(), Error, description);
  }
});
