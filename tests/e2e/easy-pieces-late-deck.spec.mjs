import { expect, test } from '@playwright/test';

const club = {
  v: 1, room: 'club', truss: 'straight', stage: 'plain', heightM: 4, widthM: 8,
  rows: ['w.b.w.b.w'], floor: 'k...h...k', crowd: 0.7, mood: 2, haze: 0.45, name: '',
};

function expectSameSeat(actual, expected) {
  for (const [label, length, values, reference] of [
    ['position', 3, actual.pose.position, expected.pose.position],
    ['target', 3, actual.pose.target, expected.pose.target],
    ['view matrix', 16, actual.view, expected.view],
    ['projection matrix', 16, actual.projection, expected.projection],
  ]) {
    expect(values, label).toHaveLength(length);
    expect(reference, label).toHaveLength(length);
    for (let i = 0; i < length; i++) {
      expect(Math.abs(values[i] - reference[i]), `${label} component ${i}`).toBeLessThanOrEqual(1e-9);
    }
  }
}

test('Sprint 203: Club Pieces and Audience work before lazy deck detail arrives', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  let release;
  let detailRequested = false;
  const detailGate = new Promise(resolve => { release = resolve; });
  await page.route(/\/stageDetail(?:-[^/]+\.js|\.ts)(?:\?|$)/, async route => {
    detailRequested = true;
    await detailGate;
    await route.continue();
  });

  const ui = id => page.getByTestId(id);
  const rig = () => page.evaluate(() => window.stageforgeProbe?.rig());
  const detail = () => page.evaluate(() => {
    const engine = window.stageforgeProbe?.getOfflineSessionHost();
    return {
      pending: engine?.stageDetail === null,
      active: engine?.deckAssembly?.getObjectByName('Deck detail')?.visible === true,
    };
  });
  const seat = () => page.evaluate(() => {
    const probe = window.stageforgeProbe;
    const camera = probe.getOfflineSessionHost().viewportCamera;
    return { pose: probe.cameraPose(false), view: camera.matrixWorldInverse.toArray(), projection: camera.projectionMatrix.toArray() };
  });
  const settleCamera = async () => {
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().cameraLerpActive)).toBe(false);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const outline = page.locator('.easy-piece-outline');
  const hint = ui('easy-audience-hint');
  let editedRig, beforeSeat, beforePath, beforeHint;

  try {
    const recipe = Buffer.from(JSON.stringify(club)).toString('base64url');
    await page.goto(`/?build=${recipe}&probe&no-sw&ui=focused`, { waitUntil: 'domcontentloaded' });
    await expect(ui('cinema-build')).toHaveAttribute('aria-label', 'Remix');
    await ui('cinema-build').click();
    await ui('easy-mode-pieces').click();
    await expect.poll(() => detailRequested).toBe(true);
    expect(await detail()).toEqual({ pending: true, active: false });
    if (await ui('easy-mirror').getAttribute('aria-pressed') === 'true') await ui('easy-mirror').click();
    await expect(ui('easy-mirror')).toHaveAttribute('aria-pressed', 'false');

    const initialRig = await rig();
    expect(initialRig.venue).toBe('club');
    await expect(outline).toHaveCount(0);
    await ui('easy-piece-add-w').click();
    await expect.poll(async () => (await rig()).platforms.some(piece => piece.id === 'easy-piece-1')).toBe(true);
    editedRig = await rig();
    await expect(outline).toHaveCount(1);
    await ui('easy-undo').click();
    await expect.poll(rig).toEqual(initialRig);
    await expect(outline).toHaveCount(0);
    await ui('easy-redo').click();
    await expect.poll(rig).toEqual(editedRig);

    await ui('easy-view-audience').click();
    await expect(hint).toHaveText(/^(Stage front\.|Audience floor\.|The closer views are blocked or unavailable\.)/);
    await expect.poll(async () => (await seat()).pose.position[1]).toBeCloseTo(1.6, 3);
    await settleCamera();
    await expect(outline).toHaveAttribute('d', /^M(?!.*(?:NaN|Infinity)).+$/);
    beforeSeat = await seat();
    beforePath = await outline.getAttribute('d');
    beforeHint = await hint.innerText();
    expect(await detail()).toEqual({ pending: true, active: false });
  } finally {
    release();
  }

  await expect.poll(detail).toEqual({ pending: false, active: true });
  await settleCamera();
  expect(await rig()).toEqual(editedRig);
  expectSameSeat(await seat(), beforeSeat);
  await expect(outline).toHaveAttribute('d', beforePath);
  await expect(hint).toHaveText(beforeHint);

  await ui('easy-view-audience').click();
  await settleCamera();
  expectSameSeat(await seat(), beforeSeat);
  await expect(outline).toHaveAttribute('d', beforePath);
  await expect(hint).toHaveText(beforeHint);
});
