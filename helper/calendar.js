// A calendar for the native Home's dashboard: the coming days from the secret address (ICS) that Google, Apple, Outlook or Nextcloud give for
// a calendar. Only when somebody entered it on a paired device (phone.js, permission "settings"). Whoever has the address can read the
// calendar, so it is kept like a password: in native/calendar.json for root only, not in the settings, their files or copies, not in the
// log, and never sent back to a device. The events stay in memory (widgets.js, private).
//   about()  -> null | {host, titles}      set({address, titles} | null)      load() -> {events, titles}
// An event: {start, end, title} in seconds since 1970; local: true when the times are the clock's own (all-day events, times without a
// zone, and zones this Node does not know, which then are taken for the TV's own); day: true for all day.
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto');
const P = require('./paths'),
  store = require('./store'),
  { URL } = require('./netcompat');
const FILE = () => path.join(P.NATIVE, 'calendar.json');
const DAY = 86400,
  AHEAD = 14, // days
  MOST = 12, // events
  LIMIT = 6 * 1024 * 1024;

// {address, titles} as it is kept, or null when it is no address of a calendar
function checked(b) {
  const text = String((b && b.address) || '').trim();
  if (!text || text.length > 2000 || /[\s\u0000-\u001f\u007f]/.test(text)) return null;
  let u;
  try {
    u = new URL(text.replace(/^webcals?:/i, 'https:'));
  } catch (_) {
    return null;
  }
  if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) return null;
  return { address: u.toString(), titles: b.titles !== false };
}

// ---- dates: days since 1970, and times as seconds "on the wall" (as if the zone were UTC) ----
const dayOf = (y, m, d) => Math.floor(Date.UTC(y, m - 1, d) / 1000 / DAY);
const parts = day => {
  const d = new Date(day * DAY * 1000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: d.getUTCDay() };
};
const lastOf = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const formats = {};
// seconds ahead of UTC in a zone, or null for one that Node does not know (or a Node without zones)
function ahead(zone, at) {
  if (formats[zone] === undefined) {
    try {
      const o = { timeZone: zone, hour12: false, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' };
      formats[zone] = new Intl.DateTimeFormat('en-US', /** @type {any} */ (o));
    } catch (_) {
      formats[zone] = null;
    }
  }
  if (!formats[zone]) return null;
  const v = {};
  for (const p of formats[zone].formatToParts(new Date(at * 1000))) v[p.type] = +p.value;
  return Date.UTC(v.year, v.month - 1, v.day, v.hour % 24, v.minute) / 1000 - Math.floor(at / 60) * 60;
}
// a wall time of a zone in seconds since 1970
function real(wall, zone) {
  if (zone === 'UTC') return wall;
  let off = ahead(zone, wall);
  if (off === null) return null;
  off = ahead(zone, wall - off);
  return wall - off;
}
// DTSTART and the like: {wall, zone, day}. zone null: the clock's own time
function moment(p) {
  const m = p && /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(p.value.trim());
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return null;
  const wall = dayOf(+m[1], +m[2], +m[3]) * DAY + (+m[4] || 0) * 3600 + (+m[5] || 0) * 60;
  if (m[4] === undefined) return { wall, zone: null, day: true };
  const zone = m[7] ? 'UTC' : (p.with.TZID || '').replace(/^"|"$/g, '') || null;
  return { wall, zone: zone && (zone === 'UTC' || ahead(zone, wall) !== null) ? zone : null, day: false };
}
const at = m => (m.zone ? real(m.wall, m.zone) : m.wall);
function duration(text) {
  const m = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(text || '').trim());
  return m ? (+m[1] || 0) * 7 * DAY + (+m[2] || 0) * DAY + (+m[3] || 0) * 3600 + (+m[4] || 0) * 60 + (+m[5] || 0) : null;
}

// ---- repeats ----
const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const KNOWN = ['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS', 'WKST'];
// the rule as an object, or null when it has something that is not worked out here (then only its first event is shown)
function rule(text, first) {
  const r = {};
  for (const p of String(text).toUpperCase().split(';')) {
    const i = p.indexOf('=');
    if (i > 0) r[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(r.FREQ) || Object.keys(r).some(k => !KNOWN.includes(k))) return null;
  const list = k => (r[k] ? r[k].split(',').map(Number) : null);
  const days = r.BYDAY ? r.BYDAY.split(',').map(x => /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(x)) : null;
  if (days && days.some(x => !x)) return null;
  const until = r.UNTIL ? moment({ value: r.UNTIL, with: {} }) : null;
  const o = {
    freq: r.FREQ,
    every: Math.max(1, parseInt(r.INTERVAL, 10) || 1),
    count: parseInt(r.COUNT, 10) || 0,
    until,
    days: days && days.map(x => ({ n: +x[1] || 0, w: DAYS.indexOf(x[2]) })),
    dates: list('BYMONTHDAY'),
    months: list('BYMONTH'),
    pos: list('BYSETPOS'),
    week: Math.max(0, DAYS.indexOf(r.WKST || 'MO')),
    first,
  };
  // the nth weekday of a whole year, or places within something else than a month: rare
  if (o.freq === 'YEARLY' && !o.months && ((o.days && o.days.some(d => d.n)) || o.dates)) return null;
  if (o.pos && o.freq !== 'MONTHLY') return null;
  return o;
}
function inMonth(r, p) {
  const last = lastOf(p.y, p.m),
    from = parts(r.first);
  if (r.dates && !r.dates.some(d => (d > 0 ? d === p.d : last + 1 + d === p.d))) return false;
  if (r.days)
    return r.days.some(d => d.w === p.w && (!d.n || (d.n > 0 ? Math.ceil(p.d / 7) === d.n : Math.ceil((last + 1 - p.d) / 7) === -d.n)));
  return !!r.dates || p.d === from.d;
}
// does the rule fall on this day?
function falls(r, day) {
  const p = parts(day),
    from = parts(r.first);
  if (r.months && !r.months.includes(p.m)) return false;
  if (r.freq === 'DAILY')
    return (
      (day - r.first) % r.every === 0 &&
      (!r.days || r.days.some(d => d.w === p.w)) &&
      (!r.dates || r.dates.some(d => (d > 0 ? d === p.d : lastOf(p.y, p.m) + 1 + d === p.d)))
    );
  if (r.freq === 'WEEKLY') {
    // 1970 began on a Thursday; weeks are counted from the day the rule's week starts
    const week = d => Math.floor((d + 4 - r.week) / 7);
    return (week(day) - week(r.first)) % r.every === 0 && (r.days ? r.days.some(d => d.w === p.w) : p.w === from.w);
  }
  if (r.freq === 'YEARLY') return (p.y - from.y) % r.every === 0 && (!!r.months || p.m === from.m) && inMonth(r, p);
  if (((p.y - from.y) * 12 + p.m - from.m) % r.every !== 0 || !inMonth(r, p)) return false;
  if (!r.pos) return true;
  const all = [];
  for (let d = 1, first = day - p.d + 1; d <= lastOf(p.y, p.m); d++) if (inMonth(r, parts(first + d - 1))) all.push(d);
  return r.pos.some(n => all[n > 0 ? n - 1 : all.length + n] === p.d);
}

// ---- the file ----
// "NAME;PARAM=x:value" -> {name, with, value}
function property(line) {
  const m = /^([A-Za-z0-9-]+)((?:;[A-Za-z0-9-]+=(?:"[^"]*"|[^";:]*)(?:,(?:"[^"]*"|[^";:]*))*)*):([^]*)$/.exec(line);
  if (!m) return null;
  const extra = {};
  for (const p of m[2].match(/;[A-Za-z0-9-]+=(?:"[^"]*"|[^";:]*)/g) || [])
    extra[p.slice(1, p.indexOf('=')).toUpperCase()] = p.slice(p.indexOf('=') + 1);
  return { name: m[1].toUpperCase(), with: extra, value: m[3] };
}
const plain = v =>
  v
    .replace(/\\([nN,;\\])/g, (_, c) => (c === 'n' || c === 'N' ? ' ' : c))
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]+/g, ' ')
    .trim()
    .slice(0, 120);
const WANTED = /^(?:DTSTART|DTEND|DURATION|SUMMARY|RRULE|RDATE|EXDATE|RECURRENCE-ID|UID|STATUS|CLASS)[;:]/i;
function event(text) {
  const e = { without: [], also: [] };
  let inner = 0;
  for (const line of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    // an alarm in the event has properties of its own
    if (/^BEGIN:/i.test(line)) inner++;
    else if (/^END:/i.test(line)) inner--;
    if (inner || !WANTED.test(line)) continue;
    const p = property(line);
    if (!p) continue;
    if (p.name === 'EXDATE' || p.name === 'RDATE') {
      const list = p.name === 'EXDATE' ? e.without : e.also;
      for (const value of p.value.split(',').slice(0, 1000)) {
        const m = moment({ value, with: p.with });
        if (m) list.push(m);
      }
    } else e[p.name] = p;
  }
  return e;
}
/** @param {string} text @param {number} now seconds since 1970 @param {number} [shift] the TV's seconds ahead of UTC */
async function read(text, now, shift) {
  if (!/^\s*\ufeff?BEGIN:VCALENDAR/i.test(text)) throw new Error('not a calendar');
  const mine = now + (shift || 0); // the clock's own time, for what has no zone
  const all = [],
    moved = {}; // {<uid>: [moments that have an event of their own]}
  for (let i = 0, n = 0; (i = text.indexOf('BEGIN:VEVENT', i)) >= 0; n++) {
    const end = text.indexOf('END:VEVENT', i);
    if (end < 0) break;
    const e = event(text.slice(i + 12, end));
    i = end;
    if (n % 300 === 299) await new Promise(r => setImmediate(r)); // the service keeps answering
    const start = moment(e.DTSTART);
    if (!start) continue;
    const uid = e.UID ? e.UID.value : '';
    const other = moment(e['RECURRENCE-ID']);
    if (other) (moved[uid] = moved[uid] || []).push(at(other));
    if (e.STATUS && /^CANCELLED$/i.test(e.STATUS.value.trim())) continue;
    const stop = moment(e.DTEND);
    let long = stop ? /** @type {number} */ (at(stop)) - /** @type {number} */ (at(start)) : e.DURATION ? duration(e.DURATION.value) : null;
    if (long === null || long < 0) long = start.day ? DAY : 0;
    const local = !start.zone,
      from = local ? mine : now,
      first = Math.floor(start.wall / DAY);
    const r = e.RRULE && !other ? rule(e.RRULE.value, first) : null;
    // the days that can matter, one more on each side for the zones
    const low = Math.floor((from - long) / DAY) - 1,
      high = Math.floor(from / DAY) + AHEAD + 1;
    if (!r && !e.also.length && (first < low || first > high)) continue;
    const secret = e.CLASS && /^(PRIVATE|CONFIDENTIAL)$/i.test(e.CLASS.value.trim());
    all.push({
      uid,
      start,
      long,
      local,
      from,
      first,
      r,
      low,
      high,
      other: !!other,
      e,
      title: secret || !e.SUMMARY ? '' : plain(e.SUMMARY.value),
    });
  }
  const out = [];
  for (const x of all) {
    const gone = x.e.without.map(at).concat((!x.other && moved[x.uid]) || []);
    const add = m => {
      const t = at(m);
      if (t + x.long <= x.from && !(x.long === 0 && t >= x.from)) return;
      if (t > x.from + AHEAD * DAY || gone.includes(t)) return;
      const o = /** @type {any} */ ({ start: t, end: t + x.long, title: x.title });
      if (x.local) o.local = true;
      if (x.start.day) o.day = true;
      out.push(o);
    };
    const wall = day => ({ wall: day * DAY + (x.start.wall % DAY), zone: x.start.zone, day: x.start.day });
    if (!x.r) add(x.start);
    else {
      // a rule with a number of times is counted from its start, at most a hundred years; all others only in the days shown
      const r = x.r;
      let left = r.count || Infinity;
      for (let day = r.count ? x.first : Math.max(x.first, x.low); day <= x.high && left > 0 && day - x.first < 36525; day++) {
        if (day !== x.first && !falls(r, day)) continue;
        const m = wall(day);
        if (
          r.until &&
          (r.until.day || !m.zone ? m.wall > r.until.wall + (r.until.day ? DAY - 1 : 0) : at(m) > /** @type {number} */ (at(r.until)))
        )
          break;
        left--;
        if (day >= x.low) add(m);
      }
    }
    for (const m of x.e.also) add(m);
  }
  // compared by the clock's own time
  const key = o => (o.local ? o.start : o.start + (shift || 0));
  out.sort((a, b) => key(a) - key(b) || (a.day ? -1 : 0) - (b.day ? -1 : 0) || (a.title < b.title ? -1 : 1));
  return out.slice(0, MOST);
}

function create(ctx) {
  const get = (ctx && ctx.read) || require('./fetch').read,
    now = (ctx && ctx.now) || Date.now;
  function kept() {
    try {
      return checked(JSON.parse(fs.readFileSync(FILE(), 'utf8')));
    } catch (_) {
      return null;
    }
  }
  // what a device is told: whose calendar, never the address
  function about() {
    const c = kept();
    return c ? { host: new URL(c.address).hostname, titles: c.titles } : null;
  }
  // null: forget it. No address keeps the one that is there
  function set(b) {
    if (b === null) {
      try {
        fs.unlinkSync(FILE());
      } catch (e) {
        if (e.code !== 'ENOENT') return { error: 'space' };
      }
      return { ok: true, calendar: null };
    }
    const old = kept();
    const c = checked(old && !b.address ? { address: old.address, titles: b.titles } : b);
    if (!c) return { error: 'calendar' };
    try {
      if (!fs.existsSync(P.NATIVE)) fs.mkdirSync(P.NATIVE, 0o700);
      store.write(FILE(), JSON.stringify(c));
    } catch (_) {
      return { error: 'space' };
    }
    return { ok: true, calendar: about() };
  }
  // changes with the settings and says nothing about them; null without a calendar
  function key() {
    const c = kept();
    return c ? crypto.createHash('sha256').update(JSON.stringify(c)).digest('hex').slice(0, 16) : null;
  }
  async function load() {
    const c = kept();
    if (!c) throw new Error('no calendar');
    const r = await get(c.address, {
      allowHttp: false,
      refuseLocal: true,
      maxBytes: LIMIT,
      totalMs: 14000,
      idleMs: 10000,
      unzip: 'sniff',
      quiet: true,
    });
    const at = Math.floor(now() / 1000);
    const events = await read(r.body.toString('utf8'), at, -new Date(at * 1000).getTimezoneOffset() * 60);
    return { titles: c.titles, events: c.titles ? events : events.map(e => Object.assign({}, e, { title: '' })) };
  }
  return { about, set, key, load };
}

module.exports = { create, checked, read, rule, falls };
