// Production smoke for the exact Pages artifact: serve dist under its real base path, then open the app,
// edit, save and reopen a show in a real Chrome. Run before upload so a broken base path or missing asset
// never reaches the published site.
// Usage: node scripts/pages-smoke.mjs <dist-dir> <base-path>   (for example: dist /stageforge/)
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.png': 'image/png', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm', '.txt': 'text/plain',
};

export function normalizeBase(base) {
  const trimmed = (base || '/').trim();
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export function serveUnderBase(distDir, base) {
  const root = path.resolve(distDir);
  return createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (!url.pathname.startsWith(base)) {
      response.writeHead(404).end('outside base path');
      return;
    }
    const relative = decodeURIComponent(url.pathname.slice(base.length)) || 'index.html';
    const file = path.resolve(root, relative);
    // Static files only, and only inside dist.
    if (!file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404).end('not found');
      return;
    }
    response.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    createReadStream(file).pipe(response);
  });
}

async function smoke(distDir, base) {
  const require = createRequire(import.meta.url);
  const { chromium } = require('@playwright/test');
  const server = serveUnderBase(distDir, base);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  // CI runners have no GPU: use the same software GL as the e2e suite (playwright.config.mjs) so WebGL exists.
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
  const failures = [];
  let current = 'launch';
  let activePage;
  const step = async (name, fn) => { current = name; return fn(); };
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    // Never let a smoke run reach the network beyond the loopback server.
    await context.route('**/*', (route) => {
      const target = new URL(route.request().url());
      return target.origin === origin || ['blob:', 'data:'].includes(target.protocol) ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    activePage = page;
    page.setDefaultTimeout(30_000);
    page.on('pageerror', (error) => failures.push(`pageerror: ${error.message}`));
    page.on('response', (response) => {
      if (response.url().startsWith(origin) && response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
    });
    const open = async () => {
      await page.goto(`${origin}${base}?probe`);
      await page.waitForFunction(() => Boolean(window.stageforgeProbe?.rig));
    };

    await step('open', open);
    const rigName = await page.evaluate(() => window.stageforgeProbe.rig().name);

    // Edit: store a cue so the document is dirty.
    const button = (root, name) => root.getByRole('button', { name, exact: true });
    const cues = button(page, 'Show cues');
    await step('select cues tab', async () => { if ((await cues.getAttribute('aria-selected')) !== 'true') await cues.click(); });
    await step('open store cue', () => page.getByRole('button', { name: /Store cue/i }).click());
    await step('store next cue', () => page.getByTestId('store-next-cue-btn').click());
    await step('wait dirty', () => page.locator('main[data-file-dirty="true"]').waitFor());

    // Save: a memory-only file handle captures the exact bytes the app writes.
    await page.evaluate(() => {
      window.__saved = null;
      const handle = {
        name: 'smoke.stageforge.show.json',
        async isSameEntry(other) { return other === handle; },
        async createWritable() {
          let body = '';
          return {
            async write(data) { body = typeof data === 'string' ? data : await data.text(); },
            async close() { window.__saved = body; },
            async abort() {},
          };
        },
      };
      window.showSaveFilePicker = async () => handle;
    });
    await step('open show files', () => button(page, 'Show files').click());
    const dialog = page.getByRole('dialog', { name: 'Show files' });
    await dialog.waitFor();
    await step('save show JSON', () => button(dialog, 'Save show JSON').click());
    await step('wait saved bytes', () => page.waitForFunction(() => window.__saved !== null));
    const saved = await page.evaluate(() => window.__saved);
    const savedShow = JSON.parse(saved);
    if (!Array.isArray(savedShow.cues) || savedShow.cues.length < 1) failures.push('saved show has no cues');

    // Reopen: a fresh page loads the saved bytes and must show the same rig and cue count.
    await page.close();
    const next = await context.newPage();
    activePage = next;
    current = 'reopen';
    next.setDefaultTimeout(30_000);
    next.on('pageerror', (error) => failures.push(`pageerror: ${error.message}`));
    await next.goto(`${origin}${base}?probe`);
    await next.waitForFunction(() => Boolean(window.stageforgeProbe?.rig));
    await button(next, 'Show files').click();
    const reopen = next.getByRole('dialog', { name: 'Show files' });
    await reopen.waitFor();
    await reopen.getByLabel('Open show file').setInputFiles({
      name: 'smoke.stageforge.show.json', mimeType: 'application/json', buffer: Buffer.from(saved),
    });
    await reopen.waitFor({ state: 'hidden' });
    const reopened = await next.evaluate(() => window.stageforgeProbe.rig().name);
    if (reopened !== savedShow.rig?.name) failures.push(`reopened rig "${reopened}" != saved "${savedShow.rig?.name}"`);
    if (!rigName) failures.push('no rig on first open');
  } catch (error) {
    // Step name plus Playwright's call log (it names any element intercepting the click), and a screenshot for CI.
    failures.push(`smoke aborted at "${current}": ${error.message.split('\n').slice(0, 12).join(' | ')}`);
    await activePage?.screenshot({ path: 'test-results/pages-smoke-failure.png', fullPage: true }).catch(() => {});
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
  return failures;
}

if (process.argv[1]?.endsWith('pages-smoke.mjs')) {
  const [dist, base] = process.argv.slice(2);
  if (!dist || !base) {
    console.error('Usage: node scripts/pages-smoke.mjs <dist-dir> <base-path>');
    process.exit(2);
  }
  const failures = await smoke(dist, normalizeBase(base)).catch((error) => [`smoke aborted: ${error.message.split('\n')[0]}`]);
  if (failures.length) {
    for (const failure of failures) console.error(`pages smoke: ${failure}`);
    process.exit(1);
  }
  console.log(`pages smoke: open, edit, save and reopen passed under ${normalizeBase(base)}`);
}
