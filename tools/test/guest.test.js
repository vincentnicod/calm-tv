// The Wi-Fi for guests (helper/guest.js): what is taken, who is told what, and when paired devices may not see the screen.
const fs = require('fs'),
  path = require('path');
const { ok, run, call, req, memoryConfig } = require('./lib');
run(async () => {
  let time = 1e6;
  const { checked } = req('guest');
  const good = { name: 'Visitors', password: 'made-up-pass', security: 'wpa', hidden: false };
  ok(
    typeof checked(good) === 'object' && checked(Object.assign({}, good, { extra: 1 })).extra === undefined,
    'a network is taken, and nothing else with it'
  );
  ok(
    ['', '   ', 'x'.repeat(33), 'é'.repeat(17), 'a\nb', 5, null].every(name => checked(Object.assign({}, good, { name })) === 'name'),
    'names no network can have'
  );
  ok(
    ['short', 'x'.repeat(64), 'café-café', 'tab\tinside', '', null].every(
      password => checked(Object.assign({}, good, { password })) === 'password'
    ),
    'passwords no network can have'
  );
  ok(checked(Object.assign({}, good, { password: 'a'.repeat(64) })).password.length === 64, 'a key of 64 digits');
  ok(checked({ name: 'Open', password: 'left-over', security: 'open' }).password === '', 'an open network keeps no password');

  const parts = {},
    conf = memoryConfig({ dock: ['a'] }),
    ctx = { config: conf, luna: async () => ({}), feature: n => parts[n] || null, now: () => time };
  parts.native = req('native').create(ctx);
  const { guest } = parts.native;
  const post = (path, b) => call(parts.native, path, 'POST', b);
  ok(
    (await post('/api/native/guest', { show: true })).j.error === 'none' && !parts.native.secret(),
    'nothing is shown before it is set up'
  );
  const said = JSON.stringify(guest.set(good));
  ok(/Visitors/.test(said) && !/made-up-pass/.test(said), 'the password is not repeated');
  const file = path.join(process.env.CYTV_DIR, 'native', 'guest.json');
  ok((fs.statSync(file).mode & 0o077) === 0, 'its file is for root only');
  ok(
    guest.set(Object.assign({}, good, { password: '', hidden: true })).ok && guest.show(true).password === 'made-up-pass',
    'an empty password keeps the one that is there'
  );
  ok(guest.set(Object.assign({}, good, { password: '', name: 'Other' })).error === 'guest-password', 'but not for another network');
  const everything = JSON.stringify([
    await req('editor').create(ctx).state(),
    req('backup').create(ctx).toFile(),
    (await call(parts.native, '/api/native/profile')).j,
    conf.get(),
  ]);
  ok(!/made-up-pass/.test(everything) && /guest Wi-Fi/.test(everything), 'it is in no settings, file or profile, and the file says so');
  ok((await call(parts.native, '/api/native/guest')).code === 404, 'it is not read by a mere visit');

  // the picture of the screen
  ok(parts.native.secret(), 'no picture of the screen while it is shown');
  guest.show(false);
  time += 1000;
  ok(parts.native.secret(), 'nor while one could still be on its way');
  time += 3000;
  ok(!parts.native.secret(), 'then again');
  guest.show(true);
  time += 119000;
  ok(parts.native.secret(), 'as long as Home shows it');
  time += 7000;
  ok(parts.native.secret(), 'elapsed time alone cannot confirm that a frozen screen is gone');
  guest.show(false);
  time += 3100;
  const preview = req('preview').create(
    Object.assign({}, ctx, { luna: async () => ({ returnValue: true, appId: 'com.cleanyourtv.calm.native' }) })
  );
  guest.show(true);
  ok((await preview.get({ id: '1', name: 'x' })).reason === 'private', 'the preview says that something private is on the screen');
  guest.show(false);
  const route = '/api/native/guest';
  const open = async () => (await post(route, { show: true, guarded: true })).j;
  const close = view => post(route, { show: false, view });
  const first = await open();
  ok(first.view && first.password === good.password, 'the active view has its own dismissal id');
  const marker = path.join(path.dirname(file), 'guest-view');
  ok(
    !/Visitors|made-up-pass/.test(fs.readFileSync(marker, 'utf8')) && !(fs.statSync(marker).mode & 0o077),
    'private marker has no credentials'
  );
  parts.native = req('native').create(ctx);
  let captures = 0,
    during;
  const screen = req('preview').create(
    Object.assign({}, ctx, {
      luna: async (uri, p) => {
        if (/getPowerState/.test(uri)) return { returnValue: true, state: 'Active' };
        if (/getForegroundAppInfo/.test(uri)) return { returnValue: true, appId: 'com.cleanyourtv.calm.native' };
        captures++;
        fs.writeFileSync(p.path, Buffer.from([0xff, 0xd8, 1, 2]));
        if (during) await during();
        return { returnValue: true };
      },
    })
  );
  const look = () => {
    time += 3100;
    return screen.get({ id: 'test', name: 'test' });
  };
  ok((await look()).reason === 'private' && !captures, 'restart with a visible QR code fails closed before capture');
  const second = await open();
  await close(first.view);
  ok((await look()).reason === 'private' && !captures, 'a stale dismissal cannot clear a later view');
  await close(second.view);
  ok(parts.native.secret() && !!(await look()).image, 'preview returns after dismissal and the grace period');
  during = async () => {
    const briefly = await open();
    await close(briefly.view);
    time += 4000;
  };
  ok((await look()).reason === 'private', 'even a completed reveal during a slow capture invalidates the result');
  during = null;
  ok(!!(await look()).image, 'a fresh capture works');
  fs.writeFileSync(marker, '');
  parts.native = req('native').create(ctx);
  ok((await look()).reason === 'private', 'damaged marker cannot grant preview');
  fs.mkdirSync(marker + '.tmp');
  const denied = await open();
  ok(denied.error && !denied.password && !denied.name, 'cannot reveal when the guard cannot be saved');
  fs.rmdirSync(marker + '.tmp');
  await close((await open()).view);
  ok((await look()).reason === 'private', 'another screen that came and went says nothing about the one that nobody knows');
  await close('unknown');
  ok(!!(await look()).image, 'until Home says that there is none');

  // ---- a Home that knows no ids, and one that does, in every order
  const older = async on => (await post(route, { show: on })).j;
  const shots = async () => {
    const was = captures,
      r = await look();
    return { image: !!r.image, taken: captures - was };
  };
  const covered = async () => {
    const r = await shots();
    return !r.image && !r.taken;
  };
  const free = async () => {
    const r = await shots();
    return r.image && r.taken === 1;
  };
  let a = await open();
  ok(await covered(), 'a new Home shows it: nothing is taken');
  await older(true);
  await older(false);
  time += 3001;
  ok(await covered(), 'an older one that comes and goes does not end the protection of the new one');
  await close(a.view);
  ok(await free(), 'its own dismissal does');
  await older(true);
  a = await open();
  await close(a.view);
  ok(await covered(), 'nor the other way round');
  await older(false);
  ok(parts.native.secret() && (await free()), 'after both, and the time for a late picture, there are pictures again');
  await older(true);
  ok((await covered()) && (await older(false)).ok && (await free()), 'an older Home alone works as before');
  a = await open();
  const b = await open();
  await close(a.view);
  ok(await covered(), 'two of the new kind: the late dismissal of the first leaves the second');
  await close(a.view);
  await close('0'.repeat(32));
  ok(await covered(), 'repeated and made-up dismissals do nothing');
  await close(b.view);
  ok(await free(), 'the second ends it');
  // the answer to the first is late: its dismissal comes while the second is on the screen, or after it
  a = await open();
  const c = await open();
  await close(c.view);
  ok(await covered(), 'and the other way round');
  await close(a.view);
  ok(await free(), 'whatever comes last');
  // ---- screens nobody closed: only Home, or a start of the TV, can say that they are gone
  const again = () => (parts.native = req('native').create(ctx));
  const hello = async () => (await call(parts.native, '/api/native')).j.guarded;
  ok((await hello()) === undefined, 'nothing to say while there is none');
  a = await open(); // and Home crashes
  time += 3600000;
  again();
  ok((await covered()) && (await hello()).join() === a.view, 'after a crash of Home and a restart of the service it is still protected');
  await close((await hello())[0]);
  ok((await hello()) === undefined && (await free()), 'the next Home reads which one it was, and ends it');
  const bootId = path.join(process.env.CYTV_PROC, 'sys/kernel/random/boot_id');
  const boots = id => {
    let d = process.env.CYTV_PROC;
    for (const n of ['sys', 'kernel', 'random']) if (!fs.existsSync((d = path.join(d, n)))) fs.mkdirSync(d);
    fs.writeFileSync(bootId, id + '\n');
    again();
  };
  a = await open(); // written without a boot id
  boots('first');
  ok(await covered(), 'a marker that does not say when it was is still good');
  await close(a.view);
  await open();
  again();
  ok(await covered(), 'nor does a restart of the service in the same start end it');
  boots('second');
  ok(await free(), 'after a new start of the TV no screen of before is left');
  // a dismissal that cannot be written down did not happen
  a = await open();
  fs.mkdirSync(marker + '.tmp');
  ok((await close(a.view)).j.error === 'private' && (await covered()), 'a failed dismissal says so, and the protection stays');
  fs.rmdirSync(marker + '.tmp');
  ok((await close(a.view)).j.ok && (await free()), 'the next one counts');
  // markers that do not say when they were written: of the version before, of an older Home, damaged, or not to be read at all
  const kinds = {
    'a bare id': ['a'.repeat(32), 'a'.repeat(32)],
    'an older Home': ['legacy', 'legacy'],
    'no start of the TV': [JSON.stringify({ boot: '', views: ['b'.repeat(32)] }), 'b'.repeat(32)],
    'a damaged one': ['{"views":[5]}', 'unknown'],
    'a folder in its place': [null, 'unknown'],
  };
  for (const kind of Object.keys(kinds)) {
    const [text, id] = kinds[kind];
    fs.unlinkSync(marker);
    if (text === null) fs.mkdirSync(marker);
    else fs.writeFileSync(marker, text);
    again();
    ok((await covered()) && (await hello()).join() === id, kind + ': protected');
    if (text === null) fs.rmdirSync(marker);
    again();
    if (text === null) continue;
    ok((await covered()) && (await hello()).join() === id, kind + ': also after another restart of the service');
    boots('after ' + kind);
    ok(await free(), kind + ': no longer after a start of the TV');
  }
  boots('second');
  // the clock of the TV is set in the last moments, one way and the other
  let runs = 0;
  ctx.steady = () => runs;
  again();
  for (const jump of [86400000, -86400000]) {
    await close((await open()).view);
    time += jump;
    ok(parts.native.secret(), 'a clock that is set does not end the last moments');
    runs += 3001;
    ok(!parts.native.secret(), 'nor make them longer');
  }
  delete ctx.steady;
  again();
  time += 86400000;
  // the clock is set back between the dismissal and a restart
  await close((await open()).view);
  time -= 86400000;
  again();
  time += 3001;
  ok(!parts.native.secret(), 'a clock that was set back does not make the last moments last a day');
  time += 86400000;
  for (let i = 0; i < 40; i++) a = await open();
  ok(a.error === 'private' && !a.password && (await hello()).length === 32, 'no more are given away than can be written down');
  for (const v of await hello()) await close(v);
  ok(await free(), 'and all of them can end');
  // the service starts again right after a dismissal, and the clock of the TV was set meanwhile: the end does not move
  runs = 5e6;
  ctx.steady = () => runs;
  boots('second');
  runs += 3001;
  const restarted = { captures: 0, frames: 0 };
  const viewers = [
    { id: 'one', name: 'one' },
    { id: 'two', name: 'two' },
  ];
  let watch;
  const service = () => {
    again();
    watch = req('preview').create(
      Object.assign({}, ctx, {
        luna: async (uri, p) => {
          if (/getPowerState/.test(uri)) return { returnValue: true, state: 'Active' };
          if (/getForegroundAppInfo/.test(uri)) return { returnValue: true, appId: 'com.cleanyourtv.calm.native' };
          restarted.captures++;
          fs.writeFileSync(p.path, Buffer.from([0xff, 0xd8, 1, 2]));
          if (during) await during();
          return { returnValue: true };
        },
      })
    );
  };
  const both = async () => {
    const before = Object.assign({}, restarted);
    for (const r of await Promise.all(viewers.map(v => watch.get(v)))) if (r.image) restarted.frames++;
    return restarted.captures - before.captures + ' ' + (restarted.frames - before.frames);
  };
  const pass = ms => ((runs += ms), (time += ms));
  for (const [what, jump] of [
    ['a day forward', 86400000],
    ['a day back', -86400000],
    ['not at all', 0],
  ]) {
    await close((await open()).view);
    pass(5);
    time += jump;
    service();
    const early = await both();
    pass(2900);
    service();
    const late = await both();
    pass(100);
    service();
    const after = await both();
    ok(
      [early, late, after].join() === '0 0,0 0,1 2',
      'the clock is set ' +
        what +
        ': two viewers get nothing for all of the last moments, also over two restarts, then one capture for both'
    );
  }
  // a second code in those moments, one that is only drawn over late, and a restart in the middle of a capture
  await close((await open()).view);
  const again3 = await open();
  runs += 86400000;
  service();
  ok((await both()) === '0 0', 'a second code in the last moments of the first stays covered for as long as it is there');
  await close(again3.view);
  runs += 3001;
  let kept = null;
  during = async () => {
    during = null;
    kept = parts.native;
    await close((await open()).view); // comes and goes while the picture is taken, and the service starts again
    service();
  };
  const old = watch;
  const [x, y] = await Promise.all(viewers.map(v => old.get(v)));
  ok(kept && !x.image && !y.image && (await both()) === '0 0', 'a picture under way at that time reaches nobody');
  runs += 3001;
  ok((await both()) === '1 2', 'and the next one is taken as usual');
  // markers that do not say when: the whole time once, and never for ever
  const ends = {
    'the format of before, a time of day long ago': 'closed:5',
    'the format of before, a day ahead': 'closed:' + (time + 86400000),
    'no end': JSON.stringify({ boot: 'second', views: [] }),
    'an end far away': JSON.stringify({ boot: 'second', views: [], until: runs * 9 }),
  };
  for (const kind of Object.keys(ends)) {
    fs.writeFileSync(marker, ends[kind]);
    again();
    runs += 2900;
    const covers = parts.native.secret();
    if (!/far|no end/.test(kind)) again();
    runs += 101;
    ok(covers && !parts.native.secret(), kind + ': protected for the last moments, and no longer');
  }
  await close((await open()).view);
  boots('third');
  ok(!parts.native.secret(), 'a start of the TV ends them at once');
  boots('');
  await close((await open()).view);
  runs += 1;
  again();
  runs += 2999;
  ok(parts.native.secret(), 'a TV that does not tell its starts: the whole time again, the clock may be another one');
  runs += 1;
  ok(!parts.native.secret(), 'and no longer');
  boots('second');
  runs += 3001;
  // what an earlier service left in the middle of a capture
  const pictureLeft = path.join(require('os').tmpdir(), 'cytv-' + 'c'.repeat(32) + '.jpg');
  fs.writeFileSync(pictureLeft, 'x');
  service();
  ok(!fs.existsSync(pictureLeft), 'a picture of the screen that a stopped service left is deleted');
  delete ctx.steady;
  again();
  time += 3001;

  // the picture is being taken when the code comes up
  during = open;
  const r = await shots();
  ok(
    r.taken === 1 && !r.image && fs.readdirSync(require('os').tmpdir()).every(n => !/^cytv-[0-9a-f]{32}\.jpg$/.test(n)),
    'that one is thrown away'
  );
  during = null;
  for (const v of await hello()) await close(v);
  ok(
    !/Visitors|made-up-pass/.test(fs.readFileSync(marker, 'utf8') + JSON.stringify([await hello(), denied])),
    'no name and no password in any of it'
  );

  fs.writeFileSync(file, '{"name":5}');
  ok(guest.about() === null && guest.show(true).error === 'none', 'a damaged file is no network');
  const unlink = fs.unlinkSync;
  try {
    fs.unlinkSync = () => {
      throw Object.assign(new Error('read only'), { code: 'EROFS' });
    };
    ok(guest.set(null).error === 'space', 'a failed deletion is never reported as removal');
  } finally {
    fs.unlinkSync = unlink;
  }
  guest.set(null);
  ok(!fs.existsSync(file), 'removed');
});
