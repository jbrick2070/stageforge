import { expect, test } from '@playwright/test';

const paired = [
  [1, 'c', 0, 900, 100, 600, 0],
  [2, 'w', 250, 1100, 400, 200, 0],
  [4, 'w', -250, 1100, 400, 200, 0],
  [3, 'm', 100, 1100, 50, 0, 0],
  [5, 'm', -100, 1100, 50, 0, 0],
];
const moved = paired.map(piece => piece[0] === 4 || piece[0] === 5
  ? [piece[0], piece[1], piece[2] - 100, ...piece.slice(3)] : piece);

function testId(page, id) {
  return page.getByTestId(id).filter({ visible: true }).first();
}

async function enterBuild(page, pieces, crowd = 0, phone = false, room = 'festival') {
  const recipe = { v: 2, room, truss: 'straight', stage: 'plain', heightM: room === 'club' ? 4 : 8, widthM: room === 'club' ? 8 : 26,
    rows: ['.........'], floor: '.........', crowd, mood: 4, haze: 0.1, name: '', pieces };
  const token = Buffer.from(JSON.stringify(recipe)).toString('base64url');
  await page.goto(`/?probe&no-sw&ui=focused&build=${token}`);
  await testId(page, 'cinema-build').click();
  if (phone) await testId(page, 'easy-tab-stage').tap();
  await expect(testId(page, 'easy-view-audience')).toBeEnabled();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig().platforms?.length)).toBeGreaterThan(0);
}

async function settledPose(page, frames = 15) {
  return page.evaluate(async count => {
    for (let i = 0; i < count; i++) await new Promise(requestAnimationFrame);
    return window.stageforgeProbe.cameraPose();
  }, frames);
}

function expectEye(pose, [x, y, z]) {
  expect(pose.position[0]).toBeCloseTo(x, 3);
  expect(pose.position[1]).toBeCloseTo(y, 3);
  expect(pose.position[2]).toBeCloseTo(z, 3);
}

async function orbitStage(page) {
  const box = await page.locator('canvas').first().boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.64, box.y + box.height * 0.43, { steps: 3 });
  await page.mouse.up();
}

test('Audience follows the Wing and Marquee move and Undo without owning the saved camera', async ({ page }) => {
  await enterBuild(page, paired);
  const ui = id => testId(page, id);
  await ui('easy-view-front').click();
  await ui('easy-mode-pieces').click();
  await ui('easy-piece-row-4').click();
  const before = await page.evaluate(() => ({ rig: window.stageforgeProbe.rig(), camera: window.stageforgeProbe.camera() }));
  const historyBefore = await Promise.all([ui('easy-undo').isEnabled(), ui('easy-redo').isEnabled()]);
  await ui('easy-view-audience').click();
  await expect(ui('easy-audience-hint')).toContainText('front of house');
  const foh = await settledPose(page, 60);
  expectEye(foh, [0, 1.6, 41]);
  expect(await page.evaluate(() => ({ rig: window.stageforgeProbe.rig(), camera: window.stageforgeProbe.camera() }))).toEqual(before);
  await expect(ui('easy-piece-row-4')).toHaveAttribute('aria-pressed', 'true');
  expect(await Promise.all([ui('easy-undo').isEnabled(), ui('easy-redo').isEnabled()])).toEqual(historyBefore);

  await page.setViewportSize({ width: 1160, height: 750 });
  expect(await settledPose(page)).toEqual(foh);
  const handle = ui('easy-piece-handle-4');
  await handle.press('ArrowLeft');
  await handle.press('ArrowLeft');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().props.find(prop => prop.x === -2)?.x)).toBe(-2);
  await expect(ui('easy-audience-hint')).toHaveCount(0);
  expect(await settledPose(page)).toEqual(foh);

  await ui('easy-view-audience').click();
  await expect(ui('easy-audience-hint')).toHaveText('Audience floor.');
  expectEye(await settledPose(page), [-2.2, 1.6, 26]);
  await ui('easy-undo').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().props.find(prop => prop.x < 0)?.x)).toBe(-1.5);
  await ui('easy-undo').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig())).toEqual(before.rig);
  await ui('easy-view-audience').click();
  expectEye(await settledPose(page), [0, 1.6, 41]);
  await ui('easy-view-front').click();
  await expect(ui('easy-audience-hint')).toHaveCount(0);
  await expect.poll(async () => (await settledPose(page, 1)).position[1]).toBeGreaterThan(3);
});

for (const [yaw, message, eye] of [
  [0, 'Stage front.', [0, 1.6, 9.705]],
  [90, 'Audience floor.', [-2.2, 1.6, 21.36]],
]) {
  test(`Audience selects ${message.toLowerCase().slice(0, -1)} for the ${yaw}° Arch`, async ({ page }) => {
    await enterBuild(page, [[1, 'a', 0, 400, 45, yaw, 0]]);
    await testId(page, 'easy-view-audience').click();
    await expect(testId(page, 'easy-audience-hint')).toHaveText(message);
    expectEye(await settledPose(page), eye);
  });
}

test('Audience cancels live orbit damping, and the next orbit dismisses its hint', async ({ page }) => {
  await enterBuild(page, []);
  const ui = id => testId(page, id);
  await ui('easy-view-front').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().cameraLerpActive)).toBe(false);
  await orbitStage(page);
  const [released, drifting] = await page.evaluate(async () => {
    const pose = window.stageforgeProbe.cameraPose;
    const before = pose();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return [before, pose()];
  });
  expect(Math.hypot(...released.position.map((axis, i) => axis - drifting.position[i]))).toBeGreaterThan(0.001);

  await ui('easy-view-audience').click();
  await expect(ui('easy-audience-hint')).toHaveText('Stage front.');
  const audience = await settledPose(page, 1);
  expectEye(audience, [0, 1.6, 9.705]);
  expect(await settledPose(page, 60)).toEqual(audience);

  await orbitStage(page);
  await expect(ui('easy-audience-hint')).toHaveCount(0);
  expect(await settledPose(page, 1)).not.toEqual(audience);
});

test('Audience rejects a drag through the Festival deck while Front allows the same drop', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enterBuild(page, []);
  const ui = id => testId(page, id);
  await ui('easy-view-audience').click();
  await ui('easy-mode-pieces').click();
  const audience = await settledPose(page);
  expectEye(audience, [0, 1.6, 9.705]);
  const before = await page.evaluate(() => window.stageforgeProbe.rig());
  const history = await Promise.all([ui('easy-undo').isEnabled(), ui('easy-redo').isEnabled()]);
  const star = ui('easy-piece-add-s');
  const dragStar = async (target = [1, 2.2, 2]) => {
    await star.scrollIntoViewIfNeeded();
    const source = await star.boundingBox();
    const destination = await page.evaluate(point =>
      window.stageforgeProbe.getOfflineSessionHost().projectPreviewSpotlightPoint(...point), target);
    expect(source).not.toBeNull();
    expect(destination).not.toBeNull();
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(destination.x, destination.y, { steps: 10 });
    await page.mouse.up();
  };

  await dragStar();
  await expect(ui('easy-build-status')).toHaveText('Choose Front or Top to drag pieces.');
  expect(await page.evaluate(() => window.stageforgeProbe.rig())).toEqual(before);
  expect(await settledPose(page)).toEqual(audience);
  expect(await Promise.all([ui('easy-undo').isEnabled(), ui('easy-redo').isEnabled()])).toEqual(history);

  await ui('easy-view-front').click();
  await expect(ui('easy-build-status')).toHaveText('');
  await ui('easy-view-audience').click();
  await expect(ui('easy-audience-hint')).toHaveText('Stage front.');
  await star.click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().props?.some(prop => prop.kind === 'star'))).toBe(true);
  await ui('easy-undo').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig())).toEqual(before);

  await ui('easy-view-front').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().cameraLerpActive)).toBe(false);
  const front = await settledPose(page, 1);
  await dragStar([1, front.position[1], 0]);
  await expect(ui('easy-build-status')).toHaveText('Aim at the stage or try Top.');
  expect(await page.evaluate(() => window.stageforgeProbe.rig())).toEqual(before);
  await orbitStage(page);
  await expect(ui('easy-build-status')).toHaveText('');
  await ui('easy-view-front').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().cameraLerpActive)).toBe(false);
  await dragStar();
  await expect(ui('easy-build-status')).toHaveText('Added. Drag it on the stage to move it.');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().props.find(prop => prop.kind === 'star')))
    .toMatchObject({ kind: 'star', x: 1, z: 2 });
  await ui('easy-view-angle').click();
  await expect(ui('easy-build-status')).toHaveText('Added. Drag it on the stage to move it.');
});

test('changing venues after Audience reapplies the selected Front preset', async ({ page }) => {
  await enterBuild(page, [], 0, false, 'club');
  const ui = id => testId(page, id);
  await ui('easy-view-front').click();
  await ui('easy-view-audience').click();
  await expect(ui('easy-audience-hint')).toHaveText('Stage front.');
  expect((await settledPose(page)).position[1]).toBeCloseTo(1.6, 3);
  await ui('easy-room-warehouse').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().venue)).toBe('warehouse');
  await expect(ui('easy-audience-hint')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().activeView)).toBe('foh');
  await expect.poll(() => page.evaluate(() => {
    const { cameraPose } = window.stageforgeProbe;
    const actual = cameraPose(), requested = cameraPose(true);
    return Math.max(...['position', 'target'].map(key =>
      Math.hypot(...actual[key].map((axis, i) => axis - requested[key][i]))));
  })).toBeLessThan(0.12);
  expect((await settledPose(page, 1)).position[1]).toBeGreaterThan(3);
});

test('Audience keeps the camera and explains when every standing spot is occupied', async ({ page }) => {
  await enterBuild(page, []);
  const ui = id => testId(page, id);
  await ui('easy-view-angle').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().cameraLerpActive)).toBe(false);
  const angle = await settledPose(page);
  const before = await page.evaluate(() => ({ requested: window.stageforgeProbe.cameraPose(true), camera: window.stageforgeProbe.camera() }));
  await page.evaluate(() => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    const read = engine.getAudienceViewContext;
    engine.getAudienceViewContext = function readBlockedAudience(rig) {
      const context = read.call(this, rig);
      if (!context) return context;
      return { ...context, obstacles: [...context.obstacles, { x: 0, y: 0, z: 26, radius: 100, height: 4 }] };
    };
  });
  await ui('easy-view-audience').click();
  await expect(ui('easy-audience-hint')).toHaveText('No usable audience spot is available for this layout.');
  const after = await settledPose(page);
  expect(after).toEqual(angle);
  expect(await page.evaluate(() => ({ requested: window.stageforgeProbe.cameraPose(true), camera: window.stageforgeProbe.camera() }))).toEqual(before);

  await ui('easy-view-front').click();
  const front = await page.evaluate(() => window.stageforgeProbe.cameraPose(true));
  await ui('easy-view-audience').click();
  await settledPose(page, 10);
  await expect(ui('easy-audience-hint')).toHaveText('No usable audience spot is available for this layout.');
  expect(await page.evaluate(() => window.stageforgeProbe.cameraPose(true))).toEqual(front);
});

for (const unavailable of [false, true]) {
  test(`the keyboard FOH shortcut returns focus to Audience${unavailable ? ' when its spot becomes unavailable' : ''}`, async ({ page }) => {
    await enterBuild(page, moved, 0.9);
    const ui = id => testId(page, id);
    const status = page.locator('.easy-audience-hint [role="status"]');
    await expect(status).toHaveText('');
    const initialStatus = await status.elementHandle();
    await expect(ui('easy-audience-hint')).toHaveCount(0);

    await ui('easy-view-audience').click();
    const floor = await settledPose(page);
    expectEye(floor, [-2.2, 1.6, 26]);
    expect(await status.evaluate((element, initial) => element === initial, initialStatus)).toBe(true);

    if (unavailable) {
      await page.evaluate(() => {
        const engine = window.stageforgeProbe.getOfflineSessionHost();
        const read = engine.getAudienceViewContext;
        engine.getAudienceViewContext = function readOccupiedRear(rig) {
          const context = read.call(this, rig);
          if (!context) return context;
          return { ...context, obstacles: [...context.obstacles, { x: 0, y: 0, z: 41, radius: 10, height: 4 }] };
        };
      });
    }

    await ui('easy-audience-foh').focus();
    await expect(ui('easy-audience-foh')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(ui('easy-audience-foh')).toHaveCount(0);
    await expect(ui('easy-view-audience')).toBeFocused();
    if (unavailable) {
      await expect(ui('easy-audience-hint')).toContainText('That front-of-house spot changed.');
      expect(await settledPose(page)).toEqual(floor);
    } else {
      await expect(ui('easy-audience-hint')).toHaveText('Front of house.');
      expectEye(await settledPose(page), [0, 1.6, 41]);
    }
  });
}

async function visibleTarget(locator) {
  return locator.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    let top = Math.max(0, bounds.top);
    let bottom = Math.min(window.visualViewport.height, bounds.bottom);
    for (let pane = element.parentElement; pane; pane = pane.parentElement) {
      if (getComputedStyle(pane).overflowY === 'visible') continue;
      const clip = pane.getBoundingClientRect();
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
    }
    const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
    return { x, y, height: bounds.height, visibleHeight: bottom - top,
      hit: element.contains(document.elementFromPoint(x, y)), bodyScroll: window.scrollY };
  });
}

for (const [width, height] of [[320, 568], [568, 320]]) {
  test.describe(`Audience on a ${width} × ${height} phone`, () => {
    test.use({ viewport: { width, height }, isMobile: true, hasTouch: true });
    test('keeps the crowded Floor hint and exact FOH action usable inside the sheet', async ({ page }) => {
      await enterBuild(page, moved, 0.9, true);
      const ui = id => testId(page, id);
      await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().getWebXrViewpointContext().obstacles.length)).toBe(612);
      await ui('easy-view-audience').tap();
      await expect(ui('easy-audience-hint')).toHaveText('Audience floor. People may block the view.');
      expectEye(await settledPose(page), [-2.2, 1.6, 26]);
      const hint = await visibleTarget(ui('easy-audience-hint'));
      const shortcut = await visibleTarget(ui('easy-audience-foh'));
      expect(hint.visibleHeight).toBeCloseTo(hint.height, 0);
      expect(shortcut.visibleHeight).toBeCloseTo(shortcut.height, 0);
      expect(shortcut.height).toBeGreaterThanOrEqual(39.5);
      expect(shortcut.hit).toBe(true);
      expect(shortcut.bodyScroll).toBe(0);
      await page.touchscreen.tap(shortcut.x, shortcut.y);
      await expect(ui('easy-audience-hint')).toHaveText('Front of house.');
      const secondHint = await visibleTarget(ui('easy-audience-hint'));
      expect(secondHint.visibleHeight).toBeCloseTo(secondHint.height, 0);
      expect(secondHint.bodyScroll).toBe(0);
      expectEye(await settledPose(page), [0, 1.6, 41]);
    });
  });
}
