import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const finale = await vite.ssrLoadModule('/src/importers/finale3d/finale3dImport.ts');
const reader = await vite.ssrLoadModule('/src/importers/csvReader.ts');

const COLS = ['Position', 'Effect Time', 'Effect Description'];
const ROWS = [['Rack', '3.0', 'Red, Peony 100mm'], ['Rack', '4.5', 'Gold "Willow" 75mm']];
const quote = (v) => (/[",;\t\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const build = (d) => [COLS, ...ROWS].map((r) => r.map(quote).join(d)).join('\n') + '\n';
const summary = async (input) => {
  const res = await finale.importFireworkCsv(input);
  assert.ok(res.events.length >= 2);
  return JSON.stringify({ events: res.events, rows: res.report.rows });
};
const baseline = await summary(build(','));

for (const d of [',', ';', '\t']) {
  test(`I1 quoted descriptions parse identically with delimiter ${JSON.stringify(d)}`, async () => {
    assert.equal(await summary(build(d)), baseline);
  });
}

test('I1 supplied cases: quoted comma description with semicolon and tab headers do not reject', async () => {
  for (const delim of [';', '\t']) {
    const header = ['Position', 'Effect Time', 'Effect Description'].join(delim);
    const row = ['Rack', '3.0', '"Red, Peony 100mm"'].join(delim);
    await assert.doesNotReject(finale.importFireworkCsv(header + '\n' + row + '\n'));
  }
});

test('I1 UTF-16LE with BOM, UTF-8 BOM and CRLF detect the delimiter', async () => {
  const text = build(';').replace(/\n/g, '\r\n');
  const u16 = new Uint8Array(2 + text.length * 2);
  u16.set([0xff, 0xfe]);
  for (let i = 0; i < text.length; i++) { u16[2 + i * 2] = text.charCodeAt(i) & 255; u16[3 + i * 2] = text.charCodeAt(i) >> 8; }
  assert.equal(await summary(u16), baseline);
  assert.equal(await summary(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(build('\t'))])), baseline);
});

test('I1 every chunk boundary (byte at a time) gives the same table, and a stream is tokenized once', async () => {
  const bytes = new TextEncoder().encode(build(';'));
  async function* oneByte() { for (const b of bytes) yield new Uint8Array([b]); }
  const table = await reader.parseCsvStream(oneByte(), { header: false, delimiter: 'auto' });
  assert.deepEqual(table.rows, [COLS, ...ROWS]);
  const split = await reader.parseCsvStream([bytes.subarray(0, 7), bytes.subarray(7)], { header: false, delimiter: 'auto' });
  assert.deepEqual(split.rows, table.rows);
});

test('I1 delimiter inside a quoted multi-line header cell is ignored; no delimiter falls back to comma', async () => {
  const t = await reader.parseCsvStream(['"A,b,c\nd";X;Y\n1;2;3\n'], { header: false, delimiter: 'auto' });
  assert.deepEqual(t.rows, [['A,b,c\nd', 'X', 'Y'], ['1', '2', '3']]);
  const single = await reader.parseCsvStream(['only\nx\n'], { header: false, delimiter: 'auto' });
  assert.deepEqual(single.rows, [['only'], ['x']]);
});

test('I1 malformed input still fails cleanly', async () => {
  await assert.rejects(finale.importFireworkCsv('Position;Effect Time;Effect Description\nRack;3.0;"unterminated\n'));
  await assert.rejects(finale.importFireworkCsv(new Uint8Array([0xfe, 0xff, 0, 65])));
});

test('I1 a comma header wins even when its names carry more semicolons than commas', async () => {
  const table = await reader.parseCsvStream(['a;b;c;d,e\n1,2\n'], { delimiter: 'auto' });
  assert.deepEqual(table.headers, ['a;b;c;d', 'e']);
  const semi = await reader.parseCsvStream(['a;b;c\n1;2;3\n'], { delimiter: 'auto' });
  assert.deepEqual(semi.headers, ['a', 'b', 'c']);
  const tab = await reader.parseCsvStream(['a\tb\tc;d\n'], { delimiter: 'auto' });
  assert.deepEqual(tab.headers, ['a', 'b', 'c;d']);
});
