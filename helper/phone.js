// A single, temporary Safari remote. The local manager can open pairing, cancel or revoke.
// Only the small page, a one-use QR invitation and fixed remote events are exposed on the LAN.
// No connection to a cloud, no device identifiers, credentials in config or system key injection.
const fs = require('fs'),
  path = require('path'),
  os = require('os'),
  net = require('net'),
  https = require('https'),
  crypto = require('crypto');
const web = require('./web'),
  exec = require('./exec'),
  P = require('./paths');
const PAIR_MS = 120000,
  SESSION_MS = 8 * 3600000,
  PORT = 8771;
const APP = 'luna://com.webos.applicationManager/',
  home = require('./home'),
  MANAGER = 'com.cleanyourtv.manager';
const secret = () => crypto.randomBytes(32).toString('hex');
const matches = (a, b) =>
  !!b && typeof a === 'string' && /^[0-9a-f]{64}$/.test(a) && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const privateIp = ip => net.isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(ip);
function address() {
  const n = os.networkInterfaces();
  for (const k of Object.keys(n)) {
    if (/^(lo|tun|wg|vpn|docker|veth)/i.test(k)) continue;
    for (const a of n[k]) if (!a.internal && privateIp(a.address)) return a.address;
  }
  return '';
}

// A TV may have a provisioned key and certificate instead of the OpenSSL utility.
// Generate a unique leaf only at pairing time. No packaged private key and no HTTP fallback.
async function credentials(ip) {
  const dir = path.join(P.D, 'phone-tls');
  if (fs.existsSync(dir)) {
    const key = path.join(dir, 'key.pem');
    if (fs.statSync(key).mode & 0o077) throw new Error('Private key permissions');
    return { cert: fs.readFileSync(path.join(dir, 'cert.pem')), key: fs.readFileSync(key) };
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'calm-phone-'));
  const conf = path.join(tmp, 'req.cnf'),
    key = path.join(tmp, 'key.pem'),
    cert = path.join(tmp, 'cert.pem');
  try {
    fs.writeFileSync(
      conf,
      '[req]\nprompt=no\ndistinguished_name=name\nx509_extensions=leaf\n[name]\nCN=Calm remote\n[leaf]\n' +
        'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:' +
        ip +
        '\n',
      { mode: 0o600 }
    );
    const r = await exec.run(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        // Explicit EC parameters produced by some OpenSSL builds fail during a browser handshake.
        '-pkeyopt',
        'ec_param_enc:named_curve',
        '-nodes',
        '-sha256',
        '-days',
        '2',
        '-config',
        conf,
        '-keyout',
        key,
        '-out',
        cert,
      ],
      { timeout: 10000 }
    );
    if (!r.ok) throw new Error('No TLS certificate');
    return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  } finally {
    for (const f of [conf, key, cert])
      try {
        fs.unlinkSync(f);
      } catch (_) {}
    try {
      fs.rmdirSync(tmp);
    } catch (_) {}
  }
}
function fingerprint(cert) {
  const m = cert.toString().match(/-----BEGIN CERTIFICATE-----([A-Za-z0-9+/=\s]+)-----END CERTIFICATE-----/);
  if (!m) throw new Error('No certificate');
  return crypto.createHash('sha256').update(Buffer.from(m[1], 'base64')).digest('hex').toUpperCase().match(/.{4}/g).join(' ');
}
function parseAction(b) {
  if (!b || typeof b.action !== 'string') return null;
  const action = b.action;
  if (['up', 'down', 'left', 'right', 'ok', 'back', 'home', 'switch'].indexOf(action) >= 0) return { action };
  if (action === 'favourite' && Number.isInteger(b.index) && b.index >= 1 && b.index <= 8) return { action, index: b.index };
  if (
    action === 'find' &&
    typeof b.query === 'string' &&
    b.query.length <= 64 &&
    !/[\x00-\x1f\x7f]/.test(b.query) &&
    (b.first === undefined || typeof b.first === 'boolean') &&
    (!b.first || b.query.trim())
  )
    return { action, query: b.query, first: b.first === true };
  return null;
}
function create(ctx) {
  let server = null,
    opening = false,
    invite = '',
    token = '',
    confirmation = '',
    expires = 0,
    expiry = null,
    epoch = 0;
  const sockets = new Set(),
    listeners = { home: null, switch: null };
  let pending = null;
  // A sleeping TV may resume with a pending timer whose wall-clock deadline already passed.
  function active() {
    if (expires && Date.now() >= expires) stop();
    return !!token && !confirmation;
  }
  function finish(surface, event) {
    const fn = listeners[surface];
    if (!fn) return false;
    fn(event);
    return true;
  }
  function stop() {
    epoch++;
    clearTimeout(expiry);
    token = invite = confirmation = '';
    expires = 0;
    if (pending) pending.done(false);
    finish('home', { off: true });
    finish('switch', { off: true });
    if (server) server.close();
    server = null;
    for (const s of sockets) s.destroy();
    sockets.clear();
  }
  function expire(ms) {
    clearTimeout(expiry);
    expires = Date.now() + ms;
    expiry = setTimeout(stop, ms);
  }
  function wait(surface, res) {
    if (!active()) return web.json(res, { off: true });
    finish(surface, {});
    const timeout = setTimeout(() => finish(surface, {}), 24000);
    function cleanup() {
      clearTimeout(timeout);
      if (listeners[surface] === reply) listeners[surface] = null;
    }
    function reply(event) {
      cleanup();
      res.setHeader('Cache-Control', 'no-store');
      web.json(res, event);
    }
    res.once('close', cleanup);
    listeners[surface] = reply;
    if (pending && pending.surface === surface) {
      reply(pending.event);
      pending.done(true);
    }
  }
  const launchHome = () => ctx.luna(APP + 'launch', { id: home.target() });
  async function sendEvent(event) {
    if (event.action === 'home') return (await launchHome()).returnValue === true;
    if (event.action === 'switch') return (await ctx.feature('apps').openSwitch()).returnValue === true;
    const wantsHome = event.action === 'find' || event.action === 'favourite';
    const surface = !wantsHome && listeners.switch ? 'switch' : 'home';
    if (wantsHome && listeners.switch) return false;
    if (finish(surface, event)) return true;
    // While a page reattaches, hold at most one key briefly. Never replay navigation after an app change.
    if (pending) return false;
    return new Promise(resolve => {
      const timer = setTimeout(() => done(false), wantsHome ? 4000 : 180);
      function done(ok) {
        clearTimeout(timer);
        if (pending && pending.done === done) pending = null;
        resolve(ok);
      }
      pending = { surface, event, done };
      if (wantsHome)
        launchHome().then(
          r => {
            if (r.returnValue !== true) done(false);
          },
          () => done(false)
        );
    });
  }
  async function favourites() {
    const api = ctx.feature('apps');
    if (!api || !api.apps || !api.canPhoneLaunch) return [];
    const installed = await api.apps(),
      cfg = ctx.config.get(),
      labels = cfg.tiles || {},
      out = [];
    (Array.isArray(cfg.dock) ? cfg.dock : []).slice(0, 8).forEach((id, i) => {
      if (typeof id !== 'string' || id.startsWith('__') || !api.canPhoneLaunch(id)) return;
      const app = installed.find(a => a.id === id);
      if (!app || app.input) return;
      const label = (labels[id] || {}).label || app.title || 'Favourite ' + (i + 1);
      out.push({ index: i + 1, id, label: String(label).slice(0, 40) });
    });
    return out;
  }
  function makeHandler(session, local) {
    let hits = 0,
      windowAt = 0,
      busy = false;
    return async function remote(req, res) {
      function send(code, data) {
        if (res.finished || res.destroyed) return;
        if (data === undefined) data = { ok: code === 200 };
        web.json(res, data, code);
      }
      const host = local + ':' + req.socket.localPort;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
      );
      if (
        session !== epoch ||
        Date.now() >= expires ||
        req.headers.host !== host ||
        !(privateIp(req.socket.remoteAddress) || local === '127.0.0.1')
      )
        return send(403);
      const now = Date.now();
      if (now - windowAt >= 1000) {
        windowAt = now;
        hits = 0;
      }
      if (++hits > 16) return send(429);
      if (req.method === 'GET' && req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(PAGE);
      }
      if (req.method !== 'POST' || !['/pair', '/event', '/state'].includes(req.url)) return send(404);
      if (req.headers.origin !== 'https://' + host || req.headers['content-type'] !== 'application/json') return send(403);
      if (!/^\d+$/.test(req.headers['content-length'] || '') || +req.headers['content-length'] > 1024 || req.headers['transfer-encoding'])
        return send(413);
      const cookie = /(?:^|;\s*)__Host-calm=([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '');
      if (req.url !== '/pair' && !(cookie && matches(cookie[1], token))) return send(401);
      if (confirmation && req.url === '/event') return send(403);
      try {
        req.setEncoding('utf8');
        const b = await web.body(req, 1024);
        if (session !== epoch || Date.now() >= expires) return send(403);
        if (req.url === '/pair') {
          if (!b || !matches(b.invite, invite)) return send(401);
          invite = '';
          token = secret();
          // A scan claims the one-use invitation. No access until the viewer matches this code and confirms on the TV.
          confirmation = crypto.randomBytes(3).toString('hex').toUpperCase();
          res.setHeader('Set-Cookie', '__Host-calm=' + token + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + SESSION_MS / 1000);
          return send(202, { confirmation });
        }
        if (confirmation) {
          return req.url === '/state' ? send(202, { confirmation }) : send(403);
        }
        if (req.url === '/state') return send(200, { ok: true, favourites: await favourites() });
        const event = parseAction(b);
        if (!event) return send(400);
        if (busy) return send(409);
        busy = true;
        try {
          if (event.action === 'favourite') {
            const fav = (await favourites()).find(x => x.index === event.index && x.id === b.id);
            if (!fav || session !== epoch || !active()) return send(409);
            event.id = fav.id;
          }
          return send((await sendEvent(event)) ? 200 : 409);
        } finally {
          busy = false;
        }
      } catch (_) {
        return send(503);
      }
    };
  }
  async function start() {
    if (opening || server) return { error: 'The remote is already open. Close it before pairing again.' };
    const ip = ctx.phoneTest ? '127.0.0.1' : address();
    if (!ip) return { error: 'Connect the TV to your private home network first.' };
    opening = true;
    const session = ++epoch;
    try {
      const tls = await credentials(ip);
      if (session !== epoch) return { error: 'Pairing cancelled.' };
      const fp = fingerprint(tls.cert);
      const srv = https.createServer(
        {
          minVersion: 'TLSv1.2',
          secureOptions: crypto.constants.SSL_OP_NO_TLSv1 | crypto.constants.SSL_OP_NO_TLSv1_1,
          cert: tls.cert,
          key: tls.key,
        },
        makeHandler(session, ip)
      );
      server = srv;
      srv.maxConnections = 8;
      srv.setTimeout(12000);
      srv.on('connection', s => {
        sockets.add(s);
        s.once('close', () => sockets.delete(s));
      });
      await new Promise((resolve, reject) => {
        srv.once('error', reject);
        srv.listen(ctx.phoneTest ? 0 : PORT, ip, () => {
          srv.removeListener('error', reject);
          resolve(null);
        });
      });
      srv.on('error', () => {
        if (server === srv) stop();
      });
      if (session !== epoch) {
        srv.close();
        return { error: 'Pairing cancelled.' };
      }
      invite = secret();
      expire(PAIR_MS);
      const addr = /** @type {import('net').AddressInfo} */ (srv.address());
      return { url: 'https://' + ip + ':' + addr.port + '/#' + invite, fingerprint: fp };
    } catch (_) {
      if (session === epoch) stop();
      return { error: 'Secure pairing unavailable. Check the TV certificate, OpenSSL and port 8771.' };
    } finally {
      opening = false;
    }
  }
  async function handle(req, res, u, body) {
    if (u === '/api/phone/wait' && req.method === 'GET') return wait(req.url === '/api/phone/wait?surface=switch' ? 'switch' : 'home', res);
    if (u !== '/api/phone') return web.notFound(res);
    if (req.method === 'POST') {
      const b = await body(req, 256);
      if (b && (b.op === 'pair' || b.op === 'approve')) {
        const before = epoch;
        const f = await ctx.luna(APP + 'getForegroundAppInfo', {});
        if (epoch !== before || !f || f.returnValue === false || f.appId !== MANAGER)
          return web.json(res, { error: 'Open the TV manager to pair.' }, 403);
        if (b.op === 'pair') return web.json(res, await start());
        if (!confirmation || b.confirmation !== confirmation || Date.now() >= expires)
          return web.json(res, { error: 'Pairing expired or code did not match.' }, 409);
        confirmation = '';
        expire(SESSION_MS);
        return web.json(res, { paired: true, pairing: false, expires });
      }
      if (b && b.op === 'off') stop();
      else if (b && b.op === 'cancel') {
        if (!active()) stop();
      } else return web.json(res, { error: 'Unknown action.' }, 400);
    } else if (req.method !== 'GET') return web.notFound(res);
    web.json(res, { paired: active(), pairing: !!invite || !!confirmation, confirmation, expires });
  }
  return { name: 'phone', paths: ['/api/phone', '/api/phone/wait'], active, handle };
}

module.exports = { create };

// The invitation never goes in a request URL. The session cookie cannot be read by the page.
const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark"><title>Calm remote</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#fbf7f2;background:linear-gradient(155deg,#24364c,#101825) fixed;
font:17px/1.4 -apple-system,BlinkMacSystemFont,system-ui,sans-serif}main{max-width:420px;margin:auto;
padding:24px 20px 38px;padding-bottom:calc(28px + env(safe-area-inset-bottom,0px))}
h1{font-weight:600;letter-spacing:-1px;font-size:32px;margin:0}p{color:#cbd6df;margin:7px 0 18px}#status{font-size:16px;min-height:24px}
input,button{color:inherit;border:none;font:inherit;border-radius:20px;background:#ffffff16;width:100%;min-height:54px}
button{font-weight:600;padding:8px;touch-action:manipulation;-webkit-user-select:none;user-select:none}button:active{background:#ffffff3d}
button:disabled{opacity:.5}input{padding:14px 18px;font-size:19px;margin:16px 0 10px}input::placeholder{color:#c2cedc}
.pad{width:min(72vw,30vh,278px);height:min(72vw,30vh,278px);margin:0 auto 20px;position:relative;background:#ffffff13;border-radius:50%}
.pad button{font-size:28px;position:absolute;left:33.33%;top:33.33%;width:33.33%;height:33.33%;min-height:0;
background:transparent;border-radius:100%}.pad button:active{background:#ffffff29}
#ok,#pair{font-size:19px;background:#f8f6f1;color:#142234}#ok:active,#pair:active{background:#f2be94}
#up{top:0}#left{left:0}#right{left:66.66%}#down{top:66.66%}
.row{display:flex}.row button{flex:1}.row button+button{margin-left:10px}
#favs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-gap:10px;margin-top:12px}
#favs button{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
small{display:block;color:#bbc9d8;margin-top:20px;font-size:14px}
</style></head><body><main><h1>Calm remote</h1>
<p role="status" id="status" aria-live="polite">Checking connection…</p>
<section id="join" hidden><p>Use only on your private network. Check the certificate against the TV before pairing. Anyone with this code can pair once.</p>
<button id="pair">Pair this phone</button></section>
<section id="remote" hidden>
<div class="pad"><button id="up" aria-label="Up">↑</button><button id="left" aria-label="Left">←</button>
<button id="ok">OK</button><button id="right" aria-label="Right">→</button><button id="down" aria-label="Down">↓</button></div>
<div class="row"><button id="back">Back</button><button id="home">Home</button><button id="switch">Switch</button></div>
<div id="favs"></div>
<input id="find" maxlength="64" type="search" aria-label="Find on TV" placeholder="Type in Find" autocapitalize="off"
autocomplete="off" spellcheck="false" enterkeyhint="search">
<button id="first" disabled>Open first result</button>
<small>Controls Calm Home, Find and Switch on an awake TV. Search text appears on the TV. End the session in the TV manager.</small>
</section></main>
<script>
(function(){
  function el(i){return document.getElementById(i)}
  var join=el('join'),remote=el('remote'),status=el('status'),q=el('find'),first=el('first'),typing,queue=[],sending=false;
  var invitation=location.hash.slice(1);
  if(invitation)history.replaceState(null,'','/');
  function post(route,data,cb){
    var req=new XMLHttpRequest();
    req.open('POST',route);req.setRequestHeader('Content-Type','application/json');req.timeout=10000;
    req.onerror=req.ontimeout=function(){cb(0,{})};
    req.onload=function(){var d={};try{d=JSON.parse(req.responseText)}catch(e){}cb(req.status,d)};
    req.send(JSON.stringify(data))
  }
  function expired(){
    queue=[];clearTimeout(typing);q.value='';remote.hidden=true;join.hidden=true;
    status.textContent='Pair again in the TV manager under Phone remote.'
  }
  function connected(code,r){
    if(code===202&&r.confirmation){
      invitation='';join.hidden=true;remote.hidden=true;
      status.textContent='Match '+r.confirmation+' on the TV. Press OK there to approve, or Back to cancel.';
      setTimeout(function(){post('/state',{},connected)},1000);
      return
    }
    el('pair').disabled=false;
    if(code===401||code===403)return expired();
    if(code!==200||!r.ok){status.textContent='TV unavailable. Check Wi-Fi and try again.';return}
    invitation='';join.hidden=true;remote.hidden=false;status.textContent='Connected · Home controls';
    var favs=el('favs');favs.textContent='';
    (r.favourites||[]).forEach(function(f){
      var button=document.createElement('button');button.textContent=f.label;
      button.onclick=function(){send({action:'favourite',index:f.index,id:f.id})};favs.appendChild(button)
    })
  }
  function drain(){
    if(sending||!queue.length)return;
    var next=queue.shift();sending=true;
    post('/event',next,function(code){
      sending=false;
      if(code===401||code===403)return expired();
      if(code!==200){
        queue=[];status.textContent=code===409?'Open Home or close the overlay and try again.':
          code===429?'Slow down and try again.':'TV unavailable. Check the connection.';return
      }
      status.textContent='Connected · Home controls';drain()
    })
  }
  function send(data){
    clearTimeout(typing);
    if(remote.hidden)return;
    if(data.action==='find'&&queue.length&&queue[queue.length-1].action==='find')queue.pop();
    if(queue.length>=3)return;
    queue.push(data);drain()
  }
  if(/^[0-9a-f]{64}$/.test(invitation)){
    status.textContent='Ready to pair';join.hidden=false;
    el('pair').onclick=function(){this.disabled=true;post('/pair',{invite:invitation},connected)}
  }else post('/state',{},connected);
  ['up','down','left','right','ok','back','home','switch'].forEach(function(id){
    el(id).onclick=function(){send({action:id})}
  });
  q.oninput=function(){
    first.disabled=!q.value.trim();clearTimeout(typing);
    typing=setTimeout(function(){send({action:'find',query:q.value,first:false})},220)
  };
  first.onclick=function(){if(q.value.trim()){q.blur();send({action:'find',query:q.value,first:true})}};
  q.onkeydown=function(e){if(e.key==='Enter'){e.preventDefault();clearTimeout(typing);q.blur();send({action:'find',query:q.value,first:false})}};
  document.addEventListener('visibilitychange',function(){
    if(document.hidden){queue=[];clearTimeout(typing)}
    else if(!remote.hidden)post('/state',{},connected)
  })
})();
</script></body></html>`;
