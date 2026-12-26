// Runs every page a TV gets (launcher, manager, Inputs picker, notification card, the Live TV app of the native Home) in the browser engines of older TVs: Chromium 68 (webOS 5) and Chromium 79
// (webOS 6), headless, against a stand-in for the TV's service on 127.0.0.1:8765. It fails when a page throws a script error or does
// not draw what it should (tiles, rows, inputs). A current Chrome hides such problems: these versions lack features it has.
//   node tools/oldchrome.js                 both engines
//   node tools/oldchrome.js --shots <dir>   also saves a screenshot of each page per engine
//   node tools/oldchrome.js --serve         only the stand-in with its pages: native/tests/pages.mjs opens them in a current browser
// Where the old engines cannot run it downloads nothing and ends with 3: not run is not passed. The same when one cannot be downloaded.
// The engines are pinned (tools/engines.js), kept in ~/.cache/cleanyourtv and looked at before the first page: another program or another
// version ends it with 1. Linux x64 and macOS (x64, or Apple silicon with Rosetta). Runs on Node 8, and builds the Live TV app with the
// current Node of this computer (native/live/build.mjs).
'use strict';
const fs = require('fs'),
  os = require('os'),
  path = require('path'),
  http = require('http'),
  cp = require('child_process');
const engines = require('./engines.js');

const ROOT = path.join(__dirname, '..');
const CACHE = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'cleanyourtv');
const PLAT = process.platform === 'darwin' ? 'mac' : process.platform === 'linux' && process.arch === 'x64' ? 'linux' : '';
const args = process.argv.slice(2);
const only = args.indexOf('--serve') >= 0;
const shots = args.indexOf('--shots') >= 0 ? path.resolve(args[args.indexOf('--shots') + 1]) : '';

let failed = 0;
const ok = (c, name) => {
  console.log((c ? 'ok   ' : 'FAIL ') + name);
  if (!c) failed++;
};

// ---- the stand-in service: a few made-up apps, two inputs, the replies recorded in tools/test/golden/api.json ----
const golden = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'test', 'golden', 'api.json'), 'utf8').replace(/<version>/g, '9.9.9'));
const NAMES = ['Streaming', 'Video', 'Music', 'Photos', 'Games', 'Browser', 'News', 'Weather', 'Sports', 'Movies', 'Kids', 'Radio'];
const apps = NAMES.map((n, i) => ({ id: 'app.' + i, title: n, hue: (i * 47) % 360 }));
const icon = a =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="hsl(' +
  a.hue +
  ',62%,46%)"/><circle cx="128" cy="116" r="54" fill="#fff"/></svg>';
const theme = require(path.join(ROOT, 'helper', 'theme.js')).create({
  config: require(path.join(ROOT, 'helper', 'config.js')).memory({}),
  noStartup: true,
});
// in front of the page's own script: report script errors on <html data-errors>, and the TV's webOSSystem with the page's launch parameters
// For the page as text nothing is drawn, so no frame ever comes in the old engines: a timer stands in for it there, not in the pictures
let drawn = true;
const PROBE = params =>
  '<script>' +
  (drawn ? '' : 'window.requestAnimationFrame=function(f){return setTimeout(function(){f(performance.now())},16)};') +
  'window.onerror=function(m,s,l){var h=document.documentElement;h.setAttribute("data-errors",(h.getAttribute("data-errors")||"")+m+" (line "+l+"); ")};' +
  'window.webOSSystem={launchParams:' +
  JSON.stringify(JSON.stringify(params || {})) +
  ',locale:"en-GB",hide:function(){},activate:function(){},platformBack:function(){},setInputRegion:function(){},setKeyMask:function(){}};</script>';
const page = (f, params) => fs.readFileSync(path.resolve(ROOT, f), 'utf8').replace('<script>', PROBE(params) + '<script>');
const NOTE = { title: 'Front door', text: 'Somebody is at the door', image: 'http://127.0.0.1:8765/icon/app.1', seconds: 60 };
// [name, file, what it draws, how many at least, milliseconds of page time to wait, launch parameters]
const LIVE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cytv-livepage-'));
const PROGRAMS = fs.mkdtempSync(path.join(os.tmpdir(), 'cytv-engines-')); // the engines of this run
process.on('exit', () => cp.spawnSync('rm', ['-rf', LIVE_DIR, PROGRAMS]));
const PAGES = [
  ['launcher', 'app/index.html', /class="tile[ "]/g, 8, 8000],
  // no saved dock: the favourites found by name (YouTube AdFree, an IPTV player) and the HDMI card with its port, drawn as glyphs
  ['launcher-favourites', 'app/index.html', /class="(?:tile gl gl-|chip on)/g, 4, 8000],
  ['manager', 'manager/app/index.html', /class="row[ "]/g, 5, 8000],
  ['picker', 'picker/app/index.html', /class="chip[ "]/g, 2, 3000],
  // the same app as Quick settings: four rows filled from the service
  ['picker-quick', 'picker/app/index.html', /class="qr[ "]/g, 4, 3000, { panel: 'quick' }],
  // a card with its picture, faded in
  ['notify', 'notify/app/index.html', /id="card" class="on|id="title">Front door<|id="img" alt="" src=/g, 3, 3000, NOTE],
  // the native Home's Live TV app, opened on its guide: a row for each channel, and what is on now
  ['live', path.join(LIVE_DIR, 'index.html'), /class="crow[ "]|Now on \d/g, 10, 6000, { guide: true, clock: '24h' }],
];
// apps the Calm favourites find by their names
const FAVOURITES = [
  { id: 'youtube.leanback.v4', title: 'YouTube AdFree', hue: 0 },
  { id: 'com.siptv.smartiptv', title: 'Smart IPTV', hue: 250 },
];
// five channels with a guide, for the Live TV app
const channels = NAMES.slice(0, 5).map((n, i) => [
  i + 1,
  'ch.' + i,
  n + ' TV',
  'News',
  '',
  '/none/' + i,
  'k' + i,
  'CH',
  'French',
  'HD',
  0,
  ['News'],
  [],
]);
const guide = ids => {
  const now = Math.floor(Date.now() / 1000),
    out = {};
  ids.forEach(id => {
    const n = id.split('.')[1];
    out[id] = { now: [now - 600, now + 1200, 'Now on ' + n, ''], next: [now + 1200, now + 3000, 'Later on ' + n, ''] };
    out[id].list = [out[id].now, out[id].next];
  });
  return out;
};
let current = ''; // the page being run: the stand-in answers per page
let agent = ''; // the browser that asked for it
const marks = []; // what the pages log (perf lines: tools/perf-tv.sh reads the same on a TV)
function serve() {
  const srv = http.createServer((q, r) => {
    const u = q.url.split('?')[0];
    r.setHeader('Access-Control-Allow-Origin', '*');
    r.setHeader('Access-Control-Allow-Headers', 'content-type');
    if (q.method === 'OPTIONS') return r.writeHead(204), r.end();
    const json = o => (r.writeHead(200, { 'content-type': 'application/json' }), r.end(JSON.stringify(o)));
    const p = PAGES.filter(x => '/' + x[0] + '.html' === u)[0];
    if (p) {
      current = p[0];
      agent = q.headers['user-agent'] || '';
      return r.writeHead(200, { 'content-type': 'text/html' }), r.end(page(p[1], p[5]));
    }
    if (u === '/qrcode.js')
      return (
        r.writeHead(200, { 'content-type': 'text/javascript' }),
        r.end(fs.readFileSync(path.join(ROOT, 'third-party', 'qrcode-generator', 'qrcode.js')))
      );
    if (u.indexOf('/api/theme/') === 0) return theme.handle(q, r, u, async () => ({}));
    if (u === '/api/apps')
      return json(
        current === 'launcher-favourites'
          ? {
              apps: apps.concat(FAVOURITES).map(a => ({ id: a.id, title: a.title })),
              config: { theme: theme.resolved() },
              usage: {},
              version: '9.9.9',
            }
          : {
              apps: apps.map(a => ({ id: a.id, title: a.title })),
              config: { dock: apps.slice(0, 4).map(a => a.id), theme: theme.resolved() },
              usage: {},
              version: '9.9.9',
            }
      );
    if (u === '/api/inputs')
      return json({
        devices: [
          { id: 'HDMI_1', appId: 'com.webos.app.hdmi1', port: 1, label: 'Game console', connected: true, hdmiPlugIn: true },
          { id: 'HDMI_2', appId: 'com.webos.app.hdmi2', port: 2, label: 'HDMI 2', connected: false, hdmiPlugIn: false },
        ],
      });
    if (u === '/api/manager/status') return json(golden['manager status'].body);
    if (u === '/api/quick')
      return json({
        picture: { value: 'cinema', values: ['vivid', 'normal', 'cinema', 'filmMaker'] },
        sound: { value: 'aiSoundPlus', values: ['aiSoundPlus', 'standard', 'movie'] },
        sleep: { value: '30', values: ['off', '10', '20', '30', '60'], endsAt: Date.now() + 1800000 },
      });
    if (u === '/api/live/status') return json({ configured: true, channels: 5, epg: 5, state: 'ok', error: '', pairing: null });
    if (u === '/api/live/channels') return json({ groups: ['News'], channels });
    if (u === '/api/live/state') return json({ fav: [], recent: [], failed: {} });
    if (u === '/api/live/epg') return json(guide(decodeURIComponent((/ids=([^&]*)/.exec(q.url) || [])[1] || '').split(',')));
    if (u === '/api/log') {
      marks.push(decodeURIComponent(q.url.split('m=')[1] || ''));
      return json({});
    }
    const m = /^\/icon\/(app\.\d+)$/.exec(u);
    if (m) return r.writeHead(200, { 'content-type': 'image/svg+xml' }), r.end(icon(apps[+m[1].split('.')[1]]));
    const fav = FAVOURITES.filter(a => '/icon/' + a.id === u)[0];
    if (fav) return r.writeHead(200, { 'content-type': 'image/svg+xml' }), r.end(icon(fav));
    json({ returnValue: true });
  });
  return new Promise((res, rej) => {
    srv.on('error', rej);
    srv.listen(8765, '127.0.0.1', () => res(srv));
  });
}

// asynchronous on purpose: the stand-in service runs in this process and must keep answering while the browser loads the page
function run(bin, url, extra, budget) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cytv-chromium-'));
  const argv = [
    '--headless',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    '--user-data-dir=' + dir,
    '--window-size=1920,1080',
    '--virtual-time-budget=' + (budget || 8000),
  ];
  return new Promise(resolve => {
    cp.execFile(bin, argv.concat(extra, [url]), { encoding: 'utf8', timeout: 45000, maxBuffer: 32 << 20 }, (e, stdout, stderr) => {
      cp.spawnSync('rm', ['-rf', dir]);
      resolve({ status: e ? e.code || 1 : 0, error: e && e.killed ? 'timed out' : '', stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

(async () => {
  const cannot = !PLAT
    ? 'the old Chromium builds exist for Linux x64 and macOS only'
    : process.platform === 'darwin' && cp.spawnSync('arch', ['-x86_64', '/usr/bin/true']).status !== 0
      ? 'the old Chromium builds need Rosetta on this Mac'
      : '';
  if (cannot && !only) {
    console.log('NOT RUN: ' + cannot);
    process.exit(3);
  }
  // every engine first: nothing counts before it is certain what runs
  const ready = [];
  try {
    if (!only)
      for (const e of engines.ENGINES) {
        const it = engines.unpack(e, PLAT, CACHE, fs.mkdtempSync(path.join(PROGRAMS, e.rev + '-')));
        console.log(e.name + ' says: ' + it.says);
        ready.push([e, it.bin]);
      }
  } catch (err) {
    console.log((err.absent ? 'NOT RUN: ' : 'FAIL ') + err.message);
    process.exit(err.absent ? 3 : 1);
  }
  const built = cp.spawnSync('node', [path.join(ROOT, 'native', 'live', 'build.mjs'), LIVE_DIR], { encoding: 'utf8' });
  if (built.status !== 0) {
    console.log('FAIL the Live TV app was not built, it needs a current Node on the PATH: ' + (built.stderr || built.error || ''));
    process.exit(1);
  }
  const srv = await serve().catch(e => {
    console.error('port 8765 is in use: ' + e.message);
    process.exit(2);
  });
  if (only) {
    // [name, what it draws, how many at least]; it ends with the program that started it
    console.log(JSON.stringify(PAGES.map(p => [p[0], p[2].source, p[3]])));
    process.stdin.resume().on('end', () => process.exit(0));
    return;
  }
  if (shots) cp.spawnSync('mkdir', ['-p', shots]);
  try {
    for (const [e, bin] of ready) {
      for (const p of PAGES) {
        const url = 'http://127.0.0.1:8765/' + p[0] + '.html';
        // headless Chromium 79 on Linux now and then fails to hand over the page ("Failed to serialize document") or hangs, and Chromium 68
        // now and then hands over an empty document (<html><head></head><body></body></html>) instead of the page: try again until the
        // dump holds the page itself (the stand-in's webOSSystem script is in every page). Five tries were not always enough on a busy
        // runner (Chromium 79's "Failed to serialize document: Uncaught" on a different page each run): pause between tries, and give
        // the later ones a longer budget in case the dump was taken while the page was still busy
        let r = null,
          tries = 0;
        agent = '';
        for (; tries < 8; tries++) {
          if (tries) await new Promise(res => setTimeout(res, 1000));
          drawn = false;
          r = await run(bin, url, ['--dump-dom'], tries < 4 ? p[4] : (p[4] || 8000) * 2);
          drawn = true;
          // its clock runs ahead of the stand-in's answers: what is not there yet is no fault before the last try
          if (r.status === 0 && (r.stdout || '').indexOf('webOSSystem') >= 0 && (r.stdout.match(p[2]) || []).length >= p[3]) break;
        }
        if (tries) console.log('     ' + e.name + ': ' + p[0] + ' needed ' + Math.min(tries + 1, 8) + ' tries (a flaky old engine)');
        const dom = r.stdout || '';
        const errs = (/data-errors="([^"]*)"/.exec(dom) || [])[1] || '';
        const n = (dom.match(p[2]) || []).length;
        const same = engines.major(agent) === e.major;
        ok(
          r.status === 0 && dom.indexOf('<body') >= 0 && same,
          e.name +
            ': ' +
            p[0] +
            ' loads' +
            (r.status ? ' (' + (r.error || r.stderr.slice(-300)) + ')' : same ? '' : ' (opened by ' + (agent || 'nobody') + ')')
        );
        ok(!errs, e.name + ': ' + p[0] + ' runs without script errors' + (errs ? ': ' + errs : ''));
        ok(
          n >= p[3],
          e.name +
            ': ' +
            p[0] +
            ' draws its content (' +
            n +
            ' found, ' +
            p[3] +
            ' expected)' +
            (n >= p[3]
              ? ''
              : '\n  page: ' +
                dom.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').slice(0, 600) +
                '\n  browser: ' +
                (r.stderr || '').slice(-600))
        );
        const took = marks.filter(m => /^perf launcher ready /.test(m)).pop();
        if (p[0] === 'launcher' && took)
          console.log('     ' + e.name + ': launcher ready ' + took.split(' ').pop() + ' ms after the page load (this computer, not a TV)');
        marks.length = 0;
        if (shots) await run(bin, url, ['--screenshot=' + path.join(shots, e.rev + '-' + p[0] + '.png')], p[4]);
      }
    }
  } catch (err) {
    ok(false, String(err.message || err));
  }
  srv.close();
  console.log(failed ? failed + ' check(s) failed in old Chromium' : 'the pages work in Chromium 68 and 79');
  process.exit(failed ? 1 : 0);
})();
