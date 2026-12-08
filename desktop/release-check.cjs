'use strict';

const RELEASES_API_URL = 'https://api.github.com/repos/jbrick2070/stageforge/releases/latest';
const RELEASES_PAGE_PREFIX = 'https://github.com/jbrick2070/stageforge/releases';

function parseSemverCore(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^v/i, '');
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(cleaned);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] || '',
  };
}

/**
 * Compare two semver strings: returns -1 if a < b, 0 if equal, 1 if a > b, or null if invalid.
 */
function compareSemver(a, b) {
  const pa = parseSemverCore(a);
  const pb = parseSemverCore(b);
  if (!pa || !pb) return null;
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  if (pa.prerelease === pb.prerelease) return 0;
  // SemVer 2.0.0 section 11.4: compare dot-separated pre-release identifiers numerically when both are numeric.
  const aParts = pa.prerelease.split('.');
  const bParts = pb.prerelease.split('.');
  const len = Math.max(aParts.length, bParts.length);
  for (let i = 0; i < len; i += 1) {
    if (i >= aParts.length) return -1;
    if (i >= bParts.length) return 1;
    const aId = aParts[i];
    const bId = bParts[i];
    if (aId === bId) continue;
    const aNum = /^\d+$/.test(aId);
    const bNum = /^\d+$/.test(bId);
    if (aNum && bNum) return Number(aId) > Number(bId) ? 1 : -1;
    if (aNum !== bNum) return aNum ? -1 : 1;
    return aId > bId ? 1 : -1;
  }
  return 0;
}

function isAllowedReleaseUrl(url) {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      parsed.origin === 'https://github.com' &&
      (parsed.pathname === '/jbrick2070/stageforge/releases' ||
        parsed.pathname.startsWith('/jbrick2070/stageforge/releases/'))
    );
  } catch {
    return false;
  }
}

/**
 * Manual GitHub Releases update check (DL17 — no electron-updater / no silent auto-install).
 */
async function checkLatestGithubRelease({ currentVersion, fetchImpl = globalThis.fetch, timeoutMs = 8_000 } = {}) {
  if (typeof fetchImpl !== 'function') {
    return { status: 'error', currentVersion, error: 'Network fetch is unavailable in this environment.' };
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(RELEASES_API_URL, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `StageForge/${currentVersion || 'unknown'}`,
      },
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (res.status === 404) {
      return {
        status: 'up-to-date',
        currentVersion,
        latestVersion: currentVersion,
        releaseUrl: RELEASES_PAGE_PREFIX,
        note: 'No published GitHub Releases yet.',
      };
    }
    if (!res.ok) {
      return { status: 'error', currentVersion, error: `GitHub Releases returned HTTP ${res.status}.` };
    }
    const body = await res.json();
    const tag = typeof body?.tag_name === 'string' ? body.tag_name.trim() : '';
    const latestVersion = tag.replace(/^v/i, '');
    const cmp = compareSemver(currentVersion, latestVersion);
    if (cmp === null) {
      return { status: 'error', currentVersion, error: 'Could not parse release version from GitHub.' };
    }
    const releaseUrl = isAllowedReleaseUrl(body?.html_url) ? body.html_url : RELEASES_PAGE_PREFIX;
    const releaseName = typeof body?.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : `StageForge ${latestVersion}`;
    if (cmp < 0) {
      return {
        status: 'update-available',
        currentVersion,
        latestVersion,
        releaseName,
        releaseUrl,
      };
    }
    return {
      status: 'up-to-date',
      currentVersion,
      latestVersion,
      releaseName,
      releaseUrl,
    };
  } catch (err) {
    const isAbort = err && err.name === 'AbortError';
    return {
      status: 'error',
      currentVersion,
      error: isAbort ? 'Update check timed out.' : (err instanceof Error ? err.message : 'Update check failed.'),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

module.exports = {
  RELEASES_API_URL,
  RELEASES_PAGE_PREFIX,
  parseSemverCore,
  compareSemver,
  isAllowedReleaseUrl,
  checkLatestGithubRelease,
};
