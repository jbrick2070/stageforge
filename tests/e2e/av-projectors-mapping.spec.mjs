import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function openDesigner(page) {
  await page.getByRole('button', { name: 'Design stage', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Stage designer' });
  await expect(dialog).toBeVisible();
  return dialog;
}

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

async function sampleCanvasMaxLuma(page, testId) {
  return page.evaluate((id) => {
    const canvas = document.querySelector(`[data-testid="${id}"]`);
    if (!(canvas instanceof HTMLCanvasElement)) return -1;
    const ctx = canvas.getContext('2d');
    if (!ctx) return -1;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let max = 0;
    for (let i = 0; i < data.length; i += 64) {
      const luma = data[i] + data[i + 1] + data[i + 2];
      if (luma > max) max = luma;
    }
    return max;
  }, testId);
}

test('Sprint 62 A2 Slice 1: two-projector blend, 3-surface shared-clock VideoTexture mapping, output preview blackout, D2 Undo, v12 reload, v30 save, and Pitch Viewer read-only', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?probe');
  const designer = await openDesigner(page);

  // 1. Open AV & Projectors tool inside Stage Designer and add a two-projector edge-blend pair.
  await designer.getByRole('button', { name: 'AV & Projectors', exact: true }).click();
  await expect(designer.getByTestId('av-projector-mapping-editor')).toBeVisible();
  await designer.getByTestId('av-add-blend-pair').click();

  await expect(designer.getByTestId('av-projector-optics')).toBeVisible();
  await expect(designer.getByTestId('av-blend-overlaps')).toBeVisible();
  await expect(designer.getByTestId('plan-av-projectors')).toBeVisible();
  await expect(designer.getByTestId('plan-av-blend-overlap')).toHaveCount(1);

  // 2. Switch to Video Mappings subtab, add a 3-surface split mapping, and mirror receiver #3 horizontally.
  await designer.getByTestId('av-tab-mappings').click();
  await designer.getByTestId('av-add-mapping').click();
  await expect(designer.getByTestId('av-receiver-0')).toBeVisible();
  await expect(designer.getByTestId('av-receiver-1')).toBeVisible();
  await expect(designer.getByTestId('av-receiver-2')).toBeVisible();
  await designer.getByTestId('av-receiver-2-warp-mirror-h').click();

  // 3. Apply design and verify 3D projector overlay + 3-surface shared-texture mapping via probe.
  await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(designer).toBeHidden();

  await expect.poll(async () => page.evaluate(() => {
    const proj = window.stageforgeProbe?.avProjectors?.();
    const maps = window.stageforgeProbe?.avMappings?.() ?? [];
    return {
      projectorCount: proj?.projectorCount ?? 0,
      overlapCount: proj?.overlapCount ?? 0,
      mappingCount: maps.length,
      receiverCount: maps[0]?.receiverWallIds?.length ?? 0,
      hasSharedUuid: Boolean(maps[0]?.sharedTextureUuid),
      blackedOut: maps[0]?.blackedOut ?? null,
      overlayVisible: window.stageforgeProbe?.avProjectorOverlayVisible?.() ?? false,
    };
  }), { timeout: 10_000 }).toEqual({
    projectorCount: 2,
    overlapCount: 1,
    mappingCount: 1,
    receiverCount: 3,
    hasSharedUuid: true,
    blackedOut: false,
    overlayVisible: true,
  });

  // 4. Open full-screen Mapped Output Preview from Studio and verify non-black output, then blackout -> solid #000000.
  await page.getByTestId('studio-av-output-preview-btn').click();
  await expect(page.getByTestId('av-output-preview-modal')).toBeVisible();
  await expect.poll(() => sampleCanvasMaxLuma(page, 'av-output-preview-canvas'), { timeout: 8_000 }).toBeGreaterThan(80);

  // Toggle Operator Blackout via Studio Space hotkey -> mapped walls and output preview go solid #000000 immediately.
  await page.getByTestId('av-output-preview-canvas').click();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('av-output-blackout-badge')).toBeVisible();
  await expect.poll(() => sampleCanvasMaxLuma(page, 'av-output-preview-canvas'), { timeout: 5_000 }).toBe(0);
  await expect.poll(async () => page.evaluate(() => window.stageforgeProbe?.avMappings?.()?.[0]?.blackedOut ?? false), { timeout: 5_000 }).toBe(true);

  // Release Blackout -> output preview and mapped walls immediately resume.
  await page.keyboard.press('Space');
  await expect(page.getByTestId('av-output-blackout-badge')).toBeHidden();
  await expect.poll(() => sampleCanvasMaxLuma(page, 'av-output-preview-canvas'), { timeout: 5_000 }).toBeGreaterThan(80);

  await page.getByTestId('av-output-close-btn').click();
  await expect(page.getByTestId('av-output-preview-modal')).toBeHidden();

  // 5. D2 Undo reverts stage.av; Redo restores both projectors & multi-surface mapping.
  await page.getByRole('button', { name: 'Undo document edit', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => {
    const av = window.stageforgeProbe.authoredDocument().stage?.av;
    return { p: av?.projectors?.length ?? 0, m: av?.videoMappings?.length ?? 0 };
  }), { timeout: 10_000 }).toEqual({ p: 0, m: 0 });

  await page.getByRole('button', { name: 'Redo document edit', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => {
    const av = window.stageforgeProbe.authoredDocument().stage?.av;
    return { p: av?.projectors?.length ?? 0, m: av?.videoMappings?.length ?? 0 };
  }), { timeout: 10_000 }).toEqual({ p: 2, m: 1 });

  // 6. Cold reload recovers local saved design v12 cleanly.
  await page.reload();
  await expect.poll(async () => page.evaluate(() => {
    const av = window.stageforgeProbe?.authoredDocument()?.stage?.av;
    return {
      projectors: av?.projectors?.length ?? 0,
      mappings: av?.videoMappings?.length ?? 0,
      receivers: av?.videoMappings?.[0]?.receivers?.length ?? 0,
    };
  }), { timeout: 10_000 }).toEqual({ projectors: 2, mappings: 1, receivers: 3 });

  // 7. Save v30 Show JSON and verify schema version & Mirror-H receiver warp persist.
  const files = await openFilesDialog(page);
  const showJsonText = await downloadText(page, files.getByRole('button', { name: 'Save show JSON' }));
  const parsedShow = JSON.parse(showJsonText);
  expect(parsedShow.version).toBe(30);
  expect(parsedShow.stage?.av?.projectors?.length).toBe(2);
  expect(parsedShow.stage?.av?.videoMappings?.length).toBe(1);
  expect(parsedShow.stage?.av?.videoMappings?.[0]?.receivers?.length).toBe(3);
  expect(parsedShow.stage?.av?.videoMappings?.[0]?.receivers?.[2]?.corners).toEqual([[1, 0], [0, 0], [0, 1], [1, 1]]);

  // 8. Reopen v30 show in read-only Pitch Viewer (renders mapped walls, hides editor controls).
  const viewerPage = await context.newPage();
  const viewerErrors = [];
  viewerPage.on('pageerror', (err) => viewerErrors.push(err.message));
  await viewerPage.goto('/?view&probe');
  await expect(viewerPage.getByRole('button', { name: 'Design stage', exact: true })).toHaveCount(0);
  await viewerPage.getByLabel('Open show in viewer').setInputFiles({
    name: 'av-mapped-v30.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(showJsonText, 'utf8'),
  });
  await expect.poll(async () => viewerPage.evaluate(() => {
    const maps = window.stageforgeProbe?.avMappings?.() ?? [];
    return {
      mappingCount: maps.length,
      receiverCount: maps[0]?.receiverWallIds?.length ?? 0,
      hasSharedUuid: Boolean(maps[0]?.sharedTextureUuid),
      overlayVisible: window.stageforgeProbe?.avProjectorOverlayVisible?.() ?? false,
    };
  }), { timeout: 10_000 }).toEqual({
    mappingCount: 1,
    receiverCount: 3,
    hasSharedUuid: true,
    overlayVisible: false,
  });
  await expect(viewerPage.getByTestId('studio-av-output-preview-btn')).toHaveCount(0);
  await viewerPage.close();

  expect(errors).toEqual([]);
  expect(viewerErrors).toEqual([]);
});
