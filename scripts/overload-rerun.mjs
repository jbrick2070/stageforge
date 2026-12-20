import { executedCases } from './lib/pw-report.mjs';

export const OVERLOAD_RERUN_MAX = 35;

/**
 * Decide whether a failed 4-worker Playwright run should be rerun singly with `--last-failed`.
 * @param {{ status?: string, failedTests?: unknown } | null} lastRun
 * @param {number} [max]
 * @returns {{ rerun: boolean, count: number, reason: string }}
 */
export function decideOverloadRerun(lastRun, max = OVERLOAD_RERUN_MAX) {
  if (!lastRun || typeof lastRun !== 'object') {
    return { rerun: false, count: 0, reason: 'no last-run record' };
  }
  const hasList = Array.isArray(lastRun.failedTests);
  const count = hasList ? lastRun.failedTests.length : 0;
  if (lastRun.status !== 'failed') {
    return { rerun: false, count, reason: `last run was ${lastRun.status}` };
  }
  if (!hasList || count === 0) {
    return { rerun: false, count: 0, reason: 'no failed tests recorded' };
  }
  if (count > max) {
    return { rerun: false, count, reason: `${count} failures is over the limit of ${max}` };
  }
  return { rerun: true, count, reason: `${count} failed at four workers` };
}

/**
 * Summarise a Playwright JSON rerun report into `{ name, passed }` entries.
 * Returns an empty array when the report has no `suites` array.
 * @param {{ suites?: unknown } | null | undefined} report
 * @returns {Array<{ name: string, passed: boolean }>}
 */
export function rerunResults(report) {
  if (!report || !Array.isArray(report.suites)) return [];
  const results = [];
  for (const [name, entries] of executedCases(report)) {
    results.push({ name, passed: entries.every((entry) => entry.status === 'passed') });
  }
  return results;
}
