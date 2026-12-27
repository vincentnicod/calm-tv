// Disk errors and power cuts for the tests of copying and removing settings: the n-th change on the disk fails, or the power goes before or
// after it. Everything happens in this process, on made-up files in the test's own folder.
// 'half': the power goes while a file is written. 'lost': it goes after the change, and every rename, new file and new folder that no sync of
// its folder followed is undone, and a file that was not synced itself is empty. That is harder than the TV's ext4, where a sync takes along what was changed before it. Deletions stay.
'use strict';
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto');

const CHANGES = ['mkdirSync', 'writeFileSync', 'renameSync', 'unlinkSync', 'rmdirSync', 'fsyncSync'];
const error = code => Object.assign(new Error(code), { code });

/**
 * Runs fn while the at-th change (from 1) goes wrong.
 * how: 'error' this one fails, 'dead' this one and every later one fails, 'before', 'after', 'half' and 'lost': the power goes, so nothing
 * later happens.
 * @returns {{changes: string[], value: any, error: any, cut: boolean}} changes: what was done or tried, in order
 */
function during(fn, at, how, code) {
  const real = {},
    changes = [],
    open = fs.openSync,
    opened = {};
  let cut = false,
    unsynced = []; // {dir, undo}, the newest first
  const written = {}; // files that were not synced, open, so that they are found under any name: {inode: fd}
  const settled = ino => written[ino] && (fs.closeSync(written[ino]), delete written[ino]);
  fs.openSync = function (f) {
    const fd = open.apply(fs, arguments);
    opened[fd] = String(f);
    return fd;
  };
  // what a change needs to be undone, looked at before it is made
  const undoing = (name, f, to) => {
    if (name === 'renameSync') {
      const was = fs.existsSync(to) && fs.statSync(to).isFile() ? fs.readFileSync(to) : null;
      return [{ dir: path.dirname(to), undo: () => (real.renameSync(to, f), was && fs.writeFileSync(to, was)) }];
    }
    return name === 'mkdirSync' || (name === 'writeFileSync' && !fs.existsSync(f)) ? [{ dir: path.dirname(f), undo: () => rm(f) }] : [];
  };
  CHANGES.forEach(name => {
    real[name] = fs[name];
    fs[name] = function () {
      if (cut) throw error('POWER');
      const args = arguments;
      changes.push(name.replace('Sync', '') + ' ' + [args[0], name === 'renameSync' ? args[1] : ''].join(' ').trim());
      const n = changes.length;
      if (how === 'half' && n === at) real[name](args[0], args[1].slice(0, args[1].length / 2), args[2]);
      if (/before|half/.test(how) && n === at) {
        cut = true;
        throw error('POWER');
      }
      if ((how === 'error' && n === at) || (how === 'dead' && n >= at)) throw error(code || 'EIO');
      // a real fsync only costs time: nothing here takes the power from this computer
      const undo = undoing(name, args[0], args[1]);
      if (name === 'fsyncSync') settled(fs.fstatSync(args[0]).ino);
      const r = name === 'fsyncSync' ? undefined : real[name].apply(fs, args);
      if (name === 'writeFileSync') {
        const fd = open(args[0], 'r+');
        settled(fs.fstatSync(fd).ino);
        written[fs.fstatSync(fd).ino] = fd;
      }
      unsynced = name === 'fsyncSync' ? unsynced.filter(c => c.dir !== opened[args[0]]) : undo.concat(unsynced);
      if (/after|lost/.test(how) && n === at) {
        cut = true;
        throw error('POWER');
      }
      return r;
    };
  });
  let value, failed;
  try {
    value = fn();
  } catch (e) {
    failed = e;
  } finally {
    CHANGES.forEach(name => (fs[name] = real[name]));
    fs.openSync = open;
  }
  for (const ino of Object.keys(written)) {
    if (how === 'lost' && cut) fs.ftruncateSync(written[ino]);
    settled(ino);
  }
  if (how === 'lost' && cut)
    unsynced.forEach(c => {
      try {
        c.undo();
      } catch (_) {} // a later change that is on the disk took it along
    });
  return { changes, value, error: failed, cut };
}

/** Every way each change of fn can go wrong. make() sets the disk up again each time; see(result, at, how) looks at what is left. */
function everywhere(make, fn, see, codes) {
  make();
  const all = during(fn, 0, '').changes,
    total = all.length;
  let n = 0;
  for (let at = 1; at <= total; at++)
    for (const how of ['error', 'dead', 'before', 'after', 'lost'].concat(/^writeFile/.test(all[at - 1]) ? 'half' : []))
      for (const code of how === 'error' || how === 'dead' ? codes || ['EIO'] : ['']) {
        make();
        see(during(fn, at, how, code), at, how + (code ? ' ' + code : ''));
        n++;
      }
  return { total, n };
}

/** Every file and folder below dir: name, mode and checksum. Nothing of what is in them. */
function tree(dir) {
  const out = {};
  const walk = (d, at) => {
    for (const n of fs.readdirSync(d).sort()) {
      const f = path.join(d, n),
        s = fs.lstatSync(f),
        name = at + n;
      out[name + (s.isDirectory() ? '/' : '')] =
        (s.mode & 0o777).toString(8) +
        (s.isFile() ? ' ' + crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 16) : '');
      if (s.isDirectory()) walk(f, name + '/');
    }
  };
  walk(dir, '');
  return out;
}

// rm -rf and mkdir -p without another process (Node 8 has neither)
function rm() {
  for (const f of [].slice.call(arguments)) {
    let s = null;
    try {
      s = fs.lstatSync(f);
    } catch (_) {
      continue;
    }
    if (!s.isDirectory()) fs.unlinkSync(f);
    else {
      fs.readdirSync(f).forEach(n => rm(path.join(f, n)));
      fs.rmdirSync(f);
    }
  }
}
function put(dir, name, data) {
  const make = d => fs.existsSync(d) || (make(path.dirname(d)), fs.mkdirSync(d));
  make(path.dirname(path.join(dir, name)));
  fs.writeFileSync(path.join(dir, name), data);
}

module.exports = { during, everywhere, tree, rm, put };
