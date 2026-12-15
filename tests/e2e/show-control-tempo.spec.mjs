import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';

const { decodeOscPacket, encodeOscMessage } = createRequire(import.meta.url)('../../desktop/osc-packets.cjs');

test.describe('Browser OSC', () => {
  // The production service worker can serve the codec without reaching the route below.
  test.use({ serviceWorkers: 'block' });

  test('browser OSC receives with feedback off and requires fresh consent after reconnecting', async ({ page }) => {
    const connections = [];
    let codecRequested = false;
    let finishLoading;
    const loading = new Promise(resolve => { finishLoading = resolve; });
    await page.route(/\/(?:src\/showControl\/oscCodec\.ts|assets\/oscCodec-[^/]+\.js)$/, async route => {
      codecRequested = true;
      await loading;
      await route.continue();
    });
    await page.routeWebSocket('ws://127.0.0.1:8080/', socket => {
      const feedback = [];
      socket.onMessage(packet => feedback.push(...decodeOscPacket(packet)));
      connections.push({ socket, feedback });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Show control', exact: true }).click();
    await page.getByTestId('clock-mode-caller').click();
    const consent = page.getByRole('checkbox', { name: /Send OSC state feedback over WebSocket/ });
    const connect = page.getByTestId('sc-osc-ws-connect');
    const disconnect = page.getByRole('button', { name: 'Disconnect', exact: true });
    await expect(consent).toBeDisabled();
    await expect(consent).not.toBeChecked();
    try {
      await connect.click();
      await expect.poll(() => codecRequested).toBe(true);
      await disconnect.click();
    } finally {
      finishLoading();
    }
    const tempo = page.getByTestId('desk-bpm-readout');
    const receiveTempo = async (socket, bpm) => {
      socket.send(encodeOscMessage('/stageforge/tempo/bpm', [{ type: 'f', value: bpm }]));
      await expect(tempo).toContainText(`${bpm} BPM`);
    };

    for (const [index, close] of ['local', 'remote', 'local'].entries()) {
      await connect.click();
      await expect(consent).toBeEnabled();
      await expect(consent).not.toBeChecked();
      expect(connections).toHaveLength(index + 1);
      const { socket, feedback } = connections[index];
      const bpm = 130 + 2 * index;
      await receiveTempo(socket, bpm);
      await consent.check();
      await receiveTempo(socket, bpm + 1);
      await expect.poll(() => feedback.map(packet => packet.address)).toEqual([
        '/stageforge/state/cue', '/stageforge/state/bpm', '/stageforge/state/clock',
      ]);
      expect(feedback[1].args[0].value).toBe(bpm + 1);
      if (close === 'local') await disconnect.click();
      else await socket.close();
      await expect(consent).toBeDisabled();
      await expect(consent).not.toBeChecked();
    }
  });

  test('outbound suspension blocks browser OSC feedback consent but allows revocation', async ({ page }) => {
    let connection;
    const feedback = [];
    await page.routeWebSocket('ws://127.0.0.1:8080/', socket => {
      connection = socket;
      socket.onMessage(packet => feedback.push(...decodeOscPacket(packet)));
    });
    await page.goto('/?probe&no-sw');
    await page.getByRole('button', { name: 'Show control', exact: true }).click();
    await page.getByTestId('clock-mode-caller').click();
    const consent = page.getByRole('checkbox', { name: /Send OSC state feedback over WebSocket/ });
    await page.getByTestId('sc-osc-ws-connect').click();
    await consent.check();
    const receiveTempo = async (bpm) => {
      connection.send(encodeOscMessage('/stageforge/tempo/bpm', [{ type: 'f', value: bpm }]));
      await expect(page.getByTestId('desk-bpm-readout')).toContainText(`${bpm} BPM`);
    };

    // Hold the real capture interlock before encoding and cancel when the assertions finish.
    await page.evaluate(() => {
      const abort = new AbortController();
      window.oscFeedbackCapture = window.stageforgeProbe.runOfflineExportForTest({
        resolution: '720p', fpsPreset: '30', durationMs: 1000, includeAudio: false,
        destination: 'memory-blob', skipAutoDownload: true, signal: abort.signal,
      }, {
        prepareSpectacleReady: () => new Promise(resolve => {
          if (abort.signal.aborted) resolve();
          else abort.signal.addEventListener('abort', () => resolve(), { once: true });
        }),
      });
      window.cancelOscFeedbackCapture = () => abort.abort();
    });
    try {
      await expect.poll(() => page.evaluate(() => window.stageforgeProbe.captureInterlockActive())).toBe(true);
      await expect(consent).toBeChecked();
      await receiveTempo(131);
      await consent.uncheck();
      await expect(consent).toBeDisabled();
      await page.evaluate(() => window.stageforgeProbe.setOscWsFeedbackEnabled(true));
    } finally {
      const result = await page.evaluate(async () => {
        window.cancelOscFeedbackCapture();
        return window.oscFeedbackCapture;
      });
      expect(result.canceled).toBe(true);
    }

    await expect(consent).toBeEnabled();
    await expect(consent).not.toBeChecked();
    await consent.check();
    await receiveTempo(132);
    // The resumed send confirms delivery and must be the only feedback batch on this socket.
    await expect.poll(() => feedback.map(packet => packet.address)).toEqual([
      '/stageforge/state/cue', '/stageforge/state/bpm', '/stageforge/state/clock',
    ]);
    expect(feedback[1].args[0].value).toBe(132);
  });
});

test('clock owner switching shows ClockBadge (including cinema mode) and gates cue/replay controls cleanly', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Show control', exact: true })).toBeVisible();

  // Default boot is Master mode: ClockBadge is absent so default DOM is unchanged.
  await expect(page.getByTestId('clock-owner-badge')).toHaveCount(0);

  // Open Show Control drawer
  await page.getByRole('button', { name: 'Show control', exact: true }).click();
  const drawer = page.getByTestId('show-control-drawer');
  await expect(drawer).toBeVisible();
  await expect(drawer.getByTestId('clock-mode-master')).toHaveAttribute('aria-pressed', 'true');

  // Switch to Chase TC: badge appears, GO/cue pads disabled, badge stays visible in Cinema mode.
  await drawer.getByTestId('clock-mode-chase').click();
  await expect(page.getByTestId('clock-owner-badge')).toBeVisible();
  await expect(page.getByTestId('clock-owner-badge')).toContainText('CHASE');
  await expect(page.getByRole('button', { name: 'GO', exact: true })).toBeDisabled();

  // Cinema mode keeps ClockBadge visible
  await page.getByRole('button', { name: 'Cinema mode', exact: true }).click();
  await expect(page.getByTestId('clock-owner-badge')).toBeVisible();
  await page.getByRole('button', { name: 'Show desk' }).click();

  // Switch to Cue Caller: badge updates to CALLER, GO re-enables for manual/caller use.
  await drawer.getByTestId('clock-mode-caller').click();
  await expect(page.getByTestId('clock-owner-badge')).toContainText('CALLER');
  await expect(page.getByRole('button', { name: 'GO', exact: true })).toBeEnabled();

  // One-click Master button on badge returns cleanly to Master and hides badge.
  await page.getByTestId('clock-badge-master').click();
  await expect(page.getByTestId('clock-owner-badge')).toHaveCount(0);
  await expect(drawer.getByTestId('clock-mode-master')).toHaveAttribute('aria-pressed', 'true');
});

test('desk tempo controls support half/double bounds without folding and tap tempo updates BPM', async ({ page }) => {
  await page.goto('/');
  const readout = page.getByTestId('desk-bpm-readout');
  await expect(readout).toContainText('128 BPM');

  // At 128 BPM, both half (64 < 70) and double (256 > 180) are out of schema range and marked aria-disabled.
  const halfBtn = page.getByTestId('desk-half-time');
  const doubleBtn = page.getByTestId('desk-double-time');
  await expect(halfBtn).toHaveAttribute('aria-disabled', 'true');
  await expect(doubleBtn).toHaveAttribute('aria-disabled', 'true');

  // Adjust BPM to 160 in Audio popover so half-time (80 BPM) is enabled.
  await page.getByRole('button', { name: 'Audio settings', exact: true }).click();
  const inc = page.getByRole('button', { name: 'Increase tempo', exact: true });
  for (let i = 0; i < 16; i++) await inc.click(); // 128 -> 160
  await expect(readout).toContainText('160 BPM');
  await expect(halfBtn).toHaveAttribute('aria-disabled', 'false');
  await halfBtn.click();
  await expect(readout).toContainText('80 BPM');

  // At 80 BPM, double-time (160 BPM) is enabled and half-time is disabled.
  await expect(doubleBtn).toHaveAttribute('aria-disabled', 'false');
  await expect(halfBtn).toHaveAttribute('aria-disabled', 'true');
  await doubleBtn.click();
  await expect(readout).toContainText('160 BPM');

  // Tap tempo at ~450 ms intervals (~133 BPM) updates BPM out of 160.
  const tapBtn = page.getByTestId('desk-tap-tempo');
  await tapBtn.click();
  await page.waitForTimeout(450);
  await tapBtn.click();
  await page.waitForTimeout(450);
  await tapBtn.click();
  await expect(readout).not.toContainText('160 BPM');
});
