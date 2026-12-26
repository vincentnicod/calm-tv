// Exercise the shipped pages with the actual app and phone handlers. Only webOS and unrelated services are stand-ins.
// CHROME=/path/to/chrome node tools/c4-check.mjs (Node 22+). No TV, LAN listener, cloud service or stored credentials.
import { chromium } from 'playwright-core';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
const require = createRequire(import.meta.url);
const { req, call, memoryConfig, root, serve, ok, run } = require('./test/lib.js');
const status = require('./test/golden/api.json')['manager status'].body;
const web = req('web');
const MANAGER = 'com.cleanyourtv.manager',
  PICKER = 'com.cleanyourtv.picker',
  HOME = 'com.webos.app.home';
const shots = process.env.C4_SHOTS;
async function shot(page, name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, name + '.png') });
}
async function until(test) {
  for (let i = 0; i < 100; i++) {
    if (test()) return;
    await sleep(50);
  }
  throw new Error('Timed out waiting for the simulated TV');
}

run(async () => {
  const apps = [
    ['youtube.leanback.v4', 'YouTube', 'youtube'],
    ['netflix', 'Netflix', 'netflix'],
    ['spotify-beehive', 'Spotify', 'spotify'],
    ['com.disney.disneyplus-prod', 'Disney+', 'disney'],
    ['amazon', 'Prime Video', 'prime'],
  ].map(([id, title, icon]) => ({ id, title, icon }));
  const config = memoryConfig({
    dock: apps.map(a => a.id),
    tiles: Object.fromEntries(apps.map(a => [a.id, { label: a.title, icon: a.icon }])),
    options: { liveTv: false },
  });
  let front = MANAGER,
    waits = 0;
  const errors = [],
    launches = [];
  const f = { inputkey: { mode: () => 'overlay' } };
  const ctx = {
    config,
    phoneTest: true,
    noStartup: true,
    feature: n => f[n],
    version: '1.10.0',
    luna: async (uri, p) => {
      switch (uri.split('/').pop()) {
        case 'listApps':
          return { apps };
        case 'running':
          return { running: [{ id: PICKER }] };
        case 'getForegroundAppInfo':
          return { returnValue: true, appId: front };
        case 'getAllInputStatus':
          return { devices: [] };
        case 'getPowerState':
          return { returnValue: true, state: 'Active' };
        case 'executeOneShot':
          fs.writeFileSync(p.path, await picture());
          return { returnValue: true };
        case 'getPointerInputSocket':
          return { returnValue: false };
        case 'launch':
          launches.push(p);
          front = p.id;
          return { returnValue: true };
      }
      throw new Error('Unexpected webOS action ' + uri);
    },
  };
  // a made-up screen for the preview, drawn by the browser itself
  let drawn = null;
  const picture = async () =>
    drawn ||
    (drawn = Buffer.from(
      await artist.evaluate(() => {
        const c = document.createElement('canvas');
        c.width = 640;
        c.height = 360;
        const g = c.getContext('2d');
        for (let i = 0; i < 16; i++) {
          g.fillStyle = 'hsl(' + i * 22 + ',60%,40%)';
          g.fillRect(i * 40, 0, 40, 360);
        }
        return c.toDataURL('image/jpeg').split(',')[1];
      }),
      'base64'
    ));
  let artist = null;
  for (const name of ['apps', 'theme', 'phone']) f[name] = req(name).create(ctx);
  const pages = { '/home': 'app/index.html', '/manager': 'manager/app/index.html', '/picker': 'picker/app/index.html' };
  const { url, server } = await serve(async (request, res) => {
    const u = request.url.split('?')[0];
    if (Object.hasOwn(pages, u)) {
      res.writeHead(200, { 'content-type': 'text/html;charset=UTF-8' });
      return res.end(fs.readFileSync(path.join(root, pages[u]), 'utf8').replaceAll('http://127.0.0.1:8765', url));
    }
    if (u === '/qrcode.js' || /^\/(font-[a-z-]+\.woff2|scene-[a-z-]+\.jpg)$/.test(u))
      return res.end(fs.readFileSync(path.join(root, u === '/qrcode.js' ? 'third-party/qrcode-generator' : 'app', u)));
    if (u === '/api/phone/wait') waits++;
    for (const feature of [f.apps, f.phone])
      if (feature.paths.includes(u)) {
        request.setEncoding('utf8');
        return feature.handle(request, res, u, web.body);
      }
    return web.json(res, u === '/api/manager/status' ? status : {});
  });
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
    console.log('Engine', browser.version());
    async function page(route, params = {}, mobile = false) {
      const p = await browser.newPage({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1920, height: 1080 },
        ignoreHTTPSErrors: mobile,
      });
      p.setDefaultTimeout(6000);
      p.on('pageerror', e => errors.push(e.message));
      await p.route('**/*', r => (new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort()));
      if (!mobile)
        await p.addInitScript(v => {
          window.webOSSystem = { launchParams: JSON.stringify(v), hide() {} };
        }, params);
      if (mobile) {
        try {
          await p.goto(route);
        } catch (e) {
          throw new Error('Loopback TLS navigation failed ' + e.message.split(' at ')[0]);
        }
      } else await p.goto(url + route);
      return p;
    }
    const home = await page('/home');
    artist = home;
    await home.waitForFunction(() => window.perfReady);
    ok(!waits && !launches.length && !(await home.locator('#calm-find').count()), 'idle Home does not poll the phone, open Find or switch');
    await shot(home, 'Home');
    for (const id of Object.keys(req('theme').BUILTINS)) {
      config.update('test', c => {
        c.theme = { id };
      });
      const overlaps = await home.evaluate(async theme => {
        cfg.theme = theme;
        applyTheme(theme);
        const failures = [];
        for (const language of ['en', 'de', 'fr', 'nl', 'es']) {
          LANG = language;
          rebuild();
          tick();
          // Use a wide 12-hour time so the check is independent of the test runner's time zone.
          document.getElementById('time').textContent = '12:58 PM';
          await document.fonts.ready;
          const a = document.querySelector('#bar').getBoundingClientRect();
          for (const el of document.querySelectorAll('#time, #date')) {
            const b = el.getBoundingClientRect();
            if (a.left < 0 || a.right > innerWidth || (a.left < b.right && a.right > b.left && a.bottom > b.top && a.top < b.bottom))
              failures.push(
                language +
                  ' ' +
                  Math.round(a.left) +
                  '..' +
                  Math.round(a.right) +
                  ' ' +
                  el.id +
                  ' ' +
                  Math.round(b.left) +
                  '..' +
                  Math.round(b.right)
              );
          }
        }
        return failures;
      }, f.theme.resolved());
      ok(!overlaps.length, id + ' toolbar fits in all five languages ' + overlaps.join(', '));
    }
    config.update('test', c => {
      delete c.theme;
    });
    await picture();
    await home.close();
    const manager = await page('/manager');
    await manager.getByText('Phone remote', { exact: true }).first().click();
    const response = manager.waitForResponse(r => r.url().endsWith('/api/phone') && r.request().method() === 'POST');
    await manager.getByText('Pair a phone', { exact: true }).first().click();
    const pairing = await (await response).json();
    await manager.locator('#qrbox').waitFor({ state: 'visible' });
    ok(
      !!pairing.url && (await manager.locator('#shareurl').innerText()) === pairing.fingerprint,
      'Manager draws the invitation with its certificate fingerprint'
    );
    // Test-only loopback certificate. phone.test.js independently verifies the peer fingerprint.
    const phone = await page(pairing.url, {}, true);
    await phone.locator('#pair').click();
    await manager.getByText('OK · Allow this phone').waitFor();
    const code = await manager.locator('#shareurl').textContent();
    ok(
      code.length === 6 && (await phone.locator('#status').textContent()).includes(code) && !f.phone.active(),
      'matching codes await approval on the TV'
    );
    await manager.keyboard.press('Enter');
    await phone.locator('#remote').waitFor();
    ok(
      !(await phone.evaluate(() => location.hash)) && (await phone.locator('#favs button').count()) === apps.length,
      'one paired phone gets the approved dock and discards the QR secret'
    );
    // the paired phone has a row of its own: what it may do, for how long
    await manager.getByText('Pair another device', { exact: true }).waitFor();
    await manager.keyboard.press('ArrowDown');
    await manager.keyboard.press('Enter');
    await manager.getByText('For 30 days', { exact: true }).waitFor();
    await shot(manager, 'Device');
    await manager.getByText('Search from the phone', { exact: true }).first().click();
    await manager.locator('.row', { hasText: 'Search from the phone' }).filter({ hasText: 'no' }).waitFor();
    await phone.reload();
    await phone.locator('#favs button').first().waitFor();
    ok(!(await phone.locator('#find').isVisible()), 'a permission taken away in the manager disappears from the phone');
    // everything allowed: the page fits a small phone, a phone on its side, a tablet and a computer
    for (const name of [
      'Change the volume',
      'Play and pause',
      'Change the input',
      'Turn the TV off',
      'Control every app, like the remote',
      'See a picture of the screen',
    ]) {
      await manager.getByText(name, { exact: true }).first().click();
      await manager.locator('.row', { hasText: name }).filter({ hasText: 'allowed' }).waitFor();
    }
    await manager.getByText('Search from the phone', { exact: true }).first().click();
    await manager.locator('.row', { hasText: 'Search from the phone' }).filter({ hasText: 'allowed' }).waitFor();
    await phone.reload();
    await phone.locator('#find').waitFor();
    for (const [name, width, height] of [
      ['Small', 320, 568],
      ['Side', 844, 390],
      ['Tablet', 820, 1180],
      ['Wide', 1280, 800],
    ]) {
      await phone.setViewportSize({ width, height });
      const wrong = await phone.evaluate(() => {
        const out = [];
        if (document.documentElement.scrollWidth > innerWidth) out.push('scrolls sideways');
        for (const b of document.querySelectorAll('#remote button')) {
          const r = b.getBoundingClientRect();
          if (r.width && (r.width < 44 || r.height < 44 || r.left < 0 || r.right > innerWidth)) out.push(b.id || b.textContent);
        }
        const all = [...document.querySelectorAll('.pad, #remote .row, #remote .grid, #find, #first, #poweroff, #leave')].map(e =>
          e.getBoundingClientRect()
        );
        const over = (a, b) => a.width && b.width && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        if (all.some((a, i) => all.some((b, k) => k > i && over(a, b)))) out.push('overlaps');
        return out;
      });
      ok(!wrong.length, name + ' screen: every button is there and large enough ' + wrong.join(', '));
      await shot(phone, 'Phone ' + name);
    }
    await phone.setViewportSize({ width: 390, height: 844 });
    // the picture of the screen, and why there is none
    await phone.locator('#look').click();
    await phone.getByText('a code or settings are on the TV').waitFor();
    front = 'spotify-beehive';
    await phone.locator('#shot').waitFor({ state: 'visible' });
    ok((await phone.locator('#shot').evaluate(e => e.naturalWidth)) === 640, 'the phone shows the screen, but not the manager');
    await phone.locator('#mtv').click();
    await phone.locator('#more summary').click();
    ok((await phone.locator('#menu').isVisible()) && !(await phone.locator('#switch').isVisible()), 'the whole TV has its own buttons');
    await shot(phone, 'Phone TV');
    await phone.locator('#ok').click();
    await phone.getByText('The TV did not take this button').waitFor();
    await phone.locator('#look').click();
    await phone.locator('#shot').waitFor({ state: 'hidden' });
    front = MANAGER;
    await phone.locator('#mcalm').click();
    await phone.locator('#poweroff').click();
    ok(
      (await phone.locator('#poweroff').innerText()).includes('again') && launches.length === 0,
      'turning the TV off asks for a second tap'
    );
    await manager.keyboard.press('Escape');
    await shot(manager, 'Devices');
    await phone.locator('#home').click();
    await until(() => front === HOME);
    const tv = await page('/home');
    await tv.waitForFunction(() => window.perfReady && window.phoneRequest);
    await phone.locator('#right').click();
    await tv.waitForFunction(() => window.c === 1);
    await phone.locator('h1').click();
    await phone.keyboard.press('ArrowRight');
    await tv.waitForFunction(() => window.c === 2);
    ok(true, 'the arrow keys of a computer move the focus');
    await phone.keyboard.press('ArrowLeft');
    await tv.waitForFunction(() => window.c === 1);
    await phone.locator('#find').fill('spot');
    await tv.locator('.cf-result').filter({ hasText: 'Spotify' }).waitFor();
    ok(
      launches.length === 1 && (await tv.locator('.cf-board').innerText()).replace(/\s/g, '').includes('QWERTZ'),
      'typing filters in place on QWERTZ, without a launch'
    );
    await shot(tv, 'Find');
    await shot(phone, 'Phone');
    await phone.locator('#first').click();
    await until(() => front === 'spotify-beehive');
    await tv.close();
    await phone.locator('#switch').click();
    await until(() => front === PICKER);
    const picker = await page('/picker', launches.at(-1).params);
    await picker.locator('#findBtn').waitFor();
    await picker.waitForFunction(() => window.dest && !dest.busy);
    ok(await picker.evaluate(() => dest.i === -1), 'empty Switch focuses Find');
    await phone.locator('#ok').click();
    await until(() => front === HOME);
    ok(launches.at(-1).params.calmFind, 'phone OK opens Find from Switch');
    await picker.close();
    const next = await page('/home', launches.at(-1).params);
    await next.locator('#calm-find').waitFor();
    await phone.locator('#back').click();
    await until(() => front === PICKER);
    const recent = await page('/picker', launches.at(-1).params);
    await recent.locator('#strip [data-dest="0"]').waitFor();
    ok(await recent.evaluate(() => dest.i === -1), 'Back returns to Find on the Switch overlay');
    await phone.locator('#up').click();
    await recent.waitForFunction(() => dest.i === 0);
    await shot(recent, 'Switch');
    await phone.locator('#ok').click();
    await until(() => front === 'spotify-beehive');
    ok(launches.filter(x => x.id === front).length === 2, 'Switch reopens the selected app exactly once');
    await recent.close();
    await next.close();
    await manager.getByText('Turn off and revoke access', { exact: true }).first().click();
    await until(() => !f.phone.active());
    ok(!errors.length, 'no page errors ' + errors.join(', '));
  } finally {
    await call(f.phone, '/api/phone', 'POST', { op: 'off' });
    await browser?.close();
    server.close();
  }
});
