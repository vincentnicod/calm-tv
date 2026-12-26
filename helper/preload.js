// From cleanyourtv-WebOS (MIT, lasharor and contributors), brought into Calm TV in December 2026; see THIRD-PARTY.md.
// Preloaded apps (issues 105, 148). LG's webos-preload-manager starts apps in the background (YouTube, Netflix, the browser, Home, the
// inputs) so they open faster, and looks again every 5 minutes. On a TV with little memory that costs more than it saves. The daemon
// has a policy per app: isEnabled (on/off), preloadMode (partial, semi-full, full, criu: how much of the app is started) and
// preloadType (periodic: again and again, oneshot: once). The manager app (Memory and ads) shows every app of that policy and lets
// you change it; options.preloadPolicy in config.json keeps the choices as {id: {enabled, mode, type}}.
// Facts from a real TV (webOS 25), see docs/debloat.md:
//  - setPreloadPolicy {application:{id, ...}, permanent} changes the policy at run time only, nothing is kept over a reboot, so the
//    service sets it again after every boot, every wake from standby and every 5 minutes (LG may reset it);
//  - an omitted isEnabled becomes false, so isEnabled is always sent; mode and type the daemon never checks ("bogus" was stored), so
//    they are checked here; isAllowed cannot be changed through the API, only read;
//  - an app with an extPolicy (Home) is managed by LG and is left alone.
// options.closePreloaded (older versions: app ids to close once after boot) still works: an app on it is a disabled one.
//   GET  /api/preload                             the policy as the TV has it, with the saved choices
//   POST /api/preload {id, enabled, mode, type}   any of the three: saved and set at once, without closing a running app
//   POST /api/preload {id, reset: true}           back to what LG had set; a note says so when that is not known
const os = require('os'),
  path = require('path');
const web = require('./web');
const paths = require('./paths');
const store = require('./store'),
  guard = require('./guard');

const SVC = 'luna://com.webos.service.preloadmanager/';
const MODES = ['partial', 'semi-full', 'full', 'criu'];
const TYPES = ['periodic', 'oneshot'];
const DELAY = 90000; // after boot, once the apps have finished starting: reapply the policy
const EVERY = 300000; // the daemon looks every 5 minutes
const RETRIES = 3; // the preload manager may not be ready early in a cold boot: a failed boot, wake or periodic apply is tried again
const RETRY_DELAY = 5000;
const TICK = 10000; // the wake check
const WAKE = 45000; // a gap this long between two ticks: the TV was suspended
const WAKE_AGAIN = 30000; // LG may set its policy a while after the wake
const SAFE = /^com\.(cleanyourtv\.|webos\.app\.(home|hdmi|livetv|tvhotkey))/; // leave LG and launcher policies alone

const isId = id => typeof id === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(id);
// the ids from a request: strings that look like app ids, once each, never one of SAFE
const clean = list => (Array.isArray(list) ? list : []).filter((id, i, a) => isId(id) && !SAFE.test(id) && a.indexOf(id) === i);

// ctx.baseFile: where LG's own policy is kept, written once at the first reading, before the service changed anything. It lives in the
// service folder, so it stays over reboots, standby and updates (it was in /tmp, which a restart of the service or a reboot loses and
// the next reading would then record what the service had set). The file of /tmp is taken over once.
function create(ctx) {
  const { luna, config } = ctx;
  const baseFile = ctx.baseFile || paths.PRELOAD_BASE;
  const oldFile = ctx.oldBaseFile || path.join(os.tmpdir(), 'cytv-preload-base.json');

  // the policy as the TV has it: {apps: [{id, enabled, allowed, mode, type, memory, managed}]}, or {error}
  async function read() {
    const r = await luna(SVC + 'getPreloadPolicy', {});
    if (!r || !Array.isArray(r.applications)) return { error: (r && r.errorText) || 'the preload manager did not answer' };
    return {
      apps: r.applications
        .filter(a => a && isId(a.id))
        .map(a => ({
          id: a.id,
          enabled: a.isEnabled === true,
          allowed: a.isAllowed === true,
          mode: String(a.preloadMode || ''),
          type: String(a.preloadType || ''),
          memory: +a.requiredMemory || 0,
          managed: Array.isArray(a.extPolicy) && a.extPolicy.length > 0,
        })),
    };
  }

  // the firmware of this TV (tv.json, read by the TV profile): a firmware update may change LG's own policy
  const firmware = () => {
    try {
      return String((ctx.profile && ctx.profile.get().firmware) || '');
    } catch (_) {
      return '';
    }
  };

  // What each app had before the service changed anything, from its first reading. It is on the disk before that app is changed. base() gives what
  // is on the disk, and why the rest could not be added: an app that has its entry can be changed all the same. When the file cannot be read, it
  // throws, and nothing is changed. An app that LG adds later is added; one that is away for a while stays. The key "@firmware" says which
  // firmware it was read on: after an update LG's values are read again, and the file is replaced by them.
  // What the TV has may be our own value, when nobody wrote down what it had before: it is what was chosen here, or the record is from a version
  // (no "@version") that forgot to add apps. Such values are kept under "@ours", {id: {boot, set: [values]}}, and are not called LG's until the TV
  // has something that we did not set, or has started again: then LG has set its own, and this is read before a choice is set.
  // (A key with an @ is never an app id, and older versions ignore it.)
  const same = (a, w) => a.enabled === w.enabled && a.mode === w.mode && a.type === w.type;
  const value = a => ({ enabled: a.enabled, mode: a.mode, type: a.type });
  const refused = (what, e) =>
    new Error('The TV cannot ' + what + " LG's own values at the moment (" + (e.code || e.message) + '). Nothing was changed, try again');
  const boot = ctx.boot || guard.started;
  function keep(b) {
    try {
      store.write(baseFile, JSON.stringify(b)); // half of it would make our values look like LG's
    } catch (e) {
      throw refused('write down', e);
    }
  }
  const load = f => {
    try {
      return store.read(f, x => store.isObject(x) && Object.keys(x).length > 0) || null;
    } catch (e) {
      throw refused('read', e);
    }
  };
  // this value is, or is about to be, ours
  function mark(b, id, w) {
    const ours = (b['@ours'] = b['@ours'] || {}),
      o = ours[id] && ours[id].boot === boot() ? ours[id] : { boot: boot(), set: [] };
    if (o.set.some(v => same(v, w))) return false;
    ours[id] = { boot: o.boot, set: o.set.concat(value(w)) };
    return true;
  }
  function base(apps) {
    const fw = firmware(),
      s = saved(),
      there = load(baseFile),
      old = !!(there && fw && there['@firmware'] && there['@firmware'] !== fw);
    let b = there;
    if (old) {
      console.log('preload: the firmware changed (' + there['@firmware'] + ' to ' + fw + "), LG's policy is read again");
      b = { '@version': 2, '@ours': there['@ours'] };
    } else if (!b) {
      b = load(oldFile);
      if (!b || (fw && b['@firmware'] && b['@firmware'] !== fw)) b = { '@version': 2 };
    }
    const next = JSON.parse(JSON.stringify(b)),
      older = next['@version'] !== 2 && !!boot();
    if (!store.isObject(next['@ours'])) delete next['@ours'];
    let changed = b !== there;
    apps.forEach(a => {
      if (next[a.id]) return;
      const o = (next['@ours'] || {})[a.id];
      const ours = o ? o.boot === boot() && o.set.some(v => same(a, v)) : older || (s[a.id] && same(a, want(a, s[a.id])));
      if (ours) return void (changed = mark(next, a.id, a) || changed);
      next[a.id] = value(a);
      if (o) delete next['@ours'][a.id];
      changed = true;
    });
    if (next['@ours'] && !Object.keys(next['@ours']).length) delete next['@ours'];
    if (next['@version'] !== 2 || (fw && next['@firmware'] !== fw)) changed = true;
    next['@version'] = 2;
    if (fw) next['@firmware'] = fw; // also a file from before the mark: this firmware
    if (!changed) return { lg: next, error: '' };
    try {
      keep(next);
      return { lg: next, error: '' };
    } catch (e) {
      return { lg: old ? {} : there || {}, error: e.message };
    }
  }
  // before this value is set for this app: what LG had is on the disk, or it is written down that nobody knows it
  function ready(b, id, w) {
    if (b.lg[id]) return;
    if (b.error) throw new Error(b.error);
    if (mark(b.lg, id, w)) keep(b.lg);
  }

  // the choices: options.preloadPolicy, and the ids of the older closePreloaded as disabled
  function saved() {
    const o = config.options() || {},
      s = {};
    const p = o.preloadPolicy && typeof o.preloadPolicy === 'object' ? o.preloadPolicy : {};
    for (const id of Object.keys(p)) if (isId(id) && !SAFE.test(id)) s[id] = p[id];
    for (const id of clean(o.closePreloaded)) if (!s[id]) s[id] = { enabled: false };
    return s;
  }

  // the value to set: what the TV has, changed by what was chosen, only values that are allowed
  function want(app, c) {
    const w = { enabled: app.enabled, mode: app.mode, type: app.type };
    if (c && typeof c.enabled === 'boolean') w.enabled = c.enabled;
    if (c && MODES.indexOf(c.mode) >= 0) w.mode = c.mode;
    if (c && TYPES.indexOf(c.type) >= 0) w.type = c.type;
    return w;
  }

  async function push(app, w) {
    const r = await luna(SVC + 'setPreloadPolicy', {
      application: { id: app.id, isEnabled: w.enabled, isAllowed: app.allowed, preloadMode: w.mode, preloadType: w.type },
      permanent: false,
    });
    return r && r.returnValue === true ? '' : (r && r.errorText) || 'the preload manager refused';
  }

  /** @type {Promise<any>} */
  let busy = Promise.resolve(); // one change at a time; what a queued change returns comes back to its caller
  const queue = fn => (busy = busy.then(fn, fn));

  // A policy controls future preloads only. Never turn a late boot pass or an unavailable LG service into an app close.
  function apply() {
    return queue(async () => {
      const s = saved();
      if (!Object.keys(s).length) return { changed: [], closed: [] };
      const p = await read();
      if (p.error) return { changed: [], closed: [], error: p.error };
      let b;
      try {
        b = base(p.apps);
      } catch (e) {
        return { changed: [], closed: [], error: e.message };
      }
      const changed = [];
      let error = '';
      for (const a of p.apps) {
        if (!s[a.id] || a.managed || !a.allowed) continue;
        const w = want(a, s[a.id]);
        if (!same(a, w)) {
          let e = '';
          try {
            ready(b, a.id, w);
            e = await push(a, w);
          } catch (x) {
            e = x.message;
          }
          if (e) error = e;
          else changed.push(a.id);
        }
      }
      if (changed.length) console.log('preload: policy set for ' + changed.join(', '));
      return error ? { changed, closed: [], error } : { changed, closed: [] };
    });
  }

  // done: a change that was made, so what other apps wait for is not said as if it had failed
  async function status(error, done) {
    const p = await read();
    if (p.error) return { available: false, error: p.error, apps: [], modes: MODES, types: TYPES };
    const s = saved();
    let b = {};
    try {
      const at = base(p.apps);
      b = at.lg;
      if (!done) error = error || at.error;
    } catch (e) {
      error = error || e.message;
    }
    return Object.assign(
      {
        available: true,
        modes: MODES,
        types: TYPES,
        apps: p.apps.map(a => Object.assign({}, a, { saved: !!s[a.id], base: b[a.id] || null, safe: SAFE.test(a.id) })),
      },
      error ? { error } : {}
    );
  }

  async function handle(req, res, u, body) {
    if (req.method !== 'POST') return web.json(res, await status());
    const b = await body(req);
    if (!isId(b.id)) return web.json(res, { error: 'id must be an app id' }, 400);
    // Home, the inputs, Live TV and our own apps stay as LG set them (Calm TV: the manager lists none of them)
    if (SAFE.test(b.id)) return web.json(res, { error: b.id + ' stays as LG set it' }, 400);
    if (b.mode !== undefined && MODES.indexOf(b.mode) < 0) return web.json(res, { error: 'mode must be one of ' + MODES.join(', ') }, 400);
    if (b.type !== undefined && TYPES.indexOf(b.type) < 0) return web.json(res, { error: 'type must be one of ' + TYPES.join(', ') }, 400);
    if (b.enabled !== undefined && typeof b.enabled !== 'boolean') return web.json(res, { error: 'enabled must be true or false' }, 400);
    let info = '';
    const result = await queue(async () => {
      const p = await read();
      if (p.error) return p.error;
      const app = p.apps.filter(a => a.id === b.id)[0];
      if (!app) return 'the TV has no preload policy for ' + b.id;
      if (!app.allowed) return 'LG does not allow ' + b.id + ' to be preloaded on this TV';
      if (app.managed) return 'LG manages the preloading of ' + b.id + ' itself';
      const back = b.reset === true;
      let w,
        known = true;
      try {
        const at = base(p.apps),
          lg = at.lg[b.id];
        known = !!lg;
        w = !back ? want(app, b) : lg ? value(lg) : value(app);
        ready(at, b.id, w);
      } catch (e) {
        return e.message;
      }
      const e = same(app, w) ? '' : await push(app, w);
      if (e) return e;
      try {
        config.update('manager', c => {
          c.options = c.options || {};
          const pp = Object.assign({}, c.options.preloadPolicy);
          if (back) delete pp[b.id];
          else pp[b.id] = w;
          c.options.preloadPolicy = pp;
          // the older list would disable it again
          if (back && Array.isArray(c.options.closePreloaded)) c.options.closePreloaded = c.options.closePreloaded.filter(x => x !== b.id);
        });
      } catch (x) {
        if (!same(app, w)) await push(app, value(app)); // a change that is not saved would go unseen
        return 'the choice could not be saved (' + (x.code || x.message) + '), try again';
      }
      if (!known && back)
        info =
          'What LG had set for this app was never written down. Your choice is forgotten. After a restart of the TV LG sets its own again.';
      return '';
    });
    syncTick();
    const reply = await status(result, !result);
    web.json(res, info ? Object.assign(reply, { note: info }) : reply);
  }

  // a failed read (the manager is not up yet) is tried again up to RETRIES times; the API (POST) is not retried. Where the manager does
  // not exist (older webOS) the error stays and the retries are a few quiet queries.
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const retryDelay = ctx.retryDelay === undefined ? RETRY_DELAY : ctx.retryDelay;
  async function applyRetry() {
    let r = await apply();
    for (let n = 1; n <= RETRIES && r.error && !r.changed.length && Object.keys(saved()).length; n++) {
      console.log('preload: ' + r.error + ', trying again in ' + retryDelay / 1000 + ' s (' + n + ' of ' + RETRIES + ')');
      await wait(retryDelay);
      r = await apply();
    }
    return r;
  }
  const run = () => applyRetry().catch(e => console.error('preload: ' + e.message));
  // A TV in standby is suspended and Node's timers do not count that time, so the 5 minute check above comes 5 awake minutes after a
  // wake, while LG sets its own policy again at the wake. A jump of the wall clock is a wake: set the choices at once, and once more
  // when LG has finished.
  // The check runs only while at least one app has a saved choice (a choice made or reset in the manager starts or stops it at once), so a
  // TV with no choices has no extra timer.
  let last = 0,
    ticker = null,
    every = null;
  function tick(now) {
    const woke = last && now - last > WAKE;
    last = now;
    if (!woke) return false;
    console.log('preload: the TV woke up, setting the policy');
    run();
    const t = setTimeout(run, WAKE_AGAIN);
    if (t.unref) t.unref();
    return true;
  }
  function syncTick() {
    if (Object.keys(saved()).length) {
      if (ticker) return;
      last = Date.now();
      every = setInterval(run, EVERY);
      if (every.unref) every.unref();
      ticker = setInterval(() => tick(Date.now()), TICK);
      if (ticker.unref) ticker.unref();
    } else if (ticker) {
      clearInterval(ticker);
      clearInterval(every);
      every = null;
      ticker = null;
      last = 0;
    }
  }
  const start = () => {
    syncTick();
    if (ticker) for (const t of [setTimeout(run, 20000), setTimeout(run, DELAY)]) if (t.unref) t.unref();
  };
  return { name: 'preload', paths: ['/api/preload'], handle, start, apply, applyRetry, status, tick, ticking: () => !!ticker };
}

module.exports = { create, clean };
