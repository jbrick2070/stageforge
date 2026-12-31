import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { cpus } from 'node:os';
import { performance } from 'node:perf_hooks';
import setupBrowserSources from '../tests/support/browser-source-setup.mjs';
import { decideOverloadRerun, productionBrowserWorkers, rerunResults } from './overload-rerun.mjs';

const gate = process.argv[2];
const extraArgs = process.argv.slice(3);

// Unit suites with strict sub-second CPU wall-clock budgets (< 300 ms / < 1000 ms) run serially before the
// parallel cohort so unrelated Vite SSR workers never distort their timing measurements. Run `f6-lagoon`
// first (tightest < 300 ms 6-key Lagoon compile budget) before `f4-drones` allocates large ZIP-bomb fixtures.
const SERIAL_UNIT_FILES = [
  'tests/f6-lagoon.test.mjs',
  'tests/f4-drones.test.mjs',
];

if (gate === 'unit') {
  const serialSet = new Set(SERIAL_UNIT_FILES);
  const allFiles = [
    ...readdirSync('tests')
      .filter((name) => name.endsWith('.test.mjs'))
      .sort()
      .map((name) => `tests/${name}`),
    'tests/packaging/detailed-humans.test.mjs',
  ];
  const parallelFiles = allFiles.filter((file) => !serialSet.has(file));
  const serialFiles = SERIAL_UNIT_FILES.filter((file) => allFiles.includes(file));
  // Keeps test processes from fighting over Vite's dependency cache; see tests/support/vite-unit-shim.mjs.
  const viteDefaults = new URL('../tests/support/vite-unit-defaults.mjs', import.meta.url).href;
  const runNodeTest = (args) => {
    const { status, signal, error } = spawnSync(process.execPath, ['--import', viteDefaults, '--test', ...args], { stdio: 'inherit' });
    if (error) {
      console.error(error.message);
      return 1;
    }
    if (signal) {
      console.error(`Unit tests stopped by ${signal}.`);
      return 1;
    }
    return status ?? 1;
  };
  let code = serialFiles.length > 0 ? runNodeTest(['--test-concurrency=1', ...serialFiles]) : 0;
  if (code === 0 && parallelFiles.length > 0) {
    code = runNodeTest(parallelFiles);
  }
  process.exit(code);
}

const npm = process.env.npm_execpath;
if (!npm) {
  console.error('Run this gate through npm run gate:<fast|wave|ship|nightly>.');
  process.exit(1);
}

let listOnly = false;
function parseFromFlag(args) {
  let fromStep = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--list') {
      listOnly = true;
    } else if (arg === '--from') {
      fromStep = args[i + 1] ?? '';
      i += 1;
    } else if (arg.startsWith('--from=')) {
      fromStep = arg.slice('--from='.length);
    } else {
      console.error(`Unknown gate option: ${arg}`);
      process.exit(1);
    }
  }
  return fromStep;
}

function formatSeconds(ms) {
  return `${(ms / 1000).toFixed(1)}s`;
}

function runNpm(args, env = process.env) {
  console.log(`\n> npm ${args.join(' ')}`);
  // Call the npm CLI with Node so this works without platform-specific shell shims.
  const { status, signal, error } = spawnSync(process.execPath, [npm, ...args], { env, stdio: 'inherit' });
  if (error) {
    console.error(error.message);
    return 1;
  }
  if (signal) {
    console.error(`Command stopped by ${signal}.`);
    return 1;
  }
  return status ?? 1;
}

// Restrict only the serial browser process tree on the measured hybrid CPU.
// Other hosts (and parallel workers, unit tests and Electron) keep their normal affinity.
function runSerialBrowser(args, env) {
  const processors = cpus();
  if (process.platform !== 'win32' || env.COMPUTERNAME?.toUpperCase() !== 'IDREAM' ||
      processors.length !== 24 || !processors[0].model.includes('275HX')) {
    return runNpm(args, env);
  }
  console.log('[serial] iDream 275HX performance cores, affinity 0xC03C03');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '(Get-Process -Id $PID).ProcessorAffinity = 0xC03C03',
    '$argv = ConvertFrom-Json $env:STAGEFORGE_SERIAL_ARGS',
    '& $env:STAGEFORGE_NODE $env:npm_execpath @argv',
    'exit $LASTEXITCODE',
  ].join('\n');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    stdio: 'inherit',
    env: { ...env, STAGEFORGE_NODE: process.execPath, STAGEFORGE_SERIAL_ARGS: JSON.stringify(args) },
  });
  if (result.error) console.error(result.error.message);
  return result.status ?? 1;
}

function runNode(scriptPath, args = [], env = process.env) {
  console.log(`\n> node ${[scriptPath, ...args].join(' ')}`);
  const { status, signal, error } = spawnSync(process.execPath, [scriptPath, ...args], { env, stdio: 'inherit' });
  if (error) {
    console.error(error.message);
    return 1;
  }
  if (signal) {
    console.error(`Command stopped by ${signal}.`);
    return 1;
  }
  return status ?? 1;
}

const productionHardware = { ...process.env, PW_PRODUCTION: '1', PW_HARDWARE: '1' };
const developmentSwiftShader = { ...process.env, PW_PRODUCTION: '0', PW_HARDWARE: '0' };
// Probe-only cases skip in production builds, so the same candidate also runs in development with a hardware GPU.
const developmentHardware = (env) => ({ ...env, PW_PRODUCTION: '0', PW_HARDWARE: '1' });
const browser = ['exec', '--', 'playwright', 'test'];

// Every Playwright step also writes a JSON report so skips and per-mode outcomes can be accounted for afterwards.
// Outside test-results/: Playwright empties its outputDir at the start of every run, which erased earlier stages' reports.
const REPORT_DIR = 'gate-reports';
const reportFile = (name) => `${REPORT_DIR}/${name}.json`;
const withReport = (env, name) => ({ ...env, PLAYWRIGHT_JSON_OUTPUT_NAME: reportFile(name) });
const reporters = ['--reporter=list,json'];

async function runPipeline(steps, fromStep) {
  let startIndex = 0;
  if (fromStep !== null) {
    startIndex = steps.findIndex((step) => step.name === fromStep);
    if (startIndex === -1) {
      const valid = steps.map((step) => step.name).join(', ');
      console.error(`Unknown --from step "${fromStep}". Valid steps: ${valid}`);
      process.exit(1);
    }
  }

  const activeSteps = steps.slice(startIndex);
  // Stale reports from an earlier run would let a skipped step look executed.
  if (fromStep === null) rmSync(REPORT_DIR, { recursive: true, force: true });
  mkdirSync(REPORT_DIR, { recursive: true });
  const timings = [];
  const totalStart = performance.now();
  let cleanupSharedSources = null;
  let sharedSourceDir = null;

  const cleanupSyncOnSignal = (signal) => {
    if (sharedSourceDir) {
      try {
        rmSync(sharedSourceDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup failure on abrupt signal exit.
      }
      sharedSourceDir = null;
    }
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.on('SIGINT', cleanupSyncOnSignal);
  process.on('SIGTERM', cleanupSyncOnSignal);

  try {
    for (const step of activeSteps) {
      if (step.usesSharedBrowserSources && !sharedSourceDir) {
        const setupStart = performance.now();
        console.log('\n> Preparing shared browser source fixtures (once for all Playwright cohorts)');
        const previousNodeEnv = process.env.NODE_ENV;
        delete process.env.PW_BROWSER_SOURCE_DIR;
        try {
          cleanupSharedSources = await setupBrowserSources();
          sharedSourceDir = process.env.PW_BROWSER_SOURCE_DIR ?? null;
        } finally {
          if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
          else process.env.NODE_ENV = previousNodeEnv;
        }
        const elapsed = performance.now() - setupStart;
        timings.push({ name: 'browser-sources', ms: elapsed });
        console.log(`[browser-sources] ready in ${formatSeconds(elapsed)}`);
      }

      const stepStart = performance.now();
      const env = step.usesSharedBrowserSources && sharedSourceDir
        ? { ...productionHardware, PW_BROWSER_SOURCE_DIR: sharedSourceDir }
        : step.env ?? process.env;
      const code = step.run(env);
      const elapsed = performance.now() - stepStart;
      timings.push({ name: step.name, ms: elapsed });
      if (code !== 0) {
        console.error(`\n[${step.name}] FAILED after ${formatSeconds(elapsed)}`);
        process.exitCode = code;
        return;
      }
      console.log(`[${step.name}] passed in ${formatSeconds(elapsed)}`);
    }
  } finally {
    process.off('SIGINT', cleanupSyncOnSignal);
    process.off('SIGTERM', cleanupSyncOnSignal);
    if (cleanupSharedSources) {
      await cleanupSharedSources().catch(() => {});
      sharedSourceDir = null;
      delete process.env.PW_BROWSER_SOURCE_DIR;
    }
  }

  const totalElapsed = performance.now() - totalStart;
  console.log('\n=== Gate Timing Summary ===');
  for (const entry of timings) {
    console.log(`  ${entry.name.padEnd(18)} ${formatSeconds(entry.ms)}`);
  }
  console.log(`  ${'TOTAL'.padEnd(18)} ${formatSeconds(totalElapsed)}`);
}

const checkBundleStep = {
  name: 'bundle',
  run: (env) => {
    if (!existsSync('scripts/check-bundle.mjs')) {
      console.error('Missing required bundle guard: scripts/check-bundle.mjs');
      return 1;
    }
    return runNode('scripts/check-bundle.mjs', [], env);
  },
};

const devProbeStep = {
  name: 'dev-probe',
  usesSharedBrowserSources: true,
  run: (env) => runNpm(
    [...browser, '--grep', '@dev-probe', '--workers=4', ...reporters],
    withReport(developmentHardware(env), 'dev-probe'),
  ),
};

const unifiedShipSteps = [
  { name: 'typecheck', run: (env) => runNpm(['run', 'typecheck'], env) },
  { name: 'unit', run: (env) => runNpm(['test'], env) },
  { name: 'build', run: (env) => runNpm(['run', 'build:web'], env) },
  checkBundleStep,
  {
    name: 'browser',
    usesSharedBrowserSources: true,
    run: (env) => {
      const { workers, reason } = productionBrowserWorkers({ gate, platform: process.platform, env });
      console.log(`[browser] ${workers} workers (${reason})`);
      return runNpm([...browser, '--grep-invert', '@serial-perf', `--workers=${workers}`, ...reporters], withReport(env, 'browser'));
    },
  },
  // Probe-only cases skip in the production build above; they execute here, selected by the shared tag.
  devProbeStep,
  {
    name: 'perf',
    usesSharedBrowserSources: true,
    run: (env) => {
      const other = runSerialBrowser([
        ...browser, '--grep', '@serial-perf', '--grep-invert', '@phone-benchmark', '--workers=1', ...reporters,
      ], withReport(env, 'perf'));
      // Use a fresh Chrome process after the heavier serial scenes. Keep the
      // paired phone measurements and the deliberate regression together.
      const phone = runSerialBrowser([
        ...browser, '--grep', '(?=.*@serial-perf)(?=.*@phone-benchmark)', '--workers=1',
        '--output=test-results/phone-benchmark', ...reporters,
      ], withReport(env, 'phone'));
      return other || phone;
    },
  },
  {
    name: 'qa-browser',
    // Supplied audit checks (node:test) against the production preview built by the `build` step.
    run: (env) => runNode('--test', ['tests/qa/browser-checks.mjs'], env),
  },
  {
    name: 'desktop',
    run: (env) => {
      const prepCode = runNpm(['run', 'desktop:prepare:built'], env);
      if (prepCode !== 0) return prepCode;
      const suite = runNpm(['run', 'test:desktop', '--', ...reporters], withReport(env, 'desktop'));
      // The supplied desktop checks drive the staged app that desktop:prepare:built just produced.
      return suite || runNode('--test', ['tests/qa/desktop-checks.mjs'], env);
    },
  },
  {
    name: 'safety-accounting',
    // Packaged-executable cases run in the CI packaging jobs (scripts/run-packaged-startup.mjs); the staged-app gate defers them.
    run: (env) => runNode('scripts/check-executed-safety.mjs', [
      ...['browser', 'dev-probe', 'perf', 'phone', 'desktop'].map((name) => `--report=${name}=${reportFile(name)}`),
      '--defer-packaged',
    ], env),
  },
];

function readJsonOrNull(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function runBrowserWithOverloadRerun(stepName, args, env) {
  const lastRunPath = 'test-results/.last-run.json';
  rmSync(lastRunPath, { force: true });
  const firstCode = runNpm([...args, '--workers=4'], env);
  if (firstCode === 0) return 0;

  const lastRun = readJsonOrNull(lastRunPath);
  const { rerun, count, reason } = decideOverloadRerun(lastRun);
  if (!rerun) {
    console.log(`[${stepName} overload-rerun] FAILED: not rerun, ${reason}`);
    return firstCode;
  }

  const rerunName = `${stepName}-overload-rerun`;
  const rerunReportPath = reportFile(rerunName);
  rmSync(rerunReportPath, { force: true });
  console.log(`[${stepName} overload-rerun] ready: ${count} failed at four workers, rerunning alone`);
  const rerunCode = runSerialBrowser(
    [...args, '--last-failed', '--workers=1', ...reporters],
    withReport(env, rerunName),
  );
  const report = readJsonOrNull(rerunReportPath);
  const results = rerunResults(report);
  if (!report || results.length === 0) {
    console.log(`[${stepName} overload-rerun] FAILED: no rerun results`);
    return 1;
  }
  for (const entry of results) {
    if (entry.passed) {
      console.log(`[${stepName} overload-rerun] passed alone: ${entry.name}`);
    } else {
      console.log(`[${stepName} overload-rerun] FAILED again: ${entry.name}`);
    }
  }
  return rerunCode;
}

const fastSteps = [
  { name: 'typecheck', run: (env) => runNpm(['run', 'typecheck'], env) },
  { name: 'unit', run: (env) => runNpm(['test'], env) },
  { name: 'build', run: (env) => runNpm(['run', 'build:web'], env) },
  checkBundleStep,
  {
    name: 'safety',
    usesSharedBrowserSources: true,
    run: (env) => runBrowserWithOverloadRerun(
      'safety',
      [...browser, '--grep', '@safety', '--grep-invert', '@serial-perf'],
      env,
    ),
  },
  { ...devProbeStep, name: 'safety-dev-probe', run: (env) => runBrowserWithOverloadRerun(
    'safety-dev-probe',
    [...browser, '--grep', '(?=.*@safety)(?=.*@dev-probe)'],
    developmentHardware(env),
  ) },
  {
    name: 'safety-serial',
    usesSharedBrowserSources: true,
    run: (env) => runSerialBrowser([...browser, '--grep', '(?=.*@safety)(?=.*@serial-perf)', '--workers=1'], env),
  },
];

const nightlySteps = [
  {
    name: 'nightly',
    env: developmentSwiftShader,
    run: (env) => runNpm([...browser, '--workers=1', '--retries=1'], env),
  },
];

// Same candidate, four workers then one: any test whose outcome differs between the runs is reported by name.
const parityHeld = [...browser, '--grep-invert', '@serial-perf', ...reporters];
const parityMatrixSteps = [
  { name: 'parity-4-workers', usesSharedBrowserSources: true, run: (env) => runNpm([...parityHeld, '--workers=4'], withReport(env, 'parity-4')) },
  { name: 'parity-1-worker', usesSharedBrowserSources: true, run: (env) => runNpm([...parityHeld, '--workers=1'], withReport(env, 'parity-1')) },
  {
    name: 'parity-compare',
    run: (env) => runNode('scripts/compare-worker-runs.mjs', [reportFile('parity-4'), reportFile('parity-1')], env),
  },
];

const fromStep = parseFromFlag(extraArgs);
if (listOnly) {
  // Dry run: print the ordered step names so gate composition can be verified without running anything.
  const pipelines = { fast: fastSteps, wave: unifiedShipSteps, ship: unifiedShipSteps, nightly: nightlySteps, parity: parityMatrixSteps };
  if (!pipelines[gate]) {
    console.error(`Unknown gate: ${gate ?? '(missing)'}`);
    process.exit(1);
  }
  console.log(JSON.stringify(pipelines[gate].map((step) => step.name)));
  process.exit(0);
}
if (gate === 'wave' || gate === 'fast' || gate === 'ship') {
  const inventory = runNode('scripts/check-safety-inventory.mjs');
  if (inventory !== 0) process.exit(inventory);
}

switch (gate) {
  case 'fast':
    await runPipeline(fastSteps, fromStep);
    break;
  case 'wave':
  case 'ship':
    await runPipeline(unifiedShipSteps, fromStep);
    break;
  case 'nightly':
    await runPipeline(nightlySteps, fromStep);
    break;
  case 'parity':
    await runPipeline(parityMatrixSteps, fromStep);
    break;
  default:
    console.error(`Unknown gate: ${gate ?? '(missing)'}`);
    process.exitCode = 1;
}
