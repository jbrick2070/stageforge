import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';
import {
  SHOW_SCHEMA_VERSIONS,
  LATEST_SHOW_SCHEMA_VERSION,
  SHOW_SCHEMA_FILES,
  SHOW_SCHEMA_BASE_URL,
} from '../src/schemas/registry.ts';

const ALLOWED_LICENSES = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Apache-2.0']);

export function readLicenseField(info) {
  if (typeof info.license === 'string' && info.license.trim()) return info.license.trim();
  if (info.license && typeof info.license === 'object' && typeof info.license.type === 'string' && info.license.type.trim()) {
    return info.license.type.trim();
  }
  if (Array.isArray(info.licenses)) {
    const types = info.licenses.map((l) => (typeof l === 'string' ? l : l?.type)).filter((t) => typeof t === 'string' && t.trim());
    if (types.length) return types.join(' AND ');
  }
  return 'UNKNOWN';
}

/** Validate a simple SPDX expression (parentheses, AND, OR, single IDs) against ALLOWED_LICENSES. */
export function isPermissiveSpdx(expression) {
  if (typeof expression !== 'string' || !expression.trim()) return false;
  const tokens = expression.match(/\(|\)|[^\s()]+/g);
  if (!tokens || !tokens.length) return false;
  let pos = 0;
  function parseOr() {
    let ok = parseAnd();
    while (tokens[pos] === 'OR') {
      pos++;
      const right = parseAnd();
      ok = ok || right;
    }
    return ok;
  }
  function parseAnd() {
    let ok = parsePrimary();
    while (tokens[pos] === 'AND') {
      pos++;
      const right = parsePrimary();
      ok = ok && right;
    }
    return ok;
  }
  function parsePrimary() {
    const tok = tokens[pos++];
    if (!tok) throw new Error('Unexpected end of SPDX expression');
    if (tok === '(') {
      const inner = parseOr();
      if (tokens[pos++] !== ')') throw new Error('Unclosed parenthesis in SPDX expression');
      return inner;
    }
    if (tok === ')' || tok === 'AND' || tok === 'OR' || tok === 'WITH') {
      throw new Error(`Unexpected token "${tok}" in SPDX expression`);
    }
    if (tokens[pos] === 'WITH') {
      // Do not blindly allow unknown license exceptions.
      return false;
    }
    return ALLOWED_LICENSES.has(tok);
  }
  try {
    const result = parseOr();
    return result && pos === tokens.length;
  } catch {
    return false;
  }
}

async function resolvePackageDir(name, fromDir, rootDir) {
  let current = path.resolve(fromDir);
  const stop = path.resolve(rootDir);
  while (true) {
    const candidate = path.join(current, 'node_modules', ...name.split('/'));
    try {
      const info = JSON.parse(await readFile(path.join(candidate, 'package.json'), 'utf8'));
      return { dir: candidate, info };
    } catch {
      if (current === stop) return undefined;
      const parent = path.dirname(current);
      if (parent === current) return undefined;
      current = parent;
    }
  }
}

const asciiCompare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function sha256NormalizedText(text) {
  return createHash('sha256').update(text.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}

/**
 * Verify the capture muxers and GLB codecs against their manifests. Text hashes
 * normalize line endings across platforms. Binary hashes cover the exact bytes.
 */
export async function verifyVendoredLicenses(rootDir, { requireManifests = false } = {}) {
  const muxers = await verifyVendorManifest(rootDir, 'src/capture/vendor', { requireManifests });
  const basis = await verifyVendorManifest(rootDir, 'src/engine/vendor/basis', {
    requireManifests,
    licenseDirRel: 'public/licenses',
    documentation: ['README.md'],
  });
  return [...muxers, ...basis];
}

async function verifyVendorManifest(rootDir, vendorDirRel, {
  requireManifests, licenseDirRel = vendorDirRel, documentation = [],
}) {
  const vendorDir = path.resolve(rootDir, vendorDirRel);
  let dirEntries;
  try {
    dirEntries = await readdir(vendorDir, { withFileTypes: true });
  } catch (err) {
    if (err?.code === 'ENOENT' && !requireManifests) return [];
    throw err;
  }

  const manifestPath = path.join(vendorDir, 'manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch (err) {
    throw new Error(`Missing or invalid vendored license manifest at ${vendorDirRel}/manifest.json: ${err?.message ?? err}`);
  }
  if (!manifest || manifest.schemaVersion !== 1 || !Array.isArray(manifest.entries) || manifest.entries.length === 0) {
    throw new Error(`Vendored license manifest ${vendorDirRel}/manifest.json must declare schemaVersion 1 and non-empty entries.`);
  }

  const allowedNames = new Set(['manifest.json', ...documentation]);
  const verified = [];

  for (const entry of manifest.entries) {
    const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
    const version = typeof entry?.version === 'string' ? entry.version.trim() : '';
    const license = typeof entry?.license === 'string' ? entry.license.trim() : '';
    const licenseFile = typeof entry?.licenseFile === 'string' ? entry.licenseFile.trim() : '';
    if (!name || !version || !licenseFile || !Array.isArray(entry?.files) || entry.files.length === 0) {
      throw new Error(`Invalid vendored manifest entry in ${vendorDirRel}/manifest.json.`);
    }
    if (!isPermissiveSpdx(license)) {
      throw new Error(`Refusing to vendor ${name}@${version} with non-permissive licence "${license}".`);
    }
    if (licenseFile.includes('/') || licenseFile.includes('\\') || licenseFile.includes('..')) {
      throw new Error(`Invalid vendored licenseFile path "${licenseFile}" for ${name}@${version}.`);
    }
    if (licenseDirRel === vendorDirRel) allowedNames.add(licenseFile);
    const rawLicenseText = await readFile(path.resolve(rootDir, licenseDirRel, licenseFile), 'utf8');
    const licenseText = rawLicenseText.trim();
    if (!licenseText) {
      throw new Error(`Empty vendored license file "${licenseFile}" for ${name}@${version}.`);
    }
    const expectedLicenseHash = typeof entry?.licenseSha256 === 'string' ? entry.licenseSha256.trim().toLowerCase() : '';
    if (!/^[0-9a-f]{64}$/.test(expectedLicenseHash)) {
      throw new Error(`Missing or invalid licenseSha256 for ${name}@${version} in ${vendorDirRel}/manifest.json.`);
    }
    const actualLicenseHash = sha256NormalizedText(rawLicenseText);
    if (actualLicenseHash !== expectedLicenseHash) {
      throw new Error(
        `SHA-256 mismatch for vendored license ${licenseDirRel}/${licenseFile} (${name}@${version}): expected ${expectedLicenseHash}, got ${actualLicenseHash}.`,
      );
    }

    for (const fileSpec of entry.files) {
      const rel = typeof fileSpec?.path === 'string' ? fileSpec.path.trim() : '';
      const expectedHash = typeof fileSpec?.sha256 === 'string' ? fileSpec.sha256.trim().toLowerCase() : '';
      const binary = fileSpec?.binary ?? false;
      if (!rel || rel.includes('/') || rel.includes('\\') || rel.includes('..') || !/^[0-9a-f]{64}$/.test(expectedHash) || typeof binary !== 'boolean') {
        throw new Error(`Invalid vendored file spec in ${vendorDirRel}/manifest.json for ${name}@${version}.`);
      }
      allowedNames.add(rel);
      const bytes = await readFile(path.join(vendorDir, rel));
      const actualHash = binary ? createHash('sha256').update(bytes).digest('hex') : sha256NormalizedText(bytes.toString('utf8'));
      if (actualHash !== expectedHash) {
        throw new Error(
          `SHA-256 mismatch for vendored file ${vendorDirRel}/${rel} (${name}@${version}): expected ${expectedHash}, got ${actualHash}.`,
        );
      }
    }

    verified.push({ name, version, license, texts: [licenseText] });
  }

  for (const dirent of dirEntries) {
    if (!dirent.isFile() || !allowedNames.has(dirent.name)) {
      throw new Error(`Unmanifested entry "${dirent.name}" found in ${vendorDirRel}/. Add it to manifest.json with a permissive SPDX license or remove it.`);
    }
  }

  return verified;
}

/**
 * Licence texts of every runtime dependency Vite bundles into the renderer (the production
 * dependency tree), so the desktop build carries the notices MIT, ISC, BSD and Apache-2.0 require.
 */
export async function thirdPartyNotices(rootDir, options) {
  const resolvedRoot = path.resolve(rootDir);
  const pkg = JSON.parse(await readFile(path.join(resolvedRoot, 'package.json'), 'utf8'));
  const seen = new Map();
  const visit = async (name, fromDir, optional = false) => {
    const found = await resolvePackageDir(name, fromDir, resolvedRoot);
    if (!found) {
      if (optional) return;
      throw new Error(`Cannot write third-party notices: ${name} is not installed (run npm ci).`);
    }
    const { dir, info } = found;
    const key = `${info.name || name}@${info.version}`;
    if (seen.has(key)) return;
    const license = readLicenseField(info);
    if (!isPermissiveSpdx(license)) {
      throw new Error(`Refusing to bundle ${key} with non-permissive licence "${license}".`);
    }
    // LICENSE, LICENCE.md, LICENSE-MIT, COPYING, NOTICE… (skip directories like licenses/)
    const entries = await readdir(dir, { withFileTypes: true });
    const files = entries
      .filter((entry) => entry.isFile() && /^(licen[cs]e|copying|notice)/i.test(entry.name))
      .map((entry) => entry.name)
      .sort(asciiCompare);
    const texts = await Promise.all(files.map((file) => readFile(path.join(dir, file), 'utf8')));
    seen.set(key, { name: info.name || name, version: info.version, license, texts });
    const optionalDeps = new Set(Object.keys(info.optionalDependencies ?? {}));
    for (const dependency of Object.keys(info.dependencies ?? {})) {
      await visit(dependency, dir, optionalDeps.has(dependency));
    }
  };
  const rootOptional = new Set(Object.keys(pkg.optionalDependencies ?? {}));
  for (const name of Object.keys(pkg.dependencies ?? {})) {
    await visit(name, resolvedRoot, rootOptional.has(name));
  }
  const vendored = await verifyVendoredLicenses(resolvedRoot, options);
  for (const entry of vendored) {
    const key = `vendor:${entry.name}@${entry.version}`;
    if (!seen.has(key)) seen.set(key, entry);
  }
  const sections = [...seen.values()]
    .sort((a, b) => asciiCompare(a.name, b.name) || asciiCompare(a.version, b.version))
    .map((entry) =>
      `${'='.repeat(78)}\n${entry.name} ${entry.version} — ${entry.license}\n${'='.repeat(78)}\n\n` +
      (entry.texts.length ? entry.texts.map((text) => text.trim()).join('\n\n') : `Licensed under ${entry.license}. No licence file is published with this package.`));
  return `StageForge ${pkg.version} bundles the following third-party software.\n\n${sections.join('\n\n')}\n`;
}

const source = path.dirname(fileURLToPath(import.meta.url));

export async function prepareDesktop(app = path.join(source, 'build', 'app')) {
  const root = path.resolve(source, '..');
  const schemaDir = path.join(root, 'src', 'schemas');
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const { version, license } = pkg;
  const manifest = {
    name: 'stageforge',
    productName: 'StageForge',
    version,
    description: 'Concert stage, lighting and show designer',
    author: 'StageForge contributors',
    license,
    main: 'main.cjs',
  };
  await mkdir(app, { recursive: true });
  await Promise.all([
    writeFile(path.join(app, 'package.json'), JSON.stringify(manifest, null, 2) + '\n'),
    copyFile(path.join(source, 'main.cjs'), path.join(app, 'main.cjs')),
    copyFile(path.join(source, 'protocol.cjs'), path.join(app, 'protocol.cjs')),
    copyFile(path.join(source, 'dmx-packets.cjs'), path.join(app, 'dmx-packets.cjs')),
    copyFile(path.join(source, 'dmx-sender.cjs'), path.join(app, 'dmx-sender.cjs')),
    copyFile(path.join(source, 'dmx-ipc.cjs'), path.join(app, 'dmx-ipc.cjs')),
    copyFile(path.join(source, 'osc-packets.cjs'), path.join(app, 'osc-packets.cjs')),
    copyFile(path.join(source, 'artnet-rx.cjs'), path.join(app, 'artnet-rx.cjs')),
    copyFile(path.join(source, 'artnet-input.cjs'), path.join(app, 'artnet-input.cjs')),
    copyFile(path.join(source, 'sacn-input.cjs'), path.join(app, 'sacn-input.cjs')),
    copyFile(path.join(source, 'psn-input.cjs'), path.join(app, 'psn-input.cjs')),
    copyFile(path.join(source, 'mvr-xchange.cjs'), path.join(app, 'mvr-xchange.cjs')),
    copyFile(path.join(source, 'quit-drain.cjs'), path.join(app, 'quit-drain.cjs')),
    copyFile(path.join(source, 'document-files.cjs'), path.join(app, 'document-files.cjs')),
    copyFile(path.join(source, 'export-stream.cjs'), path.join(app, 'export-stream.cjs')),
    copyFile(path.join(source, 'window-state.cjs'), path.join(app, 'window-state.cjs')),
    copyFile(path.join(source, 'release-check.cjs'), path.join(app, 'release-check.cjs')),
    copyFile(path.join(source, 'show-control-service.cjs'), path.join(app, 'show-control-service.cjs')),
    copyFile(path.join(source, 'show-control-ipc.cjs'), path.join(app, 'show-control-ipc.cjs')),
    copyFile(path.join(source, 'viewer-ipc.cjs'), path.join(app, 'viewer-ipc.cjs')),
    copyFile(path.join(source, 'capture-permissions.cjs'), path.join(app, 'capture-permissions.cjs')),
    copyFile(path.join(source, 'output-interlock.cjs'), path.join(app, 'output-interlock.cjs')),
    copyFile(path.join(source, 'ai-bridge-tools.cjs'), path.join(app, 'ai-bridge-tools.cjs')),
    copyFile(path.join(source, 'ai-bridge-service.cjs'), path.join(app, 'ai-bridge-service.cjs')),
    copyFile(path.join(source, 'ai-bridge-ipc.cjs'), path.join(app, 'ai-bridge-ipc.cjs')),
    copyFile(path.join(source, 'ai-helper.cjs'), path.join(app, 'ai-helper.cjs')),
    copyFile(path.join(source, 'schema-registry.cjs'), path.join(app, 'schema-registry.cjs')),
    ...SHOW_SCHEMA_FILES.map((file) => copyFile(path.join(schemaDir, file), path.join(app, file))),
    copyFile(path.join(source, 'preload.cjs'), path.join(app, 'preload.cjs')),
    copyFile(path.join(source, 'resources', 'icon.png'), path.join(app, 'icon.png')),
    copyFile(path.join(root, 'LICENSE'), path.join(app, 'LICENSE')),
    thirdPartyNotices(root, { requireManifests: true }).then((text) => writeFile(path.join(app, 'THIRD_PARTY_NOTICES.txt'), text)),
  ]);
  await viteBuild({
    configFile: false,
    logLevel: 'warn',
    ssr: {
      target: 'node',
      noExternal: true,
    },
    build: {
      ssr: true,
      outDir: app,
      emptyOutDir: false,
      copyPublicDir: false,
      minify: false,
      rolldownOptions: {
        input: {
          'mcp-sdk': path.join(source, 'mcp-sdk-entry.mjs'),
          'psn-protocol': path.join(root, 'src', 'tracking', 'psnProtocol.ts'),
          'mvr-xchange-protocol': path.join(source, 'mvr-xchange-protocol-entry.mjs'),
        },
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs',
        },
      },
    },
  });
  const schemaRegistry = {
    versions: SHOW_SCHEMA_VERSIONS,
    latestVersion: LATEST_SHOW_SCHEMA_VERSION,
    baseUrl: SHOW_SCHEMA_BASE_URL,
    files: SHOW_SCHEMA_FILES,
  };
  await writeFile(path.join(app, 'schema-registry.json'), JSON.stringify(schemaRegistry, null, 2) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await prepareDesktop();
}
