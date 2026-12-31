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
      const c = await canvas.boundingBox();
      await handle.hover();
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

function shortSilentWav() {
  const rate = 22050;
  const wav = Buffer.alloc(44 + rate * 5 * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  return wav;
}

for (const viewport of [{ width: 568, height: 320 }, { width: 667, height: 375 }, { width: 844, height: 390 }]) {
  test.describe(`Landscape Build stage at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });

    test('fits the actual canvas, all Wing actions and the transport popovers', async ({ page }) => {
      const ui = (id) => page.getByTestId(id);
      const coach = ui('easy-coach');
      const sheet = ui('easy-build-sheet');
      const header = page.locator('header.stage-transport');
      const canvas = page.locator('.stage-viewport canvas');
      await page.goto('/?probe&no-sw&ui=focused&coach=1');
      await ui('cinema-build').tap();
      await ui('easy-kit-empty').tap();
      await ui('easy-tab-stage').tap();
      await ui('easy-use-song-input').setInputFiles({
        name: 'landscape-silence.wav', mimeType: 'audio/wav', buffer: shortSilentWav(),
      });
      await expect(ui('easy-song-status')).toContainText('Your song is playing.', { timeout: 30_000 });
      await ui('easy-tab-parts').tap();
      await ui('easy-mode-lights').tap();
      const wash = ui('easy-part-w');
      await wash.scrollIntoViewIfNeeded();
      await expect(wash).toBeInViewport({ ratio: 1 });
      await ui('easy-mode-pieces').tap();
      const mirror = ui('easy-mirror').filter({ visible: true });
      if (await mirror.getAttribute('aria-pressed') === 'true') await mirror.tap();
      await expect(mirror).toHaveAttribute('aria-pressed', 'false');
      await ui('easy-piece-add-w').tap();
      await expect(ui('easy-piece-count')).toHaveText('1 of 12 pieces');
      await expect(coach).toBeInViewport({ ratio: 1 });

      const bar = page.getByRole('toolbar', { name: 'Selected piece controls' });
      await expect(bar.getByRole('button')).toHaveCount(8);
      for (const name of wingActions) await expect(bar.getByRole('button', { name, exact: true })).toBeVisible();
      await expect.poll(() => bar.evaluate((element) => {
        const header = document.querySelector('header.stage-transport').getBoundingClientRect();
        const sheet = document.querySelector('[data-testid="easy-build-sheet"]').getBoundingClientRect();
        const viewport = document.querySelector('.stage-viewport').getBoundingClientRect();
        const canvas = document.querySelector('.stage-viewport canvas').getBoundingClientRect();
        const buttons = [...element.querySelectorAll('button')];
        const canvasNode = document.querySelector('.stage-viewport canvas');
        let stageHits = 0;
        for (let row = 0; row < 8; row++) {
          for (let col = 0; col < 12; col++) {
            const hit = document.elementFromPoint(
              viewport.left + viewport.width * (col + 0.5) / 12,
              header.bottom + (sheet.top - header.bottom) * (row + 0.5) / 8,
            );
            if (hit === canvasNode || hit?.closest('.easy-piece-handle, .easy-piece-edge-handle')) stageHits++;
          }
        }
        return {
          compactHeader: header.height <= 56,
          stageReachable: stageHits / 96 >= 0.7,
          openHeight: sheet.top - header.bottom >= 128,
          stageFits: Math.abs(viewport.top - header.bottom) <= 1 && Math.abs(viewport.bottom - sheet.top) <= 1,
          canvasFits: Math.abs(canvas.top - viewport.top) <= 1 && Math.abs(canvas.bottom - viewport.bottom) <= 1,
          allButtonsHit: buttons.every((button) => {
            const r = button.getBoundingClientRect();
            return button.offsetHeight >= 44 && button.offsetWidth >= 40
              && r.top >= header.bottom && r.bottom <= sheet.top + 1
              && button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
          }),
        };
      })).toEqual({
        compactHeader: true, stageReachable: true, openHeight: true, stageFits: true, canvasFits: true, allButtonsHit: true,
      });

      const more = ui('easy-build-transport-more');
      const display = ui('display-settings-toggle');
      await expect(more).toBeVisible();
      await expect(display).toBeHidden();
      await more.tap();
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      await display.tap();
      await expect(ui('display-settings-panel')).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Escape');
      await expect(ui('display-settings-panel')).toBeHidden();
      await expect(display).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(more).toBeFocused();
      await expect(display).toBeHidden();

      for (const [trigger, panel] of [
        [page.getByRole('button', { name: 'Audio settings', exact: true }), page.getByRole('region', { name: 'Audio settings', exact: true })],
        [ui('shows-picker-toggle'), ui('shows-picker-menu')],
      ]) {
        await trigger.tap();
        await expect(panel).toBeInViewport({ ratio: 1 });
        await page.keyboard.press('Escape');
        await expect(panel).toBeHidden();
        await expect(trigger).toBeFocused();
      }

      if (viewport.width === 568 || viewport.width === 667) {
        await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 12, 24], [0, 1.6, 0]));
        const handle = ui('easy-piece-handle-1');
        const wingDeck = () => page.evaluate(() => window.stageforgeProbe.rig().platforms
          .find(platform => platform.id === 'easy-piece-1') ?? null);
        const original = await wingDeck();
        expect(original).not.toBeNull();
        const dragWing = async ({ x, y }) => {
          await handle.hover();
          await page.mouse.down();
          await page.mouse.move(x, y, { steps: 8 });
          await page.mouse.up();
        };
        if (viewport.width === 667) {
          const stationary = { x: 420, y: 202 };
          const hit = (selector) => page.evaluate(({ x, y, selector }) =>
            !!document.elementFromPoint(x, y)?.closest(selector), { ...stationary, selector });
          await expect.poll(() => hit('.stage-viewport canvas, .easy-piece-layer')).toBe(true);
          await handle.hover();
          await page.mouse.down();
          await page.mouse.move(stationary.x, stationary.y, { steps: 8 });
          const preview = ui('easy-piece-preview');
          await expect(preview).toBeVisible();
          expect(await wingDeck()).toEqual(original);

          // Keep the pointer still as the sheet moves under it, then release.
          await page.setViewportSize({ width: 568, height: 320 });
          await expect.poll(() => hit('[data-testid="easy-build-sheet"]')).toBe(true);
          await page.mouse.up();
          await expect(preview).toBeHidden();
          await expect(ui('easy-build-status')).toHaveText('Screen changed. Drag again.');
          await expect(ui('easy-piece-count')).toHaveText('1 of 12 pieces');
          expect(await wingDeck()).toEqual(original);

          // Undo should still revert the Wing addition itself.
          await ui('easy-undo').tap();
          await expect(ui('easy-piece-count')).toHaveText('0 of 12 pieces');
          expect(await wingDeck()).toBeNull();
          await ui('easy-redo').tap();
          await expect(ui('easy-piece-count')).toHaveText('1 of 12 pieces');
          expect(await wingDeck()).toEqual(original);
        }

        const headerBox = await header.boundingBox();
        await dragWing({ x: headerBox.x + headerBox.width / 2, y: headerBox.y + headerBox.height / 2 });
        await expect(ui('easy-build-status')).toHaveText('Aim at the stage');
        expect(await wingDeck()).toEqual(original);

        const trayBox = await page.locator('.easy-sheet-content').boundingBox();
        const tray = await sheet.boundingBox();
        const trayTop = Math.max(tray.y, trayBox.y);
        const trayBottom = Math.min(tray.y + tray.height, trayBox.y + trayBox.height);
        expect(trayBottom).toBeGreaterThan(trayTop);
        await dragWing({ x: trayBox.x + trayBox.width / 2, y: (trayTop + trayBottom) / 2 });
        await expect(ui('easy-piece-count')).toHaveText('0 of 12 pieces');
        await ui('easy-undo').tap();
        await expect(ui('easy-piece-count')).toHaveText('1 of 12 pieces');
        expect(await wingDeck()).toEqual(original);
        if (viewport.width === 667) await page.setViewportSize(viewport);
      }

      await more.tap();
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      await page.setViewportSize({ width: viewport.height, height: viewport.width });
      await expect(more).toBeHidden();
      // Let the portrait layout notify the resize observer before rotating back.
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await expect(display).toBeVisible();
      await expect(sheet).toBeVisible();
      await expect(header).toBeVisible();
      await expect(canvas).toBeVisible();
      await page.setViewportSize(viewport);
      await expect(more).toHaveAttribute('aria-expanded', 'false');
    });
  });
}

const phoneBoundary = { ...KITS.club, rows: ['wblwbwlw.'], floor: '.........' };
const phoneBadgeRecipes = {
  ...KITS,
  'phone-boundary': phoneBoundary,
  'phone-boundary-zero': { ...phoneBoundary, crowd: 0 },
  'phone-auto-with-crowd': { ...phoneBoundary, rows: ['..w.b.w..'] },
  'four-mixed-with-crowd': { ...phoneBoundary, rows: ['w.b.l.w..'] },
  'three-row-festival-zero': { ...KITS.festival, floor: '.........', crowd: 0,
    rows: ['wbl......', 'wbl......', 'w.b......'] },
};

const expectedCountEligible = {
  club: false,
  festival: false,
  'laser-dome': false,
  empty: true,
  'phone-boundary': true,
  'phone-boundary-zero': true,
  'phone-auto-with-crowd': true,
  'four-mixed-with-crowd': true,
  'three-row-festival-zero': true,
};
const expectedPhoneFriendly = {
  club: false,
  festival: false,
  'laser-dome': false,
  empty: true,
  'phone-boundary': false,
  'phone-boundary-zero': true,
  'phone-auto-with-crowd': false,
  'four-mixed-with-crowd': false,
  'three-row-festival-zero': false,
};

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

async function expectPhoneHeaderToFit(page) {
  const header = page.locator('.easy-sheet-top');
  await expect(header).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect.poll(() => header.evaluate(top => {
    const clip = (element, rect) => {
      const box = { left: Math.max(0, rect.left), right: Math.min(innerWidth, rect.right),
        top: Math.max(0, rect.top), bottom: Math.min(innerHeight, rect.bottom) };
      for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        const ancestorRect = ancestor.getBoundingClientRect();
        const left = ancestorRect.left + ancestor.clientLeft;
        const top = ancestorRect.top + ancestor.clientTop;
        if (style.overflowX !== 'visible') {
          box.left = Math.max(box.left, left);
          box.right = Math.min(box.right, left + ancestor.clientWidth);
        }
        if (style.overflowY !== 'visible') {
          box.top = Math.max(box.top, top);
          box.bottom = Math.min(box.bottom, top + ancestor.clientHeight);
        }
      }
      return box;
    };
    const clipped = (element, rect) => {
      const box = clip(element, rect);
      return box.left - rect.left > 1 || rect.right - box.right > 1
        || box.top - rect.top > 1 || rect.bottom - box.bottom > 1;
    };
    const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
      && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    const errors = [];
    const fixedIds = ['easy-phone-badge', 'easy-totals', 'easy-lights-driver', 'easy-build-close'];
    for (const id of fixedIds) {
      const node = top.querySelector('[data-testid="' + id + '"]');
      if (!node) {
        errors.push(id + ' missing');
        continue;
      }
      const rect = node.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(node);
      if (!rect.width || !rect.height || clipped(node, rect) || clipped(node, text.getBoundingClientRect())) {
        errors.push(id + ' clipped');
      }
      if (node instanceof HTMLButtonElement && rect.height < 40) errors.push(id + ' tap target');
      const neighbors = top.querySelectorAll('button, [data-testid="easy-phone-badge"], [data-testid="easy-totals"]');
      for (const neighbor of neighbors) {
        if (neighbor !== node && overlaps(rect, clip(neighbor, neighbor.getBoundingClientRect()))) {
          errors.push(id + ' overlaps ' + neighbor.dataset.testid);
        }
      }
    }
    return errors;
  })).toEqual([]);
}

test.describe('Easy Build phone badge counter verification', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });

  test('Crowd guidance, undo, and layout search agree with the phone badge', async ({ browser }) => {
    const layouts = [...touchSizes, ...touchSizes.map(({ width, height }) => ({ width: height, height: width }))];
    for (const viewport of layouts) {
      await test.step(viewport.width + 'x' + viewport.height + ' phone', async () => {
        const context = await browser.newContext({ viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
        const page = await context.newPage();
        try {
          const share = encodeKit(phoneBoundary);
          await page.goto('/?probe&no-sw&ui=focused&build=' + share);
          const ui = (id) => page.getByTestId(id);
          await expect(ui('cinema-build')).toHaveAttribute('aria-label', 'Remix');
          await ui('cinema-build').tap();
          const badge = ui('easy-phone-badge');
          await expect(badge).toHaveText('Best on a computer');
          await expect(badge).toHaveAttribute('data-friendly', 'false');
          await expect(ui('easy-lights-driver')).toContainText('Manual lights');
          await expectPhoneHeaderToFit(page);
          if (viewport.width > viewport.height) {
            const wash = ui('easy-part-w');
            await wash.scrollIntoViewIfNeeded();
            await expect(wash).toBeInViewport({ ratio: 1 });
          }
          await ui('easy-tab-stage').tap();
          const crowd = ui('easy-crowd');
          const hint = 'Set Crowd to 0% for smoother phone playback.';
          await crowd.scrollIntoViewIfNeeded();
          await expect(crowd).toHaveValue('0.7');
          await expect(crowd).toHaveAccessibleDescription(hint);
          await expect(page.getByText(hint)).toBeVisible();
          if (viewport.width === 375) {
            const bounds = await crowd.boundingBox();
            expect(bounds).not.toBeNull();
            await crowd.tap({ position: { x: 3, y: Math.floor(bounds.height / 2) } });
          } else {
            await crowd.press('Home');
          }
          await expect(crowd).toHaveValue('0');
          await expect(badge).toHaveText('Runs well on phones');
          await expect(badge).toHaveAttribute('data-friendly', 'true');
          await expectPhoneHeaderToFit(page);
          await expect(page.getByText(hint)).toHaveCount(0);
          const undo = ui('easy-undo');
          await undo.scrollIntoViewIfNeeded();
          await expect(undo).toBeInViewport({ ratio: 1 });
          await undo.tap();
          await expect(crowd).toHaveValue('0.7');
          await expect(crowd).toHaveAccessibleDescription(hint);
          await expect(badge).toHaveText('Best on a computer');
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
          if (viewport.width > viewport.height) return;
          await ui('easy-tab-parts').tap();
          await ui('easy-layouts').tap();
          await expect(ui('layout-gallery')).toBeVisible();
          const cards = page.locator('[data-testid^="layout-pick-"]');
          await expect(cards).toHaveCount(6);
          for (const card of await cards.all()) {
            await expect(card).toContainText('Best on a computer');
          }
          await ui('layout-search').fill('phone');
          await expect(ui('layout-count')).toHaveText('0 layouts');
          await expect(cards).toHaveCount(0);
          await expect(page.getByText('No matching layouts. Choose Back to starters, then Start empty.')).toBeVisible();
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
        } finally {
          await context.close();
        }
      });
    }
  });

  test('the phone badge tells the truth', async ({ browser }, testInfo) => {
    test.setTimeout(240_000);
    const report = {};

    for (const [kitId, recipe] of Object.entries(phoneBadgeRecipes)) {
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
        const fixtureTypes = { b: 'beam', w: 'wash', l: 'laser', s: 'strobe' };
        const expectedPods = recipe.rows.map((row, index) => ({
          id: 'easy-row-' + index,
          fixtures: Object.entries(fixtureTypes).flatMap(([letter, type]) => {
            const count = [...row].filter((part) => part === letter).length;
            return count ? [{ type, count }] : [];
          }),
        }));
        await expect.poll(() => page.evaluate(() => {
          const rig = window.stageforgeProbe?.rig?.();
          if (!rig || rig.name !== 'Easy Build stage') return null;
          return {
            pods: rig.trussPods.map(({ id, fixtures }) => ({ id, fixtures: fixtures.map(({ type, count }) => ({ type, count })) })),
            crowdPercent: Math.round((rig.audioRig?.crowdDensity ?? 0) * 100),
          };
        }), { timeout: 30_000 }).toEqual({
          pods: expectedPods,
          crowdPercent: Math.round(recipe.crowd * 100),
        });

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

        const hung = recipe.rows.join('').replaceAll('.', '');
        const floor = recipe.floor.replaceAll('.', '');
        const laserCount = [...hung].filter((part) => part === 'l').length
          + [...floor].filter((part) => part === 'f').length;
        const expectedFriendly = expectedPhoneFriendly[kitId];
        const entry = { expectedFriendly, withinLimits, badgeText, counters };
        console.log(`EASY_PHONE_KIT ${kitId}: ${JSON.stringify(entry)}`);
        report[kitId] = entry;

        expect.soft(hung.length <= 8 && laserCount <= 2 && floor.length === 0, `${kitId} count eligibility`)
          .toBe(expectedCountEligible[kitId]);
        await expect.soft(badge, `${kitId} badge data`).toHaveAttribute('data-friendly', String(expectedFriendly));
        expect.soft(badgeText, `${kitId} badge`)
          .toBe(expectedFriendly ? 'Runs well on phones' : 'Best on a computer');
        if (badgeText === 'Runs well on phones' || expectedFriendly) {
          expect.soft(withinLimits, `${kitId} phone budget (${JSON.stringify(counters)})`).toBe(true);
        }
        if (!withinLimits) {
          expect.soft(badgeText, `${kitId} exceeds phone budget (${JSON.stringify(counters)})`)
            .toBe('Best on a computer');
        }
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

test.describe('Compact Build Layers', () => {
  test.use({ isMobile: true, hasTouch: true });

  test('fits Layers inside More and restores focus in order', async ({ page }) => {
    const ui = id => page.getByTestId(id);
    const header = page.locator('header.stage-transport');
    const details = header.locator('#transport-tools > details');
    const layers = details.locator('summary').filter({ hasText: /^Layers$/ });
    const selector = details.getByRole('combobox', { name: 'Colour overlay' });
    const more = ui('easy-build-transport-more');

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?probe&no-sw&ui=focused');
    await ui('mode-rail-build').click();
    await ui('easy-kit-club').click();
    await ui('mode-rail-pro').click();
    await expect(header).toHaveAttribute('data-ui-density', 'full');
    await layers.click();
    await selector.selectOption('model');
    await expect(selector).toHaveValue('model');
    await layers.click();
    await ui('mode-rail-easy').click();
    await expect(header).toHaveAttribute('data-ui-density', 'focused');
    await expect(layers).toBeVisible();
    // Reopen the same live Easy recipe after switching density, without replacing the stage.
    await ui('mode-rail-build').click();
    await expect(ui('easy-build-panel')).toBeVisible();
    await expect(ui('easy-kit-club')).toHaveCount(0);

    await page.setViewportSize({ width: 568, height: 320 });
    await expect(page.locator('main.stage-workstation')).toHaveAttribute('data-phone', 'true');
    await expect(header).toHaveAttribute('data-ui-density', 'focused');
    await expect(ui('pro-tools-toggle')).toHaveCount(0);
    await expect(ui('easy-build-sheet')).toBeVisible();
    await expect(more).toBeVisible();

    await more.click();
    await layers.click();
    await expect(details).toHaveAttribute('open', '');
    await expect(selector).toHaveValue('model');
    await expect(details.locator('.audio-popover')).toBeInViewport({ ratio: 1 });
    for (const control of [layers, selector]) {
      await expect.poll(() => control.evaluate(element => {
        const { x, y, width, height } = element.getBoundingClientRect();
        const hit = document.elementFromPoint(x + width / 2, y + height / 2);
        return width > 0 && height > 0 && !!hit && element.contains(hit);
      })).toBe(true);
    }

    await layers.focus();
    await page.keyboard.press('Tab');
    await expect(selector).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(details).not.toHaveAttribute('open', '');
    await expect(layers).toBeFocused();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await expect(more).toBeFocused();
    await expect(ui('easy-build-sheet')).toBeVisible();

    await more.click();
    await layers.click();
    await expect(details).toHaveAttribute('open', '');
    await more.click();
    await more.click();
    await expect(details).not.toHaveAttribute('open', '');
    await layers.click();
    await expect(selector).toHaveValue('model');
  });
});

test.describe('Landscape fixture drag during resize', () => {
  test.use({ viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true });

  test('first Enter opens occupied fixture menu after a canceled resize drag', async ({ page }) => {
    const ui = id => page.getByTestId(id);
    const sheet = ui('easy-build-sheet');
    const ghost = ui('easy-drag-ghost');
    await page.goto('/?probe&no-sw&ui=focused&coach=1');
    await ui('cinema-build').tap();
    await ui('easy-kit-club').tap();
    await ui('easy-tab-stage').tap();
    await ui('easy-use-song-input').setInputFiles({
      name: 'fixture-resize-silence.wav', mimeType: 'audio/wav', buffer: shortSilentWav(),
    });
    await expect(ui('easy-song-status')).toContainText('Your song is playing.', { timeout: 30_000 });
    await ui('easy-tab-parts').tap();
    await ui('easy-mode-lights').tap();
    await expect(ui('easy-coach')).toBeInViewport({ ratio: 1 });

    const occupied = page.locator('.easy-slot-marker[data-occupied]:not([data-occupied=""])');
    const usableId = () => occupied.evaluateAll(elements => elements.find(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return width > 0 && height > 0 && el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })?.getAttribute('data-testid') ?? '');
    await expect.poll(usableId).not.toBe('');
    const slot = ui(await usableId());
    const letter = await slot.getAttribute('data-occupied');
    expect(letter).toMatch(/^[a-z]$/i);
    const rig = () => page.evaluate(() => JSON.stringify(window.stageforgeProbe.rig()));
    const original = await rig();
    const point = { x: 420, y: 202 };
    const hit = selector => page.evaluate(({ x, y, selector }) =>
      !!document.elementFromPoint(x, y)?.closest(selector), { ...point, selector });
    await expect.poll(() => hit('.stage-viewport canvas, .easy-slot-marker')).toBe(true);
    await slot.hover();
    await page.mouse.down();
    await page.mouse.move(point.x, point.y, { steps: 8 });
    await expect(ghost).toBeVisible();
    expect(await rig()).toBe(original);

    await page.setViewportSize({ width: 568, height: 320 });
    await expect.poll(() => hit('[data-testid="easy-build-sheet"]')).toBe(true);
    await page.mouse.up();
    await expect(ghost).toBeHidden();
    await expect(ui('easy-build-status')).toHaveText('Screen changed. Drag again.');
    await expect(slot).toHaveAttribute('data-occupied', letter);
    expect(await rig()).toBe(original);

    const menu = ui('easy-slot-menu');
    await expect(menu).toBeHidden();
    await slot.focus();
    await expect(slot).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible();
    await expect(ui('easy-slot-remove')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    expect(await rig()).toBe(original);

    const bounds = await sheet.boundingBox();
    expect(bounds).not.toBeNull();
    await slot.hover();
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { steps: 8 });
    await expect(ghost).toBeVisible();
    await page.mouse.up();
    await expect(ui('easy-build-status')).toHaveText('Removed');
    await expect(slot).not.toHaveAttribute('data-occupied', letter);
    expect(await rig()).not.toBe(original);
    await ui('easy-undo').tap();
    await expect(slot).toHaveAttribute('data-occupied', letter);
    expect(await rig()).toBe(original);
  });
});

test.describe('Compact Build stationary presses', () => {
  test.use({ viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true });

  test('keeps only stationary same-target fixture and Wing presses after resize', async ({ page }) => {
    const ui = id => page.getByTestId(id);
    const menu = ui('easy-slot-menu');
    const rig = () => page.evaluate(() => JSON.stringify(window.stageforgeProbe.rig()));
    const height = value => page.setViewportSize({ width: 667, height: value });
    await page.goto('/?probe&no-sw&ui=focused&coach=1');
    await ui('cinema-build').tap();
    await ui('easy-kit-club').tap();
    await ui('easy-tab-stage').tap();
    await ui('easy-use-song-input').setInputFiles({
      name: 'stationary-press-silence.wav', mimeType: 'audio/wav', buffer: shortSilentWav(),
    });
    await expect(ui('easy-song-status')).toContainText('Your song is playing.', { timeout: 30_000 });
    await ui('easy-tab-parts').tap();
    await ui('easy-mode-lights').tap();
    await expect(ui('easy-coach')).toBeInViewport({ ratio: 1 });

    await page.evaluate(() => {
      window.addEventListener('pointermove', event => {
        window.stationaryPressPosition = { x: event.clientX, y: event.clientY };
      }, { passive: true });
    });
    const watchClicks = target => target.evaluate(button => {
      button.stationaryPressClickCount = 0;
      button.addEventListener('click', event => {
        if (event.isTrusted) button.stationaryPressClickCount++;
      });
    });
    const clicks = target => target.evaluate(button => button.stationaryPressClickCount);
    const hit = (target, point) => target.evaluate((button, { x, y }) => {
      const top = document.elementFromPoint(x, y);
      return button.isConnected && !button.disabled && !!top && button.contains(top);
    }, point);
    const press = async target => {
      await target.hover();
      const point = await page.evaluate(() => window.stationaryPressPosition);
      await expect.poll(() => hit(target, point)).toBe(true);
      await page.mouse.down();
      return point;
    };
    const resizeBeforeRelease = async (target, point, newHeight, expectedHit) => {
      await height(newHeight);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await expect.poll(() => hit(target, point)).toBe(expectedHit);
      await page.mouse.up();
    };

    const slot = ui('easy-slot-r0-0');
    await expect(slot).toHaveAttribute('data-occupied', /^[a-z]$/);
    const originalLights = await rig();
    await watchClicks(slot);
    await resizeBeforeRelease(slot, await press(slot), 371, true);
    await expect(menu).toBeVisible();
    expect(await clicks(slot)).toBe(1);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();

    const moved = await press(slot);
    await page.mouse.move(moved.x + 1, moved.y);
    await page.mouse.move(moved.x, moved.y);
    await expect(ui('easy-drag-ghost')).toBeHidden();
    await resizeBeforeRelease(slot, moved, 375, true);
    await expect(menu).toBeHidden();
    expect(await clicks(slot)).toBe(1);

    await resizeBeforeRelease(slot, await press(slot), 700, false);
    await expect(menu).toBeHidden();
    expect(await clicks(slot)).toBe(1);
    expect(await rig()).toBe(originalLights);

    await height(375);
    await slot.press('Enter');
    await expect(menu).toBeVisible();
    expect(await clicks(slot)).toBe(2);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();

    await ui('easy-mode-pieces').tap();
    const mirror = ui('easy-mirror').filter({ visible: true });
    if (await mirror.getAttribute('aria-pressed') === 'true') await mirror.tap();
    await expect(mirror).toHaveAttribute('aria-pressed', 'false');
    await ui('easy-piece-add-w').tap();
    await ui('easy-piece-add-w').tap();
    await expect(ui('easy-piece-count')).toHaveText('2 of 12 pieces');
    await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 12, 24], [0, 1.6, 0]));
    const wing = ui('easy-piece-handle-1');
    const other = ui('easy-piece-handle-2');
    await other.press('Enter');
    await expect(wing).toHaveAttribute('aria-pressed', 'false');
    const originalPieces = await rig();
    await watchClicks(wing);
    await resizeBeforeRelease(wing, await press(wing), 371, true);
    await expect(wing).toHaveAttribute('aria-pressed', 'true');
    expect(await clicks(wing)).toBe(1);

    const stale = await press(wing);
    await other.press('Enter');
    await expect(other).toHaveAttribute('aria-pressed', 'true');
    await resizeBeforeRelease(wing, stale, 375, true);
    await expect(other).toHaveAttribute('aria-pressed', 'true');
    expect(await clicks(wing)).toBe(1);
    expect(await rig()).toBe(originalPieces);
    await wing.tap();
    await expect(wing).toHaveAttribute('aria-pressed', 'true');
    expect(await clicks(wing)).toBe(2);
  });
});
