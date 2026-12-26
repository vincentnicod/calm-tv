// The service's HTTP server on 127.0.0.1. Each feature answers the paths it lists (feature.paths, exact) or the paths that begin
// with its prefix (feature.prefix); a feature's handle(req, res, path, body) may be async, and an error in it becomes a 500 reply.
// Who may call: our own apps (local files; their requests carry Origin "null", or "file://<app id>-webos" on webOS 6) and programs
// on the TV (curl, scripts, the native Home: no Origin). A web page opened in the TV's browser has an http(s) origin and is refused, so it
// cannot drive this root service. In a sandboxed frame its origin is "null" too: pagekey.js tells it from our pages, as soon as it can
// without shutting one of them out. And a web page can give this address a name of its own, so Host has to be this TV itself.
const http = require('http');
const web = require('./web'),
  netcompat = require('./netcompat');

// "127.0.0.1" alone is what the native Home sends. A request without Host (HTTP/1.0) comes from no browser
const HOST = /^(?:(?:127\.0\.0\.1|localhost)(?::(\d+))?)?$/i;
const OUR_APPS = /^file:\/\/(com\.webos\.app\.home|com\.cleanyourtv\.(manager|picker|notify|live|calm))-webos$/;

function create(opts) {
  const features = opts.features; // a function returning the loaded features, in order
  const route = u => {
    for (const f of features()) {
      if (f.paths && f.paths.indexOf(u) >= 0) return f;
      if (f.prefix && u.indexOf(f.prefix) === 0) return f;
    }
    return null;
  };
  const told = {}; // when each kind of refusal was last written down: a page can ask thousands of times
  function refuse(res, error, who) {
    const t = netcompat.steady();
    if (!(t - told[error] < 600000)) {
      told[error] = t;
      console.log('refused ' + who + ': ' + error + ' (said once in ten minutes)');
    }
    return web.json(res, { error }, 403);
  }
  return http.createServer(async (req, res) => {
    const host = HOST.exec(req.headers.host || '');
    if (!host || (host[1] && +host[1] !== req.socket.localPort)) return refuse(res, 'host not allowed', 'a request');
    const shown = !!opts.key && opts.key.shown(req);
    let origin = req.headers.origin;
    const rawOrigin = origin;
    if (OUR_APPS.test(origin || '')) origin = 'null';
    if (origin !== undefined && origin !== 'null') {
      // which web page it was is nobody's business, which app is worth knowing: another webOS can name ours in another way
      return refuse(res, 'origin not allowed', /^file:/.test(origin) ? origin.slice(0, 80) : 'a web page');
    }
    // The question before the real request (OPTIONS) never has the key and does nothing. Our pages ask for the icons of apps as pictures,
    // which cannot have it either
    const open = shown || rawOrigin !== 'null' || req.method === 'OPTIONS' || (req.method === 'GET' && /^\/icon\//.test(req.url));
    if (!open && opts.key && !opts.key.lenient()) return refuse(res, 'key missing', 'a page that is not ours');
    // Chromium 79 (webOS 6) compares the answer with its own serialisation of a file origin, so for those origins echoing fails
    // CORS: answer * there. Only origins accepted above get this far.
    if (origin === 'null') {
      res.setHeader('Access-Control-Allow-Origin', rawOrigin === 'null' ? 'null' : '*');
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Headers', 'content-type, accept');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }
    const u = req.url.split('?')[0];
    const f = route(u);
    if (!f) return web.notFound(res);
    try {
      return await f.handle(req, res, u, web.body);
    } catch (e) {
      console.error(f.name + ': ' + u + ': ' + ((e && e.stack) || e));
      if (!res.headersSent) web.json(res, { error: String(e) }, 500);
      else res.end();
    }
  });
}

module.exports = { create };
