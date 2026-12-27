// Who may use the service, in a real browser: the real service (helper/helper.js) on a made-up TV, our real pages opened as local files, as
// on the TV, and a web page that tries it from a sandboxed frame and under a name of its own. Nothing leaves this computer.
//   CHROME=/path/to/browser node tools/key-check.mjs
import cp from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
const { ok, run, serve, sleep, tmp, helper } = createRequire(import.meta.url)('./test/lib');
const root = path.join(import.meta.dirname, '..');

run(async () => {
  const D = path.join(tmp, 'calmtv'),
    APPS = path.join(tmp, 'apps'),
    BIN = path.join(tmp, 'bin'),
    ICON = path.join(APPS, 'film'),
    BOOT = path.join(tmp, 'proc/sys/kernel/random/boot_id'),
    LAUNCHED = path.join(tmp, 'launched'),
    MARKER = 'made-up-token';
  const mkdir = d => fs.mkdirSync(d, { recursive: true });
  const { server: spare, url: free } = await serve(() => {});
  const PORT = new URL(free).port,
    SERVICE = 'http://127.0.0.1:' + PORT;
  await new Promise(r => spare.close(r));

  // ---- the TV
  [ICON, BIN, path.dirname(BOOT), path.join(D, 'app')].forEach(mkdir);
  fs.copyFileSync(path.join(root, 'app/icon.png'), path.join(ICON, 'icon.png'));
  const apps = [{ id: 'film', title: 'Films', icon: 'icon.png', folderPath: ICON, type: 'web', visible: true }];
  fs.writeFileSync(
    path.join(BIN, 'luna.js'),
    `const a = process.argv.join(' ');
if (/applicationManager\\/launch/.test(a)) require('fs').appendFileSync(${JSON.stringify(LAUNCHED)}, a + '\\n');
console.log(JSON.stringify(/listApps/.test(a) ? { returnValue: true, apps: ${JSON.stringify(apps)} } : { returnValue: true }));`
  );
  fs.writeFileSync(path.join(BIN, 'luna-send'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(BIN, 'luna.js')}" "$@"\n`, {
    mode: 0o755,
  });
  fs.writeFileSync(
    path.join(D, 'config.json'),
    JSON.stringify({ dock: ['film'], notifyApi: { enabled: false, port: 8767, token: MARKER, allow: [] } })
  );
  // the pages as they are installed, but for the port
  const page = (from, to) => {
    fs.cpSync(path.join(root, from), to, { recursive: true, filter: f => !/\/src$/.test(f) });
    const f = path.join(to, 'index.html');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replaceAll('http://127.0.0.1:8765', SERVICE));
    return 'file://' + f;
  };
  const at = {
    home: page('app', path.join(D, 'home-overlay')),
    manager: page('manager/app', path.join(APPS, 'com.calmtv.manager')),
    picker: page('picker/app', path.join(APPS, 'com.calmtv.picker')),
  };
  page('app', path.join(D, 'app'));

  let service = null;
  const get = (u, headers) =>
    new Promise(done => {
      http
        .get(SERVICE + u, { headers }, r => {
          let t = '';
          r.on('data', c => (t += c));
          r.on('end', () => done({ status: r.statusCode, text: t }));
        })
        .on('error', () => done({ status: 0, text: '' }));
    });
  const stop = async () => {
    if (!service) return;
    const gone = new Promise(r => service.once('exit', r));
    service.kill('SIGKILL');
    await gone;
    service = null;
  };
  const start = async id => {
    await stop();
    fs.writeFileSync(BOOT, id + '\n');
    service = cp.spawn(process.execPath, [path.join(helper, 'helper.js')], {
      stdio: 'ignore',
      env: {
        ...process.env,
        PATH: BIN + ':' + process.env.PATH,
        CALMTV_PORT: PORT,
        CALMTV_APPS: APPS,
        CALMTV_CHOICE: path.join(tmp, 'choice'),
        CALMTV_LIVE_INFO: path.join(APPS, 'none/appinfo.json'),
        CALMTV_CALM_INFO: path.join(APPS, 'none/appinfo.json'),
        CALMTV_API: 'http://127.0.0.1:1',
        CALMTV_THEMES_URL: 'http://127.0.0.1:1',
      },
    });
    for (let i = 0; i < 50 && (await get('/api/version')).status !== 200; i++) await sleep(100);
  };

  // ---- the browser
  const browser = await chromium.launch({
    executablePath: process.env.CHROME,
    headless: true,
    args: ['--host-resolver-rules=MAP evil.example 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  const errors = [];
  /** Opens a page of ours and says how the service answered it */
  const open = async (url, ready) => {
    const p = await browser.newPage({ viewport: { width: 1920, height: 1080 }, locale: 'en-GB' }),
      seen = { answers: [], icons: 0 };
    p.on('pageerror', e => errors.push(e.message));
    p.on('response', r => {
      if (r.url().startsWith(SERVICE + '/icon/')) seen.icons += r.ok() ? 1 : 0;
      else if (r.url().startsWith(SERVICE)) seen.answers.push(r.status());
    });
    p.on('requestfailed', r => r.url().startsWith(SERVICE) && !/ABORTED/.test(r.failure().errorText) && seen.answers.push(0));
    await p.addInitScript(() => {
      window.webOSSystem = { launchParams: '{"panel":"switch","ondemand":true}', hide() {} };
      window.close = () => {};
    });
    await p.goto(url);
    await p.waitForFunction(ready, null, { timeout: 10000 }).catch(() => seen.answers.push(-1));
    await p.waitForTimeout(300);
    await p.close();
    return seen;
  };
  const READY = {
    home: () => /Films/.test(document.body.textContent),
    manager: () => typeof offline !== 'undefined' && !offline && !!st && !!st.service, // eslint-disable-line no-undef
    picker: () => window.dest && !dest.busy && document.querySelector('#strip'), // eslint-disable-line no-undef
  };
  const well = s => s.answers.length > 0 && s.answers.every(c => c >= 200 && c < 300);

  // ---- the web page
  const TRY = `(async () => {
    const o = {}, A = '${SERVICE}', json = { 'content-type': 'application/json' };
    const go = async (name, u, how) => { try { const r = await fetch(A + u, how); o[name] = r.status + ' ' + (await r.text()).slice(0, 200); } catch (e) { o[name] = 'nothing'; } };
    await go('token', '/api/manager/notify-api');
    await go('apps', '/api/apps');
    await go('simple', '/api/launch', { method: 'POST', body: '{"id":"film"}' });
    await go('launch', '/api/launch', { method: 'POST', headers: json, body: '{"id":"film"}' });
    await go('blind', '/api/launch', { method: 'POST', mode: 'no-cors', body: '{"id":"film"}' });
    await go('guessed', '/api/apps', { headers: { Accept: 'application/x-calmtv.home.${'0'.repeat(32)}' } });
    parent.postMessage(JSON.stringify(o), '*');
  })()`;
  const { server: web, url: evil } = await serve((q, r) => {
    r.setHeader('content-type', 'text/html');
    r.end('<!doctype html><title>A web page</title>');
  });
  const attack = async () => {
    fs.rmSync(LAUNCHED, { force: true });
    const p = await browser.newPage();
    await p.goto(evil);
    const said = await p.evaluate(
      code =>
        new Promise(done => {
          addEventListener('message', e => done(JSON.parse(e.data)));
          const f = document.createElement('iframe');
          f.sandbox = 'allow-scripts';
          f.srcdoc = '<script>' + code + '</' + 'script>';
          document.body.appendChild(f);
        }),
      TRY
    );
    await p.close();
    return { said, launched: fs.existsSync(LAUNCHED) };
  };

  try {
    await start('one');
    ok(
      Object.values(at).every(u => fs.readFileSync(new URL(u), 'utf8').includes('<head><script src="key.js"></script>')),
      'the service puts its line into the installed pages'
    );
    let a = await attack();
    ok(a.said.token.includes(MARKER) && a.launched, 'nothing is refused yet: the web page gets in, as it always did');
    for (const name of Object.keys(at)) {
      const s = await open(at[name], READY[name]);
      ok(well(s), `${name} works with the key: ${JSON.stringify(s)}`);
    }
    const kept = JSON.parse(fs.readFileSync(path.join(D, 'page-key.json'), 'utf8'));
    ok(
      ['home', 'manager', 'picker'].every(n => kept.proved.includes(n)),
      'the key arrived from each of them: ' + kept.proved
    );

    await start('two');
    a = await attack();
    // "0 ": a request whose answer nobody may read. It was refused too: nothing was launched
    ok(
      Object.values(a.said).every(t => t === 'nothing' || t === '0 ') && !a.launched,
      'after the next start the web page gets nothing: ' + JSON.stringify(a.said)
    );
    for (const name of Object.keys(at)) {
      const s = await open(at[name], READY[name]);
      ok(well(s) && (name !== 'home' || s.icons > 0), `${name} works as before: ${JSON.stringify(s)}`);
    }
    // the name of a web page that leads to this TV
    const p = await browser.newPage(),
      r = await p.goto(`http://evil.example:${PORT}/api/manager/notify-api`);
    ok(r.status() === 403 && !(await r.text()).includes(MARKER), 'under a name of its own it gets nothing either');
    await p.close();
    ok((await get('/api/apps')).status === 200, 'programs on the TV go on');

    fs.writeFileSync(path.join(D, 'page-key-off'), '');
    ok((await attack()).said.token.includes(MARKER), 'page-key-off opens it again');
    await stop();

    ok(!errors.length, 'no page errors ' + errors.join('; '));

    // A service from before the key allows no other header than content-type. The browser asks first (OPTIONS) where it needs to
    const before = { GET: 0, asked: [] };
    const old = http.createServer((q, s) => {
      s.setHeader('Access-Control-Allow-Origin', 'null');
      s.setHeader('Access-Control-Allow-Headers', 'content-type');
      if (q.method === 'OPTIONS') before.asked.push(q.headers['access-control-request-method']);
      else before[q.method]++;
      s.end(q.method === 'OPTIONS' ? '' : '{}');
    });
    await new Promise(done => old.listen(+PORT, '127.0.0.1', done));
    for (const name of Object.keys(at)) {
      before.GET = 0;
      const s = await open(at[name], () => true);
      ok(
        before.GET > 0 && !before.asked.includes('GET') && !s.answers.includes(0),
        `${name} works with an older service, one request for each GET`
      );
    }
    old.closeAllConnections();
    old.close();
  } finally {
    await stop();
    await browser.close();
    web.close();
  }
});
