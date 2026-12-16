import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function openGearModal(page) {
  await page.getByRole('button', { name: 'Gear, cost and crew', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Gear & production' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('G3 cable schedule shares one sorted model across Paperwork and Show Files with identical CSV bytes, formula guarding, logical sheet numbering, and A4/Letter print', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.addInitScript(() => {
    window.__printCalls = 0;
    window.print = () => {
      window.__printCalls += 1;
    };
  });

  await page.goto('/?probe=1');
  const dialog = await openGearModal(page);

  // 1) Before authoring cables: commissioning-only Production Book has 7 logical sheets (omits `cables`).
  await dialog.getByRole('tab', { name: /Paperwork/ }).click();
  const pwPanel = dialog.getByRole('tabpanel', { name: /Paperwork/ });
  await pwPanel.getByRole('button', { name: 'Print full book' }).click();
  await page.emulateMedia({ media: 'print' });
  const preCableBook = await page.evaluate(() => {
    const sections = Array.from(document.querySelectorAll('.print-sheet .print-section'));
    return sections.map((s) => ({
      id: s.getAttribute('data-paperwork-section'),
      sheet: s.getAttribute('data-logical-sheet'),
    }));
  });
  expect(preCableBook).toEqual([
    { id: 'plot', sheet: 'Sheet 1 of 7' },
    { id: 'patch', sheet: 'Sheet 2 of 7' },
    { id: 'instrument', sheet: 'Sheet 3 of 7' },
    { id: 'hookup', sheet: 'Sheet 4 of 7' },
    { id: 'power', sheet: 'Sheet 5 of 7' },
    { id: 'cues', sheet: 'Sheet 6 of 7' },
    { id: 'commissioning', sheet: 'Sheet 7 of 7' },
  ]);
  await page.emulateMedia({ media: 'screen' });

  // Single-sheet Cable schedule print still works cleanly even when empty (`Sheet 1 of 1`).
  await pwPanel.getByRole('radio', { name: /Cable schedule/ }).click({ force: true });
  await expect(pwPanel.getByTestId('cable-schedule-sheet')).toBeVisible();
  await expect(pwPanel.getByTestId('cable-schedule-sheet')).toHaveAttribute(
    'data-cable-schedule-sentinel',
    'stageforge.cableSchedule.v1',
  );
  await pwPanel.getByRole('button', { name: 'Print sheet' }).click();
  await page.emulateMedia({ media: 'print' });
  const emptySingleSheet = await page.evaluate(() => {
    const sec = document.querySelector('.print-sheet [data-paperwork-section="cables"]');
    return {
      sectionCount: document.querySelectorAll('.print-sheet .print-section').length,
      logicalSheet: sec?.getAttribute('data-logical-sheet'),
      text: sec?.textContent ?? '',
    };
  });
  expect(emptySingleSheet.sectionCount).toBe(1);
  expect(emptySingleSheet.logicalSheet).toBe('Sheet 1 of 1');
  expect(emptySingleSheet.text).toContain('No cable runs authored in this show.');
  await page.emulateMedia({ media: 'screen' });

  // 2) Author devices and runs with formula-like labels, quotes/commas, and a long name in Cable book.
  await dialog.getByRole('tab', { name: /Cable book/ }).click();
  const cbPanel = dialog.getByRole('tabpanel', { name: /Cable book/ });
  await cbPanel.getByRole('button', { name: /Infrastructure & adapters/ }).click();

  const longDeviceName = 'Upstage Automated Distribution Rack ' + 'Alpha'.repeat(8);
  for (const [preset, name] of [
    ['power_distro', '=Distro, "Main"'],
    ['lighting_console', longDeviceName],
    ['network_switch', '+Switch FOH'],
  ]) {
    await cbPanel.getByLabel('Device preset').selectOption(preset);
    await cbPanel.getByLabel('New device name').fill(name);
    await cbPanel.getByRole('button', { name: 'Add device' }).click();
  }

  const deviceCards = cbPanel.locator('[data-cable-device-id]');
  await expect(deviceCards).toHaveCount(3);
  const distroId = await deviceCards.nth(0).getAttribute('data-cable-device-id');
  const consoleId = await deviceCards.nth(1).getAttribute('data-cable-device-id');
  const switchId = await deviceCards.nth(2).getAttribute('data-cable-device-id');

  // Add a Network run first, then a Power run second -> canonical schedule MUST sort Power BEFORE Network!
  await cbPanel.getByRole('button', { name: /Cable runs/ }).click();
  await cbPanel.getByLabel('New run label').fill('@NET_TRUNK, "FOH"');
  await cbPanel.getByLabel('From target').selectOption(`device:${consoleId}`);
  await cbPanel.getByLabel('From port').selectOption('eth-1');
  await cbPanel.getByLabel('To target').selectOption(`device:${switchId}`);
  await cbPanel.getByLabel('To port').selectOption('eth-1');
  await cbPanel.getByLabel('New run signal').selectOption('sacn_artnet');
  await cbPanel.getByRole('button', { name: 'Add cable run' }).click();

  await cbPanel.getByLabel('New run label').fill('=SUM(A1:A2)');
  await cbPanel.getByLabel('From target').selectOption(`device:${distroId}`);
  await cbPanel.getByLabel('From port').selectOption('out-1');
  await cbPanel.getByLabel('To target').selectOption(`device:${consoleId}`);
  await cbPanel.getByLabel('To port').selectOption('power-in');
  await cbPanel.getByLabel('New run signal').selectOption('power_ac_1p');
  await cbPanel.getByRole('button', { name: 'Add cable run' }).click();

  // 3) Return to Paperwork -> Cable schedule and verify canonical sorting (Power row #1, Network row #2).
  await dialog.getByRole('tab', { name: /Paperwork/ }).click();
  await pwPanel.getByRole('radio', { name: /Cable schedule/ }).click({ force: true });
  const schedRows = pwPanel.locator('[data-cable-schedule-row]');
  await expect(schedRows).toHaveCount(2);
  await expect(schedRows.nth(0)).toContainText('=SUM(A1:A2)');
  await expect(schedRows.nth(0)).toContainText('AC Power 1φ');
  await expect(schedRows.nth(1)).toContainText('@NET_TRUNK, "FOH"');
  await expect(schedRows.nth(1)).toContainText('sACN / Art-Net');

  // Export CSV from Paperwork.
  const pwDlPromise = page.waitForEvent('download');
  await pwPanel.getByRole('button', { name: 'Export CSV' }).click();
  const pwDl = await pwDlPromise;
  expect(pwDl.suggestedFilename()).toMatch(/\.cable-schedule\.csv$/);
  const pwCsvPath = await pwDl.path();
  const pwCsvBytes = await readFile(pwCsvPath, 'utf8');
  expect(pwCsvBytes.startsWith('\uFEFF')).toBe(true);
  expect(pwCsvBytes).toContain('Row #,Cable #,Label,Diagram Group,Signal');
  expect(pwCsvBytes).toContain("\"'=SUM(A1:A2)\"");
  expect(pwCsvBytes).toContain("\"'@NET_TRUNK, \"\"FOH\"\"\"");
  expect(pwCsvBytes).toContain("\"'=Distro, \"\"Main\"\"\"");
  expect(pwCsvBytes).toContain(longDeviceName);

  // 4) Switch to Cable diagrams sub-sheet -> verify Power & Network diagrams, text/table toggle, and SVG export!
  await pwPanel.getByRole('radio', { name: /Cable diagrams/ }).click({ force: true });
  await expect(pwPanel.getByTestId('cable-diagrams-sheet')).toBeVisible();
  await expect(pwPanel.getByTestId('cable-diagrams-sheet')).toHaveAttribute(
    'data-cable-diagrams-sentinel',
    'stageforge.cableDiagrams.v1',
  );
  await expect(pwPanel.locator('svg[data-cable-diagram-domain="power"]')).toBeVisible();
  await expect(pwPanel.locator('svg[data-cable-diagram-domain="network"]')).toBeVisible();

  const pwSvgPromise = page.waitForEvent('download');
  await pwPanel.getByRole('button', { name: 'Export SVG' }).click();
  const pwSvgDl = await pwSvgPromise;
  expect(pwSvgDl.suggestedFilename()).toMatch(/\.cable-diagrams\.svg$/);
  const pwSvgBody = await readFile(await pwSvgDl.path(), 'utf8');
  expect(pwSvgBody).toContain('stageforge.cableDiagrams.v1');
  expect(pwSvgBody).toContain('data-cable-diagram-domain="power"');
  expect(pwSvgBody).toContain('data-cable-diagram-domain="network"');

  // Toggle text/table fallback view cleanly in UI.
  await pwPanel.getByLabel('Text/table fallback view').check();
  await expect(pwPanel.locator('[data-dense-fallback="true"]')).toHaveCount(2);
  await pwPanel.getByLabel('Text/table fallback view').uncheck();

  // 5) Verify combined Production Book prints 9 logical sheets (`Sheet 1 of 9`..`Sheet 9 of 9`) in BOTH A4 and Letter!
  for (const paper of ['a4', 'letter']) {
    const plotDetails = pwPanel.getByTestId('plot-settings');
    if (!(await plotDetails.evaluate((el) => el.open))) {
      await plotDetails.locator('summary').click();
    }
    await pwPanel.getByLabel('Plot paper size').selectOption(paper);
    await pwPanel.getByRole('button', { name: 'Print full book' }).click();
    await page.emulateMedia({ media: 'print' });

    const bookInfo = await page.evaluate(() => {
      const sections = Array.from(document.querySelectorAll('.print-sheet .print-section'));
      const cablesSec = document.querySelector('.print-sheet [data-paperwork-section="cables"]');
      const diagSec = document.querySelector('.print-sheet [data-paperwork-section="cableDiagrams"]');
      const commSec = document.querySelector('.print-sheet [data-paperwork-section="commissioning"]');
      const plotSheet = document.querySelector('[data-testid="plot-title-sheet"]')?.textContent?.trim();
      return {
        sectionIds: sections.map((s) => s.getAttribute('data-paperwork-section')),
        logicalSheets: sections.map((s) => s.getAttribute('data-logical-sheet')),
        plotSheet,
        cablesPaper: cablesSec?.getAttribute('data-paper'),
        cablesHeader: cablesSec?.querySelector('.print-meta')?.textContent ?? '',
        diagHeader: diagSec?.querySelector('.print-meta')?.textContent ?? '',
        diagDomains: Array.from(diagSec?.querySelectorAll('[data-cable-diagram-domain]') ?? []).map((el) =>
          el.getAttribute('data-cable-diagram-domain'),
        ),
        commHeader: commSec?.querySelector('.print-meta')?.textContent ?? '',
        wrapCells: cablesSec?.querySelectorAll('td.print-wrap').length ?? 0,
      };
    });

    expect(bookInfo.sectionIds).toEqual([
      'plot', 'patch', 'instrument', 'hookup', 'power', 'cues', 'cables', 'cableDiagrams', 'commissioning',
    ]);
    expect(bookInfo.logicalSheets).toEqual([
      'Sheet 1 of 9', 'Sheet 2 of 9', 'Sheet 3 of 9', 'Sheet 4 of 9',
      'Sheet 5 of 9', 'Sheet 6 of 9', 'Sheet 7 of 9', 'Sheet 8 of 9', 'Sheet 9 of 9',
    ]);
    expect(bookInfo.plotSheet).toBe('Sheet 1 of 9');
    expect(bookInfo.cablesPaper).toBe(paper);
    expect(bookInfo.cablesHeader).toContain('Sheet 7 of 9');
    expect(bookInfo.cablesHeader).toContain(`Paper: ${paper.toUpperCase()}`);
    expect(bookInfo.diagHeader).toContain('Sheet 8 of 9');
    expect(bookInfo.diagDomains).toEqual(['power', 'network']);
    expect(bookInfo.commHeader).toContain('Sheet 9 of 9');
    expect(bookInfo.wrapCells).toBeGreaterThan(0);
    await page.emulateMedia({ media: 'screen' });
  }

  // 6) Export CSV & SVG from Show files -> Exchange formats and assert BYTE-FOR-BYTE CSV parity!
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const filesDialog = page.getByRole('dialog', { name: 'Show files' });
  await expect(filesDialog).toBeVisible();
  const sfDlPromise = page.waitForEvent('download');
  await filesDialog.getByRole('button', { name: /Cable schedule/ }).click();
  const sfDl = await sfDlPromise;
  expect(sfDl.suggestedFilename()).toMatch(/\.cable-schedule\.csv$/);
  const sfCsvBytes = await readFile(await sfDl.path(), 'utf8');
  expect(sfCsvBytes).toBe(pwCsvBytes);

  const sfSvgPromise = page.waitForEvent('download');
  await filesDialog.getByRole('button', { name: /Cable diagrams/ }).click();
  const sfSvgDl = await sfSvgPromise;
  expect(sfSvgDl.suggestedFilename()).toMatch(/\.cable-diagrams\.svg$/);
  const sfSvgBody = await readFile(await sfSvgDl.path(), 'utf8');
  expect(sfSvgBody).toContain('stageforge.cableDiagrams.v1');
  expect(sfSvgBody).toContain('data-cable-diagram-domain="power"');
  // Paperwork switched titleBlock.paper to 'letter' in step 5; Show Files reads the exact same local titleBlock!
  expect(sfSvgBody).toContain('data-paper="letter"');
  expect(sfSvgBody).toContain('Paper: LETTER');
  expect(sfSvgBody).toContain('Sheet 8 of 9');

  // Re-export from Paperwork with Letter active and confirm BYTE-FOR-BYTE SVG parity with Show Files!
  await page.keyboard.press('Escape');
  await expect(filesDialog).toBeHidden();
  const dialog2 = await openGearModal(page);
  await dialog2.getByRole('tab', { name: /Paperwork/ }).click();
  const pwPanel2 = dialog2.getByRole('tabpanel', { name: /Paperwork/ });
  await pwPanel2.getByRole('radio', { name: /Cable diagrams/ }).click({ force: true });
  const pwLetterSvgPromise = page.waitForEvent('download');
  await pwPanel2.getByRole('button', { name: 'Export SVG' }).click();
  const pwLetterSvgBody = await readFile(await (await pwLetterSvgPromise).path(), 'utf8');
  expect(pwLetterSvgBody).toBe(sfSvgBody);

  expect(errors).toEqual([]);
});
