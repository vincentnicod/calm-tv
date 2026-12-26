// The Home takeover at boot (scripts/10-cleanyourtv-home, rescan-home.sh, after-sam.sh, stage-home.sh) with stand-ins for the TV's
// programs: luna-send answers from files, mount copies the folder, systemctl and pkill are recorded, sleep returns at once.
const fs = require('fs'),
  path = require('path'),
  cp = require('child_process'),
  zlib = require('zlib');
const { root, tmp, ok, run } = require('./lib');

run(async () => {
  const w = path.join(tmp, 'boot'),
    fb = path.join(w, 'bin'),
    L = path.join(w, 'cytv'),
    H = path.join(w, 'home'),
    initd = path.join(w, 'init.d'),
    rdx = path.join(w, 'librdx'),
    calls = path.join(w, 'calls'),
    mounts = path.join(w, 'mounts'),
    log = path.join(w, 'boot.log'),
    state = path.join(w, 'state');
  cp.spawnSync('mkdir', ['-p', fb]);
  const tool = (n, s) => fs.writeFileSync(path.join(fb, n), '#!/bin/sh\n' + s + '\n', { mode: 0o755 });
  const st = n => 'cat ' + path.join(state, n) + ' 2>/dev/null';
  // luna-send: the foreground app (no answer while the file noanswer is there), the locale (de-AT), and Home's type as the app manager
  // sees it: LG's kind until the UI language changes, the launcher's after it where the rescan works (the file rescans)
  tool(
    'luna-send',
    'echo "luna $*" >> ' +
      calls +
      '\ncase "$*" in\n' +
      '  *getForegroundAppInfo*) [ ! -f ' +
      path.join(state, 'optout') +
      ' ] || touch ' +
      path.join(L, 'DISABLE') +
      '; [ -f ' +
      path.join(state, 'noanswer') +
      ' ] || echo "{\\"returnValue\\": true, \\"appId\\": \\"$(' +
      st('front') +
      ')\\"}" ;;\n' +
      '  *getSystemSettings*) echo \'{"settings":{"localeInfo":{"locales":{"UI":"\'"$(' +
      st('ui') +
      ')"\'","TV":"de-AT"}}}}\' ;;\n' +
      '  *setSystemSettings*) u=$(echo "$*" | sed -n \'s/.*"UI":"\\([^"]*\\)".*/\\1/p\'); echo "$u" > ' +
      path.join(state, 'ui') +
      '; [ -f ' +
      path.join(state, 'rescans') +
      ' ] && echo web > ' +
      path.join(state, 'hometype') +
      '; [ -f ' +
      path.join(state, 'nosettings') +
      ' ] || echo \'{"returnValue": true}\' ;;\n' +
      '  *getAppInfo*) echo "{\\"type\\": \\"$(' +
      st('hometype') +
      ')\\"}" ;;\n' +
      '  *getSystemInfo*) echo \'{"sdkVersion": "10.2.2"}\' ;;\n' +
      '  *launch*) echo launch-home >> ' +
      calls +
      '; if [ -f ' +
      path.join(state, 'decline') +
      ' ]; then echo youtube.leanback.v4 > ' +
      path.join(state, 'front') +
      '; echo \'{"returnValue":false}\'; else echo \'{"returnValue":true}\'; fi ;;\n' +
      'esac'
  );
  tool('mount', 'echo "mount $*" >> ' + calls + '; cp "$2"/appinfo.json "$3"/; echo "x $3 ext4 rw 0 0" >> ' + mounts);
  tool('systemctl', 'echo "systemctl $*" >> ' + calls + '; case "$1" in cat|is-active) exit 0;; esac');
  const PGREP =
    'case "$*" in *helper.js*|*watchdog*) exit 0;; *lutter-client*) [ -f ' + path.join(state, 'lghome') + ' ];; *) exit 1;; esac';
  tool('pgrep', PGREP);
  tool('pkill', 'echo "pkill $*" >> ' + calls + '; case "$*" in *lutter-client*) rm -f ' + path.join(state, 'lghome') + ';; esac; exit 0');
  tool('sleep', 'exit 0');
  tool('usleep', 'exit 0');
  tool('node', 'echo "node $*" >> ' + calls + '; exec "' + process.execPath + '" "$@"');
  tool('nohup', 'echo "nohup $*" >> ' + calls);

  const page = n => '<p>calm ' + n + '</p></body></html>\n';
  const setup = opts => {
    cp.spawnSync('rm', ['-rf', L, H, state, calls, mounts, log, rdx, initd, path.join(w, 'stamp')]);
    cp.spawnSync('mkdir', ['-p', fb, L + '/app', L + '/backup', H, state, rdx, initd]);
    for (const f of ['10-cleanyourtv-home', 'rescan-home.sh', 'after-sam.sh', 'stage-home.sh', 'jtool.js', 'reload-home.sh'])
      fs.copyFileSync(path.join(root, 'scripts', f), path.join(L, f));
    fs.copyFileSync(path.join(root, 'helper', 'tvprofile.js'), path.join(L, 'tvprofile.js'));
    fs.writeFileSync(path.join(L, 'watchdog.sh'), '');
    fs.writeFileSync(path.join(L, 'app', 'index.html'), page(''));
    fs.writeFileSync(path.join(L, 'app', 'version.json'), '{"version":"1.8.1"}');
    fs.writeFileSync(path.join(L, 'backup', 'home-appinfo.orig.json'), '{"id":"com.webos.app.home","type":"flutter","main":"x"}');
    fs.writeFileSync(path.join(H, 'appinfo.json'), '{"id":"com.webos.app.home","type":"flutter"}');
    fs.writeFileSync(mounts, '');
    fs.writeFileSync(path.join(state, 'ui'), 'de-AT');
    fs.writeFileSync(path.join(state, 'front'), opts.front || '');
    const kind = opts.kind || 'flutter';
    fs.writeFileSync(path.join(L, 'backup', 'home-appinfo.orig.json'), '{"id":"com.webos.app.home","type":"' + kind + '","main":"x"}');
    fs.writeFileSync(path.join(state, 'hometype'), kind);
    if (opts.rescanWorks !== false) fs.writeFileSync(path.join(state, 'rescans'), '');
    if (opts.noanswer) fs.writeFileSync(path.join(state, 'noanswer'), '');
    if (opts.lgHome) fs.writeFileSync(path.join(state, 'lghome'), '');
    fs.symlinkSync(path.join(L, '10-cleanyourtv-home'), path.join(initd, '10-cleanyourtv-home'));
    if (opts.before) opts.before();
  };
  const env = extra =>
    Object.assign(
      {},
      process.env,
      {
        CYTV_BIN: fb,
        CYTV_DIR: L,
        CYTV_HOME: H,
        CYTV_BOOT_LOG: log,
        CYTV_MOUNTS: mounts,
        CYTV_INITD: initd,
        CYTV_RDX: rdx,
        CYTV_STAMP: path.join(w, 'stamp'),
        CYTV_TMP: w,
        CYTV_CHOICE: path.join(state, 'choice'),
        CYTV_BOOT_BG: '1',
      },
      extra || {}
    );
  const read = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
  // the script runs as init.d does (its path under init.d); its background part is waited for
  const boot = (opts, wait, args) => {
    setup(opts || {});
    const script = opts && opts.direct ? path.join(L, '10-cleanyourtv-home') : path.join(initd, '10-cleanyourtv-home');
    const r = cp.spawnSync('sh', [script].concat(args || []), { env: env(opts && opts.env), encoding: 'utf8' });
    for (let i = 0; i < 60 && wait && !wait(); i++) cp.spawnSync('/bin/sleep', ['0.05']);
    cp.spawnSync('/bin/sleep', ['0.2']);
    return { r, calls: read(calls), log: read(log) };
  };

  // the last line each branch of the takeover writes: the background part has ended its decision
  const decided = () =>
    /launcher request finished|launcher opened|left as it is|nothing opened|launcher is in front|opened again/.test(read(log));

  // 1. the rescan works: no sam restart, the language goes back, LG's Home is stopped and the launcher opened (nothing was in front)
  let b = boot({ lgHome: true }, decided);
  ok(/mount --bind .*home-overlay/.test(b.calls), 'boot: the launcher folder is mounted over Home');
  ok(!/systemctl restart sam/.test(b.calls), 'boot: the app manager is not restarted when the rescan works');
  ok(
    read(path.join(state, 'ui')).trim() === 'de-AT' && !fs.existsSync(path.join(L, 'locale-ui.restore')),
    'boot: the UI language is put back'
  );
  ok(/setSystemSettings .*"UI":"de"[^-]/.test(b.calls), 'boot: the rescan sets the bare language for a moment');
  ok(/pkill -f \[f\]lutter-client/.test(b.calls) && /launch-home/.test(b.calls), "boot: LG's Home is stopped and the launcher opened");
  ok(!fs.existsSync(path.join(L, 'boot-unfinished')), 'boot: the boot guard is removed when the takeover ends');

  ok(/applicationManager\/launch .*"noSplash":true/.test(b.calls), 'boot: request Home without an extra splash on cold launch');
  b = boot({ before: () => fs.writeFileSync(path.join(state, 'decline'), '') }, decided);
  ok(
    (b.calls.match(/launch-home/g) || []).length === 1 && /youtube.leanback.v4 in front/.test(b.log),
    'boot: do not retry over a newly opened app after an explicit refusal'
  );
  b = boot({ direct: true }, decided, ['open']);
  ok(/launch-home/.test(b.calls) && !/noSplash/.test(b.calls), 'boot: normal manager launch stays unchanged');

  // another Home was chosen in Home Chooser: the service and its watchdog start, and nothing else happens to the TV
  for (const chosen of ['com.ecklf.luma', 'com.cleanyourtv.calm', 'com.cleanyourtv.calm.native']) {
    const choose = () => {
      fs.writeFileSync(path.join(state, 'choice'), chosen + '\n');
      tool('pgrep', 'exit 1');
    };
    b = boot({ lgHome: true, front: chosen, before: choose }, () => /nohup node/.test(read(calls)));
    ok(/^nohup node \S+\/helper\.js$/m.test(b.calls), 'boot: ' + chosen + ' is Home, and the service starts');
    ok(
      !/luna |mount |systemctl |pkill |launch-home/.test(b.calls) &&
        read(mounts) === '' &&
        read(path.join(state, 'ui')) === 'de-AT' &&
        read(path.join(state, 'choice')) === chosen + '\n' &&
        JSON.parse(read(path.join(H, 'appinfo.json'))).type === 'flutter' &&
        !fs.existsSync(path.join(L, 'boot-unfinished')),
      'boot: ' + chosen + " stays: no mount, no language change, nothing opened, closed or restarted, LG's Home as it was"
    );
  }
  // an update was cut off among the service files: the earlier ones are put back before the service starts, whoever is Home
  const pack = path.join(w, 'package'),
    mark = path.join(L, 'backup', 'unfinished');
  fs.mkdirSync(pack);
  const restoring = end =>
    fs.writeFileSync(path.join(pack, 'bootstrap.sh'), 'echo "bootstrap $*" >> ' + calls + '; echo first; ' + end + '\n');
  restoring('rm -f ' + mark + '; echo "the earlier files are back"');
  for (const [cut, direct] of [
    [true, false],
    [true, true],
    [false, false],
  ]) {
    const before = () => {
      fs.writeFileSync(path.join(state, 'choice'), 'com.ecklf.luma\n');
      if (cut) fs.writeFileSync(mark, '');
      tool('pgrep', 'exit 1');
    };
    b = boot({ before, direct, env: { CYTV_SERVICE_DIR: pack } }, () => /nohup node/.test(read(calls)));
    ok(
      cut && !direct
        ? /^bootstrap restore\nnohup node/m.test(b.calls) && /home: the earlier files are back$/m.test(b.log)
        : !/bootstrap/.test(b.calls) && /nohup node/.test(b.calls),
      'boot: ' +
        (direct
          ? 'the manager using the script during an update puts nothing back'
          : cut
            ? 'after an update that was cut off the earlier files are back before the service starts'
            : 'else nothing is put back')
    );
  }
  // they cannot be put back: nothing of the mixture is started, nothing of Home is touched, and every boot tries again
  for (const chosen of ['com.ecklf.luma\n', ''])
    for (const [why, end] of [
      ['the archive cannot be read', 'echo "could not be put back"; exit 1'],
      ['it says done and is not', 'echo done'],
      ['the script is gone', ''],
    ]) {
      if (end) restoring(end);
      else fs.unlinkSync(path.join(pack, 'bootstrap.sh'));
      const before = () => {
        fs.writeFileSync(path.join(state, 'choice'), chosen);
        fs.writeFileSync(mark, '');
        tool('pgrep', 'exit 1');
      };
      boot({ before, env: { CYTV_SERVICE_DIR: pack } });
      cp.spawnSync('sh', [path.join(initd, '10-cleanyourtv-home')], { env: env({ CYTV_SERVICE_DIR: pack }) }); // the next boot
      ok(
        !/nohup|watchdog|mount|launch|restart/.test(read(calls)) &&
          read(log).split('home: the service is not started').length === 3 &&
          fs.existsSync(mark) &&
          !fs.existsSync(path.join(L, 'boot-unfinished')) &&
          read(path.join(state, 'choice')) === chosen,
        'boot: ' + why + ', ' + (chosen ? 'another Home chosen' : 'our Home') + ': two boots start nothing and change no Home'
      );
    }
  restoring('rm -f ' + mark + '; echo "the earlier files are back"');
  b = boot({ before: () => (fs.writeFileSync(mark, ''), tool('pgrep', 'exit 1')), env: { CYTV_SERVICE_DIR: pack } }, () =>
    /nohup node/.test(read(calls))
  );
  ok(b.calls.split('nohup node').length === 2 && !fs.existsSync(mark), 'boot: the boot that can put them back starts the service once');
  tool('pgrep', PGREP);
  b = boot({ before: () => fs.writeFileSync(path.join(state, 'choice'), '') }, decided);
  ok(/mount --bind/.test(b.calls), 'boot: an empty choice is none, and the launcher takes over as before');

  // Exercise the real update path. The launcher is already mounted when the service restarts.
  const prepare = () => {
    fs.writeFileSync(mounts, 'x ' + H + ' ext4 rw 0 0\n');
    const r = cp.spawnSync('sh', [path.join(L, '10-cleanyourtv-home'), 'keep'], { env: env() });
    ok(
      r.status === 0 && !/setSystemSettings|launch-home|mount --bind/.test(read(calls)) && fs.existsSync(path.join(L, 'home-locale.plan')),
      'boot: update prepares without touching settings or the screen'
    );
    fs.writeFileSync(calls, '');
    fs.writeFileSync(mounts, '');
  };
  b = boot({ before: prepare, lgHome: true, front: 'com.webos.app.home' }, decided);
  ok(
    /prepared locale matches/.test(b.log) && !/node |systemctl restart sam/.test(b.calls) && /launch-home/.test(b.calls),
    'boot: no synchronous Node process on the prepared handoff'
  );
  ok(
    read(path.join(state, 'ui')).trim() === 'de-AT' && (b.calls.match(/setSystemSettings/g) || []).length === 2,
    'boot: both prepared requests used and language restored'
  );
  b = boot(
    {
      before: () => {
        prepare();
        fs.writeFileSync(path.join(state, 'ui'), 'fr-CH');
      },
    },
    decided
  );
  ok(
    !/prepared locale matches/.test(b.log) &&
      /localeplan/.test(b.calls) &&
      !/"UI":"de/.test(b.calls) &&
      read(path.join(state, 'ui')).trim() === 'fr-CH',
    'boot: a changed locale invalidates the plan before any write'
  );
  b = boot(
    {
      before: () => {
        prepare();
        const f = path.join(L, 'home-locale.plan');
        fs.writeFileSync(f, read(f).replace('de-AT', 'fr-CH'));
      },
    },
    decided
  );
  ok(/localeplan/.test(b.calls) && read(path.join(state, 'ui')).trim() === 'de-AT', 'boot: corrupt plan is regenerated');
  b = boot({ before: () => fs.writeFileSync(path.join(state, 'hometype'), 'web') }, decided);
  ok(
    !/SystemSettings|systemctl restart sam/.test(b.calls) && /launch-home/.test(b.calls) && !fs.existsSync(path.join(w, 'stamp')),
    'boot: already registered Flutter replacement needs no locale switch or restart'
  );
  // nothing is logged here: wait until the script has asked what is in front, however busy this computer is
  b = boot({ before: () => fs.writeFileSync(path.join(state, 'optout'), '') }, () => /getForegroundAppInfo/.test(read(calls)));
  ok(/getForegroundAppInfo/.test(b.calls) && !/launch-home/.test(b.calls), 'boot: respect LG Home selected during the handoff');

  // 2. the TV started on an input: nothing is opened over it
  b = boot({ front: 'com.webos.app.hdmi3' }, decided);
  ok(!/launch-home/.test(b.calls) && /hdmi3 in front: left as it is/.test(b.log), 'boot: an input in front is not covered by Home');

  b = boot({ front: 'com.webos.app.airplay' }, decided);
  ok(!/launch-home/.test(b.calls), 'boot: never cover an active AirPlay session');
  b = boot({ front: 'com.webos.app.home' }, decided);
  ok(/launch-home/.test(b.calls), 'boot: LG Home gives way to Calm without opening a media app');

  // 2b. the app manager does not answer (busy right after the rescan): that is not "nothing in front", nothing is opened
  b = boot({ noanswer: true }, decided);
  ok(!/launch-home/.test(b.calls) && /did not answer: nothing opened/.test(b.log), 'boot: no answer from the app manager opens nothing');

  // 2c. Back to CleanYourTV in the manager (argument open): Home opens over the manager, not over another app
  b = boot({ direct: true, front: 'com.cleanyourtv.manager' }, decided, ['open']);
  ok(/launch-home/.test(b.calls), 'boot: with "open" the launcher opens over the manager');
  b = boot({ direct: true, front: 'com.cleanyourtv.manager' }, decided);
  ok(!/launch-home/.test(b.calls), 'boot: at boot the manager in front is left as it is');

  // 3. the rescan does not work: sam is restarted, after-sam restarts what this TV needs, and an app the user opened is left alone
  b = boot({ rescanWorks: false, front: 'youtube.leanback.v4' }, decided);
  ok(/systemctl restart sam/.test(b.calls), 'boot: sam is restarted when the rescan did not work');
  ok(/systemctl restart videooutputd/.test(b.calls) && /systemctl restart umediaserver/.test(b.calls), 'boot: after-sam on webOS 25');
  ok(
    !/launch-home/.test(b.calls) && !/app-id/.test(b.calls) && /youtube\.leanback\.v4 in front: left as it is/.test(b.log),
    'boot: after the sam restart an app in front is never covered or reloaded'
  );
  ok(
    /Home is still flutter after the rescan/.test(b.log) && read(path.join(state, 'ui')).trim() === 'de-AT',
    'boot: a rescan that did not work puts the language back'
  );
  b = boot({ rescanWorks: false, front: '', noanswer: true }, () => /did not answer after the sam restart/.test(read(log)));
  ok(!/launch-home/.test(b.calls), 'boot: after the sam restart, no answer from the app manager opens nothing');
  b = boot({ rescanWorks: false, front: '' }, decided);
  ok(/launch-home/.test(b.calls), 'boot: after the sam restart with nothing in front, the launcher is opened');

  // 3b. LG's Home is the web kind (webOS 5 and 6): no rescan (it would prove nothing); sam is restarted, LG's web page is closed
  b = boot({ kind: 'web', front: 'com.webos.app.home', env: { CYTV_TV_SDK: '' } }, decided);
  ok(
    !/setSystemSettings/.test(b.calls) && /systemctl restart sam/.test(b.calls),
    "boot: where LG's Home is the web kind, sam is restarted without a language change"
  );
  // 3c. home-rescan-off: sam is restarted even on a Flutter Home
  b = boot({ before: () => fs.writeFileSync(path.join(L, 'home-rescan-off'), '') }, decided);
  ok(/systemctl restart sam/.test(b.calls) && !/setSystemSettings/.test(b.calls), 'boot: home-rescan-off restarts sam instead');
  // 3d. after-sam-services: the services of this file are restarted instead of the profile's
  b = boot({ rescanWorks: false, before: () => fs.writeFileSync(path.join(L, 'after-sam-services'), 'foo; rm -rf x\n') }, decided);
  ok(/systemctl restart foorm-rfx|systemctl restart foo/.test(b.calls) && !/rm -rf/.test(b.calls), 'boot: after-sam-services, filtered');

  // 3e. run from init.d without CYTV_BOOT_BG: the first process returns at once, the takeover runs in the background
  {
    setup({});
    const t0 = Date.now();
    const e = env();
    delete e.CYTV_BOOT_BG;
    const r = cp.spawnSync('sh', [path.join(initd, '10-cleanyourtv-home')], { env: e, encoding: 'utf8' });
    for (let i = 0; i < 80 && !decided(); i++) cp.spawnSync('/bin/sleep', ['0.05']);
    ok(
      r.status === 0 && Date.now() - t0 < 8000 && /boot script started/.test(read(log)) && decided(),
      'boot: from init.d the takeover runs in the background'
    );
    for (let i = 0; i < 40 && fs.existsSync(path.join(L, 'boot-unfinished')); i++) cp.spawnSync('/bin/sleep', ['0.05']);
    ok(!fs.existsSync(path.join(L, 'boot-unfinished')), 'boot: and the guard is removed when it ends');
  }

  // 4. the boot guard: a boot that went down during the takeover gives LG's Home once
  b = boot({ before: () => fs.writeFileSync(path.join(L, 'boot-unfinished'), '') });
  ok(!/mount --bind/.test(b.calls) && !fs.existsSync(path.join(L, 'boot-unfinished')), "boot: after an unfinished boot, LG's Home once");

  // staged, then everything it is made from (files and folders) made older than the stamp, then the change: times are set by hand, so
  // the result does not depend on how fast the machine is
  const age = (f, ms) => fs.utimesSync(path.join(L, f), new Date(Date.now() - ms), new Date(Date.now() - ms));
  const restage = (what, change) =>
    boot({
      before: () => {
        cp.spawnSync('sh', [path.join(L, 'stage-home.sh')], { env: env() });
        change();
        age('home-overlay.staged', 60000);
        for (const f of ['app', 'app/index.html', 'app/version.json', 'stage-home.sh', 'jtool.js', 'backup/home-appinfo.orig.json'])
          age(f, 120000);
        if (what.touch) for (const f of what.touch) age(f, 0);
      },
    });
  // only a whole launcher covers LG's Home. A setup of before could leave half of one, and the storage can be full while it is staged
  {
    const real = fs.readFileSync(path.join(root, 'app', 'index.html')),
      put = (f, data) => fs.writeFileSync(path.join(L, f), data),
      drop = f => fs.unlinkSync(path.join(L, f));
    b = boot({ before: () => put('app/index.html', real) }, decided);
    ok(/mount --bind/.test(b.calls), "boot: the project's own launcher is whole");
    for (const [what, before] of [
      ['its page is half there', () => put('app/index.html', real.slice(0, 204800))],
      ['the last line of its page is missing', () => put('app/index.html', real.slice(0, -9))],
      ['its page is empty', () => put('app/index.html', '')],
      ['it has no page', () => drop('app/index.html')],
      ['it has no version', () => drop('app/version.json')],
      ['nothing of it is there', () => cp.spawnSync('rm', ['-r', path.join(L, 'app')])],
      ["what LG's Home says about itself was not saved", () => put('backup/home-appinfo.orig.json', '')],
    ]) {
      b = boot({ before });
      ok(
        b.r.status === 0 &&
          !/mount --bind|systemctl|launch-home|setSystemSettings/.test(b.calls) &&
          /is not whole: LG's Home stays/.test(b.log) &&
          !fs.existsSync(path.join(L, 'boot-unfinished')),
        "boot: LG's Home stays when " + what
      );
    }
    // no room for the page while it is staged: cp empties the file it writes to, then fails
    const full = path.join(w, 'full');
    cp.spawnSync('mkdir', ['-p', full]);
    fs.writeFileSync(path.join(full, 'cp'), '#!/bin/sh\ncase "$1" in */index.html) echo half > "$2"; exit 1 ;; esac\nexec /bin/cp "$@"\n', {
      mode: 0o755,
    });
    const noRoom = { env: { CYTV_BIN: full + ':' + fb } };
    b = boot(noRoom);
    ok(
      !/mount --bind/.test(b.calls) && /could not be staged/.test(b.log) && !fs.existsSync(path.join(L, 'home-overlay.staged')),
      "boot: LG's Home stays when there is no room to stage the launcher"
    );
    const again = cp.spawnSync('sh', [path.join(initd, '10-cleanyourtv-home')], { env: env(), encoding: 'utf8' });
    ok(again.status === 0 && /mount --bind/.test(read(calls)), 'boot: and the next start, with room, tries again and mounts it');
    b = boot(
      Object.assign(
        {
          before() {
            cp.spawnSync('sh', [path.join(L, 'stage-home.sh')], { env: env() });
            put('app/index.html', page(3));
            const later = new Date(Date.now() + 5000);
            fs.utimesSync(path.join(L, 'app/index.html'), later, later);
          },
        },
        noRoom
      ),
      decided
    );
    ok(
      /mount --bind/.test(b.calls) && read(path.join(L, 'home-overlay', 'index.html')) === page(''),
      'boot: without room for a newer one the whole one of before is still there, and is mounted'
    );
  }

  // 5. the fast start: staged already, no launcher file newer: stage-home.sh is skipped; a newer file is staged
  b = restage({}, () => {});
  ok(/staged as it is/.test(b.log), 'boot: the staging is skipped when nothing changed');
  b = restage({ touch: ['app/index.html'] }, () => fs.writeFileSync(path.join(L, 'app', 'index.html'), page(2)));
  ok(/was staged/.test(b.log) && read(path.join(L, 'home-overlay', 'index.html')) === page(2), 'boot: a newer launcher file is staged');
  b = restage({ touch: ['jtool.js'] }, () => {});
  ok(/was staged/.test(b.log), 'boot: a newer staging script stages again (a service update)');
  // only a file removed, nothing else changed: the folder's time shows it
  b = restage({ touch: ['app'] }, () => {
    fs.writeFileSync(path.join(L, 'app', 'old.js'), '1');
    cp.spawnSync('sh', [path.join(L, 'stage-home.sh')], { env: env() });
    fs.unlinkSync(path.join(L, 'app', 'old.js'));
  });
  ok(
    /was staged/.test(b.log) && !fs.existsSync(path.join(L, 'home-overlay', 'old.js')),
    'boot: a file gone from the launcher is removed from the staged copy'
  );
  b = restage({ touch: ['app'] }, () => {
    // a tar extraction keeps the archive's older time: the content still counts
    fs.writeFileSync(path.join(L, 'app', 'index.html'), page(4));
    const old = new Date(Date.now() - 600000);
    fs.utimesSync(path.join(L, 'app', 'index.html'), old, old);
    cp.spawnSync('sh', [path.join(L, 'stage-home.sh')], { env: env() });
  });
  ok(read(path.join(L, 'home-overlay', 'index.html')) === page(4), 'boot: a changed file with an older time is still copied');

  // 6. the AirPlay crash report the language change caused is removed; any other crash report stays
  {
    setup({});
    fs.writeFileSync(path.join(w, 'stamp'), '');
    const later = new Date(Date.now() + 5000);
    const rep = (n, prog) => {
      fs.writeFileSync(path.join(rdx, n), zlib.gzipSync('Signal: 6\nCmdline: ' + prog + '\n'));
      fs.utimesSync(path.join(rdx, n), later, later);
    };
    rep('RDXDErr2_LunaExecutable_1.gz', '/usr/palm/applications/airplay/LunaExecutable');
    rep('RDXDErr2_LunaExecutable_2.gz', '/usr/palm/applications/other/LunaExecutable');
    // the form seen on a C4 (33.22.75): plain text, a name with spaces, a colon and control characters
    const c4 =
        'LunaExecutable__Linux Crash: LunaExecutable crashes at location \u0002lib\u0002libc.so.6 (x) [0xf3]____LunaExecutable.6850.1o',
      c4other = c4.replace('6850', '6851');
    fs.writeFileSync(
      path.join(rdx, c4),
      '\n\n\nCreated Time = x\n***Aborted\nComm: LunaExecutable\nCmdline: /usr/palm/applications/airplay/LunaExecutable\n'
    );
    fs.writeFileSync(path.join(rdx, c4other), '***Aborted\nCmdline: /usr/palm/applications/youtube/LunaExecutable\n');
    fs.utimesSync(path.join(rdx, c4), later, later);
    fs.utimesSync(path.join(rdx, c4other), later, later);
    const fn = /\ndrop_airplay_crash\(\) \{[\s\S]*?\n\}\n/.exec(read(path.join(root, 'scripts', '10-cleanyourtv-home')))[0];
    const sh =
      'up() { echo 1; }\nsay() { echo "$*" >> ' +
      log +
      '; }\nRDX=' +
      rdx +
      '\nSTAMP=' +
      path.join(w, 'stamp') +
      fn +
      'drop_airplay_crash\n';
    cp.spawnSync('sh', ['-c', sh], { env: env() });
    ok(
      !fs.existsSync(path.join(rdx, 'RDXDErr2_LunaExecutable_1.gz')) &&
        fs.existsSync(path.join(rdx, 'RDXDErr2_LunaExecutable_2.gz')) &&
        !fs.existsSync(path.join(rdx, c4)) &&
        fs.existsSync(path.join(rdx, c4other)),
      'boot: only the AirPlay crash report is removed (gzipped or plain, either name), so a power-off stays a power-off'
    );
  }

  // 7. a language change that did not finish (power lost) is put back at the next boot
  b = boot({
    before: () => {
      fs.writeFileSync(path.join(state, 'ui'), 'fr');
      fs.writeFileSync(path.join(L, 'locale-ui.restore'), 'de-AT\n');
    },
  });
  ok(
    read(path.join(state, 'ui')).trim() === 'de-AT' && !fs.existsSync(path.join(L, 'locale-ui.restore')),
    'boot: a half-done change is undone'
  );

  // 7b. settingsservice does not answer at the boot restore: no rescan this time (sam is restarted), and the restore is tried again
  b = boot(
    {
      before: () => {
        fs.writeFileSync(path.join(state, 'ui'), 'de');
        fs.writeFileSync(path.join(L, 'locale-ui.restore'), 'de-AT\n');
        fs.writeFileSync(path.join(state, 'nosettings'), '');
      },
    },
    decided
  );
  ok(
    /trying again for two minutes/.test(b.log) && /no rescan this time/.test(b.log) && /systemctl restart sam/.test(b.calls),
    'boot: a language that could not be put back is tried again, and the app manager is restarted instead'
  );
  ok(!/the UI language is de-AT again/.test(b.log), 'boot: and the log does not claim it was put back');

  // 8. LG's Home selected (DISABLE): only the service runs
  b = boot({ before: () => fs.writeFileSync(path.join(L, 'DISABLE'), '') });
  ok(!/mount/.test(b.calls), "boot: with LG's Home selected nothing is mounted");
  ok(!fs.existsSync(path.join(w, 'stamp')), 'boot: a run without a language change leaves the crash report stamp alone');
  b = boot({ kind: 'web', front: 'com.webos.app.home' }, decided);
  ok(!fs.existsSync(path.join(w, 'stamp')), 'boot: the web Home (no rescan) writes no stamp either');

  // 9. power-report.sh (Share log, diagnose.sh): the start's timeline from LG's boot log, the first two minutes only
  {
    const bl = path.join(w, 'bootd.log');
    fs.writeFileSync(
      bl,
      'PERFORMANCE( 10.406513600) : Boot) BOOTD_START\n' +
        "DEBUG( 15.739674700) : BootSequencer) 'com.webos.app.home' is foreground\n" +
        'DEBUG( 27.327161600) : BootSequencer) foreground is empty\n' +
        'DEBUG( 50.488941540) : Service) Handle-getBootStatus:Sender(x)\n' +
        'PERFORMANCE(5298.878031400) : Boot) OLD_POWERSTATUS_active\n'
    );
    const r = cp.spawnSync('sh', [path.join(root, 'scripts', 'power-report.sh')], {
      env: env({ CYTV_BOOTD_LOG: bl }),
      encoding: 'utf8',
    });
    ok(
      r.status === 0 &&
        /\n10\.4 BOOTD_START\n15\.7 'com\.webos\.app\.home' is foreground\n27\.3 foreground is empty\n/.test(r.stdout) &&
        !/5298|getBootStatus/.test(r.stdout),
      'power report: the start, second by second'
    );
  }
});
