// The rehearsal's own fixture: which script it runs, and that the candidate it starts from is only read.
//   node tests/fixture.mjs [target/candidate]
import fs from 'node:fs';
import path from 'node:path';
import { digest, sh, tmp, tv, verified, working, write } from './tv.mjs';

const here = path.dirname(new URL(import.meta.url).pathname),
  candidate = path.resolve(process.argv[2] || path.join(here, '../target/candidate')),
  script = path.join(here, '../trial/trial.sh');
let bad = 0;
const ok = (good, name, more = '') => {
  console.log((good ? 'ok   ' : 'FAIL ') + name + (good ? '' : '\n' + more));
  if (!good) bad++;
};
const refused = (fn, what) => {
  try {
    fn();
    return false;
  } catch (e) {
    return what.test(e.message);
  }
};
const files = () =>
  fs.readdirSync(candidate).map(n => `${n} ${digest(path.join(candidate, n))} ${fs.statSync(path.join(candidate, n)).mtimeMs}`);
const before = files();
ok(verified(candidate).size === fs.readdirSync(candidate).length - 1, 'the manifest names every file of the candidate, and all match');

// a harmless line in the source reaches the made-up TV
const marked = path.join(tmp, 'marked.sh');
write(marked, fs.readFileSync(script, 'utf8').replace(/^do_look\(\) \{$/m, '$&\n  echo "marker of the working script"'));
const copy = working(candidate, marked),
  t = tv(copy);
ok(/marker of the working script/.test(t.run('look').text), 'the working script is the one that runs');
ok(digest(path.join(t.T, 'trial.sh')) === digest(marked), 'on the TV lies the working script');
ok(
  verified(copy).get('trial.sh') === digest(marked) && verified(candidate).get('trial.sh') !== digest(marked),
  'only the copy has a new manifest'
);
ok(!/marker/.test(tv(candidate).run('look').text), 'the packaged script runs unchanged');

// what must not pass silently
ok(
  refused(() => working(candidate, path.join(tmp, 'gone.sh')), /no such script/),
  'a missing script is refused, not replaced by the packaged one'
);
const broken = path.join(tmp, 'broken');
// candidates/verified is a link: without this the link is copied, and what follows spoils the candidate itself
const link = path.join(tmp, 'verified');
fs.symlinkSync(fs.realpathSync(candidate), link);
fs.cpSync(link, broken, { recursive: true, dereference: true });
if (fs.realpathSync(broken) !== path.join(tmp, 'broken')) throw new Error('the copy is the candidate itself, nothing was changed');
fs.appendFileSync(path.join(broken, 'FILES'), 'x');
ok(
  refused(() => working(broken, script), /does not match its manifest: FILES/),
  'so is a candidate that does not match its manifest'
);
fs.rmSync(path.join(broken, 'FILES'));
ok(
  refused(() => working(broken, script), /missing: FILES/),
  'or lacks a file'
);
fs.rmSync(path.join(broken, 'SHA256SUMS'));
ok(
  refused(() => working(broken, script), /no SHA256SUMS/),
  'or has no manifest'
);
const run = (...args) => sh(process.execPath, [path.join(here, 'trial.mjs'), ...args], { may: true });
ok(run('--working', candidate, '--script', path.join(tmp, 'gone.sh')).status !== 0, 'the rehearsal ends with an error then');
ok(run(candidate, '--script', script).status !== 0, 'another script needs --working');
t.env.CALMTV_TEST_ROOT = '';
ok(
  refused(() => t.run('look'), /not set up/),
  'without its folder no script is run'
);
ok(files().join() === before.join(), 'the candidate is the same as before, byte for byte');
console.log(bad ? `${bad} failed` : 'the fixture is sound');
process.exit(bad ? 1 : 0);
