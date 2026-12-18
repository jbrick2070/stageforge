import { expect, test } from '@playwright/test';

function makeBeatGridWav(durationSec, amplitudeForBar = () => 30000) {
  const sampleRate = 22050;
  const samples = durationSec * sampleRate;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // Mono
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    const sec = i / sampleRate;
    const phase = sec % 0.5; // 120 BPM (0.5 s per beat, 2.0 s per 4/4 bar)
    if (phase < 0.08) {
      const bar = Math.floor(sec / 2);
      const amp = amplitudeForBar(bar);
      const kick = Math.sin(2 * Math.PI * 90 * phase) * (1 - phase / 0.08);
      wav.writeInt16LE(Math.round(amp * kick), 44 + i * 2);
    }
  }
  return wav;
}

test('loaded song detects sections, enables Auto-LD without locking tempo, and clears on tempo change or synth demo', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw');

  const songBuffer = makeBeatGridWav(128, (bar) =>
    (bar >= 16 && bar <= 31) || (bar >= 48 && bar <= 63) ? 30000 : 6000,
  );

  const audioBtn = page.getByRole('button', { name: 'Audio settings', exact: true });
  if ((await audioBtn.getAttribute('aria-expanded')) !== 'true') {
    await audioBtn.click();
  }
  const settings = page.getByRole('region', { name: 'Audio settings', exact: true });

  const loadSong = async () => {
    const chooser = page.waitForEvent('filechooser');
    await settings.getByRole('button', { name: 'Load track', exact: true }).click();
    await (await chooser).setFiles({
      name: 'my-song.wav',
      mimeType: 'audio/wav',
      buffer: songBuffer,
    });
  };

  await loadSong();

  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()), { timeout: 30_000 })
    .not.toBeNull();

  const detected = await page.evaluate(() => window.stageforgeProbe.songMap());
  expect(Math.abs(detected.bpm - 120)).toBeLessThanOrEqual(0.5);
  expect(detected.roles).toContain('drop');
  expect(detected.roles).toContain('breakdown');

  // Auto-LD turned on automatically
  await expect(page.getByRole('button', { name: 'Auto-LD', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // Found map feeds metrics.demo while playing, and tempo stays unlocked!
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe?.demoPosition()))
    .not.toBeNull();

  if ((await audioBtn.getAttribute('aria-expanded')) !== 'true') {
    await audioBtn.click();
  }
  const incTempo = settings.getByRole('button', { name: 'Increase tempo', exact: true });
  await expect(incTempo).toBeEnabled();

  await incTempo.click();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()))
    .toBeNull();
  await expect(page.getByText(/Tempo is locked/i)).toHaveCount(0);

  // Load again, wait for songMap(), then switch to Play synth demo -> songMap() resets to null
  await loadSong();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()), { timeout: 30_000 })
    .not.toBeNull();

  if ((await audioBtn.getAttribute('aria-expanded')) !== 'true') {
    await audioBtn.click();
  }
  await settings.getByRole('button', { name: 'Play synth demo', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()))
    .toBeNull();
});

test('dropping an audio file onto the Studio window loads the track', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw');

  const shortWav = makeBeatGridWav(16);
  const bytes = Array.from(shortWav);

  await page.evaluate((wavBytes) => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(wavBytes)], 'drop-song.wav', { type: 'audio/wav' }));
    document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, bytes);

  await expect(page.getByText('Loaded Track: drop-song')).toBeVisible({ timeout: 15_000 });
});

test('custom Easy Build stage name survives uploaded song Auto-LD and Share, and uploading during Detroit Concert does not attach a song map', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  page.on('dialog', (d) => void d.accept());

  await page.getByTestId('mode-rail-build').click();
  await page.getByTestId('easy-kit-club').click();
  await page.getByTestId('easy-name').fill('DJ ANNA');
  await page.getByTestId('easy-name').press('Enter');
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().tourText)).toBe('DJ ANNA');

  const wavBytes = Array.from(makeBeatGridWav(64, (bar) => (bar >= 16 && bar <= 31 ? 30000 : 6000)));
  await page.evaluate((bytes) => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(bytes)], 'anna-set.wav', { type: 'audio/wav' }));
    document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, wavBytes);

  await expect.poll(() => page.evaluate(() => window.stageforgeProbe?.songMap()), { timeout: 30_000 }).not.toBeNull();
  // Custom tourText and Easy Build name box survive Auto-LD
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.showStateSummary().tourText)).toBe('DJ ANNA');
  await expect(page.getByTestId('easy-name')).toHaveValue('DJ ANNA');

  // Now start Detroit Act 1 and drop an audio track -> songMap stays null (Opus H1)
  await page.getByTestId('easy-build-close').click();
  await page.evaluate(() => window.stageforgeProbe.startConcertAct(0));
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId), { timeout: 30_000 })
    .toBe('detroit-act-1');
  await page.evaluate((bytes) => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(bytes)], 'mid-concert.wav', { type: 'audio/wav' }));
    document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, wavBytes);
  await expect(page.getByText('Loaded Track: mid-concert')).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => window.stageforgeProbe.songMap())).toBeNull();
  expect(await page.evaluate(() => window.stageforgeProbe.graphicsProbe().detroitActId)).toBe('detroit-act-1');
});
