import { expect, test } from '@playwright/test';

const summary = page => page.getByLabel('Game controller guide', { exact: true });
const card = page => page.locator('.controller-card');
const button = (page, name) => page.getByRole('button', { name, exact: true });

async function installGamepad(page, id = null) {
  await page.addInitScript(id => {
    window.guidePadId = id;
    window.guideButtons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    Object.defineProperty(navigator, 'getGamepads', { value: () => window.guidePadId ? [{
      id: window.guidePadId, mapping: 'standard', index: 0, connected: true,
      axes: [0, 0, 0, 0], buttons: window.guideButtons, timestamp: performance.now(),
    }] : [] });
  }, id);
}

async function openStage(page) {
  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.rig)).toBe('function');
  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  if (await showDesk.isVisible()) await showDesk.click();
}

// The first row pairs the bottom face button with Play / pause.
const bottomFace = page => card(page).locator('dt').first();

test('the waiting guide remembers the selected button names across reloads', async ({ page }) => {
  await installGamepad(page);
  await openStage(page);
  await expect(summary(page)).toHaveAttribute('title', 'Game controller guide');
  await summary(page).click();
  await expect(card(page).locator('strong')).toHaveText('Game controller');
  await expect(bottomFace(page)).toHaveText('A');
  const picker = card(page).getByLabel('Button names');
  await expect(picker).toHaveValue('Xbox');
  await picker.selectOption('PlayStation');
  await expect(bottomFace(page)).toHaveText('✕');
  await expect(card(page).locator('dd').first()).toHaveText('Play / pause');
  await expect(bottomFace(page).getByRole('img', { name: 'Cross' })).toBeVisible();
  await page.reload();
  await summary(page).click();
  await expect(picker).toHaveValue('PlayStation');
  await expect(bottomFace(page)).toHaveText('✕');
});

test('connected names follow the pad identity and the bottom face button still plays and pauses', async ({ page }) => {
  const dualSenseId = 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)';
  await installGamepad(page, dualSenseId);
  await openStage(page);
  await summary(page).click();
  await expect(card(page).locator('p')).toHaveText('Connected: PlayStation controller');
  await expect(card(page).getByLabel('Button names')).toBeHidden();
  await expect(bottomFace(page)).toHaveText('✕');
  await expect(card(page).locator('dt')).toContainText(['L1 / R1', 'L2 / R2']);

  // Check the visible labels before playback can hide the HUD during the opening blackout.
  for (const [id, family, face, shoulders] of [
    ['Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)', 'Switch', 'B', 'L / R'],
    ['Xbox Wireless Controller', 'Xbox', 'A', 'LB / RB'],
    ['Wireless Controller', 'PlayStation', '✕', 'L1 / R1'],
    ['54c-9cc-Wireless Controller', 'PlayStation', '✕', 'L1 / R1'],
    ['054c-09cc-Sony Interactive Entertainment USB Gamepad', 'PlayStation', '✕', 'L1 / R1'],
    ['Wireless Controller Extended Gamepad', 'PlayStation', '✕', 'L1 / R1'],
    ['Wireless Controller (STANDARD GAMEPAD)', 'PlayStation', '✕', 'L1 / R1'],
    ['57e-200e-Joy-Con (L+R)', 'Switch', 'B', 'L / R'],
    ['057e-200e-Joy-Con (L+R)', 'Switch', 'B', 'L / R'],
    ['Joy-Con (L/R) Extended Gamepad', 'Switch', 'B', 'L / R'],
    ['Unidentified USB pad', 'Xbox', 'A', 'LB / RB'],
    [dualSenseId, 'PlayStation', '✕', 'L1 / R1'],
  ]) {
    await page.evaluate(id => { window.guidePadId = id; }, id);
    await expect(card(page).locator('p')).toHaveText(`Connected: ${family} controller`);
    await expect(bottomFace(page)).toHaveText(face);
    await expect(card(page).getByText(shoulders, { exact: true })).toBeVisible();
  }

  const pressBottom = pressed => page.evaluate(async pressed => {
    Object.assign(window.guideButtons[0], { pressed, value: Number(pressed) });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, pressed);
  await pressBottom(true);
  await expect(button(page, 'Pause')).toBeVisible({ timeout: 20_000 });
  await pressBottom(false);
  await pressBottom(true);
  await expect(page.getByRole('button', { name: /^(Resume demo|Play track|Play demo)$/ })).toBeVisible();
  await pressBottom(false);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
});

test.describe('on iPhone Chrome', () => {
  test.use({
    viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1',
  });

  const sizes = [[402, 874], [375, 667], [390, 425], [568, 320], [600, 360], [667, 375], [844, 390], [874, 402]];
  for (const [width, height] of sizes) {
    test(`the open guide fits at ${width}×${height} and clears the active demo and desk button`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height });
      await installGamepad(page);
      await openStage(page);
      await button(page, 'Play demo').click();
      const progress = page.locator('.demo-progress');
      await expect(progress).toBeVisible({ timeout: 20_000 });
      await page.evaluate(() => window.stageforgeProbe.seekTrack(40));
      await expect.poll(() => page.evaluate(() => window.stageforgeProbe.audioPlaybackTime())).toBeGreaterThanOrEqual(39.9);
      await summary(page).click();
      await expect(card(page).locator('p')).toContainText('On iPhone and iPad, pair it in Settings → Bluetooth.');
      await expect(button(page, 'Pause')).toBeVisible();

      const box = await card(page).boundingBox();
      const stage = await page.locator('.stage-viewport').boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(height <= 360 ? 48 : 80);
      expect(box.x).toBeGreaterThanOrEqual(stage.x);
      expect(box.x + box.width).toBeLessThanOrEqual(stage.x + stage.width);
      expect(box.y).toBeGreaterThanOrEqual(stage.y);
      expect(box.y + box.height).toBeLessThanOrEqual(stage.y + stage.height);
      for (const locator of [progress, page.locator('.apc-toggle'), summary(page)]) {
        await expect(locator).toBeVisible();
        const obstacle = await locator.boundingBox();
        expect(box.x < obstacle.x + obstacle.width && obstacle.x < box.x + box.width
          && box.y < obstacle.y + obstacle.height && obstacle.y < box.y + box.height).toBe(false);
      }
      expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
      if (width === 600 || width === 667) {
        await test.step('PlayStation and Switch labels fit without horizontal scrolling', async () => {
          const picker = card(page).getByLabel('Button names');
          for (const family of ['PlayStation', 'Switch']) {
            await picker.selectOption(family);
            await expect(picker).toHaveValue(family);
            expect(await card(page).evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
          }
        });
      }
      if (height < 874) {
        const scroll = await card(page).evaluate(element => {
          element.scrollTop = element.scrollHeight;
          return element.scrollTop;
        });
        expect(scroll).toBeGreaterThan(0);
        await expect(card(page).getByText('Auto-LD / cinema')).toBeInViewport();
        expect(await page.locator('.controller-guide').evaluate(element => element.scrollTop)).toBe(0);
        await card(page).evaluate(element => { element.scrollTop = 0; });
      }
      const path = testInfo.outputPath('controller-guide-iphone.png');
      await page.screenshot({ path });
      await testInfo.attach('iPhone controller guide during demo playback', { path, contentType: 'image/png' });

      if (width === 402) {
        await test.step('demo progress stays behind the open APC40 desk', async () => {
          await button(page, 'Show desk').click();
          const desk = page.locator('.apc-desk');
          await expect(desk).toBeVisible();
          await summary(page).click();
          await expect(card(page)).toBeVisible();
          const deskBox = await desk.boundingBox();
          const progressBox = await progress.boundingBox();
          const x = progressBox.x + progressBox.width / 2;
          const y = progressBox.y + progressBox.height / 2;
          expect(x).toBeGreaterThan(deskBox.x);
          expect(x).toBeLessThan(deskBox.x + deskBox.width);
          expect(y).toBeGreaterThan(deskBox.y);
          expect(y).toBeLessThan(deskBox.y + deskBox.height);
          // Include the non-interactive progress card in hit testing to check paint order.
          await progress.evaluate(element => { element.style.pointerEvents = 'auto'; });
          expect(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.apc-desk')),
            { x, y })).toBe(true);
        });
      }
    });
  }
});
