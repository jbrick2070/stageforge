import { spawnSync } from 'node:child_process';

const npm = process.env.npm_execpath;
if (!npm) {
  console.error('Run this gate through npm run gate:<fast|wave|nightly>.');
  process.exit(1);
}

function run(args, env = process.env) {
  console.log(`\n> npm ${args.join(' ')}`);
  // Call the npm CLI with Node so this works without platform-specific shell shims.
  const { status, signal, error } = spawnSync(process.execPath, [npm, ...args], { env, stdio: 'inherit' });
  if (error) console.error(error.message);
  if (signal) console.error(`Command stopped by ${signal}.`);
  if (status !== 0) process.exit(status ?? 1);
}

const productionHardware = { ...process.env, PW_PRODUCTION: '1', PW_HARDWARE: '1' };
const developmentSwiftShader = { ...process.env, PW_PRODUCTION: '0', PW_HARDWARE: '0' };
const browser = ['exec', '--', 'playwright', 'test'];

switch (process.argv[2]) {
  case 'fast':
    run(['test']);
    run(['run', 'build']);
    run([...browser, '--grep', '@safety', '--workers=4'], productionHardware);
    break;
  case 'wave':
    run(['run', 'build']);
    run([...browser, '--grep-invert', '@serial-perf', '--workers=4'], productionHardware);
    run([...browser, '--grep', '@serial-perf', '--workers=1'], productionHardware);
    run(['run', 'desktop:prepare']);
    run(['run', 'test:desktop']);
    break;
  case 'nightly':
    run([...browser, '--workers=1', '--retries=1'], developmentSwiftShader);
    break;
  default:
    console.error(`Unknown gate: ${process.argv[2] ?? '(missing)'}`);
    process.exitCode = 1;
}
