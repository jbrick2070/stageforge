import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * Wave F determinism (`FL7`): the spectacle core, importers and the pure v24 data layer may not read wall clocks,
 * draw randomness or integrate frame deltas. All time comes from the frame / offline clock passed in; all variation
 * from seeded PRNGs. Only the future live LTC host clock adapter (`ltcHostClock.ts`) is exempt.
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const EXEMPT = new Set(['ltcHostClock.ts']);

function walk(dir) {
  const out = [];
  let entries = [];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const name of entries) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...walk(abs));
    else if (/\.(?:ts|tsx|mjs|js)$/.test(name)) out.push(abs);
  }
  return out;
}

const stripComments = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:\\])\/\/.*$/gm, '$1');

const FORBIDDEN = [
  { label: 'Math.random', re: /\bMath\s*\.\s*random\b/ },
  { label: 'performance.now', re: /\bperformance\s*\.\s*now\b/ },
  { label: 'Date.now', re: /\bDate\s*\.\s*now\b/ },
  { label: 'new Date( (wall clock)', re: /\bnew\s+Date\s*\(/ },
  { label: 'crypto.getRandomValues / randomUUID', re: /\bgetRandomValues\b|\brandomUUID\b/ },
  { label: 'frame.dtSec (frame-delta read)', re: /[\w$)\]]\s*(?:\?\.|\.)\s*dt(?:Sec|Ms)?\b/ },
  { label: '+= / -= dt (frame-delta integration)', re: /[+-]=\s*(?:this\.)?dt(?:Sec|Ms)?\b/ },
  { label: '+ dt / - dt (frame-delta accumulation)', re: /[\w$)\]]\s*[+-]\s*(?:this\.)?dt(?:Sec|Ms)?\b|\b(?:this\.)?dt(?:Sec|Ms)?\s*[+-]\s*[\w$(]/ },
];

const files = [
  ...walk(join(ROOT, 'src', 'spectacle')),
  ...walk(join(ROOT, 'src', 'importers')),
  ...walk(join(ROOT, 'src', 'components', 'spectacle')),
  ...walk(join(ROOT, 'src', 'showControl', 'ltc')),
  join(ROOT, 'src', 'data', 'spectacleSemantics.ts'),
  join(ROOT, 'src', 'data', 'spectacleEdit.ts'),
];

test('Wave F scanned set is non-empty and covers core, importers, semantics and the edit API', () => {
  const rel = files.map((f) => relative(ROOT, f).replace(/\\/g, '/'));
  for (const required of [
    'src/spectacle/core/spectacleRuntime.ts',
    'src/spectacle/core/roomFlashGovernor.ts',
    'src/spectacle/core/blackoutGate.ts',
    'src/spectacle/core/xrAdmission.ts',
    'src/importers/csvReader.ts',
    'src/data/spectacleSemantics.ts',
    'src/data/spectacleEdit.ts',
    'src/spectacle/core/programScheduler.ts',
    'src/components/spectacle/SpectacleBuilderPanel.tsx',
    'src/showControl/ltc/ltcDecoder.ts',
    'src/showControl/ltc/ltcTrackMap.ts',
    'src/spectacle/venue/lagoonVenue.ts',
    'src/spectacle/shows/lagoonNocturne/lagoonShow.ts',
  ]) assert.ok(rel.includes(required), `${required} is scanned`);
});

test('Wave F spectacle/importer code never uses wall clocks, Math.random or += dt', () => {
  const violations = [];
  for (const file of files) {
    const name = file.split(/[\\/]/).pop();
    if (EXEMPT.has(name)) continue;
    const src = stripComments(readFileSync(file, 'utf8'));
    for (const { label, re } of FORBIDDEN) {
      if (re.test(src)) violations.push(`${relative(ROOT, file)}: ${label}`);
    }
  }
  assert.deepEqual(violations, []);
});

test('the purity scanner itself catches each forbidden pattern', () => {
  const samples = [
    'x = Math.random();', 't = performance.now();', 'd = Date.now()', 'phase += dt;', 'this.t += dtSec;', 'this.t -= dt;',
    'const t = frame.dtSec * 2;', 'frame?.dtMs', 'next = phase + dt;', 'left = budget - dtMs;', 'x = t + this.dtSec',
    'next = dt + phase;', 'diff = dtSec - offset;',
    'const d = new Date();', 'new Date (0)', 'crypto.getRandomValues(buf)', 'crypto.randomUUID()',
  ];
  for (const sample of samples) assert.ok(FORBIDDEN.some(({ re }) => re.test(stripComments(sample))), sample);
  for (const clean of ['// performance.now() is forbidden here', 'evaluate(clockMs, dtSec, dark)', 'const dtLabel = 1;', 'x = a + dtLabel']) {
    assert.ok(!FORBIDDEN.some(({ re }) => re.test(stripComments(clean))), clean);
  }
});
