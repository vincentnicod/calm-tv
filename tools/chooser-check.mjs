// Exercise the exact page in the distribution package before and after the helper starts.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const pkg = 'dist/' + fs.readdirSync('dist').find(f => /^com\.cleanyourtv\.calm_.*\.ipk$/.test(f));
const bytes = fs.readFileSync(pkg);
let archive;
for (let i = 8; i + 60 <= bytes.length; ) {
  const size = Number(bytes.toString('ascii', i + 48, i + 58).trim());
  if (
    bytes
      .toString('ascii', i, i + 16)
      .trim()
      .replace(/\/$/, '') === 'data.tar.gz'
  )
    archive = bytes.subarray(i + 60, i + 60 + size);
  i += 60 + size + (size % 2);
}
assert.ok(archive);
const extract = name =>
  execFileSync('tar', ['-xzOf', '-', './usr/palm/applications/com.cleanyourtv.calm/' + name], { input: archive, maxBuffer: 4e6 });
const info = JSON.parse(extract('appinfo.json'));
assert.deepEqual(info.appCategory, ['home']);
assert.equal(info.disableBackHistoryAPI, true);
assert.equal(info.id, 'com.cleanyourtv.calm');
const html = extract(info.main);
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [],
    calls = [];
  page.on('pageerror', e => errors.push(e.message));
  let state = 'online';
  const apps = [
    { id: 'youtube', title: 'YouTube', icon: 'icon.png' },
    { id: 'com.webos.app.hdmi3', title: 'HDMI 3', input: 3 },
  ];
  await page.route('**/*', r => {
    const url = new URL(r.request().url());
    if (url.hostname === 'calm.test') {
      if (url.pathname === '/') return r.fulfill({ body: html, contentType: 'text/html' });
      if (/^\/(font-|scene-)/.test(url.pathname)) return r.fulfill({ path: 'app' + url.pathname });
    }
    if (url.hostname !== '127.0.0.1' || state === 'offline') return r.abort();
    const headers = { 'access-control-allow-origin': '*' };
    if (url.pathname.startsWith('/icon/')) return r.fulfill({ body: extract('icon.png'), contentType: 'image/png', headers });
    if (url.pathname === '/api/launch') calls.push(r.request().postDataJSON());
    return r.fulfill({
      headers,
      json:
        url.pathname === '/api/apps'
          ? { apps: state === 'empty' ? [] : apps, config: { dock: apps.map(a => a.id), options: { liveTv: false } }, usage: {} }
          : { returnValue: true },
    });
  });
  await page.addInitScript(() => {
    window.early = [];
    window.PalmServiceBridge = class {
      call(uri, arg) {
        window.early.push([uri, JSON.parse(arg)]);
        this.onservicecallback('{"returnValue":true}');
      }
      cancel() {}
    };
  });
  page.setDefaultTimeout(6000);
  await page.goto('http://calm.test/');
  await page.waitForFunction(() => window.perfReady && JSON.parse(localStorage.getItem('calm.dock.images.v1') || '{}').youtube);
  state = 'offline';
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#dock img')?.naturalWidth > 0);
  assert.equal(await page.evaluate(() => window.perfReady), false);
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.early.map(x => x[1].id)), ['youtube', 'com.webos.app.hdmi3']);
  state = 'empty';
  await page.evaluate(() => load());
  await page.waitForTimeout(250);
  assert.equal(await page.locator('#dock .tile').count(), 2);
  assert.equal(await page.evaluate(() => window.perfReady), false);
  state = 'online';
  await page.waitForFunction(() => window.perfReady);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(250);
  assert.deepEqual(
    calls.map(x => x.id),
    ['com.webos.app.hdmi3']
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS packaged manifest, cached icons, offline app + HDMI launch, empty list, recovery, retained focus and no duplicate launch'
  );
} finally {
  await browser.close();
}
