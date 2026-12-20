import { expect, test } from '@playwright/test';

const PRO_ON_PHONE_NOTICE =
  'Pro tools need a bigger screen. Use a tablet or computer for stage design, rigging and output.';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function installMockOutput(page) {
  await page.addInitScript(() => {
    let notify;
    window.mockDmxDisableCount = 0;
    let status = {
      enabled: false, state: 'idle', protocol: 'sacn', iface: '127.0.0.1', rateHz: 40,
      measuredHz: 40, packetsSent: 0, degraded: false, lastError: null, universes: [1, 2], nodes: [],
    };
    window.stageforgeDesktop = {
      onRigCommand: () => () => {},
      onDmxStatus: listener => { notify = listener; return () => { notify = undefined; }; },
      dmxControl: async ({ type, authority }) => {
        if (type === 'listInterfaces') {
          return [{ name: 'Loopback', address: '127.0.0.1', netmask: '255.0.0.0', broadcast: null, internal: true }];
        }
        if (type === 'enable') status = { ...status, authority, enabled: true, state: 'running' };
        if (type === 'disable') {
          window.mockDmxDisableCount++;
          status = { ...status, enabled: false, state: 'idle' };
        }
        return status;
      },
      outputClaim: async () => ({ ok: true, reason: null }),
      sendDmxFrame: () => true,
      sendDmxHeartbeat: () => true,
    };
    window.simulateOutputHeartbeatTimeout = () => {
      status = { ...status, enabled: false, state: 'idle', lastStopReason: 'heartbeat-timeout', stopEventId: 1 };
      notify?.(status);
    };
  });
}

async function armOnlyMockOutput(page, { reusePreflight = false } = {}) {
  await button(page, 'DMX monitor').click();
  if (await page.getByTestId('dmx-advanced-details').getAttribute('open') === null) {
    await page.getByTestId('dmx-advanced-summary').click();
  }
  if (!reusePreflight) {
    await page.getByTestId('dmx-open-preflight').click();
    const preflight = page.getByTestId('preflight-panel');
    await preflight.getByTestId('preflight-run-check').click();
    for (const checkbox of await preflight.locator('input[data-testid^="preflight-ack-"], input[data-testid^="preflight-laser-inhibit-"]').all()) {
      await checkbox.check();
    }
    await expect(preflight.getByTestId('preflight-eligibility')).toContainText('Eligible to arm');
    await button(preflight, 'Done').click();
  }
  const arm = page.getByTestId('dmx-output-arm');
  await expect(arm).toBeEnabled();
  await arm.click();
}

async function goLiveMockOutput(page) {
  await page.getByTestId('dmx-output-go-live').click();
  await expect(page.getByTestId('live-dmx-badge')).toBeVisible();
  await button(page, 'Close DMX monitor').click();
}

test.describe('phone Pro gate', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('a phone never shows a Pro door @safety', async ({ page }, info) => {
    page.on('dialog', (dialog) => dialog.accept());
    await installMockOutput(page);
    await page.addInitScript(() => {
      window.localStorage.setItem('stageforge.uiDensity.v1', 'full');
    });

    await page.goto('/?probe&ui=full');
    await page.getByTitle('Show desk (H)', { exact: true }).tap();

    const header = page.locator('header.stage-transport');
    await expect(header).toHaveAttribute('data-ui-density', 'focused');
    const railIds = await header.locator('[data-testid^="mode-rail-"]').evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-testid')),
    );
    expect(railIds).toEqual([
      'mode-rail-watch',
      'mode-rail-light',
      'mode-rail-build',
      'mode-rail-vr',
    ]);

    for (const id of [
      'mode-rail-pro',
      'mode-rail-easy',
      'pro-tools-toggle',
      'topbar-preflight-badge',
      'topbar-measure-toggle',
    ]) {
      await expect(page.getByTestId(id)).toHaveCount(0);
    }
    for (const name of [
      'Rig builder',
      'DMX monitor',
      'PosiStageNet tracking',
      'Gear, cost and crew',
      'Show control',
      'Design stage',
      'Views',
    ]) {
      await expect(button(page, name)).toHaveCount(0);
    }

    const autoLd = page.getByTestId('phone-auto-ld');
    await expect(autoLd).toBeVisible();
    const autoLdBox = await autoLd.boundingBox();
    expect(autoLdBox).not.toBeNull();
    expect(autoLdBox.width).toBeGreaterThanOrEqual(44);
    expect(autoLdBox.height).toBeGreaterThanOrEqual(44);
    const initialPressed = await autoLd.getAttribute('aria-pressed');
    await autoLd.tap();
    await expect(autoLd).toHaveAttribute('aria-pressed', initialPressed === 'true' ? 'false' : 'true');

    const playBtn = button(page, 'Play demo');
    const layoutMetrics = await playBtn.evaluate((control) => {
      const hdr = control.closest('header.stage-transport');
      const h1 = hdr.querySelector('.transport-brand h1');
      return {
        playLeft: control.getBoundingClientRect().left,
        h1Right: h1.getBoundingClientRect().right,
        headerHeight: hdr.getBoundingClientRect().height,
      };
    });
    expect(layoutMetrics.playLeft).toBeGreaterThanOrEqual(layoutMetrics.h1Right);
    expect(layoutMetrics.headerHeight).toBeLessThanOrEqual(215);

    await page.screenshot({ path: info.outputPath('phone-gate-390.png') });

    // Display settings must hide ui-density-select on phone
    const displayToggle = button(page, 'Display and safety settings');
    await displayToggle.tap();
    const displayDialog = page.getByRole('dialog', { name: 'Display and safety settings' });
    await expect(displayDialog).toBeVisible();
    await expect(displayDialog.getByTestId('ui-density-select')).toHaveCount(0);
    await displayToggle.tap();
    await expect(displayDialog).toBeHidden();

    // Easy Build hides Stage designer on both starter picker and loaded kit
    await page.getByTestId('mode-rail-build').tap();
    await expect(page.getByTestId('easy-build-pro-designer')).toHaveCount(0);
    await page.getByTestId('easy-kit-club').tap();
    await expect(page.getByTestId('easy-build-sheet')).toBeVisible();
    await expect(page.getByTestId('easy-build-pro-designer')).toHaveCount(0);
    await page.getByTestId('easy-build-close').tap();
    await expect(page.getByTestId('easy-build-panel')).toHaveCount(0);

    // Show files hides MVR-xchange and GDTF personalities
    await button(page, 'Show files').tap();
    const files = page.getByRole('dialog', { name: 'Show files' });
    await expect(files).toBeVisible();
    await expect(files.getByRole('button', { name: /MVR-xchange/i })).toHaveCount(0);
    await expect(files.getByRole('heading', { name: /GDTF personalities/i })).toHaveCount(0);
    await button(files, 'Close Show files').tap();
    await expect(files).toBeHidden();

    // Help hides Open Rig Builder and Open Stage Designer buttons in chapter 1
    await button(page, 'Help and tutorial').tap();
    const help = page.getByRole('dialog', { name: 'StageForge 3D · Interactive Guide' });
    await expect(help).toBeVisible();
    await help.getByRole('button', { name: '1. Build your rig' }).tap();
    await expect(help.getByRole('button', { name: 'Open Rig Builder' })).toHaveCount(0);
    await expect(help.getByRole('button', { name: 'Open Stage Designer' })).toHaveCount(0);
    await help.getByRole('button', { name: 'Close help' }).tap();
    await expect(help).toBeHidden();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Loading Steamboat Willie example keeps focused 4-pill header
    await button(page, 'Show files').tap();
    await expect(files).toBeVisible();
    await button(files, 'Open Steamboat Willie example').tap();
    await expect(files).toBeHidden();
    await expect(header).toHaveAttribute('data-ui-density', 'focused');
    const afterIds = await header.locator('[data-testid^="mode-rail-"]').evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-testid')),
    );
    expect(afterIds).toEqual([
      'mode-rail-watch',
      'mode-rail-light',
      'mode-rail-build',
      'mode-rail-vr',
    ]);

    const checks = await page.evaluate(() => ({
      armed: window.stageforgeProbe.dmxArmed(),
      live: window.stageforgeProbe.dmxLive(),
      scActive: window.stageforgeProbe.showControlActive(),
      scrollWidth: document.documentElement.scrollWidth,
      storedDensity: window.localStorage.getItem('stageforge.uiDensity.v1'),
    }));
    expect(checks).toEqual({
      armed: false,
      live: false,
      scActive: false,
      scrollWidth: 390,
      storedDensity: 'full',
    });

    // Widening back to tablet/desktop restores Pro toolbar without mutating storage
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(page.locator('main')).toHaveAttribute('data-phone', 'false');
    await expect(header).toHaveAttribute('data-ui-density', 'full');
    await expect(button(page, 'Rig builder')).toBeVisible();
  });

  test("a stopped-output message can't open the DMX monitor on a phone", async ({ page }) => {
    await page.addInitScript(() => {
      const status = { enabled: false, state: 'idle', nodes: [], lastStopReason: 'heartbeat-timeout', stopEventId: 1 };
      window.stageforgeDesktop = {
        onRigCommand: () => () => {},
        onDmxStatus: () => () => {},
        dmxControl: async () => status,
      };
    });
    await page.goto('/?probe');
    await page.getByTitle('Show desk (H)', { exact: true }).tap();
    const stoppedBadge = page.getByTestId('live-dmx-stopped-badge');
    await expect(stoppedBadge).toBeVisible();
    await stoppedBadge.getByRole('button').first().tap();
    await expect(page.getByTestId('toast-queue')).toContainText(PRO_ON_PHONE_NOTICE);
    await expect(page.getByRole('complementary', { name: 'DMX monitor' })).toHaveCount(0);
    expect(await page.evaluate(() => window.stageforgeProbe.dmxArmed())).toBe(false);
    await page.getByTestId('live-dmx-stopped-dismiss').tap();
    await expect(stoppedBadge).toHaveCount(0);
  });
});

test.describe('shrinking from Pro size to phone size', () => {
  test.use({ viewport: { width: 1024, height: 768 }, isMobile: true, hasTouch: true });

  test('a screen that shrinks to phone size keeps an open Pro tool', async ({ page }) => {
    await installMockOutput(page);
    await page.goto('/?probe');
    await expect(page.locator('main')).toHaveAttribute('data-phone', 'false');
    await button(page, 'DMX monitor').click();
    const drawer = page.getByRole('complementary', { name: 'DMX monitor' });
    await expect(drawer).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('main')).toHaveAttribute('data-phone', 'true');
    await expect(drawer).toBeVisible();
    const header = page.locator('header.stage-transport');
    await expect(header).toHaveAttribute('data-ui-density', 'focused');
    await expect(header.locator('[data-testid^="mode-rail-"]')).toHaveCount(4);
    await expect(button(header, 'DMX monitor')).toHaveCount(0);
  });

  test('a screen that shrinks during armed or live output keeps Pro and the stop control', async ({ page }) => {
    await installMockOutput(page);
    await page.goto('/?probe');
    await expect(page.locator('main')).toHaveAttribute('data-phone', 'false');
    await armOnlyMockOutput(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('main')).toHaveAttribute('data-phone', 'true');
    const header = page.locator('header.stage-transport');
    await expect(header).toHaveAttribute('data-ui-density', 'full');
    await expect(button(header, 'DMX monitor')).toBeVisible();
    expect(await page.evaluate(() => window.stageforgeProbe.dmxArmed())).toBe(true);
    await expect(page.getByTestId('dmx-output-go-live')).toBeVisible();

    await goLiveMockOutput(page);
    const liveBadge = page.getByTestId('live-dmx-badge');
    await expect(liveBadge).toBeVisible();
    await expect(liveBadge).toBeInViewport();
    expect(await page.evaluate(() => window.mockDmxDisableCount)).toBe(0);

    await page.getByTestId('live-dmx-stop').tap();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
    expect(await page.evaluate(() => window.mockDmxDisableCount)).toBe(1);
    await expect(header).toHaveAttribute('data-ui-density', 'focused');
    await expect(button(header, 'DMX monitor')).toHaveCount(0);
  });

  test('Rig Builder sheet cannot open Stage Designer on an idle phone', async ({ page }) => {
    await page.goto('/?probe');
    await expect(page.locator('main')).toHaveAttribute('data-phone', 'false');
    await button(page, 'Rig builder').click();
    await expect(page.getByRole('complementary', { name: 'Rig Builder' })).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('main')).toHaveAttribute('data-phone', 'true');
    const sheet = page.getByRole('dialog', { name: 'Rig Builder' });
    await expect(sheet).toBeVisible();
    await button(sheet, 'Edit stage plan').tap();
    await expect(page.getByTestId('toast-queue')).toContainText(PRO_ON_PHONE_NOTICE);
    await expect(page.getByRole('dialog', { name: 'Stage designer' })).toHaveCount(0);
  });

  test('a screen that shrinks while PSN is listening keeps Pro controls until stopped', async ({ page }) => {
    await page.addInitScript(() => {
      let authority;
      window.stageforgeDesktop = {
        setViewerMode: async () => true,
        onRigCommand: () => () => {},
        psnInput: async (command) => {
          if (command.type === 'listInterfaces') return [{ name: 'Loopback', address: '127.0.0.1' }];
          if (command.type !== 'start') return true;
          authority = command.authority;
          return { authority, phase: 'listening', port: command.config.port, error: null, anchorMs: performance.now() };
        },
        onPsnInputStatus: () => () => {},
        onPsnInputBatch: () => () => {},
        ackPsnInput: () => {},
      };
    });
    await page.goto('/?probe');
    await expect(page.locator('main')).toHaveAttribute('data-phone', 'false');
    await button(page, 'PosiStageNet tracking').click();
    const drawer = page.getByRole('complementary', { name: 'DMX monitor' });
    await expect(drawer).toBeVisible();
    await button(drawer, 'Start listening').click();
    await expect(button(drawer, 'Stop listening')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('main')).toHaveAttribute('data-phone', 'true');
    const header = page.locator('header.stage-transport');
    await expect(header).toHaveAttribute('data-ui-density', 'full');
    await expect(button(header, 'PosiStageNet tracking')).toBeVisible();

    await button(drawer, 'Stop listening').tap();
    await expect(header).toHaveAttribute('data-ui-density', 'focused');
    await expect(button(header, 'PosiStageNet tracking')).toHaveCount(0);
  });
});
