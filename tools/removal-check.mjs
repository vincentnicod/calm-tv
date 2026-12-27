// The manager's Uninstall screen in a real browser, against the service's own answers on a made-up folder: what stays, what goes, Back, and
// that looking starts nothing. Then the confirmation: it holds only for what it shows, one removal at a time, and a request to keep the
// settings removes nothing on a service from before it. The manager has one language. Nothing leaves this computer.
//   CHROME=/path/to/browser node tools/removal-check.mjs      C4_SHOTS=folder keeps pictures
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
const require = createRequire(import.meta.url);
const { ok, req, run, serve, tmp, memoryConfig } = require('./test/lib');
const { put } = require('./test/faults');
const status = require('./test/golden/api.json')['manager status'].body;
const web = req('web'),
  exec = req('exec'),
  home = req('home'),
  removal = req('removal');
const root = path.join(import.meta.dirname, '..');
const D = process.env.CALMTV_DIR,
  APPS = path.join(tmp, 'apps'),
  SYSTEM = path.join(tmp, 'system'),
  CHOICE = path.join(tmp, 'choice');

run(async () => {
  const errors = [],
    asked = [],
    started = [];
  // the places of the TV that paths.js cannot move
  const preview = removal.preview,
    issue = home.removalIssue;
  removal.preview = from => preview(from, CHOICE, APPS, SYSTEM);
  home.removalIssue = (c, a, s) => issue(c || CHOICE, a || APPS, s || SYSTEM);
  // instead of the uninstaller: a process that is running until ended() says otherwise
  let child = null;
  exec.detached = script => {
    started.push(script);
    return (child = Object.assign(new EventEmitter(), { pid: 1 }));
  };
  const ended = () => child.emit('exit', 1);
  const app = (dir, id) => put(path.join(dir, id), 'appinfo.json', JSON.stringify({ id }));
  app(SYSTEM, home.STOCK);
  for (const id of [home.CALM, home.NATIVE, home.LIVE, 'com.ecklf.luma', 'org.webosbrew.homechooser']) app(APPS, id);
  const SECRET = 'made-up-private';
  const settings = { dock: [], notifyApi: { token: SECRET }, voice: { llm: { key: SECRET } }, vpn: { on: true, server: SECRET } };
  put(D, 'config.json', JSON.stringify(settings));
  for (const f of ['usage.json', 'native/profile.json', 'native/actions.json']) put(D, f, '{}');
  put(D, 'native/pictures/' + SECRET + '.jpg', 'x');
  for (const f of ['native/guest.json', 'native/calendar.json', 'native/widgets-cache.json', 'phone/devices.json']) put(D, f, SECRET);
  for (const f of ['live/playlist', 'vpn/a.conf', 'voice/model']) put(D, f, SECRET);
  fs.writeFileSync(CHOICE, 'com.ecklf.luma');

  const manager = req('manager').create({ config: memoryConfig({ options: {} }), feature: () => null, luna: async () => ({}) });
  // The manager's part of a service from before the comparison (commit 8925670), as far as a removal goes: it removes everything, whatever
  // else the page sends, and knows no other request.
  const older = (request, res, u) => {
    if (request.method !== 'POST') return web.json(res, { error: 'POST expected' }, 405);
    if (u !== '/api/manager/uninstall') return web.json(res, { error: 'unknown action' }, 404);
    started.push('sleep 1; sh ' + D + '/uninstall.sh');
    web.json(res, { returnValue: true });
  };
  let mode = 'real',
    held = null; // answers that are kept back, to let them go in another order
  const { url, server } = await serve(async (request, res) => {
    const u = request.url.split('?')[0];
    if (u === '/manager') {
      res.writeHead(200, { 'content-type': 'text/html;charset=UTF-8' });
      return res.end(fs.readFileSync(path.join(root, 'manager/app/index.html'), 'utf8').replaceAll('http://127.0.0.1:8765', url));
    }
    if (u === '/api/manager/status') return web.json(res, status);
    if (!u.startsWith('/api/')) return res.end();
    asked.push(request.method + ' ' + u);
    if (mode === 'silent') return request.socket.destroy();
    if (mode === 'older') return older(request, res, u);
    if (held && request.method === 'GET') {
      const end = res.end;
      res.end = text => held.push(() => end.call(res, text));
    }
    request.setEncoding('utf8');
    return manager.handle(request, res, u, web.body);
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  p.setDefaultTimeout(6000);
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => errors.push(m.text()));
  await p.route('**/*', r => (new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort()));
  await p.addInitScript(() => {
    window.webOSSystem = { launchParams: '{}', hide() {} };
  });
  await p.goto(url + '/manager');
  await p.waitForFunction(() => rows.length > 10);
  const key = async (...k) => {
    for (const x of k) await p.keyboard.press(x);
  };
  const label = () => p.locator('.row.f .lb').textContent();
  const info = () => p.locator('#info').innerText();
  const settled = () => p.waitForFunction(() => !removal.asked);
  const shot = async name => {
    if (!process.env.C4_SHOTS) return;
    fs.mkdirSync(process.env.C4_SHOTS, { recursive: true });
    await p.waitForTimeout(250);
    await p.screenshot({ path: path.join(process.env.C4_SHOTS, name + '.png') });
  };
  // nothing is cut off: the text on the left ends on the screen, the labels fit their rows
  const fits = () =>
    p.evaluate(
      () =>
        document.getElementById('info').getBoundingClientRect().bottom <= innerHeight - 40 &&
        [...document.querySelectorAll('.row .lb')].every(e => e.scrollWidth <= e.clientWidth)
    );
  const open = async () => {
    await p.evaluate(() => {
      while (view !== 'main') pop();
      idx = rows.findIndex(r => r.label === 'Uninstall');
      draw();
    });
    await key('Enter');
    await settled();
  };
  const tree = () => JSON.stringify(require('./test/faults').tree(tmp));
  try {
    ok(!asked.length, 'nothing is asked before the screen is opened');
    const before = tree();
    await open();
    let text = await info();
    ok(
      (await label()) === 'Back' &&
        /stay.*: Classic, the native Home, Live TV, Luma, Home Chooser\./.test(text) &&
        /Home afterwards: Luma\./.test(text),
      'Back is first, with the apps that stay and the Home that opens'
    );
    ok(await fits(), 'and fits');
    await shot('Compare');
    await key('ArrowDown');
    text = await info();
    ok(
      (await label()) === 'Keep my settings' &&
        /Stays: your settings, voice keys, usage history, .*your actions, your pictures\./.test(text) &&
        /Goes: paired devices, guest Wi-Fi, .*VPN servers, the speech recogniser\./.test(text) &&
        /paired again/.test(text) &&
        /no room for it, your settings and the apps stay\./.test(text),
      'keeping: what stays, what goes, voice keys, devices, and that room is not known'
    );
    ok(await fits(), 'and fits');
    await shot('Keep');
    await key('ArrowDown');
    text = await info();
    ok(
      (await label()) === 'Remove everything' && /Goes: your settings, voice keys, .*paired devices/.test(text) && !/Stays/.test(text),
      'removing everything: it all goes'
    );
    ok(await fits(), 'and fits');
    await shot('Everything');
    await key('Enter');
    ok((await label()) === 'Cancel' && !started.length, 'then it asks, with Cancel first');
    await shot('Confirm everything');
    await key('Enter');
    ok((await label()) === 'Remove everything', 'Cancel goes back to the same row');
    await key('ArrowUp', 'Enter');
    ok((await label()) === 'Cancel', 'the same for keeping');
    await key('ArrowDown');
    ok((await label()) === 'Yes, remove it and keep my settings' && /Stays: your settings/.test(await info()), 'with the list again');
    ok(await fits(), 'and fits');
    await shot('Confirm keep');
    await key('Escape', 'Escape');
    ok((await label()) === 'Uninstall', 'Back twice: on the row it began with');
    ok(asked.every(a => a === 'GET /api/manager/removal') && !started.length && tree() === before, 'all of that only read, once each time');
    ok(!(await p.content()).includes(SECRET), 'nothing private on the page');

    // another Home is chosen while the screen is open
    await open();
    fs.writeFileSync(CHOICE, home.STOCK);
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await settled();
    ok(/Home afterwards: LG’s Home\./.test(await info()), 'back from Home Chooser it is read again');
    fs.writeFileSync(CHOICE, 'gone.home');
    await open();
    ok(
      /could not be verified/.test(await info()) && (await p.locator('.row.dim').count()) === 2,
      'a Home that is missing: neither can start'
    );
    await key('ArrowDown', 'Enter');
    ok((await label()) === 'Keep my settings', 'OK does nothing there');
    await shot('Home missing');
    fs.writeFileSync(CHOICE, 'com.ecklf.luma');

    fs.mkdirSync(D + '.removed');
    await open();
    await key('ArrowDown');
    ok(
      /earlier removal/.test(await info()) && (await p.locator('.row.dim').count()) === 1,
      'after an unfinished removal nothing can be kept'
    );
    fs.rmdirSync(D + '.removed');
    fs.renameSync(D, D + '.aside');
    fs.mkdirSync(D);
    await open();
    await key('ArrowDown');
    ok(/no settings to keep/.test(await info()), 'without settings there is nothing to keep');
    fs.rmdirSync(D);
    fs.renameSync(D + '.aside', D);

    for (mode of ['older', 'silent']) {
      await open();
      await key('ArrowDown');
      ok(
        /did not say what is there/.test(await info()) && (await p.locator('.row.f.dim').count()) === 1,
        mode + ' service: nothing is claimed and keeping is not offered'
      );
      await shot('No answer');
      await key('ArrowDown', 'Enter');
      ok((await label()) === 'Cancel', 'removing everything still asks as before');
    }
    ok(!started.length, 'still nothing started');
    mode = 'real';

    const confirm = async row => {
      await open();
      while ((await label()) !== row) await key('ArrowDown');
      await key('Enter', 'ArrowDown');
    };
    const back = () => p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // to this app, from another one
    const said = text => p.locator('#banner').getByText(text).waitFor();
    const comparison = async () => (await p.evaluate(() => view)) === 'removal' && (await label()) === 'Back';
    const dimmed = () => p.locator('.row.f.dim').count();
    const none = () => !started.splice(0).length;
    const KEEP = 'Keep my settings',
      ALL = 'Remove everything';

    // ---- the service is an older one by the time of OK
    await confirm(KEEP);
    mode = 'older';
    await key('Enter');
    await said('This service cannot keep the settings. Nothing was removed.');
    await settled();
    ok((await comparison()) && none(), 'an older service after the comparison: keeping starts nothing there');
    await key('ArrowDown', 'Enter');
    ok((await label()) === KEEP && (await dimmed()) === 1, 'and is not offered any more');
    mode = 'real';
    await confirm(KEEP);
    mode = 'older';
    await back();
    await settled();
    ok((await comparison()) && none(), 'the same when the page looks again before OK');
    await confirm(ALL);
    await key('Enter');
    await said('Removal requested.');
    ok(started.length === 1 && / sh \S+uninstall\.sh$/.test(started.pop()), 'removing everything works there as before');
    mode = 'real';

    // ---- a confirmation is only for what it shows
    await confirm(KEEP);
    held = [];
    asked.length = 0;
    await back();
    ok((await dimmed()) === 1 && (await label()) === 'Yes, remove it and keep my settings', 'while the page looks again Yes waits');
    await key('Enter', 'Enter');
    await p.locator('.row.f').click();
    ok(none() && !asked.some(a => a.startsWith('POST')), 'and does nothing');
    await p.waitForTimeout(100);
    held.splice(0).forEach(go => go());
    held = null;
    await settled();
    ok((await label()) === 'Yes, remove it and keep my settings' && !(await dimmed()), 'the same answer: it counts again, on the same row');
    fs.writeFileSync(CHOICE, home.STOCK);
    await back();
    await settled();
    ok(await comparison(), 'another Home: back to the comparison');
    await said('What is there has changed');
    await shot('Changed');
    await key('Enter');
    ok((await label()) === 'Uninstall' && none(), 'where OK only goes back');
    fs.writeFileSync(CHOICE, 'com.ecklf.luma');
    for (const row of [KEEP, ALL]) {
      await confirm(row);
      fs.writeFileSync(CHOICE, home.CALM);
      await key('Enter');
      await said('What is there has changed. Nothing was removed.');
      await settled();
      ok((await comparison()) && /Home afterwards: Classic/.test(await info()) && none(), row + ': a change nobody saw is refused');
      fs.writeFileSync(CHOICE, 'com.ecklf.luma');
      await confirm(row);
      mode = 'silent';
      await back();
      await settled();
      ok((await comparison()) && none(), row + ': no answer: back to the comparison');
      mode = 'real';
      await confirm(row);
      mode = 'silent';
      await key('Enter');
      await said('The service did not answer');
      await settled();
      ok((await comparison()) && none(), row + ': no answer to OK: the same');
      mode = 'real';
    }
    // the service comes back while nobody does anything
    mode = 'silent';
    await open();
    mode = 'real';
    await p.waitForFunction(() => removal.seen);
    await key('ArrowDown');
    ok(!(await dimmed()), 'the service is back: keeping is offered without another key');
    mode = 'silent';
    await confirm(ALL);
    mode = 'real';
    await p.waitForFunction(() => view === 'removal');
    ok((await comparison()) && none(), 'and a question that was asked without a comparison is asked again with one');
    // two answers, the older one last
    await confirm(KEEP);
    held = [];
    await back();
    await p.waitForTimeout(100);
    fs.writeFileSync(CHOICE, home.STOCK);
    await back();
    await p.waitForTimeout(100);
    ok(held.length === 2, 'two answers are on their way');
    held.reverse().forEach(go => go());
    held = null;
    await settled();
    await p.waitForTimeout(100);
    ok((await comparison()) && /Home afterwards: LG’s Home/.test(await info()), 'the late answer of before does not count');
    fs.writeFileSync(CHOICE, 'com.ecklf.luma');
    await confirm(KEEP);
    held = [];
    await back();
    await key('Escape');
    ok((await p.evaluate(() => view)) === 'removal', 'Back works while the page waits');
    held.forEach(go => go());
    held = null;
    ok(none(), 'nothing was started by any of that');

    // ---- and the real thing, with the script's own option. However often and with whatever OK is pressed: once
    asked.length = 0;
    for (const [row, how] of [
      [KEEP, /uninstall\.sh --keep-config >>/],
      [ALL, /uninstall\.sh >>/],
    ]) {
      await confirm(row);
      await p.evaluate(() => {
        const row = document.querySelector('.row.f');
        for (let i = 0; i < 5; i++) document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 13, repeat: i > 0, bubbles: true }));
        row.click();
        document.querySelector('.row.f').click();
      });
      await key('Enter', 'Enter');
      await said('Removal requested. The TV will restart when removal finishes.');
      await key('Enter');
      ok(started.length === 1 && how.test(started.pop()), row + ': one request');
      ok((await label()).startsWith('Yes') && (await dimmed()) === 1, 'and Yes is done');
      if (row === KEEP) await shot('Requested');
      await open();
      ok(/already running/.test(await info()) && (await p.locator('.row.dim').count()) === 2, 'while it runs neither can start');
      ended();
      await open();
      ok((await p.locator('.row.dim').count()) === 0, 'one that gave up can be tried again');
    }
    ok(asked.filter(a => a.startsWith('POST')).length === 2, 'two requests in all');
    await confirm(KEEP);
    await key('Enter');
    await said('Removal requested.');
    ended();
    await said('The removal stopped. The reason is in');
    ok(await comparison(), 'and the page says when it gave up');
    started.length = 0;
    // another page asked first
    await confirm(KEEP);
    await p.evaluate(url => fetch(url + '/api/manager/uninstall', { method: 'POST', body: '{}' }), url);
    await key('Enter');
    await said('A removal is already running.');
    ok(
      started.length === 1 && !/--keep/.test(started.pop()) && (await comparison()),
      'a second request beside a running one starts nothing'
    );
    ended();
    errors.splice(0, errors.length, ...errors.filter(e => !/40[459]|ERR_EMPTY_RESPONSE|ERR_CONNECTION/.test(e))); // the refusals above
    ok(!errors.length, 'no errors in the page' + errors.map(e => '\n  ' + e).join(''));
  } finally {
    await browser.close();
    server.close();
  }
});
