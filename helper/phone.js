// The phone remote: a page for the phones and computers the owner approved on the TV. The manager app opens pairing, approves, changes
// what a device may do (devices.js) and revokes. On the network there is only the page, a one-use QR invitation and a fixed list of
// events, each checked against the device's permissions. No cloud, no device identifiers and no credentials in config.json.
//   GET  /api/phone                               {paired, pairing, confirmation, kind, expires, devices, permissions}
//   POST /api/phone {op: 'pair' | 'approve' | 'cancel' | 'revoke' | 'device' | 'off', ...}
//   GET  /api/phone/wait[?surface=switch]         held for Home and Switch: the next event for them
const fs = require('fs'),
  path = require('path'),
  os = require('os'),
  net = require('net'),
  https = require('https'),
  crypto = require('crypto');
const web = require('./web'),
  exec = require('./exec'),
  store = require('./store'),
  P = require('./paths'),
  { PAGE } = require('./phonepage'),
  buttons = require('./remote'),
  previews = require('./preview'),
  backups = require('./backup'),
  gallery = require('./gallery'),
  deviceStore = require('./devices');
const PAIR_MS = 120000,
  COOKIE_MS = deviceStore.TERMS.month, // the service decides when the access ends, not the cookie
  CERT_DAYS = 60,
  // it counts from now on; without the disk it would not after a restart
  UNSAVED = 'The change counts now, but the TV could not save it. After a restart the access of before may be back. Try again.',
  UNREAD = 'The TV cannot read its paired devices at the moment. Try again.',
  RESTORE_MS = [20000, 60000, 300000], // after a restart: when the port opens again for the devices that are kept
  PORT = 8771;
const APP = 'luna://com.webos.applicationManager/',
  home = require('./home'),
  MANAGER = 'com.calmtv.manager';
const BUTTONS = buttons.BUTTONS;
const secret = () => crypto.randomBytes(32).toString('hex');
const matches = (a, b) =>
  !!b && typeof a === 'string' && /^[0-9a-f]{64}$/.test(a) && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const privateIp = ip => net.isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(ip);
function address() {
  const n = os.networkInterfaces();
  for (const k of Object.keys(n)) {
    if (/^(lo|tun|wg|vpn|docker|veth)/i.test(k)) continue;
    for (const a of n[k]) if (!a.internal && privateIp(a.address)) return a.address;
  }
  return '';
}

// A TV may have a provisioned key and certificate instead of the OpenSSL utility.
// Generate a unique leaf only at pairing time. No packaged private key and no HTTP fallback.
function stored(dir) {
  const key = path.join(dir, 'key.pem');
  if (fs.statSync(key).mode & 0o077) throw new Error('Private key permissions');
  return { cert: fs.readFileSync(path.join(dir, 'cert.pem')), key: fs.readFileSync(key) };
}
async function credentials(ip) {
  const dir = path.join(P.D, 'phone-tls');
  if (fs.existsSync(dir)) return stored(dir);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'calm-phone-'));
  const conf = path.join(tmp, 'req.cnf'),
    key = path.join(tmp, 'key.pem'),
    cert = path.join(tmp, 'cert.pem');
  try {
    fs.writeFileSync(
      conf,
      '[req]\nprompt=no\ndistinguished_name=name\nx509_extensions=leaf\n[name]\nCN=Calm remote\n[leaf]\n' +
        'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:' +
        ip +
        '\n',
      { mode: 0o600 }
    );
    const r = await exec.run(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        // Explicit EC parameters produced by some OpenSSL builds fail during a browser handshake.
        '-pkeyopt',
        'ec_param_enc:named_curve',
        '-nodes',
        '-sha256',
        '-days',
        String(CERT_DAYS),
        '-config',
        conf,
        '-keyout',
        key,
        '-out',
        cert,
      ],
      { timeout: 10000 }
    );
    if (!r.ok) throw new Error('No TLS certificate');
    return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  } finally {
    for (const f of [conf, key, cert])
      try {
        fs.unlinkSync(f);
      } catch (_) {}
    try {
      fs.rmdirSync(tmp);
    } catch (_) {}
  }
}
function fingerprint(cert) {
  const m = cert.toString().match(/-----BEGIN CERTIFICATE-----([A-Za-z0-9+/=\s]+)-----END CERTIFICATE-----/);
  if (!m) throw new Error('No certificate');
  return crypto.createHash('sha256').update(Buffer.from(m[1], 'base64')).digest('hex').toUpperCase().match(/.{4}/g).join(' ');
}
// what an event needs
const NEEDS = {
  up: 'navigate',
  down: 'navigate',
  left: 'navigate',
  right: 'navigate',
  ok: 'navigate',
  back: 'navigate',
  home: 'navigate',
  switch: 'navigate',
  favourite: 'open',
  find: 'type',
  volumeup: 'volume',
  volumedown: 'volume',
  mute: 'volume',
  play: 'media',
  pause: 'media',
  stop: 'media',
  rewind: 'media',
  forward: 'media',
  input: 'inputs',
  poweroff: 'power',
  tv: 'control',
};
function parseAction(b) {
  if (!b || typeof b.action !== 'string') return null;
  const action = b.action;
  if (/^(up|down|left|right|ok|back|home|switch)$/.test(action)) return { action };
  if (Object.prototype.hasOwnProperty.call(BUTTONS, action)) return { action };
  if (action === 'input' && typeof b.id === 'string' && /^[\w.\-]{1,120}$/.test(b.id)) return { action, id: b.id };
  if (action === 'tv' && typeof b.key === 'string' && Object.prototype.hasOwnProperty.call(buttons.TV, b.key))
    return { action, key: b.key };
  // the page asks first; a stray request without that answer does nothing
  if (action === 'poweroff' && b.sure === true) return { action };
  if (action === 'favourite' && Number.isInteger(b.index) && b.index >= 1 && b.index <= 8) return { action, index: b.index };
  if (
    action === 'find' &&
    typeof b.query === 'string' &&
    b.query.length <= 64 &&
    !/[\x00-\x1f\x7f]/.test(b.query) &&
    (b.first === undefined || typeof b.first === 'boolean') &&
    (!b.first || b.query.trim())
  )
    return { action, query: b.query, first: b.first === true };
  return null;
}
function create(ctx) {
  const devices = ctx.devices || deviceStore.create(),
    remote = ctx.remote || buttons.create(ctx),
    preview = previews.create(ctx),
    backup = backups.create(ctx),
    editor = backup.editor;
  let server = null,
    opening = null,
    tls = null,
    invite = '',
    asking = null, // the device that scanned the code: {token, code, kind}
    until = 0, // when the invitation or the request ends
    timer = null,
    epoch = 0;
  const sockets = new Set(),
    listeners = { home: null, switch: null },
    refused = {};
  let pending = null;
  // A sleeping TV may resume with a timer whose wall-clock deadline already passed, so every use looks at the clock.
  function check() {
    if (until && Date.now() >= until) endPairing();
    if (server && !until && !devices.all().length) stop();
    seers();
  }
  // whoever looks at the screen and may no longer
  function seers(gone) {
    preview.only(id => id !== gone && (devices.find(id) || { permissions: [] }).permissions.indexOf('preview') >= 0);
  }
  function active() {
    check();
    return !!server && devices.all().length > 0;
  }
  function endPairing() {
    invite = '';
    asking = null;
    until = 0;
    if (!devices.all().length) stop();
  }
  // the next time something ends by itself. A timer cannot hold 30 days
  function arm() {
    clearTimeout(timer);
    const ends = devices.all().map(d => d.expires);
    if (until) ends.push(until);
    if (!ends.length) return;
    timer = setTimeout(
      () => {
        check();
        arm();
      },
      Math.min(12 * 3600000, Math.max(0, Math.min.apply(null, ends) - Date.now()) + 5)
    );
    if (timer.unref) timer.unref();
  }
  function finish(surface, event) {
    const fn = listeners[surface];
    if (!fn) return false;
    fn(event);
    return true;
  }
  function stop() {
    epoch++;
    clearTimeout(timer);
    invite = '';
    asking = null;
    until = 0;
    remote.close();
    if (pending) pending.done(false);
    finish('home', { off: true });
    finish('switch', { off: true });
    if (server) server.close();
    server = tls = null;
    for (const s of sockets) s.destroy();
    sockets.clear();
  }
  function wait(surface, res) {
    if (!active()) return web.json(res, { off: true });
    finish(surface, {});
    const timeout = setTimeout(() => finish(surface, {}), 24000);
    function cleanup() {
      clearTimeout(timeout);
      if (listeners[surface] === reply) listeners[surface] = null;
    }
    function reply(event) {
      cleanup();
      res.setHeader('Cache-Control', 'no-store');
      web.json(res, event);
    }
    res.once('close', cleanup);
    listeners[surface] = reply;
    if (pending && pending.surface === surface) {
      reply(pending.event);
      pending.done(true);
    }
  }
  const launchHome = () => ctx.luna(APP + 'launch', { id: home.target() });
  async function sendEvent(event) {
    if (event.action === 'home') return (await launchHome()).returnValue === true;
    if (Object.prototype.hasOwnProperty.call(BUTTONS, event.action)) return remote.press(event.action);
    if (event.action === 'poweroff') {
      // standby, like the power button. A TV on its way there may not answer any more
      const r = await ctx.luna('luna://com.webos.service.tvpower/power/powerOff', { reason: 'remoteKey' });
      return !(r.returnValue === false && r.errorCode !== undefined);
    }
    if (event.action === 'tv') {
      // Never in the manager or the Homebrew Channel: there these buttons could give this device more than the owner allowed.
      const f = await ctx.luna(APP + 'getForegroundAppInfo', {});
      if (!f || f.returnValue === false || typeof f.appId !== 'string' || f.appId === MANAGER || /^org\.webosbrew\./.test(f.appId))
        return 'owner';
      return remote.press(event.key, true);
    }
    if (event.action === 'input') return (await ctx.feature('apps').openInput(event.id)).returnValue === true;
    if (event.action === 'switch') return (await ctx.feature('apps').openSwitch()).returnValue === true;
    const wantsHome = event.action === 'find' || event.action === 'favourite';
    const surface = !wantsHome && listeners.switch ? 'switch' : 'home';
    if (wantsHome && listeners.switch) return false;
    if (finish(surface, event)) return true;
    // While a page reattaches, hold at most one key briefly. Never replay navigation after an app change.
    if (pending) return false;
    return new Promise(resolve => {
      const timer = setTimeout(() => done(false), wantsHome ? 4000 : 180);
      function done(ok) {
        clearTimeout(timer);
        if (pending && pending.done === done) pending = null;
        resolve(ok);
      }
      pending = { surface, event, done };
      if (wantsHome)
        launchHome().then(
          r => {
            if (r.returnValue !== true) done(false);
          },
          () => done(false)
        );
    });
  }
  async function favourites() {
    const api = ctx.feature('apps');
    if (!api || !api.apps || !api.canPhoneLaunch) return [];
    const installed = await api.apps(),
      cfg = ctx.config.get(),
      labels = cfg.tiles || {},
      out = [];
    (Array.isArray(cfg.dock) ? cfg.dock : []).slice(0, 8).forEach((id, i) => {
      if (typeof id !== 'string' || id.startsWith('__') || !api.canPhoneLaunch(id)) return;
      const app = installed.find(a => a.id === id);
      if (!app || app.input) return;
      const label = (labels[id] || {}).label || app.title || 'Favourite ' + (i + 1);
      out.push({ index: i + 1, id, label: String(label).slice(0, 40) });
    });
    return out;
  }
  // a refusal is written down once a minute at most, with the name the service gave the device and nothing it sent
  function refuse(device, need) {
    const k = device.id + need;
    if (Date.now() - (refused[k] || 0) < 60000) return;
    refused[k] = Date.now();
    console.log('phone: refused ' + need + ' to ' + device.name);
  }
  async function inputs() {
    const api = ctx.feature('apps');
    return api && api.phoneInputs ? api.phoneInputs() : [];
  }
  // Home's settings, for a device that may edit them (editor.js). One change at a time
  let editing = false;
  async function settings(b, device) {
    if (
      !b ||
      ![
        'get',
        'preview',
        'cancel',
        'save',
        'export',
        'check',
        'copies',
        'back',
        'drop',
        'guest',
        'calendar',
        'action',
        'offers',
        'things',
        'house',
        'try',
      ].includes(b.op)
    )
      return null;
    if (!ctx.feature('native') || !ctx.feature('native').edit || !home.nativeInstalled()) return { error: 'native' };
    if (b.op === 'get') return editor.state();
    if (b.op === 'cancel') return editor.preview(null);
    if (b.op === 'export') return backup.toFile();
    if (b.op === 'check') return backup.check(b.file);
    if (b.op === 'guest') {
      if (b.guest !== null && (!b.guest || typeof b.guest !== 'object')) return null;
      const r = ctx.feature('native').guest.set(b.guest);
      if (r.ok) {
        console.log('guest wi-fi: ' + (b.guest ? 'set' : 'removed') + ' from ' + device.name);
        ctx.feature('native').tell({ guest: !!r.guest });
      }
      return r;
    }
    if (b.op === 'calendar') {
      if (b.calendar !== null && (!b.calendar || typeof b.calendar !== 'object')) return null;
      const r = ctx.feature('native').calendar.set(b.calendar);
      if (r.ok) {
        console.log('calendar: ' + (b.calendar ? 'set' : 'removed') + ' from ' + device.name);
        if (ctx.feature('widgets')) ctx.feature('widgets').forget('calendar');
        ctx.feature('native').tell({ widgetsChanged: true });
      }
      return r;
    }
    if (b.op === 'try') return ctx.feature('presses') ? ctx.feature('presses').attempt(b) : null;
    if (b.op === 'offers') return ctx.feature('actions') ? ctx.feature('actions').offers() : null;
    if (b.op === 'things') return ctx.feature('house') ? ctx.feature('house').offers() : null;
    if (b.op === 'house') {
      if (!ctx.feature('house') || typeof b.id !== 'string' || ['add', 'drop', 'up'].indexOf(b.do) < 0) return null;
      const r = await ctx.feature('house').edit(b, 'phone');
      if (r.ok) {
        ctx.feature('native').tell({ house: ctx.feature('house').available() });
        console.log('at home: ' + r.house.length + ' chosen, from ' + device.name);
      }
      return r;
    }
    if (b.op === 'action') {
      if (!ctx.feature('actions') || (typeof b.drop !== 'string' && (!b.action || typeof b.action !== 'object'))) return null;
      const r = b.action ? ctx.feature('actions').set(b.action) : ctx.feature('actions').drop(b.drop);
      if (r.ok) {
        ctx.feature('native').tell({ actions: ctx.feature('actions').names() });
        console.log('action: ' + (b.action ? 'kept' : 'removed') + ' from ' + device.name);
      }
      return r;
    }
    if (b.op === 'copies') {
      const copies = backup.list();
      return copies ? { copies } : { error: 'unreadable' };
    }
    if (b.op !== 'back' && b.op !== 'drop' && (!b.config || typeof b.config !== 'object')) return null;
    if (b.op === 'preview') return editor.preview(b.config);
    if (editing) return { error: 'busy' };
    editing = true;
    try {
      return b.op === 'drop' ? await editor.drop(b.id) : b.op === 'back' ? await backup.back(b.id) : await backup.save(b, device.name);
    } finally {
      editing = false;
    }
  }
  function makeHandler(session, local) {
    let windowAt = 0,
      hits = {},
      busy = false;
    return async function remote(req, res) {
      function send(code, data) {
        if (res.finished || res.destroyed) return;
        if (data === undefined) data = { ok: code === 200 };
        web.json(res, data, code);
      }
      const host = local + ':' + req.socket.localPort,
        from = req.socket.remoteAddress;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
      );
      check();
      if (session !== epoch || req.headers.host !== host || !(privateIp(from) || local === '127.0.0.1')) return send(403);
      const now = Date.now();
      if (now - windowAt >= 1000) {
        windowAt = now;
        hits = {};
      }
      hits[from] = (hits[from] || 0) + 1;
      if (hits[from] > 16) return send(429);
      if (req.method === 'GET' && req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(PAGE);
      }
      if (req.method !== 'POST' || !['/pair', '/event', '/state', '/leave', '/preview', '/settings', '/picture'].includes(req.url))
        return send(404);
      if (
        req.headers.origin !== 'https://' + host ||
        req.headers['content-type'] !== (req.url === '/picture' ? 'image/jpeg' : 'application/json')
      )
        return send(403);
      const most = req.url === '/settings' ? 131072 : req.url === '/picture' ? gallery.MAX : 1024;
      if (!/^\d+$/.test(req.headers['content-length'] || '') || +req.headers['content-length'] > most || req.headers['transfer-encoding'])
        return send(413);
      const cookie = (/(?:^|;\s*)__Host-calm=([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '') || [])[1] || '';
      const who = () => devices.byToken(cookie),
        waits = () => !!asking && matches(cookie, asking.token);
      if (req.url !== '/pair' && !who() && !waits()) return send(401);
      // a picture for Home. Whoever may not send one is told before it is read
      if (req.url === '/picture' && !(who() && who().permissions.includes('settings'))) {
        if (who()) refuse(who(), 'settings');
        return send(403, { denied: 'settings' });
      }
      try {
        const sent = req.url === '/picture';
        if (!sent) req.setEncoding('utf8');
        const file = sent ? await web.bytes(req, most) : null,
          b = sent ? {} : await web.body(req, most);
        check();
        if (session !== epoch) return send(403);
        if (req.url === '/pair') {
          if (!b || !matches(b.invite, invite)) return send(401);
          invite = '';
          // A scan claims the one-use invitation. No access until the viewer matches this code and confirms on the TV.
          asking = {
            token: secret(),
            code: crypto.randomBytes(3).toString('hex').toUpperCase(),
            kind: deviceStore.KINDS.indexOf(b.kind) >= 0 ? b.kind : 'Phone',
          };
          const age = COOKIE_MS / 1000;
          res.setHeader('Set-Cookie', '__Host-calm=' + asking.token + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + age);
          return send(202, { confirmation: asking.code });
        }
        const device = who();
        if (!device) {
          if (!waits()) return send(401);
          return req.url === '/state' ? send(202, { confirmation: asking.code }) : send(403);
        }
        const may = p => device.permissions.indexOf(p) >= 0;
        if (req.url === '/leave') {
          devices.revoke(device.id);
          seers();
          keepCertificate();
          setTimeout(check, 500); // after the answer: this may close the port
          return send(200);
        }
        if (req.url === '/state')
          return send(200, {
            ok: true,
            name: device.name,
            permissions: device.permissions,
            expires: device.expires,
            favourites: may('open') ? await favourites() : [],
            inputs: may('inputs') ? await inputs() : [],
          });
        if (req.url === '/preview') {
          if (!may('preview')) {
            refuse(device, 'preview');
            return send(403, { denied: 'preview' });
          }
          res.once('close', () => !res.finished && seers(device.id));
          const p = await preview.get(device);
          // revoked or gone while the picture was taken
          const current = who();
          if (session !== epoch || !current) return send(401);
          if (current.permissions.indexOf('preview') < 0) return send(403, { denied: 'preview' });
          if (!p.image) return send(200, { reason: p.reason });
          if (res.finished || res.destroyed) return;
          res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': p.image.length });
          return res.end(p.image);
        }
        if (req.url === '/picture') {
          if (!may('settings')) return send(403, { denied: 'settings' });
          const r = file ? gallery.add(file) : { error: 'picture' };
          if (r.id) console.log('pictures: one more, from ' + device.name);
          return send(200, r);
        }
        if (req.url === '/settings') {
          if (!may('settings')) {
            refuse(device, 'settings');
            return send(403, { denied: 'settings' });
          }
          // one of the pictures, to choose from
          if (b && b.op === 'picture') {
            const p = gallery.read(b.id);
            if (!p) return send(404);
            res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': p.length });
            return res.end(p);
          }
          const r = await settings(b, device);
          return r ? send(session === epoch && who() ? 200 : 401, r) : send(400);
        }
        const event = parseAction(b);
        if (!event) return send(400);
        const need = NEEDS[event.action];
        if (!may(need)) {
          refuse(device, need);
          return send(403, { denied: need });
        }
        if (busy) return send(409);
        busy = true;
        try {
          if (event.action === 'favourite') {
            const fav = (await favourites()).find(x => x.index === event.index && x.id === b.id);
            if (!fav || session !== epoch || !who()) return send(409);
            event.id = fav.id;
          }
          if (event.action === 'input' && !((await inputs()).some(x => x.id === event.id) && session === epoch && who())) return send(409);
          const done = await sendEvent(event);
          if (done === 'owner') return send(409, { owner: true });
          if (!done && /volume|media|power|control/.test(need)) return send(409, { unsupported: true });
          return send(done ? 200 : 409);
        } finally {
          busy = false;
        }
      } catch (_) {
        return send(503);
      }
    };
  }
  // open the port on the private address. Resolves true, or an error for the manager
  function listen() {
    if (server) return Promise.resolve(true);
    if (!opening)
      opening = open().then(
        r => ((opening = null), r),
        () => ((opening = null), stop(), 'Secure pairing unavailable. Check the TV certificate, OpenSSL and port 8771.')
      );
    return opening;
  }
  async function open() {
    const ip = ctx.phoneTest ? '127.0.0.1' : address();
    if (!ip) return 'Connect the TV to your private home network first.';
    const session = ++epoch;
    const c = keptCertificate(ip) ? stored(P.PHONE) : await credentials(ip);
    if (session !== epoch) return 'Pairing cancelled.';
    const fp = fingerprint(c.cert);
    const srv = https.createServer(
      {
        minVersion: 'TLSv1.2',
        secureOptions: crypto.constants.SSL_OP_NO_TLSv1 | crypto.constants.SSL_OP_NO_TLSv1_1,
        cert: c.cert,
        key: c.key,
      },
      makeHandler(session, ip)
    );
    server = srv;
    srv.maxConnections = 16;
    srv.setTimeout(12000);
    srv.on('connection', s => {
      sockets.add(s);
      s.once('close', () => sockets.delete(s));
    });
    await new Promise((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(ctx.phoneTest ? ctx.phonePort || 0 : PORT, ip, () => {
        srv.removeListener('error', reject);
        resolve(null);
      });
    });
    srv.on('error', () => {
      if (server === srv) stop();
    });
    if (session !== epoch) {
      srv.close();
      return 'Pairing cancelled.';
    }
    devices.movedTo(ip);
    const addr = /** @type {import('net').AddressInfo} */ (srv.address());
    tls = { cert: c.cert, key: c.key, fingerprint: fp, url: 'https://' + ip + ':' + addr.port + '/' };
    if (devices.kept()) keepCertificate();
    arm();
    return true;
  }
  // the certificate the kept devices know, while it is valid
  function keptCertificate(ip) {
    const key = path.join(P.PHONE, 'key.pem');
    if (!devices.kept() || devices.address() !== ip || !fs.existsSync(key)) return false;
    return Date.now() - fs.statSync(key).mtime.getTime() < (CERT_DAYS - 1) * 24 * 3600000;
  }
  async function start() {
    if (opening || until) return { error: 'The remote is already open. Close it before pairing again.' };
    if (devices.unread()) return { error: UNREAD };
    if (devices.full()) return { error: 'Revoke a device first. Six can have access at the same time.' };
    const r = await listen();
    if (r !== true) return { error: r };
    invite = secret();
    until = Date.now() + PAIR_MS;
    arm();
    return { url: tls.url + '#' + invite, fingerprint: tls.fingerprint };
  }
  // the certificate stays with the devices that are kept, and goes with the last of them
  function keepCertificate() {
    if (devices.unread()) return;
    const key = path.join(P.PHONE, 'key.pem'),
      cert = path.join(P.PHONE, 'cert.pem');
    try {
      if (!devices.kept()) {
        for (const f of [key, cert]) if (fs.existsSync(f)) fs.unlinkSync(f);
      } else if (tls && !fs.existsSync(path.join(P.D, 'phone-tls'))) {
        // the same one is not written again: its age counts from the first time
        if (fs.existsSync(key) && fs.readFileSync(key).equals(tls.key)) return;
        // the key goes first and comes last: when there is one, its certificate is there too
        if (fs.existsSync(key)) fs.unlinkSync(key);
        store.write(cert, tls.cert);
        store.write(key, tls.key);
      }
    } catch (e) {
      console.error('phone: the certificate could not be kept: ' + (e.code || 'error'));
    }
  }
  // after a restart, for the devices that are kept: not at once, Home comes first and the network may take a while
  function restore(n) {
    if (!(devices.kept() || devices.unread()) || server) return;
    const t = setTimeout(async () => {
      if (!(devices.kept() || devices.unread()) || server) return;
      const r = devices.unread() ? UNREAD : await listen();
      if (r !== true && n + 1 < RESTORE_MS.length) restore(n + 1);
    }, RESTORE_MS[n]);
    if (t.unref) t.unref();
  }
  /** @returns {any} */
  const state = () => {
    const on = active(),
      list = devices.shown();
    const s = {
      paired: on,
      pairing: !!until,
      confirmation: asking ? asking.code : '',
      kind: asking ? asking.kind : '',
      expires: until || list.reduce((m, d) => Math.max(m, d.expires), 0),
      devices: list,
      permissions: deviceStore.PERMISSIONS,
    };
    if (devices.unread()) s.error = UNREAD;
    // said with every answer until it is saved, not only once: the manager may be opened again before that
    else if (devices.unsaved()) Object.assign(s, { unsaved: true, error: UNSAVED });
    return s;
  };
  const done = res => web.json(res, state(), devices.unsaved() ? 500 : 200);
  async function handle(req, res, u, body) {
    if (u === '/api/phone/wait' && req.method === 'GET') return wait(req.url === '/api/phone/wait?surface=switch' ? 'switch' : 'home', res);
    if (u !== '/api/phone') return web.notFound(res);
    if (req.method === 'POST') {
      const b = (await body(req, 512)) || {},
        op = b.op;
      // giving access needs the owner in the manager app on the TV; taking it away never does
      if (op === 'pair' || op === 'approve' || op === 'device') {
        const before = epoch;
        const f = await ctx.luna(APP + 'getForegroundAppInfo', {});
        if (epoch !== before || !f || f.returnValue === false || f.appId !== MANAGER)
          return web.json(res, { error: 'Open the TV manager to pair.' }, 403);
        check();
        if (op === 'pair') return web.json(res, await start());
        if (op === 'device') {
          if (!devices.change(b.id, b)) return web.json(res, { error: 'This device has no access any more.' }, 404);
          keepCertificate();
          arm();
          return done(res);
        }
        if (!asking || b.confirmation !== asking.code) return web.json(res, { error: 'Pairing expired or code did not match.' }, 409);
        const d = devices.add(asking.token, asking.kind);
        endPairing();
        arm();
        return web.json(res, Object.assign(state(), { device: d.id }));
      }
      if (op === 'off') {
        devices.clear();
        keepCertificate();
        stop();
        return done(res);
      } else if (op === 'revoke') {
        if (devices.unread()) return web.json(res, { error: UNREAD }, 500);
        devices.revoke(b.id);
        keepCertificate();
        check();
        return done(res);
      } else if (op === 'cancel') endPairing();
      else return web.json(res, { error: 'Unknown action.' }, 400);
    } else if (req.method !== 'GET') return web.notFound(res);
    else devices.retry();
    web.json(res, state());
  }
  devices.load();
  return {
    name: 'phone',
    paths: ['/api/phone', '/api/phone/wait'],
    active,
    handle,
    start: () => restore(0),
    // for the tests: what a restart does after a while
    restored: () => (devices.kept() ? listen() : Promise.resolve(false)),
    close: stop,
  };
}

module.exports = { create };
