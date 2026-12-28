// Editing the native Home's settings from a paired device (helper/editor.js): what is accepted, preview, and changes made on both sides.
const fs = require('fs'),
  path = require('path');
const { ok, run, call, req, memoryConfig, tmp } = require('./lib');
run(async () => {
  process.env.CALMTV_NATIVE_INFO = path.join(tmp, 'native.json');
  let time = 1e6;
  const taught = { 104: 'film' };
  const conf = memoryConfig({
    dock: ['film', 'news'],
    clock: '24',
    voice: { key: 'made-up-secret' },
    options: { liveTv: true, debloat: false },
  });
  const parts = {
    apps: { apps: async () => [{ id: 'film', title: 'Film' }, { id: 'news' }], phoneInputs: async () => [] },
    inputkey: {
      buttons: () => Object.assign({}, taught),
      setButtons: n => Object.keys(taught).forEach(k => (n[k] ? (taught[k] = n[k]) : delete taught[k])),
    },
    manager: { setOptions: async o => conf.update('manager', c => void Object.assign(c.options, o)) },
  };
  const ctx = { config: conf, luna: async () => ({ returnValue: true }), feature: n => parts[n] || null, now: () => time };
  parts.native = req('native').create(ctx);
  parts.theme = req('theme').create(ctx);
  const { create, merge, same } = req('editor');
  const editor = create(ctx);
  const lines = [],
    log = console.log;
  console.log = (...a) => (/^(ok|FAIL) /.test(String(a[0])) ? log(...a) : lines.push(a.join(' ')));

  let s = await editor.state();
  ok(
    s.revision === 0 && s.config.dock.join() === 'film,news' && s.config.liveTv === true,
    'before Home saved anything the service settings are shown'
  );
  ok(!/made-up-secret/.test(JSON.stringify(s)), 'no secret of the service is among them');
  ok(s.themes.some(t => t.id === 'lin') && s.config.buttons['104'] === 'film', 'themes and taught buttons are listed');

  // the pointer's button on the remote, before Home has settings of its own
  const file = path.join(process.env.CALMTV_DIR, 'native', 'profile.json');
  parts.native.pointer();
  let p = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(
    p.own === true && p.revision === 1 && p.config.pointer === 'off' && p.config.dock.join() === 'film,news',
    'the pointer can be switched off before anything was saved: it begins with the settings of Classic'
  );
  ok(!/made-up-secret|options|liveTv|buttons/.test(JSON.stringify(p)), 'without a secret or a setting of the service');
  fs.unlinkSync(file);

  const set = o => Object.assign({}, s.config, o);
  let r = await editor.save({ base: s.config, config: set({ dock: ['news', 'film'], theme: { id: 'lin', accent: '#4C8DFF' } }) }, 'iPhone');
  p = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(r.ok && r.revision === 1 && p.own === true && p.config.dock.join() === 'news,film', 'saved as the next profile of the native Home');
  ok(
    p.config.theme.id === 'lin' && p.config.theme.accent === '#4c8dff' && p.config.theme.prev.id === 'classic',
    'with the design before it, to go back to'
  );
  ok(!/made-up-secret|options/.test(JSON.stringify(p)), 'no secret and no option of the service in it');
  ok(conf.get().dock.join() === 'film,news', 'the settings of Classic did not change');
  ok(
    lines.some(l => /home settings: dock, theme changed from iPhone/.test(l)),
    'the change is written down by name only'
  );

  // what Home keeps for itself, and settings from a newer version, survive
  // as Home does it: with the settings its change began with
  const post = (profile, base) => call(parts.native, '/api/native/profile', 'POST', { profile, base: base || parts.native.profile() });
  await post(Object.assign({}, p, { revision: 2, memory: { lastPort: 3 }, config: Object.assign({}, p.config, { future: { x: 1 } }) }));
  s = await editor.state();
  r = await editor.save({ base: s.config, config: set({ sort: 'alpha' }) }, 'iPhone');
  p = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(r.revision === 3 && p.memory.lastPort === 3 && p.config.future.x === 1, 'unknown settings and Home’s own memory survive an edit');

  // only what Customise can set
  s = r;
  const bad = {
    dock: ['a', 5, null, 'b'],
    clock: 'x',
    idle: 'never',
    weather: 'http://example.test',
    tiles: { film: { label: ' Cinema ', icon: '../x' }, '../y': { label: 'x' } },
    topbar: [
      { label: 'Shell', app: 'some.app', params: { run: 'x' } },
      { label: 'Bad', action: 'rm' },
      { label: 'Find', icon: 'search', action: 'find' },
    ],
    pinnedInputs: [{ id: 'com.webos.app.hdmi2', label: 'Box' }, { id: 'evil' }],
    theme: { id: '../../x' },
    options: { debloat: true },
    voice: { key: 'x' },
    liveTv: 'yes',
    buttons: { 104: 'rm -rf', 999: 'film' },
  };
  const unmodified = fs.readFileSync(file, 'utf8');
  r = await editor.save({ base: s.config, config: bad }, 'iPhone');
  ok(r.error === 'invalid' && fs.readFileSync(file, 'utf8') === unmodified, 'a bad service group rejects the entire mixed edit');
  p = editor.checked(bad, s.config);
  ok(
    p.dock.join() === 'a,b' && p.tiles.film.label === 'Cinema' && !p.tiles.film.icon && Object.keys(p.tiles).length === 1,
    'every value is checked'
  );
  ok(
    p.topbar.length === 2 && !p.topbar[0].params && p.topbar[1].action === 'find',
    'a new button cannot carry parameters or unknown actions'
  );
  parts.actions = { names: () => [{ id: '0123456789ab', name: 'Evening' }], list: () => [] };
  const buttons = ['act.0123456789ab', 'act.ffffffffffff'].map(action => ({ label: 'Evening', icon: 'check', action }));
  p = editor.checked({ topbar: buttons }, {});
  ok(
    p.topbar.length === 1 && p.topbar[0].action === 'act.0123456789ab',
    'a named action can be a top button, one that is not there cannot'
  );
  ok(
    editor.checked({ topbar: buttons }, { topbar: buttons }).topbar.length === 2,
    'one that is there already is not lost when its action goes'
  );
  delete parts.actions;
  p = editor.checked(bad, s.config);
  ok(p.pinnedInputs.length === 1 && p.pinnedInputs[0].port === 2, 'only inputs can be pinned');
  ok(
    !p.voice && !p.options && conf.get().voice.key === 'made-up-secret' && conf.get().options.debloat === false,
    'nothing else of the service can be reached'
  );
  ok(!taught['999'] && Object.keys(taught).length <= 1, 'a button is only taught on the TV');

  // both sides
  taught['104'] = 'film';
  s = await editor.state();
  const tv = c => {
    const now = parts.native.profile();
    return post(Object.assign({}, now, { revision: now.revision + 1, config: Object.assign({}, now.config, c) }));
  };
  await tv({ clock: '12' });
  r = await editor.save({ base: s.config, config: set({ sort: 'usage' }) }, 'iPhone');
  ok(r.ok && r.config.clock === '12' && r.config.sort === 'usage', 'changes to different settings are merged');
  s = await editor.state();
  await tv({ dock: ['tv'], tiles: { film: { label: 'On the TV' } } });
  const mine = set({ dock: ['phone'], idle: '10' });
  r = await editor.save({ base: s.config, config: mine }, 'iPhone');
  ok(
    r.conflicts.join() === 'dock' && r.config.dock.join() === 'tv' && parts.native.profile().config.idle !== '10',
    'the same setting on both sides: nothing is saved, the device is asked'
  );
  r = await editor.save({ base: s.config, config: mine, prefer: { dock: 'theirs' } }, 'iPhone');
  ok(
    r.ok && r.config.dock.join() === 'tv' && r.config.idle === '10' && r.config.tiles.film.label === 'On the TV',
    'keep the TV’s, and the rest of mine'
  );
  s = await editor.state();
  await tv({ dock: ['tv2'], tiles: Object.assign({}, s.config.tiles, { news: { label: 'N' } }) });
  r = await editor.save(
    { base: s.config, config: set({ dock: ['phone'], tiles: { film: { icon: 'film' } } }), prefer: { dock: 'mine' } },
    'iPhone'
  );
  ok(
    r.ok && r.config.dock.join() === 'phone' && r.config.tiles.news.label === 'N' && r.config.tiles.film.icon === 'film',
    'or mine; names of different apps are merged'
  );

  // in the same moment: Home posts the revision the editor has just taken. The service may have been restarted in between
  s = await editor.state();
  const before = parts.native.profile();
  await editor.save({ base: s.config, config: set({ clock: '24', sort: 'alpha' }) }, 'iPhone');
  parts.native = req('native').create(ctx);
  const wish = more => Object.assign({}, before, { revision: before.revision + 1, config: Object.assign({}, before.config, more) });
  let race = await post(wish({ idle: 'off' }), before);
  let now = parts.native.profile();
  ok(
    race.j.merged === true && race.j.revision === before.revision + 2 && now.revision === race.j.revision,
    'Home is told that its change was joined'
  );
  ok(
    now.config.sort === 'alpha' && now.config.clock === '24' && now.config.idle === 'off' && same(race.j.profile, now),
    'both changes stay'
  );
  const files = () => ['profile.json', 'profile.json.previous'].map(n => fs.readFileSync(path.join(path.dirname(file), n), 'utf8')).join();
  let there = files();
  race = await post(now, before);
  ok(
    race.j.returnValue && race.j.revision === now.revision && files() === there,
    'the same settings again: no new revision, nothing is written'
  );

  race = await post(wish({ clock: 'auto', idle: 'off', night: 'off' }), before);
  ok(
    race.code === 409 &&
      race.j.conflicts.join() === 'clock' &&
      race.j.revision === now.revision &&
      same(race.j.profile, now) &&
      files() === there,
    'the same setting on both sides: named, and nothing is written'
  );
  parts.native = req('native').create(ctx);
  const choose = (clock, seen) =>
    call(parts.native, '/api/native/profile', 'POST', {
      profile: wish({ clock: 'auto', idle: 'off', night: 'off' }),
      base: before,
      prefer: { clock },
      seen,
    });
  ok((await choose('mine', now.revision - 1)).code === 409 && files() === there, 'an answer to an older question does not count');
  time += 10;
  const dir = path.join(path.dirname(file), 'copies'),
    copies = fs.existsSync(dir) ? fs.readdirSync(dir).length : 0;
  race = await choose('mine', now.revision);
  ok(
    race.j.revision === now.revision + 1 && parts.native.profile().config.clock === 'auto' && parts.native.profile().config.night === 'off',
    'Home’s own counts: written once, with the rest'
  );
  ok(fs.readdirSync(dir).length === copies + 1, 'what was decided against is among the earlier settings');
  now = parts.native.profile();
  there = files();
  race = await call(parts.native, '/api/native/profile', 'POST', {
    profile: Object.assign({}, before, { config: Object.assign({}, now.config, { clock: '12' }) }),
    base: { revision: before.revision, config: Object.assign({}, now.config, { clock: '24' }) },
    prefer: { clock: 'theirs' },
    seen: now.revision,
  });
  ok(
    race.j.returnValue && race.j.profile.config.clock === 'auto' && race.j.revision === now.revision && files() === there,
    'the kept one counts: no new revision'
  );

  // what Home only shows of Classic is not kept, and what is too large only together is not either
  ok(
    (await post(Object.assign({}, now, { own: undefined, config: { dock: ['classic'] } }), now)).code === 400 && files() === there,
    'settings that are not Home’s own are refused'
  );
  const wide = k => ({ [k]: 'x'.repeat(150 * 1024) });
  await post(Object.assign({}, now, { config: Object.assign(wide('one'), now.config) }), now);
  const half = files();
  race = await post(Object.assign({}, now, { config: Object.assign(wide('two'), now.config) }), now);
  ok(race.code === 413 && files() === half, 'two that fit, but not together: refused, and the kept ones stay');
  const large = parts.native.profile();
  await post(Object.assign({}, large, { config: now.config }), large);
  now = parts.native.profile();
  there = files();
  ok(!('one' in now.config), 'a setting that was taken away is gone');

  // without knowing what the change began with
  race = await call(parts.native, '/api/native/profile', 'POST', {
    profile: Object.assign({}, now, { revision: 99, config: { dock: ['x'], sort: 'alpha' } }),
  });
  ok(
    race.code === 409 && race.j.conflicts.indexOf('dock') >= 0 && race.j.conflicts.indexOf('sort') < 0 && files() === there,
    'no base: every difference is asked about, however high its revision'
  );
  race = await post(Object.assign({}, now, { memory: { lastPort: 2 } }), now);
  ok(
    race.j.revision === now.revision && parts.native.profile().memory.lastPort === 2,
    'what Home noticed by itself is kept without a new revision'
  );
  // a setting only a newer Home knows
  race = await post(Object.assign({}, now, { config: Object.assign({}, now.config, { future: { x: 2 }, later: 1 }) }), now);
  ok(
    race.j.returnValue && parts.native.profile().config.future.x === 2 && parts.native.profile().config.later === 1,
    'settings nobody here knows are kept as well'
  );
  // the power goes at any step of keeping it: there is always a whole file, the last one or the new one
  const rename = fs.renameSync;
  now = parts.native.profile();
  for (const step of [1, 2]) {
    let n = 0;
    fs.renameSync = (from, to) => {
      if (++n === step) throw new Error('the power is gone');
      rename(from, to);
    };
    race = await post(Object.assign({}, now, { config: Object.assign({}, now.config, { later: 5 }) }), now);
    fs.renameSync = rename;
    const left = JSON.parse(fs.readFileSync(file, 'utf8')),
      reply = (await call(parts.native, '/api/native/profile')).j;
    ok(
      race.code === 500 && same(left, now) && reply.older === false,
      'stopped at step ' + step + ': the last settings are whole, and not called damaged'
    );
  }
  // the last file is damaged
  fs.writeFileSync(file, '{"schemaVersion":1,"rev');
  race = await call(parts.native, '/api/native/profile');
  ok(race.j.older === true && race.j.profile.revision === now.revision, 'a damaged file: the one before it, and Home is told');
  await call(parts.native, '/api/native/profile', 'POST', {
    profile: Object.assign({}, now, { config: Object.assign({}, now.config, { clock: '12' }) }),
    base: race.j.profile,
  });

  // the service's own two settings
  s = await editor.state();
  r = await editor.save({ base: s.config, config: set({ liveTv: false, buttons: { 104: 'news' } }) }, 'iPhone');
  ok(
    conf.options().liveTv === false && taught['104'] === 'news' && r.revision === s.revision,
    'Live TV and the remote buttons, without a new profile'
  );

  // the preview goes to Home while it is in front, and is never kept
  const asked = JSON.stringify(parts.native.profile());
  ok(editor.preview({ dock: ['x'] }).error === 'front', 'no preview while Home is not in front');
  const fake = {
    setHeader() {},
    once() {},
    writeHead() {},
    end(t) {
      this.got = JSON.parse(t);
    },
  };
  time += 9000; // the news of the last save is too old by now
  await parts.native.handle({ url: '/api/native/wait' }, fake, '/api/native/wait');
  s = await editor.state();
  ok(s.front && editor.preview(set({ dock: ['x'], liveTv: false })).ok, 'a preview is handed to Home');
  ok(
    fake.got.preview.dock.join() === 'x' && fake.got.preview.clock === s.config.clock && !('liveTv' in fake.got.preview),
    'whole, without the service’s own settings'
  );
  ok(JSON.stringify(parts.native.profile()) === asked, 'and nothing is kept');
  time += 500;
  editor.preview(null);
  const next = Object.assign({}, fake, { got: null });
  await parts.native.handle({ url: '/api/native/wait' }, next, '/api/native/wait');
  ok(next.got && next.got.preview === null, 'the end of the preview arrives with the next request');
  time += 9000;
  ok(!parts.native.front(), 'a Home that stopped asking is not in front');

  const board = editor.checked({
    dashboard: {
      on: 1,
      extra: 'x',
      widgets: [{ kind: 'clock', x: 0, y: 9, w: 2, h: 1, z: 1 }, { kind: 'clock' }, { kind: '<b>' }, { kind: 'future' }, null, 3],
    },
    topbar: [
      { label: 'Dashboard', icon: 'grid', action: 'dashboard' },
      { label: 'x', icon: 'grid', action: 'unknown' },
    ],
  });
  ok(
    JSON.stringify(board.dashboard) === '{"on":false,"widgets":[{"kind":"clock","x":0,"w":2,"h":1},{"kind":"future"}]}',
    'the dashboard is checked'
  );
  ok(board.topbar.length === 1 && editor.checked({ dashboard: [] }).dashboard === undefined, 'its button is known');

  // twelve different buttons above the dock, as the TV has them: names, icons and parameters of their own, Live TV hidden now
  const bar = Array.from({ length: 12 }, (_, i) => ({ label: 'Own ' + i, icon: 'film', app: 'example.own' + i, params: { list: i } }));
  bar[2] = { label: 'Live TV', icon: 'tv', action: 'live' };
  const onTv = parts.native.profile().config;
  parts.native.edit(Object.assign({}, onTv, { topbar: bar }));
  const twelve = (await editor.state()).config;
  const publicBar = bar.map(b => {
    const button = Object.assign({}, b);
    delete button.params;
    return button;
  });
  ok(same(twelve.topbar, publicBar), 'all twelve buttons are shown without private launch arguments');
  const bars = () => JSON.stringify(parts.native.profile().config.topbar);
  const full = bars(),
    at = parts.native.profile().revision;
  const more = Object.assign({}, twelve, { topbar: bar.concat([{ label: 'Film', icon: 'grid', app: 'film' }]) });
  r = await editor.save({ base: twelve, config: more }, 'iPhone');
  ok(r.error === 'bar' && bars() === full && parts.native.profile().revision === at, 'a thirteenth is refused and nothing is cut off');
  r = await editor.save({ base: twelve, config: Object.assign({}, twelve, { sort: 'alpha' }) }, 'iPhone');
  ok(r.ok && bars() === full, 'another change leaves all twelve as they are');
  const swapped = bar.map((b, i) => (i === 5 ? { label: 'Dashboard', icon: 'grid', action: 'dashboard' } : b));
  r = await editor.save({ base: r.config, config: Object.assign({}, r.config, { topbar: swapped, dashboard: { on: true } }) }, 'iPhone');
  ok(r.ok && bars() === JSON.stringify(swapped), 'one that was replaced: the others keep their place, name, icon and parameters');
  r = await editor.save({ base: r.config, config: Object.assign({}, r.config, { topbar: [] }) }, 'iPhone');
  ok(r.ok && bars() === '[]', 'and every button can go');
  // An extra shortcut to the same app must not take the first one's private fields.
  const first = { label: 'Library', icon: 'film', app: 'film' };
  const second = { label: 'New', icon: 'film', app: 'film' };
  const later = Object.assign({}, first, { future: { custom: 42 } });
  parts.native.edit(Object.assign({}, onTv, { topbar: [later] }));
  const shown = (await editor.state()).config;
  const edited = Object.assign({}, shown, { topbar: [second, first] });
  r = await editor.save({ base: shown, config: edited }, 'iPhone');
  ok(r.ok && same(JSON.parse(bars()), [second, later]), 'an inserted shortcut leaves extra fields on the original button');
  parts.native.edit(onTv);

  const rev = parts.native.profile().revision;
  parts.native.pointer();
  ok(
    parts.native.profile().config.pointer === 'off' && parts.native.profile().revision === rev + 1,
    'a remote button turns the pointer on Home off'
  );
  ok(editor.checked({ pointer: 'gone' }).pointer === undefined && (await editor.state()).config.pointer === 'off', 'a device sees it');
  parts.native.pointer();
  ok(parts.native.profile().config.pointer === 'on', 'and on again');

  {
    // easier to see: only what is known here, and what the TV and a device each choose comes together
    const seen = x => JSON.stringify(editor.checked({ easier: x }).easier);
    ok(
      seen({ contrast: 'strong', focus: 'clear', text: 'large' }) === '{"contrast":"strong","focus":"clear","text":"large"}',
      'easier to see'
    );
    for (const x of [undefined, null, 'strong', 7, ['strong']]) ok(seen(x) === undefined, 'nothing for ' + JSON.stringify(x));
    ok(seen({ contrast: 'normal', text: true, other: 'x' }) === '{}', 'only what is known');
    const plain = parts.native.profile().config;
    parts.native.edit(Object.assign({}, plain, { easier: { contrast: 'strong', later: 1 } }));
    const before = (await editor.state()).config;
    ok(same(before.easier, { contrast: 'strong' }), 'a device sees what it can set');
    r = await editor.save({ base: before, config: Object.assign({}, before, { easier: { contrast: 'strong', text: 'large' } }) }, 'iPhone');
    ok(
      r.ok && same(parts.native.profile().config.easier, { contrast: 'strong', later: 1, text: 'large' }),
      'and leaves what a newer Home added'
    );
    const after = (await editor.state()).config;
    parts.native.edit(Object.assign({}, parts.native.profile().config, { easier: { contrast: 'strong', text: 'large', focus: 'clear' } }));
    r = await editor.save({ base: after, config: Object.assign({}, after, { easier: { contrast: 'strong' } }) }, 'iPhone');
    ok(
      r.ok && same(parts.native.profile().config.easier, { contrast: 'strong', focus: 'clear' }),
      'two choices of two people are no conflict'
    );
    const none = (await editor.state()).config;
    const normal = Object.assign({}, none);
    delete normal.easier;
    r = await editor.save({ base: none, config: normal }, 'iPhone');
    ok(r.ok && !Object.keys(parts.native.profile().config.easier || {}).length, 'all back to normal');
    parts.native.edit(plain);
  }

  const m = merge({ dock: [1] }, { dock: [1] }, { other: 1 }, 'mine');
  ok(!('dock' in m.config) && m.config.other === 1 && !m.conflicts.length, 'a setting the TV removed stays removed');

  // UTF-8 bytes, with a separate allowance for the baseline of a three-way merge.
  const limit = 256 * 1024;
  const original = parts.native.profile();
  const sized = Object.assign({}, original, {
    revision: original.revision + 1,
    config: Object.assign({}, original.config, { future: 'é' }),
  });
  sized.config.future += 'x'.repeat(limit - Buffer.byteLength(JSON.stringify(sized)));
  const boundary = await post(sized, original);
  ok(
    boundary.code === 200 && fs.statSync(file).size === limit && parts.native.profile().config.future === sized.config.future,
    'the exact byte limit is writable and readable'
  );
  const unchanged = files();
  const larger = Object.assign({}, sized, { config: Object.assign({}, sized.config, { future: sized.config.future + 'x' }) });
  ok((await post(larger, sized)).code === 413 && files() === unchanged, 'one byte over leaves both files unchanged');
  ok((await post(sized, larger)).code === 413 && files() === unchanged, 'an oversized baseline is refused independently');
  fs.appendFileSync(file, ' ');
  ok(parts.native.profile().revision === original.revision, 'an oversized file on disk falls back to the last good profile');
});
