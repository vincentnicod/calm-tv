// Exercise the real TLS listener on an ephemeral loopback port only. No phone or TV needed.
const fs = require('fs'),
  path = require('path'),
  https = require('https'),
  url = require('url'),
  EventEmitter = require('events');
const { ok, run, call, req, memoryConfig, sleep } = require('./lib');
// a stand-in for the TV's own WebSocket: takes the greeting, keeps the texts
function pointer() {
  const tv = { got: [], opened: 0, port: 0, drop: () => all.forEach(s => s.destroy()), close: () => (tv.drop(), server.close()) },
    all = [];
  const server = require('net').createServer(s => {
    all.push(s);
    tv.opened++;
    let head = '';
    s.on('error', () => {});
    s.on('data', d => {
      if (head.indexOf('\r\n\r\n') < 0) {
        head += d;
        const key = /Sec-WebSocket-Key: (\S+)/.exec(head)[1] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
        const accept = require('crypto').createHash('sha1').update(key).digest('base64');
        s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
        return;
      }
      for (let i = 0; i < d.length; ) {
        const n = d[i + 1] & 127,
          mask = d.slice(i + 2, i + 6);
        tv.got.push(Buffer.from(d.slice(i + 6, i + 6 + n).map((x, k) => x ^ mask[k % 4])).toString());
        i += 6 + n;
      }
    });
  });
  return new Promise(r =>
    server.listen(0, '127.0.0.1', () => {
      tv.port = server.address().port;
      r(tv);
    })
  );
}
// the socket of a C4: a length in four bytes, then the text; what does not fit is thrown out, as LG's service does
function localPointer(file) {
  const tv = { got: [], opened: 0, thrown: 0, drop: () => all.forEach(s => s.destroy()), close: () => (tv.drop(), server.close()) },
    all = [];
  const server = require('net').createServer(s => {
    all.push(s);
    tv.opened++;
    let left = Buffer.alloc(0);
    s.on('error', () => {});
    s.on('data', d => {
      left = Buffer.concat([left, d]);
      while (left.length >= 4) {
        const n = left.readUInt32BE(0);
        if (n > 4096) return tv.thrown++, s.destroy();
        if (left.length < 4 + n) return;
        tv.got.push(left.slice(4, 4 + n).toString());
        left = left.slice(4 + n);
      }
    });
  });
  return new Promise(r => server.listen(file, () => r(tv)));
}
run(async () => {
  const actions = [],
    lines = [];
  // everything the service writes down while a phone is used
  for (const k of ['log', 'error']) {
    const was = console[k];
    console[k] = (...a) => (/^(ok|FAIL) /.test(String(a[0])) ? was(...a) : lines.push(a.join(' ')));
  }
  let front = 'stream',
    socketPath = '',
    power = 'Active',
    after = '',
    /** @type {any} */
    during = null,
    showing = false,
    /** @type {any} the real part of the service, for the guest screens */
    guests = null,
    /** @type {any} */
    shot = Buffer.from([0xff, 0xd8, 1, 2, 3]);
  const shots = [],
    notices = [];
  const ctx = {
    steady: () => Date.now(), // this file moves the clock itself
    phoneTest: true,
    phonePort: 0,
    config: memoryConfig({ dock: ['a', '__hdmi', 'admin', 'b'], tiles: { a: { label: 'Music' } } }),
    luna: async (u, p) => {
      if (/getForegroundAppInfo/.test(u)) return { appId: front, returnValue: true };
      if (/getPointerInputSocket/.test(u)) return { returnValue: true, socketPath };
      if (/getPowerState/.test(u)) return { returnValue: true, state: power };
      if (/executeOneShot/.test(u)) {
        shots.push(p);
        await sleep(20);
        if (during) await during();
        if (shot === null) return { returnValue: false, errorCode: -1 };
        fs.writeFileSync(p.path, shot);
        if (after) front = after;
        return { returnValue: true };
      }
      actions.push(/tvpower/.test(u) ? u.split('/').pop() : p.id);
      return { returnValue: true };
    },
    feature: name =>
      (name === 'native' && guests) || {
        secret: () => name === 'vpn' && showing,
        show: b => notices.push(b.text),
        openSwitch: async () => {
          actions.push('switch');
          return { returnValue: true };
        },
        apps: async () => [
          { id: 'a', title: 'A' },
          { id: 'admin', title: 'Admin' },
          { id: 'b', title: 'B' },
        ],
        canPhoneLaunch: id => id === 'a' || id === 'b',
        phoneInputs: async () => [{ id: 'com.webos.app.hdmi2', label: 'Console' }],
        openInput: async id => {
          actions.push('input ' + id);
          return { returnValue: true };
        },
      },
  };
  let phone = req('phone').create(ctx);
  const manage = async op => call(phone, '/api/phone', 'POST', { op });
  function listen(surface) {
    return new Promise((resolve, reject) => {
      const res = Object.assign(new EventEmitter(), {
        setHeader() {},
        writeHead() {},
        end(s) {
          resolve(JSON.parse(s));
        },
      });
      phone.handle({ method: 'GET', url: '/api/phone/wait?surface=' + surface }, res, '/api/phone/wait').catch(reject);
    });
  }
  ok(!phone.active() && (await listen('home')).off, 'off by default and no pending work');
  ok((await manage('pair')).code === 403, 'manager must be in front');
  front = 'com.cleanyourtv.manager';
  try {
    let p = (await manage('pair')).j;
    ok(!!p.url && !!p.fingerprint, 'secure QR invitation created on loopback');
    if (!p.url) return;
    let u = url.parse(p.url),
      invite = u.hash.slice(1),
      origin = 'https://' + u.host;
    let cookie = '';
    function request(route, data) {
      return new Promise((resolve, reject) => {
        const b = JSON.stringify(data || {}),
          headers = { 'Content-Type': 'application/json', Origin: origin, 'Content-Length': Buffer.byteLength(b) };
        if (cookie) headers.Cookie = cookie;
        const r = https.request(
          { hostname: u.hostname, port: u.port, path: route, method: 'POST', headers, agent: false, rejectUnauthorized: false },
          res => {
            const peer = res.socket.getPeerCertificate();
            const fp = require('crypto').createHash('sha256').update(peer.raw).digest('hex').toUpperCase();
            if (fp !== p.fingerprint.replace(/ /g, '')) return reject(new Error('incorrect test certificate'));
            const cookies = res.headers['set-cookie'];
            if (cookies) cookie = cookies[0].split(';')[0];
            let text = '';
            res.on('data', c => (text += c));
            res.on('end', () => {
              const picture = /jpeg/.test(res.headers['content-type'] || '');
              resolve({ code: res.statusCode, picture, data: picture ? {} : JSON.parse(text) });
            });
          }
        );
        r.on('error', reject);
        r.end(b);
      });
    }
    const event = b => request('/event', b);
    ok((await event({ action: 'home' })).code === 401 && !actions.length, 'commands require pairing');
    const response = await request('/pair', { invite });
    const confirmation = response.data.confirmation;
    const approve = value => call(phone, '/api/phone', 'POST', { op: 'approve', confirmation: value });
    ok(
      response.code === 202 && !phone.active() && !!cookie && !!confirmation && !response.data.favourites,
      'a QR scan alone grants no access'
    );
    ok((await event({ action: 'home' })).code === 403 && !actions.length, 'pending phone cannot send commands');
    ok(
      (await request('/state')).data.confirmation === confirmation && (await call(phone, '/api/phone')).j.confirmation === confirmation,
      'the TV and requesting phone show the same code'
    );
    ok((await approve('wrong')).code === 409 && !phone.active(), 'wrong approval code is rejected');
    front = 'stream';
    ok((await approve(confirmation)).code === 403 && !phone.active(), 'approval requires the TV manager in front');
    front = 'com.cleanyourtv.manager';
    ok((await approve(confirmation)).code === 200 && phone.active(), 'one phone pairs after on-screen approval');
    ok((await request('/state')).data.favourites.map(f => f.label).join() === 'Music,B', 'only visible approved favourites appear');
    ok((await request('/pair', { invite })).code === 401, 'invitation expires after use');
    await manage('cancel');
    ok(phone.active(), 'leaving the QR view after pairing preserves the session');
    ok(
      (await event({ action: 'other' })).code === 400 && (await event({ action: 'find', query: ' ', first: true })).code === 400,
      'unsupported commands and empty submits are rejected'
    );
    ok((await event({ action: 'favourite', index: 1, id: 'b' })).code === 409, 'a changed favourite cannot activate a different app');
    let got = listen('home');
    ok(
      (await event({ action: 'favourite', index: 1, id: 'a' })).code === 200 && (await got).id === 'a',
      'favourites carry their verified ID'
    );
    got = listen('home');
    ok((await event({ action: 'find', query: 'München' })).code === 200 && (await got).query === 'München', 'UTF-8 search arrives on Home');
    const onHome = listen('home'),
      onSwitch = listen('switch');
    ok((await event({ action: 'right' })).code === 200 && (await onSwitch).action === 'right', 'visible Switch takes navigation priority');
    await event({ action: 'home' });
    await event({ action: 'switch' });
    ok(actions.join() === 'com.webos.app.home,switch', 'Home and Switch have dedicated actions');
    await manage('off');
    ok(!phone.active() && (await onHome).off, 'revoke clears the session and releases Home');
    p = (await manage('pair')).j;
    ok(!!p.url && p.url.indexOf(invite) < 0, 'a fresh invitation replaces the previous code');
    await manage('cancel');
    ok(!(await call(phone, '/api/phone')).j.pairing, 'Back cancels an unused code');
    const now = Date.now;
    try {
      p = (await manage('pair')).j;
      Date.now = () => now() + 121000;
      ok(p.url && !(await call(phone, '/api/phone')).j.pairing, 'a two-minute invitation is expired after standby even when timers pause');
      Date.now = now;
      p = (await manage('pair')).j;
      u = url.parse(p.url);
      origin = 'https://' + u.host;
      const fresh = await request('/pair', { invite: u.hash.slice(1) });
      const saved = cookie;
      cookie = '__Host-calm=' + '0'.repeat(64);
      ok((await request('/state')).code === 401, 'another browser cannot read even a pending approval code');
      cookie = saved;
      await approve(fresh.data.confirmation);
      ok(phone.active(), 'a newly approved phone can reconnect');
      Date.now = () => now() + 8 * 3600000 + 1;
      ok(!phone.active() && (await listen('home')).off, 'return from a long standby invalidates an expired session');
    } finally {
      Date.now = now;
    }

    // ---- several devices, each with its own permissions and end ----
    const jar = {};
    async function join(name, kind) {
      const inv = (await manage('pair')).j;
      u = url.parse(inv.url);
      p = inv;
      origin = 'https://' + u.host;
      cookie = '';
      const r = await request('/pair', { invite: u.hash.slice(1), kind });
      jar[name] = cookie;
      return (await approve(r.data.confirmation)).j;
    }
    const as = (name, route, data) => ((cookie = jar[name]), request(route, data));
    const op = async b => (await call(phone, '/api/phone', 'POST', b)).j;
    let s = await join('one', 'iPhone');
    const one = s.device;
    s = await join('two', 'iPhone');
    const two = s.device;
    s = await join('three', '<b>Mallory</b>');
    ok(
      s.devices.map(d => d.name).join() === 'iPhone,iPhone 2,Phone',
      'devices get a plain name from a fixed list, never the one they send'
    );
    ok(!/hash|token/.test(JSON.stringify(s)), 'the manager is never given a token or its hash');
    ok(
      (await as('one', '/state')).data.name === 'iPhone' && (await as('two', '/state')).data.name === 'iPhone 2',
      'they are connected together'
    );
    const three = s.device;
    s = await op({ op: 'device', id: two, permissions: ['navigate', 'everything', 'hash'] });
    ok(s.devices[1].permissions.join() === 'navigate', 'only permissions that exist can be given');
    const before = actions.length;
    const denied = await as('two', '/event', { action: 'find', query: 'private words' });
    ok(denied.code === 403 && denied.data.denied === 'type', 'an event without its permission is refused and says which one');
    ok(
      (await as('two', '/event', { action: 'favourite', index: 1, id: 'a' })).code === 403 && actions.length === before,
      'a refused event does nothing on the TV'
    );
    ok((await as('two', '/state')).data.favourites.length === 0, 'without the permission the dock is not told either');
    ok((await as('two', '/event', { action: 'home' })).code === 200, 'what it may do still works');
    await op({ op: 'device', id: two, permissions: [] });
    ok((await as('two', '/event', { action: 'home' })).code === 403, 'a permission taken away counts at once');
    front = 'stream';
    ok(
      (await call(phone, '/api/phone', 'POST', { op: 'device', id: two, permissions: ['navigate'] })).code === 403,
      'permissions are given in the manager on the TV only'
    );
    ok((await op({ op: 'revoke', id: two })).devices.length === 2, 'access can be taken away from anywhere on the TV');
    front = 'com.cleanyourtv.manager';
    ok(
      (await as('two', '/event', { action: 'home' })).code === 401 && (await as('one', '/state')).code === 200,
      'the others stay connected'
    );
    ok((await as('three', '/leave')).code === 200 && (await as('three', '/state')).code === 401, 'a device can give up its own access');
    ok((await op({ op: 'device', id: three, term: 'month' })).error, 'a device that is gone cannot be changed');
    await sleep(1100); // one address may ask 16 times a second
    for (let i = 0; i < 5; i++) await join('more' + i, 'Android');
    ok((await op({ op: 'pair' })).error.indexOf('Six') > 0, 'at most six devices');
    for (const d of (await op({ op: 'cancel' })).devices) if (d.id !== one) await op({ op: 'revoke', id: d.id });

    // ---- volume, playback, inputs and power: each needs its own permission; the buttons go through LG's network remote ----
    const tv = await pointer();
    socketPath = 'ws://192.0.2.1:' + tv.port + '/resources/abc/netinput.pointer.sock';
    const wants = [
      { action: 'volumeup' },
      { action: 'pause' },
      { action: 'input', id: 'com.webos.app.hdmi2' },
      { action: 'poweroff', sure: true },
    ];
    let codes = [];
    for (const w of wants) codes.push((await as('one', '/event', w)).data.denied);
    ok(codes.join() === 'volume,media,inputs,power' && !tv.got.length, 'a new device has none of volume, playback, inputs and power');
    ok(!(await as('one', '/state')).data.inputs.length, 'nor is it told the inputs');
    await op({ op: 'device', id: one, permissions: ['volume', 'media', 'inputs', 'power'] });
    actions.length = 0;
    codes = [];
    for (const w of wants) codes.push((await as('one', '/event', w)).code);
    ok(codes.join() === '200,200,200,200', 'allowed, all four work');
    await sleep(50);
    ok(
      tv.got.join('|') === 'type:button\nname:VOLUMEUP\n\n|type:button\nname:PAUSE\n\n' && tv.opened === 1,
      'two buttons over one connection, to this TV itself'
    );
    ok(actions.join() === 'input com.webos.app.hdmi2,powerOff', 'the input opens and the TV goes to standby');
    await sleep(1100);
    ok((await as('one', '/state')).data.inputs[0].label === 'Console', 'the connected inputs are offered by name');
    ok((await as('one', '/event', { action: 'poweroff' })).code === 400 && actions.length === 2, 'power needs the second tap');
    ok(
      (await as('one', '/event', { action: 'input', id: 'com.webos.app.hdmi4' })).code === 409,
      'an input that is not connected is refused'
    );
    ok(
      (await as('one', '/event', { action: 'VOLUMEUP' })).code === 400 && (await as('one', '/event', { action: 'toString' })).code === 400,
      'no other button name gets through'
    );
    await sleep(1100);
    tv.drop();
    await sleep(50);
    ok((await as('one', '/event', { action: 'mute' })).code === 200 && tv.opened === 2, 'a lost connection is opened again');

    // ---- the same buttons through the local socket that a C4 gives a service ----
    const sockets = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cytv-pointer-')),
      there = path.join(sockets, 'netinput.pointer.sock'),
      c4 = await localPointer(there);
    const button = async (action, wanted) => (await as('one', '/event', { action })).code === wanted;
    socketPath = there;
    tv.drop();
    await sleep(50);
    ok((await button('volumeup', 200)) && (await button('pause', 200)), 'a local socket takes the buttons too');
    await sleep(50);
    ok(
      c4.got.join('|') === 'type:button\nname:VOLUMEUP\n\n|type:button\nname:PAUSE\n\n' && c4.opened === 1 && !c4.thrown,
      'each behind its length, over one connection'
    );
    c4.drop();
    await sleep(1100);
    ok((await button('mute', 200)) && c4.opened === 2, 'and it is opened again when the TV closed it');
    c4.close();
    await sleep(50);
    const refused = [];
    fs.writeFileSync(path.join(sockets, 'plain'), '');
    fs.symlinkSync(there, path.join(sockets, 'link'));
    for (const other of [there, path.join(sockets, 'plain'), path.join(sockets, 'link'), '/dev/null', sockets + '/a b']) {
      socketPath = other;
      refused.push(!(await button('mute', 200)));
    }
    ok(refused.join() === 'true,true,true,true,true', 'a socket that is gone, a file, a link and a device are not used');
    for (const name of fs.readdirSync(sockets)) fs.unlinkSync(path.join(sockets, name));
    fs.rmdirSync(sockets);
    socketPath = 'ws://192.0.2.1:' + tv.port + '/resources/abc/netinput.pointer.sock';
    await sleep(1100);

    // ---- every app, a permission of its own: never in the manager, where it could give itself more ----
    front = 'netflix';
    const press = key => as('one', '/event', { action: 'tv', key });
    ok((await press('up')).data.denied === 'control', 'volume and inputs do not include the arrows in every app');
    front = 'com.cleanyourtv.manager';
    await op({ op: 'device', id: one, permissions: ['control'] });
    tv.got.length = 0;
    ok((await press('ok')).data.owner && !tv.got.length, 'the manager on the TV cannot be operated from a device');
    front = 'org.webosbrew.hbchannel';
    ok((await press('ok')).data.owner && !tv.got.length, 'nor the Homebrew Channel');
    front = 'netflix';
    ok((await press('ok')).code === 200 && (await press('7')).code === 200, 'in every other app the buttons work');
    await sleep(50);
    ok(/name:ENTER[^]*name:7/.test(tv.got.join('')), 'as the buttons of the remote');
    ok((await press('POWER')).code === 400 && (await press('constructor')).code === 400, 'only the buttons of the list');
    ok((await as('one', '/event', { action: 'mute' })).code === 403, 'and control does not include the volume');

    // ---- the picture of the screen ----
    await sleep(1100);
    const look = () => as('one', '/preview');
    ok((await look()).data.denied === 'preview' && !shots.length, 'no picture without the permission');
    front = 'com.cleanyourtv.manager';
    await op({ op: 'device', id: one, permissions: ['preview'] });
    let round = 0;
    // ten seconds later
    const later = () => {
      round++;
      Date.now = () => now() + 1e4 * round;
    };
    const reason = async () => {
      later();
      return (await look()).data.reason;
    };
    try {
      ok((await reason()) === 'private' && !shots.length, 'no picture of the manager with its codes');
      front = 'com.palm.app.settings';
      ok((await reason()) === 'private' && !shots.length, 'nor of the settings with their passwords');
      front = '';
      showing = true;
      ok((await reason()) === 'private' && !shots.length, 'nor while Home shows a setup code');
      showing = false;
      front = 'netflix';
      power = 'Screen Off';
      ok((await reason()) === 'off' && !shots.length, 'nor with the screen off');
      power = 'Active';
      later();
      const two = await Promise.all([look(), look()]);
      ok(two.every(r => r.picture) && shots.length === 1, 'two that ask together share one picture');
      ok((await look()).data.reason === 'busy' && shots.length === 1, 'and the next one waits for two seconds');
      ok(notices.length === 1 && /can see this screen/.test(notices[0]), 'the TV says once that somebody looks');
      ok(!fs.existsSync(shots[0].path) && shots[0].width === 640, 'the small picture is deleted at once');
      after = 'another.app';
      ok((await reason()) === 'private', 'a late image is discarded even when both apps normally allow preview');
      front = '';
      ok((await reason()) === 'private', 'no image with an unknown foreground app');
      front = 'netflix';
      power = 'unknown';
      ok((await reason()) === 'private', 'no image with an unknown power state');
      power = 'Active';
      after = 'com.cleanyourtv.manager';
      ok((await reason()) === 'private', 'a picture is thrown away when the manager opened meanwhile');
      after = '';
      front = 'netflix';
      await sleep(1100);
      shot = Buffer.from('not a picture');
      ok((await reason()) === 'unsupported', 'something that is no picture is not sent');
      shot = null;
      ok((await reason()) === 'unsupported', 'a TV that gives no pictures is reported');
      const asked = shots.length;
      ok((await reason()) === 'unsupported' && shots.length === asked, 'and not asked again for a minute');
      ok(!shots.some(x => fs.existsSync(x.path)), 'no picture is left behind');
      shot = Buffer.from([0xff, 0xd8, 1, 2, 3]);
      round += 10;
      Date.now = () => now() + 1e4 * round;
      const allow = async permissions => {
        front = 'com.cleanyourtv.manager';
        await op({ op: 'device', id: one, permissions });
        front = 'netflix';
      };
      during = () => allow([]);
      ok((await look()).data.denied === 'preview', 'a picture is not sent when the permission is taken away meanwhile');
      during = null;
      await allow(['preview']);
      later();
      ok((await look()).picture, 'given again, it works again');

      // ---- the code of the guest Wi-Fi on the screen: the real part of the service, two viewers, Homes of both kinds, any order ----
      guests = req('native').create(ctx);
      guests.guest.set({ name: 'Visitors', password: 'made-up-pass', security: 'wpa' });
      front = 'com.cleanyourtv.manager';
      await join('viewer', 'iPad');
      const second = (await call(phone, '/api/phone')).j.devices.filter(d => d.name === 'iPad')[0].id;
      const both = async permissions => {
        front = 'com.cleanyourtv.manager';
        await op({ op: 'device', id: one, permissions });
        await op({ op: 'device', id: second, permissions });
        front = 'com.cleanyourtv.calm.native';
      };
      await both(['preview']);
      const guest = async b => (await call(guests, '/api/native/guest', 'POST', b)).j;
      const open = () => guest({ show: true, guarded: true });
      const close = view => guest({ show: false, view });
      // what both see now, and how often the TV was asked for a picture
      const see = async wait => {
        round += (wait || 1e4) / 1e4;
        Date.now = () => now() + 1e4 * round;
        const was = shots.length,
          r = await Promise.all([look(), as('viewer', '/preview')]);
        return r.map(x => (x.picture ? 'picture' : x.data.reason || x.data.denied)).join() + ' ' + (shots.length - was);
      };
      const nothing = /^(private|busy),(private|busy) 0$/; // the second of two that ask at once can hear that it is too soon
      ok((await see()) === 'picture,picture 1', 'nothing private: both get the same picture');
      const home = await open();
      ok(home.password === 'made-up-pass' && nothing.test(await see()), 'the code is on the screen: no picture is even taken');
      await guest({ show: true });
      await guest({ show: false });
      ok(nothing.test(await see(3001)), 'an older Home in between, and 3001 ms: still none');
      const next = await open();
      await close(next.view);
      ok(nothing.test(await see()), 'messages in another order: still none');
      await close(home.view);
      ok(nothing.test(await see(2100)), 'closed, and a late picture could still show it');
      ok((await see(3001)) === 'picture,picture 1', 'then both see the screen again');
      // the code comes up, or comes and goes, while the picture is being taken
      let passing;
      during = async () => (passing = await open());
      ok(/^(private,(private|busy)|busy,private) 1$/.test(await see()), 'a picture under way when the code comes up goes to nobody');
      await close(passing.view);
      during = async () => {
        await close((await open()).view);
        round += 1;
        Date.now = () => now() + 1e4 * round;
      };
      ok(/^(private,(private|busy)|busy,private) 1$/.test(await see()), 'nor one during which it came and went');
      during = null;
      ok((await see()) === 'picture,picture 1', 'the next one is new and allowed');
      // one of the two loses the permission while the picture is taken
      during = async () => {
        front = 'com.cleanyourtv.manager';
        await op({ op: 'device', id: second, permissions: [] });
        front = 'com.cleanyourtv.calm.native';
      };
      ok((await see()) === 'picture,preview 1', 'one whose permission ends meanwhile gets nothing, the other one does');
      during = null;
      ok(!/made-up-pass|Visitors/.test(lines.join('\n')), 'the log has neither name nor password');

      // ---- private details of the dashboard are hidden while somebody looks (masks.js): who counts as looking ----
      const mine = { schemaVersion: 1, revision: 1, own: true, config: { maskPreview: 'on' } };
      await call(guests, '/api/native/profile', 'POST', { profile: mine, base: { revision: 0, config: {} } });
      let told = null, // what Home heard last
        held = null;
      const hears = () => {
        const res = Object.assign(new EventEmitter(), {
          setHeader() {},
          writeHead() {},
          end(s) {
            if (held !== res) return;
            told = JSON.parse(s).mask;
            hears();
          },
        });
        held = res;
        guests.handle({ url: '/api/native/wait?mask=' + (told || 'none') }, res, '/api/native/wait');
      };
      hears();
      await both(['preview']);
      const looks = async () => {
        for (let i = 0; i < 4 && !told; i++) {
          later();
          await look();
        }
        return !!told;
      };
      ok((await looks()) && /^[0-9a-f]{32}$/.test(told), 'Home hears that somebody looks');
      await allow([]);
      ok(told === null, 'the permission is taken away: at once that nobody does');
      await allow(['preview']);
      front = 'com.cleanyourtv.calm.native';
      await looks();
      let then;
      during = async () => {
        await allow([]);
        front = 'com.cleanyourtv.calm.native';
        then = told;
      };
      later();
      ok((await look()).data.denied === 'preview' && then && told === null, 'in the middle of a picture: as soon as that is over');
      during = null;
      await allow(['preview']);
      front = 'com.cleanyourtv.calm.native';
      await looks();
      // the connection is lost while the picture is taken
      later();
      during = async () => {
        broken.destroy();
        await sleep(50);
      };
      const broken = https.request({
        hostname: u.hostname,
        port: u.port,
        path: '/preview',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin, 'Content-Length': 2, Cookie: jar.one },
        agent: false,
        rejectUnauthorized: false,
      });
      broken.on('error', () => {});
      const taken = shots.length;
      ok(!!told, 'it looks');
      broken.end('{}');
      await sleep(200);
      ok(shots.length === taken + 1 && told === null, 'a lost connection ends it');
      during = null;
      await both(['preview']);
      await looks();
      later();
      ok((await as('viewer', '/preview')).picture && told, 'two look');
      await allow([]);
      ok(!!told, 'one of them may not any more: the other one still looks');
      ok((await as('viewer', '/leave')).code === 200 && told === null, 'and leaves by itself');
      guests = null;
      await as('viewer', '/leave');
      front = 'netflix';
    } finally {
      Date.now = now;
    }
    tv.close();
    await sleep(50);
    front = 'com.cleanyourtv.manager';
    await op({ op: 'device', id: one, permissions: ['volume'] });
    await sleep(1100);
    for (const [bad, why] of [
      ['', 'no address'],
      ['http://127.0.0.1:1/x', 'not a socket'],
      ['ws://127.0.0.1:1/x y', 'a bad path'],
      ['ws://127.0.0.1:1/x', 'nobody there'],
    ]) {
      socketPath = bad;
      const r = await as('one', '/event', { action: 'volumedown' });
      ok(r.code === 409 && r.data.unsupported, 'a TV without the network remote is reported: ' + why);
    }
    await op({ op: 'device', id: one, permissions: ['navigate', 'type', 'open'] });
    await sleep(1100);

    ok((await as('one', '/settings', { op: 'get' })).data.denied === 'settings', 'the settings of Home need their own permission');
    front = 'com.cleanyourtv.manager';
    await op({ op: 'device', id: one, permissions: ['settings'] });
    ok((await as('one', '/settings', { op: 'get' })).data.error === 'native', 'without the native Home there is nothing to edit');
    ok((await as('one', '/settings', { op: 'reset' })).code === 400, 'an unknown request is refused');
    ok((await as('one', '/settings', { op: 'get', x: 'x'.repeat(140000) })).code === 413, 'nor can a device send more than settings need');
    await op({ op: 'device', id: one, permissions: ['navigate', 'type', 'open'] });
    await sleep(1100);

    // ---- a guess at the cookie, and too many requests ----
    jar.nobody = '__Host-calm=' + 'a'.repeat(64);
    ok((await as('nobody', '/state')).code === 401, 'an unknown token has no access');
    // twelve at a time: the port takes 16 connections, and Node 8 accepts all that are there before it answers one
    const some = () => Promise.all(Array.from({ length: 12 }, () => as('one', '/state')));
    const many = (await some()).concat(await some());
    ok(
      many.some(r => r.code === 429),
      'a device that asks too often is slowed down'
    );
    await sleep(1100);

    // ---- longer access survives a restart, with the same certificate ----
    const dir = req('paths').PHONE,
      file = path.join(dir, 'devices.json');
    ok(!fs.existsSync(file), 'eight hours of access are kept in memory only');
    const moved = [],
      rename = fs.renameSync;
    fs.renameSync = (a, b) => (moved.push(path.basename(String(b))), rename(a, b));
    s = await op({ op: 'device', id: one, term: 'month' });
    fs.renameSync = rename;
    ok(moved.join() === 'devices.json,cert.pem,key.pem', 'each is written beside and moved, the key last (' + moved + ')');
    ok(
      s.devices[0].kept && s.devices[0].expires > Date.now() + 29 * 86400000 && s.devices[0].expires < Date.now() + 31 * 86400000,
      '30 days'
    );
    ok(
      ['devices.json', 'key.pem', 'cert.pem'].every(f => (fs.statSync(path.join(dir, f)).mode & 0o077) === 0),
      'the kept files are for root only'
    );
    ok(!fs.readFileSync(file, 'utf8').includes(jar.one.split('=')[1]), 'the token itself is never kept');
    ctx.phonePort = +u.port;
    phone.close();
    phone = req('phone').create(ctx);
    ok(!phone.active() && (await call(phone, '/api/phone')).j.devices.length === 1, 'nothing opens right after a restart');
    ok((await phone.restored()) === true && phone.active(), 'then the port opens for the kept device');
    ok((await as('one', '/state')).data.name === 'iPhone', 'it reconnects with the same certificate');
    // the disk does not let the list be read, or not be written
    {
      const pem = ['key.pem', 'cert.pem'].map(f => fs.readFileSync(path.join(dir, f)));
      const real = { readFileSync: fs.readFileSync, unlinkSync: fs.unlinkSync, renameSync: fs.renameSync },
        list = () => real.readFileSync.call(fs, file, 'utf8'),
        before = list(),
        key = list => list.devices.map(d => d.id).join();
      const refuse = on => {
        for (const n of Object.keys(real))
          fs[n] = function () {
            if (on.test(n) && [].some.call(arguments, x => String(x) === file)) throw Object.assign(new Error('EIO'), { code: 'EIO' });
            return real[n].apply(fs, arguments);
          };
      };
      const again = async () => (phone.close(), (phone = req('phone').create(ctx)), (await call(phone, '/api/phone')).j);
      try {
        refuse(/read/);
        let x = await again();
        const pair = await op({ op: 'pair' }),
          rid = await op({ op: 'revoke', id: one });
        ok(
          !x.devices.length && list() === before && fs.existsSync(path.join(dir, 'key.pem')),
          'the paired phones cannot be read: they are kept'
        );
        ok(/cannot read/.test(pair.error) && /cannot read/.test(rid.error), 'nothing is paired or revoked over them: ' + pair.error);
        refuse(/^$/);
        ok(key((await call(phone, '/api/phone')).j) === one, 'they are there when it can');
        ok(
          (await phone.restored()) === true && (await as('one', '/state')).code === 200,
          'and the phone reconnects, without pairing again'
        );
        // revoked while the disk refuses: it has no access now, and it is said that this may not last
        for (const how of ['revoke', 'off']) {
          refuse(/unlink|rename/);
          x = await op({ op: how, id: one });
          ok(/not save it/.test(x.error) && list() === before, how + ' that the disk refuses says so: ' + x.error);
          ok((await as('one', '/state').catch(() => ({ code: 0 }))).code !== 200, how + ': the phone has no access from then on');
          // whoever opens the manager again still sees it, until it is saved
          const shown = [];
          for (let i = 0; i < 3; i++) shown.push((await call(phone, '/api/phone')).j);
          shown.push(await op({ op: 'cancel' }));
          ok(
            shown.every(
              s => s.unsaved === true && /not save it/.test(s.error) && /restart/.test(s.error) && !s.devices.length && !s.paired
            ),
            how + ': every later answer says so, and that nobody has access now'
          );
          // that is what it warns of
          const other = (await call(req('phone').create(ctx), '/api/phone')).j;
          ok(key(other) === one && !other.unsaved, how + ': a restart before that brings the phone back');
          refuse(/^$/);
          x = (await call(phone, '/api/phone')).j;
          ok(
            !x.devices.length && !x.error && !x.unsaved && !fs.existsSync(file) && !(await again()).devices.length,
            how + ': it is done when the disk works, also after a start'
          );
          fs.writeFileSync(file, before, { mode: 0o600 });
          ['cert.pem', 'key.pem'].forEach((f, i) => fs.writeFileSync(path.join(dir, f), pem[1 - i], { mode: 0o600 }));
          await again();
          await phone.restored();
        }
        // the disk does not even say whether the file is there
        const stat = fs.statSync,
          there = fs.existsSync;
        fs.statSync = /** @type {any} */ (
          f => {
            if (String(f) === file) throw Object.assign(new Error('EIO'), { code: 'EIO' });
            return stat(f);
          }
        );
        fs.existsSync = f => String(f) !== file && there(f);
        await again();
        ok(/cannot read/.test((await call(phone, '/api/phone')).j.error), 'the manager hears that the list cannot be read');
        await op({ op: 'off' });
        Object.assign(fs, { statSync: stat, existsSync: there });
        ok(!(await again()).devices.length && !fs.existsSync(file), 'all access revoked meanwhile is revoked for good');
        fs.writeFileSync(file, before, { mode: 0o600 });
        ['cert.pem', 'key.pem'].forEach((f, i) => fs.writeFileSync(path.join(dir, f), pem[1 - i], { mode: 0o600 }));
        await again();
        await phone.restored();
        // a phone that keeps asking makes no work for a disk that refuses
        {
          const wait = global.setTimeout;
          let timers = 0,
            writes = 0;
          refuse(/unlink|rename/);
          const refused = fs.renameSync;
          fs.renameSync = function () {
            writes++;
            return refused.apply(fs, arguments);
          };
          global.setTimeout = /** @type {any} */ (
            function (fn, ms) {
              if (ms === 30000) timers++;
              return wait.apply(null, arguments);
            }
          );
          await op({ op: 'device', id: one, term: 'week' });
          for (let i = 0; i < 12; i++) await as('one', '/state');
          global.setTimeout = wait;
          ok(timers === 1 && writes === 1, 'one timer and one write, however often a phone asks (' + timers + ', ' + writes + ')');
          refuse(/^$/);
          await call(phone, '/api/phone');
          await sleep(1100);
        }
        // the same for what a device may do
        const kept = list();
        refuse(/unlink|rename/);
        x = await op({ op: 'device', id: one, permissions: ['navigate'] });
        ok(/not save it/.test(x.error) && list() === kept, 'fewer permissions that the disk refuses: it says so');
        x = (await call(phone, '/api/phone')).j;
        ok(x.unsaved && x.devices[0].permissions.join() === 'navigate', 'also later, with what counts now');
        refuse(/^$/);
        x = (await call(phone, '/api/phone')).j;
        ok(!x.unsaved && !x.error, 'and no longer once it is saved');
        // one of two phones, and the disk refuses to replace the list
        {
          const two = JSON.parse(list());
          two.devices.push(Object.assign({}, two.devices[0], { id: 'ab'.repeat(4), hash: 'cd'.repeat(32), name: 'iPad' }));
          fs.writeFileSync(file, JSON.stringify(two), { mode: 0o600 });
          await again();
          refuse(/rename/);
          x = await op({ op: 'revoke', id: 'ab'.repeat(4) });
          const later = (await call(phone, '/api/phone')).j;
          ok(
            x.unsaved && later.unsaved && key(later) === one && JSON.parse(list()).devices.length === 2,
            'one of two phones: it stays said'
          );
          refuse(/^$/);
          x = (await call(phone, '/api/phone')).j;
          ok(!x.unsaved && key(x) === one && key(JSON.parse(list())) === one, 'and the other one keeps its access');
          await again();
          await phone.restored();
          await op({ op: 'device', id: one, permissions: ['navigate'] });
        }
        ok(JSON.parse(list()).devices[0].permissions.join() === 'navigate', 'and they are kept as soon as it works');
        fs.writeFileSync(file, before, { mode: 0o600 });
      } finally {
        Object.assign(fs, real);
      }
    }
    // a start with the clock of a TV that has no network yet
    phone.close();
    try {
      Date.now = () => 60000;
      phone = req('phone').create(ctx);
      ok(
        (await phone.restored()) === true && (await call(phone, '/api/phone')).j.devices.length === 1,
        'a clock of 1970 forgets no device'
      );
      ok((await as('one', '/state')).code === 401 && fs.existsSync(file), 'and lets none in');
    } finally {
      Date.now = now;
    }
    ok((await as('one', '/state')).code === 200, 'once the clock is right it has its access again');
    try {
      Date.now = () => now() + 31 * 86400000;
      ok(!phone.active() && (await op({ op: 'cancel' })).devices.length === 0, '30 days later its access has ended');
    } finally {
      Date.now = now;
    }
    ok(!fs.existsSync(file), 'and it is forgotten');
    await join('four', 'iPad');
    await op({ op: 'device', id: (await call(phone, '/api/phone')).j.devices[0].id, term: 'week' });
    await manage('off');
    ok(!fs.existsSync(file) && !fs.existsSync(path.join(dir, 'key.pem')), 'revoking all access removes the devices and the certificate');
    fs.writeFileSync(file, JSON.stringify({ version: 1, address: '127.0.0.1', devices: [{ id: 'x' }, null, 5] }), { mode: 0o600 });
    ok(!(await call(req('phone').create(ctx), '/api/phone')).j.devices.length, 'a damaged file gives nobody access');
    const forged = { id: '0'.repeat(8), hash: 'a'.repeat(64), name: 'iPhone', permissions: ['navigate'], expires: Date.now() + 1e6 };
    fs.writeFileSync(file, JSON.stringify({ version: 1, address: '127.0.0.1', devices: [forged] }));
    fs.chmodSync(file, 0o666);
    ok(!(await call(req('phone').create(ctx), '/api/phone')).j.devices.length, 'nor does a file others can write');
    fs.unlinkSync(file);

    // ---- the log ----
    const text = lines.join('\n');
    ok(
      /iPhone may navigate, type, open for 8 hours/.test(text) && /refused type to iPhone 2/.test(text) && /revoked/.test(text),
      'access and refusals are written down'
    );
    ok((text.match(/refused type/g) || []).length === 1, 'a refusal once a minute, not every time');
    const secrets = Object.keys(jar).map(k => jar[k].split('=')[1]);
    ok(
      !secrets.some(x => text.includes(x)) && !/[0-9a-f]{16}/i.test(text) && !/private words|Mallory|\d+\.\d+\.\d+\.\d+/.test(text),
      'no token, code, address, typed word or name sent by a device is in the log'
    );
  } finally {
    await manage('off');
  }
});
