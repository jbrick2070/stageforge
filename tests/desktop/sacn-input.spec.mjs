import { _electron as electron, expect, test } from '@playwright/test';
import dgram from 'node:dgram';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sacnData } from '../support/sacn-packet.mjs';

const require = createRequire(import.meta.url);
const staged = fileURLToPath(new URL('../../desktop/build/app', import.meta.url));
const loopback = '127.0.0.1';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

test('P5 desktop sACN listens on UDP loopback, merges CIDs and releases the port on Stop @safety', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'stageforge-sacn-rx-'));
  const sender = dgram.createSocket('udp4');
  const reservation = dgram.createSocket('udp4');
  const close = socket => new Promise(resolve => socket.close(resolve));
  let app;
  try {
    sender.bind(0, loopback);
    await once(sender, 'listening');
    reservation.bind(0, loopback);
    await once(reservation, 'listening');
    const port = reservation.address().port;
    await close(reservation);
    app = await electron.launch({
      executablePath: require('electron'), args: [staged, `--user-data-dir=${path.join(temp, 'profile')}`],
      env: { ...process.env, STAGEFORGE_SACN_RX_TEST_PORT: String(port) },
    });
    await app.evaluate(() => {
      const socket = process.getBuiltinModule('node:dgram').Socket;
      const send = socket.prototype.send;
      globalThis.p5OutgoingUdp = 0;
      socket.prototype.send = function (...args) {
        globalThis.p5OutgoingUdp++;
        return send.apply(this, args);
      };
    });
    const page = await app.firstWindow();
    await button(page, 'DMX monitor').click();
    const drawer = page.getByRole('complementary', { name: 'DMX monitor', exact: true });
    await button(drawer, 'Art-Net input').click();
    await drawer.getByLabel('Input protocol').selectOption('sacn');
    const monitor = drawer.getByRole('region', { name: 'sACN input monitor', exact: true });
    await button(monitor, 'Start listening').click();
    await expect(monitor.getByTestId('artnet-input-status')).toHaveText('Awaiting first frame');
    const send = packet => new Promise((resolve, reject) => {
      sender.send(sacnData(packet), port, loopback, error => error ? reject(error) : resolve());
    });
    await send({ slots: [0, 255] });
    await expect(monitor.getByTestId('artnet-input-slot-2')).toHaveAttribute('aria-label', 'U3.002: 255');
    await send({ cid: 2, options: 0x80, slots: [255, 0] });
    await expect(monitor.getByText(/HTP merge \(2\).*Preview Data/)).toBeVisible();
    await expect(monitor.getByTestId('artnet-input-slot-1')).toHaveAttribute('aria-label', 'U3.001: 255');
    await send({ cid: 2, sequence: 2, options: 0x40, slots: [] });
    await expect(monitor.getByTestId('artnet-input-slot-1')).toHaveAttribute('aria-label', 'U3.001: 0');
    await expect(monitor.getByTestId('artnet-input-slot-2')).toHaveAttribute('aria-label', 'U3.002: 255');
    expect(await page.evaluate(() => window.stageforgeDesktop.dmxControl({ type: 'getStatus' }).then(status => status.enabled))).toBe(false);
    await button(monitor, 'Stop listening').click();
    await expect(monitor.getByTestId('artnet-input-status')).toHaveText('Off');
    expect(await app.evaluate(() => globalThis.p5OutgoingUdp)).toBe(0);
    const reused = dgram.createSocket('udp4');
    try {
      reused.bind(port, loopback);
      await once(reused, 'listening');
    } finally { await close(reused); }
  } finally {
    await app?.close().catch(() => {});
    for (const socket of [sender, reservation]) await close(socket).catch(() => {});
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
