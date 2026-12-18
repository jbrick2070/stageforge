import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const POLL = { timeout: 25_000 };

async function waitStudioReady(page) {
  await expect
    .poll(() => page.evaluate(() => Boolean(window.stageforgeProbe?.runOfflineExportForTest)), POLL)
    .toBe(true);
}

test('9:16 vertical phone clip exports 1080x1920 at 24 fps with widened portrait FOV and restores Studio camera pose and framing', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw');
  await waitStudioReady(page);

  await page.getByRole('button', { name: 'Play demo', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.stageforgeProbe.renderedPlaybackTime()), POLL)
    .toBeGreaterThan(0.1);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play track', exact: true })).toBeVisible(POLL);
  await page.getByRole('button', { name: /Festival Drop/i }).first().click();
  await page.evaluate(async () => {
    window.stageforgeProbe.setCameraPose([0, 6, 22], [0, 4, 0]);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });

  const before = await page.evaluate(() => ({
    pose: window.stageforgeProbe.cameraPose(),
    fov: window.stageforgeProbe.getOfflineSessionHost().camera.fov,
  }));
  await page.screenshot({ path: test.info().outputPath('studio-before-vertical.png') });

  await page.evaluate(() => {
    const writes = [];
    let closed = false;
    let aborted = false;
    let pickedName = 'vertical.mp4';
    window.__verticalStream = {
      writes,
      get closed() {
        return closed;
      },
      get aborted() {
        return aborted;
      },
      get pickedName() {
        return pickedName;
      },
    };
    window.showSaveFilePicker = async (opts) => {
      pickedName = opts?.suggestedName || 'vertical.mp4';
      return {
        name: pickedName,
        createWritable: async () => {
          let cursor = 0;
          return {
            write: async (cmd) => {
              let bytes;
              let pos = cursor;
              if (cmd instanceof Uint8Array) {
                bytes = cmd;
              } else if (cmd instanceof ArrayBuffer) {
                bytes = new Uint8Array(cmd);
              } else {
                if (typeof cmd?.position === 'number') pos = cmd.position;
                const data = cmd?.data;
                bytes =
                  data instanceof Uint8Array
                    ? data
                    : data instanceof ArrayBuffer
                      ? new Uint8Array(data)
                      : new Uint8Array(data || 0);
              }
              writes.push({ position: pos, bytes: Array.from(bytes) });
              cursor = pos + bytes.byteLength;
            },
            seek: async (pos) => {
              if (typeof pos === 'number') cursor = pos;
            },
            close: async () => {
              closed = true;
            },
            abort: async () => {
              aborted = true;
            },
          };
        },
      };
    };
  });

  await page.getByTestId('topbar-capture-toggle').click();
  await expect(page.getByTestId('capture-export-modal')).toBeVisible(POLL);
  await page.getByTestId('capture-tab-offline').click();
  await expect(page.getByTestId('offline-export-panel')).toBeVisible(POLL);
  await expect
    .poll(() => page.getByTestId('offline-codec-capability').textContent(), POLL)
    .toMatch(/MP4|WebM/i);

  await page.getByTestId('offline-res-vertical').click();
  await page.getByTestId('offline-fps-24').click();
  await page.getByTestId('offline-duration-input').fill('1');
  await expect(page.getByTestId('offline-export-start')).toBeEnabled(POLL);
  await page.getByTestId('offline-export-start').click();
  await expect(page.getByTestId('offline-export-result')).toContainText(/1080×1920 · 24 frames/i, {
    timeout: 60_000,
  });

  const streamData = await page.evaluate(() => ({
    closed: window.__verticalStream.closed,
    aborted: window.__verticalStream.aborted,
    pickedName: window.__verticalStream.pickedName,
    writes: window.__verticalStream.writes,
  }));
  expect(streamData.closed).toBe(true);
  expect(streamData.aborted).toBe(false);
  expect(streamData.writes.length).toBeGreaterThan(0);

  let totalLen = 0;
  for (const w of streamData.writes) {
    totalLen = Math.max(totalLen, w.position + w.bytes.length);
  }
  expect(totalLen).toBeGreaterThan(2_000);
  const outBuf = Buffer.alloc(totalLen);
  for (const w of streamData.writes) {
    Buffer.from(w.bytes).copy(outBuf, w.position);
  }
  const ext = streamData.pickedName.toLowerCase().endsWith('.webm') ? 'webm' : 'mp4';
  await writeFile(test.info().outputPath(`vertical.${ext}`), outBuf);

  await page.getByTestId('capture-close').click();
  await expect(page.getByTestId('capture-export-modal')).toHaveCount(0);

  const after = await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return {
      pose: window.stageforgeProbe.cameraPose(),
      fov: window.stageforgeProbe.getOfflineSessionHost().camera.fov,
    };
  });
  expect(after.fov).toBe(before.fov);
  for (let i = 0; i < 3; i++) {
    expect(after.pose.position[i]).toBeCloseTo(before.pose.position[i], 6);
    expect(after.pose.target[i]).toBeCloseTo(before.pose.target[i], 6);
  }
  await page.screenshot({ path: test.info().outputPath('studio-after-vertical.png') });
});
