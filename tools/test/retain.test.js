// What "uninstall.sh --keep-config" keeps (helper/retain.js), and that a copy counts only when all of it is there.
const fs = require('fs'),
  path = require('path'),
  cp = require('child_process');
const { ok, run, req, tmp, root } = require('./lib');
run(async () => {
  const { SEAL } = req('retain');
  const keep = from => Object.keys(req('retain').keep(from).files);
  const D = path.join(tmp, 'service'),
    K = D + '.keep';
  const PRIVATE = 'made-up-secret';
  const put = (name, data) => {
    cp.spawnSync('mkdir', ['-p', path.dirname(path.join(D, name))]);
    fs.writeFileSync(path.join(D, name), data === undefined ? 'text of ' + name : data);
  };
  const tree = (dir, at) => {
    let out = [];
    for (const n of fs.readdirSync(path.join(dir, at || ''))) {
      const name = at ? at + '/' + n : n;
      out = out.concat(fs.statSync(path.join(dir, name)).isDirectory() ? tree(dir, name) : name);
    }
    return out.filter(n => n !== SEAL).sort();
  };
  const jpeg = Buffer.from([255, 216, 0, 1, 128, 255, 217]);
  const conf = { dock: ['film'], voice: { key: 'own-key' }, later: { x: 1 }, options: { liveTv: false } };
  const good = {
    'usage.json': '{"film": 2}',
    'native/profile.json': '{"schemaVersion": 1, "later": 1}',
    'native/profile.json.previous': '{"schemaVersion": 1}',
    'native/actions.json': '[]',
    'native/copies/1777809600000.json': '{}',
    'native/copies/5000.json': '{}', // made before the network had set the clock
    'native/pictures/0123456789abcdef.jpg': jpeg,
  };
  for (const n of Object.keys(good)) put(n, good[n]);
  put('config.json', JSON.stringify(Object.assign({ notifyApi: { token: PRIVATE }, vpn: { on: true, server: PRIVATE } }, conf)));
  const never = [
    'native/guest.json',
    'native/guest-view',
    'native/dashboard-view',
    'native/calendar.json',
    'native/widgets-cache.json',
    'native/profile.json.tmp',
  ];
  never.push('native/copies/1.tmp', 'native/pictures/x.jpg.tmp', 'native/later.json', 'phone/key.pem', 'phone/devices.json');
  never.push('live/playlist.m3u', 'vpn/home.conf', 'voice/model', 'helper.js', 'DISABLE');
  for (const n of never) put(n, PRIVATE);

  const names = Object.keys(good).concat('config.json').sort();
  const before = tree(D).map(n => fs.readFileSync(path.join(D, n), 'hex'));
  ok(
    keep(D).sort().join() === names.join() && tree(K).join() === names.join(),
    'the settings, the copies, the pictures and the usage are kept'
  );
  ok(
    Object.keys(good).every(n => fs.readFileSync(path.join(K, n)).equals(fs.readFileSync(path.join(D, n)))),
    'byte for byte, also what a newer version wrote'
  );
  const kept = JSON.parse(fs.readFileSync(path.join(K, 'config.json'), 'utf8'));
  ok(JSON.stringify(kept) === JSON.stringify(conf), 'without the access of other devices and a VPN that has no servers any more');
  ok(
    !tree(K).some(n => n.includes(PRIVATE) || fs.readFileSync(path.join(K, n), 'latin1').includes(PRIVATE)),
    'nothing of the guest Wi-Fi, calendar, devices, Live TV sources or VPN'
  );
  const mode = f => fs.statSync(path.join(K, f)).mode & 0o777;
  ok(
    names.every(n => mode(n) === 0o600) && ['', 'native', 'native/copies', 'native/pictures'].every(d => mode(d) === 0o700),
    'for root only'
  );
  ok(
    tree(D)
      .map(n => fs.readFileSync(path.join(D, n), 'hex'))
      .join() === before.join(),
    'the originals did not change'
  );

  // anything that goes wrong: said, the copy made before stays whole, no part of a new one is left
  const was = () =>
    tree(K)
      .map(n => n + fs.readFileSync(path.join(K, n), 'hex'))
      .join();
  const first = was();
  const refused = (what, break_, mend) => {
    let why = '';
    break_();
    try {
      keep(D);
    } catch (e) {
      why = e.code || e.message;
    }
    mend();
    ok(why && was() === first && !fs.existsSync(K + '.part'), what + ': ' + why);
  };
  const text = fs.readFileSync(path.join(D, 'config.json'));
  put('usage.json', '{"film": 3}');
  const patch = (name, fn) => {
    const real = fs[name];
    return [() => (fs[name] = fn(real)), () => (fs[name] = real)];
  };
  const fail = code => () => {
    throw Object.assign(new Error(code), { code });
  };
  refused(
    'damaged settings',
    () => put('config.json', '{"dock": ['),
    () => put('config.json', text)
  );
  refused(
    'no space',
    ...patch('writeFileSync', real => (f, d, o) => (/copies/.test(f) ? (real(f, 'ha', o), fail('ENOSPC')()) : real(f, d, o)))
  );
  refused('a disk that does not take it', ...patch('fsyncSync', () => fail('EIO')));
  refused(
    'less on the disk than was written',
    ...patch('writeFileSync', real => (f, d, o) => real(f, /profile/.test(f) ? d.slice(1) : d, o))
  );
  refused('no right to read', ...patch('readFileSync', real => (f, o) => (/actions/.test(f) ? fail('EACCES')() : real(f, o))));
  refused('a read-only disk', ...patch('mkdirSync', () => fail('EROFS')));
  const link = path.join(D, 'native/actions.json');
  refused(
    'a link in place of a file',
    () => (fs.unlinkSync(link), fs.symlinkSync(path.join(D, 'native/guest.json'), link)),
    () => (fs.unlinkSync(link), put('native/actions.json', '[]'))
  );
  const copies = path.join(D, 'native/copies');
  refused(
    'a link in place of a folder',
    () => (fs.renameSync(copies, copies + '2'), fs.symlinkSync(copies + '2', copies)),
    () => (fs.unlinkSync(copies), fs.renameSync(copies + '2', copies))
  );
  keep(D);
  ok(fs.readFileSync(path.join(K, 'usage.json'), 'utf8') === '{"film": 3}', 'the next one takes its place');
  fs.mkdirSync(K + '.part');
  fs.writeFileSync(K + '.part/half', '');
  keep(D);
  ok(tree(K).join() === names.join() && !fs.existsSync(K + '.part'), 'what a power cut left is not taken along');

  // as uninstall.sh asks
  const cli = () =>
    cp.spawnSync(process.execPath, [path.join(root, 'helper/retain.js')], {
      env: Object.assign({}, process.env, { CALMTV_DIR: D }),
      encoding: 'utf8',
    });
  let r = cli();
  ok(r.status === 0 && r.stdout === 'kept\n', 'it says that all is kept');
  put('config.json', '[]');
  r = cli();
  ok(
    r.status === 1 && !r.stdout && /could not be copied/.test(r.stderr) && !r.stderr.includes(PRIVATE),
    'and nothing of the kind when it is not'
  );
  for (const n of names) if (n !== 'usage.json') fs.unlinkSync(path.join(D, n));
  ok(keep(D).join() === 'usage.json', 'files that never were are not missed');
});
