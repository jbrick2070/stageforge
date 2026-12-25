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

const { detectSongSections } = await vite.ssrLoadModule('/src/audio/songSections.ts');
const { parseDemoTrackMap } = await vite.ssrLoadModule('/src/data/demoTrack.ts');

function reserializeTrackMap(map) {
  return {
    format: map.format,
    version: map.version,
    title: map.title,
    file: map.file,
    bpm: map.bpm,
    firstDownbeatMs: map.firstDownbeatMs,
    sections: map.sections.map((s) => ({ role: s.role, label: s.label, bars: s.bars })),
  };
}

test('64-bar quiet/loud/quiet/loud envelope at 120 BPM produces intro, build, drop, breakdown, rebuild, drop, finale', () => {
  const hopMs = 50;
  const barMs = 2000; // 120 BPM
  const totalBars = 64;
  const durationMs = totalBars * barMs;
  const totalWindows = Math.ceil(durationMs / hopMs);
  const env = new Float32Array(totalWindows);

  for (let w = 0; w < totalWindows; w++) {
    const bar = Math.floor((w * hopMs) / barMs);
    const loud = (bar >= 16 && bar <= 31) || (bar >= 48 && bar <= 63);
    env[w] = loud ? 0.9 : 0.1;
  }

  const grid = { bpm: 120, offsetMs: 0, source: 'offline' };
  const map = detectSongSections(env, hopMs, grid, durationMs, 'summer-anthem.mp3');
  assert.ok(map);
  assert.equal(map.title, 'summer-anthem');
  assert.deepEqual(
    map.sections.map((s) => s.role),
    ['intro', 'build', 'drop', 'breakdown', 'rebuild', 'drop', 'finale'],
  );
  assert.deepEqual(
    map.sections.map((s) => s.label),
    ['Intro', 'Build', 'Drop', 'Breakdown', 'Rebuild', 'Drop 2', 'Finale'],
  );
  assert.deepEqual(parseDemoTrackMap(reserializeTrackMap(map)), map);
});

test('15 bars and 513 bars return null while 400 bars uses 32-bar phrases and passes parseDemoTrackMap', () => {
  const hopMs = 50;
  const barMs = 2000;
  const grid = { bpm: 120, offsetMs: 0, source: 'offline' };

  const shortEnv = new Float32Array((15 * barMs) / hopMs).fill(0.5);
  assert.equal(detectSongSections(shortEnv, hopMs, grid, 15 * barMs, 'short.wav'), null);

  const longEnv = new Float32Array((513 * barMs) / hopMs).fill(0.5);
  assert.equal(detectSongSections(longEnv, hopMs, grid, 513 * barMs, 'too-long.wav'), null);

  // 400 bars -> 32-bar phrases (12 * 32 = 384 + 16 = 400)
  const bars400 = 400;
  const env400 = new Float32Array((bars400 * barMs) / hopMs);
  for (let w = 0; w < env400.length; w++) {
    const phraseIdx = Math.floor((w * hopMs) / (32 * barMs));
    env400[w] = phraseIdx % 2 === 1 ? 0.9 : 0.2;
  }
  const map400 = detectSongSections(env400, hopMs, grid, bars400 * barMs, 'marathon.flac');
  assert.ok(map400);
  assert.equal(map400.timeline.totalBars, 400);
  assert.ok(map400.sections.every((s) => s.bars === 32 || s.bars === 16 || s.bars === 48 || s.bars === 64));
  assert.deepEqual(parseDemoTrackMap(reserializeTrackMap(map400)), map400);
});

test('bidi/control filenames produce clean sanitized titles and fall back to Your song when empty', () => {
  const hopMs = 50;
  const barMs = 2000;
  const durationMs = 32 * barMs;
  const env = new Float32Array(durationMs / hopMs);
  for (let w = 0; w < env.length; w++) {
    env[w] = w < env.length / 2 ? 0.1 : 0.9;
  }
  const grid = { bpm: 120, offsetMs: 0, source: 'offline' };

  const clean = detectSongSections(env, hopMs, grid, durationMs, '\u202Eevil.wav');
  assert.ok(clean);
  assert.equal(clean.title, 'evil');
  assert.deepEqual(parseDemoTrackMap(reserializeTrackMap(clean)), clean);

  const fallback = detectSongSections(env, hopMs, grid, durationMs, '\u202E\u0007   .mp3');
  assert.ok(fallback);
  assert.equal(fallback.title, 'Your song');
  assert.deepEqual(parseDemoTrackMap(reserializeTrackMap(fallback)), fallback);
});

test('18-bar song merges the 2-bar tail into the preceding 8-bar phrase (8 + 10 bars) and AudioEngine guards non-file attachSongMap', async () => {
  const hopMs = 50;
  const barMs = 2000;
  const durationMs = 18 * barMs;
  const env = new Float32Array(durationMs / hopMs);
  for (let w = 0; w < env.length; w++) {
    const bar = Math.floor((w * hopMs) / barMs);
    env[w] = bar < 8 ? 0.15 : 0.85;
  }
  const grid = { bpm: 120, offsetMs: 0, source: 'offline' };
  const map = detectSongSections(env, hopMs, grid, durationMs, 'eighteen-bars.wav');
  assert.ok(map);
  assert.deepEqual(map.sections.map((s) => s.bars), [8, 10]);
  assert.deepEqual(parseDemoTrackMap(reserializeTrackMap(map)), map);

  const { AudioEngine } = await vite.ssrLoadModule('/src/audio/AudioEngine.ts');
  const ae = new AudioEngine();
  assert.equal(ae.attachSongMap(map), false);
  assert.equal(ae.getDetectedSongMap(), null);
  assert.equal(ae.getActiveDemoTrackMap(), null);
});

test('songStatusText returns the four plain user-facing strings', async () => {
  const { songStatusText } = await vite.ssrLoadModule('/src/audio/songSections.ts');
  assert.equal(songStatusText({ state: 'none' }), '');
  assert.equal(songStatusText({ state: 'reading', name: 'track.wav' }), 'Reading your song…');
  assert.equal(songStatusText({ state: 'found', name: 'track.wav', parts: 7 }), 'Lights follow your song: 7 parts found');
  assert.equal(
    songStatusText({ state: 'not-found', name: 'track.wav', reason: 'Track exceeds 15-minute beat-grid limit.' }),
    'Your song is playing. Track exceeds 15-minute beat-grid limit.',
  );
  assert.equal(
    songStatusText({ state: 'not-found', name: 'x.wav', reason: '' }),
    "Your song is playing. StageForge couldn't find clear parts in it.",
  );
});

test('withSectionRole relabels roles without changing timing and AudioEngine guards replace/reset', async () => {
  const { withSectionRole } = await vite.ssrLoadModule('/src/audio/songSections.ts');
  const { AudioEngine } = await vite.ssrLoadModule('/src/audio/AudioEngine.ts');
  const hopMs = 50;
  const barMs = 2000;
  const durationMs = 64 * barMs;
  const env = new Float32Array(durationMs / hopMs);
  for (let w = 0; w < env.length; w++) {
    const bar = Math.floor((w * hopMs) / barMs);
    env[w] = (bar >= 16 && bar <= 31) || (bar >= 48 && bar <= 63) ? 0.9 : 0.15;
  }
  const map = detectSongSections(env, hopMs, { bpm: 120, offsetMs: 0, source: 'offline' }, durationMs, 'mood-test.wav');
  assert.ok(map);

  const edited = withSectionRole(map, 1, 'drop');
  assert.ok(edited);
  assert.equal(edited.sections[1].role, 'drop');
  assert.equal(edited.bpm, map.bpm);
  assert.equal(edited.timeline.totalSteps, map.timeline.totalSteps);
  const dropLabels = edited.sections.filter((s) => s.role === 'drop').map((s) => s.label);
  assert.equal(dropLabels[0], 'Drop');
  if (dropLabels.length > 1) assert.equal(dropLabels[1], 'Drop 2');

  assert.equal(withSectionRole(map, 99, 'drop'), null);

  const ae = new AudioEngine();
  assert.equal(ae.replaceSongMap(map), false);
  assert.equal(ae.resetSongMap(), false);
  assert.equal(ae.originalPartRole(0), undefined);

  // Stub an active file so attachSongMap/replaceSongMap/originalPartRole can run.
  ae.source = 'file';
  ae.activeFile = { name: 'mood-test.wav' };
  assert.equal(ae.attachSongMap(map), true);
  const twoChanged = withSectionRole(withSectionRole(map, 0, 'drop'), 1, 'breakdown');
  assert.ok(twoChanged);
  assert.equal(ae.replaceSongMap(twoChanged), true);
  assert.equal(ae.originalPartRole(0), map.sections[0].role);
  const onlyFirstReset = withSectionRole(ae.getSongMap(), 0, ae.originalPartRole(0));
  assert.equal(onlyFirstReset.sections[0].role, map.sections[0].role);
  assert.equal(onlyFirstReset.sections[1].role, 'breakdown');

  // When current map has different section lengths (e.g., cue list), lookup uses startStep position.
  const firstTwoBars = map.sections[0].bars + map.sections[1].bars;
  const shiftedSections = [
    { role: 'groove', label: 'Groove', bars: Math.max(1, map.sections[0].bars - 2) },
    { role: 'drop', label: 'Drop', bars: firstTwoBars - Math.max(1, map.sections[0].bars - 2) },
    ...map.sections.slice(2).map((s) => ({ role: s.role, label: s.label, bars: s.bars })),
  ];
  const shifted = parseDemoTrackMap({
    ...reserializeTrackMap(map),
    sections: shiftedSections,
  });
  assert.equal(ae.replaceSongMap(shifted), true);
  assert.equal(ae.originalPartRole(1), map.sections[0].role);
});
