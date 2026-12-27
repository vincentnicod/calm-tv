// The service's one HTTP(S) client: updates, themes, playlists and guides, pictures for notifications, voice models, Home Assistant.
// Everything a download can do wrong on a TV is handled here once: redirects, plain http where it is not allowed, a connection that
// drops after the headers (Node emits 'aborted' on the response, not an error), a server that never answers, a file that is too
// large, and gzip (announced by the server or only recognisable by its first bytes, an address ending in .gz).
//   read(url, opts)          -> {status, headers, body: Buffer, url}
//   pieces(url, opts, take)  -> {status, headers, url} at the end of the body. take(piece) gets it as it comes, for what is too large to
//                               keep: the next piece waits for a promise it returns, and an error it throws ends the download
//   toFile(url, file, opts)  -> {sha256} of what was written. It has no limit of its own: neither totalMs nor maxBytes
// Options: headers, method, body (sent as is, or JSON for an object), idleMs (no data for this long: 'timed out', default 20 s),
// totalMs (the whole request, default none), maxBytes, redirects (how many to follow, default 5; never for a POST), allowHttp
// (default true), insecure (accept any TLS certificate), refuseLocal (refuse addresses of the TV itself), anyStatus (resolve with
// any status instead of rejecting what is not 200), statusText(status) for the message of a refused status, unzip: 'header'
// (default) or 'sniff' (also unpack a body that starts like gzip), quiet (the path is a secret: only the host is noted for the report). Errors carry .code: url, http, local, redirects, status (with
// .status), lost, timeout, big.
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

function pieces(url, opts, take) {
  const o = opts || {};
  const now = { req: null, over: false };
  let conn = null,
    body = null;
  const work = connect(url, o, now)
    .then(c => {
      conn = c;
      return bodyOf(c.res, o);
    })
    .then(
      s =>
        new Promise((resolve, reject) => {
          body = s;
          let n = 0,
            ended = false;
          const stop = e => {
            now.over = true;
            reject(e);
          };
          s.on('data', chunk => {
            if (now.over) return;
            n += chunk.length;
            if (o.maxBytes && n > o.maxBytes) return stop(fail(o.bigText || 'the file is too large', 'big'));
            let wait;
            try {
              wait = take(chunk);
            } catch (e) {
              return stop(e);
            }
            if (!wait) return;
            s.pause();
            wait.then(() => s.resume(), stop);
          });
          s.on('end', () => {
            ended = true;
            resolve({ status: conn.res.statusCode, headers: conn.res.headers, url: conn.url });
          });
          s.on('error', stop);
          s.on('close', () => {
            if (!ended) stop(fail('the connection was closed', 'lost'));
          });
          s.resume(); // bodyOf stopped it to look at its first bytes
        })
    );
  return within(work, o.totalMs, o.totalText).catch(e => {
    now.over = true;
    // both: what is unpacked goes on after its download has ended
    if (body) body.destroy();
    if (now.req) now.req.destroy();
    throw e;
  });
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

module.exports = { read, pieces, toFile, within, fail };
