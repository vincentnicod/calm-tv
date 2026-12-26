// The dashboard's data (widgets.js): sources are asked only when Home asks, within their limits, and one that fails changes no other.
const fs = require('fs'),
  path = require('path');
const { ok, call, req, sleep, run } = require('./lib');

run(async () => {
  const { create, clean } = req('widgets'),
    P = req('paths');
  const MINUTE = 60000,
    DAY = 24 * 60 * MINUTE;
  let time = 1000 * DAY,
    city = 'here',
    answer = async () => ({ n: 1 });
  const asked = { good: 0, bad: 0, secret: 0, slow: 0 };
  const plain = { every: 10 * MINUTE, keep: 60 * MINUTE, daily: 20, key: () => city };
  const sources = {
    good: Object.assign({}, plain, { load: k => (asked.good++, answer(k)) }),
    bad: Object.assign({}, plain, {
      load() {
        asked.bad++;
        throw new Error('https://example.invalid/token');
      },
    }),
    secret: Object.assign({}, plain, { private: true, load: async () => (asked.secret++, { mine: 'made-up' }) }),
    slow: Object.assign({}, plain, { ms: 30, load: () => (asked.slow++, new Promise(() => {})) }),
    unset: Object.assign({}, plain, { key: () => null, load: async () => ({}) }),
  };
  const made = () => create({ now: () => time, feature: () => null }, sources);
  let w = made();
  const ask = async kinds => {
    const r = (await call(w, '/api/native/widgets?kinds=' + kinds)).j;
    await sleep(5);
    return r;
  };
  ok(
    Object.keys(asked).every(k => !asked[k]),
    'nothing is asked before Home asks'
  );
  let r = await ask('good,unset,unknown,constructor');
  ok(
    r.widgets.good.loading && r.again === 1000 && Object.keys(r.widgets).join() === 'good,unset',
    'the first answer does not wait for the source'
  );
  ok(r.widgets.unset.missing === true, 'a source that is not set up says so');
  r = await ask('good');
  ok(r.widgets.good.data.n === 1 && r.widgets.good.at === time && !r.widgets.good.stale && asked.good === 1, 'then the data with its time');
  ok(r.again === MINUTE, 'and Home need not ask soon');
  time += 9 * MINUTE;
  await ask('good');
  ok(asked.good === 1, 'fresh data is not asked for again');

  // offline
  answer = async () => {
    throw new Error('offline');
  };
  time += 2 * MINUTE;
  await ask('good');
  r = await ask('good');
  ok(asked.good === 2 && r.widgets.good.data.n === 1 && r.widgets.good.stale, 'offline: the last data, marked');
  for (let i = 0; i < 40; i++) {
    time += MINUTE;
    await ask('good');
  }
  ok(asked.good > 4 && asked.good < 8, 'and longer and longer pauses: ' + asked.good + ' requests');
  time += 20 * MINUTE;
  r = await ask('good');
  ok(r.widgets.good.error || r.widgets.good.loading, 'too old to be shown at all');
  answer = async () => ({ n: 2 });
  time += 40 * MINUTE;
  await ask('good');
  r = await ask('good');
  ok(r.widgets.good.data.n === 2 && !r.widgets.good.stale, 'back online');

  // limits
  answer = async () => ({ big: 'x'.repeat(20000) });
  time += 11 * MINUTE;
  await ask('good');
  ok((await ask('good')).widgets.good.data.n === 2, 'an answer that is too large is not used');
  answer = async () => ({ n: 3 });
  time += DAY;
  const before = asked.good;
  for (let i = 0; i < 40; i++) {
    time += 11 * MINUTE;
    await ask('good');
  }
  ok(asked.good - before === 20, 'never more than its budget in a day');
  time += DAY;
  await ask('good');
  ok(asked.good - before === 21, 'and the next day again');

  // one that fails or hangs
  const log = [],
    error = console.error;
  console.error = t => log.push(t);
  await ask('bad,good,slow');
  r = await ask('bad,good,slow');
  await sleep(40);
  console.error = error;
  ok(r.widgets.bad.error && r.widgets.good.data.n === 3 && r.widgets.slow.loading, 'a broken source changes no other');
  ok((await ask('slow')).widgets.slow.error && asked.slow === 1, 'one that never answers is given up');
  ok(log.length === 2 && !log.join().includes('example'), 'the log has no address');

  // what stays
  await ask('secret');
  ok((await ask('secret')).widgets.secret.data.mine === 'made-up', 'private data is shown');
  const file = path.join(P.NATIVE, 'widgets-cache.json');
  ok(!fs.readFileSync(file, 'utf8').includes('made-up') && !(fs.statSync(file).mode & 0o077), 'but never on disk');
  w = made();
  answer = async () => {
    throw new Error('offline');
  };
  r = await ask('good,secret');
  ok(r.widgets.good.data.n === 3 && r.widgets.secret.loading, 'after a restart without a network the last data is there');
  city = 'there';
  ok(!(await ask('good')).widgets.good.data, 'and never that of another city');
  fs.writeFileSync(file, '[broken');
  w = made();
  ok((await ask('good')).widgets.good.loading, 'a broken file is ignored');

  // A change in a private source must invalidate even a late answer for the
  // same kind and key. The daily request budget survives removal.
  let resolve,
    key = 'first',
    started = 0;
  const privateSource = {
    every: 1000,
    keep: 5000,
    private: true,
    daily: 3,
    key: () => key,
    load: () =>
      new Promise(done => {
        started++;
        resolve = done;
      }),
  };
  w = create({ now: () => time }, { calendar: privateSource });
  const calendar = async () => (await ask('calendar')).widgets.calendar;
  await calendar();
  w.retain({ on: false });
  resolve({ name: 'late-private-marker' });
  await sleep(5);
  ok((await calendar()).loading && started === 2, 'a removed widget cannot be repopulated by a late answer');
  key = null;
  resolve({ name: 'revoked-private-marker' });
  await sleep(5);
  ok((await calendar()).missing, 'a revoked source cannot publish a late answer');
  key = 'first';
  ok((await calendar()).loading && started === 3, 'same key after revocation starts empty');
  resolve({ name: 'current-marker' });
  await sleep(5);
  const active = await calendar();
  ok(active.data.name === 'current-marker' && active.validFor === 5000, 'current data has an explicit remaining lifetime');
  time += 5000;
  ok(!(await calendar()).data && started === 3, 'expiry clears the data without resetting the source budget');
  ok(!fs.readFileSync(file, 'utf8').includes('marker'), 'private values never entered the offline cache');

  // the settings
  ok(
    clean({ on: true, clocks: ['tokyo', 'tokyo', 'atlantis', 3, 'london'] }).clocks.join() === 'tokyo,london',
    'only known cities, each once'
  );
  ok(clean({ on: true }).clocks === undefined && clean({ clocks: [] }).clocks.length === 0, 'none chosen is not the same as no choice');

  // the favourites of Live TV
  let list = null,
    liveTv = true,
    provider = 0;
  const channel = req('widgetsources').create({
    feature: n => (n === 'live' ? { favourites: most => list && list.slice(0, most), provider: () => provider } : null),
    config: { options: () => ({ liveTv }) },
  }).channel;
  ok(channel.key() === null && channel.private, 'no playlist: nothing to show');
  list = [{ name: 'One', list: [[1, 2, 'x']] }];
  ok(channel.key() === 'live0' && (await channel.load()).channels[0].name === 'One', 'the favourites, now and next');
  provider++;
  ok(channel.key() === 'live1', 'another provider has a record of its own');
  liveTv = false;
  ok(channel.key() === null, 'not while Live TV is off');

  // the TV itself: no address of the network, and only what there is
  const luna = { returnValue: true, wifi: { state: 'connected', ssid: 'Made-up', ipAddress: '192.0.2.9', onInternet: 'yes' } };
  let reply = luna;
  const net = req('network').create({ luna: async () => reply, feature: () => null }),
    sys = req('system').create({
      run: async () => ({ out: 'Filesystem 1K-blocks Used Available Use% Mounted\n/dev/x 1000 400 600 40% /x\n' }),
    });
  const own = req('widgetsources').create({
    feature: n => ({ network: net, system: sys, native: { calendar: { key: () => null } } })[n] || null,
  });
  ok(JSON.stringify(await own.network.load()) === '{"link":"wifi","name":"Made-up","online":true}', 'the connection without an address');
  reply = null;
  ok(
    await own.network.load().then(
      () => false,
      () => true
    ),
    'no answer is a failure, not "not connected"'
  );
  ok((await own.health.load()).storage.free === 600, 'the state of the TV, as far as it can be read');
  ok(
    own.calendar.key() === null &&
      req('widgetsources')
        .create({ feature: () => null })
        .health.key() === null,
    'nothing set up, nothing asked'
  );

  // the forecast
  const days = ['2026-12-22', '2026-12-23'];
  let url = '',
    daily = {
      time: days,
      weather_code: [3, 61],
      temperature_2m_max: [6.4, 4],
      temperature_2m_min: [-0.6, 1],
      precipitation_probability_max: [10, null],
    };
  const native = { profile: () => ({ config: { weather: 'lausanne' } }) };
  const f = req('widgetsources').create({
    feature: n => (n === 'native' ? native : null),
    read: async u => ((url = u), { body: Buffer.from(JSON.stringify({ daily })) }),
  }).forecast;
  const got = await f.load(f.key());
  ok(
    /^https:\/\/api\.open-meteo\.com\/.*latitude=46\.5197&longitude=6\.6323/.test(url),
    'the forecast sends only the coordinates of the city'
  );
  ok(
    JSON.stringify(got.days[0]) === '{"day":20809,"code":3,"max":6,"min":-1,"rain":10}' && got.days[1].rain === null,
    'days in whole degrees'
  );
  daily = { time: ['soon'], weather_code: ['x'] };
  let refused = false;
  await f.load('lausanne').catch(() => (refused = true));
  ok(refused, 'an answer without a forecast is a failure');
  native.profile = () => null;
  ok(f.key() === null, 'without a city there is nothing to ask');
});
