// The native Home (native/, com.calmtv.calm.native) as the service sees it. It reads the same replies as Classic's page, but keeps
// its settings apart: only this part writes for it, and only into its own folder (native/ in the service's folder). config.json,
// Classic and other launchers are never touched from here. API (loopback only):
//   GET  /api/native          {protocol, id, chosen, revision, locale}: what this service can do for it, the revision of the kept
//                             profile and the TV's language. ?folder=1: Home cannot keep anything beside its program. {folder: true}: now it
//                             can (nativefolder.js)
//   GET  /api/native/profile  {profile, older, copies, guest, widgets: true (it knows the dashboard, widgets.js)}: the copy of its settings
//                             kept here, so an update of its package does not lose them. older: the last one was damaged, this is the one before
//   POST /api/native/profile  {profile, base: {revision, config}, prefer, seen}: keep these settings. `base` is what Home's changes began with.
//                             The next revision is given here. The same settings again change nothing. When others were kept meanwhile, both
//                             are joined ({merged, profile}); a setting changed on both sides is not: 409 {conflicts: [names], profile},
//                             and nothing is written until Home says which one counts (prefer: {name: 'mine' | 'theirs'}, seen: the revision
//                             the person was asked about)
//   GET  /api/native/copies   {copies: [{id, at, why}], unreadable, now, up, revision}, the earlier settings kept on the TV (backup.js; null when
//                             the disk does not say), the time here, the seconds this service runs and the revision it keeps; ?id=<id>:
//                             {id, at, changes: [{key, count | order}]}, what going back to one would change. POST {id} goes back to one
//   POST /api/native/guest    {show: true}: the Wi-Fi for guests (guest.js), to put on the screen; {show: false} when it is off again
//   GET  /api/native/picture/<id>   one of the person's own pictures (gallery.js)
//   GET  /api/native/wait     held open while the native Home is in front: {params} when it is started with a request, {preview} to show
//                             settings without keeping them (null: back to its own), {changed} when a newer profile is kept here, {}
//                             after a while
// Two of these say more while the private details of the dashboard are hidden from paired devices, with POST /api/native/masks: masks.js.
// The app manager gives a native app no way to read the parameters it is started with (SDL's runtime has no call for them), so a start with
// a request ("open Find", "show the inputs") is kept here for a few seconds and handed over on /api/native/wait: see open().
const fs = require('fs'),
  path = require('path');
const P = require('./paths'),
  web = require('./web'),
  home = require('./home'),
  store = require('./store'),
  { merge, same } = require('./editor'),
  backups = require('./backup'),
  gallery = require('./gallery'),
  folders = require('./nativefolder'),
  guests = require('./guest'),
  masking = require('./masks'),
  calendars = require('./calendar');

// What Home and this service say to each other, from the oldest to the newest this service speaks. Home takes the newest that both know and
// without one uses only what every service has: the apps, starting them and the inputs. 1 (`protocol: 1`, never released): settings and
// actions were sent without what they were based on. 2: a change says which settings it began from, a yes which steps were on the screen.
const PROTOCOLS = { from: 2, to: 2 };
// What Home may offer, by name. The first ones are this file's own, the others are parts of the service that can be missing.
const OWN = ['settings', 'copies', 'guest', 'pictures', 'masks'],
  PARTS = ['actions', 'widgets', 'quick', 'network', 'presses', 'house'];
const HOLD = 50000; // below the 2 minutes after which Node 8 closes a silent connection
const FRESH = 8000; // a request nobody fetched in this time is forgotten: Home must not open a list long after the key
const MAX = 256 * 1024; // UTF-8 bytes per profile or merge base, as in native/src/keep.rs
const REQUESTS = ['calmFind', 'calmFromSwitch', 'inputs', 'live', 'guide'];
const FILE = path.join(P.NATIVE, 'profile.json');

const valid = p =>
  !!p &&
  typeof p === 'object' &&
  p.schemaVersion === 1 &&
  Number.isSafeInteger(p.revision) &&
  p.revision > 0 &&
  !!p.config &&
  typeof p.config === 'object' &&
  !Array.isArray(p.config);
function read(file) {
  try {
    const about = fs.statSync(file);
    if (!about.isFile() || about.size > MAX) return null;
    const bytes = fs.readFileSync(file);
    if (bytes.length > MAX) return null;
    const p = JSON.parse(bytes.toString('utf8'));
    return valid(p) ? p : null;
  } catch (_) {
    return null;
  }
}
// the settings alone, without what the service keeps itself, and with the two lists that Home always writes
const FOREIGN = ['options', 'voice', 'notifyApi', 'vpn', 'liveTv', 'buttons', 'presses'];
function settings(config) {
  const c = Object.assign({ dock: [], hidden: [] }, config);
  for (const k of Object.keys(c)) if (c[k] === null || c[k] === undefined || FOREIGN.indexOf(k) >= 0) delete c[k];
  return c;
}
// what Home remembers by itself. An older Home does not send what it does not know: that stays
const remembered = (old, p) => (p.memory || old.memory ? Object.assign({}, old.memory, p.memory) : undefined);
// the kept profile, or the one before it when the file cannot be read
const kept = () => read(FILE) || read(FILE + '.previous');

function create(ctx) {
  let wanted = null,
    waiting = null,
    news = null, // {preview, changed} for Home, with the time
    waitedAt = 0;
  const now = ctx.now || Date.now,
    copies = backups.create(ctx),
    guest = guests.create(ctx),
    folder = ctx.folder || folders.create(ctx),
    calendar = calendars.create(ctx),
    masks = masking.create(ctx, { profile: kept, hand: () => hand(), front: () => front() });

  /** @returns {[any, number]} */
  function write(p) {
    const text = JSON.stringify(p);
    if (Buffer.byteLength(text) > MAX) return [{ error: 'too large' }, 413];
    try {
      if (!fs.existsSync(P.NATIVE)) fs.mkdirSync(P.NATIVE, 0o700);
      // a copy, so that there is never a moment without the file: after a power cut it would look damaged
      if (read(FILE)) store.write(FILE + '.previous', fs.readFileSync(FILE));
      store.write(FILE, text);
    } catch (e) {
      return [{ error: 'could not be kept: ' + (e.code || e.message) }, 500];
    }
    const widgets = ctx.feature && ctx.feature('widgets');
    if (widgets && widgets.retain) widgets.retain(p.config.dashboard);
    return [{ returnValue: true, revision: p.revision }, 200];
  }
  // What Home sends. Everything is decided from the contents, never from what this process remembers: it may have been restarted
  /** @returns {[any, number]} */
  function keep(b) {
    const p = b && b.profile;
    if (!valid(p)) return [{ error: 'not a profile of the native Home' }, 400];
    if (Buffer.byteLength(JSON.stringify(p)) > MAX || (b.base && Buffer.byteLength(JSON.stringify(b.base)) > MAX))
      return [{ error: 'too large' }, 413];
    // Classic's settings that Home only shows are nobody's choice for Home
    if (p.own !== true) return [{ error: 'not settings of its own' }, 400];
    const old = kept(),
      mine = settings(p.config);
    if (!old || !old.own) return write(Object.assign({}, p, { config: mine, revision: Math.max(p.revision, old ? old.revision + 1 : 1) }));
    const theirs = settings(old.config);
    // sent again because the answer got lost, or only what Home noticed by itself
    if (same(mine, theirs)) {
      const memory = remembered(old, p);
      if (memory && !same(memory, old.memory)) return write(Object.assign({}, old, { memory }));
      return [{ returnValue: true, revision: old.revision }, 200];
    }
    const from =
        b.base && b.base.config && typeof b.base.config === 'object' && !Array.isArray(b.base.config) ? settings(b.base.config) : null,
      prefer = b.seen === old.revision && b.prefer && typeof b.prefer === 'object' ? b.prefer : {},
      both = merge(from, mine, theirs, prefer);
    if (both.conflicts.length)
      return [{ error: 'changed on both sides', conflicts: both.conflicts, revision: old.revision, profile: old }, 409];
    const taken = same(both.config, theirs); // the person chose the kept ones: there is nothing to write
    if (!taken) {
      // what the person decided against can be found again under the earlier settings
      if (Object.keys(prefer).length && !copies.take('edit', true))
        return [{ error: 'could not be kept: no copy of the settings that it replaces' }, 500];
      const [r, code] = write(
        Object.assign({}, old, p, { revision: old.revision + 1, own: true, config: both.config, memory: remembered(old, p) })
      );
      if (code !== 200) return [r, code];
    }
    const now = taken ? old : kept();
    return [
      Object.assign({ returnValue: true, revision: now.revision }, same(both.config, mine) ? {} : { merged: true, profile: now }),
      200,
    ];
  }

  function wait(req, res) {
    if (waiting) waiting({}); // one Home, one request
    const timer = setTimeout(() => answer({}), HOLD);
    function gone() {
      clearTimeout(timer);
      waitedAt = now();
      if (waiting === answer) waiting = null;
    }
    function answer(o) {
      gone();
      res.setHeader('Cache-Control', 'no-store');
      web.json(res, o);
    }
    res.once('close', gone);
    waiting = answer;
    masks.listens(req.url);
    hand();
  }
  // Home is on screen: it holds a request open, or just got an answer and asks again
  const front = () => !!waiting || now() - waitedAt < 2000;
  function tell(o) {
    news = Object.assign(news || {}, o, { at: now() });
    hand();
  }
  // settings from a paired device: the next revision, then Home takes it over
  function draft(config) {
    const old = kept();
    const revision = (old ? old.revision : 0) + 1;
    return Object.assign({ schemaVersion: 1 }, old, { revision, own: true, config });
  }
  function edit(config) {
    const p = draft(config),
      revision = p.revision;
    const failed = write(p)[0].error;
    if (failed) return { error: failed };
    tell({ changed: revision, preview: null });
    return { revision };
  }
  // the pointer on Home, off or on again (a remote button, or a device's settings). Before Home has settings of its own it begins with
  // Classic's, as a paired device does
  function pointer() {
    const c = copies.editor.current().raw;
    return copies.editor.put(Object.assign({}, c, { pointer: c.pointer === 'off' ? 'on' : 'off' }), {});
  }
  function hand() {
    const hide = waiting && masks.news();
    if (hide) return waiting(hide);
    if (news && now() - news.at > FRESH) news = null;
    if (news && waiting) {
      const o = Object.assign({}, news);
      delete o.at;
      news = null;
      return waiting(o);
    }
    if (wanted && now() - wanted.at > FRESH) wanted = null;
    if (!wanted || !waiting) return;
    const params = wanted.params;
    wanted = null;
    waiting({ params });
  }
  // start the native Home with a request of Calm's own overlays or keys. Resolves the app manager's reply
  async function open(params) {
    const asked = {};
    for (const k of REQUESTS) if (params && params[k] === true) asked[k] = true;
    const mine = { params: asked, at: now() };
    wanted = Object.keys(asked).length ? mine : null;
    const r = await ctx.luna('luna://com.webos.applicationManager/launch', { id: home.NATIVE, params: {} });
    if (r.returnValue !== true) {
      if (wanted === mine) wanted = null;
      return r;
    }
    mine.at = now();
    hand();
    return r;
  }

  async function handle(req, res, u, body) {
    if (u === '/api/native/wait') return wait(req, res);
    if (u === '/api/native/profile') {
      if (req.method !== 'POST')
        return web.json(res, {
          profile: kept(),
          older: !read(FILE) && !!read(FILE + '.previous'),
        });
      return web.json(res, ...keep(await body(req)));
    }
    if (u.indexOf('/api/native/picture/') === 0) {
      const { status, data: b } = gallery.lookup(u.slice(20));
      if (status === 503) return web.json(res, { error: 'picture unavailable' }, 503);
      if (!b) return web.notFound(res);
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': b.length });
      return res.end(b);
    }
    if (u === '/api/native/guest') {
      if (req.method !== 'POST') return web.notFound(res);
      res.setHeader('Cache-Control', 'no-store');
      const request = await body(req);
      if (!request || typeof request.show !== 'boolean') return web.json(res, { error: 'show' }, 400);
      return web.json(res, guest.show(request.show, request));
    }
    if (u === '/api/native/masks') {
      if (req.method !== 'POST') return web.notFound(res);
      return web.json(res, masks.gone(((await body(req)) || {}).view));
    }
    if (u === '/api/native/copies') {
      if (req.method !== 'POST') {
        res.setHeader('Cache-Control', 'no-store');
        const one = /[?&]id=([^&]*)/.exec(req.url || '');
        if (one) {
          const r = copies.compare(one[1]);
          return web.json(res, r, r.error ? 409 : 200);
        }
        const p = kept();
        return web.json(res, Object.assign(copies.about(), { now: now(), up: Math.floor(process.uptime()), revision: p ? p.revision : 0 }));
      }
      const r = await copies.back((await body(req)).id);
      return web.json(res, r, r.error ? 409 : 200);
    }
    const p = kept(),
      r = await ctx.luna('luna://com.webos.settingsservice/getSystemSettings', { keys: ['localeInfo'] }),
      l = ((r.settings || {}).localeInfo || {}).locales || {};
    return web.json(res, {
      protocols: PROTOCOLS,
      version: ctx.version,
      build: ctx.build || undefined,
      can: OWN.concat(PARTS.filter(n => !!ctx.feature(n))),
      // what there is now, whatever the settings are: neither changes their revision
      copies: (copies.list() || []).length,
      guest: !!guest.about(),
      house: !!(ctx.feature('house') && ctx.feature('house').available()) || undefined, // something was chosen for the panel "At home"
      actions: ctx.feature('actions') ? ctx.feature('actions').names() : undefined, // their names, for the buttons that run one
      // guest screens still protected from a preview. Home ends those it does not show, so that one it lost does not count for ever
      guarded: guest.guarded().length ? guest.guarded() : undefined,
      // the same for the details of the dashboard. An older Home must not end these
      details: masks.list().length ? masks.list() : undefined,
      id: home.NATIVE,
      chosen: home.choice() === home.NATIVE,
      revision: p ? p.revision : 0,
      locale: typeof l.UI === 'string' ? l.UI : '',
      folder: /[?&]folder=1(&|$)/.test(req.url || '') ? folder() : undefined,
    });
  }
  return {
    name: 'native',
    prefix: '/api/native/picture/',
    paths: ['/api/native', '/api/native/profile', '/api/native/wait', '/api/native/copies', '/api/native/guest', '/api/native/masks'],
    handle,
    open,
    profile: kept,
    fits: config => Buffer.byteLength(JSON.stringify(draft(config))) <= MAX,
    edit,
    pointer,
    tell,
    front,
    guest,
    masks,
    calendar, // widgetsources.js
    // preview.js
    secret: () => guest.secret() || masks.secret(),
    generation: () => guest.generation() + masks.generation(),
  };
}

module.exports = { create, PROTOCOLS };
