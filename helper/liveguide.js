// Live TV's programme guide (XMLTV). It can be hundreds of megabytes: it is read piece by piece, only the programmes of the playlist's channels
// from an hour ago to 36 hours ahead are kept, and their texts stay on disk. Memory holds where each one is and when it runs: 16 bytes each.
//   read(channels, file, now, of) -> {write(piece), end()}: feeds a guide; end() resolves with the Guide
//   open(file, strict)         -> the saved Guide, or null. strict: throws while the disk does not let us read a file that is there
// A Guide has fetchedAt, count, of (the mark of the source it was read for), whole (the text ended as it should), and
//   idOf(channel)              -> the id to ask with: the channel's own when the guide has it, else the guide channel found by its name
//   now(id, seconds)           -> JSON {"now":…,"next":…} of a channel, or ''
//   list(id, seconds, n)       -> JSON [programme, …]: what is on and what follows, n at most. A programme is [start, stop, title, description?]
//   over(seconds)              -> it has programmes, and all have ended
//   close()
//
// The file: the texts, one after the other, each the JSON of "title" or "title","description"; the starts, the stops, the places and the lengths
// (32 bits each, one per programme, those of a channel together and in order of time); the rest as JSON; and 24 bytes: a mark, how many
// programmes, where the numbers start, and where the JSON starts and how long it is. Numbers have their lowest byte first.
const fs = require('fs');
const { turn } = require('./fetch');
const { nameKey } = require('./livelist');

const MARK = 'CTVGUID1',
  FOOT = 24;
const BEFORE = 3600,
  AHEAD = 36 * 3600,
  LONG = 12 * 3600, // a programme without an end that started longer ago is not on any more
  NO_END = 2 * 3600; // how long the last programme of a channel lasts when nothing says it
const MAX_TITLE = 300,
  MAX_DESC = 220,
  MAX_ELEMENT = 1 << 18, // a longer <programme> is skipped, never kept
  MAX_COUNT = 600000,
  FULL = 48 << 20, // from here on descriptions are left out, and from TOO_FULL on programmes: the TV's storage is small
  TOO_FULL = 64 << 20;

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
// each entity is read once: "&amp;lt;" is "&lt;"
const decode = s =>
  s.indexOf('&') < 0
    ? s
    : s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|(amp|lt|gt|quot|apos|nbsp));/g, (all, dec, hex, name) => {
        if (name) return ENTITY[name];
        const c = dec ? parseInt(dec, 10) : parseInt(hex, 16);
        return c > 0 && c <= 0x10ffff && !(c >= 0xd800 && c < 0xe000) ? String.fromCodePoint(c) : all;
      });
// "20261225203000 +0100", also without seconds, with "+01:00" or "Z", or without a zone (then UTC); 0 when it is no time
let day = '',
  dayAt = 0; // the day read last: a guide has the same few days all the time
function xmltvTime(s) {
  // the usual form, "20261225203000 +0100": tens of thousands of them in a guide
  if (s && s.length === 20 && s.charCodeAt(14) === 32) {
    let good = true;
    for (let i = 0; i < 20 && good; i++) {
      const c = s.charCodeAt(i);
      good = i === 14 || (i === 15 ? c === 43 || c === 45 : c >= 48 && c <= 57);
    }
    const two = i => s.charCodeAt(i) * 10 + s.charCodeAt(i + 1) - 528;
    if (good && two(8) < 24 && two(10) < 60) {
      const d = s.slice(0, 8);
      if (d !== day) {
        dayAt = anyTime(d + '0000');
        day = d;
      }
      const zone = two(16) * 3600 + two(18) * 60;
      return dayAt && dayAt + two(8) * 3600 + two(10) * 60 + two(12) + (s.charCodeAt(15) === 45 ? zone : -zone);
    }
  }
  return anyTime(s);
}
function anyTime(s) {
  const m = /^\s*(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*(?:([+-])(\d\d):?(\d\d))?/.exec(s || '');
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31 || +m[4] > 24 || +m[5] > 59) return 0;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) / 1000,
    zone = m[7] ? (m[7] === '-' ? -1 : 1) * (+m[8] * 3600 + +m[9] * 60) : 0;
  return t > 0 && t < 4e9 ? t - zone : 0;
}
const space = c => c === 32 || (c >= 9 && c <= 13);
// the value of an attribute of a tag, or null; "start" is not found in "pdc-start"
function attr(tag, name) {
  for (let i = tag.indexOf(name, 1); i > 0; i = tag.indexOf(name, i + 1)) {
    if (!space(tag.charCodeAt(i - 1))) continue;
    let p = i + name.length;
    while (space(tag.charCodeAt(p))) p++;
    if (tag.charCodeAt(p) !== 61) continue;
    p++;
    while (space(tag.charCodeAt(p))) p++;
    const q = tag[p];
    if (q !== '"' && q !== "'") continue;
    const end = tag.indexOf(q, p + 1);
    return end < 0 ? null : tag.slice(p + 1, end);
  }
  return null;
}
// the text in an element: CDATA as it is, entities read, tags inside left out, one space between words
function plain(raw, max) {
  let out = '',
    p = 0;
  while (p < raw.length && out.length < max * 4) {
    const lt = raw.indexOf('<', p);
    if (lt < 0) {
      out += decode(raw.slice(p));
      break;
    }
    if (lt > p) out += decode(raw.slice(p, lt));
    if (raw.startsWith('<![CDATA[', lt)) {
      const end = raw.indexOf(']]>', lt + 9);
      out += raw.slice(lt + 9, end < 0 ? raw.length : end);
      p = end < 0 ? raw.length : end + 3;
    } else {
      const gt = raw.indexOf('>', lt);
      p = gt < 0 ? raw.length : gt + 1;
    }
  }
  out = out.replace(/\s+/g, ' ').trim();
  if (out.length <= max) return out;
  const c = out.charCodeAt(max - 1);
  return out.slice(0, c >= 0xd800 && c < 0xdc00 ? max - 1 : max); // never half a letter
}
const nameOf = c => {
  const x = c === undefined ? 32 : c;
  return space(x) || x === 62 || x === 47; // the tag's name ends here: a space, > or /
};
// where the first <tag> of an element starts and ends inside el (its text, one byte per letter), as [from, to], or null
function inside(el, tag) {
  for (let i = el.indexOf('<' + tag); i >= 0; i = el.indexOf('<' + tag, i + 1)) {
    if (!nameOf(el.charCodeAt(i + tag.length + 1))) continue;
    const from = el.indexOf('>', i) + 1;
    if (!from || el[from - 2] === '/') return null;
    const to = el.indexOf('</' + tag, from);
    return [from, to < 0 ? el.length : to];
  }
  return null;
}

function read(channels, file, now, of) {
  const from = now - BEFORE,
    to = now + AHEAD;
  // ---- which guide channels are wanted: slots has one number for each ----
  const slots = new Map(), // guide id -> its number
    slotIds = [],
    slot = id => {
      let n = slots.get(id);
      if (n === undefined) {
        n = slotIds.length;
        slots.set(id, n);
        slotIds.push(id);
      }
      return n;
    };
  const byName = new Map(), // a name -> the places of the channels that have it
    found = new Map(); // the place of a channel -> guide ids with its name
  const ready = (async () => {
    for (let i = 0; i < channels.length; i++) {
      if (i % 500 === 499) await turn();
      const c = channels[i],
        k = nameKey(c.name);
      if (c.id) slot(decode(c.id));
      if (!k) continue;
      const l = byName.get(k);
      if (l) l.push(i);
      else byName.set(k, [i]);
    }
  })();

  // ---- what is kept of each programme, in the order of the guide ----
  let count = 0,
    size = 0; // bytes of text so far
  let col = [0, 1, 2, 3, 4].map(() => new Uint32Array(4096)); // slot, start, stop (0: not said), place, length
  const keep = (s, start, stop, text) => {
    if (count === col[0].length)
      col = col.map(a => {
        const b = new Uint32Array(a.length * 2);
        b.set(a);
        return b;
      });
    const n = write(text);
    col[0][count] = s;
    col[1][count] = start;
    col[2][count] = stop;
    col[3][count] = size;
    col[4][count] = n;
    size += n;
    count++;
  };

  // ---- the file, written while the guide comes in ----
  const tmp = file + '.' + process.pid + '.' + Math.random().toString(36).slice(2, 8) + '.tmp';
  let fd = -1,
    out = Buffer.allocUnsafe(1 << 16),
    used = 0,
    full = []; // buffers that wait to be written
  const write = text => {
    const need = text.length * 3;
    if (out.length - used < need) {
      full.push(out.slice(0, used));
      out = Buffer.allocUnsafe(1 << 16);
      used = 0;
    }
    const n = out.write(text, used, 'utf8');
    used += n;
    return n;
  };
  const save = b =>
    new Promise((resolve, reject) => {
      const next = p =>
        fs.write(fd, b, p, b.length - p, null, (e, n) => (e ? reject(e) : p + n < b.length ? next(p + n) : resolve(undefined)));
      next(0);
    });
  const flush = async () => {
    const list = full;
    full = [];
    for (const b of list) await save(b);
  };

  // ---- the text of the guide ----
  let carry = Buffer.alloc(0),
    tail = '',
    unfinished = false, // the text ended inside a programme
    guide = false;
  const known = new Map(); // a channel as the guide writes it -> its number, or -1: most programmes are of channels nobody asked for
  const numberOf = raw => {
    let n = known.get(raw);
    if (n === undefined) {
      n = slots.get(decode(Buffer.from(raw, 'latin1').toString('utf8')).trim());
      if (n === undefined) n = -1;
      if (known.size > 20000) known.clear();
      known.set(raw, n);
    }
    return n;
  };
  const channel = (tag, el) => {
    const id = attr(tag, 'id');
    if (id === null) return;
    const gid = decode(Buffer.from(id, 'latin1').toString('utf8')).trim();
    let p = 0,
      end = -1;
    for (let i = 0; i < 50; i++) {
      const a = el.indexOf('<display-name', p);
      if (a < 0) return;
      const gt = el.indexOf('>', a);
      if (gt < 0) return;
      if (end < gt) end = el.indexOf('</display-name>', gt);
      if (end < 0) return;
      p = gt + 1;
      const again = el.indexOf('<display-name', p);
      if (again >= 0 && again < end) continue; // one that never closes
      for (const x of byName.get(nameKey(plain(Buffer.from(el.slice(p, end), 'latin1').toString('utf8'), MAX_TITLE))) || []) {
        const l = found.get(x) || [];
        if (!l.length) found.set(x, l);
        if (l.length < 8 && l.indexOf(gid) < 0) {
          l.push(gid);
          slot(gid);
          known.clear();
        }
      }
      p = end;
    }
  };
  const programme = (n, start, stop, el, buf, at) => {
    const t = inside(el, 'title'),
      title = t ? plain(buf.toString('utf8', at + t[0], at + Math.min(t[1], t[0] + 8000)), MAX_TITLE) : '';
    if (/^no data$/i.test(title)) return;
    const d = size < FULL ? inside(el, 'desc') : null,
      desc = d ? plain(buf.toString('utf8', at + d[0], at + Math.min(d[1], d[0] + 8000)), MAX_DESC) : '';
    keep(n, start, stop, desc ? JSON.stringify(title) + ',' + JSON.stringify(desc) : JSON.stringify(title));
  };
  // Every <channel> and <programme> of buf; the rest, from the first one that is not whole, waits for the next piece. The text is looked at one
  // byte per letter, which costs least and has the same places as buf; what is kept is then read again as UTF-8.
  const elements = (buf, last) => {
    const s = buf.toString('latin1');
    let p = 0,
      rest = -1,
      np = -2, // where the next <programme and the next <channel are; -1: none in this piece
      nc = -2;
    const nextP = i => (np === -1 || np >= i ? np : (np = s.indexOf('<programme', i))),
      nextC = i => (nc === -1 || nc >= i ? nc : (nc = s.indexOf('<channel', i)));
    for (;;) {
      const a1 = nextP(p),
        a2 = nextC(p),
        isP = a1 >= 0 && (a2 < 0 || a1 < a2),
        a = isP ? a1 : a2;
      if (a < 0) break;
      const body = a + (isP ? 10 : 8);
      if (body < s.length && !nameOf(s.charCodeAt(body))) {
        p = body;
        continue;
      }
      let gt = s.indexOf('>', body);
      if (gt >= 0) {
        // a ">" inside the quotes of the channel's id does not end the tag
        const q = s.slice(body, gt),
          open = q.lastIndexOf('="');
        if (open >= 0 && q.indexOf('"', open + 2) < 0) {
          const close = s.indexOf('"', gt);
          gt = close < 0 ? -1 : s.indexOf('>', close);
        }
      }
      if (gt < 0) {
        rest = a;
        break;
      }
      const tag = s.slice(a, gt),
        empty = s.charCodeAt(gt - 1) === 47;
      let n = -1,
        start = 0,
        stop = 0;
      if (isP) {
        guide = true;
        const id = attr(tag, 'channel');
        if (id !== null) n = numberOf(id);
        if (n >= 0) {
          start = xmltvTime(attr(tag, 'start'));
          stop = xmltvTime(attr(tag, 'stop'));
          const in_ = start && start < to && (stop ? stop > from && stop > start : start > now - LONG);
          if (!in_ || empty || size > TOO_FULL || count >= MAX_COUNT) n = -1;
        }
        if (n < 0) {
          p = gt + 1;
          continue;
        }
      } else if (empty) {
        p = gt + 1;
        continue;
      }
      let end = s.indexOf(isP ? '</programme>' : '</channel>', gt);
      const other = isP ? nextP(gt) : nextC(gt);
      if (other >= 0 && (end < 0 || other < end)) end = other; // it never closes: it ends where the next one starts
      if (end < 0 && !last) {
        rest = a;
        break;
      }
      if (end < 0) {
        unfinished = true;
        break;
      }
      if (isP) programme(n, start, stop, s.slice(gt + 1, end), buf, gt + 1);
      else channel(tag, s.slice(gt + 1, end));
      p = end;
    }
    if (rest < 0) rest = Math.max(p, s.length - 12); // "<programm" can go on in the next piece
    if (s.length - rest > MAX_ELEMENT) rest = s.length - 12;
    return rest;
  };
  // whatever happens, nothing stays open and no half file is left
  const drop = () => {
    if (fd >= 0) {
      const f = fd;
      fd = -1;
      fs.close(f, () => {});
    }
    fs.unlink(tmp, () => {});
  };

  let begun = false;
  const write1 = piece => {
    const buf = carry.length ? Buffer.concat([carry, piece]) : piece;
    if (!guide) guide = /<tv[\s>]/.test(buf.toString('latin1', 0, 65536));
    tail = (tail + buf.toString('latin1', Math.max(0, buf.length - 512))).slice(-512);
    carry = Buffer.from(buf.slice(elements(buf, false)));
    return full.length ? flush() : undefined;
  };
  return {
    write(piece) {
      if (begun) return write1(piece);
      return ready.then(() => {
        begun = true;
        fd = fs.openSync(tmp, 'w', 0o600);
        return write1(piece);
      });
    },
    drop,
    async end() {
      try {
        await ready;
        if (fd < 0) fd = fs.openSync(tmp, 'w', 0o600);
        if (carry.length) elements(carry, true);
        if (!guide) throw new Error('that address is not a guide');
        if (used) full.push(out.slice(0, used));
        await flush();

        // ---- by channel and in order of time ----
        const total = slotIds.length,
          first = new Uint32Array(total + 1);
        for (let i = 0; i < count; i++) first[col[0][i] + 1]++;
        for (let i = 0; i < total; i++) first[i + 1] += first[i];
        const order = new Uint32Array(count),
          fill = first.slice();
        for (let i = 0; i < count; i++) order[fill[col[0][i]]++] = i;
        await turn();
        const nums = new Uint32Array(count * 4),
          ids = [];
        let k = 0,
          end = 0;
        for (let s = 0; s < total; s++) {
          if (s % 200 === 199) await turn();
          const mine = Array.from(order.subarray(first[s], first[s + 1])),
            starts = col[1];
          let sorted = true;
          for (let i = 1; i < mine.length && sorted; i++) sorted = starts[mine[i - 1]] <= starts[mine[i]];
          if (!sorted) mine.sort((a, b) => starts[a] - starts[b] || a - b);
          const at = k;
          for (let i = 0; i < mine.length; i++) {
            const m = mine[i],
              start = starts[m];
            if (i && start === starts[mine[i - 1]]) continue; // the same programme twice
            let stop = col[2][m];
            if (!stop) {
              let j = i + 1;
              while (j < mine.length && starts[mine[j]] === start) j++;
              stop = j < mine.length ? starts[mine[j]] : start + NO_END;
            }
            if (stop <= from) continue;
            nums[k] = start;
            nums[count + k] = stop;
            nums[count * 2 + k] = col[3][m];
            nums[count * 3 + k] = col[4][m];
            if (stop > end) end = stop;
            k++;
          }
          if (k > at) ids.push([slotIds[s], at, k - at]);
        }
        // the numbers without the gaps of what was left out
        const packed = new Uint32Array(k * 4);
        for (let i = 0; i < 4; i++) packed.set(nums.subarray(count * i, count * i + k), k * i);

        // ---- the guide channel of each channel that the guide does not know by its own id ----
        const has = new Set(ids.map(x => x[0])),
          map = [];
        for (let i = 0; i < channels.length; i++) {
          if (i % 2000 === 1999) await turn();
          const c = channels[i];
          if (has.has(c.id)) continue;
          const id = [decode(c.id)].concat(found.get(i) || []).find(x => has.has(x));
          if (id !== undefined) map.push([c.key, id]);
        }
        const text = Buffer.from(JSON.stringify({ fetchedAt: Date.now(), of, end, ids, map })),
          numbers = Buffer.from(packed.buffer),
          pad = Buffer.alloc((4 - (size % 4)) % 4),
          foot = Buffer.alloc(FOOT);
        foot.write(MARK, 0, 'latin1');
        foot.writeUInt32LE(k, 8);
        foot.writeUInt32LE(size + pad.length, 12);
        foot.writeUInt32LE(size + pad.length + numbers.length, 16);
        foot.writeUInt32LE(text.length, 20);
        for (const b of [pad, numbers, text, foot]) if (b.length) await save(b);
        const f = fd;
        fd = -1;
        fs.closeSync(f);
        fs.renameSync(tmp, file);
        const g = open(file);
        if (!g) throw new Error('the guide could not be saved');
        return Object.assign(g, { whole: !unfinished && /<\/tv\s*>\s*$/.test(tail.replace(/<!--[^]*?-->\s*$/, '')) });
      } catch (e) {
        drop();
        throw e;
      }
    },
  };
}

function open(file, strict) {
  let fd = -1;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size,
      foot = Buffer.alloc(FOOT);
    const get = (b, at) => {
      if (b.length && fs.readSync(fd, b, 0, b.length, at) !== b.length) throw new Error('short');
      return b;
    };
    if (size < FOOT || get(foot, size - FOOT).toString('latin1', 0, 8) !== MARK) throw new Error('not a guide');
    const count = foot.readUInt32LE(8),
      at = foot.readUInt32LE(12),
      textAt = foot.readUInt32LE(16),
      textLen = foot.readUInt32LE(20);
    if (at + count * 16 !== textAt || textAt + textLen + FOOT !== size) throw new Error('damaged');
    const raw = new ArrayBuffer(count * 16);
    get(Buffer.from(raw), at);
    const x = JSON.parse(get(Buffer.alloc(textLen), textAt).toString('utf8')),
      col = i => new Uint32Array(raw, count * 4 * i, count),
      starts = col(0),
      stops = col(1),
      places = col(2),
      lengths = col(3),
      ids = new Map(x.ids.map(i => [i[0], [i[1], i[2]]])),
      map = new Map(x.map);
    // the programmes from a to b as JSON; those that lie together are read at once
    const rows = (a, b) => {
      const out = [];
      for (let i = a; i < b; ) {
        let j = i + 1,
          len = lengths[i];
        while (j < b && places[j] === places[i] + len) len += lengths[j++];
        const t = get(Buffer.alloc(len), places[i]);
        for (let p = 0; i < j; p += lengths[i++])
          out.push('[' + starts[i] + ',' + stops[i] + ',' + t.toString('utf8', p, p + lengths[i]) + ']');
      }
      return out;
    };
    // the first programme of a channel that has not ended, and where its programmes end
    const at_ = (id, now) => {
      const r = ids.get(id);
      if (!r) return null;
      let i = r[0];
      const end = r[0] + r[1];
      while (i < end && stops[i] <= now) i++;
      return i < end ? [i, end] : null;
    };
    const guard = fn => {
      try {
        return fn();
      } catch (_) {
        return ''; // the file is gone or cut: no programme, never an error
      }
    };
    return {
      fetchedAt: x.fetchedAt,
      count,
      of: x.of,
      whole: true,
      idOf: c => (ids.has(c.id) ? c.id : map.get(c.key) || c.id),
      now: (id, now) =>
        guard(() => {
          const r = at_(id, now);
          if (!r) return '';
          const t = rows(r[0], Math.min(r[0] + 2, r[1])),
            on = starts[r[0]] <= now;
          return '{"now":' + ((on && t[0]) || 'null') + ',"next":' + (t[on ? 1 : 0] || 'null') + '}';
        }),
      list: (id, now, n) =>
        guard(() => {
          const r = at_(id, now);
          return r ? '[' + rows(r[0], Math.min(r[0] + n, r[1])).join(',') + ']' : '';
        }),
      over: now => count > 0 && x.end <= now,
      close() {
        // at once: a file that is deleted next gives its room back only when nobody has it open
        try {
          if (fd >= 0) fs.closeSync(fd);
        } catch (_) {}
        fd = -1;
      },
    };
  } catch (e) {
    if (fd >= 0) fs.closeSync(fd);
    if (strict && e.code && e.code !== 'ENOENT') throw e;
    return null;
  }
}

module.exports = { read, open, decode, xmltvTime, attr };
