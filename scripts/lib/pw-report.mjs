// Shared reading of Playwright JSON reports: one key format for discovery and execution.

/** Visit every test in a JSON report. `visit(key, test, spec)` receives `file > [project >] title`. */
export function visitReport(report, visit) {
  function walk(suite, parents) {
    const path = [...parents, suite.title];
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        visit([...path, test.projectName, spec.title].filter(Boolean).join(' > '), test, spec);
      }
    }
    for (const child of suite.suites ?? []) walk(child, path);
  }
  for (const suite of report.suites) walk(suite, []);
}

/** Final status of each executed test: `passed`, `failed`, `skipped`, ... plus skip annotations. */
export function executedCases(report) {
  const cases = new Map();
  visitReport(report, (key, test) => {
    const results = test.results ?? [];
    const last = results.at(-1)?.status ?? 'not-run';
    const flaky = test.status === 'flaky';
    const skipReason = test.annotations?.find((note) => note.type === 'skip')?.description ?? '';
    const entry = cases.get(key) ?? [];
    entry.push({ status: flaky ? 'flaky' : test.status === 'skipped' ? 'skipped' : last, skipReason, attempts: results.length });
    cases.set(key, entry);
  });
  return cases;
}

/** Parse the reviewed safety receipt into section -> case keys. */
export function parseReceipt(text) {
  const sections = {};
  let current;
  for (const line of text.replaceAll('\r\n', '\n').split('\n')) {
    const header = /^\[(.+)\]$/.exec(line);
    if (header) current = sections[header[1]] = [];
    else if (line && current) current.push(line);
  }
  return sections;
}
