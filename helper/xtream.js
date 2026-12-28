// An IPTV provider's own API ("Xtream codes": a server, a user name and a password): is the login right, which categories are there, and the
// channels of the categories that were chosen. All of it is player_api.php on the provider's server. Replies differ from server to server, so
// every field is optional here: what cannot be read is skipped, never fatal. The login is in no message and no log.
// Only text and numbers are taken from a reply: anything else in a field counts as empty.
//   split(text)                      -> {server, user, pass} from a whole link (…/get.php?username=…&password=…), or null;
//                                       guess: true when it only looks like the address of a channel (http://host/user/password/12)
//   server(text)                     -> the server's address, cleaned: "http://host:port", or ''
//   login(account, hold)             -> {until, max, active, offset}; throws an Error whose message says what is wrong, in words
//   categories(account, hold)        -> [{id, name}]
//   channels(account, cats, add, o)  -> calls add(channel, address) for every channel of those categories. o.hold; o.partial: a category that
//                                       cannot be read is left out instead of ending it all. Resolves how many were left out
//   guideUrl(account)                -> the provider's guide (XMLTV)
// hold (fetch.hold()) ends the request when its answer is no longer wanted.
const nc = require('./netcompat'),
  { URL } = nc;
const fetch = require('./fetch');

// what the phone page and the TV show; both translate these sentences (helper/livepage.js, app/src/js/clock.js)
const SAY = {
  address: 'The provider’s address does not answer.',
  other: 'That address answers, but not as an IPTV provider.',
  login: 'The provider refused this user name and password.',
  expired: 'The subscription has ended.',
  blocked: 'The provider has blocked this account.',
};
const fail = code => {
  const e = /** @type {Error & {code?: string}} */ (new Error(SAY[code]));
  e.code = code;
  return e;
};

function server(text) {
  let s = String(text || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  try {
    const u = new URL(s);
    // a folder before the script is kept (http://host/panel/get.php), the script itself is not
    const dir = u.pathname.replace(/\/[^/]*\.php$/i, '').replace(/\/+$/, '');
    return /[^.]/.test(u.hostname) ? u.protocol + '//' + u.host + dir : '';
  } catch (_) {
    return '';
  }
}
function split(text) {
  try {
    const s = String(text || '').trim(),
      u = new URL(/^https?:\/\//i.test(s) ? s : 'http://' + s),
      user = u.searchParams.get('username'),
      pass = u.searchParams.get('password');
    if (user && pass) return { server: server(s), user, pass };
    // the address of one channel: http://host/live/user/password/12.ts, or http://host/user/password/12
    const m = /^(.*)\/(?:live|movie|series)\/([^/]+)\/([^/]+)\/[^/]+$/.exec(u.pathname),
      g = m ? null : /^()\/([^/]+)\/([^/]+)\/\d+(?:\.ts)?$/.exec(u.pathname),
      x = m || g;
    if (x) {
      const a = { server: u.protocol + '//' + u.host + x[1], user: decodeURIComponent(x[2]), pass: decodeURIComponent(x[3]) };
      return g ? Object.assign(a, { guess: true }) : a;
    }
  } catch (_) {}
  return null;
}

const enc = encodeURIComponent;
const query = a => '?username=' + enc(a.user) + '&password=' + enc(a.pass);
const HEADERS = { 'user-agent': 'calmtv-live', 'accept-encoding': 'gzip', accept: 'application/json' };
const address = (a, action, more) => a.server + '/player_api.php' + query(a) + (action ? '&action=' + action : '') + (more || '');
// a request's own message can hold the address: only its kind is passed on, as one of SAY
function said(e) {
  if (e.code === 'stopped' || SAY[e.code]) return e;
  if (e.code !== 'status') return fail('address');
  return fail(e.status === 401 || e.status === 403 ? 'login' : e.status >= 500 ? 'address' : 'other');
}
async function ask(a, action, hold) {
  let r;
  try {
    r = await fetch.read(address(a, action), { headers: HEADERS, idleMs: 20000, totalMs: 60000, maxBytes: 8 << 20, hold });
  } catch (e) {
    throw said(e);
  }
  try {
    return JSON.parse(r.body.toString('utf8'));
  } catch (_) {
    throw fail('other');
  }
}

// The entries of a JSON list, one by one while it arrives: a provider that sends its whole catalogue is never in memory.
// Anything but a list is an error; so is a list that is cut.
const MAX_ENTRY = 1 << 18;
function entries(fn) {
  let carry = Buffer.alloc(0),
    state = 0; // 0 before the list, 1 in it, 2 after it
  // the place after the entry that starts at i, or -1 when it goes on in the next piece
  const after = (s, i) => {
    let depth = 0;
    for (; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c === 34) {
        // a text: up to the next quote that has no backslash before it
        for (;;) {
          i = s.indexOf('"', i + 1);
          if (i < 0) return -1;
          let b = i;
          while (s.charCodeAt(b - 1) === 92) b--;
          if (((i - b) & 1) === 0) break;
        }
        if (!depth) return i + 1;
      } else if (c === 123 || c === 91) depth++;
      else if ((c === 125 || c === 93) && --depth <= 0) return i + 1;
    }
    return -1;
  };
  return {
    write(piece) {
      if (state === 2) return;
      const buf = carry.length ? Buffer.concat([carry, piece]) : piece,
        s = buf.toString('latin1'); // one byte per letter: the same places as in buf
      let p = 0;
      for (; p < s.length; p++) {
        const c = s.charCodeAt(p);
        if (c <= 32 || c === 44) continue;
        if (state === 0) {
          if (c === 0xef || c === 0xbb || c === 0xbf) continue; // a byte order mark
          if (c !== 91) throw fail(/"auth"\s*:\s*"?0/.test(s.slice(p, p + 2000)) ? 'login' : 'other');
          state = 1;
        } else if (c === 93) {
          state = 2;
          break;
        } else if (c === 123 || c === 91 || c === 34) {
          const end = after(s, p);
          if (end < 0) {
            if (s.length - p > MAX_ENTRY) throw fail('other');
            break;
          }
          if (c === 123) {
            let o;
            try {
              o = JSON.parse(buf.toString('utf8', p, end));
            } catch (_) {
              throw fail('other');
            }
            fn(o);
          }
          p = end - 1;
        } else if (!/[-+.\w]/.test(s[p])) throw fail('other'); // a number, true, false or null is passed over
      }
      carry = state === 2 ? Buffer.alloc(0) : Buffer.from(buf.slice(p));
    },
    end() {
      if (state !== 2) throw fail('other');
    },
  };
}

// text of a reply: a string, or a number written out
const str = v => (typeof v === 'string' ? v : typeof v === 'number' && isFinite(v) ? String(v) : '');
const num = v => (str(v).trim() && isFinite(+v) ? +v : 0);
async function login(a, hold) {
  const x = await ask(a, '', hold),
    u = x && x.user_info,
    s = (x && x.server_info) || {};
  if (!u || typeof u !== 'object' || Array.isArray(u)) throw fail('other');
  if (str(u.auth) === '0' || u.auth === false) throw fail('login');
  const until = num(u.exp_date),
    state = str(u.status).toLowerCase();
  if (state === 'expired' || (until && until * 1000 < Date.now())) throw fail('expired');
  if (state === 'banned' || state === 'disabled') throw fail('blocked');
  // the server's clock as it writes it, against its timestamp: its time zone (replay addresses are in the server's time)
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)/.exec(str(s.time_now)),
    ts = num(s.timestamp_now);
  const offset = m && ts ? Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 1000 - ts) / 900) * 900 : 0;
  return { until, max: num(u.max_connections), active: num(u.active_cons), offset };
}

async function categories(a, hold) {
  const x = await ask(a, 'get_live_categories', hold),
    seen = new Set();
  if (!Array.isArray(x)) throw fail('other');
  return x
    .map(c => c || {})
    .map(c => ({ id: str(c.category_id), name: str(c.category_name).trim() }))
    .filter(c => c.id && c.name && !seen.has(c.id) && seen.add(c.id));
}

async function channels(a, cats, add, opts) {
  const o = opts || {},
    wanted = new Map(cats.map(c => [c.id, c.name])),
    start = a.server + '/live/' + enc(a.user) + '/' + enc(a.pass) + '/',
    give = async (list, id) => {
      for (let i = 0; i < list.length; i++) {
        if (i % 250 === 249) await fetch.turn();
        add(Object.assign({ group: wanted.get(id) }, list[i]), start + list[i].key.slice(1) + '.ts');
      }
    };
  let missed = 0,
    /** @type {any} */
    reason = null,
    first = ''; // the first reply in short, to see that the second one is the same
  for (let i = 0; i < cats.length; i++) {
    const id = cats[i].id,
      mine = [],
      others = new Map(), // the channels of the other wanted categories in this reply
      foreign = new Set();
    let n = 0,
      strange = 0,
      named = 0, // how many say a category at all
      sum = 0;
    const list = entries(c => {
      const nr = str(c.stream_id).trim(),
        name = str(c.name).trim();
      if (!/^[1-9]\d{0,11}$/.test(nr) || !(name || str(c.name))) return;
      n++;
      sum = (sum * 31 + +nr) % 4294967291;
      const logo = str(c.stream_icon).trim(),
        ch = { key: 'x' + nr, id: str(c.epg_channel_id).trim(), name: name || nr, logo: /^https?:\/\//i.test(logo) ? logo : '' };
      // a channel can be in several categories; one that names none is in the one that was asked for
      const cat = str(c.category_id),
        also = Array.isArray(c.category_ids) ? c.category_ids.map(str) : [];
      if (cat) named++;
      if (!cat || cat === id || also.indexOf(id) >= 0) return void mine.push(ch);
      strange++;
      foreign.add(cat);
      if (wanted.has(cat)) (others.get(cat) || others.set(cat, []).get(cat)).push(ch);
    });
    try {
      await fetch.pieces(
        address(a, 'get_live_streams', '&category_id=' + enc(id)),
        { headers: HEADERS, idleMs: 20000, totalMs: 180000, maxBytes: 200 << 20, hold: o.hold },
        list.write
      );
      list.end();
    } catch (e) {
      reason = said(e);
      if (!o.partial || reason.code === 'stopped' || reason.code === 'login') throw reason;
      missed++;
      continue;
    }
    // A server that ignores category_id sends everything each time. That is not to be believed because of a few channels of another category:
    // most of the reply must be of others, with every wanted category among them, or the reply must be the same as the first one.
    const short = n + '/' + sum,
      rest = cats.slice(i + 1),
      again = n > 0 && short === first;
    if (again && !named) break; // no category in it at all: everything is in the first category already
    await give(mine, id);
    if (strange > mine.length && (again || (foreign.size > 1 && rest.every(c => others.has(c.id))))) {
      for (const c of rest) await give(others.get(c.id) || [], c.id);
      return missed;
    }
    if (!first) first = short;
  }
  if (missed && missed === cats.length) throw reason;
  return missed;
}
const guideUrl = a => a.server + '/xmltv.php' + query(a);

module.exports = { SAY, server, split, login, categories, channels, guideUrl };
