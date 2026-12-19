import { playSynthDemo } from '../support/play-synth-demo.mjs';
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openReadyPanel, recordFirstFailure, waitForInstalledRig } from '../support/fixture-ready.mjs';

recordFirstFailure(test);

// The legacy arena supplies the deliberately unassessed projectors in these scenarios.
async function openLegacyArena(page) {
  await page.getByRole('button', { name: 'Rig builder', exact: true }).click();
  await page.getByRole('button', { name: /Arena World Tour Rig/ }).click();
  await waitForInstalledRig(page, 'Arena World Tour Rig');
  await page.getByRole('button', { name: 'Close Rig Builder', exact: true }).click();
}

const frameStats = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => resolve(window.stageforgeProbe.renderStats())),
        );
      }),
  );

async function openArenaRock(page) {
  await page.goto('/?probe');
  await openLegacyArena(page);
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.measureSnapshot)).toBe('function');
  await playSynthDemo(page);
  await page.getByRole('button', { name: /Arena Rock/ }).first().click();
}

async function freezeArenaMovement(page) {
  await page.evaluate(() => {
    window.stageforgeProbe.patchShowState({
      autoDirector: false,
      audioReactive: false,
      blackout: false,
      masterDimmer: 1,
      beamIntensity: 0.85,
      washIntensity: 0.7,
      strobeRate: 0,
      movementMode: 'manual',
      manualPan: 0,
      manualTilt: 0.35,
      atmo: { hazeLevel: 0.55 },
    });
    for (let i = 0; i < 6; i++) window.stageforgeProbe.stepAndReadLuminance(120);
  });
}

test('Measure overlay is off and zero-cost by default, matches live ?probe aim values, toggles 3D and plan safety zones @safety', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await openArenaRock(page);

  // 1. Measure is off by default; capture exact off-by-default renderStats in the same frozen state used for offAfter.
  await expect(page.getByTestId('measure-overlay-hud')).toHaveCount(0);
  await expect(page.getByTestId('topbar-measure-toggle')).toHaveAttribute('aria-pressed', 'false');
  await freezeArenaMovement(page);
  await expect.poll(async () => (await frameStats(page)).calls, { timeout: 5_000 }).toBeGreaterThan(0);
  const offBefore = await frameStats(page);
  await page.evaluate(() => {
    window.stageforgeProbe.patchShowState({ autoDirector: true });
  });

  // 2. Toggle Measure ON via hotkey M -> readout card matches ?probe aim values.
  await page.locator('canvas').click({ position: { x: 20, y: 20 } });
  await page.keyboard.press('KeyM');
  await expect(page.getByTestId('measure-overlay-hud')).toBeVisible();
  await expect(page.getByTestId('measure-readout-card')).toBeVisible();

  await expect
    .poll(async () => page.evaluate(() => (window.stageforgeProbe.measureSnapshot()?.units?.length ?? 0)))
    .toBeGreaterThan(20);

  const readParity = () => page.evaluate(() => {
    const snap = window.stageforgeProbe.measureSnapshot();
    const select = document.querySelector('[data-testid="measure-fixture-select"]');
    const selectedId = select?.value;
    const unit = snap.units.find((u) => u.unitId === selectedId) ?? snap.units[0];
    const panText = document.querySelector('[data-testid="measure-pan"]')?.textContent ?? '';
    const tiltText = document.querySelector('[data-testid="measure-tilt"]')?.textContent ?? '';
    const luxText = document.querySelector('[data-testid="measure-lux"]')?.textContent ?? '';
    const panMatch = panText.match(/(-?\d+(?:\.\d+)?)°/);
    const tiltMatch = tiltText.match(/(-?\d+(?:\.\d+)?)°/);
    return {
      unitPan: unit.panDeg,
      unitTilt: unit.tiltDeg,
      uiPan: panMatch ? Number(panMatch[1]) : null,
      uiTilt: tiltMatch ? Number(tiltMatch[1]) : null,
      luxText,
      unitLux: unit.luxFullEst,
    };
  });
  // Demo animation is live, so poll for a fresh UI tick within <= 15 deg of live probe aim.
  let parity = await readParity();
  await expect.poll(async () => {
    parity = await readParity();
    return parity.uiPan !== null && parity.uiTilt !== null
      && Math.abs(parity.uiPan - parity.unitPan) < 15
      && Math.abs(parity.uiTilt - parity.unitTilt) < 15;
  }, { timeout: 5_000 }).toBe(true);
  // Default Arena Rock fixtures are legacy (no configured photometrics) -> lux must display "n/a".
  expect(parity.unitLux).toBeNull();
  expect(parity.luxText).toBe('n/a');

  // 3. Independent zone toggles start off and show/hide overlays + LSO notice.
  await expect(page.getByTestId('measure-toggle-audience')).not.toBeChecked();
  await expect(page.getByTestId('measure-toggle-nohd')).not.toBeChecked();
  await expect(page.getByTestId('measure-toggle-reach')).not.toBeChecked();

  const statsMeasureOnly = await frameStats(page);
  await page.getByTestId('measure-toggle-audience').check();
  await page.getByTestId('measure-toggle-nohd').check();
  await page.getByTestId('measure-toggle-reach').check();
  await expect(page.getByTestId('measure-nohd-summary')).toBeVisible();
  await expect(page.getByTestId('measure-nohd-summary')).toContainText('qualified laser safety officer');
  const statsAllZones = await frameStats(page);
  expect(statsAllZones.objects).toBeGreaterThan(statsMeasureOnly.objects);

  await freezeArenaMovement(page);
  await page.getByTestId('measure-toggle-audience').uncheck();
  await page.getByTestId('measure-toggle-nohd').uncheck();
  await page.getByTestId('measure-toggle-reach').uncheck();

  // Turn Measure OFF via console toggle -> zero overlay objects remain, renderStats matches off-by-default!
  await page.getByTestId('console-measure-toggle').click();
  await expect(page.getByTestId('measure-overlay-hud')).toHaveCount(0);
  const offAfter = await frameStats(page);
  expect(offAfter.objects).toBe(offBefore.objects);
  expect(offAfter.geometries).toBe(offBefore.geometries);
  expect(Math.abs(offAfter.calls - offBefore.calls)).toBeLessThanOrEqual(2);

  // 4. Stage Designer 2D plan safety zone toggles (all off by default, show/hide cleanly).
  await page.getByRole('button', { name: 'Design stage', exact: true }).click();
  await expect(page.getByTestId('plan-audience-zone')).toHaveCount(0);
  await expect(page.getByTestId('plan-reach-map')).toHaveCount(0);
  await page.getByTestId('plan-toggle-audience').check();
  await expect(page.getByTestId('plan-audience-zone')).toBeVisible();
  await page.getByTestId('plan-toggle-reach').check();
  await expect(page.getByTestId('plan-reach-map')).toBeVisible();
  await page.getByTestId('plan-toggle-nohd').check();
  // M3 regression: unknown-NOHD legacy lasers in Arena Rock show explicit unassessed warning markers on 2D plan.
  await expect(page.getByTestId('plan-nohd-unknown').first()).toBeVisible();
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
});

test('Measure overlay Arena Rock CPU p50 budget @serial-perf @safety', async ({ page }) => {
  test.setTimeout(120_000);
  await openArenaRock(page);
  // Freeze the moving-head sweep so both samples render the same fixture geometry.
  await freezeArenaMovement(page);
  const measureCpuFrameBudget = async () =>
    page.evaluate(() =>
      window.stageforgeProbe.measureFrames({ warmupFrames: 10, sampleFrames: 35, gpu: false }),
    );

  await page.getByTestId('console-measure-toggle').click();
  await expect(page.getByTestId('measure-overlay-hud')).toBeVisible();
  const onPerf = await measureCpuFrameBudget();
  await page.getByTestId('console-measure-toggle').click();
  await expect(page.getByTestId('measure-overlay-hud')).toHaveCount(0);

  const offPerf = await measureCpuFrameBudget();
  const cpuDeltaMs = onPerf.cpuTotalMs.p50 - offPerf.cpuTotalMs.p50;
  console.log(
    `Measure overlay Arena Rock CPU p50: off=${offPerf.cpuTotalMs.p50.toFixed(2)}ms on=${onPerf.cpuTotalMs.p50.toFixed(2)}ms delta=${cpuDeltaMs.toFixed(2)}ms`,
  );
  expect(cpuDeltaMs).toBeLessThan(2);
});

test('Pre-flight gate enforces acknowledgements, never skips lasers, marks stale on fixture edit, keeps Advanced collapsed, and prints/exports Commissioning Record @safety', async ({
  page,
  context,
}) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  // Sprint 24 (SF-H2 / N2): First verify in pure browser mode (Web Serial transport only, no stageforgeDesktop)
  // that the stock arena_mainstage (with generic fixtures, lasers, blinders, strobes, CO2, smoke) stays HARD-BLOCKED
  // on Web Serial even after acknowledging warnings and inhibiting every laser projector!
  await page.goto('/?probe');
  await openLegacyArena(page);
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.preflightReport)).toBe('function');
  await page.getByRole('button', { name: 'DMX monitor', exact: true }).click();
  await page.getByTestId('dmx-advanced-summary').click();
  await page.getByTestId('dmx-open-preflight').click();
  const serialPanel = page.getByTestId('preflight-panel');
  await serialPanel.getByTestId('preflight-run-check').click();
  const serialAcks = serialPanel.locator('input[type="checkbox"][data-testid^="preflight-ack-"]');
  for (let i = 0; i < (await serialAcks.count()); i++) await serialAcks.nth(i).check();
  const serialLaserInhibits = serialPanel.locator('input[type="checkbox"][data-testid^="preflight-laser-inhibit-"]');
  expect(await serialLaserInhibits.count()).toBeGreaterThan(0);
  for (let i = 0; i < (await serialLaserInhibits.count()); i++) await serialLaserInhibits.nth(i).check();
  await expect(serialPanel.getByTestId('preflight-eligibility')).not.toContainText('Eligible to arm');
  await expect(page.evaluate(() => window.stageforgeProbe.preflightReport().canArm)).resolves.toBe(false);
  await expect(page.evaluate(() => window.stageforgeProbe.preflightReport().overallStatus)).resolves.toBe('blocked');
  await serialPanel.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByTestId('dmx-output-arm')).toBeDisabled();
  await page.close();

  // Now open a fresh isolated page with desktop sACN transport capability (watchdog-backed) to verify the full
  // pre-flight acknowledgement, laser-inhibit, cue-Go non-staleness, rig-edit staleness, and Commissioning Record flow.
  const sacnPage = await context.newPage();
  sacnPage.on('pageerror', (err) => errors.push(err.message));
  await sacnPage.addInitScript(() => {
    localStorage.clear();
    window.stageforgeDesktop = {
      onRigCommand: () => () => {},
      sendDmxFrame: () => true,
      sendDmxHeartbeat: () => true,
      dmxControl: async (cmd) => {
        if (cmd?.type === 'listInterfaces') {
          return [{ name: 'Loopback', address: '127.0.0.1', netmask: '255.0.0.0', broadcast: null, internal: true }];
        }
        return {
          enabled: false,
          state: 'idle',
          protocol: 'sacn',
          iface: '127.0.0.1',
          rateHz: 40,
          measuredHz: 0,
          packetsSent: 0,
          degraded: false,
          lastError: null,
          cid: '00000000-0000-0000-0000-000000000000',
          universes: [1, 2],
          nodes: [],
        };
      },
      onDmxStatus: () => () => {},
      showControl: async () => ({
        active: false,
        oscRxListening: false,
        oscRxPort: null,
        oscRxAddress: null,
        oscTxEnabled: false,
        oscTxHost: '127.0.0.1',
        oscTxPort: 9000,
        artnetTcRxListening: false,
        artnetTcRxPort: null,
        artnetTcTxEnabled: false,
        artnetTcTxHost: '127.0.0.1',
        oscRxCount: 0,
        oscDroppedCount: 0,
        artnetTcRxCount: 0,
        oscError: null,
        artnetTcError: null,
      }),
      onShowControlEvent: () => () => {},
      onShowControlStatus: () => () => {},
      setViewerMode: async (viewer) => ({ viewer }),
      aiBridgeControl: async () => ({
        enabled: false,
        state: 'off',
        generation: 0,
        port: null,
        url: null,
        token: null,
        activeSessions: 0,
        activeToolCalls: 0,
        lastError: null,
      }),
      onAiBridgeStatus: () => () => {},
      onAiBridgeRequest: () => () => {},
      replyAiBridgeRequest: async () => true,
      outputClaim: async () => ({ ok: true, reason: null }),
    };
  });
  await sacnPage.goto('/?probe');
  await expect.poll(() => sacnPage.evaluate(() => typeof window.stageforgeProbe?.preflightReport)).toBe('function');

  // 1. Pre-flight badge starts "Not checked" (never "Ready").
  const badge = sacnPage.getByTestId('topbar-preflight-badge');
  await expect(badge).toBeVisible();
  await expect(badge).toContainText('Not checked');

  // 2. Open DMX monitor -> Advanced starts collapsed, shows experimental note + GitHub link when expanded.
  await sacnPage.getByRole('button', { name: 'DMX monitor', exact: true }).click();
  const advDetails = sacnPage.getByTestId('dmx-advanced-details');
  await expect(advDetails).not.toHaveAttribute('open', '');
  await sacnPage.getByTestId('dmx-advanced-summary').click();
  await expect(advDetails).toHaveAttribute('open', '');
  await expect(sacnPage.getByTestId('dmx-experimental-note')).toContainText('Live output to real lights is experimental.');
  await expect(sacnPage.getByTestId('dmx-experimental-note').getByRole('link')).toHaveAttribute(
    'href',
    'https://github.com/jbrick2070/stageforge',
  );

  // Arm output MUST be disabled before pre-flight is completed.
  const armBtn = sacnPage.getByTestId('dmx-output-arm');
  await expect(armBtn).toBeDisabled();

  // 3. Open Pre-flight panel -> run check -> acknowledge all non-laser warnings ONLY:
  //    Arm output must STILL remain disabled because lasers cannot be skipped!
  await sacnPage.getByTestId('dmx-open-preflight').click();
  const panel = sacnPage.getByTestId('preflight-panel');
  await expect(panel).toBeVisible();
  await panel.getByTestId('preflight-run-check').click();
  await expect(panel.getByTestId('preflight-crowd-scan-warning')).toBeVisible();

  const nonLaserChecks = panel.locator('input[type="checkbox"][data-testid^="preflight-ack-"]');
  const nonLaserCount = await nonLaserChecks.count();
  expect(nonLaserCount).toBeGreaterThan(0);
  for (let i = 0; i < nonLaserCount; i++) {
    await nonLaserChecks.nth(i).check();
  }

  // Still blocked because lasers have not been individually addressed!
  await expect(panel.getByTestId('preflight-eligibility')).not.toContainText('Eligible to arm');

  // Now inhibit each unassessed/hazardous laser projector individually.
  const laserInhibits = panel.locator('input[type="checkbox"][data-testid^="preflight-laser-inhibit-"]');
  const laserCount = await laserInhibits.count();
  expect(laserCount).toBeGreaterThan(0);
  for (let i = 0; i < laserCount; i++) {
    await laserInhibits.nth(i).check();
  }

  await expect(panel.getByTestId('preflight-eligibility')).toContainText('Eligible to arm');
  await panel.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(panel).toBeHidden();

  // Badge stays "N warnings" (never "Checks passed" when warnings/lasers exist), and Arm output is now enabled!
  await expect(badge).toContainText(/warning/i);
  await expect(sacnPage.evaluate(() => window.stageforgeProbe.preflightReport().canArm)).resolves.toBe(true);
  const inhibitedBeforeGo = await sacnPage.evaluate(() => window.stageforgeProbe.preflightReport().inhibitedLaserKeys);
  expect(inhibitedBeforeGo.length).toBeGreaterThan(0);

  // C1 + H3 regression: firing a cue Go does NOT mark pre-flight stale and NEVER drops inhibited lasers!
  await sacnPage.getByRole('button', { name: /Arena Rock/ }).first().click();
  await expect(sacnPage.evaluate(() => window.stageforgeProbe.preflightReport().stale)).resolves.toBe(false);
  await expect(sacnPage.evaluate(() => window.stageforgeProbe.preflightReport().inhibitedLaserKeys)).resolves.toEqual(
    inhibitedBeforeGo,
  );

  // 4. Editing a fixture/truss in Rig Builder marks status STALE and disables Arm output,
  //    while STILL preserving session-inhibited lasers (C1)!
  const rigDrawer = sacnPage.getByRole('complementary', { name: 'Rig Builder' });
  const sideWings = rigDrawer.getByRole('button', { name: /IMAG Side Wings/i });
  await openReadyPanel(sacnPage.getByRole('button', { name: 'Rig builder', exact: true }), rigDrawer, sideWings);
  // Add a fixture unit or toggle side wings / truss geometry to mutate the rig cleanly
  await sideWings.click();
  await expect(badge).toContainText(/Not checked/i);
  await expect(sacnPage.evaluate(() => window.stageforgeProbe.preflightReport().stale)).resolves.toBe(true);
  await expect(sacnPage.evaluate(() => window.stageforgeProbe.preflightReport().canArm)).resolves.toBe(false);
  await expect(sacnPage.evaluate(() => window.stageforgeProbe.preflightReport().inhibitedLaserKeys)).resolves.toEqual(
    inhibitedBeforeGo,
  );
  await rigDrawer.getByRole('button', { name: /Close rig builder/i }).click();

  // 5. Paperwork Commissioning Record sheet prints & exports consistent CSV.
  await sacnPage.getByRole('button', { name: 'Gear, cost and crew', exact: true }).click();
  const gearDialog = sacnPage.getByRole('dialog', { name: 'Gear & production' });
  await gearDialog.getByRole('tab', { name: /Paperwork/ }).click();
  const pwPanel = gearDialog.getByRole('tabpanel', { name: /Paperwork/ });
  await pwPanel.getByRole('radio', { name: /Commissioning record/ }).click({ force: true });
  await expect(pwPanel.getByTestId('commissioning-record-sheet')).toBeVisible();
  await pwPanel.getByTestId('commissioning-tester-name').fill('Alex M. Electrician');

  const downloadPromise = sacnPage.waitForEvent('download');
  await pwPanel.getByRole('button', { name: 'Export CSV' }).click();
  const dl = await downloadPromise;
  expect(dl.suggestedFilename()).toMatch(/\.commissioning-record\.csv$/);
  const csvContent = await readFile(await dl.path(), 'utf8');
  expect(csvContent.startsWith('\uFEFF')).toBe(true);
  expect(csvContent).toContain('Row ID,Category,Item,Location,Outcome,Hard Block,Operator Action');
  expect(csvContent).toContain('Alex M. Electrician');

  // Verify printable Commissioning sheet renders in print media with signature line.
  await sacnPage.emulateMedia({ media: 'print' });
  const printCommission = sacnPage.locator('.print-sheet [data-paperwork-section="commissioning"]');
  await expect(printCommission).toBeVisible();
  await expect(printCommission).toContainText('Commissioning Record');
  await expect(printCommission).toContainText('Alex M. Electrician');
  await expect(printCommission).toContainText('Signature');
  await sacnPage.emulateMedia({ media: 'screen' });
  await sacnPage.close();

  expect(errors).toEqual([]);
});

test('narrow desktop 390x844 TopBar fits without horizontal overflow and shows pre-flight status indicator (M6 regression) @safety', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?probe');
  const badge = page.getByTestId('topbar-preflight-badge');
  await expect(badge).toBeVisible();
  await expect(badge).toHaveAttribute('data-preflight-status', 'not_checked');
  const metrics = await page.evaluate(() => {
    const header = document.querySelector('.stage-transport');
    const last = header?.querySelector('.transport-tools > :last-child');
    const dot = document.querySelector('[data-testid="topbar-preflight-badge"] .preflight-status-dot');
    const dotRect = dot?.getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      lastRight: last ? last.getBoundingClientRect().right : 999,
      dotVisible: Boolean(dotRect && dotRect.width >= 4 && dotRect.height >= 4),
    };
  });
  expect(metrics.overflow).toBeLessThanOrEqual(1);
  expect(metrics.lastRight).toBeLessThanOrEqual(390);
  expect(metrics.dotVisible).toBe(true);
});
