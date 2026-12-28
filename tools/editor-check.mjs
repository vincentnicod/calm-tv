// Edit Home's settings on the paired device's real page, with the real service parts: change, preview, undo, save, a clash with the TV.
// CHROME=/path/to/chrome node tools/editor-check.mjs (Node 22+). Loopback only, made-up apps.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
const require = createRequire(import.meta.url);
const { ok, run, call, req, memoryConfig, tmp } = require('./test/lib.js');
const shots = process.env.C4_SHOTS;
run(async () => {
  process.env.CALMTV_NATIVE_INFO = path.join(tmp, 'native.json');
  fs.writeFileSync(process.env.CALMTV_NATIVE_INFO, '{}');
  const config = memoryConfig({ dock: ['film', 'news'], options: { liveTv: true }, remap: { 104: 'film', 400: 'news' } }),
    f = {
      manager: { setOptions: async o => void config.update('manager', c => void Object.assign(c.options, o)) },
    };
  const apps = ['Film', 'News', 'Music', 'Sport with a very long name that never ends'].map(t => ({
    id: t.split(' ')[0].toLowerCase(),
    title: t,
  }));
  const ctx = {
    config,
    phoneTest: true,
    noStartup: true,
    version: 'test',
    feature: n => f[n],
    luna: async uri =>
      ({
        listApps: { apps },
        getForegroundAppInfo: { returnValue: true, appId: 'com.calmtv.manager' },
        getAllInputStatus: { devices: [{ appId: 'com.webos.app.hdmi2', label: 'Console', port: 2, hdmiPlugIn: true }] },
      })[uri.split('/').pop()] || { returnValue: true },
  };
  ctx.inputhook = { ...req('inputhook'), ensure() {} };
  ctx.profile = { get: () => ({ pickerMode: 'overlay' }) };
  for (const name of ['apps', 'theme', 'native', 'inputkey', 'presses', 'actions', 'house', 'phone']) f[name] = req(name).create(ctx);
  const post = b => call(f.phone, '/api/phone', 'POST', b).then(r => r.j);
  // Home on the TV, as far as the service sees it
  const home = { said: [], asking: true };
  // Search only this run's disposable helper stores. Never print the markers.
  const confined = (marker, expected) => {
    const files = fs.readdirSync(tmp, { recursive: true }).filter(name => {
      const file = path.join(tmp, name);
      return fs.lstatSync(file).isFile() && fs.readFileSync(file).includes(marker);
    });
    return (
      !JSON.stringify(home.said).includes(marker) &&
      (expected ? files.length === 1 && path.join(tmp, files[0]) === path.join(req('paths').NATIVE, expected) : !files.length)
    );
  };
  (async function listen() {
    while (home.asking) {
      const r = await new Promise(resolve => {
        const res = { setHeader() {}, once() {}, writeHead() {}, end: t => resolve(JSON.parse(t)) };
        f.native.handle({ url: '/api/native/wait' }, res, '/api/native/wait');
      });
      home.said.push(r);
    }
  })();
  const until = async (what, good) => {
    for (let i = 0; i < 200; i++) {
      if (good()) return;
      await new Promise(r => setTimeout(r, 20));
    }
    throw new Error('never: ' + what);
  };
  const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true, args: ['--no-sandbox'] });
  const errors = [];
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true });
    p.setDefaultTimeout(6000);
    p.on('pageerror', e => (console.log('page error ' + e.message), errors.push(e.message)));
    await p.goto((await post({ op: 'pair' })).url);
    await p.locator('#pair').click();
    let asked = {};
    await until('the request', () => (post({ op: '' }), call(f.phone, '/api/phone').then(r => (asked = r.j)), !!asked.confirmation));
    const { device } = await post({ op: 'approve', confirmation: asked.confirmation });
    await p.locator('#remote').waitFor();
    ok(!(await p.locator('#open').isVisible()), 'without the permission nothing can be edited');
    await post({ op: 'device', id: device, permissions: ['navigate', 'settings'] });
    await p.reload();
    await p.locator('#open').click();
    await p.locator('#edock .item').first().waitFor();
    const dock = () => p.locator('#edock .item span').allTextContents();
    ok((await dock()).join() === 'Film,News' && (await p.locator('#save').isDisabled()), 'the editor opens with what Home has');
    for (const [width, height] of [
      [320, 568],
      [1280, 800],
      [390, 844],
    ]) {
      await p.setViewportSize({ width, height });
      const wrong = await p.evaluate(() => [
        ...(document.documentElement.scrollWidth > innerWidth ? ['sideways'] : []),
        ...[...document.querySelectorAll('#edit button, #edit select, #edit input')]
          .filter(e => {
            const r = e.getBoundingClientRect();
            return r.width && (r.height < 44 || r.width < 44 || r.right > innerWidth || r.left < 0);
          })
          .map(e => e.id || e.textContent),
      ]);
      ok(!wrong.length, width + ' px wide: everything fits and can be tapped ' + wrong.join(', '));
    }
    await p.getByLabel('Film down').click();
    ok((await dock()).join() === 'News,Film', 'the order of the dock changes');
    await p.locator('#eadd').selectOption('music');
    await p.locator('#eapp').selectOption('sport');
    await p.locator('#ename').fill('Sport');
    await p.locator('#eicon').selectOption('sport');
    await p.locator('#ethemes button', { hasText: 'Lin' }).click();
    await p.locator('#ebaradd').selectOption('afilm');
    await p.getByLabel('Clock', { exact: true }).selectOption('12');
    await p.getByLabel('Console among the apps').click();
    ok((await dock()).join() === 'News,Film,Music' && f.native.profile() === null, 'nothing is kept before Save');
    if (shots) await p.screenshot({ path: path.join(shots, 'Editor.png'), fullPage: true });
    await p.locator('#eshow').click();
    await until('the preview', () => home.said.some(r => r.preview && r.preview.theme.id === 'lin'));
    const shown = home.said.find(r => r.preview).preview;
    ok(shown.dock.join() === 'news,film,music' && shown.tiles.sport.icon === 'sport' && shown.clock === '12', 'Home is given the preview');
    ok(f.native.profile() === null, 'which is not kept either');
    home.said.length = 0;
    await p.locator('#ecancel').click();
    await until('the end', () => home.said.some(r => r.preview === null));
    ok(
      (await dock()).join() === 'Film,News' && (await p.locator('#ename').inputValue()) === '',
      'undo brings back what Home has, on both screens'
    );

    await p.getByLabel('Film out of the list').click();
    await p.getByLabel('Button 104 Pressed once', { exact: true }).selectOption('__quick');
    await p.getByLabel('Live TV', { exact: true }).selectOption('');
    await p.locator('#save').click();
    await p.getByText('Saved.', { exact: true }).waitFor();
    ok(
      f.native.profile().config.dock.join() === 'news' && config.get().remap[104] === '__quick' && config.options().liveTv === false,
      'saved: Home, the remote button and Live TV'
    );
    ok(
      home.said.some(r => r.changed === 1),
      'and Home hears of it'
    );

    // the TV changes the dock and the clock while the device edits the dock and the order
    const now = f.native.profile();
    const fromTv = await call(f.native, '/api/native/profile', 'POST', {
      profile: { ...now, revision: 2, config: { ...now.config, dock: ['music'], clock: '24' } },
      base: { revision: now.revision, config: now.config },
    });
    ok(fromTv.j.returnValue === true && fromTv.j.revision === 2, 'the TV’s own change is kept');
    await p.locator('#eadd').selectOption('sport');
    await p.getByLabel('All apps in the order of').selectOption('usage');
    await p.locator('#save').click();
    await p.locator('#clash').waitFor();
    ok(
      (await p.locator('#clash').innerText()).includes('the dock') && f.native.profile().revision === 2,
      'a clash is named and nothing is saved yet'
    );
    if (shots) await p.screenshot({ path: path.join(shots, 'Clash.png') });
    await p.getByText('Keep the TV’s').click();
    await p.getByText('Saved.', { exact: true }).waitFor();
    const last = f.native.profile().config;
    ok(last.dock.join() === 'music' && last.sort === 'usage' && last.clock === '24', 'the TV’s dock and clock, the device’s order');
    ok((await dock()).join() === 'Music', 'the page shows the result');

    // a photo with a place in it, larger than the TV and not 16:9
    const photo = await browser.newPage();
    const jpeg = Buffer.from(
      await photo.evaluate(async () => {
        const c = document.createElement('canvas');
        c.width = 3000;
        c.height = 3000;
        const g = c.getContext('2d');
        for (const [i, colour] of ['#f33', '#3f3', '#33f'].entries()) {
          g.fillStyle = colour;
          g.fillRect(0, i * 1000, 3000, 1000);
        }
        const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
        return [...new Uint8Array(await blob.arrayBuffer())];
      })
    );
    await photo.close();
    const exif = Buffer.from('Exif\0\0made-up-place', 'latin1');
    const tagged = path.join(tmp, 'photo.jpg');
    fs.writeFileSync(tagged, Buffer.concat([jpeg.slice(0, 2), Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif, jpeg.slice(2)]));
    await p.locator('#epicfile').setInputFiles(tagged);
    await p.locator('#ecrop').waitFor();
    const middle = () =>
      p.evaluate(() => [...document.getElementById('ecanvas').getContext('2d').getImageData(960, 540, 1, 1).data].slice(0, 3));
    ok((await middle())[1] > 200, 'the middle of the photo is shown first');
    await p.locator('#ey').fill('100');
    ok((await middle())[2] > 200, 'and can be moved');
    const area = await p.locator('#ecanvas').boundingBox();
    await p.mouse.move(area.x + 50, area.y + 20);
    await p.mouse.down();
    await p.mouse.move(area.x + 50, area.y + 20 + area.height * 3);
    await p.mouse.up();
    ok((await middle())[0] > 200, 'also with a finger');
    if (shots) await p.screenshot({ path: path.join(shots, 'Crop.png') });
    await p.locator('#ecropok').click();
    await p.getByText('The picture is on the TV.').waitFor();
    const gallery = req('gallery'),
      [picture] = gallery.list();
    ok(gallery.read(picture) && !gallery.read(picture).includes('made-up-place'), 'it is on the TV without the place');
    await p.getByLabel('Readable text').selectOption('strong');
    await p.locator('#epics img').evaluate(i => i.complete || new Promise(r => (i.onload = r)));
    ok((await p.locator('#epics img').evaluate(i => i.naturalWidth)) === 1920, 'the page shows what the TV has');
    if (shots) await p.locator('#epics').screenshot({ path: path.join(shots, 'Pictures.png') });
    await p.locator('#save').click();
    await p.getByText('Saved.', { exact: true }).waitFor();
    const set = f.native.profile().config.pictures;
    ok(set.show.join() === picture && set.contrast === 'strong' && set.on, 'saved: Home shows it');
    await p.getByLabel('Picture 1 remove').click();
    ok(gallery.list().length === 1, 'removing asks once more');
    await p.getByLabel('Picture 1 remove').click();
    await p.getByText('no longer on the TV').waitFor();
    ok(!gallery.list().length && !f.native.profile().config.pictures.show.length, 'removed from the TV and from Home');

    // the Wi-Fi for guests
    await p.locator('#egname').fill('Visitors');
    await p.locator('#egpass').fill('short');
    await p.locator('#egok').click();
    await p.getByText('8 to 63').waitFor();
    await p.locator('#egpass').fill('made-up-pass');
    await p.locator('#egok').click();
    await p.getByText('The guest Wi-Fi is on the TV.').waitFor();
    ok(f.native.guest.about().name === 'Visitors' && home.said.some(r => r.guest === true), 'the guest Wi-Fi is kept and Home hears of it');
    ok(!(await p.locator('#egpass').inputValue()) && !(await p.content()).includes('made-up-pass'), 'the page forgets the password');
    await p.locator('#eback').click();
    await p.locator('#open').click();
    await p.locator('#eguestis', { hasText: 'Visitors' }).waitFor();
    ok((await p.locator('#eguestis').innerText()).includes('••••'), 'and is told only that there is one');
    if (shots)
      await p
        .locator('#egname')
        .locator('xpath=..')
        .screenshot({ path: path.join(shots, 'Guest.png') });
    ok(confined('made-up-pass', 'guest.json'), 'guest password stays in the private guest store');
    await p.locator('#egoff').click();
    await p.getByText('no longer on the TV').waitFor();
    ok(f.native.guest.about() === null && confined('made-up-pass'), 'the password is gone after removal');

    // the calendar for the dashboard
    await p.locator('#ecal').fill('http://calendar.example/private-token');
    await p.locator('#ecalok').click();
    await p.getByText('not the address of a calendar').waitFor();
    await p.locator('#ecal').fill('https://calendar.example/private-token/basic.ics');
    await p.locator('#ecalt').selectOption('');
    await p.locator('#ecalok').click();
    await p.getByText('The calendar is on the TV.').waitFor();
    ok(
      f.native.calendar.about().host === 'calendar.example' && !f.native.calendar.about().titles,
      'the calendar is kept, without its titles'
    );
    ok(
      !(await p.locator('#ecal').inputValue()) &&
        !(await p.content()).includes('private-token') &&
        (await p.locator('#ecalis').innerText()).includes('calendar.example'),
      'the page forgets its address and shows whose it is'
    );
    if (shots)
      await p
        .locator('#ecal')
        .locator('xpath=..')
        .screenshot({ path: path.join(shots, 'Calendar.png') });
    ok(confined('private-token', 'calendar.json'), 'the calendar address stays in its private store');
    const notices = home.said.filter(r => r.widgetsChanged).length;
    await p.locator('#ecaloff').click();
    await p.getByText('The calendar is no longer on the TV.').waitFor();
    await until('calendar invalidation', () => home.said.filter(r => r.widgetsChanged).length > notices);
    ok(f.native.calendar.about() === null && confined('private-token'), 'the calendar address is gone and Home has been told');

    // the named actions
    await p.locator('#eactnew').click();
    await p.locator('#eactok').click();
    await p.getByText('needs a name and a step').waitFor();
    await p.locator('#eactname').fill('Movie night');
    await p.locator('#eactha', { hasText: 'Home Assistant' }).waitFor();
    await p.locator('#eactadd').selectOption({ label: 'Screen off, sound on' });
    await p.locator('#eactadd').selectOption({ index: 2 });
    if (shots)
      await p
        .locator('#eactnew')
        .locator('xpath=..')
        .screenshot({ path: path.join(shots, 'Actions.png') });
    await p.locator('#eactok').click();
    await p.getByText('The action is on the TV.').waitFor();
    const acts = f.actions.list();
    ok(acts.length === 1 && !acts[0].ask && acts[0].steps.length === 2, 'a named action with two steps, which runs at once');
    ok(
      home.said.some(r => r.actions && r.actions[0].name === 'Movie night'),
      'and Home hears its name'
    );
    ok((await p.locator('#eacts').innerText()).includes('Runs at once'), 'the page says so');
    await p.getByLabel('Edit Movie night').click();
    await p.locator('#eactask').selectOption('1');
    await p.locator('#eactok').click();
    await until('the choice', () => f.actions.list()[0].ask === true);
    await p.getByLabel('Edit Movie night').click();
    ok((await p.locator('#eactask').inputValue()) === '1', 'it can ask, and that is kept');
    await p.locator('#eactname').fill('Film night');
    await p.getByLabel('Remove step 1').click();
    await p.locator('#eactok').click();
    await p.locator('#eacts', { hasText: 'Film night' }).waitFor();
    ok(f.actions.list()[0].id === acts[0].id && f.actions.list()[0].steps.length === 1, 'and changed in its place');
    // as a button at the top of Home
    await p.locator('#ebaradd').selectOption({ label: 'Action: Film night' });
    ok(
      /Film night/.test(await p.locator('#ebar').innerText()) && !/Film night/.test(await p.locator('#ebaradd').innerText()),
      'it is offered once as a top button'
    );
    await p.locator('#save').click();
    await until('the button', () =>
      (f.native.profile().config.topbar || []).some(b => b.action === 'act.' + acts[0].id && b.icon === 'check')
    );
    await p.getByLabel('Remove Film night').click();
    await p.getByText('Film night is removed.').waitFor();
    ok(!f.actions.list().length, 'and removed');
    ok(/Removed action/.test(await p.locator('#ebar').innerText()), 'its button says that it has nothing to do any more');
    await p.getByLabel('Removed action out of the list').click();
    await p.locator('#save').click();
    await until('the button is gone', () => !f.native.profile().config.topbar.some(b => /^act\./.test(b.action)));
    // a script asks until somebody says otherwise
    await p.locator('#eactnew').click();
    await p.evaluate(() => {
      const o = document.createElement('option');
      o.value = JSON.stringify({ do: 'ha', id: 'script.x', name: 'Lock up' });
      document.querySelector('#eactadd').appendChild(o);
    });
    await p.locator('#eactadd').selectOption(JSON.stringify({ do: 'ha', id: 'script.x', name: 'Lock up' }));
    ok((await p.locator('#eactask').inputValue()) === '1', 'a script asks');
    await p.locator('#eactask').selectOption('');
    await p.locator('#eactadd').selectOption({ label: 'Screen off, sound on' });
    ok((await p.locator('#eactask').inputValue()) === '', 'unless somebody chose otherwise');
    await p.locator('#eactno').click();

    // what is on the panel "At home"
    const find = p.locator('#ehousefind'),
      hits = p.locator('#ehousehits .item');
    await find.fill('lamp');
    await p.getByText('Connect Home Assistant first').waitFor();
    ok(!(await hits.count()), 'without Home Assistant there is nothing to choose');
    const ha = require('./test/ha').create(),
      house = await require('./test/lib.js').serve(ha.handle);
    req('answers').init(() => ({ ha: { url: house.url, token: ha.token } }));
    await find.fill('');
    await p.locator('#eback').click();
    await p.locator('#open').click();
    await p.waitForFunction(() => !document.querySelector('#estatus').textContent && document.querySelector('#ebar').children.length);
    await find.fill('fr');
    await p.locator('#ehousehits', { hasText: 'Front door' }).waitFor();
    ok((await hits.count()) === 1, 'the front door is found, its lock is not');
    await find.fill('ga');
    await p.getByText('Nothing with that name.').waitFor();
    ok(!(await hits.count()), 'neither the garage nor the garden gate');
    const presets = () => p.locator('#ebaradd').innerText();
    ok(!/At home/.test(await presets()), 'no button for an empty panel');
    await find.fill('l');
    await p.getByLabel('Add Floor lamp · Light').click();
    await p.getByText('Floor lamp is on the panel.').waitFor();
    await p.getByLabel('Add Hall · Light').click();
    await p.getByText('Hall is on the panel.').waitFor();
    await p.getByLabel('Move up Hall').click();
    await p.getByText('Hall moved up.').waitFor();
    ok(
      f.house
        .list()
        .map(x => x.id)
        .join() === 'light.hall,light.lamp',
      'two lamps are on the panel, in the order that was chosen'
    );
    ok(/At home/.test(await presets()) && home.said.some(r => r.house === true), 'now Home can have a button for it, and hears of it');
    if (shots) await p.locator('#ehousebox').screenshot({ path: path.join(shots, 'AtHome.png') });
    ok(!(await p.content()).includes(ha.token) && !ha.heard.length, 'the page never has the token, and choosing switches nothing');
    for (const n of ['Hall', 'Floor lamp']) {
      await p.getByLabel('Remove ' + n).click();
      await p.getByText(n + ' is off the panel.').waitFor();
    }
    ok(!/At home/.test(await presets()), 'and no longer');
    ok(!f.house.list().length && config.get().house === undefined, 'and off it again');
    house.server.close();

    // the dashboard: off, on with its button, one widget less, off again
    const board = () => f.native.profile().config;
    ok(!(await p.locator('#eboard .item').count()), 'no widgets while the dashboard is off');
    await p.getByLabel('Dashboard', { exact: true }).selectOption('1');
    await p.getByLabel('Sunrise and sunset on the dashboard').click();
    await p.getByLabel('World clocks on the dashboard').click();
    await p.getByRole('button', { name: 'Tokyo' }).click();
    await p.getByRole('button', { name: 'Sydney' }).click();
    if (shots)
      await p
        .locator('#eboard')
        .locator('xpath=..')
        .screenshot({ path: path.join(shots, 'Dashboard.png') });
    await p.locator('#save').click();
    await p.getByText('Saved.', { exact: true }).waitFor();
    ok(
      board().dashboard.on &&
        board()
          .dashboard.widgets.map(w => w.kind)
          .join() === 'clock,weather,world',
      'the dashboard is on with its widgets'
    );
    ok(board().dashboard.clocks.join() === 'newyork,london,sydney', 'and the cities of the world clocks');
    ok(
      board().topbar.some(b => b.action === 'dashboard'),
      'and has its button'
    );
    await p.getByLabel('Dashboard', { exact: true }).selectOption('');
    await p.locator('#save').click();
    await p.getByText('Saved.', { exact: true }).waitFor();
    ok(!board().dashboard.on && !(board().topbar || []).some(b => b.action === 'dashboard'), 'off again, and the button with it');

    // a full bar: the dashboard needs a button, and none goes without being chosen
    const count = () => p.locator('#ebar .item').count();
    for (let n = await count(); n < 12; n++) await p.locator('#ebaradd').selectOption('afilm');
    ok(
      (await count()) === 12 && /full/.test(await p.locator('#ebaradd').innerText()),
      'with twelve buttons the page says that the bar is full'
    );
    const names = () => p.locator('#ebar .item span').allInnerTexts();
    const twelve = (await names()).join();
    await p.getByLabel('Dashboard', { exact: true }).selectOption('1');
    ok(/12 buttons already/.test(await p.locator('#estatus').innerText()), 'the dashboard says that it has no room');
    ok(
      (await names()).join() === twelve && (await p.getByLabel('Dashboard', { exact: true }).inputValue()) === '',
      'it stays off and every button stays'
    );
    if (shots)
      await p
        .locator('#ebar')
        .locator('xpath=..')
        .screenshot({ path: path.join(shots, 'Full bar.png') });
    await p.locator('#ebar .item').last().getByRole('button').last().click();
    await p.getByLabel('Dashboard', { exact: true }).selectOption('1');
    ok((await names()).join() === twelve.replace(/[^,]*$/, 'Dashboard'), 'with room it gets its button at the end');
    await p.locator('#ecancel').click();

    // what a button of the remote does when it is pressed twice or held, and in one app
    const key = name => p.getByLabel('Button 400 ' + name, { exact: true });
    const more = () => (config.get().presses || {})['400'];
    await key('Pressed twice').selectOption('__pointer');
    await key('Held').selectOption('film');
    await p.locator('#save').click();
    await p.getByText('Saved.', { exact: true }).waitFor();
    ok(
      JSON.stringify(more()) === '{"double":"__pointer","long":"film","apps":{"hdmi":"__lg","live":"__lg"}}',
      'two more uses for a colour button, which HDMI devices and Live TV keep'
    );
    ok(
      (await p.locator('#ekeys').innerText()).includes('While any HDMI device is open') &&
        (await p.getByText('Pressing once takes a moment longer').count()) === 1,
      'the page shows what the TV added and what to know'
    );
    await key('in any HDMI device').selectOption('');
    await key('in any HDMI device Held').selectOption('music');
    await key('in one app').selectOption('sport');
    await key('in Live TV remove').click();
    await p.locator('#save').click();
    await p.getByText('Saved.', { exact: true }).waitFor();
    ok(
      JSON.stringify(more().apps) === '{"hdmi":{"long":"music"},"sport":"__lg"}' &&
        (await p.getByText('no longer get this button').count()) === 1,
      'other uses in one place, and what that costs is said'
    );
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= 390), 'and it fits');
    if (shots) await p.locator('#ekeysbox').screenshot({ path: path.join(shots, 'Buttons.png') });

    // the buttons tried: with the remote and without it, and nothing is started or saved
    const done = [],
      settings = JSON.stringify(config.get()),
      tried = text => p.locator('#etryis', { hasText: text }).waitFor(),
      press = code => call(f.presses, '/api/press', 'POST', { code }),
      open = f.apps.openInput;
    f.apps.openInput = async id => done.push(id);
    fs.writeFileSync(req('paths').HOOK_LOG, 'InputHook initialized\nlib_main returned: 0\n');
    await key('in any HDMI device Held').selectOption('news'); // not saved
    await p.getByRole('button', { name: 'Try the buttons' }).click();
    await tried('One moment');
    ok(!(await p.locator('#ekeys').isVisible()) && (await p.locator('#etryno').isVisible()), 'the buttons are tried, with a way out');
    await tried('Press a taught button');
    await press('400');
    await tried('Button 400, pressed once: News. Rule: everywhere.');
    await p.getByLabel('Without the remote').selectOption('400');
    await p.getByRole('button', { name: 'Press twice' }).click();
    await tried('Button 400, pressed twice: Pointer on Home on or off. Rule: everywhere.');
    await p.getByLabel('As if this were open').selectOption('hdmi');
    await p.getByRole('button', { name: 'Hold' }).click();
    await tried('Button 400, held: News. Rule: while any HDMI device is open.');
    if (shots) await p.locator('#ekeysbox').screenshot({ path: path.join(shots, 'Try.png') });
    ok(true, 'the page says which press it was, where it leads and which rule decided, also with a rule that is not saved');
    await p.getByLabel('As if this were open').selectOption('sport');
    await p.getByRole('button', { name: 'Press once' }).click();
    await tried('the button’s own function. Rule: while Sport');
    for (const width of [320, 390]) {
      await p.setViewportSize({ width, height: 844 });
      ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'and it fits in ' + width);
    }
    await p.getByRole('button', { name: 'Stop trying' }).click();
    ok(
      (await p.evaluate(() => document.activeElement.id)) === 'etry' && (await p.locator('#ekeys').isVisible()),
      'the way out leads back to where it began'
    );
    ok(!done.length && JSON.stringify(config.get()) === settings, 'nothing was started or saved');
    await press('400');
    await until('the real press', () => done.join() === 'news');
    ok(true, 'afterwards the button works');
    // another one takes over, and a phone that loses the TV
    await p.getByRole('button', { name: 'Try the buttons' }).click();
    await tried('Press a taught button');
    await call(f.presses, '/api/presses', 'POST', { try: true });
    await p.getByText('The buttons are being tried somewhere else now.').waitFor();
    ok(await p.locator('#ekeys').isVisible(), 'when the TV itself tries them, the phone stops');
    await p.getByRole('button', { name: 'Try the buttons' }).click();
    await tried('Press a taught button');
    await p.context().setOffline(true);
    await p.getByText('The test has ended.').waitFor();
    await new Promise(r => setTimeout(r, 5000));
    done.length = 0;
    await press('400');
    await until('the real press', () => done.join() === 'news');
    await p.context().setOffline(false);
    ok(true, 'a phone that lost the TV leaves the buttons as they were');
    await p.locator('#ecancel').click();
    f.apps.openInput = open;

    await key('Pressed once').selectOption('');
    await p.locator('#save').click();
    await p.getByText('Saved.', { exact: true }).waitFor();
    ok(!more() && !config.get().remap['400'], 'a button given back loses its other uses as well');

    // a file, and back
    const [download] = await Promise.all([p.waitForEvent('download'), p.locator('#eexport').click()]);
    const file = path.join(tmp, 'settings.json');
    await download.saveAs(file);
    ok(
      /^calm-tv-settings-\d{4}-\d\d-\d\d\.json$/.test(download.suggestedFilename()) && fs.readFileSync(file, 'utf8').includes('"music"'),
      'the settings are saved as a file'
    );
    await p.getByLabel('Music out of the list').click();
    await p.locator('#save').click();
    await p.getByText('Saved.', { exact: true }).waitFor();
    fs.writeFileSync(path.join(tmp, 'half.json'), fs.readFileSync(file, 'utf8').slice(0, 90));
    await p.locator('#efile').setInputFiles(path.join(tmp, 'half.json'));
    await p.getByText('This file is damaged').waitFor();
    ok((await dock()).join() === '' && (await p.locator('#save').isDisabled()), 'a damaged file changes nothing');
    await p.locator('#efile').setInputFiles(file);
    await p.getByText('From the file of').waitFor();
    ok((await dock()).join() === 'Music' && f.native.profile().config.dock.length === 0, 'a file fills the page and is not saved yet');
    if (shots) await p.screenshot({ path: path.join(shots, 'File.png') });
    const listed = await p.locator('#ecopies .item').count();
    await p.locator('#save').click();
    await p.getByText('Saved.', { exact: true }).waitFor();
    ok(f.native.profile().config.dock.join() === 'music', 'until Save');
    await p.locator('#ecopies .item').nth(listed).waitFor(); // the list is drawn again: not in the middle of a tap
    await p.locator('#ecopies button').first().click();
    await p.getByText('are back.').waitFor();
    ok((await dock()).join() === '' && f.native.profile().config.dock.length === 0, 'and the TV’s own copy goes back');
    home.asking = false;
    home.said.length = 0;
    await p.locator('#eback').click();
    ok(await p.locator('#remote').isVisible(), 'back to the remote');
    await post({ op: 'device', id: device, permissions: ['navigate'] });
    ok(!errors.length, 'no page errors ' + errors.join(', '));
  } catch (e) {
    console.log(
      'the page said: ' +
        (await browser
          .contexts()[0]
          .pages()[0]
          .locator('#estatus')
          .innerText()
          .catch(() => ''))
    );
    throw e;
  } finally {
    home.asking = false;
    f.native.tell({ preview: null });
    await post({ op: 'off' });
    await browser.close();
  }
});
