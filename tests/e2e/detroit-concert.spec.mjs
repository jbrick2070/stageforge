import { expect, test } from '@playwright/test';
import { installFakeWebXr } from '../support/fake-webxr.mjs';

const pollOptions = { timeout: 15_000 };

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

function readXrShow(page) {
  return page.evaluate(() => window.stageforgeXrShowProbe?.read());
}

test('A plain address opens Detroit Act 1, and a named Signal Tower fetches zero Detroit audio on boot', async ({ page }) => {
  const errors = collectErrors(page);
  const detroitRequests = [];
  page.on('request', (req) => {
    if (new URL(req.url()).pathname.includes('/demo/detroit/')) detroitRequests.push(new URL(req.url()).pathname.split('/').pop());
  });

  await page.goto('/xr-show.html?probe&no-sw'); // front-door: default
  await expect(page.getByRole('heading', { name: 'Detroit', exact: true })).toBeVisible(pollOptions);
  await expect(page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true })).toBeEnabled(pollOptions);
  expect(await readXrShow(page)).toMatchObject({ showId: 'detroit-concert', concertActive: true, actIndex: 0, rigVenue: 'theatre', notice: '' });
  expect(detroitRequests).toEqual(['01-intro.mp3']);

  detroitRequests.length = 0;
  await page.goto('/xr-show.html?probe&no-sw&show=signal-tower');
  await expect(page.getByRole('heading', { name: 'Signal Tower' })).toBeVisible(pollOptions);
  await expect(page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true })).toBeEnabled(pollOptions);
  const state = await readXrShow(page);
  expect(state.showId).toBe('signal-tower');
  expect(state.concertActive).toBe(false);
  expect(detroitRequests).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('Detroit measures each landing venue after lazy scenery and crowd settle', async ({ page }) => {
  test.setTimeout(120_000);
  await installFakeWebXr(page);
  const immersive = page.getByRole('button', { name: 'Enter XR Show', exact: true });

  // Signal Tower now preloads the same figure. Start Detroit directly to hold its cold import.
  let releaseCrowd;
  const crowdGate = new Promise(resolve => { releaseCrowd = resolve; });
  const crowdChunk = /\/concertCrowdArchetypes(?:-[^/]+\.js|\.ts)(?:\?.*)?$/;
  const crowdRequested = page.waitForRequest(crowdChunk);
  await page.route(crowdChunk, async route => {
    await crowdGate;
    await route.continue();
  });
  try {
    await page.goto('/xr-show.html?probe&no-sw&concert=detroit&act=1');
    await crowdRequested;
    await expect.poll(() => readXrShow(page), pollOptions).toMatchObject({
      showId: 'detroit-concert', actLoading: false, xrAdmission: null,
    });
    await expect(immersive).toHaveCount(0);
  } finally {
    releaseCrowd();
  }

  const acts = page.getByRole('group', { name: 'Detroit concert acts' }).getByRole('button');
  for (let index = 0; index < 7; index++) {
    if (index > 0) await acts.nth(index).click();
    await page.waitForFunction(index => {
      const show = window.stageforgeXrShowProbe?.read();
      return show?.actIndex === index && show.xrAdmission !== null;
    }, index, pollOptions);
    const { actIndex, xrAdmission } = await readXrShow(page);
    expect(actIndex).toBe(index);
    expect(xrAdmission, JSON.stringify(xrAdmission)).toMatchObject({ entryAllowed: true, admittedCount: 0 });
    expect(xrAdmission.projectedCalls).toBeLessThanOrEqual(165);
    expect(xrAdmission.projectedTriangles).toBeLessThanOrEqual(410_000);
    await expect(immersive).toBeEnabled(pollOptions);
  }
  expect(await page.evaluate(() => window.__fakeWebXr.snapshot().requests)).toEqual([]);
});

test('Detroit 7-Act Cinema concert transforms venues, shows blackout intermission, preserves seat slot, and auto-advances @safety', async ({ page }) => {
  const errors = collectErrors(page);
  const requestedTracks = [];
  page.on('request', (req) => {
    const pathname = new URL(req.url()).pathname;
    if (pathname.includes('/demo/detroit/')) requestedTracks.push(pathname.split('/').pop());
  });

  await page.goto('/xr-show.html?probe&no-sw&show=signal-tower');
  await expect(page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true })).toBeEnabled(pollOptions);

  // Switch to Detroit 7-Act Concert on the landing screen — only Act 1 should load lazily.
  await page.getByRole('button', { name: /Detroit · 7-Act VR Concert/i }).click();
  await expect(page.getByRole('heading', { name: 'Detroit', exact: true })).toBeVisible(pollOptions);
  await expect(page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true })).toBeEnabled(pollOptions);
  await expect.poll(() => readXrShow(page), pollOptions).toMatchObject({
    showId: 'detroit-concert',
    concertActive: true,
    actIndex: 0,
    rigVenue: 'theatre',
    audioSource: 'file',
  });
  expect(requestedTracks).toEqual(['01-intro.mp3']);

  // Enter 360° Cinema mode and wait for orientation fade to complete.
  await page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true }).click();
  await expect.poll(() => readXrShow(page), pollOptions).toMatchObject({
    mode: 'cinema',
    phase: 'running',
    orientationFadeComplete: true,
    physicalOutputInterlocked: true,
  });

  // Switch viewpoint to FRONT ROW so we can verify viewpoint slot preservation across venue changes.
  const hud = page.getByRole('region', { name: 'Show controls' });
  await hud.getByRole('button', { name: 'FRONT ROW', exact: true }).click();
  await expect.poll(() => readXrShow(page), pollOptions).toMatchObject({ viewpoint: 'front-row' });

  // Advance to Act 2 (Underground Warehouse) via HUD button and verify blackout intermission card.
  await hud.getByRole('button', { name: 'NEXT ACT', exact: true }).click();
  const intermissionCard = page.getByTestId('xr-intermission-card');
  await expect(intermissionCard).toContainText('ACT 2/7', pollOptions);
  await expect(intermissionCard).toContainText('Detroit', pollOptions);

  // Wait for intermission to finish revealing Act 2 in the Underground Warehouse with FRONT ROW preserved.
  await expect.poll(() => readXrShow(page), pollOptions).toMatchObject({
    actIndex: 1,
    actNumber: 2,
    rigVenue: 'warehouse',
    intermissionActive: false,
    viewpoint: 'front-row',
    audioSource: 'file',
  });
  expect(requestedTracks).toContain('02-detroit.mp3');

  // Jump directly to Act 5 (Movement — Festival Mainstage) using the numbered Act jump pill.
  await hud.getByRole('group', { name: 'Concert act navigation' }).getByRole('button', { name: '5', exact: true }).click();
  await expect.poll(() => readXrShow(page), pollOptions).toMatchObject({
    actIndex: 4,
    actNumber: 5,
    actTitle: 'Movement',
    rigVenue: 'festival',
    intermissionActive: false,
    viewpoint: 'front-row',
  });

  // Seek to the end of Act 5 and verify continuous autoplay automatically transforms into Act 6 (Arena World Tour).
  await page.evaluate(() => window.stageforgeXrShowProbe.seekToSeconds(330));
  await expect.poll(() => readXrShow(page), pollOptions).toMatchObject({
    actIndex: 5,
    actNumber: 6,
    actTitle: 'When Love Hits the Floor (Blues Mix)',
    rigVenue: 'arena',
    intermissionActive: false,
    viewpoint: 'front-row',
  });

  expect(errors).toEqual([]);
});

test('Detroit 7-Act WebXR immersive session stays alive across multi-act blackout venue swap @safety', async ({ page }) => {
  await installFakeWebXr(page);
  const errors = collectErrors(page);

  await page.goto('/xr-show.html?probe&no-sw&concert=detroit&act=1');
  await expect(page.getByRole('heading', { name: 'Detroit', exact: true })).toBeVisible(pollOptions);
  await expect(page.getByRole('button', { name: 'Enter XR Show', exact: true })).toBeEnabled(pollOptions);

  await page.getByRole('button', { name: 'Enter XR Show', exact: true }).click();
  await expect.poll(() => readXrShow(page), pollOptions).toMatchObject({
    mode: 'xr',
    actIndex: 0,
    rigVenue: 'theatre',
    orientationFadeComplete: true,
    xr: { active: true, lastViews: 2 },
  });

  // The menu is closed on arrival. The quick menu offers NEXT ACT, and MORE opens the full menu with PREV ACT too.
  const before = await readXrShow(page);
  expect(before.xr.audience).toMatchObject({ menuPage: 'closed', buttons: [] });
  await expect.poll(async () => (await readXrShow(page)).xr.audience.inputEnabled, pollOptions).toBe(true);
  const moreFrame = await page.evaluate(() => {
    const probe = window.stageforgeXrShowProbe;
    probe.transientPointer('menu:more', 'transient-pointer');
    return probe.read().xr.frames;
  });
  await expect.poll(async () => (await readXrShow(page)).xr.audience, pollOptions).toMatchObject({
    menuPage: 'full', buttons: expect.arrayContaining(['prev-act', 'next-act']),
  });

  // Trigger NEXT ACT directly from the 3D VR HUD pointer and verify session remains active across the swap!
  await expect.poll(async () => {
    const { xr } = await readXrShow(page);
    return xr.frames > moreFrame && xr.lastViews === 2 && xr.lastCalls > 0 && xr.audience.inputEnabled
      && xr.audience.menuPage === 'full' && xr.audience.buttons.includes('next-act');
  }, pollOptions).toBe(true);
  await page.evaluate(() => window.stageforgeXrShowProbe.transientPointer('next-act', 'transient-pointer'));
  await expect.poll(() => readXrShow(page), pollOptions).toMatchObject({
    mode: 'xr',
    actIndex: 1,
    rigVenue: 'warehouse',
    intermissionActive: false,
    xr: {
      active: true,
      audience: {
        inputEnabled: true,
        yawOffsetDeg: 0,
      },
    },
  });

  expect(errors).toEqual([]);
});

test('Studio Audio popover runs Detroit 7-Act Concert with stage swaps while keeping focused TopBar and DMX safety intact @safety', async ({ page }) => {
  const errors = collectErrors(page);
  await page.addInitScript(() => {
    try {
      Object.defineProperty(navigator, 'webdriver', { get: () => false });
      window.sessionStorage.setItem('stageforge.ldiSplashDismissed.v1', '1');
    } catch {}
  });

  await page.goto('/?probe&ui=focused');
  await expect(page.getByTestId('studio-mode-rail')).toBeVisible(pollOptions);
  // Focused TopBar mode rail remains exact Build · Light · Walk in VR.
  await expect(page.getByTestId('mode-rail-build')).toBeVisible();
  await expect(page.getByTestId('mode-rail-light')).toBeVisible();
  await expect(page.getByTestId('mode-rail-vr')).toBeVisible();

  // Open Audio settings popover and start Detroit Concert at Act 1 (Theatre).
  await page.getByRole('button', { name: 'Audio settings', exact: true }).click();
  const concertGroup = page.getByRole('group', { name: 'Detroit 7-Act Concert' });
  await expect(concertGroup).toBeVisible(pollOptions);
  await concertGroup.getByRole('button', { name: /Play Concert/i }).click();

  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.concertState()), pollOptions).toMatchObject({
    active: true,
    actIndex: 0,
    rigVenue: 'theatre',
  });
  // Physical DMX must stay strictly OFF & disarmed.
  const safety = await page.evaluate(() => ({
    live: window.stageforgeProbe.dmxLive(),
    armed: window.stageforgeProbe.dmxArmed(),
  }));
  expect(safety).toEqual({ live: false, armed: false });

  // Jump to Act 2 (Underground Warehouse) and Act 3 (Club Stage) inside Studio.
  await concertGroup.getByRole('group', { name: 'Jump to concert act' }).getByRole('button', { name: '2', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.concertState()), pollOptions).toMatchObject({
    active: true,
    actIndex: 1,
    rigVenue: 'warehouse',
  });

  await concertGroup.getByRole('button', { name: 'Next Act', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.concertState()), pollOptions).toMatchObject({
    active: true,
    actIndex: 2,
    rigVenue: 'club',
  });

  // Verify the floating Studio concert bar is visible in non-VR Studio mode.
  const concertBar = page.getByTestId('studio-concert-bar');
  await expect(concertBar).toBeVisible(pollOptions);
  await expect(concertBar).toContainText('Act 3/7');

  // Even after taking manual desk control (disabling Auto-LD via a manual cue), auto-advance MUST still advance Act 3 -> Act 4!
  await page.getByRole('button', { name: /Arena Rock/ }).first().click();
  await page.evaluate(() => window.stageforgeProbe?.seekConcertTrack(235));
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.concertState()), pollOptions).toMatchObject({
    active: true,
    actIndex: 3,
    rigVenue: 'arena',
  });
  await expect(concertBar).toContainText('Act 4/7');

  // Verify the collapsible Concert optics & scenery UI controls in Display popover sync with the active Act & toggle live.
  await page.getByTestId('display-settings-toggle').click();
  const opticsDetails = page.getByTestId('concert-optics-details');
  await expect(opticsDetails).toBeVisible(pollOptions);
  await opticsDetails.locator('summary').click();
  await expect(page.getByTestId('optics-gobo-select')).toHaveValue('7', pollOptions);
  await page.getByTestId('optics-mirror-ball-checkbox').check();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.graphicsProbe().mirrorBall.active), pollOptions).toBe(true);
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
});

test('Detroit concert ?show=detroit alias boots directly into the 7-Act show', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/xr-show.html?probe&no-sw&show=detroit&act=2');
  await expect(page.getByRole('heading', { name: 'Detroit', exact: true })).toBeVisible(pollOptions);
  await expect(page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true })).toBeEnabled(pollOptions);
  await expect.poll(() => readXrShow(page), pollOptions).toMatchObject({
    showId: 'detroit-concert',
    concertActive: true,
    actIndex: 1,
    rigVenue: 'warehouse',
  });
  expect(errors).toEqual([]);
});

test('Detroit concert intermission recovers cleanly from 404 audio without wedging black or retry-storming prefetch', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  let act2Requests = 0;
  await page.route('**/demo/detroit/02-detroit.mp3', async (route) => {
    act2Requests++;
    await route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
  });

  await page.goto('/xr-show.html?probe&no-sw&concert=detroit&act=1');
  await expect(page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true })).toBeEnabled(pollOptions);
  await page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true }).click();
  await expect.poll(() => readXrShow(page), pollOptions).toMatchObject({
    mode: 'cinema',
    phase: 'running',
    orientationFadeComplete: true,
    actIndex: 0,
  });

  // Jump near the finale of Act 1 so background prefetch attempts Act 2 (404) and verify no retry storm.
  await page.evaluate(() => window.stageforgeXrShowProbe.seekToSeconds(250));
  await page.waitForTimeout(800);
  expect(act2Requests).toBeLessThanOrEqual(2);

  // Trigger NEXT ACT into the 404 Act 2 — intermission must reveal cleanly (never wedge black) with synth fallback.
  await page.getByRole('region', { name: 'Show controls' }).getByRole('button', { name: 'NEXT ACT', exact: true }).click();
  await expect.poll(() => readXrShow(page), pollOptions).toMatchObject({
    actIndex: 1,
    rigVenue: 'warehouse',
    intermissionActive: false,
    audioSource: 'synth',
  });
  await expect(page.locator('.xr-fade')).toHaveCSS('opacity', '0');
  expect(errors).toEqual([]);
});
