// The page a phone uses to set Live TV up (helper/livepair.js), as a stranger on the network and as somebody typing slowly; and the manager's
// screen that shows its code (manager/src/js/screens.js).
const net = require('net'),
  http = require('http'),
  fs = require('fs'),
  path = require('path'),
  vm = require('vm');
const { root, ok, sleep, req, run } = require('./lib');
const livepair = req('livepair'),
  nc = req('netcompat');

const PORT = +process.env.CALMTV_PAIR_PORT;
let clock = 0; // added to the time of day
const realNow = Date.now;
Date.now = () => realNow() + clock;

const say = (p, body, headers) =>
  new Promise(resolve => {
    const data = typeof body === 'string' ? body : JSON.stringify(body);
    const rq = nc.request(
      http,
      'http://127.0.0.1:' + PORT + p,
      { method: body === undefined ? 'GET' : 'POST', agent: false, headers: Object.assign({}, headers), timeout: 4000 },
      r => {
        let s = '';
        r.on('data', c => (s += c));
        r.on('end', () => {
          let j = null;
          try {
            j = JSON.parse(s);
          } catch (_) {}
          resolve({ status: r.statusCode, j, text: s, headers: r.headers });
        });
        r.on('aborted', () => resolve({ status: 0 }));
      }
    );
    rq.on('error', () => resolve({ status: 0 }));
    rq.end(body === undefined ? undefined : data);
  });
const raw = (text, ms) =>
  new Promise(resolve => {
    let s = '';
    const t0 = realNow(),
      c = net.connect(PORT, '127.0.0.1', () => c.write(text));
    c.on('data', d => (s += d));
    c.on('error', () => {});
    c.on('close', () => resolve({ s, ms: realNow() - t0 }));
    setTimeout(() => c.destroy(), ms);
  });
const http1 = (p, body) => 'POST ' + p + ' HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body;

run(async () => {
  let saved = [],
    stopped = 0,
    closed = 0,
    /** @type {any} */
    wait = null;
  const pair = livepair.create({
    port: PORT,
    start: () => ({ source: null }),
    connect: async (b, hold) => {
      if (b.slow) {
        hold.undo = () => stopped++;
        await new Promise(r => (wait = r));
      }
      if (b.bad) throw new Error('The subscription has ended.');
      return { reply: { cats: [] }, n: b.n };
    },
    save: (found, ids) => (ids.length ? (saved.push([found && found.n, ids.join()]), '') : 'Choose at least one category.'),
    closed: () => closed++,
  });
  const open = async () => {
    const p = pair.open();
    await sleep(60);
    return p;
  };

  // ---- who may ask ----
  let p = await open(),
    code = p.code;
  ok((await say('/')).status === 200, 'the page opens');
  const h = (await say('/')).headers;
  ok(/default-src 'none'/.test(h['content-security-policy']) && h['x-frame-options'] === 'DENY', 'it may load nothing and is in no frame');
  ok((await say('/', undefined, { host: 'evil.example' })).status === 403, 'a site whose name points at the TV gets no page');
  ok((await say('/start', { code }, { host: 'evil.example:' + PORT })).status === 403, 'and no answer, even with the code');
  for (const origin of ['http://evil.example', 'null', 'https://127.0.0.1:' + PORT, 'http://127.0.0.1:1'])
    ok((await say('/start', { code }, { origin })).status === 403, 'another site is refused: ' + origin);
  ok((await say('/start', { code }, { origin: 'http://127.0.0.1:' + PORT })).status === 200, 'the page itself is answered');
  ok(pair.info() !== null, 'and none of this counted as a wrong code');
  ok((await say('/connect', { code, link: 'x'.repeat(20000) })).status !== 200, 'a login of 20 kB is refused');
  ok((await say('/connect', { code, bad: 1 })).j.error === 'The subscription has ended.', 'what is wrong is said');

  // ---- slow or silent connections do not stay ----
  const quiet = [];
  for (let i = 0; i < 25; i++) quiet.push(raw('', 1500));
  await sleep(200);
  ok((await Promise.all(quiet)).filter(x => x.ms < 1000).length >= 15, 'more than ten connections at a time are cut');

  // ---- five wrong codes: the phone is told why, and nothing gets through afterwards ----
  pair.close(); // the one above was in use: it would keep its code
  p = await open();
  code = p.code;
  const other = raw(http1('/start', JSON.stringify({ code })), 3000); // another connection, open
  await sleep(100);
  let all = '';
  for (let i = 0; i < 40; i++) all += http1('/start', '{"code":"000000"}');
  const r = await raw(all + http1('/start', JSON.stringify({ code })), 3000);
  ok(
    (r.s.match(/ 403 /g) || []).length === 5 && !/ 200 /.test(r.s),
    'of forty wrong codes on one connection five are answered, and the right one after them is not'
  );
  ok(/Too many wrong codes/.test(r.s) && r.ms < 2500, 'the fifth answer says why the page closes, then the connection ends');
  ok((await other).ms < 2500, 'every other connection is cut');
  ok(pair.info() === null && (await say('/')).status === 0, 'the page is gone');

  // ---- one login at a time; closing ends what still runs ----
  p = await open();
  code = p.code;
  const first = say('/connect', { code, slow: 1, n: 1 });
  await sleep(80);
  const again = wait;
  const second = await say('/connect', { code, n: 2 });
  ok(second.status === 200 && stopped === 1, 'a second try ends the first one');
  again();
  await sleep(30);
  ok((await say('/bouquet', { code, on: [] })).status === 400, 'no category is no choice');
  const done = await say('/bouquet', { code, on: ['a', 5, null, {}] });
  ok(done.status === 200 && done.j.ok, 'the answer to the choice arrives');
  ok(saved.join('|') === '2,a,5', 'the login that was tried last is the one that is saved, with the categories that are text or numbers');
  ok(pair.info() === null, 'then the page closes');
  ok((await first).status === 0, 'also the connection that still waited');
  ok(closed >= 2, 'the service is told');

  // ---- typing slowly ----
  p = await open();
  code = p.code;
  ok(pair.open().code !== code, 'a page no phone has used gets a new code when the TV asks');
  await sleep(150);
  code = pair.info().code;
  await say('/start', { code });
  ok(pair.open().code === code, 'one that a phone is using keeps its code');
  clock = 9 * 60000;
  await say('/alive', { code });
  ok(pair.open().seconds > 590, 'typing makes it last: ten minutes from now');
  clock = 18 * 60000;
  await say('/alive', { code });
  clock = 27 * 60000;
  await say('/alive', { code });
  const left = pair.open();
  ok(left.code === code && left.seconds <= 181, 'but never longer than half an hour in all (' + left.seconds + ' s left)');
  clock = 29.5 * 60000;
  ok(pair.open().code !== code, 'then the TV shows a new code');
  clock = 0;
  pair.close();

  // ---- the manager's screen ----
  const src = fs.readFileSync(path.join(root, 'manager', 'src', 'js', 'screens.js'), 'utf8'),
    from = src.indexOf('var livePairRun');
  const code1 = src.slice(from, src.indexOf('\nfunction openTheme', from));
  const screen = async (replies, open2) => {
    const els = {},
      asked = [],
      el = id => (els[id] = els[id] || { style: {}, textContent: '', querySelector: q => el(id + q) });
    const c = {
      $: el,
      lv: null,
      view: '',
      shareMode: '',
      closed: 0,
      said: '',
      drawn: [],
      push: v => (c.view = v),
      drawQr: u => c.drawn.push(u),
      banner: t => (c.said = t),
      setTimeout: f => setTimeout(f, 1),
      Promise,
      String,
      api: u => {
        asked.push(u);
        const x = replies(u, asked);
        return x ? Promise.resolve(x) : Promise.reject(new Error('no answer'));
      },
    };
    c.closeShare = () => (c.closed++, (c.view = 'livetv'));
    vm.runInNewContext(code1 + ';openLivePair()', c);
    if (open2) vm.runInNewContext('view="";openLivePair()', c);
    await sleep(120);
    return { c, els, asked };
  };
  const page1 = { url: 'http://x:1', code: '123456' };
  let n = 0;
  let s = await screen((u, a) =>
    /pair$/.test(u) ? page1 : { configured: true, saved: a.length > 4 ? 7 : 5, pairing: a.length > 4 ? null : page1 }
  );
  ok(
    s.asked.length > 4 && s.c.closed === 1 && /set up/.test(s.c.said),
    'manager: a login saved earlier does not close the screen, a new one does'
  );
  s = await screen((u, a) => (/pair$/.test(u) ? page1 : { configured: false, saved: 0, pairing: a.length > 4 ? null : page1 }));
  n = s.asked.length;
  await sleep(50);
  ok(/closed/.test(s.els.sharemsg.textContent) && s.els.qrbox.style.visibility === 'hidden', 'manager: it says when the page closed');
  ok(s.asked.length === n && !s.c.closed, 'manager: and stops asking');
  s = await screen((u, a) => (a.length < 3 ? (/pair$/.test(u) ? page1 : { configured: false, saved: 0 }) : null));
  ok(/did not answer/.test(s.els.sharemsg.textContent) && s.asked.length < 30, 'manager: a service that is gone is not asked for ever');
  s = await screen(u => (/pair$/.test(u) ? page1 : { configured: false, saved: 0, pairing: { url: 'http://x:1', code: '654321' } }));
  ok(s.c.drawn.pop() === 'http://x:1/#654321', 'manager: a new code is shown');
});
