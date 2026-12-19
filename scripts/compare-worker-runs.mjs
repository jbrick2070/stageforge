// Per-test disagreement between two Playwright JSON runs of the same candidate (for example four versus one worker).
// A test that passes in one run and fails in the other is an instability finding, not noise to be retried away.
// Usage: node scripts/compare-worker-runs.mjs <runA.json> <runB.json>
import { readFileSync } from 'node:fs';
import { executedCases } from './lib/pw-report.mjs';

export function compareRuns(a, b) {
  const outcome = (cases, key) => {
    const results = cases.get(key);
    if (!results) return 'missing';
    const statuses = new Set(results.map(({ status }) => status));
    return statuses.size === 1 ? [...statuses][0] : [...statuses].sort().join('+');
  };
  const disagreements = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const left = outcome(a, key);
    const right = outcome(b, key);
    const good = (status) => status === 'passed' || status === 'skipped';
    if (left !== right && !(good(left) && good(right) && left === right)) disagreements.push({ key, left, right });
  }
  return disagreements.sort((x, y) => x.key.localeCompare(y.key));
}

if (process.argv[1]?.endsWith('compare-worker-runs.mjs')) {
  const [first, second] = process.argv.slice(2);
  if (!first || !second) {
    console.error('Usage: compare-worker-runs.mjs <runA.json> <runB.json>');
    process.exit(2);
  }
  const load = (file) => executedCases(JSON.parse(readFileSync(file, 'utf8')));
  const disagreements = compareRuns(load(first), load(second));
  for (const { key, left, right } of disagreements) console.error(`DISAGREE ${key}: ${first}=${left} ${second}=${right}`);
  console.log(`${disagreements.length} per-test disagreement(s) between ${first} and ${second}`);
  process.exit(disagreements.length ? 1 : 0);
}
