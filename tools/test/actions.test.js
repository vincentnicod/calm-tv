// Named actions (helper/actions.js): what is kept, that a sensitive one waits for a yes, that a preview reaches nobody, and what is sent to
// Home Assistant, here a stand-in.
const fs = require('fs'),
  path = require('path');
const { ok, call, req, serve, sleep, run } = require('./lib');
const { create, checked } = req('actions'),
  answers = req('answers');

// as Home does it: with the version it read last
const post = async (a, id, confirmed, version) => {
  const now = a.list().find(x => x.id === id) || {};
  return (await call(a, '/api/native/actions', 'POST', { id, confirmed, version: version || now.version })).j;
};

run(async () => {
  const heard = [];
  let status = 200;
  const house = await serve((q, res) => {
    let b = '';
    q.on('data', c => (b += c));
    q.on('end', () => {
      heard.push([q.method, q.url, b, q.headers.authorization]);
      res.statusCode = status;
      res.end(
        q.url === '/api/states'
          ? JSON.stringify([
              { entity_id: 'script.b', attributes: { friendly_name: 'Lock up' } },
              { entity_id: 'light.kitchen', attributes: { friendly_name: 'Kitchen' } },
              { entity_id: 'scene.a', attributes: { friendly_name: 'Evening' } },
            ])
          : '[]'
      );
    });
  });
  let ha = { url: house.url, token: 'made-up-token' };
  answers.init(() => ({ ha }));
  const did = [];
  let slow = null;
  const parts = {
    quick: {
      state: async () => ({
        picture: { value: 'cinema', values: ['cinema', 'filmMaker'] },
        sound: { values: [] },
        sleep: { values: ['off', '30'] },
      }),
      set: async (k, v) => {
        did.push(k + ' ' + v);
        if (slow) await slow;
        if (v === 'bad') throw new Error('not offered');
      },
      screenOff: async () => did.push('screen'),
      open: async (panel, more) => panels.push(panel + ' ' + JSON.stringify(more)),
    },
    apps: { openApp: async id => did.push('app ' + id) },
  };
  const panels = [];
  let clock = Date.now();
  const a = create({ feature: n => parts[n], now: () => clock });

  // what is kept
  const scene = { do: 'ha', id: 'scene.a', name: 'Evening', extra: 1 };
  ok(
    [
      { name: 'x', steps: [] },
      { name: ' ', steps: [scene] },
      { name: 'x', steps: [{ do: 'ha', id: 'lock.front' }] },
      { name: 'x', steps: [{ do: 'ha', id: 'scene.a/../../x' }] },
      { name: 'x', steps: [scene, { do: 'shell', value: 'reboot' }] },
      { name: 'x', steps: Array(7).fill(scene) },
      null,
    ].every(x => checked(x) === null),
    'only known steps, never a part of an action'
  );
  const kept = a.set({
    name: 'Movie\u202e night',
    steps: [scene, { do: 'picture', value: 'filmMaker' }, { do: 'app', id: 'example.films', name: 'Films' }],
  });
  const night = kept.actions[0];
  ok(night.ask === true && night.name === 'Movie  night' && !('extra' in night.steps[0]), 'a new action asks first');
  ok((fs.statSync(path.join(process.env.CALMTV_DIR, 'native', 'actions.json')).mode & 0o777) === 0o600, 'kept for root only');

  // the preview and the question
  const list = (await call(a, '/api/native/actions')).j.actions;
  ok(list.length === 1 && list[0].steps.length === 3 && !heard.length && !did.length, 'the preview reaches nobody');
  let r = await post(a, night.id);
  ok(r.error === 'confirm' && !heard.length && !did.length, 'without a yes nothing happens');
  r = await post(a, night.id, true);
  ok(r.ok && r.done === 3 && did.join() === 'picture filmMaker,app example.films', 'then every step in its order');
  ok(
    JSON.stringify(heard) === JSON.stringify([['POST', '/api/services/scene/turn_on', '{"entity_id":"scene.a"}', 'Bearer made-up-token']]),
    'Home Assistant is sent the one scene'
  );
  ok(
    (await post(a, 'ffffffffffff', true)).error === 'gone' && (await post(a, undefined, true)).error === 'gone',
    'an unknown action is refused'
  );

  // one that fails stops there
  did.length = heard.length = 0;
  status = 500;
  r = await post(a, night.id, true);
  ok(r.error === 'step' && r.done === 0 && !did.length, 'a step that fails ends it');
  status = 200;
  const quiet = a.set({ name: 'Quiet', ask: false, steps: [{ do: 'sleep', value: '30' }, { do: 'sound', value: 'bad' }, { do: 'screen' }] })
    .actions[1];
  r = await post(a, quiet.id, true);
  ok(r.error === 'step' && r.done === 1 && r.step.do === 'sound' && did.join() === 'sleep 30,sound bad', 'and says which');
  let go;
  slow = new Promise(res => (go = res));
  const first = post(a, quiet.id, true);
  await new Promise(res => setTimeout(res, 5));
  ok((await post(a, quiet.id, true)).error === 'busy', 'one at a time');
  go();
  await first;

  // editing
  ok(a.set(Object.assign({}, quiet, { name: 'Silent' })).actions.map(x => x.name)[1] === 'Silent', 'changed in its place');
  ok(a.drop(night.id).actions.length === 1, 'removed');
  for (let i = 0; i < 19; i++) a.set({ name: 'n' + i, steps: [scene] });
  ok(a.list().length === 20 && a.set({ name: 'more', steps: [scene] }).error === 'actions', 'twenty at most');

  // a yes is for what was on the screen
  a.drop(a.list()[19].id);
  did.length = heard.length = 0;
  const film = a
    .set({ id: 'abcdefabcdef', name: 'Film', steps: [{ do: 'app', id: 'example.before', name: 'Before' }, { do: 'screen' }] })
    .actions.pop();
  const send = more => call(a, '/api/native/actions', 'POST', Object.assign({ id: film.id }, more)).then(x => x.j);
  const next = a
    .set(Object.assign({}, film, { steps: [{ do: 'app', id: 'example.after', name: 'After' }, { do: 'screen' }] }))
    .actions.pop();
  r = await send({ confirmed: true, version: film.version });
  ok(
    r.error === 'confirm' && r.action.version === next.version && r.action.steps[0].id === 'example.after' && !did.length,
    'changed since: refused before the first step, with the steps as they are now'
  );
  for (const [name, more] of [
    ['no version, as an older Home sends it', { confirmed: true }],
    ['a version of nothing', { confirmed: true, version: '' }],
    ['a version that is no text', { confirmed: true, version: [next.version] }],
    ['the version without a yes', { version: next.version }],
    ['a yes that is not true', { confirmed: 'true', version: next.version }],
  ]) {
    r = await send(more);
    ok(r.error === 'confirm' && r.action.id === film.id && !did.length, 'refused: ' + name);
  }
  r = await send({ confirmed: true, version: r.action.version });
  ok(r.ok && did.join() === 'app example.after,screen', 'a yes to these steps carries out these');
  // one that only opens an app, not asked: an older Home still can, but not with the version of something else
  did.length = 0;
  const open = a.set({ id: film.id, name: 'Film', ask: false, steps: [{ do: 'app', id: 'example.films', name: 'Films' }] }).actions.pop();
  r = await send({ version: next.version });
  ok(open.ask === false && r.error === 'confirm' && !did.length, 'one press, but it was another action when it was read');
  ok(
    (await send({ confirmed: false })).ok && (await send({ version: open.version })).ok && did.length === 2,
    'one press is enough for what is harmless'
  );
  a.drop(film.id);

  // its maker decides whether it asks, whatever the steps are
  did.length = heard.length = 0;
  for (const s of [scene, { do: 'ha', id: 'script.b', name: 'Lock up' }, { do: 'screen' }]) {
    const steps = [{ do: 'sleep', value: '30' }, s],
      kind = s.id || s.do;
    const asks = a.set({ id: film.id, name: 'Asks', steps }).actions.pop();
    ok(asks.ask === true && !('chosen' in asks), kind + ': asks when nobody said otherwise');
    r = await send({ version: asks.version });
    ok(
      r.error === 'confirm' && (await send({ confirmed: true })).error === 'confirm' && !did.length && !heard.length,
      kind + ': without a yes to these steps not even the step before it'
    );
    const quick = a.set({ id: film.id, name: 'At once', ask: false, steps }).actions.pop();
    ok(
      quick.ask === false && (await send({ version: asks.version })).error === 'confirm' && !did.length,
      kind + ': not the version before'
    );
    r = await send({});
    ok(r.ok && r.done === 2 && did.length + heard.length === 2, kind + ': "Run at once" does, once');
    did.length = heard.length = 0;
  }

  // on a button of the remote
  const rest = () => sleep(20);
  let quick = a.set({ id: film.id, name: 'At once', ask: false, steps: [{ do: 'sleep', value: '30' }, scene] }).actions.pop();
  await a.press(film.id);
  await rest();
  ok(did.join() === 'sleep 30' && heard.length === 1 && !panels.length, 'one that runs at once does, without a panel');
  for (let i = 0; i < 5; i++) {
    clock += 300;
    await a.press(film.id);
  }
  await rest();
  ok(did.length === 1 && heard.length === 1, 'the button held down is one press');
  clock += 5000;
  a.set({ id: film.id, name: 'Asks', steps: quick.steps });
  await a.press(film.id);
  ok(panels.pop() === 'act {"act":"' + film.id + '"}' && did.length === 1, 'one that asks opens its steps and does nothing yet');
  r = await send({ leave: true });
  ok(r.error === 'confirm' && r.action.steps.length === 2 && did.length === 1, 'the panel needs a yes to these steps too');
  r = await send({ leave: true, confirmed: true, version: r.action.version });
  await rest();
  ok(r.ok && did.length === 2 && heard.length === 2 && !panels.length, 'a yes runs it, and nobody waits for the end');
  clock += 5000;
  a.set({
    id: film.id,
    name: 'Breaks',
    ask: false,
    steps: [
      { do: 'sleep', value: '30' },
      { do: 'sound', value: 'bad' },
    ],
  });
  await a.press(film.id);
  await sleep(1700);
  ok(panels.join() === 'act {"act":"' + film.id + '","step":2}', 'a step that does not work is said over what is on');
  panels.length = 0;
  slow = new Promise(res => (go = res));
  clock += 5000;
  await a.press(film.id);
  clock += 5000;
  await a.press(film.id);
  ok(panels.pop() === 'act {"act":"' + film.id + '","busy":true}', 'pressed again while it runs: said, not run twice');
  go();
  slow = null;
  await sleep(1700);
  panels.length = did.length = 0;
  a.drop(film.id);
  clock += 5000;
  await a.press(film.id);
  ok(panels.pop() === 'act {"act":"' + film.id + '"}' && !did.length, 'one that was removed does nothing, and the panel says so');
  ok(a.names().every(x => Object.keys(x).join() === 'id,name') && a.names().length === a.list().length, 'their names, without the steps');

  // the second step of three does not work
  did.length = 0;
  const three = a
    .set({ id: film.id, name: 'Three', steps: [{ do: 'sleep', value: '30' }, { do: 'sound', value: 'bad' }, { do: 'screen' }] })
    .actions.pop();
  r = await send({ confirmed: true, version: three.version });
  ok(r.error === 'step' && r.done === 1 && did.join() === 'sleep 30,sound bad', 'a failure at step two: the third is not begun');

  // Home goes away while the first step is under way, over a real connection. Meanwhile a second press
  did.length = 0;
  const long = a.set({ id: film.id, name: 'Long', steps: [{ do: 'sleep', value: '30' }, { do: 'screen' }] }).actions.pop();
  let closed = false,
    finished = false;
  const until = async (condition, event) => {
    const deadline = Date.now() + 5000;
    while (!condition()) {
      if (Date.now() >= deadline) throw new Error('Timed out waiting for ' + event);
      await sleep(5);
    }
  };
  const service = await serve((q, res) => {
    res.once('close', () => (closed = true));
    let b = '';
    q.on('data', c => (b += c));
    q.on('end', async () => {
      await a.handle(q, res, '/api/native/actions', async () => JSON.parse(b));
      finished = true;
    });
  });
  slow = new Promise(res => (go = res));
  const yes = JSON.stringify({ id: film.id, confirmed: true, version: long.version });
  const line = require('http').request({
    hostname: '127.0.0.1',
    port: service.server.address().port,
    path: '/api/native/actions',
    method: 'POST',
  });
  line.on('error', () => {});
  line.end(yes);
  await until(() => did.length, 'step one');
  ok((await send(JSON.parse(yes))).error === 'busy' && did.length === 1, 'pressed again while it runs: refused, nothing runs twice');
  line.abort();
  await until(() => closed, 'the service to observe cancellation');
  go();
  await until(() => finished, 'the cancelled action to finish');
  ok(did.join() === 'sleep 30', 'the connection closed during step one: step two is not begun');
  slow = null;
  r = await send(JSON.parse(yes));
  ok(r.ok && r.done === 2 && did.join() === 'sleep 30,sleep 30,screen', 'and it can run again');
  service.server.close();
  a.drop(film.id);

  // every definition has its own version
  const file = path.join(process.env.CALMTV_DIR, 'native', 'actions.json'),
    same = '0123456789ab';
  const older = [{ id: same, name: 'Old', ask: true, steps: [{ do: 'app', id: 'example.before', name: 'Before' }] }];
  fs.writeFileSync(file, JSON.stringify(older));
  const now = () => a.list()[0].version,
    first1 = now();
  ok(
    /^[0-9a-f]{16}$/.test(first1) && create({ feature: n => parts[n] }).list()[0].version === first1,
    'one from before there were versions has one, the same each time'
  );
  ok(
    a.set(older[0]).actions[0].version === first1 && fs.readFileSync(file, 'utf8') === JSON.stringify(older),
    'kept again as it is: the same version'
  );
  const seen = [first1];
  const two = [
    { do: 'app', id: 'example.after', name: 'After' },
    { do: 'sleep', value: '30' },
  ];
  for (const change of [
    { steps: [{ do: 'app', id: 'example.after', name: 'Before' }] },
    { steps: two },
    { steps: two.slice().reverse() },
    { steps: [two[1], { do: 'sleep', value: '60' }] },
    { ask: false },
    { ask: true },
    { name: 'New' },
  ]) {
    const r2 = a.set(Object.assign({}, a.list()[0], change));
    ok(
      seen.indexOf(r2.actions[0].version) < 0 && now() === r2.actions[0].version,
      'another version after a change of ' + JSON.stringify(change).slice(0, 60)
    );
    seen.push(now());
  }
  a.set(older[0]);
  ok(seen.indexOf(now()) < 0, 'changed back to what it was: still another one');
  seen.push(now());
  a.drop(same);
  a.set(older[0]);
  ok(a.list()[0].id === same && seen.indexOf(now()) < 0, 'removed and made again under the same id: another one');
  ok(
    !('made' in a.list()[0]) && a.set(Object.assign({ made: 'x', version: seen[0] }, older[0])).actions[0].version === now(),
    'a device cannot choose it'
  );

  // what the page can offer
  heard.length = 0;
  let o = await a.offers();
  ok(
    o.ha === 'ok' && o.scenes.map(s => s.name).join() === 'Evening,Lock up' && o.picture.length === 2,
    'scenes and scripts, nothing else of the house'
  );
  ok(heard.length === 1 && heard[0][0] === 'GET', 'reading them changes nothing');
  ha = { url: '', token: '' };
  o = await a.offers();
  ok(o.ha === 'none' && !o.scenes.length && o.sleep.length === 2, 'without Home Assistant the rest is still there');
  house.server.close();

  // actions that cannot be read for a moment, or are damaged
  {
    const kept = fs.readFileSync(file, 'utf8'),
      readFile = fs.readFileSync,
      made = a.list()[0],
      fresh = { name: 'New', steps: [{ do: 'screen' }] };
    fs.readFileSync = /** @type {any} */ (
      (f, o) => {
        if (f === file) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
        return readFile(f, o);
      }
    );
    const r3 = [a.set(fresh), a.drop(made.id), a.list().length];
    fs.readFileSync = readFile;
    ok(
      r3[0].error === 'unreadable' && r3[1].error === 'unreadable' && r3[2] === 0 && readFile(file, 'utf8') === kept,
      'actions that cannot be read for a moment are not replaced'
    );
    ok(a.set(fresh).actions.length === 2 && a.list()[0].id === made.id, 'the next change is made to them');
    // one of a newer version, whose step this one does not know
    const newer = { id: 'fedcba987654', name: 'Later', ask: true, steps: [{ do: 'light', id: 'x' }], made: 'f'.repeat(16) },
      inFile = () => JSON.parse(readFile(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify([newer].concat(inFile())));
    a.set({ name: 'Newest', steps: [{ do: 'screen' }] });
    a.drop(a.list()[2].id);
    ok(
      a.list().length === 2 && JSON.stringify(inFile()[2]) === JSON.stringify(newer),
      'an action of a newer version is not shown, and stays through changes of others'
    );
    a.drop(newer.id);
    ok(!inFile().some(x => x.id === newer.id) && a.list().length === 2, 'it can be removed by its id');
    for (const bad of [kept.slice(0, -5), '{}']) {
      fs.writeFileSync(file, bad);
      ok(!a.list().length && !fs.existsSync(file + '.damaged'), 'damaged ones are none, and only looking changes nothing');
      a.set(fresh);
      a.set(fresh);
      ok(
        readFile(file + '.damaged', 'utf8') === bad && !fs.existsSync(file + '.damaged-2') && a.list().length === 2,
        'a change sets them aside once'
      );
      fs.unlinkSync(file + '.damaged');
    }
  }
});
