import { expect, test } from '@playwright/test';

async function waitFrames(page, count = 6) {
  await page.evaluate(
    (n) => new Promise((resolve) => {
      let i = 0;
      const step = () => (++i >= n ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    }),
    count,
  );
}

// [act index, seconds inside a 4-bar camera burst of a drop or finale]
const SHOTS = [
  [5, 72, 'act6-72s'],
  [3, 156, 'act4-156s'],
  [4, 71, 'act5-71s'],
  [6, 57, 'act7-57s'],
];

test('Sprint 100: side screens cut to a live DJ close-up in drop bursts, and go dark on blackout @serial-perf', async ({ page }, testInfo) => {
  test.setTimeout(420_000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error' || /INVALID_OPERATION|GL_INVALID|feedback loop|THREE\.WebGLProgram/i.test(text)) {
      errors.push(`${msg.type()}: ${text}`);
    }
  });
  page.on('dialog', (dialog) => void dialog.accept());

  await page.goto('/?probe&no-sw');
  await page.waitForFunction(() => typeof window.stageforgeProbe?.graphicsProbe === 'function', undefined, { timeout: 30_000 });
  const showDesk = page.getByTitle('Show desk (H)', { exact: true });
  const rigBuilder = page.getByRole('button', { name: 'Rig builder', exact: true });
  await showDesk.or(rigBuilder).waitFor({ state: 'visible', timeout: 30_000 });

  const sideCamera = () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().ledWalls.sideCamera);
  // A slow frame switches the camera off by design, so on a busy machine seek again until a burst sticks
  // through the screenshot. The picture only counts if the camera was still live after it was taken.
  const captureBurst = async (seconds, name) => {
    for (let attempt = 0; attempt < 12; attempt++) {
      await page.evaluate((s) => window.stageforgeProbe.seekTrack(s), seconds);
      try {
        await expect.poll(async () => (await sideCamera())?.active, { timeout: 6_000 }).toBe(true);
      } catch { continue; }
      await waitFrames(page, 4);
      const path = testInfo.outputPath(`side-camera-${name}.png`);
      await page.screenshot({ path });
      const after = await sideCamera();
      if (after?.active && after.shot >= 0) {
        await testInfo.attach(`side-camera-${name}`, { path, contentType: 'image/png' });
        console.log(`side-camera screenshot: ${path}`);
        return after;
      }
    }
    throw new Error(`no stable camera burst for ${name}`);
  };

  for (const [index, seconds, name] of SHOTS) {
    await page.evaluate((i) => window.stageforgeProbe.startConcertAct(i), index);
    await expect.poll(
      () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId),
      { timeout: 25_000 },
    ).toBe(`detroit-act-${index + 1}`);
    await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 4.2, 24], [0, 4.5, 0]));
    const diag = await captureBurst(seconds, name);
    expect(diag.width * diag.height).toBeLessThanOrEqual(57_600);
    expect(diag.shot).toBeGreaterThanOrEqual(0);

    // Between bursts the screens return to graphics.
    await page.evaluate((s) => window.stageforgeProbe.seekTrack(s), Math.max(1, seconds - 24));
    await expect.poll(async () => (await sideCamera())?.active, { timeout: 20_000 }).toBe(false);
  }

  // Blackout during a burst.
  await page.evaluate(() => window.stageforgeProbe.startConcertAct(4));
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId),
    { timeout: 25_000 },
  ).toBe('detroit-act-5');
  await page.evaluate(() => window.stageforgeProbe.setCameraPose([0, 4.2, 24], [0, 4.5, 0]));
  await captureBurst(71, 'before-blackout');
  await page.getByRole('button', { name: /Blackout/i }).first().click();
  // Blackout either clears the target to black or (when the idle blackout frame rate trips the slow-frame
  // check) cuts back to graphics at brightness 0. Either way no lit close-up may stay on the screens.
  await expect.poll(async () => {
    const d = await sideCamera();
    return !d?.active || d.blackedOut;
  }, { timeout: 10_000 }).toBe(true);
  await waitFrames(page, 4);
  const blackPath = testInfo.outputPath('side-camera-blackout.png');
  await page.screenshot({ path: blackPath });
  console.log(`side-camera screenshot: ${blackPath}`);
  await page.getByRole('button', { name: /Blackout/i }).first().click();

  expect(errors).toEqual([]);
});
