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

test('Sprint 147: drag piece from tray, move across stage, red DJ booth drop, no-fly keys, and K blackout', async ({ page }, info) => {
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
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 7.5, 24], [0, 1.8, 0]));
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

  // Move handle onto DJ booth -> red outline, leave stage unchanged on release
  const handle = page.getByTestId('easy-piece-handle-1');
  await expect(handle).toBeVisible();
  const hBox = await handle.boundingBox();
  expect(hBox).not.toBeNull();
  await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(pts.dj.x, pts.dj.y, { steps: 12 });
  await expect(page.getByTestId('easy-piece-preview')).toHaveAttribute('data-valid', 'false');
  await page.screenshot({ path: info.outputPath('s147-red-front.png') });
  await page.mouse.up();
  await expect(page.getByTestId('easy-build-status')).toContainText("It doesn't fit there.");
  expect(await page.evaluate(() => window.stageforgeProbe.rig().platforms.find((p) => p.id === 'easy-piece-1').x)).toBe(xAfterTray);

  // Drag handle from right side to left side
  const hBox2 = await handle.boundingBox();
  await page.mouse.move(hBox2.x + hBox2.width / 2, hBox2.y + hBox2.height / 2);
  await page.mouse.down();
  await page.mouse.move(pts.left.x, pts.left.y, { steps: 12 });
  await expect(page.getByTestId('easy-piece-preview')).toHaveAttribute('data-valid', 'true');
  await page.mouse.up();

  await expect
    .poll(() =>
      page.evaluate(() => {
        const w = (window.stageforgeProbe.rig().platforms ?? []).find((p) => p.id === 'easy-piece-1');
        return w ? w.x : 999;
      }),
    )
    .toBeLessThan(-8.3);

  // One Undo goes back one step (to right side)
  await page.getByTestId('easy-undo').click();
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
});
