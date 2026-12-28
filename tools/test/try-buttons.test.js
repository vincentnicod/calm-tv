// "Try the buttons": the remote's buttons are pressed and only said what they would do (presses.js). The remote, the input hook (it reads its
// binds once a second, as on the TV) and the apps are simulated. Whatever a press would start, set or save is counted: it must be nothing.
const fs = require('fs');
const { ok, req, run, call, sleep, memoryConfig } = require('./lib');
const hook = req('inputhook');
const P = req('paths');
const { gesture } = req('presses');

run(async () => {
  // ---- the decision itself
  const both = { single: 'a', double: 'b', long: 'c' };
  const all = does => ['single', 'double', 'long'].map(s => gesture(does, s)).join();
  ok(all(both) === 'single,double,long', 'each kind of press is told from the others');
  ok(all({ single: 'a' }) === 'single,single,single', 'a button with one use knows one press');
  ok(all({ single: 'a', double: 'b' }) === 'single,double,single', 'held without a use for it: the single one');
  ok(all({ single: 'a', long: 'c' }) === 'single,single,long', 'two presses without a use for them: the single one');

  const did = [];
  let front = 'com.calmtv.calm.native',
    clock = 0; // added to the real one
  const conf = memoryConfig({
    options: { inputKey: true },
    keys: { input: '241' },
    remap: { 435: 'film', 436: 'news', 400: 'songs' },
    presses: {
      435: { double: 'news', long: '__screen', apps: { songs: { double: '__quick' }, news: '__lg' } },
      400: { long: '__network', apps: { hdmi: '__lg', live: '__lg' } },
    },
  });
  const kept = () => JSON.stringify(conf.get());
  const LOG = P.HOOK_LOG;
  fs.writeFileSync(LOG, 'InputHook initialized\nlib_main returned: 0\n');
  let binds = {},
    seen = {}; // what the hook knows
  const f = {};
  const fake = Object.assign({}, hook, {
    setRemap: g => (fake.remap = g),
    setMore: g => (fake.more = g),
    setVoiceKey() {},
    setGuideKey() {},
    ensure: () => {
      binds = hook.binds(binds, true, '241', '', '', fake.remap(), fake.more());
    },
  });
  setInterval(() => (seen = binds), 1000).unref();
  const ctx = {
    config: conf,
    now: () => Date.now() + clock,
    luna: async uri => (did.push(uri), { returnValue: true }),
    feature: n => f[n],
    inputhook: fake,
    profile: { get: () => ({ pickerMode: 'ondemand' }) }, // the picker asks the TV nothing by itself
  };
  f.apps = {
    apps: async () => [],
    front: async () => ({ appId: front }),
    openInput: async id => did.push(id),
    openSwitch: async () => did.push('__switch'),
  };
  f.quick = { open: async p => did.push('__' + p), screenOff: async () => did.push('__screen'), set: async () => did.push('set') };
  f.native = { pointer: () => did.push('__pointer') };
  f.actions = { run: async () => did.push('scene'), press: async () => did.push('scene'), names: () => [] };
  f.inputkey = req('inputkey').create(ctx);
  f.presses = req('presses').create(ctx);
  f.inputkey.start();
  f.inputkey.ensure();
  seen = binds;
  const ordinary = JSON.stringify(binds);

  const event = (code, state) =>
    fs.appendFileSync(LOG, `[INFO] lginput_uinput_send_button called: keyid=${code}, state=${state} uinput_code=${code}\n`);
  const reached = [];
  function down(code) {
    event(code, 1);
    const c = (seen[code] || {}).command || '';
    if (!c) reached.push(code);
    else if (c.indexOf(hook.PRESS_COMMAND + code + ' ') === 0) call(f.presses, '/api/press', 'POST', { code: String(code) });
    else did.push('direct ' + c.split(' ').pop());
  }
  async function tap(code, ms) {
    down(code);
    await sleep(ms || 60);
    event(code, 0);
  }
  const post = b => call(f.presses, '/api/presses', 'POST', b).then(r => r.j);
  // whoever tries the buttons asks once in a while, as Home and the phone do
  let who = null,
    last = null;
  const ask = async more => {
    const r = await post(Object.assign({ try: who }, more));
    last = r.try ? r.try.last : null;
    return r;
  };
  async function begin(more) {
    who = (await post(Object.assign({ try: true }, more))).try.id;
    for (let i = 0; i < 40 && !(await ask()).try.ready; i++) await sleep(100);
  }
  const say = l => (l ? [l.slot, l.own ? 'own' : l.id, l.place || 'everywhere'].join(' ') : 'nothing');
  const result = async ms => (await sleep(ms || 520), await ask(), say(last));

  const before = kept();
  const lines = [];
  const log = console.log;
  console.log = t => (lines.push(t), /^(ok|FAIL)/.test(t) && log(t));
  ok((await call(f.presses, '/api/presses')).j.tries === true, 'the service says that it can');
  const first = await post({ try: true });
  ok(first.try.ready === false && first.try.last === null, 'it is not ready before the hook has read its binds');
  await begin();
  ok(
    ['400', '435', '436'].every(c => seen[c].command.indexOf(hook.PRESS_COMMAND) === 0),
    'when it is, every taught button asks the service'
  );

  // ---- the remote
  await tap(435);
  ok((await result()) === 'single film everywhere', 'one press');
  await tap(435);
  await sleep(120);
  await tap(435);
  ok((await result()) === 'double news everywhere', 'two quick ones');
  await tap(435, 900);
  ok((await result(60)) === 'long __screen everywhere', 'held');
  down(435);
  for (let i = 0; i < 8; i++) {
    await sleep(100);
    down(435);
  }
  event(435, 1); // the command of the last repeat comes after the release
  setTimeout(() => call(f.presses, '/api/press', 'POST', { code: '435' }), 160);
  event(435, 0);
  ok((await result()) === 'long __screen everywhere', 'a button that repeats while it is held, also after it is let go');
  await tap(435);
  ok((await result()) === 'single film everywhere', 'and the press after it is a new one');
  await tap(436);
  ok((await result(60)) === 'single news everywhere', 'a button with nothing but its app says so at once');

  // ---- the app in front, really or as chosen
  front = 'songs';
  await tap(435);
  await sleep(120);
  await tap(435);
  ok((await result()) === 'double __quick songs', 'the rule of the app in front wins');
  await tap(435);
  ok((await result()) === 'single film everywhere', 'where it has none, the one for everywhere');
  front = 'com.webos.app.hdmi2';
  f.presses.foreground(front);
  await sleep(1100); // the hook would know by now if the button were let go
  await tap(400);
  ok((await result(60)) === 'single own hdmi' && !reached.length, 'a button left to HDMI devices: said, and it does not reach the device');
  front = 'com.calmtv.calm.native';
  f.presses.foreground(front);
  const as = async (place, code, slot) => (await ask({ front: place, code, slot }), say(last));
  ok((await as('songs', '435', 'double')) === 'double __quick songs', 'without the remote: a chosen app and press');
  ok((await as('news', '435', 'long')) === 'long own news', 'left to one app');
  ok((await as('live', '400', 'long')) === 'long own live', 'left to Live TV');
  ok((await as('com.webos.app.hdmi3', '400', 'long')) === 'long own hdmi', 'one input has the rule for all of them');
  ok((await as('', '400', 'double')) === 'single songs everywhere', 'two presses where one is known');
  ok((await as('', '999', 'single')) === 'single songs everywhere', 'a button that was not taught changes nothing');
  await call(f.presses, '/api/press', 'POST', { run: '__screen' });
  ok(!did.length && kept() === before, 'nothing was started, set or saved: ' + did.join());
  ok(!lines.some(l => /remote buttons/.test(l)), 'and no press is in the log');

  // ---- the end
  down(436); // still held at the end
  await sleep(60);
  ok((await ask({ stop: true })).ended === 'stop', 'stopped');
  ok((await ask()).try === null && last === null, 'the last press is forgotten');
  for (let i = 0; i < 14; i++) {
    await sleep(100);
    down(436);
  }
  event(436, 0);
  ok(!did.length, 'a button held over the end starts nothing while it repeats: ' + did.join());
  await tap(435);
  await sleep(520);
  ok(did.splice(0).join() === 'film', 'the next press is a real one');
  await sleep(3400);
  ok(JSON.stringify(binds) === ordinary && JSON.stringify(seen) === ordinary, 'the binds are the ones from before, and the hook knows');
  await tap(436);
  ok(did.splice(0).join() === 'direct news', 'also without the service');

  // Back at once: the hook compares whole seconds, so the binds must not change twice in one
  let changes = [];
  const ensure = fake.ensure;
  fake.ensure = () => {
    const was = JSON.stringify(binds);
    ensure();
    if (JSON.stringify(binds) !== was) changes.push(Date.now());
  };
  who = (await post({ try: true })).try.id;
  await sleep(50);
  await ask({ stop: true });
  who = (await post({ try: true })).try.id;
  await ask({ stop: true });
  await sleep(2600);
  ok(
    JSON.stringify(binds) === ordinary && changes.length > 1 && changes.every((t, i) => !i || t - changes[i - 1] > 1000),
    'in and out at once: the hook misses no change'
  );
  fake.ensure = ensure;

  // ---- nobody asks any more, and a minute without a press
  await begin();
  clock += 3000;
  await sleep(600);
  ok(!!(await ask()).try, 'a slow phone is not a lost one');
  clock += 4100;
  await sleep(600);
  ok((await ask()).ended === 'gone', 'a phone that is gone ends it');
  await tap(435);
  await sleep(520);
  ok(did.splice(0).join() === 'film', 'and the buttons work');
  await begin();
  const pass = async ms => {
    for (; ms > 0; ms -= 3000) {
      clock += Math.min(ms, 3000);
      await ask();
    }
    await sleep(600);
  };
  await pass(50000);
  await tap(435);
  await result();
  await pass(50000);
  ok(!!(await ask()).try, 'each press starts the minute again');
  await pass(12000);
  ok((await ask()).ended === 'time', 'after a minute without one it ends by itself');

  // ---- two at once
  await begin();
  const tv = who;
  await begin();
  ok((await post({ try: tv })).ended === 'other' && !!(await ask()).try, 'the last one to begin has it, the other is told');
  await post({ try: tv, stop: true });
  ok(!!(await ask()).try, 'and cannot end it');
  await call(f.inputkey, '/api/remap', 'POST', { learn: 'film' });
  ok((await ask()).ended === 'other', 'a button being taught on the TV ends it');
  ok((await post({ try: true })).error === 'teaching', 'and it does not begin meanwhile, or the press would be saved');
  await call(f.inputkey, '/api/remap', 'POST', { cancel: true });

  // ---- rules that are not saved yet, from the phone's page
  await begin({ buttons: { 435: 'songs', 999: 'film', 436: '__reboot' }, presses: { 435: { long: '__switch' }, 400: { long: 'film' } } });
  ok((await as('', '435', 'long')) === 'long __switch everywhere', 'a rule that is not saved');
  await tap(435);
  ok((await result()) === 'single songs everywhere', 'also with the remote');
  ok((await as('', '400', 'long')) === 'long own everywhere', 'a button about to be given back');
  ok((await as('', '436', 'single')) === 'single own everywhere', 'anything unknown is nothing');
  // a key that Calm TV uses itself
  conf.update('test', c => void (c.keys.guide = '436'));
  await ask({ code: '436', slot: 'single' });
  ok(last.taken && !last.id, 'a button Calm TV uses itself says so');
  conf.update('test', c => void delete c.keys.guide);
  await ask({ stop: true });
  ok(!did.length && kept() === before, 'nothing was started or saved in all this: ' + did.join());
  ok((await ask({ stop: true })).try === null && (await post({ try: {} })).ended === 'gone', 'anything else is over');
  console.log = log;
});
