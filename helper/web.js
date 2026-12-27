// Small helpers for the HTTP handlers of the service.
const http = require('http'),
  nc = require('./netcompat');
// json(res, object, status): a JSON reply
function json(res, o, code) {
  res.writeHead(code || 200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(o));
}
// the request body as JSON ({} when it is empty or not JSON); at most `max` bytes (default 1 MB), the rest is dropped
function body(req, max) {
  const limit = max || 1 << 20;
  return new Promise(resolve => {
    let b = '',
      big = false;
    req.setEncoding('utf8'); // a piece can end inside a letter
    req.on('data', c => {
      if (big) return;
      b += c;
      if (b.length > limit) big = true;
    });
    req.on('end', () => {
      if (big) return resolve({});
      try {
        resolve(JSON.parse(b || '{}'));
      } catch (_) {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}
// the bytes of a request, or null when there are more than `max` or it stops
function bytes(req, max) {
  return new Promise(resolve => {
    let size = 0;
    const parts = [];
    req.on('data', c => {
      size += c.length;
      if (size <= max) parts.push(c);
    });
    req.on('end', () => resolve(size <= max ? Buffer.concat(parts) : null));
    req.on('error', () => resolve(null));
    req.on('aborted', () => resolve(null));
  });
}
const notFound = res => {
  res.writeHead(404);
  res.end();
};
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// the TV's address on the local network (for the short-lived pages: Live TV pairing, the notification token, Share log)
function lanIp() {
  const n = require('os').networkInterfaces();
  for (const k of Object.keys(n)) for (const a of n[k]) if (a.family === 'IPv4' && !a.internal) return a.address;
  return '';
}
// what the short-lived pages say when the disk is full or cannot be written
const NOT_SAVED = 'The TV could not save this. Its storage may be full. Nothing was changed.';
const PAGE_MS = 10 * 60 * 1000,
  WRONG = 5;
/**
 * The setup page of Live TV and of the VPN: on the home network for ten minutes, with a code shown on the TV. It ends with the form that was
 * taken, the fifth wrong code, close() or the time. A browser keeps its connection, and many requests can come in one piece, so closing the
 * server is not enough: from then on every request is refused, and the connections are cut.
 * @param {{port: number, path: string, max: number, page: (msg: string, done: boolean) => string, save: (form: any) => string, ended: () => void}} o
 *   save takes the form, returns what to say, and throws why it does not
 */
function setupPage(o) {
  const code = String(nc.randomInt(100000, 1000000)),
    until = Date.now() + PAGE_MS,
    sockets = new Set();
  let over = false,
    wrong = 0;
  const cut = (but = null) => sockets.forEach(s => s !== but && s.destroy());
  // last: the connection with an answer on its way, which gets two seconds
  function end(last = null) {
    if (over) return;
    over = true;
    clearTimeout(timer);
    try {
      srv.close();
    } catch (_) {}
    cut(last);
    if (last) setTimeout(() => cut(), 2000);
    o.ended();
  }
  // a TV that slept has a timer that comes too late
  const closed = () => {
    if (Date.now() >= until) end();
    return over;
  };
  const srv = http.createServer((req, res) => {
    const send = (c, html) => {
      res.writeHead(c, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(html);
    };
    const refuse = () => send(403, 'This page is closed.');
    if (closed()) return refuse();
    if (req.method === 'GET') return send(200, o.page('', false));
    if (req.method !== 'POST' || req.url !== o.path) return send(404, o.page('Not found', false));
    let b = '';
    req.setEncoding('utf8'); // letters whole
    req.on('data', c => {
      b += c;
      if (b.length > o.max) req.destroy();
    });
    req.on('end', () => {
      if (closed()) return refuse();
      const f = new nc.URLSearchParams(b);
      if (f.get('code') !== code) {
        if (++wrong >= WRONG) end(req.socket);
        return send(403, o.page('Wrong code.', false));
      }
      let said = '';
      try {
        said = o.save(f);
      } catch (e) {
        if (!e.code) return send(400, o.page(String(e.message || e), false));
        // from the disk, not from the form
        console.error('the form of the setup page could not be saved: ' + e.code);
        return send(500, o.page(NOT_SAVED, false));
      }
      end(req.socket);
      send(200, o.page(said, true));
    });
  });
  srv.on('connection', s => {
    sockets.add(s);
    s.once('close', () => sockets.delete(s));
  });
  srv.on('error', () => end());
  const timer = setTimeout(() => end(), PAGE_MS);
  srv.listen(o.port, '0.0.0.0');
  return { code, url: 'http://' + lanIp() + ':' + o.port, seconds: PAGE_MS / 1000, close: () => end() };
}
module.exports = { json, body, notFound, esc, lanIp, bytes, setupPage, NOT_SAVED };
