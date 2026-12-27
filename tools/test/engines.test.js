// The old browsers of tools/oldchrome.js: only the pinned Chromium 68 and 79 count. Made-up archives with small programs stand in.
const fs = require('fs'),
  path = require('path'),
  cp = require('child_process'),
  crypto = require('crypto');
const { root, tmp, ok, run } = require('./lib');
const { ENGINES, major, unpack } = require('../engines.js');

run(async () => {
  ok(
    major('Chromium 68.0.3440.0 ') === 68 &&
      major('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/79.0.3945.0 Safari/537.36') === 79 &&
      major('Google Chrome 120.0.1.2') === 120 &&
      !major('') &&
      !major(undefined) &&
      !major('v8.12.0') &&
      !major('a script for Chromium 68'),
    'the version of a browser is read from what it says, and from nothing else'
  );
  ok(
    ENGINES.map(e => e.major).join() === '68,79' &&
      ENGINES.every(e => /^[0-9a-f]{64}$/.test(e.sums.mac) && /^[0-9a-f]{64}$/.test(e.sums.linux)),
    'both engines are pinned for both platforms'
  );
  // an archive as Google makes them, with a program that says `says`
  const bins = { mac: 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', linux: 'chrome-linux/chrome' };
  let n = 0;
  const made = (plat, says, more) => {
    const dir = path.join(tmp, 'engine' + ++n),
      program = path.join(dir, 'made', bins[plat]),
      cache = path.join(dir, 'cache'),
      zip = path.join(cache, 'chrome-' + plat + '-1.zip');
    cp.spawnSync('mkdir', ['-p', path.dirname(program), cache, path.join(dir, 'to')]);
    fs.writeFileSync(program, '#!/bin/sh\n' + (says ? 'echo "' + says + '"' : 'exit 1') + '\n' + (more || ''), { mode: 0o755 });
    const z = cp.spawnSync('python3', ['-m', 'zipfile', '-c', zip, bins[plat].split('/')[0]], {
      cwd: path.join(dir, 'made'),
      encoding: 'utf8',
    });
    if (z.status !== 0) throw new Error('no archive: ' + z.stderr);
    const sums = {};
    sums[plat] = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
    return { e: { name: 'Chromium 68 (webOS 5)', major: 68, rev: '1', sums }, plat, cache, zip, to: path.join(dir, 'to') };
  };
  const attempt = m => {
    try {
      return unpack(m.e, m.plat, m.cache, m.to);
    } catch (e) {
      return e;
    }
  };
  for (const plat of ['mac', 'linux']) {
    const good = made(plat, 'Chromium 68.0.3440.0');
    // what an earlier version left unpacked in the cache, exchanged by somebody
    const old = path.join(good.cache, 'chromium-' + plat + '-1', bins[plat]);
    cp.spawnSync('mkdir', ['-p', path.dirname(old)]);
    fs.writeFileSync(old, '#!/bin/sh\necho "Chromium 68.9.9.9"\n', { mode: 0o755 });
    const r = attempt(good);
    ok(
      r.bin === path.join(good.to, bins[plat]) && r.says === 'Chromium 68.0.3440.0',
      plat + ': the pinned engine comes from its archive, not from what lies in the cache' + (r.message ? ': ' + r.message : '')
    );
  }
  for (const [says, text] of [
    ['Chromium 79.0.3945.0', 'another old version'],
    ['Google Chrome 143.0.1.2', 'a current browser'],
    ['hello', 'a program that is no browser'],
    ['', 'one that says nothing'],
  ]) {
    const r = attempt(made('linux', says));
    ok(!r.bin && !r.absent && /this is not Chromium 68/.test(r.message), text + ' is refused: ' + r.message);
  }
  const swapped = made('linux', 'Chromium 68.0.3440.0');
  swapped.e.sums.linux = ENGINES[0].sums.linux;
  const refused = attempt(swapped);
  ok(
    !refused.bin && /was not the pinned/.test(refused.message) && !fs.existsSync(swapped.zip) && !fs.readdirSync(swapped.to).length,
    'an archive with another checksum is not even unpacked, whatever its program would say'
  );

  // the whole command, with a cache of this test and nothing to download from
  const can = process.platform === 'darwin' || (process.platform === 'linux' && process.arch === 'x64');
  const plat = process.platform === 'darwin' ? 'mac' : 'linux';
  const bin = path.join(tmp, 'bin'),
    cache = path.join(tmp, 'cache', 'calmtv');
  cp.spawnSync('mkdir', ['-p', bin]);
  fs.writeFileSync(path.join(bin, 'curl'), '#!/bin/sh\necho DOWNLOAD\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'arch'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const whole = offline => {
    const r = cp.spawnSync(process.execPath, [path.join(root, 'tools', 'oldchrome.js')], {
      env: Object.assign({}, process.env, {
        PATH: bin + ':' + process.env.PATH,
        XDG_CACHE_HOME: path.join(tmp, 'cache'),
        CALMTV_OFFLINE: offline || '',
      }),
      encoding: 'utf8',
      timeout: 60000,
    });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  if (can) {
    // engines unpacked by an earlier version, without the archives they came from
    for (const e of ENGINES) {
      const f = path.join(cache, 'chromium-' + plat + '-' + e.rev, bins[plat]);
      cp.spawnSync('mkdir', ['-p', path.dirname(f)]);
      fs.writeFileSync(f, '#!/bin/sh\necho "Chromium ' + e.major + '.0.1.2"\n', { mode: 0o755 });
    }
    const without = whole();
    ok(
      without.code === 3 &&
        /DOWNLOAD/.test(without.out) &&
        /NOT RUN: Chromium 68/.test(without.out) &&
        !/^ok |pages work/m.test(without.out),
      'oldchrome.js without the archives is not run, and nothing counts' +
        (without.code === 3 ? '' : ': ' + without.code + ' ' + without.out)
    );
    const offline = whole('1');
    ok(
      offline.code === 3 && !/DOWNLOAD|downloading/.test(offline.out) && /CALMTV_OFFLINE forbids a download/.test(offline.out),
      'and with CALMTV_OFFLINE it does not try to get them'
    );
    fs.writeFileSync(path.join(cache, 'chrome-' + plat + '-' + ENGINES[0].rev + '.zip'), 'something else');
    const wrong = whole();
    ok(
      wrong.code === 1 && /FAIL .*was not the pinned Chromium 68/.test(wrong.out) && !/^ok |pages work/m.test(wrong.out),
      'with another archive it fails before the first page' + (wrong.code === 1 ? '' : ': ' + wrong.code + ' ' + wrong.out)
    );
  } else ok(whole().code === 3, 'where the old browsers do not exist, oldchrome.js is not run');
});
