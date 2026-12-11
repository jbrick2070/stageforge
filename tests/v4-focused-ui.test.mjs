import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const { resolveInitialUiDensity } = await compiler.ssrLoadModule('/src/data/uiDensity.ts');
const { SHIPPED_SPRINTS, UPCOMING_SPRINTS, XR_HEADLINER_TEASER } = await compiler.ssrLoadModule('/src/data/sprintBoard.ts');

test('resolveInitialUiDensity defaults real users to focused and automation/?probe/?view to full, with URL & storage overrides', () => {
  // Real user defaults to focused
  assert.equal(resolveInitialUiDensity('', { webdriver: false, stored: null }), 'focused');
  // Real user stored preference respected
  assert.equal(resolveInitialUiDensity('', { webdriver: false, stored: 'full' }), 'full');
  assert.equal(resolveInitialUiDensity('', { webdriver: false, stored: 'focused' }), 'focused');
  // Invalid stored value falls back to focused
  assert.equal(resolveInitialUiDensity('', { webdriver: false, stored: 'garbage' }), 'focused');

  // Automation, ?probe, and ?view default to full (keeps legacy E2E harnesses intact)
  assert.equal(resolveInitialUiDensity('', { webdriver: true, stored: 'focused' }), 'full');
  assert.equal(resolveInitialUiDensity('?probe', { webdriver: false, stored: 'focused' }), 'full');
  assert.equal(resolveInitialUiDensity('?view', { webdriver: false, stored: 'focused' }), 'full');

  // Explicit URL override wins over everything (including webdriver and ?probe)
  assert.equal(resolveInitialUiDensity('?probe&ui=focused', { webdriver: true, stored: 'full' }), 'focused');
  assert.equal(resolveInitialUiDensity('?density=focused', { webdriver: true, stored: null }), 'focused');
  assert.equal(resolveInitialUiDensity('?ui=full', { webdriver: false, stored: 'focused' }), 'full');
  assert.equal(resolveInitialUiDensity('?density=full', { webdriver: false, stored: null }), 'full');
});

test('public splash and sprint board copy remain executive-grade and free of overclaims or forbidden copy', async () => {
  const splashSrc = await readFile(new URL('../src/components/LdiVegasSplash.tsx', import.meta.url), 'utf8');
  const boardSrc = await readFile(new URL('../src/data/sprintBoard.ts', import.meta.url), 'utf8');
  const combined = `${splashSrc}\n${boardSrc}`;

  // Executive-grade copy guard
  assert.doesNotMatch(combined, /boring day job|healthcare|\bamateurs\b|\$50k|vibe-coded|all week/i);
  // Must not imply optical GDTF parity or "deep QA across DMX, GDTF, MVR"
  assert.doesNotMatch(combined, /deep QA across DMX, GDTF, MVR/i);
  // Required functional labels for XR and Help preserved
  assert.equal(XR_HEADLINER_TEASER.badge, 'LDI HEADLINER · LIVE NOW');
  assert.match(splashSrc, /Launch One-Tap XR Show/);
  assert.match(splashSrc, /4-Step Interactive Guide/);
  assert.ok(SHIPPED_SPRINTS.some(s => s.id === 'V1'));
  assert.ok(SHIPPED_SPRINTS.some(s => s.id === 'V2'));
  assert.ok(SHIPPED_SPRINTS.some(s => s.id === 'V3'));
  assert.ok(SHIPPED_SPRINTS.some(s => s.id === 'V4'));
  assert.ok(SHIPPED_SPRINTS.some(s => s.id === 'V2b'));
  assert.ok(SHIPPED_SPRINTS.some(s => s.id === 'V2c'));
  assert.ok(UPCOMING_SPRINTS.some(s => s.id === 'XR3'));
  assert.ok(!UPCOMING_SPRINTS.some(s => s.id === 'D4b' || s.id === 'E1' || s.id === 'V2c'));
});
