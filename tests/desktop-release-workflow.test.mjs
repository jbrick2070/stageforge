import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const workflowPath = path.join(root, '.github', 'workflows', 'desktop-release.yml');
const checklistPath = path.join(root, 'docs', 'release-checklist.md');

function unquoteYamlScalar(raw) {
  const s = raw.trim();
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return s.slice(1, -1);
  }
  if (s.startsWith('[') && s.endsWith(']')) {
    return s
      .slice(1, -1)
      .split(',')
      .map((item) => unquoteYamlScalar(item))
      .filter((item) => item.length > 0);
  }
  if (s === 'true') return true;
  if (s === 'false') return false;
  return s;
}

/**
 * Deterministic zero-dependency parser for `.github/workflows/desktop-release.yml`.
 * Rejects tab indentation and parses top-level scalar/map blocks, `jobs.<id>` headers,
 * nested mapping blocks (`permissions`, `concurrency`, `outputs`), and `steps` lists
 * (including `with:`, `env:`, and `|` literal block scalars).
 */
function parseWorkflowYaml(text) {
  const lf = text.replace(/\r\n/g, '\n');
  const rawLines = lf.split('\n');

  const isIgnorable = (line) => line.trim() === '' || /^\s*#/.test(line);
  const indentOf = (line, lineNum = 0) => {
    assert.ok(!/^\s*\t/.test(line), `Tab indentation on line ${lineNum}`);
    return line.match(/^ */)[0].length;
  };

  const parseBlockScalar = (startIdx, blockIndent) => {
    const out = [];
    let i = startIdx;
    while (i < rawLines.length) {
      const line = rawLines[i];
      if (line === '') {
        out.push('');
        i += 1;
        continue;
      }
      const leadingSpaces = line.match(/^ */)[0].length;
      if (leadingSpaces < blockIndent) {
        assert.ok(!/^\s*\t/.test(line), `Tab indentation on line ${i + 1}`);
        break;
      }
      out.push(line.slice(blockIndent));
      i += 1;
    }
    return { value: `${out.join('\n').replace(/\n+$/, '')}\n`, nextIdx: i };
  };

  const parseFlatMap = (startIdx, mapIndent) => {
    const map = {};
    let i = startIdx;
    while (i < rawLines.length) {
      const line = rawLines[i];
      if (isIgnorable(line)) {
        i += 1;
        continue;
      }
      const ind = indentOf(line);
      if (ind < mapIndent) break;
      assert.equal(ind, mapIndent, `Unexpected map indentation on line ${i + 1}: ${line}`);
      const m = /^([A-Za-z0-9_.-]+):(?:\s*(.*))?$/.exec(line.trim());
      assert.ok(m, `Malformed mapping line ${i + 1}: ${line}`);
      const [, key, rest = ''] = m;
      if (rest === '|') {
        const block = parseBlockScalar(i + 1, mapIndent + 2);
        map[key] = block.value;
        i = block.nextIdx;
      } else {
        map[key] = unquoteYamlScalar(rest);
        i += 1;
      }
    }
    return { map, nextIdx: i };
  };

  const parseSteps = (startIdx, listIndent) => {
    const steps = [];
    let i = startIdx;
    while (i < rawLines.length) {
      const line = rawLines[i];
      if (isIgnorable(line)) {
        i += 1;
        continue;
      }
      const ind = indentOf(line);
      if (ind < listIndent) break;
      assert.equal(ind, listIndent, `Unexpected step list indentation on line ${i + 1}`);
      assert.ok(line.slice(listIndent).startsWith('- '), `Expected '- ' step item on line ${i + 1}`);

      const step = {};
      const firstEntry = line.slice(listIndent + 2);
      const fm = /^([A-Za-z0-9_.-]+):(?:\s*(.*))?$/.exec(firstEntry);
      assert.ok(fm, `Malformed step header on line ${i + 1}: ${line}`);
      i += 1;

      if (fm[2] === '|') {
        const block = parseBlockScalar(i, listIndent + 4);
        step[fm[1]] = block.value;
        i = block.nextIdx;
      } else {
        step[fm[1]] = unquoteYamlScalar(fm[2] ?? '');
      }

      const propIndent = listIndent + 2;
      while (i < rawLines.length) {
        const pLine = rawLines[i];
        if (isIgnorable(pLine)) {
          i += 1;
          continue;
        }
        const pInd = indentOf(pLine);
        if (pInd < propIndent) break;
        if (pInd === listIndent && pLine.slice(listIndent).startsWith('- ')) break;
        assert.equal(pInd, propIndent, `Unexpected step property indentation on line ${i + 1}: ${pLine}`);
        const pm = /^([A-Za-z0-9_.-]+):(?:\s*(.*))?$/.exec(pLine.trim());
        assert.ok(pm, `Malformed step property on line ${i + 1}: ${pLine}`);
        const [, pKey, pRest = ''] = pm;
        if (pRest === '|') {
          const block = parseBlockScalar(i + 1, propIndent + 2);
          step[pKey] = block.value;
          i = block.nextIdx;
        } else if (pRest === '') {
          const nested = parseFlatMap(i + 1, propIndent + 2);
          step[pKey] = nested.map;
          i = nested.nextIdx;
        } else {
          step[pKey] = unquoteYamlScalar(pRest);
          i += 1;
        }
      }
      steps.push(step);
    }
    return { steps, nextIdx: i };
  };

  const doc = { jobs: {} };
  let i = 0;
  while (i < rawLines.length) {
    const line = rawLines[i];
    if (isIgnorable(line)) {
      i += 1;
      continue;
    }
    assert.equal(indentOf(line), 0, `Expected top-level key on line ${i + 1}: ${line}`);
    const tm = /^([A-Za-z0-9_.-]+):(?:\s*(.*))?$/.exec(line);
    assert.ok(tm, `Malformed top-level line ${i + 1}: ${line}`);
    const [, topKey, topRest = ''] = tm;
    if (topKey === 'permissions') {
      const nested = parseFlatMap(i + 1, 2);
      doc.permissions = nested.map;
      i = nested.nextIdx;
    } else if (topKey === 'on') {
      // Capture raw trigger section lines to verify workflow_dispatch + tag push triggers remain intact.
      const onLines = [];
      i += 1;
      while (i < rawLines.length && (isIgnorable(rawLines[i]) || indentOf(rawLines[i]) >= 2)) {
        onLines.push(rawLines[i]);
        i += 1;
      }
      doc.onRaw = onLines.join('\n');
    } else if (topKey === 'jobs') {
      i += 1;
      while (i < rawLines.length) {
        if (isIgnorable(rawLines[i])) {
          i += 1;
          continue;
        }
        const jInd = indentOf(rawLines[i]);
        if (jInd < 2) break;
        assert.equal(jInd, 2, `Expected job key at indent 2 on line ${i + 1}`);
        const jm = /^([A-Za-z0-9_-]+):\s*$/.exec(rawLines[i].trim());
        assert.ok(jm, `Malformed job header on line ${i + 1}: ${rawLines[i]}`);
        const jobId = jm[1];
        const job = {};
        i += 1;
        while (i < rawLines.length) {
          if (isIgnorable(rawLines[i])) {
            i += 1;
            continue;
          }
          const fInd = indentOf(rawLines[i]);
          if (fInd < 4) break;
          assert.equal(fInd, 4, `Expected job property at indent 4 on line ${i + 1}: ${rawLines[i]}`);
          const fm = /^([A-Za-z0-9_-]+):(?:\s*(.*))?$/.exec(rawLines[i].trim());
          assert.ok(fm, `Malformed job property on line ${i + 1}: ${rawLines[i]}`);
          const [, fKey, fRest = ''] = fm;
          if (fKey === 'steps') {
            const parsedSteps = parseSteps(i + 1, 6);
            job.steps = parsedSteps.steps;
            i = parsedSteps.nextIdx;
          } else if (fKey === 'strategy') {
            i += 1;
            const stratLines = [];
            while (i < rawLines.length && (isIgnorable(rawLines[i]) || indentOf(rawLines[i]) >= 6)) {
              stratLines.push(rawLines[i]);
              i += 1;
            }
            job.strategyRaw = stratLines.join('\n');
          } else if (fRest === '') {
            const nested = parseFlatMap(i + 1, 6);
            job[fKey] = nested.map;
            i = nested.nextIdx;
          } else {
            job[fKey] = unquoteYamlScalar(fRest);
            i += 1;
          }
        }
        doc.jobs[jobId] = job;
      }
    } else {
      doc[topKey] = unquoteYamlScalar(topRest);
      i += 1;
    }
  }
  return doc;
}

/**
 * Evaluate the restricted GitHub Actions `if:` expression grammar (`==`, `contains(a, b)`, `&&`)
 * directly from the YAML string so changes to `job.if` are genuinely tested.
 */
function evaluateSimpleGithubIf(expr, context) {
  const resolveVal = (token) => {
    const t = token.trim();
    if (t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1);
    if (t === 'github.event_name') return context.event_name;
    if (t === 'github.ref_name') return context.ref_name;
    throw new Error(`Unsupported token in job.if: ${t}`);
  };

  const clauses = expr.split('&&').map((c) => c.trim());
  assert.ok(clauses.length >= 2, `Expected compound && condition, got: ${expr}`);
  return clauses.every((clause) => {
    const eqMatch = /^([A-Za-z0-9_.]+)\s*==\s*('[^']*')$/.exec(clause);
    if (eqMatch) {
      return resolveVal(eqMatch[1]) === resolveVal(eqMatch[2]);
    }
    const containsMatch = /^contains\(\s*([A-Za-z0-9_.]+)\s*,\s*('[^']*')\s*\)$/.exec(clause);
    if (containsMatch) {
      // GitHub Actions `contains()` string comparison is case-insensitive.
      return String(resolveVal(containsMatch[1]))
        .toLowerCase()
        .includes(String(resolveVal(containsMatch[2])).toLowerCase());
    }
    throw new Error(`Unsupported clause in job.if: ${clause}`);
  });
}

function resolveBashExecutable() {
  if (process.platform === 'win32') {
    const candidates = [
      'C:\\Program Files\\Git\\bin\\bash.exe',
      'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }
  for (const candidate of ['/bin/bash', '/usr/bin/bash']) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function toPosixPath(p) {
  if (process.platform !== 'win32') return p;
  const normalized = p.replace(/\\/g, '/');
  const driveMatch = /^([A-Za-z]):\/(.*)$/.exec(normalized);
  if (driveMatch) {
    return `/${driveMatch[1].toLowerCase()}/${driveMatch[2]}`;
  }
  return normalized;
}

test('Sprint 41: desktop-release.yml parses cleanly, preserves both build lanes, and scopes contents:write to preview draft job', () => {
  const raw = readFileSync(workflowPath, 'utf8');
  const doc = parseWorkflowYaml(raw);
  // Also parse a CRLF-normalized copy to verify line-ending independence.
  const crlfDoc = parseWorkflowYaml(raw.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'));
  assert.deepEqual(crlfDoc, doc);

  // 1. Top-level permissions & triggers remain read-only and support both manual and tag pushes.
  assert.deepEqual(doc.permissions, { contents: 'read' });
  assert.match(doc.onRaw, /workflow_dispatch:/);
  assert.match(doc.onRaw, /'v\*-preview\*'/);
  assert.match(doc.onRaw, /'v\[0-9\]\*\.?\[0-9\]\*\.\[0-9\]\*'/);

  // 2. Build lanes (`resolve-lane`, `build-windows`, `build-macos`) keep read-only permissions, fail-closed signing checks,
  //    and matching upload-artifact names.
  assert.deepEqual(Object.keys(doc.jobs), [
    'resolve-lane',
    'build-windows',
    'build-macos',
    'publish-preview-draft',
  ]);
  for (const laneJobId of ['resolve-lane', 'build-windows', 'build-macos']) {
    assert.equal(doc.jobs[laneJobId].permissions, undefined, `${laneJobId} must inherit top-level contents: read`);
  }
  assert.equal(doc.jobs['build-windows'].needs, 'resolve-lane');
  assert.equal(doc.jobs['build-macos'].needs, 'resolve-lane');
  assert.match(doc.jobs['build-macos'].strategyRaw, /arch:\s*\[arm64,\s*x64\]/);

  const winSignGuard = doc.jobs['build-windows'].steps.find((s) => s.name?.includes('Verify signing secrets'));
  const macSignGuard = doc.jobs['build-macos'].steps.find((s) => s.name?.includes('Verify Apple signing'));
  assert.equal(winSignGuard?.if, "needs.resolve-lane.outputs.signed == '1'");
  assert.equal(macSignGuard?.if, "needs.resolve-lane.outputs.signed == '1'");

  const winUpload = doc.jobs['build-windows'].steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
  const macUpload = doc.jobs['build-macos'].steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
  assert.equal(winUpload?.with?.name, 'stageforge-win-x64-${{ needs.resolve-lane.outputs.lane }}');
  assert.equal(macUpload?.with?.name, 'stageforge-mac-${{ matrix.arch }}-${{ needs.resolve-lane.outputs.lane }}');

  // 3. Final job `publish-preview-draft` permissions, dependencies, exact `if:` gate, and action hygiene.
  const job = doc.jobs['publish-preview-draft'];
  assert.ok(job, 'publish-preview-draft job must exist');
  assert.deepEqual(job.permissions, { contents: 'write' });
  assert.deepEqual(job.needs, ['resolve-lane', 'build-windows', 'build-macos']);
  assert.equal(
    job.if,
    "github.event_name == 'push' && contains(github.ref_name, '-preview')",
  );
  assert.deepEqual(job.concurrency, {
    group: 'draft-release-${{ github.ref }}',
    'cancel-in-progress': false,
  });

  // Evaluate the actual parsed `job.if` expression across event/ref combinations.
  assert.equal(evaluateSimpleGithubIf(job.if, { event_name: 'workflow_dispatch', ref_name: 'main' }), false);
  assert.equal(evaluateSimpleGithubIf(job.if, { event_name: 'workflow_dispatch', ref_name: 'v1.6.1-preview.1' }), false);
  assert.equal(evaluateSimpleGithubIf(job.if, { event_name: 'push', ref_name: 'v1.6.1' }), false);
  assert.equal(evaluateSimpleGithubIf(job.if, { event_name: 'push', ref_name: 'v1.6.1-rc.1' }), false);
  assert.equal(evaluateSimpleGithubIf(job.if, { event_name: 'push', ref_name: 'v1.6.1-preview.1' }), true);

  // Every `uses:` in the entire workflow must be an official first-party `actions/*` action (zero third-party actions).
  for (const [jobId, jobDef] of Object.entries(doc.jobs)) {
    for (const step of jobDef.steps ?? []) {
      if (step.uses) {
        assert.match(
          step.uses,
          /^actions\/(checkout|setup-node|upload-artifact|download-artifact)@v\d+$/,
          `Disallowed or third-party action in ${jobId}: ${step.uses}`,
        );
      }
    }
  }
  for (const step of job.steps) {
    if (step.uses) {
      assert.doesNotMatch(step.uses, /^actions\/checkout@/, 'write-token job must not run actions/checkout');
    }
    if (typeof step.run === 'string') {
      assert.ok(
        !step.run.includes('${{'),
        `Step "${step.name}" must pass GitHub expressions through env:, never inline in run:`,
      );
      assert.ok(!/\bgit\s+(push|tag)\b/.test(step.run), `Step "${step.name}" must never push or create git tags`);
      assert.ok(!/draft=false/.test(step.run), `Step "${step.name}" must never publish or un-draft a release`);
      assert.ok(!/-F\s+draft=true/.test(step.run), `Step "${step.name}" must not send PATCH -F draft=true that could un-publish a raced release`);
      assert.ok(!/gh\s+release\s+edit\b/.test(step.run), `Step "${step.name}" must not edit release publish state via gh release edit`);
    }
  }

  const guardStep = job.steps[0];
  assert.equal(guardStep.if, undefined, 'Guard step must never have a conditional if: override');
  assert.equal(guardStep['continue-on-error'], undefined, 'a failed guard must stop the job');
  assert.deepEqual(guardStep.env, {
    EVENT_NAME: '${{ github.event_name }}',
    REF_TYPE: '${{ github.ref_type }}',
    TAG: '${{ github.ref_name }}',
    LANE: '${{ needs.resolve-lane.outputs.lane }}',
    SIGNED: '${{ needs.resolve-lane.outputs.signed }}',
  });

  const downloadStep = job.steps[1];
  assert.equal(downloadStep.uses, 'actions/download-artifact@v4');
  assert.equal(downloadStep.with.pattern, 'stageforge-*-preview');
  assert.equal(downloadStep.with['merge-multiple'], true);
  assert.equal(downloadStep.with.path, 'release-artifacts');

  const attachStep = job.steps[2];
  assert.equal(attachStep.env.GH_TOKEN, '${{ secrets.GITHUB_TOKEN }}');
  assert.equal(attachStep.env.GH_REPO, '${{ github.repository }}');
  assert.equal(attachStep.env.TAG, '${{ github.ref_name }}');
  assert.equal(attachStep.env.COMMIT_SHA, '${{ github.sha }}');
  // Verify parseWorkflowYaml permits literal tabs inside `|` bash block scalars while rejecting leading-tab YAML indentation.
  const tabInScriptDoc = parseWorkflowYaml('jobs:\n  demo:\n    steps:\n      - name: tab-ok\n        run: |\n          \tprintf "a\\tb\\n"\n');
  assert.match(tabInScriptDoc.jobs.demo.steps[0].run, /\tprintf/);
  assert.throws(() => parseWorkflowYaml('jobs:\n\tdemo:\n'), /Tab indentation/);
  assert.match(attachStep.run, /\bgh release create\b/);
  assert.match(attachStep.run, /--draft\b/);
  assert.match(attachStep.run, /--prerelease\b/);
  assert.match(attachStep.run, /--verify-tag\b/);
  assert.match(attachStep.run, /SHA256SUMS\.txt/);
});

test('Sprint 41: publish-preview-draft bash steps execute cleanly across create, clobber, race, and fail-closed scenarios', (t) => {
  const bashExe = resolveBashExecutable();
  if (!bashExe) {
    t.skip('GNU bash executable not available on this host');
    return;
  }

  const doc = parseWorkflowYaml(readFileSync(workflowPath, 'utf8'));
  const steps = doc.jobs['publish-preview-draft'].steps;
  const guardScript = steps[0].run;
  const publishScript = steps[2].run;
  assert.ok(typeof guardScript === 'string' && typeof publishScript === 'string');

  const tmp = mkdtempSync(path.join(os.tmpdir(), 'sf-sprint41-wf-'));
  try {
    const guardFile = path.join(tmp, 'guard.sh');
    const publishFile = path.join(tmp, 'publish.sh');
    writeFileSync(guardFile, guardScript, 'utf8');
    writeFileSync(publishFile, publishScript, 'utf8');

    for (const scriptPath of [guardFile, publishFile]) {
      const syn = spawnSync(bashExe, ['-n', toPosixPath(scriptPath)], { encoding: 'utf8' });
      assert.equal(syn.status, 0, `bash -n failed for ${scriptPath}: ${syn.stderr}`);
    }

    // 1. Step 1 lane/tag/event guard checks.
    const runGuard = (envOverrides) =>
      spawnSync(bashExe, [toPosixPath(guardFile)], {
        cwd: tmp,
        encoding: 'utf8',
        env: {
          ...process.env,
          EVENT_NAME: 'push',
          REF_TYPE: 'tag',
          TAG: 'v1.6.1-preview.1',
          LANE: 'preview',
          SIGNED: '0',
          ...envOverrides,
        },
      });

    const expectGuardRejected = (envOverrides, pattern) => {
      const out = runGuard(envOverrides);
      assert.notEqual(out.status, 0, `Expected guard rejection exit code !== 0 for ${JSON.stringify(envOverrides)}`);
      assert.match(out.stderr, pattern);
    };

    assert.equal(runGuard({}).status, 0);
    expectGuardRejected({ EVENT_NAME: 'workflow_dispatch' }, /outside a tag push/);
    expectGuardRejected({ REF_TYPE: 'branch' }, /outside a tag push/);
    expectGuardRejected({ TAG: 'v1.6.1' }, /non-preview tag/);
    expectGuardRejected({ TAG: 'v1.6.1-PREVIEW.1' }, /non-preview tag/);
    expectGuardRejected({ TAG: 'v1.6.1-preview 1' }, /whitespace or control characters/);
    expectGuardRejected({ LANE: 'signed-release' }, /non-preview lane/);
    expectGuardRejected({ SIGNED: '1' }, /non-preview lane/);

    // 2. Realistic mock `gh` enforcing `--paginate` + `--jq` projection, multi-page listing, API error propagation,
    //    mid-run publish race simulation, and post-upload corruption injection.
    const binDir = path.join(tmp, 'bin');
    mkdirSync(binDir);
    const mockStatePath = path.join(tmp, 'gh-state.json');
    const mockGhJs = path.join(binDir, 'mock-gh.cjs');

    writeFileSync(
      mockGhJs,
      `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const stateFile = process.env.MOCK_GH_STATE;
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const args = process.argv.slice(2);
state.calls.push(args);
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));

if (args[0] === 'api') {
  const methodIdx = args.indexOf('--method');
  const method = methodIdx >= 0 ? args[methodIdx + 1] : 'GET';
  const jqIdx = args.indexOf('--jq');
  const jqExpr = jqIdx >= 0 ? args[jqIdx + 1] : null;
  const hasPaginate = args.includes('--paginate');
  const endpoint = args.find((a, idx) =>
    idx > 0 &&
    !a.startsWith('-') &&
    args[idx - 1] !== '--method' &&
    args[idx - 1] !== '--jq' &&
    args[idx - 1] !== '-F' &&
    args[idx - 1] !== '-f'
  );

  if (method === 'GET' && endpoint && endpoint.includes('/releases?per_page=100')) {
    if (process.env.MOCK_GH_FAIL_LIST === '1') {
      console.error('HTTP 500 from GitHub Releases list');
      save();
      process.exit(1);
    }
    if (!hasPaginate || jqExpr !== '.[] | {id, tag_name, draft, prerelease}') {
      console.error('Expected --paginate and exact --jq projection, got:', { hasPaginate, jqExpr });
      save();
      process.exit(1);
    }
    // Simulate multi-page paginated NDJSON output (one compact projected object per line across pages).
    const pages = [state.releases.slice(0, 1), state.releases.slice(1)];
    for (const page of pages) {
      for (const rel of page) {
        process.stdout.write(JSON.stringify({
          id: rel.id,
          tag_name: rel.tag_name,
          draft: rel.draft,
          prerelease: rel.prerelease,
        }) + '\\n');
      }
    }
    save();
    process.exit(0);
  }

  if (method === 'GET' && endpoint && /\\/releases\\/\\d+$/.test(endpoint)) {
    const id = Number(endpoint.split('/').pop());
    const rel = state.releases.find((r) => r.id === id);
    if (!rel) { save(); process.exit(1); }
    state.detailFetches = (state.detailFetches || 0) + 1;
    if (process.env.MOCK_GH_RACE_PUBLISH_BEFORE_UPLOAD === '1' && state.detailFetches === 1) {
      rel.draft = false;
    }
    const out = structuredClone(rel);
    const corrupt = process.env.MOCK_GH_CORRUPT_POST || '';
    if (state.uploadedOrCreated) {
      if (corrupt === 'not_draft') out.draft = false;
      if (corrupt === 'bad_size' && out.assets[0]) out.assets[0].size -= 1;
      if (corrupt === 'bad_state' && out.assets[0]) out.assets[0].state = 'starter';
      if (corrupt === 'wrong_name' && out.assets[0]) out.assets[0].name = 'unexpected.exe';
    }
    process.stdout.write(JSON.stringify(out) + '\\n');
    save();
    process.exit(0);
  }

  if (method === 'PATCH' && endpoint && /\\/releases\\/\\d+$/.test(endpoint)) {
    const id = Number(endpoint.split('/').pop());
    const rel = state.releases.find((r) => r.id === id);
    if (!rel) { save(); process.exit(1); }
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === '-F' || args[i] === '-f') {
        const kv = args[i + 1] || '';
        const eq = kv.indexOf('=');
        const k = kv.slice(0, eq);
        const v = kv.slice(eq + 1);
        if (k === 'draft') rel.draft = v === 'true';
        else if (k === 'prerelease') rel.prerelease = v === 'true';
        else rel[k] = v;
      }
    }
    process.stdout.write(JSON.stringify(rel) + '\\n');
    save();
    process.exit(0);
  }

  console.error('Unexpected gh api call:', args);
  save();
  process.exit(1);
}

if (args[0] === 'release' && args[1] === 'create') {
  const tag = args[2];
  const isDraft = args.includes('--draft');
  const isPrerelease = args.includes('--prerelease');
  const verifyTag = args.includes('--verify-tag');
  if (!verifyTag) { console.error('Missing --verify-tag'); save(); process.exit(1); }
  let body = '';
  let name = '';
  const files = [];
  for (let i = 3; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--repo') { i += 1; continue; }
    if (a === '--title') { name = args[i + 1] || ''; i += 1; continue; }
    if (a === '--notes') { body = args[i + 1] || ''; i += 1; continue; }
    if (a.startsWith('-')) continue;
    files.push(a);
  }
  const assets = files.map((f) => ({
    name: path.basename(f),
    size: fs.statSync(f).size,
    state: 'uploaded',
  }));
  const postDraft = process.env.MOCK_GH_CORRUPT_POST === 'list_not_draft' ? false : isDraft;
  state.releases.push({
    id: 9001,
    tag_name: tag,
    name,
    body,
    draft: postDraft,
    prerelease: isPrerelease,
    html_url: 'https://github.com/jbrick2070/stageforge/releases/tag/' + tag,
    assets,
  });
  state.uploadedOrCreated = true;
  save();
  process.exit(0);
}

if (args[0] === 'release' && args[1] === 'upload') {
  const tag = args[2];
  const clobber = args.includes('--clobber');
  const rel = state.releases.find((r) => r.tag_name === tag && r.draft === true);
  if (!rel || !clobber) { console.error('Draft release or --clobber missing'); save(); process.exit(1); }
  const files = [];
  for (let i = 3; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--repo') { i += 1; continue; }
    if (a.startsWith('-')) continue;
    files.push(a);
  }
  rel.assets = files.map((f) => ({
    name: path.basename(f),
    size: fs.statSync(f).size,
    state: 'uploaded',
  }));
  state.uploadedOrCreated = true;
  save();
  process.exit(0);
}

console.error('Unsupported mock gh command:', args);
save();
process.exit(1);
`,
      'utf8',
    );

    const ghWrapper = path.join(binDir, 'gh');
    const nodePosix = toPosixPath(process.execPath);
    const mockGhPosix = toPosixPath(mockGhJs);
    writeFileSync(ghWrapper, `#!/usr/bin/env bash\nexec "${nodePosix}" "${mockGhPosix}" "$@"\n`, 'utf8');
    chmodSync(ghWrapper, 0o755);

    const hasSha256Sum =
      spawnSync(bashExe, ['-c', 'command -v sha256sum >/dev/null 2>&1']).status === 0;
    if (!hasSha256Sum) {
      const shaShimJs = path.join(binDir, 'mock-sha256sum.cjs');
      writeFileSync(
        shaShimJs,
        `'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const args = process.argv.slice(2);
if (args[0] === '-c') {
  const lines = fs.readFileSync(args[1], 'utf8').trim().split(/\\r?\\n/).filter(Boolean);
  for (const line of lines) {
    const m = /^([0-9a-f]{64})\\s+\\*?(.+)$/.exec(line);
    if (!m) process.exit(1);
    const actual = crypto.createHash('sha256').update(fs.readFileSync(m[2])).digest('hex');
    if (actual !== m[1]) process.exit(1);
  }
  process.exit(0);
}
for (const file of args) {
  const digest = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  process.stdout.write(digest + '  ' + file + '\\n');
}
`,
        'utf8',
      );
      const shaWrapper = path.join(binDir, 'sha256sum');
      writeFileSync(
        shaWrapper,
        `#!/usr/bin/env bash\nexec "${nodePosix}" "${toPosixPath(shaShimJs)}" "$@"\n`,
        'utf8',
      );
      chmodSync(shaWrapper, 0o755);
    }

    const expectedInstallers = [
      'StageForge-1.6.1-mac-arm64.dmg',
      'StageForge-1.6.1-mac-arm64.zip',
      'StageForge-1.6.1-mac-x64.dmg',
      'StageForge-1.6.1-mac-x64.zip',
      'StageForge-1.6.1-win-x64-portable.exe',
      'StageForge-1.6.1-win-x64-setup.exe',
    ];

    const populateArtifactsDir = (workDir, mutate) => {
      const artDir = path.join(workDir, 'release-artifacts');
      mkdirSync(artDir, { recursive: true });
      for (const name of expectedInstallers) {
        writeFileSync(path.join(artDir, name), `payload-for-${name}\n`, 'utf8');
      }
      writeFileSync(path.join(artDir, 'StageForge-1.6.1-win-x64-setup.exe.blockmap'), 'blockmap', 'utf8');
      writeFileSync(path.join(artDir, 'StageForge-1.6.1-mac-arm64.dmg.blockmap'), 'blockmap', 'utf8');
      writeFileSync(path.join(artDir, 'StageForge-1.6.1-mac-x64.zip.blockmap'), 'blockmap', 'utf8');
      if (mutate) mutate(artDir);
      return artDir;
    };

    const runPublish = (workDir, initialReleases, extraEnv = {}) => {
      writeFileSync(mockStatePath, JSON.stringify({ releases: initialReleases, calls: [] }, null, 2), 'utf8');
      const pathSep = process.platform === 'win32' ? ';' : ':';
      const nodeDir = path.dirname(process.execPath);
      const res = spawnSync(
        bashExe,
        [toPosixPath(publishFile)],
        {
          cwd: workDir,
          encoding: 'utf8',
          env: {
            ...process.env,
            PATH: `${binDir}${pathSep}${nodeDir}${pathSep}${process.env.PATH ?? ''}`,
            MOCK_GH_STATE: mockStatePath,
            GH_TOKEN: 'test-token',
            GH_REPO: 'jbrick2070/stageforge',
            TAG: 'v1.6.1-preview.1',
            COMMIT_SHA: 'deadbeefcafebabe',
            ...extraEnv,
          },
        },
      );
      assert.ok(
        !res.stdout.includes('test-token') && !res.stderr.includes('test-token'),
        'Publish script must never echo GH_TOKEN to stdout or stderr',
      );
      const finalState = JSON.parse(readFileSync(mockStatePath, 'utf8'));
      return { res, finalState };
    };

    // Case A0: Fresh draft pre-release on an empty repository (`0` existing releases).
    const caseA0Dir = path.join(tmp, 'case-a0');
    populateArtifactsDir(caseA0Dir);
    const { res: resA0, finalState: stateA0 } = runPublish(caseA0Dir, []);
    assert.equal(resA0.status, 0, `Empty-repo draft creation failed: ${resA0.stderr}`);
    assert.equal(stateA0.releases.length, 1);
    assert.equal(stateA0.releases[0].draft, true);
    assert.equal(stateA0.releases[0].prerelease, true);

    // Case A: Fresh draft pre-release across paginated existing unrelated releases.
    const caseADir = path.join(tmp, 'case-a');
    const artA = populateArtifactsDir(caseADir);
    const { res: resA, finalState: stateA } = runPublish(caseADir, [
      { id: 100, tag_name: 'native-v0.1.0', draft: false, prerelease: true, assets: [] },
    ]);
    assert.equal(resA.status, 0, `Fresh draft creation failed: ${resA.stderr}\n${resA.stdout}`);
    const createdRel = stateA.releases.find((r) => r.tag_name === 'v1.6.1-preview.1');
    assert.ok(createdRel);
    assert.equal(createdRel.draft, true);
    assert.equal(createdRel.prerelease, true);
    assert.deepEqual(
      createdRel.assets.map((a) => a.name).sort(),
      [...expectedInstallers, 'SHA256SUMS.txt'].sort(),
    );
    const sumsLines = readFileSync(path.join(artA, 'SHA256SUMS.txt'), 'utf8').trim().split(/\r?\n/);
    assert.equal(sumsLines.length, 6);
    const parsedSums = sumsLines.map((line) => {
      const m = /^([0-9a-f]{64}) [ *]([^/\\]+)$/.exec(line);
      assert.ok(m, `Malformed SHA256SUMS.txt line: ${line}`);
      const expectedHex = createHash('sha256').update(readFileSync(path.join(artA, m[2]))).digest('hex');
      assert.equal(m[1], expectedHex);
      return m[2];
    });
    assert.deepEqual(parsedSums, expectedInstallers);

    // Case B1 (L1 + L2 regression): Existing draft with prerelease=true, partial expected assets, and tester notes -> zero PATCH calls, preserves body, clobbers 7 assets.
    const caseB1Dir = path.join(tmp, 'case-b1');
    populateArtifactsDir(caseB1Dir);
    const { res: resB1, finalState: stateB1 } = runPublish(caseB1Dir, [
      { id: 100, tag_name: 'native-v0.1.0', draft: false, prerelease: true, assets: [] },
      {
        id: 4242,
        tag_name: 'v1.6.1-preview.1',
        draft: true,
        prerelease: true,
        body: 'Tester notes: Win11 passed',
        assets: [{ name: 'SHA256SUMS.txt', size: 12, state: 'uploaded' }],
      },
    ]);
    assert.equal(resB1.status, 0, `Existing draft clobber failed: ${resB1.stderr}`);
    const updatedB1 = stateB1.releases.find((r) => r.id === 4242);
    assert.equal(updatedB1.body, 'Tester notes: Win11 passed');
    assert.ok(!stateB1.calls.some((c) => c.includes('PATCH')), 'Should not PATCH when prerelease is already true');
    assert.ok(stateB1.calls.some((c) => c[0] === 'release' && c[1] === 'upload' && c.includes('--clobber')));

    // Case B2 (L1 + L2 regression): Existing draft with prerelease=false -> PATCHes ONLY prerelease=true (never draft=true or body).
    const caseB2Dir = path.join(tmp, 'case-b2');
    populateArtifactsDir(caseB2Dir);
    const { res: resB2, finalState: stateB2 } = runPublish(caseB2Dir, [
      { id: 4243, tag_name: 'v1.6.1-preview.1', draft: true, prerelease: false, body: 'Keep manual notes', assets: [] },
    ]);
    assert.equal(resB2.status, 0, `Prerelease promotion on draft failed: ${resB2.stderr}`);
    assert.equal(stateB2.releases[0].prerelease, true);
    assert.equal(stateB2.releases[0].body, 'Keep manual notes');
    const patchCall = stateB2.calls.find((c) => c.includes('PATCH'));
    assert.ok(patchCall);
    assert.ok(!patchCall.some((arg) => arg.startsWith('draft=') || arg.startsWith('body=') || arg.startsWith('name=')));

    // Case C: Existing published release (`draft: false`) -> fails closed without mutating anything.
    const caseCDir = path.join(tmp, 'case-c');
    populateArtifactsDir(caseCDir);
    const { res: resC, finalState: stateC } = runPublish(caseCDir, [
      { id: 7777, tag_name: 'v1.6.1-preview.1', draft: false, prerelease: true, assets: [] },
    ]);
    assert.notEqual(resC.status, 0);
    assert.match(resC.stderr, /already exists and is published/);
    assert.ok(!stateC.calls.some((c) => c.includes('PATCH') || c[0] === 'release'));

    // Case C2 (L1 mid-run publish race regression): Release published between list and pre-upload GET -> fails closed before upload.
    const caseC2Dir = path.join(tmp, 'case-c2');
    populateArtifactsDir(caseC2Dir);
    const { res: resC2, finalState: stateC2 } = runPublish(
      caseC2Dir,
      [{ id: 7778, tag_name: 'v1.6.1-preview.1', draft: true, prerelease: true, assets: [] }],
      { MOCK_GH_RACE_PUBLISH_BEFORE_UPLOAD: '1' },
    );
    assert.notEqual(resC2.status, 0);
    assert.match(resC2.stderr, /no longer a draft/);
    assert.ok(!stateC2.calls.some((c) => c.includes('PATCH') || c[0] === 'release'));

    // Case C3 (L3 regression): Existing draft has an unexpected extra attachment -> fails closed before uploading.
    const caseC3Dir = path.join(tmp, 'case-c3');
    populateArtifactsDir(caseC3Dir);
    const { res: resC3, finalState: stateC3 } = runPublish(caseC3Dir, [
      {
        id: 7779,
        tag_name: 'v1.6.1-preview.1',
        draft: true,
        prerelease: true,
        assets: [{ name: 'manual-extra.pdf', size: 128, state: 'uploaded' }],
      },
    ]);
    assert.notEqual(resC3.status, 0);
    assert.match(resC3.stderr, /unexpected assets/);
    assert.ok(!stateC3.calls.some((c) => c[0] === 'release'));

    // Case D: Duplicate draft releases (`2` drafts across pages) -> fails closed.
    const caseDDir = path.join(tmp, 'case-d');
    populateArtifactsDir(caseDDir);
    const { res: resD, finalState: stateD } = runPublish(caseDDir, [
      { id: 101, tag_name: 'v1.6.1-preview.1', draft: true, prerelease: true, assets: [] },
      { id: 102, tag_name: 'v1.6.1-preview.1', draft: true, prerelease: true, assets: [] },
    ]);
    assert.notEqual(resD.status, 0);
    assert.match(resD.stderr, /Found 2 releases/);
    assert.ok(!stateD.calls.some((c) => c.includes('PATCH') || c[0] === 'release'));

    // Case E: `gh api` list failure (`pipefail`) -> fails closed without falling through to `gh release create`.
    const caseEDir = path.join(tmp, 'case-e');
    populateArtifactsDir(caseEDir);
    const { res: resE, finalState: stateE } = runPublish(caseEDir, [], { MOCK_GH_FAIL_LIST: '1' });
    assert.notEqual(resE.status, 0);
    assert.match(resE.stderr, /HTTP 500 from GitHub Releases list/);
    assert.ok(!stateE.calls.some((c) => c[0] === 'release'));

    // Case F: Missing installer, duplicate glob match, or empty 0-byte installer -> fails closed before invoking `gh`.
    const caseF1Dir = path.join(tmp, 'case-f1');
    populateArtifactsDir(caseF1Dir, (artDir) => rmSync(path.join(artDir, 'StageForge-1.6.1-mac-x64.dmg')));
    const outF1 = runPublish(caseF1Dir, []);
    assert.notEqual(outF1.res.status, 0);
    assert.match(outF1.res.stderr, /Expected exactly 1 file matching/);
    assert.equal(outF1.finalState.calls.length, 0);

    const caseF2Dir = path.join(tmp, 'case-f2');
    populateArtifactsDir(caseF2Dir, (artDir) =>
      writeFileSync(path.join(artDir, 'StageForge-1.6.0-win-x64-setup.exe'), 'duplicate', 'utf8'),
    );
    const outF2 = runPublish(caseF2Dir, []);
    assert.notEqual(outF2.res.status, 0);
    assert.match(outF2.res.stderr, /Expected exactly 1 file matching/);
    assert.equal(outF2.finalState.calls.length, 0);

    const caseF3Dir = path.join(tmp, 'case-f3');
    populateArtifactsDir(caseF3Dir, (artDir) =>
      writeFileSync(path.join(artDir, 'StageForge-1.6.1-win-x64-portable.exe'), '', 'utf8'),
    );
    const outF3 = runPublish(caseF3Dir, []);
    assert.notEqual(outF3.res.status, 0);
    assert.match(outF3.res.stderr, /Invalid or empty installer artifact/);
    assert.equal(outF3.finalState.calls.length, 0);

    const caseF4Dir = path.join(tmp, 'case-f4');
    populateArtifactsDir(caseF4Dir, (artDir) => {
      rmSync(path.join(artDir, 'StageForge-1.6.1-win-x64-portable.exe'));
      writeFileSync(path.join(artDir, 'StageForge-1.6.1#bad-win-x64-portable.exe'), 'hash-name', 'utf8');
    });
    const outF4 = runPublish(caseF4Dir, []);
    assert.notEqual(outF4.res.status, 0);
    assert.match(outF4.res.stderr, /Invalid or empty installer artifact/);
    assert.equal(outF4.finalState.calls.length, 0);

    // Case G (L4 & post-upload verification regressions): truncated byte count, bad state, wrong name, or non-draft after upload.
    const expectedPostErrors = {
      bad_size: /upload verification failed/,
      bad_state: /upload verification failed/,
      wrong_name: /Release asset names mismatch/,
      not_draft: /Expected draft=true and prerelease=true/,
      list_not_draft: /Post-upload release state check failed/,
    };
    for (const [mode, errPattern] of Object.entries(expectedPostErrors)) {
      const caseGDir = path.join(tmp, `case-g-${mode}`);
      populateArtifactsDir(caseGDir);
      const { res: resG } = runPublish(caseGDir, [], { MOCK_GH_CORRUPT_POST: mode });
      assert.notEqual(resG.status, 0, `Post-upload check should fail closed for mode=${mode}`);
      assert.match(resG.stderr, errPattern);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('Sprint 41: docs/release-checklist.md matches real desktop UI labels and covers all 6 installers, SHA-256, and interlock checks', () => {
  assert.ok(existsSync(checklistPath), 'docs/release-checklist.md must exist');
  const md = readFileSync(checklistPath, 'utf8');
  const mainCjs = readFileSync(path.join(root, 'desktop', 'main.cjs'), 'utf8');
  const startPanelTsx = readFileSync(path.join(root, 'src', 'components', 'StartPanel.tsx'), 'utf8');
  const topBarTsx = readFileSync(path.join(root, 'src', 'components', 'TopBar.tsx'), 'utf8');
  const dmxOutputTsx = readFileSync(path.join(root, 'src', 'components', 'DmxOutputSection.tsx'), 'utf8');

  // Cross-verify labels cited in docs/release-checklist.md against actual desktop & React source code.
  for (const menuLabel of [
    'New show',
    'Open show or rig…',
    'Open Recent',
    'Save As (.sfshow)…',
    'Copy Diagnostics Report',
    'About StageForge',
    'Copy Diagnostics',
  ]) {
    assert.ok(mainCjs.includes(menuLabel), `desktop/main.cjs missing expected menu label: ${menuLabel}`);
    assert.ok(md.includes(menuLabel), `docs/release-checklist.md missing menu label: ${menuLabel}`);
  }
  assert.ok(mainCjs.includes('Native Services: DMX='));
  assert.ok(startPanelTsx.includes('Start a Show') && md.includes('Start a Show'));
  assert.ok(startPanelTsx.includes('Open Show…') && md.includes('Open Show…'));
  assert.ok(startPanelTsx.includes('Recent Shows') && md.includes('Recent Shows'));
  assert.ok(topBarTsx.includes('Play demo') && md.includes('Play demo'));
  assert.ok(topBarTsx.includes('Show desk') && md.includes('Show desk'));
  assert.ok(topBarTsx.includes('Pro Tools &amp; I/O') && md.includes('Pro Tools & I/O → DMX monitor'));
  assert.ok(topBarTsx.includes('Full toolbar') && md.includes('Full toolbar'));
  assert.equal(md.includes('Classic toolbar'), false);
  assert.ok(topBarTsx.includes('DMX monitor') && md.includes('DMX monitor'));
  assert.ok(
    dmxOutputTsx.includes('Advanced: live output to real lights (experimental)') &&
      md.includes('Advanced: live output to real lights (experimental)'),
  );

  // Verify M1 (New show before Play demo), M2 (.sfshow Save As for Recent tracking), and all 6 installers + SHA256SUMS.txt.
  const step4Idx = md.indexOf('**4. Play the demo**');
  const step5Idx = md.indexOf('**5. Confirm DMX, Art-Net and sACN output stay interlocked off**');
  assert.ok(step4Idx > 0 && step5Idx > step4Idx);
  assert.ok(
    md.slice(step4Idx, step5Idx).includes('File → New show'),
    'Step 4 must instruct resetting via File → New show so Play demo is guaranteed to appear',
  );

  const step6Idx = md.indexOf('**6. Save a show and quit**');
  const step7Idx = md.indexOf('**7. Reopen the saved show**');
  assert.ok(step6Idx > step5Idx && step7Idx > step6Idx);
  const step6Body = md.slice(step6Idx, step7Idx);
  assert.ok(step6Body.includes('File → Save As (.sfshow)…'));
  assert.ok(step6Body.includes('rather than **File → Save show as…**'));
  assert.ok(md.slice(step7Idx).includes('does not register OS file associations'));

  for (const requiredToken of [
    'StageForge-<version>-win-x64-setup.exe',
    'StageForge-<version>-win-x64-portable.exe',
    'StageForge-<version>-mac-arm64.dmg',
    'StageForge-<version>-mac-arm64.zip',
    'StageForge-<version>-mac-x64.dmg',
    'StageForge-<version>-mac-x64.zip',
    'SHA256SUMS.txt',
    'Get-FileHash -Algorithm SHA256',
    'shasum -a 256 -c',
    'System Settings → Privacy & Security',
    'Open Anyway',
    'Native Services: DMX=off, ShowControl=off, ArtNetRx=off, PSN=off, MVRx=off, AIBridge=off',
    'File → Exit',
    'Quit StageForge',
  ]) {
    assert.ok(md.includes(requiredToken), `release-checklist.md missing token: ${requiredToken}`);
  }
});

test('Q1/Q4: lane resolution is env-driven and every packaging job proves the packaged app before upload', () => {
  const doc = parseWorkflowYaml(readFileSync(workflowPath, 'utf8'));
  const resolve = doc.jobs['resolve-lane'];
  const mode = resolve.steps.find((step) => step.id === 'mode');
  assert.equal(mode.run.trim(), 'node scripts/release-tag.mjs');
  assert.deepEqual(mode.env, {
    EVENT_NAME: '${{ github.event_name }}',
    REF_TYPE: '${{ github.ref_type }}',
    REF_NAME: '${{ github.ref_name }}',
    INPUT_LANE: '${{ inputs.lane }}',
  });
  for (const step of resolve.steps) {
    if (typeof step.run === 'string') assert.ok(!step.run.includes('${{'), `resolve-lane step "${step.name}" interpolates an expression in run:`);
  }

  for (const jobId of ['build-windows', 'build-macos']) {
    const steps = doc.jobs[jobId].steps;
    const proof = steps.findIndex((step) => step.run?.includes('scripts/run-packaged-startup.mjs'));
    const upload = steps.findIndex((step) => step.uses?.startsWith('actions/upload-artifact@'));
    const packageStep = steps.findIndex((step) => /npm run desktop:(win|mac)/.test(step.run ?? ''));
    assert.ok(packageStep >= 0 && proof > packageStep, `${jobId} must run the packaged startup proof after packaging`);
    assert.ok(upload > proof, `${jobId} must upload only after the packaged startup proof passed`);
    assert.equal(steps[proof]['continue-on-error'], undefined);
  }
  assert.match(doc.jobs['build-windows'].steps.find((s) => s.run?.includes('run-packaged-startup')).run, /win-unpacked\/StageForge\.exe/);
  assert.match(doc.jobs['build-macos'].steps.find((s) => s.run?.includes('run-packaged-startup')).run, /StageForge\.app\/Contents\/MacOS\/StageForge/);

  const pages = readFileSync(path.join(root, '.github', 'workflows', 'pages.yml'), 'utf8').replace(/\r\n/g, '\n');
  const smoke = pages.indexOf('node scripts/pages-smoke.mjs dist "${PAGES_BASE_PATH%/}/"');
  assert.ok(smoke > pages.indexOf('check-bundle.mjs dist'), 'the Pages smoke runs on the exact base-path build');
  assert.ok(smoke > 0 && smoke < pages.indexOf('actions/upload-pages-artifact'), 'the Pages smoke runs before upload');
});

test('Q8: wave and ship gates run the development probe, supplied QA checks and safety accounting in order', () => {
  const list = (gate) => JSON.parse(spawnSync(process.execPath, ['scripts/run-gate.mjs', gate, '--list'], {
    cwd: root, encoding: 'utf8', env: { ...process.env, npm_execpath: 'unused' },
  }).stdout);
  for (const gate of ['wave', 'ship']) {
    const steps = list(gate);
    const at = (name) => steps.indexOf(name);
    assert.ok(at('browser') > at('build') && at('dev-probe') > at('browser'), `${gate}: dev-probe follows the production browser pass`);
    assert.ok(at('qa-browser') > at('build'), `${gate}: browser QA checks need the production build`);
    assert.ok(at('safety-accounting') === steps.length - 1, `${gate}: accounting runs last`);
    for (const name of ['desktop', 'qa-browser']) assert.ok(at(name) >= 0 && at(name) < at('safety-accounting'), name);
  }
  assert.ok(list('fast').includes('safety-dev-probe'));
  assert.deepEqual(list('parity'), ['parity-4-workers', 'parity-1-worker', 'parity-compare']);
});
