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
