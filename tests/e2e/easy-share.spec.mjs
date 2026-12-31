import { expect, test } from '@playwright/test';

const FESTIVAL_KIT = {
  v: 1,
  room: 'festival',
  truss: 'straight',
  stage: 'runway',
  heightM: 11,
  widthM: 20,
  rows: ['b.b.b.b.b', 'w.l.w.l.w', 'w.w.w.w.w'],
  floor: 'f.k.p.k.f',
  crowd: 0.9,
  mood: 4,
  haze: 0.6,
  name: 'DJ ANNA',
};

const FESTIVAL_ENC = Buffer.from(JSON.stringify(FESTIVAL_KIT)).toString('base64url');

test('a fresh Easy Build share wakes only after its rig is installed in the renderer', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const prototype = Object.getPrototypeOf(window);
    const property = 'stageforgeProbe';
    const inherited = Object.getOwnPropertyDescriptor(prototype, property);
    if (inherited) throw new Error('Unexpected existing StageForge probe observer');
    const installed = new Map();
    const wakeEvents = [];
    const readState = (probe, host) => ({
      standby: host.getControlLoopHealth().standby,
      requested: probe.rig()?.name,
      installed: host.currentRig?.name,
      source: host.lastRebuildSource?.name,
      requestedPods: probe.rig()?.trussPods?.map(({ id }) => id),
      installedPods: host.currentRig?.trussPods?.map(({ id }) => id),
    });
    // StrictMode can delete and then reinstall the own probe property. The
    // inherited setter observes each install while allowing that normal cleanup.
    Object.defineProperty(prototype, property, {
      configurable: true,
      set(probe) {
        Object.defineProperty(this, property, {
          value: probe, writable: true, configurable: true, enumerable: true,
        });
        const host = probe.getOfflineSessionHost();
        if (installed.has(host)) return;
        const originalOwn = Object.getOwnPropertyDescriptor(host, 'previewRig');
        const original = host.previewRig;
        installed.set(host, { originalOwn, initial: readState(probe, host) });
        host.previewRig = function (...args) {
          if (!this.getControlLoopHealth().standby) return original.apply(this, args);
          const before = readState(probe, this);
          const result = original.apply(this, args);
          const after = readState(probe, this);
          if (!after.standby) wakeEvents.push({ before, after });
          return result;
        };
      },
    });
    window.__wakeOrderObserver = {
      read: () => ({ installs: [...installed.values()].map(({ initial }) => initial), wakeEvents }),
      dispose: () => {
        for (const [host, { originalOwn }] of installed) {
          if (originalOwn) Object.defineProperty(host, 'previewRig', originalOwn);
          else delete host.previewRig;
        }
        delete prototype[property];
        delete window.__wakeOrderObserver;
      },
    };
  });

  try {
    await page.goto('/?probe&no-sw&build=' + FESTIVAL_ENC);
    await expect(page.getByTestId('cinema-build')).toHaveAttribute('aria-label', 'Remix');
    await expect.poll(() => page.evaluate(() => {
      const probe = window.stageforgeProbe;
      return {
        standby: probe?.controlLoopHealth().standby,
        rig: probe?.getOfflineSessionHost().currentRig?.name,
        pods: probe?.getOfflineSessionHost().currentRig?.trussPods?.map(({ id }) => id),
      };
    })).toEqual({
      standby: false,
      rig: 'Easy Build stage',
      pods: ['easy-row-0', 'easy-row-1', 'easy-row-2'],
    });
    const { installs, wakeEvents } = await page.evaluate(() => window.__wakeOrderObserver.read());
    expect(installs.some(({ standby }) => standby)).toBe(true);
    expect(wakeEvents).toHaveLength(1);
    expect(wakeEvents[0].before).toMatchObject({
      standby: true,
      requested: 'Easy Build stage',
      installed: 'Easy Build stage',
      source: 'Easy Build stage',
      requestedPods: ['easy-row-0', 'easy-row-1', 'easy-row-2'],
      installedPods: ['easy-row-0', 'easy-row-1', 'easy-row-2'],
    });
    expect(wakeEvents[0].after.standby).toBe(false);
  } finally {
    await page.evaluate(() => window.__wakeOrderObserver?.dispose());
  }
});

test('opening a ?build= share link enters Watch with Remix, applies the 3-pod Festival rig, strips build=, and opens Easy Build on Remix', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/?probe&no-sw&build=${FESTIVAL_ENC}`);

  await expect(page.locator('.cinema-tools')).toBeVisible();
  const remixBtn = page.getByTestId('cinema-build');
  await expect(remixBtn).toBeVisible();
  await expect(remixBtn).toHaveAttribute('aria-label', 'Remix');
  await expect(remixBtn).toContainText('Remix');

  expect(page.url()).not.toContain('build=');
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe?.rig()?.trussPods?.length ?? 0))
    .toBe(3);
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe?.showStateSummary()?.tourText))
    .toBe('DJ ANNA');

  await remixBtn.click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await expect(page.getByTestId('easy-kit-club')).toHaveCount(0);
});

test('?build= suppresses the first-visit Start Panel while a normal visit still opens Start Panel', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
  });

  try {
    const sharedPage = await context.newPage();
    await sharedPage.goto(`/?no-sw&build=${FESTIVAL_ENC}`);
    await expect(sharedPage.locator('.cinema-tools')).toBeVisible();
    await expect(sharedPage.getByTestId('cinema-build')).toHaveAttribute('aria-label', 'Remix');
    await expect(sharedPage.getByTestId('start-panel')).toHaveCount(0);
    await sharedPage.close();

    const freshContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await freshContext.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => false });
    });
    try {
      const normalPage = await freshContext.newPage();
      await normalPage.goto('/?no-sw');
      await expect(normalPage.getByTestId('start-panel')).toBeVisible({ timeout: 15_000 });
      await normalPage.close();
    } finally {
      await freshContext.close();
    }
  } finally {
    await context.close();
  }
});

test('broken ?build= link shows the plain error toast and leaves the default non-Easy rig intact', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&build=%25%25%25');

  await expect(page.getByText('That share link is broken or too long.')).toBeVisible();
  expect(page.url()).not.toContain('build=');
  const firstPodId = await page.evaluate(() => window.stageforgeProbe?.rig()?.trussPods?.[0]?.id ?? '');
  expect(firstPodId).not.toBe('easy-row-0');
});

test('Share button copies public GitHub Pages ?build= link to clipboard in Easy Build', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  try {
    const page = await context.newPage();
    await page.goto('/?probe&no-sw&ui=focused');

    await page.getByTestId('mode-rail-build').click();
    await expect(page.getByTestId('easy-share')).toHaveCount(0);

    await page.getByTestId('easy-kit-club').click();
    await page.getByTestId('easy-share').click();
    await page.getByTestId('easy-share-stage').click();

    await expect(page.getByTestId('easy-build-status')).toHaveText('Link copied');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.startsWith('https://jbrick2070.github.io/stageforge/?build=')).toBe(true);
    await page.close();
  } finally {
    await context.close();
  }
});

test('Share button shows selected read-only easy-share-url input when clipboard fails, and non-pristine stage asks before replacing with 1-step Undo', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();

  // Force clipboard.writeText to reject so fallback input is exercised
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error('denied');
        },
      },
    });
  });

  await page.getByTestId('easy-share').click();
  await page.getByTestId('easy-share-stage').click();
  await expect(page.getByTestId('easy-build-status')).toHaveText('Copy this link');
  const shareInput = page.getByTestId('easy-share-url');
  await expect(shareInput).toBeVisible();
  const val = await shareInput.inputValue();
  expect(val.startsWith('https://jbrick2070.github.io/stageforge/?build=')).toBe(true);

  // Pick Festival (3 pods; reload boots with default 0.6 haze), then reload with a Club ?build= link (1 pod, 0.45 haze)
  const clubEnc = Buffer.from(
    JSON.stringify({
      v: 1,
      room: 'club',
      truss: 'straight',
      stage: 'plain',
      heightM: 4,
      widthM: 8,
      rows: ['w.b.w.b.w'],
      floor: 'k...h...k',
      crowd: 0.7,
      mood: 2,
      haze: 0.45,
      name: '',
    }),
  ).toString('base64url');
  // Switch to 3-row Festival room so saved non-pristine rig has 3 pods
  await page.getByTestId('easy-room-festival').click();
  await page.getByTestId('easy-rows').fill('3');
  await page.getByTestId('easy-rows').dispatchEvent('change');
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe?.rig()?.trussPods?.length ?? 0))
    .toBe(3);

  // Wait >300ms for queued local design autosave to flush before reload
  await page.waitForTimeout(400);

  await page.goto(`/?probe&no-sw&build=${clubEnc}`);
  await expect(page.getByText('Open the shared stage? It replaces yours, and Undo brings yours back.')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe?.rig()?.trussPods?.length ?? 0))
    .toBe(3);

  await page.getByRole('button', { name: 'Open it', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe?.rig()?.trussPods?.length ?? 0))
    .toBe(1);

  // Click Remix: shared Club haze is 0.45. Press Undo once -> restores BOTH 3-pod rig AND 0.6 pre-share haze!
  await page.getByTestId('cinema-build').click();
  await expect(page.getByTestId('easy-haze')).toHaveValue('0.45');
  await page.getByTestId('easy-undo').click();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe?.rig()?.trussPods?.length ?? 0))
    .toBe(3);
  await expect(page.getByTestId('easy-haze')).toHaveValue('0.6');

  // Redo once -> restores BOTH 1-pod Club rig AND 0.45 Club haze!
  await page.getByTestId('easy-redo').click();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe?.rig()?.trussPods?.length ?? 0))
    .toBe(1);
  await expect(page.getByTestId('easy-haze')).toHaveValue('0.45');
});

