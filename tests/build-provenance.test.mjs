import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveBuildProvenance } from '../scripts/build-provenance.mjs';

test('Sprint 197: resolveBuildProvenance handles clean, dirty, status failure, CI fallbacks, and hostile env', () => {
  // Clean git tree passes --no-optional-locks, --untracked-files=no, timeout, windowsHide
  const calls = [];
  const clean = resolveBuildProvenance({
    env: {},
    exec: (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      if (args.includes('rev-parse')) return 'AbCd123\n';
      if (args.includes('status')) return '';
      throw new Error('unexpected');
    },
  });
  assert.equal(clean, 'abcd123');
  assert.deepEqual(calls[0].args, ['--no-optional-locks', 'rev-parse', '--short', 'HEAD']);
  assert.deepEqual(calls[1].args, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=no']);
  assert.equal(calls[0].opts.timeout, 3000);
  assert.equal(calls[0].opts.windowsHide, true);

  // Dirty tracked tree appends -dirty
  const dirty = resolveBuildProvenance({
    env: {},
    exec: (_cmd, args) => (args.includes('rev-parse') ? '15b397a\n' : ' M src/xr/xrVisitReport.ts\n'),
  });
  assert.equal(dirty, '15b397a-dirty');

  // Status check failure fails closed to -dirty (never certifies clean)
  const statusErr = resolveBuildProvenance({
    env: {},
    exec: (_cmd, args) => {
      if (args.includes('rev-parse')) return '15b397a\n';
      throw new Error('index lock timeout');
    },
  });
  assert.equal(statusErr, '15b397a-dirty');

  // Git unavailable: STAGEFORGE_BUILD_SHA takes precedence over GITHUB_SHA, lowercased & sliced to 12 hex chars
  const noGit = () => { throw new Error('git missing'); };
  assert.equal(
    resolveBuildProvenance({
      exec: noGit,
      env: {
        STAGEFORGE_BUILD_SHA: '  ABCDEF0123456789ABCDEF0123456789ABCDEF01  ',
        GITHUB_SHA: '9999999999999999999999999999999999999999',
      },
    }),
    'abcdef012345',
  );
  assert.equal(
    resolveBuildProvenance({
      exec: noGit,
      env: { GITHUB_SHA: '0123456789ABCDEF0123456789ABCDEF01234567' },
    }),
    '0123456789ab',
  );

  // Hostile or malformed env falls back cleanly to 'dev'
  for (const bad of ['', 'main', '1234-dirty', 'abc;rm -rf /', 'xyz12345']) {
    assert.equal(resolveBuildProvenance({ exec: noGit, env: { STAGEFORGE_BUILD_SHA: bad, GITHUB_SHA: bad } }), 'dev', bad);
  }
});
