// Desktop only. No user-supplied root or commands. Run with node native/tests/removal.mjs.
// This is a reviewed, redirected copy of one specific uninstaller. Any source
// edit requires another review of paths, shell builtins, redirects and stubs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import net from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const repo = name => fileURLToPath(new URL('../../' + name, import.meta.url));
const require = createRequire(import.meta.url);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const source = fs.readFileSync(new URL('../../uninstall.sh', import.meta.url), 'utf8');
const reviewed = '71378c323c22d39ca84c93043ff429e66cfc30c28a3e103cb7a57989b573d244';
const choice = '/var/lib/webosbrew/homechooser/home';
const last = '/var/luna/preferences/bootd_last_foreground_app_id.json';
const service = '/media/developer/cleanyourtv';
const palm = '/media/developer/apps/usr/palm';
const luma = 'com.ecklf.luma';
const manager = 'com.cleanyourtv.manager';
const classic = 'com.cleanyourtv.calm',
  native = classic + '.native',
  live = 'com.cleanyourtv.live';
const stock = '/usr/palm/applications/com.webos.app.home/appinfo.json';
const NOBODY = 'com.cleanyourtv.none'; // helper/removal.js
const bundled = ['com.cleanyourtv.picker', 'com.cleanyourtv.notify', manager];
const commands = [
  'id',
  'sh',
  'node',
  'pkill',
  'pgrep',
  'luna-send',
  'sleep',
  'reboot',
  'mkdir',
  'rmdir',
  'rm',
  'mv',
  'cp',
  'cat',
  'grep',
  'ln',
  'ls',
  'choose',
];

function redirect(text) {
  assert.equal(sha(text), reviewed, 'unreviewed removal script');
  const body = text
    .replace(/^#.*$/gm, '')
    .replace(/^export PATH=.*$/m, 'export PATH="$BIN"')
    .replace(/\/(media\/developer|var\/lib\/webosbrew|var\/luna|proc|tmp)\b/g, '$ROOT/$1');
  // Even a copy accidentally saved without the test environment must stop.
  return 'set -u\n[ -n "$ROOT" ] && [ -n "$BIN" ] && [ "$PATH" = "$BIN" ] || exit 97\n' + body;
}

// options with a mistake in them: the full stop came with a command copied from an earlier message
const UNKNOWN = ['--keep-config.', '--keepconfig', '-k', ''];
const MOUNTED = 'overlay /usr/palm/applications/com.webos.app.home test';
// What runs on the made-up TV: 'stops' when told to, 'slowly' after a while, 'killed' only by force, 'never', '' does not run.
const TV = {
  asked: 0,
  runs: {
    'cleanyourtv/watchdog.sh': 'stops',
    '10-cleanyourtv-home': '',
    'cleanyourtv/helper.js': 'stops',
    'bootstrap.sh': '',
    '15-cleanyourtv-debloat': '',
    'debloat-stop.sh': '',
    'debloat-undo.sh': '',
    'cleanyourtv/vpn.sh': '',
  },
  debloat: true,
  vpn: true,
  apps: ['com.webos.app.home', ...bundled, luma, classic, native, live, 'org.webosbrew.homechooser'],
  packages: {},
};

// The commands of the script are one small program, linked under each name into the fixture's private command directory. It hands its name
// and arguments to this process and prints the answer. It cannot do anything else, and it is answered only for the folder of a fixture of
// this process, with this process's marker in it. Nothing here starts another process: even the nested shell scripts, bind removal,
// package manager, service stops and reboot are only recorded.
const fixtures = new Map(); // the fixture's folder: the shell that runs the script now, and what is asked before each command
// A removal is stuck when it asks for no command for so long, or when it never ends. How long one takes depends on what else the computer
// does, so a slow one that goes on is not stopped; both are failures with the case, the time and the last command.
const STUCK = Number(process.env.CALM_REMOVAL_STUCK || 30) * 1000,
  ENDLESS = 240000;
const fault = process.env.CALM_REMOVAL_FAULT || ''; // tests/stuck.mjs: hang, wrong, exit
const progress = new Map(); // the fixture's folder: how many commands were asked for, the last one, and when
const shells = new Set(),
  bases = new Set();
const slowest = { took: 0, waited: 0 };
const running = new Map(); // the processes of the script that have not ended, and when each of them started
let started = 0;
const CUT = Symbol('the power went');
function command({ base, name, args, input }) {
  const root = path.join(base, 'root'),
    journal = path.join(base, 'actions');
  const io = { out: '', err: '', code: 0 };
  const { shell, watch } = fixtures.get(base) || {};
  const real = { writeFileSync: fs.writeFileSync, rmSync: fs.rmSync };
  const record = row => fs.appendFileSync(journal, JSON.stringify(row) + '\n');
  const local = file => {
    if (!file || !file.startsWith(root + '/') || path.resolve(file) !== file.replace(/\/$/, '')) throw Error('outside mock');
    return file;
  };
  try {
    if (!shell || fs.readFileSync(root + '/.mock', 'utf8') !== program.marker) throw Error('invalid marker');
    // The power goes: before a command, or in the middle of one that writes. Only the shell of this run is stopped, and the command.
    if (watch) watch();
    const cut = JSON.parse(fs.readFileSync(path.join(path.dirname(journal), 'cut'), 'utf8'));
    const mine = cut && fs.readFileSync(journal, 'utf8').split('\n').length - 1 === cut.at;
    const off = () => {
      shell.kill('SIGKILL');
      throw CUT;
    };
    if (mine && !cut.half) off();
    record({ name, args: args.map(a => a.split(root).join('')) });
    if (mine) {
      const write = fs.writeFileSync,
        unlink = fs.unlinkSync;
      fs.writeFileSync = (file, data, o) => {
        write(file, data.slice(0, data.length / 2), o);
        off();
      };
      fs.rmSync = file => {
        const all = fs.existsSync(file) ? (fs.statSync(file).isDirectory() ? fs.readdirSync(file, { recursive: true }) : ['']) : [];
        const own = all.map(n => path.join(file, n)).filter(f => fs.statSync(f).isFile());
        own.slice(0, Math.ceil(own.length / 2)).forEach(f => unlink(f));
        if (own.length) off();
      };
    }
    const files = args.filter(a => !a.startsWith('-'));
    // what runs on this TV and how it reacts, outside of the tree: see TV
    const state = path.join(path.dirname(journal), 'tv');
    const tv = JSON.parse(fs.readFileSync(state, 'utf8'));
    const keepState = () => fs.writeFileSync(state + '.new', JSON.stringify(tv)) || fs.renameSync(state + '.new', state);
    switch (name) {
      case 'id':
        io.out += '0\n';
        break;
      case 'cat': {
        // of this TV's processes only the uninstallers can be asked for
        const pid = args[0].startsWith(root + '/proc/') && +path.basename(path.dirname(args[0]));
        if (pid === false) io.out += fs.readFileSync(local(args[0]), 'utf8');
        else if (tv.unreadable !== 'proc' && running.has(pid)) io.out += `${pid} (sh) S ${'1 '.repeat(18)}${running.get(pid)} 5 6\n`;
        else io.code = 1;
        break;
      }
      // the locks are in RAM: beside the tree, and gone after a restart
      case 'ln':
      case 'ls': {
        const file = path.join(base, 'locks'),
          links = JSON.parse(fs.readFileSync(file, 'utf8')),
          name = args.at(-1);
        if (path.dirname(name) !== root + '/tmp' || args[0] !== (args.length === 3 ? '-s' : '-ld')) throw Error('unknown link');
        if (args[0] === '-ld' && links[name]) io.out += `lrwxrwxrwx 1 root root 9 Dec 25 10:00 ${name} -> ${links[name]}\n`;
        else if (args[0] === '-ld' || links[name] || tv.unreadable === 'tmp') io.code = 1;
        else fs.writeFileSync(file, JSON.stringify({ ...links, [name]: args[1] }));
        break;
      }
      case 'grep':
        if (args[0] !== '-q' || args.length !== 3) throw Error('unknown grep');
        if (tv.unreadable) io.code = 2;
        else io.code = fs.readFileSync(local(args[2]), 'utf8').includes(args[1]) ? 0 : 1;
        break;
      case 'mkdir':
        fs.mkdirSync(local(files[0]), { recursive: true });
        break;
      case 'rmdir':
        fs.rmdirSync(local(files[0]));
        break;
      case 'rm':
        if (tv.holds && files.some(f => f === root + tv.holds)) {
          // rm says so and goes on. It can have deleted all but one file
          if (tv.leaves)
            for (const n of fs.readdirSync(files[0])) if (n !== tv.leaves) fs.rmSync(path.join(files[0], n), { recursive: true });
          break;
        }
        for (const file of files) fs.rmSync(local(file), { recursive: args[0].includes('r'), force: true });
        break;
      case 'cp':
      case 'mv': {
        const dest = local(files.pop());
        const into = fs.existsSync(dest) && fs.statSync(dest).isDirectory();
        for (const file of files) {
          const from = local(file);
          const to = into ? local(path.join(dest, path.basename(from))) : dest;
          if (name === 'cp') fs.cpSync(from, to, { recursive: args[0].includes('R') });
          else fs.renameSync(from, to);
        }
        break;
      }
      case 'node': {
        if (!fs.existsSync(local(args[0]))) throw Error('no such program');
        if (args[1] === 'check-removal') {
          const issue = require(repo('helper/home.js')).removalIssue(
            root + choice,
            root + '/media/developer/apps/usr/palm/applications',
            root + '/usr/palm/applications'
          );
          if (issue) {
            io.err += issue + '\n';
            io.code = 1;
          } else io.out += 'ready\n';
        } else if (path.basename(args[0]) === 'retain.js') {
          // the real copying, on the disposable folder. The fixture says which copy finds no space
          const nth = fs.readFileSync(journal, 'utf8').split('retain.js').length - 1;
          const full = fs.readFileSync(path.join(path.dirname(journal), 'full'), 'utf8').split(',');
          const write = fs.writeFileSync;
          if (full.includes(String(nth)))
            fs.writeFileSync = (file, data, o) => {
              if (!String(file).endsWith('.jpg')) return write(file, data, o);
              write(file, 'ha', o);
              throw Object.assign(Error('no space'), { code: 'ENOSPC' });
            };
          // one change on the disk of one of these runs goes wrong, or the power goes at it (tools/test/faults.js)
          const disk = JSON.parse(fs.readFileSync(path.join(path.dirname(journal), 'disk'), 'utf8'));
          const hit = disk && disk.call === nth;
          const kept = require(repo('helper/retain.js')),
            finish = args[1] === 'finish',
            folder = path.dirname(local(args[0]));
          const r = require(repo('tools/test/faults.js')).during(
            () => (finish ? kept.finish(folder) : kept.keep(folder)),
            hit ? disk.at : 0,
            hit ? disk.how : ''
          );
          fs.writeFileSync = write;
          fs.appendFileSync(path.join(path.dirname(journal), 'changes'), nth + ' ' + r.changes.length + '\n');
          if (r.cut) off();
          if (r.error) {
            io.err += 'not kept: ' + (r.error.code || r.error.message) + '\n';
            io.code = 1;
          } else io.out += finish ? 'finished\n' : 'kept\n';
        } else if (path.basename(args[0]) === 'jtool.js' && args[1] === 'rmbind' && args.length === 2) {
          // the real program, with a process of its own that has only what it uses
          const own = {
            argv: ['node', args[0], 'rmbind', root + binds],
            exit: code => {
              throw { exit: code };
            },
          };
          const print = text => (io.err += text + '\n');
          try {
            new Function('require', 'process', 'console', jtool)(require, own, { error: print, log: print });
          } catch (e) {
            if (e?.exit === undefined) throw e;
            io.code = e.exit;
          }
        } else if (path.basename(args[0]) === 'removal.js' && args[1] === 'app' && args.length === 3) {
          io.out += require(repo('helper/removal.js')).appState(input, args[2], root + palm + '/applications') + '\n';
        } else if (path.basename(args[0]) === 'removal.js' && args[1] === 'clean' && args.length === 2) {
          // the real deleting. The fixture says at which change the disk fails or the power goes
          const { clean } = JSON.parse(fs.readFileSync(path.join(base, 'disk'), 'utf8')) || {};
          const removal = require(repo('helper/removal.js'));
          const r = require(repo('tools/test/faults.js')).during(
            () => removal.clean(path.dirname(local(args[0]))),
            clean?.at || 0,
            clean?.how || ''
          );
          fs.writeFileSync(path.join(base, 'changes'), 'clean ' + r.changes.length + '\n');
          if (r.cut) off();
          if (r.error || r.value.length) {
            io.err += r.error ? r.error.message + '\n' : 'still there, and it can hold private data: ' + r.value.join(', ') + '\n';
            io.code = 1;
          } else io.out += 'clean\n';
        } else if (path.basename(args[0]) === 'removal.js' && args[1] === 'reply' && args.length === 2) {
          io.out += require(repo('helper/removal.js')).removeReply(input) + '\n';
        } else if (path.basename(args[0]) === 'removal.js' && args[1] === 'last-app' && args.length === 2) {
          // the real change of the preference, in the disposable tree
          const at = root + '/var/luna/preferences/bootd_last_foreground_app_id.json';
          if (fs.existsSync(path.join(path.dirname(journal), 'no-preference'))) {
            io.err += 'EIO\n';
            io.code = 1;
          } else io.out += require(repo('helper/removal.js')).lastApp(at) + '\n';
        } else throw Error('unknown node command');
        break;
      }
      case 'sh': {
        // the scripts themselves have their own tests. Here only what is left after them
        const what = [path.basename(local(args[0])), ...args.slice(1)].join(' ');
        if (!fs.existsSync(args[0])) io.code = 127;
        else if (what === 'debloat-undo.sh') tv.debloat = tv.stays === 'debloat';
        else if (what === 'debloat-undo.sh check') {
          if (tv.back && --tv.back === 0) tv.debloat = true; // something applied it again
          io.code = tv.debloat ? 1 : 0;
        } else if (what === 'vpn.sh down') tv.vpn = tv.stays === 'vpn';
        else if (what === 'vpn.sh status')
          io.out += tv.vpn ? 'process=0 tunnel=0 routes=0 kill=1\n' : 'process=0 tunnel=0 routes=0 kill=0\n';
        else if (what === 'undo-home.sh temp')
          tv.stays === 'home' || fs.writeFileSync(local(root + '/proc/mounts'), 'proc /proc proc rw 0 0\n');
        else if (what !== 'rescan-home.sh restore') throw Error('unknown script');
        keepState();
        break;
      }
      case 'pgrep': {
        const programs = args[1].split('|').map(p => p.replace(/\[(.)\]/, '$1'));
        if (args[0] !== '-f' || args.length !== 2 || programs.some(p => tv.runs[p] === undefined)) throw Error('unknown pgrep');
        tv.asked++;
        if (tv.start && tv.asked === tv.start.asked) tv.runs[tv.start.program] = 'stops';
        // one that was told to stop and takes its time
        for (const p of programs) if (/^\d+$/.test(tv.runs[p])) tv.runs[p] = tv.runs[p] > 0 ? String(tv.runs[p] - 1) : '';
        io.code = tv.unreadable === 'pgrep' ? 2 : programs.some(p => tv.runs[p]) ? 0 : 1;
        keepState();
        break;
      }
      case 'choose':
        fs.writeFileSync(local(root + choice), args[0]);
        break;
      case 'pkill': {
        const hard = args[0] === '-9',
          program = args.at(-1).replace(/\[(.)\]/, '$1'),
          how = tv.runs[program];
        if (args.length !== (hard ? 3 : 2) || args.at(-2) !== '-f' || !how) throw Error('unknown pkill');
        if (how === 'stops' || (hard && how === 'killed')) tv.runs[program] = '';
        else if (how === 'slowly') tv.runs[program] = '4';
        // the watchdog brings the service back as long as it runs
        if (program.endsWith('helper.js') && tv.runs['cleanyourtv/watchdog.sh']) tv.runs[program] = 'stops';
        keepState();
        // the service writes a last time when it is told to stop
        const edit = path.join(path.dirname(journal), 'edit');
        if (/helper\.js$/.test(args.at(-1)) && fs.existsSync(edit))
          fs.writeFileSync(local(root + '/media/developer/cleanyourtv/usage.json'), fs.readFileSync(edit));
        break;
      }
      case 'luna-send': {
        // the app manager and the installer of this TV. How it answers about an app, and what it does, is in tv.packages
        const uri = args.find(a => a.startsWith('luna://')) || '',
          ask = JSON.parse(args.at(-1)),
          say = reply => (io.out += JSON.stringify(reply, null, 1) + '\n');
        const gone = id => (tv.apps = tv.apps.filter(a => a !== id));
        const files = id => {
          const own = [id, ...(id === manager ? bundled : [])].map(n => palm + '/applications/' + n);
          for (const d of [...own, palm + '/packages/' + id, ...(id === manager ? [palm + '/services/' + id + '.service'] : [])])
            fs.rmSync(local(root + d), { recursive: true, force: true });
        };
        if (uri.endsWith('/listApps')) {
          if (tv.late && --tv.late.after === 0) files(tv.late.id), gone(tv.late.id);
          if (tv.list === 'silent' || (tv.mute && tv.mute--)) {
            keepState();
            break;
          }
          if (tv.list === 'cut off') io.out += '{"returnValue": true, "apps": [{"id": "com.webos.app.home"}, {"id"';
          else if (tv.list === 'refused') say({ returnValue: false, errorText: 'busy' });
          else say({ returnValue: true, apps: tv.list === 'empty' ? [] : tv.apps.map(id => ({ id })) });
          keepState();
        } else if (uri.endsWith('/getAppInfo')) {
          // info: what it says instead, to which apps, and whether only after it was asked to remove one
          const { text, to, after } = tv.info === 'silent' ? { text: '' } : tv.info || {};
          if (text !== undefined && (!to || to.includes(ask.id)) && (!after || tv.requested)) {
            if (text) say({ returnValue: false, errorCode: -1, errorText: text });
          } else if (tv.apps.includes(ask.id)) say({ returnValue: true, appInfo: { id: ask.id } });
          else say({ returnValue: false, errorCode: '-1', errorText: ask.id + ' not found' });
        } else if (uri.endsWith('/dev/remove')) {
          if (fs.existsSync(root + palm + '/packages/' + ask.id)) tv.requested = true;
          const { id } = ask,
            how = fs.existsSync(root + palm + '/packages/' + id) ? tv.packages[id] || 'removes' : 'refuses';
          if (['removes', 'loses the answer', 'answers half'].includes(how)) files(id), gone(id);
          if (how === 'forgets it') gone(id);
          if (how === 'deletes the files') files(id);
          if (how === 'takes its time') tv.late = { id, after: 4 };
          if (how === 'refuses') say({ returnValue: false, errorCode: -5, errorText: 'not removable' });
          else if (how === 'answers half') io.out += '{"returnValue": tr';
          else if (!/silent|loses/.test(how)) say({ returnValue: true });
          keepState();
        } else if (!/closeByAppId$|createToast$/.test(uri)) throw Error('unknown call');
        break;
      }
      case 'sleep':
      case 'reboot':
        break;
      default:
        throw Error('unrecognised mock command');
    }
  } catch (e) {
    if (e === CUT) return null;
    record({ failed: name, reason: e.code || e.message });
    io.code = 96;
  } finally {
    Object.assign(fs, real);
  }
  return io;
}

const jtool = fs.readFileSync(repo('scripts/jtool.js'), 'utf8').replace(/^#!.*/, '');
const program = await (async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'calm-removal-')));
  const file = path.join(dir, 'command'),
    socket = path.join(dir, 'socket');
  const body = `#!/usr/bin/perl
use strict; use Socket;
my ($base, $name) = $0 =~ m{^(/.+)/bin/([a-z-]+)$} or exit 98;
my $in = '';
if ($name eq 'node' && @ARGV > 1 && $ARGV[1] =~ /^(app|reply)$/) { local $/; $in = <STDIN>; }
my $s;
socket($s, PF_UNIX, SOCK_STREAM, 0) && connect($s, sockaddr_un('${socket}')) or exit 98;
my $ask = join("\\0", $base, $name, scalar(@ARGV), @ARGV, $in);
syswrite($s, $ask) == length($ask) or exit 98;
shutdown($s, 1);
my $answer = do { local $/; <$s> };
my ($code, $out, $err) = split /\\0/, $answer // '', -1;
exit 98 unless defined $err;
print STDOUT $out; print STDERR $err; exit $code;
`;
  fs.writeFileSync(file, body, { mode: 0o700 });
  const server = net.createServer({ allowHalfOpen: true }, s => {
    const got = [];
    s.on('error', () => {});
    s.on('data', d => got.push(d));
    s.on('end', async () => {
      const [base, name, count, ...rest] = Buffer.concat(got).toString().split('\0');
      const steps = progress.get(base);
      if (steps) {
        const now = performance.now();
        slowest.waited = Math.max(slowest.waited, now - steps.at);
        Object.assign(steps, { asked: steps.asked + 1, last: name, at: now });
      }
      if (fault === 'hang' && steps?.asked === 40) return; // never answered
      await fixtures.get(base)?.hold?.(name);
      const io = commands.includes(name) && command({ base, name, args: rest.slice(0, +count), input: rest[+count] });
      if (io) s.end([io.code, io.out, io.err].join('\0'));
      else s.destroy();
    });
  });
  await new Promise(done => server.listen(socket, done));
  server.unref();
  // Also after a failure or an interruption: no shell goes on and nothing stays in the temporary folder
  const end = () => {
    server.close();
    for (const shell of shells) shell.kill('SIGKILL');
    for (const d of [dir, ...bases]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 });
  };
  process.on('exit', end);
  return { marker: randomUUID(), body, file, end };
})();

function fixture() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'calm-removal-')));
  bases.add(base);
  const root = path.join(base, 'root'),
    bin = path.join(base, 'bin'),
    journal = path.join(base, 'actions');
  const marker = program.marker;
  const put = (name, text = 'test') => {
    assert.ok(name.startsWith('/') && path.resolve(root + name) === root + name);
    fs.mkdirSync(path.dirname(root + name), { recursive: true });
    fs.writeFileSync(root + name, text, { mode: 0o600 });
  };
  put('/.mock', marker);
  const identity = fs.statSync(root);
  const check = requested => {
    assert.ok(requested && requested === root && root !== '/' && /^[-a-zA-Z0-9_./]+$/.test(root), 'unexpected mock root');
    assert.equal(fs.realpathSync(requested), root, 'aliased mock root');
    const st = fs.lstatSync(root);
    assert.ok(st.isDirectory() && st.dev === identity.dev && st.ino === identity.ino, 'replaced mock root');
    const tree = new Map();
    function walk(dir) {
      for (const name of fs.readdirSync(dir)) {
        const file = path.join(dir, name),
          stat = fs.lstatSync(file);
        if (stat.isDirectory()) walk(file);
        else {
          assert.ok(stat.isFile() && stat.nlink === 1, 'unsafe mock entry');
          tree.set(file.slice(root.length), { hash: sha(fs.readFileSync(file)), mode: stat.mode & 0o777 });
        }
      }
    }
    walk(root);
    assert.equal(tree.get('/.mock')?.hash, sha(marker), 'invalid mock marker');
    return tree;
  };
  fs.mkdirSync(bin, { mode: 0o700 });
  fs.writeFileSync(journal, '');
  fs.writeFileSync(path.join(base, 'full'), '');
  fs.writeFileSync(path.join(base, 'locks'), '{}');
  const tv = change => fs.writeFileSync(path.join(base, 'tv'), JSON.stringify({ ...TV, ...change, runs: { ...TV.runs, ...change.runs } }));
  tv({});
  // The TV starts again: only the folders of apps count, and our parts run when their boot script is still there
  const restart = () => {
    const there = name => fs.existsSync(root + name);
    const on = there('/var/lib/webosbrew/init.d/10-cleanyourtv-home') && there(service + '/uninstall.sh');
    tv({
      runs: on ? {} : { 'cleanyourtv/watchdog.sh': '', 'cleanyourtv/helper.js': '' },
      debloat: on,
      vpn: on,
      apps: TV.apps.filter(id => id === 'com.webos.app.home' || there(palm + '/applications/' + id)),
    });
    put('/proc/mounts', on ? MOUNTED : 'proc /proc proc rw 0 0');
    fs.writeFileSync(path.join(base, 'locks'), '{}');
  };
  fs.writeFileSync(path.join(base, 'cut'), 'null');
  fs.writeFileSync(path.join(base, 'disk'), 'null');
  for (const name of commands) fs.linkSync(program.file, path.join(bin, name));
  const execute = (input, args, hooks = () => {}) =>
    new Promise((done, fail) => {
      const begun = performance.now();
      if (!progress.has(base)) progress.set(base, { asked: 0, last: 'none', at: begun });
      const steps = progress.get(base);
      steps.at = begun;
      const shell = spawn('/bin/sh', ['-s', '--', ...args], { cwd: root, env: { PATH: bin, BIN: bin, ROOT: root } });
      running.set(shell.pid, ++started);
      shells.add(shell);
      let stopped = '';
      const look = setInterval(() => {
        const now = performance.now(),
          waited = now - steps.at;
        if (waited > STUCK) stopped = 'no command for ' + STUCK / 1000 + ' s';
        else if (now - begun > ENDLESS) stopped = 'no end after ' + ENDLESS / 1000 + ' s';
        else return;
        clearInterval(look);
        shell.kill('SIGKILL');
      }, 500);
      hooks(shell);
      let stderr = '';
      shell.stderr.setEncoding('utf8').on('data', d => (stderr += d));
      shell.stdout.resume();
      shell.stdin.on('error', () => {}); // stopped before it read all
      shell.stdin.end(input);
      shell.on('error', fail);
      shell.on('close', (status, signal) => {
        clearInterval(look);
        running.delete(shell.pid);
        shells.delete(shell);
        const took = performance.now() - begun;
        slowest.took = Math.max(slowest.took, took);
        const how = `${stopped ? 'STOPPED, ' + stopped : 'ended'}: exit ${status}, signal ${signal}, ${(took / 1000).toFixed(1)} s, ${steps.asked} commands, the last one ${steps.last}`;
        // a cut of the power ends with SIGKILL as well: what was stopped here never counts as one
        if (stopped) return fail(Error(how));
        done({ status, signal, stderr, how });
      });
    });
  // A second uninstaller while the first one waits before one of its commands. What it asked for is taken out of the journal again
  const second = async args => {
    const own = fixtures.get(base),
      before = fs.readFileSync(journal, 'utf8'),
      tree = JSON.stringify([...check(root)]);
    fixtures.set(base, { ...own, hold: null, watch: null });
    const r = await execute(redirect(source), args);
    fixtures.set(base, own);
    const asked = fs.readFileSync(journal, 'utf8').slice(before.length).trim().split('\n');
    fs.writeFileSync(journal, before);
    return { ...r, names: asked.map(l => JSON.parse(l).name), same: JSON.stringify([...check(root)]) === tree };
  };
  const run = async (
    requested,
    args = [],
    { probe = false, refused = null, says = null, cut = null, disk = null, watch = null, hold = null } = {}
  ) => {
    fs.writeFileSync(journal, '');
    fs.writeFileSync(path.join(base, 'cut'), JSON.stringify(cut));
    fs.writeFileSync(path.join(base, 'disk'), JSON.stringify(disk));
    fs.writeFileSync(path.join(base, 'changes'), '');
    const before = check(requested);
    assert.ok(
      args.every(a => ['--keep-config', '--no-reboot', ...UNKNOWN].includes(a)),
      'unexpected argument'
    );
    for (const name of commands) assert.equal(sha(fs.readFileSync(path.join(bin, name))), sha(program.body));
    const input = probe ? 'choose com.ecklf.luma\n' : redirect(source);
    const hooks = shell =>
      fixtures.set(base, {
        shell,
        hold,
        watch: watch && (() => watch(check(root), JSON.parse(fs.readFileSync(path.join(base, 'tv'), 'utf8')))),
      });
    const result = await execute(input, args, hooks);
    fixtures.delete(base);
    const after = check(requested);
    const actions = fs
      .readFileSync(journal, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l));
    // a command that had nothing to write or remove is not stopped in the middle
    if ((cut && !(cut.half && result.status === 0)) || (disk && /before|after/.test(disk.how || disk.clean?.how))) {
      assert.equal(result.signal, 'SIGKILL', 'the power did not go. It ' + result.how);
      assert.deepEqual(
        actions.filter(a => a.failed),
        []
      );
      return { before, after, actions };
    }
    assert.equal(result.status, refused ? 1 : 0, `it ${result.how}\n${result.stderr}`);
    if (refused || says) assert.match(result.stderr, refused || says);
    else assert.equal(result.stderr, '');
    if (refused && !args.some(a => UNKNOWN.includes(a))) {
      // the command to repeat has its options, stands alone on its line, and what is wrong is shown on the TV
      const lines = result.stderr.trimEnd().split('\n'),
        message = lines.findLast(l => l.startsWith('[cleanyourtv] '));
      if (message.endsWith(':')) assert.equal(lines.at(-1), ['sh', root + service + '/uninstall.sh', ...args].join(' '));
      else assert.equal(lines.at(-1), message);
      const toast = actions.at(-1);
      assert.ok(toast.name === 'luna-send' && toast.args.at(-2).endsWith('/createToast'), 'shown on the TV');
      assert.match(toast.args.at(-1), message.includes('NOT FINISHED') ? /the removal is not finished/ : /nothing was removed/);
    }
    assert.deepEqual(
      actions.filter(a => a.failed),
      []
    );
    return { before, after, actions };
  };
  const dispose = () => {
    fs.rmSync(base, { recursive: true, force: true });
    bases.delete(base);
    progress.delete(base);
  };
  return { root, base, put, run, second, journal, tv, restart, dispose };
}

async function guards() {
  const f = fixture();
  try {
    for (const bad of [undefined, '', '/', '.', process.cwd(), f.base, f.root + '/..', f.root + '-other']) {
      await assert.rejects(f.run(bad), /unexpected mock root/);
    }
    await assert.rejects(f.run(f.root, ['--root=/']), /unexpected argument/);
    assert.throws(() => redirect(source + '\nexit 0\n'), /unreviewed/);
    fs.symlinkSync(f.base, f.root + '/alias');
    await assert.rejects(f.run(f.root), /unsafe mock entry/);
    fs.unlinkSync(f.root + '/alias');
    fs.linkSync(f.journal, f.root + '/hardlink');
    await assert.rejects(f.run(f.root), /unsafe mock entry/);
    fs.unlinkSync(f.root + '/hardlink');
    fs.renameSync(f.root, f.base + '/original');
    fs.mkdirSync(f.root);
    await assert.rejects(f.run(f.root), /replaced mock root/);
    fs.rmdirSync(f.root);
    fs.renameSync(f.base + '/original', f.root);
    f.put('/.mock', 'wrong');
    await assert.rejects(f.run(f.root), /invalid mock marker/);
    assert.equal(fs.statSync(f.journal).size, 0);
    console.log('ok   unsafe roots, links, altered source and marker rejected before any command');
  } finally {
    f.dispose();
  }
}

async function chooserProbe() {
  const f = fixture();
  try {
    f.put(choice, 'com.webos.app.home');
    const { actions, before, after } = await f.run(f.root, [], { probe: true });
    assert.deepEqual(actions, [{ name: 'choose', args: [luma] }]);
    assert.notDeepEqual(before.get(choice), after.get(choice));
    assert.equal(after.get(choice).hash, sha(luma));
    console.log('ok   chooser writes are confined to the disposable tree and recorded');
  } finally {
    f.dispose();
  }
}

const LOCKED = ['cat', 'ln', 'ls']; // what taking the lock asks for
async function preflight() {
  for (const selected of [manager, bundled[0], '../escape', 'missing', 'mismatched', 'no-stock']) {
    const f = fixture();
    try {
      f.put(choice, selected);
      if (selected !== 'no-stock') f.put(stock, JSON.stringify({ id: 'com.webos.app.home' }));
      if (!['../escape', 'missing'].includes(selected))
        f.put(palm + '/applications/' + selected + '/appinfo.json', JSON.stringify({ id: selected === 'mismatched' ? luma : selected }));
      f.put(service + '/home.js');
      f.put(service + '/config.json');
      f.put('/var/lib/webosbrew/init.d/10-cleanyourtv-home');
      const { before, after, actions } = await f.run(f.root, [], { refused: /Nothing was removed: the Home is not verified/ });
      assert.deepEqual(before, after);
      assert.deepEqual(
        actions.map(a => a.name),
        ['id', ...LOCKED, 'pgrep', 'node', 'luna-send']
      );
    } finally {
      f.dispose();
    }
  }
  for (const wrong of UNKNOWN) {
    const f = fixture();
    try {
      fill(f, native);
      const { before, after, actions } = await f.run(f.root, ['--no-reboot', wrong], { refused: /Nothing was removed: the options are/ });
      assert.deepEqual(before, after);
      assert.deepEqual(
        actions.map(a => a.name),
        ['id']
      );
    } finally {
      f.dispose();
    }
  }
  console.log('ok   no changes or removal calls for an invalid, missing or manager-owned Home, or an unknown option');
}
// what --keep-config keeps besides config.json, and what never stays (helper/retain.js, tools/test/retain.test.js)
const KEPT = [
  'usage.json',
  'native/profile.json',
  'native/actions.json',
  'native/copies/1777809600000.json',
  'native/pictures/0123456789abcdef.jpg',
];
const PRIVATE = ['native/guest.json', 'native/calendar.json', 'native/widgets-cache.json', 'phone/key.pem', 'live/playlist', 'vpn/a.conf'];
const binds = '/home/root/.config/lginputhook/keybinds.json';
const independent = [luma, classic, native, live, 'org.webosbrew.homechooser'];
const foreign = { 399: { command: 'luna-send com.cleanyourtv.calm' }, 400: { command: 'sh /home/root/own.sh' } };
/** A TV with everything on it. */
function fill(f, selected) {
  if (selected) f.put(choice, selected + '\n');
  f.put(stock, JSON.stringify({ id: 'com.webos.app.home' }));
  for (const id of independent) {
    f.put(palm + '/applications/' + id + '/appinfo.json', JSON.stringify({ id, version: '0.9.1' }));
    f.put(palm + '/packages/' + id + '/sentinel', id);
    f.put('/media/developer/apps/usr/palm/applications/' + id + '/private-data', id + '-fixture');
  }
  f.put(last, JSON.stringify({ lastAppId: manager, since: 1 }));
  f.put('/proc/mounts', MOUNTED);
  for (const name of ['10-cleanyourtv-home', '15-cleanyourtv-debloat']) f.put('/var/lib/webosbrew/init.d/' + name);
  for (const name of PRIVATE) f.put(service + '/' + name, 'made-up-secret');
  for (const name of KEPT) f.put(service + '/' + name, name.endsWith('.json') ? '{}' : 'test');
  f.put(service + '/config.json', JSON.stringify({ dock: [], notifyApi: { token: 'made-up-secret' } }));
  for (const name of ['debloat-undo.sh', 'vpn.sh', 'locale-ui.restore', 'undo-home.sh', 'jtool.js']) f.put(service + '/' + name);
  f.put(palm + '/services/' + manager + '.service/fixture');
  for (const id of bundled) f.put(palm + '/applications/' + id + '/fixture');
  f.put(palm + '/packages/' + manager + '/fixture');
  for (const name of ['home.js', 'removal.js', 'retain.js', 'uninstall.sh']) f.put(service + '/' + name);
  const ours = { 241: { command: `sh ${service}/inputkey.sh` }, 398: { command: `sh ${service}/appkey.sh ${luma}` } };
  f.put(binds, JSON.stringify({ ...ours, ...foreign }));
}
async function exercise(keep, reboot, selected, full = '') {
  const f = fixture();
  fs.writeFileSync(path.join(f.base, 'full'), full);
  try {
    fill(f, selected);
    const flags = [];
    if (keep) flags.push('--keep-config');
    if (!reboot) flags.push('--no-reboot');
    if (full.startsWith('1')) {
      const { before, after, actions } = await f.run(f.root, flags, { refused: /Nothing was removed/ });
      assert.deepEqual(before, after);
      assert.deepEqual(
        actions.map(a => a.name),
        ['id', ...LOCKED, 'pgrep', 'node', 'node', 'luna-send']
      );
      return console.log('ok   no room for the settings: nothing is removed');
    }
    const { before, after, actions } = await f.run(f.root, flags);
    const calls = name => actions.filter(a => a.name === name).map(a => a.args.join(' '));
    assert.deepEqual(calls('pkill'), ['-f [c]leanyourtv/watchdog.sh', '-f [c]leanyourtv/helper.js']);
    const order = actions.map(a => [a.name, ...a.args].join(' '));
    const at = part => order.findIndex(s => s.includes(part));
    assert.ok(at('watchdog.sh') < at('pkill -f [c]leanyourtv/helper.js'), 'the watchdog first');
    for (const later of ['debloat-undo.sh', 'vpn.sh down', 'rmbind']) assert.ok(at('pkill -f [c]leanyourtv/helper.js') < at(later), later);
    assert.equal(calls('luna-send').filter(s => s.includes('/closeByAppId')).length, 3);
    const targets = actions
      .filter(a => a.name === 'luna-send' && a.args.join(' ').includes('/dev/remove'))
      .map(a => JSON.parse(a.args.at(-1)).id);
    assert.deepEqual(targets, bundled);
    assert.equal(calls('node').filter(s => s.endsWith('check-removal')).length, 5);
    for (const id of independent) {
      assert.ok(!calls('luna-send').some(s => s.includes('"' + id + '"')));
      for (const [name, entry] of before) if (name.includes('/' + id + '/')) assert.deepEqual(after.get(name), entry);
    }
    assert.equal(calls('reboot').length, reboot ? 1 : 0);
    assert.ok(calls('node').some(s => s.endsWith('jtool.js rmbind')));
    assert.ok(![...after.keys()].some(n => n.includes('/init.d/')), 'the boot scripts are gone');
    assert.ok(
      calls('sh').some(s => s.endsWith('rescan-home.sh restore')),
      'the language goes back'
    );
    assert.equal(calls('node').filter(s => s.endsWith('removal.js last-app')).length, 2);
    const state = JSON.parse(fs.readFileSync(path.join(f.base, 'tv'), 'utf8'));
    assert.deepEqual([state.debloat, state.vpn, Object.values(state.runs).join('')], [false, false, '']);
    assert.ok(calls('sh').some(s => s.endsWith('vpn.sh down')));
    assert.equal(
      calls('sh').some(s => s.endsWith('undo-home.sh temp')),
      !reboot
    );
    assert.deepEqual(calls('rm'), [
      '-f /var/lib/webosbrew/init.d/10-cleanyourtv-home /var/lib/webosbrew/init.d/15-cleanyourtv-debloat',
      ...[
        'applications/' + manager,
        'packages/' + manager,
        ...bundled.slice(0, 2).map(id => 'applications/' + id),
        'services/' + manager + '.service',
      ].map(n => '-rf ' + palm + '/' + n),
      ...(keep ? [] : ['-rf ' + service]),
    ]);
    assert.deepEqual(calls('mv'), []);
    assert.deepEqual(
      calls('node')
        .filter(s => s.includes('retain.js'))
        .map(s => s.slice(service.length + 1)),
      keep ? ['retain.js', 'retain.js', 'retain.js finish'] : []
    );
    assert.deepEqual(JSON.parse(fs.readFileSync(f.root + binds, 'utf8')), foreign);
    assert.deepEqual(after.get(choice), before.get(choice));
    assert.equal(after.get(last).hash, sha('{"lastAppId":"com.webos.app.home","since":1}'));
    for (const file of KEPT) assert.deepEqual(after.get(service + '/' + file), keep ? before.get(service + '/' + file) : undefined);
    const left = [...after.keys()].filter(k => k.startsWith(service)).sort();
    assert.deepEqual(left, keep ? [...KEPT, 'config.json'].map(n => service + '/' + n).sort() : []);
    if (keep) assert.deepEqual(JSON.parse(fs.readFileSync(f.root + service + '/config.json', 'utf8')), { dock: [] });
    assert.ok(![...after.keys()].some(k => k.startsWith(palm + '/') && k.includes(manager)));
    console.log(
      'ok   captured service, bind, package, preference, file and power actions',
      flags.join(' ') || '(default)',
      full && 'no room the second time, and nothing changed since the first copy'
    );
  } finally {
    f.dispose();
  }
}

// One removal at a time. A second uninstaller at every step of the first one, with each option, says so and does nothing, and the first one
// ends as if it had been alone. One that was killed holds nobody up.
async function twice({ keep, reboot }) {
  const flags = [...(keep ? ['--keep-config'] : []), ...(reboot ? [] : ['--no-reboot'])];
  const files = f => JSON.stringify([...walkFiles(f.root)]);
  const walkFiles = dir =>
    fs
      .readdirSync(dir, { recursive: true })
      .filter(n => fs.statSync(path.join(dir, n)).isFile() && n !== '.mock')
      .map(n => [n, sha(fs.readFileSync(path.join(dir, n)))]);
  const alone = fixture(),
    f = fixture();
  let tries = 0;
  try {
    fill(alone, native);
    fill(f, native);
    const calm = await alone.run(alone.root, flags);
    let locked = false;
    const { actions } = await f.run(f.root, flags, {
      hold: async name => {
        if (name === 'ls') locked = true;
        else if (locked) {
          const other = [[], ['--keep-config'], ['--no-reboot']][tries++ % 3];
          const r = await f.second(other);
          assert.equal(r.status, 1);
          assert.equal(r.stderr, '[cleanyourtv] A removal is already running. This one did nothing.\n');
          assert.deepEqual(r.names, ['id', ...LOCKED, 'cat'], 'it only looked, and shows nothing on the TV');
          assert.ok(r.same);
        }
      },
    });
    assert.deepEqual(
      actions.map(a => a.name),
      calm.actions.map(a => a.name)
    );
    assert.equal(actions.filter(a => a.name === 'reboot').length, reboot ? 1 : 0);
    assert.equal(files(f), files(alone));
    assert.ok(tries > 40);
  } finally {
    alone.dispose();
    f.dispose();
  }
  // killed, and the TV was not restarted; its number may belong to another process now
  const steps = tries;
  for (const [at, again] of [
    [5, false],
    [steps >> 1, false],
    [steps - 8, true],
  ]) {
    const g = fixture();
    try {
      fill(g, native);
      await g.run(g.root, flags, { cut: { at } });
      const locks = JSON.parse(fs.readFileSync(path.join(g.base, 'locks'), 'utf8'));
      assert.equal(Object.keys(locks).length, 1);
      const pid = parseInt(Object.values(locks)[0]);
      if (again) running.set(pid, ++started);
      const r = await g.run(g.root, flags);
      running.delete(pid);
      assert.equal(r.actions.filter(a => a.name === 'reboot').length, reboot ? 1 : 0, 'after ' + at);
      assert.ok(![...r.after.keys()].some(n => n.includes(manager)));
      tries++;
    } finally {
      g.dispose();
    }
  }
  // nobody can tell who is running
  for (const unreadable of ['proc', 'tmp']) {
    const g = fixture();
    try {
      fill(g, native);
      g.tv({ unreadable });
      const { before, after } = await g.run(g.root, flags, {
        refused: /Nothing was removed: (\S*\/proc cannot be read|it cannot be told whether another)/,
      });
      assert.deepEqual(after, before);
      tries++;
    } finally {
      g.dispose();
    }
  }
  return tries;
}

// What the TV opens after a restart: another app's entry stays byte for byte, and one of ours that cannot be changed stops the removal.
async function preferences() {
  const texts = [native, classic, live, luma, 'com.cleanyourtv.other'].map(id => JSON.stringify({ since: 1, lastAppId: id }, null, 1));
  for (const text of [...texts, '{"lastAppId":"' + manager, null]) {
    const f = fixture();
    try {
      fill(f, native);
      if (text === null) fs.unlinkSync(f.root + last);
      else f.put(last, text);
      const { before, after } = await f.run(f.root);
      assert.deepEqual(after.get(last), before.get(last));
    } finally {
      f.dispose();
    }
  }
  const f = fixture();
  try {
    fill(f, native);
    fs.writeFileSync(path.join(f.base, 'no-preference'), '');
    const { before, after, actions } = await f.run(f.root, [], { refused: /NOT FINISHED/ });
    assert.ok(!actions.some(a => ['pkill', 'reboot'].includes(a.name) || a.args.join(' ').includes('/dev/remove')));
    for (const [name, entry] of before) if (!name.includes('/init.d/')) assert.deepEqual(after.get(name), entry);
    fs.unlinkSync(path.join(f.base, 'no-preference'));
    assert.equal((await f.run(f.root)).actions.filter(a => a.name === 'reboot').length, 1);
  } finally {
    f.dispose();
  }
  console.log('ok   the app opened after a restart changes only when it is one of the manager package; a failed change stops the removal');
}

// Stopping: what runs, how it reacts, and what cannot be told.
async function stopping({ part, of }) {
  let number = 0;
  const counted = [];
  const count = r => {
    let n = 0;
    for (const a of r.actions) {
      if (a.name === 'pgrep') n++;
      if (a.args.join(' ').includes('/dev/remove') || a.args.includes('rmbind')) counted.push(n);
    }
    counted.push(n - 1);
  };
  const watchdog = 'cleanyourtv/watchdog.sh',
    old = '10-cleanyourtv-home',
    helper = 'cleanyourtv/helper.js',
    setup = 'bootstrap.sh',
    debloat = '15-cleanyourtv-debloat',
    stop = 'debloat-stop.sh',
    undo = 'debloat-undo.sh',
    vpn = 'cleanyourtv/vpn.sh';
  const go = async (change, flags, check, refused) => {
    if (number++ % of !== part && check !== count) return;
    const f = fixture();
    try {
      fill(f, native);
      f.tv(change);
      const r = await f.run(f.root, flags, refused ? { refused } : {});
      const said = name => r.actions.filter(a => a.name === name).map(a => a.args.join(' '));
      check(r, said);
      if (!refused) return;
      assert.ok(!said('reboot').length, 'no restart');
      assert.ok(!said('luna-send').some(s => s.includes('/dev/remove')) || change.start, 'no app is removed');
      for (const [name, entry] of r.before) if (name.startsWith(service + '/')) assert.deepEqual(r.after.get(name), entry, name);
      // the TV was restarted: nothing of ours runs, what was in memory is gone
      f.restart();
      const again = await f.run(f.root, flags);
      assert.equal(again.actions.filter(a => a.name === 'reboot').length, flags.includes('--no-reboot') ? 0 : 1);
      assert.ok(![...again.after.keys()].some(n => n.includes(manager)));
    } finally {
      f.dispose();
    }
  };
  const done = (r, said) => assert.equal(said('reboot').length, 1);
  await go({ runs: { [watchdog]: '', [helper]: '' } }, [], (r, said) => {
    done(r, said);
    assert.deepEqual(said('pkill'), [], 'nothing runs: nothing is stopped');
  });
  await go({ runs: { [old]: 'stops' } }, [], done);
  await go({ runs: { [helper]: 'slowly', [watchdog]: 'slowly' } }, ['--keep-config'], (r, said) => {
    done(r, said);
    assert.ok(!said('pkill').some(s => s.startsWith('-9')), 'one that takes its time is waited for');
    const all = r.actions.map(a => [a.name, ...a.args].join(' '));
    assert.ok(all.lastIndexOf('sleep 1') < all.findLastIndex(s => /retain\.js$/.test(s)), 'and the last copy comes after it');
  });
  await go({ runs: { [helper]: 'killed' } }, [], (r, said) => {
    done(r, said);
    assert.deepEqual(said('pkill').at(-1), '-9 -f [c]leanyourtv/helper.js');
  });
  // the debloat that waits for its minute after the start of the TV is stopped; a script that is changing something is waited for
  await go({ runs: { [debloat]: 'stops' } }, [], (r, said) => {
    done(r, said);
    assert.equal(said('pkill').at(-1), '-f [1]5-cleanyourtv-debloat');
    const all = r.actions.map(a => [a.name, ...a.args].join(' '));
    assert.ok(all.findIndex(s => s.startsWith('pkill -f [1]5')) < all.findIndex(s => s.endsWith('debloat-undo.sh')), 'before the undo');
  });
  for (const script of [stop, undo, vpn])
    await go({ runs: { [script]: '3' } }, ['--keep-config'], (r, said) => {
      done(r, said);
      assert.ok(!said('pkill').some(s => s.includes('ebloat') || s.includes('pn.sh')), 'not cut off');
      assert.ok(said('sleep').filter(s => s === '1').length >= 2, 'waited for');
    });
  await go(
    { runs: { [undo]: '99' } },
    [],
    (r, said) => assert.ok(said('sleep').length <= 61),
    /NOT FINISHED: the debloat or the VPN is still/
  );
  await go({ runs: { [debloat]: 'never' } }, [], () => {}, /NOT FINISHED: the debloat does not stop/);
  const waits = (r, said) => assert.ok(said('sleep').length <= 15, 'the wait ends');
  await go({ runs: { [helper]: 'never' } }, ['--keep-config'], waits, /NOT FINISHED: the service does not stop/);
  await go({ runs: { [watchdog]: 'never' } }, [], waits, /NOT FINISHED: the watchdog does not stop/);
  const untouched = ({ before, after }) => assert.deepEqual(before, after);
  await go({ runs: { [setup]: 'stops' } }, [], untouched, /Nothing was removed: a setup or an update is running/);
  await go({ unreadable: 'pgrep' }, [], untouched, /Nothing was removed: it cannot be told what is running/);
  // started again: before the last copy, before each app, before the settings go
  await go({}, [], count);
  for (const at of counted)
    for (const program of [helper, watchdog, setup, debloat, stop])
      await go({ start: { asked: at + 1, program } }, [], () => {}, /NOT FINISHED: the service or a setup was started/);
  // applied again after the undo, when nothing runs any more
  await go({ back: 2, start: { asked: 0 } }, [], () => {}, /NOT FINISHED: some of LG's services are still blocked/);
  const script = '/var/lib/webosbrew/init.d/10-cleanyourtv-home';
  await go(
    { holds: script },
    [],
    (r, said) => assert.deepEqual(said('pkill'), []),
    /NOT FINISHED: the boot script .* could not be deleted/
  );
  for (const [stays, why] of [
    ['debloat', /NOT FINISHED: some of LG's services are still blocked/],
    ['vpn', /NOT FINISHED: the VPN is not off/],
  ])
    await go({ stays }, ['--keep-config'], () => {}, why);
  await go({ stays: 'home' }, ['--no-reboot'], () => {}, /NOT FINISHED: LG's Home is not back/);
  // binds that cannot be read
  if (number++ % of !== part) return number;
  const f = fixture();
  try {
    fill(f, native);
    f.put(binds, `{"241": {"command": "sh ${service}/inp`);
    const { before, after } = await f.run(f.root, [], { refused: /cannot be read[^]*NOT FINISHED: the Input key/ });
    assert.deepEqual(after.get(binds), before.get(binds));
    f.put(binds, JSON.stringify(foreign));
    await f.run(f.root);
  } finally {
    f.dispose();
  }
  return number;
}

// What earlier interrupted removals left, with made-up private markers in it, and folders beside it that only look like ours.
const REMNANTS = ['.keep', '.keep.old', '.keep.part', '.keep.new'];
const NEIGHBOURS = ['.keepsake/own', '.keep.mine/own', '.keep.part2', '-backup/config.json', '.removed.txt', '2/config.json'].map(
  n => service + n
);
async function remnants() {
  let n = 0;
  const marker = 'made-up-private-marker';
  const seed = (f, removed) => {
    fill(f, native);
    for (const r of [...REMNANTS, ...(removed ? ['.removed'] : [])])
      for (const name of ['config.json', 'vpn/a.conf', 'phone/key.pem']) f.put(service + r + '/' + name, marker);
    f.put(service + '/config.json.damaged', marker);
    for (const name of NEIGHBOURS) f.put(name, 'not ours');
  };
  const ours = tree => [...tree.keys()].filter(k => k.startsWith(service) && !NEIGHBOURS.includes(k));
  const marked = f =>
    fs
      .readdirSync(f.root, { recursive: true })
      .filter(k => fs.statSync(path.join(f.root, k)).isFile() && fs.readFileSync(path.join(f.root, k), 'utf8').includes(marker));
  const go = async (removed, flags, check, options = {}, change = {}) => {
    const f = fixture();
    try {
      seed(f, removed);
      f.tv(change);
      const r = await f.run(f.root, flags, options);
      for (const name of NEIGHBOURS) assert.deepEqual(r.after.get(name), r.before.get(name), name);
      n++;
      return await check(f, r);
    } finally {
      f.dispose();
    }
  };
  // --keep-config: the documented settings and nothing else, whatever was left. Not when a whole folder of before is there: nobody looked at it
  await go(false, ['--keep-config'], (f, { after }) => {
    assert.deepEqual(ours(after).sort(), [...KEPT, 'config.json'].map(k => service + '/' + k).sort());
    assert.deepEqual(marked(f), []);
  });
  await go(true, ['--keep-config'], (f, { before, after }) => assert.deepEqual(after, before), {
    refused: /removed is left from an earlier removal|Nothing was removed/,
  });
  const steps = await go(true, [], (f, { after }) => {
    assert.deepEqual([ours(after), marked(f)], [[], []]);
    return +fs.readFileSync(path.join(f.base, 'changes'), 'utf8').split(' ')[1];
  });
  assert.ok(steps > 40);
  // the disk refuses one of them, or everything from there on, or the power goes
  const PROGRAMS = require(repo('helper/removal.js')).PROGRAMS;
  for (const how of ['error', 'dead', 'before', 'after'])
    for (const at of [1, 7, steps >> 1, steps - 3])
      await go(
        true,
        [],
        async (f, { before, after, actions }) => {
          assert.ok(!actions.some(a => a.name === 'reboot'));
          assert.ok(!['error', 'dead'].includes(how) || marked(f).length || at > 1, 'something is left');
          for (const p of ['uninstall.sh', 'home.js', 'jtool.js', 'removal.js', 'retain.js'])
            assert.ok(PROGRAMS.includes(p) && after.has(service + '/' + p), p);
          f.restart();
          const again = await f.run(f.root);
          assert.deepEqual([ours(again.after), marked(f)], [[], []], how + ' ' + at);
          assert.equal(again.actions.filter(a => a.name === 'reboot').length, 1);
          for (const name of NEIGHBOURS) assert.deepEqual(again.after.get(name), before.get(name));
        },
        {
          disk: { clean: { at, how } },
          ...(/error|dead/.test(how) && {
            refused: /can hold private data: [^]*NOT FINISHED: the apps are removed, what is named above is not/,
          }),
        }
      );
  // only the programs cannot be deleted
  await go(
    true,
    [],
    async (f, { after }) => {
      assert.deepEqual(marked(f), []);
      assert.ok(ours(after).every(k => PROGRAMS.includes(k.slice(service.length + 1))));
      f.restart();
      assert.deepEqual(ours((await f.run(f.root)).after), []);
    },
    { refused: /NOT FINISHED: the apps and all settings are removed, only programs are left/ },
    { holds: service }
  );
  // and the uninstaller itself is gone already: there is no command to repeat
  await go(
    true,
    [],
    (f, { after }) => assert.deepEqual(ours(after), [service + '/home.js']),
    { refused: /only programs are left in .* then delete that folder$/m },
    { holds: service, leaves: 'home.js' }
  );
  return n;
}

// The packages: every way the TV can answer, and what it really did. Deleting goes on only when the app is known to be gone.
async function packages({ part, of }) {
  const picker = bundled[0];
  const done = ['removes', 'loses the answer', 'answers half', 'takes its time', 'forgets it'];
  const not = ['refuses', 'stays silent', 'says yes', 'deletes the files'];
  const lists = [{ list: 'silent' }, { list: 'cut off' }, { list: 'refused' }, { list: 'empty' }, { info: 'silent' }];
  const cases = [
    ...[manager, picker].flatMap(id => [...done, ...not].map(how => ({ id, how, ends: done.includes(how) }))),
    ...lists.map(change => ({ id: manager, change, ends: false })),
    { id: manager, how: 'removes', gone: true, ends: true },
    // busy for two questions
    { id: manager, how: 'removes', change: { mute: 2 }, ends: true },
    // the TV does not know it any more, and its folder cannot be deleted
    { id: manager, how: 'forgets it', change: { holds: palm + '/applications/' + manager }, ends: false },
  ];
  for (const [i, { id, how, change = {}, gone, ends }] of cases.entries()) {
    if (i % of !== part) continue;
    const keep = i % 2 === 0;
    const f = fixture();
    try {
      fill(f, native);
      if (id === picker) f.put(palm + '/packages/' + picker + '/fixture');
      // removed by hand before: nothing is asked for it
      const apps = gone ? TV.apps.filter(a => a !== manager) : TV.apps;
      if (gone) for (const d of ['packages/', 'applications/']) fs.rmSync(f.root + palm + '/' + d + manager, { recursive: true });
      f.tv({ ...change, apps, packages: { [id]: how } });
      const flags = keep ? ['--keep-config'] : [];
      const when = id + ' ' + (how || JSON.stringify(change));
      const { before, after, actions } = await f.run(
        f.root,
        flags,
        ends ? {} : { refused: change.holds ? /NOT FINISHED: .*could not be deleted/ : /NOT FINISHED: .*Nothing of it was deleted/ }
      );
      const calls = actions.map(a => [a.name, ...a.args].join(' '));
      const asked = calls.filter(c => c.includes('/dev/remove') && c.includes('"' + manager + '"')).length;
      assert.ok(calls.filter(c => c.startsWith('sleep 2')).length <= 11, 'the wait ends, ' + when);
      for (const [name, entry] of before)
        if (independent.some(n => name.includes('/' + n + '/')) || name === choice) assert.deepEqual(after.get(name), entry, when);
      const own = [...after.keys()].filter(n => n.startsWith(palm + '/') && bundled.some(b => n.includes('/' + b)));
      if (ends) {
        assert.deepEqual(own, [], when);
        assert.equal(calls.filter(c => c.startsWith('reboot')).length, 1, when);
        if (gone) assert.equal(asked, 0);
        continue;
      }
      assert.ok(!calls.some(c => c.startsWith('reboot')), when);
      if (how !== 'deletes the files' && !change.holds) {
        assert.ok(after.has(palm + '/applications/' + manager + '/fixture') && after.has(palm + '/packages/' + manager + '/fixture'), when);
        assert.ok(!calls.some(c => c.startsWith('rm -rf ' + palm)), 'nothing is deleted by hand, ' + when);
      }
      for (const [name, entry] of before) if (name.startsWith(service + '/')) assert.deepEqual(after.get(name), entry, when);
      if (change.list || change.info) assert.equal(asked, 0, 'not even asked, ' + when);
      f.restart();
      const again = await f.run(f.root, flags);
      assert.ok(![...again.after.keys()].some(n => n.startsWith(palm + '/') && bundled.some(b => n.includes('/' + b))), when);
      assert.equal(again.actions.filter(a => a.name === 'reboot').length, 1);
    } finally {
      f.dispose();
    }
  }
  return cases.length;
}

// The question about one app is refused, not answered, or answered as this TV answers it for no other app: before the removal was asked for
// (the TV's list does not have the app, its folder is there) and after it (the TV has forgotten the app and left its folder). Nothing is
// deleted by hand then. Both ways out end like an undisturbed removal: the TV answers again after a restart, or it never does and the
// person removes the app in LG's Home.
async function answers({ part, of }) {
  const files = f =>
    fs
      .readdirSync(f.root, { recursive: true })
      .filter(n => !['.mock', 'proc/mounts'].includes(n) && fs.statSync(path.join(f.root, n)).isFile())
      .sort()
      .map(n => [n, sha(fs.readFileSync(path.join(f.root, n)))]);
  const apps = f => JSON.parse(fs.readFileSync(path.join(f.base, 'tv'), 'utf8')).apps.filter(a => !bundled.slice(0, 2).includes(a));
  const cases = [];
  for (const id of [manager, bundled[0]])
    for (const after of [false, true])
      for (const info of [
        { text: 'Permission denied' },
        { text: 'Permission denied', to: [id, NOBODY] },
        { text: 'Service busy', to: [id, NOBODY] },
        { text: 'Request timed out', to: [id] },
        { text: 'E17', to: [id] },
        { text: 'E17' },
        { text: '', to: [id] },
      ])
        cases.push({ id, info: { ...info, after }, keep: cases.length % 2 === 0, home: [native, classic, luma, null][cases.length % 4] });
  // the TV's own words for "there is no such app", whatever they are
  for (const id of [manager, bundled[0]])
    cases.push({ id, info: { text: 'E17', to: [id, NOBODY] }, keep: id === manager, home: luma, ends: true });
  for (const [i, { id, info, keep, home, ends }] of cases.entries()) {
    if (i % of !== part) continue;
    const flags = keep ? ['--keep-config'] : [],
      when = JSON.stringify([id, info, keep]);
    const make = () => {
      const f = fixture();
      fill(f, home);
      if (id !== manager) f.put(palm + '/packages/' + id + '/fixture');
      return f;
    };
    const calm = make();
    try {
      await calm.run(calm.root, flags);
      for (const way of ['restart', 'by hand']) {
        const f = make();
        try {
          f.tv(info.after || ends ? { info, packages: { [id]: 'forgets it' } } : { info, apps: TV.apps.filter(a => a !== id) });
          const said = new RegExp(`NOT FINISHED: it cannot be told whether ${id} is installed. Nothing of it was .* LG's Home first`);
          const { before, after, actions } = await f.run(f.root, flags, ends ? {} : { refused: said });
          const calls = actions.map(a => [a.name, ...a.args].join(' '));
          let restarts = calls.filter(c => c.startsWith('reboot')).length;
          if (!ends) {
            assert.equal(restarts, 0, when);
            assert.equal(calls.filter(c => c.includes('/dev/remove') && c.includes(id)).length, info.after ? 1 : 0, when);
            assert.ok(!calls.some(c => c.startsWith('rm -rf')), when);
            for (const [name, entry] of before)
              if (name.startsWith(service + '/') || name.startsWith(palm) || name === choice)
                assert.deepEqual(after.get(name), entry, when);
            if (way === 'restart') f.restart();
            else {
              for (const b of id === manager ? bundled : [id])
                for (const d of ['/applications/' + b, '/packages/' + b, '/services/' + b + '.service'])
                  fs.rmSync(f.root + palm + d, { recursive: true, force: true });
              f.tv({ info, apps: TV.apps.filter(a => a !== id), runs: { 'cleanyourtv/watchdog.sh': '', 'cleanyourtv/helper.js': '' } });
            }
            restarts = (await f.run(f.root, flags)).actions.filter(a => a.name === 'reboot').length;
          }
          assert.equal(restarts, 1, when);
          assert.deepEqual([files(f), apps(f)], [files(calm), apps(calm)], way + ' ' + when);
        } finally {
          f.dispose();
        }
      }
    } finally {
      calm.dispose();
    }
  }
  return cases.length;
}

// The last copy, and the two moves at the end, fail: nothing more is removed, nothing is said to be done, the TV does not restart, and the
// same command goes on once the disk works again.
async function stops(restart) {
  const changes = f =>
    Object.fromEntries(
      fs
        .readFileSync(path.join(f.base, 'changes'), 'utf8')
        .trim()
        .split('\n')
        .map(l => l.split(' ').map(Number))
    );
  const newest = '{"film": 7}';
  let seen = 0;
  const one = async (reboot, edited, disk, check) => {
    const f = fixture();
    try {
      fill(f, luma);
      if (edited) fs.writeFileSync(path.join(f.base, 'edit'), newest);
      const flags = ['--keep-config', ...(reboot ? [] : ['--no-reboot'])];
      if (!disk) {
        const r = await f.run(f.root, flags);
        assert.equal(r.after.get(service + '/usage.json').hash, edited ? sha(newest) : r.before.get(service + '/usage.json').hash);
        return changes(f);
      }
      const { before, after, actions } = await f.run(f.root, flags, { refused: /NOT FINISHED/, disk });
      assert.ok(!actions.some(a => a.name === 'reboot'), 'no restart');
      check({ f, before, after, actions });
      fs.rmSync(path.join(f.base, 'edit'), { force: true });
      if (after.has(service + '/uninstall.sh')) {
        const again = await f.run(f.root, flags);
        assert.equal(again.actions.filter(a => a.name === 'reboot').length, reboot ? 1 : 0);
        assert.equal(again.after.get(service + '/usage.json').hash, edited ? sha(newest) : before.get(service + '/usage.json').hash);
        assert.ok(![...again.after.keys()].some(n => n.startsWith(service) && !n.startsWith(service + '/')), 'nothing beside the folder');
      }
      seen++;
    } finally {
      f.dispose();
    }
  };
  for (const reboot of [restart]) {
    const quiet = await one(reboot, false),
      written = await one(reboot, true);
    assert.ok(quiet[2] === 0 && written[2] > 10, 'only a last change needs a second copy');
    // the second copy
    for (const at of [1, Math.ceil(written[2] / 2), written[2] - 8])
      await one(reboot, true, { call: 2, at, how: 'error' }, ({ before, after, actions }) => {
        assert.ok(!actions.some(a => a.args.join(' ').includes('/dev/remove')), 'no app is removed');
        for (const [name, entry] of before)
          if (name.startsWith(service + '/') && !name.endsWith('usage.json')) assert.deepEqual(after.get(name), entry);
        assert.equal(after.get(service + '/usage.json').hash, sha(newest), 'the last change is there');
      });
    // each of the two moves, with and without a last change, once and with a disk that takes nothing more
    for (const edited of [true, false])
      for (const at of [1, 2])
        for (const how of ['error', 'dead'])
          await one(reboot, edited, { call: 3, at, how }, ({ before, after }) => {
            const whole = [service, service + '.removed'].find(d => after.has(d + '/uninstall.sh'));
            assert.equal(whole, how === 'dead' && at === 2 ? service + '.removed' : service);
            assert.equal(after.get(whole + '/usage.json').hash, edited ? sha(newest) : before.get(service + '/usage.json').hash);
            for (const name of KEPT) assert.deepEqual(after.get(service + '.keep/' + name), after.get(whole + '/' + name));
          });
  }
  return seen;
}

// From the first copy to a second setup. The uninstaller runs up to one of its three calls of retain.js, where the power goes. From copies of
// that state the call is made with the power going at each of its changes on the disk, then a setup runs its real recovery, and once more.
async function setups() {
  const { keep, finish, recover } = (await import('../../helper/retain.js')).default;
  const { during } = (await import('../../tools/test/faults.js')).default;
  const newest = '{"film": 7}';
  const counts = [];
  for (const call of [1, 2, 3]) {
    const f = fixture();
    try {
      fill(f, luma);
      fs.writeFileSync(path.join(f.base, 'edit'), newest);
      const { before, actions } = await f.run(f.root, ['--keep-config'], { disk: { call, at: 1, how: 'before' } });
      assert.ok(!actions.some(a => a.name === 'reboot'));
      const parent = path.dirname(f.root + service),
        copies = path.join(f.base, 'copies'),
        D = path.join(copies, path.basename(service));
      const go = (at, how) => {
        fs.rmSync(copies, { recursive: true, force: true });
        fs.mkdirSync(copies);
        for (const n of fs.readdirSync(parent))
          if (n.startsWith('cleanyourtv')) fs.cpSync(path.join(parent, n), path.join(copies, n), { recursive: true });
        return during(() => (call === 3 ? finish(D) : keep(D)), at, how).changes;
      };
      const files = () => {
        const all = {};
        for (const n of fs.readdirSync(D, { recursive: true })) {
          const s = fs.statSync(path.join(D, n));
          if (s.isFile()) all[n] = { hash: sha(fs.readFileSync(path.join(D, n))), mode: s.mode & 0o777, uid: s.uid };
        }
        return all;
      };
      const all = go(0, '');
      let n = 0;
      for (let at = 1; at <= all.length; at++)
        for (const how of ['before', 'after', 'lost', ...(all[at - 1].startsWith('writeFile') ? ['half'] : [])]) {
          go(at, how);
          n++;
          const when = `call ${call}, ${how} change ${at}`;
          recover(D);
          const now = files();
          for (const n of [...KEPT, 'config.json'])
            assert.deepEqual([now[n]?.mode, now[n]?.uid], [0o600, process.getuid()], n + ', ' + when);
          for (const n of KEPT)
            assert.equal(now[n].hash, n === 'usage.json' && call > 1 ? sha(newest) : before.get(service + '/' + n).hash, n + ', ' + when);
          if (now['uninstall.sh'])
            assert.ok(
              PRIVATE.every(n => now[n]),
              'the folder never moved, so everything is in it, ' + when
            );
          else {
            assert.deepEqual(Object.keys(now).sort(), [...KEPT, 'config.json'].sort(), 'nothing private comes back, ' + when);
            assert.deepEqual(JSON.parse(fs.readFileSync(D + '/config.json', 'utf8')), { dock: [] });
          }
          assert.deepEqual(fs.readdirSync(copies), [path.basename(service)], 'left beside the folder, ' + when);
          assert.equal(recover(D).length, 0);
          assert.deepEqual(files(), now, 'a second setup changes nothing, ' + when);
        }
      counts.push(n);
    } finally {
      f.dispose();
    }
  }
  assert.ok(counts.every(n => n > 20));
  console.log(
    `ok   the power goes at every change on the disk: ${counts.join(', ')} times in the first copy, the last copy and the two moves. A setup has every setting, a second one changes nothing`
  );
}

// The power goes at every step. Each time: other apps, the chosen Home and other people's keys are as they were, kept settings are whole
// in one place, no boot script is left that starts something half removed, and the TV does not restart by itself. Then once more to the end.
async function cuts({ keep, reboot, part, of }) {
  const flags = [...(keep ? ['--keep-config'] : []), ...(reboot ? [] : ['--no-reboot'])];
  const make = () => {
    const f = fixture();
    fill(f, native);
    return f;
  };
  const own = name => !['/.mock', '/proc/mounts'].includes(name);
  const files = tree => JSON.stringify([...tree].filter(([name]) => own(name)));
  const whole = make();
  // the files and the TV's apps before each command. A command that only looked leaves the same moment to the next one
  const moments = [];
  const watch = (tree, tv) => moments.push(sha(files(tree) + tv.apps));
  const { before, after: end, actions } = await whole.run(whole.root, flags, { watch });
  whole.dispose();
  const settings = f => dir => {
    const read = name => fs.readFileSync(f.root + dir + '/' + name);
    try {
      return Array.isArray(JSON.parse(read('config.json')).dock) && KEPT.every(n => sha(read(n)) === before.get(service + '/' + n).hash);
    } catch (_) {
      return false;
    }
  };
  const points = actions.flatMap((a, at) => {
    const writes = a.name === 'rm' || a.args.join(' ').includes('/dev/remove') || (a.name === 'node' && !a.args[0].endsWith('home.js'));
    return [...(moments[at] === moments[at - 1] ? [] : [{ at }]), ...(writes ? [{ at, half: true }] : [])];
  });
  const seen = new Set();
  const left = new Set();
  let count = 0,
    retried = 0;
  for (const [i, cut] of points.entries()) {
    if (i % of !== part) continue;
    const f = make();
    try {
      const { after, actions: did } = await f.run(f.root, flags, { cut });
      if (did.length === actions.length && cut.at < actions.length - 1) {
        assert.equal(files(after), files(end));
        continue;
      }
      count++;
      const when = `${cut.half ? 'in' : 'before'} step ${cut.at}, ${actions[cut.at].name} ${actions[cut.at].args.join(' ')}`;
      for (const [name, entry] of before)
        if (name === choice || name === stock || independent.some(id => name.includes('/' + id + '/')))
          assert.deepEqual(after.get(name), entry, when);
      const keys = JSON.parse(fs.readFileSync(f.root + binds, 'utf8'));
      for (const k of Object.keys(foreign)) assert.deepEqual(keys[k], foreign[k], when);
      if (keep) assert.ok([service, service + '.keep'].some(settings(f)), 'the settings, ' + when);
      const missing = [...before.keys()].some(n => (n.startsWith(service + '/') || n.includes(manager)) && !after.has(n));
      if (missing) assert.ok(!after.has('/var/lib/webosbrew/init.d/10-cleanyourtv-home'), 'a boot script, ' + when);
      assert.ok(!did.some(a => a.name === 'reboot'), when);
      const state = files(after);
      if (seen.has(state)) continue;
      seen.add(state);
      if (['uninstall.sh', 'home.js', 'jtool.js', 'retain.js'].every(n => after.has(service + '/' + n))) {
        f.restart();
        const again = await f.run(f.root, flags);
        assert.equal(files(again.after), files(end), 'once more, ' + when);
        assert.equal(again.actions.filter(a => a.name === 'reboot').length, reboot ? 1 : 0);
        retried++;
      } else {
        // the program itself is gone: only its own folders can be left, for a new setup or for the person to delete
        const rest = [...after.keys()].filter(n => !end.has(n));
        assert.ok(
          rest.every(n => n.startsWith(service)),
          when + ': ' + rest
        );
        assert.ok(!keep || settings(f)(service) || !fs.existsSync(f.root + service), when);
        rest.forEach(n => left.add(n.slice(0, n.indexOf('/', service.length - 1))));
      }
    } finally {
      f.dispose();
    }
  }
  return { steps: actions.length, moments: new Set(moments).size, count, retried, left: [...left] };
}

// Everything together: each kind of fault with every pair of options and each chosen Home. After the fault the TV starts again and the same
// command runs once more. Then it is the TV of an undisturbed removal, it restarted once, and a setup and another removal work.
const GRANTS = '/var/luna-service2-dev/client-permissions.d/';
async function matrix({ part, of, all = false }) {
  const { recover } = require(repo('helper/retain.js'));
  const homes = [null, classic, native, luma];
  const options = [true, false].flatMap(keep => [true, false].map(reboot => ({ keep, reboot })));
  const helper = 'cleanyourtv/helper.js';
  // the disk that fails is the one of the last step: the two moves with --keep-config, else the deleting
  const last = (keep, how, at) => (keep ? { call: 3, at: Math.min(at, 2), how } : { clean: { at, how } });
  const faults = [
    ['nothing', () => ({})],
    ['the package is refused', () => ({ tv: { packages: { [manager]: 'refuses' } } })],
    ['no answer and nothing done', () => ({ tv: { packages: { [manager]: 'stays silent' } } })],
    ['the list of apps cannot be read', () => ({ tv: { list: 'cut off' } })],
    ['the service does not stop', () => ({ tv: { runs: { [helper]: 'never' } } })],
    ['the VPN stays', () => ({ tv: { stays: 'vpn' } })],
    [
      'the answer is lost and then the disk fails',
      keep => ({ tv: { packages: { [manager]: 'loses the answer' } }, disk: last(keep, 'dead', 9) }),
    ],
    ['the power goes in the last step', keep => ({ tv: { packages: { [manager]: 'takes its time' } }, disk: last(keep, 'after', 9) })],
  ];
  const cases = faults.flatMap(([name, fault], i) =>
    options.flatMap((o, j) => homes.filter((_, k) => all || k === (i + j) % homes.length).map(home => ({ name, fault, ...o, home })))
  );
  const seen = f => {
    const tree = {};
    for (const name of fs.readdirSync(f.root, { recursive: true })) {
      const s = fs.statSync(path.join(f.root, name));
      if (s.isFile() && !['.mock', 'proc/mounts'].includes(name))
        tree[name] = [sha(fs.readFileSync(path.join(f.root, name))), s.mode & 0o777];
    }
    return { tree, apps: JSON.parse(fs.readFileSync(path.join(f.base, 'tv'), 'utf8')).apps.filter(a => !bundled.slice(0, 2).includes(a)) };
  };
  const make = home => {
    const f = fixture();
    fill(f, home);
    for (const id of independent) f.put(GRANTS + id + '.json', JSON.stringify({ [id]: ['all'] }));
    return f;
  };
  for (const [i, { name, fault, keep, reboot, home }] of cases.entries()) {
    if (i % of !== part) continue;
    const flags = [...(keep ? ['--keep-config'] : []), ...(reboot ? [] : ['--no-reboot'])];
    const when = [name, ...flags, home].join(', ');
    const calm = make(home),
      f = make(home);
    try {
      const restarts = r => r.actions.filter(a => a.name === 'reboot').length;
      assert.equal(restarts(await calm.run(calm.root, flags)), reboot ? 1 : 0);
      const goal = seen(calm);
      const { tv = {}, disk = null } = fault(keep);
      f.tv(tv);
      const cut = /power/.test(name);
      const r = await f.run(f.root, flags, { disk, ...(name !== 'nothing' && !cut && { refused: /NOT FINISHED/ }) });
      let total = restarts(r);
      if (name !== 'nothing') {
        assert.equal(total, 0, when);
        // what is not ours is as it was, also halfway
        for (const [file, entry] of r.before)
          if (file.startsWith(GRANTS) || file === choice || independent.some(id => file.includes('/' + id + '/')))
            assert.deepEqual(r.after.get(file), entry, when);
        const keys = JSON.parse(fs.readFileSync(f.root + binds, 'utf8'));
        for (const k of Object.keys(foreign)) assert.deepEqual(keys[k], foreign[k], when);
        f.restart();
        if (r.after.has(service + '/uninstall.sh')) total += restarts(await f.run(f.root, flags));
        else {
          // the program went with the folder of before: a setup goes on from here (managing.md)
          assert.ok(keep, when);
          total += reboot ? 1 : 0;
        }
      }
      assert.equal(total, reboot ? 1 : 0, when);
      // a setup finds the settings, or nothing, and what comes after it can be removed as well
      for (const x of [calm, f]) recover(x.root + service);
      assert.deepEqual(seen(f), seen(calm), when);
      if (!cut || !keep) assert.deepEqual(seen(f).apps, goal.apps, when);
      assert.equal(fs.existsSync(f.root + service + '/config.json'), keep, when);
      fill(f, home);
      f.restart();
      assert.equal(restarts(await f.run(f.root, flags)), reboot ? 1 : 0, 'installed and removed again, ' + when);
      recover(f.root + service);
      assert.deepEqual(seen(f), seen(calm), when);
    } finally {
      calm.dispose();
      f.dispose();
    }
  }
  return cases.length;
}

// What the manager showed before (helper/removal.js, preview), and what is there afterwards.
async function previews({ part, of }) {
  const { preview, KINDS } = require(repo('helper/removal.js')),
    { recover } = require(repo('helper/retain.js'));
  const more = { 'live/playlist': 'x', 'vpn/a.conf': 'x', 'voice/model': 'x', 'phone/devices.json': 'made-up-secret' };
  const settings = {
    dock: [],
    notifyApi: { token: 'made-up-secret' },
    voice: { token: 'made-up-secret', llm: { key: 'made-up-key' }, ha: { token: 'made-up-secret' } },
    vpn: { on: true, server: 'made-up-secret' },
  };
  const see = f => {
    const before = JSON.stringify([...walk(f.root)]);
    const said = preview(f.root + service, f.root + choice, f.root + palm + '/applications', f.root + '/usr/palm/applications');
    assert.equal(JSON.stringify([...walk(f.root)]), before, 'looking changes nothing');
    assert.ok(!/made-up|\//.test(JSON.stringify({ ...said, issue: '' })), 'nothing private and no path');
    return said;
  };
  const walk = dir => fs.readdirSync(dir, { recursive: true }).map(n => [n, fs.statSync(path.join(dir, n)).mtimeMs]);
  // what is at the places of a kind now, in the folder or anything beside it
  const at = (f, id) =>
    KINDS.find(k => k[0] === id)[1].flatMap(place => {
      const [name, key] = place.split(':');
      return ['', '.keep', '.keep.old', '.keep.part', '.keep.new', '.removed'].flatMap(b => {
        const file = f.root + service + b + '/' + name;
        if (!fs.existsSync(file)) return [];
        if (!key) return fs.statSync(file).isDirectory() ? fs.readdirSync(file).map(n => name + n) : [name];
        return key.split('.').reduce((o, k) => o?.[k], JSON.parse(fs.readFileSync(file, 'utf8'))) ? [place] : [];
      });
    });
  const compare = (f, said, keep, was) => {
    for (const k of said.kinds) assert.deepEqual(at(f, k.id), keep && k.stays && k.there ? was[k.id] : [], k.id + (keep ? ' kept' : ''));
    const now = preview(f.root + service, f.root + choice, f.root + palm + '/applications', f.root + '/usr/palm/applications');
    assert.deepEqual([now.home, now.apps], [said.home, said.apps], 'the Home and the separate apps');
  };
  const cases = [];
  for (const keep of [true, false])
    for (const [selected, home] of [
      [native, 'native'],
      [luma, 'luma'],
      [null, 'lg'],
    ])
      for (const what of ['all', 'no settings', 'another Home meanwhile', 'interrupted']) cases.push({ keep, selected, home, what });
  for (const [i, { keep, selected, home, what }] of cases.entries()) {
    if (i % of !== part) continue;
    const f = fixture(),
      flags = keep ? ['--keep-config'] : [];
    try {
      const full = () => {
        fill(f, selected);
        f.put(service + '/config.json', JSON.stringify(settings));
        for (const name of Object.keys(more)) f.put(service + '/' + name, more[name]);
      };
      full();
      if (what === 'no settings') for (const n of ['config.json', ...KEPT]) fs.rmSync(f.root + service + '/' + n);
      if (what === 'interrupted') {
        // the power went near the end, a setup put the settings back
        await f.run(f.root, ['--keep-config'], { disk: { call: 3, at: 2, how: 'after' } });
        recover(f.root + service);
        assert.ok(at(f, 'voiceKeys').length === 3 && !at(f, 'vpn').length);
        fill(f, selected);
        f.put(service + '/config.json', JSON.stringify(settings));
        f.restart();
      }
      let said = see(f);
      assert.deepEqual([said.home, said.issue, said.keepIssue], [home, null, null], what);
      assert.deepEqual(said.apps, ['classic', 'native', 'live', 'luma', 'chooser']);
      if (what === 'no settings') assert.ok(!said.kinds.some(k => k.stays && k.there));
      else assert.ok(said.kinds.find(k => k.id === 'voiceKeys').there);
      if (what === 'another Home meanwhile') {
        f.put(choice, classic);
        said = { ...said, home: 'classic' };
        assert.equal(see(f).home, 'classic', 'looked at again');
      }
      const was = Object.fromEntries(said.kinds.map(k => [k.id, at(f, k.id)]));
      for (const k of said.kinds) assert.equal(k.there, was[k.id].length > 0, k.id);
      await f.run(f.root, flags);
      compare(f, said, keep, was);
    } finally {
      f.dispose();
    }
  }
  if (part) return cases.length + 3;
  // what it says cannot be done is refused by the uninstaller as well, and nothing changes
  for (const [name, text, keepOnly] of [
    [service + '.removed/config.json', '{}', true],
    [service + '/config.json', '{"dock": [', true],
    [choice, manager, false],
  ]) {
    const f = fixture();
    try {
      fill(f, native);
      f.put(name, text);
      const said = see(f);
      assert.ok(keepOnly ? said.keepIssue && !said.issue : said.issue && said.home === 'unknown', name);
      const { before, after } = await f.run(f.root, ['--keep-config'], { refused: /Nothing was removed/ });
      assert.deepEqual(after, before);
      if (!keepOnly) continue;
      await f.run(f.root);
      compare(f, said, false);
    } finally {
      f.dispose();
    }
  }
  return cases.length + 3;
}

// Every scenario on its own made-up TV, several at a time.
const scenarios = { exercise, twice, answers, preferences, stopping, packages, remnants, previews, matrix, stops, cuts };
const workers = new Set();
// what went wrong and where, without the folders of this computer
const plain = text =>
  String(text)
    .split(os.tmpdir())
    .join('TMP')
    .split(fileURLToPath(new URL('../..', import.meta.url)))
    .join('');
async function pool(jobs) {
  const results = [],
    count = Math.max(2, Math.min(6, os.availableParallelism() - 1));
  let next = 0;
  const work = async () => {
    const worker = new Worker(new URL(import.meta.url), { workerData: 'scenarios' });
    workers.add(worker);
    let done, fail, job;
    worker.on('message', r => {
      for (const k of ['took', 'waited']) slowest[k] = Math.max(slowest[k], r[k] || 0);
      return r.error ? fail(Error(r.error)) : done(r.value);
    });
    worker.on('error', e => fail(e));
    worker.on('exit', code => (workers.delete(worker), fail?.(Error(`${job}: the worker ended with ${code} before its answer`))));
    while (next < jobs.length) {
      const n = next++;
      const result = new Promise((yes, no) => ([done, fail] = [yes, no]));
      job = JSON.stringify(jobs[n]);
      worker.postMessage(jobs[n]);
      results[n] = await result;
    }
    fail = null;
    worker.postMessage(null);
  };
  await Promise.all(Array.from({ length: count }, work));
  return results;
}
// Every worker ends its shells and deletes its folders; one that does not answer in ten seconds is ended
async function stop() {
  await Promise.all(
    [...workers].map(
      w =>
        new Promise(gone => {
          w.removeAllListeners();
          w.on('error', () => {}).on('exit', gone);
          w.postMessage('stop');
          setTimeout(() => w.terminate().then(gone), 10000).unref();
        })
    )
  );
  program.end();
}
const split = (name, of, more = {}) => Array.from({ length: of }, (_, part) => [name, { ...more, part, of }]);

assert.equal(process.argv.length, 2, 'no external root or script allowed');
if (!isMainThread)
  parentPort.on('message', async job => {
    if (!job) return program.end(parentPort.close());
    if (job === 'stop') return process.exit(0); // program.end
    const [name, ...args] = job,
      begun = performance.now();
    if (fault === 'exit' && name === 'packages') process.exit(7);
    try {
      const value = await scenarios[name](...args);
      if (fault === 'wrong' && name === 'packages') assert.equal(value, 'made up');
      parentPort.postMessage({ value, ...slowest });
    } catch (e) {
      parentPort.postMessage({
        error: `${name} ${JSON.stringify(args)}, ${((performance.now() - begun) / 1000).toFixed(1)} s: ${plain(e.stack)}`,
        ...slowest,
      });
    }
  });
else {
  for (const [name, number] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
    ['SIGHUP', 129],
  ])
    process.once(name, async () => {
      console.error('INTERRUPTED by ' + name + ': nothing of this run counts');
      await stop();
      process.exit(number);
    });
  try {
    await main();
  } catch (e) {
    console.error('FAIL ' + plain(/^\w+ \[/.test(e.message) ? e.message : e.stack));
    await stop();
    process.exit(1);
  }
}
async function main() {
  await guards();
  await chooserProbe();
  await preflight();
  const all = [
    ...[true, false].flatMap(keep => split('cuts', 12, { keep, reboot: keep })),
    ['stops', true],
    ['stops', false],
    ...[true, false].map(keep => ['twice', { keep, reboot: !keep }]),
    ...split('stopping', 5),
    ...split('packages', 8),
    ...split('answers', 6),
    ['preferences'],
    ['remnants'],
    ...split('previews', 6),
    ...split('matrix', 8),
    ['exercise', false, true, native],
    ['exercise', false, false, classic],
    ['exercise', true, true, luma],
    ['exercise', true, false, null],
    ['exercise', true, true, luma, '1,2'],
    ['exercise', true, true, luma, '2'],
  ];
  const jobs = fault ? split('packages', 8) : all; // a run with a made-up fault never passes, see below
  const [results] = await Promise.all([pool(jobs), setups()]);
  assert.ok(!fault && results.length === all.length, 'this run was not whole');
  const of = (name, more = () => true) => results.filter((_, i) => jobs[i][0] === name && more(jobs[i][1]));
  console.log(
    `ok   ${of('stopping')[0]} ways of stopping, not stopping, starting again and not knowing: waited for, forced, or not finished without a restart`
  );
  console.log(
    `ok   ${of('twice').reduce((a, b) => a + b)} second removals beside a running one, after a killed one, and when nobody can tell: refused, or it finishes; one restart in all`
  );
  console.log(
    `ok   ${of('packages')[0]} answers and results of removing a package: finished only when it is gone, else nothing of it is deleted by hand and a second run finishes`
  );
  console.log(
    `ok   ${of('answers')[0]} refusals of the question whether an app is there: only the words this TV has for an app that never existed count; else nothing is deleted by hand, and a restart or removing the app oneself ends it`
  );
  console.log(
    `ok   ${of('matrix')[0]} removals with a fault, with each option and chosen Home: after a restart and the same command the TV is as after an undisturbed one, it restarted once, and a setup and another removal work`
  );
  console.log(
    `ok   ${of('remnants')[0]} removals with parts of earlier ones: all of ours goes, or is named and goes with a second run; folders that only look like ours stay`
  );
  console.log(
    `ok   ${of('previews')[0]} removals as the manager shows them before: what stays, what goes, which Home opens, and what cannot be done`
  );
  console.log(
    `ok   ${of('stops').reduce((a, b) => a + b)} failed copies and moves: not finished, no restart, the last change is kept, and the same command goes on`
  );
  for (const keep of [true, false]) {
    const cuts = of('cuts', d => d.keep === keep);
    const total = name => cuts.reduce((n, r) => n + r[name], 0);
    const left = [...new Set(cuts.flatMap(r => r.left))].sort();
    assert.ok(
      cuts[0].moments >= 5 && total('count') >= cuts[0].moments && total('retried') > 5,
      'every step was cut: ' + JSON.stringify(cuts)
    );
    console.log(
      `ok   the power goes at ${total('count')} different moments of ${cuts[0].steps} steps ${keep ? 'with' : 'without'} --keep-config, ${total('retried')} different states finished by a second run; else only ${left.join(', ') || 'nothing'} is left`
    );
  }
  const s = ms => (ms / 1000).toFixed(1) + ' s';
  console.log(
    `ok   the longest removal took ${s(slowest.took)}, and ${s(slowest.waited)} was the longest wait for a command (stuck: ${s(STUCK)})`
  );
  program.end();
}
