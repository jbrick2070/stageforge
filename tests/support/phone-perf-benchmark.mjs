import { execFileSync } from 'node:child_process';

const EPS = 1e-6;

export function roundMs(value) {
  if (!Number.isFinite(value)) {
    throw new TypeError(`Expected finite millisecond value, received ${String(value)}`);
  }
  const rounded = Number(value.toFixed(3));
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function computeMedian(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new RangeError('computeMedian requires a non-empty array of finite numbers.');
  }
  for (let i = 0; i < values.length; i += 1) {
    if (!Number.isFinite(values[i])) {
      throw new TypeError(`computeMedian received non-finite value at index ${i}: ${String(values[i])}`);
    }
  }
  const sorted = [...values].sort((a, b) => a - b);
  const lo = sorted[Math.floor((sorted.length - 1) / 2)];
  const hi = sorted[Math.floor(sorted.length / 2)];
  return (lo + hi) / 2;
}

export class PhoneBenchmarkInvariantError extends Error {
  constructor(message, details = null) {
    super(message);
    this.name = 'PhoneBenchmarkInvariantError';
    this.classification = 'invalid';
    this.details = details;
  }
}

export class PhoneBenchmarkRegressionError extends Error {
  constructor(message, evidence) {
    super(message);
    this.name = 'PhoneBenchmarkRegressionError';
    this.classification = 'failed';
    this.evidence = evidence;
  }
}

export class PhoneBenchmarkInconclusiveError extends Error {
  constructor(message, evidence) {
    super(message);
    this.name = 'PhoneBenchmarkInconclusiveError';
    this.classification = 'inconclusive';
    this.inconclusiveReason = evidence?.inconclusiveReason ?? 'unknown';
    this.evidence = evidence;
  }
}

/**
 * Build a deterministic counterbalanced schedule interleaving identical-setting A/A pairs
 * across AB/BA pairs so environment drift/spikes during the run are sampled under the exact
 * same setting-switch, wait, warmup, and frame-count procedure as the effect measurements.
 */
export function buildInterleavedBenchmarkSchedule(abPairs, aaPairs = 3) {
  if (!Number.isInteger(abPairs) || abPairs < 1) {
    throw new RangeError(`abPairs must be a positive integer, received ${String(abPairs)}`);
  }
  if (!Number.isInteger(aaPairs) || aaPairs < 1) {
    throw new RangeError(`aaPairs must be a positive integer, received ${String(aaPairs)}`);
  }

  const abItems = Array.from({ length: abPairs }, (_, index) => ({
    kind: 'ab',
    pairIndex: index,
    order: index % 2 === 0 ? [false, true] : [true, false],
    orderLabel: index % 2 === 0 ? 'AB' : 'BA',
  }));

  const aaItems = Array.from({ length: aaPairs }, (_, index) => {
    const setting = index % 2 === 1;
    return {
      kind: 'aa',
      pairIndex: index,
      order: [setting, setting],
      orderLabel: setting ? 'AA(on)' : 'AA(off)',
    };
  });

  if (aaPairs === 1) {
    const mid = Math.ceil(abItems.length / 2);
    return [...abItems.slice(0, mid), aaItems[0], ...abItems.slice(mid)];
  }

  // Spread aaPairs across [0 .. abPairs] anchor slots (start, interior breakpoints, end).
  const buckets = Array.from({ length: abPairs + 1 }, () => []);
  for (let j = 0; j < aaPairs; j += 1) {
    const slot = Math.round((j * abPairs) / (aaPairs - 1));
    buckets[slot].push(aaItems[j]);
  }

  const schedule = [];
  for (let i = 0; i < abPairs; i += 1) {
    schedule.push(...buckets[i], abItems[i]);
  }
  schedule.push(...buckets[abPairs]);
  return schedule;
}

export function assertBenchmarkWindowInvariants(windowSample, config) {
  const { enabled, report, probe, label } = windowSample;
  const expectedTier = config.expectedTier ?? 'low';
  const prefix = `[${config.name ?? 'phone-benchmark'} ${label} enabled=${String(enabled)}]`;

  if (!probe || typeof probe !== 'object') {
    throw new PhoneBenchmarkInvariantError(`${prefix} missing graphicsProbe snapshot.`, { windowSample });
  }
  if (probe.contextLost) {
    throw new PhoneBenchmarkInvariantError(`${prefix} WebGL context was lost during benchmark.`, { probe });
  }
  if (probe.tier !== expectedTier) {
    throw new PhoneBenchmarkInvariantError(
      `${prefix} expected tier "${expectedTier}", got "${String(probe.tier)}".`,
      { tier: probe.tier, expectedTier },
    );
  }
  const validFullPacingReason = probe.pacingReason === null || probe.pacingReason === 'always-full-rate';
  if (probe.settings?.phoneFrameRate !== 'full' || probe.pacing !== 'full' || !validFullPacingReason) {
    throw new PhoneBenchmarkInvariantError(
      `${prefix} expected pinned full-rate pacing (phoneFrameRate="full", pacing="full", pacingReason=null|"always-full-rate"), got phoneFrameRate="${String(probe.settings?.phoneFrameRate)}", pacing="${String(probe.pacing)}", pacingReason="${String(probe.pacingReason)}".`,
      {
        phoneFrameRate: probe.settings?.phoneFrameRate,
        pacing: probe.pacing,
        pacingReason: probe.pacingReason,
      },
    );
  }
  if (!Number.isFinite(probe.stats?.calls) || probe.stats.calls <= 0) {
    throw new PhoneBenchmarkInvariantError(
      `${prefix} expected probe.stats.calls > 0, got ${String(probe.stats?.calls)}.`,
      { stats: probe.stats },
    );
  }
  if (!report || typeof report !== 'object') {
    throw new PhoneBenchmarkInvariantError(`${prefix} missing FrameMeasureReport.`, { windowSample });
  }
  if (
    report.warmupFrames !== config.warmupFrames ||
    report.recordedFrames !== config.sampleFrames ||
    report.cpuTotalMs?.count !== config.sampleFrames
  ) {
    throw new PhoneBenchmarkInvariantError(
      `${prefix} expected warmup=${config.warmupFrames} and recorded=${config.sampleFrames}, got warmup=${String(report.warmupFrames)}, recorded=${String(report.recordedFrames)}, cpuCount=${String(report.cpuTotalMs?.count)}.`,
      {
        expectedWarmup: config.warmupFrames,
        expectedSamples: config.sampleFrames,
        actualWarmup: report.warmupFrames,
        actualRecorded: report.recordedFrames,
        actualCpuCount: report.cpuTotalMs?.count,
      },
    );
  }
  if (!Number.isFinite(report.cpuTotalMs?.p50) || report.cpuTotalMs.p50 <= 0) {
    throw new PhoneBenchmarkInvariantError(
      `${prefix} expected positive finite cpuTotalMs.p50, got ${String(report.cpuTotalMs?.p50)}.`,
      { cpuTotalMs: report.cpuTotalMs },
    );
  }
  if (!Number.isFinite(report.meanCalls) || report.meanCalls <= 0) {
    throw new PhoneBenchmarkInvariantError(
      `${prefix} expected report.meanCalls > 0, got ${String(report.meanCalls)}.`,
      { meanCalls: report.meanCalls },
    );
  }
  if (typeof config.assertPath === 'function') {
    try {
      config.assertPath(enabled, probe, report);
    } catch (error) {
      if (error instanceof PhoneBenchmarkInvariantError) throw error;
      throw new PhoneBenchmarkInvariantError(
        `${prefix} effect path assertion failed: ${error instanceof Error ? error.message : String(error)}`,
        { enabled, lookOutput: probe.lookOutput, wetDeck: probe.wetDeck },
      );
    }
  }
}

export function defaultNoiseCeilingMs(budgetMs) {
  return roundMs(Math.max(0.30, budgetMs * 1.5));
}

/**
 * Pure 3-way statistical classifier for paired phone CPU p50 benchmarks.
 *
 * Properties:
 * - `budgetMs` is never raised or widened by noise: `classification === 'passed'` strictly requires
 *   `deltaP50 <= budgetMs` AND both `aaMedianAbsMs` and `abMadMs` within `noiseCeilingMs`.
 * - Excessive environment noise (`aaMedianAbsMs > noiseCeilingMs` or `abMadMs > noiseCeilingMs`)
 *   or an exceedance inside the measured noise band (`budgetMs < deltaP50 <= budgetMs + effectiveNoiseMs`)
 *   is classified as `'inconclusive'` (never silently green).
 * - An exceedance clear of measured noise (`deltaP50 > budgetMs + effectiveNoiseMs` under calm noise)
 *   is classified as `'failed'` (regression).
 */
export function classifyPhoneBenchmark({
  abPairDeltasMs,
  aaPairDeltasMs,
  budgetMs,
  noiseCeilingMs = defaultNoiseCeilingMs(budgetMs),
}) {
  if (!Number.isFinite(budgetMs) || budgetMs <= 0) {
    throw new RangeError(`budgetMs must be a positive finite number, received ${String(budgetMs)}`);
  }
  if (!Number.isFinite(noiseCeilingMs) || noiseCeilingMs <= 0) {
    throw new RangeError(`noiseCeilingMs must be a positive finite number, received ${String(noiseCeilingMs)}`);
  }

  const budget = roundMs(budgetMs);
  const ceiling = roundMs(noiseCeilingMs);
  const roundedAb = abPairDeltasMs.map(roundMs);
  const roundedAa = aaPairDeltasMs.map(roundMs);
  const deltaP50 = roundMs(computeMedian(roundedAb));
  const absAa = roundedAa.map((d) => Math.abs(d));
  const aaMedianAbsMs = roundMs(computeMedian(absAa));
  const aaMaxAbsMs = roundMs(Math.max(...absAa));
  const aaSignedMedianMs = roundMs(computeMedian(roundedAa));
  const abMadMs = roundMs(computeMedian(roundedAb.map((d) => Math.abs(d - deltaP50))));
  const effectiveNoiseMs = roundMs(Math.max(aaMedianAbsMs, abMadMs));
  const regressionClearThresholdMs = roundMs(budget + effectiveNoiseMs);

  const excessiveAaNoise = aaMedianAbsMs > ceiling + EPS;
  const excessivePairDispersion = abMadMs > ceiling + EPS;
  const withinBudget = deltaP50 <= budget + EPS;

  let classification;
  let inconclusiveReason = null;

  if (withinBudget && !excessiveAaNoise && !excessivePairDispersion) {
    classification = 'passed';
  } else if (!withinBudget && deltaP50 > regressionClearThresholdMs + EPS) {
    // Per Opus 5.5 Q1A: when deltaP50 > budget + max(aaMedianAbsMs, abMadMs), the slowdown exceeds the
    // budget even after subtracting the full measured noise/dispersion of this run -> clear regression.
    classification = 'failed';
  } else {
    classification = 'inconclusive';
    if (!withinBudget) {
      inconclusiveReason = 'within-noise-band';
    } else if (excessiveAaNoise) {
      inconclusiveReason = 'excessive-aa-noise';
    } else {
      inconclusiveReason = 'excessive-pair-dispersion';
    }
  }

  return {
    classification,
    inconclusiveReason,
    budgetMs: budget,
    noiseCeilingMs: ceiling,
    deltaP50,
    pairDeltasP50: roundedAb,
    aaDeltasP50: roundedAa,
    aaMedianAbsMs,
    aaMaxAbsMs,
    aaSignedMedianMs,
    abMadMs,
    effectiveNoiseMs,
    regressionClearThresholdMs,
  };
}

function readGitHeadSha() {
  try {
    return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

/**
 * Wait until at least two animation frames have elapsed after a state/setting update AND
 * `stageforgeProbe.graphicsProbe()` reports a non-lost context with `stats.calls > 0`
 * (preventing clear-only dark/opening frames from being sampled as 0 draw calls).
 */
export async function waitForRenderedFrame(page, options = {}) {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const result = await page.evaluate(async (limitMs) => {
    const raf = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const deadline = performance.now() + limitMs;
    await raf();
    await raf();
    let lastProbe = window.stageforgeProbe?.graphicsProbe?.() ?? null;
    while (performance.now() < deadline) {
      if (lastProbe && !lastProbe.contextLost && Number(lastProbe.stats?.calls) > 0) {
        return { ok: true, probe: lastProbe };
      }
      await raf();
      lastProbe = window.stageforgeProbe?.graphicsProbe?.() ?? null;
    }
    return {
      ok: false,
      probe: lastProbe,
      showState: window.stageforgeProbe?.showStateSummary?.() ?? null,
    };
  }, timeoutMs);

  if (!result.ok) {
    throw new PhoneBenchmarkInvariantError(
      `Timed out after ${timeoutMs} ms waiting for a rendered frame with stats.calls > 0.`,
      {
        calls: result.probe?.stats?.calls ?? null,
        contextLost: result.probe?.contextLost ?? null,
        tier: result.probe?.tier ?? null,
        pacing: result.probe?.pacing ?? null,
        showState: result.showState,
      },
    );
  }
  return result.probe;
}

function compactProbeSummary(probe) {
  return {
    tier: probe.tier,
    pacing: probe.pacing,
    pacingReason: probe.pacingReason,
    phoneFrameRate: probe.settings?.phoneFrameRate ?? null,
    calls: probe.stats?.calls ?? null,
    triangles: probe.stats?.triangles ?? null,
    programs: probe.stats?.programs ?? null,
    textures: probe.stats?.textures ?? null,
    geometries: probe.stats?.geometries ?? null,
    bloomAllocated: probe.bloomAllocated,
    bloomActive: probe.bloomActive,
    bloomScale: probe.bloomScale,
    lookOutput: probe.lookOutput,
    wetDeck: probe.wetDeck,
    resources: probe.resources,
    debugRenderer: probe.debugRenderer,
  };
}

/**
 * Execute a controlled 4x CPU-throttled phone benchmark with pinned full-rate pacing,
 * dual-setting warmup, interleaved identical-setting A/A noise calibration, counterbalanced
 * AB/BA paired median calculation, strict per-window invariant checks, and raw JSON attachment.
 */
export async function runControlledPhoneBenchmark(page, config) {
  const {
    name,
    budgetMs,
    pairs,
    aaPairs = 3,
    warmupFrames,
    sampleFrames,
    throttleRate = 4,
    warmupPairs = 2,
    preWarmupFrames = 60,
    preSampleFrames = 60,
    noiseCeilingMs = defaultNoiseCeilingMs(budgetMs),
    applySetting,
    assertPath,
    testInfo = null,
    attachmentName = `${name}-phone-benchmark.json`,
  } = config;

  if (typeof applySetting !== 'function') {
    throw new TypeError('runControlledPhoneBenchmark requires an applySetting(page, enabled) function.');
  }

  // Pin full frame rate before throttling so adaptive steady30 never folds skipped-frame CPU into draws.
  await page.evaluate(() => window.stageforgeProbe.setRenderSettings({ phoneFrameRate: 'full' }));
  await waitForRenderedFrame(page);

  const cdp = await page.context().newCDPSession(page);
  let evidence = null;
  const captured = [];
  try {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttleRate });

    // Warm both settings in counterbalanced order under 4x throttling so V8 JIT tiering and render targets settle.
    for (let w = 0; w < warmupPairs; w += 1) {
      const warmOrder = w % 2 === 0 ? [false, true] : [true, false];
      for (const enabled of warmOrder) {
        await applySetting(page, enabled);
        await waitForRenderedFrame(page);
        await page.evaluate(
          ({ warm, samples }) => window.stageforgeProbe.measureFrames({ warmupFrames: warm, sampleFrames: samples, gpu: true }),
          { warm: preWarmupFrames, samples: preSampleFrames },
        );
      }
    }

    const schedule = buildInterleavedBenchmarkSchedule(pairs, aaPairs);
    const abWindows = [];
    const aaWindows = [];
    const abPairRecords = [];
    const aaPairRecords = [];

    for (const step of schedule) {
      const pairSamples = [];
      for (let armIdx = 0; armIdx < 2; armIdx += 1) {
        const enabled = step.order[armIdx];
        const label = `${step.kind.toUpperCase()}#${step.pairIndex}[${armIdx}:${step.orderLabel}]`;
        await applySetting(page, enabled);
        await waitForRenderedFrame(page);
        const report = await page.evaluate(
          ({ warm, samples }) => window.stageforgeProbe.measureFrames({ warmupFrames: warm, sampleFrames: samples, gpu: true }),
          { warm: warmupFrames, samples: sampleFrames },
        );
        const probe = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
        const sample = { enabled, label, report, probe };
        captured.push({ label, enabled, report, probe: probe && compactProbeSummary(probe) });
        assertBenchmarkWindowInvariants(sample, {
          name,
          expectedTier: 'low',
          warmupFrames,
          sampleFrames,
          assertPath,
        });
        pairSamples.push(sample);
      }

      if (step.kind === 'ab') {
        const offSample = pairSamples[0].enabled ? pairSamples[1] : pairSamples[0];
        const onSample = pairSamples[0].enabled ? pairSamples[0] : pairSamples[1];
        const pairDeltaP50 = roundMs(onSample.report.cpuTotalMs.p50 - offSample.report.cpuTotalMs.p50);
        abWindows.push(...pairSamples);
        abPairRecords.push({
          pairIndex: step.pairIndex,
          order: step.orderLabel,
          offP50: roundMs(offSample.report.cpuTotalMs.p50),
          onP50: roundMs(onSample.report.cpuTotalMs.p50),
          deltaP50: pairDeltaP50,
          offMeanCalls: roundMs(offSample.report.meanCalls),
          onMeanCalls: roundMs(onSample.report.meanCalls),
        });
      } else {
        const [first, second] = pairSamples;
        const aaDeltaP50 = roundMs(second.report.cpuTotalMs.p50 - first.report.cpuTotalMs.p50);
        aaWindows.push(...pairSamples);
        aaPairRecords.push({
          pairIndex: step.pairIndex,
          order: step.orderLabel,
          enabled: first.enabled,
          firstP50: roundMs(first.report.cpuTotalMs.p50),
          secondP50: roundMs(second.report.cpuTotalMs.p50),
          deltaP50: aaDeltaP50,
        });
      }
    }

    const verdict = classifyPhoneBenchmark({
      abPairDeltasMs: abPairRecords.map((r) => r.deltaP50),
      aaPairDeltasMs: aaPairRecords.map((r) => r.deltaP50),
      budgetMs,
      noiseCeilingMs,
    });

    const offWindows = abWindows.filter((w) => !w.enabled);
    const onWindows = abWindows.filter((w) => w.enabled);
    const offP50 = offWindows.map((w) => roundMs(w.report.cpuTotalMs.p50));
    const onP50 = onWindows.map((w) => roundMs(w.report.cpuTotalMs.p50));
    const unpairedMedianDeltaP50 = roundMs(computeMedian(onP50) - computeMedian(offP50));
    const offArmSpreadMs = roundMs(Math.max(...offP50) - Math.min(...offP50));

    evidence = {
      name,
      revision: readGitHeadSha(),
      measurementResolutionMs: 0.1,
      input: {
        throttleRate,
        phoneFrameRate: 'full',
        pairs,
        aaPairs,
        warmupPairs,
        preWarmupFrames,
        preSampleFrames,
        warmupFrames,
        sampleFrames,
        budgetMs: verdict.budgetMs,
        noiseCeilingMs: verdict.noiseCeilingMs,
      },
      ...verdict,
      unpairedMedianDeltaP50,
      offArmSpreadMs,
      offP50,
      onP50,
      offP95: offWindows.map((w) => roundMs(w.report.cpuTotalMs.p95)),
      onP95: onWindows.map((w) => roundMs(w.report.cpuTotalMs.p95)),
      offP99: offWindows.map((w) => roundMs(w.report.cpuTotalMs.p99)),
      onP99: onWindows.map((w) => roundMs(w.report.cpuTotalMs.p99)),
      gpuOffP50: offWindows.map((w) => roundMs(w.report.gpuMs.p50)),
      gpuOnP50: onWindows.map((w) => roundMs(w.report.gpuMs.p50)),
      abPairs: abPairRecords,
      aaPairs: aaPairRecords,
      probeOff: compactProbeSummary(offWindows[0].probe),
      probeOn: compactProbeSummary(onWindows[0].probe),
      debugRenderer: offWindows[0].probe.debugRenderer,
      windows: [...abWindows, ...aaWindows].map((w) => ({
        label: w.label,
        enabled: w.enabled,
        cpuTotalMs: w.report.cpuTotalMs,
        simMs: w.report.simMs,
        renderSubmitMs: w.report.renderSubmitMs,
        gpuMs: w.report.gpuMs,
        frameIntervalMs: w.report.frameIntervalMs,
        recordedFrames: w.report.recordedFrames,
        warmupFrames: w.report.warmupFrames,
        meanCalls: w.report.meanCalls,
        probe: compactProbeSummary(w.probe),
      })),
    };

    if (testInfo && typeof testInfo.attach === 'function') {
      await testInfo.attach(attachmentName, {
        body: JSON.stringify(evidence, null, 2),
        contentType: 'application/json',
      });
    }

    if (verdict.classification === 'failed') {
      throw new PhoneBenchmarkRegressionError(
        `[${name}] Phone CPU p50 regression: paired median delta ${verdict.deltaP50.toFixed(3)} ms > ${verdict.budgetMs.toFixed(3)} ms budget (clear of noise ${verdict.effectiveNoiseMs.toFixed(3)} ms; threshold ${verdict.regressionClearThresholdMs.toFixed(3)} ms; pairs=${JSON.stringify(verdict.pairDeltasP50)}; aa=${JSON.stringify(verdict.aaDeltasP50)}).`,
        evidence,
      );
    }

    if (verdict.classification === 'inconclusive') {
      throw new PhoneBenchmarkInconclusiveError(
        `[${name}] Phone CPU p50 measurement INCONCLUSIVE (${verdict.inconclusiveReason}): paired median delta ${verdict.deltaP50.toFixed(3)} ms vs ${verdict.budgetMs.toFixed(3)} ms budget (aaMedianAbs=${verdict.aaMedianAbsMs.toFixed(3)} ms, abMad=${verdict.abMadMs.toFixed(3)} ms, ceiling=${verdict.noiseCeilingMs.toFixed(3)} ms; pairs=${JSON.stringify(verdict.pairDeltasP50)}; aa=${JSON.stringify(verdict.aaDeltasP50)}).`,
        evidence,
      );
    }

    return evidence;
  } catch (error) {
    if (!evidence && testInfo?.attach) {
      await testInfo.attach(attachmentName, {
        body: JSON.stringify({ name, revision: readGitHeadSha(), error: error.message,
          input: { throttleRate, warmupFrames, sampleFrames, pairs, aaPairs, budgetMs }, windows: captured }),
        contentType: 'application/json',
      });
    }
    throw error;
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {});
    await cdp.detach().catch(() => {});
  }
}
