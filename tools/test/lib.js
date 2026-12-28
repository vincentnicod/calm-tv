// Shared by the tests in tools/test: each *.test.js is a script that runs on its own (node tools/test/<name>.test.js) and is run by
// tools/test.js under Node 8.12 (webOS 5 and 6) and the current Node. It prints one line per check ("ok   ..." or "FAIL ...") and
// exits with 1 when a check failed. Nothing leaves this machine: servers are local stand-ins.
'use strict';
const fs = require('fs'),
  os = require('os'),
  path = require('path'),
  net = require('net'),
  http = require('http'),
  cp = require('child_process');

const root = path.join(__dirname, '..', '..');
const helper = path.join(root, 'helper');
// a temporary folder for this test file; the service's folders point into it (see helper/paths.js)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'calmtv-test-'));
process.env.CALMTV_DIR = path.join(tmp, 'calmtv');
process.env.CALMTV_SERVICE_DIR = path.join(tmp, 'svc');
process.env.CALMTV_LIVE_DIR = path.join(tmp, 'live', 'deep'); // exercises mkdir -p as well
process.env.CALMTV_PAIR_PORT = String(20000 + (process.pid % 20000));
process.env.CALMTV_RUNFILE = path.join(tmp, 'run.json');
process.env.CALMTV_PROC = path.join(tmp, 'proc');
process.env.CALMTV_HOOK_LOG = path.join(tmp, 'hook.log');
process.env.CALMTV_HOOK_CFG = path.join(tmp, 'hookcfg');
for (const d of [process.env.CALMTV_DIR, process.env.CALMTV_SERVICE_DIR, process.env.CALMTV_PROC]) fs.mkdirSync(d);

let failed = 0,
  last = 'the start';
function ok(cond, name) {
  last = name;
  console.log((cond ? 'ok   ' : 'FAIL ') + name);
  if (!cond) failed++;
}
// a request and a response for a handler(req, res, path, body), without a server
function fake(url, method) {
  const res = {
    code: 0,
    out: '',
    headers: null,
    headersSent: false,
    writeHead(c, h) {
      this.code = c;
      this.headers = h || null;
      this.headersSent = true;
    },
    setHeader() {},
    on() {},
    write(s) {
      this.out += s;
      return true;
    },
    end(s) {
      if (s !== undefined) this.out = this.out ? this.out + s : s; // a picture stays a Buffer
    },
  };
  return { req: { url, method: method || 'GET', headers: {} }, res };
}
// call a feature's handle() and return {code, j (the JSON reply), out}
async function call(feature, url, method, body) {
  const x = fake(url, method);
  await feature.handle(x.req, x.res, url.split('?')[0], async () => (body === undefined ? {} : body));
  let j = null;
  try {
    j = JSON.parse(x.res.out);
  } catch (_) {}
  return { code: x.res.code, j, out: x.res.out };
}
// a local server; resolves with it and its base address
function serve(handler) {
  const s = http.createServer(handler);
  return new Promise(r => s.listen(0, '127.0.0.1', () => r({ server: s, url: 'http://127.0.0.1:' + s.address().port })));
}
/** A saved guide (liveguide.js) of the channel "a" as its file would be, with the mark `of`. list: [[from, to, title]] in seconds */
async function guideOf(of, list) {
  const file = path.join(tmp, 'made-guide'),
    time = t => new Date(t * 1000).toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const r = require('../../helper/liveguide').read([{ id: 'a', key: '0123456789', name: 'One' }], file, Date.now() / 1000, of);
  await r.write(
    Buffer.from(
      '<tv>' +
        list
          .map(p => '<programme channel="a" start="' + time(p[0]) + '" stop="' + time(p[1]) + '"><title>' + p[2] + '</title></programme>')
          .join('') +
        '</tv>'
    )
  );
  (await r.end()).close();
  return fs.readFileSync(file);
}
/** The same file as a version wrote it that did not mark its guides: with a word nobody asks for in the place of "of", which is as long. */
const noMark = b => Buffer.from(b.toString('latin1').replace('"of":', '"xx":'), 'latin1');
/**
 * The end of a setup page (web.js setupPage), on connections that are kept open. open() starts it and gives {url, code}, path takes the
 * form, good is a form that would be taken, taken() says whether one was, and closed() whether the TV still shows a code.
 */
async function pageEnds(what, { open, path: to, good, taken, closed }) {
  const { URL } = require('../../helper/netcompat');
  const post = form => 'POST ' + to + ' HTTP/1.1\r\nHost: tv\r\nContent-Length: ' + form.length + '\r\n\r\n' + form;
  const visit = async () => {
    const p = await open(),
      c = { code: p.code, got: '', gone: false, s: net.connect(Number(new URL(p.url).port), '127.0.0.1') };
    c.s.on('data', d => (c.got += d));
    c.s.on('error', () => {});
    c.s.on('close', () => (c.gone = true));
    await new Promise(r => c.s.on('connect', r));
    return c;
  };
  const until = async fn => {
    for (let i = 0; i < 400 && !fn(); i++) await sleep(10);
    return fn();
  };
  const answers = c => (c.got.match(/HTTP\/1\.1 \d+/g) || []).map(x => x.slice(9));
  const ask = async (c, form) => {
    const n = answers(c).length;
    c.s.write(post(form));
    await until(() => c.gone || answers(c).length > n);
    return answers(c)[n] || 'none';
  };
  const right = c => 'code=' + c.code + '&' + good;
  let c = await visit();
  for (let i = 0; i < 5; i++) await ask(c, 'code=x' + i);
  ok(answers(c).join() === '403,403,403,403,403' && closed(), what + ': the fifth wrong code ends it');
  const late = await ask(c, right(c));
  ok(late !== '200' && !taken(), what + ': the right code on the connection that is still open is refused then');
  ok(await until(() => c.gone), what + ': and that connection is cut');
  c = await visit();
  c.s.write([1, 2, 3, 4, 5].map(i => post('code=x' + i)).join('') + post(right(c)));
  await until(() => c.gone);
  ok(!answers(c).some(a => a !== '403') && !taken(), what + ': the same when all of it comes in one piece');
  // ten minutes, by the timer of the page and by the clock of a TV that slept
  const setT = global.setTimeout,
    now = Date.now;
  let ring = null;
  global.setTimeout = /** @type {any} */ ((fn, ms, ...a) => (ms === 600000 ? setT((ring = fn), ms) : setT(fn, ms, ...a)));
  c = await visit();
  global.setTimeout = setT;
  ok(!!ring && !closed(), what + ': it is there for ten minutes');
  if (ring) ring();
  ok((await until(() => c.gone)) && closed(), what + ': after them an open connection is cut');
  c = await visit();
  // half of the request before the end, the rest after it
  const whole = post(right(c));
  c.s.write(whole.slice(0, -3));
  await sleep(50);
  Date.now = () => now() + 600001;
  c.s.write(whole.slice(-3));
  await until(() => c.gone);
  Date.now = now;
  ok(c.gone && !/HTTP\/1\.1 200/.test(c.got) && !taken() && closed(), what + ': nor is a form taken that was begun before');
  // closed on the TV, or opened again there
  c = await visit();
  const second = await visit();
  ok(await until(() => c.gone), what + ': a new code cuts the connections of the one before');
  // done: the answer arrives, and that was the last one
  const other = await visit();
  const done = await visit();
  ok(await until(() => second.gone && other.gone), what + ': only the last code counts');
  ok((await ask(done, right(done))) === '200' && taken() && closed(), what + ': the right code is taken once');
  ok((await ask(done, right(done))) !== '200' && (await until(() => done.gone)), what + ': and nothing after it');
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const req = name => require(path.join(helper, name));
// a settings store in memory, as the service's config.js gives it
const memoryConfig = initial => req('config').memory(initial || {});

// run the async body of a test file, then report and clean up
function run(body) {
  body()
    .catch(e => {
      console.log('FAIL the test stopped after "' + last + '": ' + ((e && e.stack) || e));
      failed++;
    })
    .then(() => {
      cp.spawnSync('rm', ['-rf', tmp]);
      process.exit(failed ? 1 : 0);
    });
}

module.exports = { guideOf, noMark, root, helper, tmp, ok, fake, call, serve, sleep, pageEnds, req, memoryConfig, run };
