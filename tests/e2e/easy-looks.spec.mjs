import { expect, test } from '@playwright/test';

async function installMockOutput(page) {
  await page.addInitScript(() => {
    window.mockDmxDisableCount = 0;
    let status = {
      enabled: false, state: 'idle', protocol: 'sacn', iface: '127.0.0.1', rateHz: 40,
      measuredHz: 40, packetsSent: 0, degraded: false, lastError: null, universes: [1, 2], nodes: [],
    };
    window.stageforgeDesktop = {
      onRigCommand: () => () => {},
      onDmxStatus: () => () => {},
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
  });
}

async function armMockOutput(page) {
  const pro = page.getByTestId('mode-rail-pro');
  if (await pro.isVisible().catch(() => false)) await pro.click();
  await page.getByRole('button', { name: 'DMX monitor', exact: true }).click();
  if ((await page.getByTestId('dmx-advanced-details').getAttribute('open')) === null) {
    await page.getByTestId('dmx-advanced-summary').click();
  }
  await page.getByTestId('dmx-open-preflight').click();
  const preflight = page.getByTestId('preflight-panel');
  await preflight.getByTestId('preflight-run-check').click();
  for (const checkbox of await preflight.locator('input[data-testid^="preflight-ack-"], input[data-testid^="preflight-laser-inhibit-"]').all()) {
    await checkbox.check();
  }
  await expect(preflight.getByTestId('preflight-eligibility')).toContainText('Eligible to arm');
  await preflight.getByRole('button', { name: 'Done', exact: true }).click();
  const arm = page.getByTestId('dmx-output-arm');
  await expect(arm).toBeEnabled();
  await arm.click();
  await page.getByTestId('dmx-output-go-live').click();
  await expect(page.getByTestId('live-dmx-badge')).toBeVisible();
  await page.getByRole('button', { name: 'Close DMX monitor', exact: true }).click();
}

test('Jade Tunnel applies atomically, stays open, supports single Undo/Redo, Manual lights and Resume', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  const ui = (id) => page.getByTestId(id);
  await ui('mode-rail-build').click();
  await ui('easy-kit-catwalk').click();
  await ui('easy-looks').click();
  await expect(ui('easy-looks-panel')).toBeVisible();

  const readLook = async () => {
    const s = await page.evaluate(() => window.stageforgeProbe.showStateSummary());
    const haze = Number(await ui('easy-haze').inputValue());
    const driver = (await ui('easy-lights-driver').textContent())?.trim() ?? '';
    return {
      primary: s.primaryColor,
      accent: s.accentColor,
      beam: Number(s.beamIntensity.toFixed(2)),
      wash: Number(s.washIntensity.toFixed(2)),
      move: s.movementMode,
      haze: Number(haze.toFixed(2)),
      manual: driver.includes('Manual lights'),
    };
  };

  const before = await readLook();

  await ui('easy-look-jade-tunnel').click();
  await expect(ui('easy-looks-panel')).toBeVisible();
  await expect(page.getByText('Look on: Jade Tunnel. Press Resume to let the lights follow the music again.')).toBeVisible();
  await expect(ui('easy-lights-driver')).toContainText('Manual lights');

  const after = await readLook();
  expect(after.haze).toBeCloseTo(0.7, 2);
  expect(after.beam).toBeCloseTo(0.7, 2);
  expect(after.wash).toBeCloseTo(0.35, 2);
  expect(after.move).toBe('circle');
  expect(after.manual).toBe(true);
  expect(after.primary).not.toBe(before.primary);

  // Coming soon tiles are disabled and unreachable with Tab
  const soonIds = ['snowfall', 'bubble-storm', 'kabuki-drop', 'water-screen', 'hologram-dj', 'stage-lifts'];
  for (const id of soonIds) {
    const tile = ui(`easy-soon-${id}`);
    await expect(tile).toBeDisabled();
    await expect(tile).toContainText('Coming soon');
  }
  await ui('easy-look-twin-cones').focus();
  await page.keyboard.press('Tab');
  const focusedId = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '');
  expect(focusedId.startsWith('easy-soon-')).toBe(false);

  // Single Undo restores all fields; Redo reapplies them
  await ui('easy-undo').click();
  await expect.poll(readLook).toEqual(before);

  await ui('easy-redo').click();
  await expect.poll(readLook).toEqual(after);

  // Resume restores automatic lights keeping look colours and haze
  await ui('easy-lights-driver').click();
  await expect(ui('easy-lights-driver')).toContainText('Lights follow the music');
  expect(await page.evaluate(() => window.stageforgeProbe.showStateSummary().primaryColor)).toBe(after.primary);
  expect(Number(await ui('easy-haze').inputValue())).toBeCloseTo(0.7, 2);
});

test('Looks respect operator blackout and do not stop live mock DMX output', async ({ page }) => {
  test.setTimeout(120_000);
  await installMockOutput(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  const ui = (id) => page.getByTestId(id);
  await ui('mode-rail-build').click();
  await ui('easy-kit-catwalk').click();
  await ui('easy-build-close').click();

  await armMockOutput(page);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(true);
  await page.getByRole('button', { name: 'Easy', exact: true }).click();
  await ui('mode-rail-build').click();
  await ui('easy-looks').click();
  await ui('easy-look-sky-burst').click();
  expect(await page.evaluate(() => window.mockDmxDisableCount)).toBe(0);
  expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(true);
  await expect(page.getByTestId('live-dmx-badge')).toBeVisible();

  // Operator blackout keeps stage dark even when picking a new look
  await page.keyboard.press('k');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().operatorBlackout)).toBe(true);
  await ui('easy-look-jade-tunnel').click();
  expect(await page.evaluate(() => window.stageforgeProbe.showStateSummary().operatorBlackout)).toBe(true);
});

test.describe('390x844 phone Looks panel', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('Looks panel fits 390x844 phone Mood tab with >= 39.5px buttons and no sideways scroll', async ({ page }) => {
    await page.goto('/?probe&no-sw&ui=focused');
    const ui = (id) => page.getByTestId(id);
    await ui('cinema-build').tap();
    await ui('easy-kit-catwalk').tap();
    await ui('easy-tab-mood').tap();
    await ui('easy-looks').tap();
    await expect(ui('easy-looks-panel')).toBeVisible();

    const metrics = await page.evaluate(() => {
      const body = document.querySelector('.easy-sheet-body');
      const lookBtns = [...document.querySelectorAll('[data-testid^="easy-look-"]')];
      return {
        overflow: body ? body.scrollWidth - body.clientWidth : 0,
        minHeight: Math.min(...lookBtns.map((el) => el.getBoundingClientRect().height)),
        count: lookBtns.length,
      };
    });
    expect(metrics.count).toBe(10);
    expect(metrics.overflow).toBeLessThanOrEqual(1);
    expect(metrics.minHeight).toBeGreaterThanOrEqual(39.5);
  });
});
