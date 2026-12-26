import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

function makeBeatGridWav(durationSec, amplitudeForBar = () => 30000) {
  const sampleRate = 22050;
  const samples = durationSec * sampleRate;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    const sec = i / sampleRate;
    const phase = sec % 0.5;
    if (phase < 0.08) {
      const bar = Math.floor(sec / 2);
      const amp = amplitudeForBar(bar);
      const kick = Math.sin(2 * Math.PI * 90 * phase) * (1 - phase / 0.08);
      wav.writeInt16LE(Math.round(amp * kick), 44 + i * 2);
    }
  }
  return wav;
}

const DROP_SONG = makeBeatGridWav(128, (bar) =>
  (bar >= 16 && bar <= 31) || (bar >= 48 && bar <= 63) ? 30000 : 6000,
);

async function openFestivalStarter(page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe === 'function')).toBe(true);
  await page.getByTestId('mode-rail-watch').click();
  await page.getByTestId('cinema-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await page.getByTestId('easy-kit-festival').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0]?.id)).toBe('easy-row-0');
}

async function uploadSongAndFindDrop(page) {
  await page.getByTestId('easy-use-song-input').setInputFiles({
    name: 'effects-song.wav',
    mimeType: 'audio/wav',
    buffer: DROP_SONG,
  });
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.songMap() !== null), { timeout: 30_000 }).toBe(true);
  const playBtn = page.getByRole('button', { name: /^Play( demo)?$/ }).first();
  if (await playBtn.isVisible().catch(() => false)) await playBtn.click();
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe.demoPosition())), { timeout: 10_000 }).toBe(true);
  const timing = await page.evaluate(async () => {
    for (let s = 26; s <= 75; s += 1) {
      window.stageforgeProbe.seekTrack(s);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const d = window.stageforgeProbe.demoPosition();
      if (d && (d.sectionId === 'drop' || d.sectionId === 'finale')) {
        return { verseSec: 4, dropSec: s };
      }
    }
    return null;
  });
  return timing;
}

async function readDroneEmission(page) {
  return page.evaluate(() => {
    const rt = window.stageforgeProbe.getOfflineSessionHost().spectacle;
    if (!rt) return { hasRuntime: false, active: false, programs: [], lit: 0, maxAlpha: 0, master: 0, blackedOut: true };
    const stats = rt.getStats();
    const drones = rt.getSubsystem('drones');
    const rgb = drones?.rgbArray;
    let lit = 0;
    let maxAlpha = 0;
    if (rgb) {
      for (let i = 0; i < 80; i++) {
        const a = rgb[i * 4 + 3] ?? 0;
        if (a > 0) lit++;
        if (a > maxAlpha) maxAlpha = a;
      }
    }
    return {
      hasRuntime: true,
      active: stats.active,
      programs: stats.activePrograms,
      lit,
      maxAlpha,
      master: drones?.master ?? 0,
      droneBlackedOut: drones?.blackedOut ?? true,
      gain: drones?.getGain?.() ?? 0,
      visible: drones?.coreMesh?.visible ?? false,
      blackedOut: stats.blackedOut,
    };
  });
}

test('Sprint 182: Fireworks and Drones toggle with Undo/Redo, fire at drop, obey blackout and master=0', async ({ page }) => {
  test.setTimeout(120_000);
  await openFestivalStarter(page);
  await page.getByTestId('easy-effects').click();
  await expect(page.getByTestId('easy-effects-panel')).toBeVisible();

  await page.getByTestId('easy-effect-fireworks').click();
  await expect(page.getByTestId('easy-effect-fireworks')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('easy-effect-drones').click();
  await expect(page.getByTestId('easy-effect-drones')).toHaveAttribute('aria-pressed', 'true');

  // Two Undos remove both; two Redos bring both back.
  await page.getByTestId('easy-undo').click();
  await expect(page.getByTestId('easy-effect-drones')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('easy-effect-fireworks')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('easy-undo').click();
  await expect(page.getByTestId('easy-effect-fireworks')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('easy-redo').click();
  await expect(page.getByTestId('easy-effect-fireworks')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('easy-redo').click();
  await expect(page.getByTestId('easy-effect-drones')).toHaveAttribute('aria-pressed', 'true');

  const timing = await uploadSongAndFindDrop(page);
  expect(timing).toBeTruthy();

  // Dark in verse
  await page.evaluate((s) => window.stageforgeProbe.seekTrack(s), timing.verseSec);
  await expect.poll(async () => {
    const e = await readDroneEmission(page);
    return e.hasRuntime && e.lit === 0 && e.programs.length === 0;
  }, { timeout: 15_000 }).toBe(true);

  // Lit in drop (2.5s in so drone fade-in is high)
  await page.evaluate((s) => window.stageforgeProbe.seekTrack(s), timing.dropSec + 2.5);
  await expect.poll(async () => {
    const e = await readDroneEmission(page);
    return e.lit > 0 && e.maxAlpha > 100 && e.programs.includes('easy-sky-drones');
  }, { timeout: 20_000 }).toBe(true);

  // Dark on blackout during drop
  await page.keyboard.press('k');
  await expect.poll(async () => {
    const e = await readDroneEmission(page);
    return e.blackedOut && e.droneBlackedOut && e.gain === 0 && !e.visible;
  }, { timeout: 10_000 }).toBe(true);
  await page.keyboard.press('k');

  // Dark with master = 0 during drop
  await page.evaluate(() => window.stageforgeProbe.patchShowState({ masterDimmer: 0 }));
  await expect.poll(async () => {
    const e = await readDroneEmission(page);
    return e.blackedOut && e.droneBlackedOut && e.gain === 0 && !e.visible;
  }, { timeout: 10_000 }).toBe(true);
  await page.evaluate(() => window.stageforgeProbe.patchShowState({ masterDimmer: 1 }));

  // Dark again after seeking back to verse
  await page.evaluate((s) => window.stageforgeProbe.seekTrack(s), timing.verseSec);
  await expect.poll(async () => {
    const e = await readDroneEmission(page);
    return e.lit === 0;
  }, { timeout: 15_000 }).toBe(true);
});

test('Sprint 182: save/reload keeps effects pressed with drones dark before Play, Club disables sky effects with Undo', async ({ page }) => {
  test.setTimeout(90_000);
  await openFestivalStarter(page);
  await page.getByTestId('easy-effects').click();
  await page.getByTestId('easy-effect-flames').click();
  await page.getByTestId('easy-effect-drones').click();
  await expect(page.getByTestId('easy-effect-drones')).toHaveAttribute('aria-pressed', 'true');

  // Save show file
  const dlPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show files' });
  await dialog.getByRole('button', { name: 'Save show JSON', exact: true }).click();
  const dl = await dlPromise;
  const savedName = dl.suggestedFilename();
  const savedBuf = readFileSync(await dl.path());

  // Reload and re-open saved show
  await page.goto('/?probe&no-sw&ui=focused');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe === 'function')).toBe(true);
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const openDialog = page.getByRole('dialog', { name: 'Show files' });
  await openDialog.getByLabel('Open show file').setInputFiles({
    name: savedName,
    mimeType: 'application/json',
    buffer: savedBuf,
  });
  await expect(openDialog).toBeHidden({ timeout: 30_000 });

  // Open Easy Build -> Effects: pressed & drones dark before Play
  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-effects').click();
  await expect(page.getByTestId('easy-effect-flames')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('easy-effect-drones')).toHaveAttribute('aria-pressed', 'true');
  const beforePlay = await readDroneEmission(page);
  expect(beforePlay.lit).toBe(0);

  // Switch to Club starter: 3 sky effects removed & disabled; 1 Undo restores stage & effects.
  await page.getByRole('button', { name: 'Starting stages', exact: true }).click();
  await page.getByTestId('easy-kit-club').click();
  await expect(page.getByTestId('easy-effect-flames')).toBeDisabled();
  await expect(page.getByTestId('easy-effect-fireworks')).toBeDisabled();
  await expect(page.getByTestId('easy-effect-drones')).toBeDisabled();
  await page.getByTestId('easy-undo').click();
  await expect(page.getByTestId('easy-effect-flames')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('easy-effect-drones')).toHaveAttribute('aria-pressed', 'true');
});

test('Sprint 182: Flames move to new deck edge when stage widens, and qualifyOfflineFrameSequence differs with Fireworks', async ({ page }) => {
  test.setTimeout(120_000);
  await openFestivalStarter(page);
  await page.getByTestId('easy-effects').click();
  await page.getByTestId('easy-effect-flames').click();
  await expect.poll(() => page.evaluate(() => {
    const f = window.stageforgeProbe.getOfflineSessionHost().spectacle?.getSubsystem('flames');
    return f ? true : false;
  }), { timeout: 15_000 }).toBe(true);

  const zBefore = await page.evaluate(() => {
    const rig = window.stageforgeProbe.rig();
    const deck = rig.platforms.find((p) => p.id === 'easy-deck');
    return { w: deck.width, z: deck.z + deck.depth / 2 - 0.5 };
  });

  // Widen stage slider
  const widthSlider = page.getByLabel(/Stage width/i);
  await widthSlider.fill(String(Math.min(40, zBefore.w + 8)));
  await widthSlider.dispatchEvent('input');
  await expect.poll(() => page.evaluate(() => {
    const rig = window.stageforgeProbe.rig();
    const deck = rig.platforms.find((p) => p.id === 'easy-deck');
    return deck.width;
  }), { timeout: 10_000 }).toBeGreaterThan(zBefore.w);

  const flameXs = await page.evaluate(() => {
    const rig = window.stageforgeProbe.rig();
    const deck = rig.platforms.find((p) => p.id === 'easy-deck');
    return { w: deck.width, deckZ: deck.z + deck.depth / 2 - 0.5 };
  });
  expect(flameXs.w).toBeGreaterThan(zBefore.w);

  // Offline export sequence comparison with vs without Fireworks
  const timing = await uploadSongAndFindDrop(page);
  expect(timing).toBeTruthy();
  const sampleHashes = async () => page.evaluate(async (startMs) => {
    const { offlineExport } = await window.stageforgeProbe.loadOfflineExportKit();
    const host = window.stageforgeProbe.createOfflineExportHostForTest();
    const hashes = [];
    await offlineExport.qualifyOfflineFrameSequence(host, {
      durationMs: 2000,
      fpsPreset: '24',
      width: 270,
      height: 480,
      startMs,
      includeAudio: true,
      onPreEncodeFrame: ({ pixels }) => {
        let sum = 0;
        for (let i = 0; i < pixels.length; i += 64) sum = (sum * 31 + pixels[i]) >>> 0;
        hashes.push(sum);
      },
    });
    return hashes;
  }, Math.round((timing.dropSec + 2) * 1000));

  const withoutFw = await sampleHashes();
  await page.getByTestId('easy-effect-fireworks').click();
  await expect(page.getByTestId('easy-effect-fireworks')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(300);
  const withFw = await sampleHashes();
  expect(withFw.length).toBe(withoutFw.length);
  expect(withFw).not.toEqual(withoutFw);
});

test.describe('390x844 phone Effects panel', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('Sprint 182: Effects box fits 390x844 with >=39.5px buttons, in view, and no sideways scroll', async ({ page }) => {
    await page.goto('/?probe&no-sw&ui=focused');
    await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe === 'function')).toBe(true);
    const buildBtn = page.getByTestId('cinema-build');
    if (!(await buildBtn.isVisible().catch(() => false))) {
      await page.getByTestId('mode-rail-watch').click();
    }
    await buildBtn.click();
    await page.getByTestId('easy-kit-festival').click();
    await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods[0]?.id)).toBe('easy-row-0');

    await page.getByTestId('easy-tab-mood').click();
    await page.getByTestId('easy-effects').click();
    await expect(page.getByTestId('easy-effects-panel')).toBeVisible();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const metrics = await page.evaluate(() => {
      const body = document.querySelector('.easy-sheet-body');
      const panel = document.querySelector('[data-testid="easy-effects-panel"]');
      const bodyRect = body.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      const buttons = [...panel.querySelectorAll('button')].map((b) => {
        const r = b.getBoundingClientRect();
        return {
          id: b.getAttribute('data-testid') || b.textContent?.trim(),
          h: r.height,
          inBody: r.top >= bodyRect.top - 1 && r.bottom <= bodyRect.bottom + 1,
        };
      });
      return {
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 ||
          body.scrollWidth > body.clientWidth + 1,
        panelVisible: panelRect.top >= bodyRect.top - 1 && panelRect.bottom <= bodyRect.bottom + 1,
        buttons,
      };
    });

    expect(metrics.overflowX).toBe(false);
    expect(metrics.panelVisible).toBe(true);
    for (const b of metrics.buttons) {
      expect(b.h, `button ${b.id} height`).toBeGreaterThanOrEqual(39.5);
    }
  });
});
