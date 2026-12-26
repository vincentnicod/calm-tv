// The manager in a real browser while the TV's disk refuses: what could not be saved is said, stays on the screen when it is left and opened
// again, and can be tried again. The service's own parts answer; LG's preload manager and the disk's refusals are made up.
//   CHROME=/path/to/browser node tools/saved-check.mjs      C4_SHOTS=folder keeps pictures
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
const require = createRequire(import.meta.url);
const { ok, req, run, serve, tmp, memoryConfig } = require('./test/lib');
const status = require('./test/golden/api.json')['manager status'].body;
const web = req('web'),
  root = path.join(import.meta.dirname, '..');

run(async () => {
  const errors = [],
    config = memoryConfig({ options: { debloat: true } }),
    app = (id, isEnabled) => ({ id, isEnabled, isAllowed: true, preloadMode: 'partial', preloadType: 'periodic', requiredMemory: 100 }),
    lg = [app('film', true), app('news', true)],
    base = path.join(tmp, 'preload-base.json');
  let refusing = '', // the file that the disk does not let anybody write or delete
    silent = false;
  for (const op of ['renameSync', 'unlinkSync']) {
    const real = fs[op];
    fs[op] = (...a) => {
      if (refusing && String(a[a.length - 1]) === refusing) throw Object.assign(new Error('EIO'), { code: 'EIO' });
      return real(...a);
    };
  }
  require('node:module').syncBuiltinESMExports();
  const luna = async (uri, p) => {
    if (uri.endsWith('getPreloadPolicy')) return { returnValue: true, applications: JSON.parse(JSON.stringify(lg)) };
    if (uri.endsWith('setPreloadPolicy')) {
      lg.find(a => a.id === p.application.id).isEnabled = p.application.isEnabled === true;
      return { returnValue: true };
    }
    if (uri.endsWith('getForegroundAppInfo')) return { returnValue: true, appId: 'com.cleanyourtv.manager' };
    return { returnValue: false };
  };
  const preload = req('preload').create({ config, luna, baseFile: base, oldBaseFile: path.join(tmp, 'none.json') });
  // one phone with access for a month, as it is on the disk after a restart
  const PHONE = req('paths').PHONE,
    list = path.join(PHONE, 'devices.json'),
    device = { id: '01234567', hash: 'ab'.repeat(32), name: 'iPhone', permissions: ['navigate'], expires: Date.now() + 20 * 86400000 },
    kept = () => (fs.existsSync(list) ? JSON.parse(fs.readFileSync(list, 'utf8')).devices.length : 0);
  fs.mkdirSync(PHONE, { recursive: true });
  fs.writeFileSync(list, JSON.stringify({ version: 1, address: '127.0.0.1', devices: [device] }), { mode: 0o600 });
  let phone = req('phone').create({ config, luna, feature: () => null, open: () => {} });
  const { url, server } = await serve(async (request, res) => {
    const u = request.url.split('?')[0];
    if (u === '/manager') {
      res.writeHead(200, { 'content-type': 'text/html;charset=UTF-8' });
      return res.end(fs.readFileSync(path.join(root, 'manager/app/index.html'), 'utf8').replaceAll('http://127.0.0.1:8765', url));
    }
    if (!u.startsWith('/api/')) return res.end();
    if (u === '/api/manager/status') return web.json(res, status);
    if (u === '/api/apps') return web.json(res, { apps: [{ id: 'film', title: 'Film' }, { id: 'news', title: 'News' }] }); // prettier-ignore
    if (silent) return request.socket.destroy();
    request.setEncoding('utf8');
    if (u.startsWith('/api/phone')) return phone.handle(request, res, u, web.body);
    if (u === '/api/preload') return preload.handle(request, res, u, web.body);
    web.json(res, {});
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  p.setDefaultTimeout(6000);
  p.on('pageerror', e => errors.push(e.message));
  await p.route('**/*', r => (new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort()));
  await p.addInitScript(() => {
    window.webOSSystem = { launchParams: '{}', hide() {} };
  });
  await p.goto(url + '/manager');
  await p.waitForFunction(() => rows.length > 10);
  const key = k => p.keyboard.press(k),
    row = text => p.locator('.row', { hasText: text }).first(),
    banner = () => p.locator('#banner').innerText(),
    said = re => p.waitForFunction(x => new RegExp(x, 'i').test(document.getElementById('banner').textContent), re.source),
    choose = async text => {
      await p.evaluate(t => {
        idx = rows.findIndex(r => r.label && r.label.indexOf(t) === 0);
        draw();
      }, text);
      await key('Enter');
    },
    // from the first screen, as somebody who comes back later
    open = async (...names) => {
      await p.evaluate(() => {
        while (view !== 'main') pop();
        banner('');
      });
      for (const n of names) {
        const was = await p.evaluate(() => view);
        await choose(n);
        await p.waitForFunction(v => view !== v, was);
      }
    };
  const focus = () => p.locator('.row.f .lb').textContent();
  const shot = async name => {
    if (!process.env.C4_SHOTS) return;
    fs.mkdirSync(process.env.C4_SHOTS, { recursive: true });
    await p.waitForTimeout(250);
    await p.screenshot({ path: path.join(process.env.C4_SHOTS, name + '.png') });
  };
  try {
    // ---- apps kept ready ----
    refusing = base;
    await open('Memory and ads', 'Apps kept ready');
    ok(/cannot write down/.test(await banner()), 'the list says that LG’s own values cannot be written down');
    await choose('Film');
    await said(/Nothing was changed/);
    ok(lg[0].isEnabled && /kept ready/.test(await row('Film').innerText()), 'a change is refused, and the row still shows what is true');
    ok(
      await p.evaluate(() => [...document.querySelectorAll('.row')].every(e => e.scrollWidth <= e.clientWidth)),
      'and no row is squeezed by it'
    );
    await shot('Preload refused');
    refusing = '';
    await choose('Film');
    await row('not kept ready').waitFor();
    await choose('News');
    await p.waitForFunction(() => rows.filter(r => /your choice/.test(r.sub || '')).length === 2);
    ok(!lg[0].isEnabled && !lg[1].isEnabled, 'once the disk works both can be changed');
    silent = true;
    await choose('Back to what LG set');
    await said(/did not answer/);
    ok(!lg[0].isEnabled && !/^Back to what/.test(await banner()), 'a reset that did not happen is not called done');
    silent = false;
    await open('Memory and ads', 'Apps kept ready');
    await choose('Back to what LG set');
    await said(/^Back to what LG set/);
    ok(lg[0].isEnabled && lg[1].isEnabled, 'and then every app is as LG had it');
    // what LG had was never written down
    lg[0].isEnabled = false;
    fs.unlinkSync(base);
    config.update('t', c => void (c.options.preloadPolicy = { film: { enabled: false } }));
    await open('Memory and ads', 'Apps kept ready');
    await choose('Back to what LG set');
    await said(/never written down/);
    ok(!config.options().preloadPolicy.film, 'what LG had is not known: the choice is forgotten, and it says so');
    await shot('Preload unknown');

    // ---- phone remote ----
    // rows come and go behind the screen of a phone: the focus is on a row all the same
    const focused = () => p.locator('.row.f').count();
    await open('Phone remote', 'iPhone');
    refusing = list;
    await choose('Search from the phone');
    await said(/could not save it/);
    await key('Escape');
    await row('Try again').waitFor();
    ok((await focused()) === 1 && (await focus()) === 'Try again', 'Back from a phone: a row has the focus, though there are new ones');
    await choose('iPhone');
    refusing = '';
    await choose('Revoke access');
    await said(/Access revoked/);
    ok((await focused()) === 1 && !(await row('iPhone').count()), 'and when rows are gone: ' + (await focus()));
    await key('ArrowUp');
    ok((await focused()) === 1, 'the arrows go on from there');
    phone.close();
    fs.writeFileSync(list, JSON.stringify({ version: 1, address: '127.0.0.1', devices: [device] }), { mode: 0o600 });
    phone = req('phone').create({ config, luna, feature: () => null, open: () => {} });
    refusing = list;
    await open('Phone remote', 'iPhone');
    await choose('Revoke access');
    await said(/could not save it/);
    ok((await focus()) === 'Try again' && !(await row('iPhone').count()), 'a revoked phone is gone, and what is left to do has the focus');
    for (const time of ['at once', 'again']) {
      await open('Phone remote');
      ok(
        (await focus()) === 'Try again' && /could not save it/.test(await p.locator('#info').innerText()) && kept() === 1,
        'opened ' + time + ': it still says that this is not saved'
      );
    }
    await shot('Phone not saved');
    ok(await p.evaluate(() => [...document.querySelectorAll('.row')].every(e => e.scrollWidth <= e.clientWidth)), 'no row is squeezed');
    await key('Enter');
    await said(/could not save it/);
    ok((await focus()) === 'Try again', 'trying again while the disk refuses changes nothing');
    await choose('Turn off and revoke access');
    await said(/could not save it/);
    refusing = '';
    await choose('Try again');
    await said(/^Saved/);
    ok((await focus()) === 'Pair a phone' && !kept(), 'once it works it is saved, the warning goes, and a phone can be paired');
    await open('Phone remote');
    ok(!(await row('Try again').count()) && !(await banner()), 'nothing is left of it');
    await shot('Phone saved');

    ok(!errors.length, 'no page errors: ' + errors.join(' | '));
  } finally {
    phone.close();
    await browser.close();
    server.close();
  }
});
