import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openDesigner } from '../support/stage-designer.mjs';

async function openFilesDialog(page) {
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show files' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function downloadText(page, locator) {
  const pending = page.waitForEvent('download');
  await locator.click();
  return readFile(await (await pending).path(), 'utf8');
}

test('Sprint 64 A3: mocked live window & camera capture across multi-surface + pitched A1 wall, live/recorded switch, denial, track loss, v31 privacy, and Pitch Viewer isolation', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  // Install deterministic mocked mediaDevices tracks (ZERO real camera/screen permissions).
  await page.addInitScript(() => {
    const createdTracks = [];
    let denyNextCamera = false;
    let streamSeq = 0;

    function makeMockStream(colorHex, deviceId) {
      streamSeq += 1;
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 36;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = colorHex;
      ctx.fillRect(0, 0, 64, 36);
      const stream = canvas.captureStream(10);
      const track = stream.getVideoTracks()[0];
      const origStop = track.stop.bind(track);
      let stopCount = 0;
      Object.defineProperty(track, 'label', { value: `Secret Mock Device 0xDEADBEEF ${streamSeq}`, configurable: true });
      track.getSettings = () => ({ deviceId });
      track.stop = () => {
        stopCount += 1;
        origStop();
      };
      createdTracks.push({
        id: streamSeq,
        deviceId,
        track,
        getStopCount: () => stopCount,
        getReadyState: () => track.readyState,
        triggerEnded: () => {
          track.stop();
          track.dispatchEvent(new Event('ended'));
        },
      });
      return stream;
    }

    window.__avLiveMock = {
      setDenyNextCamera: (v) => { denyNextCamera = Boolean(v); },
      trackSummary: () => createdTracks.map((t) => ({ id: t.id, readyState: t.getReadyState(), stops: t.getStopCount() })),
      endLatestTrack: () => {
        const last = createdTracks[createdTracks.length - 1];
        if (last) last.triggerEnded();
      },
    };

    const fakeMedia = {
      getDisplayMedia: async () => makeMockStream('#06b6d4', ''),
      getUserMedia: async () => {
        if (denyNextCamera) {
          denyNextCamera = false;
          throw new DOMException('Mock permission denied', 'NotAllowedError');
        }
        return makeMockStream('#f59e0b', 'mock-cam-secret-device-id-9999');
      },
      enumerateDevices: async () => [
        { kind: 'videoinput', deviceId: 'mock-cam-secret-device-id-9999', label: 'OBS Virtual Camera' },
      ],
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    Object.defineProperty(navigator, 'mediaDevices', { value: fakeMedia, configurable: true });
  });

  await page.goto('/?probe');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.avLiveCapture)).toBe('function');

  // 1. In Stage Designer, pitch a secondary A1 LED wall to Floor LED (-90°), then create a 3-surface video mapping
  //    driving main-led + both secondary walls (incl. the pitched floor wall) with a relinkable livePlaceholder ("Stage Cam A").
  const dialog = await openDesigner(page);
  const floorWallEl = dialog.locator('g[data-item="wall"]', { hasText: 'SR Deck Monitor Stack' });
  const floorWallId = await floorWallEl.getAttribute('data-id');
  expect(floorWallId).toBeTruthy();
  await dialog.getByRole('combobox', { name: 'Plan objects' }).selectOption(`w:${floorWallId}`);
  await dialog.getByRole('button', { name: 'Floor LED (-90°)', exact: true }).click();

  await dialog.getByRole('button', { name: 'AV & Projectors', exact: true }).click();
  await dialog.getByTestId('av-tab-mappings').click();
  await dialog.getByTestId('av-add-mapping').click();

  await dialog.getByTestId('av-mapping-live-kind-select').selectOption('camera');
  const labelInput = dialog.getByTestId('av-mapping-live-label-input');
  await labelInput.fill('Stage Cam A');
  await labelInput.press('Enter');

  await dialog.getByRole('button', { name: 'Apply design', exact: true }).click();
  await expect(dialog).toBeHidden();

  // 2. Verify unlinked placeholder slate is active across ALL 3 surfaces (main-led + pitched floor + side wall) before capture starts.
  await expect.poll(async () => page.evaluate(() => {
    const m = window.stageforgeProbe.avMappings()[0];
    return { kind: m?.sourceKind, count: m?.receiverWallIds?.length ?? 0 };
  }), { timeout: 8_000 }).toEqual({ kind: 'live-unlinked', count: 3 });

  // 3. Open Studio Live Inputs dock and start mocked Live Window -> drives ALL 3 surfaces on ONE texture!
  await page.getByTestId('av-live-capture-toggle').click();
  await expect(page.getByTestId('av-live-capture-panel')).toBeVisible();
  const mappingId = await page.evaluate(() => window.stageforgeProbe.avMappings()[0]?.id);
  expect(mappingId).toBeTruthy();

  await page.getByTestId(`av-live-window-btn-${mappingId}`).click();
  await expect(page.getByTestId('av-live-capture-indicator')).toContainText('LIVE · 1 active');
  await expect.poll(async () => page.evaluate(() => {
    const m = window.stageforgeProbe.avMappings()[0];
    const snap = window.stageforgeProbe.avLiveCapture();
    return {
      sourceKind: m?.sourceKind,
      walls: m?.receiverWallIds?.length ?? 0,
      active: snap.activeCount,
      liveKind: snap.sessions[0]?.kind ?? null,
    };
  }), { timeout: 8_000 }).toEqual({
    sourceKind: 'live',
    walls: 3,
    active: 1,
    liveKind: 'window',
  });

  // 4. Switch to mocked Live Camera -> previous window track MUST be stopped, camera stream takes over cleanly.
  await page.getByTestId(`av-live-camera-btn-${mappingId}`).click();
  await expect.poll(async () => page.evaluate(() => ({
    liveKind: window.stageforgeProbe.avLiveCapture().sessions[0]?.kind ?? null,
    tracks: window.__avLiveMock.trackSummary(),
  })), { timeout: 8_000 }).toMatchObject({
    liveKind: 'camera',
    tracks: [
      { id: 1, readyState: 'ended', stops: 1 },
      { id: 2, readyState: 'live', stops: 0 },
    ],
  });

  // 5. Simulate permission denial -> active stream remains healthy and zero unhandled errors occur.
  await page.evaluate(() => window.__avLiveMock.setDenyNextCamera(true));
  await page.getByTestId(`av-live-camera-btn-${mappingId}`).click();
  await expect(page.getByTestId('av-live-capture-indicator')).toBeVisible();

  // 6. Simulate source loss (track ended) -> indicator hides, live stops, fallback ('live-unlinked') restores!
  await page.evaluate(() => window.__avLiveMock.endLatestTrack());
  await expect(page.getByTestId('av-live-capture-indicator')).toBeHidden();
  await expect.poll(async () => page.evaluate(() => ({
    active: window.stageforgeProbe.avLiveCapture().activeCount,
    sourceKind: window.stageforgeProbe.avMappings()[0]?.sourceKind,
  })), { timeout: 8_000 }).toEqual({ active: 0, sourceKind: 'live-unlinked' });

  // 7. Re-connect live window, then verify offline export suspend (H1 engine stop callback) stops tracks & clears indicator!
  await page.getByTestId(`av-live-window-btn-${mappingId}`).click();
  await expect(page.getByTestId('av-live-capture-indicator')).toBeVisible();
  await page.evaluate(() => {
    const offlineHost = window.stageforgeProbe.getOfflineSessionHost();
    const saved = offlineHost.avHost?.beginOfflineSuspend();
    offlineHost.avHost?.endOfflineSuspend(saved);
  });
  await expect(page.getByTestId('av-live-capture-indicator')).toBeHidden();
  await expect.poll(async () => page.evaluate(() => ({
    active: window.stageforgeProbe.avLiveCapture().activeCount,
    trackState: window.__avLiveMock.trackSummary()[2]?.readyState,
  }))).toEqual({ active: 0, trackState: 'ended' });

  // 7b. Re-connect live window, open Stage Designer -> Opus L3 indicator + Stop remain visible inside Stage Designer!
  await page.getByTestId(`av-live-window-btn-${mappingId}`).click();
  await expect(page.getByTestId('av-live-capture-indicator')).toBeVisible();
  const designerWhileLive = await openDesigner(page);
  await expect(designerWhileLive.getByTestId('sd-av-live-capture-indicator')).toBeVisible();
  await designerWhileLive.getByTestId('sd-av-live-capture-stop').click();
  await expect(designerWhileLive.getByTestId('sd-av-live-capture-indicator')).toBeHidden();
  await designerWhileLive.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByTestId('av-live-capture-indicator')).toBeHidden();
  await expect.poll(async () => page.evaluate(() => window.__avLiveMock.trackSummary()[3]?.readyState)).toBe('ended');

  // 8. Save Show JSON -> verify v31, relinkable livePlaceholder saved, ZERO deviceId/OS handle/pixel leakage!
  const files = await openFilesDialog(page);
  const showJsonText = await downloadText(page, files.getByRole('button', { name: 'Save show JSON' }));
  const parsedShow = JSON.parse(showJsonText);
  expect(parsedShow.version).toBe(31);
  expect(parsedShow.stage?.av?.videoMappings?.[0]?.livePlaceholder).toEqual({ kind: 'camera', label: 'Stage Cam A' });
  expect(showJsonText).not.toMatch(/mock-cam-secret-device-id|Secret Mock Device|OBS Virtual Camera|deviceId|captureStream/i);

  // 9. Reopen saved v31 show in read-only Pitch Viewer -> ZERO live capture controls, ZERO capture access!
  const viewerPage = await context.newPage();
  const viewerErrors = [];
  viewerPage.on('pageerror', (err) => viewerErrors.push(err.message));
  let viewerMediaCalls = 0;
  await viewerPage.exposeFunction('__recordViewerMediaCall', () => { viewerMediaCalls += 1; });
  await viewerPage.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getDisplayMedia: async () => { window.__recordViewerMediaCall(); throw new Error('Viewer must never call getDisplayMedia'); },
        getUserMedia: async () => { window.__recordViewerMediaCall(); throw new Error('Viewer must never call getUserMedia'); },
        enumerateDevices: async () => [],
      },
      configurable: true,
    });
  });
  await viewerPage.goto('/?view&probe');
  await viewerPage.getByLabel('Open show in viewer').setInputFiles({
    name: 'av-live-v31.stageforge.show.json',
    mimeType: 'application/json',
    buffer: Buffer.from(showJsonText, 'utf8'),
  });
  await expect.poll(async () => viewerPage.evaluate(() => window.stageforgeProbe?.avMappings?.().length ?? 0), { timeout: 8_000 }).toBe(1);
  await expect(viewerPage.getByTestId('av-live-capture-dock')).toHaveCount(0);
  await expect(viewerPage.getByTestId('av-live-capture-toggle')).toHaveCount(0);
  expect(viewerMediaCalls).toBe(0);
  await viewerPage.close();

  expect(errors).toEqual([]);
  expect(viewerErrors).toEqual([]);
});
