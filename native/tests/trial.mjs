// Rehearses the trial on a made-up TV (tv.mjs) with the packages of a candidate. Nothing contacts a TV.
//   node tests/trial.mjs target/candidate               the script as packaged (candidate.sh does it)
//   node tests/trial.mjs --working target/candidate     the same packages with trial/trial.sh, in a copy
import fs from 'node:fs';
import path from 'node:path';
import { CALM, CHOOSER, LIVE, LUMA, NATIVE, bin, differ, cutUpdate, faulty, sh, subject, tmp, tv, write } from './tv.mjs';

let bad = 0;
const ok = (good, name, more = '') => {
  console.log((good ? 'ok   ' : 'FAIL ') + name + (good ? '' : '\n' + more));
  if (!good) bad++;
};
const { candidate, archived } = subject(process.argv.slice(2));
// everything back, apart from what is kept on purpose: code 3 says that something was kept (the script from before the review ends with 0)
const back = r => (archived ? r.good : r.code === 3) && /as (it was|they were) before/.test(r.text);
const NEW = new RegExp(`/(${NATIVE}|${LIVE})/`);
// an update writes its own copy of the files before it, the folder native/ belongs to the new Home, and the service keeps the key of our pages
const LEFT = /cleanyourtv\/((backup|native)\/|page-key\.json$)/;

// ---- the way it is meant to go
let t = tv(candidate);
const before = t.all();
let r = t.run('look');
ok(r.good && !differ(before, t.all()).length && !/install|remove|close|launch/.test(t.calls()), 'look changes nothing', r.text);
ok(
  new RegExp(`the chosen Home: ${CALM}\\n`).test(r.text) && /calm\.native: not installed/.test(r.text) && /not yet \(save\)/.test(r.text),
  'it says what is there',
  r.text
);
const piped = sh('sh', ['-s', 'look'], { env: t.env, cwd: tmp, input: fs.readFileSync(path.join(candidate, 'trial.sh')), may: true });
ok(
  piped.stdout.split('\n').slice(0, 9).join() === r.text.split('\n').slice(0, 9).join() && !differ(before, t.all()).length,
  'also without a copy of the script on the TV',
  piped.stdout + piped.stderr
);
r = t.run('add');
ok(!r.good && /run save first/i.test(r.text) && !t.has(NATIVE), 'nothing is installed before there is a copy', r.text);
r = t.run('undo');
ok(!r.good && !differ(before, t.all()).length, 'nor undone', r.text);
r = t.run('save');
ok(r.good && !differ(before, t.all()).length, 'save changes nothing outside the trial’s folder', r.text);
ok(
  (fs.statSync(path.join(t.T, 'before')).mode & 0o77) === 0 && (fs.statSync(path.join(t.T, 'before/service.tgz')).mode & 0o77) === 0,
  'only root can read the copy'
);
const first = fs.readFileSync(path.join(t.T, 'before/state'), 'utf8');
ok(first.includes(LUMA) && !/made-up\.(film|music)/.test(first), 'it notes files and checksums, not what is in the settings');
r = t.run('add');
ok(r.good && t.has(NATIVE) && t.has(LIVE) && /nothing else changed/.test(r.text), 'add installs both apps', r.text);
ok(
  differ(before, t.all()).every(f => NEW.test(f)),
  'and not one other file changes',
  differ(before, t.all()).join('\n')
);
ok(t.chosen() === CALM && !/launch/.test(t.calls()), 'Home stays Classic, nothing is opened');
ok((fs.statSync(path.join(t.apps, NATIVE, 'calm-home')).mode & 0o777) === 0o755, 'the program can be started');
r = t.run('add');
ok(
  r.good &&
    t
      .calls()
      .split('\n')
      .filter(l => /dev\/install/.test(l)).length === 2,
  'a second time it finds them there and installs nothing',
  r.text
);

// the native Home writes its own times when asked, and only then
r = t.run('times');
ok(r.good && /no times yet/.test(r.text), 'no times without measure', r.text);
r = t.run('measure');
const session = () => fs.readFileSync(path.join(t.apps, NATIVE, 'measure'), 'utf8').trim(),
  one = session();
write(
  path.join(t.apps, NATIVE, 'data/times.txt'),
  `session ${one}\n` +
    'first 400 up 21 memory 60000\nkey 12\nmove 10 16.7 30.1 1\nfirst 380 up 19 memory 61000\nreturn 25\nfirst 900 up 40 memory 59000\n'
);
const results = t.run('times');
ok(
  r.good &&
    fs.existsSync(path.join(t.apps, NATIVE, 'measure')) &&
    /first picture: middle 400, best 380, longest 900 ms, 3 times/.test(results.text) &&
    /10, 1 of them over 25 ms, longest 30.1/.test(results.text),
  'measure and times',
  results.text
);
t.run('measure');
ok(!fs.existsSync(path.join(t.apps, NATIVE, 'measure')), 'measure again switches it off');
t.run('measure');
const two = session(),
  times = path.join(t.apps, NATIVE, 'data/times.txt'),
  timed = (id, ms) => `session ${id}\nfirst ${ms} up 20 memory 60000 cards 5\ndock ${ms}\n`;
ok(/^\d+-\d+$/.test(one) && /^\d+-\d+$/.test(two) && one !== two, 'each time it is a session of its own', one + ' ' + two);
write(times, timed(one, 900) + timed(two, 300) + timed(two, 400) + 'key 1');
r = t.run('times');
ok(
  new RegExp(`session ${two}, 2 starts, other sessions in the file: 1`).test(r.text) &&
    /first picture: middle 350, best 300, longest 400 ms, 2 times/.test(r.text) &&
    /an app to open: middle 350/.test(r.text) &&
    !/button to a picture/.test(r.text),
  'times are those of the last session, without a line that was cut off',
  r.text
);
// Home could not write next to its program and used the folder of its user: what lies there from before is not this session
const fallback = t.at('home/someone/.calm-native/times.txt');
for (const [present, earlier] of [
  [times, fallback],
  [fallback, times],
]) {
  write(present, timed(two, 90));
  write(earlier, timed(one, 900));
  r = t.run('times');
  ok(/first picture: middle 90,/.test(r.text) && !/900/.test(r.text), 'the present session is found where Home wrote it', r.text);
}
fs.rmSync(fallback);
r = t.run('times');
ok(r.good && /has no times yet/.test(r.text) && !/middle/.test(r.text), 'and no other one is shown in its place', r.text);
r = t.run('measure');
ok(r.text.includes('trial.sh times ' + two), 'switching it off says how to see them later', r.text);
write(times, (timed(two, 400) + 'key 14\n'.repeat(38000)).slice(0, 262000) + '\nfull\n');
r = t.run('times');
ok(
  /measuring is off/.test(r.text) && r.text.includes(`session ${two}, `) && !/middle/.test(r.text),
  'off, it only names the sessions',
  r.text
);
r = t.run('times ' + two);
ok(/the file is full/.test(r.text) && /middle 400/.test(r.text), 'a full file is announced', r.text);
write(fallback, fs.readFileSync(times, 'utf8').replaceAll(two, '1-1'));
t.run('measure');
const old = f => f.replace('.txt', '-old.txt');
ok(
  [times, fallback].every(f => !fs.existsSync(f) && fs.existsSync(old(f))),
  'a new session gets room in every place, and the old ones stay'
);
r = t.run('times');
ok(r.good && /no times yet/.test(r.text) && !/middle/.test(r.text), 'and starts with none', r.text);
ok(/middle 400/.test(t.run('times ' + two).text), 'the old one can still be asked for');
fs.rmSync(t.at('home'), { recursive: true });
t.run('measure');
fs.rmSync(times.replace('.txt', '-old.txt'));

// chosen by hand, used, and the service brought up to date
t.choose(NATIVE);
write(path.join(t.apps, NATIVE, 'data/profile.json'), '{}');
const config = fs.readFileSync(path.join(t.D, 'config.json'), 'utf8'),
  library = path.join(t.D, 'inputhook/libinputhookpp.so');
r = t.run('service');
ok(r.good && fs.existsSync(path.join(t.D, 'native.js')), 'service puts the service of this build in place', r.text);
ok(fs.readFileSync(path.join(t.D, 'BUILD'), 'utf8') === fs.readFileSync(path.join(candidate, 'COMMIT'), 'utf8'), 'the one of this commit');
const asked = o => JSON.stringify(Object.keys(JSON.parse(config)).map(k => JSON.parse(o)[k]));
ok(asked(fs.readFileSync(path.join(t.D, 'config.json'), 'utf8')) === asked(config), 'every setting is as it was');
ok(
  ['usage.json', 'live/list.m3u', 'vpn/home.conf'].every(
    f => before.get('media/developer/cleanyourtv/' + f) === t.all().get('media/developer/cleanyourtv/' + f)
  ),
  'usage, playlist and tunnel too'
);
write(path.join(t.D, 'native/profile.json'), '{}');
r = t.run('add');
ok(r.good && /besides these two apps/.test(r.text), 'add still works after it, and says that more is different', r.text);
r = t.run('compare');
ok((archived ? r.good : r.code === 4) && /differ/.test(r.text), 'compare lists what is different', r.text);

// the service that runs now puts its key into the pages of our apps (helper/pagekey.js), also into the Live TV this trial installed
if (!archived) {
  const page = path.join(t.apps, LIVE, 'index.html'),
    packed = fs.readFileSync(page, 'latin1'),
    start = `require(${JSON.stringify(path.join(import.meta.dirname, '../../helper/pagekey.js'))}).create({ port: 8765 }).start()`,
    CYTV_LIVE_INFO = path.join(t.apps, LIVE, 'appinfo.json');
  sh(process.execPath, ['-e', start], { env: { ...process.env, CYTV_DIR: t.D, CYTV_APPS: t.apps, CYTV_LIVE_INFO }, cwd: tmp });
  ok(
    fs.readFileSync(page, 'latin1') !== packed && fs.existsSync(path.join(t.apps, LIVE, 'key.js')),
    'the service puts its key into Live TV'
  );
  r = t.run('add');
  ok(r.good, 'it is still the app this trial installed', r.text);
  const asked = t.calls().split('dev/install').length;
  r = t.run('service');
  ok(r.good && t.calls().split('dev/install').length === asked, 'and the manager the one of the package, not installed again', r.text);
}

// and all the way back, with the new Home still chosen
const held = fs.openSync(library, 'r'),
  loaded = fs.readFileSync(library);
r = t.run('undo');
const after = Buffer.alloc(loaded.length);
fs.readSync(held, after, 0, after.length, 0);
fs.closeSync(held);
ok(back(r), 'undo', r.text);
ok(t.chosen() === CALM && !t.has(NATIVE) && !t.has(LIVE), 'Classic is Home again and both apps are gone');
const conf = /cleanyourtv\/config\.json$/;
ok(
  !differ(before, t.all()).filter(f => !LEFT.test(f) && !conf.test(f)).length,
  'every other file of the TV is the same as before, byte for byte',
  differ(before, t.all()).join('\n')
);
ok(after.equals(loaded), 'the input library in use was not written over');
ok(fs.existsSync(path.join(t.D, 'native/profile.json')), 'what the person entered for the native Home is kept');
ok(fs.existsSync(path.join(t.T, archived ? 'replaced' : 'replaced/1', 'cleanyourtv/native.js')), 'the newer service files are kept aside');
r = t.run('undo');
ok(back(r), 'undo a second time does no harm', r.text);
const calls = t.calls();
ok(!calls.includes(LUMA) && !calls.includes(CHOOSER), 'Luma and Home Chooser were never asked for anything');
const known =
  /appInstallService\/dev\/(install|remove) com\.cleanyourtv\.(manager|live|calm\.native)$|closeByAppId com\.cleanyourtv\.|getSystemInfo /;
ok(
  calls
    .trim()
    .split('\n')
    .every(l => known.test(l)),
  'nor the TV for anything but installing, removing and closing our own apps',
  calls
);
const again = t.run('add');
ok(again.good && t.has(NATIVE), 'and it can start again from the same copy', again.text);

// ---- when something goes wrong
t = tv(candidate);
let start = t.all();
t.run('save');
fs.appendFileSync(
  path.join(
    t.T,
    fs.readdirSync(t.T).find(n => n.startsWith(NATIVE))
  ),
  'x'
);
r = t.run('add');
ok(
  !r.good && /do not match/.test(r.text) && !differ(start, t.all()).length,
  'a damaged package is refused before anything is installed',
  r.text
);

// an installer that writes the two manifests its own way: every other file is still compared, and undo takes the apps away
t = tv(candidate);
t.run('save');
r = t.run('add', { REWRITES: '1' });
ok(
  r.good && t.has(NATIVE) && t.has(LIVE) && /installedBy/.test(fs.readFileSync(path.join(t.apps, LIVE, 'appinfo.json'), 'utf8')),
  'manifests written anew by the installer are accepted',
  r.text
);
r = t.run('undo');
ok(r.good && !t.has(NATIVE) && !t.has(LIVE), 'and undo knows these apps as its own', r.text);
for (const [spoilt, id] of [
  ['lib/libSDL2', 'the native Home'],
  ['calm.native/calm-home', 'the native Home'],
  ['live/index.html', 'Live TV'],
]) {
  t = tv(candidate);
  t.run('save');
  r = t.run('add', { SPOILS: spoilt, REWRITES: '1' });
  ok(!r.good && r.text.includes(id + ' was not installed completely'), `one wrong file is found: ${spoilt}`, r.text);
}

t = tv(candidate);
start = t.all();
t.run('save');
r = t.run('add', { FAIL: LIVE });
ok(!r.good && /undo/.test(r.text), 'an installation that stops half way says how to go back', r.text);
r = t.run('undo');
ok(r.good && !differ(start, t.all()).length, 'and undo does', r.text + differ(start, t.all()).join('\n'));

t = tv(candidate);
start = t.all();
t.run('save');
t.run('add');
t.choose(NATIVE);
r = t.run('undo', { FAIL: NATIVE });
ok(!r.good && t.chosen() === CALM && /run undo again/.test(r.text), 'an app that cannot be removed: Home is Classic all the same', r.text);
r = t.run('undo');
ok(r.good && !differ(start, t.all()).length, 'and the next undo finishes', r.text);

t = tv(candidate);
start = t.all();
t.run('save');
// the power goes among the files of the service step
const service = path.join(t.R, 'media/developer/apps/usr/palm/services/com.cleanyourtv.manager.service');
r = t.run('service', cutUpdate('mv', 20, '*cleanyourtv/files.new/*'));
ok(
  !r.good && fs.existsSync(path.join(t.D, 'backup/unfinished')) && fs.existsSync(path.join(service, 'BUILD')),
  'an update breaks off',
  r.text
);
r = t.run('undo');
ok(
  back(r) && !differ(start, t.all()).filter(f => !LEFT.test(f)).length && !fs.existsSync(path.join(t.D, 'backup/unfinished')),
  'a service update that broke off is put back',
  r.text + differ(start, t.all()).join('\n')
);

t = tv(candidate, null);
const plain = t.all();
t.run('save');
t.run('add');
t.choose(NATIVE);
r = t.run('undo');
ok(r.good && t.chosen() === null && !differ(plain, t.all()).length, 'with nothing chosen before, LG’s Home is back', r.text);

t = tv(candidate, LUMA);
t.run('save');
t.run('add');
r = t.run('undo');
ok(r.good && t.chosen() === LUMA, 'with Luma chosen before, Luma stays', r.text);

t = tv(candidate);
const little = path.join(tmp, 'little');
write(
  path.join(little, 'df'),
  '#!/bin/sh\necho "Filesystem 1K-blocks Used Available Use% Mounted"\necho "/dev/x 1000000 990000 10000 99% /media"\n',
  0o755
);
r = t.run('save', { CYTV_BIN: little + ':' + bin });
ok(!r.good && /not enough room/.test(r.text) && !fs.existsSync(path.join(t.T, 'before')), 'too little room: no half copy', r.text);
t.choose(NATIVE);
r = t.run('save');
ok(!r.good, 'no copy is taken once the native Home is in use');

// a dark screen: the native Home is chosen, shows nothing, and the service never answers again, so undo does not get as far as Home.
// One command does, with whatever is left of the copy
if (!archived) {
  const CHOICE = 'var/lib/webosbrew/homechooser/home',
    dark = (was = CALM) => {
      const t = tv(candidate, was);
      t.run('save');
      t.run('add');
      t.run('service');
      t.choose(NATIVE);
      return t;
    },
    silent = { CYTV_NO_START: '', CYTV_START: path.join(bin, 'start'), BEHAVES: 'mute' };
  for (const [was, name] of [
    [CALM, 'Classic'],
    [LUMA, 'Luma'],
    [null, 'LG’s Home'],
  ]) {
    t = dark(was);
    r = t.run('undo', silent);
    ok(
      r.code === 1 && t.chosen() === NATIVE && /dark: sh trial\.sh home/.test(r.text),
      'undo stops at a silent service and names the way',
      r.text
    );
    start = t.all();
    const asked = t.calls();
    r = t.run('home', silent);
    ok(
      r.good && t.chosen() === was && differ(start, t.all()).join() === CHOICE && t.calls() === asked,
      `home brings ${name} back, changes nothing else and asks nobody`,
      r.text + differ(start, t.all()).join('\n')
    );
    start = t.all();
    r = t.run('home', silent);
    ok(r.good && !differ(start, t.all()).length, 'a second time it changes nothing', r.text);
    r = t.run('undo', silent);
    ok(r.code === 1 && t.chosen() === was && t.has(NATIVE), 'undo can be tried while the service is silent, Home stays', r.text);
    fs.rmSync(t.env.CALLS + '.service', { force: true });
    r = t.run('undo', { ...silent, BEHAVES: 'ok' });
    ok(r.code === 3 && t.chosen() === was && !t.has(NATIVE), 'and finishes when it answers', r.text);
  }
  for (const [name, spoil] of [
    ['without the copy', t => fs.rmSync(path.join(t.T, 'before'), { recursive: true })],
    ['with a copy that names no Home', t => fs.rmSync(path.join(t.T, 'before/chosen'))],
    ['when the Home from before is gone', t => fs.rmSync(path.join(t.apps, CALM), { recursive: true })],
  ]) {
    t = dark();
    spoil(t);
    r = t.run('home', silent);
    ok(r.good && t.chosen() === null && /LG's own again/.test(r.text), name + ' it is LG’s Home', r.text);
  }
  t = dark();
  // no room for the choice: taking it away needs none
  r = t.run('home', { ...silent, ...faulty({ cp: 'exit 1' }) });
  ok(r.good && t.chosen() === null && !fs.existsSync(t.at(CHOICE + '.new')), 'without room it is LG’s Home', r.text);
  t = dark();
  r = t.run('home', { ...silent, ...faulty({ cp: 'exit 1', rm: 'exit 1' }) });
  ok(r.code === 1 && t.chosen() === NATIVE && /Unplug the TV/.test(r.text), 'when nothing can be written it says so', r.text);
  // the power goes right after that program: the script ends, and the part of it that puts Home back
  // Which needs ps: where a sandbox refuses it, nothing is cut, and that is not a fault of the script
  const parent = sh('sh', ['-c', 'ps -o ppid= -p $PPID'], { may: true });
  const looks = Number(parent.stdout) > 0;
  if (!looks)
    ok(false, 'NOT RUN: this computer does not let a test look up processes (ps), so no cut of the power can be simulated', parent.stderr);
  for (const program of looks ? ['cp', 'mv'] : []) {
    t = dark();
    const gone = '$REAL "$@"; kill -9 $(ps -o ppid= -p $PPID) $PPID';
    r = t.run('home', { ...silent, ...faulty({ [program]: gone }) });
    const cut = r.code === null && t.chosen() === (program === 'cp' ? NATIVE : CALM);
    r = t.run('home', silent);
    ok(cut && r.good && t.chosen() === CALM, `cut off after ${program}, the next one finishes`, r.text);
  }
}
console.log(bad ? `${bad} failed` : 'the rehearsal passed');
process.exit(bad ? 1 : 0);
