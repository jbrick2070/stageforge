import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { encodePsnDataPacket, encodePsnInfoPacket } from '../../src/tracking/psnProtocol.ts';
import { psnPropId, psnShow } from '../support/psn-show.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const diagnostics = (page) => page.evaluate(() => window.stageforgeProbe.psnTrackingDiagnostics());

function mockPsnDesktop() {
  const listeners = new Set();
  let authority;
  let batchId = 0;
  const commands = JSON.parse(sessionStorage.getItem('psn-commands') ?? '[]');
  window.stageforgeDesktop = {
    setViewerMode: async () => true,
    onRigCommand: () => () => {},
    psnInput: async (command) => {
      commands.push(command.type);
      sessionStorage.setItem('psn-commands', JSON.stringify(commands));
      if (command.type === 'listInterfaces') return [{ name: 'Loopback', address: '127.0.0.1' }];
      if (command.type !== 'start') return true;
      authority = command.authority;
      return { authority, phase: 'listening', port: command.config.port, error: null, anchorMs: performance.now() };
    },
    onPsnInputStatus: () => () => {},
    onPsnInputBatch: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ackPsnInput: () => {},
  };
  window.emitPsn = (data, ageMs) => {
    const sentAtMs = performance.now();
    const batch = {
      authority, batchId: ++batchId, sentAtMs, droppedInvalid: 0, droppedCapacity: 0,
      packets: [{ data: Uint8Array.from(data), receivedAtMs: sentAtMs - ageMs }],
    };
    for (const listener of listeners) listener(batch);
  };
}

function readGlbJson(bytes) {
  expect(bytes.toString('ascii', 0, 4)).toBe('glTF');
  expect(bytes.toString('ascii', 16, 20)).toBe('JSON');
  return JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
}

test('PSN preview replays calibrated scenic motion, expires stale input, and keeps exports authored @safety', async ({ page }) => {
  test.setTimeout(120_000);
  const show = await psnShow();
  const files = page.getByRole('dialog', { name: 'Show files' });
  const openShow = async (input = show) => {
    await button(page, 'Show files').click();
    await files.getByLabel('Open show file').setInputFiles({
      name: 'tracking.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(input)),
    });
    await expect(files).toBeHidden();
  };
  await page.addInitScript(mockPsnDesktop);
  await page.goto('/?probe');
  await openShow();

  await button(page, 'PosiStageNet tracking').click();
  const panel = page.getByRole('region', { name: 'PosiStageNet tracking preview' });
  const status = panel.getByTestId('psn-tracking-status');
  const trackerId = 17;
  await panel.getByLabel('Scenic prop', { exact: true }).selectOption(psnPropId);
  await panel.getByLabel('Units', { exact: true }).selectOption('cm');
  await panel.getByLabel('Orientation mode', { exact: true }).selectOption('euler-deg');
  await panel.getByLabel('Stale timeout (ms)', { exact: true }).fill('1500');
  const points = [
    { position: { x: 1.235, y: 2.432, z: 3.456 }, angle: 12.5 },
    { position: { x: 2.345, y: 3.234, z: 1.785 }, angle: 22.75 },
    { position: { x: -1.253, y: 2.789, z: -1.125 }, angle: -34.125 },
  ];
  const marker = points[0].position;
  for (const axis of ['x', 'y', 'z']) {
    await panel.getByLabel(`Marker ${axis.toUpperCase()} (m)`, { exact: true }).fill(String(marker[axis]));
  }
  const { authoredPosition, authoredRotation } = await diagnostics(page);
  expect(authoredPosition).toMatchObject({ x: 2, z: 2 });
  const authoredDocument = await page.evaluate(() => window.stageforgeProbe.authoredDocument());
  await button(panel, 'Start listening').click();
  await expect(status).toHaveText('Listening');

  const emit = (data, ageMs = 0) => page.evaluate(({ bytes, age }) => window.emitPsn(bytes, age), {
    bytes: Array.from(data), age: ageMs,
  });
  const timestamp = () => BigInt(Math.round(performance.now() * 1000));
  let frameId = 0;
  const sendPoint = async (point, { timestampUs = timestamp(), age = 0 } = {}) => {
    const { position, angle } = point;
    const offset = { x: marker.x - 1, y: marker.y - 2, z: marker.z - 3 };
    await emit(encodePsnDataPacket({ timestampUs, frameId: ++frameId, trackers: [{
      id: trackerId, position: {
        x: (position.x - offset.x) * 100,
        y: (position.y - offset.y) * 100,
        z: (position.z - offset.z) * 100,
      }, orientation: { x: 0, y: angle, z: 0 }, validity: 1,
    }] }), age);
    return timestampUs;
  };
  const checkPoint = async ({ position, angle }) => {
    await expect.poll(async () => {
      const { visualPosition: p, visualRotation: r } = await diagnostics(page);
      return Math.max(Math.hypot(p.x - position.x, p.y - position.y, p.z - position.z) / 0.001,
        Math.hypot(r.x, r.y - angle, r.z) / 0.05);
    }).toBeLessThan(1);
  };

  await emit(encodePsnInfoPacket({ timestampUs: timestamp(), frameId: 0, systemName: 'Stage tracker', trackers: [
    { id: trackerId, name: 'Scenic dolly' },
  ] }));
  const tracker = panel.getByLabel('Tracker', { exact: true });
  await expect(tracker.locator(`option[value="${trackerId}"]`)).toContainText('Scenic dolly');
  await tracker.selectOption(String(trackerId));
  const firstTimestamp = await sendPoint(points[0]);
  await expect(status).toHaveText('Tracking');
  await button(panel, 'Calibrate to stage marker').click();
  await checkPoint(points[0]);
  await sendPoint(points[1]);
  await checkPoint(points[1]);
  const lastTimestamp = await sendPoint(points[2]);
  await checkPoint(points[2]);
  await sendPoint(points[0], { timestampUs: firstTimestamp });
  await sendPoint(points[1], { age: 2000 });
  await expect.poll(() => diagnostics(page)).toMatchObject({
    accepted: 3, droppedReordered: 1, droppedExpired: 1, lastTimestampUs: String(lastTimestamp),
  });
  await checkPoint(points[2]);
  expect(await page.evaluate(() => window.stageforgeProbe.authoredDocument())).toEqual(authoredDocument);

  await button(page, 'Show files').click();
  await sendPoint(points[2]);
  const save = async (name) => {
    const downloaded = page.waitForEvent('download');
    await button(files, name).click();
    const download = await downloaded;
    return { fileName: download.suggestedFilename(), bytes: await readFile(await download.path()) };
  };
  const saved = await save('Save show JSON');
  expect(saved.fileName).toMatch(/\.stageforge\.show\.json$/);
  expect(JSON.parse(saved.bytes.toString()).stage.layout.props).toEqual(show.stage.layout.props);
  const glb = readGlbJson((await save('3D scene GLB')).bytes);
  const object = glb.nodes.find((node) => node.name === 'Scenic prop 1');
  expect(object.matrix.slice(12, 15)).toEqual([authoredPosition.x, authoredPosition.y, authoredPosition.z]);
  expect(object.matrix.slice(0, 12)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  await button(files, 'Close Show files').click();

  await expect(status).toHaveText('Tracking lost');
  await checkPoint(points[2]);
  await button(panel, 'Stop listening').click();
  await expect(status).toHaveText('Off');
  expect(await diagnostics(page)).toMatchObject({
    status: 'off', propId: psnPropId, visualPosition: authoredPosition, visualRotation: authoredRotation,
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);

  await button(panel, 'Start listening').click();
  await expect(status).toHaveText('Listening');
  await emit(encodePsnInfoPacket({ timestampUs: timestamp(), frameId: 0, trackers: [{ id: trackerId, name: 'Scenic dolly' }] }));
  await expect(tracker.locator(`option[value="${trackerId}"]`)).toContainText('Scenic dolly');
  await openShow();
  await expect.poll(() => diagnostics(page)).toMatchObject({ status: 'off', propId: null, trackerId: null, trackers: [] });
  await sendPoint(points[1]);
  expect(await diagnostics(page)).toMatchObject({ status: 'off' });

  if (!(await panel.isVisible())) await button(page, 'PosiStageNet tracking').click();
  await button(panel, 'Start listening').click();
  await expect(status).toHaveText('Listening');
  await button(page, 'Show files').click();
  await files.getByLabel('Open show in viewer').setInputFiles({
    name: 'tracking.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(button(page, 'Exit viewer')).toBeVisible();
  await expect.poll(() => diagnostics(page)).toMatchObject({ status: 'off' });
  await page.goto('/?view');
  await expect(button(page, 'PosiStageNet tracking')).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  const commands = await page.evaluate(() => JSON.parse(sessionStorage.getItem('psn-commands')));
  expect(commands.filter((command) => command === 'start')).toHaveLength(3);
});
