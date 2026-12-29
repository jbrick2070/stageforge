import { execFileSync } from 'node:child_process';

const SHA_RE = /^[0-9a-f]{4,40}$/i;
const GIT_OPTS = {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'ignore'],
  timeout: 3000,
  windowsHide: true,
};

/**
 * Resolve the build provenance stamp injected as `__STAGEFORGE_BUILD__`.
 * Precedence: Git HEAD (+ `-dirty` for tracked changes or failed status checks)
 *   -> `STAGEFORGE_BUILD_SHA` -> `GITHUB_SHA` -> `'dev'`.
 * Note: `--untracked-files=no` ignores scratch/temp files; untracked build inputs remain outside tracked provenance.
 */
export function resolveBuildProvenance({ exec = execFileSync, env = process.env } = {}) {
  try {
    const raw = String(exec('git', ['--no-optional-locks', 'rev-parse', '--short', 'HEAD'], GIT_OPTS)).trim();
    if (SHA_RE.test(raw)) {
      const sha = raw.toLowerCase();
      try {
        const status = String(
          exec('git', ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=no'], GIT_OPTS),
        ).trim();
        return status.length > 0 ? `${sha}-dirty` : sha;
      } catch {
        // Fail closed: never certify a clean tree when status could not be checked.
        return `${sha}-dirty`;
      }
    }
  } catch {
    // Fall through to CI environment variables.
  }

  for (const key of ['STAGEFORGE_BUILD_SHA', 'GITHUB_SHA']) {
    const value = env?.[key];
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (SHA_RE.test(trimmed)) return trimmed.toLowerCase().slice(0, 12);
  }
  return 'dev';
}
