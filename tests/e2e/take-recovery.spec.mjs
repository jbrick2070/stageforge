import { expect, test } from '@playwright/test';

test('Cancel recording, undoable overwrite toast, Trim take, Shows picker Recorded take, and reload recovery work end-to-end @wave-c2', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?probe&no-sw');

  // Open Show cues tab on BottomConsole
  await page.getByRole('button', { name: 'Show cues', exact: true }).click();

  // 1. Record Take #1 (~700 ms)
  await page.getByRole('button', { name: 'Record take', exact: true }).click();
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Replay take', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Trim take', exact: true })).toBeVisible();

  // 2. Start recording a new take (no blocking window.confirm!) for >1.1s so a draft checkpoint writes,
  //    then Cancel recording -> restores Take #1 untouched and discards the draft from recovery!
  let dialogSeen = false;
  page.on('dialog', (dialog) => {
    if (dialog.type() === 'beforeunload') {
      void dialog.accept();
      return;
    }
    dialogSeen = true;
    void dialog.dismiss();
  });
  await page.getByRole('button', { name: 'Record new take', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Cancel recording', exact: true })).toBeVisible();
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Cancel recording', exact: true }).click();
  expect(dialogSeen).toBe(false);
  await expect(page.getByText('Recording cancelled — previous take restored.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Replay take', exact: true })).toBeEnabled();

  // 3. Replace Take #1 with Take #2 (~3200 ms) -> non-blocking "Take replaced" + Undo action toast.
  await page.getByRole('button', { name: 'Record new take', exact: true }).click();
  await page.waitForTimeout(3200);
  await page.getByRole('button', { name: 'Stop recording', exact: true }).click();
  const status = page.getByRole('status').filter({ hasText: 'Take replaced' });
  await expect(status).toBeVisible();
  await expect(status.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();

  // 4. Trim take to [0.20 s, 3.00 s] -> duration becomes 2.80 s and is 1-click undoable.
  await page.getByRole('button', { name: 'Trim take', exact: true }).click();
  await page.getByLabel('Trim start (s)', { exact: true }).fill('0.2');
  await page.getByLabel('Trim end (s)', { exact: true }).fill('3.0');
  await page.getByRole('button', { name: 'Apply trim', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Take trimmed' })).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Take position' })).toHaveAttribute('max', '2800');

  // 5. Shows picker lists "This show · Recorded take" and plays the take.
  await page.getByTestId('shows-picker-toggle').click();
  const playRecorded = page.getByTestId('shows-play-recorded-take');
  await expect(playRecorded).toBeVisible();
  await playRecorded.click();
  await expect(page.getByRole('button', { name: 'Pause replay', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Stop replay', exact: true }).click();

  // 6. Reload the page -> recovery banner appears (NOT auto-applied) and restores the trimmed 2800 ms take on click!
  await page.reload();
  const banner = page.getByTestId('take-recovery-banner');
  await expect(banner).toBeVisible({ timeout: 15_000 });
  // Not auto-applied before clicking Restore take:
  await page.getByRole('button', { name: 'Show cues', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Replay take', exact: true })).toBeDisabled();

  await banner.getByRole('button', { name: 'Restore take', exact: true }).click();
  await expect(banner).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Replay take', exact: true })).toBeEnabled({ timeout: 10_000 });
  await expect(page.getByRole('slider', { name: 'Take position' })).toHaveAttribute('max', '2800');

  // 7. Draft recovery + post-commit promotion: switch camera, record >1s draft without stopping, reload, restore,
  //    then reload again and verify the promoted draft preserved the restored camera state (not pre-restore defaults).
  await page.getByLabel('Camera view').selectOption('overhead');
  await expect(page.getByLabel('Camera view')).toHaveValue('overhead');
  await page.getByRole('button', { name: 'Record new take', exact: true }).click();
  await page.waitForTimeout(1300);
  await page.reload();
  const draftBanner = page.getByTestId('take-recovery-banner');
  await expect(draftBanner).toBeVisible({ timeout: 15_000 });
  await expect(draftBanner).toContainText('recording draft');
  await expect(page.getByLabel('Camera view')).toHaveValue('foh');
  await draftBanner.getByRole('button', { name: 'Restore take', exact: true }).click();
  await expect(draftBanner).toHaveCount(0);
  await expect(page.getByLabel('Camera view')).toHaveValue('overhead');
  await expect.poll(() => page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('stageforge-take-recovery');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const read = db.transaction('recovery', 'readonly').objectStore('recovery').get('current');
        read.onsuccess = () => resolve(read.result?.isDraft);
        read.onerror = () => reject(read.error);
      });
    } finally {
      db.close();
    }
  }), { timeout: 15_000 }).toBe(false);
  await page.reload();
  const promotedBanner = page.getByTestId('take-recovery-banner');
  await expect(promotedBanner).toBeVisible({ timeout: 15_000 });
  await expect(promotedBanner).not.toContainText('recording draft');
  await promotedBanner.getByRole('button', { name: 'Restore take', exact: true }).click();
  await expect(page.getByLabel('Camera view')).toHaveValue('overhead');
});
