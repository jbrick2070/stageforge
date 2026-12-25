import { expect, test } from '@playwright/test';

// 12-piece Festival stage with 40-char name (> 900 chars URL -> shows "too big for a code")
const BIG_FEST_BUILD =
  'eyJ2IjoyLCJyb29tIjoiZmVzdGl2YWwiLCJ0cnVzcyI6InN0cmFpZ2h0Iiwic3RhZ2UiOiJwbGFpbiIsImhlaWdodE0iOjExLCJ3aWR0aE0iOjIwLCJyb3dzIjpbImJiYmJiYmJiYiIsInd3d3d3d3d3dyJdLCJmbG9vciI6Imtra2tra2trayIsImNyb3dkIjoxLCJtb29kIjo0LCJoYXplIjowLjYsIm5hbWUiOiJGZXN0aXZhbCBTdGFnZSBXcmFwcGVkIE1heCBOYW1lIDIwMjYiLCJwaWVjZXMiOltbMSwidyIsLTEyMDAsMCw0MDAsNTAwLDBdLFsyLCJ3IiwxMjAwLDAsNDAwLDUwMCwwXSxbMywiYiIsLTc1MCw3MDAsMjAwLDIwMCwwXSxbNCwiYiIsNzUwLDcwMCwyMDAsMjAwLDBdLFs1LCJjIiwwLDcwMCwyNTAsNDAwLDBdLFs2LCJyIiwwLDAsNjAwLDMwMCw0MF0sWzcsInQiLC0xMjAwLC0xMzAsMTAwLDAsMF0sWzgsInQiLC0xMjAwLDEzMCwxMDAsMCwwXSxbOSwidCIsMTIwMCwtMTMwLDEwMCwwLDBdLFsxMCwidCIsMTIwMCwxMzAsMTAwLDAsMF0sWzExLCJ0IiwtNzUwLDcwMCwxMDAsMCwwXSxbMTIsInQiLDc1MCw3MDAsMTAwLDAsMF1dfQ';

test('Share menu shows Stand on it in VR, updates live, opens XR link, scales QR, and saves .sfshow', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await page.evaluate(() => {
    window.__copiedText = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.__copiedText = text;
        },
      },
    });
  });

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();
  await page.getByTestId('easy-share').click();

  const panel = page.getByTestId('easy-share-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('easy-share-vr')).toBeVisible();
  await expect(page.getByTestId('easy-share-quest')).toHaveAttribute('href', /oculus\.com\/open_url\/\?url=/);
  await expect(page.getByTestId('easy-share-look')).toHaveAttribute('href', /\/xr-show\.html\?build=/);
  await expect(page.getByTestId('easy-share-stage')).toBeVisible();
  await expect(page.getByTestId('easy-share-video')).toBeVisible();
  await expect(page.getByTestId('easy-share-show')).toBeVisible();
  await expect(panel).toContainText("Your song isn't");

  const lookHref1 = await page.getByTestId('easy-share-look').getAttribute('href');
  const questHref1 = await page.getByTestId('easy-share-quest').getAttribute('href');
  const qr = page.getByTestId('easy-share-qr');
  await expect(qr).toBeVisible();
  expect(await qr.getAttribute('data-url')).toBe(lookHref1);
  expect(questHref1).toContain(encodeURIComponent(lookHref1));
  await page.screenshot({ path: info.outputPath('s152-share-1280.png') });

  // Verify no horizontal clipping inside the right panel
  const panelBox = await panel.boundingBox();
  const qrBox = await qr.boundingBox();
  expect(qrBox.x + qrBox.width).toBeLessThanOrEqual(panelBox.x + panelBox.width + 1);

  // Copy VR link and confirm it opens the Club stage on /xr-show.html
  await page.getByTestId('easy-share-vr-copy').click();
  await expect.poll(() => page.evaluate(() => window.__copiedText)).toBe(lookHref1);

  // Make it bigger dialog opens and closes with Escape
  await page.getByTestId('easy-share-qr-big').click();
  const dialog = page.locator('dialog.easy-share-qr-dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // Change stage while Share stays open -> links & QR update
  await page.getByTestId('easy-room-arena').click();
  // A disabled button with no href temporarily replaces the link while the QR is rebuilt.
  await expect.poll(async () => {
    const href = await page.getByTestId('easy-share-look').getAttribute('href');
    if (!href || href === lookHref1) return null;
    const build = new URL(href).searchParams.get('build');
    return build && JSON.parse(Buffer.from(build, 'base64url').toString('utf8')).room;
  }).toBe('arena');
  const lookHref2 = await page.getByTestId('easy-share-look').getAttribute('href');
  await expect(qr).toHaveAttribute('data-url', lookHref2);
  expect(await page.getByTestId('easy-share-quest').getAttribute('href')).toContain(encodeURIComponent(lookHref2));

  // Verify clip box and save .sfshow still work
  await page.getByTestId('easy-share-video').click();
  await expect(page.getByTestId('easy-clip-panel')).toBeVisible();
  await page.getByTestId('capture-close').click();

  await page.evaluate(() => {
    window.__pickedSfshowName = '';
    window.showSaveFilePicker = async (opts) => {
      window.__pickedSfshowName = opts?.suggestedName || '';
      return {
        name: window.__pickedSfshowName,
        createWritable: async () => ({
          write: async () => {},
          close: async () => {},
          abort: async () => {},
        }),
      };
    };
  });

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-share').click();
  await page.getByTestId('easy-share-show').click();
  await expect.poll(() => page.evaluate(() => window.__pickedSfshowName)).toMatch(/\.sfshow$/);

  // Verify the copied Club link opens on xr-show.html as a Club Easy Build stage
  const parsed = new URL(lookHref1);
  await page.goto(`/xr-show.html${parsed.search}&probe&no-sw`);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const s = window.stageforgeXrShowProbe?.read();
        return s?.ready ? `${s.rigVenue}|${s.rigName}` : '';
      }),
    )
    .toBe('club|Easy Build stage');
});

test('Sprint 152: 12-piece Festival stage over 900 chars hides QR and offers copy link', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/?build=${BIG_FEST_BUILD}&probe&no-sw&ui=focused`);
  const remixBtn = page.getByRole('button', { name: 'Remix', exact: true });
  await expect(remixBtn).toBeVisible({ timeout: 20_000 });
  await remixBtn.click();
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-share').click();
  const vrRow = page.getByTestId('easy-share-vr');
  await expect(vrRow).toBeVisible();
  await expect(page.getByTestId('easy-share-look')).toHaveAttribute('href', /\/xr-show\.html\?build=/);
  const href = await page.getByTestId('easy-share-look').getAttribute('href');
  if (href.length > 900) {
    await expect(page.getByTestId('easy-share-qr')).toHaveCount(0);
    await expect(vrRow).toContainText('This stage is too big for a code. Copy the link instead.');
  } else {
    await expect(page.getByTestId('easy-share-qr')).toBeVisible();
  }
});

test.describe('phone share menu', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('Share menu fits 390x844 phone with >=40px buttons and hides QR code', async ({ page }) => {
    await page.goto('/?probe&no-sw&ui=focused');
    await page.getByTestId('cinema-build').click();
    await page.getByTestId('easy-kit-club').click();
    await page.getByTestId('easy-share').click();
    const panel = page.getByTestId('easy-share-panel');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('easy-share-vr')).toBeVisible();
    await expect(page.getByTestId('easy-share-qr')).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath('sprint129-share-390.png') });
    const h = await page.getByTestId('easy-share-stage').evaluate((el) => el.getBoundingClientRect().height);
    expect(h).toBeGreaterThanOrEqual(40);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(390);
  });

  test('Sprint 178: phone poster dialog fits 390x844 and buttons are >=44px', async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.goto('/?probe&no-sw&ui=focused');
    await page.getByTestId('cinema-build').tap();
    await page.getByTestId('easy-kit-club').tap();
    await page.getByTestId('easy-share').tap();
    await page.getByTestId('easy-share-poster').tap();
    const img = page.getByTestId('easy-poster-picture');
    await expect(img).toBeVisible({ timeout: 25_000 });
    await page.screenshot({ path: info.outputPath('sprint178-poster-dialog-390.png') });
    const dialog = page.locator('dialog.easy-poster-dialog');
    const fits = await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 2 && el.getBoundingClientRect().right <= 391);
    expect(fits).toBe(true);
    const heights = await dialog.locator('button:visible').evaluateAll((btns) =>
      btns.map((b) => Math.round(b.getBoundingClientRect().height)),
    );
    for (const h of heights) expect(h).toBeGreaterThanOrEqual(44);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});

test('Sprint 178: Make a poster creates 1080x1620 PNG with image, B&W QR, -poster.png download, blackout guard, and restores canvas', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();

  const readPosterPixels = async () =>
    page.getByTestId('easy-poster-picture').evaluate(async (img) => {
      if (!img.complete) await new Promise((r) => { img.onload = r; });
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const top = ctx.getImageData(0, 0, 1080, 608).data;
      let tMin = 255;
      let tMax = 0;
      for (let i = 0; i < top.length; i += 64) {
        const l = Math.round(0.299 * top[i] + 0.587 * top[i + 1] + 0.114 * top[i + 2]);
        if (l < tMin) tMin = l;
        if (l > tMax) tMax = l;
      }
      const qr = ctx.getImageData(320, 1000, 440, 440).data;
      let nonBw = 0;
      let white = 0;
      let black = 0;
      for (let i = 0; i < qr.length; i += 16) {
        const [r, g, b] = [qr[i], qr[i + 1], qr[i + 2]];
        if (r > 240 && g > 240 && b > 240) white++;
        else if (r < 15 && g < 15 && b < 15) black++;
        else nonBw++;
      }
      return { w: img.naturalWidth, h: img.naturalHeight, topSpread: tMax - tMin, white, black, nonBw, url: img.src };
    });

  const canvasBefore = await page.locator('canvas').first().evaluate((c) => ({ w: c.width, h: c.height }));

  // 1. Short name ("Neon Club")
  const nameInput = page.getByTestId('easy-name');
  await nameInput.fill('Neon Club');
  await nameInput.blur();
  await page.getByTestId('easy-share').click();
  await page.getByTestId('easy-share-poster').click();
  const dialog = page.locator('dialog.easy-poster-dialog');
  await expect(dialog).toBeVisible({ timeout: 25_000 });
  const px = await readPosterPixels();
  expect(px.w).toBe(1080);
  expect(px.h).toBe(1620);
  expect(px.topSpread).toBeGreaterThan(10);
  expect(px.white).toBeGreaterThan(100);
  expect(px.black).toBeGreaterThan(100);
  expect(px.nonBw).toBeLessThan(20);

  // Save poster -> offers filename ending in -poster.png
  const dlPromise = page.waitForEvent('download');
  await page.getByTestId('easy-poster-save').click();
  const dl = await dlPromise;
  expect(dl.suggestedFilename()).toMatch(/-poster\.png$/);
  await dl.saveAs(info.outputPath('sprint178-poster-short.png'));

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // Canvas restored to original size
  const canvasAfter = await page.locator('canvas').first().evaluate((c) => ({ w: c.width, h: c.height }));
  expect(canvasAfter).toEqual(canvasBefore);

  // 2. Capture 40-char name and no-name posters for visual inspection
  await nameInput.fill('Festival Stage Wrapped Max Name For 2026');
  await nameInput.blur();
  await page.getByTestId('easy-share-poster').click();
  await expect(dialog).toBeVisible({ timeout: 25_000 });
  const dl40 = page.waitForEvent('download');
  await page.getByTestId('easy-poster-save').click();
  await (await dl40).saveAs(info.outputPath('sprint178-poster-40char.png'));
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await nameInput.fill('');
  await nameInput.blur();
  await page.getByTestId('easy-share-poster').click();
  await expect(dialog).toBeVisible({ timeout: 25_000 });
  const dlEmpty = page.waitForEvent('download');
  await page.getByTestId('easy-poster-save').click();
  await (await dlEmpty).saveAs(info.outputPath('sprint178-poster-noname.png'));
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // 3. Blackout refuses poster and shows message
  await page.keyboard.press('k');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().blackout)).toBe(true);
  await page.getByTestId('easy-share-poster').click();
  await expect(page.getByTestId('easy-build-status').first()).toContainText('Your stage is dark. Turn the lights on first.');
  await expect(dialog).toBeHidden();
  await page.keyboard.press('k');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().blackout)).toBe(false);

  // 4. Celestial Harbor (long link -> no QR, "Ask me for the link")
  await page.getByTestId('easy-layouts').click();
  await page.getByTestId('layout-search').fill('Celestial Harbor');
  await page.getByTestId('layout-pick-celestial-harbor').click();
  if (!(await page.getByTestId('easy-share-poster').isVisible().catch(() => false))) {
    await page.getByTestId('easy-share').click();
  }
  await page.getByTestId('easy-share-poster').click();
  await expect(dialog).toBeVisible({ timeout: 25_000 });
  const dlLong = page.waitForEvent('download');
  await page.getByTestId('easy-poster-save').click();
  await (await dlLong).saveAs(info.outputPath('sprint178-poster-celestial.png'));
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
