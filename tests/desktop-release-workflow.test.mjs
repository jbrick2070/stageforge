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

// Exact LF-normalized SHA-256 of lines 1..186 of `.github/workflows/desktop-release.yml`
// (top-level triggers, `permissions: contents: read`, `resolve-lane`, `build-windows`, `build-macos`).
const FROZEN_BUILD_LANES_PREFIX_LINES = 186;
const FROZEN_BUILD_LANES_PREFIX_SHA256 =
  'a28289b9d82b8cea50093330e818ebd5660dd8e390d37dc74d7a77564421ac58';

function sha256Utf8(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Minimal zero-dependency structural check for GitHub Actions YAML (no tab indentation,
 * balanced top-level keys, and clean extraction of `jobs.<job>` blocks and `run: |` scalars),
 * paired with full AST parsing via `js-yaml` when present in `node_modules`.
 */
function extractPublishJobStepsFallback(lfText) {
  const lines = lfText.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    assert.ok(!/^\t/.test(lines[i]), `YAML line ${i + 1} uses tab indentation`);
  }
  const jobStart = lines.findIndex((line) => line === '  publish-preview-draft:');
  assert.ok(jobStart >= FROZEN_BUILD_LANES_PREFIX_LINES, 'publish-preview-draft must appear after the existing build jobs');

  const steps = [];
  let i = jobStart + 1;
  while (i < lines.length) {
    const line = lines[i];
    if (/^  [A-Za-z0-9_-]+:/.test(line)) break;
    const stepNameMatch = /^      - name: (.+)$/.exec(line);
    const stepUsesMatch = /^      - uses: (.+)$/.exec(line);
    if (stepNameMatch || stepUsesMatch) {
      const step = {
        name: stepNameMatch ? stepNameMatch[1].trim() : undefined,
        uses: stepUsesMatch ? stepUsesMatch[1].trim() : undefined,
        run: undefined,
      };
      i += 1;
      while (i < lines.length && !/^      - /.test(lines[i]) && !/^  [A-Za-z0-9_-]+:/.test(lines[i])) {
        if (/^        uses: (.+)$/.test(lines[i])) {
          step.uses = lines[i].replace(/^        uses:\s*/, '').trim();
        }
        if (lines[i] === '        run: |') {
          i += 1;
          const runLines = [];
          while (i < lines.length && (lines[i] === '' || lines[i].startsWith('          '))) {
            runLines.push(lines[i].startsWith('          ') ? lines[i].slice(10) : '');
            i += 1;
          }
          step.run = runLines.join('\n').replace(/\n+$/, '\n');
          continue;
        }
        i += 1;
      }
      steps.push(step);
      continue;
    }
    i += 1;
  }
  return steps;
}

async function loadParsedWorkflow(lfText) {
  try {
    const yamlMod = await import('js-yaml');
    const load = yamlMod.load ?? yamlMod.default?.load;
    if (typeof load === 'function') {
      return load(lfText);
    }
  } catch {
    // Fall back to structural validation if transitive js-yaml is unavailable.
  }
  return null;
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

test('Sprint 41: desktop-release.yml parses, leaves build lanes byte-identical, and enforces draft pre-release security guards', async () => {
  const raw = readFileSync(workflowPath, 'utf8');
  const lf = raw.replace(/\r\n/g, '\n');
  const lines = lf.split('\n');

  // 1. Existing lines 1..186 (`resolve-lane`, `build-windows`, `build-macos`, and top-level `permissions: contents: read`)
  //    remain byte-for-byte untouched across both LF and CRLF checkouts.
  assert.ok(lines.length > FROZEN_BUILD_LANES_PREFIX_LINES + 20);
  const lfPrefix = `${lines.slice(0, FROZEN_BUILD_LANES_PREFIX_LINES).join('\n')}\n`;
  assert.equal(
    sha256Utf8(lfPrefix),
    FROZEN_BUILD_LANES_PREFIX_SHA256,
    'Lines 1..186 of .github/workflows/desktop-release.yml must remain unchanged',
  );
  const crlfCopyPrefix = `${lfPrefix.replace(/\n/g, '\r\n').replace(/\r\n/g, '\n')}`;
  assert.equal(sha256Utf8(crlfCopyPrefix), FROZEN_BUILD_LANES_PREFIX_SHA256);

  // 2. Structural fallback + full YAML AST validation.
  const fallbackSteps = extractPublishJobStepsFallback(lf);
  assert.equal(fallbackSteps.length, 3);

  const doc = await loadParsedWorkflow(lf);
  assert.ok(doc && typeof doc === 'object', 'desktop-release.yml must parse cleanly as YAML');

  assert.deepEqual(doc.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(doc.jobs), [
    'resolve-lane',
    'build-windows',
    'build-macos',
    'publish-preview-draft',
  ]);
  assert.equal(doc.jobs['resolve-lane'].permissions, undefined);
  assert.equal(doc.jobs['build-windows'].permissions, undefined);
  assert.equal(doc.jobs['build-macos'].permissions, undefined);

  const job = doc.jobs['publish-preview-draft'];
  assert.ok(job, 'publish-preview-draft job must exist');
  assert.deepEqual(job.permissions, { contents: 'write' });
  assert.ok(Array.isArray(job.needs));
  assert.ok(job.needs.includes('build-windows'), 'publish job must depend on build-windows');
  assert.ok(job.needs.includes('build-macos'), 'publish job must depend on build-macos');
  assert.equal(
    job.if,
    "github.event_name == 'push' && contains(github.ref_name, '-preview')",
    'publish job must use exact preview push gate',
  );
  assert.deepEqual(job.concurrency, {
    group: 'draft-release-${{ github.ref }}',
    'cancel-in-progress': false,
  });

  // Gate predicate truth table: manual runs and signed-lane tags never trigger the release job.
  const gateAllows = (eventName, refName) => eventName === 'push' && refName.includes('-preview');
  assert.equal(gateAllows('workflow_dispatch', 'main'), false);
  assert.equal(gateAllows('workflow_dispatch', 'v1.6.1-preview.1'), false);
  assert.equal(gateAllows('push', 'v1.6.1'), false);
  assert.equal(gateAllows('push', 'v1.6.1-rc.1'), false);
  assert.equal(gateAllows('push', 'v1.6.1-preview.1'), true);

  // 3. No third-party actions anywhere in the workflow; no checkout in the write-permissioned job;
  //    no ${{ ... }} template interpolation inside any `run:` block of `publish-preview-draft`.
  for (const [jobId, jobDef] of Object.entries(doc.jobs)) {
    for (const step of jobDef.steps ?? []) {
      if (step.uses) {
        assert.match(
          step.uses,
          /^actions\/(checkout|setup-node|upload-artifact|download-artifact)@v4$/,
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
      assert.ok(!/--draft=false/.test(step.run), `Step "${step.name}" must never un-draft a release`);
      assert.ok(!/gh\s+release\s+edit\b/.test(step.run), `Step "${step.name}" must not edit release publish state via gh release edit`);
    }
  }

  const attachStep = job.steps[2];
  assert.equal(attachStep.env.GH_TOKEN, '${{ secrets.GITHUB_TOKEN }}');
  assert.equal(attachStep.env.GH_REPO, '${{ github.repository }}');
  assert.equal(attachStep.env.TAG, '${{ github.ref_name }}');
  assert.match(attachStep.run, /\bgh release create\b/);
  assert.match(attachStep.run, /--draft\b/);
  assert.match(attachStep.run, /--prerelease\b/);
  assert.match(attachStep.run, /--verify-tag\b/);
  assert.match(attachStep.run, /SHA256SUMS\.txt/);
});

test('Sprint 41: publish-preview-draft bash steps execute cleanly across create, clobber, and fail-closed scenarios', (t) => {
  const bashExe = resolveBashExecutable();
  if (!bashExe) {
    t.skip('GNU bash executable not available on this host');
    return;
  }

  const lf = readFileSync(workflowPath, 'utf8').replace(/\r\n/g, '\n');
  const steps = extractPublishJobStepsFallback(lf);
  const guardScript = steps[0].run;
  const publishScript = steps[2].run;
  assert.ok(guardScript && publishScript);

  const tmp = mkdtempSync(path.join(os.tmpdir(), 'sf-sprint41-wf-'));
  try {
    const guardFile = path.join(tmp, 'guard.sh');
    const publishFile = path.join(tmp, 'publish.sh');
    writeFileSync(guardFile, guardScript, 'utf8');
    writeFileSync(publishFile, publishScript, 'utf8');

    // Syntax check (`bash -n`) on both scripts.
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

    assert.equal(runGuard({}).status, 0);
    assert.notEqual(runGuard({ EVENT_NAME: 'workflow_dispatch' }).status, 0);
    assert.notEqual(runGuard({ REF_TYPE: 'branch' }).status, 0);
    assert.notEqual(runGuard({ TAG: 'v1.6.1' }).status, 0);
    assert.notEqual(runGuard({ TAG: 'v1.6.1-preview 1' }).status, 0);
    assert.notEqual(runGuard({ LANE: 'signed-release' }).status, 0);
    assert.notEqual(runGuard({ SIGNED: '1' }).status, 0);

    // 2. Mock `gh` (and fallback `sha256sum` if running on a host with only `shasum`, e.g. stock macOS).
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
  const endpoint = args.find((a, idx) => idx > 0 && !a.startsWith('-') && args[idx - 1] !== '--method' && args[idx - 1] !== '--jq' && args[idx - 1] !== '-F' && args[idx - 1] !== '-f');
  if (method === 'GET' && endpoint.includes('/releases?per_page=100')) {
    for (const rel of state.releases) {
      process.stdout.write(JSON.stringify({ id: rel.id, tag_name: rel.tag_name, draft: rel.draft, prerelease: rel.prerelease }) + '\\n');
    }
    save();
    process.exit(0);
  }
  if (method === 'GET' && /\\/releases\\/\\d+$/.test(endpoint)) {
    const id = Number(endpoint.split('/').pop());
    const rel = state.releases.find((r) => r.id === id);
    if (!rel) { save(); process.exit(1); }
    process.stdout.write(JSON.stringify(rel) + '\\n');
    save();
    process.exit(0);
  }
  if (method === 'PATCH' && /\\/releases\\/\\d+$/.test(endpoint)) {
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
  const files = [];
  for (let i = 3; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--repo' || a === '--title' || a === '--notes') { i += 1; continue; }
    if (a.startsWith('-')) continue;
    files.push(a);
  }
  const assets = files.map((f) => ({
    name: path.basename(f),
    size: fs.statSync(f).size,
    state: 'uploaded',
  }));
  const rel = {
    id: 9001,
    tag_name: tag,
    draft: isDraft,
    prerelease: isPrerelease,
    html_url: 'https://github.com/jbrick2070/stageforge/releases/tag/' + tag,
    assets,
  };
  state.releases.push(rel);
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

    // Provide a Node-backed `sha256sum` shim only if GNU `sha256sum` is not already in PATH inside bash.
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
      // Also include `.blockmap` files uploaded by build-windows / build-macos to verify they are excluded.
      writeFileSync(path.join(artDir, 'StageForge-1.6.1-win-x64-setup.exe.blockmap'), 'blockmap', 'utf8');
      writeFileSync(path.join(artDir, 'StageForge-1.6.1-mac-arm64.dmg.blockmap'), 'blockmap', 'utf8');
      writeFileSync(path.join(artDir, 'StageForge-1.6.1-mac-x64.zip.blockmap'), 'blockmap', 'utf8');
      if (mutate) mutate(artDir);
      return artDir;
    };

    const runPublish = (workDir, initialReleases) => {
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
          },
        },
      );
      const finalState = JSON.parse(readFileSync(mockStatePath, 'utf8'));
      return { res, finalState };
    };

    // Case A: Fresh draft pre-release (`0` existing releases).
    const caseADir = path.join(tmp, 'case-a');
    const artA = populateArtifactsDir(caseADir);
    const { res: resA, finalState: stateA } = runPublish(caseADir, []);
    assert.equal(resA.status, 0, `Fresh draft creation failed: ${resA.stderr}\n${resA.stdout}`);
    assert.equal(stateA.releases.length, 1);
    assert.equal(stateA.releases[0].draft, true);
    assert.equal(stateA.releases[0].prerelease, true);
    assert.deepEqual(
      stateA.releases[0].assets.map((a) => a.name).sort(),
      [...expectedInstallers, 'SHA256SUMS.txt'].sort(),
    );
    // Verify SHA256SUMS.txt contains bare sorted filenames and exact SHA-256 digests (no .blockmap, no folder prefix).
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

    // Case B: Idempotent re-run against an existing draft release (`1` draft release -> PATCH + upload --clobber).
    const caseBDir = path.join(tmp, 'case-b');
    populateArtifactsDir(caseBDir);
    const { res: resB, finalState: stateB } = runPublish(caseBDir, [
      { id: 4242, tag_name: 'v1.6.1-preview.1', draft: true, prerelease: false, assets: [] },
    ]);
    assert.equal(resB.status, 0, `Existing draft clobber failed: ${resB.stderr}`);
    assert.equal(stateB.releases.length, 1);
    assert.equal(stateB.releases[0].draft, true);
    assert.equal(stateB.releases[0].prerelease, true);
    assert.ok(stateB.calls.some((c) => c[0] === 'release' && c[1] === 'upload' && c.includes('--clobber')));
    assert.ok(!stateB.calls.some((c) => c[0] === 'release' && c[1] === 'create'));

    // Case C: Existing published release (`draft: false`) -> fails closed without mutating anything.
    const caseCDir = path.join(tmp, 'case-c');
    populateArtifactsDir(caseCDir);
    const { res: resC, finalState: stateC } = runPublish(caseCDir, [
      { id: 7777, tag_name: 'v1.6.1-preview.1', draft: false, prerelease: true, assets: [] },
    ]);
    assert.notEqual(resC.status, 0);
    assert.match(resC.stderr, /already exists and is published/);
    assert.ok(!stateC.calls.some((c) => c.includes('PATCH') || c[0] === 'release'));

    // Case D: Duplicate draft releases (`2` drafts for same tag) -> fails closed.
    const caseDDir = path.join(tmp, 'case-d');
    populateArtifactsDir(caseDDir);
    const { res: resD, finalState: stateD } = runPublish(caseDDir, [
      { id: 101, tag_name: 'v1.6.1-preview.1', draft: true, prerelease: true, assets: [] },
      { id: 102, tag_name: 'v1.6.1-preview.1', draft: true, prerelease: true, assets: [] },
    ]);
    assert.notEqual(resD.status, 0);
    assert.match(resD.stderr, /Found 2 releases/);
    assert.ok(!stateD.calls.some((c) => c.includes('PATCH') || c[0] === 'release'));

    // Case E: Missing installer (5 of 6) -> fails closed before invoking `gh`.
    const caseEDir = path.join(tmp, 'case-e');
    populateArtifactsDir(caseEDir, (artDir) => rmSync(path.join(artDir, 'StageForge-1.6.1-mac-x64.dmg')));
    const { res: resE, finalState: stateE } = runPublish(caseEDir, []);
    assert.notEqual(resE.status, 0);
    assert.equal(stateE.calls.length, 0);

    // Case F: Duplicate match for one installer glob -> fails closed before invoking `gh`.
    const caseFDir = path.join(tmp, 'case-f');
    populateArtifactsDir(caseFDir, (artDir) =>
      writeFileSync(path.join(artDir, 'StageForge-1.6.0-win-x64-setup.exe'), 'duplicate', 'utf8'),
    );
    const { res: resF, finalState: stateF } = runPublish(caseFDir, []);
    assert.notEqual(resF.status, 0);
    assert.equal(stateF.calls.length, 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('Sprint 41: docs/release-checklist.md covers all 6 installers, SHA256SUMS.txt, and desktop safety interlock smoke steps', () => {
  assert.ok(existsSync(checklistPath), 'docs/release-checklist.md must exist');
  const md = readFileSync(checklistPath, 'utf8');

  // All 6 installer patterns + SHA256SUMS.txt verification commands.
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
  ]) {
    assert.ok(md.includes(requiredToken), `release-checklist.md missing token: ${requiredToken}`);
  }

  // All 7 smoke steps specified by Sprint 41 (`open the app, open a show, open the desk, play the demo,
  // confirm DMX, Art-Net and sACN output stay interlocked off, quit, reopen a saved show`) and exact desktop UI labels.
  for (const requiredStep of [
    'Open the app',
    'Open a show',
    'Open the desk',
    'Play the demo',
    'Confirm DMX, Art-Net and sACN output stay interlocked off',
    'Save a show and quit',
    'Reopen the saved show',
    'Open show or rig…',
    'Save As (.sfshow)…',
    'Play demo',
    'Copy Diagnostics Report',
    'Native Services: DMX=off, ShowControl=off, ArtNetRx=off, PSN=off, MVRx=off, AIBridge=off',
    'Advanced: live output to real lights (experimental)',
    'File → Exit',
    'Quit StageForge',
  ]) {
    assert.ok(md.includes(requiredStep), `release-checklist.md missing required step/label: ${requiredStep}`);
  }
});
