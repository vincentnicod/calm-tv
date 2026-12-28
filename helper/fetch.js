// The service's one HTTP(S) client: updates, themes, playlists and guides, pictures for notifications, voice models, Home Assistant.
// Everything a download can do wrong on a TV is handled here once: redirects, plain http where it is not allowed, a connection that
// drops after the headers (Node emits 'aborted' on the response, not an error), a server that never answers, a file that is too
// large, and gzip (announced by the server or only recognisable by its first bytes, an address ending in .gz).
//   read(url, opts)          -> {status, headers, body: Buffer, url}
//   pieces(url, opts, take)  -> {status, headers, url, bytes} at the end of the body. take(piece) gets it as it comes, for what is too large
//                               to keep: the next piece waits for a promise it returns, and an error it throws ends the download
//   chew(stream, opts, take) -> {bytes}: the same for a stream that is already there (a file)
//   turn()                   -> a promise for after what is waiting: cuts other long work into pieces
//   hold()                   -> given as opts.hold, its stop() ends the request at once
//   toFile(url, file, opts)  -> {sha256} of what was written. It has no limit of its own: neither totalMs nor maxBytes
// Options: headers, method, body (sent as is, or JSON for an object), idleMs (no data for this long: 'timed out', default 20 s),
// totalMs (the whole request, default none), maxBytes, redirects (how many to follow, default 5; never for a POST), allowHttp
// (default true), insecure (accept any TLS certificate), refuseLocal (refuse addresses of the TV itself), anyStatus (resolve with
// any status instead of rejecting what is not 200), statusText(status) for the message of a refused status, unzip: 'header'
// (default) or 'sniff' (also unpack a body that starts like gzip), quiet (the path is a secret: only the host is noted for the report),
// hold (read and pieces only). Errors carry .code: url, http, local, redirects, status (with .status), lost, timeout, big, stopped.
const http = require('http'),
  https = require('https'),
  zlib = require('zlib'),
  crypto = require('crypto'),
  fs = require('fs');
const nc = require('./netcompat'),
  { URL } = nc;
const diag = require('./diag');

function fail(message, code, status) {
  const e = /** @type {Error & {code?: string, status?: number}} */ (new Error(message));
  e.code = code;
  if (status) e.status = status;
  return e;
}
const LOCAL = /^(localhost|127\.|0\.0\.0\.0|\[?::1\]?$)/i;

// one request with its redirects; resolves {res, url} once a response with the wanted status has its headers. An answer that is of no use is
// closed: it may never end. now.req is the request that is on its way, for who gives up before that; with now.over no other one follows
function connect(url, o, now, hops) {
  return new Promise((resolve, reject) => {
    let u;
    if (now.over) return reject(fail('stopped', 'stopped'));
    try {
      u = new URL(String(url));
    } catch (_) {
      return reject(fail('not a valid address', 'url'));
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reject(fail('the address must start with http:// or https://', 'url'));
    if (u.protocol === 'http:' && !allowed(o.allowHttp)) return reject(fail('refusing a download over plain http', 'http'));
    if (o.refuseLocal && LOCAL.test(u.hostname)) return reject(fail('the address must not point at the TV itself', 'local'));
    let data = null;
    if (o.body !== undefined && o.body !== null)
      data = Buffer.isBuffer(o.body) ? o.body : Buffer.from(typeof o.body === 'string' ? o.body : JSON.stringify(o.body));
    const method = o.method || (data ? 'POST' : 'GET');
    const headers = Object.assign({}, o.headers || {});
    if (data) {
      if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
      headers['content-length'] = data.length;
    }
    const opts = { method, headers, timeout: o.idleMs || 20000 };
    if (o.insecure) opts.rejectUnauthorized = false;
    diag.note('request', method + ' ' + u.protocol + '//' + u.host + (o.quiet ? '/...' : u.pathname));
    const req = nc.request(u.protocol === 'https:' ? https : http, u, opts, res => {
      const st = res.statusCode;
      if (now.over) return req.destroy();
      if (st >= 300 && st < 400 && res.headers.location && method === 'GET' && o.redirects !== 0) {
        req.destroy();
        if ((hops || 0) >= (o.redirects === undefined ? 5 : o.redirects)) return reject(fail('too many redirects', 'redirects'));
        // an error thrown here would be nobody's: it would end the service
        let next;
        try {
          next = new URL(res.headers.location, u).toString();
        } catch (_) {
          return reject(fail('sent on to an address that is not valid', 'url'));
        }
        return resolve(connect(next, o, now, (hops || 0) + 1));
      }
      if (st !== 200 && !o.anyStatus) {
        req.destroy();
        return reject(fail(o.statusText ? o.statusText(st) : 'HTTP ' + st, 'status', st));
      }
      resolve({ res, url: u.toString(), req });
    });
    now.req = req;
    req.on('timeout', () => req.destroy(fail('timed out', 'timeout')));
    req.on('error', reject);
    req.end(data || undefined);
  });
}
const allowed = a => (typeof a === 'function' ? !!a() : a !== false);

// the body as a stream that ends with an error when the connection drops, unpacked when it is gzip
function bodyOf(res, o) {
  return new Promise((resolve, reject) => {
    const lost = () => fail('the connection was lost', 'lost');
    const gunzip = () => {
      const gz = res.pipe(zlib.createGunzip());
      res.on('aborted', () => gz.destroy(lost()));
      res.on('error', e => gz.destroy(e));
      return gz;
    };
    if (String(res.headers['content-encoding'] || '').toLowerCase() === 'gzip') return resolve(gunzip());
    res.on('aborted', () => res.emit('error', lost()));
    if (o.unzip !== 'sniff') return resolve(res);
    // look at the first bytes: 1f 8b is gzip. They may come one at a time: after 1f alone the next one decides
    let head = Buffer.alloc(0);
    const onErr = e => reject(e);
    res.once('error', onErr);
    // a body that ends before that: hand on a stream that has already ended, so a reader sees its end
    const onEnd = () => {
      const all = new (require('stream').PassThrough)();
      all.end(head);
      resolve(all);
    };
    const onData = piece => {
      head = Buffer.concat([head, piece]);
      if (head.length === 1 && head[0] === 0x1f) return;
      res.pause();
      res.removeListener('data', onData);
      res.removeListener('end', onEnd);
      res.removeListener('error', onErr);
      res.unshift(head);
      resolve(head[0] === 0x1f && head[1] === 0x8b ? gunzip() : res);
    };
    res.on('end', onEnd);
    res.on('data', onData);
  });
}

// a time limit for the whole request, so nothing can hang on a TV
function within(p, ms, message) {
  if (!ms) return p;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(fail(message || 'timed out', 'timeout')), ms);
    p.then(
      v => {
        clearTimeout(t);
        resolve(v);
      },
      e => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

// a request that can be ended from outside: stop() ends the one that carries it, and any that is started with it later
function hold() {
  const h = {
    stopped: false,
    /** @type {null | (() => void)} */
    undo: null,
    stop() {
      h.stopped = true;
      if (h.undo) h.undo();
    },
  };
  return h;
}
// runs work(track) with the limits of o: when the time is over or the hold is stopped, the request is destroyed, whatever it was doing
function limited(o, work) {
  const track = { req: null, body: null, over: false };
  return new Promise((resolve, reject) => {
    /** @type {any} */
    let timer = 0;
    const end = (e, v) => {
      if (track.over) return;
      track.over = true;
      clearTimeout(timer);
      if (o.hold) o.hold.undo = null;
      if (!e) return resolve(v);
      for (const x of [track.body, track.req])
        try {
          if (x) x.destroy();
        } catch (_) {}
      reject(e);
    };
    if (o.hold && o.hold.stopped) return end(fail('stopped', 'stopped'));
    if (o.hold) o.hold.undo = () => end(fail('stopped', 'stopped'));
    if (o.totalMs) timer = setTimeout(() => end(fail(o.totalText || 'timed out', 'timeout')), o.totalMs);
    work(track).then(v => end(null, v), end);
  });
}
// The pieces of a stream, one after the other. take may return a promise: the next piece waits for it. The work is cut into turns of a few
// milliseconds: in between, the service answers the remote. What take throws ends the reading.
const TURN_MS = 6;
const turn = () => new Promise(r => setImmediate(r)); // for other long work: let the rest of the service go first
function chew(s, o, take) {
  return new Promise((resolve, reject) => {
    let n = 0,
      busy = 0,
      ended = false,
      over = false,
      /** @type {any} */
      wait = null;
    const stop = e => {
      over = true;
      s.pause();
      reject(e);
    };
    const go = () => {
      wait = null;
      busy = 0;
      if (ended) resolve({ bytes: n });
      else s.resume();
    };
    s.on('data', chunk => {
      if (over) return;
      n += chunk.length;
      if (o.maxBytes && n > o.maxBytes) return stop(fail(o.bigText || 'the file is too large', 'big'));
      const t = process.hrtime();
      let p;
      try {
        p = take(chunk);
      } catch (e) {
        return stop(e);
      }
      const d = process.hrtime(t);
      busy += d[0] * 1e3 + d[1] / 1e6;
      if (p) {
        wait = p;
        s.pause();
        p.then(go, stop);
      } else if (busy > TURN_MS) {
        wait = s;
        s.pause();
        setImmediate(go);
      }
    });
    s.on('end', () => {
      ended = true;
      if (!wait) resolve({ bytes: n });
    });
    s.on('error', reject);
    s.on('close', () => {
      if (!ended) reject(fail('the connection was closed', 'lost'));
    });
    s.resume();
  });
}
function pieces(url, opts, take) {
  const o = opts || {};
  return limited(o, now =>
    connect(url, o, now).then(c =>
      bodyOf(c.res, o)
        .then(s => {
          now.body = s;
          if (now.over) s.destroy();
          return chew(s, o, chunk => (now.over ? undefined : take(chunk)));
        })
        .then(r => ({ status: c.res.statusCode, headers: c.res.headers, url: c.url, bytes: r.bytes }))
    )
  );
}

function read(url, opts) {
  const b = [];
  return pieces(url, opts, chunk => void b.push(chunk)).then(r => Object.assign(r, { body: Buffer.concat(b) }));
}

function toFile(url, file, opts) {
  const o = opts || {};
  return connect(url, o, { req: null, over: false }).then(
    c =>
      new Promise((resolve, reject) => {
        bodyOf(c.res, o).then(s => {
          const h = crypto.createHash('sha256'),
            w = fs.createWriteStream(file);
          let n = 0;
          s.on('data', chunk => {
            n += chunk.length;
            h.update(chunk);
          });
          s.on('error', e => {
            w.destroy();
            c.req.destroy(); // not gzip after all, for example
            reject(e);
          });
          s.pipe(w);
          w.on('finish', () => resolve({ sha256: h.digest('hex'), bytes: n }));
          w.on('error', e => {
            c.req.destroy(); // no room, for example: the rest is of no use
            reject(e);
          });
        }, reject);
      })
  );
}

module.exports = { read, pieces, chew, turn, hold, toFile, within, fail };
