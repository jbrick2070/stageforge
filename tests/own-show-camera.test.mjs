import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());

const { ownShowCamera } = await vite.ssrLoadModule('/src/data/ownShowCamera.ts');
const { EASY_KITS, buildRigFromRecipe } = await vite.ssrLoadModule('/src/data/easyBuild.ts');

const ALLOWED = new Set(['foh', 'wide_arena', 'stage_side', 'front_row']);
const ROLES = ['intro', 'groove', 'build', 'drop', 'breakdown', 'rebuild', 'finale', 'outro'];

function pos(overrides = {}) {
  return {
    sectionId: 'groove',
    sectionIndex: 1,
    roleOccurrence: 1,
    label: 'Groove',
    bar: 8,
    barInSection: 0,
    sectionBars: 16,
    sectionProgress: 0,
    stepInBar: 0,
    stepInSection: 0,
    step: 128,
    totalBars: 64,
    totalSteps: 1024,
    openingStep: 1_000_000,
    isOpeningTransition: false,
    beforeDownbeat: false,
    finished: false,
    ...overrides,
  };
}

function makeRig(venue, stageWidth = 14, stageDepth = 8) {
  const base = buildRigFromRecipe({ ...EASY_KITS.club, room: venue });
  return { ...base, venue, stageWidth, stageDepth };
}

test('Sprint 167: ownShowCamera maps every role in every room and returns only allowed presets', () => {
  const expected = {
    club: { intro: 'foh', groove: 'stage_side', build: 'front_row', drop: 'wide_arena', breakdown: 'front_row', rebuild: 'stage_side', finale: 'wide_arena', outro: 'foh' },
    warehouse: { intro: 'foh', groove: 'stage_side', build: 'front_row', drop: 'wide_arena', breakdown: 'front_row', rebuild: 'stage_side', finale: 'wide_arena', outro: 'foh' },
    arena: { intro: 'foh', groove: 'stage_side', build: 'foh', drop: 'wide_arena', breakdown: 'stage_side', rebuild: 'stage_side', finale: 'wide_arena', outro: 'foh' },
    festival: { intro: 'foh', groove: 'stage_side', build: 'foh', drop: 'wide_arena', breakdown: 'stage_side', rebuild: 'stage_side', finale: 'wide_arena', outro: 'foh' },
  };
  for (const [venue, map] of Object.entries(expected)) {
    const rig = makeRig(venue, 14, 8);
    for (const role of ROLES) {
      const got = ownShowCamera(pos({ sectionId: role }), rig, false);
      assert.equal(ALLOWED.has(got), true, `unexpected preset ${got}`);
      assert.equal(got, map[role], `${venue}/${role}`);
    }
  }
});

test('Sprint 167: ownShowCamera respects still, short sections, breathing, wide festival, and deep runway', () => {
  const club = makeRig('club', 12, 8);
  assert.equal(ownShowCamera(pos({ sectionId: 'drop' }), club, true), 'foh');
  assert.equal(ownShowCamera(pos({ sectionId: 'drop', beforeDownbeat: true }), club, false), 'foh');
  assert.equal(ownShowCamera(pos({ sectionId: 'drop', finished: true }), club, false), 'foh');
  assert.equal(ownShowCamera(pos({ sectionId: 'drop', sectionBars: 4 }), club, false), 'foh');

  // 48-bar drop breathes to foh on bars 16..31 and returns to wide_arena on bars 32..47
  assert.equal(ownShowCamera(pos({ sectionId: 'drop', sectionBars: 48, barInSection: 0 }), club, false), 'wide_arena');
  assert.equal(ownShowCamera(pos({ sectionId: 'drop', sectionBars: 48, barInSection: 15 }), club, false), 'wide_arena');
  assert.equal(ownShowCamera(pos({ sectionId: 'drop', sectionBars: 48, barInSection: 16 }), club, false), 'foh');
  assert.equal(ownShowCamera(pos({ sectionId: 'drop', sectionBars: 48, barInSection: 31 }), club, false), 'foh');
  assert.equal(ownShowCamera(pos({ sectionId: 'drop', sectionBars: 48, barInSection: 32 }), club, false), 'wide_arena');

  // 20-bar drop has only 4 bars left in odd block 1 (< 8), so it stays on wide_arena
  assert.equal(ownShowCamera(pos({ sectionId: 'drop', sectionBars: 20, barInSection: 16 }), club, false), 'wide_arena');

  // Wide festival (> 20 m) replaces stage_side with foh
  const wideFestival = makeRig('festival', 22, 10);
  assert.equal(ownShowCamera(pos({ sectionId: 'groove' }), wideFestival, false), 'foh');
  assert.equal(ownShowCamera(pos({ sectionId: 'breakdown' }), wideFestival, false), 'foh');
  assert.equal(ownShowCamera(pos({ sectionId: 'drop' }), wideFestival, false), 'wide_arena');

  // Deep runway stage (stageDepth 18 => half 9 > 8.4) replaces front_row with foh
  const runwayClub = makeRig('club', 12, 18);
  assert.equal(ownShowCamera(pos({ sectionId: 'build' }), runwayClub, false), 'foh');
  assert.equal(ownShowCamera(pos({ sectionId: 'breakdown' }), runwayClub, false), 'foh');
});
