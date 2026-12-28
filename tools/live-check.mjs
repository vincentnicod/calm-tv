// Live TV in a real browser: the built launcher (app/index.html) with the service's own module (helper/live.js), a made-up playlist and guide,
// and a video element that only pretends to play (no video leaves or enters this machine). Sets Live TV up as a phone does, then uses every
// screen with the remote's keys and the pointer, and checks what it does.
//   node tools/live-check.mjs [--out <folder>] [--locale fr-FR]     (Node 22+; CHROME=<path>; port 8765 free, or CALMTV_CHECK_PORT=<port>)
// With --out it also saves a picture of each screen.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url),
  ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'),
  args = process.argv.slice(2),
  opt = n => (args.includes(n) ? args[args.indexOf(n) + 1] : ''),
  out = opt('--out') && path.resolve(opt('--out')),
  locale = opt('--locale') || 'fr-FR';
const chromePath =
  process.env.CHROME ||
  [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find(p => fs.existsSync(p));
if (!chromePath) {
  console.error('Chrome was not found: set CHROME to its path');
  process.exit(2);
}
if (out) fs.mkdirSync(out, { recursive: true });
const PORT = +process.env.CALMTV_CHECK_PORT || 8765,
  BASE = 'http://127.0.0.1:' + PORT;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'calmtv-livecheck-'));
process.env.CALMTV_DIR = path.join(tmp, 'calmtv');
process.env.CALMTV_PAIR_PORT = String(PORT + 1000);
process.env.CALMTV_LIVE_DIR = path.join(tmp, 'live');
fs.mkdirSync(process.env.CALMTV_DIR);
const live = require(path.join(ROOT, 'helper', 'live.js'));
const theme = require(path.join(ROOT, 'helper', 'theme.js')).create({
  config: require(path.join(ROOT, 'helper', 'config.js')).memory({ theme: { id: 'classic' } }),
  noStartup: true,
});

// ---------- the made-up provider: channels in four groups, one that does not answer, one with a second stream, and their guide ----------
const CH = [
  ['Rive 1', 'Belgique', 'FHD', ['Le journal', 'Météo', 'Au fil du lac', 'Le film du soir : La traversée', 'Dernière édition']],
  ['Rive 2', 'Belgique', 'HD', ['Hockey : Bruxelles – Anvers', 'Temps additionnel', 'Archives', 'Concert', 'Nocturne']],
  ['Phare Info', 'Belgique', 'HD', ['Le point de 20 heures', 'Grand angle', 'Le débat', 'Revue de presse', 'En continu']],
  ['Grand Bleu Ciel', 'Belgique', 'SD', []],
  ['Première', 'France', 'FHD', ['Enquêtes au bord de l’eau', 'Enquêtes au bord de l’eau', 'Nuit blanche', 'Magazine', 'Reprise']],
  ['Canal du Midi', 'France', 'HD', ['Les escales gourmandes', 'Carnets de voyage', 'Terroirs', 'Rediffusion', 'Paysages']],
  ['Arts & Scènes', 'France', 'HD', ['Le lac des cygnes', 'Dans les coulisses', 'Portraits', 'Court métrage', 'Récital']],
  ['Junior', 'France', 'SD', ['Les petits explorateurs', 'Dessins animés', 'Contes', 'Bonne nuit', 'Interruption des programmes']],
  ['Stade 1', 'Sport', 'UHD', ['Football : la soirée du championnat', 'Les buts', 'Tennis, le résumé', 'Cyclisme', 'Best of']],
  ['Stade 2', 'Sport', 'FHD', ['Ski alpin : descente', 'Ski alpin : analyse', 'Voile', 'Escalade', 'Best of']],
  ['Moteurs', 'Sport', 'HD', ['Le grand prix', 'Paddock', 'Rallye', 'Essais', 'Rediffusion']],
  ['Ciné Panorama', 'Films', 'FHD', ['Les heures claires', 'Le dernier train', 'Making of', 'Un été à Ostende', 'Nuit du court']],
  ['Ciné Classique', 'Films', 'HD', ['L’homme du port', 'La valse', 'Entretien', 'Minuit', 'Archives']],
  ['Hors Service', 'Films', 'HD', ['On ne sait jamais', 'Suite', 'Suite', 'Suite', 'Suite']],
];
for (let i = 1; i <= 30; i++) CH.push(['Radio Vue ' + i, 'Musique', 'SD', ['Mix du soir', 'Mix de nuit', 'Matinale', 'Mix', 'Mix']]);
const xmlTime = t => new Date(t * 1000).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
let base = '';
const guideId = i => 'c' + i + (i === 2 ? ',fr' : ''); // an id may hold a comma
const provider = http.createServer((q, r) => {
  const t0 = Math.floor(Date.now() / 1000) - 25 * 60;
  const u = new URL(q.url, 'http://x'),
    ask = u.searchParams.get('action') || '',
    groups = CH.map(c => c[1]).filter((g, i, all) => all.indexOf(g) === i),
    json = o => (r.writeHead(200, { 'content-type': 'application/json' }), r.end(JSON.stringify(o)));
  if (u.pathname === '/player_api.php') {
    if (u.searchParams.get('password') !== 'pw') return json({ user_info: { auth: 0 } });
    if (ask === 'get_live_categories') return json(groups.map((g, i) => ({ category_id: String(i + 1), category_name: g })));
    if (ask === 'get_live_streams')
      return json(
        CH.map((c, i) => ({
          name: 'FR| ' + c[0] + ' ' + c[2],
          stream_id: c[0] === 'Hors Service' ? 666 : i + 1,
          stream_icon: i % 5 === 2 ? base + '/missing.png' : '',
          epg_channel_id: guideId(i),
          category_id: String(groups.indexOf(c[1]) + 1),
        })).filter(c => c.category_id === u.searchParams.get('category_id'))
      );
    return json({
      user_info: { auth: 1, status: 'Active', exp_date: String(Math.floor(Date.now() / 1000) + 2 * 86400), max_connections: '1' },
      server_info: {},
    });
  }
  if (u.pathname === '/xmltv.php') {
    let x = '<?xml version="1.0"?><tv>';
    CH.forEach((c, i) => (x += '<channel id="' + guideId(i) + '"><display-name>' + esc(c[0]) + '</display-name></channel>'));
    CH.forEach((c, i) => {
      let t = t0 - (i % 4) * 300;
      c[3].forEach((p, j) => {
        const len = [55, 30, 65, 100, 45][(i + j) % 5] * 60;
        x +=
          '<programme channel="' +
          guideId(i) +
          '" start="' +
          xmlTime(t) +
          '" stop="' +
          xmlTime(t + len) +
          '"><title>' +
          esc(p) +
          '</title><desc>Une émission inventée pour cet essai : son résumé tient sur deux ou trois lignes, comme dans un vrai guide.</desc></programme>';
        t += len;
      });
    });
    return r.end(x + '</tv>');
  }
  r.writeHead(/\/666\./.test(q.url) ? 503 : 404);
  r.end();
});
await new Promise(r => provider.listen(0, '127.0.0.1', r));
base = 'http://127.0.0.1:' + provider.address().port;

// ---------- the page: a video that pretends (window.__v), and the TV's own object ----------
const FAKE = `<script>window.webOSSystem={launchParams:"{}",locale:"${locale}"};
(function(){var N=Date.now;Date.now=function(){return N()+(window.__v?__v.skew:0)};var P=HTMLMediaElement.prototype,V=window.__v={srcs:[],skew:0,freeze:false,tracks:[]};
function src(v){var s=v.querySelector&&v.querySelector('source');return s?s.src:v._s||''}
function go(v){var u=src(v);clearInterval(v._i);clearTimeout(v._t);v._p=true;if(!u)return;V.srcs.push(u);v._c=0;v._run=false;
v._t=setTimeout(function(){if(/\\/666\\./.test(u)){v.dispatchEvent(new Event('error'));return}v._run=true;v._p=false;v.dispatchEvent(new Event('playing'));
v._i=setInterval(function(){if(!v._p&&!V.freeze&&v._run){v._c+=.1;v.dispatchEvent(new Event('timeupdate'))}},100)},120)}
Object.defineProperty(P,'src',{get:function(){return this._s||''},set:function(u){this._s=u;go(this)}});
Object.defineProperty(P,'currentTime',{get:function(){return this._c||0},set:function(x){this._c=x}});
Object.defineProperty(P,'paused',{get:function(){return this._p!==false}});
Object.defineProperty(P,'readyState',{get:function(){return this._run?4:0}});
Object.defineProperty(P,'videoHeight',{get:function(){return 1080}});
Object.defineProperty(P,'audioTracks',{get:function(){return V.tracks}});
P.load=function(){if(this.querySelector('source'))go(this);else{clearInterval(this._i);clearTimeout(this._t);this._s='';this._run=false}};
P.play=function(){this._p=false;return Promise.resolve()};P.pause=function(){this._p=true};})();</script>
<style>#lv-stage video{background:url(scene-lac.jpg) center/cover!important}</style>`;
const page = fs
  .readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8')
  .split('http://127.0.0.1:8765')
  .join(BASE)
  .replace('<script>', FAKE + '<script>');
const body = req =>
  new Promise(res => {
    let b = '';
    req.on('data', c => (b += c));
    req.on('end', () => {
      try {
        res(JSON.parse(b || '{}'));
      } catch (_) {
        res({});
      }
    });
  });
const APPS = ['Netflix', 'Prime Video', 'Disney+', 'Spotify', 'Plex', 'YouTube', 'Web Browser', 'Music'].map((n, i) => ({
  id: 'app.' + i,
  title: n,
}));
let conf = { theme: theme.resolved(), options: { liveTv: true }, dock: ['app.5', '__live', 'app.0', 'app.1', 'app.2'], scene: 'lac' };
const quick = [];
const srv = http.createServer(async (q, r) => {
  const u = q.url.split('?')[0];
  r.setHeader('Access-Control-Allow-Origin', '*');
  r.setHeader('Access-Control-Allow-Headers', 'content-type');
  if (q.method === 'OPTIONS') return r.writeHead(204), r.end();
  const j = o => (r.writeHead(200, { 'content-type': 'application/json' }), r.end(JSON.stringify(o)));
  if (u === '/home.html') return r.writeHead(200, { 'content-type': 'text/html' }), r.end(page);
  if (u === '/missing.js') {
    r.statusCode = 404;
    return r.end();
  }
  if (u === '/qrcode.js') return r.end(fs.readFileSync(path.join(ROOT, 'third-party', 'qrcode-generator', 'qrcode.js')));
  if (/^\/(scene-[a-z-]+\.jpg|font-[a-z-]+\.woff2)$/.test(u)) return r.end(fs.readFileSync(path.join(ROOT, 'app', u.slice(1))));
  if (u.startsWith('/api/live/')) return live.handle(q, r, u, () => body(q));
  if (u.startsWith('/api/theme/')) return theme.handle(q, r, u, body);
  if (u === '/api/quick') return quick.push(await body(q)), j({ ok: true });
  if (u === '/api/apps') return j({ apps: APPS, config: conf, usage: {}, version: '9.9.9' });
  if (u === '/api/inputs') return j({ returnValue: true, devices: [] });
  if (u === '/api/config')
    return (conf = Object.assign(conf, await body(q), { theme: theme.resolved(), options: { liveTv: true } })), j({ returnValue: true });
  if (u.startsWith('/icon/')) {
    const i = +u.slice(-1);
    return (
      r.writeHead(200, { 'content-type': 'image/svg+xml' }),
      r.end(
        `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="hsl(${i * 47},60%,42%)"/><circle cx="128" cy="128" r="54" fill="#fff"/></svg>`
      )
    );
  }
  j({ returnValue: true });
});
await new Promise((res, rej) => {
  srv.on('error', rej);
  srv.listen(PORT, '127.0.0.1', res);
}).catch(e => {
  console.error('port ' + PORT + ' is in use: ' + e.message);
  process.exit(2);
});

// ---------- the browser ----------
const sleep = ms => new Promise(r => setTimeout(r, ms)),
  port = 9900 + Math.floor(Math.random() * 90),
  prof = fs.mkdtempSync(path.join(os.tmpdir(), 'calmtv-chrome-'));
const chrome = spawn(
  chromePath,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    '--no-first-run',
    '--remote-debugging-port=' + port,
    '--user-data-dir=' + prof,
    '--window-size=1920,1080',
    'about:blank',
  ],
  { stdio: 'ignore' }
);
let failed = 0,
  checks = 0;
const ok = (c, name) => {
  checks++;
  if (!c) failed++;
  console.log((c ? 'ok   ' : 'FAIL ') + name);
};
const done = code => {
  chrome.kill();
  srv.close();
  provider.close();
  setTimeout(() => {
    fs.rmSync(prof, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(code);
  }, 500);
};
try {
  let tabs;
  for (let i = 0; i < 80; i++) {
    try {
      tabs = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
      if (tabs.find(t => t.type === 'page')) break;
    } catch (_) {}
    await sleep(250);
  }
  const ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let n = 0;
  const pend = new Map(),
    errors = [];
  ws.addEventListener('message', m => {
    const d = JSON.parse(m.data);
    if (d.id && pend.has(d.id)) pend.get(d.id)(d), pend.delete(d.id);
    if (d.method === 'Runtime.exceptionThrown')
      errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  });
  const send = (method, params = {}) =>
    new Promise(r => {
      const i = ++n;
      pend.set(i, r);
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  const js = async e => {
    const x = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
    if (x.result?.exceptionDetails)
      errors.push('check: ' + (x.result.exceptionDetails.exception?.description || x.result.exceptionDetails.text));
    return x.result?.result?.value;
  };
  const down = (code, repeat) => send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: code, autoRepeat: !!repeat });
  const up = code => send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: code });
  const key = async (code, wait) => {
    await down(code);
    await up(code);
    await sleep(wait === undefined ? 120 : wait);
  };
  const hold = async (code, ms) => {
    await down(code);
    for (let i = 0; i < ms / 100; i++) {
      await sleep(100);
      await down(code, true);
    }
    await up(code);
    await sleep(200);
  };
  const until = async (e, ms) => {
    for (let i = 0; i < (ms || 5000) / 100; i++) {
      if (await js('!!(' + e + ')')) return true;
      await sleep(100);
    }
    return false;
  };
  const shot = async name => {
    if (!out) return;
    await sleep(450);
    const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
    fs.writeFileSync(path.join(out, name + '.jpg'), Buffer.from(r.result.data, 'base64'));
  };
  // another page in the same browser
  const open = async (url, width, height) => {
    // a window of its own: a page behind another tab counts as hidden, and Live TV stops when it is hidden
    const id = (await send('Target.createTarget', { url: 'about:blank', newWindow: true })).result.targetId;
    const t = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(x => x.id === id),
      w2 = new WebSocket(t.webSocketDebuggerUrl),
      wait2 = new Map(),
      errs = [];
    await new Promise(r => w2.addEventListener('open', r));
    let k = 0;
    w2.addEventListener('message', m => {
      const d = JSON.parse(m.data);
      if (d.id) wait2.get(d.id)(d), wait2.delete(d.id);
      if (d.method === 'Runtime.exceptionThrown')
        errs.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    });
    const go = (method, params = {}) =>
      new Promise(r => {
        wait2.set(++k, r);
        w2.send(JSON.stringify({ id: k, method, params }));
      });
    const run = async e => (await go('Runtime.evaluate', { expression: e, returnByValue: true })).result?.result?.value;
    await go('Runtime.enable');
    await go('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
    await go('Emulation.setUserAgentOverride', {
      userAgent: 'Mozilla/5.0 (iPhone) Safari',
      acceptLanguage: locale + ',' + locale.slice(0, 2) + ';q=0.9',
    });
    await go('Page.navigate', { url });
    return {
      errors: errs,
      js: run,
      until: async e => {
        for (let i = 0; i < 60; i++) {
          if (await run('!!(' + e + ')')) return true;
          await sleep(100);
        }
        return false;
      },
      shot: async name => {
        if (!out) return;
        await sleep(300);
        const r = await go('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
        fs.writeFileSync(path.join(out, name + '.jpg'), Buffer.from(r.result.data, 'base64'));
      },
      close: () => {
        go('Page.close');
        return sleep(100);
      },
    };
  };
  const on = id => js("document.getElementById('" + id + "').classList.contains('on')");
  const text = s => js("(document.querySelector('" + s + "')||{}).textContent||''");
  const LEFT = 37,
    UP = 38,
    RIGHT = 39,
    DOWN = 40,
    OK = 13,
    BACK = 461;
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: BASE + '/home.html' });
  await sleep(1500);

  // ---- the first time: a code on the TV, the address from a phone ----
  await js('LIVE.enter(); 0');
  ok(await until("document.querySelector('#lv-setup.on')"), 'the first time, Live TV shows how to connect a phone');
  ok(await until("document.getElementById('lv-qr') && document.getElementById('lv-qr').width > 100"), 'with a code for the camera');
  await shot('01-first-time');
  let code = (await text('#lv-setup .sc')).replace(/\D/g, '');
  const phone = 'http://' + (await text('#lv-setup .su'));
  ok(/^\d{6}$/.test(code), 'and six digits for a phone that types the address');
  // the same screen when things go wrong: the page's own requests are answered here, by __f, where a check needs it
  await js(
    "window.__fetch = window.fetch; window.__f = null; window.__asked = []; window.fetch = function (u, x) { __asked.push(String(u).replace(/^.*\\/api/, '')); return (__f && __f(String(u))) || __fetch(u, x); }; 0"
  );
  await js("__f = function (u) { return /api.live/.test(u) && Promise.reject(new Error('down')); }; 0");
  ok(
    await until("/…|\\.\\.\\./.test(document.querySelector('#lv-setup .s5').textContent)", 6000),
    'a service that does not answer is said'
  );
  ok((await text('#lv-setup .sc')).replace(/\D/g, '') === code, 'and the code stays readable');
  await js('__f = null; __asked = []; 0');
  ok(await until("!/\\.\\.\\./.test(document.querySelector('#lv-setup .s5').textContent)", 6000), 'it asks again by itself');
  ok(!(await js("__asked.indexOf('/live/pair') >= 0")), 'and keeps a code that still works');
  await js('window.__now = Date.now; Date.now = function () { return __now() + 585000; }; 0');
  ok(
    await until("document.querySelector('#lv-setup .sc').textContent.replace(/\\D/g, '') !== '" + code + "'", 6000),
    'shortly before its ten minutes are over there is a new code'
  );
  await js('Date.now = __now; __asked = []; 0');
  await sleep(5600);
  ok((await js("__asked.filter(function (u) { return u === '/live/status'; }).length")) <= 3, 'and still one timer asks');
  await js(
    "__f = function (u) { return /live.pair/.test(u) && __fetch(u, { method: 'POST', body: '{}' }).then(function (r) { return new Promise(function (y) { setTimeout(function () { y(r); }, 900); }); }); }; 0"
  );
  await js('LIVE.exit(); LIVE.enter(); 0');
  await until("__asked.indexOf('/live/pair') >= 0");
  await key(BACK, 1500);
  ok(!(await on('lv-setup')) && !(await js('LIVE.on')), 'a code that comes after Back is ignored');
  await js(
    "__f = null; window.__qr = window.qrcode; window.qrcode = undefined; window.__add = document.body.appendChild; document.body.appendChild = function (e) { if (/qrcode/.test(e.src || '')) e.src = 'missing.js'; return __add.call(document.body, e); }; LIVE.enter(); 0"
  );
  ok(await until("/^\\d{3} \\d{3}$/.test(document.querySelector('#lv-setup .sc').textContent)"), 'without the script of the camera code');
  await sleep(300);
  ok(
    await js(
      "getComputedStyle(document.querySelector('#lv-setup .s4')).visibility === 'visible' && getComputedStyle(document.getElementById('lv-qrbox')).visibility === 'hidden'"
    ),
    'the address and the digits are still there'
  );
  await js('delete document.body.appendChild; window.qrcode = __qr; LIVE.exit(); LIVE.enter(); 0');
  await until("document.getElementById('lv-qr') && document.getElementById('lv-qr').width > 100");
  code = (await text('#lv-setup .sc')).replace(/\D/g, '');
  // the phone: a second page, small, with the code in the address as the camera reads it
  const P = await open(phone + '/#' + code, 390, 844);
  ok(
    await P.until("!document.getElementById('s-login').hidden && document.getElementById('codebox').hidden"),
    'the phone page needs no code when it was scanned'
  );
  await P.shot('p1-login');
  await P.js(
    "document.getElementById('server').value = '" +
      base.replace('http://', '') +
      "'; document.getElementById('user').value = 'me'; document.getElementById('pass').value = 'nope'; document.getElementById('go').click(); 0"
  );
  ok(await P.until("!document.getElementById('err').hidden"), 'a wrong password is said on the phone');
  await P.shot('p2-refused');
  await P.js("document.getElementById('pass').value = 'pw'; document.getElementById('go').click(); 0");
  ok(await P.until("document.querySelectorAll('.cat').length === 5"), 'the right one shows the categories of the provider');
  ok(/20\d\d/.test(await P.js("document.getElementById('info').textContent")), 'with the end of the subscription');
  await P.shot('p3-categories');
  await P.js("document.getElementById('save').click(); 0");
  ok(await P.until("!document.getElementById('s-done').hidden"), 'and the choice is sent to the TV');
  await P.shot('p4-done');
  ok(!P.errors.length, 'no script errors on the phone' + (P.errors.length ? ': ' + P.errors.join(' | ') : ''));
  await P.close();
  ok(
    await until("window.__v.srcs.length && document.getElementById('lv-osd').classList.contains('on')", 12000),
    'and the first channel plays by itself'
  );
  ok(
    await until("document.getElementById('lv-toast').classList.contains('on')"),
    'a subscription that ends in two days is said when Live TV opens'
  );
  await shot('02a-subscription');

  for (let i = 0; i < 60; i++) {
    if ((await js("fetch(API+'/api/live/status').then(function(r){return r.json()}).then(function(s){return s.epg})")) > 0) break;
    await sleep(200);
  }
  await js('LIVE.exit(); 0');
  await sleep(200);
  await js('LIVE.enter(); 0');

  await sleep(300);
  ok(!(await on('lv-toast')), 'but only once a day');

  // ---- the banner ----
  ok(await until("/Le journal/.test(document.querySelector('#lv .ot').textContent)"), 'the banner names the programme that is on');
  // the setup again, from More, while the channel plays: Back gives everything back
  await key(OK);
  await js(
    "window.__src = __v.srcs.length; [].forEach.call(document.querySelectorAll('#lv-acts .lp'), function (e, i, a) { if (i === a.length - 1) e.click(); }); 0"
  );
  await until("document.querySelectorAll('#lv-menu .mrow').length");
  await js("[].forEach.call(document.querySelectorAll('#lv-menu .mrow'), function (e, i, a) { if (i === a.length - 1) e.click(); }); 0");
  ok(
    await until("document.querySelector('#lv-setup.on .sc') && document.querySelector('#lv-setup .sc').textContent"),
    'More opens the code again while the channel plays'
  );
  await key(BACK, 400);
  ok(
    !(await on('lv-setup')) &&
      !(await on('lv-msg')) &&
      (await js("LIVE.on && __v.srcs.length === __src && !document.querySelector('#lv-stage video').paused")),
    'and Back gives the same channel back, still playing'
  );
  await key(UP, 700);
  await key(DOWN, 700);
  ok(await on('lv-osd'), 'with the keys of the remote');
  ok((await text('#lv .oname')) === 'Rive 1', 'the channel is called Rive 1, without "FR|" and "FHD"');
  await shot('02-banner');
  ok(await until("!document.getElementById('lv-osd').classList.contains('on')", 6000), 'the banner leaves by itself');

  // ---- up and down change the channel; only the last one asks the provider ----
  let before = await js('__v.srcs.length');
  await key(UP, 60);
  await key(UP, 60);
  await key(UP, 60);
  ok((await text('#lv .oname')) === 'Grand Bleu Ciel', 'Up goes to the next channel, three times');
  await sleep(500);
  ok((await js('__v.srcs.length')) === before + 1, 'and only the last one was opened at the provider');
  await key(DOWN, 500);
  ok((await text('#lv .oname')) === 'Phare Info', 'Down goes to the previous one');
  ok(await until("document.querySelectorAll('#lv-info .lt img').length === 0"), 'a logo that does not load leaves the letters of the name');

  // ---- OK: the actions ----
  await key(OK);
  ok((await js("document.querySelectorAll('#lv-acts .lp').length")) >= 4 && (await on('lv-osd')), 'OK shows the actions');
  await shot('03-actions');
  await key(OK, 300);
  ok(await js("document.querySelector('#lv-stage video').paused"), 'the first action pauses');
  await sleep(4300);
  await js('__v.skew += 130000; 0');
  ok(await on('lv-osd'), 'a paused picture keeps its banner');
  await shot('04-paused');
  await key(OK, 700);
  ok(!(await js("document.querySelector('#lv-stage video').paused")), 'and plays again from there');
  ok(
    /\d min/.test(await text('#lv .lc.a')) && (await js("document.querySelectorAll('#lv-acts .ldot').length")) === 1,
    'the banner says how far behind live it is, with a way back'
  );
  await shot('05-behind-live');
  await key(RIGHT);
  before = await js('__v.srcs.length');
  await key(OK, 400);
  ok(
    (await js('__v.srcs.length')) === before + 1 && (await js("document.querySelectorAll('#lv .lc.a').length")) === 0,
    'Back to live loads the channel again'
  );
  await js('__v.freeze = true; 0');
  await key(19, 200);
  before = await js('__v.srcs.length');
  await key(415, 5600);
  ok((await js('__v.srcs.length')) === before + 1, 'a picture that does not move within 5 s after Play goes back to live');
  await js('__v.freeze = false; 0');

  // ---- left: the channels ----
  await key(LEFT, 500);
  ok(await on('lv-panel'), 'Left opens the channels');
  ok((await text('#lv .cr.f .c1')) === 'Phare Info', 'on the channel that plays');
  ok((await js("document.querySelectorAll('#lv .cr .c2').length")) === 3, 'each with what is on');
  ok((await text('#lv .cr.f .c2')) === 'Le point de 20 heures', 'also the one whose guide id has a comma in it');
  await shot('06-channels');
  before = await js('__v.srcs.length');
  await key(DOWN);
  await key(404, 200);
  await key(DOWN);
  await key(404, 200);
  await key(DOWN);
  await key(404, 200);
  ok((await js('__v.srcs.length')) === before, 'moving through the list opens no channel');
  await hold(OK, 800);
  ok((await on('lv-menu')) && (await on('lv-panel')), 'holding OK on a channel shows its options');
  await shot('07-channel-options');
  await key(BACK);
  ok(!(await on('lv-menu')) && (await on('lv-panel')), 'Back closes one thing at a time');
  await key(LEFT);
  await shot('08-groups');
  ok((await js("document.querySelectorAll('#lv .gr.f').length")) === 1, 'Left again goes to the groups');
  await hold(UP, 1500);
  ok((await js("document.querySelector('#lv .gr.f').getAttribute('data-i')")) === '0', 'a held arrow stops at the top');
  await key(40); // Search is the first line, the favourites the second
  await key(RIGHT, 300);
  ok((await js("document.querySelectorAll('#lv .cr').length")) === 3, 'the favourites are the three marked with the green button');
  await shot('09-favourites');
  await key(OK, 600);
  ok(!(await on('lv-panel')) && (await js('__v.srcs.length')) === before + 1, 'OK plays the channel and closes the list');
  const fav1 = await text('#lv .oname');
  await key(UP, 400);
  await key(UP, 400);
  await key(UP, 400);
  ok((await text('#lv .oname')) === fav1, 'Up and Down now stay within the three favourites');

  // ---- right: the programme ----
  await key(RIGHT, 700);
  ok(
    (await js("document.getElementById('lv-panel').getAttribute('data-p')")) === 'day' && (await on('lv-card')),
    'Right shows the programme of this channel'
  );
  await key(DOWN);
  await shot('10-programme');
  await key(OK, 200);
  ok(await on('lv-toast'), 'a programme for later says when it starts');
  await key(BACK, 300);
  ok(!(await on('lv-panel')), 'Back returns to the picture');

  // ---- hold OK: the channels watched last ----
  await sleep(3200);
  await hold(OK, 800);
  ok(await on('lv-strip'), 'holding OK shows the channels watched last');
  await shot('11-watched-last');
  await key(BACK);
  ok(!(await on('lv-strip')) && (await js('LIVE.on')), 'and Back closes them');

  // ---- digits ----
  await key(57, 40);
  ok((await text('#lv-numin')) === '9', 'a digit shows');
  await sleep(500);
  ok((await text('#lv .oname')) === 'Stade 1', 'and tunes at once when no other number starts with it');
  await key(52, 40);
  await key(52, 600);
  ok((await text('#lv .oname')) === 'Radio Vue 30', 'two digits make 44');
  await key(57, 40);
  await key(57, 600);
  ok(/99/.test(await text('#lv-toast')), 'a number without a channel says so');
  if (locale.startsWith('fr')) ok((await text('#lv-toast')) === 'La chaîne 99 n’existe pas', 'in a sentence');

  // ---- search ----
  await key(406, 400);
  ok(await js("document.activeElement === document.getElementById('lv-search')"), 'Blue opens the search');
  await send('Input.insertText', { text: 'stade' });
  await sleep(400);
  ok((await js("document.querySelectorAll('#lv .cr').length")) === 2, 'the list follows what is typed');
  ok(
    (await js("[].map.call(document.querySelectorAll('#lv .gr.on'), function (e) { return e.getAttribute('data-i'); }).join()")) === '0',
    'and the mark among the groups is on Search'
  );
  await shot('12-search');
  await key(OK, 200);
  ok(await on('lv-panel'), 'Enter keeps the results');
  await key(OK, 500);
  ok(!(await on('lv-panel')) && /Stade/.test(await text('#lv .oname')), 'and OK plays the channel');

  // ---- audio and subtitles, More ----
  await js("__v.tracks = [{language:'fr',enabled:true},{language:'en',enabled:false}]; 0");
  await key(405, 300);
  ok((await on('lv-menu')) && (await js("document.querySelectorAll('#lv-menu .mrow').length")) === 2, 'Yellow lists the sound tracks');
  await shot('13-audio');
  await key(DOWN);
  await key(OK, 200);
  ok(await js('__v.tracks[1].enabled && !__v.tracks[0].enabled'), 'and changes the language');
  await key(OK, 200);
  await key(LEFT, 200);
  await key(OK, 300);
  await shot('14-more');
  ok((await js("document.querySelectorAll('#lv-menu .mrow').length")) >= 4, 'More: Left from the first action wraps to it');
  await key(DOWN);
  await key(OK, 300);
  ok(
    quick.some(x => x.screen === 'off'),
    'the screen can be turned off while the sound goes on'
  );

  // ---- a channel that does not answer ----
  await js('__v.tracks = []; 0');
  await sleep(3100); // a channel counts as watched, and so as the previous one, after 3 s of picture
  await key(49, 40);
  await key(52, 2500);
  ok(await on('lv-fail'), 'a dead channel says that it does not answer');
  ok(await until("document.querySelectorAll('#lv-fail .lp').length >= 3"), 'with Try again, the previous channel and the list');
  await shot('15-does-not-answer');
  before = await js('__v.srcs.length');
  await sleep(6000);
  ok((await js('__v.srcs.length')) > before, 'it is tried again by itself');
  await key(RIGHT);
  await key(OK, 700);
  ok(!(await on('lv-fail')) && /Stade/.test(await text('#lv .oname')), 'one press goes back to the previous channel');

  // ---- the pointer ----
  await sleep(1800);
  for (const x of [600, 640, 700, 760]) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: 500 });
  await sleep(200);
  ok(await js("document.getElementById('lv-osd').classList.contains('acts')"), 'moving the pointer shows the actions');
  before = await js('__v.srcs.length');
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 760, y: 500, deltaX: 0, deltaY: 300 });
  await sleep(400);
  ok((await js('__v.srcs.length')) === before, 'the wheel over the picture does not change the channel');

  // ---- Back goes Home, and Home has the favourites ----
  await key(BACK);
  await key(BACK, 900);
  ok(
    !(await js('LIVE.on')) && (await js("document.querySelectorAll('#lv-stage video').length")) === 0,
    'Back goes Home and ends the stream'
  );
  await js("setFocus(1, dockIds().indexOf('__live')); 0");
  ok(
    await until("document.querySelectorAll('.favs.on .mc').length === 3 && !document.body.classList.contains('favs-on')"),
    'on Home the card shows the favourites with what is on'
  );
  await shot('16-home');
  await key(UP, 500);
  ok(await js("document.body.classList.contains('favs-on') && document.querySelectorAll('.favs .mc').length === 3"), 'and Up goes to them');
  await shot('17-home-favourites');
  await js(
    "window.__fm = 0; new MutationObserver(function (l) { __fm += l.length; }).observe(document.querySelector('.favs'), { childList: true, subtree: true }); 0"
  );
  await key(RIGHT);
  await key(LEFT);
  ok(
    (await js('__fm')) === 0 && (await js("document.querySelectorAll('.favs .mc.f').length")) === 1,
    'moving along them only moves the focus'
  );
  await js('homeFavs.focus(2); 0');
  ok(await js("document.querySelector('.favs .mc.f').getAttribute('data-i') === '2' && homeFavs.i === 2"), 'the pointer can focus one');
  await key(BACK, 300);
  ok(
    await js("!document.body.classList.contains('favs-on') && !document.querySelector('.favs .mc.f') && !stack.length"),
    'Back goes from them to the dock'
  );
  await js("homeFavs.list.forEach(function (x) { x.now = [1, 2, 'Ended long ago']; }); homeFavs.draw(); 0");
  ok(await js("!/Ended long ago/.test(document.querySelector('.favs').textContent)"), 'a programme that ended is not shown as on');
  await js("setFocus(1, dockIds().indexOf('__live') ? 0 : 1); 0");
  await sleep(350);
  ok(await js("getComputedStyle(document.querySelector('.favs')).visibility === 'hidden'"), 'and they leave with the focus');
  await js("setFocus(1, dockIds().indexOf('__live')); 0");
  await key(UP, 300);
  before = await js('__v.srcs.length');
  await key(RIGHT);
  const want = await text('.favs .mc.f .c1');
  await key(OK, 700);
  ok(
    (await js('LIVE.on')) && (await text('#lv .oname')) === want && (await js('__v.srcs.length')) === before + 1,
    'OK opens that channel at once'
  );
  ok(
    await js("!document.querySelector('.favs.on') && !document.body.classList.contains('favs-on')"),
    'and nothing of Home stays lit under it'
  );
  await key(LEFT, 400);
  await hold(OK, 800);
  await js("[].forEach.call(document.querySelectorAll('#lv-menu .mrow'), function (e, i, a) { if (i === a.length - 1) e.click(); }); 0");
  await sleep(300);
  ok(
    await js(
      "[].some.call(document.querySelectorAll('#lv .gr'), function (e) { return /Masqu|Hidden|Ausgebl|Verborg|Ocult/.test(e.textContent); })"
    ),
    'a hidden channel moves to a group of its own'
  );
  // no name in the groups is cut, in any language
  await key(LEFT, 200);
  for (const l of ['fr', 'de', 'nl', 'es', 'en']) {
    await js("window.__lang = window.__lang || LANG; LANG = '" + l + "'; LIVE.toggleGuide(); LIVE.toggleGuide(); 0");
    await key(LEFT, 150);
    await hold(UP, 1500);
    ok(
      await js(
        "[].every.call(document.querySelectorAll('#lv .gr span'), function (e) { var b = e.parentNode.className; e.parentNode.className = 'gr f'; var ok = e.scrollWidth <= e.clientWidth; e.parentNode.className = b; return ok; })"
      ),
      'the names of the groups are whole: ' + l
    );
    if (l === 'fr') await shot('18-groups-whole');
  }
  await js('LANG = __lang; 0');
  await key(BACK);
  await key(BACK, 500);

  // ---- the start when something is wrong: a fresh page, the service's answers made here ----
  const fresh = async () => {
    await send('Page.navigate', { url: BASE + '/home.html' });
    await sleep(1200);
    await until('window.LIVE');
    await js(
      "window.__fetch = window.fetch; window.__asked = []; window.__f = null; window.fetch = function (u, x) { u = String(u); __asked.push(u.replace(/^.*\\/api\\/live/, '')); return (__f && __f(u)) || __fetch(u, x); }; window.__json = function (o) { return Promise.resolve(new Response(JSON.stringify(o))); }; window.__status = { configured: true, saved: 5, channels: 0, epg: 0, state: 'idle', error: '', pairing: null }; 0"
    );
  };
  await fresh();
  await js(
    "__n = 0; __f = function (u) { return /live.channels/.test(u) && __n++ < 1 && Promise.reject(new Error('down')); }; LIVE.enter(); 0"
  );
  ok(
    await js("__asked.indexOf('/status') >= 0 && __asked.indexOf('/channels') >= 0 && __asked.indexOf('/state') >= 0"),
    'status, channels and favourites are asked for together'
  );
  await until("document.getElementById('lv-msg').textContent");
  ok(await until("document.getElementById('lv-osd').classList.contains('on')", 6000), 'channels that did not come are asked for again');
  await fresh();
  await js(
    "__f = function (u) { return /live.channels/.test(u) ? __json({ v: '', groups: [], channels: [] }) : /live.status/.test(u) && (__status.state = 'loading playlist', __json(__status)); }; LIVE.enter(); LIVE.exit(); LIVE.enter(); LIVE.exit(); LIVE.enter(); 0"
  );
  await sleep(300);
  await js('__asked = []; 0');
  await sleep(3300);
  ok(
    (await js("__asked.filter(function (u) { return u === '/channels'; }).length")) <= 4,
    'leaving and coming back while it loads leaves one that asks'
  );
  await key(OK, 200);
  ok(!(await on('lv-setup')), 'OK does nothing while it loads');
  await js(
    "__status.state = 'idle'; __status.error = 'server answered 404'; __f = function (u) { return /live.channels/.test(u) ? __json({ v: '', groups: [], channels: [] }) : /live.status/.test(u) && __json(__status); }; 0"
  );
  ok(
    await until("/404/.test(document.getElementById('lv-msg').textContent) && document.querySelector('#lv-msg .mh')"),
    'a playlist that failed says why'
  );
  if (!locale.startsWith('en')) ok(!/server answered/i.test(await text('#lv-msg')), 'in the language of the TV');
  await shot('19-no-channels');
  await key(OK, 300);
  ok(
    await until("document.querySelector('#lv-setup.on .sc') && document.querySelector('#lv-setup .sc').textContent"),
    'and OK opens the setup'
  );
  await shot('20-setup-again');
  await js('__f = null; 0');
  await key(BACK, 300);
  ok(await until("document.getElementById('lv-osd').classList.contains('on')", 6000), 'Back from there looks for the channels again');

  // ---- the title of a failure fits its reason ----
  const NOT =
      { fr: /ne peut pas être lue/, de: /kann nicht abgespielt/, nl: /kan niet worden/, es: /no se puede/ }[locale.slice(0, 2)] ||
      /cannot be played/,
    SILENT =
      { fr: /ne répond pas/, de: /antwortet nicht/, nl: /antwoordt niet/, es: /no responde/ }[locale.slice(0, 2)] || /does not answer/;
  for (const [reason, re] of [
    ['drm', NOT],
    ['gone', NOT],
    ['unreachable', SILENT],
  ]) {
    await js("__f = function (u) { return /live.probe/.test(u) && __json({ reason: '" + reason + "' }); }; 0");
    await key(56, 1200);
    await key(49, 40);
    await key(52, 1500);
    ok(re.test(await text('#lv-fail .ft')), 'a stream that fails: ' + reason + ': ' + (await text('#lv-fail .ft')));
    if (reason === 'gone') await shot('21-cannot-be-played');
  }
  await key(BACK, 300);
  ok(errors.length === 0, 'no script errors' + (errors.length ? ': ' + errors.join(' | ').slice(0, 1500) : ''));
  console.log(failed ? failed + ' of ' + checks + ' checks failed' : 'all ' + checks + ' checks passed');
  done(failed ? 1 : 0);
} catch (e) {
  console.error(e);
  done(1);
}
