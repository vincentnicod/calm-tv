// Home's settings edited from a paired device (phone.js, permission "settings"): the native Home's kept profile (native.js) and three settings
// of the service, Live TV, the remote buttons given to apps and what else they do. Everything a device sends is checked here field by field; it can only set
// what Customise on the TV can set. Nothing is saved before "save": a preview is shown by Home and forgotten.
// Both sides may edit at the same time. A device says what it started from; changes to different settings (or to different apps' names) are
// merged, and when both changed the same one the device is asked which to keep.
const config = require('./config'),
  gallery = require('./gallery'),
  presses = require('./presses'),
  widgets = require('./widgets'),
  masks = require('./masks'),
  { GLYPHS, MOST_BUTTONS, clean } = require('./homeconfig'),
  { ACCENTS, HEX, ID } = require('./themeschema');

const CITIES = {
  madrid: 'Madrid',
  brussels: 'Bruxelles',
  amsterdam: 'Amsterdam',
  berlin: 'Berlin',
  rome: 'Rome',
  vienna: 'Vienne',
  prague: 'Prague',
  copenhagen: 'Copenhague',
  paris: 'Paris',
  lisbon: 'Lisbonne',
};
// the top buttons Customise offers (presets in native/src/toolbar.rs)
const BUTTONS = [
  { label: 'Switch', icon: 'switch', action: 'switch' },
  { label: 'Find', icon: 'search', action: 'find' },
  { label: 'Inputs', icon: 'inputs', action: 'inputs' },
  { label: 'Quick settings', icon: 'quick', action: 'quick' },
  { label: 'Settings', icon: 'settings', app: 'com.palm.app.settings' },
  { label: 'Live TV', icon: 'tv', action: 'live' },
  { label: 'LG Home', icon: 'restore', action: 'lghome' },
  { label: 'Power off', icon: 'power', action: 'poweroff' },
  { label: 'VPN', icon: 'shield', action: 'vpn' },
  { label: 'Dashboard', icon: 'grid', action: 'dashboard' }, // only while it is on
  { label: 'Actions', icon: 'check', action: 'actions' }, // actions.js
  { label: 'At home', icon: 'house', action: 'house' }, // house.js, only once something was chosen
];
const SHOWN = BUTTONS.slice(0, 5); // while none were chosen
// a named action as a button of its own. Home and the device's page show the name it has now
const act = a => ({ label: a.name.slice(0, 40), icon: 'check', action: 'act.' + a.id });
const KEYS = config.LAUNCHER_KEYS.concat([
  'pinnedInputs',
  'theme',
  'pictures',
  'pointer',
  'easier',
  'dashboard',
  'liveTv',
  'buttons',
  'presses',
]);
// what is easier to see (native/src/easier.rs): only what is on is kept
const EASIER = { contrast: 'strong', focus: 'clear', text: 'large' };
const SERVICE = ['liveTv', 'buttons', 'presses']; // kept by the service, not in Home's profile
const HDMI = /^com\.webos\.app\.hdmi[1-9]\d*$/;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
// the order of an object's keys does not matter, that of a list does
function sorted(v) {
  if (Array.isArray(v)) return v.map(sorted);
  if (!v || typeof v !== 'object') return v === undefined ? null : v;
  const o = {};
  for (const k of Object.keys(v).sort()) o[k] = sorted(v[k]);
  return o;
}

// Three-way merge: `base` is what `mine` started from, `theirs` what is there now. prefer: {<key>: 'mine' | 'theirs'} settles a conflict,
// or one word for all of them. Settings named in SPLIT are merged entry by entry. A `base` of null: nobody knows it, so every difference is
// a conflict. Keys nobody here knows are merged like the others.
const NOBODY = { unknown: 'base' };
const SPLIT = ['tiles', 'easier', 'buttons', 'presses'];
function merge(base, mine, theirs, prefer) {
  const out = Object.assign({}, theirs),
    conflicts = [];
  const choice = k => (typeof prefer === 'string' ? prefer : (prefer || {})[k]);
  function one(b, m, t, k) {
    if (same(m, b) || same(m, t)) return t;
    if (same(t, b) || choice(k) === 'mine') return m;
    if (choice(k) !== 'theirs') conflicts.push(k);
    return t;
  }
  const more = Object.keys(Object.assign({}, base, mine, theirs)).filter(k => KEYS.indexOf(k) < 0);
  for (const k of KEYS.concat(more)) {
    let v;
    if (SPLIT.indexOf(k) >= 0) {
      const [b, m, t] = [(base || {})[k] || {}, mine[k] || {}, theirs[k] || {}];
      v = {};
      for (const id of Object.keys(Object.assign({}, b, m, t))) {
        const e = one(b[id], m[id], t[id], k);
        if (e !== undefined) v[id] = e;
      }
      if (!Object.keys(v).length && theirs[k] === undefined) v = undefined;
    } else v = one(base ? base[k] : NOBODY, mine[k], theirs[k], k);
    if (v === undefined) delete out[k];
    else out[k] = v;
  }
  return { config: out, conflicts: conflicts.filter((k, i) => conflicts.indexOf(k) === i) };
}

// A device sees only what this service knows (`shown`), the TV has more (`raw`): fields of a newer Home inside a tile, a button or a widget.
// `next` is what the device made of `shown`. Unknown fields stay with the entry they belong to and go with it
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const name = o => (isObject(o) ? o.kind || o.id || o.action || o.app : undefined);
function graft(next, shown, raw) {
  if (same(next, shown)) return raw;
  if (Array.isArray(next) && Array.isArray(shown) && Array.isArray(raw)) {
    const left = raw.slice(),
      before = shown.slice();
    const take = (list, fits) => {
      const i = list.findIndex(fits);
      return i < 0 ? undefined : list.splice(i, 1)[0];
    };
    // Reserve unchanged entries before matching renamed ones. Several shortcuts can open the same app.
    const matched = next.map(x => isObject(x) && take(before, o => same(o, x)));
    return next.map((x, i) => {
      if (!isObject(x)) return x;
      const s = matched[i] || (name(x) && take(before, o => name(o) === name(x)));
      if (!s) return x;
      const r =
        take(left, o => isObject(o) && Object.keys(s).every(k => same(o[k], s[k]))) || (name(s) && take(left, o => name(o) === name(s)));
      return r ? graft(x, s, r) : x;
    });
  }
  if (!isObject(next) || !isObject(shown) || !isObject(raw)) return next;
  const out = {};
  for (const k of Object.keys(raw)) if (!own(shown, k)) out[k] = raw[k];
  for (const k of Object.keys(next)) out[k] = own(shown, k) && own(raw, k) ? graft(next[k], shown[k], raw[k]) : next[k];
  return out;
}

function create(ctx) {
  const part = name => ctx.feature(name);

  // what can be set, as this service keeps it; anything else in the profile is not shown and not lost
  function checked(b, now, local) {
    const c = b && typeof b === 'object' && !Array.isArray(b) ? b : {},
      out = clean(c),
      theme = c.theme || {};
    // A button can only start an app as Customise would. One saved with parameters keeps them, but no new ones can be given.
    if (out.topbar) {
      // Compare only visible fields. Launch arguments can include private app data.
      // Preserve them in the local Classic seed and on the original shortcuts via graft().
      const visible = x => ({ label: x.label, app: x.app, icon: x.icon, action: x.action });
      const known = (clean({ topbar: now && now.topbar }).topbar || [])
        .concat(BUTTONS, part('actions') ? part('actions').names().map(act) : [])
        .map(visible);
      out.topbar = out.topbar.filter(x => {
        if (!local) delete x.params;
        return (!x.action && !!x.app) || known.some(o => same(o, visible(x)));
      });
    }
    if (Array.isArray(c.pinnedInputs))
      out.pinnedInputs = c.pinnedInputs
        .filter(p => p && HDMI.test(p.id || ''))
        .slice(0, 20)
        .map(p => ({ id: p.id, label: String(p.label || '').slice(0, 40), port: +p.port || +p.id.replace(/^.*hdmi/, '') }));
    if (ID.test(String(theme.id || ''))) {
      out.theme = { id: theme.id, accent: HEX.test(String(theme.accent || '')) ? theme.accent.toLowerCase() : '' };
      const prev = theme.prev || {};
      if (ID.test(String(prev.id || ''))) out.theme.prev = { id: prev.id, accent: HEX.test(String(prev.accent || '')) ? prev.accent : '' };
    }
    const pictures = gallery.setting(c.pictures);
    if (pictures) out.pictures = pictures;
    if (typeof c.liveTv === 'boolean') out.liveTv = c.liveTv;
    if (c.buttons && typeof c.buttons === 'object') {
      out.buttons = {};
      for (const k of Object.keys(c.buttons).slice(0, 12))
        if (/^\d{1,4}$/.test(k) && presses.target(c.buttons[k])) out.buttons[k] = c.buttons[k];
    }
    const dashboard = widgets.clean(c.dashboard);
    if (dashboard) out.dashboard = dashboard;
    if (c.pointer === 'on' || c.pointer === 'off') out.pointer = c.pointer;
    if (isObject(c.easier)) {
      out.easier = {};
      for (const k of Object.keys(EASIER)) if (c.easier[k] === EASIER[k]) out.easier[k] = EASIER[k];
    }
    if (c.presses) out.presses = presses.clean(c.presses, out.buttons || (now && now.buttons) || {});
    return out;
  }
  // the settings now, with the service's two
  function current() {
    const kept = part('native').profile(),
      // before Home kept anything: only its own settings, the service's file has secrets as well
      c = Object.assign({}, kept ? kept.config : checked(ctx.config.get(), ctx.config.get(), true)),
      keys = part('inputkey');
    c.liveTv = ctx.config.options().liveTv !== false;
    c.buttons = keys && keys.buttons ? keys.buttons() : {};
    c.presses = keys && keys.presses ? keys.presses() : {};
    return { revision: kept ? kept.revision : 0, raw: c, config: checked(c, c) };
  }
  // the remote's buttons with what is worth knowing about them (presses.js)
  const keys = async () => (part('presses') ? (await part('presses').state()).buttons : []);
  async function state() {
    const now = current(),
      apps = part('apps'),
      theme = part('theme');
    const list = apps ? await apps.apps() : [];
    return {
      revision: now.revision,
      config: now.config,
      front: part('native').front(),
      apps: list.map(a => ({ id: a.id, title: String(a.title || a.id).slice(0, 60) })),
      inputs: apps && apps.phoneInputs ? await apps.phoneInputs() : [],
      themes: theme && theme.installed ? theme.installed() : [],
      guest: part('native').guest.about(),
      calendar: part('native').calendar.about(),
      actions: part('actions') ? part('actions').list() : [],
      house: part('house') ? part('house').list() : null, // null: a service without the panel
      keys: await keys(),
      widgets: { kinds: widgets.KINDS, shown: widgets.SHOWN, zones: widgets.ZONES, clocks: widgets.CLOCKS },
      pictures: gallery.list(),
      room: gallery.MOST,
      accents: ACCENTS,
      icons: GLYPHS,
      cities: CITIES,
      presets: BUTTONS,
      shown: SHOWN,
    };
  }
  // More buttons than there is room for: said, never cut off, or the last one would be gone without a word
  const crowded = c => !!c && Array.isArray(c.topbar) && c.topbar.length > MOST_BUTTONS;
  // show it on Home without keeping it. Home goes back by itself after two minutes, at the first button of the remote, or on null
  function preview(b) {
    const native = part('native');
    if (!native.front()) return { error: 'front' };
    if (crowded(b)) return { error: 'bar' };
    const now = current();
    // only what is known here: for the rest Home keeps showing its own
    const c = b === null ? null : merge(now.config, checked(b, now.raw), now.config, 'mine').config;
    if (c) {
      for (const k of SERVICE.concat('options')) delete c[k];
    }
    native.tell({ preview: c, keys: KEYS });
    return { ok: true };
  }
  function localSettings(raw) {
    const c = Object.assign({}, raw);
    for (const k of SERVICE.concat(['options', 'voice', 'notifyApi', 'vpn'])) delete c[k];
    return c;
  }
  // Plan the changes before touching the service. Publish the profile last so Home
  // cannot observe an edit that was rejected by a different group.
  async function put(profile, service, exactly, protect) {
    const native = part('native'),
      input = part('inputkey'),
      manager = part('manager');
    const before = current(),
      old = before.config;
    const proposed = profile && localSettings(profile);
    // whether a paired device sees private details is for the person at the TV, also when earlier settings come back
    if (proposed) {
      delete proposed[masks.SETTING];
      if (own(before.raw, masks.SETTING)) proposed[masks.SETTING] = before.raw[masks.SETTING];
    }
    const change = k => service[k] !== undefined && !same(old[k], service[k]);
    const live = change('liveTv'),
      buttons = change('buttons'),
      rules = change('presses');
    if (proposed && native.fits && !native.fits(proposed)) return { error: 'too large' };
    if (live && (!manager || typeof manager.setOptions !== 'function' || typeof service.liveTv !== 'boolean')) return { error: 'invalid' };
    if (buttons && (!input || !input.setButtons || (input.accepts && !input.accepts(service.buttons, exactly))))
      return { error: 'invalid' };
    if (rules && (!input || !input.setPresses || !same(service.presses, presses.clean(service.presses, service.buttons || old.buttons))))
      return { error: 'invalid' };
    const copy = protect && protect(live || buttons || rules);
    if (protect && !copy) return { error: 'copy' };
    const begun = [];
    const read = () => current().config;
    const verify = (k, want) => {
      if (!same(read()[k], want)) throw new Error('readback failed');
    };
    const previous = localSettings(before.raw);
    try {
      if (live) {
        begun.push('liveTv');
        await manager.setOptions({ liveTv: service.liveTv });
        verify('liveTv', service.liveTv);
        // Another edit can arrive during the asynchronous manager operation.
        const now = current();
        if (now.revision !== before.revision || !same(old.buttons, now.config.buttons) || !same(old.presses, now.config.presses))
          throw new Error('concurrent edit');
      }
      if (buttons) {
        begun.push('buttons');
        input.setButtons(service.buttons, exactly, true);
        verify('buttons', service.buttons);
      }
      if (rules) {
        begun.push('presses');
        input.setPresses(service.presses, exactly, true);
        const expected = Object.assign({}, service.presses);
        // New rules leave HDMI-CEC and Live TV controls to their original owners.
        if (!exactly)
          for (const code of Object.keys(expected)) {
            const defaults = presses.defaults(code);
            if (!old.presses[code] && !expected[code].apps && Object.keys(defaults).length)
              expected[code] = Object.assign({}, expected[code], { apps: defaults });
          }
        verify('presses', expected);
      }
      if (proposed) {
        begun.push('profile');
        const r = native.edit(proposed);
        if (!r || r.error || !same(localSettings(current().raw), proposed)) throw new Error('profile write failed');
      }
      if ((buttons || rules) && input.rememberEdit) input.rememberEdit(old.buttons, old.presses);
      return { ok: true, revision: current().revision };
    } catch (_) {
      // A setter can throw after changing the file. Re-read each attempted group.
      // Buttons come before their press rules, since removing a button also removes its rules.
      const remaining = [];
      if (begun.includes('profile') && !same(localSettings(current().raw), previous)) {
        try {
          native.edit(previous);
        } catch (_) {}
        if (!same(localSettings(current().raw), previous)) remaining.push('profile');
      }
      if (begun.includes('buttons')) {
        try {
          input.setButtons(old.buttons, true, true);
        } catch (_) {
          remaining.push('buttons');
        }
      }
      if (begun.includes('buttons') || begun.includes('presses')) {
        try {
          if (!same(read().presses, old.presses)) input.setPresses(old.presses, true, true);
        } catch (_) {
          remaining.push('presses');
        }
      }
      if (live && read().liveTv !== old.liveTv) {
        try {
          await manager.setOptions({ liveTv: old.liveTv });
        } catch (_) {
          remaining.push('liveTv');
        }
      }
      const after = read();
      for (const key of SERVICE) {
        if ((begun.includes(key) || (key === 'presses' && buttons)) && !same(after[key], old[key]) && !remaining.includes(key))
          remaining.push(key);
      }
      return remaining.length ? { error: 'partial', remaining, copy } : { error: 'reverted' };
    }
  }
  // b: {base, config, prefer}. Resolves {ok, revision, config} or {conflicts, revision, config}
  async function save(b, who, protect) {
    if (crowded(b.config)) return { error: 'bar' };
    const now = current(),
      base = checked(b.base, now.raw),
      mine = checked(b.config, now.raw),
      prefer = {};
    for (const k of KEYS) if (b.prefer && own(b.prefer, k) && /^(mine|theirs)$/.test(b.prefer[k])) prefer[k] = b.prefer[k];
    const c = b.config;
    if (!isObject(c)) return { error: 'invalid' };
    // Giving back a button also drops its old long/double mappings.
    const themes = part('theme');
    if (
      mine.theme &&
      mine.theme.id !== (now.config.theme || {}).id &&
      themes &&
      themes.installed &&
      !themes.installed().some(t => t.id === mine.theme.id)
    )
      return { error: 'invalid' };
    const rules = Object.assign({}, c.presses);
    for (const k of Object.keys(rules)) {
      if (mine.buttons && !own(mine.buttons, k) && same(rules[k], (base.presses || {})[k])) delete rules[k];
    }
    if (
      (c.theme && !mine.theme) ||
      (own(c, 'presses') && (!isObject(c.presses) || !same(rules, mine.presses))) ||
      ['liveTv', 'buttons'].some(k => own(c, k) && !same(c[k], mine[k])) ||
      Object.keys(mine.buttons || {}).some(k => !own(now.config.buttons, k) && !own(base.buttons || {}, k))
    )
      return { error: 'invalid' };
    // the design before this one, for "back to ..." in Style
    const old = now.config.theme || { id: 'classic', accent: '' };
    if (mine.theme && (mine.theme.id !== old.id || mine.theme.accent !== old.accent)) mine.theme.prev = { id: old.id, accent: old.accent };
    else if (mine.theme) mine.theme = now.config.theme;
    const compared = merge(base, mine, now.config, prefer);
    if (compared.conflicts.length) return { conflicts: compared.conflicts, revision: now.revision, config: now.config };
    const next = compared.config,
      changed = KEYS.filter(k => !same(next[k], now.config[k]));
    if (!changed.length) return { ok: true, revision: now.revision, config: now.config };
    const profile = Object.assign({}, now.raw);
    for (const k of changed) {
      if (next[k] === undefined) delete profile[k];
      // what a newer design keeps in the theme belongs to that design
      else if (k === 'theme' && (now.raw.theme || {}).id !== next.theme.id) profile[k] = next[k];
      else profile[k] = graft(next[k], now.config[k], now.raw[k]);
    }
    const service = {};
    for (const k of SERVICE) if (changed.indexOf(k) >= 0) service[k] = next[k];
    const kept = changed.some(k => SERVICE.indexOf(k) < 0) || !now.revision;
    const r = await put(kept ? profile : null, service, false, protect);
    if (r.error) return r;
    console.log('home settings: ' + changed.join(', ') + ' changed from ' + who);
    const after = current();
    return { ok: true, revision: after.revision, config: after.config, keys: await keys() };
  }
  // a picture leaves the TV, and the settings that show it
  async function drop(id) {
    if (!gallery.remove(id)) return { error: 'gone' };
    const now = current(),
      p = now.raw.pictures;
    if (now.revision && p && Array.isArray(p.show) && p.show.indexOf(id) >= 0) {
      const r = await put(Object.assign({}, now.raw, { pictures: Object.assign({}, p, { show: p.show.filter(x => x !== id) }) }), {});
      if (r.error) return r;
    }
    return { ok: true };
  }
  return { state, preview, save, put, drop, current, checked, crowded, localSettings };
}

module.exports = { create, merge, same, sorted, KEYS, SERVICE, BUTTONS, SHOWN, CITIES };
