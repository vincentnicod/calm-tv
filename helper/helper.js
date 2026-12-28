// Root service of Calm TV: the launcher's bridge to the TV (apps, inputs, launching), Live TV, picture notifications, voice,
// themes, the Input key and the manager's API (updates, options). Listens on 127.0.0.1:8765 only.
// This file only wires the parts together. Each part is a feature module with create(ctx) -> { name, paths/prefix, handle, start };
// ctx carries what they share (config, the TV profile, luna). A part that fails to load is left out and reported at /api/service;
// the rest keeps working. AGENTS.md has the map of the files.
const VERSION = '1.10.0';
const fs = require('fs');
const P = require('./paths'),
  diag = require('./diag');
// The commit these files were made from, '' without one. Read once: a process that is still running after its files were replaced goes on
// saying what it is itself.
const BUILD = (() => {
  try {
    const b = fs.readFileSync(P.D + '/BUILD', 'utf8').trim();
    return /^[0-9a-f]{7,40}$/.test(b) ? b : '';
  } catch (_) {
    return '';
  }
})();
diag.start();
// A promise that fails without a handler ends the process on Node 15 and newer (webOS 22 and later ship Node 16): log it and keep the
// service running; the launcher depends on it.
process.on('unhandledRejection', (/** @type {any} */ e) => console.error('unhandled: ' + ((e && e.stack) || e)));
const luna = require('./luna'),
  web = require('./web'),
  config = require('./config').main(),
  tvprofile = require('./tvprofile');

const PORT = Number(process.env.CALMTV_PORT) || 8765; // another one only for the tests
const loaded = [],
  failed = {};
const ctx = {
  version: VERSION,
  build: BUILD,
  config,
  luna,
  profile: tvprofile.create({ luna }),
  feature: name => loaded.filter(f => f.name === name)[0] || null,
};
function load(name, make) {
  try {
    const f = make();
    if (f) loaded.push(f);
    return f;
  } catch (e) {
    failed[name] = String(e.message || e);
    console.error(name + ' module failed: ' + ((e && e.stack) || e));
    return null;
  }
}

// the service itself: its version, the TV profile and which parts are running
const core = {
  name: 'core',
  paths: ['/api/version', '/api/tv', '/api/service'],
  handle(req, res, u) {
    if (u === '/api/version') return web.json(res, { version: VERSION, build: BUILD || undefined });
    if (u === '/api/tv') return web.json(res, ctx.profile.get());
    web.json(res, { version: VERSION, node: process.version, features: loaded.map(f => f.name), failed });
  },
};
loaded.push(core);

// the order matters where one part uses another: voice and the notification port show cards through notify
const notify = load('notify', () => require('./notify').create(ctx));
if (notify) load('voice', () => require('./voice').create(ctx));
load('live', () => require('./live').create(ctx));
load('theme', () => require('./theme').create(ctx));
const inputkey = load('inputkey', () => require('./inputkey').create(ctx));
if (notify) load('notifyapi', () => require('./notifyapi').create(ctx));
const manager = load('manager', () => require('./manager').create(ctx));
load('apps', () => require('./apps').create(ctx));
load('native', () => require('./native').create(ctx));
load('phone', () => require('./phone').create(ctx));
load('running', () => require('./running').create(ctx));
load('weather', () => require('./weather').create(ctx));
load('quick', () => require('./quick').create(ctx));
load('oled', () => require('./oled').create(ctx));
load('system', () => require('./system').create(ctx));
load('vpn', () => require('./vpn').create(ctx));
load('presses', () => require('./presses').create(ctx));
load('network', () => require('./network').create(ctx));
load('widgets', () => require('./widgets').create(ctx));
load('actions', () => require('./actions').create(ctx));
load('house', () => require('./house').create(ctx));
load('preload', () => require('./preload').create(ctx));
load('zram', () => require('./zram').create(ctx));
load('fstrim', () => require('./fstrim').create(ctx));

const pagekey = load('pagekey', () => Object.assign({ name: 'pagekey' }, require('./pagekey').create({ port: PORT })));

require('./server')
  .create({ features: () => loaded, key: pagekey })
  .listen(PORT, '127.0.0.1', () => {
    // the files that hold addresses and keys are for root only
    /** @type {Array<[string, number]>} */
    const secret = [
      [P.LIVE, 0o700],
      [P.VPN, 0o700],
      [P.NATIVE, 0o700],
      [P.PHONE, 0o700],
      [P.CONF, 0o600],
      [P.USAGE, 0o600],
    ];
    for (const [f, mode] of secret) {
      try {
        fs.chmodSync(f, mode);
      } catch (_) {}
    }
    for (const f of loaded) {
      try {
        if (f.start) f.start();
      } catch (e) {
        console.error(f.name + ' failed to start: ' + e.message);
      }
    }
    // what this TV is (webOS version, firmware): the Input key's default follows it
    ctx.profile.refresh().then(() => inputkey && inputkey.syncMode());
    if (manager) setTimeout(() => manager.check(), 60000);
  });
