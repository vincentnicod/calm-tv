// The shell side: the scripts parse, and the setup keeps the options the user chose (issues 6 and 7).
const fs = require('fs'),
  path = require('path'),
  cp = require('child_process'),
  crypto = require('crypto');
const { root, tmp, ok, run } = require('./lib');

run(async () => {
  const scripts = fs
    .readdirSync(path.join(root, 'scripts'))
    .filter(f => !/\.js$/.test(f))
    .map(f => path.join('scripts', f))
    .concat(['install.sh', 'uninstall.sh', 'tools/diagnose.sh']);
  for (const f of scripts) {
    const r = cp.spawnSync('sh', ['-n', path.join(root, f)], { encoding: 'utf8' });
    ok(r.status === 0, 'shell syntax ' + f + (r.status ? ': ' + r.stderr : ''));
  }
  // tools/check.sh: only the pinned Node 8.12.0 counts. Where it cannot run or is not there, the rest runs and the end is incomplete;
  // another program in its place stops everything before a single test
  {
    const dir = path.join(tmp, 'check'),
      bin = path.join(dir, 'bin'),
      cache = path.join(dir, 'cache', 'cleanyourtv'),
      name = 'node-v8.12.0-darwin-x64',
      kept = path.join(cache, name + '.tar.gz');
    cp.spawnSync('mkdir', ['-p', bin, path.join(dir, 'tools')]);
    const source = fs.readFileSync(path.join(root, 'tools', 'check.sh'), 'utf8'),
      pin = (/P=darwin-x64; +H=([0-9a-f]{64})/.exec(source) || [])[1];
    ok(!!pin, 'check.sh pins the archive of Node 8.12.0');
    const put = (f, text) => fs.writeFileSync(f, '#!/bin/sh\n' + text + '\n', { mode: 0o755 });
    put(path.join(bin, 'uname'), 'case "$1" in -s) echo Darwin ;; -m) echo arm64 ;; *) echo Darwin arm64 ;; esac');
    put(path.join(bin, 'curl'), 'echo DOWNLOAD; exit 1');
    put(path.join(bin, 'node'), '[ "$1" = --version ] && echo v24.0.0 || echo "modern $*"');
    // a program that says a version and with which word it ran something; the old browsers end with $BROWSERS
    const program = (into, version, word) => {
      const at = path.join(into, name, 'bin');
      cp.spawnSync('mkdir', ['-p', at]);
      put(
        path.join(at, 'node'),
        '[ "$1" = --version ] && { ' +
          (version ? 'echo ' + version : ':') +
          '; exit; }\necho "' +
          word +
          ' $*"\ncase "$1" in *oldchrome.js) exit ${BROWSERS:-0} ;; esac'
      );
    };
    // the cache holds an archive with this program (null: none), and what else the case puts there
    const check = (version, more) => {
      const o = Object.assign({ rosetta: true, pinned: true, args: ['--chromium'] }, more);
      cp.spawnSync('rm', ['-rf', cache, path.join(dir, 'made')]);
      cp.spawnSync('mkdir', ['-p', cache]);
      if (version !== null) {
        program(path.join(dir, 'made'), version, 'eight');
        cp.spawnSync('tar', ['-czf', kept, '-C', path.join(dir, 'made'), name]);
      }
      if (o.unpacked) program(cache, o.unpacked, 'exchanged');
      const sum = version === null ? '' : crypto.createHash('sha256').update(fs.readFileSync(kept)).digest('hex');
      fs.writeFileSync(path.join(dir, 'tools', 'check.sh'), o.pinned && sum ? source.replace(pin, sum) : source);
      put(path.join(bin, 'arch'), 'exit ' + (o.rosetta ? 0 : 1));
      const r = cp.spawnSync('sh', [path.join(dir, 'tools', 'check.sh')].concat(o.args), {
        env: Object.assign({}, process.env, {
          PATH: bin + ':' + process.env.PATH,
          XDG_CACHE_HOME: path.join(dir, 'cache'),
          BROWSERS: String(o.browsers || 0),
          CYTV_OFFLINE: o.offline ? '1' : '',
        }),
        encoding: 'utf8',
      });
      return { code: r.status, out: r.stdout + r.stderr };
    };
    const expect = (r, code, yes, no, text) =>
      ok(r.code === code && yes.every(x => x.test(r.out)) && !no.test(r.out), text + (r.code === code ? '' : ': ' + r.code + ' ' + r.out));
    const passed = /all checks passed/,
      anyTest = /tools\/test\.js|oldchrome|all checks passed/;
    expect(
      check('v8.12.0', { rosetta: false }),
      3,
      [
        /NOT RUN: Node 8\.12\.0/,
        /INCOMPLETE.*Node 8\.12\.0, Chromium 68 and Chromium 79 did not run/,
        /modern tools\/test\.js --as-node8 --quiet/,
        /modern tools\/test\.js --quiet/,
      ],
      /all checks passed|DOWNLOAD|eight|oldchrome/,
      'check.sh without a Node 8 that runs is incomplete, not passed'
    );
    expect(
      check('v8.12.0', { unpacked: 'v8.12.0' }),
      0,
      [/eight tools\/test\.js --quiet/, /eight tools\/oldchrome\.js/, passed],
      /as-node8|NOT RUN|exchanged|DOWNLOAD/,
      'with one it runs the tests and the old browsers, from the archive and not from what lies unpacked in the cache'
    );
    expect(
      check(null, { unpacked: 'v8.12.0' }),
      3,
      [/DOWNLOAD/, /NOT RUN: Node 8\.12\.0 is not in the cache and could not be downloaded/, /INCOMPLETE/],
      /exchanged|all checks passed/,
      'a program in the cache without its archive is nobody known: not started, incomplete'
    );
    expect(
      check(null, { offline: true }),
      3,
      [/NOT RUN: Node 8\.12\.0 is not in the cache, and CYTV_OFFLINE forbids a download/, /INCOMPLETE/],
      /DOWNLOAD|all checks passed/,
      'with CYTV_OFFLINE it does not even try'
    );
    for (const [version, says] of [
      ['v8.11.4', 'v8.11.4'],
      ['v24.0.0', 'v24.0.0'],
      ['', 'nothing'],
    ])
      expect(
        check(version, { args: [] }),
        1,
        [new RegExp('FAIL this is not Node 8\\.12\\.0, it says: ' + says)],
        anyTest,
        'a program that says ' + says + ' stops it before the first test'
      );
    const other = check('v8.12.0', { pinned: false });
    expect(other, 1, [/FAIL .* was not the pinned Node 8\.12\.0/], anyTest, 'so does another archive, whatever its program says');
    ok(!fs.existsSync(kept), 'which is deleted, so that the next run gets the right one');
    expect(
      check('v8.12.0', { browsers: 3 }),
      3,
      [/eight tools\/test\.js/, /INCOMPLETE: what ran has passed\. Chromium 68 and Chromium 79 did not run/],
      passed,
      'old browsers that did not run make it incomplete'
    );
    expect(check('v8.12.0', { browsers: 1 }), 1, [/eight tools\/oldchrome/], /all checks passed|INCOMPLETE/, 'and failed ones a failure');
  }
  // the boot watchdog falls back to LG's Home after 6 missed checks: it must ask something the service answers without luna, or a
  // busy app manager (slower than curl's 3 s) would look like a dead service
  {
    const home = fs.readFileSync(path.join(root, 'scripts', 'watchdog.sh'), 'utf8');
    const probe = (/curl [^\n]*http:\/\/127\.0\.0\.1:8765(\/api\/[\w-]+)/.exec(home) || [])[1];
    const answer = (/\n\s*if \(u === '\/api\/version'\)([^\n]*)/.exec(fs.readFileSync(path.join(root, 'helper', 'helper.js'), 'utf8')) ||
      [])[1];
    ok(
      probe === '/api/version' && !!answer && !/luna/.test(answer),
      "the boot watchdog checks /api/version, which the service answers without asking the TV's app manager"
    );
  }
  // the debloat's undo unmounts /etc/hosts only while our RAM copy is on top: a table mounted over it later is another tool's
  {
    const undo = fs.readFileSync(path.join(root, 'scripts', 'debloat-undo.sh'), 'utf8');
    ok(
      /\[ -e \/tmp\/cleanyourtv-hosts\.mounted \] && \[ \/etc\/hosts -ef \/tmp\/cleanyourtv-hosts \]; then umount \/etc\/hosts/.test(undo),
      "the debloat's undo leaves a hosts table mounted over ours alone"
    );
  }
  // admanager runs: Disney+ and HBO Max wait for it at start. An earlier stub is lifted by the next run, and the undo still removes it
  {
    const stop = fs.readFileSync(path.join(root, 'scripts', 'debloat-stop.sh'), 'utf8'),
      undo = fs.readFileSync(path.join(root, 'scripts', 'debloat-undo.sh'), 'utf8');
    ok(
      /for b in acr2 sportsalarm adoverlay-service; do/.test(stop) &&
        /admanager\$\/ \{print \$2\}/.test(stop) &&
        /for b in acr2 admanager/.test(undo),
      'the debloat leaves admanager running and lifts a stub left by an earlier version'
    );
  }
  // watchdog.sh with stand-ins for the TV's programs: curl answers or not, the service runs or not, a file says whether our Home is mounted
  {
    const w = path.join(tmp, 'wd'),
      fb = path.join(w, 'bin'),
      L = path.join(w, 'cytv'),
      slog = path.join(w, 'svc.log'),
      calls = path.join(w, 'calls'),
      mounts = path.join(w, 'mounts');
    cp.spawnSync('mkdir', ['-p', fb, L]);
    const tool = (n, s) => fs.writeFileSync(path.join(fb, n), '#!/bin/sh\n' + s + '\n', { mode: 0o755 });
    tool('curl', '[ -f ' + w + '/answers ]');
    tool('pgrep', 'case "$2" in *ootstrap*) [ -f ' + w + '/updating ];; *) [ -f ' + w + '/alive ];; esac');
    tool('node', 'echo start >> ' + calls);
    tool('pkill', 'echo kill >> ' + calls + '; rm -f ' + w + '/alive');
    // each check is one sleep: the run ends after 12 of them
    tool(
      'sleep',
      'n=$(cat ' + w + '/n 2>/dev/null); n=$((n+1)); echo $n > ' + w + '/n; [ $n -ge 12 ] && rm -f ' + L + '/helper.js; exit 0'
    );
    fs.writeFileSync(path.join(L, 'undo-home.sh'), 'echo undo "$1" >> ' + calls + '\n');
    const watch = opts => {
      for (const f of ['answers', 'alive', 'updating', 'n', 'calls', 'svc.crash.log']) cp.spawnSync('rm', ['-f', path.join(w, f)]);
      for (const f of opts.files || []) fs.writeFileSync(path.join(w, f), '');
      fs.writeFileSync(path.join(L, 'helper.js'), '');
      fs.writeFileSync(slog, 'the last words\n');
      fs.writeFileSync(mounts, opts.mounted ? 'x /usr/palm/applications/com.webos.app.home ext4 rw 0 0\n' : '');
      const env = {
        CYTV_BIN: fb,
        CYTV_DIR: L,
        CYTV_BOOT_LOG: path.join(w, 'boot.log'),
        CYTV_SERVICE_LOG: slog,
        CYTV_MOUNTS: mounts,
        CYTV_BUSY_CHECKS: String(opts.busyMax || 60),
      };
      cp.spawnSync('sh', [path.join(root, 'scripts', 'watchdog.sh')], { env: Object.assign({}, process.env, env) });
      for (let i = 0; i < 40 && opts.settle && !fs.existsSync(calls); i++) cp.spawnSync('/bin/sleep', ['0.05']);
      cp.spawnSync('/bin/sleep', ['0.2']);
      return fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n') : [];
    };
    ok(watch({ files: ['answers'], mounted: true }).length === 0, 'watchdog: a service that answers is left alone');
    let c = watch({ mounted: true, settle: true });
    ok(
      c.filter(x => x === 'undo temp').length === 1 && c.filter(x => x === 'start').length >= 3 && c.filter(x => x === 'start').length < 12,
      "watchdog: a dead service is started again, less and less often, and LG's Home comes back once: " + c.join()
    );
    ok(/the last words/.test(fs.readFileSync(path.join(w, 'svc.crash.log'), 'utf8')), 'watchdog: the log of the run that ended is kept');
    c = watch({ mounted: false, settle: true });
    ok(c.indexOf('start') >= 0 && c.indexOf('undo temp') < 0, "watchdog: while LG's Home shows, the service is still started again");
    c = watch({ files: ['alive'], mounted: true, settle: true });
    ok(
      c[0] === 'kill' && c[1] === 'start' && c.indexOf('undo temp') > 1,
      'watchdog: a service that runs but hangs is stopped after 30 seconds and started again: ' + c.join()
    );
    ok(watch({ files: ['updating'], mounted: true }).length === 0, 'watchdog: nothing is done while an update is at work');
    c = watch({ files: ['updating'], mounted: true, busyMax: 3, settle: true });
    ok(c.indexOf('start') >= 0, 'watchdog: an update that stays stuck is no longer waited for: ' + c.join());
  }
  // going to LG's Home (seen on an LG C4, webOS 25): the web engine is not restarted with sam and keeps our page; a killed page process is
  // reopened by the engine from the unmounted folder ("file not found", -6), and sam reopens Home whenever it is closed. So the page is
  // closed through the engine (killApp) only after sam restarted, when sam's reopening brings LG's own Home
  {
    const undo = fs.readFileSync(path.join(root, 'scripts', 'undo-home.sh'), 'utf8');
    const fns = (/\nweb_home_pid\(\)[^\n]*\nclose_web_home\(\) \{[\s\S]*?\n\}\n/.exec(undo) || [''])[0];
    const body = undo.replace(fns, '\n');
    const first = body.indexOf('close_web_home'),
      sam = body.indexOf('systemctl restart sam');
    ok(
      !!fns && sam > 0 && first > sam && !/pkill -f "\[a\]pp-id=com\.webos\.app\.home"/.test(body),
      'undo-home.sh closes our Home page through the web engine only after sam restarted, and never kills its process outside close_web_home'
    );
    // close_web_home with stand-ins for the TV's tools: the page's process id is kept in a file
    const fb = path.join(tmp, 'webhome-bin'),
      log = path.join(tmp, 'webhome.log'),
      pidf = path.join(tmp, 'webhome.pid'),
      modef = path.join(tmp, 'webhome.mode');
    cp.spawnSync('mkdir', ['-p', fb]);
    const tool = (n, s) => fs.writeFileSync(path.join(fb, n), '#!/bin/sh\n' + s + '\n', { mode: 0o755 });
    tool(
      'luna-send',
      'echo "luna $*" >> ' +
        log +
        '; case "$(cat ' +
        modef +
        ')" in gone) : > ' +
        pidf +
        ';; reopened) echo 22222 > ' +
        pidf +
        ';; esac; exit 0'
    );
    tool('pgrep', 'p=$(cat ' + pidf + '); [ -n "$p" ] && echo "$p"');
    tool('pkill', 'echo "pkill $*" >> ' + log + '; : > ' + pidf);
    tool('sleep', 'exit 0');
    const runClose = mode => {
      fs.writeFileSync(pidf, '11008\n');
      fs.writeFileSync(modef, mode);
      fs.writeFileSync(log, '');
      cp.spawnSync('sh', ['-c', fns + '\nclose_web_home'], { env: Object.assign({}, process.env, { PATH: fb + ':' + process.env.PATH }) });
      return fs.readFileSync(log, 'utf8');
    };
    const gone = runClose('gone'),
      reopened = runClose('reopened'),
      refuses = runClose('refuses');
    ok(
      /luna -n 1 -w 5000 luna:\/\/com\.palm\.webappmanager\/killApp \{"appId":"com\.webos\.app\.home"\}/.test(gone) && !/pkill/.test(gone),
      'the web engine is asked to close the page (killApp), and nothing is killed when it does'
    );
    ok(/killApp/.test(reopened) && !/pkill/.test(reopened), 'a page sam reopened (a new process) is not killed');
    ok(
      /killApp[\s\S]*\npkill -f \[a\]pp-id=com\.webos\.app\.home/.test(refuses),
      'the same page still there after 5 s is killed as a last resort'
    );
  }
  // appkey.sh (a remote button given to an app): launches only an app id, never anything a shell would read
  {
    const fb = path.join(tmp, 'appkey-bin'),
      log = path.join(tmp, 'appkey.log');
    cp.spawnSync('mkdir', ['-p', fb]);
    fs.writeFileSync(path.join(fb, 'luna-send'), '#!/bin/sh\necho "$@" >> ' + log + '\n', { mode: 0o755 });
    const ak = a =>
      cp.spawnSync('sh', [path.join(root, 'scripts', 'appkey.sh'), a], {
        env: Object.assign({}, process.env, { PATH: process.env.PATH + ':' + fb }),
      });
    const good = ak('com.webos.app.hdmi1');
    const bad = [ak('x;reboot'), ak('$(id)'), ak('a b'), ak('')];
    const said = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    ok(
      good.status === 0 &&
        /launch \{"id":"com\.webos\.app\.hdmi1"\}/.test(said) &&
        said.trim().split('\n').length === 1 &&
        bad.every(x => x.status === 1),
      'appkey.sh launches the app it is given and refuses anything that is not an app id'
    );
    // __quick asks the service for the Quick settings panel (curl to 127.0.0.1; nothing listens here) and launches nothing itself
    const q = ak('__quick');
    const after = fs.readFileSync(log, 'utf8');
    ok(q.status === 0 && after === said, 'appkey.sh __quick opens the Quick settings panel through the service, not as an app');
  }
  const jt = path.join(root, 'scripts', 'jtool.js'),
    cfg = path.join(tmp, 'config.json');
  const opts = function () {
    return cp.spawnSync(process.execPath, [jt, 'options', cfg].concat([].slice.call(arguments)), { encoding: 'utf8' });
  };
  fs.writeFileSync(cfg, JSON.stringify({ options: { inputKey: false, debloat: false, liveTv: false }, keep: 1 }));
  let r = opts('', '');
  let c = JSON.parse(fs.readFileSync(cfg, 'utf8'));
  ok(
    r.status === 0 && c.options.inputKey === false && c.options.debloat === false && c.options.liveTv === false && c.keep === 1,
    'an update (no values) keeps Input key, Debloat and Live TV as they were'
  );
  ok(/\(kept\)/.test(r.stdout), 'the setup log says the options were kept');
  r = opts('1', '1');
  c = JSON.parse(fs.readFileSync(cfg, 'utf8'));
  ok(
    c.options.inputKey === true && c.options.debloat === true && /were/.test(r.stdout),
    'setup with values sets them and says what they were'
  );
  fs.writeFileSync(cfg, '{}');
  opts('', '');
  c = JSON.parse(fs.readFileSync(cfg, 'utf8'));
  ok(c.options.inputKey === true && c.options.debloat === true, 'a first install without values defaults both to on');
  fs.chmodSync(cfg, 0o600);
  const ino = fs.statSync(cfg).ino;
  opts('', '');
  ok(fs.statSync(cfg).ino === ino, 'an update that changes no option does not write the file');
  opts('0', '');
  ok(
    fs.statSync(cfg).ino !== ino && (fs.statSync(cfg).mode & 0o777) === 0o600 && !fs.existsSync(cfg + '.part'),
    'a change is a new file with the access of the one before'
  );
  for (const bad of ['', '{"dock": ["fi', '[1]', 'null']) {
    fs.writeFileSync(cfg, bad);
    r = opts('1', '1');
    r = opts('1', '1');
    ok(
      r.status === 0 &&
        fs.readFileSync(cfg + '.damaged', 'utf8') === bad &&
        !fs.existsSync(cfg + '.damaged-2') &&
        JSON.parse(fs.readFileSync(cfg, 'utf8')).options.debloat,
      'a damaged file is kept beside the new one, once: ' + JSON.stringify(bad)
    );
    fs.unlinkSync(cfg + '.damaged');
  }
  fs.unlinkSync(cfg);
  ok(opts('', '').status === 0 && JSON.parse(fs.readFileSync(cfg, 'utf8')).options.debloat === true, 'only a missing one is none yet');
  // the uninstall takes out our binds and no other, also one that opens an app of ours
  const binds = path.join(tmp, 'keybinds.json'),
    others = { 5: { command: 'luna-send com.cleanyourtv.calm' }, 6: { command: 'sh /home/root/own.sh' }, 7: {} };
  const ours = {
    241: { command: 'sh /media/developer/cleanyourtv/inputkey.sh' },
    8: { command: 'sh /media/developer/cleanyourtv/appkey.sh x' },
  };
  const rmbind = () => cp.spawnSync(process.execPath, [jt, 'rmbind', binds], { encoding: 'utf8' }).status;
  fs.writeFileSync(binds, JSON.stringify(Object.assign({}, ours, others)));
  ok(rmbind() === 0 && fs.readFileSync(binds, 'utf8') === JSON.stringify(others), 'only the binds that run a script of ours are removed');
  const at = fs.statSync(binds).ino;
  ok(rmbind() === 0 && fs.statSync(binds).ino === at && !fs.existsSync(binds + '.tmp'), 'without one the file is not written');
  fs.writeFileSync(binds, '{"5": ');
  ok(rmbind() === 0 && fs.readFileSync(binds, 'utf8') === '{"5": ', 'nor one that cannot be read');
  const half = '{"241": {"command": "sh /media/developer/cleanyourtv/inp';
  fs.writeFileSync(binds, half);
  ok(rmbind() === 1 && fs.readFileSync(binds, 'utf8') === half, 'but one that names our folder is reported: a bind of ours can be in it');
  fs.unlinkSync(binds);
  ok(rmbind() === 0 && !fs.existsSync(binds), 'without the file there is no bind');
  // debloat-undo.sh check: is anything of the debloat left? It only reads
  {
    const text = fs.readFileSync(path.join(root, 'scripts', 'debloat-undo.sh'), 'utf8'),
      only = text.slice(0, text.indexOf('\nfi\n') + 4),
      mounts = path.join(tmp, 'check-mounts'),
      hosts = path.join(tmp, 'check-hosts');
    const left = (m, h) => {
      for (const f of [mounts, hosts]) if (fs.existsSync(f)) fs.unlinkSync(f);
      if (m !== null) fs.writeFileSync(mounts, m);
      if (h !== null) fs.writeFileSync(hosts, h);
      const here = only.replace(/\/proc\/mounts/g, mounts).replace(/\/etc\/hosts/g, hosts);
      return cp.spawnSync('sh', ['-c', here + 'echo changed', 'x', 'check'], { encoding: 'utf8' });
    };
    const clean = 'proc /proc proc rw 0 0\n';
    const r = left(clean, '127.0.0.1 localhost\n');
    ok(r.status === 0 && !r.stdout, 'nothing left of the debloat, and the check stops before the undo');
    ok(
      left(clean + 'tmpfs /usr/sbin/adoverlay-service tmpfs ro 0 0\n', '').status === 1 &&
        left(clean, '127.0.0.1 x # cleanyourtv-debloat\n').status === 1 &&
        left(clean + 'tmpfs /usr/sbin/adoverlay-service2 tmpfs ro 0 0\n', '').status === 0,
      'a stub or a line of ours is found, another mount is not one'
    );
    ok(left(null, '').status === 1 && left('', '').status === 1 && left(clean, null).status === 1, 'what cannot be read is not clean');
    // the table of hosts: only our lines go, and it is not emptied when it is read while another run writes it
    const table = text.slice(text.indexOf('if grep -q "# cleanyourtv-debloat" /etc/hosts; then')).replace(/\/etc\/hosts/g, hosts),
      ours = '127.0.0.1 x # cleanyourtv-debloat\n',
      own = '127.0.0.1 localhost\n10.0.0.2 nas # mine\n';
    const undone = (h, bin) => {
      fs.writeFileSync(hosts, h);
      cp.spawnSync('sh', ['-c', table], {
        encoding: 'utf8',
        env: Object.assign({}, process.env, { PATH: (bin ? bin + ':' : '') + process.env.PATH }),
      });
      return fs.readFileSync(hosts, 'utf8');
    };
    ok(undone(own + ours) === own && undone(own) === own, 'the undo takes only our lines out of the hosts');
    ok(undone(ours) === '127.0.0.1 localhost\n', 'a table with nothing else keeps the TV itself');
    // the other run has just emptied it, and finishes meanwhile
    const slow = path.join(tmp, 'slow-bin');
    cp.spawnSync('mkdir', ['-p', slow]);
    const real = cp.spawnSync('sh', ['-c', 'command -v grep'], { encoding: 'utf8' }).stdout.trim();
    fs.writeFileSync(
      slow + '/grep',
      '#!/bin/sh\n[ "$1" = -v ] && [ ! -e ' +
        slow +
        '/asked ] && { touch ' +
        slow +
        '/asked; : > ' +
        hosts +
        '; exit 1; }\nexec ' +
        real +
        ' "$@"\n',
      { mode: 0o755 }
    );
    fs.writeFileSync(slow + '/sleep', "#!/bin/sh\nprintf '127.0.0.1 localhost\\n10.0.0.2 nas # mine\\n' > " + hosts + '\n', {
      mode: 0o755,
    });
    ok(undone(own + ours, slow) === own, 'two undos at once lose nothing');
    fs.unlinkSync(hosts);
  }
  // bootstrap.sh run for real against a folder that stands in for the TV's root (CYTV_TEST_ROOT), with stand-ins for luna-send and systemctl
  const R = path.join(tmp, 'root'),
    S = path.join(tmp, 'pkg'),
    BIN = path.join(tmp, 'bin');
  const write = (f, data, mode) => {
    cp.spawnSync('mkdir', ['-p', path.dirname(f)]);
    fs.writeFileSync(f, data);
    if (mode) fs.chmodSync(f, mode);
  };
  const copyDir = (from, to, filter) => {
    cp.spawnSync('mkdir', ['-p', to]);
    for (const n of fs.readdirSync(from)) if (!filter || filter(n)) fs.copyFileSync(path.join(from, n), path.join(to, n));
  };
  copyDir(path.join(root, 'helper'), path.join(S, 'helper'), n => /\.js$/.test(n));
  copyDir(path.join(root, 'scripts'), path.join(S, 'scripts'), n => n !== 'bootstrap.sh');
  fs.copyFileSync(path.join(root, 'scripts', 'bootstrap.sh'), path.join(S, 'bootstrap.sh'));
  write(path.join(S, 'inputhook', 'ezinject'), '', 0o755);
  write(path.join(S, 'inputhook', 'libinputhookpp.so'), '');
  fs.copyFileSync(path.join(root, 'compat.json'), path.join(S, 'compat.json'));
  fs.copyFileSync(path.join(root, 'config.example.json'), path.join(S, 'config.example.json'));
  write(path.join(S, 'payload', 'app', 'index.html'), '<!doctype html>\n</html>\n');
  fs.copyFileSync(path.join(root, 'app', 'version.json'), path.join(S, 'payload', 'app', 'version.json'));
  write(
    path.join(R, 'usr/palm/applications/com.webos.app.home/appinfo.json'),
    JSON.stringify({ id: 'com.webos.app.home', type: 'flutter' })
  );
  const NA = path.join(R, 'media/developer/apps/usr/palm/applications/com.cleanyourtv.notify/appinfo.json');
  write(NA, JSON.stringify({ id: 'com.cleanyourtv.notify', defaultWindowType: 'topui' }));
  cp.spawnSync('mkdir', ['-p', path.join(R, 'var/lib/webosbrew/init.d')]);
  write(
    path.join(BIN, 'luna-send'),
    '#!/bin/sh\necho \'{"returnValue": true, "modelName": "OLED55CX3LA", "firmwareVersion": "04.41.35", "sdkVersion": "5.4.3"}\'\n',
    0o755
  );
  write(path.join(BIN, 'systemctl'), '#!/bin/sh\nexit 0\n', 0o755);
  const boot = args =>
    cp.spawnSync('sh', [path.join(S, 'bootstrap.sh')].concat(args), {
      encoding: 'utf8',
      env: Object.assign({}, process.env, { PATH: process.env.PATH + ':' + BIN, CYTV_TEST_ROOT: R }),
      timeout: 60000,
    });
  const D = path.join(R, 'media/developer/cleanyourtv');
  // a removal, as the manager starts it: also in its first second the command names the script
  const uninstaller = cp.spawn('sh', ['-c', 'sleep 60; exit', D + '/uninstall.sh'], { detached: true, stdio: 'ignore' });
  let b = boot(['install', '--no-start']);
  process.kill(-uninstaller.pid, 'SIGKILL');
  ok(b.status === 1 && /a removal is running/.test(b.stderr) && !fs.existsSync(D), 'no setup starts while a removal is running');
  b = boot(['install', '--no-start', '--no-input-key']);
  const out1 = b.stdout + b.stderr;
  ok(b.status === 0, 'bootstrap.sh install runs to the end (' + (b.status === 0 ? 'ok' : out1.slice(-400)) + ')');
  ok(
    /webOS SDK 5\.4\.3/.test(out1) && /not in the compatibility list; continuing because LG's Home is the flutter or web kind/.test(out1),
    'it reads the TV and accepts a flutter Home that is not in the list'
  );
  ok(
    JSON.parse(fs.readFileSync(NA, 'utf8')).defaultWindowType === 'overlay' && /use the overlay window/.test(out1),
    'on SDK 5 the notification app gets the overlay window (tvprofile.js)'
  );
  ok(
    fs.existsSync(path.join(D, 'helper.js')) &&
      fs.existsSync(path.join(D, 'tvprofile.js')) &&
      fs.existsSync(path.join(D, 'app', 'version.json')),
    'the service files and the launcher are in place'
  );
  let conf = JSON.parse(fs.readFileSync(path.join(D, 'config.json'), 'utf8'));
  ok(conf.options.inputKey === false && conf.options.debloat === true, 'the setup stores the chosen options');
  const initd = path.join(R, 'var/lib/webosbrew/init.d');
  ok(
    fs.lstatSync(path.join(initd, '10-cleanyourtv-home')).isSymbolicLink() &&
      fs.lstatSync(path.join(initd, '15-cleanyourtv-debloat')).isSymbolicLink(),
    'the boot scripts are linked'
  );
  // the hook library is loaded in LG's input service: an update must never rewrite it in place (that crashed lginput2 on a C4)
  const so = path.join(D, 'inputhook', 'libinputhookpp.so'),
    ino0 = fs.statSync(so).ino;
  b = boot(['update', '1.6.0', '--no-start']);
  const ino1 = fs.statSync(so).ino;
  fs.writeFileSync(path.join(S, 'inputhook', 'libinputhookpp.so'), 'new build');
  const held = fs.openSync(so, 'r'); // stands in for the process that has the library loaded
  b = boot(['update', '1.6.0', '--no-start']);
  const kept = Buffer.alloc(16),
    nkept = fs.readSync(held, kept, 0, 16, 0);
  fs.closeSync(held);
  ok(ino1 === ino0, 'an update leaves an unchanged hook library as it is');
  ok(
    fs.statSync(so).ino !== ino1 && fs.readFileSync(so, 'utf8') === 'new build' && nkept === 0,
    "a changed hook library is put in as a new file: the copy LG's input service has loaded is not rewritten"
  );
  ok(!fs.existsSync(so + '.new'), 'and no temporary file is left');
  const out2 = b.stdout + b.stderr;
  conf = JSON.parse(fs.readFileSync(path.join(D, 'config.json'), 'utf8'));
  ok(
    b.status === 0 && conf.options.inputKey === false && /options: .*\(kept\)/.test(out2),
    'an update keeps the Input key switched off (issues 6 and 7)'
  );
  ok(fs.existsSync(path.join(D, 'backup', 'service-prev.tgz')), 'an update keeps the previous service files for a rollback');
  // A partial copy of the scripts must undo the helper and BUILD already copied.
  const previous = fs.readFileSync(path.join(D, 'helper.js'));
  const badScript = path.join(S, 'scripts/cannot-copy');
  fs.mkdirSync(badScript);
  fs.appendFileSync(path.join(S, 'helper/helper.js'), '\n// next build\n');
  fs.writeFileSync(path.join(S, 'BUILD'), 'abcdef123456\n');
  b = boot(['update', '1.10.0', '--no-start']);
  ok(
    b.status === 1 &&
      /Running service not verified/.test(b.stderr) &&
      fs.readFileSync(path.join(D, 'helper.js')).equals(previous) &&
      !fs.existsSync(path.join(D, 'BUILD')),
    'a broken service copy returns to the stable helper without claiming a running process'
  );
  fs.rmdirSync(badScript);
  fs.writeFileSync(path.join(S, 'helper/helper.js'), previous);
  fs.unlinkSync(path.join(S, 'BUILD'));

  fs.writeFileSync(
    path.join(R, 'usr/palm/applications/com.webos.app.home/appinfo.json'),
    JSON.stringify({ id: 'com.webos.app.home', type: 'native' })
  );
  fs.unlinkSync(path.join(D, 'backup', 'home-appinfo.orig.json'));
  b = boot(['install', '--no-start']);
  ok(
    b.status !== 0 && /Set up anyway/.test(b.stderr),
    'a native Home that is not in the list stops the setup with the hint to set up anyway'
  );
  b = boot(['install', '--no-start', '--force']);
  ok(b.status === 0 && /continuing because of --force/.test(b.stderr), 'with --force it continues');

  // no room: a cp that writes half of a file and says so, or says nothing (the launcher and what a setup writes once are compared too).
  // Whatever is there stays, and no start is changed
  {
    const poor = path.join(tmp, 'poor-bin'),
      app = path.join(D, 'app'),
      link = path.join(initd, '10-cleanyourtv-home'),
      has = n => fs.existsSync(path.join(D, n)),
      page = path.join(S, 'payload', 'app', 'index.html'),
      text = fs.readFileSync(page, 'utf8');
    // code: what cp says after it wrote nine letters of that file and the rest as it is
    const without = (file, code, args) => {
      write(
        path.join(poor, 'cp'),
        '#!/bin/sh\n/bin/cp "$@" || exit\nfor to; do :; done\nfor f; do case "$f" in *' +
          file +
          ')\n  [ ! -d "$to" ] || to=$to/${f##*/}; head -c 9 "$f" > "$to"; exit ' +
          code +
          ' ;; esac; done\n',
        0o755
      );
      return cp.spawnSync('sh', [path.join(S, 'poor.sh')].concat(args), {
        encoding: 'utf8',
        env: Object.assign({}, process.env, { PATH: process.env.PATH + ':' + BIN, CYTV_TEST_ROOT: R }),
        timeout: 60000,
      });
    };
    // the script looks for its tools in the TV's folders first
    const script = fs.readFileSync(path.join(S, 'bootstrap.sh'), 'utf8');
    write(path.join(S, 'poor.sh'), script.replace('export PATH=', 'export PATH=' + poor + ':'));
    const install = ['install', '--no-start', '--force'];
    for (const [code, how] of [
      [1, 'cp fails'],
      [0, 'the copy is short'],
    ])
      for (const file of ['payload/app/index.html', 'payload/app/version.json', 'home/appinfo.json', 'config.example.json'].concat(
        code ? 'helper/luna.js' : []
      )) {
        cp.spawnSync('rm', ['-rf', D, link]);
        b = without(file, code, install);
        ok(
          b.status === 1 &&
            /storage full/.test(b.stderr) &&
            !/done\./.test(b.stdout) &&
            !fs.existsSync(link) &&
            !has('app') &&
            !has('app.new'),
          'a first setup stops before the boot scripts, ' + how + ': ' + file
        );
        if (file !== 'payload/app/index.html') continue;
        b = boot(install);
        ok(
          b.status === 0 && fs.lstatSync(link).isSymbolicLink() && fs.readFileSync(path.join(app, 'index.html'), 'utf8') === text,
          'and with room again it is set up'
        );
      }
    boot(install);
    // an update: the launcher in use stays, with the service files it had
    fs.writeFileSync(page, text.replace('<!', '<!-- next --><!'));
    fs.writeFileSync(path.join(S, 'payload', 'app', 'BUILD'), 'abcdef123456\n');
    const was = fs.readFileSync(path.join(D, 'helper.js'));
    fs.appendFileSync(path.join(S, 'helper/helper.js'), '\n// next build\n');
    b = without('payload/app/index.html', 1, ['update', '1.10.0', '--no-start']);
    ok(
      b.status === 1 &&
        /launcher could not be copied.*service files are back/.test(b.stderr) &&
        fs.readFileSync(path.join(app, 'index.html'), 'utf8') === text &&
        fs.readFileSync(path.join(D, 'helper.js')).equals(was),
      'an update without room for the launcher leaves the launcher and the service of before'
    );
    fs.writeFileSync(path.join(S, 'helper/helper.js'), was);
    b = boot(['update', '1.10.0', '--no-start']);
    ok(
      b.status === 0 && has('app/BUILD') && has('app.prev/index.html') && !has('app.new'),
      'with room it is replaced, and kept as the one of before'
    );
    // the options fail when the rest is done: a write that empties the file first, or a read the disk refuses
    {
      const conf = path.join(D, 'config.json'),
        mine = JSON.stringify({ dock: ['film'], voice: { token: 'made-up' }, options: { debloat: false, inputKey: false } });
      fs.writeFileSync(conf, mine);
      fs.unlinkSync(path.join(initd, '15-cleanyourtv-debloat'));
      const own = path.join(S, 'poor-options.sh'),
        jtool = path.join(poor, 'jtool.js'),
        fail = code =>
          write(
            jtool,
            "const fs = require('fs'), w = fs.writeFileSync, r = fs.readFileSync;\n" +
              code +
              fs.readFileSync(jt, 'utf8').replace(/^#!.*/, '')
          );
      write(own, script.replace('J="node $S/scripts/jtool.js"', 'J="node ' + jtool + '"'));
      const noOptions = (code, args) => {
        fail(code);
        return cp.spawnSync('sh', [own].concat(args), {
          encoding: 'utf8',
          env: Object.assign({}, process.env, { PATH: process.env.PATH + ':' + BIN, CYTV_TEST_ROOT: R }),
        });
      };
      const EMPTIES = "fs.writeFileSync = f => { w(f, ''); throw Object.assign(new Error('full'), { code: 'ENOSPC' }); };\n",
        BLIND =
          "fs.readFileSync = (f, o) => { if (/config\\.json$/.test(f)) throw Object.assign(new Error('io'), { code: 'EIO' }); return r(f, o); };\n";
      for (const [what, code, args] of [
        ['cannot be written', EMPTIES, ['update', '1.10.0', '--no-start', '--input-key']],
        ['cannot be read', BLIND, ['update', '1.10.0', '--no-start']],
        ['cannot be written in a setup', EMPTIES, ['install', '--no-start', '--force', '--input-key']],
      ]) {
        b = noOptions(code, args);
        ok(
          b.status === 1 &&
            /options could not be saved/.test(b.stderr) &&
            fs.readFileSync(conf, 'utf8') === mine &&
            !fs.readdirSync(D).some(n => /^config\.json\./.test(n)) &&
            !fs.existsSync(path.join(initd, '15-cleanyourtv-debloat')),
          'settings that ' + what + ' stay as they are, and it stops there'
        );
      }
      b = boot(['update', '1.10.0', '--no-start', '--input-key']);
      const now = JSON.parse(fs.readFileSync(conf, 'utf8'));
      ok(
        b.status === 0 &&
          now.options.inputKey === true &&
          now.options.debloat === false &&
          now.voice.token === 'made-up' &&
          (fs.statSync(conf).mode & 0o777) === 0o600,
        'with room only the option changes, and the file stays for root only'
      );
    }
    // half a launcher of the same version, from a setup of before
    fs.writeFileSync(path.join(app, 'index.html'), '<!do');
    b = boot(['update', '1.10.0', '--no-start']);
    ok(
      b.status === 0 &&
        /next/.test(fs.readFileSync(path.join(app, 'index.html'), 'utf8')) &&
        !/next/.test(fs.readFileSync(path.join(D, 'app.prev/index.html'), 'utf8')),
      'half a launcher is replaced by the one of the package, and not kept'
    );
    fs.unlinkSync(path.join(S, 'payload', 'app', 'BUILD'));
    fs.writeFileSync(page, text);
  }

  // settings that uninstall.sh --keep-config kept, when the power went before they were back in their folder
  const own = '{"dock": ["film"], "options": {"inputKey": false, "debloat": true}}';
  const retain = require('./lib').req('retain');
  // the real copying and the first of the two moves at the end, then the power goes
  const removing = (config, profile) => {
    write(path.join(D, 'config.json'), config);
    if (profile) write(path.join(D, 'native', 'profile.json'), profile);
    retain.keep(D);
  };
  removing(own, '{"kept": 1}');
  fs.renameSync(D, D + '.removed');
  b = boot(['install', '--no-start', '--force']);
  ok(
    b.status === 0 &&
      JSON.parse(fs.readFileSync(path.join(D, 'config.json'), 'utf8')).dock.join() === 'film' &&
      fs.readFileSync(path.join(D, 'native', 'profile.json'), 'utf8') === '{"kept": 1}',
    'a new setup finds them'
  );
  ok(
    !fs.existsSync(D + '.keep') && !fs.existsSync(D + '.removed') && fs.existsSync(path.join(D, 'helper.js')),
    'and nothing else is left over'
  );
  removing('{"dock": ["old"]}');
  write(path.join(D, 'config.json'), own);
  b = boot(['install', '--no-start', '--force']);
  ok(
    b.status === 0 &&
      JSON.parse(fs.readFileSync(path.join(D, 'config.json'), 'utf8')).dock.join() === 'film' &&
      !fs.existsSync(D + '.keep'),
    'an older copy never takes the place of the settings in use'
  );
  // the copy is lost, only the folder of before has them, with the access of others in it
  write(path.join(D, 'config.json'), JSON.stringify(Object.assign({ notifyApi: { token: 'made-up' } }, JSON.parse(own))));
  write(path.join(D, 'phone', 'key.pem'), 'made-up');
  fs.renameSync(D, D + '.removed');
  b = boot(['install', '--no-start', '--force']);
  conf = JSON.parse(fs.readFileSync(path.join(D, 'config.json'), 'utf8'));
  ok(
    b.status === 0 &&
      /your kept settings are back/.test(b.stdout) &&
      conf.dock.join() === 'film' &&
      !conf.notifyApi &&
      !fs.existsSync(path.join(D, 'phone')) &&
      !fs.existsSync(D + '.removed') &&
      (fs.statSync(D).mode & 0o777) === 0o755,
    'a setup takes them from the folder of before, without what gave access'
  );
  // it cannot know: nothing is made and nothing deleted
  fs.renameSync(D, D + '.removed');
  write(path.join(D + '.removed', 'config.json'), '{"dock": ["fi');
  b = boot(['install', '--no-start', '--force']);
  ok(
    b.status === 1 &&
      /need a look first.*None of them were deleted/.test(b.stderr) &&
      !fs.existsSync(D) &&
      fs.existsSync(path.join(D + '.removed', 'helper.js')),
    'a setup that cannot read them stops before it makes new ones'
  );
  fs.renameSync(D + '.removed', D);
  b = boot(['install', '--no-start', '--force']);
  ok(
    b.status === 0 &&
      fs.readFileSync(path.join(D, 'config.json.damaged'), 'utf8') === '{"dock": ["fi' &&
      JSON.parse(fs.readFileSync(path.join(D, 'config.json'), 'utf8')).options,
    'a damaged config.json in use is put aside, not written over'
  );
  // the copy of a version before there were seals, and a file of the folder of before that cannot be deleted
  const gone = path.join(D + '.removed', 'vpn');
  fs.renameSync(D, D + '.removed');
  write(path.join(D + '.removed', 'config.json'), own);
  write(path.join(gone, 'a.conf'), 'made-up');
  write(path.join(R, 'media/developer/cytv-keep/config.json'), own);
  fs.chmodSync(gone, 0o500);
  b = boot(['install', '--no-start', '--force']);
  const trash = path.join(D + '.keep.new', 'vpn');
  ok(
    b.status === 0 &&
      /WARNING: \S+\.keep\.new could not be deleted/.test(b.stdout) &&
      JSON.parse(fs.readFileSync(path.join(D, 'config.json'), 'utf8')).dock.join() === 'film' &&
      !fs.existsSync(D + '.removed') &&
      !fs.existsSync(path.join(R, 'media/developer/cytv-keep')),
    'a folder that cannot be deleted is named, and the setup goes on'
  );
  fs.chmodSync(trash, 0o700);

  // the language helpers of rescan-home.sh
  {
    const jt = args => cp.spawnSync(process.execPath, [path.join(root, 'scripts', 'jtool.js')].concat(args), { encoding: 'utf8' });
    const tmpOf = l => jt(['localetemp', l]).stdout.trim();
    ok(
      tmpOf('de-AT') === 'de' && tmpOf('sr-Latn-RS') === 'sr-Latn' && tmpOf('de') === 'de-DE' && tmpOf('') === '' && tmpOf('x"; rm') === '',
      'the language for a moment: the last part dropped, a region added to a bare language, nothing for anything else'
    );
    const li = path.join(tmp, 'locale.json');
    fs.writeFileSync(
      li,
      JSON.stringify({ settings: { localeInfo: { locales: { UI: 'de-AT', TV: 'de-AT', STT: 'de-DE' }, clock: 'locale' } } })
    );
    const set = jt(['localeset', li, 'de']);
    ok(
      jt(['localeui', li]).stdout.trim() === 'de-AT' &&
        set.status === 0 &&
        JSON.stringify(JSON.parse(set.stdout)) ===
          JSON.stringify({ settings: { localeInfo: { locales: { UI: 'de', TV: 'de-AT', STT: 'de-DE' }, clock: 'locale' } } }),
      'the language change touches only locales.UI'
    );
    fs.writeFileSync(li, JSON.stringify({ settings: {} }));
    ok(jt(['localeset', li, 'de']).status !== 0 && jt(['localeui', li]).stdout.trim() === '', 'no localeInfo: nothing is changed');
  }
  // bootstrap.sh asks tvprofile.js for the per-TV decisions instead of deciding itself
  const bootText = fs.readFileSync(path.join(root, 'scripts', 'bootstrap.sh'), 'utf8');
  const stop = fs.readFileSync(path.join(root, 'scripts', 'debloat-stop.sh'), 'utf8'),
    undo = fs.readFileSync(path.join(root, 'scripts', 'debloat-undo.sh'), 'utf8');
  ok(
    /mount --bind \/tmp\/cleanyourtv-hosts \$HOSTS/.test(stop) &&
      /HOSTS=\$\{CYTV_HOSTS:-\/etc\/hosts\}/.test(stop) &&
      /umount \/etc\/hosts/.test(undo),
    'where /etc/hosts is read-only (issue 11) the ad servers go into a copy in RAM, and the undo removes it'
  );
  // the ad servers of the TV's own LG services country, also on a TV whose hosts file already has the lines of an earlier version
  {
    const fb = path.join(tmp, 'cc-bin');
    cp.spawnSync('mkdir', ['-p', fb]);
    fs.writeFileSync(path.join(fb, 'luna-send'), '#!/bin/sh\necho \'{"smartServiceCountryCode2": "DE"}\'\n', { mode: 0o755 });
    const part = /HOSTS=\$\{CYTV_HOSTS[\s\S]*?# end of the ad servers\n/.exec(stop)[0];
    const hosts = path.join(tmp, 'hosts');
    const run = () =>
      cp.spawnSync('sh', ['-c', part], {
        env: Object.assign({}, process.env, { PATH: fb + ':' + process.env.PATH, CYTV_HOSTS: hosts }),
        encoding: 'utf8',
      });
    // a hosts file with the lines of an earlier version (no country servers) and a line of the user's own
    fs.writeFileSync(
      hosts,
      '127.0.0.1 localhost\n10.0.0.2 nas # mine\n127.0.0.1 eic.ads.lgtvcommon.com nl.ad.lgsmartad.com nl.info.lgsmartad.com # cleanyourtv-debloat\n' +
        '::1 eic.ads.lgtvcommon.com nl.ad.lgsmartad.com nl.info.lgsmartad.com # cleanyourtv-debloat\n'
    );
    run();
    const h1 = fs.readFileSync(hosts, 'utf8');
    ok(
      /^127\.0\.0\.1 eic\.ads\.lgtvcommon\.com nl\.ad\.lgsmartad\.com nl\.info\.lgsmartad\.com de\.ad\.lgsmartad\.com de\.info\.lgsmartad\.com # cleanyourtv-debloat$/m.test(
        h1
      ) && (h1.match(/# cleanyourtv-debloat/g) || []).length === 2,
      "the debloat blocks the ad servers of the TV's country and replaces the older lines without them"
    );
    ok(/^10\.0\.0\.2 nas # mine$/m.test(h1) && /^127\.0\.0\.1 localhost$/m.test(h1), 'the other lines of the hosts file stay');
    run();
    ok(fs.readFileSync(hosts, 'utf8') === h1, 'a second run changes nothing');
  }
  ok(
    /TV="node \$S\/helper\/tvprofile\.js"/.test(bootText) &&
      /\$TV get notifyWindow/.test(bootText) &&
      /\$TV get testedNote/.test(bootText) &&
      /\$TV get homeSupported/.test(bootText) &&
      !/TESTED_SDK/.test(bootText),
    'the setup takes the window type and the compatibility list from tvprofile.js'
  );
});
