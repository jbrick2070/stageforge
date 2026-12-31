import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

const chunkChars = 16_384;
const encoder = new TextEncoder();
let vite;
let importDroneCsv;
let runDroneImportAsync;

before(async () => {
  vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  ({ importDroneCsv } = await vite.ssrLoadModule('/src/importers/droneCsv/droneCsvImport.ts'));
  ({ runDroneImportAsync } = await vite.ssrLoadModule('/src/importers/droneImportRunner.ts'));
  await vite.ssrLoadModule('/src/importers/skybrush/skybrushImport.ts');
});
after(() => vite?.close());

function atTokenizer() {
  return /parseCsvRowsAsync/.test(new Error().stack ?? '');
}

test('long quoted CSV checks progress across the escaped quote boundary and matches synchronous parsing', async () => {
  const prefix = 'time_ms;id;x;y;z;note\r\n0;"alpha, one";0;5;0;"';
  const pad = 'x'.repeat(chunkChars - 1 - prefix.length);
  const text = '\uFEFF' + prefix + pad + '""escaped\r\n'
    + 'x'.repeat(3 * chunkChars) + '"\r\n\r\n50;"alpha, one";1;5;0;"tail"\r\n';
  const bytes = encoder.encode(text);
  let tokenizerHits = 0;
  const sync = await importDroneCsv(bytes, { yieldTurn: false });
  const asyncResult = await importDroneCsv(bytes, {
    yieldTurn: async () => { if (atTokenizer()) tokenizerHits++; },
  });
  assert.deepEqual(asyncResult, sync);
  assert.ok(tokenizerHits >= 4, `long quoted field reached only ${tokenizerHits} tokenizer checkpoints`);
});

test('delimiter scan yields on a bounded long header with no newline', async () => {
  const bytes = encoder.encode('time_ms,id,x,y,z,' + 'x'.repeat(3 * chunkChars));
  let tokenizerHits = 0;
  await assert.rejects(importDroneCsv(bytes, {
    yieldTurn: async () => { if (atTokenizer()) tokenizerHits++; },
  }), { name: 'DroneImportError', code: 'format' });
  assert.equal(tokenizerHits, 7, 'three delimiter checks, three tokenizer checks, and the final check');
});

test('ordinary tokenizer checkpoints widen after the first four short chunks', async () => {
  const text = '\n'.repeat(12 * chunkChars + 1);
  let hits = 0;
  await assert.rejects(importDroneCsv(encoder.encode(text), {
    yieldTurn: async () => { hits++; },
  }), { name: 'DroneImportError', code: 'format' });
  assert.equal(hits, 7, 'four early, two wide, and one final checkpoint');
});

test('a long quoted field after the early window returns to short checkpoints', async () => {
  const text = '\n'.repeat(6 * chunkChars) + 'time_ms,id,x,y,z,note\n0,1,0,5,0,"'
    + 'x'.repeat(5 * chunkChars) + '"\n50,1,1,5,0,"tail"';
  const bytes = encoder.encode(text);
  let hits = 0;
  const result = await importDroneCsv(bytes, {
    yieldTurn: async () => { if (atTokenizer()) hits++; },
  });
  assert.deepEqual(result, await importDroneCsv(bytes, { yieldTurn: false }));
  assert.equal(hits, 9, 'four early checks, four in the long field, and the final check');
});

test('blank lines do not add a checkpoint per skipped row', async () => {
  const text = '\r\n'.repeat(2_048);
  let hits = 0;
  await assert.rejects(importDroneCsv(encoder.encode(text), {
    yieldTurn: async () => { hits++; },
  }), { name: 'DroneImportError', code: 'format' });
  assert.ok(hits >= 1 && hits <= Math.ceil(text.length / chunkChars) + 2, `blank-line checkpoints: ${hits}`);
});

test('an early tokenizer abort settles once and propagates the abort error', async () => {
  const bytes = encoder.encode('time_ms,id,x,y,z,note\r\n0,1,0,5,0,"' + 'x'.repeat(3 * chunkChars) + '"');
  const controller = new AbortController();
  let hits = 0;
  await assert.rejects(importDroneCsv(bytes, {
    signal: controller.signal,
    yieldTurn: async () => {
      assert.ok(atTokenizer(), 'abort occurs during tokenization');
      hits++;
      controller.abort();
    },
  }), { name: 'DroneImportError', code: 'aborted' });
  assert.equal(hits, 1);
});

test('pre-ready worker failure yields a real timer turn before starting inline decode', async () => {
  const bytes = encoder.encode('time_ms,id,x,y,z\n0,1,0,5,0\n50,1,0,5,0');
  const worker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  const setTimer = globalThis.setTimeout;
  const decode = TextDecoder.prototype.decode;
  let posts = 0;
  let terminated = 0;
  let turns = 0;
  const decodeTurns = [];
  const callerTurns = [];
  globalThis.Worker = class {
    postMessage() {
      posts++;
      queueMicrotask(() => this.onerror({ preventDefault() {} }));
    }
    terminate() { terminated++; }
  };
  globalThis.setTimeout = function (callback, delay, ...args) {
    if (delay !== 0) return Reflect.apply(setTimer, this, [callback, delay, ...args]);
    return Reflect.apply(setTimer, this, [function (...values) {
      turns++;
      return Reflect.apply(callback, this, values);
    }, delay, ...args]);
  };
  TextDecoder.prototype.decode = function (input, ...args) {
    if (input === bytes) decodeTurns.push(turns);
    return Reflect.apply(decode, this, [input, ...args]);
  };
  try {
    const result = await runDroneImportAsync([{ name: 'one.csv', bytes }], {
      timeoutMs: 5000,
      yieldTurn: async () => { callerTurns.push(turns); },
    });
    assert.equal(result.trajectory.droneCount, 1);
    assert.equal(posts, 1);
    assert.equal(terminated, 1);
    assert.deepEqual(decodeTurns, [1], 'the handoff turn precedes decode');
    assert.equal(callerTurns[0], 2, 'the first checkpoint turn precedes the usual caller callback');
  } finally {
    globalThis.setTimeout = setTimer;
    TextDecoder.prototype.decode = decode;
    if (worker) Object.defineProperty(globalThis, 'Worker', worker);
    else delete globalThis.Worker;
  }
});

for (const cause of ['abort', 'timeout']) {
  test(`${cause} during the worker handoff does not start CSV decode`, async () => {
    const bytes = encoder.encode('time_ms,id,x,y,z\n0,1,0,5,0');
    const worker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
    const setTimer = globalThis.setTimeout;
    const decode = TextDecoder.prototype.decode;
    const controller = new AbortController();
    const handoff = Promise.withResolvers();
    let releaseHandoff;
    let decodes = 0;
    globalThis.Worker = class {
      postMessage() { queueMicrotask(() => this.onerror({ preventDefault() {} })); }
      terminate() {}
    };
    globalThis.setTimeout = function (callback, delay, ...args) {
      if (delay !== 0) return Reflect.apply(setTimer, this, [callback, delay, ...args]);
      // Keep the real deadline and handoff timer. Hold only the handoff continuation
      // so slow hosts cannot race the assertion about work after cancellation.
      return Reflect.apply(setTimer, this, [function (...values) {
        releaseHandoff = () => Reflect.apply(callback, this, values);
        handoff.resolve(true);
      }, delay, ...args]);
    };
    TextDecoder.prototype.decode = function (input, ...args) {
      if (input === bytes) decodes++;
      return Reflect.apply(decode, this, [input, ...args]);
    };
    try {
      const pending = runDroneImportAsync([{ name: 'one.csv', bytes }], {
        signal: controller.signal, timeoutMs: cause === 'timeout' ? 250 : 5000,
      });
      const settled = pending.then(() => false, () => false);
      assert.equal(await Promise.race([handoff.promise, settled]), true, 'native handoff was reached');
      if (cause === 'abort') {
        controller.abort();
        releaseHandoff();
        releaseHandoff = undefined;
      }
      await assert.rejects(pending, { name: 'DroneImportError', code: cause === 'timeout' ? 'limit' : 'aborted' });
    } finally {
      releaseHandoff?.();
      // Let the suspended fallback continuation check the canceled deadline.
      await new Promise(resolve => setTimer(resolve, 0));
      globalThis.setTimeout = setTimer;
      TextDecoder.prototype.decode = decode;
      if (worker) Object.defineProperty(globalThis, 'Worker', worker);
      else delete globalThis.Worker;
    }
    assert.equal(decodes, 0);
  });
}
