import { expect, test } from '@playwright/test';

async function assertSheetButtonsAtLeast40Px(sheet, label) {
  const shortButtons = await sheet.evaluate((root) => {
    const out = [];
    for (const btn of root.querySelectorAll('button')) {
      if (!btn.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const rect = btn.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (rect.height < 39.5) {
        const name = (btn.getAttribute('aria-label') || btn.textContent || 'button').trim().replace(/\s+/g, ' ');
        out.push(`${name}: ${rect.height.toFixed(1)}px`);
      }
    }
    return out;
  });
  expect(shortButtons, label).toEqual([]);
}

test('desktop Pieces tray adds, undoes, redoes, removes, and mirrors wings', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await page.getByTestId('mode-rail-watch').click();
  await expect(page.getByTestId('cinema-build')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('cinema-build').click();
  await expect(page.getByTestId('easy-kit-empty')).toBeVisible();
  await page.getByTestId('easy-kit-empty').click();

  await expect(page.getByTestId('easy-mode-lights')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('easy-mode-pieces').click();
  await expect(page.getByTestId('easy-mode-pieces')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('easy-piece-count')).toHaveText('0 of 12 pieces');

  // Mirror off: add one wing -> easy-piece-1
  await page.getByTestId('easy-mirror').click();
  await expect(page.getByTestId('easy-mirror')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('easy-piece-add-w').click();
  await expect
    .poll(() =>
      page.evaluate(() => (window.stageforgeProbe?.rig()?.platforms ?? []).some((p) => p.id === 'easy-piece-1')),
    )
    .toBe(true);
  await expect(page.getByTestId('easy-piece-row-1')).toHaveText('Wing 1');
  await expect(page.getByTestId('easy-piece-count')).toHaveText('1 of 12 pieces');

  // Undo removes it, Redo restores it, Remove takes it away
  await page.getByTestId('easy-undo').click();
  await expect
    .poll(() =>
      page.evaluate(() => (window.stageforgeProbe?.rig()?.platforms ?? []).some((p) => p.id === 'easy-piece-1')),
    )
    .toBe(false);
  await expect(page.getByTestId('easy-piece-count')).toHaveText('0 of 12 pieces');

  await page.getByTestId('easy-redo').click();
  await expect
    .poll(() =>
      page.evaluate(() => (window.stageforgeProbe?.rig()?.platforms ?? []).some((p) => p.id === 'easy-piece-1')),
    )
    .toBe(true);

  await page.getByTestId('easy-piece-remove-1').click();
  await expect(page.getByTestId('easy-piece-count')).toHaveText('0 of 12 pieces');

  // Mirror on: one tap adds two, one Undo removes both
  await page.getByTestId('easy-mirror').click();
  await expect(page.getByTestId('easy-mirror')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('easy-piece-add-w').click();
  await expect
    .poll(() =>
      page.evaluate(() => (window.stageforgeProbe?.rig()?.platforms ?? []).filter((p) => p.id.startsWith('easy-piece-')).length),
    )
    .toBe(2);
  await expect(page.getByTestId('easy-piece-row-1')).toHaveText('Wing 1');
  await expect(page.getByTestId('easy-piece-row-2')).toHaveText('Wing 2');
  await expect(page.getByTestId('easy-piece-count')).toHaveText('2 of 12 pieces');

  await page.getByTestId('easy-undo').click();
  await expect
    .poll(() =>
      page.evaluate(() => (window.stageforgeProbe?.rig()?.platforms ?? []).filter((p) => p.id.startsWith('easy-piece-')).length),
    )
    .toBe(0);
  await expect(page.getByTestId('easy-piece-count')).toHaveText('0 of 12 pieces');
});

test.describe('390x844 phone Pieces tray', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('phone Pieces tray adds, mirrors, undoes, and keeps buttons >= 39.5 px high', async ({ page }) => {
    await page.goto('/?probe&no-sw&ui=focused');
    await expect(page.getByTestId('cinema-build')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('cinema-build').tap();
    await expect(page.getByTestId('easy-kit-empty')).toBeVisible();
    await page.getByTestId('easy-kit-empty').tap();

    const sheet = page.getByTestId('easy-build-sheet');
    await expect(sheet).toBeVisible();
    await page.getByTestId('easy-mode-pieces').tap();
    await assertSheetButtonsAtLeast40Px(sheet, '390x844 pieces empty');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    await page.getByTestId('easy-mirror').tap();
    await page.getByTestId('easy-piece-add-w').tap();
    await expect
      .poll(() =>
        page.evaluate(() => (window.stageforgeProbe?.rig()?.platforms ?? []).some((p) => p.id === 'easy-piece-1')),
      )
      .toBe(true);
    await expect(page.getByTestId('easy-piece-count')).toHaveText('1 of 12 pieces');
    await assertSheetButtonsAtLeast40Px(sheet, '390x844 pieces with row');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    await page.getByTestId('easy-piece-remove-1').tap();
    await expect(page.getByTestId('easy-piece-count')).toHaveText('0 of 12 pieces');
  });
});

test('all eight piece kinds render on the front view', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await page.getByTestId('mode-rail-watch').click();
  await expect(page.getByTestId('cinema-build')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('cinema-build').click();
  await expect(page.getByTestId('easy-kit-empty')).toBeVisible();
  await page.getByTestId('easy-kit-empty').click();

  await page.getByTestId('easy-mode-pieces').click();
  await page.getByTestId('easy-mirror').click();
  for (const kind of ['b', 'w', 'c', 'r', 'm', 'a', 's', 't']) {
    await page.getByTestId(`easy-piece-add-${kind}`).click();
  }
  await expect(page.getByTestId('easy-piece-count')).toHaveText('8 of 12 pieces');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const rig = window.stageforgeProbe?.rig();
        const decks = (rig?.platforms ?? []).filter((p) => p.id.startsWith('easy-piece-')).length;
        const props = (rig?.props ?? []).filter((p) => p.id.startsWith('easy-piece-')).length;
        return decks + props;
      }),
    )
    .toBe(8);

  const frontBtn = page.getByRole('button', { name: /^Front$/i }).first();
  if (await frontBtn.isVisible().catch(() => false)) {
    await frontBtn.click();
  }
  await page.waitForTimeout(800);
  const shotPath = info.outputPath('all-eight-pieces.png');
  await page.screenshot({ path: shotPath });
  await info.attach('all-eight-pieces', { path: shotPath, contentType: 'image/png' });
});
