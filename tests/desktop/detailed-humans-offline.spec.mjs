import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEGACY_CROWD_CHARACTER_IDS } from '../../src/data/crowdCharacterIds.ts';
import { detailedHumanShow } from '../fixtures/detailed-human-show.mjs';

const preparedApp = fileURLToPath(new URL('../../desktop/build/app', import.meta.url));
const executable = process.env.STAGEFORGE_DESKTOP_EXE;

test('the desktop loads real detailed humans under its offline protocol and CSP', async () => {
  const profile = await mkdtemp(path.join(tmpdir(), 'stageforge-humans-'));
  let app;
  try {
    const args = [
      '--user-data-dir=' + profile, '--proxy-server=http://localhost:9', '--proxy-bypass-list=<-loopback>',
      '--disable-quic', '--disable-background-networking', '--disable-http-cache',
    ];
    app = await electron.launch(executable
      ? { executablePath: path.resolve(executable), args }
      : { executablePath: createRequire(import.meta.url)('electron'), args: [preparedApp, ...args] });
    await app.evaluate(({ session }) => {
      globalThis.externalHumanRequests = [];
      session.defaultSession.webRequest.onBeforeRequest((request, respond) => {
        const cancel = /^(?:https?|wss?|ftp):/i.test(request.url);
        if (cancel) globalThis.externalHumanRequests.push(request.url);
        respond({ cancel });
      });
    });
    const page = await app.firstWindow();
    const errors = [];
    const humanRequests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error' || /Content Security Policy|THREE\.WebGLProgram/i.test(message.text())) {
        errors.push(message.text());
      }
    });
    page.on('request', request => {
      if (request.url().includes('/models/humans/')) humanRequests.push(request.url());
    });
    await page.goto('stageforge://app/?probe');
    await expect.poll(async () => ({
      probe: await page.evaluate(() => typeof window.stageforgeProbe?.crowd),
      errors: [...errors],
    })).toEqual({ probe: 'function', errors: [] });
    await page.getByRole('button', { name: /^Cue 4, Arena Rock,/ }).first().click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.crowd().transforms
      .some(person => person.concertTemplate))).toBe(true);
    const show = await detailedHumanShow();
    show.version = 25;
    show.$schema = show.$schema.replace(/show-v\d+/, 'show-v25');
    show.crowd.settings = {
      totalCount: 16, seatedPercent: 0, phonePercent: 0, costumePercent: 0,
      characterWeights: { ...Object.fromEntries(LEGACY_CROWD_CHARACTER_IDS.map(id => [id, 0])), 'p-cactus': 1 },
    };
    await page.getByRole('button', { name: 'Show files', exact: true }).click();
    await page.getByLabel('Open show file').setInputFiles({
      name: 'detailed-human.stageforge.show.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(show)),
    });
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.crowd().count)).toBe(16);
    expect(await page.evaluate(() => window.stageforgeProbe.crowd().transforms
      .some(person => person.concertTemplate))).toBe(false);
    await page.evaluate(() => {
      const probe = window.stageforgeProbe;
      probe.setCameraPose([0, 2.5, 11.4], [0, 1, 16]);
      probe.allowDetailedHumansOnSoftware(true);
    });
    const rendersRebuilds = lod => expect.poll(() => page.evaluate(lod => {
      const detailed = window.stageforgeProbe.crowd().detailedHumans;
      const variants = detailed.promotions.filter(person => person.lod === lod).map(person => person.variant);
      return {
        robot: variants.includes(`costume-stageforge-robot-v1-relaxed-${lod}`),
        cactus: variants.some(id => id.startsWith('p-cactus-')),
        warning: detailed.warning,
      };
    }, lod)).toEqual({ robot: true, cactus: true, warning: false });
    await rendersRebuilds('near');
    await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 3, -17], [0, 1, 16]));
    await rendersRebuilds('far');
    expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
    expect(humanRequests.length).toBeGreaterThan(1);
    expect(humanRequests.every(url => url.startsWith('stageforge://app/models/humans/'))).toBe(true);
    expect(errors).toEqual([]);
    expect(await app.evaluate(() => globalThis.externalHumanRequests)).toEqual([]);
  } finally {
    await app?.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('built Desktop restores a custom audience GLB from the local design cache', async () => {
  const profile = await mkdtemp(path.join(tmpdir(), 'stageforge-custom-audience-'));
  let app;
  try {
    const args = [`--user-data-dir=${profile}`, '--disable-background-networking'];
    app = await electron.launch(executable
      ? { executablePath: path.resolve(executable), args }
      : { executablePath: createRequire(import.meta.url)('electron'), args: [preparedApp, ...args] });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (/Content Security Policy|Detailed human asset|THREE\.WebGLProgram/i.test(message.text())) errors.push(message.text());
    });
    await page.goto('stageforge://app/?probe');
    const design = page.getByRole('button', { name: 'Design stage', exact: true });
    const desk = page.getByTitle('Show desk (H)', { exact: true });
    const enter = page.getByRole('button', { name: 'Enter StageForge', exact: true });
    await expect(design.or(desk).or(enter).filter({ visible: true }).first()).toBeVisible();
    if (await enter.isVisible()) await enter.click();
    if (!(await design.isVisible())) await desk.click();
    const show = await detailedHumanShow();
    show.crowd.placements = [];
    await page.getByRole('button', { name: 'Show files', exact: true }).click();
    await page.getByLabel('Open show file').setInputFiles({
      name: 'empty-audience.stageforge.show.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(show)),
    });
    await expect(page.getByRole('dialog', { name: 'Show files' })).toBeHidden();
    await design.click();
    const designer = page.getByRole('dialog', { name: 'Stage designer' });
    await designer.getByLabel('Crowd floor X').fill('0');
    await designer.getByLabel('Crowd floor Z').fill('13');
    await designer.getByLabel('Near audience GLB').setInputFiles(fileURLToPath(
      new URL('../../public/models/humans/button-up-relaxed-near.glb', import.meta.url)));
    await designer.getByRole('button', { name: 'Place custom audience member' }).click();
    await designer.getByRole('button', { name: 'Apply design', exact: true }).click();
    await expect(designer).toBeHidden();
    const expectLoaded = async () => {
      await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.crowd)).toBe('function');
      await page.evaluate(() => {
        const probe = window.stageforgeProbe;
        probe.allowDetailedHumansOnSoftware(true);
        probe.setCameraPose([0, 2.5, 9], [0, 1, 13]);
      });
      await expect.poll(() => page.evaluate(() => window.stageforgeProbe.crowd().detailedHumans))
        .toMatchObject({ promoted: 1, warning: false, lighting: { active: true },
          promotions: [{ id: 'explicit:crowd-person', lod: 'near' }] });
    };
    await expectLoaded();
    // The reload can beat the recovery checkpoint, so Desktop asks Stay/Leave (D3). Leave: the design cache is under test,
    // and Leave must re-issue the vetoed reload.
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }); });
    await page.reload();
    await expectLoaded();
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  } finally {
    await app?.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
