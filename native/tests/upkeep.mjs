// The TV's upkeep while the native Home is the chosen one: Classic's own system, OLED, preload, debloat and manager parts and its boot
// script, on made-up files and with stand-ins for every program. Run by tests/service.rs. Classic's old way of taking over LG's Home
// (a mount) has to stay off whatever is pressed in the manager. One line per check, exit 1 when one failed.
import cp from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const part = name => require('../../helper/' + name + '.js');
const NATIVE = 'com.calmtv.calm.native';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'calm-upkeep-'));
const at = (...p) => path.join(dir, ...p);
const put = (file, text, mode) => (
  fs.mkdirSync(path.dirname(at(file)), { recursive: true }), fs.writeFileSync(at(file), text, { mode: mode || 0o644 })
);
Object.assign(process.env, {
  CALMTV_DIR: at('calmtv'),
  CALMTV_SERVICE_DIR: at('service'),
  CALMTV_PROC: at('proc'),
  CALMTV_SYS: at('sys'),
  CALMTV_PNWASH: at('pnwash'),
  CALMTV_CHOICE: at('choice'),
  CALMTV_CALM_INFO: at('classic', 'appinfo.json'),
  CALMTV_CHOOSER_DEBLOAT: at('debloat-on'),
  CALMTV_RUNFILE: at('run.json'),
});
let failed = 0;
const ok = (good, name) => {
  process.stdout.write((good ? 'ok   ' : 'FAIL ') + name + '\n');
  if (!good) failed++;
};
console.log = console.error = () => {};
const call = async (f, url, body) => {
  const out = {};
  const res = { setHeader() {}, writeHead: code => (out.code = code), end: text => (out.json = JSON.parse(text)) };
  await f.handle({ method: body ? 'POST' : 'GET', url, headers: {} }, res, url, async () => body || {});
  return out;
};

try {
  put('calmtv/DISABLE', '');
  put('choice', NATIVE + '\n');
  put('classic/appinfo.json', '{}');
  const paths = part('paths'),
    exec = part('exec');
  paths.INITD = at('init.d');
  paths.LASTAPP = at('last');
  put('init.d/15-calmtv-debloat', '');
  // Nothing is run: only written down
  const commands = [];
  exec.sh = async line => (commands.push(line), { ok: true, out: '' });
  exec.detached = line => void commands.push(line);
  const legacyOff = () => fs.existsSync(at('calmtv/DISABLE')) && !commands.some(c => /10-calmtv-home|reboot|undo-home/.test(c));

  // ---- the System panel's readings ----
  put('proc/meminfo', 'MemTotal: 2030392 kB\nMemFree: 38500 kB\nMemAvailable: 448060 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n');
  put('proc/loadavg', '1.21 0.98 0.80 2/411 9999\n');
  put('proc/uptime', '7319.48 100.00\n');
  put('proc/stat', 'cpu  1000 0 0 9000 0 0 0 0 0 0\ncpu0 1000 0 0 9000 0 0 0 0 0 0\n');
  put('proc/77/stat', `77 (calm-home) S 1 1 1 0 -1 0 0 0 0 0 50 50 0 0 20 0 11 0 2613 0 0\n`);
  put('proc/77/statm', '41826 8105 2775 5072 0 24646 0\n');
  put('proc/77/cmdline', `/media/developer/apps/usr/palm/applications/${NATIVE}/calm-home\0`);
  put('proc/lg/pm/temperature', '47\n');
  for (const [file, n] of Object.entries({
    autoOffRsLastTime: 4767,
    autoJbLastTime: 4000,
    autoJbInterval: 2000,
    completedOffRsCount: 812,
    completedJbCount: 2,
    failAlertCount: 1,
  }))
    put('pnwash/' + file, n + '\n');
  const asked = [];
  let answers = true;
  const luna = async (uri, p) => {
    const name = uri.split('/').pop();
    asked.push([name, p]);
    if (!answers) return { returnValue: false, errorText: 'not ready' };
    if (name === 'getPanelUsageTime') return { returnValue: true, panelUsageTime: 28614 };
    if (name === 'getPreloadPolicy') return { returnValue: true, applications: structuredClone(policy) };
    if (name === 'setPreloadPolicy')
      Object.assign(
        policy.find(a => a.id === p.application.id),
        p.application
      );
    return { returnValue: true };
  };
  const policy = ['youtube.leanback.v4', NATIVE].map(id => ({
    id,
    isEnabled: true,
    isAllowed: true,
    preloadMode: 'partial',
    preloadType: 'periodic',
    requiredMemory: 100,
    extPolicy: null,
  }));
  const config = part('config').memory({ dock: ['example.news'] });
  const parts = {};
  const ctx = {
    config,
    luna,
    version: 'test',
    feature: n => parts[n] || null,
    run: async () => ({ ok: true, out: '' }),
    baseFile: at('base.json'),
    oldBaseFile: at('none.json'),
    retryDelay: 1,
    inputhook: { status: () => ({}), ensure() {}, learnState: () => ({}), startLearn() {} },
  };
  parts.oled = part('oled').create(ctx);
  parts.system = part('system').create(ctx);
  parts.preload = part('preload').create(ctx);
  parts.manager = part('manager').create(ctx);
  let r = (await call(parts.system, '/api/system')).json;
  ok(
    r.mem.used === 1582332 && r.swap.total === 0 && r.temp === 47 && r.uptime === 7319,
    'memory, no swap, temperature and time since the start'
  );
  ok(r.panel.hours === 4769 && r.panel.refreshIn === 1231 && r.panel.failures === 1, "the OLED panel's own counters");
  ok(r.top[0].name.includes('Home') && r.top[0].kb === 32420, 'the native Home is among the programs, with its memory');
  await call(parts.system, '/api/system');
  ok(
    asked.every(a => a[0] === 'getPanelUsageTime') && asked.length === 1,
    'reading changes nothing on the TV and asks the panel once a minute'
  );
  const blind = part('oled').create({
    luna: async () => {
      throw Error('gone');
    },
  });
  ok((await blind.read()).hours === undefined, 'a panel service that fails leaves the hours out');

  // ---- preloaded apps ----
  asked.length = 0;
  r = await call(parts.preload, '/api/preload', { id: 'youtube.leanback.v4', enabled: false });
  ok(
    policy[0].isEnabled === false && config.get().options.preloadPolicy['youtube.leanback.v4'].enabled === false,
    'an app is no longer loaded in advance, and that is kept'
  );
  policy[0].isEnabled = true; // as LG does after standby
  await parts.preload.apply();
  ok(policy[0].isEnabled === false, 'the choice is set again after LG changed it');
  ok(
    (await call(parts.preload, '/api/preload', { id: NATIVE, enabled: false })).code === 400 && policy[1].isEnabled,
    'the native Home cannot be switched off there'
  );
  answers = false;
  r = await parts.preload.applyRetry();
  ok(r.error && !asked.some(a => /close/i.test(a[0])), 'without an answer of LG nothing is closed');
  answers = true;
  await call(parts.preload, '/api/preload', { id: 'youtube.leanback.v4', reset: true });
  ok(policy[0].isEnabled === true && !Object.keys(config.get().options.preloadPolicy).length, "reset brings LG's own policy back");
  ok(config.get().dock[0] === 'example.news', 'the settings of Home are untouched');

  // ---- the manager ----
  const manager = (act, body) => call(parts.manager, act[0] === '/' ? act : '/api/manager/' + act, body);
  r = (await manager('status')).json.home;
  ok(!r.enabled && !r.ours && r.chooser === NATIVE, 'the manager sees the native Home as chosen and the old takeover as off');
  for (const [act, body] of [
    ['home', { enabled: true }],
    ['home', {}],
    ['back-home', {}],
    ['/api/lg-home', {}],
  ])
    ok((await manager(act, body)).code === 409 && legacyOff(), `"${act}" is refused and starts nothing`);
  for (const options of [{ inputKey: false }, { liveTv: false }, { debloat: false }, { debloat: true }, { inputKey: true, liveTv: true }])
    await manager('options', options);
  ok(
    Object.values(config.options()).filter(v => v === true).length === 3 && legacyOff(),
    'options go off and on again without the old takeover'
  );

  // ---- a start of the TV ----
  const bin = at('bin');
  const calls = at('calls');
  for (const tool of ['luna-send', 'mount', 'umount', 'systemctl', 'pkill', 'nohup', 'reboot', 'node', 'sleep'])
    put('bin/' + tool, `#!/bin/sh\necho "${tool} $*" >> '${calls}'\n`, 0o755);
  put('bin/pgrep', '#!/bin/sh\nexit 0\n', 0o755);
  put('mounts', '');
  const boot = script =>
    cp.spawnSync('sh', [new URL('../../scripts/' + script, import.meta.url).pathname, ...(script[0] === '1' ? [] : ['open'])], {
      env: {
        ...process.env,
        CALMTV_BIN: bin,
        CALMTV_HOME: at('home'),
        CALMTV_BOOT_LOG: at('boot.log'),
        CALMTV_MOUNTS: at('mounts'),
        CALMTV_INITD: at('init.d'),
        CALMTV_RDX: at('rdx'),
        CALMTV_STAMP: at('stamp'),
      },
      timeout: 10000,
    }).status;
  ok(
    boot('10-calmtv-home') === 0 && !fs.existsSync(calls) && !fs.readFileSync(at('mounts'), 'utf8'),
    "the boot script leaves LG's Home alone: no mount, no language change, no restart"
  );
} catch (e) {
  ok(false, 'stopped: ' + e.stack);
}
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
