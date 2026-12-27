// Who may use the service (helper/server.js) and the key of our own pages (helper/pagekey.js): the real server and the real pages, copied
// into a made-up TV, with starts of the TV that are only another boot_id. tools/key-check.mjs does it in a browser.
const fs = require('fs'),
  path = require('path'),
  http = require('http'),
  vm = require('vm'),
  cp = require('child_process');
const { root, tmp, ok, run } = require('./lib');

const D = process.env.CALMTV_DIR,
  APPS = path.join(tmp, 'apps'),
  CHOICE = path.join(tmp, 'choice'),
  BOOT = path.join(process.env.CALMTV_PROC, 'sys', 'kernel', 'random', 'boot_id');
Object.assign(process.env, {
  CALMTV_APPS: APPS,
  CALMTV_CHOICE: CHOICE,
  CALMTV_LIVE_INFO: path.join(APPS, 'com.calmtv.live', 'appinfo.json'),
  CALMTV_CALM_INFO: path.join(APPS, 'com.calmtv.calm', 'appinfo.json'),
});
const { req } = require('./lib'),
  pagekey = req('pagekey'),
  { URL } = req('netcompat');
const LINE = '<script src="key.js"></script>';
const read = f => fs.readFileSync(f, 'latin1');
const mkdir = d => cp.spawnSync('mkdir', ['-p', d]);
const app = n => path.join(APPS, 'com.calmtv.' + n);
const overlay = path.join(D, 'home-overlay'),
  STATE = path.join(D, 'page-key.json');

run(async () => {
  const PAGES = { manager: 'manager/app', picker: 'picker/app', notify: 'notify/app' };
  const install = n => {
    mkdir(app(n));
    for (const f of ['index.html', 'appinfo.json']) fs.copyFileSync(path.join(root, PAGES[n], f), path.join(app(n), f));
    fs.chmodSync(path.join(app(n), 'index.html'), 0o644);
  };
  const stage = () => {
    const r = cp.spawnSync('sh', [path.join(D, 'stage-home.sh')], { env: Object.assign({}, process.env, { CALMTV_DIR: D }) });
    if (r.status !== 0) throw new Error(String(r.stderr));
  };
  let time = 1e6,
    service = null,
    lines = [];
  const log = console.log;
  // the TV starts (another id) or only the service does (the same)
  async function start(id) {
    if (service) await new Promise(r => service.server.close(r));
    mkdir(path.dirname(BOOT));
    if (id === null) fs.unlinkSync(BOOT);
    else if (id) fs.writeFileSync(BOOT, id + '\n');
    const key = pagekey.create({ port: 8765, steady: () => time });
    const seen = [];
    const feature = { name: 'all', prefix: '/', handle: (q, r) => (seen.push(q), r.end('{}')) };
    const server = req('server').create({ features: () => [feature], key });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    service = { server, seen, port: server.address().port };
    lines = [];
    console.log = s => lines.push(s);
    key.start();
    console.log = log;
  }
  function ask(o) {
    const headers = Object.assign({}, o.headers);
    if (o.origin) headers.origin = o.origin;
    if (o.key) headers.accept = '*/*, application/x-calmtv.' + o.key;
    return new Promise((resolve, reject) => {
      console.log = s => lines.push(s);
      const q = http.request(
        { host: '127.0.0.1', port: service.port, method: o.method || 'GET', path: o.path || '/api/apps', headers, agent: false },
        r => {
          r.resume();
          r.on('end', () => {
            console.log = log;
            resolve(r.statusCode);
          });
        }
      );
      q.on('error', reject);
      q.end();
    });
  }
  const stranger = extra => ask(Object.assign({ origin: 'null' }, extra));
  const secret = () => JSON.parse(read(STATE)).key;
  const as = id => ask({ origin: 'null', key: id + '.' + secret() });

  // ---- the made-up TV
  mkdir(path.join(D, 'app'));
  mkdir(path.join(D, 'backup'));
  for (const f of ['index.html', 'version.json']) fs.copyFileSync(path.join(root, 'app', f), path.join(D, 'app', f));
  for (const f of ['stage-home.sh', 'jtool.js']) fs.copyFileSync(path.join(root, 'scripts', f), path.join(D, f));
  fs.writeFileSync(path.join(D, 'backup', 'home-appinfo.orig.json'), '{"id":"com.webos.app.home","type":"flutter","main":"x"}');
  Object.keys(PAGES).forEach(install);
  stage();

  // ---- Host
  await start('one');
  const host = h => ask({ headers: { host: h } });
  ok(
    (await host('127.0.0.1:' + service.port)) === 200 && (await host('localhost:' + service.port)) === 200,
    'host: this TV, by both names'
  );
  ok((await host('LOCALHOST:' + service.port)) === 200, 'host: in capitals too');
  ok((await host('127.0.0.1')) === 200, 'host: without a port, as the native Home sends it (client.rs)');
  for (const h of ['evil.example', 'evil.example:' + service.port, '127.0.0.1.evil.example:' + service.port, 'localhost:1', '127.0.0.1:'])
    ok((await host(h)) === 403, 'host: ' + h.replace(service.port, 'PORT') + ' is refused');
  const raw = await new Promise(resolve => {
    const s = require('net').connect(service.port, '127.0.0.1', () => s.write('GET /api/apps HTTP/1.0\r\n\r\n'));
    let t = '';
    s.on('data', d => (t += d));
    s.on('close', () => resolve(t));
  });
  ok(/^HTTP\/1\.1 200 /.test(raw), 'host: none at all is no browser (HTTP/1.0)');

  // ---- the line and the key
  const keyFile = d => read(path.join(d, 'key.js'));
  const PLACES = [app('manager'), app('picker'), app('notify'), overlay];
  const original = d => (d === overlay ? path.join(root, 'app') : path.join(root, PAGES[path.basename(d).split('.').pop()]));
  ok(
    PLACES.every(d => read(path.join(d, 'index.html')).indexOf('<head>' + LINE) > 0),
    'every page has the line, first in its head'
  );
  ok(
    PLACES.every(d => read(path.join(d, 'index.html')).replace(LINE, '') === read(path.join(original(d), 'index.html'))),
    'without the line each is the page of its package, byte for byte'
  );
  ok(read(path.join(D, 'app', 'index.html')) === read(path.join(root, 'app', 'index.html')), 'the launcher in app/ is not touched');
  ok(
    PLACES.every(d => keyFile(d).indexOf('.' + secret()) > 0 && (fs.statSync(path.join(d, 'key.js')).mode & 0o777) === 0o644),
    'key.js can be read as the page beside it'
  );
  ok((fs.statSync(STATE).mode & 0o777) === 0o600, 'the key itself is for root only');
  ok(!PLACES.some(d => fs.readdirSync(d).some(n => /\.calmtv$/.test(n))), 'nothing else is left there');
  const stats = () => PLACES.map(d => ['index.html', 'key.js'].map(n => fs.statSync(path.join(d, n)).ino).join()).join();
  const before = stats();
  await start();
  ok(stats() === before, 'a second time nothing is written');

  // ---- when a page without the key is refused
  ok((await stranger()) === 200, 'the start in which the pages got it: a page without the key may ask, it can have been open before');
  await start('two');
  ok((await stranger()) === 200, 'the next start: it has not arrived yet, so it may not work on this TV');
  ok((await as('picker')) === 200 && (await stranger()) === 200, 'from Inputs alone: nobody knows about Home and the manager');
  ok((await as('home')) === 200 && (await stranger()) === 200, 'from Home, not from the manager yet');
  ok((await as('manager')) === 200 && (await stranger()) === 403, 'from both: a page without the key is refused');
  ok((await ask({ origin: 'null', key: 'home.' + 'a'.repeat(32) })) === 403, 'and one with another key');
  ok((await stranger({ method: 'POST' })) === 403 && service.seen.every(q => q.method === 'GET'), 'nothing of it reaches a part');
  ok((await as('home')) === 200 && (await as('notify')) === 200, 'our pages go on');
  ok(!service.seen.some(q => /calmtv/.test(q.url + q.headers.accept)), 'no part sees the key');
  ok((await ask({})) === 200, 'a program on the TV needs none (no Origin)');
  ok((await ask({ origin: 'file://com.webos.app.home-webos' })) === 200, 'nor a page of ours that says its name (webOS 6)');
  ok((await ask({ origin: 'http://evil.example' })) === 403, 'a web page is refused as before');
  ok((await ask({ origin: 'http://evil.example', key: 'home.' + secret() })) === 403, 'whatever it has');
  ok((await stranger({ path: '/icon/netflix' })) === 200, 'icons are pictures, which cannot have a key');
  ok((await stranger({ method: 'OPTIONS' })) === 204, 'the question before a request has none either');
  lines = [];
  for (let i = 0; i < 50; i++) await stranger({ path: '/api/private?name=marker' });
  ok(lines.length === 0, 'the log says it once, not for each request');
  await start();
  ok((await stranger()) === 403, 'the service alone started again: the same');
  ok(lines.length === 1 && !/marker|[0-9a-f]{32}/.test(lines[0]), 'one line, with nothing private: ' + lines[0]);

  // ---- the ways out
  fs.writeFileSync(path.join(D, 'page-key-off'), '');
  ok((await stranger()) === 200, 'page-key-off: every local page may ask, at once');
  fs.unlinkSync(path.join(D, 'page-key-off'));
  ok((await stranger()) === 403, 'without that file it is as before');
  await start(null);
  ok((await stranger()) === 200, 'without a boot_id nobody can tell the starts apart: open');
  await start('three');
  ok((await stranger()) === 403, 'the next start: refused from the beginning');

  // another version of an app: its page has no line, and a page of before can still be open
  install('manager');
  ok((await stranger()) === 200, 'an app was updated: open at once');
  ok(read(path.join(app('manager'), 'index.html')).indexOf(LINE) > 0, 'and its page gets the line again');
  time += 61000;
  ok((await stranger()) === 200, 'open until the TV starts again');
  await start('four');
  ok((await stranger()) === 403, 'then refused again');
  fs.unlinkSync(path.join(app('picker'), 'key.js'));
  ok((await stranger()) === 200 && fs.existsSync(path.join(app('picker'), 'key.js')), 'the same when a key.js is gone');
  await start('five');

  // another launcher: stage-home.sh takes the line and key.js away
  fs.writeFileSync(
    path.join(D, 'app', 'index.html'),
    read(path.join(D, 'app', 'index.html')).replace('</html>', '<!-- 2 --></html>'),
    'latin1'
  );
  stage();
  ok(
    read(path.join(overlay, 'index.html')).indexOf(LINE) < 0 && !fs.existsSync(path.join(overlay, 'key.js')),
    'a staged launcher has no line'
  );
  ok((await stranger()) === 200, 'a new launcher: open at once');
  ok(
    read(path.join(overlay, 'index.html')).replace(LINE, '') === read(path.join(D, 'app', 'index.html')),
    'and it is the new one that has the line'
  );
  // the launcher is replaced, the copy is not made yet: never the old page under the new one's name
  await start('six');
  fs.writeFileSync(
    path.join(D, 'app', 'index.html'),
    read(path.join(D, 'app', 'index.html')).replace('<!-- 2 -->', '<!-- 3 -->'),
    'latin1'
  );
  ok((await stranger()) === 200 && /<!-- 3 -->/.test(read(path.join(overlay, 'index.html'))), 'the page is always made from app/');

  // a new app of ours, and one that is being written
  await start('seven');
  ok((await stranger()) === 403, 'refused');
  mkdir(app('live'));
  fs.writeFileSync(path.join(app('live'), 'index.html'), '<html><head><title>Live TV</title></head><body>');
  ok((await stranger()) === 200, 'an app appeared: open');
  ok(read(path.join(app('live'), 'index.html')).indexOf(LINE) < 0, 'half a page is left alone');
  await start('eight');
  await start('nine');
  ok((await stranger()) === 200, 'and as long as one page has no line it stays open');
  fs.appendFileSync(path.join(app('live'), 'index.html'), '</body></html>\n');
  time += 61000;
  await stranger();
  ok(read(path.join(app('live'), 'index.html')).indexOf(LINE) > 0, 'complete, it gets it');
  await start('ten');
  ok((await stranger()) === 403, 'and at the next start only our pages may ask');

  // another Home
  fs.writeFileSync(CHOICE, 'com.calmtv.calm\n');
  mkdir(app('calm'));
  fs.writeFileSync(path.join(app('calm'), 'index.html'), '<html data-calm-home="standalone"><head></head></html>');
  await start('eleven');
  await start('twelve');
  ok((await stranger()) === 200, 'Classic as an app of its own is the Home now: open until the key came from it');
  ok((await as('calm')) === 200 && (await stranger()) === 403, 'then refused');

  // a Home of somebody else is chosen: Classic's staged copy is still there, but nobody opens it, so nobody waits for its key
  fs.writeFileSync(CHOICE, 'com.example.home\n');
  fs.unlinkSync(STATE);
  await start('other one');
  await start('other two');
  ok((await stranger()) === 200 && (await as('manager')) === 200 && (await stranger()) === 403, 'another Home: the manager alone counts');

  // ---- nothing can be written, or the state is damaged
  fs.writeFileSync(STATE, '{"key":"');
  const old = keyFile(app('manager'));
  await start('thirteen');
  ok((await stranger()) === 200, 'a damaged state: open');
  ok(keyFile(app('manager')) !== old, 'with a new key, which has to prove itself again');
  await start('fourteen');
  ok((await stranger()) === 200, 'also at the next start');
  fs.unlinkSync(STATE);
  mkdir(STATE + '.tmp'); // so that it cannot be written
  const kept = keyFile(app('manager'));
  await start('fifteen');
  ok((await stranger()) === 200 && keyFile(app('manager')) === kept, 'a key that cannot be kept goes into no page');

  // ---- key.js itself
  const opened = [];
  class XHR {
    open() {
      this.args = Array.from(arguments);
      this.headers = [];
    }
    setRequestHeader(k, v) {
      this.headers.push(k + ': ' + v);
    }
  }
  const world = { XMLHttpRequest: XHR, URL, document: { baseURI: 'file:///usr/palm/applications/x/index.html' }, Object, String };
  world.window = world;
  world.fetch = (what, how) => opened.push([what, how]);
  world.Request = class {};
  world.Headers = class {
    constructor(h) {
      this.all = Object.assign({}, h);
    }
    append(k, v) {
      this.all[k] = v;
    }
  };
  vm.createContext(world);
  const code = pagekey.script('home', 'b'.repeat(32), 8765);
  vm.runInContext(code, world);
  vm.runInContext(code, world); // twice
  const sent = function () {
    const x = new XHR();
    x.open.apply(x, arguments);
    return x;
  };
  const want = 'Accept: */*, application/x-calmtv.home.' + 'b'.repeat(32);
  for (const u of [
    'http://127.0.0.1:8765/api/apps',
    'http://localhost:8765/api/phone/wait?surface=switch#x',
    'HTTP://127.0.0.1:8765',
    new URL('http://127.0.0.1:8765/a b?m=%20'),
  ]) {
    const x = sent('GET', u);
    ok(x.headers.join() === want && x.args.length === 2 && x.args[1] === u, 'key.js: once, and the address as it was: ' + u);
  }
  for (const u of [
    'http://127.0.0.1:8766/',
    'https://127.0.0.1:8765/',
    'http://127.0.0.1:8765.evil.example/',
    'http://evil.example/?http://127.0.0.1:8765/',
    'x.json',
    '',
    'http://',
    undefined,
    null,
  ])
    ok(!sent('GET', u).headers.length, 'key.js: nothing for ' + u);
  ok(sent('GET', 'http://127.0.0.1:8765/', false).args[2] === false, 'key.js: every argument goes on');
  world.fetch('http://127.0.0.1:8765/api/launch', { method: 'POST', body: '{}', headers: { 'content-type': 'x' } });
  world.fetch('http://evil.example/');
  world.fetch({});
  ok(
    opened[0][1].method === 'POST' &&
      opened[0][1].body === '{}' &&
      'Accept: ' + opened[0][1].headers.all.Accept === want &&
      opened[0][1].headers.all['content-type'] === 'x',
    'key.js: fetch keeps what it was given'
  );
  ok(opened.length === 3 && opened[1][1] === undefined && opened[2][1] === undefined, 'key.js: and leaves others alone');
  ok(want.length - 8 < 128, 'key.js: short enough for a header the browser does not ask about first');

  await new Promise(r => service.server.close(r));
});
