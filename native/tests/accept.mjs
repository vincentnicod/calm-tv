// accept.mjs with a made-up build (repo.mjs): it is complete only with a good result of every suite for exactly this commit, and with its
// candidate. What is missing, skipped, old, changed or failed is named.   node tests/accept.mjs
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, utimesSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { Repo, end, env, ok, tree } from './repo.mjs';

// ---- a repository with five suites. suite.sh does as $FAULT says; chooser needs a folder, as the one of the third review did
const repo = new Repo();
repo.put('native/tests/some.rs', 'fn it_holds() {}\n');
repo.put(
  'native/suite.sh',
  `[ -z "$MEET" ] || { echo > "$MEET/$$"; until [ "$(ls "$MEET" | wc -l)" -ge 2 ]; do sleep 0.05; done; }
program() { # what a tool says of the Home it tried
  echo "program of starts.mjs: target/$1/calm-home, $1, SHA-256 $(shasum -a 256 < native/target/$1/calm-home | cut -d' ' -f1), \${3:-made from} the sources of \${2:-$(git rev-parse --short=12 HEAD)}"
}
case "$FAULT-$1" in
  debug-starts) program debug ;;
  mixed-starts) program release; program debug ;;
  mute-starts) ;;
  older-starts) program release 0123456789ab ;;
  unmade-starts) program release "" "NOT made from" ;;
  swapped-starts) program release; echo another > native/target/release/calm-home ;;
  gone-starts) program release; rm native/target/release/calm-home ;;
  *-starts) program release ;;
esac
case "$FAULT-$1" in
  absent-code) no-such-program; exit $? ;;
  private-code) echo "NOT RUN: $HOME/x of $(whoami) at 10.1.2.3 and 127.0.0.1, me@example.org, sk-or-v1-0123456789abcdef0123, $PWD/native"; exit 3 ;;
  fail-code) echo "FAIL a check"; echo "NOT RUN: the rest"; exit 1 ;;
  gap-code) echo "NOT RUN: the rehearsals of the trial"; echo "all is well"; exit 0 ;;
  tools-code) echo "skipped: run npm install once for the type checks and lint"; echo "all is well"; exit 0 ;;
  browser-code) echo "Chrome was not found: set CHROME to its path"; exit 2 ;;
  silent-code) exit 0 ;;
  dies-code) kill -9 $$ ;;
  hangs-code) echo group $(ps -o pgid= -p $$); sleep 30; echo late ;;
  deaf-code) trap '' TERM INT; echo group $(ps -o pgid= -p $$); sleep 2; echo late ;;
  moves-code) echo x >> native/src.txt; echo "all is well"; exit 0 ;;
  old-legacy) echo "INCOMPLETE: what ran has passed. Node 8.12.0 did not run."; exit 3 ;;
  none-starts) echo "all is well"; exit 0 ;;
  place-starts) echo "{\\"pid\\": $$}" > native/target/starts.json; echo "all is well"; exit 0 ;;
  cut-starts) printf '{"pid": 1' > "$CALMTV_OUT/starts.json"; echo "all is well"; exit 0 ;;
  new-starts) echo '{"pid": 1}' > "$CALMTV_OUT/starts.new"; echo "all is well"; exit 0 ;;
  less-starts) echo '{"pid": null}' > "$CALMTV_OUT/starts.json"; echo "all is well"; exit 0 ;;
  killed-starts) echo '{"pid": 1}' > "$CALMTV_OUT/starts.json"; kill -9 $$ ;;
esac
[ "$1" != starts ] || echo "{\\"pid\\": $$}" > "$CALMTV_OUT/starts.json"
[ "$1" != chooser ] || ls dist || exit 1
echo "all is well"
`
);
const suites = ['code', 'chooser', 'legacy', 'starts'].map(id => ({
  id,
  covers: id,
  run: 'sh native/suite.sh ' + id,
  says: ['all is well'],
}));
suites[3].keep = { 'starts.json': ['pid'] };
suites[3].program = ['target/release/calm-home', 'starts.mjs'];
for (const kind of ['debug', 'release']) repo.put(`native/target/${kind}/calm-home`, kind);
suites.unshift({ id: 'manager', first: true, covers: 'x', run: 'cd native && python3 audit.py --manager', says: ['the manager'] });
suites.push({ id: 'candidate', covers: 'build', run: 'cd native && sh candidate.sh', says: ['verified candidate'] });
repo.put('native/acceptance.json', JSON.stringify({ days: 14, suites }));
repo.put('THIRD-PARTY.md', 'in a package\n');
const build = repo.commit('the sources');
const accept = (r, args = [], more = {}) => r.run(process.execPath, ['native/accept.mjs', ...args], more);
const run = (r, suite, fault = '', ...more) => accept(r, ['run', suite, ...more], { FAULT: fault });
const line = (r, words) => new RegExp(`^${words}`, 'm').test(r.text);
const E = 'native/target/acceptance/';
const runs = (r, suite, of = build) => (existsSync(r.path(E + of + '/' + suite)) ? readdirSync(r.path(E + of + '/' + suite)).sort() : []);

const at = suite => `${E}${build}/${suite}/`;
const last = (copy, suite) => at(suite) + runs(copy, suite).at(-1) + '/';

let r = accept(repo);
ok(
  r.code === 3 &&
    suites.every(s => line(r, `missing +${s.id}: no result`)) &&
    line(r, 'missing +packages: no candidate') &&
    line(r, 'NOT ACCEPTED: 0 failed, 7 incomplete'),
  'without results and without a candidate it is incomplete, and each one is named',
  r.code + r.text
);

// ---- one suite: what is worth nothing
for (const [fault, code, words, name] of [
  ['gap', 3, /INCOMPLETE code.*NOT RUN: the rehearsals of the trial/, 'a part that did not run, with a good end'],
  ['tools', 3, /INCOMPLETE code.*skipped: run npm install/, 'tools that are not installed, with a good end'],
  ['absent', 3, /INCOMPLETE code.*no-such-program: command not found/, 'a program that is not installed'],
  ['browser', 3, /INCOMPLETE code.*Chrome was not found/, 'no browser'],
  ['silent', 3, /INCOMPLETE code.*never said "all is well"/, 'a good end without the words of the result'],
  ['moves', 3, /INCOMPLETE code.*sources changed while it ran/, 'sources that change meanwhile'],
  ['fail', 1, /FAILED code.*ended with 1/, 'a failure, also with a part that did not run'],
  ['dies', 1, /INTERRUPTED code/, 'a suite that is killed'],
]) {
  const copy = new Repo(repo),
    one = run(copy, 'code', fault);
  copy.git('checkout', '-q', 'native/src.txt');
  const all = accept(copy);
  ok(
    one.code === code && words.test(one.text) && all.code === (fault === 'fail' ? 1 : 3) && !line(all, 'passed +code'),
    'no pass: ' + name,
    one.code + one.text + all.text
  );
}
{
  const copy = new Repo(repo);
  copy.put('native/src.txt', 'not committed\n');
  r = run(copy, 'code');
  ok(r.code === 1 && /Commit first/.test(r.text) && !runs(copy, 'code').length, 'uncommitted sources get no result', r.text);
  ok(line(accept(copy), 'stale +sources: .*native/src.txt'), 'and no acceptance');
  ok(accept(copy, ['run', 'nothing']).code === 1 && accept(copy, ['--help']).code === 1, 'neither do a suite nobody knows and other words');
}
{
  const copy = new Repo(repo);
  await new Promise(done => {
    const child = spawn(process.execPath, ['native/accept.mjs', 'run', 'code'], {
      cwd: copy.at,
      env: { ...env, FAULT: 'hangs' },
      detached: true,
      stdio: 'ignore',
    });
    child.on('close', done);
    const wait = setInterval(() => {
      const [name] = runs(copy, 'code'),
        log = name && copy.path(`${E}${build}/code/${name}/log.txt`);
      if (!log || !existsSync(log) || !readFileSync(log, 'utf8')) return;
      clearInterval(wait);
      process.kill(-child.pid, 'SIGKILL');
      process.kill(-/group (\d+)/.exec(readFileSync(log, 'utf8'))[1], 'SIGKILL'); // the suite, which nobody ends then
    }, 50);
  });
  r = accept(copy);
  ok(r.code === 3 && line(r, 'interrupted code: it did not come to its end'), 'a run that is cut off is on record', r.text);
  ok(
    run(copy, 'code').code === 1 && run(copy, 'code', '', '--because', 'the power was back').code === 0,
    'and the next one says why it is different'
  );
}

// ---- what a suite writes belongs to that one run
{
  const copy = new Repo(repo),
    old = copy.path('native/target/starts.json');
  copy.put('native/target/starts.json', '{"pid": 0}');
  for (const [when, at] of [
    ['of this very second', Date.now()],
    ['from tomorrow', Date.now() + 864e5],
  ]) {
    utimesSync(old, at / 1000, at / 1000);
    r = run(copy, 'starts', 'none');
    ok(
      r.code === 3 && /INCOMPLETE starts.*did not write starts\.json/.test(r.text),
      'a file ' + when + ' that was there before counts for nothing',
      r.text
    );
  }
  r = run(copy, 'starts', 'place');
  ok(r.code === 3 && /did not write starts\.json/.test(r.text), 'nor does one that is written to the old place', r.text);
  for (const [fault, words, name] of [
    ['cut', /INCOMPLETE starts.*starts\.json is not whole/, 'half a file'],
    ['new', /INCOMPLETE starts.*did not write starts\.json/, 'a file that never got its name'],
    ['less', /INCOMPLETE starts.*starts\.json has no pid/, 'a file without its numbers'],
  ]) {
    r = run(copy, 'starts', fault);
    ok(r.code === 3 && words.test(r.text), 'no pass: ' + name, r.text);
  }
  const first = runs(copy, 'starts'),
    was = tree(copy.path(at('starts')));
  r = run(copy, 'starts');
  const now = tree(copy.path(at('starts')));
  ok(
    r.code === 0 && line(accept(copy), 'passed +starts') && first.length === 6 && Object.entries(was).every(([f, sum]) => now[f] === sum),
    'then the same suite with its own new file passes, and every run before is kept as it was',
    r.text
  );
  ok(
    copy.read('native/target/starts.json').startsWith('{"pid": ') && !readdirSync(copy.path('native/target')).includes('starts.new'),
    'what lies in target/ stays there'
  );
  r = run(copy, 'starts', 'killed');
  ok(
    r.code === 1 && /INTERRUPTED starts/.test(r.text) && !line(accept(copy), 'passed +starts'),
    'a suite that is killed after it has written is no pass',
    r.text
  );
}
{
  // two at the same time, one of them writes nothing. Each waits until the other is there too
  const copy = new Repo(repo);
  mkdirSync(copy.path('native/target/meet'));
  const both = await Promise.all(
    ['none', ''].map(
      (fault, i) =>
        new Promise(done => {
          let text = '';
          const child = spawn(process.execPath, ['native/accept.mjs', 'run', 'starts', '--because', 'run ' + i], {
            cwd: copy.at,
            env: { ...env, FAULT: fault, MEET: copy.path('native/target/meet') },
          });
          child.stdout.on('data', d => (text += d));
          child.on('close', code => done({ code, text }));
        })
    )
  );
  const pids = runs(copy, 'starts').map(n => {
    const kept = `${at('starts')}${n}/out/starts.json`;
    return [JSON.parse(copy.read(`${at('starts')}${n}/result.json`)).because, existsSync(copy.path(kept))].join();
  });
  ok(
    both[0].code === 3 && both[1].code === 0 && pids.sort().join(' ') === 'run 0,false run 1,true',
    'of two runs at the same time only the one that wrote has a result',
    both.map(b => b.code + b.text).join('') + pids
  );
}

// ---- the program a suite has tried
for (const [fault, words, name] of [
  ['debug', /starts\.mjs tried target\/debug\/calm-home, not target\/release\/calm-home/, 'the debug build in its place'],
  ['mixed', /starts\.mjs tried target\/debug\/calm-home, not/, 'the debug build for a part'],
  ['mute', /starts\.mjs did not say which program it tried/, 'nobody knows which one'],
  ['older', /starts\.mjs tried a program made from the sources of 0123456789ab/, 'one of another commit'],
  ['unmade', /starts\.mjs tried a program NOT made from the sources/, 'one that is older than its sources'],
  ['swapped', /starts\.mjs tried another program than the one that is there at the end/, 'another one was built meanwhile'],
  ['gone', /starts\.mjs tried another program than/, 'it is gone at the end'],
]) {
  const copy = new Repo(repo),
    one = run(copy, 'starts', fault);
  ok(
    one.code === 3 && one.text.includes('INCOMPLETE starts') && words.test(one.text) && !line(accept(copy), 'passed +starts'),
    'no pass: ' + name,
    one.text
  );
}

// ---- the record of a run, and what is printed of it
{
  const copy = new Repo(repo);
  const record = suite => JSON.parse(copy.read(last(copy, suite) + 'result.json'));
  run(copy, 'code', 'fail');
  let v = record('code');
  ok(
    v.schema === 2 &&
      v.suite === 'code' &&
      v.revision.startsWith(build) &&
      v.outcome === 'failed' &&
      v.exit === 1 &&
      v.failures === 1 &&
      v.skipped === 1 &&
      /^it ended with 1, FAIL a check$/.test(v.why) &&
      /, Node v\d+.*, Python \d.*rustc/.test(v.computer) &&
      Number.isInteger(v.seconds),
    'the record has the build, what ran it, the time, the outcome, the reason, and how much failed and was skipped',
    JSON.stringify(v)
  );
  ok(run(copy, 'starts').code === 0, 'a suite with a file');
  v = record('starts');
  ok(
    v.outcome === 'passed' &&
      v.why === '' &&
      v.failures === 0 &&
      Object.keys(v.kept).join() === 'starts.json' &&
      /^[0-9a-f]{64}$/.test(v.program),
    'and the files and the program',
    JSON.stringify(v)
  );
  r = accept(copy);
  ok(
    /^For the log: build \w{12}\. Passed: sources, starts \(0 s\)\. Missing: manager .*Failed: code \(it ended with 1, FAIL a check\)\./m.test(
      r.text
    ),
    'one line says all of it for the log',
    r.text
  );
  const other = new Repo(repo);
  r = run(other, 'code', 'private');
  const text = r.text + accept(other).text;
  ok(
    r.code === 3 &&
      /NOT RUN: ~\/x of … at … and 127\.0\.0\.1, …@…, …, \.\/native/.test(text) &&
      ![homedir(), userInfo().username, '10.1.2.3', 'example.org', 'sk-or'].some(w => text.includes(w)),
    'nothing that is printed names a person, a folder of a person, an address or a key',
    text
  );
}

// ---- all suites, one after the other
{
  const copy = new Repo(repo),
    all = (fault, ...more) => accept(copy, ['all', ...more], { FAULT: fault });
  r = all('drift');
  ok(
    r.code === 1 &&
      /STOPPED: without manager/.test(r.text) &&
      line(r, 'failed +manager') &&
      line(r, 'missing +code') &&
      !runs(copy, 'candidate').length,
    'a manager package that drifted ends it before anything else',
    r.text
  );
  r = all('old', '--because', 'the list was corrected');
  ok(
    r.code === 1 &&
      line(r, 'failed +chooser') &&
      line(r, 'incomplete legacy') &&
      line(r, 'passed +starts') &&
      line(r, 'passed +candidate') &&
      line(r, 'passed +packages'),
    'one that fails or cannot run does not keep the others from running, and the end is no pass',
    r.text
  );
  const before = suites.map(s => runs(copy, s.id).length);
  r = all('old');
  ok(
    r.code === 1 &&
      /FAILED chooser before, .*--because/.test(r.text) &&
      suites.map(s => runs(copy, s.id).length - before[suites.indexOf(s)]).join('') === '000100',
    'again: what passed is not run again, nor what failed without a reason',
    r.text
  );
  mkdirSync(copy.path('dist'));
  r = all('old', '--because', 'dist/ is there');
  ok(
    r.code === 3 && line(r, 'incomplete legacy') && /NOT ACCEPTED: 0 failed, 1 incomplete/.test(r.text),
    'a runtime that is not here leaves it incomplete',
    r.text
  );
  r = all('');
  ok(
    r.code === 0 && line(r, 'COMPLETE') && /^For the log: build \w{12}\. Passed: sources, manager [^.]*packages\.$/m.test(r.text),
    'and when nothing is missing it is complete',
    r.text
  );
  copy.put('native/src.txt', 'not committed\n');
  ok(all('').code === 3 && accept(new Repo(copy), ['all', 'now']).code === 1, 'changed sources and other words are no pass');
}

// ---- stopped from outside
for (const [signal, number, fault, args] of [
  ['SIGTERM', 143, 'hangs', ['run', 'code']],
  ['SIGINT', 130, 'hangs', ['all']],
  ['SIGTERM', 143, 'deaf', ['run', 'code']],
]) {
  const copy = new Repo(repo);
  const log = () =>
    runs(copy, 'code')
      .map(n => copy.path(`${at('code')}${n}/log.txt`))
      .find(existsSync);
  const [code, text] = await new Promise(done => {
    let text = '';
    const child = spawn(process.execPath, ['native/accept.mjs', ...args], { cwd: copy.at, env: { ...env, FAULT: fault } });
    child.stdout.on('data', d => (text += d));
    child.on('close', (code, by) => done([code ?? by, text]));
    const wait = setInterval(() => {
      if (!log() || !readFileSync(log(), 'utf8')) return;
      clearInterval(wait);
      child.kill(signal);
    }, 50);
  });
  const v = JSON.parse(copy.read(last(copy, 'code') + 'result.json'));
  let left = true;
  try {
    process.kill(-/group (\d+)/.exec(readFileSync(log(), 'utf8'))[1], 0);
  } catch {
    left = false;
  }
  ok(
    code === number &&
      v.exit === null &&
      v.signal === signal &&
      v.outcome === 'interrupted' &&
      new RegExp(`INTERRUPTED code.*stopped by ${signal}`).test(text) &&
      !runs(copy, 'chooser').length &&
      !left &&
      line(accept(copy), 'interrupted code'),
    `${signal} during ${args.join(' ')} (${fault}) ends with ${number}, is on record, and leaves nothing running`,
    [code, text, JSON.stringify(v), left].join('\n')
  );
}

// ---- the whole way, with a folder that is missing at first
r = run(repo, 'manager', 'drift');
ok(r.code === 1 && /FAILED manager.*FAIL its files/.test(r.text), 'a manager package that is not as listed fails', r.text);
ok(line(accept(repo), 'failed +manager'), 'and blocks the whole');
ok(run(repo, 'manager', '', '--because', 'the list was corrected').code === 0, 'as listed it passes');
ok(run(repo, 'code').code === 0, 'a suite that passes');
r = run(repo, 'chooser');
ok(r.code === 1 && /FAILED chooser/.test(r.text), 'the chooser fails without its distribution', r.text);
const [attempt] = runs(repo, 'chooser');
const lost = readFileSync(repo.path(`${E}${build}/chooser/${attempt}/log.txt`), 'utf8');
r = run(repo, 'chooser');
ok(r.code === 1 && /--because/.test(r.text) && runs(repo, 'chooser').length === 1, 'again without a reason is refused', r.text);
mkdirSync(repo.path('dist'));
ok(run(repo, 'chooser', '', '--because', 'dist/ was not built').code === 0, 'with a reason, and the folder, it passes');
ok(
  runs(repo, 'chooser').length === 2 && readFileSync(repo.path(`${E}${build}/chooser/${attempt}/log.txt`), 'utf8') === lost,
  'the first run is kept as it was'
);
r = run(repo, 'legacy', 'old');
ok(r.code === 3 && /INCOMPLETE legacy.*Node 8\.12\.0 did not run/.test(r.text), 'old runtimes that did not run are incomplete', r.text);
ok(run(repo, 'starts', 'none').code === 3 && run(repo, 'starts').code === 0, 'a suite has to write its numbers');
r = run(repo, 'candidate', 'audit-skipped');
ok(r.code === 3 && /INCOMPLETE candidate.*NOT RUN: these packages/.test(r.text), 'a build whose audit was skipped is incomplete', r.text);
r = accept(repo);
ok(
  r.code === 3 &&
    line(r, 'incomplete legacy') &&
    line(r, 'incomplete candidate') &&
    line(r, 'missing +packages') &&
    line(r, 'NOT ACCEPTED: 0 failed, 3 incomplete'),
  'so is the whole then',
  r.text
);
r = run(repo, 'candidate');
ok(r.code === 0, 'the candidate is built', r.text + readFileSync(repo.path(last(repo, 'candidate') + 'log.txt'), 'utf8'));
ok(accept(repo).code === 3, 'one gap is enough');
ok(run(repo, 'legacy').code === 0, 'the old runtimes ran, elsewhere');
r = accept(repo);
ok(
  r.code === 0 && line(r, `COMPLETE: ${build} can be signed off`) && !/^(missing|stale|failed|incomplete|interrupted) /m.test(r.text),
  'with everything there it is complete',
  r.code + r.text
);
ok(
  new RegExp(`before, ${attempt}: failed, it ended with 1\\. Then: dist/ was not built`).test(r.text),
  'and still tells what failed first, and why it no longer does',
  r.text
);

// ---- complete, and then one thing is different
const edit = (copy, file, change) => {
  const value = JSON.parse(copy.read(file));
  change(value);
  copy.put(file, JSON.stringify(value));
};
const but = (name, code, words, change, ...args) => {
  const copy = new Repo(repo),
    asked = change(copy);
  const r = accept(copy, asked ? [asked, ...args] : args);
  ok(r.code === code && words.test(r.text), name, r.code + '\n' + r.text);
};
but('a result is gone', 3, /^missing +code: no result$/m, copy => rmSync(copy.path(at('code')), { recursive: true }));
but('its log is gone', 3, /^incomplete code: expired: log\.txt is gone/m, copy => rmSync(copy.path(last(copy, 'code') + 'log.txt')));
but('its log was changed', 3, /^incomplete code: expired: log\.txt/m, copy =>
  copy.put(last(copy, 'code') + 'log.txt', 'all is well, now\n')
);
but('its numbers were changed', 3, /^incomplete starts: expired: starts\.json/m, copy =>
  copy.put(last(copy, 'starts') + 'out/starts.json', '{"pid": 0}')
);
but('it is too old', 3, /^incomplete code: expired: it is older than 14 days/m, copy =>
  edit(copy, last(copy, 'code') + 'result.json', v => (v.started = new Date(Date.now() - 15 * 864e5).toISOString()))
);
but('it is dated tomorrow', 3, /^incomplete code: it is dated in the future/m, copy =>
  edit(copy, last(copy, 'code') + 'result.json', v => (v.started = new Date(Date.now() + 864e5).toISOString()))
);
but('so is its folder', 3, /^incomplete code: it is dated in the future/m, copy => {
  const when = new Date(Date.now() + 864e5).toISOString();
  edit(copy, last(copy, 'code') + 'result.json', v => (v.started = when));
  renameSync(copy.path(last(copy, 'code')), copy.path(at('code') + when.replace(/[:.]/g, '-')));
});
but('it would end in the future', 3, /^incomplete code: it is dated in the future/m, copy =>
  edit(copy, last(copy, 'code') + 'result.json', v => (v.ended = new Date(Date.now() + 1e6).toISOString()))
);
but('an older run got the name of a later one', 3, /^incomplete code: its folder has another date/m, copy =>
  renameSync(copy.path(last(copy, 'code')), copy.path(at('code') + new Date().toISOString().replace(/[:.]/g, '-')))
);
but('and once such a folder is taken away, a new run counts', 0, /^COMPLETE/m, copy => {
  cpSync(copy.path(last(copy, 'code')), copy.path(at('code') + '9999-01-01T00-00-00-000Z'), { recursive: true });
  const bad = accept(copy).code,
    again = run(copy, 'code').code;
  if (bad !== 3 || again !== 0 || accept(copy).code !== 3) throw Error('the one from the future was not seen');
  rmSync(copy.path(at('code') + '9999-01-01T00-00-00-000Z'), { recursive: true });
});
but('it has no date', 3, /^incomplete code: it is dated/m, copy => edit(copy, last(copy, 'code') + 'result.json', v => (v.started = 'x')));
but('it ran another command', 3, /^incomplete code: it ran another command/m, copy =>
  edit(copy, last(copy, 'code') + 'result.json', v => (v.run = 'true'))
);
but('it is of another commit', 3, /^incomplete code: it belongs to something else/m, copy =>
  edit(copy, last(copy, 'code') + 'result.json', v => (v.revision = '0'.repeat(40)))
);
but('it cannot be read', 3, /^interrupted code: its result cannot be read/m, copy => copy.put(last(copy, 'code') + 'result.json', '{'));
but('the run that failed first is gone', 3, /^incomplete chooser: an earlier run is gone/m, copy =>
  rmSync(copy.path(at('chooser') + attempt), { recursive: true })
);
but('nobody says why it failed first', 3, /^incomplete chooser: nobody said why it failed before/m, copy =>
  edit(copy, last(copy, 'chooser') + 'result.json', v => (v.because = ''))
);
but('a later run fails', 1, /^failed +code: it ended with 1/m, copy => void run(copy, 'code', 'fail'));
but('the sources have another commit', 3, /^stale +code: only results of/m, copy => {
  copy.put('native/src.txt', 'newer\n');
  copy.commit();
});
but('and the results before do not count for it', 3, /^stale +sources: .*native\/src\.txt/m, copy => {
  copy.put('native/src.txt', 'newer\n');
  copy.commit();
  return build;
});
but('a file of a package is no document', 3, /^stale +sources: .*THIRD-PARTY\.md/m, copy => copy.put('THIRD-PARTY.md', 'more\n'));
but('later documents change nothing for the build', 0, /^COMPLETE/m, copy => {
  copy.put('native/NOTES.md', 'more\n');
  copy.commit();
  copy.put('native/NOTES.md', 'more\nand more\n');
  return build;
});
// ---- the packages
const OUT = 'native/target/candidates/';
but('the candidate is gone', 3, /^missing +packages/m, copy => rmSync(copy.path(OUT + build), { recursive: true }));
but('a file of it is changed', 1, /^failed +packages: FAIL every file is as its checksum says/m, copy =>
  copy.put(OUT + build + '/FILES', '')
);
but('"verified" leads elsewhere', 3, /^incomplete packages: .*verified is another one/m, copy => {
  rmSync(copy.path(OUT + 'verified'));
  symlinkSync('elsewhere', copy.path(OUT + 'verified'));
});
const instead = (copy, more, commit) => {
  const other = new Repo(copy);
  rmSync(other.path(OUT), { recursive: true });
  if (commit) {
    other.put('native/src.txt', 'other\n');
    other.commit();
  }
  const r = other.run('sh', ['native/candidate.sh'], more);
  if (r.code) throw Error(r.text);
  const name = readdirSync(other.path(OUT)).find(n => n !== 'verified');
  rmSync(copy.path(OUT + build), { recursive: true });
  cpSync(other.path(OUT + name), copy.path(OUT + build), { recursive: true });
};
but('packages of another build under its name', 1, /^failed +packages: FAIL the one that was asked for/m, copy => instead(copy, {}, true));
but(
  'packages of the same commit, and not the ones that were tried',
  1,
  /^failed +packages: they are not the ones of the recorded build/m,
  copy => instead(copy, { FAULT: 'stamp' })
);

// ---- a run on another computer is a folder that is copied here
{
  const copy = new Repo(repo),
    from = runs(copy, 'legacy').at(-1);
  renameSync(copy.path(at('legacy') + from), copy.path('native/target/elsewhere'));
  const without = accept(copy);
  cpSync(copy.path('native/target/elsewhere'), copy.path(at('legacy') + from), { recursive: true });
  ok(without.code === 3 && accept(copy).code === 0, 'a result from another computer counts when its folder is copied');
}

// the numbers of the release build only count with the release build
for (const id of ['pictures', 'parity', 'starts']) {
  const { run, program } = JSON.parse(readFileSync(join(import.meta.dirname, '../acceptance.json'), 'utf8')).suites.find(s => s.id === id),
    [file, ...tools] = program;
  const parts = run.split(' && ');
  ok(
    file === 'target/release/calm-home' &&
      parts.indexOf('cargo build --release --offline --locked') === 2 &&
      parts.slice(3).length === tools.length &&
      tools.every((t, i) => new RegExp(`^(node|python3) tools/${t}${id === 'starts' ? '' : ' ' + file}$`).test(parts[i + 3])),
    `the suite ${id} builds the locked release build and gives it to ${tools.join(', ')}`,
    run
  );
}

// ---- the real list: every script is there, and can say the words that count
const root = join(import.meta.dirname, '../..');
const real = JSON.parse(readFileSync(join(root, 'native/acceptance.json'), 'utf8'));
for (const suite of real.suites) {
  const base = suite.run.startsWith('cd native') ? join(root, 'native') : root,
    scripts = suite.run.match(/[\w./-]+\.(?:mjs|js|py|sh)\b/g).filter(f => f !== './env.sh');
  // candidate.sh starts its rehearsals itself
  const inside = f => [
    f,
    ...(f === 'candidate.sh'
      ? ['tests/trial.mjs', 'tests/recovery.mjs']
      : f.endsWith('check.sh') && base === root
        ? ['tools/oldchrome.js']
        : []),
  ];
  const files = scripts.flatMap(inside).map(f => join(base, f)),
    text = files.map(f => (existsSync(f) ? readFileSync(f, 'utf8') : '')).join('\n');
  const mute = suite.says.filter(words => !text.includes(words));
  ok(
    files.every(existsSync) && !mute.length && suite.says.length,
    `the suite ${suite.id} is there and can say "${suite.says.join('", "')}"`,
    [...files, 'never: ' + mute].join('\n')
  );
}
end('only a complete build is accepted');
