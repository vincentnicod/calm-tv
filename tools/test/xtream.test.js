// Live TV with a provider's login (helper/xtream.js, and through helper/live.js as the phone and the TV use it), against a stand-in provider:
// what is wrong is said in words, only the chosen categories are read, and the login is in no reply and no message.
const http = require('http');
const { ok, fake, serve, sleep, req, run } = require('./lib');
const nc = req('netcompat'),
  live = req('live'),
  xtream = req('xtream'),
  page = req('livepage');

const ask = async (u, method, body) => {
  const x = fake(u, method);
  await live.handle(x.req, x.res, u.split('?')[0], async () => body || {});
  return JSON.parse(x.res.out || '{}');
};
const say = (port, p, b) =>
  new Promise((resolve, reject) => {
    const data = JSON.stringify(b);
    const rq = nc.request(
      http,
      'http://127.0.0.1:' + port + p,
      {
        method: 'POST',
        agent: false,
        headers: { 'content-length': Buffer.byteLength(data), 'accept-language': 'fr-FR,fr;q=0.9' },
        timeout: 8000,
      },
      r => {
        let s = '';
        r.on('data', c => (s += c));
        r.on('end', () => resolve({ status: r.statusCode, j: JSON.parse(s || '{}'), text: s }));
      }
    );
    rq.on('error', reject);
    rq.end(data);
  });
const reason = p =>
  p.then(
    () => 'no error',
    e => e.code + ': ' + e.message
  );

run(async () => {
  // ---- the stand-in provider: 40 categories of 500 channels (20,000), and accounts that are wrong in different ways ----
  const asked = [],
    now = Math.floor(Date.now() / 1000);
  const CATS = [];
  for (let i = 1; i <= 40; i++) CATS.push({ category_id: String(i), category_name: 'Country ' + i, parent_id: 0 });
  CATS[0].category_name = 'FR| Généralistes';
  CATS[1].category_name = 'BELGIQUE FR';
  CATS[2].category_name = 'FR | ADULTES';
  const inCat = id => {
    const out = [];
    for (let i = 0; i < 500; i++)
      out.push({ num: i, name: 'Chan ' + id + '-' + i, stream_id: +id * 1000 + i, category_id: id, stream_icon: '', epg_channel_id: null });
    if (id === '1') {
      out[0].name = 'FR| Une SD';
      out[1].name = 'FR| Une FHD';
      out[2].name = 'FR| Une HD';
      out[1].epg_channel_id = 'Une.fr';
      out[3].name = 'FR| Canal';
      out[4].name = 'FR| Canal+';
      out[5].name = '##### FRANCE #####';
      out[6] = null;
      out[7] = { name: 'without an id', category_id: '1' };
    }
    return out;
  };
  let ignoresCategory = false;
  const sv = await serve((q, r) => {
    const u = new nc.URL(q.url, 'http://x'),
      user = u.searchParams.get('username'),
      a = u.searchParams.get('action') || '';
    const json = o => (r.writeHead(200, { 'content-type': 'application/json' }), r.end(JSON.stringify(o)));
    if (u.pathname === '/web/player_api.php') return r.end('<html>welcome</html>');
    if (u.pathname === '/xmltv.php')
      return r.end(
        '<tv><programme channel="Une.fr" start="' +
          new Date((now - 600) * 1000).toISOString().replace(/[-:T]/g, '').slice(0, 14) +
          ' +0000" stop="' +
          new Date((now + 600) * 1000).toISOString().replace(/[-:T]/g, '').slice(0, 14) +
          ' +0000"><title>Le journal</title></programme></tv>'
      );
    if (u.pathname !== '/player_api.php') return r.writeHead(404), r.end();
    if (user === 'forbidden') return r.writeHead(403), r.end();
    if (user === 'dropped') return r.writeHead(200, { 'content-length': 500 }), r.write('{"user'), setTimeout(() => r.destroy(), 30);
    if (user === 'wrong' || u.searchParams.get('password') !== 's3cret/&é') return json({ user_info: { auth: 0 } });
    asked.push(a + (u.searchParams.get('category_id') || ''));
    if (a === 'get_live_categories') return json(CATS);
    if (a === 'get_live_streams') {
      if (ignoresCategory) return json([].concat(inCat('1'), inCat('2'), inCat('4')));
      return json(inCat(u.searchParams.get('category_id')));
    }
    const d = new Date((now + 3600) * 1000).toISOString();
    json({
      user_info: {
        auth: 1,
        status: user === 'banned' ? 'Banned' : 'Active',
        exp_date: String(user === 'old' ? now - 86400 : now + 40 * 86400),
        max_connections: '1',
        active_cons: 0,
      },
      server_info: { timestamp_now: now, time_now: d.slice(0, 10) + ' ' + d.slice(11, 19), timezone: 'Europe/Paris' },
    });
  });
  const acc = (user, more) => Object.assign({ server: sv.url, user, pass: 's3cret/&é' }, more);

  // ---- the address, in every form people paste ----
  ok(xtream.server('tv.example:8080') === 'http://tv.example:8080', 'a server without http:// is completed');
  ok(xtream.server(' https://tv.example/panel/ ') === 'https://tv.example/panel', 'a folder is kept, spaces and the last slash are not');
  ok(xtream.server('') === '' && xtream.server('http://') === '', 'an empty address is no server');
  const cut = xtream.split('http://tv.example:8080/get.php?username=me&password=a%26b&type=m3u_plus&output=ts');
  ok(
    cut.server === 'http://tv.example:8080' && cut.user === 'me' && cut.pass === 'a&b',
    'a whole link is split into server, user and password'
  );
  const one = xtream.split('http://tv.example/live/me/a%26b/12.ts');
  ok(one.server === 'http://tv.example' && one.user === 'me' && one.pass === 'a&b', 'so is the address of one channel');
  ok(xtream.split('http://tv.example/list.m3u') === null, 'a plain playlist is not a login');

  // ---- what is wrong, in words ----
  const info = await xtream.login(acc('me'));
  ok(info.max === 1 && info.until === now + 40 * 86400, 'a good login says how many screens and until when');
  ok(info.offset === 3600, "and the server's time zone (" + info.offset + ' s)');
  ok(/^login: The provider refused/.test(await reason(xtream.login(acc('wrong')))), 'a wrong password');
  ok(/^login:/.test(await reason(xtream.login(acc('forbidden')))), 'a provider that answers 403');
  ok(/^expired:/.test(await reason(xtream.login(acc('old')))), 'a subscription that ended');
  ok(/^blocked:/.test(await reason(xtream.login(acc('banned')))), 'a blocked account');
  ok(/^other:/.test(await reason(xtream.login(acc('me', { server: sv.url + '/web' })))), 'a web page instead of a provider');
  const lost = await reason(xtream.login(acc('dropped')));
  ok(/^address:/.test(lost), 'a connection that drops');
  const none = await reason(xtream.login(acc('me', { server: 'http://127.0.0.1:1' })));
  ok(
    /^address:/.test(none) && !/127|s3cret/.test(none + lost),
    'an address that does not answer; no message holds the address or the login'
  );

  // ---- the phone and the TV, end to end ----
  const pair = await ask('/api/live/pair', 'POST'),
    port = new nc.URL(pair.url).port,
    code = String(pair.code);
  const bad = await say(port, '/connect', { code, server: sv.url, user: 'wrong', pass: 'x' });
  ok(bad.status === 400 && /refused/.test(bad.j.error), 'the phone is told what is wrong');
  asked.length = 0;
  const con = await say(port, '/connect', { code, server: sv.url.replace('http://', ''), user: 'me', pass: 's3cret/&é' });
  ok(con.status === 200 && con.j.cats.length === 40 && con.j.info.max === 1, 'a login brings the categories');
  ok(
    con.j.cats
      .filter(c => c.on)
      .map(c => c.id)
      .join() === '1,2',
    "those of the phone's language and country are switched on, the one for adults is not"
  );
  ok(con.text.indexOf('s3cret') < 0, 'the password is not sent back');
  ok(asked.join() === ',get_live_categories', 'no channel was read yet (' + asked.join() + ')');
  asked.length = 0;
  ok((await say(port, '/bouquet', { code, on: ['1', '2', '999'] })).status === 200, 'the chosen categories are saved');
  let st;
  for (let i = 0; i < 80; i++) {
    await sleep(100);
    st = await ask('/api/live/status');
    if (st.state === 'idle' && st.channels && st.epg) break;
  }
  ok(asked.join() === ',get_live_streams1,get_live_streams2', 'only those two of the 40 categories were read (' + asked.join() + ')');
  ok(st.source === 'provider' && st.until === info.until && st.epg === 1, 'the TV knows the subscription and has the guide');
  ok(JSON.stringify(st).indexOf('s3cret') < 0 && JSON.stringify(st).indexOf('"me"') < 0, 'its status does not hold the login');
  const ch = (await ask('/api/live/channels')).channels,
    une = ch[0];
  ok(ch.length === 995 && st.channels === 995, 'channels without an id and separators are left out, the rest is there (' + ch.length + ')');
  ok(une[9] === 'FHD' && une[12].map(a => a[1]).join() === 'HD,SD', 'one channel in three qualities is one row, the best picture first');
  ok(une[1] === 'Une.fr' && ch[1][2] === 'FR| Canal' && ch[2][2] === 'FR| Canal+', 'Canal and Canal+ stay two channels');
  ok(
    une[5].indexOf(sv.url + '/live/me/s3cret%2F%26%C3%A9/1001.ts') === 0,
    'the address of a channel is built with the login, written safely'
  );
  ok((await ask('/api/live/epg?ids=Une.fr'))['Une.fr'].now[2] === 'Le journal', "with the provider's guide");

  // ---- later: other categories, without typing the login again; favourites stay ----
  await ask('/api/live/state', 'POST', { op: 'fav', key: ch[1][6], on: true });
  const p2 = await ask('/api/live/pair', 'POST'),
    c2 = String(p2.code),
    port2 = new nc.URL(p2.url).port;
  const again = await say(port2, '/start', { code: c2 });
  ok(
    again.j.source.user === 'me' && again.j.bouquet.cats.filter(c => c.on).length === 2 && again.text.indexOf('s3cret') < 0,
    'a second visit shows the choice as it is, without the password'
  );
  const empty = await say(port2, '/connect', { code: c2, server: sv.url, user: 'me', pass: '' });
  ok(empty.status === 200 && empty.j.cats.filter(c => c.on).length === 2, 'an empty password on the same login means the saved one');
  ignoresCategory = true;
  asked.length = 0;
  await say(port2, '/bouquet', { code: c2, on: ['1', '4'] });
  for (let i = 0; i < 80; i++) {
    await sleep(100);
    st = await ask('/api/live/status');
    if (st.state === 'idle' && st.channels) break;
  }
  const ch2 = (await ask('/api/live/channels')).channels;
  ok(
    asked.filter(a => /streams/.test(a)).length === 1 && ch2.some(c => c[2] === 'Chan 4-9') && !ch2.some(c => /^Chan 2-/.test(c[2])),
    'a server that sends every category at once is asked once, and only the chosen ones are kept'
  );
  ok((await ask('/api/live/state')).fav[0] === ch2[1][6], 'the favourite is the same channel as before');
  const c3 = String((await ask('/api/live/pair', 'POST')).code);
  await sleep(2100); // the page before it closes itself two seconds after its choice was saved: not this one
  ok((await say(port2, '/start', { code: c3 })).status === 200, 'a page opened right after another one stays open');
  for (let i = 0; i < 5; i++) await say(port2, '/start', { code: '111111' });
  ok((await ask('/api/live/status')).pairing === null, 'five wrong codes close it');

  // ---- the page itself ----
  const h = page.html('fr-FR,fr;q=0.9,en;q=0.8');
  ok(
    /lang=fr/.test(h) && /Votre fournisseur/.test(h) && !/(?:src|href)=/.test(h),
    "the page speaks the phone's language and loads nothing from elsewhere"
  );
  ok(/Your provider/.test(page.html('pt-BR')) && /Your provider/.test(page.html(undefined)), 'English for a language it does not have');
  ok(
    Object.keys(page.T).every(k => page.T[k].length === 5 && page.T[k].slice(1).every(Boolean)) &&
      Object.keys(xtream.SAY).every(k => page.T[xtream.SAY[k]]),
    'every sentence is there in five languages'
  );
  ok(
    page
      .suggest(
        [
          { id: 'a', name: 'News' },
          { id: 'b', name: 'XXX' },
        ],
        'en'
      )
      .join() === 'a',
    'a short list starts switched on, except for adults'
  );
  await ask('/api/live/reset', 'POST');
  st = await ask('/api/live/status');
  ok(!st.configured && !st.until && !st.channels, 'a reset forgets the login, the subscription and the channels');
  sv.server.close();
});
