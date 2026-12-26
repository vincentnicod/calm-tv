// The manager's options and keys (manager.js, inputkey.js, config.js): what is stored, what is logged, and how the Input key follows.
const fs = require('fs'),
  path = require('path'),
  EventEmitter = require('events');
const { ok, call, req, run, memoryConfig } = require('./lib');
const config = req('config');

run(async () => {
  const lines = [];
  const conf = config.memory({}, l => lines.push(l));
  let ensured = 0,
    keyOn = null,
    mode = 'overlay',
    synced = 0;
  const inputkey = {
    mode: () => (conf.get().picker || {}).mode || mode,
    on: () => conf.options().inputKey && mode !== 'released',
    syncMode: () => synced++,
    pickerShownAt: () => 0,
  };
  const features = { inputkey };
  const m = req('manager').create({
    version: '1.6.0',
    config: conf,
    luna: async () => ({}),
    feature: n => features[n] || null,
    inputhook: {
      status: () => ({}),
      ensure(on) {
        ensured++;
        keyOn = on;
      },
      learnState: () => ({ state: 'got', name: 'guide', code: '362' }),
      markSaved() {},
      startLearn() {},
    },
  });
  const ask = (act, method, body) => call(m, '/api/manager/' + act, method, body);

  const home = req('home'),
    exec = req('exec'),
    removal = req('removal'),
    updates = req('updates');
  const { detached } = exec,
    { removalIssue } = home,
    { keepIssue } = removal,
    { create } = updates;
  const removals = [];
  let child = null;
  // what a removal is asked with, and how many were started by it
  const remove = async (how, body, to) => {
    const before = removals.length,
      r = await call(to || m, '/api/manager/' + how, 'POST', body);
    return { code: r.code, error: (r.j || {}).error || '', started: removals.slice(before) };
  };
  const seen = async () => (await ask('removal', 'GET')).j;
  const everything = /^sleep 1; sh \S+\/uninstall\.sh >>\S+cytv-setup\.log 2>&1$/,
    keeping = /^sleep 1; sh \S+\/uninstall\.sh --keep-config >>\S+cytv-setup\.log 2>&1$/;
  const only = (r, how) => r.code === 200 && r.started.length === 1 && how.test(r.started[0]);
  const none = (r, code, why) => r.code === code && why.test(r.error) && !r.started.length;
  try {
    const record = script => {
      removals.push(script);
      child = Object.assign(new EventEmitter(), { pid: 4711 });
      return child;
    };
    exec.detached = record;
    home.removalIssue = () => 'Select an installed Home first';
    ok(none(await remove('uninstall', {}), 409, /installed Home/), 'no removal scheduled when Home would be lost');
    home.removalIssue = () => null;
    ok(only(await remove('uninstall', {}), everything), 'the page of an older manager can remove everything, without a comparison');

    // one at a time: from the request until the uninstaller has ended
    const now = await seen();
    ok(now.running === true && /already running/.test(now.issue) && now.id === '', 'while it runs the comparison says so');
    let r = await Promise.all([
      remove('uninstall', {}),
      remove('uninstall', { seen: now.id }),
      remove('uninstall-keep', { seen: now.id }),
      remove('uninstall-keep', {}),
    ]);
    ok(
      r.every(x => none(x, 409, /already running/)),
      'a second one is refused, whatever it wants to keep'
    );
    r = await remove('update-service', { version: '9.9.9' });
    ok(none(r, 409, /already running/), 'nor does an update start');
    child.emit('exit', 1);
    const { id, running, issue } = await seen();
    ok(!running && !issue && /^[0-9a-f]{16}$/.test(id), 'one that gave up makes room for another try');
    removals.length = 0;
    const two = await Promise.all([remove('uninstall-keep', { seen: id }), remove('uninstall', { seen: id })]);
    ok(
      two[0].code === 200 && two[1].code === 409 && removals.length === 1 && keeping.test(removals[0]),
      'two at the same moment with different wishes: the first one, and its option'
    );
    child.emit('exit', 0);
    exec.detached = () => {
      child = new EventEmitter(); // a process that could not be made has no number, and says so later
      return child;
    };
    r = await remove('uninstall', {});
    child.emit('error', new Error('EAGAIN'));
    ok(none(r, 409, /could not be started/) && !(await seen()).running, 'a failed start is said and leaves no claim');
    exec.detached = record;

    // the settings can be kept: a request of its own, which a service from before it does not know
    removal.keepIssue = () => 'cannot be kept';
    ok(none(await remove('uninstall-keep', { seen: (await seen()).id }), 409, /cannot be kept/), 'settings that cannot be kept stop it');
    ok(only(await remove('uninstall', { seen: (await seen()).id }), everything), 'removing everything does not ask for that');
    child.emit('exit', 1);
    removal.keepIssue = () => null;
    for (const keep of [true, 'yes', 1, null, ''])
      ok(none(await remove('uninstall', { keep }), 400, /Nothing was removed/), 'the old request with keep ' + JSON.stringify(keep));
    ok(only(await remove('uninstall', { keep: false }), everything), 'a clear no to keeping removes everything');
    child.emit('exit', 1);

    // only what was seen counts
    const file = path.join(process.env.CYTV_DIR, 'usage.json'),
      was = (await seen()).id;
    fs.writeFileSync(file, '{}');
    for (const how of ['uninstall', 'uninstall-keep'])
      ok(none(await remove(how, { seen: was }), 409, /has changed/), how + ': what is there changed after the comparison');
    ok(none(await remove('uninstall-keep', {}), 409, /has changed/), 'keeping needs a comparison');
    fs.unlinkSync(file);
    ok((await seen()).id === was, 'the same things there: the same id');
    ok(only(await remove('uninstall-keep', { seen: was }), keeping), 'keeping them is the option of the script');
    child.emit('exit', 1);

    updates.create = c => Object.assign(create(c), { busy: () => true });
    const second = req('manager').create({ config: memoryConfig({ options: {} }), feature: () => null, luna: async () => ({}) });
    ok(none(await remove('uninstall', {}, second), 409, /update is running/), 'nor is one started during an update');
  } finally {
    exec.detached = detached;
    updates.create = create;
    home.removalIssue = removalIssue;
    removal.keepIssue = keepIssue;
  }

  let r = await ask('status', 'GET');
  ok(
    r.j.options.liveTv === true && r.j.options.inputKey === true && r.j.options.debloat === true && r.j.keys.guide === '',
    'options are on by default and no Guide key is learned'
  );
  r = await ask('options', 'POST', { liveTv: false });
  ok(
    r.j.options.liveTv === false && conf.get().options.liveTv === false && ensured > 0,
    'switching Live TV off is stored and refreshes the key binds'
  );
  ok(
    lines.some(l => /options\.liveTv true -> false \(manager\)/.test(l)),
    'the change is logged with its source: ' + lines.join(' | ')
  );
  r = await ask('options', 'POST', { liveTv: 'no' });
  ok(r.j.options.liveTv === false, 'only a boolean changes an option');
  r = await ask('options', 'POST', { inputKey: false });
  ok(r.j.options.inputKey === false && r.j.options.liveTv === false, 'one option does not reset another');

  r = await ask('options', 'POST', { pickerMode: 'overlay' });
  ok(
    r.j.picker.mode === 'overlay' && conf.get().picker.prewarm === true && synced > 0,
    'choosing the overlay is saved and the Input key script is told'
  );
  r = await ask('options', 'POST', { pickerMode: 'ondemand' });
  ok(r.j.picker.mode === 'ondemand', 'choosing the on-demand picker');
  r = await ask('options', 'POST', { pickerMode: 'launcher' });
  ok(r.j.picker.mode === 'launcher', "choosing the launcher's list");
  r = await ask('options', 'POST', { pickerMode: 'sideways' });
  ok(r.j.picker.mode === 'launcher', 'an unknown mode is ignored');
  r = await ask('options', 'POST', { inputKey: true });
  mode = 'released';
  r = await ask('options', 'POST', { liveTv: true });
  ok(
    keyOn === false && r.j.picker.released === true,
    "the Input key is released to LG when its target needs CleanYourTV as Home and LG's Home is selected"
  );

  r = await ask('learn-state', 'GET');
  ok(conf.keys().guide === '362' && conf.keys().input === '241', 'a learned key is saved with the default Input key');
  r = await ask('clear-key', 'POST', { name: 'guide' });
  ok(conf.keys().guide === '', 'a learned key can be cleared');
  r = await ask('keys-done', 'POST');
  ok(conf.keys().learned === true, 'the end of the Input key steps is saved');
  ok(
    lines.some(l => /keys\.guide "" -> "362"|keys\.guide undefined -> "362"/.test(l)),
    'learned keys are logged too'
  );
  // LG's Home for a while (the launcher's button) and back (the manager), without a restart and without touching DISABLE
  const detachedWas = exec.detached,
    started = [];
  exec.detached = s => started.push(s);
  const mounts = path.join(process.env.CYTV_PROC, 'mounts'),
    disable = path.join(process.env.CYTV_DIR, 'DISABLE');
  fs.writeFileSync(mounts, '/dev/x /usr/palm/applications/com.webos.app.home none bind 0 0\n');
  r = await call(m, '/api/lg-home', 'POST');
  ok(
    r.j.returnValue === true && started.length === 1 && /undo-home\.sh temp$/.test(started[0]) && !fs.existsSync(disable),
    'the LG Home button runs the temporary undo and leaves CleanYourTV as the Home of the next start'
  );
  r = await ask('back-home', 'POST');
  ok(r.code === 409 && started.length === 1, 'going back is refused while our Home is still mounted');
  fs.writeFileSync(mounts, '/dev/root / ext4 ro 0 0\n');
  r = await call(m, '/api/lg-home', 'POST');
  ok(r.code === 409 && started.length === 1, "the LG Home button does nothing when LG's Home is already on");
  fs.writeFileSync(disable, '');
  r = await ask('back-home', 'POST');
  ok(r.code === 409 && started.length === 1, "going back is refused when LG's Home is the chosen Home");
  fs.unlinkSync(disable);
  r = await ask('back-home', 'POST');
  ok(
    r.j.returnValue === true &&
      started.length === 2 &&
      /10-cleanyourtv-home open;.*15-cleanyourtv-debloat.*DISABLE-DEBLOAT.*debloat-stop\.sh$/.test(started[1]),
    'going back mounts our Home again and opens it over the manager, then the debloat by its boot rules'
  );
  r = await ask('status', 'GET');
  ok(r.j.home.enabled === true && r.j.home.ours === false, "the status says CleanYourTV is chosen but LG's Home is showing");
  exec.detached = detachedWas;

  r = await ask('nope', 'POST');
  ok(r.code === 404, 'an unknown action');
  r = await ask('options', 'GET');
  ok(r.code === 405, 'a change needs POST');

  // the settings file: one read-modify-write at a time, written atomically, the launcher's part replaced without touching the rest
  const file = path.join(process.env.CYTV_DIR, 'config.json');
  const c = config.create(file, { log: () => {} });
  c.update('setup', x => {
    x.options = { inputKey: false };
    x.dock = ['a'];
  });
  c.update('launcher', x => {
    delete x.dock;
    x.dock = ['b'];
  });
  const back = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(
    back.options.inputKey === false && back.dock.join() === 'b' && (fs.statSync(file).mode & 0o777) === 0o600,
    'config.json keeps every section, is replaced atomically and readable by root only'
  );
  fs.writeFileSync(file, '[1,2]');
  ok(JSON.stringify(c.get()) === '{}' && c.options().inputKey === true, 'a broken config.json reads as empty, with the defaults');

  // only a missing file means that there are no settings. Every other failure loses nothing
  {
    const dir = path.dirname(file),
      aside = () =>
        fs
          .readdirSync(dir)
          .filter(n => /^config\.json\./.test(n))
          .sort(),
      said = [],
      readFile = fs.readFileSync,
      writeFile = fs.writeFileSync,
      mine = '{"dock":["film"],"voice":{"token":"made-up"},"options":{"debloat":false}}',
      fresh = () => config.create(file, { log: m => said.push(m) });
    // the disk fails for this file as long as fn runs
    const failing = (code, fn) => {
      // a number: the file is open already, and nothing else is written meanwhile
      const bad = f => (typeof f === 'number' || String(f).indexOf(file) === 0) && Object.assign(new Error(code), { code });
      if (code === 'EIO')
        fs.readFileSync = /** @type {any} */ (
          (f, o) => {
            if (bad(f)) throw bad(f);
            return readFile(f, o);
          }
        );
      else
        fs.writeFileSync = /** @type {any} */ (
          (f, data, o) => {
            writeFile(f, bad(f) ? '' : data, o);
            if (bad(f)) throw bad(f);
          }
        );
      try {
        return fn();
      } catch (e) {
        return e;
      } finally {
        fs.readFileSync = readFile;
        fs.writeFileSync = writeFile;
      }
    };
    const now = () => readFile(file, 'utf8'),
      alpha = x => {
        x.sort = 'alpha';
      };
    fs.writeFileSync(file, mine);
    let s = fresh();
    let e = failing('EIO', () => s.update('launcher', alpha));
    ok(/cannot be read \(EIO\)/.test(e.message) && now() === mine && !aside().length, 'a change is refused while the file cannot be read');
    ok(failing('EIO', () => fresh().options()).debloat === true, 'a service that starts then has the defaults');
    s.get();
    ok(failing('EIO', () => s.options()).debloat === false, 'one that has read it goes on with what it read');
    // voice.js and others put together a section from get() and write it: from nothing it would be without the rest
    s = fresh();
    const seen = failing('EIO', () => s.get()).voice;
    let refused = '';
    try {
      s.update('voice', x => {
        x.voice = Object.assign({}, seen, { enabled: true });
      });
    } catch (x) {
      refused = x.message;
    }
    ok(/a moment ago/.test(refused) && now() === mine, 'nor is a change taken that was made from nothing');
    s.update('launcher', alpha);
    ok(/made-up/.test(now()) && /alpha/.test(now()), 'the next one is, with all the rest');
    const was = now();
    e = failing('ENOSPC', () => s.update('launcher', x => delete x.sort));
    ok(e.code === 'ENOSPC' && now() === was && !aside().length, 'without room the file of before stays, and nothing half beside it');
    // damaged: kept beside, once, and what was read before goes on
    fs.writeFileSync(file, mine.slice(0, 30));
    for (let i = 0; i < 3; i++) failing('ENOSPC', () => s.update('launcher', alpha));
    ok(now() === mine.slice(0, 30) && aside().length < 2, 'a damaged file stays when nothing can be written, however often it is tried');
    for (let i = 0; i < 3; i++) s.update('launcher', alpha);
    ok(
      aside().join() === 'config.json.damaged' &&
        readFile(file + '.damaged', 'utf8') === mine.slice(0, 30) &&
        (fs.statSync(file + '.damaged').mode & 0o777) === 0o600,
      'with room it stays once beside the new one, for root only: ' + aside().join()
    );
    ok(
      /made-up/.test(now()) && said.some(l => /is damaged\. It stays as \S+\.damaged$/.test(l)),
      'the settings read before go on, and it is said'
    );
    for (let i = 0; i < 3; i++) {
      fs.writeFileSync(file, mine.slice(0, 30));
      fresh().update('launcher', alpha);
    }
    ok(aside().length === 1 && JSON.parse(now()).sort === 'alpha', 'the same damage again is not kept again; a new service starts anew');
    fs.unlinkSync(file);
    fresh().update('launcher', alpha);
    ok(JSON.stringify(JSON.parse(now())) === '{"sort":"alpha"}', 'without a file a change makes one');
    fs.unlinkSync(file + '.damaged');
  }
});
