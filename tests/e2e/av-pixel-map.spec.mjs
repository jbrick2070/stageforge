import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openDesigner } from '../support/stage-designer.mjs';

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

async function readPixelSummary(page) {
  const raw = await page.getByTestId('pixel-map-preview-pane').first().getAttribute('data-pixel-summary');
  return raw ? JSON.parse(raw) : null;
}

test('Sprint 65 A4: asymmetric U2/U3 pixel-map preview, boundary rules, color order, missing dark, blackout, Undo/Redo, v31 save & Pitch Viewer isolation', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?probe');
  await expect(page.getByRole('button', { name: 'Show files', exact: true })).toBeVisible();

  // 1. Open Stage Designer -> AV & Projectors -> Pixel Maps
  const designer = await openDesigner(page);
  await designer.getByRole('button', { name: 'AV & Projectors', exact: true }).click();
  await expect(designer.getByTestId('av-tab-pixel-maps')).toBeVisible();
  await designer.getByTestId('av-tab-pixel-maps').click();
  await expect(designer.getByTestId('av-pixel-map-editor')).toBeVisible();
  // Opus L1: Video Mappings controls must NOT render on the Pixel Maps tab
  await expect(designer.getByTestId('av-add-mapping')).toHaveCount(0);

  // 2. Add U2/U3 Test Map (4x2, 3-ch RGB, tl-row, U2:505, no-split-pixel)
  await designer.getByTestId('av-add-u2u3-pixel-map').click();
  await expect(designer.getByTestId('pixel-map-preview-pane')).toBeVisible();
  await expect(designer.getByTestId('pixel-map-wire-gate-notice')).toContainText(/gated on P7/i);
  await expect(designer.getByTestId('av-pixel-map-extent')).toContainText('U2:505 → U3:18');

  // Opus M1 / Sonnet H1 & H2: On a stage with NO videoMappings, verify sample rate stays <= 15 Hz (no render loop!)
  const beforeCount = (await readPixelSummary(page))?.sampleCount ?? 0;
  await page.waitForTimeout(500);
  const afterCount = (await readPixelSummary(page))?.sampleCount ?? 0;
  expect(afterCount - beforeCount).toBeGreaterThanOrEqual(2);
  expect(afterCount - beforeCount).toBeLessThanOrEqual(11);

  // Verify exact Opus U2:505 no-split-pixel mapping across U2 and U3 + non-black canvas
  // Initial show state boots with masterDimmer = 0.95: without dimmerOffset, colors scale by master!
  const master = await page.evaluate(() => window.stageforgeProbe.showStateSummary().masterDimmer);
  const scale = (v) => Math.round(v * master);
  const aR = scale(240), aG = scale(60), aB = scale(20);
  const bR = scale(20), bG = scale(180), bB = scale(255);

  await expect.poll(() => readPixelSummary(page)).toMatchObject({
    status: 'test-pattern',
    isDark: false,
    blackout: false,
    universes: [2, 3],
    end: 'U3:18',
  });
  const noSplitSummary = await readPixelSummary(page);
  expect(noSplitSummary.first8[0].v).toEqual([`2:505:R=${aR}`, `2:506:G=${aG}`, `2:507:B=${aB}`]);
  expect(noSplitSummary.first8[1].v).toEqual([`2:508:R=${aR}`, `2:509:G=${aG}`, `2:510:B=${aB}`]);
  expect(noSplitSummary.first8[2].v).toEqual([`3:1:R=${bR}`, `3:2:G=${bG}`, `3:3:B=${bB}`]);
  expect(noSplitSummary.first8[3].v).toEqual([`3:4:R=${bR}`, `3:5:G=${bG}`, `3:6:B=${bB}`]);

  // Verify rendered 2D pixel grid canvas actually drew bright pixels
  const canvasBrightPixels = await designer.getByTestId('pixel-map-grid-canvas').evaluate((el) => {
    const ctx = el.getContext('2d');
    const data = ctx.getImageData(0, 0, el.width, el.height).data;
    let bright = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 180 || data[i + 2] > 180) bright += 1;
    }
    return bright;
  });
  expect(canvasBrightPixels).toBeGreaterThan(500);

  // 3. Switch boundary rule to pack-contiguous -> p2 splits across U2:511, U2:512, U3:1 (end U3:16)
  await designer.getByTestId('av-pixel-map-boundary-rule').selectOption('pack-contiguous');
  await expect.poll(async () => (await readPixelSummary(page))?.end).toBe('U3:16');
  const packSummary = await readPixelSummary(page);
  expect(packSummary.first8[2].v).toEqual([`2:511:R=${bR}`, `2:512:G=${bG}`, `3:1:B=${bB}`]);

  // 4. Switch color order to GRB + serpentine ON -> verify byte swap and row-1 reversal
  await designer.getByTestId('av-pixel-map-boundary-rule').selectOption('no-split-pixel');
  await designer.getByTestId('av-pixel-map-color-order').selectOption('GRB');
  await designer.getByTestId('av-pixel-map-serpentine').check();
  let grbSerpSummary;
  await expect.poll(async () => {
    grbSerpSummary = await readPixelSummary(page);
    const first8 = grbSerpSummary?.first8;
    return { bytes: first8?.[0]?.v, first: first8?.[4], last: first8?.[7] };
  }).toMatchObject({
    bytes: [`2:505:G=${aG}`, `2:506:R=${aR}`, `2:507:B=${aB}`],
    first: { i: 4, c: 3, r: 1 },
    last: { i: 7, c: 0, r: 1 },
  });
  expect(grbSerpSummary.first8[0].v).toEqual([`2:505:G=${aG}`, `2:506:R=${aR}`, `2:507:B=${aB}`]);
  // Serpentine row 1 starts at col 3 (Color B), ends at col 0 (Color A)
  expect(grbSerpSummary.first8[4]).toMatchObject({ i: 4, c: 3, r: 1 });
  expect(grbSerpSummary.first8[7]).toMatchObject({ i: 7, c: 0, r: 1 });

  // 5. Enable dimmerOffset -> 4-ch fixture D=round(255*master) with UNSCALED RGB!
  await designer.getByTestId('av-pixel-map-color-order').selectOption('RGB');
  await designer.getByTestId('av-pixel-map-serpentine').uncheck();
  await designer.getByTestId('av-pixel-map-has-dimmer').check();
  const expectedDimmer = Math.round(255 * master);
  await expect.poll(async () => (await readPixelSummary(page))?.first8?.[0]?.v).toEqual([
    `2:505:D=${expectedDimmer}`,
    '2:506:R=240',
    '2:507:G=60',
    '2:508:B=20',
  ]);
  await designer.getByTestId('av-pixel-map-has-dimmer').uncheck();
  await designer.getByTestId('av-pixel-map-footprint-channels').fill('3');

  // 6. Switch source to unlinked Video Mapping -> strictly dark (0,0,0) + missing-mapping status
  await designer.getByTestId('av-pixel-map-source-kind').selectOption('mapping');
  await expect.poll(async () => readPixelSummary(page)).toMatchObject({
    status: 'missing-mapping',
    isDark: true,
  });
  const darkSummary = await readPixelSummary(page);
  for (const px of darkSummary.first8) {
    for (const entry of px.v) {
      expect(entry.endsWith('=0')).toBe(true);
    }
  }

  // 7. Undo restores test-pattern source; Redo re-applies mapping; Undo again keeps test-pattern
  await designer.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => (await readPixelSummary(page))?.status).toBe('test-pattern');
  await designer.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(async () => (await readPixelSummary(page))?.status).toBe('missing-mapping');
  await designer.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => (await readPixelSummary(page))?.status).toBe('test-pattern');

  // 7b. Opus M3 / Sonnet L2: Open Pixel-Map Preview Window FROM INSIDE Stage Designer -> must stack in top layer above Stage Designer,
  // and pressing Escape must close ONLY the preview modal while Stage Designer remains open!
  await designer.getByTestId('av-open-pixel-map-preview').click();
  const designerPreviewModal = page.getByTestId('av-pixel-map-preview-modal');
  await expect(designerPreviewModal).toBeVisible();
  const modalIsTopLayerOpen = await designerPreviewModal.evaluate((el) => el.tagName === 'DIALOG' && el.open === true);
  expect(modalIsTopLayerOpen).toBe(true);
  await page.keyboard.press('Escape');
  await expect(designerPreviewModal).toBeHidden();
  await expect(designer).toBeVisible();

  // 8. Save Stage Designer -> open Studio Pixel-Map Preview Modal & verify preview-local blackout isolation (Sonnet M1)
  await designer.getByRole('button', { name: /Apply|Use this rig|Done|Save/i }).first().click();
  await expect(page.getByTestId('studio-av-pixel-map-preview-btn')).toBeVisible();
  await page.getByTestId('studio-av-pixel-map-preview-btn').click();
  const modal = page.getByTestId('av-pixel-map-preview-modal');
  await expect(modal).toBeVisible();
  await expect(modal.getByTestId('pixel-map-wire-gate-notice')).toContainText(/gated on P7/i);
  await expect.poll(() => readPixelSummary(page)).toMatchObject({
    status: 'test-pattern',
    isDark: false,
    blackout: false,
    previewBlackout: false,
  });

  // Toggle Preview Blackout ON -> every DMX preview byte drops to 0 WITHOUT changing live stage/operator blackout!
  await modal.getByTestId('pixel-map-blackout-btn').click();
  await expect.poll(() => readPixelSummary(page)).toMatchObject({
    status: 'blackout',
    isDark: true,
    blackout: true,
    previewBlackout: true,
  });
  expect(await page.evaluate(() => window.stageforgeProbe.showStateSummary().blackout)).toBe(false);
  const blackoutSummary = await readPixelSummary(page);
  for (const px of blackoutSummary.first8) {
    for (const entry of px.v) {
      expect(entry.endsWith('=0')).toBe(true);
    }
  }

  // Toggle Preview Blackout OFF -> asymmetric test colors immediately restore
  await modal.getByTestId('pixel-map-blackout-btn').click();
  await expect.poll(() => readPixelSummary(page)).toMatchObject({
    status: 'test-pattern',
    isDark: false,
    blackout: false,
    previewBlackout: false,
  });

  // Real operator blackout (Space) blacks out the preview pane with a read-only Show Blackout badge,
  // and clicking Preview Blackout CANNOT un-blackout live stage output!
  await modal.getByTestId('pixel-map-modal-close').click();
  await expect(modal).toBeHidden();
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => window.stageforgeProbe.showStateSummary().blackout)).toBe(true);
  await page.getByTestId('studio-av-pixel-map-preview-btn').click();
  await expect(modal).toBeVisible();
  await expect(modal.getByTestId('pixel-map-show-blackout-badge')).toBeVisible();
  await expect.poll(() => readPixelSummary(page)).toMatchObject({
    status: 'blackout',
    isDark: true,
    blackout: true,
    showBlackout: true,
  });
  await modal.getByTestId('pixel-map-blackout-btn').click();
  await modal.getByTestId('pixel-map-blackout-btn').click();
  expect(await page.evaluate(() => window.stageforgeProbe.showStateSummary().blackout)).toBe(true);
  await modal.getByTestId('pixel-map-modal-close').click();
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => window.stageforgeProbe.showStateSummary().blackout)).toBe(false);

  // 9. Save Show JSON -> verify v31 with pixelMaps intact
  const files = await openFilesDialog(page);
  const showJsonText = await downloadText(page, files.getByRole('button', { name: 'Save show JSON' }));
  const parsedShow = JSON.parse(showJsonText);
  expect(parsedShow.version).toBe(31);
  expect(parsedShow.stage?.av?.pixelMaps?.length).toBe(1);
  expect(parsedShow.stage.av.pixelMaps[0]).toMatchObject({
    cols: 4,
    rows: 2,
    startUniverse: 2,
    startChannel: 505,
    universeBoundaryRule: 'no-split-pixel',
    source: { kind: 'test-pattern' },
  });

  // 10. Open saved v31 show in Pitch Viewer -> Pixel-Map Preview controls strictly hidden!
  const viewerPage = await context.newPage();
  const viewerErrors = [];
  viewerPage.on('pageerror', (err) => viewerErrors.push(err.message));
  await viewerPage.goto('/?view&probe');
  await viewerPage.getByLabel('Open show in viewer').setInputFiles({
    name: 'av-pixel-map-v31.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(showJsonText, 'utf8'),
  });
  await expect(viewerPage.getByTestId('studio-av-pixel-map-preview-btn')).toHaveCount(0);
  await expect(viewerPage.getByTestId('av-pixel-map-preview-modal')).toHaveCount(0);
  await viewerPage.close();

  expect(errors).toEqual([]);
  expect(viewerErrors).toEqual([]);
});
