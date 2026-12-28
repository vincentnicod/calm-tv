// How fast Live TV's screens are, in a browser on this computer: the built launcher with a made-up catalogue, the processor slowed down.
//   node tools/live-perf.mjs [--at <folder>] [--channels 10000] [--runs 3] [--json]     (Node 22+; CHROME=<path>; about a minute)
// --at measures another checkout with this same tool: measure two versions one after the other on a quiet computer and compare those. The numbers
// are not those of a TV (another processor and browser, no video plane); tools/perf-tv.sh reads real ones. Look at the spread first: a smaller
// difference is noise. Port 8765, or CALMTV_CHECK_PORT.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url),
  args = process.argv.slice(2),
  opt = n => (args.includes(n) ? args[args.indexOf(n) + 1] : ''),
  ROOT = path.resolve(opt('--at') || path.join(path.dirname(fileURLToPath(import.meta.url)), '..')),
  N = +opt('--channels') || 10000,
  RUNS = +opt('--runs') || 3,
  SLOWER = 6,
  PORT = +process.env.CALMTV_CHECK_PORT || 8765,
  BASE = 'http://127.0.0.1:' + PORT,
  sleep = ms => new Promise(r => setTimeout(r, ms));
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

// a video that pretends, and the time from a key to the frame that answers it
const FAKE = `<script>window.webOSSystem={launchParams:"{}",locale:"fr-FR"};
(function(){var P=HTMLMediaElement.prototype;
function go(v){clearInterval(v._i);clearTimeout(v._t);v._p=true;v._c=0;v._run=false;if(!v._s)return;
v._t=setTimeout(function(){v._run=true;v._p=false;v.dispatchEvent(new Event('playing'));
v._i=setInterval(function(){if(!v._p){v._c+=.25;v.dispatchEvent(new Event('timeupdate'))}},250)},60)}
Object.defineProperty(P,'src',{get:function(){return this._s||''},set:function(u){this._s=u;go(this)}});
Object.defineProperty(P,'currentTime',{get:function(){return this._c||0},set:function(x){this._c=x}});
Object.defineProperty(P,'paused',{get:function(){return this._p!==false}});
Object.defineProperty(P,'readyState',{get:function(){return this._run?4:0}});
Object.defineProperty(P,'videoHeight',{get:function(){return 1080}});
P.load=function(){clearInterval(this._i);clearTimeout(this._t);this._s='';this._run=false};
P.play=function(){this._p=false;return Promise.resolve()};P.pause=function(){this._p=true};
var T=window.__t={keys:[],frames:[]};
function painted(f){requestAnimationFrame(function(){var c=new MessageChannel();c.port1.onmessage=function(){f(performance.now())};c.port2.postMessage(0)})}
function seen(e){var t=e.timeStamp;painted(function(n){T.keys.push(n-t)})}
addEventListener('keydown',seen,true);addEventListener('input',seen,true);
T.open=function(){return new Promise(function(r){var t=performance.now();LIVE.enter();(function f(){
if(document.getElementById('lv-osd').classList.contains('on')&&document.querySelector('#lv .oname'))painted(function(n){r(n-t)});else requestAnimationFrame(f)})()})};
T.film=function(on){T.run=on;if(!on)return;T.frames=[];(function f(n){T.frames.push(n);if(T.run)requestAnimationFrame(f)})(performance.now())};
})();</script>`;

// what the service answers (the shapes of docs/api.md)
const groups = Array.from({ length: Math.ceil(N / 100) }, (_, i) => 'FR| Groupe ' + i),
  channels = Array.from({ length: N }, (_, i) => {
    const g = groups[Math.floor(i / 100)],
      q = i % 2 ? 'FHD' : 'HD',
      url = BASE + '/live/me/pw/' + (i + 1),
      logo = BASE + '/logo/' + i + '.svg';
    return [i + 1, 'ch' + i, `FR| Chaîne ${i} ${q}`, g, logo, url + '.ts', 'x' + (i + 1), 'FR', '', q, 0, [g], [[url + '9.ts', 'SD']]];
  }),
  now = Math.floor(Date.now() / 1000),
  prog = (id, k) => [now - 1200 + k * 3600, now + 2400 + k * 3600, `Émission ${k} de ${id}`, 'Un résumé inventé.'],
  all = JSON.stringify({ v: '1-1', groups, channels });
function answer(u) {
  const p = u.pathname.slice(10),
    q = u.searchParams;
  if (p === 'channels') return q.get('v') === '1-1' ? '{"same":true,"v":"1-1"}' : all;
  if (p === 'status')
    return JSON.stringify({ configured: true, source: 'provider', saved: 1, until: 0, channels: N, epg: 9, state: 'idle', error: '' });
  if (p === 'state') return '{"fav":["x5","x9"],"recent":["x250"],"failed":{},"hidden":[]}';
  if (p === 'home') return '{"favourites":[]}';
  if (p !== 'epg') return '{"returnValue":true}';
  const o = {};
  for (const id of q
    .getAll('ids')
    .flatMap(x => x.split(','))
    .concat(q.getAll('id'))
    .filter(Boolean))
    o[id] = q.get('full') ? { list: [0, 1, 2, 3, 4, 5].map(k => prog(id, k)) } : { now: prog(id, 0), next: prog(id, 1) };
  return JSON.stringify(o);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'calmtv-perf-'));
process.env.CALMTV_DIR = tmp;
const theme = require(path.join(ROOT, 'helper', 'theme.js')).create({
  config: require(path.join(ROOT, 'helper', 'config.js')).memory({ theme: { id: 'classic' } }),
  noStartup: true,
});
const page = fs
  .readFileSync(path.join(ROOT, 'app', 'index.html'), 'utf8')
  .split('http://127.0.0.1:8765')
  .join(BASE)
  .replace('<script>', () => FAKE + '<script>');
const conf = { theme: theme.resolved(), options: { liveTv: true }, dock: ['app.1', '__live', 'app.0'], scene: 'lac' };
const srv = http.createServer((q, r) => {
  const u = new URL(q.url, BASE),
    p = u.pathname;
  q.resume();
  r.setHeader('Access-Control-Allow-Origin', '*');
  r.setHeader('Access-Control-Allow-Headers', 'content-type');
  if (p === '/home.html') return r.writeHead(200, { 'content-type': 'text/html' }), r.end(page);
  if (/^\/(scene-[a-z-]+\.jpg|font-[a-z-]+\.woff2)$/.test(p)) return r.end(fs.readFileSync(path.join(ROOT, 'app', p.slice(1))));
  if (/^\/(logo|icon)\//.test(p)) {
    r.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'max-age=600' });
    return r.end(
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" rx="20" fill="#357"/></svg>'
    );
  }
  r.setHeader('content-type', 'application/json');
  if (p.startsWith('/api/live/')) return r.end(answer(u));
  if (p === '/api/apps')
    return r.end(
      JSON.stringify({ apps: ['Netflix', 'Plex'].map((t, i) => ({ id: 'app.' + i, title: t })), config: conf, usage: {}, version: '9.9.9' })
    );
  r.end('{"returnValue":true,"devices":[]}');
});
await new Promise((res, rej) => srv.on('error', rej).listen(PORT, '127.0.0.1', res)).catch(e => {
  console.error('port ' + PORT + ': ' + e.message);
  process.exit(2);
});

const port = 9900 + Math.floor(Math.random() * 90);
const flags = ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--no-first-run', '--js-flags=--expose-gc'];
const chrome = spawn(
  chromePath,
  flags.concat('--remote-debugging-port=' + port, '--user-data-dir=' + path.join(tmp, 'chrome'), '--window-size=1920,1080', 'about:blank'),
  { stdio: 'ignore' }
);
const rows = {},
  add = (name, v) => (rows[name] = rows[name] || []).push(...[].concat(v));
let code = 0;
try {
  let tab;
  for (let i = 0; i < 100 && !tab; i++) {
    await sleep(100);
    const l = await fetch('http://127.0.0.1:' + port + '/json').then(
      r => r.json(),
      () => []
    );
    tab = l.find(t => t.type === 'page');
  }
  if (!tab) throw new Error('the browser did not start');
  const ws = new WebSocket(tab.webSocketDebuggerUrl),
    pend = new Map();
  let id = 0;
  await new Promise(r => ws.addEventListener('open', r));
  ws.addEventListener('message', m => {
    const d = JSON.parse(m.data);
    if (d.id) pend.get(d.id)(d.result || {}), pend.delete(d.id);
    else if (d.method === 'Runtime.exceptionThrown')
      console.error('in the page: ' + JSON.stringify(d.params.exceptionDetails).slice(0, 400));
  });
  const send = (method, params = {}) =>
    new Promise(r => {
      pend.set(++id, r);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const js = async e => {
    const x = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true });
    if (x.exceptionDetails) throw new Error('in the page: ' + (x.exceptionDetails.exception?.description || e));
    return x.result.value;
  };
  const key = async (c, wait, repeat) => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: c, autoRepeat: !!repeat });
    if (!repeat) await send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: c });
    await sleep(wait);
  };
  const until = async e => {
    for (let i = 0; i < 200; i++) {
      if (await js('!!(' + e + ')')) return;
      await sleep(50);
    }
    throw new Error('waited for: ' + e);
  };
  // the page's work so far, in ms
  const work = async () => {
    const m = {};
    for (const x of (await send('Performance.getMetrics')).metrics) m[x.name] = x.value * 1000;
    return m.TaskDuration;
  };
  // a key pressed several times: how long until its paint, and the work it makes
  const press = async (name, count, step) => {
    await js('__t.keys=[];0');
    const w = await work();
    for (let i = 0; i < count; i++) await step(i);
    await sleep(100);
    add(name + ', to the paint', await js('__t.keys'));
    add(name + ', work', ((await work()) - w) / count);
  };
  const heap = async () => {
    await js('gc();gc();0');
    return (await send('Runtime.getHeapUsage')).usedSize / 1048576;
  };
  const [LEFT, UP, DOWN, BACK, BLUE] = [37, 38, 40, 461, 406];
  await send('Runtime.enable');
  await send('Performance.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  for (let run = 0; run < RUNS; run++) {
    await send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await send('Page.navigate', { url: BASE + '/home.html?' + run });
    await sleep(700);
    await until("window.LIVE && document.readyState === 'complete'");
    await js('localStorage.clear();0');
    const home = await heap();
    await send('Emulation.setCPUThrottlingRate', { rate: SLOWER });
    add('first opening, to the banner', await js('__t.open()'));
    await sleep(500);
    await js('LIVE.exit();0');
    await sleep(300);
    add('second opening, to the banner', await js('__t.open()'));
    await sleep(700);
    await press('Up, next channel', 6, () => key(UP, 330));
    for (let i = 0; i < 3; i++) {
      await press('Left, the list opens', 1, () => key(LEFT, 300));
      if (i < 2) await key(BACK, 150);
    }
    await press('Down in the list', 10, () => key(DOWN, 130));
    await js('__t.film(true);0');
    await press('Down held in the list', 40, () => key(DOWN, 45, true));
    await js('__t.film(false);0');
    const f = await js('__t.frames');
    let lost = 0;
    for (let i = 1; i < f.length; i++) lost += Math.max(0, Math.round((f[i] - f[i - 1]) / (1000 / 60)) - 1);
    add('Down held: frames dropped, %', (lost / (lost + f.length)) * 100);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: DOWN });
    await key(LEFT, 200);
    await press('Down in the groups', 8, () => key(DOWN, 200));
    await key(BLUE, 500);
    await press('a letter in the search', 8, i => send('Input.insertText', { text: 'chaîne 1'[i] }).then(() => sleep(250)));
    await js('LIVE.exit();LIVE.enter();0');
    await sleep(500);
    await until("!document.getElementById('lv-osd').classList.contains('on')");
    const w = await work();
    await sleep(1500);
    add('nothing on screen, work per second', ((await work()) - w) / 1.5);
    add('memory of the page for Live TV, MB', (await heap()) - home);
  }
} catch (e) {
  console.error(e.message);
  code = 1;
} finally {
  chrome.kill();
  srv.closeAllConnections();
  srv.close();
  await sleep(500);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
const r1 = x => Math.round(x * 10) / 10;
for (const k in rows) {
  const s = rows[k].sort((a, b) => a - b);
  rows[k] = { median: r1(s[s.length >> 1]), min: r1(s[0]), max: r1(s[s.length - 1]) };
}
if (args.includes('--json')) console.log(JSON.stringify(rows, null, 1));
else {
  console.log(N + ' channels, processor ' + SLOWER + ' times slower, ms unless said otherwise: median [lowest - highest]');
  for (const k in rows) console.log(k.padEnd(44) + String(rows[k].median).padStart(8) + '  [' + rows[k].min + ' - ' + rows[k].max + ']');
}
process.exit(code);
