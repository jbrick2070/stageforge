'use strict';

// Pure Electron main-process discovery and tool-less one-shot runner for Easy Build's
// optional local AI helper (`stageforge:ai-helper-find`, `stageforge:ai-helper-run`).
//
// Security notes (Fable 5.2 pre-code review):
// - Only `claude` is allow-listed for direct desktop execution because it supports
//   `--tools ""`, `--safe-mode`, `--disable-slash-commands`, `--strict-mcp-config`, and
//   `--no-session-persistence` (zero file, shell, hook, skill, or MCP access). `agy`
//   currently has no `--tools ""` equivalent to disable `read_file`, so Antigravity users
//   use Easy Build's zero-privilege Copy/Paste prompt flow.
// - On Windows only `.exe` binaries count (`.cmd` / `.bat` shims are skipped so `shell: false`
//   is never weakened). Relative and UNC directory entries are skipped.
// - Host file paths, stderr, and arbitrary non-JSON stdout never cross IPC: `onFind` returns
//   only `{ id, label }`, and `onRun` returns only an extracted JSON object slice (<= 4,096 chars).

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isAppPage, isEditorPage } = require('./protocol.cjs');
const { isAuthorizedDmxSender } = require('./dmx-ipc.cjs');

const MAX_PROMPT_CHARS = 4000;
const MAX_STDIO_CHARS = 262144;
const MAX_JSON_REPLY_CHARS = 4096;
const RUN_TIMEOUT_MS = 120000;
const CANCEL_FALLBACK_MS = 1500;
// execFile's own timeout sends one SIGTERM and waits for the child to close. A child that ignores
// it would hold the single run slot forever, so a hard stop SIGKILLs and frees the slot after this.
const HARD_STOP_MS = RUN_TIMEOUT_MS + 2 * CANCEL_FALLBACK_MS;
const BUSY_ERROR = 'Your AI is still working on the last request.';

const BLOCKED_ENV_UPPER = new Set([
  'NODE_OPTIONS',
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_NO_ATTACH_CONSOLE',
]);

// Flags verified against Claude Code CLI 2.1.352 (`claude --help` on 2026-12-18):
// `--safe-mode` disables hooks/plugins/customizations and `--disable-slash-commands`
// disables skills/commands alongside `--tools ""` and `--strict-mcp-config`.
const AI_TOOLS = Object.freeze([
  Object.freeze({
    id: 'claude',
    label: 'Claude Code',
    winExe: 'claude.exe',
    posixBin: 'claude',
    stdinPrompt: true,
    args: Object.freeze([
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
    ]),
  }),
]);

const TOOL_BY_ID = new Map(AI_TOOLS.map((t) => [t.id, t]));

function stripDirQuotes(dir) {
  if (typeof dir !== 'string') return '';
  return dir.trim().replace(/^"+|"+$/g, '').trim();
}

function isSafeAbsoluteDir(dir, platform) {
  const trimmed = stripDirQuotes(dir);
  if (!trimmed) return false;
  // Reject Windows/POSIX UNC network shares (`\\server\share` or `//server/share`).
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) return false;
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  return pathImpl.isAbsolute(trimmed);
}

function buildSearchDirs({ pathEnv, platform, homedir, localAppData }) {
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const delimiter = platform === 'win32' ? ';' : ':';
  const rawDirs = [];

  if (typeof homedir === 'string' && homedir.trim()) {
    rawDirs.push(pathImpl.join(homedir.trim(), '.local', 'bin'));
  }
  if (platform === 'win32' && typeof localAppData === 'string' && localAppData.trim()) {
    rawDirs.push(pathImpl.join(localAppData.trim(), 'agy', 'bin'));
  }
  if (platform === 'darwin') {
    rawDirs.push('/opt/homebrew/bin', '/usr/local/bin');
  }
  if (typeof pathEnv === 'string' && pathEnv) {
    for (const part of pathEnv.split(delimiter)) {
      rawDirs.push(part);
    }
  }

  const seen = new Set();
  const out = [];
  for (const candidate of rawDirs) {
    if (!isSafeAbsoluteDir(candidate, platform)) continue;
    const norm = pathImpl.normalize(stripDirQuotes(candidate));
    const key = platform === 'win32' ? norm.toLowerCase() : norm;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(norm);
  }
  return out;
}

function findAiTools(options = {}) {
  const platform = options.platform || process.platform;
  const pathEnv = typeof options.pathEnv === 'string' ? options.pathEnv : (process.env.PATH ?? '');
  const homedir = typeof options.homedir === 'string' ? options.homedir : os.homedir();
  const localAppData = typeof options.localAppData === 'string' ? options.localAppData : (process.env.LOCALAPPDATA ?? '');
  const exists = typeof options.exists === 'function' ? options.exists : fs.existsSync;
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const dirs = buildSearchDirs({ pathEnv, platform, homedir, localAppData });

  const found = [];
  for (const tool of AI_TOOLS) {
    const fileName = platform === 'win32' ? tool.winExe : tool.posixBin;
    let matchedPath = null;
    for (const dir of dirs) {
      const candidate = pathImpl.join(dir, fileName);
      let ok = false;
      try {
        ok = Boolean(exists(candidate));
      } catch {
        ok = false;
      }
      if (ok) {
        matchedPath = candidate;
        break;
      }
    }
    if (matchedPath) {
      found.push({ id: tool.id, label: tool.label, file: matchedPath });
    }
  }
  return found;
}

function buildSanitizedEnv(baseEnv = process.env) {
  const env = {};
  for (const [key, value] of Object.entries(baseEnv || {})) {
    if (typeof value !== 'string') continue;
    if (BLOCKED_ENV_UPPER.has(key.toUpperCase())) continue;
    env[key] = value;
  }
  return env;
}

function extractBoundedJsonSlice(rawText) {
  if (typeof rawText !== 'string' || !rawText) return null;
  const capped = rawText.length > MAX_STDIO_CHARS ? rawText.slice(0, MAX_STDIO_CHARS) : rawText;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(capped);
  const source = fenced ? fenced[1] : capped;
  const firstBrace = source.indexOf('{');
  const lastBrace = source.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;
  const slice = source.slice(firstBrace, lastBrace + 1).trim();
  if (!slice || slice.length > MAX_JSON_REPLY_CHARS) return null;
  return slice;
}

function removeTempDirSafe(tmpDir) {
  if (!tmpDir) return;
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Best-effort cleanup of empty temporary directory.
  }
}

function assertAuthorizedEditorSender(event, isRestricted) {
  if (!isAuthorizedDmxSender(event)) {
    throw new Error('Unauthorized AI helper request.');
  }
  const url = event.sender.getURL();
  if (!isEditorPage(url)) {
    throw new Error('AI helper is only available in the Studio editor.');
  }
  if (isRestricted(event.sender.id)) {
    throw new Error('AI helper is disabled in viewer mode.');
  }
}

function createAiHelperIpcHandlers(options = {}) {
  const isRestricted = typeof options.isRestricted === 'function' ? options.isRestricted : () => false;
  const execFileImpl = typeof options.execFileImpl === 'function' ? options.execFileImpl : execFile;
  const find = typeof options.find === 'function'
    ? options.find
    : () => findAiTools({
        pathEnv: process.env.PATH ?? '',
        platform: process.platform,
        homedir: os.homedir(),
        localAppData: process.env.LOCALAPPDATA ?? '',
        exists: (candidate) => {
          try {
            return fs.statSync(candidate).isFile();
          } catch {
            return false;
          }
        },
      });

  let activeRun = null;
  let closed = false;

  async function onFind(event) {
    if (closed) throw new Error('StageForge is shutting down.');
    assertAuthorizedEditorSender(event, isRestricted);
    const list = find();
    return Array.isArray(list)
      ? list.map(({ id, label }) => ({ id, label }))
      : [];
  }

  async function onRun(event, toolId, prompt) {
    if (closed) throw new Error('StageForge is shutting down.');
    assertAuthorizedEditorSender(event, isRestricted);

    if (typeof toolId !== 'string' || !TOOL_BY_ID.has(toolId)) {
      throw new Error('Unknown AI helper tool.');
    }
    if (
      typeof prompt !== 'string'
      || prompt.length < 1
      || prompt.length > MAX_PROMPT_CHARS
      || prompt.trim().length === 0
      || prompt.includes('\0')
    ) {
      throw new Error('Invalid AI helper prompt.');
    }
    if (activeRun !== null) {
      return { ok: false, error: BUSY_ERROR };
    }

    const toolSpec = TOOL_BY_ID.get(toolId);
    const available = find();
    const matched = Array.isArray(available) ? available.find((item) => item.id === toolId) : null;
    if (!matched || typeof matched.file !== 'string' || !matched.file) {
      return { ok: false, error: "It isn't installed." };
    }

    const senderId = event.sender.id;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stageforge-ai-'));
    const env = buildSanitizedEnv(process.env);

    return await new Promise((resolve) => {
      let settled = false;
      let resolveDone = () => {};
      const donePromise = new Promise((r) => {
        resolveDone = r;
      });

      const run = {
        senderId,
        tmpDir,
        child: null,
        canceled: false,
        cleaned: false,
        cancelTimer: null,
        hardStopTimer: null,
        finish: null,
        donePromise,
      };
      activeRun = run;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (run.cancelTimer !== null) {
          clearTimeout(run.cancelTimer);
          run.cancelTimer = null;
        }
        if (run.hardStopTimer !== null) {
          clearTimeout(run.hardStopTimer);
          run.hardStopTimer = null;
        }
        if (activeRun === run) {
          activeRun = null;
        }
        if (!run.cleaned) {
          run.cleaned = true;
          removeTempDirSafe(tmpDir);
        }
        resolveDone();
        resolve(result);
      };
      run.finish = finish;

      let child;
      try {
        child = execFileImpl(
          matched.file,
          [...toolSpec.args],
          {
            shell: false,
            cwd: tmpDir,
            env,
            timeout: RUN_TIMEOUT_MS,
            maxBuffer: MAX_STDIO_CHARS,
            windowsHide: true,
            encoding: 'utf8',
          },
          (err, stdout) => {
            const senderGone =
              run.canceled
              || closed
              || event.sender.isDestroyed()
              || !isAppPage(event.sender.getURL())
              || !isEditorPage(event.sender.getURL())
              || isRestricted(senderId);

            if (senderGone) {
              finish({ ok: false, error: 'It stopped with an error.' });
              return;
            }
            if (err) {
              if (err.code === 'ENOENT') {
                finish({ ok: false, error: "It isn't installed." });
                return;
              }
              if (
                err.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
                && (err.code === 'ETIMEDOUT' || err.killed)
              ) {
                finish({ ok: false, error: 'It took too long.' });
                return;
              }
              finish({ ok: false, error: 'It stopped with an error.' });
              return;
            }
            const jsonSlice = extractBoundedJsonSlice(typeof stdout === 'string' ? stdout : String(stdout ?? ''));
            if (!jsonSlice) {
              finish({ ok: false, error: "The AI's answer wasn't a stage recipe." });
              return;
            }
            finish({ ok: true, text: jsonSlice });
          },
        );
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          finish({ ok: false, error: "It isn't installed." });
        } else {
          finish({ ok: false, error: 'It stopped with an error.' });
        }
        return;
      }

      run.child = child;
      if (!settled) {
        run.hardStopTimer = setTimeout(() => {
          run.hardStopTimer = null;
          try {
            if (run.child && typeof run.child.kill === 'function') {
              run.child.kill('SIGKILL');
            }
          } catch {
            // Child may already have exited.
          }
          finish({ ok: false, error: 'It took too long.' });
        }, HARD_STOP_MS);
        if (typeof run.hardStopTimer.unref === 'function') {
          run.hardStopTimer.unref();
        }
      }
      if (child && child.stdin) {
        if (typeof child.stdin.on === 'function') {
          child.stdin.on('error', () => {});
        }
        if (toolSpec.stdinPrompt && typeof child.stdin.end === 'function') {
          child.stdin.end(prompt, 'utf8');
        } else if (typeof child.stdin.end === 'function') {
          child.stdin.end();
        }
      }
    });
  }

  function cancel(senderId) {
    if (!activeRun) return Promise.resolve();
    if (senderId !== undefined && activeRun.senderId !== senderId) {
      return Promise.resolve();
    }
    const run = activeRun;
    run.canceled = true;
    try {
      if (run.child && typeof run.child.kill === 'function') {
        run.child.kill();
      }
    } catch {
      // Child may already have exited.
    }
    if (run.cancelTimer === null && typeof run.finish === 'function') {
      run.cancelTimer = setTimeout(() => {
        try {
          if (run.child && typeof run.child.kill === 'function') {
            run.child.kill('SIGKILL');
          }
        } catch {
          // Child may already have exited.
        }
        run.finish({ ok: false, error: 'It stopped with an error.' });
      }, CANCEL_FALLBACK_MS);
      if (typeof run.cancelTimer.unref === 'function') {
        run.cancelTimer.unref();
      }
    }
    return run.donePromise;
  }

  // Renderer-initiated cancel (Close button, leaving Easy Build). A window may only stop its own run,
  // and viewer-mode windows may still stop a run they started before switching.
  async function onCancel(event) {
    if (!isAuthorizedDmxSender(event)) return false;
    await cancel(event.sender.id);
    return true;
  }

  function closeAdmissions() {
    closed = true;
    void cancel();
  }

  function hasWork() {
    return activeRun !== null;
  }

  function drain() {
    return cancel();
  }

  return {
    onFind,
    onRun,
    onCancel,
    cancel,
    closeAdmissions,
    hasWork,
    drain,
  };
}

module.exports = {
  AI_TOOLS,
  findAiTools,
  extractBoundedJsonSlice,
  createAiHelperIpcHandlers,
};
