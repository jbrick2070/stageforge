import { expect, test } from '@playwright/test';
import { DETROIT_CONCERT_ACTS, buildConcertActTrackMap } from '../../src/data/concertSetlist.ts';
import { demoTrackMsForStep } from '../../src/data/demoTrack.ts';

const pollOptions = { timeout: 30_000 };

// Section label -> view, from the Sprint 98 card. Every other section is 'foh'.
const VIEWS = {
  0: { 'Mirror Ball': 'wide_arena', 'Phone Stars': 'wide_arena', 'Second Wave': 'wide_arena' },
  1: {
    'Laser Tunnel': 'wide_arena', 'Detroit Peak': 'wide_arena',
    'Warehouse Drop': 'stage_side', 'Concrete Drive': 'stage_side',
    'Pressure Rise': 'front_row', 'Reset Pull': 'front_row', 'Final Climb': 'front_row',
  },
  2: {
    'Neon Chorus': 'wide_arena', 'Crowd Climb': 'wide_arena', 'Last Call': 'wide_arena',
    'Mall Floor': 'stage_side', 'Guitar Break': 'stage_side', 'Bridge Lift': 'front_row',
  },
  4: {
    'Mainstage Drive': 'wide_arena', 'Laser Sweep': 'wide_arena', 'Movement Peak': 'wide_arena',
    Overdrive: 'wide_arena', 'Mega Climax': 'wide_arena',
    'Skyline Breath': 'front_row', 'Dark Horizon': 'front_row', 'Final Lift': 'front_row',
  },
  5: {
    'Hits the Floor': 'wide_arena', 'Midnight Blues': 'wide_arena', 'Deep Ride': 'wide_arena',
    'Arena Finale': 'wide_arena', 'Solo Beam': 'front_row',
  },
};

/** Track seconds for one second into a section (the track clock the probe seeks on). */
function secondInto(actIndex, label) {
  const act = DETROIT_CONCERT_ACTS[actIndex];
  const map = buildConcertActTrackMap(act);
  const section = map.timeline.sections.find((s) => s.label === label);
  expect(section, `${act.id} has "${label}"`).toBeTruthy();
  return demoTrackMsForStep(map, section.startStep) / 1000 + 1;
}

async function startAct(page, actIndex) {
  await page.evaluate((i) => window.stageforgeProbe.startConcertAct(i), actIndex);
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId),
    pollOptions,
  ).toBe(DETROIT_CONCERT_ACTS[actIndex].id);
}

// Seeking can be lost while the track loads, so each poll seeks again before it reads the view.
async function viewAt(page, seconds) {
  await page.evaluate((s) => window.stageforgeProbe.seekConcertTrack(s), seconds);
  await page.waitForTimeout(500);
  return page.evaluate(() => window.stageforgeProbe.camera());
}

// The glide is done when the real camera has reached the preset position.
async function settled(page) {
  await expect.poll(async () => {
    const [live, preset] = await page.evaluate(() => [
      window.stageforgeProbe.cameraPose(false).position,
      window.stageforgeProbe.cameraPose(true).position,
    ]);
    return Math.hypot(live[0] - preset[0], live[1] - preset[1], live[2] - preset[2]);
  }, { timeout: 30_000, intervals: [700] }).toBeLessThan(0.25);
}

test.describe('Sprint 98: the camera follows the show', () => {
  test('Acts 1, 2, 3, 5 and 6 open on foh and move to the table view in each section', async ({ page }, testInfo) => {
    test.setTimeout(420_000);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?probe&no-sw');
    page.on('dialog', (dialog) => void dialog.accept());
    await page.waitForFunction(() => typeof window.stageforgeProbe?.graphicsProbe === 'function', undefined, pollOptions);

    for (const [index, table] of Object.entries(VIEWS)) {
      const actIndex = Number(index);
      await startAct(page, actIndex);
      expect(await page.evaluate(() => window.stageforgeProbe.camera()), `Act ${actIndex + 1} opens on foh`).toBe('foh');
      const shown = new Set();
      for (const [label, view] of Object.entries(table)) {
        const at = secondInto(actIndex, label);
        await expect.poll(() => viewAt(page, at), pollOptions).toBe(view);
        if (!shown.has(view)) {
          shown.add(view);
          await settled(page);
          await testInfo.attach(`act${actIndex + 1}-${view}`, {
            body: await page.screenshot(),
            contentType: 'image/png',
          });
        }
      }
      // A section that is not in the table goes back to foh.
      const act = DETROIT_CONCERT_ACTS[actIndex];
      const plain = buildConcertActTrackMap(act).timeline.sections.find((s) => !(s.label in table) && s.startBar > 0);
      expect(plain, `Act ${actIndex + 1} has a section outside the table`).toBeTruthy();
      await expect.poll(() => viewAt(page, secondInto(actIndex, plain.label)), pollOptions).toBe('foh');
    }
  });

  test('Act 2 wide arena and stage side cameras stand inside the warehouse walls', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?probe&no-sw');
    page.on('dialog', (dialog) => void dialog.accept());
    await page.waitForFunction(() => typeof window.stageforgeProbe?.graphicsProbe === 'function', undefined, pollOptions);
    await startAct(page, 1);
    for (const label of ['Laser Tunnel', 'Warehouse Drop']) {
      const view = label === 'Laser Tunnel' ? 'wide_arena' : 'stage_side';
      await expect.poll(() => viewAt(page, secondInto(1, label)), pollOptions).toBe(view);
      await settled(page);
      const pose = await page.evaluate(() => window.stageforgeProbe.cameraPose(true));
      const [x, , z] = pose.position;
      expect(Math.abs(x), `${view} x`).toBeLessThanOrEqual(13.5);
      expect(z, `${view} z`).toBeLessThan(34);
    }
  });

  test('a hand-picked view keeps control until the next act starts', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?probe&no-sw');
    page.on('dialog', (dialog) => void dialog.accept());
    await page.waitForFunction(() => typeof window.stageforgeProbe?.graphicsProbe === 'function', undefined, pollOptions);
    await startAct(page, 1);
    await expect.poll(() => viewAt(page, secondInto(1, 'Laser Tunnel')), pollOptions).toBe('wide_arena');

    await page.getByRole('combobox', { name: 'Camera view' }).selectOption('foh');
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.camera())).toBe('foh');
    // Warehouse Drop would be stage_side, but the person is driving now.
    for (let i = 0; i < 3; i++) {
      expect(await viewAt(page, secondInto(1, 'Warehouse Drop'))).toBe('foh');
    }
  });

  test('a portrait window and reduced motion keep the camera on foh, and normal settings move it again', async ({ page }) => {
    test.setTimeout(180_000);
    // Portrait window.
    await page.setViewportSize({ width: 720, height: 1280 });
    await page.goto('/?probe&no-sw');
    page.on('dialog', (dialog) => void dialog.accept());
    await page.waitForFunction(() => typeof window.stageforgeProbe?.graphicsProbe === 'function', undefined, pollOptions);
    await startAct(page, 1);
    for (let i = 0; i < 3; i++) {
      expect(await viewAt(page, secondInto(1, 'Laser Tunnel')), 'portrait').toBe('foh');
    }
    // Control: the same section moves the camera once the window is landscape.
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect.poll(() => viewAt(page, secondInto(1, 'Laser Tunnel')), pollOptions).toBe('wide_arena');

    // Reduced motion pulls the camera back to foh at the next section and keeps it there.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(() => viewAt(page, secondInto(1, 'Warehouse Drop')), pollOptions).toBe('foh');
    for (let i = 0; i < 3; i++) {
      expect(await viewAt(page, secondInto(1, 'Laser Tunnel')), 'reduced motion').toBe('foh');
    }
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(() => viewAt(page, secondInto(1, 'Warehouse Drop')), pollOptions).toBe('stage_side');
  });
});
