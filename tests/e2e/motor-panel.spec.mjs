import { expect, test } from '@playwright/test';

const motors = page => page.getByRole('group', { name: 'Kinetic chain motors' });
const button = (parent, name) => parent.getByRole('button', { name, exact: true });
const speed = page => motors(page).getByRole('slider', { name: 'Pattern speed' });
const heights = page => page.evaluate(() => window.stageforgeProbe.motorizedPodHeights());
const modes = ['High Roof', 'Low Intimate', 'THE DROP', 'Manual Hoists', 'V-Chevron', 'Kinetic Wave', 'Breathe'];

async function loadRig(page, name) {
  await button(page, 'Rig builder').click();
  const rig = page.getByRole('complementary', { name: 'Rig Builder' });
  await rig.getByRole('button', { name }).click();
  await button(rig, 'Close Rig Builder').click();
}

async function expectPanelFits(page, width, height = 720) {
  await page.setViewportSize({ width, height });
  await expect.poll(() => motors(page).evaluate(panel => {
    const desk = panel.closest('.desk-body');
    return panel.scrollWidth <= panel.clientWidth && panel.scrollHeight <= panel.clientHeight
      && desk.scrollWidth <= desk.clientWidth && desk.scrollHeight <= desk.clientHeight
      && panel.getBoundingClientRect().right <= innerWidth;
  })).toBe(true);
}

test('club motors explain how to enable a truss and disable inactive controls', async ({ page }) => {
  await page.goto('/?probe');
  await loadRig(page, /Club Stage \(300 Cap\)/);
  await button(page, 'Motors & FX').click();

  for (const mode of modes) await expect(button(motors(page), mode)).toBeDisabled();
  await expect(speed(page)).toBeDisabled();
  await expect(motors(page).getByText('This stage has no motorized trusses.', { exact: false })).toContainText('click STATIC');
  for (const width of [1024, 1280]) await expectPanelFits(page, width);

  await button(page, 'Rig builder').click();
  const rig = page.getByRole('complementary', { name: 'Rig Builder' });
  await button(rig, 'STATIC').first().click();
  await button(rig, 'Close Rig Builder').click();
  await expect(button(motors(page), 'High Roof')).toBeEnabled();
  await expect(motors(page).getByText('This stage has no motorized trusses.', { exact: false })).toHaveCount(0);
});

test('Arena Rock trusses move on Drop and High Roof and use speed only in patterns', async ({ page }) => {
  await page.goto('/?probe');
  await loadRig(page, /Arena World Tour Rig/);
  await page.getByRole('button', { name: /^Cue \d+, Arena Rock,/ }).click();
  await button(page, 'Motors & FX').click();

  await expect.poll(async () => (await heights(page))['pod-front']).toBeGreaterThan(13);
  const initial = await heights(page);
  await button(motors(page), 'THE DROP').click();
  await expect(speed(page)).toBeDisabled();
  await expect.poll(async () => {
    const dropped = await heights(page);
    return Object.entries(initial).every(([id, y]) => dropped[id] < y - 2);
  }).toBe(true);
  const dropped = await heights(page);
  await button(motors(page), 'High Roof').click();
  await expect(speed(page)).toBeDisabled();
  await expect.poll(async () => {
    const raised = await heights(page);
    return Object.entries(dropped).every(([id, y]) => raised[id] > y + 2);
  }).toBe(true);

  for (const mode of ['Low Intimate', 'Manual Hoists']) {
    await button(motors(page), mode).click();
    await expect(speed(page)).toBeDisabled();
    await expect(speed(page)).toHaveAttribute('title', /only applies/);
  }
  for (const width of [1024, 1280]) {
    await expectPanelFits(page, width, 800);
    await expectPanelFits(page, width);
  }

  for (const mode of ['V-Chevron', 'Kinetic Wave', 'Breathe']) {
    await button(motors(page), mode).click();
    await expect(speed(page)).toBeEnabled();
  }
});

test('Theatre FOH Bridge gains usable height travel when its motor is enabled', async ({ page }) => {
  await page.goto('/?probe');
  await loadRig(page, /Small Proscenium Theatre/);
  await button(page, 'Motors & FX').click();
  for (const width of [1024, 1280]) await expectPanelFits(page, width);
  await button(page, 'Rig builder').click();
  const rig = page.getByRole('complementary', { name: 'Rig Builder' });
  await button(rig, 'STATIC').first().click();
  await button(rig, 'Close Rig Builder').click();

  await button(motors(page), 'High Roof').click();
  await expect.poll(async () => (await heights(page))['th-foh']).toBeGreaterThan(8.4);
  await button(motors(page), 'Low Intimate').click();
  await expect.poll(async () => (await heights(page))['th-foh']).toBeLessThan(8);
});

test('Rig Drop pauses pattern speed until released', async ({ page }) => {
  await page.goto('/?probe');
  await loadRig(page, /Arena World Tour Rig/);
  await button(page, 'Motors & FX').click();
  await button(motors(page), 'Kinetic Wave').click();
  await expect(speed(page)).toBeEnabled();
  await page.keyboard.down('Shift');
  await page.keyboard.down('KeyD');
  try {
    await expect(speed(page)).toBeDisabled();
    await expect(speed(page)).toHaveAttribute('title', /during Rig Drop/);
  } finally {
    await page.keyboard.up('Shift');
    await page.keyboard.up('KeyD');
  }
  await expect(speed(page)).toBeEnabled();
});

test('replacing the rig layout disables hidden truss controls', async ({ page }) => {
  await page.goto('/?probe');
  await loadRig(page, /Arena World Tour Rig/);
  await button(page, 'Motors & FX').click();
  await expect(button(motors(page), 'Manual Hoists')).toBeEnabled();

  await page.getByRole('button', { name: 'Design stage', exact: true }).first().click();
  const designer = page.getByRole('dialog', { name: 'Stage designer' });
  await designer.getByLabel('Replace rig layout').check();
  await button(designer, 'Apply design').click();

  await expect.poll(() => heights(page)).toEqual({});
  for (const mode of modes) await expect(button(motors(page), mode)).toBeDisabled();
  await expect(speed(page)).toBeDisabled();
  await expect(motors(page).getByText('Turn off Replace rig layout in Stage Designer.')).toBeVisible();
});

test('a rig with no trusses tells the operator to add one', async ({ page }) => {
  await page.goto('/?probe');
  await loadRig(page, /Club Stage \(300 Cap\)/);
  await button(page, 'Rig builder').click();
  const rig = page.getByRole('complementary', { name: 'Rig Builder' });
  // The truss cards expose their motor toggle alongside the remove button.
  const trusses = rig.getByRole('button', { name: 'STATIC', exact: true });
  const count = await trusses.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    await trusses.first().locator('..').getByRole('button', { name: /^Remove / }).click();
  }
  await button(rig, 'Close Rig Builder').click();
  await button(page, 'Motors & FX').click();
  await expect(motors(page).getByText('Add a truss in Rig Builder.')).toBeVisible();
});
