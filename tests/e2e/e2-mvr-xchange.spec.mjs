import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { createServer } from 'vite';
import { edgeCrowd, localOrganization } from '../support/e2-mvr-xchange-fixture.mjs';

const fixture = new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url);
const local = JSON.parse(await readFile(fixture, 'utf8'));
const loopback = '127.0.0.1';
const peerSessionId = 'a289d9da-61f1-48f3-829b-48ce2a39a6e0';
const commitUuid = '8d89f708-6027-438d-b670-197f9ba8cee2';
const organization = localOrganization(local.rig.trussPods[0].id);
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const review = page => page.getByRole('dialog', { name: 'MVR-xchange Review', exact: true });
const panel = page => page.getByRole('region', { name: 'MVR-xchange', exact: true });
const diagnostics = page => page.evaluate(() => window.stageforgeProbe.mvrXchangeDiagnostics());
const desk = page => page.evaluate(() => ({ rig: window.stageforgeProbe.rig(), ...window.stageforgeProbe.authoredDocument() }));

function mockDesktop() {
  const audit = window.e2Audit = { commands: [], stops: [], subscriptions: 0 };
  const events = new Set();
  let authority;
  let transfer;
  let dmx = null;
  const interfaces = [{ name: 'Loopback', address: '127.0.0.1', internal: true }];
  const emit = fields => { for (const listener of events) listener({ authority, ...fields }); };
  const dmxStatus = owner => ({ enabled: Boolean(dmx), authority: dmx ?? owner,
    state: dmx ? 'running' : 'idle', protocol: dmx ? 'sacn' : null, universes: dmx ? [1, 2] : null,
    nodes: [], rateHz: 40, measuredHz: 40, packetsSent: 0, degraded: false, lastError: null });
  window.e2Announce = offer => {
    emit({ type: 'peer', peerSessionId: offer.peerSessionId, connected: true, stationName: offer.stationName });
    emit({ type: 'offer', ...offer });
  };
  window.e2Deliver = (bytes, digestSha256, attempt = transfer) => emit({
    ...attempt, type: 'transfer', phase: 'received', error: null, bytes: Uint8Array.from(bytes), digestSha256,
  });
  window.stageforgeDesktop = Object.freeze({
    onRigCommand: () => () => {},
    setViewerMode: async viewer => ({ viewer }),
    onDmxStatus: () => () => {},
    setDmxEligibility: async () => true,
    outputClaim: async () => ({ ok: true, reason: null }),
    sendDmxFrame: () => true,
    sendDmxHeartbeat: () => true,
    dmxControl: async command => {
      if (command.type === 'listInterfaces') return interfaces;
      if (command.type === 'enable') dmx = command.authority;
      if (command.type === 'disable') {
        if (dmx) audit.stops.push(window.stageforgeProbe.rig().trussPods[0].x);
        dmx = null;
      }
      return dmxStatus(command.authority);
    },
    mvrXchange: async command => {
      audit.commands.push(command);
      if (command.type === 'listInterfaces') return interfaces;
      if (command.type === 'start') {
        authority = command.authority;
        return { authority, type: 'status', phase: 'listening', port: 54321, error: null };
      }
      if (command.type === 'stop' || command.type === 'document') {
        emit({ type: 'status', phase: 'off', port: null, error: null });
        return true;
      }
      if (command.type === 'request') {
        transfer = { transferId: command.transferId, peerSessionId: command.peerSessionId, commitUuid: command.commitUuid };
        emit({ ...transfer, type: 'transfer', phase: 'receiving', error: null });
      }
      if (command.type === 'cancel') emit({ ...transfer, type: 'transfer', phase: 'cancelled', error: null });
      return true;
    },
    onMvrXchangeEvent: listener => {
      audit.subscriptions++;
      events.add(listener);
      return () => events.delete(listener);
    },
  });
}

async function makeRevision({ removeWall = false, organization, stageWidth } = {}) {
  const compiler = await createServer({ configFile: false, appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
  try {
    const { exportMvr } = await compiler.ssrLoadModule('/src/interchange/mvr/exportMvr.ts');
    const rig = structuredClone(local.rig);
    rig.trussPods[0].x += 0.75;
    if (stageWidth !== undefined) {
      rig.stageWidth = stageWidth;
      rig.platforms.find(deck => deck.id === 'main-deck').width = stageWidth;
    }
    const stage = { ...structuredClone(local.stage), screenEvents: [] };
    if (organization) stage.organization = organization;
    if (removeWall) {
      stage.walls = stage.walls.filter(wall => wall.id !== 'side-led');
      stage.walls.push({ id: 'backup-led', label: 'Backup wall', x: -4, y: 2, z: -2, width: 1.5, height: 2 });
    }
    const bytes = exportMvr(rig, stage, '1');
    return { x: rig.trussPods[0].x, bytes: [...bytes], digest: createHash('sha256').update(bytes).digest('hex') };
  } finally {
    await compiler.close();
  }
}

async function showFiles(page) {
  await button(page, 'Show files').click();
  return page.getByRole('dialog', { name: 'Show files', exact: true });
}

const upload = show => ({ name: 'local.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)) });
const showV20 = overrides => upload({ ...local, version: 20, $schema: local.$schema.replace('show-v3', 'show-v20'), ...overrides });

async function openShow(page, source = upload(local)) {
  const files = await showFiles(page);
  if ((await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await files.getByLabel('Open show file').setInputFiles(source);
  await expect(files).toBeHidden();
}

async function start(page) {
  await button(await showFiles(page), 'MVR-xchange').click();
  await panel(page).getByRole('combobox', { name: 'Network interface', exact: true }).selectOption(loopback);
  await panel(page).getByLabel('TCP port').fill('0');
  await button(panel(page), 'Start session').click();
  await expect(panel(page).getByTestId('mvr-xchange-status')).toHaveText('Listening');
}

async function announce(page, revision) {
  await page.evaluate(offer => window.e2Announce(offer), {
    peerSessionId, commitUuid, stationName: 'StageForge loopback peer', fileName: 'revision.mvr',
    comment: 'Adjust the front truss', fileSize: revision.bytes.length,
  });
  await expect(panel(page).getByText('Adjust the front truss')).toBeVisible();
}

const deliver = (page, revision, attempt) => page.evaluate(({ bytes, digest, attempt }) => window.e2Deliver(bytes, digest, attempt), {
  ...revision, attempt,
});

async function reviewRevision(page, revision) {
  await start(page);
  await announce(page, revision);
  await button(panel(page), 'Request transfer').click();
  await deliver(page, revision);
  const dialog = review(page);
  await expect(dialog).toBeVisible();
  return dialog;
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
  for (const box of await preflight.locator('input[data-testid^="preflight-ack-"], input[data-testid^="preflight-laser-inhibit-"]').all()) await box.check();
  await expect(preflight.getByTestId('preflight-eligibility')).toContainText('Eligible to arm');
  await button(preflight, 'Done').click();
  await page.getByTestId('dmx-output-arm').click();
  await page.getByTestId('dmx-output-go-live').click();
  await expect(page.getByTestId('live-dmx-badge')).toBeVisible();
  await button(page, 'Close DMX monitor').click();
}

test('offers are request-only, cancel and retry are scoped, and a clean revision goes stale after a local cue edit @safety', async ({ page }) => {
  const revision = await makeRevision();
  await page.addInitScript(mockDesktop);
  await page.goto('/?probe');
  await openShow(page);
  const before = await desk(page);
  await start(page);
  await announce(page, revision);
  await expect(review(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.e2Audit.commands.map(command => command.type))).toEqual(['listInterfaces', 'start']);
  await button(panel(page), 'Request transfer').click();
  const oldAttempt = await page.evaluate(() => window.e2Audit.commands.find(command => command.type === 'request'));
  await button(panel(page), 'Cancel transfer').click();
  await expect(panel(page)).toContainText('Transfer cancelled');
  await button(panel(page), 'Retry').click();
  await deliver(page, revision, oldAttempt);
  await expect(review(page)).toHaveCount(0);
  await deliver(page, revision);
  await expect(review(page)).toBeVisible();
  await expect(review(page)).toContainText('No warnings or losses detected');
  expect(await desk(page)).toEqual(before);
  const original = (await diagnostics(page)).proposal;
  expect(original).toMatchObject({ peerSessionId, commitUuid, digestSha256: revision.digest, stale: false });

  await button(page, 'Edit cue list').click();
  const cues = page.getByRole('dialog', { name: 'Edit cue list', exact: true });
  await cues.getByLabel('Cue name').fill('Local edit while reviewing');
  await button(cues, 'Apply cues').click();
  await expect(review(page)).toContainText('Stale proposal');
  await expect(button(review(page), 'Accept')).toBeDisabled();
  expect((await diagnostics(page)).localDocumentRevision).toBeGreaterThan(original.localDocumentRevision);
  await button(review(page), 'Re-request revision').click();
  await expect(button(panel(page), 'Cancel transfer')).toBeVisible();
  await deliver(page, revision);
  await expect(button(review(page), 'Accept')).toBeEnabled();
  expect((await diagnostics(page)).proposal.proposalId).not.toBe(original.proposalId);
  const edited = await desk(page);
  await button(review(page), 'Reject').click();
  await expect(review(page)).toHaveCount(0);
  expect(await desk(page)).toEqual(edited);

  await button(panel(page), 'Request transfer').click();
  const malformed = { ...revision, bytes: revision.bytes.with(0, 0) };
  await deliver(page, malformed);
  await expect(panel(page)).toContainText('Invalid MVR-xchange ZIP');
  await expect(review(page)).toHaveCount(0);
  expect(await desk(page)).toEqual(edited);

  await panel(page).getByLabel('Commit comment').fill('Local rig offer');
  for (let count = 1; count <= 2; count++) {
    await button(panel(page), 'Offer current rig commit').click();
    await expect.poll(() => page.evaluate(() => window.e2Audit.commands.filter(command => command.type === 'offer').length)).toBe(count);
  }
  const offers = await page.evaluate(() => window.e2Audit.commands.filter(command => command.type === 'offer')
    .map(command => ({ comment: command.comment, bytes: [...command.bytes] })));
  const layouts = offers.map(offer => {
    expect(offer.comment).toBe('Local rig offer');
    return JSON.parse(strFromU8(unzipSync(Uint8Array.from(offer.bytes))['StageForge_show.json'])).stage.layout;
  });
  expect(layouts[0].props[0].id).toMatch(/^[0-9a-f-]{36}$/i);
  expect(layouts[1]).toEqual(layouts[0]);
  expect(await desk(page)).toEqual(edited);
});

test('an explicit wall remap commits through the output barrier and persists after undo, redo and reopen @safety', async ({ page }, info) => {
  const revision = await makeRevision({ removeWall: true });
  await page.addInitScript(mockDesktop);
  await page.goto('/?probe');
  await openShow(page);
  const before = await desk(page);
  await armLiveDmx(page);
  await start(page);
  await announce(page, revision);
  await button(panel(page), 'Request transfer').click();
  await deliver(page, revision);
  const dialog = review(page);
  await expect(dialog).toBeVisible();
  await expect(button(dialog, 'Accept')).toBeDisabled();
  await expect(dialog).toContainText('Local cues, takes, and media preserved');
  expect(await desk(page)).toEqual(before);
  await dialog.getByRole('combobox', { name: 'Remap target · Stage right' }).selectOption({ label: 'Backup wall' });
  await expect(button(dialog, 'Accept')).toBeEnabled();
  await button(dialog, 'Accept').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('live-dmx-badge')).toHaveCount(0);
  expect(await page.evaluate(() => window.e2Audit.stops)).toEqual([before.rig.trussPods[0].x]);
  const accepted = await desk(page);
  expect(accepted.rig.trussPods[0].x).toBe(revision.x);
  expect(accepted.cues).toEqual(before.cues);
  expect(accepted.timeline).toEqual(before.timeline);
  expect(accepted.stage.screenEvents).toEqual(before.stage.screenEvents.map(cue => ({ ...cue, target: 'backup-led' })));

  await button(page, 'Undo document edit').click();
  expect(await desk(page)).toEqual(before);
  await expect(button(page, 'Undo document edit')).toBeDisabled();
  await button(page, 'Redo document edit').click();
  expect(await desk(page)).toEqual(accepted);
  const files = await showFiles(page);
  const saved = page.waitForEvent('download');
  await button(files, 'Save show JSON').click();
  const path = info.outputPath('accepted.stageforge.show.json');
  await (await saved).saveAs(path);
  const document = JSON.parse(await readFile(path, 'utf8'));
  expect(document.media).toMatchObject(local.media);
  const previousShowId = (await diagnostics(page)).showId;
  await button(files, 'Close Show files').click();
  await openShow(page, path);
  await expect.poll(async () => (await diagnostics(page)).showId).not.toBe(previousShowId);
  expect((await diagnostics(page)).phase).toBe('off');
  expect((await desk(page)).stage.screenEvents).toEqual(accepted.stage.screenEvents);
  expect((await desk(page)).rig.trussPods[0].x).toBe(revision.x);
});

test('a layered native offer accepts with local organization intact and Undo restores the original desk @safety', async ({ page }) => {
  const revision = await makeRevision({ organization });
  const payload = JSON.parse(strFromU8(unzipSync(Uint8Array.from(revision.bytes))['StageForge_show.json']));
  expect(payload.version).toBe(6);
  await page.addInitScript(mockDesktop);
  await page.goto('/?probe');
  await openShow(page, showV20({ stage: { ...local.stage, organization } }));
  const before = await desk(page);
  expect(before.stage.organization).toEqual(organization);
  const dialog = await reviewRevision(page, revision);
  await expect(dialog).toContainText('No warnings or losses detected');
  await expect(button(dialog, 'Accept')).toBeEnabled();
  expect(await desk(page)).toEqual(before);
  await button(dialog, 'Accept').click();
  await expect(dialog).toHaveCount(0);
  const accepted = await desk(page);
  expect(accepted.rig.trussPods[0].x).toBe(revision.x);
  expect(accepted.stage.organization).toEqual(organization);
  await button(page, 'Undo document edit').click();
  expect(await desk(page)).toEqual(before);
  await expect(button(page, 'Undo document edit')).toBeDisabled();
});

test('remote organization changes are visible in preflight and cannot replace local assignments @safety', async ({ page }) => {
  const remoteOrganization = structuredClone(organization);
  remoteOrganization.members[0].fields.department = 'Staging';
  const revision = await makeRevision({ organization: remoteOrganization });
  await page.addInitScript(mockDesktop);
  await page.goto('/?probe');
  await openShow(page, showV20({ stage: { ...local.stage, organization } }));
  const before = await desk(page);
  const dialog = await reviewRevision(page, revision);
  await expect(dialog.getByRole('region', { name: 'Blocking issues' })).toContainText('conflicts with the local layers');
  await expect(button(dialog, 'Accept')).toBeDisabled();
  await expect(button(page, 'Undo document edit')).toBeDisabled();
  expect(await desk(page)).toEqual(before);
});

test('Accept refuses a locked object before changing the document or history @safety', async ({ page }) => {
  const revision = await makeRevision();
  await page.addInitScript(mockDesktop);
  await page.addInitScript(layerId => {
    localStorage.setItem('stageforge.layer-view.v1', JSON.stringify({ [layerId]: { locked: true } }));
  }, organization.layers[0].id);
  await page.goto('/?probe');
  await openShow(page, showV20({ stage: { ...local.stage, organization } }));
  const before = await desk(page);
  const dialog = await reviewRevision(page, revision);
  const beforeRevision = (await diagnostics(page)).localDocumentRevision;
  await button(dialog, 'Accept').click();
  await expect(dialog.getByRole('alert')).toContainText('Show and unlock the affected objects');
  expect((await diagnostics(page)).localDocumentRevision).toBe(beforeRevision);
  expect(await desk(page)).toEqual(before);
  await expect(button(page, 'Undo document edit')).toBeDisabled();
});

test('a smaller remote stage cannot invalidate the local crowd or change the desk @safety', async ({ page }) => {
  const revision = await makeRevision({ stageWidth: 6 });
  await page.addInitScript(mockDesktop);
  await page.goto('/?probe');
  await openShow(page, showV20({ crowd: edgeCrowd }));
  const before = await desk(page);
  const dialog = await reviewRevision(page, revision);
  await expect(dialog).toContainText('The authored crowd does not fit this venue or stage size');
  await expect(button(dialog, 'Accept')).toBeDisabled();
  await expect(button(page, 'Undo document edit')).toBeDisabled();
  expect(await desk(page)).toEqual(before);
  await button(dialog, 'Reject').click();
  await button(panel(page), 'Close MVR-xchange').click();
  const files = await showFiles(page);
  const download = page.waitForEvent('download');
  await button(files, 'Save show JSON').click();
  const saved = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(saved.crowd).toEqual(edgeCrowd);
});

test('Pitch Viewer exposes no exchange UI and never subscribes to remote transfer events @safety', async ({ page }) => {
  await page.addInitScript(mockDesktop);
  await page.goto('/?view&probe');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.viewerMode())).toBe(true);
  await expect(button(page, 'MVR-xchange')).toHaveCount(0);
  await expect(panel(page)).toHaveCount(0);
  await expect(review(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.e2Audit)).toMatchObject({ commands: [], subscriptions: 0 });
  expect(await diagnostics(page)).toMatchObject({ phase: 'off', offers: [] });
});
