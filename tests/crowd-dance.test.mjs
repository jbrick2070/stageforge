import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { DANCE, CrowdDanceTransport, crowdDancer, demoDanceEnergy, evaluateCrowdDance } from '../src/data/crowdDance.ts';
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
      audio.lastBeatTime = -Infinity;
      audio.bassHistory = Array(10).fill(0);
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
  assert.ok(shader.vertexShader.includes('crowdDancer.z > 0.0 && energy'));
  assert.ok(shader.vertexShader.includes('max(0.0, transformed.y - dancePivot)'));
  dance.update({ ...frame, strength: 0 });
  assert.equal(shader.uniforms.uCrowdBlend.value.x, 0);
  assert.ok(shader.uniforms.uCrowdLightDir0);
  lighting.dispose();
  mesh.dispose();
  mesh.geometry.dispose();
  material.dispose();
});
