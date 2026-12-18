import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { AI_TOOLS, findAiTools, createAiHelperIpcHandlers } = require('../desktop/ai-helper.cjs');

function makeEvent({
  id = 1,
  url = 'stageforge://app/',
  frameUrl = url,
  isSubframe = false,
  destroyed = false,
} = {}) {
  let currentUrl = url;
  let isDestroyedFlag = destroyed;
  const mainFrame = { url: frameUrl };
  const senderFrame = isSubframe ? { url: frameUrl } : mainFrame;
  return {
    event: {
      senderFrame,
      sender: {
        id,
        mainFrame,
        isDestroyed: () => isDestroyedFlag,
        getURL: () => currentUrl,
      },
    },
    setUrl(next) {
      currentUrl = next;
    },
    setDestroyed(next) {
      isDestroyedFlag = next;
    },
  };
}

test('findAiTools finds claude.exe on win32, skips claude.cmd/UNC/relative dirs, excludes agy, and finds claude on darwin', () => {
  assert.deepEqual(AI_TOOLS.map((t) => t.id), ['claude']);

  const winKnown = new Set([
    'C:\\npm\\claude.cmd',
    '\\\\evil-server\\share\\claude.exe',
    'relative\\bin\\claude.exe',
    'C:\\Program Files\\Claude\\claude.exe',
    'C:\\Users\\alice\\AppData\\Local\\agy\\bin\\agy.exe',
  ]);
  const winFound = findAiTools({
    platform: 'win32',
    homedir: 'C:\\Users\\alice',
    localAppData: 'C:\\Users\\alice\\AppData\\Local',
    pathEnv: 'relative\\bin;\\\\evil-server\\share;C:\\npm;C:\\Program Files\\Claude',
    exists: (p) => winKnown.has(p),
  });
  assert.deepEqual(winFound, [
    {
      id: 'claude',
      label: 'Claude Code',
      file: 'C:\\Program Files\\Claude\\claude.exe',
    },
  ]);

  // Only claude.cmd present -> nothing found
  const cmdOnly = findAiTools({
    platform: 'win32',
    homedir: 'C:\\Users\\alice',
    localAppData: '',
    pathEnv: 'C:\\npm',
    exists: (p) => p === 'C:\\npm\\claude.cmd',
  });
  assert.deepEqual(cmdOnly, []);

  // macOS /opt/homebrew/bin discovery
  const macFound = findAiTools({
    platform: 'darwin',
    homedir: '/Users/alice',
    localAppData: '',
    pathEnv: '/usr/bin:/bin',
    exists: (p) => p === '/opt/homebrew/bin/claude',
  });
  assert.deepEqual(macFound, [
    {
      id: 'claude',
      label: 'Claude Code',
      file: '/opt/homebrew/bin/claude',
    },
  ]);
});

test('onFind exposes only { id, label } without host paths and enforces sender authorization', async () => {
  let restricted = false;
  const handlers = createAiHelperIpcHandlers({
    isRestricted: () => restricted,
    find: () => [{ id: 'claude', label: 'Claude Code', file: 'C:\\secret\\path\\claude.exe' }],
  });

  const { event } = makeEvent({ id: 7 });
  const tools = await handlers.onFind(event);
  assert.deepEqual(tools, [{ id: 'claude', label: 'Claude Code' }]);
  assert.deepEqual(Object.keys(tools[0]), ['id', 'label']);

  restricted = true;
  await assert.rejects(() => handlers.onFind(event), /disabled in viewer mode/);
  restricted = false;

  const { event: xrEvent } = makeEvent({ url: 'stageforge://app/xr-show.html' });
  await assert.rejects(() => handlers.onFind(xrEvent), /Studio editor/);

  const { event: evilEvent } = makeEvent({ url: 'https://evil.example/' });
  await assert.rejects(() => handlers.onFind(evilEvent), /Unauthorized/);
});

test('onRun validates inputs, passes tool-less safe-mode flags + sanitized env + stdin prompt, extracts bounded JSON only, and cleans up temp cwd', async () => {
  const prevNodeOptions = process.env.node_options;
  process.env.node_options = '--inspect=0.0.0.0:9229';
  try {
    let capturedCall = null;
    const handlers = createAiHelperIpcHandlers({
      find: () => [{ id: 'claude', label: 'Claude Code', file: '/opt/homebrew/bin/claude' }],
      execFileImpl: (file, args, opts, cb) => {
        let stdinData = '';
        const cwdExistedDuringRun = fs.existsSync(opts.cwd);
        const child = {
          stdin: {
            on: () => {},
            end: (chunk) => {
              stdinData = String(chunk ?? '');
              capturedCall = { file, args, opts, stdinData, cwdExistedDuringRun };
              setImmediate(() =>
                cb(
                  null,
                  'Here is your recipe:\n```json\n{"v":1,"room":"club"}\n```\nextra text ignored',
                ),
              );
            },
          },
          kill: () => {},
        };
        return child;
      },
    });

    const { event } = makeEvent({ id: 1 });
    await assert.rejects(() => handlers.onRun(event, 'agy', 'lasers'), /Unknown AI helper tool/);
    await assert.rejects(() => handlers.onRun(event, 'unknown', 'lasers'), /Unknown AI helper tool/);
    await assert.rejects(() => handlers.onRun(event, 'claude', 42), /Invalid AI helper prompt/);
    await assert.rejects(() => handlers.onRun(event, 'claude', ''), /Invalid AI helper prompt/);
    await assert.rejects(() => handlers.onRun(event, 'claude', '   '), /Invalid AI helper prompt/);
    await assert.rejects(() => handlers.onRun(event, 'claude', 'a\0b'), /Invalid AI helper prompt/);
    await assert.rejects(() => handlers.onRun(event, 'claude', 'x'.repeat(4001)), /Invalid AI helper prompt/);

    const res = await handlers.onRun(event, 'claude', 'dark techno stage');
    assert.deepEqual(res, { ok: true, text: '{"v":1,"room":"club"}' });
    assert.ok(capturedCall);
    assert.equal(capturedCall.file, '/opt/homebrew/bin/claude');
    assert.deepEqual(capturedCall.args, [
      '-p',
      '--model',
      'sonnet',
      '--safe-mode',
      '--disable-slash-commands',
      '--tools',
      '',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--output-format',
      'text',
    ]);
    assert.equal(capturedCall.opts.shell, false);
    assert.equal(capturedCall.opts.timeout, 120000);
    assert.equal(capturedCall.opts.maxBuffer, 262144);
    assert.equal(capturedCall.opts.windowsHide, true);
    assert.equal(capturedCall.stdinData, 'dark techno stage');
    assert.equal(capturedCall.cwdExistedDuringRun, true);
    assert.ok(capturedCall.opts.cwd.startsWith(os.tmpdir()));
    assert.equal(fs.existsSync(capturedCall.opts.cwd), false, 'temp cwd must be deleted after run');
    assert.equal(
      Object.keys(capturedCall.opts.env).some((k) => k.toUpperCase() === 'NODE_OPTIONS'),
      false,
      'case-insensitive NODE_OPTIONS must be stripped from child env',
    );
  } finally {
    if (prevNodeOptions === undefined) delete process.env.node_options;
    else process.env.node_options = prevNodeOptions;
  }
});

test('onRun handles missing tool, timeouts, non-JSON stdout, spawn throws, per-window cancel, and post-run TOCTOU checks', async () => {
  const { event: ev1 } = makeEvent({ id: 10 });

  // 1. Tool missing from find()
  const missingHandlers = createAiHelperIpcHandlers({ find: () => [] });
  assert.deepEqual(await missingHandlers.onRun(ev1, 'claude', 'hello'), {
    ok: false,
    error: "It isn't installed.",
  });

  // 2. Timeout
  const timeoutHandlers = createAiHelperIpcHandlers({
    find: () => [{ id: 'claude', label: 'Claude Code', file: '/bin/claude' }],
    execFileImpl: (_f, _a, _o, cb) => {
      setImmediate(() => cb(Object.assign(new Error('timed out'), { killed: true, code: 'ETIMEDOUT' }), ''));
      return { stdin: { on: () => {}, end: () => {} }, kill: () => {} };
    },
  });
  assert.deepEqual(await timeoutHandlers.onRun(ev1, 'claude', 'hello'), {
    ok: false,
    error: 'It took too long.',
  });

  // 3. Synchronous spawn throw frees the activeRun slot and cleans up temp dir
  let firstAttempt = true;
  let thrownCwd = null;
  const throwThenSucceed = createAiHelperIpcHandlers({
    find: () => [{ id: 'claude', label: 'Claude Code', file: '/bin/claude' }],
    execFileImpl: (_f, _a, opts, cb) => {
      if (firstAttempt) {
        firstAttempt = false;
        thrownCwd = opts.cwd;
        throw new Error('spawn explosion');
      }
      setImmediate(() => cb(null, '{"v":1}'));
      return { stdin: { on: () => {}, end: () => {} }, kill: () => {} };
    },
  });
  assert.deepEqual(await throwThenSucceed.onRun(ev1, 'claude', 'hello'), {
    ok: false,
    error: 'It stopped with an error.',
  });
  assert.equal(fs.existsSync(thrownCwd), false);
  assert.deepEqual(await throwThenSucceed.onRun(ev1, 'claude', 'retry'), {
    ok: true,
    text: '{"v":1}',
  });

  // 4. Per-window cancel(otherId) leaves window 10 alone while cancel(10) kills child & deletes temp dir; concurrent run rejected
  let pendingCb = null;
  let pendingCwd = null;
  let killed = false;
  const cancelHandlers = createAiHelperIpcHandlers({
    find: () => [{ id: 'claude', label: 'Claude Code', file: '/bin/claude' }],
    execFileImpl: (_f, _a, opts, cb) => {
      pendingCwd = opts.cwd;
      pendingCb = cb;
      return {
        stdin: { on: () => {}, end: () => {} },
        kill: () => {
          killed = true;
          setImmediate(() => pendingCb(Object.assign(new Error('killed'), { killed: true }), ''));
        },
      };
    },
  });
  const runPromise = cancelHandlers.onRun(ev1, 'claude', 'long run');
  await assert.rejects(() => cancelHandlers.onRun(ev1, 'claude', 'second'), /already running/);
  await cancelHandlers.cancel(999);
  assert.equal(killed, false, 'cancel(999) must not kill window 10 run');
  await cancelHandlers.cancel(10);
  assert.equal(killed, true);
  assert.deepEqual(await runPromise, { ok: false, error: 'It stopped with an error.' });
  assert.equal(fs.existsSync(pendingCwd), false);

  // 5. Post-run TOCTOU: sender became restricted or navigated away before child exited
  let restricted = false;
  const senderState = makeEvent({ id: 22 });
  const toctouHandlers = createAiHelperIpcHandlers({
    isRestricted: () => restricted,
    find: () => [{ id: 'claude', label: 'Claude Code', file: '/bin/claude' }],
    execFileImpl: (_f, _a, _o, cb) => {
      setImmediate(() => {
        restricted = true;
        cb(null, '{"v":1}');
      });
      return { stdin: { on: () => {}, end: () => {} }, kill: () => {} };
    },
  });
  assert.deepEqual(await toctouHandlers.onRun(senderState.event, 'claude', 'hello'), {
    ok: false,
    error: 'It stopped with an error.',
  });

  restricted = false;
  const navHandlers = createAiHelperIpcHandlers({
    find: () => [{ id: 'claude', label: 'Claude Code', file: '/bin/claude' }],
    execFileImpl: (_f, _a, _o, cb) => {
      setImmediate(() => {
        senderState.setUrl('https://attacker.example/');
        cb(null, '{"v":1}');
      });
      return { stdin: { on: () => {}, end: () => {} }, kill: () => {} };
    },
  });
  assert.deepEqual(await navHandlers.onRun(makeEvent({ id: 23 }).event, 'claude', 'hello'), {
    ok: true,
    text: '{"v":1}',
  });
  const navState = makeEvent({ id: 24 });
  const navRun = createAiHelperIpcHandlers({
    find: () => [{ id: 'claude', label: 'Claude Code', file: '/bin/claude' }],
    execFileImpl: (_f, _a, _o, cb) => {
      setImmediate(() => {
        navState.setUrl('https://attacker.example/');
        cb(null, '{"v":1}');
      });
      return { stdin: { on: () => {}, end: () => {} }, kill: () => {} };
    },
  });
  assert.deepEqual(await navRun.onRun(navState.event, 'claude', 'hello'), {
    ok: false,
    error: 'It stopped with an error.',
  });
});
