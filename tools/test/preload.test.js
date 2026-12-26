// From cleanyourtv-WebOS (MIT, lasharor and contributors), brought into Calm TV in December 2026; see THIRD-PARTY.md.
// Preloaded apps (preload.js, issues 105 and 148): a stand-in for LG's preload manager that behaves as the one on a real TV did when
// tried (an omitted isEnabled becomes false, mode and type are not checked, isAllowed cannot be changed).
const path = require('path');
const { ok, call, tmp, memoryConfig, req, run } = require('./lib');

const mk = (id, extra) =>
  Object.assign(
    { id, isEnabled: true, isAllowed: true, preloadMode: 'partial', preloadType: 'periodic', requiredMemory: 100, extPolicy: null },
    extra
  );
function tv() {
  const apps = [
    mk('youtube.leanback.v4', { preloadMode: 'semi-full', requiredMemory: 135 }),
    mk('netflix'),
    mk('com.webos.app.browser', { preloadType: 'oneshot' }),
    mk('com.webos.app.voice', { extPolicy: [{ preloadMode: 'full', requiredMemory: 50 }] }),
    mk('vudu', { isAllowed: false }),
  ];
  const t = { apps, sets: [], closed: [], running: ['youtube.leanback.v4', 'netflix'], front: 'netflix' };
  t.luna = async (uri, p) => {
    const m = uri.split('/').pop();
    if (m === 'getPreloadPolicy') return { returnValue: true, applications: JSON.parse(JSON.stringify(apps)) };
    if (m === 'setPreloadPolicy') {
      const a = apps.filter(x => x.id === p.application.id)[0];
      if (!a) return { returnValue: false, errorText: 'Cannot find invalid' };
      t.sets.push(JSON.stringify(p));
      a.isEnabled = p.application.isEnabled === true; // omitted: false
      if (p.application.preloadMode) a.preloadMode = p.application.preloadMode;
      if (p.application.preloadType) a.preloadType = p.application.preloadType;
      return { returnValue: true };
    }
    if (m === 'running') return { returnValue: true, running: t.running.map(id => ({ id })) };
    if (m === 'getForegroundAppInfo') return { returnValue: true, appId: t.front };
    if (m === 'closeByAppId') {
      t.closed.push(p.id);
      return { returnValue: true };
    }
    return { returnValue: false };
  };
  return t;
}
const get = (t, id) => t.apps.filter(a => a.id === id)[0];

run(async () => {
  let t = tv();
  const conf = memoryConfig();
  const P = req('preload');
  let pre = P.create({ config: conf, luna: t.luna, baseFile: path.join(tmp, 'base.json') });
  let x = await call(pre, '/api/preload');
  ok(x.j.available && x.j.apps.length === 5 && x.j.modes.indexOf('criu') >= 0, 'GET lists every app of the policy');
  ok(
    x.j.apps[0].mode === 'semi-full' && x.j.apps[0].memory === 135 && x.j.apps[3].managed && !x.j.apps[4].allowed,
    'with mode, memory, managed and allowed'
  );

  // switched off: pushed with isEnabled sent, saved, without closing the session
  x = await call(pre, '/api/preload', 'POST', { id: 'youtube.leanback.v4', enabled: false });
  ok(
    get(t, 'youtube.leanback.v4').isEnabled === false && get(t, 'youtube.leanback.v4').preloadMode === 'semi-full',
    'off: the mode is kept'
  );
  ok(/"isEnabled":false/.test(t.sets[0]) && /"permanent":false/.test(t.sets[0]), 'the request always carries isEnabled');
  ok(!t.closed.length, 'a preload setting does not close a background session');
  ok(conf.options().preloadPolicy['youtube.leanback.v4'].enabled === false && x.j.apps[0].saved, 'the choice is saved');

  // the app in front is not closed; a mode change keeps the type and stays on
  x = await call(pre, '/api/preload', 'POST', { id: 'netflix', enabled: false });
  ok(!t.closed.length, 'the app in front is not closed');
  x = await call(pre, '/api/preload', 'POST', { id: 'com.webos.app.browser', mode: 'full' });
  const b = get(t, 'com.webos.app.browser');
  ok(b.preloadMode === 'full' && b.preloadType === 'oneshot' && b.isEnabled, 'a mode change keeps the type and stays on');

  // refused: values the daemon would accept but must not, and apps that cannot change
  const n = t.sets.length;
  x = await call(pre, '/api/preload', 'POST', { id: 'netflix', mode: 'bogus' });
  ok(x.code === 400 && t.sets.length === n, 'an unknown mode is refused before the TV sees it');
  x = await call(pre, '/api/preload', 'POST', { id: 'netflix', type: 'sometimes' });
  ok(x.code === 400, 'an unknown type is refused');
  x = await call(pre, '/api/preload', 'POST', { id: 'netflix', enabled: 'no' });
  ok(x.code === 400, 'enabled must be a boolean');
  // Calm TV: Home, the inputs, Live TV and our own apps stay as LG set them, and the list marks them
  x = await call(pre, '/api/preload', 'POST', { id: 'com.webos.app.hdmi1', enabled: false });
  const y = await call(pre, '/api/preload', 'POST', { id: 'com.webos.app.livetv', enabled: false });
  ok(x.code === 400 && y.code === 400 && t.sets.length === n, 'the inputs and Live TV cannot be changed');
  x = await call(pre, '/api/preload', 'POST', { id: 'vudu', enabled: true });
  ok(/does not allow/.test(x.j.error) && t.sets.length === n, 'an app LG does not allow is left alone');
  x = await call(pre, '/api/preload', 'POST', { id: 'com.webos.app.voice', enabled: false });
  ok(/manages/.test(x.j.error) && t.sets.length === n, 'an app with an extPolicy is left alone');
  x = await call(pre, '/api/preload', 'POST', { id: 'com.webos.app.home', enabled: false });
  ok(x.code === 400 && /stays as LG set it/.test(x.j.error) && t.sets.length === n, 'Home is left alone');
  x = await call(pre, '/api/preload', 'POST', { id: 'no.such.app', enabled: false });
  ok(/no preload policy/.test(x.j.error), 'an app the TV does not list is refused');

  // LG sets it back (or the TV rebooted): the service sets the saved choices again, and closes nothing on the periodic check
  get(t, 'youtube.leanback.v4').isEnabled = true;
  t.running.push('youtube.leanback.v4');
  const closed = t.closed.length;
  let r = await pre.apply(false);
  ok(r.changed.indexOf('youtube.leanback.v4') >= 0 && get(t, 'youtube.leanback.v4').isEnabled === false, 'the saved choice is set again');
  ok(t.closed.length === closed, 'the periodic check does not close an app');
  t.front = 'x';
  r = await pre.apply(true);
  ok(t.closed.length === 0 && !r.closed.length, 'boot applies policy without closing any sessions');
  r = await pre.apply(false);
  ok(r.changed.length === 0, 'nothing is pushed when the TV already has it');

  // reset: the TV's own values from the boot
  x = await call(pre, '/api/preload', 'POST', { id: 'youtube.leanback.v4', reset: true });
  ok(
    get(t, 'youtube.leanback.v4').isEnabled === true && !conf.options().preloadPolicy['youtube.leanback.v4'],
    'reset: back to the boot value and forgotten'
  );

  // the older list closePreloaded counts as disabled
  t = tv();
  t.front = 'x';
  pre = P.create({
    config: memoryConfig({ options: { closePreloaded: ['netflix', 'youtube.leanback.v4'] } }),
    luna: t.luna,
    baseFile: path.join(tmp, 'base2.json'),
  });
  r = await pre.apply(true);
  ok(!get(t, 'netflix').isEnabled && !t.closed.length, 'closePreloaded: migrated as a preference only');

  // no preload manager (older webOS): older choices cannot close anything
  t = tv();
  t.front = 'x';
  pre = P.create({
    config: memoryConfig({ options: { closePreloaded: ['netflix'] } }),
    luna: async (u, p) => (/preloadmanager/.test(u) ? { returnValue: false, errorText: 'no service' } : t.luna(u, p)),
    baseFile: path.join(tmp, 'base3.json'),
  });
  r = await pre.apply(true);
  ok(!r.closed.length && !t.closed.length && /no service/.test(r.error), 'no manager leaves sessions untouched');
  x = await call(pre, '/api/preload');
  ok(x.j.available === false, 'and the screen says it is not available');

  // Even if LG reports no foreground, no application-manager request is needed at all.
  {
    const box = tv(),
      attempted = [],
      state = memoryConfig();
    const policy = P.create({
      config: state,
      luna: async (uri, params) => {
        attempted.push(uri);
        if (/getForegroundAppInfo/.test(uri)) return { returnValue: false, errorText: 'timeout' };
        return box.luna(uri, params);
      },
      baseFile: path.join(tmp, 'no-closures.json'),
    });
    await policy.apply();
    ok(!attempted.length, 'no preferences, no periodic LG traffic');
    await Promise.all(['netflix', 'youtube.leanback.v4'].map(id => call(policy, '/api/preload', 'POST', { id, enabled: false })));
    await policy.applyRetry();
    await call(policy, '/api/preload', 'POST', { id: 'netflix', reset: true });
    ok(
      attempted.every(uri => /preloadmanager/.test(uri)),
      'policy, retry and reset never ask LG to close any app'
    );
    ok(!get(box, 'youtube.leanback.v4').isEnabled && get(box, 'netflix').isEnabled, 'concurrent choices remain independent');
  }

  // a wake from standby (the wall clock jumps, Node's timers do not): LG sets its policy again, the choices come back at once
  t = tv();
  t.front = 'x';
  pre = P.create({
    config: memoryConfig({ options: { preloadPolicy: { netflix: { enabled: false, mode: 'partial', type: 'periodic' } } } }),
    luna: t.luna,
    baseFile: path.join(tmp, 'base4.json'),
  });
  await pre.apply(false);
  ok(pre.tick(1000) === false && pre.tick(11000) === false, 'wake: ticks 10 s apart are no wake');
  get(t, 'netflix').isEnabled = true; // what LG does at the wake
  ok(pre.tick(20000000) === true, 'wake: a long gap is a wake');
  await new Promise(r => setTimeout(r, 50));
  ok(get(t, 'netflix').isEnabled === false, 'wake: the saved choice is set again at once');

  // the baseline of LG's policy is taken over from the older file in /tmp, then kept in its own file
  t = tv();
  const oldF = path.join(tmp, 'old-base.json'),
    newF = path.join(tmp, 'new-base.json');
  require('fs').writeFileSync(oldF, JSON.stringify({ netflix: { enabled: true, mode: 'partial', type: 'periodic' } }));
  pre = P.create({ config: memoryConfig(), luna: t.luna, baseFile: newF, oldBaseFile: oldF });
  x = await call(pre, '/api/preload');
  ok(
    x.j.apps.filter(a => a.id === 'netflix')[0].base.enabled === true && require('fs').existsSync(newF),
    'baseline: the older file of /tmp is taken over'
  );
  require('fs').unlinkSync(oldF);
  x = await call(pre, '/api/preload');
  ok(x.j.apps.filter(a => a.id === 'netflix')[0].base.enabled === true, 'baseline: kept after the older file is gone');
  // the record cannot be read for a moment, while the TV already has our values: they are not LG's
  {
    const fs = require('fs'),
      record = fs.readFileSync(newF, 'utf8'),
      real = fs.readFileSync,
      cf = memoryConfig();
    pre = P.create({ config: cf, luna: t.luna, baseFile: newF, oldBaseFile: oldF });
    await call(pre, '/api/preload', 'POST', { id: 'netflix', enabled: false });
    fs.readFileSync = /** @type {any} */ (
      function (f) {
        if (String(f) === newF) throw Object.assign(new Error('EIO'), { code: 'EIO' });
        return real.apply(fs, arguments);
      }
    );
    const shown = await call(pre, '/api/preload'),
      reset = await call(pre, '/api/preload', 'POST', { id: 'netflix', reset: true }),
      at = await pre.apply();
    fs.readFileSync = real;
    ok(fs.readFileSync(newF, 'utf8') === record, 'baseline: one that cannot be read is not replaced by our own values');
    ok([shown.j, reset.j, at].every(r => /cannot read/.test(r.error)) && shown.j.apps.length > 0, 'baseline: it says so: ' + reset.j.error);
    x = await call(pre, '/api/preload', 'POST', { id: 'netflix', reset: true });
    ok(!x.j.error && get(t, 'netflix').isEnabled === true, 'baseline: reset goes back to LG once it can be read');
  }
  // the wake check runs only while an app has a saved choice, and starts or stops at once when a choice is made or reset
  t = tv();
  t.front = 'x';
  pre = P.create({ config: memoryConfig(), luna: t.luna, baseFile: path.join(tmp, 'base5.json') });
  pre.start();
  ok(pre.ticking() === false, 'tick: no choices, no tick');
  await call(pre, '/api/preload', 'POST', { id: 'netflix', enabled: false });
  ok(pre.ticking() === true, 'tick: a choice starts it at once');
  await call(pre, '/api/preload', 'POST', { id: 'youtube.leanback.v4', enabled: false });
  await call(pre, '/api/preload', 'POST', { id: 'netflix', reset: true });
  ok(pre.ticking() === true, 'tick: still on while another choice is saved');
  await call(pre, '/api/preload', 'POST', { id: 'youtube.leanback.v4', reset: true });
  ok(pre.ticking() === false, 'tick: reset of the last choice stops it');
  pre = P.create({
    config: memoryConfig({ options: { preloadPolicy: { netflix: { enabled: false, mode: 'partial', type: 'periodic' } } } }),
    luna: t.luna,
    baseFile: path.join(tmp, 'base6.json'),
  });
  pre.start();
  ok(pre.ticking() === true, 'tick: a choice saved before the start runs it from the start');

  // a firmware update drops the saved baseline: the next reading takes LG's new policy; the same firmware keeps it
  t = tv();
  const fwF = path.join(tmp, 'fw-base.json');
  const fsx = require('fs');
  fsx.writeFileSync(fwF, JSON.stringify({ '@firmware': '1.0', netflix: { enabled: false, mode: 'full', type: 'oneshot' } }));
  let fw = '1.0';
  pre = P.create({
    config: memoryConfig(),
    luna: t.luna,
    baseFile: fwF,
    oldBaseFile: path.join(tmp, 'none.json'),
    profile: { get: () => ({ firmware: fw }) },
  });
  x = await call(pre, '/api/preload');
  ok(x.j.apps.filter(a => a.id === 'netflix')[0].base.mode === 'full', 'firmware: the same firmware keeps the baseline');
  fw = '2.0';
  x = await call(pre, '/api/preload');
  const nb = x.j.apps.filter(a => a.id === 'netflix')[0].base;
  ok(nb.enabled === true && nb.mode === 'partial', 'firmware: a new firmware takes the new policy of LG');
  ok(JSON.parse(fsx.readFileSync(fwF, 'utf8'))['@firmware'] === '2.0', 'firmware: and the file carries the new version');
  fsx.writeFileSync(fwF, JSON.stringify({ netflix: { enabled: false, mode: 'full', type: 'oneshot' } }));
  x = await call(pre, '/api/preload');
  ok(
    x.j.apps.filter(a => a.id === 'netflix')[0].base.mode === 'full' && JSON.parse(fsx.readFileSync(fwF, 'utf8'))['@firmware'] === '2.0',
    'firmware: a file from before the mark is kept and marked'
  );

  // a cold boot: the preload manager is not ready at the first try (issue 226)
  t = tv();
  const real = t.luna;
  let fails = 1;
  const flaky = async (uri, p) =>
    uri.indexOf('getPreloadPolicy') >= 0 && fails-- > 0 ? { returnValue: false, errorText: 'not ready' } : real(uri, p);
  const cf = memoryConfig({ options: { preloadPolicy: { netflix: { enabled: false } } } });
  pre = P.create({ config: cf, luna: flaky, baseFile: path.join(tmp, 'base226.json'), retryDelay: 1 });
  x = await pre.applyRetry(false);
  ok(
    !x.error && x.changed[0] === 'netflix' && get(t, 'netflix').isEnabled === false,
    'boot: one failed query, the saved choice is applied on the retry'
  );
  fails = 100;
  pre = P.create({ config: cf, luna: flaky, baseFile: path.join(tmp, 'base226b.json'), retryDelay: 1 });
  x = await pre.applyRetry(false);
  ok(!!x.error && fails === 100 - 4, 'boot: the retries are bounded (1 try and 3 retries), then the error stays');

  // ---- what LG had set is written down before anything is changed, for each app ----
  const fs = require('fs'),
    NONE = path.join(tmp, 'none.json'),
    show = id => id + ' ' + JSON.stringify([get(t, id).isEnabled, get(t, id).preloadMode, get(t, id).preloadType]),
    entry = (reply, id) => reply.j.apps.filter(a => a.id === id)[0];
  // the file system refuses this name, so many times
  const refuse = async (op, file, code, times, fn) => {
    const was = fs[op];
    fs[op] = function () {
      if (String(arguments[op === 'renameSync' ? 1 : 0]) === file && times-- > 0) throw Object.assign(new Error(code), { code });
      return was.apply(fs, arguments);
    };
    try {
      return await fn();
    } finally {
      fs[op] = was;
    }
  };
  let nr = 0;
  for (const [code, times] of /** @type {Array<[string, number]>} */ ([
    ['ENOSPC', 1],
    ['EIO', 1000],
  ]))
    for (const firmware of ['', '3.0']) {
      t = tv();
      const file = path.join(tmp, 'refused' + ++nr + '.json'),
        config = memoryConfig(),
        life = () =>
          P.create({ config, luna: t.luna, baseFile: file, oldBaseFile: NONE, retryDelay: 1, profile: { get: () => ({ firmware }) } }),
        what = 'original: ' + code + (times > 1 ? ' that stays' : ' once') + (firmware && ', firmware known');
      await refuse('renameSync', file, code, times, async () => {
        const said = await call(life(), '/api/preload', 'POST', { id: 'netflix', enabled: false });
        ok(
          !t.sets.length && /try again/.test(said.j.error) && !(config.options().preloadPolicy || {}).netflix,
          what + ': nothing is changed before it is written down: ' + said.j.error
        );
        if (times < 2) return;
        ok(/try again/.test((await call(life(), '/api/preload')).j.error), what + ': the screen says so too');
        config.update('t', c => void (c.options = { preloadPolicy: { netflix: { enabled: false } } }));
        const at = await life().applyRetry();
        ok(!t.sets.length && !!at.error && !fs.existsSync(file), what + ': the choices wait too');
        config.update('t', c => void (c.options = {}));
      });
      const done = await call(life(), '/api/preload', 'POST', { id: 'netflix', enabled: false, mode: 'full', type: 'oneshot' });
      ok(!done.j.error && show('netflix') === 'netflix [false,"full","oneshot"]', what + ': then it can be changed');
      await call(life(), '/api/preload', 'POST', { id: 'netflix', reset: true });
      ok(show('netflix') === 'netflix [true,"partial","periodic"]', what + ': and a later life goes back to LG: ' + show('netflix'));
    }

  // an app that LG adds later, or that is away for a while
  {
    t = tv();
    const file = path.join(tmp, 'later.json'),
      config = memoryConfig(),
      life = () => P.create({ config, luna: t.luna, baseFile: file, oldBaseFile: NONE, retryDelay: 1 }),
      kept = () => JSON.parse(fs.readFileSync(file, 'utf8'));
    await call(life(), '/api/preload', 'POST', { id: 'netflix', enabled: false });
    const away = t.apps.splice(1, 1)[0];
    t.apps.push(mk('new.app', { preloadMode: 'criu' }));
    const n = t.sets.length;
    await refuse('renameSync', file, 'ENOSPC', 1, async () => {
      const said = await call(life(), '/api/preload', 'POST', { id: 'new.app', enabled: false });
      ok(t.sets.length === n && !!said.j.error && kept().netflix.enabled, 'later: not changed while its own value cannot be added');
    });
    await Promise.all([
      call(life(), '/api/preload', 'POST', { id: 'new.app', enabled: false }),
      call(life(), '/api/preload', 'POST', { id: 'youtube.leanback.v4', mode: 'full' }),
    ]);
    ok(kept()['new.app'].enabled === true && kept().netflix.enabled === true, 'later: it is added, and the one that is away stays');
    t.apps.push(away);
    for (const id of ['new.app', 'netflix', 'youtube.leanback.v4']) await call(life(), '/api/preload', 'POST', { id, reset: true });
    ok(
      show('new.app') === 'new.app [true,"criu","periodic"]' &&
        show('netflix') === 'netflix [true,"partial","periodic"]' &&
        show('youtube.leanback.v4') === 'youtube.leanback.v4 [true,"semi-full","periodic"]',
      'later: every one of them goes back to LG, two changes at once too'
    );
  }

  // the older record of /tmp does not have every app
  {
    t = tv();
    const file = path.join(tmp, 'moved.json'),
      old = path.join(tmp, 'moved-old.json'),
      config = memoryConfig(),
      life = firmware =>
        P.create({ config, luna: t.luna, baseFile: file, oldBaseFile: old, retryDelay: 1, profile: { get: () => ({ firmware }) } });
    const text = JSON.stringify({ netflix: { enabled: true, mode: 'full', type: 'periodic' } });
    fs.writeFileSync(old, text);
    t.apps.push(mk('managed.app', { extPolicy: [{ preloadMode: 'full' }] }));
    await refuse('renameSync', file, 'EIO', 1, async () => {
      const said = await call(life('1.0'), '/api/preload', 'POST', { id: 'vudu2', enabled: false });
      ok(!t.sets.length && !!said.j.error && fs.readFileSync(old, 'utf8') === text, 'older record: it stays until the new one is written');
    });
    await call(life('1.0'), '/api/preload', 'POST', { id: 'com.webos.app.browser', enabled: false });
    fs.unlinkSync(old);
    await call(life('1.0'), '/api/preload', 'POST', { id: 'com.webos.app.browser', reset: true });
    ok(
      show('com.webos.app.browser') === 'com.webos.app.browser [true,"partial","oneshot"]',
      'older record: an app that it lacked goes back to LG'
    );
    ok(entry(await call(life('1.0'), '/api/preload'), 'netflix').base.mode === 'full', 'older record: what it had is kept');
    const n = t.sets.length;
    for (const id of ['managed.app', 'vudu'])
      ok(!!(await call(life('1.0'), '/api/preload', 'POST', { id, enabled: false })).j.error, 'later: ' + id + ' still cannot be changed');
    ok(t.sets.length === n, 'later: and nothing was sent for them');
    fs.unlinkSync(file);
    fs.writeFileSync(old, JSON.stringify({ '@firmware': '1.0', netflix: { enabled: true, mode: 'full', type: 'periodic' } }));
    ok(
      entry(await call(life('2.0'), '/api/preload'), 'netflix').base.mode === 'partial',
      'older record: one of another firmware is not taken'
    );
  }

  // nobody wrote down what LG had set, and the TV has what was chosen: that is not LG's value, and nothing says it is
  {
    t = tv();
    get(t, 'netflix').isEnabled = false;
    const file = path.join(tmp, 'unknown.json'),
      config = memoryConfig({ options: { preloadPolicy: { netflix: { enabled: false } } } }),
      life = () => P.create({ config, luna: t.luna, baseFile: file, oldBaseFile: NONE, retryDelay: 1 });
    fs.writeFileSync(file, JSON.stringify({ vudu: { enabled: true, mode: 'partial', type: 'periodic' } }));
    ok(entry(await call(life(), '/api/preload'), 'netflix').base === null, "unknown: what we may have set is not shown as LG's");
    await call(life(), '/api/preload', 'POST', { id: 'netflix', mode: 'full' });
    const n = t.sets.length,
      said = await call(life(), '/api/preload', 'POST', { id: 'netflix', reset: true });
    ok(
      t.sets.length === n && /restart/.test(said.j.note) && !said.j.error && !config.options().preloadPolicy.netflix,
      'unknown: reset forgets the choice and says what is missing: ' + said.j.note
    );
    ok(entry(await call(life(), '/api/preload'), 'netflix').base === null, "unknown: and our value is still not LG's after that");
    Object.assign(get(t, 'netflix'), { isEnabled: true, preloadMode: 'partial' }); // the TV starts, LG sets its own
    ok(entry(await call(life(), '/api/preload'), 'netflix').base.enabled === true, 'unknown: once LG has set its own it is known');
    await call(life(), '/api/preload', 'POST', { id: 'netflix', enabled: false });
    await call(life(), '/api/preload', 'POST', { id: 'netflix', reset: true });
    ok(show('netflix') === 'netflix [true,"partial","periodic"]', 'unknown: and reset goes back to it');
  }

  // the disk works again while the scheduled pass still tries: LG's own value is there before the choice is set
  {
    t = tv();
    const file = path.join(tmp, 'again.json'),
      config = memoryConfig({ options: { preloadPolicy: { netflix: { enabled: false } } } }),
      life = () => P.create({ config, luna: t.luna, baseFile: file, oldBaseFile: NONE, retryDelay: 1 });
    const at = await refuse('renameSync', file, 'ENOSPC', 2, () => life().applyRetry());
    ok(!at.error && at.changed.join() === 'netflix' && t.sets.length === 1, 'scheduled: tried again until it is written down');
    await call(life(), '/api/preload', 'POST', { id: 'netflix', reset: true });
    ok(show('netflix') === 'netflix [true,"partial","periodic"]', 'scheduled: and reset goes back to LG in a later life');
  }

  // the version of the firmware is known late: the values of now are ours by then
  {
    t = tv();
    const file = path.join(tmp, 'late.json'),
      config = memoryConfig({ options: { preloadPolicy: { netflix: { enabled: false } } } });
    let firmware = '';
    fs.writeFileSync(file, JSON.stringify({ '@firmware': '1.0', netflix: { enabled: true, mode: 'semi-full', type: 'periodic' } }));
    const life = P.create({ config, luna: t.luna, baseFile: file, oldBaseFile: NONE, profile: { get: () => ({ firmware }) } });
    await life.apply();
    firmware = '2.0';
    ok(
      entry(await call(life, '/api/preload'), 'netflix').base === null,
      'firmware: known late, our own value is not taken for the new one of LG'
    );
    ok(entry(await call(life, '/api/preload'), 'vudu').base.enabled === true, 'firmware: the others are read again');
    fs.writeFileSync(file, JSON.stringify({ '@firmware': '1.0', vudu: { enabled: false, mode: 'full', type: 'oneshot' } }));
    await refuse('renameSync', file, 'EIO', 1, async () =>
      ok(!!(await call(life, '/api/preload')).j.error, 'firmware: it says when the new values cannot be written')
    );
    ok(JSON.parse(fs.readFileSync(file, 'utf8'))['@firmware'] === '1.0', 'firmware: and the ones of before stay until then');
  }

  // the choice cannot be saved: the TV does not keep a change that nobody can see
  {
    t = tv();
    const config = memoryConfig(),
      real = config.update;
    config.update = () => {
      throw new Error('ENOSPC');
    };
    pre = P.create({ config, luna: t.luna, baseFile: path.join(tmp, 'nosave.json'), oldBaseFile: NONE });
    x = await call(pre, '/api/preload', 'POST', { id: 'netflix', enabled: false });
    ok(
      /ENOSPC/.test(x.j.error) && show('netflix') === 'netflix [true,"partial","periodic"]',
      'a choice that cannot be saved is taken back: ' + x.j.error
    );
    config.update = real;
    x = await call(pre, '/api/preload', 'POST', { id: 'netflix', enabled: false });
    ok(!x.j.error && get(t, 'netflix').isEnabled === false, 'and can be made again');
  }

  // ---- a restart of the TV: LG sets its own values, and the service sets the choices only after it has read them ----
  {
    let boot = 'one';
    const start = (list, options) => {
      t = tv();
      const file = path.join(tmp, 'boot' + ++nr + '.json'),
        config = memoryConfig({ options: options || {} });
      fs.writeFileSync(file, JSON.stringify(list));
      const life = () => P.create({ config, luna: t.luna, baseFile: file, oldBaseFile: NONE, retryDelay: 1, boot: () => boot }),
        post = b => call(life(), '/api/preload', 'POST', Object.assign({ id: 'netflix' }, b)),
        lg = async id => entry(await call(life(), '/api/preload'), id || 'netflix').base;
      return { file, config, life, post, lg };
    };
    const VUDU = { vudu: { enabled: true, mode: 'partial', type: 'periodic' } },
      again = name => {
        boot = name;
        Object.assign(get(t, 'netflix'), { isEnabled: true, preloadMode: 'partial', preloadType: 'periodic' });
      };
    // LG's own value was one of those that were tried
    let tvs = start(VUDU, { preloadPolicy: { netflix: { enabled: false } } });
    get(t, 'netflix').isEnabled = false;
    for (const b of [{ enabled: true }, { enabled: false }, { reset: true }]) await tvs.post(b);
    ok((await tvs.lg()) === null && !tvs.config.options().preloadPolicy.netflix, 'restart: before it LG’s value is not known');
    again('two');
    ok((await tvs.lg()).enabled === true, 'restart: after it LG’s value is known, also when it had been tried');
    await tvs.post({ enabled: false });
    await tvs.post({ reset: true });
    ok(show('netflix') === 'netflix [true,"partial","periodic"]', 'restart: and Reset works from then on');
    // the choice stays, and is set again after the restart
    tvs = start(VUDU, { preloadPolicy: { netflix: { enabled: false } } });
    get(t, 'netflix').isEnabled = false;
    await tvs.life().apply();
    again('three');
    await tvs.life().apply();
    ok(get(t, 'netflix').isEnabled === false && (await tvs.lg()).enabled === true, 'restart: with a choice that stays too');
    // a record of an older version, which left our value behind without a choice
    tvs = start(Object.assign({ '@firmware': '1' }, VUDU));
    get(t, 'netflix').isEnabled = false;
    ok(
      (await tvs.lg()) === null && (await tvs.lg('vudu')).enabled,
      'older version: an app it did not write down is not known before a restart'
    );
    again('four');
    ok((await tvs.lg()).enabled === true, 'older version: and is after it');
    t.apps.push(mk('new.app'));
    ok((await tvs.lg('new.app')).enabled === true, 'older version: from then on a new app is known at once');

    // one that cannot be written down does not hold up the others
    tvs = start(Object.assign({ '@version': 2, netflix: { enabled: true, mode: 'partial', type: 'periodic' } }, VUDU), {
      preloadPolicy: { netflix: { enabled: false } },
    });
    await refuse('renameSync', tvs.file, 'ENOSPC', 1000, async () => {
      const at = await tvs.life().applyRetry();
      ok(at.changed.join() === 'netflix' && !get(t, 'netflix').isEnabled, 'full disk: a choice whose original is written down is set');
      const said = await tvs.post({ reset: true });
      ok(!said.j.error && get(t, 'netflix').isEnabled === true, 'full disk: and can go back to LG, without a wrong error');
      const other = await tvs.post({ id: 'youtube.leanback.v4', enabled: false });
      ok(/write down/.test(other.j.error) && get(t, 'youtube.leanback.v4').isEnabled === true, 'full disk: the other one waits');
      ok(/write down/.test((await call(tvs.life(), '/api/preload')).j.error), 'full disk: the screen says that some cannot be changed');
    });
  }
});
