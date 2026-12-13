import { _electron as electron, expect, test } from '@playwright/test';
import dgram from 'node:dgram';
import net from 'node:net';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const staged = fileURLToPath(new URL('../../desktop/build/app', import.meta.url));
const fixture = fileURLToPath(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url));
const loopback = '127.0.0.1';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const rig = page => page.evaluate(() => window.stageforgeProbe.rig());

async function exportRevision(rig, stage, interchange) {
  const compiler = await createServer({ configFile: false, appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
  try {
    const { exportMvr } = await compiler.ssrLoadModule('/src/interchange/mvr/exportMvr.ts');
    return exportMvr(rig, stage, '1', interchange);
  } finally {
    await compiler.close();
  }
}

async function openFiles(page) {
  await button(page, 'Show files').click();
  return page.getByRole('dialog', { name: 'Show files', exact: true });
}

async function openShow(page, source, asViewer = false) {
  const files = await openFiles(page);
  if (!asViewer && (await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await files.getByLabel(asViewer ? 'Open show in viewer' : 'Open show file', { exact: true }).setInputFiles(source);
  await expect(files).toBeHidden();
}

async function saveShow(app, page, target) {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, target);
  const files = await openFiles(page);
  await button(files, 'Save show JSON').click();
  await expect(page.getByText(`Saved ${path.basename(target)}.`, { exact: true })).toBeVisible();
  await button(files, 'Close Show files').click();
  return JSON.parse(await readFile(target, 'utf8'));
}

async function startExchange(page) {
  const panel = page.getByRole('region', { name: 'MVR-xchange', exact: true });
  if (!(await panel.isVisible())) await button(await openFiles(page), 'MVR-xchange').click();
  await panel.getByRole('combobox', { name: 'Network interface', exact: true }).selectOption(loopback);
  await panel.getByLabel('TCP port', { exact: true }).fill('0');
  await button(panel, 'Start session').click();
  await expect(panel.getByTestId('mvr-xchange-status')).toHaveText('Listening');
  const port = panel.getByTestId('mvr-xchange-port');
  await expect(port).toHaveText(/^[1-9]\d*$/);
  return { panel, port: Number(await port.textContent()) };
}

async function armLiveDmx(page) {
  await button(page, 'DMX monitor').click();
  await page.getByTestId('dmx-advanced-summary').click();
  await page.getByTestId('dmx-output-mode-sacn').click();
  await page.getByTestId('dmx-output-iface').selectOption(loopback);
  await page.getByTestId('dmx-output-sacn-unicast').click();
  await page.getByTestId('dmx-output-sacn-targets').fill(loopback);
  await page.getByTestId('dmx-open-preflight').click();
  const preflight = page.getByTestId('preflight-panel');
  await preflight.getByTestId('preflight-run-check').click();
  const boxes = preflight.locator('input[type="checkbox"][data-testid^="preflight-ack-"], input[type="checkbox"][data-testid^="preflight-laser-inhibit-"]');
  for (const box of await boxes.all()) await box.check();
  await expect(preflight.getByTestId('preflight-eligibility')).toContainText('Eligible to arm');
  await button(preflight, 'Done').click();
  await page.getByTestId('dmx-output-arm').click();
  await page.getByTestId('dmx-output-go-live').click();
  await expect(page.getByTestId('live-dmx-badge')).toBeVisible();
  await button(page, 'Close DMX monitor').click();
}

function canConnect(port) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host: loopback, port });
    const finish = open => { socket.destroy(); resolve(open); };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(1000, () => finish(false));
  });
}

test('E2 desktop peers transfer only on request and review, disarm, undo, save, reopen and close the TCP session @safety', async () => {
  const protocol = require(path.join(staged, 'mvr-xchange-protocol.cjs'));
  const { createMvrXchange } = require(path.join(staged, 'mvr-xchange.cjs'));
  const { decodeSacnPacket, SACN_OPT_STREAM_TERMINATED } = require('../../desktop/dmx-packets.cjs');
  const temp = await mkdtemp(path.join(os.tmpdir(), 'stageforge-mvr-xchange-'));
  const udp = dgram.createSocket('udp4');
  const dmxPackets = [];
  udp.on('message', data => {
    const packet = decodeSacnPacket(data);
    if (packet) dmxPackets.push(packet);
  });
  const peerEvents = [];
  const url = 'stageforge://app/';
  const senderFrame = { url };
  const sender = { id: 1, mainFrame: senderFrame, getURL: () => url, isDestroyed: () => false,
    send: (_channel, event) => peerEvents.push(event) };
  const peer = createMvrXchange({ protocol, listInterfaces: () => [{ address: loopback, internal: true, name: 'Loopback' }] });
  const authority = { revision: 'e2-peer', generation: 1 };
  const control = command => peer.onControl({ sender, senderFrame }, { authority, ...command });
  let app;
  try {
    await new Promise((resolve, reject) => {
      udp.once('error', reject);
      udp.bind(0, loopback, resolve);
    });
    const packaged = process.env.STAGEFORGE_DESKTOP_EXE;
    const profile = `--user-data-dir=${path.join(temp, 'profile')}`;
    app = await electron.launch(packaged ? { executablePath: path.resolve(packaged), args: [profile] } : {
      executablePath: require('electron'), args: [staged, profile],
      env: { ...process.env, STAGEFORGE_DMX_TEST_PORT: String(udp.address().port) },
    });
    const page = await app.firstWindow();
    await page.goto('stageforge://app/?probe', { waitUntil: 'domcontentloaded' });
    await openShow(page, fixture);
    const baselinePath = path.join(temp, 'baseline.stageforge.show.json');
    const baseline = await saveShow(app, page, baselinePath);
    const beforeRig = await rig(page);
    const remoteRig = structuredClone(baseline.rig);
    remoteRig.trussPods[0].x += 0.75;
    const bytes = await exportRevision(remoteRig, baseline.stage, baseline.interchange);
    await armLiveDmx(page);
    if (!packaged) await expect.poll(() => dmxPackets.length).toBeGreaterThan(0);

    const { panel, port } = await startExchange(page);
    await control({ type: 'start', config: { address: loopback, port: 0 } });
    await control({ type: 'connect', host: loopback, port });
    await expect.poll(() => peerEvents.some(event => event.type === 'peer' && event.connected)).toBe(true);
    await control({ type: 'offer', fileName: 'truss-revision.mvr', comment: 'Move the front truss', bytes });
    await expect(panel.getByText('Move the front truss', { exact: true })).toBeVisible();
    const review = page.getByRole('dialog', { name: 'MVR-xchange Review', exact: true });
    await expect(review).toHaveCount(0);
    expect(await rig(page)).toEqual(beforeRig);

    await button(panel, 'Request transfer').click();
    await expect(review).toBeVisible();
    await expect(review).toContainText('Local cues, takes, and media preserved');
    await expect(page.getByTestId('live-dmx-badge')).toBeVisible();
    expect(await rig(page)).toEqual(beforeRig);
    const beforeAccept = dmxPackets.length;
    await button(review, 'Accept').click();
    await expect(review).toBeHidden();
    await expect(page.getByTestId('live-dmx-badge')).toHaveCount(0);
    await expect(page.getByTestId('live-dmx-stopped-badge')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.stageforgeDesktop.dmxControl({ type: 'getStatus' }).then(value => value.enabled))).toBe(false);
    if (!packaged) {
      await expect.poll(() => dmxPackets.slice(beforeAccept).some(packet =>
        (packet.options & SACN_OPT_STREAM_TERMINATED) && packet.slots.every(slot => slot === 0))).toBe(true);
    }
    await expect.poll(async () => (await rig(page)).trussPods[0].x).toBe(remoteRig.trussPods[0].x);

    await button(page, 'Undo document edit').click();
    await expect.poll(() => rig(page)).toEqual(beforeRig);
    await expect(button(page, 'Undo document edit')).toBeDisabled();
    await button(page, 'Redo document edit').click();
    await expect.poll(async () => (await rig(page)).trussPods[0].x).toBe(remoteRig.trussPods[0].x);
    const acceptedPath = path.join(temp, 'accepted.stageforge.show.json');
    const accepted = await saveShow(app, page, acceptedPath);
    expect(accepted).toMatchObject({ cues: baseline.cues, timeline: baseline.timeline, media: baseline.media });
    expect(accepted.stage.screenEvents).toEqual(baseline.stage.screenEvents);

    if (!(await panel.isVisible())) await button(await openFiles(page), 'MVR-xchange').click();
    await button(panel, 'Stop session').click();
    await expect(panel.getByTestId('mvr-xchange-status')).toHaveText('Off');
    await expect.poll(() => canConnect(port)).toBe(false);
    await expect.poll(() => peerEvents.some(event => event.type === 'peer' && !event.connected)).toBe(true);

    const switched = await startExchange(page);
    await button(switched.panel, 'Close MVR-xchange').click();
    await openShow(page, baselinePath);
    await expect.poll(() => canConnect(switched.port)).toBe(false);
    await expect.poll(() => rig(page)).toEqual(beforeRig);
    await openShow(page, acceptedPath);
    await expect.poll(async () => (await rig(page)).trussPods[0].x).toBe(remoteRig.trussPods[0].x);

    const beforeConcert = await rig(page);
    const concertSession = await startExchange(page);
    await control({ type: 'connect', host: loopback, port: concertSession.port });
    await control({ type: 'offer', fileName: 'concert-boundary.mvr', comment: 'Pending desktop revision', bytes });
    const concertOffer = concertSession.panel.getByRole('listitem').filter({ hasText: 'Pending desktop revision' });
    await button(concertOffer, 'Request transfer').click();
    await expect(review).toBeVisible();
    await button(page, 'Audio settings').click();
    await page.getByRole('group', { name: 'Detroit 7-Act Concert' }).getByRole('button', { name: /Play Concert/i }).click();
    await expect(page.getByTestId('studio-concert-bar')).toBeVisible();
    await expect(review).toBeHidden();
    await expect.poll(() => canConnect(concertSession.port)).toBe(false);
    const duringConcertFiles = await openFiles(page);
    await expect(button(duringConcertFiles, 'MVR-xchange')).toHaveCount(0);
    await button(duringConcertFiles, 'Close Show files').click();
    await button(page, 'Shows and demos').click();
    await page.getByTestId('shows-exit-detroit').click();
    await expect.poll(() => rig(page)).toEqual(beforeConcert);
    await expect(review).toBeHidden();

    const trackedViewer = await startExchange(page);
    await button(trackedViewer.panel, 'Close MVR-xchange').click();
    await openShow(page, baselinePath, true);
    await expect(button(page, 'Exit viewer')).toBeVisible();
    await expect.poll(() => canConnect(trackedViewer.port)).toBe(false);
    const viewerStart = () => page.evaluate(async () => window.stageforgeDesktop.mvrXchange({
      type: 'start', authority: { revision: 'viewer', generation: 100 }, config: { address: '127.0.0.1', port: 0 },
    }).catch(error => String(error)));
    expect(await viewerStart()).toContain('authorized desktop editor');
    await button(page, 'Exit viewer').click();

    const viewerSession = await startExchange(page);
    await page.goto('stageforge://app/?probe&view', { waitUntil: 'domcontentloaded' });
    await expect(button(page, 'MVR-xchange')).toHaveCount(0);
    await expect.poll(() => canConnect(viewerSession.port)).toBe(false);
    expect(await viewerStart()).toContain('authorized desktop editor');

    await page.goto('stageforge://app/?probe', { waitUntil: 'domcontentloaded' });
    const exiting = await startExchange(page);
    await app.close();
    app = null;
    await expect.poll(() => canConnect(exiting.port)).toBe(false);
  } finally {
    await app?.close().catch(() => {});
    await peer.stopForWindow();
    await new Promise(resolve => { try { udp.close(resolve); } catch { resolve(); } });
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
