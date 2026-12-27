// Live TV (live.js): pairing from a phone, reading and parsing a playlist, what the viewer did, why a stream does not play, and a
// playlist read on a connection that drops.
const fs = require('fs'),
  path = require('path'),
  http = require('http');
const lib = require('./lib');
const { root, ok, fake, serve, sleep, pageEnds, req, run } = lib;
const nc = req('netcompat');
const live = req('live'),
  web = req('web');

// POST a form to a local address
const post = (url, body) =>
  new Promise((resolve, reject) => {
    let b = '';
    const rq = nc.request(
      http,
      url,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) },
        timeout: 4000,
      },
      r => {
        r.on('data', c => (b += c));
        r.on('end', () => resolve({ status: r.statusCode, body: b }));
      }
    );
    rq.on('error', reject);
    rq.end(body);
  });
const ask = async (u, method, body) => {
  const x = fake(u, method);
  await live.handle(x.req, x.res, u.split('?')[0], async () => body || {});
  return { code: x.res.code, j: x.res.out ? JSON.parse(x.res.out) : null };
};

run(async () => {
  // pairing end to end: code, form post, playlist fetch
  const pl = await serve((q, r) => r.end('#EXTM3U\n#EXTINF:-1 group-title="G",Chan A\nhttp://127.0.0.1:1/live/u/p/1.m3u8\n'));
  const pairInfo = (await ask('/api/live/pair', 'POST')).j;
  ok(/^\d{6}$/.test(String(pairInfo.code)) && /^http:\/\//.test(pairInfo.url), 'live pairing gives a 6 digit code and an address');
  const pairPort = new nc.URL(pairInfo.url).port;
  const form = code => 'code=' + code + '&epg=&playlist=' + encodeURIComponent(pl.url + '/pl.m3u');
  ok((await post('http://127.0.0.1:' + pairPort + '/set', form('000000'))).status === 403, 'a wrong code is refused');
  {
    const write = fs.writeFileSync;
    fs.writeFileSync = () => {
      throw Object.assign(new Error('full'), { code: 'ENOSPC' });
    };
    const r = await post('http://127.0.0.1:' + pairPort + '/set', form(pairInfo.code)),
      s = (await ask('/api/live/status')).j;
    fs.writeFileSync = write;
    ok(
      r.status === 500 && /could not save/.test(r.body) && !s.configured && s.pairing,
      'with a full disk the page says that nothing was saved, and can try again (' + r.status + ')'
    );
  }
  ok(
    (await post('http://127.0.0.1:' + pairPort + '/set', form(pairInfo.code))).status === 200,
    'the right code saves the playlist address'
  );
  let n = 0;
  for (let i = 0; i < 40 && !n; i++) {
    await sleep(150);
    n = ((await ask('/api/live/channels')).j.channels || []).length;
  }
  ok(n === 1, 'the playlist is fetched and parsed');
  pl.server.close();

  // playlist details: quality, country, language, flags, categories, merged streams
  const p = live.parseM3U(
    [
      '#EXTM3U',
      '#EXTINF:-1 tvg-id="CNN.us@SD" tvg-country="US" tvg-language="English" group-title="News;World",CNN (480p)',
      'http://h/a1.m3u8',
      '#EXTINF:-1 tvg-id="CNN.us@HD" group-title="News;World",CNN HD',
      'http://h/a2.m3u8',
      '#EXTINF:-1 tvg-id="Foo.nl" group-title="Kids",Foo [Geo-blocked]',
      'http://h/b.m3u8',
      '#EXTGRP:Sport',
      '#EXTINF:-1,Bar 4K [Not 24/7]',
      '#EXTVLCOPT:http-user-agent=X',
      'http://h/c.m3u8|User-Agent=Y',
      '#EXTINF:-1,#### SEPARATOR ####',
      'http://h/x',
      '#EXTINF:-1 tvg-id="" group-title="",Same',
      'http://h/d.m3u8',
      '#EXTINF:-1 tvg-id="" group-title="",Same',
      'http://h/e.m3u8',
    ].join('\n')
  );
  const cnn = p.channels[0],
    foo = p.channels[1],
    bar = p.channels[2];
  ok(
    p.v === 2 && p.channels.length === 5 && p.channels.map(c => c.num).join() === '1,2,3,4,5',
    'playlist: five channels, separators skipped, numbers in order'
  );
  ok(
    cnn.alt.length === 1 && cnn.alt[0].url === 'http://h/a2.m3u8' && cnn.alt[0].q === 'HD' && cnn.q === 'SD',
    'playlist: the same channel id with @SD/@HD is one channel with another stream'
  );
  ok(
    cnn.cc === 'US' && cnn.lang === 'English' && cnn.cats.join() === 'News,World' && p.groups.join() === 'News,World,Kids,Sport',
    'playlist: country, language and several categories'
  );
  ok(
    foo.fl === 1 && foo.cc === 'NL' && bar.fl === 6 && bar.q === '4K' && bar.group === 'Sport',
    'playlist: geo-blocked, part-time and header markers, quality, #EXTGRP'
  );
  ok(new Set(p.channels.map(c => c.key)).size === 5 && /^[0-9a-f]{10}$/.test(cnn.key), 'playlist: every channel has its own key');

  // what the viewer did is kept in the service
  const st = async b => (await ask('/api/live/state', 'POST', b)).code;
  const k1 = 'abcdef0123',
    k2 = 'abcdef0124';
  for (const b of [
    { op: 'fav', key: k1, on: true },
    { op: 'fav', key: k2, on: true },
    { op: 'fav', key: k1, on: false },
    { op: 'recent', key: k1 },
    { op: 'recent', key: k2 },
    { op: 'recent', key: k1 },
    { op: 'failed', key: k2, on: true },
  ])
    await st(b);
  let sv = (await ask('/api/live/state')).j;
  ok(
    sv.fav.join() === k2 && sv.recent.join() === k1 + ',' + k2 && !!sv.failed[k2],
    'state: favourites, recents (newest first) and failed channels'
  );
  ok(
    (await st({ op: 'fav', key: '../x', on: true })) === 400 && (await st({ op: 'nope', key: k1 })) === 400,
    'state: bad keys and operations are refused'
  );
  // the favourites for a widget: only channels of the playlist, here without a guide
  const mine = (await ask('/api/live/channels')).j.channels[0];
  await st({ op: 'fav', key: mine[6], on: true });
  const fav = live.create({}).favourites(8);
  ok(JSON.stringify(fav) === JSON.stringify([{ name: mine[2], list: [] }]), 'the favourites that are in the playlist');
  await st({ op: 'fav', key: mine[6], on: false });
  for (let i = 0; i < 40; i++) await st({ op: 'recent', key: ('0000000000' + i.toString(16)).slice(-10) });
  sv = (await ask('/api/live/state')).j;
  ok(sv.recent.length === 30, 'state: recents are capped');
  await sleep(1300);
  ok(
    JSON.parse(fs.readFileSync(path.join(process.env.CALMTV_LIVE_DIR, 'state.json'), 'utf8')).fav.join() === k2,
    'state: written to the live folder'
  );

  // why a stream does not play
  const big = Buffer.alloc(9000, 1);
  const ps = await serve((q, r) => {
    const t = (c, type, body) => {
      r.writeHead(c, type ? { 'content-type': type } : {});
      r.end(body || '');
    };
    if (q.url === '/hls.m3u8') return t(200, 'application/vnd.apple.mpegurl', '#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:10,\nseg.ts\n');
    if (q.url === '/drm.m3u8')
      return t(
        200,
        'application/x-mpegurl',
        '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:10,\nseg.ts\n'
      );
    if (q.url === '/page') return t(200, 'text/html', '<!doctype html><title>login</title>');
    if (q.url === '/go') {
      r.writeHead(302, { location: '/ok.ts' });
      return r.end();
    }
    const away = { '/tls': 'https://127.0.0.1:1/x', '/astray': 'http://[bad', '/other': 'rtmp://127.0.0.1/x' }[q.url];
    if (away) {
      r.writeHead(302, { location: away });
      return r.end();
    }
    if (q.url === '/forbidden') return t(403);
    if (q.url === '/missing') return t(404);
    if (q.url === '/boom') return t(502);
    t(200, 'video/mp2t', big);
  });
  const why = async u => (await live.probe(u)).reason;
  const got = [];
  for (const u of ['/ok.ts', '/hls.m3u8', '/drm.m3u8', '/page', '/go', '/forbidden', '/missing', '/boom']) got.push(await why(ps.url + u));
  got.push(await why('http://127.0.0.1:1/x'));
  ok(
    got.join() === 'ok,ok,drm,notvideo,ok,refused,gone,server,unreachable',
    'probe: ok, ok, drm, not a video, redirect followed, refused, gone, server error, unreachable (' + got.join() + ')'
  );
  const lost = [];
  for (const u of ['/tls', '/astray', '/other']) lost.push(await why(ps.url + u));
  lost.push(await why('rtmp://127.0.0.1/x'));
  ok(
    lost.join() === 'unreachable,unreachable,unreachable,unreachable',
    'probe: sent on to https, to no address or to another kind of address is an answer, not the end of the service (' + lost.join() + ')'
  );
  // an answer that is of no use is closed, also when it never ends
  {
    let open = 0;
    const talk = await serve((q, r) => {
      open++;
      const t = setInterval(() => r.write(Buffer.alloc(1000, 65)), 5);
      r.on('error', () => {});
      r.on('close', () => (clearInterval(t), open--));
      if (q.url === '/on') r.writeHead(302, { location: ps.url + '/ok.ts' });
      else r.writeHead(q.url === '/no' ? 403 : 502);
    });
    const said = [await why(talk.url + '/on'), await why(talk.url + '/no'), await why(talk.url + '/bad')];
    for (let i = 0; i < 20 && open; i++) await sleep(10);
    ok(said.join() === 'ok,refused,server' && !open, 'probe: an answer without an end is closed (' + said.join() + ', ' + open + ' open)');
    talk.server.close();
  }
  // the playlist's own server does the same
  await ask('/api/live/settings', 'POST', { playlistUrl: ps.url + '/astray' });
  let away = '';
  for (let i = 0; i < 40 && !away; i++) {
    await sleep(50);
    away = (await ask('/api/live/status')).j.error;
  }
  ok(/address/.test(away), 'a playlist address whose server sends it on to no address says so (' + away + ')');
  ok((await ask('/api/live/probe?key=zzzzzzzzzz&i=0')).code === 404, 'probe: only streams of the playlist are asked about');
  ps.server.close();
  await ask('/api/live/reset', 'POST');

  // the guide (issue 13): XMLTV with start/stop before channel, a .gz file, guide channels found by name, and the Xtream fallback
  {
    const stamp = sec => {
      const d = new Date(sec * 1000),
        z = n => String(n).padStart(2, '0');
      return (
        d.getUTCFullYear() +
        z(d.getUTCMonth() + 1) +
        z(d.getUTCDate()) +
        z(d.getUTCHours()) +
        z(d.getUTCMinutes()) +
        z(d.getUTCSeconds()) +
        ' +0000'
      );
    };
    const nowS = Math.floor(Date.now() / 1000);
    const prog = (id, a, b, title) =>
      '  <programme start="' +
      stamp(nowS + a) +
      '" stop="' +
      stamp(nowS + b) +
      '" channel="' +
      id +
      '">\n    <title lang="pl">' +
      title +
      '</title>\n    <desc lang="pl">About ' +
      title +
      '</desc>\n  </programme>\n';
    const xml =
      '<?xml version="1.0" encoding="utf-8"?>\n<tv generator-info-name="made up">\n  <channel id="TVP 1">\n    <display-name lang="pl">TVP 1</display-name>\n    <display-name lang="pl">PL: TVP 1 HD</display-name>\n    <icon src="http://x/logo.png" />\n  </channel>\n  <channel id="Polsat.pl"><display-name>Polsat</display-name></channel>\n  <channel id="tvn.pl">\n    <display-name>TVN HD</display-name>\n  </channel>\n  <channel id="Other">\n    <display-name>Nobody watches this</display-name>\n  </channel>\n' +
      prog('TVP 1', -600, 1800, 'Wiadomosci') +
      prog('TVP 1', 1800, 3600, 'Pogoda') +
      prog('Polsat.pl', -300, 900, 'Fakty') +
      '  <programme channel="tvn.pl" start="' +
      stamp(nowS - 100) +
      '" stop="' +
      stamp(nowS + 900) +
      '"><title>Uwaga</title></programme>\n' +
      prog('Other', -100, 900, 'Unwanted') +
      '</tv>\n';
    const m3u =
      '#EXTM3U\n#EXTINF:-1 tvg-id="TVP1.pl" group-title="PL",PL: TVP 1 FHD\nhttp://127.0.0.1:1/a\n#EXTINF:-1 tvg-id="Polsat.pl" group-title="PL",Polsat\nhttp://127.0.0.1:1/b\n#EXTINF:-1 group-title="PL",TVN\nhttp://127.0.0.1:1/c\n#EXTINF:-1 group-title="PL",No guide for this\nhttp://127.0.0.1:1/d\n';
    const gzs = http.createServer((q, r) => {
      if (q.url === '/pl.m3u') return r.end(m3u);
      if (q.url === '/guide.xml') {
        r.writeHead(200, { 'content-type': 'text/xml' });
        return r.end(xml);
      }
      if (q.url === '/guide.xml.gz') {
        r.writeHead(200, { 'content-type': 'application/gzip' });
        return r.end(require('zlib').gzipSync(Buffer.from(xml)));
      }
      if (q.url.indexOf('/xmltv.php') === 0) {
        r.writeHead(200, { 'content-type': 'text/xml', 'x-query': q.url });
        return r.end(xml);
      }
      if (q.url.indexOf('/get.php') === 0) return r.end(m3u);
      r.writeHead(404);
      r.end();
    });
    await new Promise(r => gzs.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + gzs.address().port,
      lv = live;
    const lcall = async (u, method, b) => {
      const x = fake(u, method);
      await lv.handle(x.req, x.res, u.split('?')[0], async () => b || {});
      return JSON.parse(x.res.out || '{}');
    };
    const settle = async () => {
      let st;
      for (let i = 0; i < 60; i++) {
        await new Promise(r => setTimeout(r, 100));
        st = await lcall('/api/live/status');
        if (st.state === 'idle' && st.channels && (st.epg || st.error)) break;
      }
      return st;
    };
    const guideFor = async () => {
      const ch = (await lcall('/api/live/channels')).channels,
        ids = ch.map(c => c[1]);
      return { ids, epg: await lcall('/api/live/epg?ids=' + encodeURIComponent(ids.join(','))) };
    };
    for (const [label, guideUrl] of [
      ['standard attribute order', base + '/guide.xml'],
      ['a .gz file without Content-Encoding', base + '/guide.xml.gz'],
    ]) {
      await lcall('/api/live/reset', 'POST');
      await lcall('/api/live/settings', 'POST', { playlistUrl: base + '/pl.m3u', epgUrl: guideUrl });
      const st = await settle(),
        g = await guideFor();
      ok(st.epg === 4, 'guide, ' + label + ': four programmes kept (' + st.epg + ', error "' + st.error + '")');
      ok(
        g.epg['TVP 1'] && g.epg['TVP 1'].now && g.epg['TVP 1'].now[2] === 'Wiadomosci' && g.epg['TVP 1'].next[2] === 'Pogoda',
        'guide, ' + label + ': a channel whose tvg-id differs is found by its name, now and next'
      );
      ok(g.epg['Polsat.pl'] && g.epg['Polsat.pl'].now[2] === 'Fakty', 'guide, ' + label + ': a channel found by its tvg-id');
      ok(
        g.epg['tvn.pl'] && g.epg['tvn.pl'].now[2] === 'Uwaga',
        'guide, ' + label + ': a channel without tvg-id is found by name; a programme on one line works'
      );
      ok(!g.epg.Other && !g.epg['Nobody watches this'], 'guide, ' + label + ': channels nobody lists are left out');
    }
    ok(
      lv.nameKey('PL: TVP 1 HD') === lv.nameKey('TVP1') &&
        lv.nameKey('NL|RTL 4 FHD') === lv.nameKey('RTL 4') &&
        lv.nameKey('Café Ünï') === 'cafeuni' &&
        lv.nameKey('ARD') !== lv.nameKey('ZDF'),
      'channel names are compared without country code, quality words, accents and punctuation'
    );
    ok(
      lv.derivedEpgUrl('http://h.example:8080/get.php?username=u&password=p%26q&type=m3u_plus&output=ts') ===
        'http://h.example:8080/xmltv.php?username=u&password=p%26q' &&
        lv.derivedEpgUrl('http://h.example/list.m3u') === '' &&
        lv.derivedEpgUrl('not a url') === '',
      "an Xtream playlist address gives the provider's guide address"
    );
    await lcall('/api/live/reset', 'POST');
    await lcall('/api/live/settings', 'POST', { playlistUrl: base + '/get.php?username=u&password=p&type=m3u_plus' });
    const st2 = await settle();
    ok(
      st2.epg === 4,
      "an empty guide address on an Xtream playlist uses the provider's xmltv.php (" + st2.epg + ', error "' + st2.error + '")'
    );
    await lcall('/api/live/reset', 'POST');
    gzs.close();
  }
  // a guide in one line, in pieces that end anywhere, also inside a tag or a letter; and the service answers others while it reads
  {
    const at = min => new Date(Date.now() + min * 60000).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
    const titles = ['Téléjournal été', 'Новости дня', '東京の夜', 'Straße &amp; Co'],
      start = '<?xml version="1.0"?><tv><channel id="a"><display-name>één</display-name></channel>',
      many = [];
    for (let i = 0; i < 400; i++)
      many.push(
        `<programme channel="a" start="${at(i)}" stop="${at(i + 1)}"><title>${titles[i % 4]} ${i}</title><desc>Über ${i}</desc></programme>`
      );
    const small = Buffer.from(
        '<?xml version="1.0"?><tv><channel id="a"><display-name>één</display-name></channel>' + many.join('') + '</tv>'
      ),
      stuck = `<programme channel="a" start="${at(0)}" stop="${at(9)}"><title>` + 'x'.repeat(3 << 20) + '</title>',
      packed = require('zlib').gzipSync(small),
      large = Buffer.from(start + many.join('').repeat(300) + stuck + '</programme>' + many.join('') + '</tv>');
    const s = await serve((q, r) => {
      if (q.url === '/l.m3u') return r.end('#EXTM3U\n#EXTINF:-1,één\nhttp://127.0.0.1:1/a\n');
      if (q.url === '/large.xml') return r.end(large);
      if (q.url === '/once.gz') return r.end(packed);
      if (q.url === '/bytes.gz') {
        for (let i = 0; i < packed.length; i++) r.write(packed.slice(i, i + 1));
        return r.end();
      }
      let i = 0;
      (function more() {
        if (i >= small.length) return r.end();
        r.write(small.slice(i, (i += 97)));
        setImmediate(more);
      })();
    });
    const load = async guide => {
      await ask('/api/live/settings', 'POST', { playlistUrl: s.url + '/l.m3u', epgUrl: s.url + guide });
      let last = Date.now(),
        worst = 0,
        on = true;
      (function tick() {
        worst = Math.max(worst, Date.now() - last);
        last = Date.now();
        if (on) setImmediate(tick);
      })();
      let st;
      do {
        await sleep(20);
        st = (await ask('/api/live/status')).j;
      } while (st.state !== 'idle');
      on = false;
      return Object.assign(st, {
        worst,
        guide: st.epg ? JSON.parse(fs.readFileSync(path.join(process.env.CALMTV_LIVE_DIR, 'epg.json'), 'utf8')) : {},
      });
    };
    let st = await load('/small.xml');
    ok(st.epg === 400 && !st.error, 'a guide in one line: all its programmes (' + st.epg + ' ' + st.error + ')');
    const wrong = (st.guide.byId.a || []).filter(
      (p, i) => p[2] !== titles[i % 4].replace('&amp;', '&') + ' ' + i || p[3] !== 'Über ' + i || p[1] - p[0] !== 60
    );
    ok(!wrong.length, 'with every letter whole, whatever piece it came in (' + JSON.stringify(wrong.slice(0, 2)) + ')');
    // packed, and nobody says so: in one piece and byte by byte
    const once = await load('/once.gz'),
      bytes = await load('/bytes.gz');
    ok(
      once.epg === 400 && bytes.epg === 400 && JSON.stringify(bytes.guide.byId) === JSON.stringify(once.guide.byId),
      'a packed guide byte by byte has the same programmes and titles (' + bytes.epg + ' of ' + once.epg + ' ' + bytes.error + ')'
    );
    st = await load('/large.xml');
    ok(
      st.epg === 301 * 400 && st.worst < 1500,
      'a large one: what is no programme is left out (' + st.epg + '), and others get answers meanwhile (' + st.worst + ' ms)'
    );
    await ask('/api/live/reset', 'POST');
    s.server.close();
  }
  // the launcher plays an Xtream .ts link as a plain src first; the typed HLS tries are fallbacks (issues 9 and 13)
  {
    const src = fs.readFileSync(path.join(root, 'app', 'src', 'js', 'live.js'), 'utf8');
    const at = src.indexOf('function variantsFor(url) {');
    let i = src.indexOf('{', at),
      depth = 0,
      end = -1;
    for (; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) {
        end = i + 1;
        break;
      }
    }
    const vfn = new Function('return ' + src.slice(at, end))();
    const tsv = vfn('http://h/live/u/p/12.ts');
    ok(
      tsv.length === 3 &&
        tsv[0].src === 'http://h/live/u/p/12.ts' &&
        tsv[0].type === '' &&
        /12\.m3u8$/.test(tsv[1].src) &&
        tsv[2].type === 'application/x-mpegURL',
      "launcher: an Xtream .ts link starts as a plain src, then the provider's HLS, then the typed .ts"
    );
    ok(
      vfn('http://h/a.m3u8').length === 1 &&
        vfn('http://h/stream').length === 2 &&
        vfn('http://h/stream')[0].type === 'application/x-mpegURL',
      'launcher: other addresses keep their order'
    );
    ok(
      /addEventListener\(\s*'error',\s*function \(e\) \{\s*if \(e\.target === v \|\| e\.target\.parentNode === v\) onError\(\);\s*\},\s*true\s*\)/.test(
        src
      ),
      'launcher: a failing <source> is noticed at once (capture phase)'
    );
  }

  // a connection that drops after the headers ends the playlist read with an error, never a hang (issue 5)
  const drop = await serve((q, r) => {
    r.writeHead(200, { 'content-length': '100000' });
    r.write('#EXTM3U\n');
    setTimeout(() => r.socket.destroy(), 150);
  });
  await ask('/api/live/settings', 'POST', { playlistUrl: drop.url + '/pl.m3u' });
  let lerr = '';
  for (let i = 0; i < 40 && !lerr; i++) {
    await sleep(150);
    const js = (await ask('/api/live/status')).j;
    if (js.state === 'idle' && js.error) lerr = js.error;
  }
  ok(
    /lost|closed|reset|socket/i.test(lerr),
    'a playlist read on a connection that drops mid-answer ends with an error' + (lerr ? ' (' + lerr + ')' : ' (it hung)')
  );
  await ask('/api/live/reset', 'POST');
  drop.server.close();
  const part = live.create();
  await pageEnds('Live TV', {
    open: async () => (await ask('/api/live/pair', 'POST')).j,
    path: '/set',
    good: 'playlist=' + encodeURIComponent('http://127.0.0.1:1/x.m3u'),
    taken: () => part.favourites(1) !== null,
    closed: () => !part.secret(),
  });
  await ask('/api/live/reset', 'POST');
  // another address, or a reset, while a download is on its way: nothing of the old one comes back
  {
    const list = (name, guide) =>
      '#EXTM3U' + (guide || '') + '\n#EXTINF:-1 tvg-id="a",' + name + '\nhttp://user:made-up@127.0.0.1:1/' + name + '\n';
    let later = [];
    const s = await serve((q, r) => {
      if (q.url === '/new.m3u') return r.end(list('New'));
      if (q.url === '/guided.m3u') return r.end(list('Guided', ' x-tvg-url="' + s.url + '/slow.xml"'));
      if (q.url === '/slow.xml') {
        r.write('<tv>');
        return later.push(() => r.end('</tv>'));
      }
      if (q.url === '/old.m3u') {
        r.write(list('Old'));
        return later.push(() => r.end());
      }
      later.push(() => r.end()); // /silent.m3u says nothing yet
    });
    const files = () => fs.readdirSync(process.env.CALMTV_LIVE_DIR).filter(f => /playlist|epg|settings/.test(f)),
      names = async () => (await ask('/api/live/channels')).j.channels.map(c => c[2]).join(),
      use = u => ask('/api/live/settings', 'POST', { playlistUrl: s.url + u }),
      until = async f => {
        for (let i = 0; i < 40 && !(await f()); i++) await sleep(25);
      };
    const finish = async () => {
      later.splice(0).forEach(f => f());
      await sleep(150);
    };
    for (const old of ['/old.m3u', '/silent.m3u', '/guided.m3u']) {
      await use(old);
      await until(() => later.length);
      await use('/new.m3u');
      await until(async () => (await names()) === 'New');
      ok((await names()) === 'New', 'a new address during a download (' + old + ') is loaded at once');
      await finish();
      const kept = JSON.parse(fs.readFileSync(path.join(process.env.CALMTV_LIVE_DIR, 'playlist.json'), 'utf8'));
      ok(
        (await names()) === 'New' && kept.channels[0].name === 'New' && (await ask('/api/live/status')).j.state === 'idle',
        'and the end of the old one changes nothing'
      );
      await use(old);
      await until(() => later.length);
      await ask('/api/live/reset', 'POST');
      await finish();
      const st = (await ask('/api/live/status')).j;
      ok(!files().length && (await names()) === '' && !st.configured && st.state === 'idle' && !st.error, 'a reset then stays a reset');
    }
    // the new address does not work: the channels of the one before are not kept for the next start either
    await use('/new.m3u');
    await until(() => files().length === 2);
    await ask('/api/live/settings', 'POST', { playlistUrl: 'http://127.0.0.1:1/none' });
    await until(async () => (await ask('/api/live/status')).j.error);
    ok(files().join() === 'settings.json', 'what is kept of an address goes with it');
    await ask('/api/live/reset', 'POST');
    s.server.close();
  }
  // what never ends, or is something else, is given up early and says why
  {
    const sent = {};
    const s = await serve((q, r) => {
      const u = q.url.split('?')[0],
        send = piece => {
          const t = setInterval(() => ((sent[u] = (sent[u] || 0) + piece.length), r.write(piece)), 2);
          r.on('error', () => {});
          r.on('close', () => clearInterval(t));
        };
      if (u === '/film.ts') return send(Buffer.alloc(20000, 71)); // letters without an end
      if (u === '/film2.ts') return send(Buffer.alloc(188 * 20, 0));
      if (u === '/much.m3u') return send('#EXTM3U\n' + '#EXTINF:-1,One\nhttp://127.0.0.1:1/one\n'.repeat(400));
      if (u === '/drip.m3u') return send('#EXTM3U\n');
      if (u === '/good.m3u') return r.end('#EXTM3U\n#EXTINF:-1 tvg-id="a",One\nhttp://127.0.0.1:1/one\n');
      const day = new Date(Date.now() + 3600000).toISOString().replace(/[-:T]/g, '').slice(0, 14);
      if (u === '/much.xml')
        return send(('<tv><programme channel="a" start="' + day + '" stop="' + day + '"><title>x</title></programme>\n').repeat(100));
      if (u === '/long.xml') return send('<tv>' + ' '.repeat(50000));
      r.end('<!doctype html><title>Sign in</title>');
    });
    const kept = Object.assign({}, live.LIMITS);
    const said = async (list, guide) => {
      await ask('/api/live/settings', 'POST', { playlistUrl: s.url + list, epgUrl: guide ? s.url + guide : '' });
      let r;
      for (let i = 0; i < 80; i++) {
        await sleep(50);
        r = (await ask('/api/live/status')).j;
        if (r.state === 'idle' && r.error) break;
      }
      return r.error;
    };
    ok(
      (await said('/film.ts')) === 'this is not a playlist (M3U)' && sent['/film.ts'] < 1 << 20,
      'a video stream is not read as a playlist'
    );
    ok((await said('/film2.ts')) === 'this is not a playlist (M3U)' && sent['/film2.ts'] < 1 << 18, 'nor one with other bytes');
    ok((await said('/page')) === 'no channels found in that playlist', 'a page has no channels');
    live.LIMITS.playlist = live.LIMITS.guide = 1 << 20;
    live.LIMITS.playlistMs = live.LIMITS.guideMs = 700;
    ok((await said('/much.m3u')) === 'too large for the TV', 'a playlist without an end stops at its size');
    ok((await said('/drip.m3u')) === 'took too long to load', 'or at its time');
    ok((await said('/good.m3u', '/page')) === 'guide: this is not a guide (XMLTV)', 'a page is no guide');
    ok((await said('/good.m3u', '/film.ts')) === 'guide: this is not a guide (XMLTV)', 'nor is a video stream');
    ok((await said('/good.m3u', '/long.xml')) === 'guide: too large for the TV', 'a guide without an end stops at its size');
    live.LIMITS.guide = kept.guide;
    live.LIMITS.programmes = 1000;
    ok(
      (await said('/good.m3u', '/much.xml')) === 'guide: too large for the TV, a part of it is missing' &&
        (await ask('/api/live/status')).j.epg === 1000,
      'or at its programmes, which are kept'
    );
    ok((await ask('/api/live/channels')).j.channels.length === 1, 'the channels are there without it');
    ok(
      Object.keys(sent).every(u => sent[u] < 40 << 20),
      'none of them was read to the end'
    );
    Object.assign(live.LIMITS, kept);
    await ask('/api/live/reset', 'POST');
    s.server.close();
  }
  // the guide saved before a long time off has only programmes that are over: it is read again at the start (the upstream project 1622a1e)
  {
    const lm = require(path.join(root, 'helper', 'live')),
      g = { byId: { a: [[1000, 2000, 'News']], b: [[1000, 2500, 'Film']] }, map: {} };
    ok(
      !lm.epgOver(g, 1500 * 1000) && !lm.epgOver(g, 2200 * 1000) && lm.epgOver(g, 3000 * 1000),
      'Live TV: a guide is over only when its last programme has ended'
    );
    ok(
      !lm.epgOver({ byId: {} }, 3000 * 1000) && !lm.epgOver(null, 3000 * 1000),
      'Live TV: an empty guide (ids that match no channel) is not downloaded again at every start'
    );
  }
  // a reset and another address, while the disk refuses one change after the other or the power goes at any of them, each with a start after it
  {
    const dir = process.env.CALMTV_LIVE_DIR,
      file = path.join(root, 'helper', 'live.js'),
      at = name => path.join(dir, name),
      clear = () => fs.readdirSync(dir).forEach(f => fs.unlinkSync(at(f))),
      names = () => fs.readdirSync(dir).sort().join(),
      day = ms => new Date(Date.now() + ms).toISOString().replace(/[-:T]/g, '').slice(0, 14);
    // the service starts again: a new copy of the module, which knows only what is on the disk
    const start = () => {
      delete require.cache[file];
      const own = require(file).create({});
      const call = async (u, body) => {
        const x = fake(u, body ? 'POST' : 'GET');
        // an error becomes a 500, as in server.js
        await own.handle(x.req, x.res, u.split('?')[0], async () => body || {}).catch(e => web.json(x.res, { error: String(e) }, 500));
        return { code: x.res.code, j: x.res.out ? JSON.parse(x.res.out) : null };
      };
      // the dashboard, as the native Home asks for it
      const ctx = { now: Date.now, feature: n => (n === 'live' ? own : null), config: { options: () => ({ liveTv: true }) } };
      const board = req('widgets').create(ctx, { channel: req('widgetsources').create(ctx).channel });
      return {
        own,
        call,
        dashboard: async () => (await lib.call(board, '/api/native/widgets?kinds=channel')).j.widgets.channel,
        reset: () => call('/api/live/reset', {}),
        use: (playlistUrl, epgUrl) => call('/api/live/settings', { playlistUrl, epgUrl }),
        // what a viewer finds: [is there an address, channels, stream of the first one, programmes, favourites]
        async view() {
          const s = (await call('/api/live/status')).j,
            c = (await call('/api/live/channels')).j.channels;
          const guide = (await call('/api/live/epg?ids=a')).j;
          return {
            on: s.configured,
            channels: c.map(x => x[2]).join(),
            guide: s.epg || Object.keys(guide).length,
            fav: (await call('/api/live/state')).j.fav.length,
            error: s.error,
          };
        },
        async settled() {
          for (let i = 0; i < 100; i++) {
            await sleep(20);
            const s = (await call('/api/live/status')).j;
            if (s.state === 'idle' && (s.channels || s.error)) return s;
          }
        },
      };
    };
    const s = await serve((q, r) =>
      r.end(
        /xml/.test(q.url)
          ? '<tv><programme channel="a" start="' + day(-60000) + '" stop="' + day(3600000) + '"><title>Old</title></programme></tv>'
          : '#EXTM3U\n#EXTINF:-1 tvg-id="a",Old\nhttp://made-up:key@127.0.0.1:1/old\n'
      )
    );
    const old = [s.url + '/old.m3u?key=made-up', s.url + '/old.xml'],
      other = 'http://127.0.0.1:1/other.m3u?key=made-up';
    clear();
    let tv = start();
    await tv.use(old[0], old[1]);
    await tv.settled();
    const key = (await tv.call('/api/live/channels')).j.channels[0][6];
    await tv.call('/api/live/state', { op: 'fav', key, on: true });
    await sleep(1200);
    const disk = {};
    for (const f of fs.readdirSync(dir)) disk[f] = fs.readFileSync(at(f), 'utf8');
    const fresh = () => {
      clear();
      for (const f of Object.keys(disk)) fs.writeFileSync(at(f), disk[f]);
    };
    const same = v => v.on && v.channels === 'Old' && v.guide === 1 && v.fav === 1;
    fresh();
    ok(Object.keys(disk).length === 4 && same(await start().view()), 'a start finds the channels, the guide and the favourites again');
    ok(!/http|made-up|127\.0/.test(JSON.parse(disk['playlist.json']).of), 'the mark of their provider does not show its address');
    // the same address read again: another list of the same provider
    fresh();
    tv = start();
    await tv.call('/api/live/refresh', {});
    await tv.settled();
    ok(same(await tv.view()) && same(await start().view()), 'and after a refresh too');
    s.server.close();
    // the n-th change on the disk fails, or the power goes before or after it
    const during = async (n, how, fn) => {
      const real = {},
        all = ['unlinkSync', 'renameSync', 'writeFileSync', 'fsyncSync'];
      let count = 0;
      for (const f of all) {
        real[f] = fs[f];
        fs[f] = function () {
          count++;
          const bad = () => Object.assign(new Error('EIO: i/o error, ' + arguments[0]), { code: 'EIO' });
          if (how === 'error' ? count === n : how === 'before' ? count >= n : how === 'after' && count > n) throw bad();
          const r = real[f].apply(fs, arguments);
          if (how === 'after' && count === n) throw bad();
          return r;
        };
      }
      const r = await fn();
      for (const f of all) fs[f] = real[f];
      return { r, count };
    };
    const later = { reset: t => t.reset(), change: t => t.use(other) };
    for (const what of Object.keys(later)) {
      fresh();
      const total = (await during(0, '', () => later[what](start()))).count,
        stale = [],
        silent = [],
        stuck = [];
      let failures = 0;
      for (let n = 1; n <= total; n++)
        for (const how of ['error', 'before', 'after']) {
          fresh();
          const was = start(),
            { r } = await during(n, how, () => later[what](was)),
            where = how + ' ' + n + '/' + total;
          const kept = (fs.existsSync(at('settings.json')) && JSON.parse(fs.readFileSync(at('settings.json'), 'utf8')).playlistUrl) || '';
          const seen = await start().view(),
            now = await was.view();
          // after a start: the old channels, guide and streams only with the old address, and with it all of them
          if (kept === old[0] && !same(seen)) stale.push(where + ' lost ' + JSON.stringify(seen));
          if (seen.on !== !!kept || ((seen.channels || seen.guide) && kept !== old[0])) stale.push(where + ' ' + JSON.stringify(seen));
          if (r.code !== 200) failures++;
          // what failed says so, without an address, and nothing has changed for the viewer unless it says that too
          if (
            r.code === 200
              ? now.channels
              : !/again/.test(r.j.error) ||
                /http|made-up|127/.test(r.j.error) ||
                !/again/.test(now.error) ||
                // removed, with files that are still to be deleted: the viewer has nothing of it any more
                !(/is removed/.test(r.j.error) ? !now.on && !now.channels && !now.guide && !now.fav : same(now))
          )
            silent.push(where + ' ' + r.code + ' ' + JSON.stringify(r.j) + ' ' + JSON.stringify(now));
          // once the disk works: done again, by this service and by the next one
          for (const t of [was, start()]) {
            const again = await later[what](t),
              end = await start().view();
            if (
              again.code !== 200 ||
              end.channels ||
              end.guide ||
              end.on !== (what === 'change') ||
              end.fav !== (what === 'change' ? 1 : 0)
            )
              stuck.push(where + ' ' + again.code + ' ' + JSON.stringify(end) + ' ' + names());
          }
          await was.reset(); // it has favourites to write
        }
      const said = list => ' (' + list.length + ': ' + list.slice(0, 2).join('; ') + ')';
      ok(!stale.length, what + ': whatever the disk refuses, a start never finds the old channels without their address' + said(stale));
      ok(failures > 4 && !silent.length, what + ': what failed says so and can be tried again' + said(silent));
      ok(!stuck.length, what + ': and trying again does it, favourites ' + (what === 'reset' ? 'too' : 'stay') + said(stuck));
    }
    // a change on its way to the disk when the reset comes
    fresh();
    tv = start();
    await tv.call('/api/live/state', { op: 'recent', key });
    await tv.reset();
    await sleep(1200);
    ok(names() === '', 'after a reset nothing is left, nor written later (' + names() + ')');
    // files that belong to nobody any more: of the version before this one, or cut off in the middle
    const plain = f => JSON.stringify(Object.assign(JSON.parse(disk[f]), { of: undefined }));
    const left = [];
    for (const url of ['', other, old[0]])
      for (const marked of url === old[0] ? [false] : [true, false]) {
        fresh();
        if (url) fs.writeFileSync(at('settings.json'), JSON.stringify({ playlistUrl: url, epgUrl: url === old[0] ? old[1] : '' }));
        else fs.unlinkSync(at('settings.json'));
        if (!marked) for (const f of ['playlist.json', 'epg.json']) fs.writeFileSync(at(f), plain(f));
        fs.writeFileSync(at('playlist.json.tmp'), 'half');
        tv = start();
        tv.own.start();
        const v = await tv.view();
        if (v.channels || v.guide || v.fav !== 1 || v.on !== !!url || names() !== (url ? 'settings.json,' : '') + 'state.json')
          left.push(JSON.stringify([url, marked, v, names()]));
      }
    ok(
      !left.length,
      'channels and guide without the mark of this provider are not shown and go, the favourites stay (' + left.slice(0, 2).join('; ') + ')'
    );
    // all of it in one evening: provider A is slow, B is chosen meanwhile while the disk refuses, the service starts again, B is reset
    clear();
    let open = 0,
      most = 0;
    const slowly = name =>
      serve((q, r) => {
        most = Math.max(most, ++open);
        // Node 8 says close only when it was cut off, and finish when it ended well
        let there = true;
        const over = () => (there && open--, (there = false));
        r.on('finish', over);
        r.on('close', over);
        const end = () =>
          r.end(
            /xml/.test(q.url)
              ? '<tv><programme channel="a" start="' +
                  day(-60000) +
                  '" stop="' +
                  day(3600000) +
                  '"><title>' +
                  name +
                  '</title></programme></tv>'
              : '#EXTM3U\n#EXTINF:-1 tvg-id="a",' + name + '\nhttp://made-up:key@127.0.0.1:1/' + name + '\n'
          );
        setTimeout(end, 150);
      });
    const a = await slowly('A'),
      b = await slowly('B');
    const at2 = x => [x.url + '/list.m3u?key=made-up', x.url + '/guide.xml?key=made-up'],
      told = [],
      seen = [];
    const error = console.error;
    console.error = (...x) => told.push(x.join(' '));
    // the page and the dashboard ask all the time, and never see a channel of A once B was accepted, or any after the reset
    const look = async (t, only) => {
      const v = await t.view(),
        w = (await t.dashboard()).data;
      const names = [v.channels].concat(w ? w.channels.map(c => c.name) : []).filter(Boolean);
      if (names.some(n => n !== only)) seen.push(only + ' ' + names.join());
      return v;
    };
    tv = start();
    await tv.use(...at2(a));
    await tv.settled();
    const keyA = (await tv.call('/api/live/channels')).j.channels[0][6];
    await tv.call('/api/live/state', { op: 'fav', key: keyA, on: true });
    await tv.dashboard();
    await sleep(5);
    ok((await tv.dashboard()).data.channels.map(c => c.name).join() === 'A', 'one evening: the dashboard shows the favourite of A');
    await tv.call('/api/live/refresh', {}); // A is on its way again
    await sleep(30);
    const refused = await during(1, 'error', () => tv.use(...at2(b)));
    ok(refused.r.code === 500 && (await look(tv, 'A')).on, 'one evening: B is refused by the disk, A stays');
    const took = await tv.use(...at2(b));
    for (let i = 0; i < 30; i++) await look(tv, 'B').then(() => sleep(15));
    await tv.settled();
    ok(took.code === 200 && (await look(tv, 'B')).channels === 'B', 'then B is there, and nothing of A comes back late');
    // the copy of before is still in this process, unlike on a TV: what it saves a second later must not fall behind the reset
    await sleep(1100);
    tv = start();
    tv.own.start();
    ok((await look(tv, 'B')).guide === 1, 'also after a start');
    await tv.call('/api/live/refresh', {});
    await sleep(30);
    const kept = await during(2, 'error', () => tv.reset()),
      gone = await tv.reset();
    for (let i = 0; i < 20; i++) await look(tv, '').then(() => sleep(15));
    const v = await look(start(), '');
    ok(
      kept.r.code === 500 && gone.code === 200 && !v.on && !v.fav && names() === '',
      'the reset is refused once, and then nothing is left (' + names() + ')'
    );
    tv = start();
    await tv.use(...at2(a));
    ok((await tv.settled()).channels === 1 && (await look(tv, 'A')).channels === 'A', 'and a provider can be set again');
    await sleep(1200);
    console.error = error;
    ok(!seen.length, 'the page and the dashboard never showed another provider (' + seen.slice(0, 3).join('; ') + ')');
    ok(told.length >= 2 && !/http|made-up|127\.0/.test(told.join()), 'what the log says has no address (' + told.length + ' lines)');
    ok(!open && most <= 3, 'no more than three connections at once, and none stays open (' + most + ', ' + open + ' open)');
    a.server.close();
    b.server.close();
    clear();
  }
  // files of another shape, each at a start of its own
  {
    const dir = process.env.CALMTV_LIVE_DIR,
      file = path.join(root, 'helper', 'live.js'),
      put = (name, v) => fs.writeFileSync(path.join(dir, name), typeof v === 'string' ? v : JSON.stringify(v)),
      key = '0123456789',
      address = 'http://127.0.0.1:1/none.m3u',
      of = live.ownerOf({ playlistUrl: address }),
      now = Date.now(),
      wrong = [];
    const start = () => {
      delete require.cache[file];
      const f = require(file).create({});
      const get = async u => {
        const x = fake(u, 'GET');
        await f.handle(x.req, x.res, u.split('?')[0], async () => ({}));
        return JSON.parse(x.res.out);
      };
      return Object.assign(get, { own: f });
    };
    const good = {
      'settings.json': { playlistUrl: address },
      'playlist.json': { v: 2, of, groups: [], channels: [{ key, id: 'a', name: 'One', url: 'http://127.0.0.1:1/a' }], fetchedAt: now },
      'epg.json': { v: 4, of, count: 1, byId: { a: [[1, 2, 'x', '']] }, map: {}, fetchedAt: now },
      'state.json': { fav: [key], recent: [], failed: {} },
    };
    const values = [
      null,
      5,
      'x"',
      true,
      [],
      {},
      [null],
      { v: 2, channels: [null] },
      { v: 4, byId: { a: null } },
      { fav: 5, failed: [null] },
    ];
    values.push(
      Object.assign({}, good['playlist.json'], { channels: [null] }),
      Object.assign({}, good['playlist.json'], { fetchedAt: null })
    );
    values.push({ playlistUrl: 5 }, Object.assign({}, good['epg.json'], { byId: { a: [null] } }));
    for (const name of Object.keys(good))
      for (const v of values) {
        for (const f of Object.keys(good)) put(f, good[f]);
        put(name, v);
        try {
          const get = start();
          await get('/api/live/status');
          const c = await get('/api/live/channels'),
            s = await get('/api/live/state');
          await get('/api/live/epg?ids=a');
          // without its address a playlist is nobody's
          if (c.channels.length !== (/playlist|settings/.test(name) ? 0 : 1)) throw Error('channels ' + c.channels.length);
          if (!Array.isArray(s.fav) || s.fav.length !== (name === 'state.json' ? 0 : 1)) throw Error('favourites ' + JSON.stringify(s.fav));
        } catch (e) {
          wrong.push(name + '=' + JSON.stringify(v) + ': ' + e.message);
        }
      }
    ok(!wrong.length, 'files of another shape do not stop Live TV (' + wrong.length + ': ' + wrong.slice(0, 3).join('; ') + ')');
    // a channel or a programme with something else in one of its fields: the whole list is loaded again, and nothing else is touched
    const s = await serve((q, r) =>
      r.end(
        /xml/.test(q.url)
          ? '<tv></tv>'
          : /list/.test(q.url)
            ? '#EXTM3U\n#EXTINF:-1 tvg-id="a",New\n' + s.url + '/new.ts\n'
            : Buffer.alloc(9000, 1)
      )
    );
    const set = { playlistUrl: s.url + '/list.m3u', epgUrl: s.url + '/guide.xml' },
      mark = { of: live.ownerOf(set), fetchedAt: now },
      one = { key, id: 'a', name: 'One', url: s.url + '/one.ts' },
      lists = c => Object.assign({ v: 2, groups: ['G'], channels: [Object.assign({}, one, c)] }, mark),
      guides = c => Object.assign({ v: 4, count: 1, byId: { a: [[now / 1000 - 60, now / 1000 + 3600, 'Old']] }, map: {} }, mark, c),
      other = { url: s.url + '/two.ts', q: 'HD' };
    const visit = async (list, guide) => {
      for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
      put('settings.json', set);
      put('playlist.json', list);
      put('epg.json', guide);
      put('state.json', good['state.json']);
      const f = start(),
        out = { first: '', names: '', guide: false, fav: 0, probes: [] };
      out.first = (await f('/api/live/channels')).channels.map(c => c[2]).join();
      out.guide = !!(await f('/api/live/epg?ids=a')).a;
      for (const i of [0, 1, 2]) out.probes.push((await f('/api/live/probe?key=' + key + '&i=' + i)).reason || 'none');
      f.own.favourites(8);
      for (let i = 0; i < 100 && (await f('/api/live/status')).state !== 'idle'; i++) await sleep(10);
      out.names = (await f('/api/live/channels')).channels.map(c => c[2]).join();
      out.fav = (await f('/api/live/state')).fav.length;
      const text = n => fs.readFileSync(path.join(dir, n), 'utf8');
      if (text('settings.json') !== JSON.stringify(set) || text('state.json') !== JSON.stringify(good['state.json']))
        throw Error('settings changed');
      return out;
    };
    const bad = [];
    const fields = [
      {},
      'x',
      [null],
      [5],
      [[]],
      [{}],
      [{ url: 5 }],
      [{ url: null, q: 'HD' }],
      [Object.assign({}, other, { q: {} })],
      [other, null],
    ]
      .map(alt => /** @type {any} */ ({ alt }))
      .concat([
        { q: {} },
        { cats: 'News' },
        { cats: {} },
        { cats: [null] },
        { group: 5 },
        { logo: {} },
        { key: 5 },
        { num: 'x' },
        { fl: {} },
      ])
      .concat([{ id: 5 }, { cc: [] }, { lang: 1 }]);
    for (const [i, c] of fields.concat([{ groups: [null] }]).entries())
      try {
        const v = await visit(i === fields.length ? Object.assign(lists({}), c) : lists(c), guides({}));
        if (v.first || v.names !== 'New' || v.fav !== 1) throw Error(JSON.stringify(v));
      } catch (e) {
        bad.push(JSON.stringify(c) + ': ' + e.message);
      }
    ok(!bad.length, 'a playlist with a damaged channel or stream is loaded again (' + bad.length + ': ' + bad.slice(0, 3).join('; ') + ')');
    bad.length = 0;
    const at = now / 1000 - 60;
    for (const c of [
      ['x', at + 900, 'Old'],
      [at, null, 'Old'],
      [at, at + 900],
      [at, at + 900, {}],
      [at, at + 900, 'Old', 5],
    ]
      .map(p => /** @type {any} */ ({ byId: { a: [p] } }))
      .concat([{ map: { [key]: 5 } }, { map: 'x' }, { map: { [key]: {} } }, { count: {} }]))
      try {
        const v = await visit(lists({}), guides(c));
        if (v.first !== 'One' || v.names !== 'One' || v.guide || v.fav !== 1) throw Error(JSON.stringify(v));
      } catch (e) {
        bad.push(JSON.stringify(c) + ': ' + e.message);
      }
    ok(
      !bad.length,
      'a guide with a damaged programme is not used, the channels are (' + bad.length + ': ' + bad.slice(0, 3).join('; ') + ')'
    );
    let seen = [];
    try {
      for (const c of [{}, { alt: [] }, { alt: [other], q: 'SD', cats: ['G'], num: 1, fl: 0 }, { alt: [{ url: other.url }] }])
        seen.push(await visit(lists(c), guides({})));
    } catch (e) {
      seen = [e.message];
    }
    ok(
      seen.length === 4 && seen.every(v => v.first === 'One' && v.names === 'One' && v.guide && v.fav === 1),
      'a channel without other streams, as older versions kept it, is used as it is (' + JSON.stringify(seen).slice(0, 200) + ')'
    );
    ok(
      seen.map(v => String(v.probes)).join(' ') === 'ok,none,none ok,none,none ok,ok,none ok,ok,none',
      'and asking for a stream it does not have is answered (' + seen.map(v => String(v.probes)).join(' ') + ')'
    );
    s.server.close();
    // favourites that cannot be read for a moment
    for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
    put('settings.json', good['settings.json']);
    put('state.json', good['state.json']);
    const readFile = fs.readFileSync,
      another = 'abcdef0123';
    fs.readFileSync = /** @type {any} */ (
      (f, o) => {
        if (/state\.json$/.test(String(f))) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
        return readFile(f, o);
      }
    );
    delete require.cache[file];
    const own = require(file).create({}),
      add = async k => {
        const x = fake('/api/live/state', 'POST');
        await own.handle(x.req, x.res, '/api/live/state', async () => ({ op: 'fav', key: k, on: true }));
      };
    await add(another);
    await sleep(1200);
    ok(
      readFile(path.join(dir, 'state.json'), 'utf8') === JSON.stringify(good['state.json']),
      'favourites that cannot be read are not replaced'
    );
    fs.readFileSync = readFile;
    await add(another);
    await sleep(1200);
    ok(
      JSON.parse(readFile(path.join(dir, 'state.json'), 'utf8')).fav.join() === another + ',' + key,
      'once they can, new ones are added to them'
    );
    put('state.json', '{"fav":["01');
    delete require.cache[file];
    require(file);
    ok(readFile(path.join(dir, 'state.json.damaged'), 'utf8') === '{"fav":["01', 'damaged ones are set aside');
  }
});
