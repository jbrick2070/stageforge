import { _electron as electron, expect, test } from '@playwright/test';
import dgram from 'node:dgram';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePsnDataPacket, encodePsnInfoPacket } from '../../src/tracking/psnProtocol.ts';
import { psnPropId, psnShow } from '../support/psn-show.mjs';

const require = createRequire(import.meta.url);
const staged = fileURLToPath(new URL('../../desktop/build/app', import.meta.url));
const loopback = '127.0.0.1';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const timestampUs = () => process.hrtime.bigint() / 1000n;
const diagnostics = page => page.evaluate(() => window.stageforgeProbe.psnTrackingDiagnostics());

function bind(socket, port = 0) {
  return new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(port, loopback, () => {
      socket.off('error', reject);
      resolve(socket.address().port);
    });
  });
}

const close = socket => new Promise(resolve => {
  try { socket.close(resolve); } catch { resolve(); }
});

async function isPortFree(port) {
  const socket = dgram.createSocket('udp4');
  try {
    await bind(socket, port);
    return true;
  } catch (error) {
    if (!['EADDRINUSE', 'EACCES'].includes(error.code)) throw error;
    return false;
  } finally {
    await close(socket);
  }
}

async function openShow(page) {
  await button(page, 'Show files').click();
  const files = page.getByRole('dialog', { name: 'Show files', exact: true });
  await files.getByLabel('Open show file').setInputFiles({
    name: 'psn.stageforge.show.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(await psnShow())),
  });
  await expect(files).toBeHidden();
}

async function openPanel(page) {
  await button(page, 'PosiStageNet tracking').click();
  return page.getByRole('region', { name: 'PosiStageNet tracking preview', exact: true });
}

test('E3 desktop PSN tracks a scenic prop over UDP loopback and releases each receive-only session @safety', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'stageforge-psn-rx-'));
  const sender = dgram.createSocket('udp4');
  let app;
  try {
    await bind(sender);
    app = await electron.launch({
      executablePath: require('electron'), args: [staged, `--user-data-dir=${path.join(temp, 'profile')}`],
    });
    await app.evaluate(() => {
      const { Socket } = process.getBuiltinModule('node:dgram');
      globalThis.e3OutgoingUdp = 0;
      for (const method of ['send', 'sendto']) {
        const original = Socket.prototype[method];
        Socket.prototype[method] = function (...args) {
          globalThis.e3OutgoingUdp++;
          return original.apply(this, args);
        };
      }
    });
    const page = await app.firstWindow();
    await page.goto('stageforge://app/?probe', { waitUntil: 'domcontentloaded' });
    await openShow(page);
    const panel = await openPanel(page);
    const status = panel.getByTestId('psn-tracking-status');
    const listeningPort = panel.getByTestId('psn-listen-port');
    const tracker = panel.getByLabel('Tracker', { exact: true });
    await panel.getByLabel('Scenic prop', { exact: true }).selectOption(psnPropId);
    await panel.getByLabel('Orientation mode', { exact: true }).selectOption('euler-deg');
    await panel.getByLabel('Stale timeout (ms)', { exact: true }).fill('3000');
    const portField = panel.getByLabel('PSN port', { exact: true });
    await expect(portField).toHaveValue('56565');
    await portField.fill('0');
    await button(panel, 'Start listening').click();
    await expect(status).toHaveText('Listening');
    await expect(listeningPort).toHaveText(/^[1-9]\d*$/);
    const port = Number(await listeningPort.textContent());
    expect(await isPortFree(port)).toBe(false);

    const send = data => new Promise((resolve, reject) => {
      sender.send(data, port, loopback, error => error ? reject(error) : resolve());
    });
    await send(Uint8Array.of(0x55, 0x67, 0xff, 0x7f));
    await send(new Uint8Array(1501));
    await expect(panel.getByTestId('psn-packet-counters')).toContainText('Invalid 2');
    const trackerId = 17;
    await send(encodePsnInfoPacket({ timestampUs: timestampUs(), frameId: 1, systemName: 'E3 loopback',
      trackers: [{ id: trackerId, name: 'Scenic marker' }] }));
    await expect(tracker.locator('option[value="17"]')).toHaveText(/Scenic marker/);
    await tracker.selectOption(String(trackerId));
    const authored = await diagnostics(page);
    expect(authored.propId).toBe(psnPropId);
    expect(authored.trackerId).toBe(trackerId);

    const points = [
      { position: { x: 0.25, y: 1.5, z: -2.25 }, orientation: { x: 0, y: 15, z: 0 } },
      { position: { x: 1.5, y: 1.75, z: -0.5 }, orientation: { x: 0, y: 30, z: 0 } },
      { position: { x: -1.25, y: 2.25, z: 0.5 }, orientation: { x: 0, y: -20, z: 0 } },
    ];
    let frameId = 2;
    for (const point of points) {
      await expect.poll(async () => {
        await send(encodePsnDataPacket({ timestampUs: timestampUs(), frameId: frameId++ & 255,
          trackers: [{ id: trackerId, ...point, validity: 1 }] }));
        const { visualPosition, visualRotation, status } = await diagnostics(page);
        return {
          status,
          positionAligned: Math.hypot(visualPosition.x - point.position.x, visualPosition.y - point.position.y,
            visualPosition.z - point.position.z) <= 0.001,
          rotationAligned: Math.abs(visualRotation.y - point.orientation.y) <= 0.05,
        };
      }, { intervals: [50, 100, 150, 250] }).toEqual({ status: 'tracking', positionAligned: true, rotationAligned: true });
      await expect(status).toHaveText('Tracking');
    }
    await expect(status).toHaveText('Tracking lost');
    expect((await diagnostics(page)).visualPosition).toEqual(points.at(-1).position);
    expect(await page.evaluate(() => window.stageforgeDesktop.dmxControl({ type: 'getStatus' }).then(value => value.enabled)))
      .toBe(false);
    await button(panel, 'Stop listening').click();
    await expect(status).toHaveText('Off');
    const stopped = await diagnostics(page);
    expect(stopped.visualPosition).toEqual(authored.authoredPosition);
    expect(stopped.visualRotation).toEqual(authored.authoredRotation);
    await expect.poll(() => isPortFree(port)).toBe(true);

    await portField.fill(String(port));
    await button(panel, 'Start listening').click();
    await expect(status).toHaveText('Listening');
    await openShow(page);
    await expect.poll(() => isPortFree(port)).toBe(true);

    if (!(await panel.isVisible())) await openPanel(page);
    await portField.fill(String(port));
    await button(panel, 'Start listening').click();
    await expect(status).toHaveText('Listening');
    await page.goto('stageforge://app/?view', { waitUntil: 'domcontentloaded' });
    await expect(button(page, 'PosiStageNet tracking')).toHaveCount(0);
    await expect.poll(() => isPortFree(port)).toBe(true);
    const viewerResult = await page.evaluate(async port => window.stageforgeDesktop.psnInput({
      type: 'start', authority: { revision: 'viewer', generation: 1 },
      config: { address: '127.0.0.1', port, multicast: false },
    }).catch(error => String(error)), port);
    expect(viewerResult).toContain('authorized desktop editor');
    expect(await isPortFree(port)).toBe(true);

    await page.goto('stageforge://app/?probe', { waitUntil: 'domcontentloaded' });
    await openPanel(page);
    await portField.fill(String(port));
    await button(panel, 'Start listening').click();
    await expect(status).toHaveText('Listening');
    expect(await app.evaluate(() => globalThis.e3OutgoingUdp)).toBe(0);
    await app.close();
    app = null;
    await expect.poll(() => isPortFree(port)).toBe(true);
  } finally {
    await app?.close().catch(() => {});
    await close(sender);
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
