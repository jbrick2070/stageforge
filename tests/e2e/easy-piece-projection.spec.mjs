import { expect, test } from '@playwright/test';

const festival = {
  v: 2, room: 'festival', truss: 'straight', stage: 'plain', heightM: 11, widthM: 20,
  rows: ['bbbbbbbbb', 'wwwwwwwww'], floor: 'kkkkkkkkk', crowd: 1, mood: 4,
  haze: 0.6, name: 'Fest Tentacles 12',
  pieces: [
    [1, 'w', -1200, 0, 400, 500, 0], [2, 'w', 1200, 0, 400, 500, 0],
    [3, 'b', -750, 700, 200, 200, 0], [4, 'b', 750, 700, 200, 200, 0],
    [5, 'c', 0, 700, 250, 400, 0], [6, 'r', 0, 0, 600, 300, 40],
    [7, 't', -1200, -130, 100, 0, 0], [8, 't', -1200, 130, 100, 0, 0],
    [9, 't', 1200, -130, 100, 0, 0], [10, 't', 1200, 130, 100, 0, 0],
    [11, 't', -750, 700, 100, 0, 0], [12, 't', 750, 700, 100, 0, 0],
  ],
};

function projection(page) {
  return page.evaluate(() => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    const camera = engine.viewportCamera;
    const { x, y, width, height } = engine.renderer.domElement.getBoundingClientRect();
    return {
      view: camera.matrixWorldInverse.toArray(),
      projection: camera.projectionMatrix.toArray(),
      rect: { x, y, width, height },
    };
  });
}

function flushProjection(page) {
  return page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

test('Sprint 203: a 12-piece drag writes only the preview, with fresh outlines after edit, Undo, orbit and resize', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const recipe = Buffer.from(JSON.stringify(festival)).toString('base64url');
  await page.goto(`/?build=${recipe}&probe&no-sw&ui=focused`);
  await page.getByTestId('cinema-build').click();
  await page.getByTestId('easy-mode-pieces').click();
  const mirror = page.getByTestId('easy-mirror');
  if (await mirror.getAttribute('aria-pressed') === 'true') await mirror.click();
  await expect(mirror).toHaveAttribute('aria-pressed', 'false');
  const snap = page.getByTestId('easy-snap');
  if (await snap.getAttribute('aria-pressed') === 'false') await snap.click();
  await expect(snap).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('easy-view-front').click();
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 12, 24], [0, 1.4, 0]));
  await flushProjection(page);

  const outlines = page.locator('.easy-piece-outline');
  const paths = () => outlines.evaluateAll(nodes => nodes.map(node => node.getAttribute('d')));
  const projectedOutlines = Array.from({ length: 12 }, () =>
    expect.stringMatching(/^(?:M-?\d+\.\d,-?\d+\.\dL-?\d+\.\d,-?\d+\.\d)+$/));
  await expect.poll(paths).toEqual(projectedOutlines);
  const preview = page.getByTestId('easy-piece-preview');
  await expect(preview).toHaveAttribute('d', '');
  const handle = page.getByTestId('easy-piece-handle-1');
  await expect(handle).toBeVisible();
  const box = await handle.boundingBox();
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const [source, small, center] = await page.evaluate(() => {
    const engine = window.stageforgeProbe.getOfflineSessionHost();
    return [[-12, 1.6, 0], [-12, 1.6, 0.5], [0, 1.6, 0]]
      .map(([x, y, z]) => engine.projectPreviewSpotlightPoint(x, y, z));
  });
  const initialPaths = await paths();
  const fixed = await projection(page);
  expect(fixed.view).toHaveLength(16);
  expect(fixed.projection).toHaveLength(16);
  expect(fixed.rect.width).toBeGreaterThan(0);
  expect(fixed.rect.height).toBeGreaterThan(0);
  const rig = () => page.evaluate(() => window.stageforgeProbe.rig());
  const initialRig = await rig();

  await page.mouse.move(start.x, start.y);
  await preview.evaluate(node => {
    const writes = { settled: 0, changedPreview: 0, identicalPreview: 0 };
    const count = records => {
      let nextPreviewValue = node.getAttribute('d');
      // The next record's old value gives this record's new value.
      for (const { target, oldValue } of records.reverse()) {
        if (target === node) {
          if (oldValue === nextPreviewValue) writes.identicalPreview++;
          else writes.changedPreview++;
          nextPreviewValue = oldValue;
        } else if (target.matches('.easy-piece-outline')) {
          writes.settled++;
        }
      }
    };
    const observer = new MutationObserver(count);
    observer.observe(node.ownerSVGElement, {
      subtree: true, attributes: true, attributeFilter: ['d'], attributeOldValue: true,
    });
    window.readPiecePathWrites = () => {
      count(observer.takeRecords());
      observer.disconnect();
      return writes;
    };
  });
  const move = (point, steps) => page.mouse.move(start.x + point.x - source.x, start.y + point.y - source.y, { steps });
  await page.mouse.down();
  await move(small, 4);
  await expect(preview).toHaveAttribute('data-valid', 'true');
  await expect(preview).toHaveAttribute('d', /^M/);
  await expect(preview).toHaveAttribute('stroke', '#4ade80');
  await expect(preview).toHaveAttribute('fill', 'rgba(74, 222, 128, 0.22)');
  const validPath = await preview.getAttribute('d');
  // Send another pointer event inside the same snap cell and let it render.
  await move({ x: small.x + 2, y: small.y }, 1);
  await flushProjection(page);
  await expect(preview).toHaveAttribute('d', validPath);
  expect(await projection(page)).toEqual(fixed);

  await move(center, 8);
  await expect(preview).toHaveAttribute('data-valid', 'false');
  await expect(preview).toHaveAttribute('d', /^M/);
  await expect(preview).not.toHaveAttribute('d', validPath);
  await expect(preview).toHaveAttribute('stroke', '#f87171');
  await expect(preview).toHaveAttribute('fill', 'rgba(248, 113, 113, 0.24)');
  expect(await projection(page)).toEqual(fixed);

  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(preview).toHaveAttribute('d', '');
  await expect(page.getByTestId('easy-piece-readout')).toBeHidden();
  const writes = await page.evaluate(() => window.readPiecePathWrites());
  expect(writes.settled).toBe(0);
  expect(writes.changedPreview).toBeGreaterThanOrEqual(3);
  expect(writes.identicalPreview).toBe(0);
  expect(await projection(page)).toEqual(fixed);
  expect(await paths()).toEqual(initialPaths);
  expect(await rig()).toEqual(initialRig);

  await handle.click();
  await handle.press('ArrowDown');
  const moved = new Set(['easy-piece-1', 'easy-piece-7', 'easy-piece-8']);
  const expectedRig = structuredClone(initialRig);
  for (const piece of [...expectedRig.platforms, ...expectedRig.props]) {
    if (moved.has(piece.id)) piece.z += 0.5;
  }
  await expect.poll(rig).toEqual(expectedRig);
  await expect.poll(async () => (await paths()).flatMap((d, i) => d !== initialPaths[i] ? [i + 1] : []))
    .toEqual([1, 7, 8]);
  await expect(outlines).toHaveCount(12);
  expect(await projection(page)).toEqual(fixed);
  await page.getByTestId('easy-undo').click();
  await expect.poll(paths).toEqual(initialPaths);
  await expect.poll(rig).toEqual(initialRig);

  // Resize at the settled pose before orbit starts camera damping.
  await page.setViewportSize({ width: 1360, height: 840 });
  await expect.poll(async () => (await projection(page)).rect).not.toEqual(fixed.rect);
  await expect.poll(async () => (await projection(page)).projection).not.toEqual(fixed.projection);
  await flushProjection(page);
  await expect.poll(async () => (await paths()).every((d, i) => d !== initialPaths[i])).toBe(true);

  const resized = await projection(page);
  const resizedPaths = await paths();
  expect(resizedPaths).toEqual(projectedOutlines);
  const { x, y, width, height } = resized.rect;
  await page.mouse.move(x + width * 0.5, y + height / 3);
  await page.mouse.down();
  await page.mouse.move(x + width * 0.64, y + height * 0.28, { steps: 3 });
  await page.mouse.up();
  await expect.poll(async () => (await projection(page)).view).not.toEqual(resized.view);
  await expect.poll(async () => (await paths()).every((d, i) => d !== resizedPaths[i])).toBe(true);
  await expect.poll(paths).toEqual(projectedOutlines);
});
