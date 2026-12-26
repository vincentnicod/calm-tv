// The Wi-Fi for guests, shown by the native Home as a code that a phone's camera reads. Only when somebody set it up on a paired device
// (phone.js, permission "settings"). Kept in native/guest.json for root only: not in the settings, their files or copies (backup.js), not in
// the log, and never sent back to a device. While Home shows it, the picture of the screen for paired devices is held back (guard.js).
const fs = require('fs'),
  path = require('path');
const P = require('./paths'),
  store = require('./store'),
  guards = require('./guard');
const FILE = () => path.join(P.NATIVE, 'guest.json');
const CONTROL = /[\u0000-\u001f\u007f]/;

// {name, password, security, hidden} as it is kept, or a word for what is wrong with it
function checked(b) {
  const name = typeof b.name === 'string' ? b.name : '',
    password = typeof b.password === 'string' ? b.password : '',
    open = b.security === 'open';
  if (!name.trim() || Buffer.byteLength(name) > 32 || CONTROL.test(name)) return 'name';
  if (!open && !/^[\x20-\x7e]{8,63}$/.test(password) && !/^[0-9a-f]{64}$/i.test(password)) return 'password';
  return { name, password: open ? '' : password, security: open ? 'open' : 'wpa', hidden: b.hidden === true };
}
function create(ctx) {
  const guard = guards.create('guest-view', ctx);
  function kept() {
    try {
      const g = checked(JSON.parse(fs.readFileSync(FILE(), 'utf8')));
      return typeof g === 'string' ? null : g;
    } catch (_) {
      return null;
    }
  }
  // what a device is told: never the password
  function about() {
    const g = kept();
    return g ? { name: g.name, security: g.security, hidden: g.hidden } : null;
  }
  // null: forget it. An empty password with the same name keeps the one that is there
  function set(b) {
    if (b === null) {
      try {
        fs.unlinkSync(FILE());
      } catch (e) {
        if (e.code !== 'ENOENT') return { error: 'space' };
      }
      return { ok: true, guest: null };
    }
    const old = kept();
    const g = checked(old && b.password === '' && b.name === old.name ? Object.assign({}, b, { password: old.password }) : b);
    if (typeof g === 'string') return { error: 'guest-' + g };
    try {
      if (!fs.existsSync(P.NATIVE)) fs.mkdirSync(P.NATIVE, 0o700);
      store.write(FILE(), JSON.stringify(g));
    } catch (_) {
      return { error: 'space' };
    }
    return { ok: true, guest: about() };
  }
  // Home puts it on the screen, or takes it off
  function show(on, options) {
    if (on) {
      const g = kept();
      if (!g) return { error: 'none' };
      const guarded = !!options && options.guarded === true,
        id = guarded ? guards.id() : 'legacy';
      if (!guard.open(id)) return { error: 'private' };
      return guarded ? Object.assign(g, { view: id }) : g;
    }
    return guard.close((options && options.view) || 'legacy') ? { ok: true } : { error: 'private' };
  }
  return { about, set, show, guarded: guard.list, secret: guard.secret, generation: guard.generation };
}

module.exports = { create, checked };
