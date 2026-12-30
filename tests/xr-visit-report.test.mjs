// Sprint 110: the report after a headset visit, and the settings a tester can add to the address.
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
const { buildReportText, createVisitRecorder, describeHeadset, reportSummary } = await server.ssrLoadModule('/src/xr/xrVisitReport.ts');
const { parseXrLinkSettings, requestXrFrameRate } = await server.ssrLoadModule('/src/xr/xrLinkSettings.ts');
const { xrShowPicture } = await server.ssrLoadModule('/src/xr/audienceExperience.ts');
const { XR_BUDGET_FALLBACK_ORDER } = await server.ssrLoadModule('/src/engine/concertOpticsDirector.ts');

const QUEST = 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/41.0.0.0 Chrome/144.0.0.0 VR Safari/537.36';
const pacing = (frames, late, over = {}) => ({
  targetHz: 72, frames, late, lateByWork: 0, worstMs: 20, workMs: 6.14, scale: 0.85, lowestScale: 0.7, liveScale: 'on', foveation: 0.65, ...over,
});
const diagnostics = (pace, maxEyeCalls = 138, maxEyeTriangles = 298_000) => ({ active: true, budgetPeak: { maxEyeCalls, maxEyeTriangles }, pacing: pace });

function visit(samples, link = '') {
  const recorder = createVisitRecorder(QUEST, link);
  samples.forEach(([pace, step, place, section, draw = [], sound = 'on'], i) =>
    recorder.sample(diagnostics(pace, ...draw), step, place, section, sound, 1000 + i * 250));
  return recorder.finish(1000 + 252_000);
}

test('a smooth visit gives the full report', () => {
  const data = visit([
    [pacing(100, 2), 0, 'Act 1', 'Intro'],
    [pacing(300, 8), 0, 'Act 2', 'Verse'],
    [pacing(1000, 20, { worstMs: 48 }), 0, 'Act 4', 'Chorus'],
  ]);
  assert.deepEqual(reportSummary(data), ['How long: 2 s in headset', 'How smooth: Smooth, 98% of frames on time', 'How sharp: 85% of full size']);
  assert.equal(buildReportText(data), [
    'StageForge headset report',
    'Build: dev',
    'Headset: Quest 3 or 3S, browser 41',
    'Visit: 2 s in headset (4 min 12 s total), Act 1, Act 2, Act 4',
    'Speed: 72 pictures a second asked, 98% on time, longest wait 48 ms',
    "Page's own work: 6.1 of 13.9 ms a frame, 0% of late frames came during heavy page work",
    'Sharpness: 85% now, 70% lowest, changes by itself: yes',
    'Edge softening: 65%',
    'Drawing, most per eye: 138 draws of 165, 298,000 triangles of 420,000',
    'Looks held back to keep up: none',
    'Hardest moment: Act 2, Verse, 97% on time',
    'Sound: on',
    'Link settings: none',
  ].join('\n'));
});

test('a choppy visit says so, and reports work association, looks switched off and the hardest section', () => {
  const text = buildReportText(visit([
    [pacing(200, 4), 0, 'Act 5', 'Warm Up'],
    [pacing(700, 330, { lateByWork: 165, liveScale: 'unsupported' }), 4, 'Act 5', 'Movement Peak', [165, 420_000], 'muted'],
  ], 'vrhz 90'));
  assert.match(text, /52% on time/);
  assert.match(text, /50% of late frames came during heavy page work/);
  assert.match(text, /changes by itself: no, this browser ignores it/);
  assert.match(text, /Looks held back to keep up: wristbands, phone lights, mirror ball\n/);
  assert.match(text, /Hardest moment: Act 5, Movement Peak, 34% on time/);
  assert.match(text, /Sound: muted\nLink settings: vrhz 90$/);
  assert.equal(XR_BUDGET_FALLBACK_ORDER.length, 7, 'the report names every step of the ladder');
});

test("a visitor's own stage is only called that", () => {
  const text = buildReportText(visit([[pacing(100, 2), 0, 'own stage', ''], [pacing(300, 90), 0, 'own stage', '']]));
  assert.match(text, /\nVisit: 1 s in headset \(4 min 12 s total\), own stage\n/);
  assert.match(text, /\nHardest moment: own stage, 70% on time\n/);
});

test('nothing is reported before the headset shows a frame, and samples come at most five times a second', () => {
  const recorder = createVisitRecorder(QUEST);
  recorder.sample(diagnostics(null), 0, 'Act 1', 'Intro', 'on', 1000);
  recorder.sample({ ...diagnostics(pacing(5, 0)), active: false }, 0, 'Act 1', 'Intro', 'on', 2000);
  assert.equal(recorder.finish(9000), null);
  recorder.sample(diagnostics(pacing(100, 0)), 0, 'Act 1', 'Intro', 'on', 3000);
  recorder.sample(diagnostics(pacing(200, 50)), 0, 'Act 1', 'Intro', 'on', 3050);
  assert.equal(recorder.finish(9000).pacing.frames, 100);
});

test('the headset line holds the model and browser version, nothing else from the browser', () => {
  assert.equal(describeHeadset(QUEST), 'Quest 3 or 3S, browser 41');
  assert.equal(describeHeadset('Mozilla/5.0 (Linux; Quest 2) OculusBrowser/30.0.0 Chrome/110'), 'Quest 2, browser 30');
  assert.equal(describeHeadset('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36'), 'Chrome 131');
  assert.equal(describeHeadset('Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.51'), 'Edge 131');
  assert.equal(describeHeadset('something else'), 'unknown browser');
});

test('link settings are read from the address, and anything odd is ignored', () => {
  const none = { pictureScale: undefined, frameRate: undefined, renderTier: undefined, label: '' };
  for (const search of ['', '?probe&concert=detroit&act=3', '?vrscale=0.49&vrhz=60&vrlook=medium', '?vrscale=1.01', '?vrscale=0.7x&vrhz=1e2', '?vrscale=', '?vrscale=.']) {
    assert.deepEqual(parseXrLinkSettings(search), none, search);
  }
  assert.deepEqual(parseXrLinkSettings('?vrscale=0.65&vrhz=90&vrlook=LIGHT'), {
    pictureScale: 0.65, frameRate: 90, renderTier: 'low', label: 'vrscale 0.65, vrhz 90, vrlook light',
  });
  assert.equal(parseXrLinkSettings('?vrscale=1').pictureScale, 1);
  assert.equal(parseXrLinkSettings('?vrlook=full').renderTier, 'high');
});

test('a size from the address is used as it is and never changes', () => {
  assert.deepEqual(xrShowPicture('standalone-low', true, 0.65), { framebufferScale: 0.65, foveation: 0.65, start: 0.65, top: 0.65, adapts: 'nothing' });
});

test('a frame rate is only asked for when the headset lists it, and synchronous errors are ignored', () => {
  const asked = [];
  const updateTargetFrameRate = async hz => { asked.push(hz); throw new Error('refused'); };
  requestXrFrameRate({ supportedFrameRates: [72, 90], updateTargetFrameRate }, 90);
  requestXrFrameRate({ supportedFrameRates: [72, 90], updateTargetFrameRate }, 120);
  requestXrFrameRate({ updateTargetFrameRate }, 90);
  requestXrFrameRate({ supportedFrameRates: [90] }, 90);
  assert.doesNotThrow(() => requestXrFrameRate({
    supportedFrameRates: [90],
    updateTargetFrameRate: () => { throw new Error('InvalidStateError'); },
  }, 90));
  assert.deepEqual(asked, [90]);
});

test('Sprint 188: build stamp, silent audio source, non-negative counter reset, and strict metadata allowlists', () => {
  const recorder = createVisitRecorder(QUEST, '', '4724da8');
  recorder.sample(diagnostics(pacing(100, 10)), 0, 'own stage', 'Liquid Sky', 'on', 1000, {
    audioSource: 'silent',
    inputTier: 'tracked-pointer',
    seatId: 'foh',
  });
  // Simulated counter reset (frames dropped from 100 -> 40, late from 10 -> 4)
  recorder.sample(diagnostics(pacing(40, 4)), 0, 'own stage', 'Liquid Sky', 'on', 1400, {
    audioSource: 'evil-source',
    inputTier: 'my-secret-controller',
    seatId: 'secret-seat-name',
  });
  const data = recorder.finish(2400);
  assert.ok(data);
  assert.equal(data.build, '4724da8');
  assert.equal(data.audioSource, 'silent');
  assert.equal(data.sound, 'silent');
  assert.deepEqual(data.inputTiers, ['tracked-pointer']);
  assert.deepEqual(data.seats, ['foh']);
  assert.ok(data.sections[0].frames >= 0);
  assert.ok(data.sections[0].late >= 0);
  assert.equal(data.sections[0].frames, 140);
  assert.equal(data.sections[0].late, 14);
  assert.equal(data.pacing.frames, 140, 'visit-wide frames must stay consistent with section sum after reset');
  assert.equal(data.pacing.late, 14, 'visit-wide late must stay consistent with section sum after reset');
  const text = buildReportText(data);
  assert.match(text, /\nBuild: 4724da8\n/);
  assert.match(text, /\nSound: silent\n/);
  assert.match(text, /\nInput: tracked-pointer\n/);
  assert.match(text, /\nSeats: foh\n/);
  assert.ok(!text.includes('evil-source'));
  assert.ok(!text.includes('my-secret-controller'));
  assert.ok(!text.includes('secret-seat-name'));

  // A final zero-frame reset must not discard the earlier visit
  const r2 = createVisitRecorder('OculusBrowser/41.0.0.0', { scale: null, hz: null, look: null }, '4724da8');
  r2.sample(diagnostics(pacing(100, 10)), 0, 'Signal Tower', 'Opening', 'on', 1000);
  r2.sample(diagnostics(pacing(0, 0)), 0, 'Signal Tower', 'Finale', 'on', 2000);
  const d2 = r2.finish(3000);
  assert.ok(d2);
  assert.equal(d2.pacing.frames, 100);
  assert.equal(d2.pacing.late, 10);
});

test('Sprint 191: audio source history, sticky needed-tap, active headset time, and zero-frame null finish', () => {
  // Zero-frame recorder returns null
  const empty = createVisitRecorder(QUEST, '', '4bdcfd7');
  assert.equal(empty.finish(5000), null);
  empty.sample(diagnostics(pacing(0, 0)), 0, 'Signal Tower', 'Opening', 'on', 1000);
  assert.equal(empty.finish(5000), null);

  // Audio switches file -> silent after an initial "needs a tap" (real app sends sound:'silent' when source==='silent')
  const r = createVisitRecorder(QUEST, '', '4bdcfd7');
  r.sample(diagnostics(pacing(20, 0)), 0, 'Signal Tower', 'Opening', 'needs a tap', 1000, { audioSource: 'file' });
  r.sample(diagnostics(pacing(40, 0)), 0, 'Signal Tower', 'Opening', 'on', 1250, { audioSource: 'file' });
  r.sample(diagnostics(pacing(60, 0)), 0, 'Signal Tower', 'Drop', 'silent', 11_500, { audioSource: 'silent' });
  r.sample(diagnostics(pacing(80, 0)), 0, 'Signal Tower', 'Drop', 'silent', 11_750, { audioSource: 'bad-source' });
  const data = r.finish(12_000);
  assert.ok(data);
  assert.deepEqual(data.audioSources, ['file', 'silent']);
  assert.equal(data.sound, 'silent', 'ending on real silent sample reports silent');
  assert.equal(data.neededTap, true);
  assert.equal(data.durationMs, 11_000);
  assert.equal(data.activeDurationMs, 1750);
  const text = buildReportText(data);
  assert.match(text, /\nVisit: 2 s in headset \(11 s total\), Signal Tower\n/);
  assert.match(text, /\nSound: silent \(file, then silent\), needed a tap\n/);
  assert.equal(reportSummary(data)[0], 'How long: 2 s in headset');

  // Transition returning to an earlier source records the actual sequence (file -> silent -> file)
  const seq = createVisitRecorder(QUEST, '', '4bdcfd7');
  seq.sample(diagnostics(pacing(20, 0)), 0, 'Signal Tower', 'Opening', 'on', 1000, { audioSource: 'file' });
  seq.sample(diagnostics(pacing(40, 0)), 0, 'Signal Tower', 'Drop', 'silent', 1250, { audioSource: 'silent' });
  seq.sample(diagnostics(pacing(60, 0)), 0, 'Signal Tower', 'Outro', 'on', 1500, { audioSource: 'file' });
  assert.match(buildReportText(seq.finish(1750)), /\nSound: on \(file, then silent, then file\)\n/);

  // Normal short visit without headset-off gap keeps simple Visit: duration line
  const short = createVisitRecorder(QUEST, '', '4bdcfd7');
  short.sample(diagnostics(pacing(20, 0)), 0, 'Signal Tower', 'Opening', 'on', 1000, { audioSource: 'synth' });
  short.sample(diagnostics(pacing(40, 0)), 0, 'Signal Tower', 'Opening', 'on', 1500, { audioSource: 'synth' });
  const shortText = buildReportText(short.finish(1750));
  assert.match(shortText, /\nVisit: 1 s, Signal Tower\n/);
  assert.match(shortText, /\nSound: on \(synth\)\n/);
});

test('Sprint 197: buildReportText accepts -dirty builds and sanitizes untrusted direct inputs without breaking valid reports', () => {
  const dirty = createVisitRecorder(QUEST, '', '15b397a-dirty');
  dirty.sample(diagnostics(pacing(100, 5)), 0, 'Signal Tower', 'Opening', 'on', 1000, { audioSource: 'file' });
  const dirtyData = dirty.finish(2000);
  assert.equal(dirtyData.build, '15b397a-dirty');
  assert.match(buildReportText(dirtyData), /\nBuild: 15b397a-dirty\n/);

  // Model-less Quest header remains accepted
  const modelLess = buildReportText({ ...dirtyData, headset: 'Quest, browser 41' });
  assert.match(modelLess, /\nHeadset: Quest, browser 41\n/);

  // Hostile direct caller input cannot forge lines, leak names, or hit prototype keys
  const hostileText = buildReportText({
    build: '15b397a\nInjected: yes',
    headset: 'Secret Laptop Name\nBuild: evil',
    linkSettings: 'vrscale 0.65, evil token, vrhz 90, vrlook light',
    durationMs: 2000,
    places: ['Signal Tower\r\nFake: 1\u202e\u2028X'],
    pacing: { ...pacing(100, 50), liveScale: 'constructor' },
    peakCalls: 120,
    peakTriangles: 200_000,
    fallbackStep: 0,
    sound: 'secret-sound\nInjected: 2',
    audioSources: ['file', 'evil', 'silent', 'file'],
    inputTiers: ['tracked-pointer', 'secret-device', 'tracked-pointer'],
    seats: ['foh', 'client-vip-box'],
    sections: [{ place: 'Act 1\nSpoof: 1', label: 'Intro\u2066\u0085End', frames: 100, late: 50 }],
  });
  assert.match(hostileText, /\nBuild: dev\n/);
  assert.match(hostileText, /\nHeadset: unknown browser\n/);
  assert.match(hostileText, /\nVisit: 2 s, Signal TowerFake: 1X\n/);
  assert.match(hostileText, /changes by itself: no\n/);
  assert.match(hostileText, /\nHardest moment: Act 1Spoof: 1, IntroEnd, 50% on time\n/);
  assert.match(hostileText, /\nSound: unknown \(file, then silent, then file\)\n/);
  assert.match(hostileText, /\nInput: tracked-pointer\n/);
  assert.match(hostileText, /\nSeats: foh\n/);
  assert.match(hostileText, /\nLink settings: vrscale 0\.65, vrhz 90, vrlook light$/);
  for (const bad of ['Injected:', 'Secret Laptop', 'evil token', 'secret-sound', 'secret-device', 'client-vip-box', 'function Object', '\u202e', '\u2028', '\u2066', '\u0085']) {
    assert.ok(!hostileText.includes(bad), `unexpected token leaked: ${bad}`);
  }

  // Long vrscale decimals round-trip from parseXrLinkSettings verbatim
  const longLink = parseXrLinkSettings('?vrscale=0.6666667&vrhz=90&vrlook=light').label;
  assert.match(buildReportText({ ...dirtyData, linkSettings: longLink }), /\nLink settings: vrscale 0\.6666667, vrhz 90, vrlook light$/);

  // Continuous 84-section concert reports worst drop in Act 7 (beyond 64-section cap)
  const manySections = Array.from({ length: 84 }, (_, idx) => ({
    place: `Act ${Math.floor(idx / 12) + 1}`,
    label: `Part ${idx + 1}`,
    frames: 100,
    late: idx === 83 ? 60 : 5,
  }));
  const lateDropText = buildReportText({ ...dirtyData, sections: manySections });
  assert.match(lateDropText, /\nHardest moment: Act 7, Part 84, 40% on time\n/);

  // Non-array sections and zero-width / bidi mark characters are sanitized safely
  const zwText = buildReportText({
    ...dirtyData,
    places: ['Signal\u200bTower\u061c\ufeff'],
    sections: null,
  });
  assert.match(zwText, /\nVisit: 1 s, SignalTower\n/);
  assert.match(zwText, /\nHardest moment: none\n/);
});

test('a decrease in any XR counter starts a new epoch for all three counters', () => {
  const cases = [
    { next: [40, 11, 9], total: [140, 21, 19], section: [40, 11] },
    { next: [40, 10, 10], total: [140, 20, 20], section: [40, 10] },
    { next: [120, 11, 9], total: [220, 21, 19], section: [120, 11] },
    { previousWork: 8, next: [120, 9, 8], total: [220, 19, 16], section: [120, 9] },
    { next: [120, 11, 10], total: [120, 11, 10], section: [20, 1] },
    { next: [0, 0, 0], total: [100, 10, 10], section: [0, 0] },
  ];
  for (const { previousWork = 10, next: [frames, late, lateByWork], total, section } of cases) {
    const data = visit([
      [pacing(100, 10, { lateByWork: previousWork }), 0, 'Club', 'First'],
      [pacing(frames, late, { lateByWork }), 0, 'Club', 'Second'],
    ]);
    assert.deepEqual([data.pacing.frames, data.pacing.late, data.pacing.lateByWork], total);
    assert.deepEqual([data.sections[1].frames, data.sections[1].late], section);
    if (frames === 40 && late === 11) {
      assert.match(buildReportText(data), /85% on time/);
      assert.match(buildReportText(data), /90% of late frames came during heavy page work/);
    }
  }
});

test('the Sound line keeps the latest six distinct allowed changes and marks overflow', () => {
  const alternating = createVisitRecorder(QUEST);
  const sampleTransition = i => alternating.sample(
    diagnostics(pacing(100 * (i + 1), 0)), 0, 'Club', 'First', 'on',
    1000 + i * 250, { audioSource: i % 2 ? 'synth' : 'file' },
  );
  for (let i = 0; i < 6; i++) sampleTransition(i);
  const full = alternating.finish(2300);
  assert.deepEqual(full.audioSources, ['file', 'synth', 'file', 'synth', 'file', 'synth']);
  assert.equal(full.audioHistoryTruncated, undefined);
  assert.doesNotMatch(buildReportText(full), /earlier changes omitted/);

  sampleTransition(6);
  const audio = alternating.finish(3000);
  assert.equal(audio.audioSource, 'file');
  assert.deepEqual(audio.audioSources, ['synth', 'file', 'synth', 'file', 'synth', 'file']);
  assert.equal(audio.audioHistoryTruncated, true);

  const recorder = createVisitRecorder(QUEST);
  const samples = ['file', 'file', 'private-track', 'synth', 'file', 'synth', 'file', 'synth', 'silent'];
  samples.forEach((audioSource, i) => recorder.sample(
    diagnostics(pacing(100 * (i + 1), 0)), 0, 'Club', 'First',
    audioSource === 'silent' ? 'silent' : 'on', 1000 + i * 250, { audioSource },
  ));
  const recorded = recorder.finish(4000);
  const latest = ['synth', 'file', 'synth', 'file', 'synth', 'silent'];
  assert.deepEqual(recorded.audioSources, latest);
  assert.equal(recorded.audioSource, 'silent');
  assert.equal(recorded.audioHistoryTruncated, true);
  const sound = /\nSound: silent \(synth, then file, then synth, then file, then synth, then silent\), earlier changes omitted\n/;
  assert.match(buildReportText(recorded), sound);
  assert.match(buildReportText({ ...recorded, audioSources: samples, audioHistoryTruncated: undefined }), sound);

  const noOverflow = { ...recorded, audioSources: ['private-track', ...latest, 'silent'], audioHistoryTruncated: undefined };
  assert.doesNotMatch(buildReportText(noOverflow), /private-track|earlier changes omitted/);
});
