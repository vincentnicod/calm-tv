const { ok, call, req, run, memoryConfig } = require('./lib');
run(async () => {
  let front = 'com.webos.app.home',
    warm = true,
    connected = true,
    reads = 0,
    listReads = 0,
    unavailable = false,
    launches = [],
    list = ['a', 'b', 'c', 'd', 'e', 'hidden', 'privileged', 'com.webos.app.settings'];
  const config = memoryConfig({ hidden: ['hidden'], tiles: { b: { label: 'Music', icon: 'spotify' } } });
  const picker = 'com.cleanyourtv.picker',
    hdmi = 'com.webos.app.hdmi1';
  const luna = async (uri, p) => {
    const m = uri.split('/').pop();
    if (m === 'getForegroundAppInfo') {
      reads++;
      return { returnValue: true, appId: front };
    }
    if (m === 'running') return { running: warm ? [{ id: picker }] : [] };
    if (m === 'listApps') {
      listReads++;
      if (unavailable) return { returnValue: false };
      return { apps: list.map(id => ({ id, title: id, systemApp: id === 'privileged' })) };
    }
    if (m === 'getAllInputStatus') return { devices: [{ label: 'Console', appId: hdmi, port: 1, hdmiPlugIn: connected }] };
    if (m === 'launch') {
      launches.push(p);
      return { returnValue: true };
    }
    return { returnValue: false };
  };
  const svc = req('apps').create({ config, luna, feature: n => (n === 'inputkey' ? { mode: () => 'overlay' } : null) });
  const state = async () => (await call(svc, '/api/switch')).j;
  const launch = async (id, from) => call(svc, '/api/launch', 'POST', Object.assign({ id }, from));
  const observe = async id => {
    front = id;
    await call(svc, '/api/foreground');
  };
  ok(!(await state()).items.length && !launches.length, 'no automatic overlay on first Home');
  await observe('a');
  await observe('b');
  await observe('c');
  await observe('d');
  await observe('e');
  ok((await state()).items.map(a => a.id).join() === 'd,c,b', 'history holds three distinct destinations and skips the current app');
  await state();
  ok(listReads === 1, 'Switch reuses a warm app list when browsing');
  unavailable = true;
  ok(
    (await launch('d', { fromSwitch: true })).code === 409 && (await launch('a', { fromFind: true })).code === 409,
    'a cached destination cannot launch if webOS fails validation'
  );
  unavailable = false;
  await observe('b');
  await observe(picker);
  ok(
    (await state()).items.map(a => a.id).join() === 'e,d,c' && (await state()).current === 'Music',
    'the picker never displaces the app in front'
  );
  await observe('hidden');
  await observe('privileged');
  await observe('com.webos.app.settings');
  await observe(hdmi);
  await observe('a');
  const data = await state();
  ok(
    data.items[0].id === hdmi && data.items[1].title === 'Music' && data.items[1].icon === 'spotify',
    'connected HDMI and custom app labels survive filtering'
  );
  connected = false;
  ok(!(await state()).items.some(x => x.id === hdmi), 'a disconnected input disappears');
  for (const id of ['hidden', 'privileged', 'com.webos.app.settings', hdmi, 'com.cleanyourtv.manager', 'missing']) {
    ok((await launch(id, { fromFind: true })).code === 409, 'Find rejects unavailable destination ' + id);
  }
  ok(!launches.length, 'browsing and rejected requests did not launch anything');
  list = list.filter(id => id !== 'b');
  ok((await launch('b', { fromSwitch: true })).code === 409, 'stale selection does not open a removed app');
  front = '';
  ok((await svc.openSwitch()).returnValue === false && !launches.length, 'unknown foreground never opens an overlay');
  front = 'a';
  reads = 0;
  await Promise.all([svc.openSwitch(), svc.openSwitch(), call(svc, '/api/foreground')]);
  ok(
    reads === 1 &&
      launches.length === 1 &&
      launches[0].id === picker &&
      launches[0].params.panel === 'switch' &&
      !launches[0].params.ondemand,
    'one foreground read and one warm launch for overlapping calls'
  );
  warm = false;
  await call(svc, '/api/switch/open', 'POST', { fromFind: true });
  ok(launches[1].params.ondemand && launches[1].params.fromFind, 'cold picker releases the remote and supports Back from Find');
  await launch('c', { fromFind: true });
  ok((await state()).items[0].id === 'a', 'confirmed launch updates history before the next poll');
  ok((await launch('a', { fromSwitch: true })).j.returnValue, 'OK can return to the previous app');
  ok(!Object.keys(config.get()).some(k => /recent/i.test(k)), 'history is held in memory only');
  ok(!(await state()).items.some(a => a.id === 'a'), 'a selected app never appears as its own predecessor');
});
