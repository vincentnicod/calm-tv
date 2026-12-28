// The short-lived server for the page a phone shows while Live TV is set up (helper/livepage.js is what it shows). It is open to the home
// network, so it trusts nothing:
// - every request carries the code the TV shows; the fifth wrong one closes the page, also for what is already on its way;
// - only this page may ask: the Host is an address in numbers (a name could be another site's, pointed at the TV; localhost never is) and the Origin is the page's;
// - ten connections, small bodies, short times.
// It lasts ten minutes, longer while the phone is in use (30 at most): a new code never cuts off somebody who is typing.
//   create({port, start(), connect(body, hold, lang), save(found, ids), closed()}) -> {open(), close(), info()}
// start gives what a returning phone sees; connect reads what was typed and resolves with {reply, …}; save keeps the choice of categories and
// returns what is wrong with it, or ''; closed is told that the page is gone.
const http = require('http');
const nc = require('./netcompat'),
  fetch = require('./fetch'),
  web = require('./web'),
  phone = require('./livepage');

const LIFE = 10 * 60 * 1000,
  LONGEST = 30 * 60 * 1000,
  IN_USE = 3 * 60 * 1000, // the phone did something this short ago
  TRIES = 5,
  QUIET = 15000, // a connection on which nothing happens
  WORK = 130000; // connect() asks the provider: as long as the page waits, and a little
const HOST = /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:.]+\])(?::\d+)?$/i;
const SAFE = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'same-origin',
  'content-security-policy':
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

// the body as an object, or null when it is not one, too large or too slow
function read(req, max) {
  return new Promise(resolve => {
    const b = [];
    let n = 0;
    const end = v => {
      clearTimeout(timer);
      resolve(v);
    };
    const timer = setTimeout(() => {
      end(null);
      req.destroy();
    }, 10000);
    req.on('data', c => {
      n += c.length;
      if (n <= max) return b.push(c);
      end(null);
      req.destroy();
    });
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(b).toString('utf8'));
        end(v && typeof v === 'object' && !Array.isArray(v) ? v : null);
      } catch (_) {
        end(null);
      }
    });
    req.on('error', () => end(null));
    req.on('close', () => end(null));
  });
}

function create(o) {
  /** @type {any} */
  let page = null;

  // Nothing more is answered. The connections are cut; the one (mine) that carries the last answer only once that is out.
  function shut(p, last, mine) {
    if (p.over) return;
    p.over = true;
    clearTimeout(p.timer);
    p.hold.stop();
    if (page === p) page = null;
    o.closed();
    try {
      p.srv.close();
    } catch (_) {}
    for (const s of p.socks) if (s !== mine) s.destroy();
    if (!mine) return;
    last.on('finish', () => mine.end());
    setTimeout(() => mine.destroy(), 2000).unref();
  }
  // the phone was used: the page stays, up to its longest life
  function used(p) {
    const now = Date.now();
    p.used = now;
    p.until = Math.min(p.born + LONGEST, Math.max(p.until, now + LIFE));
    clearTimeout(p.timer);
    p.timer = setTimeout(() => shut(p), p.until - now);
  }

  async function answer(p, req, res) {
    const send = (c, body) => {
      const html = typeof body === 'string';
      res.writeHead(c, Object.assign({ 'content-type': html ? 'text/html; charset=utf-8' : 'application/json' }, SAFE));
      res.end(html ? body : JSON.stringify(body));
    };
    if (p.over) return; // what was sent before the page closed is not answered: its connection is being cut
    const host = String(req.headers.host || ''),
      origin = req.headers.origin,
      u = String(req.url).split('?')[0],
      lang = req.headers['accept-language'];
    if (!HOST.test(host) || (origin !== undefined && origin !== 'http://' + host)) return send(403, { error: 'Not from here.' });
    if (req.method === 'GET') return u === '/' ? send(200, phone.html(lang)) : send(404, {});
    if (req.method !== 'POST') return send(404, {});
    const b = (await read(req, u === '/bouquet' ? 1 << 19 : 1 << 14)) || {};
    if (p.over) return; // more codes on connections that were already open
    if (Date.now() > p.until) return shut(p); // a TV that slept: its timers are late
    if ((typeof b.code !== 'string' && typeof b.code !== 'number') || String(b.code).replace(/\D/g, '') !== p.code) {
      if (++p.bad < TRIES) return send(403, { error: 'Wrong code.' });
      shut(p, res, req.socket);
      return send(403, { error: 'Too many wrong codes. Show a new code on the TV.', closed: true });
    }
    used(p);
    if (u === '/alive') return send(200, {}); // somebody is typing
    if (u === '/start') return send(200, o.start());
    if (u === '/connect') {
      // one at a time: a phone that asks again no longer waits for the first answer
      p.hold.stop();
      const hold = (p.hold = fetch.hold());
      req.socket.setTimeout(WORK);
      try {
        const found = await o.connect(b, hold, lang);
        if (p.over || hold.stopped) return;
        p.found = found;
        used(p);
        return send(200, found.reply);
      } catch (e) {
        if (p.over) return;
        return send(400, { error: e.message });
      } finally {
        req.socket.setTimeout(QUIET);
      }
    }
    if (u === '/bouquet') {
      const error = o.save(
        p.found,
        Array.isArray(b.on) ? b.on.filter(x => typeof x === 'string' || typeof x === 'number').map(String) : []
      );
      if (error) return send(400, { error });
      shut(p, res, req.socket);
      return send(200, { ok: true });
    }
    send(404, {});
  }

  function open() {
    const now = Date.now();
    // the phone is in use: the same page, with the same code
    if (page && now - page.used < IN_USE && page.until - now > 60000) return told(page, now);
    if (page) shut(page);
    const p = (page = {
      code: String(nc.randomInt(100000, 1000000)),
      url: 'http://' + web.lanIp() + ':' + o.port,
      born: now,
      used: -Infinity,
      until: now + LIFE,
      bad: 0,
      over: false,
      found: null,
      hold: fetch.hold(),
      socks: new Set(),
      timer: setTimeout(() => shut(p), LIFE),
      srv: http.createServer((req, res) => {
        res.on('error', () => {});
        answer(p, req, res).catch(() => {
          try {
            if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
            res.end('{"error":"lost"}');
          } catch (_) {}
        });
      }),
    });
    p.srv.maxConnections = 10;
    p.srv.keepAliveTimeout = 5000;
    p.srv.headersTimeout = 10000;
    p.srv.on('connection', s => {
      p.socks.add(s);
      s.setTimeout(QUIET, () => s.destroy());
      s.on('close', () => p.socks.delete(s));
    });
    // the port of the page before is free a moment after it closed
    let tries = 0;
    p.srv.on('error', (/** @type {any} */ e) => {
      if (e.code === 'EADDRINUSE' && !p.over && ++tries < 20) return setTimeout(() => p.over || p.srv.listen(o.port, '0.0.0.0'), 100);
      shut(p);
    });
    p.srv.listen(o.port, '0.0.0.0');
    return told(p, now);
  }
  const told = (p, now) => ({ url: p.url, code: p.code, seconds: Math.round((p.until - now) / 1000) });
  return { open, close: () => page && shut(page), info: () => (page ? { url: page.url, code: page.code } : null) };
}

module.exports = { create };
