// fetch.js, the service's one HTTP client: everything a download can do wrong on a TV ends with an answer or an error, never a hang.
const fs = require('fs'),
  path = require('path'),
  zlib = require('zlib'),
  crypto = require('crypto'),
  http = require('http'),
  net = require('net');
const { tmp, ok, serve, sleep, req, run } = require('./lib');
const fetch = req('fetch');

run(async () => {
  let gone = 0; // answers without an end that were cut off
  const text = 'line one\nline two\n'.repeat(50);
  const s = await serve((q, r) => {
    const u = q.url;
    if (u === '/plain') return r.end(text);
    if (u === '/go') {
      r.writeHead(302, { location: '/plain' });
      return r.end();
    }
    if (u === '/loop') {
      r.writeHead(302, { location: '/loop' });
      return r.end();
    }
    if (u === '/astray') {
      r.writeHead(302, { location: 'http://[bad' });
      return r.end();
    }
    if (u === '/gz-header') {
      r.writeHead(200, { 'content-encoding': 'gzip' });
      return r.end(zlib.gzipSync(text));
    }
    if (u === '/file.gz') {
      r.writeHead(200, { 'content-type': 'application/gzip' });
      return r.end(zlib.gzipSync(text));
    }
    if (u === '/empty') return r.end();
    if (u === '/missing') {
      r.writeHead(404);
      return r.end('no');
    }
    if (u === '/big') return r.end(Buffer.alloc(5000, 65));
    if (u === '/drop') {
      r.writeHead(200, { 'content-length': '100000' });
      r.write('partial');
      return setTimeout(() => r.socket.destroy(), 100);
    }
    if (u === '/large') return r.end(Buffer.alloc(3e5, 66));
    if (u === '/silent') return; // never answers
    if (u === '/bomb') return r.end(zlib.gzipSync(Buffer.alloc(60 << 20)));
    if (u === '/packed') {
      r.writeHead(200, { 'content-encoding': 'gzip' });
      const z = zlib.createGzip(),
        more = setInterval(() => z.write(crypto.randomBytes(200000)), 5);
      r.on('close', () => (clearInterval(more), gone++));
      return z.pipe(r);
    }
    if (u === '/slices') {
      for (let i = 1; i <= 4; i++) setTimeout(() => (i < 4 ? r.write('x'.repeat(1000)) : r.end()), i * 5);
      return;
    }
    if (u === '/endless' || u === '/drip' || u === '/late') {
      r.on('close', () => (clearInterval(t), gone++));
      r.on('error', () => {});
      const t = setInterval(() => r.write(u === '/endless' ? Buffer.alloc(1 << 20, 65) : 'x'), u === '/late' ? 400 : 10);
      return;
    }
    if (u === '/echo') {
      let b = '';
      q.on('data', c => (b += c));
      return q.on('end', () => r.end(JSON.stringify({ method: q.method, type: q.headers['content-type'], body: b })));
    }
    r.writeHead(500);
    r.end();
  });
  const u = s.url;
  const t0 = Date.now();

  let r = await fetch.read(u + '/plain');
  ok(r.status === 200 && r.body.toString() === text, 'reads a body');
  r = await fetch.read(u + '/go');
  ok(r.body.toString() === text && /\/plain$/.test(r.url), 'follows a redirect');
  const err = p =>
    p.then(
      () => null,
      e => e
    );
  let e = await err(fetch.read(u + '/loop'));
  ok(e && e.code === 'redirects', 'stops after too many redirects');
  e = await err(fetch.read(u + '/astray'));
  ok(e && e.code === 'url', 'a redirect to something that is no address is an error, not the end of the service');
  e = await err(fetch.read(u + '/missing'));
  ok(e && e.code === 'status' && e.status === 404 && e.message === 'HTTP 404', 'a status other than 200 is an error with the status');
  e = await err(fetch.read(u + '/missing', { statusText: st => 'server answered ' + st }));
  ok(e && e.message === 'server answered 404', 'the message of a refused status can be chosen');
  r = await fetch.read(u + '/missing', { anyStatus: true });
  ok(r.status === 404 && r.body.toString() === 'no', 'anyStatus returns any status with its body');
  r = await fetch.read(u + '/gz-header');
  ok(r.body.toString() === text, 'a body the server says is gzip is unpacked');
  r = await fetch.read(u + '/file.gz');
  ok(r.body[0] === 0x1f, 'a .gz file is left as it is by default');
  r = await fetch.read(u + '/file.gz', { unzip: 'sniff' });
  ok(r.body.toString() === text, 'with unzip: sniff a gzip file is recognised by its first bytes');
  e = await err(fetch.read(u + '/big', { maxBytes: 1000 }));
  ok(e && e.code === 'big', 'a body over maxBytes is refused');
  e = await err(fetch.read(u + '/drop'));
  ok(e && e.code === 'lost', 'a connection that drops after the headers is an error (' + (e && e.message) + ')');
  e = await err(fetch.read(u + '/silent', { idleMs: 300 }));
  ok(e && e.code === 'timeout', 'a server that does not answer times out');
  e = await err(fetch.read(u + '/silent', { totalMs: 300, totalText: 'no answer from GitHub in time' }));
  ok(e && e.message === 'no answer from GitHub in time', 'an overall time limit with its own message');
  e = await err(fetch.read(u + '/plain', { allowHttp: false }));
  ok(e && e.code === 'http', 'plain http is refused where only https is allowed');
  e = await err(fetch.read('ftp://x/y'));
  ok(e && e.code === 'url', 'only http and https');
  e = await err(fetch.read('not an address'));
  ok(e && e.code === 'url', 'an address that is not one');
  e = await err(fetch.read(u + '/plain', { refuseLocal: true }));
  ok(e && e.code === 'local', 'refuseLocal refuses the TV itself');
  r = await fetch.read(u + '/echo', { body: { a: 1 } });
  const echo = JSON.parse(r.body.toString());
  ok(echo.method === 'POST' && echo.type === 'application/json' && echo.body === '{"a":1}', 'a body is POSTed as JSON');
  // and read on the other side, where it comes in two pieces that part a letter
  const named = Buffer.from('{"label":"Été"}'),
    web = req('web');
  const took = await new Promise(res => {
    const own = http
      .createServer((q, a) => web.body(q).then(b => (a.end(), own.close(), res(b))))
      .listen(0, '127.0.0.1', () => {
        const q = http.request({ port: own.address().port, host: '127.0.0.1', method: 'POST', agent: false });
        q.on('error', () => {});
        q.setNoDelay(true);
        q.write(named.slice(0, 11));
        setTimeout(() => q.end(named.slice(11)), 50);
      });
  });
  ok(took.label === 'Été', 'a request in pieces keeps its letters whole (' + JSON.stringify(took) + ')');
  const f = path.join(tmp, 'f.txt');
  r = await fetch.toFile(u + '/plain', f);
  ok(
    fs.readFileSync(f, 'utf8') === text && r.sha256 === crypto.createHash('sha256').update(text).digest('hex'),
    'toFile writes the file and returns its SHA-256'
  );
  r = await fetch.read(u + '/plain', { unzip: 'sniff', totalMs: 2000 });
  ok(r.body.toString() === text, 'and one that is not packed is left as it is');
  // piece by piece, for what is too large to keep
  let got = '';
  r = await fetch.pieces(u + '/file.gz', { unzip: 'sniff' }, c => void (got += c));
  ok(got.split('\n').length === 101 && r.status === 200, 'pieces hands over the unpacked body');
  let working = 0,
    most = 0,
    n = 0;
  await fetch.pieces(u + '/slices', {}, () => {
    most = Math.max(most, ++working);
    n++;
    return sleep(20).then(() => working--);
  });
  ok(most === 1 && n > 1, 'the next piece waits for the work on the one before (' + n + ' pieces)');
  e = await err(
    fetch.pieces(u + '/slices', {}, () => {
      throw new Error('enough');
    })
  );
  ok(e && e.message === 'enough', 'an error of the reader ends the download');
  // what never ends
  gone = 0;
  e = await err(fetch.pieces(u + '/endless', { maxBytes: 3 << 20, bigText: 'too large' }, () => {}));
  ok(e && e.message === 'too large', 'a body without an end stops at its size');
  e = await err(fetch.pieces(u + '/drip', { totalMs: 400, totalText: 'took too long' }, () => {}));
  ok(e && e.message === 'took too long', 'and one that comes drop by drop at its time');
  let after = 0;
  e = await err(fetch.pieces(u + '/late', { totalMs: 200 }, () => after++));
  await sleep(500);
  ok(e && e.code === 'timeout' && !after && gone === 3, 'nothing is read after that, and the connections are closed (' + gone + ' of 3)');
  // a small file that unpacks to a large one: its download is over long before
  n = 0;
  const unpack = zlib.createGunzip;
  let gz,
    unpacked = 0;
  const packer = f => Object.defineProperty(zlib, 'createGunzip', { value: f, configurable: true });
  packer(() => (gz = unpack()));
  e = await err(fetch.pieces(u + '/bomb', { maxBytes: 1 << 20, unzip: 'sniff' }, c => void (n += c.length)));
  const then = n;
  gz.on('data', c => (unpacked += c.length));
  gz.resume();
  await sleep(200);
  ok(e && e.code === 'big' && n === then && n <= 1 << 20 && unpacked < 20 << 20, 'the size counts what is unpacked, and unpacking stops');
  packer(unpack);
  gone = 0;
  gone = 0;
  e = await err(fetch.toFile(u + '/packed', tmp)); // a folder: it cannot be written
  await sleep(200);
  ok(e && e.code === 'EISDIR' && gone === 1, 'a download that cannot be written ends its connection');
  gone = 0;
  e = await err(fetch.pieces(u + '/packed', { maxBytes: 1 << 20 }, () => {}));
  await sleep(200);
  ok(e && e.code === 'big' && gone === 1, 'a packed answer without an end is cut off too');
  const parts = [];
  r = await fetch.pieces(u + '/file.gz', { unzip: 'sniff' }, c => void parts.push(c));
  ok(Buffer.concat(parts).toString() === text && r.bytes === text.length, 'pieces gives the unpacked body piece by piece');
  e = await err(fetch.pieces(u + '/drop', {}, () => {}));
  ok(e && e.code === 'lost', 'pieces: a connection that drops');
  e = await err(fetch.pieces(u + '/big', { maxBytes: 1000 }, () => {}));
  ok(e && e.code === 'big', 'pieces: too large');
  gone = 0;
  for (const what of ['/endless', '/silent']) {
    const h = fetch.hold(),
      t1 = Date.now();
    setTimeout(h.stop, 150);
    e = await err(fetch.pieces(u + what, { hold: h }, () => {}));
    ok(e && e.code === 'stopped' && Date.now() - t1 < 1000, 'a request can be ended from outside: ' + what);
    e = await err(fetch.read(u + '/plain', { hold: h }));
    ok(e && e.code === 'stopped', 'and nothing more is asked with it');
  }
  await sleep(50);
  ok(gone === 1, 'the server sees that connection close');
  r = await fetch.read(u + '/empty', { unzip: 'sniff', totalMs: 2000 });
  ok(r.body.length === 0, 'an empty body ends, also when its first bytes are looked at');
  // the same bodies in one piece and letter by letter (each write is a chunk of its own for the reader)
  {
    const words = 'Téléjournal été, Новости, 東京の夜\n'.repeat(20),
      packed = zlib.gzipSync(words),
      seen = [];
    let body = Buffer.alloc(0),
      head = {},
      size = 0,
      cut = false;
    const p = await serve((q, a) => {
      a.writeHead(200, head);
      a.flushHeaders();
      const step = size || body.length || 1;
      for (let i = 0; i < body.length; i += step) a.write(body.slice(i, i + step));
      if (cut) setTimeout(() => a.socket.destroy(), 50);
      else a.end();
    });
    const get = async (b, step, h, opts) => {
      body = b;
      size = step;
      head = h || {};
      let first = 0;
      const all = [];
      const e = await err(
        fetch.pieces(p.url, Object.assign({ unzip: 'sniff', totalMs: 3000 }, opts), c => void (all.push(c), (first = first || c.length)))
      );
      return { text: Buffer.concat(all), first, n: all.length, e };
    };
    const bodies = {
      packed: [packed, words],
      plain: [Buffer.from(words), words],
      empty: [Buffer.alloc(0), ''],
      'one letter': [Buffer.from('<'), '<'],
      'the first byte of gzip alone': [Buffer.from([0x1f]), '\x1f'],
      'the first byte of gzip before another': [Buffer.from('\x1f<tv>'), '\x1f<tv>'],
    };
    for (const name of Object.keys(bodies))
      for (const step of [0, 1, 2, 3]) {
        const r = await get(bodies[name][0], step);
        if (r.e || r.text.toString() !== bodies[name][1]) seen.push(name + ' by ' + step + ': ' + (r.e ? r.e.message : r.text.length));
      }
    ok(!seen.length, 'a body is recognised by its first bytes, however they come (' + seen.join('; ') + ')');
    r = await get(Buffer.from(words), 1);
    ok(r.first <= 2 && r.n > 100, 'no more than two bytes wait for that (' + r.first + ', ' + r.n + ' pieces)');
    r = await get(packed, 1, { 'content-encoding': 'gzip' });
    ok(!r.e && r.text.toString() === words, 'one the server says is gzip, byte by byte');
    const ends = [];
    for (const step of [0, 1]) {
      ends.push((await get(packed.slice(0, 60), step)).e);
      ends.push((await get(packed.slice(0, 60), step, { 'content-encoding': 'gzip' })).e);
    }
    ok(
      ends.every(e => e && /unexpected end/.test(e.message)),
      'one that ends too early is an error (' + ends.map(e => e && e.message).join() + ')'
    );
    cut = true;
    r = await get(packed.slice(0, 1), 1);
    ok(r.e && r.e.code === 'lost' && !r.n, 'a connection that drops after the first byte too');
    cut = false;
    const bomb = zlib.gzipSync(Buffer.alloc(3 << 20)),
      over = [];
    for (const step of [0, 1]) over.push(await get(bomb, step, {}, { maxBytes: 1 << 20 }));
    ok(
      over.every(r => r.e && r.e.code === 'big' && r.text.length <= 1 << 20),
      'the size counts what is unpacked, also byte by byte (' + over.map(r => (r.e ? r.e.code : 'none') + ' ' + r.text.length).join() + ')'
    );
    p.server.close();
  }
  // what is given up is closed at once, seen from the other side, and does nothing any more
  {
    const open = new Set(),
      asked = {},
      lost = [];
    const stray = e => lost.push(String((e && e.message) || e));
    process.on('unhandledRejection', stray);
    process.on('uncaughtException', stray);
    const drip = a => {
      const t = setInterval(() => a.write(Buffer.alloc(1000, 65)), 5);
      a.on('close', () => clearInterval(t));
    };
    const x = await serve((q, a) => {
      const to = q.url.split('?')[0];
      asked[to] = (asked[to] || 0) + 1;
      open.add(a);
      a.on('error', () => {});
      a.on('close', () => open.delete(a));
      a.on('finish', () => open.delete(a));
      // sends on, and never stops talking
      const on = { '/on': '/plain', '/twice': '/on', '/on-silent': '/silent', '/round': '/round', '/astray': 'http://[bad' }[to];
      if (on) {
        a.writeHead(302, { location: on });
        return drip(a);
      }
      if (to === '/plain') return a.end(text);
      if (to === '/404') {
        a.writeHead(404);
        return drip(a);
      }
      if (to === '/late-on') return setTimeout(() => (a.writeHead(302, { location: '/never' }), a.end()), 150);
      if (to === '/late-drop') return setTimeout(() => a.socket.destroy(), 150);
      if (to === '/broken') {
        a.writeHead(200, { 'content-encoding': 'gzip' });
        return a.write(packed.slice(0, 5000)), setTimeout(() => a.write('no gzip'.repeat(100)), 150);
      }
      if (to === '/drip') return drip(a);
      // /silent says nothing
    });
    const packed = zlib.gzipSync(crypto.randomBytes(20000));
    // everything the server still has open a moment later
    const closed = async () => {
      for (let i = 0; i < 20 && open.size; i++) await sleep(10);
      return !open.size;
    };
    const said = [];
    const gives = async (what, p, want) => {
      const t = Date.now(),
        r = await p.then(
          v => 'ok',
          e => e.code || e.message
        ),
        took = Date.now() - t,
        shut = await closed();
      if (r !== want || !shut || took > 600) said.push(what + ': ' + r + ', ' + open.size + ' open, ' + took + ' ms');
      open.forEach(a => a.socket.destroy());
      open.clear();
    };
    const slow = { totalMs: 80, idleMs: 3000 },
      file = path.join(tmp, 'on.txt');
    await gives('no headers', fetch.read(x.url + '/silent', slow), 'timeout');
    await gives('sent on to one that is silent', fetch.read(x.url + '/on-silent', slow), 'timeout');
    await gives('a body without an end', fetch.read(x.url + '/drip', slow), 'timeout');
    ok(!said.length, 'at its time a request is closed, whatever it waits for (' + said.splice(0).join('; ') + ')');
    await gives('read', fetch.read(x.url + '/on', { totalMs: 3000 }), 'ok');
    await gives('read, twice', fetch.read(x.url + '/twice', { totalMs: 3000 }), 'ok');
    await gives('toFile', fetch.toFile(x.url + '/twice', file), 'ok');
    ok(
      !said.length && fs.readFileSync(file, 'utf8') === text,
      'an answer that sends on is closed, however much it says (' + said.splice(0).join('; ') + ')'
    );
    for (const [to, want] of [
      ['/round', 'redirects'],
      ['/astray', 'url'],
      ['/404', 'status'],
    ]) {
      await gives('read ' + to, fetch.read(x.url + to), want);
      await gives('toFile ' + to, fetch.toFile(x.url + to, file), want);
    }
    ok(!said.length, 'so is one that is refused (' + said.splice(0).join('; ') + ')');
    // a server that takes the connection and does not even begin with TLS
    let held = 0;
    const mute = net.createServer(c => {
      held++;
      c.on('error', () => {});
      c.on('close', () => held--);
      c.resume();
    });
    await new Promise(r => mute.listen(0, '127.0.0.1', () => r(0)));
    const port = /** @type {any} */ (mute.address()).port;
    e = await err(fetch.read('https://127.0.0.1:' + port + '/', slow));
    for (let i = 0; i < 20 && held; i++) await sleep(10);
    ok(e && e.code === 'timeout' && !held, 'the time counts while it still connects (' + held + ' open)');
    mute.close();
    // many in a row, and what comes after the end: an answer that sends on, a dropped connection, a broken body, a reader that is done late
    let late = 0,
      over = false;
    const take = () => {
      if (over) late++;
      return sleep(150).then(() => {
        throw new Error('too late');
      });
    };
    for (let i = 0; i < 5; i++) {
      over = false;
      const all = await Promise.all(
        ['/silent', '/on-silent', '/late-on', '/late-drop', '/drip', '/broken'].map(to => err(fetch.pieces(x.url + to, slow, take)))
      );
      over = true;
      if (!all.every(e => e && e.code === 'timeout')) said.push(all.map(e => e && (e.code || e.message)).join());
      if (!(await closed())) said.push(open.size + ' open');
    }
    await sleep(300);
    ok(!said.length, 'the same thirty times (' + said.slice(0, 3).join('; ') + ')');
    ok(!late && !asked['/never'] && !lost.length, 'and nothing comes after it (' + [late, asked['/never'], lost.join()].join(', ') + ')');
    process.removeListener('unhandledRejection', stray);
    process.removeListener('uncaughtException', stray);
    x.server.close();
  }
  ok(Date.now() - t0 < 8000, 'all of this ends quickly');
  s.server.close();
});
