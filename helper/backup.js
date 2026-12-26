// Copies of Home's settings. A file for the person to keep: versioned, with a checksum, without anything secret (editor.js knows only
// settings that are not). And copies on the TV, made by itself before a device changes something, to go back to from the device or from
// Customise on the TV. The five newest are kept.
const crypto = require('crypto'),
  fs = require('fs'),
  path = require('path');
const P = require('./paths'),
  store = require('./store'),
  editors = require('./editor'),
  masks = require('./masks');

const FORMAT = 'calm-tv-settings',
  VERSION = 1,
  MAX = 65536,
  KEEP = 5,
  HOUR = 3600000;
const DIR = () => path.join(P.NATIVE, 'copies');
const NAME = /^\d{1,15}$/; // retain.js keeps these too
// a time before this one is a TV that has not asked the network yet
const KNOWN = Date.UTC(2024, 0);
const LEFT_OUT = [
  'Live TV sources and logins',
  'VPN servers and keys',
  'access of paired devices',
  'pictures',
  'guest Wi-Fi',
  'private app launch arguments',
];
const KEYS = editors.KEYS.filter(k => k !== 'pictures'); // they are not in the file, so neither is which ones to show
// what a setting that nobody chose is like, as far as somebody would notice
const USUAL = {
  sort: 'usage',
  clock: 'auto',
  hdmi: 'auto',
  idle: '3',
  night: 'on',
  weather: 'off',
  pointer: 'on',
  theme: { id: 'classic' },
  topbar: editors.SHOWN,
  dashboard: { on: false },
};
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const sum = settings =>
  crypto
    .createHash('sha256')
    .update(JSON.stringify(editors.sorted(settings)))
    .digest('hex');

// The things a setting is made of, by name and in their order: an app in the dock, a button, the name of a tile. Any other is one thing
/** @returns {Map<string, any>} */
function things(key, value) {
  const v = value === undefined || value === null ? USUAL[key] : value,
    out = new Map();
  const add = (list, name) =>
    (Array.isArray(list) ? list : []).forEach(x => {
      let n = String(name(x || {}));
      while (out.has(n)) n += ' again'; // two buttons can open the same app
      out.set(n, x);
    });
  if (key === 'dock' || key === 'hidden') add(v, x => x);
  else if (key === 'pinnedInputs') add(v, x => x.id);
  else if (key === 'topbar') add(v, x => x.action || x.app);
  else if (key === 'theme') out.set('', Object.assign({}, v, { accent: v.accent || '', prev: null }));
  else if (['tiles', 'easier', 'buttons', 'presses', 'pictures', 'dashboard'].indexOf(key) >= 0) {
    const [list, name] = key === 'pictures' ? ['show', x => x] : ['widgets', x => x.kind];
    for (const k of Object.keys(v || {}).sort()) {
      if (k === list && Array.isArray(v[k])) add(v[k], x => 'one ' + name(x));
      else out.set(k, v[k]);
    }
  } else out.set('', v);
  return out;
}
// how many of them are not the same, or that only their order is another one; null when nothing is
function difference(key, now, then) {
  const [a, b] = [things(key, now), things(key, then)];
  const names = Array.from(new Set(Array.from(a.keys()).concat(Array.from(b.keys()))));
  const count = names.filter(n => a.has(n) !== b.has(n) || !editors.same(a.get(n), b.get(n))).length;
  if (count) return { count };
  const order = m => Array.from(m.keys()).join('\n');
  return key !== 'hidden' && order(a) !== order(b) ? { order: true } : null;
}

// {settings} or {error: 'large' | 'damaged' | 'newer' | 'other'}. Files from before this format are read too: the profile the native Home
// keeps (schemaVersion 1) and Classic's launcher settings
function parse(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX) return { error: 'large' };
  let f;
  try {
    f = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (_) {
    return { error: 'damaged' };
  }
  if (!isObject(f)) return { error: 'other' };
  if (f.format !== undefined) {
    if (f.format !== FORMAT) return { error: 'other' };
    if (!Number.isInteger(f.version) || f.version < 1) return { error: 'damaged' };
    if (f.version > VERSION) return { error: 'newer' };
    if (!isObject(f.settings) || f.sum !== sum(f.settings)) return { error: 'damaged' };
    return { settings: f.settings, made: String(f.made || '').slice(0, 10) };
  }
  if (Number.isInteger(f.schemaVersion)) {
    if (f.schemaVersion > 1) return { error: 'newer' };
    return isObject(f.config) ? { settings: f.config, older: true } : { error: 'damaged' };
  }
  return Array.isArray(f.dock) ? { settings: f, older: true } : { error: 'other' };
}

function create(ctx) {
  const editor = editors.create(ctx),
    now = ctx.now || Date.now;

  function toFile() {
    const c = editor.current().config,
      settings = {};
    for (const k of KEYS) settings[k] = c[k] === undefined ? null : c[k];
    if (settings.theme) settings.theme = { id: settings.theme.id, accent: settings.theme.accent };
    const made = new Date(now()).toISOString().slice(0, 10);
    const file = { format: FORMAT, version: VERSION, made, leftOut: LEFT_OUT, settings, sum: sum(settings) };
    return { name: FORMAT + '-' + made + '.json', file: JSON.stringify(file, null, 1), leftOut: LEFT_OUT };
  }

  // What a file would make of the settings now. Nothing is changed. A setting the file does not have, or that cannot be read, stays
  async function check(text) {
    const f = parse(text);
    if (f.error) return { error: f.error };
    const at = editor.current(),
      config = Object.assign({}, at.config),
      skipped = [];
    const theme = ctx.feature('theme'),
      designs = theme && theme.installed ? theme.installed().map(t => t.id) : [];
    const size = v => (Array.isArray(v) ? v.length : isObject(v) ? Object.keys(v).length : 1);
    for (const k of KEYS) {
      const v = f.settings[k];
      if (v === undefined) continue;
      if (v === null) {
        delete config[k];
        continue;
      }
      let good = editor.checked({ [k]: v }, at.raw)[k];
      if (k === 'theme' && good && designs.indexOf(good.id) < 0) good = undefined;
      if (k === 'buttons' && good) for (const code of Object.keys(good)) if (!(code in at.config.buttons)) delete good[code]; // taught on the TV only
      if (good === undefined || (!size(good) && size(v))) {
        skipped.push(k);
        continue;
      }
      if (k !== 'theme' && size(good) < size(v)) skipped.push(k);
      if (k === 'theme') {
        if (at.config.theme && at.config.theme.id === good.id && at.config.theme.accent === good.accent) good = at.config.theme;
        else delete good.prev;
      }
      config[k] = good;
    }
    const apps = ctx.feature('apps') ? (await ctx.feature('apps').apps()).map(a => a.id) : [];
    const wanted = (config.dock || []).concat(Object.keys(config.tiles || {})).filter(id => !/^__|^com\.webos\.app\.hdmi/.test(id));
    return {
      ok: true,
      made: f.made || '',
      older: !!f.older,
      config,
      revision: at.revision,
      changes: KEYS.filter(k => !editors.same(config[k], at.config[k])),
      skipped,
      missing: apps.length ? wanted.filter((id, i) => apps.indexOf(id) < 0 && wanted.indexOf(id) === i).slice(0, 20) : [],
    };
  }

  // ---- the copies on the TV
  /** One copy: what is in it, 'gone', or 'unreadable' (damaged, or the disk does not let us). @returns {any} */
  function open(id) {
    if (!NAME.test(String(id))) return 'gone';
    try {
      const c = JSON.parse(fs.readFileSync(path.join(DIR(), id + '.json'), 'utf8'));
      if (c.version !== VERSION || !isObject(c.config)) return 'unreadable';
      // a part that is no longer what it was stays as it is on the TV
      for (const k of ['buttons', 'presses']) if (!isObject(c[k])) delete c[k];
      if (typeof c.liveTv !== 'boolean') delete c.liveTv;
      return c;
    } catch (e) {
      return e.code === 'ENOENT' ? 'gone' : 'unreadable';
    }
  }
  /**
   * What the folder has, newest first, from reading it once: whatever is said about the copies comes from one of these. Null when the disk
   * does not say. A file with a short number is a copy only when it can be read as one: a clock near 1970 made it, or somebody else did
   * @returns {Array<{id: string, c: any}> | null}
   */
  function inventory() {
    let files = [];
    try {
      files = fs.readdirSync(DIR());
    } catch (e) {
      if (e.code !== 'ENOENT') return null;
    }
    return files
      .filter(f => /\.json$/.test(f) && NAME.test(f.slice(0, -5)))
      .map(f => ({ id: f.slice(0, -5), c: open(f.slice(0, -5)) }))
      .filter(x => x.c !== 'gone' && (isObject(x.c) || x.id.length > 9))
      .sort((a, b) => +b.id - +a.id);
  }
  const good = all => all.filter(x => isObject(x.c));
  // when it was made; 0 when the clock did not know
  const when = (id, c) => (+id < KNOWN || c.timed === false ? 0 : +id);
  const shown = all =>
    good(all).map(({ id, c }) => ({ id, at: when(id, c), why: c.why === 'restore' || c.why === 'back' ? c.why : 'edit' }));
  // null: the disk does not say
  function list() {
    const all = inventory();
    return all && shown(all);
  }
  // For Home's page about them: also how many cannot be read
  function about() {
    const all = inventory();
    return all ? { copies: shown(all), unreadable: all.length - good(all).length } : { copies: null };
  }
  // What `back` would change now, by the names of the settings and how much in each: never what is in them. Only reads
  function compare(id) {
    const c = open(id);
    if (!isObject(c)) return { error: c };
    const at = editor.current(),
      now = editor.localSettings(at.raw),
      then = editor.localSettings(c.config);
    for (const k of editors.SERVICE) {
      now[k] = at.config[k];
      then[k] = c[k] === undefined ? now[k] : c[k];
    }
    const changes = [];
    for (const key of editors.KEYS) {
      const d = difference(key, now[key], then[key]);
      if (d) changes.push(Object.assign({ key }, d));
    }
    // settings of a newer Home, whatever they are called. Whether phones see private details stays as it is (editor.js)
    const known = editors.KEYS.concat(masks.SETTING);
    const more = Object.keys(Object.assign({}, now, then)).filter(k => known.indexOf(k) < 0 && !editors.same(now[k], then[k]));
    if (more.length) changes.push({ key: 'other', count: more.length });
    return { id: String(id), at: when(id, c), changes };
  }
  // Before a change: the id of the copy, '' when there is none. `always`: also when there is one from the last hour. Its name is its time, or
  // the number after the newest one when the clock is behind that. Then, and before the network has set the clock, nobody knows the time
  let last = null; // the last one made here, {id, at}, by a clock that nobody sets
  function take(why, always) {
    const all = inventory();
    if (!all) {
      console.log('home settings: no copy was made: the disk does not say which there are');
      return '';
    }
    const newest = all[0],
      time = now(),
      running = process.uptime() * 1000;
    if (!always && newest && isObject(newest.c)) {
      const age = when(newest.id, newest.c) ? time - +newest.id : last && last.id === newest.id ? running - last.at : -1;
      if (age >= 0 && age < HOUR) return newest.id;
    }
    const c = editor.current(),
      id = String(Math.max(Math.floor(time), newest ? +newest.id + 1 : 1));
    const copy = { version: VERSION, why, config: c.raw, liveTv: c.config.liveTv, buttons: c.config.buttons, presses: c.config.presses };
    if (+id !== Math.floor(time) || time < KNOWN) Object.assign(copy, { timed: false });
    try {
      const file = path.join(DIR(), id + '.json');
      if (!NAME.test(id) || fs.existsSync(file)) throw new Error('its name is taken');
      for (const d of [P.NATIVE, DIR()]) if (!fs.existsSync(d)) fs.mkdirSync(d, 0o700);
      store.write(file, JSON.stringify(copy));
      const dir = fs.openSync(DIR(), 'r');
      try {
        fs.fsyncSync(dir);
      } finally {
        fs.closeSync(dir);
      }
      if (!editors.same(open(id), copy)) throw new Error('it does not say what was written');
      last = { id, at: running };
      for (const old of all.slice(KEEP - 1)) fs.unlinkSync(path.join(DIR(), old.id + '.json'));
    } catch (e) {
      console.log('home settings: no copy was made: ' + (e.code || e.message));
      return '';
    }
    return id;
  }
  // exactly as they were. What is there now becomes a copy first, so this can be taken back as well
  async function back(id) {
    const c = open(id);
    if (!isObject(c)) return { error: c };
    const r = await editor.put(c.config, { liveTv: c.liveTv, buttons: c.buttons, presses: c.presses }, true, () => take('back', true));
    if (r.error) return r;
    console.log('home settings: an earlier copy is back');
    return { ok: true, revision: r.revision };
  }
  // a device's changes. A restored file always leaves a copy of what it replaces
  async function save(b, who) {
    if (editor.crowded(b.config)) return { error: 'bar' }; // before a copy is made for nothing
    return editor.save(b, who, mixed => take(b.restore === true ? 'restore' : 'edit', mixed || b.restore === true));
  }
  return { toFile, check, list, about, compare, take, back, save, editor };
}

module.exports = { create, parse, VERSION };
