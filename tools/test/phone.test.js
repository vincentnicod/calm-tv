// Exercise the real TLS listener on an ephemeral loopback port only. No phone or TV needed.
const https = require('https'),
  url = require('url'),
  EventEmitter = require('events');
const { ok, run, call, req, memoryConfig } = require('./lib');
run(async () => {
  const actions = [];
  let front = 'stream';
  const phone = req('phone').create({
    phoneTest: true,
    config: memoryConfig({ dock: ['a', '__hdmi', 'admin', 'b'], tiles: { a: { label: 'Music' } } }),
    luna: async (u, p) => {
      if (/getForegroundAppInfo/.test(u)) return { appId: front, returnValue: true };
      actions.push(p.id);
      return { returnValue: true };
    },
    feature: () => ({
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
    }),
  });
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
            res.on('end', () => resolve({ code: res.statusCode, data: JSON.parse(text) }));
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
  } finally {
    await manage('off');
  }
});
