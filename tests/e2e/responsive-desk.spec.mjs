import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const layersToggle = scope => scope.locator('summary').filter({ hasText: /^Layers$/ });

function deskControls(page) {
  const header = page.locator('header.stage-transport');
  return [
    header.locator('.play-btn'),
    button(header, 'Design stage'),
    button(header, 'Show files'),
    layersToggle(header),
    button(header, 'Audio settings'),
    button(header, 'Auto-LD'),
    header.getByRole('combobox', { name: 'Camera view', exact: true }),
    button(header, 'Rig builder'),
    button(header, 'DMX monitor'),
    button(header, 'Measure overlay'),
    header.getByRole('button', { name: /^Pre-flight status: / }),
    button(header, 'Gear, cost and crew'),
    button(header, 'Show control'),
    button(header, 'Display and safety settings'),
    button(header, 'Cinema mode'),
    button(header, 'Help and tutorial'),
  ];
}

async function assertContained(locator, width, height) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
  expect(box.y + box.height).toBeLessThanOrEqual(height + 0.5);
  return box;
}

const hitsCenter = locator => locator.evaluate(element => {
  const rect = element.getBoundingClientRect();
  return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
});

async function assertTools(page, width, height) {
  const controls = deskControls(page);
  const boxes = [];
  for (const control of controls) {
    boxes.push(await assertContained(control, width, height));
    expect(await hitsCenter(control), `pointer access at ${width} px for ${await control.getAttribute('aria-label') ?? 'primary Play'}`).toBe(true);
  }
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    for (const b of boxes.slice(i + 1)) {
      const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      expect(overlapX <= 0.5 || overlapY <= 0.5, `overlapping controls at ${width} px`).toBe(true);
    }
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect(await page.locator('header.stage-transport').evaluate(header => header.scrollLeft)).toBe(0);
}

async function testFocusOrder(page, width, height) {
  const controls = deskControls(page);
  await controls[0].focus();
  for (const target of controls.slice(1)) {
    await page.keyboard.press('Tab');
    await expect(target).toBeFocused();
    await assertContained(target, width, height);
  }
  for (const target of controls.slice(0, -1).reverse()) {
    await page.keyboard.press('Shift+Tab');
    await expect(target).toBeFocused();
    await assertContained(target, width, height);
  }
  expect(await page.evaluate(() => scrollX)).toBe(0);
  expect(await page.locator('header.stage-transport').evaluate(header => header.scrollLeft)).toBe(0);
}

test('desk tools stay visible, focusable and reachable on laptops and phones', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/?probe');
  for (const [width, height] of [[960, 800], [1023, 800], [1024, 800], [1280, 800], [1366, 768],
    [1440, 900], [1536, 864], [1599, 900], [1600, 900], [1601, 900], [1700, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await assertTools(page, width, height);
    if ([960, 1024, 1280, 1366, 1599, 1600, 390].includes(width)) await testFocusOrder(page, width, height);
  }
  for (const [width, height] of [[1280, 800], [1366, 768], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const layers = layersToggle(page.locator('header.stage-transport'));
    await layers.press('Enter');
    const layerPanel = page.getByRole('region', { name: 'Stage layers', exact: true });
    await assertContained(layerPanel, width, height);
    await expect(layerPanel.getByLabel('Display colors', { exact: true })).toBeVisible();
    await layers.press('Enter');
    await expect(layerPanel).toBeHidden();

    const audio = button(page, 'Audio settings');
    await audio.press('Enter');
    await assertContained(page.getByRole('region', { name: 'Audio settings', exact: true }), width, height);
    await expect(button(page, 'Play synth demo')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(audio).toBeFocused();

    const display = button(page, 'Display and safety settings');
    await display.press('Enter');
    await assertContained(page.getByRole('dialog', { name: 'Display and safety settings', exact: true }), width, height);
    await page.keyboard.press('Escape');
    await expect(display).toBeFocused();

    const cinema = button(page, 'Cinema mode');
    await cinema.press('Enter');
    await expect(page.locator('main')).toHaveAttribute('data-cinema', 'true');
    await expect(button(page, 'Play demo')).toBeVisible();
    await button(page, 'Show desk').press('Enter');
    await expect(page.locator('main')).toHaveAttribute('data-cinema', 'false');
    await assertTools(page, width, height);
  }
});

test('long loading progress fits the primary action at the responsive boundary and on phones', async ({ page }) => {
  const mp3 = await readFile(new URL('../../public/demo/track.mp3', import.meta.url));
  await page.route('**/demo/track.mp3', route => route.fulfill({
    contentType: 'audio/mpeg', headers: { 'content-length': String(mp3.byteLength) }, body: mp3,
  }));
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.src.startsWith('blob:') && !this.muted && !this.loop) return new Promise(() => {});
      return play.call(this);
    };
  });
  await page.goto('/?probe');
  // Exercise the longest existing percentage label from the actual bundled fetch.
  await button(page, 'Play demo').press('Enter');
  const loading = button(page, 'Loading 100% demo track');
  await expect(loading).toBeFocused({ timeout: 15_000 });
  await expect(loading).toHaveAttribute('aria-disabled', 'true');
  for (const [width, height] of [[390, 844], [1599, 900], [1600, 900]]) {
    await page.setViewportSize({ width, height });
    await assertTools(page, width, height);
    await expect(loading).toBeFocused();
  }
  await button(page, 'GO').press('Enter');
  await expect(button(page, 'Play demo')).toBeVisible();
});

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

async function startMockOutput(page, { reusePreflight = false } = {}) {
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
  await page.getByTestId('dmx-output-go-live').click();
  await expect(page.getByTestId('live-dmx-badge')).toBeVisible();
  await button(page, 'Close DMX monitor').click();
}

async function checkPanelReachability(action, panel, width, height) {
  await expect(panel).toBeVisible();
  const box = await assertContained(action, width, height);
  const panelBox = await panel.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  expect(await hitsCenter(action), `safety action has pointer priority at ${width} px`).toBe(true);
  return x > panelBox.x && x < panelBox.x + panelBox.width && y > panelBox.y && y < panelBox.y + panelBox.height;
}

async function checkSafetyActionWithPanels(page, action) {
  const drawerOverlap = [];
  const audioOverlap = [];
  for (const [width, height] of [[390, 844], [540, 800], [720, 800]]) {
    await page.setViewportSize({ width, height });
    await button(page, 'Rig builder').click();
    const rig = page.locator('aside[aria-label="Rig Builder"]');
    drawerOverlap.push(await checkPanelReachability(action, rig, width, height));
    await button(rig, 'Close Rig Builder').click();
    await button(page, 'Show control').click();
    const showControl = page.getByTestId('show-control-drawer');
    drawerOverlap.push(await checkPanelReachability(action, showControl, width, height));
    await button(showControl, 'Close show control').click();
  }
  for (const [width, height] of [[960, 800], [1280, 800], [1599, 900]]) {
    await page.setViewportSize({ width, height });
    await button(page, 'Audio settings').click();
    const audio = page.getByRole('region', { name: 'Audio settings', exact: true });
    audioOverlap.push(await checkPanelReachability(action, audio, width, height));
    await page.keyboard.press('Escape');
    await expect(audio).toBeHidden();
  }
  expect(drawerOverlap, 'a narrow drawer overlaps the safety action in the test matrix').toContain(true);
  expect(audioOverlap, 'the Audio popover overlaps the safety action in the test matrix').toContain(true);
}

test('Measure and mock live or stopped output stay below the actual desk header', async ({ page }) => {
  test.setTimeout(120_000);
  await installMockOutput(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?probe');
  await startMockOutput(page);
  const liveBadge = page.getByTestId('live-dmx-badge');
  const header = page.locator('header.stage-transport');
  const sizes = [[960, 800], [1280, 800], [1440, 900], [1599, 900]];
  async function assertBelowHeader(locator, width, height) {
    const box = await assertContained(locator, width, height);
    const top = await header.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(top.y + top.height);
  }
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await button(page, 'Measure overlay').click();
    await assertBelowHeader(page.getByTestId('measure-panel'), width, height);
    await assertBelowHeader(liveBadge, width, height);
    await assertTools(page, width, height);
    const closeMeasure = button(page, 'Close measure overlay');
    expect(await hitsCenter(closeMeasure)).toBe(true);
    await closeMeasure.click();
    await expect(page.getByTestId('measure-panel')).toHaveCount(0);
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await button(page, 'Cinema mode').click();
  await expect(page.locator('main')).toHaveAttribute('data-cinema', 'true');
  await expect(liveBadge).toBeVisible();
  await button(page, 'Show desk').click();

  const stop = page.getByTestId('live-dmx-stop');
  await checkSafetyActionWithPanels(page, stop);
  await page.setViewportSize({ width: 540, height: 800 });
  await button(page, 'Show control').click();
  const showControl = page.getByTestId('show-control-drawer');
  await checkPanelReachability(stop, showControl, 540, 800);
  const beforeStop = await page.evaluate(() => window.mockDmxDisableCount);
  await stop.click();
  await expect.poll(() => page.evaluate(() => window.mockDmxDisableCount)).toBe(beforeStop + 1);
  await expect(liveBadge).toHaveCount(0);
  await button(showControl, 'Close show control').click();

  await page.setViewportSize({ width: 1440, height: 900 });
  await startMockOutput(page, { reusePreflight: true });
  await page.evaluate(() => window.simulateOutputHeartbeatTimeout());
  const stopped = page.getByTestId('live-dmx-stopped-badge');
  await expect(stopped).toBeVisible();
  await expect(stopped).toContainText('Output stopped: app stopped responding');
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await assertBelowHeader(stopped, width, height);
    await assertTools(page, width, height);
  }
  const dismiss = page.getByTestId('live-dmx-stopped-dismiss');
  await checkSafetyActionWithPanels(page, dismiss);
  await button(page, 'Audio settings').click();
  await checkPanelReachability(dismiss, page.getByRole('region', { name: 'Audio settings', exact: true }), 1599, 900);
  await dismiss.click();
  await expect(stopped).toHaveCount(0);
});
