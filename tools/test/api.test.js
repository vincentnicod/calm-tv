// Contract test: starts the service (helper/helper.js) on this machine with a stand-in for luna-send, a stand-in for the GitHub
// API and a temporary Calm TV folder, calls the HTTP API and compares the replies with tools/test/golden/api.json.
// It proves that a change inside the service leaves what the launcher, the manager and the scripts see unchanged.
//   node tools/test/contract.js                  compare with the golden file
//   node tools/test/contract.js --record         write the golden file (only when a change of the API is intended)
//   node tools/test/contract.js --helper <dir>   run another copy of the service, e.g. an older version to record from
// Runs on Node 8.12 and newer. The service gets a free port of its own (CALMTV_PORT), so runs at the same time do not meet.
'use strict';
const fs = require('fs'),
  os = require('os'),
  path = require('path'),
  http = require('http'),
  cp = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GOLDEN = path.join(__dirname, 'golden', 'api.json');
const args = process.argv.slice(2);
const record = args.indexOf('--record') >= 0;
const helperDir = args.indexOf('--helper') >= 0 ? path.resolve(args[args.indexOf('--helper') + 1]) : path.join(ROOT, 'helper');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'calmtv-contract-'));
const D = path.join(tmp, 'calmtv'),
  BIN = path.join(tmp, 'bin'),
  APPS = path.join(tmp, 'apps');
for (const d of [D, BIN, APPS, path.join(APPS, 'netflix'), path.join(tmp, 'svc'), path.join(tmp, 'themes')]) fs.mkdirSync(d);
// a stand-in for /proc: the uptime (log lines), the mounts (is our Home mounted) and one LG input process without the hook
const PROC = path.join(tmp, 'proc');
fs.mkdirSync(PROC);
fs.mkdirSync(path.join(PROC, '4242'));
fs.writeFileSync(path.join(PROC, 'uptime'), '123.45 100.00\n');
fs.writeFileSync(path.join(PROC, 'mounts'), '/dev/root / ext4 ro 0 0\n');
fs.writeFileSync(path.join(PROC, '4242', 'comm'), 'lginput2\n');
fs.writeFileSync(path.join(PROC, '4242', 'maps'), '00400000-00401000 r-xp 00000000 00:00 0 /usr/bin/lginput2\n');
fs.writeFileSync(path.join(APPS, 'netflix', 'icon.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
fs.writeFileSync(
  path.join(D, 'config.json'),
  JSON.stringify(
    {
      dock: ['netflix', 'youtube.leanback.v4'],
      hidden: ['com.webos.app.browser'],
      sort: 'usage',
      clock: 'auto',
      options: { debloat: false, inputKey: false, liveTv: true },
      keys: { input: '241', learned: true },
      theme: { id: 'classic' },
    },
    null,
    2
  )
);
fs.mkdirSync(path.join(D, 'app'));
fs.writeFileSync(path.join(D, 'app', 'version.json'), JSON.stringify({ version: '1.4.15', minService: '1.5.14' }));

// luna-send: the service calls it as  luna-send -n 1 -w <ms> -f <uri> <json>
const LUNA = {
  'com.webos.applicationManager/listApps': {
    returnValue: true,
    apps: [
      { id: 'netflix', title: 'Netflix', icon: 'icon.png', folderPath: path.join(APPS, 'netflix'), type: 'web', visible: true },
      { id: 'youtube.leanback.v4', title: 'YouTube', icon: 'missing.png', folderPath: path.join(APPS, 'youtube'), type: 'web' },
      { id: 'com.webos.app.home', title: 'Home', icon: 'x.png', folderPath: APPS, visible: true },
      { id: 'com.webos.app.hidden', title: 'Hidden', icon: 'x.png', folderPath: APPS, visible: false },
    ],
  },
  'com.webos.applicationManager/getForegroundAppInfo': { returnValue: true, appId: 'netflix', windowId: '', processId: '' },
  'com.webos.service.eim/getAllInputStatus': {
    returnValue: true,
    devices: [{ id: 'HDMI_1', appId: 'com.webos.app.hdmi1', label: 'HDMI 1', connected: true }],
  },
  'com.webos.service.tv.systemproperty/getSystemInfo': {
    returnValue: true,
    sdkVersion: '10.2.2',
    firmwareVersion: '33.23.05',
    modelName: 'OLED65G26LA',
  },
};
fs.writeFileSync(
  path.join(BIN, 'luna-stub.js'),
  'var u=process.argv.slice(2).filter(function(a){return /^luna:/.test(a)})[0]||"";var k=u.replace("luna://","");' +
    'var t=' +
    JSON.stringify(LUNA) +
    ';fs=require("fs");fs.appendFileSync(' +
    JSON.stringify(path.join(tmp, 'luna.log')) +
    ',k+"\\n");' +
    'process.stdout.write(JSON.stringify(t[k]||{returnValue:true}))'
);
fs.writeFileSync(
  path.join(BIN, 'luna-send'),
  '#!/bin/sh\nexec "' + process.execPath + '" "' + path.join(BIN, 'luna-stub.js') + '" "$@"\n',
  { mode: 0o755 }
);

// GitHub: the latest release and the list of releases (test builds)
const release = {
  tag_name: 'v99.1.0',
  body: 'Release notes.',
  assets: [
    'launcher-99.1.0.tgz',
    'launcher-99.1.0.tgz.sha256',
    'com.calmtv.manager_99.1.0_all.ipk',
    'com.calmtv.manager_99.1.0_all.ipk.sha256',
  ].map(n => ({ name: n, browser_download_url: 'http://127.0.0.1:1/' + n })),
};
const gh = http.createServer((q, r) => {
  r.setHeader('content-type', 'application/json');
  if (/\/releases\/latest$/.test(q.url)) return r.end(JSON.stringify(release));
  if (/\/releases(\?|$)/.test(q.url))
    return r.end(
      JSON.stringify([
        release,
        {
          tag_name: 'test-branch-a',
          prerelease: true,
          body: 'build: abcdef1\nbranch: branch-a',
          published_at: '2026-01-02T00:00:00Z',
          assets: [],
        },
      ])
    );
  // a fixed catalogue (Classic and Bloom from this checkout), so a theme added to the repository does not change the recorded replies
  if (q.url === '/themes/index.json') {
    const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'themes', 'index.json'), 'utf8'));
    idx.themes = idx.themes.filter(t => t.id === 'classic' || t.id === 'bloom');
    r.setHeader('content-type', 'application/octet-stream');
    return r.end(JSON.stringify(idx));
  }
  const f = path.join(ROOT, 'themes', q.url.replace(/^\/themes\//, '').replace(/\.\./g, '')); // the themes folder of this checkout
  if (q.url.indexOf('/themes/') === 0 && fs.existsSync(f) && fs.statSync(f).isFile()) {
    r.setHeader('content-type', 'application/octet-stream');
    return r.end(fs.readFileSync(f));
  }
  r.statusCode = 404;
  r.end('{}');
});

let port = 0;
function request(method, p, body, origin) {
  return new Promise(resolve => {
    const data = body === undefined ? '' : JSON.stringify(body),
      headers = { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) };
    if (origin !== undefined) headers.origin = origin;
    const q = http.request({ host: '127.0.0.1', port, method, path: p, headers }, r => {
      const b = [];
      r.on('data', c => b.push(c));
      r.on('end', () =>
        resolve({
          status: r.statusCode,
          type: r.headers['content-type'] || '',
          cors: r.headers['access-control-allow-origin'] || '',
          body: Buffer.concat(b),
        })
      );
    });
    q.on('error', e => resolve({ status: 0, type: '', cors: '', body: Buffer.from('connection error ' + e.code) }));
    q.end(data);
  });
}

// what changes from run to run (times, temporary paths, the version under test) is replaced before comparing
const VOLATILE = ['ip', 'checking', 'checkedAt', 'at', 'now', 'pickerShownAt', 'fetchedAt', 'started', 'seconds', 'expires', 'uptime'];
function clean(v, version) {
  if (Array.isArray(v)) return v.map(x => clean(x, version));
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = VOLATILE.indexOf(k) >= 0 ? '<time>' : clean(v[k], version);
    return o;
  }
  if (typeof v === 'string') return v.split(tmp).join('<tmp>').split(version).join('<version>');
  return v;
}

const CALLS = [
  ['version', 'GET', '/api/version'],
  ['apps', 'GET', '/api/apps'],
  ['inputs', 'GET', '/api/inputs'],
  ['foreground', 'GET', '/api/foreground'],
  ['launch a bad id', 'POST', '/api/launch', { id: 'bad id!' }],
  ['launch', 'POST', '/api/launch', { id: 'netflix', params: { a: 1 } }],
  ['a web page is refused', 'GET', '/api/apps', undefined, 'http://evil.example'],
  ['preflight from our app', 'OPTIONS', '/api/apps', undefined, 'null'],
  ['webOS 6 app origin', 'GET', '/api/version', undefined, 'file://com.webos.app.home-webos'],
  ['another app origin is refused', 'GET', '/api/version', undefined, 'file://com.other.app-webos'],
  [
    'save the launcher settings',
    'POST',
    '/api/config',
    { dock: ['netflix'], hidden: [], sort: 'alpha', clock: '24', junk: 1, options: { inputKey: true } },
  ],
  ['the launcher settings are kept, the rest too', 'GET', '/api/apps'],
  [
    'save app looks and the HDMI card',
    'POST',
    '/api/config',
    {
      dock: ['__hdmi', 'netflix'],
      tiles: { 'youtube.leanback.v4': { label: 'YouTube', icon: 'youtube' }, 'bad id!': { label: 'x' }, netflix: { icon: 'nope' } },
      hdmi: '1',
    },
  ],
  ['app looks and the HDMI card are kept', 'GET', '/api/apps'],
  ['manager check', 'POST', '/api/manager/check'],
  ['manager status', 'GET', '/api/manager/status'],
  ['test builds', 'GET', '/api/manager/tests'],
  ['an option', 'POST', '/api/manager/options', { debloat: false, inputKey: false, liveTv: false }],
  ['notification api', 'GET', '/api/manager/notify-api'],
  ['live status', 'GET', '/api/live/status'],
  ['live channels', 'GET', '/api/live/channels'],
  ['live state', 'GET', '/api/live/state'],
  ['live home', 'GET', '/api/live/home'],
  ['themes', 'GET', '/api/theme/list'],
  ['voice', 'GET', '/api/voice/status'],
  ['vpn without a server', 'GET', '/api/vpn'],
  ['vpn cannot turn on without a server', 'POST', '/api/vpn', { on: true }],
  ['icon', 'GET', '/icon/netflix'],
  ['icon of an app without the file', 'GET', '/icon/youtube.leanback.v4'],
  ['icon of an unknown app', 'GET', '/icon/nope'],
  ['log line', 'GET', '/api/log?m=contract%20test'],
  ['unknown route', 'GET', '/nope'],
  ['what a removal would leave', 'GET', '/api/manager/removal'],
];

const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  await new Promise(r => gh.listen(0, '127.0.0.1', r));
  const ghUrl = 'http://127.0.0.1:' + gh.address().port;
  const free = http.createServer();
  await new Promise(r => free.listen(0, '127.0.0.1', r));
  port = free.address().port;
  await new Promise(r => free.close(r));
  const env = Object.assign({}, process.env, {
    PATH: BIN + ':' + process.env.PATH,
    CALMTV_PORT: String(port),
    CALMTV_DIR: D,
    CALMTV_SERVICE_DIR: path.join(tmp, 'svc'),
    CALMTV_LIVE_DIR: path.join(D, 'live'),
    CALMTV_THEMES: path.join(tmp, 'themes'),
    CALMTV_THEMES_URL: ghUrl + '/themes',
    CALMTV_API: ghUrl,
    CALMTV_RUNFILE: path.join(tmp, 'run.json'),
    CALMTV_PROC: PROC,
  });
  const log = fs.openSync(path.join(tmp, 'service.log'), 'w');
  fs.writeFileSync(path.join(D, 'BUILD'), '0123456789ab\n');
  const svc = cp.spawn(process.execPath, [path.join(helperDir, 'helper.js')], { env, cwd: helperDir, stdio: ['ignore', log, log] });
  let up = false;
  for (let i = 0; i < 60 && !up; i++) {
    await sleep(200);
    up = (await request('GET', '/api/version')).status === 200;
  }
  let failed = 0;
  const finish = code => {
    try {
      svc.kill('SIGKILL');
    } catch (_) {}
    gh.close();
    if (process.env.CALMTV_CONTRACT_KEEP) console.error('kept ' + tmp);
    else cp.spawnSync('rm', ['-rf', tmp]);
    process.exit(code);
  };
  // an answer counts only while our own service runs: with the port taken it ends, and somebody else would be answering
  if (!up || svc.exitCode !== null) {
    console.error('FAIL the service did not start:\n' + fs.readFileSync(path.join(tmp, 'service.log'), 'utf8').slice(-2000));
    return finish(1);
  }
  await sleep(1500); // let the start-up work (system info, theme catalogue) settle
  const version = JSON.parse((await request('GET', '/api/version')).body).version;
  // new files under a process that is still running: it goes on saying what it is itself
  const about = async u => JSON.parse(String((await request('GET', u)).body));
  const told = [(await about('/api/version')).build, (await about('/api/native')).build];
  fs.writeFileSync(path.join(D, 'BUILD'), 'fedcba987654\n');
  told.push((await about('/api/version')).build, (await about('/api/native')).build);
  fs.unlinkSync(path.join(D, 'BUILD'));
  if (told.join() !== Array(4).fill('0123456789ab').join()) {
    console.error('FAIL the running service says which build it is, whatever the files say by now: ' + told);
    failed++;
  } else console.log('ok   the running service says which build it is, whatever the files say by now');
  const out = {};
  for (const [name, method, p, body, origin] of CALLS) {
    const r = await request(method, p, body, origin === undefined ? 'null' : origin);
    let b;
    try {
      b = JSON.parse(r.body.toString());
    } catch (_) {
      b = r.body.length ? { bytes: r.body.length } : '';
    }
    out[name] = clean({ status: r.status, type: r.type, cors: r.cors, body: b }, version);
  }
  const conf = JSON.parse(fs.readFileSync(path.join(D, 'config.json'), 'utf8'));
  out['config.json afterwards'] = clean(conf, version);
  if (record) {
    fs.writeFileSync(GOLDEN, JSON.stringify(out, null, 1) + '\n');
    console.log('wrote ' + path.relative(ROOT, GOLDEN));
    return finish(0);
  }
  const want = JSON.parse(fs.readFileSync(GOLDEN, 'utf8'));
  for (const k of Object.keys(want).concat(Object.keys(out).filter(k => !(k in want)))) {
    const a = JSON.stringify(want[k]),
      b = JSON.stringify(out[k]);
    if (a === b) {
      console.log('ok   api: ' + k);
      continue;
    }
    failed++;
    // show where the two first differ
    let d = 0;
    while (a && b && d < a.length && a[d] === b[d]) d++;
    const at = Math.max(0, d - 120);
    console.log(
      'FAIL api: ' + k + '\n  expected …' + (a || 'nothing').slice(at, d + 200) + '\n  got      …' + (b || 'nothing').slice(at, d + 200)
    );
  }
  // routes added after 1.5.16 (not in the golden file): the TV profile and which parts of the service run
  if (!/^1\.5\./.test(version)) {
    const tv = JSON.parse((await request('GET', '/api/tv', undefined, 'null')).body);
    const sv = JSON.parse((await request('GET', '/api/service', undefined, 'null')).body);
    const want = [
      'core',
      'notify',
      'voice',
      'live',
      'theme',
      'inputkey',
      'notifyapi',
      'manager',
      'apps',
      'native',
      'phone',
      'running',
      'weather',
      'quick',
      'oled',
      'system',
      'vpn',
      'presses',
      'network',
      'widgets',
      'actions',
      'house',
      'preload',
      'zram',
      'fstrim',
      'pagekey',
    ];
    const okTv = tv.sdk === '10.2.2' && tv.pickerMode === 'overlay' && tv.notifyWindow === 'topui';
    const okSv = JSON.stringify(sv.features) === JSON.stringify(want) && !Object.keys(sv.failed).length;
    console.log((okTv ? 'ok   ' : 'FAIL ') + 'api: /api/tv gives the TV profile');
    console.log((okSv ? 'ok   ' : 'FAIL ') + 'api: /api/service lists every part as running: ' + JSON.stringify(sv));
    if (!okTv) failed++;
    if (!okSv) failed++;
  }
  console.log(failed ? failed + ' API contract check(s) failed' : 'the API answers as recorded');
  finish(failed ? 1 : 0);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
