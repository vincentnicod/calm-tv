// The files a part of the service keeps (store.js): what is read when they are missing, damaged or cannot be read, and that a power cut
// leaves the one before or the new one.
const fs = require('fs'),
  path = require('path');
const { ok, run, req, call, memoryConfig, tmp } = require('./lib');
const store = req('store'),
  P = req('paths');

// what happens to the files, in order: 'made <name> <mode>', 'flushed <name>', 'moved <name>', 'written <name>' (by name, in place)
function watch(fn) {
  const real = { openSync: fs.openSync, fsyncSync: fs.fsyncSync, renameSync: fs.renameSync, writeFileSync: fs.writeFileSync },
    names = {},
    done = [];
  const stub = /** @type {any} */ (fs);
  stub.openSync = (f, flags, mode) => {
    const fd = real.openSync(f, flags, mode);
    if (/w/.test(String(flags))) {
      names[fd] = path.basename(String(f));
      done.push('made ' + names[fd] + ' ' + (fs.fstatSync(fd).mode & 0o777).toString(8));
    }
    return fd;
  };
  stub.fsyncSync = fd => (done.push('flushed ' + names[fd]), real.fsyncSync(fd));
  stub.renameSync = (a, b) => (done.push('moved ' + path.basename(b)), real.renameSync(a, b));
  stub.writeFileSync = (f, d, o) => {
    if (typeof f !== 'number') done.push('written ' + path.basename(f));
    return real.writeFileSync(f, d, o);
  };
  try {
    fn();
  } finally {
    Object.assign(fs, real);
  }
  return done;
}
const kept = (done, name) =>
  done.filter(d => d.indexOf(name) >= 0).join() === ['made ' + name + '.tmp 600', 'flushed ' + name + '.tmp', 'moved ' + name].join();

run(async () => {
  // who keeps settings through it
  {
    const conf = path.join(tmp, 'config.json');
    const one = watch(() =>
      req('config')
        .create(conf, { log: () => {} })
        .update('test', c => void (c.dock = ['film']))
    );
    ok(
      kept(one, 'config.json') && JSON.parse(fs.readFileSync(conf, 'utf8')).dock[0] === 'film',
      'the settings are flushed before they count'
    );
  }
  const file = path.join(tmp, 'kept.json');
  let done = watch(() => store.write(file, '{"a":1}'));
  ok(
    kept(done, 'kept.json') && store.read(file, store.isObject).a === 1,
    'written beside, for root only, flushed, then moved (' + done + ')'
  );
  fs.writeFileSync(file + '.tmp', 'left behind', { mode: 0o666 });
  fs.chmodSync(file + '.tmp', 0o666);
  store.write(file, '{"a":2}');
  ok((fs.statSync(file).mode & 0o777) === 0o600, 'what a power cut left behind gives nobody else rights');
  fs.mkdirSync(file + '.tmp');
  let refused = false;
  try {
    store.write(file, '{"a":3}');
  } catch (_) {
    refused = true;
  }
  ok(
    refused && fs.existsSync(file + '.tmp') && store.read(file, store.isObject).a === 2,
    'a folder in its way is left alone, and it says so'
  );
  fs.rmdirSync(file + '.tmp');
  for (const [name, broken] of [
    ['fsyncSync', () => fail('EIO')],
    ['writeFileSync', () => fail('ENOSPC')],
    ['renameSync', () => fail('EIO')],
  ]) {
    const real = fs[name];
    let said = '';
    /** @type {any} */ (fs)[name] = broken;
    try {
      store.write(file, '{"a":3}');
    } catch (e) {
      said = e.code;
    }
    /** @type {any} */ (fs)[name] = real;
    ok(
      said && store.read(file, store.isObject).a === 2 && !fs.existsSync(file + '.tmp'),
      name + ' fails: the one before stays, nothing else'
    );
  }

  // who keeps something that way
  const vpn = req('vpn').create({ config: memoryConfig({}), feature: () => null });
  const conf =
    '[Interface]\nPrivateKey = ' +
    Buffer.alloc(32, 1).toString('base64') +
    '\nAddress = 10.0.0.2/32\nDNS = 10.0.0.1\n[Peer]\nPublicKey = ' +
    Buffer.alloc(32, 2).toString('base64') +
    '\nAllowedIPs = 0.0.0.0/0\nEndpoint = 127.0.0.1:51820\n';
  done = watch(() => vpn.addServer(conf, 'Example'));
  ok(kept(done, 'example.conf') && kept(done, 'servers.json'), "the VPN's file and list (" + done + ')');

  const native = req('native').create({ config: memoryConfig({}), feature: () => null });
  const profile = revision => ({ profile: { schemaVersion: 1, revision, own: true, config: { dock: ['app.' + revision], hidden: [] } } });
  await call(native, '/api/native/profile', 'POST', profile(1));
  const steps = [];
  const real = fs.renameSync;
  fs.renameSync = (a, b) => (steps.push(path.basename(String(b))), real(a, b));
  const flush = fs.fsyncSync;
  let flushed = 0;
  fs.fsyncSync = fd => (flushed++, flush(fd));
  const r = await call(native, '/api/native/profile', 'POST', Object.assign({ base: profile(1).profile }, profile(2)));
  fs.renameSync = real;
  fs.fsyncSync = flush;
  ok(
    r.code === 200 && steps.join() === 'profile.json.previous,profile.json' && flushed === 2,
    "the native Home's profile and the one before it (" + r.code + ' ' + steps + ', ' + flushed + ' flushed)'
  );
  ok(fs.existsSync(path.join(P.NATIVE, 'profile.json')), 'and it is there');
});

function fail(code) {
  throw Object.assign(new Error(code), { code });
}
