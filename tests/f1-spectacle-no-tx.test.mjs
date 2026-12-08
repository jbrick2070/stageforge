import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * Wave F `FL1`: the spectacle layer is a VIRTUAL PREVIEW, never a firing / flight system. Walk the runtime (value)
 * import graph from every `src/spectacle/**`, `src/importers/**` and `src/components/spectacle/**` module plus the
 * engine-side lazy adapters (`spectacleHost`, `spectaclePanelEngine`) and prove nothing reachable can transmit:
 * no DMX / Art-Net / sACN / OSC / MTC / MIDI output module, no desktop send IPC, no WebSerial / WebUSB /
 * WebBluetooth / WebHID / Web MIDI, no network (fetch / XHR / sockets / beacons / channels), no cross-context
 * `postMessage` (outside worker files) and no non-literal `import()` / `require` that would hide an edge from this walk.
 * Every API check matches dotted, optional-chained (`?.`) AND bracket (`['x']`) access.
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url));

function walk(dir) {
  const out = [];
  let entries = [];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const name of entries) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...walk(abs));
    else if (/\.(?:ts|tsx)$/.test(name)) out.push(abs);
  }
  return out;
}

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');

/** Value (runtime) relative imports: static, re-exports and literal dynamic `import()`; type-only imports are erased. */
function valueImports(src) {
  const specs = [];
  const code = stripComments(src);
  const staticRe = /(?:^|[;\s])(import|export)\s+(type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?['"]([^'"]+)['"]/g;
  let m;
  while ((m = staticRe.exec(code)) !== null) {
    if (m[2]) continue;
    specs.push(m[3]);
  }
  const dynRe = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = dynRe.exec(code)) !== null) specs.push(m[1]);
  return specs;
}

function resolveSpec(fromFile, spec) {
  if (!spec.startsWith('.')) return null; // bare packages are audited by name below
  const base = resolve(dirname(fromFile), spec);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function reachableFrom(entries) {
  const seen = new Set();
  const bare = new Set();
  const queue = [...entries];
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of valueImports(readFileSync(file, 'utf8'))) {
      if (!spec.startsWith('.')) { bare.add(spec); continue; }
      const target = resolveSpec(file, spec);
      if (target) queue.push(target);
    }
  }
  return { files: [...seen], bare: [...bare] };
}

const FORBIDDEN_MODULES = [
  /\/src\/dmx\//, // live / physical DMX, Art-Net, ENTTEC USB output
  /\/src\/showControl\/(?:midiShowControl|oscCodec|useShowControl)\.ts$/, // MTC / MSC / OSC transmit
  /\/src\/input\/(?:useApc40|apc40Midi|resolumeMidi)\.ts$/, // MIDI controller output
  /\/src\/components\/(?:DmxOutputSection|ArtNetInputSection|LiveDmxBadge|DmxMonitorDrawer)\.tsx$/,
  /\/src\/engine\/StageEngine\.ts$/, // the engine is reached ONLY through the narrow adapters, never imported by value
  /\/desktop\//,
];

/** `obj.prop`, `obj?.prop`, `obj['prop']`, `obj?.['prop']` (whitespace tolerant). */
const member = (obj, prop) => new RegExp(
  `\\b${obj}\\s*(?:\\?\\.\\s*|\\.\\s*)${prop}\\b|\\b${obj}\\s*(?:\\?\\.)?\\s*\\[\\s*['"\`]${prop}['"\`]\\s*\\]`,
);
/** A global name used bare (`fetch(`), via `window.` / `globalThis.` / `self.` (dotted, `?.` or bracket) or by string key. */
const globalName = (name) => new RegExp(`(?<![\\w$])${name}\\b|\\[\\s*['"\`]${name}['"\`]\\s*\\]`);

const FORBIDDEN_APIS = [
  { label: 'WebSerial', re: member('navigator', 'serial') },
  { label: 'WebUSB', re: member('navigator', 'usb') },
  { label: 'WebBluetooth', re: member('navigator', 'bluetooth') },
  { label: 'WebHID', re: member('navigator', 'hid') },
  { label: 'Web MIDI', re: globalName('requestMIDIAccess') },
  { label: 'device picker', re: /\brequest(?:Port|Device)\s*\(|\[\s*['"`]request(?:Port|Device)['"`]\s*\]/ },
  { label: 'desktop IPC bridge', re: globalName('stageforgeDesktop') },
  { label: 'desktop IPC bridge', re: globalName('ipcRenderer') },
  { label: 'Art-Net / sACN / OSC / MTC sender', re: /\b(?:sendArtNet|sendSacn|sendOsc|sendMtc|artnetSend|oscSend|mtcSend|sendDmx|writeDmx)\b/i },
  { label: 'fetch', re: globalName('fetch') },
  { label: 'XMLHttpRequest', re: globalName('XMLHttpRequest') },
  { label: 'WebSocket', re: globalName('WebSocket') },
  { label: 'BroadcastChannel', re: globalName('BroadcastChannel') },
  { label: 'EventSource', re: globalName('EventSource') },
  { label: 'sendBeacon', re: globalName('sendBeacon') },
  { label: 'peer / transport socket', re: globalName('RTCPeerConnection') },
  { label: 'peer / transport socket', re: globalName('WebTransport') },
  { label: 'node socket', re: /\bdgram\b|\bcreateSocket\b|['"`](?:node:)?(?:net|dgram|http|https|tls)['"`]/ },
  { label: 'Worker / SharedWorker constructor', re: /\bnew\s+(?:Shared)?Worker\s*\(/ },
  { label: 'import.meta.url asset/worker URL', re: /\bnew\s+URL\s*\([^)]*\bimport\s*\.\s*meta\s*\.\s*url\b/ },
  { label: 'non-literal dynamic import()', re: /\bimport\s*\(\s*(?!['"][^'"`$]*['"]\s*\))/ },
  { label: 'require', re: /(?<![\w$.])require\s*(?:\(|\.|\[)/ },
];

/** `postMessage` is only allowed inside a dedicated worker module (none exist in the spectacle layer today). */
const POST_MESSAGE = { label: 'postMessage outside a worker file', re: globalName('postMessage') };
const isWorkerFile = (rel) => /(?:^|\/)[^/]*worker[^/]*\.tsx?$/i.test(rel);

function scan(file) {
  const rel = `/${relative(ROOT, file).replace(/\\/g, '/')}`;
  const violations = [];
  for (const re of FORBIDDEN_MODULES) if (re.test(rel)) violations.push(`${rel}: forbidden transmit module`);
  const code = stripComments(readFileSync(file, 'utf8'));
  for (const { label, re } of FORBIDDEN_APIS) if (re.test(code)) violations.push(`${rel}: ${label}`);
  if (!isWorkerFile(rel) && POST_MESSAGE.re.test(code)) violations.push(`${rel}: ${POST_MESSAGE.label}`);
  return violations;
}

/** `react` is allowed only for the panel UI; the runtime/importer/engine-adapter graph may import nothing but three. */
const ALLOWED_BARE = new Set(['three', 'react']);

const entries = [
  ...walk(join(ROOT, 'src', 'spectacle')),
  ...walk(join(ROOT, 'src', 'importers')),
  ...walk(join(ROOT, 'src', 'components', 'spectacle')),
  join(ROOT, 'src', 'engine', 'spectacleHost.ts'),
  join(ROOT, 'src', 'engine', 'spectaclePanelEngine.ts'),
];

test('Wave F spectacle, importer, panel and engine-adapter import graph reaches no transmit module, device/network API or desktop IPC', () => {
  const rels = entries.map((f) => relative(ROOT, f).replace(/\\/g, '/'));
  for (const required of [
    'src/spectacle/core/spectacleRuntime.ts',
    'src/importers/csvReader.ts',
    'src/components/spectacle/SpectacleBuilderPanel.tsx',
    'src/engine/spectacleHost.ts',
    'src/engine/spectaclePanelEngine.ts',
  ]) assert.ok(rels.includes(required), `${required} is a walk entry`);
  const { files, bare } = reachableFrom(entries);
  const violations = files.flatMap(scan);
  for (const spec of bare) if (!ALLOWED_BARE.has(spec.split('/')[0])) violations.push(`bare package "${spec}" is not on the spectacle allow-list`);
  assert.deepEqual(violations, []);
});

test('only the panel imports react; the runtime / importer / adapter graph stays three-only', () => {
  const nonUi = entries.filter((f) => !/[\\/]components[\\/]spectacle[\\/]/.test(f));
  const { bare } = reachableFrom(nonUi);
  assert.deepEqual(bare.filter((spec) => spec.split('/')[0] !== 'three'), []);
});

test('the spectacle authoring API (spectacleEdit + semantics) is equally transmit-free', () => {
  const { files } = reachableFrom([join(ROOT, 'src', 'data', 'spectacleEdit.ts'), join(ROOT, 'src', 'data', 'spectacleSemantics.ts')]);
  assert.deepEqual(files.flatMap(scan), []);
});

test('the graph walker follows value imports, skips type-only imports', () => {
  assert.deepEqual(valueImports("import type { A } from './a';\nimport { b } from './b';\nexport { c } from './c';\nconst d = import('./d');"), ['./b', './c', './d']);
});

test('the scanner flags dotted, optional-chained and bracket device / network / IPC access', () => {
  const flagged = [
    'navigator.serial.requestPort()', 'navigator?.serial', "navigator['serial']", 'navigator?.["usb"]', 'navigator.hid',
    'navigator.bluetooth.requestDevice()', "navigator.bluetooth['requestDevice']()", 'window.stageforgeDesktop.send()',
    'window?.stageforgeDesktop?.send()', "globalThis['stageforgeDesktop']", 'new WebSocket(url)', "self['WebSocket']",
    'fetch(url)', 'window.fetch(url)', "globalThis?.['fetch'](u)", 'new XMLHttpRequest()', 'new BroadcastChannel("x")',
    'new EventSource(u)', 'navigator.sendBeacon(u, b)', 'navigator?.sendBeacon(u)', 'new RTCPeerConnection()',
    "import('./' + name)", 'import(spec)', 'import(`./${n}`)', "require('dgram')", 'require(x)', "import('node:net')",
    'new Worker(u)', 'new SharedWorker(u)', "new URL('./w.ts', import.meta.url)",
  ];
  for (const sample of flagged) assert.ok(FORBIDDEN_APIS.some(({ re }) => re.test(sample)), sample);
  for (const sample of ['parent.postMessage(x, "*")', "window['postMessage'](x)", 'port?.postMessage(x)']) {
    assert.ok(POST_MESSAGE.re.test(sample), sample);
  }
  assert.ok(isWorkerFile('/src/spectacle/core/ltcDecode.worker.ts'));
  assert.ok(!isWorkerFile('/src/spectacle/core/spectacleRuntime.ts'));
  const clean = [
    "import('./spectacleHost')", "await import('../spectacle/core/spectacleRuntime')", 'const prefetched = 1;',
    'serialNumber = 3', 'usbLength', 'requireConfirm()', 'this.required = true',
  ];
  for (const sample of clean) assert.ok(!FORBIDDEN_APIS.some(({ re }) => re.test(sample)), sample);
});
