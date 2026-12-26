// The Network panel (network.js): what it says about the connection, that no address leaves it, and that it only turns an existing VPN on
// and off.
const { ok, call, req, run } = require('./lib');
const { create, link } = req('network');

run(async () => {
  const wifi = {
    state: 'connected',
    ssid: 'Made-up\u0007 net',
    ipAddress: '192.0.2.10',
    gateway: '192.0.2.1',
    dns1: '192.0.2.53',
    onInternet: 'yes',
  };
  ok(
    JSON.stringify(link({ returnValue: true, wired: { state: 'disconnected' }, wifi })) ===
      '{"link":"wifi","name":"Made-up net","online":true}',
    'Wi-Fi: its name, and that it is online'
  );
  ok(
    JSON.stringify(link({ wired: { state: 'connected', onInternet: 'no', ipAddress: '192.0.2.11' }, wifi })) ===
      '{"link":"cable","name":"","online":false}',
    'the cable goes first, without internet'
  );
  ok(link({ wired: { state: 'disconnected' }, wifi: { state: 'disconnected' } }).link === 'none', 'nothing connected');
  ok(
    link({ returnValue: false }).link === 'unknown' && link(null).link === 'unknown' && link({}).link === 'unknown',
    'no answer is not "not connected"'
  );

  let asked = 0,
    turned = [],
    vpn = { on: false, state: 'off', server: 'one', servers: [] };
  const luna = async () => {
    asked++;
    return { returnValue: true, wifi };
  };
  let has = true;
  const f = create({
    luna,
    feature: n =>
      n === 'vpn' && has
        ? { status: async () => vpn, turn: async (on, by) => (turned.push([on, by]), (vpn.on = on), (vpn.state = on ? 'starting' : 'off')) }
        : null,
  });
  ok(asked === 0, 'nothing is read before the panel opens');
  let r = await call(f, '/api/network');
  ok(r.j.link === 'wifi' && r.j.vpn === null && asked === 1, 'without a server there is no VPN row');
  ok(!/192\.0\.2/.test(JSON.stringify(r.j)), 'no address is in the reply');
  ok((await call(f, '/api/network', 'POST', { vpn: true })).code === 409 && !turned.length, 'and nothing to turn on');
  vpn.servers = [{ id: 'one', name: 'Zurich', cc: 'ch' }];
  r = await call(f, '/api/network', 'POST', { vpn: true });
  ok(
    r.j.vpn.on && r.j.vpn.name === 'Zurich' && r.j.vpn.state === 'starting' && turned.join() === 'true,network panel',
    'the VPN is turned on'
  );
  for (const b of [{}, { vpn: 'yes' }, { on: true }, null])
    ok((await call(f, '/api/network', 'POST', b)).code === 400, 'refused: ' + JSON.stringify(b));
  ok(turned.length === 1, 'and nothing changed');
  // the list of servers cannot be read: the chosen one can still be turned off (vpn.js)
  vpn.on = true;
  vpn.state = 'error';
  vpn.servers = [{ id: 'one', name: 'one', cc: '' }];
  ok((await call(f, '/api/network')).j.vpn.on === true, 'a VPN whose servers cannot be read stays in the panel');
  vpn.servers = [];
  has = false;
  ok((await call(f, '/api/network')).j.vpn === null, 'it works without the VPN part');
});
