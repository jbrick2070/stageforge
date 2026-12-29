import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
});
after(() => server.close());

const {
  isDeferredAudioControl,
  isDeferredConfirmControl,
  isDwellBlockedBuildControl,
} = await server.ssrLoadModule('/src/xr/xrShowMenuLayout.ts');

test('Sprint 192: deferred audio, destructive confirm, and dwell-blocked Build classifiers stay disjoint and accurate', () => {
  for (const id of ['retry-audio', 'play-pause', 'restart', 'spatial-audio']) {
    assert.equal(isDeferredAudioControl(id), true, id);
    assert.equal(isDeferredConfirmControl(id), false, id);
  }
  for (const id of ['build:delete', 'build:undo', 'build:done', 'build:cancel', 'exit']) {
    assert.equal(isDeferredConfirmControl(id), true, id);
    assert.equal(isDeferredAudioControl(id), false, id);
  }
  for (const id of ['build:cancel', 'build:delete']) {
    assert.equal(isDwellBlockedBuildControl(id), true, id);
  }
  for (const id of ['build:add-w', 'build:turn', 'build:copy', 'seat:next', 'next-look', 'menu:more']) {
    assert.equal(isDeferredAudioControl(id), false, id);
    assert.equal(isDeferredConfirmControl(id), false, id);
    assert.equal(isDwellBlockedBuildControl(id), false, id);
  }
});
