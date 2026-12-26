// The folder that the native Home keeps its files in (helper/nativefolder.js). webOS runs Home as a user of its own, and the folder of its
// package belongs to root: seen on a C4, December 2026. /proc and the installed apps are made up here, and so is the change of the owner.
const fs = require('fs'),
  os = require('os'),
  path = require('path');
const { ok, run, call, req, memoryConfig } = require('./lib');
run(async () => {
  const ID = 'com.cleanyourtv.calm.native',
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cytv-folder-')),
    P = req('paths');
  let nr = 0;
  const tv = ({ uid = 5850, gid = 5000, runs = true, exe, mode = 0o755 } = {}) => {
    const at = path.join(root, String(++nr)),
      app = path.join(at, 'apps', ID),
      proc = path.join(at, 'proc'),
      home = path.join(app, 'calm-home'),
      jail = path.join(at, 'jail'), // the same file under another path, as on the TV
      data = path.join(app, 'data');
    [at, path.join(at, 'apps'), app, proc, path.join(proc, '1'), path.join(proc, '7'), path.join(proc, 'sys'), jail].forEach(d =>
      fs.mkdirSync(d)
    );
    fs.writeFileSync(home, '');
    fs.chmodSync(app, mode);
    fs.symlinkSync('/sbin/init', path.join(proc, '1/exe'));
    fs.linkSync(home, path.join(jail, 'calm-home'));
    fs.writeFileSync(path.join(jail, 'other'), '');
    if (runs) fs.symlinkSync(path.join(jail, exe || 'calm-home'), path.join(proc, '7/exe'));
    fs.writeFileSync(
      path.join(proc, '7/status'),
      `Name:\tcalm-home\nUid:\t${uid}\t${uid}\t${uid}\t${uid}\nGid:\t${gid}\t${gid}\t${gid}\t${gid}\n`
    );
    P.APPS = path.join(at, 'apps');
    P.PROC = proc;
    const given = [],
      make = req('nativefolder').create({ chown: (fd, u, g) => given.push([fs.fstatSync(fd).ino, u, g].join()) });
    return { app, data, given, make, owner: () => [fs.statSync(data).ino, uid, gid].join() };
  };
  const is = d => fs.existsSync(d) && (fs.statSync(d).mode & 0o7777).toString(8);

  let t = tv();
  ok(t.make() === true && is(t.data) === '700', 'the folder is made, for its user alone');
  ok(t.given.join(' ') === t.owner(), 'and belongs to the user that Home runs as');
  fs.writeFileSync(path.join(t.data, 'profile.json'), '{"kept":1}');
  ok(t.make() === true && fs.readFileSync(path.join(t.data, 'profile.json'), 'utf8') === '{"kept":1}', 'what is in it stays');

  // whose it is comes from the running program and from nothing else
  t = tv({ runs: false });
  ok(t.make() === false && !is(t.data), 'Home does not run: nothing is made');
  t = tv({ exe: 'other' });
  ok(t.make() === false && !is(t.data), 'another program: nothing is made');
  t = tv({ uid: 0, gid: 0 });
  ok(t.make() === false && !t.given.length, 'as root it can write already');
  t = tv({ uid: 'x' });
  ok(t.make() === false && !t.given.length, 'a user that cannot be read is none');

  // nothing of root is given away through a link, and no folder where others can put one
  t = tv();
  const secret = path.join(root, 'secret');
  fs.mkdirSync(secret, 0o755);
  fs.symlinkSync(secret, t.data);
  ok(t.make() === false && !t.given.length && is(secret) === '755', 'a link in its place is left alone, and so is what it leads to');
  t = tv();
  fs.writeFileSync(t.data, 'x');
  ok(t.make() === false && !t.given.length && fs.readFileSync(t.data, 'utf8') === 'x', 'a file too');
  t = tv({ mode: 0o777 });
  ok(t.make() === false && !is(t.data), 'not in a folder that everybody can write');
  t = tv();
  fs.unlinkSync(path.join(t.app, 'calm-home'));
  fs.rmdirSync(t.app);
  ok(t.make() === false && !fs.existsSync(t.app), 'without the app nothing is made');

  // only when Home says that it has none
  let made = 0;
  const luna = async () => ({ settings: { localeInfo: { locales: { UI: 'fr-CH' } } } }),
    n = req('native').create({
      config: memoryConfig({}),
      luna,
      feature: () => null,
      version: '1',
      folder: () => !!++made,
    });
  let r = (await call(n, '/api/native')).j;
  ok(made === 0 && !('folder' in r) && r.locale === 'fr-CH', 'an ordinary question makes nothing');
  r = (await call(n, '/api/native?folder=1')).j;
  ok(made === 1 && r.folder === true, 'asked for one, the service says that it is there');
  const child = require('child_process');
  child.execFileSync('rm', ['-r', root]);
});
