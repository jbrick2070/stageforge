import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const { createFountainSystem } = await vite.ssrLoadModule('/src/spectacle/fountains/fountainSystem.ts');

const FAN = { fountains: [{ id: 'fan', kind: 'fan', fanCount: 5, valveLagMs: 120, positionM: [0, 0, 0] }],
  previewBindings: [{ parameter: 'fountainHeight', targetId: 'fan', universe: 1, slot: 1 }] };

function setup(t, schedule) {
  const sys = createFountainSystem();
  t.after(() => sys.dispose());
  sys.prepare(FAN);
  const frame = { showMs: 0, offline: false, xr: false, xrLevel: 0, master: 1, programs: [], schedule, preview: null,
    flash: { clockMs: 0 }, reads: 0, value: 0, readDmx() { frame.reads++; return frame.value; } };
  return { sys, frame };
}

for (const [label, schedule] of [['no timeline', null], ['timeline', Object.freeze({ timeline: { events: [] }, cues: [], programs: [] })]]) {
  test(`F1 ${label}: unchanged frames cause zero slot reads and zero texture uploads, history is kept`, (t) => {
    const { sys, frame } = setup(t, schedule);
    frame.readDmx = () => { frame.reads++; return frame.showMs > 0 ? 1 : 0; };
    sys.evaluate(frame, {});
    frame.showMs = 12;
    sys.evaluate(frame, {});
    const version = sys.valveTexture.version;
    frame.reads = 0;
    for (let i = 0; i < 60; i++) sys.evaluate(frame, {});
    assert.deepEqual({ previous: sys.readValve(0, 510).flow, reads: frame.reads, uploads: sys.valveTexture.version - version },
      { previous: 0, reads: 0, uploads: 0 });
  });
}

test('F1 live DMX keeps responding to advancing preview time while the show clock is stopped', (t) => {
  const { sys, frame } = setup(t, null);
  frame.showMs = 5000;
  for (let i = 0; i < 12; i++) { frame.flash.clockMs += 16; sys.evaluate(frame, {}); }
  const version = sys.valveTexture.version;
  frame.value = 1;
  frame.reads = 0;
  for (let i = 0; i < 30; i++) { frame.flash.clockMs += 16; sys.evaluate(frame, {}); }
  assert.ok(frame.reads > 0, 'live slots are read as time advances');
  assert.ok(sys.valveTexture.version > version, 'texture reflects the live change');
  assert.ok(sys.readValve(0, 510).flow > 0.5, 'newest sample follows the live value');
});

test('F1 offline evaluation ignores live input and stays deterministic', (t) => {
  const { sys, frame } = setup(t, null);
  frame.offline = true;
  frame.readDmx = null;
  sys.evaluate(frame, {});
  const version = sys.valveTexture.version;
  for (let i = 0; i < 20; i++) { frame.flash.clockMs += 16; sys.evaluate(frame, {}); }
  assert.equal(sys.valveTexture.version, version);
});
