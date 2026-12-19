import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import {
  CROWD_BANDS,
  CROWD_DANCE_MODES,
  CROWD_RHYTHMS,
  CROWD_WAVE_RATE_FREQ,
  DANCE,
  CrowdDanceTransport,
  crowdDancer,
  demoDanceEnergy,
  evaluateCrowdDance,
  nextCrowdDanceMode,
  packCrowdDancerCode,
  resolveAutoCrowdPattern,
} from '../src/data/crowdDance.ts';
import { parseRenderSettings } from '../src/engine/renderSettings.ts';
import { getDemoPosition } from '../src/data/demoShow.ts';
import * as THREE from 'three';

const compiler = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());
const { parseDemoTrackMap } = await compiler.ssrLoadModule('/src/data/demoTrack.ts');
const { AudioEngine } = await compiler.ssrLoadModule('/src/audio/AudioEngine.ts');
const { CrowdDanceUniforms } = await compiler.ssrLoadModule('/src/engine/crowdDanceShader.ts');
const { CrowdLightingController } = await compiler.ssrLoadModule('/src/engine/crowdLighting.ts');

const map = parseDemoTrackMap(JSON.parse(readFileSync(new URL('../public/demo/track.json', import.meta.url))));
const frame = { barBeat: 0, beatsPerMs: map.bpm / 60000, energy: 0.56, strength: 1, idleCycle: 0, musicMix: 1 };
const people = Array.from({ length: 50 }, (_, i) => crowdDancer(`spectator-${i}`, 10, 5, false));
const meanHop = (crowd, input) => crowd.reduce((sum, person) => sum + evaluateCrowdDance(person, input).hop, 0) / crowd.length;

test('verse bounces peak within one 60 fps frame of each beat and settle between beats', () => {
  const frameBeat = frame.beatsPerMs * 1000 / 60;
  for (let beat = 0; beat < 4; beat++) {
    const samples = Array.from({ length: 13 }, (_, index) => ({
      offset: (index - 6) * frameBeat,
      hop: meanHop(people, { ...frame, barBeat: beat + (index - 6) * frameBeat }),
    }));
    const peak = samples.reduce((best, item) => item.hop > best.hop ? item : best);
    assert.ok(Math.abs(peak.offset) <= frameBeat);
    assert.ok(meanHop(people, { ...frame, barBeat: beat + 0.5 }) < peak.hop * 0.05);
  }
  for (const person of people) {
    const apex = person.offsetMs * frame.beatsPerMs;
    const at = beat => evaluateCrowdDance(person, { ...frame, barBeat: beat }).hop;
    assert.ok(at(apex) > at(apex - frameBeat) && at(apex) > at(apex + frameBeat));
  }
  assert.ok(meanHop(people, { ...frame, energy: 0.94 }) > 2 * meanHop(people, { ...frame, energy: 0.94, barBeat: 1 }));
});

test('demo energies blend across section boundaries and jump on the first drop downbeat', () => {
  const targets = { intro: 0.10, build: 0.24, groove: 0.56, drop: 0.94, breakdown: 0.13, rebuild: 0.39, finale: 1, outro: 0.18 };
  const energy = step => demoDanceEnergy(getDemoPosition(step, map.timeline), map.timeline);
  for (const section of map.timeline.sections) {
    const { startStep, role, index } = section;
    const target = targets[role];
    const previous = targets[map.timeline.sections[index - 1]?.role] ?? target;
    assert.ok(Math.abs(energy(startStep) - energy(startStep - 0.001)) < 1e-7);
    assert.ok(Math.abs(energy(startStep + 16) - target) < 1e-12);
    if (role === 'drop' || role === 'finale') {
      assert.equal(energy(startStep), target);
      assert.ok(meanHop(people, { ...frame, energy: energy(startStep) }) > 0.17);
      const midpoint = energy(startStep - 8);
      assert.ok(Math.abs(midpoint - (previous + target) / 2) < 1e-12);
    } else {
      assert.ok(Math.abs(energy(startStep + 8) - (previous + target) / 2) < 1e-12);
    }
  }
});

test('transport preserves pose at a seek and fades across pause, resume and a new source', () => {
  const transport = new CrowdDanceTransport();
  transport.frame.pattern.mode = 'sync';
  transport.frame.pattern.activePattern = 'sync';
  transport.frame.pattern.organicWeight = 0;
  const pose = () => evaluateCrowdDance(people[2], transport.frame);
  transport.frame.strength = 1;
  const playingDrop = { beat: 0, bpm: 120, sectionEnergy: 0.94, revision: 1 };
  transport.update(playingDrop, 0, 0);
  transport.update({ ...playingDrop, beat: 4 }, 0, 2);
  const jump = pose();
  assert.ok(jump.hop > 0.1);
  transport.update(undefined, 0, 0);
  assert.deepEqual(pose(), jump);
  transport.update(undefined, 0, 0.01);
  assert.ok(Math.abs(pose().hop - jump.hop) < 0.02);
  transport.update(undefined, 0, 2);
  assert.equal(transport.frame.musicMix, 0);
  assert.equal(pose().hop, 0);

  const idle = pose();
  const build = { beat: 1, bpm: 120, sectionEnergy: 0.24, revision: 2 };
  transport.update(build, 0, 0);
  assert.deepEqual(pose(), idle);
  assert.equal(transport.frame.energy, 0);
  transport.update({ ...build, beat: 5 }, 0, 2);
  const beforeSeek = pose();
  const drop = { beat: 24, bpm: 120, sectionEnergy: 0.94, revision: 3 };
  transport.update(drop, 0, 0);
  assert.deepEqual(pose(), beforeSeek);
  transport.update({ ...drop, beat: 28 }, 0, 2);
  assert.ok(Math.abs(pose().hop - jump.hop) < 1e-12);

  transport.update({ beat: 1.5, bpm: 120, revision: 4 }, 0.2, 0);
  assert.deepEqual(pose(), jump);
  transport.update({ beat: 5.5, bpm: 120, revision: 4 }, 0.2, 2);
  assert.ok(transport.frame.energy < 0.25);
  assert.equal(transport.frame.barBeat, 1.5);
});

test('stable styles, human timing, front-row emphasis, seated movement and idle sway', () => {
  assert.equal(new Set(people.map(person => person.style)).size, 4);
  const front = crowdDancer('spectator-2', 6, 5, false);
  const back = crowdDancer('spectator-2', 25, 5, false);
  const seat = crowdDancer('spectator-2', 6, 5, true);
  assert.deepEqual(front, crowdDancer('spectator-2', 6, 5, false));
  assert.equal(front.style, seat.style);
  assert.equal(front.offsetMs, seat.offsetMs);
  assert.ok(people.every(person => Math.abs(person.offsetMs) <= DANCE.offsetMs));
  assert.ok(meanHop([front], frame) > meanHop([back], frame));
  for (let beat = 0; beat < 4; beat += 0.125) {
    assert.equal(evaluateCrowdDance(seat, { ...frame, energy: 1, barBeat: beat }).hop, 0);
  }
  const seatedMotion = evaluateCrowdDance(seat, frame);
  assert.ok(Math.abs(seatedMotion.nod) > 0.002 && Math.abs(seatedMotion.nod) < Math.abs(evaluateCrowdDance(front, frame).nod));
  const idle = { ...frame, beatsPerMs: 0, musicMix: 0 };
  const idleStart = evaluateCrowdDance(front, idle);
  assert.equal(idleStart.hop, 0);
  assert.notEqual(evaluateCrowdDance(front, { ...idle, idleCycle: 0.4 }).sway, idleStart.sway);
  assert.ok(Object.values(evaluateCrowdDance(front, { ...frame, strength: 0 })).every(value => value === 0));
});

test('crowd clock uses the bundled downbeat, analyzed file grid and live audio tempo', () => {
  const audio = new AudioEngine();
  audio.analyser = { getByteFrequencyData() {} };
  audio.source = 'file';
  audio.playing = true;
  audio.activeFile = { demoTrack: map, element: { currentTime: 0.096 + 8 * 60 / 122 } };
  audio.setBeatGrid({ bpm: 100, offsetMs: 0, source: 'manual' });
  let clock = audio.getMetrics(1 / 60).musicClock;
  assert.ok(Math.abs(clock.beat - 8) < 1e-10);
  assert.equal(clock.bpm, 122);
  assert.equal(clock.sectionEnergy, 0.10);

  audio.activeFile.demoTrack = undefined;
  audio.activeFile.element.currentTime = 1.3;
  audio.setBeatGrid({ bpm: 100, offsetMs: 100, source: 'offline' });
  assert.equal(audio.getMetrics(1 / 60).musicClock.beat, 2);
  assert.equal(audio.getMetrics(1 / 60).musicClock.bpm, 100);

  audio.source = 'mic';
  audio.ctx = { currentTime: 15 };
  audio.liveTempoAnchorSec = 13;
  audio.setBpm(120);
  clock = audio.getMetrics(1 / 60).musicClock;
  audio.setBpm(90);
  assert.ok(Math.abs(audio.getMetrics(1 / 60).musicClock.beat - clock.beat) < 1e-10);
  audio.ctx.currentTime += 2;
  assert.ok(Math.abs(audio.getMetrics(1 / 60).musicClock.beat - clock.beat - 3) < 1e-10);
  audio.playing = false;
  assert.equal(audio.getMetrics(1 / 60).musicClock, undefined);
});

test('live audio corrects phase at new onsets after a tempo lock', () => {
  const audio = new AudioEngine();
  let onset = true;
  audio.analyser = { getByteFrequencyData(data) { data.fill(onset ? 220 : 0); } };
  audio.source = 'mic';
  audio.playing = true;
  audio.ctx = { currentTime: 10 };
  const sample = (time, hit = false) => {
    audio.ctx.currentTime = time;
    onset = hit;
    if (hit) {
      audio.ms.lastBeatTimeMs = -Infinity;
      audio.ms.bassHistory = Array(10).fill(0);
    }
    return audio.getMetrics(1 / 60).musicClock.beat;
  };
  assert.equal(sample(10, true), 0);
  const interval = 60 / 122;
  const lockTime = 10 + 8 * interval;
  assert.ok(sample(lockTime) > 8.35);
  audio.setBpm(122);
  const errors = Array.from({ length: 5 }, (_, i) => sample(lockTime + i * interval, true) - (8 + i));
  assert.ok(Math.abs(errors.at(-1)) < 0.01);
  assert.ok(Math.abs(errors.at(-1)) < Math.abs(errors[0]) / 10);
});

test('tempo changes preserve elapsed musical phase in gridless files', () => {
  const audio = new AudioEngine();
  audio.analyser = { getByteFrequencyData() {} };
  audio.source = 'file';
  audio.playing = true;
  audio.activeFile = { element: { currentTime: 120, duration: 1200 } };
  const before = audio.getMetrics(1 / 60).musicClock;
  audio.setBpm(129);
  const after = audio.getMetrics(1 / 60).musicClock;
  assert.ok(Math.abs(after.beat - before.beat) < 1e-10);
  audio.activeFile.element.currentTime += 60;
  assert.ok(Math.abs(audio.getMetrics(1 / 60).musicClock.beat - before.beat - 129) < 1e-10);
  audio.seekTrack(30);
  assert.notEqual(audio.getMetrics(1 / 60).musicClock.revision, before.revision);
});

test('dance updates normals and morphed positions and composes with crowd lighting', () => {
  const dance = new CrowdDanceUniforms();
  const material = new THREE.MeshStandardMaterial();
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, 1);
  const lighting = new CrowdLightingController('high');
  dance.bind(material);
  lighting.setEnabled(true);
  lighting.bindVenue({ crowdMesh: mesh, phonesMesh: null, transforms: [], seated: false, stageDepth: 11 });
  assert.notEqual(mesh.material, material);
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  mesh.material.onBeforeCompile(shader);
  assert.match(mesh.material.customProgramCacheKey(), /crowd-dance-v2\|crowd-show-v1-2/);
  assert.ok(shader.vertexShader.includes('objectNormal.y -= leanSlope * dot(dance.xy, objectNormal.xz)'));
  for (const snippet of ['vCrowdHeight =', 'transformed.xz +=']) {
    assert.ok(shader.vertexShader.indexOf(snippet) > shader.vertexShader.indexOf('#include <morphtarget_vertex>'));
    assert.ok(shader.vertexShader.indexOf(snippet) < shader.vertexShader.indexOf('#include <project_vertex>'));
  }
  dance.update(frame);
  assert.equal(shader.uniforms.uCrowdDance.value.z, frame.energy);
  assert.ok(shader.vertexShader.includes('crowdDancer.z > 0.0 && max(energy, effectiveJumpEnergy)'));
  assert.ok(shader.vertexShader.includes('max(0.0, transformed.y - dancePivot)'));
  dance.update({ ...frame, strength: 0 });
  assert.equal(shader.uniforms.uCrowdBlend.value.x, 0);
  assert.ok(shader.uniforms.uCrowdLightDir0);
  assert.ok(shader.uniforms.uCrowdPattern);
  assert.ok(shader.uniforms.uCrowdBands);
  lighting.dispose();
  mesh.dispose();
  mesh.geometry.dispose();
  material.dispose();
});

test('unique per-dancer rhythms (on-beat, double-beat, half-time), H/M/L band affinity, and bit packing', () => {
  const crowd = Array.from({ length: 120 }, (_, i) => crowdDancer(`vr-fan-${i}`, 8 + (i % 10), 5, false, (i % 12) - 6));
  // All 3 bands (L/M/H), all 3 rhythms (beat/double/half), and both sway signs appear across a realistic crowd.
  assert.equal(new Set(crowd.map(p => p.band)).size, CROWD_BANDS.length);
  assert.equal(new Set(crowd.map(p => p.rhythm)).size, CROWD_RHYTHMS.length);
  assert.equal(new Set(crowd.map(p => p.swaySign)).size, 2);

  // Exact bit-packing round-trip across all 72 (style x band x rhythm x swaySign) combinations.
  for (let style = 0; style < 4; style++) {
    for (const band of [0, 1, 2]) {
      for (const rhythm of [0, 1, 2]) {
        for (const swaySign of [1, -1]) {
          const code = packCrowdDancerCode({ style, band, rhythm, swaySign });
          assert.ok(code >= 0 && code <= 71 && Number.isInteger(code));
          const decSway = code >= 36 ? -1 : 1;
          const rem0 = code % 36;
          const decRhythm = Math.floor(rem0 / 12);
          const rem1 = rem0 % 12;
          const decBand = Math.floor(rem1 / 4);
          const decStyle = rem1 % 4;
          assert.deepEqual([decStyle, decBand, decRhythm, decSway], [style, band, rhythm, swaySign]);
        }
      }
    }
  }

  // Organic mode: double-beat dancers peak on half-beats (0.5), on-beat dancers settle near 0, half-time skips beat 1.
  const organicFrame = (barBeat, bands = { low: 0.6, mid: 0.6, high: 0.6 }) => ({
    barBeat,
    beatsPerMs: 0,
    energy: 0.56,
    idleCycle: 0,
    strength: 1,
    musicMix: 1,
    pattern: {
      mode: 'organic',
      activePattern: 'organic',
      waveRate: 'medium',
      organicWeight: 1,
      waveLrWeight: 0,
      rippleWeight: 0,
      spatialFreq: CROWD_WAVE_RATE_FREQ.medium,
      ...bands,
      stageFrontZ: 5,
    },
  });
  const basePerson = { style: 0, offsetMs: 0, drive: 1, variation: 0.2, band: 0, swaySign: 1, x: 0, z: 10 };
  const onBeat = { ...basePerson, rhythm: 0 };
  const doubleBeat = { ...basePerson, rhythm: 1 };
  const halfTime = { ...basePerson, rhythm: 2 };

  assert.ok(evaluateCrowdDance(doubleBeat, organicFrame(0.5)).hop > 0.07, 'double-beat dancer must peak on 0.5 half-beat');
  assert.equal(evaluateCrowdDance(onBeat, organicFrame(0.5)).hop, 0, 'on-beat dancer must rest on 0.5 half-beat');
  assert.equal(evaluateCrowdDance(halfTime, organicFrame(1.0)).hop, 0, 'half-time dancer must rest on odd beat 1');
  assert.ok(evaluateCrowdDance(halfTime, organicFrame(2.0)).hop > 0.08, 'half-time dancer must peak on beat 2');

  // H/M/L band separation: Low follows bass, Mid follows mid sway, High follows hi-hat/air nod.
  const lowPerson = { ...basePerson, band: 0, rhythm: 0 };
  const midPerson = { ...basePerson, band: 1, rhythm: 0, style: 1 };
  const highPerson = { ...basePerson, band: 2, rhythm: 0, style: 3 };
  const bassHeavy = organicFrame(0, { low: 0.95, mid: 0.2, high: 0.15 });
  const highHeavy = organicFrame(0, { low: 0.15, mid: 0.2, high: 0.95 });
  const midHeavy = organicFrame(0.25, { low: 0.15, mid: 0.95, high: 0.15 });
  assert.ok(evaluateCrowdDance(lowPerson, bassHeavy).hop > evaluateCrowdDance(highPerson, bassHeavy).hop * 1.4);
  assert.ok(evaluateCrowdDance(highPerson, highHeavy).nod > evaluateCrowdDance(lowPerson, highHeavy).nod * 2.0);
  assert.ok(Math.abs(evaluateCrowdDance(midPerson, midHeavy).sway) > Math.abs(evaluateCrowdDance(lowPerson, midHeavy).sway) * 2.0);
});

test('left-to-right offset wave and circular radial ripple produce ordered spatial phase delays with preset rates', () => {
  const mkDancer = (x, z) => ({ style: 0, offsetMs: 0, drive: 1, variation: 0.1, band: 0, rhythm: 0, swaySign: 1, x, z });
  const waveFrame = (barBeat, mode, waveRate = 'medium') => ({
    barBeat,
    beatsPerMs: 0,
    energy: 0.56,
    idleCycle: 0,
    strength: 1,
    musicMix: 1,
    pattern: {
      mode,
      activePattern: mode,
      waveRate,
      organicWeight: 0,
      waveLrWeight: mode === 'wave-lr' ? 1 : 0,
      rippleWeight: mode === 'ripple' ? 1 : 0,
      spatialFreq: CROWD_WAVE_RATE_FREQ[waveRate],
      low: 0.6,
      mid: 0.6,
      high: 0.6,
      stageFrontZ: 5,
    },
  });

  // Left-to-right wave: dancer at x = 0 peaks at beat 0; dancer at x = +4 peaks later at beat = 4 * freq!
  const freqMed = CROWD_WAVE_RATE_FREQ.medium;
  const left = mkDancer(-4, 12);
  const center = mkDancer(0, 12);
  const right = mkDancer(4, 12);
  // At beat = 4 * freqMed (0.44), right peaks while center is near trough!
  const rightAtDelay = evaluateCrowdDance(right, waveFrame(4 * freqMed, 'wave-lr', 'medium')).hop;
  const centerAtDelay = evaluateCrowdDance(center, waveFrame(4 * freqMed, 'wave-lr', 'medium')).hop;
  assert.ok(rightAtDelay > 0.10 && centerAtDelay < 0.01, 'L->R wave peaks sequentially from left to right');
  // Left peaked earlier at beat = -4 * freqMed -> beat = 4 - 4*freqMed.
  const leftAtLeftPeak = evaluateCrowdDance(left, waveFrame(4 - 4 * freqMed, 'wave-lr', 'medium')).hop;
  assert.ok(leftAtLeftPeak > 0.10);

  // Circular ripple: two points at equal radius from (0, 5) have identical phase; outer ring peaks later.
  const ringA = mkDancer(4, 8);   // hypot(4, 3) = 5 m
  const ringB = mkDancer(-3, 9);  // hypot(-3, 4) = 5 m
  const outer = mkDancer(0, 15);  // hypot(0, 10) = 10 m
  const innerPeakBeat = 5 * freqMed;
  assert.ok(
    Math.abs(evaluateCrowdDance(ringA, waveFrame(innerPeakBeat, 'ripple')).hop -
      evaluateCrowdDance(ringB, waveFrame(innerPeakBeat, 'ripple')).hop) < 1e-12,
    'circular ripple must give equal-radius dancers identical phase',
  );
  assert.ok(
    evaluateCrowdDance(ringA, waveFrame(innerPeakBeat, 'ripple')).hop > 0.10
    && evaluateCrowdDance(outer, waveFrame(innerPeakBeat, 'ripple')).hop < 0.01,
    'circular ripple radiates outward from inner rings to outer rings',
  );

  // Auto section choreography & mode cycle + RenderSettings validation.
  assert.equal(resolveAutoCrowdPattern('build'), 'wave-lr');
  assert.equal(resolveAutoCrowdPattern('breakdown'), 'ripple');
  assert.equal(resolveAutoCrowdPattern('drop'), 'organic');
  assert.equal(resolveAutoCrowdPattern(undefined, 0), 'organic');
  assert.equal(resolveAutoCrowdPattern(undefined, 32), 'wave-lr');
  assert.equal(resolveAutoCrowdPattern(undefined, 64), 'ripple');
  assert.equal(nextCrowdDanceMode('auto'), 'organic');
  assert.equal(nextCrowdDanceMode('sync'), CROWD_DANCE_MODES[0]);
  assert.equal(parseRenderSettings({ crowdDanceMode: 'ripple', crowdWaveRate: 'fast' }).crowdDanceMode, 'ripple');
  assert.equal(parseRenderSettings({ crowdDanceMode: 'ripple', crowdWaveRate: 'fast' }).crowdWaveRate, 'fast');
  assert.equal(parseRenderSettings({ crowdDanceMode: 'invalid', crowdWaveRate: 'warp' }).crowdDanceMode, 'auto');
  assert.equal(parseRenderSettings({ crowdDanceMode: 'invalid', crowdWaveRate: 'warp' }).crowdWaveRate, 'medium');
});

test('DL0b: organic mode staggers jump timing across FFT bands (low/mid/high) and human pockets instead of jumping in unison', () => {
  const dropOrganic = (barBeat, bands = { low: 0.85, mid: 0.85, high: 0.85 }) => ({
    barBeat,
    beatsPerMs: 122 / 60000,
    energy: 0.88,
    idleCycle: 0,
    strength: 1,
    musicMix: 1,
    pattern: {
      mode: 'organic',
      activePattern: 'organic',
      waveRate: 'medium',
      organicWeight: 1,
      waveLrWeight: 0,
      rippleWeight: 0,
      spatialFreq: CROWD_WAVE_RATE_FREQ.medium,
      ...bands,
      stageFrontZ: 5,
    },
  });

  const sampleApex = (dancer, bands) => {
    let bestBeat = 0;
    let bestHop = -1;
    for (let step = 0; step < 64; step++) {
      const b = step / 16;
      const h = evaluateCrowdDance(dancer, dropOrganic(b, bands)).hop;
      if (h > bestHop) { bestHop = h; bestBeat = b; }
    }
    return { bestBeat, bestHop };
  };

  const lowDancer = { style: 2, offsetMs: -15, drive: 1, variation: 0.2, band: 0, rhythm: 0, swaySign: 1, x: -3, z: 10 };
  const midDancer = { style: 2, offsetMs: 10, drive: 1, variation: 0.2, band: 1, rhythm: 0, swaySign: -1, x: 2, z: 11 };
  const highDancer = { style: 2, offsetMs: 20, drive: 1, variation: 0.2, band: 2, rhythm: 1, swaySign: 1, x: 4, z: 12 };

  const lowApex = sampleApex(lowDancer);
  const midApex = sampleApex(midDancer);
  const highApex = sampleApex(highDancer);
  assert.ok(lowApex.bestHop > 0.15 && midApex.bestHop > 0.15 && highApex.bestHop > 0.15);
  // Low, Mid, and High bands must NOT all peak on the same beat!
  assert.ok(Math.abs(lowApex.bestBeat - midApex.bestBeat) > 0.4, `low (${lowApex.bestBeat}) and mid (${midApex.bestBeat}) must jump at distinct times`);
  assert.ok(Math.abs(midApex.bestBeat - highApex.bestBeat) > 0.25, `mid (${midApex.bestBeat}) and high (${highApex.bestBeat}) must jump at distinct times`);

  // FFT-band jump triggering: when bass surges during a mid-energy groove, low-band dancers jump higher than high-band dancers.
  const grooveBassSurge = { low: 0.95, mid: 0.15, high: 0.15 };
  const grooveHighSurge = { low: 0.15, mid: 0.15, high: 0.95 };
  const lowUnderBass = sampleApex(lowDancer, grooveBassSurge).bestHop;
  const highUnderBass = sampleApex(highDancer, grooveBassSurge).bestHop;
  const highUnderHigh = sampleApex(highDancer, grooveHighSurge).bestHop;
  assert.ok(lowUnderBass > highUnderBass * 1.4, 'bass FFT surge must pop low-band jumpers significantly higher');
  assert.ok(highUnderHigh > highUnderBass * 1.4, 'high FFT surge must lift high-band jumpers');

  // QA M4 parity: low overall energy (0.16 == bounceStart) with a band spike (1.0) must jump on BOTH CPU and GPU!
  const lowEnergySpike = {
    ...dropOrganic(0, { low: 1.0, mid: 0.1, high: 0.1 }),
    energy: DANCE.bounceStart,
  };
  const spikeDancer = { style: 2, offsetMs: 0, drive: 1, variation: 0, band: 0, rhythm: 0, swaySign: 1, x: 0, z: 0 };
  let maxLowEnergyHop = 0;
  for (let step = 0; step < 64; step++) {
    const h = evaluateCrowdDance(spikeDancer, { ...lowEnergySpike, barBeat: step / 16 }).hop;
    if (h > maxLowEnergyHop) maxLowEnergyHop = h;
  }
  assert.ok(maxLowEnergyHop > 0.05, `CPU must jump on low energy (${DANCE.bounceStart}) + band spike 1.0, got ${maxLowEnergyHop}`);
  // Verify GPU shader uses max(energy, effectiveJumpEnergy) > bounceStart so CPU and GPU agree at low overall energy.
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
  const uniforms = new CrowdDanceUniforms();
  uniforms.bind(mat);
  const compiled = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
  mat.onBeforeCompile(compiled, {});
  assert.ok(
    compiled.vertexShader.includes('max(energy, effectiveJumpEnergy) >'),
    'GPU crowdDanceShader must gate on max(energy, effectiveJumpEnergy) > bounceStart to match CPU',
  );
  mat.dispose();
});
