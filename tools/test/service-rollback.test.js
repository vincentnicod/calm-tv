// The way back of an update (scripts/bootstrap.sh): only its functions for files, never the script itself or its control of programs. A made-up
// package and an installed version in two folders; what is compared is every file with its bytes and its rights.
const fs = require('fs'),
  path = require('path'),
  cp = require('child_process');
const { root, tmp, ok, run } = require('./lib');
run(async () => {
  const text = fs.readFileSync(path.join(root, 'scripts/bootstrap.sh'), 'utf8');
  const part = (from, to) => {
    const at = text.indexOf('\n' + from),
      end = text.indexOf('\n' + to, at);
    if (at < 0 || end <= at) throw new Error('bootstrap.sh has no ' + from);
    return text.slice(at, end);
  };
  const functions = [
    part('put() {', '# something failed'),
    part('digest() {', '# What the package puts'),
    part('targets() (', 'SAVED='),
    part('copy_files() {', '# ---- the launcher'),
    part('install_launcher() {', '# ----'),
  ].join('\n');
  const D = path.join(tmp, 'installed'),
    S = path.join(tmp, 'package'),
    at = n => path.join(D, n),
    read = n => fs.readFileSync(at(n), 'utf8'),
    there = n => fs.existsSync(at(n)),
    archive = at('backup/service-prev.tgz'),
    mark = at('backup/unfinished');
  const write = (dir, files) => {
    for (const n of Object.keys(files)) {
      cp.spawnSync('mkdir', ['-p', path.dirname(path.join(dir, n))]);
      fs.writeFileSync(path.join(dir, n), files[n]);
      fs.chmodSync(
        path.join(dir, n),
        /ezinject|wireguard-go|\.sh$/.test(n) ? 0o755 : /^(live|vpn)\/.*(json|conf)$/.test(n) ? 0o600 : 0o644
      );
    }
  };
  const VERSIONS = {
    // a release, a test build with more in it, and one of long ago without some parts
    stable: { build: '', more: {} },
    test: {
      build: 'b0123456',
      more: {
        'helper/new-only.js': 'n',
        'scripts/new.sh': 'n',
        'inputhook/more.so': 'n',
        'licenses/new': 'n',
        'vpn/wireguard-go': 'tunnel 2',
      },
    },
    other: { build: 'a1234567', more: { 'helper/other.js': 'o', 'vpn/wireguard-go': 'tunnel 1' } },
    old: { build: '', more: {}, without: /^(licenses|vpn)/ },
  };
  const pack = which => {
    const v = VERSIONS[which];
    const files = Object.assign(
      {
        'config.example.json': '{}',
        'compat.json': '{}',
        'helper/helper.js': "const VERSION = '1.0.0'; // " + which,
        'helper/core.js': 'core ' + which,
        'scripts/10-cleanyourtv-home': 'boot ' + which,
        'scripts/15-cleanyourtv-debloat': 'debloat ' + which,
        'scripts/watchdog.sh': 'watchdog ' + which,
        'inputhook/ezinject': 'ezinject ' + which,
        'inputhook/libinputhookpp.so': 'library ' + which,
        'licenses/lib': 'licence ' + which,
        'payload/app/index.html': which + '</html>',
        'payload/app/version.json': '{"version":"1.0.0"}',
      },
      v.build ? { BUILD: v.build + '\n', 'payload/app/BUILD': v.build + '\n' } : {},
      v.more
    );
    for (const n of Object.keys(files)) if (v.without && v.without.test(n)) delete files[n];
    cp.spawnSync('rm', ['-rf', S]);
    write(S, files);
  };
  /** Runs functions of the script with the package of that name. before: shell code first, to break a step. */
  const sh = (which, command, before) => {
    if (which) pack(which);
    const r = cp.spawnSync('sh', ['-c', [functions, 'say() { :; }; J=false; sync() { :; }', before || '', command].join('\n')], {
      env: Object.assign({}, process.env, { D, S, R: '' }),
      encoding: 'utf8',
    });
    return r.status;
  };
  const NEWER = 'J=true'; // the launcher of the package is newer than the one there
  const own = {
    'config.json': '{"dock":["film"]}',
    'native/profile.json': '{"own":1}',
    'native/pictures/one.jpg': 'picture',
    'live/settings.json': '{"playlistUrl":"made-up"}',
    'vpn/one.conf': 'made-up key',
    'my-notes.txt': 'mine',
    'mine.sh': 'mine too',
    'licenses/own': 'mine as well',
  };
  const install = (which, files) => {
    cp.spawnSync('rm', ['-rf', D]);
    fs.mkdirSync(D);
    fs.mkdirSync(at('backup'));
    if (sh(which, 'copy_files && install_launcher && finished', NEWER)) throw new Error('no ' + which + ' to begin with');
    write(D, files || own);
    fs.chmodSync(at('config.json'), 0o600);
  };
  /** every file with its rights and bytes, without what the update keeps for itself */
  const inventory = () => {
    const out = {};
    (function walk(dir) {
      for (const n of fs.readdirSync(at(dir)).sort()) {
        const f = path.join(dir, n);
        if (/^backup\/|^app\.prev/.test(f)) continue;
        if (fs.statSync(at(f)).isDirectory()) walk(f);
        else out[f] = (fs.statSync(at(f)).mode & 0o777).toString(8) + ' ' + read(f);
      }
    })('');
    return out;
  };
  const differ = (a, b) => [...new Set(Object.keys(a).concat(Object.keys(b)))].filter(n => a[n] !== b[n]).join(', ');
  const update = 'save_service && copy_files && install_launcher && finished';

  // there and back again: the exact files of before, whatever was added, replaced or missing
  for (const [old, next] of [
    ['stable', 'test'],
    ['test', 'stable'],
    ['other', 'test'],
    ['test', 'other'],
    ['old', 'test'],
  ]) {
    install(old);
    const before = inventory();
    const status = sh(next, update, NEWER);
    const after = inventory();
    ok(
      status === 0 &&
        !there('backup/unfinished') &&
        !there('files.new') &&
        read('helper.js').endsWith(next) &&
        differ(before, after) !== '',
      old + ' to ' + next + ': the update is complete, and says so'
    );
    install(old);
    sh(next, 'save_service && copy_files && install_launcher', NEWER);
    const fd = fs.openSync(at('inputhook/libinputhookpp.so'), 'r');
    const back = sh('', 'restore_service');
    const left = differ(before, inventory());
    ok(back === 0 && left === '' && !fs.existsSync(mark), next + ' back to ' + old + ': every file as it was' + (left && ', not ' + left));
    ok(
      fs.readFileSync(fd, 'utf8') === 'library ' + next && read('inputhook/libinputhookpp.so') === 'library ' + old,
      'and a library that is loaded is not written over'
    );
    fs.closeSync(fd);
  }

  // somebody tries again after the power went: the one good copy stays the way back
  install('stable');
  const whole = inventory();
  sh('test', 'save_service');
  const good = fs.readFileSync(archive);
  fs.writeFileSync(at('core.js'), 'core test');
  ok(sh('', 'save_service') !== 0 && good.equals(fs.readFileSync(archive)), 'a mixture is never kept as the version of before');
  ok(sh('', 'restore_service') === 0 && differ(whole, inventory()) === '', 'and the copy puts back all of it');

  // the way back is cut off as well, twice
  sh('test', 'save_service && copy_files && install_launcher', NEWER);
  const cut = n => 'n=0; mv() { n=$((n + 1)); [ $n -le ' + n + ' ] || exit 1; command mv "$@"; }';
  ok(
    sh('', 'restore_service', cut(1)) === 1 && fs.existsSync(mark) && sh('', 'restore_service', cut(4)) === 1 && fs.existsSync(mark),
    'a way back that stops is not taken for done'
  );
  ok(sh('', 'restore_service') === 0 && differ(whole, inventory()) === '', 'and goes on from there');

  // a copy that cannot be used, or was never made
  ok(sh('test', 'save_service', 'tar() { return 1; }') !== 0 && !fs.existsSync(mark), 'without a copy nothing begins');
  ok(sh('', 'save_service') === 0, 'with one it does');
  const kept = fs.readFileSync(archive);
  fs.writeFileSync(archive, kept.slice(0, 30));
  const now = inventory();
  ok(
    sh('', 'restore_service') === 2 && differ(now, inventory()) === '' && fs.existsSync(mark),
    'a damaged copy is told from a disk that refuses'
  );
  fs.unlinkSync(archive);
  ok(sh('', 'restore_service') === 2, 'so is a missing one');

  // one of before this version: it does not say what the update added
  install('stable');
  sh('test', 'save_service');
  cp.spawnSync(
    'tar',
    ['czf', archive, 'helper.js', 'core.js', 'watchdog.sh', '10-cleanyourtv-home', '15-cleanyourtv-debloat', 'inputhook'],
    { cwd: D }
  );
  sh('', 'copy_files');
  ok(
    sh('', 'restore_service') === 0 && read('core.js') === 'core stable' && there('new-only.js') && !there('BUILD') && !fs.existsSync(mark),
    'an older copy puts back what it has, and guesses nothing about the rest'
  );

  // a step of the update that fails is seen, and what is needed for the way back is still there
  for (const [what, fault] of [
    ['a copy that says it failed', 'cp() { return 1; }'],
    [
      'a short copy that says nothing',
      'cp() { command cp "$@"; case "$*" in */core.js*) for t; do :; done; printf x > "$t/core.js" ;; esac; }',
    ],
    ['rights that cannot be set', 'chmod() { return 1; }'],
    ['rights of the settings', 'chmod() { case "$*" in *config.json) return 1 ;; esac; command chmod "$@"; }'],
    ['the last renaming', 'mv() { case "$*" in *files.new/helper.js*) return 1 ;; esac; command mv "$@"; }'],
    ['a licence without room', 'cp() { case "$*" in *licenses*) printf x > "$2"; return 1 ;; esac; command cp "$@"; }'],
    ['a file that changed after it was copied', 'rmdir() { command rmdir "$@"; printf x > "$D/core.js"; }'],
    ['a note that cannot be removed', 'rm() { case "$*" in *unfinished) return 1 ;; esac; command rm "$@"; }'],
    ['a note that is still there', 'rm() { case "$*" in *unfinished) return 0 ;; esac; command rm "$@"; }'],
  ]) {
    install('stable');
    const was = inventory();
    ok(
      sh('test', update, NEWER + '\n' + fault) !== 0 &&
        fs.existsSync(mark) &&
        sh('', 'restore_service') === 0 &&
        differ(was, inventory()) === '',
      'an update stops at ' + what + ', and the version of before comes back whole'
    );
  }

  // the launcher: the page and the service go back together, also from between its two moves. A newer one of its own is not touched
  install('stable');
  sh(
    'test',
    'save_service && copy_files && install_launcher',
    NEWER + '\nmv() { case "$*" in *app.new*) exit 1 ;; esac; command mv "$@"; }'
  );
  ok(!there('app') && there('app.prev'), 'cut off between the two moves of the launcher');
  fs.writeFileSync(at('home-overlay.staged'), '');
  ok(
    sh('', 'restore_service') === 0 && read('app/index.html') === 'stable</html>' && !there('app.prev') && !there('home-overlay.staged'),
    'the launcher of before is back, and staged again'
  );
  install('stable');
  write(D, {
    'app/index.html': 'newer</html>',
    'app/version.json': '{"version":"2.0.0"}',
    'app.prev/index.html': 'x</html>',
    'app.prev/version.json': '{}',
  });
  VERSIONS.test.build = ''; // a release: only its number counts
  sh('test', 'save_service && copy_files && install_launcher');
  VERSIONS.test.build = 'b0123456';
  ok(
    sh('', 'restore_service') === 0 && read('app/index.html') === 'newer</html>' && read('app.prev/index.html') === 'x</html>',
    'a launcher that was newer than the package stays, with the one it keeps itself'
  );

  // the launcher of before cannot be read, is not whole or is another one: nothing is put back beside it, and nothing is forgotten
  const BOTH = 'save_service && copy_files && install_launcher';
  const both = () => read('helper.js').endsWith('stable') && read('app/index.html') === 'stable</html>';
  for (const [what, spoil, fault, code] of [
    ['its version is missing', () => fs.unlinkSync(at('app.prev/version.json')), '', 2],
    ['its page is another one', () => fs.writeFileSync(at('app.prev/index.html'), 'x</html>'), '', 2],
    ['all of it is gone', () => fs.renameSync(at('app.prev'), at('away')), '', 2],
    ['its page cannot be read once', null, 'digest() { return 1; }', 1],
    ['the note cannot be read', null, 'cat() { case "$*" in *unfinished*) return 1 ;; esac; command cat "$@"; }', 1],
    ['the note says something else', () => fs.writeFileSync(mark, 'laun'), '', 1],
    ['the note does not say which launcher', () => fs.writeFileSync(mark, 'launcher\n'), '', 2],
    ['the first move fails', null, 'mv() { case "$*" in "app app.new") return 1 ;; esac; command mv "$@"; }', 1],
    ['the second move fails', null, 'mv() { case "$*" in "app.prev app") return 1 ;; esac; command mv "$@"; }', 1],
  ]) {
    install('stable');
    const wasThere = inventory();
    sh('test', BOTH, NEWER);
    const note = fs.readFileSync(mark),
      copy = fs.readFileSync(archive),
      kept = ['index.html', 'version.json'].map(n => read('app.prev/' + n));
    if (spoil) spoil();
    const present = inventory();
    const codes = [1, 2].map(() => sh('', 'restore_service', fault));
    ok(
      codes.every(c => c === code) &&
        fs.existsSync(mark) &&
        copy.equals(fs.readFileSync(archive)) &&
        (/move fails/.test(what) || differ(present, inventory()) === ''),
      what + ': twice it stops, the note and the copy stay' + (/move/.test(what) ? '' : ', and no file is touched')
    );
    if (there('away')) fs.renameSync(at('away'), at('app.prev'));
    if (spoil) {
      fs.writeFileSync(mark, note);
      ['index.html', 'version.json'].forEach((n, i) => fs.writeFileSync(at('app.prev/' + n), kept[i]));
    }
    ok(
      sh('', 'restore_service') === 0 && both() && !there('app.prev') && !fs.existsSync(mark) && differ(wasThere, inventory()) === '',
      'and once that is over, the pair of before is back'
    );
  }
  // the cuts that are no fault: before the first move, and after each one of the way back
  install('stable');
  sh('test', BOTH, NEWER + '\nmv() { case "$*" in *"/app $D/app.prev") exit 1 ;; esac; command mv "$@"; }');
  ok(
    /^launcher/.test(fs.readFileSync(mark, 'utf8')) &&
      !there('app.prev') &&
      sh('', 'restore_service') === 0 &&
      both() &&
      !fs.existsSync(mark),
    'cut off before the launcher moved: the one in place is the one of before'
  );
  for (const move of ['app app.new', 'app.prev app']) {
    install('stable');
    sh('test', BOTH, NEWER);
    const stops = sh('', 'restore_service', 'mv() { command mv "$@"; case "$*" in "' + move + '") exit 1 ;; esac; }');
    ok(
      stops === 1 && fs.existsSync(mark) && sh('', 'restore_service') === 0 && both() && !fs.existsSync(mark),
      'the way back cut off after "' + move + '" is finished by the next one'
    );
  }
});
