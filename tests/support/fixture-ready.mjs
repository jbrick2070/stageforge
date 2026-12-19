import { expect } from '@playwright/test';

/**
 * Wait until the engine has installed the rig with this name. Clicking a preset or opening a file
 * returns before the rig is installed, so later panel interactions must wait for this, not a delay.
 */
export async function waitForInstalledRig(page, name, timeout = 15_000) {
  await expect.poll(
    () => page.evaluate(() => window.stageforgeProbe?.rig?.().name ?? null),
    { message: `installed rig "${name}"`, timeout },
  ).toBe(name);
}

/**
 * Open a drawer and wait for the control that proves its content is interactive. A visible
 * shell alone is not ready: its rig-dependent controls render after the installed rig settles.
 */
export async function openReadyPanel(opener, panel, readyControl) {
  await opener.click();
  await expect(panel).toBeVisible();
  await expect(readyControl).toBeEnabled();
}

/** Attach route, rig, ready state and frame counters when the first attempt fails. */
export function recordFirstFailure(test) {
  test.afterEach(async ({ context }, info) => {
    if (info.status === info.expectedStatus || info.status === 'skipped') return;
    const pages = context.pages();
    const snapshots = await Promise.all(pages.map(async (page, index) => {
      if (page.isClosed()) return { index, closed: true };
      return page.evaluate(() => {
        const probe = window.stageforgeProbe;
        const read = (fn) => { try { return fn?.(); } catch (error) { return `error: ${error}`; } };
        const stats = read(() => probe?.renderStats?.());
        return {
          route: location.href,
          readyState: document.readyState,
          probeInstalled: Boolean(probe),
          rigName: read(() => probe?.rig?.().name),
          documentRevision: read(() => probe?.mvrXchangeDiagnostics?.().localDocumentRevision),
          frames: stats && typeof stats === 'object' ? stats : String(stats),
        };
      }).then((state) => ({ index, ...state }), (error) => ({ index, route: page.url(), error: String(error) }));
    }));
    await info.attach('first-failure-state.json', {
      body: JSON.stringify({ attempt: info.retry, status: info.status, pages: snapshots }, null, 2),
      contentType: 'application/json',
    });
  });
}
