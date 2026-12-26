// The made-up TV of the rehearsals: a folder that stands in for /, with the real Classic of abafb31 set up by its own setup script, the real
// Luma and Home Chooser packages where they are on this computer, and stand-ins for the TV's programs. Nothing contacts a TV.
import cp from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)),
  root = path.join(here, '..', '..');
export const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'calm-trial-')));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
export const sh = (cmd, args, opt = {}) => {
  const r = cp.spawnSync(cmd, args, { encoding: 'utf8', timeout: 60000, ...opt });
  if (r.status !== 0 && !opt.may) throw new Error(`${cmd} ${args.join(' ')}\n${r.stdout}${r.stderr}`);
  return r;
};
export const write = (f, text, mode) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
  if (mode) fs.chmodSync(f, mode);
};
export const digest = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
export const NATIVE = 'com.cleanyourtv.calm.native',
  LIVE = 'com.cleanyourtv.live',
  CALM = 'com.cleanyourtv.calm',
  LUMA = 'com.ecklf.luma',
  CHOOSER = 'org.webosbrew.homechooser';

/** The script of candidate 99b7fc553b61, kept as the reference from before the review. */
export const ARCHIVED = 'e8faf2232c8ee9bc36705a8f6f082cb472a62bb0c8e4e36fdf4920ae3264b836';

/** The files a candidate's own manifest names, each checked. Throws when one is missing, changed or not named. */
export function verified(folder) {
  const list = path.join(folder, 'SHA256SUMS');
  if (!fs.existsSync(list)) throw new Error('no SHA256SUMS in ' + folder);
  const named = new Map();
  for (const line of fs.readFileSync(list, 'utf8').trim().split('\n')) {
    const m = /^([0-9a-f]{64})  ([\w.-]+)$/.exec(line);
    if (!m) throw new Error('not a manifest line: ' + line);
    named.set(m[2], m[1]);
  }
  for (const [name, sum] of named) {
    const f = path.join(folder, name);
    if (!fs.existsSync(f)) throw new Error('missing: ' + name);
    if (digest(f) !== sum) throw new Error('does not match its manifest: ' + name);
  }
  for (const name of ['trial.sh', 'FILES', 'COMMIT']) if (!named.has(name)) throw new Error('the manifest does not name ' + name);
  return named;
}
/** A copy of a verified candidate with another trial script and a manifest of its own. The candidate itself is only read. */
export function working(folder, script) {
  const named = verified(folder);
  if (!fs.existsSync(script)) throw new Error('no such script: ' + script);
  const out = fs.mkdtempSync(path.join(tmp, 'working-'));
  for (const name of named.keys()) fs.copyFileSync(path.join(folder, name), path.join(out, name));
  fs.copyFileSync(script, path.join(out, 'trial.sh'));
  fs.writeFileSync(path.join(out, 'SHA256SUMS'), [...named.keys()].map(n => `${digest(path.join(out, n))}  ${n}\n`).join(''));
  return out;
}
/**
 * What to rehearse, from the command line:
 *   [FOLDER]                              the script as packaged in FOLDER (target/candidate)
 *   --working [FOLDER] [--script FILE]    the packages of FOLDER with the script being worked on (trial/trial.sh)
 */
export function subject(args) {
  let mode = 'packaged',
    script = null;
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--working') mode = 'working';
    else if (args[i] === '--script') {
      if (!args[++i]) throw new Error('--script needs a file');
      script = path.resolve(args[i]);
    } else if (args[i].startsWith('-')) throw new Error('unknown option ' + args[i]);
    else rest.push(path.resolve(args[i]));
  }
  if (rest.length > 1) throw new Error('one folder only');
  if (script && mode !== 'working') throw new Error('--script only with --working');
  const folder = rest[0] || path.join(here, '..', 'target', 'candidate'),
    packaged = verified(folder).get('trial.sh'),
    candidate = mode === 'working' ? working(folder, script || path.join(here, '..', 'trial', 'trial.sh')) : folder,
    used = digest(path.join(candidate, 'trial.sh'));
  console.log(`packages ${fs.readFileSync(path.join(folder, 'COMMIT'), 'utf8').trim()}, their script ${packaged.slice(0, 12)}`);
  console.log(`rehearsing the ${mode} script ${used.slice(0, 12)}${used === ARCHIVED ? ' (the reference from before the review)' : ''}`);
  return { candidate, mode, folder, archived: used === ARCHIVED };
}

// ---- the TV's programs: the installer unpacks packages into the folder, everything it is asked is written down
export const bin = path.join(tmp, 'bin');
write(
  path.join(bin, 'luna-send'),
  `#!${process.execPath}
const fs = require('fs'), path = require('path'), cp = require('child_process');
const at = process.argv.findIndex(a => a.startsWith('luna://')), uri = process.argv[at], ask = JSON.parse(process.argv[at + 1] || '{}');
const apps = process.env.CYTV_TEST_ROOT + '/media/developer/apps', fail = (process.env.FAIL || '').split(',');
const choice = process.env.CYTV_TEST_ROOT + '/var/lib/webosbrew/homechooser/home';
const home = process.env.NOTE_HOME ? ' home=' + (fs.existsSync(choice) ? fs.readFileSync(choice, 'utf8').trim() : 'none') : '';
fs.appendFileSync(process.env.CALLS, uri + ' ' + (ask.id || '') + home + '\\n');
if (/dev\\/install$/.test(uri) && !fail.includes(ask.id)) {
  const b = fs.readFileSync(ask.ipkUrl);
  for (let i = 8; i < b.length; ) {
    const name = b.toString('latin1', i, i + 16), size = parseInt(b.toString('latin1', i + 48, i + 58), 10);
    if (/^data/.test(name)) {
      const data = b.slice(i + 60, i + 60 + size);
      const dirs = new Set(String(cp.execFileSync('tar', ['tzf', '-'], { input: data })).split('\\n').map(f => f.split('/').slice(0, 5).join('/')).filter(d => d.split('/').length === 5));
      for (const d of dirs) if (!/packages/.test(d) && !fs.existsSync(path.join(apps, d, 'data'))) fs.rmSync(path.join(apps, d), { recursive: true, force: true });
      cp.execFileSync('tar', ['xzf', '-', '-C', apps], { input: data });
      // an installer may write the two manifests its own way (REWRITES), and a disk may spoil a file (SPOILS, part of its path)
      const files = String(cp.execFileSync('tar', ['tzf', '-'], { input: data })).split('\\n').filter(f => f && !f.endsWith('/'));
      for (const f of files.map(f => path.join(apps, f))) {
        if (process.env.REWRITES && /(appinfo|packageinfo)\\.json$/.test(f))
          fs.writeFileSync(f, JSON.stringify(Object.assign({ installedBy: 'made up' }, JSON.parse(fs.readFileSync(f, 'utf8'))), null, 3));
        if (process.env.SPOILS && f.includes(process.env.SPOILS)) fs.appendFileSync(f, 'x');
      }
    }
    i += 60 + size + (size % 2);
  }
}
// something else happens at that moment: THEN is {"after":"install ID","write":{"path from the folder": "text"}}
if (process.env.THEN) {
  const then = JSON.parse(process.env.THEN);
  if (uri.endsWith('/' + then.after.split(' ')[0]) && ask.id === then.after.split(' ')[1])
    for (const [f, text] of Object.entries(then.write)) {
      const to = path.join(process.env.CYTV_TEST_ROOT, f);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, text);
    }
}
// as on a C4: the folder of the package stays, empty (LEAVES names a file that stays in it)
if (/dev\\/remove$/.test(uri) && !fail.includes(ask.id))
  for (const d of ['applications', 'packages']) {
    const f = path.join(apps, 'usr/palm', d, ask.id), was = d === 'packages' && fs.existsSync(f);
    fs.rmSync(f, { recursive: true, force: true });
    if (was) fs.mkdirSync(f);
    if (was && process.env.LEAVES) fs.writeFileSync(path.join(f, process.env.LEAVES), 'left');
  }
console.log('{"returnValue": true, "modelName": "TEST", "firmwareVersion": "10.2.2", "sdkVersion": "10.2.0"}');
`,
  0o755
);
for (const n of ['systemctl', 'sleep']) write(path.join(bin, n), '#!/bin/sh\necho "$0 $*" >> "$CALLS.programs"\nexit 0\n', 0o755);
// The service: a file "service" beside the calls with the process and what it answers. $BEHAVES says how it behaves when it is started:
//   ok    answers as the files in place (the usual)       late   the same after ten questions
//   mute  runs and never answers                           none   does not start            stays  the old process cannot be stopped at all
//   hard  the old one ends only with -9                    other  something else answers
write(
  path.join(bin, 'pkill'),
  `#!/bin/sh
echo "$0 $*" >> "$CALLS.programs"
case "$*" in *helper.js*) case "$BEHAVES:$1" in stays:* | hard:-f) ;; *) rm -f "$CALLS.service" ;; esac ;; esac
exit 0
`,
  0o755
);
write(
  path.join(bin, 'pgrep'),
  '#!/bin/sh\ncase "$*" in *helper.js*) [ -f "$CALLS.service" ] && sed -n 1p "$CALLS.service" ;; *) exit 1 ;; esac\n',
  0o755
);
write(
  path.join(bin, 'curl'),
  `#!/bin/sh
[ -f "$CALLS.service" ] || exit 7
wait=$(sed -n 2p "$CALLS.service")
if [ "$wait" = never ]; then exit 28; fi
if [ "$wait" -gt 0 ]; then { sed -n 1p "$CALLS.service"; echo $((wait - 1)); sed -n 3p "$CALLS.service"; } > "$CALLS.s"; mv "$CALLS.s" "$CALLS.service"; exit 28; fi
sed -n 3p "$CALLS.service"
`,
  0o755
);
write(
  path.join(bin, 'start'),
  `#!/bin/sh
echo "$0 $*" >> "$CALLS.programs"
[ ! -f "$CALLS.service" ] || exit 0
D=$CYTV_TEST_ROOT/media/developer/cleanyourtv
v=$(sed -n "s/^const VERSION = '\\(.*\\)';/\\1/p" "$D/helper.js"); b=
grep -q "build: BUILD" "$D/helper.js" && b=",\\"build\\":\\"$(cat "$D/BUILD")\\""
case "$BEHAVES" in none) exit 0 ;; late) w=10 ;; mute) w=never ;; *) w=0 ;; esac
[ "$BEHAVES" = other ] && b=',"build":"0123456"'
{ echo $$; echo $w; echo "{\\"version\\":\\"$v\\"$b}"; } > "$CALLS.service"
`,
  0o755
);
write(path.join(bin, 'mounts'), '');

// ---- Classic as it is preserved, built and set up by its own scripts
const dist = path.join(here, '..', 'target', 'classic-abafb31');
if (!fs.existsSync(dist)) {
  const old = path.join(tmp, 'classic'),
    built = `${dist}.${process.pid}`;
  fs.mkdirSync(old);
  sh('sh', ['-c', `git -C "${root}" archive abafb31 | tar x -C "${old}"`]);
  sh('python3', [path.join(old, 'ipk/build.py'), '--chooser'], { env: { ...process.env, CYTV_DIST: built, CYTV_BUILD: 'abafb31' } });
  try {
    fs.renameSync(built, dist);
  } catch (e) {
    if (!fs.existsSync(dist)) throw e; // another rehearsal was first, with the same files
    fs.rmSync(built, { recursive: true, force: true });
  }
}
const ipk = id =>
  fs
    .readdirSync(dist)
    .filter(n => n.startsWith(id + '_') && n.endsWith('.ipk'))
    .map(n => path.join(dist, n))[0];

/** Classic, Luma and Home Chooser on an empty TV, installed and set up by their own scripts. */
function setUp(R, env) {
  const apps = path.join(R, 'media/developer/apps/usr/palm/applications');
  for (const d of [apps, path.join(R, 'var/lib/webosbrew/init.d')]) fs.mkdirSync(d, { recursive: true });
  write(path.join(R, 'usr/palm/applications/com.webos.app.home/appinfo.json'), '{"id":"com.webos.app.home","type":"flutter"}');
  write(path.join(R, 'etc/starfish-release'), 'made-up TV release 10.2.2 (rehearsal)\n');
  const install = f =>
    sh('luna-send', ['luna://com.webos.appInstallService/dev/install', JSON.stringify({ id: path.basename(f).split('_')[0], ipkUrl: f })], {
      env,
    });
  install(ipk('com.cleanyourtv.manager'));
  install(ipk(CALM));
  sh(
    'sh',
    [
      path.join(R, 'media/developer/apps/usr/palm/services/com.cleanyourtv.manager.service/bootstrap.sh'),
      'install',
      '--no-start',
      '--force',
    ],
    { env }
  );
  for (const id of [LUMA, CHOOSER]) {
    const dir = path.join(root, '..', 'c4-luma-test'),
      real = fs.existsSync(dir) && fs.readdirSync(dir).find(n => n.startsWith(id + '_') && n.endsWith('.ipk'));
    if (real) install(path.join(dir, real));
    else write(path.join(apps, id, 'appinfo.json'), JSON.stringify({ id, version: '1.0.0' }));
  }
  write(path.join(R, 'media/developer/cleanyourtv/DISABLE'), '');
  write(path.join(R, 'var/lib/webosbrew/init.d/homechooser'), '#!/bin/sh\n', 0o755);
}
// Every case starts from the same TV: set up once, then copied. Links that name the folder are made for the copy.
const FRESH = path.join(tmp, 'fresh');
function copied(from, R) {
  fs.cpSync(from, R, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
  const boot = path.join(R, 'var/lib/webosbrew/init.d');
  for (const n of fs.readdirSync(boot)) {
    const f = path.join(boot, n);
    if (!fs.lstatSync(f).isSymbolicLink()) continue;
    const to = fs.readlinkSync(f).replace(/^.*?(?=\/media\/)/, R);
    fs.rmSync(f);
    fs.symlinkSync(to, f);
  }
}

/** For many short cases: of files over 200 KB (pictures, two programs) only the beginning is kept. Names, modes and all scripts stay. */
export const light = { on: false };
function lighten(dir) {
  for (const n of fs.readdirSync(dir)) {
    const f = path.join(dir, n),
      s = fs.lstatSync(f);
    if (s.isDirectory()) lighten(f);
    else if (s.isFile() && s.size > 200000 && !/\.(js|sh|html)$/.test(n)) fs.truncateSync(f, 1000);
  }
}

let count = 0;
/** What the cases before this one left is taken away: each of these TVs has a few hundred MB. */
export function clear(keep = []) {
  for (const n of fs.readdirSync(tmp))
    if (/^tv\d+$/.test(n) && !keep.some(t => t && t.R === path.join(tmp, n)))
      fs.rmSync(path.join(tmp, n), { recursive: true, force: true });
}
/** A TV with Classic, Luma and Home Chooser on it, and the candidate copied to it. Or a copy of another one, as it is now. */
export function tv(candidate, chosen = CALM, from = null) {
  const R = path.join(tmp, 'tv' + ++count),
    T = path.join(R, 'media/developer/calm-trial'),
    D = path.join(R, 'media/developer/cleanyourtv'),
    apps = path.join(R, 'media/developer/apps/usr/palm/applications');
  const env = {
    ...process.env,
    CYTV_TEST_ROOT: R,
    CYTV_BIN: bin,
    CYTV_WAIT: '0',
    CYTV_NO_START: '1',
    CYTV_MOUNTS: path.join(bin, 'mounts'),
    CALLS: path.join(tmp, 'calls' + count),
  };
  env.PATH = `${bin}:${path.dirname(process.execPath)}:${env.PATH}`;
  if (from) copied(from.R, R);
  else if (fs.existsSync(FRESH)) copied(FRESH, R);
  else {
    setUp(R, env);
    if (light.on) lighten(path.join(R, 'media/developer'));
    fs.cpSync(R, FRESH, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
  }
  if (!from) {
    if (chosen) write(path.join(R, 'var/lib/webosbrew/homechooser/home'), chosen + '\n');
    // what a person has: settings, usage, a playlist, a tunnel
    const conf = JSON.parse(fs.readFileSync(path.join(D, 'config.json'), 'utf8'));
    conf.dock = ['made-up.film', 'made-up.music'];
    write(path.join(D, 'config.json'), JSON.stringify(conf, null, 2), 0o600);
    write(path.join(D, 'usage.json'), '{"made-up.film":3}', 0o600);
    write(path.join(D, 'live/list.m3u'), '#EXTM3U\n', 0o600);
    write(path.join(D, 'vpn/home.conf'), 'made up\n', 0o600);
    fs.mkdirSync(T);
    for (const f of fs.readdirSync(candidate))
      if (fs.statSync(path.join(candidate, f)).isFile()) fs.copyFileSync(path.join(candidate, f), path.join(T, f));
  }
  fs.rmSync(env.CALLS, { force: true });
  const t = {
    R,
    T,
    D,
    apps,
    env,
    at: (...p) => path.join(R, ...p),
    /** The same TV with another folder for a trial, and a candidate copied into it. */
    folder(name, candidate) {
      const to = path.join(R, 'media/developer', name);
      fs.mkdirSync(to);
      for (const f of fs.readdirSync(candidate))
        if (fs.statSync(path.join(candidate, f)).isFile()) fs.copyFileSync(path.join(candidate, f), path.join(to, f));
      return { ...t, T: to };
    },
    /** The TV starts: what the start script of the service in init.d starts, and what it says. Programs are only written down, none runs. */
    boot() {
      const init = path.join(R, 'var/lib/webosbrew/init.d'),
        file = n => `${env.CALLS}.boot${n}`;
      for (const n of ['', '.log']) fs.rmSync(file(n), { force: true });
      fs.rmSync(env.CALLS + '.service', { force: true });
      fs.rmSync(path.join(R, 'tmp/cytv-setup.lock'), { force: true }); // /tmp is empty after a start
      const r = sh('/bin/sh', [path.join(init, '10-cleanyourtv-home')], {
        env: {
          ...env,
          CYTV_BIN: `${booting}:${bin}`,
          CYTV_DIR: D,
          CYTV_HOME: path.join(R, 'usr/palm/applications/com.webos.app.home'),
          CYTV_BOOT_LOG: file('.log'),
          CYTV_INITD: init,
          CYTV_RDX: path.join(R, 'tmp/librdx'),
          CYTV_STAMP: path.join(R, 'tmp/rescan.stamp'),
          CYTV_TMP: path.join(R, 'tmp'),
          CYTV_CHOICE: path.join(R, 'var/lib/webosbrew/homechooser/home'),
          CYTV_SERVICE_DIR: path.join(R, 'media/developer/apps/usr/palm/services/com.cleanyourtv.manager.service'),
          CYTV_BOOT_BG: '1',
        },
        may: true,
      });
      const read = n => (fs.existsSync(file(n)) ? fs.readFileSync(file(n), 'utf8') : '');
      // helper and watchdog are started in the background; when nothing comes, that is only known after a while
      for (let i = 0; i < 20 && !/helper[^]*watchdog|watchdog[^]*helper/.test(read('')); i++) sh('/bin/sleep', ['0.05']);
      return { code: r.status, started: read('').split('\n').filter(Boolean).sort().join(), log: read('.log') };
    },
    run(step, more = {}) {
      // never this computer's own /: the script writes where these two say
      if (!R.startsWith(tmp + path.sep) || env.CYTV_TEST_ROOT !== R || !fs.existsSync(path.join(bin, 'luna-send')))
        throw new Error('the made-up TV is not set up');
      const r = sh('sh', [path.join(this.T, 'trial.sh'), ...step.split(' ')], { env: { ...env, ...more }, may: true });
      return { good: r.status === 0, code: r.status, text: r.stdout + r.stderr };
    },
    // null: LG's own, without a file
    choose: id => {
      const f = path.join(R, 'var/lib/webosbrew/homechooser/home');
      if (id === null) fs.rmSync(f, { force: true });
      else write(f, id + '\n');
    },
    chosen: () =>
      fs.existsSync(t.at('var/lib/webosbrew/homechooser/home'))
        ? fs.readFileSync(t.at('var/lib/webosbrew/homechooser/home'), 'utf8').trim()
        : null,
    has: id => fs.existsSync(path.join(apps, id)),
    calls: () => (fs.existsSync(env.CALLS) ? fs.readFileSync(env.CALLS, 'utf8') : ''),
    /** Every file of the TV with its checksum, mode and links, without the trial's own folder. */
    all(skip = /^$/) {
      const out = new Map();
      (function walk(dir) {
        for (const n of fs.readdirSync(dir).sort()) {
          const f = path.join(dir, n),
            name = path.relative(R, f),
            s = fs.lstatSync(f);
          if (/^media\/developer\/calm-trial[^/]*$/.test(name) || skip.test(name)) continue;
          if (s.isDirectory()) walk(f);
          else
            out.set(
              name,
              s.isSymbolicLink()
                ? fs.readlinkSync(f).replace(R, '')
                : (s.mode & 0o777).toString(8) + crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
            );
        }
      })(R);
      return out;
    },
  };
  return t;
}
// what a start of the TV would run: written down, not run
const booting = path.join(tmp, 'booting');
write(
  path.join(booting, 'sh'),
  '#!/bin/sh\ncase "$1" in */watchdog.sh) echo watchdog >> "$CALLS.boot"; exit 0 ;; esac\nexec /bin/sh "$@"\n',
  0o755
);
write(path.join(booting, 'nohup'), '#!/bin/sh\ncase "$*" in *helper.js*) echo helper >> "$CALLS.boot" ;; esac\n', 0o755);
write(path.join(booting, 'mount'), '#!/bin/sh\necho overlay >> "$CALLS.boot"\n', 0o755);
let broken = 0;
/** A folder of programs that go wrong, for CYTV_BIN: {tar: 'shell lines'}; $REAL is the real one. They come before the usual stand-ins. */
export function faulty(programs) {
  const dir = path.join(tmp, 'faulty' + ++broken);
  for (const [name, text] of Object.entries(programs)) {
    const real = [bin, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].map(d => path.join(d, name)).find(f => fs.existsSync(f));
    write(path.join(dir, name), `#!/bin/sh\nREAL=${real}\nHERE=${dir}\n${text}\n`, 0o755);
  }
  return { CYTV_BIN: `${dir}:${bin}` };
}
// "a | b" is one or the other; any other space is one in the arguments
const spaced = pattern =>
  pattern
    .split(' | ')
    .map(p => p.replace(/ /g, '\\ '))
    .join(' | ');
/** Goes wrong at the Nth call whose arguments fit a pattern: "fail" ends with an error, "kill" also ends the script that called it,
 * "after" lets it happen and then ends the script. */
export const nth = (n, pattern, how = 'fail') => `case "$*" in ${spaced(pattern)})
  c=$(($(cat "$HERE/count" 2>/dev/null || echo 0) + 1)); echo $c > "$HERE/count"
  if [ $c = ${n} ]; then ${how === 'after' ? '$REAL "$@"; kill -9 $PPID; exit 0' : how === 'kill' ? 'kill -9 $PPID; exit 1' : 'echo "stand-in: fails" >&2; exit 1'}; fi ;;
esac
exec $REAL "$@"`;
/** The power goes during an update by bootstrap.sh, which chooses its own programs: at the Nth call of one that fits a pattern. */
export function cutUpdate(program, n, pattern, how = 'kill') {
  const more = faulty({
    sh: 'export HERE\ncase "$1" in */bootstrap.sh) exec /bin/sh -c \'. "$HERE/in.sh"; . "$0"\' "$@" ;; esac\nexec $REAL "$@"',
  });
  write(
    path.join(more.CYTV_BIN.split(':')[0], 'in.sh'),
    `${program}() {
  case "$*" in ${spaced(pattern)})
    c=$(($(cat "$HERE/count" 2>/dev/null || echo 0) + 1)); echo $c > "$HERE/count"
    if [ $c = ${n} ]; then ${how === 'after' ? `command ${program} "$@"; ` : ''}kill -9 $PPID $$; /bin/sh -c 'kill -9 $PPID'; fi ;;
  esac
  command ${program} "$@"
}
`
  );
  return more;
}

/** The names of the files that differ between two lists of all(). */
export const differ = (a, b) => [...new Set([...a.keys(), ...b.keys()])].filter(k => a.get(k) !== b.get(k));
