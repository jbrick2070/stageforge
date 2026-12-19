import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const csv = await vite.ssrLoadModule('/src/importers/droneCsv/droneCsvImport.ts');
const runner = await vite.ssrLoadModule('/src/importers/droneImportRunner.ts');
const enc = (s) => new TextEncoder().encode(s);
const one = (ms) => csv.importDroneCsv(enc('time_ms,id,x,y,z\n' + ms + ',1,1,1,1\n'));

test('I2 a lone sample at 9 s is a stationary hold through its timestamp', async () => {
  const r = await one(9000);
  assert.equal(r.report.durationMs, 9000);
});
test('I2 a lone sample at t = 0 is accepted as the minimum show', async () => {
  const r = await one(0);
  assert.ok(r.report.durationMs <= 20);
});
test('I2 a sample at exactly one hour is accepted, one hour plus 1 ms is rejected', async () => {
  assert.equal((await one(3600000)).report.durationMs, 3600000);
  await assert.rejects(one(3600001), /limit|hour/i);
  await assert.rejects(csv.importDroneCsv(enc('time_ms,id,x,y,z\n0,1,0,0,0\n5000,1,1,0,0\n9999999,2,1,1,1\n')), /limit|hour/i);
});
test('I2 multi-drone file whose latest point is a singleton keeps that time', async () => {
  const r = await csv.importDroneCsv(enc('time_ms,id,x,y,z\n0,1,0,0,0\n5000,1,1,0,0\n9000,2,3,3,3\n'));
  assert.equal(r.report.durationMs, 9000);
  assert.equal(r.report.droneCount, 2);
});
test('I2 supplied cases: singleton rejected beyond an hour, kept at 9 s', async () => {
  await assert.rejects(one(3600001), /limit|duration|timestamp|time|hour/i);
  assert.ok((await one(9000)).report.durationMs >= 9000);
});

const big = (n) => {
  const parts = ['time_ms,id,x,y,z\n'];
  for (let i = 0; i < n; i++) parts.push(`${i * 17},1,1,1,1\n`);
  return enc(parts.join(''));
};
const digest = (r) => createHash('sha256').update(JSON.stringify(r.trajectory, (_, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v))).digest('hex');

test('I3 200,000 stationary points: fallback matches the direct path byte for byte inside the 10 s deadline', async () => {
  const bytes = big(200000);
  const direct = await csv.importDroneCsv(bytes);
  const started = performance.now();
  const viaRunner = await runner.runDroneImportAsync([{ name: 'hold.csv', bytes }]);
  const elapsed = performance.now() - started;
  assert.equal(digest(viaRunner), digest(direct));
  assert.deepEqual(viaRunner.report, direct.report);
  assert.ok(elapsed < 5000, `fallback took ${elapsed.toFixed(0)} ms`);
});

test('I3 the inline fallback hands the turn back on a time budget, not per few thousand ops', async () => {
  let turns = 0;
  const bytes = big(200000);
  await runner.runDroneImportAsync([{ name: 'hold.csv', bytes }], { yieldTurn: async () => { turns++; } });
  assert.ok(turns < 400, `${turns} turns`);
});

test('I3 cancel during the fallback rejects promptly', async () => {
  const ctl = new AbortController();
  const bytes = big(200000);
  const pending = runner.runDroneImportAsync([{ name: 'hold.csv', bytes }], { signal: ctl.signal });
  setTimeout(() => ctl.abort(), 30);
  const t = performance.now();
  await assert.rejects(pending, /cancel/i);
  assert.ok(performance.now() - t < 500);
});

test('I3 merge output unchanged for out-of-order input and moving samples (sort still stable, last duplicate wins)', async () => {
  const sorted = 'time_ms,id,x,y,z\n0,1,0,0,0\n1000,1,1,0,0\n2000,1,2,0,0\n3000,1,2,0,0\n3000,1,2,5,0\n';
  const shuffled = 'time_ms,id,x,y,z\n3000,1,2,0,0\n1000,1,1,0,0\n0,1,0,0,0\n2000,1,2,0,0\n3000,1,2,5,0\n';
  const a = await csv.importDroneCsv(enc(sorted));
  const b = await csv.importDroneCsv(enc(shuffled));
  assert.equal(digest(a), digest(b));
});
