import { expect, test } from '@playwright/test';

const sizes = [
  { width: 375, height: 667 },
  { width: 402, height: 874 },
  { width: 430, height: 932 },
  { width: 874, height: 402 },
];

const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function controlFindings(scope) {
  return scope.evaluate(root => {
    const controls = 'button, a[href], select, input:not([type="file"], [type="hidden"]), summary, [role="tab"], [role="slider"]';
    const large = '.stage-transport button:not(.audio-popover button), .pitch-viewer-dock .desk-tabs button, .transport-tools > .camera-select > select, .cinema-tools button, .desk-tab, .desk-measure, .desk-collapse, .cue-transport button, .rig-builder-header button, .apc-toggle, .controller-guide summary';
    const findings = [];
    for (const control of root.querySelectorAll(controls)) {
      if (!control.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      const target = control.matches('input[type="radio"], input[type="checkbox"]')
        ? control.labels[0] ?? control : control;
      const rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const name = (control.getAttribute('aria-label') || control.getAttribute('title') ||
        control.textContent || control.tagName).trim().replace(/\s+/g, ' ');
      let left = 0;
      let top = 0;
      let right = innerWidth;
      let bottom = innerHeight;
      let scrollsSideways = false;
      for (let parent = target.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        const box = parent.getBoundingClientRect();
        if (style.overflowY !== 'visible') {
          top = Math.max(top, box.top + parent.clientTop);
          bottom = Math.min(bottom, box.top + parent.clientTop + parent.clientHeight);
        }
        if (style.overflowX !== 'visible') {
          left = Math.max(left, box.left + parent.clientLeft);
          right = Math.min(right, box.left + parent.clientLeft + parent.clientWidth);
          scrollsSideways ||= ['auto', 'scroll'].includes(style.overflowX) && parent.scrollWidth > parent.clientWidth;
        }
      }
      const minimum = control.matches(large) ? 44 : 36;
      if (rect.height < minimum - 0.5) findings.push(`${name}: ${Math.round(rect.height)}px tall, expected ${minimum}px`);
      if (y < top || y >= bottom) continue;
      if (!scrollsSideways && (rect.left < left - 1 || rect.right > right + 1)) {
        findings.push(`${name}: clipped horizontally (${Math.round(rect.left)} to ${Math.round(rect.right)})`);
      }
      if (x < left || x >= right) continue;
      const hit = document.elementFromPoint(x, y);
      if (!target.contains(hit)) findings.push(`${name}: centre covered by ${hit?.tagName} ${hit?.className}`);
    }
    return findings;
  });
}

async function auditControls(scope, view) {
  expect.soft(await controlFindings(scope), view).toEqual([]);
}

async function auditContrast(controls) {
  const findings = await controls.evaluateAll(buttons => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgb = color => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data, n => n / 255);
    };
    const blend = (front, back) => front.slice(0, 3).map((n, i) => n * front[3] + back[i] * (1 - front[3]));
    const luminance = ([r, g, b]) => [r, g, b].reduce((total, n, i) =>
      total + (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i], 0);
    return buttons.flatMap(control => {
      const layers = [];
      for (let node = control; node; node = node.parentElement) {
        const color = rgb(getComputedStyle(node).backgroundColor);
        layers.push(color);
        if (color[3] === 1) break;
      }
      const bg = layers.reduceRight((back, front) => blend(front, back), [0, 0, 0]);
      const [light, dark] = [luminance(bg), luminance(blend(rgb(getComputedStyle(control).color), bg))].sort((a, b) => b - a);
      const ratio = (light + 0.05) / (dark + 0.05);
      return ratio < 4.5 ? [`${control.textContent.trim()}: ${ratio.toFixed(2)}:1`] : [];
    });
  });
  expect.soft(findings, 'Controls below 4.5:1 contrast').toEqual([]);
}

async function screenshot(page, info, name) {
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await info.attach(name, { path, contentType: 'image/png' });
}

for (const viewport of sizes) {
  test.describe(`${viewport.width}×${viewport.height} touch layout`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });

    test('the dock, performance desk and Rig Builder fit and remain operable', async ({ page }, info) => {
      const portrait = viewport.height > viewport.width;
      const capture = viewport.width === 402;
      await page.goto('/?probe');
      const workstation = page.locator('.stage-workstation');
      await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.rig)).toBe('function');
      await expect(button(page, 'Play demo')).toBeVisible();
      await auditControls(workstation, 'Opening view');
      await page.getByTitle('Show desk (H)', { exact: true }).tap();
      await expect(page.getByRole('status', { name: 'Controller connection' })).toBeHidden();
      const dock = page.getByRole('region', { name: 'Lighting desk' });
      await auditControls(workstation, 'Desk shown');
      await expect(page.getByTestId('topbar-preflight-badge').locator('.preflight-status-dot')).toBeVisible();
      for (const name of ['Rig builder', 'DMX monitor', 'Gear, cost and crew', 'Show control']) {
        await expect(button(page, name).locator('svg')).toBeVisible();
      }
      if (capture || !portrait) await screenshot(page, info, 'desk');

      const row = dock.locator('.desk-tabs-scroll');
      await expect(row.getByRole('button')).toHaveText(['Cues', 'Lights', 'Lasers', 'Motors', 'Measure']);
      const collapse = dock.getByRole('button', { name: /^(Expand|Minimize) console$/ });
      const collapseBounds = await collapse.boundingBox();
      expect(collapseBounds.width).toBeGreaterThanOrEqual(44);
      expect(collapseBounds.height).toBeGreaterThanOrEqual(44);

      for (const tab of ['Show cues', 'Lighting', 'Lasers', 'Motors & FX']) {
        const active = button(row, tab);
        await active.tap();
        await expect(active).toHaveAttribute('aria-pressed', 'true');
        const fit = await row.evaluate(node => [...node.querySelectorAll('button')].every(control => {
          const rect = control.getBoundingClientRect();
          const rail = node.getBoundingClientRect();
          return rect.left >= rail.left - 1 && rect.right <= rail.right + 1;
        }));
        expect(fit, `All five dock items fit with ${tab} selected`).toBe(true);
        await auditControls(workstation, tab);

        if (tab === 'Show cues') {
          const transport = dock.locator('.cue-transport');
          const go = await button(transport, 'GO').boundingBox();
          for (const name of ['Back', 'More']) {
            const bounds = await button(transport, name).boundingBox();
            expect(bounds.y).toBeCloseTo(go.y, 0);
            expect(go.width).toBeGreaterThan(bounds.width);
          }
          expect(go.height).toBeGreaterThanOrEqual(44);
          await button(transport, 'More').tap();
          const options = dock.getByRole('group', { name: 'Cue and take actions' });
          await expect(button(options, 'Replay take')).toBeDisabled();
          await expect(button(options, 'Record take')).toBeEnabled();
          await expect(button(options, 'Reset to cue 1')).toBeEnabled();
          await button(options, 'Edit cue list').tap();
          const editor = page.getByRole('dialog', { name: 'Edit cue list' });
          await expect(editor).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(editor).toBeHidden();
          await button(transport, 'More').tap();
          await button(options, 'Store cue').tap();
          await expect(options).toBeHidden();
          const firstCue = dock.getByRole('button', { name: /^Cue 1,/ });
          await firstCue.tap();
          await expect(firstCue).toHaveAttribute('aria-pressed', 'true');
          await button(transport, 'GO').tap();
          await expect(firstCue).toContainText('USER');
          if (capture) {
            const more = button(transport, 'More');
            await more.tap();
            await button(options, 'Record take').tap();
            await button(transport, 'GO').tap();
            await more.tap();
            await button(options, 'Stop recording').tap();
            await more.tap();
            await expect(button(options, 'Replay take')).toBeEnabled();
            await button(options, 'Reset to cue 1').tap();
            await expect(dock.getByRole('button', { name: /^Cue 1,/ })).toHaveAttribute('aria-pressed', 'true');
            await dock.getByRole('slider', { name: 'Take position' }).fill('0');
            await expect.poll(() => page.evaluate(() => window.stageforgeProbe.takeState().timeMs)).toBe(0);
            await more.tap();
            await button(options, 'Replay take').tap();
            await expect.poll(() => page.evaluate(() => {
              const take = window.stageforgeProbe.takeState();
              return take.mode === 'playing' || take.timeMs > 0;
            })).toBe(true);
          }
        }
      }

      await auditContrast(dock.locator('.motor-pattern'));
      if (capture) await screenshot(page, info, 'motors');
      const apc = page.locator('.apc-performance');
      await button(apc, 'Show desk').tap();
      await expect(dock).toBeHidden();
      const desk = apc.locator('.apc-desk');
      const closeDesk = button(desk, 'Hide desk');
      await expect(closeDesk).toBeInViewport();
      await expect(async () => {
        const canvas = await page.locator('.stage-viewport canvas').boundingBox();
        const deskBounds = await desk.boundingBox();
        if (portrait) {
          expect(canvas.height).toBeGreaterThanOrEqual(viewport.height * 0.35 - 1);
          expect(canvas.y + canvas.height).toBeLessThanOrEqual(deskBounds.y + 1);
        } else {
          expect(canvas.x + canvas.width).toBeLessThanOrEqual(deskBounds.x + 1);
        }
      }).toPass();
      await auditControls(workstation, 'APC40 desk');
      if (portrait) {
        await page.getByLabel('Game controller guide').tap();
        const card = page.locator('.controller-card');
        await expect(card).toBeInViewport({ ratio: 1 });
        const bounds = await card.boundingBox();
        const header = await page.locator('.stage-transport').boundingBox();
        expect(bounds.y).toBeGreaterThanOrEqual(header.y + header.height);
        expect(bounds.y + bounds.height).toBeLessThanOrEqual((await desk.boundingBox()).y);
        await expect(card.locator('strong')).toBeInViewport({ ratio: 1 });
        await page.keyboard.press('Escape');
      }
      if (capture) await screenshot(page, info, 'apc40');

      const blackout = button(desk, 'Blackout');
      await blackout.scrollIntoViewIfNeeded();
      await expect(blackout).toBeInViewport({ ratio: 1 });
      await expect(closeDesk).toBeInViewport({ ratio: 1 });
      await auditControls(workstation, 'APC40 Blackout');
      await blackout.tap();
      await expect(blackout).toHaveAttribute('aria-pressed', 'true');
      await blackout.tap();
      const midi = desk.getByText('MIDI controller connection', { exact: true });
      await midi.scrollIntoViewIfNeeded();
      await expect(midi).toBeInViewport({ ratio: 1 });
      await auditControls(workstation, 'APC40 final section');
      await closeDesk.tap();
      await expect(button(dock, 'Motors & FX')).toHaveAttribute('aria-pressed', 'true');

      await button(page, 'Rig builder').tap();
      const sheet = page.getByRole('dialog', { name: 'Rig Builder' });
      const closeSheet = button(sheet, 'Close Rig Builder');
      await expect(closeSheet).toBeInViewport({ ratio: 1 });
      const sheetBounds = await sheet.boundingBox();
      expect(sheetBounds.x).toBe(0);
      expect(sheetBounds.width).toBe(viewport.width);
      expect(sheetBounds.y + sheetBounds.height).toBe(viewport.height);
      await auditControls(sheet, 'Rig Builder');
      if (capture) await screenshot(page, info, 'rig-builder');
      const venue = sheet.locator('.rig-venues button').last();
      await venue.scrollIntoViewIfNeeded();
      expect(await venue.getAttribute('aria-pressed')).toBe('false');
      await auditContrast(sheet.locator('.rig-venues button'));
      await venue.tap();
      await expect(venue).toHaveAttribute('aria-pressed', 'true');
      await expect(closeSheet).toBeInViewport({ ratio: 1 });
      const body = sheet.locator('.rig-builder-body');
      const scrolledToEnd = await body.evaluate(node => {
        node.scrollTop = node.scrollHeight;
        return node.scrollTop > 0 && node.scrollHeight - node.scrollTop - node.clientHeight <= 1;
      });
      expect(scrolledToEnd).toBe(true);
      await auditControls(sheet, 'Rig Builder at the bottom');
      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();
      await button(page, 'Rig builder').tap();
      await closeSheet.tap();
      await expect(sheet).toBeHidden();
      expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
    });
  });
}


async function expectGaps(groups, axis = 'columnGap') {
  const gaps = await groups.evaluateAll((nodes, property) =>
    nodes.map(node => Number.parseFloat(getComputedStyle(node)[property])), axis);
  expect(gaps.length).toBeGreaterThan(0);
  for (const gap of gaps) expect.soft(gap).toBeGreaterThanOrEqual(6);
}

test.describe('phone header and details regressions', () => {
  test.use({ viewport: sizes[0], isMobile: true, hasTouch: true });

  test('the wrapped header keeps settings reachable and contains a long play label', async ({ page }) => {
    await page.goto('/?probe');
    await page.getByTitle('Show desk (H)', { exact: true }).tap();
    const displayToggle = button(page, 'Display and safety settings');
    await displayToggle.tap();
    const display = page.getByRole('dialog', { name: 'Display and safety settings' });
    await expect(display).toBeInViewport({ ratio: 1 });
    await auditControls(display, 'Display settings');
    const trueColour = display.getByTestId('render-true-colour-checkbox');
    const before = await trueColour.isChecked();
    await trueColour.locator('..').tap();
    expect(await trueColour.isChecked()).toBe(!before);
    await displayToggle.tap();

    const audioToggle = button(page, 'Audio settings');
    await audioToggle.tap();
    const audio = page.getByRole('region', { name: 'Audio settings' });
    await button(audio, 'Play synth demo').tap();
    await button(page, 'Pause').tap();
    const play = button(page, 'Resume demo');
    const heading = page.locator('.transport-brand h1');
    await expect(play).toBeVisible();
    const gap = await play.evaluate(control => {
      const title = control.closest('.stage-transport').querySelector('.transport-brand h1');
      return control.getBoundingClientRect().left - title.getBoundingClientRect().right;
    });
    expect(gap).toBeGreaterThanOrEqual(0);
    await expect(heading).toHaveCSS('overflow', 'hidden');

    await page.getByLabel('Load audio file').setInputFiles('public/demo/track.mp3');
    await expect(button(page, 'Pause')).toBeVisible();
    await audioToggle.tap();
    await expect(audio).toBeInViewport({ ratio: 1 });
    await auditControls(audio, 'Audio settings with a track loaded');
    const beatSync = audio.getByRole('button', { name: /^Beat sync/ });
    await beatSync.scrollIntoViewIfNeeded();
    await expect(beatSync).toBeInViewport({ ratio: 1 });
    await beatSync.tap();
  });

  test('secondary dock and desk controls retain spacing and readable slider values', async ({ page }) => {
    await page.addInitScript(() => {
      const input = Object.assign(new EventTarget(), {
        id: 'test-midi', name: 'Test MIDI Controller', state: 'connected',
        open: async () => {}, close: async () => {},
      });
      navigator.requestMIDIAccess = async () => Object.assign(new EventTarget(), {
        inputs: new Map([[input.id, input]]), outputs: new Map(), sysexEnabled: false,
      });
    });
    await page.goto('/?probe');
    await page.getByTitle('Show desk (H)', { exact: true }).tap();
    await button(page, 'Lighting').tap();
    await expectGaps(page.locator('.head-targets'));
    await button(page, 'Lasers').tap();
    await button(page, 'Load demo').tap();
    const modes = page.getByRole('group', { name: 'ILDA display mode' });
    await expect(modes).toBeVisible();
    await expectGaps(modes);
    await auditContrast(page.locator('.slider-readout'));

    const desk = page.locator('.apc-performance');
    await button(desk, 'Show desk').tap();
    await expectGaps(desk.locator('.apc-faders'), 'rowGap');
    await desk.getByText('Spotlight', { exact: true }).tap();
    const spotlightActions = desk.locator('.spotlight-actions');
    await expect(spotlightActions).toBeVisible();
    await expectGaps(spotlightActions);
    await button(desk, 'Connect now').tap();
    await desk.getByText('MIDI controller connection', { exact: true }).tap();
    await expectGaps(desk.locator('.apc-midi > div, .apc-presets'));
    await button(desk, 'Duplicate preset').tap();
    await button(desk, 'Edit mapping').tap();
    await expectGaps(desk.locator('.apc-mapping'));
    await button(desk, 'Hide desk').tap();
    await button(page, 'Rig builder').tap();
    const rows = page.locator('.rig-fixture-rows');
    await expect(rows.first()).toBeAttached();
    const rowGaps = await rows.evaluateAll(lists => lists.flatMap(list =>
      [...list.children].slice(1).map((row, index) =>
        row.getBoundingClientRect().top - list.children[index].getBoundingClientRect().bottom)));
    expect(rowGaps.length).toBeGreaterThan(0);
    for (const gap of rowGaps) expect.soft(gap).toBeGreaterThanOrEqual(6);
  });

  test('the Rig Builder sheet keeps feedback and stopped-output controls reachable', async ({ page }) => {
    await page.addInitScript(() => {
      const status = { enabled: false, state: 'idle', nodes: [], lastStopReason: 'heartbeat-timeout', stopEventId: 1 };
      window.stageforgeDesktop = {
        onRigCommand: () => () => {},
        onDmxStatus: () => () => {},
        dmxControl: async () => status,
      };
    });
    await page.goto('/?probe');
    await page.getByTitle('Show desk (H)', { exact: true }).tap();
    await button(page, 'Show files').tap();
    const files = page.getByRole('dialog', { name: 'Show files' });
    // Load the crowd fixture directly so this test can check venue feedback in the sheet.
    await files.getByLabel('Open show file').setInputFiles('public/examples/steamboat-willie.stageforge.show.json');
    await expect(files).toBeHidden();
    await button(page, 'Rig builder').tap();
    const sheet = page.getByRole('dialog', { name: 'Rig Builder' });
    const arena = button(sheet, 'arena');
    await expect(arena).toHaveAttribute('aria-pressed', 'true');
    await expect(sheet.getByTestId('live-dmx-stopped-badge')).toBeVisible();
    await sheet.getByTestId('live-dmx-stopped-dismiss').tap();
    const club = button(sheet, 'club');
    await club.tap();
    await expect(sheet.getByRole('status').filter({ hasText: /authored crowd does not fit/i })).toBeVisible();
    await expect(arena).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => window.stageforgeProbe.dmxLive())).toBe(false);
  });

  test('Pitch Viewer shows icons and gives playback and collapse controls full height', async ({ page }) => {
    await page.goto('/?view&probe');
    await button(page, 'Show controls').tap();
    await page.getByLabel('Open show in viewer').setInputFiles('tests/fixtures/native-authoring-v3.stageforge.show.json');
    await expect(page.locator('header h1')).toHaveText('Split Rig rehearsal');
    for (const name of ['Open show…', 'Exit viewer']) await expect(button(page, name).locator('svg')).toBeVisible();
    const dock = page.getByRole('region', { name: 'Pitch viewer controls' });
    const collapse = button(dock, 'Collapse viewer controls');
    for (const name of ['Play playback', 'Previous cue', 'Next cue', 'Collapse viewer controls']) {
      expect((await button(dock, name).boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
    expect((await collapse.boundingBox()).width).toBeGreaterThanOrEqual(44);
    await collapse.tap();
    await expect(button(dock, 'Expand viewer controls')).toBeVisible();
  });
});

for (const { viewport, hasTouch, isMobile } of [
  { viewport: { width: 600, height: 900 }, hasTouch: false, isMobile: false },
  { viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true },
]) {
  test.describe(`${viewport.width}px workstation`, () => {
    test.use({ viewport, hasTouch, isMobile });
    test('starts on the full desk outside the phone layout', async ({ page }) => {
      await page.goto('/?probe');
      await expect(page.locator('.stage-workstation')).toHaveAttribute('data-phone', 'false');
      await expect(page.locator('.stage-transport')).toBeVisible();
      await expect(button(page, 'Show cues')).toHaveText('Show cues');
    });
  });
}


test('the control audit measures targets below the scroll fold', async ({ page }) => {
  await page.setContent(`
    <div style="height: 60px; overflow-y: auto">
      <div style="height: 100px"></div>
      <button style="height: 20px">Below the fold</button>
    </div>
  `);
  await expect(page.getByRole('button', { name: 'Below the fold' })).not.toBeInViewport();
  expect(await controlFindings(page.locator('body'))).toEqual(['Below the fold: 20px tall, expected 36px']);
});
