import { expect, test } from '@playwright/test';

async function openHelpAndClick(page, chapterName, buttonName, fromCinema = false) {
  if (fromCinema) {
    await page.locator('.cinema-tools').getByRole('button', { name: 'Help and tutorial' }).click();
  } else {
    await page.locator('.transport-tools').getByRole('button', { name: 'Help and tutorial' }).click();
  }
  const dialog = page.getByRole('dialog', { name: 'StageForge 3D · Interactive Guide' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('navigation', { name: 'Tutorial chapters' }).getByRole('button', { name: chapterName }).click();
  await dialog.getByRole('button', { name: buttonName }).click();
  await expect(dialog).toBeHidden();
}

test('focused mode defaults for real users, exposes Build·Light·Walk in VR, opens every Pro Tool, and persists toolbar toggle @safety', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    window.sessionStorage.setItem('stageforge.ldiSplashDismissed.v1', '1');
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const header = page.locator('header.stage-transport');
  await expect(header).toHaveAttribute('data-ui-density', 'focused');

  // Mode rail: Build · Light · Walk in VR
  const rail = page.getByTestId('studio-mode-rail');
  await expect(rail).toBeVisible();
  await expect(rail.getByTestId('mode-rail-build')).toBeVisible();
  await expect(rail.getByTestId('mode-rail-light')).toBeVisible();
  const vrLink = rail.getByTestId('mode-rail-vr');
  await expect(vrLink).toBeVisible();
  await expect(vrLink).toHaveAttribute('href', /(?:^|\/)xr-show\.html$/);

  // Core always-visible controls
  await expect(page.getByRole('button', { name: 'Show files', exact: true })).toBeVisible();
  await expect(page.getByLabel('Camera view')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo document edit' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Redo document edit' })).toBeVisible();

  // Help MUST remain the last child of .transport-tools
  const lastChildLabel = await header.locator('.transport-tools > :last-child').getAttribute('aria-label');
  expect(lastChildLabel).toBe('Help and tutorial');

  // Pro tools are tucked away until Pro Tools & I/O is opened
  await expect(page.getByRole('button', { name: 'DMX monitor', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Rig builder', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show control', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Gear, cost and crew', exact: true })).toHaveCount(0);

  // Clicking Build opens Easy Build, and Stage designer opens from there cleanly
  await rail.getByTestId('mode-rail-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await page.getByTestId('easy-build-pro-designer').click();
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  await expect(designer).toBeVisible();
  await designer.getByRole('button', { name: 'Close designer' }).click();
  await expect(designer).toBeHidden();

  // Clicking Light keeps focus on lighting desk
  await rail.getByTestId('mode-rail-light').click();

  // Open every Pro Tool from Pro Tools & I/O menu
  const openProMenu = async () => {
    await page.getByTestId('pro-tools-toggle').click();
    const menu = page.getByTestId('pro-tools-menu');
    await expect(menu).toBeVisible();
    return menu;
  };

  // 1. Rig builder
  let menu = await openProMenu();
  await menu.getByRole('button', { name: 'Rig builder', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Rig builder' })).toBeVisible();
  await page.getByRole('button', { name: 'Close rig builder' }).click();

  // 2. DMX monitor
  menu = await openProMenu();
  await menu.getByRole('button', { name: 'DMX monitor', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'DMX monitor' })).toBeVisible();
  await page.getByRole('button', { name: 'Close DMX monitor' }).click();

  // 3. Show control
  menu = await openProMenu();
  await menu.getByRole('button', { name: 'Show control', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Show control' })).toBeVisible();
  await page.getByRole('button', { name: 'Close show control' }).click();

  // 4. Gear, cost and crew
  menu = await openProMenu();
  await menu.getByRole('button', { name: 'Gear, cost and crew', exact: true }).click();
  const costDialog = page.getByRole('dialog', { name: /Gear & Production/i });
  await expect(costDialog).toBeVisible();
  await costDialog.getByRole('button', { name: /Close/i }).first().click();
  await expect(costDialog).toBeHidden();

  // 5. Pre-flight
  menu = await openProMenu();
  await menu.getByTestId('topbar-preflight-badge').click();
  const preflight = page.getByRole('dialog', { name: /Pre-flight/i });
  await expect(preflight).toBeVisible();
  await preflight.getByRole('button', { name: 'Close pre-flight check' }).click();
  await expect(preflight).toBeHidden();

  // 6. Measure overlay
  menu = await openProMenu();
  await menu.getByTestId('topbar-measure-toggle').click();
  await expect(page.getByTestId('measure-panel')).toBeVisible();
  await page.getByRole('button', { name: 'Close measure overlay' }).click();
  await expect(page.getByTestId('measure-panel')).toBeHidden();

  // 7. Auto-LD toggle & Cinema mode
  menu = await openProMenu();
  await menu.getByRole('button', { name: 'Auto-LD', exact: true }).click();
  await menu.getByRole('button', { name: 'Cinema mode', exact: true }).click();
  await expect(page.locator('.cinema-tools')).toBeVisible();
  await page.locator('.cinema-tools').getByRole('button', { name: 'Show desk' }).click();
  await expect(header).toBeVisible();

  // 8. Switch Focused -> Full toolbar and verify localStorage persistence across reload, then switch back
  menu = await openProMenu();
  await menu.getByTestId('switch-full-toolbar').click();
  await expect(header).toHaveAttribute('data-ui-density', 'full');
  await expect(page.getByRole('button', { name: 'DMX monitor', exact: true })).toBeVisible();

  await page.reload();
  await expect(header).toHaveAttribute('data-ui-density', 'full');

  await page.getByTestId('display-settings-toggle').click();
  await page.getByTestId('ui-density-select').selectOption('focused');
  await page.keyboard.press('Escape');
  await expect(header).toHaveAttribute('data-ui-density', 'focused');
});

test('all 14 Help Tutorial launchers work cleanly in focused mode @safety', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?ui=focused');

  await expect(page.locator('header.stage-transport')).toHaveAttribute('data-ui-density', 'focused');

  // 1. playDemo (must run on untouched idle Signal Tower while demoEligible is true)
  await openHelpAndClick(page, '4. Play!', 'Play demo now');
  await expect(page.locator('[data-help-play="true"]')).toContainText(/Pause|Loading/i);

  // 2. enterCinema
  await openHelpAndClick(page, '4. Play!', 'Enter Cinema');
  await expect(page.locator('.cinema-tools')).toBeVisible();

  // 3. openDesk (from cinema Help)
  await openHelpAndClick(page, '4. Play!', 'Show Desk', true);
  await expect(page.locator('header.stage-transport')).toBeVisible();
  await expect(page.locator('header.stage-transport')).toHaveAttribute('data-ui-density', 'focused');

  // 4. stageDesigner
  await openHelpAndClick(page, '1. Build your rig', 'Open Stage Designer');
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  await expect(designer).toBeVisible();
  await designer.getByRole('button', { name: 'Close designer' }).click();

  // 5. rigBuilder
  await openHelpAndClick(page, '1. Build your rig', 'Open Rig Builder');
  await expect(page.getByRole('complementary', { name: 'Rig builder' })).toBeVisible();
  await page.getByRole('button', { name: 'Close rig builder' }).click();

  // 6. importMvr
  await openHelpAndClick(page, '1. Build your rig', 'Import MVR / Show');
  const filesDialog = page.getByRole('dialog', { name: 'Show files' });
  await expect(filesDialog).toBeVisible();
  await filesDialog.getByRole('button', { name: 'Close show files' }).click();

  // 7. audioSettings
  await openHelpAndClick(page, '2. Build your show', 'Open Audio Settings');
  await expect(page.locator('#sound-settings')).toBeVisible();
  await page.keyboard.press('Escape');

  // 8. cueList
  await openHelpAndClick(page, '2. Build your show', 'Open Cue List');
  const cueDialog = page.getByRole('dialog', { name: 'Edit cue list' });
  await expect(cueDialog).toBeVisible();
  await cueDialog.getByRole('button', { name: /Close/i }).first().click();
  await expect(cueDialog).toBeHidden();

  // 9. apcDesk
  await openHelpAndClick(page, '3. Configure your controls', 'Open APC40 Desk');
  await expect(page.locator('.apc-desk')).toBeVisible();
  await page.locator('.apc-bar > .apc-toggle').click();
  await expect(page.locator('.apc-desk')).toBeHidden();

  // 10. showControl
  await openHelpAndClick(page, '3. Configure your controls', 'Open Show Control');
  await expect(page.getByRole('complementary', { name: 'Show control' })).toBeVisible();
  await page.getByRole('button', { name: 'Close show control' }).click();

  // 11. dmxMonitor
  await openHelpAndClick(page, '3. Configure your controls', 'Open DMX Monitor');
  await expect(page.getByRole('complementary', { name: 'DMX monitor' })).toBeVisible();
  await page.getByRole('button', { name: 'Close DMX monitor' }).click();

  // 12. preflight
  await openHelpAndClick(page, '4. Play!', 'Open Pre-Flight');
  const preflightDialog = page.getByRole('dialog', { name: /Pre-flight/i });
  await expect(preflightDialog).toBeVisible();
  await preflightDialog.getByRole('button', { name: 'Close pre-flight check' }).click();
  await expect(preflightDialog).toBeHidden();

  // 13. paperwork
  await openHelpAndClick(page, '4. Play!', 'Open Paperwork');
  const costDialog = page.getByRole('dialog', { name: /Gear & Production/i });
  await expect(costDialog).toBeVisible();
  await costDialog.getByRole('button', { name: /Close/i }).first().click();

  // 14. showFiles
  await openHelpAndClick(page, '4. Play!', 'Show Files & Exports');
  await expect(filesDialog).toBeVisible();
  await filesDialog.getByRole('button', { name: 'Close show files' }).click();
});

test('focused TopBar fits 1280x800 desktop and 375x667 phone with zero horizontal overflow', async ({ page }) => {
  for (const vp of [{ width: 1280, height: 800 }, { width: 375, height: 667 }]) {
    await page.setViewportSize(vp);
    await page.goto('/?ui=focused');
    const header = page.locator('header.stage-transport');
    await expect(header).toHaveAttribute('data-ui-density', 'focused');

    const metrics = await page.evaluate(() => {
      const h = document.querySelector('header.stage-transport');
      const last = h?.querySelector('.transport-tools > :last-child');
      return {
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        headerOverflow: h ? h.scrollWidth - h.clientWidth : 999,
        lastRight: last ? last.getBoundingClientRect().right : 999,
        lastLabel: last?.getAttribute('aria-label') ?? '',
      };
    });
    expect(metrics.docOverflow).toBeLessThanOrEqual(1);
    expect(metrics.headerOverflow).toBeLessThanOrEqual(1);
    expect(metrics.lastRight).toBeLessThanOrEqual(vp.width + 1);
    expect(metrics.lastLabel).toBe('Help and tutorial');

    // Open Pro Tools & I/O popover and verify it fits inside viewport too
    await page.getByTestId('pro-tools-toggle').click();
    const menu = page.getByTestId('pro-tools-menu');
    await expect(menu).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox).not.toBeNull();
    expect(menuBox.x).toBeGreaterThanOrEqual(0);
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(vp.width + 1);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  }
});
