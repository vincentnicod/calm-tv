// Live TV's service: the login or playlist of the viewer, its channels and guide, and what the viewer did, for the Live TV app (/api/live/…).
// livelist.js reads playlists, liveguide.js guides, xtream.js a provider's API, livepair.js is the page for a phone. Large files are read
// piece by piece in short turns: the same service answers the remote's keys.
const http = require('http'),
  https = require('https'),
  crypto = require('crypto'),
  fs = require('fs');
const nc = require('./netcompat'),
  { URL } = nc;
const P = require('./paths'),
  fetch = require('./fetch'),
  store = require('./store'),
  { sync } = require('./retain'),
  xtream = require('./xtream'),
  phone = require('./livepage'),
  livelist = require('./livelist'),
  liveguide = require('./liveguide'),
  livepair = require('./livepair');
const DIR = P.LIVE;
const SETTINGS = DIR + '/settings.json', // the login or address, and the categories chosen for it: one file, so they never disagree
  PLAYLIST = DIR + '/playlist.json',
  GUIDE = DIR + '/guide.dat',
  STATE = DIR + '/state.json',
  ACCOUNT = DIR + '/account.json',
  FOUND = DIR + '/found.m3u', // the playlist a phone just looked at, without its films, until the categories are chosen
  OLD_GUIDE = DIR + '/epg.json'; // before guide.dat
const PAIR_PORT = +(process.env.CALMTV_PAIR_PORT || 8766), // the tests run side by side, each with its own
  REFRESH_MS = 12 * 3600 * 1000, // channels and guide are read again when they are this old
  TICK_MS = 10 * 60 * 1000, // how often that is looked at
  RETRY_MS = [1000, 5000, 30000, 5 * 60000], // a disk that refused at the start
  LIMIT_MS = 20 * 60 * 1000; // no playlist and no guide may take longer
const MAX_LIST = 400 << 20,
  MAX_GUIDE = 1024 << 20,
  MAX_FOUND = 48 << 20;
try {
  nc.mkdirp(DIR);
} catch (_) {}

const remove = f => {
  try {
    fs.unlinkSync(f);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
};
// what is of use but not needed: a disk that is full or refuses is no reason to stop
const attempt = fn => {
  try {
    return fn();
  } catch (_) {
    return undefined;
  }
};
const { isObject } = store;
const hash = t => crypto.createHash('sha256').update(t).digest('hex').slice(0, 16);
// The mark of the source that a playlist and a guide came from, kept in their files. A file with another mark, or with none, may be of another
// provider: it is loaded again. It holds no password and shows no address
const ownerOf = s =>
  hash((s.playlistUrl || '') + '\n' + (s.epgUrl || '') + (s.server ? '\n' + s.server + '\n' + s.user : '') + (s.at ? '\n' + s.at : ''));
// whose channels the favourites are: x<number> is another channel with another provider. '' for every playlist (see keyOf in livelist.js)
const viewerOf = s => (s.server ? hash(s.server + '\n' + s.user) : '');
// This in the place of the address says that the playlist was removed: from then on nothing of it counts any more, whatever else is still
// on the disk. It goes last (tidy)
const REMOVED = JSON.stringify({ removed: true });
// What the pages, the widget and the question why a stream does not play take from the files. What older versions did not write may be missing
const maybe = (type, o, keys) => keys.every(k => o[k] === undefined || typeof o[k] === type);
const texts = list => Array.isArray(list) && list.every(t => typeof t === 'string');
const isStream = a => isObject(a) && typeof a.url === 'string' && maybe('string', a, ['q']);
const isChannel = c =>
  isStream(c) &&
  typeof c.name === 'string' &&
  maybe('string', c, ['id', 'group', 'logo', 'key', 'cc', 'lang']) &&
  maybe('number', c, ['num', 'fl']) &&
  (c.cats === undefined || texts(c.cats)) &&
  (c.alt === undefined || (Array.isArray(c.alt) && c.alt.every(isStream)));
const isPlaylist = p =>
  p.v === 2 && typeof p.fetchedAt === 'number' && texts(p.groups) && Array.isArray(p.channels) && p.channels.every(isChannel);
const isSettings = s => isObject(s) && ['playlistUrl', 'epgUrl', 'server', 'user', 'pass'].every(k => !s[k] || typeof s[k] === 'string');
const isBouquet = b =>
  isObject(b) &&
  Array.isArray(b.cats) &&
  b.cats.every(c => isObject(c) && typeof c.id === 'string' && typeof c.name === 'string') &&
  (b.on === null || texts(b.on));

let status = { state: 'idle', error: '' };
/** @type {any} */
let settings = {}, // {server, user, pass} or {playlistUrl}; epgUrl, at (when it was chosen), bouquet
  /** @type {any} */
  account = null, // {until, max, active, offset}: what the provider says about the subscription
  /** @type {any} */
  bouquet = null, // {cats: [{id, name, n}], on: [ids] or null}
  /** @type {any} */
  playlist = null,
  /** @type {any} */
  guide = null,
  byKey = new Map(), // the channels by their key
  removed = false, // a reset that still has files to delete
  /** @type {Set<string> | null} */
  earlier = null,
  resets = 0; // how many this service has seen: a request from before one belongs to nobody
const configured = () => !!(settings.playlistUrl || settings.server);
function setPlaylist(p) {
  playlist = p;
  byKey = new Map(p ? p.channels.map(c => [c.key, c]) : []);
}
function setGuide(g) {
  if (guide) guide.close();
  guide = g;
}
// The files that the disk did not let us read yet. Such a file is not a missing one: it stays, it is read again (retry), and until then
// nothing is shown that would need it. One that is missing, damaged or of another provider is loaded again, and deleted (tidy)
const unread = { [SETTINGS]: true, [PLAYLIST]: true, [GUIDE]: true };
const pending = () => Object.keys(unread).length > 0 || !stateRead;
const UNREAD = 'the TV cannot read the saved playlist at the moment, it tries again',
  UNREAD_SET = 'the TV cannot read the saved playlist at the moment, try again, or remove the playlist first';
function readFile(f, get) {
  try {
    const v = get() || null;
    delete unread[f];
    return v;
  } catch (e) {
    if (unread[f] !== e.code) console.error('live: ' + f.slice(DIR.length + 1) + ' cannot be read: ' + e.code);
    unread[f] = e.code;
    return null;
  }
}
function readFiles() {
  if (unread[SETTINGS]) {
    const o = readFile(SETTINGS, () => store.read(SETTINGS, isSettings));
    if (unread[SETTINGS]) return;
    settings = o && (o.playlistUrl || o.server) ? o : {};
    bouquet = isBouquet(settings.bouquet) ? settings.bouquet : null;
    if (settings.server) account = attempt(() => store.read(ACCOUNT, isObject)) || null; // the next login asks for it again
    if (o && o.removed) forget();
    else if (!o && fs.existsSync(SETTINGS)) console.error('live: settings.json is damaged, the playlist has to be set up again');
  }
  if (!configured()) for (const f of [PLAYLIST, GUIDE]) delete unread[f];
  const mine = o => o.of === ownerOf(settings);
  if (unread[PLAYLIST]) setPlaylist(readFile(PLAYLIST, () => store.read(PLAYLIST, o => isObject(o) && mine(o) && isPlaylist(o))));
  if (unread[GUIDE])
    setGuide(
      readFile(GUIDE, () => {
        const g = liveguide.open(GUIDE, true);
        if (!g || mine(g)) return g;
        g.close();
        return null;
      })
    );
}

// What the viewer did, kept here so it survives launcher updates: favourites, the last channels watched and the channels that failed
// (by channel key, see livelist.js). Capped, and written at most once a second.
const FAIL_MS = 7 * 24 * 3600 * 1000;
const NOTHING = () => ({ fav: [], recent: [], failed: {}, hidden: [] });
let state = NOTHING(),
  stateOf = '', // viewerOf the source it belongs to
  stateRead = false, // until then it is not written: the favourites in the file are the viewer's
  stateBad = '';
const meanwhile = [];
function loadState() {
  // what was watched is not given out, and not written, before it is known that the playlist was not removed
  if (stateRead || unread[SETTINGS]) return;
  let o;
  try {
    o = store.read(STATE, isObject, true) || {};
  } catch (e) {
    if (stateBad !== e.code) console.error('live: the favourites cannot be read: ' + (e.code || e.message));
    stateBad = e.code;
    return;
  }
  stateOf = typeof o.of === 'string' ? o.of : '';
  if (configured() && stateOf !== viewerOf(settings)) {
    // the service ended between the change of the provider and this file
    o = {};
    stateOf = viewerOf(settings);
  }
  const list = v => (Array.isArray(v) ? v : []);
  state = { fav: list(o.fav), recent: list(o.recent), failed: isObject(o.failed) ? o.failed : {}, hidden: list(o.hidden) };
  stateRead = true;
  pruneState();
  // what the viewer did meanwhile, on top of it: a favourite that was removed does not come back
  meanwhile.splice(0).forEach(changeState);
}
/** @type {any} */
let stateT = 0;
const saveState = () => {
  if (stateT) return;
  stateT = setTimeout(() => {
    stateT = 0;
    loadState();
    if (stateRead) attempt(() => store.write(STATE, JSON.stringify(stateOf ? Object.assign({ of: stateOf }, state) : state)));
  }, 1000);
};
// a playlist's channel (keyOf), or a provider's (x and its number there)
const validKey = k => typeof k === 'string' && /^(?:[0-9a-f]{10}|x\d{1,12})(-\d+)?$/.test(k);
function pruneState() {
  const now = Date.now();
  for (const k of Object.keys(state.failed)) if (!validKey(k) || !(now - state.failed[k] < FAIL_MS)) delete state.failed[k];
  state.fav = state.fav.filter(validKey).slice(0, 500);
  state.recent = state.recent.filter(validKey).slice(0, 30);
  state.hidden = state.hidden.filter(validKey).slice(0, 2000);
}
/** The playlist was removed: what the viewer did goes with it, also what waits to be written. */
function forget() {
  clearTimeout(stateT);
  stateT = 0;
  state = NOTHING();
  stateOf = '';
  stateRead = true;
  meanwhile.length = 0;
  removed = true;
  resets++;
  earlier = null;
}
// Deletes what nobody may use any more: it has an access key in it. Says what could not be deleted; that is tried again
function tidy() {
  if (unread[SETTINGS]) return null;
  let bad = null;
  const drop = f => {
    try {
      remove(f);
    } catch (e) {
      bad = bad || e;
    }
  };
  for (const f of [SETTINGS, STATE, ACCOUNT]) drop(f + '.tmp'); // from a write that was cut off
  drop(OLD_GUIDE);
  if (!playlist && !unread[PLAYLIST]) drop(PLAYLIST);
  if (!guide && !unread[GUIDE]) drop(GUIDE);
  if (!settings.server) drop(ACCOUNT);
  if (!(lastFound && lastFound.ok())) drop(FOUND);
  if (removed) {
    drop(STATE);
    try {
      if (!bad) sync(DIR); // none of them comes back after a power cut
    } catch (e) {
      bad = e;
    }
    if (!bad) {
      removed = false;
      status.error = '';
      attempt(() => remove(SETTINGS)); // it says only that there is no playlist
    }
  }
  if (bad) console.error('live: an old file could not be deleted: ' + (bad.code || bad.message));
  return bad;
}
/** @type {any} */
let lastFound = null; // the playlist a phone just looked at whose file is there (keepFound)
// what a service that was stopped while it was reading left behind
attempt(() => {
  for (const f of fs.readdirSync(DIR)) if (/\.(?:tmp|new)$/.test(f)) attempt(() => remove(DIR + '/' + f));
  remove(OLD_GUIDE);
});
// again when somebody asks, at most once a second, and a few times without that (start)
let tried = 0;
function retry(now) {
  if (!pending() || (!now && process.uptime() - tried < 1)) return;
  tried = process.uptime();
  readFiles();
  loadState();
  tidy();
}
function later(i) {
  if (i >= RETRY_MS.length) return;
  setTimeout(() => {
    retry(true);
    if (tidy() || pending()) later(i + 1);
    if (i > 1) refresh(false); // the one of the start (start) had nothing to go by
  }, RETRY_MS[i]).unref();
}
// Is it about a playlist that was removed? A page that is still open knows nothing of that. Without a reset every choice counts, also one for
// a channel that the next provider may have again
function gone(b, before) {
  if (unread[SETTINGS]) return false;
  if (before !== resets) return true;
  // with no playlist there can still be what was watched (a damaged address), and it can be cleared
  if (!configured()) return !(isObject(b) && b.op === 'clear' && state.recent.concat(Object.keys(state.failed)).length);
  if (!resets || !b || !validKey(b.key)) return false;
  return !byKey.has(b.key) && !(earlier && earlier.has(b.key));
}
function changeState(b) {
  if (!b || typeof b !== 'object') return false;
  loadState();
  if (!stateRead && meanwhile.push(b) > 1000) meanwhile.shift();
  if (b.op === 'clear') {
    state.recent = [];
    state.failed = {};
    saveState();
    return true;
  }
  if (!validKey(b.key)) return false;
  if (b.op === 'fav') {
    state.fav = state.fav.filter(k => k !== b.key);
    if (b.on) state.fav.unshift(b.key);
  } else if (b.op === 'recent') {
    state.recent = [b.key].concat(state.recent.filter(k => k !== b.key)).slice(0, 30);
  } else if (b.op === 'failed') {
    if (b.on) state.failed[b.key] = Date.now();
    else delete state.failed[b.key];
  } else if (b.op === 'move') {
    // a favourite to another place in their order
    if (state.fav.indexOf(b.key) < 0 || !(b.to >= 0)) return false;
    state.fav = state.fav.filter(k => k !== b.key);
    state.fav.splice(Math.min(Math.floor(b.to), state.fav.length), 0, b.key);
  } else if (b.op === 'hide') {
    state.hidden = state.hidden.filter(k => k !== b.key);
    if (b.on) state.hidden.push(b.key);
  } else return false;
  pruneState();
  saveState();
  return true;
}
readFiles();
loadState();

const HEADERS = { 'user-agent': 'calmtv-live', 'accept-encoding': 'gzip' };
const LIMITS = { headers: HEADERS, idleMs: 20000, totalMs: LIMIT_MS, statusText: s => 'server answered ' + s };
// a playlist from its address, into a list. tee(piece): the same without its films. Resolves with the guide's address in it
async function readM3U(url, list, opts, tee) {
  const r = livelist.m3u(list, tee);
  await fetch.pieces(url, Object.assign({ maxBytes: MAX_LIST, unzip: 'sniff' }, LIMITS, opts), r.write);
  return r.end();
}

// ---- why a stream does not play: ask the stream address the way the player does and sort the answer ----
// Only addresses of channels in the stored playlist are ever asked, never one given by the page.
const PROBE_MS = 20000; // the whole answer
const probeCache = new Map();
function probe(url) {
  return new Promise(resolve => {
    try {
      new URL(url);
    } catch (_) {
      return resolve({ reason: 'unknown' });
    }
    const t0 = Date.now();
    let done = false,
      asked = null;
    // the whole answer: a server may send a letter now and then for ever
    const most = setTimeout(() => {
      fin({ reason: 'slow' });
      if (asked) asked.destroy();
    }, PROBE_MS);
    const fin = o => {
      if (!done) {
        done = true;
        clearTimeout(most);
        o.ms = Date.now() - t0;
        resolve(o);
      }
    };
    // each address with the protocol it has itself: a server may send on from http to https, to rtmp or to something that is no address
    const go = (to, from, depth) => {
      const target = new URL(to, from);
      const req = (asked = nc.get(
        target.protocol === 'https:' ? https : http,
        target,
        { headers: { 'user-agent': 'calmtv-live', range: 'bytes=0-8191', accept: '*/*' }, timeout: 8000, rejectUnauthorized: false },
        res => {
          const st = res.statusCode;
          if (st >= 300 && st < 400 && res.headers.location && depth < 5) {
            res.destroy(); // it may never end
            return tryGo(res.headers.location, target, depth + 1);
          }
          const type = String(res.headers['content-type'] || '')
            .toLowerCase()
            .split(';')[0]
            .trim();
          const first = Date.now() - t0;
          if (st >= 400 || st < 200) {
            res.destroy();
            return fin({ reason: st === 404 || st === 410 ? 'gone' : st >= 500 ? 'server' : 'refused', status: st, type });
          }
          const b = [];
          let n = 0;
          res.on('data', c => {
            b.push(c);
            n += c.length;
            if (n > 8192) {
              res.destroy();
            }
          });
          const end = () => {
            const head = Buffer.concat(b).toString('utf8', 0, 8192);
            if (/^\s*#EXTM3U/.test(head)) {
              if (
                /#EXT-X-(?:SESSION-)?KEY:[^\n]*(?:METHOD=SAMPLE-AES|KEYFORMAT="(?:com\.apple\.streamingkeydelivery|urn:uuid:[^"]*)")/i.test(
                  head
                )
              )
                return fin({ reason: 'drm', status: st, type });
              return fin({ reason: first > 5000 ? 'slow' : 'ok', status: st, type, hls: true });
            }
            if (/^(?:text\/|application\/(?:json|xml|xhtml))/.test(type) || /^\s*<(?:!doctype|html)/i.test(head))
              return fin({ reason: 'notvideo', status: st, type });
            fin({ reason: first > 5000 ? 'slow' : 'ok', status: st, type });
          };
          res.on('end', end);
          res.on('close', end);
          res.on('error', () => fin({ reason: 'unreachable' }));
        }
      ));
      req.on('timeout', () => {
        req.destroy();
        fin({ reason: 'slow' });
      });
      req.on('error', () => fin({ reason: 'unreachable' }));
    };
    const tryGo = (to, from, depth) => {
      try {
        go(to, from, depth);
      } catch (_) {
        fin({ reason: 'unreachable' });
      }
    };
    tryGo(url, undefined, 0);
  });
}
async function probeCached(url) {
  const c = probeCache.get(url);
  if (c && Date.now() - c.at < 60000) return c.r;
  const r = await probe(url);
  probeCache.delete(url);
  probeCache.set(url, { at: Date.now(), r });
  if (probeCache.size > 50) probeCache.delete(probeCache.keys().next().value);
  return r;
}

// An Xtream playlist (…/get.php?username=…&password=…) has its guide at xmltv.php on the same server.
function derivedEpgUrl(playlistUrl) {
  try {
    const u = new URL(playlistUrl);
    const us = u.searchParams.get('username'),
      pw = u.searchParams.get('password');
    if (/\/get\.php$/i.test(u.pathname) && us && pw)
      return (
        u.protocol +
        '//' +
        u.host +
        u.pathname.replace(/get\.php$/i, 'xmltv.php') +
        '?username=' +
        encodeURIComponent(us) +
        '&password=' +
        encodeURIComponent(pw)
      );
  } catch (_) {}
  return '';
}

// ---- reading the channels and the guide ----
const guideOf = (o, p) => o.epgUrl || (o.server ? xtream.guideUrl(o) : (p && p.epgUrl) || derivedEpgUrl(o.playlistUrl));
const isOld = at => !(Math.abs(Date.now() - at) < REFRESH_MS); // also when the clock was wrong as it was read
const seconds = () => Math.floor(Date.now() / 1000);
const listDue = () => !playlist || isOld(playlist.fetchedAt);
const guideDue = () => !!guideOf(settings, playlist) && (!guide || isOld(guide.fetchedAt) || guide.over(seconds()));

/** @type {any} */
let job = null; // the reading that runs: {hold}
// After a failure it is tried again soon, then less and less often: 1, 3, 10, 20, 40 minutes, up to 6 hours.
const PAUSES = [1, 3, 10, 20, 40, 80, 160, 360];
let fails = 0,
  notBefore = 0, // on the clock of up(), which never jumps
  /** @type {any} */
  retryT = 0;
const up = () => process.uptime() * 1000;
function pause(failed) {
  clearTimeout(retryT);
  fails = failed ? fails + 1 : 0;
  notBefore = 0;
  if (!failed) return;
  const ms = PAUSES[Math.min(fails, PAUSES.length) - 1] * 60000;
  notBefore = up() + ms - 1000;
  retryT = setTimeout(tick, ms);
  retryT.unref();
}
let clock = Date.now() - up();
function tick() {
  // the TV's clock was set (it starts wrong without a network): what failed because of it can work now
  const c = Date.now() - up();
  if (Math.abs(c - clock) > 5 * 60000) pause(false);
  clock = c;
  if (up() >= notBefore) refresh(false);
}
// Another source, other categories or a reset moves `changes`: the page asks for the channels again, and the widget keeps providers apart
const LIFE = crypto.randomBytes(4).toString('hex') + '-';
let changes = 0;
let askedAt = -Infinity; // when the TV last had no channels and made us look

// Reads what is due, or everything (force). One at a time; a new login or other categories end the one that runs (stop()).
async function refresh(force) {
  retry();
  if (job || !configured() || !(force || listDue() || guideDue())) return;
  const me = (job = { hold: fetch.hold() }),
    source = settings;
  // after every wait: is this still wanted?
  const check = () => {
    if (job !== me) throw Object.assign(new Error('stopped'), { code: 'stopped' });
  };
  let failed = false;
  status = { state: 'loading playlist', error: '' };
  try {
    if (force || listDue()) {
      const p = await readChannels(source, me.hold, check);
      check();
      if (!p.channels.length) throw new Error('no channels found in that playlist');
      failed = !!p.missed;
      delete p.missed;
      setPlaylist(Object.assign(p, { of: ownerOf(source) }));
      delete unread[PLAYLIST];
      earlier = null;
      fails = 0; // what fails from here on is the guide alone
      // the channels are there: the TV can show them while they are written and the guide is read
      if (guideOf(source, p)) status = { state: 'loading guide', error: '' };
      await savePlaylist(p, check);
      check();
    }
    if (guideOf(source, playlist) && (force || guideDue())) {
      status = { state: 'loading guide', error: '' };
      try {
        const g = await readGuide(guideOf(source, playlist), playlist.channels, ownerOf(source), me.hold, check);
        // one that has nothing for now is asked for again, but not at once
        if (!g.count || g.over(seconds())) failed = true;
      } catch (e) {
        check();
        failed = true;
        status = { state: 'idle', error: 'guide: ' + e.message };
      }
    }
    status = { state: 'idle', error: status.error };
  } catch (e) {
    if (job !== me) return; // another one has taken over, with its own status
    failed = true;
    status = { state: 'idle', error: e.message };
  }
  job = null;
  pause(failed);
}
function stop() {
  if (job) job.hold.stop();
  job = null;
}
// The channels of the source, only those of the bouquet. A provider is asked category by category: its whole catalogue is never read.
async function readChannels(o, hold, check) {
  const on = bouquet && bouquet.on;
  if (o.server) {
    const info = await xtream.login(o, hold);
    check();
    saveAccount(info);
    const list = livelist.lister(true, null),
      cats = ((bouquet && bouquet.cats) || []).filter(c => (on || []).indexOf(c.id) >= 0);
    if (!cats.length) throw new Error('no categories chosen');
    // a category that cannot be read keeps the earlier channels; when there are none, the others are better than nothing
    const missed = await xtream.channels(o, cats, list.add, { hold, partial: !playlist });
    return Object.assign(list.done(''), { missed });
  }
  const list = livelist.lister(false, on || null);
  let epgUrl;
  if (found && found.at === o.at) {
    // what the phone looked at a moment ago is not asked for twice
    const f = found;
    found = null;
    try {
      const r = livelist.m3u(list);
      await fetch.chew(fs.createReadStream(FOUND), {}, piece => {
        check();
        r.write(piece);
      });
      epgUrl = r.end();
    } finally {
      f.drop();
    }
  } else epgUrl = await readM3U(o.playlistUrl, list, { hold });
  check();
  const p = list.done(epgUrl);
  if (p.channels.length) {
    // how many channels each has now; the choice stays
    bouquet = { cats: list.counts(), on: on || null };
    settings = Object.assign({}, settings, { bouquet });
    attempt(() => store.write(SETTINGS, JSON.stringify(settings)));
  }
  return p;
}
async function readGuide(url, channels, of, hold, check) {
  const r = liveguide.read(channels, GUIDE + '.new', seconds(), of);
  let g;
  try {
    await fetch.pieces(url, Object.assign({ maxBytes: MAX_GUIDE, unzip: 'sniff', hold }, LIMITS), r.write);
    g = await r.end();
  } catch (e) {
    r.drop();
    throw e;
  }
  try {
    check();
    // a guide that was cut on the way or holds nothing for these channels is no reason to forget a good one
    const good = guide && guide.count && !guide.over(seconds());
    if (!g.whole && (good || !g.count)) throw new Error('the guide is not complete');
    if (!g.count && good) throw new Error('the guide is empty');
    fs.renameSync(GUIDE + '.new', GUIDE);
  } catch (e) {
    g.close();
    attempt(() => remove(GUIDE + '.new'));
    throw e;
  }
  delete unread[GUIDE];
  setGuide(g);
  return g;
}
// a long list as JSON, given to put() a few hundred at a time
async function inParts(list, one, put) {
  for (let i = 0; i < list.length; i += 300) {
    if (i) await fetch.turn();
    await put(
      (i ? ',' : '') +
        list
          .slice(i, i + 300)
          .map(one)
          .join(',')
    );
  }
}
async function savePlaylist(p, check) {
  const tmp = PLAYLIST + '.' + p.fetchedAt + '.tmp',
    fd = fs.openSync(tmp, 'w', 0o600);
  const put = t =>
    new Promise((res, rej) => fs.write(fd, t, (e, n) => (e || n !== Buffer.byteLength(t) ? rej(e || new Error('disk')) : res(null))));
  try {
    const head = Object.assign({}, p);
    delete head.channels;
    await put(JSON.stringify(head).slice(0, -1) + ',"channels":[');
    await inParts(p.channels, c => JSON.stringify(c), put);
    await put(']}');
    check();
    fs.renameSync(tmp, PLAYLIST);
  } catch (e) {
    attempt(() => remove(tmp));
    if (e.code === 'stopped') throw e; // else the disk is full: the channels are still in memory
  } finally {
    fs.closeSync(fd);
  }
}
const saveAccount = info => {
  account = info;
  attempt(() => store.write(ACCOUNT, JSON.stringify(info)));
};
// Puts this in the place of the source, or throws and leaves the one before
function save(text) {
  try {
    store.write(SETTINGS, text);
    sync(DIR); // before anything is deleted: a power cut must not bring only the address back
  } catch (e) {
    // it can be there all the same, when only what follows went wrong
    const there = attempt(() => fs.readFileSync(SETTINGS, 'utf8'));
    if (there !== text) throw e;
  }
}
// Another source or another choice of categories, or none ({}). One change of the disk decides: the source is replaced by the other one, or by
// the word that it was removed. Before that, nothing is touched, so a failure or a power cut leaves everything as it was. After it, what is
// kept of the one before belongs to nobody: its channels have its login in their addresses. It is deleted now, or when the disk lets us.
// b: the categories; file: its playlist, when a phone has just looked at it (keepFound)
function use(o, b, file) {
  const some = !!(o.playlistUrl || o.server);
  const say = (error, e) => {
    console.error('live: ' + error + ': ' + (e.code || e.message));
    status.error = error;
    throw e;
  };
  // the file in its place can say that a playlist was removed: that has to be known, and finished, first. Removing it needs no answer
  if (some && unread[SETTINGS]) retry(true);
  if (some && unread[SETTINGS]) throw new Error(UNREAD_SET);
  const next = some ? Object.assign({}, o, { at: Math.max(Date.now(), (settings.at || 0) + 1), bouquet: b || undefined }) : {},
    text = some ? JSON.stringify(next) : REMOVED;
  try {
    // the favourites of a playlist that was removed must not come back with this one
    const left = removed && some && tidy();
    if (left) throw left;
    try {
      save(text);
    } catch (e) {
      if (e.code !== 'ENOSPC') throw e;
      // the guide is the largest, and it can be loaded again. An open file keeps its room on the disk
      setGuide(null);
      remove(GUIDE);
      save(text);
    }
  } catch (e) {
    say('the TV could not ' + (some ? 'save the new address' : 'remove the playlist') + ', try again', e);
  }
  changes++;
  stop();
  const same = viewerOf(next) === viewerOf(settings) || !configured();
  settings = next;
  bouquet = b || null;
  // the channels a page may still show while the others load, for `gone`
  if (some && resets && playlist && same) earlier = new Set(byKey.keys());
  if (some && stateRead && stateOf !== viewerOf(next)) {
    // with another provider, x<number> is another channel: what the viewer did there means nothing here
    state = NOTHING();
    stateOf = viewerOf(next);
    saveState();
  } else if (some && !stateRead && !same) meanwhile.length = 0;
  if (!o.server) account = null;
  setPlaylist(null);
  setGuide(null);
  for (const f of Object.keys(unread)) delete unread[f];
  status = { state: 'idle', error: '' };
  if (file && file === found) found.at = next.at;
  else if (found) found.drop();
  if (!some) forget();
  const left = tidy();
  if (left) later(0);
  pause(false);
  if (left && !some) say('the playlist is removed, but the TV could not delete all of its files yet. It tries again', left);
  refresh(true);
}

// ---- the page for a phone: the login, then the categories ----
/** @type {any} */
let found = null; // the playlist of FOUND: {at, drop()}; at: the settings it was chosen for
// what was typed: a provider's login or its whole link, or the address of a playlist
async function connect(b, hold, lang) {
  const text = x => (typeof x === 'string' ? x.trim() : '');
  const link = text(b.link),
    /** @type {any} */
    split = xtream.split(link),
    guess = !!(split && split.guess);
  let a = split && { server: split.server, user: split.user, pass: split.pass };
  if (!a && text(b.server)) a = { server: xtream.server(text(b.server)), user: text(b.user), pass: text(b.pass) };
  if (!a && !link) throw new Error('Fill in the server, the user name and the password.');
  if (found) found.drop();
  const old = settings,
    // an address of the guide that is not typed again stays, for the same login or playlist
    epgFor = same => (/^https?:\/\//i.test(text(b.epg)) ? text(b.epg) : (same && old.epgUrl) || '');
  const answer = (source, info, cats, sameServer) => {
    const on = new Set((sameServer && bouquet && bouquet.on) || phone.suggest(cats, lang));
    return { source, info, cats, reply: { info, cats: cats.map(c => Object.assign({ on: on.has(c.id) }, c)) } };
  };
  if (a) {
    const same = old.server === a.server && old.user === a.user;
    // the password left empty on a second visit: the saved one
    if (!a.pass && same) a.pass = old.pass;
    if (!a.server || !a.user || !a.pass) throw new Error('Fill in the server, the user name and the password.');
    try {
      const info = await xtream.login(a, hold),
        cats = await xtream.categories(a, hold),
        epgUrl = epgFor(same);
      return answer(Object.assign(a, epgUrl ? { epgUrl } : {}), info, cats, old.server === a.server);
    } catch (e) {
      // a whole link can also be a plain playlist, on a server without the provider's API
      if (!link || (!guess && e.code !== 'other' && e.code !== 'address')) throw e;
    }
  }
  if (!/^https?:\/\//i.test(link)) throw new Error('The address must start with http:// or https://');
  const list = livelist.lister(false, []), // only counted
    keep = keepFound();
  try {
    await readM3U(link, list, { hold, totalMs: 115000 }, keep.tee);
  } catch (e) {
    keep.drop();
    throw new Error(e.code === 'other' ? 'No channels were found at that address.' : xtream.SAY.address);
  }
  const cats = list.counts();
  if (!cats.length) keep.drop();
  if (!cats.length) throw new Error('No channels were found at that address.');
  if (keep.ok()) found = keep;
  const same = old.playlistUrl === link;
  return Object.assign(answer({ playlistUrl: link, epgUrl: epgFor(same) }, null, cats, same), { file: keep });
}
// the playlist without its films, on disk until the categories are chosen: it is then not downloaded a second time
function keepFound() {
  let fd = -1,
    size = 0;
  const drop = () => {
    if (fd >= 0) fs.closeSync(fd);
    fd = -1;
    // a phone that asked again has its own by now, under the same name
    if (lastFound === me) attempt(() => remove(FOUND));
    if (found === me) found = null;
  };
  const me = {
    at: 0,
    drop,
    ok: () => fd >= 0,
    tee: piece => {
      if (fd < 0) return;
      try {
        size += fs.writeSync(fd, piece, 0, piece.length);
        if (size > MAX_FOUND) drop();
      } catch (_) {
        drop();
      }
    },
  };
  lastFound = me;
  try {
    remove(FOUND);
    fd = fs.openSync(FOUND, 'w', 0o600);
  } catch (_) {}
  return me;
}
const sourceOf = s => {
  const o = Object.assign({}, s);
  delete o.at;
  delete o.bouquet;
  return o;
};
const pairing = livepair.create({
  port: PAIR_PORT,
  // a second visit: the choice as it is; the password stays on the TV
  start: () => {
    const o = settings,
      on = new Set(bouquet ? bouquet.on || bouquet.cats.map(c => c.id) : []);
    return {
      source: o.server ? { server: o.server, user: o.user } : o.playlistUrl ? { playlist: true } : null,
      info: account && o.server ? account : null,
      // what cannot be read yet is not shown as nothing: saving says so (use)
      bouquet:
        configured() && bouquet && bouquet.cats.length ? { cats: bouquet.cats.map(c => Object.assign({ on: on.has(c.id) }, c)) } : null,
    };
  },
  connect,
  // typed: what connect() found, or null when only the categories change
  save: (typed, ids) => {
    const cats = typed ? typed.cats : (bouquet && bouquet.cats) || [],
      known = new Set(cats.map(c => c.id)),
      on = ids.filter(id => known.has(id));
    if (!on.length || (!typed && !configured())) return 'Choose at least one category.';
    try {
      use(typed ? typed.source : sourceOf(settings), { cats, on }, typed && typed.file);
    } catch (e) {
      return e.message === UNREAD_SET ? UNREAD_SET : status.error;
    }
    if (typed && typed.info) saveAccount(typed.info);
    return '';
  },
  closed: () => found && !found.at && found.drop(),
});

// ---- HTTP API (mounted under /api/live by the helper) ----
// the id the page asks the guide with: the playlist's own, or the guide channel found by name
const guideId = c => (guide ? guide.idOf(c) : c.id);
// changes when the channels or the guide do
const version = () => (playlist ? playlist.fetchedAt + '-' + (guide ? guide.fetchedAt : 0) : '');
// [number, id, name, group, logo, url, key, country, language, quality, flags, categories, other streams as [url, quality]]
const row = c =>
  JSON.stringify([
    c.num,
    guideId(c),
    c.name,
    c.group,
    c.logo,
    c.url,
    c.key || '',
    c.cc || '',
    c.lang || '',
    c.q || '',
    c.fl || 0,
    c.cats || [],
    (c.alt || []).map(a => [a.url, a.q || '']),
  ]);
async function sendChannels(res) {
  const p = playlist,
    v = version();
  res.writeHead(200, { 'content-type': 'application/json' });
  const head = '{"v":' + JSON.stringify(v) + ',"groups":' + JSON.stringify(p.groups) + ',"channels":[';
  if (p.channels.length <= 600) return res.end(head + p.channels.map(row).join(',') + ']}');
  // a long list goes out in parts, no faster than it is taken
  let gone = false,
    go = null;
  res.on('close', () => {
    gone = true;
    if (go) go();
  });
  res.on('drain', () => go && go());
  res.write(head);
  await inParts(p.channels, row, t => gone || res.write(t) || new Promise(r => (go = r)));
  res.end(']}');
}
async function handle(req, res, u, body) {
  const json = (o, c) => {
    res.writeHead(c || 200, { 'content-type': 'application/json' });
    res.end(typeof o === 'string' ? o : JSON.stringify(o));
  };
  const q = new URL(req.url, 'http://x').searchParams;
  retry();
  if (u === '/api/live/status')
    return json({
      // while that cannot be read, nobody is asked to set it up again
      configured: configured() || !!unread[SETTINGS],
      source: settings.server ? 'provider' : settings.playlistUrl ? 'playlist' : '',
      saved: settings.at || 0, // when the login or the categories were last changed
      until: (settings.server && account && account.until) || 0, // when the subscription ends
      channels: playlist ? playlist.channels.length : 0,
      epg: guide ? guide.count : 0,
      state: status.state,
      error: unread[SETTINGS] ? UNREAD : status.error,
      // another one when the source is another: a page that was away asks for the channels again
      list: configured() ? LIFE + changes : undefined,
      pairing: pairing.info(),
    });
  if (u === '/api/live/channels') {
    if (!playlist) {
      // somebody is waiting for them: sooner than the next pause ends, but no provider is asked all the time
      if (configured() && !job && up() - askedAt > 15000) {
        askedAt = up();
        refresh(false);
      }
      return json({ v: '', groups: [], channels: [] });
    }
    if (q.get('v') && q.get('v') === version()) return json({ same: true, v: version() });
    return sendChannels(res);
  }
  if (u === '/api/live/epg') {
    const n = Math.min(60, Math.max(1, parseInt(q.get('n') || '8', 10) || 8)), // how many programmes with full=1
      now = seconds(),
      out = [];
    // id=…&id=…: any id; ids=a,b: only ids without a comma
    const ids = q.getAll('id').concat((q.get('ids') || '').split(','));
    for (const id of new Set(ids.filter(Boolean).slice(0, 60))) {
      const list = guide && q.get('full') ? guide.list(id, now, n) : '',
        t = !guide ? '' : q.get('full') ? list && '{"list":' + list + '}' : guide.now(id, now);
      if (t) out.push(JSON.stringify(id) + ':' + t);
    }
    return json('{' + out.join(',') + '}');
  }
  if (u === '/api/live/home') {
    // the first favourites with what is on, for the row over Home's dock: small, so Home never reads the whole playlist
    const now = seconds();
    return json({
      favourites: state.fav
        .filter(k => byKey.has(k) && state.hidden.indexOf(k) < 0)
        .slice(0, 4)
        .map(k => {
          const c = byKey.get(k),
            t = guide && guide.now(guideId(c), now);
          return { key: k, num: c.num, name: c.name, logo: c.logo, now: t ? JSON.parse(t).now : null };
        }),
    });
  }
  if (u === '/api/live/state' && req.method === 'GET') {
    if (unread[SETTINGS]) return json({ error: UNREAD }, 503);
    pruneState();
    return json(state);
  }
  if (u === '/api/live/state' && req.method === 'POST') {
    const before = resets,
      b = await body(req);
    // nothing to change, so nothing is written either
    if (gone(b, before)) return json({ error: 'this playlist was removed' }, 409);
    return changeState(b) ? json({ returnValue: true }) : json({ error: 'bad request' }, 400);
  }
  if (u === '/api/live/probe') {
    // ?key=<channel key>&i=<stream number, 0 is the main one>
    const ch = byKey.get(q.get('key')),
      i = parseInt(q.get('i') || '0', 10) || 0;
    const url = ch && (i === 0 ? ch.url : ((ch.alt || [])[i - 1] || {}).url);
    if (!url) return json({ error: 'no such stream' }, 404);
    return json(await probeCached(url));
  }
  if (u === '/api/live/pair' && req.method === 'POST') return json(pairing.open());
  if (u === '/api/live/refresh' && req.method === 'POST') {
    refresh(true);
    return json({ returnValue: true });
  }
  // the answer to a new address or a reset
  const answer = (o, b) => {
    try {
      use(o, b);
    } catch (e) {
      return json({ error: e.message === UNREAD_SET ? UNREAD_SET : status.error }, 500);
    }
    return json({ returnValue: true });
  };
  if (u === '/api/live/settings' && req.method === 'POST') {
    const b = (await body(req)) || {};
    if (typeof b.playlistUrl !== 'string' || !/^https?:\/\//i.test(b.playlistUrl)) return json({ error: 'bad playlist address' }, 400);
    return answer(
      { playlistUrl: b.playlistUrl.trim(), epgUrl: typeof b.epgUrl === 'string' && /^https?:\/\//i.test(b.epgUrl) ? b.epgUrl.trim() : '' },
      null
    );
  }
  if (u === '/api/live/reset' && req.method === 'POST') {
    pairing.close();
    return answer({}, null);
  }
  res.writeHead(404);
  res.end();
}

// Shortly after the start (low priority), then every ten minutes: what is missing, old or over is read again. The guide saved before a long time
// off has only programmes that ended (the upstream project 1622a1e).
function start() {
  // what is left of another provider has its login in it. What cannot be read or deleted now is tried again, also when nobody asks
  retry(true);
  if (tidy() || pending()) later(0);
  setTimeout(tick, 20000);
  setInterval(() => (tidy(), tick()), TICK_MS).unref();
}

// The favourites with what is on and what follows, for a widget (widgetsources.js), or null without a playlist. Only what is there already
function favourites(most) {
  retry();
  // not known yet is not "none": the widget waits and asks again
  if (unread[SETTINGS]) {
    if (most) throw new Error('not read yet');
    return [];
  }
  if (!configured()) return null;
  const now = seconds();
  return state.fav
    .filter(k => byKey.has(k) && state.hidden.indexOf(k) < 0)
    .slice(0, most)
    .map(k => {
      const c = byKey.get(k),
        list = (guide && guide.list(guideId(c), now, 3)) || '[]';
      return { name: c.name, list: JSON.parse(list).map(p => [p[0], p[1], p[2]]) };
    });
}

// ctx is not needed: this part keeps its own state
const create = (/** @type {any} */ _ctx) => ({
  name: 'live',
  prefix: '/api/live/',
  handle,
  start,
  favourites,
  provider: () => changes + (unread[SETTINGS] ? '?' : ''),
  secret: () => !!pairing.info(),
});

module.exports = { create, handle, tick, ownerOf, parseM3U: livelist.parseM3U, probe, derivedEpgUrl, nameKey: livelist.nameKey };
