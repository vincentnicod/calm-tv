// Live TV backend for the launcher: reads an M3U playlist (and its XMLTV guide), serves them to the Live TV app,
// and runs a short-lived pairing page on the LAN so the playlist address can be entered from a phone or computer.
const http = require('http'),
  https = require('https'),
  fs = require('fs'),
  crypto = require('crypto'),
  { StringDecoder } = require('string_decoder');
const nc = require('./netcompat'),
  { URL } = nc;
const P = require('./paths'),
  fetch = require('./fetch'),
  store = require('./store'),
  { sync } = require('./retain'),
  web = require('./web');
const DIR = P.LIVE;
const SETTINGS = DIR + '/settings.json',
  PLAYLIST = DIR + '/playlist.json',
  EPG = DIR + '/epg.json',
  STATE = DIR + '/state.json';
const PAIR_PORT = 8766,
  REFRESH_MS = 12 * 3600 * 1000,
  RETRY_MS = [1000, 5000, 30000, 5 * 60000]; // a disk that refused at the start
try {
  nc.mkdirp(DIR);
} catch (_) {}

const writeJson = (f, o) => {
  fs.writeFileSync(f + '.tmp', JSON.stringify(o), { mode: 0o600 });
  fs.renameSync(f + '.tmp', f);
}; // the playlist address holds an access key: owner only
const remove = f => {
  try {
    fs.unlinkSync(f);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
};
const { isObject } = store;
// The mark of the addresses a playlist and a guide came from, kept in their files. A file with another mark, or with none (written before
// there were marks), may be of another provider: it is loaded again
const ownerOf = s =>
  crypto
    .createHash('sha256')
    .update(s.playlistUrl + '\n' + (s.epgUrl || ''))
    .digest('hex')
    .slice(0, 16);
const isSettings = s => isObject(s) && ['playlistUrl', 'epgUrl'].every(k => !s[k] || typeof s[k] === 'string');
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
// [from, to, title, description]
const isProgramme = p =>
  Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number' && typeof p[2] === 'string' && maybe('string', p, [3]);
const isPlaylist = p => typeof p.fetchedAt === 'number' && texts(p.groups) && Array.isArray(p.channels) && p.channels.every(isChannel),
  isGuide = g =>
    typeof g.fetchedAt === 'number' &&
    maybe('number', g, ['count']) &&
    isObject(g.byId) &&
    Object.keys(g.byId).every(k => Array.isArray(g.byId[k]) && g.byId[k].every(isProgramme)) &&
    (g.map === undefined || (isObject(g.map) && texts(Object.keys(g.map).map(k => g.map[k]))));
let status = { state: 'idle', error: '' };
/** @type {any} */
let settings = {},
  playlist = null,
  epg = null,
  removed = false, // a reset that still has files to delete
  /** @type {Set<string> | null} */
  earlier = null,
  resets = 0; // how many this service has seen: a request from before one belongs to nobody
// The files that the disk did not let us read yet. Such a file is not a missing one: it stays, it is read again (retry), and until then
// nothing is shown that would need it. One that is missing, damaged or of another provider is loaded again, and deleted (tidy)
const unread = { [SETTINGS]: true, [PLAYLIST]: true, [EPG]: true };
const pending = () => Object.keys(unread).length > 0 || !stateRead;
const UNREAD = 'the TV cannot read the saved playlist at the moment, it tries again',
  UNREAD_SET = 'the TV cannot read the saved playlist at the moment, try again, or remove the playlist first';
function readFile(f, good) {
  try {
    const v = store.read(f, good) || null;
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
    const o = readFile(SETTINGS, isSettings);
    if (unread[SETTINGS]) return;
    settings = o && o.playlistUrl ? o : {};
    if (o && o.removed) forget();
    else if (!o && fs.existsSync(SETTINGS)) console.error('live: settings.json is damaged, the playlist has to be set up again');
  }
  if (!settings.playlistUrl) for (const f of [PLAYLIST, EPG]) delete unread[f];
  const own = good => o => isObject(o) && o.of === ownerOf(settings) && good(o);
  if (unread[PLAYLIST]) playlist = readFile(PLAYLIST, own(isPlaylist));
  if (unread[EPG]) epg = readFile(EPG, own(isGuide));
}
// What the viewer did, kept here so it survives launcher updates: favourites, the last channels watched and the channels that failed
// (by channel key, see parseM3U). Capped, and written at most once a second.
const FAIL_MS = 7 * 24 * 3600 * 1000;
let state = { fav: [], recent: [], failed: {} },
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
  const list = v => (Array.isArray(v) ? v : []);
  state = { fav: list(o.fav), recent: list(o.recent), failed: isObject(o.failed) ? o.failed : {} };
  stateRead = true;
  pruneState();
  // what the viewer did meanwhile, on top of it: a favourite that was removed does not come back
  meanwhile.splice(0).forEach(changeState);
}
/** @type {any} */
let stateT = 0;
const saveState = () => {
  clearTimeout(stateT);
  stateT = setTimeout(() => {
    loadState();
    try {
      if (stateRead) writeJson(STATE, state);
    } catch (_) {}
  }, 1000);
};
const validKey = k => typeof k === 'string' && /^[0-9a-f]{10}(-\d+)?$/.test(k);
function pruneState() {
  const now = Date.now();
  for (const k of Object.keys(state.failed)) if (!(now - state.failed[k] < FAIL_MS)) delete state.failed[k];
  state.fav = state.fav.filter(validKey).slice(0, 500);
  state.recent = state.recent.filter(validKey).slice(0, 30);
}
/** The playlist was removed: what the viewer did goes with it, also what waits to be written. */
function forget() {
  clearTimeout(stateT);
  state = { fav: [], recent: [], failed: {} };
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
  for (const f of [SETTINGS, PLAYLIST, EPG, STATE]) drop(f + '.tmp'); // from a write that was cut off
  if (!playlist && !unread[PLAYLIST]) drop(PLAYLIST);
  if (!epg && !unread[EPG]) drop(EPG);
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
      try {
        remove(SETTINGS);
      } catch (_) {} // it says only that there is no playlist
    }
  }
  if (bad) console.error('live: an old file could not be deleted: ' + (bad.code || bad.message));
  return bad;
}
readFiles();
loadState();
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
  if (!settings.playlistUrl) return !(isObject(b) && b.op === 'clear' && state.recent.concat(Object.keys(state.failed)).length);
  if (!resets || !b || !validKey(b.key)) return false;
  return !(playlist && playlist.channels.some(c => c.key === b.key)) && !(earlier && earlier.has(b.key));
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
  } else return false;
  pruneState();
  saveState();
  return true;
}
// ---- fetching the playlist or the guide (fetch.js handles redirects, gzip and dropped connections) ----
// A channel takes about 280 bytes in a provider's playlist: 48 MB are some 170,000 channels, films included, and three minutes are enough
// for them at 2.5 Mbit/s. A guide is unpacked and read while it comes, so only the programmes of the next 36 hours take memory: 300,000
// are 6,000 channels with 50 each. What is over that is left out. The numbers are for the tests to change.
const LIMITS = {
  playlist: 48 << 20,
  playlistMs: 3 * 60000,
  guide: 512 << 20,
  guideMs: 10 * 60000,
  programmes: 300000,
  unknown: 65536,
  element: 1 << 20,
  probeMs: 20000,
};
// Hands the text to take(text) as it comes, letters whole. mark: what begins such a file. One that shows none in its first 64 kB, or has a
// zero byte before it, is something else (a video stream, a page) and is not read any further. current(): throws when nobody wants it any more
function load(url, opts, mark, take, current) {
  const letters = new StringDecoder('utf8'),
    not = new Error('this is not a ' + opts.kind);
  let head = '',
    known = false;
  const give = t => {
    current();
    if (!known) {
      head += t;
      known = mark.test(head);
      if (!known && (head.length > LIMITS.unknown || head.indexOf('\0') >= 0)) throw not;
    }
    return take(t);
  };
  return fetch
    .pieces(
      url,
      Object.assign(
        {
          headers: { 'user-agent': 'cleanyourtv-live', 'accept-encoding': 'gzip' },
          idleMs: 20000,
          statusText: s => 'server answered ' + s,
          bigText: 'too large for the TV',
          totalText: 'took too long to load',
        },
        opts
      ),
      c => give(letters.write(c))
    )
    .then(() => give(letters.end()))
    .then(() => known);
}
async function loadPlaylist(url, current) {
  const parts = [];
  await load(
    url,
    { kind: 'playlist (M3U)', maxBytes: LIMITS.playlist, totalMs: LIMITS.playlistMs },
    /#EXT/,
    t => void parts.push(t),
    current
  );
  const p = parseM3U(parts.join(''));
  if (!p.channels.length) throw new Error('no channels found in that playlist');
  return p;
}

// ---- M3U ----
/** @type {Array<[RegExp, string]>} */
const QUALITY = [
  [/\b(?:4k|uhd|2160p)\b/i, '4K'],
  [/\b(?:fhd|1080[pi])\b/i, 'FHD'],
  [/\b(?:hd|720p)\b/i, 'HD'],
  [/\b(?:sd|480p|576p)\b/i, 'SD'],
];
const qualityOf = s => {
  for (const [re, q] of QUALITY) if (re.test(s)) return q;
  return '';
};
const firstOf = s =>
  String(s || '')
    .split(/[;,]/)[0]
    .trim();
// A short stable key per channel (favourites and recents refer to it): the guide id, else the name and group.
const keyOf = (id, name, group) =>
  crypto
    .createHash('md5')
    .update(id || name + '|' + group)
    .digest('hex')
    .slice(0, 10);
const FL_GEO = 1,
  FL_PART = 2,
  FL_HEADERS = 4;

function parseM3U(text) {
  const lines = text.split(/\r?\n/),
    out = [],
    groups = [],
    byBase = {},
    keys = {};
  let epgUrl = '',
    cur = null,
    grp = '',
    headers = false;
  const addGroup = g => {
    if (g && !groups.includes(g)) groups.push(g);
  };
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    if (l.startsWith('#EXTM3U')) {
      const m = l.match(/(?:x-tvg-url|url-tvg)="([^"]*)"/i);
      if (m) epgUrl = m[1].split(',')[0].trim();
      continue;
    }
    if (l.startsWith('#EXTINF')) {
      const attrs = {};
      l.replace(/([\w-]+)="([^"]*)"/g, (_, k, v) => {
        attrs[k.toLowerCase()] = v;
        return '';
      });
      cur = {
        id: attrs['tvg-id'] || '',
        name: (attrs['tvg-name'] || l.slice(l.lastIndexOf(',') + 1)).trim(),
        group: (attrs['group-title'] || grp || '').trim(),
        logo: attrs['tvg-logo'] || '',
        country: firstOf(attrs['tvg-country']),
        lang: firstOf(attrs['tvg-language']),
      };
      const nm = l.slice(l.lastIndexOf(',') + 1).trim();
      if (nm) cur.name = nm;
      continue;
    }
    if (/^#EXTGRP:/i.test(l)) {
      grp = l.slice(8).trim();
      continue;
    }
    if (/^#EXTVLCOPT:\s*http-(?:user-agent|referrer)/i.test(l)) {
      headers = true;
      continue;
    }
    if (l[0] === '#') continue;
    if (cur) {
      if (!/^#+/.test(cur.name)) {
        // "#### NL ALGEMEEN ####" lines are separators, not channels
        const idq = (cur.id.match(/@([A-Za-z0-9]+)$/) || [])[1] || '',
          base = cur.id.replace(/@[A-Za-z0-9]+$/, '');
        const q = qualityOf(idq) || qualityOf(cur.name);
        if (cur.id.includes('@') && byBase[base]) {
          // the same channel again (Name.cc@SD, Name.cc@HD): another stream of it
          byBase[base].alt.push({ url: l, q });
        } else {
          const ch = {
            id: cur.id,
            name: cur.name,
            group: cur.group,
            logo: cur.logo,
            url: l,
            num: out.length + 1,
            q,
            cats: cur.group
              ? cur.group
                  .split(';')
                  .map(x => x.trim())
                  .filter(Boolean)
              : [],
            alt: [],
            fl:
              (/geo-?\s?blocked/i.test(cur.name) ? FL_GEO : 0) |
              (/not\s*24\s*\/\s*7/i.test(cur.name) ? FL_PART : 0) |
              (headers || /\|[\w-]+=/.test(l) ? FL_HEADERS : 0),
            cc: cur.country.toUpperCase() || ((base.match(/\.([a-z]{2})$/i) || [])[1] || '').toUpperCase(),
            lang: cur.lang,
          };
          let k = keyOf(base || '', cur.name, cur.group);
          if (keys[k]) k += '-' + ++keys[k];
          else keys[k] = 1;
          ch.key = k;
          if (cur.id.includes('@')) byBase[base] = ch;
          out.push(ch);
          ch.cats.forEach(addGroup);
        }
      }
      cur = null;
      headers = false;
    }
  }
  return { v: 2, epgUrl, groups, channels: out, fetchedAt: Date.now() };
}

// ---- why a stream does not play: ask the stream address the way the player does and sort the answer ----
// Only addresses of channels in the stored playlist are ever asked, never one given by the page.
const probeCache = {};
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
    }, LIMITS.probeMs);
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
        { headers: { 'user-agent': 'cleanyourtv-live', range: 'bytes=0-8191', accept: '*/*' }, timeout: 8000, rejectUnauthorized: false },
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
  const c = probeCache[url];
  if (c && Date.now() - c.at < 60000) return c.r;
  const r = await probe(url);
  probeCache[url] = { at: Date.now(), r };
  const keys = Object.keys(probeCache);
  if (keys.length > 50) delete probeCache[keys[0]];
  return r;
}

// ---- XMLTV (streamed: the guide can be tens of MB) ----
const decode = s =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'");
function xmltvTime(s) {
  const m = s.match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\s*([+-]\d{4})?/);
  if (!m) return 0;
  let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  if (m[7]) {
    const sign = m[7][0] === '-' ? -1 : 1;
    t -= sign * (+m[7].slice(1, 3) * 60 + +m[7].slice(3, 5)) * 60000;
  }
  return Math.floor(t / 1000);
}
// Names are compared without case, accents, a leading country code ("PL: ", "NL|"), quality words and punctuation:
// "PL: TVP 1 HD", "TVP 1" and "tvp1" are the same channel.
const QWORDS = /\b(?:uhd|fhd|hd|sd|4k|hevc|h265|raw)\b/g;
const nameKey = s => {
  let t = String(s || '').toLowerCase();
  try {
    t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  } catch (_) {}
  t = t
    .replace(/^\s*[a-z]{2}\s*[:|]\s*/, '')
    .replace(/&/g, 'and')
    .replace(QWORDS, ' ');
  return t.replace(/[^a-z0-9]+/g, '');
};
const attr = (tag, name) => {
  const m = tag.match(new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')'));
  return m ? (m[1] !== undefined ? m[1] : m[2]) : null;
};
// a string of its own: a part of a longer one keeps all of that in memory
const own = s => Buffer.from(s).toString();
const END = /\n|<\/(?:programme|channel)>/g;
const FULL = new Error('too large for the TV, a part of it is missing');
async function loadEpg(url, channels, current) {
  const byId = {},
    map = {};
  const want = new Set(channels.map(c => c.id).filter(Boolean)),
    byName = {};
  for (const c of channels) {
    const k = nameKey(c.name);
    if (k) (byName[k] = byName[k] || []).push(c);
  }
  const keep = new Set(want),
    now = Math.floor(Date.now() / 1000),
    from = now - 3600,
    to = now + 36 * 3600;
  let buf = '',
    part = false,
    cur = null,
    chan = null,
    count = 0;
  const closeChannel = () => {
    // a guide channel that is none of the playlist's ids may still have the name of one
    if (!chan) return;
    if (!want.has(chan.id))
      for (const n of chan.names)
        for (const c of byName[nameKey(n)] || []) {
          map[c.key] = chan.id;
          keep.add(chan.id);
        }
    chan = null;
  };
  // a line, or a part of one up to the end of an element
  const handle = line => {
    let m;
    if (line.indexOf('<channel') >= 0 && (m = line.match(/<channel\b[^>]*>/)) && attr(m[0], 'id') !== null) {
      closeChannel();
      chan = { id: attr(m[0], 'id'), names: [] };
    }
    if (chan && line.indexOf('<display-name') >= 0)
      line.replace(/<display-name[^>]*>([^<]*)<\/display-name>/g, (_, n) => {
        chan.names.push(decode(n));
        return '';
      });
    if (chan && line.indexOf('</channel>') >= 0) closeChannel();
    if ((m = line.match(/<programme\b[^>]*>/))) {
      closeChannel();
      const id = attr(m[0], 'channel'),
        st = attr(m[0], 'start'),
        sp = attr(m[0], 'stop');
      cur = id !== null && st && sp && keep.has(id) ? { id, s: xmltvTime(st), e: xmltvTime(sp), t: '', d: '' } : null;
    }
    if (cur && !cur.t && (m = line.match(/<title[^>]*>([^<]*)<\/title>/))) cur.t = decode(m[1]);
    if (cur && !cur.d && (m = line.match(/<desc[^>]*>([^<]*)<\/desc>/))) cur.d = decode(m[1]).slice(0, 220);
    if (cur && line.includes('</programme>')) {
      if (cur.e > from && cur.s < to && !/^no data$/i.test(cur.t.trim())) {
        if (count === LIMITS.programmes) throw FULL;
        count++;
        const id = byId[cur.id] ? cur.id : own(cur.id),
          p = [cur.s, cur.e, own(cur.t)];
        if (cur.d) p.push(own(cur.d));
        (byId[id] = byId[id] || []).push(p);
      }
      cur = null;
    }
  };
  let since = Date.now();
  const known = await load(
    url,
    // sniff: a guide is often published as .xml.gz
    { kind: 'guide (XMLTV)', maxBytes: LIMITS.guide, totalMs: LIMITS.guideMs, unzip: 'sniff' },
    /<(?:tv|channel|programme)\b/,
    t => {
      // the end of a line or of an element, wherever it is: some guides are one line. It can lie across two pieces
      let at = 0;
      END.lastIndex = Math.max(0, buf.length - 12);
      buf += t;
      while (END.exec(buf)) {
        handle(buf.slice(at, END.lastIndex));
        at = END.lastIndex;
      }
      buf = buf.slice(at);
      // no element is that long
      if (buf.length > LIMITS.element) {
        buf = '';
        cur = chan = null;
      }
      // the service answers others meanwhile
      if (Date.now() - since > 10) return new Promise(r => setImmediate(r)).then(() => void (since = Date.now()));
    },
    current
  ).catch(e => {
    if (e !== FULL) throw e;
    return (part = true);
  });
  if (!known) throw new Error('this is not a guide (XMLTV)');
  for (const id in byId) byId[id].sort((a, b) => a[0] - b[0]);
  for (const k in map) if (!byId[map[k]]) delete map[k];
  return [{ v: 4, fetchedAt: Date.now(), count, byId, map }, part ? FULL : null];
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

// Another address or a reset moves `changes`. A download that began before that is over: it drops what it has with its next piece, or at
// its end, and touches nothing any more, and one for the new address does not wait for it
const LIFE = crypto.randomBytes(4).toString('hex') + '-';
let changes = 0,
  refreshing = -1; // the value of `changes` for which one is running
// force: playlist and guide again; epgOnly: the guide again (it is over)
async function refresh(force, epgOnly) {
  retry();
  if (refreshing === changes || !settings.playlistUrl) return;
  const mine = (refreshing = changes);
  const current = () => {
    if (mine !== changes) throw new Error('another address');
  };
  status = { state: 'loading playlist', error: '' };
  let error = '';
  try {
    if (force || !playlist || playlist.v !== 2 || Date.now() - playlist.fetchedAt > REFRESH_MS) {
      playlist = Object.assign(await loadPlaylist(settings.playlistUrl, current), { of: ownerOf(settings) });
      delete unread[PLAYLIST];
      earlier = null;
      writeJson(PLAYLIST, playlist);
    }
    const epgUrl = settings.epgUrl || playlist.epgUrl || derivedEpgUrl(settings.playlistUrl);
    if (epgUrl && (force || epgOnly || !epg || epg.v !== 4 || Date.now() - epg.fetchedAt > REFRESH_MS)) {
      status = { state: 'loading guide', error: '' };
      try {
        const [guide, missing] = await loadEpg(epgUrl, playlist.channels, current);
        epg = Object.assign(guide, { of: ownerOf(settings) });
        delete unread[EPG];
        writeJson(EPG, epg);
        if (missing) throw missing;
      } catch (e) {
        error = 'guide: ' + e.message;
      }
    }
  } catch (e) {
    error = e.message;
  }
  if (mine !== changes) return;
  status = { state: 'idle', error };
  refreshing = -1;
}

// Puts this in the place of the address, or throws and leaves the one before
function save(text) {
  try {
    store.write(SETTINGS, text);
    sync(DIR); // before anything is deleted: a power cut must not bring only the address back
  } catch (e) {
    // it can be there all the same, when only what follows went wrong
    let there = '';
    try {
      there = fs.readFileSync(SETTINGS, 'utf8');
    } catch (_) {}
    if (there !== text) throw e;
  }
}
// Another address, or none ({}). One change of the disk decides: the address is replaced by the other one, or by the word that it was
// removed. Before that, nothing is touched, so a failure or a power cut leaves everything as it was. After it, what is kept of the one
// before belongs to nobody: its channels have its access key in their addresses. It is deleted now, or when the disk lets us
function use(next) {
  const say = (error, e) => {
    console.error('live: ' + error + ': ' + (e.code || e.message));
    status.error = error;
    throw e;
  };
  const text = next.playlistUrl ? JSON.stringify(next) : REMOVED;
  // the file in its place can say that a playlist was removed: that has to be known, and finished, first. Removing it needs no answer
  if (next.playlistUrl && unread[SETTINGS]) retry(true);
  if (next.playlistUrl && unread[SETTINGS]) throw new Error(UNREAD_SET);
  try {
    // the favourites of a playlist that was removed must not come back with this one
    const left = removed && next.playlistUrl && tidy();
    if (left) throw left;
    try {
      save(text);
    } catch (e) {
      if (e.code !== 'ENOSPC') throw e;
      remove(EPG); // the guide is the largest, and it can be loaded again
      save(text);
    }
  } catch (e) {
    say('the TV could not ' + (next.playlistUrl ? 'save the new address' : 'remove the playlist') + ', try again', e);
  }
  changes++;
  settings = next;
  // the channels a page may still show while the others load, for `gone`
  if (next.playlistUrl && resets && playlist) earlier = new Set(playlist.channels.map(c => c.key));
  playlist = null;
  epg = null;
  for (const f of Object.keys(unread)) delete unread[f];
  status = { state: 'idle', error: '' };
  if (!next.playlistUrl) forget();
  const left = tidy();
  if (left) later(0);
  if (left && !next.playlistUrl) say('the playlist is removed, but the TV could not delete all of its files yet. It tries again', left);
  refresh(true);
}

// ---- pairing page (LAN, short-lived, needs the code shown on the TV) ----
let pair = null;
const esc = web.esc;
const page = (msg, ok) => `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>Live TV setup</title>
<style>body{font:18px system-ui,sans-serif;background:#111;color:#eee;max-width:560px;margin:40px auto;padding:0 18px}input,button{font:inherit;width:100%;box-sizing:border-box;padding:12px;margin:6px 0 14px;border-radius:10px;border:1px solid #444;background:#1b1b1b;color:#eee}button{background:#f5f6f8;color:#111;font-weight:600;border:0}.m{padding:12px;border-radius:10px;background:${ok ? '#14361f' : '#3a1717'}}</style>
<h2>Live TV setup</h2>${msg ? `<p class=m>${esc(msg)}</p>` : ''}${
  ok
    ? ''
    : `<form method=post action=/set>
<label>Code shown on the TV</label><input name=code inputmode=numeric autocomplete=off required>
<label>Playlist address (M3U)</label><input name=playlist type=url placeholder="http://..." required>
<label>Guide address (XMLTV, optional)</label><input name=epg type=url placeholder="leave empty to use the playlist's">
<button>Save</button></form>`
}`;
function startPairing() {
  stopPairing();
  const mine = web.setupPage({
    port: PAIR_PORT,
    path: '/set',
    max: 8192,
    page,
    save(f) {
      const url = (f.get('playlist') || '').trim(),
        epgUrl = (f.get('epg') || '').trim();
      if (!/^https?:\/\//i.test(url)) throw new Error('The playlist address must start with http:// or https://');
      use({ playlistUrl: url, epgUrl: /^https?:\/\//i.test(epgUrl) ? epgUrl : '' });
      return 'Saved. The TV is loading your channels now; you can close this page.';
    },
    ended() {
      if (pair === mine) pair = null;
    },
  });
  pair = mine;
  return { url: pair.url, code: pair.code, seconds: pair.seconds };
}
function stopPairing() {
  if (pair) pair.close();
}

// ---- HTTP API (mounted under /api/live by the helper) ----
async function handle(req, res, u, body) {
  const json = (o, c) => {
    res.writeHead(c || 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(o));
  };
  const q = new URL(req.url, 'http://x').searchParams;
  retry();
  if (u === '/api/live/status')
    return json({
      // while that cannot be read, nobody is asked to set it up again
      configured: !!settings.playlistUrl || !!unread[SETTINGS],
      channels: playlist ? playlist.channels.length : 0,
      epg: epg ? epg.count : 0,
      state: status.state,
      error: unread[SETTINGS] ? UNREAD : status.error,
      // another one when the playlist is another: a page that was away asks for the channels again
      list: settings.playlistUrl ? LIFE + changes : undefined,
      pairing: pair ? { url: pair.url, code: pair.code } : null,
    });
  if (u === '/api/live/channels') {
    if (settings.playlistUrl && (!playlist || playlist.v !== 2)) refresh(false);
    // [number, id, name, group, logo, url, key, country, language, quality, flags, categories, other streams as [url, quality]]
    return json(
      playlist
        ? {
            groups: playlist.groups,
            channels: playlist.channels.map(c => [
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
            ]),
          }
        : { groups: [], channels: [] }
    );
  }
  if (u === '/api/live/epg') {
    const out = {},
      now = Math.floor(Date.now() / 1000);
    for (const id of (q.get('ids') || '').split(',').filter(Boolean).slice(0, 60)) {
      const list = epg && epg.byId[id];
      if (!list) continue;
      const i = list.findIndex(p => p[1] > now);
      if (i < 0) continue;
      if (q.get('full')) out[id] = { list: list.slice(i, i + 8) };
      else out[id] = { now: list[i][0] <= now ? list[i] : null, next: list[list[i][0] <= now ? i + 1 : i] || null };
    }
    return json(out);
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
    const ch = playlist && playlist.channels.find(c => c.key === q.get('key')),
      i = parseInt(q.get('i') || '0', 10) || 0;
    const url = ch && (i === 0 ? ch.url : ((ch.alt || [])[i - 1] || {}).url);
    if (!url) return json({ error: 'no such stream' }, 404);
    return json(await probeCached(url));
  }
  if (u === '/api/live/pair' && req.method === 'POST') return json(startPairing());
  if (u === '/api/live/refresh' && req.method === 'POST') {
    refresh(true);
    return json({ returnValue: true });
  }
  // the answer to a new address or a reset
  const answer = next => {
    try {
      use(next);
    } catch (e) {
      return json({ error: e.message === UNREAD_SET ? UNREAD_SET : status.error }, 500);
    }
    return json({ returnValue: true });
  };
  if (u === '/api/live/settings' && req.method === 'POST') {
    const b = await body(req);
    if (typeof b.playlistUrl !== 'string' || !/^https?:\/\//i.test(b.playlistUrl)) return json({ error: 'bad playlist address' }, 400);
    return answer({ playlistUrl: b.playlistUrl, epgUrl: /^https?:\/\//i.test(b.epgUrl || '') ? b.epgUrl : '' });
  }
  if (u === '/api/live/reset' && req.method === 'POST') return answer({});
  res.writeHead(404);
  res.end();
}

// the id the page asks the guide with: the playlist's own, or the guide channel found by name
const guideId = c => (epg && epg.byId && epg.byId[c.id] ? c.id : (epg && epg.map && epg.map[c.key]) || c.id);

// refresh once shortly after start (low priority), then twice a day
// is the saved guide over: after a long time off it has only programmes that ended (cleanyourtv-WebOS 1622a1e); then it is downloaded
// again shortly after start, without the playlist, and without waiting for the 12 hours of REFRESH_MS
// A guide whose ids match no channel of the playlist is not "over": only a guide that has programmes and none ends after now is.
function epgOver(g, nowMs) {
  if (!g || !g.byId) return false;
  const now = Math.floor(nowMs / 1000);
  let any = false;
  for (const id of Object.keys(g.byId)) {
    const list = g.byId[id];
    if (!list || !list.length) continue;
    any = true;
    if (list[list.length - 1][1] > now) return false;
  }
  return any;
}
function start() {
  // what is left of another provider has its access key in it. What cannot be read or deleted now is tried again, also when nobody asks
  retry(true);
  if (tidy() || pending()) later(0);
  // shortly after start: the guide again when the saved one is over (the playlist only when it is old, as always)
  if (settings.playlistUrl || unread[SETTINGS]) setTimeout(() => refresh(false, epgOver(epg, Date.now())), 20000);
  setInterval(() => (tidy(), refresh(false)), 6 * 3600 * 1000).unref();
}

// ctx is not needed: this part keeps its own state
// The favourites with what is on and what follows, for a widget (widgetsources.js), or null without a playlist. Only what is in memory
function favourites(most) {
  retry();
  // not known yet is not "none": the widget waits and asks again
  if (unread[SETTINGS]) {
    if (most) throw new Error('not read yet');
    return [];
  }
  if (!settings.playlistUrl) return null;
  const now = Math.floor(Date.now() / 1000),
    byKey = {};
  for (const c of playlist ? playlist.channels : []) byKey[c.key] = c;
  return state.fav
    .filter(k => byKey[k])
    .slice(0, most)
    .map(k => {
      const list = (epg && epg.byId && epg.byId[guideId(byKey[k])]) || [];
      return {
        name: byKey[k].name,
        list: list
          .filter(p => p[1] > now)
          .slice(0, 3)
          .map(p => [p[0], p[1], p[2]]),
      };
    });
}
const create = (/** @type {any} */ _ctx) => ({
  name: 'live',
  prefix: '/api/live/',
  handle,
  start,
  favourites,
  provider: () => changes + (unread[SETTINGS] ? '?' : ''),
  secret: () => !!pair,
});

module.exports = { epgOver, create, handle, parseM3U, probe, derivedEpgUrl, nameKey, ownerOf, LIMITS };
