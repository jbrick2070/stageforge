import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());

import React from 'react';
import { renderToString } from 'react-dom/server';
const { CableBookPanel, RUNS_PAGE_SIZE } = await vite.ssrLoadModule('/src/components/CableBookPanel.tsx');
const { CABLE_DEVICE_PRESETS, addCableRun, addCableDevice, resolveNewRunSignal, normalizeCableBook } =
  await vite.ssrLoadModule('/src/data/cableBook.ts');
const { RIG_TEMPLATES } = await vite.ssrLoadModule('/src/data/presets.ts');
const { diagnoseCableBook } = await vite.ssrLoadModule('/src/data/cableDiagnostics.ts');

const id = (prefix, n) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const preset = (p, n) => CABLE_DEVICE_PRESETS.find((x) => x.id === p).create(id('3', n));

function bigBook(count) {
  const consoleDev = preset('lighting_console', 1);
  const sw = preset('network_switch', 2);
  let book;
  book = addCableDevice(undefined, consoleDev);
  book = addCableDevice(book, sw);
  for (let i = 0; i < count; i++) {
    book = addCableRun(book, {
      id: id('4', i + 1),
      label: `run ${i + 1}`,
      signal: 'sacn_artnet',
      from: { target: `device:${consoleDev.id}`, portId: 'eth-1' },
      to: { target: `device:${sw.id}`, portId: 'eth-1' },
    });
  }
  return book;
}

test('QA C3: panel renders a bounded page of run cards for 2,048 runs while the book keeps every row', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const book = bigBook(2048);
  assert.equal(book.runs.length, 2048);
  const t0 = performance.now();
  const html = renderToString(React.createElement(CableBookPanel, { rig, cableBook: book }));
  const ms = performance.now() - t0;
  const cards = (html.match(/data-cable-run-id=/g) ?? []).length;
  const elements = (html.match(/<[a-zA-Z]/g) ?? []).length;
  console.log(`C3 SSR 2048 runs: ${cards} cards, ${elements} elements, ${(html.length / 1e6).toFixed(3)} MB, ${ms.toFixed(0)} ms`);
  assert.equal(cards, RUNS_PAGE_SIZE);
  assert.match(html, /data-cable-runs-pager/);
  assert.match(html.replace(/<!-- -->/g, ""), /Runs 1–50 of 2048/);
  assert.ok(html.length < 1_000_000, `markup ${html.length}`);
  // diagnostics / exports still see all rows
  assert.equal(diagnoseCableBook(rig, undefined, book).runs.length, 2048);
});

test('QA C2: default new-run signal follows the active port until an explicit override', () => {
  const consoleDev = preset('lighting_console', 1);
  const dmx = consoleDev.ports.find((p) => p.id === 'dmx-a');
  const eth = consoleDev.ports.find((p) => p.id === 'eth-1');
  const pwr = consoleDev.ports.find((p) => p.id === 'power-in');
  assert.equal(resolveNewRunSignal(dmx, null), 'dmx512');
  assert.equal(resolveNewRunSignal(eth, null), 'sacn_artnet');
  assert.equal(resolveNewRunSignal(pwr, null), 'power_ac_1p');
  assert.equal(resolveNewRunSignal(eth, 'dmx512'), 'dmx512', 'explicit override wins');
  assert.equal(resolveNewRunSignal(undefined, null), 'dmx512');
  // saved run JSON carries the Ethernet signal for an Ethernet pair
  const sw = preset('network_switch', 2);
  let book = addCableDevice(addCableDevice(undefined, consoleDev), sw);
  book = addCableRun(book, {
    id: id('4', 1),
    signal: resolveNewRunSignal(eth, null),
    from: { target: `device:${consoleDev.id}`, portId: 'eth-1' },
    to: { target: `device:${sw.id}`, portId: 'eth-1' },
  });
  assert.equal(normalizeCableBook(JSON.parse(JSON.stringify(book))).runs[0].signal, 'sacn_artnet');
});
