// Live TV's list of channels: an M3U playlist read piece by piece (it can hold a hundred thousand films next to the channels; they are never
// in memory), the qualities of a channel, its key, and the names channels are compared by.
//   lister(merge, on)          -> {add(entry, address, headers), done(guide address), counts()}: a list being made; on: only these groups
//   m3u(list, tee)             -> {write(piece), end()}: feeds a playlist to a lister; end() gives the address of its guide.
//                                 tee(piece): the same playlist without its films
//   parseM3U(text)             -> the playlist of a text
//   nameKey(name)              -> a name without case, accents, country, quality and punctuation
const crypto = require('crypto');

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
const RANK = { '4K': 5, FHD: 4, HD: 3, '': 2, SD: 1 };
const FL_GEO = 1,
  FL_PART = 2,
  FL_HEADERS = 4;
const NONE = 'Other'; // the group of channels without one
const MAX_NAME = 300;

// Names are compared without case, accents, a leading country code ("PL: ", "NL|"), quality words and punctuation:
// "PL: TVP 1 HD", "TVP 1" and "tvp1" are the same channel.
const QWORDS = /\b(?:uhd|fhd|hd|sd|4k|hevc|h265|raw)\b/g;
const nameKey = s => {
  let t = String(s || '').toLowerCase();
  if (/[^\x00-\x7f]/.test(t))
    try {
      t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    } catch (_) {}
  t = t
    .replace(/^\s*[a-z]{2}\s*[:|]\s*/, '')
    .replace(/&/g, 'and')
    .replace(QWORDS, ' ');
  return t.replace(/[^a-z0-9]+/g, '');
};
// only the quality words, the country in front and spaces are ignored: "Canal+" and "Canal" stay two channels
const sameName = s =>
  String(s)
    .toLowerCase()
    .replace(/^\s*[a-z]{2,3}\s*[:|]\s*/, '')
    .replace(QWORDS, '')
    .replace(/[\s[\]()]+/g, '');

// A list of channels being made. An entry is {key, id, name, group, logo, country, lang}.
// merge: channels of one category whose names differ only by the quality ("TF1 HD", "TF1 FHD") become one channel, the best picture first.
// on: the groups to keep (null: all). The others are counted and leave nothing else behind.
// Everything that comes from outside is a key of a Map, never of an object: a channel may be called "constructor".
function lister(merge, on) {
  const out = [],
    groups = new Set(),
    keep = on ? new Set(on) : null,
    n = new Map(), // channels per group, kept or not
    byBase = new Map(),
    byName = new Map(),
    keys = new Map();
  return {
    add(cur, url, headers) {
      const name = cur.name.length > MAX_NAME ? cur.name.slice(0, MAX_NAME).replace(/[\ud800-\udbff]$/, '') : cur.name; // never half a letter
      if (name[0] === '#') return; // "#### NL ALGEMEEN ####" lines are separators, not channels
      const at = cur.id.lastIndexOf('@'),
        cut = at >= 0 && /^[A-Za-z0-9]+$/.test(cur.id.slice(at + 1)),
        base = cut ? cur.id.slice(0, at) : cur.id;
      const q = (cut && qualityOf(cur.id.slice(at + 1))) || qualityOf(name);
      let same = '';
      if (at >= 0 && byBase.has(base)) {
        // the same channel again (Name.cc@SD, Name.cc@HD): another stream of it
        const ch = byBase.get(base);
        if (ch) ch.alt.push({ url, q });
        return;
      }
      if (merge) {
        same = cur.group + '|' + sameName(name);
        const ch = byName.get(same);
        if (ch) {
          ch.alt.push({ url, q });
          if (!ch.id) ch.id = cur.id;
          if (!ch.logo) ch.logo = cur.logo;
          return;
        }
      }
      // a short stable key per channel (favourites and recents refer to it): the guide id, else the name and group. Counted for every
      // channel, so it does not depend on the groups that are kept
      const raw = cur.key || base || name + '|' + cur.group,
        times = (keys.get(raw) || 0) + 1;
      keys.set(raw, times);
      const whole = merge
        ? [cur.group]
        : cur.group
            .split(';')
            .map(x => x.trim())
            .filter(Boolean);
      let cats = whole;
      if (!cats.length || !cats[0]) cats = [];
      for (const g of cats.length ? cats : [NONE]) n.set(g, (n.get(g) || 0) + 1);
      if (keep) {
        if (!(cats.length ? cats.some(g => keep.has(g)) : keep.has(NONE))) {
          if (at >= 0) byBase.set(base, null);
          return;
        }
        cats = cats.filter(g => keep.has(g));
      }
      const key = cur.key || crypto.createHash('md5').update(raw).digest('hex').slice(0, 10);
      const ch = {
        id: cur.id,
        name,
        group: cur.group,
        logo: cur.logo,
        url,
        num: out.length + 1,
        q,
        cats,
        alt: [],
        fl:
          (/geo-?\s?blocked/i.test(name) ? FL_GEO : 0) |
          (/not\s*24\s*\/\s*7/i.test(name) ? FL_PART : 0) |
          (headers || /\|[\w-]+=/.test(url) ? FL_HEADERS : 0),
        cc: (cur.country || '').toUpperCase() || ((/\.([a-z]{2})$/i.exec(base) || [])[1] || '').toUpperCase(),
        lang: cur.lang || '',
        key: times > 1 ? key + '-' + times : key,
      };
      if (at >= 0) byBase.set(base, ch);
      if (merge) byName.set(same, ch);
      out.push(ch);
      for (const g of cats) groups.add(g);
    },
    counts: () => Array.from(n, x => ({ id: x[0], name: x[0], n: x[1] })),
    done(epgUrl) {
      if (merge)
        for (const c of out) {
          if (!c.alt.length) continue;
          const sorted = [{ url: c.url, q: c.q }]
            .concat(c.alt)
            .map((x, i) => ({ x, i }))
            .sort((a, b) => RANK[b.x.q] - RANK[a.x.q] || a.i - b.i);
          c.url = sorted[0].x.url;
          c.q = sorted[0].x.q;
          c.alt = sorted.slice(1).map(o => o.x);
        }
      return { v: 2, epgUrl, groups: Array.from(groups), channels: out, fetchedAt: Date.now() };
    },
  };
}

// ---- M3U ----
const MAX_LINE = 1 << 18; // a longer line is skipped, never kept
const firstOf = s =>
  String(s || '')
    .split(/[;,]/, 1)[0]
    .trim();
const word = c => (c > 47 && c < 58) || (c > 64 && c < 91) || (c > 96 && c < 123) || c === 95 || c === 45;
// name="value" pairs of a line, given to fn one by one
function attributes(l, fn) {
  let i = 0;
  while ((i = l.indexOf('="', i)) >= 0) {
    let k = i;
    while (k > 0 && word(l.charCodeAt(k - 1))) k--;
    const end = l.indexOf('"', i + 2);
    if (end < 0) return;
    if (k < i) fn(l.slice(k, i).toLowerCase(), l.slice(i + 2, end));
    i = end + 1;
  }
}
// the name of an #EXTINF line: what follows the first comma outside quotes ("News, Weather" keeps its comma)
function shownName(l) {
  let from = 0,
    comma = l.indexOf(',');
  while (comma >= 0) {
    const q = l.indexOf('"', from);
    if (q < 0 || comma < q) return l.slice(comma + 1).trim();
    const end = l.indexOf('"', q + 1);
    if (end < 0) return l.slice(l.lastIndexOf(',') + 1).trim(); // a quote that never closes
    from = end + 1;
    if (comma < from) comma = l.indexOf(',', from);
  }
  return '';
}
// …/movie/user/password/12.mkv and …/series/user/password/12.mkv are films and episodes, not channels
const isFilm = u => (u.indexOf('/movie/') > 0 || u.indexOf('/series/') > 0) && /\/(?:movie|series)\/[^/]+\/[^/]+\/[^/]*\.[^/]*$/.test(u);
const fail = (message, code) => Object.assign(new Error(message), { code });

function m3u(list, tee) {
  let carry = Buffer.alloc(0),
    started = false, // the first line was looked at: this is a playlist
    long = false, // inside a line that is too long
    epgUrl = '',
    info = '', // the #EXTINF line that waits for its address
    grp = '', // #EXTGRP above the channels
    own = '', // #EXTGRP between a channel's #EXTINF and its address: of that channel
    headers = false;
  const entry = (l, url) => {
    const e = { key: '', id: '', name: '', group: '', logo: '', country: '', lang: '' };
    let tvgName = '';
    attributes(l, (k, v) => {
      if (k === 'tvg-id') e.id = v.trim();
      else if (k === 'tvg-name') tvgName = v.trim();
      else if (k === 'group-title') e.group = v.trim();
      else if (k === 'tvg-logo') e.logo = v.trim();
      else if (k === 'tvg-country') e.country = firstOf(v);
      else if (k === 'tvg-language') e.lang = firstOf(v);
    });
    e.name = shownName(l) || tvgName || e.id || url.slice(url.lastIndexOf('/') + 1);
    e.group = e.group || own || grp;
    list.add(e, url, headers);
  };
  // The lines of buf up to `end`. They are looked at one byte per letter, which costs least and has the same places as buf; what is kept is then
  // read again as UTF-8.
  const lines = (buf, end) => {
    const s = buf.toString('latin1', 0, end),
      read = (a, b) => buf.toString('utf8', a, b).trim();
    let teed = 0,
      p = 0,
      infoAt = -1, // where in buf the line that waits is, while it is still there
      infoTo = 0;
    while (p < end) {
      let nl = s.indexOf('\n', p);
      if (nl < 0) nl = end;
      let a = p;
      const next = nl + 1;
      if (nl - p > MAX_LINE) {
        // the same as when it comes in several pieces
        infoAt = -1;
        info = own = '';
        p = next;
        continue;
      }
      while (a < nl && s.charCodeAt(a) <= 32) a++;
      p = next;
      if (a === nl) continue;
      if (!started) {
        if (s.startsWith('\u00ef\u00bb\u00bf', a)) a += 3; // a byte order mark
        while (a < nl && s.charCodeAt(a) <= 32) a++;
        if (a === nl) continue;
        if (!s.startsWith('#EXTM3U', a) && !s.startsWith('#EXTINF', a)) throw fail('that address is not a playlist', 'other');
        started = true;
      }
      if (s.charCodeAt(a) !== 35) {
        if (infoAt >= 0 || info) {
          const film = isFilm(s.slice(a, nl).trim());
          if (!film) entry(infoAt >= 0 ? read(infoAt, infoTo) : info, read(a, nl));
          else if (tee) {
            const from = infoAt >= 0 ? infoAt : a;
            if (from > teed) tee(buf.slice(teed, from));
            teed = Math.min(next, end);
          }
        }
        infoAt = -1;
        info = own = '';
        headers = false;
      } else if (s.startsWith('#EXTINF', a)) {
        infoAt = a;
        infoTo = nl;
        info = own = '';
      } else if (s.startsWith('#EXTM3U', a)) {
        attributes(read(a, nl), (k, v) => {
          if (!epgUrl && (k === 'x-tvg-url' || k === 'url-tvg')) epgUrl = v.split(',', 1)[0].trim();
        });
      } else if (/^#EXTGRP:/i.test(s.substr(a, 8))) {
        if (infoAt >= 0 || info) own = read(a + 8, nl);
        else grp = read(a + 8, nl);
      } else if (/^#EXTVLCOPT:\s{0,9}http-(?:user-agent|referrer)/i.test(s.substr(a, 40))) headers = true;
    }
    if (infoAt >= 0) info = read(infoAt, infoTo);
    if (tee && end > teed) tee(buf.slice(teed, end));
  };
  return {
    write(piece) {
      let buf = piece;
      if (long) {
        const nl = piece.indexOf(10);
        if (nl < 0) return;
        long = false;
        buf = piece.slice(nl + 1);
      } else if (carry.length) buf = Buffer.concat([carry, piece]);
      const end = buf.lastIndexOf(10) + 1;
      // an address of something else (a stream) is noticed at once, not at the end of its first line
      if (!started && buf.length - end > 64 && !/^[\s\u00ef\u00bb\u00bf]*#EXT(?:M3U|INF)/.test(buf.toString('latin1', 0, 256)))
        throw fail('that address is not a playlist', 'other');
      if (end) lines(buf, end);
      long = buf.length - end > MAX_LINE;
      if (long) info = own = '';
      carry = long ? Buffer.alloc(0) : Buffer.from(buf.slice(end)); // a copy: the piece itself can go
    },
    end() {
      if (carry.length) lines(carry, carry.length);
      if (!started) throw fail('that address is not a playlist', 'other');
      return epgUrl;
    },
  };
}
function parseM3U(text) {
  const list = lister(false, null),
    r = m3u(list);
  r.write(Buffer.from(text));
  return list.done(r.end());
}

module.exports = { lister, m3u, parseM3U, nameKey, NONE };
