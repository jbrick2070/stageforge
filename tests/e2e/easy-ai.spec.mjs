import { expect, test } from '@playwright/test';

const LASER_DOME_RECIPE = {
  v: 1,
  room: 'warehouse',
  truss: 'ring',
  stage: 'thrust',
  heightM: 8,
  widthM: 14,
  rows: ['l.l.l.l.l.l.'],
  floor: 'f.h...h.f',
  crowd: 0.8,
  mood: 1,
  haze: 0.7,
  name: 'AI DOME',
};

test('web Ask your AI prompt generation, paste apply, 1-step Undo of rig+mood+haze+name, and invalid reply handling', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();
  await expect(page.getByTestId('easy-haze')).toHaveValue('0.45');

  await page.getByTestId('easy-ai').click();
  await expect(page.getByTestId('easy-ai-panel')).toBeVisible();
  await page.getByTestId('easy-ai-wish').fill('lasers please');
  await expect(page.getByTestId('easy-ai-prompt')).toHaveValue(/lasers please/);

  await page.getByTestId('easy-ai-paste').fill(`Sure! ${JSON.stringify(LASER_DOME_RECIPE)}`);
  await page.getByTestId('easy-ai-apply').click();

  await expect(page.getByTestId('easy-build-status')).toHaveText('Your AI changed the stage. Undo puts it back.');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0]?.shape)).toBe('circle');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().tourText)).toBe('AI DOME');
  await expect(page.getByTestId('easy-haze')).toHaveValue('0.7');

  // 1-step Undo restores Club rig, mood, 0.45 haze, and default wall text atomically
  await page.getByTestId('easy-undo').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0]?.shape)).toBe('box');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().tourText)).toBe(
    'STAGEFORGE // WORLD TOUR',
  );
  await expect(page.getByTestId('easy-haze')).toHaveValue('0.45');

  // Invalid paste leaves stage untouched and displays the plain message
  await page.getByTestId('easy-ai-paste').fill('no idea');
  await page.getByTestId('easy-ai-apply').click();
  await expect(page.getByTestId('easy-build-status')).toHaveText("The AI's answer wasn't a stage recipe.");
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0]?.shape)).toBe('box');
});

test('desktop two-click approval resets on wish edit and holds stale reply for explicit Apply when stage changed mid-run', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await expect(page.getByTestId('mode-rail-build')).toBeVisible();

  await page.evaluate(() => {
    let resolveRun = null;
    window.__aiMock = {
      runs: [],
      finish(payload) {
        if (resolveRun) {
          const fn = resolveRun;
          resolveRun = null;
          fn(payload);
        }
      },
    };
    window.stageforgeDesktop = {
      aiHelperFind: async () => [{ id: 'claude', label: 'Claude Code' }],
      aiHelperRun: (toolId, prompt) => {
        window.__aiMock.runs.push({ toolId, prompt });
        return new Promise((resolve) => {
          resolveRun = resolve;
        });
      },
    };
  });

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();

  await page.getByTestId('easy-ai').click();
  await expect(page.getByTestId('easy-ai-tool-claude')).toBeChecked();
  await page.getByTestId('easy-ai-wish').fill('rave ring');

  // First click shows disclosure without calling aiHelperRun
  await page.getByTestId('easy-ai-run').click();
  await expect(page.getByTestId('easy-ai-panel')).toContainText(
    "This sends your wish and this stage's picks, no files, to Claude Code on this computer. It uses your own account.",
  );
  expect(await page.evaluate(() => window.__aiMock.runs.length)).toBe(0);

  // Editing wish resets easy-ai-approve back to easy-ai-run
  await page.getByTestId('easy-ai-wish').fill('rave ring v2');
  await expect(page.getByTestId('easy-ai-approve')).toHaveCount(0);
  await expect(page.getByTestId('easy-ai-run')).toBeVisible();

  // Second approval starts run; mutate the stage while waiting so reply is held for explicit Apply
  await page.getByTestId('easy-ai-run').click();
  await page.getByTestId('easy-ai-approve').click();
  expect(await page.evaluate(() => window.__aiMock.runs.length)).toBe(1);

  await page.getByTestId('easy-part-l').click();
  await page.evaluate((json) => window.__aiMock.finish({ ok: true, text: json }), JSON.stringify(LASER_DOME_RECIPE));

  await expect(page.getByTestId('easy-build-status')).toHaveText(
    "Your AI's stage recipe is ready below. Click Apply to use it.",
  );
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0]?.shape)).toBe('box');

  await page.getByTestId('easy-ai-apply').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0]?.shape)).toBe('circle');
});

test('desktop AI run from a Pro stage (kit picker) always holds reply in easy-ai-paste for manual Apply', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await expect(page.getByTestId('mode-rail-build')).toBeVisible();

  await page.evaluate((json) => {
    window.stageforgeDesktop = {
      aiHelperFind: async () => [{ id: 'claude', label: 'Claude Code' }],
      aiHelperRun: async () => ({ ok: true, text: json }),
    };
  }, JSON.stringify({ ...LASER_DOME_RECIPE, name: '' }));

  await page.getByTestId('mode-rail-build').click();
  await expect(page.getByTestId('easy-kit-club')).toBeVisible();
  await page.getByTestId('easy-ai').click();
  await page.getByTestId('easy-ai-run').click();
  await page.getByTestId('easy-ai-approve').click();

  await expect(page.getByTestId('easy-build-status')).toHaveText(
    "Your AI's stage recipe is ready below. Click Apply to use it.",
  );
  // Still on Signal Tower Pro stage until Apply is clicked
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Signal Tower Broadcast Rig');
});

test('Sprint 157: AI piece confirmation asks before removing or replacing pieces, keeps on omit/No, replaces on Yes, and Undo restores', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-empty').click();
  await page.getByTestId('easy-mode-pieces').click();
  await page.getByTestId('easy-mirror').click();
  await page.getByTestId('easy-piece-add-w').click();
  await page.getByTestId('easy-piece-add-w').click();
  await expect(page.getByTestId('easy-piece-count')).toHaveText('2 of 12 pieces');

  const arenaBase = {
    v: 2,
    room: 'arena',
    truss: 'straight',
    stage: 'plain',
    heightM: 8,
    widthM: 14,
    rows: ['.........'],
    floor: '.........',
    crowd: 0.6,
    mood: 0,
    haze: 0.4,
    name: '',
  };

  await page.getByTestId('easy-ai').click();

  // 1. Omitting pieces key keeps both pieces without asking
  await page.getByTestId('easy-ai-paste').fill(JSON.stringify({ ...arenaBase, mood: 2 }));
  await page.getByTestId('easy-ai-apply').click();
  await expect(page.getByTestId('easy-ai-confirm')).toHaveCount(0);
  await expect(page.getByTestId('easy-piece-count')).toHaveText('2 of 12 pieces');

  // 2. Empty pieces array asks before removing 2 pieces; No keeps them
  await page.getByTestId('easy-ai-paste').fill(JSON.stringify({ ...arenaBase, pieces: [] }));
  await page.getByTestId('easy-ai-apply').click();
  await expect(page.getByTestId('easy-ai-confirm')).toContainText('This removes 2 pieces. Change it?');
  await page.getByTestId('easy-ai-confirm-no').click();
  await expect(page.getByTestId('easy-ai-confirm')).toHaveCount(0);
  await expect(page.getByTestId('easy-piece-count')).toHaveText('2 of 12 pieces');

  // 3. Two different pieces also ask; Yes replaces and 1 Undo brings old 2 back
  await page.getByTestId('easy-ai-paste').fill(JSON.stringify({
    ...arenaBase,
    pieces: [[1, 'b', -900, 300, 200, 200, 0], [2, 'b', 900, 300, 200, 200, 0]],
  }));
  await page.getByTestId('easy-ai-apply').click();
  await expect(page.getByTestId('easy-ai-confirm')).toContainText('This removes 2 pieces. Change it?');
  await page.getByTestId('easy-ai-confirm-yes').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().platforms?.filter((p) => p.id.startsWith('easy-piece-'))[0]?.z)).toBe(3);

  await page.getByTestId('easy-undo').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().platforms?.filter((p) => p.id.startsWith('easy-piece-'))[0]?.z)).toBe(0);
});
