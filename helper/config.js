// The settings in config.json, for every part of the service. Read and change them only through this module:
//   config.get()                 a copy of everything
//   config.options()             {debloat, inputKey, liveTv} with their defaults, and switchMore once chosen
//   config.keys()                the learned remote buttons with their defaults
//   config.update(source, fn)    fn changes a copy, which is then written at once (atomically). The read, the change and the write
//                                happen in one go, so two parts of the service can never overwrite each other's settings.
// Only a missing file means that there are no settings yet. While the disk does not let us read the file, get() gives what was read last,
// or nothing (each part has its defaults), and update() throws: a change would write that over all the rest. A damaged file reads as
// nothing. The next change starts from what was read last, and the damaged file stays beside it, as config.json.damaged.
// Every change of an option, a learned key or the Input-key mode is logged with its source ("manager", "launcher", "setup", ...),
// so a setting that changes by itself shows up in the service log and in Share log.
const fs = require('fs'),
  path = require('path');
const P = require('./paths'),
  store = require('./store'),
  { setAside } = require('./retain');

const OPTIONS = { debloat: true, inputKey: true, liveTv: true };
const KEYS = { input: '', home: '', voice: '', guide: '', learned: false };
// what the launcher saves with POST /api/config; everything else belongs to the service and the manager
const LAUNCHER_KEYS = ['dock', 'hidden', 'sort', 'clock', 'topbar', 'tiles', 'hdmi', 'idle', 'night', 'weather', 'place'];

// file: config.json; opts.log(line) for the change log; opts.memory: keep the settings in memory instead (tests)
function create(file, opts) {
  const o = opts || {};
  const log = o.log || (m => console.log(m));
  let mem = o.memory ? JSON.stringify(o.memory) : null;
  let known = '{}', // what was read or written last
    blind = false; // get() had to answer without ever having read it
  /** The settings in the file, 'damaged', or the error of the disk. @returns {any} */
  function look() {
    if (mem !== null) return JSON.parse(mem);
    let text = '{}';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (e) {
      if (e.code !== 'ENOENT') return e;
    }
    try {
      const c = JSON.parse(text);
      if (!c || typeof c !== 'object' || Array.isArray(c)) return 'damaged';
      known = text;
      return c;
    } catch (_) {
      return 'damaged';
    }
  }
  const read = () => {
    const c = look();
    blind = c instanceof Error && known === '{}';
    return c instanceof Error ? JSON.parse(known) : c === 'damaged' ? {} : c;
  };
  // what a change starts from. A part that was just given nothing can have built its change on that: it is refused too
  function base() {
    const c = look(),
      why = c instanceof Error ? /** @type {any} */ (c).code || c.message : blind && 'a moment ago';
    if (why) {
      blind = false;
      throw new Error('the settings cannot be read (' + why + '). Nothing was changed');
    }
    if (c !== 'damaged') return c;
    log('config: ' + file + ' is damaged. It stays as ' + setAside(path.dirname(file), path.basename(file)));
    return JSON.parse(known);
  }
  const write = c => {
    if (mem !== null) return void (mem = JSON.stringify(c));
    const text = JSON.stringify(c, null, 2);
    store.write(file, text);
    known = text;
  };
  // compared with their defaults filled in, so writing a default down is not a change
  const watched = c => ({
    options: Object.assign({}, OPTIONS, c.options),
    keys: Object.assign({}, KEYS, c.keys),
    picker: { mode: (c.picker || {}).mode },
  });
  function report(source, before, after) {
    const a = watched(before),
      b = watched(after);
    for (const sec of Object.keys(b))
      for (const k of Object.keys(Object.assign({}, a[sec], b[sec]))) {
        if (JSON.stringify(a[sec][k]) !== JSON.stringify(b[sec][k]))
          log('config: ' + sec + '.' + k + ' ' + JSON.stringify(a[sec][k]) + ' -> ' + JSON.stringify(b[sec][k]) + ' (' + source + ')');
      }
  }
  function update(source, fn) {
    const before = base();
    const draft = JSON.parse(JSON.stringify(before));
    const r = fn(draft);
    const next = r && typeof r === 'object' ? r : draft;
    write(next);
    report(source, before, next);
    return next;
  }
  return {
    file,
    get: read,
    options: () => Object.assign({}, OPTIONS, read().options || {}),
    keys: () => Object.assign({}, KEYS, read().keys || {}),
    update,
    // for code that still thinks in whole files (tests, older modules): replaces everything, still logged
    replace: (source, c) => update(source, () => c),
  };
}

let shared = null;
// the service's config.json
const main = () => shared || (shared = create(P.CONF));
// settings kept in memory, for the tests
const memory = (initial, log) => create('', { memory: initial || {}, log: log || (() => {}) });

module.exports = { create, main, memory, OPTIONS, KEYS, LAUNCHER_KEYS };
