// Input key: injects the bundled inputhook (see third-party/inputhook) into LG's input processes and binds the remote's
// Input button (id 241) to scripts/inputkey.sh, which opens the Inputs picker overlay. Removing our bind gives the key
// back to LG's own picker. Other binds in keybinds.json are left alone.
const fs = require('fs'),
  nc = require('./netcompat'),
  store = require('./store'),
  exec = require('./exec'),
  P = require('./paths');
const D = P.D,
  HOOK = P.HOOK,
  CFGDIR = P.HOOK_CFG,
  BINDS = CFGDIR + '/keybinds.json';
// The processes the hook goes into. LG's input service (lginput2) is where the remote's keys arrive on webOS 5 and newer, and the
// only one hooked when it runs. The others are only for firmware without it: in micomservice the hook replaces write(), and that
// process also passes the remote's keys on to HDMI-CEC devices and the soundbar; hooked there, CEC control and eARC stopped
// working after a boot (issue 23).
const PRIMARY = 'lginput2',
  FALLBACK = ['RELEASE', 'micomservice', 'tvservice', 'testapp'];
const TARGETS = [PRIMARY].concat(FALLBACK);
const DEFAULT_KEY = '241',
  COMMAND = 'sh ' + D + '/inputkey.sh',
  VOICE_COMMAND = 'sh ' + D + '/voicekey.sh',
  GUIDE_COMMAND = 'sh ' + D + '/guidekey.sh', // 241: the Input button on the remote this was written with; learned in the setup
  PRESS_COMMAND = 'sh ' + D + '/presskey.sh ', // + the button's code and its app: one that can also be pressed twice or held (presses.js)
  APP_COMMAND = 'sh ' + D + '/appkey.sh '; // + an app id: a remote button given to an app (Customise > Remote buttons)
// the buttons that are never given to an app: arrows, OK, the pointer, Back, mute, volume, power
const RESERVED = [28, 103, 105, 106, 108, 113, 114, 115, 116, 272, 273, 274, 352, 412];
const APP_ID = /^[\w.\-]{1,120}$/,
  CODE = /^\d{1,4}$/;
// the remapped buttons that can be bound: {code: app id}, at most 12, never a reserved button
function cleanRemap(r) {
  const out = {};
  if (!r || typeof r !== 'object' || Array.isArray(r)) return out;
  for (const k of Object.keys(r).slice(0, 12))
    if (CODE.test(k) && RESERVED.indexOf(+k) < 0 && typeof r[k] === 'string' && APP_ID.test(r[k])) out[k] = r[k];
  return out;
}

function procs() {
  const out = [];
  let all = [];
  try {
    all = fs.readdirSync(P.PROC);
  } catch (_) {}
  for (const p of all) {
    if (!/^\d+$/.test(p)) continue;
    try {
      const n = fs.readFileSync(P.PROC + '/' + p + '/comm', 'utf8').trim();
      if (TARGETS.includes(n)) out.push({ pid: p, name: n });
    } catch (_) {}
  }
  const primary = out.filter(x => x.name === PRIMARY);
  return primary.length ? primary : out;
}
const hooked = pid => {
  try {
    return fs.readFileSync(P.PROC + '/' + pid + '/maps', 'utf8').includes('libinputhookpp');
  } catch (_) {
    return false;
  }
};

// The binds we want, from the binds in the file: ours are replaced, anyone else's are kept. A remapped button never takes the place of
// the Input, Voice or Guide key.
function binds(cur, on, key, vkey, gkey, remap, more) {
  const b = Object.assign({}, cur || {}),
    taken = [on ? key : '', vkey, gkey].filter(Boolean),
    want = {};
  const r = cleanRemap(remap);
  for (const k of Object.keys(r))
    if (taken.indexOf(k) < 0) want[k] = (more || []).indexOf(k) >= 0 ? PRESS_COMMAND + k + ' ' + r[k] : APP_COMMAND + r[k];
  for (const k of Object.keys(b)) {
    const c = b[k] && typeof b[k].command === 'string' ? b[k].command : '';
    if (
      (c === COMMAND && (!on || k !== key)) ||
      (c === VOICE_COMMAND && (!vkey || k !== vkey)) ||
      (c === GUIDE_COMMAND && (!gkey || k !== gkey)) ||
      ((c.indexOf(APP_COMMAND) === 0 || c.indexOf(PRESS_COMMAND) === 0) && want[k] !== c)
    )
      delete b[k]; // our binds only, wherever they were
  }
  for (const k of Object.keys(want)) b[k] = { action: 'exec', command: want[k] };
  if (on) b[key] = { action: 'exec', command: COMMAND };
  if (vkey) b[vkey] = { action: 'exec', command: VOICE_COMMAND };
  if (gkey) b[gkey] = { action: 'exec', command: GUIDE_COMMAND };
  return b;
}
function writeBinds(on, key, vkey, gkey, remap, more) {
  // other programs' binds are in it too: they are not lost when it cannot be read for a moment, or is damaged
  const cur = store.read(BINDS, store.isObject, true) || {};
  const before = JSON.stringify(cur),
    b = binds(cur, on, key, vkey, gkey, remap, more);
  if (JSON.stringify(b) === before) return;
  nc.mkdirp(CFGDIR);
  fs.writeFileSync(BINDS + '.tmp', JSON.stringify(b));
  // the hook compares whole seconds: two changes in the same one would look like one
  let last = 0;
  try {
    last = Math.floor(fs.statSync(BINDS).mtimeMs / 1000);
  } catch (_) {}
  const second = Math.floor(Date.now() / 1000);
  if (last && second <= last) fs.utimesSync(BINDS + '.tmp', last + 1, last + 1);
  fs.renameSync(BINDS + '.tmp', BINDS);
}

let busy = false;
// Idempotent: call at start and every so often (LG's input service restarts now and then and loses the hook).
let voiceFn = () => ''; // the key bound to the voice function, or '' (set by the service)
const setVoiceKey = f => {
  voiceFn = f;
};
let guideFn = () => ''; // the key bound to the Live TV guide, or '' (Live TV off or no key learned)
const setGuideKey = f => {
  guideFn = f;
};
let remapFn = () => ({}); // the remote buttons given to apps: {code: app id} (set by the service)
const setRemap = f => {
  remapFn = f;
};
let moreFn = () => []; // the ones of them that can also be pressed twice or held
const setMore = f => {
  moreFn = f;
};
// somebody else's bind on this button (another program of the TV's owner)
function foreign(code) {
  try {
    const c = JSON.parse(fs.readFileSync(BINDS, 'utf8'))[code];
    return !!c && String(c.command || '').indexOf('sh ' + D + '/') !== 0;
  } catch (_) {
    return false;
  }
}
function ensure(enabled, key) {
  const vkey = voiceFn(),
    gkey = guideFn(),
    remap = cleanRemap(remapFn());
  try {
    writeBinds(enabled, String(key || DEFAULT_KEY), vkey ? String(vkey) : '', gkey ? String(gkey) : '', remap, moreFn());
  } catch (e) {
    console.error('inputhook: keybinds:', e.message);
  }
  if (!(enabled || vkey || gkey || Object.keys(remap).length) || busy || !fs.existsSync(HOOK + '/ezinject')) return;
  const todo = procs().filter(p => !hooked(p.pid));
  if (!todo.length) return;
  busy = true;
  try {
    fs.chmodSync(HOOK + '/ezinject', 0o755);
  } catch (_) {}
  let left = todo.length;
  for (const p of todo) {
    const log = '/tmp/lginput-hook-' + p.name + '.log';
    try {
      fs.writeFileSync(log, '');
    } catch (_) {}
    exec.execFile(HOOK + '/ezinject', ['-l', log, p.pid, HOOK + '/libinputhookpp.so'], { timeout: 20000 }, e => {
      if (e) console.error('inputhook: inject ' + p.name + ':', e.message);
      if (--left === 0) busy = false;
    });
  }
}
const HOOKLOG = P.HOOK_LOG;
// What the hook reports about itself: did it find LG's input function and install?
function hookInfo() {
  let t = '';
  try {
    t = fs.readFileSync(HOOKLOG, 'utf8');
  } catch (_) {}
  return {
    attached: /InputHook initialized/.test(t) && /lib_main returned: 0/.test(t),
    sawKeys: /lginput_uinput_send_button called/.test(t),
    errors: t
      .split('\n')
      .filter(l => /\[(ERRO|FAIL|WARN)/.test(l))
      .slice(0, 5),
  };
}
const status = key => ({
  hooked:
    procs()
      .filter(p => ['lginput2', 'micomservice'].includes(p.name))
      .every(p => hooked(p.pid)) && procs().length > 0,
  bound: (() => {
    try {
      const b = JSON.parse(fs.readFileSync(BINDS, 'utf8'));
      const k = String(key || DEFAULT_KEY);
      return !!(b[k] && b[k].command === COMMAND);
    } catch (_) {
      return false;
    }
  })(),
  hook: hookInfo(),
});

// ---- learning a key: the code of the next button press, read from the hook's log ----
const IGNORE = {
  input: [28, 103, 105, 106, 108, 272, 273, 274, 352, 412],
  home: [28, 103, 105, 106, 108, 272, 273, 274, 352],
  voice: [28, 103, 105, 106, 108, 272, 273, 274, 352, 412],
  guide: [28, 103, 105, 106, 108, 272, 273, 274, 352, 412],
  remap: RESERVED,
}; // arrows, OK, pointer, Back (and for a remapped button also mute, volume and power)
let learn = null;
const markSaved = () => {
  if (learn && learn.result) learn.result.saved = true;
};
function startLearn(name) {
  learn = { name, size: logSize(), at: Date.now(), result: null };
}
// what the hook wrote after a point of its log (at most 64 KB)
function logSince(size) {
  try {
    const fd = fs.openSync(HOOKLOG, 'r'),
      st = fs.fstatSync(fd),
      n = Math.max(0, st.size - size);
    const b = Buffer.alloc(Math.min(n, 65536));
    fs.readSync(fd, b, 0, b.length, size);
    fs.closeSync(fd);
    return b.toString('utf8');
  } catch (_) {
    return '';
  }
}
const logSize = () => {
  try {
    return fs.statSync(HOOKLOG).size;
  } catch (_) {
    return 0;
  }
};
// the buttons pressed after a point of the log, as uinput codes (the screen-off watch in quick.js waits for one)
function pressesSince(size) {
  const re = /keyid=\d+, state=1 uinput_code=(\d+)/g,
    t = logSince(size),
    out = [];
  let m;
  while ((m = re.exec(t))) out.push(+m[1]);
  return out;
}
// every button event after a point of the log: [code, 1 down | 0 up | other]
function events(size) {
  const re = /keyid=\d+, state=(\d+) uinput_code=(\d+)/g,
    t = logSince(size),
    out = [];
  let m;
  while ((m = re.exec(t))) out.push([+m[2], +m[1]]);
  return out;
}
function learnState() {
  if (!learn) return { state: 'idle' };
  if (learn.result) return Object.assign({ state: 'got', name: learn.name }, learn.result);
  if (!hookInfo().attached) return { state: 'unsupported', name: learn.name };
  const t = logSince(learn.size);
  const re = /keyid=(\d+), state=1 uinput_code=(\d+)/g;
  let m;
  if (Date.now() - learn.at > 1200) {
    // ignore the OK press that started the step
    while ((m = re.exec(t))) {
      if ((IGNORE[learn.name] || []).indexOf(+m[2]) < 0) {
        learn.result = { code: m[2], keyid: m[1] };
        return Object.assign({ state: 'got', name: learn.name }, learn.result);
      }
    }
  }
  return {
    state: Date.now() - learn.at > 45000 ? 'timeout' : 'waiting',
    name: learn.name,
    seconds: Math.round((Date.now() - learn.at) / 1000),
  };
}
module.exports = {
  setVoiceKey,
  setGuideKey,
  setRemap,
  setMore,
  foreign,
  ensure,
  status,
  markSaved,
  startLearn,
  learnState,
  logSize,
  pressesSince,
  events,
  hookInfo,
  procs,
  binds,
  cleanRemap,
  RESERVED,
  APP_COMMAND,
  PRESS_COMMAND,
};
