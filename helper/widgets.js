// The widgets of the native Home's dashboard (native/src/dashboard.rs), an optional page that is off by default. Where they are is a setting
// of Home like any other: config.dashboard = {on, widgets: [{kind, x, y, w, h}]} on a grid of 4 by 3. A widget without a place gets the first
// free one there. Without a list Home shows SHOWN.
// This part also gets what they show, from a fixed list of sources (widgetsources.js):
//   GET /api/native/widgets?kinds=forecast,...   {widgets: {<kind>: {data, at, stale} | {loading} | {error} | {missing}}, again: ms}
// Home asks only while the dashboard is open. It answers at once with what is there and gets new data behind that, so nothing here can
// hold Home up, and nothing is asked from the network at the start of the TV. A source has its own interval, time and size limits and a
// budget for a day; after a failure it pauses longer each time. One that fails or answers nonsense changes no other. The last good answer
// is kept with its time and marked stale once it is too old, on disk (native/widgets-cache.json, root only) unless the source is private.
const fs = require('fs'),
  path = require('path');
const P = require('./paths'),
  web = require('./web'),
  fetch = require('./fetch');

const KINDS = [
  ['clock', 'Clock'],
  ['weather', 'Weather'],
  ['sun', 'Sunrise and sunset'],
  ['forecast', 'Forecast'],
  ['world', 'World clocks'],
  ['channel', 'Favourite channels'],
  ['calendar', 'Calendar'],
  ['network', 'Network'],
  ['vpn', 'VPN'],
  ['health', 'TV health'],
];
const SHOWN = ['clock', 'weather', 'sun'];
const MOST = 20;
// the cities of the world clocks (native/src/zones.rs)
const ZONES = [
  ['losangeles', 'Los Angeles'],
  ['denver', 'Denver'],
  ['chicago', 'Chicago'],
  ['newyork', 'New York'],
  ['saopaulo', 'São Paulo'],
  ['london', 'London'],
  ['zurich', 'Zurich'],
  ['athens', 'Athens'],
  ['johannesburg', 'Johannesburg'],
  ['istanbul', 'Istanbul'],
  ['dubai', 'Dubai'],
  ['delhi', 'Delhi'],
  ['bangkok', 'Bangkok'],
  ['singapore', 'Singapore'],
  ['beijing', 'Beijing'],
  ['tokyo', 'Tokyo'],
  ['sydney', 'Sydney'],
  ['auckland', 'Auckland'],
];
const CLOCKS = ['newyork', 'london', 'tokyo'];

// the setting as it may be kept, or undefined. A kind this version does not know stays: a newer Home may have it
function clean(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return undefined;
  const out = { on: d.on === true };
  if (Array.isArray(d.widgets)) {
    const seen = {};
    out.widgets = d.widgets
      .filter(w => w && typeof w.kind === 'string' && /^[a-z]{1,20}$/.test(w.kind) && !seen[w.kind] && (seen[w.kind] = true))
      .slice(0, MOST)
      .map(w => {
        const o = { kind: w.kind };
        for (const k of ['x', 'y', 'w', 'h']) if (Number.isInteger(w[k]) && w[k] >= 0 && w[k] <= 4) o[k] = w[k];
        return o;
      });
  }
  if (Array.isArray(d.clocks))
    out.clocks = d.clocks.filter((id, i, all) => ZONES.some(z => z[0] === id) && all.indexOf(id) === i).slice(0, 9);
  return out;
}

const FILE = () => path.join(P.NATIVE, 'widgets-cache.json');
const DAY = 24 * 3600 * 1000,
  MINUTE = 60000,
  PAUSE = [1, 2, 5, 15, 30].map(m => m * MINUTE),
  AT_ONCE = 2, // sources at work at the same time
  LIMIT_MS = 15000,
  LIMIT_BYTES = 16 * 1024; // of what a source hands over, as JSON

/** @param {any} ctx @param {any} [given] sources for a test */
function create(ctx, given) {
  const now = ctx.now || Date.now;
  /** @type {any} */
  let sources = given || null,
    kept = null, // {<kind>: {key, at, data}} from the disk, read with the first request
    busy = 0;
  const held = {};
  const source = kind => {
    if (!sources) sources = require('./widgetsources').create(ctx);
    return Object.prototype.hasOwnProperty.call(sources, kind) ? sources[kind] : null;
  };
  function fromDisk() {
    if (kept) return kept;
    try {
      kept = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    } catch (_) {}
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) kept = {};
    return kept;
  }
  function toDisk(kind, o) {
    kept[kind] = o;
    try {
      if (!fs.existsSync(P.NATIVE)) fs.mkdirSync(P.NATIVE, 0o700);
      fs.writeFileSync(FILE() + '.tmp', JSON.stringify(kept), { mode: 0o600 });
      fs.renameSync(FILE() + '.tmp', FILE());
    } catch (_) {} // it is only a copy
  }
  // what is known for this source and the thing it is set to (a city, a calendar). Another one starts empty
  function entry(kind, key, s) {
    let h = held[kind];
    if (!h || h.key !== key) {
      if (h && h.expiry) clearTimeout(h.expiry);
      const old = s.private ? null : fromDisk()[kind],
        same = old && old.key === key && old.at <= now();
      // the budget is the source's: changing its setting does not renew it
      h = held[kind] = {
        key,
        at: same ? old.at : 0,
        data: same ? old.data : null,
        failures: 0,
        next: 0,
        since: h ? h.since : 0,
        asked: h ? h.asked : 0,
      };
    }
    // the clock of a TV can be wrong until it is online
    if (h.at > now()) {
      h.at = 0;
      if (s.private) h.data = null;
    }
    if (h.next > now() + DAY) h.next = 0;
    return h;
  }
  const due = (h, s) => Math.max(h.next, h.at ? h.at + s.every : 0);
  async function load(kind, s, h) {
    if (h.since > now() || now() - h.since >= DAY) {
      h.since = now();
      h.asked = 0;
    }
    if (h.asked >= s.daily) return;
    h.asked++;
    h.loading = true;
    busy++;
    try {
      // a source that throws at once is a failure like any other
      const data = await fetch.within(
        Promise.resolve().then(() => {
          if (held[kind] !== h || (s.private && keyOf(s) !== h.key)) return null;
          return s.load(h.key);
        }),
        s.ms || LIMIT_MS
      );
      if (held[kind] !== h) return;
      if (s.private && keyOf(s) !== h.key) {
        forget(kind);
        return;
      }
      const text = JSON.stringify(data);
      if (!data || typeof data !== 'object' || Buffer.byteLength(text) > LIMIT_BYTES) throw new Error('not usable');
      h.data = JSON.parse(text);
      h.at = now();
      h.failures = h.next = 0;
      if (s.private) {
        if (h.expiry) clearTimeout(h.expiry);
        h.expiry = setTimeout(() => {
          h.data = null;
        }, s.keep);
        h.expiry.unref();
      }
      if (!s.private && held[kind] === h) toDisk(kind, { key: h.key, at: h.at, data: h.data });
    } catch (e) {
      // the reason can have an address in it: only its kind is logged, and only the first time
      if (!h.failures) console.error('widget ' + kind + ': ' + ((e && e.code) || 'failed'));
      h.next = now() + PAUSE[Math.min(h.failures, PAUSE.length - 1)];
      h.failures++;
    } finally {
      h.loading = false;
      busy--;
    }
  }
  function keyOf(s) {
    try {
      const key = s.key();
      return key === null || key === undefined ? null : String(key);
    } catch (_) {
      return null;
    }
  }
  function read(kinds) {
    const widgets = {};
    let again = MINUTE;
    for (const kind of kinds) {
      const s = source(kind);
      if (!s) continue;
      const key = keyOf(s);
      if (key === null) {
        if (s.private) forget(kind);
        widgets[kind] = { missing: true };
        continue;
      }
      const h = entry(kind, key, s);
      if (!h.loading && due(h, s) <= now() && busy < AT_ONCE) load(kind, s, h);
      if (h.at && now() - h.at >= s.keep) h.data = null;
      const waits = h.loading || (due(h, s) <= now() && h.asked < s.daily);
      if (waits) again = Math.min(again, 1000);
      else again = Math.min(again, Math.max(due(h, s) - now(), 5000));
      if (h.data) {
        widgets[kind] = { data: h.data, at: h.at, stale: now() - h.at > s.every * 2 || (h.failures > 0 && now() - h.at > s.every) };
        if (s.private) widgets[kind].validFor = Math.max(0, h.at + s.keep - now());
      } else widgets[kind] = waits ? { loading: true } : { error: true };
    }
    return { widgets, again };
  }
  // a changed setting on a paired device: what was private is gone at once
  function forget(kind) {
    const h = held[kind];
    if (!h) return;
    if (h.expiry) clearTimeout(h.expiry);
    h.data = null;
    h.key = null;
    // Keep the request budget across a removal and re-addition.
    held[kind] = { key: null, since: h.since, asked: h.asked };
  }
  function retain(dashboard) {
    const selected = dashboard && dashboard.on && Array.isArray(dashboard.widgets) ? dashboard.widgets : [];
    for (const kind of Object.keys(held)) {
      if (source(kind).private && !selected.some(w => w && w.kind === kind)) forget(kind);
    }
  }
  function handle(req, res, u) {
    if (req.method !== 'GET') return web.notFound(res);
    const asked = ((/[?&]kinds=([a-z,]{1,300})(?:&|$)/.exec(req.url) || [])[1] || '')
      .split(',')
      .filter((k, i, all) => k && all.indexOf(k) === i);
    res.setHeader('Cache-Control', 'no-store');
    const r = read(asked.slice(0, MOST)),
      native = ctx.feature && ctx.feature('native');
    web.json(res, native && native.masks ? Object.assign(r, native.masks.given(req.url, r.widgets)) : r);
  }
  return { name: 'widgets', paths: ['/api/native/widgets'], handle, read, forget, retain };
}

module.exports = { KINDS, SHOWN, ZONES, CLOCKS, clean, create };
