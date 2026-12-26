// What uninstall.sh looks at while it removes the service (helper/removal.js), on made-up files.
const fs = require('fs'),
  path = require('path');
const { ok, run, tmp, req } = require('./lib');
const { everywhere, put, rm, tree } = require('./faults');

run(async () => {
  const removal = req('removal'),
    home = req('home');

  // ---- the app the TV opens after a restart ----
  const dir = path.join(tmp, 'preferences'),
    file = path.join(dir, 'last.json');
  fs.mkdirSync(dir);
  const last = text => {
    fs.writeFileSync(file, text, { mode: 0o640 });
    fs.chmodSync(file, 0o640);
    const at = fs.statSync(file).ino,
      said = removal.lastApp(file),
      now = fs.readFileSync(file, 'utf8');
    return { said, now, same: now === text && fs.statSync(file).ino === at, mode: fs.statSync(file).mode & 0o777 };
  };
  for (const id of home.BUNDLED) {
    const r = last('{ "at": 5, "lastAppId": "' + id + '", "more": {"cleanyourtv": [1, "é"]} }\n');
    const o = JSON.parse(r.now);
    ok(
      r.said === 'changed' && o.lastAppId === 'com.webos.app.home' && o.at === 5 && o.more.cleanyourtv[1] === 'é' && r.mode === 0o640,
      id + ' is replaced by LG’s Home; the other fields and the mode stay'
    );
  }
  const others = [
    'com.cleanyourtv.calm',
    'com.cleanyourtv.calm.native',
    'com.cleanyourtv.live',
    'com.cleanyourtv.manager.other',
    'org.cleanyourtv',
    'com.ecklf.luma',
    '',
  ].map(id => JSON.stringify({ lastAppId: id, was: 'com.cleanyourtv.manager' }));
  others.push('{"lastAppId":["com.cleanyourtv.manager"]}', '["com.cleanyourtv.manager"]', '"com.cleanyourtv.manager"', 'null', '{}');
  ok(
    others.every(t => {
      const r = last(t);
      return r.said === 'other' && r.same;
    }),
    'every other app, also one with a similar name, and every other form stay byte for byte'
  );
  ok(
    ['{"lastAppId":"com.cleanyourtv.manager"', '', 'com.cleanyourtv.manager'].every(t => {
      const r = last(t);
      return r.said === 'unreadable' && r.same;
    }),
    'nor is a file touched that cannot be read'
  );
  const ours = '{"lastAppId":"com.cleanyourtv.manager","keep":1}';
  let bad = 0;
  const { n } = everywhere(
    () => fs.writeFileSync(file, ours),
    () => removal.lastApp(file),
    (r, at, how) => {
      const now = JSON.parse(fs.readFileSync(file, 'utf8'));
      const whole = now.keep === 1 && home.BUNDLED.concat(home.STOCK).indexOf(now.lastAppId) >= 0;
      // said only when it is true. What the next try finds is not in its way
      if (!whole || (r.value === 'changed') !== (!r.error && now.lastAppId === home.STOCK)) bad++;
      if (['changed', 'other'].indexOf(removal.lastApp(file)) < 0 || JSON.parse(fs.readFileSync(file, 'utf8')).lastAppId !== home.STOCK)
        bad++;
      if (fs.readdirSync(dir).join() !== 'last.json') bad++;
    }
  );
  ok(n > 8 && !bad, n + ' failed writes and power cuts: the old file or the new one, never half, and the next try does it');
  const link = path.join(tmp, 'link.json');
  fs.writeFileSync(file, ours);
  fs.symlinkSync(file, link);
  ok(
    removal.lastApp(link) === 'changed' && fs.lstatSync(link).isSymbolicLink() && JSON.parse(fs.readFileSync(file, 'utf8')).keep === 1,
    'a link stays a link'
  );
  fs.unlinkSync(file);
  ok(removal.lastApp(file) === 'none' && removal.lastApp(link) === 'none' && !fs.existsSync(file), 'without the file none is made');

  // ---- is an app there? The TV's list and its answer about this app have to agree, and a no has to be how this TV says "no such app"
  const apps = path.join(tmp, 'apps'),
    id = 'com.cleanyourtv.manager';
  put(apps, id + '/appinfo.json', '{}');
  const stock = { id: 'com.webos.app.home' };
  const list = (...ids) => ({ returnValue: true, apps: [stock].concat(ids.map(x => ({ id: x }))) });
  const info = x => ({ returnValue: true, appInfo: { id: x } }),
    yes = info(id),
    error = (errorText, errorCode) => ({ returnValue: false, errorCode: errorCode === undefined ? '-1' : errorCode, errorText }),
    no = error('not found');
  const text = replies => replies.map(x => (typeof x === 'string' ? x : JSON.stringify(x, null, 4))).join('\n\n=====\n');
  // none: what the TV says to an app that never existed, home: to LG's Home
  const state = (all, one, where, none, home) =>
    removal.appState(text([all, one, none === undefined ? one : none, home === undefined ? info(stock.id) : home]), id, where || apps);
  const nowhere = path.join(tmp, 'none');
  ok(
    state(list(id), yes) === 'installed' && state(list(), yes) === 'installed' && state(list(id), no) === 'installed',
    'one yes is enough'
  );
  ok(state(list(), no) === 'files', 'the TV does not know it, its folder is still there');
  ok(state(list('com.cleanyourtv.manager.other'), no, nowhere) === 'absent', 'neither known nor there, whatever has a similar name');
  // the words of the TV do not matter, only that it says the same to an app that never existed
  const unknownWords = x => error('E17: ' + x + ' ?', 17);
  ok(
    state(list(), unknownWords(id), apps, unknownWords(removal.NOBODY)) === 'files' &&
      state(list(), { returnValue: false }, apps) === 'files',
    'a no in words nobody has seen counts when the TV says it to an app that never existed too'
  );
  const unclear = [
    ['', ''],
    [list(), ''],
    ['', no],
    [{ returnValue: false, errorText: 'busy' }, no],
    [{ returnValue: true, apps: [] }, no],
    [{ returnValue: true, apps: [{ id: 'other' }] }, no],
    [{ returnValue: true }, no],
    [{ apps: [stock] }, no],
    [{ returnValue: true, apps: [stock, null] }, no],
    [{ returnValue: true, apps: [stock, { title: 'no id' }] }, no],
    [{ returnValue: true, apps: [stock, { id: 7 }] }, no],
    [list(), {}],
    [list(), '{"returnValue": fal'],
    [list(), { returnValue: 'false' }],
    ['null', 'null'],
    [[stock], no],
    // about another app
    [list(), info('com.cleanyourtv.picker')],
    [list(id), info('com.cleanyourtv.picker')],
    [list(id), ''],
    // a no for another reason, with everything else as it should be
    [list(), error('Permission denied'), apps, no],
    [list(), error('Service busy', -2), apps, no],
    [list(), error('timed out'), apps, no],
    [list(), error('E17', 17), apps, no],
    [list(), error('not found', 5), apps, no],
    // the same reason for every app, LG's Home too
    ...['Permission denied', 'busy', 'Timeout', 'E17'].map(t => [list(), error(t), apps, error(t), error(t)]),
    [list(), no, apps, no, ''],
    [list(), no, apps, no, info(id)],
    [list(), no, apps, ''],
    [list(), no, apps, info(removal.NOBODY)],
    // Home answers again, but these words never mean that there is no such app
    ...['Permission denied', 'Not permitted', 'The service is busy', 'Request timed out', 'time-out', 'temporarily unavailable'].map(t => [
      list(),
      error(t),
    ]),
  ];
  const wrongly = unclear.filter(x => state.apply(null, x) !== 'unknown');
  ok(
    !wrongly.length,
    unclear.length + ' answers that are missing, cut off, refused or not about it: unknown, never absent' + JSON.stringify(wrongly)
  );
  ok(
    removal.appState(text([list(), no, no, info(stock.id)]).replace('=====', ''), id, apps) === 'unknown' &&
      removal.appState(text([list(), no]), id, apps) === 'unknown',
    'nor do answers that cannot be told apart, or without the two others, say anything'
  );
  // the way out: removed by hand, on a TV that never says no as it should
  const box0 = path.join(tmp, 'by-hand', 'applications');
  fs.mkdirSync(path.join(tmp, 'by-hand'));
  ok(
    [error('Permission denied'), '', error('E17', 17)].every(x => state(list(), x, box0, no, '') === 'absent') &&
      state('', error('busy'), box0) === 'unknown' &&
      state(list(id), '', box0) === 'unknown' &&
      state(list(), yes, box0) === 'installed',
    'not in the list and nothing of it on the disk: absent, whatever the other answer is, unless that is a yes'
  );
  put(path.join(tmp, 'by-hand', 'packages'), id + '/x', 'x');
  ok(state(list(), error('Permission denied'), box0, no) === 'unknown', 'not while its package is still there');
  fs.writeFileSync(path.join(tmp, 'a-file'), '');
  ok(state(list(), no, path.join(tmp, 'a-file')) === 'unknown', 'a folder that cannot be looked at is not an absent one');
  ok(
    ['{"returnValue": true}', '{"returnValue":false,"errorCode":-5}', '', '{"returnValue": tr', '{"returnValue":"true"}', '[]']
      .map(removal.removeReply)
      .join() === 'accepted,refused,none,none,none,none',
    'the reply of the removal is only for the message'
  );

  // ---- a removal that keeps nothing: all of ours goes, and nothing beside it. The programs for another try are still there
  const box = path.join(tmp, 'box'),
    D = path.join(box, 'cleanyourtv');
  const beside = ['.keep', '.keep.old', '.keep.part', '.keep.new', '.removed'],
    others2 = ['cleanyourtv.keepsake/a', 'cleanyourtv.keep.partly', 'cleanyourtv-backup/config.json', 'cleanyourtv2/x', 'elsewhere/secret'];
  const make = () => {
    rm(box);
    for (const b of [''].concat(beside))
      for (const f of ['config.json', 'vpn/a.conf', 'native/guest.json']) put(D + b, f, 'made-up-private');
    put(box, 'cytv-keep/native/guest.json', 'made-up-private'); // of an old version
    for (const f of removal.PROGRAMS.concat('helper.js', 'config.json.damaged')) put(D, f, 'x');
    for (const f of others2) put(box, f, 'not ours');
    fs.symlinkSync(path.join(box, 'elsewhere'), path.join(D, 'link'));
  };
  const isOurs = f => !others2.some(o => o === f || o.indexOf(f) === 0);
  const now = () => Object.keys(tree(box)).filter(isOurs);
  const goal = ['cleanyourtv/'].concat(removal.PROGRAMS.map(f => 'cleanyourtv/' + f)).sort();
  make();
  const mine = JSON.stringify(others2.map(f => tree(box)[f]));
  ok(
    !removal.clean(D).length && now().sort().join() === goal.join(),
    'every copy, the folder of before and all settings go; the programs stay'
  );
  let wrong = 0;
  const cuts = everywhere(
    make,
    () => removal.clean(D),
    (r, at, how) => {
      const left = now().filter(f => goal.indexOf(f) < 0);
      if (!r.cut && (r.error ? !left.length : r.value.length > 0 !== left.length > 0)) wrong++; // it says so exactly when something is left
      if (removal.PROGRAMS.some(f => !fs.existsSync(path.join(D, f)))) wrong++;
      if (/^error/.test(how) && left.filter(f => !/\/$/.test(f)).length > 1) wrong++; // one refusal does not stop the others
      if (removal.clean(D).length || now().sort().join() !== goal.join()) wrong++;
      if (JSON.stringify(others2.map(f => tree(box)[f])) !== mine) wrong++;
    }
  );
  ok(cuts.n > 100 && !wrong, cuts.n + ' refusals and power cuts: said exactly when something is left, and the next try finishes');

  // ---- what the manager shows before a removal: from the lists of retain.js, and only reading
  {
    const retain = req('retain'),
      D = path.join(tmp, 'before', 'cleanyourtv'),
      dirs = [path.join(tmp, 'before', 'apps'), path.join(tmp, 'before', 'system')],
      choice = path.join(tmp, 'before', 'home'),
      see = () => removal.preview(D, choice, dirs[0], dirs[1]),
      kind = (p, id) => p.kinds.filter(k => k.id === id)[0],
      app = (dir, id) => put(path.join(dir, id), 'appinfo.json', JSON.stringify({ id }));
    const places = [].concat(...removal.KINDS.map(k => k[1]));
    const missing = retain.FILES.concat(
      retain.FOLDERS.map(f => f[0] + '/'),
      retain.NOT_KEPT.map(k => 'config.json:' + k)
    ).filter(name => !places.some(p => p === name || (/:/.test(name) && p.indexOf(name + '.') === 0)));
    ok(!missing.length, 'everything the lists of retain.js name has a name for the person' + (missing.length ? ', not ' + missing : ''));

    put(D, 'config.json', JSON.stringify({ dock: [], voice: { llm: { key: 'made-up-private' } }, vpn: { on: false } }));
    put(D, 'native/copies/half.tmp', 'x');
    put(D, 'phone/devices.json', 'made-up-private');
    app(dirs[1], home.STOCK);
    app(dirs[0], home.CALM);
    const before = JSON.stringify(tree(path.join(tmp, 'before')));
    let p = see();
    ok(
      kind(p, 'voiceKeys').stays && kind(p, 'voiceKeys').there && !kind(p, 'devices').stays && kind(p, 'devices').there,
      'voice keys stay with the settings, paired devices do not'
    );
    ok(
      kind(p, 'vpn').there === false && kind(p, 'native').there === false && kind(p, 'usage').there === false,
      'what is not there is not announced, nor half a copy'
    );
    ok(p.home === 'lg' && !p.issue && !p.keepIssue && p.apps.join() === 'classic', "LG's Home opens when none is chosen");
    ok(
      !/made-up|cleanyourtv|\/|\.json/.test(JSON.stringify(p)) && JSON.stringify(tree(path.join(tmp, 'before'))) === before,
      'no value, path or id in the answer, and nothing changed'
    );
    put(path.dirname(choice), 'home', home.CALM);
    ok(see().home === 'unknown', 'a chosen Home without Home Chooser: nobody can tell');
    app(dirs[0], 'org.webosbrew.homechooser');
    ok(see().home === 'classic', 'the chosen Home');
    put(path.dirname(choice), 'home', 'own.home');
    ok(see().home === 'unknown' && !!see().issue, 'one that is not installed');
    app(dirs[0], 'own.home');
    ok(see().home === 'other', 'one we do not know is not named');
    // it is changed while we look
    const read = fs.readFileSync;
    let n = 0;
    fs.readFileSync = function (f) {
      return f === choice && ++n > 1 ? home.CALM : read.apply(fs, arguments);
    };
    p = see();
    fs.readFileSync = read;
    ok(p.home === 'unknown', 'a choice that changes meanwhile is not claimed');

    put(D, 'config.json', '{"dock": [');
    p = see();
    ok(kind(p, 'voiceKeys').there === null && /cannot be read/.test(p.keepIssue), 'damaged settings: not claimed, and they cannot be kept');
    put(D, 'config.json', '{}');
    fs.mkdirSync(D + '.removed');
    ok(/earlier removal/.test(see().keepIssue), 'nor after an earlier removal that was not finished');
    let refused = false;
    try {
      retain.keep(D);
    } catch (_) {
      refused = true;
    }
    fs.rmdirSync(D + '.removed');
    ok(refused && see().keepIssue === null && Object.keys(retain.keep(D).files).length === 1, 'as the copy itself decides');
  }
});
