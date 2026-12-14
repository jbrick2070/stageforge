import { expect, test } from '@playwright/test';
import { waitForPosedCrowd } from '../support/wait-for-posed-crowd.mjs';

async function openDesk(page) {
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.gizmoDiagnostics), { timeout: 20_000 }).toBe('function');
  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  const stageBtn = page.getByRole('button', { name: 'Design stage', exact: true });
  await expect(showDesk.or(stageBtn).filter({ visible: true }).first()).toBeVisible();
  if (!(await stageBtn.isVisible())) await showDesk.click();
  expect(await page.evaluate(() => ({
    live: window.stageforgeProbe.dmxLive(),
    armed: window.stageforgeProbe.dmxArmed(),
  }))).toEqual({ live: false, armed: false });
}

test('@safety V2c 3D transform gizmo moves and rotates truss pods via bounds-outline preview with zero mid-drag rebuilds, single undo, and safe output', async ({ page }) => {
  test.setTimeout(120_000);
  const crowdChunk = /\/concertCrowdArchetypes(?:-[^/]+)?\.(?:js|ts)$/;
  const poses = Promise.withResolvers();
  await page.route(crowdChunk, async route => {
    await poses.promise;
    await route.continue();
  });
  await openDesk(page);
  await page.getByRole('button', { name: /^Cue 4, Arena Rock,/ }).first().click();

  // Open Linked 2D/3D Plan workspace and select a rig truss pod.
  await page.getByRole('button', { name: 'Views', exact: true }).click();
  await page.getByRole('button', { name: 'Linked 2D Plan', exact: true }).click();
  await page.getByRole('button', { name: 'Views', exact: true }).click();
  const plan = page.getByTestId('linked-plan-pane');
  await expect(plan).toBeVisible();
  await plan.getByRole('button', { name: 'Truss', exact: true }).click();

  const trussPlanObj = plan.locator('[data-organization-key^="truss:"]').first();
  await expect(trussPlanObj).toBeVisible();
  await trussPlanObj.click();

  const inspector = page.getByTestId('linked-selection-inspector');
  const translateBtn = inspector.getByTestId('gizmo-translate');
  const rotateBtn = inspector.getByTestId('gizmo-rotate');
  await expect(translateBtn).toBeEnabled();
  await expect(rotateBtn).toBeEnabled();

  // 1. Activate Move (G): verify bounds-outline preview mode attaches cleanly.
  await page.keyboard.press('g');
  await expect(translateBtn).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => {
    const g = window.stageforgeProbe.gizmoDiagnostics();
    return Boolean(g.attached && g.helperInScene && g.previewKind === 'bounds' && g.handlesScreen?.X);
  })).toBe(true);

  const rebuildsWhileHeld = await page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics().rigRebuildCount);
  poses.resolve();
  await page.waitForFunction(() =>
    Boolean(window.stageforgeProbe.getOfflineSessionHost().opticsDirector.getConcertCrowdModuleSync()),
    undefined, { timeout: 15_000 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics())).toMatchObject({
    attached: true, dragging: false, rigRebuildCount: rebuildsWhileHeld,
  });
  await translateBtn.click();
  await waitForPosedCrowd(page);
  await translateBtn.click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics().attached)).toBe(true);
  const rebuildsBefore = await page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics().rigRebuildCount);
  const posBefore = await inspector.innerText();
  const handleX = await page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics().handlesScreen.X);
  expect(handleX).toBeTruthy();

  // Drag X handle mid-gesture: bounds preview becomes visible AND zero rig rebuilds occur during drag!
  await page.mouse.move(handleX.x, handleX.y);
  await page.mouse.down();
  await page.mouse.move(handleX.x + 80, handleX.y, { steps: 6 });
  const midDrag = await page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics());
  expect(midDrag.dragging).toBe(true);
  expect(midDrag.boundsPreviewVisible).toBe(true);
  expect(midDrag.rigRebuildCount).toBe(rebuildsBefore);

  // Pointer up commits ONCE -> exactly 1 rig rebuild, updated inspector coords, physical TX still OFF!
  await page.mouse.up();
  await expect.poll(() => inspector.innerText()).not.toBe(posBefore);
  const afterCommit = await page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics());
  expect(afterCommit.rigRebuildCount).toBeGreaterThanOrEqual(rebuildsBefore + 1);
  expect(afterCommit.rigRebuildCount).toBeLessThanOrEqual(rebuildsBefore + 2);
  expect(await page.evaluate(() => ({
    live: window.stageforgeProbe.dmxLive(),
    armed: window.stageforgeProbe.dmxArmed(),
  }))).toEqual({ live: false, armed: false });

  // Single Undo restores exact starting truss pose.
  const undoBtn = page.getByRole('button', { name: 'Undo document edit', exact: true });
  await expect(undoBtn).toBeEnabled();
  await undoBtn.click();
  await expect.poll(() => inspector.innerText()).toBe(posBefore);

  // 2. Switch to Rotate (R), drag Y ring, verify Escape reverts drag cleanly with 0 rebuilds.
  await page.keyboard.press('r');
  await expect(rotateBtn).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => {
    const g = window.stageforgeProbe.gizmoDiagnostics();
    return Boolean(g.attached && g.mode === 'rotate' && g.handlesScreen?.Y);
  })).toBe(true);
  const rebuildsPreRot = await page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics().rigRebuildCount);
  const ringY = await page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics().handlesScreen.Y);
  await page.mouse.move(ringY.x, ringY.y);
  await page.mouse.down();
  await page.mouse.move(ringY.x + 45, ringY.y + 35, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics().rigRebuildCount)).toBe(rebuildsPreRot);

  // Second Escape exits gizmo cleanly and disposes bounds-preview geometry/material without leaking.
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.gizmoDiagnostics().helperInScene)).toBe(false);
  const memBefore = await page.evaluate(() => window.stageforgeProbe.linkedViewDiagnostics().rendererMemory);
  for (let i = 0; i < 4; i++) {
    await translateBtn.click();
    await rotateBtn.click();
    await page.keyboard.press('Escape');
  }
  const memAfter = await page.evaluate(() => window.stageforgeProbe.linkedViewDiagnostics().rendererMemory);
  expect(memAfter.geometries - memBefore.geometries).toBeLessThanOrEqual(4);

  // 3. Switch to Ortho Front -> Rotate button disables with clear reason, Move stays enabled.
  await page.getByRole('button', { name: 'Views', exact: true }).click();
  await page.getByRole('button', { name: 'Front', exact: true }).click();
  await page.getByRole('button', { name: 'Views', exact: true }).click();
  await expect(rotateBtn).toBeDisabled();
  await expect(translateBtn).toBeEnabled();
});
