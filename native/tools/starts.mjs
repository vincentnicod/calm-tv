// Times and memory of the desktop build, apart from any TV: starts of Home on a new and on a used TV, with a service that is well, slow,
// not there or silent, coming back from another app, a long run of pictures and a TV with 1500 apps. Every single run is in target/, or in
// the folder CALMTV_OUT, in the file named at the end; the one from before keeps its date. Run in native/ after `cargo build --release`, with
// nothing else being built:
//   node tools/starts.mjs [starts|returns|pictures ...]
//   node tools/starts.mjs --small [starts ...]    the debug build, one start of each case and 40 returns: tries the tool, measures nothing
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { judge, middle, pick, print, sides, summary, table } from './numbers.mjs';
import { current, program } from './program.mjs';

process.chdir(path.join(import.meta.dirname, '..'));
const small = process.argv.includes('--small');
const app = `target/${small ? 'debug' : 'release'}/calm-home`;
const wanted = process.argv.slice(2).filter(a => a !== '--small');
for (const w of wanted) if (!['starts', 'returns', 'pictures'].includes(w)) throw new Error('unknown part ' + w);
const does = part => !wanted.length || wanted.includes(part);
const result = {
  machine: `${os.type()} ${os.arch()}, not a TV`,
  when: new Date().toISOString(),
  build: small ? 'debug' : 'release',
  small,
};
let failed = 0;
const ok = (good, name) => (console.log((good ? 'ok   ' : 'FAIL ') + name), good || failed++);
const sleep = ms => new Promise(done => setTimeout(done, ms));

// ---- what would spoil the times ----
/** Is something being built on this computer now? */
const building = () =>
  execFileSync('ps', ['-axo', 'comm='], { encoding: 'utf8' })
    .split('\n')
    .some(c => /(^|\/)(cargo|rustc|clang|cc1|ld)$/.test(c.trim()));
console.log(program(app, 'starts.mjs'));
if (!current(app)) throw new Error(`${app} was not made from the present source: cargo build ${small ? '' : '--release '}first`);
if (!small && building()) throw new Error('something is being built here. Its times would be those of a busy computer: wait for its end');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'calm-starts-'));

// ---- the service, in four states ----
// The real one runs in a process of its own. Home only ever sees one of these ports.
async function service(name, files = {}) {
  const folder = path.join(tmp, name);
  fs.mkdirSync(folder);
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, file), text);
  const child = spawn(process.execPath, ['tests/server.mjs', folder, '0'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const port = await new Promise(done => child.stdout.once('data', d => done(+d)));
  const read = file => (fs.existsSync(path.join(folder, file)) ? fs.readFileSync(path.join(folder, file), 'utf8') : '');
  const stop = () => new Promise(done => (child.once('exit', done), child.kill()));
  return { port, stop, asked: () => read('requests').split('\n').length - 1, started: () => read('started') };
}
const listen = async take => {
  const server = net.createServer(take).listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  return server;
};
const answers = port =>
  new Promise(done => {
    const s = net.connect(port, '127.0.0.1', () => (s.destroy(), done(true)));
    s.once('error', () => done(false));
  });
const DELAY = 400;
/** Hands everything on, but nothing earlier than DELAY after the connection. */
async function slow(port) {
  const seen = { taken: 0, early: 0 };
  const server = await listen(a => {
    seen.taken++;
    const came = performance.now();
    a.on('error', () => {});
    setTimeout(() => {
      const b = net.connect(port, '127.0.0.1');
      b.on('error', () => a.destroy());
      b.on('data', () => performance.now() - came < DELAY - 2 && seen.early++);
      a.on('close', () => b.destroy());
      a.pipe(b).pipe(a);
    }, DELAY);
  });
  return { port: server.address().port, seen, server };
}
/** Takes every connection, reads what is asked and says nothing. */
async function mute() {
  const seen = { taken: 0, heard: 0 };
  const server = await listen(a => {
    seen.taken++;
    a.on('error', () => {});
    a.on('data', d => (seen.heard += d.length));
  });
  return { port: server.address().port, seen, server };
}
async function closed() {
  const server = await listen(() => {});
  const { port } = server.address();
  await new Promise(done => server.close(done));
  return port;
}

// ---- one start of Home ----
async function home(port, own, { wait, cycles = 0, during, tries } = {}) {
  const args = ['--full', '--service', `127.0.0.1:${port}`, '--data', own, '--probe', String(wait), '--cycles', String(cycles)];
  if (tries) args.push('--try');
  const child = spawn(app, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  let text = '';
  child.stdout.on('data', d => (text += d));
  const memory = [];
  const look = setInterval(
    () => {
      try {
        const kb = +execFileSync('ps', ['-o', 'rss=', '-p', String(child.pid)], { encoding: 'utf8' });
        if (kb) memory.push(Math.round(kb / 1024));
      } catch {} // it has just ended
    },
    cycles ? 250 : 1e9
  );
  const late = setTimeout(() => child.kill('SIGKILL'), 20000 + cycles * 20);
  const began = performance.now();
  during?.();
  const code = await new Promise(done => child.once('close', done));
  const ended = performance.now();
  clearInterval(look);
  clearTimeout(late);
  let said = {};
  try {
    said = JSON.parse(text);
  } catch {}
  return { ...said, memory, began, ended, result: code !== 0 || !text ? 'stopped' : said.done ? 'ok' : 'no answer: ' + said.missing };
}

// ---- starts ----
const TIMES = small ? 1 : 12;
async function starts() {
  const real = await service('starts');
  const used = path.join(tmp, 'used');
  // What a TV keeps after a first evening with the service.
  execFileSync(app, ['--shot', tmp + '/x.png', '--service', `127.0.0.1:${real.port}`, '--data', used]);
  const delayed = await slow(real.port);
  const silent = await mute();
  const none = await closed();
  // How each state is, and the proof that it was so during this very run.
  const STATES = {
    healthy: { port: real.port, wait: 5000, before: () => real.asked(), proof: n => real.asked() > n },
    delayed: {
      port: delayed.port,
      wait: 5000,
      before: () => ({ ...delayed.seen }),
      proof: n => delayed.seen.taken > n.taken && !delayed.seen.early,
    },
    refused: { port: none, wait: 600, before: () => answers(none), proof: async n => !n && !(await answers(none)) },
    silent: {
      port: silent.port,
      wait: 600,
      before: () => ({ ...silent.seen }),
      proof: n => silent.seen.taken > n.taken && silent.seen.heard > n.heard,
    },
  };
  const runs = [];
  const tries = [];
  const own = path.join(tmp, 'own');
  const busy = [];
  async function start(dir, state, run) {
    const s = STATES[state];
    fs.rmSync(own, { recursive: true, force: true });
    if (dir === 'seeded') fs.cpSync(used, own, { recursive: true });
    else fs.mkdirSync(own);
    // A number of its own, as `trial.sh measure` gives one.
    const id = `${Date.now()}-${run || 0}`;
    fs.writeFileSync(path.join(own, 'measure'), id);
    const n = await s.before();
    const r = await home(s.port, own, { wait: s.wait, tries: !run });
    const files = ['times.txt', 'times-old.txt'].map(f => path.join(own, f)).filter(f => fs.existsSync(f));
    const picked = pick(
      files.map(f => ({ name: path.basename(f), text: fs.readFileSync(f, 'utf8') })),
      id
    );
    for (const only of ['memory', 'began', 'ended']) delete r[only]; // of the returns
    const proven = await s.proof(n);
    return { r: { case: `${dir} ${state}`, run, session: id, ...r, own: picked.session?.key[0] ?? null }, picked, proven };
  }
  // In turns, so that a slow moment of this computer does not hit one case alone.
  for (let run = 1; run <= TIMES; run++) {
    if (building()) busy.push(run);
    for (const dir of ['fresh', 'seeded'])
      for (const state of Object.keys(STATES)) {
        const { r, picked, proven } = await start(dir, state, run);
        // The file a TV would write has to tell the same story, with the same key.
        if (r.result === 'ok') r.result = proven ? judge(r, picked) : 'the service was not ' + state;
        runs.push(r);
      }
  }
  if (building()) busy.push('end');
  ok(real.started() === '', 'no app was started');
  // Once more each, apart from the times: OK on the way out and on the first app of the dock.
  for (const dir of ['fresh', 'seeded'])
    for (const state of Object.keys(STATES)) {
      const before = real.started().length;
      const { r, proven } = await start(dir, state, 0);
      tries.push({ ...r, proven, started: real.started().slice(before).split('\n').filter(Boolean) });
    }
  delayed.server.close();
  silent.server.close();
  const sum = table(runs);
  result.starts = { runs, tries, busy, summary: sum };
  console.log(print(sum));
  ok(
    sum.total.good === 8 * TIMES && sum.total.of === 8 * TIMES,
    `${sum.total.good} of ${8 * TIMES} starts answered their key and say so twice`
  );
  for (const r of runs) if (r.result !== 'ok') console.log(`  ${r.case} ${r.run}: ${r.result}`);
  if (!small) ok(!busy.length, 'nothing was built meanwhile' + (busy.length ? `: rounds ${busy.join(', ')} were on a busy computer` : ''));
  const every = (test, name) => ok(runs.every(test), name);
  const is = (r, ...words) => words.some(w => r.case.includes(w));
  every(
    r => !is(r, 'seeded') || (r.cards > 0 && r.on === 'dock'),
    'a used TV has its dock on the first picture, whatever the service does'
  );
  every(
    r => !is(r, 'fresh') || is(r, 'refused', 'silent') || (r.dock > 0 && r.on === 'dock'),
    'a new TV gets its dock once the service answers'
  );
  every(
    r => !(is(r, 'fresh') && is(r, 'refused', 'silent')) || (r.dock === null && r.cards === 0 && r.on === 'toolbar'),
    'a new TV without one has no dock, and its toolbar works'
  );
  const to = (r, from, place) => r.from?.join() === from && r.to?.join() === place;
  every(r => (r.on === 'dock' ? to(r, '1,0', '1,1') : to(r, '0,0', '0,1')), 'the press went from the first place to the second');
  every(r => r.usable > 0 === is(r, 'healthy', 'delayed'), 'an app opens from the dock only with an answer of the service');
  const all = (test, name) =>
    ok(
      tries.every(test),
      name +
        tries
          .filter(r => !test(r))
          .map(r => '\n  ' + JSON.stringify(r))
          .join('')
    );
  all(r => r.result === 'ok' && r.proven && r.recovery === true, 'the three ways out are there in every state');
  const CHOOSER = 'org.webosbrew.homechooser';
  all(
    r => !is(r, 'healthy', 'delayed') || (r.opened && r.started.join() === [CHOOSER, r.opened].join()),
    'with the service OK opens Home Chooser and the first app of the dock'
  );
  all(
    r => is(r, 'healthy', 'delayed') || (r.opened === (is(r, 'seeded') ? false : null) && !r.started.length),
    'without it a kept dock only shows its apps, and nothing is started'
  );
  every(r => r.case !== 'fresh delayed' || r.dock >= DELAY, 'a slow service is waited for');
  const first = state => sum.cases['seeded ' + state].first.middle;
  if (!small)
    ok(
      ['delayed', 'refused', 'silent'].every(s => first(s) < first('healthy') * 1.5 + 30),
      'the state of the service does not delay the first picture'
    );
  await real.stop();
}

const RETURNS = small ? 40 : 4000;
// ---- away and back, with 300 apps, and with a service that goes in the middle ----
async function returns() {
  result.returns = {};
  for (const [name, goes] of [
    ['with the service', false],
    ['the service goes', true],
  ]) {
    const real = await service(goes ? 'goes' : 'stays', { many: '300' });
    const own = path.join(tmp, 'own-' + goes);
    execFileSync(app, ['--shot', tmp + '/x.png', '--service', `127.0.0.1:${real.port}`, '--data', own]);
    // when the service was told to end, and when its process had ended and nobody answered at its port any more
    const stop = { asked: null, gone: null, how: 'never asked' };
    let ending = null;
    const end = async () => {
      stop.asked = Date.now();
      stop.how = 'did not end';
      if (!(await Promise.race([real.stop().then(() => true), sleep(5000)]))) return;
      if (await answers(real.port)) return;
      stop.gone = Date.now();
      stop.how = 'ended';
    };
    const during = () => goes && setTimeout(() => (ending = end()), small ? 300 : 2000);
    const r = await home(real.port, own, { wait: 5000, cycles: RETURNS, during });
    const back = (r.returns || []).map(v => ({ result: 'ok', v })),
      keys = (r.keys || []).map(v => ({ result: 'ok', v }));
    const [a, b] = [summary(back, 'v'), summary(keys, 'v')];
    await ending;
    result.returns[name] = { ...r, back: a, key: b, ...(goes ? { stop } : {}) };
    console.log(
      `${name}: ${back.length} returns, to a picture in ${a.middle?.toFixed(1)} ms, worst ${a.worst?.toFixed(1)}; ` +
        `a key in ${b.middle?.toFixed(1)} ms, worst ${b.worst?.toFixed(1)}; memory ${r.memory.join(', ')} MB, most ${Math.max(...r.memory)}`
    );
    ok(
      r.result === 'ok' && back.length === RETURNS && keys.length === RETURNS,
      `${name}: ${RETURNS} times away and back, one picture and one movement each`
    );
    ok(real.started() === '', `${name}: no app was started`);
    // Each round has its own times, so they are counted on the two sides of what was seen of the service.
    if (goes) {
      const seen = sides(r, stop, { rounds: RETURNS, before: small ? 1 : RETURNS / 20, after: small ? 1 : RETURNS / 4 });
      result.returns[name].sides = seen;
      if (!small || seen.why.some(w => !/^only/.test(w)))
        ok(
          !seen.why.length,
          `the service went while Home was used, and Home went on: ${seen.before} returns before it was told to end, ${seen.between} until it had, ` +
            `${seen.after} after it${seen.why.length ? ': ' + seen.why.join('; ') : ''}`
        );
    }
    // The start fills the caches. From then on nothing may grow with every return.
    const half = r.memory.slice(r.memory.length >> 1);
    if (!small) ok(half.length > 3 && half.at(-1) - half[0] < 20, `${name}: memory does not grow with every return`);
    if (!goes) await real.stop();
  }
  const [stays, goes] = Object.values(result.returns);
  if (!small) ok(goes.key.middle < stays.key.middle * 1.5 + 10, 'without the service a key is answered as fast');
}

// ---- many pictures in one process ----
async function pictures() {
  const themes = JSON.parse(fs.readFileSync('../themes/index.json')).themes.map(t => t.id);
  const views = [
    [],
    ['--play', 'Right,Down,wait'],
    ['--play', 'Up,ok'],
    ['--dashboard'],
    ['--sample-weather', '61'],
    ['--fixture', 'long', '--play', 'Down'],
  ];
  const round = themes.flatMap(t => views.map(v => ['--themes', '../themes', '--theme', t, ...v, '--shot', tmp + '/x.png']));
  const many = Array.from({ length: 12 }, (_, i) => [
    '--fixture',
    'many',
    '--play',
    'Down,'.repeat(20 + i * 12) + 'wait',
    '--shot',
    tmp + '/x.png',
  ]);
  const ROUNDS = small ? 2 : 12;
  fs.writeFileSync(tmp + '/tour', [...Array(ROUNDS).fill(round).flat(), ...many].map(a => JSON.stringify(a)).join('\n'));
  // A Mac keeps the 8 MB of each saved picture for later after Home gave them back, up to some hundred MB. Not here: only what is in use.
  const env = { ...process.env, MallocLargeCache: '0' };
  const tour = spawn(app, ['--tour', tmp + '/tour'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const memory = [];
  const times = [];
  let rest = '';
  tour.stdout.on('data', d => {
    const lines = (rest + d).split('\n');
    rest = lines.pop();
    for (const l of lines) {
      times.push(JSON.parse(l).ms);
      if (times.length % round.length === 0 && times.length <= round.length * ROUNDS)
        memory.push(Math.round(execFileSync('ps', ['-o', 'rss=', '-p', String(tour.pid)], { encoding: 'utf8' }) / 1024));
    }
  });
  const code = await new Promise(done => tour.once('close', done));
  ok(code === 0 && times.length === round.length * ROUNDS + many.length, `${times.length} pictures in one process`);
  result.memory = memory;
  result.many = middle(times.slice(-many.length));
  console.log(
    'memory after each round of ' + round.length + ': ' + memory.join(', ') + ' MB; a picture with 1500 apps ' + result.many + ' ms'
  );
  // The first rounds fill the caches of the system and the driver. After that nothing may grow with every picture.
  if (!small) ok(memory.at(-1) - memory[ROUNDS / 2] < 20, 'memory does not grow with the number of pictures');
}

const file = ['starts', ...(small ? ['small'] : []), ...wanted].join('-');
const name = path.join(process.env.CALMTV_OUT || 'target', file); // accept.mjs gives each of its runs a folder
try {
  if (does('starts')) await starts();
  if (does('returns')) await returns();
  if (does('pictures')) await pictures();
} catch (e) {
  ok(false, 'it did not come to its end: ' + e.stack);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
  // Also what was measured before something failed. Earlier samples stay.
  result.failed = failed;
  if (fs.existsSync(name + '.json')) {
    const before = fs
      .statSync(name + '.json')
      .mtime.toISOString()
      .replace(/[:.]/g, '');
    fs.renameSync(name + '.json', `${name}-${before}.json`);
  }
  fs.writeFileSync(name + '.new', JSON.stringify(result, null, 1));
  fs.renameSync(name + '.new', name + '.json'); // whole or not there
  console.log(`every single run: ${path.relative('..', name)}.json`);
}
process.exit(failed ? 1 : 0);
