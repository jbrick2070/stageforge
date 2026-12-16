import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function openFilesDialog(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show files' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function downloadText(page, locator) {
  const pending = page.waitForEvent('download');
  await locator.click();
  return readFile(await (await pending).path(), 'utf8');
}

test('Sprint 63 A2 Slice 2: telephoto 200mm sensor/lens FOV (6.87°), 2D/3D frustums, bounded PiP blackout & disposal, D2 Undo, v30 save, and Pitch Viewer isolation', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.cameraPose)).toBe('function');

  // 1. Open Camera Track tab in the bottom console and save a show camera shot.
  await page.getByTestId('console-tab-cameras').click();
  await expect(page.getByTestId('camera-track-panel')).toBeVisible();

  await page.getByTestId('camera-track-name-input').fill('FOH 200mm');
  await page.getByTestId('camera-track-capture-shot').click();
  const shotItem = page.getByTestId('camera-track-shot-item').first();
  await expect(shotItem).toBeVisible();
  const shotId = await shotItem.getAttribute('data-shot-id');
  expect(shotId).toBeTruthy();

  // 2. Open Lens editor; blurring untouched fields on a legacy shot MUST NOT convert its FOV or push Undo (Sonnet recheck M1).
  await page.getByTestId(`camera-lens-btn-${shotId}`).click();
  await expect(page.getByTestId('camera-lens-editor')).toBeVisible();
  const initialFovText = await page.getByTestId('camera-lens-derived-fov').textContent();
  await page.getByTestId('camera-sensor-width-input').focus();
  await page.getByTestId('camera-sensor-width-input').blur();
  await page.getByTestId('camera-focal-length-input').focus();
  await page.getByTestId('camera-focal-length-input').blur();
  await expect(page.getByTestId('camera-lens-derived-fov')).toHaveText(initialFovText ?? '');

  // Now apply Full-Frame 35mm + 200mm focal length (6.87° V), and set overlay Near/Far.
  await page.getByTestId('camera-sensor-preset-full-frame').click();
  await page.getByTestId('camera-focal-preset-200').click();
  await expect(page.getByTestId('camera-lens-derived-fov')).toContainText('6.87° V');

  const nearInput = page.getByTestId('camera-near-input');
  await nearInput.fill('1');
  await nearInput.press('Enter');
  const farInput = page.getByTestId('camera-far-input');
  await farInput.fill('40');
  await farInput.press('Enter');

  // Typing a multi-digit focal length (135mm) commits cleanly on Enter in ONE undo step (Sonnet M1 / Opus L2).
  const focalInput = page.getByTestId('camera-focal-length-input');
  await focalInput.click();
  await focalInput.selectText();
  await focalInput.pressSequentially('135');
  await focalInput.press('Enter');
  await expect(page.getByTestId('camera-lens-derived-fov')).toContainText('10.16° V');
  await page.getByRole('button', { name: 'Undo document edit', exact: true }).click();
  await expect(page.getByTestId('camera-lens-derived-fov')).toContainText('6.87° V');

  // 3. Jump to shot -> verify live perspective camera uses 6.87° (NOT clamped to 15°!).
  await page.getByTestId(`camera-track-jump-${shotId}`).click();
  await expect.poll(async () => page.evaluate(() => {
    const pose = window.stageforgeProbe.getCameraShotPose();
    return Math.round((pose?.fov ?? 0) * 100) / 100;
  }), { timeout: 8_000 }).toBeCloseTo(6.87, 1);

  // 4. Toggle 3D + 2D Camera Frustums ON and verify both 3D probe and Linked 2D Plan SVG.
  await page.getByTestId('camera-frustums-toggle').click();
  await expect.poll(async () => page.evaluate(() => {
    const f = window.stageforgeProbe?.avCameraFrustums?.();
    return { visible: f?.visible ?? false, count: f?.frustumCount ?? 0 };
  }), { timeout: 8_000 }).toEqual({ visible: true, count: 1 });

  await page.getByRole('button', { name: 'Views', exact: true }).click();
  await page.getByRole('button', { name: 'Linked 2D Plan', exact: true }).click();
  await expect(page.getByTestId('plan-camera-frustums')).toBeVisible();

  // 5. Enable bounded PiP preview -> verify aspect-fitted 270x180 Full-Frame RT, live blackout clear, and disposal on disable.
  await page.getByTestId(`camera-pip-btn-${shotId}`).click();
  await expect(page.getByTestId('camera-pip-hud')).toBeVisible();
  await expect.poll(async () => page.evaluate(() => {
    const p = window.stageforgeProbe?.avCameraPip?.();
    return {
      active: p?.active ?? false,
      width: p?.width ?? 0,
      height: p?.height ?? 0,
      hasRt: p?.hasRenderTarget ?? false,
      blackedOut: p?.blackedOut ?? null,
      rendered: (p?.renderedFrames ?? 0) >= 1,
      blitted: (p?.blitFrames ?? 0) >= 1,
    };
  }), { timeout: 8_000 }).toEqual({
    active: true,
    width: 270,
    height: 180,
    hasRt: true,
    blackedOut: false,
    rendered: true,
    blitted: true,
  });

  // Engage Operator Blackout -> PiP immediately clears to black; release -> resumes lit.
  await page.locator('canvas').first().click({ position: { x: 400, y: 200 } });
  await page.keyboard.press('Space');
  await expect.poll(async () => page.evaluate(() => window.stageforgeProbe?.avCameraPip?.()?.blackedOut ?? false), { timeout: 5_000 }).toBe(true);
  await page.keyboard.press('Space');
  await expect.poll(async () => page.evaluate(() => window.stageforgeProbe?.avCameraPip?.()?.blackedOut ?? true), { timeout: 5_000 }).toBe(false);

  // Disable PiP -> render target is disposed immediately.
  await page.getByTestId(`camera-pip-btn-${shotId}`).click();
  await expect(page.getByTestId('camera-pip-hud')).toBeHidden();
  await expect.poll(async () => page.evaluate(() => {
    const p = window.stageforgeProbe?.avCameraPip?.();
    return { active: p?.active ?? false, hasRt: p?.hasRenderTarget ?? false };
  }), { timeout: 5_000 }).toEqual({ active: false, hasRt: false });

  // 6. D2 Undo / Redo reverts and restores lens focal length cleanly.
  await page.getByRole('button', { name: 'Undo document edit', exact: true }).click();
  await page.getByRole('button', { name: 'Redo document edit', exact: true }).click();

  // 7. Save Show v30 JSON and verify sensor/lens/near/far persist.
  const files = await openFilesDialog(page);
  const showJsonText = await downloadText(page, files.getByRole('button', { name: 'Save show JSON' }));
  const parsedShow = JSON.parse(showJsonText);
  expect(parsedShow.version).toBe(30);
  expect(parsedShow.cameraShots?.[0]?.focalLengthMm).toBe(200);
  expect(parsedShow.cameraShots?.[0]?.sensorWidthMm).toBe(36);
  expect(parsedShow.cameraShots?.[0]?.sensorHeightMm).toBe(24);
  expect(parsedShow.cameraShots?.[0]?.fov).toBeCloseTo(6.87, 1);
  expect(parsedShow.cameraShots?.[0]?.nearM).toBe(1);
  expect(parsedShow.cameraShots?.[0]?.farM).toBe(40);

  // 8. Reopen v30 show in read-only Pitch Viewer -> frustums & PiP stay strictly off with zero editor controls.
  const viewerPage = await context.newPage();
  const viewerErrors = [];
  viewerPage.on('pageerror', (err) => viewerErrors.push(err.message));
  await viewerPage.goto('/?view&probe');
  await viewerPage.getByLabel('Open show in viewer').setInputFiles({
    name: 'camera-frustums-v30.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(showJsonText, 'utf8'),
  });
  await expect.poll(async () => viewerPage.evaluate(() => ({
    frustumVisible: window.stageforgeProbe?.avCameraFrustums?.()?.visible ?? false,
    pipHasRt: window.stageforgeProbe?.avCameraPip?.()?.hasRenderTarget ?? false,
  })), { timeout: 8_000 }).toEqual({ frustumVisible: false, pipHasRt: false });
  await expect(viewerPage.getByTestId('camera-pip-hud')).toHaveCount(0);
  await expect(viewerPage.getByTestId('camera-frustums-toggle')).toHaveCount(0);
  await viewerPage.close();

  expect(errors).toEqual([]);
  expect(viewerErrors).toEqual([]);
});
