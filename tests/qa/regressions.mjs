// From a StageForge checkout with dependencies installed, run node <path>/regressions.mjs
// Uses only local fixtures, a Vite module loader and in-memory mocks. No media or device is opened.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { test, after } from 'node:test';

const local = createRequire(resolve('package.json'));
const fromRepo = name => import(pathToFileURL(resolve(name)).href);
const { createServer } = await import(pathToFileURL(local.resolve('vite')).href);
const loader = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  appType: 'custom', optimizeDeps: { noDiscovery: true }
});
after(() => loader.close());
const load = file => loader.ssrLoadModule('/src/' + file + '.ts');
const [protocol, midi, av, shows, bundles, assets, drones, csv, finale, front, demo] = await Promise.all([
  'aiBridge/aiBridgeProtocol', 'showControl/midiShowControl', 'engine/avLiveCapture',
  'data/showFile', 'data/showBundle', 'data/bundleAssets', 'spectacle/drones/sfTrajectory',
  'importers/droneCsv/droneCsvImport', 'importers/finale3d/finale3dImport', 'xr/xrFrontDoor', 'data/demoTrack'
].map(load));
const { showWithSizedTake } = await fromRepo('tests/support/large-show.mjs');
const { unzipSync, zipSync, strFromU8, strToU8 } = local('fflate');
const sample = await readFile('tests/fixtures/native-authoring-v3.stageforge.show.json', 'utf8');
const show = shows.parseShowFile(sample);

test('B1 • a different trajectory under a valid ID cannot silently replace the authored bytes', async () => {
  const make = x => assets.createBundleAsset({
    id: 'encore', role: 'drone-trajectory', name: 'encore.sf-trajectory',
    mime: 'application/octet-stream', required: false,
    provenance: { source: 'test', importedAt: '2026-01-01T00:00:00.000Z', originalName: 'encore.sf-trajectory' },
  }, drones.encodeSfTrajectory(drones.buildSfTrajectory([{
    id: 1, originM: [x,0,0], segments: [{ t0Ms: 0, durMs: 1000, degree: 0, points: [x,0,0] }]
  }], 1000)));
  const a = await make(0), b = await make(8);
  assert.notEqual(a.entry.sha256, b.entry.sha256);
  const file = shows.makeShowFile(show.rig, show.cues, show.look, show.activeCueId, show.controls,
    show.timeline, show.media, show.stage, show.interchange, show.crowd, show.cameraShots, {
      spectacle: {
        version: 1, mode: 'preview-only', seed: 1,
        assets: [{ id: 'encore', role: 'drone-trajectory', sha256: a.entry.sha256, bytes: a.entry.bytes,
          format: 'sf-trajectory', version: 1, droneCount: 1, durationMs: 1000 }],
        droneGroups: [{ id: 'swarm-1', count: 1, source: 'asset', assetId: 'encore', originM: [0,0,0],
          yawDeg: 0, scale: 1, minClearanceM: 1, startMs: 0 }]
      }
    });
  const keys = [...shows.referencedFiles(show.media, show.cues, show.timeline, show.stage)];
  const media = new Map(keys.map(key => [key, { file: new File([key], key.slice(6), { type: 'video/mp4' }) }]));
  const good = new Uint8Array(await (await bundles.createShowBundle(file, media, [a])).arrayBuffer());
  assert.equal((await bundles.openShowBundle(good)).assets[0].entry.sha256, a.entry.sha256);
  const zip = unzipSync(good);
  const manifest = JSON.parse(strFromU8(zip['manifest.json']));
  delete zip[a.entry.path];
  zip[b.entry.path] = b.data;
  manifest.assets = [b.entry];
  zip['manifest.json'] = strToU8(JSON.stringify(manifest));
  await assert.rejects(bundles.openShowBundle(zipSync(zip, { level: 0 })), /trajectory|digest|mismatch|asset/i);
});

test('M1 • incomplete timecode messages from two inputs cannot form a valid timestamp', async t => {
  const makePort = id => Object.assign(new EventTarget(), { id });
  const a = makePort('a'), b = makePort('b');
  const old = Object.getOwnPropertyDescriptor(navigator, 'requestMIDIAccess');
  navigator.requestMIDIAccess = async () => ({ inputs: new Map([['a',a],['b',b]]), outputs: new Map() });
  const received = [];
  const client = new midi.MidiShowControlClient(msg => received.push(msg), () => {});
  t.after(() => {
    client.dispose();
    if (old) Object.defineProperty(navigator, 'requestMIDIAccess', old);
    else delete navigator.requestMIDIAccess;
  });
  await client.connect();
  client.configure({ mtcEnabled: true, mscEnabled: false, inputId: 'all', outputId: '', deviceId: 127 });
  const early = midi.encodeMtcQuarterFrames(12000,30), late = midi.encodeMtcQuarterFrames(3600000,30);
  const send = (port, data) => port.dispatchEvent(Object.assign(new Event('midimessage'), { data }));
  for (let i=0; i<8; i++) send(i<4 ? a : b, (i<4 ? early : late)[i]);
  assert.deepEqual(received, []);
  for (const data of early) send(a, data);
  assert.equal(received.length,1);
});

test('V1 • deleting then undoing a mapping cannot resurrect a pending share', async t => {
  const original = globalThis.document;
  globalThis.document = { createElement: () => Object.assign(new EventTarget(), {
    readyState: 2, play: async () => {}, pause() {}
  }) };
  const manager = new av.AvLiveCaptureManager();
  t.after(() => {
    manager.dispose();
    if (original === undefined) delete globalThis.document;
    else globalThis.document = original;
  });
  const permission = Promise.withResolvers();
  const track = Object.assign(new EventTarget(), { readyState: 'live', stop() { this.readyState = 'ended'; } });
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  let commits = 0;
  const mapping = { id: 'id', label: 'wall', receivers: [{ wallId: 'aux' }] };
  const host = { commitLiveStream() { commits++; }, clearLiveStream() {}, getMappingReceiverWallIds: () => ['aux'] };
  const opening = manager.start('id', 'window', {
    canEdit: () => true, mediaDevices: { getDisplayMedia: () => permission.promise },
    ensureAvHost: async () => host, getMapping: () => mapping
  });
  manager.reconcileMappings([{ ...mapping, id: 'second' }], new Set(['aux']));
  manager.reconcileMappings([mapping], new Set(['aux']));
  permission.resolve(stream);
  assert.deepEqual({ opened: await opening, commits, state: track.readyState, active: manager.getSnapshot().activeCount },
    { opened: false, commits: 0, state: 'ended', active: 0 });
});

test('A1 • editing only Audio LTC must stale pending whole-show proposals', () => {
  const changed = { ...show, audioLtc: { source: 'program-audio-channel', channel: 1, frameRate: 30, latencyCompensationMs: 0 } };
  for (const revision of [protocol.computeAuthoredRevision, protocol.computeDeskRevision]) {
    assert.notEqual(revision(show), revision(changed), revision.name);
    assert.notEqual(revision(changed), revision({ ...changed, audioLtc: { ...changed.audioLtc, channel: 2 } }));
  }
});

test('X1 • a response that stalls after headers must time out without a manual abort', async t => {
  const outer = new AbortController();
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async (_, {signal}) => new Response(new ReadableStream({
    start(c) {
      c.enqueue(new Uint8Array([1]));
      signal.addEventListener('abort', () => c.error(signal.reason));
    }
  }), { headers: { 'content-type': 'audio/mpeg' } });
  const door = await front.fetchFrontDoorAudioResponse('/stageforge/', 'https://example.invalid/stageforge/xr-show.html', 0, outer.signal, 10);
  t.after(() => { outer.abort(); door?.release(); globalThis.fetch = fetchOriginal; });
  assert.ok(door);
  const result = demo.fetchDemoTrackAudio({ mapUrl: 'https://example.invalid/stageforge/track/map.json', map: { file: 'track.mp3' } },
    outer.signal, undefined, door.response).then(() => 'resolved', () => 'rejected');
  // Regression target for a 4 s idle watchdog. Adjust this bound if the idle policy changes.
  assert.equal(await Promise.race([result, wait(5000, 'still stalled')]), 'rejected');
});

for (const delim of [';', '\t']) test('I1 • quoted Finale descriptions with delimiter ' + JSON.stringify(delim), async () => {
  const header = ['Position', 'Effect Time', 'Effect Description'].join(delim);
  const row = ['Rack','3.0','"Red, Peony 100mm"'].join(delim);
  await assert.doesNotReject(finale.importFireworkCsv(header + '\n' + row + '\n'));
});

const singlePoint = ms => csv.importDroneCsv(strToU8('time_ms,id,x,y,z\n' + ms + ',1,1,1,1\n'));
test('I2 • a single sample later than the one-hour maximum is rejected', async () => {
  await assert.rejects(singlePoint(3600001), /limit|duration|timestamp|time|hour/i);
});
test('I2 • a lone sample at 9 seconds must retain its time or produce an explicit error', async () => {
  let parsed;
  try { parsed = await singlePoint(9000); }
  catch (error) { assert.match(error.message, /sample|time|point/i); return; }
  assert.ok(parsed.report.durationMs >= 9000, 'reported duration = ' + parsed.report.durationMs + ' ms');
});

test('A2 • profile the authored revision used by the pending proposal banner', t => {
  const desk = showWithSizedTake(show, 16 * 1024 * 1024);
  const revision = protocol.computeAuthoredRevision(desk);
  const times = [];
  for (let i=0; i<5; i++) {
    const start = performance.now();
    const actual = protocol.computeAuthoredRevision({ ...desk, activeCueId: String(i) });
    times.push(performance.now()-start);
    assert.equal(actual, revision);
  }
  t.diagnostic('16 MiB unchanged take, 5 calls in ms = ' + times.map(n => n.toFixed(1)).join(', '));
});

const mappingId = 'A2000000-0000-4000-8000-000000000310';
const mediaName = 'intro-loop.mp4';
const screenStage = {
  ...show.stage, walls: [], screenEvents: [],
  av: { videoMappings: [{ id: mappingId, label: 'Main Split', source: { mediaName },
    receivers: [{ id: 'A2000000-0000-4000-8000-000000000311', wallId: 'main-led' }] }] }
};
test('B2 • a portable save carries a clip referenced only by an AV mapping', async () => {
  const file = await shows.makeShowFileAsync(show.rig, [], show.look, null, undefined, undefined, undefined, screenStage);
  const map = new Map([['video:' + mediaName, { file: new File(['asset'], mediaName, { type:'video/mp4' }) }]]);
  const blob = await bundles.createShowBundle(file, map);
  const reopened = await bundles.openShowBundle(new Uint8Array(await blob.arrayBuffer()));
  assert.equal(reopened.show.stage.av.videoMappings[0].source.mediaName, mediaName);
  assert.equal(reopened.files.length, 1, 'files=' + reopened.files.length + ' warnings=' + JSON.stringify(reopened.warnings));
});

function mockGlobal(t, name, value) {
  const old = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, name, old);
    else delete globalThis[name];
  });
}

test('V2 • live and exported wall video both hold at zero before the first cue, including after seek', async t => {
  const { AvRuntimeHost } = await load('engine/avRuntimeHost');
  const { secondaryScreensAt } = await load('data/showClock');
  const THREE = await loader.ssrLoadModule('three');
  const {LED_WALL_VERT,LED_WALL_FRAG} = await load('engine/shaders');
  const videos = [];
  const ctx = new Proxy({}, { get: (o,k) => o[k] ?? (() => ({addColorStop() {}, width: 10})) });
  mockGlobal(t, 'document', { createElement(tag) {
    if (tag !== 'video') return { width: 64, height: 64, getContext: () => ctx };
    const v = {
      paused:true, currentTime:0, readyState:0, duration:120, load(){}, removeAttribute(){},
      play(){ this.paused=false; return Promise.resolve(); }, pause(){ this.paused=true; }
    };
    videos.push(v);
    return v;
  }});
  const stage = { ...screenStage, screenEvents: [
    { atMs: 10000, target: mappingId, kind:'video', name:mediaName, playing:true, offsetSeconds:0 }
  ]};
  const material = new THREE.ShaderMaterial({vertexShader:LED_WALL_VERT,fragmentShader:LED_WALL_FRAG,
    uniforms: { uCustomTex:{ value:null },uHasCustom:{ value:0 },uBrightness:{value:1} } });
  const host = new AvRuntimeHost(new THREE.Scene(), {
    getLedMaterialForWall: () => material, setWallBorrowedTexture() {},
    resolveMediaByName: name => ({ kind:'video', url:'blob:' + name })
  });
  t.after(() => { host.dispose(); material.dispose(); });
  host.sync(show.rig,stage,true);
  const seek = ms => host.syncSecondaryStates(secondaryScreensAt(stage,ms,true,(_,name) => 'blob:' + name));
  const v = videos[0];
  seek(0);
  v.readyState = 2;
  v.onloadedmetadata?.();
  const initial = v.paused;
  seek(15000);
  assert.ok(!v.paused && Math.abs(v.currentTime - 5) < 0.2, 'cue failed to play at 15 s');
  seek(5000);
  const target = host.getOfflineExportVideos(5)[0].targetSeconds;
  assert.deepEqual({initial, paused:v.paused, seconds:Math.round(v.currentTime)}, {initial:true, paused:true, seconds:target});
});

test('F1 • no schedule must preserve valve history and avoid rebuilding an unchanged texture', async t => {
  const {createFountainSystem} = await load('spectacle/fountains/fountainSystem');
  const sys = createFountainSystem();
  t.after(() => sys.dispose());
  sys.prepare({
    fountains:[{id:'fan', kind:'fan', fanCount:5, valveLagMs:120, positionM:[0,0,0]}],
    previewBindings:[{parameter:'fountainHeight', targetId:'fan', universe:1, slot:1}]
  });
  let reads=0;
  const frame = { showMs:0, offline:false, xr:false, xrLevel:0, master:1, programs:[], schedule:null, preview:null,
    readDmx(){ reads++; return frame.showMs>0 ? 1 : 0; } };
  sys.evaluate(frame,{});
  frame.showMs=12;
  sys.evaluate(frame,{});
  const version = sys.valveTexture.version;
  reads = 0;
  for(let i=0; i<60; i++) sys.evaluate(frame,{});
  assert.deepEqual({previous:sys.readValve(0,510).flow, reads, uploads:sys.valveTexture.version-version},
    {previous:0, reads:0, uploads:0});
});

for (const fail of [true,false]) test(fail ? 'V3 • failed preview draws must restore canvas state' :
  'V4 • an identity projection needs only one source blit per frame', async () => {
  const { renderMappedProjectorOutput } = await load('engine/avVideoMapping');
  let draws=0, depth=0;
  const ctx = new Proxy({
    drawImage(){ draws++; if(fail) throw new Error('InvalidStateError'); },
    save(){ depth++; }, restore(){ depth--; }
  }, { get:(o,k) => o[k] ?? (() => {}) });
  for(let i=0; i<60; i++){
    try { renderMappedProjectorOutput(ctx,1280,720,{masterLevel:1,source:{width:1280,height:720}}); }
    catch (error) { if (!fail || error.message !== 'InvalidStateError') throw error; }
  }
  assert.equal(depth,0);
  if(!fail) assert.equal(draws,60);
});

for (const first of [60000,63000]) test('R1 • byte cap includes the final recording chunk after ' + first + ' bytes', async t => {
  const { startRealtimeRecording } = await load('capture/realtimeRecorder');
  let recorder, stopped = 0;
  mockGlobal(t, 'MediaRecorder', class {
    constructor(){ recorder = this; this.mimeType = 'video/webm'; }
    start(){ this.state = 'recording'; }
    stop(){ this.state = 'inactive'; queueMicrotask(() => this.onstop?.()); }
  });
  mockGlobal(t, 'document', { createElement: () => ({
    getContext: () => ({ drawImage(){}, fillRect(){} }),
    captureStream: () => ({getTracks: () => [{stop(){stopped++;}}]})
  }) });
  const active = startRealtimeRecording({
    getSourceCanvas: () => ({width:640,height:480}), acquireProgramAudioStream: () => null, setFrameObserver(){}
  }, {available:true,tier:'browser-default'}, {maxBytes:65536});
  t.after(() => active.cancel());
  for(const bytes of [first,10000]) recorder.ondataavailable({data:new Blob([new Uint8Array(bytes)])});
  active.stop();
  const result = await active.finished;
  assert.deepEqual({reason:result.reason, bytes:result.byteLength, hasBlob:!!result.blob, stopped},
    {reason:'error',bytes:0,hasBlob:false,stopped:1});
});

test('M2 • an unrelated invalid destination cannot prevent an explicit receiver stop', async t => {
  const {createShowControlService} = local('./desktop/show-control-service.cjs');
  let releases = 0;
  const svc = createShowControlService({
    artnetRx: { acquire: async () => ({ port:6454, release:async () => { releases++; } }) },
    dgramModule: { createSocket() {
      const sock = new EventEmitter();
      sock.bind = () => queueMicrotask(() => sock.emit('listening'));
      sock.address = () => ({port:8000});
      sock.close = cb => queueMicrotask(cb);
      return sock;
    } },
    onEvent() {}, onStatus() {}
  });
  t.after(() => svc.shutdown());
  const status = await svc.configure({ artnetTcRxEnabled:true, oscTxEnabled:true },42);
  assert.equal(status.artnetTcRxListening,true);
  await svc.configure({artnetTcRxEnabled:false,oscTxEnabled:true,oscTxHost:'127.000.000.002'},42)
    .catch(err => assert.match(err.message,/Invalid OSC feedback host/));
  assert.deepEqual({listening:svc.getStatus().artnetTcRxListening, releases}, {listening:false,releases:1});
});

test('S1 • failed camera-shot reads cannot erase other documents', async () => {
  const {saveSavedShots} = await load('data/savedShots');
  let writes = 0;
  const store = {getItem(){ throw new Error('transient read failure'); }, setItem(){writes++;}};
  const saved = saveSavedShots('show-a', [], store);
  assert.deepEqual({saved,writes},{saved:false,writes:0});
});

test('E1 • Easy Build must reject a Pro rig whose metadata it would erase', async () => {
  const {buildRigFromRecipe, recipeFromRig, easyLookPatch, EASY_KITS} = await load('data/easyBuild');
  const {INITIAL_SHOW_STATE: seed} = await load('data/showSeed');
  const kit = EASY_KITS.club;
  const look = {...seed,...easyLookPatch(kit),atmo:{...seed.atmo,hazeLevel:kit.haze},
    led:kit.name ? {...seed.led, visualMode:'tour_text',tourText:kit.name} : {...seed.led}};
  const rig = buildRigFromRecipe(kit);
  assert.ok(recipeFromRig(rig, look));
  const check = recipe => [recipe.platforms[0].name,recipe.trussPods[0].name];
  rig.platforms[0].name = 'Star deck';
  rig.trussPods[0].name = 'Front bridge';
  const recipe = recipeFromRig(rig,look);
  if(recipe) assert.deepEqual(check(buildRigFromRecipe(recipe)),check(rig));
});

test('C1 • a direction and connector conflict must suppress the compatible adapter verdict', async () => {
  const {CABLE_DEVICE_PRESETS} = await load('data/cableBook');
  const {diagnoseCableBook} = await load('data/cableDiagnostics');
  const {RIG_TEMPLATES} = await load('data/presets');
  const id = n => '30000000-0000-4000-8000-00000000000' + n;
  const device = (preset,n) => CABLE_DEVICE_PRESETS.find(p => p.id===preset).create(id(n));
  const devices = [device('lighting_console',1),device('adapter_xlr5_xlr3',2),device('lighting_console',3)];
  const end = (n,portId) => ({target:'device:' + id(n),portId});
  const runs = [
    {id:id(4),label:'first',signal:'dmx512',from:end(1,'dmx-a'),to:end(2,'in-5p')},
    {id:id(5),label:'second',signal:'dmx512',from:end(2,'out-3p'),to:end(3,'dmx-a')}
  ];
  const report = diagnoseCableBook(RIG_TEMPLATES.club_stage,undefined,{devices,runs});
  const codes = report.diagnostics.map(d => d.code);
  assert.ok(codes.includes('DIRECTION_CONFLICT') && codes.includes('CONNECTOR_MISMATCH'));
  assert.ok(!codes.includes('COMPATIBLE_ADAPTER'),codes.join(' '));
});
