// The input hook (inputhook.js): which of LG's processes it goes into (issue 23: hooked into micomservice, HDMI-CEC control of
// other devices and eARC stopped working).
const fs = require('fs'),
  path = require('path');
const { ok, req, run, call, sleep, memoryConfig } = require('./lib');

const PROC = process.env.CALMTV_PROC;
const proc = (pid, name) => {
  fs.mkdirSync(path.join(PROC, String(pid)));
  fs.writeFileSync(path.join(PROC, String(pid), 'comm'), name + '\n');
};

run(async () => {
  const hook = req('inputhook');
  proc(100, 'micomservice');
  proc(200, 'lginput2');
  proc(300, 'tvservice');
  proc(400, 'bash');
  let p = hook.procs();
  ok(
    p.length === 1 && p[0].name === 'lginput2',
    "where LG's input service runs, the hook goes only into lginput2, never into micomservice"
  );
  fs.unlinkSync(path.join(PROC, '200', 'comm'));
  fs.rmdirSync(path.join(PROC, '200'));
  p = hook.procs();
  ok(
    p
      .map(x => x.name)
      .sort()
      .join() === 'micomservice,tvservice',
    'firmware without lginput2: the other input processes, as before'
  );

  // ---- remote buttons given to apps (Customise > Remote buttons) ----
  const A = hook.APP_COMMAND;
  const cur = {
    400: { action: 'exec', command: 'sh /somewhere/else.sh' },
    435: { action: 'exec', command: A + 'old.app' },
    999: { action: 'exec', command: A + 'gone.app' },
  };
  const b = hook.binds(cur, true, '241', '', '', {
    435: 'com.example.streamtv',
    437: 'com.webos.app.hdmi1',
    241: 'x.y',
    114: 'z.z',
    abc: 'q.q',
    500: 'bad id!',
  });
  ok(
    b[400].command === 'sh /somewhere/else.sh' &&
      b[435].command === A + 'com.example.streamtv' &&
      b[437].command === A + 'com.webos.app.hdmi1' &&
      !b[999] &&
      !b[114] &&
      !b[500] &&
      !b.abc &&
      /inputkey\.sh$/.test(b[241].command),
    "binds: a button opens its app; anyone else's bind is kept; a reserved button (volume), the Input key and a bad id are refused"
  );
  ok(
    JSON.stringify(hook.binds(b, true, '241', '', '', {})) === JSON.stringify({ 400: cur[400], 241: b[241] }),
    'binds: no buttons left, none of ours stay'
  );
  ok(
    Object.keys(
      hook.cleanRemap({ 1: 'a.a', 2: 'b.b', 3: 'c.c', 4: 'd', 5: 'e', 6: 'f', 7: 'g', 8: 'h', 9: 'i', 10: 'j', 11: 'k', 12: 'l', 13: 'm' })
    ).length === 12 && JSON.stringify(hook.cleanRemap(['x'])) === '{}',
    'at most twelve buttons, and only from an object'
  );

  // the API, with a stand-in for the hook
  let attached = false,
    press = null,
    ensured = 0;
  const fakeHook = {
    cleanRemap: hook.cleanRemap,
    RESERVED: hook.RESERVED,
    hookInfo: () => ({ attached }),
    startLearn() {
      press = null;
    },
    learnState: () => (press ? { state: 'got', code: press } : { state: 'waiting' }),
    ensure() {
      ensured++;
    },
    setVoiceKey() {},
    setGuideKey() {},
    setRemap() {},
  };
  const conf = memoryConfig({ options: { inputKey: true }, keys: { input: '241' }, dock: ['x'] });
  const ik = req('inputkey').create({
    config: conf,
    luna: async () => ({ returnValue: true }),
    profile: { get: () => ({ pickerMode: 'overlay' }) },
    feature: () => null,
    inputhook: fakeHook,
  });
  const post = bd => call(ik, '/api/remap', 'POST', bd);
  let r = await post({ learn: 'bad id!' });
  ok(r.code === 400, 'a bad app id is refused');
  r = await post({ learn: 'com.example.streamtv' });
  ok(r.j.error === 'unsupported' && !r.j.learning, "without the hook in LG's input service, nothing waits for a button");
  attached = true;
  r = await post({ learn: 'com.example.streamtv' });
  ok(r.j.learning.state === 'waiting' && r.j.learning.app === 'com.example.streamtv', 'learning: waiting for the button');
  press = '435';
  await sleep(600);
  r = await call(ik, '/api/remap');
  ok(
    r.j.learning.state === 'saved' &&
      r.j.learning.code === '435' &&
      JSON.stringify(r.j.buttons) === '[{"code":"435","app":"com.example.streamtv"}]' &&
      ensured > 0,
    'the button pressed is saved by the service itself and the binds are written'
  );
  await post({ learn: 'com.example.streamtv' });
  press = '436';
  await sleep(600);
  ok(
    JSON.stringify(conf.get().remap) === '{"436":"com.example.streamtv"}',
    'teaching another button to the same app moves it (one button per app)'
  );
  await post({ learn: 'youtube.leanback.v4' });
  press = '241';
  await sleep(600);
  r = await call(ik, '/api/remap');
  ok(r.j.learning.state === 'taken' && !conf.get().remap['241'], 'the Input key is never given to an app');
  // the settings cannot be written: it runs from a timer, where an error that nobody catches ends the service
  const put = conf.update;
  conf.update = () => {
    throw new Error('the settings cannot be read (EIO). Nothing was changed');
  };
  await post({ learn: 'youtube.leanback.v4' });
  press = '437';
  await sleep(600);
  conf.update = put;
  r = await call(ik, '/api/remap');
  ok(r.j.learning.state === 'failed' && !conf.get().remap['437'], 'a button that cannot be saved is not said to be');
  await post({ learn: 'youtube.leanback.v4' });
  press = '115';
  await sleep(600);
  r = await call(ik, '/api/remap');
  ok(r.j.learning.state === 'taken' && !conf.get().remap['115'], 'nor is volume');
  r = await post({ code: '436', app: 'com.webos.app.hdmi1' });
  ok(
    JSON.stringify(r.j.buttons) === '[{"code":"436","app":"com.webos.app.hdmi1"}]',
    'a button can be given to another app (here an HDMI input)'
  );
  r = await post({ code: '436', app: '__quick' });
  ok(
    r.j.buttons[0].app === '__quick' &&
      hook.binds({}, false, '241', '', '', { 436: '__quick' })[436].command === hook.APP_COMMAND + '__quick' &&
      (await post({ code: '436', app: '_x' })).code === 400,
    'a button can open the Quick settings panel (appkey.sh __quick); no other made-up name'
  );
  r = await post({ code: '436', app: 'com.webos.app.hdmi1' });
  r = await post({ code: '777', app: 'com.webos.app.hdmi1' });
  ok(r.code === 400, 'only a button already taught can be changed');
  r = await post({ code: '436', app: '__switch' });
  ok(
    r.j.buttons[0].app === '__switch' &&
      hook.binds({}, false, '241', '', '', { 436: '__switch' })[436].command === hook.APP_COMMAND + '__switch',
    'an explicitly chosen spare key opens Switch'
  );
  await post({ learn: '__switch' });
  press = '102';
  await sleep(600);
  r = await call(ik, '/api/remap');
  ok(r.j.learning.state === 'taken' && !conf.get().remap['102'], 'Switch cannot claim Home');
  r = await post({ code: '436', remove: true });
  ok(
    r.j.buttons.length === 0 && conf.get().dock[0] === 'x' && conf.get().options.inputKey === true,
    'removing gives the button back to LG; other settings stay'
  );
  {
    const update = conf.update;
    await post({ learn: 'com.example.streamtv' });
    conf.update = () => {
      throw Object.assign(new Error('full'), { code: 'ENOSPC' });
    };
    press = '437';
    await sleep(600);
    conf.update = update;
    r = await call(ik, '/api/remap');
    ok(r.j.learning.state === 'failed' && !r.j.buttons.length, 'a button that cannot be saved is said, and the service goes on');
  }
  {
    // the time of one button (46 s, here 0.8) does not end the next one's
    const real = global.setTimeout;
    global.setTimeout = /** @type {any} */ ((f, ms) => real(f, ms === 46000 ? 800 : ms));
    await post({ learn: 'com.example.streamtv' });
    press = '241';
    await sleep(500);
    await post({ learn: 'youtube.leanback.v4' });
    await sleep(500);
    const then = (await call(ik, '/api/remap')).j.learning.state;
    await sleep(500);
    global.setTimeout = real;
    r = await call(ik, '/api/remap');
    ok(
      then === 'waiting' && r.j.learning.state === 'timeout',
      'a second button has its own time (' + then + ', ' + r.j.learning.state + ')'
    );
  }
  await post({ learn: 'com.example.streamtv' });
  r = await post({ cancel: true });
  ok(r.j.learning === null, 'learning can be cancelled');

  // ---- the hook compares whole seconds of the file's time ----
  const file = path.join(process.env.CALMTV_HOOK_CFG, 'keybinds.json'),
    seconds = () => Math.floor(fs.statSync(file).mtimeMs / 1000);
  const real = Date.now;
  let app = 0;
  const change = () => {
    const id = 'app.number' + ++app;
    hook.setRemap(() => ({ 400: id }));
    hook.ensure(false, '');
    return seconds();
  };
  try {
    const first = change(),
      quick = [change(), change(), change()];
    ok(
      quick.every((t, i) => t > (i ? quick[i - 1] : first)) &&
        JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8'))).includes('number4'),
      'four changes in one second have four times: the hook reads the last one'
    );
    hook.ensure(false, '');
    ok(seconds() === quick[2], 'nothing changed: nothing is written');
    Date.now = () => real() - 86400000;
    ok(change() > quick[2], 'also when the clock of the TV was set back');
  } finally {
    Date.now = real;
  }

  // ---- a file of binds that cannot be read, or is damaged ----
  const aside = file + '.damaged',
    others = JSON.stringify({ 77: { action: 'exec', command: 'somebody else' } });
  fs.writeFileSync(file, others);
  const readFile = fs.readFileSync,
    error = console.error,
    said = [];
  console.error = (...a) => said.push(a.join(' '));
  fs.readFileSync = /** @type {any} */ (
    (f, o) => {
      if (f === file) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
      return readFile(f, o);
    }
  );
  hook.ensure(true, '');
  fs.readFileSync = readFile;
  ok(
    readFile(file, 'utf8') === others && /EIO/.test(said.join()),
    "binds that cannot be read for a moment are not replaced, and it's said"
  );
  hook.ensure(true, '');
  ok(/somebody else/.test(readFile(file, 'utf8')) && /inputkey/.test(readFile(file, 'utf8')), 'the next time ours are added to them');
  for (const bad of ['{"77":{"action":"ex', '[1]', 'null']) {
    fs.writeFileSync(file, bad);
    hook.ensure(true, '');
    hook.ensure(true, '');
    ok(
      readFile(aside, 'utf8') === bad && !fs.existsSync(aside + '-2') && /inputkey/.test(readFile(file, 'utf8')),
      'damaged ones (' + bad + ') are set aside once'
    );
    fs.unlinkSync(aside);
  }
  console.error = error;
});
