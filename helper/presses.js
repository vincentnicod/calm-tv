// More from a taught button of the remote. One press opens its app, as before (config "remap", inputkey.js); a second quick press and holding
// it can do something else, and each of them something else again while a given app is in front (config "presses"):
//   {<code>: {double, long, apps: {<app id> | 'hdmi' | 'live': '__lg' | {single, double, long}}}}
// '__lg' gives the button back while that app is in front: the bind is taken away, since a bound button never reaches LG. That is how a
// set-top box keeps its colour and play keys over HDMI-CEC and Live TV its digits: buttons with such a use get this rule by themselves.
// The hook runs its command once when a button goes down (scripts/presskey.sh, POST /api/press) and writes every press and release into
// its log. The log is read only for the second or so in which a press is still being told apart. A button with nothing but its app does
// not come here at all (scripts/appkey.sh).
//   GET  /api/presses                                {buttons: [{code, app, double, long, apps, notes}], undo}
//   POST /api/presses {code, slot, id, app?}         slot: single | double | long; id '' clears it; app: only while that one is in front
//   POST /api/presses {code, app, keep: bool}        the button is LG's (or the device's) while that one is in front, or no longer
//   POST /api/presses {undo: true}                   the last change of the buttons taken back
//   POST /api/press {code}, {run: '__...'}           from the scripts
// A test of the buttons ("Try the buttons" on Home and on the paired phone's page): the same decisions, but what a press would do is only said.
// It ends when it is stopped, a minute after the last press, or when whoever started it no longer asks.
//   POST /api/presses {try: true, front?, buttons?, presses?}   begins one, also with rules that are not saved yet
//   POST /api/presses {try: <id>, front?, code?, slot?, stop?}  asks again (every second); front: as if that one were open; code and slot: a
//                                                    press without the remote. Replies {try: {id, blind, ready, left, last}} or {try: null, ended}
const crypto = require('crypto');
const exec = require('./exec'),
  P = require('./paths'),
  web = require('./web');

const LONG = 600, // held this long is a long press
  GAP = 320, // a second press later than this is a new one
  TICK = 40,
  GIVE_UP = 10000; // a release that never comes
const TEST = 60000, // a test of the buttons without a press
  ASKED = 4000, // ... or without a question from the phone or Home that began it
  SETTLE = 1200; // the hook looks for changed binds once a second, and compares whole seconds
const SLOTS = ['single', 'double', 'long'];
const CODE = /^\d{1,4}$/,
  ID = /^[A-Za-z0-9][\w.\-]{0,119}$/,
  HDMI = /^com\.webos\.app\.hdmi\d+$/,
  LIVE = 'com.calmtv.live',
  ACTIONS = ['__quick', '__switch', '__network', '__house', '__inputs', '__screen', '__pointer'];
const ACT = /^__act\.([0-9a-f]{12})$/; // a named action (actions.js)
const MOST_APPS = 8;
// What a connected device may be sent over HDMI-CEC: play, pause, stop, rewind, forward, record, colours, channels, guide, info, exit, digits
const CEC = [119, 128, 163, 164, 165, 166, 167, 168, 174, 200, 201, 207, 208, 358, 362, 365, 398, 399, 400, 401, 402, 403].concat(digits());
// ... and what Live TV uses itself
const TV = [358, 362, 365, 398, 399, 400, 401, 402, 403].concat(digits());
function digits() {
  return [2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
}

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const ours = id => ACTIONS.indexOf(id) >= 0 || ACT.test(id);
const target = id => typeof id === 'string' && (ours(id) || ID.test(id));

// what can be kept: only for buttons that have an app, only known slots and places
function clean(p, remap) {
  const out = {};
  if (!isObject(p)) return out;
  for (const code of Object.keys(p)) {
    if (!CODE.test(code) || !isObject(p[code]) || !remap[code]) continue;
    const b = {},
      apps = {};
    for (const s of ['double', 'long']) if (target(p[code][s])) b[s] = p[code][s];
    const at = isObject(p[code].apps) ? p[code].apps : {};
    for (const id of Object.keys(at)
      .filter(x => ID.test(x))
      .slice(0, MOST_APPS)) {
      if (at[id] === '__lg') apps[id] = '__lg';
      else if (isObject(at[id])) {
        const o = {};
        for (const s of SLOTS) if (target(at[id][s])) o[s] = at[id][s];
        if (Object.keys(o).length) apps[id] = o;
      }
    }
    if (Object.keys(apps).length) b.apps = apps;
    if (Object.keys(b).length) out[code] = b;
  }
  return out;
}

// which of a button's rules counts for the app in front: its own before the one for every input. '': none
function place(b, front) {
  const apps = (b && b.apps) || {};
  if (Object.prototype.hasOwnProperty.call(apps, front)) return front;
  const group = HDMI.test(front) ? 'hdmi' : front === LIVE ? 'live' : '';
  return group && apps[group] ? group : '';
}
function rule(b, front) {
  const at = place(b, front);
  return at ? b.apps[at] : null;
}
// what the three presses do now; null: the button is not ours at the moment
function slots(b, single, front) {
  const r = rule(b, front);
  if (r === '__lg') return null;
  return Object.assign({ single }, b && b.double ? { double: b.double } : {}, b && b.long ? { long: b.long } : {}, r || {});
}
// what a waiting press has become at this moment, '' while it can still be something else. p: {at, up, held, does}
function told(p, t) {
  if (p.held) return t - p.at < LONG ? '' : p.does.long ? 'long' : 'single'; // held on a button that only knows a second press: single
  return !p.does.double || t - p.up >= GAP ? 'single' : '';
}
// another press belongs to the one before (its command can start late)
const twice = (p, t) => !!p.does.double && t - (p.up || p.at) <= GAP + 150;
// nothing to tell apart: the button acts when it goes down
const plain = does => !does.double && !does.long;
// what a button makes of a press as a person means it: one tap, two quick ones, or held
function gesture(does, slot) {
  const p = { at: 0, up: 0, held: slot === 'long', does };
  if (plain(does)) return 'single';
  if (p.held) return told(p, LONG);
  p.up = 80;
  if (slot === 'double' && !told(p, p.up) && twice(p, 200)) return 'double';
  return told(p, p.up + GAP);
}
// the codes to leave unbound while this app is in front
const spared = (presses, front) => Object.keys(presses).filter(code => rule(presses[code], front) === '__lg');

// the first extra use of a button: what a device or Live TV needs stays with them unless someone changes it
function defaults(code) {
  const apps = {};
  if (CEC.indexOf(+code) >= 0) apps.hdmi = '__lg';
  if (TV.indexOf(+code) >= 0) apps.live = '__lg';
  return apps;
}

// Things worth knowing about a button, as words for the settings pages: {what, slot?, app?}
//   same  a press does what the single one does anyway      gone  the app is not installed, the action was removed
//   taken Calm TV uses this button itself now           waits one press takes a moment longer: a second one could follow
//   cec   a connected device never gets this button         live  Live TV never gets this button
function notes(code, app, b, o) {
  const out = [],
    has = id =>
      (ACT.test(id) ? !o.acts || o.acts.indexOf(id) >= 0 : !ID.test(id)) || HDMI.test(id) || !o.apps.length || o.apps.indexOf(id) >= 0,
    at = (b && b.apps) || {};
  if (o.taken.indexOf(code) >= 0) out.push({ what: 'taken' });
  const look = (set, single, where) => {
    for (const s of SLOTS) {
      if (!set[s]) continue;
      const n = where ? { slot: s, app: where } : { slot: s };
      if (!has(set[s])) out.push(Object.assign({ what: 'gone' }, n));
      else if (set[s] === single && (s !== 'single' || where)) out.push(Object.assign({ what: 'same' }, n));
    }
  };
  look({ single: app, double: b && b.double, long: b && b.long }, app, '');
  for (const id of Object.keys(at)) {
    if (id !== 'hdmi' && id !== 'live' && !has(id)) out.push({ what: 'gone', app: id });
    else if (at[id] !== '__lg') look(at[id], app, id);
  }
  if (b && b.double) out.push({ what: 'waits' });
  if (CEC.indexOf(+code) >= 0 && at.hdmi !== '__lg') out.push({ what: 'cec' });
  if (TV.indexOf(+code) >= 0 && at.live !== '__lg') out.push({ what: 'live' });
  return out;
}

function create(ctx) {
  const part = n => ctx.feature(n),
    now = ctx.now || Date.now,
    hook = ctx.inputhook || require('./inputhook');
  const kept = () => clean(ctx.config.get().presses, part('inputkey').buttons());
  const pending = {}; // {<code>: {at, from, held, up, does, place, state, timer, test}}
  let test = null; // {id, from, pressed, asked, front, map, last}, while the buttons are only tried

  // what a press stands for
  async function act(id) {
    const quick = part('quick'),
      apps = part('apps');
    if (id === '__quick' || id === '__network' || id === '__house') return quick.open(id.slice(2));
    const named = ACT.exec(id);
    if (named) return part('actions') && part('actions').press(named[1]);
    if (id === '__screen') return quick.screenOff();
    if (id === '__switch') return apps.openSwitch();
    if (id === '__inputs') return new Promise(done => exec.execFile('sh', [P.D + '/inputkey.sh'], { timeout: 8000 }, done));
    if (id === '__pointer') return part('native').pointer();
    if (ID.test(id)) return apps.openInput(id);
  }
  function fire(code, p, slot) {
    p.state = 'done';
    if (p.test) return note(p, code, slot);
    const id = p.does[slot] || p.does.single;
    console.log('remote buttons: button ' + code + ' ' + slot + ' ' + id);
    Promise.resolve()
      .then(() => act(id))
      .catch(e => console.error('remote buttons: ' + e.message));
  }

  // the button's last event, and those since a point of the log
  const events = (code, from) =>
    hook
      .events(from)
      .filter(e => e[0] === +code && (e[1] === 0 || e[1] === 1))
      .map(e => e[1]);
  function heldNow(code) {
    const e = events(code, Math.max(0, hook.logSize() - 16384));
    return e.length ? e[e.length - 1] === 1 : false;
  }
  function look(code) {
    const p = pending[code];
    if (!p) return;
    const held = heldNow(code),
      t = now();
    if (p.held && !held) p.up = t;
    p.held = held;
    if (p.state === 'done') {
      if (t - p.at > GIVE_UP) return drop(code);
      if (!held) {
        if (!repeatsLeft(code, p)) return drop(code);
        // The hook logged release before the last repeat's HTTP request arrived.
        // Stop polling, but remember outstanding commands for at most presskey.sh's timeout.
        clearInterval(p.timer);
        p.expire = setTimeout(() => drop(code), 2000);
      }
      return;
    }
    const slot = told(p, t);
    if (slot) fire(code, p, slot);
  }
  function drop(code) {
    const p = pending[code];
    clearInterval(p.timer);
    clearTimeout(p.expire);
    delete pending[code];
    if (p.test && !test) rebind();
  }
  // Each down before the first release accounts for one repeat command.
  // Exclude later gestures even when the next tap has already reached the log.
  function repeatsLeft(code, p) {
    if (!p.first) return false;
    const e = events(code, p.from),
      release = e.indexOf(0);
    return (release < 0 ? e.length : release) > p.repeats;
  }
  // what the button does now, with the app in front (or the one a test pretends to be there)
  async function resolve(p, code) {
    const map = (p.test && p.test.map) || { buttons: part('inputkey').buttons(), presses: kept() },
      b = map.presses[code],
      single = map.buttons[code];
    let front = (p.test && p.test.front) || '';
    if (!front && b && b.apps) front = ((await part('apps').front()) || {}).appId || '';
    p.place = place(b, front);
    p.rule = rule(b, front);
    p.does = single ? slots(b, single, front) : null;
  }
  async function press(code) {
    let p = pending[code];
    if (p) {
      if (repeatsLeft(code, p)) {
        p.repeats++;
        if (p.expire && !repeatsLeft(code, p)) drop(code);
        return;
      }
      if (p.state === 'waiting' && p.does && twice(p, now())) return fire(code, p, 'double');
      if (p.state === 'waiting' && p.does) fire(code, p, 'single');
      if (p.state === 'waiting') {
        p.again = true; // before the app in front was known
        return;
      }
      drop(code);
    }
    if (!part('inputkey').buttons()[code]) return;
    p = pending[code] = {
      at: now(),
      from: hook.logSize(),
      held: heldNow(code),
      up: now(),
      state: 'waiting',
      does: null,
      timer: null,
      test,
    };
    p.first = p.held;
    p.repeats = 0;
    await resolve(p, code);
    if (!p.does && !p.test) return drop(code); // just left to that app: the bind goes in a moment
    if (!p.does || plain(p.does)) {
      fire(code, p, 'single');
      if (!p.test || !p.held) return drop(code); // tried and still down: its repeats belong to the test, even when that ends now
    }
    if (p.again && p.does && p.does.double) return void (fire(code, p, 'double'), drop(code));
    p.timer = setInterval(() => look(code), TICK);
    look(code);
  }

  // ---- a test: nothing is started, saved or logged, and only the last press is remembered, until the end
  let ended = { id: '', why: '' },
    watch = null;
  const testing = () => !!test || Object.keys(pending).some(code => pending[code].test);
  function note(p, code, slot) {
    if (p.test !== test) return; // over meanwhile
    const taken = part('inputkey').taken().indexOf(code) >= 0,
      own = !p.does;
    test.pressed = now();
    test.last = {
      code,
      slot,
      id: own || taken ? '' : p.does[slot] || p.does.single,
      place: p.rule && (own || p.rule[slot]) ? p.place : '', // the rule that decided. '': the one for everywhere
      own, // the button keeps what LG, the app or the device made it for
      taken, // Calm TV's own key
    };
  }
  // All taught buttons come here during a test, also those with nothing but their app and those left to the app in front. Afterwards the
  // binds are as before, once a tried button that is still down is let go. Each change waits until the hook has seen the one before.
  let boundAt = 0,
    binding = null;
  function rebind() {
    clearTimeout(binding);
    binding = setTimeout(
      () => {
        if (!test && testing()) return;
        boundAt = now();
        part('inputkey').ensure();
      },
      Math.max(0, boundAt + SETTLE - now())
    );
  }
  function begin(b) {
    if (part('inputkey').teaching()) return 'teaching';
    end('other');
    const at = now(),
      taught = part('inputkey').buttons();
    let map = null;
    if (isObject(b.buttons)) {
      const buttons = hook.cleanRemap(b.buttons);
      for (const code of Object.keys(buttons)) if (!taught[code] || !target(buttons[code])) delete buttons[code];
      map = { buttons, presses: clean(b.presses, buttons) };
    }
    test = { id: crypto.randomBytes(6).toString('hex'), from: at, pressed: at, asked: at, front: '', map, last: null };
    for (const code of Object.keys(pending)) pending[code].test = test; // a press on its way is not carried out any more
    watch = setInterval(() => {
      if (now() - test.pressed >= TEST) end('time');
      else if (now() - test.asked >= ASKED) end('gone');
    }, 500);
    rebind();
    return '';
  }
  function end(why) {
    if (!test) return;
    clearInterval(watch);
    ended = { id: test.id, why };
    test.last = null;
    test = null;
    rebind();
  }
  async function attempt(b) {
    if (b.try === true) {
      const error = begin(b);
      if (error) return { error };
    }
    const id = b.try === true ? test.id : b.try,
      over = () => ({ try: null, ended: ended.id === id ? ended.why : 'gone' });
    if (!test || test.id !== id) return over();
    if (b.stop === true) {
      end('stop');
      return over();
    }
    test.asked = now();
    if (typeof b.front === 'string' && b.front !== test.front) {
      test.front = ID.test(b.front) ? b.front : '';
      test.last = null; // it was about another app
    }
    const code = String(b.code || '');
    if (part('inputkey').buttons()[code] && SLOTS.indexOf(b.slot) >= 0) {
      const p = { test, does: null };
      await resolve(p, code);
      note(p, code, p.does ? gesture(p.does, b.slot) : b.slot);
    }
    if (!test || test.id !== id) return over();
    const left = Math.max(0, Math.ceil((test.pressed + TEST - now()) / 1000));
    const blind = !(hook.hookInfo && hook.hookInfo().attached); // no press of the remote will arrive
    return { try: { id, blind, ready: boundAt >= test.from && now() - boundAt >= SETTLE, left, last: test.last } };
  }

  // ---- the settings
  async function state() {
    const ik = part('inputkey'),
      apps = part('apps') ? (await part('apps').apps()).map(a => a.id) : [],
      acts = part('actions')
        ? part('actions')
            .names()
            .map(a => '__act.' + a.id)
        : [],
      remap = ik.buttons(),
      b = kept();
    return {
      buttons: Object.keys(remap).map(code =>
        Object.assign({ code, app: remap[code], double: '', long: '', apps: {} }, b[code], {
          notes: notes(code, remap[code], b[code], { apps, acts, taken: ik.taken() }),
        })
      ),
      undo: ik.undoable(),
      tries: true, // this service can try the buttons
      house: !!(part('house') && part('house').available()) || undefined, // something was chosen for the panel "At home"
    };
  }
  function set(b) {
    const ik = part('inputkey'),
      code = String(b.code || ''),
      place = typeof b.app === 'string' ? b.app : '';
    if (!ik.buttons()[code]) return 'not a taught button';
    if (place && !ID.test(place)) return 'bad app';
    if (typeof b.keep === 'boolean' ? !place : SLOTS.indexOf(b.slot) < 0 || !(b.id === '' || target(b.id))) return 'bad request';
    if (typeof b.keep !== 'boolean' && !place && b.slot === 'single' && !b.id) return 'bad request';
    let full = false;
    ik.change((remap, presses) => {
      if (!place && b.slot === 'single') return void (remap[code] = b.id);
      const one = presses[code] || (presses[code] = b.id || b.keep ? { apps: defaults(code) } : {});
      if (!place) return void (b.id ? (one[b.slot] = b.id) : delete one[b.slot]);
      const at = one.apps || (one.apps = {});
      if (!Object.prototype.hasOwnProperty.call(at, place) && Object.keys(at).length >= MOST_APPS) return void (full = true);
      if (typeof b.keep === 'boolean') {
        if (b.keep) at[place] = '__lg';
        else delete at[place];
        return;
      }
      if (!isObject(at[place])) at[place] = {};
      if (b.id) at[place][b.slot] = b.id;
      else delete at[place][b.slot];
    });
    return full ? 'eight apps at most' : '';
  }

  // the app in front changed: a button that is not ours there is let go, and taken back afterwards
  let let_go = '';
  function foreground(front) {
    const next = spared(kept(), front).sort().join();
    if (next === let_go) return;
    let_go = next;
    part('inputkey').ensure();
  }

  async function handle(req, res, u, body) {
    if (u === '/api/press') {
      if (req.method !== 'POST') return web.notFound(res);
      const b = (await body(req)) || {};
      if (typeof b.run === 'string' && ours(b.run)) test || act(b.run).catch(e => console.error('remote buttons: ' + e.message));
      else if (CODE.test(String(b.code || ''))) press(String(b.code)).catch(e => console.error('remote buttons: ' + e.message));
      else return web.json(res, { error: 'bad request' }, 400);
      return web.json(res, { ok: true });
    }
    if (req.method !== 'POST') return web.json(res, await state());
    const b = (await body(req)) || {};
    if (b.try !== undefined) return web.json(res, await attempt(b));
    if (b.undo === true) {
      if (!part('inputkey').undo()) return web.json(res, { error: 'nothing to undo' }, 409);
      return web.json(res, await state());
    }
    const error = set(b);
    return error ? web.json(res, { error }, 400) : web.json(res, await state());
  }

  return {
    name: 'presses',
    paths: ['/api/presses', '/api/press'],
    handle,
    start: () => {
      const a = part('apps');
      if (a && a.watchForeground) a.watchForeground(foreground);
    },
    foreground,
    state,
    press,
    attempt,
    endTest: end,
    // for inputkey.js: the buttons that need presskey.sh, and the ones to leave alone now
    more: () => Object.keys(testing() ? part('inputkey').buttons() : kept()),
    spared: () => (let_go && !testing() ? let_go.split(',') : []),
  };
}

module.exports = { create, clean, spared, notes, defaults, target, gesture, CEC, TV };
