import { playSynthDemo } from '../support/play-synth-demo.mjs';
import { openLegacyArena } from '../support/open-legacy-arena.mjs';
import { chromium, expect, test } from '@playwright/test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * Generate a 16-bit mono PCM WAV with periodic kick, midrange and hats pulses.
 * Scale the tone frequencies with the sample rate to reach the same FFT bands.
 */
function buildPulsedTestWav(durationSec = 4, periodSec = 0.5, onSec = 0.175, {
  sampleRate = 48000, hatsDelaysSec = [0], gain = 1,
} = {}) {
  const numSamples = Math.floor(durationSec * sampleRate);
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  // Dense combs (~100 Hz spacing) with deterministic spread phases so every FFT bin in the target range lights up cleanly.
  const kickComb = [75, 175, 275];
  const frequencyScale = sampleRate / 48000;
  const midComb = [];
  for (let f = 3100; f <= 4900; f += 100) midComb.push({ f, ph: (f * 0.017) % (Math.PI * 2) });
  const hiComb = [];
  for (let f = 8800; f <= 11200; f += 100) hiComb.push({ f, ph: (f * 0.023) % (Math.PI * 2) });
  const rampSec = 0.005;
  const pulseEnvelope = (phase) => {
    if (phase < 0 || phase >= onSec) return 0;
    const edge = Math.min(phase, onSec - phase);
    return edge < rampSec ? 0.5 - 0.5 * Math.cos(Math.PI * edge / rampSec) : 1;
  };

  for (let i = 0; i < numSamples; i++) {
    const trackTime = i / sampleRate;
    const phase = trackTime % periodSec;
    const period = Math.floor(trackTime / periodSec);
    const t = trackTime * frequencyScale;
    const env = pulseEnvelope(phase);
    const hatsDelaySec = hatsDelaysSec[period % hatsDelaysSec.length];
    const hatsEnv = Math.min(env, pulseEnvelope(phase - hatsDelaySec));
    let sample = 0;
    if (env > 0) {
      let kickAcc = 0;
      for (const f of kickComb) kickAcc += Math.sin(2 * Math.PI * f * t);
      let s = (0.45 / kickComb.length) * kickAcc;
      let midAcc = 0;
      for (const { f, ph } of midComb) midAcc += Math.sin(2 * Math.PI * f * t + ph);
      // Normalize combs by sqrt(N) to keep each bin's RMS energy strong.
      s += (0.28 / Math.sqrt(midComb.length)) * midAcc;
      sample = s * env;
    }
    if (hatsEnv > 0) {
      let hiAcc = 0;
      for (const { f, ph } of hiComb) hiAcc += Math.sin(2 * Math.PI * f * t + ph);
      sample += (0.28 / Math.sqrt(hiComb.length)) * hiAcc * hatsEnv;
    }
    const clamped = Math.max(-1, Math.min(1, sample * gain));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buf;
}

test('audio mappings drive wash dimmer, beam strobe, laser rotation and DMX in phase, recall in cues, and survive v8 save/reopen @safety', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'sf-audio-e2e-'));
  const wavPath = path.join(tmpDir, 'pulse.wav');
  const periodSec = 2;

  try {
    await page.goto('/?probe');
    // This round-trip targets the legacy v8 audio-map format, before authored walls.
    await openLegacyArena(page);
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.fixtureParams)).toBe('function');

    // Select Laser Tunnel cue so lasers are enabled (rotation 0.65) and wash/beam have headroom.
    await page.getByRole('button', { name: /Laser Tunnel/ }).first().click();

    // Configure the mappings before starting the track so the first hats edge is observable.
    const audioToggle = page.getByRole('button', { name: /^Audio \(/ });
    await audioToggle.click();

    // Drag across the 32-band FFT meter to select bands 8-14, then add presets and custom band mapping.
    const fftMeter = page.getByTestId('audio-fft-meter');
    const meterBox = await fftMeter.boundingBox();
    expect(meterBox).not.toBeNull();
    await page.mouse.move(meterBox.x + ((8 + 0.5) / 32) * meterBox.width, meterBox.y + meterBox.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(meterBox.x + ((14 + 0.5) / 32) * meterBox.width, meterBox.y + meterBox.height * 0.5);
    await page.mouse.up();

    // Add presets: Kick -> wash dimmer, Hats -> beam strobe, plus dragged Band 8-14 -> laser rotation.
    await page.getByRole('button', { name: /\+ Kick → wash dimmer/ }).click();
    await page.getByRole('button', { name: /\+ Hats → beam strobe/ }).click();
    await page.getByRole('button', { name: /Add band 8–14/ }).click();

    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.audioModulation().entries.length)).toBe(3);
    const initialFlashMs = await page.evaluate(() => window.stageforgeProbe.fixtureParams('beam').strobe.lastFlashMs);
    const sampleRate = await page.evaluate(async () => {
      const context = new AudioContext();
      const rate = context.sampleRate;
      await context.close();
      return rate;
    });
    // Keep headroom so clipping cannot trigger the hats gate during the wash rise.
    // Vary the delayed hats onset so it can land between beat-grid flashes.
    await writeFile(wavPath, buildPulsedTestWav(8, periodSec, 1, {
      sampleRate, hatsDelaysSec: [0.45, 0.56, 0.67, 0.78], gain: 0.5,
    }));
    await page.getByLabel('Load track for audio mappings').setInputFiles(wavPath);
    await expect(page.getByText('pulse', { exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.audioPlaybackTime())).toBeGreaterThan(0.05);
    expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);

    // Sample fixtureParams(), audioModulation(), dmxSnapshot() and audio playback clock across multiple pulse cycles.
    const samples = await page.evaluate(async period => {
      const probe = window.stageforgeProbe;
      const washUnit = probe.patchOccupancy('resolved').units.find(
        (unit) => unit.groupId === 'f-us-wash' && unit.universe === 1 && unit.effectiveStart === 433 && unit.placed,
      );
      if (!washUnit) throw new Error('Expected the Arena upstage wash at universe 1 channel 433');
      const out = [];
      const start = performance.now();
      while (performance.now() - start < period * 4000) {
        await new Promise((r) => requestAnimationFrame(r));
        const tAudio = probe.renderedPlaybackTime();
        if (tAudio === null) continue;
        const wash = window.stageforgeProbe.fixtureParams('wash');
        const beam = window.stageforgeProbe.fixtureParams('beam');
        const laser = window.stageforgeProbe.fixtureParams('laser');
        const dmx = window.stageforgeProbe.dmxSnapshot();
        const modSnap = window.stageforgeProbe.audioModulation();
        const washLevel = probe.beamLevels().find((level) => level.unitId === washUnit.unitId);
        out.push({
          tAudio,
          washDimmer: wash.dimmer,
          appliedWashDimmer: washLevel.appliedDimmer,
          beamDimmer: beam.dimmer,
          beamStrobeGate: beam.strobe.gateOn,
          beamLastFlashMs: beam.strobe.lastFlashMs,
          beamStrobeEnvelope: beam.strobe.envelope,
          beamStrobeLimited: beam.strobe.limited,
          beamStrobeMode: beam.strobe.mode,
          laserRotation: laser.rotation,
          // Arena rig front truss beams start at U1 ch 1 (strobe = offset 7 -> index 7),
          // upstage truss washes start at U1 ch 433 (dimmer = offset 2 -> index 434).
          dmxBeamStrobeByte: dmx.u1[7],
          dmxWashDimmerByte: dmx.u1[434],
          envelopes: modSnap.entries.map((e) => e.envelope),
        });
      }
      return out;
    }, periodSec);

    const washValues = samples.map((s) => s.washDimmer);
    const rotValues = samples.map((s) => s.laserRotation);
    const strobeOffs = samples.filter((s) => !s.beamStrobeGate).length;

    // All three mapped targets must react clearly to the pulses.
    expect(Math.max(...washValues) - Math.min(...washValues)).toBeGreaterThan(0.15);
    expect(Math.max(...rotValues) - Math.min(...rotValues)).toBeGreaterThan(0.1);
    const kickOnly = samples.filter(({ tAudio }) => {
      const phase = tAudio % periodSec;
      return phase >= 0.12 && phase <= 0.35;
    });
    expect(kickOnly.length).toBeGreaterThan(0);
    expect(Math.max(...kickOnly.map((s) => s.beamStrobeEnvelope))).toBeLessThan(0.2);
    // An admitted edge stays recorded even if its 50 ms pulse falls between samples.
    const peakHats = Math.max(...samples.map((s) => s.beamStrobeEnvelope));
    const limitedFrames = samples.filter((s) => s.beamStrobeLimited).length;
    expect(
      samples.some((s) => Number.isFinite(s.beamLastFlashMs) && s.beamLastFlashMs > initialFlashMs),
      `Expected an admitted hats edge (peak signal ${peakHats.toFixed(3)}, ${limitedFrames} limited frames)`,
    ).toBe(true);
    expect(strobeOffs).toBeGreaterThan(0);
    expect(samples.every((s) => s.beamStrobeMode === 'mapped' && s.dmxBeamStrobeByte === 0)).toBe(true);

    // Skip the envelope attack and decay when comparing the two plateaus.
    const onSamples = samples.filter((s) => {
      const p = s.tAudio % periodSec;
      return p >= 0.12 && p <= 0.9;
    });
    const offSamples = samples.filter((s) => {
      const p = s.tAudio % periodSec;
      return p >= 1.3 && p <= 1.95;
    });
    expect(onSamples.length).toBeGreaterThan(4);
    expect(offSamples.length).toBeGreaterThan(4);
    const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
    expect(mean(onSamples.map((s) => s.washDimmer))).toBeGreaterThan(mean(offSamples.map((s) => s.washDimmer)) + 0.06);
    expect(mean(onSamples.map((s) => s.laserRotation))).toBeGreaterThan(mean(offSamples.map((s) => s.laserRotation)) + 0.04);

    // The simulated DMX byte tracks the fixture level after the composed flash limiter.
    for (const s of samples.slice(4, Math.min(24, samples.length))) {
      const expectedByte = Math.round(s.appliedWashDimmer * 255);
      expect(Math.abs(s.dmxWashDimmerByte - expectedByte)).toBeLessThanOrEqual(1);
    }

    // Master Beat sync off restores static look.
    await page.getByTestId('audio-beat-sync-toggle').click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.audioModulation().active)).toBe(false);
    const staticParams = await page.evaluate(() => ({
      wash: window.stageforgeProbe.fixtureParams('wash'),
      beam: window.stageforgeProbe.fixtureParams('beam'),
      laser: window.stageforgeProbe.fixtureParams('laser'),
    }));
    expect(staticParams.beam.strobe.mode).toBe('unmapped');
    expect(Math.abs(staticParams.laser.rotation - 0.65)).toBeLessThan(1e-4);

    // Turn Beat sync back on, store in Cue 1, switch away to Arena Rock (no mappings), then recall Cue 1.
    await page.getByTestId('audio-beat-sync-toggle').click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.audioModulation().active)).toBe(true);
    await page.getByRole('button', { name: 'Store cue' }).click();
    await page.getByRole('button', { name: /^Cue 1,/ }).click();
    await page.getByRole('button', { name: /Arena Rock/ }).first().click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.audioModulation().entries.length)).toBe(0);
    await page.getByRole('button', { name: /^Cue 1,/ }).click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.audioModulation().entries.length)).toBe(3);

    // Save show JSON (v8), verify schema version & mappings, then reopen and verify survival.
    await page.getByRole('button', { name: 'Show files', exact: true }).click();
    const filesDialog = page.getByRole('dialog', { name: 'Show files' });
    const downloadPromise = page.waitForEvent('download');
    await filesDialog.getByRole('button', { name: 'Save show JSON' }).click();
    const dl = await downloadPromise;
    const savedPath = path.join(tmpDir, 'saved-v8.stageforge.show.json');
    await dl.saveAs(savedPath);
    const savedJson = JSON.parse(await readFile(savedPath, 'utf8'));
    expect(savedJson.version).toBe(8);
    expect(savedJson.look.audioMap.mappings.length).toBe(3);

    await filesDialog.getByRole('button', { name: 'Close Show files' }).click();
    // Switch to Arena Rock (0 mappings) before reopening saved v8 file.
    await page.getByRole('button', { name: /Arena Rock/ }).first().click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.audioModulation().entries.length)).toBe(0);

    await page.getByRole('button', { name: 'Show files', exact: true }).click();
    page.once('dialog', (d) => void d.accept());
    await filesDialog.locator('input[type="file"]').first().setInputFiles(savedPath);
    await expect(filesDialog).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.audioModulation().entries.length)).toBe(3);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

// Real capture pulses must be observed by the render loop as they arrive.
test('live microphone FFT source drives audio mappings periodically from fake audio capture stream @serial-perf', async ({ baseURL }) => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'sf-mic-e2e-'));
  const wavPath = path.join(tmpDir, 'mic-pulse-1hz.wav').replace(/\\/g, '/');
  // Give the FFT, envelope and wash fall limiter time to settle between pulses.
  const periodSec = 1;
  await writeFile(wavPath, buildPulsedTestWav(12, periodSec, 0.25));

  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      ...(process.env.PW_HARDWARE === '1' ? [] : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']),
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-audio-capture=${wavPath}`,
    ],
  });
  try {
    const origin = new URL(baseURL || 'http://127.0.0.1:4173').origin;
    const context = await browser.newContext({ viewport: { width: 900, height: 600 } });
    await context.grantPermissions(['microphone'], { origin });
    const page = await context.newPage();

    await page.goto(`${origin}/?probe`);
    await openLegacyArena(page);
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.fixtureParams)).toBe('function');

    await page.getByRole('button', { name: /Laser Tunnel/ }).first().click();
    await page.getByRole('button', { name: /^Audio \(/ }).click();
    await page.getByRole('button', { name: /\+ Kick → wash dimmer/ }).click();
    await page.getByRole('button', { name: /Add band 8–14/ }).click();

    // Activate live microphone input.
    await page.getByRole('button', { name: /^Mic$/ }).click();
    await expect(page.getByText('Live Mic / Line-In')).toBeVisible();

    // Sample ten pulse periods and count distinct rising crossings.
    const micSamples = await page.evaluate(async (sampleMs) => {
      const out = [];
      const start = performance.now();
      while (performance.now() - start < sampleMs) {
        await new Promise((r) => requestAnimationFrame(r));
        out.push({
          wash: window.stageforgeProbe.fixtureParams('wash').dimmer,
          rot: window.stageforgeProbe.fixtureParams('laser').rotation,
        });
      }
      return out;
    }, periodSec * 10_000);

    const washVals = micSamples.map((s) => s.wash);
    const rotVals = micSamples.map((s) => s.rot);
    const washSpan = Math.max(...washVals) - Math.min(...washVals);
    const rotSpan = Math.max(...rotVals) - Math.min(...rotVals);
    expect(washSpan).toBeGreaterThan(0.12);
    expect(rotSpan).toBeGreaterThan(0.08);

    // Hysteresis keeps fluctuations around the midpoint from counting as pulses.
    const mid = (Math.max(...washVals) + Math.min(...washVals)) / 2;
    let peaks = 0;
    let above = false;
    for (const v of washVals) {
      if (!above && v > mid + washSpan * 0.15) {
        peaks++;
        above = true;
      } else if (above && v < mid - washSpan * 0.15) {
        above = false;
      }
    }
    expect(peaks).toBeGreaterThanOrEqual(6);
    expect(peaks).toBeLessThanOrEqual(12);
  } finally {
    await browser.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('frozen-frame pixel parity: no mappings and disabled mappings match bit-for-bit on Arena Rock @safety', async ({ page }) => {
  await page.clock.install();
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.redrawAndCapture)).toBe('function');

  await playSynthDemo(page);
  await page.getByRole('button', { name: /Arena Rock/ }).first().click();
  await expect.poll(async () => page.evaluate(() =>
    window.stageforgeProbe.beamAxes().filter((b) => b.optics.emitted > 0.001).length
  )).toBeGreaterThanOrEqual(40);

  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await page.clock.runFor(16);

  const baselineState = await page.evaluate(() => ({
    img: window.stageforgeProbe.redrawAndCapture(),
    mod: window.stageforgeProbe.audioModulation(),
    wash: window.stageforgeProbe.fixtureParams('wash'),
    laser: window.stageforgeProbe.fixtureParams('laser'),
  }));
  expect(baselineState.mod.active).toBe(false);

  // Add a mapping, disable it (remains inactive), and capture at the identical frozen frame.
  await page.getByRole('button', { name: /^Audio \(/ }).click();
  await page.getByRole('button', { name: /\+ Kick → wash dimmer/ }).click();
  await page.getByRole('checkbox', { name: /Enable Kick → wash dimmer/ }).uncheck();
  await expect(page.getByRole('checkbox', { name: /Enable Kick → wash dimmer/ })).not.toBeChecked();

  const inactiveState = await page.evaluate(() => ({
    img: window.stageforgeProbe.redrawAndCapture(),
    mod: window.stageforgeProbe.audioModulation(),
    wash: window.stageforgeProbe.fixtureParams('wash'),
    laser: window.stageforgeProbe.fixtureParams('laser'),
  }));
  expect(inactiveState.mod.active).toBe(false);
  expect(inactiveState.wash.dimmer).toBe(baselineState.wash.dimmer);
  expect(inactiveState.laser.rotation).toBe(baselineState.laser.rotation);

  const pixelDiff = await page.evaluate(async ([aUrl, bUrl]) => {
    const decode = (url) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        resolve(ctx.getImageData(0, 0, c.width, c.height));
      };
      img.onerror = reject;
      img.src = url;
    });
    const [a, b] = await Promise.all([decode(aUrl), decode(bUrl)]);
    let sum = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      sum += Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
    }
    return sum / (a.width * a.height * 3 * 255);
  }, [baselineState.img, inactiveState.img]);

  console.log(`[Sprint 9 parity] Arena Rock mean abs pixel diff (0 vs disabled mapping): ${(pixelDiff * 100).toFixed(4)}%`);
  expect(pixelDiff).toBeLessThan(0.01);
  await page.clock.resume();
});

async function openArenaAudioMappings(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.measureFrames)).toBe('function');

  await openLegacyArena(page);
  const arenaRock = page.getByRole('button', { name: /Arena Rock/ }).first();
  const audioToggle = page.getByRole('button', { name: /^Audio \(/ });
  await arenaRock.click();
  await audioToggle.click();
  await page.getByLabel('Load track for audio mappings').setInputFiles({
    name: 'benchmark-pulses.wav',
    mimeType: 'audio/wav',
    buffer: buildPulsedTestWav(30, 0.8, 0.32),
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.audioPlaybackTime())).toBeGreaterThan(0.05);
  await expect(page.getByText('Grid analysing…', { exact: true })).toBeHidden({ timeout: 15_000 });
  await audioToggle.click();

  const expectMappings = (count) => expect.poll(() => page.evaluate(() => {
    const { active, entries } = window.stageforgeProbe.audioModulation();
    return { active, count: entries.filter((entry) => entry.enabled).length };
  })).toEqual({ active: count > 0, count });
  await audioToggle.click();
  for (let round = 0; round < 4; round++) {
    await page.getByRole('button', { name: /\+ Kick → wash dimmer/ }).click();
    await page.getByRole('button', { name: /\+ Hats → beam strobe/ }).click();
    await page.getByRole('button', { name: /\+ Bass → LED wall/ }).click();
    await page.getByRole('button', { name: /\+ Energy → beam zoom/ }).click();
  }
  await expectMappings(16);
  await audioToggle.click();
  const audioMap = await page.evaluate(() => window.stageforgeProbe.audioMap());
  return { audioToggle, expectMappings, audioMap };

}

test('phone-like Arena Rock adds 16 audio mappings and switches to manual control', async ({ page }) => {
  test.setTimeout(120_000);
  const { audioMap } = await openArenaAudioMappings(page);
  expect(audioMap.mappings).toHaveLength(16);
  await expect(page.getByRole('button', { name: 'Auto-LD', exact: true })).toHaveAttribute('aria-pressed', 'false');
});

test('phone-like 4x CPU throttle with 16 audio mappings vs 0 on Arena Rock @serial-perf', async ({ page }) => {
  test.setTimeout(120_000);
  const { audioToggle, expectMappings, audioMap } = await openArenaAudioMappings(page);
  const cdp = await page.context().newCDPSession(page);
  // An adaptive transition from full to 30 fps adds ~25 ms to an
  // interval pair without adding that much CPU work. Match both arms.
  await page.evaluate(() => window.stageforgeProbe.setRenderSettings({ phoneFrameRate: 'full' }));
  const setThrottle = (rate) => cdp.send('Emulation.setCPUThrottlingRate', { rate });
  const measureFrames = async () => {
    await expect(audioToggle).toHaveAttribute('aria-expanded', 'false');
    await setThrottle(4);
    try {
      return await page.evaluate(async () => {
        // Start each warmed sample at the same point in the repeating audio.
        const probe = window.stageforgeProbe;
        probe.seekTrack(0);
        const report = await probe.measureFrames({ warmupFrames: 20, sampleFrames: 36, gpu: false });
        const { pacing, settings } = probe.graphicsProbe();
        if (pacing !== 'full' || settings.phoneFrameRate !== 'full' || report.frameIntervalMs.count !== 36) {
          throw new Error('Audio mapping comparison requires 36 full-rate frame intervals');
        }
        return report;
      });
    } finally {
      await setThrottle(1);
    }
  };

  // Adding a mapping takes manual control of the desk. Measure both configurations
  // after that transition, in both orders, with the same look and collapsed controls.
  const deltas = [];
  try {
    for (const order of [[false, true], [true, false]]) {
      const samples = new Map();
      for (const enabled of order) {
        await page.evaluate(map => window.stageforgeProbe.patchShowState({ audioMap: map ?? undefined }), enabled ? audioMap : null);
        await expectMappings(enabled ? 16 : 0);
        samples.set(enabled, await measureFrames());
      }
      const zero = samples.get(false);
      const sixteen = samples.get(true);
      deltas.push(sixteen.frameIntervalMs.p50 - zero.frameIntervalMs.p50);
      console.log('[Sprint 9 perf 390x844 4x CPU]', { order, zero, sixteen, deltaMedian: deltas.at(-1) });
    }
  } finally {
    await cdp.detach();
  }
  expect((deltas[0] + deltas[1]) / 2).toBeLessThan(8);
});

test('failed AudioMappingSection lazy chunk stays isolated in a local ErrorBoundary without crashing the desk', async ({ page }) => {
  await page.route('**/assets/AudioMappingSection-*.js', (route) => route.abort());
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe), { timeout: 25_000 }).toBe('function');
  await expect(page.getByTestId('audio-mappings-fallback')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: /Blackout/i }).first()).toBeVisible();
});
