// Every Home with every service: the native Home of candidate 99b7fc55 and of today, with the service of today, of that candidate and of
// Classic 1.10.0 (27ac0b7), and with Live TV of the right version, none and another one. Real Homes, real services, made-up TVs in folders
// of this computer. Nothing contacts a TV. The old Home is built once, in target/pairs.
//   node tests/pairs.mjs            compare with what is expected below
//   node tests/pairs.mjs --table    also print it as the table of BUILD.md
import cp from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)),
  native = path.join(here, '..'),
  root = path.join(native, '..'),
  target = path.join(native, 'target/pairs');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'calm-pairs-')));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const OLD = '99b7fc55',
  CLASSIC = '27ac0b7';
let bad = 0;
const ok = (fine, name, more = '') => {
  console.log((fine ? 'ok   ' : 'FAIL ') + name + (fine ? '' : '\n' + more));
  if (!fine) bad++;
};

// ---- the versions
/** The files of a commit, once. */
function sources(commit) {
  const dir = path.join(target, commit);
  if (!fs.existsSync(dir)) {
    const part = `${dir}.${process.pid}`;
    fs.mkdirSync(part, { recursive: true });
    cp.execFileSync('sh', ['-c', `git -C "${root}" archive ${commit} | tar x -C "${part}"`]);
    fs.renameSync(part, dir);
  }
  return dir;
}
/** The test program of a Home, built with that Home's sources. */
function program(folder, build) {
  const r = cp.spawnSync('cargo', ['test', '--offline', '--locked', '--test', 'pair', '--no-run', '--message-format', 'json'], {
    cwd: folder,
    env: { ...process.env, CARGO_TARGET_DIR: build },
    encoding: 'utf8',
    maxBuffer: 1 << 28,
  });
  if (r.status !== 0) throw new Error('the Home of ' + folder + ' does not build\n' + r.stderr.slice(-3000));
  const all = r.stdout.split('\n').filter(l => l.includes('"executable":"'));
  return all.map(l => JSON.parse(l)).find(l => l.target.name === 'pair').executable;
}
const old = sources(OLD);
fs.copyFileSync(path.join(here, 'pair.rs'), path.join(old, 'native/tests/pair.rs'));
const version = (dir, file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')).version;
const HOMES = {
  // parts.json as its package.py writes it
  old: { run: program(path.join(old, 'native'), path.join(target, 'build')), parts: { service: '1.10.0', live: '0.1.0' }, dir: old },
  today: {
    run: program(native, path.join(native, 'target')),
    parts: { schema: 1, build: 'aaaaaaaaaaaa', service: '1.10.0', live: '0.1.0', protocols: { from: 2, to: 2 } },
    dir: root,
  },
};
const SERVICES = { today: path.join(root, 'helper'), old: path.join(old, 'helper'), classic: path.join(sources(CLASSIC), 'helper') };
const LIVES = { right: '0.1.0', none: '', other: '0.0.9' };

// ---- what is expected
// Pressed once each: a scene, then the sleep timer, both made to run at once. The service of today lets a scene run only after a yes to the
// steps that were on the screen, which the old Home does not send. The Home of today asks nothing of a service that does not say it can.
const DOES = {
  'old today': ['', 'sleep 30'],
  'old old': ['scene.evening', 'scene.evening sleep 30'],
  'today today': ['', 'sleep 30'],
};
// for tests/pair.rs: how long to wait for what
const hoped = (home, service, live) => ({
  both: home === service,
  live: live !== 'none',
  list: !!DOES[`${home} ${service}`],
  does: DOES[`${home} ${service}`] || ['', ''],
});

// ---- one pair
async function pair(home, service, live) {
  const folder = path.join(tmp, [home, service, live].join('-')),
    at = (...p) => path.join(folder, ...p);
  fs.mkdirSync(at('calmtv/native'), { recursive: true });
  fs.writeFileSync(at('native.json'), JSON.stringify({ version: version(HOMES[home].dir, 'native/appinfo.json') }));
  fs.writeFileSync(at('parts.json'), JSON.stringify(HOMES[home].parts));
  if (LIVES[live]) fs.writeFileSync(at('live.json'), JSON.stringify({ version: LIVES[live] }));
  fs.writeFileSync(at('strict'), '');
  fs.writeFileSync(at('calmtv/DISABLE'), '');
  fs.writeFileSync(at('choice'), 'com.calmtv.calm.native\n');
  fs.writeFileSync(
    at('calmtv/config.json'),
    JSON.stringify({ dock: ['example.film', 'example.news'], theme: { id: 'calm' }, clock: '24' })
  );
  const action = (id, steps) => ({ id, name: id, ask: false, steps });
  const list = [
    action('aaaaaaaaaaaa', [{ do: 'ha', id: 'scene.evening', name: 'Lamps' }]),
    action('bbbbbbbbbbbb', [{ do: 'sleep', value: '30' }]),
  ];
  fs.writeFileSync(at('calmtv/native/actions.json'), JSON.stringify(list));
  const before = fs.readFileSync(at('choice'), 'utf8'),
    env = { ...process.env, CALM_HELPER: SERVICES[service] };
  const server = cp.spawn(process.execPath, [path.join(here, 'server.mjs'), folder, '0', ...(service === 'classic' ? ['old'] : [])], {
    env,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const port = await new Promise(r => server.stdout.once('data', d => r(String(d).trim())));
  const expect = JSON.stringify(hoped(home, service, live));
  const run = cp.spawn(HOMES[home].run, ['--ignored', '--exact', 'pair'], {
    env: { ...process.env, CALM_PAIR: folder, CALM_PORT: port, CALM_EXPECT: expect },
  });
  let text = '';
  run.stdout.on('data', d => (text += d));
  run.stderr.on('data', d => (text += d));
  await new Promise(r => run.once('close', r));
  server.kill();
  if (!fs.existsSync(at('result.json'))) return { failed: text };
  const result = JSON.parse(fs.readFileSync(at('result.json'), 'utf8'));
  // what the manager is told by that service
  const say = `const m = require('${SERVICES[service]}/matched.js').matched; const r = m(${
    service === 'today' ? `{ version: '1.10.0', build: 'aaaaaaaaaaaa' }` : `'1.10.0'`
  }); console.log(JSON.stringify(r));`;
  const told = fs.existsSync(path.join(SERVICES[service], 'matched.js'))
    ? JSON.parse(
        cp.execFileSync(process.execPath, ['-e', say], {
          env: { ...process.env, CALMTV_DIR: at('calmtv'), CALMTV_NATIVE_INFO: at('native.json'), CALMTV_LIVE_INFO: at('live.json') },
          encoding: 'utf8',
        })
      )
    : null;
  const needs = told && told.needs.map(n => n.part).join('+');
  return {
    ...result,
    manager: !told
      ? 'nothing'
      : told.state
        ? told.state + (told.why ? ', ' + told.why : '') + (needs ? ': ' + needs : '')
        : needs || 'match',
    untouched: fs.readFileSync(at('choice'), 'utf8') === before && !/install|remove/.test(fs.readFileSync(at('requests'), 'utf8')),
  };
}

// ---- all of them
const rows = [];
for (const home of Object.keys(HOMES))
  for (const service of Object.keys(SERVICES)) for (const live of Object.keys(LIVES)) rows.push([home, service, live]);
const results = [];
for (let i = 0; i < rows.length; i += 6) results.push(...(await Promise.all(rows.slice(i, i + 6).map(r => pair(...r)))));
const table = [];
rows.forEach(([home, service, live], i) => {
  const r = results[i],
    name = `Home ${home}, service ${service}, Live TV ${live}`;
  if (r.failed !== undefined) return ok(false, name, r.failed);
  const shared = home === service;
  ok(r.apps && r.opened, `${name}: apps are listed and open`, JSON.stringify(r));
  ok(r.live === (live !== 'none'), `${name}: Live TV ${live === 'none' ? 'does not open' : 'opens'}`, JSON.stringify(r));
  ok(r.kept_here && r.kept_there === shared, `${name}: settings are kept ${shared ? 'on both sides' : 'by Home alone'}`, JSON.stringify(r));
  ok(
    r.asked.wait > 0 === shared && r.asked.profile > 0 === shared,
    `${name}: Home ${shared ? 'talks to' : 'leaves alone'} the native part`,
    JSON.stringify(r)
  );
  const { does } = hoped(home, service, live);
  ok(r.actions.join('|') === does.join('|'), `${name}: actions carried out: ${does[1] || 'none'}`, JSON.stringify(r));
  ok(r.untouched, `${name}: no other Home is chosen, nothing is installed or removed`);
  console.log(`     manager: ${r.manager}; actions: ${JSON.stringify(r.actions)}; asked: ${JSON.stringify(r.asked)}`);
  table.push(
    `| ${home} | ${service} | ${live} | ${r.manager} | open${r.live ? ', Live TV too' : ''} | ${r.kept_there ? 'both' : 'Home'} | ${r.actions.at(-1) || 'none'} |`
  );
});
if (process.argv.includes('--table'))
  console.log(
    [
      '| Home | Service | Live TV | Manager says | Apps | Settings kept by | Actions carried out |',
      '|---|---|---|---|---|---|---|',
      ...table,
    ].join('\n')
  );
console.log(bad ? `pairs FAILED: ${bad}` : `pairs passed, ${rows.length} pairs`);
process.exit(bad ? 1 : 0);
