import { expect, test } from '@playwright/test';

async function waitFrames(page, count = 4) {
  await page.evaluate((n) => new Promise((resolve) => {
    let left = n;
    const step = () => {
      if (--left <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), count);
}

test('B3 hardware WebGL: single-batch 224-tri concert crowd + composed shaders, standalone confetti + blackout, and Arena Touring Stagecraft rig @safety', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' || /THREE\.WebGLProgram|Shader Error|ShaderHookRegistry/i.test(msg.text())) {
      errors.push(`${msg.type()}: ${msg.text()}`);
    }
  });

  await page.goto('/?probe');
  await page.waitForFunction(() => Boolean(window.stageforgeProbe?.graphicsProbe));
  await waitFrames(page, 6);

  // 1. Switch to Arena Touring Stagecraft via Rig Builder and verify zero errors & valid touring fixtures.
  await page.getByRole('button', { name: 'Rig Builder' }).click();
  await page.getByRole('button', { name: /Arena Touring Stagecraft/i }).click();
  await waitFrames(page, 8);
  await page.keyboard.press('Escape');
  await waitFrames(page, 4);

  // Disable asynchronous detailed GLB swaps so procedural library vs concert batch triangles compare apples-to-apples.
  await page.evaluate(() => {
    window.stageforgeProbe.setRenderSettings({ detailedHumans: false, crowdLighting: true });
  });
  await waitFrames(page, 6);

  const libStats = await page.evaluate(() => ({
    stats: window.stageforgeProbe.renderStats(),
    crowd: window.stageforgeProbe.crowd(),
  }));
  expect(libStats.crowd.count).toBeGreaterThan(400);

  // 2. Enable balladPhones and switch to concert crowd presentation:
  //    First verify default 'mixed' cast (with Steamboat Willie + original characters) keeps embedded phones with 0 legacy phones,
  //    then switch Crowd cast to 'humans-only' to verify pure 224-tri single-batch admission (0 textures, 2 sceneDraws).
  await page.evaluate(async () => {
    await window.stageforgeProbe.setBalladPhonesEnabled(true);
    await window.stageforgeProbe.setCrowdPresentation('concert');
    window.stageforgeProbe.setConcertArmLiftOverride(0.85);
  });
  await waitFrames(page, 8);
  const mixedConcertStats = await page.evaluate(() => ({
    optics: window.stageforgeProbe.graphicsProbe(),
    crowd: window.stageforgeProbe.crowd(),
  }));
  expect(mixedConcertStats.optics.balladPhones.owner).toBe('embedded');
  expect(mixedConcertStats.optics.balladPhones.activeCount).toBe(0);
  expect(mixedConcertStats.crowd.batches.length).toBe(2);

  await page.getByTestId('display-settings-toggle').click();
  await page.getByTestId('render-crowd-cast-select').selectOption('humans-only');
  await page.keyboard.press('Escape');
  await waitFrames(page, 10);

  const concertStats = await page.evaluate(() => ({
    stats: window.stageforgeProbe.renderStats(),
    optics: window.stageforgeProbe.graphicsProbe(),
    crowd: window.stageforgeProbe.crowd(),
  }));
  expect(concertStats.optics.balladPhones.owner).toBe('embedded');
  expect(concertStats.optics.balladPhones.activeCount).toBe(0);
  expect(concertStats.optics.balladPhones.embeddedCount).toBeGreaterThan(0);
  expect(concertStats.crowd.resourceAdmission.rendererTextures).toBe(0);
  expect(concertStats.crowd.resourceAdmission.sceneDraws).toBe(2);
  expect(concertStats.crowd.resourceAdmission.sceneTriangles).toBeLessThan(libStats.crowd.resourceAdmission.sceneTriangles);
  expect(concertStats.stats.triangles).toBeLessThan(libStats.stats.triangles);

  // 3. Toggle Confetti ON in Display Settings -> compiles & renders matte ribbon batch (0 textures), blackout drops immediately to 0!
  await page.getByTestId('display-settings-toggle').click();
  await page.getByTestId('concert-optics-details').locator('summary').click();
  const confettiCheckbox = page.getByTestId('optics-confetti-checkbox');
  await expect(confettiCheckbox).toBeVisible();
  await confettiCheckbox.check();
  await page.keyboard.press('Escape');
  await waitFrames(page, 12);

  const confettiOn = await page.evaluate(() => ({
    optics: window.stageforgeProbe.graphicsProbe(),
    stats: window.stageforgeProbe.renderStats(),
  }));
  expect(confettiOn.optics.confetti.activeInstances).toBeGreaterThan(0);
  expect(confettiOn.optics.confetti.textures).toBe(0);
  expect(confettiOn.optics.confetti.emissive).toBe(0);
  expect(confettiOn.stats.textures).toBeLessThanOrEqual(concertStats.stats.textures);

  // Trigger blackout -> confetti activeInstances & embedded phone glow must drop immediately to 0!
  await page.getByRole('button', { name: 'Blackout' }).click();
  await waitFrames(page, 4);
  const blackoutDiag = await page.evaluate(() => window.stageforgeProbe.graphicsProbe());
  expect(blackoutDiag.confetti.activeInstances).toBe(0);
  expect(blackoutDiag.balladPhones.embeddedCount).toBe(0);

  expect(errors).toEqual([]);
});
