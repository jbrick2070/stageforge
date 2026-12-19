import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { p2Rehearsal, schema } from '../support/p2-rehearsal.mjs';

const key = 'stageforge.design.v1';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const files = page => page.getByRole('dialog', { name: 'Show files', exact: true });
const monitor = page => page.getByRole('complementary', { name: 'DMX monitor', exact: true });
const showPayload = show => ({ name: 'p2.stageforge.show.json', buffer: Buffer.from(JSON.stringify(show)), mimeType: 'application/json' });
const savedRaw = page => page.evaluate(storageKey => localStorage.getItem(storageKey), key);

async function exportOpenShow(page) {
  const downloading = page.waitForEvent('download');
  await button(files(page), 'Save show JSON').press('Enter');
  return JSON.parse(await readFile(await (await downloading).path(), 'utf8'));
}

async function openShow(page, show, viewer = false) {
  await button(page, 'Show files').press('Enter');
  if (!viewer && (await page.locator('main').getAttribute('data-file-dirty')) === 'true') {
    page.once('dialog', (d) => void d.accept());
  }
  await files(page).getByLabel(viewer ? 'Open show in viewer' : 'Open show file').setInputFiles(showPayload(show));
  await expect(files(page)).toBeHidden();
}

async function openRigBuilder(page) {
  await button(page, 'Rig builder').press('Enter');
  return page.locator('aside').filter({ hasText: 'LOAD VENUE & RIG PRESET' });
}

function legacyShow() {
  const show = p2Rehearsal();
  show.version = 6;
  show.$schema = schema(6);
  show.rig.trussPods[0].fixtures = show.rig.trussPods[0].fixtures.slice(0, 2);
  show.rig.floorFx = [];
  return show;
}

async function checkExtendedShow(page, devBuffers) {
  await page.goto('/?probe');
  const show = p2Rehearsal();
  await openShow(page, show);
  if (devBuffers) await expect.poll(() => page.evaluate(() => window.stageforgeProbe.simulatedDmxSnapshot()[3]?.[2])).toBeGreaterThan(5);
  const readBuffers = () => page.evaluate(() => {
    const p = window.stageforgeProbe;
    return { legacy: p.dmxSnapshot(), extended: p.simulatedDmxSnapshot?.(), physical: p.physicalDmxSnapshot(), seq: p.controlLoopHealth().seq };
  });
  let initial;
  await expect.poll(async () => {
    initial = await readBuffers();
    return initial.physical.u2.slice(0, 3).some(Boolean);
  }).toBe(true);
  if (devBuffers) expect(initial.extended[3][22]).toBeGreaterThan(5);
  if (devBuffers) expect(initial.extended[3][100]).toBeGreaterThan(5);
  if (devBuffers) expect(initial.extended[16][511]).toBeGreaterThan(5);
  expect(initial.physical.u2.slice(0, 3).some(Boolean)).toBe(true);

  await button(page, 'DMX monitor').press('Enter');
  const drawer = monitor(page);
  await drawer.getByLabel('Extended DMX universe').selectOption('3');
  await button(drawer, 'PATCH').press('Enter');
  const beams = drawer.locator('details').filter({ hasText: 'Sharpy Vector ×2' });
  await beams.locator('summary').press('Enter');
  await expect(beams.getByTestId('dmx-patch-unit')).toHaveText([
    '#1 · U3.001–020 · Patch valid', '#2 · U3.021–040 · Patch valid',
  ]);
  await drawer.getByTestId('dmx-monitor-mode-phys').press('Enter');
  await expect(drawer.getByText('U3 is unavailable on current physical transports.')).toBeVisible();
  await drawer.getByLabel('Extended DMX universe').selectOption('4');
  await expect(drawer.getByText('U4 has no patch.')).toBeVisible();
  await button(drawer, 'Close DMX monitor').press('Enter');

  const immediate = await page.evaluate(() => {
    document.body.focus();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true }));
    const p = window.stageforgeProbe;
    return { u1: p.dmxSnapshot().u1, physicalU2: p.physicalDmxSnapshot().u2, extended: p.simulatedDmxSnapshot?.() };
  });
  expect(immediate.u1.some(Boolean)).toBe(false);
  expect(immediate.physicalU2.some(Boolean)).toBe(false);
  if (devBuffers) expect(immediate.extended[3].some(Boolean)).toBe(false);
  if (devBuffers) expect(immediate.extended[16].some(Boolean)).toBe(false);
  const heldTick = await page.evaluate(() => {
    const p = window.stageforgeProbe;
    p.stepAndReadLuminance(16);
    return [p.dmxSnapshot().u1, p.simulatedDmxSnapshot?.()[3]].filter(Boolean).map(bytes => bytes.slice(0, 3).map(Boolean));
  });
  expect(heldTick).toEqual(devBuffers ? [[true, true, false], [true, true, false]] : [[true, true, false]]);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await readBuffers()).physical.u2.slice(0, 3)).toEqual(initial.physical.u2.slice(0, 3));
  if (devBuffers) await expect.poll(async () => (await readBuffers()).extended[3][2]).toBeGreaterThan(5);

  const conflicting = structuredClone(show);
  conflicting.rig.trussPods[0].fixtures.push({ ...show.rig.trussPods[0].fixtures[2], id: 'conflict', count: 1 });
  await openShow(page, conflicting);
  // Import can finish before the next animation frame repopulates output.
  let afterConflict = await readBuffers();
  const importedSeq = afterConflict.seq;
  await expect.poll(async () => {
    afterConflict = await readBuffers();
    return afterConflict.seq;
  }).toBeGreaterThan(importedSeq);
  if (devBuffers) expect(afterConflict.extended[3][22]).toBeGreaterThan(5);
  if (devBuffers) expect(afterConflict.extended[3].slice(0, 20).some(Boolean)).toBe(false);
  expect(afterConflict.legacy.u2.slice(0, 3)).toEqual(initial.legacy.u2.slice(0, 3));
  expect(afterConflict.physical.u2.slice(0, 3)).toEqual(initial.physical.u2.slice(0, 3));

  await openShow(page, show);
  await button(page, 'Show files').press('Enter');
  await expect(button(files(page), 'Rig only JSON')).toBeDisabled();
  await expect(files(page).getByText(/This design uses U3–U16/)).toBeVisible();
  const exported = await exportOpenShow(page);
  expect(exported.version).toBe(15);
  expect(exported.rig.trussPods[0].fixtures.map(item => [item.dmxUniverse, item.dmxStartChannel])).toEqual([[1, 1], [2, 1], [3, 1]]);
  await button(files(page), 'Close Show files').press('Enter');
  const storageBeforeViewer = await savedRaw(page);
  await openShow(page, exported, true);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.viewerMode())).toBe(true);
  if (devBuffers) await expect.poll(() => page.evaluate(() => window.stageforgeProbe.simulatedDmxSnapshot()[3]?.[2])).toBeGreaterThan(5);
  expect(await savedRaw(page)).toBe(storageBeforeViewer);
}

test('P2 opens and saves three equal addresses, monitors the patch and preserves physical U2 @safety', async ({ page }) => {
  await checkExtendedShow(page, false);
});

test('P2 extended SIM U3 and U16 honor blackout, conflicts and Viewer import @safety @dev-probe', async ({ page }) => {
  test.skip(process.env.PW_PRODUCTION === '1', 'Immediate extended SIM buffer snapshots require the development probe.');
  await checkExtendedShow(page, true);
});

test('P2 applies Stage Designer edits from a v15 show and a saved design without changing the extended patch @safety', async ({ page }) => {
  await page.goto('/?probe');
  const show = p2Rehearsal();
  const authored = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
  show.stage = { ...authored.stage, screenEvents: [] };
  const assignments = rig => [...rig.trussPods.flatMap(pod => pod.fixtures), ...rig.floorFx].map(
    fixture => [fixture.id, fixture.dmxUniverse, fixture.dmxStartChannel, fixture.dmxChannels],
  );
  const patch = assignments(show.rig);
  expect(patch).toEqual(expect.arrayContaining([['wide-reserve', 3, 1, 20], ['Last Hazer', 16, 512, 1]]));
  await openShow(page, show);
  const plan = page.getByRole('dialog', { name: 'Stage designer', exact: true });
  const label = plan.getByLabel('Screen label', { exact: true });
  const applyScreenLabel = async (before, after) => {
    await expect(plan).toBeVisible();
    await plan.getByLabel('Plan objects').selectOption('w:side-led');
    await expect(label).toHaveValue(before);
    await label.fill(after);
    await label.press('Enter');
    await button(plan, 'Apply design').click();
    await expect(plan).toBeHidden();
  };
  const checkExport = async screenLabel => {
    await button(page, 'Show files').press('Enter');
    const exported = await exportOpenShow(page);
    // Opening Stage Designer assigns IDs to the legacy layout, which requires v19.
    expect(exported.version).toBe(19);
    expect(exported.rig.name).toBe(show.rig.name);
    expect(assignments(exported.rig)).toEqual(patch);
    expect(exported.stage.walls.find(wall => wall.id === 'side-led')?.label).toBe(screenLabel);
    await button(files(page), 'Close Show files').press('Enter');
    return exported.stage.layout;
  };

  await button(page, 'Design stage').click();
  await applyScreenLabel('Stage right', 'Deck relay');
  const layout = await checkExport('Deck relay');
  const ids = [...layout.trusses, ...layout.hangs, ...layout.props].map(item => item.id);
  for (const id of ids) expect(id).toMatch(/^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/);
  expect(new Set(ids).size).toBe(4);
  const saved = await savedRaw(page);
  expect(JSON.parse(saved).current.stage.walls.find(wall => wall.id === 'side-led')?.label).toBe('Deck relay');

  await openShow(page, { ...p2Rehearsal(), rig: { ...show.rig, name: 'Other live design' } });
  const builder = await openRigBuilder(page);
  await expect(builder.getByText('Other live design', { exact: true })).toBeVisible();
  expect(await savedRaw(page)).toBe(saved);
  await button(builder, 'Open saved design').press('Enter');
  await applyScreenLabel('Deck relay', 'Recalled relay');
  await button(builder, 'Close Rig Builder').press('Enter');
  expect(await checkExport('Recalled relay')).toEqual(layout);
});

test('P2 adopts fixture edits after a protected Show open and atomically recovers a local draft after a failed pagehide save @safety', async ({ page }) => {
  const legacy = legacyShow().rig;
  await page.addInitScript(({ key, legacy }) => {
    if (!sessionStorage.getItem('seeded-p2')) {
      localStorage.setItem(key, JSON.stringify(legacy));
      sessionStorage.setItem('seeded-p2', '1');
    }
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key && window.failP2Write) throw new DOMException('Quota', 'QuotaExceededError');
      return setItem.call(this, name, value);
    };
  }, { key, legacy });
  await page.goto('/?probe');
  const before = await savedRaw(page);
  const show = p2Rehearsal();
  const authored = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
  show.rig.name = 'Edited local draft';
  show.stage = authored.stage;
  show.timeline = { durationMs: 16000, events: [{ ...authored.timeline.events[0], cueId: 'steady', look: show.look }] };
  show.media = authored.media;
  await openShow(page, show);
  expect(await savedRaw(page)).toBe(before);
  const builder = await openRigBuilder(page);
  await button(builder, 'Open saved design').press('Enter');
  const plan = page.getByRole('dialog', { name: 'Stage designer', exact: true });
  await button(plan, 'Cancel').press('Enter');
  await expect(plan).toBeHidden();
  await expect(builder.getByText('Edited local draft', { exact: true })).toBeVisible();
  expect(await savedRaw(page)).toBe(before);
  await page.evaluate(() => { window.failP2Write = true; });
  await builder.getByLabel('DMX universe for Wash One on Main truss').selectOption('4');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  expect(await savedRaw(page)).toBe(before);
  await button(builder, 'Close Rig Builder').press('Enter');
  await button(page, 'Show files').press('Enter');
  await expect(files(page).getByText(/previous save remains intact/)).toBeVisible();
  const beforeDecline = await exportOpenShow(page);
  expect(beforeDecline.cues).toHaveLength(1);
  expect(beforeDecline.timeline.events).toHaveLength(1);
  expect(beforeDecline.media.music.name).toBe('Arena Anthem');
  const confirmation = page.waitForEvent('dialog');
  const attemptingRestore = button(files(page), 'Restore saved design').press('Enter');
  const dialog = await confirmation;
  const declinedMessage = dialog.message();
  await dialog.dismiss();
  await attemptingRestore;
  expect(declinedMessage).toContain('clears the current cue list, take and show media assignments');
  expect(declinedMessage).toContain('The unsaved local design waiting to be saved will be discarded.');
  await expect(button(files(page), 'Retry local design save')).toBeEnabled();
  expect(await savedRaw(page)).toBe(before);
  expect(await exportOpenShow(page)).toEqual(beforeDecline);
  await page.evaluate(() => { window.failP2Write = false; });
  await button(files(page), 'Retry local design save').press('Enter');
  const record = JSON.parse(await savedRaw(page));
  expect(record.current.rig.trussPods[0].fixtures[0].dmxUniverse).toBe(4);
  expect(record.current.stage.screenEvents).toEqual(show.stage.screenEvents);
  expect(record.previous.rig).toEqual(legacy);

  await page.reload();
  await button(page, 'Show files').press('Enter');
  await expect(files(page).getByText('Edited local draft', { exact: true })).toBeVisible();
  await expect(files(page).getByText(/Files to relink:.*blue-raster\.mp4/)).toBeVisible();
  await expect(files(page).getByText(/Recorded actions.*5 events/)).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await button(files(page), 'Restore previous design').press('Enter');
  await expect(files(page)).toBeHidden();
  const restored = JSON.parse(await savedRaw(page));
  expect(restored.current.rig.name).toBe(legacy.name);
  expect(restored.previous.rig.name).toBe('Edited local draft');
});

test('P2 Retry rotates in the disk design when the initial local read was denied @safety', async ({ page }) => {
  const prior = { rig: { ...legacyShow().rig, name: 'Existing disk design' } };
  const older = { rig: { ...legacyShow().rig, name: 'Older disk design' } };
  const raw = JSON.stringify({ format: 'stageforge-local-design', version: 1, current: prior, previous: older });
  await page.addInitScript(({ key, raw }) => {
    localStorage.setItem(key, raw);
    const get = Storage.prototype.getItem;
    const set = Storage.prototype.setItem;
    window.p2Disk = { readDenied: true, writeDenied: true, inspect: () => get.call(localStorage, key) };
    Storage.prototype.getItem = function (name) {
      if (this === localStorage && name === key && window.p2Disk.readDenied) throw new DOMException('Denied', 'SecurityError');
      return get.call(this, name);
    };
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key && window.p2Disk.writeDenied) throw new DOMException('Quota', 'QuotaExceededError');
      return set.call(this, name, value);
    };
  }, { key, raw });
  await page.goto('/?probe');
  const show = p2Rehearsal();
  show.rig.name = 'Queued editor design';
  await openShow(page, show);
  const builder = await openRigBuilder(page);
  await builder.getByLabel('DMX universe for Wash One on Main truss').selectOption('4');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  expect(await page.evaluate(() => window.p2Disk.inspect())).toBe(raw);
  await button(builder, 'Close Rig Builder').press('Enter');
  await button(page, 'Show files').press('Enter');
  await expect(files(page).getByText(/Local design storage is unavailable/)).toBeVisible();
  const retry = button(files(page), 'Retry local design save');
  await expect(retry).toBeEnabled();

  await page.evaluate(() => { window.p2Disk.readDenied = false; });
  await retry.press('Enter');
  await expect(files(page).getByText(/previous save remains intact/)).toBeVisible();
  expect(await savedRaw(page)).toBe(raw);
  await expect(retry).toBeEnabled();
  await page.evaluate(() => { window.p2Disk.writeDenied = false; });
  await retry.press('Enter');
  await expect(retry).toHaveCount(0);
  const saved = JSON.parse(await savedRaw(page));
  expect(saved.current.rig.name).toBe('Queued editor design');
  expect(saved.current.rig.trussPods[0].fixtures[0].dmxUniverse).toBe(4);
  expect(saved.previous).toEqual(prior);
});

const designEnvelope = (current, previous) => JSON.stringify({ format: 'stageforge-local-design', version: 1, current, previous });

async function installMockAi(page, raw) {
  await page.addInitScript(({ key, raw }) => {
    if (!sessionStorage.getItem('seeded-p2-ai')) {
      localStorage.setItem(key, raw);
      sessionStorage.setItem('seeded-p2-ai', '1');
    }
    const setItem = Storage.prototype.setItem;
    window.p2AiWriteDenied = false;
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key && window.p2AiWriteDenied) throw new DOMException('Quota', 'QuotaExceededError');
      return setItem.call(this, name, value);
    };
    let request;
    const replies = new Map();
    let status = { enabled: false, state: 'off', generation: 0, port: null, token: null, url: null,
      activeSessions: 0, activeToolCalls: 0, lastError: null };
    window.stageforgeDesktop = {
      onRigCommand: () => () => {},
      aiBridgeControl: async ({ type, config }) => {
        if (type === 'enable') status = { ...status, enabled: true, state: 'on', generation: 1, port: config.port };
        return status;
      },
      onAiBridgeStatus: () => () => {},
      onAiBridgeRequest: handler => { request = handler; return () => { request = undefined; }; },
      replyAiBridgeRequest: async response => {
        const reply = replies.get(response.requestId);
        replies.delete(response.requestId);
        reply?.(response);
        return true;
      },
    };
    window.sendP2Ai = (tool, args) => new Promise(resolve => {
      const requestId = crypto.randomUUID();
      replies.set(requestId, resolve);
      request({ requestId, bridgeGeneration: status.generation,
        deadlineMs: Date.now() + 15000, tool, arguments: args });
    });
  }, { key, raw });
}

async function enableAi(page) {
  await button(page, 'Show control').press('Enter');
  await page.getByTestId('ai-bridge-enable').press('Enter');
  await expect(page.getByTestId('ai-bridge-status')).toContainText('ON');
  await button(page, 'Close show control').press('Enter');
}

async function callAi(page, tool, args) {
  const response = await page.evaluate(([tool, args]) => window.sendP2Ai(tool, args), [tool, args]);
  expect(response.ok, `${tool}: ${response.error ?? 'request failed'}`).toBe(true);
  return response.result;
}

async function sendAiProposal(page, tool, args) {
  expect(await callAi(page, tool, args)).toMatchObject({ status: 'pending' });
  await expect(page.getByTestId('ai-proposal-banner')).toBeVisible();
}

async function acceptAiProposal(page, tool, args) {
  await sendAiProposal(page, tool, args);
  await page.getByTestId('ai-proposal-accept').press('Enter');
  await expect(page.getByTestId('ai-proposal-banner')).toBeHidden();
}

async function revertAi(page) {
  await button(page, 'Show control').press('Enter');
  await page.getByTestId('ai-bridge-revert').press('Enter');
  await expect(page.getByTestId('ai-bridge-revert')).toHaveCount(0);
  await button(page, 'Close show control').press('Enter');
}

test('an approved AI show keeps the attachment for its retained drone declaration', async ({ page }) => {
  const base = p2Rehearsal();
  await installMockAi(page, designEnvelope({ rig: base.rig }));
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true }));
  await page.goto('/?probe&no-sw');
  await button(page, 'Spectacle').click();
  const csv = 'time_ms,id,x,y,z,r,g,b\n0,a,0,10,-40,255,0,0\n4000,a,0,30,-40,0,255,0\n';
  await page.getByTestId('f4-import-file').setInputFiles({ name: 'retained.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByTestId('f4-import-commit').click();
  const assets = () => page.evaluate(() => window.stageforgeProbe.bundleAssetsDiagnostics().activeAssets);
  await expect.poll(assets).toEqual([expect.objectContaining({ role: 'drone-trajectory' })]);
  const before = await assets();
  await button(page, 'Show files').click();
  const proposal = await exportOpenShow(page);
  await button(files(page), 'Close Show files').click();
  proposal.rig.name = 'AI drone rehearsal';
  const safeProposal = JSON.parse(JSON.stringify(proposal, (key, value) => key === 'audienceScan' ? false : value));
  await enableAi(page);
  await acceptAiProposal(page, 'propose_show', { show: safeProposal });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().name)).toBe(proposal.rig.name);
  expect(await assets()).toEqual(before);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.getOfflineSessionHost().spectacle?.getSubsystem('drones')?.hydratedDroneCount)).toBe(1);
});

test('P2 AI whole-show approval rotates local designs and Revert restores the pre-AI desk @safety', async ({ page }) => {
  const baseShow = p2Rehearsal();
  baseShow.rig = { ...legacyShow().rig, name: 'Prior live design' };
  baseShow.look.primaryColor = '#2288cc';
  baseShow.look.bpm = 111;
  baseShow.look.motors.podTargets = { [baseShow.rig.trussPods[0].id]: { height: 0.4, tilt: 0 } };
  baseShow.media = {
    screen: { target: 'main-led', kind: 'image', name: 'pre-ai-wall.png', playing: false },
    music: { kind: 'file', name: 'pre-ai-music.wav', playing: false, offsetSeconds: 0 },
  };
  const older = { rig: { ...baseShow.rig, name: 'Older recovery design' } };
  await installMockAi(page, designEnvelope(older));
  await page.goto('/?probe');
  await openShow(page, baseShow);
  await button(page, 'Show files').press('Enter');
  await button(files(page), 'Save as local design').press('Enter');
  await expect(button(files(page), 'Save as local design')).toHaveCount(0);
  const raw = await savedRaw(page);
  const saved = JSON.parse(raw);
  const prior = saved.current;
  expect(saved.previous).toEqual(older);
  const preAiDesk = await exportOpenShow(page);
  expect(preAiDesk.rig.name).toBe('Prior live design');
  await button(files(page), 'Close Show files').press('Enter');
  await enableAi(page);

  await button(page, 'Edit cue list').click();
  const editor = page.getByRole('dialog', { name: 'Edit cue list' });
  await editor.getByLabel('Cue name').first().fill('Pre-AI cue edit');
  await button(editor, 'Apply cues').click();
  await expect(editor).toBeHidden();
  const undo = button(page, 'Undo document edit');
  const redo = button(page, 'Redo document edit');
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(redo).toBeEnabled();

  const proposal = p2Rehearsal();
  proposal.controls = { camera: 'overhead', volume: 0.35 };
  proposal.look.primaryColor = '#dd6633';
  proposal.look.bpm = 135;
  proposal.rig.trussPods[0].id = 'replacement-truss';
  proposal.look.motors.podTargets = { 'replacement-truss': { height: 0.5, tilt: 0 } };
  delete proposal.media;
  const authored = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
  proposal.rig.name = 'AI replacement design';
  proposal.stage = { ...authored.stage, screenEvents: [] };
  proposal.crowd = { generatorVersion: 1, seed: 91, zones: [], exclusions: [], placements: [] };
  await sendAiProposal(page, 'propose_show', { show: proposal });
  await page.getByTestId('ai-proposal-reject').press('Enter');
  await expect(page.getByTestId('ai-proposal-banner')).toBeHidden();
  expect(await savedRaw(page)).toBe(raw);
  expect(await page.evaluate(() => window.stageforgeProbe.rig().name)).toBe('Prior live design');

  // The first change can be a look. A later whole-show approval still makes this a replacement on Revert.
  await acceptAiProposal(page, 'propose_look', { patch: { primaryColor: '#ed27aa' } });
  expect((await callAi(page, 'get_state', {})).look.primaryColor).toBe('#ed27aa');
  expect(await savedRaw(page)).toBe(raw);
  await acceptAiProposal(page, 'propose_show', { show: proposal });
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  await button(page, 'Show files').press('Enter');
  const acceptedDesk = await exportOpenShow(page);
  await button(files(page), 'Close Show files').press('Enter');
  const accepted = JSON.parse(await savedRaw(page));
  expect(accepted.current.rig.name).toBe('AI replacement design');
  expect(accepted.current.stage).toEqual(proposal.stage);
  expect(accepted.current.crowd).toEqual(proposal.crowd);
  expect(accepted.previous).toEqual(prior);

  await revertAi(page);
  const reverted = JSON.parse(await savedRaw(page));
  expect(reverted.current.rig.name).toBe('Prior live design');
  expect(reverted.previous).toEqual(accepted.current);
  await button(page, 'Show files').press('Enter');
  const live = await exportOpenShow(page);
  expect(live.rig.name).toBe(preAiDesk.rig.name);
  expect(live.cues).toEqual(preAiDesk.cues);
  expect(live.look).toEqual(preAiDesk.look);
  expect(live.stage).toEqual(preAiDesk.stage);
  expect(live.crowd).toEqual(preAiDesk.crowd);
  expect(live.media).toEqual(preAiDesk.media);
  await button(files(page), 'Close Show files').press('Enter');

  await page.getByLabel('Camera view', { exact: true }).selectOption('overhead');
  await undo.click();
  await button(page, 'Show files').press('Enter');
  const undone = await exportOpenShow(page);
  expect(undone.rig).toEqual(acceptedDesk.rig);
  expect(undone.cues).toEqual(acceptedDesk.cues);
  expect(undone.look).toEqual(acceptedDesk.look);
  expect(undone.media).toEqual(acceptedDesk.media);
  expect(undone.controls.camera).toBe('overhead');
  expect(undone.controls.volume).toBe(live.controls.volume);
  await button(files(page), 'Close Show files').press('Enter');
  await redo.click();
  await button(page, 'Show files').press('Enter');
  const redone = await exportOpenShow(page);
  expect(redone.look).toEqual(preAiDesk.look);
  expect(redone.media).toEqual(preAiDesk.media);
  expect(redone.controls.camera).toBe('overhead');
});

test('P2 AI Revert restores a detached desk and its protected design history @safety', async ({ page }) => {
  const prior = { rig: { ...legacyShow().rig, name: 'Protected saved design' } };
  const older = { rig: { ...legacyShow().rig, name: 'Protected previous design' } };
  const raw = designEnvelope(prior, older);
  await installMockAi(page, raw);
  await page.goto('/?probe');
  const show = p2Rehearsal();
  show.rig.name = 'Opened detached show';
  await openShow(page, show);
  await enableAi(page);

  const look = { patch: { primaryColor: '#ed27aa' } };
  await acceptAiProposal(page, 'propose_look', look);
  expect((await callAi(page, 'get_state', {})).look.primaryColor).toBe(look.patch.primaryColor);
  await revertAi(page);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  expect(await savedRaw(page)).toBe(raw);
  await button(page, 'Show files').press('Enter');
  await expect(button(files(page), 'Save as local design')).toBeVisible();
  const before = await exportOpenShow(page);
  expect(before.rig.name).toBe(show.rig.name);
  expect(before.look.primaryColor).toBe(show.look.primaryColor);
  await button(files(page), 'Close Show files').press('Enter');

  const candidate = p2Rehearsal();
  candidate.rig.name = 'AI replacement for detached show';
  await page.evaluate(() => { window.p2AiWriteDenied = true; });
  await acceptAiProposal(page, 'propose_show', { show: candidate });
  expect((await callAi(page, 'get_state', {})).rig.name).toBe(candidate.rig.name);
  expect(await savedRaw(page)).toBe(raw);
  await revertAi(page);
  await page.evaluate(() => {
    window.p2AiWriteDenied = false;
    window.dispatchEvent(new Event('pagehide'));
  });
  expect(await savedRaw(page)).toBe(raw);

  await acceptAiProposal(page, 'propose_look', look);
  await acceptAiProposal(page, 'propose_show', { show: candidate });
  const accepted = await savedRaw(page);
  expect(JSON.parse(accepted)).toMatchObject({ current: { rig: { name: candidate.rig.name } }, previous: prior });
  await page.evaluate(() => { window.p2AiWriteDenied = true; });
  await revertAi(page);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  expect(await savedRaw(page)).toBe(accepted);

  await button(page, 'Show files').press('Enter');
  await expect(button(files(page), 'Save as local design')).toBeVisible();
  const retry = button(files(page), 'Retry local design save');
  await expect(retry).toBeEnabled();
  const reverted = await exportOpenShow(page);
  expect(reverted.rig.name).toBe(show.rig.name);
  expect(reverted.cues).toEqual(before.cues);
  expect(reverted.look).toEqual(before.look);
  await page.evaluate(() => { window.p2AiWriteDenied = false; });
  await retry.press('Enter');
  await expect(retry).toHaveCount(0);
  expect(await savedRaw(page)).toBe(raw);
  await page.reload();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig().name)).toBe(prior.rig.name);
  expect(await savedRaw(page)).toBe(raw);
});

test('P2 AI Revert retry leaves a later saved design untouched @safety', async ({ page }) => {
  const saved = { rig: { ...legacyShow().rig, name: 'Protected design before AI' } };
  await installMockAi(page, designEnvelope(saved));
  await page.goto('/?probe');
  const show = p2Rehearsal();
  show.rig.name = 'Detached before AI';
  await openShow(page, show);
  await enableAi(page);
  await acceptAiProposal(page, 'propose_show', { show: p2Rehearsal() });
  expect(JSON.parse(await savedRaw(page)).current.rig.name).toBe(p2Rehearsal().rig.name);

  await page.evaluate(() => { window.p2AiWriteDenied = true; });
  await revertAi(page);
  await button(page, 'Show files').press('Enter');
  const retry = button(files(page), 'Retry local design save');
  await expect(retry).toBeEnabled();
  const latest = designEnvelope({ rig: { ...legacyShow().rig, name: 'Later saved design' } }, saved);
  await page.evaluate(({ key, latest }) => {
    window.p2AiWriteDenied = false;
    localStorage.setItem(key, latest);
  }, { key, latest });
  await retry.press('Enter');
  await expect(retry).toHaveCount(0);
  expect(await savedRaw(page)).toBe(latest);
  expect((await exportOpenShow(page)).rig.name).toBe(show.rig.name);
});

for (const kind of ['whole show', 'wall cue']) {
  test(`P2 AI ${kind} approval waits for a distinct unsaved design and keeps it recoverable`, async ({ page }) => {
    const saved = { rig: { ...legacyShow().rig, name: 'Protected design before AI' } };
    const raw = designEnvelope(saved);
    await installMockAi(page, raw);
    await page.goto('/?probe');
    const draft = p2Rehearsal();
    draft.rig.name = 'Earlier unsaved edit';
    await openShow(page, draft);
    await page.evaluate(() => { window.p2AiWriteDenied = true; });
    const builder = await openRigBuilder(page);
    await builder.getByLabel('DMX universe for Wash One on Main truss').selectOption('4');
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    expect(await savedRaw(page)).toBe(raw);
    await button(builder, 'Close Rig Builder').press('Enter');

    const show = p2Rehearsal();
    show.rig.name = 'Detached before AI';
    const authored = JSON.parse(await readFile(new URL('../fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));
    show.stage = { ...authored.stage, screenEvents: [] };
    await openShow(page, show);
    const detachedBuilder = await openRigBuilder(page);
    await detachedBuilder.getByLabel('DMX universe for Wash Two on Main truss').selectOption('5');
    await expect(page.getByText(/An earlier local design is waiting/)).toBeVisible();
    await button(detachedBuilder, 'Close Rig Builder').press('Enter');
    await enableAi(page);
    const candidate = p2Rehearsal();
    const event = { ...authored.stage.screenEvents[0], atMs: 750 };
    const whole = kind === 'whole show';
    await sendAiProposal(page, whole ? 'propose_show' : 'propose_wall_cue', whole ? { show: candidate } : { action: 'upsert', event });
    const accept = page.getByTestId('ai-proposal-accept');
    await accept.press('Enter');
    await expect(page.getByText(/A local design is waiting to be saved/)).toBeVisible();
    await expect(accept).toBeVisible();
    expect(await savedRaw(page)).toBe(raw);

    await button(page, 'Show files').press('Enter');
    const beforeApproval = await exportOpenShow(page);
    expect(beforeApproval.rig.name).toBe(show.rig.name);
    expect(beforeApproval.rig.trussPods[0].fixtures[1].dmxUniverse).toBe(5);
    expect(beforeApproval.stage.screenEvents).toEqual([]);
    const retry = button(files(page), 'Retry local design save');
    await expect(retry).toBeEnabled();
    if (whole) {
      const downloading = page.waitForEvent('download');
      await button(files(page), 'Download unsaved design JSON · Earlier unsaved edit').press('Enter');
      const recovered = JSON.parse(await readFile(await (await downloading).path(), 'utf8'));
      expect(recovered.rig.name).toBe(draft.rig.name);
      expect(recovered.rig.trussPods[0].fixtures[0].dmxUniverse).toBe(4);
    }
    await page.evaluate(() => { window.p2AiWriteDenied = false; });
    await retry.press('Enter');
    await expect(retry).toHaveCount(0);
    const prior = await savedRaw(page);
    const persisted = JSON.parse(prior);
    expect(persisted.current.rig.name).toBe(draft.rig.name);
    expect(persisted.current.rig.trussPods[0].fixtures[0].dmxUniverse).toBe(4);
    expect(persisted.previous).toEqual(saved);
    await button(files(page), 'Close Show files').press('Enter');

    await accept.press('Enter');
    await expect(accept).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    const adopted = await savedRaw(page);
    expect(JSON.parse(adopted).previous).toEqual(persisted.current);
    if (whole) {
      expect(JSON.parse(adopted).current.rig.name).toBe(candidate.rig.name);
      await revertAi(page);
      expect(await savedRaw(page)).toBe(prior);
      expect((await callAi(page, 'get_state', {})).rig.name).toBe(show.rig.name);
    } else {
      expect(JSON.parse(adopted).current.stage.screenEvents).toEqual([event]);
      await openShow(page, candidate);
      expect(await savedRaw(page)).toBe(adopted);
    }
    await page.reload();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig().name)).toBe(whole ? draft.rig.name : show.rig.name);
    expect(await savedRaw(page)).toBe(whole ? prior : adopted);
  });
}

test('P2 manual adoption during AI Revert keeps the later save until explicit Retry @safety', async ({ page }) => {
  const saved = { rig: { ...legacyShow().rig, name: 'Protected design before AI' } };
  await installMockAi(page, designEnvelope(saved));
  await page.goto('/?probe');
  const show = p2Rehearsal();
  show.rig.name = 'Detached before AI';
  await openShow(page, show);
  await enableAi(page);
  await acceptAiProposal(page, 'propose_show', { show: p2Rehearsal() });
  await page.evaluate(() => { window.p2AiWriteDenied = true; });
  await revertAi(page);
  await button(page, 'Show files').press('Enter');
  const retry = button(files(page), 'Retry local design save');
  await expect(retry).toBeEnabled();

  const laterDesign = { rig: { ...legacyShow().rig, name: 'Later saved design' } };
  const later = designEnvelope(laterDesign, saved);
  await page.evaluate(({ key, later }) => {
    window.p2AiWriteDenied = false;
    localStorage.setItem(key, later);
  }, { key, later });
  await button(files(page), 'Save as local design').press('Enter');
  await expect(files(page).getByText(/A later save is in place/)).toBeVisible();
  await expect(retry).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  expect(await savedRaw(page)).toBe(later);
  await retry.press('Enter');
  await expect(retry).toHaveCount(0);
  expect(JSON.parse(await savedRaw(page))).toMatchObject({ current: { rig: { name: show.rig.name } }, previous: laterDesign });
});

async function installMockDmx(page, order) {
  await page.addInitScript(order => {
    let listener;
    let running;
    let resolveGo;
    let resolveScan;
    const idle = { state: 'idle', enabled: false, protocol: 'sacn', iface: '127.0.0.1', rateHz: 40, measuredHz: 0,
      packetsSent: 0, degraded: false, lastError: null, universes: [3, 4], nodes: [] };
    const audit = { actions: [], frames: 0 };
    window.p2Output = {
      audit,
      publish: () => listener?.(running),
      reply: () => resolveGo?.(running),
      publishStarting: () => listener?.({ ...idle, state: 'starting', authority: running.authority }),
      finishScan: () => {
        listener?.({ ...idle, state: 'starting', authority: running.authority });
        resolveScan?.({ nodes: [], warning: null });
      },
    };
    window.stageforgeDesktop = {
      onRigCommand: () => () => {},
      onDmxStatus: callback => { listener = callback; return () => { listener = undefined; }; },
      setDmxEligibility: async ({ authority, eligible }) => { audit.actions.push({ type: 'eligibility', authority, eligible }); return true; },
      outputClaim: async action => { audit.actions.push(action); return { ok: true, reason: null }; },
      sendDmxFrame: () => { audit.frames++; return true; },
      sendDmxHeartbeat: () => true,
      dmxControl: async ({ type, authority }) => {
        if (type === 'listInterfaces') return [{ name: 'Loopback', address: '127.0.0.1', netmask: '255.0.0.0', broadcast: null, internal: true }];
        if (type === 'getStatus') return idle;
        audit.actions.push({ type, authority });
        if (type === 'disable') return { ...idle, authority: running?.authority };
        if (type === 'discover') return new Promise(resolve => { resolveScan = resolve; });
        running = { ...idle, state: 'running', enabled: true, authority };
        if (order === 'reply-first') return running;
        return new Promise(resolve => { resolveGo = resolve; });
      },
    };
  }, order);
}

async function openPreflight(page, transport = 'sacn') {
  await button(page, 'DMX monitor').press('Enter');
  await page.getByTestId('dmx-advanced-summary').press('Enter');
  await page.getByTestId(`dmx-output-mode-${transport}`).press('Enter');
  await page.getByTestId('topbar-preflight-badge').press('Enter');
  const panel = page.getByTestId('preflight-panel');
  await panel.getByTestId('preflight-run-check').press('Enter');
  for (const box of await panel.locator('input[data-testid^="preflight-ack-"]').all()) if (!await box.isChecked()) await box.check();
  return panel;
}

test('P2 authored extended patch hard-blocks both existing transports before their mock claim or chooser @safety', async ({ page }) => {
  await installMockDmx(page, 'reply-first');
  await page.goto('/?probe');
  await openShow(page, p2Rehearsal());
  const panel = await openPreflight(page);
  await expect(panel.getByText(/Logical U3 is unsupported/).first()).toBeVisible();
  await button(panel, 'Done').press('Enter');
  await expect(page.getByTestId('dmx-output-arm')).toBeDisabled();
  await page.getByTestId('dmx-output-mode-serial').press('Enter');
  await expect(page.getByTestId('dmx-output-arm')).toBeDisabled();
  expect(await page.evaluate(() => window.p2Output.audit.actions)).toEqual([]);
});

for (const order of ['push-first', 'reply-first', 'pending-revocation']) {
  test(`P2 network authority survives ${order} only while its exact Go claim is current @safety`, async ({ page }) => {
    await installMockDmx(page, order);
    await page.goto('/?probe');
    await openShow(page, legacyShow());
    const panel = await openPreflight(page, order === 'push-first' ? 'artnet' : 'sacn');
    await expect(panel.getByTestId('preflight-eligibility')).toContainText('Eligible to arm');
    await button(panel, 'Done').press('Enter');
    if (order === 'push-first') {
      await button(monitor(page), 'Scan').press('Enter');
      await expect(button(monitor(page), 'Scanning…')).toBeVisible();
    }
    await page.getByTestId('dmx-output-arm').press('Enter');
    await page.getByTestId('dmx-output-go-live').press('Enter');
    const audit = () => page.evaluate(() => window.p2Output.audit);
    await expect.poll(async () => (await audit()).actions.some(action => action.type === 'enable')).toBe(true);
    if (order === 'pending-revocation') {
      expect((await audit()).frames).toBe(0);
      const builder = await openRigBuilder(page);
      await builder.getByLabel('DMX universe for Wash One on Main truss').selectOption('3');
      await expect.poll(async () => (await audit()).actions.some(action => action.type === 'disable')).toBe(true);
      await page.evaluate(() => { window.p2Output.publish(); window.p2Output.reply(); });
      await expect(page.getByTestId('live-dmx-badge')).toHaveCount(0);
      expect((await audit()).frames).toBe(0);
      expect((await audit()).actions.some(action => action.type === 'eligibility' && !action.eligible)).toBe(true);
      return;
    }
    if (order === 'push-first') {
      await page.evaluate(() => window.p2Output.finishScan());
      await expect(button(monitor(page), 'Scan')).toBeVisible();
      await expect(page.getByTestId('live-dmx-badge')).toHaveCount(0);
      await page.evaluate(() => window.p2Output.publish());
      await expect(page.getByTestId('live-dmx-badge')).toBeVisible();
      await page.evaluate(() => window.p2Output.publishStarting());
      await expect(page.getByTestId('live-dmx-badge')).toBeVisible();
      await page.evaluate(() => window.p2Output.reply());
    } else {
      await expect(page.getByTestId('live-dmx-badge')).toBeVisible();
      await page.evaluate(() => window.p2Output.publish());
    }
    await expect.poll(async () => (await audit()).actions.some(action => action.type === 'release')).toBe(true);
    const { actions } = await audit();
    const sent = actions.find(action => action.type === 'enable');
    expect(actions.find(action => action.type === 'claim').authority).toEqual(sent.authority);
    expect(actions.find(action => action.type === 'release').authority).toEqual(sent.authority);
    expect(actions.filter(action => action.type === 'disable' || action.eligible === false)).toEqual([]);
    await page.getByTestId('dmx-advanced-summary').press('Enter');
    await expect(page.getByTestId('live-dmx-badge')).toBeVisible();
    expect((await audit()).actions.filter(action => action.type === 'disable' || action.eligible === false)).toEqual([]);
    await page.getByTestId('dmx-output-stop').press('Enter');
    await expect.poll(async () => (await audit()).actions.filter(action => action.type === 'disable').length).toBe(1);
  });
}

test('P2 browser Web Serial keeps the live lease when Advanced collapses and stops with the final black frame @safety', async ({ page }) => {
  await page.addInitScript(() => {
    const audit = { bytes: [], chooser: 0, opened: 0, closed: 0 };
    window.p2Serial = audit;
    const port = {
      writable: new WritableStream({ write: bytes => audit.bytes.push(Array.from(bytes.slice(5, 8))) }),
      open: async () => { audit.opened++; }, close: async () => { audit.closed++; },
    };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: { requestPort: async () => { audit.chooser++; return port; } } });
  });
  await page.goto('/?probe');
  await openShow(page, legacyShow());
  const panel = await openPreflight(page, 'serial');
  await expect(panel.getByTestId('preflight-eligibility')).toContainText('Eligible to arm');
  await button(panel, 'Done').press('Enter');
  await page.getByTestId('dmx-output-arm').press('Enter');
  await page.getByTestId('dmx-output-go-live').press('Enter');
  const read = () => page.evaluate(() => window.p2Serial);
  await expect.poll(async () => (await read()).bytes.find(sample => sample.some(Boolean))).toBeTruthy();
  const lit = (await read()).bytes.at(-1);
  await page.getByTestId('dmx-advanced-summary').press('Enter');
  await expect(page.getByTestId('live-dmx-badge')).toBeVisible();
  await page.evaluate(() => window.stageforgeProbe.patchShowState({ masterDimmer: 0.25 }));
  await expect.poll(async () => (await read()).bytes.at(-1)).not.toEqual(lit);
  expect(await read()).toMatchObject({ chooser: 1, opened: 1, closed: 0 });
  await page.getByTestId('dmx-output-stop').press('Enter');
  await expect.poll(async () => (await read()).closed).toBe(1);
  expect((await read()).bytes.at(-1)).toEqual([0, 0, 0]);
});

test('P2 preserves corrupt and newer local drafts through editing and pagehide @safety', async ({ page }) => {
  for (const [raw, notice] of [
    ['broken draft JSON', /local design is unreadable/],
    [JSON.stringify({ format: 'stageforge-local-design', version: 91 }), /saved by a newer version/],
  ]) {
    await page.goto('/?probe');
    await page.evaluate(([raw, key]) => localStorage.setItem(key, raw), [raw, key]);
    await page.reload();
    await openShow(page, p2Rehearsal());
    const builder = await openRigBuilder(page);
    await builder.getByLabel('DMX universe for Wash One on Main truss').selectOption('4');
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    expect(await savedRaw(page)).toBe(raw);
    await button(builder, 'Close Rig Builder').press('Enter');
    await button(page, 'Show files').press('Enter');
    await expect(files(page).getByText(notice)).toBeVisible();
  }
});

test('AI Revert restores the authored wall look and releases its live camera @safety', async ({ page }) => {
  test.setTimeout(120_000);
  const show = p2Rehearsal();
  show.rig.ledWall.enabled = true;
  show.look.led = { ...show.look.led, visualMode: 'mandala', customMediaUrl: null, customMediaType: null,
    enabled: true, brightness: 0.42 };
  await installMockAi(page, designEnvelope({ rig: legacyShow().rig }));
  await page.addInitScript(() => {
    navigator.mediaDevices.enumerateDevices = async () => [];
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 32;
      const context = canvas.getContext('2d');
      const stream = canvas.captureStream();
      const track = stream.getVideoTracks()[0];
      window.aiCameraTrack = track;
      const timer = setInterval(() => context.fillRect(0, 0, 32, 32), 50);
      const stop = track.stop.bind(track);
      track.stop = () => { clearInterval(timer); stop(); };
      return stream;
    };
  });
  await page.goto('/?probe');
  await openShow(page, show);
  await enableAi(page);
  await button(page, 'Motors & FX').click();
  await button(page, 'Live camera').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.liveScreen().playing)).toBe(true);

  const look = { patch: { primaryColor: '#ed27aa' } };
  await acceptAiProposal(page, 'propose_look', look);
  expect((await callAi(page, 'get_state', {})).look.primaryColor).toBe(look.patch.primaryColor);
  expect(await page.evaluate(() => window.aiCameraTrack.readyState)).toBe('live');
  await revertAi(page);

  expect(await page.evaluate(() => window.aiCameraTrack.readyState)).toBe('ended');
  await expect(button(page, 'Stop live video')).toHaveCount(0);
  await button(page, 'Show files').press('Enter');
  const restored = await exportOpenShow(page);
  expect(restored.look.primaryColor).toBe(show.look.primaryColor);
  expect(restored.look.led).toMatchObject(show.look.led);
});


test('AI Stop commits a recording once and clears the abandoned redo branch @safety', async ({ page }) => {
  const show = p2Rehearsal();
  delete show.timeline;
  await installMockAi(page, designEnvelope({ rig: show.rig }));
  await page.goto('/?probe');
  await openShow(page, show);
  await enableAi(page);
  await button(page, 'Edit cue list').click();
  const editor = page.getByRole('dialog', { name: 'Edit cue list' });
  await editor.getByLabel('Cue name').first().fill('Earlier cue edit');
  await button(editor, 'Apply cues').click();
  const undo = button(page, 'Undo document edit');
  const redo = button(page, 'Redo document edit');
  const timeline = () => page.evaluate(() => window.stageforgeProbe.authoredDocument().timeline);
  await undo.click();
  await expect(redo).toBeEnabled();
  await button(page, 'Record take').click();
  await expect(button(page, 'Stop recording')).toBeVisible();
  expect(await callAi(page, 'stop', {})).toMatchObject({ ok: true });
  await expect(button(page, 'Stop recording')).toHaveCount(0);
  await expect(redo).toBeDisabled();
  const recorded = await timeline();
  expect(recorded.events.length).toBeGreaterThan(0);
  await undo.click();
  await expect.poll(timeline).toBeUndefined();
  await expect(undo).toBeDisabled();
  await redo.click();
  await expect.poll(timeline).toEqual(recorded);
});
