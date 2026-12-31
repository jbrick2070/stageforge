import { expect, test } from '@playwright/test';

const mirrorFestivalPieces = [
  [1, 'w', 450, 400, 700, 100, 40],
  [3, 'b', 0, 600, 800, 200, 40],
  [5, 'b', 675, 200, 200, 200, 40],
  [6, 'b', -675, 200, 200, 200, 40],
  [7, 'a', 475, 400, 80, 45, 0],
  ...[-1000, -500, 0, 500, 1000].map((x, i) => [i + 8, 'b', x, -350, 100, 100, 40]),
];

function mirrorFestivalLink(pieces = mirrorFestivalPieces) {
  const recipe = { v: 2, room: 'festival', truss: 'straight', stage: 'plain', heightM: 8, widthM: 26,
    rows: ['.........'], floor: '.........', crowd: 0.6, mood: 0, haze: 0.4, name: '', pieces };
  return `/?probe&no-sw&ui=focused&coach=1&build=${Buffer.from(JSON.stringify(recipe)).toString('base64url')}`;
}

function mirrorTestTrack() {
  const wav = Buffer.alloc(44 + 22050 * 2 * 5);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  for (const [offset, value] of [[16, 16], [24, 22050], [28, 44100], [40, wav.length - 44]]) {
    wav.writeUInt32LE(value, offset);
  }
  for (const [offset, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) {
    wav.writeUInt16LE(value, offset);
  }
  wav.write('data', 36);
  return { name: 'mirror-test-silence.wav', mimeType: 'audio/wav', buffer: wav };
}

async function measureTrayAction(action) {
  return action.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    let top = Math.max(0, bounds.top);
    let bottom = Math.min(window.visualViewport.height, bounds.bottom);
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowY === 'visible') continue;
      const clip = parent.getBoundingClientRect();
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
    }
    const center = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    return { height: bounds.height, visibleHeight: Math.max(0, bottom - top),
      hit: element.contains(center), x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  });
}

for (const [width, height] of [[320, 568], [568, 320]]) {
  test.describe(`Sprint 201: Mirror Wing on a ${width} × ${height} phone`, () => {
    test.use({ viewport: { width, height }, isMobile: true, hasTouch: true });
    test('keeps the 44 px action, local feedback, eight controls and Coach reachable', async ({ page }) => {
      const refuse = width === 568;
      const ui = id => page.getByTestId(id).filter({ visible: true }).first();
      const pieces = refuse ? [...mirrorFestivalPieces, [13, 'b', 250, -350, 100, 100, 40]] : mirrorFestivalPieces;
      await page.goto(mirrorFestivalLink(pieces));
      await ui('cinema-build').tap();
      await ui('easy-tab-stage').tap();
      await page.getByTestId('easy-use-song-input').first().setInputFiles(mirrorTestTrack());
      await expect(ui('easy-song-status')).toContainText('Your song is playing.', { timeout: 30_000 });
      await ui('easy-tab-parts').tap();
      await ui('easy-mode-pieces').tap();
      await ui('easy-piece-row-1').tap();
      await expect(ui('easy-piece-row-1')).toHaveAttribute('aria-pressed', 'true');
      await expect(ui('easy-coach')).toBeInViewport({ ratio: 1 });
      const action = ui('easy-piece-mirror-wing');
      const initial = await measureTrayAction(action);
      expect(initial.height).toBeGreaterThanOrEqual(44);
      expect(initial.visibleHeight).toBeGreaterThanOrEqual(initial.height - 0.01);
      expect(initial.hit).toBe(true);
      const pageScroll = await page.evaluate(() => window.scrollY);
      const controls = page.getByRole('toolbar', { name: 'Selected piece controls' }).getByRole('button');
      await expect(controls).toHaveCount(8);
      expect(await controls.evaluateAll((buttons) => buttons.every((button) => {
        const rect = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }))).toBe(true);
      await page.touchscreen.tap(initial.x, initial.y);
      if (refuse) {
        const feedback = ui('easy-piece-mirror-refusal');
        await expect(feedback).toHaveText('Piece limit reached');
        await expect(ui('easy-piece-row-1')).toHaveAttribute('aria-pressed', 'true');
        await expect(ui('easy-piece-count')).toHaveText('11 of 12 pieces');
        const rejected = await measureTrayAction(action);
        const note = await measureTrayAction(feedback);
        expect(rejected.visibleHeight).toBeGreaterThanOrEqual(43.99);
        expect(rejected.hit).toBe(true);
        expect(note.visibleHeight).toBeGreaterThanOrEqual(note.height - 0.01);
        await expect(page.getByRole('status').filter({ hasText: 'Piece limit reached' })).toHaveCount(1);
        await page.locator('.easy-sheet-content').evaluate((element) => { element.scrollTop -= 19; });
        expect((await measureTrayAction(feedback)).visibleHeight).toBeLessThanOrEqual(0.5);
        const retry = await measureTrayAction(action);
        expect(retry.hit).toBe(true);
        await page.touchscreen.tap(retry.x, retry.y);
        const shownAgain = await measureTrayAction(feedback);
        expect(shownAgain.visibleHeight).toBeGreaterThanOrEqual(shownAgain.height - 0.01);
        await expect(ui('easy-piece-count')).toHaveText('11 of 12 pieces');
      } else {
        await expect(ui('easy-piece-row-2')).toBeFocused();
        await expect(ui('easy-piece-row-2')).toHaveAttribute('aria-pressed', 'true');
        await expect(ui('easy-piece-row-4')).toHaveText('Arch 2');
        await expect(ui('easy-piece-count')).toContainText('12 of 12 pieces');
        await ui('easy-undo').tap();
        await expect(page.getByTestId('easy-piece-row-2')).toHaveCount(0);
        await expect(ui('easy-piece-count')).toHaveText('10 of 12 pieces');
        await expect(ui('easy-undo')).toBeFocused();

        await ui('easy-piece-row-1').tap();
        const remove = ui('easy-piece-remove-8');
        await remove.evaluate((button) => button.scrollIntoView({ block: 'center', inline: 'nearest' }));
        const scrollOwner = page.locator('.easy-sheet-content');
        const beforeRemoval = await scrollOwner.evaluate((element) => element.scrollTop);
        expect((await measureTrayAction(action)).hit).toBe(false);
        await remove.tap();
        await expect(ui('easy-piece-count')).toHaveText('9 of 12 pieces');
        await expect(ui('easy-piece-row-1')).toHaveAttribute('aria-pressed', 'true');
        expect(await scrollOwner.evaluate((element) => element.scrollTop)).toBeCloseTo(beforeRemoval, 0);
        expect((await measureTrayAction(action)).hit).toBe(false);
      }
      expect(await page.evaluate(() => window.scrollY)).toBe(pageScroll);
    });
  });
}

test('Sprint 201: desktop keyboard Mirror Wing saves one exact group that reopens on a phone', async ({ browser, page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const ui = id => page.getByTestId(id).filter({ visible: true }).first();
  await page.goto(mirrorFestivalLink());
  await ui('cinema-build').click();
  await ui('easy-mode-pieces').click();
  await expect(ui('easy-mirror')).toHaveAttribute('aria-pressed', 'true');
  await ui('easy-piece-row-1').click();
  const action = ui('easy-piece-mirror-wing');
  await action.focus();
  await page.keyboard.down('Enter');
  await expect(ui('easy-piece-row-2')).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(ui('easy-piece-row-2')).toBeFocused();
  await expect(ui('easy-piece-row-2')).toHaveAttribute('aria-pressed', 'true');
  await expect(ui('easy-piece-count')).toContainText('12 of 12 pieces');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => { throw new Error('denied'); } },
    });
  });
  await ui('easy-share').click();
  await ui('easy-share-stage').click();
  const shareUrl = await ui('easy-share-url').inputValue();
  const token = new URL(shareUrl).searchParams.get('build');
  expect(token).toBeTruthy();
  const save = JSON.parse(Buffer.from(token, 'base64url').toString()).pieces;
  expect([...save].sort((a, b) => a[0] - b[0])).toEqual(
    [...mirrorFestivalPieces, [2, 'w', -450, 400, 700, 100, 40], [4, 'a', -475, 400, 80, 315, 0]]
      .sort((a, b) => a[0] - b[0]),
  );
  await ui('easy-undo').click();
  await expect(page.getByTestId('easy-piece-row-2')).toHaveCount(0);
  await expect(ui('easy-piece-count')).toHaveText('10 of 12 pieces');

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const reopened = await phone.newPage();
    await reopened.goto(`/?build=${token}&probe&no-sw&ui=focused`);
    await reopened.getByTestId('cinema-build').tap();
    await reopened.getByTestId('easy-mode-pieces').tap();
    await expect(reopened.getByTestId('easy-piece-count')).toContainText('12 of 12 pieces');
    await expect(reopened.getByTestId('easy-piece-row-2')).toHaveText('Wing 2');
    await expect(reopened.getByTestId('easy-piece-row-4')).toHaveText('Arch 2');
    await reopened.getByTestId('easy-piece-row-2').tap();
    const action = await measureTrayAction(reopened.getByTestId('easy-piece-mirror-wing'));
    expect(action.visibleHeight).toBeGreaterThanOrEqual(43.99);
    expect(action.hit).toBe(true);
    await reopened.touchscreen.tap(action.x, action.y);
    await expect(reopened.getByTestId('easy-piece-mirror-refusal')).toHaveText('This wing already has a mirror twin');
  } finally {
    await phone.close();
  }
});

test('Sprint 201: a stationary Mirror Wing press cannot commit after an intervening layout edit', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const ui = id => page.getByTestId(id).filter({ visible: true }).first();
  await page.goto(mirrorFestivalLink());
  await ui('cinema-build').click();
  await ui('easy-mode-pieces').click();
  await ui('easy-piece-row-1').click();
  const action = ui('easy-piece-mirror-wing');
  const initial = await measureTrayAction(action);
  expect(initial.hit).toBe(true);
  await page.mouse.move(initial.x, initial.y);
  await page.mouse.down();
  await expect(action).toBeFocused();
  // Another control edits the layout and takes focus while the original pointer remains over Mirror.
  await ui('easy-piece-remove-8').evaluate((button) => {
    button.focus({ preventScroll: true });
    button.click();
  });
  await expect(ui('easy-piece-count')).toHaveText('9 of 12 pieces');
  const stillOverAction = await action.evaluate((button, { x, y }) => button.contains(document.elementFromPoint(x, y)), initial);
  expect(stillOverAction).toBe(true);
  await page.mouse.up();
  await expect(ui('easy-piece-row-1')).toHaveAttribute('aria-pressed', 'true');
  await expect(ui('easy-piece-count')).toHaveText('9 of 12 pieces');
  await expect(page.getByTestId('easy-piece-row-2')).toHaveCount(0);

  // Detail-zero clicks model assistive activation. Two requests in one task still make one edit.
  await action.evaluate((button) => {
    button.click();
    button.click();
  });
  await expect(ui('easy-piece-row-2')).toBeFocused();
  await expect(ui('easy-piece-count')).toHaveText('11 of 12 pieces');
  await page.keyboard.press('Control+z');
  await expect(ui('easy-piece-count')).toHaveText('9 of 12 pieces');
  await expect(ui('easy-piece-row-1')).toBeFocused();
});

test('Sprint 201: Mirror Wing hands focus back on immediate Undo only', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const ui = id => page.getByTestId(id).filter({ visible: true }).first();
  await page.goto(mirrorFestivalLink());
  await ui('cinema-build').click();
  await ui('easy-mode-pieces').click();
  const source = ui('easy-piece-row-1');
  const result = ui('easy-piece-row-2');
  const mirror = async () => {
    await source.click();
    await ui('easy-piece-mirror-wing').press('Enter');
    await expect(result).toBeFocused();
  };

  await mirror();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('easy-piece-row-2')).toHaveCount(0);
  await expect(source).toBeFocused();
  await expect(source).toHaveAttribute('aria-pressed', 'false');

  await mirror();
  await ui('easy-piece-remove-4').evaluate((button) => button.click());
  await expect(page.getByTestId('easy-piece-row-4')).toHaveCount(0);
  await expect(result).toBeFocused();
  await ui('easy-piece-remove-2').evaluate((button) => button.click());
  await expect(page.getByTestId('easy-piece-row-2')).toHaveCount(0);
  await expect(source).not.toBeFocused();
  await expect(ui('easy-piece-count')).toHaveText('10 of 12 pieces');
});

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

async function waitForCameraSettled(page) {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const cur = window.stageforgeProbe?.cameraPose(false);
          const tgt = window.stageforgeProbe?.cameraPose(true);
          if (!cur || !tgt) return 999;
          return Math.hypot(
            cur.position[0] - tgt.position[0],
            cur.position[1] - tgt.position[1],
            cur.position[2] - tgt.position[2],
          );
        }),
      { timeout: 10_000 },
    )
    .toBeLessThan(0.15);
}

async function projectWorldPts(page, list) {
  return page.evaluate((coords) => {
    const pose = window.stageforgeProbe.cameraPose(false);
    const rect = document.querySelector('canvas').getBoundingClientRect();
    const F = rect.height / (2 * Math.tan(((42 * Math.PI) / 180) / 2));
    const fx = pose.target[0] - pose.position[0];
    const fy = pose.target[1] - pose.position[1];
    const fz = pose.target[2] - pose.position[2];
    const fLen = Math.hypot(fx, fy, fz);
    const f = [fx / fLen, fy / fLen, fz / fLen];
    const rLen = Math.hypot(-f[2], f[0]);
    const r = [-f[2] / rLen, 0, f[0] / rLen];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const proj = ([x, y, z]) => {
      const vx = x - pose.position[0];
      const vy = y - pose.position[1];
      const vz = z - pose.position[2];
      const d = vx * f[0] + vy * f[1] + vz * f[2];
      return {
        x: rect.left + rect.width / 2 + ((vx * r[0] + vy * r[1] + vz * r[2]) / d) * F,
        y: rect.top + rect.height / 2 - ((vx * u[0] + vy * u[1] + vz * u[2]) / d) * F,
      };
    };
    const out = {};
    for (const [k, pt] of Object.entries(coords)) out[k] = proj(pt);
    return { out, pose, rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height } };
  }, list);
}

test('Sprint 147: drag piece from tray, move across stage, red overlap drop, no-fly keys, and K blackout', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-empty').click();
  await page.getByTestId('easy-view-front').click();
  await page.waitForTimeout(450);
  await waitForCameraSettled(page);
  await page.getByTestId('easy-mode-pieces').click();
  await page.getByTestId('easy-mirror').click();
  await expect(page.getByTestId('easy-snap')).toHaveAttribute('aria-pressed', 'true');

  // Use deterministic front camera pose so test projections match StageEngine exactly
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 12, 24], [0, 1.4, 0]));
  await page.waitForTimeout(150);
  const projFront = await projectWorldPts(page, {
    right: [9, 1.6, 0],
    left: [-9, 1.6, 0],
    dj: [0, 1.6, 0.6],
  });
  const pts = projFront.out;
  expect(pts.right).not.toBeNull();
  expect(pts.left).not.toBeNull();
  expect(pts.dj).not.toBeNull();

  // Drag Wing from tray to right side of main deck
  const addWing = page.getByTestId('easy-piece-add-w');
  const trayBox = await addWing.boundingBox();
  expect(trayBox).not.toBeNull();
  const rigBeforeTray = await page.evaluate(() => JSON.stringify(window.stageforgeProbe.rig()));

  // Drag Wing > 10 px inside the tray and release over the tray -> cancels without adding (Round 2 QA M2)
  await page.mouse.move(trayBox.x + trayBox.width / 2, trayBox.y + trayBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(trayBox.x + trayBox.width / 2 + 24, trayBox.y + trayBox.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId('easy-piece-count')).toHaveText('0 of 12 pieces');
  expect(await page.evaluate(() => JSON.stringify(window.stageforgeProbe.rig()))).toBe(rigBeforeTray);

  await page.mouse.move(trayBox.x + trayBox.width / 2, trayBox.y + trayBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(pts.right.x, pts.right.y, { steps: 12 });
  await expect(page.getByTestId('easy-piece-readout')).toBeVisible();
  await expect(page.getByTestId('easy-piece-preview')).toHaveAttribute('data-valid', 'true');
  // Mid-drag rig JSON must be unchanged
  const rigMidDrag = await page.evaluate(() => JSON.stringify(window.stageforgeProbe.rig()));
  expect(rigMidDrag).toBe(rigBeforeTray);
  await page.screenshot({ path: info.outputPath('s147-green-front.png') });
  await page.mouse.up();

  await expect
    .poll(() =>
      page.evaluate(() => {
        const w = (window.stageforgeProbe.rig().platforms ?? []).find((p) => p.id === 'easy-piece-1');
        return w ? w.x : 999;
      }),
    )
    .toBeGreaterThan(8.3);
  const xAfterTray = await page.evaluate(() => window.stageforgeProbe.rig().platforms.find((p) => p.id === 'easy-piece-1').x);
  expect(Math.abs(xAfterTray - 9)).toBeLessThanOrEqual(0.6);

  // Move the Wing onto the main deck -> red outline, leave the stage unchanged on release
  const handle = page.getByTestId('easy-piece-handle-1');
  await expect(handle).toBeVisible();
  const hBox = await handle.boundingBox();
  expect(hBox).not.toBeNull();
  await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(pts.dj.x, pts.dj.y, { steps: 12 });
  await expect(page.getByTestId('easy-piece-preview')).toHaveAttribute('data-valid', 'false');
  await expect(page.getByTestId('easy-piece-readout')).toHaveText('Clear the main stage');
  await page.screenshot({ path: info.outputPath('s147-red-front.png') });
  await page.mouse.up();
  await expect(page.getByTestId('easy-build-status')).toHaveText('Clear the main stage');
  expect(await page.evaluate(() => window.stageforgeProbe.rig().platforms.find((p) => p.id === 'easy-piece-1').x)).toBe(xAfterTray);

  // Scenery reaches the booth rule while a same-height Wing stops at the main deck.
  const starTray = await page.getByTestId('easy-piece-add-s').boundingBox();
  await page.mouse.move(starTray.x + starTray.width / 2, starTray.y + starTray.height / 2);
  await page.mouse.down();
  await page.mouse.move(pts.dj.x, pts.dj.y, { steps: 12 });
  await expect(page.getByTestId('easy-piece-readout')).toHaveText('Clear the booth');
  await page.mouse.up();
  await expect(page.getByTestId('easy-build-status')).toHaveText('Clear the booth');
  await expect(page.getByTestId('easy-piece-count')).toHaveText('1 of 12 pieces');

  // Releasing either source above the drag plane gives the same direction.
  for (const source of [handle, addWing]) {
    const box = await source.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(pts.left.x, pts.left.y, { steps: 6 });
    await expect(page.getByTestId('easy-piece-readout')).toBeVisible();
    await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 12, 24], [0, 12, 0]));
    await page.mouse.move(pts.dj.x, 1);
    await expect(page.getByTestId('easy-piece-readout')).toBeHidden();
    await page.mouse.up();
    await expect(page.getByTestId('easy-build-status')).toHaveText('Aim at the stage');
    await expect(page.getByTestId('easy-piece-count')).toHaveText('1 of 12 pieces');
    await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 12, 24], [0, 1.4, 0]));
  }

  // The handle is projected on the next render after restoring the camera.
  await handle.hover();
  await page.mouse.down();
  await page.mouse.move(pts.left.x, pts.left.y, { steps: 12 });
  await expect(page.getByTestId('easy-piece-preview')).toHaveAttribute('data-valid', 'true');
  const mood = page.getByTestId('easy-mood-1');
  await mood.dispatchEvent('click');
  await expect(mood).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('easy-piece-preview')).toHaveAttribute('data-valid', 'true');
  await page.mouse.up();
  await expect(mood).toHaveAttribute('aria-pressed', 'true');

  await expect
    .poll(() =>
      page.evaluate(() => {
        const w = (window.stageforgeProbe.rig().platforms ?? []).find((p) => p.id === 'easy-piece-1');
        return w ? w.x : 999;
      }),
    )
    .toBeLessThan(-8.3);

  // Undo during an active handle drag keeps the restored ID safe even on release over the tray.
  const movedHandle = await handle.boundingBox();
  await page.mouse.move(movedHandle.x + movedHandle.width / 2, movedHandle.y + movedHandle.height / 2);
  await page.mouse.down();
  await page.mouse.move(pts.right.x, pts.right.y, { steps: 12 });
  await expect(page.getByTestId('easy-piece-preview')).toHaveAttribute('data-valid', 'true');
  await page.getByTestId('easy-undo').dispatchEvent('click');
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().platforms.find((p) => p.id === 'easy-piece-1')?.x ?? -999))
    .toBe(xAfterTray);
  await expect(page.getByTestId('easy-piece-readout')).toBeHidden();
  await page.mouse.move(trayBox.x + trayBox.width / 2, trayBox.y + trayBox.height / 2);
  await page.mouse.up();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().platforms.find((p) => p.id === 'easy-piece-1')?.x ?? -999))
    .toBe(xAfterTray);

  // Angle view green outline screenshot
  await page.getByTestId('easy-view-angle').click();
  await page.waitForTimeout(450);
  await waitForCameraSettled(page);
  await page.waitForTimeout(200);
  const hAngle = await handle.boundingBox();
  const angleDest = await page.evaluate(() => {
    const pose = window.stageforgeProbe.cameraPose(false);
    const rect = document.querySelector('canvas').getBoundingClientRect();
    const F = rect.height / (2 * Math.tan(((42 * Math.PI) / 180) / 2));
    const fx = pose.target[0] - pose.position[0];
    const fy = pose.target[1] - pose.position[1];
    const fz = pose.target[2] - pose.position[2];
    const fLen = Math.hypot(fx, fy, fz);
    const f = [fx / fLen, fy / fLen, fz / fLen];
    const rLen = Math.hypot(-f[2], f[0]);
    const r = [-f[2] / rLen, 0, f[0] / rLen];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const vx = 9 - pose.position[0];
    const vy = 1.6 - pose.position[1];
    const vz = 2 - pose.position[2];
    const d = vx * f[0] + vy * f[1] + vz * f[2];
    return {
      x: rect.left + rect.width / 2 + ((vx * r[0] + vy * r[1] + vz * r[2]) / d) * F,
      y: rect.top + rect.height / 2 - ((vx * u[0] + vy * u[1] + vz * u[2]) / d) * F,
    };
  });
  await page.mouse.move(hAngle.x + hAngle.width / 2, hAngle.y + hAngle.height / 2);
  await page.mouse.down();
  await page.mouse.move(angleDest.x, angleDest.y, { steps: 10 });
  await expect(page.getByTestId('easy-piece-preview')).toHaveAttribute('data-valid', 'true');
  await page.screenshot({ path: info.outputPath('s147-green-angle.png') });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.getByTestId('easy-piece-readout')).toBeHidden();
  await expect(page.getByTestId('easy-build-status')).toBeEmpty();

  // Holding W/A/S/D with handle focused does not move camera; K blacks out
  await handle.focus();
  const camBefore = await page.evaluate(() => window.stageforgeProbe.cameraPose(false));
  for (const k of ['w', 'a', 's', 'd']) {
    await page.keyboard.down(k);
    await page.waitForTimeout(80);
    await page.keyboard.up(k);
  }
  const camAfter = await page.evaluate(() => window.stageforgeProbe.cameraPose(false));
  expect(Math.hypot(camAfter.position[0] - camBefore.position[0], camAfter.position[2] - camBefore.position[2])).toBeLessThan(0.05);

  await page.keyboard.press('k');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary()?.blackout)).toBe(true);

  // Cancel a tray drag through Undo, release over its own button, then click it deliberately.
  await page.getByTestId('easy-view-front').click();
  await waitForCameraSettled(page);
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 12, 24], [0, 1.4, 0]));
  const addX = trayBox.x + trayBox.width / 2;
  const addY = trayBox.y + trayBox.height / 2;
  await page.mouse.move(addX, addY);
  await page.mouse.down();
  await page.mouse.move(pts.left.x, pts.left.y, { steps: 6 });
  await expect(page.getByTestId('easy-piece-preview')).toHaveAttribute('data-valid', 'true');
  await page.getByTestId('easy-undo').dispatchEvent('click');
  await expect(page.getByTestId('easy-piece-readout')).toBeHidden();
  await page.mouse.move(addX, addY);
  await page.mouse.up();
  await expect(page.getByTestId('easy-piece-count')).toHaveText('0 of 12 pieces');
  await addWing.click();
  await expect(page.getByTestId('easy-piece-count')).toHaveText('1 of 12 pieces');
});

async function setRangeValue(locator, value) {
  await locator.evaluate((el, v) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

test('Sprint 148: bar actions, edge resize, keyboard delete + 5 undos, K blackout, and loss-safe sliders/confirm', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-empty').click();
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 12, 24], [0, 1.4, 0]));
  await page.waitForTimeout(150);

  await page.getByTestId('easy-mode-pieces').click();
  await page.getByTestId('easy-mirror').click(); // Mirror off

  // 1. Add Wing -> raise twice -> turn -> pull right edge -> Delete key -> 5 Undos restore original
  await page.getByTestId('easy-piece-add-w').click();
  await expect(page.getByTestId('easy-piece-bar')).toBeVisible();
  const wing0 = await page.evaluate(() => window.stageforgeProbe.rig().platforms.find((p) => p.id === 'easy-piece-1'));
  expect(wing0).toBeTruthy();

  await page.getByTestId('easy-piece-higher').click();
  await page.getByTestId('easy-piece-higher').click();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().platforms.find((p) => p.id === 'easy-piece-1')?.height))
    .toBeCloseTo(wing0.height + 0.4, 2);

  await page.getByTestId('easy-piece-turn').click();
  await expect
    .poll(() => page.evaluate(() => {
      const w = window.stageforgeProbe.rig().platforms.find((p) => p.id === 'easy-piece-1');
      return w ? `${w.width}x${w.depth}` : '';
    }))
    .toBe('2x4');

  // Pull right edge outward (+0.5m)
  const rightEdge = page.getByTestId('easy-piece-edge-right');
  await expect(rightEdge).toBeVisible();
  const reBox = await rightEdge.boundingBox();
  expect(reBox).not.toBeNull();
  await page.mouse.move(reBox.x + reBox.width / 2, reBox.y + reBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(reBox.x + reBox.width / 2 + 40, reBox.y + reBox.height / 2, { steps: 6 });
  await expect(page.getByTestId('easy-piece-readout')).toBeVisible();
  await page.mouse.up();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().platforms.find((p) => p.id === 'easy-piece-1')?.width))
    .toBeGreaterThan(2);

  // A valid resize loses its candidate when the ray leaves the plane before release.
  const widthAfterResize = await page.evaluate(() => window.stageforgeProbe.rig().platforms.find((p) => p.id === 'easy-piece-1').width);
  const resizedEdge = await rightEdge.boundingBox();
  const edgeX = resizedEdge.x + resizedEdge.width / 2;
  const edgeY = resizedEdge.y + resizedEdge.height / 2;
  const pointer = { pointerId: 198, pointerType: 'mouse', button: 0, bubbles: true };
  await rightEdge.dispatchEvent('pointerdown', { ...pointer, clientX: edgeX, clientY: edgeY });
  const dispatchEdge = (type, clientX, clientY) => page.evaluate(
    ({ type, init }) => window.dispatchEvent(new PointerEvent(type, init)),
    { type, init: { ...pointer, clientX, clientY } },
  );
  await dispatchEdge('pointermove', edgeX - 24, edgeY);
  await expect(page.getByTestId('easy-piece-preview')).toHaveAttribute('data-valid', 'true');
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 12, 24], [0, 12, 0]));
  await dispatchEdge('pointermove', edgeX, 1);
  await expect(page.getByTestId('easy-piece-readout')).toBeHidden();
  await dispatchEdge('pointerup', edgeX, 1);
  await expect(page.getByTestId('easy-build-status')).toHaveText('Aim at the stage');
  expect(await page.evaluate(() => window.stageforgeProbe.rig().platforms.find((p) => p.id === 'easy-piece-1').width)).toBe(widthAfterResize);
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 12, 24], [0, 1.4, 0]));

  // Undo invalidates a stationary edge gesture before its valid final pointer coordinates arrive.
  await rightEdge.dispatchEvent('pointerdown', { ...pointer, clientX: edgeX, clientY: edgeY });
  await dispatchEdge('pointermove', edgeX - 24, edgeY);
  await expect(page.getByTestId('easy-piece-preview')).toHaveAttribute('data-valid', 'true');
  await page.getByTestId('easy-undo').dispatchEvent('click');
  await expect(page.getByTestId('easy-piece-readout')).toBeHidden();
  await dispatchEdge('pointerup', edgeX - 24, edgeY);
  await expect(page.getByTestId('easy-build-status')).toBeEmpty();
  const getWidth = () => page.evaluate(() => window.stageforgeProbe.rig().platforms.find((p) => p.id === 'easy-piece-1').width);
  expect(await getWidth()).toBe(2);
  await page.getByTestId('easy-redo').click();
  await expect.poll(getWidth).toBe(widthAfterResize);

  // K with handle focused still blacks out
  const handle = page.getByTestId('easy-piece-handle-1');
  await handle.focus();
  await page.keyboard.press('k');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary()?.blackout)).toBe(true);
  await page.keyboard.press('k');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary()?.blackout)).toBe(false);

  // Keyboard Delete removes Wing
  await handle.focus();
  await page.keyboard.press('Delete');
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().platforms.some((p) => p.id === 'easy-piece-1')))
    .toBe(false);

  // 5 Undos bring back the Wing as it was originally added
  for (let i = 0; i < 5; i++) {
    await page.getByTestId('easy-undo').click();
  }
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().platforms.find((p) => p.id === 'easy-piece-1')))
    .toMatchObject({ width: wing0.width, depth: wing0.depth, height: wing0.height });

  // 2. Width slider pull 14 -> 10 -> 14: nothing lost; release at 10 + No restores 14; release at 10 + Yes removes Wing & 1 Undo restores
  const widthSlider = page.getByTestId('easy-width');
  await widthSlider.dispatchEvent('pointerdown');
  await setRangeValue(widthSlider, 10);
  await setRangeValue(widthSlider, 14);
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })));
  await expect(page.getByTestId('easy-pieces-confirm')).toBeHidden();
  expect(await page.evaluate(() => window.stageforgeProbe.rig().platforms.some((p) => p.id === 'easy-piece-1'))).toBe(true);

  await widthSlider.dispatchEvent('pointerdown');
  await setRangeValue(widthSlider, 10);
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })));
  await expect(page.getByTestId('easy-pieces-confirm')).toBeVisible();
  await page.getByTestId('easy-pieces-no').click();
  await expect(widthSlider).toHaveValue('14');
  expect(await page.evaluate(() => window.stageforgeProbe.rig().platforms.some((p) => p.id === 'easy-piece-1'))).toBe(true);

  await widthSlider.dispatchEvent('pointerdown');
  await setRangeValue(widthSlider, 10);
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })));
  await expect(page.getByTestId('easy-pieces-confirm')).toBeVisible();
  await page.getByTestId('easy-pieces-yes').click();
  await expect(widthSlider).toHaveValue('10');
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().platforms.some((p) => p.id === 'easy-piece-1')))
    .toBe(false);
  await page.getByTestId('easy-undo').click();
  await expect(widthSlider).toHaveValue('14');
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().platforms.some((p) => p.id === 'easy-piece-1')))
    .toBe(true);

  // 3. Room Arena -> Club with two outer wings asks with count 2 and Yes switches room
  await page.getByTestId('easy-piece-add-w').click(); // second wing on left
  await expect(page.getByTestId('easy-piece-count')).toHaveText('2 of 12 pieces');
  await page.getByTestId('easy-room-club').click();
  await expect(page.getByTestId('easy-pieces-confirm')).toContainText('This removes 2 pieces.');
  await page.getByTestId('easy-pieces-yes').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().venue)).toBe('club');
  // Confirm box clears on Undo so a stale recipe can never overwrite newer edits (Round 2 QA M3)
  await page.getByTestId('easy-undo').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().venue)).toBe('arena');
  await expect(page.getByTestId('easy-piece-count')).toHaveText('2 of 12 pieces');
  await page.getByTestId('easy-room-club').click();
  await expect(page.getByTestId('easy-pieces-confirm')).toBeVisible();
  await page.getByTestId('easy-undo').click();
  await expect(page.getByTestId('easy-pieces-confirm')).toBeHidden();
});

test('Sprint 148: height slider pull down and back keeps Star at 100% with zero undo steps', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-empty').click();
  await page.getByTestId('easy-mode-pieces').click();
  await page.getByTestId('easy-mirror').click();
  await page.getByTestId('easy-piece-add-s').click();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.rig().props?.[0]?.scale))
    .toBe(1);

  const heightSlider = page.getByTestId('easy-height');
  await heightSlider.dispatchEvent('pointerdown');
  await setRangeValue(heightSlider, 5);
  await setRangeValue(heightSlider, 8);
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })));
  expect(await page.evaluate(() => window.stageforgeProbe.rig().props?.[0]?.scale)).toBe(1);
  // Undo steps: only the 1 step that added the Star (undoing removes the Star cleanly)
  await page.getByTestId('easy-undo').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().props?.length ?? 0)).toBe(0);
});

test('Sprint 157: Side screens switch on Arena/Festival, hidden on Club, survives share link, 1 Undo step, and screenshot check', async ({ browser, page }, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();
  await expect(page.getByTestId('easy-sides')).toHaveCount(0);

  await page.getByTestId('easy-room-arena').click();
  const sidesBtn = page.getByTestId('easy-sides');
  await expect(sidesBtn).toBeVisible();
  await expect(sidesBtn).toHaveAttribute('aria-pressed', 'false');

  await sidesBtn.click();
  await expect(sidesBtn).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe?.rig()?.ledWall?.sideWings))).toBe(true);

  // Add a Wing at each side and capture front view
  await page.getByTestId('easy-mode-pieces').click();
  await page.getByTestId('easy-mirror').click();
  await page.getByTestId('easy-piece-add-w').click();
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 6, 26], [0, 3.2, 0]));
  await page.waitForTimeout(200);
  await page.screenshot({ path: info.outputPath('s157-arena-sides.png') });

  // Turn off -> 1 Undo turns back on
  await page.getByTestId('easy-mode-lights').click();
  await sidesBtn.click();
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe.rig().ledWall?.sideWings))).toBe(false);
  await page.getByTestId('easy-undo').click();
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe?.rig()?.ledWall?.sideWings))).toBe(true);

  // Survives ?build= share link (v2)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => { throw new Error('denied'); } },
    });
  });
  await page.getByTestId('easy-share').click();
  await page.getByTestId('easy-share-stage').click();
  const shareUrl = await page.getByTestId('easy-share-url').inputValue();
  const buildParam = new URL(shareUrl).searchParams.get('build');
  expect(buildParam).toBeTruthy();

  // Verify the share link carries sideWings into a completely fresh browser context
  const freshCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const freshPage = await freshCtx.newPage();
    await freshPage.goto(`/?build=${buildParam}&probe&no-sw&ui=focused`);
    await expect.poll(() => freshPage.evaluate(() => Boolean(window.stageforgeProbe?.rig()?.ledWall?.sideWings))).toBe(true);
  } finally {
    await freshCtx.close();
  }

  // Switching Arena -> Club turns off sides without error (confirm piece removal if prompted)
  await page.getByTestId('easy-room-club').click();
  const confirmYes = page.getByTestId('easy-pieces-confirm-yes');
  if (await confirmYes.isVisible().catch(() => false)) {
    await confirmYes.click();
  }
  await expect(page.getByTestId('easy-sides')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe.rig().ledWall?.sideWings))).toBe(false);
});

test('Sprint 159: Look closer frames a far-left Wing while playing, allows dragging from close view, and Front restores whole stage', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-empty').click();
  await page.getByTestId('easy-room-arena').click();
  await page.getByTestId('easy-mode-pieces').click();
  await expect(page.getByTestId('easy-mirror')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('easy-piece-add-w').click();

  await expect
    .poll(() =>
      page.evaluate(() =>
        (window.stageforgeProbe.rig().platforms ?? []).filter((p) => p.id.startsWith('easy-piece-')).length,
      ),
    )
    .toBe(2);

  const startPose = await page.evaluate(() => window.stageforgeProbe.cameraPose(false));
  const leftWing = await page.evaluate(() => {
    const plat = (window.stageforgeProbe.rig().platforms ?? []).find(
      (p) => p.id.startsWith('easy-piece-') && p.x < 0,
    );
    return plat ? { id: plat.id.replace('easy-piece-', ''), x: plat.x, z: plat.z, y: plat.height } : null;
  });
  expect(leftWing).not.toBeNull();
  expect(leftWing.x).toBeLessThanOrEqual(-8.5);

  const handle = page.getByTestId(`easy-piece-handle-${leftWing.id}`);
  await handle.click();

  // Start playback via top-bar Play demo button so auto-camera is active
  await page.getByRole('button', { name: 'Play demo', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.renderedPlaybackTime()), { timeout: 30_000 })
    .toBeGreaterThan(0.05);

  const zoomBtn = page.getByTestId('easy-piece-zoom');
  await expect(zoomBtn).toBeVisible();
  await zoomBtn.click();

  await expect
    .poll(async () => {
      return page.evaluate((target) => {
        const pose = window.stageforgeProbe.cameraPose(false);
        return Math.hypot(pose.target[0] - target.x, pose.target[1] - target.y, pose.target[2] - target.z);
      }, leftWing);
    })
    .toBeLessThanOrEqual(0.1);

  // Hold framing across 15 frames even while playing
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        let n = 15;
        const step = () => (n-- > 0 ? requestAnimationFrame(step) : resolve());
        step();
      }),
  );
  const heldDist = await page.evaluate((target) => {
    const pose = window.stageforgeProbe.cameraPose(false);
    return Math.hypot(pose.target[0] - target.x, pose.target[1] - target.y, pose.target[2] - target.z);
  }, leftWing);
  expect(heldDist).toBeLessThanOrEqual(0.1);

  // Handle stays visible inside viewport
  const hBox = await handle.boundingBox();
  expect(hBox).not.toBeNull();
  expect(hBox.x).toBeGreaterThanOrEqual(0);
  expect(hBox.x + hBox.width).toBeLessThanOrEqual(1280);
  expect(hBox.y).toBeGreaterThanOrEqual(0);
  expect(hBox.y + hBox.height).toBeLessThanOrEqual(800);

  // Dragging from the close view along the valid Z corridor moves the piece cleanly
  const dest = await page.evaluate((pt) => {
    const pose = window.stageforgeProbe.cameraPose(false);
    const rect = document.querySelector('canvas').getBoundingClientRect();
    const F = rect.height / (2 * Math.tan(((42 * Math.PI) / 180) / 2));
    const fx = pose.target[0] - pose.position[0];
    const fy = pose.target[1] - pose.position[1];
    const fz = pose.target[2] - pose.position[2];
    const fLen = Math.hypot(fx, fy, fz);
    const f = [fx / fLen, fy / fLen, fz / fLen];
    const rLen = Math.hypot(-f[2], f[0]);
    const r = [-f[2] / rLen, 0, f[0] / rLen];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const vx = pt.x - pose.position[0];
    const vy = pt.y - pose.position[1];
    const vz = pt.z - 1.5 - pose.position[2];
    const d = vx * f[0] + vy * f[1] + vz * f[2];
    return {
      x: rect.left + rect.width / 2 + ((vx * r[0] + vy * r[1] + vz * r[2]) / d) * F,
      y: rect.top + rect.height / 2 - ((vx * u[0] + vy * u[1] + vz * u[2]) / d) * F,
    };
  }, leftWing);
  await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(dest.x, dest.y, { steps: 10 });
  await expect(page.getByTestId('easy-piece-preview')).toHaveAttribute('data-valid', 'true');
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate((prev) => {
        const p = (window.stageforgeProbe.rig().platforms ?? []).find((x) => x.id === `easy-piece-${prev.id}`);
        return p ? Math.hypot(p.x - prev.x, p.z - prev.z) : 0;
      }, leftWing),
    )
    .toBeGreaterThan(0.2);

  // Front restores whole-stage framing
  await page.getByTestId('easy-view-front').click();
  await page.waitForTimeout(450);
  await waitForCameraSettled(page);
  const frontPose = await page.evaluate(() => window.stageforgeProbe.cameraPose(false));
  expect(Math.abs(frontPose.target[0])).toBeLessThan(Math.abs(leftWing.x) / 2);
  expect(Math.hypot(frontPose.position[0] - frontPose.target[0], frontPose.position[2] - frontPose.target[2])).toBeGreaterThan(
    Math.min(10, Math.hypot(startPose.position[0] - startPose.target[0], startPose.position[2] - startPose.target[2]) * 0.6),
  );
});
