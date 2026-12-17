import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { XR_LAZY_PRECACHE_MODULES } from './xr-lazy-modules.mjs';

let distArg = 'dist';
let expectBase = null;
for (let i = 2; i < process.argv.length; i += 1) {
  const arg = process.argv[i];
  if (arg === '--expect-base') {
    const next = process.argv[i + 1];
    if (!next || next.startsWith('--')) {
      console.error('Missing value for --expect-base.');
      process.exit(1);
    }
    expectBase = next;
    i += 1;
  } else if (arg.startsWith('--expect-base=')) {
    expectBase = arg.slice('--expect-base='.length);
    if (!expectBase) {
      console.error('Missing value for --expect-base.');
      process.exit(1);
    }
  } else if (arg.startsWith('--')) {
    console.error(`Unknown option: ${arg}`);
    process.exit(1);
  } else {
    distArg = arg;
  }
}

const DIST_DIR = resolve(distArg);
const XR_HTML_PATH = join(DIST_DIR, 'xr-show.html');
const INDEX_HTML_PATH = join(DIST_DIR, 'index.html');

// Pre-split baseline (commit eda81aa): 2,441,403 B raw / 589,853 B gzip across 28 chunks
// (contained all 21 show schemas in a 1,226,292 B shared chunk).
// Wave C3 runtime DI diet (OrbitControls, post stack, DetailedHumans, stageGlb, userGlb, renderProbe split):
// measured <= 1,850,000 B raw; locked at 1,870,000 B raw across Wave C3-C5.
const XR_STARTUP_MAX_RAW_BYTES = 1_870_000;

const SCHEMA_MARKER_RE = /(?:["']?\$defs["']?\s*:|show-v\d+\.schema\.json)/;

const D4_FORBIDDEN_MARKERS = [
  { label: 'D4 Saved Shots storage key', pattern: /stageforge\.shots\.v1/ },
  { label: 'D4 Real-Time Recording probe', pattern: /video\/mp4;codecs=avc1\.42E01E,mp4a\.40\.2/ },
  { label: 'D4 Still Capture module', pattern: /Exceeds GPU MAX_TEXTURE_SIZE/ },
  { label: 'D4 Realtime Recorder module', pattern: /Stage viewport is not ready for recording/ },
  { label: 'D4 Capture Session coordinator', pattern: /Another capture or recording is already active/ },
];

// EL1: Wave E lazy modules (Cinematic depth pipeline, Contact AO, Hero Shadows, Offline Exporter, Camera Track UI)
// must stay strictly out of BOTH `xr-show.html` and `index.html` static startup closures.
const E_FORBIDDEN_MARKERS = [
  { label: 'Wave E Cinematic Pipeline sentinel', pattern: /stageforge\.cinematic\.pipeline\.v1/ },
  { label: 'Wave E Depth-Aware FX hook', pattern: /sf\.depthfx/ },
  { label: 'Wave E Contact AO sentinel', pattern: /stageforge\.contactAo\.v1/ },
  { label: 'Wave E Hero Shadows sentinel', pattern: /stageforge\.heroShadows\.v1/ },
  { label: 'Wave E WebCodecs VideoEncoder', pattern: /\bVideoEncoder\b/ },
  { label: 'Wave E WebCodecs AudioEncoder', pattern: /\bAudioEncoder\b/ },
  { label: 'Wave E Offline Audio analyzer sentinel', pattern: /stageforge\.offlineAudio\.v1/ },
  { label: 'Wave E Offline Session sentinel', pattern: /stageforge\.offlineSession\.v1/ },
  { label: 'Wave E Vendored Muxer sentinel', pattern: /stageforge\.vendor\.(?:mp4|webm)Muxer/ },
  { label: 'Auto quality governor sentinel', pattern: /stageforge\.autoQuality\.v1/ },
];

// FL2/FL13: Wave F spectacle core, authoring API, importers and the Spectacle builder UI are lazy: 0 B of their code
// (and no worker/worklet URL pointing at them) may appear in EITHER the xr-show.html or the index.html startup closure.
const F_FORBIDDEN_MARKERS = [
  { label: 'Wave F spectacle runtime sentinel', pattern: /stageforge\.spectacle\.runtime\.v1/ },
  { label: 'Wave F spectacle edit sentinel', pattern: /stageforge\.spectacle\.edit\.v1/ },
  { label: 'Wave F CSV importer sentinel', pattern: /stageforge\.import\.csv\.v1/ },
  { label: 'Wave F Spectacle builder banner', pattern: /NOT A FIRING \/ FLIGHT SYSTEM/ },
  { label: 'Wave F3 fireworks sentinel', pattern: /stageforge\.spectacle\.fireworks\.v1/ },
  { label: 'Wave F3 Finale3D importer sentinel', pattern: /stageforge\.import\.finale3d\.v1/ },
  { label: 'Wave F3 acoustics sentinel', pattern: /stageforge\.spectacle\.acoustics\.v1/ },
  { label: 'Wave F4 drone swarm sentinel', pattern: /stageforge\.spectacle\.drones\.v1/ },
  { label: 'Wave F4 Skybrush importer sentinel', pattern: /stageforge\.import\.skybrush\.v1/ },
  { label: 'Wave F4 drone CSV importer sentinel', pattern: /stageforge\.import\.droneCsv\.v1/ },
  { label: 'Wave F4 .sf-trajectory codec magic', pattern: /SFTJ/ },
  { label: 'Wave F5 Audio LTC sentinel', pattern: /stageforge\.ltc\.v1/ },
  { label: 'Wave F6 Lagoon venue sentinel', pattern: /stageforge\.spectacle\.venue\.v1/ },
  { label: 'Wave F6 Lagoon flagship show sentinel', pattern: /stageforge\.spectacle\.show\.v1/ },
  { label: 'Wave G TimelineOverview sentinel', pattern: /stageforge\.ui\.timelineOverview\.v1/ },
];

const GEAR_MARKER = { label: 'Look 3 stock gear loader or assembly', pattern: /Invalid gear housing mesh|stock-scenery-tint/ };
const STAGE_DETAIL_MARKER = { label: 'Look 2 Studio stage detail', pattern: /brushed-truss-v1/ };
const PRODUCTION_TEMPLATE_MARKER = { label: 'D6 Production Template sentinel', pattern: /stageforge\.productionTemplate\.v1/ };
const CABLE_BOOK_MARKER = { label: 'G1/G2/G3 Cable Book sentinel', pattern: /stageforge\.cable(?:Book|Diagnostics|Schedule|Diagrams)\.v1/ };
const AV_MARKER = { label: 'Wave N/O AV lazy sentinel', pattern: /stageforge\.av\.(?:validate|projectors|mapping|runtime|pip|frustums|liveCapture|pixelMap)\.v1/ };
const FORBIDDEN_MARKERS = [
  { label: 'JSON Schema ($defs / show-v*.schema.json)', pattern: SCHEMA_MARKER_RE },
  { label: 'TransformControls addon', pattern: /\bTransformControls\b/ },
  { label: 'Wave E OfflineAudioContext (XR closure)', pattern: /\bOfflineAudioContext\b/ },
  GEAR_MARKER,
  STAGE_DETAIL_MARKER,
  PRODUCTION_TEMPLATE_MARKER,
  CABLE_BOOK_MARKER,
  AV_MARKER,
  ...D4_FORBIDDEN_MARKERS,
  ...E_FORBIDDEN_MARKERS,
  ...F_FORBIDDEN_MARKERS,
];

const D4_LAZY_CHUNK_RE = /(?:CaptureExportModal|captureSession|stillCapture|realtimeRecorder|recordingCapabilities|savedShots)/i;
const E_LAZY_CHUNK_RE = /(?:cinematicPipeline|contactAoPass|contactAo|heroShadows|fxLayerSplit|depthAwareFx|offlineExport|offlineAudio|offlineClock|offlineSession|codecProbe|mp4Muxer|webmMuxer|cameraTrackPanel)/i;
const GEAR_LAZY_CHUNK_RE = /(?:^|\/)(?:gearModels|gearAssemblies)-[^/]+\.js$/i;
const PRODUCTION_TEMPLATE_LAZY_CHUNK_RE = /(?:^|\/)productionTemplate-[^/]+\.js$/i;
const CABLE_BOOK_LAZY_CHUNK_RE = /(?:^|\/)(?:cableBook|cableDiagnostics|cableSchedule|cableDiagrams|CableBookPanel|CableDiagramView)-[^/]+\.js$/i;
const AV_LAZY_CHUNK_RE = /(?:^|\/)(?:avValidate|avStageValidate|avProjectors|avVideoMapping|avProjectorOverlay3D|avRuntimeHost|avCameraFrustums|avCameraPip|avLiveCapture|avPixelMap|avPixelMapPreview|AvProjectorMappingEditor|AvOutputPreviewModal|AvLiveCaptureDock|AvPixelMapEditor|AvProjectorEditor|AvMappingEditor)-[^/]+\.js$/i;
// `consolePanels` is the shared lazy chunk for the Camera Track + Spectacle builder console tabs.
const F_LAZY_CHUNK_RE = /(?:spectacleRuntime|spectacleHost|spectaclePanelEngine|programScheduler|spectacleEdit|SpectacleBuilderPanel|TimelineOverview|consolePanels|csvReader|roomFlashGovernor|xrAdmission|blackoutGate|ltcDecoder|ltcWorklet|ltcWorkletProcessor|ltcHostClock|ltcTrackMap|LtcEditor|flameSystem|fountainSystem|flameShader|waterShader|fountainPatterns|flameRxPreview|emitterDepthHook|FlameFountainEditor|fireworkSystem|fireworkShader|shellCompiler|effectLibrary|finale3dImport|boomBank|boomMix|FireworksEditor|droneSwarm|sfTrajectory|formationPlanner|clearanceQa|clearanceWorker|clearanceRunner|formationWorker|formationRunner|skybrushSpec|skybrushImport|boundedZip|droneCsvImport|droneImportCommon|droneImportWorker|droneImportRunner|DroneEditor|lagoonVenue|lagoonShow)/i;
const INDEX_SCHEMA_CHUNK_RE = /(?:^|\/)showFile-[^/]+\.js$/;
const PER_VERSION_SCHEMA_CHUNK_RE = /(?:^|\/)show-v(\d+)\.schema-[^/]+\.js$/;
const INDEX_SCHEMA_DEFS_RE = /["']?\$defs["']?\s*:/;

// Worker / worklet URLs are not static imports, so scan for them explicitly
// (`new URL("./x.js", import.meta.url)`, `new Worker("x.js")`, `audioWorklet.addModule("x.js")`).
function extractWorkerUrls(code) {
  const urls = [];
  const res = [
    /new\s+URL\(\s*["'`]([^"'`]+\.js)["'`]\s*,\s*import\.meta\.url\s*\)/g,
    /new\s+(?:Shared)?Worker\(\s*["'`]([^"'`]+\.js)["'`]/g,
    /\baddModule\(\s*["'`]([^"'`]+\.js)["'`]/g,
  ];
  for (const re of res) {
    let match;
    while ((match = re.exec(code)) !== null) urls.push(match[1]);
  }
  return urls;
}

function checkWaveFWorkerUrls(text, rel, closureLabel, violations) {
  for (const url of extractWorkerUrls(text)) {
    if (F_LAZY_CHUNK_RE.test(url)) {
      violations.push(`Wave F worker/worklet URL (${url}) referenced from ${closureLabel} static startup chunk: ${rel}`);
    }
  }
}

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

function extractDynamicJsImports(code) {
  const imports = [];
  const dynamicImportRe = /\bimport\s*\(\s*["'`](.{1,2}\/[^"'`]+\.js)["'`]\s*\)/g;
  let match;
  while ((match = dynamicImportRe.exec(code)) !== null) {
    imports.push(match[1]);
  }
  return imports;
}

function extractAllHtmlAssetRefs(html) {
  const refs = [];
  const tagRe = /<(?:script|link)\b[^>]*>/gi;
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    const tag = match[0];
    if (/^<script\b/i.test(tag)) {
      const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
      if (src) refs.push({ kind: 'script', ref: src });
    } else if (/^<link\b/i.test(tag)) {
      const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
      if (href) refs.push({ kind: 'link', ref: href });
    }
  }
  return refs;
}

function normalizeExpectedBase(raw) {
  let normalized = raw.trim();
  if (normalized === './' || normalized === '.') return './';
  if (!normalized.startsWith('/')) normalized = `/${normalized}`;
  if (!normalized.endsWith('/')) normalized = `${normalized}/`;
  return normalized;
}

function checkHtmlBasePaths(fileName, htmlPath, expectedBase, violations) {
  if (!existsSync(htmlPath)) {
    violations.push(`Missing built HTML shell for base-path check: ${fileName}`);
    return;
  }
  const html = readFileSync(htmlPath, 'utf8');
  const entries = extractAllHtmlAssetRefs(html);
  let scriptCount = 0;
  let linkCount = 0;
  for (const { kind, ref } of entries) {
    if (/^(?:https?:|data:|mailto:|javascript:|#)/i.test(ref)) continue;
    if (kind === 'script') scriptCount += 1;
    if (kind === 'link') linkCount += 1;
    if (ref.startsWith('//') || !ref.startsWith(expectedBase)) {
      violations.push(
        `${fileName} asset "${ref}" does not start with expected base "${expectedBase}".`,
      );
      continue;
    }
    const rel = ref.slice(expectedBase.length).split('?')[0].split('#')[0];
    if (!rel) continue;
    const abs = join(DIST_DIR, rel);
    if (!existsSync(abs)) {
      violations.push(`${fileName} references missing dist asset "${rel}" (from "${ref}").`);
    }
  }
  if (scriptCount === 0) violations.push(`${fileName} contains no local <script src> tags.`);
  if (linkCount === 0) violations.push(`${fileName} contains no local <link href> tags.`);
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
const closureEntries = [];
const violations = [];

while (queue.length > 0) {
  const rel = queue.shift();
  const abs = join(DIST_DIR, rel);
  if (!existsSync(abs)) {
    violations.push(`Missing referenced asset on disk: ${rel}`);
    continue;
  }
  const buf = readFileSync(abs);
  const gz = gzipSync(buf).byteLength;
  totalRaw += buf.byteLength;
  totalGzip += gz;
  closureEntries.push({
    path: rel,
    rawBytes: buf.byteLength,
    gzipBytes: gz,
    sha256: createHash('sha256').update(buf).digest('hex'),
  });

  if (rel.endsWith('.js')) {
    jsChunkCount += 1;
    const text = buf.toString('utf8');
    for (const marker of FORBIDDEN_MARKERS) {
      if (marker.pattern.test(text)) {
        violations.push(`Forbidden marker (${marker.label}) found in XR static startup chunk: ${rel}`);
      }
    }
    checkWaveFWorkerUrls(text, rel, 'xr-show.html', violations);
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

// Verify offline SW precache includes every declared lazy XR module and its transitive static closure,
// while ensuring none of those lazy modules leaked into the static xr-show.html startup graph.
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
    for (const lazyMod of XR_LAZY_PRECACHE_MODULES) {
      const lazyChunk = xrPrecacheJs.find((rel) => lazyMod.chunkPattern.test(rel));
      if (!lazyChunk) {
        violations.push(`dist/sw.js xrPrecache is missing the lazy ${lazyMod.id} chunk.`);
        continue;
      }
      if (visited.has(lazyChunk)) {
        violations.push(`Lazy XR module ${lazyMod.id} (${lazyChunk}) leaked into xr-show.html static startup closure.`);
      }
      const modQueue = [lazyChunk];
      const modVisited = new Set([lazyChunk]);
      let foundDeferredSchema = false;
      while (modQueue.length > 0) {
        const rel = modQueue.shift();
        if (!xrPrecacheSet.has(rel)) {
          violations.push(`dist/sw.js xrPrecache is missing transitive dependency of ${lazyMod.id}: ${rel}`);
          continue;
        }
        const abs = join(DIST_DIR, rel);
        if (!existsSync(abs)) {
          violations.push(`dist/sw.js xrPrecache references missing file on disk: ${rel}`);
          continue;
        }
        const text = readFileSync(abs, 'utf8');
        if (SCHEMA_MARKER_RE.test(text)) foundDeferredSchema = true;
        const followSchemaDynamics = lazyMod.requireDeferredSchema
          && (INDEX_SCHEMA_CHUNK_RE.test(rel) || /(?:^|\/)showSchemaLoaders-[^/]+\.js$/.test(rel));
        const nextSpecs = followSchemaDynamics
          ? [...extractStaticJsImports(text), ...extractDynamicJsImports(text)]
          : extractStaticJsImports(text);
        for (const spec of nextSpecs) {
          const targetRel = join(dirname(rel), spec).replace(/\\/g, '/');
          if (!modVisited.has(targetRel)) {
            modVisited.add(targetRel);
            modQueue.push(targetRel);
          }
        }
      }
      if (lazyMod.requireDeferredSchema && !foundDeferredSchema) {
        violations.push(`dist/sw.js xrPrecache ${lazyMod.id} closure does not include the show schema validator.`);
      }
    }
    const emittedSchemasDir = join(DIST_DIR, 'schemas');
    // Synthetic unit-test fixtures that ship only xr-show.html omit index.html and dist/schemas.
    if (existsSync(join(DIST_DIR, 'index.html')) && !existsSync(emittedSchemasDir)) {
      violations.push('Missing emitted dist/schemas directory; cannot verify per-version schema precache.');
    } else if (existsSync(emittedSchemasDir)) {
      const schemaPattern = /^show-v(\d+)\.schema\.json$/;
      const publicSchemas = readdirSync(emittedSchemasDir).filter(name => schemaPattern.test(name));
      const sourceSchemas = readdirSync(fileURLToPath(new URL('../src/schemas/', import.meta.url)))
        .filter(name => schemaPattern.test(name));
      for (const name of sourceSchemas) {
        if (!publicSchemas.includes(name)) violations.push(`Missing emitted dist/schemas/${name}.`);
      }
      for (const name of publicSchemas) {
        const [, ver] = schemaPattern.exec(name);
        const chunkRe = new RegExp(`(?:^|/)show-v${ver}\\.schema-[^/]+\\.js$`);
        const schemaChunk = xrPrecacheJs.find((rel) => chunkRe.test(rel));
        if (!schemaChunk) {
          violations.push(`dist/sw.js xrPrecache is missing per-version schema chunk for show-v${ver}.schema.json.`);
          continue;
        }
        if (visited.has(schemaChunk)) {
          violations.push(`Per-version schema chunk ${schemaChunk} leaked into xr-show.html static startup closure.`);
        }
        const absSchemaChunk = join(DIST_DIR, schemaChunk);
        if (!existsSync(absSchemaChunk)) {
          violations.push(`dist/sw.js xrPrecache schema chunk missing on disk: ${schemaChunk}`);
        } else if (!SCHEMA_MARKER_RE.test(readFileSync(absSchemaChunk, 'utf8'))) {
          violations.push(`Emitted schema chunk ${schemaChunk} does not carry expected JSON Schema markers.`);
        }
      }
    }
  }
}

console.log(
  `XR static startup closure: ${visited.size} assets (${jsChunkCount} JS), `
  + `${totalRaw.toLocaleString('en-US')} B raw / ${totalGzip.toLocaleString('en-US')} B gzip `
  + `(budget: ${XR_STARTUP_MAX_RAW_BYTES.toLocaleString('en-US')} B raw)`,
);

const sortedContributors = [...closureEntries].sort((a, b) => b.rawBytes - a.rawBytes || a.path.localeCompare(b.path));
const top15 = sortedContributors.slice(0, 15);
const closureReportPath = join(DIST_DIR, 'xr-closure.json');
writeFileSync(
  closureReportPath,
  JSON.stringify({
    schemaVersion: 1,
    budgetRawBytes: XR_STARTUP_MAX_RAW_BYTES,
    totalRawBytes: totalRaw,
    totalGzipBytes: totalGzip,
    headroomBytes: XR_STARTUP_MAX_RAW_BYTES - totalRaw,
    assetCount: visited.size,
    jsChunkCount,
    top15,
    assets: sortedContributors,
  }, null, 2) + '\n',
  'utf8',
);
console.log('Top 15 XR startup closure contributors:');
for (const entry of top15) {
  console.log(`  ${String(entry.rawBytes).padStart(9)} B raw (${String(entry.gzipBytes).padStart(7)} B gz)  ${entry.path}`);
}

if (totalRaw > XR_STARTUP_MAX_RAW_BYTES) {
  violations.push(
    `XR static startup raw size ${totalRaw.toLocaleString('en-US')} B exceeds budget ${XR_STARTUP_MAX_RAW_BYTES.toLocaleString('en-US')} B.`,
  );
}

// DL13: Verify D4 capture / saved-shots code stays 100% lazy (0 B in both index.html and xr-show.html static startup closures).
let indexTotalRaw = null;
let indexNonSchemaRaw = null;
/** Deferred show-schema chunk(s) (`assets/showFile-*.js`) in the index closure; gated separately (M7). */
let indexSchemaRaw = null;
if (existsSync(INDEX_HTML_PATH)) {
  indexTotalRaw = 0;
  indexNonSchemaRaw = 0;
  indexSchemaRaw = 0;
  const idxHtml = readFileSync(INDEX_HTML_PATH, 'utf8');
  const idxQueue = [];
  const idxVisited = new Set();
  for (const ref of extractHtmlAssetRefs(idxHtml)) {
    const rel = normalizeDistAssetPath(ref);
    if (rel && !idxVisited.has(rel)) {
      idxVisited.add(rel);
      idxQueue.push(rel);
    }
  }
  while (idxQueue.length > 0) {
    const rel = idxQueue.shift();
    if (D4_LAZY_CHUNK_RE.test(rel)) {
      violations.push(`D4 lazy capture/shots chunk leaked into index.html static startup closure: ${rel}`);
    }
    if (E_LAZY_CHUNK_RE.test(rel)) {
      violations.push(`Wave E lazy chunk leaked into index.html static startup closure: ${rel}`);
    }
    if (F_LAZY_CHUNK_RE.test(rel)) {
      violations.push(`Wave F lazy chunk leaked into index.html static startup closure: ${rel}`);
    }
    if (GEAR_LAZY_CHUNK_RE.test(rel)) {
      violations.push(`Look 3 gear chunk leaked into index.html static startup closure: ${rel}`);
    }
    if (PRODUCTION_TEMPLATE_LAZY_CHUNK_RE.test(rel)) {
      violations.push(`D6 production template chunk leaked into index.html static startup closure: ${rel}`);
    }
    if (CABLE_BOOK_LAZY_CHUNK_RE.test(rel)) {
      violations.push(`G1 cable book chunk leaked into index.html static startup closure: ${rel}`);
    }
    if (AV_LAZY_CHUNK_RE.test(rel)) {
      violations.push(`Wave N AV lazy chunk leaked into index.html static startup closure: ${rel}`);
    }
    if (PER_VERSION_SCHEMA_CHUNK_RE.test(rel)) {
      violations.push(`Per-version show schema chunk leaked into index.html static startup closure: ${rel}`);
    }
    const abs = join(DIST_DIR, rel);
    if (!existsSync(abs)) {
      violations.push(`Missing index.html startup asset on disk: ${rel}`);
      continue;
    }
    const buf = readFileSync(abs);
    indexTotalRaw += buf.byteLength;
    if (INDEX_SCHEMA_CHUNK_RE.test(rel)) indexSchemaRaw += buf.byteLength;
    else indexNonSchemaRaw += buf.byteLength;
    if (!rel.endsWith('.js')) continue;
    const text = buf.toString('utf8');
    if (INDEX_SCHEMA_DEFS_RE.test(text)) {
      violations.push(`JSON Schema ($defs) leaked into index.html static startup chunk: ${rel}`);
    }
    if (INDEX_SCHEMA_CHUNK_RE.test(rel) && /(?:import\.meta\.env\.SSR|;\s*await\s+[A-Za-z_$][\w$]*\(\s*\)\s*;)/.test(text)) {
      violations.push(`SSR schema auto-preload leaked into client showFile chunk: ${rel}`);
    }
    for (const marker of [...D4_FORBIDDEN_MARKERS, ...E_FORBIDDEN_MARKERS, ...F_FORBIDDEN_MARKERS, GEAR_MARKER, STAGE_DETAIL_MARKER, PRODUCTION_TEMPLATE_MARKER, CABLE_BOOK_MARKER, AV_MARKER]) {
      if (marker.pattern.test(text)) {
        violations.push(`${marker.label} leaked into index.html static startup chunk: ${rel}`);
      }
    }
    checkWaveFWorkerUrls(text, rel, 'index.html', violations);
    for (const spec of extractStaticJsImports(text)) {
      const targetRel = join(dirname(rel), spec).replace(/\\/g, '/');
      if (!idxVisited.has(targetRel)) {
        idxVisited.add(targetRel);
        idxQueue.push(targetRel);
      }
    }
  }
}
for (const rel of visited) {
  if (D4_LAZY_CHUNK_RE.test(rel)) {
    violations.push(`D4 lazy capture/shots chunk leaked into xr-show.html static startup closure: ${rel}`);
  }
  if (E_LAZY_CHUNK_RE.test(rel)) {
    violations.push(`Wave E lazy chunk leaked into xr-show.html static startup closure: ${rel}`);
  }
  if (F_LAZY_CHUNK_RE.test(rel)) {
    violations.push(`Wave F lazy chunk leaked into xr-show.html static startup closure: ${rel}`);
  }
  if (GEAR_LAZY_CHUNK_RE.test(rel)) {
    violations.push(`Look 3 gear chunk leaked into xr-show.html static startup closure: ${rel}`);
  }
  if (PRODUCTION_TEMPLATE_LAZY_CHUNK_RE.test(rel)) {
    violations.push(`D6 production template chunk leaked into xr-show.html static startup closure: ${rel}`);
  }
  if (CABLE_BOOK_LAZY_CHUNK_RE.test(rel)) {
    violations.push(`G1 cable book chunk leaked into xr-show.html static startup closure: ${rel}`);
  }
  if (AV_LAZY_CHUNK_RE.test(rel)) {
    violations.push(`Wave N AV lazy chunk leaked into xr-show.html static startup closure: ${rel}`);
  }
}

// FL13: Wave F startup delta gate against the v1.5.0 receipt (xr total raw AND index non-schema raw).
const F_BASELINE_PATH = fileURLToPath(new URL('../docs/receipts/wave-f-bundle-baseline.json', import.meta.url));
if (!existsSync(F_BASELINE_PATH)) {
  violations.push(`Missing Wave F bundle baseline receipt: ${F_BASELINE_PATH}`);
} else {
  const baseline = JSON.parse(readFileSync(F_BASELINE_PATH, 'utf8'));
  const maxDelta = baseline.maxDeltaBytes;
  const warnDelta = baseline.warnDeltaBytes;
  const gates = [
    { label: 'xr-show.html total raw', current: totalRaw, base: baseline.xr.totalRawBytes },
    { label: 'index.html non-schema raw', current: indexNonSchemaRaw, base: baseline.index.nonSchemaRawBytes },
  ].filter((gate) => gate.current !== null); // synthetic guard dists may ship only xr-show.html (same rule as the D4/E index checks)
  for (const gate of gates) {
    const delta = gate.current - gate.base;
    const line = `Wave F startup delta (${gate.label}): ${delta >= 0 ? '+' : ''}${delta.toLocaleString('en-US')} B `
      + `(${gate.current.toLocaleString('en-US')} vs baseline ${gate.base.toLocaleString('en-US')}; `
      + `warn > ${warnDelta} B, fail > ${maxDelta} B)`;
    console.log(line);
    if (delta > maxDelta) {
      violations.push(`Wave F startup delta gate exceeded: ${gate.label} grew ${delta} B (> ${maxDelta} B).`);
    } else if (delta > warnDelta) {
      console.warn(`WARNING: Wave F startup delta for ${gate.label} is ${delta} B (> ${warnDelta} B warning threshold).`);
    }
  }
  // M7: the deferred show-schema chunk (v24 schema + validator) has its own recorded baseline and hard cap, so a
  // schema bloat can never hide behind the non-schema startup gate.
  if (indexSchemaRaw !== null) {
    const schemaBase = baseline.index.schemaChunkRawBytes;
    const schemaCap = baseline.index.maxSchemaDeltaBytes;
    if (!Number.isFinite(schemaBase) || !Number.isFinite(schemaCap)) {
      violations.push('Wave F bundle baseline is missing index.schemaChunkRawBytes / index.maxSchemaDeltaBytes.');
    } else {
      const schemaDelta = indexSchemaRaw - schemaBase;
      console.log(`Wave F show-schema chunk delta (showFile-*.js raw): ${schemaDelta >= 0 ? '+' : ''}${schemaDelta.toLocaleString('en-US')} B `
        + `(${indexSchemaRaw.toLocaleString('en-US')} vs baseline ${schemaBase.toLocaleString('en-US')}; fail > ${schemaCap.toLocaleString('en-US')} B)`);
      if (schemaDelta > schemaCap) {
        violations.push(`Wave F show-schema chunk gate exceeded: showFile-*.js grew ${schemaDelta} B (> ${schemaCap} B).`);
      }
    }
  }
  if (indexTotalRaw !== null) {
    const totalDelta = indexTotalRaw - baseline.index.totalRawBytes;
    console.log(`index.html total startup closure: ${indexTotalRaw.toLocaleString('en-US')} B raw (${totalDelta >= 0 ? '+' : ''}${totalDelta.toLocaleString('en-US')} B incl. deferred show schemas; informational)`);
  }
  const gzipDelta = totalGzip - baseline.xr.totalGzipBytes;
  console.log(`xr-show.html gzip: ${totalGzip.toLocaleString('en-US')} B (${gzipDelta >= 0 ? '+' : ''}${gzipDelta.toLocaleString('en-US')} B; informational)`);
}

if (expectBase !== null) {
  const normalizedBase = normalizeExpectedBase(expectBase);
  checkHtmlBasePaths('index.html', INDEX_HTML_PATH, normalizedBase, violations);
  checkHtmlBasePaths('xr-show.html', XR_HTML_PATH, normalizedBase, violations);
  if (violations.length === 0) {
    console.log(`HTML base-path guard (${normalizedBase}): PASS`);
  }
}

// Verify vendored muxer and GLB codec licenses and SHA-256 pins on web builds too.
try {
  const { verifyVendoredLicenses } = await import('../desktop/prepare.mjs');
  await verifyVendoredLicenses(process.cwd(), { requireManifests: true });
} catch (err) {
  violations.push(`Vendored license gate failed: ${err instanceof Error ? err.message : String(err)}`);
}

if (violations.length > 0) {
  for (const v of violations) console.error(`ERROR: ${v}`);
  process.exit(1);
}
console.log('XR bundle guard: PASS');
