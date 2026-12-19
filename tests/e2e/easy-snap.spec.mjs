import { expect, test } from '@playwright/test';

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

test('3D stage snapping: drag from tray with twin preview, no double tap-to-place, move placed part, drag off stage to remove, tap empty ring menu, and top-view fit', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-empty').click();
  await page.getByTestId('easy-view-front').click();
  await waitForCameraSettled(page);

  const slot2 = page.getByTestId('easy-slot-r0-2');
  await expect(slot2).toBeVisible();
  const slot2Box = await slot2.boundingBox();
  expect(slot2Box).not.toBeNull();

  const trayLaser = page.getByTestId('easy-part-l');
  const trayBox = await trayLaser.boundingBox();
  expect(trayBox).not.toBeNull();

  const startX = trayBox.x + trayBox.width / 2;
  const startY = trayBox.y + trayBox.height / 2;
  const destX = slot2Box.x + slot2Box.width / 2 + 10;
  const destY = slot2Box.y + slot2Box.height / 2;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(destX, destY, { steps: 12 });

  // Mid-drag: target and mirror twin rings are lit, ghost is visible
  await expect(page.getByTestId('easy-drag-ghost')).toBeVisible();
  await expect(slot2).toHaveAttribute('data-snap', 'target');
  await expect(page.getByTestId('easy-slot-r0-6')).toHaveAttribute('data-snap', 'twin');
  await page.screenshot({ path: test.info().outputPath('easy-snap-drag-1280.png') });

  await page.mouse.up();

  // Drag did NOT also tap-to-place: laser count is 2, not 4
  await expect(slot2).toHaveAttribute('data-occupied', 'l');
  await expect(page.getByTestId('easy-slot-r0-6')).toHaveAttribute('data-occupied', 'l');
  await expect
    .poll(() =>
      page.evaluate(
        () => window.stageforgeProbe.rig().trussPods[0].fixtures.find((f) => f.id === 'easy-r0-laser')?.count ?? 0,
      ),
    )
    .toBe(2);

  // Drag easy-slot-r0-2 -> easy-slot-r0-3: moves only that unit, twin at slot 6 stays
  await waitForCameraSettled(page);
  const slot3 = page.getByTestId('easy-slot-r0-3');
  const s2Now = await slot2.boundingBox();
  const s3Now = await slot3.boundingBox();
  expect(s2Now).not.toBeNull();
  expect(s3Now).not.toBeNull();

  await page.mouse.move(s2Now.x + s2Now.width / 2, s2Now.y + s2Now.height / 2);
  await page.mouse.down();
  await page.mouse.move(s3Now.x + s3Now.width / 2, s3Now.y + s3Now.height / 2, { steps: 12 });
  await page.mouse.up();

  await expect(slot3).toHaveAttribute('data-occupied', 'l');
  await expect(slot2).toHaveAttribute('data-occupied', '');
  await expect(page.getByTestId('easy-slot-r0-6')).toHaveAttribute('data-occupied', 'l');

  // M1 & L4 regressions: same-slot drop (> 6 px and back onto slot 3) adds zero Undo steps,
  // and releasing outside the browser window cancels without deleting the part.
  await waitForCameraSettled(page);
  const s3After = await slot3.boundingBox();
  expect(s3After).not.toBeNull();
  const s3cx = s3After.x + s3After.width / 2;
  const s3cy = s3After.y + s3After.height / 2;

  await page.mouse.move(s3cx, s3cy);
  await page.mouse.down();
  await page.mouse.move(s3cx + 14, s3cy, { steps: 6 });
  await page.mouse.move(s3cx + 4, s3cy, { steps: 6 });
  await page.mouse.up();
  await expect(slot3).toHaveAttribute('data-occupied', 'l');

  // Dispatching a window pointerup outside viewport bounds (-20, 300) cancels instead of removing
  await page.mouse.move(s3cx, s3cy);
  await page.mouse.down();
  await page.mouse.move(s3cx + 18, s3cy, { steps: 6 });
  await page.evaluate(() => {
    window.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: -20, clientY: 300, pointerType: 'mouse' }),
    );
  });
  await page.mouse.up();
  await expect(slot3).toHaveAttribute('data-occupied', 'l');

  // Verify only 2 Undo steps exist so far (1: tray drag to slot 2+6, 2: move slot 2 -> slot 3; 0 from same-slot or outside-window):
  // pressing Undo once moves slot 3 back to slot 2 immediately!
  await page.getByTestId('easy-undo').click();
  await expect(slot2).toHaveAttribute('data-occupied', 'l');
  await expect(slot3).toHaveAttribute('data-occupied', '');
  await page.getByTestId('easy-redo').click();
  await expect(slot3).toHaveAttribute('data-occupied', 'l');

  // Drag easy-slot-r0-3 off-stage over the tray (x=40, y=400) -> removes that unit, laser count = 1
  await page.mouse.move(s3cx, s3cy);
  await page.mouse.down();
  await page.mouse.move(40, 400, { steps: 12 });
  await page.mouse.up();

  await expect
    .poll(() =>
      page.evaluate(
        () => window.stageforgeProbe.rig().trussPods[0].fixtures.find((f) => f.id === 'easy-r0-laser')?.count ?? 0,
      ),
    )
    .toBe(1);

  // Drag remaining occupied laser slot to an empty stage point far from every ring -> put back, count stays 1
  const remaining = page.locator('.easy-slot-marker[data-occupied="l"]').first();
  const remBox = await remaining.boundingBox();
  expect(remBox).not.toBeNull();
  await page.mouse.move(remBox.x + remBox.width / 2, remBox.y + remBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(640, 180, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByTestId('easy-build-status')).toContainText('Put back. Drop it on the parts tray to remove it.');
  await expect
    .poll(() =>
      page.evaluate(
        () => window.stageforgeProbe.rig().trussPods[0].fixtures.find((f) => f.id === 'easy-r0-laser')?.count ?? 0,
      ),
    )
    .toBe(1);

  // Click empty ring easy-slot-r0-0, then easy-slot-add-b -> mirrored beam count = 2
  await page.getByTestId('easy-slot-r0-0').click();
  await expect(page.getByTestId('easy-slot-menu')).toBeVisible();
  await page.getByTestId('easy-slot-add-b').click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.stageforgeProbe.rig().trussPods[0].fixtures.find((f) => f.id === 'easy-r0-beam')?.count ?? 0,
      ),
    )
    .toBe(2);

  // Top view: every visible marker centre lies inside viewport
  await page.getByTestId('easy-view-top').click();
  await waitForCameraSettled(page);
  const outOfBounds = await page.locator('.easy-slot-marker:visible').evaluateAll((els) =>
    els
      .map((el) => {
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        return { id: el.getAttribute('data-testid'), cx, cy };
      })
      .filter((m) => m.cx < 0 || m.cx > window.innerWidth || m.cy < 0 || m.cy > window.innerHeight),
  );
  expect(outOfBounds).toEqual([]);
});
