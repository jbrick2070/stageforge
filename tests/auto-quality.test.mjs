import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

let server;
let gov;

before(async () => {
  server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  gov = await server.ssrLoadModule('/src/engine/autoQualityGovernor.ts');
});
after(async () => { if (server) await server.close(); });

const win = (p50, p95, cpuP95, max = 40) => ({ p50, p95, cpuP95, max });

describe('Sprint 97 auto quality governor', () => {
  it('fastEnough and tooSlow limits, just under and just over', () => {
    assert.equal(gov.fastEnough(win(17.5, 24, 6)), true);
    assert.equal(gov.fastEnough(win(17.6, 24, 6)), false);
    assert.equal(gov.fastEnough(win(17.5, 24.1, 6)), false);
    assert.equal(gov.fastEnough(win(17.5, 24, 6.1)), false);
    assert.equal(gov.tooSlow(win(18.5, 28, 10)), false);
    assert.equal(gov.tooSlow(win(18.6, 28, 10)), true);
    assert.equal(gov.tooSlow(win(18.5, 28.1, 10)), true);
    assert.equal(gov.tooSlow(win(18.5, 28, 10.1)), true);
    assert.equal(gov.AUTO_QUALITY_SENTINEL, 'stageforge.autoQuality.v1');
  });

  it('weak GPU names', () => {
    for (const n of ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))', 'llvmpipe (LLVM 15)', 'Microsoft Basic Render Driver',
      'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11)', 'Intel(R) Iris(R) Xe Graphics', 'AMD Radeon(TM) Graphics', 'Mesa lavapipe', 'Microsoft WARP']) {
      assert.equal(gov.isWeakGpu(n), true, n);
    }
    for (const n of ['NVIDIA GeForce RTX 5080', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU)', 'Apple M2 Pro', 'AMD Radeon RX 7900 XT', '']) {
      assert.equal(gov.isWeakGpu(n), false, n);
    }
  });

  // Fake world: virtual clock, sleep advances it. measureFrames takes 1 virtual second and
  // returns the next scripted window, chosen by a function of the current state.
  function world(script, flags = {}) {
    const w = {
      t: 0, level: 'balanced', calls: [], applied: [], eligible: true, playing: true, ready: true, measures: 0,
      ...flags,
    };
    w.engine = {
      async measureFrames(o) {
        assert.equal(o.gpu, false);
        w.t += 1000;
        w.measures++;
        const s = script(w, o);
        if (s instanceof Error) throw s;
        return { frameIntervalMs: { p50: s.p50, p95: s.p95, max: s.max ?? 40 }, cpuTotalMs: { p50: 1, p95: s.cpuP95, max: 9 } };
      },
    };
    w.opts = {
      engine: w.engine, gpuName: 'NVIDIA GeForce RTX 5080',
      eligible: () => w.eligible, isPlaying: () => w.playing, cinematicReady: () => w.ready,
      applyLevel: (l) => { w.level = l; w.applied.push(l); },
      sleep: async (ms) => { w.t += ms; await new Promise((r) => setImmediate(r)); },
      now: () => w.t,
    };
    return w;
  }
  async function settle(w, ms = 20) { for (let i = 0; i < ms; i++) await new Promise((r) => setImmediate(r)); }
  const GOOD = { p50: 16.7, p95: 18, cpuP95: 3 };
  const BAD = { p50: 20, p95: 30, cpuP95: 12 };

  it('goes up and stays when frames stay fast; never steps up twice', async () => {
    const w = world(() => GOOD);
    const stop = gov.startAutoQualityGovernor(w.opts);
    await settle(w, 200);
    assert.deepEqual(w.applied, ['cinematic']);
    // 1 pre + 1 post + 3 show checks
    assert.equal(w.measures, 5);
    stop();
  });

  it('goes up then back down once if a show check is too slow', async () => {
    const w = world((wd) => (wd.level === 'cinematic' && wd.measures >= 3 ? BAD : GOOD));
    gov.startAutoQualityGovernor(w.opts);
    await settle(w, 200);
    assert.deepEqual(w.applied, ['cinematic', 'balanced']);
    const m = w.measures;
    await settle(w, 50);
    assert.equal(w.measures, m);
  });

  it('steps back down when the settle measurement right after the step is too slow', async () => {
    const w = world((wd) => (wd.level === 'cinematic' ? BAD : GOOD));
    gov.startAutoQualityGovernor(w.opts);
    await settle(w, 100);
    assert.deepEqual(w.applied, ['cinematic', 'balanced']);
  });

  it('falls back when Cinematic is not ready after 8 s', async () => {
    const w = world(() => GOOD, { ready: false });
    gov.startAutoQualityGovernor(w.opts);
    await settle(w, 100);
    assert.deepEqual(w.applied, ['cinematic', 'balanced']);
  });

  it('does not step down while a recording or a headset is running', async () => {
    const w = world(() => GOOD, { ready: false });
    const apply = w.opts.applyLevel;
    w.opts.applyLevel = (l) => { apply(l); if (l === 'cinematic') w.eligible = false; };
    const stop = gov.startAutoQualityGovernor(w.opts);
    await settle(w, 200);
    assert.deepEqual(w.applied, ['cinematic']);
    w.eligible = true;
    await settle(w, 100);
    assert.deepEqual(w.applied, ['cinematic', 'balanced']);
    stop();
  });

  it('waits while not eligible and measures nothing', async () => {
    const w = world(() => GOOD, { eligible: false });
    const stop = gov.startAutoQualityGovernor(w.opts);
    await settle(w, 50);
    assert.equal(w.measures, 0);
    assert.deepEqual(w.applied, []);
    w.eligible = true;
    await settle(w, 200);
    assert.deepEqual(w.applied, ['cinematic']);
    stop();
  });

  it('still steps up after one slow first reading, and gives up after four', async () => {
    const w = world((wd) => (wd.measures === 1 ? BAD : GOOD));
    gov.startAutoQualityGovernor(w.opts);
    await settle(w, 200);
    assert.deepEqual(w.applied, ['cinematic']);
    const s = world(() => BAD);
    gov.startAutoQualityGovernor(s.opts);
    await settle(s, 200);
    assert.deepEqual(s.applied, []);
    assert.equal(s.measures, 4);
  });

  it('weak GPU never measures; a stop function halts everything', async () => {
    const w = world(() => GOOD);
    gov.startAutoQualityGovernor({ ...w.opts, gpuName: 'llvmpipe' });
    await settle(w, 50);
    assert.equal(w.measures, 0);
    const v = world(() => GOOD);
    const stop = gov.startAutoQualityGovernor(v.opts);
    stop();
    await settle(v, 50);
    assert.deepEqual(v.applied, []);
  });

  it('discards a reading with a long frame, retries, and five in a row count as too slow', async () => {
    const w = world((wd) => (wd.measures === 1 ? { ...GOOD, max: 400 } : GOOD));
    gov.startAutoQualityGovernor(w.opts);
    await settle(w, 200);
    assert.deepEqual(w.applied, ['cinematic']);
    const s = world((wd) => (wd.level === 'cinematic' ? { ...GOOD, max: 400 } : GOOD));
    gov.startAutoQualityGovernor(s.opts);
    await settle(s, 200);
    assert.deepEqual(s.applied, ['cinematic', 'balanced']);
    const e = world((wd) => (wd.measures === 1 ? new Error('standby') : GOOD));
    gov.startAutoQualityGovernor(e.opts);
    await settle(e, 200);
    assert.deepEqual(e.applied, ['cinematic']);
  });

  it('show checks wait for eight seconds of continuous playback', async () => {
    const w = world(() => GOOD, { playing: false });
    gov.startAutoQualityGovernor(w.opts);
    await settle(w, 100);
    assert.deepEqual(w.applied, ['cinematic']);
    assert.equal(w.measures, 2);
    w.playing = true;
    await settle(w, 200);
    assert.equal(w.measures, 5);
  });

  it('notes a try before stepping up, and clears it only after the first show check', async () => {
    const order = [];
    const w = world(() => GOOD, { playing: false });
    const { applyLevel } = w.opts;
    const stop = gov.startAutoQualityGovernor({
      ...w.opts,
      applyLevel: (level) => { order.push(level); applyLevel(level); },
      onTrying: () => order.push('trying'),
      onSettled: () => order.push('settled'),
    });
    await settle(w, 100);
    assert.deepEqual(order, ['trying', 'cinematic'], 'a heavy drop can still crash it, so the note stays');
    w.playing = true;
    await settle(w, 60);
    stop();
    await settle(w, 5);
    assert.deepEqual(order.slice(0, 3), ['trying', 'cinematic', 'settled']);
  });

  it('a crash blocks Cinematic for a week, a lost context for a day after the trial, and hiding the page never', () => {
    const data = new Map();
    const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
    const DAY = 24 * 3600 * 1000;
    let t = 1_800_000_000_000;
    const guard = () => gov.createAutoQualityGuard(storage, () => t);
    const blocked = () => guard().blocked();
    assert.equal(blocked(), false);
    const crashed = guard();
    crashed.trying();
    assert.equal(blocked(), true, 'the tab went away during the trial');
    crashed.pause();
    assert.equal(blocked(), false, 'hidden or closed normally');
    crashed.resume();
    assert.equal(blocked(), true, 'the trial goes on after coming back');
    t += 8 * DAY;
    assert.equal(blocked(), false);
    const passed = guard();
    passed.trying();
    passed.settled();
    passed.resume();
    assert.equal(blocked(), false);
    passed.lost();
    passed.pause();
    passed.settled();
    assert.equal(blocked(), true);
    t += 1.1 * DAY;
    assert.equal(blocked(), false, 'only a day once the trial has passed');
    const inTrial = guard();
    inTrial.trying();
    inTrial.lost();
    t += 2 * DAY;
    assert.equal(blocked(), true, 'a week during the trial');
    const no = () => { throw new Error('blocked'); };
    const broken = gov.createAutoQualityGuard({ getItem: no, setItem: no, removeItem: no });
    broken.trying(); broken.settled(); broken.lost();
    assert.equal(broken.blocked(), false);
    assert.equal(gov.createAutoQualityGuard().blocked(), false, 'no page storage at all is not an error');
  });

  it('rechecks eligibility right before stepping up (never switches mid-live-output) and preserves another tab\'s crash block', async () => {
    // Recheck eligibility right before applyLevel('cinematic'): if eligible flips false as measurement finishes, wait.
    let flips = 0;
    const w = world(() => GOOD);
    const origEligible = w.opts.eligible;
    w.opts.eligible = () => {
      flips++;
      if (flips === 4) { w.eligible = false; } // flips false right after first measure completes
      return origEligible();
    };
    const stop = gov.startAutoQualityGovernor(w.opts);
    await settle(w, 60);
    assert.deepEqual(w.applied, [], 'must not step up while live output or recording became active');
    w.eligible = true;
    await settle(w, 200);
    assert.deepEqual(w.applied, ['cinematic']);
    stop();

    // Cross-tab crash block ownership: Tab B settling/pausing/resuming must never clear Tab A's active trial or lost block.
    const data = new Map();
    const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
    let t = 1_800_000_000_000;
    const tabA = gov.createAutoQualityGuard(storage, () => t);
    const tabB = gov.createAutoQualityGuard(storage, () => t);
    tabA.trying();
    tabB.pause();
    tabB.settled();
    assert.equal(tabA.blocked(), true, 'Tab B cannot clear Tab A active trial');
    tabB.trying();
    tabA.lost();
    tabB.pause();
    tabB.settled();
    tabB.resume();
    assert.equal(tabA.blocked(), true, 'Tab B cannot clear or overwrite Tab A lost-context block');
  });
});
