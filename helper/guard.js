// What is on the TV's screen and not for a paired device to see: the code of the guest Wi-Fi (guest.js) and the private details of the
// dashboard (masks.js), each with a list of its own. Every screen is on its list, by an id, until Home says that it has drawn another
// picture, whatever comes in between and in whatever order. While one is left there is no picture of the screen (preview.js), and none for
// GRACE_MS after the last one. A process restart must not make an active screen public, so the list is in a file in native/: ids only,
// nothing of what is shown. 'legacy' stands for a screen of a Home that knows no ids, 'unknown' for a file that cannot be read.
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto');
const P = require('./paths'),
  netcompat = require('./netcompat');
const GRACE_MS = 3000, // a picture that was already on its way
  MOST = 32;
const ID = /^([0-9a-f]{32}|legacy|unknown)$/;

// changes when the TV starts again, not when it only wakes up; '' when it cannot be read
function started() {
  try {
    return fs.readFileSync(path.join(P.PROC, 'sys/kernel/random/boot_id'), 'utf8').trim();
  } catch (_) {
    return '';
  }
}
const id = () => crypto.randomBytes(16).toString('hex');

function create(name, ctx) {
  const FILE = () => path.join(P.NATIVE, name);
  // the clock of the TV can be set while the last moments pass
  const steady = (ctx && (ctx.steady || ctx.now)) || netcompat.steady;
  const boot = started();
  let views = [],
    until = -Infinity,
    generation = 0,
    dated = false;
  try {
    const saved = fs.readFileSync(FILE(), 'utf8');
    views = listed(saved);
  } catch (e) {
    if (e.code !== 'ENOENT') {
      views = ['unknown'];
    }
  }
  // One that does not say in which start of the TV it was: it was this one at the latest, so the next start ends it.
  if ((views.length || until > -Infinity) && !dated && boot) mark(views, until);
  function listed(saved) {
    if (ID.test(saved)) return [saved]; // as it was written before
    const whole = steady() + GRACE_MS;
    if (/^closed:/.test(saved)) return (until = whole), []; // as well. It has a time of day, and the clock can have been set since
    try {
      const m = JSON.parse(saved);
      if (boot && m.boot && m.boot !== boot) return []; // the TV has started again since: no screen of then is left
      if (Array.isArray(m.views) && m.views.every(v => ID.test(v))) {
        dated = !!m.boot;
        // the steady clock goes on when only the service starts again. Without the boot id nobody knows whether it is the same clock
        if (!m.views.length) until = boot && dated && isFinite(m.until) ? Math.min(m.until, whole) : whole;
        return m.views;
      }
    } catch (_) {}
    return ['unknown'];
  }
  function mark(next, end) {
    const file = FILE();
    try {
      fs.writeFileSync(file + '.tmp', JSON.stringify(next.length ? { boot, views: next } : { boot, views: next, until: Math.ceil(end) }), {
        mode: 0o600,
      });
      fs.renameSync(file + '.tmp', file);
    } catch (_) {
      return false;
    }
    generation++;
    views = next;
    until = end;
    return true;
  }
  return {
    // before it is on the screen. False when that could not be written down: then it must not be shown
    open: view => views.length < MOST && mark(views.filter(v => v !== view).concat(view), until),
    // a dismissal, also a late one, ends only the screen it came from. False when it could not be written down
    close: view =>
      views.indexOf(view) < 0 ||
      mark(
        views.filter(v => v !== view),
        steady() + GRACE_MS
      ),
    list: () => views.slice(),
    secret: () => views.length > 0 || steady() < until,
    // how long it still is, once nothing is left
    rest: () => (views.length ? Infinity : Math.max(0, until - steady())),
    generation: () => generation,
  };
}

module.exports = { create, id, started };
