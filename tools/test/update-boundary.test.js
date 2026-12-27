// bootstrap.sh from its first line to its last, in a folder that stands in for the TV. Everything that would touch a program, the system or the
// network is a stand-in: pkill, pgrep, sleep, luna-send, systemctl, curl, reboot, the boot script itself (it only writes down what it was
// started with) and the question whether the new service answers.
const fs = require('fs'),
  path = require('path'),
  cp = require('child_process');
const { root, tmp, ok, run } = require('./lib');
run(async () => {
  const R = path.join(tmp, 'tv'),
    S = path.join(tmp, 'package'),
    BIN = path.join(tmp, 'bin'),
    D = path.join(R, 'media/developer/calmtv'),
    INITD = path.join(R, 'var/lib/webosbrew/init.d'),
    CHOICE = path.join(R, 'var/lib/webosbrew/homechooser/home'),
    LOCK = path.join(R, 'tmp/calmtv-setup.lock'),
    CALLS = path.join(tmp, 'calls');
  const write = (f, data, mode) => {
    cp.spawnSync('mkdir', ['-p', path.dirname(f)]);
    fs.writeFileSync(f, data);
    if (mode) fs.chmodSync(f, mode);
  };
  const at = n => path.join(D, n),
    there = n => fs.existsSync(at(n)),
    read = n => (there(n) ? fs.readFileSync(at(n), 'utf8') : '');
  const text = fs.readFileSync(path.join(root, 'scripts/bootstrap.sh'), 'utf8');
  const SAFE = ['pkill', 'pgrep', 'sleep', 'luna-send', 'systemctl', 'curl', 'reboot'];
  for (const n of SAFE) write(path.join(BIN, n), '#!/bin/sh\n' + (n === 'pgrep' ? 'exit 1' : 'exit 0') + '\n', 0o755);
  // the made-up service has its version in helper.js, and the launcher in its page
  const pack = (version, extra) => {
    cp.spawnSync('rm', ['-rf', S]);
    const files = Object.assign(
      {
        'config.example.json': '{"options":{}}',
        'compat.json': '{}',
        'helper/helper.js': "const VERSION = '" + version + "';\n",
        'helper/core.js': 'core ' + version,
        'helper/zoom.js': 'zoom ' + version,
        'scripts/10-calmtv-home':
          'echo "start ' + version + ' $* with $(cat ' + at('core.js') + '), ' + '$(cat ' + at('app/index.html') + ')" >> ' + CALLS + '\n',
        'scripts/15-calmtv-debloat': '',
        'scripts/reload-home.sh': 'echo reload >> ' + CALLS + '\n',
        'inputhook/ezinject': '',
        'inputhook/libinputhookpp.so': 'library ' + version,
        'payload/app/index.html': 'page ' + version + '</html>',
        'payload/app/version.json': JSON.stringify({ version }),
      },
      extra || {}
    );
    for (const n of Object.keys(files)) write(path.join(S, n), files[n]);
    fs.copyFileSync(path.join(root, 'scripts/jtool.js'), path.join(S, 'scripts/jtool.js'));
    for (const n of ['tvprofile', 'retain', 'paths', 'netcompat', 'diag'])
      fs.copyFileSync(path.join(root, 'helper', n + '.js'), path.join(S, 'helper', n + '.js'));
  };
  /** answer: what the new service says; fault: shell code after the functions, to break a step */
  const setup = (args, answer, fault) => {
    let own = text
      .replace('export PATH=', 'export PATH=' + BIN + ':')
      .replace('service_answers() {', 'service_answers() { echo "' + (answer || '') + '"; }\nreal_answers() {');
    if (fault) own = own.replace('# ---- the order ----', () => fault);
    write(path.join(S, 'bootstrap.sh'), own);
    fs.writeFileSync(CALLS, '');
    const r = cp.spawnSync('sh', [path.join(S, 'bootstrap.sh')].concat(args), {
      encoding: 'utf8',
      env: Object.assign({}, process.env, { CALMTV_TEST_ROOT: R }),
      timeout: 60000,
    });
    return { code: r.status, out: r.stdout + r.stderr, calls: fs.readFileSync(CALLS, 'utf8') };
  };
  const fresh = version => {
    cp.spawnSync('rm', ['-rf', R]);
    write(path.join(R, 'usr/palm/applications/com.webos.app.home/appinfo.json'), '{"id":"com.webos.app.home","type":"flutter"}');
    cp.spawnSync('mkdir', ['-p', INITD, path.join(R, 'media/developer')]);
    pack(version);
    const r = setup(['install', '--no-start', '--no-debloat']);
    if (r.code) throw new Error('nothing to begin with: ' + r.out);
  };
  const together = v =>
    [read('helper.js').includes("'" + v + "'"), read('core.js') === 'core ' + v, read('zoom.js') === 'zoom ' + v].every(Boolean) &&
    read('app/index.html') === 'page ' + v + '</html>';
  const inArchive = n => cp.spawnSync('tar', ['xzOf', at('backup/service-prev.tgz'), n], { encoding: 'utf8' }).stdout;
  // the power goes after so many files are in place
  const CUT = n => 'n=0; mv() { command mv "$@"; n=$((n + 1)); [ $n -lt ' + n + ' ] || kill -9 $$; }';

  // ---- a TV that has the version with this project's earlier name ----
  for (const old of ['media/developer/cleanyourtv/helper.js', 'var/lib/webosbrew/init.d/10-cleanyourtv-home']) {
    cp.spawnSync('rm', ['-rf', R]);
    write(path.join(R, 'usr/palm/applications/com.webos.app.home/appinfo.json'), '{"id":"com.webos.app.home","type":"flutter"}');
    cp.spawnSync('mkdir', ['-p', INITD, path.join(R, 'media/developer')]);
    write(path.join(R, old), 'the earlier one');
    pack('2.0.0');
    const r = setup(['install', '--no-start', '--no-debloat', '--force']);
    ok(
      r.code === 1 &&
        /earlier name/.test(r.out) &&
        !fs.existsSync(D) &&
        !fs.readdirSync(INITD).some(f => /calmtv/.test(f)) &&
        fs.readFileSync(path.join(R, old), 'utf8') === 'the earlier one',
      'the version with the earlier name is there (' + path.basename(old) + '): nothing is set up beside it, and it stays as it is'
    );
  }

  // ---- cut off, and tried again without a restart ----
  for (const [what, args] of [
    ['the manager', ['update', '2.0.0', '--no-start']],
    ['a setup by hand', ['install', '--no-start', '--no-debloat']],
  ]) {
    fresh('1.0.0');
    pack('2.0.0');
    let r = setup(['update', '2.0.0', '--no-start'], '', CUT(4));
    ok(r.code !== 0 && there('backup/unfinished') && !together('1.0.0') && !together('2.0.0'), 'an update is cut off among its files');
    const good = fs.readFileSync(at('backup/service-prev.tgz'));
    r = setup(args, '', 'save_service() { cp $D/backup/service-prev.tgz $D/backup/seen; exit 1; }');
    ok(
      r.code === 1 && fs.readFileSync(at('backup/seen')).equals(good) && together('1.0.0'),
      what + ' tries again: the version of before is whole first, and its copy untouched until then'
    );
    r = setup(['update', '2.0.0', '--no-start'], '', CUT(6));
    r = setup(args);
    ok(
      r.code === 0 && together('2.0.0') && !there('backup/unfinished') && inArchive('core.js') === 'core 1.0.0' && !fs.existsSync(LOCK),
      'cut off a second time and tried again: the new version is whole, and the way back is still the one of before'
    );
  }

  // its copy is damaged: it goes in without a way back, says so and keeps what is there
  fresh('1.0.0');
  pack('2.0.0');
  setup(['update', '2.0.0', '--no-start'], '', CUT(4));
  fs.writeFileSync(at('backup/service-prev.tgz'), 'half');
  let r = setup(['update', '2.0.0', '--no-start']);
  ok(
    r.code === 0 && /without a way back/.test(r.out) && together('2.0.0') && read('backup/service-prev.tgz.damaged') === 'half',
    'a damaged copy does not keep the owner from a whole version'
  );
  // its launcher is: no boot starts half of the pair, and trying again puts in a whole new one
  const AFTER = 'boot_scripts() { kill -9 $$; }';
  fresh('1.0.0');
  pack('2.0.0');
  setup(['update', '2.0.0', '--no-start'], '', AFTER);
  fs.unlinkSync(at('app.prev/version.json'));
  let core = read('core.js');
  ok(
    [1, 2].every(() => setup(['restore']).code === 1) && there('backup/unfinished') && read('core.js') === core,
    'without the launcher of before no boot puts back the service alone'
  );
  r = setup(['update', '2.0.0', '--no-start']);
  ok(
    r.code === 0 &&
      /without a way back/.test(r.out) &&
      together('2.0.0') &&
      !there('backup/unfinished') &&
      there('app.prev.damaged/index.html'),
    'and an update after it makes a whole pair, with what was left kept beside'
  );
  // the undo of a trial was cut off: only that has the files that belong here
  fs.writeFileSync(at('backup/unfinished'), 'trial\n');
  core = read('core.js');
  ok(
    [['restore'], ['update', '2.0.0', '--no-start']].every(a => {
      const x = setup(a);
      return x.code === 1 && /trial\.sh undo again/.test(x.out);
    }) &&
      read('core.js') === core &&
      read('backup/unfinished') === 'trial\n',
    'the undo of a trial that was cut off is left to that trial'
  );
  // the disk refuses while things are put back: nothing goes over them
  fresh('1.0.0');
  pack('2.0.0');
  setup(['update', '2.0.0', '--no-start'], '', CUT(4));
  const was = fs.readFileSync(at('backup/service-prev.tgz'));
  r = setup(['update', '2.0.0', '--no-start'], '', 'mv() { return 1; }');
  ok(
    r.code === 1 && /storage full/.test(r.out) && there('backup/unfinished') && fs.readFileSync(at('backup/service-prev.tgz')).equals(was),
    'when they cannot be put back it stops, and keeps the copy'
  );
  r = setup(['restore']);
  ok(r.code === 0 && together('1.0.0') && !there('backup/unfinished'), 'the next boot puts them back');
  ok(setup(['restore']).code === 0 && together('1.0.0'), 'and the boot after that has nothing to do');

  // ---- two at once ----
  const other = cp.spawn('sleep', ['60'], { stdio: 'ignore' });
  fs.symlinkSync(String(other.pid), LOCK);
  const before = read('core.js');
  ok(
    [
      ['update', '2.0.0', '--no-start'],
      ['install', '--no-start'],
    ].every(a => {
      const x = setup(a);
      return x.code === 1 && /another setup or update is running/.test(x.out);
    }) &&
      read('core.js') === before &&
      fs.readlinkSync(LOCK) === String(other.pid),
    'a second one does not begin, and leaves the lock of the first'
  );
  await new Promise(done => other.on('exit', done).kill('SIGKILL'));
  r = setup(['update', '2.0.0', '--no-start']);
  ok(r.code === 0 && together('2.0.0') && !fs.existsSync(LOCK), 'the lock of one that is gone holds nobody up');

  // ---- the service and the launcher belong together, whoever is Home ----
  for (const [who, home, off] of [
    ['Calm', '', false],
    ['another Home chosen', 'com.ecklf.luma\n', false],
    ["LG's Home", '', true],
  ]) {
    const begin = () => {
      fresh('1.0.0');
      if (home) write(CHOICE, home);
      if (off) write(at('DISABLE'), '');
      pack('2.0.0');
    };
    const untouched = () => (fs.existsSync(CHOICE) ? fs.readFileSync(CHOICE, 'utf8') : '') === home && there('DISABLE') === off;
    begin();
    r = setup(['update', '2.0.0'], '');
    ok(
      r.code === 1 &&
        /start 2\.0\.0 keep[^\n]*page 2\.0\.0[^\n]*\nstart 1\.0\.0 keep with core 1\.0\.0, page 1\.0\.0/.test(r.calls) &&
        together('1.0.0') &&
        !there('app.prev') &&
        !there('backup/unfinished') &&
        /failed/.test(read('last-error.txt')) &&
        untouched(),
      who + ': the new service never answers, so the earlier service and its launcher start together again'
    );
    begin();
    r = setup(['update', '2.0.0'], '2.0.0');
    ok(
      r.code === 0 && together('2.0.0') && !there('backup/unfinished') && untouched(),
      who + ': it answers, and only then the update is finished'
    );
    begin();
    r = setup(['update', '2.0.0'], '', 'sleep() { kill -9 $$; }');
    ok(there('backup/unfinished') && together('2.0.0'), 'the power goes while it is waited for');
    r = setup(['restore']);
    ok(r.code === 0 && together('1.0.0') && untouched(), 'and the next boot has the pair of before');
  }
  for (const [what, fault, says] of [
    ['the options cannot be saved', 'set_options() { return 1; }', /options could not be saved/],
    [
      'the boot script cannot be linked',
      'ln() { case "$*" in *10-calmtv-home*) return 1 ;; esac; command ln "$@"; }',
      /could not be linked/,
    ],
    [
      'no room for the note that the launcher changes too',
      'printf() { case "$*" in launcher*was*) return 1 ;; esac; command printf "$@"; }',
      /launcher could not be copied/,
    ],
    ['the launcher stops between its two moves', 'mv() { case "$*" in *app.new*) return 1 ;; esac; command mv "$@"; }', /./],
  ]) {
    fresh('1.0.0');
    pack('2.0.0');
    r = setup(['update', '2.0.0', '--no-start'], '', fault);
    if (there('backup/unfinished')) setup(['restore']);
    ok(r.code === 1 && says.test(r.out) && together('1.0.0') && !there('backup/unfinished'), what + ': the earlier pair stays');
  }
});
