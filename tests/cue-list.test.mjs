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

const { readCueList, cueListToSongMap } = await vite.ssrLoadModule('/src/audio/cueList.ts');
const { parseDemoTrackMap } = await vite.ssrLoadModule('/src/data/demoTrack.ts');
const { AudioEngine } = await vite.ssrLoadModule('/src/audio/AudioEngine.ts');

function baseMap(bars = 64, bpm = 120) {
  const secs = bars <= 64
    ? [{ role: 'intro', label: 'Intro', bars }]
    : [{ role: 'intro', label: 'Intro', bars: 64 }, { role: 'drop', label: 'Drop', bars: bars - 64 }];
  return parseDemoTrackMap({
    format: 'stageforge-demo-track',
    version: 1,
    title: 'Test song',
    file: 'test.wav',
    bpm,
    firstDownbeatMs: 0,
    sections: secs,
  });
}

test('Sprint 168: readCueList parses plain lines, Audacity labels, header tables, and time formats', () => {
  const plain = readCueList('\uFEFF0:00 intro\r\n0:32,drop\r\n4 00:01:04:12 breakdown\r\n1:20.5 build\r\n00:01:40;05 outro\r\n1:04:12 finale\r\n');
  assert.equal(plain.message, '');
  assert.deepEqual(plain.cues.map((c) => [c.atMs, c.role]), [
    [0, 'intro'],
    [32_000, 'drop'],
    [64_000, 'breakdown'],
    [80_500, 'build'],
    [100_000, 'outro'],
    [3_852_000, 'finale'],
  ]);
  assert.equal(plain.skipped.length, 0);

  const audacity = readCueList('\\ comment\n0.0\t16.0\tintro\n32.5\t64.0\tdrop\n70.0\t80.0\tblackout\n');
  assert.deepEqual(audacity.cues.map((c) => [c.atMs, c.role]), [[0, 'intro'], [32_500, 'drop']]);
  assert.equal(audacity.skipped.length, 1);

  const csv = readCueList('Start,Name\n0:00,Opening\n16.5,=DROP\n32,Verse\n');
  assert.deepEqual(csv.cues.map((c) => [c.atMs, c.role]), [[0, 'intro'], [16_500, 'drop'], [32_000, 'groove']]);

  const tsv = readCueList('Time\tLabel\n0:00\tintro\n0:16\tfinal drop\n');
  assert.deepEqual(tsv.cues.map((c) => [c.atMs, c.role]), [[0, 'intro'], [16_000, 'finale']]);

  const semi = readCueList('Position;Notes\n0:00;walk-on\n0:20;second build\n');
  assert.deepEqual(semi.cues.map((c) => [c.atMs, c.role]), [[0, 'intro'], [20_000, 'rebuild']]);
});

test('Sprint 168: readCueList mood matching, skipped lines, safety, and limits', () => {
  const words = readCueList([
    '0:00 finale',
    '0:02 final drop',
    '0:04 final chorus',
    '0:06 last chorus',
    '0:08 climax',
    '0:10 rebuild',
    '0:12 second build',
    '0:14 build',
    '0:16 buildup',
    '0:18 build-up',
    '0:20 riser',
    '0:22 rise',
    '0:24 pre-chorus',
    '0:26 prechorus',
    '0:28 pre chorus',
    '0:30 breakdown',
    '0:32 break',
    '0:34 bridge',
    '0:36 quiet',
    '0:38 calm',
    '0:40 soft',
    '0:42 drop',
    '0:44 chorus',
    '0:46 hook',
    '0:48 peak',
    '0:50 hit',
    '0:52 intro',
    '0:54 opening',
    '0:56 start',
    '0:58 walk-on',
    '1:00 outro',
    '1:02 ending',
    '1:04 end',
    '1:06 fade out',
    '1:08 groove',
    '1:10 verse',
    '1:12 main',
    '1:14 beat',
    '1:16 steady',
    '1:18 weekend',
    '1:20 blackout',
    '1:22 <img onerror=alert(1)>',
  ].join('\n'));
  assert.equal(words.cues.length, 39);
  assert.equal(words.skipped.length, 3);
  assert.equal(words.skipped[2].text.includes('<img onerror=alert(1)>'), true);

  assert.deepEqual(readCueList(''), { cues: [], skipped: [], message: '' });

  const tooManyLines = Array.from({ length: 401 }, (_, i) => `0:00 intro ${i}`).join('\n');
  assert.equal(readCueList(tooManyLines).message, "That's too long for a cue list.");

  const t0 = Date.now();
  const longLine = `0:00 intro ${'x'.repeat(60_000)}`;
  const longRes = readCueList(longLine);
  assert.ok(Date.now() - t0 < 1000, '60k line must finish within 1 s');
  assert.equal(longRes.cues.length, 1);
});

test('Sprint 168: cueListToSongMap keeps exact length, splits >64 bars, shifts hour 1+, caps at 24 parts, and passes replaceSongMap', () => {
  const m64 = baseMap(64, 120); // 128 s
  const cues = [
    { atMs: 32_000, role: 'build', words: 'build' },
    { atMs: 64_000, role: 'drop', words: 'drop' },
    { atMs: 64_400, role: 'finale', words: 'finale' }, // same bar 32 -> later line wins
  ];
  const out = cueListToSongMap(m64, cues);
  assert.ok(out);
  assert.equal(out.timeline.totalSteps, m64.timeline.totalSteps);
  assert.deepEqual(out.sections.map((s) => [s.role, s.bars]), [
    ['intro', 16],
    ['build', 16],
    ['finale', 32],
  ]);

  // 128-bar map with one 65-bar trailing section splits into 64 + 1
  const m128 = baseMap(128, 120);
  const split = cueListToSongMap(m128, [
    { atMs: 0, role: 'intro', words: 'intro' },
    { atMs: 63 * 2000, role: 'drop', words: 'drop' },
  ]);
  assert.ok(split);
  assert.equal(split.timeline.totalSteps, m128.timeline.totalSteps);
  assert.deepEqual(split.sections.map((s) => [s.role, s.bars]), [
    ['intro', 63],
    ['drop', 64],
    ['drop', 1],
  ]);

  // Cues only past end return null
  assert.equal(cueListToSongMap(m64, [{ atMs: 200_000, role: 'drop', words: 'drop' }]), null);

  // Hour-1 timecode shifts cleanly even when cues arrive out of order
  const tc = cueListToSongMap(m64, [
    { atMs: 3_632_000, role: 'drop', words: 'drop' },
    { atMs: 3_600_000, role: 'intro', words: 'intro' },
  ]);
  assert.ok(tc);
  assert.equal(tc.timeline.totalSteps, m64.timeline.totalSteps);
  assert.deepEqual(tc.sections.map((s) => [s.role, s.bars]), [['intro', 16], ['drop', 48]]);

  // 25 parts return null
  const tooMany = Array.from({ length: 25 }, (_, i) => ({ atMs: i * 2000, role: 'groove', words: 'groove' }));
  assert.equal(cueListToSongMap(m64, tooMany), null);

  // Verify AudioEngine.replaceSongMap accepts the result
  const fake = Object.create(AudioEngine.prototype);
  fake.source = 'file';
  fake.songMapDetected = true;
  fake.activeFile = { demoTrack: m64 };
  fake.songMapOriginal = m64;
  assert.equal(fake.replaceSongMap(out), true);
  assert.equal(fake.getSongMap(), out);
  assert.equal(fake.resetSongMap(), true);
  assert.equal(fake.getSongMap(), m64);
});
