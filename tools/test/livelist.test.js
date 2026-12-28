// The readers of Live TV: playlists (helper/livelist.js), a provider's lists (helper/xtream.js) and guides (helper/liveguide.js), with what
// providers really send, cut into pieces of any size.
const fs = require('fs'),
  path = require('path');
const { tmp, ok, serve, sleep, req, run } = require('./lib');
const lists = req('livelist'),
  guides = req('liveguide'),
  xtream = req('xtream'),
  nc = req('netcompat');

const m3u = (text, on, size) => {
  const l = lists.lister(false, on || null),
    kept = [],
    r = lists.m3u(l, p => {
      kept.push(Buffer.from(p));
    }),
    b = Buffer.from(text);
  for (let i = 0; i < b.length; i += size || b.length) r.write(b.slice(i, i + (size || b.length)));
  const epg = r.end();
  return Object.assign(l.done(epg), { counts: l.counts(), kept: Buffer.concat(kept).toString() });
};
const refused = f => {
  try {
    f();
  } catch (e) {
    return e.code || e.message;
  }
  return '';
};
// the processor's time, not the clock's: other programs may keep this computer busy
const cpu = from => {
  const u = process.cpuUsage(from);
  return Math.round((u.user + u.system) / 1000);
};
const quick = (name, f, ms) => {
  const t = process.cpuUsage();
  f();
  const used = cpu(t);
  ok(used < (ms || 300), name + ' (' + used + ' ms)');
};

run(async () => {
  // ---- playlists ----
  const text =
    '\ufeff#EXTM3U url-tvg="http://g/one.xml,http://g/two.xml"\r\n' +
    '#EXTINF:-1 tvg-id="a.fr" tvg-name="x, y" group-title="Info",News, Weather\r\nhttp://h/1\r\n' +
    '#EXTINF:-1,Between\n#EXTGRP:Own\nhttp://h/2\n' +
    '#EXTINF:-1,After\nhttp://h/3\n' +
    '#EXTGRP:Above\n#EXTINF:-1,Below é\nhttp://h/4\n' +
    '#EXTINF:-1 group-title="Films",A film\nhttp://h/movie/u/p/5.mkv\n' +
    '#EXTINF:-1 group-title="Series",An episode\nhttp://h/series/u/p/6.mp4\n' +
    '#EXTINF:-1 tvg-name="Named"\nhttp://h/7\n' +
    '#EXTINF:-1,Films of the day\nhttp://h/movie/channel.m3u8\n' +
    'http://h/without-a-name\n#EXTINF:-1 tvg-name="a "quote" b" group-title="Info",Quoted\nhttp://h/8';
  const p = m3u(text),
    by = n => p.channels.find(c => c.name === n) || {};
  ok(p.epgUrl === 'http://g/one.xml', 'the guide in the first line, the first of two');
  ok(p.channels[0].name === 'News, Weather', 'the name starts after the first comma outside quotes');
  ok(by('Between').group === 'Own' && by('After').group === '', '#EXTGRP between a name and its address is of that channel only');
  ok(by('Below é').group === 'Above', '#EXTGRP above the channels holds for those that follow');
  ok(by('Named').url === 'http://h/7' && by('Quoted').group === 'Info', 'a name only in tvg-name; quotes inside quotes');
  ok(
    !p.groups.includes('Films') && !p.counts.some(c => /Films|Series/.test(c.id)),
    'films and series are no channels, their groups are not offered'
  );
  ok(!!by('Films of the day').url, 'a channel whose address only looks a little like a film stays');
  ok(p.channels.length === 7, 'an address without a line above it is no channel');
  for (const n of [1, 3, 7, 64]) {
    const q = m3u(text, null, n);
    ok(JSON.stringify(q.channels) === JSON.stringify(p.channels) && q.epgUrl === p.epgUrl, 'the same in pieces of ' + n + ' bytes');
    ok(JSON.stringify(m3u(q.kept).channels) === JSON.stringify(p.channels) && !/5\.mkv|6\.mp4/.test(q.kept), 'and its copy without films');
  }
  const some = m3u(text, ['Above', 'Other']);
  ok(
    some.channels.map(c => c.num + c.name).join() === '1After,2Below é,3Named,4Films of the day',
    'only the chosen groups, numbered from 1'
  );
  ok(JSON.stringify(some.counts) === JSON.stringify(p.counts), 'the other groups are still counted');
  const twice = '#EXTM3U\n#EXTINF:-1 group-title="A",Same\nhttp://h/1\n#EXTINF:-1 tvg-id="Same|A" group-title="B",x\nhttp://h/2\n';
  ok(m3u(twice, ['B']).channels[0].key === m3u(twice).channels[1].key, "a channel's key does not depend on the groups that are kept");
  const odd = m3u(
    '#EXTM3U\n#EXTINF:-1 tvg-id="constructor@SD" group-title="__proto__",toString\nhttp://h/1\n#EXTINF:-1 tvg-id="constructor@HD",x\nhttp://h/2'
  );
  ok(odd.channels.length === 1 && odd.channels[0].alt.length === 1 && odd.groups[0] === '__proto__', 'names that JavaScript uses itself');
  for (const [name, t] of [
    ['a stream', '\u0047@\u0011\u0010'.repeat(100)],
    ['a web page', '<!doctype html><html>'],
    ['nothing', ''],
    ['another text', 'hello\n#EXTM3U\n'],
  ])
    ok(refused(() => m3u(t)) === 'other', name + ' is no playlist');
  const r = lists.m3u(lists.lister(false, null));
  ok(refused(() => r.write(Buffer.alloc(100, 71))) === 'other', 'a stream is noticed in its first bytes');
  const long = 'a'.repeat(200000);
  quick('a very long name', () =>
    m3u('#EXTM3U\n#EXTINF:-1,' + long + '\nhttp://h/1\n#EXTINF:-1 ' + 'a="'.repeat(60000) + ',B\nhttp://h/2')
  );
  quick('a line without an end', () =>
    m3u('#EXTM3U\n#EXTINF:-1,' + long.repeat(20) + '\nhttp://h/1\n#EXTINF:-1,B\nhttp://h/2', null, 65536)
  );
  let many = '#EXTM3U\n';
  for (let i = 0; i < 20000; i++) many += '#EXTINF:-1 group-title="G' + i + '",C' + i + '\nhttp://h/' + i + '\n';
  const called = p => p.channels.map(c => c.name);
  const tooLong = '#EXTM3U\n#EXTINF:-1,' + 'x'.repeat(300000) + '\nhttp://h/1\n#EXTINF:-1,B\nhttp://h/2',
    kept = [undefined, 1000, 65536, 299999].map(n => called(m3u(tooLong, null, n)).join());
  ok(kept.join(' ') === 'B B B B', 'a line that is too long is passed over, whole or in pieces ' + kept.map(x => x.slice(0, 20)));
  const half = called(m3u('#EXTM3U\n#EXTINF:-1,' + 'x'.repeat(299) + '\ud83d\ude00\nhttp://h/1'))[0];
  ok(half === 'x'.repeat(299), 'a long name is never cut in the middle of a letter');
  quick('20,000 groups', () => ok(m3u(many).groups.length === 20000, 'all of them are there'), 1000);
  quick('a channel in 50,000 groups', () => m3u('#EXTM3U\n#EXTINF:-1 group-title="' + 'g;'.repeat(50000) + '",C\nhttp://h/1', ['g']));

  // ---- a provider's lists ----
  let reply = () => [],
    asked = 0;
  const sv = await serve((q, s) => {
    asked++;
    const x = reply(new nc.URL(q.url, 'http://x').searchParams.get('category_id'));
    s.end(typeof x === 'string' ? x : JSON.stringify(x));
  });
  const acc = { server: sv.url, user: 'u', pass: 'p' };
  const ch = (n, cat, more) => Object.assign({ stream_id: n, name: 'C' + n, category_id: cat }, more);
  const get = async (ids, opts) => {
    const got = [];
    asked = 0;
    const missed = await xtream
      .channels(
        acc,
        ids.map(id => ({ id, name: 'G' + id })),
        c => got.push(c),
        opts
      )
      .catch(e => 'error ' + e.code);
    return { got: got.map(c => c.group + ':' + c.key).join(), missed, all: got };
  };
  reply = id => (id === '1' ? [ch(1, '1'), ch(2, '9'), ch(3, 1)] : [ch(4, '2')]);
  let g = await get(['1', '2']);
  ok(g.got === 'G1:x1,G1:x3,G2:x4', 'one channel of another category does not hide the categories after it (' + g.got + ')');
  reply = id => [{ stream_id: +id, name: 'C' }];
  ok((await get(['1', '2'])).got === 'G1:x1,G2:x2', 'channels that name no category are in the one asked for');
  reply = id => [ch(1, '7', { category_ids: [7, +id] })];
  ok((await get(['1', '2'])).got === 'G1:x1,G2:x1', 'a channel in several categories is in each');
  const everything = [];
  for (let i = 1; i <= 60; i++) everything.push(ch(i, String((i % 6) + 1)));
  reply = () => everything;
  g = await get(['1', '2', '3']);
  ok(g.all.length === 30 && asked === 1, 'a server that ignores category_id is asked once');
  reply = () => everything.map(c => ({ stream_id: c.stream_id, name: c.name }));
  g = await get(['1', '2', '3']);
  ok(g.all.length === 60 && asked === 2, 'without categories in it either, everything is given once');
  reply = id => (id === '1' ? [ch(1, '1')] : { user_info: { auth: 0 } });
  ok((await get(['1', '2'])).missed === 'error login', 'a refusal instead of a list is an error');
  reply = id => (id === '1' ? [ch(1, '1')] : '<html>');
  ok((await get(['1', '2'])).missed === 'error other', 'so is a web page');
  g = await get(['1', '2'], { partial: true });
  ok(g.got === 'G1:x1' && g.missed === 1, 'unless there is nothing yet: then the other categories are better than nothing');
  ok((await get(['2'], { partial: true })).missed === 'error other', 'but not none at all');
  reply = () => '[{"stream_id":1,"name":"a"},{"stream_id":2,"na';
  ok((await get(['1'])).missed === 'error other', 'a list that is cut is an error');
  reply = () =>
    '[null,7,"x\\"],[",[[1,{"stream_id":9}]],{"stream_id":"1","name":"a}]\\\\","category_id":1,"epg_channel_id":["x"],"stream_icon":["http://a/b"]} , true]';
  g = await get(['1']);
  ok(
    g.got === 'G1:x1' && g.all[0].name === 'a}]\\' && g.all[0].id === '' && g.all[0].logo === '',
    'brackets and quotes in names; an array is no logo and no id'
  );
  sv.server.close();
  const cut = xtream.split('http://h.tv:80/me/pw/123');
  ok(
    cut && cut.guess && cut.user === 'me' && !xtream.split('http://h.tv/a/b/list.m3u'),
    'the short address of a channel holds a login too'
  );

  // ---- guides ----
  const now = 1800000000,
    at = (s, zone) => new Date((now + s) * 1000).toISOString().replace(/[-:T]/g, '').slice(0, 14) + (zone === undefined ? ' +0000' : zone);
  const c = (id, name, key) => ({ id, name: name || 'n' + id, key: key || 'k' + id });
  const file = path.join(tmp, 'guide.dat');
  const read = async (chans, xml, size) => {
    const r2 = guides.read(chans, file, now),
      b = Buffer.from(xml);
    for (let i = 0; i < b.length; i += size || b.length) await r2.write(b.slice(i, i + (size || b.length)));
    return r2.end();
  };
  const pr = (id, title, from, to, more) =>
    '<programme' +
    (more || '') +
    ' start="' +
    at(from) +
    '"' +
    (to === null ? '' : ' stop="' + at(to) + '"') +
    ' channel="' +
    id +
    '"><title>' +
    title +
    '</title></programme>';
  const on = (x, id) => (JSON.parse(x.now(id, now) || '{}').now || [])[2];
  let x = await read(
    [c('A&E'), c('B'), c('C', 'Cé')],
    '<tv>' + pr('A&amp;E', 'amp', -60, 60) + pr('B', 'b', -60, 60, ' pdc-start="20200101000000"') + '</tv>'
  );
  ok(on(x, 'A&E') === 'amp', 'guide id "A&amp;E" is the tvg-id "A&E"');
  ok(on(x, 'B') === 'b', 'pdc-start before start');
  x = await read([c('A&amp;E')], '<tv>' + pr('A&amp;E', 'amp', -60, 60) + '</tv>');
  ok(on(x, x.idOf(c('A&amp;E'))) === 'amp', 'also when the playlist writes the entity');
  x = await read(
    [c('A'), c('B')],
    '<tv>' + pr('A', 'one', -600, null) + pr('A', 'two', 600, null) + pr('B', 'last', -600, null) + pr('B', 'old', -90000, null) + '</tv>'
  );
  const l = JSON.parse(x.list('A', now, 9));
  ok(l[0][1] === now + 600 && l[1][1] === now + 600 + 7200, 'a programme without an end ends where the next one starts');
  ok(on(x, 'B') === 'last' && x.count === 3, 'and one that started yesterday is over');
  x = await read(
    [c('A')],
    '<tv>' + pr('A', 'late', 3600, 7200) + pr('A', 'now', -60, 60) + pr('A', 'next', 60, 3600) + pr('A', 'now', -60, 60) + '</tv>'
  );
  ok(
    JSON.parse(x.list('A', now, 9))
      .map(y => y[2])
      .join() === 'now,next,late',
    'in order of time, each once'
  );
  for (const [name, a, b] of [
    ['12 digits', at(-60, '').slice(0, 12), at(3600, '').slice(0, 12)],
    ['no zone', at(-60, ''), at(3600, '')],
    ['+01:00', at(3540, ' +01:00'), at(7200, ' +01:00')],
    ['+0100', at(3540, ' +0100'), at(7200, ' +0100')],
    ['-0330', at(-60 - 12600, ' -0330'), at(3600 - 12600, ' -0330')],
    ['Z', at(-60, 'Z'), at(3600, 'Z')],
  ]) {
    x = await read([c('A')], "<tv><programme channel='A' stop = '" + b + "' start\n= '" + a + "'><title>t</title></programme></tv>");
    const v = JSON.parse(x.now('A', now) || '{"now":[0,0]}').now;
    ok(Math.abs(v[0] - (now - 60)) < 60 && Math.abs(v[1] - (now + 3600)) < 60, 'times: ' + name);
  }
  ok(
    guides.xmltvTime('yesterday') === 0 && guides.xmltvTime('99999999999999 +9999') === 0 && guides.xmltvTime('20261325000000 +0000') === 0,
    'what is no time is none'
  );
  ok(guides.decode('&amp;lt; &#233;&#xe9; &apos;&#0;&#x110000;&foo; &') === "&lt; éé '&#0;&#x110000;&foo; &", 'entities are read once');
  x = await read(
    [c('A')],
    '<tv><programme start="' +
      at(-60) +
      '" stop="' +
      at(60) +
      '" channel="A"><title lang="fr"> <![CDATA[a <b> &amp; ]]>c &lt;<i>d</i>\n e</title><desc>' +
      'é📺'.repeat(200) +
      '</desc></programme></tv>'
  );
  const v = JSON.parse(x.now('A', now)).now;
  ok(
    v[2] === 'a <b> &amp; c <d e' && v[3].length <= 220 && !/[\ud800-\udbff]$/.test(v[3]),
    'CDATA as it is, tags left out, never half a letter'
  );

  const names =
    '<channel id="empty"><display-name>FR: Une HD</display-name></channel><channel id="full"><display-name>x</display-name><display-name>UNE</display-name></channel><channel id="constructor"><display-name>constructor</display-name></channel>';
  x = await read(
    [c('', 'Une', 'k1'), c('nope', 'constructor', 'k2'), c('full', 'z', 'k3')],
    '<tv>' + names + pr('full', 'f', -60, 60) + pr('constructor', 'c', -60, 60) + '</tv>'
  );
  ok(x.idOf(c('', 'Une', 'k1')) === 'full', 'of two guide channels with one name, the one with programmes');
  ok(x.idOf(c('nope', 'constructor', 'k2')) === 'constructor' && on(x, 'constructor') === 'c', 'a guide channel named constructor');
  ok(x.idOf(c('full', 'z', 'k3')) === 'full', 'its own id comes first');

  const big =
      '<tv>' +
      names +
      [...Array(50)].map((_, i) => pr('full', 'é' + i, i * 60 - 60, i * 60) + pr('unwanted', 'no', -60, 60)).join('\n') +
      '<channel id="z"/><programmes/></tv>\n<!-- made up -->\n',
    whole = (await read([c('full')], big)).list('full', now, 60);
  ok(JSON.parse(whole).length === 49, 'programmes of others are left out');
  for (const n of [1, 5, 11, 100]) {
    x = await read([c('full')], big, n);
    ok(x.list('full', now, 60) === whole && x.whole, 'the same in pieces of ' + n + ' bytes');
  }
  x = guides.open(file);
  ok(x.list('full', now, 60) === whole && x.count === 50, 'and when it is opened again');
  ok(!x.over(now) && x.over(now + 50 * 60), 'it is over when its last programme has ended');
  ok(!(await read([c('A')], '<tv></tv>')).over(now), 'an empty one is not over');
  ok(
    !(await read([c('A')], '<tv>' + pr('A', 'a', -60, 60) + '<programme start="' + at(60) + '"')).whole,
    'a guide that stops in the middle says so'
  );
  const web = await read([c('A')], '<html></html>').then(
    () => '',
    e => e.message
  );
  ok(/not a guide/.test(web), 'a web page is no guide');
  const halves = () => fs.readdirSync(tmp).filter(f => /tmp$/.test(f));
  for (let i = 0; i < 100 && halves().length; i++) await sleep(20);
  const left = halves();
  ok(!left.length, 'no half file is left ' + left);
  for (const [name, how] of [
    ['cut', b => b.slice(0, b.length - 9)],
    ['of zeros', b => Buffer.alloc(b.length)],
    ['with other numbers', b => (b.writeUInt32LE(4000000000, b.length - 16), b)],
    ['empty', () => Buffer.alloc(0)],
  ]) {
    await read([c('full')], big);
    fs.writeFileSync(file, how(fs.readFileSync(file)));
    ok(guides.open(file) === null, 'a saved guide that is ' + name + ' is not used');
  }
  const t0 = process.cpuUsage();
  await read([c('A')], '<tv><channel id="z">' + '<display-name>'.repeat(20000) + '</channel>' + pr('A', 'a', -60, 60) + '</tv>');
  await read([c('A')], '<tv>' + pr('A', '<![CDATA['.repeat(20000), -60, 60) + pr('A', '<'.repeat(100000), -60, 60) + '</tv>');
  await read([c('A')], '<tv>' + ('<programme start="' + at(-60) + '" channel="A">').repeat(20000) + '</tv>', 65536);
  await read([c('A')], '<tv><programme start="' + at(-60) + '" channel="A"><title>' + 'x'.repeat(3e6), 65536);
  ok(cpu(t0) < 1500, 'tags that never close are read quickly (' + cpu(t0) + ' ms)');
});
