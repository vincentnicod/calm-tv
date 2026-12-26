// The private details of the dashboard while a paired device looks (helper/masks.js): the service's real parts, a scripted Home that says
// what native/src/masks.rs says, and a capture that keeps what was on its screen. Every detail is a made-up marker.
const fs = require('fs'),
  path = require('path');
const { ok, run, call, req, sleep, memoryConfig } = require('./lib');
const HOME = 'com.cleanyourtv.calm.native';

run(async () => {
  const DIR = path.join(process.env.CYTV_DIR, 'native');
  fs.mkdirSync(DIR);
  let time = 1e6,
    front = HOME,
    details = 'marker-1',
    shots = [], // what was on the screen at each capture
    during = null;
  const parts = {},
    lines = [],
    ctx = {
      config: memoryConfig({}),
      feature: n => parts[n] || null,
      steady: () => time,
      maskWait: 150,
      luna: async (uri, p) => {
        if (/getPowerState/.test(uri)) return { returnValue: true, state: 'Active' };
        if (/getForegroundAppInfo/.test(uri)) return { returnValue: true, appId: front };
        if (!/executeOneShot/.test(uri)) return { returnValue: true };
        const seen = [home.screen];
        await sleep(5);
        if (during) await during();
        seen.push(home.screen);
        shots.push(seen.join());
        fs.writeFileSync(p.path, Buffer.from([0xff, 0xd8, 1, 2]));
        return { returnValue: true };
      },
    };
  const log = console.log;
  const quietly = async f => {
    console.log = s => lines.push(s);
    try {
      return await f();
    } finally {
      console.log = log;
    }
  };
  const source = () => ({
    every: 0,
    keep: 1e9,
    daily: 1e6,
    private: true,
    key: () => 'k',
    load: async () => ({ events: [{ start: 1, end: 2, title: details }], percent: 1.234, at: 1 }),
  });
  let preview;
  const service = () => {
    parts.native = req('native').create(ctx);
    parts.widgets = req('widgets').create(ctx, {
      calendar: source(),
      forecast: Object.assign(source(), { private: false }),
    });
    preview = req('preview').create(ctx);
  };
  const post = async (url, b) => (await call(parts.native, url, 'POST', b)).j;
  let revision = 0;
  const choose = on =>
    post('/api/native/profile', {
      profile: {
        schemaVersion: 1,
        revision: ++revision,
        own: true,
        config: Object.assign({ dashboard: { on: true, widgets: [{ kind: 'calendar' }] } }, on ? { maskPreview: 'on' } : {}),
      },
      base: { revision: 0, config: (parts.native.profile() || {}).config || {} },
    });

  // ---- Home: `screen` is what was presented last
  const home = {
    screen: 'home',
    on: true, // the setting
    old: false, // knows nothing of all this
    board: false,
    slow: false, // draws nothing for now
    alive: true,
    look: null,
    guard: null,
    gone: [],
    data: false,
    held: null,
    hears() {
      if (this.held || !this.alive || front !== HOME) return;
      const url = '/api/native/wait' + (this.on && !this.old ? '?mask=' + (this.look || 'none') : '');
      const self = this,
        res = {
          setHeader() {},
          writeHead() {},
          once: (e, f) => (res.close = f),
          end(s) {
            if (self.held !== res) return;
            self.held = null;
            const r = JSON.parse(s);
            if ('mask' in r) {
              self.look = r.mask;
              if (r.mask) self.drop();
              else if (self.board) setTimeout(() => self.asks(), 0);
            }
            self.hears();
            self.draws();
          },
        };
      this.held = res;
      parts.native.handle({ url, method: 'GET' }, res, '/api/native/wait');
    },
    drop() {
      if (this.guard) this.gone.push(this.guard);
      this.guard = null;
    },
    async asks() {
      const guard = this.old || !this.on ? '' : '&guard=' + (this.look ? 'no' : this.guard || 'new');
      const r = (await call(parts.widgets, '/api/native/widgets?kinds=calendar,forecast' + guard)).j;
      this.data = ((r.widgets.calendar || {}).data || { events: [{}] }).events[0].title;
      if (!guard) return this.draws();
      if (this.look || !this.board) r.guard && this.gone.push(r.guard);
      else if (r.guard !== this.guard) {
        this.drop();
        this.guard = r.guard || null;
      }
      return this.draws();
    },
    async draws() {
      if (this.slow || !this.alive || front !== HOME) return;
      const masked = this.on && !this.old && (this.look || !this.guard);
      this.screen =
        (this.board ? (masked ? 'masked' : this.data || 'loading') : 'home') + (this.on && !this.old && this.look ? ' watched' : '');
      for (const view of this.gone.splice(0)) await post('/api/native/masks', { view });
    },
    async opens() {
      this.board = true;
      await this.asks();
      await sleep(2);
      time += 1100;
      await this.asks();
    },
    async closes() {
      this.board = false;
      this.drop();
      await this.draws();
    },
    // another process
    async starts() {
      if (this.held) this.held.close();
      Object.assign(this, { held: null, look: null, guard: null, gone: [], board: false, data: false, slow: false, alive: true });
      this.screen = 'home';
      this.hears();
      const ids = (await call(parts.native, '/api/native')).j.details || [];
      for (const view of ids) await post('/api/native/masks', { view });
    },
    leaves(app) {
      front = app;
      if (this.held) this.held.close();
      this.held = null;
      this.board = false;
      this.drop();
    },
    returns() {
      front = HOME;
      this.hears();
      return this.draws();
    },
  };
  const see = (id, wait) => {
    time += wait === undefined ? 2100 : wait;
    return quietly(() => preview.get({ id, name: id })).then(r => (r.image ? 'picture' : r.reason));
  };
  // until somebody gets one: the first picture waits for Home and for the last moments
  const soon = async id => {
    let r;
    for (let i = 0; i < 6 && (r = await see(id)) !== 'picture'; i++);
    return r;
  };
  const leaked = () => shots.some(s => /marker/.test(s));
  const masks = () => parts.native.masks;

  // ---- off: nothing is different
  service();
  await choose(false);
  home.on = false;
  home.hears();
  await home.opens();
  ok(
    home.screen === 'marker-1' && (await see('one')) === 'picture' && shots.pop() === 'marker-1,marker-1',
    'off: pictures are as they were'
  );
  const plain = (await call(parts.widgets, '/api/native/widgets?kinds=calendar')).j;
  ok(!('guard' in plain) && !fs.existsSync(path.join(DIR, 'dashboard-view')), 'off: no id, no file');
  ok(!('details' in (await call(parts.native, '/api/native')).j) && home.held, 'and Home hears nothing of it');

  // ---- on
  await home.closes();
  await choose(true);
  home.on = true;
  await home.starts();
  await home.opens();
  ok(home.screen === 'marker-1' && home.guard, 'on, and nobody looks: the person at the TV sees everything');
  const marker = fs.readFileSync(path.join(DIR, 'dashboard-view'), 'utf8');
  ok(/"views":\["[0-9a-f]{32}"\]/.test(marker) && !/marker-|calendar/.test(marker), 'the file has an id and nothing else');

  home.slow = true;
  ok(
    (await see('one')) === 'private' && !shots.length && home.look,
    'Home heard of it, but its last picture still shows them: none is taken'
  );
  home.slow = false;
  await home.draws();
  ok(
    home.screen === 'masked watched' && (await see('one', 0)) !== 'picture' && !shots.length,
    'drawn over, but a late one could still be under way'
  );
  ok((await soon('one')) === 'picture' && shots.join() === 'masked watched,masked watched', 'then there is one, without the details');

  // new data while somebody looks
  details = 'marker-2';
  time += 1100;
  await home.asks();
  await sleep(2);
  await home.asks();
  ok(home.data === 'marker-2' && home.screen === 'masked watched' && !home.guard, 'new data arrives without an id: it stays hidden');
  during = async () => {
    details = 'marker-3';
    time += 1100;
    await home.asks();
    await sleep(2);
    await home.asks();
  };
  ok((await see('one')) === 'picture' && home.data === 'marker-3' && !leaked(), 'also when it comes during a slow capture');
  during = null;

  // two of them
  ok((await soon('two')) === 'picture', 'a second one looks as well');
  time += 5000;
  await see('two', 0);
  time += 2000;
  masks().sweep();
  ok(home.look && home.screen === 'masked watched', 'the first has stopped, the second has not: still hidden');
  time += 6100;
  masks().sweep();
  await sleep(5);
  ok(!home.look && home.screen === 'marker-3' && home.guard, 'nobody asks any more: the details are back');
  shots = [];

  // one that may not look any more, or is gone, in the middle of a capture
  ok((await soon('one')) === 'picture' && (await soon('two')) === 'picture', 'both again');
  let inside;
  during = async () => {
    preview.only(id => id !== 'one');
    await sleep(5);
    inside = home.screen;
  };
  await see('one');
  ok(inside === 'masked watched' && home.look, 'the first is revoked during a capture: the second still looks');
  during = async () => {
    preview.only(() => false);
    await sleep(5);
    inside = home.screen;
  };
  await see('two');
  await sleep(10);
  ok(
    inside === 'masked watched' && home.screen === 'marker-3',
    'the last one as well: hidden until the capture is over, then back at once'
  );
  during = null;
  ok(!leaked(), 'no capture had a marker');

  // ---- another app in front
  home.leaves('example.film');
  ok((await see('one')) === 'private' && (await see('one', 9000)) === 'private', 'details can still be there beneath a panel: no picture');
  await home.returns();
  ok(home.screen === 'home watched' || home.screen === 'home', 'back on Home, without the dashboard');
  ok((await soon('one')) === 'picture' && home.look, 'then there are pictures');
  home.leaves('example.film');
  ok((await see('one')) === 'picture', 'and of the next app at once: Home showed no details when it left');
  await home.returns();
  time += 7000;
  masks().sweep();

  // ---- a restart of the service
  await home.opens();
  ok(home.screen === 'marker-3', 'the dashboard again');
  shots = [];
  const lost = home.held;
  service();
  home.held = null;
  lost.close();
  ok((await see('one')) === 'private' && !shots.length, 'the new service knows from the file that details are on the screen');
  home.hears();
  ok((await soon('one')) === 'picture' && !leaked(), 'once Home is back they are hidden');
  const before = home.held;
  service();
  home.held = null;
  before.close();
  ok((await see('one')) === 'private', 'restarted while somebody looks: not before Home has been heard');
  home.hears();
  ok((await soon('one')) === 'picture' && !leaked(), 'then as usual');
  time += 7000;
  masks().sweep();
  await sleep(5);
  await home.asks(); // the new service had to read it first

  // ---- a restart of the service, with the details beneath a panel
  home.leaves('example.film');
  service();
  ok((await see('one')) === 'private' && (await see('one', 9000)) === 'private', 'it has not forgotten them');
  await home.returns();
  time += 9000;
  masks().sweep();
  await home.opens();
  await home.asks();

  // ---- a restart of Home
  ok(home.screen === 'marker-3' && home.guard, 'nobody looks');
  shots = [];
  home.alive = false;
  home.held.close();
  ok((await see('one')) === 'private' && !shots.length, 'Home crashed with details on the screen: no picture');
  await home.starts();
  await home.opens();
  ok(home.screen === 'masked watched' && home.look, 'the next one hears at once that somebody looks');
  ok((await soon('one')) === 'picture' && !leaked(), 'and what the last one left behind is over');
  home.alive = false;
  await sleep(1);
  home.screen = 'masked watched';
  ok((await see('one')) === 'picture' && !leaked(), 'one that hangs with nothing private on the screen harms nobody');
  await home.starts();

  // ---- the setting is switched while somebody looks
  shots = [];
  await see('one');
  home.on = false;
  await choose(false);
  home.held.close();
  home.held = null;
  home.look = null;
  home.hears();
  await home.opens();
  ok((await soon('one')) === 'picture' && /marker/.test(shots.pop()), 'switched off: as before');
  await home.closes();
  home.on = true;
  home.held.close();
  home.held = null;
  home.hears(); // before the service keeps it
  shots = [];
  await home.opens();
  ok((await soon('one')) === 'picture' && !leaked(), 'switched on, also before the service has kept it: hidden');
  await choose(true);
  await home.closes();

  // ---- a paired device cannot switch it
  const editor = req('editor').create(ctx);
  const c = editor.current().config;
  ok(!('maskPreview' in c) && !/maskPreview/.test(JSON.stringify(await editor.state())), 'a paired device does not see the setting');
  await call(parts.widgets, '/api/native/widgets?kinds=calendar&guard=no');
  await sleep(2);
  const held = JSON.stringify((await call(parts.widgets, '/api/native/widgets?kinds=calendar&guard=no')).j);
  const told = JSON.stringify([await editor.state(), req('backup').create(ctx).toFile(), (await call(parts.native, '/api/native')).j]);
  ok(/marker/.test(held) && /1\.234/.test(held) && !/marker|1\.234/.test(told), 'what a device is told of the TV has none of the details');
  const changed = Object.assign({}, c, { night: 'off', maskPreview: 'off' });
  delete changed.dashboard;
  const saved = await quietly(() => editor.save({ base: c, config: changed }, 'Phone'));
  const now = parts.native.profile().config;
  ok(saved.ok && now.night === 'off' && now.maskPreview === 'on', 'nor change it with others');
  await quietly(() => editor.put({ night: 'on' }, {}));
  ok(parts.native.profile().config.maskPreview === 'on', 'nor by going back to earlier settings');

  // ---- an older Home, with the setting still kept
  time += 60000;
  masks().sweep();
  home.old = true;
  await home.starts();
  shots = [];
  ok((await see('one')) === 'private' && !shots.length, 'an older Home in front: no picture');
  await home.opens();
  ok(/marker/.test(home.screen) && masks().list().join() === 'legacy', 'its dashboard works');
  await home.closes();
  home.leaves('example.film');
  ok((await see('one', 9000)) === 'private' && !shots.length, 'and as it never says when that is gone, nothing beneath another app either');
  home.old = false;
  front = HOME;
  await home.starts();
  ok((await soon('one')) === 'picture' && !leaked(), 'until a newer one does');

  // ---- it cannot be written down
  time += 60000;
  masks().sweep();
  await sleep(5);
  fs.mkdirSync(path.join(DIR, 'dashboard-view.tmp'));
  await home.opens();
  ok(!home.guard && home.screen === 'masked', 'a full disk: the details stay hidden');
  home.old = true;
  const older = (await call(parts.widgets, '/api/native/widgets?kinds=calendar,forecast')).j.widgets;
  ok(older.calendar.error && older.forecast.data, 'and an older Home does not get them at all');
  fs.rmdirSync(path.join(DIR, 'dashboard-view.tmp'));
  home.old = false;
  ok(!leaked() && !/marker|1\.23/.test(lines.join('\n')), 'nothing private in the log');

  // ---- the guest Wi-Fi is protected as always, whatever this setting is
  for (const on of [true, false]) {
    await choose(on);
    parts.native.guest.set({ name: 'Visitors', password: 'made-up-pass', security: 'wpa' });
    front = 'example.film';
    const view = (await post('/api/native/guest', { show: true, guarded: true })).view;
    ok(view && masks().list().indexOf(view) < 0 && (await see('one', 9000)) === 'private', 'the guest code is protected: ' + on);
    await post('/api/native/masks', { view });
    ok(parts.native.guest.secret(), 'and not ended by the other list');
    await post('/api/native/guest', { show: false, view });
  }
});
