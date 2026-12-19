import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';
import { createServer } from 'vite';

let server;
let saveCaptureBlob;
let createBoundedMemoryBlobSink;
before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  ({ saveCaptureBlob } = await server.ssrLoadModule('/src/capture/captureSession.ts'));
  ({ createBoundedMemoryBlobSink } = await server.ssrLoadModule('/src/capture/offlineExport.ts'));
});
after(async () => { if (server) await server.close(); });

const realWindow = globalThis.window;
afterEach(() => {
  if (realWindow === undefined) delete globalThis.window; else globalThis.window = realWindow;
});

function installBridge(finalizeResult) {
  const calls = [];
  globalThis.window = {
    stageforgeDesktop: {
      exportStream: async (cmd) => {
        calls.push(cmd.type);
        if (cmd.type === 'open') return { canceled: false, handleId: 'h1', displayName: 'a.mp4' };
        if (cmd.type === 'finalize') return finalizeResult;
        return { ok: true };
      },
    },
  };
  return calls;
}

describe('saveCaptureBlob after a committed finalize', () => {
  it('does not abort or throw when finalize reports a different size (file already committed)', async () => {
    const calls = installBridge({ ok: true, displayName: 'a.mp4', totalBytes: 999 });
    const out = await saveCaptureBlob(new Blob([new Uint8Array(10)]), 'a.mp4');
    assert.equal(out.status, 'saved');
    assert.ok(!calls.includes('abort'), 'never abort after finalize');
  });
  it('aborts (and never finalizes) when a write fails', async () => {
    const calls = [];
    globalThis.window = {
      stageforgeDesktop: {
        exportStream: async (cmd) => {
          calls.push(cmd.type);
          if (cmd.type === 'open') return { canceled: false, handleId: 'h1', displayName: 'a.mp4' };
          if (cmd.type === 'writeAt') throw new Error('disk full');
          return { ok: true };
        },
      },
    };
    await assert.rejects(saveCaptureBlob(new Blob([new Uint8Array(10)]), 'a.mp4'), /disk full/);
    assert.ok(calls.includes('abort'));
    assert.ok(!calls.includes('finalize'));
  });
});

describe('bounded memory sink finalize', () => {
  it('assembles pages across groups in order and frees all pages', async () => {
    const sink = createBoundedMemoryBlobSink('x.mp4', 1024, 4);
    const target = sink.createMp4Target();
    const data = new Uint8Array(4 * 40 + 3).map((_, i) => i % 251);
    target.options.onData(data, 0);
    const { blob, totalBytes } = await sink.finalize('video/mp4');
    assert.equal(totalBytes, data.length);
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), data);
    assert.equal(sink.getAllocatedBytes(), 0);
  });
});
