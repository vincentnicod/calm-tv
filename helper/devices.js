// The phones and computers that may use the phone remote (phone.js), what each one may do and until when. A device is known by the
// SHA-256 of its token only: the token itself never leaves its cookie. Access for eight hours lives in memory. Longer access, chosen
// in the manager app, is kept in phone/devices.json (root only) and survives a restart. A name comes from a fixed list, never from the
// device, so nothing personal is kept or logged.
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto');
const P = require('./paths'),
  store = require('./store'),
  netcompat = require('./netcompat');

const HOUR = 3600000,
  MAX = 6;
// what the owner can allow, in the order the manager shows it. BASIC is what a new device gets.
const PERMISSIONS = {
  navigate: 'Move around Calm and Switch',
  type: 'Search from the phone',
  open: 'Open the apps of the dock',
  volume: 'Change the volume',
  media: 'Play and pause',
  inputs: 'Change the input',
  power: 'Turn the TV off',
  control: 'Control every app, like the remote',
  preview: 'See a picture of the screen',
  settings: 'Edit the Home settings',
};
const BASIC = ['navigate', 'type', 'open'];
const TERMS = { session: 8 * HOUR, week: 7 * 24 * HOUR, month: 30 * 24 * HOUR };
const KINDS = ['iPhone', 'iPad', 'Android', 'Computer', 'Phone'];
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const hash = token => crypto.createHash('sha256').update(token).digest('hex');
const allowed = list => Object.keys(PERMISSIONS).filter(p => Array.isArray(list) && list.indexOf(p) >= 0);

// opts.dir: where the longer access is kept; opts.now: a clock for the tests
function create(opts) {
  const o = opts || {},
    dir = o.dir || P.PHONE,
    now = o.now || (() => Date.now()),
    file = path.join(dir, 'devices.json');
  let list = [],
    address = '';

  // a file that the disk does not let us read, or change, is neither missing nor changed: it is tried again
  let unread = '',
    unsaved = '',
    tried = 0;
  /** @type {any} */
  let timer = 0;

  function load() {
    let j;
    try {
      if (fs.statSync(file).mode & 0o077) return void (unread = ''); // somebody else could have written it
      j = store.read(file, o => store.isObject(o) && o.version === 1 && typeof o.address === 'string' && Array.isArray(o.devices));
      unread = '';
    } catch (e) {
      const why = e.code === 'ENOENT' ? '' : e.code || 'error';
      if (why && why !== unread) console.error('phone: the devices cannot be read: ' + why);
      unread = why;
    }
    if (!j) return;
    address = j.address;
    list = j.devices
      .filter(
        d =>
          d &&
          /^[0-9a-f]{8}$/.test(d.id) &&
          /^[0-9a-f]{64}$/.test(d.hash) &&
          KINDS.indexOf(String(d.name).split(' ')[0]) >= 0 &&
          String(d.name).length < 20 &&
          Number.isSafeInteger(d.expires)
      )
      .slice(0, MAX)
      .map(d => ({ id: d.id, hash: d.hash, name: d.name, permissions: allowed(d.permissions), expires: d.expires, seen: 0, kept: true }));
    prune();
  }
  // read again at most once a second, whoever asks
  function ready() {
    if (!unread || process.uptime() - tried < 1) return;
    tried = process.uptime();
    load();
  }
  function save() {
    const was = unsaved;
    unsaved = '';
    clearTimeout(timer);
    const kept = list.filter(d => d.kept);
    try {
      if (!kept.length) {
        try {
          fs.unlinkSync(file);
        } catch (e) {
          if (e.code !== 'ENOENT') throw e;
        }
        return true;
      }
      netcompat.mkdirp(dir);
      fs.chmodSync(dir, 0o700);
      const devices = kept.map(d => ({ id: d.id, hash: d.hash, name: d.name, permissions: d.permissions, expires: d.expires }));
      store.write(file, JSON.stringify({ version: 1, address, devices }));
      return true;
    } catch (e) {
      // somebody who has no access any more would have it again after a start
      unsaved = e.code || 'error';
      if (unsaved !== was) console.error('phone: devices could not be kept: ' + unsaved);
      timer = setTimeout(save, 30000);
      if (timer.unref) timer.unref();
      return false;
    }
  }
  // The TV starts with a wrong clock (1970) until the network has set it. No access is given for longer than a month, so an end further away
  // than that is seen by such a clock: the device stays in the list, and nobody is let in until the clock is right
  const early = d => d.expires > now() + TERMS.month;
  // a clock and not a timer decides: a TV may sleep through the end
  function prune() {
    const t = now(),
      old = list.filter(d => d.expires <= t);
    if (!old.length) return;
    list = list.filter(d => d.expires > t);
    old.forEach(d => console.log('phone: access of ' + d.name + ' ended'));
    if (old.some(d => d.kept)) save();
  }
  const all = () => (ready(), prune(), list.slice());
  const find = id => all().find(d => d.id === id) || null;
  function byToken(token) {
    if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return null;
    const h = Buffer.from(hash(token), 'hex');
    const d = all().find(x => crypto.timingSafeEqual(Buffer.from(x.hash, 'hex'), h));
    if (!d || early(d)) return null;
    d.seen = now();
    return d;
  }
  const full = () => all().length >= MAX;
  function add(token, kind) {
    const base = KINDS.indexOf(kind) >= 0 ? kind : 'Phone',
      names = all().map(d => d.name);
    let name = base;
    for (let n = 2; names.indexOf(name) >= 0; n++) name = base + ' ' + n;
    const d = {
      id: crypto.randomBytes(4).toString('hex'),
      hash: hash(token),
      name,
      permissions: BASIC.slice(),
      expires: now() + TERMS.session,
      seen: now(),
      kept: false,
    };
    list.push(d);
    console.log('phone: ' + name + ' may ' + d.permissions.join(', ') + ' for 8 hours');
    return d;
  }
  // other permissions or another term, from the manager. The term starts again when it is given.
  function change(id, b) {
    const d = find(id);
    if (!d) return null;
    if (Array.isArray(b.permissions)) d.permissions = allowed(b.permissions);
    if (typeof b.term === 'string' && has(TERMS, b.term)) {
      d.expires = now() + TERMS[b.term];
      d.kept = b.term !== 'session';
    }
    console.log(
      'phone: ' + d.name + ' may ' + (d.permissions.join(', ') || 'nothing') + ', ' + Math.ceil((d.expires - now()) / HOUR) + ' h'
    );
    save();
    return d;
  }
  function revoke(id) {
    const d = find(id);
    if (!d) return false;
    list = list.filter(x => x !== d);
    console.log('phone: access of ' + d.name + ' revoked');
    save();
    return true;
  }
  function clear() {
    if (list.length) console.log('phone: all access revoked');
    list = [];
    unread = ''; // whatever is in it
    save();
  }
  // the cookie of a device belongs to the TV's address: after a move to another one it cannot come back
  function movedTo(ip) {
    if (address === ip) return false;
    const had = list.length > 0;
    address = ip;
    if (had) clear();
    return had;
  }
  return {
    load,
    all,
    find,
    byToken,
    full,
    add,
    change,
    revoke,
    clear,
    movedTo,
    address: () => address,
    kept: () => all().some(d => d.kept),
    unread: () => (ready(), !!unread),
    unsaved: () => !!unsaved,
    // the manager looks: what the disk refused is tried at once
    retry() {
      if (unread) load();
      if (unsaved) save();
    },
    // for the manager: everything but the hash
    shown: () => all().map(d => ({ id: d.id, name: d.name, permissions: d.permissions, expires: d.expires, seen: d.seen, kept: d.kept })),
  };
}

module.exports = { create, PERMISSIONS, TERMS, KINDS };
