import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { cpus } from 'node:os';
import { performance } from 'node:perf_hooks';
import setupBrowserSources from '../tests/support/browser-source-setup.mjs';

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

function parseFromFlag(args) {
  let fromStep = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--from') {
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
const browser = ['exec', '--', 'playwright', 'test'];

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

const unifiedShipSteps = [
  { name: 'typecheck', run: (env) => runNpm(['run', 'typecheck'], env) },
  { name: 'unit', run: (env) => runNpm(['test'], env) },
  { name: 'build', run: (env) => runNpm(['run', 'build:web'], env) },
  checkBundleStep,
  {
    name: 'browser',
    usesSharedBrowserSources: true,
    run: (env) => runNpm([...browser, '--grep-invert', '@serial-perf', '--workers=4'], env),
  },
  {
    name: 'perf',
    usesSharedBrowserSources: true,
    run: (env) => {
      const other = runSerialBrowser([
        ...browser, '--grep', '@serial-perf', '--grep-invert', '@phone-benchmark', '--workers=1',
      ], env);
      // Use a fresh Chrome process after the heavier serial scenes. Keep the
      // paired phone measurements and the deliberate regression together.
      const phone = runSerialBrowser([
        ...browser, '--grep', '(?=.*@serial-perf)(?=.*@phone-benchmark)', '--workers=1',
        '--output=test-results/phone-benchmark',
      ], env);
      return other || phone;
    },
  },
  {
    name: 'desktop',
    run: (env) => {
      const prepCode = runNpm(['run', 'desktop:prepare:built'], env);
      if (prepCode !== 0) return prepCode;
      return runNpm(['run', 'test:desktop'], env);
    },
  },
];

const fastSteps = [
  { name: 'typecheck', run: (env) => runNpm(['run', 'typecheck'], env) },
  { name: 'unit', run: (env) => runNpm(['test'], env) },
  { name: 'build', run: (env) => runNpm(['run', 'build:web'], env) },
  checkBundleStep,
  {
    name: 'safety',
    usesSharedBrowserSources: true,
    run: (env) => runNpm([...browser, '--grep', '@safety', '--grep-invert', '@serial-perf', '--workers=4'], env),
  },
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

const fromStep = parseFromFlag(extraArgs);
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
  default:
    console.error(`Unknown gate: ${gate ?? '(missing)'}`);
    process.exitCode = 1;
}
