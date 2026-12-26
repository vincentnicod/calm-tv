// Voice, notifications and Home Assistant as the native Home finds them: Classic's own service parts, made-up senders and a made-up
// Home Assistant on this computer. Run by tests/service.rs. Prints one line per check and exits with 1 when one failed.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'calm-interfaces-'));
process.env.CYTV_DIR = folder; // nothing is installed here
const part = name => require('../../helper/' + name + '.js');

let failed = 0;
const ok = (good, name) => {
  process.stdout.write((good ? 'ok   ' : 'FAIL ') + name + '\n');
  if (!good) failed++;
};
// The service log, which Share log hands on
let log = '';
console.log = console.error = (...a) => (log += a.join(' ') + '\n');

// The TV: only what notifications start
const started = [];
const luna = require.resolve('../../helper/luna.js');
require.cache[luna] = {
  id: luna,
  filename: luna,
  loaded: true,
  exports: async (uri, p) => (started.push([uri.split('/').pop(), p]), { returnValue: true }),
};

const listen = handler =>
  new Promise(done => {
    const s = http.createServer(handler).listen(0, '127.0.0.1', () => done([s, s.address().port]));
  });
const [free, port] = await listen(() => {});
await new Promise(r => free.close(r));
const send = async (token, body, where = '/notify') => {
  try {
    const headers = token ? { authorization: 'Bearer ' + token } : {};
    const r = await fetch(
      `http://127.0.0.1:${port}${where}`,
      body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) }
    );
    return [r.status, await r.text()];
  } catch (_) {
    return [0, 'closed'];
  }
};
const call = async (f, url, body) => {
  let out;
  const res = { setHeader() {}, writeHead: code => (res.code = code), end: text => (out = text) };
  await f.handle({ method: body ? 'POST' : 'GET', url, headers: {} }, res, url, async () => body || {});
  return { code: res.code, text: String(out), json: JSON.parse(out) };
};

try {
  // ---- notifications from the network ----
  const config = part('config').memory({ dock: ['example.news'], notifyApi: { port } }, line => (log += line + '\n'));
  const notify = part('notify').create();
  const api = part('notifyapi').create({ config, notify });
  const card = { title: 'Front door', text: 'Someone is there', seconds: 5 };
  api.start();
  ok((await send('', card))[0] === 0 && !api.info().token, 'off until it is switched on: nothing listens and no token exists');
  const first = api.set({ enabled: true }).token;
  await new Promise(r => setTimeout(r, 50));
  ok((await send('', card))[0] === 401 && (await send('x'.repeat(first.length), card))[0] === 401, 'a sender without the token is refused');
  ok(started.length === 0, 'a refused sender shows nothing');
  ok((await send(first, card))[0] === 200, 'a sender with the token is accepted');
  ok(
    started.length === 1 &&
      started[0][0] === 'launch' &&
      started[0][1].id === 'com.cleanyourtv.notify' &&
      started[0][1].params.title === 'Front door',
    'the card opens in its own window, Home is not started or closed'
  );
  ok(
    !started[0][1].params.kind && !(await send(first, { ...card, kind: 'listening' }), started[1][1].params.kind),
    'a sender cannot imitate the voice card'
  );
  const secret = `http://127.0.0.1:${port}/t/private?key=hidden-in-address`;
  await send(first, { ...card, image: secret });
  const shown = JSON.stringify(started[2][1]);
  ok(
    /\(image: /.test(shown) && !shown.includes('hidden-in-address') && !started[2][1].params.image,
    'a picture from the TV itself is refused, the card still appears'
  );
  ok((await send(first, {}))[0] === 400, 'an empty card is refused');
  ok((await send(first, undefined, '/api/apps'))[0] === 404, 'the token opens nothing else of the service');
  const second = api.set({ regenerate: true }).token;
  ok(
    second !== first && (await send(first, card))[0] === 401 && (await send(second, card))[0] === 200,
    'a new token ends the old one at once'
  );
  const page = api.set({ page: true }).pageUrl.replace(/^http:\/\/[^/]+/, '');
  ok((await send('', undefined, page))[1].includes(second), 'the phone page shows the token');
  api.set({ enabled: false });
  await new Promise(r => setTimeout(r, 50));
  ok((await send(second, card))[0] === 0, 'switched off: the port is closed');
  api.set({ enabled: true });
  await new Promise(r => setTimeout(r, 50));
  ok((await send('', undefined, page))[0] === 401, 'the old phone page stays closed after switching on again');
  for (let i = 0; i < 12; i++) await send('guess', card);
  ok((await send(second, card))[0] === 429, 'ten wrong tokens lock the address out');
  api.set({ enabled: false });

  // ---- voice and Home Assistant ----
  const TOKEN = 'made-up-home-assistant-token',
    KEY = 'made-up-ai-key',
    SPOKEN = 'switch off the kitchen light';
  let answer = 'ok';
  const [ha, haPort] = await listen((q, r) => {
    q.resume().on('end', () => {
      if (answer === 'drop') return q.socket.destroy();
      const good = q.headers.authorization === 'Bearer ' + TOKEN;
      r.writeHead(answer === 'broken' ? 500 : good ? 200 : 401, { 'content-type': 'application/json' });
      if (answer === 'garbage') return r.end('<html>');
      r.end(
        JSON.stringify(
          good
            ? { conversation_id: 'c', response: { response_type: 'action_done', data: {}, speech: { plain: { speech: 'Done it' } } } }
            : {}
        )
      );
    });
  });
  const cards = [];
  const voice = part('voice').create({ config, notify: { show: async o => cards.push(o) } });
  const v = (act, body) => call(voice, '/api/voice/' + act, body);
  let r = await v('status');
  ok(!r.json.enabled && !r.json.installed, 'voice is off and not installed until somebody asks');
  r = await v('set', { enabled: true });
  ok(!r.json.enabled, 'it cannot be switched on before it is installed');
  r = await v('listen', {});
  ok(r.json.started === false && cards.length === 0, 'the microphone is not opened without it');
  r = await v('ask', { text: SPOKEN });
  ok(r.code === 400 && cards.length === 0, 'text goes nowhere before a destination is set');
  r = await v('set', { ha: { url: `http://127.0.0.1:${haPort}`, token: TOKEN }, llm: { key: KEY } });
  ok(r.code === 200 && r.json.ha.hasToken, 'Home Assistant is set up');
  ok(!(r.text + (await v('status')).text).match(new RegExp(TOKEN + '|' + KEY)), 'the status holds neither the token nor the key');
  r = await v('ask', { text: SPOKEN, card: false });
  ok(r.json.answer === 'Done it' && r.json.via === 'ha', 'Home Assistant answers');
  for (const [how, name] of [
    ['drop', 'cuts the line'],
    ['broken', 'fails'],
    ['garbage', 'answers nonsense'],
  ]) {
    answer = how;
    r = await v('ask', { text: SPOKEN, card: false });
    ok(!r.json.answer && r.json.error && !r.text.includes(TOKEN), `Home Assistant ${name}: an error without the token`);
  }
  answer = 'ok';

  // ---- what leaves the service ----
  const parts = { voice, notifyapi: api };
  const apps = part('apps').create({
    config,
    luna: async () => ({ returnValue: true, apps: [] }),
    feature: n => parts[n] || null,
    version: 'test',
  });
  r = await call(apps, '/api/apps');
  const secrets = new RegExp([TOKEN, KEY, first, second].join('|'));
  ok(
    r.json.config.dock[0] === 'example.news' && !r.json.config.voice && !r.json.config.notifyApi,
    'Home receives its settings without voice and notifications'
  );
  ok(!secrets.test(r.text), 'Home receives no secret');
  ok(!secrets.test(log) && !log.includes(SPOKEN), 'the service log holds no secret and nothing that was said');
  const redact = new Function(
    fs.readFileSync(new URL('../../helper/sharelog.js', import.meta.url), 'utf8').match(/function redact\(t\) \{[^]*?\n\}\n/)[0] +
      'return redact'
  )();
  ok(!secrets.test(redact(JSON.stringify(config.get(), null, 2))), 'Share log masks the settings file should it ever appear in a report');

  // ---- taken back ----
  r = await v('set', { ha: { clear: true }, llm: { clearKey: true } });
  ok(!r.json.ha.configured && !r.json.ha.hasToken, 'Home Assistant is forgotten');
  ok(!new RegExp(TOKEN + '|' + KEY).test(JSON.stringify(config.get())), 'its token and the key are gone from the settings');
  ok((await v('ask', { text: SPOKEN })).code === 400, 'text goes nowhere again');
  ha.close();
} catch (e) {
  ok(false, 'stopped: ' + e.stack);
}
fs.rmSync(folder, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
