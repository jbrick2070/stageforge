// Run the packaged-app startup proof against a freshly packaged executable and fail unless it EXECUTED and passed.
// A skipped case (for example a missing executable variable) is a failure here, never a green result.
// Usage: node scripts/run-packaged-startup.mjs <path-to-packaged-executable>
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { visitReport } from './lib/pw-report.mjs';

const GREP = 'P4 packaged desktop opens on Desk';

export function verifyPackagedReport(report) {
  const outcomes = [];
  visitReport(report, (key, test) => outcomes.push({ key, status: test.status, results: test.results?.map(({ status }) => status) ?? [] }));
  if (outcomes.length !== 1) throw new Error(`Expected exactly one packaged startup case, found ${outcomes.length}.`);
  const [{ key, status }] = outcomes;
  if (status !== 'expected') throw new Error(`Packaged startup case did not execute and pass (${status}): ${key}`);
  return key;
}

if (process.argv[1]?.endsWith('run-packaged-startup.mjs')) {
  const executable = process.argv[2] && path.resolve(process.argv[2]);
  if (!executable || !existsSync(executable)) {
    console.error(`Packaged executable not found: ${process.argv[2] ?? '(missing argument)'}`);
    process.exit(1);
  }
  const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
  const reportDir = 'test-results/packaged';
  const reportFile = path.join(reportDir, 'startup.json');
  rmSync(reportDir, { recursive: true, force: true });
  mkdirSync(reportDir, { recursive: true });
  const { status, error } = spawnSync(process.execPath, [
    cli, 'test', '-c', 'playwright.desktop.config.mjs', '--grep', GREP, '--reporter=list,json',
  ], {
    stdio: 'inherit',
    env: { ...process.env, STAGEFORGE_DESKTOP_EXE: executable, PLAYWRIGHT_JSON_OUTPUT_NAME: reportFile },
  });
  if (error) console.error(error.message);
  if (status !== 0) process.exit(status ?? 1);
  try {
    console.log(`Packaged startup executed and passed: ${verifyPackagedReport(JSON.parse(readFileSync(reportFile, 'utf8')))}`);
  } catch (failure) {
    console.error(failure.message);
    process.exit(1);
  }
}
