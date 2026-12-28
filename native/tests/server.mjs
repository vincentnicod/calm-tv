// The service's real HTTP server, its real parts and its real files for tests/link.rs, on a made-up TV.
//   node tests/server.mjs FOLDER PORT [old]     PORT 0: any. `old`: a service from before the native Home, without its part
// Prints the port. Ends when its input does. The apps it was told to start are in FOLDER/started, one a line.
// FOLDER/requests lists what was asked, "METHOD PATH", one a line. FOLDER/hold: requests that begin like one of its lines wait until the file
// is gone or no longer has the line. FOLDER/drop: the next request like its text is carried out, but its answer never arrives.
// FOLDER/hello: what the service says about itself instead, as JSON over its own reply, or "none" for one that does not know the question.
// FOLDER/strict: Live TV starts only when FOLDER/live.json says that it is installed.
// FOLDER/panels: Switch, Quick settings and the running apps are the service's own too. What they open is in FOLDER/started.
// FOLDER/many: a number, how many more apps there are.
// FOLDER/private: {calendar}, a calendar file. Nothing is asked from the network.
// FOLDER/capture appears when the TV is asked for a picture of its screen, which is there once the file is gone again.
// FOLDER/did: each step of a named action, one a line. Home Assistant and the quick settings only write there.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const [folder, port, old] = process.argv.slice(2);
const at = (...p) => path.join(folder, ...p);
Object.assign(process.env, {
  CALMTV_DIR: at('calmtv'),
  CALMTV_CHOICE: at('choice'),
  CALMTV_CALM_INFO: at('calm.json'),
  CALMTV_NATIVE_INFO: at('native.json'),
  CALMTV_LIVE_INFO: at('live.json'),
  CALMTV_CHOOSER_DEBLOAT: at('debloat'),
});
// CALM_HELPER: the folder of another version of the service (tests/pairs.mjs)
const load = name =>
  createRequire(import.meta.url)(path.resolve(import.meta.dirname, process.env.CALM_HELPER || '../../helper', name + '.js'));
// FOLDER/label: another name of the device at HDMI 1
// A test removes these files while they are read: gone is empty, at any moment.
const text = name => {
  try {
    return fs.readFileSync(at(name), 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    return '';
  }
};
const print = console.log;
console.log = console.error = () => {};
const conf = at('calmtv/config.json');
if (!fs.existsSync(conf)) {
  fs.mkdirSync(at('calmtv'), { recursive: true });
  fs.writeFileSync(
    conf,
    JSON.stringify({ dock: ['example.film', 'example.news'], theme: { id: 'calm' }, clock: '24', voice: { key: 'secret' } })
  );
  fs.writeFileSync(at('choice'), 'com.calmtv.calm.native\n');
  fs.writeFileSync(at('native.json'), '{}');
  fs.writeFileSync(at('calmtv/DISABLE'), '');
}
// Its icons, when there are any, are FOLDER/icons/<name>.png: one app for each
const icons = fs.existsSync(at('icons')) ? fs.readdirSync(at('icons')).map(f => f.slice(0, -4)) : [];
const many = Array.from({ length: +text('many') }, (_, i) => 'app' + i);
const apps = [...new Set(['film', 'news', 'music', 'broken', ...icons, ...many])].map(n => ({
  id: 'example.' + n,
  title: n[0].toUpperCase() + n.slice(1),
  folderPath: at('icons'),
  largeIcon: n + '.png',
  visible: true,
}));
async function luna(uri, p) {
  const name = uri.split('/').pop();
  if (name === 'listApps') return { returnValue: true, apps };
  if (name === 'getAllInputStatus')
    return {
      returnValue: true,
      devices: [{ id: 'HDMI_1', appId: 'com.webos.app.hdmi1', label: text('label') || 'Player', port: 1, connected: true }],
    };
  if (name === 'getSystemSettings')
    return { returnValue: true, settings: p.keys[0] === 'localeInfo' ? { localeInfo: { locales: { UI: 'de-DE' } } } : {} };
  if (name === 'getPowerState') return { returnValue: true, state: 'Active' };
  if (name === 'executeOneShot') {
    fs.writeFileSync(at('capture'), '');
    while (fs.existsSync(at('capture'))) await new Promise(go => setTimeout(go, 3));
    fs.writeFileSync(p.path, Buffer.from([0xff, 0xd8, 1, 2]));
  }
  if (name === 'getForegroundAppInfo') return { returnValue: true, appId: 'com.calmtv.calm.native' };
  if (name === 'launch') {
    if (p.id === 'example.broken' || (p.id === 'com.calmtv.live' && !fs.existsSync(at('live.json')) && fs.existsSync(at('strict'))))
      return { returnValue: false };
    fs.appendFileSync(at('started'), p.id + '\n');
    did('app ' + p.id);
  }
  return { returnValue: true };
}
const did = what => fs.appendFileSync(at('did'), what + '\n');
const quick = { state: async () => ({}), set: async (k, v) => did(k + ' ' + v), screenOff: async () => did('screen') };
const parts = {};
const panels = !old && fs.existsSync(at('panels'));
const ctx = {
  config: load('config').create(conf, { log() {} }),
  luna,
  version: 'test',
  noStartup: true,
  profile: { get: () => ({}) },
  inputhook: { status: () => ({}), ensure() {} },
  // FOLDER/connected: as if Home Assistant had an address and a token
  answers: { haCfg: () => ({}), haReady: () => fs.existsSync(at('connected')), haRun: async id => did(id) },
  // the widgets never ask the internet in a test
  read: async url => {
    if (!text('private')) throw new Error('no network');
    return { body: Buffer.from(JSON.parse(text('private')).calendar) };
  },
  feature: name => parts[name] || (name === 'quick' ? quick : null),
};
for (const name of old ? ['apps', 'theme'] : ['apps', 'theme', 'native', 'actions', 'widgets']) parts[name] = load(name).create(ctx);
// not in a service from before it (tests/pairs.mjs)
try {
  if (!old) parts.house = load('house').create(ctx);
} catch (e) {
  if (e.code !== 'MODULE_NOT_FOUND') throw e;
}
if (panels) {
  parts.inputkey = { name: 'inputkey', paths: [], mode: () => 'ondemand' };
  for (const name of ['quick', 'running']) parts[name] = load(name).create(ctx);
}
// Optional mixed-edit fixture. Only calculate the bindings, never start a real hook.
if (!old && fs.existsSync(at('mixed'))) {
  const hook = load('inputhook');
  if (!ctx.config.get().remap)
    ctx.config.update('fixture', c => {
      c.remap = { 435: 'example.film' };
      c.options = { liveTv: true, debloat: false };
    });
  ctx.inputhook.cleanRemap = hook.cleanRemap;
  ctx.inputhook.ensure = () => {
    const c = ctx.config.get();
    const bindings = hook.binds({}, false, '', '', '', c.remap, Object.keys(c.presses || {}));
    fs.writeFileSync(at('bindings'), JSON.stringify(bindings));
    if (fs.existsSync(at('cut-power'))) process.exit(86);
  };
  parts.inputkey = load('inputkey').create(ctx);
  parts.manager = {
    setOptions: async o =>
      ctx.config.update('fixture', c => {
        Object.assign(c.options, o);
      }),
  };
  ctx.inputhook.ensure();
}
// A paired device editing the settings, without the phone page around it (POST /test/editor {op, ...})
const backup = old ? null : load('backup').create(ctx);
const editor = backup?.editor;
const preview = old ? null : load('preview').create({ ...ctx, tmp: folder });
const desk = {
  name: 'desk',
  paths: ['/test/editor'],
  async handle(req, res, u, body) {
    const b = await body(req);
    if (b.op === 'copies') return res.end(JSON.stringify(backup.list()));
    if (b.op === 'back') return res.end(JSON.stringify(await backup.back(b.id)));
    if (b.op === 'look') {
      const r = await preview.get({ id: b.id, name: b.id });
      return res.end(JSON.stringify(r.image ? { image: true } : r));
    }
    if (b.op === 'refresh') {
      if (b.calendar) parts.native.calendar.set(b.calendar);
      parts.widgets.forget('calendar');
      parts.native.tell({ widgetsChanged: true });
      return res.end('{}');
    }
    if (b.op === 'house') {
      const r = await parts.house.edit(b, 'phone');
      parts.native.tell({ house: parts.house.available() });
      return res.end(JSON.stringify(r));
    }
    const guest = parts.native.guest;
    if (b.op === 'guest') parts.native.tell({ guest: !!guest.set(b.guest).guest });
    const reply =
      b.op === 'secret'
        ? guest.secret()
        : b.op === 'action'
          ? b.action
            ? parts.actions.set(b.action)
            : parts.actions.drop(b.drop)
          : b.op === 'guest'
            ? { guest: guest.about() }
            : b.op === 'state'
              ? await editor.state()
              : b.op === 'save'
                ? await backup.save(b, 'Phone')
                : editor.preview(b.config ?? null);
    if (b.op === 'action' && parts.actions.names) parts.native.tell({ actions: parts.actions.names() });
    res.end(JSON.stringify(reply));
  },
};
parts.desk = desk;
const server = load('server').create({ features: () => Object.values(parts) });
const [serve] = server.listeners('request');
server.removeAllListeners('request');
server.on('request', (req, res) => {
  const what = `${req.method} ${req.url}`;
  fs.appendFileSync(at('requests'), what + '\n');
  if (text('drop') && what.startsWith(text('drop').trim())) {
    fs.rmSync(at('drop'));
    res.end = () => (req.socket.destroy(), res);
  }
  if (req.url.split('?')[0] === '/api/native' && text('hello')) {
    const say = text('hello').trim(),
      end = res.end.bind(res);
    if (say === 'none') {
      res.writeHead(404);
      return end();
    }
    res.end = body => end(JSON.stringify({ ...JSON.parse(body), ...JSON.parse(say) }));
  }
  const held = () =>
    text('hold')
      .split('\n')
      .some(l => l && what.startsWith(l));
  if (held()) res.on('close', () => fs.appendFileSync(at('closed'), what + '\n'));
  (function go() {
    if (res.destroyed) return;
    if (held()) setTimeout(go, 3);
    else serve.call(server, req, res);
  })();
});
server.listen(+port, '127.0.0.1', () => print(server.address().port));
process.stdin.on('end', () => process.exit(0)).resume();
