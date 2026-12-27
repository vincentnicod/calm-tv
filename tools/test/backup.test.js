// Settings files and the copies on the TV (helper/backup.js): what is in them, damaged, foreign, older and newer files, going back.
const fs = require('fs'),
  path = require('path');
const { ok, run, call, req, memoryConfig, tmp } = require('./lib');
run(async () => {
  process.env.CALMTV_NATIVE_INFO = path.join(tmp, 'native.json');
  let time = Date.UTC(2026, 4, 3, 12);
  const taught = { 104: 'film' };
  const secret = 'made-up-secret';
  const conf = memoryConfig({
    dock: ['film', 'news'],
    voice: { key: secret },
    phone: { token: secret },
    live: { url: 'http://' + secret },
    options: { liveTv: true, debloat: false },
  });
  const twice = { 104: { double: 'news' } };
  const parts = {
    apps: { apps: async () => [{ id: 'film', title: 'Film' }, { id: 'news' }] },
    inputkey: {
      buttons: () => Object.assign({}, taught),
      setButtons: (n, exactly) => {
        if (exactly) for (const k of Object.keys(n)) taught[k] = taught[k] || '';
        Object.keys(taught).forEach(k => (n[k] ? (taught[k] = n[k]) : delete taught[k]));
      },
      presses: () => Object.assign({}, twice),
      setPresses: n => {
        for (const k of Object.keys(twice)) delete twice[k];
        Object.assign(twice, n);
      },
    },
    manager: { setOptions: async o => conf.update('manager', c => void Object.assign(c.options, o)) },
  };
  const ctx = { config: conf, luna: async () => ({ returnValue: true }), feature: n => parts[n] || null, now: () => time };
  parts.native = req('native').create(ctx);
  parts.theme = req('theme').create(ctx);
  const { create, parse } = req('backup'),
    editors = req('editor');
  const backup = create(ctx),
    { editor } = backup;
  const log = console.log;
  console.log = (...a) => void (/^(ok|FAIL) /.test(String(a[0])) && log(...a));
  const kept = () => parts.native.profile();
  const set = (o, more) => {
    const base = editor.current().config;
    return backup.save(Object.assign({ base, config: Object.assign({}, base, o) }, more), 'iPhone');
  };

  await set({ dock: ['news'], tiles: { film: { label: 'Cinema' } }, theme: { id: 'lin', accent: '' }, clock: '24' });
  const out = backup.toFile(),
    file = JSON.parse(out.file);
  ok(
    file.format === 'calm-tv-settings' && file.version === 1 && file.made === '2026-05-03',
    'a file says what it is, its version and its day'
  );
  ok(
    file.settings.dock.join() === 'news' && file.settings.theme.id === 'lin' && file.settings.sort === null,
    'every setting is in it, also those nobody chose'
  );
  ok(!out.file.includes(secret) && !/debloat|options|phone"|voice"/.test(out.file), 'and nothing secret');
  ok(file.leftOut.length > 2, 'it says what was left out');

  let r = await backup.check(out.file);
  ok(r.ok && !r.changes.length && !r.skipped.length, 'its own file changes nothing');
  await set({ dock: ['film'], sort: 'alpha', liveTv: false, theme: { id: 'verre', accent: '#4c8dff' } });
  const before = JSON.stringify(kept());
  r = await backup.check(out.file);
  ok(r.changes.sort().join() === 'dock,liveTv,sort,theme', 'what a file would change is listed');
  ok(JSON.stringify(kept()) === before && conf.options().liveTv === false, 'looking at it changes nothing');
  const copies = backup.list().length;
  r = await backup.save({ base: editor.current().config, config: r.config, restore: true }, 'iPhone');
  ok(
    r.ok && kept().config.dock.join() === 'news' && !kept().config.sort && conf.options().liveTv === true,
    'restored: also what the file has unset'
  );
  ok(backup.list().length === copies + 1 && backup.list()[0].why === 'restore', 'after a copy of what it replaced');

  // what is easier to see travels too; a file from before it leaves it as it is
  {
    const old = JSON.parse(backup.toFile().file).settings;
    delete old.easier;
    await set({ easier: { contrast: 'strong', text: 'large' } });
    const text = backup.toFile().file;
    r = await backup.check(JSON.stringify({ schemaVersion: 1, config: old }));
    ok(r.ok && r.config.easier.text === 'large' && !r.changes.includes('easier'), 'an older file does not touch the larger text');
    await set({ easier: undefined });
    ok(!Object.keys(kept().config.easier).length, 'normal again');
    r = await backup.check(backup.toFile().file);
    ok(r.ok && !r.changes.length && !r.skipped.length, 'and that is a setting like any other');
    r = await backup.check(text);
    ok(r.changes.join() === 'easier' && !r.skipped.length, 'the file brings it back');
    r = await backup.save({ base: editor.current().config, config: r.config, restore: true }, 'iPhone');
    ok(r.ok && JSON.stringify(kept().config.easier) === '{"contrast":"strong","text":"large"}', 'and so does restoring it');
    await set({ easier: undefined });
  }

  // more buttons above the dock than there is room for
  const many = Array.from({ length: 13 }, (_, i) => ({ label: 'B' + i, icon: 'grid', app: 'film' }));
  const [there, held] = [JSON.stringify(kept()), backup.list().length];
  r = await backup.save({ base: editor.current().config, config: Object.assign({}, editor.current().config, { topbar: many }) }, 'iPhone');
  ok(
    r.error === 'bar' && JSON.stringify(kept()) === there && backup.list().length === held,
    'a thirteenth button changes nothing, no copy is made'
  );

  // Portable files and paired devices get the public settings only. The on-device copy stays complete.
  {
    const original = kept().config;
    const marker = 'local-only-test-marker';
    const shortcut = { app: 'film', icon: 'film', label: 'My list', params: { key: marker } };
    const local = Object.assign({}, original, {
      topbar: [shortcut],
      tiles: { film: { label: 'Cinema', later: marker } },
      later: { token: marker },
    });
    parts.native.edit(local);
    const lines = [];
    const previousLog = console.log;
    console.log = (...args) => lines.push(args);
    const portable = backup.toFile().file;
    const state = await editor.state();
    const oldTell = parts.native.tell,
      oldFront = parts.native.front;
    let preview;
    parts.native.front = () => true;
    parts.native.tell = o => {
      preview = o;
    };
    const shown = editor.preview(state.config);
    parts.native.tell = oldTell;
    parts.native.front = oldFront;
    await set({ clock: '12', tiles: { film: { label: 'New name' } }, topbar: [{ label: 'News', app: 'news', icon: 'grid' }, shortcut] });
    const plan = await backup.check(portable);
    const saved = await set(plan.config, { restore: true });
    console.log = previousLog;
    ok(
      shown.ok && preview.preview.topbar.length === 1 && !JSON.stringify([portable, state, plan, saved, preview, lines]).includes(marker),
      'private settings and launch arguments stay out of files, phone state, previews, responses and logs'
    );
    ok(
      saved.ok && req('editor').same(kept().config, local) && conf.options().debloat === false && taught[104] === 'film',
      'restore changes known settings while preserving local fields, launch arguments and service choices'
    );
    parts.native.edit(original);
  }

  // damaged, foreign, newer
  const now = JSON.stringify(kept());
  const say = async t => (await backup.check(t)).error;
  const change = f => {
    const c = JSON.parse(out.file);
    f(c);
    return JSON.stringify(c);
  };
  ok((await say(out.file.slice(0, 200))) === 'damaged' && (await say('')) === 'damaged', 'half a file is damaged');
  ok((await say(change(c => (c.settings.dock = ['other'])))) === 'damaged', 'so is one whose settings do not match its checksum');
  ok((await say(change(c => delete c.sum))) === 'damaged' && (await say(change(c => (c.settings = [])))) === 'damaged', 'or without one');
  ok(
    (await say(change(c => (c.version = 2)))) === 'newer' && (await say('{"schemaVersion":2,"config":{}}')) === 'newer',
    'a newer version is not guessed at'
  );
  ok((await say(change(c => (c.version = '1')))) === 'damaged', 'a version is a number');
  for (const t of ['[]', 'null', '5', '{}', '{"format":"other"}', '{"dock":"film"}'])
    ok((await say(t)) === 'other', 'not a settings file: ' + t);
  ok((await say('x'.repeat(70000))) === 'large' && (await say(undefined)) === 'large', 'nor one of any size');
  ok(JSON.stringify(kept()) === now, 'none of them changed anything');

  // older ones
  r = await backup.check(
    JSON.stringify(
      Object.assign({}, kept(), { config: { dock: ['film'], clock: '12', theme: { id: 'aurore', vars: { '--x': 'y' }, accent: '' } } })
    )
  );
  ok(
    r.ok && r.older && r.config.dock.join() === 'film' && r.config.theme.id === 'aurore' && !r.config.theme.vars,
    'a kept profile of the native Home is read'
  );
  ok(r.config.tiles.film.label === 'Cinema', 'what an older file does not know stays');
  r = await backup.check('\uFEFF' + JSON.stringify(conf.get()));
  ok(
    r.ok && r.older && r.config.dock.join() === 'film,news' && !JSON.stringify(r).includes(secret),
    'Classic’s settings are read, without its secrets'
  );

  // values nobody can use
  const odd = {
    dock: [5, {}],
    hidden: ['a', 7],
    theme: { id: 'not-here' },
    clock: 'noon',
    tiles: 'x',
    buttons: { 999: 'film' },
    liveTv: 'on',
    sort: 'alpha',
  };
  r = await backup.check(JSON.stringify({ schemaVersion: 1, config: odd }));
  ok(r.changes.sort().join() === 'hidden,sort', 'only what can be used is taken');
  ok(
    ['dock', 'hidden', 'theme', 'clock', 'tiles', 'buttons', 'liveTv'].every(k => r.skipped.includes(k)),
    'the rest is named'
  );
  ok(r.config.dock.join() === 'news' && r.config.theme.id === 'lin', 'and stays as it is');
  r = await backup.check(JSON.stringify({ schemaVersion: 1, config: { dock: ['film', 'gone.app', '__hdmi'] } }));
  ok(r.missing.join() === 'gone.app', 'apps this TV does not have are named');
  ok(
    !('error' in parse('{"dock":[]}')) && !JSON.stringify(await backup.check('{"dock":[],"__proto__":{"sort":"alpha"}}')).includes('alpha'),
    'nothing arrives by the back door'
  );

  // the copies
  time += 1000;
  taught['104'] = 'film';
  await set({ clock: '12' });
  const count = backup.list().length;
  await set({ clock: 'auto' });
  ok(backup.list().length === count, 'small changes within an hour share one copy');
  time += 2 * 3600000;
  const full = Object.assign({}, kept(), { revision: kept().revision + 1 });
  full.config = Object.assign({}, full.config, { future: 1 });
  await call(parts.native, '/api/native/profile', 'POST', { profile: full });
  const was = JSON.stringify(kept().config);
  await set({ dock: ['film'], buttons: {}, liveTv: false });
  ok(!taught['104'] && !twice['104'] && conf.options().liveTv === false, 'changed');
  const g = await call(parts.native, '/api/native/copies');
  ok(
    g.j.copies.length === backup.list().length && g.j.copies[0].at === time && !/dock/.test(JSON.stringify(g.j)),
    'the TV lists the copies by time'
  );
  let b = await call(parts.native, '/api/native/copies', 'POST', { id: g.j.copies[0].id });
  ok(
    b.j.ok &&
      twice['104'].double === 'news' &&
      JSON.stringify(kept().config) === was &&
      taught['104'] === 'film' &&
      conf.options().liveTv === true,
    'going back: exactly as it was, with settings this version does not know'
  );
  b = await backup.back(backup.list()[0].id);
  ok(b.ok && kept().config.dock.join() === 'film' && !taught['104'], 'and that can be taken back as well');
  for (let i = 0; i < 9; i++) {
    time += 2 * 3600000;
    await set({ dock: ['a' + i] });
  }
  const dir = path.join(process.env.CALMTV_DIR, 'native', 'copies');
  ok(backup.list().length === 5 && fs.readdirSync(dir).length === 5, 'five are kept');
  ok((fs.statSync(path.join(dir, fs.readdirSync(dir)[0])).mode & 0o077) === 0, 'for root only');
  ok(!fs.readdirSync(dir).some(f => fs.readFileSync(path.join(dir, f), 'utf8').includes(secret)), 'without secrets');
  for (const id of ['../profile', '1', '', null, {}]) ok((await backup.back(id)).error === 'gone', 'no such copy: ' + JSON.stringify(id));
  fs.writeFileSync(path.join(dir, backup.list()[0].id + '.json'), '{"version":1,');
  ok(backup.list().length === 4, 'a damaged copy is not offered');

  // Home's page about the copies, and what going back to one would change: only read, and only names and numbers
  const copiesUrl = '/api/native/copies';
  const disk = () => {
    const all = {};
    for (const d of [path.dirname(dir), dir])
      for (const f of fs.readdirSync(d)) {
        const s = fs.statSync(path.join(d, f));
        all[path.join(d, f)] = s.isFile() ? s.mtimeMs + ' ' + fs.readFileSync(path.join(d, f), 'utf8') : 'folder';
      }
    return JSON.stringify([all, conf.get(), taught, twice]);
  };
  const compare = async id => (await call(parts.native, copiesUrl + '?id=' + id)).j;
  const told = c => c.changes.map(x => x.key + ' ' + (x.count || 'order')).join();
  await set({ dock: ['film', 'news'], tiles: {}, hidden: [], theme: { id: 'classic', accent: '' }, buttons: {}, presses: {} });
  time += 2 * 3600000;
  let seen = disk();
  let page = (await call(parts.native, copiesUrl)).j;
  ok(
    page.now === time && page.up >= 0 && page.revision === kept().revision && page.copies.length === 4 && page.unreadable === 1,
    'the page has the time, the revision and how many copies cannot be read'
  );
  const bad = fs.readdirSync(dir).find(f => fs.readFileSync(path.join(dir, f), 'utf8') === '{"version":1,');
  ok((await compare(parseInt(bad, 10))).error === 'unreadable', 'a damaged copy cannot be compared');
  for (const id of ['1777809600001', '../profile', '', '__proto__'])
    ok((await compare(id)).error === 'gone', 'nor one that is gone: ' + id);
  ok(disk() === seen, 'looking changed nothing');
  const bar = editor.current().config.topbar;
  const steps = [
    [{ dock: ['news', 'film'] }, 'dock order'],
    [{ dock: ['news', secret, 'x'], hidden: ['a', 'b'] }, 'dock 3,hidden 2'],
    [{ hidden: ['b', 'a'] }, ''],
    [{ sort: 'usage', idle: '3', night: 'on', clock: 'auto' }, ''],
    [{ sort: 'alpha', idle: 'off' }, 'sort 1,idle 1'],
    [{ tiles: { film: { label: secret }, news: { icon: 'tv' } } }, 'tiles 2'],
    [{ easier: { contrast: 'strong', text: 'large' } }, 'easier 2'],
    [{ topbar: editors.SHOWN }, ''],
    [{ topbar: editors.SHOWN.slice(1) }, 'topbar 1'],
    [{ topbar: editors.SHOWN.slice(1).reverse() }, 'topbar order'],
    [{ theme: { id: 'lin', accent: '' } }, 'theme 1'],
    [{ dashboard: { on: false } }, ''],
    [{ dashboard: { on: true, widgets: [{ kind: 'clock', x: 0, y: 0, w: 1, h: 1 }] } }, 'dashboard 2'],
    [{ liveTv: !conf.options().liveTv }, 'liveTv 1'],
  ];
  ok(!bar, 'no buttons were chosen yet');
  for (const [change, wanted] of steps) {
    // one copy a step, as a restore makes it
    time += 2 * 3600000;
    const r = await set(change);
    const at = backup.list()[0].id;
    seen = disk();
    const c = await call(parts.native, copiesUrl + '?id=' + at);
    ok(
      r.ok && c.j.at === +at && told(c.j) === wanted,
      'would change: ' + (wanted || 'nothing') + (told(c.j) === wanted ? '' : ', not ' + told(c.j))
    );
    ok(!c.out.includes(secret) && disk() === seen, 'without what is in it, and nothing is written');
  }
  // the remote's buttons, and a setting of a newer Home. What phones see of the private details never comes back, so nothing is said of it
  time += 2 * 3600000;
  backup.take('edit', true);
  let one = backup.list()[0].id;
  taught['105'] = 'film';
  twice['105'] = { double: 'film' };
  const newer = Object.assign({}, kept(), { revision: kept().revision + 1 });
  newer.config = Object.assign({}, newer.config, { [secret]: 1, maskPreview: 'on' });
  await call(parts.native, '/api/native/profile', 'POST', { profile: newer, base: kept() });
  one = await call(parts.native, copiesUrl + '?id=' + one);
  ok(told(one.j) === 'buttons 1,presses 1,other 1' && !one.out.includes(secret), 'buttons, presses, and what this version does not know');
  // what it says is what a restore does
  const sums = () => {
    const c = editor.current();
    return editors.KEYS.filter(k => k !== 'theme').map(k => JSON.stringify(editors.sorted(c.config[k])));
  };
  for (const c of backup.list().slice(0, 2)) {
    const names = (await compare(c.id)).changes.map(x => x.key);
    const [a, raw] = [sums(), JSON.stringify(editors.sorted(kept().config))];
    r = await backup.back(c.id);
    const b = sums();
    const moved = editors.KEYS.filter(k => k !== 'theme').filter((k, i) => a[i] !== b[i]);
    ok(
      r.ok && moved.every(k => names.indexOf(k) >= 0 || /^(sort|idle|night|clock|topbar|dashboard|hidden)$/.test(k)),
      'nothing else changes: ' + moved
    );
    ok(!(await compare(c.id)).changes.length, 'and then the copy is as the settings are');
    if (names.length)
      ok(raw !== JSON.stringify(editors.sorted(kept().config)) || /buttons|presses|liveTv/.test(names.join()), 'and it did change');
  }
  // a copy whose groups are empty or something else: those stay as they are
  for (const bad of [null, 5, 'x', []]) {
    const id = String(Date.now() + 5000),
      before = JSON.stringify(editor.current().config.buttons),
      copy = JSON.parse(fs.readFileSync(path.join(dir, backup.list()[0].id + '.json'), 'utf8'));
    fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify(Object.assign(copy, { buttons: bad, presses: bad, liveTv: bad })));
    const said = backup.compare(id),
      done = await backup.back(id).catch(e => ({ error: e.message }));
    ok(
      !said.error && done.ok && JSON.stringify(editor.current().config.buttons) === before,
      'a copy with ' + JSON.stringify(bad) + ' for the buttons goes back without them (' + (said.error || done.error || 'ok') + ')'
    );
  }
  // no copies yet, and a disk that does not say
  const list = fs.readdirSync;
  fs.readdirSync = () => {
    throw Object.assign(new Error('disk'), { code: 'EIO' });
  };
  page = (await call(parts.native, copiesUrl)).j;
  fs.readdirSync = list;
  ok(page.copies === null && page.now === time, 'a disk that cannot read is not "no copies"');
  fs.renameSync(dir, dir + '2');
  page = (await call(parts.native, copiesUrl)).j;
  ok(page.copies.length === 0 && page.unreadable === 0 && !fs.existsSync(dir), 'no copies yet, and no folder is made for it');
  fs.renameSync(dir + '2', dir);

  // no room: a restore does not start without its copy
  const at = JSON.stringify(kept());
  const write = fs.writeFileSync;
  fs.writeFileSync = () => {
    throw Object.assign(new Error('full'), { code: 'ENOSPC' });
  };
  r = await backup.save({ base: editor.current().config, config: { dock: ['x'] }, restore: true }, 'iPhone');
  const r2 = await backup.back(backup.list()[0].id);
  fs.writeFileSync = write;
  ok(r.error === 'copy' && r2.error === 'copy' && JSON.stringify(kept()) === at, 'without room for a copy nothing is replaced');

  // clocks that are wrong. Every copy that is made can be seen, and used, and says no time that nobody knew
  const wipe = () => fs.readdirSync(dir).forEach(f => fs.unlinkSync(path.join(dir, f)));
  const ids = () =>
    backup
      .list()
      .map(c => c.id + ':' + c.at)
      .join();
  const quiet = console.log;
  for (const early of [0, 5000, 999999999]) {
    wipe();
    time = early;
    const id = backup.take('edit', true);
    ok(
      id && ids() === id + ':0' && backup.about().unreadable === 0 && backup.compare(id).at === 0,
      'a clock at ' + early + ': the copy is there, without a made-up time'
    );
    ok(backup.take('edit') === id && backup.list().length === 1, 'and serves the next change as well');
  }
  await set({ dock: ['film'] });
  time = 7000;
  const start = JSON.stringify(kept().config);
  const first = backup.take('edit', true);
  await set({ dock: ['news'] });
  r = await backup.back(first);
  ok(r.ok && JSON.stringify(kept().config) === start, 'it can be gone back to');
  const years = Date.UTC(2026, 4, 3);
  wipe();
  time = years;
  const real = backup.take('edit', true);
  time = 5000; // the clock starts again near zero: the order stays, the time is not known
  const behind = backup.take('edit');
  ok(+behind === years + 1 && ids() === behind + ':0,' + real + ':' + years, 'a clock that went back: a newer copy, without a time');
  time = years + 60000;
  const right = backup.take('edit', true);
  ok(ids().indexOf(right + ':' + time) === 0 && backup.list().length === 3, 'and once the clock is right its time counts again');

  // which there are, from one look at the folder: files come, go and break while somebody reads
  wipe();
  for (let i = 0; i < 3; i++) backup.take('edit', true);
  const three = backup.list().map(c => c.id);
  const reads = fs.readFileSync;
  let looks = 0;
  fs.readdirSync = (...a) => (looks++, list(...a));
  fs.readFileSync = (f, ...a) => {
    if (String(f).endsWith(three[0] + '.json') && fs.existsSync(f)) fs.unlinkSync(f); // gone between the list and the look
    if (String(f).endsWith(three[1] + '.json')) throw Object.assign(new Error('disk'), { code: 'EIO' });
    return reads(f, ...a);
  };
  page = backup.about();
  fs.readFileSync = reads;
  fs.readdirSync = list;
  ok(
    looks === 1 && page.copies.length === 1 && page.unreadable === 1,
    'one that goes meanwhile is not counted, one that cannot be read is'
  );
  for (const f of ['5.json', '77.json.tmp', '12345678901234567890.json', '1777809600000.json.damaged', 'x.json'])
    fs.writeFileSync(path.join(dir, f), 'something else');
  page = backup.about();
  ok(page.copies.length === 2 && page.unreadable === 0, 'files that are no copies are neither offered nor counted');

  // a folder that does not say what it has: nothing is made, removed or replaced, and nobody is told "none"
  const whole = list(dir).join();
  fs.readdirSync = () => {
    throw Object.assign(new Error('disk'), { code: 'EIO' });
  };
  console.log = () => {};
  const none = [backup.take('edit', true), backup.list(), (await set({ dock: ['other'] })).error, backup.about()];
  console.log = quiet;
  fs.readdirSync = list;
  ok(
    none[0] === '' && none[1] === null && none[2] === 'copy' && JSON.stringify(none[3]) === '{"copies":null}' && list(dir).join() === whole,
    'a folder that cannot be read: no copy, no change, and it says so'
  );

  // a write that fails leaves the copies there were; the sixth takes the oldest away only when it is there itself
  wipe();
  for (let i = 0; i < 5; i++) backup.take('edit', true);
  const five = backup.list().map(c => c.id);
  const move = fs.renameSync;
  fs.renameSync = () => {
    throw Object.assign(new Error('disk'), { code: 'EIO' });
  };
  console.log = () => {};
  const failed = backup.take('edit', true);
  console.log = quiet;
  fs.renameSync = move;
  ok(
    failed === '' &&
      backup
        .list()
        .map(c => c.id)
        .join() === five.join(),
    'a copy that could not be written takes none away'
  );
  const sixth = backup.take('edit', true);
  ok(
    backup
      .list()
      .map(c => c.id)
      .join() === [sixth].concat(five).slice(0, 5).join(),
    'one that was, only the oldest'
  );
});
