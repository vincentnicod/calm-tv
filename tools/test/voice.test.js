// Voice answers (voice.js): Home Assistant (Assist) and a language model, against local stand-ins for both.
const fs = require('fs'),
  net = require('net'),
  path = require('path');
const { ok, call, serve, sleep, req, memoryConfig, tmp, run } = require('./lib');

run(async () => {
  const haLog = [],
    TOKEN = 'secret-ha-token-123';
  const ha = await serve((q, r) => {
    let b = '';
    q.on('data', c => (b += c));
    q.on('end', () => {
      const send = (c, o) => {
        r.writeHead(c, { 'content-type': 'application/json' });
        r.end(JSON.stringify(o));
      };
      if (q.headers.authorization !== 'Bearer ' + TOKEN) return send(401, { message: '401: Unauthorized' });
      if (q.url === '/api/config') return send(200, { location_name: 'Home', version: '2026.10.0' });
      if (q.url === '/api/states')
        return send(200, [
          { entity_id: 'light.x', attributes: {} },
          { entity_id: 'conversation.home_assistant', attributes: { friendly_name: 'Home Assistant' } },
          { entity_id: 'conversation.llm', attributes: {} },
        ]);
      if (q.url !== '/api/conversation/process') return send(404, {});
      const o = JSON.parse(b);
      haLog.push(o);
      const reply = (type, speech, code) =>
        send(200, {
          conversation_id: 'conv-1',
          response: { response_type: type, data: code ? { code } : {}, speech: { plain: { speech } } },
        });
      if (o.text === 'turn on the light') return reply('action_done', 'Turned on the light');
      if (o.text === 'quiet') return reply('action_done', '');
      if (o.text === 'slow') return setTimeout(() => reply('query_answer', 'Finally'), 600);
      reply('error', "Sorry, I couldn't understand that", 'no_intent_match');
    });
  });
  const ai = await serve((q, r) => {
    q.on('data', () => {});
    q.on('end', () => {
      r.writeHead(200, { 'content-type': 'application/json' });
      r.end(JSON.stringify({ choices: [{ message: { content: 'The AI says hello' } }] }));
    });
  });
  process.env.CALMTV_OPENROUTER = ai.url;
  const cards = [];
  const conf = memoryConfig();
  const v = req('voice').create({ config: conf, notify: { show: async o => cards.push(o) } });
  const vask = (act, body, method) => call(v, '/api/voice/' + act, method || 'POST', body);

  let r = await vask('set', { ha: { url: 'ftp://x' } });
  ok(r.code === 400, 'a Home Assistant address that is not http(s) is refused');
  r = await vask('set', { ha: { route: 'sideways' } });
  ok(r.code === 400, 'an unknown routing is refused');
  r = await vask('set', { ha: { url: ha.url + '/', token: 'wrong' } });
  ok(
    r.code === 200 && r.j.ha.url === ha.url && r.j.ha.route === 'ha-first',
    'the address is stored without a trailing slash; the default routing is Home Assistant first'
  );
  ok(JSON.stringify(r.j).indexOf('wrong') < 0 && r.j.ha.hasToken === true, 'the status never contains the token');
  r = await vask('ha-test');
  ok(r.code === 502 && /refused the access token/.test(r.j.error), 'a bad token is reported');
  await vask('set', { ha: { token: TOKEN } });
  r = await vask('ha-test');
  ok(r.j.name === 'Home' && r.j.version === '2026.10.0', 'test connection reads the name and version');
  r = await vask('ha-agents');
  ok(
    r.j.agents.length === 2 && r.j.agents[0].id === 'conversation.home_assistant' && r.j.agents[0].name === 'Home Assistant',
    'agents are the conversation.* entities'
  );
  r = await vask('ask', { text: 'turn on the light', card: false });
  ok(r.j.answer === 'Turned on the light' && r.j.via === 'ha', 'Assist answers an understood command');
  r = await vask('ask', { text: 'quiet', card: false });
  ok(r.j.answer === 'Done', 'an action without speech shows Done');
  ok(haLog[1].conversation_id === 'conv-1' && !haLog[0].conversation_id, 'the conversation id is passed on to the next request');
  r = await vask('ask', { text: 'slow', card: false });
  ok(r.j.answer === 'Finally', 'a slow answer is waited for');
  r = await vask('ask', { text: 'what is love', card: false });
  ok(r.j.answer === "Sorry, I couldn't understand that" && r.j.via === 'ha', "not understood and no AI: Assist's own message is shown");
  await vask('set', { llm: { key: 'sk-test', enabled: true } });
  r = await vask('ask', { text: 'what is love', card: false });
  ok(r.j.answer === 'The AI says hello' && r.j.via === 'ai', 'not understood: the same text goes to the AI');
  r = await vask('ask', { text: 'turn on the light', card: false });
  ok(r.j.via === 'ha', 'understood: the AI is not asked');
  await vask('set', { ha: { route: 'ha-only' } });
  r = await vask('ask', { text: 'what is love', card: false });
  ok(r.j.via === 'ha' && /couldn't understand/.test(r.j.answer), 'Home Assistant only: never the AI');
  await vask('set', { ha: { route: 'ai-only' } });
  const n0 = haLog.length;
  r = await vask('ask', { text: 'turn on the light', card: false });
  ok(r.j.via === 'ai' && haLog.length === n0, 'AI only: Home Assistant is not asked');
  await vask('set', { ha: { route: 'ha-first', agent: 'conversation.llm' } });
  await vask('ask', { text: 'turn on the light', card: false });
  ok(haLog[haLog.length - 1].agent_id === 'conversation.llm', 'the chosen agent is sent');
  await vask('set', { ha: { agent: '' } });
  await vask('forget');
  await vask('ask', { text: 'turn on the light', card: false });
  ok(
    !haLog[haLog.length - 1].conversation_id && !('agent_id' in haLog[haLog.length - 1]),
    'forgetting starts a new conversation; no agent means the default'
  );
  await vask('set', { ha: { url: 'http://127.0.0.1:1' } });
  r = await vask('ask', { text: 'turn on the light', card: false });
  ok(r.j.answer === 'The AI says hello' && r.j.via === 'ai', 'Home Assistant unreachable: the AI answers');
  await vask('set', { llm: { clearKey: true } });
  r = await vask('ask', { text: 'turn on the light', card: false });
  ok(!r.j.answer && /Home Assistant:/.test(r.j.error), 'Home Assistant unreachable and no AI: the error is reported');
  await vask('set', { ha: { clear: true } });
  r = await vask('status', null, 'GET');
  ok(r.j.ha.configured === false && r.j.ha.hasToken === false, 'removing Home Assistant clears the address and token');
  // the setup page for a phone (port 8769): it starts, answers with the token only, and stops
  r = await vask('pair');
  ok(r.code === 200 && /^http:\/\/.*:8769\//.test(r.j.url || ''), 'the phone setup page starts (' + JSON.stringify(r.j) + ')');
  const at = r.j.url.replace(/^http:\/\/[^/]+/, ''),
    form = 'url=http://127.0.0.1:9/after';
  /** @param {any} [half] what to do when half of the form was sent */
  const page = half =>
    new Promise(res => {
      const headers = half ? { 'content-length': form.length } : {};
      const q = require('http').request(
        { port: 8769, host: '127.0.0.1', path: at + (half ? '/save' : ''), method: half ? 'POST' : 'GET', headers },
        rs => {
          let b = '';
          rs.on('data', c => (b += c));
          rs.on('end', () => res({ code: rs.statusCode, body: b }));
        }
      );
      q.on('error', e => res({ code: 0, body: String(e) }));
      if (!half) return q.end();
      q.write(form.slice(0, 9));
      setTimeout(() => half().then(() => q.end(form.slice(9))), 100);
    });
  let p = await page();
  ok(p.code === 200 && /Voice setup/.test(p.body), 'the setup page answers at its address');
  const save = text =>
    new Promise(res => {
      const rq = require('http').request(
        { host: '127.0.0.1', port: 8769, method: 'POST', path: r.j.url.replace(/^http:\/\/[^/]+/, '') + '/save' },
        rs => {
          let b = '';
          rs.on('data', c => (b += c));
          rs.on('end', () => res({ code: rs.statusCode, body: b }));
        }
      );
      rq.on('error', e => res({ code: 0, body: String(e) }));
      // in two pieces, the second begins inside the last letter
      const b = Buffer.from(text || 'url=');
      rq.setNoDelay(true);
      rq.write(b.slice(0, -1));
      setTimeout(() => rq.end(b.slice(-1)), 50);
    });
  await save('system=Antworte auf Französisch, à côté');
  ok(conf.get().voice.llm.system === 'Antworte auf Französisch, à côté', 'letters stay whole when a request comes in pieces');
  const update = conf.update;
  conf.update = () => {
    throw Object.assign(new Error('full'), { code: 'ENOSPC' });
  };
  const full = await save();
  conf.update = update;
  ok(full.code === 500 && /could not save/.test(full.body), 'settings that cannot be saved: the page says so (' + full.code + ')');
  // a connection outlives the closing of its server, on Node 16 and before also one that waits
  p = await page(async () => ok((await vask('pair-stop')).code === 200, 'the setup page stops'));
  r = await vask('status', null, 'GET');
  ok(p.code !== 200 && !/after/.test(r.j.url), 'and takes nothing more over a connection that is still open (' + p.code + ')');
  ha.server.close();
  ai.server.close();

  // the microphone's stream opens and stays silent, or stops in the middle of a word
  {
    const P = req('paths'),
      dir = path.join(process.env.CALMTV_DIR, 'voice'),
      bin = path.join(tmp, 'bin'),
      pid = path.join(tmp, 'luna.pid');
    fs.mkdirSync(dir);
    fs.mkdirSync(bin);
    for (const f of ['installed', 'calm-asr']) fs.writeFileSync(path.join(dir, f), '');
    fs.writeFileSync(path.join(bin, 'luna-send'), '#!/bin/sh\necho $$ > "' + pid + '"\nexec sleep 60\n', { mode: 0o755 });
    P.ENV.PATH = bin + ':' + P.ENV.PATH;
    let sound = null;
    const mic = net.createServer(s => {
      s.on('error', () => {});
      if (sound) s.write(sound);
    });
    await new Promise(res => mic.listen(0, '127.0.0.1', () => res(null)));
    const real = net.connect;
    net.connect = /** @type {any} */ (() => real(/** @type {any} */ (mic.address()).port, '127.0.0.1'));
    const deaf = req('voice').create({ config: memoryConfig(), notify: { show: async () => {} }, listenMs: 1500 });
    const listened = async () => {
      const r = await deaf.listen();
      for (let i = 0; i < 60 && deaf.status().listening; i++) await sleep(50);
      // the end of a program is known a moment after it was told to end
      let runs = true;
      for (let i = 0; i < 40 && runs; i++)
        try {
          process.kill(+fs.readFileSync(pid, 'utf8'), 0);
          await sleep(50);
        } catch (_) {
          runs = false;
        }
      return [r.started, deaf.status().listening, deaf.status().last.error || deaf.status().last.state, runs].join();
    };
    let how = await listened();
    ok(
      how === 'true,false,the microphone sent no sound,false',
      'a microphone that sends nothing ends, and its program with it (' + how + ')'
    );
    sound = Buffer.alloc(3200 * 4);
    how = await listened();
    ok(how === 'true,false,nothing heard,false', 'so does one that stops, and voice can be used again (' + how + ')');
    net.connect = real;
    mic.close();
  }
});
