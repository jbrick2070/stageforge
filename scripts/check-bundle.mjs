import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST_DIR = resolve(process.argv[2] ?? 'dist');
const XR_HTML_PATH = join(DIST_DIR, 'xr-show.html');

// Pre-split baseline (commit eda81aa): 2,441,403 B raw / 589,853 B gzip across 28 chunks
// (contained all 21 show schemas in a 1,226,292 B shared chunk).
// Post-split measured baseline: 1,851,720 B raw / 552,613 B gzip (~590 KB raw shaved).
// Budget below is locked to measured post-split static closure + ~5% headroom.
const XR_STARTUP_MAX_RAW_BYTES = 1_950_000;

const SCHEMA_MARKER_RE = /(?:["']?\$defs["']?\s*:|show-v(?:1|20|21)\.schema\.json)/;

const FORBIDDEN_MARKERS = [
  { label: 'JSON Schema ($defs / show-v*.schema.json)', pattern: SCHEMA_MARKER_RE },
  { label: 'TransformControls addon', pattern: /\bTransformControls\b/ },
];

function extractHtmlAssetRefs(html) {
  const refs = [];
  const tagRe = /<(?:script|link)\b[^>]*>/gi;
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    const tag = match[0];
    const isModuleScript = /^<script\b/i.test(tag) && /\bsrc\s*=\s*["']([^"']+)["']/i.test(tag);
    const isModulePreload = /^<link\b/i.test(tag) && /\brel\s*=\s*["'](?:modulepreload|stylesheet)["']/i.test(tag) && /\bhref\s*=\s*["']([^"']+)["']/i.test(tag);
    if (isModuleScript) {
      refs.push(tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i)[1]);
    } else if (isModulePreload) {
      refs.push(tag.match(/\bhref\s*=\s*["']([^"']+)["']/i)[1]);
    }
  }
  return refs;
}

function normalizeDistAssetPath(ref) {
  const cleaned = ref.split('?')[0].split('#')[0];
  const assetsIdx = cleaned.indexOf('assets/');
  if (assetsIdx === -1) return null;
  return cleaned.slice(assetsIdx);
}

function extractStaticJsImports(code) {
  const imports = [];
  // Matches minified and unminified static ESM import / export-from forms (excludes dynamic import(...)):
  // e.g. `import{a as b}from"./x.js"`, `import {a} from "./y.js"`, `import"./z.js"`, `export{a}from"./w.js"`
  const staticImportRe = /(?:\bimport|\bexport)\s*(?:[^'"()]*?\bfrom\s*)?["'](\.{1,2}\/[^"']+\.js)["']/g;
  let match;
  while ((match = staticImportRe.exec(code)) !== null) {
    imports.push(match[1]);
  }
  return imports;
}

if (!existsSync(XR_HTML_PATH)) {
  console.error(`Missing built XR shell: ${XR_HTML_PATH}. Run npm run build:web first.`);
  process.exit(1);
}

const xrHtml = readFileSync(XR_HTML_PATH, 'utf8');
const initialRefs = extractHtmlAssetRefs(xrHtml);
const queue = [];
const visited = new Set();

for (const ref of initialRefs) {
  const rel = normalizeDistAssetPath(ref);
  if (rel && !visited.has(rel)) {
    visited.add(rel);
    queue.push(rel);
  }
}

let totalRaw = 0;
let totalGzip = 0;
let jsChunkCount = 0;
const violations = [];

while (queue.length > 0) {
  const rel = queue.shift();
  const abs = join(DIST_DIR, rel);
  if (!existsSync(abs)) {
    violations.push(`Missing referenced asset on disk: ${rel}`);
    continue;
  }
  const buf = readFileSync(abs);
  totalRaw += buf.byteLength;
  totalGzip += gzipSync(buf).byteLength;

  if (rel.endsWith('.js')) {
    jsChunkCount += 1;
    const text = buf.toString('utf8');
    for (const marker of FORBIDDEN_MARKERS) {
      if (marker.pattern.test(text)) {
        violations.push(`Forbidden marker (${marker.label}) found in XR static startup chunk: ${rel}`);
      }
    }
    for (const spec of extractStaticJsImports(text)) {
      const targetRel = join(dirname(rel), spec).replace(/\\/g, '/');
      if (!visited.has(targetRel)) {
        visited.add(targetRel);
        queue.push(targetRel);
      }
    }
  }
}

if (jsChunkCount === 0) {
  violations.push('No JS startup chunks found in dist/xr-show.html.');
}

// Verify offline SW precache still includes the lazy custom-walk verifier + schemas.
const swPath = join(DIST_DIR, 'sw.js');
if (existsSync(swPath)) {
  const swSource = readFileSync(swPath, 'utf8');
  const match = /^const STAGEFORGE_PWA = (.+);/m.exec(swSource);
  if (!match) {
    violations.push('dist/sw.js missing STAGEFORGE_PWA metadata.');
  } else {
    const settings = JSON.parse(match[1]);
    const xrPrecacheSet = new Set(settings.xrPrecache);
    const xrPrecacheJs = settings.xrPrecache.filter((p) => p.endsWith('.js'));
    const verifierChunk = xrPrecacheJs.find((rel) => /(?:^|\/)xrHandoffVerify-[^/]+\.js$/.test(rel));
    if (!verifierChunk) {
      violations.push('dist/sw.js xrPrecache is missing the lazy xrHandoffVerify chunk.');
    } else {
      const verifierQueue = [verifierChunk];
      const verifierVisited = new Set([verifierChunk]);
      let foundDeferredSchema = false;
      while (verifierQueue.length > 0) {
        const rel = verifierQueue.shift();
        if (!xrPrecacheSet.has(rel)) {
          violations.push(`dist/sw.js xrPrecache is missing transitive dependency of xrHandoffVerify: ${rel}`);
          continue;
        }
        const abs = join(DIST_DIR, rel);
        if (!existsSync(abs)) {
          violations.push(`dist/sw.js xrPrecache references missing file on disk: ${rel}`);
          continue;
        }
        const text = readFileSync(abs, 'utf8');
        if (SCHEMA_MARKER_RE.test(text)) foundDeferredSchema = true;
        for (const spec of extractStaticJsImports(text)) {
          const targetRel = join(dirname(rel), spec).replace(/\\/g, '/');
          if (!verifierVisited.has(targetRel)) {
            verifierVisited.add(targetRel);
            verifierQueue.push(targetRel);
          }
        }
      }
      if (!foundDeferredSchema) {
        violations.push('dist/sw.js xrPrecache xrHandoffVerify closure does not include the show schema validator.');
      }
    }
  }
}

console.log(
  `XR static startup closure: ${visited.size} assets (${jsChunkCount} JS), `
  + `${totalRaw.toLocaleString('en-US')} B raw / ${totalGzip.toLocaleString('en-US')} B gzip `
  + `(budget: ${XR_STARTUP_MAX_RAW_BYTES.toLocaleString('en-US')} B raw)`,
);

if (totalRaw > XR_STARTUP_MAX_RAW_BYTES) {
  violations.push(
    `XR static startup raw size ${totalRaw.toLocaleString('en-US')} B exceeds budget ${XR_STARTUP_MAX_RAW_BYTES.toLocaleString('en-US')} B.`,
  );
}

if (violations.length > 0) {
  for (const v of violations) console.error(`ERROR: ${v}`);
  process.exit(1);
}
console.log('XR bundle guard: PASS');
