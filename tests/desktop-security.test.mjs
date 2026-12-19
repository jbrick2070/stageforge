import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const {
  CSP,
  isAppPage,
  isEditorPage,
  createRendererHandler,
  parseUsbId,
  isFtdiSerialPort,
  serialDeviceKey,
  selectVisibleSerialPorts,
} = require('../desktop/protocol.cjs');
const { isPermissiveSpdx, readLicenseField, thirdPartyNotices } = await import('../desktop/prepare.mjs');

test('isAppPage enforces scheme, exact host, no port and no credentials', () => {
  assert.equal(isAppPage('stageforge://app/'), true);
  assert.equal(isAppPage('stageforge://app/index.html'), true);
  assert.equal(isAppPage('stageforge://app/assets/main.js'), true);
  assert.equal(isAppPage('stageforge://evil/'), false);
  assert.equal(isAppPage('stageforge://app:1/'), false);
  assert.equal(isAppPage('stageforge://user@app/'), false);
  assert.equal(isAppPage('stageforge://user:pass@app/'), false);
  assert.equal(isAppPage('https://app/'), false);
  assert.equal(isAppPage('not a url'), false);
  assert.equal(isAppPage(null), false);
});

test('only the editor document can use native StageForge capabilities', () => {
  assert.equal(isEditorPage('stageforge://app/?probe'), true);
  assert.equal(isEditorPage('stageforge://app/INDEX.HTML?view'), true);
  assert.equal(isEditorPage('stageforge://app/xr-show.html?probe'), false);
  assert.equal(isEditorPage('stageforge://app/assets/main.js'), false);
  assert.equal(isEditorPage('https://app/index.html'), false);
});

test('serveRenderer blocks hostile paths/methods and attaches CSP + nosniff to every response including case variants', async () => {
  const fetched = [];
  const handler = createRendererHandler({
    rendererRoot: path.join(root, 'desktop', 'build', 'app', 'renderer'),
    fetchFile: async (url) => {
      fetched.push(url);
      return new Response('<html>ok</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    },
  });

  // Case variants on Windows/macOS must NEVER bypass CSP.
  for (const url of [
    'stageforge://app/',
    'stageforge://app/index.html',
    'stageforge://app/Index.html',
    'stageforge://app/INDEX.HTML',
    'stageforge://app/assets/index.js',
  ]) {
    const res = await handler(new Request(url, { method: 'GET' }));
    assert.equal(res.status, 200, url);
    assert.equal(res.headers.get('content-security-policy'), CSP, `CSP present on ${url}`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', `nosniff present on ${url}`);
  }

  // Hostile methods, hosts, ports, userinfo, traversal, backslashes, NUL, drive letters.
  const countBefore = fetched.length;
  for (const [req, expected] of [
    [{ method: 'POST', url: 'stageforge://app/' }, 404],
    [{ method: 'GET', url: 'stageforge://evil/index.html' }, 404],
    [{ method: 'GET', url: 'stageforge://app:8080/index.html' }, 404],
    [{ method: 'GET', url: 'stageforge://user@app/index.html' }, 404],
    [{ method: 'GET', url: 'stageforge://app/..%2f..%2fpackage.json' }, 404],
    [{ method: 'GET', url: 'stageforge://app/%5cwindows%5csystem.ini' }, 400],
    [{ method: 'GET', url: 'stageforge://app/index.html%00.png' }, 400],
    [{ method: 'GET', url: 'stageforge://app/C:/Windows/win.ini' }, 400],
    [{ method: 'GET', url: 'stageforge://app/%E0%A4%A' }, 404],
  ]) {
    const res = await handler(req);
    assert.equal(res.status, expected, `${req.method} ${req.url}`);
  }
  assert.equal(fetched.length, countBefore, 'hostile requests must never call fetchFile');
});

test('serveRenderer returns 204 with CSP when /demo/track.json is absent, 200 when present, and 404 for other missing files', async () => {
  let present = false;
  const handler = createRendererHandler({
    rendererRoot: path.join(root, 'desktop', 'build', 'app', 'renderer'),
    fetchFile: async (url) => {
      if (present && url.endsWith('/demo/track.json')) {
        return new Response('{"format":"stageforge-demo-track"}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error('ENOENT');
    },
  });

  const missingMap = await handler(new Request('stageforge://app/demo/track.json', { method: 'GET' }));
  assert.equal(missingMap.status, 204);
  assert.equal(missingMap.headers.get('content-security-policy'), CSP);
  assert.equal(missingMap.headers.get('x-content-type-options'), 'nosniff');

  const otherMissing = await handler(new Request('stageforge://app/demo/missing.mp3', { method: 'GET' }));
  assert.equal(otherMissing.status, 404);

  present = true;
  const presentMap = await handler(new Request('stageforge://app/demo/track.json', { method: 'GET' }));
  assert.equal(presentMap.status, 200);
  assert.equal(presentMap.headers.get('content-security-policy'), CSP);
  assert.equal(presentMap.headers.get('x-content-type-options'), 'nosniff');
});

test('preload enforces command/payload whitelist, DMX validation, replays pending once, and isolates throwing listeners', async () => {
  const ipcHandlers = new Map();
  const sentMessages = [];
  const invokedMessages = [];
  let exposedApi;
  const fakeElectron = {
    ipcRenderer: {
      on(channel, fn) {
        ipcHandlers.set(channel, fn);
      },
      send(channel, ...args) {
        sentMessages.push([channel, ...args]);
      },
      async invoke(channel, ...args) {
        invokedMessages.push([channel, ...args]);
        return { ok: true };
      },
    },
    contextBridge: {
      exposeInMainWorld(name, api) {
        assert.equal(name, 'stageforgeDesktop');
        exposedApi = api;
      },
    },
  };
  const preloadPath = path.join(root, 'desktop', 'preload.cjs');
  const origLoad = Module._load;
  const hadLocation = Object.prototype.hasOwnProperty.call(globalThis, 'location');
  const origLocation = globalThis.location;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return fakeElectron;
    return origLoad.call(this, request, parent, isMain);
  };
  try {
    // Fail-closed: missing location or non-editor page (xr-show.html) must never expose the privileged bridge.
    for (const blockedLocation of [undefined, { pathname: '/xr-show.html' }]) {
      exposedApi = undefined;
      delete require.cache[preloadPath];
      if (blockedLocation === undefined) delete globalThis.location;
      else globalThis.location = blockedLocation;
      require(preloadPath);
      assert.equal(exposedApi, undefined);
    }
    delete require.cache[preloadPath];
    globalThis.location = { pathname: '/' };
    require(preloadPath);
  } finally {
    Module._load = origLoad;
    if (hadLocation) globalThis.location = origLocation;
    else delete globalThis.location;
  }
  assert.ok(exposedApi && typeof exposedApi.onRigCommand === 'function');
  assert.deepEqual(Object.keys(exposedApi), [
    'setRigExportState',
    'setDmxEligibility',
    'onDmxAuthorityRevoked',
    'onRigCommand',
    'sendDmxFrame',
    'sendDmxHeartbeat',
    'dmxControl',
    'onDmxStatus',
    'artNetInput',
    'onArtNetInputStatus',
    'onArtNetInputBatch',
    'ackArtNetInput',
    'psnInput',
    'onPsnInputStatus',
    'onPsnInputBatch',
    'ackPsnInput',
    'mvrXchange',
    'onMvrXchangeEvent',
    'showControl',
    'onShowControlEvent',
    'onShowControlStatus',
    'setViewerMode',
    'aiBridgeControl',
    'onAiBridgeStatus',
    'onAiBridgeRequest',
    'replyAiBridgeRequest',
    'outputClaim',
    'setDocumentDirty',
    'onSaveDownloadDone',
    'documentAction',
    'onRecentFiles',
    'desktopDiagnostics',
    'exportStream',
    'saveEditorFile',
    'aiHelperFind',
    'aiHelperRun',
    'aiHelperCancel',
  ]);
  const fire = ipcHandlers.get('stageforge:rig-command');
  const fireStatus = ipcHandlers.get('stageforge:dmx-status');
  assert.ok(typeof fire === 'function');
  assert.ok(typeof fireStatus === 'function');
  const openMeta = {
    openToken: 'test-open', displayName: 'Test show', kind: 'show-json',
    canDirectSave: true, saveFormat: 'show', documentRevision: 4,
  };

  // Pending command queued before any listener registers is delivered once.
  fire({}, 'open', '{"rig":true}', openMeta);
  const firstReceived = [];
  const unsub1 = exposedApi.onRigCommand((...args) => firstReceived.push(args));
  assert.equal(firstReceived.length, 1);
  assert.equal(firstReceived[0][0], 'open');
  assert.equal(firstReceived[0][1], '{"rig":true}');
  assert.deepEqual({ ...firstReceived[0][2] }, openMeta);
  const secondReceived = [];
  const unsub2 = exposedApi.onRigCommand((...args) => secondReceived.push(args));
  assert.deepEqual(secondReceived, [], 'pending command must only replay once');

  // Disallowed commands and mismatched payload types are dropped.
  fire({}, 'rm -rf', '/');
  fire({}, 'open', new Uint8Array([1, 2]));
  fire({}, 'open', '{"rig":true}', { ...openMeta, documentRevision: '4' });
  fire({}, 'openBundle', 'not-bytes');
  fire({}, 'openMvr', 'not-bytes');
  fire({}, 'openViewer', 12345);
  fire({}, 'openViewer', null);
  fire({}, 'openViewer');
  assert.equal(firstReceived.length, 1);

  // Valid ArrayBuffer payload for openMvr is converted to Uint8Array; openViewer accepts string, Uint8Array, or ArrayBuffer;
  // non-open commands strip extra payload.
  const buf = new Uint8Array([9, 8, 7]).buffer;
  fire({}, 'openMvr', buf, { ...openMeta, kind: 'mvr', canDirectSave: false, saveFormat: null });
  fire({}, 'mvr', 'ignored-payload');
  fire({}, 'openViewer', '{"format":"stageforge-show"}');
  fire({}, 'openViewer', new Uint8Array([5, 6]).buffer);
  assert.equal(firstReceived.length, 5);
  assert.equal(firstReceived[1][0], 'openMvr');
  assert.ok(firstReceived[1][1] instanceof Uint8Array);
  assert.deepEqual([...firstReceived[1][1]], [9, 8, 7]);
  assert.deepEqual(firstReceived[2], ['mvr']);
  assert.deepEqual(firstReceived[3], ['openViewer', '{"format":"stageforge-show"}']);
  assert.equal(firstReceived[4][0], 'openViewer');
  assert.ok(firstReceived[4][1] instanceof Uint8Array);
  assert.deepEqual([...firstReceived[4][1]], [5, 6]);

  // Throwing listener must not block other listeners.
  unsub1();
  unsub2();
  const survived = [];
  const unsubBad = exposedApi.onRigCommand(() => { throw new Error('boom'); });
  const unsubGood = exposedApi.onRigCommand((...args) => survived.push(args));
  fire({}, 'export');
  assert.deepEqual(survived, [['export']]);
  unsubBad();
  unsubGood();
  assert.throws(() => exposedApi.onRigCommand('not-a-fn'), TypeError);

  // DMX frame channel validation: only universe 1|2 and exact Uint8Array(512).
  assert.equal(exposedApi.sendDmxFrame(0, new Uint8Array(512)), false);
  assert.equal(exposedApi.sendDmxFrame(3, new Uint8Array(512)), false);
  assert.equal(exposedApi.sendDmxFrame(1, new Uint8Array(511)), false);
  assert.equal(exposedApi.sendDmxFrame(1, new Uint8Array(513)), false);
  assert.equal(exposedApi.sendDmxFrame(1, new Int8Array(512)), false);
  assert.equal(sentMessages.length, 0);
  const validFrame = new Uint8Array(512);
  validFrame[0] = 123;
  const authority = { revision: 'config-1', generation: 1 };
  assert.equal(exposedApi.sendDmxFrame(1, validFrame), false);
  assert.equal(exposedApi.sendDmxFrame(1, validFrame, authority), true);
  assert.equal(exposedApi.sendDmxFrame(2, validFrame, authority), true);
  assert.equal(exposedApi.sendDmxHeartbeat(authority), true);
  assert.equal(sentMessages.length, 3);
  assert.equal(sentMessages[0][0], 'stageforge:dmx-frame');
  assert.deepEqual(sentMessages[0][3], authority);
  assert.deepEqual(sentMessages[2], ['stageforge:dmx-heartbeat', authority]);

  // DMX control whitelist
  await assert.rejects(() => exposedApi.dmxControl({ type: 'exec' }), TypeError);
  await assert.rejects(() => exposedApi.dmxControl(null), TypeError);
  await exposedApi.dmxControl({ type: 'getStatus' });
  assert.equal(invokedMessages.length, 1);
  assert.equal(invokedMessages[0][0], 'stageforge:dmx-control');

  await assert.rejects(() => exposedApi.artNetInput({ type: 'send' }), TypeError);
  await exposedApi.artNetInput({ type: 'listInterfaces' });
  assert.equal(invokedMessages.at(-1)[0], 'stageforge:artnet-input-control');
  const receivedInput = [];
  const offInput = exposedApi.onArtNetInputBatch(batch => receivedInput.push(batch));
  const fireInput = ipcHandlers.get('stageforge:artnet-input-batch');
  fireInput({}, { authority, batchId: 1, rows: [{ data: Uint8Array.of(1) }] });
  fireInput({}, { authority, batchId: 1, rows: [{ data: validFrame }] });
  assert.equal(receivedInput.length, 1);
  assert.equal(exposedApi.ackArtNetInput({ authority, batchId: 0 }), false);
  assert.equal(exposedApi.ackArtNetInput({ authority, batchId: 1 }), true);
  assert.deepEqual(sentMessages.at(-1), ['stageforge:artnet-input-ack', { authority, batchId: 1 }]);
  offInput();

  await assert.rejects(() => exposedApi.psnInput({ type: 'send' }), TypeError);
  await exposedApi.psnInput({ type: 'listInterfaces' });
  assert.equal(invokedMessages.at(-1)[0], 'stageforge:psn-input-control');
  const receivedPsn = [];
  const offPsn = exposedApi.onPsnInputBatch(batch => receivedPsn.push(batch));
  const firePsn = ipcHandlers.get('stageforge:psn-input-batch');
  const packet = { data: Uint8Array.of(1), receivedAtMs: 1 };
  const batch = { authority, batchId: 1, sentAtMs: 2, packets: [packet], droppedInvalid: 0, droppedCapacity: 0 };
  firePsn({}, { ...batch, packets: [{ ...packet, data: new Uint8Array(1501) }] });
  firePsn({}, { ...batch, packets: Array(33).fill(packet) });
  firePsn({}, { ...batch, sentAtMs: Infinity });
  firePsn({}, batch);
  assert.deepEqual(receivedPsn, [batch]);
  assert.equal(exposedApi.ackPsnInput({ authority, batchId: 0 }), false);
  assert.equal(exposedApi.ackPsnInput({ authority, batchId: 1 }), true);
  assert.deepEqual(sentMessages.at(-1), ['stageforge:psn-input-ack', { authority, batchId: 1 }]);
  offPsn();

  await assert.rejects(() => exposedApi.mvrXchange({ type: 'send', authority }), TypeError);
  await assert.rejects(() => exposedApi.mvrXchange({ type: 'listInterfaces', authority }), TypeError);
  await assert.rejects(() => exposedApi.mvrXchange({ type: 'start', authority, config: { address: '127.0.0.1', port: 65536 } }), TypeError);
  await assert.rejects(() => exposedApi.mvrXchange({ type: 'offer', authority, fileName: 'test.mvr', comment: '', bytes: new Uint8Array(32 * 1024 * 1024 + 1) }), TypeError);
  await exposedApi.mvrXchange({ type: 'listInterfaces' });
  assert.deepEqual(invokedMessages.at(-1), ['stageforge:mvr-xchange-control', { type: 'listInterfaces' }]);
  assert.throws(() => exposedApi.onMvrXchangeEvent(null), TypeError);
  const receivedMvr = [];
  const offMvr = exposedApi.onMvrXchangeEvent(event => receivedMvr.push(event));
  const fireMvr = ipcHandlers.get('stageforge:mvr-xchange-event');
  const transferred = { type: 'transfer', authority, phase: 'received', error: null,
    peerSessionId: '118e6250-ef08-42f7-9d3a-49e8da21c617', commitUuid: 'fd628c02-a888-4205-ac7f-7cc5933547f1',
    transferId: '07ef5053-1e90-4e41-87be-61b4c88eaf45', bytes: Uint8Array.of(1), digestSha256: 'a'.repeat(64) };
  fireMvr({}, { ...transferred, phase: 'receiving' });
  fireMvr({}, { ...transferred, digestSha256: 'invalid' });
  fireMvr({}, { ...transferred, bytes: new Int8Array(1) });
  fireMvr({}, transferred);
  offMvr();
  fireMvr({}, transferred);
  assert.deepEqual(receivedMvr, [transferred]);

  // DMX status replay & listener isolation
  fireStatus({}, { enabled: false, state: 'idle' });
  const seenStatuses = [];
  const unsubBadStatus = exposedApi.onDmxStatus(() => { throw new Error('status boom'); });
  const unsubGoodStatus = exposedApi.onDmxStatus((st) => seenStatuses.push(st));
  assert.equal(seenStatuses.length, 1);
  fireStatus({}, { enabled: true, state: 'running' });
  assert.equal(seenStatuses.length, 2);
  assert.equal(seenStatuses[1].enabled, true);
  unsubBadStatus();
  unsubGoodStatus();
  assert.throws(() => exposedApi.onDmxStatus('nope'), TypeError);

  // Show control whitelist & event/status isolation
  await assert.rejects(() => exposedApi.showControl({ type: 'exec' }), TypeError);
  await assert.rejects(() => exposedApi.showControl(null), TypeError);
  await exposedApi.showControl({ type: 'getStatus' });
  assert.equal(invokedMessages.at(-1)[0], 'stageforge:show-control');

  const fireScEvent = ipcHandlers.get('stageforge:show-control-event');
  const fireScStatus = ipcHandlers.get('stageforge:show-control-status');
  const seenScEvents = [];
  const unsubScBad = exposedApi.onShowControlEvent(() => { throw new Error('sc boom'); });
  const unsubScGood = exposedApi.onShowControlEvent((ev) => seenScEvents.push(ev));
  fireScEvent({}, { kind: 'bogus' });
  fireScEvent({}, { source: 'osc', kind: 'trigger', command: 'go', at: 1 });
  assert.equal(seenScEvents.length, 1);
  unsubScBad();
  unsubScGood();
  assert.throws(() => exposedApi.onShowControlEvent('nope'), TypeError);

  fireScStatus({}, { active: false });
  const seenScStatus = [];
  const unsubScSt = exposedApi.onShowControlStatus((st) => seenScStatus.push(st));
  assert.equal(seenScStatus.length, 1);
  unsubScSt();
  assert.throws(() => exposedApi.onShowControlStatus('nope'), TypeError);

  // Viewer mode IPC whitelist: strictly boolean.
  await assert.rejects(() => exposedApi.setViewerMode('true'), TypeError);
  await assert.rejects(() => exposedApi.setViewerMode(1), TypeError);
  await assert.rejects(() => exposedApi.setViewerMode(null), TypeError);
  await exposedApi.setViewerMode(true);
  assert.deepEqual(invokedMessages.at(-1), ['stageforge:viewer-mode', true]);
  await exposedApi.setViewerMode(false);
  assert.deepEqual(invokedMessages.at(-1), ['stageforge:viewer-mode', false]);

  // AI bridge & output claim IPC whitelists.
  await assert.rejects(() => exposedApi.aiBridgeControl({ type: 'exec' }), TypeError);
  await assert.rejects(() => exposedApi.aiBridgeControl(null), TypeError);
  await exposedApi.aiBridgeControl({ type: 'getStatus' });
  assert.equal(invokedMessages.at(-1)[0], 'stageforge:ai-bridge-control');

  await assert.rejects(() => exposedApi.replyAiBridgeRequest(null), TypeError);
  await assert.rejects(() => exposedApi.replyAiBridgeRequest({ ok: true }), TypeError);
  await exposedApi.replyAiBridgeRequest({ requestId: 'r1', bridgeGeneration: 1, ok: true, result: {} });
  assert.equal(invokedMessages.at(-1)[0], 'stageforge:ai-bridge-reply');

  await assert.rejects(() => exposedApi.outputClaim({ type: 'claim', kind: 'laser' }), TypeError);
  await assert.rejects(() => exposedApi.outputClaim({ type: 'other', kind: 'armed' }), TypeError);
  await exposedApi.outputClaim({ type: 'claim', kind: 'armed' });
  assert.deepEqual(invokedMessages.at(-1), ['stageforge:output-claim', { type: 'claim', kind: 'armed' }]);

  const fireAiStatus = ipcHandlers.get('stageforge:ai-bridge-status');
  const fireAiReq = ipcHandlers.get('stageforge:ai-bridge-request');
  fireAiStatus({}, { enabled: false, state: 'off' });
  const seenAiStatus = [];
  const unsubAiSt = exposedApi.onAiBridgeStatus((s) => seenAiStatus.push(s));
  assert.equal(seenAiStatus.length, 1);
  unsubAiSt();
  assert.throws(() => exposedApi.onAiBridgeStatus('nope'), TypeError);

  const seenAiReqs = [];
  const unsubAiReq = exposedApi.onAiBridgeRequest((r) => seenAiReqs.push(r));
  fireAiReq({}, { bogus: true });
  fireAiReq({}, { requestId: 'req-1', tool: 'get_state', arguments: {} });
  assert.equal(seenAiReqs.length, 1);
  unsubAiReq();
  assert.throws(() => exposedApi.onAiBridgeRequest('nope'), TypeError);

  await exposedApi.aiHelperFind();
  assert.deepEqual(invokedMessages.at(-1), ['stageforge:ai-helper-find']);
  await assert.rejects(() => exposedApi.aiHelperRun('agy', 'hello'), TypeError);
  await assert.rejects(() => exposedApi.aiHelperRun('evil', 'hello'), TypeError);
  await assert.rejects(() => exposedApi.aiHelperRun('claude', ''), TypeError);
  await assert.rejects(() => exposedApi.aiHelperRun('claude', 123), TypeError);
  await assert.rejects(() => exposedApi.aiHelperRun('claude', 'x'.repeat(4001)), TypeError);
  await exposedApi.aiHelperRun('claude', 'dark techno stage');
  assert.deepEqual(invokedMessages.at(-1), ['stageforge:ai-helper-run', 'claude', 'dark techno stage']);
  await exposedApi.aiHelperCancel();
  assert.deepEqual(invokedMessages.at(-1), ['stageforge:ai-helper-cancel']);
});

test('serial port helpers prioritize FTDI devices, cap at 8, and desktop/prepare.mjs stages every local main.cjs require', async () => {
  assert.equal(parseUsbId('1027'), 0x0403);
  assert.equal(parseUsbId('0x0403'), 0x0403);
  assert.equal(parseUsbId('0403'), 0x0403);
  assert.equal(parseUsbId('invalid'), null);
  assert.equal(isFtdiSerialPort({ vendorId: '1027' }), true);
  assert.equal(isFtdiSerialPort({ vendorId: '2341' }), false);

  assert.equal(
    serialDeviceKey({ vendorId: '1027', productId: '24577', serialNumber: 'EN12345' }),
    '403:6001:EN12345',
  );
  const ports = Array.from({ length: 10 }, (_, i) => ({
    portId: `p${i}`,
    vendorId: i === 9 ? '1027' : '1234',
    productId: '0001',
    portName: `COM${i + 1}`,
  }));
  const visible = selectVisibleSerialPorts(ports, 8);
  assert.equal(visible.length, 8);
  assert.equal(visible[0].portId, 'p9', 'FTDI DMX interface must be listed first');

  // Guard: every local require('./...') reachable from desktop/main.cjs must be staged by desktop/prepare.mjs.
  const prepareSource = await readFile(path.join(root, 'desktop', 'prepare.mjs'), 'utf8');
  const generatedEntries = {
    'psn-protocol.cjs': "'psn-protocol': path.join(root, 'src', 'tracking', 'psnProtocol.ts')",
    'mvr-xchange-protocol.cjs': "'mvr-xchange-protocol': path.join(source, 'mvr-xchange-protocol-entry.mjs')",
  };
  const queue = ['main.cjs'];
  const visited = new Set(queue);
  const localRequires = [];
  while (queue.length > 0) {
    const file = queue.shift();
    const source = await readFile(path.join(root, 'desktop', file), 'utf8');
    for (const match of source.matchAll(/require\(['"]\.\/([^'"]+)['"]\)/g)) {
      const mod = match[1];
      if (!visited.has(mod)) {
        visited.add(mod);
        localRequires.push(mod);
        if (!Object.hasOwn(generatedEntries, mod)) queue.push(mod);
      }
    }
  }
  assert.ok(localRequires.includes('dmx-packets.cjs'));
  assert.ok(localRequires.includes('dmx-sender.cjs'));
  assert.ok(localRequires.includes('dmx-ipc.cjs'));
  assert.ok(localRequires.includes('osc-packets.cjs'));
  assert.ok(localRequires.includes('artnet-rx.cjs'));
  assert.ok(localRequires.includes('artnet-input.cjs'));
  assert.ok(localRequires.includes('psn-input.cjs'));
  assert.ok(localRequires.includes('psn-protocol.cjs'));
  assert.ok(localRequires.includes('mvr-xchange.cjs'));
  assert.ok(localRequires.includes('mvr-xchange-protocol.cjs'));
  assert.ok(localRequires.includes('quit-drain.cjs'));
  assert.ok(localRequires.includes('show-control-service.cjs'));
  assert.ok(localRequires.includes('show-control-ipc.cjs'));
  assert.ok(localRequires.includes('viewer-ipc.cjs'));
  assert.ok(localRequires.includes('output-interlock.cjs'));
  assert.ok(localRequires.includes('ai-bridge-tools.cjs'));
  assert.ok(localRequires.includes('ai-bridge-service.cjs'));
  assert.ok(localRequires.includes('ai-bridge-ipc.cjs'));
  assert.ok(localRequires.includes('ai-helper.cjs'));
  for (const mod of localRequires) {
    assert.ok(
      prepareSource.includes(generatedEntries[mod] ?? `'${mod}'`),
      `desktop/prepare.mjs must stage ${mod} reachable from desktop/main.cjs`,
    );
  }
});

test('main-process DMX IPC handlers enforce sender, mainFrame, window ownership (M2) and post-bind liveness (H1)', async () => {
  const { createDmxIpcHandlers } = require('../desktop/dmx-ipc.cjs');
  let ownerId = null;
  let running = false;
  let active = false;
  let shutdownReason = null;
  let lastUpdate = null;
  const fakeDmx = {
    get ownerId() { return ownerId; },
    get active() { return active; },
    isRunning: () => running,
    listInterfaces: () => [{ name: 'Loopback', address: '127.0.0.1', netmask: '255.0.0.0', broadcast: null, internal: true }],
    getStatus: () => ({ enabled: running, state: running ? 'running' : 'idle' }),
    update: (u, data) => { lastUpdate = { u, byte0: data[0], len: data.byteLength }; return true; },
    enable: async (_cfg, id) => { ownerId = id; running = true; active = true; return { enabled: true }; },
    shutdown: async (reason) => { shutdownReason = reason; ownerId = null; running = false; active = false; return { enabled: false }; },
    discover: async () => ({ nodes: [], warning: null }),
  };
  const { onFrame, onControl } = createDmxIpcHandlers(() => fakeDmx);

  function makeEvent({ id = 1, url = 'stageforge://app/', frameUrl = url, isSubframe = false, destroyed = false } = {}) {
    const mainFrame = { url };
    const senderFrame = isSubframe ? { url: frameUrl } : mainFrame;
    let isDestroyedFlag = destroyed;
    let bgThrottling = true;
    return {
      senderFrame,
      sender: {
        id,
        mainFrame,
        getURL: () => url,
        isDestroyed: () => isDestroyedFlag,
        setDestroyed: (v) => { isDestroyedFlag = v; },
        setBackgroundThrottling: (v) => { bgThrottling = v; },
        get bgThrottling() { return bgThrottling; },
      },
    };
  }

  // Reject hostile origin, subframe, destroyed sender, and unknown command keys.
  await assert.rejects(() => onControl(makeEvent({ url: 'https://evil.example/' }), { type: 'getStatus' }), /Unauthorized/);
  await assert.rejects(() => onControl(makeEvent({ isSubframe: true }), { type: 'getStatus' }), /Unauthorized/);
  await assert.rejects(() => onControl(makeEvent({ destroyed: true }), { type: 'getStatus' }), /Unauthorized/);
  await assert.rejects(() => onControl(makeEvent(), { type: 'getStatus', extra: 1 }), /Unexpected/);

  // Window 1 enables live output.
  const win1 = makeEvent({ id: 1 });
  await onControl(win1, { type: 'enable', config: { protocol: 'sacn' } });
  assert.equal(win1.sender.bgThrottling, false);

  // Offset Uint8Array(512) slice from owning window succeeds; wrong length / Int8Array / wrong owner fail.
  const backing = new Uint8Array(600);
  backing[16] = 177;
  const slice512 = backing.subarray(16, 528);
  assert.equal(onFrame(win1, 1, slice512), true);
  assert.deepEqual(lastUpdate, { u: 1, byte0: 177, len: 512 });
  assert.equal(onFrame(win1, 1, new Int8Array(512)), false);
  assert.equal(onFrame(win1, 3, slice512), false);

  // M2 & Pass 2 L4: Window 2 cannot send frames, sees enabled: false, cannot disable, and cannot hijack enable while Window 1 owns live output.
  const win2 = makeEvent({ id: 2 });
  assert.equal(onFrame(win2, 1, slice512), false);
  const win2Status = await onControl(win2, { type: 'getStatus' });
  assert.equal(win2Status.enabled, false, 'non-owner window must not falsely report LIVE');
  await assert.rejects(() => onControl(win2, { type: 'disable' }), /owned by another/);
  await assert.rejects(() => onControl(win2, { type: 'enable', config: { protocol: 'sacn' } }), /already active in another/);

  // Window 1 disables cleanly.
  await onControl(win1, { type: 'disable' });
  assert.equal(shutdownReason, 'disable');

  // H1: if sender is destroyed during async enable(), handler shuts down immediately and rejects.
  const dyingWin = makeEvent({ id: 3 });
  fakeDmx.enable = async (_cfg, id) => {
    ownerId = id; running = true; active = true;
    dyingWin.sender.setDestroyed(true);
    return { enabled: true };
  };
  await assert.rejects(() => onControl(dyingWin, { type: 'enable', config: { protocol: 'sacn' } }), /closed or navigated/);
  assert.equal(shutdownReason, 'owner-gone');
  assert.equal(running, false);
});

test('viewer-ipc enforces sender/type checks, disables mutating File menus, and blocks DMX & show-control activation while allowing disable/stop', async () => {
  const { MUTATING_FILE_MENU_IDS, createViewerModeTracker, createViewerIpcHandler } = require('../desktop/viewer-ipc.cjs');
  const { createDmxIpcHandlers } = require('../desktop/dmx-ipc.cjs');
  const { createShowControlIpcHandlers } = require('../desktop/show-control-ipc.cjs');

  const tracker = createViewerModeTracker();
  const menuItems = new Map(MUTATING_FILE_MENU_IDS.map((id) => [id, { id, enabled: true }]));
  const openViewerItem = { id: 'file-open-viewer', enabled: true };
  menuItems.set('file-open-viewer', openViewerItem);
  const fakeMenu = { getMenuItemById: (id) => menuItems.get(id) ?? null };

  let enterCalls = [];
  let stateChanges = [];
  const onSetViewerMode = createViewerIpcHandler({
    tracker,
    onEnterViewer: async (wcId) => { enterCalls.push(wcId); },
    onStateChanged: (wcId, active) => {
      stateChanges.push([wcId, active]);
      tracker.applyMenuRestrictions(fakeMenu, active);
    },
  });

  function makeEvent({ id = 7, url = 'stageforge://app/', isSubframe = false } = {}) {
    const mainFrame = { url };
    return {
      senderFrame: isSubframe ? { url } : mainFrame,
      sender: { id, mainFrame, getURL: () => url, isDestroyed: () => false, setBackgroundThrottling: () => {} },
    };
  }

  // Reject hostile sender, subframe, and non-boolean flag.
  await assert.rejects(() => onSetViewerMode(makeEvent({ url: 'https://evil.example/' }), true), /Unauthorized/);
  await assert.rejects(() => onSetViewerMode(makeEvent({ isSubframe: true }), true), /Unauthorized/);
  await assert.rejects(() => onSetViewerMode(makeEvent(), 'yes'), /boolean/);

  // Enter viewer mode -> tracker marks window, calls onEnterViewer, disables mutating File menus, keeps Open in viewer enabled.
  const win = makeEvent({ id: 7 });
  assert.deepEqual(await onSetViewerMode(win, true), { viewer: true });
  assert.equal(tracker.isViewerWindow(7), true);
  assert.deepEqual(enterCalls, [7]);
  for (const id of MUTATING_FILE_MENU_IDS) {
    assert.equal(menuItems.get(id).enabled, false, `menu ${id} must be disabled in viewer mode`);
  }
  assert.equal(openViewerItem.enabled, true, 'file-open-viewer must remain enabled in viewer mode');

  // DMX & show-control handlers reject activation/frames while restricted, but allow disable/stop/getStatus.
  const dmxShutdowns = [];
  const scShutdowns = [];
  const fakeDmx = {
    ownerId: 7,
    active: false,
    isRunning: () => true,
    listInterfaces: () => [],
    getStatus: () => ({ enabled: true, state: 'running' }),
    update: () => true,
    enable: async () => ({ enabled: true }),
    shutdown: async (reason) => { dmxShutdowns.push(reason); return { enabled: false, state: 'idle' }; },
    discover: async () => ({ nodes: [], warning: null }),
  };
  const fakeSc = {
    ownerId: 7,
    active: false,
    getStatus: () => ({ active: true, oscRxListening: true }),
    configure: async () => ({ active: true }),
    send: () => true,
    shutdown: async () => { scShutdowns.push('stop'); return { active: false }; },
  };
  const isRestricted = (wcId) => tracker.isViewerWindow(wcId);
  const dmxHandlers = createDmxIpcHandlers(() => fakeDmx, { isRestricted });
  const scHandlers = createShowControlIpcHandlers(() => fakeSc, { isRestricted });

  assert.equal(dmxHandlers.onFrame(win, 1, new Uint8Array(512)), false);
  await assert.rejects(() => dmxHandlers.onControl(win, { type: 'enable', config: { protocol: 'sacn' } }), /pitch viewer/);
  await assert.rejects(() => dmxHandlers.onControl(win, { type: 'discover', iface: '127.0.0.1' }), /pitch viewer/);
  assert.equal((await dmxHandlers.onControl(win, { type: 'getStatus' })).enabled, false);
  await dmxHandlers.onControl(win, { type: 'disable' });
  assert.deepEqual(dmxShutdowns, ['disable']);

  await assert.rejects(() => scHandlers.onControl(win, { type: 'configure', config: {} }), /pitch viewer/);
  assert.equal(await scHandlers.onControl(win, { type: 'send', payload: { kind: 'feedback' } }), false);
  assert.equal((await scHandlers.onControl(win, { type: 'getStatus' })).active, false);
  await scHandlers.onControl(win, { type: 'stop' });
  assert.deepEqual(scShutdowns, ['stop']);

  // Exit viewer mode -> re-enables all File menu items.
  assert.deepEqual(await onSetViewerMode(win, false), { viewer: false });
  assert.equal(tracker.isViewerWindow(7), false);
  for (const id of MUTATING_FILE_MENU_IDS) {
    assert.equal(menuItems.get(id).enabled, true, `menu ${id} must re-enable on exit`);
  }

  // QA regression (post-bind race): entering viewer mode while async enable/configure is in-flight
  // must immediately shut down the bound service and reject.
  dmxShutdowns.length = 0;
  scShutdowns.length = 0;
  fakeDmx.enable = async () => {
    tracker.setViewerWindow(7, true);
    return { enabled: true };
  };
  await assert.rejects(
    () => dmxHandlers.onControl(win, { type: 'enable', config: { protocol: 'sacn' } }),
    /pitch viewer/,
  );
  assert.deepEqual(dmxShutdowns, ['viewer-mode']);

  tracker.setViewerWindow(7, false);
  fakeSc.configure = async () => {
    tracker.setViewerWindow(7, true);
    return { active: true };
  };
  await assert.rejects(
    () => scHandlers.onControl(win, { type: 'configure', config: {} }),
    /pitch viewer/,
  );
  assert.deepEqual(scShutdowns, ['stop']);

  // Sprint 24 (review-06 R1): main.cjs wires requireArmedClaim: true so un-armed DMX enable IPC is rejected,
  // and releasing the 'armed' claim mid-enable shuts down DMX immediately.
  const mainSrc = await readFile(path.join(root, 'desktop', 'main.cjs'), 'utf8');
  assert.match(mainSrc, /createDmxIpcHandlers\(\(\)\s*=>\s*dmx,\s*\{[\s\S]*?requireArmedClaim:\s*true/);

  const { createOutputInterlock } = require('../desktop/output-interlock.cjs');
  tracker.setViewerWindow(7, false);
  dmxShutdowns.length = 0;
  fakeDmx.enable = async () => ({ enabled: true, state: 'running' });
  const interlock = createOutputInterlock({ isDmxActive: () => false });
  const armedDmxHandlers = createDmxIpcHandlers(() => fakeDmx, {
    isRestricted,
    interlock,
    requireArmedClaim: true,
  });

  // Without claiming 'armed', direct dmxControl({ type: 'enable' }) MUST reject.
  await assert.rejects(
    () => armedDmxHandlers.onControl(win, { type: 'enable', config: { protocol: 'sacn' } }),
    /Arm live DMX output/i,
  );

  // Claiming 'armed' allows enable to succeed.
  assert.equal(interlock.claimOutput(7, 'armed').ok, true);
  assert.equal((await armedDmxHandlers.onControl(win, { type: 'enable', config: { protocol: 'sacn' } })).enabled, true);

  // If 'armed' is released while async dmx.enable() is in flight (e.g. WebGL context loss), main shuts down DMX!
  fakeDmx.enable = async () => {
    interlock.releaseOutput(7, 'armed');
    return { enabled: true, state: 'running' };
  };
  await assert.rejects(
    () => armedDmxHandlers.onControl(win, { type: 'enable', config: { protocol: 'sacn' } }),
    /Arm live DMX output/i,
  );
  assert.deepEqual(dmxShutdowns, ['disarmed']);
});

test('prepare.mjs validates SPDX licences, resolves nested node_modules and skips licence directories', async () => {
  assert.equal(isPermissiveSpdx('MIT'), true);
  assert.equal(isPermissiveSpdx('ISC'), true);
  assert.equal(isPermissiveSpdx('BSD-2-Clause'), true);
  assert.equal(isPermissiveSpdx('BSD-3-Clause'), true);
  assert.equal(isPermissiveSpdx('0BSD'), true);
  assert.equal(isPermissiveSpdx('Apache-2.0'), true);
  assert.equal(isPermissiveSpdx('(MIT OR Apache-2.0)'), true);
  assert.equal(isPermissiveSpdx('(GPL-3.0 OR MIT)'), true);
  assert.equal(isPermissiveSpdx('(MIT AND BSD-3-Clause)'), true);
  assert.equal(isPermissiveSpdx('GPL-3.0'), false);
  assert.equal(isPermissiveSpdx('LGPL-2.1'), false);
  assert.equal(isPermissiveSpdx('(MIT AND GPL-3.0)'), false);
  assert.equal(isPermissiveSpdx('MIT WITH CustomException'), false);
  assert.equal(isPermissiveSpdx('UNKNOWN'), false);

  assert.equal(readLicenseField({ license: { type: 'MIT' } }), 'MIT');
  assert.equal(readLicenseField({ licenses: [{ type: 'MIT' }, { type: 'ISC' }] }), 'MIT AND ISC');
  assert.equal(readLicenseField({}), 'UNKNOWN');

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'sf-notices-'));
  try {
    await writeFile(path.join(tmp, 'package.json'), JSON.stringify({
      name: 'demo', version: '1.0.0', dependencies: { 'pkg-a': '1.0.0' },
    }));
    const pkgA = path.join(tmp, 'node_modules', 'pkg-a');
    const nestedB = path.join(pkgA, 'node_modules', 'pkg-b');
    await mkdir(path.join(pkgA, 'licenses'), { recursive: true });
    await mkdir(nestedB, { recursive: true });
    await writeFile(path.join(pkgA, 'package.json'), JSON.stringify({
      name: 'pkg-a', version: '1.0.0', license: { type: 'MIT' }, dependencies: { 'pkg-b': '2.0.0' },
    }));
    await writeFile(path.join(pkgA, 'LICENSE'), 'MIT License A');
    await writeFile(path.join(nestedB, 'package.json'), JSON.stringify({
      name: 'pkg-b', version: '2.0.0', license: '(Apache-2.0 OR GPL-3.0)',
    }));
    await writeFile(path.join(nestedB, 'NOTICE.txt'), 'Apache Notice B');

    const notices = await thirdPartyNotices(tmp);
    assert.match(notices, /pkg-a 1\.0\.0 — MIT/);
    assert.match(notices, /MIT License A/);
    assert.match(notices, /pkg-b 2\.0\.0 — \(Apache-2\.0 OR GPL-3\.0\)/);
    assert.match(notices, /Apache Notice B/);

    // Non-permissive licence fails the build.
    await writeFile(path.join(nestedB, 'package.json'), JSON.stringify({
      name: 'pkg-b', version: '2.0.0', license: 'GPL-3.0-only',
    }));
    await assert.rejects(() => thirdPartyNotices(tmp), /non-permissive licence/);

    // Missing required dependency fails the build.
    await rm(nestedB, { recursive: true, force: true });
    await assert.rejects(() => thirdPartyNotices(tmp), /pkg-b is not installed/);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }

  // Real repo dependency tree must pass the fail-closed permissive-licence gate cleanly.
  const realNotices = await thirdPartyNotices(root);
  assert.match(realNotices, /fast-xml-parser/);
  assert.match(realNotices, /three/);
  assert.match(realNotices, /@modelcontextprotocol\/sdk/);
  assert.match(realNotices, /json-schema-typed/);
});

test('DL14-DL15: document-files validates .sfshow/.mvr magic bytes, argv extraction, atomic save, and ack-gated Recent Files', async () => {
  const {
    hasZipMagic,
    hasJsonObjectMagic,
    classifyDocumentSuffix,
    extractOpenPathFromArgv,
    normalizeSaveTargetPath,
    readValidatedDocumentFile,
    writeFileAtomic,
    createDocumentSessionManager,
  } = require(path.join(root, 'desktop', 'document-files.cjs'));

  assert.equal(hasZipMagic(Buffer.from([0x50, 0x4b, 0x03, 0x04])), true);
  assert.equal(hasZipMagic(Buffer.from('not a zip')), false);
  assert.equal(hasJsonObjectMagic(Buffer.from('  \n\t{"ok":true}')), true);
  assert.equal(hasJsonObjectMagic(Buffer.from([0xef, 0xbb, 0xbf, 0x7b, 0x7d])), true);
  assert.equal(hasJsonObjectMagic(Buffer.from('[1,2,3]')), false);

  // Strict OS suffix classification: .sfshow & .mvr allowed, generic .zip/.json rejected unless dialog flag set.
  assert.equal(classifyDocumentSuffix('concert.sfshow')?.kind, 'sfshow');
  assert.equal(classifyDocumentSuffix('concert.sfshow')?.canDirectSave, true);
  assert.equal(classifyDocumentSuffix('concert.mvr')?.kind, 'mvr');
  assert.equal(classifyDocumentSuffix('concert.mvr')?.canDirectSave, false);
  assert.equal(classifyDocumentSuffix('rig.stageforge.json')?.canDirectSave, false);
  assert.equal(classifyDocumentSuffix('plain.zip', { allowGenericDialogExt: false }), null);
  assert.equal(classifyDocumentSuffix('plain.json', { allowGenericDialogExt: false }), null);
  assert.equal(classifyDocumentSuffix('plain.zip', { allowGenericDialogExt: true })?.kind, 'bundle');
  // V3 desktop open-filter contract: .glb is imported via Stage Designer, never classified as a standalone show or argv target.
  assert.equal(classifyDocumentSuffix('prop.glb', { allowGenericDialogExt: false }), null);
  assert.equal(classifyDocumentSuffix('prop.glb', { allowGenericDialogExt: true }), null);

  // Argv extraction ignores flags, executable, generic .zip/.json, and .glb props; picks first StageForge file.
  assert.equal(extractOpenPathFromArgv(['StageForge.exe', '--user-data-dir=foo', 'plain.zip', 'notes.json', 'prop.glb']), null);
  const picked = extractOpenPathFromArgv(['StageForge.exe', '--flag', 'demo/live.sfshow', 'other.mvr']);
  assert.ok(picked && picked.endsWith(path.join('demo', 'live.sfshow')));

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'sf-docfiles-'));
  try {
    const sfshowPath = path.join(tmp, 'gig.sfshow');
    const badSfshowPath = path.join(tmp, 'fake.sfshow');
    const mvrPath = path.join(tmp, 'rig.mvr');
    const jsonPath = path.join(tmp, 'custom.json');
    const zipBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
    await writeFileAtomic(sfshowPath, new Uint8Array(zipBytes));
    await writeFileAtomic(badSfshowPath, 'not actually a zip archive');
    await writeFileAtomic(mvrPath, new Uint8Array(zipBytes));
    await writeFileAtomic(jsonPath, '{"name":"Custom Rig"}');

    // Atomic save leaves no temporary files behind.
    const names = await readdir(tmp);
    assert.equal(names.some((n) => n.startsWith('.stageforge-tmp-')), false);

    const validSfshow = await readValidatedDocumentFile(sfshowPath, { allowGenericDialogExt: false });
    assert.equal(validSfshow.command, 'openBundle');
    assert.equal(validSfshow.canDirectSave, true);
    assert.equal(validSfshow.saveFormat, 'sfshow');

    // Spoofed .sfshow without ZIP magic is rejected before handing to renderer.
    await assert.rejects(
      () => readValidatedDocumentFile(badSfshowPath, { allowGenericDialogExt: false }),
      /not a valid ZIP archive/,
    );
    // Viewer rejects .mvr cleanly.
    await assert.rejects(
      () => readValidatedDocumentFile(mvrPath, { viewerOnly: true, allowGenericDialogExt: true }),
      /Pitch viewer opens StageForge shows/,
    );
    // V3 desktop open-filter contract: opening a .glb as a standalone document or in Pitch Viewer fails closed
    // with an explicit redirect to Stage Designer → Import GLB 3D model, and neither openFilters nor viewerOpenFilters lists 'glb'.
    const glbPath = path.join(tmp, 'scenic-prop.glb');
    await writeFileAtomic(glbPath, new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00]));
    await assert.rejects(
      () => readValidatedDocumentFile(glbPath, { viewerOnly: false, allowGenericDialogExt: true }),
      /Stage Designer → Import GLB 3D model/,
    );
    await assert.rejects(
      () => readValidatedDocumentFile(glbPath, { viewerOnly: true, allowGenericDialogExt: true }),
      /Pitch viewer opens StageForge shows.*read-only.*Stage Designer → Import GLB 3D model/,
    );
    const mainSource = await readFile(path.join(root, 'desktop', 'main.cjs'), 'utf8');
    const openFilterMatch = /const openFilters\s*=\s*\[([\s\S]*?)\];/.exec(mainSource);
    const viewerFilterMatch = /const viewerOpenFilters\s*=\s*\[([\s\S]*?)\];/.exec(mainSource);
    assert.ok(openFilterMatch && !/['"]glb['"]/.test(openFilterMatch[1]), 'openFilters must stay whole-document-only');
    assert.ok(viewerFilterMatch && !/['"]glb['"]/.test(viewerFilterMatch[1]), 'viewerOpenFilters must stay read-only show/bundle-only');

    const updates = [];
    const session = createDocumentSessionManager({
      userDataDir: tmp,
      onRecentChanged: (list) => updates.push(list),
    });
    await session.loadRecent();

    // Failed renderer ack MUST NOT add file to Recent or set currentDocument (DL15).
    const badToken = session.issueOpenToken(1, validSfshow);
    const badAck = await session.ackOpen(1, { openToken: badToken, ok: false });
    assert.equal(badAck.accepted, false);
    assert.equal(session.listPublicRecent().length, 0);
    assert.equal(session.getCurrentDocument(1), null);

    // Valid renderer ack updates currentDocument and Recent Files with opaque IDs only (no filePath).
    const goodToken = session.issueOpenToken(1, validSfshow);
    const goodAck = await session.ackOpen(1, { openToken: goodToken, ok: true, title: 'My Gig' });
    assert.equal(goodAck.accepted, true);
    assert.equal(goodAck.canDirectSave, true);
    const pubRecent = session.listPublicRecent();
    assert.equal(pubRecent.length, 1);
    assert.equal(pubRecent[0].title, 'My Gig');
    assert.equal(pubRecent[0].displayName, 'gig.sfshow');
    assert.equal('filePath' in pubRecent[0], false, 'Renderer must never receive raw filesystem paths');
    assert.equal(session.resolveRecentPath(pubRecent[0].id), path.resolve(sfshowPath));

    // Generic .json rig file downgraded via restrictDirectSave: true requires Save As.
    const validJson = await readValidatedDocumentFile(jsonPath, { allowGenericDialogExt: true });
    const rigToken = session.issueOpenToken(1, validJson);
    const rigAck = await session.ackOpen(1, { openToken: rigToken, ok: true, title: 'Custom Rig', restrictDirectSave: true });
    assert.equal(rigAck.accepted, true);
    assert.equal(rigAck.canDirectSave, false);
    assert.equal(rigAck.saveFormat, null);
    assert.equal(session.getCurrentDocument(1)?.canDirectSave, false);

    // A second delivery can race a successful installation whose acknowledgement is still in flight.
    const installed = session.issueOpenToken(1, validSfshow);
    const declined = session.issueOpenToken(1, validJson);
    assert.equal((await session.ackOpen(1, { openToken: installed, ok: true })).accepted, true);
    assert.equal((await session.ackOpen(1, { openToken: declined, ok: false })).accepted, false);
    assert.equal(session.getCurrentDocument(1).displayName, validSfshow.displayName);

    // A newer successful acknowledgement retires older tokens before they can rebind the file.
    const olderTok = session.issueOpenToken(1, validSfshow);
    const newerTok = session.issueOpenToken(1, validJson);
    // M5: Loose-show opened from generic .json preserves 'loose-show' saveFormat when resolvedSaveFormat is supplied.
    const looseAck = await session.ackOpen(1, { openToken: newerTok, ok: true, title: 'Loose Show', resolvedSaveFormat: 'loose-show' });
    assert.equal(looseAck.accepted, true);
    assert.equal(looseAck.saveFormat, 'loose-show');
    assert.ok(typeof looseAck.docGeneration === 'string' && looseAck.docGeneration.startsWith('doc-gen-'));
    const staleAck = await session.ackOpen(1, { openToken: olderTok, ok: true, title: 'Stale' });
    assert.equal(staleAck.accepted, false);
    assert.equal(session.getCurrentDocument(1).docGeneration, looseAck.docGeneration);

    // M2: normalizeSaveTargetPath blocks cross-format overwrites and appends default extension when omitted.
    assert.ok(normalizeSaveTargetPath(path.join(tmp, 'myshow'), 'sfshow').endsWith('myshow.sfshow'));
    assert.ok(normalizeSaveTargetPath(path.join(tmp, 'myshow.sfshow'), 'sfshow').endsWith('myshow.sfshow'));
    assert.throws(() => normalizeSaveTargetPath(path.join(tmp, 'oops.mvr'), 'sfshow'), /requires a \.sfshow/);
    assert.throws(() => normalizeSaveTargetPath(path.join(tmp, 'oops.json'), 'sfshow'), /requires a \.sfshow/);
    assert.throws(() => normalizeSaveTargetPath(path.join(tmp, 'rig.stageforge.json'), 'show'), /requires a \.stageforge\.show\.json/);
    // M2: commitSavedPath on a non-direct-saveable path clears prior currentDocument rather than keeping it stale.
    const cleared = await session.commitSavedPath(1, { filePath: mvrPath, title: 'MVR' });
    assert.equal(cleared, null);
    assert.equal(session.getCurrentDocument(1), null);

    // M1 Round 2: commitSavedPath with stale expectedWindowEpoch (another show opened while save ran) MUST NOT clobber currentDocs.
    const epochBeforeOpen = session.getWindowEpoch(1);
    const showBTok = session.issueOpenToken(1, validSfshow);
    const showBAck = await session.ackOpen(1, { openToken: showBTok, ok: true, title: 'Show B' });
    assert.equal(showBAck.accepted, true);
    const staleCommit = await session.commitSavedPath(1, {
      filePath: jsonPath,
      title: 'Stale Show A',
      format: 'show',
      expectedWindowEpoch: epochBeforeOpen,
    });
    assert.equal(staleCommit.stale, true);
    assert.equal(session.getCurrentDocument(1)?.displayName, 'gig.sfshow', 'Show B must remain currentDocument');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('an older native save cannot replace a newer file through a directory alias', async () => {
  const { createDocumentSaveQueue, writeFileAtomic } = require('../desktop/document-files.cjs');
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'stageforge-save-order-'));
  try {
    const directory = path.join(tmp, 'actual');
    const alias = path.join(tmp, 'alias');
    await mkdir(directory);
    await symlink(directory, alias, process.platform === 'win32' ? 'junction' : 'dir');
    const file = path.join(directory, 'show.stageforge.show.json');
    const queue = createDocumentSaveQueue();
    const older = queue.begin(1);
    const newer = queue.begin(2);
    assert.equal(await newer.write(path.join(alias, path.basename(file)), 'newer', () => true), true);
    newer.finish();
    assert.equal(await older.write(file, 'older', () => true), false);
    older.finish();
    assert.equal(await writeFileAtomic(file, 'stale after fsync', () => false), false);
    assert.equal(await readFile(file, 'utf8'), 'newer');
    assert.deepEqual(await readdir(directory), [path.basename(file)]);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('DL17: window-state clamps off-screen/unplugged monitor bounds onto active display workArea', async () => {
  const { clampWindowBounds, loadWindowBounds, saveWindowBounds } = require(path.join(root, 'desktop', 'window-state.cjs'));
  const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }];

  // Window previously on an unplugged secondary monitor at x=3000 gets clamped back inside primary workArea.
  const clamped = clampWindowBounds({ x: 3000, y: 200, width: 1440, height: 900, maximized: false }, displays);
  assert.ok(clamped.x >= 0 && clamped.x + clamped.width <= 1920);
  assert.ok(clamped.y >= 0 && clamped.y + clamped.height <= 1040);

  // Oversized window shrinks to fit workArea without losing minimum usability.
  const shrunk = clampWindowBounds({ x: -200, y: -200, width: 4000, height: 3000, maximized: true }, displays);
  assert.equal(shrunk.width, 1920);
  assert.equal(shrunk.height, 1040);
  assert.equal(shrunk.x, 0);
  assert.equal(shrunk.y, 0);
  assert.equal(shrunk.maximized, true);

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'sf-winbounds-'));
  try {
    await saveWindowBounds(tmp, { x: 120, y: 80, width: 1280, height: 760, maximized: false });
    const loaded = await loadWindowBounds(tmp, displays);
    assert.deepEqual(loaded, { x: 120, y: 80, width: 1280, height: 760, maximized: false });
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('DL17: release-check validates semver, strict GitHub release URLs, and manual check responses', async () => {
  const { compareSemver, isAllowedReleaseUrl, checkLatestGithubRelease } = require(path.join(root, 'desktop', 'release-check.cjs'));

  assert.equal(compareSemver('1.4.0', '1.3.0'), 1);
  assert.equal(compareSemver('v1.4.0', '1.4.0'), 0);
  assert.equal(compareSemver('1.3.9', '1.4.0'), -1);
  // L4: SemVer 2.0.0 numeric pre-release ordering (rc.10 > rc.9).
  assert.equal(compareSemver('1.4.0-rc.10', '1.4.0-rc.9'), 1);
  assert.equal(compareSemver('1.4.0-rc.2', '1.4.0-rc.10'), -1);

  assert.equal(isAllowedReleaseUrl('https://github.com/jbrick2070/stageforge/releases'), true);
  assert.equal(isAllowedReleaseUrl('https://github.com/jbrick2070/stageforge/releases/tag/v1.5.0'), true);
  assert.equal(isAllowedReleaseUrl('https://github.com/jbrick2070/stageforge/releases-spoof/v1.5.0'), false);
  assert.equal(isAllowedReleaseUrl('https://github.com/evil/stageforge/releases/tag/v1.5.0'), false);
  assert.equal(isAllowedReleaseUrl('http://github.com/jbrick2070/stageforge/releases/tag/v1.5.0'), false);
  assert.equal(isAllowedReleaseUrl('javascript:alert(1)'), false);

  const newer = await checkLatestGithubRelease({
    currentVersion: '1.4.0',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'v1.5.0',
        name: 'StageForge 1.5.0',
        html_url: 'https://github.com/jbrick2070/stageforge/releases/tag/v1.5.0',
        published_at: '2026-12-20T00:00:00Z',
      }),
    }),
  });
  assert.equal(newer.status, 'update-available');
  assert.equal(newer.latestVersion, '1.5.0');

  const current = await checkLatestGithubRelease({
    currentVersion: '1.4.0',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: 'v1.4.0',
        html_url: 'https://github.com/jbrick2070/stageforge/releases/tag/v1.4.0',
      }),
    }),
  });
  assert.equal(current.status, 'up-to-date');

  const noneYet = await checkLatestGithubRelease({
    currentVersion: '1.4.0',
    fetchImpl: async () => ({ ok: false, status: 404 }),
  });
  assert.equal(noneYet.status, 'up-to-date');

  const offline = await checkLatestGithubRelease({
    currentVersion: '1.4.0',
    fetchImpl: async () => { throw new Error('network down'); },
  });
  assert.equal(offline.status, 'error');
});

test('DL14 & DL16: desktop/builder.cjs registers .sfshow/.mvr only, configures Win+Mac targets & privacy, and fails closed in signed mode', async () => {
  const builderPath = path.join(root, 'desktop', 'builder.cjs');
  const prevSigned = process.env.STAGEFORGE_RELEASE_SIGNED;
  const prevPlatform = process.env.STAGEFORGE_TARGET_PLATFORM;
  try {
    delete process.env.STAGEFORGE_RELEASE_SIGNED;
    delete process.env.STAGEFORGE_TARGET_PLATFORM;
    delete require.cache[builderPath];
    const cfg = require(builderPath);

    // File associations: .sfshow (Owner) and .mvr (Alternate) ONLY — never .zip or .json.
    const exts = cfg.fileAssociations.map((a) => a.ext);
    assert.deepEqual(exts, ['sfshow', 'mvr']);
    assert.equal(cfg.fileAssociations[0].rank, 'Owner');
    assert.equal(cfg.fileAssociations[1].rank, 'Alternate');

    // Targets: Win NSIS + portable (x64); Mac DMG + ZIP (arm64, x64).
    assert.deepEqual(cfg.win.target.map((t) => t.target).sort(), ['nsis', 'portable']);
    assert.deepEqual(cfg.mac.target.map((t) => t.target).sort(), ['dmg', 'zip']);
    for (const t of cfg.mac.target) {
      assert.deepEqual([...t.arch].sort(), ['arm64', 'x64']);
    }
    assert.ok(cfg.mac.extendInfo.NSLocalNetworkUsageDescription.includes('Art-Net'));
    assert.ok(cfg.mac.extendInfo.NSLocalNetworkUsageDescription.includes('sACN'));
    assert.ok(cfg.mac.extendInfo.NSMicrophoneUsageDescription.length > 10);
    assert.ok(cfg.mac.extendInfo.NSCameraUsageDescription.length > 10);
    assert.equal(cfg.mac.entitlements, 'desktop/entitlements.mac.plist');
    const plistText = await readFile(path.join(root, 'desktop', 'entitlements.mac.plist'), 'utf8');
    assert.match(plistText, /<key>com\.apple\.security\.device\.camera<\/key>\s*<true\/>/);

    // Fail-closed signed release lane refuses to build without signing credentials.
    process.env.STAGEFORGE_RELEASE_SIGNED = '1';
    delete require.cache[builderPath];
    if (process.platform === 'win32') {
      assert.throws(() => require(builderPath), /STAGEFORGE_RELEASE_SIGNED=1 on Windows requires/);
    } else if (process.platform === 'darwin') {
      assert.throws(() => require(builderPath), /STAGEFORGE_RELEASE_SIGNED=1 on macOS requires/);
    }
  } finally {
    if (prevSigned === undefined) delete process.env.STAGEFORGE_RELEASE_SIGNED;
    else process.env.STAGEFORGE_RELEASE_SIGNED = prevSigned;
    if (prevPlatform === undefined) delete process.env.STAGEFORGE_TARGET_PLATFORM;
    else process.env.STAGEFORGE_TARGET_PLATFORM = prevPlatform;
    delete require.cache[builderPath];
  }
});

test('Sprint 82 (Card A3): desktop/capture-permissions.cjs enforces editor-only camera + paginated display chooser, settle-once, null denial, and epoch invalidation', async () => {
  const {
    createCapturePermissionController,
    isViewerUrl,
    sanitizeSourceTitle,
  } = require(path.join(root, 'desktop', 'capture-permissions.cjs'));
  const { isAppPage, isEditorPage } = require(path.join(root, 'desktop', 'protocol.cjs'));

  // Title sanitization strips C0/C1/bidi chars and truncates cleanly
  assert.equal(sanitizeSourceTitle('\u202eEvil\x00Title\t\nHere', 'Window', 20), 'EvilTitle Here');
  assert.equal(sanitizeSourceTitle('   \u200b  ', 'Screen', 20), 'Screen');
  assert.equal(sanitizeSourceTitle('A'.repeat(80), 'Window', 12).length, 12);
  assert.equal(isViewerUrl('stageforge://app/?view'), true);
  assert.equal(isViewerUrl('stageforge://app/?foo=1&view=1'), true);
  assert.equal(isViewerUrl('stageforge://app/'), false);

  function makeHarness({ platform = 'win32', cameraStatus = 'granted', screenStatus = 'granted', pageSize = 7, getSourcesTimeoutMs = 10000 } = {}) {
    let nowMs = 1000;
    let getSourcesCalls = 0;
    let showMessageBoxCalls = 0;
    let askMediaCalls = [];
    let nextSources = [
      { id: 'window:self:0', name: 'StageForge 3D' },
      { id: 'window:200:0', name: 'Resolume\u202e Arena 7' },
      { id: 'screen:1:0', name: 'Display 1' },
    ];
    let getSourcesImpl = async () => nextSources;
    let showMessageBoxImpl = async (_win, opts) => ({ response: 0, opts });
    let askMediaImpl = async () => true;
    let lastDialogOpts = null;
    let lastSignal = null;
    const loaded = new Set([1]);
    const viewerIds = new Set();
    let focusedWcId = 1;

    const mainFrame1 = { id: 'mf-1' };
    const subFrame1 = { id: 'sf-1' };
    const wc1 = {
      id: 1,
      url: 'stageforge://app/',
      destroyed: false,
      mainFrame: mainFrame1,
      getURL() { return this.url; },
      isDestroyed() { return this.destroyed; },
    };
    const win1 = {
      webContents: wc1,
      destroyed: false,
      isDestroyed() { return this.destroyed; },
      getMediaSourceId() { return 'window:self:0'; },
    };

    const ctrl = createCapturePermissionController({
      dialog: {
        showMessageBox: async (win, opts) => {
          showMessageBoxCalls += 1;
          lastDialogOpts = opts;
          lastSignal = opts.signal;
          return showMessageBoxImpl(win, opts);
        },
      },
      desktopCapturer: {
        getSources: async (opts) => {
          getSourcesCalls += 1;
          return getSourcesImpl(opts);
        },
      },
      systemPreferences: {
        getMediaAccessStatus: (kind) => (kind === 'camera' ? cameraStatus : screenStatus),
        askForMediaAccess: async (kind) => {
          askMediaCalls.push(kind);
          return askMediaImpl(kind);
        },
      },
      BrowserWindow: {
        fromWebContents: (wc) => (wc === wc1 ? win1 : null),
        getFocusedWindow: () => (focusedWcId === 1 ? win1 : null),
        getAllWindows: () => [win1],
      },
      webContents: {
        fromFrame: (frame) => (frame === mainFrame1 || frame === subFrame1 ? wc1 : undefined),
      },
      isAppPage,
      isEditorPage,
      isViewerWindow: (id) => viewerIds.has(id),
      isLoadedWebContents: (id) => loaded.has(id),
      platform,
      now: () => nowMs,
      selectionTtlMs: 5000,
      pageSize,
      getSourcesTimeoutMs,
    });

    const request = (wc, permission, details) =>
      new Promise((resolve) => {
        let count = 0;
        const handled = ctrl.handleMediaPermissionRequest(
          wc,
          permission,
          (allowed) => {
            count += 1;
            assert.equal(count, 1, 'permission callback must settle exactly once');
            resolve(allowed);
          },
          details,
        );
        assert.equal(handled, true);
      });

    const displayReq = (req) => {
      let calls = 0;
      let settledValue = 'UNSET';
      ctrl.handleDisplayMediaRequest(req, (val) => {
        calls += 1;
        settledValue = val;
      });
      assert.equal(calls, 1, 'display-media callback must settle exactly once');
      return settledValue;
    };

    return {
      ctrl,
      wc1,
      win1,
      mainFrame1,
      subFrame1,
      loaded,
      viewerIds,
      request,
      displayReq,
      setFocused: (id) => { focusedWcId = id; },
      setCameraStatus: (s) => { cameraStatus = s; },
      setScreenStatus: (s) => { screenStatus = s; },
      setNow: (t) => { nowMs = t; },
      setSources: (s) => { nextSources = s; },
      setGetSourcesImpl: (fn) => { getSourcesImpl = fn; },
      setShowMessageBoxImpl: (fn) => { showMessageBoxImpl = fn; },
      setAskMediaImpl: (fn) => { askMediaImpl = fn; },
      counts: () => ({ getSourcesCalls, showMessageBoxCalls, askMediaCalls: [...askMediaCalls], lastDialogOpts, lastSignal }),
    };
  }

  // 1. Permission check matrix: camera allowed unfocused on loaded non-viewer editor; audio unchanged; denied in viewer/?view/subframe/xr/unloaded/denied OS
  {
    const h = makeHarness({ platform: 'win32', cameraStatus: 'granted' });
    assert.equal(h.ctrl.handleMediaPermissionCheck(h.wc1, 'serial', 'stageforge://app', {}), null);
    h.setFocused(null); // unfocused -> camera check MUST STILL return true for enumerateDevices stability
    assert.equal(h.ctrl.handleMediaPermissionCheck(h.wc1, 'media', 'stageforge://app', { mediaType: 'video', isMainFrame: true }), true);
    assert.equal(h.ctrl.handleMediaPermissionCheck(h.wc1, 'media', 'stageforge://app', { mediaType: 'audio', isMainFrame: true }), true);
    assert.equal(h.ctrl.handleMediaPermissionCheck(h.wc1, 'media', 'stageforge://app', { isMainFrame: true }), true);
    assert.equal(h.ctrl.handleMediaPermissionCheck(null, 'media', 'stageforge://app', { mediaType: 'video' }), false);
    assert.equal(h.ctrl.handleMediaPermissionCheck(h.wc1, 'media', 'https://evil.example', { mediaType: 'video' }), false);
    assert.equal(h.ctrl.handleMediaPermissionCheck(h.wc1, 'media', 'stageforge://app', { mediaType: 'video', isMainFrame: false }), false);

    // ?view boot URL denied
    h.wc1.url = 'stageforge://app/?view';
    assert.equal(h.ctrl.handleMediaPermissionCheck(h.wc1, 'media', 'stageforge://app', { mediaType: 'video' }), false);
    // xr-show.html denied
    h.wc1.url = 'stageforge://app/xr-show.html';
    assert.equal(h.ctrl.handleMediaPermissionCheck(h.wc1, 'media', 'stageforge://app', { mediaType: 'video' }), false);
    h.wc1.url = 'stageforge://app/';
    // Viewer tracker denied
    h.viewerIds.add(1);
    assert.equal(h.ctrl.handleMediaPermissionCheck(h.wc1, 'media', 'stageforge://app', { mediaType: 'video' }), false);
    h.viewerIds.delete(1);
    // Unloaded denied
    h.loaded.delete(1);
    assert.equal(h.ctrl.handleMediaPermissionCheck(h.wc1, 'media', 'stageforge://app', { mediaType: 'video' }), false);
    h.loaded.add(1);
    // Windows OS camera denied
    h.setCameraStatus('denied');
    assert.equal(h.ctrl.handleMediaPermissionCheck(h.wc1, 'media', 'stageforge://app', { mediaType: 'video' }), false);
  }

  // 2. Upfront denials on camera & display-capture: ZERO getSources / showMessageBox / askForMediaAccess calls
  {
    const h = makeHarness({ platform: 'darwin', cameraStatus: 'not-determined', screenStatus: 'granted' });
    // Unfocused
    h.setFocused(null);
    assert.equal(await h.request(h.wc1, 'media', { mediaTypes: ['video'], isMainFrame: true }), false);
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'], isMainFrame: true }), false);
    h.setFocused(1);
    // Mixed / empty / audio on display-capture
    assert.equal(await h.request(h.wc1, 'media', { mediaTypes: ['audio', 'video'], isMainFrame: true }), false);
    assert.equal(await h.request(h.wc1, 'media', { mediaTypes: [], isMainFrame: true }), false);
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video', 'audio'], isMainFrame: true }), false);
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['audio'], isMainFrame: true }), false);
    // Subframe & non-app origin
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'], isMainFrame: false }), false);
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'], requestingUrl: 'https://evil.example/' }), false);
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'], securityOrigin: 'https://evil.example' }), false);
    // ?view boot & Viewer tracker & xr-show.html & unloaded & destroyed
    h.wc1.url = 'stageforge://app/?view';
    assert.equal(await h.request(h.wc1, 'media', { mediaTypes: ['video'] }), false);
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), false);
    h.wc1.url = 'stageforge://app/xr-show.html';
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), false);
    h.wc1.url = 'stageforge://app/';
    h.viewerIds.add(1);
    assert.equal(await h.request(h.wc1, 'media', { mediaTypes: ['video'] }), false);
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), false);
    h.viewerIds.delete(1);
    h.loaded.delete(1);
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), false);
    h.loaded.add(1);
    h.wc1.destroyed = true;
    assert.equal(await h.request(h.wc1, 'media', { mediaTypes: ['video'] }), false);
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), false);
    h.wc1.destroyed = false;
    // macOS denied/restricted camera & screen refuse upfront with ZERO OS prompts
    h.setCameraStatus('denied');
    assert.equal(await h.request(h.wc1, 'media', { mediaTypes: ['video'] }), false);
    h.setCameraStatus('restricted');
    assert.equal(await h.request(h.wc1, 'media', { mediaTypes: ['video'] }), false);
    h.setScreenStatus('denied');
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), false);
    h.setScreenStatus('restricted');
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), false);

    const c = h.counts();
    assert.equal(c.getSourcesCalls, 0);
    assert.equal(c.showMessageBoxCalls, 0);
    assert.deepEqual(c.askMediaCalls, []);
  }

  // 3. macOS camera prompt: allows even if focus moves to system prompt, but denies if invalidated during await
  {
    const h = makeHarness({ platform: 'darwin', cameraStatus: 'not-determined' });
    h.setAskMediaImpl(async () => {
      h.setFocused(null); // System camera prompt takes focus!
      return true;
    });
    assert.equal(await h.request(h.wc1, 'media', { mediaTypes: ['video'] }), true);
    assert.deepEqual(h.counts().askMediaCalls, ['camera']);

    // Epoch bump (navigation / viewer entry) during askForMediaAccess denies
    h.setFocused(1);
    h.setAskMediaImpl(async () => {
      h.ctrl.invalidateWindow(1);
      return true;
    });
    assert.equal(await h.request(h.wc1, 'media', { mediaTypes: ['video'] }), false);
  }

  // 4. Display chooser: screens first, self-window excluded, sanitized titles, More… pagination, sanitized stream {video:{id,name}}, one-shot & expiry
  {
    const h = makeHarness({ pageSize: 2 });
    h.setSources([
      { id: 'window:self:0', name: 'StageForge 3D' },
      { id: 'window:10:0', name: 'Alpha\u202e' },
      { id: 'window:20:0', name: 'Resolume Arena Secret Title' },
      { id: 'screen:1:0', name: 'Main Monitor' },
    ]);
    let pageSeen = 0;
    h.setShowMessageBoxImpl(async (_win, opts) => {
      pageSeen += 1;
      if (pageSeen === 1) {
        // Screen listed FIRST, self-window excluded, page 1 has 2 items + More… + Cancel
        assert.deepEqual(opts.buttons, ['Screen: Main Monitor', 'Window: Alpha', 'More… (1/2)', 'Cancel']);
        assert.equal(opts.cancelId, 3);
        assert.equal(opts.defaultId, 3);
        return { response: 2 }; // Click "More…"
      }
      assert.deepEqual(opts.buttons, ['Window: Resolume Arena Secret Title', 'More… (2/2)', 'Cancel']);
      return { response: 0 }; // Select Resolume window
    });

    // Legacy chromeMediaSource / unapproved displayMedia request MUST deny with null (NEVER {})
    assert.equal(
      h.displayReq({
        frame: h.mainFrame1,
        securityOrigin: 'stageforge://app',
        userGesture: true,
        videoRequested: true,
        audioRequested: false,
      }),
      null,
    );

    const granted = await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] });
    assert.equal(granted, true);
    assert.equal(pageSeen, 2);

    // Reject audioRequested: true, userGesture: false, subframe, or wrong origin without consuming? Wait: even valid req consumes once
    assert.equal(
      h.displayReq({
        frame: h.mainFrame1,
        securityOrigin: 'stageforge://app',
        userGesture: false,
        videoRequested: true,
        audioRequested: false,
      }),
      null,
    );
    assert.equal(
      h.displayReq({
        frame: h.mainFrame1,
        securityOrigin: 'stageforge://app',
        userGesture: true,
        videoRequested: true,
        audioRequested: true,
      }),
      null,
    );
    assert.equal(
      h.displayReq({
        frame: h.subFrame1,
        securityOrigin: 'stageforge://app',
        userGesture: true,
        videoRequested: true,
        audioRequested: false,
      }),
      null,
    );

    // Valid display-media request consumes the one-shot selection with sanitized name (NO raw window title, NO audio)
    const streams = h.displayReq({
      frame: h.mainFrame1,
      securityOrigin: 'stageforge://app',
      userGesture: true,
      videoRequested: true,
      audioRequested: false,
    });
    assert.deepEqual(streams, { video: { id: 'window:20:0', name: 'Window' } });
    assert.equal('audio' in streams, false);

    // Replay of consumed selection MUST deny with null
    assert.equal(
      h.displayReq({
        frame: h.mainFrame1,
        securityOrigin: 'stageforge://app',
        userGesture: true,
        videoRequested: true,
        audioRequested: false,
      }),
      null,
    );

    // Expired selection (> 5000 ms) denies with null
    pageSeen = 0;
    h.setShowMessageBoxImpl(async () => ({ response: 0 })); // Picks Main Monitor (screen:1:0)
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), true);
    h.setNow(1000 + 5001);
    assert.equal(
      h.displayReq({
        frame: h.mainFrame1,
        securityOrigin: 'stageforge://app',
        userGesture: true,
        videoRequested: true,
        audioRequested: false,
      }),
      null,
    );
  }

  // 5. Overlap rejection, Cancel, rejected getSources, and epoch invalidation at BOTH awaits + AbortSignal
  {
    const h = makeHarness();
    let releaseBox;
    h.setShowMessageBoxImpl(() => new Promise((resolve) => { releaseBox = resolve; }));
    const firstPromise = h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] });
    await new Promise((r) => setTimeout(r, 10));
    // Overlapping request denied immediately without opening a second chooser
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), false);
    assert.equal(h.counts().showMessageBoxCalls, 1);
    // Cancel first request (cancelId = 2 for 2 eligible sources)
    releaseBox({ response: 2 });
    assert.equal(await firstPromise, false);

    // Next valid request works after cancel!
    h.setShowMessageBoxImpl(async () => ({ response: 0 }));
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), true);
    assert.deepEqual(
      h.displayReq({
        frame: h.mainFrame1,
        securityOrigin: 'stageforge://app',
        userGesture: true,
        videoRequested: true,
        audioRequested: false,
      }),
      { video: { id: 'screen:1:0', name: 'Screen' } },
    );

    // Rejected getSources settles false and releases chooserInFlight
    h.setGetSourcesImpl(async () => { throw new Error('OS capture unavailable'); });
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), false);
    h.setGetSourcesImpl(async () => [{ id: 'screen:1:0', name: 'Display 1' }]);

    // Epoch bump during getSources denies with ZERO dialog call
    const dialogsBefore = h.counts().showMessageBoxCalls;
    h.setGetSourcesImpl(async () => {
      h.ctrl.invalidateWindow(1);
      return [{ id: 'screen:1:0', name: 'Display 1' }];
    });
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), false);
    assert.equal(h.counts().showMessageBoxCalls, dialogsBefore);

    // Epoch bump (or suspend invalidateAll) during showMessageBox aborts signal and denies
    h.setGetSourcesImpl(async () => [{ id: 'screen:1:0', name: 'Display 1' }]);
    let releaseBox2;
    h.setShowMessageBoxImpl(() => new Promise((resolve) => { releaseBox2 = resolve; }));
    const p2 = h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(h.counts().lastSignal.aborted, false);
    h.ctrl.invalidateAll();
    assert.equal(h.counts().lastSignal.aborted, true);
    releaseBox2({ response: 0 });
    assert.equal(await p2, false);
  }

  // 6. Opus L1 (mismatched window:<handle>:0 vs :1 self-window exclusion) & Sonnet L2 (hung getSources timeout releases lock)
  {
    const h = makeHarness({ getSourcesTimeoutMs: 30 });
    // win1.getMediaSourceId() returns 'window:self:0'; desktopCapturer returns 'window:self:1' -> MUST still exclude!
    h.setSources([
      { id: 'window:self:1', name: 'StageForge 3D' },
      { id: 'window:99:1', name: 'External VJ Deck' },
    ]);
    h.setShowMessageBoxImpl(async (_win, opts) => {
      assert.deepEqual(opts.buttons, ['Window: External VJ Deck', 'Cancel']);
      return { response: 0 };
    });
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), true);
    assert.deepEqual(
      h.displayReq({
        frame: h.mainFrame1,
        securityOrigin: 'stageforge://app',
        userGesture: true,
        videoRequested: true,
        audioRequested: false,
      }),
      { video: { id: 'window:99:1', name: 'Window' } },
    );

    // Hung getSources never resolves -> times out cleanly at 30 ms, settles false, releases chooserInFlight!
    h.setGetSourcesImpl(() => new Promise(() => {}));
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), false);
    // Subsequent valid request MUST succeed (lock released!)
    h.setGetSourcesImpl(async () => [{ id: 'screen:1:0', name: 'Recovered Display' }]);
    h.setShowMessageBoxImpl(async () => ({ response: 0 }));
    assert.equal(await h.request(h.wc1, 'display-capture', { mediaTypes: ['video'] }), true);
  }
});
