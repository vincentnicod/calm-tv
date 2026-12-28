// The shared service with the native Home next to Classic and Luma: who gets Calm's own actions, how a start with a request reaches the
// native Home, where its settings go, and that the other Homes stay as they are. Real service parts and scripts on made-up files. Run by
// tests/service.rs. One line per check, exit 1 when one failed.
import cp from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const part = name => require('../../helper/' + name + '.js');
const [STOCK, CALM, NATIVE, LIVE, LUMA] = [
  'com.webos.app.home',
  'com.calmtv.calm',
  'com.calmtv.calm.native',
  'com.calmtv.live',
  'com.ecklf.luma',
];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'calm-identity-'));
const at = (...p) => path.join(dir, ...p);
Object.assign(process.env, {
  CALMTV_DIR: at('calmtv'),
  CALMTV_CHOICE: at('choice'),
  CALMTV_CALM_INFO: at('calm.json'),
  CALMTV_NATIVE_INFO: at('native.json'),
  CALMTV_LIVE_INFO: at('live.json'),
  CALMTV_CHOOSER_DEBLOAT: at('debloat-on'),
  CALMTV_RUNFILE: at('run.json'),
});
let failed = 0;
const ok = (good, name) => {
  process.stdout.write((good ? 'ok   ' : 'FAIL ') + name + '\n');
  if (!good) failed++;
};
console.log = console.error = () => {};
const file = (name, on, text = '{}') => (on ? fs.writeFileSync(at(name), text) : fs.rmSync(at(name), { force: true }));
const world = (choice, { calm = false, native = false, off = true, live = true } = {}) => {
  file('choice', !!choice, choice + '\n');
  file('calm.json', calm);
  file('native.json', native);
  file('live.json', live);
  file('calmtv/DISABLE', off, '');
};
// A request held open, as the server gives it to a part
const open = (f, url, body) => {
  const res = Object.assign(new EventEmitter(), { setHeader() {}, writeHead: code => (res.code = code) });
  const reply = new Promise(done => (res.end = text => done({ code: res.code, json: JSON.parse(text) })));
  const state = { res, reply, done: false };
  reply.then(() => (state.done = true));
  f.handle({ method: body ? 'POST' : 'GET', url, headers: {} }, res, url, async () => body || {});
  return state;
};
const call = (f, url, body) => open(f, url, body).reply;

try {
  fs.mkdirSync(at('calmtv'));
  const conf = at('calmtv/config.json');
  fs.writeFileSync(
    conf,
    JSON.stringify({ dock: ['example.news'], clock: '12', theme: { id: 'calm' }, options: { debloat: true } }, null, 2),
    { mode: 0o600 }
  );
  const before = fs.readFileSync(conf, 'utf8');
  const home = part('home');

  // ---- who is meant ----
  const targets = [
    ['', { off: false }, STOCK, 'nothing installed: LG Home, with the old takeover on it'],
    ['', { off: false, native: true }, STOCK, 'the native Home only installed: the old takeover goes on'],
    [CALM, { calm: true }, CALM, 'Classic chosen'],
    [CALM, { calm: true, native: true }, CALM, 'Classic chosen, the native Home installed'],
    [LUMA, { calm: true }, CALM, 'Luma chosen: Classic does the Calm actions, as before'],
    [LUMA, { calm: true, native: true }, CALM, 'Luma chosen, both installed: still Classic'],
    [LUMA, { native: true }, NATIVE, 'Luma chosen, only the native one installed'],
    [NATIVE, { calm: true, native: true }, NATIVE, 'the native Home chosen'],
    [NATIVE, { native: true, off: false }, NATIVE, 'the native Home chosen on a TV of the old takeover'],
    [NATIVE, { calm: true }, CALM, 'the chosen native Home was removed: Classic'],
    [NATIVE, {}, STOCK, 'nothing of ours left: LG Home'],
    ['com.example.evil', { native: true }, NATIVE, 'an unknown choice is never started'],
  ];
  for (const [choice, files, want, name] of targets) {
    world(choice, files);
    ok(home.target() === want && home.standalone() === (want !== STOCK), name);
  }
  ok([STOCK, CALM, NATIVE].every(home.isHome) && !home.isHome(LIVE) && !home.isHome(LUMA), 'the three Homes of ours are Homes');

  // ---- starts ----
  let made = [],
    refuse = false,
    clock = 1000;
  const luna = async (uri, p) => {
    const name = uri.split('/').pop();
    if (name === 'listApps')
      return {
        returnValue: true,
        apps: [STOCK, CALM, NATIVE, LUMA, 'youtube'].map(id => ({ id, title: id, removable: true, folderPath: '' })),
      };
    if (name === 'launch') made.push([p.id, p.params]);
    return { returnValue: !refuse };
  };
  const config = part('config').create(conf, { log() {} });
  const parts = {};
  const ctx = {
    config,
    luna,
    version: 'test',
    now: () => clock,
    noStartup: true,
    feature: n => parts[n] || null,
    inputhook: { status: () => ({}), ensure() {} },
  };
  parts.native = part('native').create(ctx);
  parts.apps = part('apps').create(ctx);
  const launch = async (id, params, more) => ((made = []), (await call(parts.apps, '/api/launch', { id, params, ...more })).json);
  world(NATIVE, { calm: true, native: true });
  const r = await call(parts.apps, '/api/apps');
  ok(!r.json.apps.some(a => home.isHome(a.id)) && r.json.apps.some(a => a.id === LUMA), 'no Home of ours is listed as an app, Luma is');
  ok((await call(parts.native, '/api/native')).json.chosen === true, 'it is told that it is the chosen one');
  const hello = async () => (await call(parts.native, '/api/native')).json;
  let h = await hello();
  ok(
    h.protocols.from === 2 && h.protocols.to === 2 && !('protocol' in h),
    'the protocols it speaks; a Home that knows only the first finds none'
  );
  ok(
    h.version === 'test' && !('build' in h) && h.can.join() === 'settings,copies,guest,pictures,masks',
    'a part that is missing is not offered'
  );
  Object.assign(parts, { actions: { names: () => [] }, widgets: {} });
  h = await hello();
  ok(h.can.join() === 'settings,copies,guest,pictures,masks,actions,widgets', 'and one that is there is');
  delete parts.actions;
  delete parts.widgets;
  await launch(STOCK, { calmFind: true, calmFromSwitch: true, evil: 'x' });
  ok(made.length === 1 && made[0][0] === NATIVE && !Object.keys(made[0][1]).length, 'Find from Switch starts the native Home');
  let w = await call(parts.native, '/api/native/wait');
  ok(JSON.stringify(w.json) === '{"params":{"calmFind":true,"calmFromSwitch":true}}', 'and it hears why, without anything unknown');
  let held = open(parts.native, '/api/native/wait');
  await new Promise(setImmediate);
  ok(!held.done, 'the request is handed over once, then it waits');
  await launch(STOCK, { inputs: true });
  ok((await held.reply).json.params.inputs === true, 'already in front: it hears at once');
  await launch(STOCK, { inputs: true });
  clock += 9000;
  held = open(parts.native, '/api/native/wait');
  await new Promise(setImmediate);
  ok(!held.done, 'a request nobody fetched is forgotten after a few seconds');
  const second = open(parts.native, '/api/native/wait');
  ok(!(await held.reply).json.params && !second.done, 'a second connection replaces the first');
  second.res.emit('close');
  await launch(STOCK, { inputs: true });
  ok((await call(parts.native, '/api/native/wait')).json.params.inputs, 'a closed connection loses no request');
  refuse = true;
  await launch(STOCK, { inputs: true });
  refuse = false;
  held = open(parts.native, '/api/native/wait');
  await new Promise(setImmediate);
  ok(!held.done, 'a start the TV refused leaves no request behind');
  held.res.emit('close');
  await launch(STOCK, { live: true, guide: true });
  ok(made[0][0] === LIVE && made[0][1].guide === true && made[0][1].clock === '12', 'the guide opens the Live TV app, not Home');
  await launch(STOCK, {});
  ok(made.length === 1 && made[0][0] === STOCK, 'a visit to LG Home is a visit to LG Home');
  for (const id of [LUMA, CALM, 'org.webosbrew.homechooser']) {
    await launch(id, {});
    ok(made.length === 1 && made[0][0] === id, 'the native Home chosen: ' + id + ' still opens');
  }
  world(CALM, { calm: true, native: true });
  await launch(STOCK, { inputs: true });
  ok(made[0][0] === CALM && made[0][1].inputs === true, 'Classic chosen: it gets its request the way it always did');
  world('', { off: false, native: true });
  await launch(STOCK, { live: true, guide: true });
  ok(made[0][0] === STOCK && made[0][1].guide === true, 'the old takeover gets its request the way it always did');

  // ---- its own settings ----
  const keep = (profile, base) => call(parts.native, '/api/native/profile', { profile, base });
  const p = (revision, dock) => ({ schemaVersion: 1, revision, own: true, config: { dock }, memory: {} });
  const own = at('calmtv/native/profile.json');
  ok((await call(parts.native, '/api/native/profile')).json.profile === null, 'no settings are kept at first');
  for (const bad of [
    undefined,
    'x',
    [],
    { schemaVersion: 2, revision: 1, config: {} },
    { schemaVersion: 1, revision: 1.5, config: {} },
    { schemaVersion: 1, revision: 1, config: [] },
  ])
    ok((await keep(bad)).code === 400 && !fs.existsSync(own), 'refused: ' + JSON.stringify(bad));
  ok((await keep({ ...p(1, []), config: { dock: ['x'.repeat(300000)] } })).code === 413, 'something far too large is refused');
  ok((await keep(p(1, ['a']))).code === 200 && (await keep(p(2, ['b']), p(1, ['a']))).code === 200, 'its settings are kept');
  ok((fs.statSync(own).mode & 0o077) === 0 && (fs.statSync(path.dirname(own)).mode & 0o077) === 0, 'for root only');
  ok(
    (await keep(p(1, ['old']), p(1, ['a']))).code === 409 &&
      (await call(parts.native, '/api/native/profile')).json.profile.config.dock[0] === 'b',
    'an older copy never replaces a newer one'
  );
  fs.writeFileSync(own, '{"schemaVersion":1,"rev');
  ok((await call(parts.native, '/api/native')).json.revision === 1, 'a damaged file: the copy before it');
  ok(
    (await keep(p(3, ['c']), p(1, ['a']))).code === 200 &&
      (await call(parts.native, '/api/native/profile')).json.profile.config.dock[0] === 'c',
    'and it can be written again'
  );
  fs.chmodSync(path.dirname(own), 0o500);
  ok(
    (await keep(p(4, ['d']), p(2, ['c']))).code === 500 && (await call(parts.native, '/api/native')).json.revision === 2,
    'a folder that cannot be written: an error, the last copy stays'
  );
  fs.chmodSync(path.dirname(own), 0o700);
  ok(fs.readFileSync(conf, 'utf8') === before, "Classic's settings file did not change by a byte");

  // ---- LG's ad services follow the chosen Home ----
  const paths = part('paths'),
    exec = part('exec'),
    debloat = part('debloat');
  paths.INITD = at('init.d');
  fs.mkdirSync(paths.INITD);
  fs.writeFileSync(at('init.d/15-calmtv-debloat'), '');
  os.uptime = () => 90;
  let ran = [];
  exec.sh = async line => (ran.push(path.basename(line)), { ok: true });
  const follow = async (...ids) => {
    ran = [];
    for (const id of ids) await debloat.follow(id, config);
    return ran.join();
  };
  world('', { off: false, native: true });
  ok((await follow(STOCK, 'youtube', CALM, STOCK)) === '', 'the old takeover: nothing of this runs');
  world(LUMA, { calm: true, native: true });
  ok((await follow(LUMA, NATIVE, CALM, 'youtube')) === '', 'Luma chosen: a look at Calm changes nothing');
  world(NATIVE, { calm: true, native: true });
  ok(
    (await follow('youtube')) === '' && (await follow(NATIVE, 'youtube', NATIVE)) === 'debloat-stop.sh',
    'the native Home chosen: stopped once, when it is first seen'
  );
  ran = [];
  await launch(STOCK, {});
  ok(ran.join() === 'debloat-undo.sh', 'back before a visit to LG Home');
  await follow(NATIVE);
  world(CALM, { calm: true, native: true });
  ok((await follow('youtube', CALM)) === '', 'Classic chosen next: it wants the same, nothing runs');
  world(LUMA, { calm: true, native: true });
  ok((await follow(LUMA)) === 'debloat-undo.sh', 'back when Luma is chosen');
  await debloat.visitStock();

  // ---- the manager and the VPN ----
  parts.manager = part('manager').create(ctx);
  world(NATIVE, { native: true });
  const st = (await call(parts.manager, '/api/manager/status')).json.home;
  ok(st.standalone === true && st.chooser === NATIVE && !st.enabled, 'the manager knows it is an app of its own');
  ok(
    (await call(parts.manager, '/api/manager/update-frontend', { version: '9.9.9' })).code === 409,
    "Classic's page is not updated in its place"
  );
  const vpn = part('vpn').create({ ...ctx, config: part('config').memory({ vpn: { on: true, pauseFor: ['youtube'] } }) });
  const paused = async () => (await call(vpn, '/api/vpn')).json.paused;
  const seen = [];
  for (const id of ['youtube', 'com.calmtv.picker', NATIVE, 'youtube', LIVE, 'youtube', CALM]) {
    vpn.foreground(id);
    seen.push((await paused()) ? 1 : 0);
  }
  ok(seen.join('') === '1101010', 'a VPN paused for an app comes back on Home and Live TV, not under an overlay (' + seen.join('') + ')');

  // ---- the remote's keys ----
  const bin = at('bin'),
    calls = at('calls');
  fs.mkdirSync(bin);
  const tool = (name, text) =>
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${calls}'\n${text}\n`, { mode: 0o755 });
  tool('luna-send', `echo '{"returnValue":false}'`);
  const key = (script, answers) => {
    tool('curl', answers ? `echo '{"returnValue":true}'` : 'exit 7');
    fs.rmSync(calls, { force: true });
    cp.spawnSync('sh', [new URL('../../scripts/' + script, import.meta.url).pathname], {
      env: { ...process.env, CALMTV_BIN: bin, CALMTV_NATIVE: at('native.json') },
    });
    return fs
      .readFileSync(calls, 'utf8')
      .split('\n')
      .filter(l => l && !/api\/log/.test(l));
  };
  world(NATIVE, { native: true });
  let lines = key('guidekey.sh', true);
  ok(lines.length === 1 && /^curl .*"guide":true.*\/api\/launch$/.test(lines[0]), 'Guide asks the service');
  lines = key('guidekey.sh', false);
  ok(lines.length === 2 && lines[1].includes(LIVE), 'the service is away: Guide opens Live TV itself');
  lines = key('inputkey.sh', true);
  ok(
    lines.length === 2 && /picker/.test(lines[0]) && /^curl .*"inputs":true/.test(lines[1]),
    'Input without its overlay asks the service for the list'
  );
  lines = key('inputkey.sh', false);
  ok(lines.length === 3 && lines[2].includes(`"id":"${NATIVE}"`), 'the service is away: Input opens the native Home');
  world(LUMA, { native: false });
  ok(
    !key('guidekey.sh', true).some(l => /^curl/.test(l)) && !key('inputkey.sh', true).some(l => /^curl/.test(l)),
    'without the native Home both keys work as before'
  );
} catch (e) {
  ok(false, 'stopped: ' + e.stack);
}
fs.chmodSync(dir, 0o700);
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
