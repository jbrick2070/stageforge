// Account for every discovered @safety case: it must have PASSED in at least one execution mode
// (production browser, development probe browser, desktop, packaged). A skip is only accepted when
// the mode that owns the case is explicitly deferred; anything else fails the gate.
//
// Usage: node scripts/check-executed-safety.mjs --report=<name>=<file>... [--defer-packaged]
import { existsSync, readFileSync } from 'node:fs';
import { executedCases, parseReceipt } from './lib/pw-report.mjs';

const receipt = new URL('../docs/receipts/sprint-69-safety.txt', import.meta.url);
const PACKAGED_SKIP = /installed StageForge executable/i;

export function accountForSafety({ discovered, modes, deferPackaged = false }) {
  const passed = new Set();
  const notes = new Map();
  const flaky = [];
  for (const [mode, cases] of Object.entries(modes)) {
    for (const [key, results] of cases) {
      for (const { status, skipReason, attempts } of results) {
        if (status === 'passed') passed.add(key);
        else if (status === 'flaky') { passed.add(key); flaky.push(`${key} (${mode}, ${attempts} attempts)`); }
        else notes.set(key, [...(notes.get(key) ?? []), { mode, status, skipReason }]);
      }
    }
  }
  const deferred = [];
  const unaccounted = [];
  for (const key of discovered) {
    if (passed.has(key)) continue;
    const seen = notes.get(key) ?? [];
    if (deferPackaged && seen.length && seen.every(({ status, skipReason }) => status === 'skipped' && PACKAGED_SKIP.test(skipReason))) {
      deferred.push(key);
      continue;
    }
    unaccounted.push({ key, seen });
  }
  return { unaccounted, deferred, flaky, passed: discovered.filter((key) => passed.has(key)).length };
}

function main() {
  const modes = {};
  for (const arg of process.argv.slice(2)) {
    const match = /^--report=([^=]+)=(.+)$/.exec(arg);
    if (!match) continue;
    if (!existsSync(match[2])) {
      console.error(`Missing ${match[1]} report ${match[2]}; the gate cannot account for its safety cases.`);
      process.exit(1);
    }
    modes[match[1]] = executedCases(JSON.parse(readFileSync(match[2], 'utf8')));
  }
  if (!Object.keys(modes).length) {
    console.error('No --report=<mode>=<file> arguments.');
    process.exit(1);
  }
  const discovered = Object.values(parseReceipt(readFileSync(receipt, 'utf8'))).flat();
  const result = accountForSafety({ discovered, modes, deferPackaged: process.argv.includes('--defer-packaged') });
  console.log(`safety accounting: ${result.passed}/${discovered.length} passed in ${Object.keys(modes).join(', ')}`);
  for (const key of result.deferred) console.log(`  deferred to packaged mode (CI packaging job): ${key}`);
  for (const entry of result.flaky) console.log(`  FLAKY (passed on retry): ${entry}`);
  if (result.unaccounted.length) {
    for (const { key, seen } of result.unaccounted) {
      console.error(`  UNACCOUNTED ${key}: ${seen.map(({ mode, status, skipReason }) => `${mode}=${status}${skipReason ? ` (${skipReason})` : ''}`).join(', ') || 'never executed'}`);
    }
    process.exit(1);
  }
}

if (process.argv[1]?.endsWith('check-executed-safety.mjs')) main();
