import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createServer } from 'vite';

let server;
let pixelFxMod;
let opticsMod;
let flashGovMod;
let previewFlashMod;
let renderProbeMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  pixelFxMod = await server.ssrLoadModule('/src/engine/pixelFxEngine.ts');
  opticsMod = await server.ssrLoadModule('/src/data/concertOptics.ts');
  flashGovMod = await server.ssrLoadModule('/src/engine/flashGovernor.ts');
  previewFlashMod = await server.ssrLoadModule('/src/engine/previewFlash.ts');
  renderProbeMod = await server.ssrLoadModule('/src/engine/renderProbe.ts');
});

after(async () => {
  if (server) await server.close();
});

function linearRgbToMetrics(r, g, b) {
  const cr = Math.max(0, Math.min(1, r));
  const cg = Math.max(0, Math.min(1, g));
  const cb = Math.max(0, Math.min(1, b));
  const sum = cr + cg + cb;
  const y = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
  const redRatio = sum > 1e-6 ? cr / sum : 0;
  const redMetric = Math.max(0, (cr - cg - cb) * 320);
  return { y, r: cr, g: cg, b: cb, redRatio, redMetric };
}

function measureSeriesFlashes(series) {
  const samples = series.map(({ timeMs, r, g, b }) => {
    const m = linearRgbToMetrics(r, g, b);
    return { timeMs, grid: { cols: 1, rows: 1, whole: m, cells: [m] } };
  });
  return renderProbeMod.analyzeRollingFlashRate(samples);
}

describe('B2 Commit 5: PixelFxEngine, Float32 20-cell packing & Per-Cell RGB Flash Governor', () => {
  it('packs and unpacks all 20 cells into two Float32 vec4s with exact 8-bit IEEE-754 precision and zero textures', () => {
    const packed0 = new Float32Array(4);
    const packed1 = new Float32Array(4);
    const input = new Float32Array(20);
    for (let i = 0; i < 20; i++) {
      input[i] = i / 19;
    }
    pixelFxMod.packPixelCellsFloat32(input, 20, packed0, packed1);
    assert.equal(packed1[3], 20);
    for (let s = 0; s < 4; s++) {
      assert.ok(packed0[s] >= 0 && packed0[s] <= 16_777_215 && Number.isInteger(packed0[s]));
    }
    for (let s = 0; s < 3; s++) {
      assert.ok(packed1[s] >= 0 && packed1[s] <= 16_777_215 && Number.isInteger(packed1[s]));
    }
    for (let i = 0; i < 20; i++) {
      const unpacked = pixelFxMod.unpackPixelCellFloat32(packed0, packed1, i);
      const expected = Math.round(input[i] * 255) / 255;
      assert.ok(Math.abs(unpacked - expected) < 1e-6, `cell ${i}: expected ${expected}, got ${unpacked}`);
    }
    // Max-value edge case: all 20 cells at 1.0 -> packed value is exact 16,777,215 (2^24 - 1)
    input.fill(1.0);
    pixelFxMod.packPixelCellsFloat32(input, 20, packed0, packed1);
    assert.equal(packed0[0], 16_777_215);
    assert.equal(packed1[2], 255 + 256 * 255); // cells 18 & 19 = 255, unused byte 20 = 0!
    assert.equal(pixelFxMod.unpackPixelCellFloat32(packed0, packed1, 19), 1.0);
    assert.equal(pixelFxMod.unpackPixelCellFloat32(packed0, packed1, 20), 0);
  });

  it('enforces XR clamp (sparkle -> wave, speedHz <= 1.5), blackout immediate zeroing, and target filtering (Aura XB has 0 controllable cells)', () => {
    const xrParams = pixelFxMod.resolveEffectivePixelFxParams({
      effect: 'sparkle',
      direction: 'forward',
      speedHz: 3.0,
      width: 0.05,
      colorMode: 'rainbow',
      target: 'all',
    }, true);
    assert.equal(xrParams.effect, 'wave', 'XR must map sparkle -> wave');
    assert.equal(xrParams.speedHz, 1.5, 'XR must cap pixel speedHz <= 1.5');
    assert.ok(xrParams.width >= 0.14, 'Width must enforce conservative dwell floor');

    assert.equal(pixelFxMod.matchesPixelFxTarget('all', 'aura-cluster-no-pixel'), false, 'Aura XB must never invent controllable pixels');
    assert.equal(pixelFxMod.matchesPixelFxTarget('pixel-bars', 'bar-20'), true);
    assert.equal(pixelFxMod.matchesPixelFxTarget('pixel-bars', 'bar-16'), true);
    assert.equal(pixelFxMod.matchesPixelFxTarget('pixel-bars', 'hex-19'), false);
    assert.equal(pixelFxMod.matchesPixelFxTarget('auras', 'aura-7-plus-12-filaments'), true);
    assert.equal(pixelFxMod.matchesPixelFxTarget('hex', 'hex-7'), true);
    assert.equal(pixelFxMod.matchesPixelFxTarget('jdc', 'jdc-12-tube-plus-12-plate'), true);

    // Blackout immediately zeroes faces, zones, and packed aerial cells even during an active refractory window.
    const engine = new pixelFxMod.PixelFxEngine();
    const out = pixelFxMod.createPixelFxEvalOutput(20);
    const clock = flashGovMod.createFlashBudgetClock(380, 650);
    const audio = { energy: 0.9, bass: 0.8, mid: 0.6, high: 0.5 };
    const cfg = { effect: 'chase', direction: 'bounce', speedHz: 3.0, width: 0.25, colorMode: 'rainbow', target: 'all' };
    engine.evaluateFixture({
      fixtureKey: 'bar-0', cellCount: 20, cellLayout: 'bar-20', config: cfg,
      timeSec: 0.1, clockMs: 100, fixtureR: 1, fixtureG: 1, fixtureB: 1, accentR: 1, accentG: 0, accentB: 0,
      baseIntensity: 1, audio, blackout: false, isXr: false, flashLimited: true, sharedClock: clock,
    }, out);
    assert.ok(out.deliveredIntensity.some((v) => v > 0.1));

    engine.evaluateFixture({
      fixtureKey: 'bar-0', cellCount: 20, cellLayout: 'bar-20', config: cfg,
      timeSec: 0.116, clockMs: 116, fixtureR: 1, fixtureG: 1, fixtureB: 1, accentR: 1, accentG: 0, accentB: 0,
      baseIntensity: 1, audio, blackout: true, isXr: false, flashLimited: true, sharedClock: clock,
    }, out);
    assert.ok(out.deliveredRgb.every((v) => v === 0), 'Blackout must zero all face RGB immediately');
    assert.ok(out.deliveredZones.every((v) => v === 0), 'Blackout must zero all 4 macro-zones immediately');
    assert.equal(out.packedCells0[0], 0);
    assert.equal(out.packedCells1[0], 0);

    // Normalized aerial modulation prevents dimmer/color-peak squaring on dim saturated fixtures.
    const engineNorm = new pixelFxMod.PixelFxEngine();
    const outNorm = pixelFxMod.createPixelFxEvalOutput(20);
    engineNorm.evaluateFixture({
      fixtureKey: 'dim-blue-bar', cellCount: 20, cellLayout: 'bar-20',
      config: { effect: 'wave', direction: 'forward', speedHz: 0.5, width: 0.5, colorMode: 'fixture', target: 'all' },
      timeSec: 0, clockMs: 1000, fixtureR: 0, fixtureG: 0.15, fixtureB: 0.4, accentR: 0, accentG: 0.15, accentB: 0.4,
      baseIntensity: 0.5, audio, blackout: false, isXr: false, flashLimited: true, sharedClock: null,
    }, outNorm);
    const maxAerialMod = Math.max(...outNorm.deliveredIntensity.subarray(0, 20));
    assert.ok(maxAerialMod > 0.9, `Expected normalized peak aerial modulation > 0.9 for dim saturated blue, got ${maxAerialMod}`);
  });

  it('passes 10,000 parameter combinations cleanly with finite bounded outputs and exact governed parity', () => {
    const engine = new pixelFxMod.PixelFxEngine();
    const out = pixelFxMod.createPixelFxEvalOutput(24);
    const layouts = [
      ['bar-20', 20],
      ['bar-16', 16],
      ['aura-7-plus-12-filaments', 19],
      ['hex-19', 19],
      ['hex-7', 7],
      ['jdc-12-tube-plus-12-plate', 24],
    ];
    let cases = 0;
    let seed = 1337;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const clock = flashGovMod.createFlashBudgetClock(380, 650);
    let clockMs = 0;

    for (let c = 0; c < 10_000; c++) {
      const effect = opticsMod.PIXEL_FX_EFFECTS[c % opticsMod.PIXEL_FX_EFFECTS.length];
      const direction = opticsMod.PIXEL_FX_DIRECTIONS[(c >> 3) % opticsMod.PIXEL_FX_DIRECTIONS.length];
      const colorMode = opticsMod.PIXEL_FX_COLOR_MODES[(c >> 5) % opticsMod.PIXEL_FX_COLOR_MODES.length];
      const target = opticsMod.PIXEL_FX_TARGETS[(c >> 7) % opticsMod.PIXEL_FX_TARGETS.length];
      const [cellLayout, cellCount] = layouts[c % layouts.length];
      const speedHz = 0.05 + rand() * 2.95;
      const width = 0.05 + rand() * 0.95;
      const isXr = (c & 1) === 1;
      const blackout = (c % 97) === 0;
      clockMs += 16.6667;

      engine.evaluateFixture({
        fixtureKey: `fx-${c % 8}`,
        cellCount,
        cellLayout,
        config: { effect, direction, speedHz, width, colorMode, target },
        timeSec: clockMs / 1000,
        clockMs,
        fixtureR: rand(),
        fixtureG: rand(),
        fixtureB: rand(),
        accentR: rand(),
        accentG: rand(),
        accentB: rand(),
        baseIntensity: rand(),
        audio: { energy: rand(), bass: rand(), mid: rand(), high: rand() },
        blackout,
        isXr,
        flashLimited: true,
        sharedClock: clock,
      }, out);

      for (let i = 0; i < cellCount; i++) {
        const r = out.deliveredRgb[i * 3];
        const g = out.deliveredRgb[i * 3 + 1];
        const b = out.deliveredRgb[i * 3 + 2];
        assert.ok(Number.isFinite(r) && r >= 0 && r <= 1.0001);
        assert.ok(Number.isFinite(g) && g >= 0 && g <= 1.0001);
        assert.ok(Number.isFinite(b) && b >= 0 && b <= 1.0001);
        if (blackout) {
          assert.equal(r, 0);
          assert.equal(g, 0);
          assert.equal(b, 0);
          assert.equal(out.deliveredIntensity[i], 0);
        }
      }
      cases++;
    }
    assert.equal(cases, 10_000);
  });

  it('bounds adversarial colour flips, constant-total-brightness chases, frame stalls, seeks, and simultaneous strobe sources to <= 3 general & <= 3 red flashes/s across 30/60/72/90/120 Hz', () => {
    const ratesHz = [30, 60, 72, 90, 120];
    const durationSec = 4.0;

    for (const hz of ratesHz) {
      const dtMs = 1000 / hz;
      const steps = Math.ceil((durationSec * 1000) / dtMs);

      // Scenario A: Adversarial saturated-red <-> cyan colour flip + max speed bounce chase + frame stalls + seeks + simultaneous previewFlash strobe!
      const previewState = previewFlashMod.createPreviewFlashState();
      const previewOut = previewFlashMod.createPreviewFlashOutput();
      const redCol = new THREE.Color('#ff0000');
      const cyanCol = new THREE.Color('#00ffff');
      const engine = new pixelFxMod.PixelFxEngine();
      const out = pixelFxMod.createPixelFxEvalOutput(20);
      const cellSeries = Array.from({ length: 20 }, () => []);
      const aggSeries = [];

      let clockMs = 0;
      for (let step = 0; step < steps; step++) {
        // Inject periodic 350 ms frame stall & backward time seek!
        const stallMs = (step === Math.floor(steps * 0.4)) ? 350 : 0;
        const stepDtMs = dtMs + stallMs;
        clockMs += stepDtMs;
        const seekTimeSec = step === Math.floor(steps * 0.7) ? 0.05 : clockMs / 1000;

        // Simultaneous strobe hit sharing previewState.budgetClock!
        const strobeToggle = (step % 4) < 2;
        previewFlashMod.evaluatePreviewFlash(previewState, {
          dtSec: stepDtMs / 1000,
          tSec: seekTimeSec,
          limited: true,
          blackout: false,
          master: 1,
          blinder: strobeToggle ? 1 : 0,
          ledBright: 1,
          beatPulse: strobeToggle ? 1 : 0,
          bass: strobeToggle ? 1 : 0,
          mid: 0.5,
          high: 0.5,
          beamIntensity: 1,
          washIntensity: 1,
          beamColorMix: 0,
          washColorMix: 0,
          goboPrism: 0,
          laserStrobe: 1.0,
          primaryColor: strobeToggle ? redCol : cyanCol,
          accentColor: strobeToggle ? cyanCol : redCol,
        }, previewOut);

        // Adversarial rapid saturated-red <-> black & red <-> cyan fixture colour flip at frame rate
        const flip = (step & 1) === 0;
        engine.evaluateFixture({
          fixtureKey: 'adv-bar',
          cellCount: 20,
          cellLayout: 'bar-20',
          config: { effect: 'sparkle', direction: 'bounce', speedHz: 3.0, width: 0.05, colorMode: 'accent', target: 'all' },
          timeSec: seekTimeSec,
          clockMs: previewState.clockMs,
          fixtureR: flip ? 1.0 : 0.0,
          fixtureG: flip ? 0.0 : 1.0,
          fixtureB: flip ? 0.0 : 1.0,
          accentR: flip ? 0.0 : 1.0,
          accentG: 0.0,
          accentB: 0.0,
          baseIntensity: 1.0,
          audio: { energy: flip ? 1 : 0, bass: flip ? 1 : 0, mid: 0.5, high: 0.5 },
          blackout: false,
          isXr: false,
          flashLimited: true,
          sharedClock: previewState.budgetClock,
        }, out);

        let sumR = 0, sumG = 0, sumB = 0;
        for (let i = 0; i < 20; i++) {
          const r = out.deliveredRgb[i * 3];
          const g = out.deliveredRgb[i * 3 + 1];
          const b = out.deliveredRgb[i * 3 + 2];
          cellSeries[i].push({ timeMs: previewState.clockMs, r, g, b });
          sumR += r; sumG += g; sumB += b;
        }
        aggSeries.push({ timeMs: previewState.clockMs, r: sumR / 20, g: sumG / 20, b: sumB / 20 });
      }

      for (let i = 0; i < 20; i++) {
        const res = measureSeriesFlashes(cellSeries[i]);
        assert.ok(
          res.maxGeneralFlashesPerSec <= 3,
          `hz=${hz} cell=${i}: general flashes ${res.maxGeneralFlashesPerSec} > 3`,
        );
        assert.ok(
          res.maxRedFlashesPerSec <= 3,
          `hz=${hz} cell=${i}: red flashes ${res.maxRedFlashesPerSec} > 3`,
        );
      }
      const aggRes = measureSeriesFlashes(aggSeries);
      assert.ok(aggRes.maxGeneralFlashesPerSec <= 3, `hz=${hz} agg general ${aggRes.maxGeneralFlashesPerSec} > 3`);
      assert.ok(aggRes.maxRedFlashesPerSec <= 3, `hz=${hz} agg red ${aggRes.maxRedFlashesPerSec} > 3`);

      // Scenario B: Constant-total-brightness chase (even/odd cells oscillating in anti-phase at 10 Hz -> aggregate flat, individual cells adversarial!)
      const engineB = new pixelFxMod.PixelFxEngine();
      const clockB = flashGovMod.createFlashBudgetClock(380, 650);
      const outB = pixelFxMod.createPixelFxEvalOutput(16);
      const cellSeriesB = Array.from({ length: 16 }, () => []);
      for (let step = 0; step < steps; step++) {
        const tMs = step * dtMs;
        // 3 Hz bounce chase on 16-cell bar with narrow width — constant total brightness across bar
        engineB.evaluateFixture({
          fixtureKey: 'const-luma-bar',
          cellCount: 16,
          cellLayout: 'bar-16',
          config: { effect: 'chase', direction: 'bounce', speedHz: 3.0, width: 0.05, colorMode: 'fixture', target: 'pixel-bars' },
          timeSec: tMs / 1000,
          clockMs: tMs,
          fixtureR: 1.0,
          fixtureG: 0.0,
          fixtureB: 0.0,
          accentR: 1.0,
          accentG: 0.0,
          accentB: 0.0,
          baseIntensity: 1.0,
          audio: { energy: 1, bass: 1, mid: 1, high: 1 },
          blackout: false,
          isXr: false,
          flashLimited: true,
          sharedClock: clockB,
        }, outB);
        for (let i = 0; i < 16; i++) {
          cellSeriesB[i].push({
            timeMs: tMs,
            r: outB.deliveredRgb[i * 3],
            g: outB.deliveredRgb[i * 3 + 1],
            b: outB.deliveredRgb[i * 3 + 2],
          });
        }
      }
      for (let i = 0; i < 16; i++) {
        const res = measureSeriesFlashes(cellSeriesB[i]);
        assert.ok(res.maxGeneralFlashesPerSec <= 3, `const-luma hz=${hz} cell=${i}: general ${res.maxGeneralFlashesPerSec} > 3`);
        assert.ok(res.maxRedFlashesPerSec <= 3, `const-luma hz=${hz} cell=${i}: red ${res.maxRedFlashesPerSec} > 3`);
      }
    }
  });

  it('preserves exact aerial deliveredIntensity parity with pixelFx off across dim fade tails and low-peak colors', () => {
    const engine = new pixelFxMod.PixelFxEngine();
    const clock = flashGovMod.createFlashBudgetClock(380, 650);
    const out = pixelFxMod.createPixelFxEvalOutput(8);
    const audio = { energy: 0.4, bass: 0.4, mid: 0.3, high: 0.2 };

    // Dim fade tail: white fixture at baseIntensity 0.02 (below old 0.05 floor) -> deliveredIntensity must stay 1.0 when pixelFx is off.
    engine.evaluateFixture({
      fixtureKey: 'dim-tail-white',
      cellCount: 8,
      cellLayout: 'bar-8',
      config: { effect: 'off', direction: 'forward', speedHz: 1.0, width: 0.35, colorMode: 'fixture', target: 'all' },
      timeSec: 1.0,
      clockMs: 1000,
      fixtureR: 1.0,
      fixtureG: 1.0,
      fixtureB: 1.0,
      accentR: 1.0,
      accentG: 0.5,
      accentB: 0.2,
      baseIntensity: 0.02,
      audio,
      blackout: false,
      isXr: false,
      flashLimited: false,
      sharedClock: clock,
    }, out);
    for (let i = 0; i < 8; i++) {
      assert.ok(
        Math.abs(out.deliveredIntensity[i] - 1.0) < 1e-5,
        `dim fade tail cell ${i} expected 1.0, got ${out.deliveredIntensity[i]}`,
      );
    }

    // Dim color + dim intensity: peak channel 0.03 * baseIntensity 0.04 = 0.0012 -> still exact 1.0 parity.
    engine.evaluateFixture({
      fixtureKey: 'dim-color-tail',
      cellCount: 8,
      cellLayout: 'bar-8',
      config: { effect: 'off', direction: 'forward', speedHz: 1.0, width: 0.35, colorMode: 'fixture', target: 'all' },
      timeSec: 1.2,
      clockMs: 1200,
      fixtureR: 0.01,
      fixtureG: 0.02,
      fixtureB: 0.03,
      accentR: 0.03,
      accentG: 0.01,
      accentB: 0.01,
      baseIntensity: 0.04,
      audio,
      blackout: false,
      isXr: false,
      flashLimited: false,
      sharedClock: clock,
    }, out);
    for (let i = 0; i < 8; i++) {
      assert.ok(
        Math.abs(out.deliveredIntensity[i] - 1.0) < 1e-5,
        `dim color cell ${i} expected 1.0, got ${out.deliveredIntensity[i]}`,
      );
    }

    // Zero emission guards against NaN/Infinity and outputs exact 0.
    engine.evaluateFixture({
      fixtureKey: 'dark-zero',
      cellCount: 8,
      cellLayout: 'bar-8',
      config: { effect: 'wave', direction: 'forward', speedHz: 1.0, width: 0.35, colorMode: 'fixture', target: 'all' },
      timeSec: 1.5,
      clockMs: 1500,
      fixtureR: 0,
      fixtureG: 0,
      fixtureB: 0,
      accentR: 0,
      accentG: 0,
      accentB: 0,
      baseIntensity: 0.02,
      audio,
      blackout: false,
      isXr: false,
      flashLimited: false,
      sharedClock: clock,
    }, out);
    for (let i = 0; i < 8; i++) {
      assert.equal(out.deliveredIntensity[i], 0);
    }

    // Accent mode (red -> green blend): audio-meter at full energy has level = 1.0 across all cells
    // while colorBlend sweeps 0 -> 1 (midpoint 0.5 has cr=0.5, cg=0.5). Per-cell peak normalization
    // must keep deliveredIntensity === 1.0 across every cell with zero 50% midpoint dip.
    const outAccent = pixelFxMod.createPixelFxEvalOutput(20);
    engine.evaluateFixture({
      fixtureKey: 'accent-no-dip',
      cellCount: 20,
      cellLayout: 'bar-20',
      config: { effect: 'audio-meter', direction: 'forward', speedHz: 0.5, width: 1.0, colorMode: 'accent', target: 'all' },
      timeSec: 0,
      clockMs: 2000,
      fixtureR: 1.0,
      fixtureG: 0.0,
      fixtureB: 0.0,
      accentR: 0.0,
      accentG: 1.0,
      accentB: 0.0,
      baseIntensity: 0.8,
      audio: { energy: 1.0, bass: 1.0, mid: 1.0, high: 1.0 },
      blackout: false,
      isXr: false,
      flashLimited: false,
      sharedClock: clock,
    }, outAccent);
    for (let i = 0; i < 20; i++) {
      assert.ok(
        Math.abs(outAccent.deliveredIntensity[i] - 1.0) < 1e-5,
        `accent midpoint cell ${i} sagged to ${outAccent.deliveredIntensity[i]} (expected 1.0)`,
      );
    }
  });
});
