import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import { P4_CAMERA, p4Rehearsal } from '../support/p4-rehearsal.mjs';
import { sacnData } from '../support/sacn-packet.mjs';

const require = createRequire(import.meta.url);
const { createSacnUniverse } = require('../../desktop/sacn-input.cjs');
const { decodeSacnPacket } = require('../../desktop/dmx-packets.cjs');
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function mockInput(page) {
  await page.addInitScript(() => {
    let onBatch, onStatus, session, completeStart, startMode, batchId = 0;
    window.stageforgeDesktop = {
      onRigCommand: () => () => {},
      onArtNetInputStatus(listener) { onStatus = listener; return () => {}; },
      onArtNetInputBatch(listener) { onBatch = listener; return () => {}; },
      ackArtNetInput: () => true,
      async artNetInput(command) {
        if (command.type === 'listInterfaces') return [];
        if (command.type === 'document') return true;
        if (command.type === 'stop') { session = null; return true; }
        session = { command, anchorMs: 100 };
        if (startMode === 'fail') throw new Error('Could not open the sACN receive socket on the selected interface.');
        const status = { authority: command.authority, phase: 'listening', port: 5568, error: null, anchorMs: session.anchorMs };
        if (startMode === 'delay') return new Promise(resolve => { completeStart = () => resolve(status); });
        return status;
      },
    };
    window.p5Input = {
      config: () => session?.command.config,
      setStartMode: mode => { startMode = mode; },
      completeStart: () => completeStart(),
      failSocket() {
        onStatus({ authority: session.command.authority, phase: 'off', port: null,
          error: 'sACN receive socket failed.', anchorMs: session.anchorMs });
        session = null;
      },
      emit({ levels, slotTimes, lastAt, merge, advance }) {
        const sentAtMs = session.anchorMs + advance;
        const sampleAtMs = session.anchorMs + lastAt;
        const data = new Uint8Array(512);
        data.set(levels);
        const slotSampleAtMs = new Float64Array(512);
        slotSampleAtMs.set(slotTimes.map(time => session.anchorMs + time));
        onBatch({
          authority: session.command.authority, batchId: ++batchId, sentAtMs,
          rows: [{ portAddress: 3, universe: 3, state: 'active', data, sampleAtMs, slotSampleAtMs,
            sampleSeq: batchId, ageMs: sentAtMs - sampleAtMs, received: batchId, lost: 0, merge }],
          drops: { invalid: 0, unselected: 0, unmapped: 0, sequence: 0 },
        });
      },
    };
  });
}

test('P5 sACN visual preview applies priority, HTP and an older fallback to two independent dimmers @safety', async ({ page }) => {
  await mockInput(page);
  await page.clock.install();
  await page.goto('/?probe');
  const show = p4Rehearsal();
  await button(page, 'Show files').press('Enter');
  const files = page.getByRole('dialog', { name: 'Show files', exact: true });
  await files.getByLabel('Open show file').setInputFiles({
    name: 'p5.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(show)),
  });
  await expect(files).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.rig().name)).toBe(show.rig.name);
  await page.evaluate(camera => window.stageforgeProbe.setCameraPose(...camera), P4_CAMERA);
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.patchOccupancy('resolved').units
    .filter(unit => unit.groupId === 'preview-blinders').length)).toBe(2);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500);

  await button(page, 'DMX monitor').press('Enter');
  const drawer = page.getByRole('complementary', { name: 'DMX monitor', exact: true });
  await button(drawer, 'Art-Net input').press('Enter');
  await drawer.getByLabel('Input protocol').selectOption('sacn');
  const monitor = drawer.getByRole('region', { name: 'sACN input monitor', exact: true });
  await expect(monitor.getByLabel('sACN binding').locator('option')).toHaveCount(1);
  await expect(monitor.getByLabel('sACN wire universe mapping 2')).toHaveValue('3');
  await expect(monitor.getByLabel('Pinned sender mapping 2')).toHaveCount(0);
  await button(monitor, 'Start listening').press('Enter');
  await expect(monitor.getByTestId('artnet-input-status')).toHaveText('Awaiting first frame');
  expect(await page.evaluate(() => window.p5Input.config())).toMatchObject({
    protocol: 'sacn', binding: 'loopback', mappings: [{ portAddress: 1, universe: 1 }, { portAddress: 3, universe: 3 }],
  });
  const source = page.getByRole('combobox', { name: 'Level source', exact: true });
  await source.selectOption('external');

  const universe = createSacnUniverse();
  const slots = new Uint8Array(512);
  const times = new Float64Array(512);
  let clock = 0;
  async function emit(packet) {
    clock += 30;
    await page.clock.runFor(30);
    expect(universe.receive(decodeSacnPacket(sacnData(packet)), clock)).toBe('changed');
    const { lastAt, ...merge } = universe.render(slots, times);
    await page.evaluate(row => window.p5Input.emit(row), {
      levels: [...slots.slice(0, 2)], slotTimes: [...times.slice(0, 2)], lastAt, merge, advance: clock,
    });
  }
  async function verifyLevels(left, right) {
    await expect(monitor.getByTestId('artnet-input-slot-1')).toHaveAttribute('aria-label', `U3.001: ${left}`);
    await expect(monitor.getByTestId('artnet-input-slot-2')).toHaveAttribute('aria-label', `U3.002: ${right}`);
    const actual = await page.evaluate(([left, right]) => {
      const probe = window.stageforgeProbe;
      const expected = [left / 255, right / 255];
      let delivered;
      for (let step = 0; step < 12; step++) {
        probe.stepAndReadLuminance(200);
        delivered = probe.blinderPreviewPixels().lenses.map(unit => unit.deliveredLevel);
        if (delivered.length === expected.length && delivered.every((level, i) => level === expected[i])) break;
      }
      return { delivered, live: probe.dmxLive() };
    }, [left, right]);
    expect(actual).toEqual({ delivered: [left / 255, right / 255], live: false });
  }

  await emit({ slots: [0, 255] });
  await verifyLevels(0, 255);
  await emit({ cid: 2, slots: [255, 0], options: 0x80 });
  await expect(monitor.getByText(/HTP merge \(2\).*Preview Data/)).toBeVisible();
  await verifyLevels(255, 255);
  await emit({ cid: 2, sequence: 2, priority: 101, slots: [255, 0] });
  await verifyLevels(255, 0);
  await emit({ cid: 2, sequence: 3, priority: 101, options: 0x40, slots: [] });
  await verifyLevels(0, 255);
  await button(monitor, 'Stop listening').press('Enter');
  await expect(source).toHaveValue('desk');
  await expect(monitor.getByTestId('artnet-input-status')).toHaveText('Off');
  await button(drawer, 'Close DMX monitor').press('Enter');
  await button(page, 'Show files').press('Enter');
  const download = page.waitForEvent('download');
  await button(files, 'Save show JSON').press('Enter');
  const saved = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(saved.version).toBe(show.version);
  expect(saved.rig.trussPods[0].fixtures).toEqual(show.rig.trussPods[0].fixtures);
  expect(saved.look.blinderLevel).toBe(show.look.blinderLevel);
  expect(saved.cues).toEqual(show.cues);
  expect(saved).not.toHaveProperty('sacnInput');
});

test('P5 monitor shows received sACN levels when preview timing is unavailable and labels receiver failures @safety', async ({ page }) => {
  await mockInput(page);
  await page.clock.install();
  await page.goto('/?probe');
  await button(page, 'DMX monitor').click();
  const drawer = page.getByRole('complementary', { name: 'DMX monitor', exact: true });
  await button(drawer, 'Art-Net input').click();
  await drawer.getByLabel('Input protocol').selectOption('sacn');
  await expect(drawer.getByText('RECEIVED DMX · 0–255', { exact: true })).toBeVisible();
  const monitor = drawer.getByRole('region', { name: 'sACN input monitor', exact: true });
  await page.evaluate(() => window.p5Input.setStartMode('fail'));
  await button(monitor, 'Start listening').click();
  await expect(monitor.getByRole('alert')).toContainText('Could not open the sACN receive socket');
  await expect(monitor.getByTestId('level-source-status')).toHaveText('sACN stopped · receiver error');

  await page.evaluate(() => window.p5Input.setStartMode('delay'));
  await button(monitor, 'Start listening').click();
  await expect(monitor.getByTestId('artnet-input-status')).toHaveText('Starting');
  await page.clock.fastForward(2500);
  await page.evaluate(() => window.p5Input.completeStart());
  await expect(monitor.getByTestId('level-source-status')).toHaveText('Preview timing unavailable. Stop and restart sACN input.');
  await expect(monitor.getByLabel('Level source').locator('option[value="external"]')).toBeDisabled();
  await page.evaluate(() => window.p5Input.emit({
    levels: [128], slotTimes: [30], lastAt: 30, advance: 30,
    merge: { priority: 100, preview: false, winners: 1, sources: 1 },
  }));
  await expect(monitor.getByTestId('artnet-input-status')).toHaveText('Receiving');
  await expect(monitor.getByText('Priority 100 · Sources 1 · Single winner')).toBeVisible();
  await expect(monitor.getByTestId('artnet-input-slot-1')).toHaveAttribute('aria-label', 'U3.001: 128');

  await page.evaluate(() => window.p5Input.failSocket());
  await expect(monitor.getByRole('alert')).toContainText('sACN receive socket failed.');
  await button(drawer, 'Close DMX monitor').click();
  await expect(page.getByTestId('level-source-status')).toHaveText('sACN stopped · receiver error');
});
