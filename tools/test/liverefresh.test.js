// Live TV's channels and guide over time (helper/live.js): when they are read again, what a failure leaves, what a new login takes away, what a
// power cut between two files does, and that a large catalogue never holds the service up.
const fs = require('fs'),
  path = require('path'),
  http = require('http'),
  cp = require('child_process');
const { root, tmp, ok, serve, sleep, req, call, run } = require('./lib');
const nc = req('netcompat');
const DIR = process.env.CALMTV_LIVE_DIR;
const inDir = f => path.join(DIR, f);
const HOUR = 3600000;

const realNow = Date.now,
  realUp = process.uptime;
let clock = 0, // added to the time of day
  passed = 0; // time that went by
Date.now = () => realNow() + clock + passed;
process.uptime = () => realUp.call(process) + passed / 1000;

run(async () => {
  // what an earlier version, or a service stopped while reading, left behind
  nc.mkdirp(DIR);
  fs.writeFileSync(inDir('epg.json'), '{"v":4}');
  fs.writeFileSync(inDir('playlist.json.1.tmp'), 'x');
  fs.writeFileSync(inDir('playlist.json'), '{"v":2,"cha');
  const live = req('live');
  ok(fs.readdirSync(DIR).join() === 'playlist.json', 'half files and the guide of an earlier version are removed at the start');

  const stamp = h => new Date(Date.now() + h * HOUR).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
  const asked = [];
  let title = 'One',
    until = 2,
    down = '', // what does not answer: list, guide
    hang = '',
    m3u = '',
    channels = 1;
  const sv = await serve((q, r) => {
    const u = new nc.URL(q.url, 'http://x'),
      a = u.searchParams.get('action') || (u.pathname === '/xmltv.php' ? 'guide' : u.pathname.slice(1));
    asked.push(a);
    r.on('error', () => {});
    if (hang === a) {
      const t = setInterval(() => r.write(' '), 10);
      return r.on('close', () => (clearInterval(t), asked.push('left ' + a)));
    }
    if (u.pathname === '/list.m3u') return down === 'list' ? r.writeHead(500) && r.end() : r.end(m3u);
    if (u.pathname === '/xmltv.php' || u.pathname === '/own.xml') {
      if (down === 'guide') return r.writeHead(500), r.end();
      return r.end(
        '<tv><programme channel="a,b" start="' + stamp(-1) + '" stop="' + stamp(until) + '"><title>' + title + '</title></programme></tv>'
      );
    }
    if (down === 'list') return r.writeHead(502), r.end();
    if (a === 'get_live_categories') return r.end('[{"category_id":"1","category_name":"C1"},{"category_id":"2","category_name":"C2"}]');
    if (a === 'get_live_streams') {
      const id = u.searchParams.get('category_id'),
        l = [];
      for (let i = 0; i < channels; i++)
        l.push({ stream_id: +id * 1000 + i, name: 'N' + id + '-' + i, category_id: id, epg_channel_id: 'a,b' });
      return r.end(JSON.stringify(l));
    }
    r.end('{"user_info":{"auth":1,"status":"Active"}}');
  });
  const get = async u => (await call(live, '/api/live/' + u)).j,
    post = (u, b) => call(live, '/api/live/' + u, 'POST', b);
  const idle = async () => {
    for (let i = 0; i < 300; i++) {
      await sleep(10);
      const s = await get('status');
      if (s.state === 'idle') return s;
    }
    return null;
  };
  const on = async () => ((await get('epg?id=' + encodeURIComponent('a,b')))['a,b'] || { now: [] }).now[2];
  const say = (p, body) =>
    new Promise((resolve, reject) => {
      const rq = nc.request(
        http,
        'http://127.0.0.1:' + process.env.CALMTV_PAIR_PORT + p,
        { method: 'POST', agent: false, timeout: 5000 },
        r => {
          let s = '';
          r.on('data', c => (s += c));
          r.on('end', () => resolve({ status: r.statusCode, j: JSON.parse(s || '{}') }));
        }
      );
      rq.on('error', reject);
      rq.end(JSON.stringify(body));
    });
  // what the phone does: a login or a link, then categories
  const setUp = async (what, choice) => {
    const code = (await post('pair')).j.code;
    await sleep(60);
    const c = await say('/connect', Object.assign({ code }, what));
    if (c.status !== 200) return c;
    asked.length = 0;
    return say('/bouquet', { code, on: choice || c.j.cats.map(x => x.id) });
  };
  const login = more => Object.assign({ server: sv.url, user: 'u1', pass: 'p1' }, more);
  const saved = f => JSON.parse(fs.readFileSync(inDir(f), 'utf8'));

  // ---- the version, ids with a comma ----
  ok((await get('channels')).v === '', 'no channels have no version');
  await setUp(login());
  let s = await idle();
  ok(s.channels === 2 && s.epg === 1 && (await on()) === 'One', 'set up; the guide of an id with a comma');
  ok((await get('epg?id=' + encodeURIComponent('a,b') + '&id=nobody&full=1'))['a,b'].list.length === 1, 'also its whole list');
  const all = await get('channels');
  ok(
    /^\d+-\d+$/.test(all.v) && JSON.stringify(await get('channels?v=' + all.v)) === JSON.stringify({ same: true, v: all.v }),
    'with their version, unchanged channels are not sent again'
  );
  ok((await get('channels?v=1-1')).channels.length === 2, 'with another version they are');

  // ---- when it is read again ----
  const tick = async () => {
    asked.length = 0;
    live.tick();
    await idle();
    return asked.map(a => a.replace('get_live_', '')).join();
  };
  ok((await tick()) === '', 'nothing is asked while everything is fresh');
  passed += 2.5 * HOUR;
  title = 'Two';
  until = 40;
  ok((await tick()) === 'guide' && (await on()) === 'Two', 'a guide that is over is read again, the channels are not');
  passed += 12 * HOUR;
  ok((await tick()) === 'player_api.php,streams,streams,guide', 'after twelve hours everything is');
  clock = -400 * 24 * HOUR;
  ok(/streams.*guide/.test(await tick()), 'a file from the future was read with a wrong clock: read again');
  clock = 0;
  ok(/streams.*guide/.test(await tick()), 'and again when the clock is right');

  // ---- failures ----
  passed += 13 * HOUR;
  down = 'list';
  ok(/^player_api.php/.test(await tick()), 'a provider that is away');
  s = await get('status');
  ok(s.channels === 2 && s.epg === 1 && /answer/.test(s.error), 'the earlier channels and guide stay');
  const tries = [];
  for (let min = 0; min < 24 * 60; min += 5) {
    passed += 5 * 60000;
    if (await tick()) tries.push(min);
  }
  ok(tries.length >= 5 && tries.length <= 12, 'it is asked again, less and less often: ' + tries.length + ' times in a day');
  ok(tries[1] - tries[0] < tries[tries.length - 1] - tries[tries.length - 2], 'the pauses grow');
  down = 'guide';
  passed += 7 * HOUR;
  await tick();
  passed += 2 * 60000;
  ok((await tick()) === 'guide', 'when only the guide failed, only the guide is asked again, soon');
  down = '';
  passed += 7 * HOUR;
  await tick();
  ok((await get('status')).error === '' && (await tick()) === '', 'all is well again');

  // ---- a guide address of one's own ----
  await setUp({ link: sv.url + '/get.php?username=u1&password=p1', epg: sv.url + '/own.xml' });
  await idle();
  ok(asked.includes('own.xml') && !asked.includes('guide'), 'the guide address that was typed is used');
  await setUp(login({ pass: '' }));
  await idle();
  ok(asked.includes('own.xml'), 'a second visit without it, and without the password, keeps it');
  await setUp(login({ user: 'u2', pass: 'x' }));
  await idle();
  ok(asked.includes('guide') && !asked.includes('own.xml'), 'another login does not');

  // ---- another provider ----
  const key = (await get('channels')).channels[0][6];
  for (const op of ['fav', 'recent', 'failed', 'hide']) await post('state', { op, key, on: true });
  await setUp(login({ user: 'u2', pass: 'y' }), ['1']);
  let st = await get('state');
  ok(st.fav[0] === key && st.hidden[0] === key, 'favourites stay with other categories or a new password');
  await idle();
  await setUp(login({ user: 'u3', pass: 'y' }), ['1']);
  st = await get('state');
  ok(
    !st.fav.length && !st.recent.length && !st.hidden.length && !Object.keys(st.failed).length,
    'with another login they go: the numbers mean other channels there'
  );
  await idle();

  // ---- a slow old source, files of the old source ----
  hang = 'guide';
  asked.length = 0;
  post('refresh');
  for (let i = 0; i < 100 && !asked.includes('guide'); i++) await sleep(10);
  hang = '';
  m3u =
    '#EXTM3U\n#EXTINF:-1 group-title="G1",M1\nhttp://h/1\n#EXTINF:-1 group-title="G2",M2\nhttp://h/2\n#EXTINF:-1 group-title="VOD",F\nhttp://h/movie/u/p/1.mkv\n';
  hang = 'list.m3u';
  await post('settings', { playlistUrl: sv.url + '/list.m3u' });
  await sleep(100);
  ok(asked.includes('left guide'), 'a new source ends the request of the old one');
  ok(
    !fs.existsSync(inDir('playlist.json')) && !fs.existsSync(inDir('guide.dat')) && !fs.existsSync(inDir('account.json')),
    'the old channels, guide and subscription are gone at once'
  );
  hang = '';
  await post('settings', { playlistUrl: sv.url + '/list.m3u' });
  s = await idle();
  ok(s.channels === 2 && s.error === '', 'also when the new one hangs and is entered again');

  // ---- a playlist is downloaded once ----
  await setUp({ link: sv.url + '/list.m3u' }, ['G2']);
  s = await idle();
  const list = (await get('channels')).channels;
  ok(
    !asked.includes('list.m3u') && list.length === 1 && list[0][2] === 'M2' && list[0][0] === 1,
    'what the phone looked at is not downloaded again for the TV'
  );
  ok(!fs.existsSync(inDir('found.m3u')), 'and its copy is removed');
  await post('refresh');
  await idle();
  ok(asked.includes('list.m3u') && (await get('channels')).channels.length === 1, 'the next time it is, and the choice holds');
  const code2 = (await post('pair')).j.code;
  await sleep(60);
  await say('/connect', { code: code2, link: sv.url + '/list.m3u' });
  ok(fs.existsSync(inDir('found.m3u')) && (fs.statSync(inDir('found.m3u')).mode & 0o77) === 0, 'the copy is for its owner only');
  await post('settings', { playlistUrl: sv.url + '/list.m3u' });
  ok(!fs.existsSync(inDir('found.m3u')), 'a source that comes another way does not use it');
  await idle();
  // a phone that was closed while its list was read, and opened again
  const code3 = (await post('pair')).j.code;
  await sleep(60);
  hang = 'list.m3u';
  say('/connect', { code: code3, link: sv.url + '/list.m3u' }).catch(() => {});
  await sleep(100);
  hang = '';
  await say('/connect', { code: code3, link: sv.url + '/list.m3u' });
  asked.length = 0;
  await say('/bouquet', { code: code3, on: ['G2'] });
  s = await idle();
  ok(s.channels === 1 && s.error === '' && !asked.includes('list.m3u'), 'a phone that asks again gets its channels from the second answer');
  await post('reset');
  ok(fs.readdirSync(DIR).length === 0 && (await get('status')).pairing === null, 'a reset leaves no file and closes the page');

  // ---- a restart ----
  await setUp(login(), ['1']);
  await idle();
  // a service of its own on a folder, as after a restart: what it answers to these questions, one after the other
  const fresh = (dir, urls) =>
    new Promise(resolve => {
      const run1 =
        'const l=require(process.argv[1]),go=u=>new Promise(r=>l.handle({url:u,method:/refresh$/.test(u)?"POST":"GET"},' +
        '{writeHead(){},on(){},end:r},u.split("?")[0])),out=[];(async()=>{for(const u of process.argv.slice(2)){out.push(await go(u));' +
        'await new Promise(r=>setTimeout(r,250))}process.stdout.write(JSON.stringify(out));process.exit(0)})()';
      cp.execFile(
        process.execPath,
        ['-e', run1, path.join(root, 'helper', 'live.js')].concat(urls.map(u => '/api/live/' + u)),
        { env: Object.assign({}, process.env, { CALMTV_LIVE_DIR: dir }), maxBuffer: 1 << 26 },
        (e, out) => resolve(e ? [] : JSON.parse(out).map(x => JSON.parse(x)))
      );
    });
  const before = await get('channels');
  const re = await fresh(DIR, ['channels', 'epg?full=1&ids=c1&id=a%2Cb']);
  ok(
    re.length === 2 && JSON.stringify(re[0]) === JSON.stringify(before) && re[1]['a,b'].list.length === 1,
    'after a restart channels and guide are there as before'
  );
  ok(saved('playlist.json').channels.length === 1 && saved('playlist.json').v === 2, 'the file of the channels is whole');
  const b = saved('settings.json');
  ok(b.at > 0 && b.bouquet.on.join() === '1', 'the login and the categories chosen for it are one file');
  // (a service of its own, on a folder where the choice was damaged)
  const other = path.join(tmp, 'cut');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'settings.json'), JSON.stringify(Object.assign(b, { bouquet: { cats: 5 } })));
  asked.length = 0;
  const cut = (await fresh(other, ['refresh', 'status']))[1];
  ok(!asked.includes('get_live_streams') && cut.error === 'no categories chosen', 'without its categories no provider is read whole');

  // ---- a large catalogue holds nothing up ----
  await post('reset');
  let big = '#EXTM3U\n';
  for (let i = 0; i < 30000; i++)
    big +=
      '#EXTINF:-1 tvg-id="c' +
      i +
      '" tvg-logo="http://h/logo/' +
      i +
      '.png" group-title="G' +
      (i % 300) +
      '",Channel ' +
      i +
      ' HD\nhttp://h/live/u/p/' +
      i +
      '.ts\n';
  m3u = big;
  let worst = 0,
    last = process.hrtime(),
    cpu = process.cpuUsage();
  const watch = setInterval(() => {
    const d = process.hrtime(last),
      u = process.cpuUsage(cpu);
    worst = Math.max(worst, Math.min(d[0] * 1e3 + d[1] / 1e6, (u.user + u.system) / 1e3));
    last = process.hrtime();
    cpu = process.cpuUsage();
  }, 2);
  await post('settings', { playlistUrl: sv.url + '/list.m3u' });
  s = await idle();
  await sleep(20);
  const web = http.createServer((q, r) => live.handle(q, r, q.url.split('?')[0], async () => ({})));
  await new Promise(r => web.listen(0, '127.0.0.1', r));
  const got = await req('fetch').read('http://127.0.0.1:' + web.address().port + '/api/live/channels');
  clearInterval(watch);
  web.close();
  ok(s.channels === 30000 && JSON.parse(got.body.toString()).channels.length === 30000, '30,000 channels are read, saved and sent');
  ok(saved('playlist.json').channels.length === 30000, 'the file is whole');
  ok(worst < 120, 'and nothing waited long for it: ' + Math.round(worst) + ' ms at most');
  await post('reset');
  sv.server.close();
});
