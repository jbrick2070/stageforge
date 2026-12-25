import { expect, test } from '@playwright/test';

async function assertCentresUncovered(page, selector) {
  const issues = await page.evaluate((sel) => {
    const out = [];
    for (const el of document.querySelectorAll(sel)) {
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const hit = document.elementFromPoint(cx, cy);
      if (!hit || !el.contains(hit)) {
        out.push(`${sel} (${el.getAttribute('data-testid') || el.textContent?.trim()}): hit ${hit?.tagName}.${hit?.className}`);
      }
    }
    return out;
  }, selector);
  expect(issues).toEqual([]);
}

test('Easy Build kits, tap-to-place, undo/redo, sliders, room, mood and Stage designer handoff', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  // Also check cinema-build at 1280 in cinema mode first via Watch
  await page.getByTestId('mode-rail-watch').click();
  await expect(page.getByTestId('cinema-build')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('easy-cinema-1280.png') });
  await page.getByTestId('cinema-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();

  await page.getByTestId('easy-kit-club').click();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0]?.id))
    .toBe('easy-row-0');

  await page.screenshot({ path: test.info().outputPath('easy-build-club-1280.png') });

  await page.getByTestId('easy-part-l').click();
  await page.getByTestId('easy-part-l').click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.stageforgeProbe.rig().trussPods[0].fixtures.find((f) => f.id === 'easy-r0-laser')?.count ?? 0,
      ),
    )
    .toBe(4);

  await page.getByTestId('easy-undo').click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.stageforgeProbe.rig().trussPods[0].fixtures.find((f) => f.id === 'easy-r0-laser')?.count ?? 0,
      ),
    )
    .toBe(2);

  await page.getByTestId('easy-redo').click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.stageforgeProbe.rig().trussPods[0].fixtures.find((f) => f.id === 'easy-r0-laser')?.count ?? 0,
      ),
    )
    .toBe(4);

  await page.getByTestId('easy-width').fill('9');
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().stageWidth))
    .toBe(9);

  await page.getByTestId('easy-room-arena').click();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().venue))
    .toBe('arena');

  await page.getByTestId('easy-mood-4').click();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().primaryColor))
    .toBe('#9974ff');

  // Medium 3: clicking Pro while Easy Build is open closes Easy Build and restores the full desk
  await page.getByTestId('mode-rail-pro').click();
  await expect(page.getByTestId('easy-build-panel')).toHaveCount(0);
  await expect(page.locator('header.stage-transport')).toHaveAttribute('data-ui-density', 'full');
  await page.getByTestId('mode-rail-easy').click();
  await expect(page.locator('header.stage-transport')).toHaveAttribute('data-ui-density', 'focused');

  // Re-open Build (still Easy rig -> shows full builder, not kit picker), test easy-name, easy-make-clip, and Stage designer
  await page.getByTestId('mode-rail-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await expect(page.getByTestId('easy-kit-club')).toHaveCount(0);

  const easyName = page.getByTestId('easy-name');
  await expect(easyName).toHaveValue('');
  await easyName.fill('DJ ANNA');
  await easyName.press('Enter');
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().tourText))
    .toBe('DJ ANNA');

  await easyName.fill('');
  await easyName.press('Enter');
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().tourText))
    .toBe('STAGEFORGE // WORLD TOUR');

  await page.getByTestId('easy-make-clip').click();
  await page.getByTestId('easy-clip-more').click();
  await expect(page.getByTestId('offline-res-vertical')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('capture-close').click();

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-build-pro-designer').click();
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  await expect(designer).toBeVisible();
});

test.describe('phone cinema-build button and bottom sheet', () => {
  test.use({
    viewport: { width: 375, height: 667 },
    isMobile: true,
    hasTouch: true,
  });

  test('cinema-build fits 375x667 at >=44px, never overlaps overlays, and opens the 3-tab phone bottom sheet with >=40px buttons', async ({ page }) => {
    await page.goto('/?probe&no-sw');

    const buildBtn = page.getByTestId('cinema-build');
    await expect(buildBtn).toBeVisible();
    const box = await buildBtn.boundingBox();
    expect(box).not.toBeNull();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
    expect(box.y + box.height).toBeLessThanOrEqual(667);

    await assertCentresUncovered(page, '[data-testid="cinema-build"]');
    await assertCentresUncovered(page, '.cinema-tools button');
    await assertCentresUncovered(page, '.stage-status-stack > *');

    await page.locator('.cinema-tools').getByRole('button', { name: /Play demo/i }).tap();
    await expect(page.locator('.demo-progress-card, [data-testid="demo-progress-card"], .cinema-tools').first()).toBeVisible();

    await assertCentresUncovered(page, '[data-testid="cinema-build"]');
    await assertCentresUncovered(page, '.cinema-tools button');
    await assertCentresUncovered(page, '.stage-status-stack > *');

    await page.screenshot({ path: test.info().outputPath('easy-cinema-375.png') });

    // Tap cinema-build -> pick Club kit -> verify 3-tab bottom sheet and >=40px button heights
    await buildBtn.tap();
    await expect(page.getByTestId('easy-kit-club')).toBeVisible();
    await page.getByTestId('easy-kit-club').tap();

    const sheet = page.getByTestId('easy-build-sheet');
    await expect(sheet).toBeVisible();
    for (const tabId of ['easy-tab-parts', 'easy-tab-stage', 'easy-tab-mood']) {
      await page.getByTestId(tabId).tap();
      const tooShort = await sheet.locator('button:visible').evaluateAll((btns) =>
        btns
          .map((b) => ({ label: b.textContent?.trim() || b.getAttribute('aria-label'), h: b.getBoundingClientRect().height }))
          .filter((item) => item.h < 39.5),
      );
      expect(tooShort).toEqual([]);
    }
  });
});

test('starter kit cards show phone badges before pick, and picker fits 390x844', async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();
  try {
    await page.goto('/?probe&no-sw&ui=focused');
    await page.getByTestId('cinema-build').click();
    for (const id of ['club', 'festival', 'laser-dome', 'empty']) {
      const card = page.getByTestId(`easy-kit-${id}`);
      await card.scrollIntoViewIfNeeded();
      await expect(card).toBeVisible();
      const img = card.locator('.easy-kit-picture');
      await expect.poll(() => img.evaluate((el) => el.complete ? el.naturalWidth : 0)).toBe(480);
    }
    for (const id of ['club', 'festival', 'laser-dome']) {
      const badge = page.getByTestId(`easy-kit-badge-${id}`);
      await expect(badge).toHaveAttribute('data-friendly', 'false');
      await expect(badge).toContainText('Best on a computer');
    }
    const emptyBadge = page.getByTestId('easy-kit-badge-empty');
    await expect(emptyBadge).toHaveAttribute('data-friendly', 'true');
    await expect(emptyBadge).toContainText('Runs well on phones');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: test.info().outputPath('sprint123-kits-390.png') });
    await page.getByTestId('easy-kit-empty').scrollIntoViewIfNeeded();
    await page.getByTestId('easy-kit-empty').click();
    await expect(page.getByTestId('easy-phone-badge')).toContainText('Runs well on phones');
  } finally {
    await ctx.close();
  }
});

test('destructive truss change asks for confirmation before removing parts', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-festival').click();
  await page.getByTestId('easy-truss-ring').click();

  const confirmBox = page.getByTestId('easy-confirm-change');
  await expect(confirmBox).toBeVisible();
  await expect(confirmBox).toContainText(/This removes \d+ parts/);
  await page.screenshot({ path: test.info().outputPath('sprint124-truss-confirm-1280.png') });

  await page.getByTestId('easy-confirm-no').click();
  await expect(confirmBox).toHaveCount(0);
  await expect(page.getByTestId('easy-truss-straight')).toHaveAttribute('aria-checked', 'true');

  await page.getByTestId('easy-truss-ring').click();
  await page.getByTestId('easy-confirm-yes').click();
  await expect(page.getByTestId('easy-truss-ring')).toHaveAttribute('aria-checked', 'true');
});

test('Play lights an Easy Build stage at once in the chosen mood colour', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.getByTestId('mode-rail-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await page.getByTestId('easy-kit-club').click();
  await page.getByTestId('easy-mood-4').click();

  const easyChip = page.getByTestId('easy-lights-driver');
  await expect(easyChip).toBeVisible();
  if ((await easyChip.getAttribute('data-auto')) === 'false') {
    await easyChip.click();
  }
  await expect(easyChip).toHaveAttribute('data-auto', 'true');

  await page.getByTestId('easy-build-close').click();
  await page.getByRole('button', { name: 'Play demo', exact: true }).click();
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.renderedPlaybackTime()),
    { timeout: 30_000 },
  ).toBeGreaterThan(3);

  const summary = await page.evaluate(() => window.stageforgeProbe.showStateSummary());
  expect(summary.primaryColor).toBe('#9974ff');
  expect(summary.washIntensity).toBeGreaterThanOrEqual(0.5);
  await page.screenshot({ path: test.info().outputPath('sprint136-easy-play.png') });
});

test('changing mood while the demo plays keeps Auto-LD active', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.getByTestId('mode-rail-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await page.getByTestId('easy-kit-club').click();

  const easyChip = page.getByTestId('easy-lights-driver');
  await expect(easyChip).toBeVisible();
  if ((await easyChip.getAttribute('data-auto')) === 'false') {
    await easyChip.click();
  }
  await expect(easyChip).toHaveAttribute('data-auto', 'true');

  await page.getByTestId('easy-build-close').click();
  await page.getByRole('button', { name: 'Play demo', exact: true }).click();
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.renderedPlaybackTime()),
    { timeout: 30_000 },
  ).toBeGreaterThan(1);

  await page.getByTestId('mode-rail-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await page.getByTestId('easy-mood-1').click();
  await expect(page.getByTestId('easy-lights-driver')).toHaveAttribute('data-auto', 'true');
  await expect(page.getByText('Desk took over from Auto-LD')).toHaveCount(0);
  await page.waitForTimeout(2000);

  const summary = await page.evaluate(() => window.stageforgeProbe.showStateSummary());
  expect(summary.primaryColor).toBe('#38ecc1');
  expect(summary.washIntensity).toBeGreaterThanOrEqual(0.4);
  await expect(page.getByTestId('easy-lights-driver')).toHaveAttribute('data-auto', 'true');
  await expect(page.getByText('Desk took over from Auto-LD')).toHaveCount(0);
});

test('desktop picker shows four kit pictures without phone badges; landscape phone hides pictures', async ({ browser }) => {
  const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const desktopPage = await desktopCtx.newPage();
  try {
    await desktopPage.goto('/?probe&no-sw&ui=focused');
    await desktopPage.getByTestId('mode-rail-build').click();
    const picker = desktopPage.locator('.easy-build-kits');
    await expect(picker).toBeVisible();
    for (const id of ['club', 'festival', 'laser-dome', 'empty']) {
      const img = desktopPage.getByTestId(`easy-kit-${id}`).locator('.easy-kit-picture');
      await expect.poll(() => img.evaluate((el) => el.complete ? el.naturalWidth : 0)).toBe(480);
      await expect(desktopPage.getByTestId(`easy-kit-badge-${id}`)).toHaveCount(0);
    }
    const box = await picker.boundingBox();
    expect(box).not.toBeNull();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(800);
    await desktopPage.getByTestId('easy-kit-empty').click();
    await expect(desktopPage.getByTestId('easy-phone-badge')).toHaveCount(0);
  } finally {
    await desktopCtx.close();
  }

  const phoneCtx = await browser.newContext({
    viewport: { width: 844, height: 390 },
    isMobile: true,
    hasTouch: true,
  });
  const phonePage = await phoneCtx.newPage();
  try {
    await phonePage.goto('/?probe&no-sw&ui=focused');
    await phonePage.getByTestId('cinema-build').click();
    await expect(phonePage.locator('.easy-build-kits')).toBeVisible();
    const imgs = phonePage.locator('.easy-kit-picture');
    expect(await imgs.count()).toBe(8);
    for (let i = 0; i < 8; i++) {
      await expect(imgs.nth(i)).not.toBeVisible();
    }
    await phonePage.getByTestId('easy-kit-empty').scrollIntoViewIfNeeded();
    await phonePage.getByTestId('easy-kit-empty').click();
    await expect(phonePage.getByTestId('easy-phone-badge')).toContainText('Runs well on phones');
  } finally {
    await phoneCtx.close();
  }
});

test('Easy Build hides nav hint, controller guide, and idle pill, and wraps bottom bar without sideways scroll', async ({ browser }) => {
  const checkBar = async (page, vw, vh) => {
    const bar = page.locator('.easy-build-bottom');
    await expect(bar).toBeVisible();
    const dims = await bar.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(dims.scrollWidth).toBe(dims.clientWidth);
    const buttons = bar.locator('button:visible');
    const count = await buttons.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      const box = await buttons.nth(i).boundingBox();
      expect(box).not.toBeNull();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(vw + 0.5);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(vh + 0.5);
      expect(box.height).toBeGreaterThanOrEqual(28);
    }
  };

  for (const [vw, vh] of [[1280, 800], [1024, 768]]) {
    const ctx = await browser.newContext({ viewport: { width: vw, height: vh } });
    const page = await ctx.newPage();
    try {
      await page.goto('/?probe&no-sw&ui=focused');
      await expect(page.getByTestId('studio-nav-hint')).toBeVisible();
      const hasMidi = await page.evaluate(() => typeof navigator.requestMIDIAccess === 'function');
      if (hasMidi) {
        await expect(page.locator('.apc-link[data-link="off"]')).toBeVisible();
      }
      await page.getByTestId('mode-rail-build').click();
      await expect(page.getByTestId('studio-nav-hint')).toHaveCount(0);
      await expect(page.locator('.controller-guide')).toHaveCount(0);
      await expect(page.locator('.apc-link[data-link="off"]')).toHaveCount(0);
      await page.getByTestId('easy-kit-festival').click();
      await expect(page.getByTestId('studio-nav-hint')).toHaveCount(0);
      await expect(page.locator('.controller-guide')).toHaveCount(0);
      await expect(page.locator('.apc-link[data-link="off"]')).toHaveCount(0);
      await checkBar(page, vw, vh);

      if (vw === 1280) {
        const hazeSlider = page.getByTestId('easy-haze');
        await hazeSlider.fill('0');
        await expect(page.locator('.easy-build-bottom').getByTestId('easy-haze-hint')).toBeVisible();
        await checkBar(page, vw, vh);
      }

      await page.getByTestId('easy-build-close').click();
      await expect(page.getByTestId('studio-nav-hint')).toBeVisible();
    } finally {
      await ctx.close();
    }
  }
});

test('Light my stage fills empty rig symmetrically, supports Undo/Redo, and reports when already lit', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  const ui = (id) => page.getByTestId(id);
  const fixtures = () => page.evaluate(() => (window.stageforgeProbe.rig().trussPods ?? []).flatMap((p) => p.fixtures ?? []).reduce((s, f) => s + (f.count ?? 0), 0));
  await ui('mode-rail-build').click();
  await ui('easy-kit-empty').click();
  await expect.poll(fixtures).toBe(0);

  await ui('easy-light-stage').click();
  await expect(ui('easy-build-status')).toHaveText('Lights added. Undo takes them back.');
  await expect.poll(fixtures).toBeGreaterThan(0);
  const litCount = await fixtures();

  await ui('easy-undo').click();
  await expect.poll(fixtures).toBe(0);
  await ui('easy-redo').click();
  await expect.poll(fixtures).toBe(litCount);

  await ui('easy-light-stage').click();
  await expect(ui('easy-build-status')).toHaveText('Your stage already has its lights.');
});
