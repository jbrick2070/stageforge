'use strict';

const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');

const manifestPath = path.join(__dirname, 'schema-registry.json');
const sourceSchemaDir = path.join(__dirname, '..', 'src', 'schemas');

function showSchemaFile(version) {
  return `show-v${version}.schema.json`;
}

function validateSchemaRegistry(registry) {
  if (!registry || typeof registry !== 'object' || Array.isArray(registry) || Object.keys(registry).length !== 4) {
    throw new Error('Expected versions, latestVersion, baseUrl, and files.');
  }
  const { versions, latestVersion, baseUrl, files } = registry;
  if (!Array.isArray(versions) || versions.length === 0 || versions.some((version, index) => version !== index + 1)) {
    throw new Error('versions must be contiguous integers starting at 1.');
  }
  if (latestVersion !== versions.at(-1)) {
    throw new Error('latestVersion must match the last supported version.');
  }
  if (!Array.isArray(files) || files.length !== versions.length || versions.some((version, index) => files[index] !== showSchemaFile(version))) {
    throw new Error('files must contain one canonical filename per version in order.');
  }
  const url = typeof baseUrl === 'string' ? URL.parse(baseUrl) : null;
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      url.href !== baseUrl || !baseUrl.endsWith('/')) {
    throw new Error('baseUrl must be a canonical HTTPS directory URL.');
  }
  return Object.freeze({
    versions: Object.freeze(versions),
    latestVersion,
    baseUrl,
    files: Object.freeze(files),
  });
}

function deriveSchemaRegistry() {
  const versions = readdirSync(sourceSchemaDir, { withFileTypes: true })
    .filter((entry) => entry.name.startsWith('show-v') && entry.name.endsWith('.schema.json'))
    .map((entry) => {
      const match = /^show-v([1-9]\d*)\.schema\.json$/.exec(entry.name);
      if (!entry.isFile() || !match) throw new Error(`Invalid show schema file in ${sourceSchemaDir}: ${entry.name}`);
      return Number(match[1]);
    })
    .sort((a, b) => a - b);
  const files = versions.map(showSchemaFile);
  const firstFile = files[0];
  if (!firstFile) throw new Error(`No show schemas found in ${sourceSchemaDir}.`);

  // The frozen schema carries the same public base URL as the TypeScript registry.
  const { $id } = JSON.parse(readFileSync(path.join(sourceSchemaDir, firstFile), 'utf8'));
  if (typeof $id !== 'string' || !$id.endsWith(`/${firstFile}`)) {
    throw new Error(`Invalid $id in ${firstFile}.`);
  }
  return validateSchemaRegistry({
    versions,
    latestVersion: versions.at(-1),
    baseUrl: $id.slice(0, -firstFile.length),
    files,
  });
}

// With no explicit path, the source checkout can run before desktop preparation.
function loadSchemaRegistry(filename) {
  let content;
  try {
    content = readFileSync(filename ?? manifestPath, 'utf8');
  } catch (error) {
    if (filename === undefined && error.code === 'ENOENT') return deriveSchemaRegistry();
    throw error;
  }
  try {
    return validateSchemaRegistry(JSON.parse(content));
  } catch (error) {
    throw new Error(`Invalid show schema registry at ${filename ?? manifestPath}: ${error.message}`, { cause: error });
  }
}

const {
  versions: SHOW_SCHEMA_VERSIONS,
  latestVersion: LATEST_SHOW_SCHEMA_VERSION,
  baseUrl: SHOW_SCHEMA_BASE_URL,
  files: SHOW_SCHEMA_FILES,
} = loadSchemaRegistry();

function showSchemaUrl(version) {
  return `${SHOW_SCHEMA_BASE_URL}${showSchemaFile(version)}`;
}

function formatShowSchemaRange(separator = '–') {
  return `v${SHOW_SCHEMA_VERSIONS[0]}${separator}v${LATEST_SHOW_SCHEMA_VERSION}`;
}

module.exports = {
  SHOW_SCHEMA_VERSIONS,
  LATEST_SHOW_SCHEMA_VERSION,
  SHOW_SCHEMA_BASE_URL,
  SHOW_SCHEMA_FILES,
  showSchemaFile,
  showSchemaUrl,
  formatShowSchemaRange,
  loadSchemaRegistry,
};
