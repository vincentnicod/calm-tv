// candidate.sh and verify.py in a disposable repository (repo.mjs), with stand-ins for the slow parts: whatever fails, is cut off or does
// not belong together, the candidates that were there stay, and "verified" leads to a whole one.   node tests/builder.mjs
import { spawn } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { Repo, end, env, ok, put, scratch, tree } from './repo.mjs';

const OUT = 'native/target/candidates';
const HALF = /^building\./; // the folder of a build that did not end, never a candidate
const build = (repo, more) => repo.run('sh', ['native/candidate.sh'], more);
const verify = (repo, folder, ...more) => repo.run('python3', ['native/verify.py', folder, ...more]);
const verified = repo => tree(repo.path(OUT), HALF).verified;

// ---- the way it is meant to go
const first = new Repo();
put(first.path('native/target/candidate/kept.txt'), 'a candidate from before\n');
const one = first.commit();
let r = build(first);
ok(
  r.code === 0 && verified(first) === '-> ' + one && !readdirSync(first.path(OUT)).some(n => HALF.test(n)),
  'one commit becomes the verified candidate',
  r.text
);
ok(new RegExp(`verified candidate ${one}: \\S+/${one}\\n$`).test(r.text), 'it says where, at the very end', r.text);
r = verify(first, OUT + '/verified', '--build', one);
ok(r.code === 0 && !/FAIL/.test(r.text), 'which verifies on its own', r.text);
ok(first.read('native/target/candidate/kept.txt') === 'a candidate from before\n', 'the folder of earlier candidates is not touched');
const before = tree(first.path('native/target'), /^(candidates\/building|com\.)/);
r = build(first);
ok(
  r.code === 0 && JSON.stringify(tree(first.path('native/target'), /^com\./)) === JSON.stringify(before),
  'the same commit again gives the same, and nothing is written over',
  r.text
);

// ---- the next commit, and everything that can be wrong with it
first.put('native/src.txt', 'two\n');
const two = first.commit();
const FAULTS = {
  'drift': ['the manager holds something nobody listed', 1, /not expected: helper\/extra\.js/],
  'first-build': ['the first build fails', 7],
  'second-build': ['only the second build fails', 7],
  'manager-build': ['the service is not packaged', 5],
  'missing-package': ['Home is not packaged', 1],
  differ: ['the two builds differ', 1, /different: com\.cleanyourtv\.live_/],
  'extra-in-second': [
    'the second build has one package more',
    1,
    /not expected: com\.cleanyourtv\.calm_|only in one: com\.cleanyourtv\.calm_/,
  ],
  'short-pair': ['the second build has one package less', 1, /com\.cleanyourtv\.manager: 0 packages/],
  'other-build': ['Home names another build', 1, /calm\.native is of build 0123456789ab/],
  audit: ['the audit fails', 1, /FAIL nothing private/],
  'audit-skipped': ['the audit’s own checks do not run', 3, /NOT RUN/],
  fixture: ['the fixture is not sound', 1],
  trial: ['the rehearsal fails', 1],
  recovery: ['the recovery fails', 1],
  'recovery-dies': ['the recovery is killed', 137],
  altered: ['a rehearsal changes a package', 1, /changed: com\.cleanyourtv\.live_/],
  'left-over': ['a rehearsal leaves a file', 1, /not named: notes\.txt/],
  moved: ['the sources change meanwhile', 1, /commit first|sources changed/],
};
const there = tree(first.path(OUT));
const same = repo => JSON.stringify(tree(repo.path(OUT), HALF)) === JSON.stringify(there);
/** Several at a time. */
async function each(list, fn, many = Math.max(2, Math.min(6, cpus().length - 2))) {
  const todo = [...list.entries()];
  await Promise.all(
    Array.from({ length: many }, async () => {
      for (let next; (next = todo.shift()); ) await fn(next[1], next[0]);
    })
  );
}
/** candidate.sh as a process group of its own: {code, text}. */
const start = (repo, more, on) =>
  new Promise(done => {
    const child = spawn('sh', ['-c', 'echo $$ > "$MAIN"; exec sh native/candidate.sh'], {
      cwd: repo.at,
      detached: true,
      env: { ...env, MAIN: repo.path('native/target/main'), ...more },
    });
    let text = '';
    const heard = d => ((text += d), on?.(text, child));
    child.stdout.on('data', heard);
    child.stderr.on('data', heard);
    child.on('close', (code, signal) => done({ code: signal || code, text }));
  });
const results = [];
let early = false;
await each(Object.entries(FAULTS), async ([fault, [name, code, words]], i) => {
  const repo = new Repo(first),
    r = await start(repo, { FAULT: fault });
  if (fault === 'drift') {
    const work = repo.path(OUT + '/' + readdirSync(repo.path(OUT)).find(n => HALF.test(n)));
    early = JSON.stringify(readdirSync(work)) === '["manager.log"]';
  }
  results[i] = [
    r.code === code && same(repo) && /NO CANDIDATE/.test(r.text) && (!words || words.test(r.text)),
    `${name}: no candidate, and the one before stays`,
    r.code + '\n' + r.text,
  ];
});
for (const x of results) ok(...x);
ok(early, 'and that was seen before the first build began');
{
  const repo = new Repo(first);
  repo.put('native/src.txt', 'not committed\n');
  const r = build(repo);
  ok(r.code === 1 && /commit first/.test(r.text) && same(repo), 'changed sources are refused', r.text);
  rmSync(repo.path('.git'), { recursive: true });
  ok(build(repo).code !== 0 && same(repo), 'so are sources nobody knows the commit of');
}
{
  // another program with the same name of a commit: a clock in the build, another compiler
  const repo = new Repo(first);
  const good = build(repo),
    at = tree(repo.path(OUT));
  const r = build(repo, { FAULT: 'stamp' });
  ok(
    good.code === 0 && r.code === 1 && /another candidate of/.test(r.text),
    'another result for a commit that has a candidate is refused',
    r.text
  );
  ok(JSON.stringify(tree(repo.path(OUT), HALF)) === JSON.stringify(at) && verified(repo) === '-> ' + two, 'and the first one stays');
  ok(verify(repo, `${OUT}/${one}`, '--build', one).code === 0, 'the candidate of the commit before is still there and whole');
}
{
  const repo = new Repo(first);
  let told = false;
  const r = await start(repo, { FAULT: 'slow' }, (text, child) => {
    if (told || !/recovery passed/.test(text)) return;
    told = true;
    child.kill('SIGTERM');
  });
  ok(r.code === 143 && same(repo) && /NO CANDIDATE/.test(r.text), 'stopped in a rehearsal: the same', r.code + r.text);
  try {
    process.kill(-+readFileSync(repo.path('native/target/main'), 'utf8'), 'SIGKILL'); // the stand-in that still sleeps
  } catch {
    // it ended too
  }
}

// ---- the power goes after every command of the builder itself: between two of them nothing else changes the candidates
const bin = join(scratch, 'bin');
for (const name of ['git', 'mktemp', 'mkdir', 'tar', 'ln', 'rm', 'cp', 'mv', 'cat', 'diff', 'python3', 'node', 'shasum'])
  put(
    join(bin, name),
    `#!/bin/sh
PATH=\${PATH#*:}
if [ "$PPID" = "$(cat "$MAIN")" ]; then
  until mkdir "$MAIN.busy" 2>/dev/null; do :; done
  echo "${name} $*" >> "$MAIN.said"; n=$(grep -c . "$MAIN.said")
  rmdir "$MAIN.busy"
  if [ "$n" = "$AT" ]; then ${name} "$@"; kill -9 -$PPID; fi
fi
exec ${name} "$@"
`,
    0o755
  );
const PATH = bin + ':' + process.env.PATH;
const whole = new Repo(first);
r = await start(whole, { PATH });
const said = whole.read('native/target/main.said').trim().split('\n');
ok(r.code === 0 && said.length > 15 && verified(whole) === '-> ' + two, `the builder itself starts ${said.length} commands`, r.text);
const wrong = [],
  ends = new Set();
await each(said, async (command, i) => {
  const repo = new Repo(first),
    r = await start(repo, { PATH, AT: String(i + 1) });
  const now = tree(repo.path(OUT), HALF),
    to = now.verified,
    made = Object.keys(now).some(f => f.startsWith(two));
  const fine =
    r.code === 'SIGKILL' &&
    // the one before is as it was, a new one that is there is whole, and "verified" leads to one of them
    Object.entries(there).every(([f, sum]) => f === 'verified' || now[f] === sum) &&
    (!made || verify(repo, `${OUT}/${two}`, '--build', two).code === 0) &&
    (to === '-> ' + one || (to === '-> ' + two && made));
  ends.add((to === '-> ' + two ? 'new' : 'old') + (made ? ' there' : ''));
  // the run after it: always when something was put in place, else now and then, for what is left is the same
  const again = made || i % 6 === 0 ? build(repo) : null;
  if (!fine || (again && (again.code !== 0 || verified(repo) !== '-> ' + two)))
    wrong.push(`after ${command}: ${r.code} ${to}\n${r.text}${again?.text}`);
});
ok(
  !wrong.length,
  `the power goes at ${said.length} moments: "verified" always leads to a whole candidate, and the next run finishes`,
  wrong.slice(0, 2).join('\n')
);
ok(ends.has('old') && ends.has('old there') && ends.has('new there'), 'before it is there, there without the name, and with it', [...ends]);

// ---- what verify.py refuses
const good = first.path(`${OUT}/${one}`);
const spoiled = (name, change, words, build) => {
  const folder = join(scratch, 'spoiled');
  rmSync(folder, { recursive: true, force: true });
  cpSync(good, folder, { recursive: true });
  change(folder);
  const r = verify(first, folder, ...(build ? ['--build', build] : []));
  ok(r.code === 1 && words.test(r.text), 'refused: ' + name, r.text);
};
const remake = folder => first.run('sh', ['-c', 'cd "$1" && shasum -a 256 $(ls | grep -v SHA256SUMS) > SHA256SUMS', 'x', folder]);
const live = 'com.cleanyourtv.live_0.1.0_all.ipk';
ok(verify(first, good).code === 0, 'the candidate as it is passes');
spoiled('a file is changed', f => appendFileSync(join(f, live), 'x'), /changed: com\.cleanyourtv\.live_/);
spoiled('a file is gone', f => rmSync(join(f, 'FILES')), /missing: FILES/);
spoiled('a file too much', f => put(join(f, 'x.txt'), ''), /not named: x\.txt/);
spoiled('a file too much, in a manifest of its own', f => (put(join(f, 'x.txt'), ''), remake(f)), /not expected: x\.txt/);
spoiled('a line without a file', f => appendFileSync(join(f, 'SHA256SUMS'), '0'.repeat(64) + '  more.ipk\n'), /missing: more\.ipk/);
spoiled('no manifest', f => rmSync(join(f, 'SHA256SUMS')), /cannot be read|it can be read/);
spoiled('one of the three packages is not there', f => (rmSync(join(f, live)), remake(f)), /com\.cleanyourtv\.live: 0 packages/);
spoiled(
  'a package twice',
  f => (cpSync(join(f, live), join(f, 'com.cleanyourtv.live_0.2.0_all.ipk')), remake(f)),
  /com\.cleanyourtv\.live: 2 packages/
);
spoiled(
  'a link',
  f => (renameSync(join(f, live), join(scratch, 'elsewhere')), symlinkSync(join(scratch, 'elsewhere'), join(f, live))),
  /no plain file/
);
spoiled('a package that is none', f => (put(join(f, live), 'x'), remake(f)), /not a package/);
spoiled('another commit', f => (put(join(f, 'COMMIT'), two + '\n'), remake(f)), new RegExp('is of build ' + one));
spoiled('not the commit that was asked for', () => {}, /asked for/, two);
spoiled('FILES of other packages', f => (put(join(f, 'FILES'), ''), remake(f)), /it is of other packages/);
spoiled('another script', f => (put(join(f, 'trial.sh'), 'echo'), remake(f)), /it is another one/);
ok(existsSync(good) && first.run('git', ['status', '--porcelain']).text === '', 'nothing of this changed the repository');
end('the builder keeps what there is');
