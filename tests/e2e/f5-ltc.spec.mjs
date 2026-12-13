import { expect, test } from '@playwright/test';
import { generateLtcPcm } from '../support/ltcGenerator.mjs';

const POLL = { timeout: 25_000 };

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

async function openStudio(page) {
  await page.addInitScript(() => Object.defineProperty(navigator, 'xr', { value: undefined, configurable: true }));
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/?probe&no-sw');
  await expect.poll(() => page.evaluate(() => Boolean(window.stageforgeProbe?.getOfflineSessionHost?.())), POLL).toBe(true);
}

test.describe('Wave F5 — Audio LTC Decode, Show Config & Session-Only RX', () => {
  test('Spectacle f5-ltc slot edits show.audioLtc with Undo/Redo and Show Control LTC RX defaults OFF', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = collectErrors(page);
    await openStudio(page);

    // Open Spectacle tab and verify F5 Audio LTC editor is mounted in f5-ltc slot
    await page.getByRole('button', { name: 'Spectacle', exact: true }).click();
    const ltcSlot = page.locator('[data-spectacle-slot="f5-ltc"]');
    await expect(ltcSlot).toBeVisible(POLL);
    await expect(page.getByTestId('f5-ltc-editor')).toBeVisible(POLL);

    // Configure show-level Audio LTC (undoable edit)
    const toggleBtn = page.getByTestId('f5-ltc-toggle-config');
    await expect(toggleBtn).toContainText('Configure show Audio LTC');
    await toggleBtn.click();
    await expect(toggleBtn).toContainText('Disable show Audio LTC');
    await expect(page.getByTestId('f5-ltc-source')).toHaveValue('program-audio-channel');
    await expect(page.getByTestId('f5-ltc-channel')).toHaveValue('1');
    await expect(page.getByTestId('f5-ltc-rate')).toHaveValue('30');

    // Change rate to 29.97 DF, then verify Undo / Redo
    await page.getByTestId('f5-ltc-rate').selectOption('29.97');
    await expect(page.getByTestId('f5-ltc-rate')).toHaveValue('29.97');
    await page.keyboard.press('Control+z');
    await expect(page.getByTestId('f5-ltc-rate')).toHaveValue('30');
    await page.keyboard.press('Control+Shift+z');
    await expect(page.getByTestId('f5-ltc-rate')).toHaveValue('29.97');

    // Open Show Control drawer and verify Audio LTC RX defaults strictly OFF (never auto-armed)
    await page.getByRole('button', { name: 'Show control', exact: true }).click();
    await expect(page.getByTestId('show-control-drawer')).toBeVisible(POLL);
    await expect(page.getByTestId('sc-ltc-section')).toBeVisible();
    const rxToggle = page.getByTestId('sc-ltc-rx-toggle');
    await expect(rxToggle).not.toBeChecked();
    await expect(page.getByTestId('sc-ltc-status')).toContainText('Off');

    // Verify localStorage never persists any ltcRxEnabled key
    const scStorage = await page.evaluate(() => localStorage.getItem('stageforge.showControl.v1'));
    expect(scStorage ?? '').not.toContain('ltcRxEnabled');

    expect(errors).toEqual([]);
  });

  test('Live AudioWorklet decodes synthetic SMPTE 12M LTC stream, locks Chase TC, and disarms cleanly @safety', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = collectErrors(page);
    await openStudio(page);

    // Pre-generate 3 seconds of 30 fps LTC starting at 00:05:10:00 and expose a loopback MediaStream via getUserMedia
    const { pcm, sampleRate } = generateLtcPcm({
      sampleRate: 48_000,
      fps: 30,
      startTc: { hours: 0, minutes: 5, seconds: 10, frames: 0 },
      frameCount: 90,
      amplitudeDb: -6,
    });
    const pcmArr = Array.from(pcm);
    await page.evaluate(({ samples, sr }) => {
      const genCtx = new AudioContext({ sampleRate: sr });
      const buf = genCtx.createBuffer(1, samples.length, sr);
      buf.getChannelData(0).set(samples);
      const dest = genCtx.createMediaStreamDestination();
      const src = genCtx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.connect(dest);
      window.__sfLtcTest = { genCtx, src, stream: dest.stream, started: false };
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: async () => {
            await genCtx.resume();
            if (!window.__sfLtcTest.started) {
              window.__sfLtcTest.started = true;
              src.start();
            }
            return dest.stream;
          },
        },
      });
    }, { samples: pcmArr, sr: sampleRate });

    await page.getByRole('button', { name: 'Show control', exact: true }).click();
    await expect(page.getByTestId('show-control-drawer')).toBeVisible(POLL);

    // Switch Clock Owner to Chase TC and explicitly arm Audio LTC RX
    await page.getByTestId('clock-mode-chase').click();
    await page.getByTestId('sc-ltc-source').selectOption('external-input');
    await page.getByTestId('sc-ltc-rate').selectOption('30');
    await page.getByTestId('sc-ltc-channel').fill('0');
    await page.getByTestId('sc-ltc-channel').blur();
    await page.getByTestId('sc-ltc-rx-toggle').click();
    await expect(page.getByTestId('sc-ltc-rx-toggle')).toBeChecked(POLL);

    // Expect real browser AudioWorklet to load, decode LTC, lock Chase TC, and update readout into 00:05:1x:xx
    await expect(page.getByTestId('sc-ltc-status')).toContainText('Armed', POLL);
    await expect(page.getByTestId('sc-tc-readout')).toContainText('00:05:1', POLL);
    await expect(page.getByTestId('show-control-drawer')).toContainText('State: LOCKED', POLL);

    // Disarm cleanly and tear down test generator AudioContext
    await page.getByTestId('sc-ltc-rx-toggle').click();
    await expect(page.getByTestId('sc-ltc-rx-toggle')).not.toBeChecked(POLL);
    await expect(page.getByTestId('sc-ltc-status')).toContainText('Off', POLL);
    await page.evaluate(async () => {
      try { window.__sfLtcTest?.src?.stop(); } catch { /* ignore */ }
      await window.__sfLtcTest?.genCtx?.close();
    });

    expect(errors).toEqual([]);
  });
});
