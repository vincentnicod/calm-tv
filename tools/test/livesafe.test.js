// Live TV against attacks and broken providers: the limit of five codes holds on one open connection, odd bodies are answered, and a
// redirect that cannot be read never ends the service.
const net = require('net');
const { ok, fake, serve, sleep, req, run } = require('./lib');
const live = req('live'),
  fetch = req('fetch');
const ask = async (u, method, body) => {
  const x = fake(u, method);
  await live.handle(x.req, x.res, u.split('?')[0], async () => body || {});
  return JSON.parse(x.res.out || '{}');
};
const post = body => 'POST /start HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body;
// everything on one connection; resolves with what came back
const raw = (port, text) =>
  new Promise(resolve => {
    let s = '';
    const c = net.connect(port, '127.0.0.1', () => c.write(text));
    c.on('data', d => (s += d));
    c.on('error', () => {});
    c.on('close', () => resolve(s));
    setTimeout(() => c.destroy(), 1500);
  });
run(async () => {
  const pair = async () => {
    const p = await ask('/api/live/pair', 'POST');
    await sleep(100);
    return { code: String(p.code), port: +/:(\d+)$/.exec(p.url)[1] };
  };
  let p = await pair(),
    text = '';
  for (let i = 0; i < 300; i++) text += post(JSON.stringify({ code: '000000' }));
  let s = await raw(p.port, text + post(JSON.stringify({ code: p.code })));
  ok(!/HTTP\/1\.1 200/.test(s), 'the right code after 300 wrong ones on one connection opens nothing');
  ok((s.match(/HTTP\/1\.1 403/g) || []).length <= 5, 'and at most five are answered');
  p = await pair();
  s = await raw(p.port, post('null'));
  ok(/HTTP\/1\.1 403/.test(s), 'a body that is null is a wrong code, and is answered');
  s = await raw(p.port, post('{"code":{"toString":1}}'));
  ok(/HTTP\/1\.1 403/.test(s), 'and so is a code that is not text');
  s = await raw(p.port, post(JSON.stringify({ code: p.code })));
  ok(/HTTP\/1\.1 200/.test(s), 'the right code still works after two wrong ones');

  const bad = await serve((q, r) => {
    r.writeHead(302, { location: q.url === '/tls' ? 'https://127.0.0.1:1/' : 'http://[' });
    r.end();
  });
  const why = await fetch.read(bad.url + '/x').then(
    () => 'none',
    e => e.code
  );
  ok(why === 'url', 'a redirect that is not an address is an error, not a crash');
  ok((await live.probe(bad.url + '/x')).reason === 'unreachable', 'also when a channel is asked why it does not play');
  ok((await live.probe(bad.url + '/tls')).reason === 'unreachable', 'and a redirect from http to https is followed');
  bad.server.close();
});
