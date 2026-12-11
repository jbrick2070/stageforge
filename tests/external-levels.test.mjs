import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { Color } from 'three';
import { p4Rehearsal } from './support/p4-rehearsal.mjs';

const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());
const { ArtNetPreviewLevels } = await compiler.ssrLoadModule('/src/dmx/artNetPreviewLevels.ts');
const { BlinderPreviewBank, resolveBlinderPreviewBinding } = await compiler.ssrLoadModule('/src/engine/blinderPreview.ts');
const { createPreviewFlashOutput, createPreviewFlashState, evaluatePreviewFlash } = await compiler.ssrLoadModule('/src/engine/previewFlash.ts');
const { buildDmxPatch } = await compiler.ssrLoadModule('/src/data/dmxPatch.ts');

const authority = { revision: 'document', generation: 1 };
const mappings = [
  { universe: 3, portAddress: 2, sender: '127.0.0.1' },
  { universe: 4, portAddress: 3, sender: '127.0.0.1' },
];
const zeros = { invalid: 0, unselected: 0, unmapped: 0, sequence: 0 };
const slots = (...bytes) => { const data = new Uint8Array(512); data.set(bytes); return data; };
const row = (universe, sequence, sampleAtMs, sentAt, data = slots(255), patch = {}) => ({
  ...mappings.find(mapping => mapping.universe === universe), state: 'active',
  sampleAtMs, sampleSeq: sequence, ageMs: Math.floor(sentAt - sampleAtMs), received: 0xffffffff, lost: 0, data, ...patch,
});
const batch = (sentAtMs, rows, token = authority) => ({ authority: token, batchId: 1, sentAtMs, rows, drops: zeros });

function incoming(token = authority, request = 0, anchor = 0, receipt = request) {
  const input = new ArtNetPreviewLevels();
  input.begin(token, mappings, request);
  input.acceptAnchor(token, anchor, receipt);
  return input;
}
const bind = (unitId, start, universe = 3) => ({ unitId, address: { universe, start } });
const feed = (input, at, sequence, data, universe = 3, clock = at, token = authority) =>
  input.acceptBatch(batch(clock, [row(universe, sequence, at, clock, data)], token), clock);

function bankHarness(bindings, input = incoming(), realDesk = false) {
  const bank = new BlinderPreviewBank();
  const state = createPreviewFlashState();
  const preview = createPreviewFlashOutput();
  const neutral = new Color(0);
  bank.reconcile(bindings, input, state, 0);
  const frame = (clock, rawDesk = 0, { master = 1, limited = true, blackout = false, now = clock } = {}) => {
    const visible = bank.prepare(input, state, clock, limited);
    let desk = visible && !blackout ? rawDesk : 0;
    if (realDesk) {
      desk = evaluatePreviewFlash(state, {
        dtSec: (clock - state.clockMs) / 1000, tSec: clock / 1000,
        limited, blackout, master, blinder: desk, blinderVisible: visible,
        ledBright: 0, beatPulse: 0, beamIntensity: 0, washIntensity: 0, laserStrobe: 0,
        primaryColor: neutral, accentColor: neutral,
      }, preview).blinder;
    } else {
      state.clockMs = state.budgetClock.clockMs = clock;
    }
    const spill = bank.deliver(input, state, now, desk, rawDesk, master, blackout, limited);
    return { spill, visible };
  };
  return { bank, state, input, frame };
}

test('P4 timestamps are pinned to the accepted Start and expire on the half-open renderer deadline', () => {
  const input = incoming(authority, 100, 5000, 120);
  input.acceptBatch(batch(5015, [row(3, 1, 5010, 5015)]), 125);
  assert.equal(input.read(3, 3109.9)?.deadline, 3110);
  assert.equal(input.read(3, 3110), null);
  input.acceptBatch(batch(5900, [row(3, 1, 5010, 5900), row(4, 1, 5900, 5900)]), 1015);
  assert.equal(input.read(3, 3110), null);
  assert.ok(input.read(4, 3110));
  input.acceptBatch(batch(6010, [row(3, 2, 6010, 6010, slots(66), { sender: '127.0.0.2' })]), 1150);
  assert.equal(input.latestSequence(3), 1);
  input.acceptBatch(batch(6020, [row(3, 2, 6020, 6020, slots(192))]), 5130);
  assert.equal(input.read(3, 5130), null, 'four seconds of IPC delay cannot make a pinned sample fresh');
  input.acceptBatch(batch(9070, [row(3, 3, 9070, 9070, slots(181))]), 5200);
  assert.equal(input.read(3, 5200)?.data[0], 181);
});

test('P5 accepts an older merged fallback without refreshing its original deadline', () => {
  const input = new ArtNetPreviewLevels();
  input.begin(authority, [{ universe: 3, portAddress: 3 }], 100, 'sacn');
  input.acceptAnchor(authority, 5000, 120);
  const frame = (sequence, at, sent, data) =>
    batch(sent, [row(3, sequence, at, sent, data, {
      sender: undefined, portAddress: 3, slotSampleAtMs: new Float64Array(512).fill(at),
    })]);
  input.acceptBatch(frame(1, 5020, 5025, slots(255, 0)), 130);
  assert.equal(input.read(3, 130)?.data[0], 255);
  input.acceptBatch(frame(2, 5010, 5030, slots(0, 255)), 140);
  assert.equal(input.read(3, 140)?.data[1], 255);
  assert.equal(input.read(3, 2609)?.acceptedAtLower, 110);
  assert.equal(input.read(3, 2610), null);
  input.acceptBatch(frame(1, 5020, 5031, slots(255, 0)), 150);
  assert.equal(input.latestSequence(3), 2, 'a late batch cannot replace the fallback');
  input.acceptBatch(frame(3, 5010, 7510, slots(255, 255)), 2610);
  assert.equal(input.read(3, 2610), null, 'IPC cannot revive an expired winner');
});

test('P5 each tied HTP level has independent repatch freshness and expiry', () => {
  const input = new ArtNetPreviewLevels();
  input.begin(authority, [{ universe: 3, portAddress: 3 }], 0, 'sacn');
  input.acceptAnchor(authority, 0, 0);
  const { bank, state, frame } = bankHarness([bind('left', 5), bind('right', 4), bind('sibling', 1)], input);
  input.source = 'external';
  bank.reconcile([bind('left', 3), bind('right', 2), bind('sibling', 1)], input, state, 500);
  const slotSampleAtMs = new Float64Array(512);
  slotSampleAtMs.set([100, 600, 100]);
  input.acceptBatch(batch(600, [row(3, 1, 600, 600, slots(255, 255, 255), {
    sender: undefined, portAddress: 3, slotSampleAtMs,
  })]), 600);

  frame(600, 0, { limited: false });
  assert.deepEqual(['left', 'right', 'sibling'].map(id => bank.level(id)), [0, 1, 1]);
  frame(2600, 0, { limited: false });
  assert.deepEqual(['left', 'right', 'sibling'].map(id => bank.level(id)), [0, 1, 0]);
  frame(3100, 0, { limited: false });
  assert.equal(bank.level('right'), 0);
});

test('P6 multi-byte fixture frames require fresh input across the fixture span, including zeros', () => {
  const input = new ArtNetPreviewLevels();
  input.begin(authority, [{ universe: 3, portAddress: 3 }], 0, 'sacn');
  input.acceptAnchor(authority, 0, 0);
  const data = slots(108, 0, 0, 28);
  const feedPosition = (at, sequence, times) => {
    const slotSampleAtMs = new Float64Array(512).fill(-1);
    slotSampleAtMs.set(times);
    input.acceptBatch(batch(at, [row(3, sequence, at, at, data, {
      sender: undefined, portAddress: 3, slotSampleAtMs,
    })]), at);
  };
  feedPosition(600, 4, [600, 100, 600, 600]);
  assert.equal(input.fixtureFrame(3, 0, 4, 600, 500, authority, 3), null, 'a stale zero cannot become an axis endpoint');
  feedPosition(700, 5, [600, 700, 700, 700]);
  assert.equal(input.fixtureFrame(3, 0, 4, 700, 500, authority, 5), null, 'repatch must observe a new sample sequence');
  assert.equal(input.fixtureFrame(3, 0, 4, 700, 500, authority, 4), data);
  assert.equal(input.fixtureFrame(3, 0, 4, 3100, 500, authority, 4), null, 'one expired byte invalidates the position');
});

test('P4 invalid and exhausted timing fails dark, including the delayed Start boundary', () => {
  const delayed = incoming(authority, 10, 1100, 3010);
  assert.equal(delayed.timing, 'unavailable');
  delayed.acceptBatch(batch(1101, [row(3, 1, 1101, 1101)]), 3020);
  assert.equal(delayed.read(3, 3020), null);
  const next = { ...authority, generation: 2 };
  delayed.begin(next, mappings, 3020);
  delayed.acceptAnchor(next, 4110, 3025);
  assert.equal(delayed.timing, 'ready');
  delayed.acceptBatch(batch(4120, [row(3, 1, 4120, 4120)]), 3050);
  assert.equal(delayed.read(3, 3050), null, 'late old authority stays unavailable');
  delayed.acceptBatch(batch(4120, [row(3, 1, 4120, 4120)], next), 3050);
  assert.ok(delayed.read(3, 3050));
  for (const [sequence, stamp, sent, patch] of [
    [2, 4119, 4121, {}], [3, 4122, 4122, { ageMs: 22 }], [4, 4121, 4123, { sampleAtMs: Infinity }],
    [5, 4109, 4124, {}], [6, 4126, 4125, { ageMs: 0 }],
  ]) {
    delayed.acceptBatch(batch(sent, [row(3, sequence, stamp, sent, slots(255), patch)], next), 3080);
    assert.equal(delayed.read(3, 3080), null);
  }
  delayed.acceptBatch(batch(4127, [row(3, Number.MAX_SAFE_INTEGER, 4127, 4127)], next), 3080);
  assert.ok(delayed.read(3, 3080));
  delayed.acceptBatch(batch(4128, [row(3, null, 4128, 4128)], next), 3081);
  assert.equal(delayed.read(3, 3081), null);
  delayed.acceptBatch(batch(4129, [row(3, 1, 4129, 4129)], next), 3082);
  assert.equal(delayed.read(3, 3082), null);
});

test('P4 uses scoped one-slot identity and leaves the real stock four-slot footprint on Desk', () => {
  for (const stock of [false, true]) {
    const { rig } = p4Rehearsal({ stock });
    const group = rig.trussPods[0].fixtures[0];
    const patch = buildDmxPatch(rig).units.filter(unit => unit.groupId === group.id);
    assert.deepEqual(patch.map(unit => [unit.universe, unit.effectiveStart, unit.width]), stock ? [[3, 1, 4], [3, 5, 4]] : [[3, 1, 1], [3, 2, 1]]);
    const bindings = patch.map(unit => resolveBlinderPreviewBinding(group, unit));
    assert.notEqual(bindings[0].unitId, bindings[1].unitId);
    assert.equal(bindings.every(unit => !!unit.address), !stock);
    const original = patch[0];
    for (const invalid of [{ effectiveStart: 0 }, { effectiveStart: 513 }, { conflict: true }, { overflow: true }, { universe: 17 }]) {
      assert.equal(resolveBlinderPreviewBinding(group, { ...original, ...invalid }).address, null);
    }
    assert.equal(resolveBlinderPreviewBinding({ ...group, catalogId: 'generic-test' }, original).address, null);
  }
});

test('P4 repatch and undo require a later sample and preserve unchanged siblings and new-authority recovery', () => {
  const first = bind('left', 1);
  const right = bind('right', 2, 4);
  const repatch = bind('left', 3);
  const { bank, input, state, frame } = bankHarness([first, right]);
  input.source = 'external';
  feed(input, 100, 1, slots(255));
  feed(input, 100, 1, slots(0, 255), 4);
  assert.equal(frame(100).spill, 1);
  bank.reconcile([repatch, right], input, state, 600);
  input.acceptBatch(batch(625, [row(3, 2, 599, 625, slots(255, 0, 255))]), 625);
  frame(625);
  assert.equal(state.budgetClock.lastDir, -1, 'the removed visible binding records its fall');
  assert.deepEqual([bank.level('left'), bank.level('right')], [0, 1]);
  feed(input, 650, 3, slots(255, 0, 255));
  frame(650);
  assert.equal(bank.level('left'), 1);
  bank.reconcile([first, right], input, state, 700);
  frame(701);
  assert.deepEqual([bank.level('left'), bank.level('right')], [0, 1]);
  feed(input, 1700, 4, slots(255));
  frame(1700);
  bank.reconcile([first, right], input, state, 1701); // a nonpatch edit preserves both bindings
  frame(1702);
  assert.deepEqual([bank.level('left'), bank.level('right')], [1, 1]);
  frame(3100, 0, { now: 3100 });
  assert.deepEqual([bank.level('left'), bank.level('right')], [1, 0]);
  input.end();
  frame(3110);
  assert.deepEqual([bank.level('left'), bank.level('right')], [0, 0]);
  const newer = { ...authority, generation: 2 };
  input.begin(newer, mappings, 3200);
  input.acceptAnchor(newer, 3200, 3200);
  feed(input, 3400, 1, slots(255), 3, 3400, newer);
  frame(3400);
  assert.equal(bank.level('left'), 1);
  assert.equal(bank.level('right'), 0);
});

test('P4 tracks local full-rate Desk history and guards asymmetric Stop without spending hidden Desk edges', () => {
  const h = bankHarness([bind('left', 1), bind('right', 2)]);
  h.frame(20);
  h.input.source = 'external';
  feed(h.input, 100, 1, slots(0, 255));
  assert.deepEqual(h.frame(100, 1), { spill: 1, visible: false });
  assert.equal(h.state.budgetClock.lastAdmittedRiseMs, 100);
  h.input.source = 'desk';
  h.input.end();
  assert.deepEqual(h.frame(110, 1, { limited: false }), { spill: 1, visible: false });
  assert.deepEqual([h.bank.level('left'), h.bank.level('right')], [0, 1]);
  h.frame(800, 1, { limited: false });
  h.frame(1490, 1, { limited: false });
  assert.deepEqual(h.frame(1590, 1, { limited: false }), { spill: 1, visible: true });
  assert.deepEqual([h.bank.level('left'), h.bank.level('right')], [1, 1]);

  const siblings = bankHarness([bind('external', 1), { unitId: 'stock', address: null }]);
  siblings.frame(20, 1, { limited: false });
  siblings.frame(40, 0, { limited: false });
  siblings.input.source = 'external';
  feed(siblings.input, 120, 1, slots(255));
  siblings.frame(120, 1, { limited: false });
  assert.equal(siblings.state.budgetClock.lastAdmittedRiseMs, 120, 'full-rate Desk sibling delivered its co-timed rise');
  assert.deepEqual([siblings.bank.level('external'), siblings.bank.level('stock')], [0, 1], 'local history prohibits a free same-frame rise');
  siblings.frame(520, 1, { limited: false });
  assert.equal(siblings.bank.level('external'), 1);
  siblings.bank.blackout(siblings.state);
  assert.equal(siblings.bank.level('external'), 0);
  siblings.frame(530, 0, { limited: false });
  assert.equal(siblings.bank.level('external'), 0, 'blackout does not reset local rise history');

  const empty = bankHarness([]);
  assert.deepEqual(empty.frame(600, 0.42), { spill: 0.42, visible: true });
});

test('P4 alternating external lamps share the existing room ceiling at each tick', () => {
  for (const limited of [true, false]) {
    const h = bankHarness([bind('left', 1), bind('right', 2)]);
    h.input.source = 'external';
    const rises = [];
    let previous = [0, 0];
    for (let i = 1; i < 150; i++) {
      const at = i * 17;
      feed(h.input, at, i, slots(i % 2 ? 255 : 0, i % 2 ? 0 : 255));
      h.frame(at, 1, { limited });
      const delivered = [h.bank.level('left'), h.bank.level('right')];
      if (delivered.some((value, unit) => value - previous[unit] > 0.02)) rises.push(at);
      previous = delivered;
    }
    assert.ok(rises.length >= 4);
    assert.ok(rises.every(at => rises.filter(other => other >= at && other < at + 1000).length <= 3));
  }
});

test('P4 preheated External lenses and Desk handoff spend both local and room rise history', () => {
  for (const limited of [true, false]) {
    const h = bankHarness([bind('left', 1), bind('right', 2)]);
    h.input.source = 'external';
    const trace = [[1, 7, 7], [21, 255, 7], [61, 7, 7], [101, 7, 255], [141, 7, 7], [161, 0, 0]];
    const rises = [[], [], []];
    let previous = [0, 0, 0];
    let seq = 0;
    for (let cycle = 0; cycle < 5; cycle++) {
      for (const [offset, left, right] of trace) {
        const at = cycle * 480 + offset;
        feed(h.input, at, ++seq, slots(left, right));
        const { spill } = h.frame(at, 1, { limited });
        const delivered = [h.bank.level('left'), h.bank.level('right'), spill];
        if (cycle === 0 && [1, 21, 101].includes(offset)) assert.deepEqual(delivered, [7 / 255, 7 / 255, 7 / 255]);
        delivered.forEach((value, unit) => { if (value - previous[unit] >= 0.02) rises[unit].push(at); });
        previous = delivered;
      }
    }
    assert.ok(rises[2].length >= 3, 'the room admits valid low rises in the real chase');
    assert.ok(rises.every(times => times.every(at => times.filter(t => t >= at && t < at + 1000).length <= 3)));
    feed(h.input, 3500, ++seq, slots(7, 7));
    assert.equal(h.frame(3500, 1, { limited }).spill, 7 / 255);
    h.input.source = 'desk';
    h.input.end();
    assert.equal(h.frame(3520, 1, { limited }).spill, 7 / 255, 'the Desk handoff cannot promote either live preheated lens');
    assert.deepEqual([h.bank.level('left'), h.bank.level('right')], [7 / 255, 7 / 255]);
    assert.equal(h.frame(4700, 1, { limited }).spill, 1);
    assert.deepEqual([h.bank.level('left'), h.bank.level('right')], [1, 1]);
  }
});

test('P4 new stock siblings start from visible darkness even when the hidden Desk target is unchanged', () => {
  for (const limited of [true, false]) {
    const eligible = bind('external', 1);
    const h = bankHarness([eligible]);
    assert.equal(h.frame(20, 1, { limited }).spill, 1);
    h.input.source = 'external';
    h.frame(40, 1, { limited });
    feed(h.input, 800, 1, slots(255));
    assert.equal(h.frame(800, 1, { limited }).spill, 1);
    feed(h.input, 820, 2, slots(0));
    assert.equal(h.frame(820, 1, { limited }).spill, 0);
    h.bank.reconcile([eligible, { unitId: 'new-stock', address: null }], h.input, h.state, 830);
    assert.deepEqual(h.frame(840, 1, { limited }), { spill: limited ? 0 : 1, visible: !limited });
    assert.equal(h.bank.level('new-stock'), limited ? 0 : 1);
    assert.equal(h.bank.level('external'), 0);
    assert.equal(h.frame(1840, 1, { limited }).spill, 1, 'a legitimate steady Desk target eventually survives the handoff');
    assert.equal(h.bank.level('new-stock'), 1);
  }
});

function rehearsalRoom(limited) {
  const original = bind('original', 1);
  const h = bankHarness([original], incoming(), true);
  const frame = (at, desk = 1, blackout = false) => h.frame(at, desk, { limited, blackout });
  assert.deepEqual(frame(20), { spill: 1, visible: true });
  h.input.source = 'external';
  assert.deepEqual(frame(40), { spill: 0, visible: false });
  assert.equal(h.state.blinderGov.delivered, 1, 'the common Desk governor really remains parked at full');
  feed(h.input, 800, 1, slots(255));
  assert.equal(frame(800).spill, 1);
  return { ...h, frame, original };
}

test('P4 supported lamps introduced during Stop or document handoff use the real Desk admission', () => {
  for (const limited of [true, false]) {
    for (const replace of [false, true]) {
      const h = rehearsalRoom(limited);
      feed(h.input, 820, 2, slots(0));
      assert.equal(h.frame(820).spill, 0);
      if (replace) {
        h.input.resetDocument();
      } else {
        h.input.source = 'desk';
        h.input.end();
        assert.deepEqual(h.frame(830), { spill: 0, visible: false });
      }
      const added = bind('new', 2);
      const stock = { unitId: 'stock', address: null };
      h.bank.reconcile(replace ? [added, stock] : [h.original, added, stock], h.input, h.state, 835);
      assert.deepEqual(h.frame(840), { spill: 0, visible: false });
      assert.equal(h.bank.level('new'), 0);
      assert.equal(h.bank.level('stock'), 0, 'full-rate cannot bypass stock admission while returning to Desk');
      assert.equal(h.state.blinderGov.delivered, 1);
      assert.equal(h.state.budgetClock.lastAdmittedRiseMs, 800);
      assert.equal(h.frame(1220).spill, 1);
      assert.equal(h.bank.level('new'), 1);
      assert.equal(h.bank.level('stock'), 1);
      assert.equal(h.frame(1700).visible, false, 'parity is checked before normal Desk resumes');
      assert.deepEqual(h.frame(1720), { spill: 1, visible: true });
    }
  }
});

test('P4 removing every lamp hands actual room spill back through the shared gate', () => {
  for (const limited of [true, false]) {
    for (const stop of [false, true]) {
      const h = rehearsalRoom(limited);
      feed(h.input, 820, 2, slots(0));
      assert.equal(h.frame(820).spill, 0);
      if (stop) {
        h.input.source = 'desk';
        h.input.end();
        assert.equal(h.frame(830).spill, 0);
      }
      h.bank.reconcile([], h.input, h.state, 835);
      assert.deepEqual(h.frame(840), { spill: 0, visible: false });
      assert.equal(h.state.blinderGov.delivered, 1);
      assert.equal(h.state.budgetClock.lastAdmittedRiseMs, 800);
      assert.deepEqual(h.frame(1220), { spill: 1, visible: false });
      assert.equal(h.frame(1700).visible, false);
      assert.deepEqual(h.frame(1720), { spill: 1, visible: true });
      assert.deepEqual(h.frame(1730, 0), { spill: 0, visible: true });
      if (!limited) assert.deepEqual(h.frame(1740), { spill: 1, visible: true });
    }
  }

  const lit = rehearsalRoom(true);
  lit.bank.reconcile([], lit.input, lit.state, 815);
  assert.deepEqual(lit.frame(820), { spill: 1, visible: false }, 'existing room spill keeps its actual lit level');
  lit.bank.blackout(lit.state);
  assert.equal(lit.frame(830, 1, true).spill, 0);
  assert.equal(lit.frame(840).spill, 0, 'blackout drops immediately without surrendering current admission history');

  const stock = bankHarness([{ unitId: 'stock', address: null }], incoming(), true);
  const fullRate = { limited: false };
  assert.deepEqual(stock.frame(20, 0, fullRate), { spill: 0, visible: true });
  stock.input.source = 'external';
  assert.deepEqual(stock.frame(40, 1, fullRate), { spill: 1, visible: true });
  assert.equal(stock.state.budgetClock.lastAdmittedRiseMs, 40);
  assert.deepEqual(stock.frame(60, 0, fullRate), { spill: 0, visible: true });
  assert.equal(stock.bank.hasExternalOrHandoff(), false);
  stock.bank.reconcile([], stock.input, stock.state, 65);
  assert.deepEqual(stock.frame(70, 1, fullRate), { spill: 1, visible: true }, 'stock-only removal retains legacy full-rate Desk spill');
});
