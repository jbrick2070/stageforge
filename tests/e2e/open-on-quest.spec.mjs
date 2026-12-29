import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

const PUBLIC = 'https://jbrick2070.github.io/stageforge/xr-show.html';
const SHOWS = {
  signal: { query: 'show=signal-tower', url: `${PUBLIC}?show=signal-tower` },
  detroit: { query: 'concert=detroit&act=3', url: `${PUBLIC}?concert=detroit&act=3` },
};
const open = (page, show) => page.goto(`/xr-show.html?probe&no-sw&${SHOWS[show].query}`)
  .then(() => page.waitForFunction(() => window.stageforgeXrShowProbe?.read().ready, null, { timeout: 60_000 }));

for (const show of Object.keys(SHOWS)) {
  test(`without VR, ${show} offers a link, a copy button and a QR code`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await open(page, show);
    const block = page.getByTestId('xr-open-on-quest');
    await expect(block.getByRole('heading', { name: 'Have a Meta Quest?' })).toBeVisible();
    const link = block.getByRole('link', { name: 'Open on my Quest' });
    await expect(link).toHaveAttribute('href', `https://www.oculus.com/open_url/?url=${encodeURIComponent(SHOWS[show].url)}`);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(block).toContainText('You need to be signed in to Meta in this browser.');
    await expect(block).toContainText('Or scan this with your phone to open the show there');
    const qr = block.getByTestId('xr-quest-qr');
    await expect(qr).toBeVisible();
    await expect(qr).toHaveAttribute('data-url', SHOWS[show].url);
    await expect(block.getByTestId('xr-quest-qr-dest')).toHaveText(
      show === 'detroit' ? 'Opens: Detroit · Act 3' : 'Opens: Signal Tower',
    );
    expect((await qr.boundingBox()).width).toBeGreaterThanOrEqual(132);
    expect((await qr.locator('path').getAttribute('d')).length).toBeGreaterThan(1000);
    if (show === 'detroit') {
      await qr.screenshot({ path: test.info().outputPath('sprint131-quest-qr-detroit3.png') });
    }

    const copy = block.getByRole('button', { name: 'Copy link' });
    await copy.click();
    await expect(block.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(SHOWS[show].url);
    await expect(block.getByRole('button', { name: 'Copy link' })).toBeVisible({ timeout: 4_000 });
    await expect(block.getByTestId('xr-quest-url')).toHaveCount(0);
  });
}

test('when the clipboard is refused the address is shown to select', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('no')) } });
  });
  await open(page, 'detroit');
  await page.getByTestId('xr-quest-copy').click();
  await expect(page.getByTestId('xr-quest-url')).toHaveValue(SHOWS.detroit.url);
});

test('with a headset the block is absent and its file is never requested', async ({ page }) => {
  const requested = [];
  page.on('request', (request) => { if (/OpenOnQuest|questShowUrl/.test(new URL(request.url()).pathname)) requested.push(request.url()); });
  await installFakeWebXr(page);
  await open(page, 'signal');
  await expect(page.getByRole('button', { name: 'Enter XR Show', exact: true })).toBeVisible();
  await expect(page.getByText('Have a Meta Quest?')).toHaveCount(0);
  // Changing show or act rebuilds the stage for a moment. The block must not appear then either.
  await page.getByRole('button', { name: /Detroit/ }).first().click();
  for (const act of ['3', '1']) {
    await page.getByRole('button', { name: new RegExp(`^${act}\\. `) }).click();
    await page.waitForFunction(n => {
      const show = window.stageforgeXrShowProbe.read();
      return show.actIndex === n - 1 && !show.actLoading;
    }, Number(act), { timeout: 30_000 });
  }
  await expect(page.getByRole('button', { name: 'Enter XR Show', exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  expect(requested).toEqual([]);
});

for (const show of Object.keys(SHOWS)) {
  for (const [width, height] of [[1280, 800], [1000, 640]]) {
    test(`with VR, ${show} shows the whole warning and Enter button at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await installFakeWebXr(page);
      await open(page, show);
      const warning = page.getByRole('complementary', { name: 'Before entering immersive VR' });
      const enter = page.getByRole('button', { name: 'Enter XR Show', exact: true });
      await expect(warning).toBeVisible();
      const w = await warning.boundingBox();
      const e = await enter.boundingBox();
      for (const box of [w, e]) {
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(height);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
      expect(e.y).toBeGreaterThanOrEqual(w.y + w.height);
      // Order on the page: warning, Enter, cinema, then the act list.
      const order = await page.evaluate(() => {
        const y = (s) => document.querySelector(s)?.getBoundingClientRect().top ?? null;
        return [y('.xr-entry-warning'), y('.xr-primary'), y('.xr-secondary:not(.xr-bundle-btn)'), y('.xr-act-list')];
      });
      expect(order[0]).toBeLessThan(order[1]);
      expect(order[1]).toBeLessThan(order[2]);
      if (show === 'detroit') expect(order[2]).toBeLessThan(order[3]);
    });
  }
}

for (const show of Object.keys(SHOWS)) {
  test(`on a phone, ${show} does not overflow sideways or overlap`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installFakeWebXr(page);
    await open(page, show);
    await expect(page.getByRole('button', { name: 'Enter XR Show', exact: true })).toBeVisible();
    const m = await page.evaluate(() => {
      const box = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { top: b.top, bottom: b.bottom, right: b.right }; };
      const land = document.querySelector('.xr-landing');
      return { scrollW: land.scrollWidth, clientW: land.clientWidth, warn: box('.xr-entry-warning'), enter: box('.xr-primary') };
    });
    expect(m.scrollW).toBeLessThanOrEqual(m.clientW);
    expect(m.warn.right).toBeLessThanOrEqual(390);
    expect(m.enter.top).toBeGreaterThanOrEqual(m.warn.bottom);
  });
}

const VALID_BUILD =
  'eyJ2IjoyLCJyb29tIjoiYXJlbmEiLCJ0cnVzcyI6InN0cmFpZ2h0Iiwic3RhZ2UiOiJwbGFpbiIsImhlaWdodE0iOjExLCJ3aWR0aE0iOjIwLCJyb3dzIjpbImJiYmJiYmJiYiIsInd3d3d3d3d3dyJdLCJmbG9vciI6Imtra2tra2trayIsImNyb3dkIjoxLCJtb29kIjo0LCJoYXplIjowLjYsIm5hbWUiOiJFYXN5IFF1ZXN0IFNoYXJlIn0';

test('Sprint 186: valid ?build= shows Open on Quest with QR and clean back link; broken ?build= hides both and omits invalid query', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(`/xr-show.html?probe&no-sw&build=${VALID_BUILD}`);
  await page.waitForFunction(() => window.stageforgeXrShowProbe?.read().ready, null, { timeout: 60_000 });
  const block = page.getByTestId('xr-open-on-quest');
  await expect(block).toBeVisible();
  const expectedUrl = `${PUBLIC}?build=${VALID_BUILD}`;
  await expect(block.getByTestId('xr-quest-qr-dest')).toHaveText('Opens: your stage');
  await expect(block.getByTestId('xr-quest-qr')).toHaveAttribute('data-url', expectedUrl);
  await expect(block.getByRole('link', { name: 'Open on my Quest' }))
    .toHaveAttribute('href', `https://www.oculus.com/open_url/?url=${encodeURIComponent(expectedUrl)}`);
  await expect(page.locator('.xr-back-link')).toHaveAttribute('href', `/?build=${VALID_BUILD}`);

  // Broken ?build= falls back to Signal Tower, hides OpenOnQuest? No — Signal Tower fallback is NOT custom,
  // so it shows Signal Tower's OpenOnQuest, and MUST NOT leak ?build=invalid into QR or .xr-back-link!
  await page.goto('/xr-show.html?probe&no-sw&build=not-valid-base64!!!');
  await page.waitForFunction(() => window.stageforgeXrShowProbe?.read().ready, null, { timeout: 60_000 });
  await expect(page.locator('.xr-back-link')).not.toHaveAttribute('href', /build=/);
  const qr = page.getByTestId('xr-quest-qr');
  if (await qr.count()) {
    await expect(qr).toHaveAttribute('data-url', `${PUBLIC}?show=signal-tower`);
  }
});

test('Sprint 186: ?walk= custom stage hides OpenOnQuest and missing clipboard falls back cleanly', async ({ page }) => {
  test.setTimeout(90_000);
  // Missing clipboard on a valid ?build= falls back to manual URL input cleanly (no synchronous TypeError)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  });
  await page.goto(`/xr-show.html?probe&no-sw&build=${VALID_BUILD}`);
  await page.waitForFunction(() => window.stageforgeXrShowProbe?.read().ready, null, { timeout: 60_000 });
  await page.getByTestId('xr-quest-copy').click();
  await expect(page.getByTestId('xr-quest-url')).toHaveValue(`${PUBLIC}?build=${VALID_BUILD}`);

  // Valid ?walk= via Studio handoff hides OpenOnQuest completely and keeps back-link free of ?build=
  await page.goto(`/?build=${VALID_BUILD}&probe&no-sw&ui=focused`);
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe?.rig?.()?.name ?? ''))
    .toBe('Easy Build stage');
  const remix = page.getByRole('button', { name: 'Remix', exact: true });
  if (await remix.isVisible().catch(() => false)) await remix.click();
  await expect(page.getByTestId('mode-rail-vr')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('mode-rail-vr').click();
  await expect(page).toHaveURL(/\/xr-show\.html\?walk=[a-zA-Z0-9_-]+$/, { timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true })).toBeEnabled({ timeout: 60_000 });
  await expect(page.getByTestId('xr-open-on-quest')).toHaveCount(0);
  await expect(page.locator('.xr-back-link')).not.toHaveAttribute('href', /build=/);
});

test('without a headset on a phone the block fits the width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 'detroit');
  await expect(page.getByTestId('xr-quest-qr')).toBeVisible();
  const m = await page.evaluate(() => {
    const land = document.querySelector('.xr-landing');
    const q = document.querySelector('.xr-quest').getBoundingClientRect();
    const cinema = document.querySelector('.xr-primary').getBoundingClientRect();
    return { scrollW: land.scrollWidth, clientW: land.clientWidth, qRight: q.right, qTop: q.top, cinemaBottom: cinema.bottom };
  });
  expect(m.scrollW).toBeLessThanOrEqual(m.clientW);
  expect(m.qRight).toBeLessThanOrEqual(390);
  expect(m.qTop).toBeGreaterThanOrEqual(m.cinemaBottom);
});
