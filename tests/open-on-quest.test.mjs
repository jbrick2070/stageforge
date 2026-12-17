import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PUBLIC_XR_SHOW_URL, questOpenLink, questQrMatchesPage, questShowUrl } from '../src/xr/questShowUrl.ts';
import { XR_LAZY_PRECACHE_MODULES } from '../scripts/xr-lazy-modules.mjs';

const at = (href) => new URL(href);
const PUBLIC = 'https://jbrick2070.github.io/stageforge/xr-show.html';

test('public address is kept and only the show picks survive', () => {
  assert.equal(PUBLIC_XR_SHOW_URL, PUBLIC);
  assert.equal(questShowUrl(at(PUBLIC), 'signal-tower', 0), `${PUBLIC}?show=signal-tower`);
  assert.equal(questShowUrl(at(PUBLIC), 'signal-tower', 5), `${PUBLIC}?show=signal-tower`);
  assert.equal(questShowUrl(at(PUBLIC), 'detroit-concert', 0), `${PUBLIC}?concert=detroit&act=1`);
  assert.equal(questShowUrl(at(PUBLIC), 'detroit-concert', 6), `${PUBLIC}?concert=detroit&act=7`);
  assert.equal(questShowUrl(at(PUBLIC), 'detroit-concert', 99), `${PUBLIC}?concert=detroit&act=7`);
  assert.equal(questShowUrl(at(PUBLIC), 'detroit-concert', -3), `${PUBLIC}?concert=detroit&act=1`);
});

test('another https address is used as is', () => {
  const page = at('https://shows.example.org/venue/xr-show.html?concert=detroit&act=3');
  assert.equal(questShowUrl(page, 'detroit-concert', 2), 'https://shows.example.org/venue/xr-show.html?concert=detroit&act=3');
  assert.equal(questShowUrl(page, 'signal-tower', 0), 'https://shows.example.org/venue/xr-show.html?show=signal-tower');
  assert.equal(questQrMatchesPage(page), false);
  assert.equal(questQrMatchesPage(at(PUBLIC)), true);
});

test('nothing but the show leaks from the current address', () => {
  const page = at('https://user:secret@shows.example.org/xr-show.html?walk=abc123&probe&token=hush&act=4&concert=detroit#frag');
  const out = questShowUrl(page, 'detroit-concert', 3);
  assert.equal(out, 'https://shows.example.org/xr-show.html?concert=detroit&act=4');
  for (const bad of ['secret', 'user', 'walk', 'probe', 'token', 'hush', 'frag', '#']) assert.ok(!out.includes(bad), bad);
  assert.equal(questShowUrl(at(`${PUBLIC}?walk=abc&probe`), 'signal-tower', 0), `${PUBLIC}?show=signal-tower`);
});

test('local, app, plain http and private addresses fall back to the public address', () => {
  const pages = [
    'http://localhost:4173/xr-show.html', 'https://localhost/xr-show.html', 'https://127.0.0.1:8443/xr-show.html',
    'https://[::1]/xr-show.html', 'https://studio.local/xr-show.html', 'https://box.test/xr-show.html',
    'https://10.55.0.1/xr-show.html', 'https://172.16.0.4/xr-show.html', 'https://172.31.255.1/xr-show.html',
    'https://192.168.1.20/xr-show.html', 'https://100.64.0.1/xr-show.html', 'https://100.127.9.9/xr-show.html',
    'https://[fd00::1]/xr-show.html', 'https://[fe80::1]/xr-show.html', 'https://[::ffff:10.0.0.1]/xr-show.html',
    'https://studio-pc/xr-show.html', 'https://stage.lan/xr-show.html', 'https://stage.home.arpa/xr-show.html',
    'https://stage.internal/xr-show.html', 'https://studio.example-net.ts.net/xr-show.html',
    'stageforge://app/xr-show.html', 'file:///C:/stageforge/dist/xr-show.html', 'http://shows.example.org/xr-show.html',
  ];
  for (const href of pages) {
    assert.equal(questShowUrl(at(href), 'signal-tower', 0), `${PUBLIC}?show=signal-tower`, href);
    assert.equal(questQrMatchesPage(at(href)), true, href);
  }
});

test('addresses just outside the private ranges are treated as public', () => {
  for (const host of ['172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1', '11.0.0.1', '192.169.0.1']) {
    assert.equal(questShowUrl(at(`https://${host}/x/xr-show.html`), 'signal-tower', 0), `https://${host}/x/xr-show.html?show=signal-tower`, host);
  }
});

test('the headset link wraps the encoded show address', () => {
  const show = questShowUrl(at(PUBLIC), 'detroit-concert', 1);
  assert.equal(questOpenLink(show), `https://www.oculus.com/open_url/?url=${encodeURIComponent(show)}`);
  assert.ok(questOpenLink(show).endsWith('%3Fconcert%3Ddetroit%26act%3D2'));
});

test('the block is a lazy file the headset page can load offline, with a QR code for the public address', () => {
  assert.ok(XR_LAZY_PRECACHE_MODULES.some((m) => m.facadeSuffix === '/src/xr/OpenOnQuest.tsx'));
  const app = readFileSync(new URL('../src/xr/XrShowApp.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes("import('./OpenOnQuest')"));
  assert.ok(!/^import .*OpenOnQuest/m.test(app), 'must stay lazy');
  const block = readFileSync(new URL('../src/xr/OpenOnQuest.tsx', import.meta.url), 'utf8');
  assert.match(block, /const QR_SIZE = 41;/);
  assert.match(block, /const QR_PATH = 'M4 4h7v1h-7z/);
});
