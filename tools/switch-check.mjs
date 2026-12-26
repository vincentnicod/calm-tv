// The Switch overlay (picker/app) in a real browser, against the service's own parts and a simulated TV: unchanged without its shortcuts,
// and with them Inputs, Quick settings and Network, in five languages. Nothing leaves this computer.
//   CHROME=/path/to/browser node tools/switch-check.mjs      C4_SHOTS=folder keeps pictures
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
const require = createRequire(import.meta.url);
const { ok, req, run, serve, memoryConfig } = require('./test/lib');
const web = req('web');
const root = path.join(import.meta.dirname, '..');

run(async () => {
  const errors = [],
    launches = [],
    set = [];
  let front = 'com.webos.app.home',
    online = 'yes',
    refuse = false;
  const list = ['film', 'news', 'songs', 'kids'].map(id => ({ id, title: 'The ' + id + ' app' }));
  const values = { pictureMode: ['cinema', 'normal', 'vivid'], soundMode: ['standard', 'movie'], sleepTimer: ['off', '30', '60'] };
  const now = { pictureMode: 'cinema', soundMode: 'standard', sleepTimer: 'off' };
  const luna = async (uri, p) => {
    const m = uri.split('/').pop();
    if (m === 'getForegroundAppInfo') return { returnValue: true, appId: front };
    if (m === 'running') return { running: [] };
    if (m === 'listApps') return { apps: list };
    if (m === 'getAllInputStatus') return { devices: [{ label: 'Console', appId: 'com.webos.app.hdmi1', port: 1, hdmiPlugIn: true }] };
    if (m === 'getSystemSettings') return { returnValue: true, settings: { [p.keys[0]]: now[p.keys[0]] } };
    if (m === 'getSystemSettingDesc')
      return {
        returnValue: true,
        results: [{ values: { arrayExt: values[p.keys[0]].map(value => ({ value, active: true, visible: true })) } }],
      };
    if (m === 'setSystemSettings') {
      set.push(p.settings);
      Object.assign(now, p.settings);
      return { returnValue: true };
    }
    if (m === 'getstatus')
      return {
        returnValue: true,
        wired: { state: 'disconnected' },
        wifi: { state: 'connected', ssid: 'Made-up network', onInternet: online },
      };
    if (m === 'launch') {
      launches.push(p);
      return { returnValue: true };
    }
    return { returnValue: false };
  };
  const config = memoryConfig({ dock: ['film', 'news'] });
  const vpn = { on: false, state: 'off', server: 'z', servers: [{ id: 'z', name: 'Zurich', cc: 'ch' }] };
  const f = {},
    ctx = { config, luna, feature: n => f[n] };
  f.vpn = {
    status: async () => vpn,
    turn: async on => {
      if (refuse) throw new Error('made up');
      vpn.on = on;
      vpn.state = on ? 'connected' : 'off';
    },
  };
  for (const name of ['apps', 'quick', 'network']) f[name] = req(name).create(ctx);
  const { url, server } = await serve(async (request, res) => {
    const u = request.url.split('?')[0];
    if (u === '/picker') {
      res.writeHead(200, { 'content-type': 'text/html;charset=UTF-8' });
      return res.end(fs.readFileSync(path.join(root, 'picker/app/index.html'), 'utf8').replaceAll('http://127.0.0.1:8765', url));
    }
    for (const feature of [f.apps, f.quick, f.network])
      if (feature.paths.includes(u)) {
        request.setEncoding('utf8');
        return feature.handle(request, res, u, web.body);
      }
    return web.json(res, {});
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
  const open = async (locale, params = { panel: 'switch', ondemand: true }) => {
    const p = await browser.newPage({ viewport: { width: 1920, height: 1080 }, locale });
    p.setDefaultTimeout(6000);
    p.on('pageerror', e => errors.push(e.message));
    await p.route('**/*', r => (new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort()));
    await p.addInitScript(v => {
      window.hidden = 0;
      window.webOSSystem = { launchParams: JSON.stringify(v), hide: () => window.hidden++ };
      window.close = () => {};
    }, params);
    await p.goto(url + '/picker');
    if (params.panel === 'switch') await p.waitForFunction(() => window.dest && !dest.busy);
    return p;
  };
  const shot = async (p, name) => {
    if (!process.env.C4_SHOTS) return;
    fs.mkdirSync(process.env.C4_SHOTS, { recursive: true });
    await p.waitForTimeout(250);
    await p.evaluate(() => (document.documentElement.style.background = '#456'));
    await p.screenshot({ path: path.join(process.env.C4_SHOTS, name + '.png') });
  };
  const keys = async (p, ...k) => {
    for (const x of k) await p.keyboard.press(x);
  };
  const at = p => p.evaluate(() => dest && dest.i);
  try {
    for (const id of ['film', 'news', 'songs', 'kids']) {
      front = id;
      await f.apps.handle({ method: 'GET', url: '/api/foreground' }, { writeHead() {}, end() {} }, '/api/foreground', web.body);
    }
    let p = await open('en-GB');
    ok(
      (await p.locator('.more').count()) === 0 && (await p.locator('#strip > *').count()) === 3,
      'without the option Switch has its three apps and Find'
    );
    await keys(p, 'ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowLeft');
    ok((await at(p)) === -1, 'and the arrows stay on Find');
    await shot(p, 'SwitchPlain');
    await p.close();

    config.update('test', c => void (c.options = { switchMore: true }));
    p = await open('en-GB');
    ok(
      (await p.locator('.more').allInnerTexts()).join() === 'Inputs,Quick settings,Network',
      'with it there are three shortcuts beside Find'
    );
    ok((await at(p)) === 0, 'the previous app still has the focus: OK goes back to it as before');
    await keys(p, 'ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight');
    ok((await at(p)) === -4, 'the arrows walk along them and stop at the end');
    await shot(p, 'SwitchMore');
    await keys(p, 'ArrowUp');
    ok((await at(p)) === 1, 'Up goes back to the app it came from');
    await keys(p, 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter');
    await p.waitForFunction(() => view === 'network' && n.data);
    ok(launches.length === 0, 'opening a panel launches nothing');
    const text = await p.locator('#qs').innerText();
    ok(/Wi-Fi · online/.test(text) && /Made-up network/.test(text) && /VPN · Zurich/.test(text), 'Network says how the TV is connected');
    await shot(p, 'Network');
    await keys(p, 'ArrowDown', 'Enter');
    await p.waitForFunction(() => !n.busy && n.data.vpn.on);
    ok(vpn.on && /\bOn\b/.test(await p.locator('#qs').innerText()), 'OK turns the VPN on');
    refuse = true;
    online = 'no';
    await keys(p, 'Enter');
    await p.waitForFunction(() => /did not take it/.test(document.querySelector('.qf').textContent));
    ok(vpn.on && (await p.evaluate(() => n.want === null)), 'a refusal is said and the old state stays');
    refuse = false;
    await p.waitForFunction(() => /no internet/.test(document.querySelector('#qs').innerText));
    ok(true, 'a lost connection is noticed while the panel is open');
    await keys(p, 'ArrowDown', 'Enter');
    await p.waitForFunction(() => window.hidden > 0);
    ok(launches.length === 1 && launches[0].id === 'com.palm.app.settings', 'the last row opens LG’s settings once');
    await p.close();

    p = await open('en-GB');
    await keys(p, 'ArrowDown', 'ArrowRight', 'ArrowRight', 'Enter');
    await p.waitForFunction(() => view === 'quick' && q.data);
    await keys(p, 'ArrowRight');
    await p.waitForFunction(() => q.data.picture.value === 'normal' && !qBusy());
    ok(set.length === 1 && set[0].pictureMode === 'normal', 'Quick settings works from Switch as before');
    await keys(p, 'Escape');
    ok(await p.evaluate(() => !shown), 'Back closes it');
    await p.close();

    p = await open('en-GB');
    await p.locator('.more').first().click();
    await p.waitForFunction(() => view === 'inputs' && inputs.length > 1);
    ok((await p.locator('#inputs').innerText()).includes('Console'), 'Inputs opens with the pointer too');
    await p.close();

    vpn.servers = [];
    p = await open('en-GB', { panel: 'network', ondemand: true });
    await p.waitForFunction(() => n.data);
    ok((await p.locator('#qs .qr').count()) === 2, 'without a server there is no VPN row');
    await p.close();
    vpn.servers = [{ id: 'z', name: 'Zurich', cc: 'ch' }];

    for (const l of ['en-GB', 'de-CH', 'fr-CH', 'nl-NL', 'es-ES']) {
      p = await open(l);
      const wide = await p.evaluate(() => {
        const box = [...document.querySelectorAll('#under > *, #switchHint')].map(e => e.getBoundingClientRect());
        return box.some((b, i) => (i && b.left < box[i - 1].right) || b.right > 1920 - 90) || box.some(b => b.height > 80);
      });
      await keys(p, 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter');
      await p.waitForFunction(() => view === 'network' && n.data);
      const cut = await p.evaluate(() =>
        [...document.querySelectorAll('.ql,.qv,.qf')].filter(e => e.scrollWidth > e.clientWidth).map(e => e.textContent)
      );
      ok(!wide && !cut.length, l + ': the shortcuts and the panel fit ' + cut.join(' | '));
      await p.close();
    }
    ok(!errors.length, 'no page errors ' + errors.join(', '));
  } finally {
    await browser.close();
    server.close();
  }
});
