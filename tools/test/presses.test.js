// Remote buttons that also do something when pressed twice or held (presses.js): a simulated remote writes the hook's log and runs its
// command, and simulated apps are in front. Buttons a set-top box gets over HDMI-CEC, or Live TV uses, stay with them. No TV, no CEC.
const fs = require('fs');
const { ok, req, run, call, sleep, memoryConfig, tmp } = require('./lib');
const hook = req('inputhook');
const P = req('paths');
const presses = req('presses'),
  { clean, notes } = presses;

run(async () => {
  const did = [];
  let front = 'film',
    slow = 0,
    refuse = false,
    installed = ['film', 'news', 'songs'];
  // ---- what is kept
  const kept = clean(
    {
      400: { double: 'news', long: '__pointer', apps: { film: '__lg', hdmi: { long: '__quick' }, 'bad id!': '__lg', songs: {} } },
      401: { double: 'news' },
      abc: { double: 'news' },
      402: { double: '__reboot', long: 'rm -rf' },
      403: 'x',
    },
    { 400: 'film', 402: 'film', 403: 'film' }
  );
  ok(
    JSON.stringify(kept) === '{"400":{"double":"news","long":"__pointer","apps":{"film":"__lg","hdmi":{"long":"__quick"}}}}',
    'only taught buttons, known presses and known actions are kept'
  );
  ok(JSON.stringify([clean(null, {}), clean([], {}), clean('x', {})]) === '[{},{},{}]', 'anything else is nothing');

  const conf = memoryConfig({ options: { inputKey: true }, keys: { input: '241', guide: '365' }, remap: { 435: 'film', 400: 'news' } });
  const f = {};
  const LOG = P.HOOK_LOG;
  fs.writeFileSync(LOG, 'InputHook initialized\nlib_main returned: 0\n');
  let binds = {},
    writes = 0;
  // the real hook module, but its files are written here and nothing is injected
  const fake = Object.assign({}, hook, {
    setRemap: g => (fake.remap = g),
    setMore: g => (fake.more = g),
    setVoiceKey() {},
    setGuideKey() {},
    foreign: code => code === '207',
    ensure: () => {
      writes++;
      binds = hook.binds(binds, true, '241', '', '', fake.remap ? fake.remap() : {}, fake.more ? fake.more() : []);
    },
  });
  const ctx = {
    config: conf,
    luna: async () => ({ returnValue: true }),
    feature: n => f[n],
    inputhook: fake,
    profile: { get: () => ({ pickerMode: 'overlay' }) },
  };
  f.apps = {
    apps: async () => installed.map(id => ({ id, title: id })),
    front: async () => (slow && (await sleep(slow)), { appId: front }),
    openInput: async id => {
      if (refuse) throw new Error('made up');
      did.push(id);
    },
    openSwitch: async () => did.push('__switch'),
  };
  f.quick = { open: async p => did.push('__' + p), screenOff: async () => did.push('__screen') };
  f.native = { pointer: () => did.push('__pointer') };
  f.inputkey = req('inputkey').create(ctx);
  f.presses = req('presses').create(ctx);
  f.inputkey.start(); // hands the hook the buttons, without the ones the app in front keeps

  // the remote: LG's input service logs the event, and a bound button runs its command when it goes down
  const event = (code, state) =>
    fs.appendFileSync(LOG, `[INFO] lginput_uinput_send_button called: keyid=${code}, state=${state} uinput_code=${code}\n`);
  const reached = []; // what LG (or a device over CEC) still gets
  function down(code, late) {
    event(code, 1);
    const c = (binds[code] || {}).command || '';
    if (!c) return void reached.push(code);
    if (c.indexOf(hook.PRESS_COMMAND + code + ' ') === 0)
      setTimeout(() => call(f.presses, '/api/press', 'POST', { code: String(code) }), late || 0);
    else if (c.indexOf(hook.APP_COMMAND) === 0) did.push('direct ' + c.split(' ').pop());
  }
  const up = code => event(code, 0);
  async function tap(code, ms, late) {
    down(code, late);
    await sleep(ms || 60);
    up(code);
  }
  const done = async ms => {
    await sleep(ms || 520);
    return did.splice(0).join();
  };
  const post = b => call(f.presses, '/api/presses', 'POST', b);

  f.inputkey.ensure();
  await tap(435);
  ok((await done(60)) === 'direct film', 'a button with nothing but its app starts it without asking the service');

  let r = await post({ code: '435', slot: 'double', id: 'news' });
  ok(
    r.code === 200 &&
      r.j.buttons.find(b => b.code === '435').double === 'news' &&
      r.j.buttons.find(b => b.code === '435').notes.some(n => n.what === 'waits'),
    'pressed twice: another app'
  );
  ok(binds['435'].command === hook.PRESS_COMMAND + '435 film', 'now its presses are told apart');
  await tap(435);
  ok((await done(200)) === '' && (await done(300)) === 'film', 'one press: its app, after a short wait for a second one');
  await tap(435);
  await sleep(120);
  await tap(435);
  ok((await done()) === 'news', 'two quick presses: the other app, once');
  await tap(435);
  await sleep(700);
  await tap(435);
  ok((await done()) === 'film,film', 'two slow presses are two single ones');
  // the TV is busy: the command arrives late, both presses are over already
  await tap(435, 40, 260);
  await sleep(60);
  await tap(435, 40, 260);
  ok((await done(700)) === 'news', 'a slow start of the command loses nothing');
  await tap(435, 900);
  ok((await done()) === 'film', 'held without a use for it: the single one, once');

  await post({ code: '435', slot: 'long', id: '__quick' });
  await tap(435, 900);
  ok((await done()) === '__quick', 'held: Quick settings, while the button is still down, and nothing more when it is let go');
  down(435);
  for (let i = 0; i < 8; i++) {
    await sleep(100);
    down(435); // a remote that repeats
  }
  up(435);
  ok((await done()) === '__quick', 'a button that repeats while it is held is not pressed twice');
  await tap(435);
  ok((await done()) === 'film', 'and the next press is a new one');
  // Force the final repeat command to arrive after the release has already been observed.
  down(435);
  await sleep(750);
  down(435, 160);
  up(435);
  await sleep(220);
  await tap(435);
  ok((await done()) === '__quick,film', 'a delayed repeat is ignored and the next real tap still opens its app');
  await post({ code: '435', slot: 'double', id: '' });
  await tap(435, 80);
  ok((await done(120)) === 'film', 'without a double press there is nothing to wait for after the button is let go');
  down(435);
  await sleep(80);
  up(435);
  await sleep(60);
  await tap(435);
  ok((await done()) === 'film,film', 'and two presses are two');

  // ---- other uses in one app
  await post({ code: '435', slot: 'single', id: '__switch', app: 'news' });
  front = 'news';
  await tap(435);
  ok((await done()) === '__switch', 'in one app the button does something else');
  front = 'film';
  await tap(435);
  ok((await done()) === 'film', 'and everywhere else its own');
  slow = 150;
  front = 'news';
  await tap(435);
  ok((await done()) === '__switch', 'a slow answer about the app in front delays it only');
  slow = 0;

  // ---- devices over CEC and Live TV
  r = await post({ code: '400', slot: 'long', id: '__screen' });
  const yellow = () => r.j.buttons.find(b => b.code === '400');
  ok(JSON.stringify(yellow().apps) === '{"hdmi":"__lg","live":"__lg"}', 'a colour button stays with HDMI devices and Live TV by itself');
  ok(!yellow().notes.some(n => n.what === 'cec' || n.what === 'live'), 'so there is nothing to warn about');
  ok(!!binds['400'], 'over an app it is ours');
  reached.length = 0;
  f.presses.foreground('com.webos.app.hdmi2');
  ok(!binds['400'] && !!binds['435'], 'with a box in front the bind is gone; the other button keeps its own');
  await tap(400);
  ok(reached.join() === '400' && (await done()) === '', 'the box gets the button');
  const n = writes;
  f.presses.foreground('com.webos.app.hdmi2');
  f.presses.foreground('com.webos.app.hdmi3');
  ok(writes === n, 'nothing is written again while nothing changes');
  f.presses.foreground('com.calmtv.live');
  ok(!binds['400'], 'Live TV gets it too');
  f.presses.foreground('film');
  ok(binds['400'].command === hook.PRESS_COMMAND + '400 news', 'back in an app it is ours again');
  r = await post({ code: '400', app: 'hdmi', keep: false });
  ok(
    yellow().notes.some(x => x.what === 'cec') && !yellow().notes.some(x => x.what === 'live'),
    'taking it from devices is possible, and said'
  );
  f.presses.foreground('com.webos.app.hdmi1');
  ok(!!binds['400'], 'then it is ours there as well');
  await post({ code: '400', slot: 'long', id: '__network', app: 'com.webos.app.hdmi1' });
  front = 'com.webos.app.hdmi1';
  await tap(400, 800);
  ok((await done()) === '__network', 'one input can have its own rule');
  f.presses.foreground('film');
  front = 'film';
  // the button was let go only just now: the command still comes
  await post({ code: '400', app: 'songs', keep: true });
  front = 'songs';
  await tap(400);
  ok((await done()) === '', 'in the seconds before the bind is gone the button does nothing wrong');
  front = 'film';

  // ---- conflicts
  const about = (code, app, b, o) =>
    notes(code, app, b, Object.assign({ apps: installed, taken: [] }, o))
      .map(x => x.what + (x.slot || '') + (x.app || ''))
      .join();
  ok(
    about('435', 'film', { double: 'film', long: 'gone.app' }) === 'samedouble,gonelong,waits',
    'the same use twice, and an app that is not there, are said'
  );
  ok(
    about('435', 'film', { apps: { news: { single: 'film' }, 'gone.app': '__lg' } }) === 'samesinglenews,gonegone.app',
    'also for one app'
  );
  ok(about('365', 'film', undefined, { taken: ['365'] }) === 'taken,cec,live', 'a button Calm TV uses now');
  ok(about('435', 'film', undefined, { apps: [] }) === '', 'without a list of apps none is called missing');
  for (const b of [
    { code: '999', slot: 'long', id: 'news' },
    { code: '435', slot: 'triple', id: 'news' },
    { code: '435', slot: 'long', id: '__reboot' },
    { code: '435', slot: 'single', id: '' },
    { code: '435', slot: 'long', id: 'news', app: '../x' },
    { code: '435', keep: true },
    {},
  ])
    ok((await post(b)).code === 400, 'refused: ' + JSON.stringify(b));
  for (let i = 0; i < 9; i++) r = await post({ code: '435', slot: 'single', id: 'songs', app: 'app' + i });
  ok(r.code === 400 && Object.keys(conf.get().presses['435'].apps).length === 8, 'eight apps for one button at most');

  // ---- undo
  const all = () => JSON.stringify([conf.get().remap, conf.get().presses]);
  const one = all();
  await call(f.inputkey, '/api/remap', 'POST', { code: '435', remove: true });
  ok(!conf.get().presses['435'], 'a button given back keeps no other uses');
  r = await post({ undo: true });
  ok(all() === one && r.j.buttons.length === 2 && !!binds['435'], 'undo brings the button and all its uses back');
  let left = r.j.undo;
  while (left) left = (await post({ undo: true })).j.undo;
  ok((await post({ undo: true })).code === 409, 'ten steps at most, then there is nothing more to undo');
  await post({ code: '400', slot: 'long', id: '' });

  // ---- the rest
  await call(f.presses, '/api/press', 'POST', { run: '__pointer' });
  await call(f.presses, '/api/press', 'POST', { run: '__screen' });
  ok((await done(20)) === '__pointer,__screen', 'actions of a single press come through appkey.sh');
  ok(
    (await call(f.presses, '/api/press', 'POST', { run: '__reboot' })).code === 400 &&
      (await call(f.presses, '/api/press', 'POST', { code: '1;x' })).code === 400,
    'and no others'
  );
  // a named action
  const act = '__act.0123456789ab';
  f.actions = { names: () => [{ id: '0123456789ab', name: 'Evening' }], press: async id => did.push('act ' + id) };
  ok(
    presses.target(act) && !presses.target('__act.') && !presses.target('__act.0123456789AB') && !presses.target('__act.0123456789ab;x'),
    'only the id of an action'
  );
  await call(f.presses, '/api/press', 'POST', { run: act });
  ok((await done(20)) === 'act 0123456789ab', 'a named action comes through appkey.sh');
  ok((await call(f.presses, '/api/press', 'POST', { run: '__act.x' })).code === 400, 'and nothing that only looks like one');
  await post({ code: '435', slot: 'double', id: act });
  await tap(435);
  await tap(435);
  ok((await done()) === 'act 0123456789ab', 'also pressed twice');
  const gone = async () =>
    (await f.presses.state()).buttons.find(b => b.code === '435').notes.some(n => n.what === 'gone' && n.slot === 'double');
  ok(!(await gone()), 'an action that is there is fine');
  f.actions.names = () => [];
  ok(await gone(), 'one that was removed is said');
  await post({ code: '435', slot: 'double', id: 'news' });
  refuse = true;
  await post({ code: '435', slot: 'double', id: 'news' });
  await tap(435);
  await done();
  refuse = false;
  await tap(435);
  ok((await done()) === 'film', 'an app that does not start does not block the next press');
  fs.unlinkSync(LOG);
  await call(f.presses, '/api/press', 'POST', { code: '435' });
  ok((await done()) === 'film', 'without the hook’s log a press still opens the app');
  ok(
    tmp.length > 0 && hook.binds({}, false, '241', '', '', { 435: 'film' }, [])['435'].command === hook.APP_COMMAND + 'film',
    'a button without other uses keeps its old command'
  );
});
