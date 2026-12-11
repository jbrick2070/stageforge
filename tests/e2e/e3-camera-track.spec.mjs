import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const POLL = { timeout: 25_000 };

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

async function waitStudioReady(page) {
  await expect.poll(
    () => page.evaluate(() => Boolean(window.stageforgeProbe?.cameraTrackState && window.stageforgeProbe?.getCameraShotPose)),
    POLL,
  ).toBe(true);
}

test('E3 Show v23 Camera Track + Director View: promote D4 shot, bind cues, Director playback, orbit exit + resume, v23 save/reload, write-lowest downgrade, and XR handoff', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);

  // 1. Shows without authored camera shots stay strictly <= v22.
  const initialState = await page.evaluate(() => window.stageforgeProbe.cameraTrackState());
  expect(initialState.shots).toHaveLength(0);
  expect(initialState.version).toBeLessThanOrEqual(22);

  // 2. Capture a local D4 shot in Capture & Export and click "Add to show" to promote it to v23.
  await page.evaluate(() => {
    window.stageforgeProbe.setCameraPose([0, 5.2, 23.0], [0, 2.2, 0]);
  });
  await page.getByTestId('topbar-capture-toggle').click();
  await expect(page.getByTestId('capture-export-modal')).toBeVisible(POLL);
  await page.getByTestId('capture-shot-name-input').fill('FOH Wide');
  await page.getByTestId('capture-save-shot').click();
  await expect(page.getByTestId('capture-shot-item')).toHaveCount(1);

  await page.getByTestId('capture-shot-promote').first().click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('capture-export-modal')).toHaveCount(0);

  // 3. Open lazy BottomConsole Cameras tab and confirm promoted shot + v23 upgrade.
  await page.getByTestId('console-tab-cameras').click();
  await expect(page.getByTestId('camera-track-panel')).toBeVisible(POLL);
  await expect(page.getByTestId('camera-track-shot-item')).toHaveCount(1);
  await expect(page.getByTestId('camera-track-panel')).toContainText('1/32 show shots (v23)');
  await expect(page.getByTestId('camera-track-panel')).toContainText('FOH Wide');

  const afterPromote = await page.evaluate(() => window.stageforgeProbe.cameraTrackState());
  expect(afterPromote.version).toBe(23);
  expect(afterPromote.shots).toHaveLength(1);
  const fohShotId = afterPromote.shots[0].id;

  // 4. Frame a distinct second perspective pose and save directly into the show camera track.
  await page.evaluate(() => {
    window.stageforgeProbe.setCameraPose([5.5, 4.0, 11.5], [0, 2.5, -2.5]);
  });
  await page.getByTestId('camera-track-name-input').fill('Hero Close');
  await page.getByTestId('camera-track-capture-shot').click();
  await expect(page.getByTestId('camera-track-shot-item')).toHaveCount(2);

  const afterSecond = await page.evaluate(() => window.stageforgeProbe.cameraTrackState());
  expect(afterSecond.shots).toHaveLength(2);
  const heroShotId = afterSecond.shots[1].id;

  // 5. Bind FOH Wide (cut) to Cue 1 and Hero Close (smooth 300ms) to Cue 2.
  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  const cuePads = page.locator('.cue-list-row');
  await expect(cuePads.first()).toBeVisible(POLL);
  await cuePads.nth(0).click();

  await page.getByTestId('console-tab-cameras').click();
  await page.getByTestId('camera-track-ease-select').selectOption('cut');
  await page.getByTestId(`camera-track-bind-cue-${fohShotId}`).click();

  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await cuePads.nth(1).click();

  await page.getByTestId('console-tab-cameras').click();
  await page.getByTestId('camera-track-ease-select').selectOption('smooth');
  await page.getByTestId('camera-track-move-ms-input').fill('300');
  await page.getByTestId(`camera-track-bind-cue-${heroShotId}`).click();
  await expect(page.getByTestId('camera-track-cue-bindings').locator('li')).toHaveCount(2);

  // 6. Enable Director View, trigger Cue 1 -> jumps to FOH Wide; trigger Cue 2 -> smoothly moves to Hero Close.
  await page.getByTestId('director-view-toggle').click();
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.cameraTrackState().director.enabled),
    POLL,
  ).toBe(true);

  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await cuePads.nth(0).click();
  await expect.poll(async () => {
    const pose = await page.evaluate(() => window.stageforgeProbe.getCameraShotPose());
    return Math.hypot(pose.position[0] - 0, pose.position[1] - 5.2, pose.position[2] - 23.0);
  }, POLL).toBeLessThan(0.2);

  await cuePads.nth(1).click();
  await expect.poll(async () => {
    const pose = await page.evaluate(() => window.stageforgeProbe.getCameraShotPose());
    return Math.hypot(pose.position[0] - 5.5, pose.position[1] - 4.0, pose.position[2] - 11.5);
  }, POLL).toBeLessThan(0.2);

  // 7. Manual viewport orbit drag exits Director View immediately and shows one-click Resume Director.
  const canvas = page.locator('canvas').first();
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.35;
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: 'left' });
  await page.mouse.move(cx + 120, cy - 35, { steps: 8 });
  await page.mouse.up({ button: 'left' });

  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.cameraTrackState().director),
    POLL,
  ).toMatchObject({ enabled: false, pausedByOrbit: true });
  await expect(page.getByTestId('console-resume-director')).toBeVisible(POLL);

  // 8. Click Resume Director -> re-engages and drives camera back to active Cue 2's Hero Close shot.
  await page.getByTestId('console-resume-director').click();
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.cameraTrackState().director),
    POLL,
  ).toMatchObject({ enabled: true, pausedByOrbit: false });
  await expect.poll(async () => {
    const pose = await page.evaluate(() => window.stageforgeProbe.getCameraShotPose());
    return Math.hypot(pose.position[0] - 5.5, pose.position[1] - 4.0, pose.position[2] - 11.5);
  }, POLL).toBeLessThan(0.25);

  // 8b. Save v23 .stageforge.show.json via Show files, verify JSON content, reload fresh Studio, and reopen v23 round-trip.
  const tmpDir = await mkdtemp(path.join(tmpdir(), 'sf-e3-'));
  try {
    await page.getByRole('button', { name: 'Show files', exact: true }).click();
    const filesDialog = page.getByRole('dialog', { name: 'Show files' });
    const downloadPromise = page.waitForEvent('download');
    await filesDialog.getByRole('button', { name: 'Save show JSON' }).click();
    const dl = await downloadPromise;
    const savedPath = path.join(tmpDir, 'camera-track-v23.stageforge.show.json');
    await dl.saveAs(savedPath);
    const savedJson = JSON.parse(await readFile(savedPath, 'utf8'));
    expect(savedJson.version).toBe(23);
    expect(savedJson.cameraShots).toHaveLength(2);
    expect(savedJson.cues[0].shot).toEqual({ id: fohShotId, moveMs: 0, ease: 'cut' });
    expect(savedJson.cues[1].shot).toEqual({ id: heroShotId, moveMs: 300, ease: 'smooth' });
    // 9. Hand off this v23 show (with cameraShots + cue.shot) to xr-show.html and confirm XR loads cleanly while ignoring camera shots.
    const walkBtn = filesDialog.getByTestId('show-files-walk-vr');
    await expect(walkBtn).toBeVisible(POLL);
    await walkBtn.click();

    await expect(page).toHaveURL(/\/xr-show\.html\?walk=[a-zA-Z0-9_-]+$/, { timeout: 20_000 });
    const walkUrl = page.url();
    await page.goto(`${walkUrl}&probe&no-sw`);
    const enterBtn = page.getByRole('button', { name: 'Enter 360° Cinema Show', exact: true });
    await expect(enterBtn).toBeEnabled(POLL);
    await enterBtn.click();

    await expect.poll(
      () => page.evaluate(() => window.stageforgeXrShowProbe?.read()),
      POLL,
    ).toMatchObject({
      mode: 'cinema',
      phase: 'running',
      isCustom: true,
      safetyLimiterLocked: true,
    });

    // 10. Return to fresh Studio, reopen saved v23 JSON, confirm shots + cue bindings survive, then delete all shots -> version drops <= 22.
    await page.goto('/?probe&no-sw');
    await waitStudioReady(page);
    await page.getByRole('button', { name: 'Show files', exact: true }).click();
    const reopenDialog = page.getByRole('dialog', { name: 'Show files' });
    await reopenDialog.locator('input[type="file"]').first().setInputFiles(savedPath);
    await expect(reopenDialog).toBeHidden(POLL);

    await expect.poll(
      () => page.evaluate(() => window.stageforgeProbe.cameraTrackState().shots.length),
      POLL,
    ).toBe(2);

    await page.getByTestId('console-tab-cameras').click();
    await expect(page.getByTestId('camera-track-shot-item')).toHaveCount(2);
    await expect(page.getByTestId('camera-track-cue-bindings').locator('li')).toHaveCount(2);

    // Wave G2: Load a timed variant with two camera timeline markers (0.0s & 4.0s) to verify shared TimelineOverview
    // preserves Camera Track's `s` format, click/keyboard seek, playhead position, unclipped rail overflow, and inert empty rail.
    const timedShowPath = path.join(tmpDir, 'camera-track-v23-timed.stageforge.show.json');
    const timedJson = {
      ...savedJson,
      timeline: {
        durationMs: 4000,
        events: [
          {
            atMs: 0,
            look: savedJson.look,
            cueId: savedJson.cues[0].id,
            camera: 'foh',
            volume: 0.72,
            bump: { blinder: false, strobe: false, co2: false, smoke: false, laser: false, motorDrop: false },
            music: { kind: 'none', name: '', playing: false },
            screen: { target: 'main-led', kind: 'none', name: '', playing: false, offsetSeconds: 0 },
            shot: { id: fohShotId, moveMs: 0, ease: 'cut' },
          },
          { atMs: 4000, shot: { id: heroShotId, moveMs: 300, ease: 'smooth' } },
        ],
      },
    };
    await writeFile(timedShowPath, JSON.stringify(timedJson, null, 2), 'utf8');
    await page.getByRole('button', { name: 'Show files', exact: true }).click();
    const timedDialog = page.getByRole('dialog', { name: 'Show files' });
    await timedDialog.locator('input[type="file"]').first().setInputFiles(timedShowPath);
    await expect(timedDialog).toBeHidden(POLL);
    await page.getByTestId('console-tab-cameras').click();
    const camOverview = page.getByTestId('camera-timeline-overview');
    await expect(camOverview).toBeVisible(POLL);
    await expect(camOverview).toHaveAttribute('aria-label', 'Camera timeline overview');
    expect(await camOverview.evaluate((el) => getComputedStyle(el).overflow)).toBe('visible');
    const camPlayhead = page.getByTestId('camera-timeline-overview-playhead');
    const camMarker4 = camOverview.getByRole('button', { name: '4.0s → Hero Close' });
    const camMarker0 = camOverview.getByRole('button', { name: '0.0s → FOH Wide' });
    await expect(camMarker4).toBeVisible(POLL);
    await expect(camMarker0).toBeVisible(POLL);
    await camMarker4.click();
    await expect.poll(() => camPlayhead.evaluate((el) => parseFloat(el.style.left)), POLL).toBeCloseTo(100, 1);
    const camRailBox = await camOverview.boundingBox();
    expect(camRailBox).not.toBeNull();
    await page.mouse.click(camRailBox.x + camRailBox.width * 0.5, camRailBox.y + camRailBox.height * 0.5);
    await expect.poll(() => camPlayhead.evaluate((el) => parseFloat(el.style.left)), POLL).toBeCloseTo(100, 1);
    // Keyboard navigation onto the 0.0s marker must show a visible unclipped focus ring and activate via Enter.
    await camMarker4.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(camMarker0).toBeFocused();
    expect(await camMarker0.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
    await page.keyboard.press('Enter');
    await expect.poll(() => camPlayhead.evaluate((el) => parseFloat(el.style.left)), POLL).toBeCloseTo(0, 1);

    let state = await page.evaluate(() => window.stageforgeProbe.cameraTrackState());
    expect(state.version).toBe(23);
    for (const shot of state.shots) {
      await page.getByTestId(`camera-track-delete-${shot.id}`).click();
    }
    await expect(page.getByTestId('camera-track-empty')).toBeVisible(POLL);
    state = await page.evaluate(() => window.stageforgeProbe.cameraTrackState());
    expect(state.shots).toHaveLength(0);
    expect(state.version).toBeLessThanOrEqual(22);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }

  expect(errors).toEqual([]);
});
