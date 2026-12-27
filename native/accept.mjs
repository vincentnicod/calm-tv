// Is one build ready to be signed off (R21)? It is when every suite of acceptance.json has a result for exactly that commit, and the
// candidate is there and whole. Local only: nothing is downloaded, installed or sent, and no TV is asked.
//   node accept.mjs [COMMIT]                    what is there and what is missing, for the present commit or an earlier one
//   node accept.mjs run SUITE [--because WHY]   runs one suite and keeps what it said; after a failure, WHY says what was different
//   node accept.mjs all [--because WHY]         runs every suite that has not passed yet, in the order of acceptance.json, then the first
// They end with 0 (complete, passed), 1 (something failed) or 3 (incomplete, not run); stopped by a signal, with 128 and its number. What they
// print names no person, folder of a person or address, so that its last line can go into a log. BUILD.md has the rest.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, renameSync, writeFileSync } from 'node:fs';
import { constants, homedir, hostname, userInfo } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const native = fileURLToPath(new URL('.', import.meta.url)),
  root = join(native, '..'),
  kept = join(native, 'target/acceptance');
const plan = JSON.parse(readFileSync(join(native, 'acceptance.json'), 'utf8'));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sum = file => createHash('sha256').update(readFileSync(file)).digest('hex');
/** A text without what belongs to this computer or its person. The logs are kept as they are, in target/. */
const redact = text =>
  [
    [root.replace(/\/$/, ''), '.'],
    [homedir(), '~'],
    ...[userInfo().username, hostname().split('.')[0]].filter(w => w.length > 3).map(w => [w, '…']),
  ]
    .reduce((t, [word, instead]) => t.replaceAll(word, instead), String(text))
    .replace(/(?:\/private)?\/var\/folders\/[^/\s]+\/[^/\s]+\/T(?=\/)/g, '$TMPDIR')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '…@…')
    .replace(/(?<![\d.])(?!127\.0\.0\.1(?!\d))\d{1,3}(?:\.\d{1,3}){3}(?![\d.]*\d)/g, '…')
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|eyJ)[\w.-]{16,}/g, '…');
const print = text => console.log(redact(text));
const lines = text => text.split('\n').filter(Boolean);
// the plans, the log and the guides: they are written on after the checks, and are in no package (THIRD-PARTY.md is in one)
const DOCUMENT = /^(native\/[A-Z0-9-]+|CALM-[A-Z]+)\.md$/;
const otherThanDocuments = names => names.filter(name => !DOCUMENT.test(name) && !/(^|\/)\.DS_Store$/.test(name));
const changedHere = () =>
  otherThanDocuments([...lines(git('diff', '--name-only', 'HEAD')), ...lines(git('ls-files', '--others', '--exclude-standard'))]);
// suites say so when a part of them did not run, some of them with a good end
const NOT_RUN = /^\s*(?:NOT RUN\b|INCOMPLETE\b|skipped: ).*|^.*(?:Chrome was not found|Executable doesn't exist).*/gm;
// how the checks here, and those of cargo, name one that failed
const FAILED = /^\s*FAIL\b.*|^test .* FAILED$/gm;

/** The name of a run is when it began. */
const nameOf = date => date.toISOString().replace(/[:.]/g, '-');
const folderOf = (revision, suite) => join(kept, revision.slice(0, 12), suite);
/** Every run of a suite at a revision, the oldest first. Each has a folder of its own that nothing writes to again. */
function attempts(revision, suite) {
  const folder = folderOf(revision, suite);
  return (existsSync(folder) ? readdirSync(folder) : [])
    .filter(name => /^\d{4}-/.test(name))
    .sort()
    .map(name => {
      let result = null;
      try {
        result = JSON.parse(readFileSync(join(folder, name, 'result.json'), 'utf8'));
      } catch {
        // judged below
      }
      return { name, folder: join(folder, name), result };
    });
}
/** Each tool of the suite has to have tried the one program the plan names, made from this very commit, and it is still that one at the end. */
function wrongProgram({ program: [file, ...tools] = [] }, { program }, revision, log) {
  const said = [...log.matchAll(/^program of (\S+): (\S+), \w+, SHA-256 ([0-9a-f]{64}), (.*)$/gm)];
  for (const tool of tools) {
    const own = said.filter(line => line[1] === tool);
    if (!own.length) return tool + ' did not say which program it tried';
    for (const [, , used, sum, from] of own) {
      if (used !== file) return `${tool} tried ${used}, not ${file}`;
      if (from !== 'made from the sources of ' + revision.slice(0, 12)) return `${tool} tried a program ${from}`;
      if (sum !== program) return `${tool} tried another program than the one that is there at the end`;
    }
  }
  return '';
}
/** What a run is worth: [passed, failed, interrupted or incomplete, why]. Read from what it left, not from what it says about itself. */
function judge({ name, folder, result }, suite, revision) {
  if (!result || result.schema !== 2) return ['interrupted', 'its result cannot be read'];
  if (result.suite !== suite.id || result.revision !== revision) return ['incomplete', 'it belongs to something else'];
  if (result.run !== suite.run) return ['incomplete', 'it ran another command than acceptance.json asks for now'];
  if (result.exit === null) return ['interrupted', result.signal ? 'stopped by ' + result.signal : 'it did not come to its end'];
  const lost = [['log.txt', result.log], ...Object.entries(result.kept || {})]
    .filter(([name, was]) => {
      const file = join(folder, name === 'log.txt' ? '' : 'out', name);
      return !existsSync(file) || sum(file) !== was;
    })
    .map(([name]) => name);
  const log = lost.includes('log.txt') ? '' : readFileSync(join(folder, 'log.txt'), 'utf8');
  // 127: the shell did not find a program
  const gap = (log.match(NOT_RUN) || (result.exit === 127 && log.match(/^.*not found$/m)) || [])[0]?.trim(),
    bad = log.match(FAILED)?.[0].trim();
  if (result.exit !== 0 && result.exit !== 3 && !(gap && !bad)) return ['failed', 'it ended with ' + result.exit + (bad ? ', ' + bad : '')];
  if (result.exit !== 0 || gap) return ['incomplete', gap || 'it ended with ' + result.exit + ', not everything ran'];
  if (lost.length) return ['incomplete', 'expired: ' + lost.join(', ') + ' is gone or was changed'];
  const began = Date.parse(result.started);
  if (!(began <= Date.parse(result.ended) && Date.parse(result.ended) <= Date.now()))
    return ['incomplete', 'it is dated in the future: ' + name];
  if (!((Date.now() - began) / 864e5 < plan.days)) return ['incomplete', `expired: it is older than ${plan.days} days`];
  if (!name.startsWith(nameOf(new Date(began)))) return ['incomplete', 'its folder has another date: ' + name];
  if (!result.same) return ['incomplete', 'the sources changed while it ran'];
  const silent = suite.says.filter(words => !log.includes(words));
  if (silent.length) return ['incomplete', `it never said "${silent[0]}"`];
  const other = wrongProgram(suite, result, revision, log);
  if (other) return ['incomplete', other];
  for (const [file, fields] of Object.entries(suite.keep || {})) {
    if (!result.kept?.[file]) return ['incomplete', 'it did not write ' + file];
    try {
      const value = JSON.parse(readFileSync(join(folder, 'out', file), 'utf8'));
      const without = fields.filter(field => value[field] === undefined || value[field] === null);
      if (without.length) return ['incomplete', `${file} has no ${without.join(', ')}`];
    } catch {
      return ['incomplete', file + ' is not whole'];
    }
  }
  return ['passed', ''];
}

const counted = r =>
  [`${r.seconds} s`, ...['failures', 'skipped', 'ignored'].filter(k => r[k]).map(k => `${r[k]} ${k}`)]
    .join(', ')
    .replace('1 failures', '1 failure');

/** A folder nobody else has, also when two runs begin in the same moment. */
function own(parent, began) {
  mkdirSync(parent, { recursive: true });
  for (let n = 1; ; n++) {
    const name = began + (n > 1 ? '-' + n : ''),
      folder = join(parent, name);
    try {
      mkdirSync(folder);
      mkdirSync(join(folder, 'out'));
      return { name, folder };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
}

/** What ran it. */
const runtime = () =>
  [
    `${process.platform} ${process.arch}, Node ${process.version}`,
    ...['python3', 'rustc'].map(
      tool => /^\S+ [\d.]+/.exec(spawnSync(tool, ['--version'], { encoding: 'utf8' }).stdout)?.[0] || 'no ' + tool
    ),
  ].join(', ');
/** Runs a suite with everything it starts as one group. A signal for this program goes to all of it, and nothing of it is left behind. */
async function carryOut(command, log, out) {
  // CALMTV_OFFLINE: what is not on this computer is named as missing, not fetched
  const env = { ...process.env, CALMTV_OUT: out, CALMTV_OFFLINE: '1' };
  const child = spawn('sh', ['-c', command], { cwd: root, stdio: ['ignore', log, log], detached: true, env });
  const all = signal => {
    try {
      return process.kill(-child.pid, signal);
    } catch {
      return false; // nothing is left
    }
  };
  let stopped = '';
  const stop = signal => {
    stopped ||= signal;
    all(signal);
  };
  const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  SIGNALS.forEach(s => process.on(s, stop));
  const [exit, signal] = await new Promise(done => child.on('exit', (...end) => done(end)));
  for (let i = 0; stopped && all(i < 100 ? 0 : 'SIGKILL') && i < 110; i++) await sleep(100);
  SIGNALS.forEach(s => process.off(s, stop));
  return { exit: stopped ? null : exit, signal: stopped || signal, stopped };
}

async function run(id, because) {
  const suite = plan.suites.find(s => s.id === id);
  if (!suite) throw Error('No such suite. There are: ' + plan.suites.map(s => s.id).join(' '));
  const changed = changedHere();
  if (changed.length) throw Error('Commit first, a result belongs to one commit: ' + changed.slice(0, 5).join(' '));
  const revision = git('rev-parse', 'HEAD'),
    started = new Date(),
    last = attempts(revision, id).findLast(a => a.name <= nameOf(started)); // one from the future is never the one before
  if (last && /failed|interrupted/.test(judge(last, suite, revision)[0]) && !because?.trim())
    throw Error(`The run before did not pass and stays on record (${last.folder}). Say what is different now: --because "..."`);
  const { name, folder } = own(folderOf(revision, id), nameOf(started));
  const result = {
    schema: 2,
    suite: id,
    run: suite.run,
    revision,
    started: started.toISOString(),
    computer: runtime(),
    after: last?.name || '',
    because: because || '',
    exit: null,
  };
  const save = () => {
    writeFileSync(join(folder, 'result.new'), JSON.stringify(result, null, 1) + '\n');
    renameSync(join(folder, 'result.new'), join(folder, 'result.json'));
  };
  save(); // a run that is cut off is on record too
  print(`${id}: ${suite.run}\nwhat it says goes to ${join(folder, 'log.txt')}`);
  const log = openSync(join(folder, 'log.txt'), 'w');
  // what it writes for this record goes into the folder of this run: nothing from another run can be there
  const out = join(folder, 'out');
  const end = await carryOut(suite.run, log, out);
  closeSync(log);
  result.ended = new Date().toISOString();
  result.seconds = Math.round((Date.now() - started) / 1000);
  result.same = git('rev-parse', 'HEAD') === revision && !changedHere().length;
  result.log = sum(join(folder, 'log.txt'));
  result.kept = Object.fromEntries(
    readdirSync(out, { withFileTypes: true })
      .filter(f => f.isFile())
      .map(f => [f.name, sum(join(out, f.name))])
  );
  if (suite.program && existsSync(join(native, suite.program[0]))) result.program = sum(join(native, suite.program[0]));
  result.exit = end.exit; // null when a signal ended it
  if (end.signal) result.signal = end.signal;
  // for a reader. judge() looks at the log itself, also later
  const said = readFileSync(join(folder, 'log.txt'), 'utf8'),
    [worth, why] = judge({ name, folder, result }, suite, revision);
  result.outcome = worth;
  result.why = why;
  result.failures = (said.match(FAILED) || []).length;
  result.skipped = (said.match(NOT_RUN) || []).length;
  result.ignored = [...said.matchAll(/; (\d+) ignored;/g)].reduce((n, m) => n + +m[1], 0); // by cargo
  save();
  print(`${worth.toUpperCase()} ${id}, ${counted(result)}${why ? ': ' + why : ''}`);
  if (end.stopped) return 128 + constants.signals[end.stopped];
  return { passed: 0, incomplete: 3 }[worth] ?? 1;
}

/** Every suite that has not passed yet, one after the other. What passed is not run again, and what failed only with a reason. */
async function all(because) {
  const revision = git('rev-parse', 'HEAD');
  for (const suite of plan.suites) {
    const last = attempts(revision, suite.id).at(-1),
      [worth, why] = last ? judge(last, suite, revision) : ['missing'];
    if (worth === 'passed') print(`PASSED ${suite.id} before, ${last.name}`);
    else if (/failed|interrupted/.test(worth) && !because?.trim())
      print(`${worth.toUpperCase()} ${suite.id} before, ${last.name}: ${why}. Again only with --because "..."`);
    else {
      const code = await run(suite.id, because);
      if (code > 128) return code;
      if (!code) continue;
    }
    if (worth !== 'passed' && suite.first) {
      print(`STOPPED: without ${suite.id} there is no candidate, so what takes long was not run`);
      break;
    }
  }
  return decide();
}

function decide(asked) {
  const revision = git('rev-parse', '--verify', (asked || 'HEAD') + '^{commit}'),
    short = revision.slice(0, 12);
  let failed = 0,
    missing = 0;
  const log = {}; // the names of what is passed, failed, missing and so on, for the last line
  const say = (worth, name, why, short = why) => {
    print(`${worth.padEnd(10)} ${name}${why ? ': ' + why : ''}`);
    (log[worth] ||= []).push(name + (short ? ` (${short.length > 120 ? short.slice(0, 119) + '…' : short})` : ''));
    if (/^failed/.test(worth)) failed++;
    else if (worth !== 'passed') missing++;
  };
  print('Build ' + short);
  const since = otherThanDocuments([...new Set([...lines(git('diff', '--name-only', revision)), ...changedHere()])]);
  say(since.length ? 'stale' : 'passed', 'sources', since.length ? 'not as they were at that commit: ' + since.slice(0, 5).join(' ') : '');
  for (const suite of plan.suites) {
    const all = attempts(revision, suite.id),
      judged = all.map(a => judge(a, suite, revision));
    if (!all.length) {
      const others = existsSync(kept) ? readdirSync(kept).filter(other => attempts(other, suite.id).length) : [];
      say(others.length ? 'stale' : 'missing', suite.id, others.length ? 'only results of ' + others.join(' ') : 'no result');
      continue;
    }
    // a failure stays on record, and a later run has to name it and say why it went differently
    const unexplained = all.filter(
      (a, i) => i < all.length - 1 && /failed|interrupted/.test(judged[i][0]) && !all.slice(i + 1).some(b => b.result?.because)
    );
    const gone = all.filter(a => a.result?.after && !all.some(b => b.name === a.result.after));
    let [worth, why] = judged.at(-1);
    if (worth === 'passed' && unexplained.length) [worth, why] = ['incomplete', 'nobody said why it failed before: ' + unexplained[0].name];
    if (worth === 'passed' && gone.length) [worth, why] = ['incomplete', 'an earlier run is gone: ' + gone[0].result.after];
    say(worth, suite.id, why || `${counted(all.at(-1).result)}, ${all.at(-1).result.computer}`, why || counted(all.at(-1).result));
    all.slice(0, -1).forEach((a, i) => {
      const next = all.slice(i + 1).find(b => b.result?.because);
      print(
        `           before, ${a.name}: ${judged[i].filter(Boolean).join(', ')}${next?.result.because ? '. Then: ' + next.result.because : ''}`
      );
    });
  }
  const candidate = join(native, 'target/candidates', short),
    name = join(native, 'target/candidates/verified');
  if (!existsSync(candidate)) say('missing', 'packages', 'no candidate of this commit, target/candidates/' + short);
  else {
    const whole = spawnSync('python3', [join(native, 'verify.py'), candidate, '--build', short], { encoding: 'utf8' });
    const last = attempts(revision, 'candidate').at(-1),
      log = last && existsSync(join(last.folder, 'log.txt')) ? readFileSync(join(last.folder, 'log.txt'), 'utf8') : null;
    if (whole.status) say('failed', 'packages', (whole.stdout + whole.stderr).slice((whole.stdout + whole.stderr).indexOf('FAIL')).trim());
    else if (log !== null && lines(readFileSync(join(candidate, 'SHA256SUMS'), 'utf8')).some(line => !log.includes(line)))
      say('failed', 'packages', 'they are not the ones of the recorded build');
    else if (!existsSync(name) || readlinkSync(name) !== short) say('incomplete', 'packages', 'target/candidates/verified is another one');
    else say('passed', 'packages', candidate, '');
  }
  // one line for a log
  print(
    `For the log: build ${short}. ` +
      Object.entries(log)
        .map(([worth, names]) => `${worth[0].toUpperCase()}${worth.slice(1)}: ${names.join(', ')}.`)
        .join(' ')
  );
  if (!failed && !missing) print(`COMPLETE: ${short} can be signed off. A trial on a TV needs its owner's yes, separately.`);
  else print(`NOT ACCEPTED: ${failed} failed, ${missing} incomplete`);
  return failed ? 1 : missing ? 3 : 0;
}

const args = process.argv.slice(2);
try {
  const named = args[0] === 'run' ? 2 : 1; // words before --because
  const why = args.length === named || (args.length === named + 2 && args[named] === '--because');
  if (args[0] === 'run' && why) process.exitCode = await run(args[1], args[3]);
  else if (args[0] === 'all' && why) process.exitCode = await all(args[2]);
  else if (args.length < 2 && !/^-|^run$/.test(args[0] || '')) process.exitCode = decide(args[0]);
  else throw Error('node accept.mjs [COMMIT] | node accept.mjs run SUITE [--because WHY] | node accept.mjs all [--because WHY]');
} catch (e) {
  console.error(redact(e.message));
  process.exitCode = 1;
}
