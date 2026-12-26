// After an update: what the next start puts right and says (updates.js recover), that a package is read before it is installed, the notes of
// a version, news of updates (updatenews.js) and parts that belong together (matched.js).
const fs = require('fs'),
  path = require('path'),
  zlib = require('zlib'),
  cp = require('child_process'),
  crypto = require('crypto');
const { root, ok, req, memoryConfig, serve, tmp, run } = require('./lib');
const D = process.env.CYTV_DIR;
process.env.CYTV_NATIVE_INFO = path.join(tmp, 'home', 'appinfo.json');
process.env.CYTV_LIVE_INFO = path.join(tmp, 'livetv.json');
process.env.CYTV_SETUP_LOG = path.join(tmp, 'setup.log');
const updates = req('updates');

const file = (name, text) => {
  const f = path.join(D, name);
  if (!fs.existsSync(path.dirname(f))) fs.mkdirSync(path.dirname(f));
  fs.writeFileSync(f, typeof text === 'string' ? text : JSON.stringify(text));
};
const launcher = (dir, version) => {
  file(dir + '/index.html', '<p>');
  file(dir + '/version.json', { version });
};
const there = n => fs.existsSync(path.join(D, n));
const has = dir => JSON.parse(fs.readFileSync(path.join(D, dir, 'version.json'), 'utf8')).version;
const service = version => updates.create({ version, luna: async () => ({}), config: memoryConfig() });
const under = (what, from, to) => file('update.json', { what, from, to, notes: 'made up', at: 5 });

// a package as the build makes it: ar with control.tar.gz
function tar(name, text) {
  const h = Buffer.alloc(512),
    b = Buffer.alloc(Math.ceil(text.length / 512) * 512);
  h.write(name);
  h.write(('00000000000' + text.length.toString(8)).slice(-11) + '\0', 124);
  b.write(text);
  return Buffer.concat([h, b, Buffer.alloc(1024)]);
}
function ipk(control) {
  const parts = [
    ['debian-binary', Buffer.from('2.0\n')],
    ['control.tar.gz', zlib.gzipSync(tar('./control', control))],
  ];
  return Buffer.concat(
    [Buffer.from('!<arch>\n')].concat(
      ...parts.map(([n, d]) => [
        Buffer.from((n + ' '.repeat(48)).slice(0, 48) + (d.length + ' '.repeat(10)).slice(0, 10) + '`\n'),
        d,
        Buffer.alloc(d.length % 2, 10),
      ])
    )
  );
}

run(async () => {
  file('stage-home.sh', 'exit 0\n');
  // the service
  launcher('app', '1.4.0');
  under('service', '1.5.0', '1.6.0');
  file('tmp-service.ipk', 'x');
  await service('1.6.0').recover();
  let l = service('1.6.0').status().last;
  ok(
    l.ok && l.to === '1.6.0' && l.notes === 'made up' && !there('update.json') && !there('tmp-service.ipk'),
    'the new service runs: done, with its notes'
  );
  await service('1.5.0').recover();
  l = service('1.5.0').status().last;
  ok(!l.ok && /did not stay up/.test(l.why), 'the previous one was put back after all: said');
  under('service', '1.5.0', '1.6.0');
  await service('1.5.0').recover();
  ok(!service('1.5.0').status().last.ok && !there('update.json'), 'the new service never started: said');
  fs.unlinkSync(path.join(D, 'update-last.json'));
  await service('1.5.0').recover();
  ok(!('last' in service('1.5.0').status()), 'an ordinary start has nothing to say');

  const buildPath = path.join(D, 'candidate-build');
  ok(updates.installedBuild(buildPath, '') && !updates.installedBuild(buildPath, 'abc1234'), 'only stable omits BUILD');
  file('candidate-build', 'invalid');
  ok(!updates.installedBuild(buildPath, ''), 'malformed package metadata cannot signal stable');
  file('candidate-build', 'abc1234');
  ok(
    updates.installedBuild(buildPath, 'abc1234') && !updates.installedBuild(buildPath, 'def5678') && !updates.installedBuild(buildPath, ''),
    'the package must match the selected build'
  );
  // The version can stay the same through an update and a rollback.
  const startBuild = build => updates.create({ version: '1.6.0', build, config: memoryConfig(), luna: async () => ({}) });
  const attempt = toBuild =>
    file('update.json', {
      what: 'service',
      from: '1.6.0',
      to: '1.6.0',
      fromBuild: 'abc1234',
      toBuild,
      at: 6,
    });
  const old = startBuild('abc1234'),
    newer = startBuild('def5678'),
    stable = startBuild('');
  attempt('def5678');
  await old.recover();
  ok(!old.status().last.ok, 'a stale process cannot confirm a same-version update');
  attempt('def5678');
  await newer.recover();
  ok(newer.status().last.ok, 'the right test build can confirm it');
  await old.recover();
  ok(!old.status().last.ok, 'rollback after a successful start at the same version is reported');
  attempt('');
  await old.recover();
  ok(!old.status().last.ok, 'stable cannot be confirmed while the test build runs');
  attempt('');
  await stable.recover();
  ok(stable.status().last.ok, 'the release can confirm a return to stable');
  fs.unlinkSync(path.join(D, 'update-last.json'));

  // the launcher: the power went between its two moves
  under('launcher', '1.4.0', '1.5.0');
  fs.renameSync(path.join(D, 'app'), path.join(D, 'app.prev'));
  await service('1.5.0').recover();
  l = service('1.5.0').status().last;
  ok(
    has('app') === '1.4.0' && !there('app.prev') && !l.ok && /interrupted/.test(l.why),
    'a Home without files gets the previous ones back'
  );
  // nor does one whose files have nothing in them
  for (const name of ['index.html', 'version.json']) {
    under('launcher', '1.4.0', '1.5.0');
    launcher('app.prev', '1.4.0');
    launcher('app', '1.5.0');
    file('app/' + name, '');
    await service('1.5.0').recover();
    ok(has('app') === '1.4.0' && !there('app.prev'), 'an empty ' + name + ' is not a whole Home');
  }
  // half a copy is not taken for a whole one
  file('app.prev/index.html', '<p>');
  fs.unlinkSync(path.join(D, 'app/version.json'));
  await service('1.5.0').recover();
  ok(there('app.prev') && there('app/index.html'), 'nothing is thrown away for an incomplete copy');
  launcher('app', '1.5.0');
  under('launcher', '1.4.0', '1.5.0');
  await service('1.5.0').recover();
  ok(service('1.5.0').status().last.ok, 'one that was in place already is done');
  file('update.json', '{"what": ');
  await service('1.5.0').recover();
  ok(has('app') === '1.5.0', 'a damaged note changes nothing');

  // the power goes after each file bootstrap.sh puts in place, on the way forward and on the way back: only with all of the new files is it a
  // finished update. The version is in helper.js, the commit in BUILD
  {
    const text = fs.readFileSync(path.join(root, 'scripts/bootstrap.sh'), 'utf8'),
      part = (from, to) => text.slice(text.indexOf('\n' + from), text.indexOf(to, text.indexOf('\n' + from)));
    const functions =
      part('put() {', '\n# something failed') +
      part('digest() {', '\n# What the package puts') +
      part('targets() (', '\nSAVED=') +
      part('copy_files() {', '\n# ----');
    const at = path.join(tmp, 'cut'),
      cuts = path.join(at, 'cuts');
    const make = (dir, version, build) => {
      cp.spawnSync('rm', ['-rf', dir]);
      const files = {
        'config.example.json': '{}',
        'compat.json': '{}',
        'helper/apps.js': build + version,
        'helper/helper.js': "const VERSION = '" + version + "';",
        'helper/zram.js': build + version,
        'scripts/10-cleanyourtv-home': build + version,
        'scripts/15-cleanyourtv-debloat': build + version,
        'scripts/watchdog.sh': build + version,
        'inputhook/ezinject': build + version,
      };
      if (build) files.BUILD = build + '\n';
      for (const n of Object.keys(files)) {
        cp.spawnSync('mkdir', ['-p', path.dirname(path.join(dir, n))]);
        fs.writeFileSync(path.join(dir, n), files[n]);
      }
    };
    // after = 0: nothing is cut
    const sh = (command, S, after) => {
      fs.writeFileSync(cuts, '');
      // taking BUILD away is a step too
      const hook =
        'mv() { command mv "$@" && cut; }\nrm() { command rm "$@" || return 1; case "$*" in *BUILD | *unfinished) cut ;; esac; }\nsync() { :; }';
      const cut = 'cut() { echo >> ' + cuts + '; [ $(wc -l < ' + cuts + ') != ' + after + " ] || sh -c 'kill -9 $PPID'; }";
      return cp.spawnSync('sh', ['-c', [cut, hook, functions, command].join('\n')], {
        env: Object.assign({}, process.env, { S, D, R: '' }),
        encoding: 'utf8',
      });
    };
    const shown = () => [
      fs.readFileSync(path.join(D, 'helper.js'), 'utf8').split("'")[1],
      there('BUILD') ? fs.readFileSync(path.join(D, 'BUILD'), 'utf8').trim() : '',
    ];
    const services = S =>
      ['helper', 'scripts', 'inputhook']
        .reduce((l, d) => l.concat(fs.readdirSync(S + '/' + d).map(n => [d + '/' + n, d === 'inputhook' ? d + '/' + n : n])), [])
        .concat(fs.existsSync(S + '/BUILD') || there('BUILD') ? [['BUILD', 'BUILD']] : []);
    const same = (a, b) => fs.existsSync(a) && fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));
    const all = S => services(S).every(([a, b]) => same(path.join(S, a), path.join(D, b)));
    const A = 'aaaaaaa',
      B = 'bbbbbbb';
    for (const [from, to, what] of [
      [['1.5.0', ''], ['1.6.0', ''], 'a release'],
      [['1.6.0', ''], ['1.6.0', B], 'a test build of the same version'],
      [['1.6.0', A], ['1.6.0', B], 'another test build'],
      [['1.6.0', A], ['1.5.0', ''], 'back to an older release'],
    ]) {
      const olds = path.join(at, 'old'),
        news = path.join(at, 'new');
      make(olds, from[0], from[1]);
      make(news, to[0], to[1]);
      for (const way of ['forward', 'back']) {
        let wrong = 0,
          mixed = 0,
          done = 0,
          n = 0;
        for (let more = true; more && n < 40; ) {
          n++;
          for (const f of fs.readdirSync(D)) if (!/^app/.test(f)) cp.spawnSync('rm', ['-rf', path.join(D, f)]);
          fs.mkdirSync(path.join(D, 'backup'));
          let r = sh('copy_files && finished && save_service', olds, 0);
          if (r.status) throw new Error('the earlier service: ' + r.stderr);
          if (way === 'back') sh('copy_files', news, 0);
          r = sh(way === 'back' ? 'restore_service' : 'copy_files && finished', news, n);
          more = r.status !== 0;
          // the next boot (bootstrap.sh restore)
          if (there('backup/unfinished')) sh('restore_service', olds, 0);
          if ((!all(olds) && !all(news)) || there('backup/unfinished') || there('files.new')) mixed++;
          const [version, build] = shown();
          file('update.json', { what: 'service', from: from[0], fromBuild: from[1], to: to[0], toBuild: to[1], at: 1 });
          const it = updates.create({ version, build, config: memoryConfig(), luna: async () => ({}) });
          const log = console.log;
          console.log = () => {};
          await it.recover();
          console.log = log;
          const finished = it.status().last.ok;
          if (finished) done++;
          if (finished !== all(news)) wrong++;
        }
        ok(
          n > 7 && n < 40 && !wrong && !mixed && (way === 'back' || done > 0),
          what +
            ', ' +
            way +
            ': cut off after each of ' +
            (n - 1) +
            ' files, ' +
            wrong +
            ' told wrongly, ' +
            mixed +
            ' left mixed after a boot'
        );
      }
    }
    for (const f of fs.readdirSync(D)) if (!/^app/.test(f)) cp.spawnSync('rm', ['-rf', path.join(D, f)]);
    file('stage-home.sh', 'exit 0\n');
  }

  // a package before it is installed
  const f = path.join(D, 'x.ipk');
  fs.writeFileSync(f, ipk('Package: com.example.app\nVersion: 1.2.3\nArchitecture: all\n'));
  ok(JSON.stringify(updates.packageInfo(f)) === '{"name":"com.example.app","version":"1.2.3"}', 'its own name and version');
  fs.writeFileSync(f, ipk('Package: com.example.app\nVersion: 1.2.3\n').slice(0, 90));
  ok(!updates.packageInfo(f).name, 'half a package has none');
  fs.writeFileSync(f, '<html>');
  ok(!updates.packageInfo(f).name && !updates.packageInfo(f + 'x').name, 'nor has something else');

  // the new package is there, and its bootstrap.sh ends while this service still runs: that is the end of the update, with its reason
  {
    const pkg = ipk('Package: com.cleanyourtv.manager\nVersion: 1.6.0\n'),
      name = 'com.cleanyourtv.manager_1.6.0_all.ipk',
      log = process.env.CYTV_SETUP_LOG,
      script = path.join(process.env.CYTV_SERVICE_DIR, 'bootstrap.sh');
    const web = await serve((q, r) => {
      if (/sha256$/.test(q.url)) return r.end(crypto.createHash('sha256').update(pkg).digest('hex'));
      if (/ipk$/.test(q.url)) return r.end(pkg);
      const files = [name, name + '.sha256'].map(n => ({ name: n, browser_download_url: web.url + '/' + n }));
      r.end(JSON.stringify({ tag_name: 'v1.6.0', assets: files }));
    });
    process.env.CYTV_API = web.url;
    const luna = async () => ({ returnValue: true, appInfo: { version: '1.6.0' } });
    // the system is asked every three seconds whether the package is there
    const setT = global.setTimeout;
    const attempt = async text => {
      if (text === null) fs.unlinkSync(script);
      else fs.writeFileSync(script, text);
      const it = updates.create({ version: '1.5.0', build: '', luna, config: memoryConfig() });
      global.setTimeout = /** @type {any} */ ((fn, ms, ...a) => setT(fn, ms === 3000 ? 1 : ms, ...a));
      const end = it.updateService('1.6.0');
      ok(it.busy(), 'an update is running');
      await Promise.race([end, new Promise(r => setT(r, 8000))]);
      global.setTimeout = setT;
      return { job: it.job(), busy: it.busy(), last: it.status().last };
    };
    fs.writeFileSync(log, '[cleanyourtv] done, says an earlier setup\n');
    let r = await attempt('echo "[cleanyourtv] TV: made up"; echo "[cleanyourtv] ERROR: no room for $1 $2" >&2; exit 1');
    ok(
      r.job.state === 'error' && r.job.message === 'no room for update 1.6.0' && !r.busy,
      'a setup that stops ends the update with its last line, and there can be another: ' + JSON.stringify(r.job)
    );
    ok(r.last && !r.last.ok && r.last.why === 'no room for update 1.6.0' && !there('update.json'), 'the reason is written down');
    ok(/earlier setup[^]*made up[^]*no room/.test(fs.readFileSync(log, 'utf8')), 'all of it is in the setup log, after what was there');
    r = await attempt('exit 3');
    ok(!r.busy && /did not run/.test(r.job.message), 'one that says nothing is not given the words of an earlier one');
    r = await attempt('kill -9 $$');
    ok(!r.busy && r.job.state === 'error', 'nor does one that is killed leave it running');
    r = await attempt(null);
    ok(!r.busy && /bootstrap\.sh/.test(r.job.message), 'one that is not there: ' + r.job.message);
    const exec = req('exec'),
      detached = exec.detached;
    exec.detached = () => {
      const c = new (require('events').EventEmitter)();
      setT(() => c.emit('error', new Error('EAGAIN')), 1);
      return /** @type {any} */ (c);
    };
    r = await attempt('exit 0');
    exec.detached = detached;
    ok(!r.busy && r.job.state === 'error', 'nor one that cannot be started');
    // it ended well, and nothing was restarted
    fs.unlinkSync(path.join(D, 'update-last.json'));
    r = await attempt('exit 0');
    ok(
      !r.busy && /Restart the TV/.test(r.job.message) && !r.last && there('update.json'),
      'without the restart the person is asked for it'
    );
    await service('1.6.0').recover();
    ok(service('1.6.0').status().last.ok, 'and the next start says that it is done');
    fs.unlinkSync(path.join(D, 'update-last.json'));
    delete process.env.CYTV_API;
    web.server.close();
  }

  // the notes of a version
  const notes = updates.plainNotes(
    '## New\r\n- **Fast** [start](https://example.invalid/x)\n* `code` <script>x</script>\n\n\n\n---\nbuild: abc1234\nbranch: x\nSee https://example.invalid'
  );
  ok(notes === 'New\n\u2022 Fast start\n\u2022 code x\n\nSee', 'plain lines without markup and addresses');
  ok(updates.plainNotes(null) === '' && updates.plainNotes('x'.repeat(5000)).length === 900, 'none, or not too many');

  // news of updates
  let time = 1e12,
    front = 'netflix',
    to = '1.6.0',
    checks = 0,
    shows = true;
  const cards = [],
    opts = {},
    parts = { apps: { front: async () => ({ appId: front }) }, notify: { show: async c => (cards.push(c), { returnValue: shows }) } };
  const up = {
    check: async () => checks++,
    busy: () => false,
    status: () => ({ service: { updateTo: to }, frontend: { updateTo: null }, release: { build: '' } }),
  };
  const news = req('updatenews').create({ now: () => time, config: { options: () => opts }, feature: n => parts[n] }, up);
  const later = async ms => {
    time += ms;
    await news.tick();
  };
  const HOUR = 3600000;
  await later(HOUR);
  ok(!checks, 'off until somebody asks for it');
  opts.updateNews = 'daily';
  await later(0);
  ok(checks === 1 && !cards.length, 'not over an app');
  front = 'com.webos.app.home';
  shows = false;
  await later(HOUR);
  shows = true;
  await later(HOUR);
  ok(checks === 1 && cards.length === 2 && /1\.6\.0/.test(cards[1].text), 'on Home, once more when the card did not come up');
  await later(HOUR);
  await later(24 * HOUR);
  ok(checks === 2 && cards.length === 2, 'the same version is told once');
  to = '1.7.0';
  await later(24 * HOUR);
  ok(checks === 3 && cards.length === 3, 'a new one again');
  opts.updateNews = 'weekly';
  await later(24 * HOUR);
  ok(checks === 3, 'weekly is not daily');
  const fresh = req('updatenews').create({ now: () => time, config: { options: () => opts }, feature: n => parts[n] }, up);
  time += 8 * 24 * HOUR;
  const soon = req('updatenews').create({ now: () => time, config: { options: () => opts }, feature: n => parts[n] }, up);
  await soon.tick();
  ok(checks === 3, 'not right after the start');
  await fresh.tick();
  ok(checks === 4 && cards.length === 3, 'a restart remembers what was told');

  // parts that belong together
  const { matched } = req('matched'),
    at = (v, build) => matched({ version: v, build }),
    home = path.join(tmp, 'home'),
    manifest = path.join(home, 'parts.json'),
    good = { schema: 1, build: '0123456789ab', service: '1.6.0', live: '0.2.0', protocols: { from: 2, to: 2 } },
    write = o => fs.writeFileSync(manifest, typeof o === 'string' ? o : JSON.stringify(Object.assign({}, good, o)));
  const says = m => [m.state, m.why, m.needs.map(n => n.part + ' ' + (n.have || 'none') + '<' + n.want).join('+')].join('|');
  ok(at('1.5.0') === null, 'without the native Home there is nothing to match');
  fs.mkdirSync(home);
  fs.writeFileSync(process.env.CYTV_NATIVE_INFO, '{"version":"0.2.0"}');
  ok(says(at('1.6.0')) === 'unknown|absent|', 'a Home without parts.json: nobody can tell, and nothing is blamed');
  for (const [what, text] of [
    ['an empty one', ''],
    ['a truncated one', JSON.stringify(good).slice(0, 40)],
    ['a list', '[]'],
    ['no object', '"1.6.0"'],
    ['one that is far too large', JSON.stringify(Object.assign({ more: 'x'.repeat(70000) }, good))],
  ]) {
    write(text);
    ok(says(at('1.6.0')) === 'unknown|damaged|', what + ' is damaged, not empty');
  }
  for (const [what, o] of [
    ['the one from before builds and protocols', '{"service":"1.6.0","live":"0.2.0"}'],
    ['no build', { build: undefined }],
    ['a build that is none', { build: 'latest' }],
    ['a service that is no version', { service: '1.6' }],
    ['no Live TV', { live: undefined }],
    ['no protocols', { protocols: undefined }],
    ['protocols the wrong way round', { protocols: { from: 3, to: 2 } }],
    ['protocols as text', { protocols: { from: '2', to: '2' } }],
    ['a schema as text', { schema: '1' }],
  ]) {
    write(o);
    ok(says(at('1.6.0')) === 'unknown|incomplete|', what + ': incomplete');
  }
  write({ schema: 2 });
  ok(says(at('1.6.0')) === 'unknown|newer|', 'one from the future is not read as one of today');
  write({});
  ok(says(at('1.5.0')) === 'missing||service 1.5.0<1.6.0+live none<0.2.0', 'an older service and no Live TV');
  for (const [v, want] of [
    ['0.1.9', 'missing||live 0.1.9<0.2.0'],
    ['0.3.0', 'missing||live 0.3.0<0.2.0'],
    ['0.2.0', 'match||'],
  ]) {
    fs.writeFileSync(process.env.CYTV_LIVE_INFO, JSON.stringify({ version: v }));
    ok(says(at('1.6.1')) === want, 'Live TV ' + v + ': ' + want.split('|')[0]);
  }
  for (const [from, to, want] of [
    [1, 1, 'incompatible||'],
    [3, 4, 'incompatible||'],
    [1, 2, 'match||'],
    [2, 9, 'match||'],
  ]) {
    write({ protocols: { from, to } });
    ok(says(at('1.6.1')) === want, 'a Home that speaks ' + from + ' to ' + to + ': ' + want.split('|')[0]);
  }
  write({});
  const both = at('1.6.1', 'fedcba987654');
  ok(both.build === '0123456789ab' && both.service.build === 'fedcba987654', 'the build of each is told');
  ok(both.state === 'mixed' && both.mixed.join() === 'service', 'the versions fit, the service is of another build');
  const live = path.join(path.dirname(process.env.CYTV_LIVE_INFO), 'BUILD');
  ok(at('1.6.1', '0123456789ab').state === 'match', 'the same build of all; Live TV does not say one');
  fs.writeFileSync(live, 'fedcba987654\n');
  ok(at('1.6.1', '0123456789ab').mixed.join() === 'live', 'the same version of Live TV from another build');
  fs.writeFileSync(live, '0123456789ab\n');
  ok(at('1.6.1', '0123456789ab').state === 'match', 'and of the same');
  write({ build: '' });
  ok(at('1.6.1', 'fedcba987654').state === 'match', 'a Home that does not know its build blames nobody');
  write({});
  ok(at('1.6.1').service.build === '', 'a service that does not know its build says so');
  // the files of the service change under the running process
  const own = path.join(process.env.CYTV_DIR, 'helper.js'),
    mark = path.join(process.env.CYTV_DIR, 'BUILD'),
    was = fs.existsSync(own) ? fs.readFileSync(own) : null;
  const files = (v, b) => {
    fs.writeFileSync(own, "// the service\nconst VERSION = '" + v + "';\n");
    if (b) fs.writeFileSync(mark, b + '\n');
    else if (fs.existsSync(mark)) fs.unlinkSync(mark);
    return at('1.6.1', '0123456789ab').service.replaced;
  };
  ok(files('1.6.1', '0123456789ab') === false, 'the files are the ones that are running');
  ok(files('1.6.1', 'fedcba987654') === true, 'another build of the same version waits for a restart');
  ok(files('1.7.0', '0123456789ab') === true && files('1.6.1', '') === true, 'so do another version and one without a build');
  if (fs.existsSync(mark)) fs.unlinkSync(mark);
  if (was) fs.writeFileSync(own, was);
  else fs.unlinkSync(own);
  // what the manager makes of it: something for every state but a match, whole sentences and nothing that is not there
  const page = fs.readFileSync(path.join(__dirname, '../../manager/src/js/menu.js'), 'utf8'),
    from = page.indexOf('function partsNews(m)'),
    partsNews = new Function(page.slice(from, page.indexOf('\nfunction updateRows', from)) + '; return partsNews;')();
  const words = m => {
    const n = partsNews(m);
    return n && [n.t, n.sub, n.d].every(x => !!x && !/undefined|null|NaN|\[object/.test(x)) ? n.t + '|' + n.d : n;
  };
  const shown = (o, v, b) => (write(o), words(at(v || '1.6.1', b)));
  ok(shown({}, '1.6.1', '0123456789ab') === null, 'the manager says nothing when all belongs together');
  ok(
    partsNews(Object.assign(at('1.6.1', '0123456789ab'), { service: { version: '1.6.1', build: '', replaced: true } })).t ===
      'Restart to finish the update',
    'an earlier service that is still running comes first'
  );
  for (const [state, title, part, ...a] of [
    ['missing', 'Home needs other versions', 'service 1.6.0 (here: 1.5.0)', {}, '1.5.0'],
    ['mixed', 'Home has parts of another build', 'service (fedcba9)', {}, '1.6.1', 'fedcba987654'],
    ['incompatible', 'Home and the service do not fit', 'Apps and inputs still open', { protocols: { from: 3, to: 3 } }],
    [
      'incompatible and too old',
      'Home and the service do not fit',
      'service 1.6.0 (here: 1.5.0)',
      { protocols: { from: 3, to: 3 } },
      '1.5.0',
    ],
    ['incomplete', 'Home does not say what it needs', 'incomplete', { protocols: null }],
    ['newer', 'Home does not say what it needs', 'newer', { schema: 2 }],
    ['damaged', 'Home does not say what it needs', 'damaged', '{'],
  ]) {
    const w = shown(...a);
    ok(typeof w === 'string' && w.startsWith(title) && w.includes(part), 'and says so: ' + state);
  }
  fs.unlinkSync(manifest);
  ok(words(at('1.6.1')).includes('does not say which service'), 'and says so: absent');
  write({});
  fs.writeFileSync(process.env.CYTV_NATIVE_INFO, '{"vers');
  ok(says(at('1.6.1')) === 'unknown|home|', 'a Home whose own version cannot be read is there, but unknown');
  ok(words(at('1.6.1')).includes('does not say its version'), 'and says so: no version');
});
