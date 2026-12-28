// Live TV against bad and broken providers, through its public API and its phone page only. Every case runs in a process of its own, so one
// that stops the service does not hide the others. The random part repeats with CALMTV_SEED=<the seed it prints>; one case alone:
// node tools/test/liveodd.test.js "<its name>"
const cp = require('child_process'),
  http = require('http'),
  zlib = require('zlib');
const { ok, serve, sleep, req, call, run } = require('./lib');
const nc = req('netcompat');
const SEED = +(process.env.CALMTV_SEED || Date.now() % 1e9);
let seed = SEED;
const rnd = n => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return Math.floor((seed / 0x80000000) * n);
};
const pick = a => a[rnd(a.length)];
const USER = 'odduser77',
  PASS = 'oddpass88';

const two = n => ('0' + n).slice(-2);
// a time as XMLTV writes it, hours from now, in a time zone
const at = (h, zone) => {
  const z = zone || 0,
    d = new Date(Date.now() + (h + z) * 3600000);
  const day = d.getUTCFullYear() + two(d.getUTCMonth() + 1) + two(d.getUTCDate());
  return day + two(d.getUTCHours()) + two(d.getUTCMinutes()) + two(d.getUTCSeconds()) + ' ' + (z < 0 ? '-' : '+') + two(Math.abs(z)) + '00';
};
const prog = (id, title, from, to) =>
  '<programme start="' + (from || at(-1)) + '" stop="' + (to || at(1)) + '" channel="' + id + '"><title>' + title + '</title></programme>';
const guide = inner => '<?xml version="1.0"?><tv>' + inner + '</tv>';
const chan = (n, more) =>
  Object.assign({ stream_id: n, name: 'Chan ' + n, epg_channel_id: 'c' + n, stream_icon: 'http://logo/x.png', category_id: '1' }, more);
const good = () => ({
  login: { user_info: { auth: 1, status: 'Active', max_connections: '1' }, server_info: {} },
  cats: [{ category_id: '1', category_name: 'News' }],
  streams: [chan(1), chan(2)],
  guide: guide(prog('c1', 'First') + prog('c2', 'Second')),
});

let part = good(),
  base = '',
  code = '',
  phone = '',
  live = null;
const wrong = []; // exceptions and rejections nobody caught
let longest = 0;
const answer = (what, q, r) => {
  if (typeof what === 'function') return what(q, r);
  r.end(typeof what === 'string' || Buffer.isBuffer(what) ? what : JSON.stringify(what));
};
const get = u => call(live, u);
const post = (u, b) => call(live, u, 'POST', b);
const say = (p, body) =>
  new Promise((resolve, reject) => {
    const rq = nc.request(http, phone + p, { method: 'POST', headers: { 'content-type': 'application/json' }, timeout: 5000 }, r => {
      const b = [];
      r.on('data', c => b.push(c));
      r.on('end', () => {
        const out = Buffer.concat(b).toString();
        let j = null;
        try {
          j = JSON.parse(out);
        } catch (_) {}
        resolve({ code: r.statusCode, out, j });
      });
    });
    rq.on('error', reject);
    rq.on('timeout', () => rq.destroy(new Error('the phone page does not answer')));
    rq.end(typeof body === 'string' ? body : JSON.stringify(Object.assign({ code }, body)));
  });
const idle = async ms => {
  const end = Date.now() + (ms || 5000);
  for (;;) {
    await sleep(15);
    const s = (await get('/api/live/status')).j;
    if (s && s.state === 'idle') return true;
    if (Date.now() > end) return false;
  }
};
const reload = async ms => {
  await post('/api/live/refresh');
  return idle(ms);
};
const list = async () => (await get('/api/live/channels')).j.channels;
const now = async id => {
  const e = ((await get('/api/live/epg?ids=' + encodeURIComponent(id))).j || {})[id];
  return (e && e.now && e.now[2]) || '';
};
const pairUp = async () => {
  const p = (await post('/api/live/pair')).j;
  code = String(p.code);
  phone = 'http://127.0.0.1:' + /:(\d+)\/?$/.exec(p.url)[1];
  await sleep(30);
};
// the login and every category, as the phone page does it
let offered = 0;
const setUp = async () => {
  await pairUp();
  const c = await say('/connect', { server: base, user: USER, pass: PASS });
  if (c.code !== 200) return c;
  offered = c.j.cats.length;
  const b = await say('/bouquet', { on: c.j.cats.map(x => x.id) });
  await idle();
  return b;
};
const playlist = async text => {
  part.m3u = text;
  await post('/api/live/settings', { playlistUrl: base + '/list.m3u', epgUrl: base + '/xmltv.php' });
  return idle();
};
// what must hold whatever was sent; returns the first thing that does not
const sound = async () => {
  if (wrong.length) return 'not caught: ' + wrong[0];
  for (const u of ['status', 'channels', 'home', 'state', 'epg?ids=c1,__proto__,constructor,toString&full=1', 'epg?ids=constructor,c1']) {
    let a;
    try {
      a = await get('/api/live/' + u);
    } catch (e) {
      return u + ' throws ' + e.message;
    }
    if (a.code !== 200 || !a.j) return u + ' does not answer with JSON';
    let text = a.out;
    if (u === 'channels') {
      for (const c of a.j.channels) {
        const words = [1, 2, 3, 4, 5, 6, 7, 8, 9].every(i => typeof c[i] === 'string');
        if (!words || c.length !== 13 || !Array.isArray(c[11]) || !c[11].every(x => typeof x === 'string'))
          return 'a channel whose fields are not text: ' + JSON.stringify(c).slice(0, 150);
        if (!/^(?:[0-9a-f]{10}|x\d{1,12})(-\d+)?$/.test(c[6])) return 'a key no favourite can have: ' + c[6].slice(0, 40);
      }
      if (new Set(a.j.channels.map(c => c[6])).size !== a.j.channels.length) return 'two channels with one key';
      text = JSON.stringify([a.j.groups, a.j.channels.map(c => c.filter((_, i) => i !== 5 && i !== 12))]);
    }
    if (text.includes(USER) || text.includes(PASS)) return 'the login is in the reply of ' + u;
  }
  return '';
};
const fine = async name => {
  const w = await sound();
  ok(!w, name + ': the service is sound' + (w ? ' (' + w + ')' : ''));
};

const cases = {};
// the earlier channels and guide survive a failed refresh
const survives = (name, key, reply, ms) => {
  cases[name] = async () => {
    await setUp();
    ok((await list()).length === 2 && (await now('c1')) === 'First', name + ': loaded before');
    part[key] = reply;
    ok(await reload(ms), name + ': the refresh ends');
    ok((await list()).length === 2, name + ': the earlier channels stay');
    ok((await now('c1')) === 'First', name + ': the earlier guide stays');
    part = good();
    part.streams.push(chan(3));
    await reload();
    ok((await list()).length === 3, name + ': the next good refresh works');
  };
};
const cut = (body, head, n) => (q, r) => {
  r.writeHead(200, Object.assign({ 'content-length': body.length }, head));
  r.write(body.slice(0, n));
  setTimeout(() => (r.destroy ? r.destroy() : r.socket.destroy()), 20);
};
const streams = Buffer.from(JSON.stringify(good().streams)),
  xml = Buffer.from(good().guide),
  packed = zlib.gzipSync(Buffer.from(guide(prog('c1', 'First') + 'x'.repeat(50000))));
const loop = (q, r) => {
  r.writeHead(302, { location: q.url });
  r.end();
};
const badHop = (q, r) => {
  r.writeHead(302, { location: 'http://[bad' });
  r.end();
};
const html = '<!DOCTYPE html><html><body>Service unavailable</body></html>';
survives('channels cut', 'streams', cut(streams, {}, 40));
survives('channels are HTML', 'streams', html);
survives('channels are an object', 'streams', { user_info: { auth: 0 } });
survives('channels are an empty list', 'streams', []);
survives('channels are null', 'streams', 'null');
survives('channels in a redirect loop', 'streams', loop);
survives('channels redirected to no address', 'streams', badHop);
survives('login redirected to no address', 'login', badHop);
survives('login is an array', 'login', []);
survives('guide cut', 'guide', cut(xml, {}, 60));
survives('guide is HTML', 'guide', html);
survives('guide is empty', 'guide', '');
survives('guide in a redirect loop', 'guide', loop);
survives('guide redirected to no address', 'guide', badHop);
survives('guide gzip cut', 'guide', cut(packed, { 'content-encoding': 'gzip' }, 60));
survives('guide gzip broken', 'guide', Buffer.concat([packed.slice(0, 40), Buffer.alloc(200, 7)]));
survives(
  'guide with a CDATA that never closes',
  'guide',
  guide('<programme start="' + at(-1) + '" channel="c1"><title><![CDATA[' + 'x'.repeat(2e5))
);

cases['proto and constructor from a provider'] = async () => {
  const odd = ['__proto__', 'constructor', 'toString'];
  part.cats = odd.map(n => ({ category_id: n, category_name: n }));
  part.streams = (q, r) => {
    const id = new nc.URL(q.url, base).searchParams.get('category_id');
    r.end(JSON.stringify([chan(odd.indexOf(id) + 1, { name: id, epg_channel_id: id, category_id: id })]));
  };
  part.guide = guide(odd.map(n => prog(n, 'On ' + n)).join(''));
  await setUp();
  const l = await list();
  ok(l.length === 3 && l.every(c => odd.includes(c[3])), 'proto and constructor from a provider: three channels in their groups');
  for (const n of odd) ok((await now(n)) === 'On ' + n, 'proto and constructor from a provider: the guide of ' + n);
};
cases['proto and constructor in a playlist'] = async () => {
  const odd = ['__proto__', 'constructor'];
  part.guide = guide('<channel id="g1"><display-name>constructor</display-name></channel>' + prog('g1', 'By name'));
  await playlist(
    '#EXTM3U\n' + odd.map((n, i) => '#EXTINF:-1 tvg-id="' + n + '@HD" group-title="' + n + '",N' + i + '\nhttp://h/' + i).join('\n')
  );
  ok((await list()).length === 2, 'proto and constructor in a playlist: both channels');
  await pairUp();
  const c = await say('/connect', { link: base + '/list.m3u' });
  ok(
    c.code === 200 && c.j.cats.length === 2 && c.j.cats.every(x => x.n === 1),
    'proto and constructor in a playlist: both groups, one channel each'
  );
};
cases['a guide channel named constructor'] = async () => {
  part.guide = guide('<channel id="g1"><display-name>constructor</display-name></channel>' + prog('c1', 'First'));
  await setUp();
  ok((await now('c1')) === 'First', 'a guide channel named constructor: the guide is read');
};
cases['fields of the wrong kind'] = async () => {
  const deep = JSON.parse('['.repeat(500) + ']'.repeat(500));
  const odd = [null, 5, [], {}, true, deep, { toString: 1 }, ['http://a/b'], -3, 1e21, '1.5', '0x10'];
  part.streams = [null, 7, 'x', chan(1)];
  odd.forEach((v, i) =>
    ['name', 'epg_channel_id', 'stream_icon', 'stream_id'].forEach((k, j) => part.streams.push(chan(100 + i * 4 + j, { [k]: v })))
  );
  part.cats.push(
    null,
    0,
    3,
    { category_id: null, category_name: {} },
    { category_id: {}, category_name: 'x' },
    { category_id: 9, category_name: { toString: 1 } }
  );
  const s = await setUp();
  ok(offered === 1, 'entries that are no categories are left out');
  ok(s.code === 200 && (await list()).some(c => c[2] === 'Chan 1'), 'fields of the wrong kind: the good channel is still there');
};
cases['names and ids'] = async () => {
  const names = ['a\u0000b\u0007', '"q" \'s\' <b>&', '📺 TV', '\u202eabc\u200f', 'L'.repeat(10000), '  ', '\ud800'];
  part.streams = names.map((n, i) => chan(i + 1, { name: n })).concat([chan(1), chan(1), chan(-4), chan(0), chan(999999999999)]);
  await setUp();
  ok((await list()).length >= 9, 'names and ids: read');
};
cases['5,000 groups'] = async () => {
  let t = '#EXTM3U\n';
  for (let i = 0; i < 5000; i++) t += '#EXTINF:-1 group-title="G' + i + '",C' + i + '\nhttp://h/' + i + '\n';
  await playlist(t);
  ok((await list()).length === 5000, '5,000 groups: all read');
};
cases['a very long line in a playlist'] = async () => {
  await playlist('#EXTM3U\n#EXTINF:-1,' + 'a'.repeat(100000) + '\nhttp://h/1\n#EXTINF:-1,B\nhttp://h/2\n');
  ok(
    (await list()).some(c => c[2] === 'B'),
    'a very long line in a playlist: the next channel is read'
  );
};
cases['tags that never close in a guide'] = async () => {
  part.guide = guide('<channel id="z">' + '<display-name>'.repeat(40000) + '</channel>' + prog('c1', 'First'));
  await setUp();
  ok((await now('c1')) === 'First', 'tags that never close in a guide: the rest is read');
};
cases['chunks of one byte'] = async () => {
  part.guide = guide(prog('c1', 'Été 📺'));
  const b = Buffer.from(part.guide);
  part.guide = (q, r) => {
    let i = 0;
    const next = () => {
      for (let k = 0; k < 20 && i < b.length; k++) r.write(b.slice(i, ++i));
      if (i < b.length) setImmediate(next);
      else r.end();
    };
    next();
  };
  await setUp();
  ok((await now('c1')) === 'Été 📺', 'chunks of one byte: letters are whole');
};
cases['times and entities'] = async () => {
  const z = (t, s) => t.replace(/ .*/, s);
  part.streams = [1, 2, 3, 4, 5, 6].map(n => chan(n));
  part.guide = guide(
    prog('c1', 'Summer', at(-1, 2), at(1, 1)) + // the clock went back while it ran
      prog('c2', 'x', 'yesterday', '99999999999999 +9999') +
      prog('c3', 'A &amp;lt; B &#233; &unknown; &', at(-1), at(1)) +
      prog('c4', 'Short', at(-1).replace(/^(\d{12})\d\d/, '$1'), at(1).replace(/^(\d{12})\d\d/, '$1')) +
      prog('c5', 'Zulu', z(at(-1), ' Z'), z(at(1), ' Z')) +
      prog('c6', 'West', at(-1, -8), at(1, -8))
  );
  await setUp();
  ok((await now('c1')) === 'Summer' && (await now('c6')) === 'West' && (await now('c5')) === 'Zulu', 'times and entities: time zones');
  ok((await now('c4')) === 'Short', 'times and entities: a time without seconds (XMLTV allows it)');
  ok((await now('c3')).startsWith('A &lt; B é'), 'times and entities: each entity is read once, numbers too');
};
cases['a reply that never ends'] = async () => {
  await setUp();
  const open = [];
  part.guide = (q, r) => open.push(setInterval(() => r.write('<x>'), 20));
  await post('/api/live/refresh');
  await sleep(200);
  part.guide = good().guide;
  part.m3u = '#EXTM3U\n#EXTINF:-1,New\nhttp://h/1\n';
  await post('/api/live/settings', { playlistUrl: base + '/list.m3u' });
  let l = [];
  for (let i = 0; i < 100 && !l.length; i++) {
    await sleep(30);
    l = await list();
  }
  ok(l.length === 1 && l[0][2] === 'New', 'a reply that never ends: another source is read within three seconds');
  open.forEach(clearInterval);
};
cases['the phone page gets nonsense'] = async () => {
  await pairUp();
  for (const b of ['null', '[]', '5', '{', '"x"']) {
    const r = await say('/start', b).catch(e => ({ code: 0, out: e.message }));
    ok(r.code === 403 || r.code === 400, 'the phone page gets nonsense: ' + b + ' is refused (' + r.code + ')');
    await pairUp();
  }
  const r = await say('/connect', { server: { a: 1 }, user: [], pass: 5 }).catch(() => ({ code: 0 }));
  ok(r.code === 400, 'the phone page gets nonsense: a login that is not text is refused');
};
cases['200 random rounds'] = async () => {
  await setUp();
  const odd = [null, 0, -1, 1e30, '', 'x', [], {}, '__proto__', 'constructor', true, '\u0000', 'é'.repeat(3000), [[[]]], '5'];
  let first = 0;
  for (let i = 1; i <= 200; i++) {
    part = good();
    const key = pick(['streams', 'guide', 'login', 'streams', 'guide']),
      how = rnd(5);
    if (key === 'streams' && how < 3) {
      part.streams = [];
      for (let k = rnd(8); k >= 0; k--)
        part.streams.push(chan(k + 1, { [pick(['name', 'stream_id', 'epg_channel_id', 'stream_icon'])]: pick(odd) }));
    } else {
      let b = Buffer.from(typeof part[key] === 'string' ? part[key] : JSON.stringify(part[key]));
      if (how === 0) b = b.slice(0, rnd(b.length));
      else if (how < 3) for (let k = 0; k < 4; k++) b[rnd(b.length)] = rnd(256);
      else if (how === 3) b = Buffer.from(pick(odd) === null ? 'null' : JSON.stringify(pick(odd)));
      part[key] = how === 4 ? cut(b, {}, rnd(b.length)) : b;
    }
    const done = await reload(3000),
      w = done ? await sound() : 'the refresh does not end';
    if (w) {
      ok(false, '200 random rounds: seed ' + SEED + ', round ' + i + ', ' + key + ': ' + w);
      return;
    }
    if (i === 50 && global.gc) {
      global.gc();
      first = process.memoryUsage().heapUsed;
    }
  }
  global.gc();
  const more = (process.memoryUsage().heapUsed - first) / 1048576;
  ok(more < 4, '200 random rounds: memory does not grow (' + more.toFixed(1) + ' MB over the last 150)');
};

async function one(name) {
  live = req('live');
  process.on('uncaughtException', e => wrong.push((e && e.message) || String(e)));
  process.on('unhandledRejection', e => wrong.push('rejection: ' + ((e && /** @type {any} */ (e).message) || e)));
  const s = await serve((q, r) => {
    r.on('error', () => {});
    if (q.url.startsWith('/xmltv')) return answer(part.guide, q, r);
    if (q.url.startsWith('/list')) return answer(part.m3u, q, r);
    answer(/get_live_categories/.test(q.url) ? part.cats : /get_live_streams/.test(q.url) ? part.streams : part.login, q, r);
  });
  base = s.url;
  // the processor time between two turns of the loop: another program that takes the processor does not count
  const used = () => {
    const c = process.cpuUsage();
    return (c.user + c.system) / 1000;
  };
  let last = Date.now(),
    cpu = used();
  setInterval(() => {
    const t = Date.now(),
      c = used();
    longest = Math.max(longest, Math.round(Math.min(t - last, c - cpu)));
    last = t;
    cpu = c;
  }, 5);
  await cases[name]();
  await sleep(20);
  await fine(name);
  ok(longest <= 200, name + ': never busy for more than 200 ms (' + longest + ')');
}

run(async () => {
  const only = process.argv[2];
  if (only) return one(only);
  console.log('seed ' + SEED);
  for (const name of Object.keys(cases)) {
    const r = cp.spawnSync(process.execPath, ['--expose-gc', __filename, name], {
      env: Object.assign({}, process.env, { CALMTV_SEED: String(SEED) }),
      encoding: 'utf8',
      timeout: 20000,
    });
    process.stdout.write(r.stdout || '');
    if (r.status !== 0) ok(false, name + (r.status === null ? ': did not end in time' : ''));
  }
});
