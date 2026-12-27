// Which page is ours? Our pages are local files, so the browser sends the origin "null" for them. It does the same for a sandboxed frame in
// any web page. So the service puts a random key beside each installed page of ours: a small key.js, and one line at the top of the page
// that loads it. key.js adds the key to what the page asks the service. Without that line the page is the one of its package, byte for byte.
// The key goes in the Accept header: the browser asks no permission for that one first (a second request), it is in no address that
// somebody logs, and a service from before it does not look at it.
// A page without the key is refused only when it cannot be one of ours (strict). Whatever is unknown or fails leaves the service open to
// it, as it was before there was a key. The file page-key-off in the service's folder switches the check off (docs/security.md).
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto');
const P = require('./paths'),
  home = require('./home'),
  guard = require('./guard'),
  retain = require('./retain'),
  netcompat = require('./netcompat');

const LINE = '<script src="key.js"></script>',
  STATE = P.D + '/page-key.json', // {key, files, boot: the start of the TV since which these files are right, proved: [page]}
  OFF = P.D + '/page-key-off',
  SHOWN = /application\/x-calmtv\.([a-z]+)\.([0-9a-f]{32})(?![0-9a-f])/,
  EVERY_MS = 60000;

// for Chromium 68. Addresses that are not the service's, and anything it does not understand, go on unchanged
const script = (id, key, port) => `/* Written by the service of Calm TV (helper/pagekey.js) */
(function () {
  if (window.calmtvKey) return;
  window.calmtvKey = 1;
  var key = 'application/x-calmtv.${id}.${key}';
  function ours(u) {
    try {
      return /^http:\\/\\/(127\\.0\\.0\\.1|localhost):${port}$/.test(new URL(String(u), document.baseURI).origin);
    } catch (e) {
      return false;
    }
  }
  var open = XMLHttpRequest.prototype.open,
    fetch = window.fetch;
  XMLHttpRequest.prototype.open = function (method, url) {
    var r = open.apply(this, arguments);
    try {
      if (ours(url)) this.setRequestHeader('Accept', '*/*, ' + key);
    } catch (e) {}
    return r;
  };
  window.fetch = function (what, how) {
    try {
      var asked = what instanceof Request;
      if (ours(asked ? what.url : what)) {
        var h = new Headers((how && how.headers) || (asked ? what.headers : {}));
        h.append('Accept', '*/*, ' + key);
        how = Object.assign({}, how, { headers: h });
      }
    } catch (e) {}
    return fetch.call(window, what, how);
  };
})();
`;

const read = f => fs.readFileSync(f, 'latin1'); // every byte stays what it is
// changes with the file, '' when there is none
function seen(f) {
  try {
    const s = fs.statSync(f);
    return [s.ino, s.size, s.mtimeMs, s.mode].join(' ');
  } catch (_) {
    return '';
  }
}
// beside it and renamed, readable for the same users as `like`
function put(file, text, like) {
  const tmp = file + '.calmtv';
  retain.remove(tmp);
  fs.writeFileSync(tmp, text, { encoding: 'latin1', mode: like.mode & 0o777, flag: 'wx' });
  const now = fs.statSync(tmp);
  if (now.uid !== like.uid || now.gid !== like.gid) fs.chownSync(tmp, like.uid, like.gid);
  fs.chmodSync(tmp, like.mode & 0o777);
  retain.sync(tmp);
  fs.renameSync(tmp, file);
}

/** @param {{port: number, steady?: () => number}} o */
function create(o) {
  const boot = guard.started(),
    now = o.steady || netcompat.steady;
  let state = { key: '', files: '', boot: '', proved: [] },
    kept = false, // the key is in its file
    tried = '',
    looked = -Infinity;
  try {
    const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
    kept = /^[0-9a-f]{32}$/.test(s.key) && Array.isArray(s.proved);
    if (kept) state = { key: s.key, files: String(s.files), boot: String(s.boot), proved: s.proved };
  } catch (_) {}
  if (!kept) state.key = crypto.randomBytes(16).toString('hex');
  function save() {
    try {
      fs.writeFileSync(STATE + '.tmp', JSON.stringify(state), { mode: 0o600 });
      fs.renameSync(STATE + '.tmp', STATE);
      kept = true;
    } catch (_) {}
  }

  // The pages there are. `from`: the launcher that is mounted over LG's Home is a copy of app/ (stage-home.sh). It counts only while it is
  // the chosen Home
  function pages() {
    const app = (id, name) => ({ id, dir: path.join(P.APPS, name), from: '' });
    const all = home.BUNDLED.map(name => app(name.split('.').pop(), name)).concat(
      { id: 'live', dir: path.dirname(P.LIVE_INFO), from: '' },
      { id: 'calm', dir: path.dirname(P.CALM_INFO), from: '' }
    );
    if (!home.choice() && !fs.existsSync(P.DISABLE)) all.push({ id: 'home', dir: P.D + '/home-overlay', from: P.APP + '/index.html' });
    return all.filter(p => seen(p.dir + '/index.html'));
  }
  const files = list =>
    list.map(p => [p.id, seen(p.dir + '/index.html'), seen(p.dir + '/key.js'), p.from && seen(p.from)].join(' ')).join('\n');

  /** Puts the line and the key into a page, where they are not. @returns {boolean} whether both are there now */
  function mend(p) {
    const page = p.dir + '/index.html',
      was = seen(page),
      like = fs.statSync(page),
      text = read(p.from || page),
      want = text.indexOf(LINE) >= 0 ? text : text.replace('<head>', '<head>' + LINE),
      key = script(p.id, state.key, o.port);
    // another kind of page, or one that is being written just now
    if (want.indexOf('<head>' + LINE) < 0 || !/<\/html>\s*$/.test(text)) return false;
    if (!seen(p.dir + '/key.js') || read(p.dir + '/key.js') !== key) put(p.dir + '/key.js', key, like);
    if (read(page) !== want) {
      if (seen(page) !== was) return false;
      put(page, want, like);
    }
    return !p.from || read(p.from) === text; // the launcher can have been replaced meanwhile
  }
  // after a start, and when a page asks without the key: an app that was updated has its page without the line
  function look() {
    const list = pages(),
      there = files(list);
    if (!list.length || there === state.files || there === tried) return;
    if (!kept) save();
    if (!kept) return; // the next start would have another key
    const right = list.filter(p => {
      try {
        return mend(p);
      } catch (_) {
        return false;
      }
    });
    tried = files(list);
    console.log('pages: the key is in ' + right.length + ' of ' + list.length);
    if (right.length < list.length) return;
    // a page that is open now can have been loaded before: they count from the next start of the TV
    Object.assign(state, { files: tried, boot });
    save();
  }

  // Can only a stranger ask without the key? The pages have had it since before this start of the TV, so also the ones that are open, and
  // it has arrived from the two that nobody may be shut out of: Home and the manager.
  function strict() {
    if (!boot || !state.boot || state.boot === boot || fs.existsSync(OFF)) return false;
    const list = pages(),
      main = ['manager', 'home', home.choice() === home.CALM ? 'calm' : ''];
    return (
      state.proved.length > 0 && files(list) === state.files && list.every(p => main.indexOf(p.id) < 0 || state.proved.indexOf(p.id) >= 0)
    );
  }

  return {
    start: look,
    /** Whether a request has the key. */
    shown(req) {
      const m = SHOWN.exec(req.headers.accept || '');
      if (!m) return false;
      delete req.headers.accept; // nobody else needs to see it
      if (!crypto.timingSafeEqual(Buffer.from(m[2]), Buffer.from(state.key))) return false;
      if (state.proved.indexOf(m[1]) < 0) {
        state.proved.push(m[1]);
        save();
      }
      return true;
    },
    /** Whether a local page without the key may ask all the same. */
    lenient() {
      try {
        if (strict()) return false;
        if (now() - looked >= EVERY_MS) {
          looked = now();
          look();
        }
      } catch (e) {
        console.error('pages: ' + e.message);
      }
      return true;
    },
  };
}

module.exports = { create, script, LINE };
