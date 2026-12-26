// Live TV as the TV gets it (live/build.mjs) in a browser, with Classic's real service part (helper/live.js), a made-up playlist and
// guide, and short films recorded by the browser itself. Nothing leaves this machine.   node tests/live.mjs [guide|player|waits] [--shots]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build, changed } from '../live/build.mjs';
import { open, program, sleep } from './browser.mjs';
if (!program) {
  console.error('Chrome was not found: set CHROME to its path');
  process.exit(2);
}
const PARTS = ['guide', 'player', 'waits'],
  part = PARTS.find(p => process.argv.includes(p));
if (!part) {
  // all at the same time, each with its own browser and service
  const run = p =>
    new Promise(done =>
      spawn(process.execPath, [import.meta.filename, p, ...process.argv.slice(2)], { stdio: 'inherit' }).once('exit', done)
    );
  process.exit((await Promise.all(PARTS.map(run))).some(Boolean) ? 1 : 0);
}
const require = createRequire(import.meta.url),
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'calm-live-data-')),
  target = path.join(import.meta.dirname, '..', 'target');
process.env.CYTV_LIVE_DIR = tmp;
const helper = require('../../helper/live.js'),
  live = helper.create({});

let failed = 0;
const ok = (good, name) => {
  console.log((good ? 'ok   ' : 'FAIL ') + name);
  if (!good) failed++;
};
const same = (got, wanted, name) => {
  const good = JSON.stringify(got) === JSON.stringify(wanted);
  ok(good, name + (good ? '' : '\n  got    ' + JSON.stringify(got) + '\n  wanted ' + JSON.stringify(wanted)));
};

// ---- the television station ----
const films = {}, // by width of the picture
  asked = [], // streams the page asked for
  launched = [];
let base = '',
  origin = 0,
  answer = true, // whether the service starts Home
  trouble = true,
  slow = null, // looking why a stream fails takes a second
  hold = null; // what the service answers instead: for the status, the channels and pairing
const calls = []; // what the page asked the service
const text = (res, body, type, code = 200) => (res.writeHead(code, { 'content-type': type }), res.end(body));
const STREAMS = {
  one: r => text(r, films[320], 'video/webm'),
  two: r => text(r, films[640], 'video/webm'),
  gone: r => text(r, 'no', 'text/plain', 404),
  refused: r => text(r, 'no', 'text/plain', 403),
  broken: r => text(r, 'no', 'text/plain', 500),
  page: r => text(r, '<!doctype html><p>Sign in', 'text/html'),
  drm: r => text(r, '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x"\n#EXTINF:10,\na.ts\n', 'application/x-mpegurl'),
  // stops in the middle while the station has trouble
  stops: r => {
    if (!trouble) return STREAMS.two(r);
    r.writeHead(200, { 'content-type': 'video/webm' });
    const size = films[320].length / 20;
    for (let i = 0; i < 16; i++) setTimeout(() => r.write(films[320].subarray(i * size, (i + 1) * size)), i * 40);
  },
};
const channel = (name, attrs, ...streams) =>
  streams.map(([stream, id = '']) => `#EXTINF:-1 ${attrs.replace('$', id)},${name}\n${base}/tv/${stream}`).join('\n');
const playlist = () =>
  [
    `#EXTM3U x-tvg-url="${base}/guide.xml"`,
    channel('Nieuws HD', 'tvg-id="news.nl" tvg-country="NL" tvg-language="Dutch" group-title="News;World"', ['one']),
    channel(
      'Journal',
      'tvg-id="$" tvg-country="CH" tvg-language="French" group-title="News"',
      ['gone', 'journal.ch@SD'],
      ['two', 'journal.ch@HD']
    ),
    channel('Kids [Not 24/7]', 'tvg-country="CH" tvg-language="French" group-title="Kids"', ['two']),
    channel('Stops', 'group-title="Tests"', ['stops']),
    ...['gone', 'refused', 'broken', 'page', 'drm'].map(s => channel('Bad ' + s, 'group-title="Tests"', [s])),
    `#EXTINF:-1 group-title="Tests",Away\nhttp://127.0.0.1:9/away`,
    ...Array.from({ length: 12 }, (_, i) => channel('Film ' + (i + 1), 'group-title="Films"', ['one'])),
  ].join('\n');
const stamp = min => new Date(Date.now() + min * 60000).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
const programme = (id, from, to, title, about = '') =>
  `<programme start="${stamp(from)}" stop="${stamp(to)}" channel="${id}">\n<title>${title}</title>\n<desc>${about}</desc>\n</programme>`;
const guide = () =>
  `<tv>\n<channel id="kids.guide">\n<display-name>Kids [Not 24/7]</display-name>\n</channel>\n` +
  [
    programme('news.nl', -30, 30, 'Morning &amp; News', 'The day in short.'),
    programme('news.nl', 30, 60, 'Weather'),
    programme('news.nl', 60, 90, 'Sport'),
    programme('kids.guide', -10, 50, 'Drawing'),
  ].join('\n') +
  '\n</tv>';
const read = req => new Promise(done => (b => req.on('data', c => b.push(c)).on('end', () => done(Buffer.concat(b))))([]));

let page = '';
const server = http.createServer(async (req, res) => {
  const u = req.url.split('?')[0];
  if (u === '/' || u === '/studio') return text(res, u === '/' ? page : '<!doctype html>', 'text/html');
  if (u.startsWith('/film/')) return (films[u.slice(6)] = await read(req)), text(res, 'ok', 'text/plain');
  if (u === '/list.m3u') return text(res, playlist(), 'text/plain');
  if (u === '/film.ts') {
    // no playlist, and it never ends
    const t = setInterval(() => res.write(Buffer.alloc(100000, 71)), 5);
    return res.on('close', () => clearInterval(t)).on('error', () => {});
  }
  if (u === '/guide.xml') return text(res, guide(), 'text/xml');
  if (u.startsWith('/tv/')) {
    // the player, not the service that looks why a stream fails
    if (req.headers['user-agent'] !== 'cleanyourtv-live') asked.push(u.slice(4));
    return STREAMS[u.slice(4)](res);
  }
  if (u.startsWith('/api/live/')) calls.push(u.slice(10));
  const instead = hold && (await hold(u.slice(10)));
  if (instead === 'away') return req.socket.destroy();
  if (instead) return text(res, JSON.stringify(instead), 'application/json');
  if (slow && u === '/api/live/probe') await sleep(1000), slow();
  if (u.startsWith('/api/live/')) return live.handle(req, res, u, async () => JSON.parse((await read(req)).toString() || '{}'));
  if (u === '/api/launch') {
    launched.push(JSON.parse(await read(req)));
    if (answer) return text(res, '{"returnValue":true}', 'application/json');
    return req.socket.destroy();
  }
  text(res, '{}', 'application/json');
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
origin = server.address().port;
base = 'http://127.0.0.1:' + origin;
page = build();
// the page as it is, with this port and shorter patience
for (const [a, b] of [
  ['http://127.0.0.1:8765', base],
  ['START_MS = 15000', 'START_MS = 2500'],
  ['STALL_MS = 8000', 'STALL_MS = 1200'],
]) {
  if (page.split(a).length !== 2) throw Error('The page no longer has ' + a);
  page = page.replace(a, b);
}

// What the TV gives a page, and a way to send it to the back
const tv = await open(`
  window.closed_ = 0; window.close = function () { closed_++; };
  window.webOSSystem = { locale: (/locale=([\\w-]+)/.exec(location.search) || [0, 'en-GB'])[1], launchParams: '{"live":true,"clock":"24"}' };
  var hidden_ = false;
  Object.defineProperty(document, 'hidden', { get: function () { return hidden_; } });
  function front(on) { hidden_ = !on; document.dispatchEvent(new Event('visibilitychange')); }
  function relaunch(p) { webOSSystem.launchParams = JSON.stringify(p); document.dispatchEvent(new Event('webOSRelaunch')); }
  function el(id) { return document.getElementById(id); }
  // right after a visit the page may not have it yet
  function on(id) { return !!el(id) && el(id).classList.contains('on'); }
  function said(id) { return on(id) ? el(id).innerText : ''; }
  function row() { var f = document.querySelector('.crow.f .nm'); return f ? f.textContent : ''; }
  function film() { var v = document.querySelector('video'); return v && v.currentTime > 0 ? v.videoWidth : 0; }
`);
const OK = 13,
  LEFT = 37,
  UP = 38,
  RIGHT = 39,
  DOWN = 40,
  BACK = 461,
  RED = 403,
  GREEN = 404,
  YELLOW = 405,
  BLUE = 406,
  GUIDE = 458;
const press = async (...keys) => {
  for (const k of keys) await tv.key(k);
};
const see = async (what, name, ms) => {
  const good = await tv.until(what, ms);
  ok(good, name + (good ? '' : '\n  on screen ' + (await tv.js('document.body.innerText')).replace(/\n+/g, ' | ').slice(0, 400)));
};
const rows = () => tv.js("[].map.call(document.querySelectorAll('.crow .nm'), function (e) { return e.textContent; })");
const tab = () => tv.js("document.querySelector('.ctab.on').textContent");
const shots = process.argv.includes('--shots');
const shot = async name => {
  if (!shots) return;
  await sleep(300);
  await tv.shot(path.join(target, 'live-' + name + '.png'));
};
const state = async () => (await fetch(base + '/api/live/state')).json();

try {
  await tv.go(base + '/studio');
  await tv.until("location.pathname === '/studio'");
  await tv.js(`Promise.all([[320, 180], [640, 360]].map(function (size) {
    var c = document.createElement('canvas'), x = c.getContext('2d'), n = 0;
    c.width = size[0]; c.height = size[1];
    var sound = new AudioContext(), o = sound.createOscillator(), to = sound.createMediaStreamDestination();
    o.connect(to); o.start();
    var t = setInterval(function () {
      x.fillStyle = 'hsl(' + n++ * 5 + ',60%,40%)'; x.fillRect(0, 0, c.width, c.height);
      // enough detail for the size of a real film: the browser waits for more of a very small one
      for (var i = 0; i < 400; i++) { x.fillStyle = 'hsl(' + Math.random() * 360 + ',60%,50%)'; x.fillRect(Math.random() * c.width, Math.random() * c.height, 20, 20); }
    }, 40);
    var s = c.captureStream(25); s.addTrack(to.stream.getAudioTracks()[0]);
    var r = new MediaRecorder(s, { mimeType: 'video/webm;codecs=vp8,opus', videoBitsPerSecond: 3e6 }), parts = [];
    return new Promise(function (done) {
      r.ondataavailable = function (e) { parts.push(e.data); };
      r.onstop = function () { clearInterval(t); fetch('/film/' + size[0], { method: 'POST', body: new Blob(parts) }).then(done); };
      r.start(200); setTimeout(function () { r.stop(); }, 5000);
    });
  })).then(function () { return 1; })`);
  ok(films[320]?.length > 5000 && films[640]?.length > 5000, 'two short films with sound are recorded');

  await { guide: lists, player, waits }[part]();
  same(tv.errors, [], 'the page had no errors');
} catch (e) {
  ok(false, 'the test stopped: ' + (e.stack || e));
} finally {
  await tv.close();
  await fetch(base + '/api/live/reset', { method: 'POST' }).catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);

async function lists() {
  // ---- an address that is no playlist ----
  for (const text of ['', 'here, here'])
    try {
      changed(text, ['here', 'there']);
      ok(false, 'the build did not notice');
    } catch (e) {
      ok(/exactly once/.test(e.message), 'the build stops when the part of live.js it changes is there ' + (text ? 'twice' : 'no more'));
    }
  await fetch(base + '/api/live/settings', { method: 'POST', body: JSON.stringify({ playlistUrl: base + '/film.ts' }) });
  await tv.go(base + '/');
  await see("/not a playlist/.test(said('lv-msg'))", 'an address that is no playlist says so');
  await fetch(base + '/api/live/reset', { method: 'POST' });

  // ---- pairing ----
  await tv.go(base + '/');
  await see("/\\d{6}/.test(said('lv-msg')) && /:8766/.test(said('lv-msg'))", 'without a playlist an address and a code are shown');
  await shot('pairing');
  const code = /\b\d{6}\b/.exec(await tv.js("said('lv-msg')"))[0];
  const pair = code =>
    fetch('http://127.0.0.1:8766/set', { method: 'POST', body: new URLSearchParams({ code, playlist: base + '/list.m3u', epg: '' }) });
  same((await pair(code === '100000' ? '100001' : '100000')).status, 403, 'a wrong code is refused');
  ok(!(await (await fetch(base + '/api/live/status')).json()).configured, 'and nothing is saved');
  same((await pair(code)).status, 200, 'the right code saves the playlist address');
  await see("on('lv-osd') && el('lv-oname').textContent === 'Nieuws HD'", 'the first channel comes by itself');
  await see('film() === 320', 'and its picture plays');
  await see(
    "/Morning & News/.test(el('lv-onow').textContent) && /Weather/.test(el('lv-onext').textContent)",
    'the banner has this programme and the next'
  );
  await shot('banner');

  let watched = [];
  for (let i = 0; i < 60 && !watched.length; i++, await sleep(100)) watched = (await state()).recent;
  same(watched.length, 1, 'after three seconds it counts as watched');

  // ---- guide ----
  await press(OK);
  await see("on('lv-guide')", 'OK opens the guide');
  same(await tab(), 'News', 'at the group of this channel');
  same(await rows(), ['Nieuws HD', 'Journal'], 'with its channels');
  await see(
    "/Morning & News/.test(el('lv-detail').innerText) && /The day in short/.test(el('lv-detail').innerText) && /Sport/.test(el('lv-detail').innerText)",
    'and the programmes of the channel'
  );
  await shot('guide');
  await press(LEFT, LEFT);
  await see("/No favourites yet/.test(el('lv-rows').innerText)", 'there are no favourites yet');
  await press(LEFT);
  same(await tab(), 'All channels', 'all channels come first');
  await press(DOWN, DOWN);
  same(await tv.js('row()'), 'Kids [Not 24/7]', 'down moves');
  await see("/Drawing/.test(el('lv-rows').innerText)", 'a guide channel is found by its name');
  await press(GREEN);
  await see("said('lv-toast') === 'Added to favourites'", 'green adds a favourite');
  await press(DOWN, GREEN, RIGHT);
  await sleep(100);
  same(await rows(), ['Stops', 'Kids [Not 24/7]'], 'favourites hold it, the newest first');
  same((await state()).fav.length, 2, 'the service keeps them');
  await press(GREEN);
  await see("said('lv-toast') === 'Removed from favourites'", 'green removes it again');
  same(await rows(), ['Kids [Not 24/7]'], 'from the list at once');
  await press(RIGHT);
  await see("row() === 'Nieuws HD'", 'recent has the channel that was watched');

  // ---- search and filters ----
  await press(RIGHT, RED);
  await tv.type('film 1');
  await see("row() === 'Film 1'", 'red searches while typing, from any group');
  same([await tab(), (await rows()).length], ['All channels', 4], 'in all channels');
  await shot('search');
  await press(OK, DOWN);
  same(await tv.js('row()'), 'Film 10', 'OK keeps the result and gives the keys back');
  await press(BACK);
  await see("row() === 'Nieuws HD'", 'back clears the search first');
  await press(YELLOW);
  await see("on('lv-filter')", 'yellow opens the filters');
  await press(RIGHT);
  await sleep(50);
  same(await rows(), ['Journal', 'Kids [Not 24/7]'], 'by country');
  await press(DOWN, DOWN, RIGHT);
  await shot('filter');
  same(await rows(), ['Journal'], 'and by quality within it');
  await press(DOWN, OK);
  await see('document.querySelectorAll(".crow").length === 7', 'the filters are cleared together');
  await tv.js('relaunch({ live: true, guide: true })');
  await see("!on('lv-filter') || !on('lv-guide')", 'the Guide button closes the guide');
  await tv.js('relaunch({ live: true, guide: true })');
  await see("on('lv-guide')", 'and opens it');
  await press(BACK);
  await see("!on('lv-guide') && LIVE.on", 'back closes the guide, not Live TV');

  // ---- leaving ----
  const videos = () => tv.js("document.querySelectorAll('video').length");
  await press(BACK);
  await see('closed_ > 0 && !LIVE.on', 'back leaves Live TV');
  same(launched, [{ id: 'com.cleanyourtv.calm.native' }], 'Home is asked for once');
  same(await videos(), 0, 'the video is released');
  await tv.js('closed_ = 0; relaunch({ live: true, guide: true })');
  await see("LIVE.on && on('lv-guide') && film() > 0", 'opened by the Guide button it starts with the guide');
  await tv.js('front(false)');
  same(await videos(), 0, 'another app in front releases the video at once');
  await tv.js('front(true)');
  await see('film() > 0 && closed_ === 0', 'a short look at something else brings the channel back');
  await tv.js('front(false)');
  await see('closed_ > 0', 'and staying away closes the app');
  answer = false;
  await tv.js('closed_ = 0; front(true)');
  await tv.until('LIVE.on');
  await press(BACK);
  await see('closed_ > 0', 'it closes even when the service is gone');
}

async function waits() {
  // ---- the address cannot be read at first, and then there is none, or there is one ----
  const UNREAD = { configured: true, channels: 0, epg: 0, state: 'idle', error: 'cannot read it' },
    NONE = { configured: false, channels: 0, epg: 0, state: 'idle', error: '' },
    pages = () => calls.filter(c => c === 'pair').length;
  let now = UNREAD;
  const begin = async () => {
    now = UNREAD;
    calls.length = 0;
    hold = c =>
      c === 'status' ? now : c === 'channels' ? { groups: [], channels: [] } : c === 'pair' ? { url: 'http://tv/', code: '000000' } : null;
    await tv.go(base + '/');
    await see("/cannot read it/.test(said('lv-msg'))", 'an address that cannot be read: the page says so, and does not ask for another');
    same(pages(), 0, 'no pairing for it');
    // the page waits eight seconds after that: long enough for a test
    await tv.js('var real_ = window.setTimeout; window.setTimeout = function (f, ms) { return real_(f, ms / 20); }; 1');
  };
  await begin();
  now = NONE;
  await see("/000000/.test(said('lv-msg'))", 'once it is known that there is none, the setup opens by itself', 12000);
  const asks = calls.length;
  await sleep(1000);
  same([pages(), calls.slice(asks).filter(c => c === 'channels').length], [1, 0], 'one setup, and nobody asks for channels any more');
  // Back, and in again, while it waits
  await begin();
  await tv.js('LIVE.exit(); LIVE.enter(); LIVE.exit(); LIVE.enter(); 1');
  now = NONE;
  await see("/000000/.test(said('lv-msg'))", 'left and opened again while it waits: the setup opens');
  await sleep(1000);
  same(pages(), 1, 'once');
  await begin();
  let answerLate;
  const later = new Promise(done => (answerLate = done)),
    was = hold;
  hold = async c => (c === 'status' ? (await later, NONE) : was(c));
  await tv.js('LIVE.exit(); LIVE.enter(); 1');
  await sleep(200);
  await press(BACK);
  answerLate();
  await sleep(700);
  same(
    [pages(), await tv.js("said('lv-msg')"), await tv.js("document.querySelectorAll('video').length")],
    [0, '', 0],
    'after Back nothing opens or plays'
  );

  // ---- the service is away for a moment, at every question ----
  const LIST = { groups: ['A'], channels: [[1, '', 'Later', 'A', '', base + '/tv/one', '0123456789', '', '', '', 0, ['A'], []]] },
    READY = { configured: true, channels: 1, epg: 0, state: 'idle', error: '' },
    fast = 'var real_ = window.setTimeout; window.setTimeout = function (f, ms) { return real_(f, ms / 20); }; 1';
  for (const lost of ['channels', 'pair', 'status']) {
    calls.length = 0;
    let away = 0;
    hold = c => {
      if (c === lost && (lost !== 'status' || calls.includes('channels')) && Date.now() < (away = away || Date.now() + 700)) return 'away';
      if (lost === 'pair') return c === 'status' ? NONE : c === 'pair' ? { url: 'http://tv/', code: '000000' } : null;
      return c === 'status'
        ? READY
        : c === 'channels'
          ? lost === 'status' && Date.now() < (away || Infinity)
            ? { groups: [], channels: [] }
            : LIST
          : null;
    };
    await tv.go(base + '/');
    await tv.js(fast);
    await see(
      lost === 'pair' ? "/000000/.test(said('lv-msg'))" : 'film() === 320',
      'an answer that got lost (' + lost + ') is asked for again',
      9000
    );
  }
  // ---- a playlist that takes longer than the eighty seconds of Classic, and an error that lasts as long ----
  for (const [what, state] of [
    ['a slow playlist', { configured: true, channels: 0, epg: 0, state: 'loading playlist', error: '' }],
    ['an error', { configured: true, channels: 0, epg: 0, state: 'idle', error: 'server answered 503' }],
  ]) {
    let there = false;
    calls.length = 0;
    hold = c => (c === 'status' ? (there ? READY : state) : c === 'channels' ? (there ? LIST : { groups: [], channels: [] }) : null);
    await tv.go(base + '/');
    // a hundred times as fast: what follows is several minutes for the page
    await tv.js(fast.replace('ms / 20', 'ms / 100'));
    await sleep(3000);
    const waits = await tv.js("said('lv-msg')");
    ok(
      state.error ? /503/.test(waits) : /Loading channels/.test(waits),
      what + ': after minutes the page still says what it is (' + waits + ')'
    );
    there = true;
    await see('film() === 320', what + ': and the channel comes once it is over');
  }
  // ---- a page that the TV keeps, opened again after the playlist was changed or removed ----
  let list = 'a',
    status = () => Object.assign({ list }, READY);
  hold = c => (c === 'status' ? status() : c === 'channels' ? LIST : c === 'pair' ? { url: 'http://tv/', code: '000000' } : null);
  await tv.go(base + '/');
  await see('film() === 320', 'a channel plays');
  calls.length = 0;
  await tv.js('LIVE.exit(); LIVE.enter(); 1');
  await see('film() === 320', 'opened again it plays on');
  same(calls.filter(c => c === 'channels').length, 0, 'without loading the channels again');
  list = 'b';
  LIST.channels[0][5] = base + '/tv/two';
  asked.length = 0;
  await tv.js('LIVE.exit(); LIVE.enter(); 1');
  await see('film() === 640', 'with another playlist it plays that');
  ok(!asked.includes('one'), 'and does not ask for the stream of before');
  // a service that is silent does not keep the picture away
  const usual = hold;
  let speak = () => {};
  hold = c => (c === 'status' ? new Promise(done => (speak = () => done(status()))) : usual(c));
  await tv.js('LIVE.exit(); LIVE.enter(); 1');
  await see('film() === 640', 'a service that says nothing does not keep the picture away', 5000);
  hold = usual;
  speak(); // the browser holds back a second question while the first has no answer
  await sleep(200);
  ok((await tv.js('film()')) === 640, 'nor does its late answer disturb it');
  status = () => NONE;
  asked.length = 0;
  await tv.js('LIVE.exit(); LIVE.enter(true); 1');
  await see("/000000/.test(said('lv-msg'))", 'without a playlist it opens the setup');
  await press(OK, DOWN, UP);
  await sleep(500);
  same(
    [asked.length, await tv.js("document.querySelectorAll('video').length")],
    [0, 0],
    'and nothing of before plays, whatever is pressed'
  );
  hold = null;
  launched.length = 0;
}

async function player() {
  const set = await fetch(base + '/api/live/settings', { method: 'POST', body: JSON.stringify({ playlistUrl: base + '/list.m3u' }) });
  same(set.status, 200, 'a playlist is there already');
  await tv.go(base + '/');
  await see("film() === 320 && el('lv-oname').textContent === 'Nieuws HD'", 'the first channel plays');
  await see("document.querySelector('video').webkitAudioDecodedByteCount > 0", 'with its sound');
  same(
    await tv.js("(function (v) { return [v.muted, v.volume, v.paused]; })(document.querySelector('video'))"),
    [false, 1, false],
    'at full volume, the TV sets the rest'
  );
  await tv.js("window.first_ = document.querySelector('video')");

  // ---- changing channels ----
  asked.length = 0;
  await tv.keys(UP, UP); // within the pause that Live TV waits for another press
  await see("film() === 640 && el('lv-oname').textContent === 'Kids [Not 24/7]'", 'up twice goes two channels on');
  ok(
    asked.every(a => a === 'two'),
    'and never asks for the one in between'
  );
  await press(DOWN, DOWN);
  await see("film() === 320 && el('lv-oname').textContent === 'Nieuws HD'", 'down comes back');
  await press(DOWN);
  await see("el('lv-oname').textContent === 'Film 12' && film() === 320", 'and goes round to the last one');
  await press(51);
  same(await tv.js("said('lv-numin')"), '3', 'a number shows at once');
  await see("el('lv-oname').textContent === 'Kids [Not 24/7]' && film() === 640", 'and opens that channel');
  await press(57, 57);
  await see(
    "!on('lv-numin') && on('lv-osd') && el('lv-oname').textContent === 'Kids [Not 24/7]'",
    'a number without a channel changes nothing'
  );

  // ---- streams of one channel ----
  asked.length = 0;
  await press(50);
  await see("el('lv-oname').textContent === 'Journal' && film() === 640", 'a dead stream gives way to the next of the same channel');
  ok(asked[0] === 'gone' && asked[asked.length - 1] === 'two', 'in the order of the playlist');
  await press(YELLOW);
  await see("/Stream 1 +SD/.test(said('lv-menu')) && /Stream 2 +HD/.test(said('lv-menu'))", 'yellow lists the streams');
  same(
    await tv.js("document.querySelectorAll('#lv-menu .mrow')[2].querySelector('.mv').textContent"),
    '✓',
    'with a tick at the one that plays'
  );
  await shot('menu');
  asked.length = 0;
  await press(DOWN, OK);
  await tv.until('film() === 0');
  await see('film() === 640', 'choosing the dead one ends at the good one again');
  same(asked[0], 'gone', 'after it was tried');
  await press(BLUE);
  await see(
    "/640×360/.test(said('lv-stats')) && /frames \\d+/.test(said('lv-stats')) && /Stream 2\\/2/.test(said('lv-stats'))",
    'blue shows the statistics'
  );
  await shot('statistics');
  await press(BLUE);
  await see("!on('lv-stats')", 'and hides them');

  // ---- a stream that stops ----
  await press(52);
  await see("el('lv-oname').textContent === 'Stops' && film() === 320", 'a stream with trouble starts');
  asked.length = 0;
  await see("on('lv-spin')", 'when it stops, that is shown');
  trouble = false;
  await see('film() === 640', 'and it is loaded again by itself');
  await press(BLUE);
  await see("/reloaded/.test(said('lv-stats'))", 'the statistics tell');
  await press(BLUE);

  // ---- another channel before a retry or a check is over: with down, because a number waits for a second digit ----
  trouble = true;
  await press(UP, 52);
  await see("el('lv-oname').textContent === 'Stops' && film() === 320 && on('lv-spin')", 'it stops once more');
  await press(DOWN);
  await see("/^Kids/.test(el('lv-oname').textContent) && film() === 640 && !on('lv-spin')", 'another channel plays before the retry');
  asked.length = 0;
  await sleep(2600); // longer than both waits of the page
  same(asked, [], 'the retry never comes');
  same(
    await tv.js("[el('lv-oname').textContent, film(), on('lv-spin'), on('lv-msg'), on('lv-tune')]"),
    ['Kids [Not 24/7]', 640, false, false, false],
    'and the picture is left alone'
  );
  trouble = false;
  let checked = 0;
  slow = () => checked++;
  await press(53);
  await see("el('lv-oname').textContent === 'Bad gone' && /Checking why/.test(said('lv-msg'))", 'a channel that fails is looked at');
  await press(DOWN);
  await see("el('lv-oname').textContent === 'Stops' && film() === 640 && !on('lv-msg')", 'and left before the answer');
  same(checked, 0, 'which is still on its way');
  await sleep(1500);
  same([checked, await tv.js("on('lv-msg')")], [1, false], 'the late answer shows nothing over the next channel');
  slow = null;

  // ---- why a channel does not play ----
  const why = {
    5: 'was not found',
    6: 'refused the stream',
    7: 'reported an error',
    8: 'a web page, not a video',
    9: 'protected by DRM',
  };
  for (const n of Object.keys(why)) {
    await press(48 + +n);
    await see(
      `said('lv-msg').indexOf(${JSON.stringify(why[n])}) > 0 && /Press OK to try again/.test(said('lv-msg'))`,
      'the reason is given: ' + why[n],
      9000
    );
    if (n === '5') await shot('gone');
  }
  await press(49, 48);
  await see("/cannot be reached/.test(said('lv-msg'))", 'the reason is given: cannot be reached', 9000);
  let marks = Object.keys((await state()).failed).length;
  same(marks, 6, 'the service remembers which failed');
  STREAMS.gone = STREAMS.one;
  await press(53);
  await see("el('lv-oname').textContent === 'Bad gone' && film() === 320", 'a channel that is back plays');
  for (let i = 0; i < 60 && marks === 6; i++, await sleep(100)) marks = Object.keys((await state()).failed).length;
  same(marks, 5, 'and loses its mark');
  STREAMS.refused = STREAMS.two;
  await press(UP);
  await see("el('lv-oname').textContent === 'Bad refused' && film() === 640", 'as does the next');
  STREAMS.broken = r => text(r, 'no', 'text/plain', 500);
  await press(UP);
  await see("/reported an error/.test(said('lv-msg'))", 'a channel that still fails says so');
  STREAMS.broken = STREAMS.two;
  await press(OK);
  await see("film() === 640 && !on('lv-msg')", 'OK tries it again');

  // ---- the guide over the picture, and the last channel ----
  await press(OK);
  await see("on('lv-guide') && row() === 'Bad broken' && film() === 640", 'the guide opens over the picture');
  await press(UP, UP, OK);
  await see("!on('lv-guide') && el('lv-oname').textContent === 'Bad gone' && film() === 320", 'a channel is chosen there');
  same(
    await tv.js("[document.querySelectorAll('video').length, document.querySelector('video') === first_]"),
    [1, true],
    'one video element served every channel'
  );
  await tv.go(base + '/?locale=fr-CH');
  await see("film() === 320 && el('lv-oname').textContent === 'Bad gone'", 'opened again it starts with the last channel');
  await press(YELLOW);
  await see("/Favori/.test(said('lv-menu')) && /Statistiques/.test(said('lv-menu'))", 'in the language of the TV');
  await press(BACK);
  await see("!on('lv-menu') && LIVE.on", 'back closes the menu first');
}
