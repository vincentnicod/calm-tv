// The "At home" panel (picker/app) in a real browser, with the service's own part and a made-up Home Assistant: what it shows, the keys,
// a change that Home Assistant does not carry out, no answer, and five languages. Nothing leaves this computer.
//   CHROME=/path/to/browser node tools/house-check.mjs      C4_SHOTS=folder keeps pictures
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
const require = createRequire(import.meta.url);
const { ok, req, run, serve, memoryConfig } = require('./test/lib');
const web = req('web'),
  made = require('./test/ha');
const status = require('./test/golden/api.json')['manager status'].body;
const root = path.join(import.meta.dirname, '..');

run(async () => {
  const errors = [],
    opened = [],
    ha = made.create(),
    house = await serve(ha.handle);
  const config = memoryConfig({ options: { switchMore: true }, voice: { ha: { url: house.url, token: made.TOKEN } } });
  const f = {},
    ctx = {
      config,
      feature: n => f[n],
      luna: async uri => (/listApps/.test(uri) ? { apps: [] } : { returnValue: true, appId: 'com.webos.app.home' }),
    };
  f.quick = { open: async panel => (opened.push(panel), { returnValue: true }) };
  for (const name of ['voice', 'apps', 'house', 'actions']) f[name] = req(name).create(ctx);
  const { url, server } = await serve(async (request, res) => {
    const u = request.url.split('?')[0];
    if (u === '/picker') {
      res.writeHead(200, { 'content-type': 'text/html;charset=UTF-8' });
      return res.end(fs.readFileSync(path.join(root, 'picker/app/index.html'), 'utf8').replaceAll('http://127.0.0.1:8765', url));
    }
    if (u === '/manager') {
      res.writeHead(200, { 'content-type': 'text/html;charset=UTF-8' });
      return res.end(fs.readFileSync(path.join(root, 'manager/app/index.html'), 'utf8').replaceAll('http://127.0.0.1:8765', url));
    }
    if (u === '/api/manager/status') return web.json(res, status);
    request.setEncoding('utf8');
    if (u.startsWith('/api/voice/')) return f.voice.handle(request, res, u, web.body);
    for (const feature of [f.apps, f.house, f.actions])
      if (feature.paths.includes(u)) {
        return feature.handle(request, res, u, web.body);
      }
    return web.json(res, {});
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
  const open = async (locale, params = { panel: 'house', ondemand: true }) => {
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
    else if (params.panel === 'house') await p.waitForFunction(v => hs.data && (v || !hs.data.wait), ha.how === 'silent');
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
  const row = (p, i) => p.locator('#qs .qr').nth(i).innerText();
  const foot = p => p.locator('.qf').innerText();
  const until = async (what, good) => {
    for (let i = 0; i < 300; i++) {
      if (await good()) return ok(true, what);
      await new Promise(r => setTimeout(r, 20));
    }
    ok(false, what);
  };
  try {
    let p = await open('en-GB', { panel: 'switch', ondemand: true });
    ok((await p.locator('.more').count()) === 3, 'Switch has no shortcut before something is chosen');
    await p.close();
    p = await open('en-GB');
    ok(/Nothing chosen yet/.test(await foot(p)) && !(await p.locator('#qs .qr').count()), 'the panel says what to do first');
    await shot(p, 'HouseEmpty');
    await keys(p, 'ArrowDown', 'Enter', 'ArrowRight');
    ok(!ha.heard.length, 'and its keys do nothing');
    await p.close();

    for (const id of ['light.lamp', 'climate.living', 'switch.coffee', 'binary_sensor.door', 'scene.film'])
      await f.house.edit({ do: 'add', id, name: id }, 'test');
    p = await open('en-GB', { panel: 'switch', ondemand: true });
    ok((await p.locator('.more').allInnerTexts()).join() === 'Inputs,Quick settings,Network,At home', 'now Switch has it');
    await shot(p, 'HouseSwitch');
    await keys(p, 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter');
    await p.waitForFunction(() => view === 'house' && hs.data);
    ok((await row(p, 0)).replace('\n', '|') === 'Floor lamp|On · 50 %', 'a lamp says how bright it is');
    ok((await row(p, 1)).replace('\n', '|') === 'Living room · now 20.4°|21°', 'the heating says what it is and what it should be');
    ok(/Closed|Open/.test(await row(p, 3)) && /Run/.test(await row(p, 4)), 'a door and a scene');
    await shot(p, 'House');

    // several presses are one change
    await keys(p, 'ArrowRight', 'ArrowRight', 'ArrowRight');
    ok(/On · 80 %/.test(await row(p, 0)) && !ha.heard.length, 'Right shows at once and waits for the last press');
    await until('one change is sent', () => ha.heard.length === 1 && ha.heard[0][1].brightness_pct === 80);
    await p.waitForFunction(() => !hBusy());
    ok(/On · 80 %/.test(await row(p, 0)), 'Home Assistant says the same');
    await keys(p, 'Enter');
    await until('OK switches it off', () => ha.states['light.lamp'].state === 'off');
    await p.waitForFunction(() => !hBusy());
    await keys(p, 'ArrowLeft');
    ok(!(await p.evaluate(() => hBusy())), 'Left on a lamp that is off does nothing');
    await keys(p, 'ArrowDown', 'ArrowRight');
    await until('half a degree more', () => ha.states['climate.living'].attributes.temperature === 21.5);
    ha.heard = [];
    await keys(p, 'Enter', 'ArrowDown', 'ArrowDown', 'Enter', 'ArrowRight');
    ok(!ha.heard.length, 'the heating and a door have no OK');
    await keys(p, 'ArrowDown', 'Enter');
    await until('one OK runs a scene, once', () => ha.heard.length === 1 && ha.heard[0][0] === 'scene.turn_on');
    await until('and says so', async () => /Sent/.test(await foot(p)));

    // said yes and did nothing
    ha.how = 'deaf';
    await keys(p, 'ArrowUp', 'ArrowUp', 'Enter');
    ok(/On/.test(await row(p, 2)), 'a change shows at once');
    await p.waitForFunction(() => /did not change/.test(document.querySelector('.qf').textContent), null, { timeout: 15000 });
    ok(/Off/.test(await row(p, 2)), 'one that does not happen is taken back and said');
    ha.how = 'ok';
    ha.token = 'x';
    await p.waitForFunction(() => /refused the access token/.test(document.querySelector('.qf').textContent));
    ha.token = made.TOKEN;
    ha.how = 'broken';
    await p.waitForFunction(() => /does not answer/.test(document.querySelector('.qf').textContent));
    ok(/Not available/.test(await row(p, 2)), 'without an answer nothing old is shown as if it were true');
    ha.heard = [];
    await keys(p, 'Enter');
    ok(!(await p.evaluate(() => hBusy())), 'and nothing is sent');
    ha.how = 'ok';
    await p.waitForFunction(() => hs.data.state === 'ok');
    await keys(p, 'ArrowUp', 'ArrowUp', 'ArrowRight', 'Escape');
    ok(await p.evaluate(() => !shown), 'Back closes it');
    await until('a change on its way is still sent', () => ha.heard.length === 1 && ha.heard[0][1].entity_id === 'light.lamp');
    await p.close();

    p = await open('en-GB');
    ha.heard = [];
    await p.locator('#qs .qr').nth(2).click();
    await until('the pointer works too', () => ha.heard.length === 1 && ha.heard[0][0] === 'switch.turn_on');
    await p.close();

    // things that never say how they are, readings, and a script
    Object.assign(ha.states, JSON.parse(JSON.stringify(made.ODD)));
    ha.states['sensor.washing'].state = new Date(new Date().setHours(18, 40, 0, 0)).toISOString();
    const before = JSON.stringify(config.get().house),
      choose = ids => config.update('test', c => void (c.house = ids.map(id => ({ id, name: 'Name of ' + id }))));
    choose([
      'cover.radio',
      'climate.off',
      'climate.range',
      'sensor.long',
      'sensor.washing',
      'binary_sensor.leak',
      'binary_sensor.garden',
      'script.blinds',
    ]);
    p = await open('en-GB');
    await p.waitForFunction(() => !hs.data.wait);
    const says = [];
    for (let i = 0; i < 8; i++) says.push((await row(p, i)).split('\n')[1]);
    ok(says.join('|') === 'Unknown|Off|19–24°|21.4 °C|18:40|Wet|Clear|Run', 'said as a person would: ' + says.join(' | '));
    ok(/position is not known/.test(await foot(p)), 'and how to move a blind that never answers');
    await shot(p, 'HouseOdd');
    ha.heard = [];
    await keys(p, 'Enter');
    await until('OK stops it', () => ha.heard.length === 1 && ha.heard[0][0] === 'cover.stop_cover');
    ha.states['cover.radio'].state = 'unknown';
    ha.heard = [];
    ha.slow = true;
    for (let i = 0; i < 12; i++) {
      await p.keyboard.down('ArrowRight');
      await p.waitForTimeout(50);
    }
    await p.keyboard.up('ArrowRight');
    ok(ha.heard.length === 1 && ha.heard[0][0] === 'cover.open_cover', 'Right held opens it with one request');
    await p.waitForFunction(() => /Opening/.test(document.querySelector('#qs .qv').textContent));
    // it stays while the blind moves, and goes when that is over. The clock of the page is moved, not waited for
    await p.evaluate(() => {
      const real = Date.now;
      hs.late = 0;
      Date.now = () => real() + hs.late;
      hIdle(300);
    });
    await p.waitForTimeout(700);
    ok(await p.evaluate(() => shown), 'the panel stays while a blind moves');
    await p.evaluate(() => {
      hs.late = 121000;
      hIdle(100);
    });
    await until('but not for ever', () => p.evaluate(() => !shown));
    ha.slow = false;
    ha.states['cover.radio'].state = 'unknown';
    await p.close();
    p = await open('en-GB');
    await p.waitForFunction(() => !hs.data.wait);
    ha.heard = [];
    await keys(p, 'ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowRight');
    await until('both temperatures move, and a heating that is off does not', () => ha.heard.length > 0);
    ok(
      JSON.stringify(ha.heard) ===
        '[["climate.set_temperature",{"entity_id":"climate.range","target_temp_low":19.5,"target_temp_high":24.5}]]',
      'by half a degree'
    );
    ha.heard = [];
    for (let i = 0; i < 5; i++) await keys(p, 'ArrowDown');
    await keys(p, 'Enter');
    ok(/OK again/.test(await foot(p)) && !ha.heard.length, 'a script asks for a second OK');
    await keys(p, 'ArrowUp', 'ArrowDown', 'Enter');
    ok(!ha.heard.length, 'moving away forgets the first');
    await keys(p, 'Enter');
    await until('the second one runs it, once', () => ha.heard.length === 1 && ha.heard[0][0] === 'script.turn_on');
    // an error is gone when it is over
    ha.how = 'broken';
    await p.waitForFunction(() => /does not answer/.test(document.querySelector('.qf').textContent));
    ha.how = 'ok';
    await until('the error goes when Home Assistant answers again', async () => /OK to switch/.test(await foot(p)));
    await p.close();
    // Home Assistant is slow: the names at once, and nothing can be pressed yet
    ha.how = 'silent';
    ha.heard = [];
    const from = Date.now();
    p = await open('en-GB');
    ok(
      (await p.locator('#qs .qr').count()) === 8 && /Name of cover/.test(await row(p, 0)) && /…/.test(await row(p, 0)),
      'the names are there at once'
    );
    await shot(p, 'HouseWaiting');
    await keys(p, 'Enter', 'ArrowRight');
    ok(!ha.heard.length && Date.now() - from < 3000, 'and nothing is sent before anybody knows more');
    ha.how = 'ok';
    await p.close();
    config.update('test', c => void (c.house = JSON.parse(before)));

    // blinds and speakers
    for (const id of ['climate.living', 'switch.coffee', 'binary_sensor.door', 'scene.film'])
      await f.house.edit({ do: 'drop', id }, 'test');
    for (const id of ['cover.shutter', 'cover.awning', 'media_player.kitchen', 'media_player.radio'])
      await f.house.edit({ do: 'add', id, name: id }, 'test');
    p = await open('en-GB');
    ok((await row(p, 1)).replace('\n', '|') === 'Bedroom shutter|Open · 60 %', 'a shutter says how far it is open');
    ok(
      /Closed$/.test(await row(p, 2)) && /Playing · 33 %/.test(await row(p, 3)) && /Off$/.test(await row(p, 4)),
      'an awning, a speaker, a radio'
    );
    await shot(p, 'HouseMore');
    ha.heard = [];
    await keys(p, 'ArrowDown', 'ArrowLeft', 'ArrowLeft');
    await until('Left lowers the shutter', () => ha.states['cover.shutter'].attributes.current_position === 40);
    ok(ha.heard.length === 1, 'with one request');
    ha.slow = true;
    await keys(p, 'ArrowDown', 'ArrowRight');
    await p.waitForFunction(() => /Opening/.test(document.querySelectorAll('#qs .qr')[2].innerText) && !hBusy());
    ok(true, 'an awning without positions opens with Right, and says that it is on its way');
    ha.heard = [];
    await keys(p, 'Enter');
    await until('OK stops it on its way', () => ha.heard.length === 1 && ha.heard[0][0] === 'cover.stop_cover');
    ha.slow = false;
    ha.heard = [];
    await keys(p, 'ArrowDown', 'ArrowLeft', 'Enter');
    ok(/Paused/.test(await row(p, 3)), 'quieter, and paused right after');
    await until(
      'both are sent',
      () =>
        ha.heard
          .map(x => x[0].split('.')[1])
          .sort()
          .join() === 'media_pause,volume_set'
    );
    await keys(p, 'ArrowDown', 'Enter');
    ok(/On$/.test(await row(p, 4)), 'a radio that was off is switched on');
    await p.waitForFunction(() => !hBusy());
    ok(/Ready$/.test(await row(p, 4)) && !/did not change/.test(await foot(p)), 'and is ready: that counts as done');
    await p.close();

    // a name is a name, whatever is in it; and eight long ones fit
    ha.states['light.lamp'].attributes.friendly_name = '<img src=x onerror=alert(1)>';
    for (const id of ['climate.living', 'scene.film', 'light.hall']) await f.house.edit({ do: 'add', id, name: id }, 'test');
    for (const l of ['en-GB', 'de-DE', 'fr-FR', 'nl-NL', 'es-ES']) {
      p = await open(l);
      const bad = await p.evaluate(() => {
        const box = document.querySelector('#qs').getBoundingClientRect(),
          cut = [...document.querySelectorAll('.ql,.qv')].filter(e => e.scrollWidth > e.clientWidth).map(e => e.textContent);
        return { low: box.bottom > 1080 - 40, cut, html: document.querySelectorAll('#qs img').length };
      });
      ok((await p.locator('#qs .qr').count()) === 8 && !bad.low && !bad.cut.length && !bad.html, l + ': eight things fit ' + bad.cut);
      if (l !== 'nl-NL') await shot(p, 'House-' + l);
      await p.close();
      p = await open(l, { panel: 'switch', ondemand: true });
      const wide = await p.evaluate(() => {
        const b = [...document.querySelectorAll('#under > *, #switchHint')].map(e => e.getBoundingClientRect());
        return b.some((x, i) => (i && x.left < b[i - 1].right) || x.right > 1920 - 90 || x.height > 80);
      });
      ok(!wide, l + ': four shortcuts fit on Switch');
      if (wide) await shot(p, 'Wide-' + l);
      await p.close();
    }
    // a named action from a button of the remote: its steps over what is on, and nothing before the OK
    const set = o => f.actions.set(Object.assign({ id: '0123456789ab', name: 'Evening', steps }, o)).actions[0];
    const steps = [
      { do: 'ha', id: 'scene.film', name: 'Film night' },
      { do: 'ha', id: 'script.blinds', name: 'Blinds' },
    ];
    let act = set({});
    ha.heard = [];
    ha.states['script.blinds'] = { state: 'off', attributes: { friendly_name: 'Blinds' } };
    const ask = async (l, more) => {
      p = await open(l, Object.assign({ panel: 'act', act: act.id, ondemand: true }, more));
      await until(l + ': it was read', async () => (await foot(p)) !== '…');
    };
    for (const l of ['en-GB', 'de-DE', 'fr-FR', 'nl-NL', 'es-ES']) {
      await ask(l);
      ok((await p.locator('.as').count()) === 2 && !/undefined/.test(await p.locator('#qs').innerText()), l + ': the steps are shown');
      if (l !== 'es-ES') await p.close();
    }
    await keys(p, 'Escape');
    ok((await p.evaluate(() => !shown)) && !ha.heard.length, 'Back does nothing but close');
    await p.close();
    await ask('en-GB');
    ok(
      /^Evening\s+Run\s+1\. Scene: Film night\s+2\. Script: Blinds\s+OK to run/.test(await p.locator('#qs').innerText()),
      'what it would do'
    );
    await shot(p, 'Action');
    // it is changed on the phone meanwhile
    act = set({ steps: steps.slice(0, 1) });
    await keys(p, 'Enter');
    await until('changed meanwhile: shown again', async () => /It was changed/.test(await foot(p)));
    ok(!ha.heard.length && (await p.locator('.as').count()) === 1, 'and nothing was done');
    await keys(p, 'Enter');
    await until('OK runs it and closes the panel', async () => ha.heard.length === 1 && (await p.evaluate(() => !shown)));
    await p.close();
    await ask('en-GB', { step: 2 });
    ok(/Step 2 did not work/.test(await foot(p)), 'what went wrong is said');
    await p.close();
    f.actions.drop(act.id);
    await ask('en-GB');
    ok(/was removed/.test(await foot(p)) && !(await p.locator('#qs .qr').count()), 'a removed one has nothing to press');
    await keys(p, 'Enter');
    ok(ha.heard.length === 1, 'and does nothing');
    await p.close();

    // the one place for it in the manager
    p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    p.setDefaultTimeout(6000);
    p.on('pageerror', e => errors.push(e.message));
    await p.route('**/*', r => (new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort()));
    await p.addInitScript(() => void (window.webOSSystem = { launchParams: '{}', hide() {} }));
    await p.goto(url + '/manager');
    await p.waitForFunction(() => rows.length > 10);
    const go = text => p.locator('.row', { hasText: text }).first().click();
    await go('Home Assistant');
    await p.waitForFunction(() => view === 'house');
    ok(/8 things/.test(await p.locator('#list, .rows, body').first().innerText()), 'the manager says how many things there are');
    await shot(p, 'HouseManager');
    await go('Connection');
    await p.locator('#banner', { hasText: 'Connected to Made-up home' }).waitFor();
    ok(true, 'and tests the connection');
    await go('At home panel');
    await until('and opens the panel', () => opened.join() === 'house');
    await go('Disconnect');
    await p.locator('#banner', { hasText: 'OK again' }).waitFor();
    ok(!!config.get().voice.ha.token, 'one OK does not disconnect');
    await go('Disconnect');
    await p.locator('#banner', { hasText: 'is disconnected' }).waitFor();
    ok(!config.get().voice.ha.token && !config.get().voice.ha.url, 'the second forgets the address and the token');
    ok((await p.locator('.row', { hasText: 'not connected' }).count()) === 1, 'and the row says so');
    await p.close();
    ok(!errors.length, 'no page errors ' + errors.join(', '));
  } finally {
    await browser.close();
    server.close();
    house.server.close();
  }
});
