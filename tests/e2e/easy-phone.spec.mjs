import { expect, test } from '@playwright/test';

const KITS = {
  club: {
    v: 1,
    room: 'club',
    truss: 'straight',
    stage: 'plain',
    heightM: 4,
    widthM: 8,
    rows: ['w.b.w.b.w'],
    floor: 'k...h...k',
    crowd: 0.7,
    mood: 2,
    haze: 0.45,
    name: '',
  },
  festival: {
    v: 1,
    room: 'festival',
    truss: 'straight',
    stage: 'runway',
    heightM: 11,
    widthM: 20,
    rows: ['b.b.b.b.b', 'w.l.w.l.w', 'w.w.w.w.w'],
    floor: 'f.k.p.k.f',
    crowd: 0.9,
    mood: 4,
    haze: 0.6,
    name: '',
  },
  'laser-dome': {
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
    name: '',
  },
  empty: {
    v: 1,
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
  },
};

const encodeKit = (recipe) => Buffer.from(JSON.stringify(recipe)).toString('base64url');

const touchSizes = [
  { width: 375, height: 667 },
  { width: 390, height: 844 },
];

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

for (const viewport of touchSizes) {
  test.describe(`${viewport.width}x${viewport.height} Easy Build phone touch`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });

    test('Easy Build works by touch', async ({ page }, info) => {
      await page.goto('/?probe&no-sw&ui=focused');
      const buildBtn = page.getByTestId('cinema-build');
      await expect(buildBtn).toBeVisible({ timeout: 30_000 });
      await buildBtn.tap();

      const sheet = page.getByTestId('easy-build-sheet');
      await expect(page.getByTestId('easy-kit-club')).toBeVisible();
      await page.getByTestId('easy-kit-club').tap();

      await expect(sheet).toBeVisible();
      const box = await sheet.boundingBox();
      expect(box).not.toBeNull();
      expect(box.height).toBeLessThanOrEqual(viewport.height * 0.42 + 0.5);

      await page.getByTestId('easy-tab-parts').tap();
      await page.getByTestId('easy-part-l').tap();

      await expect
        .poll(() =>
          page.evaluate(
            () =>
              window.stageforgeProbe
                ?.rig()
                ?.trussPods?.[0]?.fixtures?.find((f) => f.id === 'easy-r0-laser')?.count ?? 0,
          ),
        )
        .toBe(2);

      await assertSheetButtonsAtLeast40Px(sheet, `${viewport.width}x${viewport.height} parts tab`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);

      await page.getByTestId('easy-tab-stage').tap();
      const heightSlider = page.getByTestId('easy-height');
      await heightSlider.scrollIntoViewIfNeeded();
      await expect(heightSlider).toBeVisible();

      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      await assertSheetButtonsAtLeast40Px(sheet, `${viewport.width}x${viewport.height} stage tab`);

      const shotPath = info.outputPath(`easy-phone-${viewport.width}x${viewport.height}.png`);
      await page.screenshot({ path: shotPath });
      await info.attach(`easy-phone-${viewport.width}x${viewport.height}`, {
        path: shotPath,
        contentType: 'image/png',
      });
    });

    test('a shared link opens on a phone', async ({ page }) => {
      const clubEnc = encodeKit(KITS.club);
      await page.goto(`/?probe&no-sw&build=${clubEnc}`);
      await expect
        .poll(() => page.evaluate(() => window.stageforgeProbe?.rig()?.trussPods?.[0]?.id), { timeout: 30_000 })
        .toBe('easy-row-0');
      const remixBtn = page.getByTestId('cinema-build');
      await expect(remixBtn).toBeVisible();
      await expect(remixBtn).toHaveAttribute('aria-label', 'Remix');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    });
  });
}

const wingActions = ['Look closer', 'Lower', 'Higher', 'Turn', 'Smaller', 'Bigger', 'Copy', 'Delete'];
const sceneryActions = ['Look closer', 'Turn', 'Smaller', 'Bigger', 'Copy', 'Delete'];

async function expectPieceToolbar(page, actions, { rows = 1, maxHeight = 56 } = {}) {
  const bar = page.getByRole('toolbar', { name: 'Selected piece controls' });
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('button')).toHaveCount(actions.length);
  for (const name of actions) await expect(bar.getByRole('button', { name, exact: true })).toBeVisible();
  await expect.poll(() => bar.evaluate((el, { rows, maxHeight }) => {
    const barRect = el.getBoundingClientRect();
    const sheet = document.querySelector('[data-testid="easy-build-sheet"]').getBoundingClientRect();
    const header = document.querySelector('header.stage-transport').getBoundingClientRect();
    const buttons = [...el.querySelectorAll('button')].map((btn) => btn.getBoundingClientRect());
    return {
      withinStage: barRect.top >= header.bottom - 0.5 && barRect.bottom <= sheet.top + 0.5,
      withinViewport: barRect.left >= 0 && barRect.right <= window.innerWidth + 0.5,
      targetSize: buttons.every(({ width, height }) => width >= 40 && height >= 44),
      rows: new Set(buttons.map(({ top }) => Math.round(top))).size === rows,
      deleteGap: buttons.at(-1).left - buttons.at(-2).right >= 7.5,
      barHeight: barRect.height <= maxHeight,
      noPageOverflow: document.documentElement.scrollWidth <= window.innerWidth,
    };
  }, { rows, maxHeight })).toEqual({
    withinStage: true, withinViewport: true, targetSize: true, rows: true,
    deleteGap: true, barHeight: true, noPageOverflow: true,
  });
  return bar;
}

for (const viewport of touchSizes) {
  test.describe(`Sprint 199 piece toolbar at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });

    test('fits Wing and scenery controls, stays above the sheet and returns after drag', async ({ page }, info) => {
      await page.goto('/?probe&no-sw&ui=focused');
      await expect(page.getByTestId('cinema-build')).toBeVisible({ timeout: 30_000 });
      await page.getByTestId('cinema-build').tap();
      await page.getByTestId('easy-kit-empty').tap();
      await page.getByTestId('easy-mode-pieces').tap();
      await page.getByTestId('easy-mirror').tap();
      await page.getByTestId('easy-piece-add-w').tap();
      const bar = await expectPieceToolbar(page, wingActions);
      await page.screenshot({ path: info.outputPath(`wing-toolbar-${viewport.width}.png`) });

      await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 12, 24], [0, 1.6, 0]));
      const handle = page.getByTestId('easy-piece-handle-1');
      await expect(handle).toBeVisible();
      const canvas = page.locator('.stage-viewport canvas');
      const h = await handle.boundingBox();
      const c = await canvas.boundingBox();
      await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
      await page.mouse.down();
      await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2, { steps: 8 });
      await expect(bar).toBeHidden();
      const readout = page.getByTestId('easy-piece-readout');
      await expect(readout).toHaveText('Clear the main stage');
      await expect(readout).toBeVisible();
      const readoutBox = await readout.boundingBox();
      const sheetBox = await page.getByTestId('easy-build-sheet').boundingBox();
      const headerBox = await page.locator('header.stage-transport').boundingBox();
      expect(readoutBox.x).toBeGreaterThanOrEqual(0);
      expect(readoutBox.x + readoutBox.width).toBeLessThanOrEqual(viewport.width);
      expect(readoutBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height);
      expect(readoutBox.y + readoutBox.height).toBeLessThanOrEqual(sheetBox.y);
      await page.mouse.up();
      await expect(page.getByTestId('easy-build-status')).toHaveText('Clear the main stage');
      await expectPieceToolbar(page, wingActions);

      if (viewport.width === 375) {
        await page.setViewportSize({ width: 320, height: 568 });
        await expectPieceToolbar(page, wingActions, { rows: 2, maxHeight: 100 });
        await page.setViewportSize(viewport);
        await expectPieceToolbar(page, wingActions);
      }

      for (const name of ['Look closer', 'Higher', 'Lower', 'Turn', 'Bigger', 'Smaller', 'Copy', 'Delete']) {
        await bar.getByRole('button', { name, exact: true }).tap();
      }

      await page.getByTestId('easy-piece-add-s').tap();
      await expectPieceToolbar(page, sceneryActions);
      await page.screenshot({ path: info.outputPath(`scenery-toolbar-${viewport.width}.png`) });
      if (viewport.width === 375) {
        await page.setViewportSize({ width: 320, height: 568 });
        await expectPieceToolbar(page, sceneryActions, { rows: 2, maxHeight: 100 });
      }
    });
  });
}

const counterLimits = {
  calls: 170,
  triangles: 400_000,
  visibleMeshes: 185,
  programs: 27,
  autoUpdating: 620,
};

async function seekRendered(page, label, renderedTime, seconds) {
  await page.evaluate((time) => window.stageforgeProbe.seekTrack(time), seconds);
  await expect
    .poll(
      async () => {
        const time = await renderedTime();
        return time !== null && Math.abs(time - seconds) < 0.1;
      },
      { timeout: 30_000, message: `${label}: render after seek to ${seconds}s` },
    )
    .toBe(true);
}

test.describe('Easy Build phone badge counter verification', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });

  test('the phone badge tells the truth', async ({ browser }, testInfo) => {
    test.setTimeout(240_000);
    const report = {};

    for (const [kitId, recipe] of Object.entries(KITS)) {
      const kitContext = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
      });
      const page = await kitContext.newPage();
      try {
        const enc = encodeKit(recipe);
        await page.goto(`/?probe&no-sw&build=${enc}`, { waitUntil: 'commit' });
        await expect
          .poll(
            () =>
              page.evaluate((expectedRows) => {
                const rig = window.stageforgeProbe?.rig?.();
                if (!rig || rig.name !== 'Easy Build stage') return false;
                return rig.trussPods?.length === expectedRows && rig.trussPods?.[0]?.id === 'easy-row-0';
              }, recipe.rows.length),
            { timeout: 30_000 },
          )
          .toBe(true);

        await expect
          .poll(() =>
            page.locator('.stage-viewport canvas').evaluate((canvas) => ({
              width: canvas.clientWidth,
              height: canvas.clientHeight,
            })),
          )
          .toEqual({ width: 390, height: 844 });

        await page.getByRole('button', { name: 'Play demo', exact: true }).tap();
        const renderedTime = () => page.evaluate(() => window.stageforgeProbe.renderedPlaybackTime());
        await expect.poll(renderedTime, { timeout: 30_000 }).toBeGreaterThan(0.1);
        await page.getByRole('button', { name: 'Pause', exact: true }).tap();
        await expect(page.getByRole('button', { name: 'Play track', exact: true })).toBeVisible();
        expect(await page.evaluate(() => window.stageforgeProbe.renderStats().tier)).toBe('low');

        const counters = [];
        for (const seconds of [40, 60]) {
          await seekRendered(page, kitId, renderedTime, seconds);
          const stats = await page.evaluate(async () => {
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return window.stageforgeProbe.graphicsProbe().stats;
          });
          counters.push({
            seconds,
            ...Object.fromEntries(Object.keys(counterLimits).map((key) => [key, stats[key]])),
          });
        }

        const withinLimits = counters.every((read) =>
          Object.entries(counterLimits).every(([key, limit]) => read[key] <= limit),
        );

        await page.getByTestId('cinema-build').tap();
        const badge = page.getByTestId('easy-phone-badge');
        await expect(badge).toBeVisible();
        const badgeText = ((await badge.textContent()) ?? '').trim();

        const entry = { withinLimits, badgeText, counters };
        console.log(`EASY_PHONE_KIT ${kitId}: ${JSON.stringify(entry)}`);
        report[kitId] = entry;

        expect(badgeText, `${kitId} badge mismatch (${JSON.stringify(counters)})`).toBe(
          withinLimits ? 'Runs well on phones' : 'Best on a computer',
        );
      } finally {
        await kitContext.close();
      }
    }

    await testInfo.attach('easy-phone-counters.json', {
      body: JSON.stringify(report, null, 2),
      contentType: 'application/json',
    });
  });
});

for (const size of touchSizes) {
  test.describe(`phone Build viewport above sheet ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, isMobile: true, hasTouch: true });

    test(`keeps the stage canvas and drop spots above the Build sheet at ${size.width}x${size.height}`, async ({ page }, testInfo) => {
      const enc = encodeKit(KITS.club);
      await page.goto(`/?probe&no-sw&ui=focused&build=${enc}`, { waitUntil: 'commit' });
      await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig?.()?.name), { timeout: 30_000 }).toBe('Easy Build stage');

      // Exit watch view to the desk so closing Build returns to the desk height.
      await page.getByTestId('cinema-build').tap();
      const sheet = page.locator('.easy-build-sheet');
      await expect(sheet).toBeVisible();
      await page.getByTestId('easy-build-close').tap();
      await expect(sheet).toHaveCount(0);

      const canvas = page.locator('.stage-viewport canvas');
      await expect(canvas).toBeVisible();
      const deskCanvasHeight = await canvas.evaluate((el) => el.getBoundingClientRect().height);
      expect(deskCanvasHeight).toBeGreaterThanOrEqual(160);

      // Re-open Build from the desk via the mode rail (or Lights/Build toggle).
      const waitCameraSettled = async () => {
        let prev = '';
        await expect.poll(async () => {
          const cur = await page.evaluate(() => {
            const p = window.stageforgeProbe?.cameraPose?.();
            return p ? `${p.position.map((n) => n.toFixed(2)).join(',')}|${p.target.map((n) => n.toFixed(2)).join(',')}` : '';
          });
          const same = cur !== '' && cur === prev;
          prev = cur;
          return same;
        }, { intervals: [150], timeout: 10_000 }).toBe(true);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      };
      const buildBtn = page.getByTestId('mode-rail-build');
      await buildBtn.tap();
      await expect(sheet).toBeVisible();

      const header = page.locator('.stage-transport');
      const headerBox = await header.boundingBox();
      await expect.poll(async () => {
        const cb = await canvas.boundingBox();
        const sb = await sheet.boundingBox();
        if (!cb || !sb) return 999;
        return cb.y + cb.height - sb.y;
      }).toBeLessThanOrEqual(1);
      await waitCameraSettled();

      const canvasBox = await canvas.boundingBox();
      const sheetBox = await sheet.boundingBox();
      expect(canvasBox).not.toBeNull();
      expect(sheetBox).not.toBeNull();
      if (headerBox) {
        expect(headerBox.y + headerBox.height).toBeLessThanOrEqual(canvasBox.y + 1);
      }
      expect(canvasBox.y + canvasBox.height).toBeLessThanOrEqual(sheetBox.y + 1);
      expect(sheetBox.height).toBeLessThanOrEqual(size.height * 0.42 + 1);
      expect(canvasBox.height).toBeGreaterThanOrEqual(160);

      const visibleSpots = await page.locator('[data-testid^="easy-slot-"]').evaluateAll((els) =>
        els
          .filter((el) => el.style.display !== 'none' && el.getBoundingClientRect().width > 0)
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { id: el.getAttribute('data-testid'), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
          }),
      );
      expect(visibleSpots.length).toBeGreaterThan(0);
      for (const s of visibleSpots) {
        expect(s.cx, `${s.id} cx`).toBeGreaterThanOrEqual(canvasBox.x - 1);
        expect(s.cx, `${s.id} cx`).toBeLessThanOrEqual(canvasBox.x + canvasBox.width + 1);
        expect(s.cy, `${s.id} cy`).toBeGreaterThanOrEqual(canvasBox.y - 1);
        expect(s.cy, `${s.id} cy`).toBeLessThanOrEqual(canvasBox.y + canvasBox.height + 1);
      }

      if (size.width === 390 && size.height === 844) {
        await page.screenshot({ path: testInfo.outputPath('sprint161-phone-lights-390.png') });
        await page.getByTestId('easy-mode-pieces').tap();
        await page.waitForTimeout(200);
        await page.screenshot({ path: testInfo.outputPath('sprint161-phone-pieces-390.png') });
        await page.getByTestId('easy-mode-lights').tap();
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      }

      // Close Build -> returns to desk height.
      await page.getByTestId('easy-build-close').tap();
      await expect(sheet).toHaveCount(0);
      await expect.poll(() => canvas.evaluate((el) => Math.abs(el.getBoundingClientRect().height - el.clientHeight))).toBeLessThanOrEqual(1);
      await expect.poll(async () => Math.abs((await canvas.evaluate((el) => el.getBoundingClientRect().height)) - deskCanvasHeight)).toBeLessThanOrEqual(2);

      // Re-open Build -> drop spots return to the same positions.
      await buildBtn.tap();
      await expect(sheet).toBeVisible();
      await expect.poll(async () => {
        const cb = await canvas.boundingBox();
        const sb = await sheet.boundingBox();
        if (!cb || !sb) return 999;
        return cb.y + cb.height - sb.y;
      }).toBeLessThanOrEqual(1);
      await waitCameraSettled();
      await expect.poll(async () => {
        const reopened = await page.locator('[data-testid^="easy-slot-"]').evaluateAll((els) =>
          els
            .filter((el) => el.style.display !== 'none' && el.getBoundingClientRect().width > 0)
            .map((el) => {
              const r = el.getBoundingClientRect();
              return { id: el.getAttribute('data-testid'), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
            }),
        );
        if (reopened.length !== visibleSpots.length) return 999;
        let maxDiff = 0;
        for (let i = 0; i < reopened.length; i++) {
          const prev = visibleSpots.find((v) => v.id === reopened[i].id);
          if (!prev) return 999;
          maxDiff = Math.max(maxDiff, Math.abs(reopened[i].cx - prev.cx), Math.abs(reopened[i].cy - prev.cy));
        }
        return maxDiff;
      }).toBeLessThanOrEqual(2);
    });
  });
}
