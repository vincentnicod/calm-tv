// What stays on the TV after "uninstall.sh --keep-config", and how a setup finds it again.
//
// Beside the service's folder D there can be, only while something is being removed or after a power cut:
//   D.keep       the kept settings: complete, read back, with a seal
//   D.keep.old   the copy before that one, until the new one is in place
//   D.keep.part  a copy being made
//   D.keep.new   a copy a setup makes, or what is left of D.removed once nothing in it is needed
//   D.removed    the service's folder of before, with everything in it, also what is private
//   calmtv-keep    the copy of the versions before there was a D.keep, also with what is private
// The last three and D itself are the only ones that can have something private that is not kept.
// A seal (SEAL, in the copy itself) has the number of the copy and a checksum of every file. A copy counts only when it fits its seal, so
// the name of a folder proves nothing. At every moment one of these folders, or D, has all of the settings (retain-faults.test.js).
//
// node retain.js           makes D.keep. uninstall.sh runs it before it changes anything, and again when the service has stopped
// node retain.js finish    puts D.keep in the place of D, when it has the last state of D, and deletes D.removed
// node retain.js recover   for bootstrap.sh, before it makes anything: settles what an interrupted removal left. Exit code 1: it cannot
//                          tell which settings are the right ones, or cannot put them in place. Then no settings are deleted
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto');
const P = require('./paths');

// The person's own choices. Not among them, because they give access or are private: the guest Wi-Fi (native/guest.json), the calendar's
// address (native/calendar.json), what the dashboard fetched, paired devices (phone/), Live TV sources (live/) and VPN servers (vpn/).
const FILES = ['config.json', 'usage.json', 'native/profile.json', 'native/profile.json.previous', 'native/actions.json'];
/** @type {Array<[string, RegExp]>} */
const FOLDERS = [
  ['native/copies', /^\d{1,16}\.json$/],
  ['native/pictures', /^[\w-]{1,64}\.jpg$/],
];
// in config.json: the token other devices send notifications with, and a VPN whose servers do not stay
const NOT_KEPT = ['notifyApi', 'vpn'];
const SEAL = '.kept.json';

const lstat = f => {
  try {
    return fs.lstatSync(f);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
};
function remove(f) {
  const s = lstat(f);
  if (!s) return;
  if (!s.isDirectory()) return fs.unlinkSync(f);
  for (const n of fs.readdirSync(f)) remove(path.join(f, n));
  fs.rmdirSync(f);
}
/** Deletes a file or folder. What cannot be deleted does not keep the rest of it: it may be private. @returns {boolean} whether all is gone */
function wipe(f) {
  try {
    if (fs.lstatSync(f).isDirectory()) {
      fs.readdirSync(f).forEach(n => wipe(path.join(f, n)));
      fs.rmdirSync(f);
    } else fs.unlinkSync(f);
  } catch (e) {
    return e.code === 'ENOENT';
  }
  return true;
}
/** An error of the disk says at which file, also where Node leaves it out. */
function naming(f, fn) {
  try {
    return fn();
  } catch (e) {
    if (e.code && !e.path) e.path = f;
    throw e;
  }
}
const read = f => naming(f, () => fs.readFileSync(f));
function sync(f) {
  const fd = fs.openSync(f, 'r');
  try {
    naming(f, () => fs.fsyncSync(fd));
  } finally {
    fs.closeSync(fd);
  }
}
// the names of what is there to keep
function list(from) {
  const out = FILES.filter(f => lstat(path.join(from, f)));
  for (const [dir, name] of FOLDERS) {
    if (!lstat(path.join(from, dir))) continue;
    for (const f of fs.readdirSync(path.join(from, dir))) if (name.test(f)) out.push(dir + '/' + f);
  }
  return out;
}
function content(from, name) {
  const file = path.join(from, name);
  for (let d = path.dirname(file); d.length > from.length; d = path.dirname(d))
    if (!fs.lstatSync(d).isDirectory()) throw new Error(name + ' is not in a folder of its own');
  if (!fs.lstatSync(file).isFile()) throw new Error(name + ' is not a file');
  const bytes = read(file);
  if (name !== 'config.json') return bytes;
  const c = JSON.parse(bytes.toString('utf8')); // damaged: what is private in it cannot be told apart
  if (!isObject(c)) throw new Error('config.json has no settings');
  for (const k of NOT_KEPT) delete c[k];
  return Buffer.from(JSON.stringify(c, null, 2));
}
const isObject = x => !!x && typeof x === 'object' && !Array.isArray(x);
const sum = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
/** A file of settings that nobody can read any more. It is kept as it is, and said: it may be all there is. */
function unreadable(name, bytes) {
  if (!/\.json(\.previous)?$/.test(name)) return false;
  try {
    const x = JSON.parse(bytes.toString('utf8'));
    return !x || typeof x !== 'object';
  } catch (_) {
    return true;
  }
}
/** What there is to keep now: a checksum for each name, and which of them are unreadable. */
function state(from) {
  /** @type {Object<string, string>} */
  const files = {};
  const damaged = [];
  for (const name of list(from)) {
    const bytes = content(from, name);
    files[name] = sum(bytes);
    if (unreadable(name, bytes)) damaged.push(name);
  }
  return { files, damaged };
}
const names = files => Object.keys(files).sort();
const same = (a, b) => names(a).join('\n') === names(b).join('\n') && names(a).every(n => a[n] === b[n]);

/** Whether it is a folder, and not one that another app put there. */
function own(dir) {
  const s = lstat(dir);
  return !!s && s.isDirectory() && s.uid === process.getuid();
}
/** The seal of a copy that is complete and unchanged, otherwise null. Throws when the disk does not let us see. */
function sealed(dir) {
  if (!own(dir)) return null;
  try {
    const seal = JSON.parse(read(path.join(dir, SEAL)).toString('utf8'));
    if (!isObject(seal) || !isObject(seal.files) || !(seal.generation > 0) || !Array.isArray(seal.damaged)) return null;
    /** @type {Object<string, string>} */
    const there = {};
    const walk = (d, at) => {
      for (const n of fs.readdirSync(d)) {
        const f = path.join(d, n),
          s = fs.lstatSync(f);
        if (s.isDirectory()) walk(f, at + n + '/');
        else if (at + n !== SEAL) there[at + n] = s.isFile() ? sum(read(f)) : 'not a file';
      }
    };
    walk(dir, '');
    return same(there, seal.files) ? seal : null;
  } catch (e) {
    if (e.code && ['ENOENT', 'ENOTDIR', 'EISDIR', 'ELOOP'].indexOf(e.code) < 0) throw e;
    return null;
  }
}
const beside = from => ({
  keep: from + '.keep',
  old: from + '.keep.old',
  part: from + '.keep.part',
  fresh: from + '.keep.new',
  removed: from + '.removed',
  earlier: path.join(path.dirname(from), 'calmtv-keep'),
});

function write(file, bytes) {
  naming(file, () => fs.writeFileSync(file, bytes, { mode: 0o600, flag: 'wx' }));
  sync(file);
}
/** Writes a sealed copy of the settings in from to the folder to, which must not be there. */
function copy(from, to, generation) {
  fs.mkdirSync(to, 0o700);
  /** @type {Object<string, string>} */
  const files = {};
  const dirs = [to],
    damaged = [];
  for (const name of list(from)) {
    const bytes = content(from, name);
    let dir = to;
    for (const d of path.dirname(name).split('/')) {
      dir = path.join(dir, d);
      if (dirs.indexOf(dir) >= 0) continue;
      fs.mkdirSync(dir, 0o700);
      dirs.push(dir);
    }
    write(path.join(to, name), bytes);
    files[name] = sum(bytes);
    if (unreadable(name, bytes)) damaged.push(name);
  }
  write(path.join(to, SEAL), JSON.stringify({ generation, files, damaged }));
  dirs.reverse().forEach(sync);
  if (!sealed(to)) throw new Error('the copy reads back differently');
  return { generation, files, damaged };
}
/** What keep looks at before it changes anything. It only reads, and throws when the settings cannot be kept now. */
function check(from) {
  const at = beside(from);
  if (!fs.lstatSync(from).isDirectory()) throw new Error('no settings folder');
  if (lstat(at.removed)) throw new Error(at.removed + ' is left from an earlier removal. Look what is in it, then delete it');
  const now = state(from),
    was = sealed(at.keep),
    older = sealed(at.old);
  for (const good of [was, older])
    for (const name of now.damaged)
      if (good && good.files[name] && good.damaged.indexOf(name) < 0)
        throw new Error(name + ' is damaged now. ' + (good === was ? at.keep : at.old) + ' has it from before: a new setup puts it back');
  return { now, was, older };
}
/**
 * Makes D.keep. The copy of before goes only when the new one is in place and read back; a copy that already fits stays as it is.
 * @returns {{generation: number, files: Object<string, string>, damaged: string[]}} throws when it could not be done completely
 */
function keep(from) {
  const at = beside(from),
    { now, was, older } = check(from);
  if (was && same(was.files, now.files)) {
    remove(at.part);
    remove(at.old);
    return was;
  }
  let staged = false;
  try {
    remove(at.part);
    const made = copy(from, at.part, Math.max(was ? was.generation : 0, older ? older.generation : 0) + 1);
    staged = true;
    // one of the two older ones is enough, and only one that is whole
    if (was) {
      remove(at.old);
      fs.renameSync(at.keep, at.old);
    } else remove(at.keep);
    fs.renameSync(at.part, at.keep);
    sync(path.dirname(from));
    if (!sealed(at.keep)) throw new Error('the copy reads back differently');
    remove(at.old);
    return made;
  } catch (e) {
    // back to how it was, as far as the disk lets us. What cannot be put back stays where it is: its seal says what it is
    try {
      if (!lstat(at.keep) && lstat(at.old)) fs.renameSync(at.old, at.keep);
      if (!staged || sealed(at.keep)) remove(at.part);
    } catch (_) {}
    throw e;
  }
}

/**
 * The end of a removal: D.keep takes the place of D. Until D.removed is deleted every step can be taken back, and is when one fails, so that
 * uninstall.sh is there to be run again.
 */
function finish(from) {
  const at = beside(from),
    parent = path.dirname(from),
    seal = sealed(at.keep);
  if (lstat(at.removed)) throw new Error(at.removed + ' is left from an earlier removal');
  if (!seal || !same(seal.files, state(from).files)) throw new Error('the copy is not the last state of the settings');
  fs.renameSync(from, at.removed);
  try {
    fs.renameSync(at.keep, from);
    sync(parent);
    if (!sealed(from)) throw new Error('the settings read back differently');
  } catch (e) {
    try {
      if (!lstat(at.keep) && lstat(from)) fs.renameSync(from, at.keep);
      if (!lstat(from)) fs.renameSync(at.removed, from);
    } catch (_) {} // the disk takes nothing more: the folders that are there are named, a setup goes on from them
    throw e;
  }
  const left = [at.removed, at.old, at.part, at.fresh].filter(f => !wipe(f));
  if (left.length) throw Object.assign(new Error(left.join(', ')), { kept: true });
  try {
    fs.unlinkSync(path.join(from, SEAL));
    sync(from);
  } catch (_) {} // it holds nothing private, and a setup deletes it
}

/** What a folder's config.json is: 'settings', 'damaged', or 'none' when there is no such file or folder. */
function condition(dir) {
  if (!lstat(path.join(dir, 'config.json'))) return 'none';
  try {
    return content(dir, 'config.json') && 'settings';
  } catch (e) {
    if (e.code) throw e; // the disk, not the file
    return 'damaged';
  }
}
/** One file of a sealed copy into D: whole or not at all. */
function place(from, dir, name, as = name) {
  let to = from;
  for (const d of path.dirname(as).split('/')) {
    const parent = to;
    to = path.join(to, d);
    if (lstat(to)) continue;
    fs.mkdirSync(to, 0o700);
    sync(parent);
  }
  const file = path.join(from, as);
  remove(file + '.tmp');
  write(file + '.tmp', read(path.join(dir, name)));
  fs.renameSync(file + '.tmp', file);
  sync(to);
}
// config.json last: with it the folder counts as set up
const inOrder = list => list.filter(n => n !== 'config.json').concat(list.filter(n => n === 'config.json'));
/** Puts the sealed copy into D, where some of it can be already. A file that is there and different stops it. */
function fill(from, dir, seal) {
  const there = state(from).files;
  for (const name of names(seal.files))
    if (there[name] && there[name] !== seal.files[name]) throw new Error(name + ' differs in ' + from + ' and ' + dir);
  inOrder(names(seal.files).filter(n => !there[n])).forEach(name => place(from, dir, name));
  if (!same(state(from).files, seal.files)) throw new Error('the settings read back differently');
}
/** A damaged file is never written over: a copy of it stays beside it. */
function setAside(from, name) {
  const file = path.join(from, name),
    bytes = read(file);
  for (let n = 1; ; n++) {
    const to = file + '.damaged' + (n > 1 ? '-' + n : '');
    if (lstat(to) && !(lstat(to).isFile() && read(to).equals(bytes))) continue;
    if (!lstat(to)) {
      remove(to + '.tmp');
      write(to + '.tmp', bytes);
      fs.renameSync(to + '.tmp', to);
    }
    sync(path.dirname(to));
    return to;
  }
}
const folderOf = name => FOLDERS.map(f => f[0]).filter(d => name.indexOf(d + '/') === 0)[0];
/** A file of D: 'good', 'damaged', or 'none' when it is not there. A link or a folder in its place is left alone. */
function have(from, name) {
  const s = lstat(path.join(from, name));
  if (!s) return 'none';
  if (name === 'config.json') return condition(from) === 'settings' ? 'good' : 'damaged';
  return s.isFile() && unreadable(name, read(path.join(from, name))) ? 'damaged' : 'good';
}
/**
 * What only a sealed copy has goes back into a D that is in use: what is missing in D, and what is damaged there and good in the copy.
 * Nobody deletes one of FILES in use, so a missing one was lost. Pictures and copies are deleted on purpose, one by one, but the service
 * never deletes their folder: when the whole folder is missing they were lost, and all of them go back in one step. When only some are
 * missing, they were deleted on purpose, unless one of FILES was lost or damaged too: then the disk did it, and they come back and are
 * named. FILES go last, so an interrupted setup sees that again.
 * @returns {string[]} what was put back, for the log
 */
function mend(from, dir, seal) {
  const said = [];
  const lost = name => {
    const now = have(from, name);
    return now === 'none' || (now === 'damaged' && seal.damaged.indexOf(name) < 0);
  };
  const files = inOrder(names(seal.files)).filter(n => !folderOf(n) && lost(n));
  for (const [folder] of FOLDERS) {
    const mine = names(seal.files).filter(n => folderOf(n) === folder),
      tmp = folder + '.tmp';
    if (!mine.length) continue;
    if (lstat(path.join(from, folder))) {
      for (const name of mine) {
        const now = have(from, name);
        if (now === 'none' ? !files.length : !lost(name)) continue;
        const aside = now === 'damaged' ? 'could not be read. It stays as ' + setAside(from, name) : 'was missing, and other settings too';
        place(from, dir, name);
        said.push('WARNING: ' + name + ' ' + aside + '. The one of the kept settings is in its place');
      }
      continue;
    }
    remove(path.join(from, tmp));
    for (const name of mine) place(from, dir, name, tmp + name.slice(folder.length));
    fs.renameSync(path.join(from, tmp), path.join(from, folder));
    sync(path.dirname(path.join(from, folder)));
    said.push(folder + ' was missing. It is back from the kept settings');
  }
  for (const name of files) {
    const aside = have(from, name) === 'damaged' ? 'could not be read. It stays as ' + setAside(from, name) : 'was missing';
    place(from, dir, name);
    said.push('WARNING: ' + name + ' ' + aside + '. The one of the kept settings is in its place');
  }
  return said;
}
/** Whether D has everything to keep that is in dir. exact: also the same, otherwise D was in use since and is newer. */
function covered(from, dir, exact) {
  try {
    const it = state(dir),
      now = state(from);
    return names(it.files).every(n => {
      if (now.files[n] === it.files[n] || (now.files[n] && it.damaged.indexOf(n) >= 0)) return true;
      return !exact && (now.files[n] ? now.damaged.indexOf(n) < 0 : !!folderOf(n) && !!lstat(path.join(from, folderOf(n))));
    });
  } catch (_) {
    return false;
  }
}
/**
 * Before a setup: the settings of an interrupted removal go back where they belong, and what is certainly not needed is deleted.
 * @returns {string[]} what was done or found, for the setup's log. Throws when a person has to look; no settings are deleted then.
 */
function recover(from) {
  const at = beside(from),
    said = [],
    conf = lstat(path.join(from, 'config.json'));
  if (conf && !conf.isFile()) throw new Error(path.join(from, 'config.json') + ' is a link or a folder. Put the file itself there');
  if (lstat(from)) fs.chmodSync(from, 0o755); // as every setup makes it; the settings in it are for root only
  // a folder with its seal is whole, also one that never had a config.json
  const whole = !!sealed(from),
    now = whole ? 'settings' : condition(from);
  // beside settings in use, a folder the disk does not let us read is no reason to stop: it stays, and is named
  const look = fn => {
    try {
      return fn();
    } catch (e) {
      if (now === 'settings') return null;
      throw e;
    }
  };
  const removed = own(at.removed) ? look(() => condition(at.removed)) : null;
  // the newest whole copy, wherever it got to
  const copies = [at.keep, at.old, at.part]
    .map(dir => ({ dir, seal: look(() => sealed(dir)) }))
    .filter(c => c.seal)
    .sort((a, b) => b.seal.generation - a.seal.generation);
  const best = copies[0];
  if (
    now !== 'settings' &&
    copies.length > 1 &&
    copies[1].seal.generation === best.seal.generation &&
    !same(copies[1].seal.files, best.seal.files) &&
    !removed
  )
    throw new Error(best.dir + ' and ' + copies[1].dir + ' differ, and neither is the newer one. Delete the wrong one');

  // Without a whole copy of the last state one is made, without what is private: from the folder of before, or from a copy of a version
  // that had no seals. A copy with a seal that does not fit is none.
  let source = best;
  const plain = [at.keep, at.earlier].filter(
    dir => own(dir) && !lstat(path.join(dir, SEAL)) && look(() => list(dir).length && condition(dir) !== 'damaged')
  )[0];
  let unsealed = null;
  if (now !== 'settings' && removed === 'settings') {
    if (!best || !same(best.seal.files, state(at.removed).files)) unsealed = at.removed;
  } else if (!best && plain && !(now === 'settings' && covered(from, plain))) unsealed = plain;
  if (unsealed)
    source = look(() => {
      remove(at.fresh);
      return { dir: at.fresh, seal: copy(unsealed, at.fresh, (best ? best.seal.generation : 0) + 1) };
    });

  if (now !== 'settings' && !source) {
    const left = [at.keep, at.old, at.removed, at.earlier].filter(f => lstat(f) && !covered(from, f, true));
    if (left.length) throw new Error('settings that cannot be read are in ' + left.join(', ') + '. Repair or delete them');
    // half a copy of a folder that is not there any more has nothing whole in it, and D was never without the rest: at.part goes
  }
  if (now === 'none' && source) {
    if (!lstat(from)) {
      fs.renameSync(source.dir, from);
      sync(path.dirname(from));
      if (!sealed(from)) throw new Error('the settings read back differently');
      fs.chmodSync(from, 0o755);
    } else fill(from, source.dir, source.seal);
    said.push('your kept settings are back');
  } else if (source && !whole) mend(from, source.dir, source.seal).forEach(line => said.push(line));
  else if (now === 'damaged') {
    said.push(
      'WARNING: config.json could not be read. It stays as ' + setAside(from, 'config.json') + '. The setup starts with new settings'
    );
    fs.unlinkSync(path.join(from, 'config.json'));
  }

  // From here on the settings are in place. What cannot be deleted is named, and the setup goes on
  const left = [];
  const drop = f => wipe(f) || left.push(f);
  const other = f => said.push('WARNING: ' + f + ' can have other settings than the ones in use. Look what is in it, then delete it');
  [at.fresh, at.part].forEach(drop);
  // sealed: the newest was used just now, and the others are of before it
  for (const f of [at.old, at.keep].filter(lstat)) (copies.some(c => c.dir === f) || covered(from, f) ? drop : other)(f);
  // These can have private data. They get the name of something to delete first: when that takes more than one setup, the settings in use
  // can have changed meanwhile, and nothing could tell any more that these are not needed
  for (const f of [at.removed, at.earlier].filter(lstat)) {
    if (!covered(from, f, true)) {
      other(f);
      continue;
    }
    try {
      if (!lstat(at.fresh)) fs.renameSync(f, at.fresh);
    } catch (_) {}
    drop(lstat(f) ? f : at.fresh);
  }
  if (left.length) said.push('WARNING: ' + left.join(', ') + ' could not be deleted. It can hold private data: delete it');
  wipe(path.join(from, SEAL));
  return said;
}

module.exports = { check, keep, finish, recover, sealed, beside, remove, wipe, sync, setAside, FILES, FOLDERS, NOT_KEPT, SEAL };

if (require.main === module) {
  try {
    if (process.argv[2] === 'finish') {
      finish(P.D);
      console.log('finished');
    } else if (process.argv[2] === 'recover') {
      for (const line of recover(P.D)) console.log(line);
    } else {
      const made = keep(P.D);
      for (const name of made.damaged) console.error(name + ' cannot be read. It is kept as it is.');
      console.log('kept');
    }
  } catch (e) {
    const why = e.code ? e.code + (e.path ? ' ' + e.path : '') : e.message;
    if (e.kept) console.error('Your settings are in ' + P.D + '. This could not be deleted and can hold private data: ' + why);
    else if (process.argv[2] === 'recover') console.error('Your earlier settings could not be put back: ' + why);
    else if (process.argv[2] === 'finish') {
      const at = beside(P.D),
        all = [P.D, at.keep, at.removed].filter(d => fs.existsSync(d));
      console.error('The settings could not be put in place: ' + why + '. Delete none of these, they hold them: ' + all.join(', '));
    } else console.error('The settings could not be copied: ' + why);
    process.exitCode = 1;
  }
}
